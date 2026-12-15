'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Database,
  Globe2,
  Lock,
  MapPin,
  Package,
  Scale,
  Server,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import {
  maskPhoneForGuest,
  type ShipmentSummary,
  type TenantDbRoutingPublic,
  type TenantHomeConfig,
  type TenantPublicProfile,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { CorridorRateEstimator } from './CorridorRateEstimator';

interface TenantHomePageViewProps {
  tenant: TenantPublicProfile;
  trucks: TruckUnitSummary[];
  shipments: ShipmentSummary[];
  resolvedBy: 'CUSTOM_DOMAIN' | 'SUBDOMAIN' | 'URL_SLUG' | 'PLATFORM_DEFAULT';
  dataSource:
    | 'ISOLATED_LOCAL_DB'
    | 'EXTERNAL_CUSTOM_SERVER_DB'
    | 'EXTERNAL_SQLITE'
    | 'SHARED_FALLBACK';
  homeConfig?: TenantHomeConfig | null;
  dbRouting?: TenantDbRoutingPublic | null;
}

export function TenantHomePageView({
  tenant,
  trucks,
  shipments,
  resolvedBy,
  dataSource,
  homeConfig,
  dbRouting,
}: TenantHomePageViewProps) {
  const { t, locale, formatMoney, user } = useTrucker();
  const isAr = locale === 'ar';

  const cfg: TenantHomeConfig = useMemo(
    () => ({
      enabled: homeConfig?.enabled ?? tenant.home_config?.enabled ?? true,
      hero_eyebrow_en:
        homeConfig?.hero_eyebrow_en ||
        tenant.home_config?.hero_eyebrow_en ||
        `${tenant.tenant_type} · Isolated Tenant Portal · Yemen & GCC`,
      hero_eyebrow_ar:
        homeConfig?.hero_eyebrow_ar ||
        tenant.home_config?.hero_eyebrow_ar ||
        `${tenant.tenant_type} · بوابة مؤسسية معزولة · اليمن والخليج`,
      hero_headline_en:
        homeConfig?.hero_headline_en ||
        tenant.home_config?.hero_headline_en ||
        tenant.name_en,
      hero_headline_ar:
        homeConfig?.hero_headline_ar ||
        tenant.home_config?.hero_headline_ar ||
        tenant.name_ar,
      hero_subheadline_en:
        homeConfig?.hero_subheadline_en ||
        tenant.home_config?.hero_subheadline_en ||
        tenant.branding?.tagline_en ||
        tenant.description_en,
      hero_subheadline_ar:
        homeConfig?.hero_subheadline_ar ||
        tenant.home_config?.hero_subheadline_ar ||
        tenant.branding?.tagline_ar ||
        tenant.description_ar,
      hero_cta_label_en:
        homeConfig?.hero_cta_label_en ||
        tenant.home_config?.hero_cta_label_en ||
        'Sign In to Tenant Portal',
      hero_cta_label_ar:
        homeConfig?.hero_cta_label_ar ||
        tenant.home_config?.hero_cta_label_ar ||
        'الدخول لبوابة المؤسسة',
      hero_cta_href:
        homeConfig?.hero_cta_href ||
        tenant.home_config?.hero_cta_href ||
        `/${tenant.slug}/login`,
      featured_corridors_en:
        homeConfig?.featured_corridors_en && homeConfig.featured_corridors_en.length > 0
          ? homeConfig.featured_corridors_en
          : tenant.corridors_en,
      featured_corridors_ar:
        homeConfig?.featured_corridors_ar && homeConfig.featured_corridors_ar.length > 0
          ? homeConfig.featured_corridors_ar
          : tenant.corridors_ar,
      show_fleet_section: homeConfig?.show_fleet_section ?? tenant.home_config?.show_fleet_section ?? true,
      show_loads_section: homeConfig?.show_loads_section ?? tenant.home_config?.show_loads_section ?? true,
      show_rate_estimator: homeConfig?.show_rate_estimator ?? tenant.home_config?.show_rate_estimator ?? true,
      show_escrow_metrics: homeConfig?.show_escrow_metrics ?? tenant.home_config?.show_escrow_metrics ?? true,
      show_registration_cta:
        homeConfig?.show_registration_cta ?? tenant.home_config?.show_registration_cta ?? true,
      show_demo_cta: homeConfig?.show_demo_cta ?? tenant.home_config?.show_demo_cta ?? true,
      coordinate_precision_mode:
        homeConfig?.coordinate_precision_mode ||
        tenant.home_config?.coordinate_precision_mode ||
        'CITY_LEVEL',
      support_phone: homeConfig?.support_phone || tenant.home_config?.support_phone || tenant.contact_phone,
      support_email: homeConfig?.support_email || tenant.home_config?.support_email || tenant.contact_email,
    }),
    [homeConfig, tenant]
  );

  const routing = dbRouting || tenant.db_routing;
  const primaryColor = tenant.branding?.primary_color || '#F59E0B';
  const accentColor = tenant.branding?.accent_color || '#10B981';
  const logoInitials = tenant.branding?.logo_initials || tenant.name_en.slice(0, 2).toUpperCase();
  const subdomainHost = `${tenant.subdomain || tenant.slug}.trucker-ye.online`;
  const activeDomainLabel = tenant.custom_domain || subdomainHost;
  const isExternalDbDegraded =
    routing?.last_health_status === 'UNREACHABLE' || routing?.last_health_status === 'DEGRADED';
  const precisionMode = cfg.coordinate_precision_mode || 'CITY_LEVEL';

  const displayedPhone = user
    ? cfg.support_phone || tenant.contact_phone
    : maskPhoneForGuest(cfg.support_phone || tenant.contact_phone);

  const isolationBadgeLabel =
    routing?.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB'
      ? t('External Custom Server DB', 'قاعدة بيانات خادم خارجي مخصص')
      : routing?.isolation_mode === 'ISOLATED_LOCAL_DB' || dataSource === 'ISOLATED_LOCAL_DB'
        ? t('Dedicated Isolated Tenant DB', 'قاعدة بيانات معزولة خاصة بالمؤسسة')
        : t('Tenant-Scoped Data Space', 'مساحة بيانات معزولة للمؤسسة');

  const portalLinks = [
    {
      href: `/${tenant.slug}/fleet`,
      icon: Truck,
      titleEn: 'Fleet Directory',
      titleAr: 'أسطول الشاحنات',
      descEn: `${trucks.length} tenant-scoped commercial units`,
      descAr: `${trucks.length} شاحنة مسجلة ضمن المؤسسة`,
    },
    {
      href: `/${tenant.slug}/loads`,
      icon: Package,
      titleEn: 'Active Loads & Tenders',
      titleAr: 'الشحنات والعروض المفتوحة',
      descEn: `${shipments.length} active corridor shipments`,
      descAr: `${shipments.length} شحنة ومناقصة نشطة`,
    },
    {
      href: `/${tenant.slug}/escrow`,
      icon: Scale,
      titleEn: 'Escrow & US GAAP Ledger',
      titleAr: 'الضمان المالي والمحاسبة',
      descEn: '40% fuel advance cap & 4-currency settlement',
      descAr: 'سقف سلفة وقود 40% وتسوية بـ 4 عملات',
    },
    {
      href: `/${tenant.slug}/tracking`,
      icon: MapPin,
      titleEn: 'Corridor Tracking',
      titleAr: 'التتبع الجغرافي للممرات',
      descEn: 'Live GPS corridor visibility & border checkpoints',
      descAr: 'تتبع حي للممرات ونقاط العبور الحدودية',
    },
  ];

  return (
    <div
      className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-12"
      data-tenant-slug={tenant.slug}
      data-brand-primary={primaryColor}
      data-precision-mode={precisionMode}
    >
      {/* External Custom DB Offline / Degraded Banner */}
      {isExternalDbDegraded && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-rose-400">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {t(
                `Tenant external database status: ${routing?.last_health_status}. Live listings may be temporarily limited until the configured custom database responds.`,
                `حالة قاعدة البيانات الخارجية للمؤسسة: ${routing?.last_health_status}. قد تكون القوائم الحية محدودة مؤقتاً حتى استعادة الاتصال بالخادم المخصص.`
              )}
            </span>
          </div>
          <Link href="/enterprise#tenant-isolation-studio" className="font-bold text-amber-400 hover:underline">
            {t('Check DB Health', 'فحص اتصال القاعدة')}
          </Link>
        </div>
      )}

      {/* Tenant Isolated Hero Header */}
      <section
        className="lightable-card rounded-3xl p-7 sm:p-10 space-y-6 border"
        style={{ borderColor: `${primaryColor}45` }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {tenant.branding?.logo_url ? (
              <img
                src={tenant.branding.logo_url}
                alt={t(tenant.name_en, tenant.name_ar)}
                className="w-12 h-12 rounded-2xl object-cover border border-[var(--border-subtle)]"
              />
            ) : (
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center font-mono font-extrabold text-base text-slate-950 shrink-0"
                style={{ backgroundColor: primaryColor }}
              >
                {logoInitials}
              </div>
            )}
            <div className="space-y-0.5">
              <div className="text-xs font-semibold" style={{ color: primaryColor }}>
                {t(cfg.hero_eyebrow_en || '', cfg.hero_eyebrow_ar || '')}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono theme-muted" dir="ltr">
                <Globe2 className="w-3.5 h-3.5 text-amber-500" />
                <span>{activeDomainLabel}</span>
                <span>·</span>
                <span>/{tenant.slug}</span>
                <span>·</span>
                <span className="uppercase">{resolvedBy.replace(/_/g, ' ')}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border"
              style={{ borderColor: `${accentColor}50`, color: accentColor }}
            >
              {routing?.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB' ? (
                <Server className="w-3.5 h-3.5" />
              ) : (
                <Database className="w-3.5 h-3.5" />
              )}
              <span>{isolationBadgeLabel}</span>
            </span>
            {tenant.kyc_verified && (
              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border border-emerald-500/40 text-emerald-500">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{t('KYB Verified', 'موثق تجارياً KYB')}</span>
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8 space-y-4">
            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.12]">
              {t(cfg.hero_headline_en || tenant.name_en, cfg.hero_headline_ar || tenant.name_ar)}
            </h1>
            <p className="text-sm sm:text-base theme-muted max-w-2xl leading-relaxed">
              {t(
                cfg.hero_subheadline_en || tenant.description_en,
                cfg.hero_subheadline_ar || tenant.description_ar
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href={cfg.hero_cta_href || `/${tenant.slug}/login`}
                className="px-6 py-3 rounded-xl text-slate-950 font-extrabold text-sm whitespace-nowrap inline-flex items-center gap-2 transition-opacity hover:opacity-90"
                style={{ backgroundColor: primaryColor }}
              >
                <span>{t(cfg.hero_cta_label_en || 'Sign In', cfg.hero_cta_label_ar || 'تسجيل الدخول')}</span>
                <ArrowRight className="w-4 h-4 rtl:rotate-180" />
              </Link>
              <Link
                href={`/${tenant.slug}/admin/fleet`}
                className="px-4 py-3 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
              >
                {t('Fleet Admin Console', 'لوحة إدارة الأسطول')}
              </Link>
              <Link
                href={`/${tenant.slug}/admin/shipper`}
                className="px-4 py-3 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
              >
                {t('Shipper Admin Console', 'لوحة إدارة الشحن')}
              </Link>
              {cfg.show_registration_cta !== false && (
                <Link
                  href="/register"
                  className="px-4 py-3 rounded-xl border text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                  style={{ borderColor: `${accentColor}55`, color: accentColor }}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{t('Register Account', 'تسجيل حساب جديد')}</span>
                </Link>
              )}
              {cfg.show_demo_cta !== false && (
                <Link
                  href="/enterprise#partner-inquiry"
                  className="px-4 py-3 rounded-xl border theme-surface text-xs font-semibold whitespace-nowrap hover:border-amber-500/60 transition-colors"
                >
                  {t('Request Enterprise Demo', 'طلب عرض مؤسسي')}
                </Link>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs">
            <div className="font-bold text-sm flex items-center gap-2">
              <Building2 className="w-4 h-4 text-amber-500" />
              <span>{t('Tenant Contact & Isolation', 'بيانات التواصل والعزل')}</span>
            </div>
            <div className="space-y-1.5 theme-muted">
              <div className="flex items-center justify-between gap-2">
                <span>{t('Headquarters', 'المقر')}</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {t(tenant.city_en, tenant.city_ar)} ({tenant.country_iso2})
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{t('Subdomain', 'النطاق الفرعي')}</span>
                <span className="font-mono text-[var(--text-primary)]" dir="ltr">
                  {subdomainHost}
                </span>
              </div>
              {tenant.custom_domain && (
                <div className="flex items-center justify-between gap-2">
                  <span>{t('Custom Domain', 'النطاق المخصص')}</span>
                  <span className="font-mono text-emerald-500" dir="ltr">
                    {tenant.custom_domain}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span>{t('Dispatch Phone', 'هاتف العمليات')}</span>
                <span className="font-mono flex items-center gap-1 text-[var(--text-primary)]" dir="ltr">
                  {!user && <Lock className="w-3 h-3 text-amber-500" />}
                  {displayedPhone}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{t('DB Engine', 'محرك القاعدة')}</span>
                <span className="font-mono uppercase text-[var(--text-primary)]" dir="ltr">
                  {routing?.db_engine || 'postgresql'} · {routing?.last_health_status || 'READY'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{t('Public Tracking Precision', 'دقة التتبع العام')}</span>
                <span className="font-mono text-emerald-500" dir="ltr">
                  {precisionMode}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Tenant KPI Bar */}
      {cfg.show_escrow_metrics !== false && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              value: String(trucks.length),
              labelEn: 'Tenant Fleet Units',
              labelAr: 'شاحنات المؤسسة المعزولة',
            },
            {
              value: String(shipments.length),
              labelEn: 'Active Corridor Loads',
              labelAr: 'الشحنات النشطة',
            },
            {
              value: `${tenant.completed_trips}`,
              labelEn: 'Completed Verified Trips',
              labelAr: 'الرحلات المنجزة الموثقة',
            },
            {
              value: `${tenant.rating.toFixed(1)} / 5.0`,
              labelEn: 'Counterparty Trust Score',
              labelAr: 'تقييم الموثوقية التجارية',
            },
          ].map((kpi) => (
            <div key={kpi.labelEn} className="lightable-card rounded-2xl p-5 space-y-1">
              <div className="font-mono text-2xl font-extrabold" style={{ color: primaryColor }} dir="ltr">
                {kpi.value}
              </div>
              <div className="text-xs theme-muted">{t(kpi.labelEn, kpi.labelAr)}</div>
            </div>
          ))}
        </section>
      )}

      {/* Featured Corridors & Dedicated Portal Sections */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold">
            {t('Dedicated Tenant Portals & Corridors', 'بوابات المؤسسة والممرات الرئيسية')}
          </h2>
          <div className="flex flex-wrap gap-2">
            {(isAr ? cfg.featured_corridors_ar : cfg.featured_corridors_en)?.map((corridor) => (
              <span
                key={corridor}
                className="px-3 py-1 rounded-full text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
              >
                {corridor}
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {portalLinks.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="lightable-card rounded-2xl p-5 flex flex-col justify-between gap-4 group"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Icon className="w-5 h-5" style={{ color: primaryColor }} />
                    <ArrowUpRight className="w-4 h-4 theme-muted group-hover:text-amber-500 transition-colors" />
                  </div>
                  <div className="font-bold text-sm">{t(item.titleEn, item.titleAr)}</div>
                  <div className="text-xs theme-muted">{t(item.descEn, item.descAr)}</div>
                </div>
                <div className="text-[11px] font-mono text-amber-500" dir="ltr">
                  {item.href}
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Isolated Tenant Fleet & Loads */}
      {(cfg.show_fleet_section !== false || cfg.show_loads_section !== false) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {cfg.show_fleet_section !== false && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-lg flex items-center gap-2">
                  <Truck className="w-5 h-5" style={{ color: primaryColor }} />
                  <span>{t('Tenant Fleet Units', 'شاحنات المؤسسة')}</span>
                </h2>
                <Link href={`/${tenant.slug}/fleet`} className="text-xs font-bold text-amber-500 hover:underline">
                  {t('View All Fleet', 'عرض كامل الأسطول')}
                </Link>
              </div>
              {trucks.length === 0 ? (
                <div className="lightable-card rounded-2xl p-6 text-xs theme-muted">
                  {t(
                    'No commercial trucks are listed yet inside this isolated tenant database.',
                    'لا توجد شاحنات مسجلة حالياً في قاعدة البيانات المعزولة لهذه المؤسسة.'
                  )}
                </div>
              ) : (
                trucks.slice(0, 5).map((tr) => (
                  <Link
                    key={tr.id}
                    href={`/${tr.slug}`}
                    className="lightable-card rounded-2xl p-4 flex items-center justify-between gap-4 group"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold" style={{ color: primaryColor }} dir="ltr">
                        {tr.plate} · {tr.type}
                      </div>
                      <div className="font-bold truncate group-hover:text-amber-500 transition-colors">
                        {tr.model}
                      </div>
                      <div className="text-xs theme-muted truncate">
                        {tr.status} · {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons', 'طن')}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="font-mono font-extrabold text-amber-500" dir="ltr">
                        {formatMoney(tr.rate)}
                      </div>
                      <div className="text-[11px] theme-muted">/{t('day', 'يوم')}</div>
                    </div>
                  </Link>
                ))
              )}
            </div>
          )}

          {cfg.show_loads_section !== false && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-lg flex items-center gap-2">
                  <Package className="w-5 h-5" style={{ color: accentColor }} />
                  <span>{t('Tenant Freight Loads', 'شحنات المؤسسة')}</span>
                </h2>
                <Link href={`/${tenant.slug}/loads`} className="text-xs font-bold text-amber-500 hover:underline">
                  {t('View All Loads', 'عرض جميع الشحنات')}
                </Link>
              </div>
              {shipments.length === 0 ? (
                <div className="lightable-card rounded-2xl p-6 text-xs theme-muted">
                  {t(
                    'No open loads are currently active inside this tenant workspace.',
                    'لا توجد شحنات مفتوحة حالياً في مساحة عمل هذه المؤسسة.'
                  )}
                </div>
              ) : (
                shipments.slice(0, 5).map((ld) => (
                  <Link
                    key={ld.id}
                    href={`/${ld.slug}`}
                    className="lightable-card rounded-2xl p-4 flex items-center justify-between gap-4 group"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold text-amber-500" dir="ltr">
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
                ))
              )}
            </div>
          )}
        </section>
      )}

      {/* Optional Corridor Rate Estimator */}
      {cfg.show_rate_estimator !== false && <CorridorRateEstimator />}

      {/* Footer Isolation Strip */}
      <section className="lightable-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 text-xs theme-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-emerald-500 font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            {t('Strict Per-Tenant Data Isolation Active', 'عزل بيانات المؤسسة مفعّل بالكامل')}
          </span>
          <span>·</span>
          <span>
            {t('Powered by Trucker OS Yemen & GCC Infrastructure', 'مدعوم ببنية Trucker OS لليمن والخليج')}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/enterprise" className="text-amber-500 font-semibold hover:underline">
            {t('Configure Domain & DB', 'إعداد النطاق وقاعدة البيانات')}
          </Link>
          <Link href="/market" className="hover:underline">
            {t('Global Marketplace', 'السوق المفتوح')}
          </Link>
        </div>
      </section>
    </div>
  );
}
