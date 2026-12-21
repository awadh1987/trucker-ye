'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  ChevronDown,
  ClipboardList,
  Crown,
  FileCheck2,
  Gavel,
  Globe,
  HeartHandshake,
  LayoutGrid,
  LogIn,
  Menu,
  Moon,
  Package,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Truck,
  UserCircle2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  type CurrencyCode,
  type LocaleCode,
  type ThemeMode,
  type UserSession,
} from '@trucker-os/shared-contracts';
import { BrandLogo } from './BrandLogo';
import { NotificationInboxBell } from './NotificationInboxBell';
import { GlassSelect } from './GlassSelect';
import { CommandQuickJump } from './CommandQuickJump';
import { AiVoiceConciergeHub, openAiVoiceConcierge } from './AiVoiceConciergeHub';
import { MotionModeToggle } from './SlideMotion';
import { UserProfileDrawer } from './UserProfileDrawer';
import { canSeePortalPath, getPortalRoleLabel } from '../lib/portalVisibility';

interface AppShellProps {
  locale: LocaleCode;
  setLocale: (l: LocaleCode) => void;
  currency: CurrencyCode;
  setCurrency: (c: CurrencyCode) => void;
  fxRates: Record<CurrencyCode, number>;
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  user: UserSession | null;
  t: (en: string, ar: string) => string;
  children: React.ReactNode;
}

const NAV_LINKS = [
  { href: '/market', en: 'Marketplace', ar: 'السوق المفتوح' },
  { href: '/for-truckers', en: 'For Truckers', ar: 'للناقلين' },
  { href: '/for-shippers', en: 'For Shippers', ar: 'للشاحنين' },
  { href: '/enterprise', en: 'Enterprise', ar: 'للشركات' },
  { href: '/search', en: 'Corridor Map', ar: 'الخريطة' },
] as const;

const PORTAL_SHORTCUTS = [
  { href: '/shipper-portal', en: 'Shipper Portal', ar: 'بوابة الشاحن', icon: Package },
  { href: '/ngo-portal', en: 'UN / NGO Portal', ar: 'بوابة المنظمات والإغاثة', icon: HeartHandshake },
  { href: '/customs-portal', en: 'Customs Portal', ar: 'بوابة التخليص الجمركي', icon: FileCheck2 },
  { href: '/truck-portal', en: 'Trucker Portal', ar: 'بوابة الناقل', icon: Truck },
  { href: '/truck-admin', en: 'Fleet Admin', ar: 'إدارة الأسطول', icon: Truck },
  { href: '/shipper-admin', en: 'Shipper Admin', ar: 'إدارة الشاحنين', icon: Building2 },
  { href: '/platform-admin', en: 'Platform Ops', ar: 'عمليات المنصة', icon: ShieldCheck },
  { href: '/super-admin', en: 'Super Admin', ar: 'الإدارة العليا', icon: Crown },
] as const;

const CURRENCY_SHORT: Record<CurrencyCode, { en: string; ar: string }> = Object.fromEntries(
  CURRENCY_CODES.map((code) => [
    code,
    { en: CURRENCY_SPECS[code].shortLabelEn, ar: CURRENCY_SPECS[code].shortLabelAr },
  ])
) as Record<CurrencyCode, { en: string; ar: string }>;

