'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  LogOut,
  MessageSquare,
  Repeat2,
  ShieldCheck,
  UserCircle2,
  Wallet,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  type ActivePortalRole,
  type CurrencyCode,
  type LocaleCode,
  type NotificationPreferences,
  type OtpPurpose,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../../context/TruckerContext';
import { AvatarUploadStudio } from '../../components/AvatarUploadStudio';
import { PasswordStrengthMeter } from '../../components/PasswordStrengthMeter';
import { WhatsApp2FAModal } from '../../components/WhatsApp2FAModal';

const ROLE_META: Record<
  ActivePortalRole,
  { en: string; ar: string; portalPath: string }
> = {
  CARRIER: { en: 'Carrier / Fleet', ar: 'ناقل / أسطول', portalPath: '/truck-portal' },
  DRIVER: { en: 'Driver / Operator', ar: 'سائق / شاحنة', portalPath: '/truck-portal' },
  SHIPPER: { en: 'Shipper / Trader', ar: 'شاحن / تاجر', portalPath: '/shipper-portal' },
  NGO: { en: 'UN / NGO Humanitarian', ar: 'منظمة أممية / إنسانية', portalPath: '/ngo-portal' },
  CUSTOMS_BROKER: { en: 'Licensed Customs Broker', ar: 'مخلص جمركي مرخص', portalPath: '/customs-portal' },
  BROKER: { en: '3PL Broker', ar: 'وسيط 3PL', portalPath: '/shipper-portal' },
  ADMIN: { en: 'Platform Admin', ar: 'إدارة المنصة', portalPath: '/super-admin' },
};

type PendingSensitiveAction =
  | { type: 'DISABLE_LOGIN_2FA' }
  | { type: 'SENSITIVE_PROFILE_SAVE'; payoutCurrency: CurrencyCode; newPassword: string };

