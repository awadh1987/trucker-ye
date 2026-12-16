import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  CUSTOMS_STAGE_ORDER,
  evaluateProofBundle,
  type CustomsAuthorizationStatus,
  type CustomsClearanceEvent,
  type CustomsClearanceMode,
  type CustomsClearanceRecord,
  type CustomsClearanceStage,
  type CustomsCorridorRegime,
  type CustomsLaneStatus,
  type CustomsReadinessChecklist,
  type ShipmentSummary,
} from '@trucker-os/shared-contracts';
import { resolveSessionUserId } from './authSecurity';
import { dispatchPlatformNotification } from './commsEngine';
import { getStore, isSampleDemoShipment, type StoredUser } from './mockStore';
import { findShipmentByAnyIdentifier, recordAuditEvent, resolveActorMeta } from './operationsEngine';
import { pgWriteTenantEntity } from './pgPlatformBridge';
import { canAccessCustomsPortal, isCarrierOnlyUser, isPlatformAdminUser } from './portalVisibility';

const SESSION_COOKIE_NAME = 'trucker_sid';

const VALID_REGIMES: readonly CustomsCorridorRegime[] = [
  'YEMEN_PORT_BORDER',
  'GCC_CROSS_BORDER',
  'BONDED_TRANSIT',
  'UN_NGO_EXEMPT',
];

const VALID_MODES: readonly CustomsClearanceMode[] = [
  'DOOR_TO_DOOR_DDP',
  'PORT_TO_DOOR',
  'BONDED_SEALED',
  'EXEMPTION_RELIEF',
];

const VALID_AUTH_STATUSES: readonly CustomsAuthorizationStatus[] = [
  'PENDING_AUTHORIZATION',
  'AUTHORIZED',
  'REVOKED',
];

const VALID_LANES: readonly CustomsLaneStatus[] = ['GREEN', 'YELLOW', 'RED', 'EXEMPT'];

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

export function isCustomsBrokerUser(user: StoredUser): boolean {
  const role = String(user.role || '').toUpperCase();
  return role === 'CUSTOMS_BROKER' || user.tenant_type === 'CUSTOMS_BROKER';
}

export function isAuthorizedBrokerForShipment(user: StoredUser, shipment: ShipmentSummary): boolean {
  const cc = shipment.customs_clearance;
  if (!cc) return false;
  if (cc.authorization_status !== 'AUTHORIZED') return false;
  const uidMatch = Boolean(cc.assigned_broker_user_id && cc.assigned_broker_user_id === user.id);
  const slugMatch = Boolean(
    cc.assigned_broker_tenant_slug &&
    user.tenant_slug &&
    cc.assigned_broker_tenant_slug.toLowerCase() === user.tenant_slug.toLowerCase()
  );
  return uidMatch || slugMatch;
}

export function isOwningTenantForShipment(user: StoredUser, shipment: ShipmentSummary): boolean {
  if (isPlatformAdminUser(user)) return true;
  if (isCustomsBrokerUser(user)) return false;
  const userSlug = (user.tenant_slug || '').toLowerCase();
  if (!userSlug) return false;
  return (
    (shipment.shipperSlug || '').toLowerCase() === userSlug ||
    (shipment.assignedCarrierSlug || '').toLowerCase() === userSlug
  );
}

function normalizeHsCodes(raw: unknown, existing?: string[]): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 25);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 25);
  }
  return existing || [];
}

function normalizeReadiness(
  raw: unknown,
  existing?: CustomsReadinessChecklist
): CustomsReadinessChecklist {
  const base: CustomsReadinessChecklist = existing || {
    invoice_ready: false,
    packing_list_ready: false,
    bol_waybill_ready: false,
    origin_cert_ready: false,
    exemption_or_permit_ready: false,
  };
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  return {
    invoice_ready: obj.invoice_ready !== undefined ? Boolean(obj.invoice_ready) : base.invoice_ready,
    packing_list_ready:
      obj.packing_list_ready !== undefined ? Boolean(obj.packing_list_ready) : base.packing_list_ready,
    bol_waybill_ready:
      obj.bol_waybill_ready !== undefined ? Boolean(obj.bol_waybill_ready) : base.bol_waybill_ready,
    origin_cert_ready:
      obj.origin_cert_ready !== undefined ? Boolean(obj.origin_cert_ready) : base.origin_cert_ready,
    exemption_or_permit_ready:
      obj.exemption_or_permit_ready !== undefined
        ? Boolean(obj.exemption_or_permit_ready)
        : base.exemption_or_permit_ready,
  };
}

