'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Archive,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Database,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Gavel,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Lock,
  MessageSquare,
  Moon,
  Package,
  Palette,
  Plus,
  Save,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  Wallet,
  X,
} from 'lucide-react';
import {
  getTenantCapabilityProfile,
  getTenantRoleOptionsForType,
  isTabEnabledForTenant,
  isTenantKybApproved,
  PAYMENT_METHOD_CATALOG,
  resolveFieldPlaceholders,
  resolveTenantBillingFinanceProfile,
  resolveViewerPersona,
  resolveWorkspaceActionCapabilities,
  TRUCK_REGISTRATION_PRICING_MODELS,
  USER_ROLE_CLASS_BADGES,
  VIEWER_PERSONA_PROFILES,
  type CargoManifestLine,
  type EquipmentUnitAllocation,
  type PricingRateLine,
  type ShipmentSummary,
  type TenantDbRoutingPublic,
  type TenantKybDossier,
  type TenantPublicProfile,
  type TruckPricingProfile,
  type TruckRegistrationPricingModel,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import type { PgTenantClientRequestRow, PgTenantUserRow } from '../lib/pgPlatformBridge';
import {
  exportMultiSheetExcel,
  exportRowsToPrintablePdf,
} from '../lib/excelPdfToolkit';
import { useTrucker } from '../context/TruckerContext';
import { AccountingEscrowLedgerPanel } from './AccountingEscrowLedgerPanel';
import { EquipmentSelect } from './EquipmentSelect';
import { FleetUpgradeGateModal } from './FleetUpgradeGateModal';
import { HoverHierarchySidebar } from './HoverHierarchySidebar';
import { ManifestAndRateCardBuilder } from './ManifestAndRateCardBuilder';
import { MultimodalUngmControlPanel } from './MultimodalUngmControlPanel';
import { ObsidianSelect } from './ObsidianSelect';
import { OperationCommunicationHub } from './OperationCommunicationHub';
import { PartyWorkspaceNav, type PartyWorkspaceTabId } from './PartyWorkspaceNav';
import { PaymentLifecycleModal } from './PaymentLifecycleModal';
import { ProcurementSupplyChainConsole } from './ProcurementSupplyChainConsole';
import { ScopedChatAndSolverPanel } from './ScopedChatAndSolverPanel';
import { TenantKybVerificationPanel } from './TenantKybVerificationPanel';
import { TenantStandaloneShell } from './TenantStandaloneShell';
import { TendersPortalConsole } from './TendersPortalConsole';
import { TruckControlPanelModal } from './TruckControlPanelModal';
import { VoiceCopilotControlPanel } from './VoiceCopilotControlPanel';

interface WorkspaceTruckItem extends TruckUnitSummary {
  is_public_listed?: boolean;
}

interface TenantOperationsWorkspaceProps {
  tenant: TenantPublicProfile;
  trucks: WorkspaceTruckItem[];
  shipments: ShipmentSummary[];
  clientRequests: PgTenantClientRequestRow[];
  tenantUsers: PgTenantUserRow[];
  initialKybDossier?: TenantKybDossier | null;
  truckQuota?: {
    tierCode: string;
    tierNameEn: string;
    tierNameAr: string;
    isFreeTier: boolean;
    maxActiveTrucks: number;
    upgradeUrl: string;
  };
  initialTab?: string;
  dbRouting: TenantDbRoutingPublic | null;
  isolatedDbName?: string | null;
  supportPhone?: string;
}

type WorkspaceTab = PartyWorkspaceTabId;

function normalizeInitialWorkspaceTab(raw?: string): WorkspaceTab {
  const key = (raw || '').trim().toUpperCase();
  if (key === 'OVERVIEW' || key === 'HOME' || key === 'DASHBOARD') return 'OVERVIEW';
  if (key === 'FLEET' || key === 'TRUCKS') return 'FLEET';
  if (key === 'TENDERS' || key === 'TENDER' || key === 'BIDDING_WORKBENCH' || key === 'UN_NGO_CONTROL' || key === 'MANAGE_TENDERS') {
    return 'TENDERS';
  }
  if (key === 'PROCUREMENT' || key === 'RFQ' || key === 'REQUISITIONS' || key === 'QUOTES_RFQ' || key === 'FULFILLMENT') {
    return 'PROCUREMENT';
  }
  if (key === 'VAULT' || key === 'QUALIFICATION' || key === 'BILLING') return 'VAULT';
  if (key === 'MULTIMODAL' || key === 'SEA' || key === 'AIR' || key === 'EXEMPTIONS') return 'MULTIMODAL';
  if (key === 'USERS' || key === 'DRIVERS') return 'USERS';
  if (key === 'OPERATIONS' || key === 'SHIPMENTS' || key === 'REQUESTS') return 'OPERATIONS';
  if (key === 'KYB' || key === 'VERIFICATION' || key === 'LEGAL') return 'KYB';
  if (key === 'CHAT' || key === 'COMMS') return 'CHAT';
  if (key === 'BRANDING' || key === 'ORGANIZATION' || key === 'SETTINGS') return 'BRANDING';
  return 'OVERVIEW';
}

export function TenantOperationsWorkspace({
  tenant: initialTenant,
  trucks: initialTrucks,
  shipments: initialShipments,
  clientRequests: initialRequests,
  tenantUsers: initialUsers,
  initialKybDossier = null,
  truckQuota = {
    tierCode: 'STARTER_FREE',
    tierNameEn: 'Starter / Free Marketplace',
    tierNameAr: 'الباقة الأساسية المجانية',
    isFreeTier: true,
    maxActiveTrucks: 1,
    upgradeUrl: 'https://trucker-ye.online/account?tab=billing&upgrade=fleet',
  },
  initialTab,
  dbRouting,
  isolatedDbName,
  supportPhone,
}: TenantOperationsWorkspaceProps) {
  const { t, locale, user, formatMoney, authFetch, isStandaloneTenantHost, theme, setTheme } = useTrucker();
  const [tenant, setTenant] = useState<TenantPublicProfile>(initialTenant);
  const [rawActiveTab, setActiveTab] = useState<WorkspaceTab>(() =>
    normalizeInitialWorkspaceTab(initialTab)
  );
  const [sidebarOpenSignal, setSidebarOpenSignal] = useState(0);
  const [sidebarPinned, setSidebarPinned] = useState(false);

  const selectTab = (nextTab: WorkspaceTab) => {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('section', nextTab.toLowerCase());
        url.searchParams.delete('tab');
        window.history.replaceState({}, '', url.toString());
      } catch {
        // Ignore history state updates in restricted frames
      }
    }
  };

  // Phase 12 Multi-Unit Manifest & Rate Card workspace draft state
  const [wsEquipmentUnits, setWsEquipmentUnits] = useState<EquipmentUnitAllocation[]>([
    { equipment_code: '40RF', group: 'SEA_CONTAINER', quantity: 1 },
  ]);
  const [wsCargoLines, setWsCargoLines] = useState<CargoManifestLine[]>([]);
  const [wsPricingLines, setWsPricingLines] = useState<PricingRateLine[]>([]);

  // Trucks & Control Panel state
  const [trucks, setTrucks] = useState<WorkspaceTruckItem[]>(initialTrucks);
  const [selectedTruck, setSelectedTruck] = useState<WorkspaceTruckItem | null>(null);
  const [showRegisterTruckModal, setShowRegisterTruckModal] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [fleetFeedback, setFleetFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Register New Truck form state (Multi-Option Pricing Model + Universal OTHER Custom Entry)
  const [newPlate, setNewPlate] = useState('');
  const [newModel, setNewModel] = useState('');
  const [newTruckType, setNewTruckType] = useState('FLATBED_12M');
  const [newCustomEquipmentLabel, setNewCustomEquipmentLabel] = useState('');
  const [newPayloadKg, setNewPayloadKg] = useState('30000');
  const [newPricingModel, setNewPricingModel] = useState<TruckRegistrationPricingModel>('DAILY_RATE');
  const [newCustomPricingLabel, setNewCustomPricingLabel] = useState('');
  const [newCustomRateUnit, setNewCustomRateUnit] = useState('');
  const [newPrimaryRateUsd, setNewPrimaryRateUsd] = useState('450');
  const [newDailyUsd, setNewDailyUsd] = useState('450');
  const [newPerKmUsd, setNewPerKmUsd] = useState('2.2');
  const [newLaneOrigin, setNewLaneOrigin] = useState('');
  const [newLaneDestination, setNewLaneDestination] = useState('');
  const [newVin, setNewVin] = useState('');
  const [newDriverName, setNewDriverName] = useState('');
  const [newDriverPhone, setNewDriverPhone] = useState(supportPhone || '');
  const [newGccApproved, setNewGccApproved] = useState(true);
  const [newUnNgoCertified, setNewUnNgoCertified] = useState(false);
  const [registeringTruck, setRegisteringTruck] = useState(false);

  // Users & Drivers state
  const [tenantUsers, setTenantUsers] = useState<PgTenantUserRow[]>(initialUsers);
  const [userFeedback, setUserFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [userBusy, setUserBusy] = useState<string | null>(null);
  const [newUserNameAr, setNewUserNameAr] = useState('');
  const [newUserNameEn, setNewUserNameEn] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserRole, setNewUserRole] = useState<string>(() => {
    const opts = getTenantRoleOptionsForType(initialTenant.tenant_type);
    return opts[0]?.value || 'DISPATCHER';
  });
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserTruckPlate, setNewUserTruckPlate] = useState('');
  const [resetPwUserId, setResetPwUserId] = useState<string | null>(null);
  const [resetPwDraft, setResetPwDraft] = useState('');

  // Client Requests & Shipments/ePOD state
  const [clientRequests, setClientRequests] = useState<PgTenantClientRequestRow[]>(initialRequests);
  const [shipments, setShipments] = useState<ShipmentSummary[]>(initialShipments);
  const [procurementFocusSignal, setProcurementFocusSignal] = useState(0);
  const [paymentModalOp, setPaymentModalOp] = useState<{ id: string; ref: string } | null>(null);
  const [opsFeedback, setOpsFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [epodRef, setEpodRef] = useState('');
  const [epodVoucherNo, setEpodVoucherNo] = useState('');
  const [epodAmountUsd, setEpodAmountUsd] = useState('');
  const [epodNote, setEpodNote] = useState('');
  const [epodBusy, setEpodBusy] = useState(false);

  // Organization & Branding state
  const [orgNameEn, setOrgNameEn] = useState(tenant.name_en);
  const [orgNameAr, setOrgNameAr] = useState(tenant.name_ar);
  const [orgTaglineEn, setOrgTaglineEn] = useState(tenant.branding?.tagline_en || '');
  const [orgTaglineAr, setOrgTaglineAr] = useState(tenant.branding?.tagline_ar || '');
  const [orgPhone, setOrgPhone] = useState(supportPhone || tenant.contact_phone || '');
  const [orgEmail, setOrgEmail] = useState(tenant.contact_email || '');
  const [orgPrimaryColor, setOrgPrimaryColor] = useState(tenant.branding?.primary_color || '#d97706');
  const [orgAccentColor, setOrgAccentColor] = useState(tenant.branding?.accent_color || '#10b981');
  const [orgLogoUrl, setOrgLogoUrl] = useState(tenant.branding?.logo_url || '');
  const [orgCorridorsEn, setOrgCorridorsEn] = useState((tenant.corridors_en || []).join(', '));
  const [orgCorridorsAr, setOrgCorridorsAr] = useState((tenant.corridors_ar || []).join('، '));
  const [savingOrg, setSavingOrg] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [orgFeedback, setOrgFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const primaryColor = orgPrimaryColor || '#d97706';
  const accentColor = orgAccentColor || '#10b981';
  const subdomainOrigin = `https://${tenant.subdomain || tenant.slug}.trucker-ye.online`;
  const roleLabel = user?.role || user?.active_role || 'TENANT_OPERATOR';
  const dbNameDisplay =
    isolatedDbName || dbRouting?.isolated_db_path || `trucker_tenant_${tenant.slug.replace(/-/g, '_')}`;

  // UN/NGO >= 5 Certified Trucks Eligibility Meter & Free-Tier 1-Truck Cap
  const activeTrucks = useMemo(() => trucks.filter((tr) => !tr.archived), [trucks]);
  const isTruckQuotaReached =
    truckQuota.maxActiveTrucks !== -1 && activeTrucks.length >= truckQuota.maxActiveTrucks;

  const openAddTruckOrUpgrade = () => {
    if (!capability.showsFleetWidgets || !userAccess.canMutateFleet) return;
    setActiveTab('FLEET');
    if (isTruckQuotaReached) {
      if (userAccess.canSeeFleetUpgradeModal) {
        setShowUpgradeModal(true);
      }
    } else {
      setShowRegisterTruckModal(true);
    }
  };
  const certifiedTrucksCount = useMemo(
    () =>
      activeTrucks.filter(
        (tr) => tr.richProfile?.un_ngo_certified || tr.gcc_cross_border_approved || tr.richProfile?.roadworthy_verified
      ).length,
    [activeTrucks]
  );
  const unNgoProgressPct = Math.min(100, Math.round((certifiedTrucksCount / 5) * 100));

  const handleToggleMarketPublish = async (tr: WorkspaceTruckItem) => {
    const nextState = !Boolean(tr.is_public_listed);
    setTogglingId(tr.id);
    setFleetFeedback(null);
    try {
      const res = await authFetch('/v2/tenant-portal/marketplace-publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          truck_id: tr.id,
          plate: tr.plate,
          is_public_listed: nextState,
        }),
      });
      if (res.ok) {
        setTrucks((prev) =>
          prev.map((item) => (item.id === tr.id ? { ...item, is_public_listed: nextState } : item))
        );
        setFleetFeedback({
          kind: 'ok',
          text: nextState
            ? t(
              `Unit ${tr.plate} is now published to the public trucker-ye.online/market exchange.`,
              `تم نشر الشاحنة ${tr.plate} في سوق trucker-ye.online/market العام.`
            )
            : t(
              `Unit ${tr.plate} is now private to ${tenant.slug}.trucker-ye.online only.`,
              `أصبحت الشاحنة ${tr.plate} خاصة ببوابة ${tenant.slug}.trucker-ye.online فقط.`
            ),
        });
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleRegisterTruck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capability.showsFleetWidgets || !userAccess.canMutateFleet) {
      setFleetFeedback({
        kind: 'err',
        text: t(
          'Forbidden: Your organization type or role is not permitted to register commercial trucks.',
          'غير مصرح: فئة مؤسستك أو صلاحيتك الحالية لا تسمح بتسجيل الشاحنات.'
        ),
      });
      return;
    }
    setRegisteringTruck(true);
    setFleetFeedback(null);
    try {
      const selectedModelSpec =
        TRUCK_REGISTRATION_PRICING_MODELS.find((m) => m.code === newPricingModel) ||
        TRUCK_REGISTRATION_PRICING_MODELS[0];
      const parsedPrimaryRate = Number(newPrimaryRateUsd) || 0;
      const parsedDailyUsd = Number(newDailyUsd) || 450;
      const parsedPerKmUsd = Number(newPerKmUsd) || 2.2;
      const pricingProfilePayload: Partial<TruckPricingProfile> = {
        pricing_mode: selectedModelSpec.canonicalMode,
        pricing_model: newPricingModel,
        currency: 'USD',
        daily_charter_rate: newPricingModel === 'DAILY_RATE' ? parsedDailyUsd : parsedDailyUsd || undefined,
        rate_per_km: parsedPerKmUsd > 0 ? parsedPerKmUsd : undefined,
        rate_per_load:
          newPricingModel === 'PER_TRIP' || newPricingModel === 'CHARTER_LUMP_SUM'
            ? parsedPrimaryRate || parsedDailyUsd
            : undefined,
        charter_lump_sum_rate:
          newPricingModel === 'CHARTER_LUMP_SUM' ? parsedPrimaryRate || parsedDailyUsd : undefined,
        rate_per_mt: newPricingModel === 'PER_MT' ? parsedPrimaryRate || 28 : undefined,
        rate_per_cbm: newPricingModel === 'PER_CBM' ? parsedPrimaryRate || 19 : undefined,
        rate_per_pallet: newPricingModel === 'PER_PALLET' ? parsedPrimaryRate || 34 : undefined,
        hourly_standby_rate: newPricingModel === 'HOURLY_STANDBY' ? parsedPrimaryRate || 35 : undefined,
        corridor_tariffs:
          newPricingModel === 'PER_LANE' && newLaneOrigin.trim() && newLaneDestination.trim()
            ? [
              {
                origin: newLaneOrigin.trim(),
                destination: newLaneDestination.trim(),
                price: parsedPrimaryRate || 950,
                currency: 'USD',
              },
            ]
            : undefined,
        custom_pricing_label:
          newPricingModel === 'OTHER' ? newCustomPricingLabel.trim() || undefined : undefined,
        custom_rate_unit:
          newPricingModel === 'OTHER' ? newCustomRateUnit.trim() || undefined : undefined,
        custom_rate_amount:
          newPricingModel === 'OTHER' && parsedPrimaryRate > 0 ? parsedPrimaryRate : undefined,
        negotiable: newPricingModel === 'NEGOTIABLE' || newPricingModel === 'OTHER',
        fuel_included: true,
        driver_included: true,
        border_fees_included: false,
      };
      const res = await authFetch('/v2/fleet/register-driver-and-truck', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({
          plate_number: newPlate.trim().toUpperCase(),
          make_model: newModel.trim(),
          truck_type: newTruckType,
          custom_equipment_label:
            newTruckType === 'OTHER' ? newCustomEquipmentLabel.trim() || undefined : undefined,
          payload_capacity_kg: Number(newPayloadKg) || 30000,
          pricing_model: newPricingModel,
          custom_pricing_label:
            newPricingModel === 'OTHER' ? newCustomPricingLabel.trim() || undefined : undefined,
          custom_rate_unit:
            newPricingModel === 'OTHER' ? newCustomRateUnit.trim() || undefined : undefined,
          pricing_profile: pricingProfilePayload,
          daily_rental_rate_usd: parsedDailyUsd,
          per_km_rate_usd: parsedPerKmUsd,
          driver_name_ar: newDriverName.trim() || user?.full_name_ar || tenant.name_ar,
          driver_name_en: newDriverName.trim() || user?.full_name_en || tenant.name_en,
          phone_e164: newDriverPhone.trim() || orgPhone,
          gcc_cross_border_approved: newGccApproved,
          is_public_listed: false,
          rich_profile: {
            vin_or_chassis: newVin.trim().toUpperCase() || undefined,
            custom_equipment_label:
              newTruckType === 'OTHER' ? newCustomEquipmentLabel.trim() || undefined : undefined,
            un_ngo_certified: newUnNgoCertified,
            roadworthy_verified: true,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if ((data?.code === 'FREE_PLAN_TRUCK_LIMIT_REACHED' || res.status === 402) && userAccess.canSeeFleetUpgradeModal) {
          setShowRegisterTruckModal(false);
          setShowUpgradeModal(true);
        }
        setFleetFeedback({
          kind: 'err',
          text:
            locale === 'ar'
              ? data?.detail_ar || data?.detail || 'تعذر تسجيل الشاحنة.'
              : data?.detail || 'Could not register truck.',
        });
        return;
      }
      setTrucks((prev) => [{ ...data, is_public_listed: false }, ...prev]);
      setNewPlate('');
      setNewModel('');
      setNewCustomEquipmentLabel('');
      setNewCustomPricingLabel('');
      setNewCustomRateUnit('');
      setNewLaneOrigin('');
      setNewLaneDestination('');
      setNewVin('');
      setShowRegisterTruckModal(false);
      setFleetFeedback({
        kind: 'ok',
        text: t(
          `Truck ${data.plate} registered inside ${dbNameDisplay}.`,
          `تم تسجيل الشاحنة ${data.plate} داخل قاعدة المؤسسة المعزولة ${dbNameDisplay}.`
        ),
      });
    } catch {
      setFleetFeedback({
        kind: 'err',
        text: t('Network error while registering truck.', 'خطأ في الاتصال أثناء تسجيل الشاحنة.'),
      });
    } finally {
      setRegisteringTruck(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserBusy('create');
    setUserFeedback(null);
    try {
      const res = await authFetch('/v2/tenant-portal/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          full_name_ar: newUserNameAr.trim(),
          full_name_en: (newUserNameEn || newUserNameAr).trim(),
          email: newUserEmail.trim().toLowerCase(),
          phone: newUserPhone.trim(),
          role: newUserRole,
          password: newUserPassword,
          assigned_truck_plate: newUserTruckPlate || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUserFeedback({
          kind: 'err',
          text: data?.detail || t('Failed to create tenant user.', 'تعذر إنشاء حساب المستخدم.'),
        });
        return;
      }
      if (data.user) {
        setTenantUsers((prev) => [...prev, data.user]);
      }
      setNewUserNameAr('');
      setNewUserNameEn('');
      setNewUserEmail('');
      setNewUserPhone('');
      setNewUserPassword('');
      setNewUserTruckPlate('');
      setUserFeedback({
        kind: 'ok',
        text: t('Tenant user/driver created in isolated DB.', 'تم إنشاء المستخدم/السائق بنجاح في قاعدة المؤسسة المعزولة.'),
      });
    } finally {
      setUserBusy(null);
    }
  };

  const handleUpdateUser = async (
    target: PgTenantUserRow,
    patch: { role?: string; is_active?: boolean; new_password?: string; assigned_truck_plate?: string }
  ) => {
    setUserBusy(target.id);
    setUserFeedback(null);
    try {
      const res = await authFetch('/v2/tenant-portal/users/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          user_id: target.id,
          email: target.email,
          ...patch,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUserFeedback({ kind: 'err', text: data?.detail || t('Update failed.', 'فشل التحديث.') });
        return;
      }
      setTenantUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? {
              ...u,
              role: patch.role ?? u.role,
              is_active: patch.is_active !== undefined ? patch.is_active : u.is_active,
              assigned_truck_plate:
                patch.assigned_truck_plate !== undefined
                  ? patch.assigned_truck_plate || null
                  : u.assigned_truck_plate,
            }
            : u
        )
      );
      if (patch.new_password) {
        setResetPwUserId(null);
        setResetPwDraft('');
      }
      setUserFeedback({
        kind: 'ok',
        text: t(`Updated ${target.email} successfully.`, `تم تحديث حساب ${target.email} بنجاح.`),
      });
    } finally {
      setUserBusy(null);
    }
  };

  const handleDeleteUser = async (target: PgTenantUserRow) => {
    setUserBusy(target.id);
    setUserFeedback(null);
    try {
      const res = await authFetch('/v2/tenant-portal/users/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({ tenant_slug: tenant.slug, user_id: target.id, email: target.email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUserFeedback({ kind: 'err', text: data?.detail || t('Delete failed.', 'تعذر الحذف.') });
        return;
      }
      setTenantUsers((prev) => prev.filter((u) => u.id !== target.id));
      setUserFeedback({
        kind: 'ok',
        text: t(`Removed ${target.email} from tenant workspace.`, `تم إزالة ${target.email} من مساحة المؤسسة.`),
      });
    } finally {
      setUserBusy(null);
    }
  };

  const handleClientRequestAction = async (refCode: string, statusNext: string) => {
    setOpsFeedback(null);
    const res = await authFetch('/v2/tenant-portal/client-request/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
      body: JSON.stringify({
        tenant_slug: tenant.slug,
        reference_code: refCode,
        status: statusNext,
      }),
    });
    if (res.ok) {
      setClientRequests((prev) =>
        prev.map((item) => (item.reference_code === refCode ? { ...item, status: statusNext } : item))
      );
      setOpsFeedback({
        kind: 'ok',
        text: t(
          `Request ${refCode} updated to ${statusNext}.`,
          `تم تحديث حالة الطلب ${refCode} إلى ${statusNext}.`
        ),
      });
    }
  };

  const handleRecordEpod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!epodRef.trim()) return;
    setEpodBusy(true);
    setOpsFeedback(null);
    try {
      const res = await authFetch('/v2/tenant-portal/shipment-epod', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          reference_code: epodRef.trim().toUpperCase(),
          voucher_number: epodVoucherNo.trim() || undefined,
          amount_usd: Number(epodAmountUsd || 0),
          epod_note: epodNote.trim() || 'ePOD / سند Verified by Tenant Operations',
        }),
      });
      if (res.ok) {
        setOpsFeedback({
          kind: 'ok',
          text: t(
            `Recorded سند / ePOD verification for ${epodRef.trim().toUpperCase()}.`,
            `تم تسجيل وتوثيق السند / ePOD للمرجع ${epodRef.trim().toUpperCase()}.`
          ),
        });
        setEpodVoucherNo('');
        setEpodAmountUsd('');
        setEpodNote('');
      }
    } finally {
      setEpodBusy(false);
    }
  };

  const handleSaveOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOrg(true);
    setOrgFeedback(null);
    try {
      const corridorsEnList = orgCorridorsEn
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const corridorsArList = orgCorridorsAr
        .split(/[,،;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await authFetch('/v2/tenant-portal/organization', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          name_en: orgNameEn.trim(),
          name_ar: orgNameAr.trim(),
          tagline_en: orgTaglineEn.trim(),
          tagline_ar: orgTaglineAr.trim(),
          contact_phone: orgPhone.trim(),
          whatsapp_phone: orgPhone.trim(),
          contact_email: orgEmail.trim(),
          primary_color: orgPrimaryColor,
          accent_color: orgAccentColor,
          logo_url: orgLogoUrl.trim(),
          corridors_en: corridorsEnList,
          corridors_ar: corridorsArList,
        }),
      });
      if (res.ok) {
        setTenant((prev) => ({
          ...prev,
          name_en: orgNameEn.trim() || prev.name_en,
          name_ar: orgNameAr.trim() || prev.name_ar,
          contact_phone: orgPhone.trim() || prev.contact_phone,
          contact_email: orgEmail.trim() || prev.contact_email,
          corridors_en: corridorsEnList.length > 0 ? corridorsEnList : prev.corridors_en,
          corridors_ar: corridorsArList.length > 0 ? corridorsArList : prev.corridors_ar,
          branding: {
            ...(prev.branding || {
              primary_color: orgPrimaryColor,
              accent_color: orgAccentColor,
              logo_initials: prev.name_en.slice(0, 2).toUpperCase(),
            }),
            primary_color: orgPrimaryColor,
            accent_color: orgAccentColor,
            logo_url: orgLogoUrl.trim() || prev.branding?.logo_url,
            tagline_en: orgTaglineEn.trim(),
            tagline_ar: orgTaglineAr.trim(),
          },
        }));
        setOrgFeedback({
          kind: 'ok',
          text: t(
            'Organization profile & branding saved to isolated PostgreSQL DB.',
            'تم حفظ بيانات المؤسسة والهوية البصرية في قاعدة البيانات المعزولة.'
          ),
        });
      } else {
        setOrgFeedback({
          kind: 'err',
          text: t('Could not save organization settings.', 'تعذر حفظ إعدادات المؤسسة.'),
        });
      }
    } finally {
      setSavingOrg(false);
    }
  };

  const handleLogoUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingLogo(true);
    setOrgFeedback(null);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      fd.append('tenant_slug', tenant.slug);
      const res = await authFetch('/v2/tenant-portal/logo', {
        method: 'POST',
        headers: { 'X-Tenant-Slug': tenant.slug },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setOrgFeedback({ kind: 'err', text: data?.detail || t('Logo upload failed.', 'فشل رفع الشعار.') });
        return;
      }
      setOrgLogoUrl(data.logo_url);
      setTenant((prev) => ({
        ...prev,
        branding: {
          ...(prev.branding || {
            primary_color: orgPrimaryColor,
            accent_color: orgAccentColor,
            logo_initials: prev.name_en.slice(0, 2).toUpperCase(),
          }),
          logo_url: data.logo_url,
        },
      }));
      setOrgFeedback({
        kind: 'ok',
        text: t('Organization logo uploaded and applied.', 'تم رفع وتطبيق شعار المؤسسة بنجاح.'),
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const roleModules = [
    {
      show: true,
      href: isStandaloneTenantHost ? '/truck-portal' : `/${tenant.slug}/truck-portal`,
      en: 'Driver & Fleet Dispatch',
      ar: 'بوابة السائق وتشغيل الأسطول',
    },
    {
      show: ['SHIPPER_ADMIN', 'BROKER_AGENT', 'SUPER_ADMIN', 'PLATFORM_OPS', 'CARRIER_ADMIN'].includes(roleLabel),
      href: isStandaloneTenantHost ? '/shipper-portal' : `/${tenant.slug}/shipper-portal`,
      en: 'Shipments & Orders',
      ar: 'إدارة الشحنات والطلبات',
    },
    {
      show: ['CUSTOMS_BROKER', 'BROKER_AGENT', 'SHIPPER_ADMIN', 'CARRIER_ADMIN', 'SUPER_ADMIN', 'PLATFORM_OPS'].includes(roleLabel),
      href: isStandaloneTenantHost ? '/customs-portal' : `/${tenant.slug}/customs-portal`,
      en: 'Customs Clearance',
      ar: 'التخليص الجمركي',
    },
    {
      show: ['NGO_ADMIN', 'NGO_LOGISTICS_OFFICER', 'SUPER_ADMIN', 'PLATFORM_OPS'].includes(roleLabel),
      href: isStandaloneTenantHost ? '/ngo-portal' : `/${tenant.slug}/ngo-portal`,
      en: 'UN / NGO Humanitarian',
      ar: 'العمليات الإغاثية والمنظمات',
    },
  ].filter((m) => m.show);

  const tenantTypeUpper = String(tenant.tenant_type || user?.tenant_type || 'CARRIER').toUpperCase();
  const capability = useMemo(
    () => getTenantCapabilityProfile(tenant.tenant_type || user?.tenant_type, roleLabel),
    [tenant.tenant_type, user?.tenant_type, roleLabel]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(capability.canonicalType, roleLabel),
    [capability.canonicalType, roleLabel]
  );
  const userAccess = useMemo(
    () =>
      resolveWorkspaceActionCapabilities(
        tenant.tenant_type || user?.tenant_type,
        user?.role,
        user?.active_role
      ),
    [tenant.tenant_type, user?.tenant_type, user?.role, user?.active_role]
  );
  const scopedRoleOptions = useMemo(
    () => getTenantRoleOptionsForType(capability.canonicalType),
    [capability.canonicalType]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const fieldPlaceholders = useMemo(
    () =>
      resolveFieldPlaceholders(
        capability.canonicalType,
        viewerPersona,
        locale === 'ar',
        tenant.slug
      ),
    [capability.canonicalType, viewerPersona, locale, tenant.slug]
  );
  const isCarrierIdentity =
    capability.canonicalType === 'CARRIER_FLEET' || capability.canonicalType === 'OWNER_OPERATOR';
  const isCustomsIdentity = capability.canonicalType === 'CUSTOMS_BROKER';
  const isUnNgoIdentity = capability.canonicalType === 'UN_NGO_HUMANITARIAN';
  const activeTab: WorkspaceTab = isTabEnabledForTenant(
    rawActiveTab,
    tenant.tenant_type || user?.tenant_type,
    roleLabel
  )
    ? rawActiveTab
    : 'OVERVIEW';

  const kpiValueMap: Record<string, string | number> = {
    ACTIVE_TRUCKS: activeTrucks.length,
    TENANT_USERS: tenantUsers.length,
    CLIENT_REQUESTS: clientRequests.length,
    DB_HEALTH: dbRouting?.last_health_status || 'HEALTHY',
    ACTIVE_TENDERS: Math.max(shipments.length, clientRequests.length),
    FREIGHT_MANIFESTS: wsCargoLines.length > 0 ? wsCargoLines.length : shipments.length,
    CUSTOMS_EXEMPTIONS: isUnNgoIdentity ? Math.max(1, shipments.length) : shipments.length,
    DONOR_CARGO_BATCHES: wsCargoLines.length > 0 ? wsCargoLines.length : Math.max(shipments.length, 0),
    ACTIVE_SHIPMENTS: shipments.length,
    VESSEL_VOYAGES: shipments.length,
    CONTAINERS_BOOKED: wsEquipmentUnits.reduce((acc, u) => acc + u.quantity, 0),
    AIR_FLIGHTS_AWB: shipments.length,
    COLD_CHAIN_SLOTS: wsEquipmentUnits.reduce((acc, u) => acc + u.quantity, 0),
    CLEARANCE_FILES: clientRequests.length + shipments.length,
    WH_PALLETS_CBM: wsCargoLines.reduce((acc, l) => acc + (l.pallets || 0), 0),
    SLED_ALERTS: wsCargoLines.filter((l) => Boolean(l.sled_expiry_date)).length,
  };

  const handlePrimaryCapabilityCta = () => {
    if (userAccess.isReadOnlyViewer) return;
    if (capability.primaryCtaOpensTruckModal && capability.showsFleetWidgets) {
      openAddTruckOrUpgrade();
      return;
    }
    if (capability.canonicalType === 'SHIPPER_COMMERCIAL' && capability.primaryCtaTab === 'PROCUREMENT') {
      setProcurementFocusSignal((n) => n + 1);
    }
    selectTab(capability.primaryCtaTab as WorkspaceTab);
  };

  const allNavItems: Array<{ id: WorkspaceTab; en: string; ar: string; badge?: string }> = [
    { id: 'OVERVIEW', en: 'Overview & KYB', ar: 'نظرة عامة والتوثيق' },
    { id: 'FLEET', en: 'Fleet', ar: 'الأسطول', badge: String(trucks.length) },
    {
      id: 'USERS',
      en: capability.showsFleetWidgets ? 'Users & Drivers' : 'Users & Roles',
      ar: capability.showsFleetWidgets ? 'المستخدمون والسائقون' : 'المستخدمون والصلاحيات',
      badge: String(tenantUsers.length),
    },
    {
      id: 'OPERATIONS',
      en: isUnNgoIdentity ? 'ePOD & Aid Operations' : 'Operations & سند',
      ar: isUnNgoIdentity ? 'العمليات الإغاثية وePOD' : 'الطلبات والشحنات والسندات',
    },
    {
      id: 'MULTIMODAL',
      en:
        capability.canonicalType === 'SEA_CARRIER_LINE'
          ? 'Ocean Voyages & B/L'
          : capability.canonicalType === 'AIR_CARRIER_CARGO'
            ? 'Air Flights & e-AWB'
            : capability.canonicalType === 'CUSTOMS_BROKER'
              ? 'HS / ACD & Exemptions'
              : capability.canonicalType === 'WAREHOUSE_OPERATOR'
                ? 'Stock Manifests & SLED'
                : isUnNgoIdentity
                  ? 'Manifests & Exemptions'
                  : capability.canonicalType === 'SHIPPER_COMMERCIAL'
                    ? 'Cargo Manifests & Rates'
                    : 'Sea / Air / Land & Manifests',
      ar:
        capability.canonicalType === 'SEA_CARRIER_LINE'
          ? 'الرحلات البحرية وB/L'
          : capability.canonicalType === 'AIR_CARRIER_CARGO'
            ? 'الرحلات الجوية وe-AWB'
            : capability.canonicalType === 'CUSTOMS_BROKER'
              ? 'التخليص وHS والإعفاءات'
              : capability.canonicalType === 'WAREHOUSE_OPERATOR'
                ? 'منافيست المخزون وSLED'
                : isUnNgoIdentity
                  ? 'المنافيست والإعفاءات'
                  : capability.canonicalType === 'SHIPPER_COMMERCIAL'
                    ? 'منافيست الشحن والأسعار'
                    : 'بحري / جوي / بري والمنافيست',
    },
    {
      id: 'TENDERS',
      en: isCarrierIdentity
        ? 'Tenders & Bids'
        : isCustomsIdentity
          ? 'Tender Shipments'
          : isUnNgoIdentity
            ? 'Sealed Tenders & Convoys'
            : 'Tendering & Convoys',
      ar: isCarrierIdentity
        ? 'المناقصات والعطاءات'
        : isCustomsIdentity
          ? 'شحنات المناقصات'
          : isUnNgoIdentity
            ? 'المناقصات المختومة والقوافل'
            : 'المناقصات والقوافل',
      badge: capability.showsMultiTruckDispatch && isCarrierIdentity ? `${certifiedTrucksCount}/5` : undefined,
    },
    {
      id: 'PROCUREMENT',
      en: isCarrierIdentity
        ? 'RFQs & Transport Orders'
        : isCustomsIdentity
          ? 'Customs & 3PL RFQs'
          : 'Procurement (PR→PO→GRN)',
      ar: isCarrierIdentity
        ? 'طلبات العروض وأوامر النقل'
        : isCustomsIdentity
          ? 'عروض التخليص و3PL'
          : 'المشتريات وسلسلة الإمداد',
    },
    { id: 'VAULT', en: 'Finance, Vault & Billing', ar: 'المالية، الخزنة والفوترة' },
    { id: 'KYB', en: 'KYB & Legal Docs', ar: 'التوثيق القانوني والتراخيص' },
    { id: 'CHAT', en: 'Operational Chat', ar: 'التواصل التشغيلي' },
    { id: 'BRANDING', en: 'Organization & Branding', ar: 'المؤسسة والهوية' },
  ];

  const visibleNavItems = allNavItems.filter((item) =>
    isTabEnabledForTenant(item.id, tenant.tenant_type || user?.tenant_type, roleLabel)
  );

  return (
    <TenantStandaloneShell tenant={tenant} activeNav="portal" supportPhone={orgPhone}>
      {/* Collapsed-by-default mouse-reveal/hide hierarchical dropdown drawer (edge hover, 280ms grace, Pin, Esc) */}
      <HoverHierarchySidebar
        locale={locale === 'ar' ? 'ar' : 'en'}
        tenantNameEn={tenant.name_en}
        tenantNameAr={tenant.name_ar}
        capabilityType={capability.canonicalType}
        capabilityBadgeEn={capability.badgeEn}
        capabilityBadgeAr={capability.badgeAr}
        activeTab={activeTab}
        onSelectTab={selectTab}
        onOpenBillingGate={() => {
          if (userAccess.canSeeFleetUpgradeModal) setShowUpgradeModal(true);
        }}
        kybApproved={isTenantKybApproved(tenant)}
        certifiedTrucksCount={certifiedTrucksCount}
        activeTrucksCount={activeTrucks.length}
        maxActiveTrucks={truckQuota.maxActiveTrucks}
        tierNameEn={truckQuota.tierNameEn}
        tierNameAr={truckQuota.tierNameAr}
        showsFleetWidgets={capability.showsFleetWidgets}
        canOpenBillingGate={userAccess.canSeeFleetUpgradeModal}
        userRoleClass={userAccess.roleClass}
        dbRouting={dbRouting}
        isolatedDbName={isolatedDbName}
        items={visibleNavItems}
        externalOpenSignal={sidebarOpenSignal}
        onPinnedChange={setSidebarPinned}
      />
      <div
        className={`w-full min-w-0 overflow-x-hidden transition-[padding] duration-200 ${sidebarPinned ? 'min-[1440px]:ps-[18.5rem]' : ''
          }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8 min-w-0">
          {/* Role-Classified Operations Header */}
          <section
            className="lightable-card rounded-3xl p-5 sm:p-7 border space-y-5 min-w-0 overflow-hidden"
            style={{ borderColor: `${primaryColor}45` }}
          >
            <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4 min-w-0">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] font-mono">
                  <span
                    className="px-2.5 py-1 rounded-lg font-bold text-slate-950 max-w-full truncate"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {capability.canonicalType}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-400 font-bold max-w-full truncate">
                    {t(personaMeta.workspaceBadgeEn, personaMeta.workspaceBadgeAr)}
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg border font-bold max-w-full truncate ${USER_ROLE_CLASS_BADGES[userAccess.roleClass].tone}`}>
                    {t(USER_ROLE_CLASS_BADGES[userAccess.roleClass].en, USER_ROLE_CLASS_BADGES[userAccess.roleClass].ar)}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 max-w-full truncate">
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{dbNameDisplay}</span>
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl xl:text-3xl font-extrabold flex items-start sm:items-center gap-2.5 break-words leading-snug">
                  <LayoutDashboard className="w-6 h-6 shrink-0 mt-0.5 sm:mt-0" style={{ color: primaryColor }} />
                  <span className="min-w-0 break-words">{t(`${tenant.name_en} — Operations Suite`, `${tenant.name_ar} — مركز الإدارة والتشغيل`)}</span>
                </h1>
                <p className="text-xs sm:text-sm theme-muted break-words">
                  {t(
                    `${personaMeta.deskTitleEn} · ${capability.identityEn} (${viewerPersona}).`,
                    `${personaMeta.deskTitleAr} · ${capability.identityAr} (${viewerPersona}).`
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 xl:justify-end">
                {!userAccess.isReadOnlyViewer && (
                  <button
                    type="button"
                    onClick={handlePrimaryCapabilityCta}
                    className="px-4 py-2 rounded-xl text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:opacity-90 transition-opacity"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>{t(capability.primaryCtaEn, capability.primaryCtaAr)}</span>
                  </button>
                )}
                <Link
                  href={isStandaloneTenantHost ? '/client-portal' : `/${tenant.slug}/client-portal`}
                  className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
                >
                  {t('Client Portal', 'بوابة العملاء')}
                </Link>
                <a
                  href="https://trucker-ye.online/market"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap hover:bg-amber-500/20 transition-colors"
                >
                  <span>{t('Public Exchange', 'السوق العام')}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              </div>
            </div>

            {/* Capability-Aware KPI Strip (Non-fleet tenants NEVER see fleet/truck KPIs) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              {capability.kpis.map((kpi) => {
                const val = kpiValueMap[kpi.key] ?? 0;
                const colorClass =
                  kpi.accent === 'emerald'
                    ? 'text-emerald-400'
                    : kpi.accent === 'sky'
                      ? 'text-sky-400'
                      : kpi.accent === 'violet'
                        ? 'text-violet-400'
                        : 'text-amber-400';
                return (
                  <div
                    key={kpi.key}
                    className="rounded-2xl border border-amber-500/20 bg-slate-950/70 p-4"
                  >
                    <div className={`font-mono text-2xl font-extrabold ${colorClass} flex items-center gap-1.5`}>
                      {kpi.key === 'DB_HEALTH' && <ShieldCheck className="w-4 h-4 shrink-0" />}
                      <span>{val}</span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">{t(kpi.labelEn, kpi.labelAr)}</div>
                  </div>
                );
              })}
            </div>

            {/* Compact Workspace Status Bar & Drawer Trigger (hierarchical navigation lives in HoverHierarchySidebar) */}
            <PartyWorkspaceNav
              locale={locale === 'ar' ? 'ar' : 'en'}
              activeTab={activeTab}
              onSelectTab={selectTab}
              onOpenBillingGate={() => {
                if (userAccess.canSeeFleetUpgradeModal) setShowUpgradeModal(true);
              }}
              onOpenSidebarDrawer={() => setSidebarOpenSignal((n) => n + 1)}
              kybApproved={isTenantKybApproved(tenant)}
              certifiedTrucksCount={certifiedTrucksCount}
              activeTrucksCount={activeTrucks.length}
              maxActiveTrucks={truckQuota.maxActiveTrucks}
              tierNameEn={truckQuota.tierNameEn}
              tierNameAr={truckQuota.tierNameAr}
              showsFleetWidgets={capability.showsFleetWidgets}
              showsMultiTruckDispatch={capability.showsMultiTruckDispatch}
              canOpenBillingGate={userAccess.canSeeFleetUpgradeModal}
              userRoleClass={userAccess.roleClass}
              capabilityType={capability.canonicalType}
              capabilityBadgeEn={capability.badgeEn}
              capabilityBadgeAr={capability.badgeAr}
              dbRouting={dbRouting}
              isolatedDbName={isolatedDbName}
              items={visibleNavItems}
            />
          </section>

          {/* ===================================================================== */}
          {/* SECTION 0: EXECUTIVE OVERVIEW, ISOLATED DB, QUOTA & KYB STATUS */}
          {/* ===================================================================== */}
          {activeTab === 'OVERVIEW' && (
            <section className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* Isolated PG DB & Subdomain Status */}
                <div className="lightable-card rounded-3xl p-6 border border-[var(--border-subtle)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5">
                      <Database className="w-4 h-4" />
                      <span>{t('SOVEREIGN TENANT DB', 'قاعدة البيانات المعزولة')}</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 dark:text-emerald-400 text-[11px] font-mono font-bold">
                      {dbRouting?.last_health_status || 'HEALTHY'}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-extrabold break-all" dir="ltr">
                    {dbNameDisplay}
                  </div>
                  <div className="text-xs theme-muted">
                    {t(
                      `Dedicated PostgreSQL isolation for ${tenant.name_en} on ${subdomainOrigin}.`,
                      `عزل كامل لقاعدة البيانات لمؤسسة ${tenant.name_ar} على النطاق المستقل ${subdomainOrigin}.`
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => selectTab('BRANDING')}
                    className="text-xs font-extrabold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    {t('Manage Organization & Branding →', 'إدارة المؤسسة والهوية البصرية ←')}
                  </button>
                </div>

                {/* Role-Specific Operational Readiness Card (Fleet quota ONLY for fleet types; Manifest/Exemption/0% fee for UN/NGO & non-fleet) */}
                {capability.showsFleetWidgets ? (
                  <div className="lightable-card rounded-3xl p-6 border border-[var(--border-subtle)] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
                        <Truck className="w-4 h-4" />
                        <span>{t(truckQuota.tierNameEn, truckQuota.tierNameAr)}</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold border ${isTruckQuotaReached
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-500'
                          : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                          }`}
                      >
                        {truckQuota.maxActiveTrucks === -1
                          ? `${activeTrucks.length} / ∞`
                          : `${activeTrucks.length} / ${truckQuota.maxActiveTrucks}`}
                      </span>
                    </div>
                    <div className="text-xs font-bold">
                      {!capability.showsMultiTruckDispatch
                        ? t(
                          `Single-Truck Owner-Operator · ${activeTrucks.length} registered unit ready for direct loads & instant ePOD.`,
                          `سائق مستقل / مالك شاحنة فردي · ${activeTrucks.length} شاحنة مسجلة وجاهزة للحمولات المباشرة وePOD.`
                        )
                        : truckQuota.isFreeTier && isTruckQuotaReached
                          ? t(
                            `Free Tier Limit Reached (${activeTrucks.length}/${truckQuota.maxActiveTrucks}) — Upgrade required for Truck #2.`,
                            `تم استنفاد حصة الباقة المجانية (${activeTrucks.length}/${truckQuota.maxActiveTrucks}) — الترقية مطلوبة لإضافة الشاحنة 2.`
                          )
                          : t(
                            `Active Fleet: ${activeTrucks.length} · UN/NGO Tender Readiness: ${certifiedTrucksCount} / 5 certified trucks (${unNgoProgressPct}%).`,
                            `الأسطول النشط: ${activeTrucks.length} · جاهزية مناقصات المنظمات: ${certifiedTrucksCount} / 5 شاحنات معتمدة (${unNgoProgressPct}%).`
                          )}
                    </div>
                    {capability.showsMultiTruckDispatch && (
                      <div className="w-full h-2 rounded-full bg-[var(--bg-surface)] overflow-hidden border border-[var(--border-subtle)]">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${unNgoProgressPct}%`, backgroundColor: primaryColor }}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => selectTab('FLEET')}
                        className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] text-xs font-bold hover:border-amber-500/60 cursor-pointer"
                      >
                        {capability.showsMultiTruckDispatch
                          ? t('Open Fleet Panel', 'فتح لوحة الأسطول')
                          : t('Manage My Truck', 'إدارة شاحنتي')}
                      </button>
                      {capability.showsMultiTruckDispatch && truckQuota.isFreeTier && userAccess.canSeeFleetUpgradeModal && (
                        <button
                          type="button"
                          onClick={() => setShowUpgradeModal(true)}
                          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                        >
                          {t('Upgrade Plan', 'ترقية الباقة')}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-3xl p-6 border border-amber-500/25 bg-slate-950/75 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-amber-400 inline-flex items-center gap-1.5">
                        <Gavel className="w-4 h-4" />
                        <span>{t(capability.badgeEn, capability.badgeAr)}</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold border bg-emerald-500/15 border-emerald-500/40 text-emerald-400">
                        {capability.platformFeePct === 0
                          ? t('0% Platform Fee', 'عمولة 0%')
                          : `${capability.platformFeePct}% Fee`}
                      </span>
                    </div>
                    <div className="text-xs text-slate-300 leading-relaxed">
                      {isUnNgoIdentity
                        ? t(
                          'Humanitarian Tender Issuer & Evaluation Desk: publish sealed tenders, import FM-Sheet freight manifests, track donor batches & customs exemptions at 0% platform fee with 1010 escrow segregation.',
                          'مكتب إصدار وتقييم المناقصات الإغاثية: إصدار المناقصات المختومة، استيراد منافيست الشحن FM-Sheet، متابعة دفعات المانحين والإعفاءات الجمركية بعمولة 0% وعزل الضمان 1010.'
                        )
                        : t(
                          `${capability.identityEn}: manage multi-unit freight manifests, rate cards, global ports, and ${capability.primaryCtaEn}.`,
                          `${capability.identityAr}: إدارة منافيست الشحن وبطاقات الأسعار والموانئ العالمية.`
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => selectTab(capability.primaryCtaTab as WorkspaceTab)}
                        className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                      >
                        {t(capability.primaryCtaEn, capability.primaryCtaAr)}
                      </button>
                      <button
                        type="button"
                        onClick={() => selectTab('MULTIMODAL')}
                        className="px-3 py-1.5 rounded-xl border border-amber-500/35 bg-slate-900 text-amber-300 text-xs font-bold hover:bg-amber-500/15 cursor-pointer"
                      >
                        {t('Open Manifests & Ports', 'المنافيست والموانئ')}
                      </button>
                    </div>
                  </div>
                )}

                {/* KYB Official Verification Stamp Status */}
                <div className="lightable-card rounded-3xl p-6 border border-[var(--border-subtle)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-sky-600 dark:text-sky-400 inline-flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4" />
                      <span>{t('KYB & OFFICIAL LICENSES', 'التوثيق القانوني والتراخيص')}</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${isTenantKybApproved(tenant)
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400'
                        }`}
                    >
                      {isTenantKybApproved(tenant)
                        ? t('Approved', 'معتمد رسمياً')
                        : t('Pending Verification', 'قيد المراجعة والتوثيق')}
                    </span>
                  </div>
                  <p className="text-xs theme-muted">
                    {isTenantKybApproved(tenant)
                      ? t(
                        'Your organization carries the official Platform Approved stamp across your subdomain and public marketplace listings.',
                        'مؤسستك تحمل ختم الاعتماد الرسمي على نطاقك المستقل وعروض السوق العام.'
                      )
                      : isUnNgoIdentity
                        ? t(
                          'Upload your UN/NGO registration, humanitarian charter, and exemption credentials and submit for Platform Admin approval to unlock the official Approved stamp.',
                          'ارفع تسجيل المنظمة والتفويض الإنساني ووثائق الإعفاء وأرسل الملف لإدارة المنصة للحصول على ختم الاعتماد الرسمي.'
                        )
                        : t(
                          'Upload your commercial registration, tax card, and transport licenses and submit for Platform Admin approval to unlock the official Approved stamp.',
                          'ارفع السجل التجاري والبطاقة الضريبية وتراخيص النقل وأرسل الملف لإدارة المنصة للحصول على ختم الاعتماد الرسمي.'
                        )}
                  </p>
                  <button
                    type="button"
                    onClick={() => selectTab('KYB')}
                    className="px-3.5 py-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-300 text-xs font-extrabold cursor-pointer"
                  >
                    {t('Open KYB Document Checklist →', 'افتح قائمة مستندات التوثيق ←')}
                  </button>
                </div>
              </div>

              {/* Unified Workspace Quick-Launch Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {(
                  [
                    {
                      id: 'FLEET',
                      icon: Truck,
                      titleEn: 'Fleet & Truck Control Panel',
                      titleAr: 'الأسطول ولوحة التحكم بالشاحنات',
                      descEn: `${activeTrucks.length} active truck(s) · specs, photos, pricing, archive & market toggle`,
                      descAr: `${activeTrucks.length} شاحنة نشطة · المواصفات، الصور، التسعير، الأرشفة ونشر السوق`,
                    },
                    {
                      id: 'USERS',
                      icon: Users,
                      titleEn: 'Users, Drivers & Roles',
                      titleAr: 'المستخدمون والسائقون والصلاحيات',
                      descEn: `${tenantUsers.length} account(s) · roles, truck assignment & password reset`,
                      descAr: `${tenantUsers.length} حساب · الأدوار، ربط الشاحنات وإعادة تعيين كلمات المرور`,
                    },
                    {
                      id: 'TENDERS',
                      icon: Gavel,
                      titleEn: isCarrierIdentity
                        ? 'Tenders & Qualified Bids'
                        : isUnNgoIdentity
                          ? 'Humanitarian Tenders & Convoys'
                          : 'Tendering & Convoys',
                      titleAr: isCarrierIdentity
                        ? 'المناقصات وتقديم العطاءات'
                        : isUnNgoIdentity
                          ? 'المناقصات الإغاثية والقوافل'
                          : 'المناقصات والقوافل',
                      descEn: isUnNgoIdentity
                        ? 'Sealed humanitarian tenders · 0% platform fee · donor convoys'
                        : capability.canonicalType === 'SHIPPER_COMMERCIAL'
                          ? 'Commercial freight tenders · multi-lot corridors & rate cards'
                          : `${certifiedTrucksCount}/5 certified trucks · UN/NGO & commercial tenders`,
                      descAr: isUnNgoIdentity
                        ? 'مناقصات إغاثية مختومة · عمولة 0% · قوافل المانحين'
                        : capability.canonicalType === 'SHIPPER_COMMERCIAL'
                          ? 'مناقصات الشحن التجاري · مسارات متعددة وبطاقات أسعار'
                          : `${certifiedTrucksCount}/5 شاحنات معتمدة · مناقصات المنظمات والشركات`,
                    },
                    {
                      id: 'PROCUREMENT',
                      icon: Package,
                      titleEn: isCarrierIdentity ? 'RFQs & Transport Orders' : 'Procurement (PR→PO→GRN)',
                      titleAr: isCarrierIdentity ? 'طلبات العروض وأوامر النقل' : 'المشتريات وسلسلة الإمداد',
                      descEn: 'Role-scoped RFQs, multi-currency quotes, POs, customs & سند',
                      descAr: 'عروض الأسعار متعددة العملات، أوامر الشراء، التخليص والسندات',
                    },
                    {
                      id: 'OPERATIONS',
                      icon: ClipboardList,
                      titleEn: 'Client Requests, ePOD & سند',
                      titleAr: 'طلبات العملاء و ePOD والسندات',
                      descEn: `${clientRequests.length} client request(s) · ${shipments.length} active shipment(s)`,
                      descAr: `${clientRequests.length} طلب عملاء · ${shipments.length} شحنة نشطة`,
                    },
                    {
                      id: 'KYB',
                      icon: FileCheck2,
                      titleEn: 'Legal & KYB Dossier',
                      titleAr: 'التوثيق القانوني والتراخيص',
                      descEn: isTenantKybApproved(tenant) ? 'Status: Approved' : 'Status: Pending Verification',
                      descAr: isTenantKybApproved(tenant) ? 'الحالة: معتمد رسمياً' : 'الحالة: قيد المراجعة والتوثيق',
                    },
                    {
                      id: 'CHAT',
                      icon: MessageSquare,
                      titleEn: 'Operational Chat Hub',
                      titleAr: 'التواصل التشغيلي المباشر',
                      descEn: 'Dispatch messaging with drivers, clients & support',
                      descAr: 'المراسلات التشغيلية مع السائقين والعملاء والدعم',
                    },
                    {
                      id: 'MULTIMODAL',
                      icon: Globe2,
                      titleEn:
                        capability.canonicalType === 'SEA_CARRIER_LINE'
                          ? 'Ocean Voyages, B/L & Vessel Manifests'
                          : capability.canonicalType === 'AIR_CARRIER_CARGO'
                            ? 'Air Flights, e-AWB & ULD Manifests'
                            : capability.canonicalType === 'CUSTOMS_BROKER'
                              ? 'Customs Clearance, HS / ACD & Exemptions'
                              : capability.canonicalType === 'WAREHOUSE_OPERATOR'
                                ? 'Warehouse Stock Manifests & SLED Quarantine'
                                : isUnNgoIdentity
                                  ? 'Freight Manifests & Exemptions'
                                  : capability.canonicalType === 'SHIPPER_COMMERCIAL'
                                    ? 'Cargo Manifests & Rate Cards'
                                    : 'Multimodal Ports, Manifests & Rates',
                      titleAr:
                        capability.canonicalType === 'SEA_CARRIER_LINE'
                          ? 'الرحلات البحرية وبوالص B/L ومنافيست السفن'
                          : capability.canonicalType === 'AIR_CARRIER_CARGO'
                            ? 'الرحلات الجوية وبوالص e-AWB ومنافيست ULD'
                            : capability.canonicalType === 'CUSTOMS_BROKER'
                              ? 'التخليص الجمركي ورموز HS والإعفاءات'
                              : capability.canonicalType === 'WAREHOUSE_OPERATOR'
                                ? 'منافيست مخزون المستودع وحجر الصلاحية SLED'
                                : isUnNgoIdentity
                                  ? 'منافيست الشحن والإعفاءات الجمركية'
                                  : capability.canonicalType === 'SHIPPER_COMMERCIAL'
                                    ? 'منافيست الشحن وبطاقات الأسعار'
                                    : 'الموانئ العالمية والمنافيست والأسعار',
                      descEn:
                        capability.canonicalType === 'SEA_CARRIER_LINE'
                          ? 'Seaports, TEU/FEU vessel mix, quayside tally & B/L landed cost'
                          : capability.canonicalType === 'AIR_CARRIER_CARGO'
                            ? 'IATA cargo airports, ULD/cold-chain units & e-AWB landed cost'
                            : capability.canonicalType === 'WAREHOUSE_OPERATOR'
                              ? 'FM-Sheet .xlsx importer, zone/bin storage & SLED/temp quarantine'
                              : 'Global ports, FM-Sheet .xlsx importer & multi-line rate cards',
                      descAr:
                        capability.canonicalType === 'SEA_CARRIER_LINE'
                          ? 'الموانئ البحرية، حاويات TEU/FEU، فرز الرصيف وبوالص B/L'
                          : capability.canonicalType === 'AIR_CARRIER_CARGO'
                            ? 'مطارات الشحن الجوي، وحدات ULD وسلسلة التبريد وبوالص e-AWB'
                            : capability.canonicalType === 'WAREHOUSE_OPERATOR'
                              ? 'استيراد منافيست المخزون، المواقع وتنبيهات حجر الصلاحية SLED'
                              : 'الموانئ العالمية، استيراد منافيست FM-Sheet وبطاقات الأسعار',
                    },
                    {
                      id: 'BRANDING',
                      icon: Palette,
                      titleEn: 'Organization & Branding',
                      titleAr: 'المؤسسة والهوية البصرية',
                      descEn: 'AR/EN profile, logo upload, contacts & 3-mode theme',
                      descAr: 'الاسم العربي والإنجليزي، الشعار، التواصل والثيمات الـ3',
                    },
                  ] as const
                )
                  .filter((card) =>
                    isTabEnabledForTenant(card.id, tenant.tenant_type || user?.tenant_type, roleLabel)
                  )
                  .map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => selectTab(card.id)}
                        className="lightable-card rounded-2xl p-4 border border-[var(--border-subtle)] hover:border-amber-500/60 text-start space-y-2 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2 font-extrabold text-sm">
                          <Icon className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                          <span>{t(card.titleEn, card.titleAr)}</span>
                        </div>
                        <p className="text-xs theme-muted leading-relaxed">
                          {t(card.descEn, card.descAr)}
                        </p>
                      </button>
                    );
                  })}
              </div>
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 1: FLEET & FULL TRUCK CONTROL PANEL */}
          {/* ===================================================================== */}
          {activeTab === 'FLEET' && capability.showsFleetWidgets && (
            <section className="space-y-5">
              {/* Free-Tier 1-Truck Quota Banner (Multi-Truck Fleet scaling ONLY for CARRIER_FLEET / 3PL / Admin, NOT OWNER_OPERATOR or non-fleet) */}
              {capability.showsMultiTruckDispatch && truckQuota.isFreeTier && userAccess.canSeeFleetQuotaMeters && (
                <div
                  className={`rounded-3xl p-5 border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isTruckQuotaReached
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'lightable-card border-[var(--border-subtle)]'
                    }`}
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-extrabold text-sm text-amber-700 dark:text-amber-400">
                      {isTruckQuotaReached
                        ? t(
                          `${activeTrucks.length} / ${truckQuota.maxActiveTrucks} Free Truck Used — Upgrade Required for Truck #2`,
                          `${activeTrucks.length} / ${truckQuota.maxActiveTrucks} شاحنة مجانية مستخدمة — الترقية مطلوبة لإضافة الشاحنة 2`
                        )
                        : t(
                          `Free Plan Fleet Quota: ${activeTrucks.length} / ${truckQuota.maxActiveTrucks} Active Truck Included`,
                          `حد الباقة المجانية: ${activeTrucks.length} / ${truckQuota.maxActiveTrucks} شاحنة نشطة مجاناً`
                        )}
                    </div>
                    <p className="theme-muted">
                      {t(
                        'Free tier includes 1 active truck; upgrade to Fleet Pro to add truck #2 and scale toward 5+ certified trucks for UN/NGO tenders.',
                        'الباقة المجانية تشمل شاحنة نشطة واحدة فقط؛ قم بالترقية لإضافة الشاحنة 2 والتوسع نحو 5+ شاحنات معتمدة لمناقصات المنظمات.'
                      )}
                    </p>
                  </div>
                  {userAccess.canSeeFleetUpgradeModal && (
                    <button
                      type="button"
                      onClick={() => setShowUpgradeModal(true)}
                      className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      {t('Upgrade for Truck #2+', 'الترقية لإضافة شاحنة 2+')}
                    </button>
                  )}
                </div>
              )}

              {/* UN/NGO >= 5 Certified Trucks Eligibility Meter (Multi-Truck Fleets ONLY; hidden for single-truck OWNER_OPERATOR) */}
              {capability.showsMultiTruckDispatch && (
                <div className="lightable-card rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-extrabold flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-500" />
                      <span>{t('UN / NGO Humanitarian Tender Eligibility (>= 5 Certified Trucks)', 'أهلية مناقصات الأمم المتحدة والمنظمات (5 شاحنات معتمدة فأكثر)')}</span>
                    </div>
                    <p className="text-xs theme-muted">
                      {certifiedTrucksCount >= 5
                        ? t('Eligible for multi-lot humanitarian tenders & aid convoys.', 'مؤهل للمشاركة في مناقصات الإغاثة والقوافل متعددة الدفعات.')
                        : t(
                          `${certifiedTrucksCount} of 5 certified trucks ready. Add ${5 - certifiedTrucksCount} more verified units to unlock UN/NGO tender bidding.`,
                          `${certifiedTrucksCount} من أصل 5 شاحنات معتمدة جاهزة. أضف ${5 - certifiedTrucksCount} شاحنة إضافية لفتح التقديم في مناقصات المنظمات.`
                        )}
                    </p>
                  </div>
                  <div className="w-full sm:w-56 shrink-0 space-y-1">
                    <div className="flex justify-between text-[11px] font-mono font-bold">
                      <span>{certifiedTrucksCount} / 5</span>
                      <span>{unNgoProgressPct}%</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${unNgoProgressPct}%`, backgroundColor: certifiedTrucksCount >= 5 ? '#10b981' : primaryColor }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {fleetFeedback && (
                <div
                  className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2 ${fleetFeedback.kind === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400'
                    }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{fleetFeedback.text}</span>
                </div>
              )}

              <div className="lightable-card rounded-3xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold">{t('Fleet Units & Truck Control Panel', 'شاحنات الأسطول ولوحة التحكم الكاملة')}</h2>
                    <p className="text-xs theme-muted">
                      {t(
                        'Open any unit’s Control Panel to amend name/plate/VIN/specs/pricing, upload photos/docs, archive/restore, or safely delete.',
                        'افتح لوحة التحكم لأي شاحنة لتعديل الاسم واللوحة والشاصي والمواصفات والتسعير ورفع الصور والوثائق والأرشفة أو الحذف المحمي.'
                      )}
                    </p>
                  </div>
                  {userAccess.canMutateFleet && (
                    <button
                      type="button"
                      onClick={openAddTruckOrUpgrade}
                      className="px-4 py-2.5 rounded-xl text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Plus className="w-4 h-4" />
                      <span>{t('Register New Truck', 'تسجيل شاحنة جديدة')}</span>
                    </button>
                  )}
                </div>

                {trucks.length === 0 ? (
                  <div className="rounded-2xl border border-[var(--border-subtle)] p-6 text-xs theme-muted">
                    {t('No trucks registered in this isolated database yet.', 'لا توجد شاحنات مسجلة في هذه القاعدة المعزولة بعد.')}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {trucks.map((tr) => (
                      <div
                        key={tr.id}
                        className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${tr.archived ? 'opacity-70' : ''
                          }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-extrabold" style={{ color: primaryColor }} dir="ltr">
                              {tr.plate}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                              {tr.status}
                            </span>
                            {tr.archived && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                                <Archive className="w-3 h-3" />
                                {t('Archived', 'مؤرشفة')}
                              </span>
                            )}
                            {tr.gcc_cross_border_approved && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-700 dark:text-sky-400">
                                {t('GCC Approved', 'معتمد للخليج')}
                              </span>
                            )}
                          </div>
                          <div className="font-extrabold text-sm">{tr.model}</div>
                          <div className="text-xs theme-muted">
                            {tr.type} · {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons', 'طن')} ·{' '}
                            <span className="font-mono text-amber-600 dark:text-amber-400" dir="ltr">
                              {formatMoney(tr.rate || 45000)}
                            </span>
                            {tr.richProfile?.vin_or_chassis ? ` · VIN: ${tr.richProfile.vin_or_chassis}` : ''}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setSelectedTruck(tr)}
                            className="px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 cursor-pointer transition-colors"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>{t('Control Panel', 'لوحة التحكم')}</span>
                          </button>

                          {userAccess.canMutateFleet && (
                            <button
                              type="button"
                              disabled={togglingId === tr.id}
                              onClick={() => handleToggleMarketPublish(tr)}
                              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors border ${tr.is_public_listed
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25'
                                : 'theme-input hover:border-amber-500/60'
                                }`}
                            >
                              {togglingId === tr.id
                                ? '...'
                                : tr.is_public_listed
                                  ? t('Listed on Market ✓', 'منشور بالسوق ✓')
                                  : t('Publish to Market', 'نشر بالسوق العام')}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 2: USERS, DRIVERS & ROLES CONTROL PANEL */}
          {/* ===================================================================== */}
          {activeTab === 'USERS' && capability.showsHrRoleMatrix && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 lightable-card rounded-3xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-extrabold flex items-center gap-2">
                    <Users className="w-5 h-5" style={{ color: primaryColor }} />
                    <span>
                      {capability.showsFleetWidgets
                        ? t('Tenant Users & Drivers', 'مستخدمو وسائقو المؤسسة')
                        : t('Organization Users & Governance Roles', 'مستخدمو المؤسسة وصلاحيات الحوكمة')}
                    </span>
                  </h2>
                  <span className="font-mono text-xs theme-muted">{tenantUsers.length}</span>
                </div>

                {userFeedback && (
                  <div
                    className={`p-3 rounded-xl text-xs font-bold border ${userFeedback.kind === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400'
                      }`}
                  >
                    {userFeedback.text}
                  </div>
                )}

                <div className="space-y-3">
                  {tenantUsers.map((tu) => {
                    const isSelf = Boolean(user && user.email.toLowerCase() === tu.email.toLowerCase());
                    return (
                      <div
                        key={tu.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-extrabold text-sm flex items-center gap-2">
                              <span>{t(tu.full_name_en, tu.full_name_ar)}</span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${tu.is_active
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                  }`}
                              >
                                {tu.is_active ? t('Active', 'نشط') : t('Suspended', 'موقوف')}
                              </span>
                            </div>
                            <div className="font-mono theme-muted mt-0.5" dir="ltr">
                              {tu.email} · {tu.phone}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <select
                              aria-label={t('Role', 'الدور')}
                              value={tu.role}
                              disabled={userBusy === tu.id || isSelf || !userAccess.canManageUsers}
                              onChange={(e) => handleUpdateUser(tu, { role: e.target.value })}
                              className="rounded-lg border border-amber-500/30 bg-slate-950 px-2 py-1 text-[11px] font-bold text-slate-100 disabled:opacity-50"
                            >
                              {scopedRoleOptions.map((opt) => (
                                <option key={opt.value} value={opt.value} className="bg-slate-950 text-slate-100">
                                  {t(opt.en, opt.ar)}
                                </option>
                              ))}
                            </select>

                            {capability.showsFleetWidgets && (
                              <select
                                aria-label={t('Assigned Truck', 'الشاحنة المخصصة')}
                                value={tu.assigned_truck_plate || ''}
                                disabled={userBusy === tu.id || !userAccess.canManageUsers}
                                onChange={(e) => handleUpdateUser(tu, { assigned_truck_plate: e.target.value })}
                                className="rounded-lg border border-amber-500/30 bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-100 disabled:opacity-50"
                              >
                                <option value="" className="bg-slate-950 text-slate-100">{t('No Truck', 'بدون شاحنة')}</option>
                                {trucks.map((tr) => (
                                  <option key={tr.id} value={tr.plate} className="bg-slate-950 text-slate-100">
                                    {tr.plate} — {tr.model}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>

                        {userAccess.canManageUsers && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
                            <button
                              type="button"
                              onClick={() => {
                                setResetPwUserId(resetPwUserId === tu.id ? null : tu.id);
                                setResetPwDraft('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] font-bold inline-flex items-center gap-1 hover:border-amber-500/60 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                              <span>{t('Reset Password', 'إعادة تعيين كلمة المرور')}</span>
                            </button>

                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  disabled={userBusy === tu.id}
                                  onClick={() => handleUpdateUser(tu, { is_active: !tu.is_active })}
                                  className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] font-bold inline-flex items-center gap-1 hover:border-amber-500/60 cursor-pointer"
                                >
                                  {tu.is_active ? (
                                    <>
                                      <UserX className="w-3.5 h-3.5 text-amber-500" />
                                      <span>{t('Suspend', 'إيقاف')}</span>
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
                                      <span>{t('Activate', 'تفعيل')}</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={userBusy === tu.id}
                                  onClick={() => handleDeleteUser(tu)}
                                  className="px-2.5 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 font-bold inline-flex items-center gap-1 hover:bg-rose-500/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{t('Delete', 'حذف')}</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}

                        {userAccess.canManageUsers && resetPwUserId === tu.id && (
                          <div className="flex flex-wrap gap-2 pt-2">
                            <input
                              type="password"
                              minLength={8}
                              value={resetPwDraft}
                              onChange={(e) => setResetPwDraft(e.target.value)}
                              placeholder={t('New password (min 8 chars)', 'كلمة المرور الجديدة (8 أحرف فأكثر)')}
                              className="theme-input flex-1 rounded-lg px-3 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={resetPwDraft.length < 8 || userBusy === tu.id}
                              onClick={() => handleUpdateUser(tu, { new_password: resetPwDraft })}
                              className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
                            >
                              {t('Save Password', 'حفظ كلمة المرور')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Add New User Form (Admin-only; scoped roles; truck assignment ONLY for fleet tenants) */}
              {userAccess.canManageUsers ? (
                <form onSubmit={handleCreateUser} className="lg:col-span-5 lightable-card rounded-3xl p-6 space-y-4">
                  <h3 className="text-base font-extrabold flex items-center gap-2">
                    <UserPlus className="w-4 h-4" style={{ color: primaryColor }} />
                    <span>
                      {capability.showsFleetWidgets
                        ? t('Add Tenant User or Driver', 'إضافة مستخدم أو سائق جديد')
                        : t('Add Organization User (Maker / Checker / Viewer)', 'إضافة مستخدم للمؤسسة (صانع / مدقق / مشاهد)')}
                    </span>
                  </h3>
                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="font-semibold block mb-1">{t('Full Name (Arabic) *', 'الاسم الكامل (بالعربية) *')}</label>
                      <input
                        required
                        value={newUserNameAr}
                        onChange={(e) => setNewUserNameAr(e.target.value)}
                        placeholder="سالم محمد العولقي"
                        className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="font-semibold block mb-1">{t('Full Name (English)', 'الاسم الكامل (بالإنجليزية)')}</label>
                      <input
                        value={newUserNameEn}
                        onChange={(e) => setNewUserNameEn(e.target.value)}
                        placeholder="Salem Al-Awlaqi"
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="font-semibold block mb-1">{t('Email *', 'البريد الإلكتروني *')}</label>
                      <input
                        required
                        type="email"
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                        placeholder={fieldPlaceholders.email}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="font-semibold block mb-1">{t('WhatsApp / Phone *', 'الهاتف / واتساب *')}</label>
                      <input
                        required
                        value={newUserPhone}
                        onChange={(e) => setNewUserPhone(e.target.value)}
                        placeholder={fieldPlaceholders.phone}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div className={`grid grid-cols-1 ${capability.showsFleetWidgets ? 'sm:grid-cols-2' : ''} gap-3`}>
                      <div>
                        <label className="font-semibold block mb-1">{t('Role *', 'الدور الوظيفي *')}</label>
                        <select
                          value={newUserRole}
                          onChange={(e) => setNewUserRole(e.target.value)}
                          className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs font-bold text-slate-100"
                        >
                          {scopedRoleOptions.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-slate-950 text-slate-100">
                              {t(opt.en, opt.ar)}
                            </option>
                          ))}
                        </select>
                      </div>
                      {capability.showsFleetWidgets && (
                        <div>
                          <label className="font-semibold block mb-1">{t('Assign Truck (Optional)', 'تخصيص شاحنة (اختياري)')}</label>
                          <select
                            value={newUserTruckPlate}
                            onChange={(e) => setNewUserTruckPlate(e.target.value)}
                            className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs font-mono text-slate-100"
                          >
                            <option value="" className="bg-slate-950 text-slate-100">{t('None', 'بدون')}</option>
                            {trucks.map((tr) => (
                              <option key={tr.id} value={tr.plate} className="bg-slate-950 text-slate-100">
                                {tr.plate}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="font-semibold block mb-1">{t('Initial Password (min 8 chars) *', 'كلمة المرور الأولية (8 أحرف+) *')}</label>
                      <input
                        required
                        type="password"
                        minLength={8}
                        value={newUserPassword}
                        onChange={(e) => setNewUserPassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={userBusy === 'create'}
                    className="w-full py-2.5 rounded-xl text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-60"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {userBusy === 'create'
                      ? t('Creating Account...', 'جاري إنشاء الحساب...')
                      : capability.showsFleetWidgets
                        ? t('Create Tenant User / Driver', 'إنشاء حساب المستخدم / السائق')
                        : t('Create Organization User', 'إنشاء حساب مستخدم للمؤسسة')}
                  </button>
                </form>
              ) : (
                <div className="lg:col-span-5 rounded-3xl border border-amber-500/25 bg-slate-950/85 p-6 space-y-2 text-xs text-slate-300">
                  <div className="font-extrabold text-sm text-amber-300">
                    {t('User Governance Restricted to Organization Admins', 'إدارة المستخدمين مقصورة على مديري المؤسسة')}
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    {t(
                      `Your current role (${roleLabel} · ${userAccess.roleClass}) has read-only access to the user roster.`,
                      `دورك الحالي (${roleLabel} · ${userAccess.roleClass}) يتيح استعراض قائمة المستخدمين للقراءة فقط.`
                    )}
                  </p>
                </div>
              )}
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 3: CLIENT REQUESTS, SHIPMENTS, ePOD & سند VOUCHERS */}
          {/* ===================================================================== */}
          {activeTab === 'OPERATIONS' && (
            <section className="space-y-6">
              {opsFeedback && (
                <div className="p-3.5 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
                  {opsFeedback.text}
                </div>
              )}

              {/* Incoming Client Portal Requests */}
              <div className="lightable-card rounded-3xl p-6 space-y-4">
                <h2 className="text-lg font-extrabold flex items-center gap-2">
                  <Inbox className="w-5 h-5" style={{ color: primaryColor }} />
                  <span>{t('Client Portal Shipment Requests', 'طلبات بوابة العملاء المباشرة')}</span>
                </h2>
                {clientRequests.length === 0 ? (
                  <div className="rounded-2xl border border-[var(--border-subtle)] p-6 text-xs theme-muted">
                    {t(
                      'No client requests yet. Clients can submit direct requests via your standalone Client Portal.',
                      'لا توجد طلبات عملاء بعد. يمكن لعملائك إرسال الطلبات مباشرة عبر بوابة العملاء المستقلة.'
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {clientRequests.map((reqItem) => (
                      <div
                        key={reqItem.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-extrabold" style={{ color: primaryColor }} dir="ltr">
                              {reqItem.reference_code}
                            </span>
                            <span className="px-2 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400">
                              {reqItem.status}
                            </span>
                          </div>
                          <div className="font-bold text-sm">
                            {reqItem.client_name} · {reqItem.client_company}
                          </div>
                          <div className="theme-muted">{reqItem.notes}</div>
                          <div className="font-mono theme-muted" dir="ltr">
                            {reqItem.phone} · {reqItem.volume}
                          </div>
                        </div>
                        {userAccess.canSubmitOperationsForms && (
                          <div className="flex flex-wrap gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleClientRequestAction(reqItem.reference_code, 'QUOTED')}
                              className="px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400 font-bold cursor-pointer"
                            >
                              {t('Send Quote', 'إرسال عرض سعر')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClientRequestAction(reqItem.reference_code, 'CONVERTED')}
                              className="px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-bold cursor-pointer"
                            >
                              {t('Accept & Dispatch', 'قبول وتشغيل')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClientRequestAction(reqItem.reference_code, 'DECLINED')}
                              className="px-3 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 font-bold cursor-pointer"
                            >
                              {t('Decline', 'رفض')}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Record سند / ePOD Verification Proof */}
              <form onSubmit={handleRecordEpod} className="lightable-card rounded-3xl p-6 space-y-4">
                <h2 className="text-lg font-extrabold flex items-center gap-2">
                  <FileCheck2 className="w-5 h-5 text-emerald-500" />
                  <span>{t('Record Official سند Voucher / ePOD Delivery Proof', 'توثيق سند رسمي / إثبات تسليم إلكتروني (ePOD)')}</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <input
                    required
                    value={epodRef}
                    onChange={(e) => setEpodRef(e.target.value)}
                    placeholder={`${t('Ref', 'المرجع')} (${fieldPlaceholders.vaultRef})`}
                    dir="ltr"
                    className="theme-input rounded-xl px-3 py-2.5 font-mono"
                  />
                  <input
                    value={epodVoucherNo}
                    onChange={(e) => setEpodVoucherNo(e.target.value)}
                    placeholder={t('سند Voucher No.', 'رقم السند الرسمي')}
                    dir="ltr"
                    className="theme-input rounded-xl px-3 py-2.5 font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={epodAmountUsd}
                    onChange={(e) => setEpodAmountUsd(e.target.value)}
                    placeholder={t('Voucher Amount (USD)', 'مبلغ السند (دولار)')}
                    dir="ltr"
                    className="theme-input rounded-xl px-3 py-2.5 font-mono"
                  />
                  <input
                    value={epodNote}
                    onChange={(e) => setEpodNote(e.target.value)}
                    placeholder={t('Customs / Delivery Proof Note', 'ملاحظة التخليص أو التسليم')}
                    className="theme-input rounded-xl px-3 py-2.5"
                  />
                </div>
                {userAccess.canSubmitOperationsForms ? (
                  <button
                    type="submit"
                    disabled={epodBusy}
                    className="px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    {epodBusy ? t('Recording...', 'جاري التوثيق...') : t('Save سند / ePOD Proof', 'حفظ وتوثيق السند / ePOD')}
                  </button>
                ) : (
                  <div className="rounded-xl border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs text-slate-400">
                    {t('Read-only viewer role cannot submit ePOD or voucher records.', 'دور المشاهد للقراءة فقط لا يسمح بتوثيق السندات أو ePOD.')}
                  </div>
                )}
              </form>

              {/* Role-Classified Operations Modules */}
              <div className="lightable-card rounded-3xl p-6 space-y-4">
                <h2 className="text-lg font-extrabold flex items-center gap-2">
                  <Package className="w-5 h-5" style={{ color: primaryColor }} />
                  <span>{t('Role-Classified Portals & Active Shipments', 'بوابات الدور والشحنات النشطة')}</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {roleModules.map((mod) => (
                    <Link
                      key={mod.href}
                      href={mod.href}
                      prefetch={false}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex items-center justify-between hover:border-amber-500/60 transition-colors"
                    >
                      <span className="font-bold text-xs">{t(mod.en, mod.ar)}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-amber-500" />
                    </Link>
                  ))}
                </div>
                {shipments.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    {shipments.map((sh) => (
                      <div
                        key={sh.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex items-center justify-between gap-4 text-xs"
                      >
                        <div>
                          <div className="font-mono font-bold text-amber-600 dark:text-amber-400" dir="ltr">
                            {sh.ref} · {sh.status}
                          </div>
                          <div className="font-bold text-sm">{t(sh.titleEn, sh.titleAr)}</div>
                          <div className="theme-muted">{t(sh.route, sh.routeAr || sh.route)}</div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400" dir="ltr">
                            {formatMoney(sh.rate)}
                          </div>
                          <Link
                            href={`/shipments/${sh.id}`}
                            className="px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-bold text-[11px] inline-flex items-center gap-1"
                          >
                            <span>{t('Open', 'عرض')}</span>
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 2A: INTEGRATED TENANT TENDERING & MULTI-LOT CONVOYS */}
          {/* ===================================================================== */}
          {activeTab === 'TENDERS' && (
            <section className="space-y-4">
              <TendersPortalConsole
                tenantSlug={tenant.slug}
                tenantType={capability.canonicalType}
                tenantNameEn={tenant.name_en}
                tenantNameAr={tenant.name_ar}
                isolatedDbName={dbNameDisplay}
                embedded
                onSwitchToProcurement={() => selectTab('PROCUREMENT')}
                onSwitchToDirectShipment={
                  capability.canonicalType === 'SHIPPER_COMMERCIAL'
                    ? () => {
                      setProcurementFocusSignal((n) => n + 1);
                      selectTab('PROCUREMENT');
                    }
                    : undefined
                }
                onSwitchToMultimodal={() => selectTab('MULTIMODAL')}
              />
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 2B: INTEGRATED TENANT PROCUREMENT & SUPPLY CHAIN */}
          {/* ===================================================================== */}
          {activeTab === 'PROCUREMENT' && (
            <section className="space-y-4">
              <ProcurementSupplyChainConsole
                tenantSlug={tenant.slug}
                tenantType={capability.canonicalType}
                tenantNameEn={tenant.name_en}
                tenantNameAr={tenant.name_ar}
                isolatedDbName={dbNameDisplay}
                embedded
                initialMode={capability.canonicalType === 'SHIPPER_COMMERCIAL' ? 'DIRECT_SHIPMENT' : undefined}
                focusDirectShipmentSignal={procurementFocusSignal}
                onSwitchToTenders={() => selectTab('TENDERS')}
                onShipmentPublished={(published) =>
                  setShipments((prev) => [published, ...prev.filter((item) => item.id !== published.id)])
                }
              />
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 4: LEGAL & OFFICIAL KYB VERIFICATION */}
          {/* ===================================================================== */}
          {activeTab === 'MULTIMODAL' && (
            <div className="space-y-6">
              <MultimodalUngmControlPanel
                locale={locale === 'ar' ? 'ar' : 'en'}
                tenantSlug={tenant.slug}
                tenantType={capability.canonicalType}
                onOpenTenders={() => selectTab('TENDERS')}
                onOpenProcurement={() => selectTab('PROCUREMENT')}
              />
              <ManifestAndRateCardBuilder
                locale={locale === 'ar' ? 'ar' : 'en'}
                tenantType={capability.canonicalType}
                isUnNgoZeroFee={isUnNgoIdentity}
                readOnly={userAccess.isReadOnlyViewer}
                equipmentUnits={wsEquipmentUnits}
                onEquipmentUnitsChange={setWsEquipmentUnits}
                cargoLines={wsCargoLines}
                onCargoLinesChange={(lines) => setWsCargoLines(lines)}
                pricingLines={wsPricingLines}
                onPricingLinesChange={setWsPricingLines}
              />
            </div>
          )}

          {activeTab === 'VAULT' && (() => {
            const billingProfile = resolveTenantBillingFinanceProfile(
              tenant.tenant_type || user?.tenant_type,
              user?.role,
              user?.active_role
            );
            const allowedMethodsMeta = PAYMENT_METHOD_CATALOG.filter((pm) =>
              billingProfile.allowedPaymentMethods.includes(pm.code as never)
            );
            const ledgerMode: 'SUPER_ADMIN' | 'SHIPPER' | 'CARRIER' =
              capability.canonicalType === 'PLATFORM_SUPER_ADMIN'
                ? 'SUPER_ADMIN'
                : capability.showsFleetWidgets
                  ? 'CARRIER'
                  : 'SHIPPER';
            const handleExportTenantFinanceXlsx = () => {
              exportMultiSheetExcel(
                [
                  {
                    sheetName: 'Tenant_Billing_Policy',
                    rows: [
                      {
                        TenantSlug: tenant.slug,
                        TenantType: capability.canonicalType,
                        RoleClass: billingProfile.roleClass,
                        EscrowTrustGL: billingProfile.escrowTrustGlAccount,
                        OperatingCashGL: billingProfile.operatingCashGlAccount,
                        PlatformFeePct: (billingProfile.platformFeeBps / 100).toFixed(2),
                        HumanitarianZeroFeeLocked: billingProfile.humanitarianZeroFeeLocked,
                        AllowedPaymentRails: billingProfile.allowedPaymentMethods.join(', '),
                        AllowedAccountingActions: billingProfile.allowedAccountingActions.join(', '),
                      },
                    ],
                  },
                  {
                    sheetName: 'Active_Shipments_Escrow',
                    rows: shipments.map((sh) => ({
                      Reference: sh.ref,
                      Title: locale === 'ar' ? sh.titleAr || sh.titleEn : sh.titleEn,
                      Route: locale === 'ar' ? sh.routeAr || sh.route : sh.route,
                      Status: sh.status,
                      EscrowStatus: sh.escrowStatus || 'PENDING_FUNDING',
                      RateUsd: ((sh.rate || 0) / 100).toFixed(2),
                    })),
                  },
                ],
                `${tenant.slug}-finance-statement-${new Date().toISOString().slice(0, 10)}`
              );
            };
            const handleExportTenantFinancePdf = () => {
              exportRowsToPrintablePdf({
                titleEn: `${tenant.name_en} — Scoped Finance, Escrow (GL 1010) & Billing Statement`,
                titleAr: `${tenant.name_ar} — كشف المالية والضمان (GL 1010) والفوترة`,
                subtitleEn: `${billingProfile.billingBadgeEn} · Role: ${billingProfile.roleClass} · DB: ${dbNameDisplay}`,
                subtitleAr: `${billingProfile.billingBadgeAr} · الصلاحية: ${billingProfile.roleClass} · القاعدة: ${dbNameDisplay}`,
                rows:
                  shipments.length > 0
                    ? shipments.map((sh) => ({
                        Ref: sh.ref,
                        Cargo: locale === 'ar' ? sh.titleAr || sh.titleEn : sh.titleEn,
                        Status: sh.status,
                        Escrow: sh.escrowStatus || 'PENDING_FUNDING',
                        Amount: formatMoney(sh.rate || 0),
                      }))
                    : [
                        {
                          Tenant: tenant.slug,
                          EscrowGL: '1010 (Segregated from 1000)',
                          FeeTier: `${(billingProfile.platformFeeBps / 100).toFixed(2)}%`,
                          PaymentRails: billingProfile.allowedPaymentMethods.join(', '),
                        },
                      ],
                locale: locale === 'ar' ? 'ar' : 'en',
              });
            };

            return (
              <div className="space-y-6 min-w-0">
                <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  {/* Sovereign DB Vault & KMS Envelope */}
                  <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/90 p-5 space-y-3 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-black text-amber-300 flex items-center gap-2 min-w-0">
                        <Database className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="truncate">{t('Sovereign DB Vault & TLS', 'خزنة قاعدة البيانات السيادية وTLS')}</span>
                      </h3>
                      <span className="rounded-lg border border-emerald-500/35 bg-emerald-950/50 px-2 py-0.5 text-[10px] font-bold text-emerald-300 shrink-0">
                        TLS: REQUIRE
                      </span>
                    </div>
                    <div className="space-y-1.5 text-xs text-slate-300">
                      <div>
                        <span className="text-slate-400">{t('Isolation Mode:', 'وضع العزل:')} </span>
                        <span className="font-mono font-bold text-amber-200">
                          {dbRouting?.isolation_mode || 'ISOLATED_LOCAL_DB'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">{t('Database:', 'قاعدة البيانات:')} </span>
                        <span className="font-mono font-bold text-slate-100 break-all" dir="ltr">
                          {isolatedDbName || dbRouting?.isolated_db_path || `trucker_tenant_${tenant.slug}`}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">{t('Envelope Key:', 'مفتاح التشفير:')} </span>
                        <span className="font-mono text-emerald-300">enc:dek:v1 (AES-256-GCM)</span>
                      </div>
                    </div>
                  </div>

                  {/* Tenant Qualification & Sealed-Tender Readiness */}
                  <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/90 p-5 space-y-3 min-w-0">
                    <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>{t('Tenant Qualification & Tender Readiness', 'التأهيل القانوني وجاهزية المناقصات')}</span>
                    </h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {isTenantKybApproved(tenant)
                        ? isUnNgoIdentity
                          ? t(
                            'KYB Approved · Authorized for sealed humanitarian tenders, customs exemptions, and Maker-Checker awards.',
                            'التوثيق القانوني معتمد · مؤهل لإصدار المناقصات الإغاثية المختومة والإعفاءات الجمركية وموافقات صانع-مدقق.'
                          )
                          : capability.canonicalType === 'SHIPPER_COMMERCIAL' || capability.canonicalType === 'WAREHOUSE_OPERATOR'
                            ? t(
                              'KYB Approved · Authorized for commercial freight tenders, escrow shipments, and sovereign customs clearance.',
                              'التوثيق القانوني معتمد · مؤهل لإصدار المناقصات التجارية وشحنات الضمان والتخليص الجمركي.'
                            )
                            : t(
                              `KYB Approved · ${certifiedTrucksCount}/5 certified trucks ready for sealed UN/NGO tendering and Maker-Checker awards.`,
                              `التوثيق القانوني معتمد · ${certifiedTrucksCount}/5 شاحنات معتمدة جاهزة للمناقصات المختومة وموافقات صانع-مدقق.`
                            )
                        : isUnNgoIdentity
                          ? t(
                            'Complete KYB dossier submission to unlock sealed humanitarian tenders and customs exemptions.',
                            'أكمل ملف التوثيق القانوني (KYB) لتفعيل المناقصات الإغاثية المختومة والإعفاءات الجمركية.'
                          )
                          : capability.canonicalType === 'SHIPPER_COMMERCIAL' || capability.canonicalType === 'WAREHOUSE_OPERATOR'
                            ? t(
                              'Complete KYB dossier submission to unlock commercial freight tenders and sovereign customs clearance.',
                              'أكمل ملف التوثيق القانوني (KYB) لتفعيل المناقصات التجارية والتخليص الجمركي السيادي.'
                            )
                            : t(
                              'Complete KYB dossier submission to unlock sealed UN/NGO tenders and sovereign customs clearance.',
                              'أكمل ملف التوثيق القانوني (KYB) لتفعيل المناقصات المختومة والتخليص الجمركي السيادي.'
                            )}
                    </p>
                    <button
                      type="button"
                      onClick={() => selectTab('KYB')}
                      className="w-full rounded-xl border border-amber-500/40 bg-slate-900 px-3 py-2 text-xs font-extrabold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
                    >
                      {t('Open KYB Qualification Dossier', 'فتح ملف التأهيل القانوني (KYB)')}
                    </button>
                  </div>

                  {/* Third Vault Card: Fleet Plan Quota ONLY for road fleet/bidder tenants; Escrow & Governance Entitlement for UN/NGO & all non-fleet tenants */}
                  {userAccess.canSeeFleetQuotaMeters && billingProfile.showsFleetProPaywall ? (
                    <div className="theme-card rounded-2xl border border-amber-500/35 bg-slate-950/90 p-5 space-y-3 min-w-0">
                      <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>{t('Billing Gate & Fleet Plan Quota', 'بوابة الفوترة وسقف الأسطول')}</span>
                      </h3>
                      <div className="text-xs text-slate-300 space-y-1">
                        <div>
                          <span className="text-slate-400">{t('Active Plan:', 'الباقة الحالية:')} </span>
                          <span className="font-bold text-amber-200">
                            {t(truckQuota.tierNameEn, truckQuota.tierNameAr)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">{t('Active Fleet Quota:', 'سقف الأسطول النشط:')} </span>
                          <span className="font-mono font-bold text-slate-100">
                            {truckQuota.maxActiveTrucks === -1
                              ? `${activeTrucks.length} / ∞`
                              : `${activeTrucks.length} / ${truckQuota.maxActiveTrucks}`}
                          </span>
                        </div>
                      </div>
                      {userAccess.canSeeFleetUpgradeModal ? (
                        <button
                          type="button"
                          onClick={() => setShowUpgradeModal(true)}
                          className="w-full rounded-xl bg-amber-500 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-400 cursor-pointer"
                        >
                          {t('Manage Fleet Plan & Billing Gate', 'إدارة باقة الأسطول وبوابة الترقية')}
                        </button>
                      ) : (
                        <div className="rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-[11px] font-bold text-slate-400">
                          {t('Plan changes require Organization Admin role.', 'تعديل الباقة يتطلب صلاحية مدير المؤسسة.')}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="theme-card rounded-2xl border border-emerald-500/35 bg-slate-950/90 p-5 space-y-3 min-w-0">
                      <h3 className="text-sm font-black text-emerald-300 flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>
                          {isUnNgoIdentity
                            ? t('Humanitarian 0% Fee & 1010 Escrow Policy', 'سياسة الإغاثة 0% وعزل الضمان 1010')
                            : t('Organization Entitlement & 1010 Escrow Vault', 'صلاحيات المؤسسة وعزل الضمان 1010')}
                        </span>
                      </h3>
                      <div className="text-xs text-slate-300 space-y-1.5">
                        <div>
                          <span className="text-slate-400">{t('Workspace Scope:', 'نطاق المؤسسة:')} </span>
                          <span className="font-bold text-amber-200">
                            {t(personaMeta.workspaceBadgeEn, personaMeta.workspaceBadgeAr)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">{t('Platform Fee Tier:', 'هيكل الرسوم:')} </span>
                          <span className="font-mono font-bold text-emerald-300">
                            {billingProfile.humanitarianZeroFeeLocked
                              ? t('0.00% Humanitarian Exemption Locked', '0.00% إعفاء إنساني مقفل')
                              : `${(billingProfile.platformFeeBps / 100).toFixed(2)}% · 1010 Escrow Segregated`}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">{t('Active User Governance:', 'صلاحية المستخدم الحالي:')} </span>
                          <span className="font-mono font-bold text-slate-100">
                            {billingProfile.roleClass} · GL 1010 ≠ 1000
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectTab(capability.primaryCtaTab as WorkspaceTab)}
                        className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-black text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        {isUnNgoIdentity
                          ? t('Open Sealed Tenders & Exemptions Desk', 'فتح مكتب المناقصات المختومة والإعفاءات')
                          : t(`Open ${capability.primaryCtaEn.replace(/^\+\s*/, '')}`, `فتح ${capability.primaryCtaAr.replace(/^\+\s*/, '')}`)}
                      </button>
                    </div>
                  )}
                </section>

                {/* Scoped Payment Rails, Maker-Checker SoD & PDF/XLSX Statement Export */}
                <section className="rounded-2xl border border-amber-500/30 bg-slate-950/90 p-5 space-y-4 min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
                        <Wallet className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          {t(
                            'Tenant Payment Rails, Escrow Segregation (GL 1010 ≠ 1000) & Statement Export',
                            'قنوات الدفع المصرّح بها، فصل الضمان (1010 ≠ 1000) وتصدير الكشوفات'
                          )}
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400">
                        {t(billingProfile.billingBadgeEn, billingProfile.billingBadgeAr)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleExportTenantFinanceXlsx}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-extrabold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('Export Finance .xlsx', 'تصدير Excel')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExportTenantFinancePdf}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('Export Statement PDF', 'طباعة كشف PDF')}</span>
                      </button>
                      {billingProfile.canRecordOrRefundPayments && shipments[0] && (
                        <button
                          type="button"
                          onClick={() => setPaymentModalOp({ id: shipments[0].id, ref: shipments[0].ref })}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('Pay / Hold / Refund', 'الدفع / التجميد / الاسترداد')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {allowedMethodsMeta.map((pm) => (
                      <span
                        key={pm.code}
                        className="rounded-lg border border-amber-500/25 bg-slate-900 px-2.5 py-1 font-bold text-slate-200 inline-flex items-center gap-1.5"
                      >
                        <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                        <span>{t(pm.labelEn, pm.labelAr)}</span>
                      </span>
                    ))}
                    {!billingProfile.canPostAccountingActions && (
                      <span className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-bold text-slate-400 inline-flex items-center gap-1">
                        <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                        <span>{t('Read-Only Finance Mode (Checker/Admin Required to Post)', 'وضع قراءة فقط (الترحيل يتطلب مدقق/مدير)')}</span>
                      </span>
                    )}
                  </div>
                </section>

                {/* Live US GAAP Double-Entry Escrow & Ledger Desk (Scoped per Tenant & Role) */}
                <AccountingEscrowLedgerPanel
                  mode={ledgerMode}
                  tenantSlug={tenant.slug}
                  tenantType={capability.canonicalType}
                />
              </div>
            );
          })()}

          {activeTab === 'KYB' && (
            <TenantKybVerificationPanel
              tenant={tenant}
              initialDossier={initialKybDossier}
              onDossierUpdated={(updatedDossier) => {
                setTenant((prev) => ({
                  ...prev,
                  kyb_status: updatedDossier.kyb_status,
                  kyc_verified: updatedDossier.kyb_status === 'APPROVED',
                  kyb_dossier: updatedDossier,
                }));
              }}
            />
          )}

          {/* ===================================================================== */}
          {/* TAB 5: OPERATIONAL CHAT HUB */}
          {/* ===================================================================== */}
          {activeTab === 'CHAT' && (
            <section className="space-y-4">
              <ScopedChatAndSolverPanel
                locale={locale === 'ar' ? 'ar' : 'en'}
                tenantSlug={tenant.slug}
              />
              <VoiceCopilotControlPanel
                locale={locale === 'ar' ? 'ar' : 'en'}
                tenantSlug={tenant.slug}
              />
              <OperationCommunicationHub
                operationId={`tenant-${tenant.slug}`}
                operationRef={tenant.slug.toUpperCase()}
                routeLabel={t(`${tenant.name_en} Dispatch Channel`, `غرفة عمليات ${tenant.name_ar}`)}
                partnerPhone={orgPhone}
                partnerEmail={orgEmail}
              />
            </section>
          )}

          {/* ===================================================================== */}
          {/* TAB 5: ORGANIZATION & BRANDING CONTROL PANEL */}
          {/* ===================================================================== */}
          {activeTab === 'BRANDING' && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form onSubmit={handleSaveOrganization} className="lg:col-span-8 lightable-card rounded-3xl p-6 space-y-5">
                <h2 className="text-lg font-extrabold flex items-center gap-2">
                  <Palette className="w-5 h-5" style={{ color: primaryColor }} />
                  <span>{t('Organization Profile & Brand Identity', 'إعدادات المؤسسة والهوية البصرية')}</span>
                </h2>

                {orgFeedback && (
                  <div
                    className={`p-3 rounded-xl text-xs font-bold border ${orgFeedback.kind === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400'
                      }`}
                  >
                    {orgFeedback.text}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="font-semibold block mb-1">{t('Company Name (Arabic)', 'اسم المؤسسة (بالعربية)')}</label>
                    <input
                      value={orgNameAr}
                      onChange={(e) => setOrgNameAr(e.target.value)}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Company Name (English)', 'اسم المؤسسة (بالإنجليزية)')}</label>
                    <input
                      value={orgNameEn}
                      onChange={(e) => setOrgNameEn(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Tagline (Arabic)', 'الشعار النصي (بالعربية)')}</label>
                    <input
                      value={orgTaglineAr}
                      onChange={(e) => setOrgTaglineAr(e.target.value)}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Tagline (English)', 'الشعار النصي (بالإنجليزية)')}</label>
                    <input
                      value={orgTaglineEn}
                      onChange={(e) => setOrgTaglineEn(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('WhatsApp / Dispatch Phone', 'رقم الواتساب والتشغيل')}</label>
                    <input
                      value={orgPhone}
                      onChange={(e) => setOrgPhone(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Contact Email', 'البريد الإلكتروني الرسمي')}</label>
                    <input
                      type="email"
                      value={orgEmail}
                      onChange={(e) => setOrgEmail(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Corridors (Arabic, comma-separated)', 'الممرات وخطوط النقل (بالعربية)')}</label>
                    <input
                      value={orgCorridorsAr}
                      onChange={(e) => setOrgCorridorsAr(e.target.value)}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Corridors (English, comma-separated)', 'الممرات وخطوط النقل (بالإنجليزية)')}</label>
                    <input
                      value={orgCorridorsEn}
                      onChange={(e) => setOrgCorridorsEn(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex-1">
                      <label className="font-semibold block mb-1">{t('Primary Brand Color', 'اللون الرئيسي')}</label>
                      <input
                        type="color"
                        value={orgPrimaryColor}
                        onChange={(e) => setOrgPrimaryColor(e.target.value)}
                        className="h-10 w-full rounded-xl cursor-pointer border border-[var(--border-subtle)] bg-transparent"
                      />
                    </div>
                    <div className="flex-1">
                      <label className="font-semibold block mb-1">{t('Accent Color', 'اللون الثانوي')}</label>
                      <input
                        type="color"
                        value={orgAccentColor}
                        onChange={(e) => setOrgAccentColor(e.target.value)}
                        className="h-10 w-full rounded-xl cursor-pointer border border-[var(--border-subtle)] bg-transparent"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">{t('Upload Organization Logo (PNG/JPG/WebP)', 'رفع شعار المؤسسة')}</label>
                    <label className="theme-input w-full rounded-xl px-3.5 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer hover:border-amber-500/60">
                      <Upload className="w-4 h-4 text-amber-500" />
                      <span>{uploadingLogo ? t('Uploading...', 'جاري الرفع...') : t('Choose Logo Image', 'اختر صورة الشعار')}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleLogoUpload(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>
                </div>

                {userAccess.canManageBranding ? (
                  <button
                    type="submit"
                    disabled={savingOrg}
                    className="px-6 py-3 rounded-xl text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingOrg ? t('Saving...', 'جاري الحفظ...') : t('Save Organization Profile', 'حفظ إعدادات المؤسسة')}</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-amber-500/30 bg-slate-900/80 px-4 py-2.5 text-xs text-slate-300">
                    {t(
                      'Organization profile edits require an Admin role.',
                      'تعديل إعدادات المؤسسة والهوية البصرية يتطلب صلاحية مدير المؤسسة.'
                    )}
                  </div>
                )}
              </form>

              {/* Right Column: Theme Engine Sync & Isolated DB Status */}
              <aside className="lg:col-span-4 space-y-4 text-xs">
                <div className="lightable-card rounded-3xl p-5 space-y-3">
                  <div className="font-extrabold text-sm">{t('3-Mode Theme Switcher (Synced across .trucker-ye.online)', 'محرك السمات الثلاثي (متزامن عبر النطاقات)')}</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'dark', icon: Moon, en: 'Dark', ar: 'داكن' },
                        { id: 'light', icon: Sun, en: 'Light', ar: 'فاتح' },
                        { id: 'desert', icon: Sparkles, en: 'Desert', ar: 'صحراوي' },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTheme(opt.id)}
                          className={`py-2.5 px-2 rounded-xl font-bold inline-flex flex-col items-center gap-1 border cursor-pointer transition-colors ${active
                            ? 'bg-amber-500 text-slate-950 border-transparent'
                            : 'theme-surface theme-muted hover:text-[var(--text-primary)]'
                            }`}
                        >
                          <Icon className="w-4 h-4" />
                          <span>{t(opt.en, opt.ar)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lightable-card rounded-3xl p-5 space-y-3">
                  <div className="font-extrabold text-sm flex items-center gap-2">
                    <Globe2 className="w-4 h-4" style={{ color: accentColor }} />
                    <span>{t('Sovereign Subdomain & DB Status', 'النطاق الفرعي وعزل البيانات')}</span>
                  </div>
                  <div className="space-y-2">
                    <div>
                      <div className="theme-muted">{t('Public Home Page', 'الصفحة الرئيسية المستقلة')}</div>
                      <div className="font-mono text-amber-600 dark:text-amber-400 break-all" dir="ltr">
                        {subdomainOrigin}/
                      </div>
                    </div>
                    <div>
                      <div className="theme-muted">{t('Client Portal', 'بوابة العملاء')}</div>
                      <div className="font-mono text-emerald-600 dark:text-emerald-400 break-all" dir="ltr">
                        {subdomainOrigin}/client-portal
                      </div>
                    </div>
                    <div>
                      <div className="theme-muted">{t('Isolated PostgreSQL Database', 'قاعدة البيانات المعزولة')}</div>
                      <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400" dir="ltr">
                        {dbNameDisplay}
                      </div>
                    </div>
                    <div>
                      <div className="theme-muted">{t('Wildcard TLS & Routing', 'شهادة TLS والتوجيه السيادي')}</div>
                      <div className="font-bold text-emerald-600 dark:text-emerald-400">
                        {t('HTTPS Active · *.trucker-ye.online', 'مفعّل HTTPS · *.trucker-ye.online')}
                      </div>
                    </div>
                  </div>
                </div>
              </aside>
            </section>
          )}
        </div>
      </div>

      {/* Free-Tier 1-Truck Upgrade Gate Modal — STRICTLY mounted ONLY for road fleet/bidder tenants & admin roles */}
      {userAccess.canSeeFleetUpgradeModal && showUpgradeModal && (
        <FleetUpgradeGateModal
          open={showUpgradeModal}
          onClose={() => setShowUpgradeModal(false)}
          activeTrucksCount={activeTrucks.length}
          maxActiveTrucks={truckQuota.maxActiveTrucks > 0 ? truckQuota.maxActiveTrucks : 1}
          tierNameEn={truckQuota.tierNameEn}
          tierNameAr={truckQuota.tierNameAr}
          upgradeUrl={truckQuota.upgradeUrl}
          tenantType={capability.canonicalType}
          userRole={roleLabel}
        />
      )}

      {/* Register New Truck Modal — STRICTLY gated to fleet-capable tenants & non-viewer roles */}
      {capability.showsFleetWidgets && userAccess.canMutateFleet && showRegisterTruckModal && (() => {
        const activePricingSpec =
          TRUCK_REGISTRATION_PRICING_MODELS.find((m) => m.code === newPricingModel) ||
          TRUCK_REGISTRATION_PRICING_MODELS[0];
        return (
          <div
            role="dialog"
            aria-modal="true"
            dir={locale === 'ar' ? 'rtl' : 'ltr'}
            className="fixed inset-0 z-[90] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowRegisterTruckModal(false)}
          >
            <form
              onSubmit={handleRegisterTruck}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-3xl border border-amber-500/35 bg-slate-950 text-slate-100 p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <h3 className="text-base font-extrabold text-slate-100 flex items-center gap-2">
                  <Truck className="w-5 h-5 text-amber-400 shrink-0" />
                  <span>{t('Register New Commercial Truck', 'تسجيل شاحنة تجارية جديدة')}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowRegisterTruckModal(false)}
                  className="p-1.5 rounded-xl border border-slate-800 bg-slate-900 text-slate-300 hover:border-amber-500/40 hover:text-amber-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-200 block mb-1">{t('Plate Number *', 'رقم اللوحة *')}</label>
                  <input
                    required
                    value={newPlate}
                    onChange={(e) => setNewPlate(e.target.value)}
                    placeholder="1/46851"
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-200 block mb-1">{t('Make & Model *', 'الماركة والموديل *')}</label>
                  <input
                    required
                    value={newModel}
                    onChange={(e) => setNewModel(e.target.value)}
                    placeholder="Fuso / Mercedes Actros"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <EquipmentSelect
                    locale={locale}
                    label={t('Equipment / Truck Type', 'نوع الشاحنة / المقطورة')}
                    value={newTruckType}
                    onChange={setNewTruckType}
                    allowOther
                    customEquipmentLabel={newCustomEquipmentLabel}
                    onCustomEquipmentLabelChange={setNewCustomEquipmentLabel}
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-200 block mb-1">{t('Payload Capacity (kg)', 'الحمولة القصوى (كجم)')}</label>
                  <input
                    type="number"
                    min="1000"
                    value={newPayloadKg}
                    onChange={(e) => setNewPayloadKg(e.target.value)}
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-200 block mb-1">{t('VIN / Chassis No.', 'رقم الشاصي (VIN)')}</label>
                  <input
                    value={newVin}
                    onChange={(e) => setNewVin(e.target.value)}
                    placeholder={t('Optional', 'اختياري')}
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                {/* Multi-Option Pricing Model Selector (11 Models including OTHER / أخرى) */}
                <div className="sm:col-span-2 rounded-2xl border border-amber-500/25 bg-slate-900/75 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="font-extrabold text-amber-400">
                      {t('Pricing Model & Rate Card *', 'نموذج التسعير وبطاقة الأسعار *')}
                    </label>
                    <span className="font-mono text-[10px] text-slate-400">
                      {t(activePricingSpec.unitHintEn, activePricingSpec.unitHintAr)}
                    </span>
                  </div>

                  <ObsidianSelect
                    value={newPricingModel}
                    onChange={(val) => {
                      const nextModel = val as TruckRegistrationPricingModel;
                      setNewPricingModel(nextModel);
                      if (nextModel === 'DAILY_RATE') setNewPrimaryRateUsd(newDailyUsd || '450');
                      else if (nextModel === 'PER_KM') setNewPrimaryRateUsd(newPerKmUsd || '2.2');
                      else if (nextModel === 'PER_MT') setNewPrimaryRateUsd('28');
                      else if (nextModel === 'PER_CBM') setNewPrimaryRateUsd('19');
                      else if (nextModel === 'PER_PALLET') setNewPrimaryRateUsd('34');
                      else if (nextModel === 'HOURLY_STANDBY') setNewPrimaryRateUsd('35');
                      else if (nextModel === 'PER_TRIP' || nextModel === 'PER_LANE' || nextModel === 'CHARTER_LUMP_SUM') {
                        setNewPrimaryRateUsd('950');
                      }
                    }}
                    locale={locale}
                    options={TRUCK_REGISTRATION_PRICING_MODELS.map((m) => ({
                      value: m.code,
                      label: t(m.labelEn, m.labelAr),
                    }))}
                  />

                  {/* Dynamic Rate Inputs based on selected pricing_model */}
                  {newPricingModel === 'DAILY_RATE' || newPricingModel === 'PER_KM' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="font-semibold text-slate-200 block mb-1">
                          {t('Daily Rate (USD)', 'التسعيرة اليومية (دولار)')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={newDailyUsd}
                          onChange={(e) => setNewDailyUsd(e.target.value)}
                          dir="ltr"
                          className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-slate-200 block mb-1">
                          {t('Per-Km Rate (USD)', 'سعر الكيلومتر (دولار)')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.05"
                          value={newPerKmUsd}
                          onChange={(e) => setNewPerKmUsd(e.target.value)}
                          dir="ltr"
                          className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : newPricingModel === 'OTHER' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="font-semibold text-amber-300 block mb-1">
                          {t('Custom Pricing Basis *', 'أساس التسعير المخصص *')}
                        </label>
                        <input
                          required
                          value={newCustomPricingLabel}
                          onChange={(e) => setNewCustomPricingLabel(e.target.value)}
                          placeholder={t('e.g. Per Container / Escort Fee', 'مثال: لكل حاوية / مرافقة أمنية')}
                          className="w-full rounded-xl border border-amber-500/40 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-amber-300 block mb-1">
                          {t('Custom Rate Unit *', 'وحدة التسعير المخصصة *')}
                        </label>
                        <input
                          required
                          value={newCustomRateUnit}
                          onChange={(e) => setNewCustomRateUnit(e.target.value)}
                          placeholder={t('e.g. USD / Lot or USD / Axle', 'مثال: دولار / شحنة أو محور')}
                          className="w-full rounded-xl border border-amber-500/40 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-slate-200 block mb-1">
                          {t('Rate Amount (USD)', 'قيمة التسعيرة (دولار)')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          value={newPrimaryRateUsd}
                          onChange={(e) => setNewPrimaryRateUsd(e.target.value)}
                          dir="ltr"
                          className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="font-semibold text-slate-200 block mb-1">
                          {t(activePricingSpec.rateLabelEn, activePricingSpec.rateLabelAr)}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          value={newPrimaryRateUsd}
                          onChange={(e) => setNewPrimaryRateUsd(e.target.value)}
                          dir="ltr"
                          className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-slate-200 block mb-1">
                          {t('Fallback Per-Km Rate (USD)', 'سعر الكيلومتر الاحتياطي (دولار)')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.05"
                          value={newPerKmUsd}
                          onChange={(e) => setNewPerKmUsd(e.target.value)}
                          dir="ltr"
                          className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                      {newPricingModel === 'PER_LANE' && (
                        <>
                          <div>
                            <label className="font-semibold text-slate-200 block mb-1">
                              {t('Lane Origin', 'نقطة انطلاق المسار')}
                            </label>
                            <input
                              value={newLaneOrigin}
                              onChange={(e) => setNewLaneOrigin(e.target.value)}
                              placeholder={t('e.g. Aden Port / Salalah', 'مثال: ميناء عدن / صلالة')}
                              className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-slate-200 block mb-1">
                              {t('Lane Destination', 'وجهة المسار')}
                            </label>
                            <input
                              value={newLaneDestination}
                              onChange={(e) => setNewLaneDestination(e.target.value)}
                              placeholder={t("e.g. Sana'a / Marib", 'مثال: صنعاء / مأرب')}
                              className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="font-semibold text-slate-200 block mb-1">{t('Driver Name', 'اسم السائق')}</label>
                  <input
                    value={newDriverName}
                    onChange={(e) => setNewDriverName(e.target.value)}
                    placeholder={tenant.name_ar}
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-200 block mb-1">{t('Driver Phone', 'هاتف السائق')}</label>
                  <input
                    value={newDriverPhone}
                    onChange={(e) => setNewDriverPhone(e.target.value)}
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-xs pt-1 text-slate-200">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newGccApproved}
                    onChange={(e) => setNewGccApproved(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>{t('GCC Cross-Border Approved', 'معتمد للعبور الخليجي')}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newUnNgoCertified}
                    onChange={(e) => setNewUnNgoCertified(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>{t('UN / NGO Certified Unit', 'شاحنة معتمدة للمنظمات')}</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowRegisterTruckModal(false)}
                  className="px-4 py-2 rounded-xl border border-amber-500/30 bg-slate-900 text-slate-200 hover:border-amber-400 hover:text-amber-300 text-xs font-bold cursor-pointer transition-colors"
                >
                  {t('Cancel', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={registeringTruck}
                  className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-60 transition-colors"
                >
                  {registeringTruck ? t('Registering...', 'جاري التسجيل...') : t('Register Truck', 'تسجيل الشاحنة')}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Scoped Payment Lifecycle Modal (Pay / Hold / Refund / Receipt) */}
      {paymentModalOp && (
        <PaymentLifecycleModal
          open={Boolean(paymentModalOp)}
          operationId={paymentModalOp.id}
          operationRef={paymentModalOp.ref}
          onClose={() => setPaymentModalOp(null)}
        />
      )}

      {/* Full Truck Control Panel Modal (Identity/Specs, Media Upload, Pricing, Archive/Restore, Guarded Delete) */}
      {capability.showsFleetWidgets && selectedTruck && (
        <TruckControlPanelModal
          truck={selectedTruck}
          tenantType={capability.canonicalType}
          readOnly={!userAccess.canMutateFleet}
          onClose={() => setSelectedTruck(null)}
          onUpdated={(updated) => {
            setTrucks((prev) =>
              prev.map((item) =>
                item.id === updated.id
                  ? { ...item, ...updated, is_public_listed: item.is_public_listed }
                  : item
              )
            );
            setSelectedTruck((prev) =>
              prev ? { ...prev, ...updated, is_public_listed: prev.is_public_listed } : null
            );
          }}
          onDeleted={(deletedId) => {
            setTrucks((prev) => prev.filter((item) => item.id !== deletedId));
            setSelectedTruck(null);
            setFleetFeedback({
              kind: 'ok',
              text: t('Truck unit removed from tenant database.', 'تم حذف الشاحنة من قاعدة بيانات المؤسسة.'),
            });
          }}
        />
      )}
    </TenantStandaloneShell>
  );
}
