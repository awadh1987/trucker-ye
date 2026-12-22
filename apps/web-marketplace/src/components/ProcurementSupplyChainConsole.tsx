'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Anchor,
  ArrowUpRight,
  Award,
  CheckCircle2,
  ClipboardList,
  Database,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Gavel,
  Lock,
  PackageCheck,
  Plane,
  PlusCircle,
  Receipt,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Truck,
  XCircle,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  DEFAULT_CBM_PER_FEU_RATIO,
  HANDOVER_POINT_LABELS,
  PHASE12_TENDER_DOC_LABELS,
  PRICING_BASIS_LABELS,
  PROCUREMENT_APPROVAL_LABELS,
  PROCUREMENT_CATEGORY_LABELS,
  PROCUREMENT_QUOTE_STATUS_LABELS,
  PROCUREMENT_VENDOR_ROLE_LABELS,
  SUPPLY_CHAIN_STAGE_LABELS,
  SUPPLY_CHAIN_STAGE_ORDER,
  TRUCK_PRICING_MODE_LABELS,
  VIEWER_PERSONA_PROFILES,
  calculateShipmentTotalQuote,
  deriveLegacyMetricsFromQuantitySlots,
  formatTruckPrimaryPrice,
  getDefaultQuantitySlotsForTenant,
  getTenantCapabilityProfile,
  matchTrucksToShipment,
  normalizeCanonicalTenantType,
  resolveFieldPlaceholders,
  resolveViewerPersona,
  resolveWorkspaceActionCapabilities,
  type CargoManifestLine,
  type CharterTermsConfig,
  type CurrencyCode,
  type EquipmentUnitAllocation,
  type HandoverPointType,
  type Phase12TenderDocCategory,
  type PricingBasisMode,
  type PricingRateLine,
  type ProcurementApprovalStage,
  type ProcurementCategory,
  type ProcurementOrder,
  type ProcurementQuote,
  type ProcurementRequisition,
  type ProcurementVendorRole,
  type QuantitySlotEntry,
  type ShipmentProofBundle,
  type ShipmentSummary,
  type SupplyChainStage,
  type TransportModalityCode,
  type TruckPricingMode,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { isFreeTierCode } from '../lib/portalVisibility';
import { exportMultiSheetExcel, exportRowsToPrintablePdf } from '../lib/excelPdfToolkit';
import { PortalSidebarShell } from './PortalSidebarShell';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { ManifestAndRateCardBuilder } from './ManifestAndRateCardBuilder';
import { ObsidianSelect } from './ObsidianSelect';
import { DynamicQuantitySlotsField } from './DynamicQuantitySlotsField';
import { ShipmentExpensesAndProofModal } from './ShipmentExpensesAndProofModal';
import { estimateCorridorRoadKm, findClientHub } from '../lib/hubsCatalog';

type ProcurementTab = 'DIRECT_SHIPMENT' | 'REQUISITIONS' | 'QUOTES_RFQ' | 'FULFILLMENT';
type DirectTransportMode = 'ROAD' | 'SEA' | 'AIR' | 'MULTIMODAL' | 'OTHER';
type DirectBookingMode = 'PUBLIC_BID' | 'MANAGED_RATE' | 'DIRECT_RENTAL';

interface ProcurementSupplyChainConsoleProps {
  tenantSlug?: string;
  tenantType?: string;
  tenantNameEn?: string;
  tenantNameAr?: string;
  isolatedDbName?: string;
  embedded?: boolean;
  initialMode?: ProcurementTab;
  focusDirectShipmentSignal?: number;
  onSwitchToTenders?: () => void;
  onShipmentPublished?: (shipment: ShipmentSummary) => void;
}

interface EnrichedProcurementOrder extends ProcurementOrder {
  linked_shipment_ref?: string | null;
  linked_shipment_status?: string | null;
  linked_customs_stage?: string | null;
  linked_customs_declaration?: string | null;
  linked_proof_bundle?: ShipmentProofBundle | null;
  linked_vouchers_count?: number;
  linked_shipment?: ShipmentSummary | null;
}

const CATEGORY_KEYS: ProcurementCategory[] = [
  'FREIGHT_CONTRACT',
  'SPOT_HAULAGE',
  'COLD_CHAIN',
  'HUMANITARIAN_RELIEF',
  'WAREHOUSE_3PL',
  'CUSTOMS_BROKERAGE',
];

const PRICING_MODE_KEYS: TruckPricingMode[] = [
  'PER_LOAD',
  'CORRIDOR_TRIP',
  'PER_MT',
  'PER_CBM',
  'PER_PALLET',
  'PER_KG',
  'PER_KM',
  'DAILY_CHARTER',
  'NEGOTIABLE_QUOTE',
];

const VENDOR_ROLE_KEYS: ProcurementVendorRole[] = [
  'CARRIER',
  'FREIGHT_BROKER',
  'CUSTOMS_BROKER',
  'WAREHOUSE_3PL',
];

const APPROVAL_BADGE: Record<ProcurementApprovalStage, string> = {
  DRAFT: 'border-slate-500/40 bg-slate-500/10 text-slate-300',
  PENDING_APPROVAL: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
  APPROVED: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  REJECTED: 'border-rose-500/40 bg-rose-500/10 text-rose-400',
  CONVERTED_TO_PO: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
};

const INCOTERMS_2020 = ['DPU', 'CIF', 'FOB', 'DAP', 'DDP'] as const;
type Incoterm2020Code = (typeof INCOTERMS_2020)[number];

const PHARMA_COMPLIANCE_DOC_SLOTS: readonly Phase12TenderDocCategory[] = [
  'COO',
  'COA_COC_BATCH',
  'COPP',
  'PRE_ADVICE_CHARTER',
  'PORT_OUTTURN_TALLY',
];

const PRICING_BASIS_KEYS = Object.keys(PRICING_BASIS_LABELS) as PricingBasisMode[];
const HANDOVER_POINT_KEYS = Object.keys(HANDOVER_POINT_LABELS) as HandoverPointType[];

