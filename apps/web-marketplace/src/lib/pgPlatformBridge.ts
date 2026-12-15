/**
 * Next.js Server-Side PostgreSQL Platform Bridge.
 *
 * Routes live reads/writes through `trucker-ye-api.service` (`127.0.0.1:18040/api/v2/internal/pg/*`),
 * backed by SQLAlchemy 2.0 Async + asyncpg + PostGIS on primary PostgreSQL (`trucker_prod`)
 * and per-tenant isolated PostgreSQL databases (`trucker_tenant_<slug>` / external custom PG servers).
 * Legacy SQLite (`trucker_prod.db`) is only used as a fallback if PostgreSQL/API is unreachable.
 */

import type {
  TenantDbEngine,
  TenantDbHealthStatus,
  TenantDbIsolationMode,
  TenantHomeConfig,
} from '@trucker-os/shared-contracts';
import type {
  SqliteDriverRow,
  SqlitePartnerInquiryRow,
  SqliteTenantRow,
  SqliteTruckRow,
  SqliteUserRow,
} from './sqlitePersistence';

export interface PgTenantDbConfigSummary {
  tenant_slug: string;
  tenant_id: string | null;
  isolation_mode: TenantDbIsolationMode;
  db_engine: TenantDbEngine;
  isolated_db_path: string | null;
  external_dsn_configured: boolean;
  external_dsn_masked: string | null;
  subdomain: string | null;
  custom_domain: string | null;
  home_config_json: string;
  last_health_status: TenantDbHealthStatus;
  last_health_checked_at: string | null;
  last_health_latency_ms: number | null;
  last_health_message: string | null;
  is_test_data: boolean;
}

export interface PgPlatformSnapshot {
  loadedAt: number;
  engine: string;
  tenants: (SqliteTenantRow & { is_test_data?: boolean })[];
  users: (SqliteUserRow & { is_test_data?: boolean })[];
  drivers: SqliteDriverRow[];
  trucks: (SqliteTruckRow & { is_test_data?: boolean })[];
  partnerInquiries: SqlitePartnerInquiryRow[];
  tenantDbConfigs: PgTenantDbConfigSummary[];
}

export interface PgTenantIsolatedDataResult {
  source: string;
  db_engine: string;
  health_status: string;
  trucks: SqliteTruckRow[];
  users_count: number;
}

const PG_SNAPSHOT_TTL_MS = 4_000;
const globalPgCache = globalThis as unknown as {
  __truckerPgSnapshotCache?: PgPlatformSnapshot | null;
};

function getInternalApiBase(): string {
  return (
    process.env.INTERNAL_PYTHON_API_URL?.trim() ||
    process.env.TRUCKER_API_INTERNAL_URL?.trim() ||
    'http://127.0.0.1:18040'
  ).replace(/\/+$/, '');
}

export function invalidatePgSnapshotCache(): void {
  globalPgCache.__truckerPgSnapshotCache = null;
}

export async function fetchPgPlatformSnapshot(
  options?: { forceRefresh?: boolean; includeTestData?: boolean }
): Promise<PgPlatformSnapshot | null> {
  const cached = globalPgCache.__truckerPgSnapshotCache;
  if (
    !options?.forceRefresh &&
    cached &&
    Date.now() - cached.loadedAt < PG_SNAPSHOT_TTL_MS
  ) {
    return cached;
  }

  const includeTest = options?.includeTestData !== false ? 'true' : 'false';
  try {
    const res = await fetch(
      `${getInternalApiBase()}/api/v2/internal/pg/snapshot?include_test_data=${includeTest}`,
      {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Omit<PgPlatformSnapshot, 'loadedAt'>;
    const snap: PgPlatformSnapshot = {
      ...data,
      loadedAt: Date.now(),
    };
    globalPgCache.__truckerPgSnapshotCache = snap;
    return snap;
  } catch {
    return null;
  }
}

export async function pgVerifyUserPassword(
  identifier: string,
  password: string,
  tenantSlug?: string
): Promise<{ found: boolean; matched: boolean; inactive?: boolean; source?: string } | null> {
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier,
        password,
        tenant_slug: tenantSlug || null,
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      found: boolean;
      matched: boolean;
      inactive?: boolean;
      source?: string;
    };
  } catch {
    return null;
  }
}

