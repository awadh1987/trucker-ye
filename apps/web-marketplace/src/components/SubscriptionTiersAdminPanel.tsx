'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Clock,
  Crown,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import type {
  PromoDiscountCode,
  SessionSecuritySettings,
  SubscriptionTierCategory,
  SubscriptionTierRecord,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import {
  useFeedbackAndSafety,
  useSafeAction,
  useUnsavedChangesGuard,
} from '../context/FeedbackAndSafetyContext';
import { TwelveCycleLoader } from './TwelveCycleLoader';

interface SubscriptionTiersAdminPanelProps {
  onRequire2FA: (action: {
    titleEn: string;
    titleAr: string;
    subtitleEn: string;
    subtitleAr: string;
    endpoint: string;
    payload: Record<string, unknown>;
    onSuccess?: () => void;
  }) => void;
}

export function SubscriptionTiersAdminPanel({
  onRequire2FA,
}: SubscriptionTiersAdminPanelProps) {
  const { t, formatMoney, authFetch } = useTrucker();
  const { notifyAction, refreshWatchdogConfig } = useFeedbackAndSafety();

  const [tiers, setTiers] = useState<SubscriptionTierRecord[]>([]);
  const [promos, setPromos] = useState<PromoDiscountCode[]>([]);
  const [security, setSecurity] = useState<SessionSecuritySettings | null>(null);
  const [loading, setLoading] = useState(true);

  // Selected tier editor state
  const [editingId, setEditingId] = useState<string>('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState<SubscriptionTierCategory>('CARRIER_FLEET');
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [taglineEn, setTaglineEn] = useState('');
  const [taglineAr, setTaglineAr] = useState('');
  const [monthlyUsd, setMonthlyUsd] = useState('99');
  const [annualDiscountPct, setAnnualDiscountPct] = useState('20');
  const [trialDays, setTrialDays] = useState('14');
  const [gracePeriodDays, setGracePeriodDays] = useState('7');
  const [isPopular, setIsPopular] = useState(false);
  const [maxTrucks, setMaxTrucks] = useState('20');
  const [maxShipments, setMaxShipments] = useState('200');
  const [customSubdomain, setCustomSubdomain] = useState(true);
  const [marketplaceDiscountBps, setMarketplaceDiscountBps] = useState('100');
  const [quickpayDiscountBps, setQuickpayDiscountBps] = useState('75');
  const [aiVoiceMinutes, setAiVoiceMinutes] = useState('600');
  const [featuresEnText, setFeaturesEnText] = useState('');
  const [featuresArText, setFeaturesArText] = useState('');
  const [isDirty, setIsDirty] = useState(false);

  // New promo form
  const [promoCode, setPromoCode] = useState('');
  const [promoPct, setPromoPct] = useState('15');
  const [promoDescEn, setPromoDescEn] = useState('');
  const [promoDescAr, setPromoDescAr] = useState('');

  // Session watchdog config form
  const [timeoutMin, setTimeoutMin] = useState('30');
  const [warnMin, setWarnMin] = useState('2');
  const [maxFailedLogin, setMaxFailedLogin] = useState('3');

  useUnsavedChangesGuard('super-admin-plans-editor', isDirty);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [plansRes, secRes] = await Promise.all([
        authFetch('/v2/platform/plans?includeArchived=1'),
        authFetch('/v2/platform/security/session-config'),
      ]);
      if (plansRes.ok) {
        const pj = await plansRes.json();
        const loadedTiers: SubscriptionTierRecord[] = Array.isArray(pj.tiers) ? pj.tiers : [];
        setTiers(loadedTiers);
        setPromos(Array.isArray(pj.promos) ? pj.promos : []);
        if (loadedTiers.length > 0 && !editingId) {
          populateEditor(loadedTiers[0]);
        }
      }
      if (secRes.ok) {
        const sj = await secRes.json();
        if (sj.settings) {
          const cfg = sj.settings as SessionSecuritySettings;
          setSecurity(cfg);
          setTimeoutMin(String(cfg.inactivityTimeoutMinutes));
          setWarnMin(String(cfg.warningBeforeMinutes));
          setMaxFailedLogin(String(cfg.maxFailedLoginAttemptsAlert || 3));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, editingId]);

  const populateEditor = (tier: SubscriptionTierRecord) => {
    setEditingId(tier.id);
    setCode(tier.code);
    setCategory(tier.category);
    setNameEn(tier.nameEn);
    setNameAr(tier.nameAr);
    setTaglineEn(tier.taglineEn);
    setTaglineAr(tier.taglineAr);
    setMonthlyUsd(String((tier.monthlyPriceCents / 100).toFixed(2)));
    setAnnualDiscountPct(String(tier.annualDiscountPct));
    setTrialDays(String(tier.trialDays));
    setGracePeriodDays(String(tier.gracePeriodDays));
    setIsPopular(tier.isPopular);
    setMaxTrucks(String(tier.quotas.maxTrucks));
    setMaxShipments(String(tier.quotas.maxShipmentsPerMonth));
    setCustomSubdomain(tier.quotas.customSubdomain);
    setMarketplaceDiscountBps(String(tier.feePerks?.marketplaceFeeDiscountBps ?? 0));
    setQuickpayDiscountBps(String(tier.feePerks?.quickpayFeeDiscountBps ?? 0));
    setAiVoiceMinutes(String(tier.feePerks?.aiVoiceMinutesPerMonth ?? 60));
    setFeaturesEnText(tier.featuresEn.join('\n'));
    setFeaturesArText(tier.featuresAr.join('\n'));
    setIsDirty(false);
  };

  const resetForNewTier = () => {
    setEditingId('');
    setCode('CUSTOM_ENTERPRISE');
    setCategory('SHIPPER_ENTERPRISE');
    setNameEn('');
    setNameAr('');
    setTaglineEn('');
    setTaglineAr('');
    setMonthlyUsd('199');
    setAnnualDiscountPct('20');
    setTrialDays('14');
    setGracePeriodDays('7');
    setIsPopular(false);
    setMaxTrucks('50');
    setMaxShipments('500');
    setCustomSubdomain(true);
    setMarketplaceDiscountBps('150');
    setQuickpayDiscountBps('75');
    setAiVoiceMinutes('500');
    setFeaturesEnText('Multi-Currency Escrow & US GAAP Billing\n24/7 Yemen & GCC Border Support');
    setFeaturesArText('ضمان مالي متعدد العملات وفوترة US GAAP\nدعم منافذ اليمن والخليج على مدار الساعة');
    setIsDirty(true);
  };

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveTier = useSafeAction(async () => {
    const monthlyPriceCents = Math.max(0, Math.round(Number(monthlyUsd) * 100));
    onRequire2FA({
      titleEn: editingId ? 'Confirm Subscription Tier Update' : 'Confirm New Subscription Tier',
      titleAr: editingId ? 'تأكيد تعديل باقة الاشتراك' : 'تأكيد إنشاء باقة اشتراك جديدة',
      subtitleEn: 'WhatsApp 2FA is mandatory before publishing pricing changes live.',
      subtitleAr: 'تحقق واتساب 2FA إجباري قبل نشر تغييرات الأسعار مباشرة.',
      endpoint: '/v2/platform/plans',
      payload: {
        action: 'UPSERT',
        tier: {
          id: editingId || undefined,
          code,
          category,
          nameEn,
          nameAr,
          taglineEn,
          taglineAr,
          monthlyPriceCents,
          annualDiscountPct: Number(annualDiscountPct),
          trialDays: Number(trialDays),
          gracePeriodDays: Number(gracePeriodDays),
          isPopular,
          featuresEn: featuresEnText.split('\n').map((s) => s.trim()).filter(Boolean),
          featuresAr: featuresArText.split('\n').map((s) => s.trim()).filter(Boolean),
          quotas: {
            maxTrucks: Number(maxTrucks),
            maxShipmentsPerMonth: Number(maxShipments),
            maxTeamSeats: 25,
            maxWarehouses: 5,
            customSubdomain,
            whiteLabelBranding: customSubdomain,
            aiVoiceConcierge: true,
            apiWebhookAccess: true,
            priorityQuickPay: true,
            dedicatedCustomsDesk: category === 'WHITE_LABEL' || category === 'SHIPPER_ENTERPRISE',
          },
          feePerks: {
            marketplaceFeeDiscountBps: Number(marketplaceDiscountBps),
            quickpayFeeDiscountBps: Number(quickpayDiscountBps),
            aiVoiceMinutesPerMonth: Number(aiVoiceMinutes),
          },
        },
      },
      onSuccess: () => {
        setIsDirty(false);
        notifyAction({
          kind: 'SAVED',
          titleEn: 'Subscription Tier Published Live',
          titleAr: 'تم نشر باقة الاشتراك مباشرة',
          detailEn: 'Synced across Home Page, /enterprise, /register, and Tenant Billing.',
          detailAr: 'تمت المزامنة مع الصفحة الرئيسية و/enterprise و/register وفوترة المؤسسات.',
        });
        void loadData();
      },
    });
  });

  const handleCreatePromo = useSafeAction(async () => {
    if (!promoCode.trim()) return;
    onRequire2FA({
      titleEn: `Create Promo Code ${promoCode.toUpperCase()}`,
      titleAr: `إنشاء كود الخصم ${promoCode.toUpperCase()}`,
      subtitleEn: 'WhatsApp 2FA required to activate platform discount codes.',
      subtitleAr: 'مطلوب تحقق واتساب 2FA لتفعيل أكواد الخصم على المنصة.',
      endpoint: '/v2/platform/promos',
      payload: {
        action: 'CREATE',
        code: promoCode.trim().toUpperCase(),
        discountPct: Number(promoPct),
        descriptionEn: promoDescEn,
        descriptionAr: promoDescAr,
      },
      onSuccess: () => {
        setPromoCode('');
        setPromoDescEn('');
        setPromoDescAr('');
        notifyAction({
          kind: 'SAVED',
          titleEn: 'Promo Code Created',
          titleAr: 'تم إنشاء كود الخصم',
          refCode: promoCode.toUpperCase(),
        });
        void loadData();
      },
    });
  });

  const handleSaveWatchdog = useSafeAction(async () => {
    onRequire2FA({
      titleEn: 'Update Session Watchdog Policy',
      titleAr: 'تحديث سياسة مهلة خمول الجلسة',
      subtitleEn: `Set auto-logout to ${timeoutMin} minutes (warning at ${warnMin} min remaining).`,
      subtitleAr: `ضبط الخروج التلقائي بعد ${timeoutMin} دقيقة (تنبيه قبل ${warnMin} دقائق).`,
      endpoint: '/v2/platform/security/session-config',
      payload: {
        inactivityTimeoutMinutes: Number(timeoutMin),
        warningBeforeMinutes: Number(warnMin),
        maxFailedLoginAttemptsAlert: Number(maxFailedLogin),
        notifySuperAdminOnUnauthorizedRoute: true,
      },
      onSuccess: () => {
        void refreshWatchdogConfig();
        notifyAction({
          kind: 'UPDATED',
          titleEn: 'Session Security Watchdog Updated',
          titleAr: 'تم تحديث سياسة أمان الجلسة',
          detailEn: `Active timeout: ${timeoutMin}m · Warning: ${warnMin}m before logout.`,
          detailAr: `مهلة الخمول: ${timeoutMin} دقيقة · التنبيه قبل ${warnMin} دقائق.`,
        });
        void loadData();
      },
    });
  });

  if (loading) {
    return (
      <div className="theme-card rounded-2xl p-8 flex justify-center">
        <TwelveCycleLoader
          variant="inline"
          label={t('Loading Subscription Plans & Security Settings...', 'جاري تحميل الباقات وإعدادات الأمان...')}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold flex items-center gap-2">
            <Crown className="w-5 h-5 text-amber-500" />
            <span>{t('Subscription Tiers, Promo Codes & Session Watchdog', 'إدارة الباقات وأكواد الخصم وحماية الجلسات')}</span>
          </h2>
          <p className="text-xs theme-muted mt-0.5">
            {t(
              'All changes require Super Admin WhatsApp 2FA and sync live to Home, /enterprise, /register, and Tenant Billing.',
              'جميع التعديلات تتطلب تحقق واتساب 2FA وتُحدّث تلقائياً في الرئيسية و/enterprise و/register وفوترة المؤسسات.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={resetForNewTier}
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{t('New Subscription Tier', 'إضافة باقة جديدة')}</span>
        </button>
      </div>

      {/* Tiers Selector + Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left List */}
        <div className="lg:col-span-5 space-y-2.5">
          {tiers.map((tier) => {
            const active = editingId === tier.id;
            return (
              <div
                key={tier.id}
                onClick={() => populateEditor(tier)}
                className={`rounded-2xl border p-4 cursor-pointer transition-all ${
                  active
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'theme-card border-[var(--border-subtle)] hover:border-amber-500/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-mono font-bold text-amber-500">
                      {tier.code} · {tier.category}
                    </div>
                    <div className="text-sm font-extrabold">{t(tier.nameEn, tier.nameAr)}</div>
                    <div className="text-xs font-mono theme-muted mt-0.5" dir="ltr">
                      {formatMoney(tier.monthlyPriceCents)}/mo · -{tier.annualDiscountPct}% annual
                    </div>
                    <div className="text-[11px] font-mono text-emerald-400 mt-0.5" dir="ltr">
                      Mkt -{((tier.feePerks?.marketplaceFeeDiscountBps ?? 0) / 100).toFixed(2)}% · QP -{((tier.feePerks?.quickpayFeeDiscountBps ?? 0) / 100).toFixed(2)}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                        tier.status === 'ACTIVE'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-slate-500/20 text-slate-400'
                      }`}
                    >
                      {tier.status}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequire2FA({
                          titleEn: tier.status === 'ACTIVE' ? `Archive ${tier.code}` : `Restore ${tier.code}`,
                          titleAr: tier.status === 'ACTIVE' ? `أرشفة ${tier.code}` : `استعادة ${tier.code}`,
                          subtitleEn: 'WhatsApp 2FA required to change plan visibility.',
                          subtitleAr: 'تحقق واتساب 2FA مطلوب لتغيير حالة الباقة.',
                          endpoint: '/v2/platform/plans',
                          payload: {
                            action: tier.status === 'ACTIVE' ? 'ARCHIVE' : 'RESTORE',
                            tierId: tier.id,
                          },
                          onSuccess: () => {
                            notifyAction({
                              kind: tier.status === 'ACTIVE' ? 'ARCHIVED' : 'RESTORED',
                              titleEn: tier.status === 'ACTIVE' ? 'Tier Archived' : 'Tier Restored',
                              titleAr: tier.status === 'ACTIVE' ? 'تمت أرشفة الباقة' : 'تمت استعادة الباقة',
                              refCode: tier.code,
                            });
                            void loadData();
                          },
                        });
                      }}
                      className="p-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500/50"
                      title={tier.status === 'ACTIVE' ? t('Archive', 'أرشفة') : t('Restore', 'استعادة')}
                    >
                      {tier.status === 'ACTIVE' ? (
                        <Archive className="w-3.5 h-3.5" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Right Editor */}
        <div className="lg:col-span-7 theme-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <h3 className="text-sm font-extrabold">
              {editingId
                ? t(`Editing Tier: ${code}`, `تعديل الباقة: ${code}`)
                : t('Create New Subscription Tier', 'إنشاء باقة اشتراك جديدة')}
            </h3>
            {isDirty && (
              <span className="text-[11px] font-bold text-amber-400">
                {t('Unsaved changes', 'تعديلات غير محفوظة')}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold block">{t('Tier Code', 'رمز الباقة')}</span>
              <input
                value={code}
                onChange={(e) => { setCode(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Category', 'الفئة')}</span>
              <select
                value={category}
                onChange={(e) => { setCategory(e.target.value as SubscriptionTierCategory); setIsDirty(true); }}
                className="theme-input w-full rounded-xl px-3 py-2"
              >
                <option value="CARRIER_FLEET">CARRIER_FLEET</option>
                <option value="SHIPPER_ENTERPRISE">SHIPPER_ENTERPRISE</option>
                <option value="NGO_HUMANITARIAN">NGO_HUMANITARIAN</option>
                <option value="BROKER_3PL">BROKER_3PL</option>
                <option value="WHITE_LABEL">WHITE_LABEL</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Name (English)', 'الاسم بالإنجليزية')}</span>
              <input
                value={nameEn}
                onChange={(e) => { setNameEn(e.target.value); setIsDirty(true); }}
                className="theme-input w-full rounded-xl px-3 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Name (Arabic)', 'الاسم بالعربية')}</span>
              <input
                value={nameAr}
                onChange={(e) => { setNameAr(e.target.value); setIsDirty(true); }}
                dir="rtl"
                className="theme-input w-full rounded-xl px-3 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Monthly Price (USD)', 'السعر الشهري (دولار)')}</span>
              <input
                type="number"
                min="0"
                step="1"
                value={monthlyUsd}
                onChange={(e) => { setMonthlyUsd(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Annual Discount (%)', 'خصم الدفع السنوي (%)')}</span>
              <input
                type="number"
                min="0"
                max="50"
                value={annualDiscountPct}
                onChange={(e) => { setAnnualDiscountPct(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Max Trucks (-1 = Unlimited)', 'حد الشاحنات (-1 غير محدود)')}</span>
              <input
                type="number"
                value={maxTrucks}
                onChange={(e) => { setMaxTrucks(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Max Shipments/mo (-1 = Unlimited)', 'حد الشحنات الشهري')}</span>
              <input
                type="number"
                value={maxShipments}
                onChange={(e) => { setMaxShipments(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Trial Days', 'أيام التجربة')}</span>
              <input
                type="number"
                min="0"
                max="90"
                value={trialDays}
                onChange={(e) => { setTrialDays(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Grace Period Days', 'أيام السماح')}</span>
              <input
                type="number"
                min="0"
                max="60"
                value={gracePeriodDays}
                onChange={(e) => { setGracePeriodDays(e.target.value); setIsDirty(true); }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
          </div>

          {/* Per-Operation Hybrid Fee Perks */}
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 space-y-2.5 text-xs">
            <div className="text-[11px] font-mono font-bold text-amber-400">
              {t(
                'Hybrid Per-Operation Fee Discounts (100 bps = 1.00% off base rate)',
                'خصومات العمولات التشغيلية للباقة (100 نقطة أساس = 1.00% خصم)'
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="font-semibold block">
                  {t('Marketplace Discount (bps)', 'خصم السوق (bps)')}
                </span>
                <input
                  type="number"
                  min="0"
                  max="2000"
                  step="25"
                  value={marketplaceDiscountBps}
                  onChange={(e) => { setMarketplaceDiscountBps(e.target.value); setIsDirty(true); }}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">
                  {t('QuickPay Discount (bps)', 'خصم السداد السريع (bps)')}
                </span>
                <input
                  type="number"
                  min="0"
                  max="500"
                  step="25"
                  value={quickpayDiscountBps}
                  onChange={(e) => { setQuickpayDiscountBps(e.target.value); setIsDirty(true); }}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold block">
                  {t('AI Voice Min/Mo (-1=Unlim)', 'دقائق المساعد الصوتي')}
                </span>
                <input
                  type="number"
                  min="-1"
                  max="100000"
                  value={aiVoiceMinutes}
                  onChange={(e) => { setAiVoiceMinutes(e.target.value); setIsDirty(true); }}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isPopular}
                onChange={(e) => { setIsPopular(e.target.checked); setIsDirty(true); }}
              />
              <span>{t('Highlight as Most Popular', 'إبراز كأكثر باقة طلباً')}</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={customSubdomain}
                onChange={(e) => { setCustomSubdomain(e.target.checked); setIsDirty(true); }}
              />
              <span>{t('Include {slug}.trucker-ye.online Subdomain', 'تضمين نطاق فرعي خاص')}</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold block">{t('Features (EN, 1 per line)', 'المزايا (إنجليزي، سطر لكل ميزة)')}</span>
              <textarea
                rows={3}
                value={featuresEnText}
                onChange={(e) => { setFeaturesEnText(e.target.value); setIsDirty(true); }}
                className="theme-input w-full rounded-xl px-3 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Features (AR, 1 per line)', 'المزايا (عربي، سطر لكل ميزة)')}</span>
              <textarea
                rows={3}
                dir="rtl"
                value={featuresArText}
                onChange={(e) => { setFeaturesArText(e.target.value); setIsDirty(true); }}
                className="theme-input w-full rounded-xl px-3 py-2"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={handleSaveTier.busy}
            onClick={() => void handleSaveTier.run()}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{t('Save & Publish Tier (WhatsApp 2FA)', 'حفظ ونشر الباقة (واتساب 2FA)')}</span>
          </button>
        </div>
      </div>

      {/* Bottom Row: Promo Codes + 30-Min Session Watchdog Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Promo Codes */}
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-extrabold">{t('Promotional Discount Codes', 'أكواد الخصم الترويجية')}</h3>
          </div>
          <div className="space-y-2 text-xs">
            {promos.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 flex items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono font-extrabold text-amber-400">{p.code}</span>
                  <span className="mx-2 text-emerald-400 font-bold">-{p.discountPct}%</span>
                  <span className="theme-muted">
                    ({p.redemptionsCount}/{p.maxRedemptions})
                  </span>
                </div>
                <span className={`text-[10px] font-bold ${p.active ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {p.active ? t('ACTIVE', 'نشط') : t('PAUSED', 'متوقف')}
                </span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <input
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              placeholder="RAMADAN25"
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 font-mono"
            />
            <input
              type="number"
              min="1"
              max="80"
              value={promoPct}
              onChange={(e) => setPromoPct(e.target.value)}
              placeholder="% Off"
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 font-mono"
            />
            <input
              value={promoDescEn}
              onChange={(e) => setPromoDescEn(e.target.value)}
              placeholder={t('Description (EN)', 'الوصف بالإنجليزية')}
              className="theme-input rounded-xl px-3 py-2"
            />
            <input
              value={promoDescAr}
              onChange={(e) => setPromoDescAr(e.target.value)}
              placeholder={t('Description (AR)', 'الوصف بالعربية')}
              dir="rtl"
              className="theme-input rounded-xl px-3 py-2"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleCreatePromo.run()}
            className="px-4 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-bold text-xs cursor-pointer"
          >
            {t('Add Promo Code (WhatsApp 2FA)', 'إضافة كود خصم (واتساب 2FA)')}
          </button>
        </div>

        {/* Session Inactivity Watchdog Config */}
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-extrabold">
              {t('Session Inactivity Watchdog & Security Alerts', 'سياسة خمول الجلسة وتنبيهات الأمان')}
            </h3>
          </div>
          <p className="text-xs theme-muted leading-relaxed">
            {t(
              'Controls automatic cross-tab inactivity logout across all portals and failed-login alert thresholds.',
              'يتحكم في مهلة تسجيل الخروج التلقائي عند الخمول عبر جميع التبويبات وعتبة تنبيهات محاولات الدخول الفاشلة.'
            )}
          </p>
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="font-semibold block">{t('Timeout (min)', 'المهلة (دقيقة)')}</span>
              <input
                type="number"
                min="5"
                max="120"
                value={timeoutMin}
                onChange={(e) => setTimeoutMin(e.target.value)}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Warn Before (min)', 'التنبيه قبل (د)')}</span>
              <input
                type="number"
                min="1"
                max="10"
                value={warnMin}
                onChange={(e) => setWarnMin(e.target.value)}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">{t('Fail Alert (x)', 'تنبيه الفشل')}</span>
              <input
                type="number"
                min="2"
                max="15"
                value={maxFailedLogin}
                onChange={(e) => setMaxFailedLogin(e.target.value)}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </label>
          </div>
          {security && (
            <div className="text-[11px] font-mono theme-muted flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>
                {t('Last updated by', 'آخر تحديث بواسطة')} {security.updatedBy}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleSaveWatchdog.run()}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
          >
            {t('Save Watchdog Policy (WhatsApp 2FA)', 'حفظ سياسة الأمان (واتساب 2FA)')}
          </button>
        </div>
      </div>
    </div>
  );
}
