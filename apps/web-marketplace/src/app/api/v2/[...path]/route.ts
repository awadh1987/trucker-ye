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
  calculateShipmentExpenseSettlement,
  calculateShipmentTotalQuote,
  calculateStandbyCharge,
  calculateTierAwareOperationFees,
  canonicalizePricingMode,
  convertFromUsdCents,
  deriveLegacyMetricsFromQuantitySlots,
  estimateCorridorFreight,
  evaluateProofBundle,
  findHubByCode,
  getDefaultStandby24hRate,
  getTenantCapabilityProfile,
  getYemenGovernoratesSummary,
  getKybDocumentChecklist,
  isModalityAllowedForTenant,
  isReservedSlug,
  isReservedSubdomain,
  isValidDnsLabel,
  matchTrucksToShipment,
  normalizeShipmentPricingProfile,
  normalizeSlug,
  normalizeTruckPricingProfile,
  resolveWorkspaceActionCapabilities,
  searchGeoHubs,
  type ActivePortalRole,
  type BackhaulMatchSummary,
  type BookingMode,
  type CurrencyCode,
  type CustomsBrokerProfile,
  type CustomsCorridorRegime,
  type DirectTruckRentalRecord,
  type DocumentCategory,
  type EnterprisePartnerLead,
  type GccYemenCountryIso2,
  type HubCategory,
  type LocaleCode,
  type MarketplaceNegotiation,
  type NegotiationKind,
  type OfficialVoucherCategory,
  type OfficialVoucherStatus,
  type OtpPurpose,
  type PostedJournalEntry,
  type RegistrationTrack,
  type ShipmentBidRecord,
  type ShipmentDocumentRecord,
  type ShipmentOfficialVoucher,
  type ShipmentProofBundle,
  type ShipmentSkuItem,
  type ShipmentStandbyLog,
  type StandbyLocationStage,
  type TelemetryHealthStatus,
  type TelemetryPingRecord,
  type TenantPublicProfile,
  type TenantType,
  type TruckAvailabilityStatus,
  type TruckComplianceItem,
  type TruckMediaCategory,
  type TruckMediaItem,
  type TruckRichProfile,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import {
  consumeVerifiedActionToken,
  createSignedSessionToken,
  deleteValidatedTruckMedia,
  hashPasswordScrypt,
  issueWhatsAppOtpChallenge,
  readValidatedAvatar,
  readValidatedDocument,
  readValidatedTruckMedia,
  resolveSessionUserId,
  revokeAllUserSessions,
  revokeSessionToken,
  saveValidatedAvatar,
  saveValidatedDocument,
  saveValidatedTruckMedia,
  verifyPasswordScrypt,
  verifyWhatsAppOtpChallenge,
} from '@/lib/authSecurity';
import {
  buildDefaultComplianceItems,
  getStore,
  haversineKm,
  isSampleDemoShipment,
  isSampleDemoTruck,
  normalizePlateKey,
  REGIONAL_HUBS,
  resolveRedirectPathForRole,
  sanitizeUser,
  SEEDED_PLACEHOLDER_TENANT_SLUGS,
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
import {
  handleCustomsGet,
  handleCustomsPost,
  isAuthorizedBrokerForShipment,
  isCustomsBrokerUser,
} from '@/lib/customsApiHandlers';
import { handleProcurementGet, handleProcurementPost } from '@/lib/procurementApiHandlers';
import { handleTendersGet, handleTendersPost } from '@/lib/tendersApiHandlers';
import {
  handlePhase12Get,
  handlePhase12JsonPost,
  handlePhase12MultipartPost,
} from '@/lib/phase12ApiHandlers';
import { handleWmsGet, handleWmsPost } from '@/lib/wmsApiHandlers';
import {
  handleAccountingGet,
  handleAccountingPatch,
  handleAccountingPost,
  hasAccountingReadRole,
} from '@/lib/accountingApiHandlers';
import { isWave13FastApiProxyPath, proxyWave13ToFastApi } from '@/lib/waveBffProxy';
import {
  handlePlatformGet,
  handlePlatformJsonPost,
  handlePlatformSpecialPost,
} from '@/lib/monetizationCmsHandlers';
import {
  clearFailedLoginAttempts,
  getMonetizationCmsStore,
  readIdempotencyCache,
  readValidatedCmsImage,
  recordFailedLoginAttempt,
  resolveTenantFeeSchedule,
  resolveTenantTruckQuota,
  writeIdempotencyCache,
} from '@/lib/monetizationCmsStore';
import { appendAdminAuditLog } from '@/lib/adminStore';
import { extractClientIp, requirePlatformAdminAccess } from '@/lib/adminRbac';
import {
  markTruckDeleted,
  persistPartnerLead,
  persistTruckOwnershipClaim,
  persistTruckProfileOverride,
} from '@/lib/enterprisePersistence';
import {
  deleteTruckInSqlite,
  newSqliteUuid,
  persistDriverAndTruck,
  persistFleetTruckUpsert,
  persistPartnerInquiryUpsert,
  persistRegisteredTenantAndUser,
  persistUserLastLogin,
  persistUserPasswordReset,
  persistUserProfileUpdate,
  reassignTruckTenantInSqlite,
  updateTruckIdentityInSqlite,
  verifySqliteUserPassword,
} from '@/lib/sqlitePersistence';
import {
  runMultiEntitySearch,
  type MultiEntityScope,
  type SearchCapabilityFilter,
  type SearchSortOption,
} from '@/lib/multiEntitySearch';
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
  pgFetchAccountingOverview,
  pgFetchKybQueue,
  pgFetchTenantIsolatedData,
  pgPostAccountingJournal,
  pgRegisterTenant,
  pgUpdateTenantConfig,
  pgUpdateUserPasswordHash,
  pgVerifyUserPassword,
  pgWriteTenantEntity,
} from '@/lib/pgPlatformBridge';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

const SESSION_COOKIE_NAME = 'trucker_sid';

function isTwoFactorFeatureEnabled(): boolean {
  return (process.env.TRUCKER_ENABLE_2FA || '').trim().toLowerCase() === 'true';
}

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