export async function pgRegisterTenant(payload: Record<string, unknown>): Promise<{
  ok: boolean;
  status: number;
  data?: {
    tenant_id: string;
    user_id: string;
    truck_id?: string | null;
    isolated_db_name: string;
    db_config: PgTenantDbConfigSummary;
  };
  detail?: string;
}> {
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/register-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, status: res.status, detail: String(json.detail || 'PostgreSQL registration failed.') };
    }
    invalidatePgSnapshotCache();
    return {
      ok: true,
      status: res.status,
      data: json as {
        tenant_id: string;
        user_id: string;
        truck_id?: string | null;
        isolated_db_name: string;
        db_config: PgTenantDbConfigSummary;
      },
    };
  } catch {
    return { ok: false, status: 503, detail: 'PostgreSQL platform API unreachable.' };
  }
}

export async function pgUpsertTenant(payload: Record<string, unknown>): Promise<{
  ok: boolean;
  status: number;
  data?: { tenant_id: string; db_config: PgTenantDbConfigSummary };
  detail?: string;
}> {
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/tenants/upsert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, status: res.status, detail: String(json.detail || 'PostgreSQL tenant upsert failed.') };
    }
    invalidatePgSnapshotCache();
    return {
      ok: true,
      status: res.status,
      data: json as { tenant_id: string; db_config: PgTenantDbConfigSummary },
    };
  } catch {
    return { ok: false, status: 503, detail: 'PostgreSQL platform API unreachable.' };
  }
}

export async function pgUpdateTenantConfig(
  slug: string,
  payload: {
    subdomain?: string | null;
    custom_domain?: string | null;
    isolation_mode?: string;
    db_engine?: string;
    external_dsn?: string;
    clear_external_dsn?: boolean;
    home_config?: TenantHomeConfig;
    branding?: Record<string, unknown>;
  }
): Promise<{
  ok: boolean;
  status: number;
  data?: {
    tenant_slug: string;
    branding: Record<string, unknown>;
    db_config: PgTenantDbConfigSummary;
  };
  detail?: string;
}> {
  try {
    const res = await fetch(
      `${getInternalApiBase()}/api/v2/internal/pg/tenants/${encodeURIComponent(slug)}/config`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
      }
    );
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, status: res.status, detail: String(json.detail || 'PostgreSQL tenant config update failed.') };
    }
    invalidatePgSnapshotCache();
    return {
      ok: true,
      status: res.status,
      data: json as {
        tenant_slug: string;
        branding: Record<string, unknown>;
        db_config: PgTenantDbConfigSummary;
      },
    };
  } catch {
    return { ok: false, status: 503, detail: 'PostgreSQL platform API unreachable.' };
  }
}

export async function pgFetchTenantIsolatedData(
  slug: string
): Promise<PgTenantIsolatedDataResult | null> {
  try {
    const res = await fetch(
      `${getInternalApiBase()}/api/v2/internal/pg/tenants/${encodeURIComponent(slug)}/data`,
      {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as PgTenantIsolatedDataResult;
  } catch {
    return null;
  }
}

export async function pgWriteTenantEntity(
  slug: string,
  kind: 'user' | 'truck',
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    const res = await fetch(
      `${getInternalApiBase()}/api/v2/internal/pg/tenants/${encodeURIComponent(slug)}/write-entity`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, payload }),
        signal: AbortSignal.timeout(6000),
      }
    );
    if (res.ok) invalidatePgSnapshotCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function pgCleanupTestData(dryRun: boolean): Promise<{
  ok: boolean;
  data?: Record<string, unknown>;
  detail?: string;
}> {
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/cleanup-test-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dry_run: dryRun }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, detail: String(json.detail || 'Cleanup failed.') };
    }
    invalidatePgSnapshotCache();
    return { ok: true, data: json };
  } catch {
    return { ok: false, detail: 'PostgreSQL platform API unreachable.' };
  }
}
