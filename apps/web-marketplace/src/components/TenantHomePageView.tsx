'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  FileText,
  Globe2,
  LayoutDashboard,
  LogIn,
  MapPin,
  Package,
  Phone,
  Server,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  VIEWER_PERSONA_PROFILES,
  formatTruckPrimaryPrice,
  getTenantCapabilityProfile,
  isTenantKybApproved,
  resolveTenantBillingFinanceProfile,
  resolveViewerPersona,
  type ShipmentSummary,
  type TenantDbRoutingPublic,
  type TenantHomeConfig,
  type TenantPublicProfile,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { TenantStandaloneShell } from './TenantStandaloneShell';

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
  const { t, locale, formatMoney, user, isStandaloneTenantHost } = useTrucker();
  const isAr = locale === 'ar';
  const capability = useMemo(
    () => getTenantCapabilityProfile(tenant.tenant_type),
    [tenant.tenant_type]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(capability.canonicalType),
    [capability.canonicalType]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const billingProfile = useMemo(
    () => resolveTenantBillingFinanceProfile(capability.canonicalType),
    [capability.canonicalType]
  );

  const cfg: TenantHomeConfig = useMemo(
    () => ({
      enabled: homeConfig?.enabled ?? tenant.home_config?.enabled ?? true,
      hero_eyebrow_en:
        homeConfig?.hero_eyebrow_en ||
        tenant.home_config?.hero_eyebrow_en ||
        `${tenant.tenant_type} · Official Organization Portal · Yemen & GCC`,
      hero_eyebrow_ar:
        homeConfig?.hero_eyebrow_ar ||
        tenant.home_config?.hero_eyebrow_ar ||
        `البوابة الرسمية المستقلة للمؤسسة · اليمن والخليج`,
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
      show_escrow_metrics: homeConfig?.show_escrow_metrics ?? tenant.home_config?.show_escrow_metrics ?? true,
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
  const primaryColor = tenant.branding?.primary_color || '#d97706';
  const accentColor = tenant.branding?.accent_color || '#10b981';
  const logoInitials = tenant.branding?.logo_initials || tenant.name_en.slice(0, 2).toUpperCase();
  const subdomainHost = `${tenant.subdomain || tenant.slug}.trucker-ye.online`;
  const activeDomainLabel = tenant.custom_domain || subdomainHost;
  const isExternalDbDegraded =
    routing?.last_health_status === 'UNREACHABLE' || routing?.last_health_status === 'DEGRADED';

  const isTenantAuthed = Boolean(
    user &&
      (user.role === 'SUPER_ADMIN' ||
        user.role === 'PLATFORM_OPS' ||
        (user.tenant_slug || '').toLowerCase() === tenant.slug.toLowerCase())
  );

  const hrefFor = (subpath: string): string => {
    const clean = subpath === '/' ? '' : subpath.startsWith('/') ? subpath : `/${subpath}`;
    if (isStandaloneTenantHost) {
      return clean || '/';
    }
    return `/${tenant.slug}${clean}`;
  };

  const contactPhone = cfg.support_phone || tenant.contact_phone || '';
  const waDigits = contactPhone.replace(/[^\d]/g, '');

  const isolationBadgeLabel =
    routing?.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB'
      ? t('Dedicated External DB', 'قاعدة بيانات خادم خارجي')
      : routing?.isolation_mode === 'ISOLATED_LOCAL_DB' || dataSource === 'ISOLATED_LOCAL_DB'
        ? t('Dedicated Isolated DB', 'قاعدة بيانات مستقلة معزولة')
        : t('Sovereign Tenant Workspace', 'مساحة مؤسسية مستقلة');

  return (
    <TenantStandaloneShell tenant={tenant} activeNav="home" supportPhone={contactPhone}>
      <div
        className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-10"
        data-tenant-slug={tenant.slug}
        data-brand-primary={primaryColor}
        data-resolved-by={resolvedBy}
      >
        {/* External DB Degraded Warning */}
        {isExternalDbDegraded && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-5 py-3.5 flex flex-wrap items-center gap-2 text-xs text-rose-700 dark:text-rose-400 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {t(
                `Database status: ${routing?.last_health_status}. Some live records may be temporarily unavailable.`,
                `حالة قاعدة البيانات: ${routing?.last_health_status}. قد تكون بعض السجلات الحية غير متاحة مؤقتاً.`
              )}
            </span>
          </div>
        )}

        {/* Standalone Branded Company Hero */}
        <section
          className="lightable-card rounded-3xl p-7 sm:p-10 space-y-7 border"
          style={{ borderColor: `${primaryColor}45` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              {tenant.branding?.logo_url ? (
                <img
                  src={tenant.branding.logo_url}
                  alt={t(tenant.name_en, tenant.name_ar)}
                  className="w-14 h-14 rounded-2xl object-cover border border-[var(--border-subtle)]"
                />
              ) : (
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center font-mono font-extrabold text-lg text-slate-950 shrink-0 shadow-md"
                  style={{ backgroundColor: primaryColor }}
                >
                  {logoInitials}
                </div>
              )}
              <div className="space-y-0.5">
                <div className="text-xs font-bold" style={{ color: primaryColor }}>
                  {t(cfg.hero_eyebrow_en || '', cfg.hero_eyebrow_ar || '')}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono theme-muted" dir="ltr">
                  <Globe2 className="w-3.5 h-3.5 text-amber-500" />
                  <span>{activeDomainLabel}</span>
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
              {isTenantKybApproved(tenant) ? (
                <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{t('Approved', 'معتمد رسمياً')}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400">
                  <span>{t('Pending Verification', 'قيد المراجعة والتوثيق')}</span>
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-8 space-y-5">
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.14]">
                {t(cfg.hero_headline_en || tenant.name_en, cfg.hero_headline_ar || tenant.name_ar)}
              </h1>
              <p className="text-sm sm:text-base theme-muted max-w-2xl leading-relaxed">
                {t(
                  cfg.hero_subheadline_en || tenant.description_en,
                  cfg.hero_subheadline_ar || tenant.description_ar
                )}
              </p>

              {/* Primary Standalone CTAs: Client Portal & Operations Login */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href={hrefFor('/client-portal')}
                  className="px-6 py-3.5 rounded-xl text-slate-950 font-extrabold text-sm whitespace-nowrap inline-flex items-center gap-2 transition-opacity hover:opacity-90 shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <FileText className="w-4 h-4 shrink-0" />
                  <span>{t('Client Portal', 'بوابة العملاء')}</span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </Link>

                <Link
                  href={isTenantAuthed ? hrefFor('/portal') : hrefFor('/login')}
                  prefetch={false}
                  className="px-6 py-3.5 rounded-xl border border-[var(--border-subtle)] theme-surface font-extrabold text-sm whitespace-nowrap inline-flex items-center gap-2 hover:border-amber-500/60 transition-colors"
                >
                  {isTenantAuthed ? (
                    <>
                      <LayoutDashboard className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>{t('Operations Workspace', 'لوحة الإدارة والتشغيل')}</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>{t('Operations Login', 'دخول الإدارة والتشغيل')}</span>
                    </>
                  )}
                </Link>

                {waDigits && (
                  <a
                    href={`https://wa.me/${waDigits}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-5 py-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 font-bold text-sm whitespace-nowrap inline-flex items-center gap-2 hover:bg-emerald-500/20 transition-colors"
                  >
                    <Phone className="w-4 h-4 shrink-0" />
                    <span>{t('WhatsApp Dispatch', 'تواصل واتساب مباشر')}</span>
                  </a>
                )}
              </div>
            </div>

            {/* Company Profile & Direct Contact Card */}
            <div className="lg:col-span-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs">
              <div className="font-bold text-sm flex items-center gap-2">
                <Building2 className="w-4 h-4" style={{ color: primaryColor }} />
                <span>{t('Company Profile & Contact', 'بيانات المؤسسة والتواصل')}</span>
              </div>
              <div className="space-y-2 theme-muted">
                <div className="flex items-center justify-between gap-2">
                  <span>{t('Headquarters', 'المقر الرئيسي')}</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {t(tenant.city_en, tenant.city_ar)} ({tenant.country_iso2})
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>{t('Official Domain', 'النطاق الرسمي')}</span>
                  <span className="font-mono text-[var(--text-primary)]" dir="ltr">
                    {activeDomainLabel}
                  </span>
                </div>
                {contactPhone && (
                  <div className="flex items-center justify-between gap-2">
                    <span>{t('WhatsApp / Phone', 'الهاتف / واتساب')}</span>
                    <a
                      href={`https://wa.me/${waDigits}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono font-bold text-emerald-500 hover:underline"
                      dir="ltr"
                    >
                      {contactPhone}
                    </a>
                  </div>
                )}
                {capability.showsFleetWidgets ? (
                  <div className="flex items-center justify-between gap-2">
                    <span>{t('Active Fleet Units', 'شاحنات الأسطول')}</span>
                    <span className="font-mono font-bold text-[var(--text-primary)]" dir="ltr">
                      {trucks.length}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span>{t('Workspace Scope', 'نطاق المؤسسة')}</span>
                    <span className="font-bold text-amber-400">
                      {t(personaMeta.workspaceBadgeEn, personaMeta.workspaceBadgeAr)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Corridor Coverage Strip */}
        {(cfg.featured_corridors_en?.length || cfg.featured_corridors_ar?.length) ? (
          <section className="lightable-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 font-extrabold text-sm">
              <MapPin className="w-4 h-4" style={{ color: primaryColor }} />
              <span>{t('Corridor Coverage', 'نطاق الممرات وخطوط النقل')}</span>
            </div>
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
          </section>
        ) : null}

        {/* Real Tenant Fleet Showcase (Strictly ONLY for fleet-capable tenants; non-fleet tenants see persona-matched operations overview) */}
        {capability.showsFleetWidgets && cfg.show_fleet_section !== false ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold flex items-center gap-2">
                  <Truck className="w-5 h-5" style={{ color: primaryColor }} />
                  <span>{t('Fleet & Transport Services', 'الأسطول وخدمات النقل المتاحة')}</span>
                </h2>
                <p className="text-xs theme-muted mt-0.5">
                  {t(
                    'Live commercial units operated exclusively by this organization.',
                    'الوحدات التجارية الحية المشغّلة حصرياً عبر هذه المؤسسة.'
                  )}
                </p>
              </div>
              <Link
                href={hrefFor('/client-portal')}
                className="text-xs font-bold hover:underline inline-flex items-center gap-1"
                style={{ color: primaryColor }}
              >
                <span>{t('Request a Shipment Quote', 'اطلب تسعيرة شحن')}</span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
              </Link>
            </div>

            {trucks.length === 0 ? (
              <div className="lightable-card rounded-2xl p-6 text-xs theme-muted">
                {t(
                  'Contact us via the Client Portal to request transport capacity on your preferred corridor.',
                  'تواصل معنا عبر بوابة العملاء لطلب خدمات النقل على المسار المطلوب.'
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {trucks.map((tr) => {
                  const priced = formatTruckPrimaryPrice(tr, formatMoney, isAr);
                  return (
                    <div
                      key={tr.id}
                      className="lightable-card rounded-2xl p-5 flex flex-col justify-between gap-4 border border-[var(--border-subtle)]"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-extrabold" style={{ color: primaryColor }} dir="ltr">
                            {tr.plate}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500">
                            {tr.status}
                          </span>
                        </div>
                        <div className="font-extrabold text-base">{tr.model}</div>
                        <div className="text-xs theme-muted">
                          {tr.type} · {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons', 'طن')}
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {tr.gcc_cross_border_approved && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold border border-sky-500/35 text-sky-700 dark:text-sky-400">
                              {t('GCC Cross-Border', 'عبور خليجي معتمد')}
                            </span>
                          )}
                          {tr.has_reefer_unit && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold border border-cyan-500/35 text-cyan-700 dark:text-cyan-400">
                              {t('Reefer Cold-Chain', 'مبرد')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono font-extrabold text-amber-500 text-sm" dir="ltr">
                            {priced.headline}
                          </div>
                          <div className="text-[10px] theme-muted">{priced.subline || priced.modeLabel}</div>
                        </div>
                        <Link
                          href={hrefFor('/client-portal')}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-950"
                          style={{ backgroundColor: primaryColor }}
                        >
                          {t('Book / Request', 'حجز / طلب')}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <section className="rounded-3xl bg-slate-950/95 border border-amber-500/30 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{t(billingProfile.billingBadgeEn, billingProfile.billingBadgeAr)}</span>
              </div>
              <h2 className="text-lg font-extrabold text-slate-100">
                {t(personaMeta.deskTitleEn, personaMeta.deskTitleAr)}
              </h2>
              <p className="text-xs text-slate-400 max-w-2xl">
                {t(personaMeta.deskSubtitleEn, personaMeta.deskSubtitleAr)}
              </p>
            </div>
            <Link
              href={hrefFor('/client-portal')}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-2 transition-colors self-start md:self-center"
            >
              <span>{t('Open Partner & Client Portal', 'فتح بوابة الشركاء والعملاء')}</span>
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
            </Link>
          </section>
        )}

        {/* Active Shipments Showcase (Authenticated Tenant Members Only) */}
        {isTenantAuthed && shipments.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-xl font-extrabold flex items-center gap-2">
              <Package className="w-5 h-5" style={{ color: accentColor }} />
              <span>{t('Active Organization Shipments', 'الشحنات النشطة للمؤسسة')}</span>
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {shipments.slice(0, 6).map((ld) => (
                <div
                  key={ld.id}
                  className="lightable-card rounded-2xl p-4 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-amber-500" dir="ltr">
                      {ld.ref} · {ld.status}
                    </div>
                    <div className="font-bold truncate">{t(ld.titleEn, ld.titleAr)}</div>
                    <div className="text-xs theme-muted truncate">
                      {t(ld.route, ld.routeAr || ld.route)}
                    </div>
                  </div>
                  <div className="font-mono font-extrabold text-emerald-500 text-sm shrink-0" dir="ltr">
                    {formatMoney(ld.rate)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Trust & Sovereign Isolation Strip */}
        <section className="lightable-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 text-xs theme-muted">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-emerald-500 font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              {t('Isolated Organization Infrastructure', 'بنية مؤسسية مستقلة ومعزولة بالكامل')}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <Link href={hrefFor('/client-portal')} className="font-bold text-amber-500 hover:underline">
              {t('Client Portal', 'بوابة العملاء')}
            </Link>
            <Link
              href={isTenantAuthed ? hrefFor('/portal') : hrefFor('/login')}
              prefetch={false}
              className="font-bold hover:underline"
            >
              {isTenantAuthed
                ? t('Operations Workspace', 'الإدارة والتشغيل')
                : t('Operations Login', 'دخول الإدارة')}
            </Link>
          </div>
        </section>
      </div>
    </TenantStandaloneShell>
  );
}
