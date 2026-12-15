import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  GEO_COUNTRIES,
  MASTER_GEO_HUBS,
  buildEscrowFundingJournal,
  buildEscrowSettlementJournal,
  buildFuelAdvanceJournal,
  calculateEscrowSplit,
  calculateTierAwareOperationFees,
  convertFromUsdCents,
  estimateCorridorFreight,
  findHubByCode,
  getYemenGovernoratesSummary,
  isReservedSlug,
  isReservedSubdomain,
  isValidDnsLabel,
  normalizeSlug,
  searchGeoHubs,
  type ActivePortalRole,
  type BackhaulMatchSummary,
  type BookingMode,
  type CurrencyCode,
  type DirectTruckRentalRecord,
  type DocumentCategory,
  type EnterprisePartnerLead,
  type GccYemenCountryIso2,
  type HubCategory,
  type LocaleCode,
  type MarketplaceNegotiation,
  type NegotiationKind,
  type OtpPurpose,
  type PostedJournalEntry,
  type RegistrationTrack,
  type ShipmentBidRecord,
  type ShipmentDocumentRecord,
  type ShipmentSkuItem,
  type TelemetryHealthStatus,
  type TelemetryPingRecord,
  type TenantPublicProfile,
  type TenantType,
  type TruckAvailabilityStatus,
  type TruckComplianceItem,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import {
  consumeVerifiedActionToken,
  createSessionToken,
  hashPasswordScrypt,
  issueWhatsAppOtpChallenge,
  readValidatedAvatar,
  readValidatedDocument,
  resolveSessionUserId,
  revokeAllUserSessions,
  revokeSessionToken,
  saveValidatedAvatar,
  saveValidatedDocument,
  verifyPasswordScrypt,
  verifyWhatsAppOtpChallenge,
} from '@/lib/authSecurity';
import {
  buildDefaultComplianceItems,
  getStore,
  haversineKm,
  REGIONAL_HUBS,
  resolveRedirectPathForRole,
  sanitizeUser,
  syncMockStoreFromPostgresAsync,
  syncMockStoreFromSqlite,
  type StoredUser,
} from '@/lib/mockStore';
import {
  buildShipmentOperationDetail,
  findShipmentByAnyIdentifier,
  HALF_MILE_METERS,
  recordAuditEvent,
  resolveActorMeta,
} from '@/lib/operationsEngine';
import { resolvePublicSlug } from '@/lib/slugRegistry';
import { handleAdminGet, handleAdminPost } from '@/lib/adminApiHandlers';
import {
  handleCommsGet,
  handleCommsJsonPost,
  handleCommsSpecialPost,
} from '@/lib/commsApiHandlers';
import { dispatchPlatformNotification, sendOperationalEmail } from '@/lib/commsEngine';
import { handleAiGet, handleAiPost } from '@/lib/aiApiHandlers';
import { handleGovernanceGet, handleGovernancePost } from '@/lib/governanceApiHandlers';
import { handleWmsGet, handleWmsPost } from '@/lib/wmsApiHandlers';
import { handleAccountingGet, handleAccountingPost } from '@/lib/accountingApiHandlers';
import {
  handlePlatformGet,
  handlePlatformJsonPost,
  handlePlatformSpecialPost,
} from '@/lib/monetizationCmsHandlers';
import { resolveTenantFeeSchedule } from '@/lib/monetizationCmsStore';
import {
  clearFailedLoginAttempts,
  readIdempotencyCache,
  readValidatedCmsImage,
  recordFailedLoginAttempt,
  writeIdempotencyCache,
} from '@/lib/monetizationCmsStore';
import { appendAdminAuditLog } from '@/lib/adminStore';
import { extractClientIp, requirePlatformAdminAccess } from '@/lib/adminRbac';
import { persistPartnerLead } from '@/lib/enterprisePersistence';
import {
  newSqliteUuid,
  persistDriverAndTruck,
  persistFleetTruckUpsert,
  persistPartnerInquiryUpsert,
  persistRegisteredTenantAndUser,
  persistUserLastLogin,
  persistUserPasswordReset,
  persistUserProfileUpdate,
  verifySqliteUserPassword,
} from '@/lib/sqlitePersistence';
import {
  ensureTenantIsolatedDbReady,
  getTenantDbConfigBySlug,
  getTenantIsolatedDbDiagnostics,
  parseTenantHomeConfig,
  testTenantDbConnectivity,
  toPublicDbRouting,
  upsertTenantDbConfig,
  verifyTenantIsolatedUserPassword,
} from '@/lib/tenantDbManager';
import { resolveTenantContext, resolveTenantContextAsync } from '@/lib/tenantResolution';
import {
  pgRegisterTenant,
  pgUpdateTenantConfig,
  pgVerifyUserPassword,
} from '@/lib/pgPlatformBridge';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

const SESSION_COOKIE_NAME = 'trucker_sid';

function extractSessionToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return cookieToken || null;
}

function getAuthenticatedUser(req: NextRequest): StoredUser | null {
  const token = extractSessionToken(req);
  const userId = resolveSessionUserId(token);
  if (!userId) return null;
  return getStore().users.find((u) => u.id === userId) || null;
}

function attachSessionCookie(res: NextResponse, token: string): NextResponse {
  const isSecure =
    process.env.NODE_ENV === 'production' ||
    process.env.APP_ENV === 'production' ||
    Boolean(process.env.APP_URL?.startsWith('https://'));
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 7}`,
  ];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.headers.append('Set-Cookie', parts.join('; '));
  return res;
}

function clearSessionCookie(res: NextResponse): NextResponse {
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax`
  );
  return res;
}

function verifySameOriginOrHeader(req: NextRequest): boolean {
  // Allow Bearer-authenticated API clients directly
  if ((req.headers.get('authorization') || '').toLowerCase().startsWith('bearer ')) {
    return true;
  }
  if (req.headers.get('x-requested-with')) return true;
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!host) return true;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

function findUserByIdentifier(identifier: string): StoredUser | undefined {
  const trimmed = identifier.trim();
  const lower = trimmed.toLowerCase();
  const digitsOnly = trimmed.replace(/\s+/g, '');
  return getStore().users.find(
    (u) =>
      u.email.toLowerCase() === lower ||
      u.phone === trimmed ||
      u.phone.replace(/\s+/g, '') === digitsOnly
  );
}

function isValidCurrency(val: string): val is CurrencyCode {
  return (CURRENCY_CODES as readonly string[]).includes(val);
}

