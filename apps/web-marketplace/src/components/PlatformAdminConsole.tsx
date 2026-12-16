'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Flag,
  LayoutTemplate,
  Lock,
  Mail,
  Package,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  AdminAuditLogEntry,
  DisputeModerationRecord,
  KybVerificationItem,
  ShipmentSummary,
  TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { PortalSidebarShell } from './PortalSidebarShell';
import { UsersAndItemsGovernancePanel } from './UsersAndItemsGovernancePanel';
import { EmailTemplatesConfigPanel } from './EmailTemplatesConfigPanel';
import { HomeMediaCmsPanel } from './HomeMediaCmsPanel';
import { AdminTenantKybQueuePanel } from './AdminTenantKybQueuePanel';

interface PlatformOverviewPayload {
  actor: {
    id: string;
    name: string;
    role: string;
  };
  kybQueue: KybVerificationItem[];
  disputes: DisputeModerationRecord[];
  slaHealth: {
    activeCorridorsCount: number;
    delayedOrRiskCount: number;
    stalledGpsCount: number;
    pendingKybCount: number;
    openDisputesCount: number;
    activeTrucksCount: number;
  };
  liveShipments: ShipmentSummary[];
  liveTrucks: TruckUnitSummary[];
  auditLogs: AdminAuditLogEntry[];
}

type PlatformTab = 'kyb' | 'moderation' | 'sla' | 'payments' | 'users' | 'items' | 'cms' | 'email';

