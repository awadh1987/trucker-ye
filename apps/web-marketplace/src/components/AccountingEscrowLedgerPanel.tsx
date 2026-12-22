'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Coins,
  Fuel,
  Lock,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  resolveTenantBillingFinanceProfile,
  type CanonicalAccountingActionCode,
  type PostedJournalEntry,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { ObsidianSelect } from './ObsidianSelect';
import {
  exportMultiSheetExcel,
  exportRowsToPrintablePdf,
} from '../lib/excelPdfToolkit';

type EscrowActionType =
  | 'ESCROW_HOLD'
  | 'ESCROW_RELEASE'
  | 'BROKERAGE_ACCRUAL'
  | 'FUEL_ADVANCE'
  | 'QUICKPAY_PAYOUT';

interface TrialBalanceRow {
  code: string;
  category: string;
  nameEn: string;
  nameAr: string;
  debitCents: number;
  creditCents: number;
  netCents: number;
}

interface AccountingOverviewResponse {
  trialBalance: TrialBalanceRow[];
  journals: PostedJournalEntry[];
  totals: {
    totalDebitCents: number;
    totalCreditCents: number;
    imbalanceCents: number;
    isBalanced: boolean;
    entriesCount: number;
  };
}

interface AccountingEscrowLedgerPanelProps {
  mode: 'SUPER_ADMIN' | 'SHIPPER' | 'CARRIER';
  tenantSlug?: string;
  tenantType?: string;
}

