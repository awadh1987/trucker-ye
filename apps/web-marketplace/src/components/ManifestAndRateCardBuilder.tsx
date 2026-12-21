'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CARGO_UOM_OPTIONS,
  DEFAULT_CBM_PER_FEU_RATIO,
  HANDOVER_POINT_LABELS,
  PHASE12_EQUIPMENT_MATRIX,
  PRICING_BASIS_LABELS,
  PRICING_LINE_CATEGORY_LABELS,
  calculateManifestAndRateCardSummary,
  getTenantCapabilityProfile,
  type CargoManifestLine,
  type CharterTermsConfig,
  type EquipmentUnitAllocation,
  type FreightManifestHeader,
  type HandoverPointType,
  type LocaleCode,
  type PricingBasisMode,
  type PricingLineCategory,
  type PricingRateLine,
} from '@trucker-os/shared-contracts';

export interface ManifestAndRateCardBuilderProps {
  locale: LocaleCode;
  tenantType?: string;
  isUnNgoZeroFee?: boolean;
  equipmentUnits: EquipmentUnitAllocation[];
  onEquipmentUnitsChange: (units: EquipmentUnitAllocation[]) => void;
  cargoLines: CargoManifestLine[];
  onCargoLinesChange: (lines: CargoManifestLine[], header?: FreightManifestHeader) => void;
  pricingLines: PricingRateLine[];
  onPricingLinesChange: (lines: PricingRateLine[]) => void;
  charterTerms?: CharterTermsConfig;
  onCharterTermsChange?: (next: CharterTermsConfig) => void;
  section?: 'ALL' | 'CARGO_MANIFEST' | 'RATE_CARD';
  showStickyCalculator?: boolean;
}

const PRICING_CATEGORIES = Object.keys(PRICING_LINE_CATEGORY_LABELS) as PricingLineCategory[];
const PRICING_BASIS_MODES = Object.keys(PRICING_BASIS_LABELS) as PricingBasisMode[];
const HANDOVER_POINTS = Object.keys(HANDOVER_POINT_LABELS) as HandoverPointType[];

const DEFAULT_CHARTER_TERMS: CharterTermsConfig = {
  pricing_basis: 'PER_FEU_INDICATIVE',
  cbm_per_feu_ratio: DEFAULT_CBM_PER_FEU_RATIO,
  conversion_ratio_locked: true,
  handover_point: 'QUAYSIDE_TALLY_SIGNED',
  war_risk_insurance_included: true,
  stevedoring_shunting_included: true,
  split_award_allowed: true,
  dual_envelope_enabled: true,
};

