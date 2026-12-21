/**
 * Trucker OS Phase 12 — Multi-Unit Equipment Matrix, Freight Manifest (`FM-Sheet`),
 * Multi-Line Rate Card (`Price List`), and Tender Document Pack Contracts.
 *
 * All monetary figures are strictly integer USD cents (BIGINT parity with backend).
 */

import {
  TENANT_CAPABILITY_MATRIX,
  getTenantCapabilityProfile,
  normalizeCanonicalTenantType,
  resolveViewerPersona,
  type TransportModalityCode,
} from './tenantTaxonomy';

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

// ============================================================================
// Phase 12 Grouped Ready Rate-Card Templates (`نموذج جاهز`)
// ============================================================================

export type RateCardTemplateGroup =
  | 'SEA'
  | 'AIR'
  | 'LAND'
  | 'MULTIMODAL'
  | 'COLD_CHAIN'
  | 'CUSTOMS_WAREHOUSE';

export const RATE_CARD_TEMPLATE_GROUP_LABELS: Record<
  RateCardTemplateGroup,
  { en: string; ar: string }
> = {
  SEA: { en: 'Sea Freight & Vessel Charter', ar: 'الشحن البحري واستئجار السفن (SEA)' },
  AIR: { en: 'Air Cargo & e-AWB Charter', ar: 'الشحن الجوي وبوالص e-AWB (AIR)' },
  LAND: { en: 'Land Border Convoy & Domestic FTL', ar: 'النقل البري والمنافذ الحدودية (LAND)' },
  MULTIMODAL: { en: 'Multimodal Relief & Door-to-Door', ar: 'الشحن متعدد الوسائط والإغاثي (MULTIMODAL)' },
  COLD_CHAIN: { en: 'Cold-Chain & Pharma (+2°C/+8°C)', ar: 'سلسلة التبريد والأدوية (COLD_CHAIN)' },
  CUSTOMS_WAREHOUSE: { en: 'Customs Clearance & Bonded WH', ar: 'التخليص الجمركي والمستودعات (CUSTOMS/WH)' },
};

export interface ReadyRateCardTemplate {
  id: string;
  group: RateCardTemplateGroup;
  modes: readonly TransportModalityCode[];
  labelEn: string;
  labelAr: string;
  hintEn: string;
  hintAr: string;
  requiresExemptionCapability?: boolean;
  recommendedPricingBasis?: PricingBasisMode;
  recommendedHandoverPoint?: HandoverPointType;
  pricingLines: readonly PricingRateLine[];
}

