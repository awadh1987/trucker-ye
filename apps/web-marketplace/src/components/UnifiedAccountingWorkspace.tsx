'use client';

/**
 * Trucker OS (trucker-ye.online) — Phase 7 Unified EEMP-Style Accounting Workspace
 *
 * Mounts and connects ALL Phases 1–5 accounting modules into one cohesive, bilingual (EN/AR)
 * 14-tab workspace for Super Admins, Tenant Admins, Shippers, and Carriers:
 *  1. Invoices (AR)               8. AP & Bank Rec
 *  2. General Ledger              9. Multi-Currency FX
 *  3. COA Tree & Trial Balance   10. Budgets
 *  4. Profit & Loss (P&L)        11. Fixed Assets
 *  5. Balance Sheet & Cash Flow  12. Periods & Governance
 *  6. Annual Statements          13. Consolidation & Outbox
 *  7. Expenses                   14. Accounting Settings
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Building2,
  Coins,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Landmark,
  Layers,
  Receipt,
  RefreshCw,
  Scale,
  Settings,
  ShieldCheck,
  TrendingUp,
  Truck,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { AccountingEscrowLedgerPanel } from './AccountingEscrowLedgerPanel';
import { Phase2AccountingDeskPanel } from './Phase2AccountingDeskPanel';
import { Phase3StatementsAndClosePanel } from './Phase3StatementsAndClosePanel';
import { Phase4CostBudgetAssetsPanel } from './Phase4CostBudgetAssetsPanel';
import { Phase5ConsolidationOutboxPanel } from './Phase5ConsolidationOutboxPanel';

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
    if (activeTab === 'COA_TRIAL_BALANCE' && coaRows.length === 0) {
      void loadCoaTree();
    } else if (activeTab === 'PROFIT_LOSS') {
      void loadIncomeStatement();
    } else if (activeTab === 'ACCOUNTING_SETTINGS') {
      void loadSettings();
    }
  }, [activeTab, coaRows.length, loadCoaTree, loadIncomeStatement, loadSettings]);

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
      {/* Unified EEMP-Style Navigation Strip */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-500" />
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
          <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-bold text-emerald-500">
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
                    : 'border border-[var(--border-subtle)] theme-muted hover:text-[var(--text-primary)] hover:border-amber-500/40'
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

      {activeTab === 'COA_TRIAL_BALANCE' && (
        <div className="space-y-5">
          {/* Hierarchical COA Tree */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FolderTree className="h-4 w-4 text-amber-600" />
                {t('Chart of Accounts Tree (Canonical 40+ Accounts)', 'شجرة دليل الحسابات الموحد')}
              </h3>
              <button
                type="button"
                onClick={() => void loadCoaTree()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Refresh COA', 'تحديث الدليل')}
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {Object.entries(coaGrouped).map(([cat, rows]) => (
                <div key={cat} className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                  <div className="text-xs font-extrabold uppercase tracking-wide text-slate-700 border-b border-slate-100 pb-1">
                    {cat} ({rows.length})
                  </div>
                  <ul className="space-y-1 max-h-56 overflow-y-auto text-xs">
                    {rows.map((acc) => (
                      <li key={acc.code} className="flex items-center justify-between gap-2 py-0.5">
                        <span className="truncate text-slate-800">
                          <span className="font-mono font-bold text-slate-950 me-1.5">{acc.code}</span>
                          {isAr ? acc.nameAr || acc.name_ar : acc.nameEn || acc.name_en}
                        </span>
                        {CONTROL_CODES.has(acc.code) && (
                          <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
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
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-600" />
                {t('Income Statement — Profit & Loss (P&L)', 'قائمة الدخل — الأرباح والخسائر')}
              </h3>
              <p className="text-xs text-slate-500">
                {t('Live PostgreSQL revenue & expense aggregation (excluding drafts/pending approvals).', 'تجميع مباشر من PostgreSQL للإيرادات والمصروفات المرحلة.')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadIncomeStatement()}
              disabled={loadingSub}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSub ? 'animate-spin' : ''}`} />
              {t('Refresh', 'تحديث')}
            </button>
          </div>

          {pnl ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                  <div className="text-xs text-slate-600">{t('Total Revenue', 'إجمالي الإيرادات')}</div>
                  <div className="text-lg font-extrabold text-emerald-700 font-mono" dir="ltr">
                    {pnl.display_total_revenue || formatMoney(pnl.total_revenue_cents)}
                  </div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3">
                  <div className="text-xs text-slate-600">{t('Total Expenses', 'إجمالي المصروفات')}</div>
                  <div className="text-lg font-extrabold text-rose-700 font-mono" dir="ltr">
                    {pnl.display_total_expense || formatMoney(pnl.total_expense_cents)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs text-slate-600">{t('Net Income / (Loss)', 'صافي الربح / (الخسارة)')}</div>
                  <div className="text-lg font-extrabold text-slate-900 font-mono" dir="ltr">
                    {pnl.display_net_income || formatMoney(pnl.net_income_cents)}
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="text-xs font-bold uppercase text-emerald-700">{t('Revenue Lines', 'بنود الإيرادات')}</div>
                  {(pnl.revenue_lines || []).map((ln) => (
                    <div key={ln.account_code} className="flex justify-between text-xs border-b border-slate-100 py-1">
                      <span><strong className="font-mono me-1.5">{ln.account_code}</strong>{ln.account_name}</span>
                      <span className="font-mono font-semibold" dir="ltr">{ln.display_amount}</span>
                    </div>
                  ))}
                  {(!pnl.revenue_lines || pnl.revenue_lines.length === 0) && (
                    <div className="text-xs text-slate-400">{t('No posted revenue yet.', 'لا توجد إيرادات مرحلة بعد.')}</div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="text-xs font-bold uppercase text-rose-700">{t('Expense Lines', 'بنود المصروفات')}</div>
                  {(pnl.expense_lines || []).map((ln) => (
                    <div key={ln.account_code} className="flex justify-between text-xs border-b border-slate-100 py-1">
                      <span><strong className="font-mono me-1.5">{ln.account_code}</strong>{ln.account_name}</span>
                      <span className="font-mono font-semibold" dir="ltr">{ln.display_amount}</span>
                    </div>
                  ))}
                  {(!pnl.expense_lines || pnl.expense_lines.length === 0) && (
                    <div className="text-xs text-slate-400">{t('No posted expenses yet.', 'لا توجد مصروفات مرحلة بعد.')}</div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">{t('Loading income statement...', 'جاري تحميل قائمة الدخل...')}</div>
          )}
        </div>
      )}

      {(activeTab === 'GENERAL_LEDGER' ||
        activeTab === 'BALANCE_CASH_FLOW' ||
        activeTab === 'ANNUAL_STATEMENTS' ||
        activeTab === 'PERIODS_GOVERNANCE') && <Phase3StatementsAndClosePanel />}

      {(activeTab === 'EXPENSES' || activeTab === 'BUDGETS' || activeTab === 'FIXED_ASSETS') && (
        <Phase4CostBudgetAssetsPanel />
      )}

      {activeTab === 'CONSOLIDATION_OUTBOX' && canSeeConsolidation && <Phase5ConsolidationOutboxPanel />}

      {activeTab === 'ACCOUNTING_SETTINGS' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Settings className="h-4 w-4 text-slate-700" />
              {t('Accounting Settings: Approval Policy, Tax Codes & Cost Centers', 'إعدادات المحاسبة: سياسات الاعتماد، الضرائب، ومراكز التكلفة')}
            </h3>
            <button
              type="button"
              onClick={() => void loadSettings()}
              disabled={loadingSub}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSub ? 'animate-spin' : ''}`} />
              {t('Refresh', 'تحديث')}
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
              <div className="font-bold text-slate-900">{t('Maker-Checker SoD Policy', 'سياسة الرقابة الثنائية')}</div>
              {policy ? (
                <ul className="space-y-1 text-slate-600">
                  <li>{t('Manual Journal Threshold', 'حد القيد اليدوي')}: <strong>{formatMoney(policy.manual_journal_threshold_cents)}</strong></li>
                  <li>{t('Reversal Approval', 'اعتماد العكس')}: <strong>{policy.reversal_requires_approval ? 'REQUIRED' : 'OPTIONAL'}</strong></li>
                  <li>{t('Period Close Dual Control', 'رقابة إقفال الفترة')}: <strong>{policy.period_close_requires_dual_control ? 'ENFORCED' : 'STANDARD'}</strong></li>
                </ul>
              ) : (
                <div className="text-slate-400">{t('Loading policy...', 'جاري التحميل...')}</div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
              <div className="font-bold text-slate-900">{t(`Active Tax Codes (${taxCodes.length})`, `أكواد الضرائب النشطة (${taxCodes.length})`)}</div>
              <ul className="space-y-1 max-h-44 overflow-y-auto text-slate-600">
                {taxCodes.map((tc) => (
                  <li key={tc.id} className="flex justify-between">
                    <span className="font-mono font-semibold text-slate-800">{tc.code}</span>
                    <span>{tc.country_iso2} · GL {tc.gl_account_code}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
              <div className="font-bold text-slate-900">{t(`Cost & Profit Centers (${costCenters.length})`, `مراكز التكلفة والربحية (${costCenters.length})`)}</div>
              <ul className="space-y-1 max-h-44 overflow-y-auto text-slate-600">
                {costCenters.map((cc) => (
                  <li key={cc.id} className="flex justify-between">
                    <span className="font-mono font-semibold text-slate-800">{cc.code}</span>
                    <span>{cc.center_type}</span>
                  </li>
                ))}
                {costCenters.length === 0 && (
                  <li className="text-slate-400">{t('No cost centers created yet.', 'لا توجد مراكز تكلفة بعد.')}</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
