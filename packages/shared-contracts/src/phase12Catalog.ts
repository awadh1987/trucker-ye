/**
 * Trucker OS Phase 12 — Multi-Unit Equipment Matrix, Freight Manifest (`FM-Sheet`),
 * Multi-Line Rate Card (`Price List`), and Tender Document Pack Contracts.
 *
 * All monetary figures are strictly integer USD cents (BIGINT parity with backend).
 */

export type EquipmentCategoryGroup = 'TRUCK' | 'SEA_CONTAINER' | 'AIR_CARGO';

export interface MultiUnitEquipmentOption {
  code: string;
  group: EquipmentCategoryGroup;
  labelEn: string;
  labelAr: string;
  teuEquivalent: number;
  defaultCbm: number;
  defaultPayloadKg: number;
}

export const PHASE12_EQUIPMENT_MATRIX: readonly MultiUnitEquipmentOption[] = [
  // Trucks
  { code: 'FLATBED_12M', group: 'TRUCK', labelEn: 'Flatbed 12m', labelAr: 'سطحة 12 متر', teuEquivalent: 0, defaultCbm: 60, defaultPayloadKg: 30000 },
  { code: 'REEFER_40FT', group: 'TRUCK', labelEn: 'Reefer 40ft', labelAr: 'براد 40 قدم', teuEquivalent: 0, defaultCbm: 67, defaultPayloadKg: 26000 },
  { code: 'CURTAINSIDER', group: 'TRUCK', labelEn: 'Curtainsider', labelAr: 'ستارة جانبية', teuEquivalent: 0, defaultCbm: 78, defaultPayloadKg: 28000 },
  { code: 'LOWBED', group: 'TRUCK', labelEn: 'Lowbed Heavy', labelAr: 'لوبد ثقيل', teuEquivalent: 0, defaultCbm: 50, defaultPayloadKg: 60000 },
  { code: 'TANKER', group: 'TRUCK', labelEn: 'Tanker', labelAr: 'صهريج', teuEquivalent: 0, defaultCbm: 36, defaultPayloadKg: 32000 },
  { code: 'BOX_TRUCK', group: 'TRUCK', labelEn: 'Box Truck', labelAr: 'شاحنة مغلقة (صندوق)', teuEquivalent: 0, defaultCbm: 42, defaultPayloadKg: 14000 },
  // Sea Containers
  { code: '20DC', group: 'SEA_CONTAINER', labelEn: "20' Dry Container (20'DC)", labelAr: 'حاوية جافة 20 قدم', teuEquivalent: 1, defaultCbm: 33.2, defaultPayloadKg: 21700 },
  { code: '40DC', group: 'SEA_CONTAINER', labelEn: "40' Dry Container (40'DC)", labelAr: 'حاوية جافة 40 قدم', teuEquivalent: 2, defaultCbm: 67.7, defaultPayloadKg: 26700 },
  { code: '40HC', group: 'SEA_CONTAINER', labelEn: "40' High Cube (40'HC)", labelAr: 'حاوية مرتفعة 40 قدم (HC)', teuEquivalent: 2, defaultCbm: 76.3, defaultPayloadKg: 26500 },
  { code: '20RF', group: 'SEA_CONTAINER', labelEn: "20' Reefer Container (20'RF)", labelAr: 'حاوية مبردة 20 قدم', teuEquivalent: 1, defaultCbm: 28.3, defaultPayloadKg: 21100 },
  { code: '40RF', group: 'SEA_CONTAINER', labelEn: "40' Reefer Container (40'RF)", labelAr: 'حاوية مبردة 40 قدم', teuEquivalent: 2, defaultCbm: 59.3, defaultPayloadKg: 26000 },
  { code: 'OPEN_TOP', group: 'SEA_CONTAINER', labelEn: 'Open Top Container', labelAr: 'حاوية مفتوحة السقف', teuEquivalent: 2, defaultCbm: 65, defaultPayloadKg: 26000 },
  { code: 'FLAT_RACK', group: 'SEA_CONTAINER', labelEn: 'Flat Rack Container', labelAr: 'حاوية فلات راك', teuEquivalent: 2, defaultCbm: 55, defaultPayloadKg: 30000 },
  { code: 'ISO_TANK', group: 'SEA_CONTAINER', labelEn: 'ISO Tank Container', labelAr: 'حاوية صهريج ISO', teuEquivalent: 1, defaultCbm: 24, defaultPayloadKg: 24000 },
  { code: 'LCL', group: 'SEA_CONTAINER', labelEn: 'LCL Consolidated Sea Cargo', labelAr: 'شحن بحري مجزأ LCL', teuEquivalent: 0.5, defaultCbm: 12, defaultPayloadKg: 6000 },
  // Air Cargo
  { code: 'ULD_PMC_AKE', group: 'AIR_CARGO', labelEn: 'ULD (PMC / AKE)', labelAr: 'وحدة شحن جوي ULD (PMC/AKE)', teuEquivalent: 0, defaultCbm: 11.5, defaultPayloadKg: 4500 },
  { code: 'AIR_LOOSE_PALLET', group: 'AIR_CARGO', labelEn: 'Air Loose Pallet', labelAr: 'طبلية شحن جوي', teuEquivalent: 0, defaultCbm: 2.2, defaultPayloadKg: 900 },
  { code: 'AIR_DG_HAZMAT', group: 'AIR_CARGO', labelEn: 'Air DG / HazMat', labelAr: 'شحن جوي مواد خطرة DG', teuEquivalent: 0, defaultCbm: 3.0, defaultPayloadKg: 1200 },
  { code: 'AIR_PHARMA_COLD', group: 'AIR_CARGO', labelEn: 'Pharma Cold-Chain (+2°C to +8°C / -20°C)', labelAr: 'أدوية وسلسلة تبريد جوي (+2° إلى +8° / -20°)', teuEquivalent: 0, defaultCbm: 4.5, defaultPayloadKg: 1800 },
];

