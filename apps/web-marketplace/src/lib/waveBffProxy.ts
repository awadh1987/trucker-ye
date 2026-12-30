import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { normalizeSlug } from '@trucker-os/shared-contracts';
import { verifySignedSessionTokenSync } from './authSecurity';

const SESSION_COOKIE_NAME = 'trucker_sid';
const TENANT_SLUG_COOKIE_NAME = 'tenant_slug';

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'set-cookie',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'content-encoding',
]);

const FORWARDED_REQUEST_HEADERS = [
  'x-forwarded-proto',
  'x-real-ip',
  'x-forwarded-for',
  'authorization',
  'cookie',
  'content-type',
  'accept',
  'accept-language',
  'origin',
  'x-requested-with',
  'x-idempotency-key',
  'x-tenant-slug',
  'x-trucker-tenant-subdomain',
  'x-trucker-custom-domain',
] as const;

export interface CrossTenantGuardInput {
  hostSlug: string;
  headerTenantSlug?: string;
  cookieTenantSlug?: string;
  sessionTenantSlug?: string;
  sessionRole?: string;
  hasAuthenticatedSession?: boolean;
}

export interface CrossTenantGuardFailure {
  status: 403;
  code: 'CROSS_TENANT_SESSION_MISMATCH';
  detail: string;
}

export interface ProxyWave13Options {
  requestHostSlug: string;
  sessionUser?: { tenant_slug?: string; role?: string } | null;
}

function encodePathSegments(path: string[]): string {
  return path.map((seg) => encodeURIComponent(seg)).join('/');
}

/**
 * Resolve Wave 1–3 FastAPI upstream path for a `/api/v2/[...path]` segment array.
 * Returns null if the request should continue to local Next.js handlers.
 *
 * NOTE: `shipments_router.py` mounts at `prefix="/v2/shipments"` on FastAPI
 * (not `/api/v2/shipments`), so shipment weighbridge tickets MUST rewrite to `/v2/...`.
 */
export function resolveWave13UpstreamPath(path: string[]): string | null {
  if (!Array.isArray(path) || path.length === 0) return null;

  // Wave 1: ZATCA Phase 2 UBL/TLV/ECDSA (accounting_phase2_router.py)
  if (path[0] === 'accounting' && path[1] === 'tax' && path[2] === 'zatca') {
    return `/api/v2/${encodePathSegments(path)}`;
  }

  // Wave 1: Gapless Voucher Sequences & Balanced Vouchers (accounting_phase2_router.py)
  if (path[0] === 'accounting' && path[1] === 'vouchers') {
    return `/api/v2/${encodePathSegments(path)}`;
  }

  // Wave 2: Dynamic Custom Fields (custom_fields_router.py)
  if (path[0] === 'custom-fields') {
    return `/api/v2/${encodePathSegments(path)}`;
  }

  // Wave 2: 80t IoT Weighbridge State Machine (routers_wms.py)
  if (path[0] === 'wms' && path[1] === 'weighbridge') {
    return `/api/v2/${encodePathSegments(path)}`;
  }

  // Wave 2: Shipment Weighbridge Ticket (shipments_router.py — mounted at /v2/shipments)
  if (
    path[0] === 'shipments' &&
    path.length >= 3 &&
    Boolean(path[1]) &&
    path[2] === 'weighbridge-ticket'
  ) {
    return `/v2/${encodePathSegments(path)}`;
  }

  // Wave 3: Driver HRMS & WPS Payroll (driver_hrms_wps_router.py)
  if (path[0] === 'hrms') {
    return `/api/v2/${encodePathSegments(path)}`;
  }

  // Wave 3: Host-Bound WebAuthn Passkeys (auth_profile_router.py)
  if (path[0] === 'auth' && path[1] === 'passkeys') {
    return `/api/v2/${encodePathSegments(path)}`;
  }

  return null;
}

export function isWave13FastApiProxyPath(path: string[]): boolean {
  return resolveWave13UpstreamPath(path) !== null;
}

export function isPreAuthWave13PasskeyPath(path: string[]): boolean {
  return (
    path[0] === 'auth' &&
    path[1] === 'passkeys' &&
    path[2] === 'login' &&
    (path[3] === 'options' || path[3] === 'verify')
  );
}

/**
 * `shipments_router.py`'s `create_shipment_weighbridge_ticket` has no FastAPI auth
 * dependency, so the BFF must reject unauthenticated callers before proxying.
 */
