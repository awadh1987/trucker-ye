import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CURRENCY_CODES,
  type ActivePortalRole,
  type CurrencyCode,
  type LocaleCode,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationChannelDelivery,
  type NotificationPriority,
  type NotificationSourceMetadata,
  type OmnichannelDispatchLog,
  type PlatformNotificationRecord,
  type TenantBrandingConfig,
  type TenantKybDossier,
  type TenantKybStatus,
  type TenantType,
} from '@trucker-os/shared-contracts';
import { hashPasswordScrypt, verifyPasswordScrypt } from './authSecurity';

export interface SqliteTenantRow {
  id: string;
  slug: string;
  name_en: string;
  name_ar: string;
  tenant_type: string;
  custom_subdomain?: string | null;
  commercial_registration_no: string | null;
  default_currency: string;
  default_locale: string;
  kyc_verified: number | boolean;
  kyb_status?: TenantKybStatus;
  kyb_dossier?: TenantKybDossier | null;
  is_active: number | boolean;
  branding_config: string | null;
}

export interface SqliteUserRow {
  id: string;
  tenant_id: string;
  email: string;
  phone_e164: string;
  full_name_en: string;
  full_name_ar: string;
  role: string;
  preferred_locale: string;
  preferred_currency: string;
  is_active: number | boolean;
  tenant_slug: string;
  tenant_name_en: string;
  tenant_name_ar: string;
  tenant_type: string;
  tenant_kyc_verified: number | boolean;
  broker_profile?: Record<string, unknown> | null;
}

export interface SqliteDriverRow {
  id: string;
  user_id: string;
  heavy_license_number: string;
  license_expiry_date: string;
  gcc_border_permit_valid: number | boolean;
  rating_avg: number;
  completed_trips_count: number;
  full_name_en: string;
  full_name_ar: string;
  phone_e164: string;
  tenant_slug: string;
  assigned_truck_id: string | null;
  assigned_truck_plate: string | null;
  truck_status: string | null;
}

export interface SqliteTruckRow {
  id: string;
  plate_number: string;
  plate_country_iso2: string;
  truck_type: string;
  make_model: string;
  payload_capacity_kg: number;
  has_reefer_unit: number | boolean;
  gcc_cross_border_approved: number | boolean;
  availability_status: string;
  daily_rental_rate_cents: number;
  per_km_rate_cents: number;
  pricing_profile?: Record<string, unknown> | null;
  current_latitude: number | null;
  current_longitude: number | null;
  last_gps_ping_at: string | null;
  carrier_slug: string;
  carrier_name_en: string;
  carrier_name_ar: string;
  carrier_kyb_status?: TenantKybStatus;
  carrier_kyc_verified?: boolean;
  driver_name_ar: string | null;
  driver_name_en: string | null;
  driver_phone: string | null;
  license_number: string | null;
}

export interface SqlitePartnerInquiryRow {
  id: string;
  reference_code: string;
  company_name: string;
  contact_name: string;
  email: string;
  phone: string;
  partner_type: string;
  monthly_loads_volume: string;
  notes: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SqliteSnapshot {
  loadedAt: number;
  tenants: SqliteTenantRow[];
  users: SqliteUserRow[];
  drivers: SqliteDriverRow[];
  trucks: SqliteTruckRow[];
  partnerInquiries: SqlitePartnerInquiryRow[];
}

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

const CACHE_TTL_MS = 10_000;
const globalCache = globalThis as unknown as {
  __truckerSqliteSnapshotCache?: SqliteSnapshot | null;
};

export const TRUCKER_BRAND_COLORS = {
  surface_color: '#0F172A',
  primary_color: '#F59E0B',
  accent_color: '#10B981',
} as const;

function resolveSqliteDbPath(): string | null {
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
      // Ignore unreadable candidate paths
    }
  }
  return null;
}

function getSqliteModule(): SqliteModuleLike | null {
  try {
    const proc = process as unknown as { getBuiltinModule?: (id: string) => unknown };
    const mod = proc.getBuiltinModule?.('node:sqlite') as SqliteModuleLike | undefined;
    if (mod && typeof mod.DatabaseSync === 'function') {
      return mod;
    }
  } catch {
    // Fallback gracefully if node:sqlite is unavailable
  }
  return null;
}

export function loadSqliteSnapshot(forceRefresh = false): SqliteSnapshot | null {
  const cached = globalCache.__truckerSqliteSnapshotCache;
  if (!forceRefresh && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return cached;
  }

  const dbPath = resolveSqliteDbPath();
  const sqlite = getSqliteModule();
  if (!dbPath || !sqlite) {
    return null;
  }

  let db: InstanceType<SqliteModuleLike['DatabaseSync']> | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });

    const tenants = db
      .prepare(
        `SELECT id, slug, name_en, name_ar, tenant_type, custom_subdomain, commercial_registration_no,
                default_currency, default_locale, kyc_verified, is_active, branding_config
         FROM tenants
         ORDER BY created_at ASC`
      )
      .all() as SqliteTenantRow[];

    // Explicitly excludes password_hash and sensitive credential fields.
    // Includes inactive/suspended users so Super Admin governance reflects persisted status across restarts.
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

    // Explicitly excludes national_id_number and kyc_document_s3_key.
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

    const trucks = db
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

    let partnerInquiries: SqlitePartnerInquiryRow[] = [];
    try {
      partnerInquiries = db
        .prepare(
          `SELECT id, reference_code, company_name, contact_name, email, phone,
                  partner_type, monthly_loads_volume, notes, status, created_at, updated_at
           FROM partner_inquiries
           ORDER BY created_at DESC`
        )
        .all() as SqlitePartnerInquiryRow[];
    } catch {
      partnerInquiries = [];
    }

    const snapshot: SqliteSnapshot = {
      loadedAt: Date.now(),
      tenants,
      users,
      drivers,
      trucks,
      partnerInquiries,
    };
    globalCache.__truckerSqliteSnapshotCache = snapshot;
    return snapshot;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors
    }
  }
}

export function mapDbTenantTypeToPortal(dbType: string, brandingRaw?: string | null): TenantType {
  const upper = (dbType || '').toUpperCase();
  const parsed = parseBrandingConfig(brandingRaw, 'TR');
  if (upper === 'PLATFORM_OPERATOR' || upper === 'PLATFORM') return 'PLATFORM';
  if (upper === 'NGO_HUMANITARIAN' || upper === 'NGO' || upper === 'UN_NGO') {
    return 'NGO_HUMANITARIAN';
  }
  if (upper === 'CUSTOMS_BROKER' || upper === 'CUSTOMS') {
    return 'CUSTOMS_BROKER';
  }
  if (upper === 'SHIPPER_ENTERPRISE' || upper === 'TRADER_WHOLESALER' || upper === 'SHIPPER') {
    return 'SHIPPER';
  }
  if (upper === 'WAREHOUSE_OPERATOR' || upper === 'WAREHOUSE_3PL') return 'WAREHOUSE_3PL';
  if (upper === 'FREIGHT_BROKER' || upper === 'HYBRID') {
    return parsed.dualRoleEnabled ? 'HYBRID' : 'BROKER';
  }
  if (upper === 'CARRIER_FLEET' || upper === 'OWNER_OPERATOR' || upper === 'CARRIER') {
    return 'CARRIER';
  }
  return 'SHIPPER';
}

export function mapDbRoleToPortalRoles(
  dbRole: string,
  portalTenantType: TenantType
): { activeRole: ActivePortalRole; availableRoles: ActivePortalRole[] } {
  const role = (dbRole || '').toUpperCase();
  if (role === 'SUPER_ADMIN' || role === 'PLATFORM_OPS') {
    return {
      activeRole: 'ADMIN',
      availableRoles:
        role === 'SUPER_ADMIN'
          ? ['ADMIN', 'SHIPPER', 'CARRIER', 'NGO', 'CUSTOMS_BROKER']
          : ['ADMIN'],
    };
  }
  if (role === 'CUSTOMS_BROKER' || portalTenantType === 'CUSTOMS_BROKER') {
    return { activeRole: 'CUSTOMS_BROKER', availableRoles: ['CUSTOMS_BROKER'] };
  }
  if (
    role === 'NGO_ADMIN' ||
    role === 'NGO_LOGISTICS_OFFICER' ||
    portalTenantType === 'NGO_HUMANITARIAN'
  ) {
    return { activeRole: 'NGO', availableRoles: ['NGO', 'SHIPPER'] };
  }
  if (role === 'DRIVER') {
    return { activeRole: 'DRIVER', availableRoles: ['DRIVER', 'CARRIER'] };
  }
  if (role === 'CARRIER_ADMIN' || role === 'DISPATCHER') {
    return {
      activeRole: 'CARRIER',
      availableRoles:
        portalTenantType === 'HYBRID' ? ['CARRIER', 'SHIPPER', 'BROKER'] : ['CARRIER'],
    };
  }
  if (role === 'BROKER_AGENT') {
    return {
      activeRole: 'CARRIER',
      availableRoles: ['CARRIER', 'SHIPPER', 'BROKER'],
    };
  }
  if (portalTenantType === 'HYBRID') {
    return {
      activeRole: 'SHIPPER',
      availableRoles: ['CARRIER', 'SHIPPER', 'BROKER'],
    };
  }
  return { activeRole: 'SHIPPER', availableRoles: ['SHIPPER'] };
}

