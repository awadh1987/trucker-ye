'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  ExternalLink,
  Home,
  Lock,
  LogIn,
  ShieldAlert,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

export type PortalAccessDenialReason = 'role_mismatch' | 'cross_tenant';

export interface PortalRoleGuidanceViewProps {
  section: string;
  reason?: PortalAccessDenialReason;
  activeRole?: string | null;
  tenantSlug?: string | null;
  targetTenantSlug?: string | null;
  requestedPath?: string | null;
  detailMessage?: string | null;
}

interface PortalSectionMeta {
  titleEn: string;
  titleAr: string;
  requiredCode: string;
  requiredLabelEn: string;
  requiredLabelAr: string;
}

const PORTAL_SECTION_META: Record<string, PortalSectionMeta> = {
  'shipper-admin': {
    titleEn: 'Shipper / Enterprise Admin Portal',
    titleAr: 'بوابة إدارة الشاحنين والمؤسسات',
    requiredCode: 'SHIPPER / SHIPPER_ADMIN',
    requiredLabelEn: 'Shipper / Shipper Admin (or Hybrid Tenant Admin)',
    requiredLabelAr: 'مسؤول شاحن أو مؤسسة (SHIPPER / SHIPPER_ADMIN)',
  },
  'truck-admin': {
    titleEn: 'Fleet / Carrier Admin Portal',
    titleAr: 'بوابة إدارة الأساطيل والناقلين',
    requiredCode: 'CARRIER_ADMIN / TENANT_ADMIN',
    requiredLabelEn: 'Carrier / Fleet Admin (or Hybrid Tenant Admin)',
    requiredLabelAr: 'مسؤول أسطول / ناقل (CARRIER_ADMIN)',
  },
  'platform-admin': {
    titleEn: 'Platform Operations Control Tower',
    titleAr: 'برج مراقبة عمليات المنصة',
    requiredCode: 'PLATFORM_OPS / SUPER_ADMIN',
    requiredLabelEn: 'Platform Operations or Super Admin',
    requiredLabelAr: 'عمليات المنصة أو المسؤول الأعلى',
  },
  'super-admin': {
    titleEn: 'Super Admin Governance Console',
    titleAr: 'لوحة حوكمة المسؤول الأعلى',
    requiredCode: 'SUPER_ADMIN',
    requiredLabelEn: 'Platform Super Administrator',
    requiredLabelAr: 'المسؤول الأعلى للمنصة',
  },
  'ngo-portal': {
    titleEn: 'Humanitarian & NGO Logistics Portal',
    titleAr: 'بوابة لوجستيات المنظمات الإغاثية',
    requiredCode: 'NGO_ADMIN / NGO_LOGISTICS_OFFICER',
    requiredLabelEn: 'NGO Logistics Admin or Officer',
    requiredLabelAr: 'مسؤول أو ضابط لوجستيات المنظمات',
  },
  'shipper-portal': {
    titleEn: 'Shipper Operations Portal',
    titleAr: 'بوابة عمليات الشاحنين',
    requiredCode: 'SHIPPER / SHIPPER_ADMIN',
    requiredLabelEn: 'Shipper, Warehouse, or Enterprise Team',
    requiredLabelAr: 'فريق الشاحنين أو المستودعات أو المؤسسات',
  },
  'truck-portal': {
    titleEn: 'Carrier & Driver Operations Portal',
    titleAr: 'بوابة عمليات الناقلين والسائقين',
    requiredCode: 'CARRIER_ADMIN / DRIVER / DISPATCHER',
    requiredLabelEn: 'Carrier, Dispatcher, or Driver Role',
    requiredLabelAr: 'ناقل أو منسّق حركة أو سائق',
  },
  'customs-portal': {
    titleEn: 'Customs Clearance Portal',
    titleAr: 'بوابة التخليص الجمركي',
    requiredCode: 'CUSTOMS_BROKER / AUTHORIZED_TENANT',
    requiredLabelEn: 'Customs Broker or Authorized Trade Role',
    requiredLabelAr: 'مخلّص جمركي أو جهة تجارية معتمدة',
  },
};