export const PHASE12_RATE_CARD_TEMPLATES: readonly ReadyRateCardTemplate[] = [
  {
    id: 'SEA_REEFER_FCL_CHARTER',
    group: 'SEA',
    modes: ['SEA'],
    labelEn: 'Sea Reefer / FCL Vessel Charter (49.2 CBM/FEU)',
    labelAr: 'استئجار بحري مبرد وحاويات FCL (49.2 م³/FEU)',
    hintEn: '40ft Reefer FCL · Stevedoring · War-Risk · Quayside Tally',
    hintAr: 'حاوية مبردة 40 قدم · تفريغ ومناولة · تأمين حرب · محضر فرز الرصيف',
    recommendedPricingBasis: 'PER_FEU_INDICATIVE',
    recommendedHandoverPoint: 'QUAYSIDE_TALLY_SIGNED',
    pricingLines: [
      {
        line_no: 1,
        description: "Ocean Freight 40'RF Reefer Charter (Locked 49.2 CBM/FEU)",
        category: 'FREIGHT',
        location: 'Salalah → Aden / Hodeidah',
        equipment_type: '40RF',
        rate_usd_cents: 620000,
        quantity: 2,
        total_usd_cents: 1240000,
      },
      {
        line_no: 2,
        description: 'Port Stevedoring, Shunting & Quayside Outturn Tally',
        category: 'RELEASE_ORDER',
        location: 'Aden / Hodeidah Port',
        rate_usd_cents: 68000,
        quantity: 2,
        total_usd_cents: 136000,
      },
      {
        line_no: 3,
        description: 'Origin Export Customs & Master B/L Issuance',
        category: 'ORIGIN_CLEARANCE',
        location: 'Port of Salalah',
        rate_usd_cents: 45000,
        quantity: 1,
        total_usd_cents: 45000,
      },
    ],
  },
  {
    id: 'SEA_DRY_FCL_COMMERCIAL',
    group: 'SEA',
    modes: ['SEA'],
    labelEn: 'Sea Dry FCL Container Corridor (20DC / 40HC)',
    labelAr: 'شحن بحري حاويات جافة FCL (20DC / 40HC)',
    hintEn: 'Dry container ocean linehaul + port release order',
    hintAr: 'شحن حاويات جافة بحري + أمر إفراج مينائي',
    recommendedPricingBasis: 'PER_FEU_INDICATIVE',
    recommendedHandoverPoint: 'QUAYSIDE_TALLY_SIGNED',
    pricingLines: [
      {
        line_no: 1,
        description: "Ocean Linehaul 40'HC Dry Container",
        category: 'FREIGHT',
        location: 'Jebel Ali → Aden',
        equipment_type: '40HC',
        rate_usd_cents: 380000,
        quantity: 2,
        total_usd_cents: 760000,
      },
      {
        line_no: 2,
        description: 'Direct Release Order & Port Terminal Handling',
        category: 'RELEASE_ORDER',
        location: 'Aden Container Terminal',
        rate_usd_cents: 42000,
        quantity: 2,
        total_usd_cents: 84000,
      },
      {
        line_no: 3,
        description: 'Commercial Volume Discount',
        category: 'DISCOUNT',
        location: 'Corridor-Wide',
        rate_usd_cents: -24000,
        quantity: 1,
        total_usd_cents: -24000,
      },
    ],
  },
  {
    id: 'AIR_ULD_COLD_CHAIN_EAWB',
    group: 'AIR',
    modes: ['AIR'],
    labelEn: 'Air ULD / e-AWB Cold-Chain Pharma Charter',
    labelAr: 'شحن جوي مبرد للأدوية ULD / e-AWB',
    hintEn: 'IATA e-AWB · +2°C/+8°C ULD · Airport Cold-Room Release',
    hintAr: 'بوليصة e-AWB · وحدات ULD مبردة +2°/+8° · تخليص المطار',
    recommendedPricingBasis: 'LUMP_SUM_CHARTER',
    recommendedHandoverPoint: 'POST_CUSTOMS_ORIGIN',
    pricingLines: [
      {
        line_no: 1,
        description: 'Air Cargo Charter / Pharma Cold-Chain ULD (+2°C to +8°C)',
        category: 'FREIGHT',
        location: 'DXB / AMM → ADE / SAH',
        equipment_type: 'AIR_PHARMA_COLD',
        rate_usd_cents: 940000,
        quantity: 1,
        total_usd_cents: 940000,
      },
      {
        line_no: 2,
        description: 'IATA e-AWB, Origin Export Screening & Security',
        category: 'ORIGIN_CLEARANCE',
        location: 'Origin Cargo Terminal',
        rate_usd_cents: 55000,
        quantity: 1,
        total_usd_cents: 55000,
      },
      {
        line_no: 3,
        description: 'Priority Airport Cold-Room Release Order',
        category: 'RELEASE_ORDER',
        location: 'Destination Airport',
        rate_usd_cents: 48000,
        quantity: 1,
        total_usd_cents: 48000,
      },
    ],
  },
  {
    id: 'LAND_BORDER_CONVOY',
    group: 'LAND',
    modes: ['ROAD'],
    labelEn: 'Land Border Convoy (Shahen / Al Wadeeah + Inland)',
    labelAr: 'قافلة برية عابرة للحدود (شحن / الوديعة + داخلي)',
    hintEn: 'Cross-border trucks + Border & Afar/Dhamar checkpoint clearance',
    hintAr: 'شاحنات عابرة للحدود + تخليص منفذ شحن ونقطة عفار/ذمار',
    recommendedPricingBasis: 'PER_CBM',
    recommendedHandoverPoint: 'DOOR_DELIVERED',
    pricingLines: [
      {
        line_no: 1,
        description: 'Cross-Border Overland Linehaul (40ft Reefer / Flatbed)',
        category: 'FREIGHT',
        location: "Salalah → Sana'a",
        equipment_type: 'REEFER_40FT',
        rate_usd_cents: 485000,
        quantity: 2,
        total_usd_cents: 970000,
      },
      {
        line_no: 2,
        description: 'Border Checkpoint Clearance (Shahen / Al Wadeeah)',
        category: 'BORDER_CLEARANCE',
        location: 'Shahen',
        rate_usd_cents: 28000,
        quantity: 2,
        total_usd_cents: 56000,
      },
      {
        line_no: 3,
        description: 'Inland Checkpoint Clearance (Afar/Dhamar)',
        category: 'INLAND_CLEARANCE',
        location: 'Afar/Dhamar',
        rate_usd_cents: 19500,
        quantity: 2,
        total_usd_cents: 39000,
      },
    ],
  },
  {
    id: 'LAND_DOMESTIC_FTL',
    group: 'LAND',
    modes: ['ROAD'],
    labelEn: 'Domestic FTL Commercial Corridor (Flatbed / Box)',
    labelAr: 'نقل بري داخلي حمولة كاملة FTL (سطحة / مغلقة)',
    hintEn: 'Port-to-city FTL trucks + inland checkpoint + volume discount',
    hintAr: 'شاحنات حمولة كاملة من الميناء للمدينة + نقطة داخلية + خصم حجم',
    recommendedPricingBasis: 'PER_CBM',
    recommendedHandoverPoint: 'DOOR_DELIVERED',
    pricingLines: [
      {
        line_no: 1,
        description: 'Domestic FTL Linehaul (12m Flatbed)',
        category: 'FREIGHT',
        location: 'Aden → Taiz / Ibb',
        equipment_type: 'FLATBED_12M',
        rate_usd_cents: 165000,
        quantity: 2,
        total_usd_cents: 330000,
      },
      {
        line_no: 2,
        description: 'Inland Corridor Transit Clearance',
        category: 'INLAND_CLEARANCE',
        location: 'Domestic Checkpoints',
        rate_usd_cents: 12000,
        quantity: 2,
        total_usd_cents: 24000,
      },
      {
        line_no: 3,
        description: 'Commercial Volume Discount',
        category: 'DISCOUNT',
        location: 'Corridor-Wide',
        rate_usd_cents: -14000,
        quantity: 1,
        total_usd_cents: -14000,
      },
    ],
  },
  {
    id: 'MULTIMODAL_HUMANITARIAN_RELIEF',
    group: 'MULTIMODAL',
    modes: ['ROAD', 'SEA', 'AIR'],
    labelEn: 'Multimodal Humanitarian Relief Pack (0% Fee · Exemption + SCAMCHA)',
    labelAr: 'حزمة الإغاثة متعددة الوسائط (عمولة 0% · إعفاء + SCAMCHA)',
    hintEn: 'Freight + Aden/Sanaa Exemption + Release Order + Shahen + Afar/Dhamar + SCAMCHA',
    hintAr: 'الشحن + إعفاء عدن/صنعاء + أمر الإفراج + شحن + عفار/ذمار + رسوم SCAMCHA',
    requiresExemptionCapability: true,
    recommendedPricingBasis: 'PER_FEU_INDICATIVE',
    recommendedHandoverPoint: 'QUAYSIDE_TALLY_SIGNED',
    pricingLines: [
      {
        line_no: 1,
        description: "Multimodal Freight Corridor (40ft Reefer · Locked 49.2 CBM/FEU)",
        category: 'FREIGHT',
        location: "Salalah → Sana'a",
        equipment_type: 'REEFER_40FT',
        rate_usd_cents: 485000,
        quantity: 2,
        total_usd_cents: 970000,
      },
      {
        line_no: 2,
        description: "Customs Exemption Filing (Aden / Sana'a)",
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
        description: 'Humanitarian Volume Discount',
        category: 'DISCOUNT',
        location: 'Corridor-Wide',
        rate_usd_cents: -17000,
        quantity: 1,
        total_usd_cents: -17000,
      },
    ],
  },
  {
    id: 'COLD_CHAIN_PHARMA_PACK',
    group: 'COLD_CHAIN',
    modes: ['ROAD', 'SEA', 'AIR'],
    labelEn: 'Cold-Chain Pharma & Vaccine Corridor (+2°C/+8°C · SLED)',
    labelAr: 'ممر الأدوية واللقاحات المبرد (+2°/+8° · فحص SLED)',
    hintEn: 'Active reefer + priority release + SLED quarantine & logger validation',
    hintAr: 'براد فعال + إفراج أولوي + التحقق من المسجل الحراري وحجر SLED',
    recommendedPricingBasis: 'PER_CBM',
    recommendedHandoverPoint: 'DOOR_DELIVERED',
    pricingLines: [
      {
        line_no: 1,
        description: 'Active Cold-Chain Reefer Linehaul (+2°C to +8°C / Dual Logger)',
        category: 'FREIGHT',
        location: "Aden / Salalah → Sana'a",
        equipment_type: 'REEFER_40FT',
        rate_usd_cents: 540000,
        quantity: 1,
        total_usd_cents: 540000,
      },
      {
        line_no: 2,
        description: 'Priority Pharma Release Order & Cold-Room Transfer',
        category: 'RELEASE_ORDER',
        location: 'Port / Airport Cold-Room',
        rate_usd_cents: 46000,
        quantity: 1,
        total_usd_cents: 46000,
      },
      {
        line_no: 3,
        description: 'Expedited Border & Checkpoint Cold-Chain Escort Clearance',
        category: 'BORDER_CLEARANCE',
        location: 'Shahen / Afar',
        rate_usd_cents: 32000,
        quantity: 1,
        total_usd_cents: 32000,
      },
    ],
  },
  {
    id: 'CUSTOMS_WAREHOUSE_PACK',
    group: 'CUSTOMS_WAREHOUSE',
    modes: ['ROAD', 'SEA', 'AIR'],
    labelEn: 'Customs Clearance, Release Order & Bonded WH Pack',
    labelAr: 'باقة التخليص الجمركي وأمر الإفراج والمستودع الجمركي',
    hintEn: 'HS/ACD declaration, Direct Release Order, checkpoint & WH GRN handling',
    hintAr: 'بيان HS/ACD، أمر إفراج مباشر، تخليص منافذ ومناولة GRN بالمستودع',
    recommendedPricingBasis: 'PER_CBM',
    recommendedHandoverPoint: 'POST_CUSTOMS_ORIGIN',
    pricingLines: [
      {
        line_no: 1,
        description: 'Origin HS / ACD Customs Declaration & Inspection',
        category: 'ORIGIN_CLEARANCE',
        location: 'Port / Free-Zone Customs',
        rate_usd_cents: 38000,
        quantity: 1,
        total_usd_cents: 38000,
      },
      {
        line_no: 2,
        description: 'Direct Release Order & Bonded Warehouse GRN Deconsolidation',
        category: 'RELEASE_ORDER',
        location: 'Aden / Salalah Bonded WH',
        rate_usd_cents: 42000,
        quantity: 1,
        total_usd_cents: 42000,
      },
      {
        line_no: 3,
        description: 'Border & Inland Checkpoint Clearance Package',
        category: 'BORDER_CLEARANCE',
        location: 'Shahen / Afar',
        rate_usd_cents: 31000,
        quantity: 1,
        total_usd_cents: 31000,
      },
    ],
  },
];

