'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Fingerprint,
  KeyRound,
  Package,
  Search,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import {
  normalizeCanonicalTenantType,
  normalizeSlug,
  resolveFieldPlaceholders,
  resolveViewerPersona,
  type TenantPublicProfile,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { sanitizeNextRedirectPath } from '../lib/authRedirect';
import { BrandLogo } from './BrandLogo';

type PortalTab = 'SHIPPER' | 'TRUCKER';

interface PortalLoginViewProps {
  tenant?: TenantPublicProfile | null;
  unknownTenantSlug?: string;
  sampleTrackingRefs?: string[];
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

export function PortalLoginView({
  tenant = null,
  unknownTenantSlug,
  sampleTrackingRefs = [],
}: PortalLoginViewProps) {
  const { t, locale, authFetch, setSession } = useTrucker();
  const router = useRouter();

  const canonicalTenantType = tenant
    ? normalizeCanonicalTenantType(tenant.tenant_type)
    : null;
  const defaultTab: PortalTab =
    canonicalTenantType === 'CARRIER_FLEET' ||
    canonicalTenantType === 'OWNER_OPERATOR' ||
    canonicalTenantType === 'SEA_CARRIER_LINE' ||
    canonicalTenantType === 'AIR_CARRIER_CARGO' ||
    canonicalTenantType === 'FREIGHT_FORWARDER_3PL'
      ? 'TRUCKER'
      : 'SHIPPER';

  const [portalTab, setPortalTab] = useState<PortalTab>(defaultTab);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);
  const [nextPath, setNextPath] = useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [passkeyNotice, setPasskeyNotice] = useState('');

  const effectiveLoginTenantType =
    canonicalTenantType ||
    (portalTab === 'TRUCKER' ? 'CARRIER_FLEET' : 'SHIPPER_COMMERCIAL');
  const effectiveLoginPersona = resolveViewerPersona(effectiveLoginTenantType);
  const fieldPlaceholders = resolveFieldPlaceholders(
    effectiveLoginTenantType,
    effectiveLoginPersona,
    locale === 'ar',
    tenant?.slug
  );
  const showDualRoleTabs = !tenant || fieldPlaceholders.showDualLoginTabs;

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('expired') === '1') {
        setSessionExpired(true);
      }
      const safeNext = sanitizeNextRedirectPath(params.get('next'), tenant?.slug);
      if (safeNext) {
        setNextPath(safeNext);
      }
      setPasskeySupported(Boolean(window.PublicKeyCredential && navigator.credentials?.get));
    }
  }, [tenant?.slug]);

  // Quick Track Shipment widget state
  const [trackInput, setTrackInput] = useState('');

  const activeTabConfig = PORTAL_TABS.find((p) => p.id === portalTab) || PORTAL_TABS[0];
  const brandPrimary = tenant?.branding?.primary_color || '#F59E0B';
  const brandAccent = tenant?.branding?.accent_color || '#10B981';
  const brandSurface = tenant?.branding?.surface_color || 'var(--bg-surface)';
  const quickTrackExamples = sampleTrackingRefs.filter(Boolean).slice(0, 3);
  const quickTrackPlaceholder = quickTrackExamples[0] || fieldPlaceholders.trackingRef;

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

      if (data.authenticated && data.user) {
        setSession(data.user, data.access_token);
        const safeApiRedirect = sanitizeNextRedirectPath(
          data.redirect_path,
          tenant?.slug || data.user.tenant_slug
        );
        const target = nextPath || safeApiRedirect || (tenant ? '/portal' : '/account');
        router.push(target);
      }
    } catch {
      setErrorMsg(t('Connection error during sign-in.', 'حدث خطأ في الاتصال أثناء تسجيل الدخول.'));
    } finally {
      setLoading(false);
    }
  };

  const base64urlToBytes = (b64u: string): ArrayBuffer => {
    const pad = '='.repeat((4 - (b64u.length % 4)) % 4);
    const b64 = (b64u + pad).replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(b64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out.buffer;
  };

  const bytesToBase64url = (buf: ArrayBuffer): string => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
    return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  const handlePasskeySignIn = async () => {
    setErrorMsg('');
    setPasskeyNotice('');
    if (!identifier.trim()) {
      setErrorMsg(
        t(
          'Enter your email or phone first to locate host-bound passkeys for this portal.',
          'أدخل بريدك الإلكتروني أو رقم هاتفك أولاً للتحقق من مفاتيح المرور المرتبطة بهذا النطاق.'
        )
      );
      return;
    }
    if (!passkeySupported) {
      setPasskeyNotice(
        t(
          'Platform biometrics / WebAuthn is unavailable on this browser. Use password sign-in above.',
          'المصادقة البيومترية (WebAuthn) غير متاحة في هذا المتصفح. استخدم كلمة المرور أعلاه.'
        )
      );
      return;
    }
    setPasskeyBusy(true);
    try {
      const rpId = window.location.hostname;
      const optRes = await authFetch('/v2/auth/passkeys/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          tenant_slug: tenant?.slug || '',
          rp_id: rpId,
        }),
      });
      const optData = await optRes.json();
      if (!optRes.ok) {
        setErrorMsg(
          optData?.detail ||
            t(
              'No passkey is registered for this account on this host.',
              'لا يوجد مفتاح مرور مسجل لهذا الحساب على هذا النطاق.'
            )
        );
        return;
      }
      const cred = (await navigator.credentials.get({
        publicKey: {
          challenge: base64urlToBytes(String(optData.challenge || '')),
          rpId: String(optData.rpId || rpId),
          allowCredentials: Array.isArray(optData.allowCredentials)
            ? optData.allowCredentials.map((c: { id: string; transports?: AuthenticatorTransport[] }) => ({
                type: 'public-key' as const,
                id: base64urlToBytes(c.id),
                transports: c.transports,
              }))
            : [],
          userVerification: 'preferred',
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;
      if (!cred) {
        setPasskeyNotice(t('Passkey prompt cancelled.', 'تم إلغاء التحقق بالبصمة.'));
        return;
      }
      const assertion = cred.response as AuthenticatorAssertionResponse;
      const verifyRes = await authFetch('/v2/auth/passkeys/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          credential_id: bytesToBase64url(cred.rawId),
          client_data_json: bytesToBase64url(assertion.clientDataJSON),
          authenticator_data: bytesToBase64url(assertion.authenticatorData),
          signature: bytesToBase64url(assertion.signature),
          tenant_slug: tenant?.slug || '',
          rp_id: rpId,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        setErrorMsg(
          verifyData?.detail ||
            t('Passkey verification failed on this host.', 'فشل التحقق من مفتاح المرور على هذا النطاق.')
        );
        return;
      }
      if (verifyData.authenticated && verifyData.user) {
        setSession(verifyData.user, verifyData.access_token);
        const safeApiRedirect = sanitizeNextRedirectPath(
          verifyData.redirect_path,
          tenant?.slug || verifyData.user.tenant_slug
        );
        router.push(nextPath || safeApiRedirect || (tenant ? '/portal' : '/account'));
      }
    } catch {
      setPasskeyNotice(
        t(
          'Biometric verification was cancelled or timed out.',
          'تم إلغاء المصادقة البيومترية أو انتهت المهلة.'
        )
      );
    } finally {
      setPasskeyBusy(false);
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

          {/* Tenant- & Persona-Aware Portal Tabs (Single-type portals NEVER show contradictory Shipper vs Carrier tabs) */}
          {showDualRoleTabs ? (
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
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-slate-950/85 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-extrabold text-amber-300">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{fieldPlaceholders.loginScopeLabel}</span>
              </div>
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                {effectiveLoginPersona}
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handlePasswordLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block">
                {t('Email or Phone / WhatsApp Number', 'البريد الإلكتروني أو رقم الهاتف / واتساب')}
              </label>
              <input
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={fieldPlaceholders.authIdentifier}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
              <p className="text-[11px] theme-muted">{fieldPlaceholders.loginHelperText}</p>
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

            <button
              type="button"
              data-testid="passkey-signin-btn"
              disabled={passkeyBusy || loading}
              onClick={() => void handlePasskeySignIn()}
              className="w-full py-2.5 rounded-xl border border-amber-500/35 bg-slate-950 hover:border-amber-500/70 disabled:opacity-60 text-amber-300 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Fingerprint className="w-4 h-4 shrink-0" />
              <span>
                {passkeyBusy
                  ? t('Waiting for Passkey / Biometrics…', 'بانتظار البصمة أو مفتاح المرور…')
                  : t('Passkey / Biometric Sign-In (Host-Bound)', 'تسجيل الدخول بالبصمة / مفتاح المرور (مقيد بالنطاق)')}
              </span>
            </button>

            {passkeyNotice && (
              <div className="p-2.5 rounded-xl border border-amber-500/30 bg-slate-950 text-[11px] text-amber-300 font-medium">
                {passkeyNotice}
              </div>
            )}
          </form>

          {/* Create Account Footer (only on global platform login, hidden on isolated tenant login) */}
          {!tenant && (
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
          )}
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
                {fieldPlaceholders.trackingHelperText}
              </p>
            </div>

            <form onSubmit={handleQuickTrack} className="flex gap-2">
              <input
                required
                value={trackInput}
                onChange={(e) => setTrackInput(e.target.value)}
                placeholder={quickTrackPlaceholder}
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

            {quickTrackExamples.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] theme-muted">
                <span>{tenant ? t('Organization tracking examples:', 'أمثلة تتبع من المؤسسة:') : t('Live examples:', 'أمثلة حية:')}</span>
                {quickTrackExamples.map((ref) => (
                  <button
                    key={ref}
                    type="button"
                    onClick={() => setTrackInput(ref)}
                    className="font-mono text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    dir="ltr"
                  >
                    {ref}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* White-Label Tenant Portal Info (only on global platform login; never leak other tenants on isolated subdomain) */}
          {!tenant && (
            <div className="lightable-card rounded-3xl p-6 space-y-3 border border-amber-500/25 bg-slate-950/90">
              <div className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
                <Building2 className="w-4 h-4 shrink-0" />
                <span>{t('WHITE-LABEL TENANT PORTALS', 'بوابات الدخول الخاصة بالمؤسسات')}</span>
              </div>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Each verified organization receives a sovereign isolated portal at https://{slug}.trucker-ye.online/login with strict tenant-type access controls.',
                  'تحصل كل مؤسسة موثقة على بوابة دخول سيادية معزولة عبر الرابط https://{slug}.trucker-ye.online/login بضوابط وصول صارمة حسب نوع المؤسسة.'
                )}
              </p>
              <div className="pt-1 flex flex-wrap gap-2">
                <Link
                  href="/register"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs transition-colors"
                >
                  {t('Register Your Organization Portal', 'تسجيل بوابة مؤسستك الجديدة')}
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
