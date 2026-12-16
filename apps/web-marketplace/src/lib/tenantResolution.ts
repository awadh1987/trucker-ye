import {
  normalizeCustomDomain,
  normalizeSlug,
  resolveHostContext,
  type ResolvedHostContext,
  type ShipmentSummary,
  type TenantDbRoutingPublic,
  type TenantHomeConfig,
  type TenantPublicProfile,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import {
  getStore,
  syncMockStoreFromPostgresAsync,
  syncMockStoreFromSqlite,
} from './mockStore';
import { mapDbTruckTypeToPortal } from './sqlitePersistence';
import {
  fetchPgPlatformSnapshot,
  pgFetchTenantIsolatedData,
} from './pgPlatformBridge';
import {
  getTenantDbConfigByCustomDomain,
  getTenantDbConfigBySlug,
  getTenantDbConfigBySubdomain,
  loadTenantIsolatedData,
  parseTenantHomeConfig,
  toPublicDbRouting,
  type TenantDbConfigRow,
} from './tenantDbManager';

export type TenantResolutionSource =
  | 'CUSTOM_DOMAIN'
  | 'SUBDOMAIN'
  | 'URL_SLUG'
  | 'PLATFORM_DEFAULT';

export interface ResolvedTenantContext {
  resolvedBy: TenantResolutionSource;
  hostContext: ResolvedHostContext;
  tenant: TenantPublicProfile | null;
  dbConfig: TenantDbConfigRow | null;
  dbRouting: TenantDbRoutingPublic | null;
  homeConfig: TenantHomeConfig | null;
  dataSource:
    | 'ISOLATED_LOCAL_DB'
    | 'EXTERNAL_CUSTOM_SERVER_DB'
    | 'EXTERNAL_SQLITE'
    | 'SHARED_FALLBACK';
  trucks: TruckUnitSummary[];
  shipments: ShipmentSummary[];
}

function hydrateTenantScopedData(
  tenant: TenantPublicProfile,
  dbConfig: TenantDbConfigRow | null
): {
  enrichedTenant: TenantPublicProfile;
  dbRouting: TenantDbRoutingPublic;
  homeConfig: TenantHomeConfig;
  dataSource: 'ISOLATED_LOCAL_DB' | 'EXTERNAL_SQLITE' | 'SHARED_FALLBACK';
  trucks: TruckUnitSummary[];
  shipments: ShipmentSummary[];
} {
  const store = getStore();
  const dbRouting = toPublicDbRouting(dbConfig, tenant.slug);
  const homeConfig = parseTenantHomeConfig(dbConfig?.home_config_json);
  const isolated = loadTenantIsolatedData(tenant.slug);

  let trucks: TruckUnitSummary[];
  let shipments: ShipmentSummary[];
  let dataSource: 'ISOLATED_LOCAL_DB' | 'EXTERNAL_SQLITE' | 'SHARED_FALLBACK' = 'SHARED_FALLBACK';

  if (isolated) {
    dataSource = isolated.source;
    trucks = isolated.trucks;
    shipments =
      isolated.shipments.length > 0
        ? isolated.shipments
        : store.shipments.filter(
            (sh) => sh.shipperSlug === tenant.slug || sh.assignedCarrierSlug === tenant.slug
          );
  } else {
    trucks = store.trucks.filter((tr) => tr.carrier_slug === tenant.slug);
    shipments = store.shipments.filter(
      (sh) => sh.shipperSlug === tenant.slug || sh.assignedCarrierSlug === tenant.slug
    );
  }

  const enrichedTenant: TenantPublicProfile = {
    ...tenant,
    subdomain: dbConfig?.subdomain || tenant.subdomain || tenant.slug,
    custom_domain: dbConfig?.custom_domain || tenant.custom_domain || undefined,
    home_config: homeConfig,
    db_routing: dbRouting,
    active_trucks_count: trucks.length,
    active_loads_count: shipments.length,
  };

  return {
    enrichedTenant,
    dbRouting,
    homeConfig,
    dataSource,
    trucks,
    shipments,
  };
}

/**
 * Deterministic tenant resolution priority:
 *   1. Custom domain (`Host` / `X-Forwarded-Host` / `x-trucker-custom-domain`)
 *   2. Subdomain (`<slug>.trucker-ye.online` / `x-trucker-tenant-subdomain`)
 *   3. Explicit URL `<slug>` / `X-Tenant-Slug`
 *   4. Platform default (null tenant)
 */
export function resolveTenantContext(params: {
  host?: string | null;
  customDomainHeader?: string | null;
  subdomainHeader?: string | null;
  previewSubdomain?: string | null;
  explicitSlug?: string | null;
}): ResolvedTenantContext {
  const store = getStore();
  syncMockStoreFromSqlite(store);

  const hostContext = resolveHostContext(params.host, params.previewSubdomain);

  // 1. Custom Domain (highest priority)
  const customDomainCandidate =
    normalizeCustomDomain(params.customDomainHeader) ||
    (hostContext.kind === 'CUSTOM_DOMAIN' ? hostContext.customDomain : null);

  if (customDomainCandidate) {
    const byDomain = getTenantDbConfigByCustomDomain(customDomainCandidate);
    if (byDomain) {
      const tenant = store.tenants.find(
        (t) => normalizeSlug(t.slug) === normalizeSlug(byDomain.tenant_slug)
      );
      if (tenant) {
        const hydrated = hydrateTenantScopedData(tenant, byDomain);
        return {
          resolvedBy: 'CUSTOM_DOMAIN',
          hostContext,
          tenant: hydrated.enrichedTenant,
          dbConfig: byDomain,
          dbRouting: hydrated.dbRouting,
          homeConfig: hydrated.homeConfig,
          dataSource: hydrated.dataSource,
          trucks: hydrated.trucks,
          shipments: hydrated.shipments,
        };
      }
    }
    // Also check in-memory tenant custom_domain fallback
    const memTenant = store.tenants.find(
      (t) => t.custom_domain && normalizeCustomDomain(t.custom_domain) === customDomainCandidate
    );
    if (memTenant) {
      const dbConfig = getTenantDbConfigBySlug(memTenant.slug);
      const hydrated = hydrateTenantScopedData(memTenant, dbConfig);
      return {
        resolvedBy: 'CUSTOM_DOMAIN',
        hostContext,
        tenant: hydrated.enrichedTenant,
        dbConfig,
        dbRouting: hydrated.dbRouting,
        homeConfig: hydrated.homeConfig,
        dataSource: hydrated.dataSource,
        trucks: hydrated.trucks,
        shipments: hydrated.shipments,
      };
    }
  }

  // 2. Subdomain (<slug>.trucker-ye.online)
  const subdomainCandidate =
    (params.subdomainHeader || '').trim().toLowerCase() ||
    (hostContext.kind === 'TENANT_WHITE_LABEL' ? hostContext.tenantSlug : null);

  if (subdomainCandidate) {
    const bySub = getTenantDbConfigBySubdomain(subdomainCandidate);
    const targetSlug = bySub?.tenant_slug || subdomainCandidate;
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === normalizeSlug(targetSlug));
    if (tenant) {
      const dbConfig = bySub || getTenantDbConfigBySlug(tenant.slug);
      const hydrated = hydrateTenantScopedData(tenant, dbConfig);
      return {
        resolvedBy: 'SUBDOMAIN',
        hostContext,
        tenant: hydrated.enrichedTenant,
        dbConfig,
        dbRouting: hydrated.dbRouting,
        homeConfig: hydrated.homeConfig,
        dataSource: hydrated.dataSource,
        trucks: hydrated.trucks,
        shipments: hydrated.shipments,
      };
    }
  }

  // 3. Explicit URL <slug> / X-Tenant-Slug
  if (params.explicitSlug) {
    const cleanedSlug = normalizeSlug(params.explicitSlug);
    if (cleanedSlug) {
      const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === cleanedSlug);
      if (tenant) {
        const dbConfig = getTenantDbConfigBySlug(tenant.slug);
        const hydrated = hydrateTenantScopedData(tenant, dbConfig);
        return {
          resolvedBy: 'URL_SLUG',
          hostContext,
          tenant: hydrated.enrichedTenant,
          dbConfig,
          dbRouting: hydrated.dbRouting,
          homeConfig: hydrated.homeConfig,
          dataSource: hydrated.dataSource,
          trucks: hydrated.trucks,
          shipments: hydrated.shipments,
        };
      }
    }
  }

  // 4. Platform Default
  return {
    resolvedBy: 'PLATFORM_DEFAULT',
    hostContext,
    tenant: null,
    dbConfig: null,
    dbRouting: null,
    homeConfig: null,
    dataSource: 'SHARED_FALLBACK',
    trucks: [],
    shipments: [],
  };
}

