'use client';

/**
 * Trucker OS (trucker-ye.online) — Client Excel (.xlsx / .csv) & Print-Ready PDF Toolkit.
 *
 * Uses SheetJS (`xlsx`) for real binary Excel workbook generation and parsing,
 * UTF-8 BOM CSV exports for Arabic Excel fidelity, formula-injection protection,
 * and hidden-iframe print-to-PDF rendering (never uses window.open).
 */

import * as XLSX from 'xlsx';
import type {
  BrandedDocumentPayload,
  BulkImportEntityType,
  LocaleCode,
} from '@trucker-os/shared-contracts';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeExportCell(val: unknown): string | number | boolean {
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

export interface MultiSheetExportSpec {
  sheetName: string;
  rows: Record<string, unknown>[];
}

export function buildSanitizedSheetRows(
  rows: Record<string, unknown>[]
): Record<string, string | number | boolean>[] {
  return rows.map((row) => {
    const out: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeExportCell(v);
    }
    return out;
  });
}

export function exportMultiSheetExcel(
  sheets: MultiSheetExportSpec[],
  fileBaseName: string
): void {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  const specs = sheets.length > 0 ? sheets : [{ sheetName: 'Summary', rows: [] }];

  for (const spec of specs) {
    const safeRows = buildSanitizedSheetRows(spec.rows);
    const ws = XLSX.utils.json_to_sheet(safeRows.length > 0 ? safeRows : [{ info: 'No rows' }]);
    let baseName = (spec.sheetName || 'Sheet').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Sheet';
    let candidate = baseName;
    let idx = 2;
    while (usedNames.has(candidate)) {
      candidate = `${baseName.slice(0, 28)}_${idx++}`;
    }
    usedNames.add(candidate);
    XLSX.utils.book_append_sheet(wb, ws, candidate);
  }
  XLSX.writeFile(wb, `${fileBaseName}.xlsx`);
}

export function exportRowsToExcel(
  rows: Record<string, unknown>[],
  fileBaseName: string,
  sheetName = 'TruckerOS'
): void {
  const safeRows = rows.map((row) => {
    const out: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeExportCell(v);
    }
    return out;
  });

  const ws = XLSX.utils.json_to_sheet(safeRows.length > 0 ? safeRows : [{ info: 'No rows' }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, `${fileBaseName}.xlsx`);
}

export function exportRowsToCsv(rows: Record<string, unknown>[], fileBaseName: string): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(','),
    ...rows.map((r) =>
      headers
        .map((h) => {
          const safe = String(sanitizeExportCell(r[h])).replace(/"/g, '""');
          return `"${safe}"`;
        })
        .join(',')
    ),
  ];
  // UTF-8 BOM ensures Arabic text displays cleanly in Microsoft Excel
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `${fileBaseName}.csv`);
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function parseSpreadsheetFile(file: File): Promise<{
  headers: string[];
  rows: Record<string, unknown>[];
}> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return { headers: [], rows: [] };
  const sheet = wb.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  return { headers, rows };
}