export function requiresBffAuthEnforcement(path: string[]): boolean {
  return (
    path[0] === 'shipments' &&
    path.length >= 3 &&
    Boolean(path[1]) &&
    path[2] === 'weighbridge-ticket'
  );
}

/**
 * Strip any `Domain=` attribute from an upstream `Set-Cookie` header (case-insensitive)
 * so cookies remain strictly host-only per RFC 6265 and never leak across tenant subdomains.
 */
export function sanitizeHostOnlySetCookie(rawSetCookie: string): string {
  const parts = rawSetCookie.split(';');
  if (parts.length === 0) return '';

  const kept: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const trimmed = parts[i].trim();
    if (!trimmed) continue;
    if (i > 0) {
      const eqIdx = trimmed.indexOf('=');
      const attrName = (eqIdx >= 0 ? trimmed.slice(0, eqIdx) : trimmed).trim().toLowerCase();
      if (attrName === 'domain') {
        continue;
      }
    }
    kept.push(trimmed);
  }
  return kept.join('; ');
}

function norm(value: string | undefined | null): string {
  if (!value) return '';
  return normalizeSlug(String(value).trim());
}

/**
 * Enforce pre-flight cross-tenant `403` isolation before forwarding Wave 1–3 requests
 * to FastAPI. `SUPER_ADMIN` and `PLATFORM_OPS` authenticated sessions may traverse tenants.
 */
export function evaluateCrossTenantSessionGuard(
  input: CrossTenantGuardInput
): CrossTenantGuardFailure | null {
  const hasAuth = Boolean(input.hasAuthenticatedSession);
  const role = String(input.sessionRole || '').trim().toUpperCase();

  if (hasAuth && (role === 'SUPER_ADMIN' || role === 'PLATFORM_OPS')) {
    return null;
  }

  const hostSlug = norm(input.hostSlug);
  const headerTenantSlug = norm(input.headerTenantSlug);
  const cookieTenantSlug = norm(input.cookieTenantSlug);
  const sessionTenantSlug = norm(input.sessionTenantSlug);
  const targetSlug = hostSlug || headerTenantSlug;

  if (hasAuth && targetSlug && (!sessionTenantSlug || sessionTenantSlug !== targetSlug)) {
    return {
      status: 403,
      code: 'CROSS_TENANT_SESSION_MISMATCH',
      detail: `Forbidden: Session for "${sessionTenantSlug || 'unknown'}" cannot be used on organization "${targetSlug}".`,
    };
  }

  if (hostSlug && cookieTenantSlug && cookieTenantSlug !== hostSlug) {
    return {
      status: 403,
      code: 'CROSS_TENANT_SESSION_MISMATCH',
      detail: `Forbidden: Cookie tenant "${cookieTenantSlug}" cannot be used on organization "${hostSlug}".`,
    };
  }

  if (hostSlug && headerTenantSlug && headerTenantSlug !== hostSlug) {
    return {
      status: 403,
      code: 'CROSS_TENANT_SESSION_MISMATCH',
      detail: `Forbidden: Header tenant "${headerTenantSlug}" cannot be used on organization "${hostSlug}".`,
    };
  }

  return null;
}

export interface VerifiedBearerIdentity {
  role: string;
  tslug: string;
}

/**
 * Cryptographically verify an Authorization Bearer token (signed session cookie token
 * or HS256 JWT signed with JWT_SECRET_KEY). Never accepts arbitrary non-empty strings.
 */
