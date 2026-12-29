'use client';

/**
 * Trucker OS (trucker-ye.online) — Phase 7 Unified Obsidian + Amber/Gold Accounting Workspace
 *
 * Mounts and connects ALL Phases 1–5 accounting modules into one cohesive, bilingual (EN/AR)
 * 14-tab workspace styled with the Trucker OS obsidian/amber aesthetic, including the
 * trading-ye-inspired General Ledger Voucher Register (live DR == CR pill, JV/JE search,
 * account & date filters, expandable voucher cards, per-entry PDF export, and
 * TREASURY_ADMIN_ROLES-gated Reversal Entry).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Building2,
  ChevronDown,
  ChevronUp,
  Coins,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Landmark,
  Layers,
  Printer,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  TrendingUp,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import type { PostedJournalEntry } from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import {
  exportBatchVouchersToPrintablePdf,
  exportRowsToPrintablePdf,
} from '../lib/excelPdfToolkit';
import { AccountingEscrowLedgerPanel } from './AccountingEscrowLedgerPanel';
import { JournalCsvImportModal } from './JournalCsvImportModal';
import { OfficialVoucherDocumentDrawer } from './OfficialVoucherDocumentDrawer';
import { Phase2AccountingDeskPanel } from './Phase2AccountingDeskPanel';
import { Phase3StatementsAndClosePanel } from './Phase3StatementsAndClosePanel';
import { Phase4CostBudgetAssetsPanel } from './Phase4CostBudgetAssetsPanel';
import { Phase5ConsolidationOutboxPanel } from './Phase5ConsolidationOutboxPanel';
import { RecurringJournalDrawer } from './RecurringJournalDrawer';
import { TreasuryVaultAndGatewayDrawer } from './TreasuryVaultAndGatewayDrawer';

export type UnifiedAccountingMode = 'SUPER_ADMIN' | 'TENANT_ADMIN' | 'SHIPPER' | 'CARRIER';

export type UnifiedAccountingTabId =
  | 'INVOICES'
  | 'GENERAL_LEDGER'
  | 'COA_TRIAL_BALANCE'
  | 'PROFIT_LOSS'
  | 'BALANCE_CASH_FLOW'
  | 'ANNUAL_STATEMENTS'
  | 'EXPENSES'
  | 'AP_BANK_REC'
  | 'MULTI_CURRENCY_FX'
  | 'BUDGETS'
  | 'FIXED_ASSETS'
  | 'PERIODS_GOVERNANCE'
  | 'CONSOLIDATION_OUTBOX'
  | 'ACCOUNTING_SETTINGS';

export interface UnifiedAccountingTabSpec {
  id: UnifiedAccountingTabId;
  labelEn: string;
  labelAr: string;
  treasuryOnly?: boolean;
}

export const UNIFIED_ACCOUNTING_TABS: UnifiedAccountingTabSpec[] = [
  { id: 'INVOICES', labelEn: 'Invoices (AR)', labelAr: 'الفواتير والذمم المدينة' },
  { id: 'GENERAL_LEDGER', labelEn: 'General Ledger', labelAr: 'دفتر الأستاذ العام' },
  { id: 'COA_TRIAL_BALANCE', labelEn: 'COA Tree & Trial Balance', labelAr: 'شجرة الحسابات وميزان المراجعة' },
  { id: 'PROFIT_LOSS', labelEn: 'Profit & Loss (P&L)', labelAr: 'قائمة الدخل (الأرباح والخسائر)' },
  { id: 'BALANCE_CASH_FLOW', labelEn: 'Balance Sheet & Cash Flow', labelAr: 'الميزانية والتدفقات النقدية' },
  { id: 'ANNUAL_STATEMENTS', labelEn: 'Annual Statements', labelAr: 'القوائم السنوية والإقفال' },
  { id: 'EXPENSES', labelEn: 'Expenses & Costing', labelAr: 'المصروفات ومراكز التكلفة' },
  { id: 'AP_BANK_REC', labelEn: 'AP & Bank Rec', labelAr: 'الذمم الدائنة والتسوية البنكية' },
  { id: 'MULTI_CURRENCY_FX', labelEn: 'Multi-Currency FX', labelAr: 'العملات وإعادة التقييم FX' },
  { id: 'BUDGETS', labelEn: 'Budgets', labelAr: 'الموازنات والتنبؤات' },
  { id: 'FIXED_ASSETS', labelEn: 'Fixed Assets', labelAr: 'الأصول الثابتة والإهلاك' },
  { id: 'PERIODS_GOVERNANCE', labelEn: 'Periods & Governance', labelAr: 'الفترات والحوكمة والاعتماد' },
  { id: 'CONSOLIDATION_OUTBOX', labelEn: 'Consolidation & Outbox', labelAr: 'التوحيد المالي والأحداث', treasuryOnly: true },
  { id: 'ACCOUNTING_SETTINGS', labelEn: 'Accounting Settings', labelAr: 'إعدادات المحاسبة' },
];

export interface VoucherJournalRecord extends PostedJournalEntry {
  status?: 'POSTED' | 'REVERSED' | 'DRAFT' | 'PENDING_APPROVAL' | 'REJECTED';
}

export interface VoucherFilterCriteria {
  query?: string;
  accountCode?: string;
  fromDate?: string;
  toDate?: string;
}

export function filterGeneralLedgerVouchers(
  vouchers: VoucherJournalRecord[],
  criteria: VoucherFilterCriteria
): VoucherJournalRecord[] {
  const q = (criteria.query || '').trim().toLowerCase();
  const acct = (criteria.accountCode || '').trim();
  const from = (criteria.fromDate || '').trim();
  const to = (criteria.toDate || '').trim();

  return vouchers.filter((v) => {
    const entryDay = (v.postedAt || '').slice(0, 10);
    if (from && entryDay && entryDay < from) return false;
    if (to && entryDay && entryDay > to) return false;
    if (acct && !(v.lines || []).some((ln) => ln.accountCode === acct)) return false;
    if (q) {
      const hay = [
        v.entryNumber,
        v.referenceType,
        v.referenceId,
        v.descriptionEn,
        v.descriptionAr,
        ...(v.lines || []).map((l) => `${l.accountCode} ${l.memoEn || ''} ${l.memoAr || ''}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function canExecuteVoucherReversal(role: string | undefined, voucherStatus?: string): boolean {
  const r = (role || '').trim().toUpperCase();
  const isTreasury = r === 'SUPER_ADMIN' || r === 'FINANCE_CONTROLLER';
  const st = (voucherStatus || 'POSTED').trim().toUpperCase();
  return isTreasury && st === 'POSTED';
}

interface CoaAccountRow {
  code: string;
  category: string;
  nameEn?: string;
  nameAr?: string;
  name_en?: string;
  name_ar?: string;
}

interface IncomeStatementLine {
  account_code: string;
  account_name: string;
  net_usd_cents: number;
  display_amount: string;
}

interface IncomeStatementPayload {
  display_currency: string;
  total_revenue_cents: number;
  total_expense_cents: number;
  net_income_cents: number;
  display_total_revenue: string;
  display_total_expense: string;
  display_net_income: string;
  revenue_lines: IncomeStatementLine[];
  expense_lines: IncomeStatementLine[];
}

interface ApprovalPolicyPayload {
  manual_journal_threshold_cents: number;
  reversal_requires_approval: boolean;
  period_close_requires_dual_control: boolean;
  max_single_journal_cents: number | null;
}

interface TaxCodeItem {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  tax_type: string;
  country_iso2: string;
  gl_account_code: string;
}

interface CostCenterItem {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  center_type: string;
  is_profit_center: boolean;
}

interface LedgerOverviewPayload {
  journals: VoucherJournalRecord[];
  totals: {
    totalDebitCents: number;
    totalCreditCents: number;
    imbalanceCents: number;
    isBalanced: boolean;
    entriesCount: number;
  };
}

const CONTROL_CODES = new Set(['1100', '2000', '2100']);

const TAB_ICON_MAP: Record<UnifiedAccountingTabId, React.ReactNode> = {
  INVOICES: <Receipt className="w-3.5 h-3.5" />,
  GENERAL_LEDGER: <BookOpenCheck className="w-3.5 h-3.5" />,
  COA_TRIAL_BALANCE: <FolderTree className="w-3.5 h-3.5" />,
  PROFIT_LOSS: <TrendingUp className="w-3.5 h-3.5" />,
  BALANCE_CASH_FLOW: <Scale className="w-3.5 h-3.5" />,
  ANNUAL_STATEMENTS: <FileSpreadsheet className="w-3.5 h-3.5" />,
  EXPENSES: <Layers className="w-3.5 h-3.5" />,
  AP_BANK_REC: <Landmark className="w-3.5 h-3.5" />,
  MULTI_CURRENCY_FX: <Coins className="w-3.5 h-3.5" />,
  BUDGETS: <AlertTriangle className="w-3.5 h-3.5" />,
  FIXED_ASSETS: <Truck className="w-3.5 h-3.5" />,
  PERIODS_GOVERNANCE: <ShieldCheck className="w-3.5 h-3.5" />,
  CONSOLIDATION_OUTBOX: <Building2 className="w-3.5 h-3.5" />,
  ACCOUNTING_SETTINGS: <Settings className="w-3.5 h-3.5" />,
};

interface UnifiedAccountingWorkspaceProps {
  mode: UnifiedAccountingMode;
  initialTab?: UnifiedAccountingTabId;
}

export function UnifiedAccountingWorkspace({
  mode,
  initialTab = 'COA_TRIAL_BALANCE',
}: UnifiedAccountingWorkspaceProps) {
  const { locale, isAr, t, formatMoney, authFetch, user } = useTrucker();
  const [activeTab, setActiveTab] = useState<UnifiedAccountingTabId>(initialTab);

  // COA Tree state
  const [coaRows, setCoaRows] = useState<CoaAccountRow[]>([]);
  // P&L state
  const [pnl, setPnl] = useState<IncomeStatementPayload | null>(null);
  // Accounting Settings state
  const [policy, setPolicy] = useState<ApprovalPolicyPayload | null>(null);
  const [taxCodes, setTaxCodes] = useState<TaxCodeItem[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterItem[]>([]);
  // General Ledger Voucher Register state
  const [glOverview, setGlOverview] = useState<LedgerOverviewPayload | null>(null);
  const [voucherQuery, setVoucherQuery] = useState('');
  const [voucherAccount, setVoucherAccount] = useState('');
  const [voucherFromDate, setVoucherFromDate] = useState('');
  const [voucherToDate, setVoucherToDate] = useState('');
  const [expandedVoucherId, setExpandedVoucherId] = useState<string | null>(null);
  const [selectedVoucherIds, setSelectedVoucherIds] = useState<string[]>([]);
  const [importModalMode, setImportModalMode] = useState<'JOURNAL_ENTRY' | 'OPENING_BALANCE' | null>(null);
  const [recurringDrawerOpen, setRecurringDrawerOpen] = useState(false);
  const [gatewayDrawerOpen, setGatewayDrawerOpen] = useState(false);
  const [voucherDrawerState, setVoucherDrawerState] = useState<{
    open: boolean;
    mode: 'COMPOSE' | 'VIEW';
    voucher: VoucherJournalRecord | null;
  }>({ open: false, mode: 'COMPOSE', voucher: null });
  const [drillAccount, setDrillAccount] = useState<{
    account_code: string;
    account_name: string;
    opening_balance_cents: number;
    closing_balance_cents: number;
    entries: Array<{
      journal_entry_id: string;
      entry_number: string;
      entry_date: string;
      reference_type: string;
      description: string;
      debit_cents: number;
      credit_cents: number;
      running_balance_cents: number;
    }>;
  } | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [glFeedback, setGlFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [loadingSub, setLoadingSub] = useState(false);

  const canSeeConsolidation = useMemo(() => {
    const r = (user?.role || '').toUpperCase();
    return (
      mode === 'SUPER_ADMIN' ||
      mode === 'TENANT_ADMIN' ||
      r === 'SUPER_ADMIN' ||
      r === 'FINANCE_CONTROLLER'
    );
  }, [mode, user?.role]);

  const visibleTabs = useMemo(
    () => UNIFIED_ACCOUNTING_TABS.filter((tab) => !tab.treasuryOnly || canSeeConsolidation),
    [canSeeConsolidation]
  );

  const loadCoaTree = useCallback(async () => {
    const res = await authFetch('/v2/accounting/chart-of-accounts');
    if (res.ok) {
      const d = await res.json();
      setCoaRows(d.accounts || []);
    }
  }, [authFetch]);

  const loadGlVouchers = useCallback(async () => {
    setLoadingSub(true);
    try {
      const res = await authFetch('/v2/accounting/overview');
      if (res.ok) {
        setGlOverview(await res.json());
      }
    } finally {
      setLoadingSub(false);
    }
  }, [authFetch]);

  const loadIncomeStatement = useCallback(async () => {
    setLoadingSub(true);
    try {
      const res = await authFetch(`/v2/accounting/income-statement?locale=${locale}`);
      if (res.ok) {
        setPnl(await res.json());
      }
    } finally {
      setLoadingSub(false);
    }
  }, [authFetch, locale]);

  const loadSettings = useCallback(async () => {
    setLoadingSub(true);
    try {
      const [polRes, taxRes, ccRes] = await Promise.all([
        authFetch('/v2/accounting/policies/approval'),
        authFetch('/v2/accounting/tax/codes'),
        authFetch('/v2/accounting/cost-centers'),
      ]);
      if (polRes.ok) setPolicy(await polRes.json());
      if (taxRes.ok) {
        const d = await taxRes.json();
        setTaxCodes(d.tax_codes || []);
      }
      if (ccRes.ok) {
        const d = await ccRes.json();
        setCostCenters(d.items || []);
      }
    } finally {
      setLoadingSub(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if ((activeTab === 'COA_TRIAL_BALANCE' || activeTab === 'GENERAL_LEDGER') && coaRows.length === 0) {
      void loadCoaTree();
    }
    if (activeTab === 'GENERAL_LEDGER') {
      void loadGlVouchers();
    } else if (activeTab === 'PROFIT_LOSS') {
      void loadIncomeStatement();
    } else if (activeTab === 'ACCOUNTING_SETTINGS') {
      void loadSettings();
    }
  }, [activeTab, coaRows.length, loadCoaTree, loadGlVouchers, loadIncomeStatement, loadSettings]);

  const filteredVouchers = useMemo(
    () =>
      filterGeneralLedgerVouchers(glOverview?.journals || [], {
        query: voucherQuery,
        accountCode: voucherAccount,
        fromDate: voucherFromDate,
        toDate: voucherToDate,
      }),
    [glOverview?.journals, voucherQuery, voucherAccount, voucherFromDate, voucherToDate]
  );

  const toggleSelectVoucher = (id: string) => {
    setSelectedVoucherIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handlePrintSelectedVouchersPdf = () => {
    const selected = filteredVouchers.filter((v) => selectedVoucherIds.includes(v.id));
    if (selected.length === 0) return;
    exportBatchVouchersToPrintablePdf({
      vouchers: selected,
      locale,
      subtitleEn: `Selected Vouchers (${selected.length}) — Trucker OS General Ledger`,
      subtitleAr: `السندات المحددة (${selected.length}) — دفتر الأستاذ العام`,
    });
  };

  const handlePrintRegisterPdf = () => {
    if (filteredVouchers.length === 0) return;
    exportRowsToPrintablePdf({
      titleEn: `General Ledger Register (${filteredVouchers.length} Vouchers)`,
      titleAr: `سجل اليومية العامة (${filteredVouchers.length} سند)`,
      subtitleEn: 'Trucker OS (US GAAP · Immutable Double-Entry)',
      subtitleAr: 'Trucker OS (القيد المزدوج غير القابل للتعديل)',
      locale,
      rows: filteredVouchers.map((v) => ({
        EntryNumber: v.entryNumber,
        Date: v.postedAt.slice(0, 10),
        Status: (v.status || 'POSTED').toUpperCase(),
        RefType: v.referenceType,
        Description: isAr ? v.descriptionAr : v.descriptionEn,
        DebitUsd: (v.totalDebitCents / 100).toFixed(2),
        CreditUsd: (v.totalCreditCents / 100).toFixed(2),
      })),
    });
  };

  const openAccountDrilldown = async (accountCode: string) => {
    setDrillLoading(true);
    try {
      const res = await authFetch(`/v2/accounting/reports/account-ledger/${encodeURIComponent(accountCode)}?locale=${locale}`);
      if (res.ok) {
        setDrillAccount(await res.json());
      }
    } finally {
      setDrillLoading(false);
    }
  };

  const handlePrintVoucherPdf = (v: VoucherJournalRecord) => {
    exportRowsToPrintablePdf({
      titleEn: `Journal Voucher ${v.entryNumber}`,
      titleAr: `سند قيد محاسبي ${v.entryNumber}`,
      subtitleEn: `${v.referenceType} · ${v.postedAt.slice(0, 10)} · ${v.descriptionEn}`,
      subtitleAr: `${v.referenceType} · ${v.postedAt.slice(0, 10)} · ${v.descriptionAr}`,
      rows: (v.lines || []).map((ln) => ({
        Account: `${ln.accountCode} ${isAr ? ln.accountNameAr : ln.accountNameEn}`,
        Memo: (isAr ? ln.memoAr : ln.memoEn) || '—',
        Debit: formatMoney(ln.debitCents),
        Credit: formatMoney(ln.creditCents),
      })),
      locale,
    });
  };

  const handleReverseVoucher = async (v: VoucherJournalRecord) => {
    if (!canExecuteVoucherReversal(user?.role, v.status)) return;
    setReversingId(v.id);
    setGlFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/journals/${v.id}/reverse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason_en: `Controller reversal of ${v.entryNumber}`,
          reason_ar: `قيد عكسي معتمد للسند ${v.entryNumber}`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setGlFeedback({
          kind: 'err',
          text: data.detail || t('Reversal rejected by ledger guard.', 'تم رفض القيد العكسي.'),
        });
      } else {
        setGlFeedback({
          kind: 'ok',
          text: t(
            `Mirror reversal posted: ${data.entry_number || 'REVERSED'} (original entry remains immutable).`,
            `تم ترحيل القيد العكسي بنجاح: ${data.entry_number || 'REVERSED'} (مع بقاء القيد الأصلي غير قابل للتعديل).`
          ),
        });
        await loadGlVouchers();
      }
    } finally {
      setReversingId(null);
    }
  };

  const coaGrouped = useMemo(() => {
    const groups: Record<string, CoaAccountRow[]> = {
      ASSET: [],
      LIABILITY: [],
      EQUITY: [],
      REVENUE: [],
      EXPENSE: [],
    };
    for (const row of coaRows) {
      const cat = (row.category || 'ASSET').toUpperCase();
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(row);
    }
    return groups;
  }, [coaRows]);

  const escrowMode: 'SUPER_ADMIN' | 'SHIPPER' | 'CARRIER' =
    mode === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : mode === 'SHIPPER' ? 'SHIPPER' : 'CARRIER';

  return (
    <div className="space-y-5" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Unified Obsidian + Amber/Gold Navigation Strip */}
      <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/10 p-4 sm:p-5 space-y-3.5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold flex items-center gap-2 text-[var(--text-primary)]">
              <FileText className="w-4 h-4 text-amber-400" />
              <span>
                {t(
                  'Enterprise Accounting Suite (US GAAP & IAS/IFRS)',
                  'منظومة المحاسبة المؤسسية المتكاملة (US GAAP & IAS/IFRS)'
                )}
              </span>
            </h2>
            <p className="text-xs theme-muted">
              {t(
                'PostgreSQL-backed Double-Entry GL, Subledgers, Financial Statements, Budgets, Fixed Assets & Consolidation.',
                'دفتر أستاذ مزدوج القيد على PostgreSQL، ذمم، قوائم مالية، موازنات، أصول ثابتة، وتوحيد مالي.'
              )}
            </p>
          </div>
          <span className="rounded-full bg-emerald-500/15 border border-emerald-500/35 px-3 py-1 text-[11px] font-extrabold text-emerald-400">
            {mode === 'SUPER_ADMIN'
              ? t('Global Platform Scope', 'نطاق المنصة العام')
              : t('Isolated Tenant Scope', 'نطاق المؤسسة المعزول')}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {visibleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  active
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'bg-slate-950/60 border border-[var(--border-subtle)] theme-muted hover:text-amber-300 hover:border-amber-500/40'
                }`}
              >
                {TAB_ICON_MAP[tab.id]}
                <span>{isAr ? tab.labelAr : tab.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      {(activeTab === 'INVOICES' || activeTab === 'AP_BANK_REC' || activeTab === 'MULTI_CURRENCY_FX') && (
        <Phase2AccountingDeskPanel />
      )}

      {activeTab === 'GENERAL_LEDGER' && (
        <div className="space-y-5">
          {/* trading-ye-Inspired General Ledger Voucher Register */}
          <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/5 p-5 shadow-lg space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                  <BookOpenCheck className="h-4 w-4 text-amber-400" />
                  {t('General Ledger Voucher Register (Immutable Double-Entry)', 'سجل القيود والسندات المحاسبية (القيد المزدوج غير القابل للتعديل)')}
                </h3>
                <p className="text-xs theme-muted">
                  {t('Search JV/JE vouchers, inspect lines, export PDF, or post mirror reversals (Controller/Super Admin).', 'ابحث في سندات القيد، استعرض الأسطر، صدّر PDF، أو أنشئ قيداً عكسياً معتمداً.')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {glOverview && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold border ${
                      glOverview.totals.isBalanced
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                        : 'bg-rose-500/15 border-rose-500/40 text-rose-400'
                    }`}
                  >
                    <Scale className="w-3.5 h-3.5" />
                    {glOverview.totals.isBalanced
                      ? t('DR == CR · 0 Drift', 'المدين == الدائن · صفر انحراف')
                      : t('DR != CR Imbalance', 'يوجد فرق توازن')}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setVoucherDrawerState({ open: true, mode: 'COMPOSE', voucher: null })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                >
                  <Scale className="h-3.5 w-3.5" />
                  {t('Balanced Voucher (1010/1000)', 'سند متوازن (1010/1000)')}
                </button>
                <button
                  type="button"
                  onClick={() => setRecurringDrawerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-slate-950/60 px-3 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  {t('Recurring & Auto-Rev', 'القيود الدورية والعكسية')}
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalMode('JOURNAL_ENTRY')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {t('Import CSV/XLSX', 'استيراد CSV/XLSX')}
                </button>
                <button
                  type="button"
                  disabled={filteredVouchers.length === 0}
                  onClick={handlePrintRegisterPdf}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 px-3 py-1.5 text-xs font-bold theme-muted hover:text-amber-300 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  {t('Print Register PDF', 'طباعة السجل PDF')}
                </button>
                <button
                  type="button"
                  disabled={selectedVoucherIds.length === 0}
                  onClick={handlePrintSelectedVouchersPdf}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-extrabold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  {t(`Batch PDF (${selectedVoucherIds.length})`, `طباعة مجمعة (${selectedVoucherIds.length})`)}
                </button>
                <button
                  type="button"
                  onClick={() => void loadGlVouchers()}
                  disabled={loadingSub}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSub ? 'animate-spin' : ''}`} />
                  {t('Sync Vouchers', 'تحديث السندات')}
                </button>
              </div>
            </div>

            {glFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
                  glFeedback.kind === 'ok'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                }`}
              >
                {glFeedback.text}
              </div>
            )}

            {/* Search, Account & Date Filters */}
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="w-3.5 h-3.5 theme-muted absolute top-2.5 start-3 pointer-events-none" />
                <input
                  value={voucherQuery}
                  onChange={(e) => setVoucherQuery(e.target.value)}
                  placeholder={t('Search JV-*, JE-*, ref, memo...', 'بحث برقم السند أو المرجع أو البيان...')}
                  className="theme-input rounded-xl ps-8 pe-3 py-2 text-xs w-full"
                />
              </div>
              <select
                value={voucherAccount}
                onChange={(e) => setVoucherAccount(e.target.value)}
                className="theme-input rounded-xl px-3 py-2 text-xs w-full"
              >
                <option value="">{t('All GL Accounts', 'جميع الحسابات')}</option>
                {coaRows.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {isAr ? a.nameAr || a.name_ar : a.nameEn || a.name_en}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={voucherFromDate}
                onChange={(e) => setVoucherFromDate(e.target.value)}
                aria-label={t('From Date', 'من تاريخ')}
                className="theme-input rounded-xl px-3 py-2 text-xs w-full"
              />
              <input
                type="date"
                value={voucherToDate}
                onChange={(e) => setVoucherToDate(e.target.value)}
                aria-label={t('To Date', 'إلى تاريخ')}
                className="theme-input rounded-xl px-3 py-2 text-xs w-full"
              />
            </div>

            {/* Batch Selection Bar */}
            {filteredVouchers.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] theme-muted px-1">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedVoucherIds(
                        selectedVoucherIds.length === filteredVouchers.length
                          ? []
                          : filteredVouchers.map((v) => v.id)
                      )
                    }
                    className="font-bold text-amber-300 hover:underline cursor-pointer"
                  >
                    {selectedVoucherIds.length === filteredVouchers.length
                      ? t('Clear Selection', 'إلغاء التحديد')
                      : t(`Select All (${filteredVouchers.length})`, `تحديد الكل (${filteredVouchers.length})`)}
                  </button>
                  <span>
                    {t(`${selectedVoucherIds.length} selected for batch PDF`, `${selectedVoucherIds.length} محدد للطباعة المجمعة`)}
                  </span>
                </div>
              </div>
            )}

            {/* Expandable Voucher Cards */}
            <div className="space-y-2.5">
              {filteredVouchers.map((v) => {
                const isExpanded = expandedVoucherId === v.id;
                const isSelected = selectedVoucherIds.includes(v.id);
                const statusLabel = (v.status || 'POSTED').toUpperCase();
                const allowReverse = canExecuteVoucherReversal(user?.role, statusLabel);
                return (
                  <div
                    key={v.id}
                    className={`rounded-xl border bg-slate-950/60 overflow-hidden ${
                      isSelected ? 'border-amber-500/50' : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectVoucher(v.id)}
                        aria-label={`Select ${v.entryNumber}`}
                        className="h-3.5 w-3.5 accent-amber-500 cursor-pointer shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() => setExpandedVoucherId(isExpanded ? null : v.id)}
                        className="flex items-center gap-2.5 text-start cursor-pointer min-w-0 flex-1"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 theme-muted shrink-0" />
                        )}
                        <span className="font-mono text-xs font-extrabold text-amber-400" dir="ltr">
                          {v.entryNumber}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold border ${
                            statusLabel === 'REVERSED'
                              ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          }`}
                        >
                          {statusLabel}
                        </span>
                        <span className="text-xs text-[var(--text-primary)] truncate">
                          {isAr ? v.descriptionAr : v.descriptionEn}
                        </span>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono theme-muted" dir="ltr">
                          {v.postedAt.slice(0, 10)}
                        </span>
                        <span className="text-xs font-mono font-extrabold text-emerald-400" dir="ltr">
                          {formatMoney(v.totalDebitCents)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setVoucherDrawerState({ open: true, mode: 'VIEW', voucher: v })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-slate-950/60 px-2 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
                        >
                          <FileText className="w-3 h-3" /> {t('Official Voucher', 'السند الرسمي')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintVoucherPdf(v)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-bold theme-muted hover:text-amber-300 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" /> PDF
                        </button>
                        {allowReverse && (
                          <button
                            type="button"
                            disabled={reversingId === v.id}
                            onClick={() => void handleReverseVoucher(v)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            {reversingId === v.id
                              ? t('Reversing...', 'جاري العكس...')
                              : t('Reversal Entry', 'قيد عكسي')}
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-white/10 bg-slate-950/80 px-4 py-3 overflow-x-auto">
                        <table className="min-w-full text-xs">
                          <thead className="theme-muted border-b border-white/10">
                            <tr>
                              <th className="py-1.5 text-start">{t('GL Account', 'الحساب')}</th>
                              <th className="py-1.5 text-start">{t('Memo', 'البيان')}</th>
                              <th className="py-1.5 text-end">{t('Debit', 'مدين')}</th>
                              <th className="py-1.5 text-end">{t('Credit', 'دائن')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {(v.lines || []).map((ln, idx) => (
                              <tr key={`${v.id}-${ln.accountCode}-${idx}`}>
                                <td className="py-1.5">
                                  <span className="font-mono font-bold text-amber-400 me-1.5">{ln.accountCode}</span>
                                  <span>{isAr ? ln.accountNameAr : ln.accountNameEn}</span>
                                </td>
                                <td className="py-1.5 theme-muted">{(isAr ? ln.memoAr : ln.memoEn) || '—'}</td>
                                <td className="py-1.5 text-end font-mono" dir="ltr">
                                  {ln.debitCents > 0 ? formatMoney(ln.debitCents) : '—'}
                                </td>
                                <td className="py-1.5 text-end font-mono" dir="ltr">
                                  {ln.creditCents > 0 ? formatMoney(ln.creditCents) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}

              {filteredVouchers.length === 0 && (
                <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-5 text-center text-xs theme-muted">
                  {t('No vouchers match the active filters.', 'لا توجد سندات مطابقة لمعايير البحث.')}
                </div>
              )}
            </div>
          </div>

          <Phase3StatementsAndClosePanel />
        </div>
      )}

      {activeTab === 'COA_TRIAL_BALANCE' && (
        <div className="space-y-5">
          {/* Hierarchical Obsidian + Amber COA Tree */}
          <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/5 p-5 shadow-lg space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                <FolderTree className="h-4 w-4 text-amber-400" />
                {t('Chart of Accounts Tree (Canonical 40+ Accounts)', 'شجرة دليل الحسابات الموحد')}
              </h3>
              <button
                type="button"
                onClick={() => void loadCoaTree()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 px-3 py-1.5 text-xs font-bold theme-muted hover:text-amber-300 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Refresh COA', 'تحديث الدليل')}
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {Object.entries(coaGrouped).map(([cat, rows]) => (
                <div key={cat} className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3.5 space-y-2">
                  <div className="text-xs font-extrabold uppercase tracking-wider text-amber-400 border-b border-white/10 pb-1.5">
                    {cat} ({rows.length})
                  </div>
                  <ul className="space-y-1 max-h-56 overflow-y-auto text-xs">
                    {rows.map((acc) => (
                      <li key={acc.code} className="flex items-center justify-between gap-2 py-0.5">
                        <span className="truncate text-[var(--text-primary)]">
                          <span className="font-mono font-bold text-amber-300 me-1.5">{acc.code}</span>
                          {isAr ? acc.nameAr || acc.name_ar : acc.nameEn || acc.name_en}
                        </span>
                        {CONTROL_CODES.has(acc.code) && (
                          <span className="shrink-0 rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300">
                            CTRL
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          <AccountingEscrowLedgerPanel mode={escrowMode} />
        </div>
      )}

      {activeTab === 'PROFIT_LOSS' && (
        <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/5 p-5 shadow-lg space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                {t('Income Statement — Profit & Loss (P&L)', 'قائمة الدخل — الأرباح والخسائر')}
              </h3>
              <p className="text-xs theme-muted">
                {t('Live PostgreSQL revenue & expense aggregation (excluding drafts/pending approvals).', 'تجميع مباشر من PostgreSQL للإيرادات والمصروفات المرحلة.')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadIncomeStatement()}
              disabled={loadingSub}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSub ? 'animate-spin' : ''}`} />
              {t('Refresh', 'تحديث')}
            </button>
          </div>

          {pnl ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                  <div className="text-xs theme-muted">{t('Total Revenue', 'إجمالي الإيرادات')}</div>
                  <div className="text-lg font-extrabold text-emerald-400 font-mono" dir="ltr">
                    {pnl.display_total_revenue || formatMoney(pnl.total_revenue_cents)}
                  </div>
                </div>
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5">
                  <div className="text-xs theme-muted">{t('Total Expenses', 'إجمالي المصروفات')}</div>
                  <div className="text-lg font-extrabold text-rose-400 font-mono" dir="ltr">
                    {pnl.display_total_expense || formatMoney(pnl.total_expense_cents)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
                  <div className="text-xs theme-muted">{t('Net Income / (Loss)', 'صافي الربح / (الخسارة)')}</div>
                  <div className="text-lg font-extrabold text-amber-300 font-mono" dir="ltr">
                    {pnl.display_net_income || formatMoney(pnl.net_income_cents)}
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3.5 space-y-2">
                  <div className="text-xs font-extrabold uppercase text-emerald-400">{t('Revenue Lines', 'بنود الإيرادات')}</div>
                  {(pnl.revenue_lines || []).map((ln) => (
                    <button
                      key={ln.account_code}
                      type="button"
                      onClick={() => void openAccountDrilldown(ln.account_code)}
                      className="w-full flex justify-between text-xs border-b border-white/10 py-1 hover:bg-amber-500/10 rounded px-1 cursor-pointer text-start"
                    >
                      <span><strong className="font-mono text-amber-300 me-1.5">{ln.account_code}</strong>{ln.account_name}</span>
                      <span className="font-mono font-semibold text-emerald-300" dir="ltr">{ln.display_amount}</span>
                    </button>
                  ))}
                  {(!pnl.revenue_lines || pnl.revenue_lines.length === 0) && (
                    <div className="text-xs theme-muted">{t('No posted revenue yet.', 'لا توجد إيرادات مرحلة بعد.')}</div>
                  )}
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3.5 space-y-2">
                  <div className="text-xs font-extrabold uppercase text-rose-400">{t('Expense Lines', 'بنود المصروفات')}</div>
                  {(pnl.expense_lines || []).map((ln) => (
                    <button
                      key={ln.account_code}
                      type="button"
                      onClick={() => void openAccountDrilldown(ln.account_code)}
                      className="w-full flex justify-between text-xs border-b border-white/10 py-1 hover:bg-amber-500/10 rounded px-1 cursor-pointer text-start"
                    >
                      <span><strong className="font-mono text-amber-300 me-1.5">{ln.account_code}</strong>{ln.account_name}</span>
                      <span className="font-mono font-semibold text-rose-300" dir="ltr">{ln.display_amount}</span>
                    </button>
                  ))}
                  {(!pnl.expense_lines || pnl.expense_lines.length === 0) && (
                    <div className="text-xs theme-muted">{t('No posted expenses yet.', 'لا توجد مصروفات مرحلة بعد.')}</div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs theme-muted">{t('Loading income statement...', 'جاري تحميل قائمة الدخل...')}</div>
          )}
        </div>
      )}

      {(activeTab === 'BALANCE_CASH_FLOW' ||
        activeTab === 'ANNUAL_STATEMENTS' ||
        activeTab === 'PERIODS_GOVERNANCE') && (
        <div className="space-y-4">
          {activeTab === 'PERIODS_GOVERNANCE' && (
            <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/60 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-extrabold text-amber-400">
                  {t('Opening-Balance & Period-Adjustment CSV/XLSX Import', 'استيراد الأرصدة الافتتاحية وقيود التسوية (CSV/XLSX)')}
                </div>
                <div className="text-[11px] theme-muted">
                  {t('Dry-run validated opening balances submitted via Maker-Checker SoD workflow.', 'تحقق تجريبي للأرصدة الافتتاحية مع الالتزام الكامل بالرقابة الثنائية.')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setImportModalMode('OPENING_BALANCE')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {t('Opening Balance Wizard', 'معالج الأرصدة الافتتاحية')}
              </button>
            </div>
          )}
          <Phase3StatementsAndClosePanel />
        </div>
      )}

      {(activeTab === 'EXPENSES' || activeTab === 'BUDGETS' || activeTab === 'FIXED_ASSETS') && (
        <Phase4CostBudgetAssetsPanel />
      )}

      {activeTab === 'CONSOLIDATION_OUTBOX' && canSeeConsolidation && <Phase5ConsolidationOutboxPanel />}

      {activeTab === 'ACCOUNTING_SETTINGS' && (
        <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/5 p-5 shadow-lg space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <Settings className="h-4 w-4 text-amber-400" />
              {t('Accounting Settings: Approval Policy, Tax Codes & Cost Centers', 'إعدادات المحاسبة: سياسات الاعتماد، الضرائب، ومراكز التكلفة')}
            </h3>
            <button
              type="button"
              onClick={() => void loadSettings()}
              disabled={loadingSub}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSub ? 'animate-spin' : ''}`} />
              {t('Refresh', 'تحديث')}
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-4 space-y-2 text-xs">
              <div className="font-extrabold text-amber-400">{t('Maker-Checker SoD Policy', 'سياسة الرقابة الثنائية')}</div>
              {policy ? (
                <ul className="space-y-1.5 theme-muted">
                  <li>{t('Manual Journal Threshold', 'حد القيد اليدوي')}: <strong className="text-[var(--text-primary)]">{formatMoney(policy.manual_journal_threshold_cents)}</strong></li>
                  <li>{t('Reversal Approval', 'اعتماد العكس')}: <strong className="text-emerald-400">{policy.reversal_requires_approval ? 'REQUIRED' : 'OPTIONAL'}</strong></li>
                  <li>{t('Period Close Dual Control', 'رقابة إقفال الفترة')}: <strong className="text-emerald-400">{policy.period_close_requires_dual_control ? 'ENFORCED' : 'STANDARD'}</strong></li>
                </ul>
              ) : (
                <div className="theme-muted">{t('Loading policy...', 'جاري التحميل...')}</div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-4 space-y-2 text-xs">
              <div className="font-extrabold text-amber-400">{t(`Active Tax Codes (${taxCodes.length})`, `أكواد الضرائب النشطة (${taxCodes.length})`)}</div>
              <ul className="space-y-1 max-h-44 overflow-y-auto theme-muted">
                {taxCodes.map((tc) => (
                  <li key={tc.id} className="flex justify-between">
                    <span className="font-mono font-bold text-[var(--text-primary)]">{tc.code}</span>
                    <span>{tc.country_iso2} · GL {tc.gl_account_code}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-4 space-y-2 text-xs">
              <div className="font-extrabold text-amber-400">{t(`Cost & Profit Centers (${costCenters.length})`, `مراكز التكلفة والربحية (${costCenters.length})`)}</div>
              <ul className="space-y-1 max-h-44 overflow-y-auto theme-muted">
                {costCenters.map((cc) => (
                  <li key={cc.id} className="flex justify-between">
                    <span className="font-mono font-bold text-[var(--text-primary)]">{cc.code}</span>
                    <span>{cc.center_type}</span>
                  </li>
                ))}
                {costCenters.length === 0 && (
                  <li className="theme-muted">{t('No cost centers created yet.', 'لا توجد مراكز تكلفة بعد.')}</li>
                )}
              </ul>
            </div>
          </div>

          {/* Wave 4 Party Billing Gates & Encrypted Payment Gateways Card */}
          <div className="rounded-xl border border-amber-500/30 bg-slate-950/60 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <div className="font-extrabold text-amber-400">
                {t(`Party Billing Gates, Vaults & Encrypted Payment Gateways (${mode})`, `بوابات الدفع المشفرة والخزائن المالية (${mode})`)}
              </div>
              <div className="text-[11px] theme-muted">
                {t(
                  'Configure Kuraimi, Qutaibi, Jawali, Flosak, Jeeb, OneCash, and Bank Wire rails with AES-256-GCM write-only secrets.',
                  'تهيئة قنوات الكريمي، القطيبي، جوالي، فلوسك، جيب، ون كاش والحوالات البنكية مع تشفير المفاتيح.'
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setGatewayDrawerOpen(true)}
              className="rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              {t('Manage Vaults & Gateways', 'إدارة الخزائن والبوابات')}
            </button>
          </div>
        </div>
      )}

      {/* CSV/XLSX Journal & Opening-Balance Import Wizard */}
      <JournalCsvImportModal
        open={importModalMode !== null}
        defaultMode={importModalMode || 'JOURNAL_ENTRY'}
        onClose={() => setImportModalMode(null)}
        onImported={() => {
          void loadGlVouchers();
        }}
      />

      {/* Wave 3 SoD-Compliant Recurring & Auto-Reversing Journal Drawer */}
      <RecurringJournalDrawer
        open={recurringDrawerOpen}
        onClose={() => setRecurringDrawerOpen(false)}
        onBatchExecuted={() => {
          void loadGlVouchers();
        }}
      />

      {/* Wave 4 Treasury Vaults & Encrypted Payment Gateways Drawer */}
      <TreasuryVaultAndGatewayDrawer
        open={gatewayDrawerOpen}
        initialTab="GATEWAY"
        onClose={() => setGatewayDrawerOpen(false)}
      />

      {/* Wave 1 Official Printable Bilingual Voucher & Balanced Voucher Grid Drawer */}
      <OfficialVoucherDocumentDrawer
        open={voucherDrawerState.open}
        mode={voucherDrawerState.mode}
        voucher={voucherDrawerState.voucher}
        onClose={() => setVoucherDrawerState((s) => ({ ...s, open: false }))}
        onVoucherPosted={() => {
          void loadGlVouchers();
        }}
      />

      {/* Report -> JV Drill-Down Modal */}
      {(drillAccount || drillLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="theme-card w-full max-w-4xl max-h-[85vh] overflow-y-auto rounded-2xl border border-amber-500/30 bg-[#0F172A] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-amber-400">
                  {drillAccount
                    ? `${drillAccount.account_code} — ${drillAccount.account_name}`
                    : t('Loading Account Ledger...', 'جاري تحميل كشف الحساب...')}
                </h3>
                {drillAccount && (
                  <p className="text-xs theme-muted">
                    {t('Opening', 'الافتتاحي')}: {formatMoney(drillAccount.opening_balance_cents)} →{' '}
                    {t('Closing', 'الختامي')}: <strong className="text-emerald-400">{formatMoney(drillAccount.closing_balance_cents)}</strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDrillAccount(null)}
                className="rounded-lg border border-white/10 p-1.5 theme-muted hover:text-amber-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {drillAccount && (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-slate-950/60">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-950/80 theme-muted border-b border-white/10">
                    <tr>
                      <th className="px-3 py-2 text-start">Date</th>
                      <th className="px-3 py-2 text-start">Entry #</th>
                      <th className="px-3 py-2 text-start">Description</th>
                      <th className="px-3 py-2 text-end">Debit</th>
                      <th className="px-3 py-2 text-end">Credit</th>
                      <th className="px-3 py-2 text-end">Running</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {drillAccount.entries.map((e, idx) => (
                      <tr key={`${e.journal_entry_id}-${idx}`}>
                        <td className="px-3 py-1.5 font-mono">{e.entry_date}</td>
                        <td className="px-3 py-1.5 font-mono text-amber-300">{e.entry_number}</td>
                        <td className="px-3 py-1.5">{e.description}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{e.debit_cents > 0 ? formatMoney(e.debit_cents) : '—'}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{e.credit_cents > 0 ? formatMoney(e.credit_cents) : '—'}</td>
                        <td className="px-3 py-1.5 text-end font-mono font-bold text-emerald-400">{formatMoney(e.running_balance_cents)}</td>
                      </tr>
                    ))}
                    {drillAccount.entries.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-center theme-muted">
                          {t('No posted vouchers for this GL account.', 'لا توجد قيود مرحلة لهذا الحساب.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
