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
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Lock,
  RefreshCw,
  Scale,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import {
  exportMultiSheetExcel,
  exportRowsToCsv,
  exportRowsToExcel,
  exportRowsToPrintablePdf,
} from '../lib/excelPdfToolkit';

type Phase3Tab = 'STATEMENTS' | 'PARTY_STATEMENTS' | 'TIEOUT' | 'DRILLDOWN' | 'CLOSE' | 'APPROVALS' | 'AUDIT';

interface CounterpartyStatementPayload {
  party_type: 'SHIPPER' | 'CARRIER';
  party_tenant_id: string | null;
  party_name_en: string | null;
  party_name_ar: string | null;
  totals: {
    total_billed_cents: number;
    total_paid_cents: number;
    total_escrow_cents: number;
    total_fuel_advance_cents: number;
    closing_balance_cents: number;
    display_closing_balance: string;
  };
  count: number;
  entries: Array<{
    event_date: string;
    doc_type: string;
    doc_number: string;
    status: string;
    description: string;
    debit_cents: number;
    credit_cents: number;
    running_balance_cents: number;
    display_running_balance: string;
  }>;
}

interface SubledgerTieoutPayload {
  as_of_date: string;
  is_all_tied: boolean;
  escrow_trust_coverage_ok: boolean;
  escrow_coverage_surplus_cents: number;
  checks: Array<{
    key: string;
    label_en: string;
    label_ar: string;
    gl_account_code: string;
    subledger_cents: number;
    gl_balance_cents: number;
    variance_cents: number;
    is_tied: boolean;
    display_subledger: string;
    display_gl_balance: string;
    display_variance: string;
  }>;
}

interface YearEndPreviewPayload {
  fiscal_year_code?: string;
  net_income_cents?: number;
  revenue_total_cents?: number;
  expense_total_cents?: number;
  already_closed?: boolean;
  unclosed_periods_count?: number;
}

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
  actor_user_id?: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_json?: Record<string, unknown> | null;
  after_json?: Record<string, unknown> | null;
  client_ip?: string | null;
  created_at: string;
}