export function computeCustomsReadinessWarnings(record: CustomsClearanceRecord): string[] {
  const warnings: string[] = [];
  if (!record.readiness.invoice_ready) warnings.push('Commercial Invoice not marked ready');
  if (!record.readiness.packing_list_ready) warnings.push('Packing List not marked ready');
  if (!record.readiness.bol_waybill_ready) warnings.push('Bill of Lading / Waybill not marked ready');
  if (!record.readiness.origin_cert_ready) warnings.push('Certificate of Origin not marked ready');
  if (
    (record.corridor_regime === 'UN_NGO_EXEMPT' ||
      record.corridor_regime === 'GCC_CROSS_BORDER' ||
      record.clearance_mode === 'EXEMPTION_RELIEF') &&
    !record.readiness.exemption_or_permit_ready
  ) {
    warnings.push('Tax Exemption / Conformity Permit (UN/NGO or SABER/SFDA) not marked ready');
  }
  if (record.corridor_regime === 'YEMEN_PORT_BORDER' && !record.acd_reference) {
    warnings.push('Yemen pre-loading ACD reference is empty');
  }
  if (record.clearance_mode === 'BONDED_SEALED' && !record.bonded_seal_number) {
    warnings.push('Bonded customs seal number is missing');
  }
  return warnings;
}

async function persistShipmentCustoms(shipment: ShipmentSummary, fallbackSlug: string): Promise<boolean> {
  return pgWriteTenantEntity(shipment.shipperSlug || fallbackSlug || 'trucker-ye', 'shipment', {
    id: shipment.id,
    reference_code: shipment.ref,
    title_en: shipment.titleEn,
    title_ar: shipment.titleAr,
    commodity_category: shipment.commodityCategory || 'GENERAL_CARGO',
    required_truck_type: shipment.requiredTruckType || 'FLATBED_12M',
    origin_hub_code: shipment.originHubCode || 'YE-ADE',
    destination_hub_code: shipment.destinationHubCode || 'YE-SAH',
    cargo_weight_kg: shipment.cargoWeightKg || 20000,
    weight_mt: shipment.weightMt,
    volume_cbm: shipment.volumeCbm || 24,
    pallet_count: shipment.palletCount,
    target_rate_cents: shipment.rate,
    pricing_mode: shipment.pricingProfile?.pricing_mode || 'PER_LOAD',
    pricing_profile: shipment.pricingProfile || {},
    official_vouchers: shipment.officialVouchers || [],
    standby_logs: shipment.standbyLogs || [],
    proof_bundle: evaluateProofBundle(shipment.proofBundle),
    customs_clearance: shipment.customs_clearance || {},
  });
}

function serializeClearanceItem(sh: ShipmentSummary) {
  const cc = sh.customs_clearance!;
  return {
    shipment_id: sh.id,
    reference_code: sh.ref,
    title_en: sh.titleEn,
    title_ar: sh.titleAr,
    route: sh.route,
    route_ar: sh.routeAr,
    status: sh.status,
    shipper_slug: sh.shipperSlug,
    shipper_name_en: sh.shipperNameEn,
    shipper_name_ar: sh.shipperNameAr,
    assigned_carrier_slug: sh.assignedCarrierSlug,
    assigned_carrier_name_en: sh.assignedCarrierNameEn,
    assigned_truck_plate: sh.assignedTruckPlate,
    rate_cents: sh.rate,
    commodity_category: sh.commodityCategory,
    official_vouchers: sh.officialVouchers || [],
    proof_bundle: evaluateProofBundle(sh.proofBundle),
    customs_clearance: cc,
    readiness_warnings: computeCustomsReadinessWarnings(cc),
  };
}

