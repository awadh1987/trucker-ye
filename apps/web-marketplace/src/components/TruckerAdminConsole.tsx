'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  Download,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  type AdminAuditLogEntry,
  type CurrencyCode,
  type DriverRosterRecord,
  type FleetAdminPermissions,
  type OrgSubUserRecord,
  type PermissionAccessLevel,
  type PlatformPricingConfig,
  type PostedJournalEntry,
  type ResolvedFeeSchedule,
  type ShipmentSummary,
  type TenantPublicProfile,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { EquipmentSelect } from './EquipmentSelect';
import { PortalSidebarShell } from './PortalSidebarShell';
import { UsersAndItemsGovernancePanel } from './UsersAndItemsGovernancePanel';
import { EmailTemplatesConfigPanel } from './EmailTemplatesConfigPanel';
import { SubscriptionPricingShowcase } from './SubscriptionPricingShowcase';
import { TruckControlPanelModal } from './TruckControlPanelModal';

interface FleetOverviewPayload {
  tenantSlug: string;
  tenant: TenantPublicProfile | null;
  actor: {
    id: string;
    name: string;
    role: string;
    payoutCurrency: CurrencyCode;
    isHybrid: boolean;
  };
  trucks: TruckUnitSummary[];
  drivers: DriverRosterRecord[];
  subUsers: OrgSubUserRecord[];
  shipments: ShipmentSummary[];
  journals: PostedJournalEntry[];
  pricingConfig: PlatformPricingConfig;
  feeSchedule?: ResolvedFeeSchedule;
  financials: {
    grossReceivableCents: number;
    commissionCents: number;
    fuelAdvancesCents: number;
    netSettlementCents: number;
  };
  auditLogs: AdminAuditLogEntry[];
}

type FleetTab = 'equipment' | 'drivers' | 'rbac' | 'financials' | 'billing' | 'governance' | 'email';

const ACCESS_LEVELS: PermissionAccessLevel[] = ['NONE', 'READ', 'WRITE', 'APPROVE'];

