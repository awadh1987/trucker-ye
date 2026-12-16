'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileCheck2,
  Receipt,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  DEFAULT_STANDBY_GRACE_HOURS,
  OFFICIAL_VOUCHER_CATEGORY_LABELS,
  STANDBY_STAGE_LABELS,
  calculateStandbyCharge,
  getDefaultStandby24hRate,
  type CurrencyCode,
  type OfficialVoucherCategory,
  type ShipmentExpenseSettlementSummary,
  type ShipmentOfficialVoucher,
  type ShipmentProofBundle,
  type ShipmentStandbyLog,
  type ShipmentSummary,
  type StandbyLocationStage,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';

interface ShipmentExpensesAndProofModalProps {
  shipment: ShipmentSummary;
  mode: 'CARRIER' | 'SHIPPER';
  onClose: () => void;
  onUpdated?: () => void;
}

export function ShipmentExpensesAndProofModal({
  shipment,
  mode,
  onClose,
  onUpdated,
}: ShipmentExpensesAndProofModalProps) {
  const { t, formatMoney, authFetch } = useTrucker();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [vouchers, setVouchers] = useState<ShipmentOfficialVoucher[]>(shipment.officialVouchers || []);
  const [standbyLogs, setStandbyLogs] = useState<ShipmentStandbyLog[]>(shipment.standbyLogs || []);
  const [proofBundle, setProofBundle] = useState<ShipmentProofBundle>(
    shipment.proofBundle || { isComplete: false }
  );
  const [summary, setSummary] = useState<ShipmentExpenseSettlementSummary | null>(null);

  // Carrier: New Official Voucher (سند) Form
  const [voucherNumber, setVoucherNumber] = useState('');
  const [authorityName, setAuthorityName] = useState('');
  const [voucherCategory, setVoucherCategory] = useState<OfficialVoucherCategory>('PORT_GATE_FEE');
  const [voucherAmount, setVoucherAmount] = useState('');
  const [voucherCurrency, setVoucherCurrency] = useState<CurrencyCode>('USD');
  const [voucherAttachment, setVoucherAttachment] = useState('');
  const [voucherNotes, setVoucherNotes] = useState('');

  // Carrier: 24h Standby Log Form
  const [standbyStage, setStandbyStage] = useState<StandbyLocationStage>('PORT');
  const [waitingHours, setWaitingHours] = useState('36');
  const [graceHours, setGraceHours] = useState(String(DEFAULT_STANDBY_GRACE_HOURS));
  const [ratePer24h, setRatePer24h] = useState(
    String(getDefaultStandby24hRate(shipment.requiredTruckType))
  );
  const [standbyNotes, setStandbyNotes] = useState('');

  // Proof Bundle Form (Delivery Note + ePOD + Signed Waybill)
  const [deliveryNoteRef, setDeliveryNoteRef] = useState(shipment.proofBundle?.deliveryNoteRef || '');
  const [deliveryNoteUrl, setDeliveryNoteUrl] = useState(shipment.proofBundle?.deliveryNoteUrl || '');
  const [epodRef, setEpodRef] = useState(shipment.proofBundle?.epodRef || '');
  const [epodSignerName, setEpodSignerName] = useState(shipment.proofBundle?.epodSignerName || '');
  const [signedWaybillRef, setSignedWaybillRef] = useState(shipment.proofBundle?.signedWaybillRef || '');
  const [signedWaybillUrl, setSignedWaybillUrl] = useState(shipment.proofBundle?.signedWaybillUrl || '');

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(shipment.id)}/expenses`);
      if (res.ok) {
        const data = await res.json();
        setVouchers(data.officialVouchers || []);
        setStandbyLogs(data.standbyLogs || []);
        if (data.proofBundle) {
          setProofBundle(data.proofBundle);
          setDeliveryNoteRef(data.proofBundle.deliveryNoteRef || '');
          setDeliveryNoteUrl(data.proofBundle.deliveryNoteUrl || '');
          setEpodRef(data.proofBundle.epodRef || '');
          setEpodSignerName(data.proofBundle.epodSignerName || '');
          setSignedWaybillRef(data.proofBundle.signedWaybillRef || '');
          setSignedWaybillUrl(data.proofBundle.signedWaybillUrl || '');
        }
        if (data.summary) setSummary(data.summary);
      }
    } catch {
      setNotice({ kind: 'err', text: t('Could not load expense records.', 'تعذر تحميل سجل المصاريف والسندات.') });
    } finally {
      setLoading(false);
    }
  }, [authFetch, shipment.id, t]);

  useEffect(() => {
    void loadExpenses();
  }, [loadExpenses]);

  const liveStandbyPreview = useMemo(
    () =>
      calculateStandbyCharge({
        waitingHours: Number(waitingHours) || 0,
        graceHours: Number(graceHours) || 0,
        ratePer24h: Number(ratePer24h) || 0,
        standbyEnabled: true,
      }),
    [waitingHours, graceHours, ratePer24h]
  );

  const handleAddVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('voucher');
    setNotice(null);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(shipment.id)}/expenses/voucher`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voucher_number: voucherNumber,
          authority_name: authorityName,
          category: voucherCategory,
          amount: Number(voucherAmount),
          currency: voucherCurrency,
          receipt_attachment_url: voucherAttachment,
          notes: voucherNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: data?.detail || t('Could not submit voucher.', 'تعذر حفظ السند.') });
        return;
      }
      setVoucherNumber('');
      setAuthorityName('');
      setVoucherAmount('');
      setVoucherAttachment('');
      setVoucherNotes('');
      setNotice({
        kind: 'ok',
        text: t('Official voucher (سند) submitted for shipper review.', 'تم تسجيل السند الرسمي بنجاح للمراجعة والتسوية.'),
      });
      await loadExpenses();
      onUpdated?.();
    } finally {
      setBusy('');
    }
  };

  const handleLogStandby = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('standby');
    setNotice(null);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(shipment.id)}/expenses/standby`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_stage: standbyStage,
          waiting_hours: Number(waitingHours),
          grace_hours: Number(graceHours),
          rate_per_24h: Number(ratePer24h),
          truck_type: shipment.requiredTruckType,
          notes: standbyNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: data?.detail || t('Could not log standby.', 'تعذر تسجيل المبيت.') });
        return;
      }
      setStandbyNotes('');
      setNotice({
        kind: 'ok',
        text: t('24-hour standby period logged.', 'تم تسجيل فترة الانتظار / المبيت لكل 24 ساعة.'),
      });
      await loadExpenses();
      onUpdated?.();
    } finally {
      setBusy('');
    }
  };

  const handleSaveProofBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('proof');
    setNotice(null);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(shipment.id)}/expenses/proof-bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          delivery_note_ref: deliveryNoteRef,
          delivery_note_url: deliveryNoteUrl,
          epod_ref: epodRef,
          epod_signer_name: epodSignerName,
          signed_waybill_ref: signedWaybillRef,
          signed_waybill_url: signedWaybillUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: data?.detail || t('Could not save proof bundle.', 'تعذر حفظ حزمة الإثباتات.') });
        return;
      }
      setNotice({
        kind: 'ok',
        text: data.proofBundle?.isComplete
          ? t(
              'Proof bundle complete (Delivery Note + ePOD + Signed Waybill verified).',
              'اكتملت حزمة الإثباتات (سند الاستلام + إثبات التسليم ePOD + البوليصة الموقعة).'
            )
          : t('Proof bundle updated.', 'تم تحديث مستندات الإثبات.'),
      });
      await loadExpenses();
      onUpdated?.();
    } finally {
      setBusy('');
    }
  };

  const handleSettleItem = async (
    itemKind: 'VOUCHER' | 'STANDBY',
    itemId: string,
    decision: 'APPROVE' | 'REJECT' | 'PAY'
  ) => {
    setBusy(`${itemKind}-${itemId}`);
    setNotice(null);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(shipment.id)}/expenses/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_kind: itemKind, item_id: itemId, decision }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: data?.detail || t('Could not update status.', 'تعذر تحديث الحالة.') });
        return;
      }
      setNotice({
        kind: 'ok',
        text: t(`Expense status updated (${decision}).`, `تم تحديث حالة المصروف (${decision}).`),
      });
      await loadExpenses();
      onUpdated?.();
    } finally {
      setBusy('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="soft-drawer soft-scroll w-full max-w-3xl rounded-3xl border p-6 space-y-5 max-h-[92vh] overflow-y-auto text-xs">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-extrabold text-amber-500 uppercase tracking-wide">
              {t(
                'Official Vouchers (سند), 24h Standby & Proof Bundle Settlement',
                'السندات الرسمية، أجر التوقف (24 ساعة) وحزمة مستندات التسوية'
              )}
            </div>
            <h3 className="text-lg font-extrabold mt-0.5">
              {shipment.ref} — {t(shipment.titleEn, shipment.titleAr)}
            </h3>
            <p className="theme-muted text-xs">{t(shipment.route, shipment.routeAr || shipment.route)}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close', 'إغلاق')}
            className="p-2 rounded-xl border theme-surface theme-muted hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {notice && (
          <div
            className={`rounded-xl px-4 py-2.5 font-semibold flex items-center gap-2 ${
              notice.kind === 'ok'
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'bg-rose-500/15 text-rose-400'
            }`}
          >
            {notice.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Settlement Totals Summary Strip */}
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl border theme-surface p-3">
              <div className="text-[10px] theme-muted">{t('Base Freight', 'أجر الشحن الأساسي')}</div>
              <div className="font-mono font-extrabold text-sm mt-0.5" dir="ltr">
                {formatMoney(summary.baseFreightCents)}
              </div>
            </div>
            <div className="rounded-2xl border theme-surface p-3">
              <div className="text-[10px] theme-muted">
                {t('Approved/Paid Vouchers (سند)', 'السندات المعتمدة / المسددة')}
              </div>
              <div className="font-mono font-extrabold text-sm text-emerald-500 mt-0.5" dir="ltr">
                {formatMoney(summary.approvedVouchersCents + summary.paidVouchersCents)}
              </div>
            </div>
            <div className="rounded-2xl border theme-surface p-3">
              <div className="text-[10px] theme-muted">
                {t('Approved/Paid 24h Standby', 'المبيت المعتمد / المسدد')}
              </div>
              <div className="font-mono font-extrabold text-sm text-sky-400 mt-0.5" dir="ltr">
                {formatMoney(summary.approvedStandbyCents + summary.paidStandbyCents)}
              </div>
            </div>
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3">
              <div className="text-[10px] font-bold text-amber-500">
                {t('Grand Total Settlement', 'إجمالي التسوية النهائية')}
              </div>
              <div className="font-mono font-extrabold text-base text-amber-500 mt-0.5" dir="ltr">
                {formatMoney(summary.grandTotalSettlementCents)}
              </div>
            </div>
          </div>
        )}

        {/* 1. Proof Bundle Checklist (Delivery Note + ePOD + Signed Waybill) */}
        <div className="rounded-2xl border theme-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-extrabold flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-500" />
              <span>
                {t(
                  'Delivery Proof Bundle (Delivery Note · ePOD · Signed Waybill)',
                  'حزمة مستندات التسليم (سند التسليم · إثبات التسليم ePOD · البوليصة الموقعة)'
                )}
              </span>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                proofBundle.isComplete
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-amber-500/15 text-amber-500'
              }`}
            >
              {proofBundle.isComplete
                ? t('3/3 Complete — Ready for Settlement', 'مكتملة 3/3 — جاهزة للتصفية')
                : t('Incomplete Proof Bundle', 'مستندات الإثبات غير مكتملة')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              <div className="font-bold text-[11px]">{t('1. Delivery Note', '1. سند التسليم (Delivery Note)')}</div>
              <div className="theme-muted font-mono mt-1 truncate">
                {proofBundle.deliveryNoteRef || proofBundle.deliveryNoteUrl || t('Missing', 'غير مرفق')}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              <div className="font-bold text-[11px]">{t('2. ePOD Signature', '2. إثبات التسليم الإلكتروني (ePOD)')}</div>
              <div className="theme-muted font-mono mt-1 truncate">
                {proofBundle.epodRef || proofBundle.epodSignerName || t('Missing', 'غير مرفق')}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              <div className="font-bold text-[11px]">{t('3. Signed Waybill', '3. بوليصة الشحن الموقعة')}</div>
              <div className="theme-muted font-mono mt-1 truncate">
                {proofBundle.signedWaybillRef || proofBundle.signedWaybillUrl || t('Missing', 'غير مرفق')}
              </div>
            </div>
          </div>

          {mode === 'CARRIER' && (
            <form onSubmit={handleSaveProofBundle} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
              <input
                value={deliveryNoteRef}
                onChange={(e) => setDeliveryNoteRef(e.target.value)}
                placeholder={t('Delivery Note Ref (e.g. DN-2026-88)', 'رقم سند التسليم (DN-...)')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <input
                value={epodRef}
                onChange={(e) => setEpodRef(e.target.value)}
                placeholder={t('ePOD Ref / Code', 'رقم إثبات التسليم ePOD')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <input
                value={signedWaybillRef}
                onChange={(e) => setSignedWaybillRef(e.target.value)}
                placeholder={t('Signed Waybill Ref (WB-...)', 'رقم البوليصة الموقعة')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <input
                value={deliveryNoteUrl}
                onChange={(e) => setDeliveryNoteUrl(e.target.value)}
                placeholder={t('Delivery Note URL / Scan Ref', 'رابط أو مرجع صورة سند التسليم')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <input
                value={epodSignerName}
                onChange={(e) => setEpodSignerName(e.target.value)}
                placeholder={t('Receiver / Signer Full Name', 'اسم المستلم الموقّع')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <button
                type="submit"
                disabled={busy === 'proof'}
                className="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold py-2 px-3 cursor-pointer"
              >
                {busy === 'proof'
                  ? t('Saving...', 'جاري الحفظ...')
                  : t('Save Proof Bundle', 'حفظ حزمة الإثباتات')}
              </button>
            </form>
          )}
        </div>

        {/* 2. Official Road / Authority Vouchers (سند) */}
        <div className="rounded-2xl border theme-surface p-4 space-y-3">
          <div className="font-extrabold flex items-center gap-2">
            <Receipt className="w-4 h-4 text-amber-500" />
            <span>
              {t(
                'Receipt-Backed Official Road & Authority Expenses (سند رسمي)',
                'مصاريف الطريق والجهات الرسمية المدعومة بسند رسمي (سند)'
              )}
            </span>
          </div>

          {mode === 'CARRIER' && (
            <form onSubmit={handleAddVoucher} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pb-3 border-b border-[var(--border-subtle)]">
              <input
                required
                value={voucherNumber}
                onChange={(e) => setVoucherNumber(e.target.value)}
                placeholder={t('Official Voucher # (رقم السند) *', 'رقم السند الرسمي *')}
                className="theme-input rounded-xl px-2.5 py-2 font-mono"
              />
              <input
                required
                value={authorityName}
                onChange={(e) => setAuthorityName(e.target.value)}
                placeholder={t('Issuing Authority (الجهة الرسمية) *', 'الجهة المصدرة للسند *')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <select
                value={voucherCategory}
                onChange={(e) => setVoucherCategory(e.target.value as OfficialVoucherCategory)}
                className="theme-input rounded-xl px-2.5 py-2"
              >
                {(Object.keys(OFFICIAL_VOUCHER_CATEGORY_LABELS) as OfficialVoucherCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {t(OFFICIAL_VOUCHER_CATEGORY_LABELS[cat].en, OFFICIAL_VOUCHER_CATEGORY_LABELS[cat].ar)}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  type="number"
                  min={0.5}
                  step="any"
                  value={voucherAmount}
                  onChange={(e) => setVoucherAmount(e.target.value)}
                  placeholder={t('Amount *', 'المبلغ *')}
                  dir="ltr"
                  className="theme-input rounded-xl px-2.5 py-2 font-mono"
                />
                <select
                  value={voucherCurrency}
                  onChange={(e) => setVoucherCurrency(e.target.value as CurrencyCode)}
                  className="theme-input rounded-xl px-2 py-2 font-mono"
                >
                  {CURRENCY_CODES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={voucherAttachment}
                onChange={(e) => setVoucherAttachment(e.target.value)}
                placeholder={t('Receipt Photo / Scan URL', 'رابط صورة أو مسح السند')}
                className="theme-input rounded-xl px-2.5 py-2"
              />
              <button
                type="submit"
                disabled={busy === 'voucher'}
                className="rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold py-2 px-3 cursor-pointer"
              >
                {busy === 'voucher'
                  ? t('Submitting...', 'جاري الإرسال...')
                  : t('Attach Official Sanad (سند)', 'إضافة سند رسمي')}
              </button>
            </form>
          )}

          {loading ? (
            <div className="theme-muted">{t('Loading vouchers...', 'جاري تحميل السندات...')}</div>
          ) : vouchers.length === 0 ? (
            <div className="theme-muted">
              {t('No official road/authority vouchers attached yet.', 'لا توجد سندات مصاريف رسمية مرفقة حتى الآن.')}
            </div>
          ) : (
            <div className="space-y-2">
              {vouchers.map((v) => (
                <div
                  key={v.id}
                  className="rounded-xl border border-[var(--border-subtle)] p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold flex flex-wrap items-center gap-2">
                      <span className="font-mono text-amber-500" dir="ltr">
                        {v.voucherNumber}
                      </span>
                      <span>· {v.authorityName}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] border border-[var(--border-subtle)]">
                        {t(
                          OFFICIAL_VOUCHER_CATEGORY_LABELS[v.category]?.en || v.category,
                          OFFICIAL_VOUCHER_CATEGORY_LABELS[v.category]?.ar || v.category
                        )}
                      </span>
                    </div>
                    <div className="text-[11px] theme-muted">
                      {t('Submitted by', 'بواسطة')}: {v.submittedByName} · {v.status}
                      {v.receiptAttachmentUrl ? ` · ${v.receiptAttachmentUrl}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-extrabold text-sm text-amber-500" dir="ltr">
                      {formatMoney(v.amountUsdCents)}
                    </span>
                    {mode === 'SHIPPER' && v.status !== 'PAID' && (
                      <>
                        {v.status === 'PENDING_REVIEW' && (
                          <button
                            type="button"
                            disabled={busy === `VOUCHER-${v.id}`}
                            onClick={() => void handleSettleItem('VOUCHER', v.id, 'APPROVE')}
                            className="px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-400 font-bold cursor-pointer"
                          >
                            {t('Approve', 'اعتماد')}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy === `VOUCHER-${v.id}`}
                          onClick={() => void handleSettleItem('VOUCHER', v.id, 'PAY')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 font-extrabold cursor-pointer"
                        >
                          {t('Settle / Pay', 'تسديد')}
                        </button>
                        {v.status !== 'REJECTED' && (
                          <button
                            type="button"
                            disabled={busy === `VOUCHER-${v.id}`}
                            onClick={() => void handleSettleItem('VOUCHER', v.id, 'REJECT')}
                            className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-400 font-bold cursor-pointer"
                          >
                            {t('Reject', 'رفض')}
                          </button>
                        )}
                      </>
                    )}
                    {v.status === 'PAID' && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-bold text-[10px] inline-flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        {t('PAID', 'تم السداد')}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. Optional 24-Hour Standby Waiting Logs */}
        <div className="rounded-2xl border theme-surface p-4 space-y-3">
          <div className="font-extrabold flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-400" />
            <span>
              {t(
                '24-Hour Standby / Waiting Blocks (Loading, Unloading, Port, Border)',
                'سجل التوقف والمبيت لكل 24 ساعة (تحميل، تفريغ، ميناء، منفذ)'
              )}
            </span>
          </div>

          {mode === 'CARRIER' && (
            <form onSubmit={handleLogStandby} className="space-y-2.5 pb-3 border-b border-[var(--border-subtle)]">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <select
                  value={standbyStage}
                  onChange={(e) => setStandbyStage(e.target.value as StandbyLocationStage)}
                  className="theme-input rounded-xl px-2.5 py-2"
                >
                  {(Object.keys(STANDBY_STAGE_LABELS) as StandbyLocationStage[]).map((st) => (
                    <option key={st} value={st}>
                      {t(STANDBY_STAGE_LABELS[st].en, STANDBY_STAGE_LABELS[st].ar)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={waitingHours}
                  onChange={(e) => setWaitingHours(e.target.value)}
                  placeholder={t('Waiting Hours', 'ساعات الانتظار')}
                  dir="ltr"
                  className="theme-input rounded-xl px-2.5 py-2 font-mono"
                />
                <input
                  type="number"
                  min={0}
                  max={72}
                  value={graceHours}
                  onChange={(e) => setGraceHours(e.target.value)}
                  placeholder={t('Grace Hours', 'ساعات السماح')}
                  dir="ltr"
                  className="theme-input rounded-xl px-2.5 py-2 font-mono"
                />
                <input
                  type="number"
                  min={10}
                  step={5}
                  value={ratePer24h}
                  onChange={(e) => setRatePer24h(e.target.value)}
                  placeholder={t('USD / 24h', 'دولار / 24 ساعة')}
                  dir="ltr"
                  className="theme-input rounded-xl px-2.5 py-2 font-mono"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="theme-muted">
                  {t(liveStandbyPreview.breakdownEn, liveStandbyPreview.breakdownAr)} →{' '}
                  <strong className="font-mono text-amber-500">
                    {formatMoney(liveStandbyPreview.totalUsdCents)}
                  </strong>
                </span>
                <button
                  type="submit"
                  disabled={busy === 'standby'}
                  className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold cursor-pointer"
                >
                  {busy === 'standby'
                    ? t('Logging...', 'جاري التسجيل...')
                    : t('Log 24h Standby', 'تسجيل مبيت 24 ساعة')}
                </button>
              </div>
            </form>
          )}

          {standbyLogs.length === 0 ? (
            <div className="theme-muted">
              {t('No 24-hour standby logs recorded for this shipment.', 'لم يتم تسجيل ساعات توقف أو مبيت لهذه الشحنة.')}
            </div>
          ) : (
            <div className="space-y-2">
              {standbyLogs.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl border border-[var(--border-subtle)] p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-bold">
                      {t(
                        STANDBY_STAGE_LABELS[s.locationStage]?.en || s.locationStage,
                        STANDBY_STAGE_LABELS[s.locationStage]?.ar || s.locationStage
                      )}{' '}
                      · {s.waitingHours}h ({s.graceHours}h {t('grace', 'سماح')} → {s.billable24hBlocks} × 24h)
                    </div>
                    <div className="text-[11px] theme-muted">
                      ${s.ratePer24hUsd}/24h · {s.status}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-extrabold text-sm text-sky-400" dir="ltr">
                      {formatMoney(s.totalUsdCents)}
                    </span>
                    {mode === 'SHIPPER' && s.status !== 'PAID' && (
                      <>
                        {s.status === 'PENDING_REVIEW' && (
                          <button
                            type="button"
                            disabled={busy === `STANDBY-${s.id}`}
                            onClick={() => void handleSettleItem('STANDBY', s.id, 'APPROVE')}
                            className="px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-400 font-bold cursor-pointer"
                          >
                            {t('Approve', 'اعتماد')}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy === `STANDBY-${s.id}`}
                          onClick={() => void handleSettleItem('STANDBY', s.id, 'PAY')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 font-extrabold cursor-pointer"
                        >
                          {t('Settle / Pay', 'تسديد')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