export function getRateCardTemplatesForTenant(params: {
  tenantType?: string | null;
  roleHint?: string | null;
  activeMode?: TransportModalityCode | null;
  isUnNgoZeroFee?: boolean;
}): ReadyRateCardTemplate[] {
  const profile = getTenantCapabilityProfile(params.tenantType, params.roleHint);
  const persona = resolveViewerPersona(profile.canonicalType, params.roleHint);
  const isUnrestricted =
    profile.canonicalType === 'FREIGHT_FORWARDER_3PL' ||
    profile.canonicalType === 'PLATFORM_SUPER_ADMIN';

  return PHASE12_RATE_CARD_TEMPLATES.filter((tpl) => {
    if (params.activeMode && !tpl.modes.includes(params.activeMode)) {
      return false;
    }
    if (isUnrestricted) return true;
    if (!tpl.modes.some((m) => profile.allowedModes.includes(m))) {
      return false;
    }
    if (tpl.requiresExemptionCapability && !profile.showsExemptionControls) {
      return false;
    }
    if (tpl.group === 'SEA' && !profile.showsSeaVesselBlControls) {
      return false;
    }
    if (tpl.group === 'AIR' && !profile.showsAirUldAwbControls) {
      return false;
    }
    if (
      tpl.group === 'CUSTOMS_WAREHOUSE' &&
      !profile.showsCustomsHsAcdControls &&
      !profile.showsWarehouseBinSledControls
    ) {
      return false;
    }
    if (
      persona === 'WAREHOUSE_WH' &&
      tpl.group !== 'CUSTOMS_WAREHOUSE' &&
      tpl.group !== 'COLD_CHAIN' &&
      tpl.group !== 'LAND'
    ) {
      return false;
    }
    return true;
  }).map((tpl) => {
    const useNgoLabel = Boolean(params.isUnNgoZeroFee || persona === 'ISSUER_NGO');
    const filteredLines = tpl.pricingLines
      .filter((line) => {
        if (
          (line.category === 'EXEMPTION_FEE' || line.category === 'AUTHORITY_FEE') &&
          !profile.showsExemptionControls
        ) {
          return false;
        }
        return true;
      })
      .map((line, i) => ({
        ...line,
        line_no: i + 1,
        description:
          line.category === 'DISCOUNT'
            ? useNgoLabel
              ? 'Humanitarian Volume Discount'
              : 'Commercial Volume Discount'
            : line.description,
      }));
    return {
      ...tpl,
      pricingLines: filteredLines,
    };
  });
}

