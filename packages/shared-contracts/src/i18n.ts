/**
 * Trucker OS (trucker-ye.online) — Bilingual Arabic (RTL) / English (LTR) & Slug Utilities.
 */

import type { BilingualText, LocaleCode, TextDirection } from './domain';

export function getLocaleDirection(locale: LocaleCode): TextDirection {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

export function pickLocalized(locale: LocaleCode, text: BilingualText): string {
  return locale === 'ar' ? text.ar : text.en;
}

export function pickLocalizedPair(locale: LocaleCode, en: string, ar: string): string {
  return locale === 'ar' ? ar : en;
}

export const RESERVED_APP_SLUGS: ReadonlySet<string> = new Set([
  'account',
  'admin',
  'ai',
  'api',
  'app',
  'apple-icon',
  'assets',
  'assistant',
  'auth',
  'billing',
  'cdn',
  'customs-portal',
  'docs',
  'driver',
  'enterprise',
  'escrow',
  'for-shippers',
  'for-truckers',
  'forgot-password',
  'help',
  'icon',
  'login',
  'mail',
  'market',
  'ngo-portal',
  'oauth',
  'opengraph-image',
  'platform',
  'platform-admin',
  'procurement-portal',
  'register',
  'reset-password',
  'robots.txt',
  'search',
  'shipments',
  'shipper',
  'shipper-admin',
  'shipper-portal',
  'sitemap.xml',
  'static',
  'status',
  'super',
  'super-admin',
  'support',
  'tenders-portal',
  'track',
  'truck-admin',
  'truck-portal',
  'twitter-image',
  'voice',
  'www',
]);

/**
 * Normalize an entity identifier (tenant slug, plate number, shipment ref, hub name)
 * into a URL-safe lowercase hyphenated slug.
 */
export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_APP_SLUGS.has(normalizeSlug(slug));
}

export function maskPhoneForGuest(phone: string): string {
  const cleaned = phone.trim();
  if (cleaned.length <= 7) return '***-****';
  return `${cleaned.slice(0, 5)} *** **${cleaned.slice(-2)}`;
}
