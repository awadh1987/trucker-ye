'use client';

/**
 * Trucker OS (trucker-ye.online) — Wave 3 SoD-Compliant Recurring & Auto-Reversing Journal Drawer
 *
 * Strictly enforces Maker-Checker Separation of Duties:
 * - Creating a template enters PENDING_APPROVAL (blocks 1010 Escrow Trust & control accounts 1100/2000/2100)
 * - Activating requires a distinct TREASURY_ADMIN_ROLES approver
 * - Running due batches queues PENDING_APPROVAL entries (never bypasses SoD)
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

interface RecurringLineDraft {
  account_code: string;
  debit_usd: string;
  credit_usd: string;
  memo: string;
  corridor_code: string;
  tender_ref: string;
}

interface RecurringScheduleItem {
  id: string;
  schedule_code: string;
  name_en: string;
  name_ar: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
  start_date: string;
  next_run_date: string;
  end_date: string | null;
  auto_reverse_next_period: boolean;
  total_debit_cents: number;
  status: string;
  created_by_user_id: string | null;
  approved_by_user_id: string | null;
}

interface RecurringJournalDrawerProps {
  open: boolean;
  onClose: () => void;
  onBatchExecuted?: () => void;
}

const RESTRICTED_CODES = new Set(['1010', '1100', '2000', '2100']);

export function RecurringJournalDrawer({
  open,
  onClose,
  onBatchExecuted,
}: RecurringJournalDrawerProps) {
  const { t, isAr, formatMoney, authFetch, user } = useTrucker();
  const isTreasuryAdmin =
    (user?.role || '').toUpperCase() === 'SUPER_ADMIN' ||
    (user?.role || '').toUpperCase() === 'FINANCE_CONTROLLER';

  const [schedules, setSchedules] = useState<RecurringScheduleItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Builder state
  const [nameEn, setNameEn] = useState('Monthly Fleet Insurance Accrual');
  const [nameAr, setNameAr] = useState('استحقاق تأمين الأسطول الشهري');
  const [frequency, setFrequency] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'>('MONTHLY');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [autoReverse, setAutoReverse] = useState(true);
  const [lines, setLines] = useState<RecurringLineDraft[]>([
    { account_code: '6100', debit_usd: '500.00', credit_usd: '0', memo: 'Monthly accrual', corridor_code: 'ADE-RUH', tender_ref: '' },
    { account_code: '1000', debit_usd: '0', credit_usd: '500.00', memo: 'Operating cash offset', corridor_code: 'ADE-RUH', tender_ref: '' },
  ]);

  const loadSchedules = useCallback(async () => {
    setBusy(true);
    try {
      const res = await authFetch('/v2/accounting/recurring-schedules');
      if (res.ok) {
        const d = await res.json();
        setSchedules(Array.isArray(d.items) ? d.items : []);
      }
    } finally {
      setBusy(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (open) {
      void loadSchedules();
    }
  }, [open, loadSchedules]);

  if (!open) return null;

  const totalDebitCents = lines.reduce((sum, l) => sum + Math.round((Number(l.debit_usd) || 0) * 100), 0);
  const totalCreditCents = lines.reduce((sum, l) => sum + Math.round((Number(l.credit_usd) || 0) * 100), 0);
  const hasRestricted = lines.some((l) => RESTRICTED_CODES.has(l.account_code.trim()));
  const isBalanced = totalDebitCents > 0 && totalDebitCents === totalCreditCents && !hasRestricted;

  const handleCreateSchedule = async () => {
    if (!isBalanced) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/accounting/recurring-schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name_en: nameEn.trim(),
          name_ar: nameAr.trim(),
          frequency,
          start_date: startDate,
          end_date: endDate.trim() || null,
          auto_reverse_next_period: autoReverse,
          lines: lines.map((l) => ({
            account_code: l.account_code.trim(),
            debit_cents: Math.round((Number(l.debit_usd) || 0) * 100),
            credit_cents: Math.round((Number(l.credit_usd) || 0) * 100),
            memo: l.memo.trim() || undefined,
            corridor_code: l.corridor_code.trim().toUpperCase() || undefined,
            tender_ref: l.tender_ref.trim() || undefined,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Failed to create recurring schedule.', 'تعذر إنشاء القالب الدوري.') });
      } else {
        setFeedback({
          kind: 'ok',
          text: t(
            `Created ${data.schedule_code} in PENDING_APPROVAL. A distinct Controller/Super Admin must approve to activate.`,
            `تم إنشاء ${data.schedule_code} بحالة بانتظار الاعتماد. يلزم اعتماد مراقب مالي آخر لتفعيله.`
          ),
        });
        await loadSchedules();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (id: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/recurring-schedules/${id}/approve`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('SoD approval rejected.', 'تم رفض الاعتماد (الرقابة الثنائية).') });
      } else {
        setFeedback({ kind: 'ok', text: t(`Activated schedule ${data.schedule_code}.`, `تم تفعيل القالب ${data.schedule_code}.`) });
        await loadSchedules();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async (sched: RecurringScheduleItem) => {
    const nextStatus = sched.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/recurring-schedules/${sched.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'Status update failed.' });
      } else {
        setFeedback({ kind: 'ok', text: `${data.schedule_code} -> ${data.status}` });
        await loadSchedules();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRunDue = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/accounting/recurring-schedules/run-due', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ as_of_date: new Date().toISOString().slice(0, 10) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'Batch run failed.' });
      } else {
        setFeedback({
          kind: 'ok',
          text: t(
            `Queued ${data.generated?.length || 0} recurring & ${data.auto_reversals?.length || 0} auto-reversal entries into PENDING_APPROVAL (${data.skipped?.length || 0} skipped).`,
            `تم إدراج ${data.generated?.length || 0} قيد دوري و ${data.auto_reversals?.length || 0} قيد عكسي تلقائي في قائمة الاعتماد.`
          ),
        });
        await loadSchedules();
        onBatchExecuted?.();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/80 backdrop-blur-sm">
      <div className="theme-card w-full max-w-3xl h-full overflow-y-auto border-s border-amber-500/30 bg-[#0F172A] p-5 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <Repeat className="w-4 h-4 text-amber-400" />
              {t('Recurring & Auto-Reversing Journal Templates (SoD)', 'قوالب القيود الدورية والعكسية التلقائية (رقابة ثنائية)')}
            </h3>
            <p className="text-xs theme-muted mt-0.5">
              {t(
                'Zero approval bypass: templates require distinct Controller activation, and generated runs enter PENDING_APPROVAL. GL 1010/1100/2000/2100 blocked.',
                'بدون أي تجاوز للاعتماد: يتطلب تفعيل القالب مراقباً مالياً آخر، وتدخل القيود المولدة قائمة الاعتماد.'
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isTreasuryAdmin && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunDue()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                {t('Run Due Batch', 'تشغيل المستحق')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 p-1.5 theme-muted hover:text-amber-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              feedback.kind === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Active & Pending Schedules Table */}
        <div className="space-y-2">
          <div className="text-xs font-extrabold text-amber-400">
            {t(`Registered Templates (${schedules.length})`, `القوالب المسجلة (${schedules.length})`)}
          </div>
          <div className="space-y-2">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-extrabold text-amber-300">{s.schedule_code}</span>
                    <span className="font-bold text-[var(--text-primary)] truncate">
                      {isAr ? s.name_ar : s.name_en}
                    </span>
                    <span className="rounded-full px-2 py-0.5 text-[10px] font-extrabold border border-amber-500/35 bg-amber-500/15 text-amber-300">
                      {s.status}
                    </span>
                    {s.auto_reverse_next_period && (
                      <span className="rounded-full px-2 py-0.5 text-[10px] font-bold border border-emerald-500/35 bg-emerald-500/15 text-emerald-300">
                        AUTO-REV
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] theme-muted">
                    {s.frequency} · {t('Next Run', 'التشغيل القادم')}: <strong className="font-mono">{s.next_run_date}</strong> ·{' '}
                    <strong className="font-mono text-emerald-400">{formatMoney(s.total_debit_cents)}</strong>
                  </div>
                </div>
                {isTreasuryAdmin && (
                  <div className="flex items-center gap-1.5">
                    {s.status === 'PENDING_APPROVAL' && (
                      <button
                        type="button"
                        onClick={() => void handleApprove(s.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" /> {t('Approve & Activate', 'اعتماد وتفعيل')}
                      </button>
                    )}
                    {(s.status === 'ACTIVE' || s.status === 'PAUSED') && (
                      <button
                        type="button"
                        onClick={() => void handleTogglePause(s)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-950/70 px-2.5 py-1 text-[11px] font-bold theme-muted hover:text-amber-300 cursor-pointer"
                      >
                        {s.status === 'ACTIVE' ? <PauseCircle className="w-3 h-3" /> : <PlayCircle className="w-3 h-3" />}
                        {s.status === 'ACTIVE' ? t('Pause', 'إيقاف مؤقت') : t('Resume', 'استئناف')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {schedules.length === 0 && (
              <div className="rounded-xl border border-dashed border-white/15 p-4 text-center text-xs theme-muted">
                {t('No recurring schedules registered yet.', 'لا توجد قوالب قيود دورية مسجلة بعد.')}
              </div>
            )}
          </div>
        </div>

        {/* New Template Builder */}
        <div className="rounded-xl border border-amber-500/25 bg-slate-950/60 p-4 space-y-3">
          <div className="text-xs font-extrabold text-amber-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            {t('New Recurring Template (Submits to PENDING_APPROVAL)', 'إنشاء قالب قيد دوري جديد (يُرفع للاعتماد)')}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              placeholder="Schedule Name (EN)"
              className="theme-input rounded-xl px-3 py-2 text-xs"
            />
            <input
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              placeholder="اسم القالب (AR)"
              className="theme-input rounded-xl px-3 py-2 text-xs"
            />
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as RecurringScheduleItem['frequency'])}
              className="theme-input rounded-xl px-3 py-2 text-xs"
            >
              <option value="DAILY">DAILY</option>
              <option value="WEEKLY">WEEKLY</option>
              <option value="MONTHLY">MONTHLY</option>
              <option value="QUARTERLY">QUARTERLY</option>
              <option value="ANNUAL">ANNUAL</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="theme-input rounded-xl px-2.5 py-2 text-xs"
              />
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                placeholder="End Date"
                className="theme-input rounded-xl px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={autoReverse}
              onChange={(e) => setAutoReverse(e.target.checked)}
              className="accent-amber-500"
            />
            {t('Auto-reverse on 1st day of next period (queued via SoD)', 'عكس تلقائي في أول يوم من الفترة التالية (عبر الرقابة الثنائية)')}
          </label>

          {/* Lines */}
          <div className="space-y-2">
            {lines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                <input
                  value={ln.account_code}
                  onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, account_code: e.target.value } : r)))}
                  placeholder="GL"
                  className="col-span-2 theme-input rounded-lg px-2 py-1.5 text-xs font-mono"
                />
                <input
                  value={ln.debit_usd}
                  onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, debit_usd: e.target.value } : r)))}
                  placeholder="Debit $"
                  className="col-span-2 theme-input rounded-lg px-2 py-1.5 text-xs font-mono"
                />
                <input
                  value={ln.credit_usd}
                  onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, credit_usd: e.target.value } : r)))}
                  placeholder="Credit $"
                  className="col-span-2 theme-input rounded-lg px-2 py-1.5 text-xs font-mono"
                />
                <input
                  value={ln.corridor_code}
                  onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, corridor_code: e.target.value } : r)))}
                  placeholder="Corridor"
                  className="col-span-2 theme-input rounded-lg px-2 py-1.5 text-xs font-mono"
                />
                <input
                  value={ln.memo}
                  onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, memo: e.target.value } : r)))}
                  placeholder="Memo"
                  className="col-span-3 theme-input rounded-lg px-2 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={lines.length <= 2}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 rounded-lg border border-white/10 p-1.5 theme-muted hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 mx-auto" />
                </button>
              </div>
            ))}
          </div>

          {hasRestricted && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-[11px] text-rose-300 font-semibold">
              {t('Blocked: GL 1010 (Escrow Trust Cash) and control accounts 1100/2000/2100 cannot be used in recurring templates.', 'محظور: لا يمكن استخدام حساب الضمان 1010 أو حسابات المراقبة 1100/2000/2100 في القوالب الدورية.')}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
            <button
              type="button"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  { account_code: '', debit_usd: '0', credit_usd: '0', memo: '', corridor_code: '', tender_ref: '' },
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] font-bold theme-muted hover:text-amber-300 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> {t('Add Line', 'إضافة سطر')}
            </button>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] theme-muted">
                DR {formatMoney(totalDebitCents)} / CR {formatMoney(totalCreditCents)}
              </span>
              <button
                type="button"
                disabled={busy || !isBalanced}
                onClick={() => void handleCreateSchedule()}
                className="rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
              >
                {t('Submit Template for SoD Approval', 'رفع القالب للاعتماد')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
