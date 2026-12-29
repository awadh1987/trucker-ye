'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Edit3, FileCode2, Globe2, KeyRound, Landmark, Lock, Plus, ReceiptText, RefreshCw, Scale, Send, ShieldCheck, Wallet } from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/excelPdfToolkit';
import { GatewayPayoutModal } from './GatewayPayoutModal';
import { TreasuryVaultAndGatewayDrawer, type TreasuryVaultItem } from './TreasuryVaultAndGatewayDrawer';

interface BankAccountCardItem extends TreasuryVaultItem {
  gl_account_name_en: string;
  gl_account_name_ar: string;
  gl_balance_cents: number;
  unmatched_statement_lines_count: number;
  last_reconciled_date: string | null;
}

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

interface ZatcaBundleState {
  invoice_number: string;
  icv: number;
  invoice_hash_hex: string;
  previous_invoice_hash: string;
  qr_code_base64: string;
  qr_verified: boolean;
  is_un_ngo_exempt: boolean;
  tax_category: string;
  vat_rate_bps: number;
  ubl_xml: string;
  qr_verification?: {
    phase: number;
    tags_present: number[];
    ecdsa_signature_valid: boolean;
    is_zero_vat: boolean;
  };
}

export function Phase2AccountingDeskPanel() {
  const { t, locale, formatMoney, authFetch, user } = useTrucker();
  const isAr = locale === 'ar';
  const today = new Date().toISOString().slice(0, 10);
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const [arAging, setArAging] = useState<AgingReport | null>(null);
  const [apAging, setApAging] = useState<AgingReport | null>(null);
  const [taxSummary, setTaxSummary] = useState<TaxReturnSummary | null>(null);
  const [fxPreview, setFxPreview] = useState<FxRevalPreview | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccountCardItem[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'VAULT' | 'GATEWAY'>('VAULT');
  const [editingVault, setEditingVault] = useState<TreasuryVaultItem | null>(null);
  const [payoutAccount, setPayoutAccount] = useState<TreasuryVaultItem | null>(null);
  const [zatcaBundle, setZatcaBundle] = useState<ZatcaBundleState | null>(null);
  const [zatcaBusy, setZatcaBusy] = useState(false);
  const [zatcaError, setZatcaError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const inferredTenantType = (
    user?.tenant_type ||
    (user?.role === 'NGO_ADMIN' || user?.role === 'NGO_LOGISTICS_OFFICER' ? 'UN_NGO_HUMANITARIAN' : '')
  ).toUpperCase();
  const isUnNgoExemptTenant =
    inferredTenantType === 'UN_NGO_HUMANITARIAN' ||
    inferredTenantType === 'UN_NGO' ||
    inferredTenantType === 'NGO_HUMANITARIAN' ||
    inferredTenantType === 'NGO';

  const handleGenerateZatcaPreview = async () => {
    setZatcaBusy(true);
    setZatcaError(null);
    try {
      const subtotalCents = Math.max(0, arAging?.total_open_cents || 100000);
      const res = await authFetch('/v2/accounting/tax/zatca/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoice_number: `INV-${today.replace(/-/g, '')}-001`,
          seller_name: user?.tenant_name_en || 'Trucker-YE Logistics LLC',
          seller_vat: '300000000000003',
          buyer_name: isUnNgoExemptTenant ? 'UN / Humanitarian Agency' : 'Commercial Freight Client',
          buyer_vat: isUnNgoExemptTenant ? '' : '311111111100003',
          subtotal_cents: subtotalCents,
          vat_rate_bps: isUnNgoExemptTenant ? 0 : 1500,
          currency_code: 'SAR',
          is_b2b: true,
          document_type_code: '388',
          tenant_type: isUnNgoExemptTenant ? 'UN_NGO_HUMANITARIAN' : inferredTenantType || undefined,
          line_description: 'Freight & Multimodal Logistics Services',
          mode: 'sandbox',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setZatcaError(data?.detail || t('Failed to generate ZATCA UBL 2.1 XML.', 'تعذر توليد ملف ZATCA UBL 2.1.'));
        return;
      }
      setZatcaBundle(data as ZatcaBundleState);
    } catch {
      setZatcaError(t('Network error reaching ZATCA engine.', 'خطأ اتصال بمحرك ZATCA.'));
    } finally {
      setZatcaBusy(false);
    }
  };

  const handleDownloadZatcaXml = () => {
    if (!zatcaBundle?.ubl_xml) return;
    const blob = new Blob([zatcaBundle.ubl_xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zatca-ubl21-${zatcaBundle.invoice_number}.xml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [arRes, apRes, taxRes, fxRes, bankRes] = await Promise.all([
        authFetch(`/v2/accounting/ar/aging?as_of_date=${today}`),
        authFetch(`/v2/accounting/ap/aging?as_of_date=${today}`),
        authFetch(`/v2/accounting/tax/returns/summary?from_date=${yearStart}&to_date=${today}`),
        authFetch('/v2/accounting/fx/revaluation/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ as_of_date: today }),
        }),
        authFetch('/v2/accounting/bank/accounts'),
      ]);
      if (arRes.ok) setArAging(await arRes.json());
      if (apRes.ok) setApAging(await apRes.json());
      if (taxRes.ok) setTaxSummary(await taxRes.json());
      if (fxRes.ok) setFxPreview(await fxRes.json());
      if (bankRes.ok) {
        const bj = await bankRes.json();
        setBankAccounts(Array.isArray(bj.items) ? bj.items : []);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, today, yearStart]);

  const handleExportCarrierBatchPayout = (format: 'xlsx' | 'csv') => {
    const items = apAging?.items || [];
    const rows = items.map((item) => ({
      BillNumber: item.number,
      DueDate: item.due_date,
      DaysOverdue: item.days_overdue,
      AgingBucket: item.bucket,
      PayoutAmountUsd: (item.open_cents / 100).toFixed(2),
      FundingSourceGl: '1000',
      PayoutStatus: 'READY_FOR_BANK_DISPATCH',
    }));
    const base = `trucker-carrier-batch-payout-${today}`;
    if (format === 'csv') exportRowsToCsv(rows, base);
    else exportRowsToExcel(rows, base, 'CarrierBatchPayout');
  };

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

      {/* Wallet & Bank Sub-Ledger Cards (Operating vs 1010 Escrow Trust Cash) */}
      <div className="theme-card rounded-2xl p-4 space-y-3 border border-amber-500/25 bg-slate-950/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-extrabold flex items-center gap-1.5 text-amber-400">
              <Wallet className="w-4 h-4" />
              {t('Wallet & Bank Sub-Ledger Accounts (1010 Escrow Trust Segregated)', 'حسابات البنوك والمحافظ الفرعية (فصل نقد الضمان المقيد 1010)')}
            </div>
            <p className="text-[11px] theme-muted">
              {t(
                'Direct transfers between 1010 Escrow Trust Cash and 1000 Operating Cash are blocked at the ledger layer.',
                'التحويلات المباشرة بين حساب الضمان المقيد 1010 والنقد التشغيلي 1000 محظورة على مستوى الأستاذ.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setEditingVault(null);
                setDrawerTab('VAULT');
                setDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> {t('New Vault / Wallet', 'خزينة / محفظة جديدة')}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingVault(null);
                setDrawerTab('GATEWAY');
                setDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-slate-950/60 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
            >
              <KeyRound className="w-3 h-3" /> {t('API Gateways', 'بوابات الدفع')}
            </button>
            <button
              type="button"
              onClick={() => handleExportCarrierBatchPayout('xlsx')}
              disabled={!apAging || apAging.items.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3 h-3" /> {t('Batch Payout XLSX', 'دفعة صرف XLSX')}
            </button>
            <button
              type="button"
              onClick={() => handleExportCarrierBatchPayout('csv')}
              disabled={!apAging || apAging.items.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-950/60 px-2.5 py-1 text-[11px] font-bold theme-muted hover:text-amber-300 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3 h-3" /> {t('Batch Payout CSV', 'دفعة صرف CSV')}
            </button>
          </div>
        </div>

        {bankAccounts.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {bankAccounts.map((ba) => (
              <div
                key={ba.id}
                className={`rounded-xl p-3.5 border bg-slate-950/70 space-y-2 ${
                  ba.is_escrow_trust ? 'border-amber-500/50' : 'border-white/10'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[var(--text-primary)] truncate">{ba.account_name}</div>
                    <div className="text-[11px] theme-muted truncate">
                      {ba.bank_name} · <span className="font-mono">{ba.iban_masked}</span>
                    </div>
                  </div>
                  {ba.is_escrow_trust ? (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-full bg-amber-500/20 border border-amber-500/50 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
                      <Lock className="w-2.5 h-2.5" /> 1010 RESTRICTED
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                      GL {ba.gl_account_code}
                    </span>
                  )}
                </div>
                <div className="flex items-baseline justify-between text-xs pt-1 border-t border-white/10">
                  <span className="theme-muted">{t('GL Book Balance', 'رصيد الأستاذ')}</span>
                  <span className="font-mono font-extrabold text-emerald-400" dir="ltr">
                    {formatMoney(ba.gl_balance_cents)} ({ba.currency_code})
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] theme-muted">
                  <span>
                    {t('Unmatched Lines', 'بنود غير مطابقة')}:{' '}
                    <strong className={ba.unmatched_statement_lines_count > 0 ? 'text-amber-300' : 'text-emerald-400'}>
                      {ba.unmatched_statement_lines_count}
                    </strong>
                  </span>
                  <span>
                    {t('Last Recon', 'آخر تسوية')}: <strong className="font-mono">{ba.last_reconciled_date || '—'}</strong>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-white/10">
                  <div className="flex flex-wrap gap-1">
                    {ba.provider_code && (
                      <span className="rounded bg-slate-900 border border-white/10 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                        {ba.provider_code}
                      </span>
                    )}
                    {ba.is_default_receipt && (
                      <span className="rounded bg-emerald-500/15 border border-emerald-500/35 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        DEF-IN
                      </span>
                    )}
                    {ba.is_default_disbursement && (
                      <span className="rounded bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                        DEF-OUT
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPayoutAccount(ba)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                    >
                      <Send className="w-2.5 h-2.5" /> {t('Payout', 'صرف')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVault(ba);
                        setDrawerTab('VAULT');
                        setDrawerOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-950/60 px-2 py-0.5 text-[10px] font-bold theme-muted hover:text-amber-300 cursor-pointer"
                    >
                      <Edit3 className="w-2.5 h-2.5" /> {t('Edit', 'تعديل')}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-white/15 p-3.5 text-xs theme-muted">
            {t('No bank/wallet sub-ledger accounts registered yet. Register Operating (1000) or Escrow Trust (1010) accounts via Treasury Admin.', 'لا توجد حسابات بنكية/محافظ مسجلة بعد.')}
          </div>
        )}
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

          {/* ZATCA Phase 2 UBL 2.1 XML + 9-Tag TLV QR + ECDSA Hash Chain */}
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-slate-950/85 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('ZATCA Phase 2 (UBL 2.1 · TLV QR · ECDSA Chain)', 'الفوترة الإلكترونية ZATCA المرحلة 2 (UBL 2.1 · QR · ECDSA)')}</span>
                {isUnNgoExemptTenant && (
                  <span className="rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    UN_NGO · 0% TAX-EXEMPT LOCKED
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={zatcaBusy}
                  onClick={() => void handleGenerateZatcaPreview()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  <FileCode2 className="w-3 h-3" />
                  {zatcaBusy
                    ? t('Signing...', 'جاري التوقيع...')
                    : t('Generate UBL 2.1', 'توليد UBL 2.1')}
                </button>
                <button
                  type="button"
                  disabled={!zatcaBundle}
                  onClick={handleDownloadZatcaXml}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 disabled:opacity-40 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {t('Export XML', 'تصدير XML')}
                </button>
              </div>
            </div>
            {zatcaError && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-300">
                {zatcaError}
              </div>
            )}
            {zatcaBundle && (
              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 font-bold text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" />
                  {zatcaBundle.qr_verified
                    ? `QR VERIFIED · TLV 1-${zatcaBundle.qr_verification?.tags_present?.length || 9} · ECDSA`
                    : 'QR PENDING'}
                </span>
                <span className="rounded-md border border-amber-500/30 bg-slate-900 px-2 py-0.5 text-amber-300">
                  ICV #{zatcaBundle.icv}
                </span>
                <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300">
                  SHA256: {zatcaBundle.invoice_hash_hex.slice(0, 14)}…
                </span>
                <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300">
                  CAT {zatcaBundle.tax_category} ({(zatcaBundle.vat_rate_bps / 100).toFixed(0)}%)
                </span>
                {zatcaBundle.is_un_ngo_exempt && (
                  <span className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 text-emerald-300 font-bold">
                    VATEX-SA-29 · 0%
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Wave 4 Treasury Vault/Wallet & Encrypted API Gateway Drawer */}
      <TreasuryVaultAndGatewayDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        editingVault={editingVault}
        onClose={() => setDrawerOpen(false)}
        onSaved={() => void loadAll()}
      />

      {/* Wave 4 Live Gateway Payout Modal */}
      <GatewayPayoutModal
        open={payoutAccount !== null}
        bankAccount={payoutAccount}
        onClose={() => setPayoutAccount(null)}
        onDispatched={() => void loadAll()}
      />
    </div>
  );
}
