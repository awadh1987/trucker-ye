'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileCheck2,
  Gavel,
  HeartHandshake,
  HelpCircle,
  Package,
  Truck,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

export type JourneyPersona = 'shipper' | 'ngo' | 'carrier' | 'customs' | 'enterprise';

interface PersonaStep {
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
}

interface PersonaCta {
  href: string;
  labelEn: string;
  labelAr: string;
  variant: 'primary' | 'secondary' | 'subtle';
}

interface PersonaConfig {
  id: JourneyPersona;
  labelEn: string;
  labelAr: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeEn: string;
  badgeAr: string;
  badgeTone: string;
  summaryEn: string;
  summaryAr: string;
  steps: [PersonaStep, PersonaStep, PersonaStep];
  ctas: PersonaCta[];
}

const PERSONAS: PersonaConfig[] = [
  {
    id: 'shipper',
    labelEn: 'Shipper / Warehouse',
    labelAr: 'شاحن / مستودع / شركة',
    icon: Package,
    badgeEn: '$0 Free Registration · Optional Enterprise WMS',
    badgeAr: 'تسجيل مجاني $0 · ترقية WMS اختيارية',
    badgeTone: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
    summaryEn:
      'Publish commercial, cold-chain, or containerized cargo across all 22 Yemeni governorates, seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali), and land borders with 9 pricing units.',
    summaryAr:
      'انشر الشحنات التجارية والمبردة والحاويات عبر جميع محافظات اليمن الـ22 والموانئ البحرية (عدن، الحديدة، المكلا، المخا، جدة، الدمام، صلالة، جبل علي) والمنافذ البرية وفق 9 وحدات تسعير.',
    steps: [
      {
        titleEn: 'Register Free ($0) & Activate Workspace',
        titleAr: 'سجّل مجاناً ($0) وفعّل مساحتك',
        descEn: 'Create your isolated company/warehouse workspace with zero monthly subscription fees.',
        descAr: 'أنشئ حساب شركتك أو مستودعك المعزول بدون أي اشتراك شهري إلزامي.',
      },
      {
        titleEn: 'Post Load or Rent Vetted Truck (9 Pricing Units)',
        titleAr: 'انشر شحنتك أو استأجر شاحنة موثقة',
        descEn: 'Compare sealed bids or direct rate cards (trip, km, ton, CBM, pallet, container, day) across all ports and borders.',
        descAr: 'قارن العروض التنافسية أو بطاقات الأسعار المباشرة (رحلة، كم، طن، متر مكعب، طبلية، حاوية، يوم) عبر جميع الموانئ والمنافذ.',
      },
      {
        titleEn: 'Track Live GPS, Approve ePOD & سند Settlement',
        titleAr: 'تتبع GPS واعتمد ePOD وسند التسوية',
        descEn: 'Release USD/SAR/YER escrow only after verified delivery proof, weighbridge slips, and سند receipts.',
        descAr: 'حرر الضمان المالي (دولار/سعودي/يمني) فقط بعد توثيق إثبات التسليم الرقمي ePOD وسندات المصاريف.',
      },
    ],
    ctas: [
      {
        href: '/register?role=shipper&plan=FREE_SHIPPER',
        labelEn: 'Register Free ($0)',
        labelAr: 'سجّل مجاناً ($0)',
        variant: 'primary',
      },
      {
        href: '/for-shippers',
        labelEn: 'Explore Procurement & SC',
        labelAr: 'استكشف المشتريات والإمداد',
        variant: 'secondary',
      },
      {
        href: '/market',
        labelEn: 'Explore Live Market',
        labelAr: 'استكشف السوق الحي',
        variant: 'subtle',
      },
    ],
  },
  {
    id: 'ngo',
    labelEn: 'UN / NGO',
    labelAr: 'منظمة أممية / إنسانية',
    icon: HeartHandshake,
    badgeEn: '$0 Free Portal · 0% Aid Commission',
    badgeAr: 'بوابة مجانية $0 · عمولة إغاثة 0%',
    badgeTone: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
    summaryEn:
      'Dedicated humanitarian corridor desk for UN agencies and NGOs with 0% commercial markup, >= 5 certified-truck tender compliance gate, donor/cluster/LTA tracking, and customs exemptions.',
    summaryAr:
      'منصة إغاثية مخصصة للوكالات الأممية والمنظمات الإنسانية بعمولة تجارية 0%، وبوابة مناقصات تشترط ≥ 5 شاحنات معتمدة، مع إدارة المانحين والقطاعات والإعفاءات الجمركية.',
    steps: [
      {
        titleEn: 'Register UN / NGO Account Free ($0)',
        titleAr: 'تسجيل منظمة UN / NGO مجاناً ($0)',
        descEn: 'Unlock your sovereign tenant workspace with integrated NGO convoys and multi-lot tendering at 0% aid commission.',
        descAr: 'افتح مساحة منظمتك المعزولة مع القوافل والمناقصات المدمجة بعمولة 0% على شحنات الإغاثة مع خيار الترقية المؤسسية عند الحاجة.',
      },
      {
        titleEn: 'Launch Convoys or Multi-Lot Tenders (>= 5 Trucks)',
        titleAr: 'أطلق القوافل أو المناقصات (≥ 5 شاحنات)',
        descEn: 'Attach donor, grant, FSAC/WHO/WASH cluster tags, customs exemptions, and pre-qualified fleet gates.',
        descAr: 'أرفق بيانات المانح والمنحة والقطاع (FSAC/WHO/WASH) والإعفاءات الجمركية ومعايير تأهيل الأساطيل.',
      },
      {
        titleEn: 'Audit Cold-Chain Telemetry, ePOD & سند Bundles',
        titleAr: 'دقّق التبريد و ePOD وحزم السندات',
        descEn: 'Monitor +2°C/+8°C cold-chain and convoy GPS across all 22 governorates and export donor-ready audit packs.',
        descAr: 'راقب التبريد وتتبع القوافل عبر المحافظات الـ22 وصدّر حزم إثبات التسليم والسندات الجاهزة للمانحين.',
      },
    ],
    ctas: [
      {
        href: '/register?role=ngo&plan=FREE_NGO_HUMANITARIAN',
        labelEn: 'Register UN / NGO Free ($0)',
        labelAr: 'تسجيل منظمة مجاناً ($0)',
        variant: 'primary',
      },
      {
        href: '/enterprise',
        labelEn: 'Multi-Lot Convoys & Tenders',
        labelAr: 'المناقصات والقوافل المؤسسية',
        variant: 'secondary',
      },
      {
        href: '/ngo-portal',
        labelEn: 'Open UN / NGO Portal',
        labelAr: 'افتح بوابة الإغاثة',
        variant: 'subtle',
      },
    ],
  },
  {
    id: 'carrier',
    labelEn: 'Carrier / Fleet',
    labelAr: 'ناقل / مالك أسطول',
    icon: Truck,
    badgeEn: '$0 Free Starter · Up to 40% Fuel Advance',
    badgeAr: 'بداية مجانية $0 · سلفة وقود حتى 40%',
    badgeTone: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
    summaryEn:
      'Keep axles loaded across all Yemen & GCC highways, seaports, and border crossings with multi-model rate cards, optional 24h standby billing, offline field app, and سند expense reimbursement.',
    summaryAr:
      'حافظ على تشغيل شاحناتك عبر جميع طرق وموانئ ومنافذ اليمن والخليج مع بطاقات أسعار متعددة النماذج ورسوم انتظار 24 ساعة اختيارية وتطبيق ميداني بدون إنترنت وتعويض مصاريف السند.',
    steps: [
      {
        titleEn: 'Register Fleet & Set Multi-Model Rate Cards',
        titleAr: 'سجّل الأسطول واضبط بطاقات الأسعار',
        descEn: 'Publish trucks with 9 pricing models, optional 24h standby/demurrage rates, and corridor availability.',
        descAr: 'أدرج شاحناتك بـ 9 نماذج تسعير مع رسوم الانتظار اليومي (24 ساعة) الاختيارية وجاهزية الممرات.',
      },
      {
        titleEn: 'Bid on Escrow Loads & Multi-Lot Tenders',
        titleAr: 'زايد على الشحنات والمناقصات المضمونة',
        descEn: 'Access escrow-backed commercial freight, direct rentals, and qualified UN/NGO multi-truck tenders.',
        descAr: 'احصل على شحنات مضمونة مالياً وطلبات استئجار مباشر ومناقصات القوافل المؤهلة للأساطيل.',
      },
      {
        titleEn: 'Capture Offline ePOD, سند Expenses & QuickPay',
        titleAr: 'وثّق ePOD والسندات دون إنترنت واستلم مستحقاتك',
        descEn: 'Log border receipts, tolls, and signatures offline across Al-Wadeeah, Shahn, Sarfait, Al-Tuwal & Al-Batha and settle fast.',
        descAr: 'سجّل سندات المصاريف وتوقيع الاستلام دون إنترنت عبر الوديعة وشحن وصرفيت والطوال والبطحاء واستلم التسوية بسرعة.',
      },
    ],
    ctas: [
      {
        href: '/register?role=carrier',
        labelEn: 'Register Fleet Free ($0)',
        labelAr: 'سجّل أسطولك مجاناً ($0)',
        variant: 'primary',
      },
      {
        href: '/truck-portal',
        labelEn: 'Open Trucker Portal',
        labelAr: 'افتح بوابة الناقل',
        variant: 'secondary',
      },
      {
        href: '/market?tab=loads',
        labelEn: 'Explore Live Market',
        labelAr: 'تصفح الشحنات الحية',
        variant: 'subtle',
      },
    ],
  },
  {
    id: 'customs',
    labelEn: 'Customs Broker',
    labelAr: 'مخلّص جمركي مرخص',
    icon: FileCheck2,
    badgeEn: '$0 Free Broker Desk · Yemen & GCC',
    badgeAr: 'مكتب تخليص مجاني $0 · اليمن والخليج',
    badgeTone: 'border-violet-500/40 bg-violet-500/10 text-violet-400',
    summaryEn:
      'Licensed CUSTOMS_BROKER workspace covering Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali, Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, and Al-Batha with ACD, HS codes, and exemptions.',
    summaryAr:
      'بوابة المخلّصين الجمركيين المرخصين (CUSTOMS_BROKER) عبر موانئ عدن والحديدة والمكلا والمخا وجدة والدمام وصلالة وجبل علي ومنافذ الوديعة وشحن وصرفيت والطوال والبطحاء مع ACD ورموز HS والإعفاءات.',
    steps: [
      {
        titleEn: 'Register Licensed CUSTOMS_BROKER Profile ($0)',
        titleAr: 'سجّل مكتب التخليص الجمركي مجاناً ($0)',
        descEn: 'Verify broker license and list covered seaports, dry ports, and Yemen/GCC land border crossings.',
        descAr: 'وثّق رخصة التخليص وحدد الموانئ البحرية والجافة والمنافذ البرية التي تغطيها في اليمن والخليج.',
      },
      {
        titleEn: 'Process Client Declaration Queue, ACD & HS Codes',
        titleAr: 'عالج قائمة البيانات الجمركية و ACD و HS',
        descEn: 'Manage shipper & NGO customs declarations, tariff classification, ACD filings, and duty exemptions.',
        descAr: 'أدر معاملات الشاحنين والمنظمات، رموز HS، إقرارات الشحن المسبق ACD، وإعفاءات الرسوم الجمركية.',
      },
      {
        titleEn: 'Release Cleared Cargo & Settle سند Fees',
        titleAr: 'أصدر إذن الإفراج وسوِّ رسوم السند',
        descEn: 'Hand off gate-released loads to assigned carriers with auditable customs receipts and multi-currency billing.',
        descAr: 'سلّم إذن الإفراج مباشرة للناقل المعيّن مع سندات رسوم جمركية مدققة وفوترة متعددة العملات.',
      },
    ],
    ctas: [
      {
        href: '/register?role=customs_broker',
        labelEn: 'Register Customs Broker ($0)',
        labelAr: 'تسجيل مخلّص جمركي ($0)',
        variant: 'primary',
      },
      {
        href: '/customs-portal',
        labelEn: 'Open Customs Portal',
        labelAr: 'افتح بوابة التخليص الجمركي',
        variant: 'secondary',
      },
      {
        href: '/market',
        labelEn: 'Explore Live Market',
        labelAr: 'استكشف السوق الحي',
        variant: 'subtle',
      },
    ],
  },
  {
    id: 'enterprise',
    labelEn: '3PL / Enterprise',
    labelAr: 'مشغّل 3PL / مؤسسة',
    icon: Building2,
    badgeEn: 'Free Base + Optional Enterprise & White-Label',
    badgeAr: 'أساس مجاني + ترقية مؤسسية وهوية خاصة اختيارية',
    badgeTone: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
    summaryEn:
      'End-to-end procurement, supply chain, multi-lot tendering, customs orchestration, and hybrid Carrier + Shipper control towers with US GAAP multi-currency accounting and isolated tenant databases.',
    summaryAr:
      'إدارة متكاملة للمشتريات وسلاسل الإمداد والمناقصات متعددة الدفعات والتخليص الجمركي وأبراج تحكم هجينة (ناقل + شاحن) مع محاسبة US GAAP متعددة العملات وقواعد بيانات معزولة.',
    steps: [
      {
        titleEn: 'Activate Hybrid 3PL / Enterprise Workspace',
        titleAr: 'فعّل مساحة 3PL والمؤسسة الهجينة',
        descEn: 'Start free with an isolated PostgreSQL DB or upgrade optionally to White-Label custom domain + ERP APIs.',
        descAr: 'ابدأ مجاناً بقاعدة بيانات معزولة أو قم بالترقية الاختيارية لنطاق مخصص وهوية خاصة وواجهات ERP.',
      },
      {
        titleEn: 'Run PR → RFQ/Bid → PO → Customs → GRN',
        titleAr: 'نفّذ دورة PR ← RFQ ← PO ← الجمارك ← GRN',
        descEn: 'Unify procurement requisitions, multi-lot tenders, customs clearance, and warehouse receiving in one pipeline.',
        descAr: 'وحّد طلبات الشراء والمناقصات متعددة الدفعات والتخليص الجمركي واستلام المستودعات في مسار واحد.',
      },
      {
        titleEn: 'Close Proof, سند Expenses & US GAAP Ledger',
        titleAr: 'أغلق الإثباتات وسندات المصاريف ودفتر US GAAP',
        descEn: 'Reconcile multi-currency escrow, carrier payouts, and trial balances across all Yemen & GCC corridors.',
        descAr: 'سوِّ الضمان المالي ومستحقات الناقلين وميزان المراجعة متعدد العملات عبر جميع ممرات اليمن والخليج.',
      },
    ],
    ctas: [
      {
        href: '/register',
        labelEn: 'Activate Tenant Workspace',
        labelAr: 'فعّل مساحة مؤسستك',
        variant: 'primary',
      },
      {
        href: '/for-shippers',
        labelEn: 'Procurement & Supply Chain',
        labelAr: 'المشتريات وسلسلة الإمداد',
        variant: 'secondary',
      },
      {
        href: '/enterprise#subscription-plans',
        labelEn: 'Compare Enterprise Plans',
        labelAr: 'مقارنة الباقات المؤسسية',
        variant: 'subtle',
      },
    ],
  },
];

