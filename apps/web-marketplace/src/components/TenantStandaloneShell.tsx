'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  FileText,
  Globe,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Phone,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  isTenantKybApproved,
  type CurrencyCode,
  type TenantPublicProfile,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { AiVoiceConciergeHub } from './AiVoiceConciergeHub';
import { GlassSelect } from './GlassSelect';
import { NotificationInboxBell } from './NotificationInboxBell';

const CURRENCY_SHORT: Record<CurrencyCode, { en: string; ar: string }> = Object.fromEntries(
  CURRENCY_CODES.map((code) => [
    code,
    { en: CURRENCY_SPECS[code].shortLabelEn, ar: CURRENCY_SPECS[code].shortLabelAr },
  ])
) as Record<CurrencyCode, { en: string; ar: string }>;

interface TenantStandaloneShellProps {
  tenant: TenantPublicProfile;
  activeNav?: 'home' | 'client-portal' | 'portal' | 'login';
  supportPhone?: string;
  children: React.ReactNode;
}

export function TenantStandaloneShell({
  tenant,
  activeNav = 'home',
  supportPhone,
  children,
}: TenantStandaloneShellProps) {
  const {
    locale,
    setLocale,
    currency,
    setCurrency,
    fxRates,
    theme,
    setTheme,
    user,
    logout,
    t,
    isStandaloneTenantHost,
  } = useTrucker();
  const [mobileOpen, setMobileOpen] = useState(false);

  const primaryColor = tenant.branding?.primary_color || '#d97706';
  const accentColor = tenant.branding?.accent_color || '#10b981';
  const logoInitials = tenant.branding?.logo_initials || tenant.name_en.slice(0, 2).toUpperCase();
  const subdomainHost = `${tenant.subdomain || tenant.slug}.trucker-ye.online`;

  // Bind dynamic browser favicon & document title to the active tenant's real brand identity
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const brandName = locale === 'ar' ? tenant.name_ar || tenant.name_en : tenant.name_en || tenant.name_ar;
    if (brandName) {
      document.title = `${brandName} | Trucker OS`;
    }
    const fav = (tenant.branding?.logo_url || '').trim();
    if (!fav) return;
    for (const rel of ['icon', 'shortcut icon', 'apple-touch-icon']) {
      let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      if (!link) {
        link = document.createElement('link');
        link.rel = rel;
        document.head.appendChild(link);
      }
      if (link.getAttribute('href') !== fav) {
        link.setAttribute('href', fav);
      }
    }
  }, [locale, tenant.branding?.logo_url, tenant.name_ar, tenant.name_en]);

  // Clean root-relative URLs on `<slug>.trucker-ye.online`, slug-prefixed fallback on apex path
  const hrefFor = (subpath: string): string => {
    const clean = subpath === '/' ? '' : subpath.startsWith('/') ? subpath : `/${subpath}`;
    if (isStandaloneTenantHost) {
      return clean || '/';
    }
    return `/${tenant.slug}${clean}`;
  };

  const isTenantAuthed = Boolean(
    user &&
      (user.role === 'SUPER_ADMIN' ||
        user.role === 'PLATFORM_OPS' ||
        (user.tenant_slug || '').toLowerCase() === tenant.slug.toLowerCase())
  );

  const phoneRaw = supportPhone || tenant.home_config?.support_phone || tenant.contact_phone || '';
  const waDigits = phoneRaw.replace(/[^\d]/g, '');

  const navItems = [
    {
      id: 'home' as const,
      href: hrefFor('/'),
      icon: Home,
      en: 'Home',
      ar: 'الرئيسية',
    },
    {
      id: 'client-portal' as const,
      href: hrefFor('/client-portal'),
      icon: FileText,
      en: 'Client Portal',
      ar: 'بوابة العملاء',
    },
    isTenantAuthed
      ? {
          id: 'portal' as const,
          href: hrefFor('/portal'),
          icon: LayoutDashboard,
          en: 'Operations',
          ar: 'الإدارة والتشغيل',
        }
      : {
          id: 'login' as const,
          href: hrefFor('/login'),
          icon: LogIn,
          en: 'Operations Login',
          ar: 'دخول الإدارة',
        },
  ];

  const handleLogout = async () => {
    await logout();
    if (typeof window !== 'undefined') {
      window.location.assign(hrefFor('/'));
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-x-hidden"
      data-tenant-standalone="true"
      data-tenant-slug={tenant.slug}
      style={
        {
          '--tenant-primary': primaryColor,
          '--tenant-accent': accentColor,
        } as React.CSSProperties
      }
    >
      {/* Standalone Tenant Branded Header */}
      <header
        className="sticky top-0 z-50 border-b soft-nav-glass"
        style={{ borderBottomColor: `${primaryColor}35` }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Tenant Brand Identity */}
          <Link
            href={hrefFor('/')}
            className="flex items-center gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded-xl"
          >
            {tenant.branding?.logo_url ? (
              <div className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-[var(--border-subtle)] flex items-center justify-center overflow-hidden p-0.5 shrink-0">
                <img
                  src={tenant.branding.logo_url}
                  alt={t(tenant.name_en, tenant.name_ar)}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center font-mono font-extrabold text-sm text-slate-950 shrink-0 shadow-sm"
                style={{ backgroundColor: primaryColor }}
              >
                {logoInitials}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-sm sm:text-base truncate">
                  {t(tenant.name_en, tenant.name_ar)}
                </span>
                {isTenantKybApproved(tenant) ? (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 shrink-0"
                    title={t('Approved Organization', 'معتمد رسمياً')}
                  >
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    <span className="hidden sm:inline">{t('Approved', 'معتمد رسمياً')}</span>
                  </span>
                ) : (
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0"
                    title={t('Pending Platform KYB Verification', 'قيد المراجعة والتوثيق')}
                  >
                    <span className="hidden sm:inline">{t('Pending Verification', 'قيد المراجعة والتوثيق')}</span>
                  </span>
                )}
              </div>
              <div className="font-mono text-[10px] sm:text-[11px] theme-muted truncate" dir="ltr">
                {tenant.custom_domain || subdomainHost}
              </div>
            </div>
          </Link>

          {/* Standalone Tenant Navigation */}
          <nav
            aria-label={t('Organization Navigation', 'تنقل المؤسسة')}
            className="hidden md:flex items-center gap-1"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch={false}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    isActive
                      ? 'text-slate-950 shadow-sm'
                      : 'theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/10'
                  }`}
                  style={isActive ? { backgroundColor: primaryColor } : undefined}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t(item.en, item.ar)}</span>
                </Link>
              );
            })}
          </nav>

          {/* Compact Utility Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {waDigits && (
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noopener noreferrer"
                title={t('WhatsApp', 'واتساب')}
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 transition-colors"
              >
                <Phone className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">{t('WhatsApp', 'واتساب')}</span>
              </a>
            )}

            {/* Compact Multi-Currency Selector */}
            <GlassSelect
              ariaLabel={t('Display Currency', 'عملة العرض')}
              value={currency}
              onChange={(val) => setCurrency(val as CurrencyCode)}
              compact
              align="end"
              className="hidden xl:block w-[112px]"
              options={CURRENCY_CODES.map((code) => {
                const spec = CURRENCY_SPECS[code];
                return {
                  value: code,
                  shortLabel: locale === 'ar' ? CURRENCY_SHORT[code].ar : CURRENCY_SHORT[code].en,
                  label:
                    locale === 'ar'
                      ? `${spec.symbolAr} — ${spec.nameAr}`
                      : `${spec.code.replace('_', ' ')} — ${spec.nameEn}`,
                  badge: `1:${(fxRates[code] ?? spec.defaultRatePerUsd).toLocaleString('en-US')}`,
                };
              })}
            />

            {/* Tenant Notification Center Bell (authenticated tenant members) */}
            {isTenantAuthed && user && <NotificationInboxBell locale={locale} user={user} t={t} />}

            <button
              type="button"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              aria-label={t('Switch Language', 'تبديل اللغة')}
              className="theme-input px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-amber-500/60 transition-colors"
            >
              <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>{locale === 'ar' ? 'EN' : 'عربي'}</span>
            </button>

            <div
              role="group"
              aria-label={t('Color Theme', 'سمة المظهر')}
              className="hidden sm:flex items-center rounded-xl border border-[var(--border-subtle)] p-0.5 bg-[var(--glass-input-bg)]"
            >
              {(
                [
                  { id: 'dark', icon: Moon, en: 'Dark Theme', ar: 'داكن' },
                  { id: 'light', icon: Sun, en: 'Light Theme', ar: 'فاتح' },
                  { id: 'desert', icon: Sparkles, en: 'Desert Gold Theme', ar: 'صحراوي ذهبي' },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTheme(opt.id)}
                    title={t(opt.en, opt.ar)}
                    aria-label={t(opt.en, opt.ar)}
                    aria-pressed={active}
                    className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                      active
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : 'theme-muted hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            {isTenantAuthed && (
              <button
                type="button"
                onClick={handleLogout}
                title={t('Sign Out', 'تسجيل الخروج')}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border-subtle)] theme-muted hover:text-rose-400 hover:border-rose-500/40 cursor-pointer transition-colors"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">{t('Sign Out', 'خروج')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={t('Toggle Menu', 'فتح القائمة')}
              className="md:hidden p-2 rounded-xl border border-[var(--border-subtle)] cursor-pointer"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu */}
        {mobileOpen && (
          <div className="md:hidden border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch={false}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold ${
                    isActive ? 'text-slate-950' : 'theme-muted'
                  }`}
                  style={isActive ? { backgroundColor: primaryColor } : undefined}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t(item.en, item.ar)}</span>
                </Link>
              );
            })}
            {isTenantAuthed && (
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('Sign Out', 'تسجيل الخروج')}</span>
              </button>
            )}
            <div className="pt-2 mt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold theme-muted">
                {t('Appearance', 'سمة المظهر')}
              </span>
              <div
                role="group"
                aria-label={t('Color Theme', 'سمة المظهر')}
                className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] p-0.5 bg-[var(--glass-input-bg)]"
              >
                {(
                  [
                    { id: 'dark', icon: Moon, en: 'Dark', ar: 'داكن' },
                    { id: 'light', icon: Sun, en: 'Light', ar: 'فاتح' },
                    { id: 'desert', icon: Sparkles, en: 'Desert', ar: 'صحراوي' },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTheme(opt.id)}
                      title={t(opt.en, opt.ar)}
                      aria-label={t(opt.en, opt.ar)}
                      aria-pressed={active}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        active
                          ? 'bg-amber-500 text-slate-950'
                          : 'theme-muted hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{t(opt.en, opt.ar)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Standalone Main Body */}
      <main className="flex-1">{children}</main>

      {/* Minimal Sovereign Footer */}
      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs theme-muted">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <span className="font-bold text-[var(--text-primary)]">
              © {new Date().getFullYear()} {t(tenant.name_en, tenant.name_ar)}
            </span>
            <span>·</span>
            <span className="font-mono" dir="ltr">
              {tenant.custom_domain || subdomainHost}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span>{t('Powered by Trucker OS', 'مدعوم بواسطة Trucker OS')}</span>
          </div>
        </div>
      </footer>

      {/* Interactive Bilingual AI Assistant & Voice Concierge */}
      <AiVoiceConciergeHub locale={locale} currency={currency} user={user} t={t} />
    </div>
  );
}
