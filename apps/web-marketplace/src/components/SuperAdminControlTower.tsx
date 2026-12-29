'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  BookOpenCheck,
  Bot,
  Boxes,
  Building2,
  CheckCircle2,
  Coins,
  Crown,
  KeyRound,
  LayoutTemplate,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  ScrollText,
  Settings2,
  ShieldCheck,
  Sliders,
  Users,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  simulateHybridRevenueModel,
  type AdminAuditLogEntry,
  type EnterprisePartnerLead,
  type FxRateHistoryItem,
  type FxRateMap,
  type GatewayConfigState,
  type HybridRevenueLedgerBreakdown,
  type PlatformPricingConfig,
  type PostedJournalEntry,
  type RbacMatrixRow,
  type TenantFeatureFlags,
  type TenantGovernanceRecord,
  type TenantType,
  type TrialBalanceSnapshot,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { WhatsApp2FAModal } from './WhatsApp2FAModal';
import { PortalSidebarShell } from './PortalSidebarShell';
import { UsersAndItemsGovernancePanel } from './UsersAndItemsGovernancePanel';
import { AiWorkflowsStudioPanel } from './AiWorkflowsStudioPanel';
import { WmsLoadBuilderPanel } from './WmsLoadBuilderPanel';
import { UnifiedAccountingWorkspace } from './UnifiedAccountingWorkspace';
import { EmailTemplatesConfigPanel } from './EmailTemplatesConfigPanel';
import { SubscriptionTiersAdminPanel } from './SubscriptionTiersAdminPanel';
import { HomeMediaCmsPanel } from './HomeMediaCmsPanel';
import { TenantIsolationConfigPanel } from './TenantIsolationConfigPanel';
import { ObservabilityRadarDeck } from './ObservabilityRadarDeck';

interface SuperAdminOverviewPayload {
  actor: {
    id: string;
    name: string;
    role: string;
  };
  kpis: {
    gmvCents: number;
    netPlatformRevenueCents: number;
    escrowHeldCents: number;
    activeTrucksCount: number;
    activeShipmentsCount: number;
    openDisputesCount: number;
  };
  hybridRevenue?: HybridRevenueLedgerBreakdown;
  subscriptionStats?: {
    activeSubscribersCount: number;
    averageArpuCents: number;
    tiersCount: number;
  };
  tenants: TenantGovernanceRecord[];
  partnerLeads?: EnterprisePartnerLead[];
  pricingConfig: PlatformPricingConfig;
  fxRates: FxRateMap;
  fxUpdatedAt: string;
  fxHistory: FxRateHistoryItem[];
  trialBalance: TrialBalanceSnapshot;
  journalEntries: PostedJournalEntry[];
  gatewayConfig: GatewayConfigState;
  rbacMatrix: RbacMatrixRow[];
  auditLogs: AdminAuditLogEntry[];
}

type SuperTab =
  | 'tenants'
  | 'observability'
  | 'plans'
  | 'cms'
  | 'pricing'
  | 'fx'
  | 'ledger'
  | 'gateways'
  | 'governance'
  | 'wms'
  | 'ai_agents'
  | 'email'
  | 'audit';

interface PendingSensitiveAction {
  titleEn: string;
  titleAr: string;
  subtitleEn: string;
  subtitleAr: string;
  endpoint: string;
  payload: Record<string, unknown>;
  onSuccess?: (json: Record<string, unknown>) => void;
}

const ADJUSTMENT_ACCOUNTS = [
  { code: '1000', en: 'Operating Cash — USD Treasury', ar: 'النقد التشغيلي - الخزينة بالدولار' },
  { code: '1010', en: 'Escrow Trust Cash Account', ar: 'حساب أمانة الضمان المالي' },
  { code: '1150', en: 'Carrier Fuel Advances Receivable', ar: 'سلف وقود الناقلين المدينة' },
  { code: '2000', en: 'Accounts Payable — Carriers & Drivers', ar: 'ذمم دائنة - الناقلون والسائقون' },
  { code: '2100', en: 'Shipper Escrow Deposit Liability', ar: 'التزام ودائع ضمان الشاحنين' },
  { code: '4010', en: 'Managed Brokerage Gross Revenue', ar: 'إيرادات الوساطة المدارة (إجمالي)' },
  { code: '4020', en: 'Open Marketplace & Truck Rental Take-Rate', ar: 'إيرادات عمولة السوق المفتوح والتأجير' },
  { code: '4030', en: 'Fintech & 48h QuickPay Fee Revenue', ar: 'إيرادات التمويل والسداد السريع 48 ساعة' },
  { code: '4040', en: 'SaaS & White-Label Subscription Revenue', ar: 'إيرادات اشتراكات SaaS والهوية الخاصة' },
  { code: '5010', en: 'Carrier Linehaul Cost (Brokerage COGS)', ar: 'تكلفة الناقل المباشر (وساطة مدارة)' },
  { code: '6100', en: 'Treasury FX & Settlement Adjustments', ar: 'تسويات الخزينة وفروق الصرف' },
];

