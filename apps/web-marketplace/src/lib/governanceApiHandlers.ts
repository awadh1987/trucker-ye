/**
 * Trucker OS (trucker-ye.online) — API v2 Handlers for:
 * - Full Payment Lifecycle (Full/Partial Payment, Hold/Release, Full/Partial Refund) with US GAAP Double-Entry Journals
 * - Operation Lifecycle Controls (Close, Archive, Restore, Cancel, Reopen)
 * - Branded Document Generator (eBOL, ePOD, Freight Invoice, Payment Receipt, Rate Confirmation, Statement)
 * - Dispute & Claim Evidence Bundle Export
 * - Email Configuration, Branded Bilingual Templates & Automatic Reply Rules
 * - Users Control Panel & Items/Records Control Panel (Amend, Cancel, Archive, Restore, Safe Soft/Hard Delete)
 * - Bulk Actions & Excel/CSV Bulk Import Validator + Committer (with spreadsheet formula sanitization)
 */

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  CURRENCY_CODES,
  MASTER_GEO_HUBS,
  PAYMENT_METHOD_CATALOG,
  buildPaymentHoldJournal,
  buildPaymentSettlementJournal,
  buildRefundReversalJournal,
  findHubByCode,
  formatCurrencyFromUsdCents,
  normalizeSlug,
  resolveTenantBillingFinanceProfile,
  type AutoReplyRule,
  type BrandedDocumentKind,
  type BrandedEmailTemplateId,
  type BulkImportEntityType,
  type BulkImportRowDiagnostic,
  type CurrencyCode,
  type GovernanceAccountStatus,
  type ManagedUserRecord,
  type OperationLifecycleAction,
  type PaymentMethodCode,
  type PaymentTransactionRecord,
  type ShipmentSummary,
  type TruckUnitSummary,
  type WarehouseSkuCatalogItem,
} from '@trucker-os/shared-contracts';
import { extractClientIp, getRequestUser } from './adminRbac';
import { appendAdminAuditLog, getAdminStore } from './adminStore';
import { dispatchPlatformNotification, getCommsStore, sendOperationalEmail } from './commsEngine';
import {
  buildBrandedDocument,
  buildDisputeEvidenceBundle,
  computeOperationPaymentSummary,
  getGovernanceStore,
  postBalancedGovernanceJournal,
  renderBrandedEmailTemplate,
  triggerAutoReplyRule,
} from './governanceStore';
import { getStore, syncMockStoreFromSqlite, type StoredUser } from './mockStore';
import { findShipmentByAnyIdentifier, recordAuditEvent } from './operationsEngine';
import { persistGovernanceUserUpdate, persistTruckGovernanceAction } from './sqlitePersistence';

function isPlatformOrSuperAdmin(user: StoredUser | null): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'PLATFORM_OPS';
}

function isAnyAdminOrOperator(user: StoredUser | null): boolean {
  if (!user) return false;
  return (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'PLATFORM_OPS' ||
    user.role === 'SHIPPER_ADMIN' ||
    user.role === 'CARRIER_ADMIN' ||
    user.role === 'BROKER_AGENT' ||
    user.role === 'ACCOUNTANT' ||
    user.role === 'DISPATCHER'
  );
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on imported cell strings.
 */
function sanitizeImportedCell(raw: unknown, maxLen = 160): string {
  const s = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  if (/^[=+\-@]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function parsePaymentMethod(raw: unknown): PaymentMethodCode {
  const upper = String(raw || 'ESCROW_WALLET').toUpperCase();
  const match = PAYMENT_METHOD_CATALOG.find((m) => m.code === upper);
  return match ? match.code : 'ESCROW_WALLET';
}

function parseCurrency(raw: unknown): CurrencyCode {
  const upper = String(raw || 'USD').toUpperCase();
  return (CURRENCY_CODES as readonly string[]).includes(upper) ? (upper as CurrencyCode) : 'USD';
}

function canAccessShipment(user: StoredUser, shipment: ShipmentSummary): boolean {
  if (isPlatformOrSuperAdmin(user)) return true;
  const slug = user.tenant_slug.toLowerCase();
  return (
    (shipment.shipperSlug || '').toLowerCase() === slug ||
    (shipment.assignedCarrierSlug || '').toLowerCase() === slug ||
    user.tenant_type === 'HYBRID' ||
    user.role === 'BROKER_AGENT'
  );
}

// ============================================================================
// GET /api/v2/governance/*
// ============================================================================

export async function handleGovernanceGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for governance endpoints.' },
      { status: 401 }
    );
  }
  const store = getStore();
  syncMockStoreFromSqlite(store);
  const gov = getGovernanceStore();
  const comms = getCommsStore();

  // GET /api/v2/governance/documents/generate?operationId=...&kind=...
  if (sub === 'documents/generate') {
    const operationId = req.nextUrl.searchParams.get('operationId') || store.shipments[0]?.id || 'shp-001';
    const rawKind = (req.nextUrl.searchParams.get('kind') || 'FREIGHT_INVOICE').toUpperCase();
    const allowedKinds: BrandedDocumentKind[] = [
      'EBOL',
      'EPOD',
      'FREIGHT_INVOICE',
      'PAYMENT_RECEIPT',
      'RATE_CONFIRMATION',
      'ACCOUNT_STATEMENT',
    ];
    const kind: BrandedDocumentKind = allowedKinds.includes(rawKind as BrandedDocumentKind)
      ? (rawKind as BrandedDocumentKind)
      : 'FREIGHT_INVOICE';
    const requestedTenantSlug = (req.nextUrl.searchParams.get('tenantSlug') || '').trim().toLowerCase();
    if (
      !isPlatformOrSuperAdmin(user) &&
      requestedTenantSlug &&
      requestedTenantSlug !== (user.tenant_slug || '').toLowerCase()
    ) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_EXPORT_FORBIDDEN',
          detail: 'Forbidden: Cross-tenant document export is blocked.',
        },
        { status: 403 }
      );
    }
    const targetShipment = findShipmentByAnyIdentifier(operationId);
    if (targetShipment && !canAccessShipment(user, targetShipment)) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_EXPORT_FORBIDDEN',
          detail: 'Forbidden: You are not authorized to export documents for another tenant shipment.',
        },
        { status: 403 }
      );
    }
    const tenantSlug = isPlatformOrSuperAdmin(user)
      ? requestedTenantSlug || user.tenant_slug
      : user.tenant_slug;
    const doc = buildBrandedDocument({ operationId, kind, issuerTenantSlug: tenantSlug });
    if (!doc) {
      return NextResponse.json({ detail: 'Operation not found for branded document.' }, { status: 404 });
    }
    return NextResponse.json({ document: doc });
  }

  // GET /api/v2/governance/evidence-bundle/:operationId
  if (path[1] === 'evidence-bundle' && path[2]) {
    const targetShipment = findShipmentByAnyIdentifier(path[2]);
    if (targetShipment && !canAccessShipment(user, targetShipment)) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_EXPORT_FORBIDDEN',
          detail: 'Forbidden: Cross-tenant evidence bundle export is blocked.',
        },
        { status: 403 }
      );
    }
    const bundle = buildDisputeEvidenceBundle(path[2]);
    if (!bundle) {
      return NextResponse.json({ detail: 'Operation not found for evidence bundle.' }, { status: 404 });
    }
    return NextResponse.json({ bundle });
  }

  // GET /api/v2/governance/payments/overview
  if (sub === 'payments/overview') {
    const includeArchived = req.nextUrl.searchParams.get('includeArchived') === 'true';
    const visibleShipments = store.shipments.filter((s) => {
      if (s.deleted) return false;
      if (!includeArchived && s.archived) return false;
      if (isPlatformOrSuperAdmin(user)) return true;
      return canAccessShipment(user, s);
    });
    const visibleShipmentIds = new Set(visibleShipments.map((s) => s.id));
    const summaries = visibleShipments
      .map((s) => computeOperationPaymentSummary(s.id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const scopedTransactions = isPlatformOrSuperAdmin(user)
      ? gov.paymentTransactions.slice(0, 40)
      : gov.paymentTransactions
          .filter(
            (tx) =>
              visibleShipmentIds.has(tx.operationId) ||
              (tx.tenantSlug || '').toLowerCase() === (user.tenant_slug || '').toLowerCase()
          )
          .slice(0, 40);

    return NextResponse.json({
      paymentMethods: PAYMENT_METHOD_CATALOG,
      summaries,
      recentTransactions: scopedTransactions,
    });
  }

  // GET /api/v2/governance/payments/:operationId
  if (path[1] === 'payments' && path[2]) {
    const summary = computeOperationPaymentSummary(path[2]);
    if (!summary) {
      return NextResponse.json({ detail: 'Operation payment ledger not found.' }, { status: 404 });
    }
    const relatedJournals = store.journalEntries.filter(
      (j) =>
        j.referenceId.includes(summary.operationRef) ||
        j.descriptionEn.includes(summary.operationRef) ||
        summary.transactions.some((tx) => tx.journalEntryId === j.id)
    );
    return NextResponse.json({
      paymentMethods: PAYMENT_METHOD_CATALOG,
      summary,
      journals: relatedJournals,
    });
  }

  // GET /api/v2/governance/email/config
  if (sub === 'email/config') {
    const reqSlug = req.nextUrl.searchParams.get('tenantSlug') || (isPlatformOrSuperAdmin(user) ? 'platform' : user?.tenant_slug || 'platform');
    const config = gov.emailConfigs[reqSlug] || gov.emailConfigs.platform;
    const rules = gov.autoReplyRules.filter(
      (r) => r.tenantSlug === reqSlug || r.tenantSlug === 'platform'
    );
    const recentEmails = comms.outbox.filter((o) => o.channel === 'EMAIL').slice(0, 20);
    return NextResponse.json({
      config,
      autoReplyRules: rules,
      recentEmails,
      availableTenants: Object.keys(gov.emailConfigs),
    });
  }

  // GET /api/v2/governance/users — RBAC-scoped Users Control Panel
  if (sub === 'users') {
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required to inspect Users Control Panel.' }, { status: 401 });
    }
    const isGlobal = isPlatformOrSuperAdmin(user);
    const filteredUsers = store.users.filter((u) => {
      if (isGlobal) return true;
      return u.tenant_slug.toLowerCase() === user.tenant_slug.toLowerCase();
    });

    const records: ManagedUserRecord[] = filteredUsers.map((u) => {
      const govState = gov.userStatuses[u.id];
      return {
        id: u.id,
        email: u.email,
        phone: u.phone,
        full_name_en: u.full_name_en,
        full_name_ar: u.full_name_ar,
        role: u.role,
        active_role: u.active_role,
        available_roles: u.available_roles,
        tenant_slug: u.tenant_slug,
        tenant_name_en: u.tenant_name_en,
        tenant_name_ar: u.tenant_name_ar,
        tenant_type: u.tenant_type,
        avatar_url: u.avatar_url,
        two_factor_enabled: u.two_factor_enabled,
        kyc_verified: u.kyc_verified,
        accountStatus: govState?.status || (u.is_active === false ? 'SUSPENDED' : 'ACTIVE'),
        suspendedReason: govState?.reason,
        updatedAt: govState?.updatedAt,
      };
    });

    return NextResponse.json({
      scope: isGlobal ? 'PLATFORM_ALL' : 'TENANT_SCOPED',
      users: records,
    });
  }

  // GET /api/v2/governance/items — RBAC-scoped Items & Records Control Panel
  if (sub === 'items') {
    const includeArchived = req.nextUrl.searchParams.get('includeArchived') === 'true';
    const includeDeleted = req.nextUrl.searchParams.get('includeDeleted') === 'true' && isPlatformOrSuperAdmin(user);
    const isGlobal = !user || isPlatformOrSuperAdmin(user);
    const tenantSlug = (user?.tenant_slug || '').toLowerCase();

    const shipments = store.shipments
      .filter((s) => {
        if (s.deleted && !includeDeleted) return false;
        if (s.archived && !includeArchived) return false;
        if (isGlobal) return true;
        return canAccessShipment(user!, s);
      })
      .map((s) => ({
        ...s,
        paymentSummary: computeOperationPaymentSummary(s.id),
      }));

    const trucks = store.trucks.filter((tr) => {
      if (tr.deleted && !includeDeleted) return false;
      if (tr.archived && !includeArchived) return false;
      if (isGlobal) return true;
      return (tr.carrier_slug || '').toLowerCase() === tenantSlug || user?.tenant_type === 'HYBRID';
    });

    const skus = gov.skuCatalog.filter((item) => {
      if (item.deleted && !includeDeleted) return false;
      if (item.archived && !includeArchived) return false;
      if (isGlobal) return true;
      return item.tenantSlug.toLowerCase() === tenantSlug;
    });

    return NextResponse.json({
      shipments,
      trucks,
      skus,
      rentals: store.rentals,
      journalsCount: store.journalEntries.length,
    });
  }

  return NextResponse.json({ detail: `Unknown governance GET route: /api/v2/${path.join('/')}` }, { status: 404 });
}

