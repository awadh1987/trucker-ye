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
