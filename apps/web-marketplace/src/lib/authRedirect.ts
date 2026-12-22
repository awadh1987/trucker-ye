/**
 * Trucker OS (trucker-ye.online) — Strict Same-Origin & Same-Tenant Redirect Sanitizer.
 *
 * Prevents open redirects (`//evil.com`, `/\evil.com`, `https://evil.com`, `javascript:...`)
 * and cross-tenant path jumps (e.g. logging into `unicef.trucker-ye.online/login?next=/ycg/portal`).
 */

const KNOWN_PLATFORM_TOP_LEVEL_ROUTES = new Set([
  'portal',
  'client-portal',
  'account',
  'market',
  'search',
  'track',
  'shipments',
  'settings',
  'enterprise',
  'for-shippers',
  'for-truckers',
  'super-admin',
  'platform-admin',
  'shipper-admin',
  'truck-admin',
  'shipper-portal',
  'truck-portal',
  'ngo-portal',
  'customs-portal',
  'procurement-portal',
  'tenders-portal',
]);

const DISALLOWED_NEXT_PREFIXES = ['/login', '/register', '/logout', '/api/', '/forgot-password', '/reset-password'];

export function sanitizeNextRedirectPath(
  rawNext: string | null | undefined,
  currentTenantSlug?: string | null
): string | null {
  if (!rawNext || typeof rawNext !== 'string') return null;
  const trimmed = rawNext.trim();
  if (!trimmed || trimmed.length > 512) return null;

  // Reject control characters, backslashes, protocol schemes, or scheme-relative URLs (`//...`)
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return null;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;

  // Decode once to catch encoded bypasses like `/%2f/evil.com` or `/%5cevil.com`
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return null;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return null;
  if (!decoded.startsWith('/') || decoded.startsWith('//')) return null;
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(decoded)) return null;

  const lower = decoded.toLowerCase();
  for (const blocked of DISALLOWED_NEXT_PREFIXES) {
    if (lower === blocked || lower.startsWith(`${blocked}?`) || lower.startsWith(`${blocked}/`)) {
      return null;
    }
  }

  // Enforce same-tenant path boundary when a tenant scope is active
  const normalizedTenant = (currentTenantSlug || '').trim().toLowerCase();
  if (normalizedTenant) {
    const pathnameOnly = lower.split('?')[0].split('#')[0];
    const segments = pathnameOnly.split('/').filter(Boolean);
    if (segments.length >= 1) {
      const firstSeg = segments[0];
      if (!KNOWN_PLATFORM_TOP_LEVEL_ROUTES.has(firstSeg) && firstSeg !== normalizedTenant) {
        return null;
      }
    }
  }

  return trimmed;
}
