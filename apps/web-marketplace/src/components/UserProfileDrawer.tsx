'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  CheckCircle2,
  Crown,
  Globe,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Package,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Truck,
  UserCircle2,
  UserPlus,
  Webhook,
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
import { useTrucker } from '../context/TruckerContext';

interface UserProfileDrawerProps {
  open: boolean;
  onClose: () => void;
  locale: LocaleCode;
  setLocale: (l: LocaleCode) => void;
  currency: CurrencyCode;
  setCurrency: (c: CurrencyCode) => void;
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  user: UserSession | null;
  t: (en: string, ar: string) => string;
}

type IdentityKind = 'super_admin' | 'workspace_staff' | 'client_portal' | 'visitor';

export function UserProfileDrawer({
  open,
  onClose,
  locale,
  setLocale,
  currency,
  setCurrency,
  theme,
  setTheme,
  user,
  t,
}: UserProfileDrawerProps) {
  const { logout } = useTrucker();
  const isAr = locale === 'ar';
  const [tab, setTab] = useState<'identity' | 'preferences' | 'security'>('identity');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const rawRole = String(user?.active_role || '').toUpperCase();
  const identity: IdentityKind = !user
    ? 'visitor'
    : rawRole === 'ADMIN' || rawRole === 'SUPER_ADMIN'
    ? 'super_admin'
    : rawRole === 'CARRIER' || rawRole === 'BROKER'
    ? 'workspace_staff'
    : 'client_portal';

  const workspaceSlug =
    String((user as unknown as { tenant_slug?: string; workspace_slug?: string } | null)?.tenant_slug ||
      (user as unknown as { workspace_slug?: string } | null)?.workspace_slug ||
      '').trim();

  const displayName = user
    ? t(user.full_name_en, user.full_name_ar)
    : t('Platform Visitor', 'زائر المنصة');

  const roleBadge =
    identity === 'super_admin'
      ? t('Platform Super Admin (Aggregate)', 'مدير المنصة العام (تجميعي)')
      : identity === 'workspace_staff'
      ? t(`Fleet / Workspace Admin${workspaceSlug ? ` · ${workspaceSlug}` : ''}`, `إدارة الأسطول ومساحة العمل${workspaceSlug ? ` · ${workspaceSlug}` : ''}`)
      : identity === 'client_portal'
      ? t('Client / Shipper Portal', 'بوابة العميل / الشاحن')
      : t('Visitor Mode', 'وضع الزائر');

  return (
    <div
      className="fixed inset-0 z-[90] flex justify-end bg-slate-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t('User Profile & Account Settings', 'الملف الشخصي وإعدادات الحساب')}
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        dir={isAr ? 'rtl' : 'ltr'}
        className="w-full max-w-[420px] h-full bg-white dark:bg-slate-950 border-s border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-slate-100"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center font-black text-base shrink-0 overflow-hidden">
              {user?.avatar_url ? (
                <img src={user.avatar_url} alt={displayName} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
              ) : (
                <span>{(displayName || 'U').slice(0, 1).toUpperCase()}</span>
              )}
            </div>
            <div className="min-w-0">
              <h2 dir="auto" style={{ unicodeBidi: 'plaintext' }} className="text-sm font-black truncate">
                {displayName}
              </h2>
              {user?.email && (
                <div dir="auto" style={{ unicodeBidi: 'plaintext' }} className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {user.email}
                </div>
              )}
              <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                {identity === 'super_admin' ? <Crown className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                <span className="truncate">{roleBadge}</span>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close', 'إغلاق')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Visitor View */}
        {identity === 'visitor' ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold">
                <UserCircle2 className="w-5 h-5 text-amber-500" />
                <span>{t('Sign In or Onboard', 'تسجيل الدخول أو إنشاء حساب')}</span>
              </div>
              <p dir="auto" style={{ unicodeBidi: 'plaintext' }} className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(
                  'Sign in to manage your isolated fleet workspace, shipments, webhooks, or custom domain.',
                  'سجّل الدخول لإدارة مساحة أسطولك المعزولة، الشحنات، نقاط الويب هوك، أو النطاق المخصص.'
                )}
              </p>
              <div className="grid grid-cols-1 gap-2">
                <Link
                  href="/login"
                  onClick={onClose}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black"
                >
                  <LogIn className="w-4 h-4" />
                  <span>{t('Sign In', 'تسجيل الدخول')}</span>
                </Link>
                <Link
                  href="/register"
                  onClick={onClose}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <UserPlus className="w-4 h-4 text-amber-500" />
                  <span>{t('Create Account / Onboard Fleet', 'إنشاء حساب / تسجيل أسطول')}</span>
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Sub-Tabs */}
            <div className="px-4 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
              {(
                [
                  { id: 'identity', icon: UserCircle2, en: 'Identity', ar: 'الهوية' },
                  { id: 'preferences', icon: SlidersHorizontal, en: 'Preferences', ar: 'التفضيلات' },
                  { id: 'security', icon: ShieldCheck, en: 'Security', ar: 'الأمان' },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{isAr ? item.ar : item.en}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              {tab === 'identity' && (
                <>
                  {identity === 'super_admin' && (
                    <div className="space-y-3">
                      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-1.5">
                        <div className="flex items-center gap-2 font-bold text-amber-700 dark:text-amber-300">
                          <Shield className="w-4 h-4" />
                          <span>{t('Platform Governance Identity (Aggregate-Only)', 'هوية حوكمة المنصة (إشراف تجميعي فقط)')}</span>
                        </div>
                        <p dir="auto" style={{ unicodeBidi: 'plaintext' }} className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                          {t(
                            'Aggregate platform governance only — no workspace switching and zero access to fleet webhook secrets or end-client records.',
                            'إشراف تجميعي فقط على مستوى المنصة — بدون التبديل بين مساحات العمل ومع حجب كامل لمفاتيح الويب هوك وبيانات العملاء.'
                          )}
                        </p>
                      </div>
                      <Link
                        href="/super-admin"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><Crown className="w-4 h-4 text-amber-500" /><span>{t('Platform Governance & Audit Log', 'حوكمة المنصة وسجل التدقيق')}</span></span>
                        <span className="text-[10px] text-amber-600 dark:text-amber-400">{t('Open', 'فتح')}</span>
                      </Link>
                      <Link
                        href="/account"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-500" /><span>{t('MFA / 2FA & Session Controls', 'التحقق الثنائي وإدارة الجلسة')}</span></span>
                        <span className="text-[10px] text-amber-600 dark:text-amber-400">{t('Open', 'فتح')}</span>
                      </Link>
                    </div>
                  )}

                  {identity === 'workspace_staff' && (
                    <div className="space-y-3">
                      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-2 font-bold"><Building2 className="w-4 h-4 text-amber-500" /><span>{t('Isolated Fleet Workspace', 'مساحة عمل الأسطول المعزولة')}</span></span>
                          {workspaceSlug && <code className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">{workspaceSlug}</code>}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t('Webhook signing secrets and custom domains are scoped strictly to your workspace.', 'مفاتيح الويب هوك والنطاق المخصص محصورة بمساحة عملك فقط.')}
                        </p>
                      </div>
                      <Link
                        href="/settings/workspace"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><Webhook className="w-4 h-4 text-amber-600 dark:text-amber-400" /><span>{t('Webhooks & Custom Domains', 'الويب هوك والنطاق المخصص')}</span></span>
                        <span className="text-[10px] text-amber-700 dark:text-amber-300">{t('Manage', 'إدارة')}</span>
                      </Link>
                      <Link
                        href="/truck-portal"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><Truck className="w-4 h-4 text-amber-500" /><span>{t('Carrier / Fleet Portal', 'بوابة الناقل والأسطول')}</span></span>
                        <span className="text-[10px] text-slate-500">{t('Open', 'فتح')}</span>
                      </Link>
                      <Link
                        href="/account"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-500" /><span>{t('Profile, 2FA & Security', 'الملف الشخصي والتحقق الثنائي')}</span></span>
                        <span className="text-[10px] text-slate-500">{t('Open', 'فتح')}</span>
                      </Link>
                    </div>
                  )}

                  {identity === 'client_portal' && (
                    <div className="space-y-3">
                      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-1.5">
                        <div className="flex items-center gap-2 font-bold"><Globe className="w-4 h-4 text-amber-500" /><span>{t('Isolated Portal Account', 'حساب بوابة معزول')}</span></div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t('Your shipments, quotes, and invoices are isolated from all other clients.', 'شحناتك وعروضك وفواتيرك معزولة تماماً عن بقية العملاء.')}
                        </p>
                      </div>
                      <Link
                        href="/shipper-portal"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><Package className="w-4 h-4 text-amber-500" /><span>{t('My Shipments & Orders', 'شحناتي وطلباتي')}</span></span>
                        <span className="text-[10px] text-slate-500">{t('Open', 'فتح')}</span>
                      </Link>
                      <Link
                        href="/settings/workspace"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><Webhook className="w-4 h-4 text-amber-500" /><span>{t('Webhooks & Custom Domains', 'الويب هوك والنطاق المخصص')}</span></span>
                        <span className="text-[10px] text-slate-500">{t('Manage', 'إدارة')}</span>
                      </Link>
                      <Link
                        href="/account"
                        onClick={onClose}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold"
                      >
                        <span className="inline-flex items-center gap-2"><UserCircle2 className="w-4 h-4 text-amber-500" /><span>{t('Edit Account & Avatar', 'تعديل الحساب والصورة')}</span></span>
                        <span className="text-[10px] text-slate-500">{t('Open', 'فتح')}</span>
                      </Link>
                    </div>
                  )}
                </>
              )}

              {tab === 'preferences' && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="font-bold">{t('Language', 'اللغة')}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setLocale('ar')} className={`px-3 py-2 rounded-xl border font-bold ${isAr ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'border-slate-200 dark:border-slate-800'}`}>العربية</button>
                      <button type="button" onClick={() => setLocale('en')} className={`px-3 py-2 rounded-xl border font-bold ${!isAr ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'border-slate-200 dark:border-slate-800'}`}>English</button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="font-bold">{t('Theme', 'المظهر')}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setTheme('dark')} className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border font-bold ${theme === 'dark' ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'border-slate-200 dark:border-slate-800'}`}><Moon className="w-3.5 h-3.5" /><span>{t('Dark', 'داكن')}</span></button>
                      <button type="button" onClick={() => setTheme('light')} className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border font-bold ${theme === 'light' ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'border-slate-200 dark:border-slate-800'}`}><Sun className="w-3.5 h-3.5" /><span>{t('Light', 'فاتح')}</span></button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="font-bold">{t('Settlement Currency', 'عملة التسوية')}</div>
                    <div className="grid grid-cols-3 gap-2">
                      {CURRENCY_CODES.map((code) => (
                        <button key={code} type="button" onClick={() => setCurrency(code)} className={`px-2.5 py-2 rounded-xl border font-bold ${currency === code ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'border-slate-200 dark:border-slate-800'}`}>
                          {isAr ? CURRENCY_SPECS[code].shortLabelAr : CURRENCY_SPECS[code].shortLabelEn}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'security' && (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-1.5">
                    <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{t('Active Session Verified', 'الجلسة النشطة موثّقة')}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      {t('In-memory token isolation with HttpOnly cookie backing and strict workspace scoping.', 'عزل كامل للجلسة وتقييد صارم بنطاق مساحة العمل.')}
                    </p>
                  </div>
                  <Link href="/account" onClick={onClose} className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 font-bold">
                    <span className="inline-flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-500" /><span>{t('Password & WhatsApp 2FA', 'كلمة المرور والتحقق الثنائي')}</span></span>
                    <span className="text-[10px] text-slate-500">{t('Manage', 'إدارة')}</span>
                  </Link>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
              <button
                type="button"
                onClick={async () => {
                  onClose();
                  await logout();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-bold hover:bg-rose-100 dark:hover:bg-rose-950/70"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('Sign Out', 'تسجيل الخروج')}</span>
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
