'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  KeyRound,
  MessageSquare,
  Package,
  Search,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import {
  normalizeSlug,
  type OtpDispatchResult,
  type TenantPublicProfile,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { BrandLogo } from './BrandLogo';
import { WhatsApp2FAModal } from './WhatsApp2FAModal';

type PortalTab = 'SHIPPER' | 'TRUCKER';
type AuthMethod = 'PASSWORD' | 'WHATSAPP_OTP';

interface PortalLoginViewProps {
  tenant?: TenantPublicProfile | null;
  unknownTenantSlug?: string;
}

const PORTAL_TABS: {
  id: PortalTab;
  icon: typeof Package;
  en: string;
  ar: string;
  registerRole: string;
}[] = [
  {
    id: 'SHIPPER',
    icon: Package,
    en: 'Shipper / Trader',
    ar: 'شاحن / تاجر',
    registerRole: 'shipper',
  },
  {
    id: 'TRUCKER',
    icon: Truck,
    en: 'Trucker / Fleet / 3PL',
    ar: 'ناقل / سائق / 3PL',
    registerRole: 'hybrid',
  },
];

export function PortalLoginView({ tenant = null, unknownTenantSlug }: PortalLoginViewProps) {
  const { t, locale, authFetch, setSession } = useTrucker();
  const router = useRouter();

  const defaultTab: PortalTab =
    tenant?.tenant_type === 'CARRIER' || tenant?.tenant_type === 'HYBRID'
      ? 'TRUCKER'
      : 'SHIPPER';

  const [portalTab, setPortalTab] = useState<PortalTab>(defaultTab);
  const [authMethod, setAuthMethod] = useState<AuthMethod>('PASSWORD');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('expired') === '1') {
        setSessionExpired(true);
      }
    }
  }, []);

  // Quick Track Shipment widget state
  const [trackInput, setTrackInput] = useState('');

  // WhatsApp 2FA / Passwordless OTP Modal state
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpPurpose, setOtpPurpose] = useState<'LOGIN_2FA' | 'PASSWORDLESS_LOGIN'>('LOGIN_2FA');
  const [initialChallenge, setInitialChallenge] = useState<OtpDispatchResult | null>(null);

  const activeTabConfig = PORTAL_TABS.find((p) => p.id === portalTab) || PORTAL_TABS[0];
  const brandPrimary = tenant?.branding?.primary_color || '#F59E0B';
  const brandAccent = tenant?.branding?.accent_color || '#10B981';
  const brandSurface = tenant?.branding?.surface_color || '#0F172A';

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      const res = await authFetch('/v2/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          tenant_slug: tenant?.slug || '',
          portal_tab: portalTab,
          locale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.detail || t('Invalid credentials.', 'بيانات الدخول غير صحيحة.'));
        return;
      }

      if (data.requires_2fa && data.challenge) {
        setOtpPurpose('LOGIN_2FA');
        setInitialChallenge(data.challenge as OtpDispatchResult);
        setOtpModalOpen(true);
        return;
      }

      if (data.authenticated && data.user) {
        setSession(data.user, data.access_token);
        router.push(data.redirect_path || '/account');
      }
    } catch {
      setErrorMsg(t('Connection error during sign-in.', 'حدث خطأ في الاتصال أثناء تسجيل الدخول.'));
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordlessRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (identifier.trim().length < 5) {
      setErrorMsg(
        t(
          'Enter your registered WhatsApp phone number (+967 / +966...) or email.',
          'أدخل رقم واتساب المسجل (+967 / +966...) أو البريد الإلكتروني.'
        )
      );
      return;
    }
    setLoading(true);
    try {
      const res = await authFetch('/v2/auth/2fa/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'PASSWORDLESS_LOGIN',
          identifier: identifier.trim(),
          locale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.detail || t('Could not send WhatsApp OTP.', 'تعذر إرسال رمز واتساب.'));
        return;
      }
      setOtpPurpose('PASSWORDLESS_LOGIN');
      setInitialChallenge(data as OtpDispatchResult);
      setOtpModalOpen(true);
    } catch {
      setErrorMsg(t('Network error requesting WhatsApp login.', 'خطأ في الاتصال أثناء طلب رمز الدخول.'));
    } finally {
      setLoading(false);
    }
  };

  const handleQuickTrack = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = trackInput.trim();
    if (!raw) return;
    if (/^TRK-/i.test(raw)) {
      router.push(`/track/${encodeURIComponent(raw.toUpperCase())}`);
      return;
    }
    const cleaned = normalizeSlug(raw);
    if (!cleaned) return;
    router.push(`/${cleaned}/tracking`);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {unknownTenantSlug && (
        <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            {t(
              `Organization portal "/${unknownTenantSlug}/login" was not found. Sign in via the standard Trucker OS gateway below.`,
              `لم يتم العثور على بوابة المؤسسة "/${unknownTenantSlug}/login". يمكنك تسجيل الدخول عبر البوابة الرئيسية أدناه.`
            )}
          </span>
          <Link href="/register?role=fleet" className="font-bold text-amber-500 hover:underline">
            {t('Reserve This Slug →', 'احجز هذا الرابط ←')}
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main Sign-In Card */}
        <div
          className="lg:col-span-7 lightable-card rounded-3xl p-6 sm:p-8 space-y-6 overflow-hidden"
          style={tenant ? { borderTop: `3px solid ${brandPrimary}` } : undefined}
        >
          {tenant?.branding?.banner_url && (
            <div
              className="-mx-6 -mt-6 sm:-mx-8 sm:-mt-8 mb-2 h-24 bg-cover bg-center border-b border-[var(--border-subtle)]"
              style={{
                backgroundColor: brandSurface,
                backgroundImage: `url(${tenant.branding.banner_url})`,
              }}
            />
          )}
          {/* Branded Header (White-Label Tenant OR Trucker OS Core) */}
          <div className="flex items-start justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-3.5">
              {tenant ? (
                tenant.branding?.logo_url ? (
                  <img
                    src={tenant.branding.logo_url}
                    alt={tenant.name_en}
                    className="w-12 h-12 rounded-2xl object-cover shrink-0 shadow-lg border"
                    style={{ borderColor: brandAccent, backgroundColor: brandSurface }}
                  />
                ) : (
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center text-white font-extrabold text-lg shrink-0 shadow-lg"
                    style={{ backgroundColor: brandPrimary }}
                  >
                    {tenant.branding?.logo_initials || tenant.name_en.slice(0, 2).toUpperCase()}
                  </div>
                )
              ) : (
                <BrandLogo size={46} />
              )}
              <div>
                <div className="text-[11px] font-mono font-bold" style={{ color: brandPrimary }}>
                  {tenant
                    ? `${t('WHITE-LABEL TENANT PORTAL', 'بوابة الدخول الخاصة بالمؤسسة')} · /${tenant.slug}`
                    : t('TRUCKER OS UNIFIED ACCESS', 'بوابة الدخول الموحدة — تراكر أُو إس')}
                </div>
                <h1 className="text-xl sm:text-2xl font-extrabold mt-0.5">
                  {tenant
                    ? t(tenant.name_en, tenant.name_ar)
                    : t('Sign In to Your Freight Portal', 'تسجيل الدخول إلى بوابتك اللوجستية')}
                </h1>
                {tenant?.branding?.tagline_en && (
                  <p className="text-xs theme-muted mt-0.5">
                    {t(tenant.branding.tagline_en, tenant.branding.tagline_ar || tenant.branding.tagline_en)}
                  </p>
                )}
              </div>
            </div>
            {tenant?.kyc_verified && (
              <span
                className="text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1 rounded-full border"
                style={{ color: brandAccent, borderColor: `${brandAccent}55` }}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{t('KYC Verified', 'موثّق')}</span>
              </span>
            )}
          </div>

          {sessionExpired && (
            <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                {t(
                  'Session Expired for Your Security — Please sign in again to continue.',
                  'انتهت الجلسة لحماية أمان حسابك — يرجى تسجيل الدخول مجدداً للمتابعة.'
                )}
              </span>
            </div>
          )}

          {/* Role-Aware Portal Tabs */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border theme-surface">
            {PORTAL_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = portalTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setPortalTab(tab.id);
                    setErrorMsg('');
                  }}
                  className={`py-2.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-amber-500 text-slate-950'
                      : 'theme-muted hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t(tab.en, tab.ar)}</span>
                </button>
              );
            })}
          </div>

          {/* Auth Method Toggle: Password vs Passwordless WhatsApp OTP */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="inline-flex rounded-xl border theme-surface p-1 gap-1">
              <button
                type="button"
                onClick={() => {
                  setAuthMethod('PASSWORD');
                  setErrorMsg('');
                }}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                  authMethod === 'PASSWORD'
                    ? 'bg-[var(--text-primary)] text-[var(--bg-app)]'
                    : 'theme-muted'
                }`}
              >
                {t('Password Sign-In', 'كلمة المرور')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMethod('WHATSAPP_OTP');
                  setErrorMsg('');
                }}
                className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  authMethod === 'WHATSAPP_OTP'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'theme-muted'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>{t('Passwordless WhatsApp OTP', 'دخول بدون كلمة مرور (واتساب)')}</span>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {authMethod === 'PASSWORD' ? (
            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Email or WhatsApp Phone Number', 'البريد الإلكتروني أو رقم واتساب')}
                </label>
                <input
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="name@company.ye"
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold">
                    {t('Password', 'كلمة المرور')}
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-bold text-amber-500 hover:underline inline-flex items-center gap-1"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{t('Forgot Password?', 'نسيت كلمة المرور؟')}</span>
                  </Link>
                </div>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold text-sm cursor-pointer transition-colors"
              >
                {loading
                  ? t('Authenticating...', 'جاري التحقق...')
                  : t('Sign In to Portal', 'تسجيل الدخول إلى البوابة')}
              </button>
            </form>
          ) : (
            <form onSubmit={handlePasswordlessRequest} className="space-y-4">
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Built for drivers and field dispatchers: enter your registered WhatsApp number to receive a one-time 6-digit login code—no password required.',
                  'مخصص للسائقين والمنسقين الميدانيين: أدخل رقم واتساب المسجل لاستلام رمز دخول فوري من 6 أرقام دون الحاجة لكلمة مرور.'
                )}
              </p>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Registered WhatsApp Phone Number', 'رقم واتساب المسجل')}
                </label>
                <input
                  required
                  type="tel"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="+9677XXXXXXXX"
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <MessageSquare className="w-4 h-4 shrink-0" />
                <span>
                  {loading
                    ? t('Sending WhatsApp Code...', 'جاري إرسال رمز واتساب...')
                    : t('Send WhatsApp Login Code', 'إرسال رمز الدخول عبر واتساب')}
                </span>
              </button>
            </form>
          )}

          {/* Create Account Footer */}
          <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="theme-muted">
              {t('New to Trucker OS?', 'مستخدم جديد على المنصة؟')}
            </span>
            <Link
              href={`/register?role=${activeTabConfig.registerRole}`}
              className="font-extrabold text-amber-500 hover:underline inline-flex items-center gap-1.5"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>{t('Create Multi-Role / Hybrid Account', 'إنشاء حساب ناقل أو شاحن أو 3PL')}</span>
            </Link>
          </div>
        </div>

        {/* Right Utility Column: Quick Track Shipment + White-Label Tenant Directory */}
        <div className="lg:col-span-5 space-y-5">
          {/* Quick Track Shipment Widget */}
          <div className="lightable-card rounded-3xl p-6 space-y-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
                <Search className="w-4 h-4 shrink-0" />
                <span>{t('QUICK TRACK SHIPMENT (NO LOGIN)', 'تتبع شحنة فوري (بدون تسجيل دخول)')}</span>
              </div>
              <h2 className="text-lg font-extrabold">
                {t('Track by Shipment Token or Slug', 'تتبع الشحنة برقم المرجع أو الرابط')}
              </h2>
              <p className="text-xs theme-muted">
                {t(
                  'Enter a shipment reference (e.g. TRK-YE-2026-1001) or truck plate to view live corridor status and milestone escrow.',
                  'أدخل رقم الشحنة (مثل TRK-YE-2026-1001) أو رقم لوحة الشاحنة لمتابعة حالة الممر والضمان.'
                )}
              </p>
            </div>

            <form onSubmit={handleQuickTrack} className="flex gap-2">
              <input
                required
                value={trackInput}
                onChange={(e) => setTrackInput(e.target.value)}
                placeholder="TRK-YE-2026-1001"
                dir="ltr"
                className="theme-input flex-1 rounded-xl px-3.5 py-2.5 font-mono text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <span>{t('Track', 'تتبع')}</span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 text-[11px] theme-muted">
              <span>{t('Live examples:', 'أمثلة حية:')}</span>
              {['TRK-YE-2026-1001', 'TRK-GCC-2026-1002'].map((ref) => (
                <button
                  key={ref}
                  type="button"
                  onClick={() => setTrackInput(ref)}
                  className="font-mono text-amber-500 hover:underline cursor-pointer"
                  dir="ltr"
                >
                  {ref}
                </button>
              ))}
            </div>
          </div>

          {/* White-Label Tenant Portals */}
          <div className="lightable-card rounded-3xl p-6 space-y-3">
            <div className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 shrink-0" />
              <span>{t('WHITE-LABEL TENANT PORTALS', 'بوابات الدخول الخاصة بالمؤسسات')}</span>
            </div>
            <p className="text-xs theme-muted">
              {t(
                'Each registered Fleet, Shipper, or Hybrid 3PL receives its own branded login route at /[slug]/login.',
                'تحصل كل شركة مسجلة على بوابة دخول خاصة بعلامتها التجارية عبر الرابط /[slug]/login.'
              )}
            </p>
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {[
                { slug: 'al-saeed-overland', en: 'Al-Saeed Overland (HYBRID)', ar: 'شركة السعيد للنقل (HYBRID)' },
                { slug: 'yemen-grain-traders', en: 'Yemen Grain Traders (SHIPPER)', ar: 'المجموعة اليمنية للحبوب (شاحن)' },
                { slug: 'hadramout-exports', en: 'Hadramout Cold-Chain (HYBRID)', ar: 'حضرموت للتبريد (HYBRID)' },
              ].map((item) => (
                <Link
                  key={item.slug}
                  href={`/${item.slug}/login`}
                  className="py-2.5 flex items-center justify-between hover:text-amber-500 transition-colors"
                >
                  <span className="font-semibold">{t(item.en, item.ar)}</span>
                  <span className="font-mono text-[11px] theme-muted" dir="ltr">
                    /{item.slug}/login
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* WhatsApp 2FA / Passwordless OTP Modal */}
      <WhatsApp2FAModal
        open={otpModalOpen}
        onClose={() => setOtpModalOpen(false)}
        purpose={otpPurpose}
        initialChallenge={initialChallenge}
        identifier={identifier}
        titleEn={
          otpPurpose === 'PASSWORDLESS_LOGIN'
            ? 'Complete Passwordless WhatsApp Sign-In'
            : 'Confirm Login with WhatsApp 2FA'
        }
        titleAr={
          otpPurpose === 'PASSWORDLESS_LOGIN'
            ? 'إتمام الدخول السريع عبر واتساب'
            : 'تأكيد تسجيل الدخول عبر واتساب 2FA'
        }
        subtitleEn="Enter the 6-digit verification code dispatched to your registered WhatsApp number."
        subtitleAr="أدخل رمز التحقق المكون من 6 أرقام المرسل إلى رقم واتساب المسجل في حسابك."
        onVerified={(res) => {
          setOtpModalOpen(false);
          if (res.user) {
            setSession(res.user, res.accessToken);
            router.push(res.redirectPath || '/account');
          }
        }}
      />
    </div>
  );
}