export function ManifestAndRateCardBuilder({
  locale,
  tenantType,
  isUnNgoZeroFee = false,
  equipmentUnits,
  onEquipmentUnitsChange,
  cargoLines,
  onCargoLinesChange,
  pricingLines,
  onPricingLinesChange,
  charterTerms: externalCharterTerms,
  onCharterTermsChange,
  section = 'ALL',
  showStickyCalculator = true,
}: ManifestAndRateCardBuilderProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const capability = useMemo(
    () => getTenantCapabilityProfile(tenantType || (isUnNgoZeroFee ? 'UN_NGO_HUMANITARIAN' : 'FREIGHT_FORWARDER_3PL')),
    [tenantType, isUnNgoZeroFee]
  );
  const allowedEquipmentGroups = capability.allowedEquipmentGroups;
  const showsCharterSeaControls = capability.showsSeaVesselBlControls;
  const showsCharterAirControls = capability.showsAirUldAwbControls;
  const showsSledQuarantine = capability.showsWarehouseBinSledControls;
  const showsExemptionRateCats = capability.showsExemptionControls;
  const allowedPricingCategories = useMemo(
    () =>
      PRICING_CATEGORIES.filter((cat) => {
        if ((cat === 'EXEMPTION_FEE' || cat === 'AUTHORITY_FEE') && !showsExemptionRateCats) {
          return false;
        }
        if (
          (cat === 'ORIGIN_CLEARANCE' ||
            cat === 'RELEASE_ORDER' ||
            cat === 'BORDER_CLEARANCE' ||
            cat === 'INLAND_CLEARANCE') &&
          !capability.showsCustomsHsAcdControls &&
          !capability.showsFleetWidgets
        ) {
          return false;
        }
        return true;
      }),
    [showsExemptionRateCats, capability.showsCustomsHsAcdControls, capability.showsFleetWidgets]
  );

  const fmInputRef = useRef<HTMLInputElement | null>(null);
  const rcInputRef = useRef<HTMLInputElement | null>(null);
  const [importingKind, setImportingKind] = useState<'FM' | 'RC' | null>(null);
  const [importFeedback, setImportFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [localCharterTerms, setLocalCharterTerms] = useState<CharterTermsConfig>(
    externalCharterTerms || DEFAULT_CHARTER_TERMS
  );
  const charterTerms = externalCharterTerms || localCharterTerms;
  const updateCharterTerms = (patch: Partial<CharterTermsConfig>) => {
    const next = { ...charterTerms, ...patch };
    setLocalCharterTerms(next);
    onCharterTermsChange?.(next);
  };
  const [manifestHeader, setManifestHeader] = useState<FreightManifestHeader>({
    ref_no: '',
    modality: 'ROAD',
    origin_warehouse: '',
    destination_warehouse: '',
  });

  const summary = useMemo(
    () =>
      calculateManifestAndRateCardSummary({
        equipmentUnits,
        cargoLines,
        pricingLines,
        isUnNgoZeroFee,
        cbmPerFeuRatio: charterTerms.cbm_per_feu_ratio,
      }),
    [equipmentUnits, cargoLines, pricingLines, isUnNgoZeroFee, charterTerms.cbm_per_feu_ratio]
  );

  const fmtUsd = (cents: number) =>
    `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const handleImportXlsx = async (kind: 'FM' | 'RC', file: File | null) => {
    if (!file) return;
    setImportingKind(kind);
    setImportFeedback(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const endpoint =
        kind === 'FM'
          ? '/api/v2/phase12/import/freight-manifest'
          : '/api/v2/phase12/import/rate-card';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'X-Requested-With': 'fetch' },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setImportFeedback({
          kind: 'err',
          text: data.detail || t('Failed to import .xlsx workbook.', 'تعذر استيراد ملف الإكسل.'),
        });
        return;
      }
      if (kind === 'FM') {
        const nextLines = Array.isArray(data.cargo_lines) ? (data.cargo_lines as CargoManifestLine[]) : [];
        const hdr = (data.header || manifestHeader) as FreightManifestHeader;
        setManifestHeader(hdr);
        setImportWarnings(Array.isArray(data.warnings) ? (data.warnings as string[]) : []);
        onCargoLinesChange(nextLines, hdr);
        setImportFeedback({
          kind: 'ok',
          text: t(
            `Imported ${nextLines.length} Freight Manifest line(s) from ${file.name} (SHA-256: ${String(data.sha256_digest || '').slice(0, 12)}…).`,
            `تم استيراد ${nextLines.length} سطر من منافيست الشحن من ${file.name}.`
          ),
        });
      } else {
        const nextRates = Array.isArray(data.pricing_lines) ? (data.pricing_lines as PricingRateLine[]) : [];
        setImportWarnings(Array.isArray(data.warnings) ? (data.warnings as string[]) : []);
        onPricingLinesChange(nextRates);
        setImportFeedback({
          kind: 'ok',
          text: t(
            `Imported ${nextRates.length} Rate Card line(s) from ${file.name} (Net: ${fmtUsd(data.summary?.net_total_usd_cents || 0)}).`,
            `تم استيراد ${nextRates.length} بند تسعير من ${file.name}.`
          ),
        });
      }
    } catch {
      setImportFeedback({
        kind: 'err',
        text: t('Network error while importing .xlsx file.', 'خطأ في الاتصال أثناء استيراد الملف.'),
      });
    } finally {
      setImportingKind(null);
      if (fmInputRef.current) fmInputRef.current.value = '';
      if (rcInputRef.current) rcInputRef.current.value = '';
    }
  };

  const addEquipmentUnit = () => {
    const firstAllowedGroup = allowedEquipmentGroups[0] || 'TRUCK';
    const defaultOpt =
      PHASE12_EQUIPMENT_MATRIX.find((o) => o.group === firstAllowedGroup) ||
      PHASE12_EQUIPMENT_MATRIX[0];
    onEquipmentUnitsChange([
      ...equipmentUnits,
      { equipment_code: defaultOpt.code, group: defaultOpt.group, quantity: 1 },
    ]);
  };

  const addCargoLine = () => {
    onCargoLinesChange([
      ...cargoLines,
      {
        line_no: cargoLines.length + 1,
        material_sku: `SKU-${String(cargoLines.length + 1).padStart(3, '0')}`,
        material_description: '',
        uom: 'CARTON',
        qty: 100,
        pallets: 4,
        cartons: 100,
        cbm: 6.4,
        gross_weight_kg: 1850,
        value_usd_cents: 450000,
      },
    ]);
  };

  const addPricingLine = (preset?: Partial<PricingRateLine>) => {
    const rate = preset?.rate_usd_cents ?? 120000;
    const qty = preset?.quantity ?? 1;
    onPricingLinesChange([
      ...pricingLines,
      {
        line_no: pricingLines.length + 1,
        description: preset?.description ?? t('Linehaul Freight Charge', 'أجور الشحن والنقل'),
        category: preset?.category ?? 'FREIGHT',
        location: preset?.location ?? 'Salalah → Sana\'a',
        equipment_type: preset?.equipment_type ?? '40ft Reefer',
        rate_usd_cents: rate,
        quantity: qty,
        total_usd_cents: Math.round(rate * qty),
      },
    ]);
  };

  const loadCotoTemplateRates = () => {
    onPricingLinesChange([
      {
        line_no: 1,
        description: "Freight Salalah to Sana'a (40ft Reefer)",
        category: 'FREIGHT',
        location: "Salalah → Sana'a",
        equipment_type: '40ft Reefer',
        rate_usd_cents: 485000,
        quantity: 2,
        total_usd_cents: 970000,
      },
      {
        line_no: 2,
        description: "Exemption Filing (Aden / Sana'a)",
        category: 'EXEMPTION_FEE',
        location: "Aden / Sana'a",
        rate_usd_cents: 35000,
        quantity: 1,
        total_usd_cents: 35000,
      },
      {
        line_no: 3,
        description: 'Direct Release Order / Provisional Clearance (Aden)',
        category: 'RELEASE_ORDER',
        location: 'Aden',
        rate_usd_cents: 42000,
        quantity: 1,
        total_usd_cents: 42000,
      },
      {
        line_no: 4,
        description: 'Border Checkpoint Clearance (Shahen)',
        category: 'BORDER_CLEARANCE',
        location: 'Shahen',
        rate_usd_cents: 28000,
        quantity: 2,
        total_usd_cents: 56000,
      },
      {
        line_no: 5,
        description: 'Inland Checkpoint Clearance (Afar/Dhamar)',
        category: 'INLAND_CLEARANCE',
        location: 'Afar/Dhamar',
        rate_usd_cents: 19500,
        quantity: 2,
        total_usd_cents: 39000,
      },
      {
        line_no: 6,
        description: 'Authority / Regulatory Fees (SCAMCHA)',
        category: 'AUTHORITY_FEE',
        location: "Sana'a",
        rate_usd_cents: 25000,
        quantity: 1,
        total_usd_cents: 25000,
      },
      {
        line_no: 7,
        description: isUnNgoZeroFee ? 'Humanitarian Volume Discount' : 'Commercial Volume Discount',
        category: 'DISCOUNT',
        location: 'Corridor-Wide',
        rate_usd_cents: -17000,
        quantity: 1,
        total_usd_cents: -17000,
      },
    ]);
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-4">
      {importFeedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 ${
            importFeedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
              : 'border-rose-500/40 bg-rose-950/50 text-rose-300'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{importFeedback.text}</span>
        </div>
      )}

      {importWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-200 space-y-1">
          <div className="font-extrabold flex items-center gap-1.5 text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{t('Non-Blocking Workbook Tolerance Warnings', 'تنبيهات استيعاب جدول الإكسل (غير حاجزة)')}</span>
          </div>
          {importWarnings.map((w, idx) => (
            <div key={idx} className="text-[11px] text-amber-200/90">• {w}</div>
          ))}
        </div>
      )}

      {/* SECTION A: MULTI-UNIT EQUIPMENT & FREIGHT MANIFEST (FM-Sheet) */}
      {(section === 'ALL' || section === 'CARGO_MANIFEST') && (
        <div className="space-y-4">
          {/* Multi-Unit Equipment & Container Mix */}
          <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/75 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                <Layers className="h-4 w-4 text-amber-400" />
                <span>
                  {allowedEquipmentGroups.length === 1 && allowedEquipmentGroups[0] === 'SEA_CONTAINER'
                    ? t('Ocean Container & Vessel Mix (TEU / FEU / Reefer)', 'مصفوفة الحاويات البحرية (TEU / FEU / مبردة)')
                    : allowedEquipmentGroups.length === 1 && allowedEquipmentGroups[0] === 'AIR_CARGO'
                      ? t('Air Cargo ULD & Cold-Chain Unit Mix', 'مصفوفة وحدات الشحن الجوي (ULD وسلسلة التبريد)')
                      : allowedEquipmentGroups.length === 1 && allowedEquipmentGroups[0] === 'TRUCK'
                        ? t('Land Fleet & Truck Unit Mix', 'مصفوفة الشاحنات والمعدات البرية')
                        : t(
                            'Multi-Unit Equipment & Container Mix (Trucks + Sea Containers + Air ULDs)',
                            'مصفوفة المعدات والحاويات المتعددة (شاحنات + حاويات بحرية + شحن جوي ULD)'
                          )}
                </span>
              </div>
              <button
                type="button"
                onClick={addEquipmentUnit}
                className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('Add Unit Class', 'إضافة وحدة')}</span>
              </button>
            </div>

            <div className="space-y-2">
              {equipmentUnits.map((unit, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-xs"
                >
                  <select
                    value={unit.equipment_code}
                    onChange={(e) => {
                      const spec = PHASE12_EQUIPMENT_MATRIX.find((o) => o.code === e.target.value);
                      onEquipmentUnitsChange(
                        equipmentUnits.map((u, i) =>
                          i === idx
                            ? {
                                ...u,
                                equipment_code: e.target.value,
                                group: spec?.group ?? 'TRUCK',
                              }
                            : u
                        )
                      );
                    }}
                    className="sm:col-span-6 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    {allowedEquipmentGroups.map((grp) => (
                      <optgroup
                        key={grp}
                        label={
                          grp === 'TRUCK'
                            ? t('Trucks', 'الشاحنات البرية')
                            : grp === 'SEA_CONTAINER'
                              ? t('Sea Containers', 'الحاويات البحرية')
                              : t('Air Cargo / ULDs', 'الشحن الجوي / ULD')
                        }
                      >
                        {PHASE12_EQUIPMENT_MATRIX.filter((o) => o.group === grp).map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {isAr ? opt.labelAr : opt.labelEn}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={unit.quantity}
                    onChange={(e) =>
                      onEquipmentUnitsChange(
                        equipmentUnits.map((u, i) =>
                          i === idx ? { ...u, quantity: Math.max(1, Number(e.target.value) || 1) } : u
                        )
                      )
                    }
                    className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    dir="ltr"
                  />
                  <input
                    type="text"
                    value={unit.notes || ''}
                    onChange={(e) =>
                      onEquipmentUnitsChange(
                        equipmentUnits.map((u, i) => (i === idx ? { ...u, notes: e.target.value } : u))
                      )
                    }
                    placeholder={t('Temp / Seal / Notes...', 'درجة التبريد / ملاحظات...')}
                    className="sm:col-span-3 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => onEquipmentUnitsChange(equipmentUnits.filter((_, i) => i !== idx))}
                      className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Freight Manifest (`FM-Sheet`) Importer & Line Items */}
          <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/75 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                  <FileSpreadsheet className="h-4 w-4 text-amber-400" />
                  <span>
                    {t(
                      'Freight Manifest (`FM-Sheet`) Cargo Lines — SKU, Batch, SLED/BBD, PO#, BL/AWB',
                      'منافيست الشحن (FM-Sheet) — الأصناف، الدفعات، الصلاحية SLED، أمر الشراء، البوليصة'
                    )}
                  </span>
                </div>
                {manifestHeader.ref_no && (
                  <div className="text-[11px] font-mono text-slate-400">
                    Ref: {manifestHeader.ref_no} · {manifestHeader.origin_warehouse || '—'} →{' '}
                    {manifestHeader.destination_warehouse || '—'}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fmInputRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => void handleImportXlsx('FM', e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={importingKind === 'FM'}
                  onClick={() => fmInputRef.current?.click()}
                  className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {importingKind === 'FM'
                      ? t('Importing FM-Sheet...', 'جاري الاستيراد...')
                      : t('Import FM-Sheet (.xlsx)', 'استيراد منافيست (.xlsx)')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={addCargoLine}
                  className="rounded-xl border border-amber-500/40 bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t('Add Cargo Line', 'إضافة صنف')}</span>
                </button>
              </div>
            </div>

            {cargoLines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-center text-xs text-slate-400">
                {t(
                  'Upload an Excel Freight Manifest (FM COTO OA26009 layout) or click "Add Cargo Line" to enter SKU, Batch, SLED/BBD, PO#, BL/AWB, Pallets, CTN, CBM & Weight.',
                  'ارفع ملف إكسل لمنافيست الشحن (نموذج FM-Sheet) أو أضف أصناف الشحنة يدوياً مع الدفعة والصلاحية والوزن والحجم.'
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 text-start">
                      <th className="py-1.5 px-1.5 text-start">SKU</th>
                      <th className="py-1.5 px-1.5 text-start">{t('Description', 'الوصف')}</th>
                      <th className="py-1.5 px-1.5 text-start">Batch / SLED</th>
                      <th className="py-1.5 px-1.5 text-start">PO# / BL-AWB</th>
                      <th className="py-1.5 px-1.5 text-start">UOM</th>
                      <th className="py-1.5 px-1.5 text-start">Qty</th>
                      <th className="py-1.5 px-1.5 text-start">Plt / CTN</th>
                      <th className="py-1.5 px-1.5 text-start">CBM / kg</th>
                      <th className="py-1.5 px-1.5 text-start">USD</th>
                      {showsSledQuarantine && (
                        <th className="py-1.5 px-1.5 text-start">{t('QC / SLED', 'الحجر / الصلاحية')}</th>
                      )}
                      <th className="py-1.5 px-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {cargoLines.map((line, idx) => (
                      <tr key={idx} className="border-b border-slate-800/70">
                        <td className="p-1">
                          <input
                            value={line.material_sku}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, material_sku: e.target.value } : c))
                              )
                            }
                            className="w-24 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-amber-300"
                          />
                        </td>
                        <td className="p-1">
                          <input
                            value={line.material_description}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx ? { ...c, material_description: e.target.value } : c
                                )
                              )
                            }
                            placeholder={t('Nutrition RUTF / Medicine...', 'وصف المادة...')}
                            className="w-40 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100"
                          />
                        </td>
                        <td className="p-1 space-y-1">
                          <input
                            value={line.batch_no || ''}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, batch_no: e.target.value } : c))
                              )
                            }
                            placeholder="Batch"
                            className="w-24 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono"
                          />
                          <input
                            value={line.sled_expiry_date || ''}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx ? { ...c, sled_expiry_date: e.target.value } : c
                                )
                              )
                            }
                            placeholder="SLED YYYY-MM-DD"
                            className="w-24 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300"
                          />
                        </td>
                        <td className="p-1 space-y-1">
                          <input
                            value={line.po_number || ''}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, po_number: e.target.value } : c))
                              )
                            }
                            placeholder="PO#"
                            className="w-24 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono"
                          />
                          <input
                            value={line.bl_or_awb || ''}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, bl_or_awb: e.target.value } : c))
                              )
                            }
                            placeholder="BL/AWB"
                            className="w-24 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-sky-300"
                          />
                        </td>
                        <td className="p-1">
                          <select
                            value={line.uom}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, uom: e.target.value } : c))
                              )
                            }
                            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono"
                          >
                            {CARGO_UOM_OPTIONS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1">
                          <input
                            type="number"
                            min={0}
                            value={line.qty}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, qty: Number(e.target.value) || 0 } : c))
                              )
                            }
                            className="w-16 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono"
                            dir="ltr"
                          />
                        </td>
                        <td className="p-1 space-y-1">
                          <input
                            type="number"
                            min={0}
                            value={line.pallets}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx ? { ...c, pallets: Number(e.target.value) || 0 } : c
                                )
                              )
                            }
                            className="w-16 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono"
                            dir="ltr"
                          />
                          <input
                            type="number"
                            min={0}
                            value={line.cartons}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx ? { ...c, cartons: Number(e.target.value) || 0 } : c
                                )
                              )
                            }
                            className="w-16 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300"
                            dir="ltr"
                          />
                        </td>
                        <td className="p-1 space-y-1">
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={line.cbm}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) => (i === idx ? { ...c, cbm: Number(e.target.value) || 0 } : c))
                              )
                            }
                            className="w-16 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono"
                            dir="ltr"
                          />
                          <input
                            type="number"
                            min={0}
                            value={line.gross_weight_kg}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx ? { ...c, gross_weight_kg: Number(e.target.value) || 0 } : c
                                )
                              )
                            }
                            className="w-16 block rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300"
                            dir="ltr"
                          />
                        </td>
                        <td className="p-1">
                          <input
                            type="number"
                            min={0}
                            value={Math.round((line.value_usd_cents || 0) / 100)}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx
                                    ? { ...c, value_usd_cents: Math.round((Number(e.target.value) || 0) * 100) }
                                    : c
                                )
                              )
                            }
                            className="w-20 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-emerald-300"
                            dir="ltr"
                          />
                        </td>
                        {showsSledQuarantine && (
                          <td className="p-1">
                            <button
                              type="button"
                              onClick={() =>
                                onCargoLinesChange(
                                  cargoLines.map((c, i) =>
                                    i === idx
                                      ? {
                                          ...c,
                                          quarantine_flag: !c.quarantine_flag,
                                          quarantine_reason: !c.quarantine_flag ? 'MANUAL_HOLD' : null,
                                        }
                                      : c
                                  )
                                )
                              }
                              className={`rounded-md px-2 py-1 text-[10px] font-bold cursor-pointer border ${
                                line.quarantine_flag || line.temp_excursion_flag
                                  ? 'border-rose-500/50 bg-rose-950/60 text-rose-300'
                                  : 'border-emerald-500/35 bg-emerald-950/40 text-emerald-300'
                              }`}
                            >
                              {line.quarantine_flag || line.temp_excursion_flag
                                ? line.quarantine_reason || 'QUARANTINE'
                                : t('OK', 'سليم')}
                            </button>
                          </td>
                        )}
                        <td className="p-1">
                          <button
                            type="button"
                            onClick={() => onCargoLinesChange(cargoLines.filter((_, i) => i !== idx))}
                            className="p-1 text-rose-400 hover:bg-rose-500/15 rounded cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION B: CHARTER PRICING BASIS LOCK, INCOTERMS 2020 HANDOVER & MULTI-LINE RATE CARD */}
      {(section === 'ALL' || section === 'RATE_CARD') && (
        <div className="space-y-4">
          {/* Charter Pricing Basis Lock (49.2 CBM/FEU for Sea/Multimodal; Air ULD/Charter for Air; hidden for Road-Only/Warehouse) */}
          {(showsCharterSeaControls || showsCharterAirControls) && (
          <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                <Lock className="h-4 w-4 text-amber-400" />
                <span>
                  {showsCharterSeaControls
                    ? t(
                        'Charter Pricing Basis Lock (49.2 CBM/FEU) & Incoterms 2020 Handover Liability',
                        'قفل أساس تسعير الاستئجار (49.2 م³/FEU) ونقطة تسليم Incoterms 2020'
                      )
                    : t(
                        'Air Cargo Charter Pricing Basis (ULD / Multi-Stop) & Incoterms 2020 Handover',
                        'أساس تسعير الاستئجار الجوي (ULD / متعدد المحطات) ونقطة تسليم Incoterms 2020'
                      )}
                </span>
              </div>
              {showsCharterSeaControls && (
                <span className="rounded-lg border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  {charterTerms.conversion_ratio_locked
                    ? `LOCKED ${charterTerms.cbm_per_feu_ratio} CBM/FEU`
                    : `RATIO ${charterTerms.cbm_per_feu_ratio} CBM/FEU`}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-bold text-slate-300">{t('Pricing Basis', 'أساس التسعير')}</span>
                <select
                  value={charterTerms.pricing_basis}
                  onChange={(e) =>
                    updateCharterTerms({ pricing_basis: e.target.value as PricingBasisMode })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-amber-300 font-bold"
                >
                  {PRICING_BASIS_MODES.filter((pb) =>
                    showsCharterSeaControls ? true : pb !== 'PER_FEU_INDICATIVE'
                  ).map((pb) => (
                    <option key={pb} value={pb}>
                      {isAr ? PRICING_BASIS_LABELS[pb].ar : PRICING_BASIS_LABELS[pb].en}
                    </option>
                  ))}
                </select>
              </label>

              {showsCharterSeaControls && (
                <label className="space-y-1">
                  <span className="font-bold text-slate-300">
                    {t('Locked CBM/FEU Ratio', 'معامل التحويل (CBM/FEU)')}
                  </span>
                  <input
                    type="number"
                    step="0.1"
                    min={10}
                    max={100}
                    value={charterTerms.cbm_per_feu_ratio}
                    disabled={charterTerms.conversion_ratio_locked}
                    onChange={(e) =>
                      updateCharterTerms({
                        cbm_per_feu_ratio: Math.max(10, Number(e.target.value) || DEFAULT_CBM_PER_FEU_RATIO),
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 disabled:opacity-60"
                    dir="ltr"
                  />
                </label>
              )}

              <label className="space-y-1">
                <span className="font-bold text-slate-300">
                  {t('Incoterms 2020 Handover Point', 'نقطة انتقال المسؤولية (Incoterms 2020)')}
                </span>
                <select
                  value={charterTerms.handover_point}
                  onChange={(e) =>
                    updateCharterTerms({ handover_point: e.target.value as HandoverPointType })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                >
                  {HANDOVER_POINTS.filter((hp) =>
                    showsCharterSeaControls ? true : hp !== 'QUAYSIDE_TALLY_SIGNED'
                  ).map((hp) => (
                    <option key={hp} value={hp}>
                      {isAr ? HANDOVER_POINT_LABELS[hp].ar : HANDOVER_POINT_LABELS[hp].en}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-slate-200 pt-1">
              {showsCharterSeaControls && (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={charterTerms.conversion_ratio_locked}
                    onChange={(e) => updateCharterTerms({ conversion_ratio_locked: e.target.checked })}
                  />
                  <span className="font-bold">{t('Lock 49.2 CBM/FEU Ratio', 'قفل معامل 49.2 CBM/FEU')}</span>
                </label>
              )}
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={charterTerms.war_risk_insurance_included}
                  onChange={(e) =>
                    updateCharterTerms({ war_risk_insurance_included: e.target.checked })
                  }
                />
                <span className="font-bold">{t('War-Risk Insurance Included', 'يشمل تأمين مخاطر الحرب')}</span>
              </label>
              {showsCharterSeaControls && (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={charterTerms.stevedoring_shunting_included}
                    onChange={(e) =>
                      updateCharterTerms({ stevedoring_shunting_included: e.target.checked })
                    }
                  />
                  <span className="font-bold">{t('Stevedoring & Quayside Shunting', 'يشمل التفريغ والمناولة بالرصيف')}</span>
                </label>
              )}
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={charterTerms.split_award_allowed}
                  onChange={(e) => updateCharterTerms({ split_award_allowed: e.target.checked })}
                />
                <span className="font-bold">{t('Split Multi-Award Allowed', 'السماح بالترسية المجزأة')}</span>
              </label>
            </div>
          </div>
          )}

        <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/75 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
              <Calculator className="h-4 w-4 text-amber-400" />
              <span>
                {t(
                  "Multi-Line Rate Card (Freight, Aden/Sana'a Exemption, Release Order, Shahen, Afar/Dhamar, SCAMCHA)",
                  'بطاقة الأسعار متعددة البنود (الشحن، إعفاء عدن/صنعاء، أمر الإفراج، شحن، عفار/ذمار، SCAMCHA، الخصم)'
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={rcInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => void handleImportXlsx('RC', e.target.files?.[0] || null)}
              />
              <button
                type="button"
                disabled={importingKind === 'RC'}
                onClick={() => rcInputRef.current?.click()}
                className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>
                  {importingKind === 'RC'
                    ? t('Importing Rate Card...', 'جاري الاستيراد...')
                    : t('Import Rate Card (.xlsx)', 'استيراد قائمة أسعار (.xlsx)')}
                </span>
              </button>
              <button
                type="button"
                onClick={loadCotoTemplateRates}
                className="rounded-xl border border-sky-500/40 bg-sky-950/40 px-2.5 py-1.5 text-[11px] font-bold text-sky-300 hover:bg-sky-500/20 cursor-pointer"
              >
                {t('Salalah→Sana\'a Preset', 'نموذج صلالة←صنعاء')}
              </button>
              <button
                type="button"
                onClick={() => addPricingLine()}
                className="rounded-xl border border-amber-500/40 bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('Add Cost Line', 'إضافة بند')}</span>
              </button>
            </div>
          </div>

          {pricingLines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-center text-xs text-slate-400">
              {t(
                'Upload an Excel Price List (.xlsx), click "Salalah→Sana\'a Preset", or add itemized Freight, Exemption, Checkpoint Clearance & Authority lines.',
                'ارفع ملف قائمة الأسعار (.xlsx) أو حمّل نموذج صلالة←صنعاء أو أضف بنود الشحن والتخليص والإعفاء.'
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {pricingLines.map((pl, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-xs"
                >
                  <select
                    value={pl.category}
                    onChange={(e) => {
                      const nextCat = e.target.value as PricingLineCategory;
                      onPricingLinesChange(
                        pricingLines.map((item, i) => {
                          if (i !== idx) return item;
                          const rate =
                            nextCat === 'DISCOUNT' ? -Math.abs(item.rate_usd_cents) : Math.abs(item.rate_usd_cents);
                          return {
                            ...item,
                            category: nextCat,
                            rate_usd_cents: rate,
                            total_usd_cents: Math.round(rate * item.quantity),
                          };
                        })
                      );
                    }}
                    className="md:col-span-3 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-amber-300 font-bold"
                  >
                    {allowedPricingCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {isAr ? PRICING_LINE_CATEGORY_LABELS[cat].ar : PRICING_LINE_CATEGORY_LABELS[cat].en}
                      </option>
                    ))}
                  </select>
                  <input
                    value={pl.description}
                    onChange={(e) =>
                      onPricingLinesChange(
                        pricingLines.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                      )
                    }
                    className="md:col-span-3 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                  />
                  <input
                    value={pl.location || ''}
                    onChange={(e) =>
                      onPricingLinesChange(
                        pricingLines.map((item, i) => (i === idx ? { ...item, location: e.target.value } : item))
                      )
                    }
                    placeholder="Aden / Shahen / Afar"
                    className="md:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-300"
                  />
                  <input
                    type="number"
                    value={pl.rate_usd_cents / 100}
                    onChange={(e) => {
                      const rawUsd = Number(e.target.value) || 0;
                      const rateCents = Math.round(rawUsd * 100);
                      onPricingLinesChange(
                        pricingLines.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                rate_usd_cents: rateCents,
                                total_usd_cents: Math.round(rateCents * item.quantity),
                              }
                            : item
                        )
                      );
                    }}
                    className="md:col-span-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                    dir="ltr"
                  />
                  <input
                    type="number"
                    min={0.1}
                    step="0.5"
                    value={pl.quantity}
                    onChange={(e) => {
                      const qty = Math.max(0.1, Number(e.target.value) || 1);
                      onPricingLinesChange(
                        pricingLines.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                quantity: qty,
                                total_usd_cents: Math.round(item.rate_usd_cents * qty),
                              }
                            : item
                        )
                      );
                    }}
                    className="md:col-span-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                    dir="ltr"
                  />
                  <div
                    className={`md:col-span-1 font-mono font-extrabold text-end ${
                      pl.category === 'DISCOUNT' || pl.total_usd_cents < 0 ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                    dir="ltr"
                  >
                    {fmtUsd(pl.total_usd_cents)}
                  </div>
                  <div className="md:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => onPricingLinesChange(pricingLines.filter((_, i) => i !== idx))}
                      className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        </div>
      )}

      {/* STICKY LIVE CALCULATOR BAR */}
      {showStickyCalculator && (
        <div className="sticky bottom-3 z-20 rounded-2xl border border-amber-500/40 bg-slate-950/95 p-3.5 shadow-2xl backdrop-blur">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                {showsCharterSeaControls
                  ? t('Units / TEUs / Indicative FEUs', 'الوحدات / TEUs / FEU القياسية')
                  : showsCharterAirControls
                    ? t('Air ULDs & Volume (CBM)', 'وحدات ULD والحجم (CBM)')
                    : t('Land Units & Volume (CBM)', 'الشاحنات والحجم (CBM)')}
              </div>
              <div className="font-mono font-extrabold text-amber-300 mt-0.5" dir="ltr">
                {allowedEquipmentGroups.includes('TRUCK') ? `${summary.total_trucks} TRK · ` : ''}
                {showsCharterSeaControls ? `${summary.total_teus} TEU · ${summary.indicative_feus_from_cbm} FEU · ` : ''}
                {showsCharterAirControls && !showsCharterSeaControls ? `${summary.total_air_units} ULD · ` : ''}
                {summary.total_cbm} m³
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                {showsSledQuarantine
                  ? t('Weight, Units & SLED Quarantine', 'الوزن والطبالي وحالة الحجر SLED')
                  : t('Weight & Packaging Units', 'الوزن والطبالي')}
              </div>
              <div className="font-mono font-extrabold text-sky-300 mt-0.5" dir="ltr">
                {summary.total_weight_kg.toLocaleString()} kg · {summary.total_pallets} Plt
                {showsSledQuarantine && summary.quarantined_lots_count > 0 && (
                  <span className="text-rose-400"> · {summary.quarantined_lots_count} HOLD</span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                {t('Estimated Landed Cost', 'التكلفة الإجمالية المقدرة')}
              </div>
              <div className="font-mono font-extrabold text-emerald-400 mt-0.5" dir="ltr">
                {fmtUsd(summary.net_landed_cost_usd_cents)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-emerald-300 flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" />
                <span>{t('Escrow 1010 & Fee Breakdown', 'الضمان 1010 والعمولة')}</span>
              </div>
              <div className="font-mono font-extrabold text-slate-100 mt-0.5" dir="ltr">
                {isUnNgoZeroFee
                  ? `0% UN/NGO Fee · ${fmtUsd(summary.escrow_deposit_usd_cents)}`
                  : `${(summary.platform_fee_bps / 100).toFixed(1)}% Fee (${fmtUsd(summary.platform_fee_usd_cents)})`}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
