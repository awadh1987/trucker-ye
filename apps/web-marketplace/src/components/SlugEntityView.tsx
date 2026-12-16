'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Compass,
  Lock,
  MapPin,
  Package,
  Scale,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  CORE_YEMEN_GCC_CURRENCY_CODES,
  CURRENCY_CODES,
  CURRENCY_SPECS,
  GLOBAL_CURRENCY_CODES,
  YEMEN_GCC_CURRENCY_CODES,
  buildEscrowSettlementJournal,
  calculateEscrowSplit,
  maskPhoneForGuest,
  type CurrencyCode,
  type PublicSlugResolution,
  formatTruckPrimaryPrice,
  type SlugSubSection,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { YemenGccCorridorMap } from './YemenGccCorridorMap';
import { OperationCommunicationHub } from './OperationCommunicationHub';
import { findClientHub } from '../lib/hubsCatalog';

interface DirectoryGroupItem {
  slug: string;
  labelEn: string;
  labelAr: string;
  metaEn: string;
  metaAr: string;
}

interface FeaturedDirectory {
  tenants: DirectoryGroupItem[];
  trucks: DirectoryGroupItem[];
  shipments: DirectoryGroupItem[];
  hubs: DirectoryGroupItem[];
}

interface SlugEntityViewProps {
  resolved: PublicSlugResolution | null;
  rawSlug: string;
  section?: SlugSubSection;
  invalidSection?: string;
  directory: FeaturedDirectory;
}

const SECTION_TABS: { key: SlugSubSection; en: string; ar: string }[] = [
  { key: 'overview', en: 'Overview', ar: 'نظرة عامة' },
  { key: 'fleet', en: 'Fleet', ar: 'الأسطول' },
  { key: 'loads', en: 'Loads', ar: 'الشحنات' },
  { key: 'escrow', en: 'Escrow & GAAP', ar: 'الضمان والمحاسبة' },
  { key: 'tracking', en: 'Corridor Tracking', ar: 'التتبع الجغرافي' },
];