export const CARGO_UOM_OPTIONS = [
  'MT',
  'KG',
  'CBM',
  'PALLET',
  'BOX',
  'CAR-150',
  'CARTON',
  'SACHET',
  'EA',
  'TEU',
  'FEU',
  'TRUCK',
] as const;

export type CargoUomCode = (typeof CARGO_UOM_OPTIONS)[number];

export interface EquipmentUnitAllocation {
  equipment_code: string;
  group: EquipmentCategoryGroup;
  quantity: number;
  notes?: string;
}

export interface FreightManifestHeader {
  ref_no: string;
  sll_ref?: string;
  modality?: string;
  origin_warehouse?: string;
  destination_warehouse?: string;
  shipper?: string;
  consignee?: string;
  clearing_agent?: string;
  final_dest_contacts?: string;
}

export type PricingBasisMode =
  | 'PER_FEU_INDICATIVE'
  | 'PER_CBM'
  | 'LUMP_SUM_CHARTER'
  | 'SPLIT_MULTI_AWARD';

export const DEFAULT_CBM_PER_FEU_RATIO = 49.2;

export const PRICING_BASIS_LABELS: Record<PricingBasisMode, { en: string; ar: string }> = {
  PER_FEU_INDICATIVE: { en: 'Per FEU Indicative (Locked 49.2 CBM/FEU)', ar: 'لكل حاوية 40 قدم (مقفل 49.2 م³/FEU)' },
  PER_CBM: { en: 'Per Actual CBM', ar: 'لكل متر مكعب فعلي (CBM)' },
  LUMP_SUM_CHARTER: { en: 'Lump Sum Charter (Vessel / Aircraft)', ar: 'استئجار مقطوع (سفينة / طائرة)' },
  SPLIT_MULTI_AWARD: { en: 'Split Multi-Award (Multi-Lot)', ar: 'ترسية مجزأة متعددة الحزم' },
};

export type HandoverPointType =
  | 'POST_CUSTOMS_ORIGIN'
  | 'QUAYSIDE_TALLY_SIGNED'
  | 'DOOR_DELIVERED';

