/**
 * Trucker OS (trucker-ye.online) — Canonical Domain, Subdomain & <slug> Hierarchy Contract.
 *
 * Single source of truth consumed by Next.js middleware, SSR metadata builders,
 * slug registration validators, and the AI Assistant router.
 */

import { isReservedSlug, normalizeSlug } from './i18n';

export const PRIMARY_ROOT_DOMAIN = 'trucker-ye.online';
export const CANONICAL_ORIGIN = `https://${PRIMARY_ROOT_DOMAIN}`;

export type HostRoutingKind =
  | 'PRIMARY'
  | 'MARKETPLACE'
  | 'DRIVER_PORTAL'
  | 'SHIPPER_PORTAL'
  | 'PUBLIC_TRACKING'
  | 'TENANT_WHITE_LABEL'
  | 'CUSTOM_DOMAIN';

export const RESERVED_SYSTEM_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'market',
  'driver',
  'shipper',
  'track',
  'api',
  'admin',
  'platform',
  'super',
  'support',
  'help',
  'status',
  'docs',
  'cdn',
  'mail',
  'smtp',
  'imap',
  'ftp',
  'ws',
  'wss',
  'auth',
  'oauth',
  'static',
  'assets',
  'app',
  'm',
  'mobile',
  'staging',
  'dev',
  'preview',
  'ai',
  'assistant',
  'voice',
  'billing',
  'escrow',
  'pay',
  'webhook',
  'webhooks',
]);

export const SUBDOMAIN_ROUTE_MAP = {
  PRIMARY: { host: PRIMARY_ROOT_DOMAIN, pathPrefix: '/' },
  MARKETPLACE: { host: `market.${PRIMARY_ROOT_DOMAIN}`, pathPrefix: '/market' },
  DRIVER_PORTAL: { host: `driver.${PRIMARY_ROOT_DOMAIN}`, pathPrefix: '/truck-portal' },
  SHIPPER_PORTAL: { host: `shipper.${PRIMARY_ROOT_DOMAIN}`, pathPrefix: '/shipper-portal' },
  PUBLIC_TRACKING: { host: `track.${PRIMARY_ROOT_DOMAIN}`, pathPrefix: '/track' },
} as const;

const DNS_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isValidDnsLabel(label: string): boolean {
  return DNS_LABEL_REGEX.test(label);
}

const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Normalize and validate an external tenant custom domain (FQDN).
 * Rejects localhost, raw IPv4 addresses, trucker-ye.online itself, and invalid DNS labels.
 */
export function normalizeCustomDomain(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .replace(/:\d+$/, '')
    .replace(/\.+$/, '');

  if (!cleaned || cleaned.length > 253 || !cleaned.includes('.')) return null;
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.localhost') ||
    cleaned.endsWith('.local') ||
    cleaned === PRIMARY_ROOT_DOMAIN ||
    cleaned.endsWith(`.${PRIMARY_ROOT_DOMAIN}`) ||
    IPV4_REGEX.test(cleaned)
  ) {
    return null;
  }

  const labels = cleaned.split('.');
  if (labels.length < 2) return null;
  if (labels.some((label) => !isValidDnsLabel(label))) return null;
  // Require an alphabetic TLD of at least 2 characters
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld)) return null;
  return cleaned;
}

export function isReservedSubdomain(label: string): boolean {
  const cleaned = normalizeSlug(label);
  if (!cleaned) return true;
  return RESERVED_SYSTEM_SUBDOMAINS.has(cleaned) || isReservedSlug(cleaned);
}

export interface ResolvedHostContext {
  kind: HostRoutingKind;
  subdomain: string | null;
  tenantSlug: string | null;
  customDomain: string | null;
  canonicalOrigin: string;
  isPreviewOrLocal: boolean;
}

/**
 * Safely parse incoming `x-forwarded-host` / `host` header (plus optional preview `?subdomain=`)
 * into a canonical Trucker OS routing context.
 */