// ============================================================================
// Dynamic Quantity Slots & Extensible Unit Catalog (+ OTHER / أخرى Custom Entry)
// ============================================================================

export type QuantitySlotUnitCode =
  // Sea Containers
  | '20FT_GP'
  | '40FT_HC'
  | '40FT_REEFER'
  | 'FEU'
  | 'TEU'
  | 'ISO_TANK'
  // Road Trucks & Trailers
  | 'FLATBED'
  | 'REEFER_TRUCK'
  | 'CURTAINSIDER'
  | 'LOWBED'
  | 'BOX_TRUCK'
  | 'TANKER'
  // Air Cargo Units
  | 'ULD'
  | 'AWB_KG'
  // Mass, Volume & Packaging Units
  | 'CBM'
  | 'MT'
  | 'KG'
  | 'PALLETS'
  | 'CARTONS'
  | 'CHARTER_LOT'
  // Universal Custom Escape Hatch
  | 'OTHER';

export type QuantityUnitGroupCode =
  | 'SEA_CONTAINER'
  | 'TRUCK'
  | 'AIR_CARGO'
  | 'MASS_VOLUME'
  | 'CUSTOM';

export interface QuantityUnitCatalogSpec {
  code: QuantitySlotUnitCode;
  group: QuantityUnitGroupCode;
  labelEn: string;
  labelAr: string;
  shortEn: string;
  shortAr: string;
  modes: readonly TransportModalityCode[];
  step: number;
  cbmPerUnit?: number;
  mtPerUnit?: number;
  feuPerUnit?: number;
}

