'use client';

import React from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Crown,
  Lock,
  MessageCircle,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { resolveWorkspaceActionCapabilities } from '@trucker-os/shared-contracts';

interface FleetUpgradeGateModalProps {
  open: boolean;
  onClose: () => void;
  activeTrucksCount: number;
  maxActiveTrucks: number;
  tierNameEn?: string;
  tierNameAr?: string;
  upgradeUrl?: string;
  tenantType?: string | null;
  userRole?: string | null;
}

export function FleetUpgradeGateModal({
  open,
  onClose,
  activeTrucksCount,
  maxActiveTrucks,
  tierNameEn = 'Starter / Free Marketplace',
  tierNameAr = 'الباقة الأساسية المجانية',
  upgradeUrl = 'https://trucker-ye.online/account?tab=billing&upgrade=fleet',
  tenantType,
  userRole,
}: FleetUpgradeGateModalProps) {
  const { t, user } = useTrucker();

  // Hard capability & role guard: NEVER render Fleet Pro / truck #2 upgrade modal
  // for UN_NGO_HUMANITARIAN, non-fleet/non-bidder tenants, or read-only/non-admin users.
  const actionAccess = resolveWorkspaceActionCapabilities(
    tenantType ?? user?.tenant_type,
    userRole ?? user?.role,
    user?.active_role
  );

  if (!open || !actionAccess.canSeeFleetUpgradeModal) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Upgrade Fleet Plan Required', 'الترقية لباقة الأساطيل مطلوبة')}
      className="fixed inset-0 z-[95] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl lightable-card rounded-3xl p-6 sm:p-7 space-y-6 border border-amber-500/45 max-h-[92vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/35">
              <Lock className="w-3.5 h-3.5" />
              <span>
                {t(
                  `Free Plan Limit Reached (${activeTrucksCount} / ${maxActiveTrucks} Truck Used)`,
                  `تم بلوغ حد الباقة المجانية (${activeTrucksCount} / ${maxActiveTrucks} شاحنة مستخدمة)`
                )}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold flex items-center gap-2">
              <Crown className="w-5 h-5 text-amber-500 shrink-0" />
              <span>
                {t(
                  'Upgrade Required to Add Truck #2+',
                  'الترقية مطلوبة لإضافة الشاحنة رقم 2 فأكثر'
                )}
              </span>
            </h2>
            <p className="text-xs sm:text-sm theme-muted leading-relaxed">
              {t(
                'Free tier includes 1 active truck; upgrade to add truck #2 and scale toward 5+ certified trucks for UN/NGO tenders.',
                'الباقة المجانية تشمل شاحنة نشطة واحدة فقط؛ قم بالترقية لإضافة الشاحنة 2 والتوسع نحو 5+ شاحنات معتمدة للمشاركة في مناقصات المنظمات والأمم المتحدة.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close', 'إغلاق')}
            className="p-1.5 rounded-xl hover:bg-amber-500/15 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Plan Comparison Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          {/* Current Free Plan */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-sm">{t(tierNameEn, tierNameAr)}</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400">
                {t('Current Plan', 'الباقة الحالية')}
              </span>
            </div>
            <div className="font-mono text-2xl font-extrabold" dir="ltr">
              $0 <span className="text-xs font-normal theme-muted">/ {t('mo', 'شهرياً')}</span>
            </div>
            <ul className="space-y-1.5 theme-muted">
              <li className="flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>{t('1 active commercial truck max', 'بحد أقصى شاحنة نشطة واحدة فقط')}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{t('Standard 3.50% marketplace take-rate', 'عمولة السوق القياسية 3.50%')}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{t('Standalone tenant subdomain & isolated DB', 'نطاق فرعي مستقل وقاعدة بيانات معزولة')}</span>
              </li>
            </ul>
          </div>

          {/* Recommended Paid Fleet Pro Plan */}
          <div className="rounded-2xl border-2 border-amber-500/60 bg-amber-500/8 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-sm text-amber-700 dark:text-amber-400">
                {t('Fleet Pro / 3PL Hybrid', 'باقة الأساطيل المتقدمة Fleet Pro')}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500 text-slate-950">
                {t('Recommended', 'موصى بها')}
              </span>
            </div>
            <div className="font-mono text-2xl font-extrabold text-amber-600 dark:text-amber-400" dir="ltr">
              $149 <span className="text-xs font-normal theme-muted">/ {t('mo', 'شهرياً')}</span>
            </div>
            <ul className="space-y-1.5">
              <li className="flex items-center gap-1.5 font-semibold">
                <Truck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{t('Up to 60 active commercial trucks', 'حتى 60 شاحنة تجارية نشطة')}</span>
              </li>
              <li className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{t('Unlock 5+ certified trucks UN/NGO tenders', 'تفعيل أهلية مناقصات المنظمات (5+ شاحنات)')}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{t('Lower 2.50% take-rate (-1.00%) & 1.75% QuickPay', 'عمولة مخفضة 2.50% وسداد سريع 1.75%')}</span>
              </li>
            </ul>
          </div>
        </div>

        {/* Upgrade & Support CTAs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
          <a
            href="https://wa.me/967736735733"
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-bold text-xs inline-flex items-center gap-1.5 hover:bg-emerald-500/20 transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{t('Contact Support (WhatsApp)', 'تواصل مع الدعم (واتساب)')}</span>
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[var(--border-subtle)] text-xs font-bold cursor-pointer"
            >
              {t('Not Now', 'لاحقاً')}
            </button>
            <a
              href={upgradeUrl}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 transition-colors"
            >
              <Crown className="w-4 h-4" />
              <span>{t('Upgrade to Fleet Pro', 'الترقية لباقة الأساطيل')}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