export function mapDbCurrency(raw: string): CurrencyCode {
  const upper = (raw || 'USD').toUpperCase() as CurrencyCode;
  if ((CURRENCY_CODES as readonly string[]).includes(upper)) {
    return upper;
  }
  return 'USD';
}

export function mapDbLocale(raw: string): 'ar' | 'en' {
  return (raw || '').toLowerCase() === 'en' ? 'en' : 'ar';
}

export function mapDbTruckTypeToPortal(dbTruckType: string): string {
  const upper = (dbTruckType || 'FLATBED_12M').toUpperCase();
  if (upper === 'REEFER_CHILLED' || upper === 'REEFER_FROZEN') return 'REEFER_53';
  if (upper === 'CURTAINSIDER') return 'CURTAINSIDE';
  return upper;
}

export function parseBrandingConfig(
  raw: string | null | undefined,
  fallbackInitials: string
): { branding: TenantBrandingConfig; dualRoleEnabled: boolean } {
  let obj: Record<string, unknown> = {};
  if (raw && typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = {};
    }
  }
  const str = (key: string, fallback = '') =>
    typeof obj[key] === 'string' && (obj[key] as string).trim()
      ? (obj[key] as string).trim()
      : fallback;

  return {
    branding: {
      primary_color: str('primary_color', TRUCKER_BRAND_COLORS.primary_color),
      accent_color: str('accent_color', TRUCKER_BRAND_COLORS.accent_color),
      surface_color: str('surface_color', TRUCKER_BRAND_COLORS.surface_color),
      logo_initials: str('logo_initials', fallbackInitials),
      tagline_en: str('tagline_en') || undefined,
      tagline_ar: str('tagline_ar') || undefined,
      commercial_reg_id: str('commercial_reg_id') || undefined,
    },
    dualRoleEnabled: Boolean(obj.dual_role_enabled),
  };
}

// ============================================================================
// Parameterized SQLite Write & Auth Helpers (WAL + Busy Timeout + FK Enforced)
// ============================================================================

const VALID_DB_USER_ROLES = new Set([
  'SUPER_ADMIN',
  'PLATFORM_OPS',
  'FINANCE_CONTROLLER',
  'TENANT_ADMIN',
  'CARRIER_ADMIN',
  'SHIPPER_ADMIN',
  'DISPATCHER',
  'DRIVER',
  'SHIPPER_MANAGER',
  'BROKER_AGENT',
  'ACCOUNTANT',
  'WAREHOUSE_MANAGER',
  'WAREHOUSE_SUPERVISOR',
  'WAREHOUSE_SCANNER',
  'NGO_ADMIN',
  'NGO_LOGISTICS_OFFICER',
]);

const VALID_DB_TRUCK_TYPES = new Set([
  'FLATBED_12M',
  'CURTAINSIDER',
  'REEFER_CHILLED',
  'REEFER_FROZEN',
  'DRY_BOX_VAN',
  'FUEL_TANKER',
  'WATER_TANKER',
  'LOWBED_HEAVY',
  'TIPPER_DUMP',
  'CONTAINER_CHASSIS_40FT',
  'CONTAINER_CHASSIS_20FT',
  'DYNA_LIGHT_TRUCK',
]);

const VALID_DB_CURRENCIES = new Set<string>(CURRENCY_CODES);