export interface QuantitySlotEntry {
  unit_code: QuantitySlotUnitCode | string;
  custom_unit_label?: string;
  quantity: number;
}

export const QUANTITY_UNIT_GROUP_LABELS: Record<QuantityUnitGroupCode, { en: string; ar: string }> = {
  SEA_CONTAINER: { en: 'Containers & Ocean Units', ar: 'الحاويات ووحدات الشحن البحري' },
  TRUCK: { en: 'Trucks & Road Equipment', ar: 'الشاحنات والمعدات البرية' },
  AIR_CARGO: { en: 'Air Cargo & ULD Units', ar: 'وحدات الشحن الجوي (ULD / AWB)' },
  MASS_VOLUME: { en: 'Weight, Volume & Packages', ar: 'الوزن والحجم والطرود' },
  CUSTOM: { en: 'Custom Unit (Other)', ar: 'وحدة مخصصة (أخرى)' },
};

export const PHASE12_QUANTITY_UNIT_CATALOG: readonly QuantityUnitCatalogSpec[] = [
  // Sea Containers
  {
    code: 'FEU',
    group: 'SEA_CONTAINER',
    labelEn: 'FEU (40ft Equivalent · 49.2 CBM)',
    labelAr: 'حاوية قياسية 40 قدم FEU (49.2 م³)',
    shortEn: 'FEU',
    shortAr: 'FEU',
    modes: ['SEA', 'ROAD'],
    step: 0.5,
    cbmPerUnit: DEFAULT_CBM_PER_FEU_RATIO,
    feuPerUnit: 1,
  },
  {
    code: 'TEU',
    group: 'SEA_CONTAINER',
    labelEn: 'TEU (20ft Equivalent · 24.6 CBM)',
    labelAr: 'حاوية قياسية 20 قدم TEU (24.6 م³)',
    shortEn: 'TEU',
    shortAr: 'TEU',
    modes: ['SEA', 'ROAD'],
    step: 0.5,
    cbmPerUnit: DEFAULT_CBM_PER_FEU_RATIO / 2,
    feuPerUnit: 0.5,
  },
  {
    code: '20FT_GP',
    group: 'SEA_CONTAINER',
    labelEn: "20' Dry GP Container (20FT_GP)",
    labelAr: 'حاوية جافة 20 قدم (20FT_GP)',
    shortEn: "20' GP",
    shortAr: 'حاوية 20 قدم',
    modes: ['SEA', 'ROAD'],
    step: 1,
    cbmPerUnit: 24.6,
    feuPerUnit: 0.5,
  },
  {
    code: '40FT_HC',
    group: 'SEA_CONTAINER',
    labelEn: "40' High-Cube Container (40FT_HC)",
    labelAr: 'حاوية عالية 40 قدم (40FT_HC)',
    shortEn: "40' HC",
    shortAr: 'حاوية 40 HC',
    modes: ['SEA', 'ROAD'],
    step: 1,
    cbmPerUnit: DEFAULT_CBM_PER_FEU_RATIO,
    feuPerUnit: 1,
  },
  {
    code: '40FT_REEFER',
    group: 'SEA_CONTAINER',
    labelEn: "40' Reefer Container Cold-Chain (40FT_REEFER)",
    labelAr: 'حاوية مبردة 40 قدم (40FT_REEFER)',
    shortEn: "40' RF",
    shortAr: 'مبردة 40 قدم',
    modes: ['SEA', 'ROAD'],
    step: 1,
    cbmPerUnit: DEFAULT_CBM_PER_FEU_RATIO,
    feuPerUnit: 1,
  },
  {
    code: 'ISO_TANK',
    group: 'SEA_CONTAINER',
    labelEn: 'ISO Liquid / Bulk Tank Container (ISO_TANK)',
    labelAr: 'صهريج حاوية ISO للسوائل (ISO_TANK)',
    shortEn: 'ISO Tank',
    shortAr: 'صهريج ISO',
    modes: ['SEA', 'ROAD'],
    step: 1,
    cbmPerUnit: 24.0,
    feuPerUnit: 0.5,
  },
  // Road Trucks & Equipment
  {
    code: 'FLATBED',
    group: 'TRUCK',
    labelEn: 'Flatbed Trailer Truck (FLATBED)',
    labelAr: 'شاحنة مسطحة 12–13.6م (FLATBED)',
    shortEn: 'Flatbed',
    shortAr: 'مسطحة',
    modes: ['ROAD'],
    step: 1,
  },
  {
    code: 'REEFER_TRUCK',
    group: 'TRUCK',
    labelEn: 'Reefer Truck Cold-Chain (REEFER_TRUCK)',
    labelAr: 'شاحنة مبردة سلسلة التبريد (REEFER_TRUCK)',
    shortEn: 'Reefer Truck',
    shortAr: 'شاحنة مبردة',
    modes: ['ROAD'],
    step: 1,
  },
  {
    code: 'CURTAINSIDER',
    group: 'TRUCK',
    labelEn: 'Curtainsider / Tautliner (CURTAINSIDER)',
    labelAr: 'شاحنة ستارة جانبية (CURTAINSIDER)',
    shortEn: 'Curtainsider',
    shortAr: 'ستارة',
    modes: ['ROAD'],
    step: 1,
  },
  {
    code: 'LOWBED',
    group: 'TRUCK',
    labelEn: 'Heavy Lowbed Trailer (LOWBED)',
    labelAr: 'لوبد / شاحنة معدات ثقيلة (LOWBED)',
    shortEn: 'Lowbed',
    shortAr: 'لوبد',
    modes: ['ROAD'],
    step: 1,
  },
  {
    code: 'BOX_TRUCK',
    group: 'TRUCK',
    labelEn: 'Closed Dry Box Truck (BOX_TRUCK)',
    labelAr: 'شاحنة صندوق مغلق (BOX_TRUCK)',
    shortEn: 'Box Truck',
    shortAr: 'صندوق مغلق',
    modes: ['ROAD'],
    step: 1,
  },
  {
    code: 'TANKER',
    group: 'TRUCK',
    labelEn: 'Fuel / Water Tanker Truck (TANKER)',
    labelAr: 'ناقلة صهريج وقود / مياه (TANKER)',
    shortEn: 'Tanker',
    shortAr: 'صهريج',
    modes: ['ROAD'],
    step: 1,
  },
  // Air Units
  {
    code: 'ULD',
    group: 'AIR_CARGO',
    labelEn: 'Air Cargo ULD Container / PMC Pallet (ULD)',
    labelAr: 'وحدة شحن جوي ULD / طبلية طائرة (ULD)',
    shortEn: 'ULD',
    shortAr: 'وحدة ULD',
    modes: ['AIR'],
    step: 1,
    cbmPerUnit: 11.5,
  },
  {
    code: 'AWB_KG',
    group: 'AIR_CARGO',
    labelEn: 'Air Chargeable Weight (AWB_KG)',
    labelAr: 'الوزن الجوي الخاضع للشحن (AWB_KG)',
    shortEn: 'AWB kg',
    shortAr: 'كجم جوي',
    modes: ['AIR'],
    step: 10,
    mtPerUnit: 0.001,
  },
  // Mass, Volume & Packaging
  {
    code: 'CBM',
    group: 'MASS_VOLUME',
    labelEn: 'Volume — Cubic Meters (CBM / m³)',
    labelAr: 'الحجم بالمتر المكعب (CBM / م³)',
    shortEn: 'CBM',
    shortAr: 'م³',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 0.1,
    cbmPerUnit: 1,
  },
  {
    code: 'MT',
    group: 'MASS_VOLUME',
    labelEn: 'Weight — Metric Tons (MT)',
    labelAr: 'الوزن بالطن المتري (MT)',
    shortEn: 'MT',
    shortAr: 'طن',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 0.1,
    mtPerUnit: 1,
  },
  {
    code: 'KG',
    group: 'MASS_VOLUME',
    labelEn: 'Weight — Kilograms (KG)',
    labelAr: 'الوزن بالكيلوجرام (KG)',
    shortEn: 'KG',
    shortAr: 'كجم',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 10,
    mtPerUnit: 0.001,
  },
  {
    code: 'PALLETS',
    group: 'MASS_VOLUME',
    labelEn: 'Euro / Standard Pallets (PALLETS)',
    labelAr: 'الطبليات (PALLETS)',
    shortEn: 'Pallets',
    shortAr: 'طبلية',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 1,
  },
  {
    code: 'CARTONS',
    group: 'MASS_VOLUME',
    labelEn: 'Master Cartons / Cases (CARTONS)',
    labelAr: 'كراتين / طرود (CARTONS)',
    shortEn: 'Cartons',
    shortAr: 'كرتون',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 1,
  },
  {
    code: 'CHARTER_LOT',
    group: 'MASS_VOLUME',
    labelEn: 'Full Charter Lot / Voyage (CHARTER_LOT)',
    labelAr: 'حزمة استئجار كاملة / رحلة (CHARTER_LOT)',
    shortEn: 'Charter Lot',
    shortAr: 'حزمة استئجار',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 1,
  },
  // Universal Custom Entry Escape Hatch
  {
    code: 'OTHER',
    group: 'CUSTOM',
    labelEn: 'Other (Specify Custom Unit)',
    labelAr: 'أخرى (تخصيص وحدة قياس)',
    shortEn: 'Other',
    shortAr: 'أخرى',
    modes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    step: 1,
  },
] as const;

