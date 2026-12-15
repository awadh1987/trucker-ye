'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Compass,
  Package,
  Scale,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import type { HomeCmsConfig, ShipmentSummary, TruckUnitSummary } from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { MediaFrame } from './MediaFrame';
import { CorridorRateEstimator } from './CorridorRateEstimator';
import { SubscriptionPricingShowcase } from './SubscriptionPricingShowcase';
import { AppDownloadSection } from './AppDownloadSection';

const MEDIA_SHOWCASE = [
  {
    src: '/images/media_aden_port_terminal.jpg',
    slug: '/aden-port',
    kickerEn: 'Seaport & Free Zone',
    kickerAr: 'الموانئ والمنطقة الحرة',
    titleEn: 'Aden & Al Hudaydah Container Turnaround',
    titleAr: 'تفريغ ونقل الحاويات من عدن والحديدة',
    descEn: 'Direct 40ft container chassis and flatbed dispatch from port gates to inland hubs.',
    descAr: 'توجيه مباشر لشاحنات الحاويات 40 قدم والسطحات من بوابات الموانئ إلى المدن الداخلية.',
  },
  {
    src: '/images/media_reefer_cold_chain.jpg',
    slug: '/ye-ade-88214',
    kickerEn: 'Temperature-Controlled',
    kickerAr: 'سلاسل التبريد',
    titleEn: 'Cold-Chain Pharmaceuticals & Food (+4°C)',
    titleAr: 'النقل المبرد للأدوية والمواد الغذائية (+4°C)',
    descEn: 'Continuous 10-second reefer temperature telemetry with automated excursion alerts.',
    descAr: 'مراقبة حرارية مستمرة كل 10 ثوانٍ مع تنبيهات فورية لأي انحراف في درجة التبريد.',
  },
  {
    src: '/images/media_border_customs_crossdock.jpg',
    slug: '/al-wadeeah-border',
    kickerEn: 'Cross-Border GCC',
    kickerAr: 'العبور الحدودي للخليج',
    titleEn: 'Al Wadeeah & Shahn Customs Cross-Docking',
    titleAr: 'التخليص والعبور عبر منفذي الوديعة وشحن',
    descEn: 'Verified GCC-visa drivers, pre-cleared manifests, and bilingual border check-calls.',
    descAr: 'سائقون بتأشيرات خليجية موثقة ومستندات جاهزة للعبور السريع بين اليمن والسعودية وعمان.',
  },
];

const WORKFLOW_STEPS = [
  {
    num: '01',
    titleEn: 'KYB / KYC Onboarding',
    titleAr: 'توثيق الشركات والسائقين',
    descEn: 'Carriers, shippers, and dual-role brokers verify commercial licenses, plates, and 2FA security.',
    descAr: 'التحقق من السجلات التجارية ورخص القيادة الثقيلة ولوحات الشاحنات وتفعيل الأمان الثنائي.',
  },
  {
    num: '02',
    titleEn: 'Match Corridor & Negotiate',
    titleAr: 'مطابقة الممر والتفاوض',
    descEn: 'Filter available trucks or open loads by equipment, hub radius, and urgency, then tender or bid.',
    descAr: 'تصفية الشاحنات أو الشحنات حسب نوع المقطورة والنطاق الجغرافي وتقديم العروض أو التأجير المباشر.',
  },
  {
    num: '03',
    titleEn: 'Escrow & 40% Fuel Advance',
    titleAr: 'الضمان المالي وسلفة الوقود',
    descEn: 'Shippers fund milestone escrow in USD cents while carriers unlock up to 40% upfront fuel liquidity.',
    descAr: 'يموّل الشاحن الضمان المالي ويحصل الناقل على سلفة وقود فورية حتى 40% من قيمة العقد.',
  },
  {
    num: '04',
    titleEn: 'ePOD & Balanced Settlement',
    titleAr: 'إثبات التسليم والتسوية المحاسبية',
    descEn: 'Digital receiver signature and photo POD trigger balanced US GAAP settlement in USD, SAR, or YER.',
    descAr: 'توقيع المستلم وصورة البوليصة يفعلان التسوية المحاسبية المزدوجة بالدولار أو السعودي أو اليمني.',
  },
];

