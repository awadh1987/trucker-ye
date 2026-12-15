'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Boxes,
  Building2,
  CheckCircle2,
  Crown,
  FileCheck2,
  Lock,
  Mail,
  Package,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Wallet,
} from 'lucide-react';
import type {
  AdminAuditLogEntry,
  BookingMode,
  ContractLaneRate,
  OrgSubUserRecord,
  PermissionAccessLevel,
  ShipperAdminPermissions,
  ShipperProcurementPolicy,
  ShipmentSummary,
  TenantPublicProfile,
  WarehouseHubRecord,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { HubSearchCombobox } from './HubSearchCombobox';
import { EquipmentSelect } from './EquipmentSelect';
import { PortalSidebarShell } from './PortalSidebarShell';
import { UsersAndItemsGovernancePanel } from './UsersAndItemsGovernancePanel';
import { EmailTemplatesConfigPanel } from './EmailTemplatesConfigPanel';
import { SubscriptionPricingShowcase } from './SubscriptionPricingShowcase';
import { WmsLoadBuilderPanel } from './WmsLoadBuilderPanel';
import { AccountingEscrowLedgerPanel } from './AccountingEscrowLedgerPanel';

interface ShipperOverviewPayload {
  tenantSlug: string;
  tenant: TenantPublicProfile | null;
  actor: {
    id: string;
    name: string;
    role: string;
    isHybrid: boolean;
  };
  policy: ShipperProcurementPolicy;
  warehouses: WarehouseHubRecord[];
  contractLanes: ContractLaneRate[];
  subUsers: OrgSubUserRecord[];
  shipments: ShipmentSummary[];
  carrierCatalog: {
    slug: string;
    nameEn: string;
    nameAr: string;
    rating: number;
    kycVerified: boolean;
  }[];
  financials: {
    escrowFundedCents: number;
    prepaidWalletBalanceCents: number;
    creditLimitCents: number;
    pendingInvoicesCents: number;
    epodCompletionPct: number;
  };
  corridorAnalytics: {
    route: string;
    shipmentCount: number;
    totalSpendCents: number;
    totalWeightKg: number;
    avgRateCents: number;
  }[];
  auditLogs: AdminAuditLogEntry[];
}

type ShipperTab = 'warehouses' | 'wms' | 'procurement' | 'rbac' | 'finance' | 'billing' | 'governance' | 'email';

const ACCESS_LEVELS: PermissionAccessLevel[] = ['NONE', 'READ', 'WRITE', 'APPROVE'];
const BOOKING_MODES: { value: BookingMode; labelEn: string; labelAr: string }[] = [
  { value: 'PUBLIC_BID', labelEn: 'Public Marketplace Bid/Book', labelAr: 'سوق العروض المفتوح' },
  { value: 'DIRECT_RENTAL', labelEn: 'Direct Truck Rental', labelAr: 'تأجير الشاحنات المباشر' },
  { value: 'MANAGED_RATE', labelEn: 'Managed Brokerage Rate', labelAr: 'الوساطة المُدارة' },
];

export function ShipperAdminConsole({ tenantSlug }: { tenantSlug?: string }) {
  const { t, locale, isAr, formatMoney, authFetch, user } = useTrucker();
  const [tab, setTab] = useState<ShipperTab>('warehouses');
  const [data, setData] = useState<ShipperOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Warehouse form
  const [whNameEn, setWhNameEn] = useState('');
  const [whNameAr, setWhNameAr] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whHubCode, setWhHubCode] = useState('YE-ADE');
  const [whDocks, setWhDocks] = useState('6');
  const [whRadius, setWhRadius] = useState('805');
  const [whManager, setWhManager] = useState('');

  // White-label & procurement policy state
  const [brandPrimary, setBrandPrimary] = useState('#f59e0b');
  const [brandAccent, setBrandAccent] = useState('#10b981');
  const [taglineEn, setTaglineEn] = useState('');
  const [taglineAr, setTaglineAr] = useState('');
  const [supportPhone, setSupportPhone] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [autoApproveUsd, setAutoApproveUsd] = useState('2500');
  const [dualSignoffUsd, setDualSignoffUsd] = useState('7500');
  const [allowedModes, setAllowedModes] = useState<BookingMode[]>(['PUBLIC_BID', 'DIRECT_RENTAL']);
  const [preferredCarriers, setPreferredCarriers] = useState<string[]>([]);
  const [requireEpod, setRequireEpod] = useState(true);

  // Contract lane form
  const [laneOrigin, setLaneOrigin] = useState('YE-HOD');
  const [laneDest, setLaneDest] = useState('YE-SAH');
  const [laneEquipment, setLaneEquipment] = useState('FLATBED_12M');
  const [laneRateUsd, setLaneRateUsd] = useState('1450');
  const [laneCarrier, setLaneCarrier] = useState('al-saeed-overland');

  // Sub-user form
  const [subNameEn, setSubNameEn] = useState('');
  const [subEmail, setSubEmail] = useState('');
  const [subRoleTitle, setSubRoleTitle] = useState('WAREHOUSE_MANAGER');
  const [subWarehouseScopes, setSubWarehouseScopes] = useState<string[]>([]);
  const [subPerms, setSubPerms] = useState<ShipperAdminPermissions>({
    shipments: 'WRITE',
    warehouses: 'WRITE',
    procurement: 'READ',
    escrowFinance: 'READ',
    epodAudit: 'APPROVE',
  });

  // Prepaid wallet deposit
  const [depositUsd, setDepositUsd] = useState('5000');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorCode(null);
    setErrorMessage('');
    try {
      const qs = tenantSlug ? `?tenant_slug=${encodeURIComponent(tenantSlug)}` : '';
      const res = await authFetch(`/v2/admin/shipper/overview${qs}`);
      const json = await res.json();
      if (!res.ok) {
        setErrorCode(res.status);
        setErrorMessage(
          json?.detail || t('Access denied to Shipper Enterprise Admin.', 'تم رفض الوصول إلى إدارة الشاحنين.')
        );
        setData(null);
        return;
      }
      const payload = json as ShipperOverviewPayload;
      setData(payload);
      setBrandPrimary(payload.policy.brandPrimaryColor || '#f59e0b');
      setBrandAccent(payload.policy.brandAccentColor || '#10b981');
      setTaglineEn(payload.policy.taglineEn || '');
      setTaglineAr(payload.policy.taglineAr || '');
      setSupportPhone(payload.policy.supportPhone || '');
      setSupportEmail(payload.policy.supportEmail || '');
      setAutoApproveUsd(String(Math.round(payload.policy.autoApproveThresholdCents / 100)));
      setDualSignoffUsd(String(Math.round(payload.policy.dualSignoffThresholdCents / 100)));
      setAllowedModes(payload.policy.allowedBookingModes);
      setPreferredCarriers(payload.policy.preferredCarrierSlugs);
      setRequireEpod(payload.policy.requireEpodBeforeRelease);
    } catch {
      setErrorCode(500);
      setErrorMessage(t('Unable to load Shipper Admin portal.', 'تعذر تحميل بوابة إدارة الشاحنين.'));
    } finally {
      setLoading(false);
    }
  }, [authFetch, t, tenantSlug]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, user?.id]);

  const effectiveSlug = tenantSlug || data?.tenantSlug;

  const handleAddWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('add-wh');
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/shipper/warehouses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          code: whCode,
          name_en: whNameEn,
          name_ar: whNameAr || whNameEn,
          hub_code: whHubCode,
          dock_count: Number(whDocks || 4),
          geofence_radius_meters: Number(whRadius || 805),
          manager_name: whManager,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not add warehouse.', 'تعذر إضافة المستودع.') });
        return;
      }
      setWhNameEn('');
      setWhNameAr('');
      setWhCode('');
      setWhManager('');
      setStatusBanner({
        tone: 'ok',
        text: t(`Added geofence hub ${json.warehouse?.code}.`, `تمت إضافة المستودع ${json.warehouse?.code} مع السياج الجغرافي.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleWarehouse = async (wh: WarehouseHubRecord) => {
    setBusyKey(`wh-${wh.id}`);
    try {
      await authFetch('/v2/admin/shipper/warehouses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          warehouse_id: wh.id,
          active: !wh.active,
        }),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('save-policy');
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/shipper/policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          auto_approve_threshold_cents: Math.max(0, Math.round(Number(autoApproveUsd || 0) * 100)),
          dual_signoff_threshold_cents: Math.max(0, Math.round(Number(dualSignoffUsd || 0) * 100)),
          allowed_booking_modes: allowedModes,
          preferred_carrier_slugs: preferredCarriers,
          require_epod_before_release: requireEpod,
          brand_primary_color: brandPrimary,
          brand_accent_color: brandAccent,
          tagline_en: taglineEn,
          tagline_ar: taglineAr,
          support_phone: supportPhone,
          support_email: supportEmail,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not save policy.', 'تعذر حفظ السياسة.') });
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: t(
          `Saved procurement rules and live white-label branding for /${effectiveSlug}/login.`,
          `تم حفظ ضوابط المشتريات والهوية التجارية المخصصة لصفحة /${effectiveSlug}/login.`
        ),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddContractLane = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('add-lane');
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/shipper/contract-lanes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          origin_hub_code: laneOrigin,
          destination_hub_code: laneDest,
          equipment_type: laneEquipment,
          contract_rate_cents: Math.max(1000, Math.round(Number(laneRateUsd || 0) * 100)),
          preferred_carrier_slug: laneCarrier,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not add lane.', 'تعذر إضافة المسار.') });
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: t('Added contract lane rate in integer USD cents.', 'تمت إضافة سعر المسار التعاقدي.'),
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
      const res = await authFetch('/v2/admin/shipper/sub-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          full_name_en: subNameEn,
          full_name_ar: subNameEn,
          email: subEmail,
          role_title: subRoleTitle,
          warehouse_scope_codes: subWarehouseScopes,
          shipper_permissions: subPerms,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not invite user.', 'تعذر دعوة المستخدم.') });
        return;
      }
      setSubNameEn('');
      setSubEmail('');
      setSubWarehouseScopes([]);
      setStatusBanner({
        tone: 'ok',
        text: t(`Invited ${json.subUser?.email} with warehouse-scoped RBAC.`, `تمت دعوة ${json.subUser?.email} بنطاق مستودعات محدد.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateSubUserPerm = async (
    sub: OrgSubUserRecord,
    key: keyof ShipperAdminPermissions,
    level: PermissionAccessLevel
  ) => {
    setBusyKey(`sub-${sub.id}-${key}`);
    const nextPerms: ShipperAdminPermissions = {
      shipments: sub.shipperPermissions?.shipments || 'READ',
      warehouses: sub.shipperPermissions?.warehouses || 'READ',
      procurement: sub.shipperPermissions?.procurement || 'READ',
      escrowFinance: sub.shipperPermissions?.escrowFinance || 'NONE',
      epodAudit: sub.shipperPermissions?.epodAudit || 'READ',
      [key]: level,
    };
    try {
      await authFetch('/v2/admin/shipper/sub-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          sub_user_id: sub.id,
          shipper_permissions: nextPerms,
        }),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDepositWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('wallet-deposit');
    setStatusBanner(null);
    try {
      const amountCents = Math.round(Number(depositUsd || 0) * 100);
      const res = await authFetch('/v2/admin/shipper/wallet/deposit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: effectiveSlug,
          amount_cents: amountCents,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Deposit failed.', 'فشل الإيداع.') });
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: t(
          `Deposited into prepaid wallet · Balanced US GAAP Journal ${json.journal_entry?.entryNumber} posted (DR 1010 / CR 2100).`,
          `تم الإيداع بنجاح · ترحيل قيد محاسبي متوازن ${json.journal_entry?.entryNumber} (مدين 1010 / دائن 2100).`
        ),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <div className="theme-card rounded-2xl p-8 flex items-center gap-3 text-sm theme-muted">
          <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
          <span>{t('Loading Shipper / Enterprise Admin Portal...', 'جاري تحميل بوابة إدارة الشاحنين والمؤسسات...')}</span>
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
                HTTP {errorCode || 403} · {t('ENTERPRISE TENANT ISOLATION', 'عزل بيانات الشاحنين')}
              </p>
              <h1 className="text-xl font-extrabold">
                {t('Shipper / Enterprise Admin Access Required', 'مطلوب صلاحية مسؤول شاحن أو مؤسسة')}
              </h1>
              <p className="text-sm theme-muted">{errorMessage}</p>
            </div>
          </div>
          <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="theme-muted">
              {t(
                'Sign in with an authorized Shipper or Enterprise organization administrator account.',
                'سجّل الدخول باستخدام حساب مسؤول شاحن أو مؤسسة معتمد.'
              )}
            </div>
            <Link
              href={tenantSlug ? `/${tenantSlug}/login` : '/login'}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold whitespace-nowrap shrink-0"
            >
              {t('Sign In', 'تسجيل الدخول')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const tabs: { id: ShipperTab; labelEn: string; labelAr: string; icon: React.ReactNode }[] = [
    { id: 'warehouses', labelEn: 'Warehouses & White-Label', labelAr: 'المستودعات والهوية التجارية', icon: <Building2 className="w-4 h-4" /> },
    { id: 'wms', labelEn: 'WMS & 3D Load-Builder', labelAr: 'المستودعات والتحميل 3D', icon: <Boxes className="w-4 h-4" /> },
    { id: 'procurement', labelEn: 'Procurement & Lanes', labelAr: 'المشتريات والمسارات', icon: <Sliders className="w-4 h-4" /> },
    { id: 'rbac', labelEn: 'Team RBAC & Scopes', labelAr: 'صلاحيات الفريق', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'finance', labelEn: 'Escrow Wallet & Analytics', labelAr: 'المحفظة وتحليلات المسارات', icon: <Wallet className="w-4 h-4" /> },
    { id: 'billing', labelEn: 'Subscription & Plan', labelAr: 'الاشتراك والباقة', icon: <Crown className="w-4 h-4" /> },
    { id: 'governance', labelEn: 'Items, Users & Payments', labelAr: 'الأصناف والمستخدمون والمدفوعات', icon: <Package className="w-4 h-4" /> },
    { id: 'email', labelEn: 'Branded Email & Auto-Reply', labelAr: 'البريد المخصص والرد التلقائي', icon: <Mail className="w-4 h-4" /> },
  ];

  return (
    <PortalSidebarShell
      portalId="shipper-admin"
      portalTitle={t('Shipper Admin', 'إدارة الشاحنين')}
      portalSubtitle={`/${data.tenantSlug}`}
      portalIcon={<Building2 className="w-4 h-4" />}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as ShipperTab)}
      navItems={tabs.map((item) => ({
        id: item.id,
        label: t(item.labelEn, item.labelAr),
        icon: item.icon,
        badge:
          item.id === 'warehouses'
            ? data.warehouses.length
            : item.id === 'procurement'
              ? data.contractLanes.length
              : item.id === 'rbac'
                ? data.subUsers.length
                : undefined,
      }))}
    >
      <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="space-y-1.5">
          <div className="text-xs font-mono font-bold text-emerald-500 uppercase tracking-wider">
            {t('SHIPPER / ENTERPRISE ADMIN PORTAL', 'بوابة إدارة الشاحنين والمؤسسات')} · /{data.tenantSlug}
            {data.actor.isHybrid ? ` · ${t('HYBRID SHIPPER SIDE', 'شركة هجينة — جانب الشاحن')}` : ''}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            {isAr ? data.tenant?.name_ar || data.tenantSlug : data.tenant?.name_en || data.tenantSlug}
          </h1>
          <p className="text-sm theme-muted">
            {t(
              'Warehouse 0.5-mile geofence hubs, white-label login branding, spend guardrails, warehouse-scoped RBAC, and prepaid escrow accounting.',
              'إدارة المستودعات والسياج الجغرافي، الهوية التجارية المخصصة، ضوابط الإنفاق والمشتريات، وصلاحيات الفريق.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/${data.tenantSlug}/login`}
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold hover:border-emerald-500/50 whitespace-nowrap shrink-0"
          >
            {t('Preview White-Label Login', 'معاينة صفحة الدخول المخصصة')}
          </Link>
          <Link
            href="/shipper-portal"
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold hover:border-amber-500/50 whitespace-nowrap shrink-0"
          >
            {t('Shipper Operations', 'عمليات الشحن')}
          </Link>
          {data.actor.isHybrid && (
            <Link
              href={`/${data.tenantSlug}/admin/fleet`}
              className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold hover:border-amber-500/50 whitespace-nowrap shrink-0"
            >
              {t('Switch to Fleet Admin', 'التبديل لإدارة الأسطول')}
            </Link>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Prepaid Escrow Wallet', 'محفظة الضمان المسبقة')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-emerald-500" dir="ltr">
            {formatMoney(data.financials.prepaidWalletBalanceCents)}
          </p>
          <p className="text-xs theme-muted font-mono tabular-nums">
            {t('Credit Line:', 'الحد الائتماني:')} {formatMoney(data.financials.creditLimitCents)}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Active Escrow Funded', 'الضمان المموّل حالياً')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums" dir="ltr">
            {formatMoney(data.financials.escrowFundedCents)}
          </p>
          <p className="text-xs theme-muted font-mono tabular-nums">
            {t('Pending Invoices:', 'فواتير قيد السداد:')} {formatMoney(data.financials.pendingInvoicesCents)}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Geofenced Warehouses', 'المستودعات المفعّلة')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums">
            {data.warehouses.filter((w) => w.active).length} / {data.warehouses.length}
          </p>
          <p className="text-xs theme-muted">
            {data.contractLanes.length} {t('contract lanes active', 'مسارات تعاقدية نشطة')}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('ePOD Audit Completion', 'اكتمال تدقيق ePOD')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-amber-500">
            {data.financials.epodCompletionPct}%
          </p>
          <p className="text-xs theme-muted">
            {data.policy.requireEpodBeforeRelease
              ? t('ePOD mandatory for escrow release', 'إثبات التسليم إلزامي لتحرير الضمان')
              : t('Manual release allowed', 'التحرير اليدوي مسموح')}
          </p>
        </div>
      </div>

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

      {/* TAB 1: WAREHOUSES & WHITE-LABEL BRANDING */}
      {tab === 'warehouses' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <form onSubmit={handleAddWarehouse} className="theme-card rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-500" />
                <span>{t('Add Warehouse / 0.5-Mile Geofence Dock', 'إضافة مستودع أو رصيف تحميل')}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={whNameEn}
                  onChange={(e) => setWhNameEn(e.target.value)}
                  placeholder={t('Warehouse Name (EN)', 'اسم المستودع بالإنجليزية')}
                  className="theme-input rounded-xl px-3.5 py-2.5 text-xs"
                />
                <input
                  value={whNameAr}
                  onChange={(e) => setWhNameAr(e.target.value)}
                  placeholder={t('Warehouse Name (AR)', 'اسم المستودع بالعربية')}
                  className="theme-input rounded-xl px-3.5 py-2.5 text-xs"
                />
                <input
                  value={whCode}
                  onChange={(e) => setWhCode(e.target.value)}
                  placeholder={t('Code (e.g. WH-ADE-02)', 'الرمز (مثال WH-ADE-02)')}
                  className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
                />
                <HubSearchCombobox
                  value={whHubCode}
                  onChange={(code) => {
                    if (code) setWhHubCode(code);
                  }}
                  locale={locale}
                  compact
                />
                <input
                  type="number"
                  min={1}
                  value={whDocks}
                  onChange={(e) => setWhDocks(e.target.value)}
                  placeholder={t('Loading Docks', 'عدد الأرصفة')}
                  className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={200}
                    value={whRadius}
                    onChange={(e) => setWhRadius(e.target.value)}
                    placeholder="805m"
                    className="theme-input rounded-xl px-3 py-2.5 text-xs font-mono flex-1"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === 'add-wh'}
                    className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {t('Add Hub', 'إضافة')}
                  </button>
                </div>
              </div>
            </form>

            <div className="theme-card rounded-2xl overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                    <th className="py-3 px-4 text-start">{t('Warehouse', 'المستودع')}</th>
                    <th className="py-3 px-4 text-start">{t('Corridor Hub', 'المحور')}</th>
                    <th className="py-3 px-4 text-start">{t('Docks & Geofence', 'الأرصفة والسياج')}</th>
                    <th className="py-3 px-4 text-end">{t('Status', 'الحالة')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.warehouses.map((wh) => (
                    <tr key={wh.id}>
                      <td className="py-3.5 px-4">
                        <div className="font-bold">{isAr ? wh.nameAr : wh.nameEn}</div>
                        <div className="theme-muted font-mono">
                          {wh.code} · {wh.managerName}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono">
                        <div>{wh.hubCode}</div>
                        <div className="theme-muted">{isAr ? wh.cityAr : wh.cityEn}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums">
                        {wh.dockCount} {t('docks', 'أرصفة')} · {wh.geofenceRadiusMeters}m
                      </td>
                      <td className="py-3.5 px-4 text-end">
                        <button
                          type="button"
                          disabled={busyKey === `wh-${wh.id}`}
                          onClick={() => void handleToggleWarehouse(wh)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                            wh.active
                              ? 'border-emerald-500/40 text-emerald-500'
                              : 'border-[var(--border-subtle)] theme-muted'
                          }`}
                        >
                          {wh.active ? t('Active', 'نشط') : t('Paused', 'متوقف')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* White-Label Tenant Branding Editor */}
          <form onSubmit={handleSavePolicy} className="theme-card rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <Palette className="w-4 h-4 text-emerald-500" />
              <span>{t('White-Label Portal Branding', 'هوية البوابة المخصصة')}</span>
            </h3>
            <p className="text-xs theme-muted">
              {t(
                `Synced live to /${data.tenantSlug} and /${data.tenantSlug}/login for your staff and carriers.`,
                `تتزامن مباشرة مع /${data.tenantSlug} وصفحة الدخول المخصصة /${data.tenantSlug}/login.`
              )}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs space-y-1">
                <span className="theme-muted block">{t('Primary Color', 'اللون الأساسي')}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={brandPrimary}
                    onChange={(e) => setBrandPrimary(e.target.value)}
                    className="w-9 h-9 rounded-lg border border-[var(--border-subtle)] bg-transparent cursor-pointer"
                  />
                  <input
                    value={brandPrimary}
                    onChange={(e) => setBrandPrimary(e.target.value)}
                    dir="ltr"
                    className="theme-input flex-1 rounded-lg px-2.5 py-2 text-xs font-mono"
                  />
                </div>
              </label>
              <label className="text-xs space-y-1">
                <span className="theme-muted block">{t('Accent Color', 'اللون الثانوي')}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={brandAccent}
                    onChange={(e) => setBrandAccent(e.target.value)}
                    className="w-9 h-9 rounded-lg border border-[var(--border-subtle)] bg-transparent cursor-pointer"
                  />
                  <input
                    value={brandAccent}
                    onChange={(e) => setBrandAccent(e.target.value)}
                    dir="ltr"
                    className="theme-input flex-1 rounded-lg px-2.5 py-2 text-xs font-mono"
                  />
                </div>
              </label>
            </div>
            <label className="text-xs space-y-1 block">
              <span className="theme-muted">{t('Portal Tagline (English)', 'الشعار النصي (إنجليزي)')}</span>
              <input
                value={taglineEn}
                onChange={(e) => setTaglineEn(e.target.value)}
                className="theme-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
            <label className="text-xs space-y-1 block">
              <span className="theme-muted">{t('Portal Tagline (Arabic)', 'الشعار النصي (عربي)')}</span>
              <input
                value={taglineAr}
                onChange={(e) => setTaglineAr(e.target.value)}
                className="theme-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
            <div className="grid grid-cols-1 gap-3">
              <input
                value={supportPhone}
                onChange={(e) => setSupportPhone(e.target.value)}
                placeholder="+967..."
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
              <input
                value={supportEmail}
                onChange={(e) => setSupportEmail(e.target.value)}
                placeholder="dispatch@company.ye"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={busyKey === 'save-policy'}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
            >
              {busyKey === 'save-policy' ? t('Saving...', 'جاري الحفظ...') : t('Save Branding & Contact', 'حفظ الهوية والتواصل')}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: PROCUREMENT GUARDRAILS & CONTRACT LANES */}
      {tab === 'procurement' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSavePolicy} className="theme-card rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-extrabold">
              {t('Spend Approval Thresholds & Booking Rules', 'ضوابط الموافقة على الإنفاق وأنماط الحجز')}
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs space-y-1">
                <span className="theme-muted block">{t('Auto-Approve Cap (USD)', 'سقف الاعتماد التلقائي ($)')}</span>
                <input
                  type="number"
                  min={0}
                  value={autoApproveUsd}
                  onChange={(e) => setAutoApproveUsd(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="theme-muted block">{t('Dual Sign-Off Threshold (USD)', 'عتبة التوقيع المزدوج ($)')}</span>
                <input
                  type="number"
                  min={0}
                  value={dualSignoffUsd}
                  onChange={(e) => setDualSignoffUsd(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs theme-muted font-semibold">{t('Allowed Booking Modes', 'أنماط الحجز المسموحة')}</p>
              <div className="space-y-2">
                {BOOKING_MODES.map((m) => {
                  const checked = allowedModes.includes(m.value);
                  return (
                    <label key={m.value} className="flex items-center gap-2.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setAllowedModes((prev) =>
                            checked
                              ? prev.length > 1
                                ? prev.filter((x) => x !== m.value)
                                : prev
                              : [...prev, m.value]
                          )
                        }
                      />
                      <span>{t(m.labelEn, m.labelAr)}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs theme-muted font-semibold">
                {t('Approved / Preferred Carriers', 'الناقلون المعتمدون والمفضلون')}
              </p>
              <div className="space-y-2">
                {data.carrierCatalog.map((c) => {
                  const checked = preferredCarriers.includes(c.slug);
                  return (
                    <label key={c.slug} className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPreferredCarriers((prev) =>
                              checked ? prev.filter((x) => x !== c.slug) : [...prev, c.slug]
                            )
                          }
                        />
                        <span>{isAr ? c.nameAr : c.nameEn}</span>
                      </span>
                      <span className="font-mono theme-muted">
                        ★ {c.rating.toFixed(1)} · {c.kycVerified ? 'KYB' : 'PENDING'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs pt-2 border-t border-[var(--border-subtle)] cursor-pointer">
              <input
                type="checkbox"
                checked={requireEpod}
                onChange={(e) => setRequireEpod(e.target.checked)}
              />
              <span className="font-semibold">
                {t('Require signed digital ePOD before escrow settlement release', 'إلزام إثبات التسليم الإلكتروني قبل تحرير الضمان')}
              </span>
            </label>

            <button
              type="submit"
              disabled={busyKey === 'save-policy'}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
            >
              {t('Save Procurement Guardrails', 'حفظ ضوابط المشتريات')}
            </button>
          </form>

          <div className="space-y-5">
            <form onSubmit={handleAddContractLane} className="theme-card rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-extrabold">
                {t('Add Fixed Contract Lane Rate', 'إضافة سعر مسار تعاقدي ثابت')}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <HubSearchCombobox
                  value={laneOrigin}
                  onChange={(code) => {
                    if (code) setLaneOrigin(code);
                  }}
                  locale={locale}
                  compact
                  placeholderEn="Origin Hub..."
                  placeholderAr="محور الأصل..."
                />
                <HubSearchCombobox
                  value={laneDest}
                  onChange={(code) => {
                    if (code) setLaneDest(code);
                  }}
                  locale={locale}
                  compact
                  placeholderEn="Destination Hub..."
                  placeholderAr="محور الوجهة..."
                />
                <input
                  type="number"
                  min={50}
                  value={laneRateUsd}
                  onChange={(e) => setLaneRateUsd(e.target.value)}
                  placeholder="USD Rate"
                  className="theme-input rounded-xl px-3 py-2 text-xs font-mono"
                />
                <div className="min-w-0">
                  <EquipmentSelect
                    value={laneEquipment}
                    onChange={(code) => setLaneEquipment(code)}
                    locale={locale}
                    compact
                  />
                </div>
                <select
                  value={laneCarrier}
                  onChange={(e) => setLaneCarrier(e.target.value)}
                  className="theme-input rounded-xl px-3 py-2 text-xs"
                >
                  {data.carrierCatalog.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {isAr ? c.nameAr : c.nameEn}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busyKey === 'add-lane'}
                  className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  {t('Add Lane', 'إضافة مسار')}
                </button>
              </div>
            </form>

            <div className="theme-card rounded-2xl overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                    <th className="py-3 px-4 text-start">{t('Corridor & Equipment', 'المسار والمعدة')}</th>
                    <th className="py-3 px-4 text-start">{t('Preferred Carrier', 'الناقل المفضل')}</th>
                    <th className="py-3 px-4 text-end">{t('Contract Rate', 'السعر التعاقدي')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.contractLanes.map((lane) => (
                    <tr key={lane.id}>
                      <td className="py-3 px-4 font-mono">
                        <div className="font-bold">
                          {lane.originHubCode} → {lane.destinationHubCode}
                        </div>
                        <div className="theme-muted">{lane.equipmentType}</div>
                      </td>
                      <td className="py-3 px-4">
                        {isAr ? lane.preferredCarrierNameAr : lane.preferredCarrierNameEn}
                      </td>
                      <td className="py-3 px-4 text-end font-mono font-bold tabular-nums text-emerald-500" dir="ltr">
                        {formatMoney(lane.contractRateCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SUB-USER RBAC & WAREHOUSE SCOPES */}
      {tab === 'rbac' && (
        <div className="space-y-6">
          <form onSubmit={handleInviteSubUser} className="theme-card rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-extrabold">
              {t('Invite Coordinator / Warehouse Manager / Finance User', 'دعوة منسق شحن أو مدير مستودع أو مالي')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                placeholder="warehouse@enterprise.ye"
                dir="ltr"
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              />
              <select
                value={subRoleTitle}
                onChange={(e) => setSubRoleTitle(e.target.value)}
                className="theme-input rounded-xl px-3.5 py-2.5 text-xs font-mono"
              >
                <option value="WAREHOUSE_MANAGER">WAREHOUSE_MANAGER</option>
                <option value="LOGISTICS_COORDINATOR">LOGISTICS_COORDINATOR</option>
                <option value="ENTERPRISE_FINANCE">ENTERPRISE_FINANCE</option>
              </select>
            </div>

            {data.warehouses.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-xs theme-muted font-semibold">
                  {t('Restrict to Warehouse Scopes (leave empty for All):', 'تقييد نطاق المستودعات (اتركه فارغاً للجميع):')}
                </span>
                <div className="flex flex-wrap gap-3 pt-1">
                  {data.warehouses.map((wh) => {
                    const checked = subWarehouseScopes.includes(wh.code);
                    return (
                      <label key={wh.id} className="inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSubWarehouseScopes((prev) =>
                              checked ? prev.filter((c) => c !== wh.code) : [...prev, wh.code]
                            )
                          }
                        />
                        <span>{wh.code}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {(
                [
                  ['shipments', 'Shipments', 'الشحنات'],
                  ['warehouses', 'Warehouses', 'المستودعات'],
                  ['procurement', 'Procurement', 'المشتريات'],
                  ['escrowFinance', 'Escrow / Finance', 'المالية والضمان'],
                  ['epodAudit', 'ePOD Audit', 'تدقيق التسليم'],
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
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                {t('Invite Scoped User', 'إرسال الدعوة')}
              </button>
            </div>
          </form>

          <div className="theme-card rounded-2xl overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('User & Warehouse Scope', 'المستخدم ونطاق المستودعات')}</th>
                  <th className="py-3 px-2 text-start">{t('Shipments', 'الشحنات')}</th>
                  <th className="py-3 px-2 text-start">{t('Warehouses', 'المستودعات')}</th>
                  <th className="py-3 px-2 text-start">{t('Procurement', 'المشتريات')}</th>
                  <th className="py-3 px-2 text-start">{t('Finance', 'المالية')}</th>
                  <th className="py-3 px-2 text-start">{t('ePOD', 'التسليم')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.subUsers.map((sub) => (
                  <tr key={sub.id}>
                    <td className="py-3.5 px-4">
                      <div className="font-bold">{isAr ? sub.fullNameAr : sub.fullNameEn}</div>
                      <div className="theme-muted font-mono">
                        {sub.email} · {sub.roleTitle} ·{' '}
                        {(sub.warehouseScopeCodes && sub.warehouseScopeCodes.length > 0
                          ? sub.warehouseScopeCodes.join(', ')
                          : 'ALL HUBS')}
                      </div>
                    </td>
                    {(
                      ['shipments', 'warehouses', 'procurement', 'escrowFinance', 'epodAudit'] as const
                    ).map((modKey) => (
                      <td key={modKey} className="py-3.5 px-2">
                        <select
                          value={sub.shipperPermissions?.[modKey] || 'NONE'}
                          disabled={busyKey === `sub-${sub.id}-${modKey}`}
                          onChange={(e) =>
                            void handleUpdateSubUserPerm(sub, modKey, e.target.value as PermissionAccessLevel)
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

      {/* TAB 4: ESCROW WALLET & CORRIDOR COST ANALYTICS */}
      {tab === 'finance' && (
        <div className="space-y-6">
        <AccountingEscrowLedgerPanel mode="SHIPPER" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <div className="theme-card rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-emerald-500" />
                <span>{t('Integer-Cent Cost-Per-Corridor Analytics', 'تحليلات تكلفة المسارات بالسنت')}</span>
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                      <th className="py-2.5 px-3 text-start">{t('Corridor', 'المسار')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Loads', 'الشحنات')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Total Weight', 'إجمالي الوزن')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Avg Rate', 'متوسط الأجرة')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Total Spend', 'إجمالي الإنفاق')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {data.corridorAnalytics.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-4 px-3 theme-muted text-center">
                          {t('No shipments posted yet for this shipper tenant.', 'لا توجد شحنات مسجلة بعد لهذا الحساب.')}
                        </td>
                      </tr>
                    ) : (
                      data.corridorAnalytics.map((row) => (
                        <tr key={row.route}>
                          <td className="py-3 px-3 font-semibold">{row.route}</td>
                          <td className="py-3 px-3 text-end font-mono tabular-nums">{row.shipmentCount}</td>
                          <td className="py-3 px-3 text-end font-mono tabular-nums">
                            {row.totalWeightKg.toLocaleString()} kg
                          </td>
                          <td className="py-3 px-3 text-end font-mono tabular-nums" dir="ltr">
                            {formatMoney(row.avgRateCents)}
                          </td>
                          <td className="py-3 px-3 text-end font-mono font-bold tabular-nums text-emerald-500" dir="ltr">
                            {formatMoney(row.totalSpendCents)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="theme-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold">
                {t('Shipper Admin Audit History', 'سجل تدقيق إدارة الشاحن')}
              </h3>
              <div className="divide-y divide-[var(--border-subtle)] text-xs">
                {data.auditLogs.length === 0 ? (
                  <p className="theme-muted py-2">{t('No shipper admin events logged yet.', 'لا توجد أحداث مسجلة بعد.')}</p>
                ) : (
                  data.auditLogs.slice(0, 8).map((log) => (
                    <div key={log.id} className="py-2.5 space-y-0.5">
                      <div className="font-mono text-[11px] font-bold text-emerald-500">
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

          {/* Prepaid Wallet Top-Up */}
          <form onSubmit={handleDepositWallet} className="theme-card rounded-2xl p-5 space-y-4 h-fit">
            <h3 className="text-sm font-extrabold">
              {t('Fund Prepaid Escrow Wallet', 'تغذية محفظة الضمان المسبقة')}
            </h3>
            <p className="text-xs theme-muted">
              {t(
                'Deposits post an immediate balanced US GAAP journal (DR 1010 Escrow Trust Cash / CR 2100 Shipper Escrow Liability).',
                'يُرحّل الإيداع فوراً كقيد محاسبي متوازن وفق المعايير الأمريكية (مدين 1010 / دائن 2100).'
              )}
            </p>
            <div className="p-3.5 rounded-xl border theme-surface space-y-1 text-xs">
              <div className="theme-muted">{t('Current Wallet Balance', 'الرصيد الحالي')}</div>
              <div className="text-xl font-extrabold font-mono tabular-nums text-emerald-500" dir="ltr">
                {formatMoney(data.financials.prepaidWalletBalanceCents)}
              </div>
            </div>
            <label className="text-xs space-y-1 block">
              <span className="theme-muted">{t('Deposit Amount (USD)', 'مبلغ الإيداع بالدولار')}</span>
              <input
                type="number"
                min={10}
                step={10}
                required
                value={depositUsd}
                onChange={(e) => setDepositUsd(e.target.value)}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold"
              />
            </label>
            <button
              type="submit"
              disabled={busyKey === 'wallet-deposit'}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
            >
              {busyKey === 'wallet-deposit'
                ? t('Posting GAAP Journal...', 'جاري ترحيل القيد...')
                : t('Deposit & Post Balanced Journal', 'إيداع وترحيل القيد المتوازن')}
            </button>
          </form>
        </div>
        </div>
      )}
      {tab === 'billing' && (
        <SubscriptionPricingShowcase mode="tenant-billing" defaultCategory="SHIPPER_ENTERPRISE" compact />
      )}

      {tab === 'governance' && (
        <UsersAndItemsGovernancePanel
          mode="SHIPPER"
          initialTab="ITEMS"
          onRefreshParent={() => void loadOverview()}
        />
      )}

      {tab === 'wms' && <WmsLoadBuilderPanel defaultView="INVENTORY" />}

      {tab === 'email' && (
        <EmailTemplatesConfigPanel defaultTenantSlug={data.tenantSlug} allowTenantSelector={false} />
      )}
      </div>
    </PortalSidebarShell>
  );
}
