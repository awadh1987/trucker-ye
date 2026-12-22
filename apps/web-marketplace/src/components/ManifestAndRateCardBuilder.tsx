'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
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
  RATE_CARD_TEMPLATE_GROUP_LABELS,
  VIEWER_PERSONA_PROFILES,
  calculateManifestAndRateCardSummary,
  getRateCardTemplatesForTenant,
  getTenantCapabilityProfile,
  resolveFieldPlaceholders,
  resolveViewerPersona,
  resolveWorkspaceActionCapabilities,
  type CargoManifestLine,
  type CharterTermsConfig,
  type EquipmentUnitAllocation,
  type FreightManifestHeader,
  type HandoverPointType,
  type LocaleCode,
  type PricingBasisMode,
  type PricingLineCategory,
  type PricingRateLine,
  type TransportModalityCode,
} from '@trucker-os/shared-contracts';

import { ObsidianSelect } from './ObsidianSelect';
import { useTrucker } from '../context/TruckerContext';
import {
  exportMultiSheetExcel,
  exportRowsToPrintablePdf,
  parseSpreadsheetFile,
} from '../lib/excelPdfToolkit';

export interface ManifestAndRateCardBuilderProps {
  locale: LocaleCode;
  tenantType?: string;
  activeMode?: TransportModalityCode;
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
  readOnly?: boolean;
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
  activeMode,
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
  readOnly = false,
}: ManifestAndRateCardBuilderProps) {
  const { user } = useTrucker();
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const capability = useMemo(
    () => getTenantCapabilityProfile(tenantType || (isUnNgoZeroFee ? 'UN_NGO_HUMANITARIAN' : 'FREIGHT_FORWARDER_3PL')),
    [tenantType, isUnNgoZeroFee]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(capability.canonicalType),
    [capability.canonicalType]
  );
  const userAccess = useMemo(
    () => resolveWorkspaceActionCapabilities(capability.canonicalType, user?.role, user?.active_role),
    [capability.canonicalType, user?.role, user?.active_role]
  );
  const isReadOnly = readOnly || userAccess.isReadOnlyViewer;
  const fieldPlaceholders = useMemo(
    () => resolveFieldPlaceholders(capability.canonicalType, viewerPersona, isAr),
    [capability.canonicalType, viewerPersona, isAr]
  );
  const _personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const [incoterm2020, setIncoterm2020] = useState<'DPU' | 'CIF' | 'FOB' | 'DAP' | 'DDP'>(
    viewerPersona === 'ISSUER_NGO' ? 'DPU' : 'CIF'
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const availableTemplates = useMemo(
    () =>
      getRateCardTemplatesForTenant({
        tenantType: capability.canonicalType,
        activeMode: activeMode || null,
        isUnNgoZeroFee,
      }),
    [capability.canonicalType, activeMode, isUnNgoZeroFee]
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

  const handleExportManifestWorkbook = () => {
    exportMultiSheetExcel(
      [
        {
          sheetName: 'Freight_Manifest_FM',
          rows: cargoLines.map((cl) => ({
            LineNo: cl.line_no,
            SKU: cl.material_sku || '',
            Description: cl.material_description || '',
            Batch: cl.batch_no || '',
            SLED_BBD: cl.sled_expiry_date || '',
            PO_Ref: cl.po_number || '',
            BL_AWB: cl.bl_or_awb || '',
            UOM: cl.uom || 'CTN',
            Qty: cl.qty || 0,
            Pallets: cl.pallets || 0,
            Cartons: cl.cartons || 0,
            CBM: cl.cbm || 0,
            GrossWeightKg: cl.gross_weight_kg || 0,
            ValueUsd: ((cl.value_usd_cents || 0) / 100).toFixed(2),
          })),
        },
        {
          sheetName: 'Rate_Card_Lines',
          rows: pricingLines.map((pl) => ({
            LineNo: pl.line_no,
            Category: pl.category,
            Description: pl.description,
            Location: pl.location || '',
            EquipmentType: pl.equipment_type || 'PER_LOT',
            Qty: pl.quantity,
            UnitRateUsd: (pl.rate_usd_cents / 100).toFixed(2),
            TotalUsd: (pl.total_usd_cents / 100).toFixed(2),
          })),
        },
        {
          sheetName: 'Escrow_1010_Summary',
          rows: [
            {
              TenantType: capability.canonicalType,
              PricingBasis: charterTerms.pricing_basis,
              CbmPerFeuRatio: charterTerms.cbm_per_feu_ratio,
              Incoterm2020: incoterm2020,
              TotalWeightKg: summary.total_weight_kg,
              TotalCBM: summary.total_cbm,
              TotalPallets: summary.total_pallets,
              NetTotalUsd: (summary.net_landed_cost_usd_cents / 100).toFixed(2),
              PlatformFeeUsd: (summary.platform_fee_usd_cents / 100).toFixed(2),
              EscrowGL: '1010 (Segregated from 1000)',
            },
          ],
        },
      ],
      `trucker-manifest-ratecard-${new Date().toISOString().slice(0, 10)}`
    );
  };

  const handleExportManifestPdf = () => {
    exportRowsToPrintablePdf({
      titleEn: 'Freight Manifest (FM-Sheet) & Multi-Line Rate Card',
      titleAr: 'منافيست الشحن (FM-Sheet) وبطاقة الأسعار متعددة البنود',
      subtitleEn: `Scope: ${capability.canonicalType} · Incoterms® 2020: ${incoterm2020} · Net: ${fmtUsd(summary.net_landed_cost_usd_cents)} · GL 1010 Escrow`,
      subtitleAr: `النطاق: ${capability.canonicalType} · Incoterms® 2020: ${incoterm2020} · الصافي: ${fmtUsd(summary.net_landed_cost_usd_cents)} · ضمان GL 1010`,
      rows:
        pricingLines.length > 0
          ? pricingLines.map((pl) => ({
              Line: pl.line_no,
              Category: pl.category,
              Description: pl.description,
              Qty: pl.quantity,
              Rate: fmtUsd(pl.rate_usd_cents),
              Total: fmtUsd(pl.total_usd_cents),
            }))
          : cargoLines.map((cl) => ({
              Line: cl.line_no,
              SKU: cl.material_sku || '—',
              Description: cl.material_description || '—',
              Batch: cl.batch_no || '—',
              SLED: cl.sled_expiry_date || '—',
              CBM: cl.cbm || 0,
              Kg: cl.gross_weight_kg || 0,
            })),
      locale: isAr ? 'ar' : 'en',
    });
  };

  const handleImportXlsx = async (kind: 'FM' | 'RC', file: File | null) => {
    if (!file) return;
    setImportingKind(kind);
    setImportFeedback(null);
    try {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.csv') || lowerName.endsWith('.xls')) {
        const parsed = await parseSpreadsheetFile(file);
        const warnings: string[] = [];
        if (parsed.rows.length === 0) {
          setImportFeedback({
            kind: 'err',
            text: t('Spreadsheet has no data rows.', 'الملف لا يحتوي على صفوف بيانات.'),
          });
          return;
        }
        if (kind === 'FM') {
          const nextLines: CargoManifestLine[] = parsed.rows.map((r, idx) => {
            const sled = String(r.SLED || r.SLED_BBD || r.BBD || r.Expiry || '').trim();
            if (!sled && showsSledQuarantine) {
              warnings.push(`Row ${idx + 1}: missing SLED/BBD expiry date (non-blocking).`);
            }
            return {
              line_no: idx + 1,
              material_sku: String(r.SKU || r.sku || r.ItemCode || `ITEM-${idx + 1}`).trim(),
              material_description: String(r.Description || r.description || r.Cargo || r.Item || 'Custom Cargo').trim(),
              batch_no: String(r.Batch || r.batch_no || '').trim() || undefined,
              sled_expiry_date: sled || undefined,
              po_number: String(r.PO || r.PO_Ref || r.po_number || '').trim() || undefined,
              bl_or_awb: String(r.BL_AWB || r.bl_or_awb || '').trim() || undefined,
              uom: String(r.UOM || r.uom || 'CTN').trim().toUpperCase(),
              qty: Math.max(1, Number(r.Qty || r.qty || r.quantity || 1) || 1),
              pallets: Math.max(0, Number(r.Pallets || r.pallets || 0) || 0),
              cartons: Math.max(0, Number(r.Cartons || r.CTN || r.cartons || 0) || 0),
              cbm: Math.max(0, Number(r.CBM || r.cbm || 0) || 0),
              gross_weight_kg: Math.max(0, Number(r.GrossWeightKg || r.WeightKg || r.gross_weight_kg || 0) || 0),
              value_usd_cents: Math.round((Number(r.ValueUsd || r.value_usd || 0) || 0) * 100),
            };
          });
          setImportWarnings(warnings);
          onCargoLinesChange(nextLines, manifestHeader);
          setImportFeedback({
            kind: 'ok',
            text: t(
              `Imported ${nextLines.length} Freight Manifest line(s) from ${file.name}${warnings.length ? ` (${warnings.length} non-blocking warning(s))` : ''}.`,
              `تم استيراد ${nextLines.length} سطر من منافيست الشحن من ${file.name}${warnings.length ? ` (${warnings.length} تنبيهات غير معطّلة)` : ''}.`
            ),
          });
          return;
        }
        const nextRates: PricingRateLine[] = parsed.rows.map((r, idx) => {
          const rawCat = String(r.Category || r.category || 'FREIGHT').trim().toUpperCase();
          const isKnownCat = allowedPricingCategories.includes(rawCat as PricingLineCategory);
          if (!isKnownCat) {
            warnings.push(`Row ${idx + 1}: custom category '${rawCat}' mapped to FREIGHT custom description (non-blocking).`);
          }
          const qty = Math.max(1, Number(r.Qty || r.quantity || 1) || 1);
          const rateCents = Math.round((Number(r.UnitRateUsd || r.RateUsd || r.rate_usd || 0) || 0) * 100);
          return {
            line_no: idx + 1,
            category: (isKnownCat ? rawCat : 'FREIGHT') as PricingLineCategory,
            description: String(r.Description || r.description || rawCat || `Line ${idx + 1}`).trim(),
            equipment_type: String(r.EquipmentType || r.UnitBasis || 'PER_LOT').trim().toUpperCase(),
            quantity: qty,
            rate_usd_cents: rateCents,
            total_usd_cents: Math.round(rateCents * qty),
          };
        });
        setImportWarnings(warnings);
        onPricingLinesChange(nextRates);
        setImportFeedback({
          kind: 'ok',
          text: t(
            `Imported ${nextRates.length} Rate Card line(s) from ${file.name}${warnings.length ? ` (${warnings.length} non-blocking warning(s))` : ''}.`,
            `تم استيراد ${nextRates.length} بند تسعير من ${file.name}${warnings.length ? ` (${warnings.length} تنبيهات غير معطّلة)` : ''}.`
          ),
        });
        return;
      }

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
    if (isReadOnly) return;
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

  const applyReadyTemplate = (templateId: string) => {
    if (isReadOnly) return;
    if (templateId === 'OTHER') {
      setSelectedTemplateId('OTHER');
      if (pricingLines.length === 0) {
        addPricingLine({
          description: t('Custom Rate Line', 'بند تسعير مخصص'),
          category: 'FREIGHT',
          location: '',
        });
      }
      return;
    }
    const tpl = availableTemplates.find((item) => item.id === templateId);
    if (!tpl) return;
    setSelectedTemplateId(tpl.id);
    onPricingLinesChange(tpl.pricingLines.map((l) => ({ ...l })));
    if (tpl.recommendedPricingBasis || tpl.recommendedHandoverPoint) {
      updateCharterTerms({
        ...(tpl.recommendedPricingBasis &&
          (showsCharterSeaControls || tpl.recommendedPricingBasis !== 'PER_FEU_INDICATIVE')
          ? { pricing_basis: tpl.recommendedPricingBasis }
          : {}),
        ...(tpl.recommendedHandoverPoint &&
          (showsCharterSeaControls || tpl.recommendedHandoverPoint !== 'QUAYSIDE_TALLY_SIGNED')
          ? { handover_point: tpl.recommendedHandoverPoint }
          : {}),
        conversion_ratio_locked: charterTerms.conversion_ratio_locked || true,
      });
    }
    setImportFeedback({
      kind: 'ok',
      text: t(
        `Loaded ready template: ${tpl.labelEn} (${tpl.pricingLines.length} lines · 1010 Escrow segregated).`,
        `تم تحميل النموذج الجاهز: ${tpl.labelAr} (${tpl.pricingLines.length} بنود · عزل الضمان 1010).`
      ),
    });
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-4">
      {importFeedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 ${importFeedback.kind === 'ok'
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
                  <div className="sm:col-span-6">
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      value={unit.equipment_code}
                      disabled={isReadOnly}
                      allowOther
                      customValue={unit.equipment_code === 'OTHER' ? unit.notes || '' : ''}
                      onCustomValueChange={(customLbl) =>
                        onEquipmentUnitsChange(
                          equipmentUnits.map((u, i) => (i === idx ? { ...u, notes: customLbl } : u))
                        )
                      }
                      customPlaceholder={t('Specify custom unit / container / trailer...', 'أدخل نوع وحدة أو حاوية مخصصة...')}
                      onChange={(nextCode) => {
                        const spec = PHASE12_EQUIPMENT_MATRIX.find((o) => o.code === nextCode);
                        onEquipmentUnitsChange(
                          equipmentUnits.map((u, i) =>
                            i === idx
                              ? {
                                ...u,
                                equipment_code: nextCode,
                                group: spec?.group ?? (allowedEquipmentGroups[0] || 'TRUCK'),
                              }
                              : u
                          )
                        );
                      }}
                      compact
                      options={allowedEquipmentGroups.flatMap((grp) => {
                        const groupLabel =
                          grp === 'TRUCK'
                            ? t('Trucks', 'الشاحنات البرية')
                            : grp === 'SEA_CONTAINER'
                              ? t('Sea Containers', 'الحاويات البحرية')
                              : t('Air Cargo / ULDs', 'الشحن الجوي / ULD');
                        return PHASE12_EQUIPMENT_MATRIX.filter((o) => o.group === grp).map((opt) => ({
                          value: opt.code,
                          label: isAr ? opt.labelAr : opt.labelEn,
                          group: groupLabel,
                        }));
                      })}
                    />
                  </div>
                  <input
                    type="number"
                    min={1}
                    disabled={isReadOnly}
                    value={unit.quantity}
                    onChange={(e) =>
                      onEquipmentUnitsChange(
                        equipmentUnits.map((u, i) =>
                          i === idx ? { ...u, quantity: Math.max(1, Number(e.target.value) || 1) } : u
                        )
                      )
                    }
                    className="sm:col-span-2 rounded-lg border border-amber-500/30 bg-slate-950 px-2.5 py-2 font-mono text-xs text-slate-100"
                    dir="ltr"
                  />
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={unit.notes || ''}
                    onChange={(e) =>
                      onEquipmentUnitsChange(
                        equipmentUnits.map((u, i) => (i === idx ? { ...u, notes: e.target.value } : u))
                      )
                    }
                    placeholder={t('Temp / Seal / Notes...', 'درجة التبريد / ملاحظات...')}
                    className="sm:col-span-3 rounded-lg border border-amber-500/30 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => onEquipmentUnitsChange(equipmentUnits.filter((_, i) => i !== idx))}
                        className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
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
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => void handleImportXlsx('FM', e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={importingKind === 'FM' || isReadOnly}
                  onClick={() => fmInputRef.current?.click()}
                  className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {importingKind === 'FM'
                      ? t('Importing FM-Sheet...', 'جاري الاستيراد...')
                      : t('Import FM-Sheet (.xlsx/.csv)', 'استيراد منافيست (.xlsx/.csv)')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleExportManifestWorkbook}
                  className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t('Export .xlsx', 'تصدير Excel')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportManifestPdf}
                  className="rounded-xl border border-amber-500/35 bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{t('Export PDF', 'طباعة PDF')}</span>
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
                            title={line.material_description || t('Material description', 'وصف المادة')}
                            onChange={(e) =>
                              onCargoLinesChange(
                                cargoLines.map((c, i) =>
                                  i === idx ? { ...c, material_description: e.target.value } : c
                                )
                              )
                            }
                            placeholder={fieldPlaceholders.cargoDescription}
                            className="w-40 truncate rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100"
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
                              className={`rounded-md px-2 py-1 text-[10px] font-bold cursor-pointer border ${line.quarantine_flag || line.temp_excursion_flag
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

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Pricing Basis', 'أساس التسعير')}
                    value={charterTerms.pricing_basis}
                    onChange={(val) =>
                      updateCharterTerms({ pricing_basis: val as PricingBasisMode })
                    }
                    allowOther
                    customPlaceholder={t('Specify custom pricing basis...', 'أدخل أساس تسعير مخصص...')}
                    options={PRICING_BASIS_MODES.filter((pb) =>
                      showsCharterSeaControls ? true : pb !== 'PER_FEU_INDICATIVE'
                    ).map((pb) => ({
                      value: pb,
                      label: isAr ? PRICING_BASIS_LABELS[pb].ar : PRICING_BASIS_LABELS[pb].en,
                    }))}
                  />
                </div>

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Incoterms 2020', 'شروط التجارة (Incoterms 2020)')}
                    value={incoterm2020}
                    onChange={(val) => setIncoterm2020(val as 'DPU' | 'CIF' | 'FOB' | 'DAP' | 'DDP')}
                    allowOther
                    customPlaceholder={t('Specify custom Incoterm...', 'أدخل شرط Incoterm مخصص...')}
                    options={[
                      { value: 'DPU', label: 'DPU' },
                      { value: 'CIF', label: 'CIF' },
                      { value: 'FOB', label: 'FOB' },
                      { value: 'DAP', label: 'DAP' },
                      { value: 'DDP', label: 'DDP' },
                    ]}
                  />
                </div>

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
                      className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 disabled:opacity-60"
                      dir="ltr"
                    />
                  </label>
                )}

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Incoterms 2020 Handover Point', 'نقطة انتقال المسؤولية (Incoterms 2020)')}
                    value={charterTerms.handover_point}
                    onChange={(val) =>
                      updateCharterTerms({ handover_point: val as HandoverPointType })
                    }
                    allowOther
                    customPlaceholder={t('Specify custom handover point...', 'أدخل نقطة تسليم مخصصة...')}
                    options={HANDOVER_POINTS.filter((hp) =>
                      showsCharterSeaControls ? true : hp !== 'QUAYSIDE_TALLY_SIGNED'
                    ).map((hp) => ({
                      value: hp,
                      label: isAr ? HANDOVER_POINT_LABELS[hp].ar : HANDOVER_POINT_LABELS[hp].en,
                    }))}
                  />
                </div>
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
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => void handleImportXlsx('RC', e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={importingKind === 'RC' || isReadOnly}
                  onClick={() => rcInputRef.current?.click()}
                  className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {importingKind === 'RC'
                      ? t('Importing Rate Card...', 'جاري الاستيراد...')
                      : t('Import Rate Card (.xlsx/.csv)', 'استيراد قائمة أسعار (.xlsx/.csv)')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleExportManifestWorkbook}
                  className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t('Export .xlsx', 'تصدير Excel')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportManifestPdf}
                  className="rounded-xl border border-amber-500/35 bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/15 inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{t('Export PDF', 'طباعة PDF')}</span>
                </button>
                <div className="min-w-[205px]">
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    compact
                    value={selectedTemplateId}
                    onChange={(val) => applyReadyTemplate(val)}
                    placeholder={t('Ready Template', 'نموذج جاهز')}
                    ariaLabel={t('Ready Template', 'نموذج جاهز')}
                    allowOther
                    otherLabelEn="Other (Custom Template)"
                    otherLabelAr="أخرى (نموذج مخصص)"
                    customPlaceholder={t('Name your custom rate card template...', 'اكتب اسم النموذج المخصص...')}
                    options={availableTemplates.map((tpl) => ({
                      value: tpl.id,
                      label: isAr ? tpl.labelAr : tpl.labelEn,
                      hint: isAr ? tpl.hintAr : tpl.hintEn,
                      group: isAr
                        ? RATE_CARD_TEMPLATE_GROUP_LABELS[tpl.group].ar
                        : RATE_CARD_TEMPLATE_GROUP_LABELS[tpl.group].en,
                    }))}
                  />
                </div>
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
                  'Upload an Excel Price List (.xlsx), choose a "Ready Template" for your modality, or add itemized Freight, Clearance & Authority lines.',
                  'ارفع ملف قائمة الأسعار (.xlsx) أو اختر "نموذج جاهز" حسب وسيلة النقل أو أضف بنود الشحن والتخليص يدوياً.'
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {pricingLines.map((pl, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-xs"
                  >
                    <div className="md:col-span-3">
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        compact
                        value={pl.category}
                        allowOther
                        customPlaceholder={t('Specify custom fee category...', 'أدخل فئة رسوم مخصصة...')}
                        onChange={(val) => {
                          const nextCat = val as PricingLineCategory;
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
                        options={allowedPricingCategories.map((cat) => ({
                          value: cat,
                          label: isAr ? PRICING_LINE_CATEGORY_LABELS[cat].ar : PRICING_LINE_CATEGORY_LABELS[cat].en,
                        }))}
                      />
                    </div>
                    <input
                      value={pl.description}
                      title={pl.description}
                      onChange={(e) =>
                        onPricingLinesChange(
                          pricingLines.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                        )
                      }
                      className="md:col-span-3 truncate rounded-lg border border-amber-500/25 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                    />
                    <input
                      value={pl.location || ''}
                      title={pl.location || ''}
                      onChange={(e) =>
                        onPricingLinesChange(
                          pricingLines.map((item, i) => (i === idx ? { ...item, location: e.target.value } : item))
                        )
                      }
                      placeholder={fieldPlaceholders.rateCardLocation}
                      className="md:col-span-2 truncate rounded-lg border border-amber-500/25 bg-slate-950 px-2 py-1.5 text-xs text-slate-300"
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
                      className={`md:col-span-1 font-mono font-extrabold text-end ${pl.category === 'DISCOUNT' || pl.total_usd_cents < 0 ? 'text-rose-400' : 'text-emerald-400'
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
                  ? t(
                    `FM-Sheet (${cargoLines.length}) · Weight, Units & SLED`,
                    `منافيست FM (${cargoLines.length}) · الوزن والطبالي وSLED`
                  )
                  : t(
                    `Manifest (${cargoLines.length}) · Weight & Units`,
                    `المنافيست (${cargoLines.length}) · الوزن والطبالي`
                  )}
              </div>
              <div
                className="font-mono font-extrabold text-sky-300 mt-0.5 truncate"
                title={`${summary.total_weight_kg.toLocaleString()} kg · ${summary.total_pallets} Plt · ${summary.total_cartons} CTN · ${summary.total_cbm} m³`}
                dir="ltr"
              >
                {summary.total_weight_kg.toLocaleString()} kg · {summary.total_pallets} Plt
                {summary.total_cartons > 0 ? ` · ${summary.total_cartons} CTN` : ''}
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
