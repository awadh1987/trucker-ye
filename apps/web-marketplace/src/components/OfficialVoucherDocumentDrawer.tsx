'use client';

/**
 * Trucker OS (trucker-ye.online) — Official Printable Bilingual Voucher & Balanced Voucher Grid Drawer.
 *
 * Ported from OxenGL `OfficialVoucherDocument.tsx` + `BalancedVoucherGrid.tsx` into the
 * Trucker OS obsidian/amber design system (`bg-slate-950`, `bg-slate-900`, `border-amber-500/30`).
 * Strictly enforces:
 * - Zero commingling between GL 1010 Escrow Trust Cash and GL 1000 Operating Cash
 * - Real-time mathematical balance lock: SUM(debit_cents) == SUM(credit_cents) > 0
 * - Gapless tenant-scoped voucher numbering (`ESC-YYYY-NNNNNN` / `OPX-YYYY-NNNNNN` / `JV-YYYY-NNNNNN`)
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Lock,
  Plus,
  Printer,
  Scale,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import type { VoucherJournalRecord } from './UnifiedAccountingWorkspace';

export type VoucherCashScope = 'ESCROW_1010' | 'OPERATING_1000' | 'GENERAL';

export interface BalancedVoucherDraftLine {
  account_code: string;
  account_name_en: string;
  account_name_ar: string;
  memo: string;
  debit_usd: string;
  credit_usd: string;
}

export interface BalancedVoucherValidation {
  totalDebitCents: number;
  totalCreditCents: number;
  discrepancyCents: number;
  isBalanced: boolean;
  hasCommingling1010And1000: boolean;
  cashScope: VoucherCashScope;
  canPost: boolean;
}

const VOUCHER_ACCOUNTS: Array<{ code: string; nameEn: string; nameAr: string }> = [
  { code: '1010', nameEn: 'Escrow Trust Cash (Restricted)', nameAr: 'نقد الضمان المقيد (1010)' },
  { code: '1000', nameEn: 'Operating Cash & Bank', nameAr: 'النقد والبنك التشغيلي (1000)' },
  { code: '1100', nameEn: 'Accounts Receivable (AR)', nameAr: 'الذمم المدينة (1100)' },
  { code: '1150', nameEn: 'Fuel Advances Receivable', nameAr: 'سلف الوقود المستحقة (1150)' },
  { code: '2000', nameEn: 'Carrier Payables (AP)', nameAr: 'ذمم الناقلين الدائنة (2000)' },
  { code: '2100', nameEn: 'Shipper Escrow Liability', nameAr: 'التزامات ضمان الشاحنين (2100)' },
  { code: '2200', nameEn: 'VAT & Customs Payable', nameAr: 'ضريبة القيمة المضافة والجمارك (2200)' },
  { code: '4020', nameEn: 'Freight Commission Revenue', nameAr: 'إيراد عمولات الشحن (4020)' },
  { code: '4030', nameEn: 'QuickPay Fee Revenue', nameAr: 'إيراد رسوم السداد السريع (4030)' },
  { code: '5010', nameEn: 'Carrier Linehaul Cost', nameAr: 'تكلفة النقل للناقلين (5010)' },
  { code: '6100', nameEn: 'Payment Gateway & Ops Expense', nameAr: 'مصروفات بوابات الدفع والتشغيل (6100)' },
];

export function usdInputToCents(raw: string | number | undefined): number {
  if (raw === undefined || raw === null) return 0;
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100);
}

export function classifyVoucherCashScope(
  lines: ReadonlyArray<{ account_code?: string; accountCode?: string }>
): VoucherCashScope {
  const codes = new Set(
    lines
      .map((ln) => String(ln.account_code ?? ln.accountCode ?? '').trim())
      .filter(Boolean)
  );
  if (codes.has('1010') && !codes.has('1000')) return 'ESCROW_1010';
  if (codes.has('1000') && !codes.has('1010')) return 'OPERATING_1000';
  return 'GENERAL';
}

export function validateBalancedVoucherLines(
  lines: ReadonlyArray<Pick<BalancedVoucherDraftLine, 'account_code' | 'debit_usd' | 'credit_usd'>>
): BalancedVoucherValidation {
  let totalDebitCents = 0;
  let totalCreditCents = 0;
  const codes = new Set<string>();

  for (const line of lines) {
    const code = String(line.account_code || '').trim();
    if (code) codes.add(code);
    totalDebitCents += usdInputToCents(line.debit_usd);
    totalCreditCents += usdInputToCents(line.credit_usd);
  }

  const discrepancyCents = Math.abs(totalDebitCents - totalCreditCents);
  const isBalanced = totalDebitCents > 0 && discrepancyCents === 0;
  const hasCommingling1010And1000 = codes.has('1010') && codes.has('1000');
  const cashScope = classifyVoucherCashScope(lines);

  return {
    totalDebitCents,
    totalCreditCents,
    discrepancyCents,
    isBalanced,
    hasCommingling1010And1000,
    cashScope,
    canPost: lines.length >= 2 && isBalanced && !hasCommingling1010And1000,
  };
}

export function formatUsdCentsInWords(cents: number): { en: string; ar: string } {
  const safe = Math.max(0, Math.round(cents));
  const dollars = Math.floor(safe / 100);
  const remCents = safe % 100;
  const formatted = dollars.toLocaleString('en-US');
  const centsStr = String(remCents).padStart(2, '0');
  return {
    en: `USD ${formatted} and ${centsStr}/100 only`,
    ar: `مبلغ ${formatted} دولار أمريكي و ${centsStr}/100 سنت فقط لا غير`,
  };
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function printOfficialVoucherHtml(voucher: VoucherJournalRecord, locale: 'en' | 'ar'): void {
  if (typeof window === 'undefined') return;
  const isAr = locale === 'ar';
  const scope = classifyVoucherCashScope(voucher.lines || []);
  const amountWords = formatUsdCentsInWords(voucher.totalDebitCents);
  const rowsHtml = (voucher.lines || [])
    .map(
      (ln, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(ln.accountCode)}</strong> ${escapeHtml(isAr ? ln.accountNameAr : ln.accountNameEn)}</td>
        <td>${escapeHtml((isAr ? ln.memoAr : ln.memoEn) || '—')}</td>
        <td style="text-align:right;font-family:monospace;">$${(ln.debitCents / 100).toFixed(2)}</td>
        <td style="text-align:right;font-family:monospace;">$${(ln.creditCents / 100).toFixed(2)}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(voucher.entryNumber)} — Trucker OS Official Voucher</title>
  <style>
    body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; color: #0f172a; margin: 24px; }
    .header { display: flex; justify-content: space-between; border-bottom: 3px solid #f59e0b; padding-bottom: 12px; margin-bottom: 16px; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; border: 1px solid #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 10px; }
    th { background: #0f172a; color: #f8fafc; }
    .words { margin-top: 12px; padding: 10px; border: 1px solid #f59e0b; background: #fffbeb; font-size: 12px; }
    .sigs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 24px; }
    .sig { border: 1px dashed #64748b; padding: 10px; min-height: 68px; text-align: center; font-size: 11px; }
    @media print { body { margin: 10mm; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h2 style="margin:0;">Trucker OS — ${isAr ? 'سند قيد مالي رسمي' : 'Official Journal Voucher'}</h2>
      <div style="font-size:11px;color:#475569;">${escapeHtml(scope === 'ESCROW_1010' ? 'GL 1010 Escrow Trust Cash (Restricted)' : scope === 'OPERATING_1000' ? 'GL 1000 Operating Cash' : 'General Ledger Journal')}</div>
    </div>
    <div style="text-align:${isAr ? 'left' : 'right'};">
      <div style="font-family:monospace;font-size:16px;font-weight:800;">${escapeHtml(voucher.entryNumber)}</div>
      <div style="font-size:11px;">${escapeHtml((voucher.postedAt || '').slice(0, 10))} · <span class="badge">${escapeHtml(voucher.status || 'POSTED')}</span></div>
    </div>
  </div>
  <p style="font-size:13px;"><strong>${isAr ? 'البيان:' : 'Description:'}</strong> ${escapeHtml(isAr ? voucher.descriptionAr : voucher.descriptionEn)}</p>
  <table>
    <thead><tr><th>#</th><th>${isAr ? 'الحساب' : 'GL Account'}</th><th>${isAr ? 'البيان' : 'Memo'}</th><th>${isAr ? 'مدين' : 'Debit (USD)'}</th><th>${isAr ? 'دائن' : 'Credit (USD)'}</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot><tr><th colspan="3" style="text-align:right;">${isAr ? 'الإجمالي المتوازن' : 'Balanced Total (DR == CR)'}</th><th style="text-align:right;font-family:monospace;">$${(voucher.totalDebitCents / 100).toFixed(2)}</th><th style="text-align:right;font-family:monospace;">$${(voucher.totalCreditCents / 100).toFixed(2)}</th></tr></tfoot>
  </table>
  <div class="words"><strong>${isAr ? 'التفقيط:' : 'Amount in Words:'}</strong> ${escapeHtml(isAr ? amountWords.ar : amountWords.en)}</div>
  <div class="sigs">
    <div class="sig"><strong>${isAr ? '1. إعداد المحاسب' : '1. Prepared By'}</strong><br/><br/>______________</div>
    <div class="sig"><strong>${isAr ? '2. مراجعة وتدقيق' : '2. Reviewed By'}</strong><br/><br/>______________</div>
    <div class="sig"><strong>${isAr ? '3. المستفيد / الطرف المقابل' : '3. Beneficiary'}</strong><br/><br/>______________</div>
    <div class="sig"><strong>${isAr ? '4. اعتماد المراقب / CEO' : '4. Controller / CEO'}</strong><br/><br/>______________</div>
  </div>
  <script>window.addEventListener('load', () => { setTimeout(() => window.print(), 200); });</script>
</body>
</html>`;

  // FE-001: Print via hidden iframe (avoids popup blockers & window.open/document.write)
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.srcdoc = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  document.body.appendChild(iframe);
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        iframe.remove();
      }, 1000);
    }
  };
}

export function OfficialVoucherDocument({
  voucher,
  locale,
}: {
  voucher: VoucherJournalRecord;
  locale: 'en' | 'ar';
}) {
  const isAr = locale === 'ar';
  const scope = classifyVoucherCashScope(voucher.lines || []);
  const words = formatUsdCentsInWords(voucher.totalDebitCents);
  const statusUpper = (voucher.status || 'POSTED').toUpperCase();

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="rounded-2xl border border-amber-500/35 bg-slate-950 p-5 text-slate-100 space-y-4 shadow-xl"
    >
      {/* Official Bilingual Letterhead */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-500/30 pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-0.5 text-[10px] font-extrabold text-amber-300">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {isAr
                ? 'سند مالي رسمي — Trucker OS'
                : 'OFFICIAL BILINGUAL VOUCHER — Trucker OS'}
            </span>
          </div>
          <h3 className="text-base font-extrabold text-slate-100">
            {isAr ? voucher.descriptionAr : voucher.descriptionEn}
          </h3>
          <p className="text-[11px] font-mono text-slate-400">
            {voucher.referenceType} · {(voucher.postedAt || '').slice(0, 10)}
          </p>
        </div>

        <div className="text-end space-y-1">
          <div className="font-mono text-lg font-extrabold text-amber-400" dir="ltr">
            {voucher.entryNumber}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {scope === 'ESCROW_1010' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-300">
                <Lock className="w-3 h-3" /> 1010 ESCROW TRUST
              </span>
            )}
            {scope === 'OPERATING_1000' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-300">
                1000 OPERATING CASH
              </span>
            )}
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold border ${
                statusUpper === 'REVERSED'
                  ? 'border-rose-500/40 bg-rose-950/60 text-rose-300'
                  : 'border-emerald-500/40 bg-emerald-950/60 text-emerald-300'
              }`}
            >
              {statusUpper}
            </span>
          </div>
        </div>
      </div>

      {/* Amount & Bilingual Tafqeet */}
      <div className="rounded-xl border border-amber-500/30 bg-slate-900/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase text-amber-300">
            {isAr ? 'إجمالي قيمة السند (متوازن)' : 'Voucher Total (DR == CR)'}
          </div>
          <div className="text-2xl font-mono font-extrabold text-emerald-400" dir="ltr">
            ${(voucher.totalDebitCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>
        <div className="max-w-md text-xs text-slate-300 space-y-0.5">
          <div className="font-bold text-amber-200">{isAr ? words.ar : words.en}</div>
          <div className="text-[10px] text-slate-400 font-mono">{isAr ? words.en : words.ar}</div>
        </div>
      </div>

      {/* Double-Entry Journal Lines */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="min-w-full text-xs">
          <thead className="border-b border-slate-800 bg-slate-950 text-amber-300">
            <tr>
              <th className="px-3 py-2 text-start">#</th>
              <th className="px-3 py-2 text-start">{isAr ? 'الحساب المالي' : 'GL Account'}</th>
              <th className="px-3 py-2 text-start">{isAr ? 'البيان' : 'Memo'}</th>
              <th className="px-3 py-2 text-end">{isAr ? 'مدين' : 'Debit'}</th>
              <th className="px-3 py-2 text-end">{isAr ? 'دائن' : 'Credit'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {(voucher.lines || []).map((ln, idx) => (
              <tr key={`${voucher.id}-${ln.accountCode}-${idx}`}>
                <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                <td className="px-3 py-2">
                  <span className="font-mono font-bold text-amber-400 me-1.5">{ln.accountCode}</span>
                  <span className="text-slate-100">{isAr ? ln.accountNameAr : ln.accountNameEn}</span>
                </td>
                <td className="px-3 py-2 text-slate-400">{(isAr ? ln.memoAr : ln.memoEn) || '—'}</td>
                <td className="px-3 py-2 text-end font-mono font-bold text-emerald-300" dir="ltr">
                  {ln.debitCents > 0 ? `$${(ln.debitCents / 100).toFixed(2)}` : '—'}
                </td>
                <td className="px-3 py-2 text-end font-mono font-bold text-amber-300" dir="ltr">
                  {ln.creditCents > 0 ? `$${(ln.creditCents / 100).toFixed(2)}` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 4-Block Official Approval Signatures */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-[11px]">
        {[
          { en: '1. Prepared By', ar: '1. إعداد المحاسب', roleEn: 'Accountant', roleAr: 'محاسب' },
          { en: '2. Reviewed By', ar: '2. مراجعة وتدقيق', roleEn: 'Auditor / Finance', roleAr: 'تدقيق مالي' },
          { en: '3. Received By', ar: '3. المستلم / المستفيد', roleEn: 'Counterparty', roleAr: 'الطرف المقابل' },
          { en: '4. Approved By', ar: '4. اعتماد المدير التنفيذي', roleEn: 'Controller / CEO', roleAr: 'المراقب / CEO' },
        ].map((block) => (
          <div
            key={block.en}
            className="rounded-xl border border-amber-500/25 bg-slate-900/70 p-3 space-y-2"
          >
            <div className="font-extrabold text-amber-300 text-[10px]">{isAr ? block.ar : block.en}</div>
            <div className="text-[10px] text-slate-400">{isAr ? block.roleAr : block.roleEn}</div>
            <div className="border-t border-dashed border-slate-700 pt-1.5 text-[10px] font-mono text-emerald-400">
              {statusUpper === 'POSTED' ? (isAr ? 'مُوثّق بالنظام' : 'System Verified') : '________'}
            </div>
          </div>
        ))}
      </div>

      {/* Print Button */}
      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={() => printOfficialVoucherHtml(voucher, locale)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>{isAr ? 'طباعة السند الرسمي / PDF' : 'Print Official Voucher / PDF'}</span>
        </button>
      </div>
    </div>
  );
}

export interface OfficialVoucherDocumentDrawerProps {
  open: boolean;
  mode: 'COMPOSE' | 'VIEW';
  voucher?: VoucherJournalRecord | null;
  onClose: () => void;
  onVoucherPosted?: (voucher: VoucherJournalRecord) => void;
}

export function OfficialVoucherDocumentDrawer({
  open,
  mode,
  voucher,
  onClose,
  onVoucherPosted,
}: OfficialVoucherDocumentDrawerProps) {
  const { locale, isAr, t, authFetch, user } = useTrucker();
  const [activeMode, setActiveMode] = useState<'COMPOSE' | 'VIEW'>(mode);
  const [displayedVoucher, setDisplayedVoucher] = useState<VoucherJournalRecord | null>(voucher || null);
  const [journalScope, setJournalScope] = useState<VoucherCashScope>('ESCROW_1010');
  const [descriptionEn, setDescriptionEn] = useState('Escrow trust deposit receipt (GL 1010)');
  const [descriptionAr, setDescriptionAr] = useState('سند قبض وديعة ضمان الشحنة (1010)');
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceCode, setReferenceCode] = useState('');
  const [nextSeqPreview, setNextSeqPreview] = useState<string>('ESC-2026-000001');
  const [lines, setLines] = useState<BalancedVoucherDraftLine[]>([
    {
      account_code: '1010',
      account_name_en: 'Escrow Trust Cash (Restricted)',
      account_name_ar: 'نقد الضمان المقيد (1010)',
      memo: 'Shipper escrow deposit receipt',
      debit_usd: '1000.00',
      credit_usd: '',
    },
    {
      account_code: '2100',
      account_name_en: 'Shipper Escrow Liability',
      account_name_ar: 'التزامات ضمان الشاحنين (2100)',
      memo: 'Deferred escrow obligation',
      debit_usd: '',
      credit_usd: '1000.00',
    },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveMode(mode);
    setDisplayedVoucher(voucher || null);
    setError(null);
  }, [mode, voucher, open]);

  const loadSequencePreview = useCallback(
    async (scope: VoucherCashScope) => {
      const docType = scope === 'ESCROW_1010' ? 'ESC' : scope === 'OPERATING_1000' ? 'OPX' : 'JV';
      try {
        const res = await authFetch(
          `/v2/accounting/vouchers/sequence/preview?doc_type=${encodeURIComponent(docType)}`
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.next_voucher_number) {
            setNextSeqPreview(String(data.next_voucher_number));
          }
        }
      } catch {
        // Non-blocking preview
      }
    },
    [authFetch]
  );

  useEffect(() => {
    if (open && activeMode === 'COMPOSE') {
      void loadSequencePreview(journalScope);
    }
  }, [open, activeMode, journalScope, loadSequencePreview]);

  const validation = useMemo(() => validateBalancedVoucherLines(lines), [lines]);

  const applyEscrowPreset = () => {
    setJournalScope('ESCROW_1010');
    setDescriptionEn('Escrow trust deposit receipt (GL 1010)');
    setDescriptionAr('سند قبض وديعة ضمان الشحنة (1010)');
    setLines([
      {
        account_code: '1010',
        account_name_en: 'Escrow Trust Cash (Restricted)',
        account_name_ar: 'نقد الضمان المقيد (1010)',
        memo: 'Escrow trust deposit',
        debit_usd: '1500.00',
        credit_usd: '',
      },
      {
        account_code: '2100',
        account_name_en: 'Shipper Escrow Liability',
        account_name_ar: 'التزامات ضمان الشاحنين (2100)',
        memo: 'Shipper escrow liability',
        debit_usd: '',
        credit_usd: '1500.00',
      },
    ]);
  };

  const applyOperatingPreset = () => {
    setJournalScope('OPERATING_1000');
    setDescriptionEn('Carrier operating payout settlement (GL 1000)');
    setDescriptionAr('سند صرف تسوية تشغيلية للناقل (1000)');
    setLines([
      {
        account_code: '2000',
        account_name_en: 'Carrier Payables (AP)',
        account_name_ar: 'ذمم الناقلين الدائنة (2000)',
        memo: 'Carrier freight payable clearance',
        debit_usd: '850.00',
        credit_usd: '',
      },
      {
        account_code: '1000',
        account_name_en: 'Operating Cash & Bank',
        account_name_ar: 'النقد والبنك التشغيلي (1000)',
        memo: 'Operating bank disbursement',
        debit_usd: '',
        credit_usd: '850.00',
      },
    ]);
  };

  const handleUpdateLine = (idx: number, field: keyof BalancedVoucherDraftLine, value: string) => {
    setLines((prev) =>
      prev.map((ln, i) => {
        if (i !== idx) return ln;
        const next = { ...ln, [field]: value };
        if (field === 'account_code') {
          const matched = VOUCHER_ACCOUNTS.find((a) => a.code === value);
          if (matched) {
            next.account_name_en = matched.nameEn;
            next.account_name_ar = matched.nameAr;
          }
        }
        if (field === 'debit_usd' && usdInputToCents(value) > 0) next.credit_usd = '';
        if (field === 'credit_usd' && usdInputToCents(value) > 0) next.debit_usd = '';
        return next;
      })
    );
  };

  const handlePost = async () => {
    if (!validation.canPost) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        journal_scope: journalScope,
        description_en: descriptionEn.trim(),
        description_ar: descriptionAr.trim() || descriptionEn.trim(),
        entry_date: entryDate,
        currency_code: 'USD',
        reference_code: referenceCode.trim() || undefined,
        lines: lines.map((ln) => ({
          account_code: ln.account_code,
          debit_cents: usdInputToCents(ln.debit_usd),
          credit_cents: usdInputToCents(ln.credit_usd),
          memo: ln.memo.trim() || undefined,
        })),
      };
      const res = await authFetch('/v2/accounting/vouchers/balanced', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || t('Voucher posting rejected by ledger guard.', 'تم رفض ترحيل السند.'));
        return;
      }
      const mapped: VoucherJournalRecord = {
        id: data.id,
        entryNumber: data.entry_number,
        referenceType: data.reference_type,
        referenceId: data.reference_id,
        descriptionEn: data.description_en,
        descriptionAr: data.description_ar,
        status: data.status,
        totalDebitCents: data.total_debit_cents,
        totalCreditCents: data.total_credit_cents,
        postedAt: data.posted_at,
        isBalanced: Boolean(data.is_balanced ?? true),
        postedByName: user?.full_name_en || user?.email || 'Accounting Operator',
        postedByRole: user?.role || 'ACCOUNTANT',
        lines: (data.lines || []).map((ln: Record<string, unknown>) => ({
          accountCode: String(ln.account_code || ''),
          accountNameEn: String(ln.account_name_en || ''),
          accountNameAr: String(ln.account_name_ar || ''),
          debitCents: Number(ln.debit_cents || 0),
          creditCents: Number(ln.credit_cents || 0),
          memoEn: String(ln.memo || ''),
          memoAr: String(ln.memo || ''),
        })),
      };
      setDisplayedVoucher(mapped);
      setActiveMode('VIEW');
      onVoucherPosted?.(mapped);
    } catch {
      setError(t('Network error posting balanced voucher.', 'خطأ اتصال أثناء ترحيل السند.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-950/80 backdrop-blur-sm flex items-center justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="h-full w-full max-w-4xl overflow-y-auto border-s border-amber-500/30 bg-slate-950 p-5 text-slate-100 shadow-2xl space-y-5"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/25 pb-3">
          <div className="flex items-center gap-2.5">
            <Scale className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-extrabold text-slate-100">
                {activeMode === 'COMPOSE'
                  ? t('Balanced Voucher Grid (1010 Escrow / 1000 Operating)', 'مصفوفة السندات المتوازنة (1010 الضمان / 1000 التشغيلي)')
                  : t('Official Printable Bilingual Voucher', 'السند المالي الرسمي القابل للطباعة')}
              </h2>
              <p className="text-[11px] text-slate-400 font-mono">
                {activeMode === 'COMPOSE'
                  ? `NEXT SEQ: ${nextSeqPreview} · Σ DR == Σ CR · 1010 ≠ 1000`
                  : displayedVoucher?.entryNumber || ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {displayedVoucher && (
              <button
                type="button"
                onClick={() => setActiveMode(activeMode === 'COMPOSE' ? 'VIEW' : 'COMPOSE')}
                className="rounded-lg border border-amber-500/35 bg-slate-900 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
              >
                {activeMode === 'COMPOSE'
                  ? t('View Official Voucher', 'عرض السند الرسمي')
                  : t('New Balanced Voucher', 'سند متوازن جديد')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close', 'إغلاق')}
              className="rounded-lg border border-slate-700 bg-slate-900 p-2 text-slate-300 hover:border-amber-500/40 hover:text-amber-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {activeMode === 'VIEW' && displayedVoucher ? (
          <OfficialVoucherDocument voucher={displayedVoucher} locale={locale} />
        ) : (
          <div className="space-y-4">
            {/* Scope Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-slate-900/70 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={applyEscrowPreset}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold cursor-pointer ${
                    journalScope === 'ESCROW_1010'
                      ? 'bg-amber-500 text-slate-950'
                      : 'border border-amber-500/30 bg-slate-950 text-amber-300'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{t('1010 Escrow Trust Preset', 'قالب الضمان 1010')}</span>
                </button>
                <button
                  type="button"
                  onClick={applyOperatingPreset}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold cursor-pointer ${
                    journalScope === 'OPERATING_1000'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'border border-emerald-500/30 bg-slate-950 text-emerald-300'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('1000 Operating Cash Preset', 'قالب التشغيلي 1000')}</span>
                </button>
              </div>
              <span className="font-mono text-[11px] font-bold text-amber-300">{nextSeqPreview}</span>
            </div>

            {/* Meta Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-bold text-slate-300">{t('Posting Date', 'تاريخ القيد')}</label>
                <input
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block mb-1 font-bold text-slate-300">{t('Reference Code', 'المرجع')}</label>
                <input
                  type="text"
                  value={referenceCode}
                  onChange={(e) => setReferenceCode(e.target.value)}
                  placeholder="REF-2026-01"
                  className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block mb-1 font-bold text-slate-300">{t('Description (EN)', 'البيان (EN)')}</label>
                <input
                  type="text"
                  value={descriptionEn}
                  onChange={(e) => setDescriptionEn(e.target.value)}
                  className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>

            {/* Lines Grid */}
            <div className="overflow-x-auto rounded-xl border border-amber-500/25 bg-slate-900/50">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-950 text-amber-300 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2 text-start">{t('GL Account', 'الحساب')}</th>
                    <th className="px-3 py-2 text-start">{t('Memo', 'البيان')}</th>
                    <th className="px-3 py-2 text-end">{t('Debit (USD)', 'مدين')}</th>
                    <th className="px-3 py-2 text-end">{t('Credit (USD)', 'دائن')}</th>
                    <th className="px-3 py-2 text-center">—</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {lines.map((ln, idx) => (
                    <tr key={idx}>
                      <td className="px-2 py-2 min-w-[200px]">
                        <select
                          value={ln.account_code}
                          onChange={(e) => handleUpdateLine(idx, 'account_code', e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 focus:border-amber-400 focus:outline-none"
                        >
                          {VOUCHER_ACCOUNTS.map((a) => (
                            <option key={a.code} value={a.code}>
                              {a.code} — {isAr ? a.nameAr : a.nameEn}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2 min-w-[160px]">
                        <input
                          type="text"
                          value={ln.memo}
                          onChange={(e) => handleUpdateLine(idx, 'memo', e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 focus:border-amber-400 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2 w-28">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={ln.debit_usd}
                          onChange={(e) => handleUpdateLine(idx, 'debit_usd', e.target.value)}
                          dir="ltr"
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-end font-mono font-bold text-emerald-300 focus:border-emerald-400 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2 w-28">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={ln.credit_usd}
                          onChange={(e) => handleUpdateLine(idx, 'credit_usd', e.target.value)}
                          dir="ltr"
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-end font-mono font-bold text-amber-300 focus:border-amber-400 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          disabled={lines.length <= 2}
                          onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                          className="rounded p-1 text-rose-400 hover:bg-rose-950/50 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-between items-center">
              <button
                type="button"
                onClick={() =>
                  setLines((p) => [
                    ...p,
                    {
                      account_code: journalScope === 'ESCROW_1010' ? '2100' : '5010',
                      account_name_en: '',
                      account_name_ar: '',
                      memo: '',
                      debit_usd: '',
                      credit_usd: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-slate-900 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('Add Line', 'إضافة سطر')}</span>
              </button>
            </div>

            {/* Balance Status Bar */}
            <div className="rounded-xl border border-amber-500/30 bg-slate-900/90 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-5 font-mono">
                <div>
                  <span className="text-[10px] text-slate-400 block">DEBITS</span>
                  <strong className="text-emerald-300">${(validation.totalDebitCents / 100).toFixed(2)}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">CREDITS</span>
                  <strong className="text-amber-300">${(validation.totalCreditCents / 100).toFixed(2)}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">DRIFT</span>
                  <strong className={validation.discrepancyCents === 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    ${(validation.discrepancyCents / 100).toFixed(2)}
                  </strong>
                </div>
              </div>

              {validation.hasCommingling1010And1000 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-950/60 px-3 py-1 font-extrabold text-rose-300">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{t('BLOCKED: 1010 Escrow ≠ 1000 Operating', 'محظور: خلط 1010 مع 1000')}</span>
                </span>
              ) : validation.isBalanced ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-3 py-1 font-extrabold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t('BALANCED · Σ DR == Σ CR', 'متوازن · المدين == الدائن')}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/60 px-3 py-1 font-extrabold text-amber-300">
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>{t('UNBALANCED — POST BLOCKED', 'غير متوازن — الترحيل محظور')}</span>
                </span>
              )}
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!validation.canPost || submitting}
                onClick={() => void handlePost()}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>
                  {submitting
                    ? t('Posting...', 'جاري الترحيل...')
                    : t('Post Balanced Voucher', 'ترحيل السند المتوازن')}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
