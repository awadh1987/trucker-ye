import fs from 'node:fs';
import path from 'node:path';
import type {
  EnterprisePartnerLead,
  ShipperProcurementPolicy,
  TenantFeatureFlags,
  TenantPublicProfile,
  TruckPricingProfile,
  TruckRichProfile,
} from '@trucker-os/shared-contracts';

export const TRUCKER_YE_BRAND_DEFAULTS = {
  surface_color: '#0F172A',
  primary_color: '#F59E0B',
  accent_color: '#10B981',
  font_display: 'Cairo',
  font_body: 'IBM Plex Sans Arabic',
} as const;

export interface PersistedTenantGovernance {
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_KYB';
  creditLimitCents: number;
  featureFlags: TenantFeatureFlags;
}

export interface PersistedTruckClaim {
  truckId: string;
  plate: string;
  tenantSlug: string;
  tenantNameEn: string;
  tenantNameAr: string;
  ownerEmail: string;
  ownerPhone: string;
  claimedByUserId: string;
  claimedAt: string;
  claimedByRole: string;
}

export interface PersistedTruckProfileOverride {
  truckId: string;
  model?: string;
  plate?: string;
  type?: string;
  payloadKg?: number;
  driver?: string;
  license?: string;
  rate?: number;
  perKmRateCents?: number;
  status?: string;
  gcc_cross_border_approved?: boolean;
  has_reefer_unit?: boolean;
  pricingProfile?: TruckPricingProfile;
  richProfile?: TruckRichProfile;
  archived?: boolean;
  archivedAt?: string;
  updatedAt: string;
}

export interface PersistedEnterpriseState {
  version: 1;
  updatedAt: string;
  mockDataPurged?: boolean;
  mockDataPurgedAt?: string;
  partnerLeads: EnterprisePartnerLead[];
  tenants: Record<string, TenantPublicProfile>;
  tenantGovernance: Record<string, PersistedTenantGovernance>;
  shipperPolicies: Record<string, Partial<ShipperProcurementPolicy>>;
  truckOwnershipClaims?: Record<string, PersistedTruckClaim>;
  truckProfiles?: Record<string, PersistedTruckProfileOverride>;
  deletedTruckIds?: string[];
}

function getStateFilePath(): string {
  return (
    process.env.TRUCKER_ENTERPRISE_STATE_PATH?.trim() ||
    '/srv/trucker-ye/data/enterprise_state.json'
  );
}

function createEmptyState(): PersistedEnterpriseState {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    partnerLeads: [],
    tenants: {},
    tenantGovernance: {},
    shipperPolicies: {},
    truckOwnershipClaims: {},
    truckProfiles: {},
    deletedTruckIds: [],
  };
}

export function loadEnterpriseState(): PersistedEnterpriseState {
  const filePath = getStateFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      return createEmptyState();
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) {
      return createEmptyState();
    }
    const parsed = JSON.parse(raw) as Partial<PersistedEnterpriseState>;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      mockDataPurged: Boolean(parsed.mockDataPurged),
      mockDataPurgedAt: typeof parsed.mockDataPurgedAt === 'string' ? parsed.mockDataPurgedAt : undefined,
      partnerLeads: Array.isArray(parsed.partnerLeads) ? parsed.partnerLeads : [],
      tenants: parsed.tenants && typeof parsed.tenants === 'object' ? parsed.tenants : {},
      tenantGovernance:
        parsed.tenantGovernance && typeof parsed.tenantGovernance === 'object'
          ? parsed.tenantGovernance
          : {},
      shipperPolicies:
        parsed.shipperPolicies && typeof parsed.shipperPolicies === 'object'
          ? parsed.shipperPolicies
          : {},
      truckOwnershipClaims:
        parsed.truckOwnershipClaims && typeof parsed.truckOwnershipClaims === 'object'
          ? parsed.truckOwnershipClaims
          : {},
      truckProfiles:
        parsed.truckProfiles && typeof parsed.truckProfiles === 'object'
          ? parsed.truckProfiles
          : {},
      deletedTruckIds: Array.isArray(parsed.deletedTruckIds)
        ? parsed.deletedTruckIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return createEmptyState();
  }
}

function acquireStateLockSync(lockPath: string, timeoutMs = 4000): number {
  const start = Date.now();
  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
  while (true) {
    try {
      return fs.openSync(lockPath, 'wx', 0o600);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 10_000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - start >= timeoutMs) {
        throw new Error('Timed out acquiring enterprise state lock.');
      }
      Atomics.wait(sleepBuf, 0, 0, 20);
    }
  }
}

