'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CORE_YEMEN_GCC_CURRENCY_CODES,
  CURRENCY_CODES,
  CURRENCY_SPECS,
  type BrandedDocumentKind,
  type BrandedDocumentPayload,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '@/context/TruckerContext';
import {
  exportRowsToExcel,
  humanizeTruckerEnum,
  printBrandedDocumentAsPdf,
} from '@/lib/excelPdfToolkit';

interface BrandedDocumentStudioModalProps {
  open: boolean;
  operationId: string;
  initialKind?: BrandedDocumentKind;
  tenantSlug?: string;
  onClose: () => void;
}

const DOC_KINDS: Array<{ kind: BrandedDocumentKind; en: string; ar: string }> = [
  { kind: 'EBOL', en: 'eBOL', ar: 'بوليصة eBOL' },
  { kind: 'EPOD', en: 'ePOD', ar: 'إثبات التسليم ePOD' },
  { kind: 'FREIGHT_INVOICE', en: 'Freight Bill / Invoice', ar: 'فاتورة الشحن' },
  { kind: 'PAYMENT_RECEIPT', en: 'Payment Receipt', ar: 'إيصال السداد' },
  { kind: 'RATE_CONFIRMATION', en: 'Rate Confirmation', ar: 'تأكيد السعر' },
  { kind: 'ACCOUNT_STATEMENT', en: 'Account Statement', ar: 'كشف حساب' },
];

