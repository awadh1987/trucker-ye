'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileCheck2,
  Gavel,
  HeartHandshake,
  Package,
  Scale,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  formatTruckPrimaryPrice,
  type HomeCmsConfig,
  type ShipmentSummary,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { MediaFrame } from './MediaFrame';
import { CorridorRateEstimator } from './CorridorRateEstimator';
import { SubscriptionPricingShowcase } from './SubscriptionPricingShowcase';
import { AppDownloadSection } from './AppDownloadSection';
import { SelfGuidedJourneyBar } from './SelfGuidedJourneyBar';
import { SlideIn, Tilt3DCard, type SlideDirection } from './SlideMotion';

const MEDIA_SHOWCASE = [
  {
    src: '/images/media_aden_port_terminal.jpg',
    slug: '/aden-port',
    kickerEn: 'Yemen & GCC Seaports',
    kickerAr: 'الموانئ البحرية اليمنية والخليجية',
    titleEn: 'Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah & Jebel Ali',
    titleAr: 'موانئ عدن والحديدة والمكلا والمخا وجدة والدمام وصلالة وجبل علي',
    descEn: 'Direct 40ft container chassis, skeletal trailers, and flatbed dispatch connecting all Yemeni and GCC seaports to all 22 Yemeni governorates.',
    descAr: 'توجيه مباشر لشاسيهات الحاويات والسطحات من كافة الموانئ اليمنية والخليجية إلى جميع محافظات اليمن الـ22.',
  },
  {
    src: '/images/media_reefer_cold_chain.jpg',
    slug: '/ngo-portal',
    kickerEn: 'Cold-Chain & Humanitarian Relief',
    kickerAr: 'سلاسل التبريد والإغاثة الإنسانية',
    titleEn: 'Medical Cold-Chain (+2°C/+8°C) & 0% Aid Commission Convoys',
    titleAr: 'النقل المبرد للأدوية (+2°C/+8°C) وقوافل الإغاثة بعمولة 0%',
    descEn: 'Continuous 10-second reefer temperature telemetry, UN/NGO donor & cluster tracking, and compliant >= 5 certified-truck convoy tenders.',
    descAr: 'مراقبة حرارية مستمرة كل 10 ثوانٍ مع تتبع المانحين والقطاعات ومناقصات القوافل المؤهلة (≥ 5 شاحنات معتمدة).',
  },
  {
    src: '/images/media_border_customs_crossdock.jpg',
    slug: '/customs-portal',
    kickerEn: 'All Land Border Crossings & Customs',
    kickerAr: 'جميع المنافذ البرية والتخليص الجمركي',
    titleEn: 'Al-Wadeeah, Shahn, Sarfait, Al-Tuwal & Al-Batha Border Clearance',
    titleAr: 'العبور والتخليص عبر الوديعة وشحن وصرفيت والطوال والبطحاء',
    descEn: 'Licensed CUSTOMS_BROKER desks managing ACD, HS codes, exemptions, verified GCC-visa drivers, and bonded door-to-door transit.',
    descAr: 'مكاتب تخليص جمركي مرخصة تدير إقرارات ACD ورموز HS والإعفاءات والعبور الجمركي المؤمّن عبر جميع المنافذ البرية.',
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
    metric: 'Global Ports',
    metricAr: 'موانئ ومحاور عالمية',
    labelEn: 'UN/LOCODE seaports, IATA cargo airports, Yemen & GCC borders',
    labelAr: 'موانئ بحرية UN/LOCODE ومطارات شحن IATA ومنافذ اليمن والخليج',
  },
  {
    metric: '40% Cap',
    metricAr: 'سقف 40%',
    labelEn: 'Hard-enforced carrier fuel advance protection',
    labelAr: 'سلفة وقود محكومة برمجياً لصالح الناقلين عند التحميل',
  },
  {
    metric: '16 Currencies',
    metricAr: '16 عملة',
    labelEn: 'USD base + SAR, YER (Aden & Sana’a), GCC & Global FX',
    labelAr: 'دولار + سعودي + ريال عدن وصنعاء + الخليج وعملات عالمية',
  },
  {
    metric: '100% GAAP',
    metricAr: 'توازن مزدوج',
    labelEn: 'Integer-cent double-entry escrow journals (0¢ drift)',
    labelAr: 'قيود محاسبية مزدوجة بالسنت الصحيح بدون أي فارق',
  },
];