export const HANDOVER_POINT_LABELS: Record<HandoverPointType, { en: string; ar: string }> = {
  POST_CUSTOMS_ORIGIN: { en: 'Post-Customs Origin Handover', ar: 'تسليم بعد التخليص في المنشأ' },
  QUAYSIDE_TALLY_SIGNED: { en: 'Quayside Tally Signed (Outturn)', ar: 'تسليم الرصيف بتوقيع محضر الفرز' },
  DOOR_DELIVERED: { en: 'Door Delivered (Final Warehouse)', ar: 'تسليم نهائي لباب المستودع' },
};

export interface CharterTermsConfig {
  pricing_basis: PricingBasisMode;
  cbm_per_feu_ratio: number;
  conversion_ratio_locked: boolean;
  handover_point: HandoverPointType;
  war_risk_insurance_included: boolean;
  stevedoring_shunting_included: boolean;
  split_award_allowed: boolean;
  dual_envelope_enabled?: boolean;
  charter_mode?: 'NONE' | 'SEA_CHARTER_BREAKBULK' | 'AIR_CHARTER_MULTISTOP';
  vessel_imo_solas_isps?: boolean;
  geared_crane_available?: boolean;
  reefer_power_backup?: boolean;
  air_tail_or_aircraft?: string;
  air_multistop_routing?: string;
}

export type QuarantineReasonCode =
  | 'EXPIRED_SLED'
  | 'NEAR_EXPIRY_SLED'
  | 'TEMP_EXCURSION'
  | 'MANUAL_HOLD';

export type TenderEnvelopeType = 'PUBLIC_PACK' | 'TECHNICAL' | 'FINANCIAL';

export interface CargoManifestLine {
  line_no: number;
  bl_or_awb?: string;
  shipment_no?: string;
  batch_no?: string;
  vendor_batch?: string;
  gen_batch?: string;
  sales_doc?: string;
  po_number?: string;
  delivery_no?: string;
  material_sku: string;
  material_description: string;
  uom: CargoUomCode | string;
  qty: number;
  pallets: number;
  cartons: number;
  cbm: number;
  gross_weight_kg: number;
  value_usd_cents: number;
  value_eur_cents?: number;
  mfg_date?: string;
  sled_expiry_date?: string;
  gr_date?: string;
  warehouse?: string;
  zone?: string;
  bin?: string;
  quarantine_flag?: boolean;
  quarantine_reason?: QuarantineReasonCode | string | null;
  temp_excursion_flag?: boolean;
}

export type PricingLineCategory =
  | 'FREIGHT'
  | 'ORIGIN_CLEARANCE'
  | 'EXEMPTION_FEE'
  | 'RELEASE_ORDER'
  | 'BORDER_CLEARANCE'
  | 'INLAND_CLEARANCE'
  | 'AUTHORITY_FEE'
  | 'DISCOUNT';

export const PRICING_LINE_CATEGORY_LABELS: Record<PricingLineCategory, { en: string; ar: string }> = {
  FREIGHT: { en: 'Freight / Linehaul Charges', ar: 'أجور الشحن والنقل' },
  ORIGIN_CLEARANCE: { en: 'Origin Clearance', ar: 'تخليص ميناء المنشأ' },
  EXEMPTION_FEE: { en: "Exemption Filing (Aden / Sana'a)", ar: 'رسوم الإعفاء الجمركي (عدن / صنعاء)' },
  RELEASE_ORDER: { en: 'Direct Release Order / Provisional Clearance', ar: 'أمر الإفراج المباشر / التخليص المؤقت' },
  BORDER_CLEARANCE: { en: 'Border Checkpoint Clearance (Shahen / Al Wadeeah)', ar: 'تخليص المنفذ الحدودي (شحن / الوديعة)' },
  INLAND_CLEARANCE: { en: 'Inland Checkpoint Clearance (Afar / Dhamar)', ar: 'تخليص النقطة الداخلية (عفار / ذمار)' },
  AUTHORITY_FEE: { en: 'Authority / Regulatory Fees (SCAMCHA)', ar: 'رسوم الجهات التنظيمية (SCAMCHA)' },
  DISCOUNT: { en: 'Discount / Credit Adjustment', ar: 'خصم / تسوية دائنة' },
};