export function ProcurementSupplyChainConsole({
  tenantSlug,
  tenantType,
  tenantNameEn,
  tenantNameAr,
  isolatedDbName,
  embedded = false,
  initialMode,
  focusDirectShipmentSignal,
  onSwitchToTenders,
  onShipmentPublished,
}: ProcurementSupplyChainConsoleProps) {
  const { t, locale, authFetch, user, authLoading, formatMoney, feeSchedule } = useTrucker();
  const router = useRouter();
  const isAr = locale === 'ar';

  const effectiveTenantType = normalizeCanonicalTenantType(
    tenantType || user?.tenant_type,
    user?.role
  );
  const capability = useMemo(
    () => getTenantCapabilityProfile(effectiveTenantType, user?.role),
    [effectiveTenantType, user?.role]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(effectiveTenantType, user?.role),
    [effectiveTenantType, user?.role]
  );
  const userAccess = useMemo(
    () => resolveWorkspaceActionCapabilities(effectiveTenantType, user?.role, user?.active_role),
    [effectiveTenantType, user?.role, user?.active_role]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const fieldPlaceholders = useMemo(
    () => resolveFieldPlaceholders(effectiveTenantType, viewerPersona, isAr, tenantSlug),
    [effectiveTenantType, viewerPersona, isAr, tenantSlug]
  );
  const isNgoIssuer = viewerPersona === 'ISSUER_NGO';
  const isCommercialIssuer = viewerPersona === 'ISSUER_COMMERCIAL';
  const canUseDirectShipmentMode =
    !isNgoIssuer &&
    (isCommercialIssuer ||
      effectiveTenantType === 'FREIGHT_FORWARDER_3PL' ||
      effectiveTenantType === 'WAREHOUSE_OPERATOR' ||
      effectiveTenantType === 'PLATFORM_SUPER_ADMIN');

  const allowedModalities = useMemo<readonly TransportModalityCode[]>(
    () =>
      capability.allowedModes.filter((m): m is TransportModalityCode =>
        m === 'ROAD' || m === 'SEA' || m === 'AIR'
      ),
    [capability.allowedModes]
  );
  const availableCategories = useMemo<ProcurementCategory[]>(
    () =>
      CATEGORY_KEYS.filter((ck) => {
        if (isCommercialIssuer && ck === 'HUMANITARIAN_RELIEF') return false;
        return true;
      }),
    [isCommercialIssuer]
  );

  const [activeTab, setActiveTab] = useState<ProcurementTab>(() => {
    if (initialMode) return initialMode;
    return isCommercialIssuer ? 'DIRECT_SHIPMENT' : 'REQUISITIONS';
  });
  const directTitleInputRef = useRef<HTMLInputElement | null>(null);
  const hasInitializedTabRef = useRef(false);
  const [requisitions, setRequisitions] = useState<ProcurementRequisition[]>([]);
  const [quotes, setQuotes] = useState<ProcurementQuote[]>([]);
  const [orders, setOrders] = useState<EnrichedProcurementOrder[]>([]);
  const [trucks, setTrucks] = useState<TruckUnitSummary[]>([]);
  const [stats, setStats] = useState({
    total_prs: 0,
    approved_prs: 0,
    pending_prs: 0,
    total_quotes: 0,
    active_pos: 0,
    settled_pos: 0,
    total_po_value_cents: 0,
  });
  const [viewerCanApprove, setViewerCanApprove] = useState(true);
  const [viewerCanCreatePr, setViewerCanCreatePr] = useState(true);
  const [viewerIsVendor, setViewerIsVendor] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [expenseModalShipment, setExpenseModalShipment] = useState<ShipmentSummary | null>(null);

  // Create PR Form (Phase 12 Global Ports, Modality, Charter Pricing Lock, Incoterms 2020 & Pharma Compliance)
  const [prTitle, setPrTitle] = useState('');
  const [prCategory, setPrCategory] = useState<ProcurementCategory>(
    isNgoIssuer ? 'HUMANITARIAN_RELIEF' : 'FREIGHT_CONTRACT'
  );
  const [prModality, setPrModality] = useState<TransportModalityCode>(
    allowedModalities[0] || 'ROAD'
  );
  const effectivePrModality: TransportModalityCode = allowedModalities.includes(prModality)
    ? prModality
    : allowedModalities[0] || 'ROAD';
  const [prCostCenter, setPrCostCenter] = useState('');
  const [prOriginHub, setPrOriginHub] = useState('OMSLL');
  const [prOriginLabel, setPrOriginLabel] = useState('Port of Salalah');
  const [prDestHub, setPrDestHub] = useState('YEADE');
  const [prDestLabel, setPrDestLabel] = useState('Port of Aden');
  const [prQuantitySlots, setPrQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant(effectiveTenantType, effectivePrModality)
  );
  const [prPricingMode, setPrPricingMode] = useState<TruckPricingMode>('PER_MT');
  const [prPricingBasis, setPrPricingBasis] = useState<PricingBasisMode>(
    isNgoIssuer ? 'PER_FEU_INDICATIVE' : 'PER_CBM'
  );
  const [prIncoterm, setPrIncoterm] = useState<Incoterm2020Code>(isNgoIssuer ? 'DPU' : 'CIF');
  const [prCharterTerms, setPrCharterTerms] = useState<CharterTermsConfig>({
    pricing_basis: isNgoIssuer ? 'PER_FEU_INDICATIVE' : 'PER_CBM',
    cbm_per_feu_ratio: DEFAULT_CBM_PER_FEU_RATIO,
    conversion_ratio_locked: true,
    handover_point: isNgoIssuer ? 'QUAYSIDE_TALLY_SIGNED' : 'DOOR_DELIVERED',
    war_risk_insurance_included: isNgoIssuer,
    stevedoring_shunting_included: isNgoIssuer,
    split_award_allowed: true,
    dual_envelope_enabled: true,
  });
  const prDerivedMetrics = useMemo(
    () => deriveLegacyMetricsFromQuantitySlots(prQuantitySlots, prCharterTerms.cbm_per_feu_ratio),
    [prQuantitySlots, prCharterTerms.cbm_per_feu_ratio]
  );
  const prPallets = String(prDerivedMetrics.pallet_count);
  const prWeightMt = String(prDerivedMetrics.weight_mt);
  const prVolumeCbm = String(prDerivedMetrics.volume_cbm);
  const [prRequiredPharmaDocs, setPrRequiredPharmaDocs] = useState<Phase12TenderDocCategory[]>(
    isNgoIssuer ? ['COO', 'COA_COC_BATCH', 'PORT_OUTTURN_TALLY'] : ['COO']
  );
  const [prRequireSledQuarantine, setPrRequireSledQuarantine] = useState<boolean>(
    capability.showsWarehouseBinSledControls
  );
  const [showPrManifestBuilder, setShowPrManifestBuilder] = useState(false);
  const [prEquipmentUnits, setPrEquipmentUnits] = useState<EquipmentUnitAllocation[]>([
    {
      equipment_code:
        allowedModalities[0] === 'SEA'
          ? '40RF'
          : allowedModalities[0] === 'AIR'
            ? 'AIR_PHARMA_COLD'
            : 'REEFER_40FT',
      group:
        allowedModalities[0] === 'SEA'
          ? 'SEA_CONTAINER'
          : allowedModalities[0] === 'AIR'
            ? 'AIR_CARGO'
            : 'TRUCK',
      quantity: 2,
    },
  ]);
  const [prCargoLines, setPrCargoLines] = useState<CargoManifestLine[]>([]);
  const [prPricingLines, setPrPricingLines] = useState<PricingRateLine[]>([]);
  const [prUnitRateUsd, setPrUnitRateUsd] = useState('4850');
  const [prCurrency, setPrCurrency] = useState<CurrencyCode>('USD');
  const [prNeededBy, setPrNeededBy] = useState(() =>
    new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  );
  const [prInitialStage, setPrInitialStage] = useState<'DRAFT' | 'PENDING_APPROVAL' | 'OTHER'>(
    'PENDING_APPROVAL'
  );
  const [prOtherDetail, setPrOtherDetail] = useState<Record<string, string>>({});
  const setOtherField = (field: string, val: string) =>
    setPrOtherDetail((prev) => ({ ...prev, [field]: val }));

  // Direct Commercial Shipment Publishing State (SHIPPER_COMMERCIAL / 3PL / WH / ADMIN only — NEVER ISSUER_NGO)
  const [directTitleAr, setDirectTitleAr] = useState('');
  const [directTitleEn, setDirectTitleEn] = useState('');
  const [directTransportMode, setDirectTransportMode] = useState<DirectTransportMode>('ROAD');
  const [directCustomTransportMode, setDirectCustomTransportMode] = useState('');
  const [directOriginPort, setDirectOriginPort] = useState('YEADE');
  const [directOriginLabel, setDirectOriginLabel] = useState('Port of Aden');
  const [directDestPort, setDirectDestPort] = useState('YESAH');
  const [directDestLabel, setDirectDestLabel] = useState("Sana'a Inland Hub");
  const [directQuantitySlots, setDirectQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant(effectiveTenantType, 'ROAD')
  );
  const [directIncoterm, setDirectIncoterm] = useState<string>('CIF');
  const [directCustomIncoterm, setDirectCustomIncoterm] = useState('');
  const [directBookingMode, setDirectBookingMode] = useState<DirectBookingMode>('PUBLIC_BID');
  const [directPricingMode, setDirectPricingMode] = useState<string>('PER_LOAD');
  const [directCustomPricingMode, setDirectCustomPricingMode] = useState('');
  const [directTargetRateUsd, setDirectTargetRateUsd] = useState('1850');
  const [directCurrency, setDirectCurrency] = useState<CurrencyCode>('USD');
  const [directUrgency, setDirectUrgency] = useState<'STANDARD' | 'URGENT' | 'CRITICAL'>('STANDARD');
  const [directRequiresTemp, setDirectRequiresTemp] = useState(false);
  const [directTargetTempC, setDirectTargetTempC] = useState('4');
  const [directPublicBoard, setDirectPublicBoard] = useState(true);
  const [directPublishing, setDirectPublishing] = useState(false);
  const [lastPublishedShipment, setLastPublishedShipment] = useState<ShipmentSummary | null>(null);

  const directDerivedMetrics = useMemo(
    () => deriveLegacyMetricsFromQuantitySlots(directQuantitySlots, DEFAULT_CBM_PER_FEU_RATIO),
    [directQuantitySlots]
  );

  const directEscrowPreview = useMemo(() => {
    const parsedUsd = Math.max(0, Number(directTargetRateUsd) || 0);
    const grossCents = Math.round(parsedUsd * 100);
    const feePct = isNgoIssuer ? 0 : capability.platformFeePct;
    const platformFeeCents = Math.round((grossCents * feePct) / 100);
    const carrierNetCents = Math.max(0, grossCents - platformFeeCents);
    return {
      grossCents,
      escrowDepositCents: grossCents,
      feePct,
      platformFeeCents,
      carrierNetCents,
    };
  }, [directTargetRateUsd, isNgoIssuer, capability.platformFeePct]);

  useEffect(() => {
    if (!focusDirectShipmentSignal || !canUseDirectShipmentMode || viewerIsVendor) return;
    setActiveTab('DIRECT_SHIPMENT');
    const timer = setTimeout(() => {
      directTitleInputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [focusDirectShipmentSignal, canUseDirectShipmentMode, viewerIsVendor]);

  const handlePublishDirectShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUseDirectShipmentMode || userAccess.isReadOnlyViewer) return;
    const cleanAr = directTitleAr.trim() || directTitleEn.trim();
    const cleanEn = directTitleEn.trim() || directTitleAr.trim();
    if (cleanAr.length < 2) {
      setFeedback({
        kind: 'err',
        text: t('Please enter a cargo description before publishing.', 'يرجى إدخال وصف الشحنة قبل النشر.'),
      });
      return;
    }
    const parsedRate = Number(directTargetRateUsd);
    const targetRateCents =
      Number.isFinite(parsedRate) && parsedRate > 0 ? Math.round(parsedRate * 100) : 145000;
    const resolvedModality =
      directTransportMode === 'OTHER'
        ? directCustomTransportMode.trim() || 'MULTIMODAL'
        : directTransportMode;
    const resolvedIncoterm =
      directIncoterm === 'OTHER'
        ? directCustomIncoterm.trim().toUpperCase() || 'CIF'
        : directIncoterm;
    const resolvedPricingMode =
      directPricingMode === 'OTHER' ? 'NEGOTIABLE_QUOTE' : (directPricingMode as TruckPricingMode);

    setDirectPublishing(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/shipments/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : {}),
        },
        body: JSON.stringify({
          tenant_slug: tenantSlug,
          title_en: cleanEn,
          title_ar: cleanAr,
          origin_hub_code: directOriginPort,
          destination_hub_code: directDestPort,
          origin_port_code: directOriginPort,
          destination_port_code: directDestPort,
          origin_label: directOriginLabel || directOriginPort,
          destination_label: directDestLabel || directDestPort,
          transport_mode: resolvedModality,
          custom_transport_mode:
            directTransportMode === 'OTHER' ? directCustomTransportMode.trim() || undefined : undefined,
          incoterms_2020: resolvedIncoterm,
          custom_incoterm:
            directIncoterm === 'OTHER' ? directCustomIncoterm.trim() || undefined : undefined,
          booking_mode: directBookingMode,
          is_public_marketplace: directPublicBoard,
          urgency: directUrgency,
          quantity_slots: directQuantitySlots,
          cargo_weight_kg: Math.max(100, directDerivedMetrics.weight_kg || 24000),
          weight_mt: directDerivedMetrics.weight_mt || 24,
          volume_cbm: directDerivedMetrics.volume_cbm || 48,
          volume_m3: directDerivedMetrics.volume_m3 || 48,
          pallet_count: directDerivedMetrics.pallet_count || 20,
          pricing_mode: resolvedPricingMode,
          currency: directCurrency,
          target_rate_cents: targetRateCents,
          target_rate_usd: targetRateCents / 100,
          requires_temp_control: directRequiresTemp,
          target_temp_celsius: directRequiresTemp ? Number(directTargetTempC) : null,
          pricing_profile: {
            pricing_mode: resolvedPricingMode,
            custom_pricing_label:
              directPricingMode === 'OTHER' ? directCustomPricingMode.trim() || undefined : undefined,
            currency: directCurrency,
            total_price: targetRateCents / 100,
            transport_mode: resolvedModality,
            incoterms_2020: resolvedIncoterm,
            origin_port_code: directOriginPort,
            destination_port_code: directDestPort,
            quantity_slots: directQuantitySlots,
            escrow_gl_account: '1010',
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: String(
            data?.detail || t('Could not publish direct shipment.', 'تعذر نشر الشحنة المباشرة.')
          ),
        });
        return;
      }
      const published = data as ShipmentSummary;
      setLastPublishedShipment(published);
      onShipmentPublished?.(published);
      setDirectTitleAr('');
      setDirectTitleEn('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Direct Shipment ${published.ref} published live to Active Shipments & Open Market (GL 1010 Escrow Ready).`,
          `تم نشر الشحنة المباشرة ${published.ref} بنجاح وظهرت فوراً في الشحنات النشطة والسوق المفتوح (جاهزة لضمان GL 1010).`
        ),
      });
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error publishing direct shipment.', 'خطأ في الاتصال أثناء نشر الشحنة المباشرة.'),
      });
    } finally {
      setDirectPublishing(false);
    }
  };

  // Submit Quote Form
  const [quotePrId, setQuotePrId] = useState('');
  const [quoteVendorName, setQuoteVendorName] = useState('');
  const [quoteVendorRole, setQuoteVendorRole] = useState<ProcurementVendorRole>('CARRIER');
  const [quoteAmountUsd, setQuoteAmountUsd] = useState('');
  const [quotePricingMode, setQuotePricingMode] = useState<TruckPricingMode>('PER_LOAD');
  const [quoteStandby24hUsd, setQuoteStandby24hUsd] = useState('85');
  const [quoteTransitDays, setQuoteTransitDays] = useState('2');
  const [quoteComplianceVerified, setQuoteComplianceVerified] = useState(true);
  const [quoteNotes, setQuoteNotes] = useState('');
  const [autoPublishShipment, setAutoPublishShipment] = useState(true);
  const [autoInitCustoms, setAutoInitCustoms] = useState(true);

  // Fulfillment / GRN editor per selected PO
  const [selectedPoId, setSelectedPoId] = useState('');
  const [grnRef, setGrnRef] = useState('');
  const [receivedPallets, setReceivedPallets] = useState('');
  const [receivedMt, setReceivedMt] = useState('');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (tenantSlug) qs.set('tenant_slug', tenantSlug);
      const res = await authFetch(
        `/v2/procurement/overview${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      if (res.status === 401) {
        const next = typeof window !== 'undefined' ? window.location.pathname : '/procurement-portal';
        router.replace(`/login?next=${encodeURIComponent(next)}`);
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setFeedback({
          kind: 'err',
          text: String(err.detail || t('Failed to load procurement portal.', 'تعذر تحميل بوابة المشتريات.')),
        });
        return;
      }
      const data = await res.json();
      const prs = (data.requisitions || []) as ProcurementRequisition[];
      const qts = (data.quotes || []) as ProcurementQuote[];
      const pos = (data.orders || []) as EnrichedProcurementOrder[];
      setRequisitions(prs);
      setQuotes(qts);
      setOrders(pos);
      setTrucks((data.trucks || []) as TruckUnitSummary[]);
      if (data.stats) setStats(data.stats);
      const isVendor = Boolean(data.viewer_is_vendor);
      setViewerCanApprove(Boolean(data.viewer_can_approve));
      setViewerCanCreatePr(
        data.viewer_can_create_pr !== undefined ? Boolean(data.viewer_can_create_pr) : !isVendor
      );
      setViewerIsVendor(isVendor);
      if (isVendor && !hasInitializedTabRef.current) {
        setActiveTab('QUOTES_RFQ');
      }
      hasInitializedTabRef.current = true;

      setQuotePrId((prev) => {
        if (prev && prs.some((r) => r.id === prev)) return prev;
        const firstApproved = prs.find((r) => r.approval_stage === 'APPROVED') || prs[0];
        return firstApproved?.id || '';
      });
      setSelectedPoId((prev) => {
        if (prev && pos.some((o) => o.id === prev)) return prev;
        return pos[0]?.id || '';
      });
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error loading procurement workspace.', 'خطأ في الاتصال أثناء تحميل البيانات.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, router, t, tenantSlug]);

  useEffect(() => {
    if (!authLoading) {
      if (!user) {
        const next = typeof window !== 'undefined' ? window.location.pathname : '/procurement-portal';
        router.replace(`/login?next=${encodeURIComponent(next)}`);
      } else {
        setQuoteVendorName((prev) => prev || user.tenant_name_en || user.full_name_en);
        void loadWorkspace();
      }
    }
  }, [authLoading, user, router, loadWorkspace]);

  const selectedPo = useMemo(
    () => orders.find((o) => o.id === selectedPoId) || orders[0] || null,
    [orders, selectedPoId]
  );

  useEffect(() => {
    if (!selectedPo) return;
    setGrnRef(selectedPo.grn_reference || '');
    setReceivedPallets(String(selectedPo.received_pallets || ''));
    setReceivedMt(String(selectedPo.received_mt || ''));
  }, [selectedPo]);

  // Live Phase 12 estimate (supports locked 49.2 CBM/FEU charter basis + 9 commercial models)
  const originHubObj = useMemo(() => findClientHub(prOriginHub), [prOriginHub]);
  const destHubObj = useMemo(() => findClientHub(prDestHub), [prDestHub]);
  const estimatedRoadKm = useMemo(
    () => estimateCorridorRoadKm(prOriginHub, prDestHub) || 340,
    [prOriginHub, prDestHub]
  );

  const indicativeFeus = useMemo(() => {
    const vol = Number(prVolumeCbm) || 0;
    const ratio = prCharterTerms.cbm_per_feu_ratio || DEFAULT_CBM_PER_FEU_RATIO;
    return vol > 0 && ratio > 0 ? Number((vol / ratio).toFixed(2)) : 0;
  }, [prVolumeCbm, prCharterTerms.cbm_per_feu_ratio]);

  const livePrEstimate = useMemo(() => {
    const unitRate = Number(prUnitRateUsd) || 0;
    const weightMt = Number(prWeightMt) || 0;
    const volumeCbm = Number(prVolumeCbm) || 0;
    const pallets = Number(prPallets) || 0;
    if (
      effectivePrModality !== 'ROAD' &&
      (prPricingBasis === 'PER_FEU_INDICATIVE' || prPricingBasis === 'LUMP_SUM_CHARTER')
    ) {
      const qty = prPricingBasis === 'PER_FEU_INDICATIVE' ? Math.max(1, indicativeFeus) : 1;
      const totalCents = Math.round(unitRate * qty * 100);
      return {
        totalUsdCents: totalCents,
        breakdownEn:
          prPricingBasis === 'PER_FEU_INDICATIVE'
            ? `${qty} indicative FEU (locked ${prCharterTerms.cbm_per_feu_ratio} CBM/FEU) × $${unitRate.toLocaleString()} · ${prIncoterm}`
            : `Lump-sum ${effectivePrModality} charter · ${prIncoterm}`,
        breakdownAr:
          prPricingBasis === 'PER_FEU_INDICATIVE'
            ? `${qty} حاوية قياسية FEU (معامل مقفل ${prCharterTerms.cbm_per_feu_ratio} م³/FEU) × $${unitRate.toLocaleString()} · ${prIncoterm}`
            : `استئجار مقطوع (${effectivePrModality}) · ${prIncoterm}`,
      };
    }
    return calculateShipmentTotalQuote({
      pricing_mode: prPricingMode,
      currency: prCurrency,
      unit_rate: unitRate,
      weight_mt: weightMt,
      weight_kg: Math.round(weightMt * 1000),
      volume_cbm: volumeCbm,
      pallet_count: pallets,
      distance_km: estimatedRoadKm,
      charter_days: 2,
      total_price: prPricingMode === 'PER_LOAD' || prPricingMode === 'CORRIDOR_TRIP' || prPricingMode === 'NEGOTIABLE_QUOTE' ? unitRate : undefined,
    });
  }, [
    effectivePrModality,
    prPricingBasis,
    prCharterTerms.cbm_per_feu_ratio,
    indicativeFeus,
    prIncoterm,
    prPricingMode,
    prCurrency,
    prUnitRateUsd,
    prWeightMt,
    prVolumeCbm,
    prPallets,
    estimatedRoadKm,
  ]);

  // Strict VS Modality Guard: NEVER match land trucks (e.g. Fuso) for Sea Charter or Air Charter PRs
  const matchedFleet = useMemo(() => {
    if (effectivePrModality !== 'ROAD' || !capability.allowedModes.includes('ROAD')) {
      return [];
    }
    const weightMt = Number(prWeightMt) || 20;
    const pallets = Number(prPallets) || 0;
    const volumeCbm = Number(prVolumeCbm) || 0;
    return matchTrucksToShipment(trucks, {
      weightKg: Math.round(weightMt * 1000),
      weightMt,
      volumeCbm,
      palletCount: pallets,
      distanceKm: estimatedRoadKm,
      pricingMode: prPricingMode,
      requiredTruckType: prCategory === 'COLD_CHAIN' ? 'REEFER_53' : undefined,
      requiresTempControl: prCategory === 'COLD_CHAIN',
    }).slice(0, 4);
  }, [
    effectivePrModality,
    capability.allowedModes,
    trucks,
    prWeightMt,
    prPallets,
    prVolumeCbm,
    estimatedRoadKm,
    prCategory,
    prPricingMode,
  ]);

  const handleCreatePr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prTitle.trim()) return;
    setSaving(true);
    setFeedback(null);
    try {
      const originLabel = prOriginLabel || (originHubObj ? originHubObj.name_en : prOriginHub);
      const destLabel = prDestLabel || (destHubObj ? destHubObj.name_en : prDestHub);
      const res = await authFetch('/v2/procurement/requisitions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: prTitle.trim(),
          category: (prCategory as string) === 'OTHER' ? 'FREIGHT_CONTRACT' : prCategory,
          transport_mode: (prModality as string) === 'OTHER' ? effectivePrModality : effectivePrModality,
          incoterm_2020: (prIncoterm as string) === 'OTHER' ? (prOtherDetail.incoterm || 'OTHER') : prIncoterm,
          pricing_basis: (prPricingBasis as string) === 'OTHER' ? 'PER_CBM' : prPricingBasis,
          cbm_per_feu_ratio: prCharterTerms.cbm_per_feu_ratio,
          conversion_ratio_locked: prCharterTerms.conversion_ratio_locked,
          handover_point:
            (prCharterTerms.handover_point as string) === 'OTHER'
              ? 'DOOR_DELIVERED'
              : prCharterTerms.handover_point,
          war_risk_insurance_included: prCharterTerms.war_risk_insurance_included,
          stevedoring_shunting_included: prCharterTerms.stevedoring_shunting_included,
          required_compliance_docs: prRequiredPharmaDocs,
          sled_quarantine_enforced: prRequireSledQuarantine,
          equipment_units: prEquipmentUnits,
          cargo_lines: prCargoLines,
          pricing_lines: prPricingLines,
          other_detail: prOtherDetail,
          donor_or_cost_center: prCostCenter.trim(),
          origin: originLabel,
          destination: destLabel,
          origin_hub_code: prOriginHub,
          destination_hub_code: prDestHub,
          pallet_count: prDerivedMetrics.pallet_count,
          weight_mt: prDerivedMetrics.weight_mt,
          volume_cbm: prDerivedMetrics.volume_cbm,
          volume_m3: prDerivedMetrics.volume_m3,
          quantity_slots: prQuantitySlots,
          pricing_mode: (prPricingMode as string) === 'OTHER' ? 'NEGOTIABLE_QUOTE' : prPricingMode,
          estimated_budget_cents: Math.max(100, livePrEstimate.totalUsdCents || Math.round((Number(prUnitRateUsd) || 1000) * 100)),
          currency: prCurrency,
          needed_by_date: prNeededBy,
          approval_stage: prInitialStage === 'OTHER' ? 'PENDING_APPROVAL' : prInitialStage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Failed to create PR.') });
        return;
      }
      setPrTitle('');
      setPrCostCenter('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Requisition ${data.requisition?.pr_number} created and persisted to PostgreSQL.`,
          `تم إنشاء طلب الشراء ${data.requisition?.pr_number} وحفظه في قاعدة بيانات PostgreSQL.`
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const handleApprovePr = async (prId: string, nextStage: ProcurementApprovalStage) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/v2/procurement/requisitions/${encodeURIComponent(prId)}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            approval_stage: nextStage,
            approver_notes:
              nextStage === 'APPROVED'
                ? 'Approved for RFQ & supplier quotes'
                : nextStage === 'REJECTED'
                  ? 'Returned for budget/specification review'
                  : 'Submitted for management approval',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Approval update failed.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(`Requisition updated to ${nextStage}.`, `تم تحديث حالة طلب الشراء إلى ${nextStage}.`),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quotePrId || !Number(quoteAmountUsd)) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/procurement/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pr_id: quotePrId,
          vendor_name: quoteVendorName.trim(),
          vendor_role: quoteVendorRole,
          quoted_amount_usd: Number(quoteAmountUsd),
          currency: prCurrency,
          pricing_mode: quotePricingMode,
          standby_24h_usd: Number(quoteStandby24hUsd) || 0,
          transit_days: Number(quoteTransitDays) || 2,
          compliance_verified: quoteComplianceVerified,
          notes: quoteNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Failed to submit quote.') });
        return;
      }
      setQuoteAmountUsd('');
      setQuoteNotes('');
      setFeedback({
        kind: 'ok',
        text: t('Supplier/carrier quote recorded in PostgreSQL.', 'تم تسجيل عرض المورّد/الناقل في قاعدة البيانات.'),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const handleAwardQuote = async (quoteId: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/procurement/orders/from-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quote_id: quoteId,
          auto_publish_shipment: autoPublishShipment,
          auto_init_customs: autoInitCustoms,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Failed to issue PO.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `PO ${data.order?.po_number} issued and linked to shipment & customs workflow.`,
          `تم إصدار أمر الشراء ${data.order?.po_number} وربطه بالشحنة وملف التخليص الجمركي.`
        ),
      });
      await loadWorkspace();
      if (data.order?.id) {
        setSelectedPoId(data.order.id);
        setActiveTab('FULFILLMENT');
      }
    } catch {
      setFeedback({ kind: 'err', text: t('Network error awarding PO.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceOrder = async (orderId: string, nextStage: SupplyChainStage) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/v2/procurement/orders/${encodeURIComponent(orderId)}/advance`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            supply_chain_stage: nextStage,
            grn_reference: grnRef.trim() || undefined,
            received_pallets: receivedPallets ? Number(receivedPallets) : undefined,
            received_mt: receivedMt ? Number(receivedMt) : undefined,
            proof_complete:
              nextStage === 'PROOF_AND_SANAD_VERIFIED' || nextStage === 'SETTLED' ? true : undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Failed to advance supply chain stage.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Order advanced to ${SUPPLY_CHAIN_STAGE_LABELS[nextStage].en} and persisted to PostgreSQL.`,
          `تم تحديث مرحلة سلسلة الإمداد إلى ${SUPPLY_CHAIN_STAGE_LABELS[nextStage].ar} وحفظها.`
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const isFreeTier = isFreeTierCode(feeSchedule.tierCode);
  const navItems = viewerIsVendor
    ? [
      {
        id: 'QUOTES_RFQ',
        label: t('Open RFQs & My Quotes', 'طلبات العروض المفتوحة وعروضي'),
        icon: <Gavel className="w-4 h-4" />,
        badge: String(stats.total_quotes),
      },
      {
        id: 'FULFILLMENT',
        label: t('Assigned Orders & Deliveries', 'أوامر النقل والتسليم المسندة'),
        icon: <PackageCheck className="w-4 h-4" />,
        badge: String(orders.length),
      },
    ]
    : [
      ...(canUseDirectShipmentMode
        ? [
          {
            id: 'DIRECT_SHIPMENT',
            label: t('Publish Direct Shipment', 'نشر شحنة مباشرة'),
            icon: <Send className="w-4 h-4" />,
          },
        ]
        : []),
      {
        id: 'REQUISITIONS',
        label: isCommercialIssuer
          ? t('Request Quotes (RFQ / PR)', 'طلب عرض سعر (RFQ / PR)')
          : t('Requisitions (PR) & Matching', 'طلبات الشراء ومطابقة الأسعار'),
        icon: <ClipboardList className="w-4 h-4" />,
        badge: String(stats.total_prs),
      },
      {
        id: 'QUOTES_RFQ',
        label: t('RFQ Quotes & PO Award', 'عروض الموردين والترسية (PO)'),
        icon: <Gavel className="w-4 h-4" />,
        badge: String(stats.total_quotes),
      },
      {
        id: 'FULFILLMENT',
        label: t('Supply Chain, GRN & Settlement', 'تتبع الإمداد، GRN والسندات'),
        icon: <PackageCheck className="w-4 h-4" />,
        badge: String(orders.length),
      },
    ];

  const headerActionsNode = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="px-2.5 py-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-mono font-bold">
        {viewerIsVendor
          ? t(
            `CARRIER / VENDOR VIEW · ${feeSchedule.tierNameEn}`,
            `عرض الناقل والمورد · ${feeSchedule.tierNameAr}`
          )
          : isNgoIssuer
            ? t('0% HUMANITARIAN FEE · RELIEF PROCUREMENT', 'عمولة 0% إغاثية · مشتريات إنسانية')
            : t('COMMERCIAL SHIPPER DESK · GL 1010 ESCROW', 'مكتب الشاحن التجاري · ضمان GL 1010')}
      </span>
      {onSwitchToTenders ? (
        <button
          type="button"
          onClick={onSwitchToTenders}
          className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Gavel className="w-3.5 h-3.5" />
          <span>
            {viewerIsVendor
              ? t('Tenders & Bids', 'المناقصات والعطاءات')
              : t('Tendering & Convoys', 'المناقصات والقوافل')}
          </span>
        </button>
      ) : (
        <Link
          href={tenantSlug ? `/${tenantSlug}/portal?section=tenders` : '/enterprise'}
          className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-300 text-xs font-bold inline-flex items-center gap-1.5"
        >
          <Gavel className="w-3.5 h-3.5" />
          <span>
            {viewerIsVendor
              ? t('Tenders & Bids', 'المناقصات والعطاءات')
              : t('Tendering', 'المناقصات')}
          </span>
        </Link>
      )}
      <button
        type="button"
        onClick={() =>
          exportMultiSheetExcel(
            [
              {
                sheetName: 'Requisitions_PR',
                rows: requisitions.map((r) => ({
                  PR_No: r.pr_number,
                  Title: r.title,
                  Category: r.category,
                  Origin: r.origin || r.origin_hub_code || '',
                  Destination: r.destination || r.destination_hub_code || '',
                  Stage: r.approval_stage,
                  BudgetUsd: ((r.estimated_budget_cents || 0) / 100).toFixed(2),
                })),
              },
              {
                sheetName: 'Purchase_Orders_PO',
                rows: orders.map((o) => ({
                  PO_No: o.po_number,
                  Vendor: o.vendor_name,
                  Stage: o.supply_chain_stage,
                  TotalUsd: ((o.total_amount_cents || 0) / 100).toFixed(2),
                })),
              },
            ],
            `${tenantSlug || 'tenant'}-procurement-${new Date().toISOString().slice(0, 10)}`
          )
        }
        className="px-2.5 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
      >
        <FileSpreadsheet className="w-3.5 h-3.5" />
        <span>{t('Export .xlsx', 'تصدير Excel')}</span>
      </button>
      <button
        type="button"
        onClick={() =>
          exportRowsToPrintablePdf({
            titleEn: `${tenantNameEn || tenantSlug || 'Organization'} — Procurement & Supply Chain Register`,
            titleAr: `${tenantNameAr || tenantNameEn || tenantSlug || 'المؤسسة'} — سجل المشتريات وسلسلة الإمداد`,
            subtitleEn: `PRs: ${requisitions.length} · Quotes: ${quotes.length} · POs: ${orders.length}`,
            subtitleAr: `طلبات الشراء: ${requisitions.length} · العروض: ${quotes.length} · أوامر الشراء: ${orders.length}`,
            rows: requisitions.map((r) => ({
              PR: r.pr_number,
              Title: r.title,
              Route: `${r.origin_hub_code || r.origin} -> ${r.destination_hub_code || r.destination}`,
              Stage: r.approval_stage,
              Budget: formatMoney(r.estimated_budget_cents || 0),
            })),
            locale: isAr ? 'ar' : 'en',
          })
        }
        className="px-2.5 py-1.5 rounded-xl border border-amber-500/35 bg-slate-900 hover:bg-amber-500/15 text-amber-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
      >
        <FileText className="w-3.5 h-3.5" />
        <span>{t('Export PDF', 'طباعة PDF')}</span>
      </button>
      <button
        type="button"
        onClick={() => void loadWorkspace()}
        className="px-3 py-1.5 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-emerald-500/60"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        <span>{t('Refresh', 'تحديث')}</span>
      </button>
    </div>
  );

  const mainContent = (
    <>
      <div className="space-y-6">
        {feedback && (
          <div
            className={`rounded-2xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${feedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
              }`}
          >
            <span className="flex items-center gap-2">
              {feedback.kind === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              {feedback.text}
            </span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="underline cursor-pointer"
            >
              {t('Dismiss', 'إغلاق')}
            </button>
          </div>
        )}

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Requisitions (PR)', 'طلبات الشراء (PR)')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-emerald-400">
              {stats.total_prs}
            </div>
            <div className="text-[11px] theme-muted">
              {stats.approved_prs} {t('approved for RFQ', 'معتمد لطلب العروض')}
            </div>
          </div>
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Supplier / Carrier Quotes', 'عروض الموردين والناقلين')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-amber-400">
              {stats.total_quotes}
            </div>
            <div className="text-[11px] theme-muted">
              {t('Carriers, 3PLs & Customs Brokers', 'ناقلون و3PL ومخلصون جمركيون')}
            </div>
          </div>
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Active / Settled POs', 'أوامر الشراء النشطة والمسوّاة')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-sky-400">
              {stats.active_pos} / {stats.settled_pos}
            </div>
            <div className="text-[11px] theme-muted">
              {t('PostgreSQL end-to-end fulfillment', 'تتبع كامل عبر PostgreSQL')}
            </div>
          </div>
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Awarded PO Volume', 'إجمالي قيمة أوامر الشراء')}
            </div>
            <div className="text-xl font-extrabold font-mono text-violet-400">
              {formatMoney(stats.total_po_value_cents)}
            </div>
            <div className="text-[11px] theme-muted">
              {t('Linked to Proof & Sanad Settlement', 'مرتبط بحزمة الإثباتات والسندات')}
            </div>
          </div>
        </div>

        {/* COMMERCIAL SHIPPER EXPLICIT 3-MODE PUBLISHING SWITCHER (Hidden for ISSUER_NGO & Vendors) */}
        {canUseDirectShipmentMode && !viewerIsVendor && (
          <div className="rounded-2xl border border-amber-500/30 bg-slate-950/90 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>
                    {t(
                      'Choose Your Commercial Publishing Mode',
                      'اختر مسار النشر التجاري المناسب لشحنتك'
                    )}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {t(
                    'Publish a spot/direct load immediately to the open market, collect competitive RFQ quotes, or launch a formal Tender / LTA.',
                    'انشر شحنة مباشرة فوراً في السوق المفتوح، أو اطلب عروض أسعار (RFQ)، أو أطلق مناقصة وعقداً طويل الأجل (LTA).'
                  )}
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-950/50 text-emerald-300 text-[10px] font-mono font-bold">
                {t('GL 1010 ESCROW SEGREGATED', 'عزل ضمان GL 1010')}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setActiveTab('DIRECT_SHIPMENT')}
                className={`rounded-xl border p-3.5 text-start transition-all cursor-pointer ${activeTab === 'DIRECT_SHIPMENT'
                  ? 'border-amber-400 bg-amber-500/15 shadow-sm shadow-amber-500/10'
                  : 'border-amber-500/20 bg-slate-900/70 hover:border-amber-500/50'
                  }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-amber-300 inline-flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5" />
                    <span>{t('Publish Direct Shipment', 'نشر شحنة مباشرة')}</span>
                  </span>
                  {activeTab === 'DIRECT_SHIPMENT' && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-extrabold">
                      {t('ACTIVE', 'نشط')}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  {t(
                    'Instant live load on Open Market & Active Shipments (Sea, Air, Land, Multimodal).',
                    'نشر فوري في الشحنات النشطة والسوق المفتوح (بري، بحري، جوي، متعدد الوسائط).'
                  )}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('REQUISITIONS')}
                className={`rounded-xl border p-3.5 text-start transition-all cursor-pointer ${activeTab === 'REQUISITIONS' || activeTab === 'QUOTES_RFQ'
                  ? 'border-emerald-400 bg-emerald-500/15 shadow-sm shadow-emerald-500/10'
                  : 'border-amber-500/20 bg-slate-900/70 hover:border-emerald-500/50'
                  }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-emerald-300 inline-flex items-center gap-1.5">
                    <ClipboardList className="w-3.5 h-3.5" />
                    <span>{t('Request Quotes (RFQ)', 'طلب عرض سعر')}</span>
                  </span>
                  {(activeTab === 'REQUISITIONS' || activeTab === 'QUOTES_RFQ') && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-extrabold">
                      {t('ACTIVE', 'نشط')}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  {t(
                    'Internal PR approval, carrier rate matching, multi-vendor RFQ quotes & PO award.',
                    'اعتماد داخلي لطلب الشراء، مقارنة أسعار الناقلين، وعروض الموردين وإصدار PO.'
                  )}
                </p>
              </button>

              {onSwitchToTenders ? (
                <button
                  type="button"
                  onClick={onSwitchToTenders}
                  className="rounded-xl border border-amber-500/20 bg-slate-900/70 hover:border-sky-400/60 p-3.5 text-start transition-all cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-sky-300 inline-flex items-center gap-1.5">
                      <Gavel className="w-3.5 h-3.5" />
                      <span>{t('Tender / LTA', 'مناقصة / عقد طويل الأجل')}</span>
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-sky-400" />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {t(
                      'Multi-lot sealed bids, technical/financial envelopes & long-term carrier contracts.',
                      'عطاءات مختومة متعددة المجموعات ومظاريف فنية ومالية وعقود طويلة الأجل.'
                    )}
                  </p>
                </button>
              ) : (
                <Link
                  href={tenantSlug ? `/${tenantSlug}/portal?section=tenders` : '/tenders-portal'}
                  className="rounded-xl border border-amber-500/20 bg-slate-900/70 hover:border-sky-400/60 p-3.5 text-start transition-all block"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-sky-300 inline-flex items-center gap-1.5">
                      <Gavel className="w-3.5 h-3.5" />
                      <span>{t('Tender / LTA', 'مناقصة / عقد طويل الأجل')}</span>
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-sky-400" />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {t(
                      'Multi-lot sealed bids, technical/financial envelopes & long-term carrier contracts.',
                      'عطاءات مختومة متعددة المجموعات ومظاريف فنية ومالية وعقود طويلة الأجل.'
                    )}
                  </p>
                </Link>
              )}
            </div>
          </div>
        )}

        {/* TAB 0: DIRECT COMMERCIAL SHIPMENT PUBLISHER (SHIPPER_COMMERCIAL / 3PL / WH / ADMIN) */}
        {activeTab === 'DIRECT_SHIPMENT' && canUseDirectShipmentMode && !viewerIsVendor && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handlePublishDirectShipment}
              className="lg:col-span-8 rounded-2xl border border-amber-500/30 bg-slate-950/90 p-5 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  {(tenantNameEn || tenantNameAr || isolatedDbName) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      {(tenantNameEn || tenantNameAr) && (
                        <span className="px-2 py-0.5 rounded-md border border-amber-500/35 bg-amber-500/15 text-amber-300 font-bold">
                          {t(tenantNameEn || tenantSlug || '', tenantNameAr || tenantNameEn || tenantSlug || '')}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md border border-slate-700 bg-slate-900 text-slate-300 font-bold">
                        {viewerPersona}
                      </span>
                      {isolatedDbName && (
                        <span
                          className="px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-950/40 text-emerald-300 inline-flex items-center gap-1"
                          dir="ltr"
                        >
                          <Database className="w-3 h-3" />
                          <span>{isolatedDbName}</span>
                        </span>
                      )}
                    </div>
                  )}
                  <h2 className="text-base font-extrabold text-amber-300 flex items-center gap-2">
                    <Send className="w-4 h-4 text-amber-400" />
                    <span>
                      {t(
                        'Publish Direct Shipment — Live Commercial Load Board',
                        'نشر شحنة مباشرة — الطرح الفوري في السوق التجاري والشحنات النشطة'
                      )}
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    {t(
                      'Post cargo directly for verified carriers across Sea, Air, Land, or Multimodal corridors with Global Ports, dynamic unit slots, Incoterms® 2020, and GL 1010 escrow protection.',
                      'اطرح شحنتك مباشرة للناقلين المعتمدين عبر الممرات البرية أو البحرية أو الجوية أو متعددة الوسائط مع الموانئ العالمية، وحدات الكمية المرنة، شروط Incoterms® 2020، وحماية الضمان GL 1010.'
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <div>
                  <label className="font-bold text-slate-200 block mb-1">
                    {t('Cargo Title (Arabic) *', 'وصف الشحنة (عربي) *')}
                  </label>
                  <input
                    ref={directTitleInputRef}
                    required
                    value={directTitleAr}
                    onChange={(e) => setDirectTitleAr(e.target.value)}
                    placeholder={fieldPlaceholders.requisitionTitle}
                    dir="rtl"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900/90 px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-200 block mb-1">
                    {t('Cargo Title (English)', 'وصف الشحنة (إنجليزي)')}
                  </label>
                  <input
                    value={directTitleEn}
                    onChange={(e) => setDirectTitleEn(e.target.value)}
                    placeholder={t(
                      'e.g. 2x40ft HC Construction Steel Aden -> Sanaa',
                      'مثال: 2x40ft HC Commercial Cargo Aden -> Sanaa'
                    )}
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900/90 px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Transport Mode (Sea / Air / Land / Multimodal)', 'وسيلة النقل (بري / بحري / جوي / متعدد الوسائط)')}
                    value={directTransportMode}
                    onChange={(val) => {
                      const nextMode = val as DirectTransportMode;
                      setDirectTransportMode(nextMode);
                      if (nextMode === 'ROAD' || nextMode === 'SEA' || nextMode === 'AIR') {
                        setDirectQuantitySlots(getDefaultQuantitySlotsForTenant(effectiveTenantType, nextMode));
                      }
                    }}
                    allowOther
                    customValue={directCustomTransportMode}
                    onCustomValueChange={setDirectCustomTransportMode}
                    customPlaceholder={t('Specify custom transport mode...', 'أدخل وسيلة نقل مخصصة...')}
                    options={[
                      { value: 'ROAD', label: t('Land Overland Fleet (Trucks · CMR)', 'بري / شاحنات (CMR)') },
                      { value: 'SEA', label: t('Sea Freight / Containers (B/L · FEU)', 'بحري / حاويات وتأجير (B/L · FEU)') },
                      { value: 'AIR', label: t('Air Cargo / Charter (e-AWB · ULD)', 'جوي / شحن وULD (e-AWB)') },
                      { value: 'MULTIMODAL', label: t('Multimodal Door-to-Door (Sea+Land / Air+Land)', 'متعدد الوسائط (بحري+بري / جوي+بري)') },
                    ]}
                  />
                </div>

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Incoterms® 2020', 'شروط التجارة (Incoterms® 2020)')}
                    value={directIncoterm}
                    onChange={(val) => setDirectIncoterm(val)}
                    allowOther
                    customValue={directCustomIncoterm}
                    onCustomValueChange={setDirectCustomIncoterm}
                    customPlaceholder={t('Specify custom Incoterm (e.g. EXW, FCA)...', 'أدخل شرط Incoterm مخصص (مثل EXW، FCA)...')}
                    options={[
                      { value: 'CIF', label: 'CIF — Cost, Insurance & Freight' },
                      { value: 'FOB', label: 'FOB — Free On Board' },
                      { value: 'DPU', label: 'DPU — Delivered at Place Unloaded' },
                      { value: 'DAP', label: 'DAP — Delivered at Place' },
                      { value: 'DDP', label: 'DDP — Delivered Duty Paid' },
                    ]}
                  />
                </div>

                <div>
                  <GlobalPortCombobox
                    value={directOriginPort}
                    onChange={(code, port) => {
                      setDirectOriginPort(code);
                      setDirectOriginLabel(port ? (isAr ? port.name_ar : port.name_en) : code);
                    }}
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Origin Port / Airport / Border (UN/LOCODE · IATA)', 'ميناء / مطار / منفذ الانطلاق العالمي')}
                    compact
                  />
                </div>

                <div>
                  <GlobalPortCombobox
                    value={directDestPort}
                    onChange={(code, port) => {
                      setDirectDestPort(code);
                      setDirectDestLabel(port ? (isAr ? port.name_ar : port.name_en) : code);
                    }}
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Destination Port / Airport / Checkpoint', 'ميناء / مطار / نقطة التسليم العالمية')}
                    compact
                  />
                </div>

                <div className="sm:col-span-2">
                  <DynamicQuantitySlotsField
                    locale={isAr ? 'ar' : 'en'}
                    tenantType={effectiveTenantType}
                    activeMode={
                      directTransportMode === 'SEA' || directTransportMode === 'AIR' || directTransportMode === 'ROAD'
                        ? directTransportMode
                        : undefined
                    }
                    slots={directQuantitySlots}
                    onChange={setDirectQuantitySlots}
                    readOnly={userAccess.isReadOnlyViewer}
                    showEscrow1010Badge
                    compact
                  />
                </div>

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Booking & Dispatch Mode', 'نمط الحجز والطرح')}
                    value={directBookingMode}
                    onChange={(val) => setDirectBookingMode(val as DirectBookingMode)}
                    options={[
                      { value: 'PUBLIC_BID', label: t('Open Market Bidding (Compare Carrier Offers)', 'مزايدة في السوق المفتوح (مقارنة العروض)') },
                      { value: 'MANAGED_RATE', label: t('Fixed Target Rate (Instant Carrier Book)', 'سعر ثابت مستهدف (حجز فوري)') },
                      { value: 'DIRECT_RENTAL', label: t('Direct Charter / Dedicated Unit', 'تأجير مباشر / وحدة مخصصة') },
                    ]}
                  />
                </div>

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Pricing Model', 'نموذج التسعير')}
                    value={directPricingMode}
                    onChange={(val) => setDirectPricingMode(val)}
                    allowOther
                    customValue={directCustomPricingMode}
                    onCustomValueChange={setDirectCustomPricingMode}
                    customPlaceholder={t('Specify custom pricing basis...', 'أدخل نموذج تسعير مخصص...')}
                    options={PRICING_MODE_KEYS.map((pm) => ({
                      value: pm,
                      label: t(TRUCK_PRICING_MODE_LABELS[pm].en, TRUCK_PRICING_MODE_LABELS[pm].ar),
                    }))}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-slate-200 block mb-1">
                      {t('Target Freight Rate', 'السعر المستهدف')}
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={directTargetRateUsd}
                      onChange={(e) => setDirectTargetRateUsd(e.target.value)}
                      dir="ltr"
                      className="w-full rounded-xl border border-amber-500/30 bg-slate-900/90 px-3 py-2 text-xs font-mono text-amber-300 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Currency', 'العملة')}
                      value={directCurrency}
                      onChange={(val) => setDirectCurrency(val as CurrencyCode)}
                      options={CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
                    />
                  </div>
                </div>

                <div>
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={t('Dispatch Urgency', 'أولوية الشحن')}
                    value={directUrgency}
                    onChange={(val) => setDirectUrgency(val as 'STANDARD' | 'URGENT' | 'CRITICAL')}
                    options={[
                      { value: 'STANDARD', label: t('Standard (24–48h Pickup)', 'قياسي (خلال 24–48 ساعة)') },
                      { value: 'URGENT', label: t('Urgent (Priority Dispatch)', 'عاجل (أولوية فورية)') },
                      { value: 'CRITICAL', label: t('Critical / Time-Definite', 'حرج / موعد صارم') },
                    ]}
                  />
                </div>

                <div className="sm:col-span-2 flex flex-wrap items-center gap-4 rounded-xl border border-amber-500/20 bg-slate-900/60 px-3.5 py-2.5">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={directPublicBoard}
                      onChange={(e) => setDirectPublicBoard(e.target.checked)}
                      className="w-4 h-4 accent-amber-500"
                    />
                    <span>
                      {t(
                        'List immediately on Public Exchange (/market) & Carrier Load Board',
                        'إدراج فوري في السوق العام (/market) ولوحة الشحنات للناقلين'
                      )}
                    </span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={directRequiresTemp}
                      onChange={(e) => setDirectRequiresTemp(e.target.checked)}
                      className="w-4 h-4 accent-amber-500"
                    />
                    <span>{t('Cold-Chain / Reefer (°C)', 'سلسلة تبريد (°C)')}</span>
                  </label>
                  {directRequiresTemp && (
                    <input
                      type="number"
                      step="0.5"
                      value={directTargetTempC}
                      onChange={(e) => setDirectTargetTempC(e.target.value)}
                      dir="ltr"
                      className="w-20 rounded-lg border border-amber-500/35 bg-slate-950 px-2 py-1 text-xs font-mono text-sky-300"
                      aria-label={t('Target Temp °C', 'الحرارة المستهدفة °C')}
                    />
                  )}
                </div>
              </div>

              {userAccess.canSubmitOperationsForms ? (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={directPublishing}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {directPublishing
                        ? t('Publishing Direct Shipment...', 'جاري نشر الشحنة المباشرة...')
                        : t('Publish Direct Shipment Now', 'نشر الشحنة المباشرة الآن')}
                    </span>
                  </button>
                  <span className="text-[11px] text-slate-400">
                    {t(
                      'Scoped to your isolated tenant DB and immediately visible in Active Shipments.',
                      'محفوظة في قاعدة بيانات مؤسستك المعزولة وتظهر فوراً في الشحنات النشطة.'
                    )}
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 text-xs text-slate-400 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {t(
                      'Read-only VIEWER role cannot publish shipments. Contact your tenant admin for operational permissions.',
                      'دور المشاهد للقراءة فقط لا يسمح بنشر الشحنات. تواصل مع مدير المؤسسة لتفعيل الصلاحيات التشغيلية.'
                    )}
                  </span>
                </div>
              )}
            </form>

            {/* Right Column: Live GL 1010 Escrow Preview + Instant Published Card */}
            <div className="lg:col-span-4 space-y-4">
              <div className="rounded-2xl border border-emerald-500/30 bg-slate-950/90 p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>{t('GL 1010 Escrow Funding Preview', 'معاينة تمويل الضمان (GL 1010)')}</span>
                  </h3>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-bold">
                    1010 TRUST
                  </span>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-800">
                    <span className="text-slate-400">{t('Escrow Deposit (GL 1010)', 'إيداع الضمان المحمي (GL 1010)')}</span>
                    <span className="font-mono font-extrabold text-amber-300" dir="ltr">
                      {formatMoney(directEscrowPreview.escrowDepositCents)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-800">
                    <span className="text-slate-400">
                      {t(`Platform Fee (${directEscrowPreview.feePct}%)`, `عمولة المنصة (${directEscrowPreview.feePct}%)`)}
                    </span>
                    <span className="font-mono font-bold text-slate-200" dir="ltr">
                      {formatMoney(directEscrowPreview.platformFeeCents)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-400">{t('Net Carrier Payout on ePOD', 'صافي مستحق الناقل عند ePOD')}</span>
                    <span className="font-mono font-extrabold text-emerald-400" dir="ltr">
                      {formatMoney(directEscrowPreview.carrierNetCents)}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-amber-500/20 bg-slate-900/80 p-3 text-[11px] text-slate-300 space-y-1">
                  <div className="font-bold text-amber-300">
                    {t('Strict US GAAP Account Segregation', 'فصل محاسبي صارم (US GAAP)')}
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    {t(
                      'Shipper escrow deposits are ring-fenced in GL 1010 (Escrow Trust) separate from GL 1000 (Operating Cash) and released strictly upon verified ePOD & official سند voucher.',
                      'تُحفظ ودائع الضمان في حساب GL 1010 (أمانات الضمان) بشكل مستقل عن GL 1000 (النقد التشغيلي) ولا تُصرف إلا بعد تأكيد التسليم ePOD والسند الرسمي.'
                    )}
                  </p>
                </div>
              </div>

              {lastPublishedShipment && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-amber-300 inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>{t('Published Live!', 'تم النشر بنجاح!')}</span>
                    </span>
                    <span className="font-mono text-[11px] font-bold text-emerald-300" dir="ltr">
                      {lastPublishedShipment.ref}
                    </span>
                  </div>
                  <div className="text-xs text-slate-200 font-bold">
                    {t(lastPublishedShipment.titleEn, lastPublishedShipment.titleAr)}
                  </div>
                  <div className="text-[11px] text-slate-300">
                    {t(lastPublishedShipment.route, lastPublishedShipment.routeAr || lastPublishedShipment.route)}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Link
                      href={`/shipments/${lastPublishedShipment.id}`}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1"
                    >
                      <span>{t('Open Shipment & Bids', 'فتح الشحنة والعروض')}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link
                      href="/market"
                      className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-slate-950/70 text-amber-300 font-bold text-xs inline-flex items-center gap-1 hover:bg-amber-500/15"
                    >
                      <span>{t('View on Market', 'عرض في السوق')}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 1: REQUISITIONS (PR) & LIVE 9-MODEL RATE MATCHING */}
        {activeTab === 'REQUISITIONS' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Create PR Form */}
            {!viewerIsVendor && viewerCanCreatePr && (
              <form
                onSubmit={handleCreatePr}
                className="lg:col-span-7 lightable-card rounded-2xl border border-amber-500/25 bg-slate-950/75 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    {(tenantNameEn || tenantNameAr || isolatedDbName) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                        {(tenantNameEn || tenantNameAr) && (
                          <span className="px-2 py-0.5 rounded-md border border-amber-500/35 bg-amber-500/15 text-amber-300 font-bold">
                            {t(tenantNameEn || tenantSlug || '', tenantNameAr || tenantNameEn || tenantSlug || '')}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md border border-slate-700 bg-slate-900 text-slate-300 font-bold">
                          {viewerPersona}
                        </span>
                        {isolatedDbName && (
                          <span className="px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-950/40 text-emerald-300 inline-flex items-center gap-1" dir="ltr">
                            <Database className="w-3 h-3" />
                            <span>{isolatedDbName}</span>
                          </span>
                        )}
                      </div>
                    )}
                    <h2 className="text-sm font-extrabold flex items-center gap-2 text-amber-300">
                      <PlusCircle className="w-4 h-4 text-amber-400" />
                      {isNgoIssuer
                        ? t(
                          'Create Relief Requisition (PR) — Global Ports, 49.2 CBM/FEU & Incoterms 2020',
                          'إنشاء طلب إغاثة / نقل (PR) — الموانئ العالمية، معامل 49.2 CBM/FEU وIncoterms 2020'
                        )
                        : t(
                          'Create Procurement Requisition (PR) — Pricing & Incoterms 2020',
                          'إنشاء طلب شراء / شحن (PR) — محرك التسعير المتقدم وIncoterms 2020'
                        )}
                    </h2>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold block mb-1">
                      {t('Requisition Title *', 'عنوان طلب الشراء / الشحن *')}
                    </label>
                    <input
                      required
                      value={prTitle}
                      onChange={(e) => setPrTitle(e.target.value)}
                      placeholder={fieldPlaceholders.requisitionTitle}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Procurement Category', 'تصنيف المشتريات')}
                      value={prCategory}
                      onChange={(val) => setPrCategory(val as ProcurementCategory)}
                      allowOther
                      customValue={prOtherDetail.category || ''}
                      onCustomValueChange={(v) => setOtherField('category', v)}
                      customPlaceholder={t('Specify custom procurement category...', 'أدخل تصنيف مشتريات مخصص...')}
                      options={availableCategories.map((ck) => ({
                        value: ck,
                        label: t(PROCUREMENT_CATEGORY_LABELS[ck].en, PROCUREMENT_CATEGORY_LABELS[ck].ar),
                      }))}
                    />
                  </div>
                  <div>
                    {allowedModalities.length <= 1 ? (
                      <div className="space-y-1">
                        <span className="block text-xs font-bold text-slate-300">
                          {t('Transport Modality', 'وسيلة النقل')}
                        </span>
                        <div className="w-full rounded-xl border border-amber-500/35 bg-slate-950 px-3 py-2 text-xs font-extrabold text-amber-300 flex items-center justify-between">
                          <span>{effectivePrModality}</span>
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                        </div>
                      </div>
                    ) : (
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Transport Modality (Sea / Air / Road)', 'وسيلة النقل (بحري / جوي / بري)')}
                        value={prModality}
                        onChange={(val) => setPrModality(val as TransportModalityCode)}
                        allowOther
                        customValue={prOtherDetail.modality || ''}
                        onCustomValueChange={(v) => setOtherField('modality', v)}
                        customPlaceholder={t('Specify custom modality (e.g. Barge, Multimodal)...', 'أدخل وسيلة نقل مخصصة...')}
                        options={allowedModalities.map((m) => ({
                          value: m,
                          label:
                            m === 'SEA'
                              ? t('Sea Freight / Vessel Charter (B/L · FEU)', 'شحن بحري / استئجار سفينة (B/L · FEU)')
                              : m === 'AIR'
                                ? t('Air Cargo / Charter (e-AWB · ULD)', 'شحن جوي / استئجار طائرة (e-AWB · ULD)')
                                : t('Road Overland Fleet (Trucks · CMR)', 'نقل بري بالشاحنات (CMR)'),
                        }))}
                      />
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold block mb-1">
                      {isNgoIssuer
                        ? t('COTO / Donor Grant / SO / PO Reference', 'مرجع COTO / المنحة / أمر البيع / أمر الشراء')
                        : t('Cost Center / PO / Contract Reference', 'مركز التكلفة / أمر الشراء / رقم العقد')}
                    </label>
                    <input
                      value={prCostCenter}
                      onChange={(e) => setPrCostCenter(e.target.value)}
                      placeholder={fieldPlaceholders.referenceId}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <GlobalPortCombobox
                      value={prOriginHub}
                      onChange={(code, port) => {
                        setPrOriginHub(code);
                        if (port) setPrOriginLabel(isAr ? port.name_ar : port.name_en);
                      }}
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Origin Port / Airport / Border (UN/LOCODE · IATA)', 'ميناء / مطار / منفذ الانطلاق العالمي')}
                      compact
                    />
                  </div>
                  <div>
                    <GlobalPortCombobox
                      value={prDestHub}
                      onChange={(code, port) => {
                        setPrDestHub(code);
                        if (port) setPrDestLabel(isAr ? port.name_ar : port.name_en);
                      }}
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Destination Port / Airport / Checkpoint', 'ميناء / مطار / نقطة التسليم العالمية')}
                      compact
                    />
                  </div>
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Pricing Basis', 'أساس التسعير')}
                      value={prPricingBasis}
                      onChange={(val) => {
                        const next = val as PricingBasisMode;
                        setPrPricingBasis(next);
                        if (val !== 'OTHER') {
                          setPrCharterTerms((prev) => ({ ...prev, pricing_basis: next }));
                        }
                      }}
                      allowOther
                      customValue={prOtherDetail.pricing_basis || ''}
                      onCustomValueChange={(v) => setOtherField('pricing_basis', v)}
                      customPlaceholder={t('Specify custom pricing basis...', 'أدخل أساس تسعير مخصص...')}
                      options={PRICING_BASIS_KEYS.filter((pb) =>
                        capability.showsSeaVesselBlControls ? true : pb !== 'PER_FEU_INDICATIVE'
                      ).map((pb) => ({
                        value: pb,
                        label: isAr ? PRICING_BASIS_LABELS[pb].ar : PRICING_BASIS_LABELS[pb].en,
                      }))}
                    />
                  </div>
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Commercial / Corridor Rate Model', 'نموذج تسعير الممر')}
                      value={prPricingMode}
                      onChange={(val) => setPrPricingMode(val as TruckPricingMode)}
                      allowOther
                      customValue={prOtherDetail.pricing_mode || ''}
                      onCustomValueChange={(v) => setOtherField('pricing_mode', v)}
                      customPlaceholder={t('Specify custom rate model...', 'أدخل نموذج تسعير مخصص...')}
                      options={PRICING_MODE_KEYS.map((pm) => ({
                        value: pm,
                        label: t(TRUCK_PRICING_MODE_LABELS[pm].en, TRUCK_PRICING_MODE_LABELS[pm].ar),
                      }))}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Unit / Target Rate', 'السعر المستهدف')}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={prUnitRateUsd}
                        onChange={(e) => setPrUnitRateUsd(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Currency', 'العملة')}
                        value={prCurrency}
                        onChange={(val) => setPrCurrency(val as CurrencyCode)}
                        options={CURRENCY_CODES.map((cc) => ({ value: cc, label: cc }))}
                      />
                    </div>
                  </div>
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Incoterms 2020', 'شروط التجارة (Incoterms 2020)')}
                      value={prIncoterm}
                      onChange={(val) => setPrIncoterm(val as Incoterm2020Code)}
                      allowOther
                      customValue={prOtherDetail.incoterm || ''}
                      onCustomValueChange={(v) => setOtherField('incoterm', v)}
                      customPlaceholder={t('Specify custom Incoterm (e.g. EXW, FCA)...', 'أدخل شرط Incoterm مخصص (مثل EXW، FCA)...')}
                      options={INCOTERMS_2020.map((ic) => ({ value: ic, label: ic }))}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <DynamicQuantitySlotsField
                      locale={isAr ? 'ar' : 'en'}
                      tenantType={effectiveTenantType}
                      activeMode={effectivePrModality}
                      slots={prQuantitySlots}
                      onChange={setPrQuantitySlots}
                      cbmPerFeuRatio={prCharterTerms.cbm_per_feu_ratio}
                      readOnly={userAccess.isReadOnlyViewer}
                      showEscrow1010Badge
                      compact
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Needed By Date', 'تاريخ التسليم المطلوب')}
                    </label>
                    <input
                      type="date"
                      value={prNeededBy}
                      onChange={(e) => setPrNeededBy(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Initial Stage', 'الحالة الأولية')}
                      value={prInitialStage}
                      onChange={(val) =>
                        setPrInitialStage(val as 'DRAFT' | 'PENDING_APPROVAL' | 'OTHER')
                      }
                      allowOther
                      customValue={prOtherDetail.initial_stage || ''}
                      onCustomValueChange={(v) => setOtherField('initial_stage', v)}
                      customPlaceholder={t('Specify custom status/workflow note...', 'أدخل حالة أو ملاحظة مخصصة...')}
                      options={[
                        {
                          value: 'PENDING_APPROVAL',
                          label: t('Submit for Approval', 'إرسال للاعتماد'),
                        },
                        {
                          value: 'DRAFT',
                          label: t('Save as Draft', 'حفظ كمسودة'),
                        },
                      ]}
                    />
                  </div>
                </div>

                {/* Phase 12 Handover, War-Risk, Stevedoring & Cold-Chain / Pharma Compliance Slots */}
                <div className="rounded-xl border border-amber-500/25 bg-slate-950/90 p-3.5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-amber-300 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                      {t(
                        'Incoterms 2020 Handover, Charter Cover & Pharma/Cold-Chain Slots',
                        'تسليم Incoterms 2020 وتغطية الاستئجار ووثائق الأدوية/التبريد'
                      )}
                    </span>
                    {capability.showsSeaVesselBlControls && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-amber-500/35 bg-amber-500/15 text-amber-300 font-bold">
                        LOCKED {prCharterTerms.cbm_per_feu_ratio} CBM/FEU · {indicativeFeus} FEU
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Handover Liability Point', 'نقطة انتقال المسؤولية')}
                      value={prCharterTerms.handover_point}
                      onChange={(val) =>
                        setPrCharterTerms((prev) => ({
                          ...prev,
                          handover_point: val as HandoverPointType,
                        }))
                      }
                      allowOther
                      customValue={prOtherDetail.handover_point || ''}
                      onCustomValueChange={(v) => setOtherField('handover_point', v)}
                      customPlaceholder={t('Specify custom handover point...', 'أدخل نقطة تسليم مخصصة...')}
                      options={HANDOVER_POINT_KEYS.filter((hp) =>
                        capability.showsSeaVesselBlControls ? true : hp !== 'QUAYSIDE_TALLY_SIGNED'
                      ).map((hp) => ({
                        value: hp,
                        label: isAr ? HANDOVER_POINT_LABELS[hp].ar : HANDOVER_POINT_LABELS[hp].en,
                      }))}
                    />
                    <div className="flex flex-wrap items-center gap-3 pt-4">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-200 font-semibold">
                        <input
                          type="checkbox"
                          checked={prCharterTerms.war_risk_insurance_included}
                          onChange={(e) =>
                            setPrCharterTerms((prev) => ({
                              ...prev,
                              war_risk_insurance_included: e.target.checked,
                            }))
                          }
                        />
                        <span>{t('War-Risk Insurance', 'تأمين مخاطر الحرب')}</span>
                      </label>
                      {capability.showsSeaVesselBlControls && (
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-200 font-semibold">
                          <input
                            type="checkbox"
                            checked={prCharterTerms.stevedoring_shunting_included}
                            onChange={(e) =>
                              setPrCharterTerms((prev) => ({
                                ...prev,
                                stevedoring_shunting_included: e.target.checked,
                              }))
                            }
                          />
                          <span>{t('Stevedoring & Shunting', 'التفريغ والمناولة')}</span>
                        </label>
                      )}
                      {capability.showsWarehouseBinSledControls && (
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-300 font-semibold">
                          <input
                            type="checkbox"
                            checked={prRequireSledQuarantine}
                            onChange={(e) => setPrRequireSledQuarantine(e.target.checked)}
                          />
                          <span>{t('SLED / Batch Quarantine Gate', 'بوابة حجر صلاحية SLED')}</span>
                        </label>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold text-slate-400 block">
                      {t(
                        'Required Compliance & Pharma Dossier Slots (COO · COA/COC · COPP · Pre-Advice · Tally)',
                        'وثائق الامتثال والأدوية المطلوبة (COO · COA/COC · COPP · إشعار مسبق · محضر الفرز)'
                      )}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {PHARMA_COMPLIANCE_DOC_SLOTS.map((slot) => {
                        const active = prRequiredPharmaDocs.includes(slot);
                        return (
                          <button
                            key={slot}
                            type="button"
                            onClick={() =>
                              setPrRequiredPharmaDocs((prev) =>
                                prev.includes(slot)
                                  ? prev.filter((x) => x !== slot)
                                  : [...prev, slot]
                              )
                            }
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${active
                              ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                              : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-amber-500/40'
                              }`}
                          >
                            {isAr
                              ? PHASE12_TENDER_DOC_LABELS[slot].ar
                              : PHASE12_TENDER_DOC_LABELS[slot].en}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Inline FM-Sheet & Multi-Line Rate Card Builder Toggle */}
                <div className="rounded-xl border border-amber-500/25 bg-slate-950/80 p-3 space-y-3">
                  <button
                    type="button"
                    onClick={() => setShowPrManifestBuilder((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 text-xs font-extrabold text-amber-300 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-amber-400" />
                      {t(
                        `Attach FM-Sheet Manifest & .xlsx Rate Card (${prCargoLines.length} cargo / ${prPricingLines.length} rate lines)`,
                        `إرفاق منافيست FM-Sheet وبطاقة الأسعار .xlsx (${prCargoLines.length} صنف / ${prPricingLines.length} بند)`
                      )}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {showPrManifestBuilder ? t('Hide ▲', 'إخفاء ▲') : t('Expand ▼', 'توسيع ▼')}
                    </span>
                  </button>
                  {showPrManifestBuilder && (
                    <ManifestAndRateCardBuilder
                      locale={isAr ? 'ar' : 'en'}
                      tenantType={capability.canonicalType}
                      activeMode={effectivePrModality}
                      isUnNgoZeroFee={isNgoIssuer}
                      equipmentUnits={prEquipmentUnits}
                      onEquipmentUnitsChange={setPrEquipmentUnits}
                      cargoLines={prCargoLines}
                      onCargoLinesChange={(lines) => setPrCargoLines(lines)}
                      pricingLines={prPricingLines}
                      onPricingLinesChange={setPrPricingLines}
                      charterTerms={prCharterTerms}
                      onCharterTermsChange={setPrCharterTerms}
                      showStickyCalculator
                    />
                  )}
                </div>

                {/* Live Calculated Budget Bar */}
                <div className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-950/35 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-emerald-400">
                      {t('Live Estimated PR Budget', 'الميزانية التقديرية الحية لطلب الشراء')} (
                      {effectivePrModality === 'ROAD'
                        ? `~${estimatedRoadKm} km`
                        : `${effectivePrModality} · ${prIncoterm}`}
                      )
                    </div>
                    <div className="text-[11px] theme-muted">
                      {isAr ? livePrEstimate.breakdownAr : livePrEstimate.breakdownEn}
                    </div>
                  </div>
                  <div className="text-lg font-extrabold font-mono text-emerald-300">
                    {formatMoney(livePrEstimate.totalUsdCents || Math.round((Number(prUnitRateUsd) || 0) * 100))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? t('Creating PR...', 'جاري إنشاء طلب الشراء...')
                    : isNgoIssuer
                      ? t('Create Relief Requisition (PR)', 'إنشاء طلب الإغاثة والشحن (PR)')
                      : t('Create Procurement Requisition (PR)', 'إنشاء طلب الشراء (PR)')}
                </button>
              </form>
            )}

            {/* Modality-Gated Live Corridor Matcher (NEVER suggests Fuso/land trucks for Sea or Air Charter PRs) */}
            {!viewerIsVendor && (
              <div className="lg:col-span-5 lightable-card rounded-2xl border border-amber-500/25 bg-slate-950/75 p-5 space-y-3.5">
                <h3 className="text-sm font-extrabold flex items-center gap-2 text-amber-400">
                  {effectivePrModality === 'SEA' ? (
                    <Anchor className="w-4 h-4" />
                  ) : effectivePrModality === 'AIR' ? (
                    <Plane className="w-4 h-4" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  {effectivePrModality === 'SEA'
                    ? t('Ocean Vessel & FEU Charter Matcher', 'مطابقة السفن والحاويات البحرية (FEU)')
                    : effectivePrModality === 'AIR'
                      ? t('Air Cargo & ULD Charter Matcher', 'مطابقة الشحن الجوي ووحدات ULD')
                      : t(
                        'Live Road Corridor Fleet Matcher',
                        'مطابقة الشاحنات والأسعار الحية على الممر البري'
                      )}
                </h3>
                {effectivePrModality === 'SEA' ? (
                  <div className="rounded-xl border border-amber-500/30 bg-slate-900/80 p-4 space-y-2 text-xs">
                    <div className="font-bold text-amber-300">
                      {t(
                        `Sea Charter Mode Active · ${indicativeFeus} Indicative FEU (Locked ${prCharterTerms.cbm_per_feu_ratio} CBM/FEU)`,
                        `وضع الاستئجار البحري نشط · ${indicativeFeus} حاوية قياسية FEU (معامل مقفل ${prCharterTerms.cbm_per_feu_ratio} م³/FEU)`
                      )}
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      {t(
                        'Land-truck suggestions are suppressed for Ocean/Vessel PRs. Publish this PR to Sealed Tenders to invite verified SEA_CARRIER_LINE & 3PL vessel bids with Quayside Outturn Tally.',
                        'يتم إخفاء مقترحات الشاحنات البرية تلقائياً لطلبات الشحن البحري. انشر الطلب في المناقصات المختومة لاستقبال عروض الخطوط الملاحية مع محضر فرز الرصيف.'
                      )}
                    </p>
                  </div>
                ) : effectivePrModality === 'AIR' ? (
                  <div className="rounded-xl border border-sky-500/30 bg-slate-900/80 p-4 space-y-2 text-xs">
                    <div className="font-bold text-sky-300">
                      {t(
                        `Air Cargo Charter Active · ${prVolumeCbm || 0} CBM / ${prWeightMt || 0} MT · ${prIncoterm}`,
                        `وضع الشحن الجوي نشط · ${prVolumeCbm || 0} م³ / ${prWeightMt || 0} طن · ${prIncoterm}`
                      )}
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      {t(
                        'Land-truck suggestions are suppressed for Air Cargo PRs. Route this PR to verified AIR_CARRIER_CARGO & GSA carriers supporting IATA e-AWB and cold-chain ULDs.',
                        'يتم إخفاء مقترحات الشاحنات البرية تلقائياً لطلبات الشحن الجوي. وجّه الطلب إلى ناقلي الشحن الجوي الموثقين ببوالص e-AWB ووحدات التبريد ULD.'
                      )}
                    </p>
                  </div>
                ) : (
                  <>
                    <p className="text-xs theme-muted">
                      {t(
                        'Real-time `matchTrucksToShipment` benchmark against active verified road carriers for your PR weight, pallets, and corridor distance.',
                        'مقارنة فورية لأسعار ناقلي النقل البري الموثقين بناءً على الوزن والطبليات ومسافة الممر.'
                      )}
                    </p>
                    {matchedFleet.length === 0 ? (
                      <div className="text-xs theme-muted py-6 text-center border border-dashed border-[var(--border-subtle)] rounded-xl">
                        {t('No live registered road trucks matched this corridor yet.', 'لا توجد شاحنات نقل بري مسجلة ومطابقة لهذا الممر حالياً.')}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {matchedFleet.map(({ truck, match }) => (
                          <div
                            key={truck.id}
                            className="p-3 rounded-xl border border-[var(--border-subtle)] space-y-1 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold flex items-center gap-1.5">
                                <Truck className="w-3.5 h-3.5 text-amber-400" />
                                {truck.model} ({truck.plate})
                              </span>
                              <span className="font-mono font-extrabold text-emerald-400">
                                {formatMoney(match.estimatedTotalUsdCents)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] theme-muted">
                              <span>
                                {isAr ? truck.carrier_name_ar || truck.carrier_name_en : truck.carrier_name_en} ·{' '}
                                {formatTruckPrimaryPrice(truck, formatMoney, isAr).headline}
                              </span>
                              <span className="font-mono text-amber-400">
                                {match.matchScore}% {t('Match', 'تطابق')}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Requisitions List */}
            <div className="lg:col-span-12 lightable-card rounded-2xl p-5 space-y-3.5">
              <h3 className="text-sm font-extrabold">
                {t('Procurement Requisitions Queue', 'قائمة طلبات الشراء (PR)')} ({requisitions.length})
              </h3>
              {requisitions.length === 0 ? (
                <div className="text-xs theme-muted py-6 text-center">
                  {t('No procurement requisitions yet. Create your first PR above.', 'لا توجد طلبات شراء بعد.')}
                </div>
              ) : (
                <div className="space-y-3">
                  {requisitions.map((pr) => (
                    <div
                      key={pr.id}
                      className="p-4 rounded-xl border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-emerald-400">
                            {pr.pr_number}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${APPROVAL_BADGE[pr.approval_stage]
                              }`}
                          >
                            {t(
                              PROCUREMENT_APPROVAL_LABELS[pr.approval_stage].en,
                              PROCUREMENT_APPROVAL_LABELS[pr.approval_stage].ar
                            )}
                          </span>
                          <span className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] text-[10px] font-mono">
                            {pr.pricing_mode}
                          </span>
                        </div>
                        <div className="font-bold text-sm">{pr.title}</div>
                        <div className="text-xs theme-muted flex flex-wrap gap-3">
                          <span>
                            {pr.origin} → {pr.destination}
                          </span>
                          <span>
                            {Array.isArray(pr.quantity_slots) && pr.quantity_slots.length > 0
                              ? (() => {
                                const m = deriveLegacyMetricsFromQuantitySlots(pr.quantity_slots);
                                return isAr ? m.summary_ar : m.summary_en;
                              })()
                              : `${pr.weight_mt} MT · ${pr.pallet_count} ${t('Pallets', 'طبلية')} · ${pr.volume_cbm} CBM`}
                          </span>
                          {pr.donor_or_cost_center && (
                            <span className="font-mono">{pr.donor_or_cost_center}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-end me-2">
                          <div className="font-mono font-extrabold text-sm">
                            {formatMoney(pr.estimated_budget_cents)}
                          </div>
                          <div className="text-[10px] theme-muted">
                            {t('Due', 'الموعد')}: {pr.needed_by_date}
                          </div>
                        </div>
                        {viewerCanApprove &&
                          (pr.approval_stage === 'DRAFT' ||
                            pr.approval_stage === 'PENDING_APPROVAL') && (
                            <>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleApprovePr(pr.id, 'APPROVED')}
                                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                              >
                                {t('Approve for RFQ', 'اعتماد للـ RFQ')}
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleApprovePr(pr.id, 'REJECTED')}
                                className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-bold cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        {pr.approval_stage === 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuotePrId(pr.id);
                              setQuotePricingMode(pr.pricing_mode);
                              setActiveTab('QUOTES_RFQ');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold cursor-pointer"
                          >
                            {t('Compare / Submit Quotes', 'مقارنة / تقديم عروض')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: RFQ QUOTES & PO / LTA AWARD */}
        {activeTab === 'QUOTES_RFQ' && (
          <div className="space-y-5">
            {viewerIsVendor && (
              <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-extrabold text-emerald-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      {t(
                        'Carrier & Vendor RFQ Desk — Quote on Approved Shipper / UN-NGO Requisitions',
                        'مكتب عروض الناقلين والموردين — قدّم عروضك على طلبات الشراء المعتمدة'
                      )}
                    </span>
                  </div>
                  <p className="text-xs theme-muted max-w-3xl">
                    {t(
                      'Buyer PR creation, approval, and PO issuance belong to Shipper, Warehouse, and UN/NGO accounts. Here you can submit quotes on approved RFQs and manage your awarded transport orders.',
                      'إنشاء واعتماد طلبات الشراء (PR) وإصدار أوامر الشراء (PO) مخصصة لحسابات الشاحنين والمستودعات والمنظمات. يمكنك هنا تقديم عروض أسعار على طلبات العروض المعتمدة ومتابعة أوامر النقل المسندة إليك.'
                    )}
                  </p>
                </div>
                {isFreeTier && (
                  <Link
                    href="/account"
                    prefetch={false}
                    className="px-3.5 py-2 rounded-xl border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t('Upgrade Fleet Plan', 'ترقية باقة الأسطول')}</span>
                  </Link>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={handleSubmitQuote}
                className="lg:col-span-5 lightable-card rounded-2xl p-5 space-y-4"
              >
                <h3 className="text-sm font-extrabold flex items-center gap-2 text-amber-400">
                  <Gavel className="w-4 h-4" />
                  {t('Submit / Record Supplier Quote', 'تقديم / تسجيل عرض مورد أو ناقل')}
                </h3>
                <div className="space-y-3">
                  <div>
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      label={t('Target Requisition (PR) *', 'طلب الشراء المستهدف *')}
                      value={quotePrId}
                      onChange={(val) => setQuotePrId(val)}
                      placeholder={t('-- Select PR --', '-- اختر طلب شراء --')}
                      options={requisitions
                        .filter((r) => r.approval_stage !== 'REJECTED')
                        .map((r) => ({
                          value: r.id,
                          label: `${r.pr_number} (${r.approval_stage}) — ${r.title}`,
                        }))}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Vendor / Carrier / Broker Name *', 'اسم الناقل / المورد / المخلص *')}
                    </label>
                    <input
                      required
                      value={quoteVendorName}
                      onChange={(e) => setQuoteVendorName(e.target.value)}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Vendor Role', 'صفة المورد')}
                        value={quoteVendorRole}
                        onChange={(val) => setQuoteVendorRole(val as ProcurementVendorRole)}
                        allowOther
                        customPlaceholder={t('Specify custom vendor role...', 'أدخل صفة مورد مخصصة...')}
                        options={VENDOR_ROLE_KEYS.map((vr) => ({
                          value: vr,
                          label: t(
                            PROCUREMENT_VENDOR_ROLE_LABELS[vr].en,
                            PROCUREMENT_VENDOR_ROLE_LABELS[vr].ar
                          ),
                        }))}
                      />
                    </div>
                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Pricing Mode', 'نموذج التسعير')}
                        value={quotePricingMode}
                        onChange={(val) => setQuotePricingMode(val as TruckPricingMode)}
                        allowOther
                        customPlaceholder={t('Specify custom pricing mode...', 'أدخل نموذج تسعير مخصص...')}
                        options={PRICING_MODE_KEYS.map((pm) => ({
                          value: pm,
                          label: t(TRUCK_PRICING_MODE_LABELS[pm].en, TRUCK_PRICING_MODE_LABELS[pm].ar),
                        }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Quoted Total (USD) *', 'قيمة العرض (دولار) *')}
                      </label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="1"
                        value={quoteAmountUsd}
                        onChange={(e) => setQuoteAmountUsd(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('24h Standby Rate ($)', 'رسوم المبيت/24 ساعة ($)')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={quoteStandby24hUsd}
                        onChange={(e) => setQuoteStandby24hUsd(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Transit Days', 'أيام النقل')}
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={quoteTransitDays}
                        onChange={(e) => setQuoteTransitDays(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <label className="flex items-center gap-2 pt-5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={quoteComplianceVerified}
                        onChange={(e) => setQuoteComplianceVerified(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span className="font-semibold">
                        {t('KYC & Compliance Verified', 'موثق ومطابق')}
                      </span>
                    </label>
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Commercial Terms / Notes', 'الشروط والملاحظات')}
                    </label>
                    <input
                      value={quoteNotes}
                      onChange={(e) => setQuoteNotes(e.target.value)}
                      placeholder={t('Includes GPS telemetry & border standby grace 12h', 'يشمل تتبع GPS وفترة سماح 12 ساعة')}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
                >
                  {saving ? t('Submitting...', 'جاري الحفظ...') : t('Submit RFQ Quote', 'حفظ عرض السعر')}
                </button>
              </form>

              {/* Quote Comparison & Award */}
              <div className="lg:col-span-7 lightable-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold flex items-center gap-2">
                    <Award className="w-4 h-4 text-emerald-400" />
                    {t('RFQ Bid Comparison & PO Award', 'مقارنة العروض وإصدار أمر الشراء (PO)')}
                  </h3>
                  {viewerCanApprove && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoPublishShipment}
                          onChange={(e) => setAutoPublishShipment(e.target.checked)}
                          className="accent-emerald-500"
                        />
                        <span>{t('Auto-Link Shipment', 'ربط شحنة تلقائياً')}</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoInitCustoms}
                          onChange={(e) => setAutoInitCustoms(e.target.checked)}
                          className="accent-violet-500"
                        />
                        <span>{t('Auto-Open Customs File', 'فتح ملف جمركي تلقائياً')}</span>
                      </label>
                    </div>
                  )}
                </div>

                {quotes.length === 0 ? (
                  <div className="text-xs theme-muted py-8 text-center">
                    {t('No supplier quotes submitted yet.', 'لا توجد عروض أسعار مسجلة حتى الآن.')}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {quotes.map((qt) => {
                      const parentPr = requisitions.find((r) => r.id === qt.pr_id);
                      return (
                        <div
                          key={qt.id}
                          className="p-4 rounded-xl border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm">{qt.vendor_name}</span>
                              <span className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] text-[10px] font-mono">
                                {t(
                                  PROCUREMENT_VENDOR_ROLE_LABELS[qt.vendor_role].en,
                                  PROCUREMENT_VENDOR_ROLE_LABELS[qt.vendor_role].ar
                                )}
                              </span>
                              {qt.compliance_verified && (
                                <span className="px-2 py-0.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-[10px] font-bold inline-flex items-center gap-1">
                                  <ShieldCheck className="w-3 h-3" />
                                  {t('Verified', 'موثق')}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-400 text-[10px] font-bold">
                                {t(
                                  PROCUREMENT_QUOTE_STATUS_LABELS[qt.status].en,
                                  PROCUREMENT_QUOTE_STATUS_LABELS[qt.status].ar
                                )}
                              </span>
                            </div>
                            <div className="text-xs theme-muted">
                              {parentPr ? `${parentPr.pr_number} · ${parentPr.title}` : qt.pr_id}
                            </div>
                            <div className="text-[11px] theme-muted flex flex-wrap gap-3 font-mono">
                              <span>{qt.pricing_mode}</span>
                              <span>
                                {t('24h Standby:', 'مبيت 24س:')} {formatMoney(qt.standby_24h_cents)}
                              </span>
                              <span>
                                {qt.transit_days} {t('days transit', 'أيام نقل')}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="font-mono text-base font-extrabold text-emerald-400">
                              {formatMoney(qt.quoted_amount_cents)}
                            </div>
                            {viewerCanApprove &&
                              qt.status !== 'AWARDED' &&
                              qt.status !== 'REJECTED' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleAwardQuote(qt.id)}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                                >
                                  {t('Award PO', 'ترسية وإصدار PO')}
                                </button>
                              )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: END-TO-END SUPPLY CHAIN FULFILLMENT (PO -> CUSTOMS -> TRANSIT -> GRN -> PROOF/SANAD -> SETTLED) */}
        {activeTab === 'FULFILLMENT' && (
          <div className="space-y-5">
            {orders.length === 0 ? (
              <div className="lightable-card rounded-2xl p-10 text-center space-y-2">
                <PackageCheck className="w-10 h-10 text-emerald-400 mx-auto" />
                <div className="font-bold text-sm">
                  {t('No Purchase / Transport Orders issued yet.', 'لم يتم إصدار أوامر شراء أو نقل بعد.')}
                </div>
                <p className="text-xs theme-muted">
                  {t(
                    'Award a supplier or carrier quote in the RFQ tab to launch an end-to-end PO linked to shipment tracking, customs clearance, GRN, and Sanad settlement.',
                    'قم بترسية عرض سعر من تبويب العروض لإصدار أمر شراء متصل بالتتبع والتخليص الجمركي والاستلام والسندات.'
                  )}
                </p>
              </div>
            ) : (
              <>
                {/* PO Selector + Summary */}
                <div className="lightable-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-bold text-emerald-400">
                        {selectedPo?.po_number} · {selectedPo?.origin} → {selectedPo?.destination}
                      </div>
                      <h2 className="text-lg font-extrabold">
                        {selectedPo?.vendor_name} — {formatMoney(selectedPo?.total_amount_cents || 0)}
                      </h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={selectedPo?.id || ''}
                        onChange={(e) => setSelectedPoId(e.target.value)}
                        className="theme-input rounded-xl px-3 py-1.5 text-xs font-mono"
                      >
                        {orders.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.po_number} ({o.supply_chain_stage})
                          </option>
                        ))}
                      </select>
                      {selectedPo?.linked_shipment && (
                        <button
                          type="button"
                          onClick={() => setExpenseModalShipment(selectedPo.linked_shipment || null)}
                          className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          <span>{t('Proof Bundle & Sanad', 'الإثباتات والسندات')}</span>
                        </button>
                      )}
                      {selectedPo?.customs_clearance_id && (
                        <Link
                          href={tenantSlug ? `/${tenantSlug}/customs-portal` : '/customs-portal'}
                          className="px-3 py-1.5 rounded-xl border border-violet-500/40 bg-violet-500/10 text-violet-300 text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>
                            {t('Customs:', 'التخليص:')} {selectedPo.linked_customs_stage || 'OPEN'}
                          </span>
                        </Link>
                      )}
                    </div>
                  </div>

                  {/* 7-Step Supply Chain Milestone Bar */}
                  {selectedPo && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                      {SUPPLY_CHAIN_STAGE_ORDER.map((stage, idx) => {
                        const curIdx = SUPPLY_CHAIN_STAGE_ORDER.indexOf(
                          selectedPo.supply_chain_stage
                        );
                        const isCur = stage === selectedPo.supply_chain_stage;
                        const isDone = idx < curIdx;
                        return (
                          <button
                            key={stage}
                            type="button"
                            disabled={saving}
                            onClick={() => void handleAdvanceOrder(selectedPo.id, stage)}
                            className={`p-2.5 rounded-xl border text-start transition-all cursor-pointer ${isCur
                              ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200 font-extrabold'
                              : isDone
                                ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                                : 'border-[var(--border-subtle)] theme-surface theme-muted hover:border-emerald-500/50'
                              }`}
                          >
                            <div className="text-[10px] font-mono opacity-80">0{idx + 1}</div>
                            <div className="text-[11px] font-bold leading-tight mt-0.5">
                              {t(
                                SUPPLY_CHAIN_STAGE_LABELS[stage].en,
                                SUPPLY_CHAIN_STAGE_LABELS[stage].ar
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* GRN & Proof / Sanad Verification Card */}
                {selectedPo && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-6 lightable-card rounded-2xl p-5 space-y-4">
                      <h3 className="text-sm font-extrabold flex items-center gap-2 text-emerald-400">
                        <PackageCheck className="w-4 h-4" />
                        {t(
                          'Goods Receipt Note (GRN) & Quantity Verification',
                          'سند الاستلام المخزني (GRN) ومطابقة الكميات'
                        )}
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-3">
                          <label className="text-xs font-semibold block mb-1">
                            {t('GRN Reference Number', 'رقم سند الاستلام (GRN)')}
                          </label>
                          <input
                            value={grnRef}
                            onChange={(e) => setGrnRef(e.target.value)}
                            placeholder="GRN-SAH-2026-0891"
                            dir="ltr"
                            className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">
                            {t('Received Pallets', 'الطبليات المستلمة')}
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={receivedPallets}
                            onChange={(e) => setReceivedPallets(e.target.value)}
                            dir="ltr"
                            className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="text-xs font-semibold block mb-1">
                            {t('Received Weight (MT)', 'الوزن المستلم (طن متري)')}
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={receivedMt}
                            onChange={(e) => setReceivedMt(e.target.value)}
                            dir="ltr"
                            className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleAdvanceOrder(selectedPo.id, 'GRN_RECEIVED')}
                          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                        >
                          {t('Confirm GRN Receipt', 'تأكيد استلام GRN')}
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleAdvanceOrder(selectedPo.id, 'SETTLED')}
                          className="px-4 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 font-extrabold text-xs cursor-pointer"
                        >
                          {t('Mark Proof/Sanad Verified & Settled', 'توثيق الإثباتات والسندات والتسوية')}
                        </button>
                      </div>
                    </div>

                    <div className="lg:col-span-6 lightable-card rounded-2xl p-5 space-y-4">
                      <h3 className="text-sm font-extrabold flex items-center gap-2 text-amber-400">
                        <FileText className="w-4 h-4" />
                        {t(
                          'Connected Proof Bundle (Delivery Note / ePOD / Waybill) & Sanad Receipts',
                          'حزمة الإثباتات (سند استلام / ePOD / بوليصة) والسندات الرسمية'
                        )}
                      </h3>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        {[
                          [
                            'Delivery Note',
                            'سند الاستلام',
                            Boolean(
                              selectedPo.linked_proof_bundle?.deliveryNoteRef ||
                              selectedPo.linked_proof_bundle?.deliveryNoteUrl
                            ),
                          ],
                          [
                            'ePOD',
                            'إثبات التسليم',
                            Boolean(
                              selectedPo.linked_proof_bundle?.epodRef ||
                              selectedPo.linked_proof_bundle?.epodUrl
                            ),
                          ],
                          [
                            'Signed Waybill',
                            'البوليصة الموقّعة',
                            Boolean(
                              selectedPo.linked_proof_bundle?.signedWaybillRef ||
                              selectedPo.linked_proof_bundle?.signedWaybillUrl
                            ),
                          ],
                        ].map(([en, ar, ok]) => (
                          <div
                            key={String(en)}
                            className={`p-2.5 rounded-xl border text-center font-bold ${ok
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                              : 'border-[var(--border-subtle)] theme-muted'
                              }`}
                          >
                            <div>{t(String(en), String(ar))}</div>
                            <div className="text-[10px] mt-0.5">
                              {ok ? t('Verified', 'موثق') : t('Pending', 'قيد الاستكمال')}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                          <div className="theme-muted">{t('Linked Shipment', 'الشحنة المرتبطة')}</div>
                          <div className="font-mono font-bold mt-1">
                            {selectedPo.linked_shipment_ref || selectedPo.shipment_id || '—'}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                          <div className="theme-muted">
                            {t('Official Sanad Vouchers', 'إجمالي السندات الرسمية')}
                          </div>
                          <div className="font-mono font-extrabold text-amber-400 mt-1">
                            {formatMoney(selectedPo.sanad_total_cents)} ({selectedPo.linked_vouchers_count || 0})
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {expenseModalShipment && (
        <ShipmentExpensesAndProofModal
          shipment={expenseModalShipment}
          mode={viewerIsVendor ? 'CARRIER' : 'SHIPPER'}
          onClose={() => setExpenseModalShipment(null)}
          onUpdated={() => void loadWorkspace()}
        />
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="space-y-5">
        <div className="lightable-card rounded-2xl p-5 border border-[var(--border-subtle)] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-emerald-500 shrink-0" />
                <span>
                  {viewerIsVendor
                    ? t('RFQs & Awarded Transport Orders', 'طلبات العروض وأوامر النقل المسندة')
                    : t(
                      'Tenant Procurement & Supply Chain (PR → RFQ → PO → GRN)',
                      'المشتريات وسلسلة الإمداد (PR ← RFQ ← PO ← GRN)'
                    )}
                </span>
              </h2>
              <p className="text-xs theme-muted">
                {viewerIsVendor
                  ? t(
                    'Submit multi-currency quotes on approved commercial/NGO RFQs and execute awarded transport & customs orders inside your tenant workspace.',
                    'قدّم عروض الأسعار متعددة العملات على طلبات العروض المعتمدة وتابع تنفيذ أوامر النقل والتخليص داخل مساحة مؤسستك.'
                  )
                  : t(
                    'Create Purchase Requisitions (PR), compare multi-currency RFQ quotes, issue POs, track customs clearance, GRN receipts, and سند vouchers.',
                    'أنشئ طلبات الشراء (PR)، قارن عروض الأسعار (RFQ)، أصدر أوامر الشراء (PO)، وتابع التخليص الجمركي والاستلام (GRN) وسندات الصرف.'
                  )}
              </p>
            </div>
            {headerActionsNode}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {navItems.map((item) => {
              const isAct = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id as ProcurementTab)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${isAct
                    ? 'bg-emerald-500 text-slate-950 border-emerald-500'
                    : 'theme-surface theme-muted hover:text-[var(--text-primary)]'
                    }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-md bg-black/15 font-mono text-[10px]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        {mainContent}
      </div>
    );
  }

  return (
    <PortalSidebarShell
      portalId="procurement-portal"
      portalTitle={
        viewerIsVendor
          ? t('RFQs & Awarded Transport Orders', 'طلبات العروض وأوامر النقل المسندة')
          : t(
            'End-to-End Supply Chain & Procurement',
            'سلسلة الإمداد والمشتريات الشاملة (PR → RFQ → PO → GRN)'
          )
      }
      portalSubtitle={
        viewerIsVendor
          ? t(
            'Quote on approved shipper/NGO RFQs and track your awarded transport orders',
            'تقديم العروض على طلبات الشراء المعتمدة ومتابعة أوامر النقل المسندة لأسطولك'
          )
          : t(
            'PR Requisitions, 9-Model Rate Matching, RFQ Quotes, PO/LTA Issuance, Customs, GRN & Sanad Settlement',
            'طلبات الشراء، مقارنة 9 نماذج تسعير، عروض الموردين، أوامر الشراء، التخليص الجمركي، استلام GRN وتسوية السندات'
          )
      }
      portalIcon={<ClipboardList className="w-5 h-5 text-emerald-400" />}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as ProcurementTab)}
      breadcrumbs={[
        { label: t('Trucker OS', 'تراكر أُو إس'), href: '/' },
        ...(tenantSlug ? [{ label: tenantSlug, href: `/${tenantSlug}` }] : []),
        {
          label: viewerIsVendor
            ? t('RFQs & Transport Orders', 'طلبات العروض وأوامر النقل')
            : t('Supply Chain & Procurement', 'المشتريات وسلسلة الإمداد'),
        },
      ]}
      navItems={navItems}
      headerActions={headerActionsNode}
    >
      {mainContent}
    </PortalSidebarShell>
  );
}