const COMPLIANCE_PROOFS = [
  {
    metric: '110 Hubs',
    metricAr: '110 محوراً',
    labelEn: 'All 22 Yemen governorates, seaports & 6 GCC nations',
    labelAr: 'جميع محافظات اليمن الـ22 والموانئ ودول الخليج الـ6',
  },
  {
    metric: '40% Cap',
    metricAr: 'سقف 40%',
    labelEn: 'Hard-enforced carrier fuel advance protection',
    labelAr: 'سلفة وقود محكومة برمجياً لصالح الناقلين عند التحميل',
  },
  {
    metric: '4 Currencies',
    metricAr: '4 عملات',
    labelEn: 'USD ledger base + SAR, YER (Aden) & YER (Sana’a)',
    labelAr: 'قاعدة بالدولار مع عرض وتسوية بالسعودي وعدن وصنعاء',
  },
  {
    metric: '100% GAAP',
    metricAr: 'توازن مزدوج',
    labelEn: 'Integer-cent double-entry escrow journals (0¢ drift)',
    labelAr: 'قيود محاسبية مزدوجة بالسنت الصحيح بدون أي فارق',
  },
];

export function PlatformHomeView() {
  const { t, formatMoney, apiBase } = useTrucker();
  const [trucks, setTrucks] = useState<TruckUnitSummary[]>([]);
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [cms, setCms] = useState<HomeCmsConfig | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${apiBase}/v2/marketplace/overview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.trucks)) setTrucks(data.trucks.slice(0, 3));
        if (Array.isArray(data.shipments)) setShipments(data.shipments.slice(0, 3));
      })
      .catch(() => {});

    fetch(`${apiBase}/v2/platform/cms/home`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.cms) return;
        setCms(data.cms as HomeCmsConfig);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [apiBase]);

  const activeGallery = cms?.gallery?.filter((g) => g.visible) || [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-16">
      {/* Live CMS Top Announcement Banner */}
      {cms?.announcement?.enabled && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold">
            {t(cms.announcement.textEn, cms.announcement.textAr)}
          </span>
          {cms.announcement.ctaLabelEn && (
            <a
              href={cms.announcement.ctaHref || '#subscription-plans'}
              className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold whitespace-nowrap transition-colors"
            >
              {t(cms.announcement.ctaLabelEn, cms.announcement.ctaLabelAr)}
            </a>
          )}
        </div>
      )}

      {/* 1. Hero Section: Proposition + Dominant 16:9 Editorial Corridor Visual */}
      <section className="space-y-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between gap-6 py-2">
            <div className="space-y-5">
              <div className="text-xs font-semibold text-amber-500">
                {cms?.hero
                  ? t(cms.hero.eyebrowEn, cms.hero.eyebrowAr)
                  : t(
                      'Yemen & GCC Freight Exchange · Bilingual RTL/LTR · US GAAP Escrow',
                      'بورصة الشحن لليمن والخليج · عربي وإنجليزي · ضمان مالي ومحاسبة مزدوجة'
                    )}
              </div>
              <h1
                className="font-extrabold tracking-tight leading-[1.12]"
                style={{ fontSize: 'clamp(2.15rem, 4vw, 3.5rem)' }}
              >
                {cms?.hero
                  ? t(cms.hero.headlineEn, cms.hero.headlineAr)
                  : t(
                      'Verified Trucks and Escrow-Backed Cargo Across Yemen & the GCC.',
                      'شاحنات موثقة وشحنات محمية بالضمان المالي عبر اليمن والخليج.'
                    )}
              </h1>
              <p className="text-sm sm:text-base theme-muted max-w-xl leading-relaxed">
                {cms?.hero
                  ? t(cms.hero.subheadlineEn, cms.hero.subheadlineAr)
                  : t(
                      'Connect commercial fleets, importers, and cross-border brokers across Sana’a, Aden, Al Hudaydah, Taiz, Al Wadeeah, Riyadh, and Jeddah with live GPS tracking and instant 4-currency settlement.',
                      'اربط أساطيل الشاحنات والتجار ووسطاء الشحن عبر صنعاء وعدن والحديدة وتعز ومنفذ الوديعة والرياض وجدة بتتبع GPS حي وتسوية فورية بـ 4 عملات.'
                    )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link
                href={cms?.hero?.primaryCtaHref || '/market'}
                className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm whitespace-nowrap flex items-center gap-2 transition-colors"
              >
                <span>
                  {cms?.hero
                    ? t(cms.hero.primaryCtaEn, cms.hero.primaryCtaAr)
                    : t('Explore Live Marketplace', 'استعراض السوق المفتوح')}
                </span>
                <ArrowRight className="w-4 h-4 rtl:rotate-180" />
              </Link>
              <a
                href={cms?.hero?.secondaryCtaHref || '#rate-estimator'}
                className="px-5 py-3 rounded-xl border theme-surface text-sm font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
              >
                {cms?.hero
                  ? t(cms.hero.secondaryCtaEn, cms.hero.secondaryCtaAr)
                  : t('Estimate Corridor Rate', 'احسب سعر الشحن')}
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 group">
            <MediaFrame
              src={cms?.hero?.backgroundImageUrl || '/images/hero_yemen_gcc_corridor.jpg'}
              alt={
                cms?.hero
                  ? t(cms.hero.heroAltEn, cms.hero.heroAltAr)
                  : t(
                      'Heavy commercial flatbed truck crossing Yemen and GCC highway corridor at golden hour',
                      'شاحنة نقل ثقيل تعبر ممرات اليمن والخليج التجارية وقت الغروب'
                    )
              }
              aspectClassName="aspect-[16/10] lg:h-full lg:aspect-auto min-h-[300px]"
              className="rounded-3xl border border-[var(--border-subtle)]"
            >
              <div className="space-y-1">
                <div className="text-xs font-mono text-amber-300" dir="ltr">
                  YE-ADE ↔ YE-SAH ↔ YE-WAD ↔ SA-RUH
                </div>
                <div className="text-base sm:text-lg font-bold">
                  {t(
                    'Real-Time Dispatch, Customs Clearance & Dual-Zone Settlement',
                    'توجيه فوري، تخليص جمركي، وتسوية مزدوجة لأسعار صرف عدن وصنعاء'
                  )}
                </div>
              </div>
            </MediaFrame>
          </div>
        </div>

        {/* 4-Column Quantified Trust & Compliance Bar (Synced with Home CMS) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[var(--border-subtle)] rounded-2xl overflow-hidden border border-[var(--border-subtle)]">
          {cms?.trustMetrics && cms.trustMetrics.filter((m) => m.visible).length > 0
            ? cms.trustMetrics
                .filter((m) => m.visible)
                .map((item) => (
                  <div key={item.id} className="bg-[var(--bg-surface)] p-5 space-y-1">
                    <div className="font-mono font-extrabold text-xl text-amber-500" dir="ltr">
                      {item.value}
                    </div>
                    <div className="text-xs theme-muted leading-relaxed">
                      {t(item.labelEn, item.labelAr)}
                    </div>
                  </div>
                ))
            : COMPLIANCE_PROOFS.map((item) => (
                <div key={item.metric} className="bg-[var(--bg-surface)] p-5 space-y-1">
                  <div className="font-mono font-extrabold text-xl text-amber-500">
                    {t(item.metric, item.metricAr)}
                  </div>
                  <div className="text-xs theme-muted leading-relaxed">
                    {t(item.labelEn, item.labelAr)}
                  </div>
                </div>
              ))}
        </div>
      </section>

      {/* 2. Role-Focused Landing Page Architecture (Asymmetric Bento Grid) */}
      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-500">
              {t('Three-Pillar Operating System', 'نظام التشغيل ثلاثي الركائز')}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold">
              {t('Purpose-Built Portals for Every Participant', 'بوابات متخصصة لكل طرف في سلسلة الإمداد')}
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Pillar 1 — Truckers & Fleets (Span 6) */}
          <Link
            href="/for-truckers"
            className="lg:col-span-6 lightable-card rounded-2xl p-7 flex flex-col justify-between gap-6 group"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-amber-500">01</span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-xl font-extrabold flex items-center gap-2.5">
                <Truck className="w-5 h-5 text-amber-500 shrink-0" />
                <span>{t('For Truckers, Drivers & Fleet Owners', 'للناقلين والسائقين ومالكي الأساطيل')}</span>
              </h3>
              <p className="text-sm theme-muted leading-relaxed">
                {t(
                  'Eliminate empty return trips with 1-tap availability, 40% upfront fuel advances, offline-first ePOD mobile capture, and 2.5% QuickPay payouts in USD, SAR, or YER.',
                  'اقضِ على الرحلات الفارغة بتفعيل الجاهزية بضغطة زر، واحصل على سلفة وقود حتى 40% وإثبات تسليم رقمي يعمل بدون إنترنت وسداد سريع QuickPay.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-4 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>{t('Explore Fleet Benefits & Register', 'استكشف مزايا الناقلين وسجّل شاحنتك')}</span>
              <span className="font-mono" dir="ltr">/for-truckers</span>
            </div>
          </Link>

          {/* Pillar 2 — Shippers, Traders & Brokers (Span 6) */}
          <Link
            href="/for-shippers"
            className="lg:col-span-6 lightable-card rounded-2xl p-7 flex flex-col justify-between gap-6 group"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-amber-500">02</span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-xl font-extrabold flex items-center gap-2.5">
                <Package className="w-5 h-5 text-amber-500 shrink-0" />
                <span>{t('For Shippers, Traders & Freight Brokers', 'للتجار والمستوردين ووسطاء الشحن')}</span>
              </h3>
              <p className="text-sm theme-muted leading-relaxed">
                {t(
                  'Publish cargo in seconds, compare verified carrier bids or rent trucks directly, protect every shipment with milestone escrow, and monitor live GPS & temperature telemetry.',
                  'انشر شحناتك خلال ثوانٍ، قارن عروض الناقلين الموثقين أو استأجر الشاحنات مباشرة مع ضمان مالي كامل وتتبع حي لموقع وحرارة البضاعة.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-4 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>{t('Explore Shipper Workflow & Post Load', 'استكشف مزايا الشاحنين وانشر شحنتك')}</span>
              <span className="font-mono" dir="ltr">/for-shippers</span>
            </div>
          </Link>

          {/* Pillar 3 — Enterprise & White-Label Partners (Full-Width Asymmetric Feature Span 12) */}
          <div className="lg:col-span-12 lightable-card rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch group">
            <div className="lg:col-span-7 p-7 sm:p-8 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="font-mono text-xs font-bold text-amber-500">
                  03 · {t('Enterprise & White-Label Infrastructure', 'البنية التحتية للمؤسسات والشركاء')}
                </div>
                <h3 className="text-2xl font-extrabold flex items-center gap-2.5">
                  <Building2 className="w-5 h-5 text-amber-500 shrink-0" />
                  <span>
                    {t(
                      'White-Label TMS, WMS & Dual-Tenant Control Towers',
                      'أنظمة نقل ومستودعات بعلامتك التجارية وغرف عمليات متعددة المستأجرين'
                    )}
                  </span>
                </h3>
                <p className="text-sm theme-muted leading-relaxed max-w-2xl">
                  {t(
                    'Deploy branded logistics portals for 3PL networks, humanitarian relief supply chains, port authorities, and Gulf trade groups — complete with ERP-ready US GAAP Trial Balance APIs, 3D load planning, and autonomous AI dispatch agents.',
                    'أطلق بوابة لوجستية بعلامتك التجارية لشبكات 3PL وسلاسل الإمداد الإغاثية والموانئ والمجموعات التجارية الخليجية مع واجهات محاسبة US GAAP وتخطيط ثلاثي الأبعاد للحمولات.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <Link
                  href="/enterprise"
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap flex items-center gap-1.5 transition-colors"
                >
                  <span>{t('Request Enterprise Architecture Demo', 'اطلب عرضاً للحلول المؤسسية')}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
                <span className="text-xs font-mono theme-muted" dir="ltr">
                  API · Webhooks · PostGIS · TimescaleDB
                </span>
              </div>
            </div>
            <div className="lg:col-span-5">
              <MediaFrame
                src="/images/media_control_tower_dispatch.jpg"
                alt={t(
                  'Trucker OS Logistics Control Tower overlooking regional freight yard',
                  'غرفة عمليات تراكر أُو إس تتابع ممرات الشحن الإقليمية'
                )}
                aspectClassName="aspect-[16/10] lg:h-full lg:aspect-auto min-h-[240px]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 3. Instant Corridor & 4-Currency Rate Estimator */}
      <CorridorRateEstimator />

      {/* 4. Regional Operations Media Gallery */}
      <section className="space-y-6">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-amber-500">
            {t('Corridor Operations Gallery', 'معرض عمليات الممرات الإقليمية')}
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold">
            {t('Built for Real Ports, Cold Chains & Border Crossings', 'مصمم للموانئ الحقيقية وسلاسل التبريد والمنافذ البرية')}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {(activeGallery.length > 0
            ? activeGallery.slice(0, 3).map((g, i) => ({
                src: g.imageUrl,
                slug: MEDIA_SHOWCASE[i]?.slug || '/market',
                kickerEn: g.tagEn,
                kickerAr: g.tagAr,
                titleEn: g.titleEn,
                titleAr: g.titleAr,
                descEn: g.captionEn,
                descAr: g.captionAr,
              }))
            : MEDIA_SHOWCASE
          ).map((card, idx) => (
            <Link
              key={`${card.slug}-${idx}`}
              href={card.slug}
              className="lightable-card rounded-2xl overflow-hidden flex flex-col group"
            >
              <MediaFrame
                src={card.src}
                alt={t(card.titleEn, card.titleAr)}
                aspectClassName="aspect-[4/3]"
              />
              <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-amber-500">
                    {t(card.kickerEn, card.kickerAr)}
                  </div>
                  <h3 className="font-bold text-base group-hover:text-amber-500 transition-colors">
                    {t(card.titleEn, card.titleAr)}
                  </h3>
                  <p className="text-xs theme-muted leading-relaxed">
                    {t(card.descEn, card.descAr)}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-semibold text-amber-500">
                  <span>{t('Inspect Live Corridor Page', 'عرض صفحة الممر الحية')}</span>
                  <ArrowUpRight className="w-4 h-4" />
                </div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* 5. Visual 4-Step Operational Workflow */}
      <section className="space-y-6">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-amber-500">
            {t('End-to-End Execution', 'آلية العمل الموثقة')}
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold">
            {t('From Freight Tender to Balanced US GAAP Settlement', 'من نشر الشحنة وحتى التسوية المحاسبية المتوازنة')}
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {WORKFLOW_STEPS.map((step) => (
            <div key={step.num} className="lightable-card rounded-2xl p-6 space-y-3">
              <div className="font-mono text-2xl font-extrabold text-amber-500">{step.num}.</div>
              <h3 className="font-bold text-base">{t(step.titleEn, step.titleAr)}</h3>
              <p className="text-xs theme-muted leading-relaxed">{t(step.descEn, step.descAr)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 6. Live Marketplace Preview Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-xl flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-500" />
              <span>{t('Available Trucks', 'الشاحنات المتاحة الآن')}</span>
            </h2>
            <Link href="/market?tab=trucks" className="text-xs font-bold text-amber-500 hover:underline">
              {t('Browse All Trucks', 'عرض جميع الشاحنات')}
            </Link>
          </div>
          {trucks.map((tr) => (
            <Link
              key={tr.id}
              href={`/${tr.slug}`}
              className="lightable-card rounded-2xl p-4 flex items-center justify-between gap-4 group"
            >
              <div className="min-w-0">
                <div className="font-mono text-xs text-amber-500 font-bold" dir="ltr">
                  {tr.plate} · {tr.type}
                </div>
                <div className="font-bold truncate group-hover:text-amber-500 transition-colors">
                  {tr.model}
                </div>
                <div className="text-xs theme-muted truncate">
                  {t(tr.corridorLabelEn || tr.city_en || 'Yemen', tr.corridorLabelAr || tr.city_ar || 'اليمن')}
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className="font-mono font-extrabold text-amber-500" dir="ltr">
                  {formatMoney(tr.rate)}
                </div>
                <div className="text-[11px] theme-muted">/{t('day', 'يوم')}</div>
              </div>
            </Link>
          ))}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-xl flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-500" />
              <span>{t('Open Freight Loads', 'الشحنات المفتوحة')}</span>
            </h2>
            <Link href="/market?tab=loads" className="text-xs font-bold text-amber-500 hover:underline">
              {t('Browse All Loads', 'عرض جميع الشحنات')}
            </Link>
          </div>
          {shipments.map((ld) => (
            <Link
              key={ld.id}
              href={`/${ld.slug}`}
              className="lightable-card rounded-2xl p-4 flex items-center justify-between gap-4 group"
            >
              <div className="min-w-0">
                <div className="font-mono text-xs text-amber-500 font-bold" dir="ltr">
                  {ld.ref} · {ld.urgency || 'STANDARD'}
                </div>
                <div className="font-bold truncate group-hover:text-amber-500 transition-colors">
                  {t(ld.titleEn, ld.titleAr)}
                </div>
                <div className="text-xs theme-muted truncate">
                  {t(ld.route, ld.routeAr || ld.route)}
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className="font-mono font-extrabold text-emerald-500" dir="ltr">
                  {formatMoney(ld.rate)}
                </div>
                <div className="text-[11px] theme-muted">
                  {ld.bids} {t('bids', 'عروض')}
                </div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* 6B. Live-Synced 4-Currency Subscription Plans */}
      <SubscriptionPricingShowcase />

      {/* 6C. Official Android APK & Windows Desktop Downloads */}
      <AppDownloadSection />

      {/* 7. Bottom Compliance & Conversion Bar */}
      <section className="lightable-card rounded-3xl p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="flex flex-wrap items-center gap-4 text-xs theme-muted">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              {t('KYB Verified Counterparties', 'أطراف موثقة تجارياً')}
            </span>
            <span className="flex items-center gap-1.5">
              <Scale className="w-4 h-4 text-amber-500" />
              {t('US GAAP Double-Entry Ledger', 'محاسبة مزدوجة متوازنة')}
            </span>
            <span className="flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-sky-500" />
              {t('10s Live GPS Control Tower', 'تتبع حي كل 10 ثوانٍ')}
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              {t('Guest PII Protection', 'حماية خصوصية البيانات')}
            </span>
          </div>
          <h2 className="text-2xl font-extrabold">
            {t('Ready to Dispatch Across Yemen & the GCC?', 'جاهز لإطلاق عمليات الشحن عبر اليمن والخليج؟')}
          </h2>
        </div>

        <div className="flex flex-wrap gap-3 shrink-0">
          <Link
            href="/market"
            className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm whitespace-nowrap transition-colors"
          >
            {t('Open Public Marketplace', 'دخول السوق المفتوح')}
          </Link>
          <Link
            href="/login"
            className="px-5 py-3 rounded-xl border theme-surface text-sm font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
          >
            {t('Create Free Account', 'إنشاء حساب مجاني')}
          </Link>
        </div>
      </section>
    </div>
  );
}