export function formatAuditPayloadDiff(
  beforeJson?: Record<string, unknown> | null,
  afterJson?: Record<string, unknown> | null
): Array<{ field: string; before: string; after: string; changed: boolean }> {
  const b = beforeJson && typeof beforeJson === 'object' ? beforeJson : {};
  const a = afterJson && typeof afterJson === 'object' ? afterJson : {};
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)])).sort();
  return keys.map((k) => {
    const bv = k in b ? JSON.stringify(b[k]) : '—';
    const av = k in a ? JSON.stringify(a[k]) : '—';
    return { field: k, before: bv, after: av, changed: bv !== av };
  });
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
  // Wave 1.3 Audit Filters & Diff Viewer
  const [auditActorId, setAuditActorId] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditEntityType, setAuditEntityType] = useState('');
  const [auditFromDate, setAuditFromDate] = useState('');
  const [auditToDate, setAuditToDate] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);
  // Wave 1.3 3-Step Year-End Close Stepper
  const [closeStep, setCloseStep] = useState<1 | 2 | 3>(1);
  const [closeChecklist, setCloseChecklist] = useState<Record<string, unknown> | null>(null);
  const [yearEndPreview, setYearEndPreview] = useState<YearEndPreviewPayload | null>(null);
  const [selectedFyId, setSelectedFyId] = useState<string>('');
  // Wave 2.5 Counterparty Statements & Sub-Ledger Tie-Out
  const [partyType, setPartyType] = useState<'SHIPPER' | 'CARRIER'>('SHIPPER');
  const [partyFromDate, setPartyFromDate] = useState('');
  const [partyToDate, setPartyToDate] = useState('');
  const [partyStatement, setPartyStatement] = useState<CounterpartyStatementPayload | null>(null);
  const [tieout, setTieout] = useState<SubledgerTieoutPayload | null>(null);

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

  const loadAuditLogs = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (auditActorId.trim()) params.set('actor_user_id', auditActorId.trim());
    if (auditAction.trim()) params.set('action', auditAction.trim());
    if (auditEntityType.trim()) params.set('entity_type', auditEntityType.trim());
    if (auditFromDate.trim()) params.set('from_date', auditFromDate.trim());
    if (auditToDate.trim()) params.set('to_date', auditToDate.trim());
    const auRes = await authFetch(`/v2/accounting/audit-logs?${params.toString()}`);
    if (auRes.ok) {
      const d = await auRes.json();
      setAuditLogs(d.items || []);
    }
  }, [authFetch, auditActorId, auditAction, auditEntityType, auditFromDate, auditToDate]);

  const loadPartyStatement = useCallback(
    async (pType: 'SHIPPER' | 'CARRIER' = partyType) => {
      setBusy(true);
      try {
        const params = new URLSearchParams({ party_type: pType, locale });
        if (partyFromDate.trim()) params.set('from_date', partyFromDate.trim());
        if (partyToDate.trim()) params.set('to_date', partyToDate.trim());
        const res = await authFetch(`/v2/accounting/statements/counterparty?${params.toString()}`);
        if (res.ok) setPartyStatement(await res.json());
      } finally {
        setBusy(false);
      }
    },
    [authFetch, locale, partyType, partyFromDate, partyToDate]
  );

  const loadTieout = useCallback(async () => {
    setBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await authFetch(`/v2/accounting/reconciliation/tieout?as_of_date=${today}&locale=${locale}`);
      if (res.ok) setTieout(await res.json());
    } finally {
      setBusy(false);
    }
  }, [authFetch, locale]);

  const loadCloseAndGovernance = useCallback(async () => {
    setBusy(true);
    try {
      const [fyRes, paRes] = await Promise.all([
        authFetch('/v2/accounting/close/fiscal-years'),
        authFetch('/v2/accounting/journals/pending-approval'),
      ]);
      if (fyRes.ok) {
        const d = await fyRes.json();
        const fys: FiscalYearItem[] = d.fiscal_years || [];
        setFiscalYears(fys);
        if (fys.length > 0 && !selectedFyId) {
          setSelectedFyId(fys[0].id);
        }
      }
      if (paRes.ok) {
        const d = await paRes.json();
        setPendingApprovals(d.items || []);
      }
      await loadAuditLogs();
    } finally {
      setBusy(false);
    }
  }, [authFetch, loadAuditLogs, selectedFyId]);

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
            ['PARTY_STATEMENTS', isAr ? 'كشوف الشاحنين والناقلين' : 'Shipper/Carrier Statements'],
            ['TIEOUT', isAr ? 'مطابقة الفرعي مع الأستاذ' : 'Sub-Ledger Tie-Out'],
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
              } else if (key === 'PARTY_STATEMENTS' && !partyStatement) {
                void loadPartyStatement(partyType);
              } else if (key === 'TIEOUT' && !tieout) {
                void loadTieout();
              }
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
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
            <div className="text-[11px] text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded p-2 flex items-center justify-between gap-2">
              <span>
                {isAr ? 'نقد الضمان المقيد (1010)' : 'Restricted Escrow Cash (1010)'}:{' '}
                {formatMoney(balanceSheet.cash_disclosure.restricted_escrow_trust_cash_1010_cents)}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDrillAccountCode('1010');
                  setTab('DRILLDOWN');
                  void loadDrilldown('1010');
                }}
                className="underline font-bold cursor-pointer"
              >
                {isAr ? 'كشف 1010' : 'Drill 1010'}
              </button>
            </div>
            <div className="pt-1 space-y-1 max-h-36 overflow-y-auto border-t border-white/10">
              {[...balanceSheet.sections.current_assets, ...balanceSheet.sections.current_liabilities]
                .slice(0, 6)
                .map((ln) => (
                  <button
                    key={ln.account_code}
                    type="button"
                    onClick={() => {
                      setDrillAccountCode(ln.account_code);
                      setTab('DRILLDOWN');
                      void loadDrilldown(ln.account_code);
                    }}
                    className="w-full flex items-center justify-between text-[11px] hover:bg-amber-500/10 rounded px-1.5 py-0.5 cursor-pointer"
                  >
                    <span className="truncate">
                      <strong className="font-mono text-amber-300 me-1">{ln.account_code}</strong>
                      {ln.account_name}
                    </span>
                    <span className="font-mono text-emerald-300">{ln.display_balance}</span>
                  </button>
                ))}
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

      {tab === 'PARTY_STATEMENTS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {(['SHIPPER', 'CARRIER'] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => {
                    setPartyType(pt);
                    void loadPartyStatement(pt);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                    partyType === pt
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-950/60 border border-[var(--border-subtle)] theme-muted hover:text-amber-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  {pt === 'SHIPPER'
                    ? isAr ? 'كشف الشاحنين (AR + الضمان)' : 'Shipper Statement (AR + Escrow)'
                    : isAr ? 'كشف الناقلين (AP + سلف الوقود)' : 'Carrier Statement (AP + Fuel Adv)'}
                </button>
              ))}
              <input
                type="date"
                value={partyFromDate}
                onChange={(e) => setPartyFromDate(e.target.value)}
                className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
              />
              <input
                type="date"
                value={partyToDate}
                onChange={(e) => setPartyToDate(e.target.value)}
                className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void loadPartyStatement(partyType)}
                className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 cursor-pointer"
              >
                {isAr ? 'تطبيق' : 'Load'}
              </button>
            </div>
            {partyStatement && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      partyStatement.entries.map((e) => ({
                        Date: e.event_date,
                        Type: e.doc_type,
                        Number: e.doc_number,
                        Status: e.status,
                        Description: e.description,
                        DebitUsd: (e.debit_cents / 100).toFixed(2),
                        CreditUsd: (e.credit_cents / 100).toFixed(2),
                        RunningUsd: (e.running_balance_cents / 100).toFixed(2),
                      })),
                      `trucker-${partyStatement.party_type.toLowerCase()}-statement`,
                      'Statement'
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-950/60 px-2.5 py-1 text-[11px] font-bold theme-muted hover:text-amber-300 cursor-pointer"
                >
                  <Download className="w-3 h-3" /> XLSX
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToPrintablePdf({
                      titleEn: `${partyStatement.party_type} Statement Ledger`,
                      titleAr: `كشف حساب ${partyStatement.party_type === 'SHIPPER' ? 'الشاحن' : 'الناقل'}`,
                      subtitleEn: `Closing Balance: ${partyStatement.totals.display_closing_balance}`,
                      subtitleAr: `الرصيد الختامي: ${partyStatement.totals.display_closing_balance}`,
                      locale,
                      rows: partyStatement.entries.map((e) => ({
                        Date: e.event_date,
                        Doc: e.doc_number,
                        Type: e.doc_type,
                        Description: e.description,
                        Debit: (e.debit_cents / 100).toFixed(2),
                        Credit: (e.credit_cents / 100).toFixed(2),
                        Balance: e.display_running_balance,
                      })),
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-950/60 px-2.5 py-1 text-[11px] font-bold theme-muted hover:text-amber-300 cursor-pointer"
                >
                  <FileText className="w-3 h-3" /> PDF
                </button>
              </div>
            )}
          </div>

          {partyStatement && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3">
                  <div className="text-[10px] theme-muted">{isAr ? 'إجمالي الفواتير' : 'Total Billed'}</div>
                  <div className="font-mono font-extrabold text-amber-300">{formatMoney(partyStatement.totals.total_billed_cents)}</div>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3">
                  <div className="text-[10px] theme-muted">{isAr ? 'إجمالي المدفوع' : 'Total Paid'}</div>
                  <div className="font-mono font-extrabold text-emerald-400">{formatMoney(partyStatement.totals.total_paid_cents)}</div>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3">
                  <div className="text-[10px] theme-muted">{isAr ? 'حجم الضمان' : 'Escrow Volume'}</div>
                  <div className="font-mono font-extrabold text-amber-400">{formatMoney(partyStatement.totals.total_escrow_cents)}</div>
                </div>
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3">
                  <div className="text-[10px] theme-muted">{isAr ? 'الرصيد الختامي' : 'Closing Balance'}</div>
                  <div className="font-mono font-extrabold text-emerald-300">{partyStatement.totals.display_closing_balance}</div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-slate-950/60">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-950/80 theme-muted border-b border-white/10">
                    <tr>
                      <th className="px-3 py-2 text-start">Date</th>
                      <th className="px-3 py-2 text-start">Doc #</th>
                      <th className="px-3 py-2 text-start">Type</th>
                      <th className="px-3 py-2 text-start">Description</th>
                      <th className="px-3 py-2 text-end">Debit</th>
                      <th className="px-3 py-2 text-end">Credit</th>
                      <th className="px-3 py-2 text-end">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {partyStatement.entries.map((row, idx) => (
                      <tr key={`${row.doc_number}-${idx}`}>
                        <td className="px-3 py-1.5 font-mono">{row.event_date}</td>
                        <td className="px-3 py-1.5 font-mono text-amber-300">{row.doc_number}</td>
                        <td className="px-3 py-1.5 text-[11px] theme-muted">{row.doc_type}</td>
                        <td className="px-3 py-1.5">{row.description}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{row.debit_cents > 0 ? formatMoney(row.debit_cents) : '—'}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{row.credit_cents > 0 ? formatMoney(row.credit_cents) : '—'}</td>
                        <td className="px-3 py-1.5 text-end font-mono font-bold text-emerald-300">{row.display_running_balance}</td>
                      </tr>
                    ))}
                    {partyStatement.entries.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-3 py-4 text-center theme-muted">
                          {isAr ? 'لا توجد حركات مسجلة لهذا الطرف.' : 'No statement activity recorded yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'TIEOUT' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
              <Scale className="w-4 h-4" />
              {isAr ? 'مطابقة الدفاتر الفرعية مع الأستاذ العام (1100 / 2000 / 1010 / 2100 / 1150 / البنوك)' : 'Sub-Ledger vs. GL Control Tie-Out (1100 / 2000 / 1010 / 2100 / 1150 / Bank GLs)'}
            </div>
            <div className="flex items-center gap-2">
              {tieout && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold border ${
                    tieout.escrow_trust_coverage_ok
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {tieout.escrow_trust_coverage_ok
                    ? isAr ? 'تغطية الضمان 1010+1150 >= 2100 سليمة' : '1010+1150 >= 2100 Trust Coverage OK'
                    : isAr ? 'عجز تغطية الضمان!' : 'Escrow Trust Shortfall!'}
                </span>
              )}
              <button
                type="button"
                onClick={() => void loadTieout()}
                className="rounded-xl bg-amber-500 px-3 py-1 text-xs font-extrabold text-slate-950 cursor-pointer"
              >
                {isAr ? 'إعادة المطابقة' : 'Run Tie-Out'}
              </button>
            </div>
          </div>

          {tieout && (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {tieout.checks.map((chk) => (
                <div
                  key={chk.key}
                  className={`rounded-xl border p-3.5 bg-slate-950/60 space-y-2 text-xs ${
                    chk.is_tied ? 'border-emerald-500/35' : 'border-amber-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--text-primary)]">{isAr ? chk.label_ar : chk.label_en}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold border ${
                        chk.is_tied
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      {chk.is_tied ? 'TIED' : 'VARIANCE'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <div>
                      <div className="theme-muted">{isAr ? 'الفرعي' : 'Sub-Ledger'}</div>
                      <div className="font-mono font-bold">{chk.display_subledger}</div>
                    </div>
                    <div>
                      <div className="theme-muted">{isAr ? 'الأستاذ' : 'GL Balance'}</div>
                      <div className="font-mono font-bold text-amber-300">{chk.display_gl_balance}</div>
                    </div>
                    <div>
                      <div className="theme-muted">{isAr ? 'الفرق' : 'Variance'}</div>
                      <div className={`font-mono font-bold ${chk.variance_cents === 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {chk.display_variance}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const code = chk.gl_account_code.split(',')[0] || '1000';
                      setDrillAccountCode(code);
                      setTab('DRILLDOWN');
                      void loadDrilldown(code);
                    }}
                    className="text-[11px] font-bold text-amber-400 hover:underline cursor-pointer"
                  >
                    {isAr ? `استعراض حركات GL ${chk.gl_account_code}` : `Drill into GL ${chk.gl_account_code} →`}
                  </button>
                </div>
              ))}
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
        <div className="space-y-4">
          {/* 3-Step Year-End Close Stepper */}
          <div className="rounded-xl border border-amber-500/30 bg-slate-950/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-amber-400">
                {isAr ? 'معالج إقفال السنة المالية (3 خطوات)' : '3-Step Fiscal Year Close Stepper'}
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                {([1, 2, 3] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setCloseStep(s)}
                    className={`rounded-full px-2.5 py-0.5 font-bold cursor-pointer ${
                      closeStep === s
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-900 border border-white/10 theme-muted'
                    }`}
                  >
                    {s === 1
                      ? isAr ? '1. الفحص المسبق' : '1. Pre-Check'
                      : s === 2
                        ? isAr ? '2. معاينة الإقفال' : '2. P&L Preview'
                        : isAr ? '3. التنفيذ والترحيل' : '3. Execute & Rollover'}
                  </button>
                ))}
              </div>
            </div>

            {fiscalYears.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={selectedFyId}
                  onChange={(e) => setSelectedFyId(e.target.value)}
                  className="theme-input rounded-xl px-3 py-1.5 text-xs"
                >
                  {fiscalYears.map((fy) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.code} ({fy.status})
                    </option>
                  ))}
                </select>

                {closeStep === 1 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const fy = fiscalYears.find((f) => f.id === selectedFyId) || fiscalYears[0];
                      const p = fy?.periods?.[0];
                      if (!p) return;
                      const res = await authFetch(`/v2/accounting/close/periods/${p.id}/checklist`);
                      if (res.ok) {
                        setCloseChecklist(await res.json());
                        setFeedback({ kind: 'ok', text: isAr ? 'تم فحص جاهزية الفترة بنجاح.' : 'Pre-close readiness check loaded.' });
                      }
                    }}
                    className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 cursor-pointer"
                  >
                    {isAr ? 'تشغيل فحص الجاهزية' : 'Run Readiness Check'}
                  </button>
                )}

                {closeStep === 2 && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!selectedFyId) return;
                      const res = await authFetch(`/v2/accounting/close/fiscal-years/${selectedFyId}/preview`, { method: 'POST' });
                      const d = await res.json().catch(() => ({}));
                      if (res.ok) {
                        setYearEndPreview(d);
                        setFeedback({ kind: 'ok', text: isAr ? 'تمت معاينة قيد إقفال السنة المالية.' : 'Year-end closing preview ready.' });
                      } else {
                        setFeedback({ kind: 'err', text: d.detail || 'Preview failed.' });
                      }
                    }}
                    className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 cursor-pointer"
                  >
                    {isAr ? 'معاينة إقفال P&L إلى 3000' : 'Preview P&L Close to 3000'}
                  </button>
                )}

                {closeStep === 3 && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!selectedFyId) return;
                      const res = await authFetch(`/v2/accounting/close/fiscal-years/${selectedFyId}/execute`, { method: 'POST' });
                      const d = await res.json().catch(() => ({}));
                      if (res.ok) {
                        setFeedback({ kind: 'ok', text: `Year-End Close Executed: ${d.closing_entry_number || 'OK'}` });
                        await loadCloseAndGovernance();
                      } else {
                        setFeedback({ kind: 'err', text: d.detail || 'Year-end close blocked.' });
                      }
                    }}
                    className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 cursor-pointer"
                  >
                    {isAr ? 'تنفيذ الإقفال وترحيل الأرصدة' : 'Execute Close & Rollover'}
                  </button>
                )}
              </div>
            )}

            {closeStep === 1 && closeChecklist && (
              <pre className="rounded-lg bg-slate-950/80 border border-white/10 p-2.5 text-[11px] font-mono text-emerald-300 overflow-x-auto">
                {JSON.stringify(closeChecklist, null, 2)}
              </pre>
            )}
            {closeStep === 2 && yearEndPreview && (
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-slate-950/80 border border-white/10 p-2.5">
                  <div className="text-[10px] theme-muted">{isAr ? 'الإيرادات' : 'Revenue'}</div>
                  <div className="font-mono font-bold text-emerald-400">{formatMoney(yearEndPreview.revenue_total_cents || 0)}</div>
                </div>
                <div className="rounded-lg bg-slate-950/80 border border-white/10 p-2.5">
                  <div className="text-[10px] theme-muted">{isAr ? 'المصروفات' : 'Expenses'}</div>
                  <div className="font-mono font-bold text-rose-400">{formatMoney(yearEndPreview.expense_total_cents || 0)}</div>
                </div>
                <div className="rounded-lg bg-slate-950/80 border border-amber-500/30 p-2.5">
                  <div className="text-[10px] theme-muted">{isAr ? 'صافي الدخل -> 3000' : 'Net Income -> 3000'}</div>
                  <div className="font-mono font-bold text-amber-300">{formatMoney(yearEndPreview.net_income_cents || 0)}</div>
                </div>
              </div>
            )}
          </div>

          {fiscalYears.map((fy) => (
            <div key={fy.id} className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-[var(--text-primary)]">
                  {fy.code} ({fy.start_date} → {fy.end_date}) — <span className="text-emerald-400">{fy.status}</span>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3 md:grid-cols-4">
                {fy.periods.map((p) => (
                  <div key={p.id} className="rounded-lg border border-[var(--border-subtle)] bg-slate-950/60 p-2.5 text-xs space-y-1.5">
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
                            className="rounded bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/30 cursor-pointer"
                          >
                            Soft Close
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handlePeriodAction(p.id, 'lock')}
                          className="inline-flex items-center gap-1 rounded bg-amber-500 text-slate-950 px-2 py-0.5 text-[11px] font-extrabold hover:bg-amber-400 cursor-pointer"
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
        <div className="space-y-3">
          {/* Audit Filter Bar + Export */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <input
              value={auditActorId}
              onChange={(e) => setAuditActorId(e.target.value)}
              placeholder={isAr ? 'معرّف المستخدم (UUID)' : 'Actor User UUID'}
              className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
            />
            <input
              value={auditAction}
              onChange={(e) => setAuditAction(e.target.value)}
              placeholder={isAr ? 'الإجراء (مثل JOURNAL_SUBMITTED)' : 'Action (e.g. JOURNAL_SUBMITTED)'}
              className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
            />
            <input
              value={auditEntityType}
              onChange={(e) => setAuditEntityType(e.target.value)}
              placeholder={isAr ? 'الكيان (مثل JOURNAL_ENTRY)' : 'Entity (e.g. JOURNAL_ENTRY)'}
              className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={auditFromDate}
              onChange={(e) => setAuditFromDate(e.target.value)}
              className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={auditToDate}
              onChange={(e) => setAuditToDate(e.target.value)}
              className="theme-input rounded-xl px-2.5 py-1.5 text-xs"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadAuditLogs()}
                className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 cursor-pointer"
              >
                <Filter className="w-3 h-3" /> {isAr ? 'تصفية' : 'Filter'}
              </button>
              <button
                type="button"
                disabled={auditLogs.length === 0}
                onClick={() =>
                  exportRowsToExcel(
                    auditLogs.map((l) => ({
                      Timestamp: l.created_at,
                      Action: l.action,
                      ActorRole: l.actor_role,
                      ActorUserId: l.actor_user_id || '',
                      EntityType: l.entity_type,
                      EntityId: l.entity_id,
                      BeforeJson: l.before_json ? JSON.stringify(l.before_json) : '',
                      AfterJson: l.after_json ? JSON.stringify(l.after_json) : '',
                    })),
                    `trucker-audit-logs-${new Date().toISOString().slice(0, 10)}`,
                    'AuditLogs'
                  )
                }
                className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-slate-950/60 px-2.5 py-1.5 text-xs font-bold theme-muted hover:text-amber-300 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3 h-3" /> XLSX
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-slate-950/60">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-950/80 theme-muted border-b border-white/10">
                <tr>
                  <th className="px-3 py-2 text-start">Timestamp</th>
                  <th className="px-3 py-2 text-start">Action</th>
                  <th className="px-3 py-2 text-start">Role</th>
                  <th className="px-3 py-2 text-start">Entity</th>
                  <th className="px-3 py-2 text-end">Diff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {auditLogs.map((log) => {
                  const isOpen = expandedAuditId === log.id;
                  const diffRows = isOpen ? formatAuditPayloadDiff(log.before_json, log.after_json) : [];
                  return (
                    <React.Fragment key={log.id}>
                      <tr>
                        <td className="px-3 py-2 font-mono">{log.created_at.slice(0, 19).replace('T', ' ')}</td>
                        <td className="px-3 py-2 font-semibold text-amber-300">{log.action}</td>
                        <td className="px-3 py-2">{log.actor_role}</td>
                        <td className="px-3 py-2 font-mono">{log.entity_type}:{log.entity_id.slice(0, 8)}</td>
                        <td className="px-3 py-2 text-end">
                          <button
                            type="button"
                            onClick={() => setExpandedAuditId(isOpen ? null : log.id)}
                            className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 text-[11px] theme-muted hover:text-amber-300 cursor-pointer"
                          >
                            {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            {isAr ? 'مقارنة' : 'Diff'}
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-950/90">
                          <td colSpan={5} className="px-4 py-3">
                            {diffRows.length > 0 ? (
                              <div className="grid gap-1.5 font-mono text-[11px]">
                                {diffRows.map((d) => (
                                  <div
                                    key={d.field}
                                    className={`grid grid-cols-3 gap-2 rounded px-2 py-1 ${
                                      d.changed ? 'bg-amber-500/10 border border-amber-500/30' : 'bg-slate-900/50'
                                    }`}
                                  >
                                    <span className="font-bold text-amber-300">{d.field}</span>
                                    <span className="text-rose-300 truncate" title={d.before}>Before: {d.before}</span>
                                    <span className="text-emerald-300 truncate" title={d.after}>After: {d.after}</span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] theme-muted">
                                {isAr ? 'لا توجد بيانات قبل/بعد لهذا السجل.' : 'No before/after JSON payload recorded for this event.'}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center theme-muted">
                      {isAr ? 'لا توجد سجلات تدقيق مطابقة.' : 'No audit log entries match the active filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
