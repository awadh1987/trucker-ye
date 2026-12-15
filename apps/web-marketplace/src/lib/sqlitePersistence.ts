import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivePortalRole,
  CurrencyCode,
  TenantBrandingConfig,
  TenantType,
} from '@trucker-os/shared-contracts';

export interface SqliteTenantRow {
  id: string;
  slug: string;
  name_en: string;
  name_ar: string;
  tenant_type: string;
  commercial_registration_no: string | null;
  default_currency: string;
  default_locale: string;
  kyc_verified: number | boolean;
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
  current_latitude: number | null;
  current_longitude: number | null;
  last_gps_ping_at: string | null;
  carrier_slug: string;
  carrier_name_en: string;
  carrier_name_ar: string;
  driver_name_ar: string | null;
  driver_name_en: string | null;
  driver_phone: string | null;
  license_number: string | null;
}

export interface SqliteSnapshot {
  loadedAt: number;
  tenants: SqliteTenantRow[];
  users: SqliteUserRow[];
  drivers: SqliteDriverRow[];
  trucks: SqliteTruckRow[];
}

interface SqliteModuleLike {
  DatabaseSync: new (
    filename: string,
    options?: { readOnly?: boolean }
  ) => {
    prepare: (sql: string) => { all: () => unknown[] };
    close: () => void;
  };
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
        `SELECT id, slug, name_en, name_ar, tenant_type, commercial_registration_no,
                default_currency, default_locale, kyc_verified, is_active, branding_config
         FROM tenants
         WHERE is_active = 1
         ORDER BY created_at ASC`
      )
      .all() as SqliteTenantRow[];

    // Explicitly excludes password_hash and sensitive credential fields.
    const users = db
      .prepare(
        `SELECT u.id, u.tenant_id, u.email, u.phone_e164, u.full_name_en, u.full_name_ar,
                u.role, u.preferred_locale, u.preferred_currency, u.is_active,
                t.slug AS tenant_slug, t.name_en AS tenant_name_en, t.name_ar AS tenant_name_ar,
                t.tenant_type AS tenant_type, t.kyc_verified AS tenant_kyc_verified
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
         WHERE u.is_active = 1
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

    const snapshot: SqliteSnapshot = {
      loadedAt: Date.now(),
      tenants,
      users,
      drivers,
      trucks,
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
      availableRoles: role === 'SUPER_ADMIN' ? ['ADMIN', 'SHIPPER', 'CARRIER'] : ['ADMIN'],
    };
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
  const upper = (raw || 'USD').toUpperCase();
  if (upper === 'SAR' || upper === 'YER_ADEN' || upper === 'YER_SANAA') {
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
