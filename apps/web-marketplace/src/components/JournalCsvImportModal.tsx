'use client';

/**
 * Trucker OS (trucker-ye.online) — CSV/XLSX Journal & Opening-Balance Import Wizard
 *
 * Strictly preserves Maker-Checker Separation of Duties (SoD):
 * 1. Parses .csv / .xlsx / .xls via SheetJS with formula-injection sanitization
 * 2. Preserves logistics dimensions (corridor_code, truck_id, shipment_id, tender_ref)
 * 3. Runs server-side Dry-Run validation via POST /api/v2/accounting/journals/validate
 * 4. Submits ONLY as DRAFT or PENDING_APPROVAL via POST /api/v2/accounting/journals/draft
 */

import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import {
  downloadJournalImportTemplate,
  parseJournalImportRows,
  type ParsedJournalImportResult,
} from '../lib/excelPdfToolkit';

interface JournalCsvImportModalProps {
  open: boolean;
  defaultMode?: 'JOURNAL_ENTRY' | 'OPENING_BALANCE';
  onClose: () => void;
  onImported?: () => void;
}

export function JournalCsvImportModal({
  open,
  defaultMode = 'JOURNAL_ENTRY',
  onClose,
  onImported,
}: JournalCsvImportModalProps) {
  const { t, formatMoney, authFetch } = useTrucker();
  const [mode, setMode] = useState<'JOURNAL_ENTRY' | 'OPENING_BALANCE'>(defaultMode);
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [descriptionEn, setDescriptionEn] = useState(
    defaultMode === 'OPENING_BALANCE' ? 'Opening Balance Import' : 'Imported Balanced Journal Entry'
  );
  const [descriptionAr, setDescriptionAr] = useState(
    defaultMode === 'OPENING_BALANCE' ? 'استيراد الأرصدة الافتتاحية' : 'استيراد قيد يومية متوازن'
  );
  const [parsed, setParsed] = useState<ParsedJournalImportResult | null>(null);
  const [dryRunResult, setDryRunResult] = useState<{
    ok: boolean;
    message: string;
    errors?: string[];
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitBanner, setSubmitBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  if (!open) return null;

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setDryRunResult(null);
    setSubmitBanner(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setParsed({ lines: [], errors: ['Empty workbook: no sheets found.'], totalDebitCents: 0, totalCreditCents: 0, isBalanced: false });
        return;
      }
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
      setParsed(parseJournalImportRows(rawRows));
    } catch (err) {
      setParsed({
        lines: [],
        errors: [err instanceof Error ? err.message : 'Failed to parse spreadsheet file.'],
        totalDebitCents: 0,
        totalCreditCents: 0,
        isBalanced: false,
      });
    }
  };

  const handleDryRun = async () => {
    if (!parsed || parsed.lines.length < 2) return;
    setSubmitting(true);
    setDryRunResult(null);
    try {
      const res = await authFetch('/v2/accounting/journals/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: parsed.lines.map((ln) => ({
            account_code: ln.account_code,
            debit_cents: ln.debit_cents,
            credit_cents: ln.credit_cents,
            memo: ln.memo,
            corridor_code: ln.corridor_code,
            truck_id: ln.truck_id,
            shipment_id: ln.shipment_id,
            tender_ref: ln.tender_ref,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.is_balanced) {
        setDryRunResult({
          ok: true,
          message: t(
            `Dry-run passed: ${data.line_count} balanced lines (${formatMoney(data.total_debit_cents)}). Ready for SoD Draft/Approval submission.`,
            `نجح التحقق التجريبي: ${data.line_count} سطر متوازن (${formatMoney(data.total_debit_cents)}). جاهز للإرسال كمسودة أو للاعتماد.`
          ),
        });
      } else {
        setDryRunResult({
          ok: false,
          message: data.detail || t('Dry-run validation failed.', 'فشل التحقق التجريبي.'),
          errors: Array.isArray(data.errors) ? data.errors : undefined,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (autoSubmit: boolean) => {
    if (!parsed || !dryRunResult?.ok) return;
    setSubmitting(true);
    setSubmitBanner(null);
    try {
      const idempotencyKey = `csv-import:${mode.toLowerCase()}:${entryDate}:${Date.now()}`;
      const res = await authFetch('/v2/accounting/journals/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          reference_type: mode === 'OPENING_BALANCE' ? 'OPENING_BALANCE' : 'MANUAL_JOURNAL',
          description_en: descriptionEn.trim() || 'Imported Journal Entry',
          description_ar: descriptionAr.trim() || 'قيد محاسبي مستورد',
          entry_date: entryDate,
          auto_submit: autoSubmit,
          lines: parsed.lines.map((ln) => ({
            account_code: ln.account_code,
            debit_cents: ln.debit_cents,
            credit_cents: ln.credit_cents,
            memo: ln.memo,
            corridor_code: ln.corridor_code,
            truck_id: ln.truck_id,
            shipment_id: ln.shipment_id,
            tender_ref: ln.tender_ref,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitBanner({
          kind: 'err',
          text: data.detail || t('Failed to create journal draft.', 'تعذر إنشاء مسودة القيد.'),
        });
        return;
      }
      setSubmitBanner({
        kind: 'ok',
        text: autoSubmit
          ? t(
              `Submitted ${data.entry_number || 'draft'} to PENDING_APPROVAL (Maker-Checker SoD enforced).`,
              `تم إرسال ${data.entry_number || 'المسودة'} إلى قائمة الاعتماد (مع تطبيق الرقابة الثنائية).`
            )
          : t(
              `Saved ${data.entry_number || 'draft'} as DRAFT. Submit for controller approval when ready.`,
              `تم حفظ ${data.entry_number || 'المسودة'} كمسودة قيد.`
            ),
      });
      onImported?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="theme-card w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-amber-500/30 bg-[#0F172A] p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-amber-400" />
              {t('CSV / XLSX Journal & Opening-Balance Import Wizard', 'معالج استيراد القيود والأرصدة الافتتاحية (CSV / XLSX)')}
            </h3>
            <p className="text-xs theme-muted mt-0.5">
              {t(
                'Dry-run validated against US GAAP COA & logistics dimensions. Always enters DRAFT / PENDING_APPROVAL (Maker-Checker SoD intact).',
                'يتحقق مسبقاً من توازن القيد ودليل الحسابات والأبعاد اللوجستية. يُحفظ كمسودة أو يُرفع للاعتماد فقط (الرقابة الثنائية محفوظة).'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 p-1.5 theme-muted hover:text-amber-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode & Templates */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(['JOURNAL_ENTRY', 'OPENING_BALANCE'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setDescriptionEn(m === 'OPENING_BALANCE' ? 'Opening Balance Import' : 'Imported Balanced Journal Entry');
                  setDescriptionAr(m === 'OPENING_BALANCE' ? 'استيراد الأرصدة الافتتاحية' : 'استيراد قيد يومية متوازن');
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                  mode === m
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-950/60 border border-[var(--border-subtle)] theme-muted hover:text-amber-300'
                }`}
              >
                {m === 'OPENING_BALANCE'
                  ? t('Opening Balance Wizard', 'معالج الأرصدة الافتتاحية')
                  : t('Standard Journal Import', 'استيراد قيد يومية')}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadJournalImportTemplate('xlsx', mode)}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-500/30 bg-slate-950/60 px-2.5 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/10 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> {t('XLSX Template', 'قالب XLSX')}
            </button>
            <button
              type="button"
              onClick={() => downloadJournalImportTemplate('csv', mode)}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 px-2.5 py-1.5 text-xs font-bold theme-muted hover:text-amber-300 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> {t('CSV Template', 'قالب CSV')}
            </button>
          </div>
        </div>

        {/* Metadata Inputs */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-bold theme-muted mb-1">{t('Entry Date', 'تاريخ القيد')}</label>
            <input
              type="date"
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              className="theme-input rounded-xl px-3 py-2 text-xs w-full"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold theme-muted mb-1">{t('Description (EN)', 'البيان (EN)')}</label>
            <input
              value={descriptionEn}
              onChange={(e) => setDescriptionEn(e.target.value)}
              className="theme-input rounded-xl px-3 py-2 text-xs w-full"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold theme-muted mb-1">{t('Description (AR)', 'البيان (AR)')}</label>
            <input
              value={descriptionAr}
              onChange={(e) => setDescriptionAr(e.target.value)}
              className="theme-input rounded-xl px-3 py-2 text-xs w-full"
            />
          </div>
        </div>

        {/* File Dropzone */}
        <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-amber-500/40 bg-slate-950/60 p-5 cursor-pointer hover:border-amber-400">
          <Upload className="w-5 h-5 text-amber-400" />
          <span className="text-xs font-bold text-[var(--text-primary)]">
            {t('Upload .xlsx, .xls, or .csv file (account_code, debit_usd, credit_usd, memo, corridor_code, truck_id, shipment_id, tender_ref)', 'ارفع ملف .xlsx أو .xls أو .csv مع الأعمدة والأبعاد اللوجستية')}
          </span>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
          />
        </label>

        {/* Parse Preview */}
        {parsed && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 px-3.5 py-2.5 text-xs">
              <span className="font-bold text-[var(--text-primary)]">
                {t(`Parsed ${parsed.lines.length} lines`, `تمت قراءة ${parsed.lines.length} سطر`)} · DR:{' '}
                <strong className="font-mono text-emerald-400">{formatMoney(parsed.totalDebitCents)}</strong> · CR:{' '}
                <strong className="font-mono text-amber-300">{formatMoney(parsed.totalCreditCents)}</strong>
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold border ${
                  parsed.isBalanced && parsed.errors.length === 0
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                }`}
              >
                {parsed.isBalanced && parsed.errors.length === 0
                  ? t('Local Check: Balanced', 'التحقق المحلي: متوازن')
                  : t('Validation Errors Found', 'توجد أخطاء تحقق')}
              </span>
            </div>

            {parsed.errors.length > 0 && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-300 space-y-1">
                {parsed.errors.map((err, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{err}</span>
                  </div>
                ))}
              </div>
            )}

            {parsed.lines.length > 0 && (
              <div className="max-h-52 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-slate-950/60">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-950/80 theme-muted border-b border-white/10">
                    <tr>
                      <th className="px-3 py-2 text-start">GL</th>
                      <th className="px-3 py-2 text-end">Debit</th>
                      <th className="px-3 py-2 text-end">Credit</th>
                      <th className="px-3 py-2 text-start">Memo</th>
                      <th className="px-3 py-2 text-start">Logistics Dims</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {parsed.lines.map((ln) => (
                      <tr key={`${ln.rowNumber}-${ln.account_code}`}>
                        <td className="px-3 py-1.5 font-mono font-bold text-amber-300">{ln.account_code}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{ln.debit_cents > 0 ? formatMoney(ln.debit_cents) : '—'}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{ln.credit_cents > 0 ? formatMoney(ln.credit_cents) : '—'}</td>
                        <td className="px-3 py-1.5 theme-muted">{ln.memo || '—'}</td>
                        <td className="px-3 py-1.5 font-mono text-[11px] theme-muted">
                          {[ln.corridor_code, ln.tender_ref, ln.truck_id?.slice(0, 8), ln.shipment_id?.slice(0, 8)]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {dryRunResult && (
          <div
            className={`rounded-xl border p-3 text-xs font-semibold flex items-start gap-2 ${
              dryRunResult.ok
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            {dryRunResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
            <div>
              <div>{dryRunResult.message}</div>
              {dryRunResult.errors && dryRunResult.errors.length > 0 && (
                <ul className="mt-1 list-disc ps-4 font-normal">
                  {dryRunResult.errors.map((e, idx) => (
                    <li key={idx}>{e}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {submitBanner && (
          <div
            className={`rounded-xl border p-3 text-xs font-semibold ${
              submitBanner.kind === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            {submitBanner.text}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            disabled={submitting || !parsed || parsed.errors.length > 0 || !parsed.isBalanced}
            onClick={() => void handleDryRun()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {t('1. Dry-Run Validate', '1. تحقق تجريبي')}
          </button>
          <button
            type="button"
            disabled={submitting || !dryRunResult?.ok}
            onClick={() => void handleSubmit(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] hover:border-amber-500/40 disabled:opacity-40 cursor-pointer"
          >
            {t('2a. Save as DRAFT', '2أ. حفظ كمسودة')}
          </button>
          <button
            type="button"
            disabled={submitting || !dryRunResult?.ok}
            onClick={() => void handleSubmit(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
          >
            {t('2b. Submit for SoD Approval', '2ب. رفع للاعتماد (SoD)')}
          </button>
        </div>
      </div>
    </div>
  );
}