export function resolveHostContext(
  rawHost: string | null | undefined,
  previewSubdomainOverride?: string | null
): ResolvedHostContext {
  const hostNoPort = (rawHost || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');

  const isPreviewOrLocal =
    !hostNoPort ||
    hostNoPort === 'localhost' ||
    hostNoPort === '127.0.0.1' ||
    hostNoPort.endsWith('.run.app') ||
    hostNoPort.endsWith('.local');

  let extractedSubdomain: string | null = null;

  if (hostNoPort === PRIMARY_ROOT_DOMAIN || hostNoPort === `www.${PRIMARY_ROOT_DOMAIN}`) {
    extractedSubdomain = null;
  } else if (hostNoPort.endsWith(`.${PRIMARY_ROOT_DOMAIN}`)) {
    const candidate = hostNoPort.slice(0, -(PRIMARY_ROOT_DOMAIN.length + 1));
    // Only allow single-level subdomain labels (no nested dot injection)
    if (candidate && !candidate.includes('.') && isValidDnsLabel(candidate)) {
      extractedSubdomain = candidate;
    }
  } else if (isPreviewOrLocal && previewSubdomainOverride) {
    const cleaned = previewSubdomainOverride.trim().toLowerCase();
    if (cleaned && !cleaned.includes('.') && isValidDnsLabel(cleaned)) {
      extractedSubdomain = cleaned;
    }
  } else if (hostNoPort && !isPreviewOrLocal) {
    const normalizedCustom = normalizeCustomDomain(hostNoPort);
    if (normalizedCustom) {
      return {
        kind: 'CUSTOM_DOMAIN',
        subdomain: null,
        tenantSlug: null,
        customDomain: normalizedCustom,
        canonicalOrigin: `https://${normalizedCustom}`,
        isPreviewOrLocal: false,
      };
    }
  }

  if (!extractedSubdomain || extractedSubdomain === 'www') {
    return {
      kind: 'PRIMARY',
      subdomain: null,
      tenantSlug: null,
      customDomain: null,
      canonicalOrigin: CANONICAL_ORIGIN,
      isPreviewOrLocal,
    };
  }

  if (extractedSubdomain === 'market') {
    return {
      kind: 'MARKETPLACE',
      subdomain: 'market',
      tenantSlug: null,
      customDomain: null,
      canonicalOrigin: CANONICAL_ORIGIN,
      isPreviewOrLocal,
    };
  }

  if (extractedSubdomain === 'driver') {
    return {
      kind: 'DRIVER_PORTAL',
      subdomain: 'driver',
      tenantSlug: null,
      customDomain: null,
      canonicalOrigin: CANONICAL_ORIGIN,
      isPreviewOrLocal,
    };
  }

  if (extractedSubdomain === 'shipper') {
    return {
      kind: 'SHIPPER_PORTAL',
      subdomain: 'shipper',
      tenantSlug: null,
      customDomain: null,
      canonicalOrigin: CANONICAL_ORIGIN,
      isPreviewOrLocal,
    };
  }

  if (extractedSubdomain === 'track') {
    return {
      kind: 'PUBLIC_TRACKING',
      subdomain: 'track',
      tenantSlug: null,
      customDomain: null,
      canonicalOrigin: CANONICAL_ORIGIN,
      isPreviewOrLocal,
    };
  }

  // Block any other reserved system subdomain from resolving as a tenant slug
  if (RESERVED_SYSTEM_SUBDOMAINS.has(extractedSubdomain) || isReservedSlug(extractedSubdomain)) {
    return {
      kind: 'PRIMARY',
      subdomain: extractedSubdomain,
      tenantSlug: null,
      customDomain: null,
      canonicalOrigin: CANONICAL_ORIGIN,
      isPreviewOrLocal,
    };
  }

  return {
    kind: 'TENANT_WHITE_LABEL',
    subdomain: extractedSubdomain,
    tenantSlug: extractedSubdomain,
    customDomain: null,
    canonicalOrigin: `https://${extractedSubdomain}.${PRIMARY_ROOT_DOMAIN}`,
    isPreviewOrLocal,
  };
}

/**
 * Compute internal Next.js App Router rewrite path for a resolved subdomain host + pathname.
 * Returns `null` when no rewrite is needed.
 */
export function computeSubdomainRewritePath(
  context: ResolvedHostContext,
  pathname: string
): string | null {
  const safePath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  // Never rewrite API, Next internals, or malformed traversal paths
  if (
    safePath.startsWith('/api/') ||
    safePath === '/api' ||
    safePath.startsWith('/_next/') ||
    safePath.includes('..') ||
    safePath.includes('//')
  ) {
    return null;
  }

  if (context.kind === 'MARKETPLACE') {
    if (safePath === '/' || safePath === '') return '/market';
    return null;
  }

  if (context.kind === 'DRIVER_PORTAL') {
    if (safePath === '/' || safePath === '') return '/truck-portal';
    return null;
  }

  if (context.kind === 'SHIPPER_PORTAL') {
    if (safePath === '/' || safePath === '') return '/shipper-portal';
    return null;
  }

  if (context.kind === 'PUBLIC_TRACKING') {
    if (safePath === '/' || safePath === '') return '/search';
    if (safePath.startsWith('/track/')) return null;
    const token = safePath.replace(/^\/+/, '').split('/')[0];
    if (token && !isReservedSlug(token)) {
      return `/track/${encodeURIComponent(token)}`;
    }
    return null;
  }

  if (context.kind === 'TENANT_WHITE_LABEL' && context.tenantSlug) {
    const slug = context.tenantSlug;
    if (safePath === `/${slug}` || safePath.startsWith(`/${slug}/`)) {
      return null;
    }
    if (safePath === '/' || safePath === '') {
      return `/${slug}`;
    }
    const allowedTenantSubpaths = [
      '/client-portal',
      '/portal',
      '/fleet',
      '/loads',
      '/escrow',
      '/tracking',
      '/login',
      '/admin/fleet',
      '/admin/shipper',
      '/truck-portal',
      '/shipper-portal',
      '/truck-admin',
      '/shipper-admin',
      '/ngo-portal',
      '/customs-portal',
      '/procurement-portal',
      '/tenders-portal',
    ];
    if (allowedTenantSubpaths.some((p) => safePath === p || safePath.startsWith(`${p}/`))) {
      return `/${slug}${safePath}`;
    }
    return null;
  }

  return null;
}

/**
 * Build consistent canonical URL + bilingual `hreflang` alternates for Next.js Metadata.
 */
export function buildCanonicalAndHreflang(
  canonicalPath: string,
  baseOrigin: string = CANONICAL_ORIGIN
): {
  canonical: string;
  languages: Record<string, string>;
} {
  const cleanOrigin = baseOrigin.replace(/\/+$/, '');
  const cleanPath = canonicalPath === '/' ? '' : canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`;
  const canonical = `${cleanOrigin}${cleanPath || '/'}`;
  const separator = canonical.includes('?') ? '&' : '?';

  return {
    canonical,
    languages: {
      'ar-YE': `${canonical}${separator}lang=ar`,
      ar: `${canonical}${separator}lang=ar`,
      en: `${canonical}${separator}lang=en`,
      'x-default': canonical,
    },
  };
}