export function SlugEntityView({
  resolved,
  rawSlug,
  section = 'overview',
  invalidSection,
  directory,
}: SlugEntityViewProps) {
  const { t, locale, currency, setCurrency, fxRates, formatMoney, user, feeSchedule } = useTrucker();
  const [fuelAdvancePct, setFuelAdvancePct] = useState<number>(25);
  const [quickpayElected, setQuickpayElected] = useState<boolean>(false);

  // Determine base USD-cent amount for the interactive Escrow + US GAAP Ledger simulator
  const baseUsdCents = useMemo(() => {
    if (!resolved) return 145000;
    if (resolved.kind === 'TRUCK') return resolved.entity.rate;
    if (resolved.kind === 'SHIPMENT') return resolved.entity.rate;
    if (resolved.kind === 'TENANT') {
      return resolved.shipments[0]?.rate || resolved.trucks[0]?.rate || 180000;
    }
    return resolved.corridorShipments[0]?.rate || resolved.nearbyTrucks[0]?.rate || 165000;
  }, [resolved]);

  const escrowLedger = useMemo(() => {
    const requestedFuelCents = Math.floor((baseUsdCents * fuelAdvancePct) / 100);
    const split = calculateEscrowSplit({
      grossAmountCents: baseUsdCents,
      platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
      fuelAdvanceCents: requestedFuelCents,
      quickpayElected,
      quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
    });
    const journal = buildEscrowSettlementJournal(split);
    return { split, journal };
  }, [baseUsdCents, fuelAdvancePct, quickpayElected, feeSchedule]);

  // Clean Fallback UI for unknown slugs
  if (!resolved) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 space-y-8">
        <div className="lightable-card rounded-2xl p-8 space-y-4">
          <div className="text-xs font-mono theme-muted" dir="ltr">
            /{rawSlug}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            {t('Public Entity Not Found', 'لم يتم العثور على هذا الرابط العام')}
          </h1>
          <p className="text-sm theme-muted max-w-2xl leading-relaxed">
            {t(
              'The requested carrier profile, truck plate, shipment reference, or corridor hub does not exist yet. Select a verified public directory slug below or search the live Yemen & GCC network.',
              'ملف الشركة أو رقم اللوحة أو مرجع الشحنة أو المركز اللوجستي المطلوب غير مسجل حالياً. اختر أحد الروابط العامة الموثقة أدناه أو ابحث في شبكة اليمن والخليج.'
            )}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/"
              className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs whitespace-nowrap"
            >
              {t('Back to Marketplace', 'العودة للسوق المفتوح')}
            </Link>
            <Link
              href="/search"
              className="px-4 py-2 rounded-xl border theme-surface font-semibold text-xs whitespace-nowrap hover:border-amber-500/60"
            >
              {t('Open Corridor Map', 'فتح خريطة الممرات')}
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[
            { titleEn: 'Verified Organizations', titleAr: 'الشركات الموثقة', items: directory.tenants },
            { titleEn: 'Live Truck Slugs', titleAr: 'روابط الشاحنات المتاحة', items: directory.trucks },
            { titleEn: 'Open Freight Shipments', titleAr: 'روابط الشحنات المفتوحة', items: directory.shipments },
            { titleEn: 'Yemen & GCC Corridor Hubs', titleAr: 'مراكز وموانئ اليمن والخليج', items: directory.hubs },
          ].map((group) => (
            <div key={group.titleEn} className="lightable-card rounded-2xl p-6 space-y-3">
              <h2 className="font-bold text-base">{t(group.titleEn, group.titleAr)}</h2>
              <div className="divide-y divide-[var(--border-subtle)]">
                {group.items.map((item) => (
                  <Link
                    key={item.slug}
                    href={`/${item.slug}`}
                    className="py-2.5 flex items-center justify-between gap-3 group"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate group-hover:text-amber-500 transition-colors">
                        {t(item.labelEn, item.labelAr)}
                      </div>
                      <div className="text-xs theme-muted truncate">
                        {t(item.metaEn, item.metaAr)}
                      </div>
                    </div>
                    <span className="font-mono text-xs text-amber-500 shrink-0" dir="ltr">
                      /{item.slug}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Derive entity title, subtitle, contact phone, and coordinates
  const entityTitle =
    resolved.kind === 'TENANT'
      ? t(resolved.entity.name_en, resolved.entity.name_ar)
      : resolved.kind === 'TRUCK'
        ? `${resolved.entity.plate} — ${resolved.entity.model}`
        : resolved.kind === 'SHIPMENT'
          ? t(resolved.entity.titleEn, resolved.entity.titleAr)
          : t(resolved.entity.name_en, resolved.entity.name_ar);

  const entityMetaItems: string[] =
    resolved.kind === 'TENANT'
      ? [
          resolved.entity.tenant_type,
          t(resolved.entity.city_en, resolved.entity.city_ar),
          `${resolved.entity.completed_trips} ${t('trips', 'رحلة')}`,
          resolved.entity.kyb_status === 'APPROVED' ||
          (!resolved.entity.kyb_status && resolved.entity.kyc_verified)
            ? t('Approved', 'معتمد رسمياً')
            : t('Pending Verification', 'قيد المراجعة والتوثيق'),
        ]
      : resolved.kind === 'TRUCK'
        ? [
            resolved.entity.type,
            resolved.entity.status,
            `${((resolved.entity.payloadKg || 30000) / 1000).toFixed(1)} ${t('Tons', 'طن')}`,
            t(resolved.entity.city_en || 'Yemen', resolved.entity.city_ar || 'اليمن'),
          ]
        : resolved.kind === 'SHIPMENT'
          ? [
              resolved.entity.ref,
              resolved.entity.status,
              t(resolved.entity.route, resolved.entity.routeAr || resolved.entity.route),
              `${resolved.entity.bids} ${t('bids', 'عروض')}`,
            ]
          : [
              resolved.entity.hub_code,
              resolved.entity.facility_type,
              resolved.entity.country_iso2,
              `${resolved.entity.latitude.toFixed(3)}, ${resolved.entity.longitude.toFixed(3)}`,
            ];

  const rawContactPhone =
    resolved.kind === 'TENANT'
      ? resolved.entity.contact_phone
      : resolved.kind === 'SHIPMENT'
        ? resolved.entity.contactPhone || '+967777889900'
        : resolved.kind === 'TRUCK'
          ? resolved.carrier?.contact_phone || '+967771223344'
          : '+967777100200';

  const displayedPhone = user ? rawContactPhone : maskPhoneForGuest(rawContactPhone);

  const relatedTrucks =
    resolved.kind === 'TENANT'
      ? resolved.trucks
      : resolved.kind === 'HUB'
        ? resolved.nearbyTrucks
        : resolved.kind === 'TRUCK'
          ? [resolved.entity]
          : [];

  const relatedShipments =
    resolved.kind === 'TENANT'
      ? resolved.shipments
      : resolved.kind === 'HUB'
        ? resolved.corridorShipments
        : resolved.kind === 'SHIPMENT'
          ? [resolved.entity]
          : [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Breadcrumb Trail */}
      <nav
        aria-label={t('Breadcrumb', 'مسار التنقل')}
        className="flex flex-wrap items-center gap-2 text-xs theme-muted"
      >
        <Link href="/" className="hover:text-amber-500 transition-colors">
          {t('Marketplace', 'السوق المفتوح')}
        </Link>
        <span aria-hidden="true">/</span>
        <Link href={`/${resolved.slug}`} className="font-mono hover:text-amber-500" dir="ltr">
          /{resolved.slug}
        </Link>
        {section !== 'overview' && (
          <>
            <span aria-hidden="true">/</span>
            <span className="text-[var(--text-primary)] font-semibold capitalize">{section}</span>
          </>
        )}
      </nav>

      {invalidSection && (
        <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            {t(
              `Unknown sub-section "${invalidSection}" — showing the primary overview instead.`,
              `القسم الفرعي "${invalidSection}" غير معروف — تم عرض النظرة العامة بدلاً من ذلك.`
            )}
          </span>
          <Link href={`/${resolved.slug}`} className="font-bold text-amber-500 underline">
            {t('Open Canonical URL', 'فتح الرابط الأساسي')}
          </Link>
        </div>
      )}

      {/* Primary Entity Header */}
      <section
        className="lightable-card rounded-2xl p-6 sm:p-8 space-y-5 overflow-hidden"
        style={
          resolved.kind === 'TENANT'
            ? { borderTop: `3px solid ${resolved.entity.branding?.primary_color || '#F59E0B'}` }
            : undefined
        }
      >
        {resolved.kind === 'TENANT' && resolved.entity.branding?.banner_url && (
          <div
            className="-mx-6 -mt-6 sm:-mx-8 sm:-mt-8 mb-3 h-28 bg-cover bg-center border-b border-[var(--border-subtle)]"
            style={{
              backgroundColor: resolved.entity.branding?.surface_color || '#0F172A',
              backgroundImage: `url(${resolved.entity.branding.banner_url})`,
            }}
          />
        )}
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="space-y-2.5">
            {resolved.kind === 'TENANT' && (
              <div className="flex items-center gap-3 pb-1">
                {resolved.entity.branding?.logo_url ? (
                  <img
                    src={resolved.entity.branding.logo_url}
                    alt={resolved.entity.name_en}
                    className="w-11 h-11 rounded-xl object-cover shrink-0 border"
                    style={{
                      borderColor: resolved.entity.branding?.accent_color || '#10B981',
                      backgroundColor: resolved.entity.branding?.surface_color || '#0F172A',
                    }}
                  />
                ) : (
                  <div
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-extrabold text-sm shrink-0"
                    style={{ backgroundColor: resolved.entity.branding?.primary_color || '#F59E0B' }}
                  >
                    {resolved.entity.branding?.logo_initials ||
                      resolved.entity.name_en.slice(0, 2).toUpperCase()}
                  </div>
                )}
                {resolved.entity.branding?.tagline_en && (
                  <span
                    className="text-xs font-semibold px-2.5 py-1 rounded-full border"
                    style={{
                      color: resolved.entity.branding?.accent_color || '#10B981',
                      borderColor: `${resolved.entity.branding?.accent_color || '#10B981'}44`,
                    }}
                  >
                    {t(
                      resolved.entity.branding.tagline_en,
                      resolved.entity.branding.tagline_ar || resolved.entity.branding.tagline_en
                    )}
                  </span>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs theme-muted">
              <span className="font-mono font-bold text-amber-500" dir="ltr">
                {resolved.kind}
              </span>
              {entityMetaItems.map((meta, idx) => (
                <React.Fragment key={idx}>
                  <span aria-hidden="true">·</span>
                  <span>{meta}</span>
                </React.Fragment>
              ))}
            </div>
            <h1 className="text-2xl sm:text-4xl font-extrabold leading-tight">{entityTitle}</h1>
            <p className="text-sm theme-muted max-w-3xl leading-relaxed">
              {resolved.kind === 'TENANT' &&
                t(resolved.entity.description_en, resolved.entity.description_ar)}
              {resolved.kind === 'TRUCK' &&
                t(
                  `Commercial ${resolved.entity.type} unit operated by ${resolved.entity.carrier_name_en || 'verified carrier'} with live 10-second GPS telemetry and milestone escrow protection.`,
                  `شاحنة تجارية فئة ${resolved.entity.type} تابعة لـ ${resolved.entity.carrier_name_ar || 'ناقل موثق'} مع تتبع GPS حي كل 10 ثوانٍ وحماية الضمان المالي.`
                )}
              {resolved.kind === 'SHIPMENT' &&
                t(
                  `Active corridor freight contract (${resolved.entity.route}) priced in integer USD cents with instant multi-currency conversion and GAAP double-entry settlement.`,
                  `عقد شحن نشط (${resolved.entity.routeAr || resolved.entity.route}) مسعّر بالسنت الصحيح بالدولار مع تحويل فوري متعدد العملات وتسوية محاسبية مزدوجة.`
                )}
              {resolved.kind === 'HUB' &&
                t(
                  resolved.entity.summary_en ||
                    'Strategic Yemen & GCC corridor hub with live truck availability and GeoJSON tracking.',
                  resolved.entity.summary_ar ||
                    'مركز لوجستي استراتيجي على ممرات اليمن والخليج مع تتبع حي للشاحنات المتاحة.'
                )}
            </p>
          </div>

          {/* Highlighted Rate & Guest PII Masking Panel */}
          <div className="shrink-0 space-y-3 lg:min-w-[260px] lg:text-end">
            <div>
              <div className="text-xs theme-muted">
                {resolved.kind === 'TRUCK'
                  ? t('Daily Charter Rate', 'أجرة التأجير اليومية')
                  : resolved.kind === 'SHIPMENT'
                    ? t('Target Escrow Rate', 'السعر المستهدف بالضمان')
                    : t('Reference Corridor Rate', 'متوسط سعر الممر')}
              </div>
              <div className="text-2xl font-extrabold font-mono text-amber-500 mt-0.5">
                {formatMoney(baseUsdCents)}
                {resolved.kind === 'TRUCK' ? ` / ${t('day', 'يوم')}` : ''}
              </div>
              <div className="text-[11px] font-mono theme-muted" dir="ltr">
                Ledger Base: {baseUsdCents.toLocaleString('en-US')} USD cents
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] text-xs space-y-1">
              <div className="flex items-center lg:justify-end gap-1.5 font-mono" dir="ltr">
                {!user && <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                <span>{displayedPhone}</span>
              </div>
              {!user ? (
                <Link href="/login" className="text-amber-500 font-semibold hover:underline block">
                  {t('Sign in to reveal full dispatch contact', 'سجل الدخول لكشف بيانات التواصل الكاملة')}
                </Link>
              ) : (
                <div className="text-emerald-500 font-semibold flex items-center lg:justify-end gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t('Verified session — full PII unlocked', 'جلسة موثقة — بيانات التواصل مفعلة')}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {resolved.kind === 'TRUCK' && (resolved.entity.richProfile?.primary_photo_url || resolved.entity.imageUrl) && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1">
            <div className="lg:col-span-2 rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-slate-900/60 max-h-72">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolved.entity.richProfile?.primary_photo_url || resolved.entity.imageUrl}
                alt={`${resolved.entity.model} (${resolved.entity.plate})`}
                className="w-full h-full object-cover max-h-72"
              />
            </div>
            <div className="rounded-2xl border theme-surface p-4 space-y-2.5 text-xs">
              <div className="font-extrabold text-amber-500">
                {t('Technical Specs & Certifications', 'المواصفات الفنية والشهادات')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {resolved.entity.richProfile?.year && (
                  <div>
                    <div className="theme-muted">{t('Year', 'سنة الصنع')}</div>
                    <div className="font-mono font-bold">{resolved.entity.richProfile.year}</div>
                  </div>
                )}
                {(resolved.entity.richProfile?.vin_or_chassis || resolved.entity.vin) && (
                  <div>
                    <div className="theme-muted">VIN</div>
                    <div className="font-mono font-bold truncate" dir="ltr">
                      {resolved.entity.richProfile?.vin_or_chassis || resolved.entity.vin}
                    </div>
                  </div>
                )}
                {resolved.entity.richProfile?.dimensions_m && (
                  <div>
                    <div className="theme-muted">{t('Dimensions (m)', 'الأبعاد (م)')}</div>
                    <div className="font-mono font-bold" dir="ltr">
                      {resolved.entity.richProfile.dimensions_m}
                    </div>
                  </div>
                )}
                {resolved.entity.richProfile?.pallet_capacity && (
                  <div>
                    <div className="theme-muted">{t('Pallets', 'الطبالي')}</div>
                    <div className="font-mono font-bold">{resolved.entity.richProfile.pallet_capacity}</div>
                  </div>
                )}
                {resolved.entity.richProfile?.cbm_capacity && (
                  <div>
                    <div className="theme-muted">CBM</div>
                    <div className="font-mono font-bold">{resolved.entity.richProfile.cbm_capacity} m³</div>
                  </div>
                )}
                {resolved.entity.richProfile?.fuel_type && (
                  <div>
                    <div className="theme-muted">{t('Fuel', 'الوقود')}</div>
                    <div className="font-mono font-bold">{resolved.entity.richProfile.fuel_type}</div>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {resolved.entity.richProfile?.roadworthy_verified && (
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-500 font-bold">
                    {t('Roadworthy', 'فحص ساري')}
                  </span>
                )}
                {resolved.entity.richProfile?.un_ngo_certified && (
                  <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-400 font-bold">
                    {t('UN/NGO Certified', 'معتمد UN/NGO')}
                  </span>
                )}
                {resolved.entity.richProfile?.cold_chain_certified && (
                  <span className="px-2 py-0.5 rounded-lg bg-cyan-500/15 text-cyan-400 font-bold">
                    {t('Cold-Chain', 'تبريد')}
                  </span>
                )}
                {resolved.entity.gcc_cross_border_approved && (
                  <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 font-bold">
                    {t('GCC Approved', 'عبور خليجي')}
                  </span>
                )}
              </div>
              {Array.isArray(resolved.entity.richProfile?.photo_urls) &&
                resolved.entity.richProfile.photo_urls.length > 1 && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
                    {resolved.entity.richProfile.photo_urls.slice(0, 4).map((url, idx) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={idx}
                        src={url}
                        alt={`${resolved.entity.plate} photo ${idx + 1}`}
                        className="w-12 h-10 rounded-lg object-cover border border-[var(--border-subtle)]"
                      />
                    ))}
                  </div>
                )}
            </div>
          </div>
        )}

        {/* Dynamic Nested Sub-Route Navigation Bar */}
        <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
          {SECTION_TABS.map((tab) => {
            const href = tab.key === 'overview' ? `/${resolved.slug}` : `/${resolved.slug}/${tab.key}`;
            const isActive = section === tab.key;
            return (
              <Link
                key={tab.key}
                href={href}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'theme-muted hover:text-[var(--text-primary)] border border-transparent hover:border-[var(--border-subtle)]'
                }`}
              >
                {t(tab.en, tab.ar)}
              </Link>
            );
          })}
        </div>
        {resolved.kind === 'TRUCK' && resolved.entity.unclaimedLegacy && (
          <div className="rounded-2xl border border-amber-500/45 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-mono font-extrabold text-amber-500">
                {t('UNCLAIMED LEGACY REAL TRUCK · OWNER RECOVERY AVAILABLE', 'شاحنة حقيقية بانتظار توثيق وربط حساب المالك')}
              </div>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  `Are you the owner of ${resolved.entity.model} (${resolved.entity.plate})? Claim and link this real listing to your account—or create your owner username/password in one step.`,
                  `هل أنت مالك الشاحنة ${resolved.entity.model} (${resolved.entity.plate})؟ يمكنك توثيق وربط ملكية هذه الشاحنة الحقيقية بحسابك أو إنشاء اسم مستخدم وكلمة مرور مباشرة بخطوة واحدة.`
                )}
              </p>
            </div>
            <Link
              href={`/market?claim=${encodeURIComponent(resolved.entity.id)}`}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap shrink-0 transition-colors"
            >
              {t('Claim / Link Truck Ownership', 'توثيق وربط ملكية الشاحنة')}
            </Link>
          </div>
        )}
      </section>

      {/* Live Multi-Currency Conversion Strip (Core Yemen/GCC + 16-Currency Selector) */}
      <section className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from(new Set([...CORE_YEMEN_GCC_CURRENCY_CODES, currency])).slice(0, 4).map((code) => {
            const spec = CURRENCY_SPECS[code];
            return (
              <div key={code} className="lightable-card rounded-xl p-4 space-y-1">
                <div className="text-xs theme-muted font-medium">
                  {locale === 'ar' ? spec.nameAr : spec.nameEn}
                </div>
                <div className="text-lg font-extrabold font-mono">
                  {formatMoney(baseUsdCents, code)}
                </div>
                <div className="text-[11px] font-mono theme-muted" dir="ltr">
                  {code.replace('_', ' ')} · 1 USD = {(fxRates[code] ?? spec.defaultRatePerUsd).toLocaleString('en-US')}
                </div>
              </div>
            );
          })}
        </div>
        <div className="lightable-card rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold text-amber-500">
            {t(`Instant Multi-Currency View (${CURRENCY_CODES.length} Yemen, GCC & Global)`, `عرض فوري متعدد العملات (${CURRENCY_CODES.length} عملة)`)}
          </div>
          <div className="flex items-center gap-3">
            <select
              aria-label={t('Select display currency', 'اختر عملة العرض')}
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="theme-input rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <optgroup label={t('Yemen & GCC', 'اليمن والخليج')}>
                {YEMEN_GCC_CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code.replace('_', ' ')} — {locale === 'ar' ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('Global Trade & Humanitarian', 'التجارة العالمية والإغاثة')}>
                {GLOBAL_CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code} — {locale === 'ar' ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}
                  </option>
                ))}
              </optgroup>
            </select>
            <span className="font-mono text-sm font-extrabold text-amber-500">
              {formatMoney(baseUsdCents, currency)}
            </span>
          </div>
        </div>
      </section>

      {/* Phase 7: Dedicated Hub Intelligence Card for all 104 Yemen (22 Governorates) & 6-Country GCC Hubs */}
      {resolved.kind === 'HUB' && (
        <section className="lightable-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-amber-500">
                {t('Yemen & GCC Corridor Hub Telemetry Profile', 'ملف المحور اللوجستي والتضاريس والجمارك')}
              </div>
              <h2 className="text-lg font-bold mt-0.5">
                {t(resolved.entity.governorate_or_region_en, resolved.entity.governorate_or_region_ar)}
                {' · '}
                <span className="font-mono text-amber-500">{resolved.entity.hub_code}</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/#corridor-estimator`}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs whitespace-nowrap transition-colors"
              >
                {t('Estimate Rate From This Hub', 'احسب تكلفة الشحن من هذا المحور')}
              </Link>
              <Link
                href={`/search`}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-semibold hover:border-amber-500 whitespace-nowrap transition-colors"
              >
                {t('Open Live Corridor Map', 'افتح خريطة الممرات الحية')}
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-[var(--border-subtle)]">
            <div>
              <div className="theme-muted">{t('Classification & Tier', 'التصنيف والمستوى')}</div>
              <div className="font-semibold mt-0.5">
                {resolved.entity.hub_category.replace(/_/g, ' ')} · Tier {resolved.entity.tier}
              </div>
            </div>
            <div>
              <div className="theme-muted">{t('WGS84 & 0.5mi Geofence', 'الإحداثيات والسياج (0.5 ميل)')}</div>
              <div className="font-mono font-semibold tabular-nums mt-0.5" dir="ltr">
                {resolved.entity.latitude.toFixed(4)}, {resolved.entity.longitude.toFixed(4)} · {resolved.entity.geofence_radius_meters}m
              </div>
            </div>
            <div>
              <div className="theme-muted">{t('Customs & Dwell', 'التخليص الجمركي والانتظار')}</div>
              <div className="font-semibold mt-0.5">
                {resolved.entity.customs_clearance_available
                  ? t(`Active (~${resolved.entity.customs_dwell_hours}h dwell)`, `متاح (~${resolved.entity.customs_dwell_hours} ساعة)`)
                  : t('Domestic / No Customs', 'داخلي / بدون جمارك')}
              </div>
            </div>
            <div>
              <div className="theme-muted">{t('Terrain & Local Zone', 'التضاريس ونطاق العملة')}</div>
              <div className="font-semibold mt-0.5">
                {resolved.entity.terrain_profile.replace(/_/g, ' ')} · {resolved.entity.local_currency_zone}
              </div>
            </div>
          </div>

          {resolved.entity.is_sea_air_feeder && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs">
              <span className="font-bold text-rose-500">
                {t('Sea / Air Feeder Notice (Socotra Archipelago): ', 'تنبيه النقل البحري/الجوي (أرخبيل سقطرى): ')}
              </span>
              <span className="theme-muted">
                {t(
                  'Commercial road trucks connect via Aden Port, Al Mukalla Port, or Salalah Port with scheduled coastal vessel or cargo air-feeder transfers to Hadibu.',
                  'تصل الشاحنات البرية إلى ميناء عدن أو المكلا أو صلالة ثم تُشحن الحمولة عبر سفن الشحن الساحلي أو الشحن الجوي إلى حديبو.'
                )}
              </span>
            </div>
          )}
        </section>
      )}

      {/* Section-Specific Content */}
      {(section === 'overview' || section === 'fleet') && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-500" />
              <span>
                {t('Associated Commercial Fleet', 'الأسطول التجاري المرتبط')} ({relatedTrucks.length})
              </span>
            </h2>
            <Link
              href="/truck-portal"
              className="text-xs font-semibold text-amber-500 hover:underline flex items-center gap-1"
            >
              <span>{t('Register Truck', 'تسجيل شاحنة')}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {relatedTrucks.length === 0 ? (
            <div className="lightable-card rounded-2xl p-6 text-sm theme-muted">
              {t(
                'No trucks directly linked to this slug yet. Browse the live Yemen & GCC corridor map to match nearby carriers.',
                'لا توجد شاحنات مرتبطة مباشرة بهذا الرابط حالياً. استعرض خريطة الممرات الحية لمطابقة الناقلين القريبين.'
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {relatedTrucks.map((tr) => {
                const priced = formatTruckPrimaryPrice(tr, formatMoney, locale === 'ar');
                return (
                  <Link
                    key={tr.id}
                    href={`/${tr.slug}`}
                    className="lightable-card rounded-2xl p-5 flex items-center justify-between gap-4 group"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="font-mono text-xs font-bold text-amber-500" dir="ltr">
                        {tr.plate} · {tr.type}
                      </div>
                      <div className="font-bold text-base truncate group-hover:text-amber-500 transition-colors">
                        {tr.model}
                      </div>
                      <div className="text-xs theme-muted">
                        {t(tr.city_en || 'Yemen', tr.city_ar || 'اليمن')} · {tr.status}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="font-mono font-extrabold text-amber-500 text-sm">
                        {priced.headline}
                      </div>
                      <div className="text-[11px] theme-muted">{priced.subline || priced.modeLabel}</div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      )}

      {(section === 'overview' || section === 'loads') && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-500" />
              <span>
                {t('Active Freight Shipments', 'الشحنات النشطة')} ({relatedShipments.length})
              </span>
            </h2>
            <Link
              href="/shipper-portal"
              className="text-xs font-semibold text-amber-500 hover:underline flex items-center gap-1"
            >
              <span>{t('Publish Shipment', 'نشر شحنة')}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {relatedShipments.length === 0 ? (
            <div className="lightable-card rounded-2xl p-6 text-sm theme-muted">
              {t(
                'No open freight loads linked to this entity right now.',
                'لا توجد شحنات مفتوحة مرتبطة بهذا الكيان حالياً.'
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {relatedShipments.map((sh) => (
                <div
                  key={sh.id}
                  className="lightable-card rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="font-mono text-xs font-bold text-amber-500" dir="ltr">
                        {sh.ref} · {sh.status}
                      </div>
                      <Link
                        href={`/${sh.slug}`}
                        className="font-bold text-base truncate hover:text-amber-500 transition-colors block"
                      >
                        {t(sh.titleEn, sh.titleAr)}
                      </Link>
                      <div className="text-xs theme-muted truncate">
                        {t(sh.route, sh.routeAr || sh.route)}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="font-mono font-extrabold text-emerald-500 tabular-nums">
                        {formatMoney(sh.rate)}
                      </div>
                      <div className="text-[11px] theme-muted">
                        {sh.bids} {t('bids', 'عروض')}
                      </div>
                    </div>
                  </div>
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-3 text-xs">
                    <Link
                      href={`/shipments/${sh.id}`}
                      className="font-bold text-amber-500 hover:underline inline-flex items-center gap-1"
                    >
                      <span>{t('Operation & ePOD', 'العملية و ePOD')}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                    {sh.trackingToken && (
                      <Link
                        href={`/track/${sh.trackingToken}`}
                        className="font-semibold theme-muted hover:text-[var(--text-primary)] inline-flex items-center gap-1"
                      >
                        <span>{t('Live GPS Track', 'التتبع الحي')}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {(section === 'escrow' || section === 'overview') && (
        <section className="lightable-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Scale className="w-5 h-5 text-amber-500" />
                <span>
                  {t(
                    'Milestone Escrow & US GAAP Balanced Double-Entry Preview',
                    'معاينة الضمان المالي والقيد المحاسبي المزدوج المتوازن (US GAAP)'
                  )}
                </span>
              </h2>
              <p className="text-xs theme-muted mt-1">
                {t(
                  'All splits are computed in safe integer USD cents (BIGINT) with a strict 40% fuel advance cap and SUM(Debits) == SUM(Credits) validation.',
                  'تُحسب جميع التسويات بالسنت الصحيح بالدولار (BIGINT) مع سقف سلفة وقود 40% والتحقق الصارم من توازن المدين والدائن.'
                )}
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-emerald-500 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              <span>
                {escrowLedger.journal.validation.isValid
                  ? t('BALANCED (0¢ drift)', 'متوازن (فارق 0 سنت)')
                  : t('UNBALANCED', 'غير متوازن')}
              </span>
            </div>
          </div>

          {/* Interactive Fuel Advance & QuickPay Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <label htmlFor="fuel-slider">
                  {t('Carrier Fuel Advance (Max 40%)', 'سلفة وقود الناقل (الحد الأقصى 40%)')}
                </label>
                <span className="font-mono text-amber-500">{fuelAdvancePct}%</span>
              </div>
              <input
                id="fuel-slider"
                type="range"
                min={0}
                max={40}
                step={5}
                value={fuelAdvancePct}
                onChange={(e) => setFuelAdvancePct(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            <label className="flex items-center gap-3 text-xs font-semibold cursor-pointer self-center">
              <input
                type="checkbox"
                checked={quickpayElected}
                onChange={(e) => setQuickpayElected(e.target.checked)}
                className="w-4 h-4 accent-amber-500 cursor-pointer"
              />
              <span>
                {t(
                  'Enable QuickPay Instant Settlement (2.5% fee upon ePOD)',
                  'تفعيل السداد السريع الفوري QuickPay (رسوم 2.5% بعد إثبات التسليم)'
                )}
              </span>
            </label>
          </div>

          {/* Balanced Double-Entry Journal Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted">
                  <th className="py-2.5 text-start font-semibold">{t('GL Code', 'رقم الحساب')}</th>
                  <th className="py-2.5 text-start font-semibold">{t('Account', 'اسم الحساب')}</th>
                  <th className="py-2.5 text-end font-semibold">{t('Debit', 'مدين')}</th>
                  <th className="py-2.5 text-end font-semibold">{t('Credit', 'دائن')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {escrowLedger.journal.lines.map((line) => (
                  <tr key={`${line.accountCode}-${line.debitCents}-${line.creditCents}`}>
                    <td className="py-2.5 font-mono text-amber-500 font-semibold" dir="ltr">
                      {line.accountCode}
                    </td>
                    <td className="py-2.5">
                      <div className="font-medium">
                        {t(line.accountNameEn, line.accountNameAr)}
                      </div>
                      <div className="text-[11px] theme-muted">
                        {t(line.memoEn || '', line.memoAr || '')}
                      </div>
                    </td>
                    <td className="py-2.5 text-end font-mono font-semibold" dir="ltr">
                      {line.debitCents > 0 ? formatMoney(line.debitCents) : '—'}
                    </td>
                    <td className="py-2.5 text-end font-mono font-semibold" dir="ltr">
                      {line.creditCents > 0 ? formatMoney(line.creditCents) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--border-subtle)] font-bold">
                  <td colSpan={2} className="py-3">
                    {t('Journal Totals (Integer USD-Cent Verified)', 'إجمالي القيد المزدوج (مدقق بالسنت الصحيح)')}
                  </td>
                  <td className="py-3 text-end font-mono text-amber-500" dir="ltr">
                    {formatMoney(escrowLedger.journal.validation.totalDebitCents)}
                  </td>
                  <td className="py-3 text-end font-mono text-amber-500" dir="ltr">
                    {formatMoney(escrowLedger.journal.validation.totalCreditCents)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {section === 'tracking' && (
        <section className="space-y-5">
          <YemenGccCorridorMap
            originHub={
              resolved.kind === 'SHIPMENT'
                ? findClientHub(resolved.entity.originHubCode)
                : resolved.kind === 'HUB'
                  ? resolved.entity
                  : findClientHub(relatedShipments[0]?.originHubCode)
            }
            destinationHub={
              resolved.kind === 'SHIPMENT'
                ? findClientHub(resolved.entity.destinationHubCode)
                : findClientHub(relatedShipments[0]?.destinationHubCode)
            }
            trucks={relatedTrucks}
            healthStatus={
              resolved.kind === 'SHIPMENT'
                ? resolved.entity.telemetryHealth || 'ON_TIME'
                : 'ON_TIME'
            }
          />

          <div className="lightable-card rounded-2xl p-6 space-y-4">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Compass className="w-5 h-5 text-amber-500" />
              <span>
                {t(
                  'Zero-Login Corridor Telemetry & Geofence Status',
                  'تتبع الممر الجغرافي والسياج الجغرافي بدون تسجيل دخول'
                )}
              </span>
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-4 rounded-xl border theme-surface space-y-1">
                <div className="theme-muted">{t('GPS Ping Cadence', 'معدل إرسال الإحداثيات')}</div>
                <div className="text-base font-bold font-mono">10s · PostGIS WGS84</div>
              </div>
              <div className="p-4 rounded-xl border theme-surface space-y-1">
                <div className="theme-muted">
                  {t('Geofence & Detention Rule', 'السياج الجغرافي ورسوم الانتظار')}
                </div>
                <div className="text-base font-bold font-mono">
                  0.5 mi · {formatMoney(7500)}/{t('hr', 'ساعة')}
                </div>
              </div>
              <div className="p-4 rounded-xl border theme-surface space-y-1">
                <div className="theme-muted">{t('Active Coordinates', 'الإحداثيات النشطة')}</div>
                <div className="text-base font-bold font-mono flex items-center gap-1.5" dir="ltr">
                  <MapPin className="w-4 h-4 text-amber-500 shrink-0" />
                  {resolved.kind === 'TRUCK'
                    ? `${resolved.entity.latitude.toFixed(4)}, ${resolved.entity.longitude.toFixed(4)}`
                    : resolved.kind === 'HUB'
                      ? `${resolved.entity.latitude.toFixed(4)}, ${resolved.entity.longitude.toFixed(4)}`
                      : '15.3694, 44.1910'}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              {resolved.kind === 'SHIPMENT' && resolved.entity.trackingToken && (
                <Link
                  href={`/track/${resolved.entity.trackingToken}`}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-extrabold text-xs"
                >
                  <span>{t('Open Zero-Login Live Track', 'فتح رابط التتبع الحي')}</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
              )}
              {resolved.kind === 'SHIPMENT' && (
                <Link
                  href={`/shipments/${resolved.entity.id}`}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs"
                >
                  <span>{t('Open Operation Control & ePOD', 'فتح لوحة العملية و ePOD')}</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
              )}
              <Link
                href="/search"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border theme-surface font-semibold text-xs hover:border-amber-500/60"
              >
                <span>{t('Browse All Corridors', 'استعراض كافة الممرات')}</span>
                <ArrowUpRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Related Carrier / Shipper Cross-Link */}
      {resolved.kind === 'TRUCK' && resolved.carrier && (
        <div className="lightable-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Building2 className="w-5 h-5 text-amber-500 shrink-0" />
            <div>
              <div className="text-xs theme-muted">{t('Operated by Verified Carrier', 'مُشغّلة بواسطة ناقل موثق')}</div>
              <div className="font-bold">{t(resolved.carrier.name_en, resolved.carrier.name_ar)}</div>
            </div>
          </div>
          <Link
            href={`/${resolved.carrier.slug}`}
            className="text-xs font-bold text-amber-500 hover:underline flex items-center gap-1"
          >
            <span>{t('View Carrier Profile', 'عرض ملف الشركة')}</span>
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      {resolved.kind === 'SHIPMENT' && resolved.shipper && (
        <div className="lightable-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Building2 className="w-5 h-5 text-amber-500 shrink-0" />
            <div>
              <div className="text-xs theme-muted">{t('Published by Verified Shipper', 'منشورة بواسطة شاحن موثق')}</div>
              <div className="font-bold">
                {user
                  ? t(resolved.shipper.name_en, resolved.shipper.name_ar)
                  : t('Verified Shipper (Sign in to reveal)', 'شاحن موثق (سجل الدخول لعرض الهوية)')}
              </div>
            </div>
          </div>
          <Link
            href={`/${resolved.shipper.slug}`}
            className="text-xs font-bold text-amber-500 hover:underline flex items-center gap-1"
          >
            <span>{t('View Shipper Directory Page', 'عرض صفحة الشاحن')}</span>
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      {/* Phase 6: Direct Per-Entity Communication Thread, Camera/PDF Upload & WhatsApp Link */}
      {(resolved.kind === 'SHIPMENT' || resolved.kind === 'TRUCK' || resolved.kind === 'TENANT') && (
        <OperationCommunicationHub
          operationId={
            resolved.kind === 'SHIPMENT'
              ? resolved.entity.id
              : resolved.kind === 'TRUCK'
                ? resolved.entity.id
                : resolved.entity.slug
          }
          operationType={
            resolved.kind === 'SHIPMENT'
              ? 'SHIPMENT'
              : resolved.kind === 'TRUCK'
                ? 'RENTAL'
                : 'TENANT_SUPPORT'
          }
          operationRef={
            resolved.kind === 'SHIPMENT'
              ? resolved.entity.ref
              : resolved.kind === 'TRUCK'
                ? resolved.entity.plate
                : `/${resolved.entity.slug}`
          }
          routeLabel={
            resolved.kind === 'SHIPMENT'
              ? t(resolved.entity.route, resolved.entity.routeAr || resolved.entity.route)
              : entityTitle
          }
          partnerPhone={rawContactPhone}
          trackingToken={resolved.kind === 'SHIPMENT' ? resolved.entity.trackingToken : undefined}
          compact
        />
      )}
    </div>
  );
}
