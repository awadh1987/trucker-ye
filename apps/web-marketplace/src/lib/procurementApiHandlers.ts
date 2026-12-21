import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  CURRENCY_CODES,
  SUPPLY_CHAIN_STAGE_ORDER,
  canonicalizePricingMode,
  deriveLegacyMetricsFromQuantitySlots,
  evaluateProofBundle,
  normalizeShipmentPricingProfile,
  normalizeSlug,
  resolveWorkspaceActionCapabilities,
  type CurrencyCode,
  type QuantitySlotEntry,
  type CustomsClearanceRecord,
  type ProcurementApprovalStage,
  type ProcurementCategory,
  type ProcurementOrder,
  type ProcurementQuote,
  type ProcurementQuoteStatus,
  type ProcurementRequisition,
  type ProcurementVendorRole,
  type ShipmentSummary,
  type SupplyChainStage,
  type TruckPricingMode,
} from '@trucker-os/shared-contracts';
import { resolveSessionUserId } from './authSecurity';
import { dispatchPlatformNotification } from './commsEngine';
import { getStore, haversineKm, isSampleDemoTruck, REGIONAL_HUBS, type StoredUser } from './mockStore';
import { findShipmentByAnyIdentifier, recordAuditEvent, resolveActorMeta } from './operationsEngine';
import { pgWriteTenantEntity } from './pgPlatformBridge';
import {
  canAccessProcurementPortal,
  isCarrierOnlyUser,
  isCustomsBrokerOnlyUser,
  isPlatformAdminUser,
} from './portalVisibility';

const SESSION_COOKIE_NAME = 'trucker_sid';

const VALID_CATEGORIES: readonly ProcurementCategory[] = [
  'FREIGHT_CONTRACT',
  'SPOT_HAULAGE',
  'COLD_CHAIN',
  'HUMANITARIAN_RELIEF',
  'WAREHOUSE_3PL',
  'CUSTOMS_BROKERAGE',
];

const VALID_APPROVAL_STAGES: readonly ProcurementApprovalStage[] = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CONVERTED_TO_PO',
];

const VALID_VENDOR_ROLES: readonly ProcurementVendorRole[] = [
  'CARRIER',
  'FREIGHT_BROKER',
  'CUSTOMS_BROKER',
  'WAREHOUSE_3PL',
];

const VALID_QUOTE_STATUSES: readonly ProcurementQuoteStatus[] = [
  'SUBMITTED',
  'SHORTLISTED',
  'AWARDED',
  'REJECTED',
];

function extractSessionToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  return req.cookies.get(SESSION_COOKIE_NAME)?.value || null;
}

function getAuthenticatedUser(req: NextRequest): StoredUser | null {
  const token = extractSessionToken(req);
  const userId = resolveSessionUserId(token);
  if (!userId) return null;
  return getStore().users.find((u) => u.id === userId) || null;
}

function isVendorRoleUser(user: StoredUser): boolean {
  if (isCarrierOnlyUser(user) || isCustomsBrokerOnlyUser(user)) return true;
  const role = String(user.role || '').toUpperCase();
  const tenantType = String(user.tenant_type || '').toUpperCase();
  return (
    role === 'CARRIER_ADMIN' ||
    role === 'DISPATCHER' ||
    role === 'CUSTOMS_BROKER' ||
    tenantType === 'CARRIER' ||
    tenantType === 'OWNER_OPERATOR' ||
    tenantType === 'CUSTOMS_BROKER'
  );
}

function isVendorOnlyProcurementUser(user: StoredUser): boolean {
  if (isPlatformAdminUser(user)) return false;
  if (isCarrierOnlyUser(user) || isCustomsBrokerOnlyUser(user)) return true;
  const tenantType = String(user.tenant_type || '').toUpperCase();
  return (
    isVendorRoleUser(user) &&
    !['HYBRID', 'BROKER', 'WAREHOUSE_3PL', 'SHIPPER', 'NGO_HUMANITARIAN'].includes(tenantType)
  );
}

function canApproveForTenant(user: StoredUser, targetTenantSlug: string): boolean {
  const access = resolveWorkspaceActionCapabilities(user.tenant_type, user.role, user.active_role);
  if (access.isReadOnlyViewer) return false;
  if (isPlatformAdminUser(user)) return true;
  if ((user.tenant_slug || '').toLowerCase() !== targetTenantSlug.toLowerCase()) return false;
  return access.canApproveProcurementPr;
}

function resolveCurrency(raw: unknown): CurrencyCode {
  const upper = String(raw || 'USD').toUpperCase() as CurrencyCode;
  return CURRENCY_CODES.includes(upper) ? upper : 'USD';
}

