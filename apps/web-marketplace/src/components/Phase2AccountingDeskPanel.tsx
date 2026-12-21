'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Globe2, Landmark, ReceiptText, RefreshCw, Scale } from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/excelPdfToolkit';

interface AgingReport {
  kind: 'AR' | 'AP';
  as_of_date: string;
  buckets_cents: Record<string, number>;
  total_open_cents: number;
  items: {
    id: string;
    number: string;
    due_date: string;
    days_overdue: number;
    bucket: string;
    open_cents: number;
  }[];
}

interface TaxReturnSummary {
  from_date: string;
  to_date: string;
  country_iso2: string;
  output_vat_cents: number;
  input_vat_cents: number;
  net_vat_payable_cents: number;
  wht_payable_cents: number;
  exempt_base_cents: number;
  breakdown_by_code: {
    code: string;
    name_en: string;
    name_ar: string;
    tax_type: string;
    taxable_base_cents: number;
    tax_amount_cents: number;
    entries_count: number;
  }[];
}

interface FxRevalPreview {
  as_of_date: string;
  items_count: number;
  total_unrealized_gain_cents: number;
  total_unrealized_loss_cents: number;
  net_unrealized_cents: number;
}

export function Phase2AccountingDeskPanel() {
  const { t, locale, formatMoney, authFetch } = useTrucker();
  const isAr = locale === 'ar';
  const today = new Date().toISOString().slice(0, 10);
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const [arAging, setArAging] = useState<AgingReport | null>(null);
  const [apAging, setApAging] = useState<AgingReport | null>(null);
  const [taxSummary, setTaxSummary] = useState<TaxReturnSummary | null>(null);
  const [fxPreview, setFxPreview] = useState<FxRevalPreview | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [arRes, apRes, taxRes, fxRes] = await Promise.all([
        authFetch(`/v2/accounting/ar/aging?as_of_date=${today}`),
        authFetch(`/v2/accounting/ap/aging?as_of_date=${today}`),
        authFetch(`/v2/accounting/tax/returns/summary?from_date=${yearStart}&to_date=${today}`),
        authFetch('/v2/accounting/fx/revaluation/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ as_of_date: today }),
        }),
      ]);
      if (arRes.ok) setArAging(await arRes.json());
      if (apRes.ok) setApAging(await apRes.json());
      if (taxRes.ok) setTaxSummary(await taxRes.json());
      if (fxRes.ok) setFxPreview(await fxRes.json());
    } finally {
      setLoading(false);
    }
  }, [authFetch, today, yearStart]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleExportAging = (report: AgingReport | null, format: 'xlsx' | 'csv') => {
    if (!report) return;
    const rows = report.items.map((item) => ({
      Number: item.number,
      DueDate: item.due_date,
      DaysOverdue: item.days_overdue,
      Bucket: item.bucket,
      OpenUsd: (item.open_cents / 100).toFixed(2),
    }));
    const name = `trucker-${report.kind.toLowerCase()}-aging-${report.as_of_date}`;
    if (format === 'csv') exportRowsToCsv(rows, name);
    else exportRowsToExcel(rows, name, `${report.kind}_Aging`);
  };

  return (
    <div className="space-y-4">
      <div className="theme-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 border border-white/10">
        <div>
          <h3 className="text-sm font-extrabold flex items-center gap-2 text-[#10B981]">
            <Landmark className="w-4 h-4" />
            {t('Phase 2 Enterprise Desk: AR/AP Aging, IAS 21 FX Revaluation & Yemen/GCC Tax', 'مكتب المحاسبة المتقدم: أعمار الذمم، إعادة تقييم العملات، وضريبة القيمة المضافة والاستقطاع')}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-3 py-1.5 text-xs font-extrabold text-slate-950"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {t('Refresh', 'تحديث')}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* AR & AP Aging */}
        {[arAging, apAging].map((rep, idx) => (
          <div key={idx} className="theme-card rounded-2xl p-4 space-y-3 border border-white/10">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold flex items-center gap-1.5">
                <ReceiptText className="w-4 h-4 text-[#F59E0B]" />
                {idx === 0 ? t('AR Aging (GL 1100)', 'أعمار الذمم المدينة (1100)') : t('AP Aging (GL 2000)', 'أعمار الذمم الدائنة (2000)')}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleExportAging(rep, 'xlsx')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[11px]"
                >
                  <Download className="w-3 h-3" /> XLSX
                </button>
                <button
                  type="button"
                  onClick={() => handleExportAging(rep, 'csv')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[11px]"
                >
                  <Download className="w-3 h-3" /> CSV
                </button>
              </div>
            </div>
            {rep ? (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs">
                {(['CURRENT', '1_30', '31_60', '61_90', '90_PLUS'] as const).map((b) => (
                  <div key={b} className="theme-panel rounded-lg p-2">
                    <div className="text-[10px] theme-muted">{b.replace('_', '-')}</div>
                    <div className="font-mono font-bold mt-0.5">{formatMoney(rep.buckets_cents[b] || 0)}</div>
                  </div>
                ))}
                <div className="theme-panel rounded-lg p-2 border border-[#10B981]/30">
                  <div className="text-[10px] theme-muted">{t('Total', 'الإجمالي')}</div>
                  <div className="font-mono font-extrabold text-[#10B981] mt-0.5">
                    {formatMoney(rep.total_open_cents)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs theme-muted">{t('No aging data loaded.', 'لا توجد بيانات أعمار ذمم.')}</div>
            )}
          </div>
        ))}

        {/* IAS 21 FX Revaluation Preview */}
        <div className="theme-card rounded-2xl p-4 space-y-2 border border-white/10">
          <div className="text-xs font-extrabold flex items-center gap-1.5">
            <Globe2 className="w-4 h-4 text-[#10B981]" />
            {t('IAS 21 Period-End FX Revaluation Preview', 'معاينة إعادة تقييم فروقات العملة (IAS 21)')}
          </div>
          {fxPreview ? (
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('Unrealized Gain (4100)', 'أرباح غير محققة')}</div>
                <div className="font-mono font-bold text-[#10B981]">{formatMoney(fxPreview.total_unrealized_gain_cents)}</div>
              </div>
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('Unrealized Loss (5100)', 'خسائر غير محققة')}</div>
                <div className="font-mono font-bold text-rose-400">{formatMoney(fxPreview.total_unrealized_loss_cents)}</div>
              </div>
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('Open FX Items', 'بنود مفتوحة')}</div>
                <div className="font-mono font-bold">{fxPreview.items_count}</div>
              </div>
            </div>
          ) : (
            <div className="text-xs theme-muted">{t('No FX preview loaded.', 'لا توجد معاينة عملات.')}</div>
          )}
        </div>

        {/* Yemen/GCC VAT & WHT Tax Return Summary */}
        <div className="theme-card rounded-2xl p-4 space-y-2 border border-white/10">
          <div className="text-xs font-extrabold flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-[#F59E0B]" />
            {t('Yemen & GCC VAT / WHT Return Summary (2200 / 2210)', 'ملخص الإقرار الضريبي للقيمة المضافة والاستقطاع')}
          </div>
          {taxSummary ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('Output VAT', 'ضريبة المخرجات')}</div>
                <div className="font-mono font-bold">{formatMoney(taxSummary.output_vat_cents)}</div>
              </div>
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('Input VAT', 'ضريبة المدخلات')}</div>
                <div className="font-mono font-bold">{formatMoney(taxSummary.input_vat_cents)}</div>
              </div>
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('Net VAT (2200)', 'صافي الضريبة')}</div>
                <div className="font-mono font-bold text-[#F59E0B]">{formatMoney(taxSummary.net_vat_payable_cents)}</div>
              </div>
              <div className="theme-panel rounded-lg p-2">
                <div className="text-[10px] theme-muted">{t('WHT (2210)', 'ضريبة الاستقطاع')}</div>
                <div className="font-mono font-bold text-[#10B981]">{formatMoney(taxSummary.wht_payable_cents)}</div>
              </div>
            </div>
          ) : (
            <div className="text-xs theme-muted">{t('No tax return summary loaded.', 'لا توجد بيانات ضريبية.')}</div>
          )}
          {taxSummary && taxSummary.breakdown_by_code.length > 0 && (
            <div className="text-[11px] theme-muted">
              {taxSummary.breakdown_by_code
                .map((b) => `${b.code} (${isAr ? b.name_ar : b.name_en}): ${formatMoney(b.tax_amount_cents)}`)
                .join(' · ')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