function isHttpsRequest(req: NextRequest): boolean {
  const fwdProto = (req.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (fwdProto === 'https') return true;
  if (fwdProto === 'http') return false;
  return req.nextUrl.protocol === 'https:';
}

function getRequestHostname(req: NextRequest): string {
  return (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
}

function getSessionCookieDomain(_req: NextRequest): string | null {
  // Strict per-tenant host-only session cookies: NEVER set wildcard Domain=.trucker-ye.online
  // so cookies issued on unicef.trucker-ye.online can never be sent by browsers to ycg.trucker-ye.online.
  return null;
}

function resolveRequestHostTenantSlug(req: NextRequest): string {
  const host = getRequestHostname(req);
  if (host.endsWith('.trucker-ye.online')) {
    const sub = host.slice(0, -'.trucker-ye.online'.length);
    if (sub && sub !== 'www' && !sub.includes('.') && !isReservedSubdomain(sub)) {
      return normalizeSlug(sub);
    }
  }
  const subHeader = (req.headers.get('x-trucker-tenant-subdomain') || '').trim();
  if (subHeader && !isReservedSubdomain(subHeader)) {
    return normalizeSlug(subHeader);
  }
  return '';
}

function assertSessionMatchesRequestTenant(
  req: NextRequest,
  user: StoredUser
): NextResponse | null {
  const role = (user.role || '').toUpperCase();
  if (role === 'SUPER_ADMIN' || role === 'PLATFORM_OPS') {
    return null;
  }
  const hostSlug = resolveRequestHostTenantSlug(req);
  const headerSlug = normalizeSlug((req.headers.get('x-tenant-slug') || '').trim());
  const targetSlug = hostSlug || headerSlug;
  const userSlug = normalizeSlug(user.tenant_slug || '');
  if (targetSlug && (!userSlug || userSlug !== targetSlug)) {
    return NextResponse.json(
      {
        code: 'CROSS_TENANT_SESSION_MISMATCH',
        detail: `Forbidden: Session for "${userSlug || 'unknown'}" cannot be used on organization "${targetSlug}".`,
      },
      { status: 403 }
    );
  }
  return null;
}

function resolvePostAuthRedirect(req: NextRequest, user: StoredUser): string {
  const role = (user.role || '').toUpperCase();
  const slug = normalizeSlug(user.tenant_slug || '');
  if (
    role === 'SUPER_ADMIN' ||
    role === 'PLATFORM_OPS' ||
    !slug ||
    slug === 'org-0ad023' ||
    isReservedSubdomain(slug)
  ) {
    return resolveRedirectPathForRole(user.active_role);
  }
  const host = getRequestHostname(req);
  if (host === `${slug}.trucker-ye.online`) {
    return '/portal';
  }
  // Keep same-origin relative redirect so strict host-only session cookies remain valid
  return `/${slug}/portal`;
}

function attachSessionCookie(req: NextRequest, res: NextResponse, token: string): NextResponse {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${60 * 60 * 24 * 7}`,
  ];
  const cookieDomain = getSessionCookieDomain(req);
  if (cookieDomain) {
    parts.push(`Domain=${cookieDomain}`);
  }
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.headers.append('Set-Cookie', parts.join('; '));
  return res;
}

function clearSessionCookie(req: NextRequest, res: NextResponse): NextResponse {
  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  // Clear host-only cookie
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${securePart}`
  );
  // Also purge any legacy wildcard .trucker-ye.online cookie
  const host = getRequestHostname(req);
  if (host === 'trucker-ye.online' || host.endsWith('.trucker-ye.online')) {
    res.headers.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Domain=.trucker-ye.online; HttpOnly; SameSite=Lax; Max-Age=0${securePart}`
    );
  }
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
    if (parsedOrigin.host === host) return true;
    const origHost = parsedOrigin.hostname.toLowerCase();
    const reqHost = host.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    // Strict per-tenant origin isolation: never treat sibling subdomains (unicef vs ycg) as same-origin
    return origHost === reqHost;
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

function countTenantActiveTrucks(
  store: ReturnType<typeof getStore>,
  tenantSlug: string,
  excludeTruckId?: string
): number {
  const normSlug = normalizeSlug(tenantSlug);
  return store.trucks.filter(
    (tr) =>
      !isSampleDemoTruck(tr) &&
      !tr.deleted &&
      !tr.archived &&
      tr.status !== 'ARCHIVED' &&
      normalizeSlug(tr.carrier_slug || '') === normSlug &&
      (!excludeTruckId || tr.id !== excludeTruckId)
  ).length;
}

function buildTruckQuotaLimitResponse(
  tenantSlug: string,
  activeCount: number,
  tenantType?: string | null,
  userRole?: string | null,
  activeRole?: string | null
): NextResponse | null {
  if (tenantType || userRole) {
    const access = resolveWorkspaceActionCapabilities(tenantType, userRole, activeRole);
    if (!access.canMutateFleet) {
      return NextResponse.json(
        {
          code: 'TENANT_TYPE_OR_ROLE_FLEET_FORBIDDEN',
          error: 'TENANT_TYPE_OR_ROLE_FLEET_FORBIDDEN',
          detail: `Forbidden: Tenant type ${access.canonicalType} with role ${access.roleClass} cannot register or manage commercial road trucks.`,
          detail_ar: `غير مصرح: فئة المؤسسة ${access.canonicalType} بالدور ${access.roleClass} لا تدعم تسجيل أو إدارة الشاحنات.`,
        },
        { status: 403 }
      );
    }
    if (!access.canSeeFleetQuotaMeters) {
      return null;
    }
  }
  const quota = resolveTenantTruckQuota(tenantSlug);
  if (quota.maxActiveTrucks !== -1 && activeCount >= quota.maxActiveTrucks) {
    return NextResponse.json(
      {
        code: 'FREE_PLAN_TRUCK_LIMIT_REACHED',
        error: 'FREE_PLAN_TRUCK_LIMIT_REACHED',
        detail:
          'Free tier includes 1 active truck. Upgrade to Fleet Pro to add truck #2 and scale toward 5+ certified trucks for UN/NGO tenders.',
        detail_ar:
          'الباقة المجانية تشمل شاحنة نشطة واحدة فقط. يرجى الترقية إلى باقة الأساطيل لإضافة الشاحنة 2 والتوسع نحو 5+ شاحنات معتمدة لمناقصات المنظمات.',
        active_trucks_count: activeCount,
        max_active_trucks: quota.maxActiveTrucks,
        tier_code: quota.tierCode,
        upgrade_url: quota.upgradeUrl,
      },
      { status: 402 }
    );
  }
  return null;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  if (isWave13FastApiProxyPath(path)) {
    return proxyWave13ToFastApi(req, path, {
      requestHostSlug: resolveRequestHostTenantSlug(req),
      sessionUser: getAuthenticatedUser(req),
    });
  }
  const route = path.join('/');
  const store = getStore();
  await syncMockStoreFromPostgresAsync(store);

  // Phase 5: Role-Enforced Multi-Tier Admin APIs (Fleet, Shipper, Platform, Super Admin)
  if (path[0] === 'admin' && path[1] !== 'kyb') {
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

  // End-to-End Customs Clearance & Licensed CUSTOMS_BROKER Queue
  if (path[0] === 'customs') {
    return handleCustomsGet(req, path);
  }

  // End-to-End Supply Chain & Procurement (PR -> RFQ/Bid -> PO/LTA -> GRN -> Settlement)
  if (path[0] === 'procurement') {
    return handleProcurementGet(req, path);
  }

  // End-to-End Tendering Portal & UN/NGO Tendering Control Panel (>= 5 Certified Trucks)
  if (path[0] === 'tenders') {
    return handleTendersGet(req, path);
  }

  // Phase 12: 10-Type Tenant Taxonomy, Global Air/Sea/Land Ports & Tender Doc Audit
  if (path[0] === 'phase12') {
    return handlePhase12Get(req, path);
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

  // Safe uploaded truck photo / compliance document serving
  if (path[0] === 'media' && path[1] === 'trucks' && path[2]) {
    const result = readValidatedTruckMedia(path[2]);
    if (!result.ok) {
      return NextResponse.json({ detail: 'Truck media file not found.' }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  // Safe uploaded eBOL/ePOD evidence & signature serving with nosniff header (authenticated + tenant-scoped)
  if (path[0] === 'media' && path[1] === 'docs' && path[2]) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    if (!isAdmin) {
      const targetName = decodeURIComponent(path[2]);
      const store = getStore();
      const doc = store.documents.find(
        (d) =>
          d.fileUrl.endsWith(`/${targetName}`) ||
          d.fileName === targetName
      );
      if (!doc) {
        return NextResponse.json({ detail: 'Document not found.' }, { status: 404 });
      }
      const shp = store.shipments.find((s) => s.id === doc.shipmentId);
      const userSlug = (authUser.tenant_slug || '').toLowerCase();
      const allowed = Boolean(
        shp &&
          ((userSlug && shp.shipperSlug?.toLowerCase() === userSlug) ||
            (userSlug && shp.assignedCarrierSlug?.toLowerCase() === userSlug) ||
            doc.uploadedByName === authUser.full_name_en ||
            doc.uploadedByName === authUser.full_name_ar)
      );
      if (!allowed) {
        return NextResponse.json(
          { detail: 'Forbidden: Document belongs to another tenant.' },
          { status: 403 }
        );
      }
    }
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

  // Authenticated session introspection (strictly bound to Host / tenant_slug)
  if (route === 'auth/me') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      if (req.nextUrl.searchParams.get('optional') === '1') {
        return NextResponse.json({ authenticated: false, user: null }, { status: 200 });
      }
      return NextResponse.json({ authenticated: false, detail: 'Not authenticated.' }, { status: 401 });
    }
    const mismatch = assertSessionMatchesRequestTenant(req, user);
    if (mismatch) return mismatch;
    return NextResponse.json({
      authenticated: true,
      user: sanitizeUser(user),
      session_scope: {
        tenant_id: user.tenant_id,
        tenant_slug: user.tenant_slug,
        tenant_type: user.tenant_type,
        role: user.role,
      },
      redirect_path: resolvePostAuthRedirect(req, user),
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
        group: spec.group,
        group_label_en: spec.groupLabelEn,
        group_label_ar: spec.groupLabelAr,
        rate_per_usd: store.fxRates[code] ?? spec.defaultRatePerUsd,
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

  if (route === 'tenant-portal/quota') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    const targetSlug = resolved.tenant?.slug || authUser.tenant_slug;
    if (!targetSlug) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === targetSlug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant access blocked.' }, { status: 403 });
    }
    const quota = resolveTenantTruckQuota(targetSlug);
    const activeCount = countTenantActiveTrucks(store, targetSlug);
    return NextResponse.json({
      tenant_slug: targetSlug,
      tier_code: quota.tierCode,
      tier_name_en: quota.tierNameEn,
      tier_name_ar: quota.tierNameAr,
      is_free_tier: quota.isFreeTier,
      active_trucks_count: activeCount,
      max_active_trucks: quota.maxActiveTrucks,
      limit_reached: quota.maxActiveTrucks !== -1 && activeCount >= quota.maxActiveTrucks,
      upgrade_url: quota.upgradeUrl,
    });
  }

  if (route === 'tenant-portal/kyb') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant access blocked.' }, { status: 403 });
    }
    const iso = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    const kybStatus = iso?.kyb_status || resolved.tenant.kyb_status || (resolved.tenant.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT');
    return NextResponse.json({
      tenant_slug: resolved.tenant.slug,
      tenant_type: resolved.tenant.tenant_type,
      kyc_verified: Boolean(iso?.kyc_verified ?? resolved.tenant.kyc_verified),
      kyb_status: kybStatus,
      kyb_dossier: iso?.kyb_dossier || resolved.tenant.kyb_dossier || { kyb_status: kybStatus, documents: [] },
      checklist: getKybDocumentChecklist(resolved.tenant.tenant_type),
    });
  }

  if (route === 'admin/kyb/queue') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    if (authUser.role !== 'SUPER_ADMIN' && authUser.role !== 'PLATFORM_OPS') {
      return NextResponse.json({ detail: 'Platform Admin privileges required.' }, { status: 403 });
    }
    const items = await pgFetchKybQueue();
    return NextResponse.json({ items });
  }

  if (route === 'tenant-portal/users') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant access blocked.' }, { status: 403 });
    }
    const iso = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    return NextResponse.json({
      tenant_slug: resolved.tenant.slug,
      db_name: iso?.db_name || resolved.dbRouting?.isolated_db_path || null,
      users: iso?.users || [],
    });
  }

  if (route === 'tenant-portal/public') {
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
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const iso = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    return NextResponse.json({
      resolvedBy: resolved.resolvedBy,
      dataSource: resolved.dataSource,
      tenant: {
        id: resolved.tenant.id,
        slug: resolved.tenant.slug,
        name_en: resolved.tenant.name_en,
        name_ar: resolved.tenant.name_ar,
        tenant_type: resolved.tenant.tenant_type,
        city_en: resolved.tenant.city_en,
        city_ar: resolved.tenant.city_ar,
        country_iso2: resolved.tenant.country_iso2,
        kyc_verified: resolved.tenant.kyc_verified,
        rating: resolved.tenant.rating,
        completed_trips: resolved.tenant.completed_trips,
        corridors_en: resolved.tenant.corridors_en,
        corridors_ar: resolved.tenant.corridors_ar,
        branding: resolved.tenant.branding,
        subdomain: resolved.tenant.subdomain || resolved.tenant.slug,
      },
      trucks: resolved.trucks.map((tr) => ({
        id: tr.id,
        slug: tr.slug,
        plate: tr.plate,
        model: tr.model,
        type: tr.type,
        payloadKg: tr.payloadKg,
        status: tr.status,
        gcc_cross_border_approved: tr.gcc_cross_border_approved,
        has_reefer_unit: tr.has_reefer_unit,
        rate: tr.rate,
        perKmRateCents: tr.perKmRateCents,
      })),
      isolated_db_active: iso?.source === 'ISOLATED_LOCAL_DB' || iso?.source === 'EXTERNAL_CUSTOM_SERVER_DB',
    });
  }

  if (route === 'tenant-portal/track') {
    const refQuery = (req.nextUrl.searchParams.get('ref') || '').trim().toUpperCase();
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug'),
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    if (!refQuery) {
      return NextResponse.json({ detail: 'Tracking reference or سند code is required.' }, { status: 400 });
    }
    const iso = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    const isoShipment = (iso?.shipments || []).find(
      (sh) => sh.reference_code.toUpperCase() === refQuery
    );
    if (isoShipment) {
      return NextResponse.json({
        found: true,
        kind: 'SHIPMENT',
        tenant_slug: resolved.tenant.slug,
        reference_code: isoShipment.reference_code,
        title_en: isoShipment.title_en,
        title_ar: isoShipment.title_ar,
        status: isoShipment.status,
        origin_en: isoShipment.origin_address_en,
        origin_ar: isoShipment.origin_address_ar,
        destination_en: isoShipment.destination_address_en,
        destination_ar: isoShipment.destination_address_ar,
        cargo_weight_kg: isoShipment.cargo_weight_kg,
        quoted_amount_cents: isoShipment.target_rate_cents,
        epod_verified: Boolean(isoShipment.proof_bundle),
        vouchers_count: Array.isArray(isoShipment.official_vouchers)
          ? isoShipment.official_vouchers.length
          : 0,
        proof_bundle: isoShipment.proof_bundle || null,
        official_vouchers: isoShipment.official_vouchers || [],
      });
    }
    const isoReq = (iso?.client_requests || []).find(
      (r) => r.reference_code.toUpperCase() === refQuery
    );
    if (isoReq) {
      return NextResponse.json({
        found: true,
        kind: 'CLIENT_REQUEST',
        tenant_slug: resolved.tenant.slug,
        reference_code: isoReq.reference_code,
        client_name: isoReq.client_name,
        status: isoReq.status,
        volume: isoReq.volume,
        notes: isoReq.notes,
        created_at: isoReq.created_at,
        epod_verified: false,
      });
    }
    const storeShipment = resolved.shipments.find(
      (sh) =>
        sh.ref.toUpperCase() === refQuery ||
        sh.slug.toUpperCase() === refQuery ||
        (sh.officialVouchers || []).some((v) => String(v.voucherNumber || '').toUpperCase() === refQuery)
    );
    if (storeShipment) {
      return NextResponse.json({
        found: true,
        kind: 'SHIPMENT',
        tenant_slug: resolved.tenant.slug,
        reference_code: storeShipment.ref,
        title_en: storeShipment.titleEn,
        title_ar: storeShipment.titleAr,
        status: storeShipment.status,
        origin_en: storeShipment.route,
        origin_ar: storeShipment.routeAr || storeShipment.route,
        destination_en: '',
        destination_ar: '',
        cargo_weight_kg: storeShipment.cargoWeightKg || 0,
        quoted_amount_cents: storeShipment.rate,
        epod_verified: Boolean(storeShipment.proofBundle),
        vouchers_count: Array.isArray(storeShipment.officialVouchers)
          ? storeShipment.officialVouchers.length
          : 0,
        proof_bundle: storeShipment.proofBundle || null,
        official_vouchers: storeShipment.officialVouchers || [],
      });
    }
    return NextResponse.json(
      { found: false, detail: 'No matching shipment, client request, or سند voucher found for this organization.' },
      { status: 404 }
    );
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

    const authUser = getAuthenticatedUser(req);
    const isAuthedForTenant = Boolean(
      authUser &&
        (authUser.role === 'SUPER_ADMIN' ||
          authUser.role === 'PLATFORM_OPS' ||
          authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase())
    );
    const diagnostics = isAuthedForTenant ? getTenantIsolatedDbDiagnostics(resolved.tenant.slug) : null;
    const publicDbRouting = isAuthedForTenant
      ? resolved.dbRouting
      : resolved.dbRouting
        ? {
            ...resolved.dbRouting,
            isolated_db_path: undefined,
            external_dsn_masked: undefined,
            last_health_message: undefined,
          }
        : null;
    const publicTenant = isAuthedForTenant
      ? resolved.tenant
      : {
          ...resolved.tenant,
          contact_phone: '',
          db_routing: publicDbRouting || undefined,
        };
    return NextResponse.json({
      resolvedBy: resolved.resolvedBy,
      hostMode: resolved.hostContext.kind,
      tenant: publicTenant,
      homeConfig: resolved.homeConfig,
      dbRouting: publicDbRouting,
      dataSource: resolved.dataSource,
      trucks: isAuthedForTenant ? resolved.trucks : [],
      shipments: isAuthedForTenant ? resolved.shipments : [],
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
    const authUser = getAuthenticatedUser(req);
    const sanitizePublicTruck = (tr: (typeof store.trucks)[number]) =>
      authUser
        ? tr
        : {
            ...tr,
            plate: '',
            driver: '',
            license: '',
          };
    const explicitTenantSlug =
      req.nextUrl.searchParams.get('tenant_slug') || req.headers.get('x-tenant-slug');
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      previewSubdomain: req.nextUrl.searchParams.get('subdomain'),
      explicitSlug: explicitTenantSlug,
    });

    const splitMarketEntities = (
      truckList: typeof store.trucks,
      shipmentList: typeof store.shipments
    ) => {
      const sanitizedTrucks = truckList.map((tr) => ({
        ...sanitizePublicTruck(tr),
        isSampleDemo: isSampleDemoTruck(tr),
      }));
      const taggedShipments = shipmentList.map((sh) => ({
        ...sh,
        isSampleDemo: isSampleDemoShipment(sh),
      }));
      const realTrucks = sanitizedTrucks.filter(
        (tr) => !tr.isSampleDemo && !tr.deleted && !tr.archived
      );
      const sampleTrucks = sanitizedTrucks.filter((tr) => tr.isSampleDemo);
      const realShipments = taggedShipments.filter(
        (sh) => !sh.isSampleDemo && !sh.deleted && !sh.archived
      );
      const sampleShipments = taggedShipments.filter((sh) => sh.isSampleDemo);
      return {
        trucks: sanitizedTrucks,
        shipments: taggedShipments,
        realTrucks,
        realShipments,
        sampleTrucks,
        sampleShipments,
        counts: {
          realTrucks: realTrucks.length,
          realShipments: realShipments.length,
          sampleTrucks: sampleTrucks.length,
          sampleShipments: sampleShipments.length,
        },
      };
    };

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
      const partitioned = splitMarketEntities(resolved.trucks, resolved.shipments);
      return NextResponse.json({
        ...partitioned,
        hubs: REGIONAL_HUBS,
        tenants: [
          authUser
            ? resolved.tenant
            : { ...resolved.tenant, contact_phone: '' },
        ],
        negotiations: authUser
          ? store.negotiations.filter(
              (n) => tenantTargetIds.has(n.targetId) || tenantTargetSlugs.has(n.targetSlug)
            )
          : [],
        fxRates: store.fxRates,
        tenantScope: {
          slug: resolved.tenant.slug,
          resolvedBy: resolved.resolvedBy,
          dataSource: resolved.dataSource,
          dbRouting: authUser ? resolved.dbRouting : null,
        },
      });
    }

    const partitioned = splitMarketEntities(store.trucks, store.shipments);
    return NextResponse.json({
      ...partitioned,
      hubs: REGIONAL_HUBS,
      tenants: authUser
        ? store.tenants
        : store.tenants.map((tn) => ({ ...tn, contact_phone: '' })),
      negotiations: authUser ? store.negotiations : [],
      fxRates: store.fxRates,
    });
  }

  if (route === 'marketplace/negotiations') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isGlobal = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const mySlug = (authUser.tenant_slug || '').toLowerCase();
    const realNegotiations = store.negotiations.filter((n) => {
      if (isSampleDemoTruck({ id: n.targetId }) || isSampleDemoShipment({ id: n.targetId })) {
        return false;
      }
      if (isGlobal) return true;
      const targetTruck = store.trucks.find((tr) => tr.id === n.targetId || tr.slug === n.targetSlug);
      const targetShipment = store.shipments.find((sh) => sh.id === n.targetId || sh.slug === n.targetSlug);
      return (
        (n.proposerName && authUser.full_name_en && n.proposerName === authUser.full_name_en) ||
        (n.proposerPhone && authUser.phone && n.proposerPhone === authUser.phone) ||
        (targetTruck && (targetTruck.carrier_slug || '').toLowerCase() === mySlug) ||
        (targetShipment &&
          ((targetShipment.shipperSlug || '').toLowerCase() === mySlug ||
            (targetShipment.assignedCarrierSlug || '').toLowerCase() === mySlug))
      );
    });
    return NextResponse.json(realNegotiations);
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
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Authentication required to view registered fleet units.' },
        { status: 401 }
      );
    }
    const isGlobal = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const requestedSlug = req.nextUrl.searchParams.get('carrier_slug')?.trim().toLowerCase();
    const excludeArchived = req.nextUrl.searchParams.get('exclude_archived') === 'true';
    const isCarrierOnly =
      !isGlobal &&
      (authUser.tenant_type === 'CARRIER' || authUser.role === 'CARRIER_ADMIN' || authUser.role === 'DRIVER');
    if (isCarrierOnly && requestedSlug && requestedSlug !== authUser.tenant_slug.toLowerCase()) {
      return NextResponse.json(
        { detail: 'Forbidden: Cross-tenant fleet listing is blocked.' },
        { status: 403 }
      );
    }
    const effectiveSlug = isCarrierOnly ? authUser.tenant_slug.toLowerCase() : requestedSlug;
    // Strip mockStore sample/demo trucks & deleted units from authenticated portals
    const realUnits = store.trucks.filter(
      (tr) => !isSampleDemoTruck(tr) && !tr.deleted && (!excludeArchived || !tr.archived)
    );
    const list = effectiveSlug
      ? realUnits.filter((tr) => tr.carrier_slug?.toLowerCase() === effectiveSlug)
      : realUnits;
    return NextResponse.json(list);
  }

  if (route === 'fleet/rentals') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isGlobal = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const mySlug = (authUser.tenant_slug || '').toLowerCase();
    const realRentals = store.rentals.filter((r) => {
      if (r.id === 'rnt-201' || isSampleDemoTruck({ id: r.truckId })) return false;
      if (isGlobal) return true;
      return (
        (r.carrierSlug || '').toLowerCase() === mySlug ||
        (r.shipperSlug || '').toLowerCase() === mySlug
      );
    });
    return NextResponse.json(realRentals);
  }

  if (route === 'fleet/bids') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isGlobal = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const mySlug = (authUser.tenant_slug || '').toLowerCase();
    const seededBidIds = new Set(['bid-101', 'bid-102', 'bid-103']);
    const realBids = store.bids.filter((bid) => {
      if (
        seededBidIds.has(bid.id) ||
        isSampleDemoShipment({ id: bid.shipmentId }) ||
        isSampleDemoTruck({ id: bid.truckId })
      ) {
        return false;
      }
      if (isGlobal) return true;
      const sh = store.shipments.find((s) => s.id === bid.shipmentId);
      return (
        (bid.carrierSlug || '').toLowerCase() === mySlug ||
        (sh?.shipperSlug || '').toLowerCase() === mySlug
      );
    });
    const enriched = realBids.map((bid) => {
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
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const isGlobal = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const mySlug = (authUser.tenant_slug || '').toLowerCase();
    const shipperSlug = req.nextUrl.searchParams.get('shipper_slug')?.trim().toLowerCase();
    const carrierSlug = req.nextUrl.searchParams.get('carrier_slug')?.trim().toLowerCase();
    // Never return mockStore sample/demo shipments inside authenticated portals
    let list = store.shipments.filter((sh) => !isSampleDemoShipment(sh) && !sh.deleted);
    if (!isGlobal) {
      const isCarrierSide =
        authUser.tenant_type === 'CARRIER' ||
        authUser.role === 'CARRIER_ADMIN' ||
        authUser.role === 'DRIVER';
      if (isCarrierSide) {
        // Carriers see real open loads they can bid on + loads assigned to their own fleet
        list = list.filter(
          (sh) =>
            !sh.archived &&
            (sh.status === 'OPEN_FOR_BIDS' ||
              sh.status === 'PUBLISHED' ||
              (sh.assignedCarrierSlug || '').toLowerCase() === mySlug)
        );
      } else {
        // Shippers, NGOs, Brokers, Warehouses see their own tenant's real shipments
        list = list.filter(
          (sh) =>
            (sh.shipperSlug || '').toLowerCase() === mySlug ||
            (sh.assignedCarrierSlug || '').toLowerCase() === mySlug ||
            (sh.customs_clearance?.assigned_broker_tenant_slug || '').toLowerCase() === mySlug
        );
      }
    }
    if (shipperSlug) {
      list = list.filter((s) => s.shipperSlug?.toLowerCase() === shipperSlug);
    }
    if (carrierSlug) {
      list = list.filter((s) => s.assignedCarrierSlug?.toLowerCase() === carrierSlug);
    }
    return NextResponse.json(list);
  }

  if (path[0] === 'shipments' && path[1] && path[2] === 'expenses' && path.length === 3) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to inspect shipment expenses.' }, { status: 401 });
    }
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    const vouchers = shipment.officialVouchers || [];
    const standbyLogs = shipment.standbyLogs || [];
    const proofBundle = evaluateProofBundle(shipment.proofBundle);
    const summary = calculateShipmentExpenseSettlement(shipment.rate, vouchers, standbyLogs, proofBundle);
    return NextResponse.json({
      shipmentId: shipment.id,
      ref: shipment.ref,
      baseFreightCents: shipment.rate,
      officialVouchers: vouchers,
      standbyLogs,
      proofBundle,
      summary,
    });
  }

  if (path[0] === 'shipments' && path[1] && path.length === 2) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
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
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Authentication required to access live telemetry control tower.' },
        { status: 401 }
      );
    }
    const isAuthenticated = true;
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

    const isGlobalControl = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const myControlSlug = (authUser.tenant_slug || '').toLowerCase();
    const units = store.trucks
      .filter((tr) => !isSampleDemoTruck(tr) && !tr.deleted && !tr.archived)
      .filter((tr) => {
        if (isGlobalControl) return true;
        if ((tr.carrier_slug || '').toLowerCase() === myControlSlug) return true;
        const linked = store.shipments.find(
          (sh) =>
            !isSampleDemoShipment(sh) &&
            !activeTerminalStatuses.has(sh.status) &&
            (sh.assignedTruckId === tr.id ||
              (tr.assignedShipmentRef && sh.ref === tr.assignedShipmentRef))
        );
        return Boolean(linked && (linked.shipperSlug || '').toLowerCase() === myControlSlug);
      })
      .map((tr) => {
        const linkedShipment = store.shipments.find(
          (sh) =>
            !isSampleDemoShipment(sh) &&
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

  if (
    route === 'accounting/overview' ||
    route === 'accounting/chart-of-accounts' ||
    route === 'accounting/trial-balance' ||
    route === 'accounting/income-statement' ||
    route === 'accounting/audit-logs' ||
    route === 'accounting/policies/approval' ||
    route === 'accounting/journals/pending-approval' ||
    /^accounting\/journals\/[0-9a-f-]{36}$/i.test(route) ||
    route.startsWith('accounting/ar/') ||
    route.startsWith('accounting/ap/') ||
    route.startsWith('accounting/bank/') ||
    route.startsWith('accounting/fx/') ||
    route.startsWith('accounting/tax/') ||
    route.startsWith('accounting/close/') ||
    route.startsWith('accounting/reports/') ||
    route.startsWith('accounting/statements/') ||
    route.startsWith('accounting/reconciliation/') ||
    route === 'accounting/recurring-schedules' ||
    route.startsWith('accounting/recurring-schedules/') ||
    route === 'accounting/payment-gateways' ||
    route.startsWith('accounting/payment-gateways/') ||
    route === 'accounting/cost-centers' ||
    route.startsWith('accounting/cost-centers/') ||
    route === 'accounting/budgets' ||
    route.startsWith('accounting/budgets/') ||
    route === 'accounting/assets' ||
    route.startsWith('accounting/assets/') ||
    route.startsWith('accounting/consolidation/') ||
    route.startsWith('accounting/outbox/')
  ) {
    return handleAccountingGet(req, path);
  }

  if (route === 'accounting/journals') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Authentication required to inspect accounting journals.' },
        { status: 401 }
      );
    }
    if (!hasAccountingReadRole(authUser.role)) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${authUser.role}' cannot inspect accounting journals.` },
        { status: 403 }
      );
    }
    const isSuper = authUser.role === 'SUPER_ADMIN';
    const pg = await pgFetchAccountingOverview({
      tenantId: isSuper ? null : authUser.tenant_id,
      tenantSlug: isSuper ? null : authUser.tenant_slug,
      limit: 100,
    });
    if (!pg.ok) {
      return NextResponse.json({ detail: pg.detail }, { status: pg.status });
    }
    return NextResponse.json({
      journals: pg.data.journals,
      totals: {
        totalDebitCents: pg.data.totals.totalDebitCents,
        totalCreditCents: pg.data.totals.totalCreditCents,
        imbalanceCents: pg.data.totals.imbalanceCents,
        allBalanced: pg.data.totals.isBalanced,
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

  if (route === 'fleet/claim-lookup') {
    const sp = req.nextUrl.searchParams;
    const rawPlate = (sp.get('plate') || sp.get('q') || '').trim();
    const rawId = (sp.get('truck_id') || '').trim();
    const plateKey = normalizePlateKey(rawPlate);
    if (!plateKey && !rawId) {
      return NextResponse.json(
        { found: false, detail: 'Provide a plate number or truck_id to look up.' },
        { status: 400 }
      );
    }
    const truck = store.trucks.find((tr) => {
      if (isSampleDemoTruck(tr)) return false;
      if (rawId && (tr.id === rawId || tr.slug === rawId)) return true;
      if (!plateKey) return false;
      const trKey = normalizePlateKey(tr.plate);
      return trKey === plateKey || trKey.includes(plateKey) || normalizeSlug(tr.slug) === normalizeSlug(rawPlate);
    });
    if (!truck) {
      return NextResponse.json({ found: false }, { status: 200 });
    }
    const isUnclaimed =
      truck.unclaimedLegacy === true ||
      (!truck.claimedAt && SEEDED_PLACEHOLDER_TENANT_SLUGS.has((truck.carrier_slug || '').toLowerCase()));
    return NextResponse.json({
      found: true,
      truckId: truck.id,
      slug: truck.slug,
      plate: truck.plate,
      model: truck.model,
      type: truck.type,
      status: truck.status,
      isSampleDemo: false,
      unclaimedLegacy: isUnclaimed,
      alreadyClaimed: !isUnclaimed,
      carrierNameEn: truck.carrier_name_en || '',
      carrierNameAr: truck.carrier_name_ar || '',
    });
  }

  if (route === 'search/omni' || route === 'search/multi') {
    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') || '').trim();
    const hubCode = (sp.get('hub_code') || '').trim().toUpperCase();
    const countryParam = (sp.get('country') || 'ALL').trim().toUpperCase();
    const categoryParam = (sp.get('hub_category') || sp.get('category') || 'ALL').trim().toUpperCase();
    const radiusKm = Number(sp.get('radius_km') || '5000') || 5000;
    const entityParam = (sp.get('entity') || 'all').trim().toLowerCase();
    const pricingMode = (sp.get('pricing_mode') || 'ALL').trim().toUpperCase();
    const currencyParam = (sp.get('currency') || 'ALL').trim().toUpperCase();
    const equipmentParam = (sp.get('equipment') || 'ALL').trim().toUpperCase();
    const capabilityParam = (sp.get('capability') || 'ALL').trim().toLowerCase();
    const sortParam = (sp.get('sort') || 'relevance').trim().toLowerCase();
    const realOnly = sp.get('real_only') === '1' || sp.get('real_only') === 'true';

    const validCountries = new Set(['YE', 'SA', 'AE', 'OM', 'KW', 'QA', 'BH']);
    const validCategories = new Set([
      'SEAPORT',
      'LAND_BORDER',
      'DRY_PORT',
      'INDUSTRIAL_CITY',
      'GOVERNORATE_CAPITAL',
      'COMMERCIAL_HUB',
    ]);
    const validEntities = new Set(['all', 'trucks', 'shipments', 'organizations', 'portals', 'corridors']);
    const validCapabilities = new Set([
      'ALL',
      'standby_24h',
      'sanad_fees',
      'ngo_5_trucks',
      'gcc_approved',
      'unclaimed_legacy',
    ]);
    const validSorts = new Set(['relevance', 'rate_asc', 'rate_desc', 'weight_desc']);

    const authUser = getAuthenticatedUser(req);
    const result = runMultiEntitySearch({
      q,
      entity: (validEntities.has(entityParam) ? entityParam : 'all') as MultiEntityScope,
      hubCode: hubCode || undefined,
      country: validCountries.has(countryParam) ? (countryParam as GccYemenCountryIso2) : 'ALL',
      hubCategory: validCategories.has(categoryParam) ? (categoryParam as HubCategory) : 'ALL',
      radiusKm,
      equipment: equipmentParam,
      pricingMode,
      currency: currencyParam,
      capability: (validCapabilities.has(capabilityParam) ? capabilityParam : 'ALL') as SearchCapabilityFilter,
      realOnly,
      sort: (validSorts.has(sortParam) ? sortParam : 'relevance') as SearchSortOption,
      authenticated: Boolean(authUser),
      trucks: store.trucks,
      shipments: store.shipments,
      tenants: store.tenants,
    });

    return NextResponse.json(result);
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
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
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

  // Wave 1-3 FastAPI BFF proxy (ZATCA, vouchers, custom-fields, weighbridge, HRMS, passkeys)
  if (isWave13FastApiProxyPath(path)) {
    return proxyWave13ToFastApi(req, path, {
      requestHostSlug: resolveRequestHostTenantSlug(req),
      sessionUser: getAuthenticatedUser(req),
    });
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

  // Authenticated Tenant KYB Legal / Official Document Upload (multipart/form-data OR JSON)
  if (route === 'tenant-portal/kyb/document') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    let docType = '';
    let docNumber = '';
    let issuingAuthority = '';
    let issueDate = '';
    let expiryDate = '';
    let fileUrl = '';
    let fileName = '';
    let explicitSlug = '';
    try {
      if (contentType.includes('multipart/form-data')) {
        const fd = await req.formData();
        explicitSlug = String(fd.get('tenant_slug') || '').trim();
        docType = String(fd.get('doc_type') || '').trim().toUpperCase();
        docNumber = String(fd.get('document_number') || '').trim();
        issuingAuthority = String(fd.get('issuing_authority') || '').trim();
        issueDate = String(fd.get('issue_date') || '').trim();
        expiryDate = String(fd.get('expiry_date') || '').trim();
        const fileEntry = fd.get('file') ?? fd.get('document');
        if (fileEntry && typeof fileEntry !== 'string') {
          const buf = Buffer.from(await fileEntry.arrayBuffer());
          const saved = saveValidatedTruckMedia(buf, fileEntry.type || '');
          if (!saved.ok) {
            return NextResponse.json({ detail: saved.detail }, { status: 400 });
          }
          fileUrl = `/api/v2/media/trucks/${saved.fileName}`;
          fileName = fileEntry.name || saved.fileName;
        }
      } else {
        const jsonBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        explicitSlug = String(jsonBody.tenant_slug || '').trim();
        docType = String(jsonBody.doc_type || '').trim().toUpperCase();
        docNumber = String(jsonBody.document_number || '').trim();
        issuingAuthority = String(jsonBody.issuing_authority || '').trim();
        issueDate = String(jsonBody.issue_date || '').trim();
        expiryDate = String(jsonBody.expiry_date || '').trim();
        fileUrl = String(jsonBody.file_url || '').trim();
        fileName = String(jsonBody.file_name || '').trim();
      }
    } catch {
      return NextResponse.json({ detail: 'Invalid KYB document payload.' }, { status: 400 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug: explicitSlug || req.headers.get('x-tenant-slug') || authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant KYB modification forbidden.' }, { status: 403 });
    }
    if (!docType || !docNumber) {
      return NextResponse.json({ detail: 'Document type and license/certificate number are required.' }, { status: 400 });
    }
    const docId = newSqliteUuid();
    const ok = await pgWriteTenantEntity(resolved.tenant.slug, 'kyb_document', {
      id: docId,
      doc_type: docType,
      document_number: docNumber,
      issuing_authority: issuingAuthority || 'Official Authority',
      issue_date: issueDate || undefined,
      expiry_date: expiryDate || undefined,
      file_url: fileUrl,
      file_name: fileName || undefined,
    });
    const refreshed = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    return NextResponse.json(
      {
        ok,
        document_id: docId,
        file_url: fileUrl,
        kyb_dossier: refreshed?.kyb_dossier || null,
      },
      { status: 201 }
    );
  }

  // Authenticated Tenant Organization Logo Upload (multipart/form-data)
  if (route === 'tenant-portal/logo') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    try {
      const formData = await req.formData();
      const file = formData.get('file') ?? formData.get('logo');
      const formSlug = String(formData.get('tenant_slug') || '').trim();
      const resolved = await resolveTenantContextAsync({
        host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
        customDomainHeader: req.headers.get('x-trucker-custom-domain'),
        subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
        explicitSlug: formSlug || req.headers.get('x-tenant-slug') || authUser.tenant_slug,
      });
      if (!resolved.tenant) {
        return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
      }
      const isAllowed =
        authUser.role === 'SUPER_ADMIN' ||
        authUser.role === 'PLATFORM_OPS' ||
        authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
      if (!isAllowed) {
        return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
      }
      if (!file || typeof file === 'string') {
        return NextResponse.json({ detail: 'No logo file attached.' }, { status: 400 });
      }
      const saved = saveValidatedAvatar(Buffer.from(await file.arrayBuffer()), file.type || '');
      if (!saved.ok) {
        return NextResponse.json({ detail: saved.detail }, { status: 400 });
      }
      const logoUrl = `/api/v2/media/avatars/${saved.fileName}`;
      await pgWriteTenantEntity(resolved.tenant.slug, 'tenant_profile', { logo_url: logoUrl });
      const memTenant = store.tenants.find(
        (tn) => normalizeSlug(tn.slug) === normalizeSlug(resolved.tenant!.slug)
      );
      if (memTenant) {
        memTenant.branding = { ...(memTenant.branding || { primary_color: '#d97706', accent_color: '#10b981', logo_initials: memTenant.name_en.slice(0, 2).toUpperCase() }), logo_url: logoUrl };
      }
      return NextResponse.json({ ok: true, logo_url: logoUrl, tenant_slug: resolved.tenant.slug });
    } catch {
      return NextResponse.json({ detail: 'Invalid logo upload payload.' }, { status: 400 });
    }
  }

  // Authenticated Truck Photo / Compliance Document Upload (multipart/form-data OR JSON base64)
  if (path[0] === 'fleet' && path[1] === 'units' && path[2] && path[3] === 'media' && path.length === 4) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to upload truck media.' }, { status: 401 });
    }
    const truck = store.trucks.find((tr) => tr.id === path[2] || tr.slug === path[2]);
    if (!truck) {
      return NextResponse.json({ detail: 'Truck unit not found.' }, { status: 404 });
    }
    if (isSampleDemoTruck(truck)) {
      return NextResponse.json(
        { error: 'SAMPLE_LISTING_READ_ONLY', detail: 'Sample showcase trucks cannot be modified.' },
        { status: 400 }
      );
    }
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const isOwner =
      (truck.carrier_slug || '').toLowerCase() === (authUser.tenant_slug || '').toLowerCase();
    if (!isAdmin && !isOwner) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the truck owner or platform admin can manage truck media.' },
        { status: 403 }
      );
    }

    const validMediaCats: TruckMediaCategory[] = [
      'PHOTO',
      'PLATE',
      'DOCUMENT',
      'INSURANCE',
      'REGISTRATION',
    ];
    let fileBuffer: Buffer | null = null;
    let declaredMime = '';
    let rawCat = 'PHOTO';
    let label = '';
    let isPrimary = false;

    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    try {
      if (contentType.includes('multipart/form-data')) {
        const formData = await req.formData();
        const fileEntry = formData.get('file') ?? formData.get('photo');
        if (!fileEntry || typeof fileEntry === 'string') {
          return NextResponse.json({ detail: 'No media file attached.' }, { status: 400 });
        }
        fileBuffer = Buffer.from(await fileEntry.arrayBuffer());
        declaredMime = fileEntry.type || '';
        rawCat = String(formData.get('category') || 'PHOTO').toUpperCase();
        label = String(formData.get('label') || fileEntry.name || '').trim().slice(0, 120);
        const rawPrimary = String(formData.get('is_primary') || '').toLowerCase();
        isPrimary = rawPrimary === 'true' || rawPrimary === '1';
      } else {
        const jsonBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        const rawData = String(jsonBody.data_url || jsonBody.base64 || '').trim();
        if (!rawData) {
          return NextResponse.json(
            { detail: 'Expected multipart file or JSON data_url/base64 payload.' },
            { status: 400 }
          );
        }
        const dataUrlMatch = /^data:([^;]+);base64,(.+)$/i.exec(rawData);
        if (dataUrlMatch) {
          declaredMime = dataUrlMatch[1];
          fileBuffer = Buffer.from(dataUrlMatch[2], 'base64');
        } else {
          declaredMime = String(jsonBody.mime_type || '');
          fileBuffer = Buffer.from(rawData, 'base64');
        }
        rawCat = String(jsonBody.category || 'PHOTO').toUpperCase();
        label = String(jsonBody.label || jsonBody.file_name || '').trim().slice(0, 120);
        isPrimary = Boolean(jsonBody.is_primary);
      }
    } catch {
      return NextResponse.json({ detail: 'Failed to parse truck media upload.' }, { status: 400 });
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return NextResponse.json({ detail: 'Empty truck media payload.' }, { status: 400 });
    }

    const saved = saveValidatedTruckMedia(fileBuffer, declaredMime);
    if (!saved.ok) {
      return NextResponse.json({ detail: saved.detail }, { status: 400 });
    }

    const category: TruckMediaCategory = validMediaCats.includes(rawCat as TruckMediaCategory)
      ? (rawCat as TruckMediaCategory)
      : 'PHOTO';
    const isImage = saved.mimeType.startsWith('image/');
    const existingRich: TruckRichProfile = { ...(truck.richProfile || {}) };
    const existingMedia: TruckMediaItem[] = Array.isArray(existingRich.media)
      ? [...existingRich.media]
      : [];
    const shouldBePrimary =
      isImage && (isPrimary || !existingRich.primary_photo_url);

    if (shouldBePrimary) {
      for (const m of existingMedia) {
        m.isPrimary = false;
      }
    }

    const newItem: TruckMediaItem = {
      id: `tm_${crypto.randomBytes(8).toString('hex')}`,
      url: saved.fileUrl,
      category,
      label: label || (category === 'PHOTO' ? 'Truck Photo' : category),
      fileName: saved.fileName,
      mimeType: saved.mimeType,
      sizeBytes: saved.sizeBytes,
      uploadedAt: new Date().toISOString(),
      isPrimary: shouldBePrimary,
    };
    existingMedia.unshift(newItem);

    const photoUrls = existingMedia
      .filter((m) => m.mimeType.startsWith('image/'))
      .map((m) => m.url);
    const primaryPhotoUrl = shouldBePrimary
      ? saved.fileUrl
      : existingRich.primary_photo_url || photoUrls[0];

    const nextRich: TruckRichProfile = {
      ...existingRich,
      media: existingMedia,
      photo_urls: photoUrls,
      primary_photo_url: primaryPhotoUrl,
    };
    truck.richProfile = nextRich;
    if (primaryPhotoUrl) {
      truck.imageUrl = primaryPhotoUrl;
    }

    persistTruckProfileOverride(truck.id, { richProfile: nextRich });
    return NextResponse.json({ media_item: newItem, truck }, { status: 201 });
  }

  // Multipart eBOL / ePOD document & digital signature upload handler (before JSON parsing)
  if (path[0] === 'shipments' && path[1] && path[2] === 'documents') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to upload shipment documents.' }, { status: 401 });
    }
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
        'DELIVERY_NOTE',
        'SIGNED_WAYBILL',
        'OFFICIAL_VOUCHER_SANAD',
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

      if (category === 'DELIVERY_NOTE' || category === 'EPOD' || category === 'SIGNED_WAYBILL') {
        const curBundle = shipment.proofBundle || { isComplete: false };
        const patch: Partial<ShipmentProofBundle> = { ...curBundle };
        if (category === 'DELIVERY_NOTE') {
          patch.deliveryNoteUrl = primaryUrl;
          patch.deliveryNoteRef = notes || primaryFileName;
        } else if (category === 'EPOD') {
          patch.epodUrl = primaryUrl;
          patch.epodRef = notes || primaryFileName;
          if (signerName) patch.epodSignerName = signerName;
        } else if (category === 'SIGNED_WAYBILL') {
          patch.signedWaybillUrl = primaryUrl;
          patch.signedWaybillRef = notes || primaryFileName;
        }
        shipment.proofBundle = evaluateProofBundle(patch);
        await pgWriteTenantEntity(shipment.shipperSlug || actor.tenantSlug || 'trucker-ye', 'shipment', {
          id: shipment.id,
          reference_code: shipment.ref,
          title_en: shipment.titleEn,
          title_ar: shipment.titleAr,
          origin_hub_code: shipment.originHubCode || 'YE-HOD',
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
          proof_bundle: shipment.proofBundle,
        });
      }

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
        recipientTenantSlug: shipment.shipperSlug || shipment.assignedCarrierSlug,
        recipientRoleScope: 'ALL',
        idempotencyKey: `doc-upload:${shipment.id}:${category}:${primaryFileName}`,
        category: 'EPOD_SIGNED',
        priority: category === 'EPOD' || category === 'DAMAGE_CLAIM' ? 'HIGH' : 'NORMAL',
        titleEn: `${category.replace('_', ' ')} Uploaded — ${shipment.ref}`,
        titleAr: `تم رفع مستند ${category.replace('_', ' ')} — ${shipment.ref}`,
        bodyEn: `${actor.name} attached ${primaryFileName}${signerName ? ` (signed by ${signerName})` : ''}.`,
        bodyAr: `أرفق ${actor.name} المستند ${primaryFileName}${signerName ? ` (بتوقيع ${signerName})` : ''}.`,
        deepLink: `/shipments/${shipment.id}?section=vault#operation-comms-hub`,
        operationId: shipment.id,
        source: {
          href: `/shipments/${shipment.id}?section=vault#operation-comms-hub`,
          portal: 'shipments',
          section: 'vault',
          entityType: 'SHIPMENT_DOCUMENT',
          entityId: shipment.id,
          operationId: shipment.id,
          labelEn: `Media Vault · ${shipment.ref}`,
          labelAr: `خزنة المستندات · ${shipment.ref}`,
        },
        channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
        whatsappPhone: shipment.contactPhone,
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

  // Phase 12 Multipart .xlsx Import (Freight Manifest & Rate Card)
  if (path[0] === 'phase12' && path[1] === 'import') {
    const mpRes = await handlePhase12MultipartPost(req, path);
    if (mpRes) return mpRes;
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
  if (path[0] === 'admin' && path[1] !== 'kyb') {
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
    route === 'accounting/journals/draft' ||
    /^accounting\/journals\/[0-9a-f-]{36}\/(submit|approve|reject|reverse)$/i.test(route) ||
    route === 'accounting/actions' ||
    route === 'accounting/policies/approval' ||
    route === 'accounting/recurring-schedules' ||
    route.startsWith('accounting/recurring-schedules/') ||
    route === 'accounting/payment-gateways' ||
    route.startsWith('accounting/payment-gateways/') ||
    route.startsWith('accounting/ar/') ||
    route.startsWith('accounting/ap/') ||
    route.startsWith('accounting/bank/') ||
    route.startsWith('accounting/fx/') ||
    route.startsWith('accounting/tax/') ||
    route.startsWith('accounting/close/') ||
    route === 'accounting/cost-centers' ||
    route.startsWith('accounting/cost-centers/') ||
    route === 'accounting/budgets' ||
    route.startsWith('accounting/budgets/') ||
    route === 'accounting/assets' ||
    route.startsWith('accounting/assets/') ||
    route.startsWith('accounting/consolidation/') ||
    route.startsWith('accounting/outbox/')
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
  // End-to-End Customs Clearance & Licensed CUSTOMS_BROKER Mutations
  // ==========================================================================
  if (path[0] === 'customs') {
    return withIdempotency(handleCustomsPost(req, path, body));
  }

  // ==========================================================================
  // End-to-End Supply Chain & Procurement Mutations
  // ==========================================================================
  if (path[0] === 'procurement') {
    return withIdempotency(handleProcurementPost(req, path, body));
  }

  // ==========================================================================
  // End-to-End Tendering Portal & UN/NGO Tendering Control Panel Mutations
  // ==========================================================================
  if (path[0] === 'tenders') {
    return withIdempotency(handleTendersPost(req, path, body));
  }

  // Phase 12: Base64 Excel Importers & Tender Document Publish / Download Audit
  if (path[0] === 'phase12') {
    return withIdempotency(handlePhase12JsonPost(req, path, body));
  }

  // ==========================================================================
  // Monetization (Plans/Checkout), Home CMS & Session Watchdog Security
  // ==========================================================================
  if (path[0] === 'platform') {
    return withIdempotency(handlePlatformJsonPost(req, path, body));
  }

  if (route === 'tenant-portal/client-request') {
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        req.nextUrl.searchParams.get('slug'),
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Organization not found.' }, { status: 404 });
    }
    const tenantCap = getTenantCapabilityProfile(resolved.tenant.tenant_type);
    const rawRequestScope = String(body.request_scope || '').trim().toUpperCase();
    if (
      ['TRUCK_RENTAL', 'FLEET_BOOKING', 'DRIVER_DISPATCH'].includes(rawRequestScope) &&
      !tenantCap.showsFleetWidgets
    ) {
      return NextResponse.json(
        {
          code: 'CLIENT_REQUEST_SCOPE_FORBIDDEN',
          detail: `Forbidden: Fleet/truck request scope '${rawRequestScope}' is not permitted for tenant type '${tenantCap.canonicalType}'.`,
        },
        { status: 403 }
      );
    }
    const rawMode = String(body.transport_mode || '').trim().toUpperCase();
    if (
      (rawMode === 'ROAD' || rawMode === 'SEA' || rawMode === 'AIR' || rawMode === 'RAIL') &&
      !isModalityAllowedForTenant(rawMode, resolved.tenant.tenant_type)
    ) {
      return NextResponse.json(
        {
          code: 'CLIENT_REQUEST_MODALITY_FORBIDDEN',
          detail: `Forbidden: Transport mode '${rawMode}' is not supported by tenant type '${tenantCap.canonicalType}'.`,
        },
        { status: 403 }
      );
    }

    const clientName = String(body.client_name || '').trim();
    const clientPhone = String(body.client_phone || '').trim();
    const origin = String(body.origin || '').trim();
    const destination = String(body.destination || '').trim();
    const cargoDescription = String(body.cargo_description || '').trim();
    if (clientName.length < 2 || clientPhone.length < 7 || !origin || !destination) {
      return NextResponse.json(
        { detail: 'Client name, phone/WhatsApp, origin, and destination are required.' },
        { status: 400 }
      );
    }
    const slugPrefix = resolved.tenant.slug.replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() || 'TRK';
    const refCode = `REQ-${slugPrefix}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const rawSlots = Array.isArray(body.quantity_slots) ? body.quantity_slots : [];
    const slotSummary = rawSlots
      .map((s: Record<string, unknown>) => {
        const qty = Number(s?.quantity || 0);
        const unit =
          String(s?.unit_code || '').toUpperCase() === 'OTHER' && String(s?.custom_unit_label || '').trim()
            ? String(s.custom_unit_label).trim()
            : String(s?.unit_code || '').trim();
        return qty > 0 && unit ? `${qty} ${unit}` : '';
      })
      .filter(Boolean)
      .join(' + ');
    const weightTons = String(body.weight_tons || '10').trim();
    const volumeSummary = slotSummary || `${weightTons} MT`;
    const originCode = String(body.origin_port_code || '').trim().toUpperCase();
    const destCode = String(body.destination_port_code || '').trim().toUpperCase();
    const notes = [
      rawMode ? `Mode: ${rawMode}` : '',
      `Route: ${origin}${originCode ? ` (${originCode})` : ''} -> ${destination}${destCode ? ` (${destCode})` : ''}`,
      cargoDescription ? `Cargo: ${cargoDescription}` : '',
      body.notes ? `Notes: ${String(body.notes).trim()}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const saved = await pgWriteTenantEntity(resolved.tenant.slug, 'client_request', {
      reference_code: refCode,
      client_company: String(body.client_company || clientName).trim(),
      client_name: clientName,
      client_email: String(body.client_email || '').trim() || `partner@${resolved.tenant.slug}.trucker-ye.online`,
      client_phone: clientPhone,
      volume: volumeSummary,
      notes,
    });
    return NextResponse.json(
      {
        ok: true,
        persisted_isolated: saved,
        reference_code: refCode,
        tenant_slug: resolved.tenant.slug,
        tenant_type: tenantCap.canonicalType,
        transport_mode: rawMode || 'MULTIMODAL',
        volume: volumeSummary,
        status: 'NEW',
      },
      { status: 201 }
    );
  }

  if (route === 'tenant-portal/marketplace-publish') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
    }
    const publishAccess = resolveWorkspaceActionCapabilities(
      resolved.tenant.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (!publishAccess.canMutateFleet && authUser.role !== 'SUPER_ADMIN' && authUser.role !== 'PLATFORM_OPS') {
      return NextResponse.json(
        {
          code: 'FLEET_PUBLISH_FORBIDDEN',
          detail: `Forbidden: Tenant type '${publishAccess.canonicalType}' or role '${authUser.role}' cannot publish fleet units.`,
        },
        { status: 403 }
      );
    }
    const plate = String(body.plate || body.plate_number || '').trim().toUpperCase();
    const truckId = String(body.truck_id || '').trim();
    const isPublicListed = Boolean(body.is_public_listed);
    if (!plate && !truckId) {
      return NextResponse.json({ detail: 'truck_id or plate is required.' }, { status: 400 });
    }
    const updated = await pgWriteTenantEntity(resolved.tenant.slug, 'truck_publish', {
      truck_id: truckId || undefined,
      plate,
      is_public_listed: isPublicListed,
    });
    return NextResponse.json({
      ok: true,
      updated,
      tenant_slug: resolved.tenant.slug,
      plate,
      truck_id: truckId || null,
      is_public_listed: isPublicListed,
    });
  }

  if (route === 'tenant-portal/quota') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    const targetSlug = resolved.tenant?.slug || authUser.tenant_slug;
    if (!targetSlug) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === targetSlug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant access blocked.' }, { status: 403 });
    }
    const quota = resolveTenantTruckQuota(targetSlug);
    const activeCount = countTenantActiveTrucks(store, targetSlug);
    return NextResponse.json({
      tenant_slug: targetSlug,
      tier_code: quota.tierCode,
      tier_name_en: quota.tierNameEn,
      tier_name_ar: quota.tierNameAr,
      is_free_tier: quota.isFreeTier,
      active_trucks_count: activeCount,
      max_active_trucks: quota.maxActiveTrucks,
      limit_reached: quota.maxActiveTrucks !== -1 && activeCount >= quota.maxActiveTrucks,
      upgrade_url: quota.upgradeUrl,
    });
  }

  if (route === 'tenant-portal/kyb') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        req.nextUrl.searchParams.get('slug') ||
        req.nextUrl.searchParams.get('tenant_slug') ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Forbidden: Cross-tenant access blocked.' }, { status: 403 });
    }
    const iso = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    const kybStatus = iso?.kyb_status || resolved.tenant.kyb_status || (resolved.tenant.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT');
    return NextResponse.json({
      tenant_slug: resolved.tenant.slug,
      tenant_type: resolved.tenant.tenant_type,
      kyc_verified: Boolean(iso?.kyc_verified ?? resolved.tenant.kyc_verified),
      kyb_status: kybStatus,
      kyb_dossier: iso?.kyb_dossier || resolved.tenant.kyb_dossier || { kyb_status: kybStatus, documents: [] },
      checklist: getKybDocumentChecklist(resolved.tenant.tenant_type),
    });
  }

  if (route === 'admin/kyb/queue') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    if (authUser.role !== 'SUPER_ADMIN' && authUser.role !== 'PLATFORM_OPS') {
      return NextResponse.json({ detail: 'Platform Admin privileges required.' }, { status: 403 });
    }
    const items = await pgFetchKybQueue();
    return NextResponse.json({ items });
  }

  if (route === 'tenant-portal/users') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant user creation forbidden.' }, { status: 403 });
    }
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const fullNameAr = String(body.full_name_ar || body.full_name_en || '').trim();
    const fullNameEn = String(body.full_name_en || fullNameAr).trim();
    const role = String(body.role || 'DRIVER').trim().toUpperCase();
    const allowedRoles = new Set([
      'CARRIER_ADMIN',
      'DISPATCHER',
      'DRIVER',
      'ACCOUNTANT',
      'SHIPPER_ADMIN',
      'BROKER_AGENT',
      'WAREHOUSE_MANAGER',
      'CUSTOMS_BROKER',
      'NGO_ADMIN',
      'NGO_LOGISTICS_OFFICER',
    ]);
    if (!email.includes('@') || phone.length < 7 || password.length < 8 || fullNameAr.length < 2) {
      return NextResponse.json(
        { detail: 'Valid name, email, phone (+967...), and password (min 8 chars) are required.' },
        { status: 400 }
      );
    }
    const safeRole = allowedRoles.has(role) ? role : 'DRIVER';
    const newUid = newSqliteUuid();
    const saved = await pgWriteTenantEntity(resolved.tenant.slug, 'user', {
      id: newUid,
      email,
      phone,
      password_hash: hashPasswordScrypt(password),
      full_name_en: fullNameEn,
      full_name_ar: fullNameAr,
      role: safeRole,
      is_active: true,
      assigned_truck_plate: String(body.assigned_truck_plate || '').trim().toUpperCase() || undefined,
      assigned_truck_id: String(body.assigned_truck_id || '').trim() || undefined,
    });
    if (!saved) {
      return NextResponse.json({ detail: 'Could not save tenant user to PostgreSQL (duplicate email/phone?).' }, { status: 409 });
    }
    return NextResponse.json(
      {
        ok: true,
        user: {
          id: newUid,
          email,
          phone,
          full_name_en: fullNameEn,
          full_name_ar: fullNameAr,
          role: safeRole,
          is_active: true,
          assigned_truck_plate: String(body.assigned_truck_plate || '').trim().toUpperCase() || null,
        },
      },
      { status: 201 }
    );
  }

  if (route === 'tenant-portal/users/update') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
    }
    const userId = String(body.user_id || body.id || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    if (!userId && !email) {
      return NextResponse.json({ detail: 'user_id or email is required.' }, { status: 400 });
    }
    const newPassword = String(body.new_password || '');
    if (newPassword && newPassword.length < 8) {
      return NextResponse.json({ detail: 'New password must be at least 8 characters.' }, { status: 400 });
    }
    const updated = await pgWriteTenantEntity(resolved.tenant.slug, 'user', {
      id: userId || undefined,
      email: email || undefined,
      phone: typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : undefined,
      full_name_en: typeof body.full_name_en === 'string' ? body.full_name_en.trim() : undefined,
      full_name_ar: typeof body.full_name_ar === 'string' ? body.full_name_ar.trim() : undefined,
      role: typeof body.role === 'string' ? body.role.trim().toUpperCase() : undefined,
      is_active: typeof body.is_active === 'boolean' ? body.is_active : undefined,
      password_hash: newPassword ? hashPasswordScrypt(newPassword) : undefined,
      assigned_truck_id: typeof body.assigned_truck_id === 'string' ? body.assigned_truck_id.trim() : undefined,
      assigned_truck_plate: typeof body.assigned_truck_plate === 'string' ? body.assigned_truck_plate.trim().toUpperCase() : undefined,
    });
    return NextResponse.json({ ok: updated, tenant_slug: resolved.tenant.slug });
  }

  if (route === 'tenant-portal/users/delete') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
    }
    const targetId = String(body.user_id || body.id || '').trim();
    const targetEmail = String(body.email || '').trim().toLowerCase();
    if (
      (targetId && targetId.replace(/-/g, '') === authUser.id.replace(/-/g, '')) ||
      (targetEmail && targetEmail === authUser.email.toLowerCase())
    ) {
      return NextResponse.json({ detail: 'You cannot delete your own active admin account.' }, { status: 400 });
    }
    const deleted = await pgWriteTenantEntity(resolved.tenant.slug, 'user_delete', {
      user_id: targetId || undefined,
      email: targetEmail || undefined,
    });
    return NextResponse.json({ ok: deleted, deleted });
  }

  if (route === 'tenant-portal/organization') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
    }
    const payload: Record<string, unknown> = {
      name_en: typeof body.name_en === 'string' ? body.name_en.trim() : undefined,
      name_ar: typeof body.name_ar === 'string' ? body.name_ar.trim() : undefined,
      tagline_en: typeof body.tagline_en === 'string' ? body.tagline_en.trim() : undefined,
      tagline_ar: typeof body.tagline_ar === 'string' ? body.tagline_ar.trim() : undefined,
      contact_phone: typeof body.contact_phone === 'string' ? body.contact_phone.trim() : undefined,
      whatsapp_phone: typeof body.whatsapp_phone === 'string' ? body.whatsapp_phone.trim() : undefined,
      contact_email: typeof body.contact_email === 'string' ? body.contact_email.trim() : undefined,
      primary_color: typeof body.primary_color === 'string' ? body.primary_color.trim() : undefined,
      accent_color: typeof body.accent_color === 'string' ? body.accent_color.trim() : undefined,
      logo_url: typeof body.logo_url === 'string' ? body.logo_url.trim() : undefined,
      corridors_en: Array.isArray(body.corridors_en) ? body.corridors_en : undefined,
      corridors_ar: Array.isArray(body.corridors_ar) ? body.corridors_ar : undefined,
    };
    const saved = await pgWriteTenantEntity(resolved.tenant.slug, 'tenant_profile', payload);
    const memTenant = store.tenants.find(
      (tn) => normalizeSlug(tn.slug) === normalizeSlug(resolved.tenant!.slug)
    );
    if (memTenant) {
      if (typeof payload.name_en === 'string' && payload.name_en) memTenant.name_en = payload.name_en;
      if (typeof payload.name_ar === 'string' && payload.name_ar) memTenant.name_ar = payload.name_ar;
      if (typeof payload.whatsapp_phone === 'string' && payload.whatsapp_phone) memTenant.contact_phone = payload.whatsapp_phone;
      if (typeof payload.contact_email === 'string' && payload.contact_email) memTenant.contact_email = payload.contact_email;
    }
    return NextResponse.json({ ok: saved, tenant_slug: resolved.tenant.slug });
  }

  if (route === 'tenant-portal/client-request/action') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
    }
    const reqActionAccess = resolveWorkspaceActionCapabilities(
      resolved.tenant.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (!reqActionAccess.canSubmitOperationsForms) {
      return NextResponse.json(
        {
          code: 'CLIENT_REQUEST_ACTION_ROLE_FORBIDDEN',
          detail: `Forbidden: Read-only role '${authUser.role}' cannot update client requests.`,
        },
        { status: 403 }
      );
    }
    const refCode = String(body.reference_code || '').trim().toUpperCase();
    const statusNext = String(body.status || 'QUOTED').trim().toUpperCase();
    if (!refCode) {
      return NextResponse.json({ detail: 'reference_code is required.' }, { status: 400 });
    }
    const saved = await pgWriteTenantEntity(resolved.tenant.slug, 'client_request_action', {
      reference_code: refCode,
      status: statusNext,
      action_note: String(body.action_note || '').trim(),
    });
    return NextResponse.json({ ok: saved, reference_code: refCode, status: statusNext });
  }

  if (route === 'tenant-portal/shipment-epod') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant modification forbidden.' }, { status: 403 });
    }
    const reqActionAccess = resolveWorkspaceActionCapabilities(
      resolved.tenant.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (!reqActionAccess.canSubmitOperationsForms) {
      return NextResponse.json(
        {
          code: 'CLIENT_REQUEST_ACTION_ROLE_FORBIDDEN',
          detail: `Forbidden: Read-only role '${authUser.role}' cannot update client requests.`,
        },
        { status: 403 }
      );
    }
    const refCode = String(body.reference_code || '').trim().toUpperCase();
    if (!refCode) {
      return NextResponse.json({ detail: 'reference_code is required.' }, { status: 400 });
    }
    const saved = await pgWriteTenantEntity(resolved.tenant.slug, 'shipment_epod', {
      reference_code: refCode,
      status: typeof body.status === 'string' ? body.status.trim().toUpperCase() : undefined,
      epod_note: typeof body.epod_note === 'string' ? body.epod_note.trim() : undefined,
      voucher:
        body.voucher_number
          ? {
              id: newSqliteUuid(),
              voucherNumber: String(body.voucher_number).trim().toUpperCase(),
              authorityName: String(body.authority_name || resolved.tenant.name_en).trim(),
              amountUsdCents: Math.round(Number(body.amount_usd || 0) * 100),
              recordedAt: new Date().toISOString(),
              notes: String(body.epod_note || '').trim(),
            }
          : undefined,
    });
    return NextResponse.json({ ok: saved, reference_code: refCode });
  }

  if (route === 'tenant-portal/kyb/submit') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const resolved = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug:
        String(body.tenant_slug || '').trim() ||
        req.headers.get('x-tenant-slug') ||
        authUser.tenant_slug,
    });
    if (!resolved.tenant) {
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
    }
    const isAllowed =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      authUser.tenant_slug.toLowerCase() === resolved.tenant.slug.toLowerCase();
    if (!isAllowed) {
      return NextResponse.json({ detail: 'Cross-tenant KYB submission forbidden.' }, { status: 403 });
    }
    const ok = await pgWriteTenantEntity(resolved.tenant.slug, 'kyb_submit', {
      submitted_by: authUser.email,
    });
    dispatchPlatformNotification({
      recipientTenantSlug: 'org-0ad023',
      recipientRoleScope: 'ADMIN',
      category: 'AUTH_SECURITY',
      priority: 'HIGH',
      titleEn: `KYB Dossier Submitted — ${resolved.tenant.name_en}`,
      titleAr: `ملف توثيق قانوني جديد للمراجعة — ${resolved.tenant.name_ar}`,
      bodyEn: `${resolved.tenant.name_en} (${resolved.tenant.slug}) submitted official legal documents for Platform Admin approval.`,
      bodyAr: `قامت مؤسسة ${resolved.tenant.name_ar} (${resolved.tenant.slug}) بإرسال الوثائق والتراخيص الرسمية للاعتماد.`,
      deepLink: '/platform-admin',
      channels: ['IN_APP'],
    });
    const refreshed = await pgFetchTenantIsolatedData(resolved.tenant.slug);
    return NextResponse.json({
      ok,
      kyb_status: 'SUBMITTED_UNDER_REVIEW',
      kyb_dossier: refreshed?.kyb_dossier || null,
    });
  }

  if (path[0] === 'admin' && path[1] === 'kyb' && path[2] && path[3] === 'review' && path.length === 4) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    if (authUser.role !== 'SUPER_ADMIN' && authUser.role !== 'PLATFORM_OPS') {
      return NextResponse.json({ detail: 'Platform Admin privileges required.' }, { status: 403 });
    }
    const targetSlug = normalizeSlug(path[2]);
    const decision = String(body.decision || body.kyb_status || '').trim().toUpperCase();
    const reviewerNote = String(body.reviewer_note || '').trim();
    const docId = String(body.doc_id || '').trim();
    const docStatus = String(body.doc_status || '').trim().toUpperCase();
    const ok = await pgWriteTenantEntity(targetSlug, 'kyb_review', {
      kyb_status: decision || undefined,
      reviewer_note: reviewerNote,
      reviewed_by: authUser.email,
      doc_id: docId || undefined,
      doc_status: docStatus || undefined,
    });
    const refreshed = await pgFetchTenantIsolatedData(targetSlug);
    const nextStatus = refreshed?.kyb_status || (decision as TenantPublicProfile['kyb_status']) || 'UNVERIFIED_DRAFT';
    const isNowApproved = nextStatus === 'APPROVED';

    const memTenant = store.tenants.find((tn) => normalizeSlug(tn.slug) === targetSlug);
    if (memTenant) {
      memTenant.kyc_verified = isNowApproved;
      memTenant.kyb_status = nextStatus;
      if (refreshed?.kyb_dossier) {
        memTenant.kyb_dossier = refreshed.kyb_dossier;
      }
    }
    for (const tr of store.trucks) {
      if (normalizeSlug(tr.carrier_slug || '') === targetSlug) {
        tr.carrier_kyc_verified = isNowApproved;
        tr.carrier_kyb_status = nextStatus;
      }
    }

    dispatchPlatformNotification({
      recipientTenantSlug: targetSlug,
      recipientRoleScope: 'ALL',
      category: 'AUTH_SECURITY',
      priority: 'HIGH',
      titleEn: isNowApproved
        ? 'Official Platform KYB Approval Granted'
        : `KYB Verification Update — ${nextStatus}`,
      titleAr: isNowApproved
        ? 'تم اعتماد ملف التوثيق القانوني رسمياً'
        : `تحديث حالة التوثيق القانوني — ${nextStatus}`,
      bodyEn: isNowApproved
        ? `Your organization is now officially Approved across ${targetSlug}.trucker-ye.online and the public exchange.`
        : reviewerNote || `Platform Admin updated your KYB dossier status to ${nextStatus}.`,
      bodyAr: isNowApproved
        ? `أصبحت مؤسستك معتمدة رسمياً الآن على ${targetSlug}.trucker-ye.online والسوق العام.`
        : reviewerNote || `قامت إدارة المنصة بتحديث حالة ملف التوثيق إلى ${nextStatus}.`,
      deepLink: `https://${targetSlug}.trucker-ye.online/portal`,
      channels: ['IN_APP'],
    });

    return NextResponse.json({
      ok,
      tenant_slug: targetSlug,
      kyb_status: nextStatus,
      kyc_verified: isNowApproved,
      kyb_dossier: refreshed?.kyb_dossier || null,
    });
  }

  // ==========================================================================
  // PHASE 3: Multi-Role & Dual-Role (HYBRID) Registration
  // ==========================================================================
  if (route === 'auth/register') {
    const trackRaw = String(body.track || 'SHIPPER').toUpperCase();
    const track: RegistrationTrack =
      trackRaw === 'TRUCKER' ||
      trackRaw === 'FLEET' ||
      trackRaw === 'HYBRID' ||
      trackRaw === 'SEA_CARRIER_LINE' ||
      trackRaw === 'AIR_CARRIER_CARGO' ||
      trackRaw === 'WAREHOUSE_OPERATOR'
        ? (trackRaw as RegistrationTrack)
        : trackRaw === 'NGO_HUMANITARIAN' || trackRaw === 'NGO' || trackRaw === 'UN' || trackRaw === 'HUMANITARIAN'
          ? 'NGO_HUMANITARIAN'
          : trackRaw === 'CUSTOMS_BROKER' || trackRaw === 'CUSTOMS'
            ? 'CUSTOMS_BROKER'
            : 'SHIPPER';

    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const confirmPassword =
      body.confirm_password !== undefined ? String(body.confirm_password) : undefined;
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
            'Please provide a valid name, email, phone number (+967/+966...), and a password of at least 8 characters.',
        },
        { status: 400 }
      );
    }

    if (confirmPassword !== undefined && confirmPassword !== password) {
      return NextResponse.json(
        { detail: 'Passwords do not match.' },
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
    } else if (track === 'NGO_HUMANITARIAN') {
      tenantType = 'NGO_HUMANITARIAN';
      userRole =
        String(body.role || '').toUpperCase() === 'NGO_LOGISTICS_OFFICER'
          ? 'NGO_LOGISTICS_OFFICER'
          : 'NGO_ADMIN';
      activeRole = 'NGO';
      availableRoles = ['NGO', 'SHIPPER'];
      primaryColor = '#0ea5e9';
    } else if (track === 'CUSTOMS_BROKER') {
      tenantType = 'CUSTOMS_BROKER';
      userRole = 'CUSTOMS_BROKER';
      activeRole = 'CUSTOMS_BROKER';
      availableRoles = ['CUSTOMS_BROKER'];
      primaryColor = '#7c3aed';
    } else if (track === 'SEA_CARRIER_LINE') {
      tenantType = 'SEA_CARRIER_LINE';
      userRole = 'CARRIER_ADMIN';
      activeRole = 'CARRIER';
      availableRoles = ['CARRIER'];
      primaryColor = '#0284c7';
    } else if (track === 'AIR_CARRIER_CARGO') {
      tenantType = 'AIR_CARRIER_CARGO';
      userRole = 'CARRIER_ADMIN';
      activeRole = 'CARRIER';
      availableRoles = ['CARRIER'];
      primaryColor = '#6366f1';
    } else if (track === 'WAREHOUSE_OPERATOR') {
      tenantType = 'WAREHOUSE_OPERATOR';
      userRole = 'WAREHOUSE_MANAGER';
      activeRole = 'SHIPPER';
      availableRoles = ['SHIPPER'];
      primaryColor = '#14b8a6';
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
            perKmRateCents: Math.round(Number(body.per_km_rate_usd || 2.1) * 100),
            pricingProfile: normalizeTruckPricingProfile(
              (body.pricing_profile as Record<string, unknown> | undefined) || undefined,
              {
                dailyRateCents: Math.round(Number(body.daily_rate_usd || 450) * 100),
                perKmRateCents: Math.round(Number(body.per_km_rate_usd || 2.1) * 100),
              }
            ),
            gccCrossBorderApproved: Boolean(body.gcc_approved),
            licenseNumber: String(body.driver_license || '').trim() || undefined,
            latitude: homeHub.latitude,
            longitude: homeHub.longitude,
          }
        : undefined;

    const rawBrokerInput =
      body.broker_profile && typeof body.broker_profile === 'object'
        ? (body.broker_profile as Record<string, unknown>)
        : {};
    const brokerProfilePayload: CustomsBrokerProfile | undefined =
      track === 'CUSTOMS_BROKER'
        ? {
            broker_license: String(
              rawBrokerInput.broker_license || body.broker_license || body.commercial_reg_id || ''
            ).trim(),
            licensing_authority: String(
              rawBrokerInput.licensing_authority ||
                body.licensing_authority ||
                'Yemen Customs Authority'
            ).trim(),
            assigned_ports_or_crossings: Array.isArray(rawBrokerInput.assigned_ports_or_crossings)
              ? rawBrokerInput.assigned_ports_or_crossings
                  .map((p) => String(p || '').trim())
                  .filter(Boolean)
              : typeof rawBrokerInput.assigned_ports_or_crossings === 'string'
                ? rawBrokerInput.assigned_ports_or_crossings
                    .split(/[,;\n]+/)
                    .map((p) => p.trim())
                    .filter(Boolean)
                : Array.isArray(body.assigned_ports_or_crossings)
                  ? body.assigned_ports_or_crossings
                      .map((p) => String(p || '').trim())
                      .filter(Boolean)
                  : ['Aden Port'],
            supported_regimes: (
              Array.isArray(rawBrokerInput.supported_regimes)
                ? rawBrokerInput.supported_regimes
                : Array.isArray(body.supported_regimes)
                  ? body.supported_regimes
                  : ['YEMEN_PORT_BORDER']
            )
              .map((r) => String(r || '').toUpperCase())
              .filter((r): r is CustomsCorridorRegime =>
                ['YEMEN_PORT_BORDER', 'GCC_CROSS_BORDER', 'BONDED_TRANSIT', 'UN_NGO_EXEMPT'].includes(r)
              ),
            authorization_scope: String(
              rawBrokerInput.authorization_scope ||
                body.authorization_scope ||
                'Door-to-Door Import, Export & Transit Clearance'
            ).trim(),
          }
        : undefined;

    // Primary persistence: PostgreSQL (`trucker_prod` + isolated `trucker_tenant_<slug>`)
    const pgReg = await pgRegisterTenant({
      tenant_id: tenantId,
      tenant_slug: finalSlug,
      company_name_en: companyNameEn,
      company_name_ar: companyNameAr,
      track,
      commercial_reg_id:
        String(body.commercial_reg_id || brokerProfilePayload?.broker_license || '').trim() || null,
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
      broker_profile: brokerProfilePayload || {},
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
              : track === 'NGO_HUMANITARIAN'
                ? userRole === 'NGO_LOGISTICS_OFFICER'
                  ? 'UN / NGO Logistics Officer'
                  : 'UN / NGO Humanitarian Admin'
                : track === 'CUSTOMS_BROKER'
                  ? 'Licensed Customs Clearance Broker'
                  : 'Shipper / Warehouse Admin',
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
      two_factor_enabled: isTwoFactorFeatureEnabled() ? Boolean(body.enable_whatsapp_2fa) : false,
      two_factor_method:
        isTwoFactorFeatureEnabled() && Boolean(body.enable_whatsapp_2fa) ? 'WHATSAPP_OTP' : 'NONE',
      notification_preferences: { in_app: true, whatsapp: true, email: true },
      kyc_verified: false,
      onboarding_completed: false,
      is_active: true,
      broker_profile: brokerProfilePayload,
      password_hash: passwordHash,
    };

    store.users.unshift(newUser);

    // Assign $0 free tier subscription cleanly (never blocks registration or shipment posting)
    const monStore = getMonetizationCmsStore();
    const requestedPlanCode = String(body.selected_plan_code || '').trim().toUpperCase();
    const targetPlanCode =
      track === 'NGO_HUMANITARIAN'
        ? requestedPlanCode === 'NGO_ENTERPRISE_UPGRADE'
          ? 'FREE_NGO_HUMANITARIAN'
          : requestedPlanCode || 'FREE_NGO_HUMANITARIAN'
        : track === 'SHIPPER'
          ? requestedPlanCode || 'FREE_SHIPPER'
          : requestedPlanCode || 'STARTER_FREE';
    const matchedTier =
      monStore.tiers.find((tier) => tier.code === targetPlanCode) ||
      monStore.tiers.find(
        (tier) => tier.code === (track === 'NGO_HUMANITARIAN' ? 'FREE_NGO_HUMANITARIAN' : 'FREE_SHIPPER')
      );
    if (matchedTier) {
      const nowIso = new Date().toISOString();
      const inOneYearIso = new Date(Date.now() + 365 * 86400_000).toISOString();
      monStore.tenantSubscriptions[finalSlug] = {
        tenantId,
        tenantSlug: finalSlug,
        tierId: matchedTier.id,
        tierCode: matchedTier.code,
        tierNameEn: matchedTier.nameEn,
        tierNameAr: matchedTier.nameAr,
        billingCycle: 'ANNUAL',
        status: 'ACTIVE',
        pricePaidCents: 0,
        currentPeriodStart: nowIso,
        currentPeriodEnd: inOneYearIso,
        autoRenew: true,
        lastInvoiceNumber:
          matchedTier.code === 'FREE_NGO_HUMANITARIAN'
            ? `FREE-NGO-${finalSlug.slice(0, 6).toUpperCase()}`
            : `FREE-${finalSlug.slice(0, 6).toUpperCase()}`,
      };
    }

    const token = createSignedSessionToken(newUser);
    const redirectPath = resolvePostAuthRedirect(req, newUser);
    const tenantSubdomainUrl = `https://${finalSlug}.trucker-ye.online/`;

    dispatchPlatformNotification({
      recipientUserId: newUser.id,
      recipientTenantSlug: finalSlug,
      recipientRoleScope: 'ALL',
      category: 'AUTH_SECURITY',
      priority: 'NORMAL',
      titleEn: `Welcome to Trucker OS — /${finalSlug} Provisioned`,
      titleAr: `مرحباً بك في تراكر أُو إس — تم تفعيل /${finalSlug}`,
      bodyEn: `Your ${track} workspace is live. Complete your KYB verification in Account Settings.`,
      bodyAr: `مساحة عملك جاهزة الآن. يمكنك استكمال التحقق التجاري من إعدادات الحساب.`,
      deepLink: redirectPath,
      channels: ['IN_APP', 'EMAIL'],
      emailTo: newUser.email,
      emailTemplate: 'REGISTRATION_VERIFY',
    });

    const res = NextResponse.json(
      {
        authenticated: true,
        requires_2fa: false,
        access_token: token,
        user: sanitizeUser(newUser),
        redirect_path: redirectPath,
        tenant_subdomain_url: tenantSubdomainUrl,
        tenant: newTenant,
        subscription_tier: matchedTier?.code || targetPlanCode,
        isolated_db_name: pgReg.data?.isolated_db_name || null,
      },
      { status: 201 }
    );
    return attachSessionCookie(req, res, token);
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
    const hostTenantSlug = resolveRequestHostTenantSlug(req);
    const bodyTenantSlug = tenantSlug ? normalizeSlug(tenantSlug) : '';
    if (hostTenantSlug && bodyTenantSlug && hostTenantSlug !== bodyTenantSlug) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_LOGIN_MISMATCH',
          detail: `Forbidden: Login host "${hostTenantSlug}" does not match requested tenant "${bodyTenantSlug}".`,
        },
        { status: 403 }
      );
    }
    const resolvedHostTenant = await resolveTenantContextAsync({
      host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      customDomainHeader: req.headers.get('x-trucker-custom-domain'),
      subdomainHeader: req.headers.get('x-trucker-tenant-subdomain'),
      explicitSlug: hostTenantSlug || bodyTenantSlug || req.headers.get('x-tenant-slug'),
    });
    const scopedTenantSlug =
      hostTenantSlug || resolvedHostTenant.tenant?.slug || bodyTenantSlug;

    const user = findUserByIdentifier(identifier);
    const clientIp = extractClientIp(req);
    const failBucketKey = `${identifier.toLowerCase()}@${clientIp}`;
    const pgAuthCheck = await pgVerifyUserPassword(
      identifier,
      password,
      scopedTenantSlug || undefined
    );
    const isolatedCheck =
      !pgAuthCheck?.found && scopedTenantSlug
        ? verifyTenantIsolatedUserPassword(scopedTenantSlug, identifier, password)
        : { checkedIsolatedDb: false, found: false, matched: false };
    const sqliteCheck = pgAuthCheck?.found
      ? { found: pgAuthCheck.found, matched: pgAuthCheck.matched, inactive: pgAuthCheck.inactive }
      : isolatedCheck.checkedIsolatedDb && isolatedCheck.found
        ? { found: true, matched: isolatedCheck.matched, inactive: isolatedCheck.inactive }
        : verifySqliteUserPassword(identifier, password);
    const isInactive = user?.is_active === false || sqliteCheck.inactive === true;
    // ARCH-001: Single authoritative password source (no dual-password OR fallback after reset)
    const passwordOk = Boolean(
      user &&
        !isInactive &&
        (pgAuthCheck?.found
          ? pgAuthCheck.matched === true
          : isolatedCheck.checkedIsolatedDb && isolatedCheck.found
            ? isolatedCheck.matched === true
            : sqliteCheck.found
              ? sqliteCheck.matched === true
              : verifyPasswordScrypt(password, user.password_hash))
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
        return NextResponse.json(
          {
            code: 'LOGIN_LOCKED_OUT',
            detail: 'Too many failed login attempts. Please wait before trying again.',
          },
          { status: 429, headers: { 'Retry-After': '900' } }
        );
      }
      return NextResponse.json({ detail: 'Invalid email/phone or password.' }, { status: 401 });
    }
    clearFailedLoginAttempts(failBucketKey);

    if (
      scopedTenantSlug &&
      normalizeSlug(user.tenant_slug) !== normalizeSlug(scopedTenantSlug) &&
      user.role !== 'SUPER_ADMIN' &&
      user.role !== 'PLATFORM_OPS'
    ) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_LOGIN_MISMATCH',
          detail: `This account is not linked to organization "${scopedTenantSlug}".`,
        },
        { status: 403 }
      );
    }

    // Feature-gated 2FA: disabled by default until TRUCKER_ENABLE_2FA=true and provider tokens are configured
    const twoFactorEnabled = isTwoFactorFeatureEnabled();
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

    if (
      twoFactorEnabled &&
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
    const token = createSignedSessionToken(user);
    const postLoginRedirect = resolvePostAuthRedirect(req, user);
    const tenantSubdomainUrl =
      user.tenant_slug && user.tenant_slug !== 'org-0ad023'
        ? `https://${user.tenant_slug}.trucker-ye.online/`
        : null;
    const res = NextResponse.json({
      authenticated: true,
      requires_2fa: false,
      access_token: token,
      user: sanitizeUser(user),
      redirect_path: postLoginRedirect,
      tenant_subdomain_url: tenantSubdomainUrl,
    });
    return attachSessionCookie(req, res, token);
  }

  // Session Activity Refresh (supports both /auth/refresh and /auth/session/refresh with strict Host/tenant match)
  if (route === 'auth/session/refresh' || route === 'auth/refresh') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Session expired or not authenticated.' }, { status: 401 });
    }
    const mismatch = assertSessionMatchesRequestTenant(req, user);
    if (mismatch) return mismatch;
    const freshToken = createSignedSessionToken(user);
    const res = NextResponse.json({
      refreshed: true,
      access_token: freshToken,
      refreshedAt: new Date().toISOString(),
      user: sanitizeUser(user),
      session_scope: {
        tenant_id: user.tenant_id,
        tenant_slug: user.tenant_slug,
        tenant_type: user.tenant_type,
        role: user.role,
      },
    });
    return attachSessionCookie(req, res, freshToken);
  }

  // Logout & Session Revocation
  if (route === 'auth/logout') {
    const token = extractSessionToken(req);
    revokeSessionToken(token);
    const res = NextResponse.json({ logged_out: true });
    return clearSessionCookie(req, res);
  }

  // Dual-Role / HYBRID Active Role Switcher (without re-login, strictly tenant-scoped)
  if (route === 'auth/switch-role') {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const mismatch = assertSessionMatchesRequestTenant(req, user);
    if (mismatch) return mismatch;
    const targetRole = String(body.active_role || '').toUpperCase() as ActivePortalRole;
    if (!user.available_roles.includes(targetRole)) {
      return NextResponse.json(
        { detail: `Role ${targetRole} is not enabled for this account.` },
        { status: 403 }
      );
    }
    user.active_role = targetRole;
    const rotatedToken = createSignedSessionToken(user);
    const res = NextResponse.json({
      user: sanitizeUser(user),
      access_token: rotatedToken,
      redirect_path: resolveRedirectPathForRole(targetRole),
    });
    return attachSessionCookie(req, res, rotatedToken);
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
    if (!isTwoFactorFeatureEnabled()) {
      return NextResponse.json(
        {
          detail: 'Two-factor authentication is currently disabled until provider tokens are configured.',
          two_factor_enabled: false,
        },
        { status: 503 }
      );
    }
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
    if (!isTwoFactorFeatureEnabled()) {
      return NextResponse.json(
        {
          detail: 'Two-factor authentication is currently disabled until provider tokens are configured.',
          two_factor_enabled: false,
        },
        { status: 503 }
      );
    }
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
      const sessionToken = createSignedSessionToken(user);
      const res = NextResponse.json({
        verified: true,
        authenticated: true,
        access_token: sessionToken,
        user: sanitizeUser(user),
        redirect_path: resolveRedirectPathForRole(user.active_role),
      });
      return attachSessionCookie(req, res, sessionToken);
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
    if (!isTwoFactorFeatureEnabled()) {
      return NextResponse.json(
        {
          detail: 'Two-factor authentication is currently disabled until provider tokens are configured.',
          two_factor_enabled: false,
        },
        { status: 503 }
      );
    }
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
    // ARCH-001: Persist password reset to authoritative PostgreSQL BEFORE mutating SQLite/RAM
    const pgReset = await pgUpdateUserPasswordHash({
      id: user.id,
      email: user.email,
      passwordHash: resetHash,
      tenantSlug: user.tenant_slug,
    });
    const isProdEnv =
      process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production';
    if (!pgReset.ok && (isProdEnv || pgReset.status !== 503)) {
      return NextResponse.json(
        { detail: pgReset.detail || 'Failed to persist password reset to PostgreSQL.' },
        { status: 500 }
      );
    }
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
    return clearSessionCookie(req, res);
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

    const conversions = Object.fromEntries(
      CURRENCY_CODES.map((code) => [
        code,
        convertFromUsdCents(estimate.estimatedTotalCents, code, store.fxRates),
      ])
    ) as Record<CurrencyCode, ReturnType<typeof convertFromUsdCents>>;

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

  if (route === 'marketplace/match-trucks') {
    const authUser = getAuthenticatedUser(req);
    const origin = String(body.origin || '').trim() || undefined;
    const destination = String(body.destination || '').trim() || undefined;
    const distanceKm = Number(body.distance_km || 0) || undefined;
    const palletCount = Number(body.pallet_count || 0) || undefined;
    const weightMt = Number(body.weight_mt || 0) || undefined;
    const weightKg = Number(body.weight_kg || body.cargo_weight_kg || 0) || undefined;
    const volumeCbm = Number(body.volume_cbm || 0) || undefined;
    const charterDays = Number(body.charter_days || 0) || undefined;
    const targetRateUsdCents =
      typeof body.target_rate_cents === 'number' && body.target_rate_cents > 0
        ? body.target_rate_cents
        : Number(body.target_rate_usd || 0) > 0
          ? Math.round(Number(body.target_rate_usd) * 100)
          : undefined;
    const pricingMode = canonicalizePricingMode(body.pricing_mode) || undefined;

    const ranked = matchTrucksToShipment(store.trucks, {
      origin,
      destination,
      distanceKm,
      palletCount,
      weightMt,
      weightKg,
      volumeCbm,
      charterDays,
      targetRateUsdCents,
      pricingMode,
      partialLoad: Boolean(body.partial_load),
      requiredTruckType: body.required_truck_type ? String(body.required_truck_type) : undefined,
      requiresTempControl: Boolean(body.requires_temp_control),
    }).map(({ truck, match }) => ({
      truck: authUser
        ? truck
        : {
            ...truck,
            plate: '',
            driver: '',
            license: '',
          },
      match,
    }));

    return NextResponse.json({
      count: ranked.length,
      matches: ranked,
    });
  }

  if (route === 'marketplace/negotiations') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to submit negotiations.' }, { status: 401 });
    }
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
      if (isSampleDemoTruck(truck)) {
        return NextResponse.json(
          {
            code: 'SAMPLE_LISTING_READ_ONLY',
            detail:
              'Sample/demo showcase trucks are read-only previews and cannot be booked. Please submit offers on real user-published trucks or list your own.',
            detail_ar:
              'شاحنات العرض التجريبي للقراءة والمعاينة فقط ولا يمكن حجزها. يرجى تقديم عروضك على الشاحنات الحقيقية المنشورة أو إدراج شاحنتك الخاصة.',
          },
          { status: 400 }
        );
      }
      targetSlug = truck.slug;
      targetLabelEn = `${truck.plate} — ${truck.model}`;
      targetLabelAr = `${truck.plate} — ${truck.model}`;
    } else {
      const shipment = store.shipments.find((sh) => sh.id === targetId || sh.slug === targetId);
      if (!shipment) {
        return NextResponse.json({ detail: 'Shipment listing not found.' }, { status: 404 });
      }
      if (isSampleDemoShipment(shipment)) {
        return NextResponse.json(
          {
            code: 'SAMPLE_LISTING_READ_ONLY',
            detail:
              'Sample/demo showcase loads are read-only previews and cannot receive real bids. Please bid on live user-published loads or post your own.',
            detail_ar:
              'شحنات العرض التجريبي للقراءة والمعاينة فقط ولا تقبل مزايدات حقيقية. يرجى تقديم عروضك على الشحنات الحقيقية أو نشر شحنتك الخاصة.',
          },
          { status: 400 }
        );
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
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;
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
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Authentication required to register drivers and trucks.' },
        { status: 401 }
      );
    }
    const fleetAccess = resolveWorkspaceActionCapabilities(
      authUser.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (!fleetAccess.canMutateFleet) {
      return NextResponse.json(
        {
          code: 'TENANT_TYPE_OR_ROLE_FLEET_FORBIDDEN',
          detail: `Forbidden: Tenant type ${fleetAccess.canonicalType} (${fleetAccess.roleClass}) is not permitted to register commercial fleet trucks.`,
          detail_ar: `غير مصرح: فئة المؤسسة ${fleetAccess.canonicalType} (${fleetAccess.roleClass}) لا تملك صلاحية تسجيل الشاحنات.`,
        },
        { status: 403 }
      );
    }
    const actor = resolveActorMeta(authUser, 'CARRIER');
    const activeTrucksForTenant = countTenantActiveTrucks(store, actor.tenantSlug);
    const quotaBlocked = buildTruckQuotaLimitResponse(
      actor.tenantSlug,
      activeTrucksForTenant,
      authUser.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (quotaBlocked) {
      return quotaBlocked;
    }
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
    const perKmUsd = Number(body.per_km_rate_usd || 2.1);
    const rawPricingProfile =
      body.pricing_profile && typeof body.pricing_profile === 'object'
        ? { ...(body.pricing_profile as Record<string, unknown>) }
        : {};
    if (typeof body.pricing_model === 'string' && body.pricing_model.trim()) {
      rawPricingProfile.pricing_model = body.pricing_model.trim().toUpperCase();
    }
    if (typeof body.custom_pricing_label === 'string' && body.custom_pricing_label.trim()) {
      rawPricingProfile.custom_pricing_label = body.custom_pricing_label.trim().slice(0, 120);
    }
    if (typeof body.custom_rate_unit === 'string' && body.custom_rate_unit.trim()) {
      rawPricingProfile.custom_rate_unit = body.custom_rate_unit.trim().slice(0, 60);
    }
    const pricingProfile = normalizeTruckPricingProfile(rawPricingProfile, {
      dailyRateCents: Math.round(dailyUsd * 100),
      perKmRateCents: Math.round(perKmUsd * 100),
    });
    const effectiveDailyCents = pricingProfile.daily_charter_rate
      ? Math.round(pricingProfile.daily_charter_rate * 100)
      : Math.round(dailyUsd * 100);
    const effectivePerKmCents = pricingProfile.rate_per_km
      ? Math.round(pricingProfile.rate_per_km * 100)
      : Math.round(perKmUsd * 100);
    const homeHubCode = String(body.home_hub_code || 'YE-SAH').toUpperCase();
    const homeHub = REGIONAL_HUBS.find((h) => h.hub_code === homeHubCode) || REGIONAL_HUBS[0];
    const truckType = String(body.truck_type || 'FLATBED_12M');
    const gccApproved = Boolean(body.gcc_cross_border_approved ?? true);
    const hasReefer = truckType.startsWith('REEFER');
    const licenseNo = String(body.license_number || 'VERIFIED-YE').trim().toUpperCase();

    const preTruckId = newSqliteUuid();
    let persistedIds: { truckId: string; driverUserId: string; driverProfileId: string; carrierTenantId: string } | null = null;
    const pgTruckSaved = await pgWriteTenantEntity(actor.tenantSlug, 'truck', {
      id: preTruckId,
      plate,
      plate_country_iso2: String(body.plate_country_iso2 || homeHub.country_iso2 || 'YE'),
      model: String(body.make_model || 'Heavy Commercial Truck').trim(),
      type: truckType,
      payload_kg: Number(body.payload_capacity_kg || 30000),
      daily_rental_rate_cents: effectiveDailyCents,
      per_km_rate_cents: effectivePerKmCents,
      pricing_profile: pricingProfile as unknown as Record<string, unknown>,
      status: 'AVAILABLE_NOW',
      is_public_listed: body.is_public_listed !== undefined ? Boolean(body.is_public_listed) : false,
      gcc_approved: gccApproved,
      latitude: homeHub.latitude,
      longitude: homeHub.longitude,
    });
    if (!pgTruckSaved) {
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
          dailyRentalRateCents: effectiveDailyCents,
          perKmRateCents: effectivePerKmCents,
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
    }

    const rawRich =
      body.rich_profile && typeof body.rich_profile === 'object'
        ? (body.rich_profile as Record<string, unknown>)
        : {};
    const initialRichProfile: TruckRichProfile = {
      year: Number(rawRich.year) > 1980 ? Number(rawRich.year) : undefined,
      vin_or_chassis:
        typeof rawRich.vin_or_chassis === 'string' && rawRich.vin_or_chassis.trim()
          ? rawRich.vin_or_chassis.trim().toUpperCase().slice(0, 64)
          : undefined,
      custom_equipment_label:
        typeof rawRich.custom_equipment_label === 'string' && rawRich.custom_equipment_label.trim()
          ? rawRich.custom_equipment_label.trim().slice(0, 120)
          : typeof body.custom_equipment_label === 'string' && body.custom_equipment_label.trim()
            ? body.custom_equipment_label.trim().slice(0, 120)
            : undefined,
      dimensions_m:
        typeof rawRich.dimensions_m === 'string' && rawRich.dimensions_m.trim()
          ? rawRich.dimensions_m.trim().slice(0, 64)
          : undefined,
      pallet_capacity:
        Number(rawRich.pallet_capacity) > 0 ? Math.round(Number(rawRich.pallet_capacity)) : undefined,
      cbm_capacity:
        Number(rawRich.cbm_capacity) > 0 ? Number(Number(rawRich.cbm_capacity).toFixed(2)) : undefined,
      fuel_type:
        typeof rawRich.fuel_type === 'string' && rawRich.fuel_type.trim()
          ? rawRich.fuel_type.trim().toUpperCase().slice(0, 24)
          : 'DIESEL',
      gps_device_id:
        typeof rawRich.gps_device_id === 'string' && rawRich.gps_device_id.trim()
          ? rawRich.gps_device_id.trim().slice(0, 64)
          : undefined,
      driver_license_no:
        typeof rawRich.driver_license_no === 'string' && rawRich.driver_license_no.trim()
          ? rawRich.driver_license_no.trim().toUpperCase().slice(0, 64)
          : licenseNo,
      insurance_policy:
        typeof rawRich.insurance_policy === 'string' && rawRich.insurance_policy.trim()
          ? rawRich.insurance_policy.trim().slice(0, 80)
          : undefined,
      roadworthy_verified: Boolean(rawRich.roadworthy_verified ?? true),
      un_ngo_certified: Boolean(rawRich.un_ngo_certified ?? false),
      cold_chain_certified: Boolean(rawRich.cold_chain_certified ?? hasReefer),
      notes:
        typeof rawRich.notes === 'string' && rawRich.notes.trim()
          ? rawRich.notes.trim().slice(0, 1000)
          : undefined,
      photo_urls: [],
      media: [],
    };

    const created = {
      id: persistedIds?.truckId || preTruckId,
      slug: normalizeSlug(plate),
      isSampleDemo: false,
      plate,
      model: String(body.make_model || 'Heavy Commercial Truck').trim(),
      type: truckType,
      driver: `${driverNameAr} (${phone})`,
      license: licenseNo,
      rate: effectiveDailyCents,
      perKmRateCents: effectivePerKmCents,
      pricingProfile,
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
      vin: initialRichProfile.vin_or_chassis,
      trailerSpec: String(body.trailer_spec || '12m Tri-Axle Reinforced Trailer').trim(),
      complianceItems: buildDefaultComplianceItems({ gccApproved, hasReefer }),
      lastPingAt: new Date().toISOString(),
      imageUrl: hasReefer ? '/images/media_reefer_cold_chain.jpg' : '/images/hero_yemen_gcc_corridor.jpg',
      richProfile: initialRichProfile,
      latitude: homeHub.latitude,
      longitude: homeHub.longitude,
    };
    store.trucks.unshift(created);
    persistTruckProfileOverride(created.id, {
      model: created.model,
      plate: created.plate,
      type: created.type,
      payloadKg: created.payloadKg,
      driver: created.driver,
      license: created.license,
      rate: created.rate,
      perKmRateCents: created.perKmRateCents,
      gcc_cross_border_approved: created.gcc_cross_border_approved,
      has_reefer_unit: created.has_reefer_unit,
      pricingProfile: created.pricingProfile,
      richProfile: initialRichProfile,
      archived: false,
    });
    syncMockStoreFromSqlite(store);
    return NextResponse.json(created, { status: 201 });
  }

  // PHASE 4: Update Truck Identity, Rich Profile, Availability, Pricing & Archive/Restore
  if (path[0] === 'fleet' && path[1] === 'units' && path[2] && path[3] === 'update') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Authentication required to update fleet units.' },
        { status: 401 }
      );
    }
    const truck = store.trucks.find((tr) => tr.id === path[2] || tr.slug === path[2]);
    if (!truck) {
      return NextResponse.json({ detail: 'Truck unit not found.' }, { status: 404 });
    }
    if (isSampleDemoTruck(truck)) {
      return NextResponse.json(
        { error: 'SAMPLE_LISTING_READ_ONLY', detail: 'Sample showcase trucks cannot be edited.' },
        { status: 400 }
      );
    }
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const isOwner =
      (truck.carrier_slug || '').toLowerCase() === (authUser.tenant_slug || '').toLowerCase();
    if (!isAdmin && !isOwner) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the truck owner or platform admin can update this truck.' },
        { status: 403 }
      );
    }

    const previousPlate = truck.plate;

    // Amend identity fields (name/make/model, plate, type, payload, driver, license, certifications)
    if (typeof body.model === 'string' && body.model.trim()) {
      truck.model = body.model.trim().slice(0, 120);
    } else if (typeof body.make_model === 'string' && body.make_model.trim()) {
      truck.model = body.make_model.trim().slice(0, 120);
    }
    if (typeof body.plate === 'string' && body.plate.trim()) {
      const nextPlate = body.plate.trim().toUpperCase().slice(0, 40);
      const conflict = store.trucks.find(
        (tr) => tr.id !== truck.id && !tr.deleted && normalizePlateKey(tr.plate) === normalizePlateKey(nextPlate)
      );
      if (conflict) {
        return NextResponse.json(
          { detail: 'Another truck with this plate number already exists.' },
          { status: 400 }
        );
      }
      truck.plate = nextPlate;
      truck.slug = normalizeSlug(nextPlate);
    }
    if (typeof body.type === 'string' && body.type.trim()) {
      truck.type = body.type.trim().toUpperCase().slice(0, 32);
    } else if (typeof body.truck_type === 'string' && body.truck_type.trim()) {
      truck.type = body.truck_type.trim().toUpperCase().slice(0, 32);
    }
    const rawPayload = body.payload_kg ?? body.payload_capacity_kg;
    if (rawPayload !== undefined && Number(rawPayload) > 0) {
      truck.payloadKg = Math.round(Number(rawPayload));
    }
    if (typeof body.driver === 'string' && body.driver.trim()) {
      truck.driver = body.driver.trim().slice(0, 140);
    }
    if (typeof body.license === 'string' && body.license.trim()) {
      truck.license = body.license.trim().toUpperCase().slice(0, 64);
    }
    if (typeof body.gcc_cross_border_approved === 'boolean') {
      truck.gcc_cross_border_approved = body.gcc_cross_border_approved;
    }
    if (typeof body.has_reefer_unit === 'boolean') {
      truck.has_reefer_unit = body.has_reefer_unit;
    }

    const allowedStatuses: TruckAvailabilityStatus[] = [
      'AVAILABLE_NOW',
      'AVAILABLE_SOON',
      'EN_ROUTE_LOADED',
      'NOT_AVAILABLE',
      'MAINTENANCE',
      'ARCHIVED',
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
    if (body.pricing_profile && typeof body.pricing_profile === 'object') {
      const normalizedPricing = normalizeTruckPricingProfile(
        body.pricing_profile as Record<string, unknown>,
        {
          dailyRateCents: truck.rate,
          perKmRateCents: truck.perKmRateCents,
        }
      );
      truck.pricingProfile = normalizedPricing;
      if (normalizedPricing.rate_per_km) {
        truck.perKmRateCents = Math.round(normalizedPricing.rate_per_km * 100);
      }
      if (normalizedPricing.daily_charter_rate) {
        truck.rate = Math.round(normalizedPricing.daily_charter_rate * 100);
      }
    }

    // Merge rich_profile & primary_photo_url
    const currentRich: TruckRichProfile = { ...(truck.richProfile || {}) };
    if (body.rich_profile && typeof body.rich_profile === 'object') {
      const rp = body.rich_profile as Record<string, unknown>;
      if (rp.year !== undefined) {
        currentRich.year = Number(rp.year) >= 1980 ? Math.round(Number(rp.year)) : undefined;
      }
      if (typeof rp.vin_or_chassis === 'string') {
        const cleanVin = rp.vin_or_chassis.trim().toUpperCase().slice(0, 64);
        currentRich.vin_or_chassis = cleanVin || undefined;
        truck.vin = cleanVin || undefined;
      }
      if (typeof rp.dimensions_m === 'string') {
        currentRich.dimensions_m = rp.dimensions_m.trim().slice(0, 64) || undefined;
      }
      if (rp.pallet_capacity !== undefined) {
        currentRich.pallet_capacity =
          Number(rp.pallet_capacity) > 0 ? Math.round(Number(rp.pallet_capacity)) : undefined;
      }
      if (rp.cbm_capacity !== undefined) {
        currentRich.cbm_capacity =
          Number(rp.cbm_capacity) > 0 ? Number(Number(rp.cbm_capacity).toFixed(2)) : undefined;
      }
      if (typeof rp.fuel_type === 'string') {
        currentRich.fuel_type = rp.fuel_type.trim().toUpperCase().slice(0, 24) || undefined;
      }
      if (typeof rp.gps_device_id === 'string') {
        currentRich.gps_device_id = rp.gps_device_id.trim().slice(0, 64) || undefined;
      }
      if (typeof rp.driver_license_no === 'string') {
        const cleanLic = rp.driver_license_no.trim().toUpperCase().slice(0, 64);
        currentRich.driver_license_no = cleanLic || undefined;
        if (cleanLic) truck.license = cleanLic;
      }
      if (typeof rp.insurance_policy === 'string') {
        currentRich.insurance_policy = rp.insurance_policy.trim().slice(0, 80) || undefined;
      }
      if (typeof rp.roadworthy_verified === 'boolean') {
        currentRich.roadworthy_verified = rp.roadworthy_verified;
      }
      if (typeof rp.un_ngo_certified === 'boolean') {
        currentRich.un_ngo_certified = rp.un_ngo_certified;
      }
      if (typeof rp.cold_chain_certified === 'boolean') {
        currentRich.cold_chain_certified = rp.cold_chain_certified;
        truck.has_reefer_unit = rp.cold_chain_certified;
      }
      if (typeof rp.notes === 'string') {
        currentRich.notes = rp.notes.trim().slice(0, 1000) || undefined;
      }
      if (typeof rp.primary_photo_url === 'string' && rp.primary_photo_url.trim()) {
        currentRich.primary_photo_url = rp.primary_photo_url.trim();
        truck.imageUrl = rp.primary_photo_url.trim();
        if (Array.isArray(currentRich.media)) {
          currentRich.media = currentRich.media.map((m) => ({
            ...m,
            isPrimary: m.url === rp.primary_photo_url,
          }));
        }
      }
    }
    if (typeof body.primary_photo_url === 'string' && body.primary_photo_url.trim()) {
      currentRich.primary_photo_url = body.primary_photo_url.trim();
      truck.imageUrl = body.primary_photo_url.trim();
      if (Array.isArray(currentRich.media)) {
        currentRich.media = currentRich.media.map((m) => ({
          ...m,
          isPrimary: m.url === body.primary_photo_url,
        }));
      }
    }
    truck.richProfile = currentRich;

    // Archive / Restore toggle (enforce Free-tier 1 active truck cap on restore/unarchive)
    if (typeof body.archived === 'boolean') {
      if (body.archived === false && Boolean(truck.archived)) {
        const tenantSlugForQuota = truck.carrier_slug || authUser.tenant_slug || '';
        if (tenantSlugForQuota) {
          const activeOther = countTenantActiveTrucks(store, tenantSlugForQuota, truck.id);
          const restoreBlocked = buildTruckQuotaLimitResponse(
            tenantSlugForQuota,
            activeOther,
            authUser.tenant_type,
            authUser.role,
            authUser.active_role
          );
          if (restoreBlocked) {
            return restoreBlocked;
          }
        }
      }
      truck.archived = body.archived;
      if (body.archived) {
        truck.archivedAt = new Date().toISOString();
        truck.status = 'ARCHIVED';
        truck.publicMarketplaceVisible = false;
      } else {
        truck.archivedAt = undefined;
        if (truck.status === 'ARCHIVED') {
          truck.status =
            typeof body.status === 'string' &&
            allowedStatuses.includes(body.status as TruckAvailabilityStatus) &&
            body.status !== 'ARCHIVED'
              ? (body.status as TruckAvailabilityStatus)
              : 'AVAILABLE_NOW';
        }
        truck.publicMarketplaceVisible = true;
      }
    }

    truck.lastPingAt = new Date().toISOString();
    const targetCarrierSlug = truck.carrier_slug || authUser.tenant_slug || '';
    const pgUpdated = await pgWriteTenantEntity(targetCarrierSlug, 'truck', {
      id: truck.id,
      plate: truck.plate,
      model: truck.model,
      type: truck.type,
      payload_kg: truck.payloadKg || 30000,
      daily_rental_rate_cents: truck.rate,
      per_km_rate_cents: truck.perKmRateCents || 225,
      pricing_profile: (truck.pricingProfile || {}) as unknown as Record<string, unknown>,
      status: truck.archived ? 'NOT_AVAILABLE' : truck.status,
      is_public_listed: !truck.archived && (truck.publicMarketplaceVisible ?? true),
      gcc_approved: Boolean(truck.gcc_cross_border_approved),
      latitude: truck.latitude,
      longitude: truck.longitude,
    });

    // Always persist identity fields into SQLite and rich profile / archive into enterprise_state.json
    try {
      const updatedSqlite = updateTruckIdentityInSqlite({
        id: truck.id,
        currentPlate: previousPlate,
        plate: truck.plate,
        model: truck.model,
        type: truck.type,
        payloadKg: truck.payloadKg,
        year: currentRich.year,
        cbmCapacity: currentRich.cbm_capacity,
        hasReeferUnit: truck.has_reefer_unit,
        gccApproved: truck.gcc_cross_border_approved,
        dailyRateCents: truck.rate,
        perKmRateCents: truck.perKmRateCents,
        status: truck.archived ? 'NOT_AVAILABLE' : truck.status,
        isPublicListed: !truck.archived && (truck.publicMarketplaceVisible ?? true),
      });
      if (!updatedSqlite && !pgUpdated) {
        persistFleetTruckUpsert({
          id: truck.id,
          carrierSlug: targetCarrierSlug,
          plate: truck.plate,
          model: truck.model,
          type: truck.type,
          payloadKg: truck.payloadKg,
          dailyRentalRateCents: truck.rate,
          perKmRateCents: truck.perKmRateCents,
          status: truck.archived ? 'NOT_AVAILABLE' : truck.status,
          isPublicListed: !truck.archived && (truck.publicMarketplaceVisible ?? true),
          gccCrossBorderApproved: truck.gcc_cross_border_approved,
          latitude: truck.latitude,
          longitude: truck.longitude,
        });
      }
    } catch {
      // Non-fatal fallback
    }

    persistTruckProfileOverride(truck.id, {
      model: truck.model,
      plate: truck.plate,
      type: truck.type,
      payloadKg: truck.payloadKg,
      driver: truck.driver,
      license: truck.license,
      rate: truck.rate,
      perKmRateCents: truck.perKmRateCents,
      status: truck.status,
      gcc_cross_border_approved: truck.gcc_cross_border_approved,
      has_reefer_unit: truck.has_reefer_unit,
      pricingProfile: truck.pricingProfile,
      richProfile: truck.richProfile,
      archived: Boolean(truck.archived),
      archivedAt: truck.archivedAt,
    });

    return NextResponse.json(truck);
  }

  // PHASE 4B: Safe Legacy Truck Ownership Claim & Admin Account Binding (e.g. 1/46850 Fuso)
  if (route === 'fleet/claim') {
    const authUser = getAuthenticatedUser(req);
    const truckIdInput = String(body.truck_id || '').trim();
    const plateInput = String(body.plate || '').trim();
    const plateKey = normalizePlateKey(plateInput);

    if (!truckIdInput && !plateKey) {
      return NextResponse.json(
        { detail: 'Please specify a truck_id or plate number to claim.' },
        { status: 400 }
      );
    }

    const truck = store.trucks.find((tr) => {
      if (truckIdInput && (tr.id === truckIdInput || tr.slug === truckIdInput)) return true;
      if (!plateKey) return false;
      return normalizePlateKey(tr.plate) === plateKey;
    });

    if (!truck) {
      return NextResponse.json(
        { detail: 'Truck listing not found for the supplied plate or ID.' },
        { status: 404 }
      );
    }

    if (isSampleDemoTruck(truck)) {
      return NextResponse.json(
        {
          code: 'SAMPLE_LISTING_READ_ONLY',
          detail: 'Sample/demo showcase trucks cannot be claimed. Only real legacy truck listings can be claimed.',
        },
        { status: 400 }
      );
    }

    const isAdminActor = Boolean(
      authUser && (authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS')
    );
    const isUnclaimed =
      truck.unclaimedLegacy === true ||
      (!truck.claimedAt && SEEDED_PLACEHOLDER_TENANT_SLUGS.has((truck.carrier_slug || '').toLowerCase()));

    if (!isUnclaimed && !isAdminActor) {
      return NextResponse.json(
        {
          code: 'TRUCK_ALREADY_CLAIMED',
          detail:
            'This truck is already bound to an active verified owner account. Contact Platform Operations if you need ownership transfer.',
          detail_ar:
            'هذه الشاحنة مرتبطة بالفعل بحساب مالك موثق ونشط. يرجى التواصل مع عمليات المنصة في حال رغبتك بنقل الملكية.',
        },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();

    // Path A: Admin binding / credential provisioning for a target owner
    if (isAdminActor && (body.target_email || body.target_tenant_slug)) {
      const targetEmail = String(body.target_email || '').trim().toLowerCase();
      const resetPassword = String(body.reset_password || '').trim();
      let targetUser = targetEmail
        ? store.users.find((u) => u.email.toLowerCase() === targetEmail)
        : undefined;

      if (!targetUser && targetEmail) {
        if (resetPassword.length < 8) {
          return NextResponse.json(
            { detail: 'When provisioning a new owner account, provide reset_password (min 8 chars).' },
            { status: 400 }
          );
        }
        const fullNameEn = String(body.full_name_en || targetEmail.split('@')[0]).trim();
        const fullNameAr = String(body.full_name_ar || fullNameEn).trim();
        const companyNameEn = String(body.company_name_en || `${fullNameEn} Transport`).trim();
        const companyNameAr = String(body.company_name_ar || companyNameEn).trim();
        const phone = String(body.phone || '+967770000000').trim();
        const tenantId = newSqliteUuid();
        const userId = newSqliteUuid();
        const rawSlug = normalizeSlug(String(body.target_tenant_slug || companyNameEn)) || `fleet-${tenantId.slice(0, 6)}`;
        const finalSlug = store.tenants.some((tn) => tn.slug === rawSlug)
          ? `${rawSlug}-${tenantId.slice(0, 4)}`
          : rawSlug;
        const passwordHash = hashPasswordScrypt(resetPassword);

        persistRegisteredTenantAndUser({
          tenantId,
          tenantSlug: finalSlug,
          companyNameEn,
          companyNameAr,
          track: 'CARRIER',
          currency: 'USD',
          locale: 'ar',
          brandingConfig: { primary_color: '#d97706', accent_color: '#10b981' },
          userId,
          email: targetEmail,
          phone,
          passwordHash,
          fullNameEn,
          fullNameAr,
          role: 'CARRIER_ADMIN',
        });

        const provisionedTenant: TenantPublicProfile = {
          id: tenantId,
          slug: finalSlug,
          tenant_type: 'CARRIER',
          name_en: companyNameEn,
          name_ar: companyNameAr,
          city_en: truck.city_en || "Sana'a",
          city_ar: truck.city_ar || 'صنعاء',
          country_iso2: 'YE',
          kyc_verified: false,
          rating: 5.0,
          completed_trips: 0,
          active_trucks_count: 1,
          active_loads_count: 0,
          corridors_en: ['All Yemen & GCC Corridors'],
          corridors_ar: ['جميع ممرات اليمن والخليج'],
          description_en: 'Verified carrier fleet linked via Trucker OS owner recovery.',
          description_ar: 'أسطول نقل تم ربطه عبر نظام توثيق ملكية الشاحنات في تراكر أُو إس.',
          contact_phone: phone,
          contact_email: targetEmail,
          dual_role_enabled: false,
          branding: { primary_color: '#d97706', accent_color: '#10b981', logo_initials: companyNameEn.slice(0, 2).toUpperCase() },
        };
        store.tenants.unshift(provisionedTenant);
        targetUser = {
          id: userId,
          email: targetEmail,
          phone,
          full_name_en: fullNameEn,
          full_name_ar: fullNameAr,
          role: 'CARRIER_ADMIN',
          active_role: 'CARRIER',
          available_roles: ['CARRIER'],
          avatar_url: '',
          bio_en: 'Fleet Owner',
          bio_ar: 'مالك شاحنة وأسطول',
          company_role_title: 'Fleet Owner',
          tenant_id: tenantId,
          tenant_slug: finalSlug,
          tenant_name_en: companyNameEn,
          tenant_name_ar: companyNameAr,
          tenant_type: 'CARRIER',
          linked_organizations: [
            {
              tenant_id: tenantId,
              slug: finalSlug,
              name_en: companyNameEn,
              name_ar: companyNameAr,
              tenant_type: 'CARRIER',
              roles: ['CARRIER'],
            },
          ],
          currency: 'USD',
          payout_currency: 'USD',
          locale: 'ar',
          whatsapp_verified: false,
          two_factor_enabled: false,
          two_factor_method: 'NONE',
          notification_preferences: { in_app: true, whatsapp: true, email: true },
          kyc_verified: false,
          onboarding_completed: false,
          is_active: true,
          password_hash: passwordHash,
        };
        store.users.unshift(targetUser);
      } else if (targetUser && resetPassword.length >= 8) {
        const newHash = hashPasswordScrypt(resetPassword);
        const pgReset = await pgUpdateUserPasswordHash({
          id: targetUser.id,
          email: targetUser.email,
          passwordHash: newHash,
          tenantSlug: targetUser.tenant_slug,
        });
        const isProdEnv =
          process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production';
        if (!pgReset.ok && (isProdEnv || pgReset.status !== 503)) {
          return NextResponse.json(
            { detail: pgReset.detail || 'Failed to persist password reset to PostgreSQL.' },
            { status: 500 }
          );
        }
        targetUser.password_hash = newHash;
        persistUserPasswordReset({ id: targetUser.id, email: targetUser.email, passwordHash: newHash });
      }

      if (!targetUser) {
        return NextResponse.json({ detail: 'Target owner account not found.' }, { status: 404 });
      }

      truck.carrier_slug = targetUser.tenant_slug;
      truck.carrier_name_en = targetUser.tenant_name_en;
      truck.carrier_name_ar = targetUser.tenant_name_ar;
      truck.unclaimedLegacy = false;
      truck.claimedOwnerEmail = targetUser.email;
      truck.claimedAt = nowIso;

      reassignTruckTenantInSqlite(truck.id, targetUser.tenant_slug);
      persistTruckOwnershipClaim({
        truckId: truck.id,
        plate: truck.plate,
        tenantSlug: targetUser.tenant_slug,
        tenantNameEn: targetUser.tenant_name_en,
        tenantNameAr: targetUser.tenant_name_ar,
        ownerEmail: targetUser.email,
        ownerPhone: targetUser.phone,
        claimedByUserId: targetUser.id,
        claimedAt: nowIso,
        claimedByRole: authUser!.role,
      });

      return NextResponse.json({
        claimed: true,
        adminBound: true,
        truck,
        owner: sanitizeUser(targetUser),
      });
    }

    // Path B: Authenticated owner claiming an unclaimed legacy truck into their own account
    if (authUser) {
      if (SEEDED_PLACEHOLDER_TENANT_SLUGS.has((authUser.tenant_slug || '').toLowerCase()) && !isAdminActor) {
        return NextResponse.json(
          {
            detail:
              'Please register or sign in with your own real carrier account to claim this truck (demo placeholder accounts cannot claim real trucks).',
          },
          { status: 400 }
        );
      }
      truck.carrier_slug = authUser.tenant_slug;
      truck.carrier_name_en = authUser.tenant_name_en;
      truck.carrier_name_ar = authUser.tenant_name_ar;
      truck.unclaimedLegacy = false;
      truck.claimedOwnerEmail = authUser.email;
      truck.claimedAt = nowIso;

      reassignTruckTenantInSqlite(truck.id, authUser.tenant_slug);
      persistTruckOwnershipClaim({
        truckId: truck.id,
        plate: truck.plate,
        tenantSlug: authUser.tenant_slug,
        tenantNameEn: authUser.tenant_name_en,
        tenantNameAr: authUser.tenant_name_ar,
        ownerEmail: authUser.email,
        ownerPhone: authUser.phone,
        claimedByUserId: authUser.id,
        claimedAt: nowIso,
        claimedByRole: authUser.role,
      });

      return NextResponse.json({
        claimed: true,
        provisioned: false,
        truck,
        user: sanitizeUser(authUser),
      });
    }

    // Path C: Self-service legacy owner without username/password yet — provision carrier account + claim
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const fullNameEn = String(body.full_name_en || body.full_name || '').trim();
    const fullNameAr = String(body.full_name_ar || fullNameEn).trim();
    const phone = String(body.phone || '').trim();
    const companyNameEn = String(body.company_name_en || `${fullNameEn} Fleet`).trim();
    const companyNameAr = String(body.company_name_ar || companyNameEn).trim();

    if (!email || !email.includes('@') || password.length < 8 || fullNameEn.length < 2 || phone.length < 6) {
      return NextResponse.json(
        {
          detail:
            'To claim this truck and create your owner credentials, provide full_name_en, phone, valid email, and a password (min 8 characters).',
          detail_ar:
            'لتوثيق ملكية الشاحنة وإنشاء حسابك، يرجى إدخال الاسم الكامل ورقم الهاتف وبريد إلكتروني صحيح وكلمة مرور لا تقل عن 8 أحرف.',
        },
        { status: 400 }
      );
    }

    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      return NextResponse.json(
        {
          detail: 'This email is already registered. Please sign in first, then click Claim Truck.',
          detail_ar: 'هذا البريد مسجل بالفعل. يرجى تسجيل الدخول أولاً ثم النقر على ربط ملكية الشاحنة.',
        },
        { status: 409 }
      );
    }

    const tenantId = newSqliteUuid();
    const userId = newSqliteUuid();
    const baseSlug = normalizeSlug(companyNameEn) || `carrier-${tenantId.slice(0, 6)}`;
    const finalSlug = store.tenants.some((tn) => tn.slug === baseSlug)
      ? `${baseSlug}-${tenantId.slice(0, 4)}`
      : baseSlug;
    const passwordHash = hashPasswordScrypt(password);

    try {
      persistRegisteredTenantAndUser({
        tenantId,
        tenantSlug: finalSlug,
        companyNameEn,
        companyNameAr,
        track: 'CARRIER',
        currency: 'USD',
        locale: 'ar',
        brandingConfig: { primary_color: '#d97706', accent_color: '#10b981' },
        userId,
        email,
        phone,
        passwordHash,
        fullNameEn,
        fullNameAr,
        role: 'CARRIER_ADMIN',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/UNIQUE/i.test(msg)) {
        return NextResponse.json(
          { detail: 'An account with this email or phone already exists. Please sign in first.' },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { detail: 'Unable to provision owner account in SQLite database.' },
        { status: 500 }
      );
    }

    const newTenant: TenantPublicProfile = {
      id: tenantId,
      slug: finalSlug,
      tenant_type: 'CARRIER',
      name_en: companyNameEn,
      name_ar: companyNameAr,
      city_en: truck.city_en || "Sana'a",
      city_ar: truck.city_ar || 'صنعاء',
      country_iso2: 'YE',
      kyc_verified: false,
      rating: 5.0,
      completed_trips: 0,
      active_trucks_count: 1,
      active_loads_count: 0,
      corridors_en: ['All Yemen & GCC Corridors'],
      corridors_ar: ['جميع ممرات اليمن والخليج'],
      description_en: 'Verified owner-operator account provisioned via Trucker OS legacy truck recovery.',
      description_ar: 'حساب ناقل تم تفعيله عبر توثيق ملكية الشاحنة في تراكر أُو إس.',
      contact_phone: phone,
      contact_email: email,
      dual_role_enabled: false,
      branding: {
        primary_color: '#d97706',
        accent_color: '#10b981',
        logo_initials: companyNameEn.slice(0, 2).toUpperCase(),
      },
    };
    const newUser: StoredUser = {
      id: userId,
      email,
      phone,
      full_name_en: fullNameEn,
      full_name_ar: fullNameAr,
      role: 'CARRIER_ADMIN',
      active_role: 'CARRIER',
      available_roles: ['CARRIER'],
      avatar_url: '',
      bio_en: 'Owner-Operator / Fleet Owner',
      bio_ar: 'مالك شاحنة وأسطول نقل',
      company_role_title: 'Fleet Owner',
      tenant_id: tenantId,
      tenant_slug: finalSlug,
      tenant_name_en: companyNameEn,
      tenant_name_ar: companyNameAr,
      tenant_type: 'CARRIER',
      linked_organizations: [
        {
          tenant_id: tenantId,
          slug: finalSlug,
          name_en: companyNameEn,
          name_ar: companyNameAr,
          tenant_type: 'CARRIER',
          roles: ['CARRIER'],
        },
      ],
      currency: 'USD',
      payout_currency: 'USD',
      locale: 'ar',
      whatsapp_verified: false,
      two_factor_enabled: false,
      two_factor_method: 'NONE',
      notification_preferences: { in_app: true, whatsapp: true, email: true },
      kyc_verified: false,
      onboarding_completed: false,
      is_active: true,
      password_hash: passwordHash,
    };

    store.tenants.unshift(newTenant);
    store.users.unshift(newUser);

    truck.carrier_slug = finalSlug;
    truck.carrier_name_en = companyNameEn;
    truck.carrier_name_ar = companyNameAr;
    truck.driver = `${fullNameAr} (${phone})`;
    truck.unclaimedLegacy = false;
    truck.claimedOwnerEmail = email;
    truck.claimedAt = nowIso;

    reassignTruckTenantInSqlite(truck.id, finalSlug);
    persistTruckOwnershipClaim({
      truckId: truck.id,
      plate: truck.plate,
      tenantSlug: finalSlug,
      tenantNameEn: companyNameEn,
      tenantNameAr: companyNameAr,
      ownerEmail: email,
      ownerPhone: phone,
      claimedByUserId: userId,
      claimedAt: nowIso,
      claimedByRole: 'CARRIER_ADMIN',
    });

    const token = createSignedSessionToken(newUser);
    const res = NextResponse.json(
      {
        claimed: true,
        provisioned: true,
        authenticated: true,
        access_token: token,
        user: sanitizeUser(newUser),
        tenant: newTenant,
        truck,
      },
      { status: 201 }
    );
    return attachSessionCookie(req, res, token);
  }

  // PHASE 4: Direct Truck Rental Request (Shipper -> Carrier)
  if (route === 'fleet/rentals') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to request truck rentals.' }, { status: 401 });
    }
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const truckId = String(body.truck_id || '').trim();
    const truck = store.trucks.find((tr) => tr.id === truckId || tr.slug === truckId);
    if (!truck) {
      return NextResponse.json({ detail: 'Selected truck not found.' }, { status: 404 });
    }
    if (isSampleDemoTruck(truck)) {
      return NextResponse.json(
        {
          code: 'SAMPLE_LISTING_READ_ONLY',
          detail: 'Sample/demo showcase trucks are read-only previews and cannot be rented.',
        },
        { status: 400 }
      );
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
      carrierSlug: truck.carrier_slug || '',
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
      idempotencyKey: `rental-req:${rental.id}`,
      category: 'DIRECT_RENTAL',
      priority: 'HIGH',
      titleEn: `Direct Truck Rental Request — ${rental.referenceCode}`,
      titleAr: `طلب تأجير شاحنة مباشر — ${rental.referenceCode}`,
      bodyEn: `${rental.shipperNameEn} requested ${rental.truckPlate} for ${rental.days} day(s) (${originHubCode} → ${destinationHubCode}).`,
      bodyAr: `طلب ${rental.shipperNameAr} تأجير الشاحنة ${rental.truckPlate} لمدة ${rental.days} أيام (${originHubCode} ← ${destinationHubCode}).`,
      deepLink: `/truck-portal?tab=TRIPS&entityId=${encodeURIComponent(rental.id)}`,
      operationId: rental.id,
      source: {
        href: `/truck-portal?tab=TRIPS&entityId=${encodeURIComponent(rental.id)}`,
        portal: 'truck-portal',
        tab: 'TRIPS',
        entityType: 'DIRECT_RENTAL',
        entityId: rental.id,
        operationId: rental.id,
        labelEn: `Carrier Trips · ${rental.referenceCode}`,
        labelAr: `رحلات الناقل · ${rental.referenceCode}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
    });
    return NextResponse.json(rental, { status: 201 });
  }

  // PHASE 4: Carrier Responds to Direct Truck Rental (ACCEPT / COUNTER / DECLINE)
  if (path[0] === 'fleet' && path[1] === 'rentals' && path[2] && path[3] === 'respond') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to respond to rentals.' }, { status: 401 });
    }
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
      idempotencyKey: `rental-accept:${rental.id}:${linkedShipment.id}`,
      category: 'DIRECT_RENTAL',
      priority: 'HIGH',
      titleEn: `Truck Rental Confirmed — ${linkedShipment.ref}`,
      titleAr: `تم تأكيد تأجير الشاحنة — ${linkedShipment.ref}`,
      bodyEn: `${rental.carrierNameEn} accepted ${rental.truckPlate} for ${rental.days} day(s). Live tracking & chat are active.`,
      bodyAr: `وافق ${rental.carrierNameAr} على تأجير ${rental.truckPlate} لمدة ${rental.days} أيام. التتبع والمحادثة مفعلان.`,
      deepLink: `/shipments/${linkedShipment.id}?section=tracking`,
      operationId: linkedShipment.id,
      source: {
        href: `/shipments/${linkedShipment.id}?section=tracking`,
        portal: 'shipments',
        section: 'tracking',
        entityType: 'SHIPMENT',
        entityId: linkedShipment.id,
        operationId: linkedShipment.id,
        labelEn: `Rental Confirmed · ${linkedShipment.ref}`,
        labelAr: `تأكيد التأجير · ${linkedShipment.ref}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      emailTemplate: 'BID_AWARD_RENTAL',
    });

    return NextResponse.json({
      rental,
      shipment: linkedShipment,
      linked_shipment: linkedShipment,
      operation: buildShipmentOperationDetail(linkedShipment.id, { publicMask: false }),
    });
  }

  // PHASE 4 + PHASE 12: Publish Direct Shipment with Tenant Scope, Capability Matrix, Global Ports, Incoterms 2020 & Integer Cents
  if (route === 'shipments/publish') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to publish shipments.' }, { status: 401 });
    }
    const shipAccess = resolveWorkspaceActionCapabilities(
      authUser.tenant_type,
      authUser.role,
      authUser.active_role
    );
    if (!shipAccess.canSubmitOperationsForms) {
      return NextResponse.json(
        {
          code: 'SHIPMENT_PUBLISH_ROLE_FORBIDDEN',
          detail: 'Forbidden: Read-only VIEWER role cannot publish shipments.',
        },
        { status: 403 }
      );
    }
    const shipCapability = getTenantCapabilityProfile(authUser.tenant_type, authUser.role);
    const allowedShipmentPublisherTypes = new Set([
      'SHIPPER_COMMERCIAL',
      'UN_NGO_HUMANITARIAN',
      'FREIGHT_FORWARDER_3PL',
      'WAREHOUSE_OPERATOR',
      'PLATFORM_SUPER_ADMIN',
    ]);
    if (!allowedShipmentPublisherTypes.has(shipCapability.canonicalType)) {
      return NextResponse.json(
        {
          code: 'SHIPMENT_PUBLISH_TENANT_FORBIDDEN',
          detail: `Forbidden: Tenant type ${shipCapability.canonicalType} cannot publish shipper loads.`,
        },
        { status: 403 }
      );
    }
    const isSuperAdmin =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'PLATFORM_OPS' ||
      shipCapability.canonicalType === 'PLATFORM_SUPER_ADMIN';
    const requestedTenantSlug = String(
      body.tenant_slug || req.headers.get('x-tenant-slug') || ''
    )
      .trim()
      .toLowerCase();
    const myTenantSlug = String(authUser.tenant_slug || '').trim().toLowerCase();
    if (!isSuperAdmin && requestedTenantSlug && myTenantSlug && requestedTenantSlug !== myTenantSlug) {
      return NextResponse.json(
        {
          code: 'CROSS_TENANT_SHIPMENT_FORBIDDEN',
          detail: 'Forbidden: Cross-tenant shipment publishing is blocked by enforce_tenant_scope.',
        },
        { status: 403 }
      );
    }
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const titleAr = String(body.title_ar || '').trim();
    const titleEn = String(body.title_en || '').trim() || titleAr;
    if (titleAr.length < 2) {
      return NextResponse.json({ detail: 'Cargo description is required.' }, { status: 400 });
    }

    const originCode = String(body.origin_port_code || body.origin_hub_code || 'YE-HOD').toUpperCase();
    const destCode = String(body.destination_port_code || body.destination_hub_code || 'YE-SAH').toUpperCase();
    const originHub = REGIONAL_HUBS.find((h) => h.hub_code === originCode) || REGIONAL_HUBS[2];
    const destHub = REGIONAL_HUBS.find((h) => h.hub_code === destCode) || REGIONAL_HUBS[0];

    const originEn = String(body.origin_label || originHub.name_en).split('|')[0].trim();
    const destEn = String(body.destination_label || destHub.name_en).split('|')[0].trim();
    const originAr = String(body.origin_label || originHub.name_ar).split('|')[0].trim();
    const destAr = String(body.destination_label || destHub.name_ar).split('|')[0].trim();
    const transportMode = String(body.transport_mode || 'ROAD').trim().toUpperCase().slice(0, 48);
    const incoterms2020 = String(body.incoterms_2020 || '').trim().toUpperCase().slice(0, 24) || undefined;
    const distKm = Math.max(
      70,
      Math.round(haversineKm(originHub.latitude, originHub.longitude, destHub.latitude, destHub.longitude) * 1.26)
    );
    const rawQtySlots = Array.isArray(body.quantity_slots)
      ? (body.quantity_slots as Record<string, unknown>[])
      : [];
    const normalizedQtySlots = rawQtySlots
      .map((s) => ({
        unit_code: String(s?.unit_code || 'CBM').trim().toUpperCase(),
        custom_unit_label: s?.custom_unit_label
          ? String(s.custom_unit_label).trim().slice(0, 80)
          : undefined,
        quantity: Math.max(0, Number(s?.quantity || 0)),
      }))
      .filter((s) => s.unit_code.length > 0);
    const derivedFromQtySlots =
      normalizedQtySlots.length > 0
        ? deriveLegacyMetricsFromQuantitySlots(normalizedQtySlots)
        : null;
    const cargoWeightKg = Math.max(
      100,
      Math.round(
        Number(
          body.cargo_weight_kg ||
            (Number(body.weight_mt || 0) > 0
              ? Number(body.weight_mt) * 1000
              : derivedFromQtySlots?.weight_kg || 24000)
        )
      )
    );
    const weightMt =
      Number(body.weight_mt || 0) > 0
        ? Math.round(Number(body.weight_mt) * 1000) / 1000
        : derivedFromQtySlots && derivedFromQtySlots.weight_mt > 0
          ? derivedFromQtySlots.weight_mt
          : Math.round((cargoWeightKg / 1000) * 1000) / 1000;
    const volumeCbm =
      Number(body.volume_cbm || body.volume_m3 || body.cargo_volume_cbm || 0) > 0
        ? Number(body.volume_cbm || body.volume_m3 || body.cargo_volume_cbm)
        : derivedFromQtySlots && derivedFromQtySlots.volume_cbm > 0
          ? derivedFromQtySlots.volume_cbm
          : undefined;
    const palletCount =
      Number(body.pallet_count || 0) > 0
        ? Math.round(Number(body.pallet_count))
        : derivedFromQtySlots && derivedFromQtySlots.pallet_count > 0
          ? derivedFromQtySlots.pallet_count
          : undefined;

    const rawPricingObj: Record<string, unknown> =
      body.pricing_profile && typeof body.pricing_profile === 'object'
        ? { ...(body.pricing_profile as Record<string, unknown>) }
        : {
            pricing_mode: body.pricing_mode || 'PER_LOAD',
            currency: body.currency || 'USD',
            unit_rate: body.unit_rate,
            quantity: body.quantity,
            total_price: body.total_price ?? body.target_rate_usd,
            pallet_count: palletCount,
            volume_cbm: volumeCbm,
            weight_mt: weightMt,
            weight_kg: cargoWeightKg,
            origin: originEn,
            destination: destEn,
            distance_km: distKm,
            partial_load: Boolean(body.partial_load),
          };
    const rawHumanitarian =
      body.humanitarian && typeof body.humanitarian === 'object'
        ? (body.humanitarian as Record<string, unknown>)
        : rawPricingObj.humanitarian && typeof rawPricingObj.humanitarian === 'object'
          ? (rawPricingObj.humanitarian as Record<string, unknown>)
          : authUser.tenant_type === 'NGO_HUMANITARIAN'
            ? {
                is_humanitarian: true,
                cluster: 'MULTI_SECTOR_RELIEF',
                convoy_size: 1,
                deconfliction_status: 'PENDING_SUBMISSION',
                dedicated_humanitarian_only: true,
                cold_chain_telemetry_required: Boolean(body.requires_temp_control),
                commercial_platform_fee_pct: 0,
              }
            : null;
    if (rawHumanitarian) {
      rawPricingObj.humanitarian = {
        ...rawHumanitarian,
        is_humanitarian: true,
        commercial_platform_fee_pct: 0,
      };
    }
    const shipmentPricingProfile = normalizeShipmentPricingProfile(rawPricingObj, {
      cargoWeightKg,
      distanceKm: distKm,
      totalRateCents:
        typeof body.target_rate_cents === 'number' && Number.isSafeInteger(body.target_rate_cents) && body.target_rate_cents > 0
          ? body.target_rate_cents
          : Math.round(Number(body.target_rate_usd || 1450) * 100),
    });
    const calculatedQuote = calculateShipmentTotalQuote(shipmentPricingProfile);
    const rateCents =
      typeof body.target_rate_cents === 'number' && Number.isSafeInteger(body.target_rate_cents) && body.target_rate_cents > 0
        ? body.target_rate_cents
        : calculatedQuote.totalUsdCents > 0
          ? calculatedQuote.totalUsdCents
          : Math.round(Number(body.target_rate_usd || 1450) * 100);
    shipmentPricingProfile.total_price = Math.round(rateCents) / 100;

    const bookingRaw = String(body.booking_mode || 'PUBLIC_BID').toUpperCase() as BookingMode;
    const bookingMode: BookingMode =
      bookingRaw === 'DIRECT_RENTAL' || bookingRaw === 'MANAGED_RATE' ? bookingRaw : 'PUBLIC_BID';
    const ref = `TRK-YE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;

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
      id: newSqliteUuid(),
      slug: normalizeSlug(ref),
      ref,
      trackingToken: ref,
      bookingMode,
      titleEn,
      titleAr,
      route: `${originEn} -> ${destEn}`,
      routeAr: `${originAr} ← ${destAr}`,
      originHubCode: originCode,
      destinationHubCode: destCode,
      cargoWeightKg,
      weightMt,
      volumeCbm,
      palletCount,
      pricingProfile: {
        ...shipmentPricingProfile,
        ...(transportMode ? { transport_mode: transportMode } : {}),
        ...(incoterms2020 ? { incoterms_2020: incoterms2020 } : {}),
        ...(normalizedQtySlots.length > 0 ? { quantity_slots: normalizedQtySlots } : {}),
      } as typeof shipmentPricingProfile,
      humanitarian: shipmentPricingProfile.humanitarian,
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

    await pgWriteTenantEntity(actor.tenantSlug, 'shipment', {
      id: created.id,
      reference_code: created.ref,
      origin_hub_code: created.originHubCode,
      destination_hub_code: created.destinationHubCode,
      origin_address_en: originEn,
      origin_address_ar: originAr,
      destination_address_en: destEn,
      destination_address_ar: destAr,
      title_en: created.titleEn,
      title_ar: created.titleAr,
      commodity_category: created.commodityCategory,
      required_truck_type: created.requiredTruckType,
      cargo_weight_kg: cargoWeightKg,
      weight_mt: weightMt,
      volume_cbm: volumeCbm || 24,
      pallet_count: palletCount ?? null,
      distance_km: distKm,
      requires_temperature_control: created.requiresTempControl,
      target_temp_celsius: created.targetTempCelsius,
      contact_phone: created.contactPhone,
      target_rate_cents: rateCents,
      currency: shipmentPricingProfile.currency,
      pricing_mode: shipmentPricingProfile.pricing_mode,
      unit_rate_cents: shipmentPricingProfile.unit_rate
        ? Math.round(shipmentPricingProfile.unit_rate * 100)
        : 0,
      pricing_quantity: calculatedQuote.effectiveQuantity,
      pricing_profile: shipmentPricingProfile as unknown as Record<string, unknown>,
    });

    const matchedTrucks = matchTrucksToShipment(store.trucks, {
      origin: originEn,
      destination: destEn,
      distanceKm: distKm,
      palletCount,
      weightMt,
      weightKg: cargoWeightKg,
      volumeCbm,
      targetRateUsdCents: rateCents,
      pricingMode: shipmentPricingProfile.pricing_mode,
      partialLoad: shipmentPricingProfile.partial_load,
      requiredTruckType: created.requiredTruckType,
      requiresTempControl: created.requiresTempControl,
    }).slice(0, 6);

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

    return NextResponse.json({ ...created, matched_trucks: matchedTrucks }, { status: 201 });
  }

  // Receipt-backed Official Vouchers (سند), 24h Standby Logging, Proof Bundle & Shipper Settlement
  if (path[0] === 'shipments' && path[1] && path[2] === 'expenses' && path[3]) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        { detail: 'Authentication required to manage shipment expenses and proof documents.' },
        { status: 401 }
      );
    }
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (isSampleDemoShipment(shipment)) {
      return NextResponse.json(
        {
          code: 'SAMPLE_LISTING_READ_ONLY',
          detail: 'Sample/demo showcase shipments are read-only previews and cannot record real expenses or proofs.',
        },
        { status: 400 }
      );
    }
    if (isCustomsBrokerUser(authUser) && !isAuthorizedBrokerForShipment(authUser, shipment)) {
      return NextResponse.json(
        { detail: 'Forbidden: Only an AUTHORIZED assigned customs broker may attach expenses or proofs to this shipment.' },
        { status: 403 }
      );
    }
    const actor = resolveActorMeta(authUser, isCustomsBrokerUser(authUser) ? 'BROKER' : 'CARRIER');
    const persistShipmentExpenses = async () => {
      await pgWriteTenantEntity(shipment.shipperSlug || actor.tenantSlug || 'trucker-ye', 'shipment', {
        id: shipment.id,
        reference_code: shipment.ref,
        title_en: shipment.titleEn,
        title_ar: shipment.titleAr,
        origin_hub_code: shipment.originHubCode || 'YE-HOD',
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
    };

    const action = path[3];

    if (action === 'voucher') {
      const voucherNumber = String(body.voucher_number || '').trim();
      const authorityName = String(body.authority_name || '').trim();
      const rawAmount = Number(body.amount);
      if (!voucherNumber || !authorityName || !Number.isFinite(rawAmount) || rawAmount <= 0) {
        return NextResponse.json(
          {
            detail:
              'Official voucher number (رقم السند), issuing authority (الجهة), and positive amount are required.',
          },
          { status: 400 }
        );
      }
      const rawCurr = String(body.currency || 'USD').toUpperCase() as CurrencyCode;
      const currency: CurrencyCode = CURRENCY_CODES.includes(rawCurr) ? rawCurr : 'USD';
      const ratePerUsd = CURRENCY_SPECS[currency]?.defaultRatePerUsd || 1;
      const amountUsdCents = Math.max(1, Math.round((rawAmount / ratePerUsd) * 100));
      const validCats: OfficialVoucherCategory[] = [
        'HIGHWAY_TOLL',
        'BORDER_CUSTOMS',
        'PORT_GATE_FEE',
        'WEIGHBRIDGE_FEE',
        'SECURITY_CHECKPOINT',
        'ESCORT_PERMIT',
        'MUNICIPAL_TAX',
        'OTHER_OFFICIAL',
      ];
      const rawCat = String(body.category || 'OTHER_OFFICIAL').toUpperCase() as OfficialVoucherCategory;
      const category: OfficialVoucherCategory = validCats.includes(rawCat) ? rawCat : 'OTHER_OFFICIAL';

      const voucher: ShipmentOfficialVoucher = {
        id: `vnd-${crypto.randomUUID().slice(0, 8)}`,
        shipmentId: shipment.id,
        voucherNumber,
        authorityName,
        category,
        amountUsdCents,
        originalAmount: rawAmount,
        currency,
        receiptAttachmentUrl: String(body.receipt_attachment_url || body.receipt_attachment || '').trim() || undefined,
        receiptFileName: String(body.receipt_file_name || '').trim() || undefined,
        notes: String(body.notes || '').trim() || undefined,
        status: 'PENDING_REVIEW',
        submittedByName: actor.name,
        submittedByRole: actor.role,
        submittedAt: new Date().toISOString(),
      };
      shipment.officialVouchers = [voucher, ...(shipment.officialVouchers || [])];
      await persistShipmentExpenses();

      const summary = calculateShipmentExpenseSettlement(
        shipment.rate,
        shipment.officialVouchers,
        shipment.standbyLogs || [],
        shipment.proofBundle
      );
      return NextResponse.json({ voucher, summary }, { status: 201 });
    }

    if (action === 'standby') {
      const waitingHours = Number(body.waiting_hours);
      if (!Number.isFinite(waitingHours) || waitingHours <= 0) {
        return NextResponse.json({ detail: 'waiting_hours must be a positive number.' }, { status: 400 });
      }
      const validStages: StandbyLocationStage[] = ['LOADING', 'UNLOADING', 'BORDER', 'PORT'];
      const rawStage = String(body.location_stage || 'PORT').toUpperCase() as StandbyLocationStage;
      const locationStage: StandbyLocationStage = validStages.includes(rawStage) ? rawStage : 'PORT';
      const assignedTruck = shipment.assignedTruckId
        ? store.trucks.find((tr) => tr.id === shipment.assignedTruckId)
        : undefined;
      const truckProf = assignedTruck?.pricingProfile
        ? normalizeTruckPricingProfile(assignedTruck.pricingProfile)
        : undefined;
      const truckType = String(body.truck_type || assignedTruck?.type || shipment.requiredTruckType || 'FLATBED_12M');
      const graceHours =
        body.grace_hours !== undefined && Number.isFinite(Number(body.grace_hours))
          ? Math.max(0, Number(body.grace_hours))
          : (truckProf?.standby_grace_hours ?? 12);
      const ratePer24h =
        body.rate_per_24h !== undefined && Number(body.rate_per_24h) > 0
          ? Number(body.rate_per_24h)
          : (truckProf?.standby_rate_per_24h ?? getDefaultStandby24hRate(truckType));
      const isReefer =
        Boolean(body.is_reefer) ||
        Boolean(shipment.requiresTempControl) ||
        truckType.toUpperCase().includes('REEFER');
      const reeferSurcharge =
        body.reefer_standby_per_24h !== undefined && Number(body.reefer_standby_per_24h) >= 0
          ? Number(body.reefer_standby_per_24h)
          : (truckProf?.reefer_standby_per_24h ?? 0);
      const rawCurr = String(body.currency || truckProf?.standby_currency || 'USD').toUpperCase() as CurrencyCode;
      const currency: CurrencyCode = CURRENCY_CODES.includes(rawCurr) ? rawCurr : 'USD';

      const calc = calculateStandbyCharge({
        waitingHours,
        graceHours,
        ratePer24h,
        reeferStandbyPer24h: reeferSurcharge,
        isReefer,
        standbyEnabled: true,
      });

      const standbyLog: ShipmentStandbyLog = {
        id: `stb-${crypto.randomUUID().slice(0, 8)}`,
        shipmentId: shipment.id,
        locationStage,
        waitingHours,
        graceHours,
        billableHours: calc.billableHours,
        billable24hBlocks: calc.billable24hBlocks,
        ratePer24hUsd: ratePer24h,
        reeferSurchargePer24hUsd: isReefer && reeferSurcharge > 0 ? reeferSurcharge : undefined,
        totalUsdCents: calc.totalUsdCents,
        currency,
        notes: String(body.notes || '').trim() || undefined,
        status: 'PENDING_REVIEW',
        loggedByName: actor.name,
        loggedAt: new Date().toISOString(),
      };
      shipment.standbyLogs = [standbyLog, ...(shipment.standbyLogs || [])];
      await persistShipmentExpenses();

      const summary = calculateShipmentExpenseSettlement(
        shipment.rate,
        shipment.officialVouchers || [],
        shipment.standbyLogs,
        shipment.proofBundle
      );
      return NextResponse.json({ standbyLog, calc, summary }, { status: 201 });
    }

    if (action === 'proof-bundle') {
      const cur = shipment.proofBundle || { isComplete: false };
      const nextBundle = evaluateProofBundle({
        ...cur,
        deliveryNoteRef:
          body.delivery_note_ref !== undefined
            ? String(body.delivery_note_ref || '').trim() || undefined
            : cur.deliveryNoteRef,
        deliveryNoteUrl:
          body.delivery_note_url !== undefined
            ? String(body.delivery_note_url || '').trim() || undefined
            : cur.deliveryNoteUrl,
        epodRef:
          body.epod_ref !== undefined
            ? String(body.epod_ref || '').trim() || undefined
            : cur.epodRef,
        epodUrl:
          body.epod_url !== undefined
            ? String(body.epod_url || '').trim() || undefined
            : cur.epodUrl,
        epodSignerName:
          body.epod_signer_name !== undefined
            ? String(body.epod_signer_name || '').trim() || undefined
            : cur.epodSignerName,
        signedWaybillRef:
          body.signed_waybill_ref !== undefined
            ? String(body.signed_waybill_ref || '').trim() || undefined
            : cur.signedWaybillRef,
        signedWaybillUrl:
          body.signed_waybill_url !== undefined
            ? String(body.signed_waybill_url || '').trim() || undefined
            : cur.signedWaybillUrl,
        updatedAt: new Date().toISOString(),
      });
      shipment.proofBundle = nextBundle;
      await persistShipmentExpenses();

      const summary = calculateShipmentExpenseSettlement(
        shipment.rate,
        shipment.officialVouchers || [],
        shipment.standbyLogs || [],
        shipment.proofBundle
      );
      return NextResponse.json({ proofBundle: nextBundle, summary });
    }

    if (action === 'settle') {
      const role = String(authUser.role || '').toUpperCase();
      const activeRole = String(authUser.active_role || '').toUpperCase();
      const allowed =
        ['SUPER_ADMIN', 'PLATFORM_OPS', 'SHIPPER_ADMIN', 'BROKER_AGENT', 'ACCOUNTANT', 'WAREHOUSE_MANAGER'].includes(role) ||
        ['SHIPPER', 'BROKER', 'ADMIN'].includes(activeRole);
      if (!allowed) {
        return NextResponse.json(
          { detail: 'Only authorized Shipper, Accountant, or Platform Admin users may approve or settle expenses.' },
          { status: 403 }
        );
      }

      const itemKind = String(body.item_kind || 'VOUCHER').toUpperCase();
      const itemId = String(body.item_id || '').trim();
      const decision = String(body.decision || '').toUpperCase();
      const settlementRef = String(body.settlement_ref || '').trim() || `STL-${shipment.ref}-${Date.now().toString().slice(-4)}`;
      const statusMap: Record<string, OfficialVoucherStatus> = {
        APPROVE: 'APPROVED',
        REJECT: 'REJECTED',
        PAY: 'PAID',
      };
      const nextStatus = statusMap[decision];
      if (!itemId || !nextStatus) {
        return NextResponse.json(
          { detail: 'item_id and decision (APPROVE | REJECT | PAY) are required.' },
          { status: 400 }
        );
      }

      const nowIso = new Date().toISOString();
      let updatedItem: ShipmentOfficialVoucher | ShipmentStandbyLog | null = null;

      if (itemKind === 'STANDBY') {
        const list = shipment.standbyLogs || [];
        const target = list.find((s) => s.id === itemId);
        if (!target) {
          return NextResponse.json({ detail: 'Standby log not found.' }, { status: 404 });
        }
        target.status = nextStatus;
        target.reviewedByName = actor.name;
        target.reviewedAt = nowIso;
        if (nextStatus === 'PAID') {
          target.paidAt = nowIso;
          target.settlementRef = settlementRef;
        }
        updatedItem = target;
      } else {
        const list = shipment.officialVouchers || [];
        const target = list.find((v) => v.id === itemId);
        if (!target) {
          return NextResponse.json({ detail: 'Official voucher (سند) not found.' }, { status: 404 });
        }
        target.status = nextStatus;
        target.reviewedByName = actor.name;
        target.reviewedAt = nowIso;
        if (nextStatus === 'PAID') {
          target.paidAt = nowIso;
          target.settlementRef = settlementRef;
        }
        updatedItem = target;
      }

      await persistShipmentExpenses();
      const summary = calculateShipmentExpenseSettlement(
        shipment.rate,
        shipment.officialVouchers || [],
        shipment.standbyLogs || [],
        shipment.proofBundle
      );
      return NextResponse.json({ item: updatedItem, summary });
    }
  }

  // PHASE 4: Carrier Places Bid or Instant-Books a Managed Load
  if (path[0] === 'shipments' && path[1] && path[2] === 'bids' && path.length === 3) {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to submit shipment bids.' }, { status: 401 });
    }
    const actor = resolveActorMeta(authUser, 'CARRIER');
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (isSampleDemoShipment(shipment)) {
      return NextResponse.json(
        {
          code: 'SAMPLE_LISTING_READ_ONLY',
          detail: 'Sample/demo showcase shipments are read-only previews and cannot accept real bids or instant bookings.',
        },
        { status: 400 }
      );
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
      idempotencyKey: `load-bid:${shipment.id}:${bid.id}`,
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
      deepLink: instantBook
        ? `/shipments/${shipment.id}?section=tracking`
        : `/shipper-portal?tab=BIDS&entityId=${encodeURIComponent(shipment.id)}`,
      operationId: shipment.id,
      source: {
        href: instantBook
          ? `/shipments/${shipment.id}?section=tracking`
          : `/shipper-portal?tab=BIDS&entityId=${encodeURIComponent(shipment.id)}`,
        portal: instantBook ? 'shipments' : 'shipper-portal',
        tab: instantBook ? undefined : 'BIDS',
        section: instantBook ? 'tracking' : 'bids',
        entityType: 'SHIPMENT_BID',
        entityId: bid.id,
        operationId: shipment.id,
        labelEn: instantBook ? `Booking Confirmed · ${shipment.ref}` : `Shipper Bids · ${shipment.ref}`,
        labelAr: instantBook ? `تأكيد الحجز · ${shipment.ref}` : `عروض النقل · ${shipment.ref}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      whatsappPhone: shipment.contactPhone,
      emailTemplate: 'BID_AWARD_RENTAL',
    });

    return NextResponse.json(
      { bid, operation: buildShipmentOperationDetail(shipment.id, { publicMask: false }) },
      { status: 201 }
    );
  }

  // PHASE 4: Shipper Awards, Counters, or Declines a Carrier Bid
  if (path[0] === 'shipments' && path[1] && path[2] === 'bids' && path[3] && path[4] === 'decision') {
    const authUser = getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to decide shipment bids.' }, { status: 401 });
    }
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (isSampleDemoShipment(shipment)) {
      return NextResponse.json(
        {
          code: 'SAMPLE_LISTING_READ_ONLY',
          detail: 'Sample/demo showcase shipments are read-only previews and cannot award or counter bids.',
        },
        { status: 400 }
      );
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
      idempotencyKey: `bid-award:${shipment.id}:${bid.id}`,
      category: 'MARKETPLACE_BID',
      priority: 'HIGH',
      titleEn: `Bid Awarded — ${shipment.ref}`,
      titleAr: `تمت ترسية الشحنة لك — ${shipment.ref}`,
      bodyEn: `${actor.tenantNameEn} awarded ${shipment.ref} at $${(shipment.rate / 100).toFixed(2)}. Ready for dispatch.`,
      bodyAr: `رسّى ${actor.tenantNameAr} الشحنة ${shipment.ref} بقيمة $${(shipment.rate / 100).toFixed(2)}. جاهز للانطلاق.`,
      deepLink: `/shipments/${shipment.id}?section=tracking`,
      operationId: shipment.id,
      source: {
        href: `/shipments/${shipment.id}?section=tracking`,
        portal: 'shipments',
        section: 'tracking',
        entityType: 'SHIPMENT_AWARD',
        entityId: shipment.id,
        operationId: shipment.id,
        labelEn: `Awarded Trip · ${shipment.ref}`,
        labelAr: `ترسية الرحلة · ${shipment.ref}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      whatsappPhone: shipment.contactPhone,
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
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to transition shipment status.' }, { status: 401 });
    }
    const shipment = findShipmentByAnyIdentifier(path[1]);
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    if (isSampleDemoShipment(shipment)) {
      return NextResponse.json(
        {
          code: 'SAMPLE_LISTING_READ_ONLY',
          detail: 'Sample/demo showcase shipments are read-only previews and cannot transition live status.',
        },
        { status: 400 }
      );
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
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to ingest telemetry pings.' }, { status: 401 });
    }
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
        recipientTenantSlug: shipment.shipperSlug,
        recipientRoleScope: 'ALL',
        idempotencyKey: `geo:${shipment.id}:${geofenceState}:${healthStatus}:${ping.recordedAt.slice(0, 16)}`,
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
        deepLink: `/shipments/${shipment.id}?section=tracking`,
        operationId: shipment.id,
        source: {
          href: `/shipments/${shipment.id}?section=tracking`,
          portal: 'shipments',
          section: 'tracking',
          entityType: 'GEOFENCE_PING',
          entityId: shipment.id,
          operationId: shipment.id,
          labelEn: `Live Geofence · ${shipment.ref}`,
          labelAr: `السياج الجغرافي · ${shipment.ref}`,
        },
        channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
        whatsappPhone: shipment.contactPhone,
        emailTemplate: 'MILESTONE_GEOFENCE_EPOD',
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
    if (!authUser) {
      return NextResponse.json({ detail: 'Authentication required to fund shipment escrow.' }, { status: 401 });
    }
    const actor = resolveActorMeta(authUser, 'SHIPPER');
    const shipment = findShipmentByAnyIdentifier(String(body.shipment_id || ''));
    if (!shipment) {
      return NextResponse.json({ detail: 'Shipment not found.' }, { status: 404 });
    }
    const isAuthorizedShipper =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'FINANCE_CONTROLLER' ||
      authUser.role === 'ACCOUNTANT' ||
      (shipment.shipperSlug &&
        authUser.tenant_slug.toLowerCase() === shipment.shipperSlug.toLowerCase());
    if (!isAuthorizedShipper) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the shipment shipper or finance authority may fund escrow.' },
        { status: 403 }
      );
    }
    if (shipment.escrowStatus === 'FUNDED' || shipment.escrowStatus === 'RELEASED_SETTLED') {
      return NextResponse.json({ detail: 'Escrow is already funded for this shipment.' }, { status: 409 });
    }

    const built = buildEscrowFundingJournal(shipment.rate);
    if (!built.validation.isValid) {
      return NextResponse.json({ detail: built.validation.errors.join(' ') }, { status: 422 });
    }

    const pgFund = await pgPostAccountingJournal({
      idempotency_key: `escrow:fund:${shipment.id}`,
      reference_type: 'ESCROW_FUND',
      reference_id: shipment.id,
      description_en: `Shipper escrow trust deposit for ${shipment.ref}`,
      description_ar: `إيداع الضمان المالي للشاحن على الشحنة ${shipment.ref}`,
      actor_user_id: authUser.id,
      actor_name: actor.name,
      actor_role: actor.role,
      tenant_id: authUser.tenant_id,
      tenant_slug: authUser.role === 'SUPER_ADMIN' ? null : authUser.tenant_slug,
      lines: built.lines.map((ln) => ({
        account_code: ln.accountCode,
        debit_cents: ln.debitCents,
        credit_cents: ln.creditCents,
        memo: ln.memoEn,
      })),
    });
    if (!pgFund.ok) {
      return NextResponse.json({ detail: pgFund.detail }, { status: pgFund.status });
    }

    const prevStatus = shipment.status;
    shipment.escrowStatus = 'FUNDED';
    if (shipment.status === 'ASSIGNED') {
      shipment.status = 'ESCROW_FUNDED';
    }

    const entry = pgFund.data.journal_entry as PostedJournalEntry;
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
      recipientTenantSlug: shipment.assignedCarrierSlug || shipment.shipperSlug,
      recipientRoleScope: 'ALL',
      idempotencyKey: `escrow-fund:${shipment.id}:${entry.entryNumber}`,
      category: 'ESCROW_SETTLEMENT',
      priority: 'HIGH',
      titleEn: `Escrow Funded (${entry.entryNumber}) — ${shipment.ref}`,
      titleAr: `تم تمويل الضمان المالي (${entry.entryNumber}) — ${shipment.ref}`,
      bodyEn: `$${(shipment.rate / 100).toFixed(2)} locked in US GAAP Trust Escrow. Carrier can now draw up to 40% fuel advance.`,
      bodyAr: `تم إيداع $${(shipment.rate / 100).toFixed(2)} في حساب الضمان. يمكن للناقل الآن طلب سلفة وقود حتى 40%.`,
      deepLink: `/shipments/${shipment.id}?section=escrow`,
      operationId: shipment.id,
      source: {
        href: `/shipments/${shipment.id}?section=escrow`,
        portal: 'shipments',
        section: 'escrow',
        entityType: 'ESCROW_FUND',
        entityId: entry.id,
        operationId: shipment.id,
        labelEn: `Escrow Funded · ${shipment.ref}`,
        labelAr: `تمويل الضمان · ${shipment.ref}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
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
    const isAuthorizedCarrier =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'FINANCE_CONTROLLER' ||
      authUser.role === 'ACCOUNTANT' ||
      (shipment.assignedCarrierSlug &&
        authUser.tenant_slug.toLowerCase() === shipment.assignedCarrierSlug.toLowerCase());
    if (!isAuthorizedCarrier) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the assigned carrier or finance authority may draw a fuel advance.' },
        { status: 403 }
      );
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

    const pgFuel = await pgPostAccountingJournal({
      idempotency_key: `escrow:fuel-advance:${shipment.id}:${split.fuelAdvanceCents}`,
      reference_type: 'FUEL_ADVANCE',
      reference_id: shipment.id,
      description_en: `40%-capped carrier fuel advance disbursed for ${shipment.ref}`,
      description_ar: `صرف سلفة وقود للناقل (ضمن حد 40%) للشحنة ${shipment.ref}`,
      actor_user_id: authUser.id,
      actor_name: authUser.full_name_en || authUser.full_name_ar,
      actor_role: authUser.role,
      tenant_id: authUser.tenant_id,
      tenant_slug: authUser.role === 'SUPER_ADMIN' ? null : authUser.tenant_slug,
      lines: built.lines.map((ln) => ({
        account_code: ln.accountCode,
        debit_cents: ln.debitCents,
        credit_cents: ln.creditCents,
        memo: ln.memoEn,
      })),
    });
    if (!pgFuel.ok) {
      return NextResponse.json({ detail: pgFuel.detail }, { status: pgFuel.status });
    }

    shipment.fuelAdvanceCents = split.fuelAdvanceCents;
    shipment.escrowStatus = 'FUEL_ADVANCE_DISBURSED';

    const entry = pgFuel.data.journal_entry as PostedJournalEntry;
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
      recipientTenantSlug: shipment.assignedCarrierSlug || authUser.tenant_slug,
      recipientRoleScope: 'ALL',
      idempotencyKey: `fuel-adv:${shipment.id}:${entry.entryNumber}`,
      category: 'FUEL_ADVANCE',
      priority: 'HIGH',
      titleEn: `40% Fuel Advance Disbursed — ${shipment.ref}`,
      titleAr: `تم صرف سلفة الوقود — ${shipment.ref}`,
      bodyEn: `$${(split.fuelAdvanceCents / 100).toFixed(2)} posted to ledger (${entry.entryNumber}) after WhatsApp 2FA verification.`,
      bodyAr: `تم ترحيل سلفة وقود بقيمة $${(split.fuelAdvanceCents / 100).toFixed(2)} (${entry.entryNumber}) بعد التحقق عبر واتساب.`,
      deepLink: `/shipments/${shipment.id}?section=escrow`,
      operationId: shipment.id,
      source: {
        href: `/shipments/${shipment.id}?section=escrow`,
        portal: 'shipments',
        section: 'escrow',
        entityType: 'FUEL_ADVANCE',
        entityId: entry.id,
        operationId: shipment.id,
        labelEn: `Fuel Advance · ${shipment.ref}`,
        labelAr: `سلفة الوقود · ${shipment.ref}`,
      },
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
    const isAuthorizedSettler =
      authUser.role === 'SUPER_ADMIN' ||
      authUser.role === 'FINANCE_CONTROLLER' ||
      authUser.role === 'ACCOUNTANT' ||
      (shipment.assignedCarrierSlug &&
        authUser.tenant_slug.toLowerCase() === shipment.assignedCarrierSlug.toLowerCase());
    if (!isAuthorizedSettler) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the assigned carrier or finance authority may settle this shipment.' },
        { status: 403 }
      );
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

    const effQpLabel = `${(feeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%`;
    const effMktLabel = `${(feeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%`;

    const pgSettle = await pgPostAccountingJournal({
      idempotency_key: `escrow:settle:${shipment.id}`,
      reference_type: 'ESCROW_SETTLEMENT',
      reference_id: shipment.id,
      description_en: `${quickpayElected ? `48h QuickPay (${effQpLabel})` : 'Standard Net'} settlement (${effMktLabel} ${feeSchedule.tierNameEn}) for ${shipment.ref}`,
      description_ar: `تسوية ${quickpayElected ? `السداد السريع 48 ساعة (${effQpLabel})` : 'عادية'} (عمولة ${effMktLabel} — ${feeSchedule.tierNameAr}) للشحنة ${shipment.ref}`,
      actor_user_id: authUser.id,
      actor_name: authUser.full_name_en || authUser.full_name_ar,
      actor_role: authUser.role,
      tenant_id: authUser.tenant_id,
      tenant_slug: authUser.role === 'SUPER_ADMIN' ? null : authUser.tenant_slug,
      lines: built.lines.map((ln) => ({
        account_code: ln.accountCode,
        debit_cents: ln.debitCents,
        credit_cents: ln.creditCents,
        memo: ln.memoEn,
      })),
    });
    if (!pgSettle.ok) {
      return NextResponse.json({ detail: pgSettle.detail }, { status: pgSettle.status });
    }

    if (quickpayElected && split.netCarrierSettlementCents > 0) {
      const pgDisburse = await pgPostAccountingJournal({
        idempotency_key: `escrow:settle:${shipment.id}:quickpay-disburse`,
        reference_type: 'QUICKPAY_DISBURSEMENT',
        reference_id: shipment.id,
        description_en: `QuickPay cash disbursement (DR 2000 / CR 1010) for ${shipment.ref}`,
        description_ar: `صرف نقدي فوري (QuickPay) للشحنة ${shipment.ref}`,
        actor_user_id: authUser.id,
        actor_name: authUser.full_name_en || authUser.full_name_ar,
        actor_role: authUser.role,
        tenant_id: authUser.tenant_id,
        tenant_slug: authUser.role === 'SUPER_ADMIN' ? null : authUser.tenant_slug,
        lines: [
          {
            account_code: '2000',
            debit_cents: split.netCarrierSettlementCents,
            credit_cents: 0,
            memo: `Clear carrier AP on QuickPay payout (${shipment.ref})`,
          },
          {
            account_code: '1010',
            debit_cents: 0,
            credit_cents: split.netCarrierSettlementCents,
            memo: `Escrow trust cash disbursed via QuickPay (${shipment.ref})`,
          },
        ],
      });
      if (!pgDisburse.ok) {
        return NextResponse.json({ detail: pgDisburse.detail }, { status: pgDisburse.status });
      }
      store.journalEntries.unshift(pgDisburse.data.journal_entry as PostedJournalEntry);
    }

    const prevStatus = shipment.status;
    shipment.quickpayElected = quickpayElected;
    shipment.status = 'SETTLED';
    shipment.escrowStatus = 'RELEASED_SETTLED';

    const entry = pgSettle.data.journal_entry as PostedJournalEntry;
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
      recipientTenantSlug: shipment.assignedCarrierSlug || shipment.shipperSlug,
      recipientRoleScope: 'ALL',
      idempotencyKey: `settle:${shipment.id}:${entry.entryNumber}`,
      category: 'ESCROW_SETTLEMENT',
      priority: 'HIGH',
      titleEn: `${quickpayElected ? '48h QuickPay' : 'Final Escrow'} Settlement Posted — ${shipment.ref}`,
      titleAr: `تم ترحيل التسوية ${quickpayElected ? 'السريعة 48 ساعة' : 'النهائية'} — ${shipment.ref}`,
      bodyEn: `Net carrier payout $${(split.netCarrierSettlementCents / 100).toFixed(2)} settled via balanced journal ${entry.entryNumber}.`,
      bodyAr: `صافي مستحقات الناقل $${(split.netCarrierSettlementCents / 100).toFixed(2)} عبر القيد المتوازن ${entry.entryNumber}.`,
      deepLink: `/shipments/${shipment.id}?section=escrow`,
      operationId: shipment.id,
      source: {
        href: `/shipments/${shipment.id}?section=escrow`,
        portal: 'shipments',
        section: 'escrow',
        entityType: 'ESCROW_SETTLEMENT',
        entityId: entry.id,
        operationId: shipment.id,
        labelEn: `Settlement & Sanad · ${shipment.ref}`,
        labelAr: `التسوية والسند · ${shipment.ref}`,
      },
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
      return NextResponse.json({ detail: 'Workspace not found.' }, { status: 404 });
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