/**
 * Primary PostgreSQL-backed deterministic tenant resolver:
 *   1. Custom domain (`Host` / `X-Forwarded-Host` / `x-trucker-custom-domain`)
 *   2. Subdomain (`<slug>.trucker-ye.online` / `x-trucker-tenant-subdomain`)
 *   3. Explicit URL `<slug>` / `X-Tenant-Slug`
 *   4. Platform default
 *
 * Reads routing metadata from PostgreSQL `trucker_prod` and loads tenant fleet/data
 * directly from that tenant's isolated PostgreSQL DB (or external custom PostgreSQL server).
 */
export async function resolveTenantContextAsync(params: {
  host?: string | null;
  customDomainHeader?: string | null;
  subdomainHeader?: string | null;
  previewSubdomain?: string | null;
  explicitSlug?: string | null;
}): Promise<ResolvedTenantContext> {
  const store = getStore();
  const syncedFromPg = await syncMockStoreFromPostgresAsync(store);
  if (!syncedFromPg) {
    return resolveTenantContext(params);
  }

  const hostContext = resolveHostContext(params.host, params.previewSubdomain);
  const pgSnap = await fetchPgPlatformSnapshot();
  const pgConfigs = pgSnap?.tenantDbConfigs || [];

  const buildFromTenant = async (
    tenant: TenantPublicProfile,
    resolvedBy: TenantResolutionSource
  ): Promise<ResolvedTenantContext> => {
    const pgCfg = pgConfigs.find(
      (c) => normalizeSlug(c.tenant_slug) === normalizeSlug(tenant.slug)
    );
    const dbRouting: TenantDbRoutingPublic = pgCfg
      ? {
          isolation_mode: pgCfg.isolation_mode,
          db_engine: pgCfg.db_engine,
          isolated_db_path: pgCfg.isolated_db_path || undefined,
          external_dsn_configured: pgCfg.external_dsn_configured,
          external_dsn_masked: pgCfg.external_dsn_masked || undefined,
          last_health_status: pgCfg.last_health_status,
          last_health_checked_at: pgCfg.last_health_checked_at || undefined,
          last_health_latency_ms:
            typeof pgCfg.last_health_latency_ms === 'number'
              ? pgCfg.last_health_latency_ms
              : undefined,
          last_health_message: pgCfg.last_health_message || undefined,
        }
      : tenant.db_routing || toPublicDbRouting(null, tenant.slug);
    const homeConfig = parseTenantHomeConfig(pgCfg?.home_config_json);

    let trucks: TruckUnitSummary[] = store.trucks.filter((tr) => tr.carrier_slug === tenant.slug);
    let dataSource: ResolvedTenantContext['dataSource'] =
      dbRouting.isolation_mode === 'ISOLATED_LOCAL_DB'
        ? 'ISOLATED_LOCAL_DB'
        : dbRouting.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB'
          ? 'EXTERNAL_CUSTOM_SERVER_DB'
          : 'SHARED_FALLBACK';

    const isoPg = await pgFetchTenantIsolatedData(tenant.slug);
    if (isoPg) {
      if (isoPg.source === 'ISOLATED_LOCAL_DB') dataSource = 'ISOLATED_LOCAL_DB';
      else if (isoPg.source === 'EXTERNAL_CUSTOM_SERVER_DB') dataSource = 'EXTERNAL_CUSTOM_SERVER_DB';
      if (isoPg.health_status === 'UNREACHABLE') {
        dbRouting.last_health_status = 'UNREACHABLE';
      }
      if (Array.isArray(isoPg.trucks)) {
        trucks = isoPg.trucks.map((row) => ({
          id: row.id,
          slug: normalizeSlug(row.plate_number) || row.id,
          plate: row.plate_number,
          model: row.make_model,
          type: mapDbTruckTypeToPortal(row.truck_type),
          driver: row.driver_name_ar || row.driver_name_en || row.carrier_name_ar,
          license: row.license_number || `YE-${row.plate_number}`,
          rate: Number(row.daily_rental_rate_cents || 45000),
          perKmRateCents: Number(row.per_km_rate_cents || 225),
          payloadKg: Number(row.payload_capacity_kg || 28000),
          status: row.availability_status || 'AVAILABLE_NOW',
          city_en: 'Yemen & GCC',
          city_ar: 'اليمن والخليج',
          carrier_slug: row.carrier_slug,
          carrier_name_en: row.carrier_name_en,
          carrier_name_ar: row.carrier_name_ar,
          gcc_cross_border_approved: Boolean(row.gcc_cross_border_approved),
          has_reefer_unit: Boolean(row.has_reefer_unit),
          latitude: typeof row.current_latitude === 'number' ? row.current_latitude : 15.3694,
          longitude: typeof row.current_longitude === 'number' ? row.current_longitude : 44.191,
        }));
      }
    }

    const shipments = store.shipments.filter(
      (sh) => sh.shipperSlug === tenant.slug || sh.assignedCarrierSlug === tenant.slug
    );

    const enrichedTenant: TenantPublicProfile = {
      ...tenant,
      kyc_verified: isoPg?.kyc_verified !== undefined ? Boolean(isoPg.kyc_verified) : tenant.kyc_verified,
      kyb_status: isoPg?.kyb_status || tenant.kyb_status || (tenant.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT'),
      kyb_dossier: isoPg?.kyb_dossier || tenant.kyb_dossier,
      subdomain: pgCfg?.subdomain || tenant.subdomain || tenant.slug,
      custom_domain: pgCfg?.custom_domain || tenant.custom_domain || undefined,
      home_config: homeConfig,
      db_routing: dbRouting,
      active_trucks_count: trucks.length,
      active_loads_count: shipments.length,
    };

    return {
      resolvedBy,
      hostContext,
      tenant: enrichedTenant,
      dbConfig: null,
      dbRouting,
      homeConfig,
      dataSource,
      trucks,
      shipments,
    };
  };

  // 1. Custom Domain
  const customDomainCandidate =
    normalizeCustomDomain(params.customDomainHeader) ||
    (hostContext.kind === 'CUSTOM_DOMAIN' ? hostContext.customDomain : null);
  if (customDomainCandidate) {
    const byDomain = pgConfigs.find(
      (c) => c.custom_domain && normalizeCustomDomain(c.custom_domain) === customDomainCandidate
    );
    const tenant = byDomain
      ? store.tenants.find((t) => normalizeSlug(t.slug) === normalizeSlug(byDomain.tenant_slug))
      : store.tenants.find(
          (t) => t.custom_domain && normalizeCustomDomain(t.custom_domain) === customDomainCandidate
        );
    if (tenant) {
      return buildFromTenant(tenant, 'CUSTOM_DOMAIN');
    }
  }

  // 2. Subdomain
  const subdomainCandidate =
    (params.subdomainHeader || '').trim().toLowerCase() ||
    (hostContext.kind === 'TENANT_WHITE_LABEL' ? hostContext.tenantSlug : null);
  if (subdomainCandidate) {
    const bySub = pgConfigs.find(
      (c) =>
        (c.subdomain && c.subdomain.toLowerCase() === subdomainCandidate) ||
        normalizeSlug(c.tenant_slug) === normalizeSlug(subdomainCandidate)
    );
    const targetSlug = bySub?.tenant_slug || subdomainCandidate;
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === normalizeSlug(targetSlug));
    if (tenant) {
      return buildFromTenant(tenant, 'SUBDOMAIN');
    }
  }

  // 3. Explicit URL <slug>
  if (params.explicitSlug) {
    const cleanedSlug = normalizeSlug(params.explicitSlug);
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === cleanedSlug);
    if (tenant) {
      return buildFromTenant(tenant, 'URL_SLUG');
    }
  }

  // 4. Platform default
  return {
    resolvedBy: 'PLATFORM_DEFAULT',
    hostContext,
    tenant: null,
    dbConfig: null,
    dbRouting: null,
    homeConfig: null,
    dataSource: 'SHARED_FALLBACK',
    trucks: [],
    shipments: [],
  };
}
