'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Loader2,
  Lock,
  RotateCcw,
  ShieldAlert,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import {
  PAYMENT_METHOD_CATALOG,
  resolveWorkspaceActionCapabilities,
  type DisputeEvidenceBundle,
  type OperationLifecycleAction,
  type PaymentLedgerSummary,
  type PaymentMethodCode,
  type PostedJournalEntry,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '@/context/TruckerContext';
import { useFeedbackAndSafety } from '@/context/FeedbackAndSafetyContext';
import {
  exportRowsToExcel,
  exportRowsToPrintablePdf,
  triggerBlobDownload,
} from '@/lib/excelPdfToolkit';

interface PaymentLifecycleModalProps {
  open: boolean;
  operationId: string;
  operationRef?: string;
  onClose: () => void;
  onUpdated?: () => void;
  onOpenDocuments?: (operationId: string) => void;
}

type ModalTab = 'PAYMENTS' | 'HOLD' | 'REFUND' | 'LIFECYCLE' | 'EVIDENCE';

export function PaymentLifecycleModal({
  open,
  operationId,
  operationRef,
  onClose,
  onUpdated,
  onOpenDocuments,
}: PaymentLifecycleModalProps) {
  const { t, locale, currency, currencySpec, formatMoney, toUsdCents, authFetch, user } = useTrucker();
  const userAccess = resolveWorkspaceActionCapabilities(
    user?.tenant_type,
    user?.role,
    user?.active_role
  );
  const { notifyAction, beginBusy } = useFeedbackAndSafety();
  const [tab, setTab] = useState<ModalTab>('PAYMENTS');
  const [summary, setSummary] = useState<PaymentLedgerSummary | null>(null);
  const [journals, setJournals] = useState<PostedJournalEntry[]>([]);
  const [bundle, setBundle] = useState<DisputeEvidenceBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Payment form
  const [payMode, setPayMode] = useState<'PARTIAL' | 'FULL'>('PARTIAL');
  const [payMethod, setPayMethod] = useState<PaymentMethodCode>('ESCROW_WALLET');
  const [payAmountDisplay, setPayAmountDisplay] = useState('');
  const [payNotes, setPayNotes] = useState('');

  // Hold form
  const [holdReason, setHoldReason] = useState('ePOD seal verification / detention review');

  // Refund form
  const [refundMode, setRefundMode] = useState<'PARTIAL' | 'FULL'>('PARTIAL');
  const [refundAmountDisplay, setRefundAmountDisplay] = useState('');
  const [refundMethod, setRefundMethod] = useState<PaymentMethodCode>('BANK_WIRE_ACH');
  const [refundReason, setRefundReason] = useState('Approved freight adjustment / payment-back credit memo');

  // Lifecycle reason
  const [lifecycleReason, setLifecycleReason] = useState('');

  const loadLedger = useCallback(async () => {
    if (!open || !operationId) return;
    setLoading(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/governance/payments/${encodeURIComponent(operationId)}`);
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: json?.detail || t('Failed to load payment ledger.', 'تعذر تحميل سجل الدفع.') });
        return;
      }
      setSummary(json.summary as PaymentLedgerSummary);
      setJournals(Array.isArray(json.journals) ? (json.journals as PostedJournalEntry[]) : []);
    } catch {
      setFeedback({ kind: 'err', text: t('Network error loading ledger.', 'خطأ اتصال أثناء تحميل السجل.') });
    } finally {
      setLoading(false);
    }
  }, [authFetch, open, operationId, t]);

  const loadEvidenceBundle = useCallback(async () => {
    if (!open || !operationId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/v2/governance/evidence-bundle/${encodeURIComponent(operationId)}`);
      const json = await res.json();
      if (res.ok && json.bundle) {
        setBundle(json.bundle as DisputeEvidenceBundle);
      }
    } finally {
      setBusy(false);
    }
  }, [authFetch, open, operationId]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  useEffect(() => {
    if (tab === 'EVIDENCE' && !bundle) {
      void loadEvidenceBundle();
    }
  }, [bundle, loadEvidenceBundle, tab]);

  if (!open) return null;

  const makeIdemKey = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `pay-${crypto.randomUUID()}`
      : `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccess.canDispatchTreasuryPayouts) {
      setFeedback({
        kind: 'err',
        text: t(
          'Maker-Checker governance: Recording payments requires Admin or Checker role.',
          'حوكمة صانع-مدقق: ترحيل المدفوعات يتطلب صلاحية مدير أو مدقق مالي.'
        ),
      });
      return;
    }
    if (!summary || busy) return;
    setBusy(true);
    setFeedback(null);
    const release = beginBusy('Posting balanced US GAAP payment...', 'جاري ترحيل الدفعة المحاسبية...');
    try {
      const amountCents =
        payMode === 'FULL'
          ? summary.remainingBalanceCents
          : toUsdCents(Number(payAmountDisplay) || 0);
      const res = await authFetch('/v2/governance/payments/record', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': makeIdemKey(),
        },
        body: JSON.stringify({
          operationId: summary.operationId,
          mode: payMode,
          paymentMethod: payMethod,
          amountCents,
          displayCurrency: currency,
          notes: payNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const msg = json?.detail || t('Payment failed.', 'فشل تسجيل الدفعة.');
        setFeedback({ kind: 'err', text: msg });
        notifyAction({ kind: 'ERROR', titleEn: 'Payment Failed', titleAr: 'فشل تسجيل الدفعة', detailEn: msg, detailAr: msg });
        return;
      }
      setPayAmountDisplay('');
      setPayNotes('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Balanced US GAAP payment receipt ${json.transaction?.referenceCode} posted.`,
          `تم ترحيل إيصال الدفع المتوازن ${json.transaction?.referenceCode} بنجاح.`
        ),
      });
      notifyAction({
        kind: 'PAYMENT',
        titleEn: 'Payment Processed & Balanced',
        titleAr: 'تمت معالجة الدفعة وترحيل القيد',
        detailEn: `Balanced US GAAP receipt issued for ${summary.operationRef}.`,
        detailAr: `تم إصدار إيصال دفع متوازن للعملية ${summary.operationRef}.`,
        refCode: json.transaction?.referenceCode,
      });
      await loadLedger();
      onUpdated?.();
    } finally {
      release();
      setBusy(false);
    }
  };

  const handleHoldToggle = async (action: 'PLACE' | 'RELEASE') => {
    if (!summary || busy) return;
    setBusy(true);
    setFeedback(null);
    const release = beginBusy(
      action === 'PLACE' ? 'Placing escrow reserve hold...' : 'Releasing escrow reserve hold...',
      action === 'PLACE' ? 'جاري تجميد رصيد الضمان...' : 'جاري فك تجميد الضمان...'
    );
    try {
      const res = await authFetch('/v2/governance/payments/hold', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': makeIdemKey(),
        },
        body: JSON.stringify({
          operationId: summary.operationId,
          action,
          reason: holdReason,
          displayCurrency: currency,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const msg = json?.detail || t('Hold update failed.', 'تعذر تحديث التجميد.');
        setFeedback({ kind: 'err', text: msg });
        notifyAction({ kind: 'ERROR', titleEn: 'Hold Update Failed', titleAr: 'تعذر تحديث التجميد', detailEn: msg, detailAr: msg });
        return;
      }
      setFeedback({
        kind: 'ok',
        text:
          action === 'PLACE'
            ? t('Payment hold placed in GAAP Reserve 2150.', 'تم تجميد الدفعة في حساب احتياطي الضمان 2150.')
            : t('Payment hold released and funds restored.', 'تم فك التجميد واستعادة الرصيد للتسوية.'),
      });
      notifyAction({
        kind: action === 'PLACE' ? 'WARNING' : 'RESTORED',
        titleEn: action === 'PLACE' ? 'Escrow Hold Placed (2150)' : 'Escrow Hold Released',
        titleAr: action === 'PLACE' ? 'تم تجميد الدفعة (2150)' : 'تم فك تجميد الدفعة',
        refCode: summary.operationRef,
      });
      await loadLedger();
      onUpdated?.();
    } finally {
      release();
      setBusy(false);
    }
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!summary || busy) return;
    setBusy(true);
    setFeedback(null);
    const release = beginBusy('Posting US GAAP refund reversal...', 'جاري تنفيذ قيد الاسترداد العكسي...');
    try {
      const refundable = Math.max(0, summary.paidCents - summary.refundedCents);
      const amountCents =
        refundMode === 'FULL' ? refundable : toUsdCents(Number(refundAmountDisplay) || 0);
      const res = await authFetch('/v2/governance/payments/refund', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': makeIdemKey(),
        },
        body: JSON.stringify({
          operationId: summary.operationId,
          mode: refundMode,
          amountCents,
          paymentMethod: refundMethod,
          reason: refundReason,
          displayCurrency: currency,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const msg = json?.detail || t('Refund failed.', 'فشل تنفيذ الاسترداد.');
        setFeedback({ kind: 'err', text: msg });
        notifyAction({ kind: 'ERROR', titleEn: 'Refund Rejected', titleAr: 'فشل الاسترداد', detailEn: msg, detailAr: msg });
        return;
      }
      setRefundAmountDisplay('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Balanced reversal credit memo ${json.transaction?.referenceCode} issued.`,
          `تم إصدار قيد الاسترداد العكسي المتوازن ${json.transaction?.referenceCode}.`
        ),
      });
      notifyAction({
        kind: 'PAYMENT',
        titleEn: 'Refund / Credit Memo Issued',
        titleAr: 'تم إصدار إشعار الاسترداد المتوازن',
        refCode: json.transaction?.referenceCode,
      });
      await loadLedger();
      onUpdated?.();
    } finally {
      release();
      setBusy(false);
    }
  };

  const handleLifecycle = async (action: OperationLifecycleAction) => {
    if (!summary || busy) return;
    setBusy(true);
    setFeedback(null);
    const release = beginBusy('Updating operation lifecycle...', 'جاري تحديث حالة العملية...');
    try {
      const res = await authFetch('/v2/governance/operations/lifecycle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': makeIdemKey(),
        },
        body: JSON.stringify({
          operationId: summary.operationId,
          action,
          reason: lifecycleReason,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const msg = json?.detail || t('Lifecycle action blocked.', 'تعذر تنفيذ الإجراء.');
        setFeedback({ kind: 'err', text: msg });
        notifyAction({ kind: 'ERROR', titleEn: 'Action Blocked', titleAr: 'تعذر تنفيذ الإجراء', detailEn: msg, detailAr: msg });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(`Operation updated: ${action}.`, `تم تحديث حالة العملية: ${action}.`),
      });
      notifyAction({
        kind: action === 'ARCHIVE' ? 'ARCHIVED' : action === 'RESTORE' || action === 'REOPEN' ? 'RESTORED' : 'UPDATED',
        titleEn: `Operation ${action}`,
        titleAr: `تحديث العملية: ${action}`,
        refCode: summary.operationRef,
      });
      await loadLedger();
      onUpdated?.();
    } finally {
      release();
      setBusy(false);
    }
  };

  const exportEvidenceJson = () => {
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, `${bundle.bundleRef}.json`);
    notifyAction({
      kind: 'EXPORTED',
      titleEn: 'Dispute Evidence Bundle Exported',
      titleAr: 'تم تصدير حزمة أدلة النزاع',
      refCode: bundle.bundleRef,
    });
  };

  const exportEvidencePdf = () => {
    if (!bundle) return;
    const rows = [
      ...bundle.paymentSummary.transactions.map((tx) => ({
        Section: 'PAYMENT_LEDGER',
        Ref: tx.referenceCode,
        Kind: tx.kind,
        Method: tx.paymentMethod,
        AmountUSD: (tx.amountCents / 100).toFixed(2),
        Detail: tx.notesEn,
        Timestamp: tx.createdAt,
      })),
      ...bundle.auditEvents.map((e) => ({
        Section: 'TIMELINE',
        Ref: String(e.id || ''),
        Kind: String(e.eventType || ''),
        Method: String(e.actorRole || ''),
        AmountUSD: '—',
        Detail: String(e.titleEn || ''),
        Timestamp: String(e.createdAt || ''),
      })),
    ];
    exportRowsToPrintablePdf({
      titleEn: `Dispute & Claim Evidence Bundle — ${bundle.operationRef}`,
      titleAr: `ملف أدلة النزاع والمطالبات — ${bundle.operationRef}`,
      subtitleEn: `Bundle ${bundle.bundleRef} · GAAP Balanced: ${bundle.journalsBalanced ? 'YES' : 'NO'}`,
      subtitleAr: `المرجع ${bundle.bundleRef} · توازن القيود المحاسبية: ${bundle.journalsBalanced ? 'نعم' : 'لا'}`,
      rows: rows.length > 0 ? rows : [{ Section: 'SUMMARY', Ref: bundle.operationRef, Detail: 'Operation evidence captured' }],
      locale,
    });
  };

  const exportLedgerExcel = () => {
    if (!summary) return;
    exportRowsToExcel(
      summary.transactions.map((tx) => ({
        Reference: tx.referenceCode,
        Operation: tx.operationRef,
        Kind: tx.kind,
        Method: tx.paymentMethod,
        AmountUSD: Number((tx.amountCents / 100).toFixed(2)),
        RemainingUSD: Number((tx.remainingBalanceAfterCents / 100).toFixed(2)),
        JournalID: tx.journalEntryId,
        Balanced: tx.journalBalanced ? 'YES' : 'NO',
        Actor: tx.actorName,
        CreatedAt: tx.createdAt,
      })),
      `ledger-${summary.operationRef.toLowerCase()}`,
      'Payments'
    );
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('Payment Lifecycle & Operation Controls', 'إدارة المدفوعات ودورة حياة العملية')}
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col soft-drawer border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wallet className="w-5 h-5 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                {t('Payment Lifecycle, Holds, Refunds & Operation Controls', 'دورة المدفوعات والتجميد والاسترداد وإغلاق العملية')}
              </h2>
              <p className="text-xs theme-muted font-mono truncate">
                {summary?.operationRef || operationRef || operationId}
                {summary ? ` · ${summary.paymentState} · ${summary.lifecycleState}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenDocuments && (
              <button
                type="button"
                onClick={() => onOpenDocuments(operationId)}
                className="px-3 py-1.5 rounded-lg theme-input text-xs font-semibold inline-flex items-center gap-1.5 hover:border-amber-500/60 whitespace-nowrap cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('Bills & Receipts', 'الفواتير والإيصالات')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close', 'إغلاق')}
              className="p-2 rounded-lg theme-input theme-muted hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!userAccess.canDispatchTreasuryPayouts && (
          <div className="px-5 py-2 border-b border-amber-500/30 bg-amber-500/10 text-[11px] font-bold text-amber-300 flex items-center gap-2 shrink-0">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              {userAccess.isReadOnlyViewer
                ? t(
                    'Read-Only Viewer Role: Payment ledger & evidence bundle are viewable only; financial mutations are locked.',
                    'دور المشاهد للقراءة فقط: يمكنك استعراض سجل المدفوعات وملف الأدلة فقط مع إغلاق عمليات التعديل.'
                  )
                : t(
                    `Active role (${userAccess.roleClass}): Financial settlement, hold, refund & close mutations require Admin or Finance Checker.`,
                    `الدور الحالي (${userAccess.roleClass}): تنفيذ التسوية والتجميد والاسترداد يتطلب مدير المؤسسة أو المدقق المالي.`
                  )}
            </span>
          </div>
        )}

        {/* Summary KPI Strip */}
        {summary && (
          <div className="px-5 py-3 border-b border-[var(--border-subtle)] grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs shrink-0">
            <div>
              <div className="theme-muted">{t('Contract Total', 'قيمة العقد')}</div>
              <div className="font-mono font-bold tabular-nums text-sm">{formatMoney(summary.contractTotalCents)}</div>
            </div>
            <div>
              <div className="theme-muted">{t('Paid to Date', 'المدفوع')}</div>
              <div className="font-mono font-bold tabular-nums text-sm text-emerald-500">{formatMoney(summary.paidCents)}</div>
            </div>
            <div>
              <div className="theme-muted">{t('Remaining', 'المتبقي')}</div>
              <div className="font-mono font-bold tabular-nums text-sm text-amber-500">{formatMoney(summary.remainingBalanceCents)}</div>
            </div>
            <div>
              <div className="theme-muted">{t('Held Reserve', 'المجمد')}</div>
              <div className="font-mono font-bold tabular-nums text-sm text-rose-400">{formatMoney(summary.heldCents)}</div>
            </div>
            <div>
              <div className="theme-muted">{t('Refunded', 'المسترد')}</div>
              <div className="font-mono font-bold tabular-nums text-sm">{formatMoney(summary.refundedCents)}</div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="px-5 py-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto soft-scroll shrink-0">
          {(
            [
              ['PAYMENTS', 'Full / Partial Payment', 'دفع كامل / جزئي'],
              ['HOLD', 'Hold / Release', 'تجميد / فك تجميد'],
              ['REFUND', 'Refund / Payment Back', 'استرداد / إرجاع دفعة'],
              ['LIFECYCLE', 'Close / Archive / Cancel', 'إغلاق / أرشفة / إلغاء'],
              ['EVIDENCE', 'Dispute Evidence Bundle', 'ملف أدلة النزاع'],
            ] as const
          ).map(([id, en, ar]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                tab === id
                  ? 'bg-amber-500/18 text-amber-400 border border-amber-500/45'
                  : 'theme-muted hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              {t(en, ar)}
            </button>
          ))}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto soft-scroll p-5 space-y-4">
          {feedback && (
            <div
              className={`px-4 py-2.5 rounded-xl text-xs font-semibold border ${
                feedback.kind === 'ok'
                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-400'
                  : 'bg-rose-500/12 border-rose-500/35 text-rose-400'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs theme-muted">
              <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
              <span>{t('Loading balanced US GAAP ledger...', 'جارٍ تحميل السجل المحاسبي المتوازن...')}</span>
            </div>
          ) : summary ? (
            <>
              {/* TAB 1: FULL / PARTIAL PAYMENTS */}
              {tab === 'PAYMENTS' && (
                <div className="space-y-4">
                  <form onSubmit={handleRecordPayment} className="theme-card rounded-xl p-4 border border-[var(--border-subtle)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold">
                        {t('Record Settlement Tranche (Balanced Double-Entry)', 'تسجيل دفعة تسوية (قيد محاسبي مزدوج متوازن)')}
                      </h3>
                      <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        <button
                          type="button"
                          onClick={() => setPayMode('PARTIAL')}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                            payMode === 'PARTIAL' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                          }`}
                        >
                          {t('Partial Payment', 'دفعة جزئية')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayMode('FULL')}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                            payMode === 'FULL' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                          }`}
                        >
                          {t('Full Remaining Balance', 'سداد كامل المتبقي')}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold theme-muted">
                          {t('Payment Method', 'وسيلة الدفع')}
                        </label>
                        <select
                          value={payMethod}
                          onChange={(e) => setPayMethod(e.target.value as PaymentMethodCode)}
                          className="w-full theme-input rounded-lg px-3 py-2 text-xs"
                        >
                          {PAYMENT_METHOD_CATALOG.map((m) => (
                            <option key={m.code} value={m.code}>
                              {t(m.labelEn, m.labelAr)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold theme-muted">
                          {payMode === 'FULL'
                            ? t('Auto-Calculated Full Balance', 'المبلغ الكامل المتبقي')
                            : t(`Amount (${currencySpec.code})`, `المبلغ (${currencySpec.symbolAr})`)}
                        </label>
                        {payMode === 'FULL' ? (
                          <div className="theme-input rounded-lg px-3 py-2 text-xs font-mono font-bold tabular-nums">
                            {formatMoney(summary.remainingBalanceCents)}
                          </div>
                        ) : (
                          <input
                            type="number"
                            step="any"
                            min="1"
                            required
                            value={payAmountDisplay}
                            onChange={(e) => setPayAmountDisplay(e.target.value)}
                            placeholder="e.g. 500"
                            className="w-full theme-input rounded-lg px-3 py-2 text-xs font-mono"
                          />
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold theme-muted">
                          {t('Memo / Transfer Reference', 'ملاحظة / مرجع الحوالة')}
                        </label>
                        <input
                          type="text"
                          value={payNotes}
                          onChange={(e) => setPayNotes(e.target.value)}
                          placeholder={t('Wire / receipt reference...', 'رقم الحوالة أو الإيصال...')}
                          className="w-full theme-input rounded-lg px-3 py-2 text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] theme-muted">
                        {t('Posts balanced US GAAP journal (SUM debit = SUM credit).', 'يرحّل قيداً محاسبياً مزدوجاً متوازناً بدقة السنت.')}
                      </span>
                      <button
                        type="submit"
                        disabled={busy || summary.remainingBalanceCents <= 0 || summary.isHeld}
                        className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 text-xs font-bold cursor-pointer"
                      >
                        {busy
                          ? t('Posting...', 'جارٍ الترحيل...')
                          : payMode === 'FULL'
                          ? t('Post Full Settlement', 'ترحيل السداد الكامل')
                          : t('Post Partial Payment', 'ترحيل الدفعة الجزئية')}
                      </button>
                    </div>
                  </form>

                  {/* Transaction Tranche History */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold">
                        {t('Transaction & Tranche Ledger', 'سجل الدفعات والقيود المحاسبية')} ({summary.transactions.length})
                      </h4>
                      <button
                        type="button"
                        onClick={exportLedgerExcel}
                        className="text-xs font-semibold text-amber-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t('Export Ledger Excel', 'تصدير السجل إكسل')}</span>
                      </button>
                    </div>
                    <div className="overflow-x-auto soft-scroll border border-[var(--border-subtle)] rounded-xl">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] theme-muted text-start">
                            <th className="px-3 py-2 text-start">{t('Receipt / Ref', 'المرجع')}</th>
                            <th className="px-3 py-2 text-start">{t('Type & Method', 'النوع والوسيلة')}</th>
                            <th className="px-3 py-2 text-end">{t('Amount', 'المبلغ')}</th>
                            <th className="px-3 py-2 text-end">{t('Balance After', 'المتبقي بعد')}</th>
                            <th className="px-3 py-2 text-start">{t('GAAP Journal', 'القيد')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {summary.transactions.map((tx) => (
                            <tr key={tx.id}>
                              <td className="px-3 py-2 font-mono">{tx.referenceCode}</td>
                              <td className="px-3 py-2">
                                <div className="font-semibold">{tx.kind}</div>
                                <div className="text-[11px] theme-muted">{tx.paymentMethod}</div>
                              </td>
                              <td className="px-3 py-2 text-end font-mono font-bold tabular-nums">
                                {formatMoney(tx.amountCents)}
                              </td>
                              <td className="px-3 py-2 text-end font-mono tabular-nums">
                                {formatMoney(tx.remainingBalanceAfterCents)}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-emerald-500">
                                {tx.journalEntryId} · {tx.journalBalanced ? '✓' : '!'}
                              </td>
                            </tr>
                          ))}
                          {summary.transactions.length === 0 && (
                            <tr>
                              <td colSpan={5} className="px-3 py-6 text-center theme-muted">
                                {t('No tranches posted yet.', 'لا توجد دفعات مسجلة بعد.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: PAYMENT HOLD / RELEASE */}
              {tab === 'HOLD' && (
                <div className="theme-card rounded-xl p-4 border border-[var(--border-subtle)] space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold">
                        {summary.isHeld
                          ? t('Active Payment Hold in Effect', 'يوجد تجميد مالي نشط على العملية')
                          : t('Place Escrow / Payout Hold', 'تجميد مبلغ الضمان أو التسوية')}
                      </h3>
                      <p className="text-xs theme-muted mt-1">
                        {summary.isHeld
                          ? `${summary.holdReason} · ${summary.holdPlacedBy}`
                          : t(
                              'Segregates funds into US GAAP Reserve Account 2150 during POD disputes, seal checks, or compliance audits.',
                              'يعزل المبلغ في حساب احتياطي الضمان 2150 أثناء مراجعة إثبات التسليم أو النزاعات.'
                            )}
                      </p>
                    </div>
                    {summary.isHeld ? (
                      <Lock className="w-5 h-5 text-rose-400 shrink-0" />
                    ) : (
                      <Unlock className="w-5 h-5 text-emerald-500 shrink-0" />
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold theme-muted">
                      {t('Reason / Audit Justification', 'السبب / مبرر التدقيق')}
                    </label>
                    <input
                      type="text"
                      value={holdReason}
                      onChange={(e) => setHoldReason(e.target.value)}
                      className="w-full theme-input rounded-lg px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!summary.isHeld ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleHoldToggle('PLACE')}
                        className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>{t('Freeze / Place Hold', 'تجميد الدفعة الآن')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleHoldToggle('RELEASE')}
                        className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>{t('Release Hold & Restore Escrow', 'فك التجميد واستعادة الضمان')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: FULL / PARTIAL REFUND ("Payment Back") */}
              {tab === 'REFUND' && (
                <form onSubmit={handleRefund} className="theme-card rounded-xl p-4 border border-[var(--border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">
                        {t('Refund / Payment-Back Credit Memo', 'استرداد مالي / إرجاع دفعة (إشعار دائن عكسي)')}
                      </h3>
                      <p className="text-xs theme-muted">
                        {t(
                          `Refundable Balance Available: ${formatMoney(Math.max(0, summary.paidCents - summary.refundedCents))}`,
                          `الرصيد القابل للاسترداد: ${formatMoney(Math.max(0, summary.paidCents - summary.refundedCents))}`
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      <button
                        type="button"
                        onClick={() => setRefundMode('PARTIAL')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          refundMode === 'PARTIAL' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                        }`}
                      >
                        {t('Partial Refund', 'استرداد جزئي')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRefundMode('FULL')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          refundMode === 'FULL' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
                        }`}
                      >
                        {t('Full Refund', 'استرداد كامل')}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold theme-muted">{t('Refund Method', 'قناة الإرجاع')}</label>
                      <select
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value as PaymentMethodCode)}
                        className="w-full theme-input rounded-lg px-3 py-2 text-xs"
                      >
                        {PAYMENT_METHOD_CATALOG.slice(0, 4).map((m) => (
                          <option key={m.code} value={m.code}>
                            {t(m.labelEn, m.labelAr)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold theme-muted">
                        {t(`Refund Amount (${currencySpec.code})`, `مبلغ الاسترداد (${currencySpec.symbolAr})`)}
                      </label>
                      {refundMode === 'FULL' ? (
                        <div className="theme-input rounded-lg px-3 py-2 text-xs font-mono font-bold tabular-nums">
                          {formatMoney(Math.max(0, summary.paidCents - summary.refundedCents))}
                        </div>
                      ) : (
                        <input
                          type="number"
                          step="any"
                          min="1"
                          required
                          value={refundAmountDisplay}
                          onChange={(e) => setRefundAmountDisplay(e.target.value)}
                          placeholder="e.g. 250"
                          className="w-full theme-input rounded-lg px-3 py-2 text-xs font-mono"
                        />
                      )}
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold theme-muted">{t('Reason', 'سبب الاسترداد')}</label>
                      <input
                        type="text"
                        required
                        value={refundReason}
                        onChange={(e) => setRefundReason(e.target.value)}
                        className="w-full theme-input rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] theme-muted">
                      {t('Creates counter-balancing reversal journal; posted history is never overwritten.', 'ينشئ قيداً عكسياً متوازناً دون تعديل أو حذف السجلات المرحّلة.')}
                    </span>
                    <button
                      type="submit"
                      disabled={busy || summary.paidCents - summary.refundedCents <= 0}
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      {t('Issue Balanced Refund', 'تنفيذ الاسترداد المتوازن')}
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 4: CLOSE, ARCHIVE, CANCEL, REOPEN */}
              {tab === 'LIFECYCLE' && (
                <div className="theme-card rounded-xl p-4 border border-[var(--border-subtle)] space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold">
                      {t('Operation Close, Archive, Cancel & Restore Controls', 'إغلاق وأرشفة وإلغاء واستعادة العملية')}
                    </h3>
                    <p className="text-xs theme-muted">
                      {t(
                        'Every status change is guarded against active holds and recorded in the immutable audit log.',
                        'كل تغيير في حالة العملية محمي بضوابط التجميد المالي وموثق في سجل التدقيق.'
                      )}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold theme-muted">
                      {t('Audit Note / Cancellation Reason', 'ملاحظة التدقيق / سبب الإلغاء')}
                    </label>
                    <input
                      type="text"
                      value={lifecycleReason}
                      onChange={(e) => setLifecycleReason(e.target.value)}
                      placeholder={t('Optional reason for closing, cancelling, or archiving...', 'سبب اختياري للإغلاق أو الإلغاء أو الأرشفة...')}
                      className="w-full theme-input rounded-lg px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      disabled={busy || summary.isHeld}
                      onClick={() => handleLifecycle('CLOSE_COMPLETE')}
                      className="px-3 py-2.5 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/40 text-emerald-400 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{t('Complete & Close', 'إكمال وإغلاق')}</span>
                    </button>

                    {!summary.archived ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleLifecycle('ARCHIVE')}
                        className="px-3 py-2.5 rounded-xl theme-input hover:border-amber-500/60 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Archive className="w-4 h-4 text-amber-500" />
                        <span>{t('Archive Record', 'أرشفة السجل')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleLifecycle('RESTORE')}
                        className="px-3 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-400 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>{t('Unarchive / Restore', 'استعادة من الأرشيف')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLifecycle('CANCEL')}
                      className="px-3 py-2.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/40 text-rose-400 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-4 h-4" />
                      <span>{t('Cancel Operation', 'إلغاء العملية')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLifecycle('REOPEN')}
                      className="px-3 py-2.5 rounded-xl theme-input hover:border-amber-500/60 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4 text-amber-500" />
                      <span>{t('Reopen', 'إعادة فتح')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 5: ONE-CLICK DISPUTE & CLAIM EVIDENCE BUNDLE */}
              {tab === 'EVIDENCE' && (
                <div className="theme-card rounded-xl p-4 border border-[var(--border-subtle)] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 text-amber-500" />
                        <span>{t('Dispute & Claim Evidence Bundle', 'حزمة أدلة النزاعات والمطالبات الكاملة')}</span>
                      </h3>
                      <p className="text-xs theme-muted">
                        {t(
                          'Combines timeline audit events, chat messages, uploaded eBOL/ePOD photos/PDFs, GPS checkpoints, and balanced GAAP journals.',
                          'تجمع السجل الزمني والمحادثات وصور وملفات eBOL/ePOD ونقاط GPS والقيود المحاسبية المتوازنة في ملف واحد.'
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!bundle}
                        onClick={exportEvidenceJson}
                        className="px-3 py-1.5 rounded-lg theme-input text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-amber-500" />
                        <span>JSON</span>
                      </button>
                      <button
                        type="button"
                        disabled={!bundle}
                        onClick={exportEvidencePdf}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>{t('Export PDF Bundle', 'تصدير PDF')}</span>
                      </button>
                    </div>
                  </div>

                  {bundle ? (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                      <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                        <div className="theme-muted">{t('Timeline Events', 'أحداث السجل')}</div>
                        <div className="font-mono font-bold text-base tabular-nums">{bundle.auditEvents.length}</div>
                      </div>
                      <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                        <div className="theme-muted">{t('Chat Logs', 'رسائل المحادثة')}</div>
                        <div className="font-mono font-bold text-base tabular-nums">{bundle.chatMessages.length}</div>
                      </div>
                      <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                        <div className="theme-muted">{t('Docs & Photos', 'المستندات والصور')}</div>
                        <div className="font-mono font-bold text-base tabular-nums">{bundle.attachments.length}</div>
                      </div>
                      <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                        <div className="theme-muted">{t('GPS Pings', 'نقاط GPS')}</div>
                        <div className="font-mono font-bold text-base tabular-nums">{bundle.telemetryPings.length}</div>
                      </div>
                      <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                        <div className="theme-muted">{t('GAAP Journals', 'قيود متوازنة')}</div>
                        <div className="font-mono font-bold text-base tabular-nums text-emerald-500">
                          {bundle.journalEntries.length} ({bundle.journalsBalanced ? '✓' : '!'})
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs theme-muted py-4 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                      <span>{t('Loading evidence package...', 'جارٍ تجميع حزمة الأدلة...')}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Related Balanced GAAP Journals Footer */}
              {journals.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="text-[11px] font-bold theme-muted">
                    {t('Linked US GAAP Double-Entry Journals', 'القيود المحاسبية المزدوجة المرتبطة')} ({journals.length})
                  </div>
                  <div className="space-y-1">
                    {journals.slice(0, 4).map((j) => (
                      <div
                        key={j.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-3 py-1.5 rounded-lg bg-[var(--bg-surface)]/50 border border-[var(--border-subtle)]"
                      >
                        <span className="font-mono font-semibold">{j.referenceId || j.entryNumber}</span>
                        <span className="theme-muted truncate max-w-xs">{t(j.descriptionEn, j.descriptionAr)}</span>
                        <span className="font-mono tabular-nums text-emerald-500">
                          DR {formatMoney(j.totalDebitCents)} = CR {formatMoney(j.totalCreditCents)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