export async function DELETE(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const store = getStore();

  if (!verifySameOriginOrHeader(req)) {
    return NextResponse.json({ detail: 'Cross-origin request rejected.' }, { status: 403 });
  }

  if (isWave13FastApiProxyPath(path)) {
    return proxyWave13ToFastApi(req, path, {
      requestHostSlug: resolveRequestHostTenantSlug(req),
      sessionUser: getAuthenticatedUser(req),
    });
  }

  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }

  // DELETE /api/v2/fleet/units/:id/media/:mediaId — Remove uploaded truck media
  if (
    path[0] === 'fleet' &&
    path[1] === 'units' &&
    path[2] &&
    path[3] === 'media' &&
    path[4] &&
    path.length === 5
  ) {
    const truck = store.trucks.find((tr) => tr.id === path[2] || tr.slug === path[2]);
    if (!truck) {
      return NextResponse.json({ detail: 'Truck unit not found.' }, { status: 404 });
    }
    if (isSampleDemoTruck(truck)) {
      return NextResponse.json(
        { error: 'SAMPLE_LISTING_READ_ONLY', detail: 'Sample showcase trucks cannot be modified.' },
        { status: 400 }
      );
    }
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const isOwner =
      (truck.carrier_slug || '').toLowerCase() === (authUser.tenant_slug || '').toLowerCase();
    if (!isAdmin && !isOwner) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the truck owner or platform admin can remove truck media.' },
        { status: 403 }
      );
    }

    const rich: TruckRichProfile = { ...(truck.richProfile || {}) };
    const existingMedia: TruckMediaItem[] = Array.isArray(rich.media) ? [...rich.media] : [];
    const targetIdx = existingMedia.findIndex((m) => m.id === path[4]);
    if (targetIdx < 0) {
      return NextResponse.json({ detail: 'Media item not found.' }, { status: 404 });
    }
    const [removed] = existingMedia.splice(targetIdx, 1);
    if (removed?.fileName) {
      deleteValidatedTruckMedia(removed.fileName);
    }
    const photoUrls = existingMedia
      .filter((m) => m.mimeType.startsWith('image/'))
      .map((m) => m.url);
    let nextPrimary = rich.primary_photo_url;
    if (!nextPrimary || nextPrimary === removed.url || !photoUrls.includes(nextPrimary)) {
      nextPrimary = photoUrls[0];
    }
    const updatedMedia = existingMedia.map((m) => ({
      ...m,
      isPrimary: Boolean(nextPrimary && m.url === nextPrimary),
    }));
    const nextRich: TruckRichProfile = {
      ...rich,
      media: updatedMedia,
      photo_urls: photoUrls,
      primary_photo_url: nextPrimary,
    };
    truck.richProfile = nextRich;
    truck.imageUrl =
      nextPrimary ||
      (truck.has_reefer_unit ? '/images/media_reefer_cold_chain.jpg' : '/images/hero_yemen_gcc_corridor.jpg');

    persistTruckProfileOverride(truck.id, { richProfile: nextRich });
    return NextResponse.json({ deleted_media_id: path[4], truck });
  }

  // DELETE /api/v2/fleet/units/:id — Guarded Truck Deletion
  if (path[0] === 'fleet' && path[1] === 'units' && path[2] && path.length === 3) {
    const truck = store.trucks.find((tr) => tr.id === path[2] || tr.slug === path[2]);
    if (!truck) {
      return NextResponse.json({ detail: 'Truck unit not found.' }, { status: 404 });
    }
    if (isSampleDemoTruck(truck)) {
      return NextResponse.json(
        { error: 'SAMPLE_LISTING_READ_ONLY', detail: 'Sample showcase trucks cannot be deleted.' },
        { status: 400 }
      );
    }
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const isOwner =
      (truck.carrier_slug || '').toLowerCase() === (authUser.tenant_slug || '').toLowerCase();
    if (!isAdmin && !isOwner) {
      return NextResponse.json(
        { detail: 'Forbidden: Only the truck owner or platform admin can delete this truck.' },
        { status: 403 }
      );
    }

    const terminalShipmentStatuses = new Set(['DELIVERED', 'SETTLED', 'CANCELLED']);
    const activeShipments = store.shipments.filter(
      (sh) =>
        !isSampleDemoShipment(sh) &&
        !sh.deleted &&
        !terminalShipmentStatuses.has(String(sh.status || '').toUpperCase()) &&
        (sh.assignedTruckId === truck.id ||
          (truck.assignedShipmentRef && sh.ref === truck.assignedShipmentRef))
    );
    const activeRentals = store.rentals.filter(
      (r) =>
        r.truckId === truck.id &&
        ['PENDING_CARRIER', 'APPROVED', 'ACTIVE', 'CONFIRMED'].includes(
          String(r.status || '').toUpperCase()
        )
    );
    const openBids = store.bids.filter(
      (b) =>
        b.truckId === truck.id &&
        !isSampleDemoShipment({ id: b.shipmentId }) &&
        ['SUBMITTED', 'PENDING', 'SHORTLISTED', 'ACCEPTED'].includes(
          String(b.status || '').toUpperCase()
        )
    );

    if (activeShipments.length > 0 || activeRentals.length > 0 || openBids.length > 0) {
      return NextResponse.json(
        {
          error: 'ACTIVE_OBLIGATIONS_EXIST',
          detail:
            'This truck has active trips, rental bookings, or open bids. Archive the truck instead to preserve audit history.',
          detail_ar:
            'ترتبط هذه الشاحنة برحلات نشطة أو حجوزات تأجير أو عروض أسعار مفتوحة. يرجى أرشفة الشاحنة بدلاً من الحذف للحفاظ على السجل المالي والتدقيق.',
          activeCounts: {
            shipments: activeShipments.length,
            rentals: activeRentals.length,
            bids: openBids.length,
          },
          suggestion: 'ARCHIVE',
        },
        { status: 409 }
      );
    }

    // Remove uploaded media files safely
    if (Array.isArray(truck.richProfile?.media)) {
      for (const m of truck.richProfile.media) {
        if (m.fileName) deleteValidatedTruckMedia(m.fileName);
      }
    }

    try {
      await pgWriteTenantEntity(truck.carrier_slug || authUser.tenant_slug, 'truck_delete', {
        id: truck.id,
        plate: truck.plate,
      });
    } catch {
      // Non-fatal if PG unreachable
    }
    try {
      deleteTruckInSqlite(truck.id, truck.plate);
    } catch {
      // Non-fatal if truck only existed in memory/state
    }
    markTruckDeleted(truck.id);
    store.trucks = store.trucks.filter((tr) => tr.id !== truck.id);

    return NextResponse.json({
      deleted: true,
      truck_id: truck.id,
      plate: truck.plate,
    });
  }

  return NextResponse.json({ detail: 'Endpoint not found' }, { status: 404 });
}

