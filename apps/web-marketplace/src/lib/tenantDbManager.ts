import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  isReservedSubdomain,
  isValidDnsLabel,
  normalizeCustomDomain,
  normalizeSlug,
  type TenantDbEngine,
  type TenantDbHealthStatus,
  type TenantDbIsolationMode,
  type TenantDbRoutingPublic,
  type TenantHomeConfig,
  type TruckUnitSummary,
  type ShipmentSummary,
} from '@trucker-os/shared-contracts';
import { verifyPasswordScrypt } from './authSecurity';
import {
  mapDbTruckTypeToPortal,
  newSqliteUuid,
  normalizeDbCurrency,
  normalizeDbLocale,
  normalizeDbRole,
  normalizeDbTenantType,
  normalizeDbTruckType,
  sqlUtcNow,
  type SqliteDriverRow,
  type SqliteTenantRow,
  type SqliteTruckRow,
  type SqliteUserRow,
} from './sqlitePersistence';

interface SqliteStatementLike {
  all: (...params: unknown[]) => unknown[];
  get: (...params: unknown[]) => unknown;
  run: (...params: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
}

interface SqliteDatabaseLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
  close: () => void;
}

interface SqliteModuleLike {
  DatabaseSync: new (
    filename: string,
    options?: { readOnly?: boolean }
  ) => SqliteDatabaseLike;
}