export async function handleCustomsGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }
  if (!canAccessCustomsPortal(authUser)) {
    return NextResponse.json(
      { detail: 'Forbidden: Your role does not have access to the Customs Clearance Portal.' },
      { status: 403 }
    );
  }

  const store = getStore();
  const sub = path[1] || '';

  if (sub === 'clearances' && path.length === 2) {
    const isAdmin = isPlatformAdminUser(authUser);
    const isBroker = isCustomsBrokerUser(authUser);
    const isCarrierOnly = isCarrierOnlyUser(authUser);
    const sp = req.nextUrl.searchParams;
    const requestedTenantSlug = (sp.get('tenant_slug') || '').trim().toLowerCase();
    const stageFilter = (sp.get('stage') || '').trim().toUpperCase();
    const regimeFilter = (sp.get('regime') || '').trim().toUpperCase();
    const laneFilter = (sp.get('lane') || '').trim().toUpperCase();
    const q = (sp.get('q') || '').trim().toLowerCase();

    if (
      requestedTenantSlug &&
      !isAdmin &&
      requestedTenantSlug !== (authUser.tenant_slug || '').toLowerCase()
    ) {
      return NextResponse.json(
        { detail: 'Forbidden: Cross-tenant customs data access is blocked.' },
        { status: 403 }
      );
    }

    const activeShipments = store.shipments.filter(
      (sh) => !isSampleDemoShipment(sh) && !sh.deleted && !sh.archived
    );

    let scopedShipments: ShipmentSummary[];
    if (isAdmin) {
      scopedShipments = requestedTenantSlug
        ? activeShipments.filter(
          (sh) =>
            (sh.shipperSlug || '').toLowerCase() === requestedTenantSlug ||
            (sh.assignedCarrierSlug || '').toLowerCase() === requestedTenantSlug ||
            (sh.customs_clearance?.assigned_broker_tenant_slug || '').toLowerCase() ===
            requestedTenantSlug
        )
        : activeShipments;
    } else if (isBroker) {
      scopedShipments = activeShipments.filter((sh) => isAuthorizedBrokerForShipment(authUser, sh));
    } else {
      scopedShipments = activeShipments.filter((sh) => isOwningTenantForShipment(authUser, sh));
    }

    const withClearance = scopedShipments.filter((sh) => Boolean(sh.customs_clearance));
    const filteredClearances = withClearance.filter((sh) => {
      const cc = sh.customs_clearance!;
      if (stageFilter && stageFilter !== 'ALL' && cc.clearance_stage !== stageFilter) return false;
      if (regimeFilter && regimeFilter !== 'ALL' && cc.corridor_regime !== regimeFilter) return false;
      if (laneFilter && laneFilter !== 'ALL' && cc.lane_status !== laneFilter) return false;
      if (q) {
        const hay = [
          sh.ref,
          sh.titleEn,
          sh.titleAr,
          sh.shipperNameEn || '',
          sh.shipperNameAr || '',
          cc.declaration_number || '',
          cc.acd_reference || '',
          cc.port_or_crossing || '',
          cc.assigned_broker_name || '',
          cc.broker_license || '',
          ...(cc.hs_codes || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const registeredBrokers = store.users
      .filter((u) => u.is_active !== false && isCustomsBrokerUser(u))
      .map((u) => ({
        user_id: u.id,
        full_name_en: u.full_name_en,
        full_name_ar: u.full_name_ar,
        email: u.email,
        phone: u.phone,
        tenant_slug: u.tenant_slug,
        tenant_name_en: u.tenant_name_en,
        tenant_name_ar: u.tenant_name_ar,
        broker_profile: u.broker_profile || {
          broker_license: '',
          licensing_authority: '',
          assigned_ports_or_crossings: [],
          supported_regimes: ['YEMEN_PORT_BORDER'],
          authorization_scope: '',
        },
      }));

    const availableShipments =
      isBroker || isCarrierOnly
        ? []
        : scopedShipments
            .filter((sh) => !sh.customs_clearance)
            .map((sh) => ({
              id: sh.id,
              ref: sh.ref,
              title_en: sh.titleEn,
              title_ar: sh.titleAr,
              route: sh.route,
              route_ar: sh.routeAr,
              shipper_slug: sh.shipperSlug,
              status: sh.status,
            }));

    const serialized = filteredClearances.map(serializeClearanceItem);
    const stats = {
      total_files: withClearance.length,
      in_review_or_hold: withClearance.filter((s) =>
        ['UNDER_REVIEW', 'INSPECTION_HOLD', 'PRE_ARRIVAL_FILED'].includes(
          s.customs_clearance!.clearance_stage
        )
      ).length,
      released_or_gate_out: withClearance.filter((s) =>
        ['RELEASED', 'GATE_OUT'].includes(s.customs_clearance!.clearance_stage)
      ).length,
      pending_broker_auth: withClearance.filter(
        (s) => s.customs_clearance!.authorization_status !== 'AUTHORIZED'
      ).length,
    };

    return NextResponse.json({
      clearances: serialized,
      available_shipments: availableShipments,
      registered_brokers: registeredBrokers,
      stats,
      viewer_role: authUser.role,
      viewer_is_broker: isBroker,
      viewer_is_carrier_only: isCarrierOnly,
      viewer_can_initialize: !isBroker && !isCarrierOnly,
      viewer_can_authorize_broker: !isBroker && !isCarrierOnly,
      viewer_can_edit_declaration: isAdmin || isBroker || !isCarrierOnly,
      viewer_broker_profile: authUser.broker_profile || null,
    });
  }

  return NextResponse.json({ detail: `Customs GET endpoint not found: /${path.join('/')}` }, { status: 404 });
}

export async function handleCustomsPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }
  if (!canAccessCustomsPortal(authUser)) {
    return NextResponse.json(
      { detail: 'Forbidden: Your role does not have access to the Customs Clearance Portal.' },
      { status: 403 }
    );
  }

  const store = getStore();
  const isAdmin = isPlatformAdminUser(authUser);
  const isBroker = isCustomsBrokerUser(authUser);
  const isCarrierOnly = isCarrierOnlyUser(authUser);
  const actor = resolveActorMeta(authUser, isBroker ? 'BROKER' : isCarrierOnly ? 'CARRIER' : 'SHIPPER');

  // POST /api/v2/customs/clearances — Initialize a customs clearance file on a shipment
  if (path[1] === 'clearances' && path.length === 2) {
    if (isCarrierOnly && !isAdmin) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: Carrier accounts cannot initialize customs declarations. Only the owning Shipper, Warehouse, UN/NGO, or Platform Admin may open a customs file.',
        },
        { status: 403 }
      );
    }
    if (isBroker && !isAdmin) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: Licensed customs brokers cannot self-create clearance files on client shipments. The shipper/owner must initialize and authorize your account.',
        },
        { status: 403 }
      );
    }

    const shipmentIdent = String(body.shipment_id || body.reference_code || '').trim();
    if (!shipmentIdent) {
      return NextResponse.json(
        { detail: 'shipment_id or reference_code is required.' },
        { status: 400 }
      );
    }
    const shipment = findShipmentByAnyIdentifier(shipmentIdent);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (!isOwningTenantForShipment(authUser, shipment)) {
      return NextResponse.json(
        { detail: 'Forbidden: You may only initialize customs files for your organization’s shipments.' },
        { status: 403 }
      );
    }

    const regimeRaw = String(body.corridor_regime || 'YEMEN_PORT_BORDER').toUpperCase() as CustomsCorridorRegime;
    const corridor_regime: CustomsCorridorRegime = VALID_REGIMES.includes(regimeRaw)
      ? regimeRaw
      : 'YEMEN_PORT_BORDER';

    const modeRaw = String(body.clearance_mode || 'DOOR_TO_DOOR_DDP').toUpperCase() as CustomsClearanceMode;
    const clearance_mode: CustomsClearanceMode = VALID_MODES.includes(modeRaw)
      ? modeRaw
      : 'DOOR_TO_DOOR_DDP';

    const laneRaw = String(
      body.lane_status || (corridor_regime === 'UN_NGO_EXEMPT' ? 'EXEMPT' : 'YELLOW')
    ).toUpperCase() as CustomsLaneStatus;
    const lane_status: CustomsLaneStatus = VALID_LANES.includes(laneRaw) ? laneRaw : 'YELLOW';

    const stageRaw = String(body.clearance_stage || 'DOCS_PENDING').toUpperCase() as CustomsClearanceStage;
    const clearance_stage: CustomsClearanceStage = CUSTOMS_STAGE_ORDER.includes(stageRaw)
      ? stageRaw
      : 'DOCS_PENDING';

    const port_or_crossing = String(body.port_or_crossing || 'Aden Port').trim() || 'Aden Port';

    let assignedBrokerUser: StoredUser | undefined;
    const brokerUid = String(body.assigned_broker_user_id || body.broker_user_id || '').trim();
    const brokerEmail = String(body.broker_email || '').trim().toLowerCase();
    if (brokerUid) {
      assignedBrokerUser = store.users.find((u) => u.id === brokerUid && isCustomsBrokerUser(u));
    } else if (brokerEmail) {
      assignedBrokerUser = store.users.find(
        (u) => u.email.toLowerCase() === brokerEmail && isCustomsBrokerUser(u)
      );
    }

    const authRaw = String(
      body.authorization_status || (assignedBrokerUser ? 'AUTHORIZED' : 'PENDING_AUTHORIZATION')
    ).toUpperCase() as CustomsAuthorizationStatus;
    const authorization_status: CustomsAuthorizationStatus = VALID_AUTH_STATUSES.includes(authRaw)
      ? authRaw
      : 'PENDING_AUTHORIZATION';

    const nowIso = new Date().toISOString();
    const initEvent: CustomsClearanceEvent = {
      id: `cevt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: nowIso,
      actor_name: actor.name,
      actor_role: authUser.role,
      action: 'CUSTOMS_FILE_CREATED',
      stage: clearance_stage,
      note: String(body.note || `Initialized ${corridor_regime} clearance at ${port_or_crossing}`).trim(),
    };

    const record: CustomsClearanceRecord = {
      corridor_regime,
      port_or_crossing,
      clearance_mode,
      declaration_number: String(body.declaration_number || '').trim() || undefined,
      acd_reference: String(body.acd_reference || '').trim() || undefined,
      hs_codes: normalizeHsCodes(body.hs_codes),
      certificate_of_origin_ref: String(body.certificate_of_origin_ref || '').trim() || undefined,
      exemption_or_conformity_ref:
        String(body.exemption_or_conformity_ref || '').trim() || undefined,
      bonded_seal_number: String(body.bonded_seal_number || '').trim() || undefined,
      assigned_broker_user_id: assignedBrokerUser?.id || (brokerUid || undefined),
      assigned_broker_name:
        assignedBrokerUser?.full_name_en ||
        String(body.assigned_broker_name || '').trim() ||
        undefined,
      assigned_broker_tenant_slug: assignedBrokerUser?.tenant_slug || undefined,
      broker_license:
        assignedBrokerUser?.broker_profile?.broker_license ||
        String(body.broker_license || '').trim() ||
        undefined,
      authorization_status,
      clearance_stage,
      lane_status,
      readiness: normalizeReadiness(body.readiness),
      events: [initEvent],
      created_at: nowIso,
      updated_at: nowIso,
    };

    shipment.customs_clearance = record;
    await persistShipmentCustoms(shipment, authUser.tenant_slug);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'CHECKPOINT',
      toStatus: shipment.status,
      actorName: actor.name,
      actorRole: authUser.role,
      titleEn: `Customs file initialized (${port_or_crossing} · ${corridor_regime})`,
      titleAr: `تم فتح ملف تخليص جمركي (${port_or_crossing} · ${corridor_regime})`,
    });

    dispatchPlatformNotification({
      recipientUserId: record.assigned_broker_user_id,
      recipientTenantSlug: record.assigned_broker_tenant_slug || shipment.shipperSlug || authUser.tenant_slug,
      actorUserId: authUser.id,
      idempotencyKey: `customs-created:${shipment.id}:${nowIso}`,
      category: 'CUSTOMS_CLEARANCE',
      priority: 'HIGH',
      titleEn: `Customs Clearance Opened — ${shipment.ref}`,
      titleAr: `فتح ملف تخليص جمركي — ${shipment.ref}`,
      bodyEn: `${port_or_crossing} (${corridor_regime}) · Stage: ${clearance_stage}.`,
      bodyAr: `المنفذ: ${port_or_crossing} (${corridor_regime}) · المرحلة: ${clearance_stage}.`,
      deepLink: `/customs-portal?tab=QUEUE&entityId=${encodeURIComponent(shipment.id)}`,
      operationId: shipment.id,
      source: {
        href: `/customs-portal?tab=QUEUE&entityId=${encodeURIComponent(shipment.id)}`,
        portal: 'customs-portal',
        tab: 'QUEUE',
        entityType: 'CUSTOMS_CLEARANCE',
        entityId: shipment.id,
        operationId: shipment.id,
        labelEn: `Customs Queue · ${shipment.ref}`,
        labelAr: `طابور التخليص · ${shipment.ref}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
    });

    return NextResponse.json(
      {
        clearance: serializeClearanceItem(shipment),
        readiness_warnings: computeCustomsReadinessWarnings(record),
      },
      { status: 201 }
    );
  }

  // POST /api/v2/customs/clearances/:shipmentId/authorize-broker
  if (path[1] === 'clearances' && path[2] && path[3] === 'authorize-broker') {
    if (isCarrierOnly && !isAdmin) {
      return NextResponse.json(
        { detail: 'Forbidden: Carrier accounts cannot authorize or revoke customs brokers.' },
        { status: 403 }
      );
    }
    if (isBroker && !isAdmin) {
      return NextResponse.json(
        { detail: 'Forbidden: Customs brokers cannot self-authorize client declarations.' },
        { status: 403 }
      );
    }

    const shipment = findShipmentByAnyIdentifier(path[2]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (!isOwningTenantForShipment(authUser, shipment)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the owning shipper/organization or platform admin may authorize a broker.' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const cur: CustomsClearanceRecord = shipment.customs_clearance || {
      corridor_regime: 'YEMEN_PORT_BORDER',
      port_or_crossing: 'Aden Port',
      clearance_mode: 'DOOR_TO_DOOR_DDP',
      authorization_status: 'PENDING_AUTHORIZATION',
      clearance_stage: 'DOCS_PENDING',
      lane_status: 'YELLOW',
      readiness: normalizeReadiness(undefined),
      events: [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    const brokerUid = String(body.broker_user_id || body.assigned_broker_user_id || '').trim();
    const brokerEmail = String(body.broker_email || '').trim().toLowerCase();
    let brokerUser: StoredUser | undefined;
    if (brokerUid) {
      brokerUser = store.users.find((u) => u.id === brokerUid && isCustomsBrokerUser(u));
    } else if (brokerEmail) {
      brokerUser = store.users.find(
        (u) => u.email.toLowerCase() === brokerEmail && isCustomsBrokerUser(u)
      );
    }

    const rawStatus = String(body.authorization_status || 'AUTHORIZED').toUpperCase() as CustomsAuthorizationStatus;
    const authorization_status: CustomsAuthorizationStatus = VALID_AUTH_STATUSES.includes(rawStatus)
      ? rawStatus
      : 'AUTHORIZED';

    const assignedName =
      brokerUser?.full_name_en ||
      String(body.assigned_broker_name || cur.assigned_broker_name || '').trim() ||
      undefined;
    const assignedLicense =
      brokerUser?.broker_profile?.broker_license ||
      String(body.broker_license || cur.broker_license || '').trim() ||
      undefined;

    const authEvent: CustomsClearanceEvent = {
      id: `cevt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: nowIso,
      actor_name: actor.name,
      actor_role: authUser.role,
      action:
        authorization_status === 'REVOKED'
          ? 'BROKER_AUTHORIZATION_REVOKED'
          : authorization_status === 'AUTHORIZED'
            ? 'BROKER_AUTHORIZED'
            : 'BROKER_ASSIGNED_PENDING',
      stage: cur.clearance_stage,
      note:
        String(body.note || '').trim() ||
        `${authorization_status}: ${assignedName || 'Broker'} (${assignedLicense || 'N/A'})`,
    };

    const updated: CustomsClearanceRecord = {
      ...cur,
      assigned_broker_user_id: brokerUser?.id || (brokerUid || cur.assigned_broker_user_id),
      assigned_broker_name: assignedName,
      assigned_broker_tenant_slug:
        brokerUser?.tenant_slug ||
        (String(body.assigned_broker_tenant_slug || '').trim() || cur.assigned_broker_tenant_slug),
      broker_license: assignedLicense,
      authorization_status,
      events: [authEvent, ...(cur.events || [])],
      updated_at: nowIso,
    };

    shipment.customs_clearance = updated;
    await persistShipmentCustoms(shipment, authUser.tenant_slug);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'CHECKPOINT',
      toStatus: shipment.status,
      actorName: actor.name,
      actorRole: authUser.role,
      titleEn: `Customs broker ${authorization_status}: ${assignedName || 'Broker'}`,
      titleAr: `تفويض المخلص الجمركي (${authorization_status}): ${assignedName || 'مخلص'}`,
    });

    dispatchPlatformNotification({
      recipientUserId: updated.assigned_broker_user_id,
      recipientTenantSlug: updated.assigned_broker_tenant_slug || shipment.shipperSlug,
      actorUserId: authUser.id,
      idempotencyKey: `customs-auth:${shipment.id}:${authorization_status}:${nowIso}`,
      category: 'CUSTOMS_CLEARANCE',
      priority: 'HIGH',
      titleEn: `Customs Broker ${authorization_status} — ${shipment.ref}`,
      titleAr: `تفويض مخلص جمركي (${authorization_status}) — ${shipment.ref}`,
      bodyEn: `${assignedName || 'Broker'} authorization updated to ${authorization_status} for ${shipment.ref}.`,
      bodyAr: `تم تحديث تفويض ${assignedName || 'المخلص الجمركي'} إلى ${authorization_status} للشحنة ${shipment.ref}.`,
      deepLink: `/customs-portal?tab=BROKER_AUTH&entityId=${encodeURIComponent(shipment.id)}`,
      operationId: shipment.id,
      source: {
        href: `/customs-portal?tab=BROKER_AUTH&entityId=${encodeURIComponent(shipment.id)}`,
        portal: 'customs-portal',
        tab: 'BROKER_AUTH',
        entityType: 'CUSTOMS_CLEARANCE',
        entityId: shipment.id,
        operationId: shipment.id,
        labelEn: `Broker Authorization · ${shipment.ref}`,
        labelAr: `تفويض المخلص · ${shipment.ref}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
    });

    return NextResponse.json({
      clearance: serializeClearanceItem(shipment),
      readiness_warnings: computeCustomsReadinessWarnings(updated),
    });
  }

  // POST /api/v2/customs/clearances/:shipmentId/update
  if (path[1] === 'clearances' && path[2] && path[3] === 'update') {
    if (isCarrierOnly && !isAdmin) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: Carrier accounts have read-only visibility on customs declarations for assigned loads. Only the owning Shipper/NGO or an AUTHORIZED customs broker may update declarations.',
        },
        { status: 403 }
      );
    }
    const shipment = findShipmentByAnyIdentifier(path[2]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }

    const allowed =
      isAdmin ||
      isOwningTenantForShipment(authUser, shipment) ||
      (isBroker && isAuthorizedBrokerForShipment(authUser, shipment));

    if (!allowed) {
      return NextResponse.json(
        {
          detail:
            'Forbidden: Only the owning organization, platform admin, or an AUTHORIZED assigned customs broker may update this declaration.',
        },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const cur: CustomsClearanceRecord = shipment.customs_clearance || {
      corridor_regime: 'YEMEN_PORT_BORDER',
      port_or_crossing: 'Aden Port',
      clearance_mode: 'DOOR_TO_DOOR_DDP',
      authorization_status: 'PENDING_AUTHORIZATION',
      clearance_stage: 'DOCS_PENDING',
      lane_status: 'YELLOW',
      readiness: normalizeReadiness(undefined),
      events: [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    const nextRegimeRaw =
      body.corridor_regime !== undefined
        ? (String(body.corridor_regime).toUpperCase() as CustomsCorridorRegime)
        : cur.corridor_regime;
    const corridor_regime = VALID_REGIMES.includes(nextRegimeRaw)
      ? nextRegimeRaw
      : cur.corridor_regime;

    const nextModeRaw =
      body.clearance_mode !== undefined
        ? (String(body.clearance_mode).toUpperCase() as CustomsClearanceMode)
        : cur.clearance_mode;
    const clearance_mode = VALID_MODES.includes(nextModeRaw) ? nextModeRaw : cur.clearance_mode;

    const nextStageRaw =
      body.clearance_stage !== undefined
        ? (String(body.clearance_stage).toUpperCase() as CustomsClearanceStage)
        : cur.clearance_stage;
    const clearance_stage = CUSTOMS_STAGE_ORDER.includes(nextStageRaw)
      ? nextStageRaw
      : cur.clearance_stage;

    const nextLaneRaw =
      body.lane_status !== undefined
        ? (String(body.lane_status).toUpperCase() as CustomsLaneStatus)
        : cur.lane_status;
    const lane_status = VALID_LANES.includes(nextLaneRaw) ? nextLaneRaw : cur.lane_status;

    const stageChanged = clearance_stage !== cur.clearance_stage;
    const updateEvent: CustomsClearanceEvent = {
      id: `cevt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: nowIso,
      actor_name: actor.name,
      actor_role: authUser.role,
      action: stageChanged ? `STAGE_${clearance_stage}` : 'DECLARATION_UPDATED',
      stage: clearance_stage,
      note:
        String(body.note || '').trim() ||
        (stageChanged
          ? `Stage advanced ${cur.clearance_stage} -> ${clearance_stage}`
          : 'Updated customs declaration fields & readiness'),
    };

    const updated: CustomsClearanceRecord = {
      ...cur,
      corridor_regime,
      port_or_crossing:
        body.port_or_crossing !== undefined
          ? String(body.port_or_crossing || '').trim() || cur.port_or_crossing
          : cur.port_or_crossing,
      clearance_mode,
      declaration_number:
        body.declaration_number !== undefined
          ? String(body.declaration_number || '').trim() || undefined
          : cur.declaration_number,
      acd_reference:
        body.acd_reference !== undefined
          ? String(body.acd_reference || '').trim() || undefined
          : cur.acd_reference,
      hs_codes:
        body.hs_codes !== undefined ? normalizeHsCodes(body.hs_codes, cur.hs_codes) : cur.hs_codes,
      certificate_of_origin_ref:
        body.certificate_of_origin_ref !== undefined
          ? String(body.certificate_of_origin_ref || '').trim() || undefined
          : cur.certificate_of_origin_ref,
      exemption_or_conformity_ref:
        body.exemption_or_conformity_ref !== undefined
          ? String(body.exemption_or_conformity_ref || '').trim() || undefined
          : cur.exemption_or_conformity_ref,
      bonded_seal_number:
        body.bonded_seal_number !== undefined
          ? String(body.bonded_seal_number || '').trim() || undefined
          : cur.bonded_seal_number,
      clearance_stage,
      lane_status,
      readiness:
        body.readiness !== undefined ? normalizeReadiness(body.readiness, cur.readiness) : cur.readiness,
      events: [updateEvent, ...(cur.events || [])].slice(0, 80),
      updated_at: nowIso,
    };

    shipment.customs_clearance = updated;
    await persistShipmentCustoms(shipment, authUser.tenant_slug);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: stageChanged ? 'CHECKPOINT' : 'DOCUMENT_UPLOADED',
      toStatus: shipment.status,
      actorName: actor.name,
      actorRole: authUser.role,
      titleEn: `Customs ${clearance_stage} (${updated.declaration_number || shipment.ref})`,
      titleAr: `تحديث التخليص الجمركي: ${clearance_stage} (${updated.declaration_number || shipment.ref})`,
    });

    const customsTargetSlug =
      isBroker ? shipment.shipperSlug : updated.assigned_broker_tenant_slug || shipment.shipperSlug;
    dispatchPlatformNotification({
      recipientTenantSlug: customsTargetSlug,
      actorUserId: authUser.id,
      idempotencyKey: `customs-upd:${shipment.id}:${clearance_stage}:${nowIso}`,
      category: 'CUSTOMS_CLEARANCE',
      priority: stageChanged ? 'HIGH' : 'NORMAL',
      titleEn: `Customs Update: ${clearance_stage} — ${shipment.ref}`,
      titleAr: `تحديث التخليص الجمركي: ${clearance_stage} — ${shipment.ref}`,
      bodyEn: `${updated.port_or_crossing} · Lane ${lane_status}${updated.declaration_number ? ` · Decl ${updated.declaration_number}` : ''}.`,
      bodyAr: `المنفذ: ${updated.port_or_crossing} · المسار ${lane_status}${updated.declaration_number ? ` · بيان ${updated.declaration_number}` : ''}.`,
      deepLink: `/customs-portal?tab=WORKSPACE&entityId=${encodeURIComponent(shipment.id)}`,
      operationId: shipment.id,
      source: {
        href: `/customs-portal?tab=WORKSPACE&entityId=${encodeURIComponent(shipment.id)}`,
        portal: 'customs-portal',
        tab: 'WORKSPACE',
        entityType: 'CUSTOMS_CLEARANCE',
        entityId: shipment.id,
        operationId: shipment.id,
        labelEn: `Customs Workspace · ${shipment.ref}`,
        labelAr: `مساحة التخليص · ${shipment.ref}`,
      },
      channels: stageChanged ? ['IN_APP', 'WHATSAPP', 'EMAIL'] : ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json({
      clearance: serializeClearanceItem(shipment),
      readiness_warnings: computeCustomsReadinessWarnings(updated),
    });
  }

  return NextResponse.json({ detail: `Customs POST endpoint not found: /${path.join('/')}` }, { status: 404 });
}