export async function GET(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const route = path.join('/');
  const store = getStore();
  await syncMockStoreFromPostgresAsync(store);

  // Phase 5: Role-Enforced Multi-Tier Admin APIs (Fleet, Shipper, Platform, Super Admin)
  if (path[0] === 'admin') {
    return handleAdminGet(req, path);
  }

  // Phase 6: Real-Time Communications, Attachments Vault, WhatsApp Webhook Verify & Notification Engine
  if (
    path[0] === 'communications' ||
    path[0] === 'notifications' ||
    (path[0] === 'media' && path[1] === 'chat')
  ) {
    return handleCommsGet(req, path);
  }

  // Humanized AI Assistant, Bilingual Voice Concierge & Domain Context
  if (path[0] === 'ai' || path[0] === 'ai-agents') {
    return handleAiGet(req, path);
  }

  // WMS Zones/Bins, Universal UoM & 3D Load-Builder
  if (path[0] === 'wms') {
    return handleWmsGet(req, path);
  }

  // Operations Governance: Payments, Holds/Refunds, Documents, Email/Auto-Replies, Users/Items, Import
  if (path[0] === 'governance') {
    return handleGovernanceGet(req, path);
  }

  // Monetization (Plans/Billing), Home CMS & Session Watchdog Security Config
  if (path[0] === 'platform') {
    return handlePlatformGet(req, path);
  }

  // Safe uploaded CMS image serving with nosniff header
  if (path[0] === 'media' && path[1] === 'cms' && path[2]) {
    const result = readValidatedCmsImage(path[2]);
    if (!result.ok) {
      return NextResponse.json({ detail: 'CMS image not found.' }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  }

  // Safe uploaded avatar serving with nosniff header
  if (path[0] === 'media' && path[1] === 'avatars' && path[2]) {
    const result = readValidatedAvatar(path[2]);
    if (!result.ok) {
      return NextResponse.json({ detail: 'Avatar not found.' }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  }

  // Safe uploaded eBOL/ePOD evidence & signature serving with nosniff header
  if (path[0] === 'media' && path[1] === 'docs' && path[2]) {
    const result = readValidatedDocument(path[2]);
    if (!result.ok) {
      return NextResponse.json({ detail: 'Document not found.' }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  }

  // Authenticated session introspection
  if (route === 'auth/me') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      if (req.nextUrl.searchParams.get('optional') === '1') {
        return NextResponse.json({ authenticated: false, user: null }, { status: 200 });
      }
      return NextResponse.json({ authenticated: false, detail: 'Not authenticated.' }, { status: 401 });
    }
    return NextResponse.json({
      authenticated: true,
      user: sanitizeUser(user),
      redirect_path: resolveRedirectPathForRole(user.active_role),
    });
  }

  // Live tenant slug availability check
  if (route === 'tenants/check-slug') {
    const raw = req.nextUrl.searchParams.get('slug') || '';
    const normalized = normalizeSlug(raw);
    if (normalized.length < 3 || !isValidDnsLabel(normalized)) {
      return NextResponse.json({
        available: false,
        normalized_slug: normalized,
        reason: 'Slug must be a valid DNS label of 3–63 characters (lowercase letters, numbers, hyphens).',
      });
    }
    if (isReservedSlug(normalized) || isReservedSubdomain(normalized)) {
      return NextResponse.json({
        available: false,
        normalized_slug: normalized,
        reason: 'This slug is reserved by Trucker OS system routes or subdomains.',
        suggestions: [`${normalized}-ye`, `${normalized}-freight`, `${normalized}-logistics`],
      });
    }
    const exists =
      store.tenants.some((tn) => normalizeSlug(tn.slug) === normalized) ||
      store.trucks.some((tr) => normalizeSlug(tr.slug) === normalized) ||
      store.shipments.some((sh) => normalizeSlug(sh.slug) === normalized) ||
      REGIONAL_HUBS.some((h) => normalizeSlug(h.slug) === normalized);

    if (exists) {
      return NextResponse.json({
        available: false,
        normalized_slug: normalized,
        reason: 'This organization slug is already taken.',
        suggestions: [`${normalized}-ye`, `${normalized}-gcc`, `${normalized}-2026`],
      });
    }
    return NextResponse.json({
      available: true,
      normalized_slug: normalized,
    });
  }

  if (route === 'fx/rates') {
    const payload: Record<string, unknown> = {};
    for (const code of CURRENCY_CODES) {
      const spec = CURRENCY_SPECS[code];
      payload[code] = {
        currency_code: code,
        rate_per_usd: store.fxRates[code],
        symbol_en: spec.symbolEn,
        symbol_ar: spec.symbolAr,
        name_en: spec.nameEn,
        name_ar: spec.nameAr,
        minor_unit_decimals: spec.minorUnitDecimals,
        source: 'TREASURY_DESK',
        effective_at: store.fxUpdatedAt,
      };
    }
    return NextResponse.json(payload);
  }

  if (route === 'tenants/resolve') {
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      previewSubdomain: req.nextUrl.searchParams.get('subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug'),
    });

    if (!resolved.tenant) {
      return NextResponse.json({
        resolvedBy: resolved.resolvedBy,
        hostMode: resolved.hostContext.kind,
        tenant: null,
        homeConfig: null,
        dbRouting: null,
        dataSource: 'SHARED_FALLBACK',
        trucks: [],
        shipments: [],
      });
    }

    const diagnostics = getTenantIsolatedDbDiagnostics(resolved.tenant.slug);
    return NextResponse.json({
      resolvedBy: resolved.resolvedBy,
      hostMode: resolved.hostContext.kind,
      tenant: resolved.tenant,
      homeConfig: resolved.homeConfig,
      dbRouting: resolved.dbRouting,
      dataSource: resolved.dataSource,
      trucks: resolved.trucks,
      shipments: resolved.shipments,
      stats: {
        trucksCount: resolved.trucks.length,
        shipmentsCount: resolved.shipments.length,
        isolatedDbReady:
          resolved.dbRouting?.db_engine === 'postgresql'
            ? resolved.dbRouting?.isolation_mode === 'ISOLATED_LOCAL_DB'
            : Boolean(diagnostics?.dbFileExists),
        dbEngine: resolved.dbRouting?.db_engine || 'postgresql',
        walMode: diagnostics?.walMode || null,
      },
    });
  }

  if (route === 'marketplace/overview') {
    const explicitTenantSlug =
      req.nextUrl.searchParams.get('tenant_slug') || req.headers.get('x-tenant-slug');
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      previewSubdomain: req.nextUrl.searchParams.get('subdomain'),
      explicitSlug: explicitTenantSlug,
    });

    if (resolved.tenant && resolved.resolvedBy !== 'PLATFORM_DEFAULT') {
      const tenantTargetIds = new Set([
        ...resolved.trucks.map((tr) => tr.id),
        ...resolved.shipments.map((sh) => sh.id),
      ]);
      const tenantTargetSlugs = new Set([
        resolved.tenant.slug,
        ...resolved.trucks.map((tr) => tr.slug),
        ...resolved.shipments.map((sh) => sh.slug),
      ]);
      return NextResponse.json({
        trucks: resolved.trucks,
        shipments: resolved.shipments,
        hubs: REGIONAL_HUBS,
        tenants: [resolved.tenant],
        negotiations: store.negotiations.filter(
          (n) => tenantTargetIds.has(n.targetId) || tenantTargetSlugs.has(n.targetSlug)
        ),
        fxRates: store.fxRates,
        tenantScope: {
          slug: resolved.tenant.slug,
          resolvedBy: resolved.resolvedBy,
          dataSource: resolved.dataSource,
          dbRouting: resolved.dbRouting,
        },
      });
    }

    return NextResponse.json({
      trucks: store.trucks,
      shipments: store.shipments,
      hubs: REGIONAL_HUBS,
      tenants: store.tenants,
      negotiations: store.negotiations,
      fxRates: store.fxRates,
    });
  }

  if (route === 'marketplace/negotiations') {
    return NextResponse.json(store.negotiations);
  }

  if (route === 'partners/inquiries') {
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;
    return NextResponse.json({ leads: store.partnerLeads, count: store.partnerLeads.length });
  }

  if (path[0] === 'entities' && path[1]) {
    const resolved = resolvePublicSlug(path[1]);
    if (!resolved) {
      return NextResponse.json({ detail: 'Public entity slug not found.' }, { status: 404 });
    }
    return NextResponse.json(resolved);
  }

  if (route === 'fleet/registered-units') {
    const carrierSlug = req.nextUrl.searchParams.get('carrier_slug')?.trim().toLowerCase();
    const list = carrierSlug
      ? store.trucks.filter((tr) => tr.carrier_slug?.toLowerCase() === carrierSlug)
      : store.trucks;
    return NextResponse.json(list);
  }

  if (route === 'fleet/rentals') {
    return NextResponse.json(store.rentals);
  }

  if (route === 'fleet/bids') {
    const enriched = store.bids.map((bid) => {
      const sh = store.shipments.find((s) => s.id === bid.shipmentId);
      return {
        ...bid,
        shipmentRef: sh?.ref,
        shipmentTitleEn: sh?.titleEn,
        shipmentTitleAr: sh?.titleAr,
        shipmentRoute: sh?.route,
        shipmentStatus: sh?.status,
      };
    });
    return NextResponse.json(enriched);
  }

  if (route === 'shipments/live') {
    const shipperSlug = req.nextUrl.searchParams.get('shipper_slug')?.trim().toLowerCase();
    const carrierSlug = req.nextUrl.searchParams.get('carrier_slug')?.trim().toLowerCase();
    let list = store.shipments;
    if (shipperSlug) {
      list = list.filter((s) => s.shipperSlug?.toLowerCase() === shipperSlug);
    }
    if (carrierSlug) {
      list = list.filter((s) => s.assignedCarrierSlug?.toLowerCase() === carrierSlug);
    }
    return NextResponse.json(list);
  }

  if (path[0] === 'shipments' && path[1] && path.length === 2) {
    const detail = buildShipmentOperationDetail(path[1], { publicMask: false });
    if (!detail) {
      return NextResponse.json({ detail: 'Shipment operation not found.' }, { status: 404 });
    }
    return NextResponse.json(detail);
  }

  if (path[0] === 'tracking' && path[1] === 'public' && path[2]) {
    const user = getAuthenticatedUser(req);
    const detail = buildShipmentOperationDetail(path[2], { publicMask: !user });
    if (!detail) {
      return NextResponse.json({ detail: `Tracking token "${path[2]}" not found.` }, { status: 404 });
    }
    return NextResponse.json(detail);
  }

  if (route === 'telemetry/control-tower') {
    const authUser = getAuthenticatedUser(req);
    const isAuthenticated = Boolean(authUser);
    const carrierFilter = req.nextUrl.searchParams.get('carrier_slug')?.trim().toLowerCase() || '';
    const shipperFilter = req.nextUrl.searchParams.get('shipper_slug')?.trim().toLowerCase() || '';
    const statusFilter = req.nextUrl.searchParams.get('status')?.trim().toUpperCase() || '';
    const healthFilter = req.nextUrl.searchParams.get('health')?.trim().toUpperCase() || '';

    const activeTerminalStatuses = new Set(['DELIVERED', 'SETTLED', 'CANCELLED']);
    const pingByTruck = new Map<string, TelemetryPingRecord[]>();
    for (const p of store.telemetryPings) {
      const list = pingByTruck.get(p.truckId) || [];
      list.push(p);
      pingByTruck.set(p.truckId, list);
    }

    const maskDriverForGuest = (rawDriver: string) =>
      isAuthenticated ? rawDriver : rawDriver.replace(/\(\+[\d\s-]+\)/g, '(Verified Driver)');

    const units = store.trucks
      .filter((tr) => !tr.deleted && !tr.archived)
      .map((tr) => {
        const linkedShipment = store.shipments.find(
          (sh) =>
            !activeTerminalStatuses.has(sh.status) &&
            (sh.assignedTruckId === tr.id ||
              (tr.assignedShipmentRef && sh.ref === tr.assignedShipmentRef))
        );
        const truckPings = (pingByTruck.get(tr.id) || []).sort(
          (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
        );
        const opDetail = linkedShipment
          ? buildShipmentOperationDetail(linkedShipment.id, { publicMask: !isAuthenticated })
          : null;
        const latestPing =
          opDetail?.latestPing ||
          (truckPings.length > 0 ? truckPings[truckPings.length - 1] : undefined) ||
          null;

        const isLiveShipment = Boolean(linkedShipment) || tr.status === 'EN_ROUTE_LOADED';
        const privacyMode: 'LIVE_SHIPMENT' | 'CITY_LEVEL' = isLiveShipment
          ? 'LIVE_SHIPMENT'
          : 'CITY_LEVEL';

        const rawLat = latestPing?.latitude ?? tr.latitude;
        const rawLng = latestPing?.longitude ?? tr.longitude;
        const latitude = isLiveShipment ? Number(rawLat.toFixed(5)) : Number(rawLat.toFixed(2));
        const longitude = isLiveShipment ? Number(rawLng.toFixed(5)) : Number(rawLng.toFixed(2));

        const healthStatus: TelemetryHealthStatus = isLiveShipment
          ? latestPing?.healthStatus || linkedShipment?.telemetryHealth || 'ON_TIME'
          : 'ON_TIME';

        const geofenceState = isLiveShipment
          ? opDetail?.detention.geofenceState ||
            latestPing?.geofenceState ||
            'IN_TRANSIT'
          : 'CITY_HUB_STANDBY';

        const originHub =
          opDetail?.originHub ||
          (linkedShipment?.originHubCode
            ? REGIONAL_HUBS.find((h) => h.hub_code === linkedShipment.originHubCode) || null
            : null);
        const destinationHub =
          opDetail?.destinationHub ||
          (linkedShipment?.destinationHubCode
            ? REGIONAL_HUBS.find((h) => h.hub_code === linkedShipment.destinationHubCode) || null
            : null);

        const trackingToken = linkedShipment ? linkedShipment.trackingToken || linkedShipment.ref : null;

        return {
          id: tr.id,
          slug: tr.slug,
          plate: tr.plate,
          model: tr.model,
          type: tr.type,
          driver: maskDriverForGuest(tr.driver),
          license: tr.license,
          status: tr.status,
          privacyMode,
          carrierSlug: tr.carrier_slug || null,
          carrierNameEn: tr.carrier_name_en || null,
          carrierNameAr: tr.carrier_name_ar || null,
          cityEn: tr.city_en || null,
          cityAr: tr.city_ar || null,
          corridorLabelEn: tr.corridorLabelEn || null,
          corridorLabelAr: tr.corridorLabelAr || null,
          hasReeferUnit: Boolean(tr.has_reefer_unit),
          gccCrossBorderApproved: Boolean(tr.gcc_cross_border_approved),
          latitude,
          longitude,
          speedKmh: isLiveShipment ? (latestPing?.speedKmh ?? 0) : 0,
          headingDeg: isLiveShipment ? (latestPing?.headingDeg ?? 0) : 0,
          reeferTempCelsius: isLiveShipment ? (latestPing?.reeferTempCelsius ?? null) : null,
          hosRemainingHours: isLiveShipment ? (latestPing?.hosRemainingHours ?? 8.5) : null,
          healthStatus,
          geofenceState,
          detention: isLiveShipment ? opDetail?.detention || null : null,
          estimatedEtaHours: isLiveShipment ? opDetail?.estimatedEtaHours ?? null : null,
          remainingDistanceKm: isLiveShipment ? opDetail?.remainingDistanceKm ?? null : null,
          shipmentId: linkedShipment?.id || null,
          shipmentRef: linkedShipment?.ref || null,
          shipmentTitleEn: linkedShipment?.titleEn || null,
          shipmentTitleAr: linkedShipment?.titleAr || null,
          shipmentStatus: linkedShipment?.status || null,
          shipperSlug: linkedShipment?.shipperSlug || null,
          shipperNameEn: linkedShipment?.shipperNameEn || null,
          shipperNameAr: linkedShipment?.shipperNameAr || null,
          trackingToken,
          shareableTrackPath: trackingToken ? `/track/${trackingToken}` : null,
          rateUsdCents: linkedShipment ? linkedShipment.rate : tr.rate,
          lastPingAt: latestPing?.recordedAt || tr.lastPingAt || null,
          originHub,
          destinationHub,
          latestPing: isLiveShipment ? latestPing : null,
          pings: isLiveShipment ? opDetail?.pings || truckPings : [],
        };
      })
      .filter((u) => {
        if (carrierFilter && (u.carrierSlug || '').toLowerCase() !== carrierFilter) return false;
        if (shipperFilter && (u.shipperSlug || '').toLowerCase() !== shipperFilter) return false;
        if (statusFilter && statusFilter !== 'ALL' && u.status.toUpperCase() !== statusFilter) {
          return false;
        }
        if (healthFilter && healthFilter !== 'ALL' && u.healthStatus.toUpperCase() !== healthFilter) {
          return false;
        }
        return true;
      });

    const truckById = new Map(store.trucks.map((tr) => [tr.id, tr]));
    const shipmentById = new Map(store.shipments.map((sh) => [sh.id, sh]));

    const pingEvents = store.telemetryPings
      .filter(
        (p) =>
          p.geofenceState !== 'IN_TRANSIT' ||
          p.healthStatus !== 'ON_TIME' ||
          Boolean(p.checkpointNoteEn || p.checkpointNoteAr)
      )
      .map((p) => {
        const tr = truckById.get(p.truckId);
        const sh = p.shipmentId ? shipmentById.get(p.shipmentId) : undefined;
        const isLiveShipment =
          Boolean(sh) || tr?.status === 'EN_ROUTE_LOADED';
        const precision = isLiveShipment ? 4 : 2;
        return {
          id: p.id,
          source: 'PING' as const,
          shipmentId: p.shipmentId || null,
          shipmentRef: sh?.ref || null,
          truckId: p.truckId,
          plate: tr?.plate || p.truckId,
          privacyMode: isLiveShipment ? 'LIVE_SHIPMENT' : 'CITY_LEVEL',
          geofenceState: p.geofenceState,
          healthStatus: p.healthStatus,
          titleEn:
            p.checkpointNoteEn ||
            `0.5-Mile Geofence: ${p.geofenceState.replace(/_/g, ' ')}`,
          titleAr:
            p.checkpointNoteAr ||
            `نطاق السياج 0.5 ميل: ${p.geofenceState.replace(/_/g, ' ')}`,
          latitude: Number(p.latitude.toFixed(precision)),
          longitude: Number(p.longitude.toFixed(precision)),
          speedKmh: isLiveShipment ? p.speedKmh : 0,
          recordedAt: p.recordedAt,
        };
      });

    const checkpointEvents = store.auditEvents
      .filter((e) => e.eventType === 'CHECKPOINT')
      .map((e) => {
        const sh = shipmentById.get(e.shipmentId);
        const tr = sh?.assignedTruckId ? truckById.get(sh.assignedTruckId) : undefined;
        return {
          id: e.id,
          source: 'AUDIT' as const,
          shipmentId: e.shipmentId,
          shipmentRef: sh?.ref || null,
          truckId: tr?.id || null,
          plate: tr?.plate || sh?.assignedTruckPlate || null,
          geofenceState: sh?.status || 'CHECKPOINT',
          healthStatus: sh?.telemetryHealth || ('ON_TIME' as TelemetryHealthStatus),
          titleEn: e.titleEn,
          titleAr: e.titleAr,
          latitude: typeof e.latitude === 'number' ? Number(e.latitude.toFixed(4)) : null,
          longitude: typeof e.longitude === 'number' ? Number(e.longitude.toFixed(4)) : null,
          speedKmh: null,
          recordedAt: e.createdAt,
        };
      });

    const geofenceEvents = [...pingEvents, ...checkpointEvents]
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
      .slice(0, 40);

    const summary = {
      totalTrucks: units.length,
      availableNow: units.filter((u) => u.status === 'AVAILABLE_NOW').length,
      availableSoon: units.filter((u) => u.status === 'AVAILABLE_SOON').length,
      enRouteLoaded: units.filter((u) => u.status === 'EN_ROUTE_LOADED').length,
      onTimeCount: units.filter((u) => u.healthStatus === 'ON_TIME').length,
      weatherTrafficRiskCount: units.filter((u) => u.healthStatus === 'WEATHER_TRAFFIC_RISK').length,
      delayedExceptionCount: units.filter((u) => u.healthStatus === 'DELAYED_EXCEPTION').length,
      activeGeofenceAlerts: geofenceEvents.filter(
        (ev) =>
          ev.geofenceState !== 'IN_TRANSIT' || ev.healthStatus === 'DELAYED_EXCEPTION'
      ).length,
      activeFreightValueUsdCents: units
        .filter((u) => u.privacyMode === 'LIVE_SHIPMENT')
        .reduce((sum, u) => sum + (u.rateUsdCents || 0), 0),
      halfMileMeters: HALF_MILE_METERS,
      generatedAt: new Date().toISOString(),
    };

    return NextResponse.json({
      summary,
      units,
      geofenceEvents,
      hubsCount: REGIONAL_HUBS.length,
    });
  }

  if (route === 'accounting/overview' || route === 'accounting/chart-of-accounts') {
    return handleAccountingGet(req, path);
  }

  if (route === 'accounting/journals') {
    const totalDebitCents = store.journalEntries.reduce((acc, je) => acc + je.totalDebitCents, 0);
    const totalCreditCents = store.journalEntries.reduce((acc, je) => acc + je.totalCreditCents, 0);
    return NextResponse.json({
      journals: store.journalEntries,
      totals: {
        totalDebitCents,
        totalCreditCents,
        imbalanceCents: totalDebitCents - totalCreditCents,
        allBalanced: totalDebitCents === totalCreditCents && store.journalEntries.every((j) => j.isBalanced),
      },
    });
  }

  if (route === 'hubs') {
    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') || '').trim();
    const countryParam = (sp.get('country') || 'ALL').trim().toUpperCase();
    const categoryParam = (sp.get('category') || 'ALL').trim().toUpperCase();
    const tierParam = Number(sp.get('tier') || '0');
    const maxTier = tierParam === 1 || tierParam === 2 || tierParam === 3 ? tierParam : undefined;
    const validCountries = new Set(['YE', 'SA', 'AE', 'OM', 'KW', 'QA', 'BH']);
    const validCategories = new Set([
      'SEAPORT',
      'LAND_BORDER',
      'DRY_PORT',
      'INDUSTRIAL_CITY',
      'GOVERNORATE_CAPITAL',
      'COMMERCIAL_HUB',
    ]);

    const hubs = searchGeoHubs(q, {
      country: validCountries.has(countryParam) ? (countryParam as GccYemenCountryIso2) : 'ALL',
      category: validCategories.has(categoryParam) ? (categoryParam as HubCategory) : 'ALL',
      maxTier,
    });

    return NextResponse.json({
      total: hubs.length,
      masterTotal: MASTER_GEO_HUBS.length,
      yemenGovernoratesCount: getYemenGovernoratesSummary().length,
      countries: GEO_COUNTRIES,
      hubs,
    });
  }

  if (route === 'search/omni') {
    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') || '').trim().toLowerCase();
    const hubCode = (sp.get('hub_code') || '').trim().toUpperCase();
    const countryParam = (sp.get('country') || 'ALL').trim().toUpperCase();
    const categoryParam = (sp.get('hub_category') || sp.get('category') || 'ALL').trim().toUpperCase();
    const radiusKm = Number(sp.get('radius_km') || '650') || 650;
    const centerHub = findHubByCode(hubCode) || findHubByCode('YE-ADE') || REGIONAL_HUBS[0];

    const validCountries = new Set(['YE', 'SA', 'AE', 'OM', 'KW', 'QA', 'BH']);
    const validCategories = new Set([
      'SEAPORT',
      'LAND_BORDER',
      'DRY_PORT',
      'INDUSTRIAL_CITY',
      'GOVERNORATE_CAPITAL',
      'COMMERCIAL_HUB',
    ]);
    const countryFilter = validCountries.has(countryParam) ? (countryParam as GccYemenCountryIso2) : 'ALL';
    const categoryFilter = validCategories.has(categoryParam) ? (categoryParam as HubCategory) : 'ALL';

    const hubs = searchGeoHubs(q, {
      country: countryFilter,
      category: categoryFilter,
    });

    const trucks = store.trucks
      .map((tr) => {
        const dist = Number(
          haversineKm(centerHub.latitude, centerHub.longitude, tr.latitude, tr.longitude).toFixed(1)
        );
        return {
          vehicle_id: tr.id,
          slug: tr.slug,
          plate_number: tr.plate,
          make_model: tr.model,
          truck_type: tr.type,
          availability_status: tr.status,
          latitude: tr.latitude,
          longitude: tr.longitude,
          distance_km: dist,
          daily_rental_rate_cents: tr.rate,
          driver_name: tr.driver,
          city_en: tr.city_en,
          city_ar: tr.city_ar,
        };
      })
      .filter((tr) => {
        const matchesQuery =
          !q ||
          tr.plate_number.toLowerCase().includes(q) ||
          tr.make_model.toLowerCase().includes(q) ||
          tr.truck_type.toLowerCase().includes(q) ||
          tr.driver_name.toLowerCase().includes(q) ||
          (tr.city_en || '').toLowerCase().includes(q) ||
          (tr.city_ar || '').includes(q);
        const matchesCountry =
          countryFilter === 'ALL' ||
          (countryFilter === 'YE'
            ? tr.latitude < 19.2 && tr.longitude < 54.5
            : tr.distance_km <= Math.max(radiusKm, 1200));
        return matchesQuery && matchesCountry && tr.distance_km <= radiusKm;
      });

    const shipments = store.shipments.filter((sh) => {
      const origin = findHubByCode(sh.originHubCode);
      const dest = findHubByCode(sh.destinationHubCode);
      const matchesCountry =
        countryFilter === 'ALL' ||
        origin?.country_iso2 === countryFilter ||
        dest?.country_iso2 === countryFilter;
      const matchesCategory =
        categoryFilter === 'ALL' ||
        origin?.hub_category === categoryFilter ||
        dest?.hub_category === categoryFilter;
      const matchesHub =
        !hubCode || sh.originHubCode === hubCode || sh.destinationHubCode === hubCode;
      const matchesQuery =
        !q ||
        sh.ref.toLowerCase().includes(q) ||
        sh.titleEn.toLowerCase().includes(q) ||
        sh.titleAr.includes(q) ||
        sh.route.toLowerCase().includes(q);
      return matchesCountry && matchesCategory && matchesHub && matchesQuery;
    });

    return NextResponse.json({
      query: q,
      center_hub: centerHub,
      total_hubs: hubs.length,
      trucks,
      hubs,
      shipments,
    });
  }

  if (route === 'enterprise/tenant-config') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isSuper = authUser.role === 'SUPER_ADMIN';
    const requestedSlug = normalizeSlug(
      req.nextUrl.searchParams.get('tenant_slug') || authUser.tenant_slug || ''
    );
    const targetSlug = isSuper && requestedSlug ? requestedSlug : normalizeSlug(authUser.tenant_slug || '');
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === targetSlug);
    if (!tenant) {
      return NextResponse.json({ detail: 'Tenant not found.' }, { status: 404 });
    }
    const dbCfg = getTenantDbConfigBySlug(targetSlug);
    const diagnostics = getTenantIsolatedDbDiagnostics(targetSlug);
    return NextResponse.json({
      tenantSlug: targetSlug,
      tenantNameEn: tenant.name_en,
      tenantNameAr: tenant.name_ar,
      branding: tenant.branding || {},
      subdomain: tenant.subdomain || dbCfg?.subdomain || targetSlug,
      customDomain: tenant.custom_domain || dbCfg?.custom_domain || '',
      homeConfig: tenant.home_config || parseTenantHomeConfig(dbCfg?.home_config_json),
      dbRouting: tenant.db_routing || toPublicDbRouting(dbCfg, targetSlug),
      diagnostics,
      availableTenants: isSuper
        ? store.tenants.map((t) => ({ slug: t.slug, nameEn: t.name_en, nameAr: t.name_ar }))
        : [{ slug: tenant.slug, nameEn: tenant.name_en, nameAr: tenant.name_ar }],
    });
  }

  return NextResponse.json({ detail: 'Endpoint not found' }, { status: 404 });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const route = path.join('/');
  const store = getStore();

  // Phase 6: External Meta/Twilio Inbound WhatsApp Webhook (authenticated by HMAC-SHA256 before same-origin check)
  if (path[0] === 'communications' && path[1] === 'whatsapp' && path[2] === 'webhook') {
    const webhookRes = await handleCommsSpecialPost(req, path);
    if (webhookRes) return webhookRes;
  }

  // External ELD/GPS provider webhook proxy (authenticated by HMAC-SHA256 in FastAPI before same-origin check)
  if (path[0] === 'telemetry' && path[1] === 'webhooks' && path[2]) {
    const apiInternal = (process.env.TRUCKER_API_INTERNAL_URL || 'http://127.0.0.1:18040').replace(/\/$/, '');
    const rawBody = await req.arrayBuffer();
    const forwardHeaders: Record<string, string> = {
      'content-type': req.headers.get('content-type') || 'application/json',
    };
    for (const h of [
      'x-trucker-signature-256',
      'x-eld-signature-256',
      'x-hub-signature-256',
      'x-webhook-signature',
      'x-trucker-timestamp',
      'x-eld-timestamp',
      'x-webhook-timestamp',
      'x-idempotency-key',
      'x-event-id',
    ]) {
      const val = req.headers.get(h);
      if (val) forwardHeaders[h] = val;
    }
    try {
      const upstream = await fetch(
        `${apiInternal}/api/v2/telemetry/webhooks/${encodeURIComponent(path[2])}`,
        {
          method: 'POST',
          headers: forwardHeaders,
          body: rawBody,
          signal: AbortSignal.timeout(5000),
        }
      );
      const text = await upstream.text();
      return new NextResponse(text, {
        status: upstream.status,
        headers: { 'content-type': upstream.headers.get('content-type') || 'application/json' },
      });
    } catch {
      return NextResponse.json(
        { detail: 'Telemetry webhook upstream unavailable.' },
        { status: 502 }
      );
    }
  }

  if (!verifySameOriginOrHeader(req)) {
    return NextResponse.json({ detail: 'Cross-origin request rejected.' }, { status: 403 });
  }

  // Phase 6: Multipart chat PDF/photo/camera attachment upload (before JSON body parsing)
  if (path[0] === 'communications') {
    const specialCommsRes = await handleCommsSpecialPost(req, path);
    if (specialCommsRes) return specialCommsRes;
  }

  // CMS Multipart / Base64 Image Upload (before JSON parsing)
  if (path[0] === 'platform' && path[1] === 'cms' && path[2] === 'media' && path[3] === 'upload') {
    const cmsUploadRes = await handlePlatformSpecialPost(req, path);
    if (cmsUploadRes) return cmsUploadRes;
  }

  // Multipart avatar upload handler (before JSON parsing)
  if (route === 'auth/profile/avatar') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required to upload avatar.' }, { status: 401 });
    }
    const contentType = req.headers.get('content-type') || '';
    if (!contentType.includes('multipart/form-data')) {
      return NextResponse.json({ detail: 'Expected multipart/form-data with "avatar" image field.' }, { status: 400 });
    }
    try {
      const formData = await req.formData();
      const file = formData.get('avatar') ?? formData.get('file');
      if (!file || typeof file === 'string') {
        return NextResponse.json({ detail: 'No avatar image file provided.' }, { status: 400 });
      }
      const arrayBuf = await file.arrayBuffer();
      const saved = saveValidatedAvatar(Buffer.from(arrayBuf), file.type || '');
      if (!saved.ok) {
        return NextResponse.json({ detail: saved.detail }, { status: 400 });
      }
      user.avatar_url = saved.avatarUrl;
      return NextResponse.json({
        avatar_url: saved.avatarUrl,
        mime_type: saved.mimeType,
        user: sanitizeUser(user),
      });
    } catch {
      return NextResponse.json({ detail: 'Failed to process avatar upload.' }, { status: 400 });
    }
  }

  // Multipart eBOL / ePOD document & digital signature upload handler (before JSON parsing)
  if (path[0] === 'shipments' && path[1] && path[2] === 'documents') {
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    const contentType = req.headers.get('content-type') || '';
    if (!contentType.includes('multipart/form-data')) {
      return NextResponse.json(
        { detail: 'Expected multipart/form-data with document image/PDF or signature.' },
        { status: 400 }
      );
    }
    try {
      const formData = await req.formData();
      const rawCat = String(formData.get('category') || 'EPOD').toUpperCase() as DocumentCategory;
      const validCats: DocumentCategory[] = [
        'EBOL',
        'EPOD',
        'SEAL_PHOTO',
        'LOADING_PHOTO',
        'UNLOADING_PHOTO',
        'DAMAGE_CLAIM',
      ];
      const category: DocumentCategory = validCats.includes(rawCat) ? rawCat : 'EPOD';
      const notes = String(formData.get('notes') || '').trim();
      const signerName = String(formData.get('signer_name') || '').trim() || undefined;
      const fileEntry = formData.get('file');
      const sigEntry = formData.get('signature');

      if ((!fileEntry || typeof fileEntry === 'string') && (!sigEntry || typeof sigEntry === 'string')) {
        return NextResponse.json(
          { detail: 'Please attach an evidence photo/PDF or capture a digital ePOD signature.' },
          { status: 400 }
        );
      }

      let primaryUrl = '';
      let primaryMime = 'image/png';
      let primaryFileName = `${category.toLowerCase()}-${shipment.ref}.png`;
      let signatureUrl: string | undefined;

      if (fileEntry && typeof fileEntry !== 'string') {
        const buf = Buffer.from(await fileEntry.arrayBuffer());
        const saved = saveValidatedDocument(buf, fileEntry.type || '');
        if (!saved.ok) {
          return NextResponse.json({ detail: saved.detail }, { status: 400 });
        }
        primaryUrl = saved.fileUrl;
        primaryMime = saved.mimeType;
        primaryFileName = fileEntry.name || saved.fileName;
      }

      if (sigEntry && typeof sigEntry !== 'string') {
        const sigBuf = Buffer.from(await sigEntry.arrayBuffer());
        const savedSig = saveValidatedDocument(sigBuf, sigEntry.type || 'image/png');
        if (!savedSig.ok) {
          return NextResponse.json({ detail: savedSig.detail }, { status: 400 });
        }
        signatureUrl = savedSig.fileUrl;
        if (!primaryUrl) {
          primaryUrl = savedSig.fileUrl;
          primaryMime = savedSig.mimeType;
          primaryFileName = `epod-signature-${shipment.ref}.png`;
        }
      }

      const authUser = getAuthenticatedUser(req);
      const actor = resolveActorMeta(authUser, 'CARRIER');

      const doc: ShipmentDocumentRecord = {
        id: `doc-${crypto.randomUUID().slice(0, 8)}`,
        shipmentId: shipment.id,
        category,
        fileName: primaryFileName,
        fileUrl: primaryUrl,
        mimeType: primaryMime,
        signerName,
        signatureUrl,
        notes: notes || undefined,
        uploadedByName: actor.name,
        uploadedByRole: actor.role,
        uploadedAt: new Date().toISOString(),
      };
      store.documents.unshift(doc);

      recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'DOCUMENT_UPLOADED',
        actorName: actor.name,
        actorRole: actor.role,
        titleEn: `Uploaded ${category.replace('_', ' ')} evidence${signerName ? ` (Signed by ${signerName})` : ''}`,
        titleAr: `تم رفع مستند ${category.replace('_', ' ')}${signerName ? ` (بتوقيع ${signerName})` : ''}`,
        notes: notes || primaryFileName,
      });

      dispatchPlatformNotification({
        recipientRoleScope: 'ALL',
        category: 'EPOD_SIGNED',
        priority: category === 'EPOD' || category === 'DAMAGE_CLAIM' ? 'HIGH' : 'NORMAL',
        titleEn: `${category.replace('_', ' ')} Uploaded — ${shipment.ref}`,
        titleAr: `تم رفع مستند ${category.replace('_', ' ')} — ${shipment.ref}`,
        bodyEn: `${actor.name} attached ${primaryFileName}${signerName ? ` (signed by ${signerName})` : ''}.`,
        bodyAr: `أرفق ${actor.name} المستند ${primaryFileName}${signerName ? ` (بتوقيع ${signerName})` : ''}.`,
        deepLink: `/shipments/${shipment.id}`,
        operationId: shipment.id,
        channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
        whatsappPhone: shipment.contactPhone,
        emailTo: 'ops@al-saeed-overland.ye',
        emailTemplate: 'MILESTONE_GEOFENCE_EPOD',
      });

      return NextResponse.json(
        {
          document: doc,
          operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
        },
        { status: 201 }
      );
    } catch {
      return NextResponse.json({ detail: 'Failed to process evidence upload.' }, { status: 400 });
    }
  }

  let body: Record<string, unknown> = {};
  try {
    const text = await req.text();
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 });
  }

  // Server-Side Anti-Double-Click Idempotency-Key Deduplication (10-minute TTL)
  const rawIdemKey = (req.headers.get('idempotency-key') || '').trim().slice(0, 120);
  const idemCacheKey = rawIdemKey ? `${route}:${rawIdemKey}` : '';
  if (idemCacheKey) {
    const cached = readIdempotencyCache(idemCacheKey);
    if (cached) {
      const replayed = NextResponse.json(cached.body, { status: cached.status });
      replayed.headers.set('X-Idempotency-Replayed', 'true');
      return replayed;
    }
  }

  const withIdempotency = async (promise: Promise<NextResponse>): Promise<NextResponse> => {
    const res = await promise;
    if (idemCacheKey && res.status >= 200 && res.status < 500) {
      try {
        const cloned = res.clone();
        const json = (await cloned.json()) as Record<string, unknown>;
        writeIdempotencyCache(idemCacheKey, res.status, json);
      } catch {
        // Non-JSON response; skip cache
      }
    }
    return res;
  };

  // ==========================================================================
  // PHASE 5: Role-Enforced Multi-Tier Admin Mutations & 2FA-Gated Controls
  // ==========================================================================
  if (path[0] === 'admin') {
    return withIdempotency(handleAdminPost(req, path, body));
  }

  // ==========================================================================
  // PHASE 6: Real-Time Chat Messages, WhatsApp/Email Send & Notifications
  // ==========================================================================
  if (path[0] === 'communications' || path[0] === 'notifications') {
    return withIdempotency(handleCommsJsonPost(req, path, body));
  }

  // ==========================================================================
  // Humanized AI Assistant & Confirm-Gated Executor
  // ==========================================================================
  if (path[0] === 'ai' || path[0] === 'ai-agents') {
    return withIdempotency(handleAiPost(req, path, body));
  }

  // ==========================================================================
  // WMS Zones/Bins, Universal UoM & 3D Load-Builder
  // ==========================================================================
  if (path[0] === 'wms') {
    return withIdempotency(handleWmsPost(req, path, body));
  }

  if (
    route === 'accounting/journals/validate' ||
    route === 'accounting/journals/post' ||
    route === 'accounting/actions'
  ) {
    return withIdempotency(handleAccountingPost(req, path, body));
  }

  // ==========================================================================
  // Operations Governance: Payments, Holds/Refunds, Email, Users/Items & Import
  // ==========================================================================
  if (path[0] === 'governance') {
    return withIdempotency(handleGovernancePost(req, path, body));
  }

  // ==========================================================================
  // Monetization (Plans/Checkout), Home CMS & Session Watchdog Security
  // ==========================================================================
  if (path[0] === 'platform') {
    return withIdempotency(handlePlatformJsonPost(req, path, body));
  }

  // ==========================================================================
  // PHASE 3: Multi-Role & Dual-Role (HYBRID) Registration
  // ==========================================================================
  if (route === 'auth/register') {
    const trackRaw = String(body.track || 'SHIPPER').toUpperCase() as RegistrationTrack;
    const track: RegistrationTrack =
      trackRaw === 'TRUCKER' || trackRaw === 'FLEET' || trackRaw === 'HYBRID'
        ? trackRaw
        : 'SHIPPER';

    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const fullNameAr = String(body.full_name_ar || '').trim();
    const fullNameEn = String(body.full_name_en || '').trim() || fullNameAr;
    const preferredLocale: LocaleCode = body.locale === 'en' ? 'en' : 'ar';
    const rawCurrency = String(body.currency || body.payout_currency || 'USD').toUpperCase();
    const preferredCurrency: CurrencyCode = isValidCurrency(rawCurrency) ? rawCurrency : 'USD';
    const rawPayoutCurrency = String(body.payout_currency || preferredCurrency).toUpperCase();
    const payoutCurrency: CurrencyCode = isValidCurrency(rawPayoutCurrency)
      ? rawPayoutCurrency
      : preferredCurrency;

    if (!email.includes('@') || phone.length < 7 || password.length < 8 || fullNameAr.length < 2) {
      return NextResponse.json(
        {
          detail:
            'Please provide a valid name, email, WhatsApp phone (+967/+966...), and a password of at least 8 characters.',
        },
        { status: 400 }
      );
    }

    syncMockStoreFromSqlite(store);

    if (store.users.some((u) => u.email.toLowerCase() === email || u.phone === phone)) {
      return NextResponse.json(
        { detail: 'An account with this email or WhatsApp phone already exists.' },
        { status: 409 }
      );
    }

    const companyNameEn =
      String(body.company_name_en || '').trim() ||
      String(body.company_name_ar || '').trim() ||
      fullNameEn;
    const companyNameAr = String(body.company_name_ar || '').trim() || fullNameAr;
    const requestedSlug = normalizeSlug(
      String(body.tenant_slug || body.company_slug || body.slug || companyNameEn || fullNameEn)
    );
    let finalSlug = requestedSlug.length >= 3 ? requestedSlug : `org-${crypto.randomUUID().slice(0, 6)}`;

    if (
      isReservedSlug(finalSlug) ||
      isReservedSubdomain(finalSlug) ||
      !isValidDnsLabel(finalSlug) ||
      store.tenants.some((tn) => normalizeSlug(tn.slug) === finalSlug)
    ) {
      finalSlug = `${finalSlug}-${crypto.randomUUID().slice(0, 4)}`;
    }

    const homeHubCode = String(body.home_hub_code || 'YE-ADE').toUpperCase();
    const homeHub = REGIONAL_HUBS.find((h) => h.hub_code === homeHubCode) || REGIONAL_HUBS[1];

    let tenantType: TenantType = 'SHIPPER';
    let userRole = 'SHIPPER_ADMIN';
    let activeRole: ActivePortalRole = 'SHIPPER';
    let availableRoles: ActivePortalRole[] = ['SHIPPER'];
    let primaryColor = '#f59e0b';

    if (track === 'TRUCKER') {
      tenantType = 'CARRIER';
      userRole = 'DRIVER';
      activeRole = 'DRIVER';
      availableRoles = ['DRIVER', 'CARRIER'];
      primaryColor = '#10b981';
    } else if (track === 'FLEET') {
      tenantType = 'CARRIER';
      userRole = 'CARRIER_ADMIN';
      activeRole = 'CARRIER';
      availableRoles = ['CARRIER', 'DRIVER'];
      primaryColor = '#2563eb';
    } else if (track === 'HYBRID') {
      tenantType = 'HYBRID';
      userRole = 'BROKER_AGENT';
      activeRole = 'CARRIER';
      availableRoles = ['CARRIER', 'SHIPPER', 'BROKER'];
      primaryColor = '#d97706';
    } else {
      tenantType = 'SHIPPER';
      userRole = 'SHIPPER_ADMIN';
      activeRole = 'SHIPPER';
      availableRoles = ['SHIPPER'];
      primaryColor = '#0284c7';
    }

    const tenantId = newSqliteUuid();
    const userId = newSqliteUuid();
    const passwordHash = hashPasswordScrypt(password);
    const initials = (companyNameEn || fullNameEn)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'TR';

    const newTenant: TenantPublicProfile = {
      id: tenantId,
      slug: finalSlug,
      tenant_type: tenantType,
      name_en: companyNameEn,
      name_ar: companyNameAr,
      city_en: homeHub.name_en,
      city_ar: homeHub.name_ar,
      country_iso2: homeHub.country_iso2,
      kyc_verified: false,
      rating: 5.0,
      completed_trips: 0,
      active_trucks_count: track === 'TRUCKER' ? 1 : Number(body.fleet_size || 0),
      active_loads_count: 0,
      corridors_en: [`${homeHub.name_en} Regional Corridor`],
      corridors_ar: [`ممر ${homeHub.name_ar} الإقليمي`],
      description_en:
        String(body.company_description || '').trim() ||
        `Registered ${tenantType} organization operating out of ${homeHub.name_en}.`,
      description_ar:
        String(body.company_description || '').trim() ||
        `حساب مؤسسي (${tenantType}) يعمل عبر مركز ${homeHub.name_ar}.`,
      contact_phone: phone,
      contact_email: email,
      dual_role_enabled: track === 'HYBRID',
      branding: {
        primary_color: primaryColor,
        accent_color: '#10b981',
        logo_initials: initials,
        tagline_en: `${companyNameEn} — Verified Trucker OS Portal`,
        tagline_ar: `${companyNameAr} — بوابة تراكر أُو إس المعتمدة`,
        commercial_reg_id: String(body.commercial_reg_id || '').trim() || undefined,
      },
    };

    const initialTruckPlate =
      track === 'TRUCKER' && body.plate_number
        ? String(body.plate_number).trim().toUpperCase()
        : '';
    const shouldProvisionInitialTruck = Boolean(
      initialTruckPlate && !store.trucks.some((tr) => tr.plate === initialTruckPlate)
    );
    const initialTruckId = shouldProvisionInitialTruck ? newSqliteUuid() : undefined;

    const brandingPayload = {
      primary_color: primaryColor,
      accent_color: '#10b981',
      logo_initials: initials,
      tagline_en: `${companyNameEn} — Verified Trucker OS Portal`,
      tagline_ar: `${companyNameAr} — بوابة تراكر أُو إس المعتمدة`,
      commercial_reg_id: String(body.commercial_reg_id || '').trim() || undefined,
      dual_role_enabled: track === 'HYBRID',
    };
    const initialTruckPayload =
      shouldProvisionInitialTruck && initialTruckId
        ? {
            truckId: initialTruckId,
            plateNumber: initialTruckPlate,
            plateCountryIso2: homeHub.country_iso2,
            truckType: String(body.truck_type || 'FLATBED_12M'),
            makeModel: String(body.truck_model || 'Heavy Commercial Truck').trim(),
            payloadCapacityKg: Number(body.payload_kg || 28000),
            dailyRentalRateCents: Math.round(Number(body.daily_rate_usd || 450) * 100),
            perKmRateCents: 225,
            gccCrossBorderApproved: Boolean(body.gcc_approved),
            licenseNumber: String(body.driver_license || '').trim() || undefined,
            latitude: homeHub.latitude,
            longitude: homeHub.longitude,
          }
        : undefined;

    // Primary persistence: PostgreSQL (`trucker_prod` + isolated `trucker_tenant_<slug>`)
    const pgReg = await pgRegisterTenant({
      tenant_id: tenantId,
      tenant_slug: finalSlug,
      company_name_en: companyNameEn,
      company_name_ar: companyNameAr,
      track,
      commercial_reg_id: String(body.commercial_reg_id || '').trim() || null,
      currency: preferredCurrency,
      locale: preferredLocale,
      branding_config: brandingPayload,
      user_id: userId,
      email,
      phone,
      password_hash: passwordHash,
      full_name_en: fullNameEn,
      full_name_ar: fullNameAr,
      role: userRole,
      initial_truck: initialTruckPayload || null,
    });

    if (!pgReg.ok && pgReg.status === 409) {
      return NextResponse.json(
        { detail: pgReg.detail || 'An account or tenant with these details already exists.' },
        { status: 409 }
      );
    }

    if (!pgReg.ok) {
      // Fallback to SQLite only if PostgreSQL/API is unreachable
      try {
        persistRegisteredTenantAndUser({
          tenantId,
          tenantSlug: finalSlug,
          companyNameEn,
          companyNameAr,
          track,
          commercialRegId: String(body.commercial_reg_id || '').trim() || undefined,
          currency: preferredCurrency,
          locale: preferredLocale,
          brandingConfig: brandingPayload,
          userId,
          email,
          phone,
          passwordHash,
          fullNameEn,
          fullNameAr,
          role: userRole,
          initialTruck: initialTruckPayload,
        });
        try {
          upsertTenantDbConfig({
            tenantSlug: finalSlug,
            tenantId,
            isolationMode: 'ISOLATED_LOCAL_DB',
            dbEngine: 'sqlite',
            subdomain: finalSlug,
            bootstrapIfLocal: true,
          });
          ensureTenantIsolatedDbReady(finalSlug, true);
        } catch {
          // Non-fatal fallback
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/UNIQUE/i.test(msg)) {
          return NextResponse.json(
            { detail: 'An account or plate with these details already exists.' },
            { status: 409 }
          );
        }
        return NextResponse.json(
          { detail: 'Failed to persist new account to database.' },
          { status: 500 }
        );
      }
    }

    store.tenants.unshift(newTenant);

    // If individual trucker provided truck details, immediately provision their live truck unit
    if (shouldProvisionInitialTruck && initialTruckId) {
      store.trucks.unshift({
        id: initialTruckId,
        slug: normalizeSlug(initialTruckPlate),
        plate: initialTruckPlate,
        model: String(body.truck_model || 'Heavy Commercial Truck').trim(),
        type: String(body.truck_type || 'FLATBED_12M'),
        driver: `${fullNameAr} (${phone})`,
        license: String(body.driver_license || 'PENDING-KYC').trim().toUpperCase(),
        rate: Math.round(Number(body.daily_rate_usd || 450) * 100),
        payloadKg: Number(body.payload_kg || 28000),
        status: 'AVAILABLE_NOW',
        city_en: homeHub.name_en,
        city_ar: homeHub.name_ar,
        corridorLabelEn: `${homeHub.name_en} ↔ Regional Corridors`,
        corridorLabelAr: `${homeHub.name_ar} ↔ الممرات الإقليمية`,
        carrier_slug: finalSlug,
        carrier_name_en: companyNameEn,
        carrier_name_ar: companyNameAr,
        gcc_cross_border_approved: Boolean(body.gcc_approved),
        imageUrl: '/images/hero_yemen_gcc_corridor.jpg',
        latitude: homeHub.latitude,
        longitude: homeHub.longitude,
      });
    }

    const newUser: StoredUser = {
      id: userId,
      email,
      phone,
      full_name_ar: fullNameAr,
      full_name_en: fullNameEn,
      role: userRole,
      active_role: activeRole,
      available_roles: availableRoles,
      avatar_url: '',
      bio_en: String(body.bio_en || '').trim(),
      bio_ar: String(body.bio_ar || '').trim(),
      company_role_title:
        track === 'HYBRID'
          ? 'Hybrid 3PL Partner'
          : track === 'FLEET'
            ? 'Fleet Operations Director'
            : track === 'TRUCKER'
              ? 'Owner-Operator Driver'
              : 'Shipper / Trader Admin',
      tenant_id: tenantId,
      tenant_slug: finalSlug,
      tenant_name_en: companyNameEn,
      tenant_name_ar: companyNameAr,
      tenant_type: tenantType,
      linked_organizations: [
        {
          tenant_id: tenantId,
          slug: finalSlug,
          name_en: companyNameEn,
          name_ar: companyNameAr,
          tenant_type: tenantType,
          roles: availableRoles,
        },
      ],
      currency: preferredCurrency,
      payout_currency: payoutCurrency,
      locale: preferredLocale,
      whatsapp_verified: false,
      two_factor_enabled: Boolean(body.enable_whatsapp_2fa),
      two_factor_method: 'WHATSAPP_OTP',
      notification_preferences: { in_app: true, whatsapp: true, email: true },
      kyc_verified: false,
      onboarding_completed: false,
      is_active: true,
      password_hash: passwordHash,
    };

    store.users.unshift(newUser);
    const token = createSessionToken(newUser.id);
    const redirectPath = resolveRedirectPathForRole(newUser.active_role);

    dispatchPlatformNotification({
      recipientUserId: newUser.id,
      recipientTenantSlug: finalSlug,
      recipientRoleScope: 'ALL',
      category: 'AUTH_SECURITY',
      priority: 'NORMAL',
      titleEn: `Welcome to Trucker OS — /${finalSlug} Provisioned`,
      titleAr: `مرحباً بك في تراكر أُو إس — تم تفعيل /${finalSlug}`,
      bodyEn: `Your ${track} workspace is live. Complete your KYB verification and WhatsApp 2FA setup in Account Settings.`,
      bodyAr: `مساحة عملك جاهزة الآن. أكمل التحقق التجاري وتفعيل المصادقة الثنائية عبر واتساب من إعدادات الحساب.`,
      deepLink: redirectPath,
      channels: ['IN_APP', 'EMAIL'],
      emailTo: newUser.email,
      emailTemplate: 'REGISTRATION_VERIFY',
    });

    const res = NextResponse.json(
      {
        authenticated: true,
        access_token: token,
        user: sanitizeUser(newUser),
        redirect_path: redirectPath,
        tenant: newTenant,
      },
      { status: 201 }
    );
    return attachSessionCookie(res, token);
  }

  // ==========================================================================
  // PHASE 3: Portal & Tenant Login (Password + Opt-in WhatsApp 2FA)
  // ==========================================================================
  if (route === 'auth/login') {
    const identifier = String(body.identifier || '').trim();
    const password = String(body.password || '');
    const tenantSlug = String(body.tenant_slug || '').trim();
    const locale: LocaleCode = body.locale === 'en' ? 'en' : 'ar';

    if (!identifier || !password) {
      return NextResponse.json(
        { detail: 'Email/WhatsApp phone and password are required.' },
        { status: 400 }
      );
    }

    await syncMockStoreFromPostgresAsync(store, true);
    const resolvedHostTenant = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug: tenantSlug || req.headers.get('x-tenant-slug'),
    });
    const scopedTenantSlug =
      resolvedHostTenant.tenant?.slug || (tenantSlug ? normalizeSlug(tenantSlug) : '');

    const user = findUserByIdentifier(identifier);
    const clientIp = extractClientIp(req);
    const failBucketKey = `${identifier.toLowerCase()}@${clientIp}`;
    const pgAuthCheck = await pgVerifyUserPassword(
      identifier,
      password,
      scopedTenantSlug || undefined
    );
    const isolatedCheck =
      !pgAuthCheck && scopedTenantSlug
        ? verifyTenantIsolatedUserPassword(scopedTenantSlug, identifier, password)
        : { checkedIsolatedDb: false, found: false, matched: false };
    const sqliteCheck = pgAuthCheck
      ? { found: pgAuthCheck.found, matched: pgAuthCheck.matched, inactive: pgAuthCheck.inactive }
      : isolatedCheck.checkedIsolatedDb && isolatedCheck.found
        ? { found: true, matched: isolatedCheck.matched, inactive: isolatedCheck.inactive }
        : verifySqliteUserPassword(identifier, password);
    const isInactive = user?.is_active === false || sqliteCheck.inactive === true;
    const passwordOk = Boolean(
      user &&
        !isInactive &&
        (Boolean(pgAuthCheck?.matched) ||
          isolatedCheck.matched ||
          verifyPasswordScrypt(password, user.password_hash) ||
          sqliteCheck.matched)
    );
    if (!user || !passwordOk) {
      const tracker = recordFailedLoginAttempt(failBucketKey);
      if (tracker.thresholdExceeded) {
        appendAdminAuditLog({
          scope: 'SECURITY_DENY',
          action: 'SECURITY_REPEATED_LOGIN_FAIL',
          actorUserId: user?.id || 'anonymous',
          actorName: identifier,
          actorRole: user?.role || 'UNKNOWN',
          targetType: 'AUTH_LOGIN',
          targetId: identifier,
          summaryEn: `Repeated failed login attempts (${tracker.attempts}) detected for "${identifier}" from ${clientIp}.`,
          summaryAr: `تم رصد محاولات دخول فاشلة متكررة (${tracker.attempts}) للحساب "${identifier}" من ${clientIp}.`,
          clientIp,
          twoFactorVerified: false,
        });
        const superAdmins = store.users.filter((u) => u.role === 'SUPER_ADMIN');
        for (const admin of superAdmins) {
          dispatchPlatformNotification({
            recipientUserId: admin.id,
            recipientTenantSlug: 'platform',
            recipientRoleScope: 'SUPER_ADMIN',
            category: 'AUTH_SECURITY',
            priority: 'HIGH',
            titleEn: `Repeated Failed Login Alert (${tracker.attempts}x)`,
            titleAr: `تنبيه أمان: محاولات دخول فاشلة متكررة (${tracker.attempts})`,
            bodyEn: `Identifier "${identifier}" failed authentication ${tracker.attempts} times from ${clientIp}.`,
            bodyAr: `فشلت ${tracker.attempts} محاولات دخول للمعرّف "${identifier}" من العنوان ${clientIp}.`,
            deepLink: '/super-admin',
          });
        }
      }
      return NextResponse.json({ detail: 'Invalid email/phone or password.' }, { status: 401 });
    }
    clearFailedLoginAttempts(failBucketKey);

    if (
      scopedTenantSlug &&
      normalizeSlug(user.tenant_slug) !== normalizeSlug(scopedTenantSlug) &&
      user.active_role !== 'ADMIN' &&
      user.role !== 'SUPER_ADMIN'
    ) {
      return NextResponse.json(
        { detail: `This account is not linked to organization "${scopedTenantSlug}".` },
        { status: 403 }
      );
    }

    // Temporary 2FA suspension toggle (DISABLE_LOGIN_2FA defaults to suspended unless explicitly "false")
    const login2faDisabled = (process.env.DISABLE_LOGIN_2FA ?? 'true').trim().toLowerCase() !== 'false';
    const hasLiveWhatsApp =
      Boolean(
        process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() &&
          process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID?.trim()
      ) ||
      Boolean(
        process.env.TWILIO_ACCOUNT_SID?.trim() &&
          process.env.TWILIO_AUTH_TOKEN?.trim() &&
          process.env.TWILIO_WHATSAPP_FROM?.trim()
      );
    const allowSandbox2fa =
      (process.env.ALLOW_SANDBOX_LOGIN_2FA || '').trim().toLowerCase() === 'true';

    // Enforce opt-in WhatsApp 2FA only when not suspended and a live provider (or sandbox override) is configured
    if (
      !login2faDisabled &&
      user.two_factor_enabled &&
      (user.two_factor_method !== 'WHATSAPP_OTP' || hasLiveWhatsApp || allowSandbox2fa)
    ) {
      const issued = await issueWhatsAppOtpChallenge({
        phone: user.phone,
        identifier: user.email,
        purpose: 'LOGIN_2FA',
        userId: user.id,
        locale,
      });
      if (!issued.ok) {
        return NextResponse.json({ detail: issued.detail }, { status: issued.status });
      }
      return NextResponse.json({
        authenticated: false,
        requires_2fa: true,
        challenge: issued.result,
      });
    }

    persistUserLastLogin(user.id, user.email);
    const token = createSessionToken(user.id);
    const res = NextResponse.json({
      authenticated: true,
      access_token: token,
      user: sanitizeUser(user),
      redirect_path: resolveRedirectPathForRole(user.active_role),
    });
    return attachSessionCookie(res, token);
  }

  // Session Activity Refresh (extends active session from 30-min watchdog "Continue Session")
  if (route === 'auth/session/refresh') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Session expired or not authenticated.' }, { status: 401 });
    }
    const freshToken = createSessionToken(user.id);
    const res = NextResponse.json({
      refreshed: true,
      access_token: freshToken,
      refreshedAt: new Date().toISOString(),
      user: sanitizeUser(user),
    });
    return attachSessionCookie(res, freshToken);
  }

  // Logout & Session Revocation
  if (route === 'auth/logout') {
    const token = extractSessionToken(req);
    revokeSessionToken(token);
    const res = NextResponse.json({ logged_out: true });
    return clearSessionCookie(res);
  }

  // Dual-Role / HYBRID Active Role Switcher (without re-login)
  if (route === 'auth/switch-role') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const targetRole = String(body.active_role || '').toUpperCase() as ActivePortalRole;
    if (!user.available_roles.includes(targetRole)) {
      return NextResponse.json(
        { detail: `Role ${targetRole} is not enabled for this account.` },
        { status: 403 }
      );
    }
    user.active_role = targetRole;
    return NextResponse.json({
      user: sanitizeUser(user),
      redirect_path: resolveRedirectPathForRole(targetRole),
    });
  }

  // ==========================================================================
  // PHASE 3: Profile Update (with mandatory 2FA on password / payout edits)
  // ==========================================================================
  if (route === 'auth/profile/update') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }

    const newPassword = String(body.new_password || '');
    const requestedPayoutCurrency = body.payout_currency
      ? String(body.payout_currency).toUpperCase()
      : undefined;
    const isPayoutChange =
      Boolean(requestedPayoutCurrency) && requestedPayoutCurrency !== user.payout_currency;
    const isPasswordChange = newPassword.length > 0;

    if (isPasswordChange || isPayoutChange) {
      if (isPasswordChange && newPassword.length < 8) {
        return NextResponse.json(
          { detail: 'New password must be at least 8 characters long.' },
          { status: 400 }
        );
      }
      const actionToken = String(body.action_verification_token || '');
      const check = consumeVerifiedActionToken({
        verifiedToken: actionToken,
        expectedPurpose: 'SENSITIVE_ACTION',
        userId: user.id,
      });
      if (!check.ok) {
        return NextResponse.json(
          { detail: check.detail, requires_sensitive_2fa: true },
          { status: 403 }
        );
      }
    }

    const previousEmail = user.email;
    if (typeof body.full_name_ar === 'string' && body.full_name_ar.trim().length >= 2) {
      user.full_name_ar = body.full_name_ar.trim();
    }
    if (typeof body.full_name_en === 'string' && body.full_name_en.trim().length >= 2) {
      user.full_name_en = body.full_name_en.trim();
    }
    if (typeof body.email === 'string' && body.email.includes('@')) {
      user.email = body.email.trim().toLowerCase();
    }
    if (typeof body.phone === 'string' && body.phone.trim().length >= 7) {
      if (body.phone.trim() !== user.phone) {
        user.phone = body.phone.trim();
        user.whatsapp_verified = false;
      }
    }
    if (typeof body.bio_en === 'string') user.bio_en = body.bio_en.trim();
    if (typeof body.bio_ar === 'string') user.bio_ar = body.bio_ar.trim();
    if (typeof body.company_role_title === 'string') {
      user.company_role_title = body.company_role_title.trim();
    }
    if (body.locale === 'ar' || body.locale === 'en') {
      user.locale = body.locale;
    }
    if (typeof body.currency === 'string' && isValidCurrency(body.currency.toUpperCase())) {
      user.currency = body.currency.toUpperCase() as CurrencyCode;
    }
    if (requestedPayoutCurrency && isValidCurrency(requestedPayoutCurrency)) {
      user.payout_currency = requestedPayoutCurrency;
    }
    if (body.notification_preferences && typeof body.notification_preferences === 'object') {
      const prefs = body.notification_preferences as Record<string, unknown>;
      user.notification_preferences = {
        in_app: Boolean(prefs.in_app ?? user.notification_preferences.in_app),
        whatsapp: Boolean(prefs.whatsapp ?? user.notification_preferences.whatsapp),
        email: Boolean(prefs.email ?? user.notification_preferences.email),
      };
    }
    if (typeof body.onboarding_completed === 'boolean') {
      user.onboarding_completed = body.onboarding_completed;
    }
    let updatedPasswordHash: string | undefined;
    if (isPasswordChange) {
      updatedPasswordHash = hashPasswordScrypt(newPassword);
      user.password_hash = updatedPasswordHash;
    }

    try {
      persistUserProfileUpdate({
        id: user.id,
        previousEmail,
        email: user.email,
        phone: user.phone,
        fullNameEn: user.full_name_en,
        fullNameAr: user.full_name_ar,
        locale: user.locale,
        currency: user.currency,
        passwordHash: updatedPasswordHash,
      });
    } catch {
      return NextResponse.json({ detail: 'Failed to persist profile update to database.' }, { status: 500 });
    }

    return NextResponse.json(sanitizeUser(user));
  }

  // ==========================================================================
  // PHASE 3: Automated WhatsApp 2FA / OTP Engine
  // ==========================================================================
  if (route === 'auth/2fa/send') {
    const purposeRaw = String(body.purpose || 'SENSITIVE_ACTION').toUpperCase() as OtpPurpose;
    const validPurposes: OtpPurpose[] = [
      'LOGIN_2FA',
      'PASSWORDLESS_LOGIN',
      'PASSWORD_RESET',
      'SENSITIVE_ACTION',
      'PHONE_VERIFY',
    ];
    const purpose: OtpPurpose = validPurposes.includes(purposeRaw)
      ? purposeRaw
      : 'SENSITIVE_ACTION';
    const locale: LocaleCode = body.locale === 'en' ? 'en' : 'ar';

    let targetUser = getAuthenticatedUser(req);
    const identifier = String(body.identifier || body.phone || '').trim();
    if (!targetUser && identifier) {
      targetUser = findUserByIdentifier(identifier) || null;
    }

    if (!targetUser) {
      return NextResponse.json(
        { detail: 'No matching account found for that WhatsApp number or email.' },
        { status: 404 }
      );
    }

    const issued = await issueWhatsAppOtpChallenge({
      phone: targetUser.phone,
      identifier: targetUser.email,
      purpose,
      userId: targetUser.id,
      locale,
    });
    if (!issued.ok) {
      return NextResponse.json(
        { detail: issued.detail, retry_after_seconds: issued.retryAfterSeconds },
        { status: issued.status }
      );
    }
    return NextResponse.json(issued.result);
  }

  if (route === 'auth/2fa/verify') {
    const challengeId = String(body.challenge_id || '').trim();
    const otpCode = String(body.otp_code || '').trim();
    const expectedPurpose = body.purpose
      ? (String(body.purpose).toUpperCase() as OtpPurpose)
      : undefined;

    if (!challengeId || !/^\d{6}$/.test(otpCode)) {
      return NextResponse.json(
        { detail: 'Please enter a valid 6-digit WhatsApp verification code.' },
        { status: 400 }
      );
    }

    const verified = verifyWhatsAppOtpChallenge({
      challengeId,
      otpCode,
      expectedPurpose,
    });
    if (!verified.ok) {
      return NextResponse.json(
        { detail: verified.detail, attempts_remaining: verified.attemptsRemaining },
        { status: verified.status }
      );
    }

    const { challenge, verifiedToken } = verified;
    const user =
      (challenge.userId && store.users.find((u) => u.id === challenge.userId)) ||
      findUserByIdentifier(challenge.identifier);

    // Complete login for LOGIN_2FA or PASSWORDLESS_LOGIN
    if (
      (challenge.purpose === 'LOGIN_2FA' || challenge.purpose === 'PASSWORDLESS_LOGIN') &&
      user
    ) {
      user.whatsapp_verified = true;
      const sessionToken = createSessionToken(user.id);
      const res = NextResponse.json({
        verified: true,
        authenticated: true,
        access_token: sessionToken,
        user: sanitizeUser(user),
        redirect_path: resolveRedirectPathForRole(user.active_role),
      });
      return attachSessionCookie(res, sessionToken);
    }

    if (challenge.purpose === 'PHONE_VERIFY' && user) {
      user.whatsapp_verified = true;
      return NextResponse.json({
        verified: true,
        whatsapp_verified: true,
        user: sanitizeUser(user),
        action_verification_token: verifiedToken,
      });
    }

    return NextResponse.json({
      verified: true,
      purpose: challenge.purpose,
      action_verification_token: verifiedToken,
    });
  }

  if (route === 'auth/2fa/toggle') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const enabled = Boolean(body.enabled);
    if (!enabled) {
      // Disabling login 2FA is a sensitive security action requiring WhatsApp verification
      const check = consumeVerifiedActionToken({
        verifiedToken: String(body.action_verification_token || ''),
        expectedPurpose: 'SENSITIVE_ACTION',
        userId: user.id,
      });
      if (!check.ok) {
        return NextResponse.json(
          { detail: check.detail, requires_sensitive_2fa: true },
          { status: 403 }
        );
      }
    }
    user.two_factor_enabled = enabled;
    user.two_factor_method = enabled ? 'WHATSAPP_OTP' : 'NONE';
    return NextResponse.json({
      two_factor_enabled: user.two_factor_enabled,
      two_factor_method: user.two_factor_method,
      user: sanitizeUser(user),
    });
  }

  // ==========================================================================
  // PHASE 3: 3-Step Self-Service Password Reset
  // ==========================================================================
  if (route === 'auth/password/forgot' || route === 'auth/password-reset/request') {
    const identifier = String(body.identifier || '').trim();
    const locale: LocaleCode = body.locale === 'en' ? 'en' : 'ar';
    const user = findUserByIdentifier(identifier);
    if (!user) {
      return NextResponse.json(
        { detail: 'No registered account matches that WhatsApp phone or email.' },
        { status: 404 }
      );
    }
    const issued = await issueWhatsAppOtpChallenge({
      phone: user.phone,
      identifier: user.email,
      purpose: 'PASSWORD_RESET',
      userId: user.id,
      locale,
    });
    if (!issued.ok) {
      return NextResponse.json(
        { detail: issued.detail, retry_after_seconds: issued.retryAfterSeconds },
        { status: issued.status }
      );
    }
    return NextResponse.json({
      sent: true,
      ...issued.result,
    });
  }

  if (route === 'auth/password/verify-reset') {
    const challengeId = String(body.challenge_id || '').trim();
    const otpCode = String(body.otp_code || '').trim();
    if (!challengeId || !/^\d{6}$/.test(otpCode)) {
      return NextResponse.json(
        { detail: 'Enter the 6-digit verification code sent to your WhatsApp.' },
        { status: 400 }
      );
    }
    const verified = verifyWhatsAppOtpChallenge({
      challengeId,
      otpCode,
      expectedPurpose: 'PASSWORD_RESET',
    });
    if (!verified.ok) {
      return NextResponse.json(
        { detail: verified.detail, attempts_remaining: verified.attemptsRemaining },
        { status: verified.status }
      );
    }
    return NextResponse.json({
      verified: true,
      reset_token: verified.verifiedToken,
      identifier: verified.challenge.identifier,
    });
  }

  if (route === 'auth/password/reset' || route === 'auth/password-reset/confirm') {
    const resetToken = String(body.reset_token || '').trim();
    const newPassword = String(body.new_password || '');
    const confirmPassword = String(body.confirm_password || newPassword);

    if (newPassword.length < 8) {
      return NextResponse.json(
        { detail: 'New password must be at least 8 characters long.' },
        { status: 400 }
      );
    }
    if (newPassword !== confirmPassword) {
      return NextResponse.json({ detail: 'Passwords do not match.' }, { status: 400 });
    }

    const consumed = consumeVerifiedActionToken({
      verifiedToken: resetToken,
      expectedPurpose: 'PASSWORD_RESET',
    });
    if (!consumed.ok) {
      return NextResponse.json({ detail: consumed.detail }, { status: 400 });
    }

    const user =
      (consumed.record.userId && store.users.find((u) => u.id === consumed.record.userId)) ||
      findUserByIdentifier(consumed.record.identifier);
    if (!user) {
      return NextResponse.json({ detail: 'Account not found.' }, { status: 404 });
    }

    const resetHash = hashPasswordScrypt(newPassword);
    user.password_hash = resetHash;
    try {
      persistUserPasswordReset({
        id: user.id,
        email: user.email,
        passwordHash: resetHash,
      });
    } catch {
      return NextResponse.json({ detail: 'Failed to persist password reset to database.' }, { status: 500 });
    }
    const sessionsRevoked = revokeAllUserSessions(user.id);
    dispatchPlatformNotification({
      recipientUserId: user.id,
      recipientTenantSlug: user.tenant_slug,
      recipientRoleScope: 'ALL',
      category: 'AUTH_SECURITY',
      priority: 'HIGH',
      titleEn: 'Password Reset Completed',
      titleAr: 'تمت إعادة تعيين كلمة المرور بنجاح',
      bodyEn: `Your password was updated and ${sessionsRevoked} active session(s) were revoked for security.`,
      bodyAr: `تم تحديث كلمة مرورك وإلغاء ${sessionsRevoked} جلسة نشطة لحماية حسابك.`,
      deepLink: '/account',
      channels: ['IN_APP', 'EMAIL'],
      emailTo: user.email,
      emailTemplate: 'PASSWORD_RESET',
    });
    const res = NextResponse.json({
      reset: true,
      sessions_revoked: sessionsRevoked,
      message: 'Password updated and all prior sessions invalidated.',
    });
    return clearSessionCookie(res);
  }

  // ==========================================================================
  // Existing Phase 1–2 Marketplace, FX, Accounting, Fleet & Shipments Routes
  // ==========================================================================
  if (route === 'marketplace/estimate') {
    const originCode = String(body.origin_hub_code || 'YE-ADE').toUpperCase();
    const destCode = String(body.destination_hub_code || 'YE-SAH').toUpperCase();
    const waypointCode = body.waypoint_hub_code
      ? String(body.waypoint_hub_code).trim().toUpperCase()
      : undefined;
    const equipment = String(body.truck_type || 'FLATBED_12M').toUpperCase();
    const weightTons = Math.max(1, Math.min(60, Number(body.weight_tons || 24)));
    const urgencyRaw = String(body.urgency || 'STANDARD').toUpperCase() as UrgencyLevel;
    const urgency: UrgencyLevel =
      urgencyRaw === 'URGENT' || urgencyRaw === 'CRITICAL' ? urgencyRaw : 'STANDARD';

    const authUser = getAuthenticatedUser(req);
    const feeSchedule = resolveTenantFeeSchedule(authUser?.tenant_slug || null);

    const estimate = estimateCorridorFreight({
      originHubCode: originCode,
      destinationHubCode: destCode,
      waypointHubCode: waypointCode,
      equipmentType: equipment,
      weightTons,
      urgency,
      fxRates: store.fxRates,
      platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
      quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
    });

    const tierAwareFees = calculateTierAwareOperationFees({
      grossAmountCents: estimate.estimatedTotalCents,
      schedule: feeSchedule,
      quickpayElected: Boolean(body.quickpay_elected ?? true),
    });

    const conversions: Record<CurrencyCode, ReturnType<typeof convertFromUsdCents>> = {
      USD: convertFromUsdCents(estimate.estimatedTotalCents, 'USD', store.fxRates),
      SAR: convertFromUsdCents(estimate.estimatedTotalCents, 'SAR', store.fxRates),
      YER_ADEN: convertFromUsdCents(estimate.estimatedTotalCents, 'YER_ADEN', store.fxRates),
      YER_SANAA: convertFromUsdCents(estimate.estimatedTotalCents, 'YER_SANAA', store.fxRates),
    };

    // Return-Load / Backhaul Matcher: surface matching outbound shipments & nearby available trucks at destination
    const destHub = estimate.destinationHub;
    const matchingLoads = store.shipments
      .map((sh) => {
        const shOrigin = findHubByCode(sh.originHubCode);
        const distanceFromDestKm = shOrigin
          ? Math.round(haversineKm(destHub.latitude, destHub.longitude, shOrigin.latitude, shOrigin.longitude))
          : 550;
        const isExactOrigin = sh.originHubCode === destHub.hub_code;
        const returnsTowardOrigin = sh.destinationHubCode === estimate.originHub.hub_code;
        const score = (isExactOrigin ? 0 : distanceFromDestKm) - (returnsTowardOrigin ? 250 : 0);
        return { sh, distanceFromDestKm, score };
      })
      .sort((a, b) => a.score - b.score)
      .slice(0, 3)
      .map(({ sh, distanceFromDestKm }) => ({
        id: sh.id,
        slug: sh.slug,
        ref: sh.ref,
        titleEn: sh.titleEn,
        titleAr: sh.titleAr,
        route: sh.route,
        routeAr: sh.routeAr,
        rateCents: sh.rate,
        equipmentType: String(sh.requiredTruckType || 'FLATBED_12M'),
        distanceFromDestKm,
      }));

    const nearbyAvailableTrucks = store.trucks
      .filter((tr) => tr.status === 'AVAILABLE_NOW' || tr.status === 'AVAILABLE_SOON')
      .map((tr) => ({
        tr,
        distanceFromDestKm: Math.round(
          haversineKm(destHub.latitude, destHub.longitude, tr.latitude, tr.longitude)
        ),
      }))
      .sort((a, b) => a.distanceFromDestKm - b.distanceFromDestKm)
      .slice(0, 3)
      .map(({ tr, distanceFromDestKm }) => ({
        id: tr.id,
        slug: tr.slug,
        plate: tr.plate,
        model: tr.model,
        type: String(tr.type),
        rateCents: tr.rate,
        cityEn: tr.city_en || 'Yemen',
        cityAr: tr.city_ar || 'اليمن',
        distanceFromDestKm,
      }));

    const backhaulMatches: BackhaulMatchSummary = {
      destinationHubCode: destHub.hub_code,
      matchingLoads,
      nearbyAvailableTrucks,
    };

    return NextResponse.json({
      ...estimate,
      roadDistanceKm: estimate.distanceKm,
      equipment,
      conversions,
      feeSchedule,
      tierAwareFees,
      backhaulMatches,
    });
  }

  if (route === 'marketplace/negotiations') {
    const kind = (String(body.kind || 'LOAD_BID').toUpperCase() === 'TRUCK_RENTAL'
      ? 'TRUCK_RENTAL'
      : 'LOAD_BID') as NegotiationKind;
    const targetId = String(body.target_id || '').trim();
    const offeredRateUsd = Number(body.offered_rate_usd || 0);
    const daysOrTrips = Math.max(1, Math.min(60, Math.round(Number(body.days_or_trips || 1))));
    const proposerName = String(body.proposer_name || '').trim();
    const proposerPhone = String(body.proposer_phone || '').trim();
    const notes = String(body.notes || '').trim();

    if (!targetId || !(offeredRateUsd > 0) || proposerName.length < 2 || proposerPhone.length < 6) {
      return NextResponse.json(
        { detail: 'Please enter your name, phone number, and a valid positive USD rate.' },
        { status: 400 }
      );
    }

    let targetSlug = '';
    let targetLabelEn = '';
    let targetLabelAr = '';

    if (kind === 'TRUCK_RENTAL') {
      const truck = store.trucks.find((tr) => tr.id === targetId || tr.slug === targetId);
      if (!truck) {
        return NextResponse.json({ detail: 'Truck listing not found.' }, { status: 404 });
      }
      targetSlug = truck.slug;
      targetLabelEn = `${truck.plate} — ${truck.model}`;
      targetLabelAr = `${truck.plate} — ${truck.model}`;
    } else {
      const shipment = store.shipments.find((sh) => sh.id === targetId || sh.slug === targetId);
      if (!shipment) {
        return NextResponse.json({ detail: 'Shipment listing not found.' }, { status: 404 });
      }
      shipment.bids += 1;
      if (shipment.status === 'PUBLISHED') shipment.status = 'BIDDING';
      targetSlug = shipment.slug;
      targetLabelEn = `${shipment.ref} — ${shipment.titleEn}`;
      targetLabelAr = `${shipment.ref} — ${shipment.titleAr}`;
    }

    const created: MarketplaceNegotiation = {
      id: `neg-${crypto.randomUUID().slice(0, 8)}`,
      referenceCode: `NEG-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      kind,
      targetId,
      targetSlug,
      targetLabelEn,
      targetLabelAr,
      offeredRateCents: Math.round(offeredRateUsd * 100),
      daysOrTrips,
      proposerName,
      proposerPhone,
      notes,
      status: 'OPEN',
      createdAt: new Date().toISOString(),
    };

    store.negotiations.unshift(created);
    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: kind === 'TRUCK_RENTAL' ? 'DIRECT_RENTAL' : 'MARKETPLACE_BID',
      priority: 'HIGH',
      titleEn: `${kind === 'TRUCK_RENTAL' ? 'New Truck Rental Offer' : 'New Load Bid'} — ${created.referenceCode}`,
      titleAr: `${kind === 'TRUCK_RENTAL' ? 'عرض تأجير شاحنة جديد' : 'عرض سعر نقل جديد'} — ${created.referenceCode}`,
      bodyEn: `${proposerName} submitted $${offeredRateUsd.toFixed(2)} for ${targetLabelEn}.`,
      bodyAr: `قدّم ${proposerName} عرضاً بقيمة $${offeredRateUsd.toFixed(2)} على ${targetLabelAr}.`,
      deepLink: `/${targetSlug}`,
      operationId: targetId,
      channels: ['IN_APP', 'WHATSAPP'],
      whatsappPhone: proposerPhone,
    });
    return NextResponse.json(created, { status: 201 });
  }

  if (route === 'partners/inquiries') {
    const companyName = String(body.company_name || '').trim();
    const contactName = String(body.contact_name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const partnerType = String(
      body.partner_type || 'WHITE_LABEL'
    ).toUpperCase() as EnterprisePartnerLead['partnerType'];
    const monthlyLoadsVolume = String(body.monthly_loads_volume || '50-200').trim();
    const notes = String(body.notes || '').trim();

    if (companyName.length < 2 || contactName.length < 2 || !email.includes('@') || phone.length < 6) {
      return NextResponse.json(
        { detail: 'Please provide valid company name, contact name, email, and phone.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    let leadId = `lead-${crypto.randomUUID().slice(0, 8)}`;
    let referenceCode = `ENT-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;

    // Best-effort sync to FastAPI SQLite/PostgreSQL backend
    try {
      const apiInternal = (process.env.TRUCKER_API_INTERNAL_URL || 'http://127.0.0.1:18040').replace(/\/$/, '');
      const upstream = await fetch(`${apiInternal}/api/v2/partners/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: companyName,
          contact_name: contactName,
          email,
          phone,
          partner_type: partnerType,
          monthly_loads_volume: monthlyLoadsVolume,
          notes,
        }),
        signal: AbortSignal.timeout(1500),
      });
      if (upstream.ok) {
        const upJson = (await upstream.json()) as Partial<EnterprisePartnerLead>;
        if (upJson.id) leadId = String(upJson.id);
        if (upJson.referenceCode) referenceCode = String(upJson.referenceCode);
      }
    } catch {
      // BFF local disk persistence still guarantees durability if FastAPI is restarting
    }

    const lead: EnterprisePartnerLead = {
      id: leadId,
      referenceCode,
      companyName,
      contactName,
      email,
      phone,
      partnerType,
      monthlyLoadsVolume,
      notes,
      status: 'NEW',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    try {
      const persistedLead = persistPartnerInquiryUpsert({
        id: lead.id,
        referenceCode: lead.referenceCode,
        companyName: lead.companyName,
        contactName: lead.contactName,
        email: lead.email,
        phone: lead.phone,
        partnerType: lead.partnerType,
        monthlyLoadsVolume: lead.monthlyLoadsVolume,
        notes: lead.notes,
        status: lead.status,
      });
      if (persistedLead?.id) {
        lead.id = persistedLead.id;
      }
    } catch {
      // Fallback still persists to enterprise_state.json
    }
    store.partnerLeads.unshift(lead);
    persistPartnerLead(lead);
    return NextResponse.json(lead, { status: 201 });
  }

  if (route === 'fx/rates') {
    const code = String(body.currency_code || '') as CurrencyCode;
    const rate = Number(body.rate_per_usd);
    if (!(code in CURRENCY_SPECS) || !Number.isFinite(rate) || rate <= 0) {
      return NextResponse.json({ detail: 'Invalid currency_code or rate_per_usd.' }, { status: 400 });
    }
    store.fxRates[code] = code === 'USD' ? 1 : rate;
    store.fxUpdatedAt = new Date().toISOString();
    const spec = CURRENCY_SPECS[code];
    return NextResponse.json({
      currency_code: code,
      rate_per_usd: store.fxRates[code],
      symbol_en: spec.symbolEn,
      symbol_ar: spec.symbolAr,
      name_en: spec.nameEn,
      name_ar: spec.nameAr,
      minor_unit_decimals: spec.minorUnitDecimals,
      source: String(body.source || 'TREASURY_DESK'),
      effective_at: store.fxUpdatedAt,
    });
  }

  if (route === 'fx/convert') {
    const usdCents = Number(body.usd_cents);
    const targetCurrency = String(body.target_currency || 'USD') as CurrencyCode;
    if (!Number.isSafeInteger(usdCents) || !(targetCurrency in CURRENCY_SPECS)) {
      return NextResponse.json(
        { detail: 'usd_cents must be a safe integer and target_currency valid.' },
        { status: 400 }
      );
    }
    return NextResponse.json(convertFromUsdCents(usdCents, targetCurrency, store.fxRates));
  }

  if (route === 'accounting/escrow/preview-split') {
    try {
      const authUser = getAuthenticatedUser(req);
      const feeSchedule = resolveTenantFeeSchedule(authUser?.tenant_slug || null);
      const grossAmountCents = Number(body.gross_amount_cents);
      const quickpayElected = Boolean(body.quickpay_elected);
      const split = calculateEscrowSplit({
        grossAmountCents,
        platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
        fuelAdvanceCents:
          body.fuel_advance_cents !== undefined ? Number(body.fuel_advance_cents) : 0,
        quickpayElected,
        quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
      });
      const tierAwareFees = calculateTierAwareOperationFees({
        grossAmountCents,
        schedule: feeSchedule,
        quickpayElected,
      });
      const journal = buildEscrowSettlementJournal(split);
      return NextResponse.json({ split, journal, feeSchedule, tierAwareFees });
    } catch (err) {
      return NextResponse.json(
        { detail: err instanceof Error ? err.message : 'Invalid escrow split parameters.' },
        { status: 422 }
      );
    }
  }

  if (route === 'fleet/register-driver-and-truck') {
    syncMockStoreFromSqlite(store);
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'CARRIER');
    const plate = String(body.plate_number || '').trim().toUpperCase();
    if (!plate) {
      return NextResponse.json({ detail: 'Plate number is required.' }, { status: 400 });
    }
    if (store.trucks.some((tr) => tr.plate === plate)) {
      return NextResponse.json({ detail: 'Truck plate number already registered.' }, { status: 400 });
    }
    const driverNameAr = String(body.driver_name_ar || body.driver_name_en || 'Driver').trim();
    const driverNameEn = String(body.driver_name_en || driverNameAr).trim();
    const phone = String(body.phone_e164 || '').trim();
    const dailyUsd = Number(body.daily_rental_rate_usd || 450);
    const perKmUsd = Number(body.per_km_rate_usd || 2.2);
    const homeHubCode = String(body.home_hub_code || 'YE-SAH').toUpperCase();
    const homeHub = REGIONAL_HUBS.find((h) => h.hub_code === homeHubCode) || REGIONAL_HUBS[0];
    const truckType = String(body.truck_type || 'FLATBED_12M');
    const gccApproved = Boolean(body.gcc_cross_border_approved ?? true);
    const hasReefer = truckType.startsWith('REEFER');
    const licenseNo = String(body.license_number || 'VERIFIED-YE').trim().toUpperCase();

    let persistedIds: { truckId: string; driverUserId: string; driverProfileId: string; carrierTenantId: string } | null = null;
    try {
      persistedIds = persistDriverAndTruck({
        carrierSlug: actor.tenantSlug,
        driverNameAr,
        driverNameEn,
        phone,
        licenseNumber: licenseNo,
        nationalIdOrPassport: String(body.national_id_or_passport || '').trim() || undefined,
        plateNumber: plate,
        plateCountryIso2: String(body.plate_country_iso2 || homeHub.country_iso2 || 'YE'),
        truckType,
        makeModel: String(body.make_model || 'Heavy Commercial Truck').trim(),
        payloadCapacityKg: Number(body.payload_capacity_kg || 30000),
        dailyRentalRateCents: Math.round(dailyUsd * 100),
        perKmRateCents: Math.round(perKmUsd * 100),
        gccCrossBorderApproved: gccApproved,
        latitude: homeHub.latitude,
        longitude: homeHub.longitude,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'DUPLICATE_PLATE' || /UNIQUE/i.test(msg)) {
        return NextResponse.json({ detail: 'Truck plate number already registered.' }, { status: 400 });
      }
      return NextResponse.json({ detail: 'Failed to persist driver and truck to database.' }, { status: 500 });
    }

    const created = {
      id: persistedIds?.truckId || newSqliteUuid(),
      slug: normalizeSlug(plate),
      plate,
      model: String(body.make_model || 'Heavy Commercial Truck').trim(),
      type: truckType,
      driver: `${driverNameAr} (${phone})`,
      license: licenseNo,
      rate: Math.round(dailyUsd * 100),
      perKmRateCents: Math.round(perKmUsd * 100),
      payloadKg: Number(body.payload_capacity_kg || 30000),
      status: 'AVAILABLE_NOW' as TruckAvailabilityStatus,
      city_en: homeHub.name_en,
      city_ar: homeHub.name_ar,
      corridorLabelEn: `${homeHub.name_en} ↔ Regional Corridors`,
      corridorLabelAr: `${homeHub.name_ar} ↔ الممرات الإقليمية`,
      carrier_slug: actor.tenantSlug,
      carrier_name_en: actor.tenantNameEn,
      carrier_name_ar: actor.tenantNameAr,
      gcc_cross_border_approved: gccApproved,
      has_reefer_unit: hasReefer,
      trailerSpec: String(body.trailer_spec || '12m Tri-Axle Reinforced Trailer').trim(),
      complianceItems: buildDefaultComplianceItems({ gccApproved, hasReefer }),
      lastPingAt: new Date().toISOString(),
      imageUrl: hasReefer ? '/images/media_reefer_cold_chain.jpg' : '/images/hero_yemen_gcc_corridor.jpg',
      latitude: homeHub.latitude,
      longitude: homeHub.longitude,
    };
    store.trucks.unshift(created);
    syncMockStoreFromSqlite(store);
    return NextResponse.json(created, { status: 201 });
  }

  // PHASE 4: Update Truck Live Availability, Corridor GPS, Trailer Spec & Compliance Checklist
  if (path[0] === 'fleet' && path[1] === 'units' && path[2] && path[3] === 'update') {
    const truck = store.trucks.find((tr) => tr.id === path[2] || tr.slug === path[2]);
    if (!truck) {
      return NextResponse.json({ detail: 'Truck unit not found.' }, { status: 404 });
    }
    const allowedStatuses: TruckAvailabilityStatus[] = [
      'AVAILABLE_NOW',
      'AVAILABLE_SOON',
      'EN_ROUTE_LOADED',
      'NOT_AVAILABLE',
      'MAINTENANCE',
    ];
    if (typeof body.status === 'string' && allowedStatuses.includes(body.status as TruckAvailabilityStatus)) {
      truck.status = body.status as TruckAvailabilityStatus;
    }
    if (typeof body.hub_code === 'string' && body.hub_code.trim()) {
      const hub = REGIONAL_HUBS.find((h) => h.hub_code === String(body.hub_code).toUpperCase());
      if (hub) {
        truck.city_en = hub.name_en;
        truck.city_ar = hub.name_ar;
        truck.latitude = hub.latitude;
        truck.longitude = hub.longitude;
      }
    }
    if (typeof body.latitude === 'number' && typeof body.longitude === 'number') {
      truck.latitude = body.latitude;
      truck.longitude = body.longitude;
    }
    if (typeof body.corridor_label_en === 'string' && body.corridor_label_en.trim()) {
      truck.corridorLabelEn = body.corridor_label_en.trim();
    }
    if (typeof body.corridor_label_ar === 'string' && body.corridor_label_ar.trim()) {
      truck.corridorLabelAr = body.corridor_label_ar.trim();
    }
    if (typeof body.trailer_spec === 'string' && body.trailer_spec.trim()) {
      truck.trailerSpec = body.trailer_spec.trim();
    }
    if (Array.isArray(body.compliance_items)) {
      truck.complianceItems = body.compliance_items as TruckComplianceItem[];
    }
    truck.lastPingAt = new Date().toISOString();
    try {
      persistFleetTruckUpsert({
        id: truck.id,
        carrierSlug: truck.carrier_slug || 'al-saeed-overland',
        plate: truck.plate,
        model: truck.model,
        type: truck.type,
        payloadKg: truck.payloadKg,
        dailyRentalRateCents: truck.rate,
        perKmRateCents: truck.perKmRateCents,
        status: truck.status,
        isPublicListed: truck.publicMarketplaceVisible,
        gccCrossBorderApproved: truck.gcc_cross_border_approved,
        latitude: truck.latitude,
        longitude: truck.longitude,
      });
    } catch {
      // Non-fatal if truck is not persisted yet
    }
    return NextResponse.json(truck);
  }

  // PHASE 4: Direct Truck Rental Request (Shipper -> Carrier)
  if (route === 'fleet/rentals') {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const truckId = String(body.truck_id || '').trim();
    const truck = store.trucks.find((tr) => tr.id === truckId || tr.slug === truckId);
    if (!truck) {
      return NextResponse.json({ detail: 'Selected truck not found.' }, { status: 404 });
    }
    const days = Math.max(1, Math.min(60, Math.round(Number(body.days || 2))));
    const dailyRateCents =
      typeof body.daily_rate_cents === 'number' && Number.isSafeInteger(body.daily_rate_cents) && body.daily_rate_cents > 0
        ? body.daily_rate_cents
        : truck.rate;
    const totalRateCents = dailyRateCents * days;
    const originHubCode = String(body.origin_hub_code || 'YE-ADE').toUpperCase();
    const destinationHubCode = String(body.destination_hub_code || 'YE-SAH').toUpperCase();
    const nowIso = new Date().toISOString();

    const rental: DirectTruckRentalRecord = {
      id: `rnt-${crypto.randomUUID().slice(0, 8)}`,
      referenceCode: `RNT-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      truckId: truck.id,
      truckPlate: truck.plate,
      truckModel: truck.model,
      carrierSlug: truck.carrier_slug || 'al-saeed-overland',
      carrierNameEn: truck.carrier_name_en || 'Verified Carrier',
      carrierNameAr: truck.carrier_name_ar || 'ناقل موثق',
      shipperSlug: actor.tenantSlug,
      shipperNameEn: actor.tenantNameEn,
      shipperNameAr: actor.tenantNameAr,
      originHubCode,
      destinationHubCode,
      days,
      dailyRateCents,
      totalRateCents,
      status: 'PENDING_CARRIER',
      notes: String(body.notes || '').trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.rentals.unshift(rental);
    dispatchPlatformNotification({
      recipientTenantSlug: rental.carrierSlug,
      recipientRoleScope: 'CARRIER',
      category: 'DIRECT_RENTAL',
      priority: 'HIGH',
      titleEn: `Direct Truck Rental Request — ${rental.referenceCode}`,
      titleAr: `طلب تأجير شاحنة مباشر — ${rental.referenceCode}`,
      bodyEn: `${rental.shipperNameEn} requested ${rental.truckPlate} for ${rental.days} day(s) (${originHubCode} → ${destinationHubCode}).`,
      bodyAr: `طلب ${rental.shipperNameAr} تأجير الشاحنة ${rental.truckPlate} لمدة ${rental.days} أيام (${originHubCode} ← ${destinationHubCode}).`,
      deepLink: '/truck-portal',
      operationId: rental.id,
      channels: ['IN_APP', 'WHATSAPP'],
      whatsappPhone: '+967771234567',
    });
    return NextResponse.json(rental, { status: 201 });
  }

  // PHASE 4: Carrier Responds to Direct Truck Rental (ACCEPT / COUNTER / DECLINE)
  if (path[0] === 'fleet' && path[1] === 'rentals' && path[2] && path[3] === 'respond') {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'CARRIER');
    const rental = store.rentals.find((r) => r.id === path[2]);
    if (!rental) {
      return NextResponse.json({ detail: 'Truck rental request not found.' }, { status: 404 });
    }
    const action = String(body.action || body.decision || 'ACCEPT').toUpperCase();
    rental.updatedAt = new Date().toISOString();

    if (action === 'DECLINE') {
      rental.status = 'DECLINED';
      return NextResponse.json({ rental });
    }

    if (action === 'COUNTER') {
      const counterDaily = Number(body.counter_daily_rate_cents || 0);
      if (!Number.isSafeInteger(counterDaily) || counterDaily <= 0) {
        return NextResponse.json({ detail: 'Valid integer counter_daily_rate_cents required.' }, { status: 400 });
      }
      rental.dailyRateCents = counterDaily;
      rental.totalRateCents = counterDaily * rental.days;
      rental.status = 'COUNTERED';
      return NextResponse.json({ rental });
    }

    // ACCEPT -> provision linked ASSIGNED shipment with live tracking token
    rental.status = 'ACTIVE_TRIP';
    const truck = store.trucks.find((tr) => tr.id === rental.truckId);
    const originHub = REGIONAL_HUBS.find((h) => h.hub_code === rental.originHubCode) || REGIONAL_HUBS[1];
    const destHub = REGIONAL_HUBS.find((h) => h.hub_code === rental.destinationHubCode) || REGIONAL_HUBS[0];
    const distKm = Math.max(85, Math.round(haversineKm(originHub.latitude, originHub.longitude, destHub.latitude, destHub.longitude) * 1.26));
    const ref = `TRK-RNT-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;

    const linkedShipment = {
      id: `shp-${crypto.randomUUID().slice(0, 8)}`,
      slug: normalizeSlug(ref),
      ref,
      trackingToken: ref,
      bookingMode: 'DIRECT_RENTAL' as BookingMode,
      titleEn: `Direct Truck Rental: ${rental.truckPlate} (${rental.days}d Charter)`,
      titleAr: `تأجير شاحنة مباشر: ${rental.truckPlate} (عقد ${rental.days} أيام)`,
      route: `${originHub.name_en} -> ${destHub.name_en}`,
      routeAr: `${originHub.name_ar} ← ${destHub.name_ar}`,
      originHubCode: originHub.hub_code,
      destinationHubCode: destHub.hub_code,
      cargoWeightKg: truck?.payloadKg || 28000,
      requiredTruckType: truck?.type || 'FLATBED_12M',
      commodityCategory: 'DEDICATED_CHARTER',
      urgency: 'STANDARD' as UrgencyLevel,
      distanceKm: distKm,
      pickupWindowEn: 'Confirmed Charter — Ready for Dispatch',
      pickupWindowAr: 'عقد مؤكد — جاهز للانطلاق',
      bids: 1,
      status: 'ASSIGNED',
      rate: rental.totalRateCents,
      escrowStatus: 'PENDING_FUNDING' as const,
      shipperSlug: rental.shipperSlug,
      shipperNameEn: rental.shipperNameEn,
      shipperNameAr: rental.shipperNameAr,
      assignedTruckId: rental.truckId,
      assignedTruckPlate: rental.truckPlate,
      assignedCarrierSlug: rental.carrierSlug,
      assignedCarrierNameEn: rental.carrierNameEn,
      assignedCarrierNameAr: rental.carrierNameAr,
      driverName: truck?.driver,
      fuelAdvanceCents: 0,
      quickpayElected: false,
      telemetryHealth: 'ON_TIME' as TelemetryHealthStatus,
      imageUrl: truck?.imageUrl || '/images/hero_yemen_gcc_corridor.jpg',
    };
    store.shipments.unshift(linkedShipment);
    rental.linkedShipmentId = linkedShipment.id;

    if (truck) {
      truck.status = 'EN_ROUTE_LOADED';
      truck.assignedShipmentRef = linkedShipment.ref;
    }

    recordAuditEvent({
      shipmentId: linkedShipment.id,
      eventType: 'DIRECT_RENTAL',
      toStatus: 'ASSIGNED',
      actorName: actor.name,
      actorRole: actor.role,
      titleEn: `Carrier accepted ${rental.days}-day direct rental (${rental.referenceCode})`,
      titleAr: `قبل الناقل عقد التأجير المباشر لمدة ${rental.days} أيام (${rental.referenceCode})`,
      notes: rental.notes,
    });

    dispatchPlatformNotification({
      recipientTenantSlug: rental.shipperSlug,
      recipientRoleScope: 'ALL',
      category: 'DIRECT_RENTAL',
      priority: 'HIGH',
      titleEn: `Truck Rental Confirmed — ${linkedShipment.ref}`,
      titleAr: `تم تأكيد تأجير الشاحنة — ${linkedShipment.ref}`,
      bodyEn: `${rental.carrierNameEn} accepted ${rental.truckPlate} for ${rental.days} day(s). Live tracking & chat are active.`,
      bodyAr: `وافق ${rental.carrierNameAr} على تأجير ${rental.truckPlate} لمدة ${rental.days} أيام. التتبع والمحادثة مفعلان.`,
      deepLink: `/shipments/${linkedShipment.id}`,
      operationId: linkedShipment.id,
      channels: ['IN_APP', 'EMAIL'],
      emailTo: 'dispatch@redsea-trade.ye',
      emailTemplate: 'BID_AWARD_RENTAL',
    });

    return NextResponse.json({
      rental,
      shipment: linkedShipment,
      linked_shipment: linkedShipment,
      operation: buildShipmentOperationDetail(linkedShipment.id, { publicMask: false }),
    });
  }

  // PHASE 4: Publish Shipment with Hub Geofences, SKU/UoM, Booking Mode & Integer Cents
  if (route === 'shipments/publish') {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const titleAr = String(body.title_ar || '').trim();
    const titleEn = String(body.title_en || '').trim() || titleAr;
    if (titleAr.length < 2) {
      return NextResponse.json({ detail: 'Cargo description is required.' }, { status: 400 });
    }

    const originCode = String(body.origin_hub_code || 'YE-HOD').toUpperCase();
    const destCode = String(body.destination_hub_code || 'YE-SAH').toUpperCase();
    const originHub = REGIONAL_HUBS.find((h) => h.hub_code === originCode) || REGIONAL_HUBS[2];
    const destHub = REGIONAL_HUBS.find((h) => h.hub_code === destCode) || REGIONAL_HUBS[0];

    const originEn = String(body.origin_label || originHub.name_en).split('|')[0].trim();
    const destEn = String(body.destination_label || destHub.name_en).split('|')[0].trim();
    const rateCents =
      typeof body.target_rate_cents === 'number' && Number.isSafeInteger(body.target_rate_cents) && body.target_rate_cents > 0
        ? body.target_rate_cents
        : Math.round(Number(body.target_rate_usd || 1450) * 100);

    const bookingRaw = String(body.booking_mode || 'PUBLIC_BID').toUpperCase() as BookingMode;
    const bookingMode: BookingMode =
      bookingRaw === 'DIRECT_RENTAL' || bookingRaw === 'MANAGED_RATE' ? bookingRaw : 'PUBLIC_BID';
    const ref = `TRK-YE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    const distKm = Math.max(
      70,
      Math.round(haversineKm(originHub.latitude, originHub.longitude, destHub.latitude, destHub.longitude) * 1.26)
    );

    const skuItems: ShipmentSkuItem[] = Array.isArray(body.sku_items)
      ? (body.sku_items as ShipmentSkuItem[])
      : [
          {
            skuCode: `SKU-${ref.slice(-4)}`,
            descriptionEn: titleEn,
            descriptionAr: titleAr,
            quantity: Math.max(1, Number(body.sku_quantity || 20)),
            uom: (String(body.sku_uom || 'PALLET').toUpperCase() as ShipmentSkuItem['uom']) || 'PALLET',
            weightKg: Number(body.cargo_weight_kg || 24000),
          },
        ];

    const assignedTruck = body.assigned_truck_id
      ? store.trucks.find((tr) => tr.id === String(body.assigned_truck_id))
      : undefined;

    const created = {
      id: `shp-${crypto.randomUUID().slice(0, 8)}`,
      slug: normalizeSlug(ref),
      ref,
      trackingToken: ref,
      bookingMode,
      titleEn,
      titleAr,
      route: `${originEn} -> ${destEn}`,
      routeAr: `${originHub.name_ar} ← ${destHub.name_ar}`,
      originHubCode: originHub.hub_code,
      destinationHubCode: destHub.hub_code,
      cargoWeightKg: Number(body.cargo_weight_kg || 24000),
      requiredTruckType: String(body.required_truck_type || 'FLATBED_12M'),
      commodityCategory: String(body.commodity_category || 'GENERAL_CARGO'),
      urgency: (String(body.urgency || 'STANDARD').toUpperCase() as UrgencyLevel) || 'STANDARD',
      distanceKm: distKm,
      pickupWindowEn: String(body.pickup_window || 'Within 24 Hours'),
      pickupWindowAr: 'خلال 24 ساعة',
      bids: 0,
      status: assignedTruck ? 'ASSIGNED' : 'PUBLISHED',
      rate: rateCents,
      escrowStatus: 'PENDING_FUNDING' as const,
      shipperSlug: actor.tenantSlug,
      shipperNameEn: actor.tenantNameEn,
      shipperNameAr: actor.tenantNameAr,
      assignedTruckId: assignedTruck?.id,
      assignedTruckPlate: assignedTruck?.plate,
      assignedCarrierSlug: assignedTruck?.carrier_slug,
      assignedCarrierNameEn: assignedTruck?.carrier_name_en,
      assignedCarrierNameAr: assignedTruck?.carrier_name_ar,
      driverName: assignedTruck?.driver,
      contactPhone: authUser?.phone || '+967777889900',
      skuItems,
      requiresTempControl: Boolean(body.requires_temp_control),
      targetTempCelsius:
        body.requires_temp_control && body.target_temp_celsius !== undefined
          ? Number(body.target_temp_celsius)
          : null,
      fuelAdvanceCents: 0,
      quickpayElected: false,
      telemetryHealth: 'ON_TIME' as TelemetryHealthStatus,
      imageUrl: body.requires_temp_control
        ? '/images/media_reefer_cold_chain.jpg'
        : '/images/media_aden_port_terminal.jpg',
    };
    store.shipments.unshift(created);

    recordAuditEvent({
      shipmentId: created.id,
      eventType: 'PUBLISHED',
      toStatus: created.status,
      actorName: actor.name,
      actorRole: actor.role,
      titleEn: `Published shipment (${bookingMode.replace('_', ' ')}) — ${originHub.name_en} → ${destHub.name_en}`,
      titleAr: `تم نشر الشحنة (${bookingMode}) — ${originHub.name_ar} ← ${destHub.name_ar}`,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'CARRIER',
      category: 'SHIPMENT_MILESTONE',
      priority: created.urgency === 'CRITICAL' ? 'HIGH' : 'NORMAL',
      titleEn: `New Load Published — ${created.ref}`,
      titleAr: `شحنة جديدة متاحة للمزايدة — ${created.ref}`,
      bodyEn: `${created.titleEn} (${created.route}) · Ready for carrier bids.`,
      bodyAr: `${created.titleAr} (${created.routeAr}) · جاهزة لعروض الناقلين.`,
      deepLink: `/shipments/${created.id}`,
      operationId: created.id,
      channels: ['IN_APP'],
    });

    return NextResponse.json(created, { status: 201 });
  }

  // PHASE 4: Carrier Places Bid or Instant-Books a Managed Load
  if (path[0] === 'shipments' && path[1] && path[2] === 'bids' && path.length === 3) {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'CARRIER');
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    const instantBook = Boolean(body.instant_book);
    const offeredRateCents = instantBook
      ? shipment.rate
      : typeof body.offered_rate_cents === 'number' && Number.isSafeInteger(body.offered_rate_cents) && body.offered_rate_cents > 0
        ? body.offered_rate_cents
        : Math.round(Number(body.offered_rate_usd || 0) * 100);

    if (!Number.isSafeInteger(offeredRateCents) || offeredRateCents <= 0) {
      return NextResponse.json({ detail: 'Please provide a positive bid amount.' }, { status: 400 });
    }

    const selectedTruck = body.truck_id
      ? store.trucks.find((tr) => tr.id === String(body.truck_id))
      : store.trucks.find((tr) => tr.carrier_slug === actor.tenantSlug) || store.trucks[0];

    const nowIso = new Date().toISOString();
    const bid: ShipmentBidRecord = {
      id: `bid-${crypto.randomUUID().slice(0, 8)}`,
      shipmentId: shipment.id,
      carrierSlug: actor.tenantSlug,
      carrierNameEn: actor.tenantNameEn,
      carrierNameAr: actor.tenantNameAr,
      truckId: selectedTruck?.id,
      truckPlate: selectedTruck?.plate,
      offeredRateCents,
      transitHoursEstimate: Math.max(2, Math.round(Number(body.transit_hours || 12))),
      notes: String(body.notes || '').trim() || 'Ready for immediate dispatch.',
      status: instantBook ? 'AWARDED' : 'SUBMITTED',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.bids.unshift(bid);
    shipment.bids = store.bids.filter((b) => b.shipmentId === shipment.id).length;

    const prevStatus = shipment.status;
    if (instantBook) {
      shipment.status = 'ASSIGNED';
      shipment.assignedTruckId = selectedTruck?.id;
      shipment.assignedTruckPlate = selectedTruck?.plate;
      shipment.assignedCarrierSlug = actor.tenantSlug;
      shipment.assignedCarrierNameEn = actor.tenantNameEn;
      shipment.assignedCarrierNameAr = actor.tenantNameAr;
      shipment.driverName = selectedTruck?.driver;
      if (selectedTruck) {
        selectedTruck.status = 'EN_ROUTE_LOADED';
        selectedTruck.assignedShipmentRef = shipment.ref;
      }
      recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'AWARDED',
        fromStatus: prevStatus,
        toStatus: 'ASSIGNED',
        actorName: actor.name,
        actorRole: actor.role,
        titleEn: `Instant-booked load by ${actor.tenantNameEn} (${selectedTruck?.plate || 'Fleet Unit'})`,
        titleAr: `تم حجز الشحنة فورياً بواسطة ${actor.tenantNameAr} (${selectedTruck?.plate || 'شاحنة'})`,
      });
    } else {
      if (shipment.status === 'PUBLISHED') shipment.status = 'BIDDING';
      recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'BID_PLACED',
        fromStatus: prevStatus,
        toStatus: shipment.status,
        actorName: actor.name,
        actorRole: actor.role,
        titleEn: `Carrier bid submitted by ${actor.tenantNameEn}`,
        titleAr: `تم تقديم عرض نقل من ${actor.tenantNameAr}`,
        notes: bid.notes,
      });
    }

    dispatchPlatformNotification({
      recipientTenantSlug: shipment.shipperSlug,
      recipientRoleScope: 'ALL',
      category: 'MARKETPLACE_BID',
      priority: 'HIGH',
      titleEn: instantBook
        ? `Load Instant-Booked — ${shipment.ref}`
        : `New Carrier Bid on ${shipment.ref}`,
      titleAr: instantBook
        ? `تم الحجز الفوري للشحنة — ${shipment.ref}`
        : `عرض نقل جديد على الشحنة ${shipment.ref}`,
      bodyEn: `${actor.tenantNameEn} ${instantBook ? 'booked' : 'bid'} $${(offeredRateCents / 100).toFixed(2)} (${selectedTruck?.plate || 'Fleet Unit'}).`,
      bodyAr: `قدّم ${actor.tenantNameAr} ${instantBook ? 'حجزاً فورياً بقيمة' : 'عرضاً بقيمة'} $${(offeredRateCents / 100).toFixed(2)}.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'WHATSAPP'],
      whatsappPhone: shipment.contactPhone,
    });

    return NextResponse.json(
      { bid, operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }) },
      { status: 201 }
    );
  }

  // PHASE 4: Shipper Awards, Counters, or Declines a Carrier Bid
  if (path[0] === 'shipments' && path[1] && path[2] === 'bids' && path[3] && path[4] === 'decision') {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    const bid = store.bids.find((b) => b.id === path[3] && b.shipmentId === shipment.id);
    if (!bid) {
      return NextResponse.json({ detail: 'Bid record not found.' }, { status: 404 });
    }
    const decision = String(body.decision || 'AWARD').toUpperCase();
    bid.updatedAt = new Date().toISOString();

    if (decision === 'DECLINE') {
      bid.status = 'DECLINED';
      return NextResponse.json({
        bid,
        operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
      });
    }

    if (decision === 'COUNTER') {
      const counterCents =
        typeof body.counter_rate_cents === 'number' && Number.isSafeInteger(body.counter_rate_cents) && body.counter_rate_cents > 0
          ? body.counter_rate_cents
          : Math.round(Number(body.counter_rate_usd || 0) * 100);
      if (!Number.isSafeInteger(counterCents) || counterCents <= 0) {
        return NextResponse.json({ detail: 'Provide a valid positive counter rate.' }, { status: 400 });
      }
      bid.counterRateCents = counterCents;
      bid.status = 'COUNTERED';
      recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'BID_COUNTERED',
        actorName: actor.name,
        actorRole: actor.role,
        titleEn: `Shipper sent counter-offer to ${bid.carrierNameEn}`,
        titleAr: `أرسل الشاحن عرضاً مضاداً إلى ${bid.carrierNameAr}`,
      });
      return NextResponse.json({
        bid,
        operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
      });
    }

    // AWARD
    const prevStatus = shipment.status;
    bid.status = 'AWARDED';
    for (const other of store.bids) {
      if (other.shipmentId === shipment.id && other.id !== bid.id && other.status !== 'DECLINED') {
        other.status = 'DECLINED';
      }
    }
    shipment.rate = bid.counterRateCents || bid.offeredRateCents;
    shipment.status = shipment.escrowStatus === 'FUNDED' ? 'ESCROW_FUNDED' : 'ASSIGNED';
    shipment.assignedTruckId = bid.truckId;
    shipment.assignedTruckPlate = bid.truckPlate;
    shipment.assignedCarrierSlug = bid.carrierSlug;
    shipment.assignedCarrierNameEn = bid.carrierNameEn;
    shipment.assignedCarrierNameAr = bid.carrierNameAr;

    const assignedTruck = store.trucks.find((tr) => tr.id === bid.truckId);
    if (assignedTruck) {
      assignedTruck.status = 'EN_ROUTE_LOADED';
      assignedTruck.assignedShipmentRef = shipment.ref;
      shipment.driverName = assignedTruck.driver;
    }

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'AWARDED',
      fromStatus: prevStatus,
      toStatus: shipment.status,
      actorName: actor.name,
      actorRole: actor.role,
      titleEn: `Awarded load to ${bid.carrierNameEn} (${bid.truckPlate || 'Assigned Unit'})`,
      titleAr: `تم ترسية الشحنة على ${bid.carrierNameAr} (${bid.truckPlate || 'الشاحنة المعينة'})`,
    });

    dispatchPlatformNotification({
      recipientTenantSlug: bid.carrierSlug,
      recipientRoleScope: 'ALL',
      category: 'MARKETPLACE_BID',
      priority: 'HIGH',
      titleEn: `Bid Awarded — ${shipment.ref}`,
      titleAr: `تمت ترسية الشحنة لك — ${shipment.ref}`,
      bodyEn: `${actor.tenantNameEn} awarded ${shipment.ref} at $${(shipment.rate / 100).toFixed(2)}. Ready for dispatch.`,
      bodyAr: `رسّى ${actor.tenantNameAr} الشحنة ${shipment.ref} بقيمة $${(shipment.rate / 100).toFixed(2)}. جاهز للانطلاق.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      whatsappPhone: shipment.contactPhone,
      emailTo: 'dispatch@al-saeed-overland.ye',
      emailTemplate: 'BID_AWARD_RENTAL',
    });

    return NextResponse.json({
      bid,
      operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
    });
  }

  // PHASE 4: Advance Shipment Lifecycle Transition & Shipper Delivery Confirmation
  if (path[0] === 'shipments' && path[1] && path[2] === 'transition') {
    const authUser = getAuthenticatedUser(req);
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    const nextStage = String(body.stage || body.next_status || '').toUpperCase();
    const note = String(body.notes || '').trim();
    const prevStatus = shipment.status;

    if (nextStage === 'CONFIRM_DELIVERY') {
      const actor = resolveActorMeta(authUser, 'SHIPPER');
      shipment.deliveryConfirmedByShipper = true;
      shipment.status = 'DELIVERED';
      const truck = store.trucks.find((tr) => tr.id === shipment.assignedTruckId);
      if (truck) truck.status = 'AVAILABLE_NOW';
      recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'DELIVERY_CONFIRMED',
        fromStatus: prevStatus,
        toStatus: 'DELIVERED',
        actorName: actor.name,
        actorRole: actor.role,
        titleEn: 'Shipper verified ePOD & confirmed final cargo delivery',
        titleAr: 'تحقق الشاحن من إيصال التسليم ePOD وأكّد استلام البضاعة نهائياً',
        notes: note || undefined,
      });
      return NextResponse.json({
        operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
      });
    }

    const allowedStages = ['AT_PICKUP', 'IN_TRANSIT', 'AT_BORDER', 'AT_DELIVERY', 'DELIVERED'];
    if (!allowedStages.includes(nextStage)) {
      return NextResponse.json({ detail: `Unsupported lifecycle stage "${nextStage}".` }, { status: 400 });
    }

    const actor = resolveActorMeta(authUser, 'CARRIER');
    shipment.status = nextStage;

    const originHub = REGIONAL_HUBS.find((h) => h.hub_code === shipment.originHubCode) || REGIONAL_HUBS[1];
    const destHub = REGIONAL_HUBS.find((h) => h.hub_code === shipment.destinationHubCode) || REGIONAL_HUBS[0];
    const borderHub = REGIONAL_HUBS.find((h) => h.hub_code === 'YE-WAD') || REGIONAL_HUBS[8];

    const stageCoords =
      nextStage === 'AT_PICKUP'
        ? { lat: originHub.latitude, lng: originHub.longitude, speed: 0, geo: 'ARRIVED_PICKUP' as const }
        : nextStage === 'AT_BORDER'
          ? { lat: borderHub.latitude, lng: borderHub.longitude, speed: 10, geo: 'AT_BORDER' as const }
          : nextStage === 'AT_DELIVERY' || nextStage === 'DELIVERED'
            ? { lat: destHub.latitude, lng: destHub.longitude, speed: 0, geo: 'ARRIVED_DELIVERY' as const }
            : {
                lat: Number(((originHub.latitude + destHub.latitude) / 2).toFixed(4)),
                lng: Number(((originHub.longitude + destHub.longitude) / 2).toFixed(4)),
                speed: 70,
                geo: 'IN_TRANSIT' as const,
              };

    const ping: TelemetryPingRecord = {
      id: `png-${crypto.randomUUID().slice(0, 8)}`,
      truckId: shipment.assignedTruckId || 'trk-001',
      shipmentId: shipment.id,
      latitude: typeof body.latitude === 'number' ? body.latitude : stageCoords.lat,
      longitude: typeof body.longitude === 'number' ? body.longitude : stageCoords.lng,
      speedKmh: typeof body.speed_kmh === 'number' ? body.speed_kmh : stageCoords.speed,
      headingDeg: 185,
      reeferTempCelsius: shipment.requiresTempControl ? (shipment.targetTempCelsius ?? 4.0) : null,
      hosRemainingHours: nextStage === 'DELIVERED' ? 4.2 : 7.5,
      geofenceState: stageCoords.geo,
      healthStatus: (String(body.health_status || 'ON_TIME').toUpperCase() as TelemetryHealthStatus) || 'ON_TIME',
      checkpointNoteEn: note || `Stage updated to ${nextStage.replace('_', ' ')}`,
      checkpointNoteAr: note || `تحديث حالة الرحلة إلى ${nextStage.replace('_', ' ')}`,
      recordedAt: new Date().toISOString(),
    };
    store.telemetryPings.push(ping);

    const truck = store.trucks.find((tr) => tr.id === shipment.assignedTruckId);
    if (truck) {
      truck.latitude = ping.latitude;
      truck.longitude = ping.longitude;
      truck.lastPingAt = ping.recordedAt;
      if (nextStage === 'DELIVERED') truck.status = 'AVAILABLE_SOON';
    }

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'CHECKPOINT',
      fromStatus: prevStatus,
      toStatus: nextStage,
      actorName: actor.name,
      actorRole: actor.role,
      titleEn: `Trip advanced to ${nextStage.replace('_', ' ')}`,
      titleAr: `تحديث مرحلة الرحلة إلى ${nextStage.replace('_', ' ')}`,
      notes: note || undefined,
      latitude: ping.latitude,
      longitude: ping.longitude,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: nextStage === 'DELIVERED' ? 'EPOD_SIGNED' : 'SHIPMENT_MILESTONE',
      priority: nextStage === 'DELIVERED' || nextStage === 'AT_BORDER' ? 'HIGH' : 'NORMAL',
      titleEn: `Shipment ${shipment.ref}: ${nextStage.replace('_', ' ')}`,
      titleAr: `تحديث الشحنة ${shipment.ref}: ${nextStage.replace('_', ' ')}`,
      bodyEn: note || `${actor.name} updated shipment stage to ${nextStage.replace('_', ' ')}.`,
      bodyAr: note || `حدّث ${actor.name} مرحلة الشحنة إلى ${nextStage.replace('_', ' ')}.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'WHATSAPP'],
      whatsappPhone: shipment.contactPhone,
    });

    return NextResponse.json({
      ping,
      operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
    });
  }

  // PHASE 4: Live GPS Telemetry Ping Ingestion with 0.5-Mile Geofence Detection
  if (route === 'telemetry/pings') {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'DRIVER');
    const shipment = body.shipment_id ? findShipmentByAnyIdentifier(String(body.shipment_id)) : undefined;
    const truckId = String(body.truck_id || shipment?.assignedTruckId || 'trk-001');
    const truck = store.trucks.find((tr) => tr.id === truckId);

    const lat = Number(body.latitude);
    const lng = Number(body.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return NextResponse.json({ detail: 'Valid WGS84 latitude and longitude are required.' }, { status: 400 });
    }

    const speedKmh = Math.max(0, Math.min(140, Number(body.speed_kmh ?? 64)));
    const headingDeg = Math.max(0, Math.min(360, Number(body.heading_deg ?? 180)));
    const hosRemainingHours = Math.max(0, Math.min(11, Number(body.hos_remaining_hours ?? 6.5)));
    const healthRaw = String(body.health_status || 'ON_TIME').toUpperCase() as TelemetryHealthStatus;
    const healthStatus: TelemetryHealthStatus =
      healthRaw === 'WEATHER_TRAFFIC_RISK' || healthRaw === 'DELAYED_EXCEPTION'
        ? healthRaw
        : 'ON_TIME';

    let geofenceState: TelemetryPingRecord['geofenceState'] = 'IN_TRANSIT';
    if (shipment) {
      const prevPing = store.telemetryPings
        .filter((p) => p.shipmentId === shipment.id)
        .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())[0];

      const originHub = REGIONAL_HUBS.find((h) => h.hub_code === shipment.originHubCode);
      const destHub = REGIONAL_HUBS.find((h) => h.hub_code === shipment.destinationHubCode);
      const borderHub = REGIONAL_HUBS.find((h) => h.hub_code === 'YE-WAD');

      const dPickupM = originHub ? haversineKm(lat, lng, originHub.latitude, originHub.longitude) * 1000 : null;
      const dDeliveryM = destHub ? haversineKm(lat, lng, destHub.latitude, destHub.longitude) * 1000 : null;
      const dBorderM = borderHub ? haversineKm(lat, lng, borderHub.latitude, borderHub.longitude) * 1000 : null;

      if (dPickupM !== null && dPickupM <= HALF_MILE_METERS) {
        geofenceState = 'ARRIVED_PICKUP';
        if (shipment.status === 'ASSIGNED' || shipment.status === 'ESCROW_FUNDED') {
          shipment.status = 'AT_PICKUP';
        }
      } else if (dDeliveryM !== null && dDeliveryM <= HALF_MILE_METERS) {
        geofenceState = 'ARRIVED_DELIVERY';
        if (shipment.status === 'IN_TRANSIT' || shipment.status === 'AT_BORDER' || shipment.status === 'AT_PICKUP') {
          shipment.status = 'AT_DELIVERY';
        }
      } else if (
        dPickupM !== null &&
        dPickupM > HALF_MILE_METERS &&
        (prevPing?.geofenceState === 'ARRIVED_PICKUP' || shipment.status === 'AT_PICKUP')
      ) {
        geofenceState = 'DEPARTED_PICKUP';
        shipment.status = 'IN_TRANSIT';
      } else if (
        dDeliveryM !== null &&
        dDeliveryM > HALF_MILE_METERS &&
        (prevPing?.geofenceState === 'ARRIVED_DELIVERY' || shipment.status === 'AT_DELIVERY')
      ) {
        geofenceState = 'DEPARTED_DELIVERY';
      } else if (dBorderM !== null && dBorderM <= 5000) {
        geofenceState = 'AT_BORDER';
      } else {
        geofenceState = 'IN_TRANSIT';
        if (shipment.status === 'AT_PICKUP') shipment.status = 'IN_TRANSIT';
      }
      shipment.telemetryHealth = healthStatus;
    }

    const ping: TelemetryPingRecord = {
      id: `png-${crypto.randomUUID().slice(0, 8)}`,
      truckId,
      shipmentId: shipment?.id,
      latitude: Number(lat.toFixed(5)),
      longitude: Number(lng.toFixed(5)),
      speedKmh,
      headingDeg,
      reeferTempCelsius:
        body.reefer_temp_celsius !== undefined && body.reefer_temp_celsius !== null
          ? Number(body.reefer_temp_celsius)
          : shipment?.requiresTempControl
            ? (shipment.targetTempCelsius ?? 4.1)
            : null,
      hosRemainingHours,
      geofenceState,
      healthStatus,
      checkpointNoteEn: String(body.checkpoint_note_en || body.checkpoint_note || '').trim() || undefined,
      checkpointNoteAr: String(body.checkpoint_note_ar || body.checkpoint_note || '').trim() || undefined,
      recordedAt: new Date().toISOString(),
    };
    store.telemetryPings.push(ping);

    if (truck) {
      truck.latitude = ping.latitude;
      truck.longitude = ping.longitude;
      truck.lastPingAt = ping.recordedAt;
    }

    if (shipment && (ping.checkpointNoteEn || geofenceState !== 'IN_TRANSIT')) {
      recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'CHECKPOINT',
        actorName: actor.name,
        actorRole: actor.role,
        titleEn: ping.checkpointNoteEn || `GPS Geofence Update: ${geofenceState.replace('_', ' ')}`,
        titleAr: ping.checkpointNoteAr || `تحديث نطاق GPS: ${geofenceState.replace('_', ' ')}`,
        latitude: ping.latitude,
        longitude: ping.longitude,
      });
    }

    if (shipment && (geofenceState !== 'IN_TRANSIT' || healthStatus === 'DELAYED_EXCEPTION')) {
      const isDelayed = healthStatus === 'DELAYED_EXCEPTION';
      dispatchPlatformNotification({
        recipientRoleScope: 'ALL',
        category: isDelayed ? 'TELEMETRY_EXCEPTION' : 'GEOFENCE_ALERT',
        priority: isDelayed ? 'CRITICAL' : 'HIGH',
        titleEn: isDelayed
          ? `Delayed Telemetry Exception — ${shipment.ref}`
          : `0.5-Mile Geofence Triggered (${geofenceState.replace('_', ' ')}) — ${shipment.ref}`,
        titleAr: isDelayed
          ? `تنبيه تأخر طارئ للشحنة — ${shipment.ref}`
          : `دخول السياج الجغرافي 0.5 ميل (${geofenceState.replace('_', ' ')}) — ${shipment.ref}`,
        bodyEn: ping.checkpointNoteEn || `Live GPS ping at (${ping.latitude}, ${ping.longitude}) · Speed ${speedKmh} km/h.`,
        bodyAr: ping.checkpointNoteAr || `إشارة GPS حية عند (${ping.latitude}, ${ping.longitude}) · السرعة ${speedKmh} كم/س.`,
        deepLink: `/shipments/${shipment.id}`,
        operationId: shipment.id,
        channels: ['IN_APP', 'WHATSAPP'],
        whatsappPhone: shipment.contactPhone,
      });
    }

    return NextResponse.json(
      {
        ping,
        geofence_state: geofenceState,
        operation: shipment ? buildShipmentOperationDetail(shipment.id, { publicMask: false }) : null,
      },
      { status: 202 }
    );
  }

  // PHASE 4: 1-Click Shipper Escrow Funding (Balanced US GAAP Journal)
  if (route === 'accounting/escrow/fund') {
    const authUser = getAuthenticatedUser(req);
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const shipment = findShipmentByAnyIdentifier(String(body.shipment_id || ''));
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (shipment.escrowStatus === 'FUNDED' || shipment.escrowStatus === 'RELEASED_SETTLED') {
      return NextResponse.json({ detail: 'Escrow is already funded for this shipment.' }, { status: 409 });
    }

    const built = buildEscrowFundingJournal(shipment.rate);
    if (!built.validation.isValid) {
      return NextResponse.json({ detail: built.validation.errors.join(' ') }, { status: 422 });
    }

    const prevStatus = shipment.status;
    shipment.escrowStatus = 'FUNDED';
    if (shipment.status === 'ASSIGNED') {
      shipment.status = 'ESCROW_FUNDED';
    }

    const entry: PostedJournalEntry = {
      id: `je-${crypto.randomUUID().slice(0, 8)}`,
      entryNumber: `JE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      referenceType: 'ESCROW_FUND',
      referenceId: shipment.id,
      descriptionEn: `Shipper escrow trust deposit for ${shipment.ref}`,
      descriptionAr: `إيداع الضمان المالي للشاحن على الشحنة ${shipment.ref}`,
      totalDebitCents: built.validation.totalDebitCents,
      totalCreditCents: built.validation.totalCreditCents,
      isBalanced: built.validation.isValid,
      postedByName: actor.name,
      postedByRole: actor.role,
      postedAt: new Date().toISOString(),
      lines: built.lines,
    };
    store.journalEntries.unshift(entry);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'ESCROW_FUNDED',
      fromStatus: prevStatus,
      toStatus: shipment.status,
      actorName: actor.name,
      actorRole: actor.role,
      titleEn: `Escrow funded via 1-click trust deposit (${entry.entryNumber})`,
      titleAr: `تم تمويل الضمان المالي بنقرة واحدة (${entry.entryNumber})`,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ESCROW_SETTLEMENT',
      priority: 'HIGH',
      titleEn: `Escrow Funded (${entry.entryNumber}) — ${shipment.ref}`,
      titleAr: `تم تمويل الضمان المالي (${entry.entryNumber}) — ${shipment.ref}`,
      bodyEn: `$${(shipment.rate / 100).toFixed(2)} locked in US GAAP Trust Escrow. Carrier can now draw up to 40% fuel advance.`,
      bodyAr: `تم إيداع $${(shipment.rate / 100).toFixed(2)} في حساب الضمان. يمكن للناقل الآن طلب سلفة وقود حتى 40%.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'EMAIL'],
      emailTo: 'finance@al-saeed-overland.ye',
      emailTemplate: 'INVOICE_PAYOUT',
    });

    return NextResponse.json({
      journal_entry: entry,
      operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
    });
  }

  // PHASE 4: Carrier 40% Fuel Advance (Mandatory WhatsApp 2FA + Balanced US GAAP Journal)
  if (route === 'accounting/fuel-advance') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Please sign in as a verified carrier to request a fuel advance.' },
        { status: 401 }
      );
    }
    const shipment = findShipmentByAnyIdentifier(String(body.shipment_id || ''));
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (shipment.escrowStatus !== 'FUNDED') {
      return NextResponse.json(
        { detail: 'Fuel advance requires funded shipper escrow and can only be drawn once.' },
        { status: 409 }
      );
    }

    const rawPct = body.advance_pct ?? body.advance_percent;
    if (rawPct !== undefined && Number(rawPct) > 40) {
      return NextResponse.json(
        { detail: 'Fuel advance cannot exceed the strict 40% cap of the gross shipment rate.' },
        { status: 400 }
      );
    }

    const actionToken = String(body.action_verification_token || '');
    const check = consumeVerifiedActionToken({
      verifiedToken: actionToken,
      expectedPurpose: 'SENSITIVE_ACTION',
      userId: authUser.id,
    });
    if (!check.ok) {
      return NextResponse.json(
        { detail: check.detail, requires_sensitive_2fa: true },
        { status: 403 }
      );
    }

    const pct = Math.max(5, Math.min(40, Number(rawPct ?? 40)));
    const requestedCents =
      typeof body.amount_cents === 'number' && Number.isSafeInteger(body.amount_cents) && body.amount_cents > 0
        ? body.amount_cents
        : Math.floor((shipment.rate * pct) / 100);

    const feeSchedule = resolveTenantFeeSchedule(
      authUser.tenant_slug || shipment.assignedCarrierSlug || shipment.shipperSlug || null
    );
    let split;
    try {
      split = calculateEscrowSplit({
        grossAmountCents: shipment.rate,
        platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
        fuelAdvanceCents: requestedCents,
        quickpayElected: Boolean(shipment.quickpayElected),
        quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
      });
    } catch (err) {
      return NextResponse.json(
        { detail: err instanceof Error ? err.message : 'Fuel advance exceeds strict 40% cap.' },
        { status: 422 }
      );
    }

    const built = buildFuelAdvanceJournal(split.fuelAdvanceCents);
    if (!built.validation.isValid) {
      return NextResponse.json({ detail: built.validation.errors.join(' ') }, { status: 422 });
    }

    shipment.fuelAdvanceCents = split.fuelAdvanceCents;
    shipment.escrowStatus = 'FUEL_ADVANCE_DISBURSED';

    const entry: PostedJournalEntry = {
      id: `je-${crypto.randomUUID().slice(0, 8)}`,
      entryNumber: `JE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      referenceType: 'FUEL_ADVANCE',
      referenceId: shipment.id,
      descriptionEn: `40%-capped carrier fuel advance disbursed for ${shipment.ref}`,
      descriptionAr: `صرف سلفة وقود للناقل (ضمن حد 40%) للشحنة ${shipment.ref}`,
      totalDebitCents: built.validation.totalDebitCents,
      totalCreditCents: built.validation.totalCreditCents,
      isBalanced: built.validation.isValid,
      postedByName: authUser.full_name_en || authUser.full_name_ar,
      postedByRole: authUser.active_role,
      postedAt: new Date().toISOString(),
      lines: built.lines,
    };
    store.journalEntries.unshift(entry);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'FUEL_ADVANCE',
      actorName: authUser.full_name_en || authUser.full_name_ar,
      actorRole: authUser.active_role,
      titleEn: `WhatsApp 2FA verified: Fuel advance disbursed (${entry.entryNumber})`,
      titleAr: `تم التحقق عبر واتساب وصرف سلفة الوقود (${entry.entryNumber})`,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'FUEL_ADVANCE',
      priority: 'HIGH',
      titleEn: `40% Fuel Advance Disbursed — ${shipment.ref}`,
      titleAr: `تم صرف سلفة الوقود — ${shipment.ref}`,
      bodyEn: `$${(split.fuelAdvanceCents / 100).toFixed(2)} posted to ledger (${entry.entryNumber}) after WhatsApp 2FA verification.`,
      bodyAr: `تم ترحيل سلفة وقود بقيمة $${(split.fuelAdvanceCents / 100).toFixed(2)} (${entry.entryNumber}) بعد التحقق عبر واتساب.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      whatsappPhone: authUser.phone,
      emailTo: authUser.email,
      emailTemplate: 'INVOICE_PAYOUT',
    });

    return NextResponse.json({
      journal_entry: entry,
      advance_cents: split.fuelAdvanceCents,
      split,
      escrow_split: split,
      operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
    });
  }

  // PHASE 4: Carrier 48-Hour QuickPay / Final Settlement (Mandatory WhatsApp 2FA + Balanced US GAAP Journal)
  if (route === 'accounting/settlement') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Please sign in as a verified carrier to request settlement.' },
        { status: 401 }
      );
    }
    const shipment = findShipmentByAnyIdentifier(String(body.shipment_id || ''));
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (shipment.escrowStatus === 'PENDING_FUNDING') {
      return NextResponse.json(
        { detail: 'Escrow must be funded before releasing settlement.' },
        { status: 409 }
      );
    }
    if (shipment.escrowStatus === 'RELEASED_SETTLED') {
      return NextResponse.json({ detail: 'Shipment is already settled.' }, { status: 409 });
    }

    const actionToken = String(body.action_verification_token || '');
    const check = consumeVerifiedActionToken({
      verifiedToken: actionToken,
      expectedPurpose: 'SENSITIVE_ACTION',
      userId: authUser.id,
    });
    if (!check.ok) {
      return NextResponse.json(
        { detail: check.detail, requires_sensitive_2fa: true },
        { status: 403 }
      );
    }

    const quickpayElected = Boolean(body.quickpay_elected ?? true);
    // Server-authoritative tier-aware fee resolution (never trusts client-supplied fee bps)
    const feeSchedule = resolveTenantFeeSchedule(
      authUser.tenant_slug || shipment.assignedCarrierSlug || shipment.shipperSlug || null
    );
    const split = calculateEscrowSplit({
      grossAmountCents: shipment.rate,
      platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
      fuelAdvanceCents: shipment.fuelAdvanceCents || 0,
      quickpayElected,
      quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
    });
    const tierAwareFees = calculateTierAwareOperationFees({
      grossAmountCents: shipment.rate,
      schedule: feeSchedule,
      quickpayElected,
    });
    const built = buildEscrowSettlementJournal(split);
    if (!built.validation.isValid) {
      return NextResponse.json({ detail: built.validation.errors.join(' ') }, { status: 422 });
    }

    const prevStatus = shipment.status;
    shipment.quickpayElected = quickpayElected;
    shipment.status = 'SETTLED';
    shipment.escrowStatus = 'RELEASED_SETTLED';

    const effQpLabel = `${(feeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%`;
    const effMktLabel = `${(feeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%`;

    const entry: PostedJournalEntry = {
      id: `je-${crypto.randomUUID().slice(0, 8)}`,
      entryNumber: `JE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      referenceType: 'ESCROW_SETTLEMENT',
      referenceId: shipment.id,
      descriptionEn: `${quickpayElected ? `48h QuickPay (${effQpLabel})` : 'Standard Net'} settlement (${effMktLabel} ${feeSchedule.tierNameEn}) for ${shipment.ref}`,
      descriptionAr: `تسوية ${quickpayElected ? `السداد السريع 48 ساعة (${effQpLabel})` : 'عادية'} (عمولة ${effMktLabel} — ${feeSchedule.tierNameAr}) للشحنة ${shipment.ref}`,
      totalDebitCents: built.validation.totalDebitCents,
      totalCreditCents: built.validation.totalCreditCents,
      isBalanced: built.validation.isValid,
      postedByName: authUser.full_name_en || authUser.full_name_ar,
      postedByRole: authUser.active_role,
      postedAt: new Date().toISOString(),
      lines: built.lines,
    };
    store.journalEntries.unshift(entry);

    recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'SETTLED',
      fromStatus: prevStatus,
      toStatus: 'SETTLED',
      actorName: authUser.full_name_en || authUser.full_name_ar,
      actorRole: authUser.active_role,
      titleEn: `WhatsApp 2FA verified: ${quickpayElected ? '48h QuickPay' : 'Escrow'} settlement posted (${entry.entryNumber})`,
      titleAr: `تم التحقق عبر واتساب وترحيل التسوية المحاسبية (${entry.entryNumber})`,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ESCROW_SETTLEMENT',
      priority: 'HIGH',
      titleEn: `${quickpayElected ? '48h QuickPay' : 'Final Escrow'} Settlement Posted — ${shipment.ref}`,
      titleAr: `تم ترحيل التسوية ${quickpayElected ? 'السريعة 48 ساعة' : 'النهائية'} — ${shipment.ref}`,
      bodyEn: `Net carrier payout $${(split.netCarrierSettlementCents / 100).toFixed(2)} settled via balanced journal ${entry.entryNumber}.`,
      bodyAr: `صافي مستحقات الناقل $${(split.netCarrierSettlementCents / 100).toFixed(2)} عبر القيد المتوازن ${entry.entryNumber}.`,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      whatsappPhone: authUser.phone,
      emailTo: authUser.email,
      emailTemplate: 'INVOICE_PAYOUT',
    });

    void sendOperationalEmail({
      to: authUser.email,
      templateType: 'INVOICE_PAYOUT',
      subjectEn: `Settlement Receipt ${entry.entryNumber} — ${shipment.ref}`,
      subjectAr: `إيصال تسوية مالية ${entry.entryNumber} — ${shipment.ref}`,
      bodyEn: `Your balanced US GAAP settlement (${entry.entryNumber}) for ${shipment.ref} has been posted. Net Carrier Payout: $${(split.netCarrierSettlementCents / 100).toFixed(2)}.`,
      bodyAr: `تم ترحيل التسوية المحاسبية المتوازنة (${entry.entryNumber}) للشحنة ${shipment.ref}. صافي مستحقات الناقل: $${(split.netCarrierSettlementCents / 100).toFixed(2)}.`,
      actionUrl: `/shipments/${shipment.id}`,
      operationId: shipment.id,
    });

    return NextResponse.json({
      journal_entry: entry,
      shipment,
      split,
      escrow_split: split,
      feeSchedule,
      tierAwareFees,
      operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }),
    });
  }

  if (route === 'enterprise/tenant-config') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isSuper = authUser.role === 'SUPER_ADMIN';
    const isTenantAdmin = [
      'SUPER_ADMIN',
      'TENANT_ADMIN',
      'CARRIER_ADMIN',
      'SHIPPER_ADMIN',
    ].includes(authUser.role);
    if (!isTenantAdmin) {
      return NextResponse.json(
        { detail: 'Tenant administrator or Super Admin role required.' },
        { status: 403 }
      );
    }
    const targetSlug = normalizeSlug(String(body.tenant_slug || authUser.tenant_slug || ''));
    if (!targetSlug) {
      return NextResponse.json({ detail: 'Valid tenant_slug is required.' }, { status: 400 });
    }
    if (!isSuper && normalizeSlug(authUser.tenant_slug) !== targetSlug) {
      return NextResponse.json(
        { detail: 'Cross-tenant configuration is forbidden for non-Super Admin accounts.' },
        { status: 403 }
      );
    }
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === targetSlug);
    if (!tenant) {
      return NextResponse.json({ detail: 'Tenant not found.' }, { status: 404 });
    }
    const isolationModeRaw = String(body.isolation_mode || '').toUpperCase();
    const isolationMode =
      isolationModeRaw === 'ISOLATED_LOCAL_DB' ||
      isolationModeRaw === 'EXTERNAL_CUSTOM_SERVER_DB' ||
      isolationModeRaw === 'SHARED_FALLBACK'
        ? isolationModeRaw
        : undefined;
    const dbEngineRaw = String(body.db_engine || '').toLowerCase();
    const dbEngine = dbEngineRaw === 'postgresql' || dbEngineRaw === 'sqlite' ? dbEngineRaw : undefined;

    const homeConfigVal =
      body.home_config && typeof body.home_config === 'object'
        ? parseTenantHomeConfig(JSON.stringify(body.home_config))
        : undefined;
    const brandingVal =
      body.branding && typeof body.branding === 'object'
        ? (body.branding as Record<string, unknown>)
        : undefined;

    // Primary PostgreSQL update (provisions isolated PostgreSQL DB if ISOLATED_LOCAL_DB + postgresql)
    const pgCfgRes = await pgUpdateTenantConfig(targetSlug, {
      subdomain:
        body.subdomain !== undefined ? (body.subdomain ? String(body.subdomain) : null) : undefined,
      custom_domain:
        body.custom_domain !== undefined
          ? body.custom_domain
            ? String(body.custom_domain)
            : null
          : undefined,
      isolation_mode: isolationMode,
      db_engine: dbEngine,
      external_dsn:
        typeof body.external_dsn === 'string' && body.external_dsn.trim()
          ? body.external_dsn.trim()
          : undefined,
      clear_external_dsn: Boolean(body.clear_external_dsn),
      home_config: homeConfigVal,
      branding: brandingVal,
    });

    if (pgCfgRes.ok && pgCfgRes.data) {
      await syncMockStoreFromPostgresAsync(store, true);
      const saved = pgCfgRes.data.db_config;
      return NextResponse.json({
        tenantSlug: targetSlug,
        subdomain: saved.subdomain,
        customDomain: saved.custom_domain,
        branding: pgCfgRes.data.branding,
        homeConfig: parseTenantHomeConfig(saved.home_config_json),
        dbRouting: {
          isolation_mode: saved.isolation_mode,
          db_engine: saved.db_engine,
          isolated_db_path: saved.isolated_db_path || undefined,
          external_dsn_configured: saved.external_dsn_configured,
          external_dsn_masked: saved.external_dsn_masked || undefined,
          last_health_status: saved.last_health_status,
          last_health_checked_at: saved.last_health_checked_at || undefined,
          last_health_latency_ms:
            typeof saved.last_health_latency_ms === 'number'
              ? saved.last_health_latency_ms
              : undefined,
          last_health_message: saved.last_health_message || undefined,
        },
        diagnostics: {
          tenantSlug: targetSlug,
          isolationMode: saved.isolation_mode,
          dbEngine: saved.db_engine,
          isolatedDbName: saved.isolated_db_path,
        },
      });
    }

    if (pgCfgRes.status === 400 || pgCfgRes.status === 409) {
      return NextResponse.json({ detail: pgCfgRes.detail || 'Invalid configuration.' }, { status: pgCfgRes.status });
    }

    try {
      const saved = upsertTenantDbConfig({
        tenantSlug: targetSlug,
        tenantId: tenant.id,
        isolationMode,
        dbEngine,
        externalDsn:
          typeof body.external_dsn === 'string' && body.external_dsn.trim()
            ? body.external_dsn.trim()
            : undefined,
        clearExternalDsn: Boolean(body.clear_external_dsn),
        subdomain:
          body.subdomain !== undefined ? (body.subdomain ? String(body.subdomain) : null) : undefined,
        customDomain:
          body.custom_domain !== undefined
            ? body.custom_domain
              ? String(body.custom_domain)
              : null
            : undefined,
        homeConfig: homeConfigVal,
        bootstrapIfLocal: true,
      });

      syncMockStoreFromSqlite(store);
      const diagnostics = getTenantIsolatedDbDiagnostics(targetSlug);
      return NextResponse.json({
        tenantSlug: targetSlug,
        subdomain: saved.subdomain,
        customDomain: saved.custom_domain,
        homeConfig: parseTenantHomeConfig(saved.home_config_json),
        dbRouting: toPublicDbRouting(saved, targetSlug),
        diagnostics,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save tenant configuration.';
      const status =
        msg.includes('INVALID') || msg.includes('RESERVED') || msg.includes('ALREADY_ASSIGNED')
          ? 400
          : 500;
      return NextResponse.json({ detail: msg }, { status });
    }
  }

  if (route === 'enterprise/tenant-db-health') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isSuper = authUser.role === 'SUPER_ADMIN';
    const isTenantAdmin = [
      'SUPER_ADMIN',
      'TENANT_ADMIN',
      'CARRIER_ADMIN',
      'SHIPPER_ADMIN',
    ].includes(authUser.role);
    if (!isTenantAdmin) {
      return NextResponse.json(
        { detail: 'Tenant administrator or Super Admin role required.' },
        { status: 403 }
      );
    }
    const targetSlug = normalizeSlug(String(body.tenant_slug || authUser.tenant_slug || ''));
    if (!targetSlug) {
      return NextResponse.json({ detail: 'Valid tenant_slug is required.' }, { status: 400 });
    }
    if (!isSuper && normalizeSlug(authUser.tenant_slug) !== targetSlug) {
      return NextResponse.json({ detail: 'Cross-tenant DB health check is forbidden.' }, { status: 403 });
    }
    const modeRaw = String(body.isolation_mode || '').toUpperCase();
    const isolationMode =
      modeRaw === 'ISOLATED_LOCAL_DB' ||
      modeRaw === 'EXTERNAL_CUSTOM_SERVER_DB' ||
      modeRaw === 'SHARED_FALLBACK'
        ? modeRaw
        : undefined;

    const health = await testTenantDbConnectivity({
      tenantSlug: targetSlug,
      isolationMode,
      overrideExternalDsn:
        typeof body.external_dsn === 'string' && body.external_dsn.trim()
          ? body.external_dsn.trim()
          : undefined,
      bootstrapSchema: Boolean(body.bootstrap_schema),
      persistResult: !body.external_dsn,
    });
    const refreshed = getTenantDbConfigBySlug(targetSlug);
    return NextResponse.json({
      health,
      dbRouting: toPublicDbRouting(refreshed, targetSlug),
    });
  }

  return NextResponse.json({ detail: 'Endpoint not found' }, { status: 404 });
}