const ROLE_LABELS: Record<string, { en: string; ar: string }> = {
  SUPER_ADMIN: { en: 'Super Admin', ar: 'المسؤول الأعلى' },
  PLATFORM_OPS: { en: 'Platform Operations', ar: 'عمليات المنصة' },
  CARRIER_ADMIN: { en: 'Carrier / Fleet Admin', ar: 'مسؤول أسطول / ناقل' },
  SHIPPER_ADMIN: { en: 'Shipper / Enterprise Admin', ar: 'مسؤول شاحن / مؤسسة' },
  SHIPPER: { en: 'Shipper', ar: 'شاحن' },
  TENANT_ADMIN: { en: 'Organization Admin', ar: 'مسؤول المؤسسة' },
  DRIVER: { en: 'Driver', ar: 'سائق' },
  DISPATCHER: { en: 'Dispatcher', ar: 'منسّق حركة' },
  BROKER_AGENT: { en: 'Freight Broker Agent', ar: 'وسيط شحن' },
  WAREHOUSE_MANAGER: { en: 'Warehouse Manager', ar: 'مدير مستودع' },
  ACCOUNTANT: { en: 'Accountant', ar: 'محاسب' },
  NGO_ADMIN: { en: 'NGO Admin', ar: 'مسؤول منظمة إغاثية' },
  NGO_LOGISTICS_OFFICER: { en: 'NGO Logistics Officer', ar: 'ضابط لوجستيات إغاثية' },
  CUSTOMS_BROKER: { en: 'Customs Broker', ar: 'مخلّص جمركي' },
};