function enrichOrderWithLiveShipment(order: ProcurementOrder) {
  const store = getStore();
  const linkedSh = order.shipment_id ? findShipmentByAnyIdentifier(order.shipment_id) : undefined;
  const proof = linkedSh ? evaluateProofBundle(linkedSh.proofBundle) : undefined;
  const vouchers = linkedSh?.officialVouchers || [];
  const liveSanadCents = vouchers.reduce((acc, v) => acc + (Number(v.amountUsdCents) || 0), 0);
  const cc = linkedSh?.customs_clearance;
  return {
    ...order,
    proof_complete: proof ? proof.isComplete : Boolean(order.proof_complete),
    sanad_total_cents: liveSanadCents > 0 ? liveSanadCents : order.sanad_total_cents,
    linked_shipment_ref: linkedSh?.ref || null,
    linked_shipment_status: linkedSh?.status || null,
    linked_customs_stage: cc?.clearance_stage || null,
    linked_customs_declaration: cc?.declaration_number || null,
    linked_proof_bundle: proof || null,
    linked_vouchers_count: vouchers.length,
    linked_shipment: linkedSh
      ? {
        id: linkedSh.id,
        slug: linkedSh.slug,
        ref: linkedSh.ref,
        titleEn: linkedSh.titleEn,
        titleAr: linkedSh.titleAr,
        route: linkedSh.route,
        routeAr: linkedSh.routeAr,
        bids: linkedSh.bids,
        status: linkedSh.status,
        rate: linkedSh.rate,
        shipperSlug: linkedSh.shipperSlug,
        officialVouchers: linkedSh.officialVouchers || [],
        proofBundle: proof,
      }
      : null,
  };
}

export async function handleProcurementGet(
  req: NextRequest,
  path: string[]
): Promise<NextResponse> {
  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }
  if (!canAccessProcurementPortal(authUser)) {
    return NextResponse.json(
      { detail: 'Forbidden: Your role does not have access to the Procurement & Supply Chain Portal.' },
      { status: 403 }
    );
  }

  const store = getStore();
  const sub = path[1] || '';

  if (sub === 'overview' && path.length === 2) {
    const isAdmin = isPlatformAdminUser(authUser);
    const isVendorOnly = isVendorOnlyProcurementUser(authUser);

    const sp = req.nextUrl.searchParams;
    const requestedSlug = (sp.get('tenant_slug') || '').trim().toLowerCase();
    const mySlug = (authUser.tenant_slug || '').toLowerCase();

    if (requestedSlug && !isAdmin && requestedSlug !== mySlug) {
      return NextResponse.json(
        { detail: 'Forbidden: Cross-tenant procurement data access is blocked.' },
        { status: 403 }
      );
    }

    let requisitions: ProcurementRequisition[];
    let quotes: ProcurementQuote[];
    let orders: ProcurementOrder[];

    if (isAdmin) {
      requisitions = requestedSlug
        ? store.procurementRequisitions.filter((r) => r.tenant_slug.toLowerCase() === requestedSlug)
        : [...store.procurementRequisitions];
      const prIds = new Set(requisitions.map((r) => r.id));
      quotes = requestedSlug
        ? store.procurementQuotes.filter(
          (q) =>
            prIds.has(q.pr_id) ||
            (q.vendor_tenant_slug || '').toLowerCase() === requestedSlug
        )
        : [...store.procurementQuotes];
      orders = requestedSlug
        ? store.procurementOrders.filter(
          (o) =>
            (o.tenant_slug || '').toLowerCase() === requestedSlug ||
            (o.vendor_tenant_slug || '').toLowerCase() === requestedSlug
        )
        : [...store.procurementOrders];
    } else if (isVendorOnly) {
      // Carriers & Customs Brokers see approved RFQs open for quoting, their own quotes, and POs awarded to them
      requisitions = store.procurementRequisitions.filter(
        (r) =>
          r.tenant_slug.toLowerCase() === mySlug ||
          r.approval_stage === 'APPROVED' ||
          r.approval_stage === 'CONVERTED_TO_PO'
      );
      quotes = store.procurementQuotes.filter(
        (q) =>
          (q.vendor_tenant_slug || '').toLowerCase() === mySlug ||
          (q.tenant_slug || '').toLowerCase() === mySlug
      );
      orders = store.procurementOrders.filter(
        (o) =>
          (o.vendor_tenant_slug || '').toLowerCase() === mySlug ||
          (o.tenant_slug || '').toLowerCase() === mySlug
      );
    } else {
      // Shippers, Warehouses, UN/NGOs, Hybrid 3PLs see their own tenant's PRs, quotes on those PRs, and POs
      requisitions = store.procurementRequisitions.filter(
        (r) => r.tenant_slug.toLowerCase() === mySlug
      );
      const myPrIds = new Set(requisitions.map((r) => r.id));
      quotes = store.procurementQuotes.filter(
        (q) =>
          myPrIds.has(q.pr_id) || (q.vendor_tenant_slug || '').toLowerCase() === mySlug
      );
      orders = store.procurementOrders.filter(
        (o) =>
          (o.tenant_slug || '').toLowerCase() === mySlug ||
          (o.vendor_tenant_slug || '').toLowerCase() === mySlug
      );
    }

    const enrichedOrders = orders.map(enrichOrderWithLiveShipment);
    const nonDemoTrucks = store.trucks.filter(
      (tr) => !isSampleDemoTruck(tr) && !tr.deleted && !tr.archived
    );
    const activeTrucks = isVendorOnly
      ? nonDemoTrucks.filter((tr) => (tr.carrier_slug || '').toLowerCase() === mySlug)
      : nonDemoTrucks;

    const stats = {
      total_prs: requisitions.length,
      approved_prs: requisitions.filter((r) => r.approval_stage === 'APPROVED').length,
      pending_prs: requisitions.filter(
        (r) => r.approval_stage === 'DRAFT' || r.approval_stage === 'PENDING_APPROVAL'
      ).length,
      total_quotes: quotes.length,
      active_pos: enrichedOrders.filter((o) => o.supply_chain_stage !== 'SETTLED').length,
      settled_pos: enrichedOrders.filter((o) => o.supply_chain_stage === 'SETTLED').length,
      total_po_value_cents: enrichedOrders.reduce((acc, o) => acc + (o.total_amount_cents || 0), 0),
    };

    return NextResponse.json({
      requisitions,
      quotes,
      orders: enrichedOrders,
      trucks: activeTrucks,
      stats,
      viewer_role: authUser.role,
      viewer_tenant_slug: authUser.tenant_slug,
      viewer_can_create_pr: !isVendorOnly,
      viewer_can_approve: !isVendorOnly,
      viewer_is_vendor: isVendorOnly,
    });
  }

  return NextResponse.json(
    { detail: `Procurement GET endpoint not found: /${path.join('/')}` },
    { status: 404 }
  );
}