export function TruckerAdminConsole({ tenantSlug }: { tenantSlug?: string }) {
  const { t, locale, isAr, formatMoney, authFetch, user } = useTrucker();
  const [tab, setTab] = useState<FleetTab>('equipment');
  const [data, setData] = useState<FleetOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [controlPanelTruck, setControlPanelTruck] = useState<TruckUnitSummary | null>(null);

  // Add equipment form
  const [newPlate, setNewPlate] = useState('');
  const [newModel, setNewModel] = useState('');
  const [newVin, setNewVin] = useState('');
  const [newType, setNewType] = useState('FLATBED_12M');
  const [newPayloadKg, setNewPayloadKg] = useState('32000');
  const [newRateUsd, setNewRateUsd] = useState('680');
  const [newInspectionExpiry, setNewInspectionExpiry] = useState('2027-06-30');
  const [newEldStatus, setNewEldStatus] = useState<'CONNECTED' | 'IDLE' | 'OFFLINE'>('CONNECTED');

  // Add driver form
  const [drvNameEn, setDrvNameEn] = useState('');
  const [drvNameAr, setDrvNameAr] = useState('');
  const [drvPhone, setDrvPhone] = useState('+96777');
  const [drvLicense, setDrvLicense] = useState('');
  const [drvExpiry, setDrvExpiry] = useState('2028-03-31');
  const [drvTruckId, setDrvTruckId] = useState('');

  // Invite sub-user form
  const [subNameEn, setSubNameEn] = useState('');
  const [subEmail, setSubEmail] = useState('');
  const [subPhone, setSubPhone] = useState('+96777');
  const [subRoleTitle, setSubRoleTitle] = useState('DISPATCHER');
  const [subPerms, setSubPerms] = useState<FleetAdminPermissions>({
    fleet: 'WRITE',
    loadsBidding: 'WRITE',
    liveGps: 'READ',
    epodDocs: 'WRITE',
    payoutsQuickpay: 'READ',
  });

  const [payoutCurrency, setPayoutCurrency] = useState<CurrencyCode>('USD');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorCode(null);
    setErrorMessage('');
    try {
      const qs = tenantSlug ? `?tenant_slug=${encodeURIComponent(tenantSlug)}` : '';
      const res = await authFetch(`/v2/admin/fleet/overview${qs}`);
      const json = await res.json();
      if (!res.ok) {
        setErrorCode(res.status);
        setErrorMessage(json?.detail || t('Access denied to Fleet Admin.', 'تم رفض الوصول إلى إدارة الأسطول.'));
        setData(null);
        return;
      }
      const payload = json as FleetOverviewPayload;
      setData(payload);
      setPayoutCurrency(payload.actor.payoutCurrency || 'USD');
    } catch {
      setErrorCode(500);
      setErrorMessage(t('Unable to load Fleet Admin workspace.', 'تعذر تحميل لوحة إدارة الأسطول.'));
    } finally {
      setLoading(false);
    }
  }, [authFetch, t, tenantSlug]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, user?.id]);

  const effectiveSlug = tenantSlug || data?.tenantSlug;

  const handleAddTruck = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('add-truck');
    setStatusBanner(null);
    try {
      const rateCents = Math.max(1000, Math.round(Number(newRateUsd || 0) * 100));
      const res = await authFetch('/v2/admin/fleet/equipment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          plate: newPlate,
          model: newModel,
          vin: newVin,
          type: newType,
          payload_kg: Number(newPayloadKg || 30000),
          rate_cents: rateCents,
          inspection_expires_at: newInspectionExpiry,
          eld_device_status: newEldStatus,
          public_marketplace_visible: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Failed to add truck.', 'تعذر إضافة الشاحنة.') });
        return;
      }
      setNewPlate('');
      setNewModel('');
      setNewVin('');
      setStatusBanner({
        tone: 'ok',
        text: t(`Added unit ${json.truck?.plate} to your fleet.`, `تمت إضافة الشاحنة ${json.truck?.plate} للأسطول.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleTruckVisibility = async (truck: TruckUnitSummary) => {
    setBusyKey(`vis-${truck.id}`);
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/fleet/equipment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          truck_id: truck.id,
          public_marketplace_visible: !(truck.publicMarketplaceVisible ?? true),
        }),
      });
      if (res.ok) {
        await loadOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateTruckEld = async (truck: TruckUnitSummary, eld: 'CONNECTED' | 'IDLE' | 'OFFLINE') => {
    setBusyKey(`eld-${truck.id}`);
    try {
      const res = await authFetch('/v2/admin/fleet/equipment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          truck_id: truck.id,
          eld_device_status: eld,
        }),
      });
      if (res.ok) await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('add-driver');
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/fleet/drivers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          full_name_en: drvNameEn,
          full_name_ar: drvNameAr || drvNameEn,
          phone: drvPhone,
          license_number: drvLicense,
          license_expires_at: drvExpiry,
          assigned_truck_id: drvTruckId || undefined,
          gcc_border_permit: true,
          compliance_verified: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not add driver.', 'تعذر إضافة السائق.') });
        return;
      }
      setDrvNameEn('');
      setDrvNameAr('');
      setDrvLicense('');
      setDrvTruckId('');
      setStatusBanner({
        tone: 'ok',
        text: t('Driver added to roster and audit log updated.', 'تمت إضافة السائق إلى السجل وتحديث سجل التدقيق.'),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssignDriverTruck = async (driverId: string, truckId: string) => {
    setBusyKey(`drv-${driverId}`);
    try {
      await authFetch('/v2/admin/fleet/drivers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          driver_id: driverId,
          assigned_truck_id: truckId,
        }),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleDriverCompliance = async (driver: DriverRosterRecord) => {
    setBusyKey(`drv-comp-${driver.id}`);
    try {
      await authFetch('/v2/admin/fleet/drivers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          driver_id: driver.id,
          compliance_verified: !driver.complianceVerified,
        }),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleInviteSubUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('add-sub');
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/fleet/sub-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          full_name_en: subNameEn,
          full_name_ar: subNameEn,
          email: subEmail,
          phone: subPhone,
          role_title: subRoleTitle,
          fleet_permissions: subPerms,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not invite team member.', 'تعذر دعوة المستخدم.') });
        return;
      }
      setSubNameEn('');
      setSubEmail('');
      setStatusBanner({
        tone: 'ok',
        text: t(`Invited ${json.subUser?.email} with scoped fleet RBAC.`, `تمت دعوة ${json.subUser?.email} بصلاحيات محددة.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateSubUserPermission = async (
    sub: OrgSubUserRecord,
    moduleKey: keyof FleetAdminPermissions,
    level: PermissionAccessLevel
  ) => {
    setBusyKey(`sub-${sub.id}-${moduleKey}`);
    const nextPerms: FleetAdminPermissions = {
      fleet: sub.fleetPermissions?.fleet || 'READ',
      loadsBidding: sub.fleetPermissions?.loadsBidding || 'READ',
      liveGps: sub.fleetPermissions?.liveGps || 'READ',
      epodDocs: sub.fleetPermissions?.epodDocs || 'READ',
      payoutsQuickpay: sub.fleetPermissions?.payoutsQuickpay || 'NONE',
      [moduleKey]: level,
    };
    try {
      await authFetch('/v2/admin/fleet/sub-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          sub_user_id: sub.id,
          fleet_permissions: nextPerms,
        }),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePayoutCurrency = async () => {
    setBusyKey('save-payout');
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/fleet/payout-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          payout_currency: payoutCurrency,
        }),
      });
      if (res.ok) {
        setStatusBanner({
          tone: 'ok',
          text: t(
            `Preferred settlement currency saved as ${payoutCurrency}.`,
            `تم حفظ عملة التسوية المفضلة (${payoutCurrency}).`
          ),
        });
        await loadOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleExportSettlementCsv = () => {
    if (!data) return;
    const rows = [
      ['ShipmentRef', 'Route', 'Status', 'EscrowStatus', 'GrossUsdCents', 'FuelAdvanceCents', 'QuickPayElected'],
      ...data.shipments.map((s) => [
        s.ref,
        `"${s.route.replace(/"/g, '""')}"`,
        s.status,
        s.escrowStatus || 'PENDING_FUNDING',
        String(s.rate),
        String(s.fuelAdvanceCents || 0),
        s.quickpayElected ? 'YES' : 'NO',
      ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fleet-settlement-${data.tenantSlug}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const avgOnTimePct = useMemo(() => {
    if (!data || data.drivers.length === 0) return 100;
    return Math.round(
      data.drivers.reduce((acc, d) => acc + d.onTimeRatePct, 0) / data.drivers.length
    );
  }, [data]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <div className="theme-card rounded-2xl p-8 flex items-center gap-3 text-sm theme-muted">
          <RefreshCw className="w-4 h-4 animate-spin text-amber-500" />
          <span>{t('Loading Trucker / Fleet Admin Portal...', 'جاري تحميل بوابة إدارة الأسطول...')}</span>
        </div>
      </div>
    );
  }

  if (errorCode || !data) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
        <div className="theme-card rounded-2xl p-8 space-y-5 border border-rose-500/30">
          <div className="flex items-start gap-3">
            <Lock className="w-6 h-6 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-mono font-bold text-rose-500 uppercase">
                HTTP {errorCode || 403} · {t('TENANT RBAC PROTECTION', 'حماية صلاحيات الأسطول')}
              </p>
              <h1 className="text-xl font-extrabold">
                {t('Fleet Admin Access Required', 'مطلوب صلاحية مسؤول أسطول / ناقل')}
              </h1>
              <p className="text-sm theme-muted">{errorMessage}</p>
            </div>
          </div>
          <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="theme-muted">
              {t(
                'Sign in with an authorized Carrier, Fleet, or Hybrid 3PL administrator account.',
                'سجّل الدخول باستخدام حساب مسؤول أسطول أو ناقل معتمد.'
              )}
            </div>
            <Link
              href={tenantSlug ? `/${tenantSlug}/login` : '/login'}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold whitespace-nowrap shrink-0"
            >
              {t('Sign In', 'تسجيل الدخول')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const tabs: { id: FleetTab; labelEn: string; labelAr: string; icon: React.ReactNode }[] = [
    { id: 'equipment', labelEn: 'Fleet & Equipment', labelAr: 'الأسطول والمعدات', icon: <Truck className="w-4 h-4" /> },
    { id: 'drivers', labelEn: 'Driver Roster & SLA', labelAr: 'السائقون والأداء', icon: <Users className="w-4 h-4" /> },
    { id: 'rbac', labelEn: 'Sub-User RBAC', labelAr: 'صلاحيات الفريق', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'financials', labelEn: 'Settlements & Payouts', labelAr: 'التسويات والمستحقات', icon: <Wallet className="w-4 h-4" /> },
    { id: 'billing', labelEn: 'Subscription & Plan', labelAr: 'الاشتراك والباقة', icon: <Crown className="w-4 h-4" /> },
    { id: 'governance', labelEn: 'Fleet Items, Users & Pay', labelAr: 'السجلات والمستخدمون والمدفوعات', icon: <Package className="w-4 h-4" /> },
    { id: 'email', labelEn: 'Branded Email & Auto-Reply', labelAr: 'البريد المخصص والرد التلقائي', icon: <Mail className="w-4 h-4" /> },
  ];

  return (
    <PortalSidebarShell
      portalId="truck-admin"
      portalTitle={t('Fleet Admin', 'إدارة الأسطول')}
      portalSubtitle={`/${data.tenantSlug}`}
      portalIcon={<Truck className="w-4 h-4" />}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as FleetTab)}
      navItems={tabs.map((item) => ({
        id: item.id,
        label: t(item.labelEn, item.labelAr),
        icon: item.icon,
        badge:
          item.id === 'equipment'
            ? data.trucks.length
            : item.id === 'drivers'
              ? data.drivers.length
              : item.id === 'rbac'
                ? data.subUsers.length
                : undefined,
      }))}
    >
      <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="space-y-1.5">
          <div className="text-xs font-mono font-bold text-amber-500 uppercase tracking-wider">
            {t('TRUCKER / FLEET ADMIN PORTAL', 'بوابة إدارة الأسطول والناقلين')} · /{data.tenantSlug}
            {data.actor.isHybrid ? ` · ${t('HYBRID CARRIER SIDE', 'شركة هجينة — جانب الناقل')}` : ''}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            {isAr ? data.tenant?.name_ar || data.tenantSlug : data.tenant?.name_en || data.tenantSlug}
          </h1>
          <p className="text-sm theme-muted">
            {t(
              'Equipment governance, driver compliance & SLA, granular team RBAC, and integer-cent QuickPay settlement control.',
              'حوكمة الشاحنات والمعدات، سجل السائقين والالتزام، صلاحيات الفريق الدقيقة، وضبط تسويات السداد السريع.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/truck-portal"
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold hover:border-amber-500/50 whitespace-nowrap shrink-0"
          >
            {t('Carrier Dispatch Desk', 'مكتب تشغيل الشاحنات')}
          </Link>
          {data.actor.isHybrid && (
            <Link
              href={`/${data.tenantSlug}/admin/shipper`}
              className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold hover:border-emerald-500/50 whitespace-nowrap shrink-0"
            >
              {t('Switch to Shipper Admin', 'التبديل لإدارة الشاحن')}
            </Link>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('Refresh', 'تحديث')}</span>
          </button>
        </div>
      </div>

      {/* KPI Band */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Active Fleet Units', 'الشاحنات المسجلة')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums">
            {data.trucks.length}
          </p>
          <p className="text-xs theme-muted">
            {data.trucks.filter((tr) => tr.publicMarketplaceVisible ?? true).length}{' '}
            {t('visible on marketplace', 'منشورة في السوق العام')}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Fleet On-Time SLA', 'معدل الالتزام بالموعد')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-emerald-500">
            {avgOnTimePct}%
          </p>
          <p className="text-xs theme-muted">
            {data.drivers.length} {t('verified commercial drivers', 'سائق تجاري بالسجل')}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Gross Receivables', 'إجمالي المستحقات')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums" dir="ltr">
            {formatMoney(data.financials.grossReceivableCents)}
          </p>
          <p className="text-xs theme-muted font-mono tabular-nums">
            {t('Advances:', 'سلف الوقود:')} {formatMoney(data.financials.fuelAdvancesCents)}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Net Carrier Settlement', 'صافي التسوية للناقل')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-amber-500" dir="ltr">
            {formatMoney(data.financials.netSettlementCents)}
          </p>
          <p className="text-xs theme-muted font-mono tabular-nums">
            {t('Payout Currency:', 'عملة الصرف:')} {data.actor.payoutCurrency}
          </p>
        </div>
      </div>

      {/* Status feedback */}
      {statusBanner && (
        <div
          className={`p-3.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            statusBanner.tone === 'ok'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
          }`}
        >
          {statusBanner.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Navigation moved to PortalSidebarShell */}

      {/* TAB 1: FLEET & EQUIPMENT GOVERNANCE */}
      {tab === 'equipment' && (
        <div className="space-y-6">
          <form onSubmit={handleAddTruck} className="theme-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <Plus className="w-4 h-4 text-amber-500" />
                <span>{t('Register Power Unit / Trailer', 'إضافة شاحنة أو مقطورة جديدة')}</span>
              </h2>
              <span className="text-xs theme-muted font-mono">
                {t('Stored in integer USD cents', 'تُحفظ الأسعار بسنتات الدولار الصحيحة')}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                required
                value={newPlate}
                onChange={(e) => setNewPlate(e.target.value)}
                placeholder={t('Plate (e.g. YE-ADE-4410)', 'رقم اللوحة (مثال YE-ADE-4410)')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <input
                required
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
                placeholder={t('Make / Model (e.g. Mercedes Actros 2024)', 'الموديل (مثال مرسيدس أكتروس)')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs"
              />
              <input
                value={newVin}
                onChange={(e) => setNewVin(e.target.value)}
                placeholder={t('VIN / Chassis Number', 'رقم الهيكل (VIN)')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <div className="min-w-0">
                <EquipmentSelect
                  value={newType}
                  onChange={(code) => setNewType(code)}
                  locale={locale}
                  compact
                />
              </div>
              <input
                type="number"
                min={1000}
                value={newPayloadKg}
                onChange={(e) => setNewPayloadKg(e.target.value)}
                placeholder={t('Payload (kg)', 'الحمولة (كجم)')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <input
                type="number"
                min={50}
                value={newRateUsd}
                onChange={(e) => setNewRateUsd(e.target.value)}
                placeholder={t('Daily Rate (USD)', 'السعر اليومي (دولار)')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <input
                type="date"
                value={newInspectionExpiry}
                onChange={(e) => setNewInspectionExpiry(e.target.value)}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <div className="flex items-center gap-2">
                <select
                  value={newEldStatus}
                  onChange={(e) => setNewEldStatus(e.target.value as 'CONNECTED' | 'IDLE' | 'OFFLINE')}
                  className="theme-input rounded-xl px-3 py-2.5 text-xs font-mono flex-1"
                >
                  <option value="CONNECTED">ELD: CONNECTED</option>
                  <option value="IDLE">ELD: IDLE</option>
                  <option value="OFFLINE">ELD: OFFLINE</option>
                </select>
                <button
                  type="submit"
                  disabled={busyKey === 'add-truck'}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {busyKey === 'add-truck' ? t('Saving...', 'جاري الحفظ...') : t('Add Unit', 'إضافة')}
                </button>
              </div>
            </div>
          </form>

          <div className="theme-card rounded-2xl overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Unit & VIN', 'الشاحنة والهيكل')}</th>
                  <th className="py-3 px-4 text-start">{t('Type & Payload', 'النوع والحمولة')}</th>
                  <th className="py-3 px-4 text-start">{t('Inspection Expiry', 'انتهاء الفحص')}</th>
                  <th className="py-3 px-4 text-start">{t('GPS / ELD', 'جهاز التتبع')}</th>
                  <th className="py-3 px-4 text-start">{t('Daily Rate', 'السعر اليومي')}</th>
                  <th className="py-3 px-4 text-end">{t('Marketplace Visibility', 'النشر بالسوق')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.trucks.map((tr) => {
                  const visible = tr.publicMarketplaceVisible ?? true;
                  return (
                    <tr key={tr.id} className="hover:bg-[var(--bg-surface)]/40">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          {(tr.richProfile?.primary_photo_url || tr.imageUrl) && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={tr.richProfile?.primary_photo_url || tr.imageUrl}
                              alt={tr.model}
                              className="w-11 h-9 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0"
                            />
                          )}
                          <div>
                            <div className="font-mono font-bold flex items-center gap-1.5">
                              <span>{tr.plate}</span>
                              {tr.archived && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-500/20 text-slate-400 text-[10px]">
                                  {t('ARCHIVED', 'مؤرشفة')}
                                </span>
                              )}
                            </div>
                            <div className="theme-muted">
                              {tr.model}
                              {(tr.richProfile?.vin_or_chassis || tr.vin) && (
                                <>
                                  {' · '}
                                  <span className="font-mono">{tr.richProfile?.vin_or_chassis || tr.vin}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono">
                        <div>{tr.type}</div>
                        <div className="theme-muted tabular-nums">
                          {(tr.payloadKg || 30000).toLocaleString()} kg · {tr.status}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums">{tr.inspectionExpiresAt}</td>
                      <td className="py-3.5 px-4">
                        <select
                          value={tr.eldDeviceStatus || 'CONNECTED'}
                          disabled={busyKey === `eld-${tr.id}`}
                          onChange={(e) =>
                            void handleUpdateTruckEld(tr, e.target.value as 'CONNECTED' | 'IDLE' | 'OFFLINE')
                          }
                          className="theme-input rounded-lg px-2.5 py-1 text-[11px] font-mono"
                        >
                          <option value="CONNECTED">CONNECTED</option>
                          <option value="IDLE">IDLE</option>
                          <option value="OFFLINE">OFFLINE</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold tabular-nums" dir="ltr">
                        {formatMoney(tr.rate)}
                      </td>
                      <td className="py-3.5 px-4 text-end">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setControlPanelTruck(tr)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer whitespace-nowrap"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>{t('Control Panel', 'لوحة التحكم')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `vis-${tr.id}`}
                            onClick={() => void handleToggleTruckVisibility(tr)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap ${
                              visible
                                ? 'border-emerald-500/40 text-emerald-500'
                                : 'border-[var(--border-subtle)] theme-muted'
                            }`}
                          >
                            {visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            <span>{visible ? t('Public', 'منشورة') : t('Private', 'مخفية')}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: DRIVER ROSTER & SLA */}
      {tab === 'drivers' && (
        <div className="space-y-6">
          <form onSubmit={handleAddDriver} className="theme-card rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-amber-500" />
              <span>{t('Add Commercial Driver to Roster', 'إضافة سائق تجاري إلى السجل')}</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input
                required
                value={drvNameEn}
                onChange={(e) => setDrvNameEn(e.target.value)}
                placeholder={t('Full Name (English)', 'الاسم بالإنجليزية')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs"
              />
              <input
                value={drvNameAr}
                onChange={(e) => setDrvNameAr(e.target.value)}
                placeholder={t('Full Name (Arabic)', 'الاسم بالعربية')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs"
              />
              <input
                required
                value={drvPhone}
                onChange={(e) => setDrvPhone(e.target.value)}
                placeholder="+96777..."
                dir="ltr"
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <input
                required
                value={drvLicense}
                onChange={(e) => setDrvLicense(e.target.value)}
                placeholder={t('Commercial CDL / License #', 'رقم الرخصة التجارية الثقيلة')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <select
                value={drvTruckId}
                onChange={(e) => setDrvTruckId(e.target.value)}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              >
                <option value="">{t('Assign Vehicle (Optional)', 'تعيين شاحنة (اختياري)')}</option>
                {data.trucks.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.plate} · {tr.type}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={drvExpiry}
                  onChange={(e) => setDrvExpiry(e.target.value)}
                  className="theme-input rounded-xl px-3 py-2.5 text-xs font-mono flex-1"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'add-driver'}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('Add Driver', 'إضافة سائق')}
                </button>
              </div>
            </div>
          </form>

          <div className="theme-card rounded-2xl overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Driver', 'السائق')}</th>
                  <th className="py-3 px-4 text-start">{t('CDL & Expiry', 'الرخصة والانتهاء')}</th>
                  <th className="py-3 px-4 text-start">{t('Assigned Unit', 'الشاحنة المعينة')}</th>
                  <th className="py-3 px-4 text-start">{t('SLA Metrics', 'مؤشرات الأداء')}</th>
                  <th className="py-3 px-4 text-end">{t('Compliance', 'التوثيق')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.drivers.map((drv) => (
                  <tr key={drv.id} className="hover:bg-[var(--bg-surface)]/40">
                    <td className="py-3.5 px-4">
                      <div className="font-bold">{isAr ? drv.fullNameAr : drv.fullNameEn}</div>
                      <div className="theme-muted font-mono" dir="ltr">
                        {drv.phone} · {drv.status}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums">
                      <div>{drv.licenseNumber}</div>
                      <div className="theme-muted">
                        {t('Exp:', 'تنتهي:')} {drv.licenseExpiresAt} ·{' '}
                        {drv.gccBorderPermit ? t('GCC Permit', 'تصريح خليجي') : t('Domestic', 'داخلي')}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <select
                        value={drv.assignedTruckId || ''}
                        disabled={busyKey === `drv-${drv.id}`}
                        onChange={(e) => void handleAssignDriverTruck(drv.id, e.target.value)}
                        className="theme-input rounded-lg px-2.5 py-1.5 text-xs font-mono"
                      >
                        <option value="">{t('Unassigned', 'غير معين')}</option>
                        {data.trucks.map((tr) => (
                          <option key={tr.id} value={tr.id}>
                            {tr.plate}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums">
                      <span className="text-emerald-500 font-bold">{drv.onTimeRatePct}%</span>{' '}
                      {t('On-Time', 'انضباط')} ·{' '}
                      <span className="font-bold">{drv.safetyScorePct}%</span> {t('Safety', 'سلامة')} ·{' '}
                      {drv.completedTrips} {t('trips', 'رحلة')}
                    </td>
                    <td className="py-3.5 px-4 text-end">
                      <button
                        type="button"
                        disabled={busyKey === `drv-comp-${drv.id}`}
                        onClick={() => void handleToggleDriverCompliance(drv)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap ${
                          drv.complianceVerified
                            ? 'border-emerald-500/40 text-emerald-500'
                            : 'border-amber-500/40 text-amber-500'
                        }`}
                      >
                        {drv.complianceVerified ? t('Verified', 'موثق') : t('Mark Verified', 'توثيق')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SUB-USER RBAC PERMISSIONS */}
      {tab === 'rbac' && (
        <div className="space-y-6">
          <form onSubmit={handleInviteSubUser} className="theme-card rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-500" />
              <span>{t('Invite Dispatcher / Fleet Manager / Accountant', 'دعوة منسق / مدير أسطول / محاسب')}</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                required
                value={subNameEn}
                onChange={(e) => setSubNameEn(e.target.value)}
                placeholder={t('Full Name', 'الاسم الكامل')}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs"
              />
              <input
                required
                type="email"
                value={subEmail}
                onChange={(e) => setSubEmail(e.target.value)}
                placeholder="dispatch@carrier.ye"
                dir="ltr"
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <input
                value={subPhone}
                onChange={(e) => setSubPhone(e.target.value)}
                placeholder="+96777..."
                dir="ltr"
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <select
                value={subRoleTitle}
                onChange={(e) => setSubRoleTitle(e.target.value)}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              >
                <option value="DISPATCHER">DISPATCHER</option>
                <option value="FLEET_MANAGER">FLEET_MANAGER</option>
                <option value="CARRIER_ACCOUNTANT">CARRIER_ACCOUNTANT</option>
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
              {(
                [
                  ['fleet', 'Fleet', 'الأسطول'],
                  ['loadsBidding', 'Loads / Bids', 'الشحنات والعروض'],
                  ['liveGps', 'Live GPS', 'التتبع الحي'],
                  ['epodDocs', 'ePOD / Docs', 'مستندات التسليم'],
                  ['payoutsQuickpay', 'Payouts', 'المدفوعات'],
                ] as const
              ).map(([key, en, ar]) => (
                <label key={key} className="space-y-1 text-xs">
                  <span className="theme-muted block">{t(en, ar)}</span>
                  <select
                    value={subPerms[key]}
                    onChange={(e) =>
                      setSubPerms((prev) => ({ ...prev, [key]: e.target.value as PermissionAccessLevel }))
                    }
                    className="theme-input w-full rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  >
                    {ACCESS_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busyKey === 'add-sub'}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                {t('Send Scoped Invite', 'إرسال الدعوة بصلاحيات محددة')}
              </button>
            </div>
          </form>

          <div className="theme-card rounded-2xl overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Team Member', 'المستخدم')}</th>
                  <th className="py-3 px-3 text-start">{t('Fleet', 'الأسطول')}</th>
                  <th className="py-3 px-3 text-start">{t('Loads', 'الشحنات')}</th>
                  <th className="py-3 px-3 text-start">{t('Live GPS', 'التتبع')}</th>
                  <th className="py-3 px-3 text-start">{t('ePOD', 'التسليم')}</th>
                  <th className="py-3 px-3 text-start">{t('Payouts', 'المدفوعات')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.subUsers.map((sub) => (
                  <tr key={sub.id} className="hover:bg-[var(--bg-surface)]/40">
                    <td className="py-3.5 px-4">
                      <div className="font-bold">{isAr ? sub.fullNameAr : sub.fullNameEn}</div>
                      <div className="theme-muted font-mono">
                        {sub.email} · {sub.roleTitle} · {sub.status}
                      </div>
                    </td>
                    {(
                      ['fleet', 'loadsBidding', 'liveGps', 'epodDocs', 'payoutsQuickpay'] as const
                    ).map((modKey) => (
                      <td key={modKey} className="py-3.5 px-3">
                        <select
                          value={sub.fleetPermissions?.[modKey] || 'NONE'}
                          disabled={busyKey === `sub-${sub.id}-${modKey}`}
                          onChange={(e) =>
                            void handleUpdateSubUserPermission(
                              sub,
                              modKey,
                              e.target.value as PermissionAccessLevel
                            )
                          }
                          className="theme-input rounded-lg px-2 py-1 text-[11px] font-mono"
                        >
                          {ACCESS_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {lvl}
                            </option>
                          ))}
                        </select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: CARRIER FINANCIALS & SETTLEMENT EXPORT */}
      {tab === 'financials' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 theme-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold">
                  {t('Settlement Statement & Active Load Ledger', 'كشف التسويات ودفتر الشحنات')}
                </h2>
                <p className="text-xs theme-muted font-mono">
                  {t('Active Tier:', 'الباقة الفعالة:')}{' '}
                  {data.feeSchedule
                    ? isAr
                      ? data.feeSchedule.tierNameAr
                      : data.feeSchedule.tierNameEn
                    : t('Starter', 'البداية')}{' '}
                  · {t('Marketplace Fee:', 'عمولة السوق:')}{' '}
                  {(
                    (data.feeSchedule?.effectiveMarketplaceBps ??
                      data.pricingConfig.marketplaceCommissionBps) / 100
                  ).toFixed(2)}
                  % · {t('48h QuickPay:', 'السداد السريع:')}{' '}
                  {(
                    (data.feeSchedule?.effectiveQuickpayBps ??
                      data.pricingConfig.quickpayFeeBps) / 100
                  ).toFixed(2)}
                  % · {t('Fuel Cap:', 'سقف الوقود:')} {data.pricingConfig.maxFuelAdvancePct}%
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportSettlementCsv}
                className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 hover:border-amber-500/50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('Export CSV Statement', 'تصدير كشف CSV')}</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                    <th className="py-2.5 px-3 text-start">{t('Ref & Corridor', 'المرجع والمسار')}</th>
                    <th className="py-2.5 px-3 text-start">{t('Escrow', 'الضمان')}</th>
                    <th className="py-2.5 px-3 text-end">{t('Gross Rate', 'إجمالي الأجرة')}</th>
                    <th className="py-2.5 px-3 text-end">{t('Fuel Advance', 'سلفة الوقود')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.shipments.map((sh) => (
                    <tr key={sh.id}>
                      <td className="py-3 px-3">
                        <Link href={`/shipments/${sh.id}`} className="font-mono font-bold text-amber-500 hover:underline">
                          {sh.ref}
                        </Link>
                        <div className="theme-muted">{sh.route}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px]">
                        {sh.escrowStatus || 'PENDING_FUNDING'}
                        {sh.quickpayElected ? ' · QUICKPAY 48H' : ''}
                      </td>
                      <td className="py-3 px-3 text-end font-mono font-bold tabular-nums" dir="ltr">
                        {formatMoney(sh.rate)}
                      </td>
                      <td className="py-3 px-3 text-end font-mono tabular-nums" dir="ltr">
                        {formatMoney(sh.fuelAdvanceCents || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-6">
            <div className="theme-card rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-extrabold">
                {t('Payout Currency Preference', 'عملة الصرف المفضلة')}
              </h3>
              <p className="text-xs theme-muted">
                {t(
                  'Internal GAAP settlement journals remain in USD cents; disbursements settle in your chosen corridor currency.',
                  'تبقى القيود المحاسبية بسنتات الدولار وتُصرف المستحقات بالعملة التي تختارها.'
                )}
              </p>
              <select
                value={payoutCurrency}
                onChange={(e) => setPayoutCurrency(e.target.value as CurrencyCode)}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-xs font-mono"
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code} — {isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busyKey === 'save-payout'}
                onClick={() => void handleSavePayoutCurrency()}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                {t('Save Payout Preference', 'حفظ عملة الصرف')}
              </button>
            </div>

            <div className="theme-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold">
                {t('Recent Fleet Admin Audit Log', 'سجل تدقيق الأسطول')}
              </h3>
              <div className="divide-y divide-[var(--border-subtle)] text-xs">
                {data.auditLogs.length === 0 ? (
                  <p className="theme-muted py-2">{t('No fleet admin actions yet.', 'لا توجد إجراءات مسجلة بعد.')}</p>
                ) : (
                  data.auditLogs.slice(0, 8).map((log) => (
                    <div key={log.id} className="py-2.5 space-y-0.5">
                      <div className="font-mono text-[11px] font-bold text-amber-500">
                        {log.action} · {log.actorName}
                      </div>
                      <div>{locale === 'ar' ? log.summaryAr : log.summaryEn}</div>
                      <div className="font-mono text-[10px] theme-muted tabular-nums" dir="ltr">
                        {new Date(log.timestamp).toLocaleString()}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {tab === 'billing' && (
        <SubscriptionPricingShowcase mode="tenant-billing" defaultCategory="CARRIER_FLEET" compact />
      )}

      {tab === 'governance' && (
        <UsersAndItemsGovernancePanel
          mode="FLEET"
          initialTab="ITEMS"
          onRefreshParent={() => void loadOverview()}
        />
      )}

      {tab === 'email' && (
        <EmailTemplatesConfigPanel defaultTenantSlug={data.tenantSlug} allowTenantSelector={false} />
      )}

      {controlPanelTruck && (
        <TruckControlPanelModal
          truck={controlPanelTruck}
          onClose={() => setControlPanelTruck(null)}
          onUpdated={() => {
            void loadOverview();
          }}
          onDeleted={() => {
            setControlPanelTruck(null);
            void loadOverview();
          }}
        />
      )}
      </div>
    </PortalSidebarShell>
  );
}
