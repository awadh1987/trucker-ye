import type { Metadata } from 'next';
import {
  buildCanonicalAndHreflang,
  formatCurrencyFromUsdCents,
  isReservedSlug,
  isReservedSubdomain,
  normalizeSlug,
  type PublicSlugResolution,
  type SlugSubSection,
} from '@trucker-os/shared-contracts';
import { getStore, haversineKm, REGIONAL_HUBS, syncMockStoreFromSqlite } from './mockStore';
import {
  getTenantDbConfigBySlug,
  loadTenantIsolatedData,
  parseTenantHomeConfig,
  toPublicDbRouting,
} from './tenantDbManager';

const APP_BASE_URL = process.env.APP_URL || 'https://trucker-ye.online';

export const VALID_SLUG_SECTIONS: readonly SlugSubSection[] = [
  'overview',
  'fleet',
  'loads',
  'escrow',
  'tracking',
] as const;

export function isValidSlugSection(section: string): section is SlugSubSection {
  return (VALID_SLUG_SECTIONS as readonly string[]).includes(section.toLowerCase());
}

/**
 * Resolve any dynamic root `/[slug]` into a verified Tenant, Truck Listing,
 * Freight Shipment, or Yemen/GCC Logistics Hub.
 */
export function resolvePublicSlug(rawSlug: string): PublicSlugResolution | null {
  const slug = normalizeSlug(decodeURIComponent(rawSlug || ''));
  if (!slug || isReservedSlug(slug) || isReservedSubdomain(slug)) return null;

  const store = getStore();
  syncMockStoreFromSqlite(store);

  // 1. Verified Tenant / Organization Profile (reads isolated DB when configured)
  const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === slug);
  if (tenant) {
    const dbConfig = getTenantDbConfigBySlug(tenant.slug);
    const isolated = loadTenantIsolatedData(tenant.slug);
    const trucks = isolated
      ? isolated.trucks
      : store.trucks.filter((tr) => tr.carrier_slug === tenant.slug);
    const shipments =
      isolated && isolated.shipments.length > 0
        ? isolated.shipments
        : store.shipments.filter(
            (sh) => sh.shipperSlug === tenant.slug || sh.assignedCarrierSlug === tenant.slug
          );
    const enrichedTenant = {
      ...tenant,
      subdomain: dbConfig?.subdomain || tenant.subdomain || tenant.slug,
      custom_domain: dbConfig?.custom_domain || tenant.custom_domain,
      home_config: parseTenantHomeConfig(dbConfig?.home_config_json),
      db_routing: toPublicDbRouting(dbConfig, tenant.slug),
      active_trucks_count: trucks.length,
      active_loads_count: shipments.length,
    };
    return { kind: 'TENANT', slug: tenant.slug, entity: enrichedTenant, trucks, shipments };
  }

  // 2. Live Truck Unit (by slug or plate number)
  const truck = store.trucks.find(
    (tr) => normalizeSlug(tr.slug) === slug || normalizeSlug(tr.plate) === slug
  );
  if (truck) {
    const carrier = store.tenants.find((t) => t.slug === truck.carrier_slug);
    return { kind: 'TRUCK', slug: truck.slug, entity: truck, carrier };
  }

  // 3. Open Shipment / Freight Load (by slug or reference code)
  const shipment = store.shipments.find(
    (sh) => normalizeSlug(sh.slug) === slug || normalizeSlug(sh.ref) === slug
  );
  if (shipment) {
    const shipper = store.tenants.find((t) => t.slug === shipment.shipperSlug);
    return { kind: 'SHIPMENT', slug: shipment.slug, entity: shipment, shipper };
  }

  // 4. Regional Logistics Hub (by slug, alias, or hub_code across all 104 Yemen & GCC hubs)
  const hub = REGIONAL_HUBS.find(
    (h) =>
      normalizeSlug(h.slug) === slug ||
      normalizeSlug(h.hub_code) === slug ||
      (h.aliases && h.aliases.some((alias) => normalizeSlug(alias) === slug))
  );
  if (hub) {
    const nearbyTrucks = store.trucks.filter(
      (tr) => haversineKm(hub.latitude, hub.longitude, tr.latitude, tr.longitude) <= 450
    );
    const corridorShipments = store.shipments.filter(
      (sh) =>
        sh.originHubCode === hub.hub_code ||
        sh.destinationHubCode === hub.hub_code ||
        sh.route.toLowerCase().includes(hub.name_en.toLowerCase().split(' ')[0]) ||
        sh.route.toLowerCase().includes(hub.governorate_or_region_en.toLowerCase().split(' ')[0])
    );
    return { kind: 'HUB', slug: hub.slug, entity: hub, nearbyTrucks, corridorShipments };
  }

  return null;
}