export async function PUT(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  if (!verifySameOriginOrHeader(req)) {
    return NextResponse.json({ detail: 'Cross-origin request rejected.' }, { status: 403 });
  }
  if (isWave13FastApiProxyPath(path)) {
    return proxyWave13ToFastApi(req, path, {
      requestHostSlug: resolveRequestHostTenantSlug(req),
      sessionUser: getAuthenticatedUser(req),
    });
  }
  return NextResponse.json({ detail: 'Endpoint not found' }, { status: 404 });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params;
  if (isWave13FastApiProxyPath(path)) {
    if (!verifySameOriginOrHeader(req)) {
      return NextResponse.json({ detail: 'Cross-origin request rejected.' }, { status: 403 });
    }
    return proxyWave13ToFastApi(req, path, {
      requestHostSlug: resolveRequestHostTenantSlug(req),
      sessionUser: getAuthenticatedUser(req),
    });
  }
  const route = path.join('/');
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  if (
    /^accounting\/bank\/accounts\/[0-9a-f-]{36}$/i.test(route) ||
    /^accounting\/payment-gateways\/[0-9a-f-]{36}$/i.test(route)
  ) {
    return handleAccountingPatch(req, path, body);
  }

  return NextResponse.json({ detail: 'Endpoint not found' }, { status: 404 });
}