function sanitizeSlug(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned === 'platform-root' || !/^[a-z0-9-]+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function formatRoleLabel(roleCode: string, isAr: boolean): string {
  const normalized = roleCode.trim().toUpperCase();
  const entry = ROLE_LABELS[normalized];
  if (entry) {
    return isAr ? `${entry.ar} (${normalized})` : `${entry.en} (${normalized})`;
  }
  return normalized || (isAr ? 'حساب مسجّل' : 'Signed-In Account');
}

export function PortalRoleGuidanceView({
  section,
  reason = 'role_mismatch',
  activeRole,
  tenantSlug,
  targetTenantSlug,
  requestedPath,
  detailMessage,
}: PortalRoleGuidanceViewProps) {
  const { t, isAr, user } = useTrucker();

  const normalizedSection = (section || 'portal').trim().toLowerCase();
  const sectionMeta: PortalSectionMeta = PORTAL_SECTION_META[normalizedSection] || {
    titleEn: `${normalizedSection.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Portal`,
    titleAr: `بوابة ${normalizedSection}`,
    requiredCode: 'AUTHORIZED_PORTAL_ROLE',
    requiredLabelEn: 'Authorized Role for This Portal',
    requiredLabelAr: 'صلاحية معتمدة لهذه البوابة',
  };

  const resolvedRole = (activeRole || user?.role || '').trim().toUpperCase();
  const resolvedTenantSlug = sanitizeSlug(tenantSlug) || sanitizeSlug(user?.tenant_slug);
  const resolvedTargetSlug = sanitizeSlug(targetTenantSlug);
  const isCrossTenant = reason === 'cross_tenant';
  const isPlatformStaff = resolvedRole === 'SUPER_ADMIN' || resolvedRole === 'PLATFORM_OPS';

  const tenantPortalUrl = resolvedTenantSlug
    ? `https://${resolvedTenantSlug}.trucker-ye.online/portal`
    : null;

  const loginHref = requestedPath && requestedPath.startsWith('/')
    ? `/login?next=${encodeURIComponent(requestedPath)}`
    : '/login';

  const ArrowIcon = isAr ? ArrowLeft : ArrowRight;

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
      <div className="theme-card rounded-2xl p-6 sm:p-8 space-y-6 border border-amber-500/30 shadow-xl">
        {/* Header */}
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            {isCrossTenant ? (
              <Lock className="w-6 h-6 text-amber-500" />
            ) : (
              <ShieldAlert className="w-6 h-6 text-amber-500" />
            )}
          </div>
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-mono font-bold uppercase tracking-wide text-amber-500">
              HTTP 403 ·{' '}
              {isCrossTenant
                ? t('TENANT WORKSPACE ISOLATION', 'عزل نطاقات المؤسسات')
                : t('PORTAL ROLE GUIDANCE', 'توجيه صلاحيات البوابة')}
            </p>
            <h1 className="text-xl sm:text-2xl font-extrabold leading-snug">
              {isCrossTenant
                ? t('This Workspace Belongs to Another Organization', 'هذه المساحة تابعة لمؤسسة أخرى')
                : t(
                    `Different Role Required for ${sectionMeta.titleEn}`,
                    `تتطلب ${sectionMeta.titleAr} صلاحية مختلفة`
                  )}
            </h1>
            <p className="text-sm theme-muted leading-relaxed">
              {isCrossTenant
                ? t(
                    'Your active session is isolated to your own organization for security and tenant data separation. Continue to your workspace below or sign in with another account.',
                    'جلستك الحالية معزولة داخل مؤسستك لحماية البيانات وفصل النطاقات. يمكنك الانتقال مباشرة إلى مساحة عملك أدناه أو تسجيل الدخول بحساب آخر.'
                  )
                : t(
                    `You are currently signed in with a role that does not include access to ${sectionMeta.titleEn}. Open your own tenant workspace or switch accounts to continue.`,
                    `أنت مسجّل الدخول حالياً بصلاحية لا تشمل الوصول إلى ${sectionMeta.titleAr}. يمكنك الانتقال إلى مساحة عملك الخاصة أو تبديل الحساب للمتابعة.`
                  )}
            </p>
          </div>
        </div>

        {/* Active Role vs Required Role Comparison */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl p-4 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide theme-muted">
              {t('Your Active Role', 'الدور النشط حالياً')}
            </p>
            <p className="text-sm font-bold break-words">
              {formatRoleLabel(resolvedRole, isAr)}
            </p>
            {resolvedTenantSlug && (
              <p className="text-xs theme-muted font-mono flex items-center gap-1.5 pt-0.5">
                <Building2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">{resolvedTenantSlug}</span>
              </p>
            )}
          </div>

          <div className="rounded-xl p-4 border border-amber-500/25 bg-amber-500/5 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide theme-muted">
              {isCrossTenant
                ? t('Requested Workspace', 'النطاق المطلوب')
                : t('Required Role for This Portal', 'الصلاحية المطلوبة لهذه البوابة')}
            </p>
            {isCrossTenant ? (
              <>
                <p className="text-sm font-bold font-mono break-words">
                  {resolvedTargetSlug || normalizedSection}
                </p>
                <p className="text-xs theme-muted">
                  {t('Authorized members of that tenant only', 'لأعضاء تلك المؤسسة المعتمدين فقط')}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-bold font-mono text-amber-500 break-words">
                  {sectionMeta.requiredCode}
                </p>
                <p className="text-xs theme-muted">
                  {t(sectionMeta.requiredLabelEn, sectionMeta.requiredLabelAr)}
                </p>
              </>
            )}
          </div>
        </div>

        {detailMessage && (
          <div className="rounded-xl px-4 py-3 text-xs theme-muted border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50">
            {detailMessage}
          </div>
        )}

        {/* Guidance Actions */}
        <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
          {tenantPortalUrl ? (
            <a
              href={tenantPortalUrl}
              className="w-full inline-flex items-center justify-between gap-3 px-5 py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {t('Open My Tenant Workspace', 'الانتقال إلى مساحة عملي')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 text-xs font-mono opacity-85 shrink-0">
                <span className="hidden sm:inline">{resolvedTenantSlug}.trucker-ye.online/portal</span>
                <ExternalLink className="w-4 h-4" />
              </span>
            </a>
          ) : isPlatformStaff ? (
            <Link
              href="/platform-admin"
              className="w-full inline-flex items-center justify-between gap-3 px-5 py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm transition-colors"
            >
              <span>{t('Open Platform Operations Console', 'الانتقال إلى برج عمليات المنصة')}</span>
              <ArrowIcon className="w-4 h-4 shrink-0" />
            </Link>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Link
              href={loginHref}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-amber-500/40 font-bold text-sm transition-colors"
            >
              <LogIn className="w-4 h-4 text-amber-500 shrink-0" />
              <span>{t('Sign In with Another Account', 'تسجيل الدخول بحساب آخر')}</span>
            </Link>

            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-amber-500/40 font-bold text-sm transition-colors"
            >
              <Home className="w-4 h-4 text-amber-500 shrink-0" />
              <span>{t('Return to Home', 'العودة إلى الرئيسية')}</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
