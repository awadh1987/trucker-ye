'use client';

/**
 * Trucker OS (trucker-ye.online) — Phase 4 Accounting Desk Panel
 *
 * Bilingual (EN/AR) operational controls for:
 * 1. Corridor / Truck / Shipment / Tender Cost & Profit Centers & Profitability
 * 2. Annual & Cost-Center Budgets, Variance Alerts & Rolling Forecasts
 * 3. Fleet Fixed Assets Register (IAS 16 Capitalization, Depreciation, Transfers, Disposals & IAS 36 Impairment)
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  FileSpreadsheet,
  Layers,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { exportMultiSheetExcel } from '../lib/excelPdfToolkit';

type Phase4Tab = 'PROFITABILITY' | 'BUDGETS' | 'ASSETS';

interface ProfitabilityItem {
  dimension_key: string;
  label_code: string;
  label_en: string;
  label_ar: string;
  revenue_cents: number;
  direct_cost_cents: number;
  overhead_expense_cents: number;
  gross_profit_cents: number;
  net_profit_cents: number;
  net_margin_pct: number;
}

interface BudgetSummaryItem {
  id: string;
  name: string;
  version: number;
  status: string;
}

interface BudgetVarianceItem {
  account_code: string;
  account_name_en: string;
  budget_cents: number;
  actual_cents: number;
  variance_cents: number;
  utilization_pct: number;
  alert_status: 'OK' | 'WARNING' | 'OVER_BUDGET';
}

interface FixedAssetItem {
  id: string;
  asset_code: string;
  category_code: string;
  name_en: string;
  name_ar: string;
  location_label: string;
  acquisition_cost_cents: number;
  accumulated_depreciation_cents: number;
  accumulated_impairment_cents: number;
  net_book_value_cents: number;
  status: string;
}

export function Phase4CostBudgetAssetsPanel() {
  const { locale, formatMoney, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [tab, setTab] = useState<Phase4Tab>('PROFITABILITY');
  const [dimension, setDimension] = useState<'COST_CENTER' | 'CORRIDOR' | 'TRUCK' | 'TENDER'>('CORRIDOR');
  const [busy, setBusy] = useState(false);

  const [profitItems, setProfitItems] = useState<ProfitabilityItem[]>([]);
  const [budgets, setBudgets] = useState<BudgetSummaryItem[]>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>('');
  const [varianceItems, setVarianceItems] = useState<BudgetVarianceItem[]>([]);
  const [assets, setAssets] = useState<FixedAssetItem[]>([]);
  const [totalNbvCents, setTotalNbvCents] = useState(0);

  const loadAll = useCallback(async () => {
    setBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const yearStart = `${today.slice(0, 4)}-01-01`;
      const [pRes, bRes, aRes] = await Promise.all([
        authFetch(`/v2/accounting/cost-centers/profitability?from_date=${yearStart}&to_date=${today}&dimension=${dimension}`),
        authFetch('/v2/accounting/budgets'),
        authFetch('/v2/accounting/assets'),
      ]);
      if (pRes.ok) {
        const d = await pRes.json();
        setProfitItems(d.items || []);
      }
      if (bRes.ok) {
        const d = await bRes.json();
        const list: BudgetSummaryItem[] = d.items || [];
        setBudgets(list);
        if (!selectedBudgetId && list.length > 0) {
          setSelectedBudgetId(list[0].id);
        }
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setAssets(d.items || []);
        setTotalNbvCents(Number(d.total_net_book_value_cents || 0));
      }
    } finally {
      setBusy(false);
    }
  }, [authFetch, dimension, selectedBudgetId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedBudgetId) return;
    void (async () => {
      const res = await authFetch(`/v2/accounting/budgets/${selectedBudgetId}/variance?through_period=12`);
      if (res.ok) {
        const d = await res.json();
        setVarianceItems(d.items || []);
      }
    })();
  }, [authFetch, selectedBudgetId]);

  const handleExportExcel = () => {
    exportMultiSheetExcel(
      [
        {
          sheetName: 'Profitability',
          rows: profitItems.map((p) => ({
            Code: p.label_code,
            Name: isAr ? p.label_ar : p.label_en,
            RevenueUsd: (p.revenue_cents / 100).toFixed(2),
            DirectCostUsd: (p.direct_cost_cents / 100).toFixed(2),
            OverheadUsd: (p.overhead_expense_cents / 100).toFixed(2),
            NetProfitUsd: (p.net_profit_cents / 100).toFixed(2),
            MarginPct: p.net_margin_pct,
          })),
        },
        {
          sheetName: 'Budget_Variance',
          rows: varianceItems.map((v) => ({
            Account: v.account_code,
            Name: v.account_name_en,
            BudgetUsd: (v.budget_cents / 100).toFixed(2),
            ActualUsd: (v.actual_cents / 100).toFixed(2),
            VarianceUsd: (v.variance_cents / 100).toFixed(2),
            UtilizationPct: v.utilization_pct,
            Alert: v.alert_status,
          })),
        },
        {
          sheetName: 'Fixed_Assets_IAS16',
          rows: assets.map((a) => ({
            Code: a.asset_code,
            Category: a.category_code,
            Name: isAr ? a.name_ar : a.name_en,
            Location: a.location_label,
            CostUsd: (a.acquisition_cost_cents / 100).toFixed(2),
            AccumDeprUsd: (a.accumulated_depreciation_cents / 100).toFixed(2),
            AccumImpairUsd: (a.accumulated_impairment_cents / 100).toFixed(2),
            NBVUsd: (a.net_book_value_cents / 100).toFixed(2),
            Status: a.status,
          })),
        },
      ],
      `trucker-os-phase4-analytics-${new Date().toISOString().slice(0, 10)}`
    );
  };

  return (
    <div className="theme-card rounded-2xl border border-amber-500/25 bg-gradient-to-br from-[#0F172A]/95 via-[#0F172A]/85 to-amber-500/5 p-5 shadow-lg space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Layers className="h-5 w-5 text-indigo-600" />
            {isAr
              ? 'مراكز التكلفة والربحية، الموازنات، وسجل أصول الأسطول (Phase 4)'
              : 'Cost/Profit Centers, Budgets & IAS 16/36 Fleet Fixed Assets'}
          </h3>
          <p className="text-xs theme-muted">
            {isAr
              ? 'ربحية المسارات والشاحنات، انحرافات الموازنة والتنبؤ المتدحرج، وإهلاك وانخفاض قيمة الأصول'
              : 'Corridor/Truck/Tender Profitability, Variance Alerts & Rolling Forecasts, IAS 16 Depreciation & IAS 36 Impairment'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {isAr ? 'تصدير Excel' : 'Export .xlsx'}
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 theme-input rounded-xl px-3 py-1.5 text-xs font-semibold theme-muted hover:bg-slate-950/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            {isAr ? 'تحديث' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-2">
        {(
          [
            ['PROFITABILITY', isAr ? 'الربحية والتكاليف' : 'Profitability & Costing', BarChart3],
            ['BUDGETS', isAr ? 'الموازنات والانحرافات' : 'Budgets & Forecasts', AlertTriangle],
            ['ASSETS', isAr ? `الأصول الثابتة (${assets.length})` : `Fixed Assets (${assets.length})`, Truck],
          ] as Array<[Phase4Tab, string, typeof BarChart3]>
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === key ? 'bg-amber-500 text-slate-950 font-extrabold' : 'bg-slate-900/70 theme-muted hover:text-amber-300 border border-[var(--border-subtle)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'PROFITABILITY' && (
        <div className="space-y-3">
          <div className="flex gap-2">
            {(['CORRIDOR', 'COST_CENTER', 'TRUCK', 'TENDER'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDimension(d)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                  dimension === d ? 'bg-amber-500 text-slate-950 font-extrabold' : 'bg-slate-900/70 theme-muted border border-[var(--border-subtle)]'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-950/70 theme-muted">
                <tr>
                  <th className="px-3 py-2 text-left">Dimension</th>
                  <th className="px-3 py-2 text-right">Revenue</th>
                  <th className="px-3 py-2 text-right">Direct Cost</th>
                  <th className="px-3 py-2 text-right">Overhead</th>
                  <th className="px-3 py-2 text-right">Net Profit</th>
                  <th className="px-3 py-2 text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {profitItems.map((p) => (
                  <tr key={p.dimension_key}>
                    <td className="px-3 py-2 font-semibold">{p.label_code}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(p.revenue_cents)}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(p.direct_cost_cents)}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(p.overhead_expense_cents)}</td>
                    <td className="px-3 py-2 text-right font-bold">{formatMoney(p.net_profit_cents)}</td>
                    <td className="px-3 py-2 text-right">{p.net_margin_pct}%</td>
                  </tr>
                ))}
                {profitItems.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center theme-muted">
                      {isAr ? 'لا توجد حركات مصنفة على هذا البعد بعد.' : 'No tagged journal lines for this dimension yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'BUDGETS' && (
        <div className="space-y-3">
          {budgets.length > 0 && (
            <select
              value={selectedBudgetId}
              onChange={(e) => setSelectedBudgetId(e.target.value)}
              className="theme-input rounded-xl px-3 py-1.5 text-xs"
            >
              {budgets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} (v{b.version} · {b.status})
                </option>
              ))}
            </select>
          )}
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-950/70 theme-muted">
                <tr>
                  <th className="px-3 py-2 text-left">GL Account</th>
                  <th className="px-3 py-2 text-right">Budget</th>
                  <th className="px-3 py-2 text-right">Actual</th>
                  <th className="px-3 py-2 text-right">Variance</th>
                  <th className="px-3 py-2 text-right">Utilization</th>
                  <th className="px-3 py-2 text-center">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {varianceItems.map((v) => (
                  <tr key={v.account_code}>
                    <td className="px-3 py-2 font-semibold">{v.account_code} · {v.account_name_en}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(v.budget_cents)}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(v.actual_cents)}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(v.variance_cents)}</td>
                    <td className="px-3 py-2 text-right">{v.utilization_pct}%</td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          v.alert_status === 'OVER_BUDGET'
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            : v.alert_status === 'WARNING'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {v.alert_status}
                      </span>
                    </td>
                  </tr>
                ))}
                {varianceItems.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center theme-muted">
                      {isAr ? 'لا توجد موازنات مسجلة بعد.' : 'No budgets configured yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ASSETS' && (
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-950/60 border border-[var(--border-subtle)] px-3 py-2 text-xs font-semibold theme-muted">
            {isAr ? 'إجمالي القيمة الدفترية الصافية للأصول النشطة (NBV):' : 'Total Active Fleet & Facility Net Book Value (NBV):'}{' '}
            <span className="text-[var(--text-primary)] font-bold">{formatMoney(totalNbvCents)}</span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-950/70 theme-muted">
                <tr>
                  <th className="px-3 py-2 text-left">Asset Code</th>
                  <th className="px-3 py-2 text-left">Name</th>
                  <th className="px-3 py-2 text-left">Location</th>
                  <th className="px-3 py-2 text-right">Cost</th>
                  <th className="px-3 py-2 text-right">Accum. Depr.</th>
                  <th className="px-3 py-2 text-right">NBV</th>
                  <th className="px-3 py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {assets.map((a) => (
                  <tr key={a.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{a.asset_code}</td>
                    <td className="px-3 py-2">{isAr ? a.name_ar : a.name_en}</td>
                    <td className="px-3 py-2">{a.location_label}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(a.acquisition_cost_cents)}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(a.accumulated_depreciation_cents)}</td>
                    <td className="px-3 py-2 text-right font-bold">{formatMoney(a.net_book_value_cents)}</td>
                    <td className="px-3 py-2 text-center">{a.status}</td>
                  </tr>
                ))}
                {assets.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-4 text-center theme-muted">
                      {isAr ? 'لا توجد أصول ثابتة مسجلة بعد.' : 'No fixed assets capitalized yet.'}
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