// ============================================================================
// POST /api/v2/governance/*
// ============================================================================

export async function handleGovernancePost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for operational governance and financial mutations.' },
      { status: 401 }
    );
  }
  const clientIp = extractClientIp(req);
  const store = getStore();
  const gov = getGovernanceStore();
  const adminStore = getAdminStore();

  // --------------------------------------------------------------------------
  // 1. EMAIL PREVIEW (safe read-like render)
  // --------------------------------------------------------------------------
  if (sub === 'email/preview') {
    const templateId = String(body.templateId || 'INVOICE_RECEIPT').toUpperCase() as BrandedEmailTemplateId;
    const preview = renderBrandedEmailTemplate({
      templateId,
      tenantSlug: typeof body.tenantSlug === 'string' ? body.tenantSlug : user?.tenant_slug || 'platform',
      recipientName: typeof body.recipientName === 'string' ? body.recipientName.slice(0, 80) : undefined,
      operationRef: typeof body.operationRef === 'string' ? body.operationRef.slice(0, 40) : undefined,
      amountUsdCents: Number.isFinite(Number(body.amountUsdCents)) ? Math.round(Number(body.amountUsdCents)) : undefined,
      customMessageEn: typeof body.customMessageEn === 'string' ? body.customMessageEn.slice(0, 600) : undefined,
      customMessageAr: typeof body.customMessageAr === 'string' ? body.customMessageAr.slice(0, 600) : undefined,
    });
    return NextResponse.json({ preview });
  }

  // All mutating governance endpoints require an authenticated user session
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for operational governance and financial mutations.' },
      { status: 401 }
    );
  }

  // --------------------------------------------------------------------------
  // 2. PAYMENT LIFECYCLE: FULL & PARTIAL PAYMENT (US GAAP Balanced)
  // --------------------------------------------------------------------------
  if (sub === 'payments/record') {
    const billingProfile = resolveTenantBillingFinanceProfile(
      user.tenant_type,
      user.role,
      user.active_role
    );
    if (!billingProfile.canRecordOrRefundPayments) {
      return NextResponse.json(
        {
          code: 'PAYMENT_ROLE_FORBIDDEN',
          detail: `Forbidden: Role '${user.role}' (${billingProfile.roleClass}) cannot record payment settlements.`,
        },
        { status: 403 }
      );
    }
    const operationId = String(body.operationId || '').trim();
    const shipment = findShipmentByAnyIdentifier(operationId);
    if (!shipment) {
      return NextResponse.json({ detail: 'Operation not found.' }, { status: 404 });
    }
    if (!canAccessShipment(user, shipment)) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant payment mutation blocked.' }, { status: 403 });
    }

    const summaryBefore = computeOperationPaymentSummary(shipment.id)!;
    if (summaryBefore.isHeld) {
      return NextResponse.json(
        { detail: 'Payment is currently on hold. Release the hold before posting new settlements.' },
        { status: 409 }
      );
    }

    const paymentMode = String(body.mode || 'PARTIAL').toUpperCase();
    const paymentMethod = parsePaymentMethod(body.paymentMethod);
    if (
      paymentMethod === 'QUICKPAY_48H' &&
      !billingProfile.allowedPaymentMethods.includes('QUICKPAY_48H')
    ) {
      return NextResponse.json(
        {
          code: 'PAYMENT_METHOD_TENANT_FORBIDDEN',
          detail: `Forbidden: Payment method '${paymentMethod}' is not enabled for tenant type '${billingProfile.canonicalType}'.`,
        },
        { status: 403 }
      );
    }
    const displayCurrency = parseCurrency(body.displayCurrency || user.currency);
    const requestedCents =
      paymentMode === 'FULL'
        ? summaryBefore.remainingBalanceCents
        : Math.round(Number(body.amountCents) || 0);

    if (!Number.isSafeInteger(requestedCents) || requestedCents <= 0) {
      return NextResponse.json(
        { detail: 'Payment amount must be a strictly positive integer in USD cents.' },
        { status: 400 }
      );
    }
    if (requestedCents > summaryBefore.remainingBalanceCents && summaryBefore.remainingBalanceCents > 0) {
      return NextResponse.json(
        {
          detail: `Payment (${requestedCents} cents) exceeds remaining balance (${summaryBefore.remainingBalanceCents} cents).`,
        },
        { status: 400 }
      );
    }

    const isPartial = requestedCents < summaryBefore.remainingBalanceCents;
    const { lines } = buildPaymentSettlementJournal({
      amountCents: requestedCents,
      paymentMethod,
      isPartial,
      operationRef: shipment.ref,
    });

    const refCode = `RCP-${shipment.ref.replace(/^TRK-/, '')}-${Date.now().toString().slice(-4)}`;
    const journal = postBalancedGovernanceJournal({
      reference: `${refCode} (${shipment.ref})`,
      descriptionEn: `${isPartial ? 'Partial' : 'Full'} payment via ${paymentMethod} on ${shipment.ref}`,
      descriptionAr: `دفعة ${isPartial ? 'جزئية' : 'كاملة'} عبر ${paymentMethod} للشحنة ${shipment.ref}`,
      lines,
    });

    const remainingAfter = Math.max(0, summaryBefore.remainingBalanceCents - requestedCents);
    const noteText = String(body.notes || '').trim().slice(0, 240);
    const tx: PaymentTransactionRecord = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      referenceCode: refCode,
      operationId: shipment.id,
      operationRef: shipment.ref,
      tenantSlug: user.tenant_slug,
      kind: isPartial ? 'PARTIAL_PAYMENT' : 'FULL_PAYMENT',
      paymentMethod,
      amountCents: requestedCents,
      feeCents: paymentMethod === 'QUICKPAY_48H' ? Math.round((requestedCents * 250) / 10_000) : 0,
      remainingBalanceAfterCents: remainingAfter,
      displayCurrency,
      notesEn: noteText || `${isPartial ? 'Partial' : 'Full'} payment posted via ${paymentMethod}.`,
      notesAr: noteText || `تم ترحيل دفعة ${isPartial ? 'جزئية' : 'كاملة'} عبر ${paymentMethod}.`,
      journalEntryId: journal.id,
      journalBalanced: journal.totalDebitCents === journal.totalCreditCents,
      actorName: user.full_name_en,
      actorRole: user.role,
      createdAt: new Date().toISOString(),
    };

    gov.paymentTransactions.unshift(tx);
    if (remainingAfter === 0) {
      shipment.escrowStatus = shipment.status === 'DELIVERED' ? 'RELEASED_SETTLED' : 'FUNDED';
      if (shipment.status === 'ASSIGNED' || shipment.status === 'PUBLISHED' || shipment.status === 'BIDDING') {
        shipment.status = 'ESCROW_FUNDED';
      }
    }

    const fmtEn = formatCurrencyFromUsdCents(requestedCents, displayCurrency, 'en', store.fxRates);
    const fmtAr = formatCurrencyFromUsdCents(requestedCents, displayCurrency, 'ar', store.fxRates);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'ESCROW_FUNDED',
      actorName: user.full_name_en,
      actorRole: user.role,
      titleEn: `${isPartial ? 'Partial' : 'Full'} Payment Posted (${fmtEn})`,
      titleAr: `قيد دفعة ${isPartial ? 'جزئية' : 'كاملة'} (${fmtAr})`,
      notes: `Receipt ${refCode} · Method: ${paymentMethod} · Balanced Journal ${journal.id}`,
    });

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
      action: isPartial ? 'PAYMENT_PARTIAL_POSTED' : 'PAYMENT_FULL_POSTED',
      targetType: 'SHIPMENT',
      targetId: shipment.id,
      summaryEn: `Posted ${fmtEn} (${requestedCents}¢) via ${paymentMethod} on ${shipment.ref}; journal ${journal.id} balanced.`,
      summaryAr: `تم ترحيل ${fmtAr} عبر ${paymentMethod} للشحنة ${shipment.ref} بقيد متوازن ${journal.id}.`,
      twoFactorVerified: false,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ESCROW_SETTLEMENT',
      priority: 'NORMAL',
      titleEn: `Payment Receipt ${refCode} · ${shipment.ref}`,
      titleAr: `إيصال سداد ${refCode} · ${shipment.ref}`,
      bodyEn: `${fmtEn} recorded via ${paymentMethod}. Remaining balance: ${formatCurrencyFromUsdCents(remainingAfter, displayCurrency, 'en', store.fxRates)}.`,
      bodyAr: `تم تسجيل ${fmtAr} عبر ${paymentMethod}. الرصيد المتبقي: ${formatCurrencyFromUsdCents(remainingAfter, displayCurrency, 'ar', store.fxRates)}.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json(
      {
        ok: true,
        transaction: tx,
        journal,
        summary: computeOperationPaymentSummary(shipment.id),
      },
      { status: 201 }
    );
  }

  // --------------------------------------------------------------------------
  // 3. PAYMENT HOLD / RELEASE (US GAAP Reserve 2150)
  // --------------------------------------------------------------------------
  if (sub === 'payments/hold') {
    const billingProfile = resolveTenantBillingFinanceProfile(
      user.tenant_type,
      user.role,
      user.active_role
    );
    if (!billingProfile.canRecordOrRefundPayments) {
      return NextResponse.json(
        {
          code: 'PAYMENT_ROLE_FORBIDDEN',
          detail: `Forbidden: Role '${user.role}' (${billingProfile.roleClass}) cannot place or release payment holds.`,
        },
        { status: 403 }
      );
    }
    const operationId = String(body.operationId || '').trim();
    const shipment = findShipmentByAnyIdentifier(operationId);
    if (!shipment) {
      return NextResponse.json({ detail: 'Operation not found.' }, { status: 404 });
    }
    if (!canAccessShipment(user, shipment) && !isPlatformOrSuperAdmin(user)) {
      return NextResponse.json({ detail: 'Forbidden: Unauthorized payment hold action.' }, { status: 403 });
    }

    const action = String(body.action || 'PLACE').toUpperCase();
    const reason = String(body.reason || 'Compliance / ePOD verification review').trim().slice(0, 240);
    const summaryBefore = computeOperationPaymentSummary(shipment.id)!;

    if (action === 'PLACE') {
      const holdAmt = Math.round(Number(body.amountCents) || Math.max(summaryBefore.paidCents, summaryBefore.contractTotalCents));
      if (!Number.isSafeInteger(holdAmt) || holdAmt <= 0) {
        return NextResponse.json({ detail: 'Hold amount must be a positive integer in USD cents.' }, { status: 400 });
      }
      const { lines } = buildPaymentHoldJournal({
        amountCents: holdAmt,
        isRelease: false,
        operationRef: shipment.ref,
        reason,
      });
      const refCode = `HLD-${shipment.ref.replace(/^TRK-/, '')}-${Date.now().toString().slice(-4)}`;
      const journal = postBalancedGovernanceJournal({
        reference: `${refCode} (${shipment.ref})`,
        descriptionEn: `Payment hold placed on ${shipment.ref}: ${reason}`,
        descriptionAr: `تجميد مالي على الشحنة ${shipment.ref}: ${reason}`,
        lines,
      });

      gov.activeHolds[shipment.id] = {
        operationId: shipment.id,
        heldCents: holdAmt,
        reason,
        placedAt: new Date().toISOString(),
        placedBy: user.full_name_en,
      };
      shipment.paymentHoldActive = true;
      shipment.paymentHoldReason = reason;
      shipment.escrowStatus = 'DISPUTED';

      const tx: PaymentTransactionRecord = {
        id: `pay-${crypto.randomUUID().slice(0, 8)}`,
        referenceCode: refCode,
        operationId: shipment.id,
        operationRef: shipment.ref,
        tenantSlug: user.tenant_slug,
        kind: 'PAYMENT_HOLD',
        paymentMethod: 'ESCROW_WALLET',
        amountCents: holdAmt,
        feeCents: 0,
        remainingBalanceAfterCents: summaryBefore.remainingBalanceCents,
        displayCurrency: parseCurrency(body.displayCurrency || user.currency),
        reasonCode: String(body.reasonCode || 'POD_DISPUTE_HOLD'),
        notesEn: `Payment hold placed: ${reason}`,
        notesAr: `تم تجميد الدفعة: ${reason}`,
        journalEntryId: journal.id,
        journalBalanced: true,
        actorName: user.full_name_en,
        actorRole: user.role,
        createdAt: new Date().toISOString(),
      };
      gov.paymentTransactions.unshift(tx);

      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug: user.tenant_slug,
        scope: 'PLATFORM_ADMIN',
        action: 'PAYMENT_HOLD_PLACED',
        targetType: 'SHIPMENT',
        targetId: shipment.id,
        summaryEn: `Placed hold (${holdAmt}¢) on ${shipment.ref}: ${reason}`,
        summaryAr: `تم تجميد مبلغ (${holdAmt} سنت) على الشحنة ${shipment.ref}: ${reason}`,
        twoFactorVerified: false,
        clientIp,
      });

      return NextResponse.json(
        { ok: true, transaction: tx, journal, summary: computeOperationPaymentSummary(shipment.id) },
        { status: 201 }
      );
    }

    // RELEASE HOLD
    const existingHold = gov.activeHolds[shipment.id];
    if (!existingHold) {
      return NextResponse.json({ detail: 'No active payment hold found for this operation.' }, { status: 400 });
    }
    const { lines } = buildPaymentHoldJournal({
      amountCents: existingHold.heldCents,
      isRelease: true,
      operationRef: shipment.ref,
      reason,
    });
    const refCode = `REL-${shipment.ref.replace(/^TRK-/, '')}-${Date.now().toString().slice(-4)}`;
    const journal = postBalancedGovernanceJournal({
      reference: `${refCode} (${shipment.ref})`,
      descriptionEn: `Payment hold released on ${shipment.ref}: ${reason}`,
      descriptionAr: `فك التجميد المالي على الشحنة ${shipment.ref}: ${reason}`,
      lines,
    });

    delete gov.activeHolds[shipment.id];
    shipment.paymentHoldActive = false;
    shipment.paymentHoldReason = undefined;
    shipment.escrowStatus = 'FUNDED';

    const tx: PaymentTransactionRecord = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      referenceCode: refCode,
      operationId: shipment.id,
      operationRef: shipment.ref,
      tenantSlug: user.tenant_slug,
      kind: 'HOLD_RELEASE',
      paymentMethod: 'ESCROW_WALLET',
      amountCents: existingHold.heldCents,
      feeCents: 0,
      remainingBalanceAfterCents: summaryBefore.remainingBalanceCents,
      displayCurrency: parseCurrency(body.displayCurrency || user.currency),
      reasonCode: 'HOLD_RELEASED',
      notesEn: `Hold released: ${reason}`,
      notesAr: `تم فك التجميد المالي: ${reason}`,
      journalEntryId: journal.id,
      journalBalanced: true,
      actorName: user.full_name_en,
      actorRole: user.role,
      createdAt: new Date().toISOString(),
    };
    gov.paymentTransactions.unshift(tx);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'PLATFORM_ADMIN',
      action: 'PAYMENT_HOLD_RELEASED',
      targetType: 'SHIPMENT',
      targetId: shipment.id,
      summaryEn: `Released payment hold (${existingHold.heldCents}¢) on ${shipment.ref}: ${reason}`,
      summaryAr: `تم فك التجميد المالي (${existingHold.heldCents} سنت) على الشحنة ${shipment.ref}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json(
      { ok: true, transaction: tx, journal, summary: computeOperationPaymentSummary(shipment.id) },
      { status: 201 }
    );
  }

  // --------------------------------------------------------------------------
  // 4. FULL / PARTIAL REFUND ("Payment Back" / Counter-Balancing Reversal Journal)
  // --------------------------------------------------------------------------
  if (sub === 'payments/refund') {
    const billingProfile = resolveTenantBillingFinanceProfile(
      user.tenant_type,
      user.role,
      user.active_role
    );
    if (!billingProfile.canRecordOrRefundPayments) {
      return NextResponse.json(
        {
          code: 'PAYMENT_ROLE_FORBIDDEN',
          detail: `Forbidden: Role '${user.role}' (${billingProfile.roleClass}) cannot issue refunds.`,
        },
        { status: 403 }
      );
    }
    const operationId = String(body.operationId || '').trim();
    const shipment = findShipmentByAnyIdentifier(operationId);
    if (!shipment) {
      return NextResponse.json({ detail: 'Operation not found.' }, { status: 404 });
    }
    if (!isAnyAdminOrOperator(user)) {
      return NextResponse.json(
        { detail: 'Forbidden: Authorized Finance, Shipper Admin, or Platform Ops role required for refunds.' },
        { status: 403 }
      );
    }

    const summaryBefore = computeOperationPaymentSummary(shipment.id)!;
    const refundableMaxCents = Math.max(0, summaryBefore.paidCents - summaryBefore.refundedCents);
    if (refundableMaxCents <= 0) {
      return NextResponse.json(
        { detail: 'No refundable paid balance remains on this operation.' },
        { status: 400 }
      );
    }

    const mode = String(body.mode || 'PARTIAL').toUpperCase();
    const refundCents =
      mode === 'FULL' ? refundableMaxCents : Math.round(Number(body.amountCents) || 0);

    if (!Number.isSafeInteger(refundCents) || refundCents <= 0 || refundCents > refundableMaxCents) {
      return NextResponse.json(
        { detail: `Refund must be between 1 and ${refundableMaxCents} USD cents.` },
        { status: 400 }
      );
    }

    const paymentMethod = parsePaymentMethod(body.paymentMethod);
    const reason = String(body.reason || 'Approved credit memo / payment-back refund').trim().slice(0, 240);
    const isFullRefund = refundCents === refundableMaxCents;

    const { lines } = buildRefundReversalJournal({
      refundCents,
      paymentMethod,
      operationRef: shipment.ref,
      reason,
      isFullRefund,
    });

    const refCode = `RFN-${shipment.ref.replace(/^TRK-/, '')}-${Date.now().toString().slice(-4)}`;
    const journal = postBalancedGovernanceJournal({
      reference: `${refCode} (${shipment.ref})`,
      descriptionEn: `${isFullRefund ? 'Full' : 'Partial'} refund reversal on ${shipment.ref}: ${reason}`,
      descriptionAr: `قيد عكسي لاسترداد ${isFullRefund ? 'كامل' : 'جزئي'} على ${shipment.ref}: ${reason}`,
      lines,
    });

    // Clear active hold if full refund clears the escrow
    if (isFullRefund && gov.activeHolds[shipment.id]) {
      delete gov.activeHolds[shipment.id];
      shipment.paymentHoldActive = false;
      shipment.paymentHoldReason = undefined;
    }
    if (isFullRefund) {
      shipment.escrowStatus = 'REFUNDED';
    }

    const summaryAfterCalc = Math.min(summaryBefore.contractTotalCents, summaryBefore.remainingBalanceCents + refundCents);
    const tx: PaymentTransactionRecord = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      referenceCode: refCode,
      operationId: shipment.id,
      operationRef: shipment.ref,
      tenantSlug: user.tenant_slug,
      kind: isFullRefund ? 'FULL_REFUND' : 'PARTIAL_REFUND',
      paymentMethod,
      amountCents: refundCents,
      feeCents: 0,
      remainingBalanceAfterCents: summaryAfterCalc,
      displayCurrency: parseCurrency(body.displayCurrency || user.currency),
      reasonCode: String(body.reasonCode || 'PAYMENT_BACK_REFUND'),
      notesEn: `${isFullRefund ? 'Full' : 'Partial'} refund / payment-back: ${reason}`,
      notesAr: `استرداد / إرجاع دفعة (${isFullRefund ? 'كامل' : 'جزئي'}): ${reason}`,
      journalEntryId: journal.id,
      journalBalanced: journal.totalDebitCents === journal.totalCreditCents,
      actorName: user.full_name_en,
      actorRole: user.role,
      createdAt: new Date().toISOString(),
    };
    gov.paymentTransactions.unshift(tx);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
      action: isFullRefund ? 'PAYMENT_FULL_REFUND' : 'PAYMENT_PARTIAL_REFUND',
      targetType: 'SHIPMENT',
      targetId: shipment.id,
      summaryEn: `Processed ${isFullRefund ? 'full' : 'partial'} refund (${refundCents}¢) on ${shipment.ref} via balanced reversal ${journal.id}.`,
      summaryAr: `تم تنفيذ استرداد ${isFullRefund ? 'كامل' : 'جزئي'} (${refundCents} سنت) على ${shipment.ref} بقيد عكسي متوازن ${journal.id}.`,
      twoFactorVerified: false,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ESCROW_SETTLEMENT',
      priority: 'HIGH',
      titleEn: `Refund / Payment-Back Issued (${refCode})`,
      titleAr: `تم إصدار استرداد مالي (${refCode})`,
      bodyEn: `Counter-balancing credit memo ${journal.id} issued for ${shipment.ref}: ${reason}`,
      bodyAr: `تم إصدار إشعار دائن عكسي متوازن ${journal.id} للشحنة ${shipment.ref}: ${reason}`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json(
      { ok: true, transaction: tx, journal, summary: computeOperationPaymentSummary(shipment.id) },
      { status: 201 }
    );
  }

  // --------------------------------------------------------------------------
  // 5. OPERATION LIFECYCLE: CLOSE, ARCHIVE, RESTORE, CANCEL, REOPEN
  // --------------------------------------------------------------------------
  if (sub === 'operations/lifecycle') {
    const operationId = String(body.operationId || '').trim();
    const shipment = findShipmentByAnyIdentifier(operationId);
    if (!shipment) {
      return NextResponse.json({ detail: 'Operation not found.' }, { status: 404 });
    }
    if (!canAccessShipment(user, shipment)) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant lifecycle mutation blocked.' }, { status: 403 });
    }

    const action = String(body.action || '').toUpperCase() as OperationLifecycleAction;
    const reason = String(body.reason || '').trim().slice(0, 240);
    const nowIso = new Date().toISOString();

    if (action === 'CLOSE_COMPLETE') {
      const summary = computeOperationPaymentSummary(shipment.id)!;
      if (summary.isHeld) {
        return NextResponse.json(
          { detail: 'Cannot close an operation while a payment hold is active.' },
          { status: 409 }
        );
      }
      shipment.status = 'SETTLED';
      shipment.closedAt = nowIso;
    } else if (action === 'ARCHIVE') {
      shipment.archived = true;
      shipment.archivedAt = nowIso;
    } else if (action === 'RESTORE') {
      shipment.archived = false;
      shipment.archivedAt = undefined;
      shipment.deleted = false;
    } else if (action === 'CANCEL') {
      if (shipment.status === 'DELIVERED' || shipment.status === 'SETTLED') {
        return NextResponse.json(
          { detail: 'Delivered or settled operations cannot be cancelled; process a refund credit memo instead.' },
          { status: 409 }
        );
      }
      shipment.status = 'CANCELLED';
      shipment.cancelledAt = nowIso;
      shipment.cancelReason = reason || 'Cancelled by authorized operator';
    } else if (action === 'REOPEN') {
      if (!isPlatformOrSuperAdmin(user) && user.role !== 'SHIPPER_ADMIN') {
        return NextResponse.json({ detail: 'Forbidden: Admin role required to reopen closed/cancelled operations.' }, { status: 403 });
      }
      shipment.status = 'PUBLISHED';
      shipment.closedAt = undefined;
      shipment.cancelledAt = undefined;
      shipment.archived = false;
    } else {
      return NextResponse.json({ detail: `Unsupported lifecycle action: ${action}` }, { status: 400 });
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
      action: `OPERATION_${action}`,
      targetType: 'SHIPMENT',
      targetId: shipment.id,
      summaryEn: `Executed ${action} on ${shipment.ref}${reason ? ` (${reason})` : ''}.`,
      summaryAr: `تم تنفيذ ${action} على الشحنة ${shipment.ref}${reason ? ` (${reason})` : ''}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({
      ok: true,
      shipment,
      summary: computeOperationPaymentSummary(shipment.id),
    });
  }

  // --------------------------------------------------------------------------
  // 6. EMAIL CONFIGURATION, TEST SEND & AUTO-REPLY RULES
  // --------------------------------------------------------------------------
  if (sub === 'email/config') {
    const targetSlug = String(body.tenantSlug || (isPlatformOrSuperAdmin(user) ? 'platform' : user.tenant_slug)).trim().toLowerCase();
    if (targetSlug === 'platform' && !isPlatformOrSuperAdmin(user)) {
      return NextResponse.json({ detail: 'Forbidden: Only Platform Ops or Super Admin can modify global email config.' }, { status: 403 });
    }
    if (targetSlug !== 'platform' && !isPlatformOrSuperAdmin(user) && targetSlug !== user.tenant_slug.toLowerCase()) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant email config mutation blocked.' }, { status: 403 });
    }

    const existing = gov.emailConfigs[targetSlug] || { ...gov.emailConfigs.platform, tenantSlug: targetSlug };
    const senderEmail = String(body.senderEmail || existing.senderEmail).trim().toLowerCase();
    const replyToEmail = String(body.replyToEmail || existing.replyToEmail).trim().toLowerCase();
    if (!senderEmail.includes('@') || !replyToEmail.includes('@')) {
      return NextResponse.json({ detail: 'Valid senderEmail and replyToEmail addresses are required.' }, { status: 400 });
    }

    const updated = {
      ...existing,
      senderNameEn: String(body.senderNameEn || existing.senderNameEn).trim().slice(0, 100),
      senderNameAr: String(body.senderNameAr || existing.senderNameAr).trim().slice(0, 100),
      senderEmail,
      replyToEmail,
      smtpHost: String(body.smtpHost || existing.smtpHost).trim().slice(0, 120),
      smtpPort: Math.min(65535, Math.max(25, Number(body.smtpPort) || existing.smtpPort)),
      smtpUseTls: body.smtpUseTls !== undefined ? Boolean(body.smtpUseTls) : existing.smtpUseTls,
      brandPrimaryColor: /^#[0-9a-f]{3,8}$/i.test(String(body.brandPrimaryColor || ''))
        ? String(body.brandPrimaryColor)
        : existing.brandPrimaryColor,
      signatureEn: String(body.signatureEn || existing.signatureEn).trim().slice(0, 240),
      signatureAr: String(body.signatureAr || existing.signatureAr).trim().slice(0, 240),
      footerLegalEn: String(body.footerLegalEn || existing.footerLegalEn).trim().slice(0, 320),
      footerLegalAr: String(body.footerLegalAr || existing.footerLegalAr).trim().slice(0, 320),
      supportWhatsApp: String(body.supportWhatsApp || existing.supportWhatsApp).trim().slice(0, 32),
      updatedAt: new Date().toISOString(),
      updatedBy: user.full_name_en,
    };

    gov.emailConfigs[targetSlug] = updated;
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: targetSlug,
      scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
      action: 'EMAIL_CONFIG_UPDATED',
      targetType: 'EMAIL_CONFIG',
      targetId: targetSlug,
      summaryEn: `Updated branded email settings for ${targetSlug} (${senderEmail}).`,
      summaryAr: `تم تحديث إعدادات البريد الإلكتروني المخصص لـ ${targetSlug} (${senderEmail}).`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ ok: true, config: updated });
  }

  if (sub === 'email/test-send') {
    const to = String(body.to || user.email).trim().toLowerCase();
    if (!to.includes('@')) {
      return NextResponse.json({ detail: 'Valid recipient email is required.' }, { status: 400 });
    }
    const templateId = String(body.templateId || 'INVOICE_RECEIPT').toUpperCase() as BrandedEmailTemplateId;
    const opRef = typeof body.operationRef === 'string' && body.operationRef.trim() ? body.operationRef.trim() : 'TRK-REF-001';
    const preview = renderBrandedEmailTemplate({
      templateId,
      tenantSlug: typeof body.tenantSlug === 'string' ? body.tenantSlug : user.tenant_slug,
      recipientName: user.full_name_en,
      operationRef: opRef,
    });

    const dispatch = await sendOperationalEmail({
      to,
      templateType: 'INVOICE_PAYOUT',
      subjectEn: preview.subjectEn,
      subjectAr: preview.subjectAr,
      bodyEn: preview.textEn,
      bodyAr: preview.textAr,
      operationId: opRef,
    });

    return NextResponse.json({ ok: true, dispatch, preview }, { status: 201 });
  }

  if (sub === 'email/auto-replies') {
    const ruleId = String(body.id || '').trim();
    const existingIdx = gov.autoReplyRules.findIndex((r) => r.id === ruleId);
    const nowIso = new Date().toISOString();

    if (existingIdx !== -1) {
      const prev = gov.autoReplyRules[existingIdx];
      gov.autoReplyRules[existingIdx] = {
        ...prev,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : prev.enabled,
        slaHours: Math.min(72, Math.max(1, Number(body.slaHours) || prev.slaHours)),
        afterHoursOnly: body.afterHoursOnly !== undefined ? Boolean(body.afterHoursOnly) : prev.afterHoursOnly,
        subjectEn: typeof body.subjectEn === 'string' ? body.subjectEn.trim().slice(0, 160) : prev.subjectEn,
        subjectAr: typeof body.subjectAr === 'string' ? body.subjectAr.trim().slice(0, 160) : prev.subjectAr,
        bodyEn: typeof body.bodyEn === 'string' ? body.bodyEn.trim().slice(0, 600) : prev.bodyEn,
        bodyAr: typeof body.bodyAr === 'string' ? body.bodyAr.trim().slice(0, 600) : prev.bodyAr,
        updatedAt: nowIso,
      };
      return NextResponse.json({ ok: true, rule: gov.autoReplyRules[existingIdx] });
    }

    const newRule: AutoReplyRule = {
      id: `ar-${crypto.randomUUID().slice(0, 6)}`,
      tenantSlug: isPlatformOrSuperAdmin(user) ? 'platform' : user.tenant_slug,
      triggerType: (String(body.triggerType || 'INBOUND_INQUIRY').toUpperCase() as AutoReplyRule['triggerType']),
      enabled: body.enabled !== false,
      nameEn: String(body.nameEn || 'Custom Auto-Responder').trim().slice(0, 100),
      nameAr: String(body.nameAr || 'رد تلقائي مخصص').trim().slice(0, 100),
      slaHours: Math.min(72, Math.max(1, Number(body.slaHours) || 2)),
      afterHoursOnly: Boolean(body.afterHoursOnly),
      includeTrackingLink: body.includeTrackingLink !== false,
      includeWhatsAppLink: body.includeWhatsAppLink !== false,
      subjectEn: String(body.subjectEn || 'Received — Ref {{reference}}').trim().slice(0, 160),
      subjectAr: String(body.subjectAr || 'تم الاستلام — مرجع {{reference}}').trim().slice(0, 160),
      bodyEn: String(body.bodyEn || 'Thank you. Reference {{reference}} received; response within {{sla_hours}}h.').trim().slice(0, 600),
      bodyAr: String(body.bodyAr || 'شكراً لتواصلك. تم استلام الطلب {{reference}} وسيتم الرد خلال {{sla_hours}} ساعة.').trim().slice(0, 600),
      updatedAt: nowIso,
    };
    gov.autoReplyRules.unshift(newRule);
    return NextResponse.json({ ok: true, rule: newRule }, { status: 201 });
  }

  if (sub === 'email/auto-replies/trigger') {
    const triggerType = String(body.triggerType || 'INBOUND_INQUIRY').toUpperCase() as AutoReplyRule['triggerType'];
    const recipientEmail = String(body.recipientEmail || user.email).trim().toLowerCase();
    const referenceCode = String(body.referenceCode || `INQ-${Date.now().toString().slice(-4)}`).trim();
    const result = await triggerAutoReplyRule({
      triggerType,
      recipientEmail,
      referenceCode,
      tenantSlug: typeof body.tenantSlug === 'string' ? body.tenantSlug : user.tenant_slug,
    });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  }

  // --------------------------------------------------------------------------
  // 7. USERS CONTROL PANEL: AMEND, ROLE/TENANT SWITCH, SUSPEND, ARCHIVE, SOFT-DELETE
  // --------------------------------------------------------------------------
  if (path[1] === 'users' && path[2] && path[3] === 'update') {
    const targetUserId = path[2];
    const targetUser = store.users.find((u) => u.id === targetUserId);
    if (!targetUser) {
      return NextResponse.json({ detail: 'Target user not found.' }, { status: 404 });
    }

    const isSuper = user.role === 'SUPER_ADMIN';
    const isPlatOps = user.role === 'PLATFORM_OPS';
    const sameTenantAdmin =
      (user.role === 'SHIPPER_ADMIN' || user.role === 'CARRIER_ADMIN') &&
      targetUser.tenant_slug.toLowerCase() === user.tenant_slug.toLowerCase();

    if (!isSuper && !isPlatOps && !sameTenantAdmin) {
      return NextResponse.json({ detail: 'Forbidden: Insufficient permissions to modify this user.' }, { status: 403 });
    }

    // Privilege escalation guard: Only SUPER_ADMIN can edit a SUPER_ADMIN or assign SUPER_ADMIN role
    if ((targetUser.role === 'SUPER_ADMIN' || String(body.role || '').toUpperCase() === 'SUPER_ADMIN') && !isSuper) {
      return NextResponse.json(
        { detail: 'Forbidden: Only SUPER_ADMIN can modify or assign SUPER_ADMIN privileges.' },
        { status: 403 }
      );
    }

    if (typeof body.full_name_en === 'string' && body.full_name_en.trim().length >= 2) {
      targetUser.full_name_en = body.full_name_en.trim().slice(0, 100);
    }
    if (typeof body.full_name_ar === 'string' && body.full_name_ar.trim().length >= 2) {
      targetUser.full_name_ar = body.full_name_ar.trim().slice(0, 100);
    }
    if (typeof body.role === 'string' && body.role.trim()) {
      targetUser.role = body.role.trim().toUpperCase();
    }
    if (typeof body.kyc_verified === 'boolean' && (isSuper || isPlatOps)) {
      targetUser.kyc_verified = body.kyc_verified;
    }
    if (typeof body.two_factor_enabled === 'boolean') {
      targetUser.two_factor_enabled = body.two_factor_enabled;
    }

    const nextStatus = String(body.accountStatus || '').toUpperCase() as GovernanceAccountStatus;
    let nextIsActive: boolean | undefined;
    if (['ACTIVE', 'SUSPENDED', 'ARCHIVED', 'DELETED'].includes(nextStatus)) {
      if (targetUser.id === user.id && nextStatus !== 'ACTIVE') {
        return NextResponse.json({ detail: 'Cannot suspend or delete your own active session.' }, { status: 400 });
      }
      nextIsActive = nextStatus === 'ACTIVE';
      targetUser.is_active = nextIsActive;
      gov.userStatuses[targetUser.id] = {
        status: nextStatus,
        reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : undefined,
        updatedAt: new Date().toISOString(),
      };
    }

    try {
      persistGovernanceUserUpdate({
        id: targetUser.id,
        email: targetUser.email,
        fullNameEn: targetUser.full_name_en,
        fullNameAr: targetUser.full_name_ar,
        role: targetUser.role,
        isActive: nextIsActive,
      });
    } catch {
      return NextResponse.json({ detail: 'Failed to persist user governance update.' }, { status: 500 });
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: targetUser.tenant_slug,
      scope: isSuper ? 'SUPER_ADMIN' : 'PLATFORM_ADMIN',
      action: `USER_GOVERNANCE_${nextStatus || 'AMENDED'}`,
      targetType: 'USER',
      targetId: targetUser.id,
      summaryEn: `Updated user ${targetUser.email} (role=${targetUser.role}, status=${gov.userStatuses[targetUser.id]?.status || 'ACTIVE'}).`,
      summaryAr: `تم تحديث المستخدم ${targetUser.email} (الدور=${targetUser.role}، الحالة=${gov.userStatuses[targetUser.id]?.status || 'ACTIVE'}).`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({
      ok: true,
      user: {
        id: targetUser.id,
        email: targetUser.email,
        full_name_en: targetUser.full_name_en,
        full_name_ar: targetUser.full_name_ar,
        role: targetUser.role,
        kyc_verified: targetUser.kyc_verified,
        two_factor_enabled: targetUser.two_factor_enabled,
        accountStatus: gov.userStatuses[targetUser.id]?.status || 'ACTIVE',
      },
    });
  }

  // --------------------------------------------------------------------------
  // 8. ITEMS & RECORDS CONTROL PANEL: AMEND, CANCEL, ARCHIVE, RESTORE, SOFT/HARD DELETE
  // --------------------------------------------------------------------------
  if (sub === 'items/mutate') {
    const entityType = String(body.entityType || '').toUpperCase();
    const recordId = String(body.id || '').trim();
    const action = String(body.action || '').toUpperCase();
    const nowIso = new Date().toISOString();

    if (entityType === 'SHIPMENT') {
      const idx = store.shipments.findIndex((s) => s.id === recordId || s.ref === recordId);
      if (idx === -1) return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
      const shp = store.shipments[idx];
      if (!canAccessShipment(user, shp)) {
        return NextResponse.json({ detail: 'Forbidden: Cross-tenant shipment modification blocked.' }, { status: 403 });
      }

      if (action === 'AMEND') {
        if (typeof body.titleEn === 'string' && body.titleEn.trim()) shp.titleEn = body.titleEn.trim().slice(0, 140);
        if (typeof body.titleAr === 'string' && body.titleAr.trim()) shp.titleAr = body.titleAr.trim().slice(0, 140);
        if (Number.isSafeInteger(Number(body.rateCents)) && Number(body.rateCents) > 0) {
          shp.rate = Number(body.rateCents);
        }
        if (typeof body.status === 'string' && body.status.trim()) shp.status = body.status.trim().toUpperCase();
      } else if (action === 'CANCEL') {
        shp.status = 'CANCELLED';
        shp.cancelledAt = nowIso;
        shp.cancelReason = String(body.reason || 'Cancelled via Control Panel').slice(0, 200);
      } else if (action === 'ARCHIVE') {
        shp.archived = true;
        shp.archivedAt = nowIso;
      } else if (action === 'RESTORE') {
        shp.archived = false;
        shp.archivedAt = undefined;
        shp.deleted = false;
      } else if (action === 'SOFT_DELETE') {
        shp.deleted = true;
        shp.archived = true;
        shp.archivedAt = nowIso;
      } else if (action === 'HARD_DELETE') {
        const pay = computeOperationPaymentSummary(shp.id);
        const canHardDelete = (shp.status === 'DRAFT' || shp.status === 'CANCELLED') && (pay?.paidCents ?? 0) === 0;
        if (!canHardDelete || !isPlatformOrSuperAdmin(user)) {
          return NextResponse.json(
            {
              detail:
                'Referential safety block: Hard-delete is restricted to Platform/Super Admins for DRAFT or CANCELLED records with zero paid ledger history. Use Archive or Soft Delete instead.',
            },
            { status: 409 }
          );
        }
        store.shipments.splice(idx, 1);
      } else {
        return NextResponse.json({ detail: `Unsupported item action: ${action}` }, { status: 400 });
      }

      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug: user.tenant_slug,
        scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
        action: `SHIPMENT_${action}`,
        targetType: 'SHIPMENT',
        targetId: recordId,
        summaryEn: `${action} applied to shipment ${shp.ref}.`,
        summaryAr: `تم تنفيذ ${action} على الشحنة ${shp.ref}.`,
        twoFactorVerified: false,
        clientIp,
      });
      return NextResponse.json({ ok: true, entityType, id: recordId, action });
    }

    if (entityType === 'TRUCK') {
      const idx = store.trucks.findIndex((t) => t.id === recordId || t.plate === recordId);
      if (idx === -1) return NextResponse.json({ detail: 'Truck unit not found.' }, { status: 404 });
      const tr = store.trucks[idx];
      if (!isPlatformOrSuperAdmin(user) && (tr.carrier_slug || '').toLowerCase() !== user.tenant_slug.toLowerCase()) {
        return NextResponse.json({ detail: 'Forbidden: Cross-tenant truck modification blocked.' }, { status: 403 });
      }

      if (action === 'AMEND') {
        if (typeof body.model === 'string' && body.model.trim()) tr.model = body.model.trim().slice(0, 120);
        if (typeof body.status === 'string' && body.status.trim()) tr.status = body.status.trim().toUpperCase();
        if (Number.isSafeInteger(Number(body.rateCents)) && Number(body.rateCents) > 0) tr.rate = Number(body.rateCents);
      } else if (action === 'CANCEL' || action === 'ARCHIVE') {
        tr.archived = true;
        tr.archivedAt = nowIso;
        tr.status = 'NOT_AVAILABLE';
      } else if (action === 'RESTORE') {
        tr.archived = false;
        tr.archivedAt = undefined;
        tr.deleted = false;
        tr.status = 'AVAILABLE_NOW';
      } else if (action === 'SOFT_DELETE') {
        tr.deleted = true;
        tr.archived = true;
        tr.status = 'NOT_AVAILABLE';
      } else if (action === 'HARD_DELETE') {
        if (tr.assignedShipmentRef || !isPlatformOrSuperAdmin(user)) {
          return NextResponse.json(
            { detail: 'Cannot hard-delete a truck linked to an active shipment or without Platform Admin authority.' },
            { status: 409 }
          );
        }
        store.trucks.splice(idx, 1);
      }
      try {
        persistTruckGovernanceAction({
          id: tr.id,
          plate: tr.plate,
          action: action as 'AMEND' | 'CANCEL' | 'ARCHIVE' | 'RESTORE' | 'SOFT_DELETE' | 'HARD_DELETE',
          model: tr.model,
          status: tr.status,
          rateCents: tr.rate,
        });
      } catch {
        return NextResponse.json({ detail: 'Failed to persist truck governance update.' }, { status: 500 });
      }
      return NextResponse.json({ ok: true, entityType, id: recordId, action });
    }

    if (entityType === 'SKU_ITEM') {
      const idx = gov.skuCatalog.findIndex((k) => k.id === recordId || k.skuCode === recordId);
      if (idx === -1) return NextResponse.json({ detail: 'Warehouse SKU item not found.' }, { status: 404 });
      const item = gov.skuCatalog[idx];
      if (!isPlatformOrSuperAdmin(user) && item.tenantSlug.toLowerCase() !== user.tenant_slug.toLowerCase()) {
        return NextResponse.json({ detail: 'Forbidden: Cross-tenant SKU modification blocked.' }, { status: 403 });
      }

      if (action === 'AMEND') {
        if (typeof body.nameEn === 'string' && body.nameEn.trim()) item.nameEn = body.nameEn.trim().slice(0, 120);
        if (typeof body.nameAr === 'string' && body.nameAr.trim()) item.nameAr = body.nameAr.trim().slice(0, 120);
        if (Number.isFinite(Number(body.quantityOnHand)) && Number(body.quantityOnHand) >= 0) {
          item.quantityOnHand = Math.round(Number(body.quantityOnHand));
          item.status = item.quantityOnHand < 80 ? 'LOW_STOCK' : 'ACTIVE';
        }
        item.updatedAt = nowIso;
      } else if (action === 'CANCEL') {
        item.status = 'CANCELLED';
        item.updatedAt = nowIso;
      } else if (action === 'ARCHIVE') {
        item.archived = true;
        item.status = 'ARCHIVED';
        item.updatedAt = nowIso;
      } else if (action === 'RESTORE') {
        item.archived = false;
        item.deleted = false;
        item.status = item.quantityOnHand < 80 ? 'LOW_STOCK' : 'ACTIVE';
        item.updatedAt = nowIso;
      } else if (action === 'SOFT_DELETE') {
        item.deleted = true;
        item.archived = true;
        item.updatedAt = nowIso;
      } else if (action === 'HARD_DELETE') {
        gov.skuCatalog.splice(idx, 1);
      }
      return NextResponse.json({ ok: true, entityType, id: recordId, action });
    }

    return NextResponse.json({ detail: `Unsupported entityType: ${entityType}` }, { status: 400 });
  }

  // --------------------------------------------------------------------------
  // 9. BATCH BULK ACTIONS (Archive / Restore / Cancel across multiple IDs)
  // --------------------------------------------------------------------------
  if (sub === 'bulk/action') {
    const entityType = String(body.entityType || 'SHIPMENT').toUpperCase();
    const action = String(body.action || 'ARCHIVE').toUpperCase();
    const ids = Array.isArray(body.ids) ? body.ids.map((x) => String(x)).slice(0, 100) : [];
    if (ids.length === 0) {
      return NextResponse.json({ detail: 'Select at least one record for batch action.' }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    let affected = 0;

    for (const id of ids) {
      if (entityType === 'SHIPMENT') {
        const s = store.shipments.find((x) => x.id === id);
        if (!s || !canAccessShipment(user, s)) continue;
        if (action === 'ARCHIVE') {
          s.archived = true;
          s.archivedAt = nowIso;
          affected += 1;
        } else if (action === 'RESTORE') {
          s.archived = false;
          s.archivedAt = undefined;
          s.deleted = false;
          affected += 1;
        } else if (action === 'CANCEL' && s.status !== 'DELIVERED' && s.status !== 'SETTLED') {
          s.status = 'CANCELLED';
          s.cancelledAt = nowIso;
          affected += 1;
        }
      } else if (entityType === 'TRUCK') {
        const tr = store.trucks.find((x) => x.id === id);
        if (!tr || (!isPlatformOrSuperAdmin(user) && (tr.carrier_slug || '').toLowerCase() !== user.tenant_slug.toLowerCase())) continue;
        if (action === 'ARCHIVE') {
          tr.archived = true;
          tr.archivedAt = nowIso;
          tr.status = 'NOT_AVAILABLE';
          affected += 1;
        } else if (action === 'RESTORE') {
          tr.archived = false;
          tr.deleted = false;
          tr.status = 'AVAILABLE_NOW';
          affected += 1;
        }
      } else if (entityType === 'SKU_ITEM') {
        const sk = gov.skuCatalog.find((x) => x.id === id);
        if (!sk || (!isPlatformOrSuperAdmin(user) && sk.tenantSlug.toLowerCase() !== user.tenant_slug.toLowerCase())) continue;
        if (action === 'ARCHIVE') {
          sk.archived = true;
          sk.status = 'ARCHIVED';
          affected += 1;
        } else if (action === 'RESTORE') {
          sk.archived = false;
          sk.deleted = false;
          sk.status = 'ACTIVE';
          affected += 1;
        }
      }
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
      action: `BULK_${entityType}_${action}`,
      targetType: entityType,
      targetId: `${affected}-records`,
      summaryEn: `Batch ${action} completed on ${affected} ${entityType} record(s).`,
      summaryAr: `تم تنفيذ الإجراء الجماعي (${action}) على ${affected} سجل من نوع ${entityType}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ ok: true, affected, entityType, action });
  }

  // --------------------------------------------------------------------------
  // 10. EXCEL / CSV BULK IMPORT VALIDATE & COMMIT
  // --------------------------------------------------------------------------
  if (sub === 'import/validate' || sub === 'import/commit') {
    const requestedImportTenant = String(body.tenantSlug || body.tenant_slug || '').trim().toLowerCase();
    if (
      !isPlatformOrSuperAdmin(user) &&
      requestedImportTenant &&
      requestedImportTenant !== (user.tenant_slug || '').toLowerCase()
    ) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_IMPORT_FORBIDDEN',
          detail: 'Forbidden: Cross-tenant bulk import is blocked.',
        },
        { status: 403 }
      );
    }
    if (sub === 'import/commit') {
      const upperRole = (user.role || '').trim().toUpperCase();
      if (upperRole === 'VIEWER' || upperRole === 'READ_ONLY' || upperRole === 'AUDITOR') {
        return NextResponse.json(
          {
            code: 'IMPORT_ROLE_FORBIDDEN',
            detail: `Forbidden: Read-only role '${user.role}' cannot commit spreadsheet imports.`,
          },
          { status: 403 }
        );
      }
    }
    const entityType = String(body.entityType || 'SHIPMENTS').toUpperCase() as BulkImportEntityType;
    const rawRows = Array.isArray(body.rows) ? body.rows.slice(0, 200) : [];
    if (rawRows.length === 0) {
      return NextResponse.json({ detail: 'No spreadsheet rows supplied for import.' }, { status: 400 });
    }

    const diagnostics: BulkImportRowDiagnostic[] = [];
    const createdIds: string[] = [];

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = (rawRows[i] && typeof rawRows[i] === 'object' ? rawRows[i] : {}) as Record<string, unknown>;
      const msgsEn: string[] = [];
      const msgsAr: string[] = [];
      let status: BulkImportRowDiagnostic['status'] = 'VALID';
      let normalized: Record<string, unknown> = {};

      if (entityType === 'SHIPMENTS') {
        const titleEn = sanitizeImportedCell(row.titleEn || row.title || row.cargo, 140);
        const titleAr = sanitizeImportedCell(row.titleAr || titleEn, 140);
        const originCode = sanitizeImportedCell(row.originHubCode || row.origin || 'YE-ADE', 16).toUpperCase();
        const destCode = sanitizeImportedCell(row.destinationHubCode || row.destination || 'YE-SAH', 16).toUpperCase();
        const equipment = sanitizeImportedCell(row.equipmentType || row.truckType || 'FLATBED_12M', 32).toUpperCase();
        const weightKg = Math.round(Number(row.cargoWeightKg || row.weightKg || 20000));
        const rateUsd = Number(row.rateUsd || row.rate || 1500);

        if (!titleEn || titleEn.length < 3) {
          status = 'ERROR';
          msgsEn.push('Cargo title is required (min 3 chars).');
          msgsAr.push('عنوان البضاعة مطلوب (3 أحرف على الأقل).');
        }
        const originHub = findHubByCode(originCode) || MASTER_GEO_HUBS[0];
        const destHub = findHubByCode(destCode) || MASTER_GEO_HUBS[1];
        if (!findHubByCode(originCode) || !findHubByCode(destCode)) {
          if (status !== 'ERROR') status = 'WARNING';
          msgsEn.push(`Unrecognized hub code (${originCode}/${destCode}) — defaulted to ${originHub.hub_code} → ${destHub.hub_code}.`);
          msgsAr.push(`رمز محور غير مطابق — تم استخدام ${originHub.hub_code} ← ${destHub.hub_code}.`);
        }
        if (!Number.isFinite(rateUsd) || rateUsd <= 0) {
          status = 'ERROR';
          msgsEn.push('Rate (USD) must be a positive number.');
          msgsAr.push('السعر بالدولار يجب أن يكون رقماً موجباً.');
        }

        const rateCents = Math.max(100, Math.round(rateUsd * 100));
        normalized = {
          titleEn,
          titleAr,
          originHubCode: originHub.hub_code,
          destinationHubCode: destHub.hub_code,
          route: `${originHub.name_en} → ${destHub.name_en}`,
          routeAr: `${originHub.name_ar} ← ${destHub.name_ar}`,
          equipmentType: equipment,
          cargoWeightKg: Number.isFinite(weightKg) && weightKg > 0 ? weightKg : 20000,
          rateCents,
        };

        if (sub === 'import/commit' && status !== 'ERROR') {
          const newId = `shp-imp-${crypto.randomUUID().slice(0, 6)}`;
          const ref = `TRK-IMP-${Math.floor(1000 + Math.random() * 9000)}`;
          const newShipment: ShipmentSummary = {
            id: newId,
            slug: normalizeSlug(`${ref}-${titleEn}`).slice(0, 48),
            ref,
            titleEn,
            titleAr,
            route: String(normalized.route),
            routeAr: String(normalized.routeAr),
            originHubCode: originHub.hub_code,
            destinationHubCode: destHub.hub_code,
            cargoWeightKg: Number(normalized.cargoWeightKg),
            requiredTruckType: equipment,
            urgency: 'STANDARD',
            distanceKm: 390,
            bids: 0,
            status: 'PUBLISHED',
            rate: rateCents,
            escrowStatus: 'PENDING_FUNDING',
            shipperSlug: user.tenant_slug,
            shipperNameEn: user.tenant_name_en,
            shipperNameAr: user.tenant_name_ar,
            bookingMode: 'PUBLIC_BID',
            trackingToken: `trk-${crypto.randomUUID().slice(0, 8)}`,
          };
          store.shipments.unshift(newShipment);
          createdIds.push(newId);
        }
      } else if (entityType === 'FLEET_DRIVERS') {
        const plate = sanitizeImportedCell(row.plate || row.plateNumber, 32).toUpperCase();
        const model = sanitizeImportedCell(row.model || 'Mercedes Actros 4144', 80);
        const truckType = sanitizeImportedCell(row.type || row.equipmentType || 'FLATBED_12M', 32).toUpperCase();
        const driver = sanitizeImportedCell(row.driver || row.driverName || 'Verified Driver', 80);
        const license = sanitizeImportedCell(row.license || 'DL-YE-2026', 40);
        const dailyUsd = Number(row.dailyRateUsd || row.rateUsd || 550);

        if (!plate || plate.length < 3) {
          status = 'ERROR';
          msgsEn.push('Vehicle plate number is required.');
          msgsAr.push('رقم لوحة الشاحنة مطلوب.');
        }
        const rateCents = Math.max(5000, Math.round((Number.isFinite(dailyUsd) ? dailyUsd : 550) * 100));
        normalized = { plate, model, truckType, driver, license, rateCents };

        if (sub === 'import/commit' && status !== 'ERROR') {
          const newId = `trk-imp-${crypto.randomUUID().slice(0, 6)}`;
          const newTruck: TruckUnitSummary = {
            id: newId,
            slug: normalizeSlug(`${plate}-${truckType}`).slice(0, 48),
            plate,
            model,
            type: truckType,
            driver,
            license,
            rate: rateCents,
            payloadKg: Math.round(Number(row.payloadKg) || 30000),
            status: 'AVAILABLE_NOW',
            city_en: sanitizeImportedCell(row.cityEn || 'Aden Port', 60),
            city_ar: sanitizeImportedCell(row.cityAr || 'ميناء عدن', 60),
            carrier_slug: user.tenant_slug,
            carrier_name_en: user.tenant_name_en,
            carrier_name_ar: user.tenant_name_ar,
            publicMarketplaceVisible: true,
            eldDeviceStatus: 'CONNECTED',
            latitude: 12.7855,
            longitude: 45.0187,
          };
          store.trucks.unshift(newTruck);
          createdIds.push(newId);
        }
      } else if (entityType === 'WAREHOUSE_SKUS') {
        const skuCode = sanitizeImportedCell(row.skuCode || row.code, 40).toUpperCase();
        const nameEn = sanitizeImportedCell(row.nameEn || row.name, 120);
        const nameAr = sanitizeImportedCell(row.nameAr || nameEn, 120);
        const qty = Math.max(0, Math.round(Number(row.quantityOnHand || row.quantity || 0)));
        const weightKg = Math.max(1, Math.round(Number(row.unitWeightKg || row.weightKg || 25)));
        const uomRaw = sanitizeImportedCell(row.uom || 'PALLET', 20).toUpperCase();
        const validUoms = ['PALLET', 'TON', 'CARTON', 'CONTAINER_20FT', 'CONTAINER_40FT', 'DRUM', 'UNIT'];
        const uom = (validUoms.includes(uomRaw) ? uomRaw : 'PALLET') as WarehouseSkuCatalogItem['uom'];

        if (!skuCode || !nameEn) {
          status = 'ERROR';
          msgsEn.push('SKU code and item name are required.');
          msgsAr.push('رمز الصنف SKU واسم الصنف مطلوبان.');
        }
        normalized = { skuCode, nameEn, nameAr, uom, unitWeightKg: weightKg, quantityOnHand: qty };

        if (sub === 'import/commit' && status !== 'ERROR') {
          const newId = `sku-imp-${crypto.randomUUID().slice(0, 6)}`;
          gov.skuCatalog.unshift({
            id: newId,
            skuCode,
            nameEn,
            nameAr,
            category: sanitizeImportedCell(row.category || 'General Cargo', 60),
            uom,
            unitWeightKg: weightKg,
            quantityOnHand: qty,
            unitValueCents: Math.max(100, Math.round((Number(row.unitValueUsd) || 120) * 100)),
            warehouseCode: sanitizeImportedCell(row.warehouseCode || 'WH-ADE-01', 32).toUpperCase(),
            tenantSlug: user.tenant_slug,
            status: qty < 80 ? 'LOW_STOCK' : 'ACTIVE',
            archived: false,
            updatedAt: new Date().toISOString(),
          });
          createdIds.push(newId);
        }
      }

      diagnostics.push({ rowIndex: i + 1, status, messagesEn: msgsEn, messagesAr: msgsAr, normalized });
    }

    const errorCount = diagnostics.filter((d) => d.status === 'ERROR').length;
    const validCount = diagnostics.length - errorCount;

    if (sub === 'import/commit') {
      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug: user.tenant_slug,
        scope: isPlatformOrSuperAdmin(user) ? 'PLATFORM_ADMIN' : 'SHIPPER_ADMIN',
        action: `BULK_IMPORT_${entityType}`,
        targetType: entityType,
        targetId: `${createdIds.length}-rows`,
        summaryEn: `Imported ${createdIds.length} ${entityType} rows (${errorCount} skipped with errors).`,
        summaryAr: `تم استيراد ${createdIds.length} صفاً من ${entityType} (وتجاوز ${errorCount} صفوف بأخطاء).`,
        twoFactorVerified: false,
        clientIp,
      });

      return NextResponse.json(
        {
          ok: true,
          entityType,
          importedCount: createdIds.length,
          skippedCount: errorCount,
          errorCount,
          createdIds,
          diagnostics,
          summaryEn: `Successfully imported ${createdIds.length} record(s) into ${entityType}.`,
          summaryAr: `تم استيراد ${createdIds.length} سجل بنجاح في ${entityType}.`,
        },
        { status: 201 }
      );
    }

    return NextResponse.json({
      ok: true,
      entityType,
      totalRows: diagnostics.length,
      validCount,
      errorCount,
      diagnostics,
      adminDisputesCount: adminStore.disputes.length,
    });
  }

  return NextResponse.json({ detail: `Unknown governance POST route: /api/v2/${path.join('/')}` }, { status: 404 });
}