export default function UserAccountControlPanel() {
  const {
    t,
    locale,
    setLocale,
    currency,
    setCurrency,
    user,
    authLoading,
    setUser,
    logout,
    switchActiveRole,
    authFetch,
  } = useTrucker();
  const router = useRouter();

  // Profile & Localization state
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [companyRoleTitle, setCompanyRoleTitle] = useState('');
  const [bioAr, setBioAr] = useState('');
  const [bioEn, setBioEn] = useState('');
  const [prefLocale, setPrefLocale] = useState<LocaleCode>('ar');
  const [prefCurrency, setPrefCurrency] = useState<CurrencyCode>('USD');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>({
    in_app: true,
    whatsapp: true,
    email: true,
  });

  // Sensitive Security & Payout state (gated by mandatory WhatsApp 2FA)
  const [payoutCurrency, setPayoutCurrency] = useState<CurrencyCode>('USD');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Status & Modal state
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingSecurity, setSavingSecurity] = useState(false);
  const [switchingRole, setSwitchingRole] = useState<ActivePortalRole | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalPurpose, setModalPurpose] = useState<OtpPurpose>('SENSITIVE_ACTION');
  const [modalTitle, setModalTitle] = useState({ en: '', ar: '' });
  const [modalSubtitle, setModalSubtitle] = useState({ en: '', ar: '' });
  const [pendingAction, setPendingAction] = useState<PendingSensitiveAction | null>(null);

  useEffect(() => {
    if (!user) return;
    setNameAr(user.full_name_ar || '');
    setNameEn(user.full_name_en || '');
    setEmail(user.email || '');
    setPhone(user.phone || '');
    setCompanyRoleTitle(user.company_role_title || '');
    setBioAr(user.bio_ar || '');
    setBioEn(user.bio_en || '');
    setPrefLocale(user.locale === 'en' ? 'en' : 'ar');
    setPrefCurrency(user.currency || 'USD');
    setPayoutCurrency(user.payout_currency || user.currency || 'USD');
    setNotifPrefs(
      user.notification_preferences || { in_app: true, whatsapp: true, email: true }
    );
  }, [user]);

  if (authLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16">
        <div className="lightable-card rounded-3xl p-8 text-center space-y-3">
          <div className="w-10 h-10 rounded-full border-2 border-amber-500 border-t-transparent animate-spin mx-auto" />
          <p className="text-sm font-semibold theme-muted">
            {t('Verifying your secure session...', 'جاري التحقق من جلستك الآمنة...')}
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="lightable-card rounded-3xl p-8 text-center space-y-5">
          <UserCircle2 className="w-14 h-14 mx-auto text-amber-500" />
          <div className="space-y-1.5">
            <h1 className="text-xl font-extrabold">
              {t('Sign in to access your Account & 2FA Security Center', 'سجل الدخول للوصول إلى مركز الحساب والأمان الثنائي')}
            </h1>
            <p className="text-xs theme-muted leading-relaxed">
              {t(
                'Manage your profile picture, dual-role HYBRID workspace, WhatsApp 2FA protection, and payout settlement currency.',
                'أدر صورتك الشخصية، تبديل الأدوار المزدوجة (HYBRID)، التحقق الثنائي عبر واتساب، وعملة التسويات المالية.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/login"
              className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm transition-colors"
            >
              {t('Sign In', 'تسجيل الدخول')}
            </Link>
            <Link
              href="/register"
              className="px-6 py-2.5 rounded-xl border theme-surface hover:border-amber-500/60 font-bold text-sm transition-colors"
            >
              {t('Create Account', 'إنشاء حساب جديد')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const currentActiveRole: ActivePortalRole = user.active_role || 'SHIPPER';
  const activeRoleMeta = ROLE_META[currentActiveRole] || ROLE_META.SHIPPER;
  const availableRoleList: ActivePortalRole[] =
    user.available_roles && user.available_roles.length > 0
      ? user.available_roles
      : [currentActiveRole];

  const showBanner = (type: 'ok' | 'err', text: string) => {
    setStatusBanner({ type, text });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSignOut = async () => {
    await logout();
    router.push('/login');
  };

  const handleRoleSwitch = async (role: ActivePortalRole) => {
    if (role === user.active_role) return;
    setSwitchingRole(role);
    const res = await switchActiveRole(role);
    setSwitchingRole(null);
    if (res.ok) {
      const label = ROLE_META[role];
      showBanner(
        'ok',
        t(
          `Active workspace switched to ${label.en} without signing out.`,
          `تم تبديل الدور النشط إلى (${label.ar}) فوراً دون الحاجة لإعادة تسجيل الدخول.`
        )
      );
    } else {
      showBanner('err', res.detail || t('Could not switch role.', 'تعذر تبديل الدور.'));
    }
  };

  const handleSaveIdentityAndPrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setStatusBanner(null);

    try {
      const res = await authFetch('/v2/auth/profile/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name_ar: nameAr.trim(),
          full_name_en: nameEn.trim(),
          email: email.trim(),
          phone: phone.trim(),
          company_role_title: companyRoleTitle.trim(),
          bio_ar: bioAr.trim(),
          bio_en: bioEn.trim(),
          locale: prefLocale,
          currency: prefCurrency,
          notification_preferences: notifPrefs,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showBanner('err', data?.detail || t('Failed to save profile settings.', 'فشل حفظ بيانات الحساب.'));
        return;
      }
      setUser(data);
      if (prefLocale !== locale) setLocale(prefLocale);
      if (prefCurrency !== currency) setCurrency(prefCurrency);
      showBanner(
        'ok',
        t(
          'Identity, localization, and notification preferences saved.',
          'تم حفظ بيانات الهوية واللغة والعملة وتفضيلات الإشعارات بنجاح.'
        )
      );
    } catch {
      showBanner('err', t('Network error saving profile.', 'خطأ في الاتصال أثناء حفظ الملف الشخصي.'));
    } finally {
      setSavingProfile(false);
    }
  };

  const openWhatsAppVerifyPhone = () => {
    setPendingAction(null);
    setModalPurpose('PHONE_VERIFY');
    setModalTitle({
      en: 'Verify Your WhatsApp Number',
      ar: 'توثيق رقم واتساب الخاص بك',
    });
    setModalSubtitle({
      en: 'Confirm ownership of your WhatsApp number for dispatch alerts and mandatory 2FA protection.',
      ar: 'أكّد ملكية رقم واتساب لاستلام إشعارات التشغيل وتفعيل الحماية الثنائية للعمليات الحساسة.',
    });
    setModalOpen(true);
  };

  const handleToggleLogin2FA = async (enable: boolean) => {
    setStatusBanner(null);
    if (!enable) {
      setPendingAction({ type: 'DISABLE_LOGIN_2FA' });
      setModalPurpose('SENSITIVE_ACTION');
      setModalTitle({
        en: 'Confirm Disabling Login 2FA',
        ar: 'تأكيد تعطيل التحقق الثنائي عند الدخول',
      });
      setModalSubtitle({
        en: 'Disabling login 2FA is a sensitive security action and requires a WhatsApp OTP verification code.',
        ar: 'تعطيل التحقق الثنائي عند تسجيل الدخول إجراء أمني حساس ويتطلب رمز تحقق عبر واتساب.',
      });
      setModalOpen(true);
      return;
    }

    setSavingSecurity(true);
    try {
      const res = await authFetch('/v2/auth/2fa/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        showBanner('err', data?.detail || t('Could not enable WhatsApp 2FA.', 'تعذر تفعيل التحقق الثنائي.'));
        return;
      }
      if (data?.user) setUser(data.user);
      showBanner(
        'ok',
        t(
          'WhatsApp 2FA is now enabled for every login to your account.',
          'تم تفعيل التحقق الثنائي عبر واتساب لكل عملية تسجيل دخول إلى حسابك.'
        )
      );
    } catch {
      showBanner('err', t('Network error updating 2FA setting.', 'خطأ في الاتصال أثناء تحديث إعداد التحقق الثنائي.'));
    } finally {
      setSavingSecurity(false);
    }
  };

  const handleRequestSensitiveSave = (e: React.FormEvent) => {
    e.preventDefault();
    setStatusBanner(null);

    const isPayoutChanged = payoutCurrency !== (user.payout_currency || user.currency);
    const isPasswordChanged = newPassword.length > 0;

    if (!isPayoutChanged && !isPasswordChanged) {
      showBanner(
        'err',
        t(
          'Select a different payout currency or enter a new password to update.',
          'اختر عملة تسوية مختلفة أو أدخل كلمة مرور جديدة للتحديث.'
        )
      );
      return;
    }

    if (isPasswordChanged) {
      if (newPassword.length < 8) {
        showBanner(
          'err',
          t('New password must be at least 8 characters.', 'يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.')
        );
        return;
      }
      if (newPassword !== confirmPassword) {
        showBanner(
          'err',
          t('New password and confirmation do not match.', 'كلمة المرور الجديدة وتأكيدها غير متطابقتين.')
        );
        return;
      }
    }

    setPendingAction({
      type: 'SENSITIVE_PROFILE_SAVE',
      payoutCurrency,
      newPassword,
    });
    setModalPurpose('SENSITIVE_ACTION');
    setModalTitle({
      en: 'Mandatory WhatsApp 2FA Verification',
      ar: 'التحقق الإلزامي عبر واتساب للإجراءات الحساسة',
    });
    setModalSubtitle({
      en: 'Updating payout settlement currency or changing your password requires a 6-digit WhatsApp OTP.',
      ar: 'تعديل عملة التسويات المالية أو تغيير كلمة المرور يتطلب رمز تحقق مكوّن من 6 أرقام عبر واتساب.',
    });
    setModalOpen(true);
  };

  const handleModalVerified = async (result: {
    actionToken?: string;
    user?: typeof user;
  }) => {
    setModalOpen(false);

    if (modalPurpose === 'PHONE_VERIFY') {
      if (result.user) setUser(result.user);
      showBanner(
        'ok',
        t('Your WhatsApp number is now verified!', 'تم توثيق رقم واتساب الخاص بك بنجاح!')
      );
      return;
    }

    if (!pendingAction || !result.actionToken) return;
    setSavingSecurity(true);

    try {
      if (pendingAction.type === 'DISABLE_LOGIN_2FA') {
        const res = await authFetch('/v2/auth/2fa/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: false,
            action_verification_token: result.actionToken,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showBanner('err', data?.detail || t('Could not disable login 2FA.', 'تعذر تعطيل التحقق الثنائي.'));
          return;
        }
        if (data?.user) setUser(data.user);
        showBanner(
          'ok',
          t(
            'Login WhatsApp 2FA disabled. Mandatory WhatsApp 2FA remains active for sensitive actions.',
            'تم تعطيل التحقق الثنائي عند الدخول، ويبقى التحقق الإلزامي عبر واتساب مفعلاً للإجراءات الحساسة.'
          )
        );
      } else if (pendingAction.type === 'SENSITIVE_PROFILE_SAVE') {
        const res = await authFetch('/v2/auth/profile/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payout_currency: pendingAction.payoutCurrency,
            new_password: pendingAction.newPassword || undefined,
            action_verification_token: result.actionToken,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showBanner('err', data?.detail || t('Could not apply security update.', 'تعذر تطبيق التحديث الأمني.'));
          return;
        }
        setUser(data);
        setNewPassword('');
        setConfirmPassword('');
        showBanner(
          'ok',
          t(
            'Verified via WhatsApp 2FA! Security & payout settlement settings updated.',
            'تم التحقق عبر واتساب وتحديث إعدادات الأمان وعملة التسويات المالية بنجاح.'
          )
        );
      }
    } catch {
      showBanner('err', t('Network error completing verified action.', 'خطأ في الاتصال أثناء إتمام الإجراء الموثّق.'));
    } finally {
      setSavingSecurity(false);
      setPendingAction(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      {/* Top Account Identity Header */}
      <div className="lightable-card rounded-3xl p-6 flex flex-wrap items-center justify-between gap-5">
        <div className="flex items-center gap-4">
          {user.avatar_url ? (
            <img
              src={user.avatar_url}
              alt={t(user.full_name_en, user.full_name_ar)}
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-2xl object-cover border-2 border-amber-500/50 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-500 text-xl font-extrabold shrink-0">
              {(user.full_name_en || user.full_name_ar || 'TR').slice(0, 2).toUpperCase()}
            </div>
          )}

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-extrabold">{t(user.full_name_en, user.full_name_ar)}</h1>
              <span className="text-xs font-mono font-bold text-amber-500">
                · {t(activeRoleMeta.en, activeRoleMeta.ar)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs theme-muted font-mono" dir="ltr">
              <span>{user.email}</span>
              <span>·</span>
              <span>{user.phone}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs pt-0.5">
              {user.whatsapp_verified ? (
                <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {t('WhatsApp Verified', 'واتساب موثّق')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={openWhatsAppVerifyPhone}
                  className="inline-flex items-center gap-1 text-amber-500 hover:underline font-bold cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  {t('Verify WhatsApp Number Now', 'وثّق رقم واتساب الآن')}
                </button>
              )}

              {user.tenant_slug && (
                <>
                  <span className="theme-muted">·</span>
                  <Link
                    href={`/${user.tenant_slug}`}
                    className="inline-flex items-center gap-1 theme-muted hover:text-amber-500 font-mono transition-colors"
                    dir="ltr"
                  >
                    <span>/{user.tenant_slug}</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                  <Link
                    href={`/${user.tenant_slug}/login`}
                    className="inline-flex items-center gap-1 theme-muted hover:text-amber-500 transition-colors"
                  >
                    <span>{t('White-Label Login URL', 'رابط دخول المنظمة')}</span>
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href={activeRoleMeta.portalPath}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
          >
            <span>{t('Open Portal', 'فتح البوابة')}</span>
            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            className="px-4 py-2 rounded-xl border border-rose-500/40 hover:bg-rose-500/10 text-rose-500 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('Sign Out', 'تسجيل الخروج')}</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {statusBanner && (
        <div
          className={`p-4 rounded-2xl text-xs font-bold flex items-center gap-2.5 ${
            statusBanner.type === 'ok'
              ? 'bg-emerald-500/15 text-emerald-500'
              : 'bg-rose-500/15 text-rose-500'
          }`}
        >
          {statusBanner.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Linked Organizations & Dual-Role (HYBRID) Switcher */}
      <section className="lightable-card rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold flex items-center gap-2">
              <Repeat2 className="w-5 h-5 text-amber-500 shrink-0" />
              <span>{t('Linked Organizations & Dual-Role Switcher', 'المنظمات المرتبطة ومبدّل الأدوار المزدوجة')}</span>
            </h2>
            <p className="text-xs theme-muted mt-1">
              {t(
                'Switch seamlessly between your authorized portals (Carrier, Shipper, Broker, Driver) without signing out.',
                'تنقل فوراً بين بواباتك المصرح بها (ناقل، شاحن، وسيط 3PL، سائق) دون تسجيل الخروج.'
              )}
            </p>
          </div>
          <div className="text-xs font-mono theme-muted">
            {t('Account Type:', 'نوع الحساب:')} <strong className="text-amber-500">{user.tenant_type}</strong>
          </div>
        </div>

        {/* Role Switcher Buttons */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {availableRoleList.map((role) => {
            const meta = ROLE_META[role] || ROLE_META.SHIPPER;
            const isActive = currentActiveRole === role;
            return (
              <button
                key={role}
                type="button"
                disabled={switchingRole !== null}
                onClick={() => handleRoleSwitch(role)}
                className={`p-3.5 rounded-2xl border text-start transition-all cursor-pointer ${
                  isActive
                    ? 'border-amber-500 bg-amber-500/15 text-[var(--text-primary)]'
                    : 'theme-surface hover:border-amber-500/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs">{t(meta.en, meta.ar)}</span>
                  {isActive && <CheckCircle2 className="w-4 h-4 text-amber-500 shrink-0" />}
                </div>
                <div className="text-[11px] theme-muted font-mono mt-1" dir="ltr">
                  {switchingRole === role
                    ? t('Switching...', 'جاري التبديل...')
                    : meta.portalPath}
                </div>
              </button>
            );
          })}
        </div>

        {/* Linked Organizations List */}
        {user.linked_organizations && user.linked_organizations.length > 0 && (
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
            <div className="text-xs font-semibold theme-muted">
              {t('Authorized Organization Profiles', 'ملفات المنظمات المرتبطة')}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {user.linked_organizations.map((org) => (
                <div
                  key={org.tenant_id}
                  className="p-3.5 rounded-2xl border theme-surface flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Building2 className="w-5 h-5 text-amber-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate">{t(org.name_en, org.name_ar)}</div>
                      <div className="text-[11px] font-mono theme-muted truncate" dir="ltr">
                        /{org.slug} · {org.tenant_type}
                      </div>
                    </div>
                  </div>
                  <Link
                    href={`/${org.slug}`}
                    className="text-xs font-bold text-amber-500 hover:underline whitespace-nowrap shrink-0"
                  >
                    {t('View Slug', 'عرض الصفحة')}
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Interactive Avatar Upload & Cropper Studio */}
      <AvatarUploadStudio user={user} onUploaded={(updated) => setUser(updated)} />

      {/* Identity, Localization & Notification Preferences */}
      <form onSubmit={handleSaveIdentityAndPrefs} className="lightable-card rounded-3xl p-6 space-y-6">
        <div className="flex items-center gap-2">
          <Globe className="w-5 h-5 text-amber-500 shrink-0" />
          <h2 className="text-lg font-extrabold">
            {t('Identity, Localization & Notification Preferences', 'الهوية وتفضيلات اللغة والعملة والإشعارات')}
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Full Name (Arabic)', 'الاسم الكامل (بالعربية)')}</label>
            <input
              required
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Full Name (English)', 'الاسم الكامل (بالإنجليزية)')}</label>
            <input
              required
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Email Address', 'البريد الإلكتروني')}</label>
            <input
              type="email"
              required
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold block">
              {t('WhatsApp / Mobile Number (E.164)', 'رقم الجوال / واتساب (مع مفتاح الدولة)')}
            </label>
            <input
              required
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Company Role / Title', 'المسمى الوظيفي في المنظمة')}</label>
            <input
              value={companyRoleTitle}
              onChange={(e) => setCompanyRoleTitle(e.target.value)}
              placeholder={t('e.g., Fleet Operations Director', 'مثال: مدير عمليات الأسطول')}
              className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold block">{t('Default Language', 'اللغة الافتراضية')}</label>
              <select
                value={prefLocale}
                onChange={(e) => setPrefLocale(e.target.value as LocaleCode)}
                className="theme-input w-full rounded-xl px-3 py-2.5 text-sm cursor-pointer"
              >
                <option value="ar">العربية (RTL)</option>
                <option value="en">English (LTR)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold block">{t('Display Currency', 'عملة العرض')}</label>
              <select
                value={prefCurrency}
                onChange={(e) => setPrefCurrency(e.target.value as CurrencyCode)}
                className="theme-input w-full rounded-xl px-3 py-2.5 text-sm cursor-pointer"
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code.replace('_', ' ')} ({t(CURRENCY_SPECS[code].nameEn, CURRENCY_SPECS[code].nameAr)})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Profile Bio (Arabic)', 'نبذة تعريفية (عربي)')}</label>
            <textarea
              rows={2}
              value={bioAr}
              onChange={(e) => setBioAr(e.target.value)}
              className="theme-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold block">{t('Profile Bio (English)', 'نبذة تعريفية (إنجليزي)')}</label>
            <textarea
              rows={2}
              value={bioEn}
              onChange={(e) => setBioEn(e.target.value)}
              className="theme-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>
        </div>

        {/* Notification Channels */}
        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
          <div className="text-xs font-bold flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-amber-500" />
            <span>{t('Notification Channels', 'قنوات الإشعارات والتنبيهات')}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(
              [
                {
                  key: 'in_app',
                  en: 'In-App Dispatch Alerts',
                  ar: 'تنبيهات داخل المنصة',
                },
                {
                  key: 'whatsapp',
                  en: 'WhatsApp Live Updates',
                  ar: 'تحديثات واتساب الفورية',
                },
                {
                  key: 'email',
                  en: 'Email Invoices & PODs',
                  ar: 'الفواتير وإيصالات البريد',
                },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="p-3 rounded-2xl border theme-surface flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-xs font-semibold">{t(item.en, item.ar)}</span>
                <input
                  type="checkbox"
                  checked={notifPrefs[item.key]}
                  onChange={(e) =>
                    setNotifPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="w-4 h-4 accent-amber-500 cursor-pointer"
                />
              </label>
            ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={savingProfile}
          className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm cursor-pointer transition-colors"
        >
          {savingProfile
            ? t('Saving Changes...', 'جاري حفظ التغييرات...')
            : t('Save Profile & Preferences', 'حفظ الملف الشخصي والتفضيلات')}
        </button>
      </form>

      {/* Security, WhatsApp 2FA & Sensitive Actions (Mandatory OTP) */}
      <section id="security" className="lightable-card rounded-3xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
              <span>{t('WhatsApp 2FA Security & Payout Settlement', 'أمان التحقق الثنائي عبر واتساب وعملة التسويات')}</span>
            </h2>
            <p className="text-xs theme-muted mt-1">
              {t(
                'Login WhatsApp 2FA is opt-in. Sensitive actions (password changes, payout currency updates, disabling 2FA) always require a 6-digit WhatsApp OTP.',
                'التحقق الثنائي عند الدخول اختياري. أما الإجراءات الحساسة (تغيير كلمة المرور، تعديل عملة التسويات، تعطيل 2FA) فتتطلب دائماً رمز تحقق عبر واتساب.'
              )}
            </p>
          </div>
        </div>

        {/* Opt-in Login 2FA Toggle Card */}
        <div className="p-4 rounded-2xl border theme-surface flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-bold flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-emerald-500" />
              <span>{t('Require WhatsApp 2FA at Every Login', 'طلب رمز تحقق عبر واتساب عند كل تسجيل دخول')}</span>
            </div>
            <p className="text-xs theme-muted">
              {user.two_factor_enabled
                ? t(
                    'Active: A 6-digit WhatsApp OTP is required after password sign-in.',
                    'مفعّل: يُطلب رمز تحقق عبر واتساب بعد إدخال كلمة المرور.'
                  )
                : t(
                    'Optional: Enable to add a second WhatsApp OTP verification step on every login.',
                    'اختياري: فعّله لإضافة خطوة تحقق ثنائية عبر واتساب في كل مرة تسجل فيها الدخول.'
                  )}
            </p>
          </div>

          <button
            type="button"
            disabled={savingSecurity}
            onClick={() => handleToggleLogin2FA(!user.two_factor_enabled)}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              user.two_factor_enabled
                ? 'border border-rose-500/40 text-rose-500 hover:bg-rose-500/10'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {user.two_factor_enabled
              ? t('Disable Login 2FA (Requires OTP)', 'تعطيل 2FA للدخول (يتطلب رمز واتساب)')
              : t('Enable Login WhatsApp 2FA', 'تفعيل 2FA عند الدخول')}
          </button>
        </div>

        {/* Sensitive Actions Form: Payout Currency + Password Change */}
        <form onSubmit={handleRequestSensitiveSave} className="space-y-4 pt-2 border-t border-[var(--border-subtle)]">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-semibold flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('Preferred Payout / Escrow Currency', 'عملة التسويات والمدفوعات المفضلة')}</span>
              </label>
              <select
                value={payoutCurrency}
                onChange={(e) => setPayoutCurrency(e.target.value as CurrencyCode)}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code.replace('_', ' ')} — {t(CURRENCY_SPECS[code].nameEn, CURRENCY_SPECS[code].nameAr)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('New Password (Optional)', 'كلمة مرور جديدة (اختياري)')}</span>
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
              <PasswordStrengthMeter password={newPassword} />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold block">
                {t('Confirm New Password', 'تأكيد كلمة المرور الجديدة')}
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="submit"
              disabled={savingSecurity}
              className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {savingSecurity
                  ? t('Updating...', 'جاري التحديث...')
                  : t('Verify via WhatsApp OTP & Save', 'تحقق عبر واتساب واحفظ التغييرات')}
              </span>
            </button>

            <Link
              href="/forgot-password"
              className="text-xs font-semibold text-amber-500 hover:underline"
            >
              {t('Need a full 3-step password reset?', 'تحتاج لإعادة تعيين كاملة لكلمة المرور؟')}
            </Link>
          </div>
        </form>
      </section>

      <WhatsApp2FAModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setPendingAction(null);
        }}
        purpose={modalPurpose}
        titleEn={modalTitle.en}
        titleAr={modalTitle.ar}
        subtitleEn={modalSubtitle.en}
        subtitleAr={modalSubtitle.ar}
        onVerified={handleModalVerified}
      />
    </div>
  );
}