export function PlatformHomeView() {
  const { t, isAr, formatMoney, apiBase, user } = useTrucker();
  const activeTenantSlug =
    user?.tenant_slug && user.tenant_slug.toLowerCase() !== 'platform-root'
      ? user.tenant_slug.toLowerCase()
      : null;
  const procurementHref = activeTenantSlug
    ? `https://${activeTenantSlug}.trucker-ye.online/portal?section=procurement`
    : '/for-shippers';
  const tendersHref = activeTenantSlug
    ? `https://${activeTenantSlug}.trucker-ye.online/portal?section=tenders`
    : '/enterprise';
  const [trucks, setTrucks] = useState<TruckUnitSummary[]>([]);
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [cms, setCms] = useState<HomeCmsConfig | null>(null);
  const [heroImgFallback, setHeroImgFallback] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`${apiBase}/v2/marketplace/overview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.trucks)) setTrucks(data.trucks.slice(0, 4));
        if (Array.isArray(data.shipments)) setShipments(data.shipments.slice(0, 5));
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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-16 overflow-x-clip">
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
              <SlideIn direction="drop-bounce" immediate delayMs={40} durationMs={560}>
                <div className="text-xs font-semibold text-amber-500">
                  {cms?.hero
                    ? t(cms.hero.eyebrowEn, cms.hero.eyebrowAr)
                    : t(
                        'Yemen & GCC Freight Exchange · Bilingual RTL/LTR · US GAAP Escrow',
                        'بورصة الشحن لليمن والخليج · عربي وإنجليزي · ضمان مالي ومحاسبة مزدوجة'
                      )}
                </div>
              </SlideIn>
              <SlideIn direction="curtain-up" immediate delayMs={110} durationMs={680}>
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
              </SlideIn>
              <SlideIn direction="blur-rise" immediate delayMs={190} durationMs={640}>
                <p className="text-sm sm:text-base theme-muted max-w-xl leading-relaxed">
                  {cms?.hero
                    ? t(cms.hero.subheadlineEn, cms.hero.subheadlineAr)
                    : t(
                        'Connect shippers, warehouses, UN/NGOs, carriers, customs brokers, and 3PLs across all 22 Yemeni governorates, seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali), and land borders (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha).',
                        'اربط الشاحنين والمستودعات والمنظمات الأممية والإنسانية والناقلين والمخلّصين الجمركيين ومشغلي 3PL عبر جميع محافظات اليمن الـ22 والموانئ البحرية (عدن، الحديدة، المكلا، المخا، جدة، الدمام، صلالة، جبل علي) والمنافذ البرية (الوديعة، شحن، صرفيت، الطوال، البطحاء).'
                      )}
                </p>
              </SlideIn>
            </div>

            <SlideIn direction="from-bottom" immediate delayMs={260} durationMs={580}>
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
            </SlideIn>
          </div>

          <SlideIn direction="perspective-rise" immediate delayMs={160} durationMs={720} className="lg:col-span-6 h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full group">
            <div className="relative min-h-[340px] lg:h-full lg:min-h-[420px] rounded-3xl overflow-hidden border border-[var(--border-subtle)] bg-slate-950 flex flex-col justify-between shadow-xl">
              {/* Primary Editorial Photo with Instant Crisp Corridor Map SVG Fallback (Zero Plain Icon Box) */}
              <img
                src={
                  heroImgFallback
                    ? '/images/hero_yemen_gcc_corridor_map.svg'
                    : cms?.hero?.backgroundImageUrl || '/images/hero_yemen_gcc_corridor.jpg'
                }
                alt={
                  cms?.hero
                    ? t(cms.hero.heroAltEn, cms.hero.heroAltAr)
                    : t(
                        'Yemen and GCC commercial freight corridor network connecting seaports and land borders',
                        'شبكة ممرات الشحن التجاري في اليمن والخليج التي تربط الموانئ البحرية والمنافذ البرية'
                      )
                }
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFallback(true)}
                className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
              />
              {/* Subtle Vector Corridor Network Overlay */}
              {!heroImgFallback && (
                <img
                  src="/images/hero_yemen_gcc_corridor_map.svg"
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover opacity-35 mix-blend-screen pointer-events-none"
                />
              )}
              {/* Measured Contrast Scrim for Crisp Readability Across Dark, Light & Desert Themes */}
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/55 to-slate-950/25 pointer-events-none"
              />

              {/* Top Telemetry & Multi-Currency Strip */}
              <div className="relative z-10 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/75 border border-amber-400/40 text-amber-300 text-[11px] font-mono font-bold backdrop-blur-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  <span>{t('LIVE YEMEN & GCC CORRIDOR NETWORK', 'شبكة ممرات اليمن والخليج الحية')}</span>
                </span>
                <span
                  className="px-2.5 py-1 rounded-full bg-slate-950/75 border border-white/15 text-slate-200 text-[11px] font-mono font-semibold backdrop-blur-xs"
                  dir="ltr"
                >
                  USD · SAR · YER
                </span>
              </div>

              {/* Bottom Corridor Hierarchy & Hub Pills (Balanced Padding, Zero Clipping) */}
              <div className="relative z-10 p-5 sm:p-7 pt-12 space-y-3 text-white">
                <div className="text-xs font-mono font-bold text-amber-300 tracking-wide" dir="ltr">
                  22 YE Governorates • 8+ Seaports • 5 Land Borders • 6 GCC States
                </div>
                <div className="text-base sm:text-xl font-extrabold leading-snug">
                  {t(
                    'All Yemen & GCC Ports, Borders, Customs, Tenders & Dual-Zone Settlement',
                    'جميع موانئ ومنافذ اليمن والخليج، التخليص الجمركي، المناقصات، والتسوية متعددة العملات'
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono">
                  {[
                    { en: 'Aden ↔ Sana’a', ar: 'عدن ↔ صنعاء' },
                    { en: 'Jeddah ↔ Al-Wadeeah', ar: 'جدة ↔ الوديعة' },
                    { en: 'Salalah ↔ Shahn', ar: 'صلالة ↔ شحن' },
                    { en: 'Jebel Ali ↔ Dammam', ar: 'جبل علي ↔ الدمام' },
                  ].map((lane) => (
                    <span
                      key={lane.en}
                      className="px-2.5 py-1 rounded-lg bg-slate-900/80 border border-amber-500/25 text-slate-100 backdrop-blur-xs"
                    >
                      {t(lane.en, lane.ar)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            </Tilt3DCard>
          </SlideIn>
        </div>

        {/* 4-Column Quantified Trust & Compliance Bar (Synced with Home CMS) */}
        <SlideIn direction="zoom-out-settle" delayMs={120} durationMs={620}>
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
        </SlideIn>
      </section>

      {/* 1B. Self-Guided Interactive Onboarding & Role Journey Bar */}
      <SlideIn direction="curtain-side" durationMs={640}>
        <SelfGuidedJourneyBar defaultPersona="shipper" />
      </SlideIn>

      {/* 2. Six-Pillar Ecosystem Architecture (All Target Categories) */}
      <section className="space-y-6">
        <SlideIn direction="curtain-up">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-amber-500">
                {t('Six-Pillar Regional Operating System', 'نظام تشغيل إقليمي متكامل من 6 ركائز')}
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold">
                {t('Purpose-Built Portals for Every Logistics, Humanitarian & Customs Participant', 'بوابات متخصصة لجميع أطراف الشحن والإغاثة والتخليص الجمركي والمشتريات')}
              </h2>
            </div>
          </div>
        </SlideIn>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {/* Pillar 1 — Shippers, Warehouses (WHs) & Companies */}
          <SlideIn direction="from-top-left" delayMs={0} className="h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full">
              <Link
                href="/for-shippers"
                className="lightable-card rounded-2xl p-6 flex flex-col justify-between gap-5 group h-full"
              >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-emerald-400">
                  01 · {t('$0 FREE BASE', 'مجاني $0')}
                </span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <Package className="w-5 h-5 text-amber-500 shrink-0" />
                <span>{t('Shippers, Warehouses (WHs) & Companies', 'الشاحنون والمستودعات والشركات')}</span>
              </h3>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  '$0 free registration and shipment publishing with 9 flexible pricing units (trip, km, ton, kg, CBM, pallet, container, day, hourly), isolated PostgreSQL tenant DB, and optional Enterprise WMS.',
                  'تسجيل ونشر شحنات مجاني ($0) مع 9 وحدات تسعير مرنة (رحلة، كم، طن، كجم، متر مكعب، طبلية، حاوية، يوم، ساعة) وقاعدة بيانات معزولة وخيار الترقية لـ WMS.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>{t('Shipper Workflow & Post Load', 'سير عمل الشاحن ونشر شحنة')}</span>
              <span className="font-mono" dir="ltr">/for-shippers</span>
            </div>
          </Link>
            </Tilt3DCard>
          </SlideIn>

          {/* Pillar 2 — UN Agencies & Humanitarian NGOs */}
          <SlideIn direction="zoom-in" delayMs={70} className="h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full">
              <Link
                href="/ngo-portal"
                prefetch={false}
                className="lightable-card rounded-2xl p-6 border border-sky-500/40 bg-sky-500/5 flex flex-col justify-between gap-5 group h-full"
              >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-sky-400">
                  02 · {t('$0 FREE · 0% AID FEE', 'مجاني $0 · عمولة 0%')}
                </span>
                <ArrowUpRight className="w-5 h-5 text-sky-400 group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <HeartHandshake className="w-5 h-5 text-sky-400 shrink-0" />
                <span>{t('UN Agencies & Humanitarian NGOs', 'الوكالات الأممية والمنظمات الإنسانية')}</span>
              </h3>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  '$0 free /ngo-portal with 0% aid commission, >= 5 certified trucks tender gate, FSAC/WHO/WASH/NFI donor & cluster tracking, customs exemptions, and audit-ready ePOD + سند bundles.',
                  'بوابة إغاثة مجانية ($0) بعمولة 0% على شحنات الإغاثة، شرط ≥ 5 شاحنات معتمدة للمناقصات، إدارة المانحين والقطاعات والإعفاءات الجمركية وحزم ePOD والسندات.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-sky-500/25 text-xs font-bold text-sky-400">
              <span>{t('Open UN / NGO Humanitarian Portal', 'افتح بوابة الإغاثة الإنسانية')}</span>
              <span className="font-mono" dir="ltr">/ngo-portal</span>
            </div>
          </Link>
            </Tilt3DCard>
          </SlideIn>

          {/* Pillar 3 — Carriers, Fleet Owners & Drivers */}
          <SlideIn direction="from-top-right" delayMs={140} className="h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full">
              <Link
                href="/for-truckers"
                className="lightable-card rounded-2xl p-6 flex flex-col justify-between gap-5 group h-full"
              >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-amber-500">
                  03 · {t('40% FUEL ADVANCE', 'سلفة وقود 40%')}
                </span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <Truck className="w-5 h-5 text-amber-500 shrink-0" />
                <span>{t('Carriers, Fleet Owners & Drivers', 'الناقلون ومالكو الأساطيل والسائقون')}</span>
              </h3>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Multi-model rate cards, optional 24h standby billing, offline-first driver app across all Yemen & GCC borders and mountain highways, plus سند expense reimbursement and QuickPay.',
                  'بطاقات أسعار متعددة النماذج، رسوم انتظار 24 ساعة اختيارية، تطبيق سائقين يعمل دون إنترنت عبر جميع المنافذ والطرق، مع تعويض مصاريف السند والسداد السريع.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>{t('Fleet Benefits & Register', 'مزايا الناقلين والتسجيل')}</span>
              <span className="font-mono" dir="ltr">/for-truckers</span>
            </div>
          </Link>
            </Tilt3DCard>
          </SlideIn>

          {/* Pillar 4 — 3PL Operators & Licensed Customs Brokers */}
          <SlideIn direction="from-bottom-left" delayMs={180} className="h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full">
              <Link
                href="/customs-portal"
                prefetch={false}
                className="lightable-card rounded-2xl p-6 flex flex-col justify-between gap-5 group h-full"
              >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-violet-400">
                  04 · {t('CUSTOMS_BROKER & 3PL', 'تخليص جمركي و 3PL')}
                </span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-violet-400 shrink-0" />
                <span>{t('3PL Operators & Licensed Customs Brokers', 'مشغلو 3PL والمخلّصون الجمركيون المرخصون')}</span>
              </h3>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Yemen & GCC clearance desk across all seaports and land crossings with ACD filings, HS codes, tariff calculators, humanitarian exemptions, and a live client declaration queue.',
                  'مكتب تخليص جمركي لليمن والخليج عبر جميع الموانئ والمنافذ مع إقرارات ACD ورموز HS وحاسبة التعرفة والإعفاءات وقائمة معاملات العملاء الحية.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>{t('Open Customs Clearance Portal', 'افتح بوابة التخليص الجمركي')}</span>
              <span className="font-mono" dir="ltr">/customs-portal</span>
            </div>
          </Link>
            </Tilt3DCard>
          </SlideIn>

          {/* Pillar 5 — End-to-End Procurement & Supply Chain */}
          <SlideIn direction="swivel-3d" delayMs={240} className="h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full">
              <Link
                href={procurementHref}
                prefetch={false}
                className="lightable-card rounded-2xl p-6 flex flex-col justify-between gap-5 group h-full"
              >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-emerald-400">
                  05 · {t('PR → RFQ → PO → GRN', 'سلسلة الإمداد الكاملة')}
                </span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-emerald-400 shrink-0" />
                <span>{t('End-to-End Procurement & Supply Chain', 'المشتريات وسلسلة الإمداد من البداية للنهاية')}</span>
              </h3>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Integrated inside every sovereign tenant workspace: PR → RFQ/Bid → PO → Customs → GRN → Proof & سند Settlement tailored to your company role.',
                  'مدمجة مباشرة داخل مساحة كل مؤسسة معزولة: PR ← RFQ/عروض ← PO ← التخليص الجمركي ← GRN ← إثبات التسليم وتسوية السندات حسب تصنيف حسابك.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>
                {activeTenantSlug
                  ? t('Open in Tenant Workspace', 'افتح داخل مساحة مؤسستك')
                  : t('Explore Tenant Procurement', 'استكشف المشتريات المؤسسية')}
              </span>
              <span className="font-mono" dir="ltr">
                {activeTenantSlug ? `${activeTenantSlug}.trucker-ye.online` : 'Tenant Workspace'}
              </span>
            </div>
          </Link>
            </Tilt3DCard>
          </SlideIn>

          {/* Pillar 6 — Tendering & Multi-Lot Convoys */}
          <SlideIn direction="from-bottom-right" delayMs={300} className="h-full">
            <Tilt3DCard maxTiltDeg={4.5} className="h-full">
              <Link
                href={tendersHref}
                prefetch={false}
                className="lightable-card rounded-2xl p-6 flex flex-col justify-between gap-5 group h-full"
              >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-amber-500">
                  06 · {t('MULTI-LOT CONVOYS', 'مناقصات وقوافل')}
                </span>
                <ArrowUpRight className="w-5 h-5 theme-muted group-hover:text-amber-500 transition-colors" />
              </div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <Gavel className="w-5 h-5 text-amber-500 shrink-0" />
                <span>{t('Tendering & Multi-Lot Convoys', 'المناقصات والعطاءات والقوافل متعددة الدفعات')}</span>
              </h3>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Role-classified inside your isolated tenant portal: compliant fleet bidding (>= 5 certified trucks gate for UN/NGO tenders), sealed evaluation, and convoy execution.',
                  'مخصصة حسب هوية المؤسسة داخل بوابتك المعزولة: مناقصات الأساطيل المؤهلة (بشرط ≥ 5 شاحنات معتمدة للمنظمات)، التقييم المغلق، وإدارة القوافل.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-bold text-amber-500">
              <span>
                {activeTenantSlug
                  ? t('Open in Tenant Workspace', 'افتح داخل مساحة مؤسستك')
                  : t('Explore Tenant Tendering', 'استكشف المناقصات المؤسسية')}
              </span>
              <span className="font-mono" dir="ltr">
                {activeTenantSlug ? `${activeTenantSlug}.trucker-ye.online` : 'Tenant Workspace'}
              </span>
            </div>
          </Link>
            </Tilt3DCard>
          </SlideIn>

          {/* Enterprise & White-Label Infrastructure Callout (Full-Width Span 3) */}
          <SlideIn direction="perspective-rise" delayMs={100} durationMs={700} className="md:col-span-2 lg:col-span-3">
            <div className="lightable-card rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch group">
            <div className="lg:col-span-7 p-7 sm:p-8 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="font-mono text-xs font-bold text-amber-500">
                  {t('OPTIONAL ENTERPRISE & WHITE-LABEL INFRASTRUCTURE', 'البنية التحتية المؤسسية والهوية الخاصة (اختيارية)')}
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
                    'Deploy branded logistics portals for 3PL networks, humanitarian relief supply chains, port authorities, and Gulf trade groups across Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah & Jebel Ali — complete with ERP-ready US GAAP Trial Balance APIs and isolated tenant databases.',
                    'أطلق بوابة لوجستية بعلامتك التجارية لشبكات 3PL وسلاسل الإمداد الإغاثية والموانئ والمجموعات التجارية عبر عدن والحديدة والمكلا والمخا وجدة والدمام وصلالة وجبل علي مع واجهات US GAAP وقواعد بيانات معزولة.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/enterprise"
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap flex items-center gap-1.5 transition-colors"
                >
                  <span>{t('Explore Enterprise & White-Label', 'استكشف الحلول المؤسسية')}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
                <Link
                  href="/register?role=ngo&plan=FREE_NGO_HUMANITARIAN"
                  className="px-4 py-2.5 rounded-xl border border-sky-500/40 text-sky-400 hover:bg-sky-500/10 font-bold text-xs whitespace-nowrap transition-colors"
                >
                  {t('Register UN / NGO Free ($0)', 'تسجيل منظمة مجاناً ($0)')}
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
          </SlideIn>
        </div>
      </section>

      {/* 3. Instant Corridor & 4-Currency Rate Estimator */}
      <SlideIn direction="blur-rise" durationMs={660}>
        <CorridorRateEstimator />
      </SlideIn>

      {/* 4. Regional Operations Media Gallery */}
      <section className="space-y-6">
        <SlideIn direction="curtain-side">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-500">
              {t('Corridor Operations Gallery', 'معرض عمليات الممرات الإقليمية')}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold">
              {t('Built for Real Ports, Cold Chains & Border Crossings', 'مصمم للموانئ الحقيقية وسلاسل التبريد والمنافذ البرية')}
            </h2>
          </div>
        </SlideIn>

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
          ).map((card, idx) => {
            const galleryDirs: SlideDirection[] = ['flip-3d-y', 'zoom-out-settle', 'flip-3d-x'];
            return (
              <SlideIn key={`${card.slug}-${idx}`} direction={galleryDirs[idx % galleryDirs.length]} delayMs={idx * 100} className="h-full">
                <Tilt3DCard maxTiltDeg={5} className="h-full">
                  <Link
                    href={card.slug}
                    className="lightable-card rounded-2xl overflow-hidden flex flex-col group h-full"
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
                </Tilt3DCard>
              </SlideIn>
            );
          })}
        </div>
      </section>

      {/* 5. Visual 4-Step Operational Workflow */}
      <section className="space-y-6">
        <SlideIn direction="curtain-up">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-500">
              {t('End-to-End Execution', 'آلية العمل الموثقة')}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold">
              {t('From Freight Tender to Balanced US GAAP Settlement', 'من نشر الشحنة وحتى التسوية المحاسبية المتوازنة')}
            </h2>
          </div>
        </SlideIn>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {WORKFLOW_STEPS.map((step, idx) => {
            const stepDirs: SlideDirection[] = ['from-top-left', 'from-bottom', 'from-top', 'from-bottom-right'];
            return (
              <SlideIn key={step.num} direction={stepDirs[idx % stepDirs.length]} delayMs={idx * 85} className="h-full">
                <Tilt3DCard maxTiltDeg={4} className="h-full">
                  <div className="lightable-card rounded-2xl p-6 space-y-3 h-full">
                    <div className="font-mono text-2xl font-extrabold text-amber-500">{step.num}.</div>
                    <h3 className="font-bold text-base">{t(step.titleEn, step.titleAr)}</h3>
                    <p className="text-xs theme-muted leading-relaxed">{t(step.descEn, step.descAr)}</p>
                  </div>
                </Tilt3DCard>
              </SlideIn>
            );
          })}
        </div>
      </section>

      {/* 6. Live Marketplace Preview Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SlideIn direction="from-left" delayMs={40} className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-xl flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-500" />
              <span>{t('Available Trucks', 'الشاحنات المتاحة الآن')}</span>
            </h2>
            <Link href="/market?tab=trucks" className="text-xs font-bold text-amber-500 hover:underline">
              {t('Browse All Trucks', 'عرض جميع الشاحنات')}
            </Link>
          </div>
          {trucks.map((tr) => {
            const priced = formatTruckPrimaryPrice(tr, formatMoney, isAr);
            return (
              <Link
                key={tr.id}
                href={`/${tr.slug}`}
                className="lightable-card rounded-2xl p-4 flex items-center justify-between gap-4 group"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs text-amber-500 font-bold" dir="ltr">
                    {tr.plate ? `${tr.plate} · ` : ''}{tr.type}
                  </div>
                  <div className="font-bold truncate group-hover:text-amber-500 transition-colors">
                    {tr.model}
                  </div>
                  <div className="text-xs theme-muted truncate">
                    {t(tr.corridorLabelEn || tr.city_en || 'Yemen', tr.corridorLabelAr || tr.city_ar || 'اليمن')}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="font-mono font-extrabold text-amber-500 text-sm" dir="ltr">
                    {priced.headline}
                  </div>
                  <div className="text-[11px] theme-muted">{priced.subline || priced.modeLabel}</div>
                </div>
              </Link>
            );
          })}
        </SlideIn>

        <SlideIn direction="from-right" delayMs={120} className="space-y-3">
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
        </SlideIn>
      </section>

      {/* 6B. Live-Synced 4-Currency Subscription Plans */}
      <SlideIn direction="perspective-rise" durationMs={680}>
        <SubscriptionPricingShowcase />
      </SlideIn>

      {/* 6C. Official Android APK & Windows Desktop Downloads */}
      <SlideIn direction="curtain-up" durationMs={640}>
        <AppDownloadSection />
      </SlideIn>

      {/* 7. Bottom Compliance & Conversion Bar */}
      <SlideIn direction="zoom-in" durationMs={660}>
        <Tilt3DCard maxTiltDeg={3}>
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
        </Tilt3DCard>
      </SlideIn>
    </div>
  );
}