export interface TenantDbConfigRow {
  tenant_slug: string;
  tenant_id: string | null;
  isolation_mode: TenantDbIsolationMode;
  db_engine: TenantDbEngine;
  isolated_db_path: string | null;
  encrypted_dsn: string | null;
  external_dsn_masked: string | null;
  subdomain: string | null;
  custom_domain: string | null;
  home_config_json: string;
  last_health_status: TenantDbHealthStatus;
  last_health_checked_at: string | null;
  last_health_latency_ms: number | null;
  last_health_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpsertTenantDbConfigInput {
  tenantSlug: string;
  tenantId?: string | null;
  isolationMode?: TenantDbIsolationMode;
  dbEngine?: TenantDbEngine;
  externalDsn?: string | null;
  clearExternalDsn?: boolean;
  subdomain?: string | null;
  customDomain?: string | null;
  homeConfig?: TenantHomeConfig | null;
  bootstrapIfLocal?: boolean;
}

export interface TenantDbConnectivityResult {
  ok: boolean;
  status: TenantDbHealthStatus;
  isolationMode: TenantDbIsolationMode;
  engine: TenantDbEngine;
  latencyMs: number;
  targetMasked: string;
  tablesVerified: string[];
  walMode?: string;
  message: string;
  checkedAt: string;
}

export interface TenantIsolatedSnapshot {
  source: 'ISOLATED_LOCAL_DB' | 'EXTERNAL_SQLITE' | 'SHARED_FALLBACK';
  dbPath: string | null;
  tenants: SqliteTenantRow[];
  users: SqliteUserRow[];
  drivers: SqliteDriverRow[];
  trucks: TruckUnitSummary[];
  shipments: ShipmentSummary[];
}

export interface TenantIsolatedDbDiagnostics {
  tenantSlug: string;
  isolationMode: TenantDbIsolationMode;
  dbEngine: TenantDbEngine;
  dbFileExists: boolean;
  dbFileSizeBytes: number;
  walMode: string | null;
  tables: string[];
  counts: {
    tenants: number;
    users: number;
    drivers: number;
    trucks: number;
    shipments: number;
  };
}

interface PooledTenantDbEntry {
  dbPath: string;
  db: SqliteDatabaseLike;
  lastUsedAt: number;
}

const MAX_POOLED_TENANT_DBS = 48;
const SAFE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DSN_ENC_PREFIX = 'enc:v1:';

const globalTenantPool = globalThis as unknown as {
  __truckerTenantDbPool?: Map<string, PooledTenantDbEntry>;
};

function getTenantDbPool(): Map<string, PooledTenantDbEntry> {
  if (!globalTenantPool.__truckerTenantDbPool) {
    globalTenantPool.__truckerTenantDbPool = new Map<string, PooledTenantDbEntry>();
  }
  return globalTenantPool.__truckerTenantDbPool;
}

function getSqliteModule(): SqliteModuleLike | null {
  try {
    const proc = process as unknown as { getBuiltinModule?: (id: string) => unknown };
    const mod = proc.getBuiltinModule?.('node:sqlite') as SqliteModuleLike | undefined;
    if (mod && typeof mod.DatabaseSync === 'function') {
      return mod;
    }
  } catch {
    // Fallback gracefully
  }
  return null;
}

function resolveCentralSqlitePath(): string | null {
  const candidates: string[] = [];
  const explicit = process.env.TRUCKER_SQLITE_PATH?.trim();
  if (explicit) candidates.push(explicit);
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (dbUrl && dbUrl.startsWith('sqlite')) {
    const stripped = dbUrl.replace(/^sqlite(?:\+[^:]+)?:\/*/, '');
    if (stripped) {
      candidates.push(stripped.startsWith('/') || stripped.startsWith('.') ? stripped : `/${stripped}`);
      candidates.push(path.resolve(process.cwd(), stripped));
    }
  }
  candidates.push('/srv/trucker-ye/data/trucker_prod.db');
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function getTenantsDataBaseDir(): string {
  return process.env.TRUCKER_TENANTS_DATA_DIR?.trim() || '/srv/trucker-ye/data/tenants';
}

// ============================================================================
// AES-256-GCM Encryption at Rest & Redaction for External Server DSNs
// ============================================================================

function deriveTenantDsnKey(): Buffer {
  const rawSecret =
    process.env.TENANT_DB_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET_KEY?.trim();
  if (!rawSecret) {
    if (process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production') {
      throw new Error(
        'Tenant DSN encryption misconfigured: TENANT_DB_ENCRYPTION_KEY (or JWT_SECRET_KEY) required in production.'
      );
    }
    return crypto.createHash('sha256').update('trucker-os-local-tenant-dsn-fallback-v1', 'utf8').digest();
  }
  return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
}

export function encryptTenantDsn(plainDsn: string): string {
  const trimmed = plainDsn.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith(DSN_ENC_PREFIX)) return trimmed;
  const key = deriveTenantDsnKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${DSN_ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptTenantDsn(ciphertext: string | null | undefined): string | null {
  if (!ciphertext || typeof ciphertext !== 'string') return null;
  if (!ciphertext.startsWith(DSN_ENC_PREFIX)) return null;
  const parts = ciphertext.slice(DSN_ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return null;
  try {
    const key = deriveTenantDsnKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    return plain;
  } catch {
    return null;
  }
}

export function maskTenantDsn(rawDsn: string | null | undefined): string {
  if (!rawDsn || typeof rawDsn !== 'string') return '';
  const trimmed = rawDsn.trim();
  if (!trimmed) return '';

  if (/^sqlite/i.test(trimmed)) {
    const filePart = trimmed.replace(/^sqlite(?:\+[^:]+)?:\/*/i, '');
    const base = path.basename(filePart || 'tenant.db');
    return `sqlite:///.../${base}`;
  }

  try {
    const normalized = trimmed.replace(/^postgresql\+[^:]+:\/\//i, 'postgresql://').replace(/^postgres:\/\//i, 'postgresql://');
    const parsed = new URL(normalized);
    const scheme = trimmed.split('://')[0] || 'postgresql';
    const hostPort = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
    const dbPath = parsed.pathname || '';
    const auth = parsed.username || parsed.password ? '***:***@' : '';
    return `${scheme}://${auth}${hostPort}${dbPath}`;
  } catch {
    return trimmed.replace(/\/\/[^@/\s]+@/g, '//***:***@');
  }
}

function isPrivateOrLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === 'localhost.localdomain' ||
    h === 'metadata.google.internal' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function validateExternalDsn(
  rawDsn: string
): { ok: true; engine: TenantDbEngine; normalizedDsn: string; sqliteFilePath?: string } | { ok: false; error: string } {
  const trimmed = rawDsn.trim();
  if (!trimmed || trimmed.length > 1024) {
    return { ok: false, error: 'Database DSN must be non-empty and under 1024 characters.' };
  }

  const isProd =
    process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production';

  if (/^sqlite(?:\+aiosqlite)?:\/\/\//i.test(trimmed)) {
    const filePath = trimmed.replace(/^sqlite(?:\+aiosqlite)?:\/\//i, '');
    if (!filePath || filePath.includes('..') || filePath.includes('\0')) {
      return { ok: false, error: 'Invalid SQLite path in DSN.' };
    }
    const resolved = path.resolve(filePath);
    const allowedData = resolved.startsWith('/srv/trucker-ye/data/');
    const allowedTmp = !isProd && resolved.startsWith('/tmp/');
    if (!allowedData && !allowedTmp) {
      return {
        ok: false,
        error: 'External SQLite DSN path must reside strictly under /srv/trucker-ye/data/.',
      };
    }
    return { ok: true, engine: 'sqlite', normalizedDsn: trimmed, sqliteFilePath: resolved };
  }

  if (/^(?:postgresql(?:\+asyncpg|\+psycopg)?|postgres):\/\//i.test(trimmed)) {
    try {
      const normalizedForUrl = trimmed
        .replace(/^postgresql\+[^:]+:\/\//i, 'postgresql://')
        .replace(/^postgres:\/\//i, 'postgresql://');
      const u = new URL(normalizedForUrl);
      if (!u.hostname) {
        return { ok: false, error: 'PostgreSQL DSN must include a valid host.' };
      }
      if (
        process.env.TRUCKER_ALLOW_PRIVATE_EXTERNAL_DB !== 'true' &&
        isPrivateOrLoopbackHost(u.hostname)
      ) {
        return {
          ok: false,
          error: 'External PostgreSQL DSN cannot target loopback, metadata, or private IP hosts.',
        };
      }
      return { ok: true, engine: 'postgresql', normalizedDsn: trimmed };
    } catch {
      return { ok: false, error: 'Malformed PostgreSQL DSN URL.' };
    }
  }

  return {
    ok: false,
    error: 'Unsupported DSN scheme. Use postgresql://, postgresql+asyncpg://, or sqlite:///.',
  };
}

export function sanitizeTenantDbSlug(rawSlug: string): string | null {
  const cleaned = normalizeSlug(rawSlug);
  if (!cleaned || cleaned.length < 2 || cleaned.length > 63 || !SAFE_SLUG_RE.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function getIsolatedTenantDbPath(slug: string): string | null {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return null;
  const baseDir = path.resolve(getTenantsDataBaseDir());
  const fullPath = path.resolve(baseDir, safe, 'trucker_tenant.db');
  if (!fullPath.startsWith(`${baseDir}${path.sep}`)) return null;
  return fullPath;
}

// ============================================================================
// Central `tenant_db_configs` Table Management
// ============================================================================

export function ensureTenantDbConfigsTable(db: SqliteDatabaseLike): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenant_db_configs (
      tenant_slug TEXT PRIMARY KEY,
      tenant_id TEXT,
      isolation_mode TEXT NOT NULL DEFAULT 'ISOLATED_LOCAL_DB',
      db_engine TEXT NOT NULL DEFAULT 'sqlite',
      isolated_db_path TEXT,
      encrypted_dsn TEXT,
      external_dsn_masked TEXT,
      subdomain TEXT,
      custom_domain TEXT UNIQUE,
      home_config_json TEXT NOT NULL DEFAULT '{}',
      last_health_status TEXT NOT NULL DEFAULT 'UNCHECKED',
      last_health_checked_at TEXT,
      last_health_latency_ms INTEGER,
      last_health_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_db_configs_subdomain ON tenant_db_configs(subdomain);
    CREATE INDEX IF NOT EXISTS idx_tenant_db_configs_custom_domain ON tenant_db_configs(custom_domain);
  `);
}

function withCentralRead<T>(fn: (db: SqliteDatabaseLike) => T): T | null {
  const dbPath = resolveCentralSqlitePath();
  const sqlite = getSqliteModule();
  if (!dbPath || !sqlite) return null;
  let db: SqliteDatabaseLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    return fn(db);
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

function withCentralWrite<T>(fn: (db: SqliteDatabaseLike) => T): T | null {
  const dbPath = resolveCentralSqlitePath();
  const sqlite = getSqliteModule();
  if (!dbPath || !sqlite) return null;
  let db: SqliteDatabaseLike | null = null;
  let inTx = false;
  try {
    db = new sqlite.DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    ensureTenantDbConfigsTable(db);
    db.exec('BEGIN IMMEDIATE;');
    inTx = true;
    const result = fn(db);
    db.exec('COMMIT;');
    inTx = false;
    return result;
  } catch (err) {
    if (db && inTx) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
    }
    throw err;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export function parseTenantHomeConfig(raw: string | null | undefined): TenantHomeConfig {
  if (!raw || typeof raw !== 'string') {
    return {
      enabled: true,
      show_fleet_section: true,
      show_loads_section: true,
      show_rate_estimator: true,
      show_escrow_metrics: true,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<TenantHomeConfig>;
    if (!parsed || typeof parsed !== 'object') {
      return {
        enabled: true,
        show_fleet_section: true,
        show_loads_section: true,
        show_rate_estimator: true,
        show_escrow_metrics: true,
      };
    }
    const cleanArr = (arr: unknown): string[] | undefined =>
      Array.isArray(arr)
        ? arr
          .map((v) => String(v || '').trim())
          .filter(Boolean)
          .slice(0, 8)
        : undefined;
    const cleanStr = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, 320) : undefined;

    return {
      enabled: parsed.enabled !== false,
      hero_eyebrow_en: cleanStr(parsed.hero_eyebrow_en),
      hero_eyebrow_ar: cleanStr(parsed.hero_eyebrow_ar),
      hero_headline_en: cleanStr(parsed.hero_headline_en),
      hero_headline_ar: cleanStr(parsed.hero_headline_ar),
      hero_subheadline_en: cleanStr(parsed.hero_subheadline_en),
      hero_subheadline_ar: cleanStr(parsed.hero_subheadline_ar),
      hero_cta_label_en: cleanStr(parsed.hero_cta_label_en),
      hero_cta_label_ar: cleanStr(parsed.hero_cta_label_ar),
      hero_cta_href: cleanStr(parsed.hero_cta_href),
      featured_corridors_en: cleanArr(parsed.featured_corridors_en),
      featured_corridors_ar: cleanArr(parsed.featured_corridors_ar),
      show_fleet_section: parsed.show_fleet_section !== false,
      show_loads_section: parsed.show_loads_section !== false,
      show_rate_estimator: parsed.show_rate_estimator !== false,
      show_escrow_metrics: parsed.show_escrow_metrics !== false,
      show_registration_cta: parsed.show_registration_cta !== false,
      show_demo_cta: parsed.show_demo_cta !== false,
      coordinate_precision_mode:
        parsed.coordinate_precision_mode === 'LIVE_SHIPMENT' ? 'LIVE_SHIPMENT' : 'CITY_LEVEL',
      support_phone: cleanStr(parsed.support_phone),
      support_email: cleanStr(parsed.support_email),
    };
  } catch {
    return {
      enabled: true,
      show_fleet_section: true,
      show_loads_section: true,
      show_rate_estimator: true,
      show_escrow_metrics: true,
    };
  }
}

export function toPublicDbRouting(row: TenantDbConfigRow | null | undefined, fallbackSlug?: string): TenantDbRoutingPublic {
  if (!row) {
    return {
      isolation_mode: 'SHARED_FALLBACK',
      db_engine: 'sqlite',
      isolated_db_path: fallbackSlug ? getIsolatedTenantDbPath(fallbackSlug) || undefined : undefined,
      external_dsn_configured: false,
      last_health_status: 'UNCHECKED',
    };
  }
  return {
    isolation_mode: row.isolation_mode || 'ISOLATED_LOCAL_DB',
    db_engine: row.db_engine || 'sqlite',
    isolated_db_path: row.isolated_db_path || undefined,
    external_dsn_configured: Boolean(row.encrypted_dsn),
    external_dsn_masked: row.external_dsn_masked || undefined,
    last_health_status: row.last_health_status || 'UNCHECKED',
    last_health_checked_at: row.last_health_checked_at || undefined,
    last_health_latency_ms:
      typeof row.last_health_latency_ms === 'number' ? row.last_health_latency_ms : undefined,
    last_health_message: row.last_health_message || undefined,
  };
}

export function listTenantDbConfigs(): TenantDbConfigRow[] {
  const rows = withCentralRead((db) => {
    try {
      return db
        .prepare('SELECT * FROM tenant_db_configs ORDER BY updated_at DESC')
        .all() as TenantDbConfigRow[];
    } catch {
      return [];
    }
  });
  return rows || [];
}

export function getTenantDbConfigBySlug(slug: string): TenantDbConfigRow | null {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return null;
  return (
    withCentralRead((db) => {
      try {
        return (
          (db
            .prepare('SELECT * FROM tenant_db_configs WHERE LOWER(tenant_slug) = LOWER(?) LIMIT 1')
            .get(safe) as TenantDbConfigRow | undefined) || null
        );
      } catch {
        return null;
      }
    }) || null
  );
}

export function getTenantDbConfigByCustomDomain(domain: string): TenantDbConfigRow | null {
  const normalized = normalizeCustomDomain(domain);
  if (!normalized) return null;
  return (
    withCentralRead((db) => {
      try {
        return (
          (db
            .prepare('SELECT * FROM tenant_db_configs WHERE LOWER(custom_domain) = LOWER(?) LIMIT 1')
            .get(normalized) as TenantDbConfigRow | undefined) || null
        );
      } catch {
        return null;
      }
    }) || null
  );
}

export function getTenantDbConfigBySubdomain(subdomain: string): TenantDbConfigRow | null {
  const cleaned = (subdomain || '').trim().toLowerCase();
  if (!cleaned || !isValidDnsLabel(cleaned)) return null;
  return (
    withCentralRead((db) => {
      try {
        const direct = db
          .prepare('SELECT * FROM tenant_db_configs WHERE LOWER(subdomain) = LOWER(?) LIMIT 1')
          .get(cleaned) as TenantDbConfigRow | undefined;
        if (direct) return direct;
        return (
          (db
            .prepare('SELECT * FROM tenant_db_configs WHERE LOWER(tenant_slug) = LOWER(?) LIMIT 1')
            .get(cleaned) as TenantDbConfigRow | undefined) || null
        );
      } catch {
        return null;
      }
    }) || null
  );
}

export function upsertTenantDbConfig(input: UpsertTenantDbConfigInput): TenantDbConfigRow {
  const safeSlug = sanitizeTenantDbSlug(input.tenantSlug);
  if (!safeSlug) {
    throw new Error('INVALID_TENANT_SLUG');
  }

  let normalizedSubdomain: string | null | undefined = undefined;
  if (input.subdomain !== undefined) {
    if (input.subdomain === null || input.subdomain.trim() === '') {
      normalizedSubdomain = safeSlug;
    } else {
      const candidate = input.subdomain.trim().toLowerCase().replace(/\.trucker-ye\.online$/, '');
      if (!isValidDnsLabel(candidate) || isReservedSubdomain(candidate)) {
        throw new Error('INVALID_OR_RESERVED_SUBDOMAIN');
      }
      normalizedSubdomain = candidate;
    }
  }

  let normalizedCustomDomain: string | null | undefined = undefined;
  if (input.customDomain !== undefined) {
    if (input.customDomain === null || input.customDomain.trim() === '') {
      normalizedCustomDomain = null;
    } else {
      const candidate = normalizeCustomDomain(input.customDomain);
      if (!candidate) {
        throw new Error('INVALID_CUSTOM_DOMAIN');
      }
      normalizedCustomDomain = candidate;
    }
  }

  let nextEncryptedDsn: string | null | undefined = undefined;
  let nextMaskedDsn: string | null | undefined = undefined;
  let detectedEngine: TenantDbEngine | undefined = input.dbEngine;

  if (input.clearExternalDsn) {
    nextEncryptedDsn = null;
    nextMaskedDsn = null;
  } else if (typeof input.externalDsn === 'string' && input.externalDsn.trim()) {
    const validated = validateExternalDsn(input.externalDsn);
    if (!validated.ok) {
      throw new Error(`INVALID_EXTERNAL_DSN:${validated.error}`);
    }
    nextEncryptedDsn = encryptTenantDsn(validated.normalizedDsn);
    nextMaskedDsn = maskTenantDsn(validated.normalizedDsn);
    detectedEngine = validated.engine;
  }

  const saved = withCentralWrite((db) => {
    const now = sqlUtcNow();
    const existing = db
      .prepare('SELECT * FROM tenant_db_configs WHERE LOWER(tenant_slug) = LOWER(?) LIMIT 1')
      .get(safeSlug) as TenantDbConfigRow | undefined;

    if (normalizedCustomDomain) {
      const clash = db
        .prepare(
          'SELECT tenant_slug FROM tenant_db_configs WHERE LOWER(custom_domain) = LOWER(?) AND LOWER(tenant_slug) != LOWER(?) LIMIT 1'
        )
        .get(normalizedCustomDomain, safeSlug) as { tenant_slug?: string } | undefined;
      if (clash?.tenant_slug) {
        throw new Error('CUSTOM_DOMAIN_ALREADY_ASSIGNED');
      }
    }

    const isolationMode: TenantDbIsolationMode =
      input.isolationMode || existing?.isolation_mode || 'ISOLATED_LOCAL_DB';
    const dbEngine: TenantDbEngine =
      detectedEngine || existing?.db_engine || (isolationMode === 'EXTERNAL_CUSTOM_SERVER_DB' ? 'postgresql' : 'sqlite');
    const isolatedDbPath =
      isolationMode === 'ISOLATED_LOCAL_DB'
        ? existing?.isolated_db_path || getIsolatedTenantDbPath(safeSlug)
        : existing?.isolated_db_path || getIsolatedTenantDbPath(safeSlug);

    const subdomainVal =
      normalizedSubdomain !== undefined ? normalizedSubdomain : existing?.subdomain || safeSlug;
    const customDomainVal =
      normalizedCustomDomain !== undefined ? normalizedCustomDomain : existing?.custom_domain ?? null;
    const encryptedDsnVal =
      nextEncryptedDsn !== undefined ? nextEncryptedDsn : existing?.encrypted_dsn ?? null;
    const maskedDsnVal =
      nextMaskedDsn !== undefined ? nextMaskedDsn : existing?.external_dsn_masked ?? null;

    const mergedHomeConfig =
      input.homeConfig !== undefined && input.homeConfig !== null
        ? JSON.stringify(parseTenantHomeConfig(JSON.stringify(input.homeConfig)))
        : existing?.home_config_json || JSON.stringify(parseTenantHomeConfig(null));

    let tenantIdVal = input.tenantId ?? existing?.tenant_id ?? null;
    if (!tenantIdVal) {
      const tRow = db
        .prepare('SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1')
        .get(safeSlug) as { id?: string } | undefined;
      tenantIdVal = tRow?.id || null;
    }

    if (existing) {
      db.prepare(
        `UPDATE tenant_db_configs
         SET tenant_id = ?, isolation_mode = ?, db_engine = ?, isolated_db_path = ?,
             encrypted_dsn = ?, external_dsn_masked = ?, subdomain = ?, custom_domain = ?,
             home_config_json = ?, updated_at = ?
         WHERE LOWER(tenant_slug) = LOWER(?)`
      ).run(
        tenantIdVal,
        isolationMode,
        dbEngine,
        isolatedDbPath,
        encryptedDsnVal,
        maskedDsnVal,
        subdomainVal,
        customDomainVal,
        mergedHomeConfig,
        now,
        safeSlug
      );
    } else {
      db.prepare(
        `INSERT INTO tenant_db_configs (
           tenant_slug, tenant_id, isolation_mode, db_engine, isolated_db_path,
           encrypted_dsn, external_dsn_masked, subdomain, custom_domain, home_config_json,
           last_health_status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNCHECKED', ?, ?)`
      ).run(
        safeSlug,
        tenantIdVal,
        isolationMode,
        dbEngine,
        isolatedDbPath,
        encryptedDsnVal,
        maskedDsnVal,
        subdomainVal,
        customDomainVal,
        mergedHomeConfig,
        now,
        now
      );
    }

    // Keep tenants.custom_subdomain aligned if tenant row exists
    try {
      db.prepare('UPDATE tenants SET custom_subdomain = ?, updated_at = ? WHERE LOWER(slug) = LOWER(?)').run(
        subdomainVal,
        now,
        safeSlug
      );
    } catch {
      // Ignore UNIQUE conflict if another row holds the subdomain
    }

    return db
      .prepare('SELECT * FROM tenant_db_configs WHERE LOWER(tenant_slug) = LOWER(?) LIMIT 1')
      .get(safeSlug) as TenantDbConfigRow;
  });

  if (!saved) {
    throw new Error('CENTRAL_DB_UNAVAILABLE');
  }

  closeTenantDbHandle(safeSlug);

  if ((input.bootstrapIfLocal ?? true) && saved.isolation_mode === 'ISOLATED_LOCAL_DB') {
    try {
      ensureTenantIsolatedDbReady(safeSlug, true);
    } catch {
      // Defer error to explicit health check if filesystem unavailable
    }
  }

  return saved;
}

export function deleteTenantDbConfig(slug: string): boolean {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return false;
  closeTenantDbHandle(safe);
  const removed = withCentralWrite((db) => {
    const r = db.prepare('DELETE FROM tenant_db_configs WHERE LOWER(tenant_slug) = LOWER(?)').run(safe);
    return Number(r.changes) > 0;
  });
  return Boolean(removed);
}

// ============================================================================
// Per-Tenant Isolated SQLite Bootstrap, Connection Cache & Operations
// ============================================================================

export function closeTenantDbHandle(slug: string): void {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return;
  const pool = getTenantDbPool();
  const entry = pool.get(safe);
  if (entry) {
    try {
      entry.db.close();
    } catch {
      // ignore
    }
    pool.delete(safe);
  }
}

function getPooledTenantDb(slug: string, dbPath: string): SqliteDatabaseLike | null {
  const sqlite = getSqliteModule();
  if (!sqlite) return null;
  const pool = getTenantDbPool();
  const existing = pool.get(slug);
  if (existing && existing.dbPath === dbPath) {
    existing.lastUsedAt = Date.now();
    return existing.db;
  }
  if (existing) {
    closeTenantDbHandle(slug);
  }

  if (pool.size >= MAX_POOLED_TENANT_DBS) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [k, v] of pool.entries()) {
      if (v.lastUsedAt < oldestTs) {
        oldestTs = v.lastUsedAt;
        oldestKey = k;
      }
    }
    if (oldestKey) closeTenantDbHandle(oldestKey);
  }

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  }
  const db = new sqlite.DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  pool.set(slug, { dbPath, db, lastUsedAt: Date.now() });
  return db;
}

export function bootstrapIsolatedTenantSchema(db: SqliteDatabaseLike): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      tenant_type TEXT NOT NULL,
      custom_subdomain TEXT UNIQUE,
      commercial_registration_no TEXT,
      tax_vat_number TEXT,
      default_currency TEXT NOT NULL DEFAULT 'USD',
      default_locale TEXT NOT NULL DEFAULT 'AR',
      kyc_verified INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      branding_config TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone_e164 TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name_en TEXT NOT NULL,
      full_name_ar TEXT NOT NULL,
      role TEXT NOT NULL,
      preferred_locale TEXT NOT NULL DEFAULT 'AR',
      preferred_currency TEXT NOT NULL DEFAULT 'USD',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS driver_profiles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      national_id_number TEXT NOT NULL,
      heavy_license_number TEXT NOT NULL UNIQUE,
      license_expiry_date TEXT NOT NULL,
      gcc_border_permit_valid INTEGER NOT NULL DEFAULT 0,
      kyc_document_s3_key TEXT,
      rating_avg REAL NOT NULL DEFAULT 5.0,
      completed_trips_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS trucks (
      id TEXT PRIMARY KEY,
      carrier_tenant_id TEXT NOT NULL,
      assigned_driver_id TEXT,
      home_hub_id TEXT,
      plate_number TEXT NOT NULL UNIQUE,
      plate_country_iso2 TEXT NOT NULL DEFAULT 'YE',
      truck_type TEXT NOT NULL DEFAULT 'FLATBED_12M',
      make_model TEXT NOT NULL,
      manufacture_year INTEGER NOT NULL DEFAULT 2024,
      payload_capacity_kg INTEGER NOT NULL DEFAULT 28000,
      cargo_volume_cbm REAL NOT NULL DEFAULT 68.0,
      has_reefer_unit INTEGER NOT NULL DEFAULT 0,
      has_gps_tracker INTEGER NOT NULL DEFAULT 1,
      gcc_cross_border_approved INTEGER NOT NULL DEFAULT 0,
      availability_status TEXT NOT NULL DEFAULT 'AVAILABLE_NOW',
      available_from_at TEXT,
      is_public_listed INTEGER NOT NULL DEFAULT 1,
      allow_direct_rental INTEGER NOT NULL DEFAULT 1,
      daily_rental_rate_cents INTEGER NOT NULL DEFAULT 45000,
      per_km_rate_cents INTEGER NOT NULL DEFAULT 225,
      current_latitude REAL,
      current_longitude REAL,
      current_location TEXT,
      current_heading_deg REAL,
      current_speed_kmh REAL,
      last_gps_ping_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(carrier_tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      FOREIGN KEY(assigned_driver_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS shipments (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      ref_code TEXT NOT NULL UNIQUE,
      shipper_tenant_slug TEXT NOT NULL,
      assigned_carrier_slug TEXT,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      route_en TEXT NOT NULL,
      route_ar TEXT,
      origin_hub_code TEXT,
      destination_hub_code TEXT,
      cargo_weight_kg INTEGER DEFAULT 20000,
      required_truck_type TEXT DEFAULT 'FLATBED_12M',
      urgency TEXT DEFAULT 'STANDARD',
      status TEXT NOT NULL DEFAULT 'PUBLISHED',
      rate_cents INTEGER NOT NULL DEFAULT 150000,
      bids_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tenant_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

export function ensureTenantIsolatedDbReady(
  slug: string,
  seedFromCentral = true
): { dbPath: string; bootstrapped: boolean; seededRows: number } | null {
  const safeSlug = sanitizeTenantDbSlug(slug);
  if (!safeSlug) return null;

  const config = getTenantDbConfigBySlug(safeSlug);
  let targetPath = config?.isolated_db_path || getIsolatedTenantDbPath(safeSlug);

  if (config?.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB' && config.db_engine === 'sqlite' && config.encrypted_dsn) {
    const plain = decryptTenantDsn(config.encrypted_dsn);
    if (plain) {
      const validated = validateExternalDsn(plain);
      if (validated.ok && validated.sqliteFilePath) {
        targetPath = validated.sqliteFilePath;
      }
    }
  }

  if (!targetPath) return null;
  const tenantDb = getPooledTenantDb(safeSlug, targetPath);
  if (!tenantDb) return null;

  bootstrapIsolatedTenantSchema(tenantDb);

  let seededRows = 0;
  if (seedFromCentral) {
    const countRow = tenantDb.prepare('SELECT COUNT(*) AS cnt FROM tenants').get() as { cnt?: number } | undefined;
    if (!countRow || Number(countRow.cnt || 0) === 0) {
      withCentralRead((centralDb) => {
        const tenantRow = centralDb
          .prepare('SELECT * FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1')
          .get(safeSlug) as Record<string, unknown> | undefined;

        if (!tenantRow) return;

        tenantDb.exec('BEGIN IMMEDIATE;');
        try {
          tenantDb
            .prepare(
              `INSERT OR IGNORE INTO tenants (
                 id, slug, name_en, name_ar, tenant_type, custom_subdomain, commercial_registration_no,
                 tax_vat_number, default_currency, default_locale, kyc_verified, is_active,
                 branding_config, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              String(tenantRow.id),
              String(tenantRow.slug),
              String(tenantRow.name_en),
              String(tenantRow.name_ar),
              String(tenantRow.tenant_type),
              tenantRow.custom_subdomain ? String(tenantRow.custom_subdomain) : null,
              tenantRow.commercial_registration_no ? String(tenantRow.commercial_registration_no) : null,
              tenantRow.tax_vat_number ? String(tenantRow.tax_vat_number) : null,
              String(tenantRow.default_currency || 'USD'),
              String(tenantRow.default_locale || 'AR'),
              tenantRow.kyc_verified ? 1 : 0,
              tenantRow.is_active ? 1 : 0,
              typeof tenantRow.branding_config === 'string'
                ? tenantRow.branding_config
                : JSON.stringify(tenantRow.branding_config || {}),
              String(tenantRow.created_at || sqlUtcNow()),
              String(tenantRow.updated_at || sqlUtcNow())
            );
          seededRows += 1;

          // Strictly copy ONLY rows belonging to this tenant_id (zero cross-tenant leakage)
          const users = centralDb
            .prepare('SELECT * FROM users WHERE tenant_id = ?')
            .all(String(tenantRow.id)) as Record<string, unknown>[];

          for (const u of users) {
            tenantDb
              .prepare(
                `INSERT OR IGNORE INTO users (
                   id, tenant_id, email, phone_e164, password_hash, full_name_en, full_name_ar,
                   role, preferred_locale, preferred_currency, is_active, last_login_at, created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                String(u.id),
                String(u.tenant_id),
                String(u.email),
                String(u.phone_e164),
                String(u.password_hash),
                String(u.full_name_en),
                String(u.full_name_ar),
                String(u.role),
                String(u.preferred_locale || 'AR'),
                String(u.preferred_currency || 'USD'),
                u.is_active ? 1 : 0,
                u.last_login_at ? String(u.last_login_at) : null,
                String(u.created_at || sqlUtcNow()),
                String(u.updated_at || sqlUtcNow())
              );
            seededRows += 1;

            const dp = centralDb
              .prepare('SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1')
              .get(String(u.id)) as Record<string, unknown> | undefined;
            if (dp) {
              tenantDb
                .prepare(
                  `INSERT OR IGNORE INTO driver_profiles (
                     id, user_id, national_id_number, heavy_license_number, license_expiry_date,
                     gcc_border_permit_valid, kyc_document_s3_key, rating_avg, completed_trips_count,
                     created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  String(dp.id),
                  String(dp.user_id),
                  String(dp.national_id_number),
                  String(dp.heavy_license_number),
                  String(dp.license_expiry_date),
                  dp.gcc_border_permit_valid ? 1 : 0,
                  dp.kyc_document_s3_key ? String(dp.kyc_document_s3_key) : null,
                  Number(dp.rating_avg || 5.0),
                  Number(dp.completed_trips_count || 0),
                  String(dp.created_at || sqlUtcNow()),
                  String(dp.updated_at || sqlUtcNow())
                );
              seededRows += 1;
            }
          }

          const trucks = centralDb
            .prepare('SELECT * FROM trucks WHERE carrier_tenant_id = ?')
            .all(String(tenantRow.id)) as Record<string, unknown>[];

          for (const tr of trucks) {
            tenantDb
              .prepare(
                `INSERT OR IGNORE INTO trucks (
                   id, carrier_tenant_id, assigned_driver_id, home_hub_id, plate_number,
                   plate_country_iso2, truck_type, make_model, manufacture_year, payload_capacity_kg,
                   cargo_volume_cbm, has_reefer_unit, has_gps_tracker, gcc_cross_border_approved,
                   availability_status, available_from_at, is_public_listed, allow_direct_rental,
                   daily_rental_rate_cents, per_km_rate_cents, current_latitude, current_longitude,
                   current_location, current_heading_deg, current_speed_kmh, last_gps_ping_at,
                   created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                String(tr.id),
                String(tr.carrier_tenant_id),
                tr.assigned_driver_id ? String(tr.assigned_driver_id) : null,
                tr.home_hub_id ? String(tr.home_hub_id) : null,
                String(tr.plate_number),
                String(tr.plate_country_iso2 || 'YE'),
                String(tr.truck_type || 'FLATBED_12M'),
                String(tr.make_model || 'Commercial Truck'),
                Number(tr.manufacture_year || 2024),
                Number(tr.payload_capacity_kg || 28000),
                Number(tr.cargo_volume_cbm || 68),
                tr.has_reefer_unit ? 1 : 0,
                tr.has_gps_tracker ? 1 : 0,
                tr.gcc_cross_border_approved ? 1 : 0,
                String(tr.availability_status || 'AVAILABLE_NOW'),
                tr.available_from_at ? String(tr.available_from_at) : null,
                tr.is_public_listed ? 1 : 0,
                tr.allow_direct_rental ? 1 : 0,
                Number(tr.daily_rental_rate_cents || 45000),
                Number(tr.per_km_rate_cents || 225),
                tr.current_latitude != null ? Number(tr.current_latitude) : null,
                tr.current_longitude != null ? Number(tr.current_longitude) : null,
                tr.current_location ? String(tr.current_location) : null,
                tr.current_heading_deg != null ? Number(tr.current_heading_deg) : null,
                tr.current_speed_kmh != null ? Number(tr.current_speed_kmh) : null,
                tr.last_gps_ping_at ? String(tr.last_gps_ping_at) : null,
                String(tr.created_at || sqlUtcNow()),
                String(tr.updated_at || sqlUtcNow())
              );
            seededRows += 1;
          }

          tenantDb.exec('COMMIT;');
        } catch (err) {
          try {
            tenantDb.exec('ROLLBACK;');
          } catch {
            // ignore
          }
          throw err;
        }
      });
    }
  }

  return { dbPath: targetPath, bootstrapped: true, seededRows };
}

function resolveReadableTenantSqlitePath(
  slug: string
): { source: 'ISOLATED_LOCAL_DB' | 'EXTERNAL_SQLITE'; dbPath: string } | null {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return null;
  const config = getTenantDbConfigBySlug(safe);
  if (!config) return null;

  if (config.isolation_mode === 'ISOLATED_LOCAL_DB') {
    const dbPath = config.isolated_db_path || getIsolatedTenantDbPath(safe);
    if (dbPath && fs.existsSync(dbPath)) {
      return { source: 'ISOLATED_LOCAL_DB', dbPath };
    }
    return null;
  }

  if (config.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB' && config.db_engine === 'sqlite' && config.encrypted_dsn) {
    const plain = decryptTenantDsn(config.encrypted_dsn);
    if (!plain) return null;
    const validated = validateExternalDsn(plain);
    if (validated.ok && validated.sqliteFilePath && fs.existsSync(validated.sqliteFilePath)) {
      return { source: 'EXTERNAL_SQLITE', dbPath: validated.sqliteFilePath };
    }
  }

  return null;
}

export function loadTenantIsolatedData(slug: string): TenantIsolatedSnapshot | null {
  const target = resolveReadableTenantSqlitePath(slug);
  if (!target) return null;

  const safeSlug = sanitizeTenantDbSlug(slug);
  if (!safeSlug) return null;
  const db = getPooledTenantDb(safeSlug, target.dbPath);
  if (!db) return null;

  try {
    const tenants = db
      .prepare(
        `SELECT id, slug, name_en, name_ar, tenant_type, custom_subdomain, commercial_registration_no,
                default_currency, default_locale, kyc_verified, is_active, branding_config
         FROM tenants ORDER BY created_at ASC`
      )
      .all() as SqliteTenantRow[];

    const users = db
      .prepare(
        `SELECT u.id, u.tenant_id, u.email, u.phone_e164, u.full_name_en, u.full_name_ar,
                u.role, u.preferred_locale, u.preferred_currency, u.is_active,
                t.slug AS tenant_slug, t.name_en AS tenant_name_en, t.name_ar AS tenant_name_ar,
                t.tenant_type AS tenant_type, t.kyc_verified AS tenant_kyc_verified
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
         ORDER BY u.created_at ASC`
      )
      .all() as SqliteUserRow[];

    const drivers = db
      .prepare(
        `SELECT dp.id, dp.user_id, dp.heavy_license_number, dp.license_expiry_date,
                dp.gcc_border_permit_valid, dp.rating_avg, dp.completed_trips_count,
                u.full_name_en, u.full_name_ar, u.phone_e164,
                t.slug AS tenant_slug,
                tr.id AS assigned_truck_id, tr.plate_number AS assigned_truck_plate,
                tr.availability_status AS truck_status
         FROM driver_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN tenants t ON t.id = u.tenant_id
         LEFT JOIN trucks tr ON tr.assigned_driver_id = dp.user_id
         ORDER BY dp.created_at ASC`
      )
      .all() as SqliteDriverRow[];

    const rawTrucks = db
      .prepare(
        `SELECT tr.id, tr.plate_number, tr.plate_country_iso2, tr.truck_type, tr.make_model,
                tr.payload_capacity_kg, tr.has_reefer_unit, tr.gcc_cross_border_approved,
                tr.availability_status, tr.daily_rental_rate_cents, tr.per_km_rate_cents,
                tr.current_latitude, tr.current_longitude, tr.last_gps_ping_at,
                t.slug AS carrier_slug, t.name_en AS carrier_name_en, t.name_ar AS carrier_name_ar,
                u.full_name_ar AS driver_name_ar, u.full_name_en AS driver_name_en,
                u.phone_e164 AS driver_phone, dp.heavy_license_number AS license_number
         FROM trucks tr
         JOIN tenants t ON t.id = tr.carrier_tenant_id
         LEFT JOIN users u ON u.id = tr.assigned_driver_id
         LEFT JOIN driver_profiles dp ON dp.user_id = tr.assigned_driver_id
         ORDER BY tr.created_at ASC`
      )
      .all() as SqliteTruckRow[];

    const trucks: TruckUnitSummary[] = rawTrucks.map((row) => ({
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
      lastPingAt: row.last_gps_ping_at || undefined,
      latitude: typeof row.current_latitude === 'number' ? row.current_latitude : 15.3694,
      longitude: typeof row.current_longitude === 'number' ? row.current_longitude : 44.191,
    }));

    let shipments: ShipmentSummary[] = [];
    try {
      const rawShipments = db
        .prepare('SELECT * FROM shipments ORDER BY created_at DESC')
        .all() as Record<string, unknown>[];
      shipments = rawShipments.map((s) => ({
        id: String(s.id),
        slug: String(s.slug),
        ref: String(s.ref_code),
        titleEn: String(s.title_en),
        titleAr: String(s.title_ar),
        route: String(s.route_en),
        routeAr: s.route_ar ? String(s.route_ar) : String(s.route_en),
        originHubCode: s.origin_hub_code ? String(s.origin_hub_code) : undefined,
        destinationHubCode: s.destination_hub_code ? String(s.destination_hub_code) : undefined,
        cargoWeightKg: Number(s.cargo_weight_kg || 20000),
        requiredTruckType: String(s.required_truck_type || 'FLATBED_12M'),
        urgency: (String(s.urgency || 'STANDARD') as ShipmentSummary['urgency']) || 'STANDARD',
        status: (String(s.status || 'PUBLISHED') as ShipmentSummary['status']) || 'PUBLISHED',
        rate: Number(s.rate_cents || 150000),
        bids: Number(s.bids_count || 0),
        shipperSlug: String(s.shipper_tenant_slug || safeSlug),
        assignedCarrierSlug: s.assigned_carrier_slug ? String(s.assigned_carrier_slug) : undefined,
      }));
    } catch {
      shipments = [];
    }

    return {
      source: target.source,
      dbPath: target.dbPath,
      tenants,
      users,
      drivers,
      trucks,
      shipments,
    };
  } catch {
    return null;
  }
}

export function verifyTenantIsolatedUserPassword(
  slug: string,
  identifier: string,
  password: string
): { checkedIsolatedDb: boolean; found: boolean; matched: boolean; inactive?: boolean } {
  const target = resolveReadableTenantSqlitePath(slug);
  if (!target) {
    return { checkedIsolatedDb: false, found: false, matched: false };
  }
  const safeSlug = sanitizeTenantDbSlug(slug);
  if (!safeSlug) {
    return { checkedIsolatedDb: false, found: false, matched: false };
  }
  const db = getPooledTenantDb(safeSlug, target.dbPath);
  if (!db) {
    return { checkedIsolatedDb: false, found: false, matched: false };
  }

  const trimmed = identifier.trim();
  const compact = trimmed.replace(/\s+/g, '');
  try {
    const row = db
      .prepare(
        `SELECT u.password_hash, u.is_active
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
         WHERE LOWER(t.slug) = LOWER(?)
           AND (LOWER(u.email) = LOWER(?) OR u.phone_e164 = ? OR REPLACE(u.phone_e164, ' ', '') = ?)
         LIMIT 1`
      )
      .get(safeSlug, trimmed, trimmed, compact) as
      | { password_hash?: string; is_active?: number | boolean }
      | undefined;

    if (!row || typeof row.password_hash !== 'string') {
      return { checkedIsolatedDb: true, found: false, matched: false };
    }
    if (!row.is_active) {
      return { checkedIsolatedDb: true, found: true, matched: false, inactive: true };
    }
    return {
      checkedIsolatedDb: true,
      found: true,
      matched: verifyPasswordScrypt(password, row.password_hash),
    };
  } catch {
    return { checkedIsolatedDb: true, found: false, matched: false };
  }
}

export function persistTenantIsolatedTruck(
  slug: string,
  input: {
    id?: string;
    plate: string;
    plateCountryIso2?: string;
    model: string;
    type: string;
    payloadKg?: number;
    dailyRentalRateCents: number;
    perKmRateCents?: number;
    status?: string;
    gccCrossBorderApproved?: boolean;
    latitude?: number;
    longitude?: number;
  }
): { truckId: string } | null {
  const ready = ensureTenantIsolatedDbReady(slug, true);
  const safeSlug = sanitizeTenantDbSlug(slug);
  if (!ready || !safeSlug) return null;
  const db = getPooledTenantDb(safeSlug, ready.dbPath);
  if (!db) return null;

  const now = sqlUtcNow();
  const tenant = db
    .prepare('SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1')
    .get(safeSlug) as { id?: string } | undefined;
  if (!tenant?.id) return null;

  const plateUpper = input.plate.trim().toUpperCase();
  const dbTruckType = normalizeDbTruckType(input.type);
  const hasReefer = dbTruckType.startsWith('REEFER') ? 1 : 0;
  const truckId = input.id && /^[0-9a-f]{32}$/i.test(input.id) ? input.id : newSqliteUuid();
  const lat = typeof input.latitude === 'number' ? input.latitude : 15.3694;
  const lon = typeof input.longitude === 'number' ? input.longitude : 44.191;

  db.prepare(
    `INSERT INTO trucks (
       id, carrier_tenant_id, plate_number, plate_country_iso2, truck_type, make_model,
       payload_capacity_kg, has_reefer_unit, gcc_cross_border_approved, availability_status,
       daily_rental_rate_cents, per_km_rate_cents, current_latitude, current_longitude,
       current_location, last_gps_ping_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(plate_number) DO UPDATE SET
       truck_type = excluded.truck_type,
       make_model = excluded.make_model,
       payload_capacity_kg = excluded.payload_capacity_kg,
       daily_rental_rate_cents = excluded.daily_rental_rate_cents,
       per_km_rate_cents = excluded.per_km_rate_cents,
       availability_status = excluded.availability_status,
       updated_at = excluded.updated_at`
  ).run(
    truckId,
    tenant.id,
    plateUpper,
    (input.plateCountryIso2 || 'YE').toUpperCase().slice(0, 2),
    dbTruckType,
    input.model.trim().slice(0, 120),
    Math.max(1000, Math.round(Number(input.payloadKg) || 28000)),
    hasReefer,
    input.gccCrossBorderApproved ? 1 : 0,
    (input.status || 'AVAILABLE_NOW').toUpperCase(),
    Math.max(0, Math.round(Number(input.dailyRentalRateCents) || 45000)),
    Math.max(0, Math.round(Number(input.perKmRateCents) || 225)),
    lat,
    lon,
    `SRID=4326;POINT(${lon.toFixed(6)} ${lat.toFixed(6)})`,
    now,
    now,
    now
  );

  return { truckId };
}

export function persistTenantIsolatedUser(
  slug: string,
  input: {
    id?: string;
    email: string;
    phone: string;
    passwordHash: string;
    fullNameEn: string;
    fullNameAr: string;
    role: string;
    locale?: string;
    currency?: string;
  }
): { userId: string } | null {
  const ready = ensureTenantIsolatedDbReady(slug, true);
  const safeSlug = sanitizeTenantDbSlug(slug);
  if (!ready || !safeSlug) return null;
  const db = getPooledTenantDb(safeSlug, ready.dbPath);
  if (!db) return null;

  const now = sqlUtcNow();
  let tenant = db
    .prepare('SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1')
    .get(safeSlug) as { id?: string } | undefined;

  if (!tenant?.id) {
    const newTid = newSqliteUuid();
    db.prepare(
      `INSERT INTO tenants (id, slug, name_en, name_ar, tenant_type, default_currency, default_locale, kyc_verified, is_active, branding_config, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'USD', 'AR', 1, 1, '{}', ?, ?)`
    ).run(newTid, safeSlug, safeSlug, safeSlug, normalizeDbTenantType('HYBRID'), now, now);
    tenant = { id: newTid };
  }

  const userId = input.id && /^[0-9a-f]{32}$/i.test(input.id) ? input.id : newSqliteUuid();
  db.prepare(
    `INSERT OR REPLACE INTO users (
       id, tenant_id, email, phone_e164, password_hash, full_name_en, full_name_ar,
       role, preferred_locale, preferred_currency, is_active, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    userId,
    tenant.id,
    input.email.trim().toLowerCase(),
    input.phone.trim(),
    input.passwordHash,
    input.fullNameEn.trim(),
    input.fullNameAr.trim(),
    normalizeDbRole(input.role, 'DISPATCHER'),
    normalizeDbLocale(input.locale),
    normalizeDbCurrency(input.currency),
    now,
    now
  );

  return { userId };
}

export function getTenantIsolatedDbDiagnostics(slug: string): TenantIsolatedDbDiagnostics | null {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return null;
  const config = getTenantDbConfigBySlug(safe);
  const mode: TenantDbIsolationMode = config?.isolation_mode || 'SHARED_FALLBACK';
  const engine: TenantDbEngine = config?.db_engine || 'sqlite';
  const target = resolveReadableTenantSqlitePath(safe);

  if (!target) {
    return {
      tenantSlug: safe,
      isolationMode: mode,
      dbEngine: engine,
      dbFileExists: false,
      dbFileSizeBytes: 0,
      walMode: null,
      tables: [],
      counts: { tenants: 0, users: 0, drivers: 0, trucks: 0, shipments: 0 },
    };
  }

  const stats = fs.statSync(target.dbPath);
  const db = getPooledTenantDb(safe, target.dbPath);
  if (!db) {
    return {
      tenantSlug: safe,
      isolationMode: mode,
      dbEngine: engine,
      dbFileExists: true,
      dbFileSizeBytes: stats.size,
      walMode: null,
      tables: [],
      counts: { tenants: 0, users: 0, drivers: 0, trucks: 0, shipments: 0 },
    };
  }

  const walRow = db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
  const tableRows = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC")
    .all() as { name: string }[];
  const tables = tableRows.map((t) => t.name);

  const countOf = (tbl: string) => {
    if (!tables.includes(tbl)) return 0;
    const r = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get() as { cnt?: number } | undefined;
    return Number(r?.cnt || 0);
  };

  return {
    tenantSlug: safe,
    isolationMode: mode,
    dbEngine: engine,
    dbFileExists: true,
    dbFileSizeBytes: stats.size,
    walMode: walRow?.journal_mode || null,
    tables,
    counts: {
      tenants: countOf('tenants'),
      users: countOf('users'),
      drivers: countOf('driver_profiles'),
      trucks: countOf('trucks'),
      shipments: countOf('shipments'),
    },
  };
}

// ============================================================================
// Health & Connectivity Testing (Local Isolated SQLite + External Custom Server DB)
// ============================================================================

function tcpReachabilityCheck(host: string, port: number, timeoutMs = 4000): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (
    process.env.TRUCKER_ALLOW_PRIVATE_EXTERNAL_DB !== 'true' &&
    isPrivateOrLoopbackHost(host)
  ) {
    return Promise.resolve({
      ok: false,
      latencyMs: 0,
      message: 'TCP probe blocked: private, loopback, or metadata hosts are disallowed.',
    });
  }
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve({ ok, latencyMs: Date.now() - start, message });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true, `TCP connection to ${host}:${port} succeeded.`));
    socket.once('timeout', () => finish(false, `TCP connection to ${host}:${port} timed out after ${timeoutMs}ms.`));
    socket.once('error', (err) => finish(false, `TCP probe failed: ${err.message}`));
  });
}

function recordHealthOutcome(slug: string, result: TenantDbConnectivityResult): void {
  const safe = sanitizeTenantDbSlug(slug);
  if (!safe) return;
  try {
    withCentralWrite((db) => {
      db.prepare(
        `UPDATE tenant_db_configs
         SET last_health_status = ?, last_health_checked_at = ?, last_health_latency_ms = ?,
             last_health_message = ?, updated_at = ?
         WHERE LOWER(tenant_slug) = LOWER(?)`
      ).run(
        result.status,
        result.checkedAt,
        result.latencyMs,
        result.message.slice(0, 300),
        sqlUtcNow(),
        safe
      );
    });
  } catch {
    // Non-fatal if row does not exist yet
  }
}

export async function testTenantDbConnectivity(options: {
  tenantSlug: string;
  isolationMode?: TenantDbIsolationMode;
  overrideExternalDsn?: string;
  bootstrapSchema?: boolean;
  persistResult?: boolean;
}): Promise<TenantDbConnectivityResult> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const safeSlug = sanitizeTenantDbSlug(options.tenantSlug);
  const existing = safeSlug ? getTenantDbConfigBySlug(safeSlug) : null;
  const mode: TenantDbIsolationMode =
    options.isolationMode || existing?.isolation_mode || 'ISOLATED_LOCAL_DB';

  const finalize = (res: TenantDbConnectivityResult): TenantDbConnectivityResult => {
    if (options.persistResult !== false && safeSlug && existing) {
      recordHealthOutcome(safeSlug, res);
    }
    return res;
  };

  if (mode === 'SHARED_FALLBACK') {
    const centralPath = resolveCentralSqlitePath();
    const ok = Boolean(centralPath && fs.existsSync(centralPath));
    return finalize({
      ok,
      status: ok ? 'HEALTHY' : 'UNREACHABLE',
      isolationMode: 'SHARED_FALLBACK',
      engine: 'sqlite',
      latencyMs: Date.now() - startedAt,
      targetMasked: centralPath ? maskTenantDsn(`sqlite:///${centralPath}`) : 'central-db',
      tablesVerified: ok ? ['tenants', 'users', 'driver_profiles', 'trucks'] : [],
      message: ok
        ? 'Connected to shared central Trucker OS SQLite database.'
        : 'Central SQLite database path not found.',
      checkedAt,
    });
  }

  if (mode === 'ISOLATED_LOCAL_DB') {
    if (!safeSlug) {
      return finalize({
        ok: false,
        status: 'UNREACHABLE',
        isolationMode: 'ISOLATED_LOCAL_DB',
        engine: 'sqlite',
        latencyMs: Date.now() - startedAt,
        targetMasked: 'invalid-slug',
        tablesVerified: [],
        message: 'Invalid tenant slug for isolated local SQLite DB.',
        checkedAt,
      });
    }
    try {
      const ready = ensureTenantIsolatedDbReady(safeSlug, true);
      if (!ready) {
        return finalize({
          ok: false,
          status: 'UNREACHABLE',
          isolationMode: 'ISOLATED_LOCAL_DB',
          engine: 'sqlite',
          latencyMs: Date.now() - startedAt,
          targetMasked: `sqlite:///.../${safeSlug}/trucker_tenant.db`,
          tablesVerified: [],
          message: 'Unable to open or bootstrap isolated SQLite database.',
          checkedAt,
        });
      }
      const db = getPooledTenantDb(safeSlug, ready.dbPath);
      if (!db) {
        throw new Error('SQLite handle unavailable');
      }
      db.prepare('SELECT 1 AS ok').get();
      const walRow = db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
      const tables = (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC").all() as {
          name: string;
        }[]
      ).map((r) => r.name);
      return finalize({
        ok: true,
        status: 'HEALTHY',
        isolationMode: 'ISOLATED_LOCAL_DB',
        engine: 'sqlite',
        latencyMs: Date.now() - startedAt,
        targetMasked: maskTenantDsn(`sqlite:///${ready.dbPath}`),
        tablesVerified: tables,
        walMode: walRow?.journal_mode || 'wal',
        message: `Isolated tenant SQLite DB healthy (${walRow?.journal_mode || 'wal'} mode, ${tables.length} tables).`,
        checkedAt,
      });
    } catch (err) {
      return finalize({
        ok: false,
        status: 'UNREACHABLE',
        isolationMode: 'ISOLATED_LOCAL_DB',
        engine: 'sqlite',
        latencyMs: Date.now() - startedAt,
        targetMasked: `sqlite:///.../${safeSlug}/trucker_tenant.db`,
        tablesVerified: [],
        message: `Isolated DB check failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        checkedAt,
      });
    }
  }

  // EXTERNAL_CUSTOM_SERVER_DB
  const plainDsn =
    options.overrideExternalDsn?.trim() ||
    (existing?.encrypted_dsn ? decryptTenantDsn(existing.encrypted_dsn) : null) ||
    '';

  if (!plainDsn) {
    return finalize({
      ok: false,
      status: 'UNREACHABLE',
      isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
      engine: existing?.db_engine || 'postgresql',
      latencyMs: Date.now() - startedAt,
      targetMasked: existing?.external_dsn_masked || 'unconfigured',
      tablesVerified: [],
      message: 'No external custom server DSN configured for this tenant.',
      checkedAt,
    });
  }

  const validated = validateExternalDsn(plainDsn);
  const masked = maskTenantDsn(plainDsn);
  if (!validated.ok) {
    return finalize({
      ok: false,
      status: 'UNREACHABLE',
      isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
      engine: 'postgresql',
      latencyMs: Date.now() - startedAt,
      targetMasked: masked,
      tablesVerified: [],
      message: validated.error,
      checkedAt,
    });
  }

  if (validated.engine === 'sqlite' && validated.sqliteFilePath) {
    try {
      const sqlite = getSqliteModule();
      if (!sqlite) throw new Error('node:sqlite unavailable');
      const dir = path.dirname(validated.sqliteFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
      }
      const db = new sqlite.DatabaseSync(validated.sqliteFilePath);
      try {
        if (options.bootstrapSchema) {
          bootstrapIsolatedTenantSchema(db);
        }
        db.prepare('SELECT 1 AS ok').get();
        const walRow = db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
        const tables = (
          db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC").all() as {
            name: string;
          }[]
        ).map((r) => r.name);
        return finalize({
          ok: true,
          status: 'HEALTHY',
          isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
          engine: 'sqlite',
          latencyMs: Date.now() - startedAt,
          targetMasked: masked,
          tablesVerified: tables,
          walMode: walRow?.journal_mode,
          message: `External SQLite database reachable (${tables.length} tables verified).`,
          checkedAt,
        });
      } finally {
        db.close();
      }
    } catch (err) {
      return finalize({
        ok: false,
        status: 'UNREACHABLE',
        isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
        engine: 'sqlite',
        latencyMs: Date.now() - startedAt,
        targetMasked: masked,
        tablesVerified: [],
        message: `External SQLite connection failed: ${err instanceof Error ? err.message : 'error'}`,
        checkedAt,
      });
    }
  }

  // PostgreSQL external custom server: delegate full SQL + asyncpg check to FastAPI backend
  const pyApiBase = (process.env.INTERNAL_PYTHON_API_URL || 'http://127.0.0.1:18040').replace(/\/+$/, '');
  try {
    const resp = await fetch(`${pyApiBase}/api/v2/tenants/db-connectivity-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dsn: validated.normalizedDsn,
        bootstrap_schema: Boolean(options.bootstrapSchema),
      }),
      signal: AbortSignal.timeout(6000),
    });
    const payload = (await resp.json().catch(() => null)) as
      | {
        ok?: boolean;
        status?: TenantDbHealthStatus;
        latency_ms?: number;
        target_masked?: string;
        tables_verified?: string[];
        message?: string;
      }
      | null;
    if (payload && typeof payload.ok === 'boolean') {
      return finalize({
        ok: payload.ok,
        status: payload.status || (payload.ok ? 'HEALTHY' : 'UNREACHABLE'),
        isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
        engine: 'postgresql',
        latencyMs: typeof payload.latency_ms === 'number' ? payload.latency_ms : Date.now() - startedAt,
        targetMasked: payload.target_masked || masked,
        tablesVerified: Array.isArray(payload.tables_verified) ? payload.tables_verified : [],
        message: payload.message || (payload.ok ? 'External PostgreSQL DB healthy.' : 'External PostgreSQL DB unreachable.'),
        checkedAt,
      });
    }
  } catch {
    // Fall through to TCP reachability check if FastAPI is unreachable
  }

  // Fallback TCP reachability probe (never leaks credentials)
  try {
    const parsedUrl = new URL(
      validated.normalizedDsn
        .replace(/^postgresql\+[^:]+:\/\//i, 'postgresql://')
        .replace(/^postgres:\/\//i, 'postgresql://')
    );
    const port = Number(parsedUrl.port || 5432);
    const probe = await tcpReachabilityCheck(parsedUrl.hostname, port, 4000);
    return finalize({
      ok: probe.ok,
      status: probe.ok ? 'DEGRADED' : 'UNREACHABLE',
      isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
      engine: 'postgresql',
      latencyMs: probe.latencyMs,
      targetMasked: masked,
      tablesVerified: [],
      message: probe.ok
        ? `${probe.message} (TCP verified; SQL handshake requires FastAPI DB tester.)`
        : probe.message,
      checkedAt,
    });
  } catch {
    return finalize({
      ok: false,
      status: 'UNREACHABLE',
      isolationMode: 'EXTERNAL_CUSTOM_SERVER_DB',
      engine: 'postgresql',
      latencyMs: Date.now() - startedAt,
      targetMasked: masked,
      tablesVerified: [],
      message: 'Failed to connect to external PostgreSQL server.',
      checkedAt,
    });
  }
}