interface SelfGuidedJourneyBarProps {
  defaultPersona?: JourneyPersona;
  compact?: boolean;
}

export function SelfGuidedJourneyBar({
  defaultPersona = 'shipper',
  compact = false,
}: SelfGuidedJourneyBarProps) {
  const { t } = useTrucker();
  const [selectedId, setSelectedId] = useState<JourneyPersona>(defaultPersona);

  const activePersona = PERSONAS.find((p) => p.id === selectedId) || PERSONAS[0];
  const ActiveIcon = activePersona.icon;

  return (
    <section
      aria-label={t('Self-Guided Onboarding Journey', 'دليل البدء الذاتي حسب الدور')}
      data-testid="self-guided-journey-bar"
      className={`lightable-card rounded-3xl border border-amber-500/30 ${
        compact ? 'p-5 sm:p-6 space-y-5' : 'p-6 sm:p-8 space-y-6'
      }`}
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-500">
            <Compass className="w-4 h-4 shrink-0" />
            <span>
              {t(
                'SELF-GUIDED JOURNEY · ALL 22 GOVERNORATES, YEMEN & GCC PORTS & BORDERS',
                'دليل البدء التفاعلي · جميع المحافظات الـ22 وموانئ ومنافذ اليمن والخليج'
              )}
            </span>
          </div>
          <h2 className={compact ? 'text-xl sm:text-2xl font-extrabold' : 'text-2xl sm:text-3xl font-extrabold'}>
            {t(
              'Choose Your Role to See Your Exact Path from Signup to Settlement',
              'اختر دورك لمعرفة مسارك المباشر من التسجيل حتى التسوية وإثبات التسليم'
            )}
          </h2>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold whitespace-nowrap self-start lg:self-auto ${activePersona.badgeTone}`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{t(activePersona.badgeEn, activePersona.badgeAr)}</span>
        </div>
      </div>

      {/* Interactive 5-Persona Selector */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('Select your role', 'اختر دورك')}>
        {PERSONAS.map((persona) => {
          const Icon = persona.icon;
          const isSelected = persona.id === activePersona.id;
          return (
            <button
              key={persona.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedId(persona.id)}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'border theme-surface theme-muted hover:text-[var(--text-primary)] hover:border-amber-500/50'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{t(persona.labelEn, persona.labelAr)}</span>
            </button>
          );
        })}
      </div>

      {/* Active Persona Brief + 3 Numbered Steps */}
      <div className="space-y-4">
        <div className="flex items-start gap-3 text-sm theme-muted leading-relaxed">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
            <ActiveIcon className="w-4 h-4" />
          </div>
          <p>{t(activePersona.summaryEn, activePersona.summaryAr)}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {activePersona.steps.map((step, idx) => (
            <div
              key={step.titleEn}
              className="rounded-2xl border theme-surface p-4 space-y-2 flex flex-col justify-between"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-amber-500/15 text-amber-500 font-mono text-xs font-extrabold inline-flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <h3 className="text-sm font-extrabold leading-snug">
                    {t(step.titleEn, step.titleAr)}
                  </h3>
                </div>
                <p className="text-xs theme-muted leading-relaxed">
                  {t(step.descEn, step.descAr)}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Direct Action CTAs */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {activePersona.ctas.map((cta) => {
            if (cta.variant === 'primary') {
              return (
                <Link
                  key={cta.href}
                  href={cta.href}
                  prefetch={false}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                >
                  <span>{t(cta.labelEn, cta.labelAr)}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
              );
            }
            if (cta.variant === 'secondary') {
              return (
                <Link
                  key={cta.href}
                  href={cta.href}
                  prefetch={false}
                  className="px-4 py-2.5 rounded-xl border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                >
                  <span>{t(cta.labelEn, cta.labelAr)}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
              );
            }
            return (
              <Link
                key={cta.href}
                href={cta.href}
                prefetch={false}
                className="px-4 py-2.5 rounded-xl border theme-surface hover:border-amber-500/60 text-xs font-bold whitespace-nowrap transition-colors"
              >
                {t(cta.labelEn, cta.labelAr)}
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}

interface PortalGuideSpec {
  titleEn: string;
  titleAr: string;
  stepsEn: [string, string, string];
  stepsAr: [string, string, string];
  quickLink?: { href: string; labelEn: string; labelAr: string };
}

const PORTAL_GUIDES: Record<string, PortalGuideSpec> = {
  'shipper-portal': {
    titleEn: 'How the Shipper & Warehouse Workspace Works',
    titleAr: 'كيف تعمل بوابة الشاحنين والمستودعات',
    stepsEn: [
      'Publish a shipment or pick a ready truck using any of the 9 pricing units across Yemen & GCC.',
      'Compare bids, assign a licensed customs broker if cross-border, and fund USD/SAR/YER escrow.',
      'Track live GPS, confirm ePOD & سند expense receipts, and download GAAP invoices.',
    ],
    stepsAr: [
      'انشر شحنة جديدة أو اختر شاحنة جاهزة بأي من وحدات التسعير الـ9 عبر اليمن والخليج.',
      'قارن العروض، وعيّن مخلّصاً جمركياً عند العبور الحدودي، وموّل الضمان المالي.',
      'تابع التتبع الحي واعتمد إثبات التسليم ePOD وسندات المصاريف وحمّل الفواتير.',
    ],
    quickLink: { href: '/for-shippers', labelEn: 'Tenant Procurement & SC', labelAr: 'المشتريات والإمداد' },
  },
  'ngo-portal': {
    titleEn: 'How the UN & Humanitarian NGO Portal Works ($0 · 0% Aid Fee)',
    titleAr: 'كيف تعمل بوابة المنظمات الأممية والإنسانية ($0 · عمولة 0%)',
    stepsEn: [
      'Create aid shipments or convoys tagged with donor, grant, cluster (FSAC/WHO/WASH/NFI), and exemptions.',
      'Publish multi-truck tenders requiring >= 5 certified vehicles or dispatch pre-vetted fleets directly.',
      'Monitor cold-chain/convoy GPS across all 22 governorates and export ePOD + سند audit bundles.',
    ],
    stepsAr: [
      'أنشئ شحنات أو قوافل إغاثة مع توثيق المانح والمنحة والقطاع (FSAC/WHO/WASH/NFI) والإعفاءات.',
      'اطرح مناقصات متعددة الشاحنات (بشرط ≥ 5 شاحنات معتمدة) أو وجّه الأساطيل المؤهلة مباشرة.',
      'راقب التبريد وتتبع القوافل عبر المحافظات الـ22 وصدّر حزم التدقيق (ePOD + سند).',
    ],
    quickLink: { href: '/enterprise', labelEn: 'Tenant Tendering Suite', labelAr: 'منظومة المناقصات' },
  },
  'customs-portal': {
    titleEn: 'How the Yemen & GCC Customs Clearance Portal Works',
    titleAr: 'كيف تعمل بوابة التخليص الجمركي لليمن والخليج',
    stepsEn: [
      'Review incoming client & NGO declarations across Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali & land borders.',
      'Verify HS codes, ACD numbers, commercial invoices, tariffs, and humanitarian duty exemptions.',
      'Issue clearance release to linked carriers and settle customs disbursements with سند proof.',
    ],
    stepsAr: [
      'راجع قائمة معاملات العملاء والمنظمات عبر موانئ عدن والحديدة والمكلا والمخا وجدة والدمام وصلالة وجبل علي والمنافذ البرية.',
      'دقّق رموز HS وأرقام ACD والفواتير التجارية والتعرفة وإعفاءات الإغاثة الجمركية.',
      'أصدر إذن الإفراج للناقل المرتبط وسوِّ الرسوم الجمركية بسندات موثّقة.',
    ],
  },
  'procurement-portal': {
    titleEn: 'How End-to-End Procurement & Supply Chain Works',
    titleAr: 'كيف تعمل دورة المشتريات وسلسلة الإمداد المتكاملة',
    stepsEn: [
      'Raise a Purchase Requisition (PR) and invite verified suppliers/carriers for RFQ & sealed bids.',
      'Award Purchase Orders (PO), link customs clearance, and track inbound delivery to Goods Receipt (GRN).',
      'Match 3-way proof (PO + GRN + ePOD) and close سند expense & multi-currency financial settlement.',
    ],
    stepsAr: [
      'أنشئ طلب شراء (PR) وادعُ الموردين والناقلين المعتمدين لتقديم عروض الأسعار (RFQ).',
      'أصدر أمر الشراء (PO) واربطه بالتخليص الجمركي وتابع التوريد حتى سند الاستلام المخزني (GRN).',
      'طابق المستندات الثلاثية (PO + GRN + ePOD) وأغلق سندات المصاريف والتسوية المالية.',
    ],
    quickLink: { href: '/enterprise', labelEn: 'Multi-Lot Tenders', labelAr: 'المناقصات متعددة الدفعات' },
  },
  'tenders-portal': {
    titleEn: 'How Tendering & Multi-Lot Convoys Work',
    titleAr: 'كيف تعمل بوابة المناقصات والقوافل متعددة الدفعات',
    stepsEn: [
      'Publish single-lot or multi-lot tenders with fleet compliance gates (e.g. >= 5 certified trucks for UN/NGO tenders).',
      'Evaluate carrier technical & commercial bids transparently across corridors, equipment, and 9 rate units.',
      'Award winning lots directly into active shipments with escrow protection, live GPS, and سند settlement.',
    ],
    stepsAr: [
      'انشر مناقصات بدفعة واحدة أو عدة دفعات مع شروط تأهيل الأساطيل (مثل ≥ 5 شاحنات معتمدة للمنظمات).',
      'قيّم العروض الفنية والمالية للناقلين بشفافية عبر الممرات والمعدات ووحدات التسعير الـ9.',
      'رسِّ الدفعات الفائزة مباشرة إلى شحنات نشطة بضمان مالي وتتبع حي وتسوية بالسندات.',
    ],
  },
  'truck-portal': {
    titleEn: 'How the Carrier, Fleet & Driver Portal Works',
    titleAr: 'كيف تعمل بوابة الناقلين والأساطيل والسائقين',
    stepsEn: [
      'Add vehicles, configure multi-model rate cards + optional 24h standby rates, and toggle live availability.',
      'Bid on escrow-funded loads or qualified multi-lot tenders across all Yemen & GCC ports and borders.',
      'Unlock up to 40% fuel advance, submit offline ePOD & سند expense receipts, and request QuickPay.',
    ],
    stepsAr: [
      'أضف شاحناتك واضبط بطاقات الأسعار متعددة النماذج ورسوم الانتظار 24 ساعة الاختيارية وفعّل الجاهزية.',
      'زايد على الشحنات المضمونة أو المناقصات المؤهلة عبر جميع موانئ ومنافذ اليمن والخليج.',
      'احصل على سلفة وقود حتى 40% وارفع إثبات التسليم ePOD وسندات المصاريف واطلب السداد السريع.',
    ],
    quickLink: { href: '/market?tab=loads', labelEn: 'Browse Open Loads', labelAr: 'تصفح الشحنات المفتوحة' },
  },
  'truck-admin': {
    titleEn: 'How Fleet Administration Works',
    titleAr: 'كيف تعمل إدارة الأسطول والحوكمة',
    stepsEn: [
      'Verify driver licenses, GCC border permits, technical inspections, and vehicle readiness.',
      'Monitor fleet utilization, corridor dispatch assignments, and fuel advance / QuickPay balances.',
      'Audit completed ePODs, سند expense reimbursements, and multi-currency payouts.',
    ],
    stepsAr: [
      'دقّق رخص السائقين وتصاريح العبور الخليجية والفحص الفني وجاهزية الشاحنات.',
      'راقب تشغيل الأسطول وتوزيع الرحلات وأرصدة سلف الوقود والسداد السريع.',
      'راجع إثباتات التسليم المكتملة وتعويضات سندات المصاريف والمدفوعات متعددة العملات.',
    ],
  },
  'shipper-admin': {
    titleEn: 'How Shipper & Enterprise Administration Works',
    titleAr: 'كيف تعمل إدارة الشاحنين والمؤسسة',
    stepsEn: [
      'Configure warehouse hubs, approved carriers, team RBAC roles, and tenant branding.',
      'Oversee active shipments, procurement POs, customs clearances, and escrow balances.',
      'Export US GAAP trial balances, shipment audit trails, and multi-currency financial reports.',
    ],
    stepsAr: [
      'اضبط المستودعات والناقلين المعتمدين وصلاحيات الفريق والهوية المؤسسية.',
      'أشرف على الشحنات النشطة وأوامر الشراء والتخليص الجمركي وأرصدة الضمان المالي.',
      'صدّر ميزان المراجعة US GAAP وسجلات التدقيق والتقارير المالية متعددة العملات.',
    ],
  },
};

export function PortalStepGuideBanner({ portalId }: { portalId: string }) {
  const { t } = useTrucker();
  const guide = PORTAL_GUIDES[portalId];
  const storageKey = `trucker_portal_guide_hidden_${portalId}`;
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage.getItem(storageKey) === '1') {
        setHidden(true);
      }
    } catch {}
  }, [storageKey]);

  if (!guide) return null;

  const toggleHidden = (next: boolean) => {
    setHidden(next);
    try {
      if (typeof window !== 'undefined') {
        if (next) window.localStorage.setItem(storageKey, '1');
        else window.localStorage.removeItem(storageKey);
      }
    } catch {}
  };

  if (hidden) {
    return (
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          onClick={() => toggleHidden(false)}
          className="px-3 py-1.5 rounded-xl border theme-surface text-[11px] font-bold theme-muted hover:text-amber-500 hover:border-amber-500/50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <HelpCircle className="w-3.5 h-3.5 text-amber-500" />
          <span>{t('Show Workspace Guide (3 Steps)', 'إظهار دليل استخدام البوابة (3 خطوات)')}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="portal-step-guide-banner"
      className="mb-5 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-extrabold text-amber-500">
          <ClipboardList className="w-4 h-4 shrink-0" />
          <span>{t(guide.titleEn, guide.titleAr)}</span>
        </div>
        <div className="flex items-center gap-2">
          {guide.quickLink && (
            <Link
              href={guide.quickLink.href}
              className="px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] font-bold text-amber-400 hover:bg-amber-500/20 inline-flex items-center gap-1 transition-colors"
            >
              <Gavel className="w-3 h-3 shrink-0" />
              <span>{t(guide.quickLink.labelEn, guide.quickLink.labelAr)}</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => toggleHidden(true)}
            aria-label={t('Hide guide', 'إخفاء الدليل')}
            className="p-1 rounded-lg border theme-surface theme-muted hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
        {guide.stepsEn.map((stepEn, idx) => (
          <div
            key={stepEn}
            className="rounded-xl border theme-surface px-3 py-2.5 flex items-start gap-2.5"
          >
            <span className="w-5 h-5 rounded-md bg-amber-500/15 text-amber-500 font-mono text-[11px] font-extrabold inline-flex items-center justify-center shrink-0 mt-0.5">
              {idx + 1}
            </span>
            <span className="theme-muted leading-relaxed">
              {t(stepEn, guide.stepsAr[idx])}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
