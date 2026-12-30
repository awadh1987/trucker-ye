/**
 * Next.js Server-Side PostgreSQL Platform Bridge.
 *
 * Routes live reads/writes through `trucker-ye-api.service` (`127.0.0.1:18040/api/v2/internal/pg/*`),
 * backed by SQLAlchemy 2.0 Async + asyncpg + PostGIS on primary PostgreSQL (`trucker_prod`)
 * and per-tenant isolated PostgreSQL databases (`trucker_tenant_<slug>` / external custom PG servers).
 * Legacy SQLite (`trucker_prod.db`) is only used as a fallback if PostgreSQL/API is unreachable.
 */

import crypto from 'crypto';
import type {
  ProcurementOrder,
  ProcurementQuote,
  ProcurementRequisition,
  TenderBidRecord,
  TenderRecord,
  TenantDbEngine,
  TenantDbHealthStatus,
  TenantDbIsolationMode,
  TenantHomeConfig,
  TenantKybDossier,
  TenantKybStatus,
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

export interface PgShipmentRow {
  id: string;
  reference_code: string;
  title_en: string;
  title_ar: string;
  commodity_category: string;
  required_truck_type: string;
  cargo_weight_kg: number;
  cargo_volume_cbm: number;
  weight_mt: number | null;
  pallet_count: number | null;
  estimated_distance_km: number;
  status: string;
  target_rate_cents: number;
  pricing_mode: string;
  unit_rate_cents: number;
  pricing_quantity: number;
  pricing_profile?: Record<string, unknown> | null;
  official_vouchers?: Record<string, unknown>[] | null;
  standby_logs?: Record<string, unknown>[] | null;
  proof_bundle?: Record<string, unknown> | null;
  customs_clearance?: Record<string, unknown> | null;
  origin_hub_code: string | null;
  destination_hub_code: string | null;
  origin_address_en: string;
  origin_address_ar: string;
  destination_address_en: string;
  destination_address_ar: string;
  requires_temperature_control: boolean;
  target_temp_celsius: number | null;
  shipper_slug: string;
  shipper_name_en: string;
  shipper_name_ar: string;
  is_test_data?: boolean;
}

export interface PgPlatformSnapshot {
  loadedAt: number;
  engine: string;
  tenants: (SqliteTenantRow & {
    is_test_data?: boolean;
    kyb_status?: TenantKybStatus;
    kyb_dossier?: TenantKybDossier | null;
  })[];
  users: (SqliteUserRow & { is_test_data?: boolean })[];
  drivers: SqliteDriverRow[];
  trucks: (SqliteTruckRow & {
    is_test_data?: boolean;
    carrier_kyb_status?: TenantKybStatus;
    carrier_kyc_verified?: boolean;
  })[];
  shipments?: PgShipmentRow[];
  partnerInquiries: SqlitePartnerInquiryRow[];
  tenantDbConfigs: PgTenantDbConfigSummary[];
  procurementRequisitions?: ProcurementRequisition[];
  procurementQuotes?: ProcurementQuote[];
  procurementOrders?: ProcurementOrder[];
  tenders?: TenderRecord[];
  tenderBids?: TenderBidRecord[];
}

export interface PgTenantClientRequestRow {
  id: string;
  reference_code: string;
  client_company: string;
  client_name: string;
  email: string;
  phone: string;
  volume: string;
  notes: string;
  status: string;
  created_at: string | null;
}

export interface PgTenantIsolatedShipmentRow {
  id: string;
  reference_code: string;
  title_en: string;
  title_ar: string;
  status: string;
  origin_address_en: string;
  origin_address_ar: string;
  destination_address_en: string;
  destination_address_ar: string;
  cargo_weight_kg: number;
  target_rate_cents: number;
  proof_bundle?: Record<string, unknown> | null;
  official_vouchers?: Record<string, unknown>[] | null;
}

export interface PgTenantUserRow {
  id: string;
  email: string;
  phone: string;
  full_name_en: string;
  full_name_ar: string;
  role: string;
  is_active: boolean;
  license_number?: string | null;
  assigned_truck_plate?: string | null;
}

export interface PgTenantIsolatedDataResult {
  source: string;
  db_engine: string;
  db_name?: string | null;
  health_status: string;
  kyc_verified?: boolean;
  kyb_status?: TenantKybStatus;
  kyb_dossier?: TenantKybDossier | null;
  trucks: (SqliteTruckRow & { is_public_listed?: boolean })[];
  shipments?: PgTenantIsolatedShipmentRow[];
  client_requests?: PgTenantClientRequestRow[];
  users?: PgTenantUserRow[];
  users_count: number;
}

export interface PgKybQueueEntry {
  tenant_id: string;
  tenant_slug: string;
  name_en: string;
  name_ar: string;
  tenant_type: string;
  kyc_verified: boolean;
  kyb_status: TenantKybStatus;
  kyb_dossier: TenantKybDossier;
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

function getInternalBridgeKey(): string {
  const raw = process.env.TRUCKER_INTERNAL_API_KEY?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production') {
      throw new Error(
        'Internal PG bridge misconfigured: TRUCKER_INTERNAL_API_KEY is required in production.'
      );
    }
    const devFallback =
      process.env.JWT_SECRET_KEY?.trim() ||
      process.env.DATABASE_URL?.trim() ||
      'trucker-os-local-internal-v1';
    return crypto
      .createHash('sha256')
      .update(`trucker-os:internal-pg-bridge:v1:${devFallback}`, 'utf8')
      .digest('hex');
  }
  return crypto
    .createHash('sha256')
    .update(`trucker-os:internal-pg-bridge:v1:${raw}`, 'utf8')
    .digest('hex');
}

function internalHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'X-Trucker-Internal-Key': getInternalBridgeKey(),
    ...(extra || {}),
  };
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
        headers: internalHeaders(),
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
      headers: internalHeaders({ 'Content-Type': 'application/json' }),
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

export async function pgUpdateUserPasswordHash(payload: {
  id?: string;
  email?: string;
  passwordHash: string;
  tenantSlug?: string;
}): Promise<{ ok: boolean; status: number; detail?: string }> {
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/auth/reset-password`, {
      method: 'POST',
      headers: internalHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        user_id: payload.id || null,
        email: payload.email || null,
        password_hash: payload.passwordHash,
        tenant_slug: payload.tenantSlug || null,
      }),
      signal: AbortSignal.timeout(5000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        detail: String(json.detail || 'PostgreSQL password reset failed.'),
      };
    }
    invalidatePgSnapshotCache();
    return { ok: true, status: res.status };
  } catch {
    return { ok: false, status: 503, detail: 'PostgreSQL platform API unreachable.' };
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
      headers: internalHeaders({ 'Content-Type': 'application/json' }),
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
      headers: internalHeaders({ 'Content-Type': 'application/json' }),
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
        headers: internalHeaders({ 'Content-Type': 'application/json' }),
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
        headers: internalHeaders(),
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
  kind:
    | 'user'
    | 'truck'
    | 'shipment'
    | 'procurement_requisition'
    | 'procurement_quote'
    | 'procurement_order'
    | 'tender'
    | 'tender_bid'
    | 'client_request'
    | 'truck_publish'
    | 'truck_delete'
    | 'user_delete'
    | 'tenant_profile'
    | 'client_request_action'
    | 'shipment_epod'
    | 'kyb_document'
    | 'kyb_submit'
    | 'kyb_review',
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    const res = await fetch(
      `${getInternalApiBase()}/api/v2/internal/pg/tenants/${encodeURIComponent(slug)}/write-entity`,
      {
        method: 'POST',
        headers: internalHeaders({ 'Content-Type': 'application/json' }),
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

export async function pgFetchKybQueue(): Promise<PgKybQueueEntry[]> {
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/kyb/queue`, {
      method: 'GET',
      headers: internalHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: PgKybQueueEntry[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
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
      headers: internalHeaders({ 'Content-Type': 'application/json' }),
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

export interface PgAccountingOverviewResult {
  accounts: { code: string; category: string; nameEn: string; nameAr: string }[];
  trialBalance: {
    code: string;
    category: string;
    nameEn: string;
    nameAr: string;
    debitCents: number;
    creditCents: number;
    netCents: number;
  }[];
  journals: Record<string, unknown>[];
  totals: {
    totalDebitCents: number;
    totalCreditCents: number;
    imbalanceCents: number;
    isBalanced: boolean;
    entriesCount: number;
  };
}

export async function pgFetchAccountingOverview(params?: {
  tenantId?: string | null;
  tenantSlug?: string | null;
  limit?: number;
}): Promise<{ ok: true; data: PgAccountingOverviewResult } | { ok: false; status: number; detail: string }> {
  try {
    const qs = new URLSearchParams();
    if (params?.tenantId) qs.set('tenant_id', params.tenantId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const extra: Record<string, string> = {};
    if (params?.tenantSlug) extra['X-Tenant-Slug'] = params.tenantSlug;
    const url = `${getInternalApiBase()}/api/v2/internal/pg/accounting/overview${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: internalHeaders(extra),
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        detail: String(json.detail || 'PostgreSQL accounting overview failed.'),
      };
    }
    return { ok: true, data: json as unknown as PgAccountingOverviewResult };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      detail:
        err instanceof Error
          ? err.message
          : 'PostgreSQL accounting ledger service is unreachable.',
    };
  }
}

export async function pgPostAccountingJournal(payload: {
  idempotency_key: string;
  reference_type: string;
  reference_id: string;
  description_en: string;
  description_ar: string;
  actor_user_id?: string | null;
  actor_name: string;
  actor_role: string;
  tenant_id?: string | null;
  tenant_slug?: string | null;
  original_currency?: string;
  lines: { account_code: string; debit_cents: number; credit_cents: number; memo?: string }[];
}): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; detail: string }
> {
  try {
    const extra: Record<string, string> = { 'Content-Type': 'application/json' };
    if (payload.tenant_slug) extra['X-Tenant-Slug'] = payload.tenant_slug;
    const res = await fetch(`${getInternalApiBase()}/api/v2/internal/pg/accounting/journals`, {
      method: 'POST',
      headers: internalHeaders(extra),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        detail: String(json.detail || 'PostgreSQL journal posting rejected.'),
      };
    }
    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      detail:
        err instanceof Error
          ? err.message
          : 'PostgreSQL accounting ledger service is unreachable.',
    };
  }
}
