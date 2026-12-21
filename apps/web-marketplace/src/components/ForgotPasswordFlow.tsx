'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, KeyRound, MessageSquare } from 'lucide-react';
import { resolveFieldPlaceholders } from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { BrandLogo } from './BrandLogo';

export function ForgotPasswordFlow({ tenantType, tenantSlug }: { tenantType?: string; tenantSlug?: string } = {}) {
  const { t, locale, authFetch, user } = useTrucker();
  const fieldPlaceholders = resolveFieldPlaceholders(
    tenantType || user?.tenant_type || 'SHIPPER_COMMERCIAL',
    undefined,
    locale === 'ar',
    tenantSlug || user?.tenant_slug
  );
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      const res = await authFetch('/v2/auth/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          locale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          data?.detail ||
            t('No account found with that WhatsApp number or email.', 'لم يتم العثور على حساب بهذا الرقم أو البريد.')
        );
        return;
      }

      // Pass challenge metadata cleanly via URL query into Step 2 (/reset-password)
      const params = new URLSearchParams({
        challenge: data.challenge_id,
        dest: data.masked_destination || '',
        identifier: identifier.trim(),
        provider: data.delivery_provider || 'SANDBOX_PREVIEW',
      });
      if (data.sandbox_otp) {
        params.set('preview', data.sandbox_otp);
      }
      router.push(`/reset-password?${params.toString()}`);
    } catch {
      setErrorMsg(t('Network error requesting password reset.', 'خطأ في الاتصال أثناء طلب استعادة كلمة المرور.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="lightable-card rounded-3xl p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="flex justify-center">
            <BrandLogo size={46} />
          </div>
          <div className="text-xs font-mono font-bold text-amber-500">
            {t('STEP 1 OF 3 · PASSWORD RECOVERY', 'الخطوة 1 من 3 · استعادة كلمة المرور')}
          </div>
          <h1 className="text-2xl font-extrabold">
            {t('Reset Your Password', 'استعادة كلمة المرور الذاتية')}
          </h1>
          <p className="text-xs theme-muted leading-relaxed">
            {t(
              'Enter your registered WhatsApp phone number or email. We will send a 6-digit verification code to your WhatsApp.',
              'أدخل رقم واتساب أو البريد الإلكتروني المسجل في حسابك وسنرسل لك رمز تحقق من 6 أرقام عبر واتساب.'
            )}
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold block">
              {t('WhatsApp Phone or Email Address', 'رقم واتساب أو البريد الإلكتروني')}
            </label>
            <input
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={`${fieldPlaceholders.phone} / ${fieldPlaceholders.email}`}
              dir="ltr"
              className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>
              {loading
                ? t('Dispatching WhatsApp OTP...', 'جاري إرسال رمز التحقق...')
                : t('Send 6-Digit Reset Code', 'إرسال رمز الاستعادة (6 أرقام)')}
            </span>
            <ArrowRight className="w-4 h-4 rtl:rotate-180" />
          </button>
        </form>

        <div className="pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs theme-muted">
          <Link href="/login" className="font-semibold hover:text-amber-500">
            {t('← Back to Sign In', 'العودة لتسجيل الدخول →')}
          </Link>
          <span className="inline-flex items-center gap-1">
            <KeyRound className="w-3.5 h-3.5 text-amber-500" />
            {t('5-min OTP Expiry', 'صلاحية 5 دقائق')}
          </span>
        </div>
      </div>
    </div>
  );
}
