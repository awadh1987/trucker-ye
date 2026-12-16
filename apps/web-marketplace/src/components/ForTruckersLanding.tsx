'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Fuel,
  ShieldCheck,
  Smartphone,
  Truck,
  Wallet,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  EQUIPMENT_CATEGORIES,
  MASTER_EQUIPMENT_CATALOG,
  calculateEscrowSplit,
  type ShipmentSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { MediaFrame } from './MediaFrame';
import { SubscriptionPricingShowcase } from './SubscriptionPricingShowcase';
import { SelfGuidedJourneyBar } from './SelfGuidedJourneyBar';

const SIMULATOR_TIERS = [
  { code: 'STARTER_FREE', en: 'Starter ($0)', ar: 'البداية ($0)', mktBps: 350, qpBps: 250 },
  { code: 'FLEET_PRO_3PL', en: 'Fleet Pro ($149)', ar: 'الأساطيل ($149)', mktBps: 250, qpBps: 175 },
  { code: 'WHITE_LABEL_SOVEREIGN', en: 'Sovereign ($499)', ar: 'السيادية ($499)', mktBps: 150, qpBps: 150 },
] as const;

export function ForTruckersLanding() {
  const { t, formatMoney, apiBase, feeSchedule } = useTrucker();
  const [grossUsd, setGrossUsd] = useState(2400);
  const [fuelPercent, setFuelPercent] = useState(30);
  const [quickpay, setQuickpay] = useState(true);
  const [simTierCode, setSimTierCode] = useState<string>('FLEET_PRO_3PL');
  const [openLoads, setOpenLoads] = useState<ShipmentSummary[]>([]);

  const selectedSimTier = useMemo(
    () =>
      SIMULATOR_TIERS.find((x) => x.code === simTierCode) || {
        code: feeSchedule.tierCode,
        en: feeSchedule.tierNameEn,
        ar: feeSchedule.tierNameAr,
        mktBps: feeSchedule.effectiveMarketplaceBps,
        qpBps: feeSchedule.effectiveQuickpayBps,
      },
    [simTierCode, feeSchedule]
  );

  useEffect(() => {
    let active = true;
    fetch(`${apiBase}/v2/marketplace/overview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.shipments) {
          setOpenLoads(data.shipments.slice(0, 3));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiBase]);

  const split = useMemo(() => {
    const grossCents = Math.max(20000, Math.round(grossUsd * 100));
    const fuelAdvanceCents = Math.floor((grossCents * Math.min(40, fuelPercent)) / 100);
    return calculateEscrowSplit({
      grossAmountCents: grossCents,
      platformCommissionBps: selectedSimTier.mktBps,
      fuelAdvanceCents,
      quickpayElected: quickpay,
      quickpayFeeBps: selectedSimTier.qpBps,
    });
  }, [grossUsd, fuelPercent, quickpay, selectedSimTier]);

  const starterSavingsCents = useMemo(() => {
    const grossCents = Math.max(20000, Math.round(grossUsd * 100));
    const mktSaved = Math.round((grossCents * Math.max(0, 350 - selectedSimTier.mktBps)) / 10_000);
    const qpSaved = quickpay
      ? Math.round((grossCents * Math.max(0, 250 - selectedSimTier.qpBps)) / 10_000)
      : 0;
    return mktSaved + qpSaved;
  }, [grossUsd, quickpay, selectedSimTier]);

  const capabilities = [
    {
      icon: Zap,
      titleEn: '1-Tap Fleet Availability Broadcast',
      titleAr: 'بث جاهزية الشاحنة بنقرة واحدة',
      descEn:
        'Toggle units between Available Now, Available Soon, and En Route Loaded with multi-model rate cards and optional 24h standby billing so shippers across all 22 Yemeni governorates, seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali), and borders (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha) tender your trucks directly.',
      descAr:
        'بدّل حالة شاحناتك بين متاح الآن ومتاح قريباً وفي الطريق مع بطاقات أسعار متعددة النماذج ورسوم انتظار 24 ساعة اختيارية ليتمكن الشاحنون عبر المحافظات الـ22 والموانئ (عدن، الحديدة، المكلا، المخا، جدة، الدمام، صلالة، جبل علي) والمنافذ البرية (الوديعة، شحن، صرفيت، الطوال، البطحاء) من طلبها مباشرة.',
    },
    {
      icon: Fuel,
      titleEn: '40% Verified Fuel Advance at Gate-In',
      titleAr: 'سلفة وقود فورية حتى 40% عند التحميل',
      descEn:
        'Once shipper escrow is funded and loading is verified, unlock up to 40% fuel liquidity immediately—automatically reconciled against final settlement.',
      descAr:
        'بمجرد تمويل الضمان وتأكيد التحميل، احصل على سيولة وقود تصل إلى 40% وتُسوّى تلقائياً عند إغلاق الرحلة دون تعقيد.',
    },
    {
      icon: WifiOff,
      titleEn: 'Offline-First Driver App & ePOD Capture',
      titleAr: 'تطبيق سائقين يعمل دون إنترنت مع ePOD',
      descEn:
        'Mountain highways and border zones drop signal. Trucker OS caches GPS pings, weighbridge photos, and digital receiver signatures locally in SQLite and syncs automatically.',
      descAr:
        'الممرات الجبلية والمنافذ الحدودية تفقد التغطية؛ لذلك يحفظ التطبيق التتبع والصور وتوقيع الاستلام محلياً ويزامنها تلقائياً فور عودة الاتصال.',
    },
    {
      icon: ShieldCheck,
      titleEn: 'Escrow-Protected Rates — Zero Ghost Loads',
      titleAr: 'أجور محمية بالضمان المالي — دون شحنات وهمية',
      descEn:
        'Never burn diesel on unverified verbal promises. Every booked shipment holds verified shipper escrow in USD cents with transparent SAR & YER conversion plus سند expense reimbursement for verified border, toll, and standby receipts.',
      descAr:
        'لا تتحرك شاحنتك بناءً على وعود شفهية؛ كل شحنة محجوزة مغطاة بضمان مالي موثق مع تسوية شفافة بـ USD و SAR والريال اليمني، بالإضافة إلى تعويض سندات المصاريف والانتظار الموثقة.',
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-16">
      {/* Editorial Hero */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div className="text-xs font-semibold text-amber-500 tracking-wide">
            {t('TRUCKERS, OWNER-OPERATORS & FLEETS', 'بوابة الناقلين وأصحاب الشاحنات والأساطيل')}
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold leading-[1.12] tracking-tight">
            {t(
              'Keep Every Axle Loaded & Get Paid Without Waiting 45 Days.',
              'حافظ على تشغيل شاحناتك واستلم مستحقاتك دون انتظار 45 يوماً.'
            )}
          </h1>
          <p className="text-base theme-muted leading-relaxed">
            {t(
              'Publish available trucks with multi-model rate cards, optional 24h standby billing, and سند expense reimbursement across all 22 Yemeni governorates and 6 GCC states. Unlock up to 40% fuel advance at pickup and optional QuickPay upon ePOD.',
              'اعرض شاحناتك ببطاقات أسعار متعددة النماذج ورسوم انتظار 24 ساعة اختيارية وتعويض مصاريف السند عبر جميع محافظات اليمن الـ22 ودول الخليج الست، مع سلفة وقود حتى 40% وسداد سريع فور توقيع الاستلام.'
            )}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/truck-portal"
              className="px-6 py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm whitespace-nowrap flex items-center gap-2 transition-colors"
            >
              <Truck className="w-4 h-4 shrink-0" />
              <span>{t('Register Your Fleet Now', 'سجّل أسطولك الآن')}</span>
              <ArrowRight className="w-4 h-4 rtl:rotate-180" />
            </Link>
            <Link
              href="/market?tab=loads"
              className="px-5 py-3.5 rounded-xl border theme-surface text-sm font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
            >
              {t('Browse Open Loads', 'تصفح الشحنات المتاحة')}
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs theme-muted pt-2 border-t border-[var(--border-subtle)]">
            <span className="font-mono font-semibold text-[var(--text-primary)]">40%</span>
            <span>{t('Max Fuel Advance Cap', 'سقف سلفة الوقود الفورية')}</span>
            <span>·</span>
            <span className="font-mono font-semibold text-[var(--text-primary)]">2.5%</span>
            <span>{t('Optional Instant QuickPay', 'خيار السداد السريع')}</span>
            <span>·</span>
            <span>{t('Dual-Role Enabled (Carrier + Shipper)', 'حساب مزدوج (ناقل + شاحن)')}</span>
          </div>
        </div>

        <div className="lg:col-span-6">
          <MediaFrame
            src="/images/hero_yemen_gcc_corridor.jpg"
            alt={t('Heavy commercial trucks along Yemen and GCC highway corridor', 'شاحنات نقل ثقيل على ممر اليمن والخليج')}
            aspectClassName="aspect-[16/10]"
            className="rounded-3xl border border-[var(--border-subtle)] shadow-2xl"
          >
            <div className="space-y-1">
              <div className="text-xs font-mono text-amber-300">
                {t('VERIFIED CARRIER SETTLEMENT RAIL', 'مسار تسوية معتمد للناقلين')}
              </div>
              <div className="text-lg font-bold">
                {t(
                  'All 22 Governorates · Aden · Al Hudaydah · Mukalla · Mocha · Jeddah · Dammam · Salalah · Jebel Ali',
                  '22 محافظة · عدن · الحديدة · المكلا · المخا · جدة · الدمام · صلالة · جبل علي'
                )}
              </div>
            </div>
          </MediaFrame>
        </div>
      </section>

      {/* Self-Guided Carrier & Multi-Role Journey */}
      <SelfGuidedJourneyBar defaultPersona="carrier" compact />

      {/* Capabilities 2x2 Grid */}
      <section className="space-y-6">
        <div className="max-w-2xl space-y-2">
          <div className="text-xs font-semibold text-amber-500">
            {t('BUILT FOR REAL CORRIDOR OPERATIONS', 'مصممة لظروف التشغيل الفعلية')}
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold">
            {t(
              'Financial Liquidity & Dispatch Control in One Carrier Portal',
              'السيولة المالية وإدارة الإرسال في بوابة واحدة للناقلين'
            )}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {capabilities.map((cap) => {
            const Icon = cap.icon;
            return (
              <div key={cap.titleEn} className="lightable-card rounded-2xl p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold">{t(cap.titleEn, cap.titleAr)}</h3>
                <p className="text-sm theme-muted leading-relaxed">{t(cap.descEn, cap.descAr)}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Supported 22-Type Commercial Fleet Directory */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-500">
              {t('ALL 22 YEMEN & GCC EQUIPMENT CLASSES', 'جميع أنواع الشاحنات والمعدات الـ22')}
            </div>
            <h2 className="text-2xl font-extrabold">
              {t('Register Any Commercial Truck or Specialized Trailer', 'سجّل أي شاحنة تجارية أو مقطورة متخصصة')}
            </h2>
          </div>
          <Link
            href="/truck-portal"
            className="text-xs font-bold text-amber-500 hover:underline whitespace-nowrap"
          >
            {t('Add Vehicle in Trucker Portal →', 'أضف شاحنتك في بوابة الناقل ←')}
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {EQUIPMENT_CATEGORIES.map((cat) => {
            const items = MASTER_EQUIPMENT_CATALOG.filter((eq) => eq.category === cat.id);
            return (
              <div key={cat.id} className="lightable-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                  <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                    {t(cat.labelEn, cat.labelAr)}
                  </h3>
                  <span className="font-mono text-[11px] font-bold text-amber-500">
                    {items.length}
                  </span>
                </div>
                <ul className="space-y-2 text-xs">
                  {items.map((eq) => (
                    <li key={eq.code} className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {t(eq.nameEn, eq.nameAr)}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums theme-muted">
                        {eq.typicalPayloadMinTons}–{eq.typicalPayloadMaxTons}t
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* Interactive Carrier Payout & 40% Fuel Advance Simulator */}
      <section className="lightable-card rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
              <Wallet className="w-4 h-4 shrink-0" />
              <span>{t('Deterministic Integer-Cent Payout Simulator', 'محاكي مستحقات الناقل وسلفة الوقود')}</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold">
              {t('See Your Exact Carrier Take-Home Before Accepting a Load', 'اعرف صافي مستحقاتك بدقة قبل قبول الشحنة')}
            </h2>
          </div>
          <div className="text-xs theme-muted font-mono">
            {t(
              `US GAAP Escrow · ${(selectedSimTier.mktBps / 100).toFixed(2)}% Take-Rate · ${(selectedSimTier.qpBps / 100).toFixed(2)}% QuickPay`,
              `دفتر ضمان US GAAP · عمولة ${(selectedSimTier.mktBps / 100).toFixed(2)}% · سريع ${(selectedSimTier.qpBps / 100).toFixed(2)}%`
            )}
          </div>
        </div>

        {/* Tier Comparison Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap gap-1.5 rounded-xl border theme-surface p-1">
            {SIMULATOR_TIERS.map((tierOpt) => (
              <button
                key={tierOpt.code}
                type="button"
                onClick={() => setSimTierCode(tierOpt.code)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  simTierCode === tierOpt.code
                    ? 'bg-amber-500 text-slate-950'
                    : 'theme-muted hover:text-[var(--text-primary)]'
                }`}
              >
                {t(tierOpt.en, tierOpt.ar)} · {(tierOpt.mktBps / 100).toFixed(1)}%
              </button>
            ))}
          </div>
          {starterSavingsCents > 0 && (
            <div className="text-xs font-bold text-emerald-400 font-mono">
              {t(
                `Saving ${formatMoney(starterSavingsCents)}/load vs Starter`,
                `توفير ${formatMoney(starterSavingsCents)}/شحنة مقارنة بالبداية`
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-6 space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <label htmlFor="gross-rate-range">{t('Booked Freight Rate (USD Base)', 'أجرة الشحنة المتفق عليها (دولار)')}</label>
                <span className="font-mono text-amber-500 text-sm">${grossUsd.toLocaleString()}</span>
              </div>
              <input
                id="gross-rate-range"
                type="range"
                min={400}
                max={8000}
                step={50}
                value={grossUsd}
                onChange={(e) => setGrossUsd(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <label htmlFor="fuel-pct-range">{t('Requested Fuel Advance (Hard 40% Cap)', 'نسبة سلفة الوقود المطلوبة (الحد الأقصى 40%)')}</label>
                <span className="font-mono text-emerald-500 text-sm">{fuelPercent}%</span>
              </div>
              <input
                id="fuel-pct-range"
                type="range"
                min={0}
                max={40}
                step={5}
                value={fuelPercent}
                onChange={(e) => setFuelPercent(Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between p-4 rounded-xl border theme-surface">
              <div>
                <div className="text-sm font-bold">
                  {t(
                    `Elect 48h QuickPay Settlement (${(selectedSimTier.qpBps / 100).toFixed(2)}%)`,
                    `تفعيل السداد السريع 48 ساعة (${(selectedSimTier.qpBps / 100).toFixed(2)}%)`
                  )}
                </div>
                <div className="text-xs theme-muted mt-0.5">
                  {t('Disburse net balance within 48 hours of ePOD verification.', 'تحويل صافي المستحقات خلال 48 ساعة من تأكيد إثبات التسليم.')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickpay((v) => !v)}
                className={`px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  quickpay
                    ? 'bg-amber-500 text-slate-950'
                    : 'border border-[var(--border-subtle)] theme-muted'
                }`}
              >
                {quickpay ? t('Enabled', 'مفعّل') : t('Standard', 'عادي')}
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-2xl border theme-surface p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                <span className="theme-muted">{t('Gross Escrow Deposit', 'إجمالي مبلغ الضمان')}</span>
                <span className="font-mono font-bold">{formatMoney(split.grossAmountCents)}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                <span className="theme-muted">
                  {t(
                    `Marketplace Take-Rate (${(selectedSimTier.mktBps / 100).toFixed(2)}%)`,
                    `عمولة السوق (${(selectedSimTier.mktBps / 100).toFixed(2)}%)`
                  )}
                </span>
                <span className="font-mono text-rose-500">-{formatMoney(split.platformCommissionCents)}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                <span className="theme-muted">{t('Immediate Fuel Advance at Pickup', 'سلفة الوقود الفورية عند التحميل')}</span>
                <span className="font-mono font-bold text-emerald-500">{formatMoney(split.fuelAdvanceCents)}</span>
              </div>
              {split.quickpayFeeCents > 0 && (
                <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                  <span className="theme-muted">
                    {t(
                      `48h QuickPay Fee (${(selectedSimTier.qpBps / 100).toFixed(2)}%)`,
                      `رسوم السداد السريع (${(selectedSimTier.qpBps / 100).toFixed(2)}%)`
                    )}
                  </span>
                  <span className="font-mono text-amber-500">-{formatMoney(split.quickpayFeeCents)}</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-2">
                <span className="font-bold">{t('Final Settlement Upon ePOD', 'صافي التسوية عند إثبات التسليم')}</span>
                <span className="font-mono text-2xl font-extrabold text-amber-500">
                  {formatMoney(split.netCarrierSettlementCents)}
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 text-xs">
              <span className="theme-muted flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                {t('Total Carrier Liquidity (Fuel + Final):', 'إجمالي ما يستلمه الناقل (وقود + صافي):')}{' '}
                <strong className="font-mono text-[var(--text-primary)]">
                  {formatMoney(split.fuelAdvanceCents + split.netCarrierSettlementCents)}
                </strong>
              </span>
              <Link
                href="/truck-portal"
                className="font-bold text-amber-500 hover:underline whitespace-nowrap"
              >
                {t('Open Portal →', 'افتح البوابة ←')}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Live Open Loads Ready for Bidding */}
      {openLoads.length > 0 && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-amber-500">
                {t('LIVE FREIGHT BOARD PREVIEW', 'معاينة حية للشحنات المفتوحة')}
              </div>
              <h2 className="text-2xl font-extrabold">
                {t('Escrow-Backed Loads Accepting Carrier Bids Right Now', 'شحنات مضمونة جاهزة لاستقبال عروض الناقلين الآن')}
              </h2>
            </div>
            <Link
              href="/market?tab=loads"
              className="text-sm font-bold text-amber-500 hover:underline flex items-center gap-1"
            >
              <span>{t('View All Open Loads', 'عرض جميع الشحنات')}</span>
              <ArrowRight className="w-4 h-4 rtl:rotate-180" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {openLoads.map((load) => (
              <Link
                key={load.id}
                href={`/${load.slug}`}
                className="lightable-card rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-amber-500/60 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono theme-muted">
                    <span>{load.ref}</span>
                    <span>{load.urgency ?? 'STANDARD'}</span>
                  </div>
                  <h3 className="font-bold text-base leading-snug">
                    {t(load.titleEn, load.titleAr)}
                  </h3>
                  <div className="text-xs theme-muted">
                    {t(load.route, load.routeAr || load.route)}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between">
                  <div>
                    <div className="text-[11px] theme-muted">{t('Target Rate', 'السعر المستهدف')}</div>
                    <div className="font-mono font-extrabold text-amber-500">
                      {formatMoney(load.rate)}
                    </div>
                  </div>
                  <span className="text-xs font-bold text-emerald-500">
                    {t('Inspect & Bid →', 'معاينة ومزايدة ←')}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Offline Driver Mobile Companion Callout */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center lightable-card rounded-3xl p-6 sm:p-8">
        <div className="lg:col-span-5">
          <MediaFrame
            src="/images/media_border_customs_crossdock.jpg"
            alt={t('Cross-border customs clearance and warehouse dock', 'تخليص جمركي ومنصة عبور حدودية')}
            aspectClassName="aspect-[4/3]"
            className="rounded-2xl"
          />
        </div>
        <div className="lg:col-span-7 space-y-4">
          <div className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>{t('MOBILE DRIVER & WMS COMPANION', 'تطبيق السائقين والمستودعات الميداني')}</span>
          </div>
          <h2 className="text-2xl font-extrabold">
            {t(
              'Built for All Yemen & GCC Borders, Seaports & Mountain Highways Where Signal Drops',
              'مصمم لجميع المنافذ البرية (الوديعة، شحن، صرفيت، الطوال، البطحاء) والموانئ والممرات الجبلية عند انقطاع الشبكة'
            )}
          </h2>
          <p className="text-sm theme-muted leading-relaxed">
            {t(
              'Across Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha, seaports, and remote mountain highways, drivers capture gate-in barcodes, seal numbers, cargo photos, سند expense receipts, and SVG receiver signatures directly on their phone even with zero cellular bars. Everything syncs cleanly to trigger immediate escrow settlement once back online.',
              'عبر منافذ الوديعة وشحن وصرفيت والطوال والبطحاء وكافة الموانئ والممرات الجبلية، يوثّق السائقون باركود الشحنات وأرقام الأختام وصور البضاعة وسندات المصاريف وتوقيع المستلم على الهاتف دون تغطية إنترنت، وتتم المزامنة تلقائياً لتحرير الضمان المالي.'
            )}
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/truck-portal"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap transition-colors"
            >
              {t('Onboard Driver & Truck', 'تسجيل سائق وشاحنة')}
            </Link>
            <Link
              href="/al-saeed-overland"
              className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
            >
              {t('View Sample Verified Carrier Profile', 'معاينة ملف ناقل معتمد')}
            </Link>
          </div>
        </div>
      </section>
      {/* Carrier & Fleet Hybrid Pricing Plans */}
      <SubscriptionPricingShowcase defaultCategory="CARRIER_FLEET" compact />
    </div>
  );
}