export function getSampleImportRows(entityType: BulkImportEntityType): Record<string, unknown>[] {
  if (entityType === 'SHIPMENTS') {
    return [
      {
        titleEn: 'Bulk Enriched Wheat Flour (24 Pallets)',
        titleAr: 'دقيق قمح مدعم (24 طبلية)',
        originHubCode: 'YE-ADE',
        destinationHubCode: 'YE-SAH',
        equipmentType: 'FLATBED_12M',
        cargoWeightKg: 24000,
        rateUsd: 1850,
      },
      {
        titleEn: 'Chilled Pharmaceuticals (+4C)',
        titleAr: 'مستلزمات طبية مبردة (+4 درجة)',
        originHubCode: 'SA-JED',
        destinationHubCode: 'YE-ADE',
        equipmentType: 'REEFER_53',
        cargoWeightKg: 18000,
        rateUsd: 4200,
      },
    ];
  }
  if (entityType === 'FLEET_DRIVERS') {
    return [
      {
        plate: 'YE-ADE-88412',
        model: 'Mercedes Actros 4144 (6x4)',
        type: 'FLATBED_12M',
        driver: 'Tariq Al-Sharjabi',
        license: 'DL-YE-994102',
        payloadKg: 32000,
        dailyRateUsd: 620,
        cityEn: 'Aden Port',
        cityAr: 'ميناء عدن',
      },
      {
        plate: 'SA-RUH-55209',
        model: 'Volvo FH16 Reefer 53ft',
        type: 'REEFER_53',
        driver: 'Fahad Al-Harbi',
        license: 'DL-SA-551822',
        payloadKg: 26000,
        dailyRateUsd: 890,
        cityEn: 'Riyadh Dry Port',
        cityAr: 'الميناء الجاف بالرياض',
      },
    ];
  }
  return [
    {
      skuCode: 'YE-SUGAR-50KG',
      nameEn: 'Refined White Sugar (50kg Sacks)',
      nameAr: 'سكر أبيض مكرر (أكياس 50 كجم)',
      category: 'Staple Foods',
      uom: 'PALLET',
      unitWeightKg: 1000,
      quantityOnHand: 310,
      unitValueUsd: 720,
      warehouseCode: 'WH-ADE-01',
    },
    {
      skuCode: 'GCC-SOLAR-450W',
      nameEn: 'Monocrystalline Solar Panels 450W',
      nameAr: 'ألواح طاقة شمسية 450 واط',
      category: 'Energy',
      uom: 'PALLET',
      unitWeightKg: 650,
      quantityOnHand: 140,
      unitValueUsd: 2600,
      warehouseCode: 'WH-SAH-01',
    },
  ];
}

export function downloadSampleTemplate(entityType: BulkImportEntityType, format: 'xlsx' | 'csv' = 'xlsx'): void {
  const rows = getSampleImportRows(entityType);
  const name = `trucker-os-template-${entityType.toLowerCase()}`;
  if (format === 'csv') {
    exportRowsToCsv(rows, name);
  } else {
    exportRowsToExcel(rows, name, entityType);
  }
}

/**
 * Print HTML inside a hidden sandboxed iframe (never uses window.open).
 */
function printHtmlViaHiddenIframe(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 1500);
    }
  }, 250);
}