export interface PricingRateLine {
  line_no: number;
  description: string;
  category: PricingLineCategory;
  location?: string;
  equipment_type?: string;
  rate_usd_cents: number;
  quantity: number;
  total_usd_cents: number;
}

export type Phase12TenderDocCategory =
  | 'RFP_ITB_PACK'
  | 'BOQ_RATE_TEMPLATE'
  | 'FREIGHT_MANIFEST'
  | 'COO'
  | 'COA_COC_BATCH'
  | 'COPP'
  | 'PRE_ADVICE_CHARTER'
  | 'PORT_OUTTURN_TALLY'
  | 'EXEMPTION_CERT'
  | 'ADDENDUM'
  | 'TECH_SPEC'
  | 'AWARD_NOTICE';

export const PHASE12_TENDER_DOC_LABELS: Record<Phase12TenderDocCategory, { en: string; ar: string }> = {
  RFP_ITB_PACK: { en: 'RFP / ITB Solicitation Pack', ar: 'وثائق المناقصة / الدعوة لتقديم العروض' },
  BOQ_RATE_TEMPLATE: { en: 'BoQ & Rate Card Template (.xlsx)', ar: 'جدول الكميات ونموذج الأسعار' },
  FREIGHT_MANIFEST: { en: 'Freight Manifest (FM-Sheet)', ar: 'منافيست الشحن التفصيلي' },
  COO: { en: 'Certificate of Origin (COO)', ar: 'شهادة المنشأ (COO)' },
  COA_COC_BATCH: { en: 'Certificate of Analysis / Conformity (COA/COC Batch)', ar: 'شهادة التحليل والمطابقة للدفعة (COA/COC)' },
  COPP: { en: 'Certificate of Pharmaceutical Product (COPP)', ar: 'شهادة المنتج الصيدلاني (COPP)' },
  PRE_ADVICE_CHARTER: { en: 'Charter Pre-Advice / Vessel & Air Notice', ar: 'إشعار مسبق لاستئجار السفينة / الطائرة' },
  PORT_OUTTURN_TALLY: { en: 'Port Outturn Tally Sheet (Quayside)', ar: 'محضر الفرز والتفريغ على الرصيف' },
  EXEMPTION_CERT: { en: 'Customs Exemption Certificate', ar: 'شهادة الإعفاء الجمركي' },
  ADDENDUM: { en: 'Official Addendum / Clarification', ar: 'ملحق رسمي / إيضاح' },
  TECH_SPEC: { en: 'Technical Specifications', ar: 'المواصفات الفنية' },
  AWARD_NOTICE: { en: 'Award Notice', ar: 'إشعار الترسية' },
};

export interface TenderDocumentAuditItem {
  id: string;
  tender_id: string;
  doc_type: Phase12TenderDocCategory | string;
  title: string;
  file_url: string;
  file_size_bytes: number;
  sha256_digest: string;
  version_no: number;
  is_public_to_bidders: boolean;
  published_at: string;
  download_count: number;
  coto_ref?: string | null;
  po_ref?: string | null;
  so_ref?: string | null;
  bl_or_awb_ref?: string | null;
  envelope_type?: TenderEnvelopeType | string;
  recent_downloads?: Array<{
    bidder_name: string;
    bidder_tenant_slug: string;
    downloaded_at: string;
  }>;
}

export interface ManifestAndRateCardSummary {
  total_trucks: number;
  total_teus: number;
  indicative_feus_from_cbm: number;
  cbm_per_feu_ratio: number;
  total_air_units: number;
  total_cbm: number;
  total_weight_kg: number;
  total_pallets: number;
  total_cartons: number;
  quarantined_lots_count: number;
  total_cargo_value_usd_cents: number;
  gross_rate_usd_cents: number;
  discount_usd_cents: number;
  net_landed_cost_usd_cents: number;
  platform_fee_bps: number;
  platform_fee_usd_cents: number;
  escrow_deposit_usd_cents: number;
  escrow_1010_segregated: true;
}