export function PlatformAdminConsole() {
  const { t, locale, isAr, formatMoney, authFetch, user } = useTrucker();
  const [tab, setTab] = useState<PlatformTab>('kyb');
  const [data, setData] = useState<PlatformOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [kybNotes, setKybNotes] = useState<Record<string, string>>({});
  const [disputeNotes, setDisputeNotes] = useState<Record<string, string>>({});

  // Flag listing form
  const [flagTargetType, setFlagTargetType] = useState<'SHIPMENT' | 'TRUCK'>('SHIPMENT');
  const [flagTargetId, setFlagTargetId] = useState('');
  const [flagKind, setFlagKind] = useState('SUSPICIOUS_LISTING');
  const [flagSummary, setFlagSummary] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorCode(null);
    setErrorMessage('');
    try {
      const res = await authFetch('/v2/admin/platform/overview');
      const json = await res.json();
      if (!res.ok) {
        setErrorCode(res.status);
        setErrorMessage('');
        setData(null);
        // Fire immutable audit event for unauthorized direct access attempt
        void authFetch('/v2/platform/security/audit-access', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: '/platform-admin', statusCode: res.status }),
        }).catch(() => undefined);
        return;
      }
      setData(json as PlatformOverviewPayload);
    } catch {
      setErrorCode(404);
      setErrorMessage('');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, user?.id]);

  const handleKybDecision = async (itemId: string, decision: 'APPROVED' | 'INFO_REQUESTED' | 'SUSPENDED') => {
    setBusyKey(`kyb-${itemId}`);
    setStatusBanner(null);
    try {
      const res = await authFetch(`/v2/admin/platform/kyb/${encodeURIComponent(itemId)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          reviewer_notes: kybNotes[itemId] || '',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Decision failed.', 'تعذر حفظ القرار.') });
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: t(`KYB status updated to ${decision}.`, `تم تحديث حالة التوثيق إلى ${decision}.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleResolveDispute = async (
    disputeId: string,
    status: 'QUARANTINED' | 'RESOLVED' | 'DISMISSED'
  ) => {
    setBusyKey(`dsp-${disputeId}`);
    setStatusBanner(null);
    try {
      const res = await authFetch(`/v2/admin/platform/disputes/${encodeURIComponent(disputeId)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          resolution_notes: disputeNotes[disputeId] || '',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Action failed.', 'فشل الإجراء.') });
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: t(`Moderation case updated to ${status}.`, `تم تحديث البلاغ إلى ${status}.`),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleFlagListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flagTargetId) return;
    setBusyKey('flag-listing');
    setStatusBanner(null);
    try {
      const label =
        flagTargetType === 'SHIPMENT'
          ? data?.liveShipments.find((s) => s.id === flagTargetId)?.ref || flagTargetId
          : data?.liveTrucks.find((tr) => tr.id === flagTargetId)?.plate || flagTargetId;
      const res = await authFetch('/v2/admin/platform/moderation/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_type: flagTargetType,
          target_id: flagTargetId,
          target_label: label,
          kind: flagKind,
          summary: flagSummary || 'Quarantined for trust & safety inspection.',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ tone: 'err', text: json?.detail || t('Could not flag listing.', 'تعذر حجز الإعلان.') });
        return;
      }
      setFlagTargetId('');
      setFlagSummary('');
      setStatusBanner({
        tone: 'ok',
        text: t(
          `Listing ${label} quarantined (${json.dispute?.referenceCode}).`,
          `تم حجز الإعلان ${label} للمراجعة (${json.dispute?.referenceCode}).`
        ),
      });
      await loadOverview();
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <div className="theme-card rounded-2xl p-8 flex items-center gap-3 text-sm theme-muted">
          <RefreshCw className="w-4 h-4 animate-spin text-amber-500" />
          <span>{t('Loading Platform Operations & Trust Desk...', 'جاري تحميل مكتب عمليات المنصة والثقة...')}</span>
        </div>
      </div>
    );
  }

  if (errorCode || !data) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-20 text-center">
        <div className="theme-card rounded-3xl p-10 space-y-5">
          <p className="text-5xl font-extrabold font-mono text-amber-500">404</p>
          <h1 className="text-2xl font-extrabold">
            {t('Page Not Found', 'الصفحة غير موجودة')}
          </h1>
          <p className="text-sm theme-muted leading-relaxed">
            {t(
              'The page you requested could not be found or is no longer available.',
              'الصفحة التي طلبتها غير متاحة أو غير موجودة.'
            )}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
            >
              {t('Back to Home', 'العودة للرئيسية')}
            </Link>
            <Link
              href="/market"
              className="px-5 py-2.5 rounded-xl border border-[var(--border-subtle)] hover:border-amber-500/40 font-bold text-xs"
            >
              {t('Open Marketplace', 'تصفح السوق')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <PortalSidebarShell
      portalId="platform-admin"
      portalTitle={t('Platform Operations', 'عمليات المنصة')}
      portalSubtitle={data.actor.role}
      portalIcon={<ShieldCheck className="w-4 h-4" />}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as PlatformTab)}
      navItems={[
        {
          id: 'kyb',
          label: t('KYB / KYC Queue', 'طابور التوثيق'),
          icon: <UserCheck className="w-4 h-4" />,
          badge: data.slaHealth.pendingKybCount,
        },
        {
          id: 'moderation',
          label: t('Disputes & Moderation', 'النزاعات والرقابة'),
          icon: <ShieldAlert className="w-4 h-4" />,
          badge: data.slaHealth.openDisputesCount,
        },
        {
          id: 'sla',
          label: t('Live SLA & GPS Health', 'صحة التتبع والمسارات'),
          icon: <Activity className="w-4 h-4" />,
          badge: data.slaHealth.activeCorridorsCount,
        },
        {
          id: 'payments',
          label: t('Payments, Holds & Refunds', 'المدفوعات والتجميد والاسترداد'),
          icon: <Wallet className="w-4 h-4" />,
        },
        {
          id: 'users',
          label: t('Users Control Panel', 'لوحة إدارة المستخدمين'),
          icon: <Users className="w-4 h-4" />,
        },
        {
          id: 'items',
          label: t('Items, Fleet & SKUs', 'إدارة الشحنات والأصناف'),
          icon: <Package className="w-4 h-4" />,
        },
        {
          id: 'cms',
          label: t('Home Media CMS', 'وسائط الصفحة الرئيسية'),
          icon: <LayoutTemplate className="w-4 h-4" />,
        },
        {
          id: 'email',
          label: t('Email & Auto-Replies', 'البريد والردود التلقائية'),
          icon: <Mail className="w-4 h-4" />,
        },
      ]}
    >
      <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="space-y-1.5">
          <div className="text-xs font-mono font-bold text-amber-500 uppercase tracking-wider">
            {t('PLATFORM OPERATIONS & TRUST ADMIN', 'لوحة عمليات المنصة والثقة والامتثال')} · {data.actor.role}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            {t('Marketplace Verification, Moderation & Corridor SLA', 'التوثيق والرقابة ومراقبة جودة المسارات')}
          </h1>
          <p className="text-sm theme-muted">
            {t(
              'Review KYB/KYC dossiers, quarantine double-broker or ePOD disputes, and monitor stalled GPS pings across Yemen & GCC corridors.',
              'مراجعة ملفات التوثيق، حجز الإعلانات المشبوهة ومعالجة النزاعات، ومراقبة انقطاع إشارات GPS عبر ممرات اليمن والخليج.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data.actor.role === 'SUPER_ADMIN' && (
            <Link
              href="/super-admin"
              className="px-3.5 py-2 rounded-xl border border-amber-500/40 text-amber-500 text-xs font-bold whitespace-nowrap shrink-0"
            >
              {t('Open Super Admin Tower', 'برج الإدارة العليا')}
            </Link>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('Refresh Desk', 'تحديث')}</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Pending KYB / KYC', 'طلبات توثيق معلقة')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-amber-500">
            {data.slaHealth.pendingKybCount}
          </p>
          <p className="text-xs theme-muted">{data.kybQueue.length} {t('total dossiers', 'إجمالي الملفات')}</p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Open Disputes / Quarantined', 'نزاعات مفتوحة أو محجوزة')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-rose-500">
            {data.slaHealth.openDisputesCount}
          </p>
          <p className="text-xs theme-muted">{data.disputes.length} {t('cases tracked', 'إجمالي الحالات')}</p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Delayed / Exception Loads', 'شحنات متأخرة أو استثنائية')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums">
            {data.slaHealth.delayedOrRiskCount}
          </p>
          <p className="text-xs theme-muted">
            {data.slaHealth.activeCorridorsCount} {t('active corridor trips', 'رحلة نشطة')}
          </p>
        </div>
        <div className="theme-card rounded-2xl p-4 space-y-1">
          <p className="text-xs theme-muted">{t('Stalled GPS Alerts (>2h)', 'تنبيهات توقف GPS')}</p>
          <p className="text-2xl font-extrabold font-mono tabular-nums text-emerald-500">
            {data.slaHealth.stalledGpsCount}
          </p>
          <p className="text-xs theme-muted">
            {data.slaHealth.activeTrucksCount} {t('monitored units', 'شاحنة قيد المراقبة')}
          </p>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`p-3.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            statusBanner.tone === 'ok'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
          }`}
        >
          {statusBanner.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Navigation moved to PortalSidebarShell */}

      {/* TAB 1: KYB / KYC VERIFICATION QUEUE */}
      {tab === 'kyb' && (
        <div className="space-y-6">
          <AdminTenantKybQueuePanel />
          <div className="space-y-4">
          {data.kybQueue.map((item) => (
            <div key={item.id} className="theme-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-mono font-bold text-amber-500">
                    {item.entityType} · {item.status} · {item.cityEn}
                    {item.tenantSlug ? ` · /${item.tenantSlug}` : ''}
                  </div>
                  <h2 className="text-base font-extrabold">
                    {isAr ? item.entityNameAr : item.entityNameEn}
                  </h2>
                  <p className="text-xs theme-muted font-mono">
                    {t('Dossier ID:', 'رقم الملف:')} {item.id} ·{' '}
                    {t('Submitted:', 'تاريخ التقديم:')} {new Date(item.submittedAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="text-xs font-mono theme-muted">
                  {item.reviewedBy
                    ? `${t('Reviewed by:', 'راجعه:')} ${item.reviewedBy}`
                    : t('Awaiting Trust Officer', 'بانتظار مراجع الامتثال')}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs pt-2 border-t border-[var(--border-subtle)]">
                {item.checklist.map((chk) => (
                  <div key={chk.labelEn} className="flex items-center gap-2">
                    <ShieldCheck
                      className={`w-4 h-4 shrink-0 ${chk.verified ? 'text-emerald-500' : 'text-amber-500'}`}
                    />
                    <span>{isAr ? chk.labelAr : chk.labelEn}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2">
                <input
                  value={kybNotes[item.id] ?? item.reviewerNotes ?? ''}
                  onChange={(e) => setKybNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder={t('Reviewer compliance notes...', 'ملاحظات مراجع التوثيق...')}
                  className="theme-input flex-1 rounded-xl px-3.5 py-2 text-xs"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyKey === `kyb-${item.id}`}
                    onClick={() => void handleKybDecision(item.id, 'APPROVED')}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer whitespace-nowrap"
                  >
                    {t('Approve KYB', 'اعتماد التوثيق')}
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `kyb-${item.id}`}
                    onClick={() => void handleKybDecision(item.id, 'INFO_REQUESTED')}
                    className="px-3.5 py-2 rounded-xl border border-amber-500/40 text-amber-500 font-bold text-xs cursor-pointer whitespace-nowrap"
                  >
                    {t('Request Info', 'طلب مستندات')}
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `kyb-${item.id}`}
                    onClick={() => void handleKybDecision(item.id, 'SUSPENDED')}
                    className="px-3.5 py-2 rounded-xl border border-rose-500/40 text-rose-500 font-bold text-xs cursor-pointer whitespace-nowrap"
                  >
                    {t('Suspend', 'تعليق')}
                  </button>
                </div>
              </div>
            </div>
          ))}
          </div>
        </div>
      )}

      {/* TAB 2: MARKETPLACE & DISPUTE MODERATION */}
      {tab === 'moderation' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            {data.disputes.map((dsp) => (
              <div key={dsp.id} className="theme-card rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-mono font-bold">
                    <span className="text-amber-500">{dsp.referenceCode}</span> · {dsp.kind} ·{' '}
                    <span className={dsp.severity === 'HIGH' ? 'text-rose-500' : 'text-amber-400'}>
                      {dsp.severity}
                    </span>{' '}
                    · {dsp.status}
                  </div>
                  <span className="text-[11px] font-mono theme-muted" dir="ltr">
                    {new Date(dsp.updatedAt).toLocaleString()}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-extrabold">
                    {isAr ? dsp.targetLabelAr : dsp.targetLabelEn}
                  </h3>
                  <p className="text-xs theme-muted mt-1">{isAr ? dsp.summaryAr : dsp.summaryEn}</p>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <input
                    value={disputeNotes[dsp.id] ?? dsp.resolutionNotes ?? ''}
                    onChange={(e) => setDisputeNotes((prev) => ({ ...prev, [dsp.id]: e.target.value }))}
                    placeholder={t('Resolution / escalation note...', 'ملاحظة المعالجة أو الإغلاق...')}
                    className="theme-input flex-1 rounded-xl px-3 py-2 text-xs"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey === `dsp-${dsp.id}`}
                      onClick={() => void handleResolveDispute(dsp.id, 'QUARANTINED')}
                      className="px-3 py-2 rounded-xl border border-rose-500/40 text-rose-500 font-bold text-xs cursor-pointer whitespace-nowrap"
                    >
                      {t('Quarantine', 'حجز وقائي')}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `dsp-${dsp.id}`}
                      onClick={() => void handleResolveDispute(dsp.id, 'RESOLVED')}
                      className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer whitespace-nowrap"
                    >
                      {t('Resolve', 'حل النزاع')}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `dsp-${dsp.id}`}
                      onClick={() => void handleResolveDispute(dsp.id, 'DISMISSED')}
                      className="px-3 py-2 rounded-xl border theme-surface theme-muted font-bold text-xs cursor-pointer whitespace-nowrap"
                    >
                      {t('Dismiss', 'إغلاق')}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Quarantine Active Public Listing */}
          <form onSubmit={handleFlagListing} className="theme-card rounded-2xl p-5 space-y-4 h-fit">
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <Flag className="w-4 h-4 text-rose-500" />
              <span>{t('Flag / Quarantine Live Listing', 'حجز إعلان حي للمراجعة')}</span>
            </h3>
            <p className="text-xs theme-muted">
              {t(
                'Immediately remove a suspicious truck or shipment from public marketplace visibility and open a moderation ticket.',
                'إخفاء فوري لأي شاحنة أو شحنة مشبوهة من السوق العام وفتح تذكرة رقابة.'
              )}
            </p>
            <select
              value={flagTargetType}
              onChange={(e) => {
                setFlagTargetType(e.target.value as 'SHIPMENT' | 'TRUCK');
                setFlagTargetId('');
              }}
              className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
            >
              <option value="SHIPMENT">SHIPMENT</option>
              <option value="TRUCK">TRUCK</option>
            </select>
            <select
              required
              value={flagTargetId}
              onChange={(e) => setFlagTargetId(e.target.value)}
              className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
            >
              <option value="">{t('Select target listing...', 'اختر الإعلان المستهدف...')}</option>
              {flagTargetType === 'SHIPMENT'
                ? data.liveShipments.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.ref} · {s.route}
                    </option>
                  ))
                : data.liveTrucks.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.plate} · {tr.carrier_name_en}
                    </option>
                  ))}
            </select>
            <select
              value={flagKind}
              onChange={(e) => setFlagKind(e.target.value)}
              className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
            >
              <option value="SUSPICIOUS_LISTING">SUSPICIOUS_LISTING</option>
              <option value="DOUBLE_BROKER_FLAG">DOUBLE_BROKER_FLAG</option>
              <option value="DISPUTE_EPOD">DISPUTE_EPOD</option>
              <option value="DISPUTE_DETENTION">DISPUTE_DETENTION</option>
            </select>
            <textarea
              rows={3}
              value={flagSummary}
              onChange={(e) => setFlagSummary(e.target.value)}
              placeholder={t('Reason for quarantine...', 'سبب الحجز الوقائي...')}
              className="theme-input w-full rounded-xl px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busyKey === 'flag-listing'}
              className="w-full py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-xs cursor-pointer"
            >
              {t('Quarantine Listing', 'حجز الإعلان فوراً')}
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: LIVE NETWORK SLA & GPS HEALTH MONITOR */}
      {tab === 'sla' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 theme-card rounded-2xl overflow-x-auto">
            <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-500" />
                <span>{t('Active Yemen & GCC Corridor Shipments', 'مراقبة شحنات ممرات اليمن والخليج')}</span>
              </h2>
              <span className="text-xs font-mono theme-muted">
                {data.liveShipments.length} {t('tracked loads', 'شحنة مراقبة')}
              </span>
            </div>
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted text-[11px] uppercase">
                  <th className="py-3 px-4 text-start">{t('Load & Corridor', 'الشحنة والمسار')}</th>
                  <th className="py-3 px-4 text-start">{t('Status & Telemetry', 'الحالة والإشارة')}</th>
                  <th className="py-3 px-4 text-end">{t('Rate', 'القيمة')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.liveShipments.map((sh) => (
                  <tr key={sh.id}>
                    <td className="py-3 px-4">
                      <Link href={`/shipments/${sh.id}`} className="font-mono font-bold text-amber-500 hover:underline">
                        {sh.ref}
                      </Link>
                      <div className="theme-muted">{sh.route}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      <div>{sh.status}</div>
                      <div
                        className={
                          sh.telemetryHealth === 'DELAYED_EXCEPTION'
                            ? 'text-rose-500 font-bold'
                            : sh.telemetryHealth === 'WEATHER_TRAFFIC_RISK'
                              ? 'text-amber-500 font-bold'
                              : 'text-emerald-500'
                        }
                      >
                        {sh.telemetryHealth || 'ON_TIME_GREEN'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-end font-mono font-bold tabular-nums" dir="ltr">
                      {formatMoney(sh.rate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="theme-card rounded-2xl p-5 space-y-3 h-fit">
            <h3 className="text-sm font-extrabold">
              {t('Platform Ops & Security Escalation Log', 'سجل عمليات المنصة والتصعيد الأمني')}
            </h3>
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {data.auditLogs.slice(0, 10).map((log) => (
                <div key={log.id} className="py-2.5 space-y-0.5">
                  <div className="font-mono text-[11px] font-bold">
                    <span className={log.scope === 'SECURITY_DENY' ? 'text-rose-500' : 'text-amber-500'}>
                      {log.action}
                    </span>{' '}
                    · {log.actorName}
                  </div>
                  <div>{locale === 'ar' ? log.summaryAr : log.summaryEn}</div>
                  <div className="font-mono text-[10px] theme-muted tabular-nums" dir="ltr">
                    {log.clientIp} · {new Date(log.timestamp).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* TAB 4: PAYMENTS, HOLDS & REFUNDS */}
      {tab === 'payments' && (
        <UsersAndItemsGovernancePanel
          key="platform-payments"
          mode="PLATFORM"
          initialTab="PAYMENTS"
          onRefreshParent={() => void loadOverview()}
        />
      )}

      {/* TAB 5: USERS CONTROL PANEL */}
      {tab === 'users' && (
        <UsersAndItemsGovernancePanel
          key="platform-users"
          mode="PLATFORM"
          initialTab="USERS"
          onRefreshParent={() => void loadOverview()}
        />
      )}

      {/* TAB 6: ITEMS, FLEET & WAREHOUSE SKUS */}
      {tab === 'items' && (
        <UsersAndItemsGovernancePanel
          key="platform-items"
          mode="PLATFORM"
          initialTab="ITEMS"
          onRefreshParent={() => void loadOverview()}
        />
      )}

      {/* TAB 7: HOME MEDIA & CONTENT CONTROL CENTER */}
      {tab === 'cms' && <HomeMediaCmsPanel />}

      {/* TAB 8: BRANDED EMAIL CONFIG, TEMPLATES & AUTO-REPLIES */}
      {tab === 'email' && (
        <EmailTemplatesConfigPanel defaultTenantSlug="platform" allowTenantSelector={true} />
      )}
      </div>
    </PortalSidebarShell>
  );
}
