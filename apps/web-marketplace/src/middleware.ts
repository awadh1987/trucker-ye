import { NextRequest, NextResponse } from 'next/server';
import {
  computeSubdomainRewritePath,
  resolveHostContext,
} from '@trucker-os/shared-contracts';
import {
  SESSION_COOKIE_NAME,
  verifySessionCookie,
  type SessionCookiePayload,
} from './lib/sessionCookie';
import { sanitizeNextRedirectPath } from './lib/authRedirect';

const PROTECTED_TOP_LEVEL_PREFIXES = [
  '/super-admin',
  '/platform-admin',
  '/truck-admin',
  '/shipper-admin',
  '/truck-portal',
  '/shipper-portal',
  '/ngo-portal',
  '/customs-portal',
  '/procurement-portal',
  '/tenders-portal',
  '/broker-portal',
  '/warehouse-portal',
  '/finance-portal',
  '/operations-portal',
  '/enterprise-portal',
  '/account',
  '/shipments',
] as const;

const PROTECTED_TENANT_SECTIONS = new Set([
  'super-admin',
  'platform-admin',
  'truck-admin',
  'shipper-admin',
  'truck-portal',
  'shipper-portal',
  'ngo-portal',
  'customs-portal',
  'procurement-portal',
  'tenders-portal',
  'broker-portal',
  'warehouse-portal',
  'finance-portal',
  'operations-portal',
  'enterprise-portal',
  'admin',
  'portal',
  'setup',
  'settings',
  'account',
  'dashboard',
  'control-tower',
  'fleet',
  'drivers',
  'shipments',
  'finance',
  'accounting',
  'wms',
  'governance',
  'users',
  'config',
  'isolation',
]);

const PUBLIC_TOP_LEVEL_ROOTS = new Set([
  '',
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'portal-access',
  'enterprise',
  'for-truckers',
  'for-shippers',
  'market',
  'search',
  'track',
  'api',
  '_next',
]);

interface ProtectedRouteMatch {
  section: string;
  tenantSlug: string | null;
}

function classifyProtectedPath(path: string): ProtectedRouteMatch | null {
  const normalized = path.replace(/\/+$/, '') || '/';
  const lower = normalized.toLowerCase();

  for (const prefix of PROTECTED_TOP_LEVEL_PREFIXES) {
    if (lower === prefix || lower.startsWith(`${prefix}/`)) {
      return {
        section: prefix.slice(1),
        tenantSlug: null,
      };
    }
  }

  const segments = lower.split('/').filter(Boolean);
  if (segments.length >= 2) {
    const [first, second] = segments;
    if (!PUBLIC_TOP_LEVEL_ROOTS.has(first) && PROTECTED_TENANT_SECTIONS.has(second)) {
      return {
        section: second,
        tenantSlug: first,
      };
    }
  }

  return null;
}