export function SuperAdminControlTower() {
  const { t, locale, isAr, formatMoney, authFetch, user, updateFxRates, refreshFeeSchedule } = useTrucker();
  const [tab, setTab] = useState<SuperTab>('tenants');
  const [data, setData] = useState<SuperAdminOverviewPayload | null>(null);
  const [uploadingLogoSlug, setUploadingLogoSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // WhatsApp 2FA gated sensitive action queue
  const [pending2fa, setPending2fa] = useState<PendingSensitiveAction | null>(null);

  // New tenant form
  const [tenNameEn, setTenNameEn] = useState('');
  const [tenNameAr, setTenNameAr] = useState('');
  const [tenSlug, setTenSlug] = useState('');
  const [tenType, setTenType] = useState<TenantType>('HYBRID');
  const [tenCity, setTenCity] = useState('Aden Port');
  const [tenCreditUsd, setTenCreditUsd] = useState('25000');
  const [selectedIsolationTenantSlug, setSelectedIsolationTenantSlug] = useState<string>('');
  const [cleanupPreview, setCleanupPreview] = useState<Record<string, unknown> | null>(null);
  const [cleanupBusy, setCleanupBusy] = useState(false);

  // Pricing form
  const [marginFloorBps, setMarginFloorBps] = useState('1000');
  const [marginTargetBps, setMarginTargetBps] = useState('1450');
  const [commissionBps, setCommissionBps] = useState('350');
  const [quickpayBps, setQuickpayBps] = useState('250');
  const [maxFuelPct, setMaxFuelPct] = useState('40');

  // Hybrid Revenue & Margin Simulator inputs
  const [simSubscribers, setSimSubscribers] = useState('45');
  const [simArpuUsd, setSimArpuUsd] = useState('189');
  const [simMarketplaceGmvUsd, setSimMarketplaceGmvUsd] = useState('650000');
  const [simBrokerageGmvUsd, setSimBrokerageGmvUsd] = useState('420000');
  const [simQuickpayAdoptionPct, setSimQuickpayAdoptionPct] = useState('45');
  const [simAvgTierDiscountBps, setSimAvgTierDiscountBps] = useState('75');

  const hybridSim = useMemo(() => {
    const effMktBps = Math.max(50, Math.round(Number(commissionBps) || 350) - Math.round(Number(simAvgTierDiscountBps) || 0));
    const effQpBps = Math.max(50, Math.round(Number(quickpayBps) || 250) - Math.round((Number(simAvgTierDiscountBps) || 0) * 0.5));
    return simulateHybridRevenueModel({
      monthlyActiveSubscribers: Math.max(0, Number(simSubscribers) || 0),
      avgSubscriptionArpuCents: Math.max(0, Math.round((Number(simArpuUsd) || 0) * 100)),
      monthlyMarketplaceGmvCents: Math.max(0, Math.round((Number(simMarketplaceGmvUsd) || 0) * 100)),
      weightedMarketplaceTakeRateBps: effMktBps,
      monthlyManagedBrokerageGmvCents: Math.max(0, Math.round((Number(simBrokerageGmvUsd) || 0) * 100)),
      brokerageTargetSpreadBps: Math.max(100, Math.round(Number(marginTargetBps) || 1450)),
      quickpayAdoptionPct: Math.min(100, Math.max(0, Number(simQuickpayAdoptionPct) || 0)),
      weightedQuickpayFeeBps: effQpBps,
    });
  }, [
    commissionBps,
    quickpayBps,
    marginTargetBps,
    simSubscribers,
    simArpuUsd,
    simMarketplaceGmvUsd,
    simBrokerageGmvUsd,
    simQuickpayAdoptionPct,
    simAvgTierDiscountBps,
  ]);

  // FX form
  const [fxSar, setFxSar] = useState('3.75');
  const [fxYerAden, setFxYerAden] = useState('2050');
  const [fxYerSanaa, setFxYerSanaa] = useState('535');

  // Manual GAAP journal adjustment form
  const [adjDebitCode, setAdjDebitCode] = useState('1010');
  const [adjCreditCode, setAdjCreditCode] = useState('2100');
  const [adjAmountUsd, setAdjAmountUsd] = useState('500');
  const [adjDesc, setAdjDesc] = useState('Treasury escrow reconciliation adjustment');
  const [ledgerSearch, setLedgerSearch] = useState('');

  // Audit filter
  const [auditScopeFilter, setAuditScopeFilter] = useState<string>('ALL');
  const [auditSearch, setAuditSearch] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorCode(null);
    setErrorMessage('');
    try {
      const res = await authFetch('/v2/admin/super/overview');
      const json = await res.json();
      if (!res.ok) {
        setErrorCode(res.status);
        setErrorMessage('');
        setData(null);
        // Fire immutable audit event for unauthorized direct access attempt
        void authFetch('/v2/platform/security/audit-access', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: '/super-admin', statusCode: res.status }),
        }).catch(() => undefined);
        return;
      }
      const payload = json as SuperAdminOverviewPayload;
      setData(payload);
      setMarginFloorBps(String(payload.pricingConfig.managedBrokerageMarginFloorBps));
      setMarginTargetBps(String(payload.pricingConfig.managedBrokerageMarginTargetBps));
      setCommissionBps(String(payload.pricingConfig.marketplaceCommissionBps));
      setQuickpayBps(String(payload.pricingConfig.quickpayFeeBps));
      setMaxFuelPct(String(payload.pricingConfig.maxFuelAdvancePct));
      setFxSar(String(payload.fxRates.SAR));
      setFxYerAden(String(payload.fxRates.YER_ADEN));
      setFxYerSanaa(String(payload.fxRates.YER_SANAA));
    } catch {
      setErrorCode(404);
      setErrorMessage('');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, user?.id]);

  const executeVerifiedMutation = async (action: PendingSensitiveAction, actionToken: string) => {
    setBusyKey(action.endpoint);
    setStatusBanner(null);
    try {
      const res = await authFetch(action.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...action.payload,
          action_verification_token: actionToken,
        }),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setStatusBanner({
          tone: 'err',
          text: String(json.detail || t('Super Admin mutation rejected.', 'تم رفض العملية.')),
        });
        return;
      }
      action.onSuccess?.(json);
      setStatusBanner({
        tone: 'ok',
        text: t(
          `${action.titleEn} completed with WhatsApp 2FA verification.`,
          `تم تنفيذ "${action.titleAr}" بنجاح بعد التحقق الثنائي عبر واتساب.`
        ),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdatePartnerLeadStatus = async (
    leadId: string,
    nextStatus: NonNullable<EnterprisePartnerLead['status']>
  ) => {
    setBusyKey(`lead-${leadId}`);
    try {
      const res = await authFetch(`/v2/admin/platform/partner-leads/${encodeURIComponent(leadId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not update inquiry status.', 'تعذر تحديث حالة الطلب.') });
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: t(`Updated partner inquiry status to ${nextStatus}.`, `تم تحديث حالة طلب الشراكة إلى ${nextStatus}.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleProvisionTenant = (e: React.FormEvent) => {
    e.preventDefault();
    setPending2fa({
      titleEn: 'Provision White-Label Tenant',
      titleAr: 'إنشاء مؤسسة جديدة',
      subtitleEn: `Confirm provisioning /${tenSlug || tenNameEn} with WhatsApp 2FA.`,
      subtitleAr: `تأكيد إنشاء المؤسسة /${tenSlug || tenNameEn} عبر التحقق الثنائي.`,
      endpoint: '/v2/admin/super/tenants',
      payload: {
        name_en: tenNameEn,
        name_ar: tenNameAr || tenNameEn,
        slug: tenSlug,
        tenant_type: tenType,
        city_en: tenCity,
        city_ar: tenCity,
        credit_limit_cents: Math.max(0, Math.round(Number(tenCreditUsd || 0) * 100)),
      },
      onSuccess: () => {
        setTenNameEn('');
        setTenNameAr('');
        setTenSlug('');
      },
    });
  };

  const handleUpdateTenant = (
    tenant: TenantGovernanceRecord,
    patch: {
      status?: 'ACTIVE' | 'SUSPENDED' | 'PENDING_KYB';
      feature_flags?: TenantFeatureFlags;
      credit_limit_cents?: number;
    }
  ) => {
    setPending2fa({
      titleEn: `Update Tenant /${tenant.slug}`,
      titleAr: `تحديث حوكمة /${tenant.slug}`,
      subtitleEn: 'High-risk tenant status, feature flag, or credit limit change requires WhatsApp 2FA.',
      subtitleAr: 'تعديل حالة المؤسسة أو الصلاحيات أو الحد الائتماني يتطلب تحقق واتساب ثنائي.',
      endpoint: `/v2/admin/super/tenants/${encodeURIComponent(tenant.slug)}/update`,
      payload: patch,
    });
  };

  const handleSaveTenantIsolation = (slug: string, payload: Record<string, unknown>) => {
    setPending2fa({
      titleEn: `Update Domain & DB Isolation for /${slug}`,
      titleAr: `تحديث النطاق وعزل القاعدة للمؤسسة /${slug}`,
      subtitleEn: 'Changing tenant DB isolation mode, external DSN, or custom domain requires 2FA.',
      subtitleAr: 'تغيير وضع عزل قاعدة البيانات أو النطاق المخصص يتطلب تحققاً ثنائياً.',
      endpoint: `/v2/admin/super/tenants/${encodeURIComponent(slug)}/isolation`,
      payload,
    });
  };

  const handleCleanupDryRun = async () => {
    setCleanupBusy(true);
    try {
      const res = await authFetch('/v2/admin/super/cleanup-test-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dry_run: true }),
      });
      const json = await res.json();
      if (res.ok) setCleanupPreview(json);
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleCleanupPurge = () => {
    setPending2fa({
      titleEn: 'Purge Quarantined Test & Mock Data',
      titleAr: 'حذف بيانات الاختبار والعينات المعزولة',
      subtitleEn: 'Removes is_test_data=true rows & disables mockData fixtures while preserving all real tenants/DBs.',
      subtitleAr: 'يحذف السجلات التجريبية المعزولة فقط مع الحفاظ الكامل على جميع المؤسسات الحقيقية وقواعد بياناتها.',
      endpoint: '/v2/admin/super/cleanup-test-data',
      payload: { dry_run: false },
      onSuccess: () => {
        setCleanupPreview(null);
      },
    });
  };

  const handleSavePricing = (e: React.FormEvent) => {
    e.preventDefault();
    setPending2fa({
      titleEn: 'Update Pricing & Margin Guardrails',
      titleAr: 'تحديث قواعد التسعير والهوامش',
      subtitleEn: 'Confirm global take-rate, QuickPay fee, and fuel advance cap changes.',
      subtitleAr: 'تأكيد تعديل نسب العمولات والسداد السريع وسقف سلفة الوقود.',
      endpoint: '/v2/admin/super/pricing',
      payload: {
        managed_brokerage_margin_floor_bps: Number(marginFloorBps),
        managed_brokerage_margin_target_bps: Number(marginTargetBps),
        marketplace_commission_bps: Number(commissionBps),
        quickpay_fee_bps: Number(quickpayBps),
        max_fuel_advance_pct: Number(maxFuelPct),
      },
    });
  };

  const handlePublishFx = (e: React.FormEvent) => {
    e.preventDefault();
    const sar = Number(fxSar);
    const yerAden = Number(fxYerAden);
    const yerSanaa = Number(fxYerSanaa);
    setPending2fa({
      titleEn: 'Publish Live 4-Currency FX Rates',
      titleAr: 'نشر أسعار الصرف الحية للعملات الأربع',
      subtitleEn: `Confirm SAR=${sar}, YER (Aden)=${yerAden}, YER (Sana'a)=${yerSanaa} per 1 USD.`,
      subtitleAr: `تأكيد نشر أسعار الصرف الحية مقابل الدولار الأمريكي.`,
      endpoint: '/v2/admin/super/fx',
      payload: {
        SAR: sar,
        YER_ADEN: yerAden,
        YER_SANAA: yerSanaa,
        source: 'SUPER_ADMIN_TREASURY',
      },
      onSuccess: () => {
        updateFxRates({ SAR: sar, YER_ADEN: yerAden, YER_SANAA: yerSanaa });
      },
    });
  };

  const handlePostManualAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = Math.round(Number(adjAmountUsd || 0) * 100);
    if (amountCents <= 0 || adjDebitCode === adjCreditCode) {
      setStatusBanner({
        tone: 'err',
        text: t(
          'Select two different accounts and a positive USD amount.',
          'اختر حسابين مختلفين ومبلغاً موجباً للدولار.'
        ),
      });
      return;
    }
    const drAcct = ADJUSTMENT_ACCOUNTS.find((a) => a.code === adjDebitCode)!;
    const crAcct = ADJUSTMENT_ACCOUNTS.find((a) => a.code === adjCreditCode)!;
    setPending2fa({
      titleEn: 'Post Balanced US GAAP Manual Adjustment',
      titleAr: 'ترحيل قيد تسوية محاسبي يدوي',
      subtitleEn: `DR ${drAcct.code} / CR ${crAcct.code} for ${formatMoney(amountCents, 'USD')} (integer cents).`,
      subtitleAr: `مدين ${drAcct.code} / دائن ${crAcct.code} بقيمة ${formatMoney(amountCents, 'USD')}.`,
      endpoint: '/v2/admin/super/ledger/adjust',
      payload: {
        description_en: adjDesc,
        description_ar: adjDesc,
        lines: [
          {
            accountCode: drAcct.code,
            accountNameEn: drAcct.en,
            accountNameAr: drAcct.ar,
            debitCents: amountCents,
            creditCents: 0,
            memoEn: adjDesc,
            memoAr: adjDesc,
          },
          {
            accountCode: crAcct.code,
            accountNameEn: crAcct.en,
            accountNameAr: crAcct.ar,
            debitCents: 0,
            creditCents: amountCents,
            memoEn: adjDesc,
            memoAr: adjDesc,
          },
        ],
      },
    });
  };

  const handleToggleGateway = async (key: keyof GatewayConfigState, nextVal: boolean) => {
    setBusyKey(`gw-${key}`);
    setStatusBanner(null);
    try {
      const res = await authFetch('/v2/admin/super/gateways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: nextVal }),
      });
      if (res.ok) {
        setStatusBanner({
          tone: 'ok',
          text: t('Updated gateway & notification policy.', 'تم تحديث إعدادات البوابة والإشعارات.'),
        });
        await loadOverview();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const filteredJournals = useMemo(() => {
    if (!data) return [];
    const q = ledgerSearch.trim().toLowerCase();
    if (!q) return data.journalEntries;
    return data.journalEntries.filter(
      (je) =>
        je.entryNumber.toLowerCase().includes(q) ||
        je.descriptionEn.toLowerCase().includes(q) ||
        je.referenceId.toLowerCase().includes(q)
    );
  }, [data, ledgerSearch]);

  const filteredAuditLogs = useMemo(() => {
    if (!data) return [];
    const q = auditSearch.trim().toLowerCase();
    return data.auditLogs.filter((log) => {
      if (auditScopeFilter !== 'ALL' && log.scope !== auditScopeFilter) return false;
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q) ||
        log.targetId.toLowerCase().includes(q) ||
        log.summaryEn.toLowerCase().includes(q)
      );
    });
  }, [data, auditScopeFilter, auditSearch]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <div className="theme-card rounded-2xl p-8 flex items-center gap-3 text-sm theme-muted">
          <RefreshCw className="w-4 h-4 animate-spin text-amber-500" />
          <span>{t('Loading Super Admin Master Control Panel...', 'جاري تحميل برج التحكم — الإدارة العليا...')}</span>
        </div>
      </div>
    );
  }

  if (errorCode || !data) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-20 text-center">
        <div className="theme-card rounded-3xl p-10 space-y-5">
          <p className="text-5xl font-extrabold font-mono text-amber-500">404</p>
          <h1 className="text-2xl font-extrabold">
            {t('Page Not Found', 'الصفحة غير موجودة')}
          </h1>
          <p className="text-sm theme-muted leading-relaxed">
            {t(
              'The page you requested could not be found or is no longer available.',
              'الصفحة التي طلبتها غير متاحة أو غير موجودة.'
            )}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
            >
              {t('Back to Home', 'العودة للرئيسية')}
            </Link>
            <Link
              href="/market"
              className="px-5 py-2.5 rounded-xl border border-[var(--border-subtle)] hover:border-amber-500/40 font-bold text-xs"
            >
              {t('Open Marketplace', 'تصفح السوق')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const tabs: { id: SuperTab; labelEn: string; labelAr: string; icon: React.ReactNode }[] = [
    { id: 'tenants', labelEn: 'Tenants & Flags', labelAr: 'المؤسسات والميزات', icon: <Building2 className="w-4 h-4" /> },
    { id: 'observability', labelEn: 'Observability Radar', labelAr: 'رادار المراقبة التنفيذية', icon: <Activity className="w-4 h-4" /> },
    { id: 'plans', labelEn: 'Subscriptions & Watchdog', labelAr: 'الباقات وحماية الجلسة', icon: <Crown className="w-4 h-4" /> },
    { id: 'cms', labelEn: 'Home Media CMS', labelAr: 'وسائط ومحتوى الرئيسية', icon: <LayoutTemplate className="w-4 h-4" /> },
    { id: 'pricing', labelEn: 'Pricing & Guardrails', labelAr: 'التسعير والهوامش', icon: <Sliders className="w-4 h-4" /> },
    { id: 'fx', labelEn: '4-Currency FX Oracle', labelAr: 'أسعار الصرف الحية', icon: <Coins className="w-4 h-4" /> },
    { id: 'ledger', labelEn: 'US GAAP Trial Balance', labelAr: 'ميزان المراجعة GAAP', icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'gateways', labelEn: 'Gateways & RBAC', labelAr: 'البوابات ومصفوفة RBAC', icon: <Settings2 className="w-4 h-4" /> },
    { id: 'governance', labelEn: 'Users, Items & Payments', labelAr: 'المستخدمون والأصناف والمدفوعات', icon: <Users className="w-4 h-4" /> },
    { id: 'wms', labelEn: 'WMS & 3D Load-Builder', labelAr: 'المستودعات والتحميل 3D', icon: <Boxes className="w-4 h-4" /> },
    { id: 'ai_agents', labelEn: 'AI Agents (Atlas/Nova/Mercury/Sentinel)', labelAr: 'وكلاء الذكاء الاصطناعي', icon: <Bot className="w-4 h-4" /> },
    { id: 'email', labelEn: 'Email & Auto-Replies', labelAr: 'البريد والردود التلقائية', icon: <Mail className="w-4 h-4" /> },
    { id: 'audit', labelEn: 'Audit & Security Log', labelAr: 'سجل التدقيق والأمان', icon: <ScrollText className="w-4 h-4" /> },
  ];

  return (
    <PortalSidebarShell
      portalId="super-admin"
      portalTitle={t('Super Admin Tower', 'برج الإدارة العليا')}
      portalSubtitle={t('WhatsApp 2FA Enforced', 'تحقق واتساب إجباري')}
      portalIcon={<KeyRound className="w-4 h-4" />}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as SuperTab)}
      navItems={tabs.map((item) => ({
        id: item.id,
        label: t(item.labelEn, item.labelAr),
        icon: item.icon,
        badge:
          item.id === 'tenants'
            ? data.tenants.length
            : item.id === 'audit'
              ? data.auditLogs.length
              : undefined,
      }))}
    >
      <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="space-y-1.5">
          <div className="text-xs font-mono font-bold text-amber-500 uppercase tracking-wider flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5" />
            <span>
              {t('SUPER ADMIN MASTER CONTROL PANEL', 'برج التحكم الرئيسي — الإدارة العليا')} ·{' '}
              {t('WHATSAPP 2FA ENFORCED', 'محمي بالتحقق الثنائي عبر واتساب')}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            {t('Global Treasury, Tenant Governance & US GAAP Ledger', 'الخزينة العالمية وحوكمة المؤسسات والدفتر المحاسبي')}
          </h1>
          <p className="text-sm theme-muted">
            {t(
              'Multi-currency executive telemetry across USD, SAR, YER (Aden), and YER (Sana\'a) with zero-drift integer-cent GAAP verification.',
              'مراقبة تنفيذية بأربع عملات مع ميزان مراجعة مزدوج القيد بسنتات الدولار الصحيحة وسجل تدقيق غير قابل للتعديل.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/platform-admin"
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap shrink-0"
          >
            {t('Platform Ops Desk', 'مكتب عمليات المنصة')}
          </Link>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('Sync Telemetry', 'مزامنة')}</span>
          </button>
        </div>
      </div>

      {/* 6-Metric Executive KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] theme-muted">{t('Gross Freight GMV', 'إجمالي حجم الشحن')}</p>
          <p className="text-lg font-extrabold font-mono tabular-nums" dir="ltr">
            {formatMoney(data.kpis.gmvCents)}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] theme-muted">{t('Net Platform Revenue', 'صافي إيرادات المنصة')}</p>
          <p className="text-lg font-extrabold font-mono tabular-nums text-emerald-500" dir="ltr">
            {formatMoney(data.kpis.netPlatformRevenueCents)}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] theme-muted">{t('Escrow Trust Held', 'أرصدة الضمان المحتجزة')}</p>
          <p className="text-lg font-extrabold font-mono tabular-nums text-amber-500" dir="ltr">
            {formatMoney(data.kpis.escrowHeldCents)}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] theme-muted">{t('Active Trucks', 'الشاحنات النشطة')}</p>
          <p className="text-lg font-extrabold font-mono tabular-nums">{data.kpis.activeTrucksCount}</p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] theme-muted">{t('Active Shipments', 'الشحنات النشطة')}</p>
          <p className="text-lg font-extrabold font-mono tabular-nums">{data.kpis.activeShipmentsCount}</p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] theme-muted">{t('Open Disputes', 'النزاعات المفتوحة')}</p>
          <p className="text-lg font-extrabold font-mono tabular-nums text-rose-500">
            {data.kpis.openDisputesCount}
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

      {/* TAB 1: TENANT GOVERNANCE & FEATURE FLAGS */}
      {tab === 'tenants' && (
        <div className="space-y-6">
          <form onSubmit={handleProvisionTenant} className="theme-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <Plus className="w-4 h-4 text-amber-500" />
                <span>{t('Provision White-Label Tenant & /[slug]', 'إنشاء مؤسسة جديدة ورابط /[slug]')}</span>
              </h2>
              <span className="text-xs font-mono text-emerald-500">
                {t('Requires WhatsApp 2FA', 'يتطلب تحقق واتساب ثنائي')}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <input
                required
                value={tenNameEn}
                onChange={(e) => setTenNameEn(e.target.value)}
                placeholder={t('Company Name (EN)', 'اسم الشركة (EN)')}
                className="theme-input rounded-xl px-3 py-2 text-xs"
              />
              <input
                value={tenNameAr}
                onChange={(e) => setTenNameAr(e.target.value)}
                placeholder={t('Company Name (AR)', 'اسم الشركة (AR)')}
                className="theme-input rounded-xl px-3 py-2 text-xs"
              />
              <input
                required
                value={tenSlug}
                onChange={(e) => setTenSlug(e.target.value)}
                placeholder="slug-name"
                dir="ltr"
                className="theme-input rounded-xl px-3 py-2 text-xs font-mono"
              />
              <select
                value={tenType}
                onChange={(e) => setTenType(e.target.value as TenantType)}
                className="theme-input rounded-xl px-3 py-2 text-xs font-mono"
              >
                <option value="HYBRID">HYBRID</option>
                <option value="CARRIER">CARRIER</option>
                <option value="SHIPPER">SHIPPER</option>
                <option value="BROKER">BROKER</option>
                <option value="WAREHOUSE_3PL">WAREHOUSE_3PL</option>
              </select>
              <input
                type="number"
                min={0}
                value={tenCreditUsd}
                onChange={(e) => setTenCreditUsd(e.target.value)}
                placeholder={t('Credit Limit (USD)', 'الحد الائتماني ($)')}
                className="theme-input rounded-xl px-3 py-2 text-xs font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer whitespace-nowrap"
              >
                {t('Provision (2FA)', 'إنشاء (2FA)')}
              </button>
            </div>
          </form>

          <div className="theme-card rounded-2xl overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Tenant & /[slug]', 'المؤسسة والرابط')}</th>
                  <th className="py-3 px-4 text-start">{t('Feature Flags', 'تفعيل الوحدات')}</th>
                  <th className="py-3 px-4 text-end">{t('Credit Limit', 'الحد الائتماني')}</th>
                  <th className="py-3 px-4 text-end">{t('Governance', 'الإجراء')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.tenants.map((ten) => (
                  <tr key={ten.slug}>
                    <td className="py-3.5 px-4">
                      <div className="flex items-start gap-2.5">
                        <div className="w-9 h-9 rounded-lg border border-[var(--border-subtle)] bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                          {ten.logoUrl ? (
                            <img
                              src={ten.logoUrl}
                              alt={isAr ? ten.nameAr : ten.nameEn}
                              className="w-full h-full object-contain p-0.5"
                            />
                          ) : (
                            <span
                              className="w-full h-full flex items-center justify-center font-mono font-extrabold text-[11px] text-slate-950"
                              style={{ backgroundColor: ten.brandPrimaryColor || '#f59e0b' }}
                            >
                              {ten.logoInitials || ten.nameEn.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold">
                            {isAr ? ten.nameAr : ten.nameEn}{' '}
                            <Link href={`/${ten.slug}`} className="font-mono text-amber-500 hover:underline">
                              <bdi dir="ltr">/{ten.slug}</bdi>
                            </Link>
                          </div>
                          <div className="theme-muted font-mono">
                            {ten.tenantType} · {ten.status} · {ten.activeTrucks} {t('trucks', 'شاحنات')} ·{' '}
                            {ten.activeShipments} {t('loads', 'شحنات')}
                          </div>
                          <div className="text-[11px] font-mono text-emerald-500 mt-0.5" dir="ltr">
                            {ten.customDomain || `${ten.subdomain || ten.slug}.trucker-ye.online`} ·{' '}
                            {ten.dbRouting?.isolation_mode || 'SHARED_FALLBACK'} ({ten.dbRouting?.db_engine || 'sqlite'})
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                        {(
                          [
                            ['wms_enabled', 'WMS'],
                            ['quickpay_enabled', 'QuickPay'],
                            ['direct_rental_enabled', 'Rental'],
                            ['hybrid_mode', 'Hybrid'],
                          ] as const
                        ).map(([flagKey, label]) => {
                          const on = ten.featureFlags[flagKey];
                          return (
                            <button
                              key={flagKey}
                              type="button"
                              onClick={() =>
                                handleUpdateTenant(ten, {
                                  feature_flags: { ...ten.featureFlags, [flagKey]: !on },
                                })
                              }
                              className={`px-2 py-1 rounded-lg border cursor-pointer ${
                                on
                                  ? 'border-emerald-500/40 text-emerald-500 font-bold'
                                  : 'border-[var(--border-subtle)] theme-muted'
                              }`}
                            >
                              {label}: {on ? 'ON' : 'OFF'}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-end font-mono font-bold tabular-nums" dir="ltr">
                      {formatMoney(ten.creditLimitCents)}
                    </td>
                    <td className="py-3.5 px-4 text-end">
                      <div className="inline-flex items-center gap-2">
                        <label className="px-2.5 py-1.5 rounded-lg border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 text-xs font-bold cursor-pointer whitespace-nowrap inline-flex items-center gap-1">
                          <span>
                            {uploadingLogoSlug === ten.slug
                              ? t('Uploading...', 'جاري الرفع...')
                              : t('Logo', 'الشعار')}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            disabled={uploadingLogoSlug === ten.slug}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setUploadingLogoSlug(ten.slug);
                              try {
                                const fd = new FormData();
                                fd.append('logo', file);
                                fd.append('tenant_slug', ten.slug);
                                const res = await authFetch('/v2/tenant-portal/logo', {
                                  method: 'POST',
                                  headers: { 'X-Tenant-Slug': ten.slug },
                                  body: fd,
                                });
                                const json = await res.json().catch(() => ({}));
                                if (res.ok && json.logo_url) {
                                  setData((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          tenants: prev.tenants.map((item) =>
                                            item.slug === ten.slug ? { ...item, logoUrl: json.logo_url } : item
                                          ),
                                        }
                                      : prev
                                  );
                                }
                              } finally {
                                setUploadingLogoSlug(null);
                              }
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedIsolationTenantSlug((prev) =>
                              prev === ten.slug ? '' : ten.slug
                            )
                          }
                          className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-500 text-xs font-bold cursor-pointer whitespace-nowrap"
                        >
                          {selectedIsolationTenantSlug === ten.slug
                            ? t('Close DB/Domain', 'إغلاق')
                            : t('DB & Domain', 'القاعدة والنطاق')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateTenant(ten, {
                              status: ten.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED',
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap ${
                            ten.status === 'SUSPENDED'
                              ? 'border-emerald-500/40 text-emerald-500'
                              : 'border-rose-500/40 text-rose-500'
                          }`}
                        >
                          {ten.status === 'SUSPENDED' ? t('Reactivate (2FA)', 'إعادة تفعيل') : t('Suspend (2FA)', 'تعليق')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedIsolationTenantSlug &&
            (() => {
              const targetTen = data.tenants.find((x) => x.slug === selectedIsolationTenantSlug);
              if (!targetTen) return null;
              return (
                <TenantIsolationConfigPanel
                  mode="super_admin"
                  tenantSlug={targetTen.slug}
                  initialSubdomain={targetTen.subdomain || targetTen.slug}
                  initialCustomDomain={targetTen.customDomain || ''}
                  initialHomeConfig={targetTen.homeConfig}
                  initialDbRouting={targetTen.dbRouting}
                  onRequire2faSave={handleSaveTenantIsolation}
                  onSaved={() => void loadOverview()}
                />
              );
            })()}

          {/* Test/Mock Data Cleanup Readiness Panel */}
          <div className="theme-card rounded-2xl p-5 space-y-3 border border-amber-500/25">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold">
                  {t('Isolated Test/Mock Data Cleanup Readiness', 'جاهزية تنظيف بيانات الاختبار والعينات المعزولة')}
                </h3>
                <p className="text-xs theme-muted">
                  {t(
                    'Preview or safely remove quarantined is_test_data=true demo tenants & mockData fixtures once real production tenants are active.',
                    'معاينة أو حذف بيانات الاختبار والعينات التجريبية المعزولة بأمان دون المساس بأي مؤسسة حقيقية أو قاعدة بياناتها.'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={cleanupBusy}
                  onClick={() => void handleCleanupDryRun()}
                  className="px-3.5 py-2 rounded-xl border border-amber-500/40 text-amber-500 text-xs font-bold cursor-pointer"
                >
                  {cleanupBusy ? t('Checking...', 'جاري الفحص...') : t('Preview Cleanup (Dry-Run)', 'معاينة الحذف')}
                </button>
                <button
                  type="button"
                  onClick={handleCleanupPurge}
                  className="px-3.5 py-2 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-bold cursor-pointer"
                >
                  {t('Purge Test/Mock Data (2FA)', 'حذف البيانات التجريبية (2FA)')}
                </button>
              </div>
            </div>
            {cleanupPreview && (
              <pre className="text-[11px] font-mono bg-black/25 rounded-xl p-3 overflow-x-auto" dir="ltr">
                {JSON.stringify(cleanupPreview, null, 2)}
              </pre>
            )}
          </div>

          {/* Enterprise & White-Label Partner Inquiries */}
          <div className="theme-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                {t('Enterprise & White-Label Partner Inquiries', 'طلبات الشراكة المؤسسية والهوية الخاصة')}
              </h3>
              <span className="text-xs font-mono text-amber-500">
                {(data.partnerLeads || []).length} {t('leads', 'طلبات')}
              </span>
            </div>
            {(data.partnerLeads || []).length === 0 ? (
              <p className="text-xs theme-muted">
                {t('No partner inquiries submitted yet via /enterprise.', 'لا توجد طلبات شراكة مسجلة بعد عبر /enterprise.')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                      <th className="py-2.5 px-3 text-start">{t('Ref / Company', 'المرجع / الشركة')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Contact', 'التواصل')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Model / Volume', 'النموذج / الحجم')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Status', 'الحالة')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {(data.partnerLeads || []).map((lead) => (
                      <tr key={lead.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{lead.companyName}</div>
                          <div className="text-[11px] font-mono text-amber-500" dir="ltr">
                            {lead.referenceCode}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div>{lead.contactName}</div>
                          <div className="text-[11px] theme-muted font-mono" dir="ltr">
                            {lead.phone} · {lead.email}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-[11px]">{lead.partnerType}</div>
                          <div className="text-[11px] theme-muted">{lead.monthlyLoadsVolume}</div>
                        </td>
                        <td className="py-2.5 px-3 text-end">
                          <select
                            value={lead.status || 'NEW'}
                            disabled={busyKey === `lead-${lead.id}`}
                            onChange={(e) =>
                              void handleUpdatePartnerLeadStatus(
                                lead.id,
                                e.target.value as NonNullable<EnterprisePartnerLead['status']>
                              )
                            }
                            className="theme-input rounded-lg px-2 py-1 text-xs font-mono"
                          >
                            <option value="NEW">NEW</option>
                            <option value="CONTACTED">CONTACTED</option>
                            <option value="QUALIFIED">QUALIFIED</option>
                            <option value="ARCHIVED">ARCHIVED</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PRICING, MARGIN & 4-STREAM HYBRID REVENUE SIMULATOR */}
      {tab === 'pricing' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <form onSubmit={handleSavePricing} className="xl:col-span-5 theme-card rounded-2xl p-6 space-y-5 h-fit">
            <div className="space-y-1">
              <h2 className="text-base font-extrabold">
                {t('Global Dynamic Pricing, Take-Rate & Fintech Guardrails', 'ضوابط التسعير الديناميكي والعمولات والتمويل')}
              </h2>
              <p className="text-xs theme-muted">
                {t(
                  'Base guardrails (100 bps = 1.00%). Paid subscription tiers automatically discount Marketplace (GL 4020) and QuickPay (GL 4030) from these live baselines.',
                  'الضوابط الأساسية (100 نقطة = 1.00%). الباقات المدفوعة تطبّق خصوماتها تلقائياً على السوق المفتوح (4020) والسداد السريع (4030) من هذه القيم.'
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="text-xs space-y-1">
                <span className="theme-muted block">
                  {t('Brokerage Margin Floor (bps)', 'الحد الأدنى لهامش الوساطة (bps)')} ·{' '}
                  <strong className="text-amber-400">{(Number(marginFloorBps || 0) / 100).toFixed(2)}%</strong>
                </span>
                <input
                  type="number"
                  value={marginFloorBps}
                  onChange={(e) => setMarginFloorBps(e.target.value)}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="theme-muted block">
                  {t('Brokerage Target Spread (bps)', 'الهامش المستهدف للوساطة (bps)')} ·{' '}
                  <strong className="text-emerald-400">{(Number(marginTargetBps || 0) / 100).toFixed(2)}%</strong>
                </span>
                <input
                  type="number"
                  value={marginTargetBps}
                  onChange={(e) => setMarginTargetBps(e.target.value)}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="theme-muted block">
                  {t('Starter Marketplace Fee (bps)', 'عمولة السوق للباقة المجانية (bps)')} ·{' '}
                  <strong className="text-amber-400">{(Number(commissionBps || 0) / 100).toFixed(2)}%</strong>
                </span>
                <input
                  type="number"
                  value={commissionBps}
                  onChange={(e) => setCommissionBps(e.target.value)}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="theme-muted block">
                  {t('Starter 48h QuickPay Fee (bps)', 'رسوم السداد السريع 48 س (bps)')} ·{' '}
                  <strong className="text-sky-400">{(Number(quickpayBps || 0) / 100).toFixed(2)}%</strong>
                </span>
                <input
                  type="number"
                  value={quickpayBps}
                  onChange={(e) => setQuickpayBps(e.target.value)}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
                />
              </label>
              <label className="text-xs space-y-1 sm:col-span-2">
                <span className="theme-muted block">
                  {t('Maximum Carrier Fuel Advance Cap (% — Hard Ceiling 40%)', 'الحد الأقصى لسلفة الوقود للناقل (بحد أقصى 40%)')}
                </span>
                <input
                  type="number"
                  min={10}
                  max={40}
                  value={maxFuelPct}
                  onChange={(e) => setMaxFuelPct(e.target.value)}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
              <span className="theme-muted font-mono">
                {t('Last updated by:', 'آخر تحديث بواسطة:')} {data.pricingConfig.updatedBy}
              </span>
              <button
                type="submit"
                onClick={() => setTimeout(() => void refreshFeeSchedule(), 600)}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold cursor-pointer"
              >
                {t('Publish Guardrails (WhatsApp 2FA)', 'اعتماد الضوابط (تحقق واتساب)')}
              </button>
            </div>
          </form>

          {/* 4-Stream Hybrid Revenue & Margin Simulator */}
          <div className="xl:col-span-7 theme-card rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-mono font-bold text-amber-500">
                  {t('LIVE 4-STREAM HYBRID MONETIZATION SIMULATOR', 'محاكي الإيرادات الهجينة والهوامش (4 روافد)')}
                </div>
                <h3 className="text-base font-extrabold mt-0.5">
                  {t('Monthly & Annualized Platform Run-Rate Model', 'نموذج العائد الشهري والسنوي المتوقع للمنصة')}
                </h3>
              </div>
              <div className="text-end font-mono text-xs">
                <span className="theme-muted block">{t('Blended Net Take-Rate', 'صافي العائد المركّب')}</span>
                <strong className="text-lg text-emerald-400">
                  {(hybridSim.blendedTakeRateBps / 100).toFixed(2)}%
                </strong>
              </div>
            </div>

            {/* Operational Volume Inputs */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="theme-muted block">{t('Paid Subscribers', 'المشتركون المدفوعون')}</span>
                <input
                  type="number"
                  min={0}
                  value={simSubscribers}
                  onChange={(e) => setSimSubscribers(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="theme-muted block">{t('Avg ARPU (USD/mo)', 'متوسط الاشتراك ($)')}</span>
                <input
                  type="number"
                  min={0}
                  value={simArpuUsd}
                  onChange={(e) => setSimArpuUsd(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="theme-muted block">{t('Avg Tier Discount (bps)', 'متوسط خصم الباقات (bps)')}</span>
                <input
                  type="number"
                  min={0}
                  max={250}
                  step={25}
                  value={simAvgTierDiscountBps}
                  onChange={(e) => setSimAvgTierDiscountBps(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="theme-muted block">{t('Marketplace GMV ($/mo)', 'حجم السوق المفتوح ($)')}</span>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={simMarketplaceGmvUsd}
                  onChange={(e) => setSimMarketplaceGmvUsd(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="theme-muted block">{t('Brokerage GMV ($/mo)', 'حجم الوساطة المدارة ($)')}</span>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={simBrokerageGmvUsd}
                  onChange={(e) => setSimBrokerageGmvUsd(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="theme-muted block">{t('QuickPay Adoption (%)', 'نسبة السداد السريع (%)')}</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={simQuickpayAdoptionPct}
                  onChange={(e) => setSimQuickpayAdoptionPct(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                />
              </label>
            </div>

            {/* 4-Stream Output Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                <div className="font-mono text-[10px] font-bold text-amber-400">
                  GL 4040 · {t('Stream 1 — SaaS & White-Label', 'الرافد 1 — الاشتراكات والهوية الخاصة')}
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(hybridSim.stream1SaasMonthlyCents)}
                  <span className="text-[11px] font-normal theme-muted"> / {t('mo', 'شهر')}</span>
                </div>
              </div>
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                <div className="font-mono text-[10px] font-bold text-emerald-400">
                  GL 4020 · {t('Stream 2 — Open Marketplace Take-Rate', 'الرافد 2 — عمولة السوق المفتوح')}
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(hybridSim.stream2MarketplaceMonthlyCents)}
                  <span className="text-[11px] font-normal theme-muted"> / {t('mo', 'شهر')}</span>
                </div>
              </div>
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3.5">
                <div className="font-mono text-[10px] font-bold text-indigo-400">
                  GL 4010 − 5010 · {t('Stream 3 — Managed Brokerage Spread', 'الرافد 3 — صافي هامش الوساطة')}
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(hybridSim.stream3BrokerageNetSpreadMonthlyCents)}
                  <span className="text-[11px] font-normal theme-muted"> / {t('mo', 'شهر')}</span>
                </div>
              </div>
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5">
                <div className="font-mono text-[10px] font-bold text-sky-400">
                  GL 4030 · {t('Stream 4 — Fintech 48h QuickPay Fees', 'الرافد 4 — رسوم السداد السريع')}
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(hybridSim.stream4QuickpayMonthlyCents)}
                  <span className="text-[11px] font-normal theme-muted"> / {t('mo', 'شهر')}</span>
                </div>
              </div>
            </div>

            {/* 4-Currency Monthly & Annual Run-Rate Summary */}
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] theme-muted">{t('Projected Monthly Net Revenue', 'صافي الإيراد الشهري المتوقع')}</div>
                  <div className="font-mono text-2xl font-extrabold text-amber-400 tabular-nums" dir="ltr">
                    {formatMoney(hybridSim.totalNetMonthlyRevenueCents)}
                  </div>
                </div>
                <div className="text-end">
                  <div className="text-[11px] theme-muted">{t('Annualized Net Run-Rate (ARR)', 'المعدل السنوي الصافي (ARR)')}</div>
                  <div className="font-mono text-xl font-extrabold text-emerald-400 tabular-nums" dir="ltr">
                    {formatMoney(hybridSim.totalNetAnnualRunRateCents)}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] font-mono">
                {CURRENCY_CODES.map((code) => (
                  <div key={code} className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5">
                    <div className="theme-muted text-[10px]">{isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}</div>
                    <div className="font-bold tabular-nums truncate" dir="ltr">
                      {formatMoney(hybridSim.totalNetMonthlyRevenueCents, code)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LIVE 4-CURRENCY FX ORACLE */}
      {tab === 'fx' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handlePublishFx} className="theme-card rounded-2xl p-5 space-y-4 h-fit">
            <h2 className="text-sm font-extrabold">
              {t('Publish Live 4-Currency FX Snapshot', 'نشر أسعار الصرف الحية للعملات الأربع')}
            </h2>
            <p className="text-xs theme-muted">
              {t(
                'Base currency is 1.00 USD (integer cents). Publishing syncs live rates across the marketplace and portals.',
                'العملة المرجعية 1.00 دولار أمريكي (سنتات صحيحة). النشر يُحدّث جميع أسعار السوق فوراً.'
              )}
            </p>
            <label className="text-xs space-y-1 block">
              <span className="theme-muted">SAR / 1 USD</span>
              <input
                type="number"
                step="0.01"
                required
                value={fxSar}
                onChange={(e) => setFxSar(e.target.value)}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
              />
            </label>
            <label className="text-xs space-y-1 block">
              <span className="theme-muted">YER (Aden) / 1 USD</span>
              <input
                type="number"
                step="1"
                required
                value={fxYerAden}
                onChange={(e) => setFxYerAden(e.target.value)}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
              />
            </label>
            <label className="text-xs space-y-1 block">
              <span className="theme-muted">YER (Sana&apos;a) / 1 USD</span>
              <input
                type="number"
                step="1"
                required
                value={fxYerSanaa}
                onChange={(e) => setFxYerSanaa(e.target.value)}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono font-bold"
              />
            </label>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
            >
              {t('Publish FX Rates (WhatsApp 2FA)', 'نشر أسعار الصرف (تحقق واتساب)')}
            </button>
          </form>

          <div className="lg:col-span-2 theme-card rounded-2xl overflow-x-auto">
            <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h3 className="text-sm font-extrabold">
                {t('Timestamped FX Rate Audit History', 'سجل تاريخ أسعار الصرف المنشورة')}
              </h3>
              <span className="text-xs font-mono theme-muted" dir="ltr">
                {new Date(data.fxUpdatedAt).toLocaleString()}
              </span>
            </div>
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Currency', 'العملة')}</th>
                  <th className="py-3 px-4 text-end">{t('Previous', 'السابق')}</th>
                  <th className="py-3 px-4 text-end">{t('Published Rate', 'السعر المنشور')}</th>
                  <th className="py-3 px-4 text-start">{t('Source & Publisher', 'المصدر والناشر')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.fxHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="py-3 px-4 font-mono font-bold">{h.currencyCode}</td>
                    <td className="py-3 px-4 text-end font-mono theme-muted tabular-nums">
                      {h.previousRatePerUsd}
                    </td>
                    <td className="py-3 px-4 text-end font-mono font-bold text-emerald-500 tabular-nums">
                      {h.newRatePerUsd}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono">{h.source}</div>
                      <div className="theme-muted text-[11px]">
                        {h.publishedBy} · {new Date(h.publishedAt).toLocaleString()}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Enterprise & White-Label Partner Inquiries */}
          <div className="theme-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                {t('Enterprise & White-Label Partner Inquiries', 'طلبات الشراكة المؤسسية والهوية الخاصة')}
              </h3>
              <span className="text-xs font-mono text-amber-500">
                {(data.partnerLeads || []).length} {t('leads', 'طلبات')}
              </span>
            </div>
            {(data.partnerLeads || []).length === 0 ? (
              <p className="text-xs theme-muted">
                {t('No partner inquiries submitted yet via /enterprise.', 'لا توجد طلبات شراكة مسجلة بعد عبر /enterprise.')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                      <th className="py-2.5 px-3 text-start">{t('Ref / Company', 'المرجع / الشركة')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Contact', 'التواصل')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Model / Volume', 'النموذج / الحجم')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Status', 'الحالة')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {(data.partnerLeads || []).map((lead) => (
                      <tr key={lead.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{lead.companyName}</div>
                          <div className="text-[11px] font-mono text-amber-500" dir="ltr">
                            {lead.referenceCode}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div>{lead.contactName}</div>
                          <div className="text-[11px] theme-muted font-mono" dir="ltr">
                            {lead.phone} · {lead.email}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-[11px]">{lead.partnerType}</div>
                          <div className="text-[11px] theme-muted">{lead.monthlyLoadsVolume}</div>
                        </td>
                        <td className="py-2.5 px-3 text-end">
                          <select
                            value={lead.status || 'NEW'}
                            disabled={busyKey === `lead-${lead.id}`}
                            onChange={(e) =>
                              void handleUpdatePartnerLeadStatus(
                                lead.id,
                                e.target.value as NonNullable<EnterprisePartnerLead['status']>
                              )
                            }
                            className="theme-input rounded-lg px-2 py-1 text-xs font-mono"
                          >
                            <option value="NEW">NEW</option>
                            <option value="CONTACTED">CONTACTED</option>
                            <option value="QUALIFIED">QUALIFIED</option>
                            <option value="ARCHIVED">ARCHIVED</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: US GAAP GENERAL LEDGER & TRIAL BALANCE */}
      {tab === 'ledger' && (
        <div className="space-y-6">
          <UnifiedAccountingWorkspace mode="SUPER_ADMIN" />
          {/* Live 4-Stream Hybrid Revenue Separation Strip */}
          {data.hybridRevenue && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="theme-card rounded-2xl p-4 border border-amber-500/30 space-y-1">
                <div className="font-mono text-[10px] font-bold text-amber-400">
                  GL 4040 · {t('SaaS & White-Label', 'الاشتراكات والهوية الخاصة')}
                </div>
                <div className="font-mono text-xl font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(data.hybridRevenue.stream1Saas4040Cents)}
                </div>
                <div className="text-[11px] theme-muted">
                  {t(
                    `${data.subscriptionStats?.activeSubscribersCount ?? 0} active paid orgs`,
                    `${data.subscriptionStats?.activeSubscribersCount ?? 0} مؤسسات مشتركة`
                  )}
                </div>
              </div>
              <div className="theme-card rounded-2xl p-4 border border-emerald-500/30 space-y-1">
                <div className="font-mono text-[10px] font-bold text-emerald-400">
                  GL 4020 · {t('Marketplace Take-Rate', 'عمولة السوق المفتوح')}
                </div>
                <div className="font-mono text-xl font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(data.hybridRevenue.stream2Marketplace4020Cents)}
                </div>
                <div className="text-[11px] theme-muted">
                  {t('Direct rentals & open load board', 'التأجير المباشر وسوق الشحن')}
                </div>
              </div>
              <div className="theme-card rounded-2xl p-4 border border-indigo-500/30 space-y-1">
                <div className="font-mono text-[10px] font-bold text-indigo-400">
                  GL 4010 − 5010 · {t('Brokerage Net Spread', 'صافي هامش الوساطة')}
                </div>
                <div className="font-mono text-xl font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(data.hybridRevenue.stream3BrokerageNetSpreadCents)}
                </div>
                <div className="text-[11px] theme-muted font-mono tabular-nums" dir="ltr">
                  4010: {formatMoney(data.hybridRevenue.stream3BrokerageGross4010Cents)} · 5010: -{formatMoney(data.hybridRevenue.stream3BrokerageCost5010Cents)}
                </div>
              </div>
              <div className="theme-card rounded-2xl p-4 border border-sky-500/30 space-y-1">
                <div className="font-mono text-[10px] font-bold text-sky-400">
                  GL 4030 & 1150 · {t('Fintech QuickPay & Fuel', 'السداد السريع وسلف الوقود')}
                </div>
                <div className="font-mono text-xl font-extrabold tabular-nums" dir="ltr">
                  {formatMoney(data.hybridRevenue.stream4FintechQuickpay4030Cents)}
                </div>
                <div className="text-[11px] theme-muted font-mono tabular-nums" dir="ltr">
                  {t('1150 Advances:', 'سلف 1150:')} {formatMoney(data.hybridRevenue.fuelAdvancesActive1150Cents)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Trial Balance Table */}
            <div className="lg:col-span-2 theme-card rounded-2xl overflow-x-auto">
              <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold">
                    {t('Chart of Accounts Trial Balance (1000–6100)', 'ميزان المراجعة لدليل الحسابات (1000–6100)')}
                  </h2>
                  <p className="text-xs font-mono theme-muted tabular-nums">
                    {t('Total Debits:', 'إجمالي المدين:')} {formatMoney(data.trialBalance.totalDebitCents, 'USD')} ·{' '}
                    {t('Total Credits:', 'إجمالي الدائن:')} {formatMoney(data.trialBalance.totalCreditCents, 'USD')}
                  </p>
                </div>
                <div
                  className={`text-xs font-mono font-extrabold inline-flex items-center gap-1.5 ${
                    data.trialBalance.isBalanced ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {data.trialBalance.isBalanced
                      ? t('BALANCED · IMBALANCE = $0.00 (0¢)', 'متوازن 100% · فرق = 0.00$')
                      : `IMBALANCE: ${data.trialBalance.imbalanceCents}¢`}
                  </span>
                </div>
              </div>
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                    <th className="py-2.5 px-4 text-start">{t('Account', 'الحساب')}</th>
                    <th className="py-2.5 px-3 text-start">{t('Category', 'التصنيف')}</th>
                    <th className="py-2.5 px-3 text-end">{t('Debits', 'المدين')}</th>
                    <th className="py-2.5 px-3 text-end">{t('Credits', 'الدائن')}</th>
                    <th className="py-2.5 px-4 text-end">{t('Net Balance', 'الرصيد الصافي')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.trialBalance.accounts.map((row) => (
                    <tr key={row.accountCode}>
                      <td className="py-2.5 px-4">
                        <span className="font-mono font-bold text-amber-500 me-2">{row.accountCode}</span>
                        <span>{isAr ? row.accountNameAr : row.accountNameEn}</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] theme-muted">{row.category}</td>
                      <td className="py-2.5 px-3 text-end font-mono tabular-nums" dir="ltr">
                        {formatMoney(row.debitCents)}
                      </td>
                      <td className="py-2.5 px-3 text-end font-mono tabular-nums" dir="ltr">
                        {formatMoney(row.creditCents)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono font-bold tabular-nums" dir="ltr">
                        {formatMoney(row.netBalanceCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Balanced Manual GAAP Adjustment Composer */}
            <form onSubmit={handlePostManualAdjustment} className="theme-card rounded-2xl p-5 space-y-4 h-fit">
              <h3 className="text-sm font-extrabold">
                {t('Manual Balanced GAAP Adjustment', 'ترحيل قيد تسوية محاسبي متوازن')}
              </h3>
              <p className="text-xs theme-muted">
                {t(
                  'Enforces integer USD cents and SUM(Debits) === SUM(Credits) with mandatory WhatsApp 2FA.',
                  'يفرض تساوي المدين والدائن بسنتات الدولار الصحيحة مع إلزام التحقق الثنائي.'
                )}
              </p>
              <label className="text-xs space-y-1 block">
                <span className="theme-muted">{t('Debit Account (DR)', 'الحساب المدين (DR)')}</span>
                <select
                  value={adjDebitCode}
                  onChange={(e) => setAdjDebitCode(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                >
                  {ADJUSTMENT_ACCOUNTS.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {isAr ? a.ar : a.en}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs space-y-1 block">
                <span className="theme-muted">{t('Credit Account (CR)', 'الحساب الدائن (CR)')}</span>
                <select
                  value={adjCreditCode}
                  onChange={(e) => setAdjCreditCode(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                >
                  {ADJUSTMENT_ACCOUNTS.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {isAr ? a.ar : a.en}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs space-y-1 block">
                <span className="theme-muted">{t('Amount (USD)', 'المبلغ بالدولار')}</span>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={adjAmountUsd}
                  onChange={(e) => setAdjAmountUsd(e.target.value)}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold"
                />
              </label>
              <label className="text-xs space-y-1 block">
                <span className="theme-muted">{t('Audit Description', 'البيان المحاسبي')}</span>
                <input
                  required
                  value={adjDesc}
                  onChange={(e) => setAdjDesc(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                {t('Post Balanced Entry (WhatsApp 2FA)', 'ترحيل القيد (تحقق واتساب)')}
              </button>
            </form>
          </div>

          {/* Searchable Immutable Journal Ledger */}
          <div className="theme-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-extrabold">
                {t('Immutable Double-Entry Journal Ledger', 'سجل القيود المحاسبية غير القابل للتعديل')} ({filteredJournals.length})
              </h3>
              <input
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder={t('Filter by JE number, ref, or memo...', 'بحث برقم القيد أو المرجع...')}
                className="theme-input rounded-xl px-3.5 py-2 text-xs sm:w-72"
              />
            </div>
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {filteredJournals.slice(0, 15).map((je) => (
                <div key={je.id} className="py-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-mono font-bold">
                      <span className="text-amber-500">{je.entryNumber}</span> · {je.referenceType} ·{' '}
                      {je.referenceId}
                    </div>
                    <div className="font-mono font-bold text-emerald-500 tabular-nums" dir="ltr">
                      DR {formatMoney(je.totalDebitCents, 'USD')} = CR {formatMoney(je.totalCreditCents, 'USD')}
                    </div>
                  </div>
                  <div className="theme-muted">
                    {isAr ? je.descriptionAr : je.descriptionEn} · {je.postedByName}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 font-mono text-[11px] pt-1">
                    {je.lines.map((ln, idx) => (
                      <div key={`${je.id}-${idx}`} className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)]/50">
                        <span>
                          {ln.accountCode} · {isAr ? ln.accountNameAr : ln.accountNameEn}
                        </span>
                        <span className="tabular-nums" dir="ltr">
                          {ln.debitCents > 0
                            ? `DR ${formatMoney(ln.debitCents, 'USD')}`
                            : `CR ${formatMoney(ln.creditCents, 'USD')}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: GATEWAYS & RBAC PERMISSION MATRIX */}
      {tab === 'gateways' && (
        <div className="space-y-6">
          <div className="theme-card rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-extrabold">
              {t('WhatsApp 2FA, Notification & Fallback Gateway Controls', 'ضوابط بوابات واتساب والإشعارات والتحقق الثنائي')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {(
                [
                  ['whatsappMetaCloudEnabled', 'Meta WhatsApp Cloud API (Primary)', 'واتساب ميتا السحابي (أساسي)'],
                  ['whatsappTwilioFallbackEnabled', 'Twilio WhatsApp Fallback Adapter', 'بوابة تويليو الاحتياطية'],
                  ['emailSmtpEnabled', 'Transactional Email / SMTP', 'البريد الإلكتروني التنبيهي'],
                  ['inAppRealtimeEnabled', 'In-App Real-Time Alerts', 'تنبيهات النظام الفورية'],
                  ['enforce2faOnSuperAdminMutations', 'Mandatory 2FA on Super Admin Writes', 'إلزام 2FA لتعديلات الإدارة العليا'],
                  ['enforce2faOnCarrierPayouts', 'Mandatory 2FA on Carrier Payouts', 'إلزام 2FA لصرف مستحقات الناقلين'],
                ] as const
              ).map(([key, en, ar]) => {
                const enabled = Boolean(data.gatewayConfig[key]);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busyKey === `gw-${key}`}
                    onClick={() => void handleToggleGateway(key, !enabled)}
                    className={`p-4 rounded-xl border text-start flex items-center justify-between gap-3 cursor-pointer ${
                      enabled
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-[var(--border-subtle)] theme-muted'
                    }`}
                  >
                    <span className="font-semibold">{t(en, ar)}</span>
                    <span className={`font-mono font-extrabold ${enabled ? 'text-emerald-500' : 'theme-muted'}`}>
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="theme-card rounded-2xl overflow-x-auto">
            <div className="p-4 border-b border-[var(--border-subtle)]">
              <h3 className="text-sm font-extrabold">
                {t('4-Tier Cross-Role RBAC & Tenant Isolation Matrix', 'مصفوفة صلاحيات RBAC وعزل المؤسسات رباعية المستويات')}
              </h3>
            </div>
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Capability', 'الصلاحية / الوحدة')}</th>
                  <th className="py-3 px-3 text-start">{t('Fleet Admin', 'إدارة الأسطول')}</th>
                  <th className="py-3 px-3 text-start">{t('Shipper Admin', 'إدارة الشاحن')}</th>
                  <th className="py-3 px-3 text-start">{t('Platform Ops', 'عمليات المنصة')}</th>
                  <th className="py-3 px-4 text-start">{t('Super Admin', 'الإدارة العليا')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.rbacMatrix.map((row) => (
                  <tr key={row.capabilityEn}>
                    <td className="py-3 px-4 font-semibold">{isAr ? row.capabilityAr : row.capabilityEn}</td>
                    <td className="py-3 px-3 font-mono text-[11px]">{row.truckAdmin}</td>
                    <td className="py-3 px-3 font-mono text-[11px]">{row.shipperAdmin}</td>
                    <td className="py-3 px-3 font-mono text-[11px]">{row.platformAdmin}</td>
                    <td className="py-3 px-4 font-mono text-[11px] text-amber-500 font-bold">
                      {row.superAdmin}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Enterprise & White-Label Partner Inquiries */}
          <div className="theme-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                {t('Enterprise & White-Label Partner Inquiries', 'طلبات الشراكة المؤسسية والهوية الخاصة')}
              </h3>
              <span className="text-xs font-mono text-amber-500">
                {(data.partnerLeads || []).length} {t('leads', 'طلبات')}
              </span>
            </div>
            {(data.partnerLeads || []).length === 0 ? (
              <p className="text-xs theme-muted">
                {t('No partner inquiries submitted yet via /enterprise.', 'لا توجد طلبات شراكة مسجلة بعد عبر /enterprise.')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                      <th className="py-2.5 px-3 text-start">{t('Ref / Company', 'المرجع / الشركة')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Contact', 'التواصل')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Model / Volume', 'النموذج / الحجم')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Status', 'الحالة')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {(data.partnerLeads || []).map((lead) => (
                      <tr key={lead.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{lead.companyName}</div>
                          <div className="text-[11px] font-mono text-amber-500" dir="ltr">
                            {lead.referenceCode}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div>{lead.contactName}</div>
                          <div className="text-[11px] theme-muted font-mono" dir="ltr">
                            {lead.phone} · {lead.email}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-[11px]">{lead.partnerType}</div>
                          <div className="text-[11px] theme-muted">{lead.monthlyLoadsVolume}</div>
                        </td>
                        <td className="py-2.5 px-3 text-end">
                          <select
                            value={lead.status || 'NEW'}
                            disabled={busyKey === `lead-${lead.id}`}
                            onChange={(e) =>
                              void handleUpdatePartnerLeadStatus(
                                lead.id,
                                e.target.value as NonNullable<EnterprisePartnerLead['status']>
                              )
                            }
                            className="theme-input rounded-lg px-2 py-1 text-xs font-mono"
                          >
                            <option value="NEW">NEW</option>
                            <option value="CONTACTED">CONTACTED</option>
                            <option value="QUALIFIED">QUALIFIED</option>
                            <option value="ARCHIVED">ARCHIVED</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: IMMUTABLE AUDIT & SECURITY LOG */}
      {tab === 'audit' && (
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {['ALL', 'SUPER_ADMIN', 'PLATFORM_ADMIN', 'FLEET_ADMIN', 'SHIPPER_ADMIN', 'SECURITY_DENY'].map(
                (scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setAuditScopeFilter(scope)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-mono font-bold cursor-pointer border ${
                      auditScopeFilter === scope
                        ? 'border-amber-500 text-amber-500'
                        : 'border-[var(--border-subtle)] theme-muted'
                    }`}
                  >
                    {scope}
                  </button>
                )
              )}
            </div>
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder={t('Search actor, action, or target...', 'بحث في السجل...')}
              className="theme-input rounded-xl px-3.5 py-2 text-xs sm:w-64"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-2.5 px-3 text-start">{t('Timestamp & IP', 'الوقت والعنوان')}</th>
                  <th className="py-2.5 px-3 text-start">{t('Actor & Role', 'المنفّذ والدور')}</th>
                  <th className="py-2.5 px-3 text-start">{t('Scope & Action', 'النطاق والإجراء')}</th>
                  <th className="py-2.5 px-3 text-start">{t('Summary', 'التفاصيل')}</th>
                  <th className="py-2.5 px-3 text-end">2FA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredAuditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-3 font-mono text-[11px] theme-muted tabular-nums" dir="ltr">
                      <div>{new Date(log.timestamp).toLocaleString()}</div>
                      <div>{log.clientIp}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold">{log.actorName}</div>
                      <div className="font-mono text-[11px] theme-muted">{log.actorRole}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px]">
                      <div className={log.scope === 'SECURITY_DENY' ? 'text-rose-500 font-bold' : 'text-amber-500 font-bold'}>
                        {log.action}
                      </div>
                      <div className="theme-muted">
                        {log.scope} · {log.targetId}
                      </div>
                    </td>
                    <td className="py-3 px-3">{locale === 'ar' ? log.summaryAr : log.summaryEn}</td>
                    <td className="py-3 px-3 text-end font-mono text-[11px]">
                      {log.twoFactorVerified ? (
                        <span className="text-emerald-500 font-bold">2FA OK</span>
                      ) : (
                        <span className="theme-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Enterprise & White-Label Partner Inquiries */}
          <div className="theme-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                {t('Enterprise & White-Label Partner Inquiries', 'طلبات الشراكة المؤسسية والهوية الخاصة')}
              </h3>
              <span className="text-xs font-mono text-amber-500">
                {(data.partnerLeads || []).length} {t('leads', 'طلبات')}
              </span>
            </div>
            {(data.partnerLeads || []).length === 0 ? (
              <p className="text-xs theme-muted">
                {t('No partner inquiries submitted yet via /enterprise.', 'لا توجد طلبات شراكة مسجلة بعد عبر /enterprise.')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                      <th className="py-2.5 px-3 text-start">{t('Ref / Company', 'المرجع / الشركة')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Contact', 'التواصل')}</th>
                      <th className="py-2.5 px-3 text-start">{t('Model / Volume', 'النموذج / الحجم')}</th>
                      <th className="py-2.5 px-3 text-end">{t('Status', 'الحالة')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {(data.partnerLeads || []).map((lead) => (
                      <tr key={lead.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{lead.companyName}</div>
                          <div className="text-[11px] font-mono text-amber-500" dir="ltr">
                            {lead.referenceCode}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div>{lead.contactName}</div>
                          <div className="text-[11px] theme-muted font-mono" dir="ltr">
                            {lead.phone} · {lead.email}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-[11px]">{lead.partnerType}</div>
                          <div className="text-[11px] theme-muted">{lead.monthlyLoadsVolume}</div>
                        </td>
                        <td className="py-2.5 px-3 text-end">
                          <select
                            value={lead.status || 'NEW'}
                            disabled={busyKey === `lead-${lead.id}`}
                            onChange={(e) =>
                              void handleUpdatePartnerLeadStatus(
                                lead.id,
                                e.target.value as NonNullable<EnterprisePartnerLead['status']>
                              )
                            }
                            className="theme-input rounded-lg px-2 py-1 text-xs font-mono"
                          >
                            <option value="NEW">NEW</option>
                            <option value="CONTACTED">CONTACTED</option>
                            <option value="QUALIFIED">QUALIFIED</option>
                            <option value="ARCHIVED">ARCHIVED</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'observability' && (
        <ObservabilityRadarDeck
          tenants={data.tenants}
          trialBalance={data.trialBalance}
          kpis={data.kpis}
        />
      )}

      {tab === 'plans' && (
        <SubscriptionTiersAdminPanel
          onRequire2FA={(act) =>
            setPending2fa({
              titleEn: act.titleEn,
              titleAr: act.titleAr,
              subtitleEn: act.subtitleEn,
              subtitleAr: act.subtitleAr,
              endpoint: act.endpoint,
              payload: act.payload,
              onSuccess: () => act.onSuccess?.(),
            })
          }
        />
      )}

      {tab === 'cms' && <HomeMediaCmsPanel />}

      {tab === 'governance' && (
        <UsersAndItemsGovernancePanel
          mode="PLATFORM"
          initialTab="USERS"
          onRefreshParent={() => void loadOverview()}
        />
      )}

      {tab === 'ai_agents' && (
        <AiWorkflowsStudioPanel portalRole="SUPER_ADMIN" defaultAgent="ATLAS" />
      )}

      {tab === 'wms' && (
        <WmsLoadBuilderPanel defaultView="LOAD_3D" />
      )}

      {tab === 'email' && (
        <EmailTemplatesConfigPanel defaultTenantSlug="platform" allowTenantSelector={true} />
      )}

      {/* Mandatory WhatsApp 2FA Modal for High-Risk Super Admin Mutations */}
      <WhatsApp2FAModal
        open={Boolean(pending2fa)}
        onClose={() => setPending2fa(null)}
        purpose="SENSITIVE_ACTION"
        titleEn={pending2fa?.titleEn || 'Confirm Sensitive Admin Action'}
        titleAr={pending2fa?.titleAr || 'تأكيد إجراء إداري حساس'}
        subtitleEn={pending2fa?.subtitleEn || 'Verify your Super Admin WhatsApp OTP to authorize this change.'}
        subtitleAr={pending2fa?.subtitleAr || 'أدخل رمز التحقق عبر واتساب لاعتماد هذا التعديل.'}
        onVerified={({ actionToken }) => {
          const act = pending2fa;
          setPending2fa(null);
          if (act && actionToken) {
            void executeVerifiedMutation(act, actionToken);
          }
        }}
      />
      </div>
    </PortalSidebarShell>
  );
}