export function getQuantityUnitsForTenant(params: {
  tenantType?: string | null;
  activeMode?: TransportModalityCode | null;
  roleHint?: string | null;
}): readonly QuantityUnitCatalogSpec[] {
  const canonical = normalizeCanonicalTenantType(params.tenantType, params.roleHint);
  const profile = TENANT_CAPABILITY_MATRIX[canonical];
  const isUnrestricted =
    canonical === 'FREIGHT_FORWARDER_3PL' || canonical === 'PLATFORM_SUPER_ADMIN';
  const modeFilter = params.activeMode || null;

  return PHASE12_QUANTITY_UNIT_CATALOG.filter((unit) => {
    // Always preserve OTHER / أخرى custom unit escape hatch across all tenants & modes
    if (unit.code === 'OTHER') return true;
    // Universal mass/volume/packaging units available to all tenants
    if (unit.group === 'MASS_VOLUME') return true;

    if (!isUnrestricted) {
      if (unit.group === 'SEA_CONTAINER' && !profile.showsSeaVesselBlControls) return false;
      if (unit.group === 'AIR_CARGO' && !profile.showsAirUldAwbControls) return false;
      if (unit.group === 'TRUCK' && !profile.allowedEquipmentGroups.includes('TRUCK')) {
        return false;
      }
    }

    if (modeFilter) {
      if (modeFilter === 'SEA' && unit.group === 'AIR_CARGO') return false;
      if (modeFilter === 'SEA' && unit.group === 'TRUCK' && !isUnrestricted) return false;
      if (modeFilter === 'AIR' && (unit.group === 'SEA_CONTAINER' || unit.group === 'TRUCK')) {
        return false;
      }
      if (modeFilter === 'ROAD' && unit.group === 'AIR_CARGO') return false;
    }

    return true;
  });
}