export function verifyBearerTokenSync(
  authHeader: string | null | undefined
): VerifiedBearerIdentity | null {
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  const signedSession = verifySignedSessionTokenSync(rawToken);
  if (signedSession) {
    return {
      role: String(signedSession.role || '').trim().toUpperCase(),
      tslug: norm(signedSession.tslug),
    };
  }

  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const jwtSecret = (process.env.JWT_SECRET_KEY || '').trim();
  if (jwtSecret.length < 16) return null;

  try {
    const [hdrB64, payB64, sigB64] = parts;
    const headerJson = JSON.parse(Buffer.from(hdrB64, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    if (String(headerJson.alg || '').toUpperCase() !== 'HS256') return null;

    const signingInput = `${hdrB64}.${payB64}`;
    const expectedSig = crypto
      .createHmac('sha256', jwtSecret)
      .update(signingInput, 'utf8')
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (providedSig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(providedSig, expectedSig)) return null;

    const payload = JSON.parse(Buffer.from(payB64, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const exp = Number(payload.exp);
    if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return null;
    const role = String(payload.role || '').trim().toUpperCase();
    if (!role) return null;
    const tslug = norm(String(payload.tenant_slug || payload.tslug || ''));
    return { role, tslug };
  } catch {
    return null;
  }
}

function extractUpstreamSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') {
    return withGetSetCookie.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

/**
 * Proxy Wave 1–3 requests cleanly to FastAPI (`TRUCKER_API_INTERNAL_URL`, default
 * `http://127.0.0.1:18040`) with strict cross-tenant `403` isolation, preserved
 * `Host` / `X-Forwarded-Host` / `Authorization` / `Cookie`, and host-only `Set-Cookie` stripping.
 */
export async function proxyWave13ToFastApi(
  req: NextRequest,
  path: string[],
  opts: ProxyWave13Options
): Promise<NextResponse> {
  const upstreamPath = resolveWave13UpstreamPath(path);
  if (!upstreamPath) {
    return NextResponse.json({ detail: 'Endpoint not found' }, { status: 404 });
  }

  const verifiedCookie = verifySignedSessionTokenSync(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  const verifiedBearer = verifyBearerTokenSync(req.headers.get('authorization'));
  const sessionUser = opts.sessionUser || null;
  const hasAuthenticatedSession = Boolean(verifiedCookie || verifiedBearer || sessionUser);
  const sessionTenantSlug =
    verifiedCookie?.tslug || verifiedBearer?.tslug || sessionUser?.tenant_slug || '';
  const sessionRole = verifiedCookie?.role || verifiedBearer?.role || sessionUser?.role || '';
  const cookieTenantSlug = req.cookies.get(TENANT_SLUG_COOKIE_NAME)?.value || '';
  const headerTenantSlug = req.headers.get('x-tenant-slug') || '';

  const blocked = evaluateCrossTenantSessionGuard({
    hostSlug: opts.requestHostSlug,
    headerTenantSlug,
    cookieTenantSlug,
    sessionTenantSlug,
    sessionRole,
    hasAuthenticatedSession,
  });
  if (blocked) {
    return NextResponse.json(
      { code: blocked.code, detail: blocked.detail },
      { status: blocked.status }
    );
  }

  if (requiresBffAuthEnforcement(path) && !hasAuthenticatedSession) {
    return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
  }

  const apiInternal = (process.env.TRUCKER_API_INTERNAL_URL || 'http://127.0.0.1:18040').replace(
    /\/+$/,
    ''
  );
  const targetUrl = `${apiInternal}${upstreamPath}${req.nextUrl.search || ''}`;

  const forwardHeaders = new Headers();
  const effectiveHost = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
    .split(',')[0]
    .trim();
  if (effectiveHost) {
    forwardHeaders.set('x-forwarded-host', effectiveHost);
    forwardHeaders.set('host', effectiveHost);
  }

  for (const headerName of FORWARDED_REQUEST_HEADERS) {
    const val = req.headers.get(headerName);
    if (val) {
      forwardHeaders.set(headerName, val);
    }
  }
  const roleUpper = sessionRole.trim().toUpperCase();
  if (
    hasAuthenticatedSession &&
    roleUpper !== 'SUPER_ADMIN' &&
    roleUpper !== 'PLATFORM_OPS' &&
    sessionTenantSlug
  ) {
    forwardHeaders.set('x-tenant-slug', sessionTenantSlug);
  }

  const method = req.method.toUpperCase();
  let body: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const rawBody = await req.arrayBuffer();
    if (rawBody.byteLength > 0) {
      body = rawBody;
    }
  }

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });

    const responseBuf = await upstream.arrayBuffer();
    const res = new NextResponse(responseBuf.byteLength > 0 ? responseBuf : null, {
      status: upstream.status,
    });

    upstream.headers.forEach((value, key) => {
      if (HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) return;
      res.headers.set(key, value);
    });

    for (const rawCookie of extractUpstreamSetCookies(upstream.headers)) {
      const sanitized = sanitizeHostOnlySetCookie(rawCookie);
      if (sanitized) {
        res.headers.append('Set-Cookie', sanitized);
      }
    }

    return res;
  } catch {
    return NextResponse.json(
      { detail: 'Wave 1-3 FastAPI upstream unavailable.' },
      { status: 502 }
    );
  }
}