export async function handleProcurementPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }
  if (!canAccessProcurementPortal(authUser)) {
    return NextResponse.json(
      { detail: 'Forbidden: Your role does not have access to the Procurement & Supply Chain Portal.' },
      { status: 403 }
    );
  }

  const store = getStore();
  const isAdmin = isPlatformAdminUser(authUser);
  const callerAccess = resolveWorkspaceActionCapabilities(
    authUser.tenant_type,
    authUser.role,
    authUser.active_role
  );
  if (callerAccess.isReadOnlyViewer) {
    return NextResponse.json(
      { detail: 'Forbidden: Read-only VIEWER role cannot create, approve, or mutate procurement records.' },
      { status: 403 }
    );
  }
  const isVendorOnly = isVendorOnlyProcurementUser(authUser);
  const mySlug = authUser.tenant_slug || 'trucker-ye';
  const actor = resolveActorMeta(authUser, isVendorOnly ? 'CARRIER' : 'SHIPPER');

  // POST /api/v2/procurement/requisitions
  if (path[1] === 'requisitions' && path.length === 2) {
    if ((isVendorOnly || !callerAccess.canCreateProcurementPr) && !isAdmin) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: Only authorized Maker/Admin buyer roles (Shipper, Warehouse, or UN/NGO) may create Procurement Requisitions (PR).',
        },
        { status: 403 }
      );
    }
    const title = String(body.title || '').trim();
    const origin = String(body.origin || '').trim();
    const destination = String(body.destination || '').trim();
    if (title.length < 2 || !origin || !destination) {
      return NextResponse.json(
        { detail: 'title, origin, and destination are required to create a Procurement Requisition.' },
        { status: 400 }
      );
    }

    const catRaw = String(body.category || 'SPOT_HAULAGE').toUpperCase() as ProcurementCategory;
    const category: ProcurementCategory = VALID_CATEGORIES.includes(catRaw)
      ? catRaw
      : 'SPOT_HAULAGE';

    const pricingMode: TruckPricingMode = canonicalizePricingMode(body.pricing_mode) || 'PER_LOAD';
    const currency = resolveCurrency(body.currency);
    const rawSlots = Array.isArray(body.quantity_slots) ? (body.quantity_slots as Record<string, unknown>[]) : [];
    const quantitySlots: QuantitySlotEntry[] = rawSlots
      .map((s) => ({
        unit_code: String(s?.unit_code || 'CBM').trim().toUpperCase(),
        custom_unit_label: s?.custom_unit_label ? String(s.custom_unit_label).trim().slice(0, 80) : undefined,
        quantity: Math.max(0, Number(s?.quantity || 0)),
      }))
      .filter((s) => s.unit_code.length > 0);
    const derivedFromSlots =
      quantitySlots.length > 0 ? deriveLegacyMetricsFromQuantitySlots(quantitySlots) : null;
    const palletCount =
      body.pallet_count !== undefined && Number(body.pallet_count) > 0
        ? Math.max(0, Math.round(Number(body.pallet_count)))
        : derivedFromSlots?.pallet_count ?? Math.max(0, Math.round(Number(body.pallet_count || 0)));
    const weightMt =
      body.weight_mt !== undefined && Number(body.weight_mt) > 0
        ? Math.max(0, Number(body.weight_mt))
        : derivedFromSlots?.weight_mt ?? Math.max(0, Number(body.weight_mt || 0));
    const volumeCbm =
      body.volume_cbm !== undefined && Number(body.volume_cbm) > 0
        ? Math.max(0, Number(body.volume_cbm))
        : body.volume_m3 !== undefined && Number(body.volume_m3) > 0
          ? Math.max(0, Number(body.volume_m3))
          : derivedFromSlots?.volume_cbm ?? Math.max(0, Number(body.volume_cbm || 0));
    const estimatedBudgetCents =
      body.estimated_budget_cents !== undefined
        ? Math.max(0, Math.round(Number(body.estimated_budget_cents)))
        : Math.max(0, Math.round(Number(body.estimated_budget_usd || 0) * 100));

    const stageRaw = String(body.approval_stage || 'PENDING_APPROVAL').toUpperCase() as ProcurementApprovalStage;
    const approvalStage: ProcurementApprovalStage =
      stageRaw === 'DRAFT' || stageRaw === 'PENDING_APPROVAL' ? stageRaw : 'PENDING_APPROVAL';

    const nowIso = new Date().toISOString();
    const id = `pr-${crypto.randomUUID().slice(0, 10)}`;
    const prNumber =
      String(body.pr_number || '').trim().toUpperCase() ||
      `PR-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;

    const pr: ProcurementRequisition = {
      id,
      tenant_id: authUser.tenant_id,
      tenant_slug: mySlug,
      pr_number: prNumber,
      title,
      category,
      donor_or_cost_center: String(body.donor_or_cost_center || '').trim(),
      origin,
      destination,
      origin_hub_code: body.origin_hub_code ? String(body.origin_hub_code).toUpperCase() : undefined,
      destination_hub_code: body.destination_hub_code
        ? String(body.destination_hub_code).toUpperCase()
        : undefined,
      pallet_count: palletCount,
      weight_mt: weightMt,
      volume_cbm: volumeCbm,
      quantity_slots: quantitySlots.length > 0 ? quantitySlots : undefined,
      pricing_mode: pricingMode,
      estimated_budget_cents: estimatedBudgetCents,
      currency,
      needed_by_date:
        String(body.needed_by_date || '').trim() ||
        new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
      approval_stage: approvalStage,
      approver_notes: String(body.approver_notes || '').trim(),
      created_at: nowIso,
      updated_at: nowIso,
    };

    store.procurementRequisitions.unshift(pr);
    await pgWriteTenantEntity(mySlug, 'procurement_requisition', pr as unknown as Record<string, unknown>);

    dispatchPlatformNotification({
      recipientTenantId: pr.tenant_id,
      recipientTenantSlug: pr.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `pr-created:${pr.id}`,
      category: 'PROCUREMENT_WORKFLOW',
      priority: 'NORMAL',
      titleEn: `New Procurement Requisition — ${pr.pr_number}`,
      titleAr: `طلب مشتريات لوجستي جديد — ${pr.pr_number}`,
      bodyEn: `${pr.title} (${pr.origin} → ${pr.destination}) · Stage: ${pr.approval_stage}`,
      bodyAr: `${pr.title} (${pr.origin} ← ${pr.destination}) · المرحلة: ${pr.approval_stage}`,
      deepLink: `/procurement-portal?tab=REQUISITIONS&entityId=${encodeURIComponent(pr.id)}`,
      source: {
        href: `/procurement-portal?tab=REQUISITIONS&entityId=${encodeURIComponent(pr.id)}`,
        portal: 'procurement-portal',
        tab: 'REQUISITIONS',
        entityType: 'PROCUREMENT_PR',
        entityId: pr.id,
        labelEn: `Procurement PR · ${pr.pr_number}`,
        labelAr: `طلب مشتريات · ${pr.pr_number}`,
      },
      channels: ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json({ requisition: pr }, { status: 201 });
  }

  // POST /api/v2/procurement/requisitions/:id/approve
  if (path[1] === 'requisitions' && path[2] && path[3] === 'approve') {
    const pr = store.procurementRequisitions.find(
      (r) => r.id === path[2] || r.pr_number.toLowerCase() === path[2].toLowerCase()
    );
    if (!pr) {
      return NextResponse.json({ detail: 'Procurement requisition not found.' }, { status: 404 });
    }
    if (!canApproveForTenant(authUser, pr.tenant_slug)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only authorized approvers in the owning organization may approve or reject this PR.' },
        { status: 403 }
      );
    }

    const nextStageRaw = String(body.approval_stage || body.decision || 'APPROVED').toUpperCase() as ProcurementApprovalStage;
    const nextStage: ProcurementApprovalStage = VALID_APPROVAL_STAGES.includes(nextStageRaw)
      ? nextStageRaw
      : 'APPROVED';

    pr.approval_stage = nextStage;
    if (body.approver_notes !== undefined) {
      pr.approver_notes = String(body.approver_notes || '').trim();
    }
    pr.updated_at = new Date().toISOString();

    await pgWriteTenantEntity(
      pr.tenant_slug,
      'procurement_requisition',
      pr as unknown as Record<string, unknown>
    );

    dispatchPlatformNotification({
      recipientTenantId: pr.tenant_id,
      recipientTenantSlug: pr.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `pr-approval:${pr.id}:${pr.approval_stage}:${pr.updated_at}`,
      category: 'PROCUREMENT_WORKFLOW',
      priority: pr.approval_stage === 'APPROVED' ? 'HIGH' : 'NORMAL',
      titleEn: `PR ${pr.pr_number} → ${pr.approval_stage}`,
      titleAr: `تحديث اعتماد الطلب ${pr.pr_number} ← ${pr.approval_stage}`,
      bodyEn: `${pr.title} is now ${pr.approval_stage}.`,
      bodyAr: `طلب المشتريات ${pr.title} أصبح بحالة ${pr.approval_stage}.`,
      deepLink: `/procurement-portal?tab=REQUISITIONS&entityId=${encodeURIComponent(pr.id)}`,
      source: {
        href: `/procurement-portal?tab=REQUISITIONS&entityId=${encodeURIComponent(pr.id)}`,
        portal: 'procurement-portal',
        tab: 'REQUISITIONS',
        entityType: 'PROCUREMENT_PR',
        entityId: pr.id,
        labelEn: `PR Approval · ${pr.pr_number}`,
        labelAr: `اعتماد المشتريات · ${pr.pr_number}`,
      },
      channels: ['IN_APP', 'EMAIL', 'WHATSAPP'],
    });

    return NextResponse.json({ requisition: pr });
  }

  // POST /api/v2/procurement/quotes
  if (path[1] === 'quotes' && path.length === 2) {
    const prIdent = String(body.pr_id || '').trim();
    const pr = store.procurementRequisitions.find(
      (r) => r.id === prIdent || r.pr_number.toLowerCase() === prIdent.toLowerCase()
    );
    if (!pr) {
      return NextResponse.json({ detail: 'Target procurement requisition not found.' }, { status: 404 });
    }

    const isOwner = pr.tenant_slug.toLowerCase() === mySlug.toLowerCase();
    if (!isAdmin && !isOwner && pr.approval_stage !== 'APPROVED') {
      return NextResponse.json(
        { detail: 'Forbidden: Quotes may only be submitted on APPROVED requisitions.' },
        { status: 403 }
      );
    }

    const vendorName =
      String(body.vendor_name || '').trim() ||
      authUser.tenant_name_en ||
      authUser.full_name_en;
    const roleRaw = String(
      body.vendor_role ||
      (authUser.role === 'CUSTOMS_BROKER'
        ? 'CUSTOMS_BROKER'
        : authUser.tenant_type === 'WAREHOUSE_3PL'
          ? 'WAREHOUSE_3PL'
          : authUser.tenant_type === 'BROKER' || authUser.tenant_type === 'HYBRID'
            ? 'FREIGHT_BROKER'
            : 'CARRIER')
    ).toUpperCase() as ProcurementVendorRole;
    const vendorRole: ProcurementVendorRole = VALID_VENDOR_ROLES.includes(roleRaw)
      ? roleRaw
      : 'CARRIER';

    const quotedAmountCents =
      body.quoted_amount_cents !== undefined
        ? Math.max(0, Math.round(Number(body.quoted_amount_cents)))
        : Math.max(0, Math.round(Number(body.quoted_amount_usd || 0) * 100));
    if (quotedAmountCents <= 0) {
      return NextResponse.json({ detail: 'quoted_amount_cents must be positive.' }, { status: 400 });
    }

    const standby24hCents =
      body.standby_24h_cents !== undefined
        ? Math.max(0, Math.round(Number(body.standby_24h_cents)))
        : Math.max(0, Math.round(Number(body.standby_24h_usd || 0) * 100));

    const statusRaw = String(body.status || 'SUBMITTED').toUpperCase() as ProcurementQuoteStatus;
    const quoteStatus: ProcurementQuoteStatus =
      VALID_QUOTE_STATUSES.includes(statusRaw) && statusRaw !== 'AWARDED'
        ? statusRaw
        : 'SUBMITTED';

    const quote: ProcurementQuote = {
      id: `qt-${crypto.randomUUID().slice(0, 10)}`,
      pr_id: pr.id,
      tenant_slug: pr.tenant_slug,
      vendor_name: vendorName,
      vendor_tenant_slug: String(body.vendor_tenant_slug || mySlug).trim(),
      vendor_role: vendorRole,
      quoted_amount_cents: quotedAmountCents,
      currency: resolveCurrency(body.currency || pr.currency),
      pricing_mode: canonicalizePricingMode(body.pricing_mode || pr.pricing_mode) || pr.pricing_mode || 'PER_LOAD',
      standby_24h_cents: standby24hCents,
      transit_days: Math.max(1, Math.round(Number(body.transit_days || 2))),
      compliance_verified:
        body.compliance_verified !== undefined ? Boolean(body.compliance_verified) : Boolean(authUser.kyc_verified),
      status: quoteStatus,
      notes: String(body.notes || '').trim(),
      created_at: new Date().toISOString(),
    };

    store.procurementQuotes.unshift(quote);
    await pgWriteTenantEntity(
      pr.tenant_slug,
      'procurement_quote',
      quote as unknown as Record<string, unknown>
    );

    dispatchPlatformNotification({
      recipientTenantId: pr.tenant_id,
      recipientTenantSlug: pr.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `pr-quote:${quote.id}`,
      category: 'PROCUREMENT_WORKFLOW',
      priority: 'HIGH',
      titleEn: `New RFQ Quote Received — ${pr.pr_number}`,
      titleAr: `عرض سعر جديد على طلب المشتريات — ${pr.pr_number}`,
      bodyEn: `${quote.vendor_name} quoted ${(quote.quoted_amount_cents / 100).toLocaleString('en-US')} ${quote.currency} (${quote.transit_days}d transit).`,
      bodyAr: `قدمت ${quote.vendor_name} عرض سعر بقيمة ${(quote.quoted_amount_cents / 100).toLocaleString('en-US')} ${quote.currency}.`,
      deepLink: `/procurement-portal?tab=QUOTES_RFQ&entityId=${encodeURIComponent(quote.id)}`,
      source: {
        href: `/procurement-portal?tab=QUOTES_RFQ&entityId=${encodeURIComponent(quote.id)}`,
        portal: 'procurement-portal',
        tab: 'QUOTES_RFQ',
        entityType: 'PROCUREMENT_QUOTE',
        entityId: quote.id,
        labelEn: `Quotes & RFQ · ${pr.pr_number}`,
        labelAr: `عروض الأسعار · ${pr.pr_number}`,
      },
      channels: ['IN_APP', 'EMAIL', 'WHATSAPP'],
    });

    return NextResponse.json({ quote }, { status: 201 });
  }

  // POST /api/v2/procurement/orders/from-quote
  if (path[1] === 'orders' && path[2] === 'from-quote') {
    const quoteId = String(body.quote_id || '').trim();
    const quote = store.procurementQuotes.find((q) => q.id === quoteId);
    if (!quote) {
      return NextResponse.json({ detail: 'Quote not found.' }, { status: 404 });
    }
    const pr = store.procurementRequisitions.find((r) => r.id === quote.pr_id);
    if (!pr) {
      return NextResponse.json({ detail: 'Parent procurement requisition not found.' }, { status: 404 });
    }
    if (isVendorOnly || !canApproveForTenant(authUser, pr.tenant_slug)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the owning buyer organization or platform admin may award a PO from a quote.' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    quote.status = 'AWARDED';
    for (const other of store.procurementQuotes) {
      if (other.pr_id === pr.id && other.id !== quote.id && other.status !== 'REJECTED') {
        other.status = 'REJECTED';
        await pgWriteTenantEntity(
          pr.tenant_slug,
          'procurement_quote',
          other as unknown as Record<string, unknown>
        );
      }
    }
    pr.approval_stage = 'CONVERTED_TO_PO';
    pr.updated_at = nowIso;

    let shipmentId = String(body.shipment_id || '').trim();
    let customsClearanceId = String(body.customs_clearance_id || '').trim();
    let createdShipment: ShipmentSummary | null = null;

    const autoPublishShipment = body.auto_publish_shipment !== false;
    const autoInitCustoms = body.auto_init_customs !== false;

    if (!shipmentId && autoPublishShipment) {
      const originHub =
        REGIONAL_HUBS.find((h) => h.hub_code === (pr.origin_hub_code || 'YE-ADE')) ||
        REGIONAL_HUBS.find((h) => h.name_en.toLowerCase().includes(pr.origin.toLowerCase())) ||
        REGIONAL_HUBS[1];
      const destHub =
        REGIONAL_HUBS.find((h) => h.hub_code === (pr.destination_hub_code || 'YE-SAH')) ||
        REGIONAL_HUBS.find((h) => h.name_en.toLowerCase().includes(pr.destination.toLowerCase())) ||
        REGIONAL_HUBS[0];

      const distKm = Math.max(
        70,
        Math.round(haversineKm(originHub.latitude, originHub.longitude, destHub.latitude, destHub.longitude) * 1.26)
      );
      const cargoWeightKg = Math.max(1000, Math.round((pr.weight_mt || 20) * 1000));
      const refCode = `TRK-PO-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const newShId = crypto.randomUUID();
      const normalizedPricing = normalizeShipmentPricingProfile(
        {
          pricing_mode: quote.pricing_mode,
          currency: quote.currency,
          total_price: Math.round(quote.quoted_amount_cents / 100),
          pallet_count: pr.pallet_count || undefined,
          volume_cbm: pr.volume_cbm || undefined,
          weight_mt: pr.weight_mt || undefined,
          weight_kg: cargoWeightKg,
          origin: pr.origin,
          destination: pr.destination,
          distance_km: distKm,
        },
        {
          totalRateCents: quote.quoted_amount_cents,
          cargoWeightKg,
          distanceKm: distKm,
        }
      );

      const initialCustoms: CustomsClearanceRecord | undefined = autoInitCustoms
        ? {
          corridor_regime:
            pr.category === 'HUMANITARIAN_RELIEF' ? 'UN_NGO_EXEMPT' : 'YEMEN_PORT_BORDER',
          port_or_crossing: pr.origin || 'Aden Port',
          clearance_mode:
            pr.category === 'HUMANITARIAN_RELIEF' ? 'EXEMPTION_RELIEF' : 'DOOR_TO_DOOR_DDP',
          authorization_status: 'PENDING_AUTHORIZATION',
          clearance_stage: 'DOCS_PENDING',
          lane_status: pr.category === 'HUMANITARIAN_RELIEF' ? 'EXEMPT' : 'YELLOW',
          readiness: {
            invoice_ready: false,
            packing_list_ready: false,
            bol_waybill_ready: false,
            origin_cert_ready: false,
            exemption_or_permit_ready: false,
          },
          events: [
            {
              id: `cevt-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: nowIso,
              actor_name: actor.name,
              actor_role: authUser.role,
              action: 'CUSTOMS_FILE_CREATED',
              stage: 'DOCS_PENDING',
              note: `Auto-linked from Procurement PO (${pr.pr_number})`,
            },
          ],
          created_at: nowIso,
          updated_at: nowIso,
        }
        : undefined;

      createdShipment = {
        id: newShId,
        slug: normalizeSlug(refCode),
        ref: refCode,
        trackingToken: refCode,
        bookingMode: 'MANAGED_RATE',
        titleEn: pr.title,
        titleAr: pr.title,
        route: `${pr.origin} -> ${pr.destination}`,
        routeAr: `${pr.origin} ← ${pr.destination}`,
        originHubCode: originHub.hub_code,
        destinationHubCode: destHub.hub_code,
        cargoWeightKg,
        weightMt: pr.weight_mt || Math.round((cargoWeightKg / 1000) * 1000) / 1000,
        volumeCbm: pr.volume_cbm || 24,
        palletCount: pr.pallet_count || undefined,
        pricingProfile: normalizedPricing,
        officialVouchers: [],
        standbyLogs: [],
        proofBundle: { isComplete: false },
        customs_clearance: initialCustoms,
        requiredTruckType: pr.category === 'COLD_CHAIN' ? 'REEFER_53' : 'FLATBED_12M',
        commodityCategory: pr.category,
        urgency: 'STANDARD',
        distanceKm: distKm,
        pickupWindowEn: `Needed by ${pr.needed_by_date}`,
        pickupWindowAr: `مطلوب قبل ${pr.needed_by_date}`,
        bids: 1,
        status: 'ASSIGNED',
        rate: quote.quoted_amount_cents,
        escrowStatus: 'PENDING_FUNDING',
        shipperSlug: pr.tenant_slug,
        shipperNameEn: authUser.tenant_name_en,
        shipperNameAr: authUser.tenant_name_ar,
        assignedCarrierSlug: quote.vendor_tenant_slug,
        assignedCarrierNameEn: quote.vendor_name,
        requiresTempControl: pr.category === 'COLD_CHAIN',
        fuelAdvanceCents: 0,
        quickpayElected: false,
        telemetryHealth: 'ON_TIME',
        imageUrl:
          pr.category === 'COLD_CHAIN'
            ? '/images/media_reefer_cold_chain.jpg'
            : '/images/media_aden_port_terminal.jpg',
      };

      store.shipments.unshift(createdShipment);
      shipmentId = createdShipment.id;
      if (initialCustoms) customsClearanceId = createdShipment.id;

      await pgWriteTenantEntity(pr.tenant_slug, 'shipment', {
        id: createdShipment.id,
        reference_code: createdShipment.ref,
        title_en: createdShipment.titleEn,
        title_ar: createdShipment.titleAr,
        commodity_category: createdShipment.commodityCategory,
        required_truck_type: createdShipment.requiredTruckType,
        origin_hub_code: createdShipment.originHubCode,
        destination_hub_code: createdShipment.destinationHubCode,
        origin_address_en: pr.origin,
        origin_address_ar: pr.origin,
        destination_address_en: pr.destination,
        destination_address_ar: pr.destination,
        cargo_weight_kg: createdShipment.cargoWeightKg,
        weight_mt: createdShipment.weightMt,
        volume_cbm: createdShipment.volumeCbm,
        pallet_count: createdShipment.palletCount,
        distance_km: createdShipment.distanceKm,
        target_rate_cents: createdShipment.rate,
        currency: quote.currency,
        pricing_mode: quote.pricing_mode,
        pricing_profile: normalizedPricing,
        official_vouchers: [],
        standby_logs: [],
        proof_bundle: { isComplete: false },
        customs_clearance: initialCustoms || {},
      });
    }

    const poNumber =
      String(body.po_number || '').trim().toUpperCase() ||
      `PO-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;

    const order: ProcurementOrder = {
      id: `po-${crypto.randomUUID().slice(0, 10)}`,
      tenant_id: pr.tenant_id,
      tenant_slug: pr.tenant_slug,
      po_number: poNumber,
      pr_id: pr.id,
      quote_id: quote.id,
      shipment_id: shipmentId,
      customs_clearance_id: customsClearanceId,
      vendor_name: quote.vendor_name,
      vendor_tenant_slug: quote.vendor_tenant_slug,
      origin: pr.origin,
      destination: pr.destination,
      total_amount_cents: quote.quoted_amount_cents,
      currency: quote.currency,
      supply_chain_stage: 'PO_ISSUED',
      grn_reference: '',
      received_pallets: 0,
      received_mt: 0,
      proof_complete: false,
      sanad_total_cents: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };

    store.procurementOrders.unshift(order);

    await pgWriteTenantEntity(
      pr.tenant_slug,
      'procurement_requisition',
      pr as unknown as Record<string, unknown>
    );
    await pgWriteTenantEntity(
      pr.tenant_slug,
      'procurement_quote',
      quote as unknown as Record<string, unknown>
    );
    await pgWriteTenantEntity(
      pr.tenant_slug,
      'procurement_order',
      order as unknown as Record<string, unknown>
    );

    if (shipmentId) {
      recordAuditEvent({
        shipmentId,
        eventType: 'AWARDED',
        toStatus: 'ASSIGNED',
        actorName: actor.name,
        actorRole: authUser.role,
        titleEn: `Procurement ${poNumber} awarded to ${quote.vendor_name} (${pr.pr_number})`,
        titleAr: `ترسية أمر الشراء ${poNumber} إلى ${quote.vendor_name} (${pr.pr_number})`,
      });
    }

    dispatchPlatformNotification({
      recipientTenantSlug: quote.vendor_tenant_slug || pr.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `po-awarded:${order.id}`,
      category: 'PROCUREMENT_WORKFLOW',
      priority: 'HIGH',
      titleEn: `Purchase Order Issued — ${poNumber}`,
      titleAr: `تم إصدار أمر الشراء — ${poNumber}`,
      bodyEn: `${poNumber} awarded to ${quote.vendor_name} (${pr.origin} → ${pr.destination}).`,
      bodyAr: `تمت ترسية أمر الشراء ${poNumber} إلى ${quote.vendor_name} (${pr.origin} ← ${pr.destination}).`,
      deepLink: `/procurement-portal?tab=FULFILLMENT&entityId=${encodeURIComponent(order.id)}`,
      operationId: shipmentId || undefined,
      source: {
        href: `/procurement-portal?tab=FULFILLMENT&entityId=${encodeURIComponent(order.id)}`,
        portal: 'procurement-portal',
        tab: 'FULFILLMENT',
        entityType: 'PROCUREMENT_ORDER',
        entityId: order.id,
        operationId: shipmentId || undefined,
        labelEn: `PO Fulfillment · ${poNumber}`,
        labelAr: `تنفيذ أمر الشراء · ${poNumber}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      emailTemplate: 'BID_AWARD_RENTAL',
    });

    return NextResponse.json(
      {
        order: enrichOrderWithLiveShipment(order),
        requisition: pr,
        quote,
        shipment: createdShipment,
      },
      { status: 201 }
    );
  }

  // POST /api/v2/procurement/orders/:id/advance
  if (path[1] === 'orders' && path[2] && path[3] === 'advance') {
    const order = store.procurementOrders.find(
      (o) => o.id === path[2] || o.po_number.toLowerCase() === path[2].toLowerCase()
    );
    if (!order) {
      return NextResponse.json({ detail: 'Procurement order not found.' }, { status: 404 });
    }

    const isOwner = (order.tenant_slug || '').toLowerCase() === mySlug.toLowerCase();
    const isAwardedVendor =
      Boolean(order.vendor_tenant_slug) &&
      order.vendor_tenant_slug!.toLowerCase() === mySlug.toLowerCase();

    if (!isAdmin && !isOwner && !isAwardedVendor) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the owning organization, awarded vendor, or platform admin may advance this order.' },
        { status: 403 }
      );
    }

    const curIdx = SUPPLY_CHAIN_STAGE_ORDER.indexOf(order.supply_chain_stage);
    const requestedRaw = body.supply_chain_stage
      ? (String(body.supply_chain_stage).toUpperCase() as SupplyChainStage)
      : SUPPLY_CHAIN_STAGE_ORDER[Math.min(curIdx + 1, SUPPLY_CHAIN_STAGE_ORDER.length - 1)];

    const nextStage: SupplyChainStage = SUPPLY_CHAIN_STAGE_ORDER.includes(requestedRaw)
      ? requestedRaw
      : order.supply_chain_stage;

    order.supply_chain_stage = nextStage;
    if (body.grn_reference !== undefined) {
      order.grn_reference = String(body.grn_reference || '').trim();
    }
    if (body.received_pallets !== undefined) {
      order.received_pallets = Math.max(0, Math.round(Number(body.received_pallets || 0)));
    }
    if (body.received_mt !== undefined) {
      order.received_mt = Math.max(0, Number(body.received_mt || 0));
    }
    if (body.proof_complete !== undefined) {
      order.proof_complete = Boolean(body.proof_complete);
    }
    if (body.sanad_total_cents !== undefined) {
      order.sanad_total_cents = Math.max(0, Math.round(Number(body.sanad_total_cents || 0)));
    }
    if (body.customs_clearance_id !== undefined) {
      order.customs_clearance_id = String(body.customs_clearance_id || '').trim();
    }
    order.updated_at = new Date().toISOString();

    await pgWriteTenantEntity(
      order.tenant_slug || mySlug,
      'procurement_order',
      order as unknown as Record<string, unknown>
    );

    if (order.shipment_id) {
      recordAuditEvent({
        shipmentId: order.shipment_id,
        eventType: 'CHECKPOINT',
        toStatus: nextStage === 'SETTLED' ? 'SETTLED' : 'IN_TRANSIT',
        actorName: actor.name,
        actorRole: authUser.role,
        titleEn: `Supply Chain ${order.po_number}: ${nextStage}${order.grn_reference ? ` (GRN ${order.grn_reference})` : ''}`,
        titleAr: `سلسلة الإمداد ${order.po_number}: ${nextStage}${order.grn_reference ? ` (GRN ${order.grn_reference})` : ''}`,
      });
    }

    const notifyTenantSlug =
      isOwner && order.vendor_tenant_slug ? order.vendor_tenant_slug : order.tenant_slug;
    dispatchPlatformNotification({
      recipientTenantSlug: notifyTenantSlug,
      actorUserId: authUser.id,
      idempotencyKey: `po-stage:${order.id}:${nextStage}:${order.updated_at}`,
      category: 'PROCUREMENT_WORKFLOW',
      priority: nextStage === 'SETTLED' ? 'HIGH' : 'NORMAL',
      titleEn: `PO ${order.po_number} Stage → ${nextStage}`,
      titleAr: `تقدم أمر الشراء ${order.po_number} ← ${nextStage}`,
      bodyEn: `Supply chain milestone updated to ${nextStage}${order.grn_reference ? ` (GRN ${order.grn_reference})` : ''}.`,
      bodyAr: `تم تحديث مرحلة سلسلة الإمداد إلى ${nextStage}${order.grn_reference ? ` (GRN ${order.grn_reference})` : ''}.`,
      deepLink: `/procurement-portal?tab=FULFILLMENT&entityId=${encodeURIComponent(order.id)}`,
      operationId: order.shipment_id || undefined,
      source: {
        href: `/procurement-portal?tab=FULFILLMENT&entityId=${encodeURIComponent(order.id)}`,
        portal: 'procurement-portal',
        tab: 'FULFILLMENT',
        entityType: 'PROCUREMENT_ORDER',
        entityId: order.id,
        operationId: order.shipment_id || undefined,
        labelEn: `Supply Chain · ${order.po_number}`,
        labelAr: `سلسلة الإمداد · ${order.po_number}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
    });

    return NextResponse.json({ order: enrichOrderWithLiveShipment(order) });
  }

  return NextResponse.json(
    { detail: `Procurement POST endpoint not found: /${path.join('/')}` },
    { status: 404 }
  );
}