export function getDefaultQuantitySlotsForTenant(
  tenantType?: string | null,
  activeMode?: TransportModalityCode | null
): QuantitySlotEntry[] {
  const canonical = normalizeCanonicalTenantType(tenantType);
  if (activeMode === 'AIR' || canonical === 'AIR_CARRIER_CARGO') {
    return [
      { unit_code: 'ULD', quantity: 2 },
      { unit_code: 'AWB_KG', quantity: 3500 },
      { unit_code: 'CBM', quantity: 18 },
    ];
  }
  if (
    activeMode === 'SEA' ||
    canonical === 'SEA_CARRIER_LINE' ||
    canonical === 'UN_NGO_HUMANITARIAN'
  ) {
    return [
      { unit_code: 'FEU', quantity: 1 },
      { unit_code: 'CBM', quantity: DEFAULT_CBM_PER_FEU_RATIO },
      { unit_code: 'MT', quantity: 22 },
    ];
  }
  if (canonical === 'WAREHOUSE_OPERATOR') {
    return [
      { unit_code: 'PALLETS', quantity: 24 },
      { unit_code: 'CBM', quantity: 48 },
      { unit_code: 'MT', quantity: 18 },
    ];
  }
  return [
    { unit_code: 'FLATBED', quantity: 1 },
    { unit_code: 'MT', quantity: 22 },
    { unit_code: 'CBM', quantity: 48 },
  ];
}