export function newSqliteUuid(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

export function sqlUtcNow(date = new Date()): string {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

export function invalidateSqliteSnapshotCache(): void {
  globalCache.__truckerSqliteSnapshotCache = null;
}

export function normalizeDbRole(raw: string | undefined, fallback = 'DISPATCHER'): string {
  const upper = (raw || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (VALID_DB_USER_ROLES.has(upper)) return upper;
  return VALID_DB_USER_ROLES.has(fallback) ? fallback : 'DISPATCHER';
}

export function normalizeDbTenantType(portalTypeOrTrack: string | undefined): string {
  const upper = (portalTypeOrTrack || '').trim().toUpperCase();
  if (upper === 'TRUCKER' || upper === 'OWNER_OPERATOR') return 'OWNER_OPERATOR';
  if (upper === 'FLEET' || upper === 'CARRIER' || upper === 'CARRIER_FLEET') return 'CARRIER_FLEET';
  if (upper === 'HYBRID' || upper === 'BROKER' || upper === 'FREIGHT_BROKER') return 'FREIGHT_BROKER';
  if (upper === 'PLATFORM' || upper === 'PLATFORM_OPERATOR') return 'PLATFORM_OPERATOR';
  if (upper === 'WAREHOUSE_3PL' || upper === 'WAREHOUSE_OPERATOR') return 'WAREHOUSE_OPERATOR';
  if (upper === 'NGO_HUMANITARIAN' || upper === 'NGO' || upper === 'UN' || upper === 'HUMANITARIAN') {
    return 'NGO_HUMANITARIAN';
  }
  if (upper === 'TRADER_WHOLESALER') return 'TRADER_WHOLESALER';
  return 'SHIPPER_ENTERPRISE';
}

export function normalizeDbTruckType(raw: string | undefined): string {
  const upper = (raw || '').trim().toUpperCase();
  if (upper === 'REEFER_53') return 'REEFER_CHILLED';
  if (upper === 'CURTAINSIDE') return 'CURTAINSIDER';
  if (VALID_DB_TRUCK_TYPES.has(upper)) return upper;
  return 'FLATBED_12M';
}

export function normalizeDbLocale(raw: string | undefined): 'AR' | 'EN' {
  return (raw || '').trim().toLowerCase() === 'en' ? 'EN' : 'AR';
}

export function normalizeDbCurrency(raw: string | undefined): string {
  const upper = (raw || 'USD').trim().toUpperCase();
  return VALID_DB_CURRENCIES.has(upper) ? upper : 'USD';
}

function withSqliteWrite<T>(fn: (db: SqliteDatabaseLike) => T): T | null {
  const dbPath = resolveSqliteDbPath();
  const sqlite = getSqliteModule();
  if (!dbPath || !sqlite) return null;

  let db: SqliteDatabaseLike | null = null;
  let inTx = false;
  try {
    db = new sqlite.DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    db.exec('BEGIN IMMEDIATE;');
    inTx = true;
    const result = fn(db);
    db.exec('COMMIT;');
    inTx = false;
    invalidateSqliteSnapshotCache();
    return result;
  } catch (err) {
    if (db && inTx) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
    }
    throw err;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
}

/**
 * Verifies a user's password directly against SQLite without ever returning or logging password_hash.
 */
export function verifySqliteUserPassword(
  identifier: string,
  password: string
): { found: boolean; matched: boolean; inactive?: boolean } {
  const dbPath = resolveSqliteDbPath();
  const sqlite = getSqliteModule();
  if (!dbPath || !sqlite) return { found: false, matched: false };

  const trimmed = identifier.trim();
  const compact = trimmed.replace(/\s+/g, '');
  let db: SqliteDatabaseLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const row = db
      .prepare(
        `SELECT password_hash, is_active
         FROM users
         WHERE LOWER(email) = LOWER(?) OR phone_e164 = ? OR REPLACE(phone_e164, ' ', '') = ?
         LIMIT 1`
      )
      .get(trimmed, trimmed, compact) as
      | { password_hash?: string; is_active?: number | boolean }
      | undefined;

    if (!row || typeof row.password_hash !== 'string') {
      return { found: false, matched: false };
    }
    if (!row.is_active) {
      return { found: true, matched: false, inactive: true };
    }
    return {
      found: true,
      matched: verifyPasswordScrypt(password, row.password_hash),
    };
  } catch {
    return { found: false, matched: false };
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
}

function resolveOrCreateCarrierTenantId(db: SqliteDatabaseLike, slugHint: string | undefined): string {
  const cleanSlug = (slugHint || '').trim().toLowerCase();
  if (cleanSlug) {
    const bySlug = db
      .prepare('SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1')
      .get(cleanSlug) as { id?: string } | undefined;
    if (bySlug?.id) return bySlug.id;
  }

  const carrier = db
    .prepare(
      `SELECT id FROM tenants
       WHERE tenant_type IN ('CARRIER_FLEET', 'FREIGHT_BROKER', 'OWNER_OPERATOR') AND is_active = 1
       ORDER BY created_at ASC
       LIMIT 1`
    )
    .get() as { id?: string } | undefined;
  if (carrier?.id) return carrier.id;

  const anyTenant = db
    .prepare('SELECT id FROM tenants WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1')
    .get() as { id?: string } | undefined;
  if (anyTenant?.id) return anyTenant.id;

  const now = sqlUtcNow();
  const newId = newSqliteUuid();
  db.prepare(
    `INSERT INTO tenants (
       id, slug, name_en, name_ar, tenant_type, custom_subdomain, commercial_registration_no,
       tax_vat_number, default_currency, default_locale, kyc_verified, is_active,
       branding_config, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, 'USD', 'AR', 1, 1, '{}', ?, ?)`
  ).run(
    newId,
    cleanSlug || 'yemen-independent-fleet',
    'Yemen & GCC Independent Fleet',
    'أسطول النقل المستقل - اليمن والخليج',
    'CARRIER_FLEET',
    now,
    now
  );
  return newId;
}

export interface PersistRegisteredTenantAndUserInput {
  tenantId: string;
  tenantSlug: string;
  companyNameEn: string;
  companyNameAr: string;
  track: string;
  commercialRegId?: string;
  currency: string;
  locale: string;
  brandingConfig: Record<string, unknown>;
  userId: string;
  email: string;
  phone: string;
  passwordHash: string;
  fullNameEn: string;
  fullNameAr: string;
  role: string;
  initialTruck?: {
    truckId: string;
    plateNumber: string;
    plateCountryIso2?: string;
    truckType: string;
    makeModel: string;
    payloadCapacityKg: number;
    dailyRentalRateCents: number;
    perKmRateCents?: number;
    gccCrossBorderApproved: boolean;
    licenseNumber?: string;
    latitude?: number;
    longitude?: number;
  };
}

export function persistRegisteredTenantAndUser(
  input: PersistRegisteredTenantAndUserInput
): { tenantId: string; userId: string; truckId?: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const dbTenantType = normalizeDbTenantType(input.track);
    const dbCurrency = normalizeDbCurrency(input.currency);
    const dbLocale = normalizeDbLocale(input.locale);
    const dbRole = normalizeDbRole(input.role, 'SHIPPER_ADMIN');

    db.prepare(
      `INSERT INTO tenants (
         id, slug, name_en, name_ar, tenant_type, custom_subdomain, commercial_registration_no,
         tax_vat_number, default_currency, default_locale, kyc_verified, is_active,
         branding_config, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, 0, 1, ?, ?, ?)`
    ).run(
      input.tenantId,
      input.tenantSlug,
      input.companyNameEn,
      input.companyNameAr,
      dbTenantType,
      input.commercialRegId || null,
      dbCurrency,
      dbLocale,
      JSON.stringify(input.brandingConfig || {}),
      now,
      now
    );

    db.prepare(
      `INSERT INTO users (
         id, tenant_id, email, phone_e164, password_hash, full_name_en, full_name_ar,
         role, preferred_locale, preferred_currency, is_active, last_login_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`
    ).run(
      input.userId,
      input.tenantId,
      input.email.trim().toLowerCase(),
      input.phone.trim(),
      input.passwordHash,
      input.fullNameEn,
      input.fullNameAr,
      dbRole,
      dbLocale,
      dbCurrency,
      now,
      now
    );

    let persistedTruckId: string | undefined;
    if (input.initialTruck && input.initialTruck.plateNumber.trim()) {
      const tr = input.initialTruck;
      const plateUpper = tr.plateNumber.trim().toUpperCase();
      const rawLic = (tr.licenseNumber || `PENDING-${plateUpper}`).trim().toUpperCase();
      const licExists = db
        .prepare('SELECT id FROM driver_profiles WHERE UPPER(heavy_license_number) = UPPER(?) LIMIT 1')
        .get(rawLic) as { id?: string } | undefined;
      const finalLicense = licExists?.id ? `${rawLic}-${input.userId.slice(0, 4).toUpperCase()}` : rawLic;

      const expiry = sqlUtcNow(new Date(Date.now() + 730 * 86400_000));
      db.prepare(
        `INSERT INTO driver_profiles (
           id, user_id, national_id_number, heavy_license_number, license_expiry_date,
           gcc_border_permit_valid, kyc_document_s3_key, rating_avg, completed_trips_count,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, 5.00, 0, ?, ?)`
      ).run(
        newSqliteUuid(),
        input.userId,
        `NID-${finalLicense}`,
        finalLicense,
        expiry,
        tr.gccCrossBorderApproved ? 1 : 0,
        now,
        now
      );

      const dbTruckType = normalizeDbTruckType(tr.truckType);
      const hasReefer = dbTruckType.startsWith('REEFER') ? 1 : 0;
      const lat = typeof tr.latitude === 'number' ? tr.latitude : 15.3694;
      const lon = typeof tr.longitude === 'number' ? tr.longitude : 44.191;
      const payloadKg = Math.max(1000, Math.round(Number(tr.payloadCapacityKg) || 28000));
      const dailyCents = Math.max(0, Math.round(Number(tr.dailyRentalRateCents) || 45000));
      const perKmCents = Math.max(0, Math.round(Number(tr.perKmRateCents) || 225));

      db.prepare(
        `INSERT INTO trucks (
           id, carrier_tenant_id, assigned_driver_id, home_hub_id, plate_number,
           plate_country_iso2, truck_type, make_model, manufacture_year, payload_capacity_kg,
           cargo_volume_cbm, has_reefer_unit, has_gps_tracker, gcc_cross_border_approved,
           availability_status, available_from_at, is_public_listed, allow_direct_rental,
           daily_rental_rate_cents, per_km_rate_cents, current_latitude, current_longitude,
           current_location, current_heading_deg, current_speed_kmh, last_gps_ping_at,
           created_at, updated_at
         ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 2024, ?, 68.00, ?, 1, ?, 'AVAILABLE_NOW', ?, 1, 1, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
      ).run(
        tr.truckId,
        input.tenantId,
        input.userId,
        plateUpper,
        (tr.plateCountryIso2 || 'YE').trim().toUpperCase().slice(0, 2),
        dbTruckType,
        tr.makeModel.trim().slice(0, 120),
        payloadKg,
        hasReefer,
        tr.gccCrossBorderApproved ? 1 : 0,
        now,
        dailyCents,
        perKmCents,
        lat,
        lon,
        `SRID=4326;POINT(${lon.toFixed(6)} ${lat.toFixed(6)})`,
        now,
        now,
        now
      );
      persistedTruckId = tr.truckId;
    }

    return {
      tenantId: input.tenantId,
      userId: input.userId,
      truckId: persistedTruckId,
    };
  });
}

export interface PersistDriverAndTruckInput {
  carrierSlug?: string;
  driverNameAr: string;
  driverNameEn?: string;
  phone: string;
  licenseNumber: string;
  nationalIdOrPassport?: string;
  plateNumber: string;
  plateCountryIso2?: string;
  truckType: string;
  makeModel: string;
  payloadCapacityKg: number;
  dailyRentalRateCents: number;
  perKmRateCents: number;
  gccCrossBorderApproved: boolean;
  latitude: number;
  longitude: number;
}

export function persistDriverAndTruck(
  input: PersistDriverAndTruckInput
): { truckId: string; driverUserId: string; driverProfileId: string; carrierTenantId: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const plateUpper = input.plateNumber.trim().toUpperCase();
    const existingPlate = db
      .prepare('SELECT id FROM trucks WHERE UPPER(plate_number) = UPPER(?) LIMIT 1')
      .get(plateUpper) as { id?: string } | undefined;
    if (existingPlate?.id) {
      throw new Error('DUPLICATE_PLATE');
    }

    const carrierTenantId = resolveOrCreateCarrierTenantId(db, input.carrierSlug);
    const cleanPhone = input.phone.trim() || `+96770${Math.floor(1000000 + Math.random() * 8999999)}`;
    const compactPhone = cleanPhone.replace(/\s+/g, '');
    const nameAr = input.driverNameAr.trim() || input.driverNameEn?.trim() || 'Driver';
    const nameEn = input.driverNameEn?.trim() || nameAr;

    let driverRow = db
      .prepare("SELECT id FROM users WHERE phone_e164 = ? OR REPLACE(phone_e164, ' ', '') = ? LIMIT 1")
      .get(cleanPhone, compactPhone) as { id?: string } | undefined;

    let driverUserId = driverRow?.id;
    if (!driverUserId) {
      driverUserId = newSqliteUuid();
      const syntheticEmail = `drv.${driverUserId.slice(0, 8)}@trucker-ye.online`;
      const randomHash = hashPasswordScrypt(crypto.randomBytes(24).toString('hex'));
      db.prepare(
        `INSERT INTO users (
           id, tenant_id, email, phone_e164, password_hash, full_name_en, full_name_ar,
           role, preferred_locale, preferred_currency, is_active, last_login_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'DRIVER', 'AR', 'USD', 1, NULL, ?, ?)`
      ).run(driverUserId, carrierTenantId, syntheticEmail, cleanPhone, randomHash, nameEn, nameAr, now, now);
    }

    let profileRow = db
      .prepare('SELECT id FROM driver_profiles WHERE user_id = ? LIMIT 1')
      .get(driverUserId) as { id?: string } | undefined;

    let driverProfileId = profileRow?.id;
    if (!driverProfileId) {
      driverProfileId = newSqliteUuid();
      const rawLic = (input.licenseNumber || `VERIFIED-${driverUserId.slice(0, 6)}`).trim().toUpperCase();
      const dupLic = db
        .prepare('SELECT id FROM driver_profiles WHERE UPPER(heavy_license_number) = UPPER(?) LIMIT 1')
        .get(rawLic) as { id?: string } | undefined;
      const finalLic = dupLic?.id ? `${rawLic}-${driverUserId.slice(0, 4).toUpperCase()}` : rawLic;
      const nid = (input.nationalIdOrPassport || '').trim() || `NID-${finalLic}`;
      const expiry = sqlUtcNow(new Date(Date.now() + 730 * 86400_000));

      db.prepare(
        `INSERT INTO driver_profiles (
           id, user_id, national_id_number, heavy_license_number, license_expiry_date,
           gcc_border_permit_valid, kyc_document_s3_key, rating_avg, completed_trips_count,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, 5.00, 0, ?, ?)`
      ).run(
        driverProfileId,
        driverUserId,
        nid,
        finalLic,
        expiry,
        input.gccCrossBorderApproved ? 1 : 0,
        now,
        now
      );
    }

    const truckId = newSqliteUuid();
    const dbTruckType = normalizeDbTruckType(input.truckType);
    const hasReefer = dbTruckType.startsWith('REEFER') ? 1 : 0;
    const payloadKg = Math.max(1000, Math.round(Number(input.payloadCapacityKg) || 30000));
    const dailyCents = Math.max(0, Math.round(Number(input.dailyRentalRateCents) || 45000));
    const perKmCents = Math.max(0, Math.round(Number(input.perKmRateCents) || 220));
    const lat = Number.isFinite(input.latitude) ? input.latitude : 15.3694;
    const lon = Number.isFinite(input.longitude) ? input.longitude : 44.191;

    db.prepare(
      `INSERT INTO trucks (
         id, carrier_tenant_id, assigned_driver_id, home_hub_id, plate_number,
         plate_country_iso2, truck_type, make_model, manufacture_year, payload_capacity_kg,
         cargo_volume_cbm, has_reefer_unit, has_gps_tracker, gcc_cross_border_approved,
         availability_status, available_from_at, is_public_listed, allow_direct_rental,
         daily_rental_rate_cents, per_km_rate_cents, current_latitude, current_longitude,
         current_location, current_heading_deg, current_speed_kmh, last_gps_ping_at,
         created_at, updated_at
       ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 2024, ?, 68.00, ?, 1, ?, 'AVAILABLE_NOW', ?, 1, 1, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
    ).run(
      truckId,
      carrierTenantId,
      driverUserId,
      plateUpper,
      (input.plateCountryIso2 || 'YE').trim().toUpperCase().slice(0, 2),
      dbTruckType,
      (input.makeModel || 'Heavy Commercial Truck').trim().slice(0, 120),
      payloadKg,
      hasReefer,
      input.gccCrossBorderApproved ? 1 : 0,
      now,
      dailyCents,
      perKmCents,
      lat,
      lon,
      `SRID=4326;POINT(${lon.toFixed(6)} ${lat.toFixed(6)})`,
      now,
      now,
      now
    );

    return { truckId, driverUserId, driverProfileId, carrierTenantId };
  });
}

export interface PersistFleetDriverUpsertInput {
  mode: 'create' | 'update';
  tenantSlug: string;
  driverProfileId?: string;
  fullNameEn: string;
  fullNameAr: string;
  phone: string;
  licenseNumber: string;
  licenseExpiresAt?: string;
  gccBorderPermit: boolean;
  assignedTruckPlate?: string;
  status?: 'ACTIVE' | 'ON_TRIP' | 'OFF_DUTY' | 'SUSPENDED';
}

export function persistFleetDriverUpsert(
  input: PersistFleetDriverUpsertInput
): { driverProfileId: string; userId: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const tenantId = resolveOrCreateCarrierTenantId(db, input.tenantSlug);
    const licUpper = input.licenseNumber.trim().toUpperCase();

    if (input.mode === 'update') {
      const existing = db
        .prepare(
          `SELECT id, user_id FROM driver_profiles
           WHERE id = ? OR UPPER(heavy_license_number) = UPPER(?)
           LIMIT 1`
        )
        .get(input.driverProfileId || '', licUpper) as { id?: string; user_id?: string } | undefined;

      if (existing?.id && existing?.user_id) {
        db.prepare(
          `UPDATE driver_profiles
           SET gcc_border_permit_valid = ?, updated_at = ?
           WHERE id = ?`
        ).run(input.gccBorderPermit ? 1 : 0, now, existing.id);

        if (input.status) {
          db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(
            input.status === 'SUSPENDED' ? 0 : 1,
            now,
            existing.user_id
          );
        }

        if (input.assignedTruckPlate) {
          db.prepare(
            'UPDATE trucks SET assigned_driver_id = ?, updated_at = ? WHERE UPPER(plate_number) = UPPER(?)'
          ).run(existing.user_id, now, input.assignedTruckPlate.trim().toUpperCase());
        }

        return { driverProfileId: existing.id, userId: existing.user_id };
      }
    }

    const cleanPhone = input.phone.trim();
    const compactPhone = cleanPhone.replace(/\s+/g, '');
    const existingUser = db
      .prepare("SELECT id FROM users WHERE phone_e164 = ? OR REPLACE(phone_e164, ' ', '') = ? LIMIT 1")
      .get(cleanPhone, compactPhone) as { id?: string } | undefined;

    let userId = existingUser?.id;
    if (!userId) {
      userId = newSqliteUuid();
      const syntheticEmail = `drv.${userId.slice(0, 8)}@trucker-ye.online`;
      const randomHash = hashPasswordScrypt(crypto.randomBytes(24).toString('hex'));
      db.prepare(
        `INSERT INTO users (
           id, tenant_id, email, phone_e164, password_hash, full_name_en, full_name_ar,
           role, preferred_locale, preferred_currency, is_active, last_login_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'DRIVER', 'AR', 'USD', 1, NULL, ?, ?)`
      ).run(
        userId,
        tenantId,
        syntheticEmail,
        cleanPhone,
        randomHash,
        input.fullNameEn.trim(),
        (input.fullNameAr || input.fullNameEn).trim(),
        now,
        now
      );
    }

    const existingProf = db
      .prepare('SELECT id FROM driver_profiles WHERE user_id = ? OR UPPER(heavy_license_number) = UPPER(?) LIMIT 1')
      .get(userId, licUpper) as { id?: string } | undefined;

    let driverProfileId = existingProf?.id;
    if (!driverProfileId) {
      driverProfileId = newSqliteUuid();
      const expiryRaw = (input.licenseExpiresAt || '2028-01-31').trim();
      const expirySql = expiryRaw.includes(' ') ? expiryRaw : `${expiryRaw.slice(0, 10)} 00:00:00.000000`;
      db.prepare(
        `INSERT INTO driver_profiles (
           id, user_id, national_id_number, heavy_license_number, license_expiry_date,
           gcc_border_permit_valid, kyc_document_s3_key, rating_avg, completed_trips_count,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, 5.00, 0, ?, ?)`
      ).run(
        driverProfileId,
        userId,
        `NID-${licUpper}`,
        licUpper,
        expirySql,
        input.gccBorderPermit ? 1 : 0,
        now,
        now
      );
    }

    if (input.assignedTruckPlate) {
      db.prepare(
        'UPDATE trucks SET assigned_driver_id = ?, updated_at = ? WHERE UPPER(plate_number) = UPPER(?)'
      ).run(userId, now, input.assignedTruckPlate.trim().toUpperCase());
    }

    return { driverProfileId, userId };
  });
}

export interface PersistOrgSubUserUpsertInput {
  mode: 'create' | 'update';
  tenantSlug: string;
  portalKind: 'FLEET' | 'SHIPPER';
  userId?: string;
  email: string;
  fullNameEn: string;
  fullNameAr: string;
  phone: string;
  roleTitle: string;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
}

export function persistOrgSubUserUpsert(
  input: PersistOrgSubUserUpsertInput
): { userId: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const emailLower = input.email.trim().toLowerCase();
    const isActive = input.status === 'SUSPENDED' ? 0 : 1;
    const fallbackRole = input.portalKind === 'SHIPPER' ? 'WAREHOUSE_MANAGER' : 'DISPATCHER';
    const dbRole = normalizeDbRole(input.roleTitle, fallbackRole);

    const existing = db
      .prepare('SELECT id FROM users WHERE id = ? OR LOWER(email) = LOWER(?) LIMIT 1')
      .get(input.userId || '', emailLower) as { id?: string } | undefined;

    if (existing?.id) {
      db.prepare(
        `UPDATE users
         SET full_name_en = ?, full_name_ar = ?, phone_e164 = ?, role = ?, is_active = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.fullNameEn.trim(),
        (input.fullNameAr || input.fullNameEn).trim(),
        input.phone.trim(),
        dbRole,
        isActive,
        now,
        existing.id
      );
      return { userId: existing.id };
    }

    const tenantId = resolveOrCreateCarrierTenantId(db, input.tenantSlug);
    const userId = newSqliteUuid();
    const randomHash = hashPasswordScrypt(crypto.randomBytes(24).toString('hex'));

    db.prepare(
      `INSERT INTO users (
         id, tenant_id, email, phone_e164, password_hash, full_name_en, full_name_ar,
         role, preferred_locale, preferred_currency, is_active, last_login_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'AR', 'USD', ?, NULL, ?, ?)`
    ).run(
      userId,
      tenantId,
      emailLower,
      input.phone.trim(),
      randomHash,
      input.fullNameEn.trim(),
      (input.fullNameAr || input.fullNameEn).trim(),
      dbRole,
      isActive,
      now,
      now
    );

    return { userId };
  });
}

export interface PersistGovernanceUserUpdateInput {
  id: string;
  email: string;
  fullNameEn: string;
  fullNameAr: string;
  role: string;
  isActive?: boolean;
}

export function persistGovernanceUserUpdate(input: PersistGovernanceUserUpdateInput): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const dbRole = normalizeDbRole(input.role, 'DISPATCHER');
    if (typeof input.isActive === 'boolean') {
      const r = db
        .prepare(
          `UPDATE users
           SET full_name_en = ?, full_name_ar = ?, role = ?, is_active = ?, updated_at = ?
           WHERE id = ? OR LOWER(email) = LOWER(?)`
        )
        .run(
          input.fullNameEn.trim(),
          input.fullNameAr.trim(),
          dbRole,
          input.isActive ? 1 : 0,
          now,
          input.id,
          input.email.trim().toLowerCase()
        );
      return Number(r.changes) > 0;
    }
    const r = db
      .prepare(
        `UPDATE users
         SET full_name_en = ?, full_name_ar = ?, role = ?, updated_at = ?
         WHERE id = ? OR LOWER(email) = LOWER(?)`
      )
      .run(
        input.fullNameEn.trim(),
        input.fullNameAr.trim(),
        dbRole,
        now,
        input.id,
        input.email.trim().toLowerCase()
      );
    return Number(r.changes) > 0;
  });
  return Boolean(res);
}

export interface PersistUserProfileUpdateInput {
  id: string;
  previousEmail: string;
  email: string;
  phone: string;
  fullNameEn: string;
  fullNameAr: string;
  locale: string;
  currency: string;
  passwordHash?: string;
}

export function persistUserProfileUpdate(input: PersistUserProfileUpdateInput): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const dbLocale = normalizeDbLocale(input.locale);
    const dbCurrency = normalizeDbCurrency(input.currency);
    if (input.passwordHash) {
      const r = db
        .prepare(
          `UPDATE users
           SET full_name_en = ?, full_name_ar = ?, email = ?, phone_e164 = ?,
               preferred_locale = ?, preferred_currency = ?, password_hash = ?, updated_at = ?
           WHERE id = ? OR LOWER(email) = LOWER(?)`
        )
        .run(
          input.fullNameEn.trim(),
          input.fullNameAr.trim(),
          input.email.trim().toLowerCase(),
          input.phone.trim(),
          dbLocale,
          dbCurrency,
          input.passwordHash,
          now,
          input.id,
          input.previousEmail.trim().toLowerCase()
        );
      return Number(r.changes) > 0;
    }
    const r = db
      .prepare(
        `UPDATE users
         SET full_name_en = ?, full_name_ar = ?, email = ?, phone_e164 = ?,
             preferred_locale = ?, preferred_currency = ?, updated_at = ?
         WHERE id = ? OR LOWER(email) = LOWER(?)`
      )
      .run(
        input.fullNameEn.trim(),
        input.fullNameAr.trim(),
        input.email.trim().toLowerCase(),
        input.phone.trim(),
        dbLocale,
        dbCurrency,
        now,
        input.id,
        input.previousEmail.trim().toLowerCase()
      );
    return Number(r.changes) > 0;
  });
  return Boolean(res);
}

export function persistUserPasswordReset(input: {
  id: string;
  email: string;
  passwordHash: string;
}): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const r = db
      .prepare(
        `UPDATE users
         SET password_hash = ?, updated_at = ?
         WHERE id = ? OR LOWER(email) = LOWER(?)`
      )
      .run(input.passwordHash, now, input.id, input.email.trim().toLowerCase());
    return Number(r.changes) > 0;
  });
  return Boolean(res);
}

export function persistUserLastLogin(userId: string, email: string): void {
  try {
    withSqliteWrite((db) => {
      const now = sqlUtcNow();
      db.prepare(
        `UPDATE users
         SET last_login_at = ?, updated_at = ?
         WHERE id = ? OR LOWER(email) = LOWER(?)`
      ).run(now, now, userId, email.trim().toLowerCase());
      return true;
    });
  } catch {
    // Non-fatal login audit timestamp update
  }
}

export interface PersistTenantUpsertInput {
  id?: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  tenantType: string;
  customSubdomain?: string | null;
  commercialRegId?: string;
  defaultCurrency?: string;
  defaultLocale?: string;
  kycVerified: boolean;
  isActive: boolean;
  brandingConfig: Record<string, unknown>;
}

export function persistTenantUpsert(input: PersistTenantUpsertInput): { tenantId: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const cleanSlug = input.slug.trim().toLowerCase();
    const dbTenantType = normalizeDbTenantType(input.tenantType);
    const dbCurrency = normalizeDbCurrency(input.defaultCurrency || 'USD');
    const dbLocale = normalizeDbLocale(input.defaultLocale || 'AR');
    const brandingJson = JSON.stringify(input.brandingConfig || {});
    const cleanSubdomain =
      input.customSubdomain !== undefined
        ? input.customSubdomain
          ? input.customSubdomain.trim().toLowerCase()
          : null
        : undefined;

    const existing = db
      .prepare('SELECT id, custom_subdomain FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1')
      .get(cleanSlug) as { id?: string; custom_subdomain?: string | null } | undefined;

    if (existing?.id) {
      db.prepare(
        `UPDATE tenants
         SET name_en = ?, name_ar = ?, tenant_type = ?,
             custom_subdomain = ?,
             commercial_registration_no = COALESCE(?, commercial_registration_no),
             kyc_verified = ?, is_active = ?, branding_config = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.nameEn.trim(),
        input.nameAr.trim(),
        dbTenantType,
        cleanSubdomain !== undefined ? cleanSubdomain : existing.custom_subdomain ?? null,
        input.commercialRegId || null,
        input.kycVerified ? 1 : 0,
        input.isActive ? 1 : 0,
        brandingJson,
        now,
        existing.id
      );
      return { tenantId: existing.id };
    }

    const tenantId = input.id && /^[0-9a-f]{32}$/i.test(input.id) ? input.id.toLowerCase() : newSqliteUuid();
    db.prepare(
      `INSERT INTO tenants (
         id, slug, name_en, name_ar, tenant_type, custom_subdomain, commercial_registration_no,
         tax_vat_number, default_currency, default_locale, kyc_verified, is_active,
         branding_config, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      tenantId,
      cleanSlug,
      input.nameEn.trim(),
      input.nameAr.trim(),
      dbTenantType,
      cleanSubdomain ?? null,
      input.commercialRegId || null,
      dbCurrency,
      dbLocale,
      input.kycVerified ? 1 : 0,
      input.isActive ? 1 : 0,
      brandingJson,
      now,
      now
    );
    return { tenantId };
  });
}

export function persistTenantKybDecision(
  tenantSlug: string,
  decision: 'APPROVED' | 'INFO_REQUESTED' | 'SUSPENDED'
): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const kycVerified = decision === 'APPROVED' ? 1 : 0;
    const isActive = decision === 'SUSPENDED' ? 0 : 1;
    const r = db
      .prepare(
        `UPDATE tenants
         SET kyc_verified = ?, is_active = ?, updated_at = ?
         WHERE LOWER(slug) = LOWER(?)`
      )
      .run(kycVerified, isActive, now, tenantSlug.trim().toLowerCase());
    return Number(r.changes) > 0;
  });
  return Boolean(res);
}

const VALID_DB_TRUCK_STATUSES = new Set([
  'AVAILABLE_NOW',
  'AVAILABLE_SOON',
  'EN_ROUTE_LOADED',
  'NOT_AVAILABLE',
  'MAINTENANCE',
]);

function normalizeDbTruckStatus(raw: string | undefined): string {
  const upper = (raw || 'AVAILABLE_NOW').trim().toUpperCase();
  return VALID_DB_TRUCK_STATUSES.has(upper) ? upper : 'AVAILABLE_NOW';
}

export interface PersistFleetTruckUpsertInput {
  id?: string;
  carrierSlug: string;
  plate: string;
  plateCountryIso2?: string;
  model: string;
  type: string;
  payloadKg?: number;
  dailyRentalRateCents: number;
  perKmRateCents?: number;
  status?: string;
  isPublicListed?: boolean;
  gccCrossBorderApproved?: boolean;
  latitude?: number;
  longitude?: number;
}

export function persistFleetTruckUpsert(
  input: PersistFleetTruckUpsertInput
): { truckId: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const plateUpper = input.plate.trim().toUpperCase();
    const dbTruckType = normalizeDbTruckType(input.type);
    const dbStatus = normalizeDbTruckStatus(input.status);
    const hasReefer = dbTruckType.startsWith('REEFER') ? 1 : 0;
    const payloadKg = Math.max(1000, Math.round(Number(input.payloadKg) || 30000));
    const dailyCents = Math.max(0, Math.round(Number(input.dailyRentalRateCents) || 45000));
    const perKmCents = Math.max(0, Math.round(Number(input.perKmRateCents) || Math.round(dailyCents / 180)));
    const isPublic = input.isPublicListed === false ? 0 : 1;
    const lat = typeof input.latitude === 'number' && Number.isFinite(input.latitude) ? input.latitude : 15.3694;
    const lon = typeof input.longitude === 'number' && Number.isFinite(input.longitude) ? input.longitude : 44.191;

    const existing = db
      .prepare('SELECT id FROM trucks WHERE id = ? OR UPPER(plate_number) = UPPER(?) LIMIT 1')
      .get(input.id || '', plateUpper) as { id?: string } | undefined;

    if (existing?.id) {
      db.prepare(
        `UPDATE trucks
         SET plate_number = ?, truck_type = ?, make_model = ?, payload_capacity_kg = ?,
             has_reefer_unit = ?, availability_status = ?, is_public_listed = ?,
             daily_rental_rate_cents = ?, per_km_rate_cents = ?,
             current_latitude = ?, current_longitude = ?, current_location = ?,
             last_gps_ping_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        plateUpper,
        dbTruckType,
        input.model.trim().slice(0, 120),
        payloadKg,
        hasReefer,
        dbStatus,
        isPublic,
        dailyCents,
        perKmCents,
        lat,
        lon,
        `SRID=4326;POINT(${lon.toFixed(6)} ${lat.toFixed(6)})`,
        now,
        now,
        existing.id
      );
      return { truckId: existing.id };
    }

    const carrierTenantId = resolveOrCreateCarrierTenantId(db, input.carrierSlug);
    const truckId = newSqliteUuid();
    db.prepare(
      `INSERT INTO trucks (
         id, carrier_tenant_id, assigned_driver_id, home_hub_id, plate_number,
         plate_country_iso2, truck_type, make_model, manufacture_year, payload_capacity_kg,
         cargo_volume_cbm, has_reefer_unit, has_gps_tracker, gcc_cross_border_approved,
         availability_status, available_from_at, is_public_listed, allow_direct_rental,
         daily_rental_rate_cents, per_km_rate_cents, current_latitude, current_longitude,
         current_location, current_heading_deg, current_speed_kmh, last_gps_ping_at,
         created_at, updated_at
       ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, 2024, ?, 68.00, ?, 1, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
    ).run(
      truckId,
      carrierTenantId,
      plateUpper,
      (input.plateCountryIso2 || 'YE').trim().toUpperCase().slice(0, 2),
      dbTruckType,
      input.model.trim().slice(0, 120),
      payloadKg,
      hasReefer,
      input.gccCrossBorderApproved === false ? 0 : 1,
      dbStatus,
      now,
      isPublic,
      dailyCents,
      perKmCents,
      lat,
      lon,
      `SRID=4326;POINT(${lon.toFixed(6)} ${lat.toFixed(6)})`,
      now,
      now,
      now
    );
    return { truckId };
  });
}

export function persistTruckGovernanceAction(input: {
  id: string;
  plate: string;
  action: 'AMEND' | 'CANCEL' | 'ARCHIVE' | 'RESTORE' | 'SOFT_DELETE' | 'HARD_DELETE';
  model?: string;
  status?: string;
  rateCents?: number;
}): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const plateUpper = input.plate.trim().toUpperCase();
    if (input.action === 'HARD_DELETE') {
      const r = db
        .prepare('DELETE FROM trucks WHERE id = ? OR UPPER(plate_number) = UPPER(?)')
        .run(input.id, plateUpper);
      return Number(r.changes) > 0;
    }
    const dbStatus = normalizeDbTruckStatus(input.status);
    const isPublic =
      input.action === 'CANCEL' || input.action === 'ARCHIVE' || input.action === 'SOFT_DELETE'
        ? 0
        : input.action === 'RESTORE'
          ? 1
          : undefined;
    if (input.action === 'AMEND') {
      const r = db
        .prepare(
          `UPDATE trucks
           SET make_model = COALESCE(?, make_model),
               availability_status = ?,
               daily_rental_rate_cents = COALESCE(?, daily_rental_rate_cents),
               updated_at = ?
           WHERE id = ? OR UPPER(plate_number) = UPPER(?)`
        )
        .run(
          input.model ? input.model.trim().slice(0, 120) : null,
          dbStatus,
          typeof input.rateCents === 'number' && input.rateCents > 0 ? Math.round(input.rateCents) : null,
          now,
          input.id,
          plateUpper
        );
      return Number(r.changes) > 0;
    }
    const r = db
      .prepare(
        `UPDATE trucks
         SET availability_status = ?, is_public_listed = COALESCE(?, is_public_listed), updated_at = ?
         WHERE id = ? OR UPPER(plate_number) = UPPER(?)`
      )
      .run(dbStatus, isPublic ?? null, now, input.id, plateUpper);
    return Number(r.changes) > 0;
  });
  return Boolean(res);
}

export interface PersistPartnerInquiryInput {
  id?: string;
  referenceCode: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  partnerType: string;
  monthlyLoadsVolume: string;
  notes: string;
  status?: string;
}

export function persistPartnerInquiryUpsert(
  input: PersistPartnerInquiryInput
): { id: string } | null {
  return withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const cleanRef = input.referenceCode.trim();
    const statusVal = (input.status || 'NEW').trim().toUpperCase();
    const existing = db
      .prepare('SELECT id FROM partner_inquiries WHERE id = ? OR reference_code = ? LIMIT 1')
      .get(input.id || '', cleanRef) as { id?: string } | undefined;

    if (existing?.id) {
      db.prepare(
        `UPDATE partner_inquiries
         SET status = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(statusVal, input.notes, now, existing.id);
      return { id: existing.id };
    }

    const rowId = input.id && /^[0-9a-f]{32}$/i.test(input.id) ? input.id.toLowerCase() : newSqliteUuid();
    db.prepare(
      `INSERT INTO partner_inquiries (
         id, reference_code, company_name, contact_name, email, phone,
         partner_type, monthly_loads_volume, notes, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rowId,
      cleanRef,
      input.companyName.trim().slice(0, 180),
      input.contactName.trim().slice(0, 180),
      input.email.trim().toLowerCase().slice(0, 255),
      input.phone.trim().slice(0, 64),
      input.partnerType.trim().slice(0, 40),
      input.monthlyLoadsVolume.trim().slice(0, 64),
      input.notes,
      statusVal,
      now,
      now
    );
    return { id: rowId };
  });
}

export function persistPartnerInquiryStatus(idOrRef: string, status: string): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const r = db
      .prepare(
        `UPDATE partner_inquiries
         SET status = ?, updated_at = ?
         WHERE id = ? OR reference_code = ?`
      )
      .run(status.trim().toUpperCase(), now, idOrRef, idOrRef);
    return Number(r.changes) > 0;
  });
  return Boolean(res);
}

export function reassignTruckTenantInSqlite(
  truckId: string,
  targetTenantSlug: string
): boolean {
  const res = withSqliteWrite((db) => {
    const cleanSlug = targetTenantSlug.trim().toLowerCase();
    const tenantRow = db
      .prepare('SELECT id FROM tenants WHERE lower(slug) = ? LIMIT 1')
      .get(cleanSlug) as { id?: string } | undefined;
    if (!tenantRow?.id) return false;
    const now = sqlUtcNow();
    const cleanId = truckId.trim().replace(/-/g, '');
    const r = db
      .prepare(
        `UPDATE trucks
         SET carrier_tenant_id = ?, updated_at = ?
         WHERE id = ? OR replace(id, '-', '') = ?`
      )
      .run(tenantRow.id, now, truckId.trim(), cleanId);
    return Number(r.changes) > 0;
  });
  if (res) {
    invalidateSqliteSnapshotCache();
  }
  return Boolean(res);
}

export interface UpdateTruckIdentitySqliteInput {
  id: string;
  currentPlate?: string;
  plate?: string;
  model?: string;
  type?: string;
  payloadKg?: number;
  year?: number;
  cbmCapacity?: number;
  hasReeferUnit?: boolean;
  gccApproved?: boolean;
  dailyRateCents?: number;
  perKmRateCents?: number;
  status?: string;
  isPublicListed?: boolean;
}

export function updateTruckIdentityInSqlite(input: UpdateTruckIdentitySqliteInput): boolean {
  const res = withSqliteWrite((db) => {
    const now = sqlUtcNow();
    const cleanId = input.id.trim().replace(/-/g, '');
    const currentPlateUpper = (input.currentPlate || '').trim().toUpperCase();
    const nextPlate = input.plate ? input.plate.trim().toUpperCase().slice(0, 40) : null;
    const nextModel = input.model ? input.model.trim().slice(0, 120) : null;
    const nextType = input.type ? input.type.trim().toUpperCase().slice(0, 22) : null;
    const nextPayload =
      typeof input.payloadKg === 'number' && Number.isFinite(input.payloadKg) && input.payloadKg > 0
        ? Math.round(input.payloadKg)
        : null;
    const nextYear =
      typeof input.year === 'number' && Number.isFinite(input.year) && input.year >= 1980 && input.year <= 2035
        ? Math.round(input.year)
        : null;
    const nextCbm =
      typeof input.cbmCapacity === 'number' && Number.isFinite(input.cbmCapacity) && input.cbmCapacity > 0
        ? Number(input.cbmCapacity.toFixed(2))
        : null;
    const nextDailyRate =
      typeof input.dailyRateCents === 'number' && Number.isFinite(input.dailyRateCents) && input.dailyRateCents >= 0
        ? Math.round(input.dailyRateCents)
        : null;
    const nextPerKmRate =
      typeof input.perKmRateCents === 'number' && Number.isFinite(input.perKmRateCents) && input.perKmRateCents >= 0
        ? Math.round(input.perKmRateCents)
        : null;
    const nextReefer = typeof input.hasReeferUnit === 'boolean' ? (input.hasReeferUnit ? 1 : 0) : null;
    const nextGcc = typeof input.gccApproved === 'boolean' ? (input.gccApproved ? 1 : 0) : null;
    const nextStatus = input.status ? input.status.trim().toUpperCase().slice(0, 15) : null;
    const nextPublic = typeof input.isPublicListed === 'boolean' ? (input.isPublicListed ? 1 : 0) : null;

    const r = db
      .prepare(
        `UPDATE trucks
         SET plate_number = COALESCE(?, plate_number),
             make_model = COALESCE(?, make_model),
             truck_type = COALESCE(?, truck_type),
             payload_capacity_kg = COALESCE(?, payload_capacity_kg),
             manufacture_year = COALESCE(?, manufacture_year),
             cargo_volume_cbm = COALESCE(?, cargo_volume_cbm),
             has_reefer_unit = COALESCE(?, has_reefer_unit),
             gcc_cross_border_approved = COALESCE(?, gcc_cross_border_approved),
             daily_rental_rate_cents = COALESCE(?, daily_rental_rate_cents),
             per_km_rate_cents = COALESCE(?, per_km_rate_cents),
             availability_status = COALESCE(?, availability_status),
             is_public_listed = COALESCE(?, is_public_listed),
             updated_at = ?
         WHERE id = ? OR replace(id, '-', '') = ? OR (? <> '' AND UPPER(plate_number) = ?)`
      )
      .run(
        nextPlate,
        nextModel,
        nextType,
        nextPayload,
        nextYear,
        nextCbm,
        nextReefer,
        nextGcc,
        nextDailyRate,
        nextPerKmRate,
        nextStatus,
        nextPublic,
        now,
        input.id.trim(),
        cleanId,
        currentPlateUpper,
        currentPlateUpper
      );
    return Number(r.changes) > 0;
  });
  if (res) {
    invalidateSqliteSnapshotCache();
  }
  return Boolean(res);
}

export function deleteTruckInSqlite(truckId: string, plate?: string): boolean {
  const res = withSqliteWrite((db) => {
    const cleanId = truckId.trim().replace(/-/g, '');
    const plateUpper = (plate || '').trim().toUpperCase();
    const row = db
      .prepare(
        `SELECT id FROM trucks
         WHERE id = ? OR replace(id, '-', '') = ? OR (? <> '' AND UPPER(plate_number) = ?)
         LIMIT 1`
      )
      .get(truckId.trim(), cleanId, plateUpper, plateUpper) as { id?: string } | undefined;
    if (!row?.id) return false;
    // Remove child logs/pings/bids safely if SQLite foreign_keys isn't cascading automatically
    db.prepare('DELETE FROM truck_availability_logs WHERE truck_id = ?').run(row.id);
    db.prepare('DELETE FROM gps_telemetry_pings WHERE truck_id = ?').run(row.id);
    db.prepare('DELETE FROM shipment_bids WHERE truck_id = ?').run(row.id);
    db.prepare('UPDATE shipments SET assigned_truck_id = NULL WHERE assigned_truck_id = ?').run(row.id);
    const r = db.prepare('DELETE FROM trucks WHERE id = ?').run(row.id);
    return Number(r.changes) > 0;
  });
  if (res) {
    invalidateSqliteSnapshotCache();
  }
  return Boolean(res);
}

// ============================================================================
// Persistent Notification Engine & Omnichannel Dispatch Logs (SQLite)
// ============================================================================

const globalNotifSchema = globalThis as unknown as {
  __truckerNotificationTablesReady?: boolean;
};

function ensureNotificationTables(db: SqliteDatabaseLike): void {
  if (globalNotifSchema.__truckerNotificationTablesReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_notifications (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      recipient_user_id TEXT,
      recipient_tenant_id TEXT,
      recipient_tenant_slug TEXT,
      recipient_role_scope TEXT,
      preferred_locale TEXT,
      category TEXT NOT NULL,
      priority TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      body_en TEXT NOT NULL,
      body_ar TEXT NOT NULL,
      deep_link TEXT NOT NULL,
      operation_id TEXT,
      actor_user_id TEXT,
      source_json TEXT,
      channels_json TEXT NOT NULL,
      deliveries_json TEXT,
      read_by_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_platform_notifications_created
      ON platform_notifications(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_platform_notifications_tenant
      ON platform_notifications(recipient_tenant_slug, recipient_user_id);

    CREATE TABLE IF NOT EXISTS notification_dispatch_logs (
      id TEXT PRIMARY KEY,
      notification_id TEXT,
      channel TEXT NOT NULL,
      direction TEXT NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      destination TEXT NOT NULL,
      operation_id TEXT,
      recipient_user_id TEXT,
      recipient_tenant_slug TEXT,
      template_type TEXT,
      subject_en TEXT,
      subject_ar TEXT,
      body_preview_en TEXT,
      body_preview_ar TEXT,
      external_message_id TEXT,
      error_detail TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dispatch_logs_created
      ON notification_dispatch_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_dispatch_logs_ext_id
      ON notification_dispatch_logs(external_message_id);
  `);
  globalNotifSchema.__truckerNotificationTablesReady = true;
}