function isRoleAllowedForSection(session: SessionCookiePayload, section: string): boolean {
  const role = (session.role || '').toUpperCase();
  const ttype = (session.ttype || '').toUpperCase();
  const aroles = (session.aroles || []).map((r) => r.toUpperCase());

  if (role === 'SUPER_ADMIN') return true;
  if (section === 'super-admin') return false;

  if (section === 'platform-admin') {
    return role === 'PLATFORM_OPS';
  }

  if (role === 'PLATFORM_OPS') return true;

  if (section === 'truck-admin') {
    return (
      role === 'CARRIER_ADMIN' ||
      role === 'TENANT_ADMIN' ||
      (ttype === 'HYBRID' && (role === 'SHIPPER_ADMIN' || aroles.includes('CARRIER')))
    );
  }

  if (section === 'shipper-admin') {
    return (
      role === 'SHIPPER_ADMIN' ||
      role === 'BROKER_AGENT' ||
      role === 'TENANT_ADMIN' ||
      (ttype === 'HYBRID' && (role === 'CARRIER_ADMIN' || aroles.includes('SHIPPER')))
    );
  }

  if (section === 'truck-portal' || section === 'fleet' || section === 'drivers') {
    return (
      role === 'CARRIER_ADMIN' ||
      role === 'DRIVER' ||
      role === 'DISPATCHER' ||
      role === 'BROKER_AGENT' ||
      role === 'TENANT_ADMIN' ||
      ['CARRIER', 'HYBRID', 'BROKER', 'WAREHOUSE_3PL'].includes(ttype) ||
      aroles.some((r) => ['CARRIER', 'DRIVER', 'BROKER', 'ADMIN'].includes(r))
    );
  }

  if (section === 'ngo-portal') {
    return (
      role === 'NGO_ADMIN' ||
      role === 'NGO_LOGISTICS_OFFICER' ||
      role === 'TENANT_ADMIN' ||
      ttype === 'NGO_HUMANITARIAN' ||
      aroles.includes('NGO')
    );
  }

  if (section === 'customs-portal') {
    return (
      role === 'CUSTOMS_BROKER' ||
      role === 'SHIPPER_ADMIN' ||
      role === 'WAREHOUSE_MANAGER' ||
      role === 'NGO_ADMIN' ||
      role === 'NGO_LOGISTICS_OFFICER' ||
      role === 'CARRIER_ADMIN' ||
      role === 'DISPATCHER' ||
      role === 'BROKER_AGENT' ||
      role === 'TENANT_ADMIN' ||
      role === 'ACCOUNTANT' ||
      ['CUSTOMS_BROKER', 'SHIPPER', 'HYBRID', 'BROKER', 'WAREHOUSE_3PL', 'NGO_HUMANITARIAN', 'CARRIER'].includes(ttype) ||
      aroles.some((r) => ['CUSTOMS_BROKER', 'SHIPPER', 'BROKER', 'NGO', 'CARRIER', 'ADMIN'].includes(r))
    );
  }

  if (section === 'procurement-portal' || section === 'tenders-portal') {
    return (
      role === 'SHIPPER_ADMIN' ||
      role === 'WAREHOUSE_MANAGER' ||
      role === 'NGO_ADMIN' ||
      role === 'NGO_LOGISTICS_OFFICER' ||
      role === 'CARRIER_ADMIN' ||
      role === 'DISPATCHER' ||
      role === 'BROKER_AGENT' ||
      role === 'CUSTOMS_BROKER' ||
      role === 'TENANT_ADMIN' ||
      role === 'ACCOUNTANT' ||
      ['SHIPPER', 'HYBRID', 'BROKER', 'WAREHOUSE_3PL', 'NGO_HUMANITARIAN', 'CARRIER', 'CUSTOMS_BROKER'].includes(ttype) ||
      aroles.some((r) => ['SHIPPER', 'NGO', 'CARRIER', 'BROKER', 'CUSTOMS_BROKER', 'ADMIN'].includes(r))
    );
  }

  if (section === 'shipper-portal') {
    return (
      role === 'SHIPPER_ADMIN' ||
      role === 'BROKER_AGENT' ||
      role === 'WAREHOUSE_MANAGER' ||
      role === 'ACCOUNTANT' ||
      role === 'NGO_ADMIN' ||
      role === 'NGO_LOGISTICS_OFFICER' ||
      role === 'TENANT_ADMIN' ||
      ['SHIPPER', 'HYBRID', 'BROKER', 'WAREHOUSE_3PL', 'NGO_HUMANITARIAN'].includes(ttype) ||
      aroles.some((r) => ['SHIPPER', 'BROKER', 'NGO', 'ADMIN'].includes(r))
    );
  }

  if (section === 'admin' || section === 'setup' || section === 'settings' || section === 'config' || section === 'isolation' || section === 'governance' || section === 'users') {
    return ['CARRIER_ADMIN', 'SHIPPER_ADMIN', 'NGO_ADMIN', 'TENANT_ADMIN', 'BROKER_AGENT'].includes(role);
  }

  // Other authenticated internal sections (account, shipments, wms, finance, etc.)
  return Boolean(session.uid);
}

function isLocalHostname(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return (
    !lower ||
    lower.startsWith('localhost') ||
    lower.startsWith('127.0.0.1') ||
    lower.startsWith('[::1]') ||
    lower.startsWith('0.0.0.0')
  );
}