export function saveEnterpriseState(
  mutator: (state: PersistedEnterpriseState) => void
): PersistedEnterpriseState {
  const filePath = getStateFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const lockPath = `${filePath}.lock`;
  const lockFd = acquireStateLockSync(lockPath);
  try {
    const state = loadEnterpriseState();
    mutator(state);
    state.updatedAt = new Date().toISOString();

    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, filePath);
    return state;
  } finally {
    try {
      fs.closeSync(lockFd);
    } catch {}
    try {
      fs.unlinkSync(lockPath);
    } catch {}
  }
}

export function persistPartnerLead(lead: EnterprisePartnerLead): void {
  saveEnterpriseState((state) => {
    const idx = state.partnerLeads.findIndex((item) => item.id === lead.id);
    if (idx >= 0) {
      state.partnerLeads[idx] = lead;
    } else {
      state.partnerLeads.unshift(lead);
    }
  });
}

export function persistPartnerLeadStatus(
  id: string,
  status: NonNullable<EnterprisePartnerLead['status']>
): void {
  saveEnterpriseState((state) => {
    const target = state.partnerLeads.find((item) => item.id === id);
    if (target) {
      target.status = status;
      target.updatedAt = new Date().toISOString();
    }
  });
}

export function persistTenantProfile(
  tenant: TenantPublicProfile,
  governance?: PersistedTenantGovernance
): void {
  saveEnterpriseState((state) => {
    state.tenants[tenant.slug] = tenant;
    if (governance) {
      state.tenantGovernance[tenant.slug] = governance;
    }
  });
}

export function persistShipperPolicy(
  slug: string,
  policy: ShipperProcurementPolicy,
  tenant?: TenantPublicProfile
): void {
  saveEnterpriseState((state) => {
    state.shipperPolicies[slug] = policy;
    if (tenant) {
      state.tenants[slug] = tenant;
    }
  });
}

export function setMockDataPurgedFlag(purged: boolean): void {
  saveEnterpriseState((state) => {
    state.mockDataPurged = purged;
    state.mockDataPurgedAt = purged ? new Date().toISOString() : undefined;
  });
}

export function persistTruckOwnershipClaim(claim: PersistedTruckClaim): void {
  saveEnterpriseState((state) => {
    if (!state.truckOwnershipClaims) state.truckOwnershipClaims = {};
    state.truckOwnershipClaims[claim.truckId] = claim;
  });
}

export function removeTruckOwnershipClaim(truckId: string): void {
  saveEnterpriseState((state) => {
    if (state.truckOwnershipClaims && truckId in state.truckOwnershipClaims) {
      delete state.truckOwnershipClaims[truckId];
    }
  });
}

export function persistTruckProfileOverride(
  truckId: string,
  patch: Omit<PersistedTruckProfileOverride, 'truckId' | 'updatedAt'>
): PersistedTruckProfileOverride {
  const now = new Date().toISOString();
  let merged: PersistedTruckProfileOverride = {
    truckId,
    ...patch,
    updatedAt: now,
  };
  saveEnterpriseState((state) => {
    if (!state.truckProfiles) state.truckProfiles = {};
    const existing = state.truckProfiles[truckId];
    merged = {
      ...(existing || { truckId }),
      ...patch,
      richProfile:
        patch.richProfile !== undefined
          ? { ...(existing?.richProfile || {}), ...patch.richProfile }
          : existing?.richProfile,
      updatedAt: now,
    };
    state.truckProfiles[truckId] = merged;
    if (Array.isArray(state.deletedTruckIds)) {
      state.deletedTruckIds = state.deletedTruckIds.filter((id) => id !== truckId);
    }
  });
  return merged;
}

export function markTruckDeleted(truckId: string): void {
  saveEnterpriseState((state) => {
    if (!Array.isArray(state.deletedTruckIds)) state.deletedTruckIds = [];
    if (!state.deletedTruckIds.includes(truckId)) {
      state.deletedTruckIds.push(truckId);
    }
    if (state.truckProfiles && truckId in state.truckProfiles) {
      delete state.truckProfiles[truckId];
    }
    if (state.truckOwnershipClaims && truckId in state.truckOwnershipClaims) {
      delete state.truckOwnershipClaims[truckId];
    }
  });
}
