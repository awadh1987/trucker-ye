import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  CURRENCY_CODES,
  canonicalizePricingMode,
  computeTenderBidScore,
  evaluateBidderForTender,
  getTenantCapabilityProfile,
  isTruckCertifiedForTender,
  normalizeCanonicalTenantType,
  normalizeShipmentPricingProfile,
  normalizeSlug,
  resolveWorkspaceActionCapabilities,
  type CurrencyCode,
  type CustomsClearanceRecord,
  type HumanitarianCluster,
  type QuantitySlotEntry,
  type ShipmentSummary,
  type TenderBidRecord,
  type TenderBidStatus,
  type TenderClusterOrSector,
  type TenderIssuerType,
  type TenderLotSpec,
  type TenderRecord,
  type TenderStatus,
  type TenderType,
  type TruckPricingMode,
} from '@trucker-os/shared-contracts';
import { resolveSessionUserId } from './authSecurity';
import { dispatchPlatformNotification } from './commsEngine';
import { getStore, haversineKm, isSampleDemoTruck, REGIONAL_HUBS, type StoredUser } from './mockStore';
import { recordAuditEvent, resolveActorMeta } from './operationsEngine';
import { pgWriteTenantEntity } from './pgPlatformBridge';
import { canAccessTendersPortal, isPlatformAdminUser } from './portalVisibility';

const SESSION_COOKIE_NAME = 'trucker_sid';

