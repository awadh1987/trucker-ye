'use client';

/**
 * Trucker OS (trucker-ye.online) — Phase 3 Accounting Desk Panel
 *
 * Provides bilingual (EN/AR) controls for:
 * 1. IAS 1 & IAS 7 Financial Statements (Balance Sheet, Indirect Cash Flow, Changes in Equity)
 * 2. Account Ledger Detail Drill-Down (opening, chronological running, closing balance)
 * 3. Multi-sheet Excel (.xlsx), UTF-8 BOM CSV & Branded Print-to-PDF export
 * 4. Period-End & Year-End Close Checklist & Execution
 * 5. Maker-Checker SoD Pending Approvals & Append-Only Audit Trail
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import {
  exportMultiSheetExcel,
  exportRowsToCsv,
  exportRowsToPrintablePdf,
} from '../lib/excelPdfToolkit';

type Phase3Tab = 'STATEMENTS' | 'DRILLDOWN' | 'CLOSE' | 'APPROVALS' | 'AUDIT';

interface StatementLine {
  account_code: string;
  account_name: string;
  account_name_en: string;
  account_name_ar: string;
  balance_cents: number;
  display_balance: string;
  is_restricted_cash?: boolean;
}

interface BalanceSheetPayload {
  as_of_date: string;
  accounting_equation_balanced: boolean;
  imbalance_cents: number;
  cash_disclosure: {
    unrestricted_operating_cash_1000_cents: number;
    restricted_escrow_trust_cash_1010_cents: number;
    total_cash_and_equivalents_cents: number;
  };
  sections: {
    current_assets: StatementLine[];
    non_current_assets: StatementLine[];
    current_liabilities: StatementLine[];
    non_current_liabilities: StatementLine[];
    equity: StatementLine[];
  };
  totals: {
    total_assets_cents: number;
    total_liabilities_cents: number;
    total_equity_cents: number;
    total_liabilities_and_equity_cents: number;
    display_total_assets: string;
    display_total_liabilities: string;
    display_total_equity: string;
  };
}

interface CashFlowPayload {
  from_date: string;
  to_date: string;
  is_reconciled: boolean;
  operating_activities: { items: Array<{ code: string; label_en: string; label_ar: string; amount_cents: number; display_amount: string }>; net_cash_cents: number; display_net_cash: string };
  investing_activities: { items: Array<{ code: string; label_en: string; label_ar: string; amount_cents: number; display_amount: string }>; net_cash_cents: number; display_net_cash: string };
  financing_activities: { items: Array<{ code: string; label_en: string; label_ar: string; amount_cents: number; display_amount: string }>; net_cash_cents: number; display_net_cash: string };
  summary: {
    opening_cash_cents: number;
    net_change_in_cash_cents: number;
    closing_cash_cents: number;
    display_opening_cash: string;
    display_net_change: string;
    display_closing_cash: string;
  };
}

interface EquityChangesPayload {
  from_date: string;
  to_date: string;
  is_reconciled: boolean;
  opening_equity_cents: number;
  net_income_cents: number;
  direct_equity_movements_cents: number;
  closing_equity_cents: number;
  display_opening_equity: string;
  display_net_income: string;
  display_direct_movements: string;
  display_closing_equity: string;
}

interface AccountLedgerPayload {
  account_code: string;
  account_name: string;
  opening_balance_cents: number;
  closing_balance_cents: number;
  entries: Array<{
    journal_entry_id: string;
    entry_number: string;
    entry_date: string;
    reference_type: string;
    reference_id: string;
    description: string;
    debit_cents: number;
    credit_cents: number;
    running_balance_cents: number;
  }>;
}

interface PendingApprovalEntry {
  id: string;
  entry_number: string;
  entry_date: string;
  description_en: string;
  description_ar: string;
  total_debit_cents: number;
  created_by_user_id: string | null;
  status: string;
}

interface FiscalYearItem {
  id: string;
  code: string;
  start_date: string;
  end_date: string;
  status: string;
  periods: Array<{
    id: string;
    period_number: number;
    name: string;
    start_date: string;
    end_date: string;
    status: string;
  }>;
}

interface AuditLogItem {
  id: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
}

export function Phase3StatementsAndClosePanel() {
  const { locale, formatMoney, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [tab, setTab] = useState<Phase3Tab>('STATEMENTS');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [balanceSheet, setBalanceSheet] = useState<BalanceSheetPayload | null>(null);
  const [cashFlow, setCashFlow] = useState<CashFlowPayload | null>(null);
  const [equityChanges, setEquityChanges] = useState<EquityChangesPayload | null>(null);
  const [drillAccountCode, setDrillAccountCode] = useState('1010');
  const [accountLedger, setAccountLedger] = useState<AccountLedgerPayload | null>(null);
  const [fiscalYears, setFiscalYears] = useState<FiscalYearItem[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const loadStatements = useCallback(async () => {
    setBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const yearStart = `${today.slice(0, 4)}-01-01`;
      const [bsRes, cfRes, eqRes] = await Promise.all([
        authFetch(`/v2/accounting/reports/balance-sheet?as_of_date=${today}&locale=${locale}`),
        authFetch(`/v2/accounting/reports/cash-flow?from_date=${yearStart}&to_date=${today}&locale=${locale}`),
        authFetch(`/v2/accounting/reports/equity-changes?from_date=${yearStart}&to_date=${today}&locale=${locale}`),
      ]);
      if (bsRes.ok) setBalanceSheet(await bsRes.json());
      if (cfRes.ok) setCashFlow(await cfRes.json());
      if (eqRes.ok) setEquityChanges(await eqRes.json());
    } finally {
      setBusy(false);
    }
  }, [authFetch, locale]);

  const loadDrilldown = useCallback(
    async (code: string) => {
      setBusy(true);
      try {
        const res = await authFetch(
          `/v2/accounting/reports/account-ledger/${encodeURIComponent(code)}?locale=${locale}`
        );
        if (res.ok) setAccountLedger(await res.json());
      } finally {
        setBusy(false);
      }
    },
    [authFetch, locale]
  );

  const loadCloseAndGovernance = useCallback(async () => {
    setBusy(true);
    try {
      const [fyRes, paRes, auRes] = await Promise.all([
        authFetch('/v2/accounting/close/fiscal-years'),
        authFetch('/v2/accounting/journals/pending-approval'),
        authFetch('/v2/accounting/audit-logs?limit=50'),
      ]);
      if (fyRes.ok) {
        const d = await fyRes.json();
        setFiscalYears(d.fiscal_years || []);
      }
      if (paRes.ok) {
        const d = await paRes.json();
        setPendingApprovals(d.items || []);
      }
      if (auRes.ok) {
        const d = await auRes.json();
        setAuditLogs(d.items || []);
      }
    } finally {
      setBusy(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadStatements();
    void loadCloseAndGovernance();
  }, [loadStatements, loadCloseAndGovernance]);

  const handleExportFullPackageXlsx = () => {
    if (!balanceSheet || !cashFlow || !equityChanges) return;
    const bsRows = [
      ...balanceSheet.sections.current_assets.map((r) => ({ Section: 'Current Assets', Code: r.account_code, Account: r.account_name, BalanceUsd: (r.balance_cents / 100).toFixed(2) })),
      ...balanceSheet.sections.non_current_assets.map((r) => ({ Section: 'Non-Current Assets', Code: r.account_code, Account: r.account_name, BalanceUsd: (r.balance_cents / 100).toFixed(2) })),
      ...balanceSheet.sections.current_liabilities.map((r) => ({ Section: 'Current Liabilities', Code: r.account_code, Account: r.account_name, BalanceUsd: (r.balance_cents / 100).toFixed(2) })),
      ...balanceSheet.sections.non_current_liabilities.map((r) => ({ Section: 'Non-Current Liabilities', Code: r.account_code, Account: r.account_name, BalanceUsd: (r.balance_cents / 100).toFixed(2) })),
      ...balanceSheet.sections.equity.map((r) => ({ Section: 'Equity', Code: r.account_code, Account: r.account_name, BalanceUsd: (r.balance_cents / 100).toFixed(2) })),
    ];
    const cfRows = [
      ...cashFlow.operating_activities.items.map((r) => ({ Activity: 'Operating', Code: r.code, Item: isAr ? r.label_ar : r.label_en, AmountUsd: (r.amount_cents / 100).toFixed(2) })),
      ...cashFlow.investing_activities.items.map((r) => ({ Activity: 'Investing', Code: r.code, Item: isAr ? r.label_ar : r.label_en, AmountUsd: (r.amount_cents / 100).toFixed(2) })),
      ...cashFlow.financing_activities.items.map((r) => ({ Activity: 'Financing', Code: r.code, Item: isAr ? r.label_ar : r.label_en, AmountUsd: (r.amount_cents / 100).toFixed(2) })),
    ];
    const eqRows = [
      { Component: 'Opening Equity', AmountUsd: (equityChanges.opening_equity_cents / 100).toFixed(2) },
      { Component: 'Net Income / (Loss)', AmountUsd: (equityChanges.net_income_cents / 100).toFixed(2) },
      { Component: 'Direct Equity Movements', AmountUsd: (equityChanges.direct_equity_movements_cents / 100).toFixed(2) },
      { Component: 'Closing Equity', AmountUsd: (equityChanges.closing_equity_cents / 100).toFixed(2) },
    ];
    exportMultiSheetExcel(
      [
        { sheetName: 'Balance_Sheet', rows: bsRows },
        { sheetName: 'Cash_Flow_IAS7', rows: cfRows },
        { sheetName: 'Equity_Changes', rows: eqRows },
      ],
      `trucker-os-financial-statements-${balanceSheet.as_of_date}`
    );
  };

  const handleExportBalanceSheetPdf = () => {
    if (!balanceSheet) return;
    const rows = [
      ...balanceSheet.sections.current_assets,
      ...balanceSheet.sections.non_current_assets,
      ...balanceSheet.sections.current_liabilities,
      ...balanceSheet.sections.non_current_liabilities,
      ...balanceSheet.sections.equity,
    ].map((r) => ({
      Code: r.account_code,
      Account: r.account_name,
      Balance: r.display_balance,
    }));
    exportRowsToPrintablePdf({
      titleEn: `Classified Balance Sheet (As of ${balanceSheet.as_of_date})`,
      titleAr: `الميزانية العمومية المصنفة (كما في ${balanceSheet.as_of_date})`,
      subtitleEn: `Assets: ${balanceSheet.totals.display_total_assets} · Liabilities + Equity: ${formatMoney(balanceSheet.totals.total_liabilities_and_equity_cents)}`,
      subtitleAr: `الأصول: ${balanceSheet.totals.display_total_assets} · الالتزامات وحقوق الملكية: ${formatMoney(balanceSheet.totals.total_liabilities_and_equity_cents)}`,
      rows,
      locale,
    });
  };

  const handleApproveJournal = async (journalId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/journals/${journalId}/approve`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'Approval rejected (SoD check).' });
      } else {
        setFeedback({ kind: 'ok', text: `Approved & Posted: ${data.entry_number}` });
        await Promise.all([loadStatements(), loadCloseAndGovernance()]);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRejectJournal = async (journalId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/journals/${journalId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Returned by controller for supporting documentation.' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'Rejection failed.' });
      } else {
        setFeedback({ kind: 'ok', text: `Rejected: ${data.entry_number}` });
        await loadCloseAndGovernance();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePeriodAction = async (periodId: string, action: 'soft-close' | 'lock') => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/close/periods/${periodId}/${action}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'Period close blocked.' });
      } else {
        setFeedback({ kind: 'ok', text: `Period ${data.name} -> ${data.status}` });
        await loadCloseAndGovernance();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/5 p-5 shadow-lg space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            {isAr
              ? 'القوائم المالية، إقفال الفترات، والرقابة الثنائية (Phase 3)'
              : 'IAS 1/7 Financial Statements, Period Close & Maker-Checker SoD'}
          </h3>
          <p className="text-xs theme-muted">
            {isAr
              ? 'الميزانية العمومية، التدفقات النقدية، التغير في حقوق الملكية، كشف الحساب، وتصدير Excel/PDF'
              : 'Classified Balance Sheet, Indirect Cash Flow, Equity Changes, Account Drill-Down & Excel/CSV/PDF Export'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportFullPackageXlsx}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {isAr ? 'حزمة Excel (.xlsx)' : 'Export Package (.xlsx)'}
          </button>
          <button
            type="button"
            onClick={handleExportBalanceSheetPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
          >
            <FileText className="h-3.5 w-3.5" />
            {isAr ? 'طباعة PDF' : 'Print PDF'}
          </button>
          <button
            type="button"
            onClick={() => {
              void loadStatements();
              void loadCloseAndGovernance();
            }}
            disabled={busy}
            className="inline-flex items-center gap-1.5 theme-input rounded-xl px-3 py-1.5 text-xs font-semibold theme-muted hover:bg-slate-950/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            {isAr ? 'تحديث' : 'Refresh'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg px-3 py-2 text-xs font-medium ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-2">
        {(
          [
            ['STATEMENTS', isAr ? 'القوائم المالية' : 'Statements'],
            ['DRILLDOWN', isAr ? 'كشف حساب تفصيلي' : 'Account Drill-Down'],
            ['CLOSE', isAr ? 'إقفال الفترات والسنة' : 'Period & Year Close'],
            ['APPROVALS', isAr ? `الاعتمادات المعلقة (${pendingApprovals.length})` : `Maker-Checker (${pendingApprovals.length})`],
            ['AUDIT', isAr ? 'سجل التدقيق' : 'Audit Trail'],
          ] as Array<[Phase3Tab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              if (key === 'DRILLDOWN' && !accountLedger) {
                void loadDrilldown(drillAccountCode);
              }
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === key ? 'bg-amber-500 text-slate-950 font-extrabold' : 'bg-slate-900/70 theme-muted hover:text-amber-300 border border-[var(--border-subtle)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'STATEMENTS' && balanceSheet && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase theme-muted">
                {isAr ? 'الميزانية العمومية' : 'Balance Sheet'}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  balanceSheet.accounting_equation_balanced
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                }`}
              >
                {balanceSheet.accounting_equation_balanced ? 'A = L + E' : 'IMBALANCED'}
              </span>
            </div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              {isAr ? 'الأصول' : 'Total Assets'}: {balanceSheet.totals.display_total_assets}
            </div>
            <div className="text-xs theme-muted">
              {isAr ? 'الالتزامات' : 'Liabilities'}: {balanceSheet.totals.display_total_liabilities} ·{' '}
              {isAr ? 'حقوق الملكية' : 'Equity'}: {balanceSheet.totals.display_total_equity}
            </div>
            <div className="text-[11px] text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded p-2">
              {isAr ? 'نقد الضمان المقيد (1010)' : 'Restricted Escrow Cash (1010)'}:{' '}
              {formatMoney(balanceSheet.cash_disclosure.restricted_escrow_trust_cash_1010_cents)}
            </div>
          </div>

          {cashFlow && (
            <div className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase theme-muted">
                  {isAr ? 'التدفقات النقدية (IAS 7)' : 'Cash Flow (IAS 7)'}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    cashFlow.is_reconciled ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  {cashFlow.is_reconciled ? 'RECONCILED' : 'DIFF'}
                </span>
              </div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                {isAr ? 'صافي التشغيل' : 'Operating'}: {cashFlow.operating_activities.display_net_cash}
              </div>
              <div className="text-xs theme-muted">
                {isAr ? 'الرصيد الافتتاحي' : 'Opening'}: {cashFlow.summary.display_opening_cash} →{' '}
                {isAr ? 'الختامي' : 'Closing'}: {cashFlow.summary.display_closing_cash}
              </div>
            </div>
          )}

          {equityChanges && (
            <div className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase theme-muted">
                  {isAr ? 'التغير في حقوق الملكية' : 'Changes in Equity'}
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                {isAr ? 'الختامي' : 'Closing Equity'}: {equityChanges.display_closing_equity}
              </div>
              <div className="text-xs theme-muted">
                {isAr ? 'صافي الدخل' : 'Net Income'}: {equityChanges.display_net_income}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'DRILLDOWN' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={drillAccountCode}
              onChange={(e) => setDrillAccountCode(e.target.value)}
              placeholder="GL Code (e.g. 1010)"
              className="theme-input rounded-xl px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void loadDrilldown(drillAccountCode)}
              className="rounded-lg bg-amber-500 text-slate-950 px-3 py-1.5 text-xs font-semibold text-white"
            >
              {isAr ? 'عرض كشف الحساب' : 'Load Ledger'}
            </button>
            {accountLedger && (
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    accountLedger.entries.map((e) => ({
                      Date: e.entry_date,
                      Entry: e.entry_number,
                      RefType: e.reference_type,
                      Description: e.description,
                      DebitUsd: (e.debit_cents / 100).toFixed(2),
                      CreditUsd: (e.credit_cents / 100).toFixed(2),
                      RunningBalanceUsd: (e.running_balance_cents / 100).toFixed(2),
                    })),
                    `account-ledger-${accountLedger.account_code}`
                  )
                }
                className="inline-flex items-center gap-1 theme-input rounded-xl px-3 py-1.5 text-xs font-semibold theme-muted"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            )}
          </div>
          {accountLedger && (
            <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-950/70 theme-muted">
                  <tr>
                    <th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-left">Entry #</th>
                    <th className="px-3 py-2 text-left">Description</th>
                    <th className="px-3 py-2 text-right">Debit</th>
                    <th className="px-3 py-2 text-right">Credit</th>
                    <th className="px-3 py-2 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {accountLedger.entries.map((row) => (
                    <tr key={`${row.journal_entry_id}-${row.running_balance_cents}`}>
                      <td className="px-3 py-2">{row.entry_date}</td>
                      <td className="px-3 py-2 font-mono">{row.entry_number}</td>
                      <td className="px-3 py-2">{row.description}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(row.debit_cents)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(row.credit_cents)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{formatMoney(row.running_balance_cents)}</td>
                    </tr>
                  ))}
                  {accountLedger.entries.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 text-center theme-muted">
                        {isAr ? 'لا توجد حركات مرحلة لهذا الحساب.' : 'No posted entries for this account.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'CLOSE' && (
        <div className="space-y-3">
          {fiscalYears.map((fy) => (
            <div key={fy.id} className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-[var(--text-primary)]">
                  {fy.code} ({fy.start_date} → {fy.end_date}) — <span className="text-emerald-400">{fy.status}</span>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3 md:grid-cols-4">
                {fy.periods.map((p) => (
                  <div key={p.id} className="rounded-lg border border-[var(--border-subtle)] p-2.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between font-semibold">
                      <span>{p.name}</span>
                      <span className="text-[10px] uppercase theme-muted">{p.status}</span>
                    </div>
                    {p.status !== 'LOCKED' && (
                      <div className="flex gap-1">
                        {p.status === 'OPEN' && (
                          <button
                            type="button"
                            onClick={() => void handlePeriodAction(p.id, 'soft-close')}
                            className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-200"
                          >
                            Soft Close
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handlePeriodAction(p.id, 'lock')}
                          className="inline-flex items-center gap-1 rounded bg-amber-500 text-slate-950 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                        >
                          <Lock className="h-3 w-3" /> Lock
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'APPROVALS' && (
        <div className="space-y-2">
          {pendingApprovals.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  {entry.entry_number} · {isAr ? entry.description_ar : entry.description_en}
                </div>
                <div className="theme-muted">
                  {entry.entry_date} · {formatMoney(entry.total_debit_cents)}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleApproveJournal(entry.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" /> Approve & Post
                </button>
                <button
                  type="button"
                  onClick={() => void handleRejectJournal(entry.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject
                </button>
              </div>
            </div>
          ))}
          {pendingApprovals.length === 0 && (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs theme-muted">
              {isAr ? 'لا توجد قيود بانتظار الاعتماد.' : 'No journals pending Maker-Checker approval.'}
            </div>
          )}
        </div>
      )}

      {tab === 'AUDIT' && (
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-950/70 theme-muted">
              <tr>
                <th className="px-3 py-2 text-left">Timestamp</th>
                <th className="px-3 py-2 text-left">Action</th>
                <th className="px-3 py-2 text-left">Role</th>
                <th className="px-3 py-2 text-left">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-3 py-2 font-mono">{log.created_at.slice(0, 19).replace('T', ' ')}</td>
                  <td className="px-3 py-2 font-semibold">{log.action}</td>
                  <td className="px-3 py-2">{log.actor_role}</td>
                  <td className="px-3 py-2 font-mono">{log.entity_type}:{log.entity_id.slice(0, 8)}</td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center theme-muted">
                    {isAr ? 'لا توجد سجلات تدقيق بعد.' : 'No audit log entries recorded yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
