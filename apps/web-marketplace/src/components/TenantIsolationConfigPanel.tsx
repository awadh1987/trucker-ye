'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Database,
  Globe2,
  Home,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  CoordinatePrecisionMode,
  TenantDbEngine,
  TenantDbIsolationMode,
  TenantDbRoutingPublic,
  TenantHomeConfig,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';

export interface TenantIsolationEditorProps {
  mode: 'super_admin' | 'enterprise';
  tenantSlug?: string;
  initialSubdomain?: string;
  initialCustomDomain?: string;
  initialHomeConfig?: TenantHomeConfig;
  initialDbRouting?: TenantDbRoutingPublic;
  onRequire2faSave?: (slug: string, payload: Record<string, unknown>) => void;
  onSaved?: () => void;
}

interface HealthFeedback {
  ok: boolean;
  status: string;
  latencyMs: number;
  targetMasked: string;
  message: string;
  pgVersion?: string;
  postgisAvailable?: boolean;
}

export function TenantIsolationConfigPanel({
  mode,
  tenantSlug: propSlug,
  initialSubdomain,
  initialCustomDomain,
  initialHomeConfig,
  initialDbRouting,
  onRequire2faSave,
  onSaved,
}: TenantIsolationEditorProps) {
  const { t, apiBase, user } = useTrucker();
  const [selectedSlug, setSelectedSlug] = useState(propSlug || user?.tenant_slug || '');
  const [availableTenants, setAvailableTenants] = useState<
    { slug: string; nameEn: string; nameAr: string }[]
  >([]);
  const [subdomain, setSubdomain] = useState(initialSubdomain || propSlug || '');
  const [customDomain, setCustomDomain] = useState(initialCustomDomain || '');
  const [isolationMode, setIsolationMode] = useState<TenantDbIsolationMode>(
    initialDbRouting?.isolation_mode || 'ISOLATED_LOCAL_DB'
  );
  const [dbEngine, setDbEngine] = useState<TenantDbEngine>(
    initialDbRouting?.db_engine || 'postgresql'
  );
  const [externalDsn, setExternalDsn] = useState('');
  const [maskedDsn, setMaskedDsn] = useState(initialDbRouting?.external_dsn_masked || '');
  const [brandPrimary, setBrandPrimary] = useState('#F59E0B');
  const [brandAccent, setBrandAccent] = useState('#10B981');
  const [brandLogoInitials, setBrandLogoInitials] = useState('');
  const [brandLogoUrl, setBrandLogoUrl] = useState('');
  const [brandTaglineEn, setBrandTaglineEn] = useState('');
  const [brandTaglineAr, setBrandTaglineAr] = useState('');
  const [precisionMode, setPrecisionMode] = useState<CoordinatePrecisionMode>(
    initialHomeConfig?.coordinate_precision_mode || 'CITY_LEVEL'
  );
  const [heroHeadlineEn, setHeroHeadlineEn] = useState(initialHomeConfig?.hero_headline_en || '');
  const [heroHeadlineAr, setHeroHeadlineAr] = useState(initialHomeConfig?.hero_headline_ar || '');
  const [heroSubEn, setHeroSubEn] = useState(initialHomeConfig?.hero_subheadline_en || '');
  const [heroSubAr, setHeroSubAr] = useState(initialHomeConfig?.hero_subheadline_ar || '');
  const [corridorsEn, setCorridorsEn] = useState(
    (initialHomeConfig?.featured_corridors_en || []).join(', ')
  );
  const [corridorsAr, setCorridorsAr] = useState(
    (initialHomeConfig?.featured_corridors_ar || []).join('، ')
  );
  const [showFleet, setShowFleet] = useState(initialHomeConfig?.show_fleet_section !== false);
  const [showLoads, setShowLoads] = useState(initialHomeConfig?.show_loads_section !== false);
  const [showEstimator, setShowEstimator] = useState(
    initialHomeConfig?.show_rate_estimator !== false
  );

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [health, setHealth] = useState<HealthFeedback | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (propSlug) {
      setSelectedSlug(propSlug);
      setSubdomain(initialSubdomain || propSlug);
      setCustomDomain(initialCustomDomain || '');
      setIsolationMode(initialDbRouting?.isolation_mode || 'ISOLATED_LOCAL_DB');
      setDbEngine(initialDbRouting?.db_engine || 'sqlite');
      setMaskedDsn(initialDbRouting?.external_dsn_masked || '');
      setExternalDsn('');
      setHeroHeadlineEn(initialHomeConfig?.hero_headline_en || '');
      setHeroHeadlineAr(initialHomeConfig?.hero_headline_ar || '');
      setHeroSubEn(initialHomeConfig?.hero_subheadline_en || '');
      setHeroSubAr(initialHomeConfig?.hero_subheadline_ar || '');
      setCorridorsEn((initialHomeConfig?.featured_corridors_en || []).join(', '));
      setCorridorsAr((initialHomeConfig?.featured_corridors_ar || []).join('، '));
      setShowFleet(initialHomeConfig?.show_fleet_section !== false);
      setShowLoads(initialHomeConfig?.show_loads_section !== false);
      setShowEstimator(initialHomeConfig?.show_rate_estimator !== false);
      setHealth(null);
      setStatusMsg(null);
    }
  }, [propSlug, initialSubdomain, initialCustomDomain, initialDbRouting, initialHomeConfig]);

  useEffect(() => {
    if (mode !== 'enterprise' || !user) return;
    let active = true;
    const qs = selectedSlug ? `?tenant_slug=${encodeURIComponent(selectedSlug)}` : '';
    fetch(`${apiBase}/v2/enterprise/tenant-config${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        setSelectedSlug(d.tenantSlug || '');
        setSubdomain(d.subdomain || d.tenantSlug || '');
        setCustomDomain(d.customDomain || '');
        setIsolationMode(d.dbRouting?.isolation_mode || 'ISOLATED_LOCAL_DB');
        setDbEngine(d.dbRouting?.db_engine || 'postgresql');
        setMaskedDsn(d.dbRouting?.external_dsn_masked || '');
        if (d.branding?.primary_color) setBrandPrimary(d.branding.primary_color);
        if (d.branding?.accent_color) setBrandAccent(d.branding.accent_color);
        if (d.branding?.logo_initials) setBrandLogoInitials(d.branding.logo_initials);
        if (d.branding?.logo_url) setBrandLogoUrl(d.branding.logo_url);
        if (d.branding?.tagline_en) setBrandTaglineEn(d.branding.tagline_en);
        if (d.branding?.tagline_ar) setBrandTaglineAr(d.branding.tagline_ar);
        setPrecisionMode(d.homeConfig?.coordinate_precision_mode || 'CITY_LEVEL');
        setHeroHeadlineEn(d.homeConfig?.hero_headline_en || '');
        setHeroHeadlineAr(d.homeConfig?.hero_headline_ar || '');
        setHeroSubEn(d.homeConfig?.hero_subheadline_en || '');
        setHeroSubAr(d.homeConfig?.hero_subheadline_ar || '');
        setCorridorsEn((d.homeConfig?.featured_corridors_en || []).join(', '));
        setCorridorsAr((d.homeConfig?.featured_corridors_ar || []).join('، '));
        setShowFleet(d.homeConfig?.show_fleet_section !== false);
        setShowLoads(d.homeConfig?.show_loads_section !== false);
        setShowEstimator(d.homeConfig?.show_rate_estimator !== false);
        if (Array.isArray(d.availableTenants)) setAvailableTenants(d.availableTenants);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode, apiBase, user, selectedSlug]);

  function buildPayload(): Record<string, unknown> {
    return {
      tenant_slug: selectedSlug,
      subdomain: subdomain.trim() || selectedSlug,
      custom_domain: customDomain.trim() || null,
      isolation_mode: isolationMode,
      db_engine: dbEngine,
      ...(externalDsn.trim() ? { external_dsn: externalDsn.trim() } : {}),
      branding: {
        primary_color: brandPrimary.trim() || '#F59E0B',
        accent_color: brandAccent.trim() || '#10B981',
        ...(brandLogoInitials.trim() ? { logo_initials: brandLogoInitials.trim().slice(0, 4).toUpperCase() } : {}),
        ...(brandLogoUrl.trim() ? { logo_url: brandLogoUrl.trim() } : {}),
        ...(brandTaglineEn.trim() ? { tagline_en: brandTaglineEn.trim() } : {}),
        ...(brandTaglineAr.trim() ? { tagline_ar: brandTaglineAr.trim() } : {}),
      },
      home_config: {
        enabled: true,
        hero_headline_en: heroHeadlineEn.trim() || undefined,
        hero_headline_ar: heroHeadlineAr.trim() || undefined,
        hero_subheadline_en: heroSubEn.trim() || undefined,
        hero_subheadline_ar: heroSubAr.trim() || undefined,
        featured_corridors_en: corridorsEn
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        featured_corridors_ar: corridorsAr
          .split(/[،,]/)
          .map((x) => x.trim())
          .filter(Boolean),
        show_fleet_section: showFleet,
        show_loads_section: showLoads,
        show_rate_estimator: showEstimator,
        show_escrow_metrics: true,
        show_registration_cta: true,
        show_demo_cta: true,
        coordinate_precision_mode: precisionMode,
      },
    };
  }

  async function handleTestConnectivity() {
    if (!selectedSlug) return;
    setTesting(true);
    setHealth(null);
    setStatusMsg(null);
    try {
      const endpoint =
        mode === 'super_admin'
          ? `${apiBase}/v2/admin/super/tenants/${encodeURIComponent(selectedSlug)}/db-health`
          : `${apiBase}/v2/enterprise/tenant-db-health`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_slug: selectedSlug,
          isolation_mode: isolationMode,
          ...(externalDsn.trim() ? { external_dsn: externalDsn.trim() } : {}),
          bootstrap_schema: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ tone: 'err', text: data?.detail || 'Connectivity check failed.' });
      } else if (data?.health) {
        setHealth(data.health as HealthFeedback);
        if (data.dbRouting?.external_dsn_masked) {
          setMaskedDsn(data.dbRouting.external_dsn_masked);
        }
      }
    } catch {
      setStatusMsg({ tone: 'err', text: 'Network error testing database connectivity.' });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSlug) return;
    setStatusMsg(null);
    const payload = buildPayload();

    if (mode === 'super_admin' && onRequire2faSave) {
      onRequire2faSave(selectedSlug, payload);
      setExternalDsn('');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${apiBase}/v2/enterprise/tenant-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ tone: 'err', text: data?.detail || 'Failed to save configuration.' });
      } else {
        setExternalDsn('');
        if (data.dbRouting?.external_dsn_masked) {
          setMaskedDsn(data.dbRouting.external_dsn_masked);
        }
        setStatusMsg({
          tone: 'ok',
          text: t(
            `Saved domain, home page & DB isolation settings for /${selectedSlug}.`,
            `تم حفظ إعدادات النطاق والصفحة الرئيسية وعزل قاعدة البيانات للمؤسسة /${selectedSlug}.`
          ),
        });
        onSaved?.();
      }
    } catch {
      setStatusMsg({ tone: 'err', text: 'Network error saving tenant configuration.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="theme-card rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm sm:text-base font-extrabold flex items-center gap-2">
            <Database className="w-4 h-4 text-amber-500" />
            <span>
              {t(
                'Isolated Tenant DB, Custom Domain & Home Page Studio',
                'استوديو قاعدة البيانات المعزولة والنطاق المخصص والصفحة الرئيسية'
              )}
            </span>
          </h3>
          <p className="text-xs theme-muted">
            {t(
              'Priority resolution: Custom Domain (Host) → Subdomain (<slug>.trucker-ye.online) → /<slug>. External DSNs are AES-256-GCM encrypted at rest.',
              'أولوية التوجيه: النطاق المخصص ← النطاق الفرعي ← الرابط /<slug>. تُشفّر روابط قواعد البيانات الخارجية بـ AES-256-GCM.'
            )}
          </p>
        </div>
        {selectedSlug && (
          <Link
            href={`/${selectedSlug}`}
            className="text-xs font-mono font-bold text-amber-500 hover:underline"
            dir="ltr"
          >
            Preview /{selectedSlug} ↗
          </Link>
        )}
      </div>

      {mode === 'enterprise' && availableTenants.length > 1 && (
        <div className="space-y-1">
          <label className="text-xs font-semibold block">
            {t('Select Organization (<slug>)', 'اختر المؤسسة (<slug>)')}
          </label>
          <select
            value={selectedSlug}
            onChange={(e) => setSelectedSlug(e.target.value)}
            className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full sm:w-80"
          >
            {availableTenants.map((item) => (
              <option key={item.slug} value={item.slug}>
                /{item.slug} — {item.nameEn}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Domain & Subdomain Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1">
          <label className="text-xs font-semibold flex items-center gap-1.5">
            <Globe2 className="w-3.5 h-3.5 text-amber-500" />
            <span>{t('Subdomain Label', 'النطاق الفرعي')}</span>
          </label>
          <div className="flex items-center gap-1.5">
            <input
              value={subdomain}
              onChange={(e) => setSubdomain(e.target.value)}
              placeholder={selectedSlug || 'tenant-slug'}
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono flex-1"
            />
            <span className="text-xs font-mono theme-muted shrink-0" dir="ltr">
              .trucker-ye.online
            </span>
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-semibold flex items-center gap-1.5">
            <Globe2 className="w-3.5 h-3.5 text-emerald-500" />
            <span>{t('Custom Domain (FQDN)', 'النطاق المخصص')}</span>
          </label>
          <input
            value={customDomain}
            onChange={(e) => setCustomDomain(e.target.value)}
            placeholder="freight.company-domain.com"
            dir="ltr"
            className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
          />
          <p className="text-[11px] theme-muted">
            {t(
              'Point a DNS CNAME to trucker-ye.online (or A record) and provision TLS via Certbot + Nginx virtual host.',
              'وجّه سجل DNS CNAME نحو trucker-ye.online ثم فعّل شهادة TLS عبر Certbot و Nginx.'
            )}
          </p>
        </div>
      </div>

      {/* Database Isolation & External Custom Server DB */}
      <div className="rounded-2xl border border-[var(--border-subtle)] p-4 space-y-4">
        <div className="font-bold text-xs flex items-center gap-2">
          <Server className="w-4 h-4 text-amber-500" />
          <span>{t('Database Isolation & External Custom Server DB', 'عزل قاعدة البيانات والخادم الخارجي')}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Isolation Mode', 'وضع العزل')}</label>
            <select
              value={isolationMode}
              onChange={(e) => setIsolationMode(e.target.value as TenantDbIsolationMode)}
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            >
              <option value="ISOLATED_LOCAL_DB">ISOLATED_LOCAL_DB (Dedicated PostgreSQL DB: trucker_tenant_&lt;slug&gt;)</option>
              <option value="EXTERNAL_CUSTOM_SERVER_DB">EXTERNAL_CUSTOM_SERVER_DB (External Custom PostgreSQL Server)</option>
              <option value="SHARED_FALLBACK">SHARED_FALLBACK (Central Platform PostgreSQL)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Database Engine', 'محرك القاعدة')}</label>
            <select
              value={dbEngine}
              onChange={(e) => setDbEngine(e.target.value as TenantDbEngine)}
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            >
              <option value="postgresql">postgresql (Primary · asyncpg + PostGIS)</option>
              <option value="sqlite">sqlite (Legacy / Fallback WAL)</option>
            </select>
          </div>
        </div>

        {isolationMode === 'EXTERNAL_CUSTOM_SERVER_DB' && (
          <div className="space-y-1.5">
            <label className="text-xs font-semibold block">
              {t('External Custom Server DSN (Encrypted at Rest)', 'رابط الخادم الخارجي DSN (مشفر)')}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={externalDsn}
              onChange={(e) => setExternalDsn(e.target.value)}
              placeholder="postgresql+asyncpg://user:pass@db.tenant-host.com:5432/tenant_db"
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            />
            {maskedDsn && (
              <div className="text-[11px] font-mono text-emerald-500 flex items-center gap-1.5" dir="ltr">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Saved (redacted): {maskedDsn}</span>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={testing || !selectedSlug}
            onClick={handleTestConnectivity}
            className="px-3.5 py-2 rounded-xl border border-amber-500/40 text-amber-500 hover:bg-amber-500/10 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
            <span>{t('Test DB Connectivity & Bootstrap Schema', 'اختبار الاتصال وتهيئة الجداول')}</span>
          </button>

          {health && (
            <div
              className={`text-xs font-mono inline-flex items-center gap-1.5 ${
                health.ok ? 'text-emerald-500' : 'text-rose-500'
              }`}
              dir="ltr"
            >
              {health.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
              <span>
                {health.status} ({health.latencyMs}ms) · {health.targetMasked} — {health.message}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Custom Brand Identity & Tracking Precision */}
      <div className="rounded-2xl border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="font-bold text-xs flex items-center gap-2">
          <Home className="w-4 h-4 text-emerald-500" />
          <span>{t('Custom Brand Identity & Public Tracking Precision', 'الهوية التجارية المخصصة ودقة التتبع العام')}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] theme-muted block">{t('Primary Color', 'اللون الرئيسي')}</label>
            <input
              value={brandPrimary}
              onChange={(e) => setBrandPrimary(e.target.value)}
              placeholder="#F59E0B"
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] theme-muted block">{t('Accent Color', 'اللون الثانوي')}</label>
            <input
              value={brandAccent}
              onChange={(e) => setBrandAccent(e.target.value)}
              placeholder="#10B981"
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] theme-muted block">{t('Logo Mark / Initials', 'رمز الشعار')}</label>
            <input
              value={brandLogoInitials}
              onChange={(e) => setBrandLogoInitials(e.target.value)}
              placeholder="TR"
              dir="ltr"
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] theme-muted block">{t('Coordinate Precision', 'دقة الإحداثيات')}</label>
            <select
              value={precisionMode}
              onChange={(e) => setPrecisionMode(e.target.value as CoordinatePrecisionMode)}
              className="theme-input rounded-xl px-3 py-2 text-xs font-mono w-full"
            >
              <option value="CITY_LEVEL">CITY_LEVEL (Safe Public)</option>
              <option value="LIVE_SHIPMENT">LIVE_SHIPMENT (Exact GPS)</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            value={brandLogoUrl}
            onChange={(e) => setBrandLogoUrl(e.target.value)}
            placeholder="https://.../logo.png"
            dir="ltr"
            className="theme-input rounded-xl px-3 py-2 text-xs font-mono"
          />
          <input
            value={brandTaglineEn}
            onChange={(e) => setBrandTaglineEn(e.target.value)}
            placeholder={t('Brand Tagline (EN)', 'شعار العلامة التجارية (EN)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={brandTaglineAr}
            onChange={(e) => setBrandTaglineAr(e.target.value)}
            placeholder={t('Brand Tagline (AR)', 'شعار العلامة التجارية (AR)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
        </div>
      </div>

      {/* Isolated Tenant Home Page Copy */}
      <div className="rounded-2xl border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="font-bold text-xs flex items-center gap-2">
          <Home className="w-4 h-4 text-amber-500" />
          <span>{t('Tenant Home Page Copy & Sections', 'إعدادات الصفحة الرئيسية المعزولة')}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            value={heroHeadlineEn}
            onChange={(e) => setHeroHeadlineEn(e.target.value)}
            placeholder={t('Hero Headline (EN)', 'العنوان الرئيسي (EN)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={heroHeadlineAr}
            onChange={(e) => setHeroHeadlineAr(e.target.value)}
            placeholder={t('Hero Headline (AR)', 'العنوان الرئيسي (AR)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={heroSubEn}
            onChange={(e) => setHeroSubEn(e.target.value)}
            placeholder={t('Hero Subheadline (EN)', 'الوصف الترويجي (EN)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={heroSubAr}
            onChange={(e) => setHeroSubAr(e.target.value)}
            placeholder={t('Hero Subheadline (AR)', 'الوصف الترويجي (AR)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={corridorsEn}
            onChange={(e) => setCorridorsEn(e.target.value)}
            placeholder={t('Featured Corridors EN (comma-separated)', 'الممرات الرئيسية بالإنجليزية (مفصولة بفاصلة)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={corridorsAr}
            onChange={(e) => setCorridorsAr(e.target.value)}
            placeholder={t('Featured Corridors AR (comma-separated)', 'الممرات الرئيسية بالعربية (مفصولة بفاصلة)')}
            className="theme-input rounded-xl px-3 py-2 text-xs"
          />
        </div>

        <div className="flex flex-wrap gap-4 text-xs pt-1">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showFleet} onChange={(e) => setShowFleet(e.target.checked)} />
            <span>{t('Show Fleet Section', 'إظهار الأسطول')}</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showLoads} onChange={(e) => setShowLoads(e.target.checked)} />
            <span>{t('Show Loads Section', 'إظهار الشحنات')}</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showEstimator}
              onChange={(e) => setShowEstimator(e.target.checked)}
            />
            <span>{t('Show Corridor Estimator', 'إظهار حاسبة الممرات')}</span>
          </label>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`text-xs font-semibold ${
            statusMsg.tone === 'ok' ? 'text-emerald-500' : 'text-rose-500'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving || !selectedSlug}
          className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs cursor-pointer"
        >
          {mode === 'super_admin'
            ? t('Save Domain, Home & DB Config (2FA)', 'حفظ النطاق وقاعدة البيانات (2FA)')
            : saving
              ? t('Saving...', 'جاري الحفظ...')
              : t('Save Tenant Isolation & Home Settings', 'حفظ إعدادات العزل والصفحة الرئيسية')}
        </button>
      </div>
    </form>
  );
}