export function listFeaturedDirectorySlugs() {
  const store = getStore();
  return {
    tenants: store.tenants.map((t) => ({
      slug: t.slug,
      labelEn: t.name_en,
      labelAr: t.name_ar,
      metaEn: `${t.tenant_type} · ${t.city_en}`,
      metaAr: `${t.tenant_type} · ${t.city_ar}`,
    })),
    trucks: store.trucks.slice(0, 6).map((tr) => ({
      slug: tr.slug,
      labelEn: `${tr.plate} — ${tr.model}`,
      labelAr: `${tr.plate} — ${tr.model}`,
      metaEn: `${tr.type} · ${tr.city_en || 'Yemen'}`,
      metaAr: `${tr.type} · ${tr.city_ar || 'اليمن'}`,
    })),
    shipments: store.shipments.slice(0, 6).map((sh) => ({
      slug: sh.slug,
      labelEn: `${sh.ref} — ${sh.titleEn}`,
      labelAr: `${sh.ref} — ${sh.titleAr}`,
      metaEn: sh.route,
      metaAr: sh.routeAr || sh.route,
    })),
    hubs: REGIONAL_HUBS.slice(0, 6).map((h) => ({
      slug: h.slug,
      labelEn: `${h.name_en} (${h.hub_code})`,
      labelAr: `${h.name_ar} (${h.hub_code})`,
      metaEn: `${h.facility_type} · ${h.country_iso2}`,
      metaAr: `${h.facility_type} · ${h.country_iso2}`,
    })),
  };
}

export function buildEntityMetadata(
  resolved: PublicSlugResolution | null,
  rawSlug: string,
  section?: SlugSubSection
): Metadata {
  if (!resolved) {
    return {
      title: `Directory Listing Not Found (${rawSlug})`,
      description:
        'Explore verified Yemen & GCC carriers, available commercial trucks, open freight loads, and corridor hubs on Trucker OS.',
      robots: { index: false, follow: true },
    };
  }

  const sectionSuffix = section && section !== 'overview' ? ` — ${section.toUpperCase()}` : '';
  const canonicalPath =
    section && section !== 'overview' ? `/${resolved.slug}/${section}` : `/${resolved.slug}`;
  const alternates = buildCanonicalAndHreflang(canonicalPath, APP_BASE_URL);
  const canonicalUrl = alternates.canonical;

  if (resolved.kind === 'TENANT') {
    const title = `${resolved.entity.name_en}${sectionSuffix}`;
    const description = `${resolved.entity.description_en} Verified ${resolved.entity.tenant_type} on Trucker OS (${resolved.entity.city_en}).`;
    return {
      title,
      description,
      alternates,
      openGraph: { type: 'profile', title, description, url: canonicalUrl },
      twitter: { card: 'summary_large_image', title, description },
    };
  }

  if (resolved.kind === 'TRUCK') {
    const usdPrice = formatCurrencyFromUsdCents(resolved.entity.rate, 'USD', 'en');
    const title = `${resolved.entity.plate} ${resolved.entity.model}${sectionSuffix}`;
    const description = `Rent ${resolved.entity.model} (${resolved.entity.type}) at ${usdPrice}/day across Yemen & GCC corridors with live GPS and escrow.`;
    return {
      title,
      description,
      alternates,
      openGraph: { type: 'website', title, description, url: canonicalUrl },
      twitter: { card: 'summary_large_image', title, description },
    };
  }

  if (resolved.kind === 'SHIPMENT') {
    const usdPrice = formatCurrencyFromUsdCents(resolved.entity.rate, 'USD', 'en');
    const title = `${resolved.entity.ref} — ${resolved.entity.titleEn}${sectionSuffix}`;
    const description = `Open freight load (${resolved.entity.route}) targeting ${usdPrice} with milestone escrow protection on Trucker OS.`;
    return {
      title,
      description,
      alternates,
      openGraph: { type: 'website', title, description, url: canonicalUrl },
      twitter: { card: 'summary_large_image', title, description },
    };
  }

  const title = `${resolved.entity.name_en} (${resolved.entity.hub_code}) Freight Hub${sectionSuffix}`;
  const description =
    resolved.entity.summary_en ||
    `Live trucks, open freight corridors, and WGS84 geospatial logistics telemetry around ${resolved.entity.name_en}.`;
  return {
    title,
    description,
    alternates,
    openGraph: { type: 'website', title, description, url: canonicalUrl },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export function buildEntityJsonLd(resolved: PublicSlugResolution): Record<string, unknown> {
  const url = `${APP_BASE_URL}/${resolved.slug}`;

  if (resolved.kind === 'TENANT') {
    return {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: resolved.entity.name_en,
      alternateName: resolved.entity.name_ar,
      url,
      description: resolved.entity.description_en,
      address: {
        '@type': 'PostalAddress',
        addressLocality: resolved.entity.city_en,
        addressCountry: resolved.entity.country_iso2,
      },
    };
  }

  if (resolved.kind === 'TRUCK') {
    return {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: `${resolved.entity.model} (${resolved.entity.plate})`,
      category: resolved.entity.type,
      url,
      offers: {
        '@type': 'Offer',
        price: (resolved.entity.rate / 100).toFixed(2),
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      },
    };
  }

  if (resolved.kind === 'SHIPMENT') {
    return {
      '@context': 'https://schema.org',
      '@type': 'DeliveryEvent',
      name: `${resolved.entity.ref} — ${resolved.entity.titleEn}`,
      description: resolved.entity.route,
      url,
    };
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'Place',
    name: resolved.entity.name_en,
    alternateName: resolved.entity.name_ar,
    url,
    geo: {
      '@type': 'GeoCoordinates',
      latitude: resolved.entity.latitude,
      longitude: resolved.entity.longitude,
    },
  };
}