export function calculateManifestAndRateCardSummary(params: {
  equipmentUnits: EquipmentUnitAllocation[];
  cargoLines: CargoManifestLine[];
  pricingLines: PricingRateLine[];
  isUnNgoZeroFee: boolean;
  commercialFeeBps?: number;
  cbmPerFeuRatio?: number;
}): ManifestAndRateCardSummary {
  let totalTrucks = 0;
  let totalTeus = 0;
  let totalAirUnits = 0;

  for (const unit of params.equipmentUnits) {
    const qty = Math.max(0, Number(unit.quantity) || 0);
    if (unit.group === 'TRUCK') {
      totalTrucks += qty;
    } else if (unit.group === 'SEA_CONTAINER') {
      const spec = PHASE12_EQUIPMENT_MATRIX.find((e) => e.code === unit.equipment_code);
      totalTeus += qty * (spec?.teuEquivalent ?? 1);
    } else if (unit.group === 'AIR_CARGO') {
      totalAirUnits += qty;
    }
  }

  let totalCbm = 0;
  let totalWeightKg = 0;
  let totalPallets = 0;
  let totalCartons = 0;
  let totalCargoValueCents = 0;
  let quarantinedCount = 0;

  for (const line of params.cargoLines) {
    totalCbm += Math.max(0, Number(line.cbm) || 0);
    totalWeightKg += Math.max(0, Number(line.gross_weight_kg) || 0);
    totalPallets += Math.max(0, Number(line.pallets) || 0);
    totalCartons += Math.max(0, Number(line.cartons) || 0);
    totalCargoValueCents += Math.max(0, Math.round(Number(line.value_usd_cents) || 0));
    if (line.quarantine_flag || line.temp_excursion_flag) {
      quarantinedCount += 1;
    }
  }

  let grossRateCents = 0;
  let discountCents = 0;

  for (const pl of params.pricingLines) {
    const qty = Number(pl.quantity) || 0;
    const lineTotal =
      Number.isFinite(pl.total_usd_cents) && pl.total_usd_cents !== 0
        ? Math.round(pl.total_usd_cents)
        : Math.round(pl.rate_usd_cents * qty);
    if (pl.category === 'DISCOUNT' || lineTotal < 0) {
      discountCents += Math.abs(lineTotal);
    } else {
      grossRateCents += lineTotal;
    }
  }

  const ratio =
    params.cbmPerFeuRatio && params.cbmPerFeuRatio > 0
      ? params.cbmPerFeuRatio
      : DEFAULT_CBM_PER_FEU_RATIO;
  const indicativeFeus = totalCbm > 0 ? Math.round((totalCbm / ratio) * 100) / 100 : 0;

  const netLandedCostCents = Math.max(0, grossRateCents - discountCents);
  const feeBps = params.isUnNgoZeroFee ? 0 : (params.commercialFeeBps ?? 350);
  const platformFeeCents = Math.round((netLandedCostCents * feeBps) / 10_000);
  const escrowDepositCents = netLandedCostCents + platformFeeCents;

  return {
    total_trucks: totalTrucks,
    total_teus: Math.round(totalTeus * 100) / 100,
    indicative_feus_from_cbm: indicativeFeus,
    cbm_per_feu_ratio: ratio,
    total_air_units: totalAirUnits,
    total_cbm: Math.round(totalCbm * 1000) / 1000,
    total_weight_kg: Math.round(totalWeightKg * 100) / 100,
    total_pallets: Math.round(totalPallets * 100) / 100,
    total_cartons: Math.round(totalCartons * 100) / 100,
    quarantined_lots_count: quarantinedCount,
    total_cargo_value_usd_cents: totalCargoValueCents,
    gross_rate_usd_cents: grossRateCents,
    discount_usd_cents: discountCents,
    net_landed_cost_usd_cents: netLandedCostCents,
    platform_fee_bps: feeBps,
    platform_fee_usd_cents: platformFeeCents,
    escrow_deposit_usd_cents: escrowDepositCents,
    escrow_1010_segregated: true,
  };
}