function withNotificationSqlite<T>(fn: (db: SqliteDatabaseLike) => T): T | null {
  const dbPath = resolveSqliteDbPath();
  const sqlite = getSqliteModule();
  if (!dbPath || !sqlite) return null;

  let db: SqliteDatabaseLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    ensureNotificationTables(db);
    return fn(db);
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadPersistedNotifications(limit = 300): PlatformNotificationRecord[] {
  const rows = withNotificationSqlite((db) =>
    db
      .prepare(
        `SELECT id, idempotency_key, recipient_user_id, recipient_tenant_id, recipient_tenant_slug,
                recipient_role_scope, preferred_locale, category, priority, title_en, title_ar,
                body_en, body_ar, deep_link, operation_id, actor_user_id, source_json,
                channels_json, deliveries_json, read_by_json, created_at
         FROM platform_notifications
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(limit)
  ) as Array<Record<string, unknown>> | null;

  if (!rows) return [];
  return rows.map((row) => ({
    id: String(row.id),
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : undefined,
    recipientUserId: row.recipient_user_id ? String(row.recipient_user_id) : undefined,
    recipientTenantId: row.recipient_tenant_id ? String(row.recipient_tenant_id) : undefined,
    recipientTenantSlug: row.recipient_tenant_slug ? String(row.recipient_tenant_slug) : undefined,
    recipientRoleScope: (row.recipient_role_scope
      ? String(row.recipient_role_scope)
      : 'ALL') as PlatformNotificationRecord['recipientRoleScope'],
    preferredLocale:
      row.preferred_locale === 'en' || row.preferred_locale === 'ar'
        ? (row.preferred_locale as LocaleCode)
        : undefined,
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : undefined,
    category: String(row.category) as NotificationCategory,
    priority: String(row.priority) as NotificationPriority,
    titleEn: String(row.title_en),
    titleAr: String(row.title_ar),
    bodyEn: String(row.body_en),
    bodyAr: String(row.body_ar),
    deepLink: String(row.deep_link || '/'),
    operationId: row.operation_id ? String(row.operation_id) : undefined,
    source: safeParseJson<NotificationSourceMetadata | undefined>(row.source_json, undefined),
    channelsDispatched: safeParseJson<NotificationChannel[]>(row.channels_json, ['IN_APP']),
    channelDeliveries: safeParseJson<NotificationChannelDelivery[] | undefined>(
      row.deliveries_json,
      undefined
    ),
    readByUserIds: safeParseJson<string[]>(row.read_by_json, []),
    createdAt: String(row.created_at),
  }));
}

export function upsertPersistedNotification(record: PlatformNotificationRecord): void {
  const now = new Date().toISOString();
  withNotificationSqlite((db) => {
    db.prepare(
      `INSERT INTO platform_notifications (
         id, idempotency_key, recipient_user_id, recipient_tenant_id, recipient_tenant_slug,
         recipient_role_scope, preferred_locale, category, priority, title_en, title_ar,
         body_en, body_ar, deep_link, operation_id, actor_user_id, source_json,
         channels_json, deliveries_json, read_by_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         deliveries_json = excluded.deliveries_json,
         read_by_json = excluded.read_by_json,
         source_json = excluded.source_json,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.idempotencyKey || null,
      record.recipientUserId || null,
      record.recipientTenantId || null,
      record.recipientTenantSlug || null,
      record.recipientRoleScope || 'ALL',
      record.preferredLocale || null,
      record.category,
      record.priority,
      record.titleEn,
      record.titleAr,
      record.bodyEn,
      record.bodyAr,
      record.deepLink,
      record.operationId || null,
      record.actorUserId || null,
      record.source ? JSON.stringify(record.source) : null,
      JSON.stringify(record.channelsDispatched || ['IN_APP']),
      record.channelDeliveries ? JSON.stringify(record.channelDeliveries) : null,
      JSON.stringify(record.readByUserIds || []),
      record.createdAt,
      now
    );
  });
}

export function updatePersistedNotificationReadBy(id: string, readByUserIds: string[]): void {
  const now = new Date().toISOString();
  withNotificationSqlite((db) => {
    db.prepare(
      `UPDATE platform_notifications SET read_by_json = ?, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(readByUserIds), now, id);
  });
}

export function updatePersistedNotificationDeliveries(
  id: string,
  deliveries: NotificationChannelDelivery[]
): void {
  const now = new Date().toISOString();
  withNotificationSqlite((db) => {
    db.prepare(
      `UPDATE platform_notifications SET deliveries_json = ?, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(deliveries), now, id);
  });
}

export function deletePersistedNotificationById(id: string): void {
  withNotificationSqlite((db) => {
    db.prepare(`DELETE FROM notification_dispatch_logs WHERE notification_id = ?`).run(id);
    db.prepare(`DELETE FROM platform_notifications WHERE id = ?`).run(id);
  });
}

export function loadPersistedDispatchLogs(limit = 200): OmnichannelDispatchLog[] {
  const rows = withNotificationSqlite((db) =>
    db
      .prepare(
        `SELECT id, notification_id, channel, direction, provider, status, destination,
                operation_id, recipient_user_id, recipient_tenant_slug, template_type,
                subject_en, subject_ar, body_preview_en, body_preview_ar,
                external_message_id, error_detail, created_at
         FROM notification_dispatch_logs
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(limit)
  ) as Array<Record<string, unknown>> | null;

  if (!rows) return [];
  return rows.map((row) => ({
    id: String(row.id),
    notificationId: row.notification_id ? String(row.notification_id) : undefined,
    channel: String(row.channel) as OmnichannelDispatchLog['channel'],
    direction: String(row.direction) as OmnichannelDispatchLog['direction'],
    provider: String(row.provider) as OmnichannelDispatchLog['provider'],
    status: String(row.status) as OmnichannelDispatchLog['status'],
    destination: String(row.destination),
    operationId: row.operation_id ? String(row.operation_id) : undefined,
    recipientUserId: row.recipient_user_id ? String(row.recipient_user_id) : undefined,
    recipientTenantSlug: row.recipient_tenant_slug ? String(row.recipient_tenant_slug) : undefined,
    templateType: row.template_type ? String(row.template_type) : undefined,
    subjectEn: row.subject_en ? String(row.subject_en) : undefined,
    subjectAr: row.subject_ar ? String(row.subject_ar) : undefined,
    bodyPreviewEn: String(row.body_preview_en || ''),
    bodyPreviewAr: String(row.body_preview_ar || ''),
    externalMessageId: row.external_message_id ? String(row.external_message_id) : undefined,
    errorDetail: row.error_detail ? String(row.error_detail) : undefined,
    createdAt: String(row.created_at),
  }));
}

export function upsertPersistedDispatchLog(entry: OmnichannelDispatchLog): void {
  const now = new Date().toISOString();
  withNotificationSqlite((db) => {
    db.prepare(
      `INSERT INTO notification_dispatch_logs (
         id, notification_id, channel, direction, provider, status, destination,
         operation_id, recipient_user_id, recipient_tenant_slug, template_type,
         subject_en, subject_ar, body_preview_en, body_preview_ar,
         external_message_id, error_detail, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         external_message_id = COALESCE(excluded.external_message_id, notification_dispatch_logs.external_message_id),
         error_detail = excluded.error_detail,
         updated_at = excluded.updated_at`
    ).run(
      entry.id,
      entry.notificationId || null,
      entry.channel,
      entry.direction,
      entry.provider,
      entry.status,
      entry.destination,
      entry.operationId || null,
      entry.recipientUserId || null,
      entry.recipientTenantSlug || null,
      entry.templateType || null,
      entry.subjectEn || null,
      entry.subjectAr || null,
      entry.bodyPreviewEn,
      entry.bodyPreviewAr,
      entry.externalMessageId || null,
      entry.errorDetail || null,
      entry.createdAt,
      now
    );
  });
}

export function updatePersistedDispatchLogStatusByExternalId(
  externalMessageId: string,
  status: OmnichannelDispatchLog['status'],
  errorDetail?: string
): { notificationId?: string } | null {
  const now = new Date().toISOString();
  return withNotificationSqlite((db) => {
    const existing = db
      .prepare(
        `SELECT id, notification_id FROM notification_dispatch_logs WHERE external_message_id = ? LIMIT 1`
      )
      .get(externalMessageId) as { id?: string; notification_id?: string | null } | undefined;
    if (!existing?.id) return null;
    db.prepare(
      `UPDATE notification_dispatch_logs SET status = ?, error_detail = COALESCE(?, error_detail), updated_at = ? WHERE id = ?`
    ).run(status, errorDetail || null, now, existing.id);
    return { notificationId: existing.notification_id || undefined };
  });
}
