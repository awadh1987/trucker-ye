'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bot,
  Building2,
  CheckCircle2,
  Database,
  Globe2,
  HeartHandshake,
  Layers,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import type { EnterprisePartnerLead } from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { MediaFrame } from './MediaFrame';
import { SubscriptionPricingShowcase } from './SubscriptionPricingShowcase';
import { TenantIsolationConfigPanel } from './TenantIsolationConfigPanel';
import { SelfGuidedJourneyBar } from './SelfGuidedJourneyBar';

export function EnterpriseLanding() {
  const { t, apiBase, user } = useTrucker();
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [partnerType, setPartnerType] =
    useState<EnterprisePartnerLead['partnerType']>('WHITE_LABEL');
  const [monthlyLoadsVolume, setMonthlyLoadsVolume] = useState('200-1000');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedLead, setSubmittedLead] = useState<EnterprisePartnerLead | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await fetch(`${apiBase}/v2/partners/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: companyName,
          contact_name: contactName,
          email,
          phone,
          partner_type: partnerType,
          monthly_loads_volume: monthlyLoadsVolume,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          data?.detail ||
            t(
              'Please verify all required partner inquiry fields.',
              'يرجى التحقق من صحة جميع الحقول المطلوبة.'
            )
        );
      } else {
        setSubmittedLead(data as EnterprisePartnerLead);
      }
    } catch {
      setErrorMsg(
        t('Network error submitting inquiry. Please try again.', 'حدث خطأ في الاتصال. يرجى المحاولة مرة أخرى.')
      );
    } finally {
      setSubmitting(false);
    }
  }

  const architecturePillars = [
    {
      icon: Layers,
      titleEn: 'White-Label Branded Marketplaces',
      titleAr: 'منصات شحن بعلامتك التجارية الخاصة',
      descEn:
        'Deploy custom domain portals, dynamic tenant slugs (`/[slug]`), bilingual Arabic/English UX, and branded public directories on top of Trucker OS.',
      descAr:
        'أطلق بوابات لوجستية بنطاقك الخاص وروابط مخصصة لكل شركة وواجهة عربية وإنجليزية كاملة على البنية التحتية لـ Trucker OS.',
    },
    {
      icon: Building2,
      titleEn: 'Dual-Role Hybrid Tenants (Carrier + Shipper)',
      titleAr: 'كيانات هجينة مزدوجة (ناقل + شاحن)',
      descEn:
        '3PLs and large conglomerates both own trucks and subcontract overflow loads. One unified tenant identity handles both sides with strict accounting segregation.',
      descAr:
        'تتيح للشركات الكبرى ومشغلي 3PL إدارة أساطيلهم الخاصة وطرح الشحنات الفائضة في السوق من حساب مؤسسي واحد مع فصل محاسبي صارم.',
    },
    {
      icon: Scale,
      titleEn: 'US GAAP Double-Entry Ledger API',
      titleAr: 'واجهة دفتر أستاذ مزدوج متوافقة مع US GAAP',
      descEn:
        'Every escrow deposit, 40% fuel advance, 2.5% QuickPay fee, and multi-currency conversion (USD, SAR, YER Aden, YER Sana’a) posts immutable integer-cent journal entries.',
      descAr:
        'كل إيداع ضمان وسلفة وقود ورسوم سداد سريع وتحويل عملة يُسجّل بقيود محاسبية مزدوجة متوازنة وغير قابلة للتلاعب بالسنت الصحيح.',
    },
    {
      icon: Database,
      titleEn: 'PostGIS Geofencing, WMS & Offline Mobile SDK',
      titleAr: 'PostGIS وإدارة المستودعات وتطبيق ميداني بدون إنترنت',
      descEn:
        'Real-time spatial corridor search, multi-UOM warehouse barcode receiving (EA/BOX/CASE/PALLET), and SQLite offline telemetry sync.',
      descAr:
        'بحث جغرافي فوري عبر الممرات، واستلام باركود متعدد الوحدات في المستودعات، ومزامنة ميدانية للتتبع وإثبات التسليم دون اتصال.',
    },
    {
      icon: Bot,
      titleEn: 'Bilingual AI Dispatch & Customs Agents',
      titleAr: 'وكلاء ذكاء اصطناعي للإرسال والجمارك',
      descEn:
        'Automated Arabic/English dispatch matching, customs document pre-checks (ACD, HS codes, exemptions) across all Yemen & GCC seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali) and borders (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha), and predictive corridor pricing.',
      descAr:
        'مطابقة آلية للشحنات باللغتين العربية والإنجليزية، ومراجعة مستندات الجمارك (ACD ورموز HS والإعفاءات) عبر كافة الموانئ اليمنية والخليجية ومنافذ الوديعة وشحن وصرفيت والطوال والبطحاء، وتسعير تنبؤي للممرات.',
    },
    {
      icon: ShieldCheck,
      titleEn: 'Enterprise RBAC, 2FA & Audit Governance',
      titleAr: 'صلاحيات مؤسسية ومصادقة ثنائية وسجلات تدقيق',
      descEn:
        'Fine-grained permissions across Super Admin, Finance Controllers, Dispatchers, Warehouse Managers, and External Auditors.',
      descAr:
        'صلاحيات دقيقة تشمل الإدارة العليا والمراقبين الماليين ومنسقي الإرسال ومديري المستودعات والمدققين الخارجيين.',
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-16">
      {/* Enterprise Hero */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div className="text-xs font-semibold text-amber-500 tracking-wide">
            {t('WHITE-LABEL & ENTERPRISE PARTNERS', 'بوابة الشركاء والمؤسسات والحلول الخاصة')}
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold leading-[1.12] tracking-tight">
            {t(
              'Logistics Infrastructure Built for 3PLs, Port Operators & Humanitarian Corridors.',
              'بنية لوجستية متكاملة لمشغلي 3PL والموانئ والممرات التجارية والإغاثية.'
            )}
          </h1>
          <p className="text-base theme-muted leading-relaxed">
            {t(
              'Launch a branded freight exchange or connect your ERP directly to Trucker OS. Unify fleet dispatch, warehouse WMS, dual-zone YER/SAR/USD treasury controls, and verifiable escrow settlement.',
              'أطلق منصة شحن بعلامتك التجارية أو اربط نظام ERP الخاص بك مباشرة بـ Trucker OS لتوحيد إدارة الأساطيل والمستودعات وخزينة العملات المتعددة والضمان المالي.'
            )}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href="#partner-inquiry"
              className="px-6 py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm whitespace-nowrap flex items-center gap-2 transition-colors"
            >
              <Globe2 className="w-4 h-4 shrink-0" />
              <span>{t('Request Enterprise Architecture Demo', 'اطلب عرضاً معمارياً للمؤسسات')}</span>
              <ArrowRight className="w-4 h-4 rtl:rotate-180" />
            </a>
            <a
              href="#subscription-plans"
              className="px-5 py-3.5 rounded-xl border theme-surface text-sm font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
            >
              {t('Compare Subscription Tiers', 'مقارنة باقات الاشتراك')}
            </a>
          </div>
        </div>

        <div className="lg:col-span-6">
          <MediaFrame
            src="/images/media_control_tower_dispatch.jpg"
            alt={t('Enterprise logistics control tower and multi-corridor dispatch room', 'غرفة التحكم اللوجستية المركزية')}
            aspectClassName="aspect-[16/10]"
            className="rounded-3xl border border-[var(--border-subtle)] shadow-2xl"
          >
            <div className="space-y-1">
              <div className="text-xs font-mono text-amber-300">
                {t('MULTI-TENANT CONTROL TOWER', 'برج تحكم متعدد المؤسسات')}
              </div>
              <div className="text-lg font-bold">
                {t('TMS + WMS + US GAAP Escrow Ledger', 'إدارة نقل + مستودعات + دفتر أستاذ مزدوج')}
              </div>
            </div>
          </MediaFrame>
        </div>
      </section>

      {/* Self-Guided Role & Enterprise Onboarding Journey */}
      <SelfGuidedJourneyBar defaultPersona="enterprise" compact />

      {/* Architecture Capabilities Grid */}
      <section className="space-y-6">
        <div className="max-w-2xl space-y-2">
          <div className="text-xs font-semibold text-amber-500">
            {t('ENTERPRISE PLATFORM CAPABILITIES', 'قدرات المنصة المؤسسية')}
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold">
            {t('Engineered for High-Trust Regional Scale', 'مصممة للتوسع الإقليمي بأعلى معايير الموثوقية')}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {architecturePillars.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.titleEn} className="lightable-card rounded-2xl p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-base">{t(item.titleEn, item.titleAr)}</h3>
                <p className="text-xs theme-muted leading-relaxed">{t(item.descEn, item.descAr)}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Dedicated UN & NGO Humanitarian Free Base + Optional Upgrade Highlight */}
      <section className="lightable-card rounded-3xl p-6 sm:p-8 border border-sky-500/40 bg-sky-500/5 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2.5 max-w-3xl">
          <div className="inline-flex items-center gap-2 text-xs font-mono font-bold text-sky-400">
            <HeartHandshake className="w-4 h-4 shrink-0" />
            <span>
              {t(
                'FREE BASE ($0) FOR SHIPPERS, WAREHOUSES, COMPANIES & UN / NGOs',
                'وصول أساسي مجاني ($0) للشاحنين والمستودعات والشركات والمنظمات الأممية والإنسانية'
              )}
            </span>
          </div>
          <h2 className="text-2xl font-extrabold">
            {t(
              'UN Agencies & Humanitarian NGOs Operate at $0 Base + 0% Commercial Platform Fee',
              'الوكالات الأممية والمنظمات الإنسانية تعمل مجاناً ($0) وبعمولة منصة تجارية 0%'
            )}
          </h2>
          <p className="text-sm theme-muted leading-relaxed">
            {t(
              'Every shipper, warehouse (WH), company, UN agency, and NGO gets free registration, an isolated PostgreSQL DB (trucker_tenant_<slug>), and standalone branded home page. UN & NGOs also unlock the dedicated /ngo-portal for FSAC, WHO/UNICEF cold-chain, WASH & NFI convoys. Paid enterprise plans (SHIPPER_ENTERPRISE & NGO_ENTERPRISE_UPGRADE) are strictly optional upgrades for multi-WH WMS, custom domain + TLS, and ERP webhooks.',
              'يحصل كل شاحن ومستودع وشركة ومنظمة أممية وإنسانية على تسجيل مجاني وقاعدة بيانات PostgreSQL معزولة وصفحة مستقلة بهويته. كما تحصل المنظمات على بوابة /ngo-portal المستقلة بعمولة 0%، وتبقى الباقات المدفوعة ترقيات اختيارية بالكامل.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <Link
            href="/register?role=ngo&plan=FREE_NGO_HUMANITARIAN"
            className="px-5 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <HeartHandshake className="w-4 h-4 shrink-0" />
            <span>{t('Register UN / NGO Free ($0)', 'تسجيل منظمة مجاناً ($0)')}</span>
          </Link>
          <Link
            href="/register?role=shipper&plan=FREE_SHIPPER"
            className="px-5 py-3 rounded-xl border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-extrabold text-xs whitespace-nowrap"
          >
            {t('Register Shipper / WH Free ($0)', 'تسجيل شاحن / مستودع مجاناً ($0)')}
          </Link>
        </div>
      </section>

      {/* Live-Synced Enterprise & White-Label Subscription Plans */}
      <SubscriptionPricingShowcase defaultCategory="ALL" />

      {/* Deployment Tiers */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {[
          {
            tierEn: 'Enterprise Shipper / NGO',
            tierAr: 'مؤسسة شحن كبرى / منظمة إغاثية',
            subtitleEn: 'Dedicated capacity & audited escrow',
            subtitleAr: 'سعة نقل مخصصة وضمان مالي مدقق',
            pointsEn: [
              'Private carrier pool + public overflow board',
              'Dual-zone YER Aden / Sana’a & USD reporting',
              'Full ePOD chain of custody & barcode WMS',
            ],
            pointsAr: [
              'شبكة ناقلين خاصة مع ربط بالسوق العام',
              'تقارير مالية مزدوجة لريال عدن وصنعاء والدولار',
              'سلسلة تسليم موثقة بالصور والتوقيع والباركود',
            ],
          },
          {
            tierEn: 'White-Label 3PL Marketplace',
            tierAr: 'منصة 3PL بعلامة تجارية خاصة',
            subtitleEn: 'Your brand, our full-stack engine',
            subtitleAr: 'علامتك التجارية على محركنا الكامل',
            pointsEn: [
              'Custom domain, branding & tenant slugs',
              'Configurable commission bps & fuel advance caps',
              'Dedicated Arabic/English driver & warehouse app',
            ],
            pointsAr: [
              'نطاق خاص وهوية بصرية وروابط مخصصة للمؤسسات',
              'ضبط نسب العمولة وسقف سلف الوقود بحرية',
              'تطبيق سائقين ومستودعات بعلامتك التجارية',
            ],
          },
          {
            tierEn: 'Customs & Port Ecosystem API',
            tierAr: 'تكامل الموانئ والمنافذ الجمركية',
            subtitleEn: 'Programmatic ERP & manifest integration',
            subtitleAr: 'ربط برمجي مباشر مع أنظمة الموانئ و ERP',
            pointsEn: [
              'REST + GeoJSON corridor telemetry webhooks',
              'Automated US GAAP trial balance exports',
              'Role-based compliance & KYC onboarding API',
            ],
            pointsAr: [
              'واجهات REST وبيانات GeoJSON لتتبع الممرات',
              'تصدير آلي لميزان المراجعة وفق US GAAP',
              'واجهات التحقق من الهوية والامتثال الجمركي',
            ],
          },
        ].map((tier) => (
          <div key={tier.tierEn} className="lightable-card rounded-2xl p-6 flex flex-col justify-between gap-5">
            <div className="space-y-2">
              <h3 className="text-lg font-extrabold">{t(tier.tierEn, tier.tierAr)}</h3>
              <p className="text-xs theme-muted">{t(tier.subtitleEn, tier.subtitleAr)}</p>
              <ul className="space-y-2 pt-3">
                {tier.pointsEn.map((pt, idx) => (
                  <li key={pt} className="flex items-start gap-2 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{t(pt, tier.pointsAr[idx])}</span>
                  </li>
                ))}
              </ul>
            </div>
            <a
              href="#partner-inquiry"
              className="text-xs font-bold text-amber-500 hover:underline inline-flex items-center gap-1"
            >
              <span>{t('Discuss This Deployment', 'ناقش هذا الخيار')}</span>
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
            </a>
          </div>
        ))}
      </section>

      {/* Live Partner Lead Capture Form */}
      <section id="partner-inquiry" className="lightable-card rounded-3xl p-6 sm:p-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div className="text-xs font-semibold text-amber-500">
              {t('ENTERPRISE PARTNER DESK', 'مكتب الشراكات المؤسسية')}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold">
              {t('Launch Your White-Label or Enterprise Integration', 'ابدأ شراكتك المؤسسية أو منصتك الخاصة')}
            </h2>
            <p className="text-sm theme-muted leading-relaxed">
              {t(
                'Share your fleet scale, corridor volume, and integration goals. Our Principal Solutions team responds within one business day with a tailored deployment blueprint.',
                'شاركنا حجم عملياتك وممرات النقل المستهدفة وسيتواصل معك فريق الحلول المؤسسية خلال يوم عمل واحد بخطة تشغيل وتكامل مخصصة.'
              )}
            </p>
            <div className="p-4 rounded-2xl border theme-surface space-y-2 text-xs">
              <div className="font-bold">{t('Production Domain & SLA', 'نطاق الإنتاج ومستوى الخدمة')}</div>
              <div className="theme-muted font-mono">https://trucker-ye.online · 99.9% Uptime Target</div>
              <div className="theme-muted">
                {t('Direct engineering onboarding in Arabic & English.', 'إعداد وتدريب هندسي مباشر باللغتين العربية والإنجليزية.')}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            {submittedLead ? (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6 space-y-4">
                <div className="flex items-center gap-2 text-emerald-500 font-bold text-lg">
                  <CheckCircle2 className="w-6 h-6 shrink-0" />
                  <span>{t('Partner Inquiry Registered', 'تم تسجيل طلب الشراكة المؤسسية بنجاح')}</span>
                </div>
                <p className="text-sm theme-muted">
                  {t(
                    'Thank you! Your inquiry has been logged in our Enterprise Partner Desk with the reference below.',
                    'شكراً لتواصلك! تم توثيق طلبك في مكتب الشراكات المؤسسية برقم المرجع التالي.'
                  )}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl border theme-surface">
                    <div className="theme-muted">{t('Reference Code', 'الرقم المرجعي')}</div>
                    <div className="font-mono font-bold text-amber-500 mt-0.5">
                      {submittedLead.referenceCode}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border theme-surface">
                    <div className="theme-muted">{t('Organization', 'المؤسسة')}</div>
                    <div className="font-bold mt-0.5">{submittedLead.companyName}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSubmittedLead(null);
                    setCompanyName('');
                    setContactName('');
                    setEmail('');
                    setPhone('');
                    setNotes('');
                  }}
                  className="px-4 py-2 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                >
                  {t('Submit Another Inquiry', 'إرسال طلب آخر')}
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Company / Organization Name *', 'اسم الشركة أو المؤسسة *')}
                    </label>
                    <input
                      type="text"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder={t('e.g. Red Sea Logistics Group', 'مثال: مجموعة البحر الأحمر للخدمات اللوجستية')}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Full Name *', 'الاسم الكامل *')}
                    </label>
                    <input
                      type="text"
                      required
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder={t('e.g. Eng. Tariq Al-Mansoor', 'مثال: م. طارق المنصور')}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Work Email *', 'البريد الإلكتروني الرسمي *')}
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ops@company.com"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Phone / WhatsApp *', 'رقم الهاتف / واتساب *')}
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+967 770 000 000"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Partnership Model', 'نموذج الشراكة المطلوب')}
                    </label>
                    <select
                      value={partnerType}
                      onChange={(e) =>
                        setPartnerType(e.target.value as EnterprisePartnerLead['partnerType'])
                      }
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
                    >
                      <option value="WHITE_LABEL">
                        {t('White-Label Branded Marketplace', 'منصة بعلامة تجارية خاصة')}
                      </option>
                      <option value="ENTERPRISE_SHIPPER">
                        {t('Enterprise Shipper / Humanitarian Org', 'شاحن مؤسسي / منظمة دولية')}
                      </option>
                      <option value="FLEET_AGGREGATOR">
                        {t('3PL / Fleet Aggregator (Dual-Role)', 'مشغل 3PL / مجمّع أساطيل')}
                      </option>
                      <option value="CUSTOMS_BROKER">
                        {t('Port / Customs Brokerage Integration', 'مكتب تخليص جمركي / ميناء')}
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Estimated Monthly Loads', 'حجم الشحنات الشهري التقديري')}
                    </label>
                    <select
                      value={monthlyLoadsVolume}
                      onChange={(e) => setMonthlyLoadsVolume(e.target.value)}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
                    >
                      <option value="50-200">50 – 200 {t('loads / month', 'شحنة / شهرياً')}</option>
                      <option value="200-1000">200 – 1,000 {t('loads / month', 'شحنة / شهرياً')}</option>
                      <option value="1000+">1,000+ {t('loads / month', 'شحنة / شهرياً')}</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Corridors, ERP, or Custom Requirements', 'الممرات المستهدفة أو متطلبات الربط البرمجي')}
                  </label>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={t(
                      'Tell us about your primary hubs (e.g. Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali), fleet count, or ERP integration needs...',
                      'أخبرنا عن المراكز الرئيسية (مثل عدن، الحديدة، المكلا، المخا، جدة، الدمام، صلالة، جبل علي) وعدد الشاحنات أو متطلبات الربط مع نظام ERP...'
                    )}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>

                {errorMsg && (
                  <div className="text-xs font-semibold text-rose-500">{errorMsg}</div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold text-sm cursor-pointer transition-colors"
                >
                  {submitting
                    ? t('Submitting Inquiry...', 'جاري إرسال الطلب...')
                    : t('Submit Enterprise Partner Inquiry', 'إرسال طلب الشراكة المؤسسية')}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* Isolated Tenant DB, Subdomain/Custom Domain & Home Page Studio */}
      <section id="tenant-isolation-studio" className="space-y-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-amber-500 uppercase tracking-wide">
            {t('DEDICATED TENANT ISOLATION & BYO DATABASE', 'عزل قواعد البيانات والنطاقات المخصصة للمؤسسات')}
          </div>
          <h2 className="text-2xl font-extrabold">
            {t(
              'Configure Subdomain, Custom Domain, Isolated Home Page & External Custom Server DB',
              'إعداد النطاق الفرعي والنطاق المخصص والصفحة المعزولة وقاعدة البيانات الخارجية'
            )}
          </h2>
        </div>

        {user ? (
          <TenantIsolationConfigPanel mode="enterprise" />
        ) : (
          <div className="lightable-card rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="font-bold text-sm">
                {t(
                  'Sign in as a Tenant Admin or Super Admin to configure your isolated database & custom domain',
                  'سجّل الدخول كمدير مؤسسة أو مشرف عام لإعداد قاعدة البيانات المعزولة والنطاق المخصص'
                )}
              </div>
              <p className="text-xs theme-muted">
                {t(
                  'Each tenant can run on its own isolated WAL SQLite database (/data/tenants/<slug>/trucker_tenant.db) or connect an external custom PostgreSQL/SQLite server with AES-256-GCM encrypted credentials.',
                  'يمكن لكل مؤسسة العمل بقاعدة بيانات SQLite معزولة أو ربط خادم PostgreSQL/SQLite خارجي خاص ببيانات اتصال مشفرة بـ AES-256-GCM.'
                )}
              </p>
            </div>
            <Link
              href="/login"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap"
            >
              {t('Sign In to Configure', 'تسجيل الدخول للإعداد')}
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