export function BrandedDocumentStudioModal({
  open,
  operationId,
  initialKind = 'FREIGHT_INVOICE',
  tenantSlug,
  onClose,
}: BrandedDocumentStudioModalProps) {
  const { t, locale, isAr, currency, formatMoney, authFetch, user } = useTrucker();
  const [kind, setKind] = useState<BrandedDocumentKind>(initialKind);
  const [doc, setDoc] = useState<BrandedDocumentPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [zatcaData, setZatcaData] = useState<{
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
  } | null>(null);
  const [zatcaLoading, setZatcaLoading] = useState(false);

  const isUnNgoTenant =
    user?.role === 'NGO_ADMIN' ||
    user?.role === 'NGO_LOGISTICS_OFFICER' ||
    String(user?.tenant_type || '').toUpperCase().includes('NGO');

  useEffect(() => {
    setKind(initialKind);
  }, [initialKind, operationId]);

  const fetchDoc = useCallback(async () => {
    if (!open || !operationId) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ operationId, kind });
      if (tenantSlug) qs.set('tenantSlug', tenantSlug);
      const res = await authFetch(`/v2/governance/documents/generate?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json?.detail || t('Unable to build document.', 'تعذر إنشاء المستند.'));
        setDoc(null);
        return;
      }
      setDoc(json.document as BrandedDocumentPayload);
    } catch {
      setError(t('Network error generating branded document.', 'خطأ اتصال أثناء توليد المستند.'));
    } finally {
      setLoading(false);
    }
  }, [authFetch, kind, open, operationId, t, tenantSlug]);

  useEffect(() => {
    void fetchDoc();
  }, [fetchDoc]);

  const handleGenerateAndExportZatcaXml = async (download: boolean) => {
    if (!doc) return;
    setZatcaLoading(true);
    try {
      const res = await authFetch('/v2/accounting/tax/zatca/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoice_number: doc.documentNumber,
          seller_name: doc.issuerBrand.nameEn,
          seller_vat: '300000000000003',
          buyer_name: doc.counterparty.nameEn,
          buyer_vat: isUnNgoTenant ? '' : '311111111100003',
          subtotal_cents: Math.max(0, doc.totalsCents.subtotalCents),
          vat_rate_bps: isUnNgoTenant ? 0 : 1500,
          currency_code: currency === 'SAR' || currency === 'USD' ? currency : 'SAR',
          is_b2b: true,
          document_type_code: '388',
          tenant_type: isUnNgoTenant ? 'UN_NGO_HUMANITARIAN' : undefined,
          line_description: doc.titleEn,
          mode: 'sandbox',
        }),
      });
      if (!res.ok) return;
      const json = await res.json();
      setZatcaData(json);
      if (download && json.ubl_xml) {
        const blob = new Blob([json.ubl_xml], { type: 'application/xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `zatca-ubl21-${doc.documentNumber}.xml`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
    } finally {
      setZatcaLoading(false);
    }
  };

  useEffect(() => {
    setZatcaData(null);
    if (doc && (kind === 'FREIGHT_INVOICE' || kind === 'PAYMENT_RECEIPT')) {
      void handleGenerateAndExportZatcaXml(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.documentNumber, kind]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const handleExportExcel = () => {
    if (!doc) return;
    const rows = doc.lineItems.map((item) => ({
      DocumentNumber: doc.documentNumber,
      DocumentType: doc.titleEn,
      OperationRef: doc.operationRef,
      Issuer: doc.issuerBrand.nameEn,
      Counterparty: doc.counterparty.nameEn,
      ItemCode: item.code,
      Description: isAr ? item.descriptionAr : item.descriptionEn,
      Quantity: item.quantity,
      UoM: item.uom,
      WeightKg: item.weightKg ?? 0,
      AmountUSD: Number((item.amountCents / 100).toFixed(2)),
      PaidToDateUSD: Number((doc.totalsCents.paidToDateCents / 100).toFixed(2)),
      BalanceDueUSD: Number((doc.totalsCents.balanceDueCents / 100).toFixed(2)),
      VerificationCode: doc.verificationCode,
    }));
    exportRowsToExcel(rows, doc.documentNumber.toLowerCase(), doc.kind);
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('Branded Document Viewer & Generator', 'عارض ومولّد المستندات الرسمية')}
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col soft-drawer border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-hidden">
        {/* Top Bar */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-5 h-5 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                {t('Branded Document Studio (Bilingual PDF & Excel)', 'استوديو المستندات الرسمية (PDF وإكسل)')}
              </h2>
              <p className="text-xs theme-muted truncate">
                {doc
                  ? `${doc.documentNumber} · ${doc.operationRef} · ${t(doc.issuerBrand.nameEn, doc.issuerBrand.nameAr)}`
                  : operationId}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!doc || zatcaLoading}
              onClick={() => void handleGenerateAndExportZatcaXml(true)}
              className="px-3 py-1.5 rounded-lg border border-amber-500/35 bg-slate-950 text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-amber-500/15 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('UBL 2.1 XML', 'ملف UBL 2.1')}</span>
            </button>
            <button
              type="button"
              disabled={!doc}
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-lg theme-input text-xs font-semibold inline-flex items-center gap-1.5 hover:border-amber-500/60 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
              <span>{t('Excel (.xlsx)', 'إكسل')}</span>
            </button>
            <button
              type="button"
              disabled={!doc}
              onClick={() => doc && printBrandedDocumentAsPdf(doc, locale)}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t('Print / Save PDF', 'طباعة / حفظ PDF')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close', 'إغلاق')}
              className="p-2 rounded-lg theme-input theme-muted hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Document Type Segmented Selector */}
        <div className="px-5 py-2.5 border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto soft-scroll shrink-0">
          {DOC_KINDS.map((item) => {
            const active = kind === item.kind;
            return (
              <button
                key={item.kind}
                type="button"
                onClick={() => setKind(item.kind)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${active
                    ? 'bg-amber-500/18 text-amber-400 border border-amber-500/45'
                    : 'theme-muted hover:text-[var(--text-primary)] border border-transparent hover:border-[var(--border-subtle)]'
                  }`}
              >
                {t(item.en, item.ar)}
              </button>
            );
          })}
        </div>

        {/* Document Canvas */}
        <div className="flex-1 overflow-y-auto soft-scroll p-5">
          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-sm theme-muted">
              <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
              <span>{t('Rendering branded document...', 'جارٍ تجهيز المستند الرسمي...')}</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl border border-rose-500/35 bg-rose-500/10 text-sm text-rose-400">
              {error}
            </div>
          ) : doc ? (
            <div className="theme-card rounded-xl border border-[var(--border-subtle)] p-6 space-y-6">
              {/* Branded Header */}
              <div
                className="pb-4 border-b-2 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                style={{ borderBottomColor: doc.issuerBrand.primaryColor }}
              >
                <div className="flex items-start gap-3">
                  {doc.issuerBrand.logoUrl ? (
                    <div className="w-12 h-12 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-[var(--border-subtle)] flex items-center justify-center overflow-hidden p-1 shrink-0">
                      <img
                        src={doc.issuerBrand.logoUrl}
                        alt={t(doc.issuerBrand.nameEn, doc.issuerBrand.nameAr)}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  ) : (
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center font-extrabold text-sm text-slate-950 shrink-0"
                      style={{ backgroundColor: doc.issuerBrand.primaryColor }}
                    >
                      {doc.issuerBrand.logoInitials}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <h3 className="text-base font-bold">
                      {t(doc.issuerBrand.nameEn, doc.issuerBrand.nameAr)}
                    </h3>
                    <p className="text-xs theme-muted">
                      {t(doc.issuerBrand.cityEn, doc.issuerBrand.cityAr)} · {doc.issuerBrand.commercialRegId} · {doc.issuerBrand.phone}
                    </p>
                    <p className="text-xs theme-muted font-mono">
                      {doc.issuerBrand.website} · {doc.issuerBrand.email}
                    </p>
                  </div>
                </div>

                <div className="sm:text-end space-y-0.5">
                  <div className="text-sm font-bold text-amber-500">
                    {t(doc.titleEn, doc.titleAr)}
                  </div>
                  <div className="font-mono text-xs font-bold tabular-nums">{doc.documentNumber}</div>
                  <div className="text-xs theme-muted font-mono">
                    {doc.operationRef} · {t('Verify', 'تحقق')}: {doc.verificationCode}
                  </div>
                </div>
              </div>

              {/* Counterparty & Corridor Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-xl border border-[var(--border-subtle)] space-y-1">
                  <div className="font-bold theme-muted">
                    {t('Client / Counterparty', 'العميل / الطرف المقابل')}
                  </div>
                  <div className="text-sm font-bold">
                    {t(doc.counterparty.nameEn, doc.counterparty.nameAr)}
                  </div>
                  <div className="theme-muted">
                    {t(doc.counterparty.roleEn, doc.counterparty.roleAr)} · {t(doc.counterparty.cityEn, doc.counterparty.cityAr)} · {doc.counterparty.phone}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-[var(--border-subtle)] space-y-1">
                  <div className="font-bold theme-muted">
                    {t('Corridor, Equipment & Seal', 'المسار والمعدة والختم')}
                  </div>
                  <div className="text-sm font-bold">
                    {t(doc.corridor.routeEn, doc.corridor.routeAr)}
                  </div>
                  <div className="theme-muted">
                    {humanizeTruckerEnum(doc.corridor.equipmentType, locale)}
                    {doc.corridor.truckPlate ? ` · ${doc.corridor.truckPlate}` : ''} · {humanizeTruckerEnum(doc.corridor.status, locale)} · {t('Seal', 'الختم')}: <bdi dir="ltr">{doc.corridor.sealNumber || '—'}</bdi>
                  </div>
                </div>
              </div>

              {/* Line Items Table */}
              <div className="overflow-x-auto soft-scroll border border-[var(--border-subtle)] rounded-xl">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] theme-muted text-start">
                      <th className="px-3.5 py-2.5 text-start font-semibold">{t('Code', 'الرمز')}</th>
                      <th className="px-3.5 py-2.5 text-start font-semibold">{t('Description', 'البيان')}</th>
                      <th className="px-3.5 py-2.5 text-center font-semibold">{t('Qty / UoM', 'الكمية')}</th>
                      <th className="px-3.5 py-2.5 text-end font-semibold">{t('Weight', 'الوزن')}</th>
                      <th className="px-3.5 py-2.5 text-end font-semibold">{t('Value', 'القيمة')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {doc.lineItems.map((item, idx) => (
                      <tr key={`${item.code}-${idx}`}>
                        <td className="px-3.5 py-2.5 font-mono">{item.code}</td>
                        <td className="px-3.5 py-2.5 font-medium">
                          {t(item.descriptionEn, item.descriptionAr)}
                        </td>
                        <td className="px-3.5 py-2.5 text-center font-mono tabular-nums">
                          {item.quantity} {item.uom}
                        </td>
                        <td className="px-3.5 py-2.5 text-end font-mono tabular-nums">
                          {item.weightKg ? `${item.weightKg.toLocaleString('en-US')} kg` : '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-end font-mono font-bold tabular-nums">
                          {formatMoney(item.amountCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Multi-Currency Conversion Strip (Core Yemen & GCC + Active Currency) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {Array.from(new Set([...CORE_YEMEN_GCC_CURRENCY_CODES, currency])).map((code) => (
                  <div
                    key={code}
                    className={`p-3 rounded-xl border space-y-0.5 ${code === currency
                        ? 'border-amber-500/50 bg-amber-500/10'
                        : 'border-[var(--border-subtle)]'
                      }`}
                  >
                    <div className="text-[11px] theme-muted">
                      {isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}
                    </div>
                    <div className="text-xs font-bold font-mono tabular-nums">
                      {doc.currencyBreakdown[code]
                        ? isAr
                          ? doc.currencyBreakdown[code].formattedAr
                          : doc.currencyBreakdown[code].formattedEn
                        : formatMoney(doc.totalsCents.subtotalCents, code)}
                    </div>
                  </div>
                ))}
              </div>

              {/* Settlement Totals & Signatures */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-xl border border-[var(--border-subtle)] space-y-1.5">
                  <div className="font-bold">
                    {t('US GAAP Escrow & Payment Summary', 'ملخص الضمان والمدفوعات المحاسبي')}
                  </div>
                  <div className="flex justify-between">
                    <span className="theme-muted">{t('Contract Subtotal', 'قيمة العقد')}</span>
                    <span className="font-mono font-bold tabular-nums">{formatMoney(doc.totalsCents.subtotalCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="theme-muted">{t('Paid to Date', 'المدفوع حتى الآن')}</span>
                    <span className="font-mono font-bold text-emerald-500 tabular-nums">{formatMoney(doc.totalsCents.paidToDateCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="theme-muted">{t('Held / Refunded', 'المجمد / المسترد')}</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(doc.totalsCents.heldCents)} / {formatMoney(doc.totalsCents.refundedCents)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-[var(--border-subtle)] font-bold">
                    <span>{t('Remaining Balance Due', 'الرصيد المتبقي')}</span>
                    <span className="font-mono text-amber-500 tabular-nums">{formatMoney(doc.totalsCents.balanceDueCents)}</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-[var(--border-subtle)] space-y-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <span>{t('Digital Signatures & Seal Verification', 'التواقيع الرقمية وتوثيق الأختام')}</span>
                  </div>
                  {zatcaData && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/30 bg-slate-950 p-2 text-[10px] font-mono">
                      <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-950/60 px-1.5 py-0.5 font-bold text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        {zatcaData.qr_verified ? 'ZATCA TLV QR VERIFIED' : 'QR UNVERIFIED'}
                      </span>
                      <span className="text-amber-300">ICV #{zatcaData.icv}</span>
                      <span className="text-slate-300">SHA256:{zatcaData.invoice_hash_hex.slice(0, 10)}…</span>
                      {zatcaData.is_un_ngo_exempt && (
                        <span className="rounded border border-emerald-500/40 bg-emerald-950/60 px-1.5 py-0.5 text-emerald-300">
                          UN/NGO 0% LOCKED
                        </span>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-3 theme-muted">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className={`w-3.5 h-3.5 ${doc.signatures.shipperSigned ? 'text-emerald-500' : 'opacity-40'}`} />
                      {t('Shipper', 'الشاحن')}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className={`w-3.5 h-3.5 ${doc.signatures.carrierSigned ? 'text-emerald-500' : 'opacity-40'}`} />
                      {t('Carrier', 'الناقل')}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className={`w-3.5 h-3.5 ${doc.signatures.receiverSigned ? 'text-emerald-500' : 'opacity-40'}`} />
                      {t('Receiver ePOD', 'المستلم ePOD')}
                    </span>
                  </div>
                  <div className="theme-muted">
                    {t('Attached Seal / Cargo Photos:', 'صور الأختام والتحميل المرفقة:')} <strong className="font-mono">{doc.signatures.sealPhotoCount}</strong>
                  </div>
                  <div className="font-mono text-[11px] theme-muted break-all">
                    {doc.trackingUrl}
                  </div>
                </div>
              </div>

              <p className="text-xs theme-muted leading-relaxed">
                {t(doc.notesEn, doc.notesAr)}
              </p>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] text-[11px] theme-muted">
                <span>Trucker OS · https://trucker-ye.online</span>
                <button
                  type="button"
                  onClick={() => printBrandedDocumentAsPdf(doc, locale)}
                  className="inline-flex items-center gap-1 text-amber-500 font-semibold hover:underline cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('Download Printable PDF Copy', 'تنزيل نسخة PDF قابلة للطباعة')}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