const VALID_ISSUER_TYPES: readonly TenderIssuerType[] = ['UN_NGO', 'SHIPPER_COMPANY'];
const VALID_TENDER_TYPES: readonly TenderType[] = [
  'SPOT_TENDER',
  'MULTI_LOT_CONVOY',
  'LTA_CALLOFF',
];
const VALID_SECTORS: readonly TenderClusterOrSector[] = [
  'FSAC',
  'COLD_CHAIN_MEDICAL',
  'WASH',
  'SHELTER_NFI',
  'COMMERCIAL_CARGO',
  'INDUSTRIAL_BULK',
];
const VALID_TENDER_STATUSES: readonly TenderStatus[] = [
  'DRAFT',
  'PUBLISHED',
  'BIDDING_OPEN',
  'EVALUATION',
  'AWARDED',
  'CANCELLED',
];
const VALID_BID_STATUSES: readonly TenderBidStatus[] = [
  'SUBMITTED',
  'SHORTLISTED',
  'AWARDED',
  'REJECTED',
  'DISQUALIFIED',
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

function resolveCurrency(raw: unknown): CurrencyCode {
  const upper = String(raw || 'USD').toUpperCase() as CurrencyCode;
  return CURRENCY_CODES.includes(upper) ? upper : 'USD';
}

function isUnNgoUser(user: StoredUser): boolean {
  const canonical = normalizeCanonicalTenantType(user.tenant_type, user.role);
  if (canonical === 'UN_NGO_HUMANITARIAN') return true;
  const role = String(user.role || '').toUpperCase();
  return (
    role === 'NGO_ADMIN' ||
    role === 'NGO_LOGISTICS_OFFICER' ||
    user.tenant_type === 'NGO_HUMANITARIAN' ||
    Boolean(user.available_roles?.includes('NGO'))
  );
}

function resolveTenantTenderScope(user: StoredUser) {
  const canonical = normalizeCanonicalTenantType(user.tenant_type, user.role);
  const isAdmin = isPlatformAdminUser(user);
  const isStrictUnNgo = !isAdmin && canonical === 'UN_NGO_HUMANITARIAN';
  const isStrictCommercial =
    !isAdmin &&
    (canonical === 'SHIPPER_COMMERCIAL' || canonical === 'WAREHOUSE_OPERATOR');
  const canSwitchScope =
    isAdmin || canonical === 'FREIGHT_FORWARDER_3PL';
  return { canonical, isAdmin, isStrictUnNgo, isStrictCommercial, canSwitchScope };
}

function canIssueTender(user: StoredUser): boolean {
  const access = resolveWorkspaceActionCapabilities(user.tenant_type, user.role, user.active_role);
  if (access.isReadOnlyViewer) return false;
  if (isPlatformAdminUser(user)) return true;
  return access.canPublishTenders;
}

function canManageTender(user: StoredUser, tender: TenderRecord): boolean {
  const access = resolveWorkspaceActionCapabilities(user.tenant_type, user.role, user.active_role);
  if (access.isReadOnlyViewer) return false;
  if (isPlatformAdminUser(user)) return true;
  if (!tender.tenant_slug || !user.tenant_slug) return false;
  if (tender.tenant_slug.toLowerCase() !== user.tenant_slug.toLowerCase()) return false;
  return access.canApproveOrAward;
}

function resolveTenantAndFleet(tenantSlug: string) {
  const store = getStore();
  const slugLower = tenantSlug.toLowerCase();
  const tenant = store.tenants.find((t) => t.slug.toLowerCase() === slugLower) || null;
  const trucks = store.trucks.filter(
    (tr) =>
      !isSampleDemoTruck(tr) &&
      !tr.deleted &&
      !tr.archived &&
      (tr.carrier_slug || '').toLowerCase() === slugLower
  );
  return { tenant, trucks };
}

function mapSectorToHumanitarianCluster(sector: TenderClusterOrSector): HumanitarianCluster {
  if (sector === 'FSAC') return 'FSAC';
  if (sector === 'COLD_CHAIN_MEDICAL') return 'MEDICAL_COLD_CHAIN';
  if (sector === 'WASH') return 'WASH';
  if (sector === 'SHELTER_NFI') return 'SHELTER_NFI';
  return 'MULTI_SECTOR_RELIEF';
}

function createLinkedShipmentForAward(params: {
  tender: TenderRecord;
  bid: TenderBidRecord;
  lot?: TenderLotSpec;
  authUser: StoredUser;
  nowIso: string;
}): ShipmentSummary {
  const { tender, bid, lot, authUser, nowIso } = params;
  const origin = lot?.origin || tender.origin;
  const destination = lot?.destination || tender.destination;
  const originHub =
    REGIONAL_HUBS.find((h) => h.name_en.toLowerCase().includes(origin.toLowerCase())) ||
    REGIONAL_HUBS[1];
  const destHub =
    REGIONAL_HUBS.find((h) => h.name_en.toLowerCase().includes(destination.toLowerCase())) ||
    REGIONAL_HUBS[0];

  const distKm = Math.max(
    70,
    Math.round(
      haversineKm(originHub.latitude, originHub.longitude, destHub.latitude, destHub.longitude) *
      1.26
    )
  );
  const trucksReq = Math.max(1, lot?.trucks_required || bid.offered_trucks_count || 1);
  const cargoWeightKg = trucksReq * 22_000;
  const refCode = `TRK-TND-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const newShId = crypto.randomUUID();
  const amountCents = lot
    ? Math.max(100, lot.estimated_budget_cents || bid.total_bid_cents)
    : Math.max(100, bid.total_bid_cents);
  const pricingMode = lot?.pricing_mode || bid.pricing_mode || tender.pricing_mode;

  const normalizedPricing = normalizeShipmentPricingProfile(
    {
      pricing_mode: pricingMode,
      currency: bid.currency || tender.currency,
      total_price: Math.round(amountCents / 100),
      weight_mt: Math.round((cargoWeightKg / 1000) * 100) / 100,
      weight_kg: cargoWeightKg,
      origin,
      destination,
      distance_km: distKm,
    },
    {
      totalRateCents: amountCents,
      cargoWeightKg,
      distanceKm: distKm,
    }
  );

  const isUnNgo = tender.issuer_type === 'UN_NGO';
  const isColdChain = tender.cluster_or_sector === 'COLD_CHAIN_MEDICAL';

  const initialCustoms: CustomsClearanceRecord | undefined = tender.require_customs_clearance
    ? {
      corridor_regime: isUnNgo ? 'UN_NGO_EXEMPT' : 'YEMEN_PORT_BORDER',
      port_or_crossing: origin || 'Aden Port',
      clearance_mode: isUnNgo ? 'EXEMPTION_RELIEF' : 'DOOR_TO_DOOR_DDP',
      authorization_status: 'PENDING_AUTHORIZATION',
      clearance_stage: 'DOCS_PENDING',
      lane_status: isUnNgo ? 'EXEMPT' : 'YELLOW',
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
          actor_name: authUser.full_name_en || authUser.email,
          actor_role: authUser.role,
          action: 'CUSTOMS_FILE_CREATED',
          stage: 'DOCS_PENDING',
          note: `Auto-linked from Tender ${tender.tender_number}${lot ? ` (${lot.lot_code})` : ''}`,
        },
      ],
      created_at: nowIso,
      updated_at: nowIso,
    }
    : undefined;

  return {
    id: newShId,
    slug: normalizeSlug(refCode),
    ref: refCode,
    trackingToken: refCode,
    bookingMode: 'MANAGED_RATE',
    titleEn: lot ? `${tender.title} [${lot.lot_code}]` : tender.title,
    titleAr: lot ? `${tender.title} [${lot.lot_code}]` : tender.title,
    route: `${origin} -> ${destination}`,
    routeAr: `${origin} ← ${destination}`,
    originHubCode: originHub.hub_code,
    destinationHubCode: destHub.hub_code,
    cargoWeightKg,
    weightMt: Math.round((cargoWeightKg / 1000) * 100) / 100,
    volumeCbm: trucksReq * 45,
    pricingProfile: normalizedPricing,
    humanitarian: isUnNgo
      ? {
        is_humanitarian: true,
        cluster: mapSectorToHumanitarianCluster(tender.cluster_or_sector),
        donor_code: tender.donor_or_grant_ref || undefined,
        grant_reference: tender.donor_or_grant_ref || undefined,
        lta_po_number: tender.tender_number,
        convoy_size: trucksReq,
        deconfliction_status: bid.deconfliction_ready ? 'SUBMITTED' : 'PENDING_SUBMISSION',
        dedicated_humanitarian_only: Boolean(bid.no_commingling_attested),
        cold_chain_telemetry_required: isColdChain,
        cold_chain_band: isColdChain ? 'CHILLED_2_TO_8C' : 'AMBIENT',
        commercial_platform_fee_pct: 0,
      }
      : undefined,
    officialVouchers: [],
    standbyLogs: [],
    proofBundle: { isComplete: false },
    customs_clearance: initialCustoms,
    requiredTruckType: lot?.truck_type || (isColdChain ? 'REEFER_53' : 'FLATBED_12M'),
    commodityCategory: tender.cluster_or_sector,
    urgency: isUnNgo ? 'URGENT' : 'STANDARD',
    distanceKm: distKm,
    pickupWindowEn: `Tender ${tender.tender_number} Award · Deadline ${tender.submission_deadline}`,
    pickupWindowAr: `ترسية المناقصة ${tender.tender_number} · موعد ${tender.submission_deadline}`,
    bids: 1,
    status: 'ASSIGNED',
    rate: amountCents,
    escrowStatus: 'PENDING_FUNDING',
    shipperSlug: tender.tenant_slug,
    shipperNameEn: authUser.tenant_name_en,
    shipperNameAr: authUser.tenant_name_ar,
    assignedCarrierSlug: bid.bidder_tenant_slug,
    assignedCarrierNameEn: bid.bidder_name,
    assignedTruckId: bid.assigned_truck_ids?.[0],
    requiresTempControl: isColdChain,
    fuelAdvanceCents: 0,
    quickpayElected: false,
    telemetryHealth: 'ON_TIME',
    imageUrl: isColdChain
      ? '/images/media_reefer_cold_chain.jpg'
      : '/images/media_aden_port_terminal.jpg',
  };
}

export async function handleTendersGet(
  req: NextRequest,
  path: string[]
): Promise<NextResponse> {
  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }
  if (!canAccessTendersPortal(authUser)) {
    return NextResponse.json(
      { detail: 'Forbidden: Your role does not have access to the Tendering Portal.' },
      { status: 403 }
    );
  }

  const store = getStore();
  const sub = path[1] || '';

  if (path.length === 1 || (sub === 'overview' && path.length === 2)) {
    const isAdmin = isPlatformAdminUser(authUser);
    const mySlug = (authUser.tenant_slug || '').toLowerCase();
    const sp = req.nextUrl.searchParams;
    const requestedSlug = (sp.get('tenant_slug') || '').trim().toLowerCase();
    const issuerFilter = (sp.get('issuer_type') || '').trim().toUpperCase();
    const statusFilter = (sp.get('status') || '').trim().toUpperCase();

    if (requestedSlug && !isAdmin && requestedSlug !== mySlug) {
      return NextResponse.json(
        { detail: 'Forbidden: Cross-tenant tendering workspace access is blocked.' },
        { status: 403 }
      );
    }

    const viewerIssuerCapable = canIssueTender(authUser);
    const viewerIsUnNgo = isUnNgoUser(authUser);
    const tenantScope = resolveTenantTenderScope(authUser);

    if (tenantScope.isStrictUnNgo && issuerFilter === 'SHIPPER_COMPANY') {
      return NextResponse.json(
        {
          detail:
            'Forbidden: UN_NGO_HUMANITARIAN tenants cannot query commercial SHIPPER_COMPANY tenders.',
        },
        { status: 403 }
      );
    }
    if (tenantScope.isStrictCommercial && issuerFilter === 'UN_NGO') {
      return NextResponse.json(
        {
          detail:
            'Forbidden: SHIPPER_COMMERCIAL tenants cannot query UN_NGO humanitarian tenders.',
        },
        { status: 403 }
      );
    }

    let tenders: TenderRecord[];
    if (isAdmin) {
      tenders = requestedSlug
        ? store.tenders.filter((td) => td.tenant_slug.toLowerCase() === requestedSlug)
        : [...store.tenders];
    } else {
      tenders = store.tenders.filter((td) => {
        const isOwn = td.tenant_slug.toLowerCase() === mySlug;
        if (tenantScope.isStrictUnNgo && td.issuer_type !== 'UN_NGO') {
          return false;
        }
        if (tenantScope.isStrictCommercial && td.issuer_type !== 'SHIPPER_COMPANY') {
          return false;
        }
        if (isOwn) return true;
        return td.status !== 'DRAFT';
      });
    }

    if (issuerFilter && VALID_ISSUER_TYPES.includes(issuerFilter as TenderIssuerType)) {
      tenders = tenders.filter((td) => td.issuer_type === issuerFilter);
    }
    if (statusFilter && VALID_TENDER_STATUSES.includes(statusFilter as TenderStatus)) {
      tenders = tenders.filter((td) => td.status === statusFilter);
    }

    const visibleTenderIds = new Set(tenders.map((td) => td.id));
    const ownedTenderIds = new Set(
      tenders.filter((td) => td.tenant_slug.toLowerCase() === mySlug).map((td) => td.id)
    );

    const bids = store.tenderBids.filter((b) => {
      if (!visibleTenderIds.has(b.tender_id)) return false;
      if (isAdmin) return true;
      if (ownedTenderIds.has(b.tender_id)) return true;
      return b.bidder_tenant_slug.toLowerCase() === mySlug;
    });

    const { tenant: viewerTenant, trucks: viewerTrucks } = resolveTenantAndFleet(
      authUser.tenant_slug || ''
    );
    const viewerBaselineEligibility = evaluateBidderForTender(
      {
        issuer_type: 'UN_NGO',
        min_certified_trucks: 5,
        require_un_ngo_standards: true,
        cluster_or_sector: 'FSAC',
      },
      viewerTenant,
      viewerTrucks
    );

    const eligibilityByTenderId: Record<string, ReturnType<typeof evaluateBidderForTender>> = {};
    for (const td of tenders) {
      eligibilityByTenderId[td.id] = evaluateBidderForTender(td, viewerTenant, viewerTrucks);
    }

    const enrichedTenders = tenders.map((td) => {
      const tBids = bids.filter((b) => b.tender_id === td.id);
      const linkedShipments = (td.linked_shipment_ids || [])
        .map((sid) => store.shipments.find((sh) => sh.id === sid))
        .filter((sh): sh is ShipmentSummary => Boolean(sh))
        .map((sh) => ({
          id: sh.id,
          ref: sh.ref,
          slug: sh.slug,
          status: sh.status,
          route: sh.route,
          rate: sh.rate,
          assignedCarrierNameEn: sh.assignedCarrierNameEn,
          customsStage: sh.customs_clearance?.clearance_stage || null,
          vouchersCount: sh.officialVouchers?.length || 0,
        }));
      return {
        ...td,
        bids_count: tBids.length,
        eligible_bids_count: tBids.filter((b) => b.eligibility_snapshot?.eligible).length,
        disqualified_bids_count: tBids.filter(
          (b) => !b.eligibility_snapshot?.eligible || b.status === 'DISQUALIFIED'
        ).length,
        linked_shipments: linkedShipments,
      };
    });

    const stats = {
      total_tenders: tenders.length,
      un_ngo_tenders: tenders.filter((td) => td.issuer_type === 'UN_NGO').length,
      commercial_tenders: tenders.filter((td) => td.issuer_type === 'SHIPPER_COMPANY').length,
      open_tenders: tenders.filter(
        (td) => td.status === 'PUBLISHED' || td.status === 'BIDDING_OPEN'
      ).length,
      awarded_tenders: tenders.filter((td) => td.status === 'AWARDED').length,
      total_bids: bids.length,
      eligible_bids: bids.filter((b) => b.eligibility_snapshot?.eligible).length,
      disqualified_bids: bids.filter(
        (b) => !b.eligibility_snapshot?.eligible || b.status === 'DISQUALIFIED'
      ).length,
      total_budget_cents: tenders.reduce((acc, td) => acc + (td.estimated_budget_cents || 0), 0),
    };

    return NextResponse.json({
      tenders: enrichedTenders,
      bids,
      stats,
      viewer_role: authUser.role,
      viewer_tenant_slug: authUser.tenant_slug,
      viewer_tenant_type: authUser.tenant_type,
      viewer_can_issue: viewerIssuerCapable,
      viewer_is_un_ngo: viewerIsUnNgo,
      viewer_fleet_eligibility: viewerBaselineEligibility,
      viewer_trucks: viewerTrucks.map((tr) => ({
        id: tr.id,
        plate: tr.plate,
        model: tr.model,
        type: tr.type,
        status: tr.status,
        has_reefer_unit: Boolean(tr.has_reefer_unit),
        gcc_cross_border_approved: Boolean(tr.gcc_cross_border_approved),
        certified: isTruckCertifiedForTender(tr),
      })),
      eligibility_by_tender_id: eligibilityByTenderId,
    });
  }

  // GET /api/v2/tenders/:id
  if (path.length === 2 && sub) {
    const td = store.tenders.find(
      (t) => t.id === sub || t.tender_number.toLowerCase() === sub.toLowerCase()
    );
    if (!td) {
      return NextResponse.json({ detail: 'Tender not found.' }, { status: 404 });
    }
    const isAdmin = isPlatformAdminUser(authUser);
    const tenantScope = resolveTenantTenderScope(authUser);
    const mySlug = (authUser.tenant_slug || '').toLowerCase();
    const isOwn = td.tenant_slug.toLowerCase() === mySlug;
    if (!isAdmin && !isOwn && td.status === 'DRAFT') {
      return NextResponse.json({ detail: 'Forbidden: Draft tender is private.' }, { status: 403 });
    }
    if (!isAdmin && !isOwn) {
      if (tenantScope.isStrictUnNgo && td.issuer_type !== 'UN_NGO') {
        return NextResponse.json(
          { detail: 'Forbidden: Cross-tenant-type commercial tender access is blocked.' },
          { status: 403 }
        );
      }
      if (tenantScope.isStrictCommercial && td.issuer_type !== 'SHIPPER_COMPANY') {
        return NextResponse.json(
          { detail: 'Forbidden: Cross-tenant-type UN/NGO tender access is blocked.' },
          { status: 403 }
        );
      }
    }
    const tBids = store.tenderBids.filter((b) => {
      if (b.tender_id !== td.id) return false;
      if (isAdmin || isOwn) return true;
      return b.bidder_tenant_slug.toLowerCase() === mySlug;
    });
    const { tenant: viewerTenant, trucks: viewerTrucks } = resolveTenantAndFleet(
      authUser.tenant_slug || ''
    );
    return NextResponse.json({
      tender: td,
      bids: tBids,
      viewer_eligibility: evaluateBidderForTender(td, viewerTenant, viewerTrucks),
    });
  }

  return NextResponse.json(
    { detail: `Tenders GET endpoint not found: /${path.join('/')}` },
    { status: 404 }
  );
}

export async function handleTendersPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }
  if (!canAccessTendersPortal(authUser)) {
    return NextResponse.json(
      { detail: 'Forbidden: Your role does not have access to the Tendering Portal.' },
      { status: 403 }
    );
  }

  const store = getStore();
  const isAdmin = isPlatformAdminUser(authUser);
  const mySlug = authUser.tenant_slug || 'trucker-ye';
  const actor = resolveActorMeta(authUser, isUnNgoUser(authUser) ? 'NGO' : 'SHIPPER');

  // 1. POST /api/v2/tenders — Create Tender
  if (path.length === 1) {
    if (!canIssueTender(authUser)) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: Only UN/NGO organizations, shippers, enterprises, 3PL brokers, or platform admins may publish tenders.',
        },
        { status: 403 }
      );
    }

    const title = String(body.title || '').trim();
    const origin = String(body.origin || '').trim();
    const destination = String(body.destination || '').trim();
    if (title.length < 3 || !origin || !destination) {
      return NextResponse.json(
        { detail: 'title, origin, and destination are required to create a tender.' },
        { status: 400 }
      );
    }

    const tenantScope = resolveTenantTenderScope(authUser);
    const explicitIssuer = body.issuer_type
      ? String(body.issuer_type).trim().toUpperCase()
      : '';
    const requestedIssuer = (
      explicitIssuer || (isUnNgoUser(authUser) ? 'UN_NGO' : 'SHIPPER_COMPANY')
    ) as TenderIssuerType;
    let issuerType: TenderIssuerType = VALID_ISSUER_TYPES.includes(requestedIssuer)
      ? requestedIssuer
      : 'SHIPPER_COMPANY';

    if (tenantScope.isStrictUnNgo) {
      if (explicitIssuer && explicitIssuer !== 'UN_NGO') {
        return NextResponse.json(
          {
            detail:
              'Forbidden: UN_NGO_HUMANITARIAN tenants cannot issue commercial SHIPPER_COMPANY tenders.',
          },
          { status: 403 }
        );
      }
      issuerType = 'UN_NGO';
    } else if (tenantScope.isStrictCommercial) {
      if (issuerType === 'UN_NGO') {
        return NextResponse.json(
          {
            detail:
              'Forbidden: SHIPPER_COMMERCIAL tenants cannot issue UN_NGO humanitarian tenders.',
          },
          { status: 403 }
        );
      }
      issuerType = 'SHIPPER_COMPANY';
    } else if (!isAdmin && !isUnNgoUser(authUser) && issuerType === 'UN_NGO') {
      return NextResponse.json(
        { detail: 'Forbidden: Only UN/NGO organizations or platform admins may issue UN_NGO tenders.' },
        { status: 403 }
      );
    }

    const tenderTypeRaw = String(body.tender_type || 'SPOT_TENDER').toUpperCase() as TenderType;
    const tenderType: TenderType = VALID_TENDER_TYPES.includes(tenderTypeRaw)
      ? tenderTypeRaw
      : 'SPOT_TENDER';

    const explicitSector = body.cluster_or_sector
      ? String(body.cluster_or_sector).trim().toUpperCase()
      : '';
    if (
      tenantScope.isStrictUnNgo &&
      (explicitSector === 'COMMERCIAL_CARGO' || explicitSector === 'INDUSTRIAL_BULK')
    ) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: UN_NGO_HUMANITARIAN tenants cannot issue commercial cargo sector tenders.',
        },
        { status: 403 }
      );
    }
    if (
      tenantScope.isStrictCommercial &&
      (explicitSector === 'FSAC' || explicitSector === 'WASH' || explicitSector === 'SHELTER_NFI')
    ) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: SHIPPER_COMMERCIAL tenants cannot issue UN/NGO humanitarian cluster tenders.',
        },
        { status: 403 }
      );
    }

    const sectorRaw = String(
      explicitSector || (issuerType === 'UN_NGO' ? 'FSAC' : 'COMMERCIAL_CARGO')
    ).toUpperCase() as TenderClusterOrSector;
    const clusterOrSector: TenderClusterOrSector = VALID_SECTORS.includes(sectorRaw)
      ? sectorRaw
      : issuerType === 'UN_NGO'
        ? 'FSAC'
        : 'COMMERCIAL_CARGO';

    const pricingMode: TruckPricingMode =
      canonicalizePricingMode(body.pricing_mode) || 'PER_LOAD';
    const currency = resolveCurrency(body.currency);

    const requireUnNgoStandards =
      issuerType === 'UN_NGO'
        ? true
        : body.require_un_ngo_standards !== undefined
          ? Boolean(body.require_un_ngo_standards)
          : false;

    const rawMinTrucks =
      body.min_certified_trucks !== undefined
        ? Number(body.min_certified_trucks)
        : issuerType === 'UN_NGO' || requireUnNgoStandards
          ? 5
          : 0;
    const minCertifiedTrucks =
      issuerType === 'UN_NGO' || requireUnNgoStandards
        ? Math.max(5, Math.min(50, Math.round(Number.isFinite(rawMinTrucks) ? rawMinTrucks : 5)))
        : Math.max(0, Math.min(50, Math.round(Number.isFinite(rawMinTrucks) ? rawMinTrucks : 0)));

    const rawLots = Array.isArray(body.lots) ? body.lots : [];
    const lots: TenderLotSpec[] =
      rawLots.length > 0
        ? rawLots.map((item: unknown, idx: number) => {
          const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const lotBudgetCents =
            obj.estimated_budget_cents !== undefined
              ? Math.max(0, Math.round(Number(obj.estimated_budget_cents)))
              : Math.max(0, Math.round(Number(obj.estimated_budget_usd || 0) * 100));
          return {
            lot_code: String(obj.lot_code || `LOT-${idx + 1}`).trim().toUpperCase(),
            origin: String(obj.origin || origin).trim(),
            destination: String(obj.destination || destination).trim(),
            trucks_required: Math.max(1, Math.round(Number(obj.trucks_required || 1))),
            truck_type: String(
              obj.truck_type ||
              (clusterOrSector === 'COLD_CHAIN_MEDICAL' ? 'REEFER_53' : 'FLATBED_12M')
            ).toUpperCase(),
            pricing_mode: canonicalizePricingMode(obj.pricing_mode) || pricingMode,
            estimated_budget_cents: lotBudgetCents,
          };
        })
        : [
          {
            lot_code: 'LOT-1',
            origin,
            destination,
            trucks_required: Math.max(1, minCertifiedTrucks || 1),
            truck_type:
              clusterOrSector === 'COLD_CHAIN_MEDICAL' ? 'REEFER_53' : 'FLATBED_12M',
            pricing_mode: pricingMode,
            estimated_budget_cents:
              body.estimated_budget_cents !== undefined
                ? Math.max(0, Math.round(Number(body.estimated_budget_cents)))
                : Math.max(0, Math.round(Number(body.estimated_budget_usd || 0) * 100)),
          },
        ];

    const computedBudgetFromLots = lots.reduce(
      (acc, l) => acc + (l.estimated_budget_cents || 0),
      0
    );
    const estimatedBudgetCents =
      body.estimated_budget_cents !== undefined
        ? Math.max(0, Math.round(Number(body.estimated_budget_cents)))
        : body.estimated_budget_usd !== undefined
          ? Math.max(0, Math.round(Number(body.estimated_budget_usd) * 100))
          : computedBudgetFromLots;

    const statusRaw = String(body.status || 'BIDDING_OPEN').toUpperCase() as TenderStatus;
    const status: TenderStatus =
      statusRaw === 'DRAFT' || statusRaw === 'PUBLISHED' || statusRaw === 'BIDDING_OPEN'
        ? statusRaw
        : 'BIDDING_OPEN';

    const nowIso = new Date().toISOString();
    const id = `tnd-${crypto.randomUUID().slice(0, 10)}`;
    const prefix = issuerType === 'UN_NGO' ? 'UN-TND' : 'TND';
    const tenderNumber =
      String(body.tender_number || '').trim().toUpperCase() ||
      `${prefix}-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;

    const rawTenderSlots = Array.isArray(body.quantity_slots)
      ? (body.quantity_slots as Record<string, unknown>[])
      : [];
    const quantitySlots: QuantitySlotEntry[] = rawTenderSlots
      .map((s) => ({
        unit_code: String(s?.unit_code || 'CBM').trim().toUpperCase(),
        custom_unit_label: s?.custom_unit_label
          ? String(s.custom_unit_label).trim().slice(0, 80)
          : undefined,
        quantity: Math.max(0, Number(s?.quantity || 0)),
      }))
      .filter((s) => s.unit_code.length > 0);

    const tender: TenderRecord = {
      id,
      tender_number: tenderNumber,
      tenant_id: authUser.tenant_id,
      tenant_slug: mySlug,
      issuer_type: issuerType,
      title,
      tender_type: tenderType,
      cluster_or_sector: clusterOrSector,
      donor_or_grant_ref: String(body.donor_or_grant_ref || '').trim(),
      origin,
      destination,
      lots,
      quantity_slots: quantitySlots.length > 0 ? quantitySlots : undefined,
      pricing_mode: pricingMode,
      currency,
      estimated_budget_cents: estimatedBudgetCents,
      standby_24h_allowed:
        body.standby_24h_allowed !== undefined ? Boolean(body.standby_24h_allowed) : true,
      road_sanad_reimbursable:
        body.road_sanad_reimbursable !== undefined ? Boolean(body.road_sanad_reimbursable) : true,
      require_customs_clearance: Boolean(body.require_customs_clearance),
      min_certified_trucks: minCertifiedTrucks,
      require_un_ngo_standards: requireUnNgoStandards,
      submission_deadline:
        String(body.submission_deadline || '').trim() ||
        new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10),
      status,
      awarded_bid_ids: [],
      linked_shipment_ids: [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    store.tenders.unshift(tender);
    await pgWriteTenantEntity(mySlug, 'tender', tender as unknown as Record<string, unknown>);

    dispatchPlatformNotification({
      recipientRoleScope: 'CARRIER',
      actorUserId: authUser.id,
      idempotencyKey: `tender-created:${tender.id}`,
      category: 'TENDER_LIFECYCLE',
      priority: tender.issuer_type === 'UN_NGO' ? 'HIGH' : 'NORMAL',
      titleEn: `New Tender Published — ${tender.tender_number}`,
      titleAr: `طرح مناقصة جديدة — ${tender.tender_number}`,
      bodyEn: `${tender.title} (${tender.origin} → ${tender.destination}) · Deadline ${tender.submission_deadline}`,
      bodyAr: `${tender.title} (${tender.origin} ← ${tender.destination}) · آخر موعد ${tender.submission_deadline}`,
      deepLink: `/tenders-portal?tab=BIDDING_WORKBENCH&entityId=${encodeURIComponent(tender.id)}`,
      source: {
        href: `/tenders-portal?tab=BIDDING_WORKBENCH&entityId=${encodeURIComponent(tender.id)}`,
        portal: 'tenders-portal',
        tab: 'BIDDING_WORKBENCH',
        entityType: 'TENDER',
        entityId: tender.id,
        labelEn: `Tenders Workbench · ${tender.tender_number}`,
        labelAr: `مناقصات مفتوحة · ${tender.tender_number}`,
      },
      channels: ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json({ tender }, { status: 201 });
  }

  // 2. POST /api/v2/tenders/:id/status — Update Tender Status
  if (path[1] && path[2] === 'status' && path.length === 3) {
    const tender = store.tenders.find(
      (td) => td.id === path[1] || td.tender_number.toLowerCase() === path[1].toLowerCase()
    );
    if (!tender) {
      return NextResponse.json({ detail: 'Tender not found.' }, { status: 404 });
    }
    if (!canManageTender(authUser, tender)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the issuing organization or platform admin may change tender status.' },
        { status: 403 }
      );
    }

    const nextStatusRaw = String(body.status || '').toUpperCase() as TenderStatus;
    if (!VALID_TENDER_STATUSES.includes(nextStatusRaw)) {
      return NextResponse.json(
        { detail: `Invalid tender status "${nextStatusRaw}".` },
        { status: 400 }
      );
    }

    tender.status = nextStatusRaw;
    tender.updated_at = new Date().toISOString();
    await pgWriteTenantEntity(
      tender.tenant_slug,
      'tender',
      tender as unknown as Record<string, unknown>
    );

    dispatchPlatformNotification({
      recipientTenantSlug: tender.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `tender-status:${tender.id}:${tender.status}:${tender.updated_at}`,
      category: 'TENDER_LIFECYCLE',
      priority: 'NORMAL',
      titleEn: `Tender ${tender.tender_number} Status → ${tender.status}`,
      titleAr: `تحديث حالة المناقصة ${tender.tender_number} ← ${tender.status}`,
      bodyEn: `${tender.title} is now ${tender.status}.`,
      bodyAr: `المناقصة ${tender.title} أصبحت بحالة ${tender.status}.`,
      deepLink: `/tenders-portal?tab=MANAGE_TENDERS&entityId=${encodeURIComponent(tender.id)}`,
      source: {
        href: `/tenders-portal?tab=MANAGE_TENDERS&entityId=${encodeURIComponent(tender.id)}`,
        portal: 'tenders-portal',
        tab: 'MANAGE_TENDERS',
        entityType: 'TENDER',
        entityId: tender.id,
        labelEn: `Manage Tenders · ${tender.tender_number}`,
        labelAr: `إدارة المناقصات · ${tender.tender_number}`,
      },
      channels: ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json({ tender });
  }

  // 3. POST /api/v2/tenders/:id/bids — Submit Structured Bid (Enforces >= 5 Certified Trucks + UN/NGO Standards)
  if (path[1] && path[2] === 'bids' && path.length === 3) {
    const callerAccess = resolveWorkspaceActionCapabilities(
      authUser.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (!isAdmin && !callerAccess.canBidOnTenders) {
      return NextResponse.json(
        {
          detail: `Forbidden: Tenant type ${callerAccess.canonicalType} with role ${callerAccess.roleClass} cannot submit carrier bids on tenders.`,
        },
        { status: 403 }
      );
    }
    const tender = store.tenders.find(
      (td) => td.id === path[1] || td.tender_number.toLowerCase() === path[1].toLowerCase()
    );
    if (!tender) {
      return NextResponse.json({ detail: 'Tender not found.' }, { status: 404 });
    }
    if (tender.status !== 'PUBLISHED' && tender.status !== 'BIDDING_OPEN') {
      return NextResponse.json(
        { detail: `Tender ${tender.tender_number} is currently "${tender.status}" and not accepting bids.` },
        { status: 400 }
      );
    }

    const bidderSlug =
      isAdmin && body.bidder_tenant_slug
        ? String(body.bidder_tenant_slug).trim().toLowerCase()
        : mySlug.toLowerCase();
    const { tenant: bidderTenant, trucks: bidderTrucks } = resolveTenantAndFleet(bidderSlug);

    const noComminglingAttested = Boolean(body.no_commingling_attested);
    const deconflictionReady = Boolean(body.deconfliction_ready);

    const eligibility = evaluateBidderForTender(tender, bidderTenant, bidderTrucks, {
      no_commingling_attested: noComminglingAttested,
      deconfliction_ready: deconflictionReady,
    });

    const restrictedTender =
      tender.issuer_type === 'UN_NGO' ||
      tender.require_un_ngo_standards ||
      tender.min_certified_trucks > 0;

    if (restrictedTender && !eligibility.eligible) {
      return NextResponse.json(
        {
          detail: `Bidder ineligible for tender ${tender.tender_number}: ${eligibility.reasons.join(' ')}`,
          eligibility_snapshot: eligibility,
        },
        { status: 403 }
      );
    }

    const unitRateCents =
      body.unit_rate_cents !== undefined
        ? Math.max(0, Math.round(Number(body.unit_rate_cents)))
        : Math.max(0, Math.round(Number(body.unit_rate_usd || 0) * 100));
    const totalBidCents =
      body.total_bid_cents !== undefined
        ? Math.max(0, Math.round(Number(body.total_bid_cents)))
        : body.total_bid_usd !== undefined
          ? Math.max(0, Math.round(Number(body.total_bid_usd) * 100))
          : unitRateCents;

    if (totalBidCents <= 0) {
      return NextResponse.json(
        { detail: 'total_bid_cents (or unit_rate_cents) must be greater than zero.' },
        { status: 400 }
      );
    }

    const standby24hCents =
      body.standby_24h_cents !== undefined
        ? Math.max(0, Math.round(Number(body.standby_24h_cents)))
        : Math.max(0, Math.round(Number(body.standby_24h_usd || 0) * 100));

    const assignedTruckIds = Array.isArray(body.assigned_truck_ids)
      ? body.assigned_truck_ids.map((id) => String(id).trim()).filter(Boolean)
      : (eligibility.certified_truck_ids || []).slice(
        0,
        Math.max(1, Number(body.offered_trucks_count || tender.min_certified_trucks || 1))
      );

    const offeredTrucksCount = Math.max(
      1,
      Math.round(
        Number(
          body.offered_trucks_count ||
          assignedTruckIds.length ||
          eligibility.certified_trucks_count ||
          1
        )
      )
    );

    const lotCodes = Array.isArray(body.lot_codes)
      ? body.lot_codes.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
      : tender.lots.map((l) => l.lot_code);

    const nowIso = new Date().toISOString();
    const existingBidsForTender = store.tenderBids.filter((b) => b.tender_id === tender.id);
    const provisionalBid: TenderBidRecord = {
      id: `tbid-${crypto.randomUUID().slice(0, 10)}`,
      tender_id: tender.id,
      bidder_tenant_id: bidderTenant?.id || authUser.tenant_id,
      bidder_tenant_slug: bidderTenant?.slug || bidderSlug,
      bidder_name:
        String(body.bidder_name || '').trim() ||
        bidderTenant?.name_en ||
        authUser.tenant_name_en ||
        authUser.full_name_en,
      bidder_user_id: authUser.id,
      lot_codes: lotCodes,
      pricing_mode:
        canonicalizePricingMode(body.pricing_mode || tender.pricing_mode) || tender.pricing_mode,
      unit_rate_cents: unitRateCents || totalBidCents,
      total_bid_cents: totalBidCents,
      currency: resolveCurrency(body.currency || tender.currency),
      offered_trucks_count: offeredTrucksCount,
      assigned_truck_ids: assignedTruckIds,
      standby_24h_cents: standby24hCents,
      transit_days: Math.max(1, Math.round(Number(body.transit_days || 3))),
      no_commingling_attested: noComminglingAttested,
      deconfliction_ready: deconflictionReady,
      proposal_notes: String(body.proposal_notes || '').trim(),
      eligibility_snapshot: eligibility,
      score_breakdown: {
        price_score: 0,
        fleet_readiness_score: 0,
        compliance_score: 0,
        transit_score: 0,
        weighted_total: 0,
      },
      status: eligibility.eligible ? 'SUBMITTED' : 'DISQUALIFIED',
      created_at: nowIso,
      updated_at: nowIso,
    };

    provisionalBid.score_breakdown = computeTenderBidScore(
      tender,
      provisionalBid,
      existingBidsForTender
    );

    store.tenderBids.unshift(provisionalBid);
    await pgWriteTenantEntity(
      tender.tenant_slug,
      'tender_bid',
      provisionalBid as unknown as Record<string, unknown>
    );

    dispatchPlatformNotification({
      recipientTenantSlug: tender.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `tender-bid:${provisionalBid.id}`,
      category: 'TENDER_LIFECYCLE',
      priority: 'HIGH',
      titleEn: `New Tender Bid Submitted — ${tender.tender_number}`,
      titleAr: `تم تقديم عرض مناقصة جديد — ${tender.tender_number}`,
      bodyEn: `${provisionalBid.bidder_name} submitted a structured bid (${provisionalBid.offered_trucks_count} trucks, score ${provisionalBid.score_breakdown.weighted_total}/100).`,
      bodyAr: `قدمت ${provisionalBid.bidder_name} عرضاً للمناقصة (${provisionalBid.offered_trucks_count} شاحنات، التقييم ${provisionalBid.score_breakdown.weighted_total}/100).`,
      deepLink: `/tenders-portal?tab=MANAGE_TENDERS&entityId=${encodeURIComponent(tender.id)}`,
      source: {
        href: `/tenders-portal?tab=MANAGE_TENDERS&entityId=${encodeURIComponent(tender.id)}`,
        portal: 'tenders-portal',
        tab: 'MANAGE_TENDERS',
        entityType: 'TENDER_BID',
        entityId: provisionalBid.id,
        labelEn: `Tender Bids · ${tender.tender_number}`,
        labelAr: `عروض المناقصة · ${tender.tender_number}`,
      },
      channels: ['IN_APP', 'EMAIL', 'WHATSAPP'],
    });

    return NextResponse.json({ bid: provisionalBid }, { status: 201 });
  }

  // 4. POST /api/v2/tenders/:id/bids/:bidId/evaluate — Weighted Scoring & Shortlist / Disqualify
  if (path[1] && path[2] === 'bids' && path[3] && path[4] === 'evaluate' && path.length === 5) {
    const tender = store.tenders.find(
      (td) => td.id === path[1] || td.tender_number.toLowerCase() === path[1].toLowerCase()
    );
    if (!tender) {
      return NextResponse.json({ detail: 'Tender not found.' }, { status: 404 });
    }
    if (!canManageTender(authUser, tender)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the issuing organization or platform admin may evaluate bids.' },
        { status: 403 }
      );
    }

    const bid = store.tenderBids.find((b) => b.id === path[3] && b.tender_id === tender.id);
    if (!bid) {
      return NextResponse.json({ detail: 'Tender bid not found.' }, { status: 404 });
    }

    const prev = bid.score_breakdown || {
      price_score: 75,
      fleet_readiness_score: 75,
      compliance_score: 75,
      transit_score: 75,
      weighted_total: 75,
    };

    const clamp = (val: unknown, fallback: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : fallback;
    };

    const priceScore = clamp(body.price_score, prev.price_score);
    const fleetScore = clamp(body.fleet_readiness_score, prev.fleet_readiness_score);
    const complianceScore = clamp(body.compliance_score, prev.compliance_score);
    const transitScore = clamp(body.transit_score, prev.transit_score);
    const weightedTotal = Math.round(
      priceScore * 0.4 + fleetScore * 0.25 + complianceScore * 0.2 + transitScore * 0.15
    );

    bid.score_breakdown = {
      price_score: priceScore,
      fleet_readiness_score: fleetScore,
      compliance_score: complianceScore,
      transit_score: transitScore,
      weighted_total: weightedTotal,
      evaluated_by: authUser.full_name_en || authUser.email,
      evaluated_at: new Date().toISOString(),
      notes:
        body.notes !== undefined ? String(body.notes || '').trim() : prev.notes || '',
    };

    if (body.status) {
      const nextBidStatus = String(body.status).toUpperCase() as TenderBidStatus;
      if (VALID_BID_STATUSES.includes(nextBidStatus) && nextBidStatus !== 'AWARDED') {
        bid.status = nextBidStatus;
      }
    }

    if (tender.status === 'PUBLISHED' || tender.status === 'BIDDING_OPEN') {
      tender.status = 'EVALUATION';
      tender.updated_at = new Date().toISOString();
      await pgWriteTenantEntity(
        tender.tenant_slug,
        'tender',
        tender as unknown as Record<string, unknown>
      );
    }

    bid.updated_at = new Date().toISOString();
    await pgWriteTenantEntity(
      tender.tenant_slug,
      'tender_bid',
      bid as unknown as Record<string, unknown>
    );

    dispatchPlatformNotification({
      recipientTenantId: bid.bidder_tenant_id,
      recipientTenantSlug: bid.bidder_tenant_slug,
      recipientUserId: bid.bidder_user_id,
      actorUserId: authUser.id,
      idempotencyKey: `tender-eval:${bid.id}:${bid.updated_at}`,
      category: 'TENDER_LIFECYCLE',
      priority: 'HIGH',
      titleEn: `Bid Evaluated on ${tender.tender_number} (${bid.status})`,
      titleAr: `تم تقييم عرضك في المناقصة ${tender.tender_number} (${bid.status})`,
      bodyEn: `Weighted score: ${bid.score_breakdown.weighted_total}/100 · Status: ${bid.status}.`,
      bodyAr: `النتيجة الموزونة: ${bid.score_breakdown.weighted_total}/100 · الحالة: ${bid.status}.`,
      deepLink: `/tenders-portal?tab=BIDDING_WORKBENCH&entityId=${encodeURIComponent(tender.id)}`,
      source: {
        href: `/tenders-portal?tab=BIDDING_WORKBENCH&entityId=${encodeURIComponent(tender.id)}`,
        portal: 'tenders-portal',
        tab: 'BIDDING_WORKBENCH',
        entityType: 'TENDER_BID',
        entityId: bid.id,
        labelEn: `Bid Evaluation · ${tender.tender_number}`,
        labelAr: `تقييم العطاء · ${tender.tender_number}`,
      },
      channels: ['IN_APP', 'EMAIL', 'WHATSAPP'],
    });

    return NextResponse.json({ bid, tender });
  }

  // 5. POST /api/v2/tenders/:id/award — Full or Split-Lot Award Creating Linked Shipment(s) & Customs File(s)
  if (path[1] && path[2] === 'award' && path.length === 3) {
    const tender = store.tenders.find(
      (td) => td.id === path[1] || td.tender_number.toLowerCase() === path[1].toLowerCase()
    );
    if (!tender) {
      return NextResponse.json({ detail: 'Tender not found.' }, { status: 404 });
    }
    if (!canManageTender(authUser, tender)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the issuing organization or platform admin may award this tender.' },
        { status: 403 }
      );
    }
    if (tender.status === 'CANCELLED') {
      return NextResponse.json(
        { detail: 'Cannot award a cancelled tender.' },
        { status: 400 }
      );
    }

    const lotAwardsInput = Array.isArray(body.lot_awards)
      ? (body.lot_awards as { lot_code?: string; bid_id?: string }[])
      : [];
    const singleBidId = String(body.bid_id || '').trim();

    if (!singleBidId && lotAwardsInput.length === 0) {
      return NextResponse.json(
        { detail: 'Provide bid_id (full award) or lot_awards[] (split-lot award).' },
        { status: 400 }
      );
    }

    const awardsToProcess: { bid: TenderBidRecord; lot?: TenderLotSpec }[] = [];
    if (lotAwardsInput.length > 0) {
      for (const item of lotAwardsInput) {
        const b = store.tenderBids.find(
          (x) => x.id === String(item.bid_id || '').trim() && x.tender_id === tender.id
        );
        if (!b) {
          return NextResponse.json(
            { detail: `Bid "${item.bid_id}" not found for tender ${tender.tender_number}.` },
            { status: 404 }
          );
        }
        const lot = tender.lots.find(
          (l) => l.lot_code.toLowerCase() === String(item.lot_code || '').trim().toLowerCase()
        );
        awardsToProcess.push({ bid: b, lot });
      }
    } else {
      const b = store.tenderBids.find((x) => x.id === singleBidId && x.tender_id === tender.id);
      if (!b) {
        return NextResponse.json({ detail: 'Winning bid not found.' }, { status: 404 });
      }
      awardsToProcess.push({ bid: b });
    }

    // Re-verify bidder eligibility server-side before awarding!
    const restrictedTender =
      tender.issuer_type === 'UN_NGO' ||
      tender.require_un_ngo_standards ||
      tender.min_certified_trucks > 0;
    for (const entry of awardsToProcess) {
      const { tenant: bTenant, trucks: bTrucks } = resolveTenantAndFleet(
        entry.bid.bidder_tenant_slug
      );
      const liveCheck = evaluateBidderForTender(tender, bTenant, bTrucks, {
        no_commingling_attested: entry.bid.no_commingling_attested,
        deconfliction_ready: entry.bid.deconfliction_ready,
      });
      entry.bid.eligibility_snapshot = liveCheck;
      if (restrictedTender && !liveCheck.eligible) {
        return NextResponse.json(
          {
            detail: `Award blocked: Bidder "${entry.bid.bidder_name}" does not meet tender eligibility (${liveCheck.reasons.join(' ')}).`,
            eligibility_snapshot: liveCheck,
          },
          { status: 403 }
        );
      }
    }

    const nowIso = new Date().toISOString();
    const createdShipments: ShipmentSummary[] = [];
    const awardedBidIdSet = new Set<string>(tender.awarded_bid_ids || []);
    const linkedShipmentIdSet = new Set<string>(tender.linked_shipment_ids || []);

    for (const entry of awardsToProcess) {
      entry.bid.status = 'AWARDED';
      entry.bid.updated_at = nowIso;
      awardedBidIdSet.add(entry.bid.id);

      const createdShipment = createLinkedShipmentForAward({
        tender,
        bid: entry.bid,
        lot: entry.lot,
        authUser,
        nowIso,
      });
      store.shipments.unshift(createdShipment);
      createdShipments.push(createdShipment);
      linkedShipmentIdSet.add(createdShipment.id);

      if (entry.lot) {
        entry.lot.awarded_bid_id = entry.bid.id;
        entry.lot.awarded_tenant_slug = entry.bid.bidder_tenant_slug;
        entry.lot.shipment_id = createdShipment.id;
      } else {
        for (const lot of tender.lots) {
          if (!lot.awarded_bid_id) {
            lot.awarded_bid_id = entry.bid.id;
            lot.awarded_tenant_slug = entry.bid.bidder_tenant_slug;
            lot.shipment_id = createdShipment.id;
          }
        }
      }

      await pgWriteTenantEntity(tender.tenant_slug, 'shipment', {
        id: createdShipment.id,
        reference_code: createdShipment.ref,
        title_en: createdShipment.titleEn,
        title_ar: createdShipment.titleAr,
        commodity_category: createdShipment.commodityCategory,
        required_truck_type: createdShipment.requiredTruckType,
        origin_hub_code: createdShipment.originHubCode,
        destination_hub_code: createdShipment.destinationHubCode,
        origin_address_en: entry.lot?.origin || tender.origin,
        origin_address_ar: entry.lot?.origin || tender.origin,
        destination_address_en: entry.lot?.destination || tender.destination,
        destination_address_ar: entry.lot?.destination || tender.destination,
        cargo_weight_kg: createdShipment.cargoWeightKg,
        weight_mt: createdShipment.weightMt,
        volume_cbm: createdShipment.volumeCbm,
        distance_km: createdShipment.distanceKm,
        target_rate_cents: createdShipment.rate,
        currency: entry.bid.currency,
        pricing_mode: entry.bid.pricing_mode,
        pricing_profile: createdShipment.pricingProfile,
        official_vouchers: [],
        standby_logs: [],
        proof_bundle: { isComplete: false },
        customs_clearance: createdShipment.customs_clearance || {},
      });

      await pgWriteTenantEntity(
        tender.tenant_slug,
        'tender_bid',
        entry.bid as unknown as Record<string, unknown>
      );

      recordAuditEvent({
        shipmentId: createdShipment.id,
        eventType: 'AWARDED',
        toStatus: 'ASSIGNED',
        actorName: actor.name,
        actorRole: authUser.role,
        titleEn: `Tender ${tender.tender_number} awarded to ${entry.bid.bidder_name}${entry.lot ? ` (${entry.lot.lot_code})` : ''}`,
        titleAr: `ترسية المناقصة ${tender.tender_number} لصالح ${entry.bid.bidder_name}${entry.lot ? ` (${entry.lot.lot_code})` : ''}`,
      });
    }

    // Mark remaining non-awarded bids as REJECTED on full award
    if (lotAwardsInput.length === 0) {
      for (const other of store.tenderBids) {
        if (other.tender_id === tender.id && !awardedBidIdSet.has(other.id) && other.status !== 'DISQUALIFIED') {
          other.status = 'REJECTED';
          other.updated_at = nowIso;
          await pgWriteTenantEntity(
            tender.tenant_slug,
            'tender_bid',
            other as unknown as Record<string, unknown>
          );
        }
      }
    }

    tender.awarded_bid_ids = Array.from(awardedBidIdSet);
    tender.linked_shipment_ids = Array.from(linkedShipmentIdSet);
    tender.status = 'AWARDED';
    tender.updated_at = nowIso;

    await pgWriteTenantEntity(
      tender.tenant_slug,
      'tender',
      tender as unknown as Record<string, unknown>
    );

    for (const entry of awardsToProcess) {
      dispatchPlatformNotification({
        recipientTenantId: entry.bid.bidder_tenant_id,
        recipientTenantSlug: entry.bid.bidder_tenant_slug,
        recipientUserId: entry.bid.bidder_user_id,
        actorUserId: authUser.id,
        idempotencyKey: `tender-award:${tender.id}:${entry.bid.id}:${entry.lot?.lot_code || 'FULL'}`,
        category: 'TENDER_LIFECYCLE',
        priority: 'CRITICAL',
        titleEn: `Tender Awarded — ${tender.tender_number}`,
        titleAr: `مبروك! تمت ترسية المناقصة — ${tender.tender_number}`,
        bodyEn: `${entry.bid.bidder_name} has been awarded ${tender.tender_number}${entry.lot ? ` (${entry.lot.lot_code})` : ''}. Linked shipment dispatch created.`,
        bodyAr: `تمت ترسية المناقصة ${tender.tender_number}${entry.lot ? ` (${entry.lot.lot_code})` : ''} لصالح ${entry.bid.bidder_name} وإنشاء شحنة التشغيل المرتبطة.`,
        deepLink: `/tenders-portal?tab=BIDDING_WORKBENCH&entityId=${encodeURIComponent(tender.id)}`,
        source: {
          href: `/tenders-portal?tab=BIDDING_WORKBENCH&entityId=${encodeURIComponent(tender.id)}`,
          portal: 'tenders-portal',
          tab: 'BIDDING_WORKBENCH',
          entityType: 'TENDER_AWARD',
          entityId: tender.id,
          labelEn: `Tender Award · ${tender.tender_number}`,
          labelAr: `ترسية المناقصة · ${tender.tender_number}`,
        },
        channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
        emailTemplate: 'BID_AWARD_RENTAL',
      });
    }

    return NextResponse.json({
      tender,
      awarded_bids: awardsToProcess.map((e) => e.bid),
      shipments: createdShipments,
    });
  }

  return NextResponse.json(
    { detail: `Tenders POST endpoint not found: /${path.join('/')}` },
    { status: 404 }
  );
}