function buildPublicOrigin(req: NextRequest): string {
  const rawHost = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
    .split(',')[0]
    .trim();
  const rawProto = (req.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (rawHost && !isLocalHostname(rawHost)) {
    const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
    return `${proto}://${rawHost}`;
  }

  // If the proxy passed localhost/127.0.0.1 without x-forwarded-host, inspect Origin/Referer first
  for (const headerName of ['origin', 'referer']) {
    const rawHeader = req.headers.get(headerName);
    if (!rawHeader) continue;
    try {
      const parsed = new URL(rawHeader);
      if (!isLocalHostname(parsed.host)) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Ignore malformed origin/referer
    }
  }

  // Never emit http://localhost:13040 in production redirects
  const configuredOrigin = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.TRUCKER_PUBLIC_ORIGIN ||
    'https://trucker-ye.online'
  )
    .trim()
    .replace(/\/+$/, '');
  if (configuredOrigin && !isLocalHostname(configuredOrigin.replace(/^https?:\/\//i, ''))) {
    return configuredOrigin;
  }

  return 'https://trucker-ye.online';
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function rewriteToPortalAccess(
  req: NextRequest,
  hostContext: ReturnType<typeof resolveHostContext>,
  opts: {
    reason: 'role_mismatch' | 'cross_tenant';
    section: string;
    session: SessionCookiePayload;
    effectiveTenantSlug?: string | null;
    pathname: string;
  },
): NextResponse {
  // For cross-tenant session replay, return a true HTTP 403 Forbidden response directly from middleware
  // (Next.js 15 App Router NextResponse.rewrite overrides status to 200 for rendered pages).
  if (opts.reason === 'cross_tenant') {
    const safeOwnSlug = escapeHtmlAttr((opts.session.tslug || '').toLowerCase());
    const safeTargetSlug = escapeHtmlAttr((opts.effectiveTenantSlug || '').toLowerCase());
    const ownPortalHref = safeOwnSlug
      ? `https://${safeOwnSlug}.trucker-ye.online/portal`
      : '/login';
    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>403 — Cross-Tenant Access Blocked | Trucker OS</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#020617;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;padding:1.5rem}
    .card{max-width:34rem;width:100%;background:#0f172a;border:1px solid rgba(245,158,11,.35);border-radius:1.25rem;padding:2rem;box-shadow:0 20px 50px rgba(0,0,0,.5)}
    .badge{display:inline-block;padding:.25rem .65rem;border-radius:.5rem;background:rgba(244,63,94,.15);border:1px solid rgba(244,63,94,.4);color:#fda4af;font-family:monospace;font-size:.75rem;font-weight:700}
    h1{margin:.9rem 0 .5rem;font-size:1.35rem;color:#fcd34d}
    p{margin:.4rem 0;font-size:.875rem;line-height:1.6;color:#cbd5e1}
    .actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.5rem}
    a{display:inline-flex;align-items:center;padding:.65rem 1.1rem;border-radius:.75rem;font-size:.82rem;font-weight:800;text-decoration:none}
    .primary{background:#f59e0b;color:#020617}
    .secondary{border:1px solid rgba(245,158,11,.35);background:#020617;color:#fcd34d}
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">HTTP 403 · CROSS_TENANT_SESSION_MISMATCH</span>
    <h1>عزل الجلسات: لا يمكنك الوصول إلى بوابة مؤسسة أخرى</h1>
    <p>جلستك الحالية مرتبطة بالمؤسسة <strong>${safeOwnSlug || 'unknown'}</strong> ولا يُسمح بإعادة استخدامها على <strong>${safeTargetSlug || 'target'}</strong>.</p>
    <p dir="ltr">Cross-tenant session replay blocked. Your active session is bound to <strong>${safeOwnSlug || 'unknown'}</strong> and cannot access <strong>${safeTargetSlug || 'target'}</strong>.</p>
    <div class="actions">
      <a class="primary" href="${ownPortalHref}">العودة إلى بوابة مؤسستي / Return to My Portal</a>
      <a class="secondary" href="/login">تسجيل الدخول بحساب آخر / Sign In</a>
    </div>
  </main>
</body>
</html>`;
    const res403 = new NextResponse(html, {
      status: 403,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Trucker-Deny-Reason': 'cross_tenant',
        'x-trucker-host-mode': hostContext.kind,
      },
    });
    if (hostContext.tenantSlug) {
      res403.headers.set('x-trucker-tenant-subdomain', hostContext.tenantSlug);
      res403.headers.set('x-tenant-slug', hostContext.tenantSlug);
    }
    return res403;
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-trucker-host-mode', hostContext.kind);
  requestHeaders.set('x-trucker-rewritten', '1');
  if (hostContext.tenantSlug) {
    requestHeaders.set('x-trucker-tenant-subdomain', hostContext.tenantSlug);
    requestHeaders.set('x-tenant-slug', hostContext.tenantSlug);
  }
  if (hostContext.kind === 'CUSTOM_DOMAIN' && hostContext.customDomain) {
    requestHeaders.set('x-trucker-custom-domain', hostContext.customDomain);
  }

  const deniedUrl = req.nextUrl.clone();
  deniedUrl.pathname = '/portal-access';
  deniedUrl.search = '';
  deniedUrl.searchParams.set('reason', opts.reason);
  deniedUrl.searchParams.set('section', opts.section);
  if (opts.session.role) {
    deniedUrl.searchParams.set('role', opts.session.role);
  }
  if (opts.session.tslug) {
    deniedUrl.searchParams.set('tenant', opts.session.tslug);
  }
  if (opts.effectiveTenantSlug) {
    deniedUrl.searchParams.set('targetTenant', opts.effectiveTenantSlug);
  }
  deniedUrl.searchParams.set('from', `${opts.pathname}${req.nextUrl.search || ''}`);

  if (
    deniedUrl.protocol === 'https:' &&
    (deniedUrl.hostname === 'localhost' || deniedUrl.hostname === '127.0.0.1')
  ) {
    deniedUrl.protocol = 'http:';
  }

  const response = NextResponse.rewrite(deniedUrl, {
    status: 403,
    request: { headers: requestHeaders },
  });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('x-trucker-host-mode', hostContext.kind);
  if (hostContext.tenantSlug) {
    response.headers.set('x-trucker-tenant-subdomain', hostContext.tenantSlug);
    response.headers.set('x-tenant-slug', hostContext.tenantSlug);
  }
  return response;
}

/**
 * Trucker OS (trucker-ye.online) — Subdomain, Dynamic <slug> Hierarchy & Auth/RBAC Middleware.
 */
export async function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl;

  // Skip Next.js static assets, API routes, and files with extensions (except known SEO routes)
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/favicon') ||
    /\.(png|jpg|jpeg|webp|svg|ico|css|js|map|woff2?)$/i.test(pathname)
  ) {
    return NextResponse.next();
  }

  const forwardedHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const previewSubdomain = searchParams.get('subdomain');
  const hostContext = resolveHostContext(forwardedHost, previewSubdomain);

  // Normalize redundant /<slug> prefix when already on https://<slug>.trucker-ye.online/
  // Skip when already internally rewritten by this middleware so Next.js 15 rewrite passes don't loop.
  if (
    !req.headers.get('x-trucker-rewritten') &&
    !req.headers.get('x-trucker-host-mode') &&
    hostContext.kind === 'TENANT_WHITE_LABEL' &&
    hostContext.tenantSlug
  ) {
    const slugPrefix = `/${hostContext.tenantSlug.toLowerCase()}`;
    const lowerPath = pathname.toLowerCase();
    if (lowerPath === slugPrefix || lowerPath.startsWith(`${slugPrefix}/`)) {
      const strippedPath = pathname.slice(slugPrefix.length) || '/';
      const normalizedUrl = new URL(
        `${strippedPath}${req.nextUrl.search || ''}`,
        buildPublicOrigin(req),
      );
      return NextResponse.redirect(normalizedUrl, 308);
    }
  }

  const rewritePath = computeSubdomainRewritePath(hostContext, pathname);

  // Enforce authentication & RBAC on both direct paths and subdomain-rewritten paths
  const protectedMatch =
    classifyProtectedPath(pathname) ||
    (rewritePath ? classifyProtectedPath(rewritePath) : null);

  if (protectedMatch) {
    const rawCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionCookie(rawCookie);

    if (!session) {
      const rawNext = `${pathname}${req.nextUrl.search || ''}`;
      const safeNext =
        sanitizeNextRedirectPath(rawNext, hostContext.tenantSlug || protectedMatch.tenantSlug) ||
        '/portal';
      const loginUrl = new URL(
        `/login?next=${encodeURIComponent(safeNext)}`,
        buildPublicOrigin(req),
      );
      return NextResponse.redirect(loginUrl, 307);
    }

    // Strict cross-tenant check MUST run before any portal redirect so replayed cookies always return 403
    const effectiveTenantSlug = protectedMatch.tenantSlug || hostContext.tenantSlug || null;
    const isPlatformAdmin =
      session.role === 'SUPER_ADMIN' || session.role === 'PLATFORM_OPS';
    if (
      effectiveTenantSlug &&
      !isPlatformAdmin &&
      (!session.tslug ||
        !session.tid ||
        session.tslug.toLowerCase() !== effectiveTenantSlug.toLowerCase())
    ) {
      return rewriteToPortalAccess(req, hostContext, {
        reason: 'cross_tenant',
        section: protectedMatch.section,
        session,
        effectiveTenantSlug,
        pathname,
      });
    }

    // Retire standalone public /tenders-portal and /procurement-portal routes:
    // route authenticated tenant users directly into their sovereign tenant workspace tab.
    if (
      protectedMatch.section === 'tenders-portal' ||
      protectedMatch.section === 'procurement-portal'
    ) {
      const targetTab = protectedMatch.section === 'tenders-portal' ? 'tenders' : 'procurement';
      const targetSlug = (
        protectedMatch.tenantSlug ||
        hostContext.tenantSlug ||
        session.tslug ||
        ''
      )
        .trim()
        .toLowerCase();
      if (
        targetSlug &&
        targetSlug !== 'platform-root' &&
        (isPlatformAdmin || session.tslug.toLowerCase() === targetSlug)
      ) {
        const dest = new URL(`https://${targetSlug}.trucker-ye.online/portal`);
        dest.searchParams.set('section', targetTab);
        const entityId = req.nextUrl.searchParams.get('entityId');
        if (entityId) dest.searchParams.set('entityId', entityId);
        return NextResponse.redirect(dest, 307);
      }
      if (session.tslug && session.tslug.toLowerCase() !== 'platform-root') {
        const ownSlug = session.tslug.trim().toLowerCase();
        const dest = new URL(`https://${ownSlug}.trucker-ye.online/portal`);
        dest.searchParams.set('section', targetTab);
        return NextResponse.redirect(dest, 307);
      }
      return NextResponse.redirect(new URL('/platform-admin', buildPublicOrigin(req)), 307);
    }

    if (!isRoleAllowedForSection(session, protectedMatch.section)) {
      return rewriteToPortalAccess(req, hostContext, {
        reason: 'role_mismatch',
        section: protectedMatch.section,
        session,
        pathname,
      });
    }
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-trucker-host-mode', hostContext.kind);
  if (hostContext.tenantSlug) {
    requestHeaders.set('x-trucker-tenant-subdomain', hostContext.tenantSlug);
    requestHeaders.set('x-tenant-slug', hostContext.tenantSlug);
  }
  if (hostContext.kind === 'CUSTOM_DOMAIN' && hostContext.customDomain) {
    requestHeaders.set('x-trucker-custom-domain', hostContext.customDomain);
  }

  let response: NextResponse;
  if (rewritePath) {
    requestHeaders.set('x-trucker-rewritten', '1');
    const rewriteUrl = req.nextUrl.clone();
    rewriteUrl.pathname = rewritePath;
    if (
      rewriteUrl.protocol === 'https:' &&
      (rewriteUrl.hostname === 'localhost' || rewriteUrl.hostname === '127.0.0.1')
    ) {
      rewriteUrl.protocol = 'http:';
    }
    response = NextResponse.rewrite(rewriteUrl, {
      request: { headers: requestHeaders },
    });
  } else {
    response = NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  response.headers.set('x-trucker-host-mode', hostContext.kind);
  if (hostContext.tenantSlug) {
    response.headers.set('x-trucker-tenant-subdomain', hostContext.tenantSlug);
    response.headers.set('x-tenant-slug', hostContext.tenantSlug);
  }
  if (hostContext.kind === 'CUSTOM_DOMAIN' && hostContext.customDomain) {
    response.headers.set('x-trucker-custom-domain', hostContext.customDomain);
  }

  // Propagate explicit ?lang=ar|en hint cleanly without mutating external redirects
  const langParam = searchParams.get('lang');
  if (langParam === 'ar' || langParam === 'en') {
    response.headers.set('x-trucker-lang', langParam);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/).*)'],
};