export function buildBrandedDocumentPrintHtml(
  doc: BrandedDocumentPayload,
  locale: LocaleCode
): string {
  const isAr = locale === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const accent = /^#[0-9a-f]{3,8}$/i.test(doc.issuerBrand.primaryColor)
    ? doc.issuerBrand.primaryColor
    : '#d97706';

  const itemRowsHtml = doc.lineItems
    .map(
      (item) => `
      <tr>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-family:monospace;">${escapeHtml(item.code)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(isAr ? item.descriptionAr : item.descriptionEn)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;text-align:center;">${item.quantity} ${escapeHtml(item.uom)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;text-align:center;">${item.weightKg ? `${item.weightKg.toLocaleString('en-US')} kg` : '—'}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;text-align:end;font-family:monospace;">$${(item.amountCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(doc.documentNumber)} — ${escapeHtml(isAr ? doc.titleAr : doc.titleEn)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; color: #0f172a; margin: 0; padding: 0; background: #fff; }
    .sheet { max-width: 780px; margin: 0 auto; padding: 12px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${escapeHtml(accent)}; padding-bottom: 14px; margin-bottom: 18px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 16px; }
    .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; font-size: 12px; line-height: 1.6; }
    .curr-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 14px 0; }
    .curr-cell { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; text-align: center; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 16px; }
    th { background: #f1f5f9; text-align: start; padding: 9px 10px; border-bottom: 2px solid #cbd5e1; font-size: 11px; }
    .footer { margin-top: 22px; padding-top: 12px; border-top: 1px solid #cbd5e1; font-size: 11px; color: #475569; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div style="font-size:20px;font-weight:800;color:#0f172a;">${escapeHtml(isAr ? doc.issuerBrand.nameAr : doc.issuerBrand.nameEn)}</div>
        <div style="font-size:12px;color:#475569;">${escapeHtml(isAr ? doc.issuerBrand.cityAr : doc.issuerBrand.cityEn)} · ${escapeHtml(doc.issuerBrand.commercialRegId)} · ${escapeHtml(doc.issuerBrand.phone)}</div>
        <div style="font-size:11px;color:#64748b;">${escapeHtml(doc.issuerBrand.website)} · ${escapeHtml(doc.issuerBrand.email)}</div>
      </div>
      <div style="text-align:end;">
        <div style="font-size:16px;font-weight:800;color:${escapeHtml(accent)};">${escapeHtml(isAr ? doc.titleAr : doc.titleEn)}</div>
        <div style="font-family:monospace;font-size:12px;margin-top:4px;"><strong>${escapeHtml(doc.documentNumber)}</strong></div>
        <div style="font-size:11px;color:#64748b;">${escapeHtml(doc.operationRef)} · Verify: ${escapeHtml(doc.verificationCode)}</div>
        <div style="font-size:11px;color:#64748b;">${new Date(doc.issuedAt).toLocaleString(isAr ? 'ar-YE' : 'en-US')}</div>
      </div>
    </div>

    <div class="grid2">
      <div class="box">
        <div style="font-weight:700;margin-bottom:4px;">${isAr ? 'الطرف المقابل / العميل' : 'Counterparty / Client'}</div>
        <div><strong>${escapeHtml(isAr ? doc.counterparty.nameAr : doc.counterparty.nameEn)}</strong></div>
        <div>${escapeHtml(isAr ? doc.counterparty.roleAr : doc.counterparty.roleEn)} · ${escapeHtml(isAr ? doc.counterparty.cityAr : doc.counterparty.cityEn)}</div>
        <div>${escapeHtml(doc.counterparty.phone)}</div>
      </div>
      <div class="box">
        <div style="font-weight:700;margin-bottom:4px;">${isAr ? 'بيانات المسار والأسطول' : 'Corridor & Fleet Details'}</div>
        <div><strong>${escapeHtml(isAr ? doc.corridor.routeAr : doc.corridor.routeEn)}</strong></div>
        <div>${escapeHtml(doc.corridor.equipmentType)} ${doc.corridor.truckPlate ? `· ${escapeHtml(doc.corridor.truckPlate)}` : ''}</div>
        <div>${isAr ? 'الحالة' : 'Status'}: <strong>${escapeHtml(doc.corridor.status)}</strong> · ${isAr ? 'رقم الختم' : 'Seal'}: ${escapeHtml(doc.corridor.sealNumber || '—')}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>${isAr ? 'الرمز' : 'Code'}</th>
          <th>${isAr ? 'الوصف / البيان' : 'Description'}</th>
          <th style="text-align:center;">${isAr ? 'الكمية / الوحدة' : 'Qty / UoM'}</th>
          <th style="text-align:center;">${isAr ? 'الوزن' : 'Weight'}</th>
          <th style="text-align:end;">${isAr ? 'القيمة (USD)' : 'Amount (USD)'}</th>
        </tr>
      </thead>
      <tbody>${itemRowsHtml}</tbody>
    </table>

    <div class="curr-grid">
      <div class="curr-cell"><div style="color:#64748b;">USD</div><strong style="font-family:monospace;">${escapeHtml(doc.currencyBreakdown.USD.formattedEn)}</strong></div>
      <div class="curr-cell"><div style="color:#64748b;">SAR</div><strong style="font-family:monospace;">${escapeHtml(isAr ? doc.currencyBreakdown.SAR.formattedAr : doc.currencyBreakdown.SAR.formattedEn)}</strong></div>
      <div class="curr-cell"><div style="color:#64748b;">${isAr ? 'ريال يمني (عدن)' : 'YER (Aden)'}</div><strong style="font-family:monospace;">${escapeHtml(isAr ? doc.currencyBreakdown.YER_ADEN.formattedAr : doc.currencyBreakdown.YER_ADEN.formattedEn)}</strong></div>
      <div class="curr-cell"><div style="color:#64748b;">${isAr ? 'ريال يمني (صنعاء)' : "YER (Sana'a)"}</div><strong style="font-family:monospace;">${escapeHtml(isAr ? doc.currencyBreakdown.YER_SANAA.formattedAr : doc.currencyBreakdown.YER_SANAA.formattedEn)}</strong></div>
    </div>

    <div class="grid2">
      <div class="box">
        <div style="font-weight:700;margin-bottom:4px;">${isAr ? 'ملخص التسوية والضمان المالي (US GAAP)' : 'Financial & Escrow Settlement Summary'}</div>
        <div>${isAr ? 'إجمالي العقد' : 'Contract Total'}: <strong style="font-family:monospace;">$${(doc.totalsCents.subtotalCents / 100).toFixed(2)}</strong></div>
        <div>${isAr ? 'المدفوع حتى تاريخه' : 'Paid to Date'}: <strong style="font-family:monospace;">$${(doc.totalsCents.paidToDateCents / 100).toFixed(2)}</strong></div>
        <div>${isAr ? 'المبلغ المجمد' : 'Held Reserve'}: <strong style="font-family:monospace;">$${(doc.totalsCents.heldCents / 100).toFixed(2)}</strong> · ${isAr ? 'المسترد' : 'Refunded'}: <strong style="font-family:monospace;">$${(doc.totalsCents.refundedCents / 100).toFixed(2)}</strong></div>
        <div>${isAr ? 'الرصيد المتبقي' : 'Balance Due'}: <strong style="font-family:monospace;">$${(doc.totalsCents.balanceDueCents / 100).toFixed(2)}</strong></div>
      </div>
      <div class="box">
        <div style="font-weight:700;margin-bottom:4px;">${isAr ? 'التواقيع والتحقق الرقمي' : 'Signatures & Verification'}</div>
        <div>${isAr ? 'توقيع الشاحن' : 'Shipper'}: ${doc.signatures.shipperSigned ? '✓' : '—'} · ${isAr ? 'الناقل' : 'Carrier'}: ${doc.signatures.carrierSigned ? '✓' : '—'} · ${isAr ? 'المستلم (ePOD)' : 'Receiver (ePOD)'}: ${doc.signatures.receiverSigned ? '✓' : 'Pending'}</div>
        <div>${isAr ? 'صور الأختام والتحميل' : 'Seal / Cargo Photos'}: ${doc.signatures.sealPhotoCount}</div>
        <div style="font-family:monospace;font-size:10px;color:#475569;margin-top:4px;">${escapeHtml(doc.trackingUrl)}</div>
      </div>
    </div>

    <div style="font-size:11px;color:#475569;line-height:1.6;">${escapeHtml(isAr ? doc.notesAr : doc.notesEn)}</div>

    <div class="footer">
      <span>Trucker OS · https://trucker-ye.online</span>
      <span>Verify ID: ${escapeHtml(doc.verificationCode)}</span>
    </div>
  </div>
</body>
</html>`;
}

export function printBrandedDocumentAsPdf(doc: BrandedDocumentPayload, locale: LocaleCode): void {
  const html = buildBrandedDocumentPrintHtml(doc, locale);
  printHtmlViaHiddenIframe(html);
}

export function exportRowsToPrintablePdf(params: {
  titleEn: string;
  titleAr: string;
  subtitleEn: string;
  subtitleAr: string;
  rows: Record<string, unknown>[];
  locale: LocaleCode;
}): void {
  const isAr = params.locale === 'ar';
  const headers = params.rows.length > 0 ? Object.keys(params.rows[0]) : [];
  const html = `<!DOCTYPE html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(isAr ? params.titleAr : params.titleEn)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #0f172a; margin: 0; }
    h1 { font-size: 18px; margin: 0 0 4px 0; }
    p { font-size: 12px; color: #475569; margin: 0 0 14px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th { background: #f1f5f9; border-bottom: 2px solid #94a3b8; padding: 7px 8px; text-align: start; }
    td { border-bottom: 1px solid #e2e8f0; padding: 6px 8px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(isAr ? params.titleAr : params.titleEn)}</h1>
  <p>${escapeHtml(isAr ? params.subtitleAr : params.subtitleEn)} · ${new Date().toLocaleString(isAr ? 'ar-YE' : 'en-US')}</p>
  <table>
    <thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
    <tbody>
      ${params.rows
        .map(
          (r) =>
            `<tr>${headers.map((h) => `<td>${escapeHtml(String(sanitizeExportCell(r[h])))}</td>`).join('')}</tr>`
        )
        .join('')}
    </tbody>
  </table>
</body>
</html>`;
  printHtmlViaHiddenIframe(html);
}

export interface BatchVoucherPdfLine {
  accountCode: string;
  accountNameEn: string;
  accountNameAr: string;
  debitCents: number;
  creditCents: number;
  memoEn?: string;
  memoAr?: string;
  corridorCode?: string;
  truckId?: string;
  shipmentId?: string;
  tenderRef?: string;
}

export interface BatchVoucherPdfItem {
  id: string;
  entryNumber: string;
  postedAt: string;
  status?: string;
  referenceType: string;
  referenceId: string;
  descriptionEn: string;
  descriptionAr: string;
  totalDebitCents: number;
  totalCreditCents: number;
  lines: BatchVoucherPdfLine[];
}

export function buildBatchVouchersPrintHtml(params: {
  vouchers: BatchVoucherPdfItem[];
  locale: LocaleCode;
  subtitleEn?: string;
  subtitleAr?: string;
}): string {
  const isAr = params.locale === 'ar';
  const title = isAr
    ? `حزمة سندات القيد المحاسبية (${params.vouchers.length})`
    : `Accounting Voucher Packet (${params.vouchers.length})`;
  const subtitle = isAr
    ? params.subtitleAr || 'دفتر الأستاذ العام — Trucker OS (US GAAP)'
    : params.subtitleEn || 'General Ledger — Trucker OS (US GAAP)';

  const cardsHtml = params.vouchers
    .map((v, idx) => {
      const balanced = v.totalDebitCents === v.totalCreditCents && v.totalDebitCents > 0;
      const statusLabel = (v.status || 'POSTED').toUpperCase();
      const rowsHtml = (v.lines || [])
        .map((ln) => {
          const dims = [ln.corridorCode, ln.tenderRef, ln.shipmentId, ln.truckId].filter(Boolean).join(' · ');
          const memo = (isAr ? ln.memoAr : ln.memoEn) || '';
          const memoCell = dims ? `${memo ? `${memo} — ` : ''}${dims}` : memo || '—';
          return `<tr>
            <td style="font-family:monospace;font-weight:700;">${escapeHtml(String(sanitizeExportCell(ln.accountCode)))}</td>
            <td>${escapeHtml(String(sanitizeExportCell(isAr ? ln.accountNameAr : ln.accountNameEn)))}</td>
            <td>${escapeHtml(String(sanitizeExportCell(memoCell)))}</td>
            <td style="text-align:end;font-family:monospace;">${ln.debitCents > 0 ? `$${(ln.debitCents / 100).toFixed(2)}` : '—'}</td>
            <td style="text-align:end;font-family:monospace;">${ln.creditCents > 0 ? `$${(ln.creditCents / 100).toFixed(2)}` : '—'}</td>
          </tr>`;
        })
        .join('');

      return `<section class="voucher-card${idx > 0 ? ' page-break' : ''}">
        <div class="v-header">
          <div>
            <div class="v-num">${escapeHtml(String(sanitizeExportCell(v.entryNumber)))}</div>
            <div class="v-desc">${escapeHtml(String(sanitizeExportCell(isAr ? v.descriptionAr : v.descriptionEn)))}</div>
            <div class="v-meta">${escapeHtml(String(sanitizeExportCell(v.referenceType)))} · ${escapeHtml(String(sanitizeExportCell(v.referenceId)))}</div>
          </div>
          <div style="text-align:end;">
            <span class="badge ${balanced ? 'badge-ok' : 'badge-err'}">${escapeHtml(statusLabel)} · ${balanced ? 'DR == CR' : 'UNBALANCED'}</span>
            <div class="v-meta" style="margin-top:4px;">${escapeHtml(v.postedAt.slice(0, 10))}</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>${isAr ? 'الكود' : 'Code'}</th>
              <th>${isAr ? 'الحساب' : 'GL Account'}</th>
              <th>${isAr ? 'البيان / الأبعاد' : 'Memo / Logistics Dims'}</th>
              <th style="text-align:end;">${isAr ? 'مدين (USD)' : 'Debit (USD)'}</th>
              <th style="text-align:end;">${isAr ? 'دائن (USD)' : 'Credit (USD)'}</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr>
              <td colspan="3" style="font-weight:700;">${isAr ? 'الإجمالي' : 'Totals'}</td>
              <td style="text-align:end;font-family:monospace;font-weight:700;">$${(v.totalDebitCents / 100).toFixed(2)}</td>
              <td style="text-align:end;font-family:monospace;font-weight:700;">$${(v.totalCreditCents / 100).toFixed(2)}</td>
            </tr>
          </tfoot>
        </table>
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #0f172a; margin: 0; }
    .top { border-bottom: 2px solid #d97706; padding-bottom: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: baseline; }
    .top h1 { font-size: 16px; margin: 0; }
    .top p { font-size: 11px; color: #475569; margin: 0; }
    .voucher-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; margin-bottom: 14px; }
    .page-break { page-break-before: always; }
    .v-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 10px; }
    .v-num { font-family: monospace; font-size: 14px; font-weight: 800; color: #b45309; }
    .v-desc { font-size: 12px; font-weight: 600; margin-top: 2px; }
    .v-meta { font-size: 10px; color: #64748b; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 700; }
    .badge-ok { background: #dcfce7; color: #166534; }
    .badge-err { background: #fee2e2; color: #991b1b; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th { background: #f8fafc; border-bottom: 1.5px solid #94a3b8; padding: 6px 8px; text-align: start; }
    td { border-bottom: 1px solid #e2e8f0; padding: 5px 8px; }
    tfoot td { border-top: 2px solid #94a3b8; background: #f8fafc; }
  </style>
</head>
<body>
  <div class="top">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(subtitle)} · ${new Date().toLocaleString(isAr ? 'ar-YE' : 'en-US')}</p>
  </div>
  ${cardsHtml}
</body>
</html>`;
}

export function exportBatchVouchersToPrintablePdf(params: {
  vouchers: BatchVoucherPdfItem[];
  locale: LocaleCode;
  subtitleEn?: string;
  subtitleAr?: string;
}): void {
  if (params.vouchers.length === 0) return;
  const html = buildBatchVouchersPrintHtml(params);
  printHtmlViaHiddenIframe(html);
}

export interface ParsedJournalImportLine {
  rowNumber: number;
  account_code: string;
  debit_cents: number;
  credit_cents: number;
  memo?: string;
  corridor_code?: string;
  truck_id?: string;
  shipment_id?: string;
  tender_ref?: string;
}

export interface ParsedJournalImportResult {
  lines: ParsedJournalImportLine[];
  errors: string[];
  totalDebitCents: number;
  totalCreditCents: number;
  isBalanced: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseMoneyToCents(rawCents: unknown, rawUsd: unknown): number {
  if (rawCents !== undefined && rawCents !== null && String(rawCents).trim() !== '') {
    const n = Number(String(rawCents).replace(/,/g, '').trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : -1;
  }
  if (rawUsd !== undefined && rawUsd !== null && String(rawUsd).trim() !== '') {
    const n = Number(String(rawUsd).replace(/[$,\s]/g, '').trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : -1;
  }
  return 0;
}

export function parseJournalImportRows(rawRows: Record<string, unknown>[]): ParsedJournalImportResult {
  const lines: ParsedJournalImportLine[] = [];
  const errors: string[] = [];
  let totalDebitCents = 0;
  let totalCreditCents = 0;

  rawRows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const norm: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw || {})) {
      norm[k.trim().toLowerCase().replace(/[\s-]+/g, '_')] = v;
    }

    const code = String(norm.account_code ?? norm.gl_account ?? norm.account ?? '').trim();
    if (!code) {
      errors.push(`Row ${rowNum}: missing account_code.`);
      return;
    }

    const debitCents = parseMoneyToCents(norm.debit_cents, norm.debit_usd ?? norm.debit);
    const creditCents = parseMoneyToCents(norm.credit_cents, norm.credit_usd ?? norm.credit);
    if (debitCents < 0 || creditCents < 0) {
      errors.push(`Row ${rowNum} (${code}): invalid negative or non-numeric debit/credit amount.`);
      return;
    }
    if ((debitCents > 0 && creditCents > 0) || (debitCents === 0 && creditCents === 0)) {
      errors.push(`Row ${rowNum} (${code}): provide strictly either Debit OR Credit > 0.`);
      return;
    }

    const rawMemo = String(norm.memo ?? norm.description ?? '').trim();
    const safeMemo = rawMemo ? String(sanitizeExportCell(rawMemo)).slice(0, 240) : undefined;
    const rawCorridor = String(norm.corridor_code ?? norm.corridor ?? '').trim().toUpperCase();
    const rawTruckId = String(norm.truck_id ?? '').trim();
    const rawShipmentId = String(norm.shipment_id ?? '').trim();
    const rawTenderRef = String(norm.tender_ref ?? '').trim();

    if (rawTruckId && !UUID_RE.test(rawTruckId)) {
      errors.push(`Row ${rowNum} (${code}): truck_id must be a valid UUID when provided.`);
      return;
    }
    if (rawShipmentId && !UUID_RE.test(rawShipmentId)) {
      errors.push(`Row ${rowNum} (${code}): shipment_id must be a valid UUID when provided.`);
      return;
    }

    totalDebitCents += debitCents;
    totalCreditCents += creditCents;
    lines.push({
      rowNumber: rowNum,
      account_code: code,
      debit_cents: debitCents,
      credit_cents: creditCents,
      memo: safeMemo,
      corridor_code: rawCorridor ? String(sanitizeExportCell(rawCorridor)).slice(0, 32) : undefined,
      truck_id: rawTruckId || undefined,
      shipment_id: rawShipmentId || undefined,
      tender_ref: rawTenderRef ? String(sanitizeExportCell(rawTenderRef)).slice(0, 64) : undefined,
    });
  });

  if (lines.length < 2) {
    errors.push('Import must contain at least 2 valid double-entry lines.');
  }
  const isBalanced = totalDebitCents > 0 && totalDebitCents === totalCreditCents;
  if (lines.length >= 2 && !isBalanced) {
    errors.push(
      `Out of balance: Total Debit $${(totalDebitCents / 100).toFixed(2)} != Total Credit $${(totalCreditCents / 100).toFixed(2)}.`
    );
  }

  return { lines, errors, totalDebitCents, totalCreditCents, isBalanced };
}

export function downloadJournalImportTemplate(format: 'csv' | 'xlsx', mode: 'JOURNAL_ENTRY' | 'OPENING_BALANCE'): void {
  const sampleRows =
    mode === 'OPENING_BALANCE'
      ? [
          {
            account_code: '1000',
            debit_usd: '25000.00',
            credit_usd: '0',
            memo: 'Opening Operating Cash Balance',
            corridor_code: 'ADE-SAH',
            truck_id: '',
            shipment_id: '',
            tender_ref: '',
          },
          {
            account_code: '3000',
            debit_usd: '0',
            credit_usd: '25000.00',
            memo: 'Opening Retained Earnings Offset',
            corridor_code: 'ADE-SAH',
            truck_id: '',
            shipment_id: '',
            tender_ref: '',
          },
        ]
      : [
          {
            account_code: '5010',
            debit_usd: '1250.00',
            credit_usd: '0',
            memo: 'Linehaul corridor accrual',
            corridor_code: 'ADE-RUH',
            truck_id: '',
            shipment_id: '',
            tender_ref: 'TND-2026-001',
          },
          {
            account_code: '2000',
            debit_usd: '0',
            credit_usd: '1250.00',
            memo: 'Carrier payable accrual',
            corridor_code: 'ADE-RUH',
            truck_id: '',
            shipment_id: '',
            tender_ref: 'TND-2026-001',
          },
        ];

  const baseName = mode === 'OPENING_BALANCE' ? 'trucker-opening-balance-template' : 'trucker-journal-import-template';
  if (format === 'csv') {
    exportRowsToCsv(sampleRows, baseName);
  } else {
    exportRowsToExcel(sampleRows, baseName, 'JournalImport');
  }
}