export function AppShell({
  locale,
  setLocale,
  currency,
  setCurrency,
  fxRates,
  theme,
  setTheme,
  user,
  t,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const activeSpec = CURRENCY_SPECS[currency];
  const activeRate = fxRates[currency] ?? activeSpec.defaultRatePerUsd;
  const visiblePortals = PORTAL_SHORTCUTS.filter((portal) => canSeePortalPath(portal.href, user));

  // Global Cmd/Ctrl+K shortcut for Command Quick Jump
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setAccountMenuOpen(false);
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close account/portal popover on outside click
  useEffect(() => {
    if (!accountMenuOpen) return;
    function onOutside(e: MouseEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [accountMenuOpen]);

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip">
      {/* Modern Soft UI Translucent Glass Sticky Top Navigation Bar */}
      <header className="sticky top-0 z-50 border-b soft-nav-glass">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 h-16 flex items-center justify-between gap-3 lg:gap-6">
          {/* Zone 1: Brand Wordmark */}
          <Link
            href="/"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded-xl"
          >
            <BrandLogo size={32} />
            <span className="font-extrabold text-base tracking-tight">
              {t('Trucker OS', 'تراكر أُو إس')}
            </span>
          </Link>

          {/* Zone 2: Spacious Single-Line Primary Navigation Links */}
          <nav
            aria-label={t('Primary Navigation', 'التنقل الرئيسي')}
            className="hidden lg:flex items-center gap-1"
          >
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`px-3 py-2 rounded-xl text-xs xl:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-amber-500/14 text-amber-500'
                      : 'theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/8'
                  }`}
                >
                  {t(link.en, link.ar)}
                </Link>
              );
            })}
          </nav>

          {/* Zone 3: Quick Search (⌘K), Currency, Language, Alerts, Portal/Account Menu */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Quick Search / Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label={t('Quick Jump & Search (Ctrl+K)', 'البحث والتنقل السريع')}
              className="theme-input px-2.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer hover:border-amber-500/60 transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="hidden xl:inline theme-muted">
                {t('Search hubs & portals...', 'ابحث عن محور أو بوابة...')}
              </span>
              <kbd className="hidden sm:inline-flex items-center rounded-md border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-[10px] theme-muted">
                ⌘K
              </kbd>
            </button>

            {/* AI & Bilingual Voice Assistant Trigger */}
            <button
              type="button"
              onClick={() => openAiVoiceConcierge()}
              aria-label={t('AI Assistant & Voice Customer Service', 'المساعد الذكي وخدمة العملاء الصوتية')}
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer bg-amber-500/14 border border-amber-500/35 text-amber-500 hover:bg-amber-500/22 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">{t('AI & Voice', 'المساعد الصوتي')}</span>
            </button>

            {/* Compact Multi-Currency Glass Selector (16 Currencies: Yemen & GCC + Global) */}
            <GlassSelect
              ariaLabel={t('Display Currency (Multi-Currency)', 'عملة العرض (متعدد العملات)')}
              value={currency}
              onChange={(val) => setCurrency(val as CurrencyCode)}
              compact
              align="end"
              className="hidden sm:block w-[116px] xl:w-[130px]"
              options={CURRENCY_CODES.map((code) => {
                const spec = CURRENCY_SPECS[code];
                const groupTag = locale === 'ar' ? spec.groupLabelAr : spec.groupLabelEn;
                return {
                  value: code,
                  shortLabel: locale === 'ar' ? CURRENCY_SHORT[code].ar : CURRENCY_SHORT[code].en,
                  label:
                    locale === 'ar'
                      ? `${spec.symbolAr} — ${spec.nameAr} (${groupTag})`
                      : `${spec.code.replace('_', ' ')} — ${spec.nameEn} (${groupTag})`,
                  badge: `1:${(fxRates[code] ?? spec.defaultRatePerUsd).toLocaleString('en-US')}`,
                };
              })}
            />

            {/* Compact Motion Mode Toggle (Full / Calm) */}
            <MotionModeToggle locale={locale} className="hidden md:inline-flex theme-input px-2.5 py-1.5 rounded-xl text-xs font-bold items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer hover:border-amber-500/60 transition-colors disabled:opacity-60" />

            {/* Compact Language Toggle */}
            <button
              type="button"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              aria-label={t('Switch Language', 'تبديل اللغة')}
              className="hidden sm:inline-flex theme-input px-2.5 py-1.5 rounded-xl text-xs font-bold items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer hover:border-amber-500/60 transition-colors"
            >
              <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>{locale === 'ar' ? 'EN' : 'عربي'}</span>
            </button>

            {/* Live SSE Notification Inbox Bell (authenticated users only) */}
            {user && <NotificationInboxBell locale={locale} user={user} t={t} />}

            {/* Standardized User Profile Drawer Trigger (matching trading-ye / eventledger quality) */}
            {user && (
              <div ref={accountMenuRef} className="relative hidden md:block">
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    setProfileDrawerOpen(true);
                  }}
                  aria-expanded={profileDrawerOpen}
                  aria-haspopup="dialog"
                  className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors bg-amber-500/14 border border-amber-500/35 text-amber-500 hover:bg-amber-500/22"
                >
                  {user.avatar_url ? (
                    <img
                      src={user.avatar_url}
                      alt={t(user.full_name_en, user.full_name_ar)}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 rounded-full object-cover"
                    />
                  ) : (
                    <UserCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span className="max-w-[96px] truncate">
                    {t(user.full_name_en, user.full_name_ar)}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 opacity-75 transition-transform duration-150 ${
                      accountMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {accountMenuOpen && (
                  <div
                    role="menu"
                    className="glass-popover absolute end-0 top-full mt-2 w-72 rounded-2xl overflow-hidden z-[80]"
                  >
                    {/* Account Header */}
                    <div className="glass-popover-header px-3.5 py-3 border-b border-slate-700/70">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-100 truncate">
                            {t(user.full_name_en, user.full_name_ar)}
                          </div>
                          <div className="font-mono text-[10px] text-amber-400">
                            {user.active_role} · {user.email}
                          </div>
                        </div>
                        <Link
                          href="/account"
                          prefetch={false}
                          onClick={() => setAccountMenuOpen(false)}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 text-[11px] font-bold shrink-0"
                        >
                          {t('Account', 'الحساب')}
                        </Link>
                      </div>
                    </div>

                    {/* Role-Scoped Portals */}
                    {visiblePortals.length > 0 && (
                      <div className="p-2 space-y-0.5">
                        <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {t('Operations Portals', 'بوابات العمليات')}
                        </div>
                        {visiblePortals.map((portal) => {
                          const Icon = portal.icon;
                          const active = pathname.startsWith(portal.href);
                          const roleLabel = getPortalRoleLabel(portal.href, user);
                          return (
                            <Link
                              key={portal.href}
                              href={portal.href}
                              prefetch={false}
                              onClick={() => setAccountMenuOpen(false)}
                              data-selected={active ? 'true' : 'false'}
                              className="glass-popover-item flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold"
                            >
                              <Icon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span className="truncate">
                                {t(roleLabel?.en ?? portal.en, roleLabel?.ar ?? portal.ar)}
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    )}

                    {/* Theme Switcher Footer */}
                    <div className="glass-popover-header px-3 py-2.5 border-t border-slate-700/70 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-400">
                        {t('Appearance', 'المظهر')}
                      </span>
                      <div
                        role="group"
                        aria-label={t('Color Theme', 'سمة المظهر')}
                        className="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950/60 p-0.5"
                      >
                        {(
                          [
                            { id: 'dark', icon: Moon, en: 'Dark', ar: 'داكن' },
                            { id: 'light', icon: Sun, en: 'Light', ar: 'فاتح' },
                            { id: 'desert', icon: Sparkles, en: 'Desert', ar: 'صحراوي' },
                          ] as const
                        ).map((opt) => {
                          const Icon = opt.icon;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setTheme(opt.id)}
                              title={t(opt.en, opt.ar)}
                              aria-label={t(opt.en, opt.ar)}
                              className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                                theme === opt.id
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'text-slate-300 hover:text-white'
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
              </div>
            )}

            {!user && (
              <div className="flex items-center gap-2">
                <Link
                  href="/register"
                  className="hidden sm:inline-flex theme-input px-3 py-2 rounded-xl text-xs font-bold items-center gap-1.5 whitespace-nowrap shrink-0 hover:border-amber-500/60 transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>{t('Register', 'تسجيل')}</span>
                </Link>
                <Link
                  href="/login"
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('Sign In', 'دخول')}</span>
                </Link>
              </div>
            )}

            {/* Mobile Slide-Over Menu Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('Open Navigation Menu', 'فتح قائمة التنقل')}
              className="lg:hidden p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] cursor-pointer hover:border-amber-500/60 transition-colors"
            >
              <Menu className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Quiet Desktop Contextual Portal & Live FX Parity Strip */}
      <div className="hidden md:block border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex items-center justify-between gap-4 text-xs">
          <div className="soft-scroll-x flex items-center gap-1.5 overflow-x-auto">
            {user && visiblePortals.length > 0 ? (
              visiblePortals.map((item) => {
                const active = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-amber-500/15 text-amber-500 font-bold'
                        : 'theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/8'
                    }`}
                  >
                    {t(item.en, item.ar)}
                  </Link>
                );
              })
            ) : (
              <span className="text-[11px] theme-muted whitespace-nowrap">
                {t(
                  'Yemen & GCC Multi-Currency Freight Platform · Sign in to access operations portals',
                  'منصة الشحن لليمن والخليج · سجّل الدخول للوصول إلى بوابات العمليات'
                )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-[11px] theme-muted whitespace-nowrap" dir="ltr">
              1 USD = {activeRate.toLocaleString('en-US')} {activeSpec.code.replace('_', ' ')}
            </span>
            <div
              role="group"
              aria-label={t('Color Theme', 'سمة المظهر')}
              className="flex items-center rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--glass-input-bg)]"
            >
              <button
                type="button"
                onClick={() => setTheme('dark')}
                title={t('Dark Theme', 'داكن')}
                aria-label={t('Dark Theme', 'داكن')}
                className={`p-1 rounded-md cursor-pointer transition-colors ${
                  theme === 'dark' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                }`}
              >
                <Moon className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setTheme('light')}
                title={t('Light Theme', 'فاتح')}
                aria-label={t('Light Theme', 'فاتح')}
                className={`p-1 rounded-md cursor-pointer transition-colors ${
                  theme === 'light' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                }`}
              >
                <Sun className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setTheme('desert')}
                title={t('Desert Theme', 'صحراوي')}
                aria-label={t('Desert Theme', 'صحراوي')}
                className={`p-1 rounded-md cursor-pointer transition-colors ${
                  theme === 'desert' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                }`}
              >
                <Sparkles className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Responsive Slide-Over Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('Mobile Navigation Drawer', 'قائمة التنقل')}
          className="fixed inset-0 z-[80] lg:hidden flex bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-[min(86vw,320px)] h-full soft-drawer border-e border-[var(--border-subtle)] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Brand Header */}
            <div className="px-4 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
              <Link
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2 font-extrabold text-sm"
              >
                <BrandLogo size={28} />
                <span>{t('Trucker OS', 'تراكر أُو إس')}</span>
              </Link>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={t('Close menu', 'إغلاق القائمة')}
                className="p-1.5 rounded-xl hover:bg-amber-500/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Single Soft-Scroll Drawer Body */}
            <div className="soft-scroll flex-1 overflow-y-auto p-4 space-y-5">
              {/* Quick Search Trigger */}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setCommandOpen(true);
                }}
                className="w-full theme-input px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 text-start cursor-pointer"
              >
                <Search className="w-4 h-4 text-amber-500 shrink-0" />
                <span className="theme-muted">
                  {t('Search global ports, corridors & portals...', 'ابحث في الموانئ والممرات والبوابات...')}
                </span>
              </button>

              {/* Account Actions */}
              {user ? (
                <Link
                  href="/account"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between gap-2 p-3 rounded-xl bg-amber-500/12 border border-amber-500/30"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold truncate">
                      {t(user.full_name_en, user.full_name_ar)}
                    </div>
                    <div className="font-mono text-[10px] text-amber-500">{user.active_role}</div>
                  </div>
                  <span className="text-[11px] font-bold text-amber-500">
                    {t('Account', 'الحساب')}
                  </span>
                </Link>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-2.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold text-center"
                  >
                    {t('Sign In', 'تسجيل الدخول')}
                  </Link>
                  <Link
                    href="/register"
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-2.5 rounded-xl border border-[var(--border-subtle)] text-xs font-bold text-center"
                  >
                    {t('Register', 'إنشاء حساب')}
                  </Link>
                </div>
              )}

              {/* Primary Links */}
              <div className="space-y-1">
                <div className="px-2 text-[10px] font-bold uppercase tracking-wider theme-muted">
                  {t('Platform', 'المنصة')}
                </div>
                {NAV_LINKS.map((link) => {
                  const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`block px-3 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                        active
                          ? 'bg-amber-500/15 text-amber-500'
                          : 'theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/6'
                      }`}
                    >
                      {t(link.en, link.ar)}
                    </Link>
                  );
                })}
              </div>

              {/* Role-Scoped Portals (authenticated users only) */}
              {user && visiblePortals.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-[10px] font-bold uppercase tracking-wider theme-muted">
                    {t('Operations Portals', 'بوابات العمليات')}
                  </div>
                  {visiblePortals.map((portal) => {
                    const Icon = portal.icon;
                    const active = pathname.startsWith(portal.href);
                    return (
                      <Link
                        key={portal.href}
                        href={portal.href}
                        prefetch={false}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors ${
                          active
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/6'
                        }`}
                      >
                        <Icon className="w-4 h-4 text-amber-500 shrink-0" />
                        <span>{t(portal.en, portal.ar)}</span>
                      </Link>
                    );
                  })}
                </div>
              )}

              {/* Language, Currency & Theme Controls */}
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <GlassSelect
                  label={t('Display Currency', 'عملة العرض')}
                  value={currency}
                  onChange={(val) => setCurrency(val as CurrencyCode)}
                  compact
                  options={CURRENCY_CODES.map((code) => {
                    const spec = CURRENCY_SPECS[code];
                    return {
                      value: code,
                      label:
                        locale === 'ar'
                          ? `${spec.symbolAr} — ${spec.nameAr}`
                          : `${spec.code.replace('_', ' ')} — ${spec.nameEn}`,
                    };
                  })}
                />

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
                    className="flex-1 theme-input py-2 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5 text-amber-500" />
                    <span>{locale === 'ar' ? 'English (LTR)' : 'العربية (RTL)'}</span>
                  </button>

                  <div className="flex items-center rounded-xl border border-[var(--border-subtle)] p-0.5 bg-[var(--glass-input-bg)]">
                    <button
                      type="button"
                      onClick={() => setTheme('dark')}
                      aria-label={t('Dark Theme', 'داكن')}
                      className={`p-2 rounded-lg cursor-pointer ${
                        theme === 'dark' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme('light')}
                      aria-label={t('Light Theme', 'فاتح')}
                      className={`p-2 rounded-lg cursor-pointer ${
                        theme === 'light' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme('desert')}
                      aria-label={t('Desert Theme', 'صحراوي')}
                      className={`p-2 rounded-lg cursor-pointer ${
                        theme === 'desert' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Command Quick Jump Modal (⌘K / Ctrl+K) */}
      <CommandQuickJump
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        locale={locale}
        setLocale={setLocale}
        currency={currency}
        setCurrency={setCurrency}
        theme={theme}
        setTheme={setTheme}
        t={t}
      />

      {/* Unified Humanized AI Assistant & Bilingual Voice Customer Service Hub */}
      <AiVoiceConciergeHub
        locale={locale}
        currency={currency}
        user={user}
        t={t}
      />

      {/* Main Content */}
      <main className="flex-1">{children}</main>

      {/* Quiet Production Footer */}
      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 mt-16">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 grid grid-cols-1 md:grid-cols-4 gap-8 text-xs">
          <div className="space-y-2 md:col-span-2">
            <div className="font-extrabold text-sm text-[var(--text-primary)]">
              {t('Trucker OS — Yemen & GCC Freight OS', 'تراكر أُو إس — منصة الشحن والنقل لليمن والخليج')}
            </div>
            <p className="theme-muted max-w-md leading-relaxed">
              {t(
                'Bilingual freight marketplace, live GPS tracking, warehouse management, and US GAAP multi-currency escrow engineered for Yemen and GCC overland corridors.',
                'منصة شحن ثنائية اللغة مع تتبع حي للشاحنات وإدارة مستودعات وضمان مالي محاسبي مزدوج مصممة خصيصاً لممرات اليمن والخليج.'
              )}
            </p>
            <div className="font-mono theme-muted pt-1" dir="ltr">
              trucker-ye.online · Multi-Currency: USD · SAR · YER (Aden &amp; Sana&apos;a) · AED · QAR · KWD · BHD · OMR · EUR · GBP + Global
            </div>
          </div>

          <div className="space-y-2">
            <div className="font-bold text-[var(--text-primary)]">
              {t('Solutions', 'الحلول والمنصات')}
            </div>
            <div className="flex flex-col gap-1.5 theme-muted">
              <Link href="/market" className="hover:text-amber-500 transition-colors">
                {t('Public Freight Marketplace', 'السوق المفتوح للشحن')}
              </Link>
              <Link href="/for-truckers" className="hover:text-amber-500 transition-colors">
                {t('For Truckers & Fleets', 'للناقلين ومالكي الأساطيل')}
              </Link>
              <Link href="/for-shippers" className="hover:text-amber-500 transition-colors">
                {t('For Shippers & Warehouses ($0)', 'للشاحنين والمستودعات ($0)')}
              </Link>
              {(!user || canSeePortalPath('/ngo-portal', user)) && (
                <Link href="/ngo-portal" prefetch={false} className="hover:text-amber-500 transition-colors">
                  {t('UN & Humanitarian NGOs (0% Aid Fee)', 'المنظمات الأممية والإنسانية (0%)')}
                </Link>
              )}
              {(!user || canSeePortalPath('/customs-portal', user)) && (
                <Link href="/customs-portal" prefetch={false} className="hover:text-amber-500 transition-colors">
                  {t('Licensed Customs Brokers (Yemen & GCC)', 'المخلّصون الجمركيون (اليمن والخليج)')}
                </Link>
              )}
              {user?.tenant_slug && user.tenant_slug.toLowerCase() !== 'platform-root' ? (
                <>
                  <a
                    href={`https://${user.tenant_slug.toLowerCase()}.trucker-ye.online/portal?section=procurement`}
                    className="hover:text-amber-500 transition-colors"
                  >
                    {t('Tenant Procurement & SC', 'المشتريات وسلسلة الإمداد (مساحة المؤسسة)')}
                  </a>
                  <a
                    href={`https://${user.tenant_slug.toLowerCase()}.trucker-ye.online/portal?section=tenders`}
                    className="hover:text-amber-500 transition-colors"
                  >
                    {t('Tenant Tendering & Convoys', 'المناقصات والعطاءات (مساحة المؤسسة)')}
                  </a>
                </>
              ) : (
                <Link href="/register" className="hover:text-amber-500 transition-colors">
                  {t('Tenant Procurement & Tendering (Included in Workspace)', 'المشتريات والمناقصات (مدمجة داخل مساحة المؤسسة)')}
                </Link>
              )}
              <Link href="/enterprise" className="hover:text-amber-500 transition-colors">
                {t('3PL, White-Label & Enterprise', 'مشغلو 3PL والحلول المؤسسية')}
              </Link>
            </div>
          </div>

          <div className="space-y-2">
            <div className="font-bold text-[var(--text-primary)]">
              {user
                ? t('Operations & Directory', 'العمليات والدليل')
                : t('Account Access', 'الدخول والتسجيل')}
            </div>
            <div className="flex flex-col gap-1.5 theme-muted">
              {user ? (
                <>
                  {canSeePortalPath('/shipper-portal', user) && (
                    <Link href="/shipper-portal" prefetch={false} className="hover:text-amber-500 transition-colors">
                      {t('Shipper & Trader Portal', 'بوابة الشاحن والتاجر')}
                    </Link>
                  )}
                  {canSeePortalPath('/truck-portal', user) && (
                    <Link href="/truck-portal" prefetch={false} className="hover:text-amber-500 transition-colors">
                      {t('Trucker & Driver Portal', 'بوابة الناقل والسائق')}
                    </Link>
                  )}
                  {canSeePortalPath('/truck-admin', user) && (
                    <Link href="/truck-admin" prefetch={false} className="hover:text-amber-500 transition-colors">
                      {t('Trucker / Fleet Admin Portal', 'بوابة إدارة الأسطول')}
                    </Link>
                  )}
                  {canSeePortalPath('/shipper-admin', user) && (
                    <Link href="/shipper-admin" prefetch={false} className="hover:text-amber-500 transition-colors">
                      {t('Shipper / Enterprise Admin', 'بوابة إدارة الشاحنين')}
                    </Link>
                  )}
                  {canSeePortalPath('/platform-admin', user) && (
                    <Link href="/platform-admin" prefetch={false} className="hover:text-amber-500 transition-colors">
                      {t('Platform Operations & Trust', 'عمليات المنصة والثقة')}
                    </Link>
                  )}
                  {canSeePortalPath('/super-admin', user) && (
                    <Link href="/super-admin" prefetch={false} className="hover:text-amber-500 transition-colors">
                      {t('Super Admin Control Tower', 'لوحة الإدارة العليا')}
                    </Link>
                  )}
                  <Link href="/account" prefetch={false} className="hover:text-amber-500 transition-colors">
                    {t('Account & 2FA Security', 'الحساب والأمان الثنائي')}
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/login" className="hover:text-amber-500 transition-colors">
                    {t('Sign In to Portal', 'تسجيل الدخول للبوابة')}
                  </Link>
                  <Link href="/register" className="hover:text-amber-500 transition-colors">
                    {t('Create Organization Account', 'تسجيل شركة أو أسطول جديد')}
                  </Link>
                  <Link href="/search" className="hover:text-amber-500 transition-colors">
                    {t('Yemen & GCC Corridor Map', 'خريطة ممرات اليمن والخليج')}
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </footer>
      <UserProfileDrawer
        open={profileDrawerOpen}
        onClose={() => setProfileDrawerOpen(false)}
        locale={locale}
        setLocale={setLocale}
        currency={currency}
        setCurrency={setCurrency}
        theme={theme}
        setTheme={setTheme}
        user={user}
        t={t}
      />
    </div>
  );
}