export interface DerivedQuantitySlotMetrics {
  weight_mt: number;
  weight_kg: number;
  volume_cbm: number;
  volume_m3: number;
  pallet_count: number;
  cartons: number;
  feu_equivalent: number;
  has_feu_or_cbm: boolean;
  total_slots: number;
  summary_en: string;
  summary_ar: string;
}

export function deriveLegacyMetricsFromQuantitySlots(
  slots: readonly QuantitySlotEntry[],
  cbmPerFeuRatio: number = DEFAULT_CBM_PER_FEU_RATIO
): DerivedQuantitySlotMetrics {
  const safeRatio = cbmPerFeuRatio > 0 ? cbmPerFeuRatio : DEFAULT_CBM_PER_FEU_RATIO;
  let weightMt = 0;
  let explicitCbm = 0;
  let containerDerivedCbm = 0;
  let explicitFeus = 0;
  let pallets = 0;
  let cartons = 0;
  let hasFeuOrCbm = false;

  const partsEn: string[] = [];
  const partsAr: string[] = [];

  for (const slot of slots) {
    const qty = Math.max(0, Number(slot.quantity) || 0);
    const code = String(slot.unit_code || '').toUpperCase();
    const spec = PHASE12_QUANTITY_UNIT_CATALOG.find((u) => u.code === code);

    if (code === 'MT') {
      weightMt += qty;
    } else if (code === 'KG' || code === 'AWB_KG') {
      weightMt += qty / 1000;
    } else if (code === 'CBM') {
      explicitCbm += qty;
      hasFeuOrCbm = true;
    } else if (code === 'PALLETS') {
      pallets += Math.round(qty);
    } else if (code === 'CARTONS') {
      cartons += Math.round(qty);
    }

    if (spec?.feuPerUnit) {
      explicitFeus += qty * spec.feuPerUnit;
      containerDerivedCbm += qty * (spec.feuPerUnit * safeRatio);
      hasFeuOrCbm = true;
    } else if (spec?.cbmPerUnit && code !== 'CBM') {
      containerDerivedCbm += qty * spec.cbmPerUnit;
    }

    const customLbl = (slot.custom_unit_label || '').trim();
    const labelEn =
      code === 'OTHER' ? customLbl || 'Custom Unit' : spec?.shortEn || code;
    const labelAr =
      code === 'OTHER' ? customLbl || 'وحدة مخصصة' : spec?.shortAr || code;
    partsEn.push(`${qty} ${labelEn}`);
    partsAr.push(`${qty} ${labelAr}`);
  }

  const volumeCbm = Number((explicitCbm > 0 ? explicitCbm : containerDerivedCbm).toFixed(2));
  const feuEquivalent = Number(
    (explicitFeus > 0 ? explicitFeus : volumeCbm > 0 ? volumeCbm / safeRatio : 0).toFixed(2)
  );
  const roundedMt = Number(weightMt.toFixed(3));

  return {
    weight_mt: roundedMt,
    weight_kg: Math.round(roundedMt * 1000),
    volume_cbm: volumeCbm,
    volume_m3: volumeCbm,
    pallet_count: pallets,
    cartons,
    feu_equivalent: feuEquivalent,
    has_feu_or_cbm: hasFeuOrCbm,
    total_slots: slots.length,
    summary_en: partsEn.join(' · '),
    summary_ar: partsAr.join(' · '),
  };
}