export function AccountingEscrowLedgerPanel({
  mode,
  tenantSlug,
  tenantType,
}: AccountingEscrowLedgerPanelProps) {
  const { t, locale, formatMoney, authFetch, user } = useTrucker();
  const isAr = locale === 'ar';
  const billingProfile = resolveTenantBillingFinanceProfile(
    tenantType || user?.tenant_type,
    user?.role,
    user?.active_role
  );
  const allowedActions: readonly CanonicalAccountingActionCode[] =
    billingProfile.allowedAccountingActions;

  const [overview, setOverview] = useState<AccountingOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const defaultAction: EscrowActionType =
    mode === 'CARRIER' && allowedActions.includes('FUEL_ADVANCE')
      ? 'FUEL_ADVANCE'
      : (allowedActions[0] || 'ESCROW_HOLD');
  const [actionType, setActionType] = useState<EscrowActionType>(defaultAction);
  const [shipmentRef, setShipmentRef] = useState('');
  const [grossUsd, setGrossUsd] = useState('4320');
  const [carrierCostUsd, setCarrierCostUsd] = useState('3672');
  const [fuelPct, setFuelPct] = useState('40');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/v2/accounting/overview', {
        headers: tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : undefined,
      });
      if (!res.ok) return;
      setOverview(await res.json());
    } finally {
      setLoading(false);
    }
  }, [authFetch, tenantSlug]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handlePostAction = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const grossCents = Math.round((Number(grossUsd) || 0) * 100);
      const carrierCents = Math.round((Number(carrierCostUsd) || 0) * 100);
      const res = await authFetch('/v2/accounting/actions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : {}),
        },
        body: JSON.stringify({
          tenant_slug: tenantSlug,
          action_type: actionType,
          shipment_ref: shipmentRef.trim(),
          gross_amount_cents: grossCents,
          carrier_cost_cents: carrierCents > 0 ? carrierCents : undefined,
          fuel_advance_pct: Number(fuelPct || 40),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Ledger entry rejected.', 'تم رفض القيد المحاسبي.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Posted balanced entry ${data.journal_entry.entryNumber} (${formatMoney(data.total_debit_cents)} Dr = ${formatMoney(data.total_credit_cents)} Cr).`,
          `تم ترحيل القيد المتوازن ${data.journal_entry.entryNumber} (مدين ${formatMoney(data.total_debit_cents)} = دائن ${formatMoney(data.total_credit_cents)}).`
        ),
      });
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Double-Entry Invariant Banner */}
      <div className="theme-card rounded-2xl p-4 sm:p-5 border border-[#10B981]/25 bg-gradient-to-br from-[#0F172A]/85 via-[#0F172A]/60 to-[#F59E0B]/10">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#10B981]">
              <BookOpenCheck className="w-4 h-4" />
              <span>{t('US GAAP Integer-Cent Double-Entry Ledger & Escrow Desk', 'دفتر القيد المزدوج بسنتات الدولار وإدارة الضمان المالي')}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              {t('Escrow Holds/Releases, Brokerage Accruals, 40% Fuel Advances & 48h QuickPay', 'حجز وتحرير الضمان، استحقاق الوساطة، سلفة الوقود 40%، و QuickPay')}
            </h2>
            <p className="text-xs theme-muted">
              {t(
                'Strict SUM(debit_cents) == SUM(credit_cents) enforcement across GL 1010, 1020, 1100, 1150, 2010, 4010, 4020, 4030 & 5010.',
                'تطبيق صارم لتوازن القيد المزدوج (مجموع المدين = مجموع الدائن) عبر الحسابات 1010–5010.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {overview && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold border ${
                  overview.totals.isBalanced
                    ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                    : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                {overview.totals.isBalanced
                  ? t('Ledger Balanced (0 Drift)', 'الدفتر متوازن (صفر انحراف)')
                  : t('Imbalance Detected', 'يوجد فرق توازن')}
              </span>
            )}
            {overview && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportMultiSheetExcel(
                      [
                        {
                          sheetName: 'Trial_Balance',
                          rows: overview.trialBalance.map((r) => ({
                            Code: r.code,
                            Category: r.category,
                            AccountEn: r.nameEn,
                            AccountAr: r.nameAr,
                            DebitUsd: (r.debitCents / 100).toFixed(2),
                            CreditUsd: (r.creditCents / 100).toFixed(2),
                            NetUsd: (r.netCents / 100).toFixed(2),
                          })),
                        },
                        {
                          sheetName: 'Journal_Register',
                          rows: overview.journals.map((j) => ({
                            EntryNumber: j.entryNumber,
                            RefType: j.referenceType,
                            PostedAt: j.postedAt,
                            Description: isAr ? j.descriptionAr : j.descriptionEn,
                            TotalUsd: (j.totalDebitCents / 100).toFixed(2),
                          })),
                        },
                      ],
                      `trucker-os-ledger-${new Date().toISOString().slice(0, 10)}`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs font-extrabold text-emerald-200 hover:bg-emerald-500/25"
                >
                  {t('Export .xlsx', 'تصدير Excel')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToPrintablePdf({
                      titleEn: 'US GAAP Trial Balance',
                      titleAr: 'ميزان المراجعة المحاسبي',
                      subtitleEn: `Balanced: ${overview.totals.isBalanced ? 'YES (0 Drift)' : 'NO'}`,
                      subtitleAr: `التوازن: ${overview.totals.isBalanced ? 'متوازن' : 'غير متوازن'}`,
                      rows: overview.trialBalance.map((r) => ({
                        Code: r.code,
                        Account: isAr ? r.nameAr : r.nameEn,
                        Debit: formatMoney(r.debitCents),
                        Credit: formatMoney(r.creditCents),
                        Net: formatMoney(r.netCents),
                      })),
                      locale,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-500/40 bg-slate-800/70 px-3 py-2 text-xs font-extrabold text-slate-100 hover:bg-slate-700"
                >
                  {t('Print PDF', 'طباعة PDF')}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('Sync Ledger', 'تحديث الدفتر')}
            </button>
          </div>
        </div>

        {overview && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('Total Debits', 'إجمالي المدين')}</div>
              <div className="text-sm font-extrabold text-[#10B981] mt-0.5">
                {formatMoney(overview.totals.totalDebitCents)}
              </div>
            </div>
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('Total Credits', 'إجمالي الدائن')}</div>
              <div className="text-sm font-extrabold text-[#F59E0B] mt-0.5">
                {formatMoney(overview.totals.totalCreditCents)}
              </div>
            </div>
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('Net Imbalance', 'صافي الفرق')}</div>
              <div className="text-sm font-extrabold font-mono mt-0.5">
                {formatMoney(overview.totals.imbalanceCents)}
              </div>
            </div>
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('Posted Journals', 'القيود المرحّلة')}</div>
              <div className="text-lg font-extrabold mt-0.5">{overview.totals.entriesCount}</div>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-semibold border ${
            feedback.kind === 'ok'
              ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Action Posting Desk */}
      <div className="theme-card rounded-2xl p-4 sm:p-5 space-y-4 border border-amber-500/25 bg-slate-950/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold flex items-center gap-2 text-[#F59E0B]">
            <Coins className="w-4 h-4 shrink-0" />
            {t('Execute Balanced Escrow / Settlement Action', 'تنفيذ حركة ضمان أو تسوية متوازنة')}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            <span className="rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1 text-emerald-300">
              {t(billingProfile.billingBadgeEn, billingProfile.billingBadgeAr)}
            </span>
            {billingProfile.humanitarianZeroFeeLocked && (
              <span className="rounded-lg border border-sky-500/40 bg-sky-950/40 px-2.5 py-1 text-sky-300 font-mono">
                {t('0% Humanitarian Fee Lock', 'قفل عمولة إنسانية 0%')}
              </span>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Accounting Action', 'نوع العملية')}</label>
            <ObsidianSelect
              value={allowedActions.includes(actionType) ? actionType : defaultAction}
              onChange={(val) => setActionType(val as EscrowActionType)}
              locale={locale}
              options={(
                [
                  {
                    value: 'ESCROW_HOLD' as const,
                    label: t('Escrow Hold (DR 1010 / CR 2100)', 'حجز ضمان (مدين 1010 / دائن 2100)'),
                  },
                  {
                    value: 'ESCROW_RELEASE' as const,
                    label: billingProfile.humanitarianZeroFeeLocked
                      ? t('Escrow Release (0% Fee · DR 2100 -> 2000)', 'تحرير ضمان (عمولة 0% · مدين 2100 -> 2000)')
                      : t('Escrow Release (DR 2100 -> 4020 / 2000)', 'تحرير ضمان (مدين 2100 -> 4020 / 2000)'),
                  },
                  {
                    value: 'BROKERAGE_ACCRUAL' as const,
                    label: t('Brokerage Accrual (1100/4010 & 5010/2000)', 'استحقاق وساطة (1100/4010 و 5010/2000)'),
                  },
                  {
                    value: 'FUEL_ADVANCE' as const,
                    label: t('Fuel Card Advance (<=40% -> 1150 / 1010)', 'سلفة وقود (<=40% -> 1150 / 1010)'),
                  },
                  {
                    value: 'QUICKPAY_PAYOUT' as const,
                    label: t('48h QuickPay Payout (DR 2000 -> 4030 / 1010)', 'سداد QuickPay 48س (مدين 2000 -> 4030 / 1010)'),
                  },
                ]
              ).filter((opt) => allowedActions.includes(opt.value))}
            />
          </div>
          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Shipment Ref', 'مرجع الشحنة')}</label>
            <input
              value={shipmentRef}
              onChange={(e) => setShipmentRef(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Gross Amount (USD)', 'المبلغ الإجمالي (دولار)')}</label>
            <input
              type="number"
              value={grossUsd}
              onChange={(e) => setGrossUsd(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono"
            />
          </div>
          {actionType === 'FUEL_ADVANCE' ? (
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Fuel Advance % (Max 40%)', 'نسبة سلفة الوقود (حد 40%)')}</label>
              <input
                type="number"
                value={fuelPct}
                onChange={(e) => setFuelPct(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </div>
          ) : (
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Carrier Cost (USD, if Brokerage)', 'تكلفة الناقل (للوساطة)')}</label>
              <input
                type="number"
                value={carrierCostUsd}
                onChange={(e) => setCarrierCostUsd(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </div>
          )}
          <div className="flex items-end">
            <button
              type="button"
              disabled={busy || !billingProfile.canPostAccountingActions}
              onClick={() => void handlePostAction()}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#10B981] px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {actionType === 'ESCROW_HOLD' ? (
                <Lock className="w-3.5 h-3.5" />
              ) : actionType === 'FUEL_ADVANCE' ? (
                <Fuel className="w-3.5 h-3.5" />
              ) : actionType === 'QUICKPAY_PAYOUT' ? (
                <Zap className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {!billingProfile.canPostAccountingActions
                ? t('Checker / Admin Required', 'يتطلب صلاحية مدقق/مدير')
                : t('Post Balanced Entry', 'ترحيل قيد متوازن')}
            </button>
          </div>
        </div>
      </div>

      {/* Split Grid: Chart of Accounts Trial Balance + Posted Journal Feed */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 theme-card rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#10B981]" />
            {t('GL Trial Balance (1010–5010)', 'ميزان المراجعة للحسابات (1010–5010)')}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="theme-muted border-b border-white/10">
                <tr>
                  <th className="py-2 text-start">GL</th>
                  <th className="py-2 text-start">{t('Account', 'الحساب')}</th>
                  <th className="py-2 text-end">{t('Debit', 'مدين')}</th>
                  <th className="py-2 text-end">{t('Credit', 'دائن')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {(overview?.trialBalance || []).map((row) => (
                  <tr key={row.code}>
                    <td className="py-2 font-mono font-bold text-[#F59E0B]">{row.code}</td>
                    <td className="py-2">{isAr ? row.nameAr : row.nameEn}</td>
                    <td className="py-2 text-end font-mono text-[#10B981]">{formatMoney(row.debitCents)}</td>
                    <td className="py-2 text-end font-mono text-amber-300">{formatMoney(row.creditCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-6 theme-card rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#F59E0B]" />
            {t('Posted Double-Entry Journal Feed', 'سجل القيود المحاسبية المرحّلة')}
          </h3>
          <div className="space-y-2.5 max-h-[460px] overflow-y-auto pe-1">
            {(overview?.journals || []).length === 0 ? (
              <div className="theme-panel rounded-xl p-4 text-xs theme-muted">
                {t('No journal entries posted yet — run an escrow or payout action above.', 'لا توجد قيود مرحّلة بعد — نفذ عملية أعلاه.')}
              </div>
            ) : (
              (overview?.journals || []).map((je) => (
                <div key={je.id} className="theme-panel rounded-xl p-3 border border-white/10 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#F59E0B]">
                      {je.entryNumber} · {je.referenceType}
                    </span>
                    <span className="rounded-full bg-[#10B981]/15 border border-[#10B981]/35 px-2 py-0.5 text-[10px] font-bold text-[#10B981]">
                      {je.isBalanced ? t('BALANCED', 'متوازن') : 'UNBALANCED'} · {formatMoney(je.totalDebitCents)}
                    </span>
                  </div>
                  <div className="font-semibold">{isAr ? je.descriptionAr : je.descriptionEn}</div>
                  <div className="space-y-1 pt-1 border-t border-white/10 font-mono text-[11px]">
                    {je.lines.map((ln, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {ln.accountCode} · {isAr ? ln.accountNameAr : ln.accountNameEn}
                        </span>
                        <span className={ln.debitCents > 0 ? 'text-[#10B981]' : 'text-amber-300'}>
                          {ln.debitCents > 0 ? `Dr ${formatMoney(ln.debitCents)}` : `Cr ${formatMoney(ln.creditCents)}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
