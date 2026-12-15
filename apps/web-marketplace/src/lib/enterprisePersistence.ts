import fs from 'node:fs';
import path from 'node:path';
import type {
  EnterprisePartnerLead,
  ShipperProcurementPolicy,
  TenantFeatureFlags,
  TenantPublicProfile,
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

export interface PersistedEnterpriseState {
  version: 1;
  updatedAt: string;
  mockDataPurged?: boolean;
  mockDataPurgedAt?: string;
  partnerLeads: EnterprisePartnerLead[];
  tenants: Record<string, TenantPublicProfile>;
  tenantGovernance: Record<string, PersistedTenantGovernance>;
  shipperPolicies: Record<string, Partial<ShipperProcurementPolicy>>;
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
    };
  } catch {
    return createEmptyState();
  }
}

export function saveEnterpriseState(
  mutator: (state: PersistedEnterpriseState) => void
): PersistedEnterpriseState {
  const state = loadEnterpriseState();
  mutator(state);
  state.updatedAt = new Date().toISOString();

  const filePath = getStateFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o644,
  });
  fs.renameSync(tmpPath, filePath);
  return state;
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
