'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUpRight,
  Bot,
  Boxes,
  CheckCircle2,
  Copy,
  FileCheck2,
  FileText,
  Gavel,
  Package,
  Plus,
  PlusCircle,
  Radar,
  RefreshCw,
  ShieldCheck,
  Thermometer,
  Trash2,
  Truck,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  TRUCK_PRICING_MODE_LABELS,
  VIEWER_PERSONA_PROFILES,
  calculateShipmentTotalQuote,
  deriveLegacyMetricsFromQuantitySlots,
  formatShipmentPrimaryPrice,
  formatTruckPrimaryPrice,
  getDefaultQuantitySlotsForTenant,
  getTenantCapabilityProfile,
  matchTrucksToShipment,
  normalizeCanonicalTenantType,
  resolveViewerPersona,
  resolveWorkspaceActionCapabilities,
  type BookingMode,
  type CargoManifestLine,
  type DirectTruckRentalRecord,
  type EquipmentUnitAllocation,
  type PricingRateLine,
  type QuantitySlotEntry,
  type ShipmentBidRecord,
  type ShipmentPricingProfile,
  type ShipmentSkuItem,
  type ShipmentSummary,
  type TruckPricingMode,
  type TruckUnitSummary,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { canAccessShipperPortal, getPrimaryPortalForUser } from '../lib/portalVisibility';
import { OnboardingChecklistBanner } from './OnboardingChecklistBanner';
import { OperationCommunicationHub } from './OperationCommunicationHub';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { ManifestAndRateCardBuilder } from './ManifestAndRateCardBuilder';
import { ObsidianSelect } from './ObsidianSelect';
import { DynamicQuantitySlotsField } from './DynamicQuantitySlotsField';
import { EquipmentSelect } from './EquipmentSelect';
import { PortalSidebarShell } from './PortalSidebarShell';
import { estimateCorridorRoadKm, findClientHub } from '../lib/hubsCatalog';
import { BrandedDocumentStudioModal } from './BrandedDocumentStudioModal';
import { PaymentLifecycleModal } from './PaymentLifecycleModal';
import { ExcelImportModal } from './ExcelImportExportPanel';
import { UsersAndItemsGovernancePanel } from './UsersAndItemsGovernancePanel';
import { LiveControlTowerPanel } from './LiveControlTowerPanel';
import { AiWorkflowsStudioPanel } from './AiWorkflowsStudioPanel';
import { WmsLoadBuilderPanel } from './WmsLoadBuilderPanel';
import { UnifiedAccountingWorkspace } from './UnifiedAccountingWorkspace';
import { ShipmentExpensesAndProofModal } from './ShipmentExpensesAndProofModal';

type ShipperTab = 'SHIPMENTS' | 'PUBLISH' | 'BIDS' | 'RENT_TRUCK' | 'CONTROL_TOWER' | 'WMS_LOAD' | 'ESCROW_LEDGER' | 'AI_OPS' | 'RECORDS';

const UOM_OPTIONS: ShipmentSkuItem['uom'][] = [
  'PALLET',
  'TON',
  'CARTON',
  'CONTAINER_20FT',
  'CONTAINER_40FT',
  'DRUM',
  'UNIT',
];

export function ShipperOperationsConsole() {
  const {
    t,
    locale,
    currency,
    currencySpec,
    formatMoney,
    toUsdCents,
    authFetch,
    user,
    authLoading,
    switchActiveRole,
  } = useTrucker();
  const canonicalTenantType = normalizeCanonicalTenantType(user?.tenant_type, user?.role);
  const tenantCapability = getTenantCapabilityProfile(canonicalTenantType, user?.role);
  const viewerPersona = resolveViewerPersona(canonicalTenantType, user?.role);
  const userAccess = resolveWorkspaceActionCapabilities(
    canonicalTenantType,
    user?.role,
    user?.active_role
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const isUnNgoTenant = viewerPersona === 'ISSUER_NGO';
  const [pubIncoterm, setPubIncoterm] = useState<'DPU' | 'CIF' | 'FOB' | 'DAP' | 'DDP'>(
    isUnNgoTenant ? 'DPU' : 'CIF'
  );
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<ShipperTab>('SHIPMENTS');
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [trucks, setTrucks] = useState<TruckUnitSummary[]>([]);
  const [bids, setBids] = useState<ShipmentBidRecord[]>([]);
  const [rentals, setRentals] = useState<DirectTruckRentalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'ACTIVE' | 'DELIVERED'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string>('');
  const [originPortCode, setOriginPortCode] = useState<string>('OMSLL');
  const [destPortCode, setDestPortCode] = useState<string>('YE-SAH-HUB');
  const [manifestEquipmentUnits, setManifestEquipmentUnits] = useState<EquipmentUnitAllocation[]>([
    { equipment_code: 'FLATBED_12M', group: 'TRUCK', quantity: 1 },
  ]);
  const [manifestCargoLines, setManifestCargoLines] = useState<CargoManifestLine[]>([]);
  const [manifestPricingLines, setManifestPricingLines] = useState<PricingRateLine[]>([]);
  const [chatShipmentId, setChatShipmentId] = useState<string>('');
  const [docModalOpId, setDocModalOpId] = useState<string | null>(null);
  const [paymentModalOp, setPaymentModalOp] = useState<{ id: string; ref?: string } | null>(null);
  const [expenseModalShipment, setExpenseModalShipment] = useState<ShipmentSummary | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Counter-bid inline state
  const [counterDrafts, setCounterDrafts] = useState<Record<string, string>>({});

  // Publish Shipment Form State
  const [pubTitleEn, setPubTitleEn] = useState('');
  const [pubTitleAr, setPubTitleAr] = useState('');
  const [originHubCode, setOriginHubCode] = useState('YE-HOD');
  const [destHubCode, setDestHubCode] = useState('YE-SAH');
  const [bookingMode, setBookingMode] = useState<BookingMode>('PUBLIC_BID');
  const [equipmentType, setEquipmentType] = useState('FLATBED_12M');
  const [urgency, setUrgency] = useState<UrgencyLevel>('URGENT');
  const [pubQuantitySlots, setPubQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant(canonicalTenantType)
  );
  const pubDerivedMetrics = useMemo(
    () => deriveLegacyMetricsFromQuantitySlots(pubQuantitySlots),
    [pubQuantitySlots]
  );
  const cargoWeightKg = String(pubDerivedMetrics.weight_kg || 24000);
  const [pubPricingMode, setPubPricingMode] = useState<TruckPricingMode>('PER_PALLET');
  const [pubUnitRate, setPubUnitRate] = useState('32');
  const pubPalletCount = String(pubDerivedMetrics.pallet_count || 1);
  const pubVolumeCbm = String(pubDerivedMetrics.volume_cbm || 48);
  const [pubPartialLoad, setPubPartialLoad] = useState(false);
  const [targetRateDisplay, setTargetRateDisplay] = useState('1450');
  const [pubTransportMode, setPubTransportMode] = useState<'ROAD' | 'SEA' | 'AIR' | 'MULTIMODAL' | 'OTHER'>('ROAD');
  const [pubCustomTransportMode, setPubCustomTransportMode] = useState('');
  const [requiresTemp, setRequiresTemp] = useState(false);
  const [targetTempC, setTargetTempC] = useState('4');
  const [skuRows, setSkuRows] = useState<ShipmentSkuItem[]>([
    {
      skuCode: 'SKU-FLOUR-50KG',
      descriptionEn: 'Bulk Enriched Wheat Flour (50kg sacks)',
      descriptionAr: 'دقيق قمح مدعم (أكياس 50 كجم)',
      quantity: 24,
      uom: 'PALLET',
      weightKg: 24000,
    },
  ]);

  // Direct Truck Rental Drawer State
  const [truckFilterType, setTruckFilterType] = useState('ALL');
  const [rentTargetTruck, setRentTargetTruck] = useState<TruckUnitSummary | null>(null);
  const [rentOrigin, setRentOrigin] = useState('YE-ADE');
  const [rentDest, setRentDest] = useState('YE-SAH');
  const [rentDays, setRentDays] = useState('3');
  const [rentDailyDisplay, setRentDailyDisplay] = useState('');
  const [rentNotes, setRentNotes] = useState('');

  const isHybridDualClient = Boolean(
    user &&
    (user.tenant_type === 'HYBRID' ||
      ((user.available_roles?.includes('SHIPPER') || user.available_roles?.includes('BROKER')) &&
        user.available_roles?.includes('CARRIER')))
  );

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, tRes, bRes, rRes] = await Promise.all([
        authFetch('/v2/shipments/live'),
        authFetch('/v2/fleet/registered-units'),
        authFetch('/v2/fleet/bids'),
        authFetch('/v2/fleet/rentals'),
      ]);
      if (sRes.ok) {
        const d = await sRes.json();
        if (Array.isArray(d)) setShipments(d);
      }
      if (tRes.ok) {
        const d = await tRes.json();
        if (Array.isArray(d)) setTrucks(d);
      }
      if (bRes.ok) {
        const d = await bRes.json();
        if (Array.isArray(d)) setBids(d);
      }
      if (rRes.ok) {
        const d = await rRes.json();
        if (Array.isArray(d)) setRentals(d);
      }
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Failed to refresh shipper workspace.', 'تعذر تحديث بيانات بوابة الشاحن.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, t]);

  useEffect(() => {
    if (!authLoading && !user) {
      const next = typeof window !== 'undefined' ? window.location.pathname : '/shipper-portal';
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (user) {
      void loadWorkspace();
    }
  }, [authLoading, user, loadWorkspace, router]);

  const filteredShipments = useMemo(() => {
    return shipments.filter((sh) => {
      if (statusFilter === 'OPEN' && !['PUBLISHED', 'BIDDING'].includes(sh.status)) return false;
      if (
        statusFilter === 'ACTIVE' &&
        !['ASSIGNED', 'ESCROW_FUNDED', 'AT_PICKUP', 'IN_TRANSIT', 'AT_BORDER', 'AT_DELIVERY'].includes(
          sh.status
        )
      ) {
        return false;
      }
      if (statusFilter === 'DELIVERED' && !['DELIVERED', 'SETTLED'].includes(sh.status)) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          sh.ref.toLowerCase().includes(q) ||
          sh.titleEn.toLowerCase().includes(q) ||
          sh.titleAr.toLowerCase().includes(q) ||
          sh.route.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [shipments, statusFilter, searchTerm]);

  const availableTrucks = useMemo(() => {
    return trucks.filter((tr) => {
      if (truckFilterType !== 'ALL' && tr.type !== truckFilterType) return false;
      return true;
    });
  }, [trucks, truckFilterType]);

  const estimatedDistanceKm = useMemo(
    () => estimateCorridorRoadKm(originHubCode, destHubCode),
    [originHubCode, destHubCode]
  );

  const liveShipmentPricing = useMemo<ShipmentPricingProfile>(() => {
    const weightKgNum = Math.max(100, Number(cargoWeightKg) || 24000);
    const weightMtNum = Math.round((weightKgNum / 1000) * 1000) / 1000;
    const palletNum = Math.max(1, Math.round(Number(pubPalletCount) || 24));
    const cbmNum = Math.max(1, Number(pubVolumeCbm) || 48);
    const originHub = findClientHub(originHubCode);
    const destHub = findClientHub(destHubCode);
    const isFlatMode =
      pubPricingMode === 'PER_LOAD' ||
      pubPricingMode === 'CORRIDOR_TRIP' ||
      pubPricingMode === 'NEGOTIABLE_QUOTE';
    const rawUnit = Number(pubUnitRate);
    const unitUsd = Number.isFinite(rawUnit) && rawUnit > 0 ? toUsdCents(rawUnit, currency) / 100 : undefined;
    const rawTotal = Number(targetRateDisplay);
    const totalUsd = Number.isFinite(rawTotal) && rawTotal > 0 ? toUsdCents(rawTotal, currency) / 100 : undefined;
    const qty =
      pubPricingMode === 'PER_PALLET'
        ? palletNum
        : pubPricingMode === 'PER_MT'
          ? weightMtNum
          : pubPricingMode === 'PER_CBM'
            ? cbmNum
            : pubPricingMode === 'PER_KG'
              ? weightKgNum
              : pubPricingMode === 'PER_KM'
                ? estimatedDistanceKm
                : 1;

    return {
      pricing_mode: pubPricingMode,
      currency,
      unit_rate: isFlatMode ? undefined : unitUsd,
      quantity: qty,
      total_price: isFlatMode ? totalUsd : undefined,
      pallet_count: palletNum,
      volume_cbm: cbmNum,
      weight_mt: weightMtNum,
      weight_kg: weightKgNum,
      origin: originHub?.name_en || originHubCode,
      destination: destHub?.name_en || destHubCode,
      distance_km: estimatedDistanceKm,
      partial_load: pubPartialLoad,
      negotiable: pubPricingMode === 'NEGOTIABLE_QUOTE' || bookingMode === 'PUBLIC_BID',
    };
  }, [
    cargoWeightKg,
    pubPalletCount,
    pubVolumeCbm,
    originHubCode,
    destHubCode,
    pubPricingMode,
    pubUnitRate,
    targetRateDisplay,
    currency,
    toUsdCents,
    estimatedDistanceKm,
    pubPartialLoad,
    bookingMode,
  ]);

  const liveQuote = useMemo(
    () => calculateShipmentTotalQuote(liveShipmentPricing),
    [liveShipmentPricing]
  );

  const matchedTrucks = useMemo(() => {
    const originHub = findClientHub(originHubCode);
    const destHub = findClientHub(destHubCode);
    const weightKgNum = Math.max(100, Number(cargoWeightKg) || 24000);
    return matchTrucksToShipment(trucks, {
      origin: originHub?.name_en || originHubCode,
      destination: destHub?.name_en || destHubCode,
      distanceKm: estimatedDistanceKm,
      palletCount: Math.max(1, Math.round(Number(pubPalletCount) || 24)),
      weightKg: weightKgNum,
      weightMt: Math.round((weightKgNum / 1000) * 1000) / 1000,
      volumeCbm: Math.max(1, Number(pubVolumeCbm) || 48),
      targetRateUsdCents: liveQuote.totalUsdCents,
      pricingMode: pubPricingMode,
      partialLoad: pubPartialLoad,
      requiredTruckType: equipmentType,
      requiresTempControl: requiresTemp,
    }).slice(0, 4);
  }, [
    trucks,
    originHubCode,
    destHubCode,
    estimatedDistanceKm,
    pubPalletCount,
    cargoWeightKg,
    pubVolumeCbm,
    liveQuote.totalUsdCents,
    pubPricingMode,
    pubPartialLoad,
    equipmentType,
    requiresTemp,
  ]);

  const openBidsCount = useMemo(
    () => bids.filter((b) => b.status === 'SUBMITTED' || b.status === 'COUNTERED').length,
    [bids]
  );

  const escrowFundedCount = useMemo(
    () =>
      shipments.filter(
        (s) =>
          s.escrowStatus === 'FUNDED' ||
          s.escrowStatus === 'FUEL_ADVANCE_DISBURSED' ||
          s.escrowStatus === 'RELEASED_SETTLED'
      ).length,
    [shipments]
  );

  const handleCopyTrack = async (sh: ShipmentSummary) => {
    const token = sh.trackingToken || sh.slug;
    const url =
      typeof window !== 'undefined'
        ? `${window.location.origin}/track/${token}`
        : `https://trucker-ye.online/track/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(sh.id);
      setTimeout(() => setCopiedId(''), 2200);
    } catch {
      setCopiedId('');
    }
  };

  const handleFundEscrow = async (sh: ShipmentSummary) => {
    setBusyId(sh.id);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/accounting/escrow/fund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipment_id: sh.id,
          amount_cents: sh.rate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Escrow funding failed.', 'تعذر تمويل الضمان.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Escrow funded for ${sh.ref} — Balanced US GAAP Journal ${data.journal_entry?.entryNumber || ''} posted (0¢ drift).`,
          `تم تمويل الضمان للشحنة ${sh.ref} وترحيل القيد المزدوج المتوازن ${data.journal_entry?.entryNumber || ''} بنجاح.`
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error funding escrow.', 'خطأ في الاتصال أثناء تمويل الضمان.') });
    } finally {
      setBusyId('');
    }
  };

  const handleConfirmDelivery = async (sh: ShipmentSummary) => {
    setBusyId(sh.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(sh.id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          next_status: 'CONFIRM_DELIVERY',
          notes: 'Shipper verified ePOD and confirmed safe delivery via Shipper Portal.',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: data?.detail || t('Could not confirm delivery.', 'تعذر تأكيد الاستلام.'),
        });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Delivery confirmed for ${sh.ref}. Carrier settlement is now unlocked.`,
          `تم تأكيد تسليم الشحنة ${sh.ref}. تسوية الناقل متاحة الآن.`
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error confirming delivery.', 'خطأ أثناء تأكيد التسليم.') });
    } finally {
      setBusyId('');
    }
  };

  const handlePublishShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('publish');
    setFeedback(null);
    try {
      const parsedAmount = Number(targetRateDisplay);
      const fallbackRateCents =
        Number.isFinite(parsedAmount) && parsedAmount > 0 ? toUsdCents(parsedAmount, currency) : 145000;
      const rateCents = liveQuote.totalUsdCents > 0 ? liveQuote.totalUsdCents : fallbackRateCents;
      const originHub = findClientHub(originHubCode);
      const destHub = findClientHub(destHubCode);
      const weightKgNum = Number(cargoWeightKg) || 24000;
      const res = await authFetch('/v2/shipments/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title_en: pubTitleEn.trim() || pubTitleAr.trim(),
          title_ar: pubTitleAr.trim() || pubTitleEn.trim(),
          origin_hub_code: originHubCode,
          destination_hub_code: destHubCode,
          origin_port_code: originPortCode,
          destination_port_code: destPortCode,
          origin_label: originHub ? `${originHub.name_en} (${originHub.hub_code})` : originHubCode,
          destination_label: destHub ? `${destHub.name_en} (${destHub.hub_code})` : destHubCode,
          transport_mode:
            pubTransportMode === 'OTHER'
              ? pubCustomTransportMode.trim() || 'MULTIMODAL'
              : pubTransportMode,
          incoterms_2020: pubIncoterm,
          booking_mode: bookingMode,
          required_truck_type: equipmentType,
          urgency,
          cargo_weight_kg: weightKgNum,
          weight_mt: pubDerivedMetrics.weight_mt || Math.round((weightKgNum / 1000) * 1000) / 1000,
          pallet_count: pubDerivedMetrics.pallet_count || Math.max(1, Math.round(Number(pubPalletCount) || 24)),
          volume_cbm: pubDerivedMetrics.volume_cbm || Math.max(1, Number(pubVolumeCbm) || 48),
          volume_m3: pubDerivedMetrics.volume_m3 || Math.max(1, Number(pubVolumeCbm) || 48),
          quantity_slots: pubQuantitySlots,
          pricing_mode: pubPricingMode,
          unit_rate: liveShipmentPricing.unit_rate,
          quantity: liveShipmentPricing.quantity,
          partial_load: pubPartialLoad,
          pricing_profile: {
            ...liveShipmentPricing,
            total_price: Math.round(rateCents) / 100,
          },
          target_rate_cents: rateCents,
          requires_temp_control: requiresTemp,
          target_temp_celsius: requiresTemp ? Number(targetTempC) : null,
          sku_items: skuRows,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Could not publish shipment.', 'تعذر نشر الشحنة.') });
        return;
      }
      setPubTitleEn('');
      setPubTitleAr('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Shipment ${data.ref} published (${data.bookingMode}) with shareable tracking token ${data.trackingToken}.`,
          `تم نشر الشحنة ${data.ref} بنجاح مع رمز التتبع المشارك ${data.trackingToken}.`
        ),
      });
      setActiveTab('SHIPMENTS');
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error publishing shipment.', 'خطأ في الاتصال أثناء نشر الشحنة.') });
    } finally {
      setBusyId('');
    }
  };

  const handleBidDecision = async (
    bid: ShipmentBidRecord,
    decision: 'AWARD' | 'COUNTER' | 'DECLINE'
  ) => {
    setBusyId(bid.id);
    setFeedback(null);
    try {
      const counterInput = Number(counterDrafts[bid.id] || '');
      const counterCents =
        decision === 'COUNTER' && Number.isFinite(counterInput) && counterInput > 0
          ? toUsdCents(counterInput, currency)
          : undefined;
      if (decision === 'COUNTER' && !counterCents) {
        setFeedback({
          kind: 'err',
          text: t('Enter a valid counter rate before countering.', 'أدخل سعراً مقابلاً صحيحاً قبل إرسال العرض المقابل.'),
        });
        setBusyId('');
        return;
      }

      const res = await authFetch(
        `/v2/shipments/${encodeURIComponent(bid.shipmentId)}/bids/${encodeURIComponent(bid.id)}/decision`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            counter_rate_cents: counterCents,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Could not process bid.', 'تعذر معالجة العرض.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text:
          decision === 'AWARD'
            ? t(
              `Awarded shipment to ${bid.carrierNameEn}. You can now fund escrow in 1 click.`,
              `تم ترسية الشحنة على ${bid.carrierNameAr}. يمكنك الآن تمويل الضمان بنقرة واحدة.`
            )
            : decision === 'COUNTER'
              ? t('Counter-offer sent to carrier.', 'تم إرسال السعر المقابل إلى الناقل.')
              : t('Carrier bid declined.', 'تم رفض عرض الناقل.'),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error updating bid.', 'خطأ أثناء تحديث العرض.') });
    } finally {
      setBusyId('');
    }
  };

  const handleCreateRental = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rentTargetTruck) return;
    setBusyId(rentTargetTruck.id);
    setFeedback(null);
    try {
      const parsedDaily = Number(rentDailyDisplay);
      const dailyRateCents =
        Number.isFinite(parsedDaily) && parsedDaily > 0
          ? toUsdCents(parsedDaily, currency)
          : rentTargetTruck.rate;
      const res = await authFetch('/v2/fleet/rentals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          truck_id: rentTargetTruck.id,
          origin_hub_code: rentOrigin,
          destination_hub_code: rentDest,
          days: Number(rentDays) || 3,
          daily_rate_cents: dailyRateCents,
          notes: rentNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Could not tender truck.', 'تعذر إرسال طلب التأجير.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Direct truck rental ${data.referenceCode} tendered to ${rentTargetTruck.carrier_name_en || rentTargetTruck.driver}.`,
          `تم إرسال طلب تأجير الشاحنة المباشر ${data.referenceCode} إلى الناقل بنجاح.`
        ),
      });
      setRentTargetTruck(null);
      setRentNotes('');
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error submitting truck rental.', 'خطأ أثناء إرسال طلب التأجير.') });
    } finally {
      setBusyId('');
    }
  };

  const handleSwitchToCarrierPortal = async () => {
    await switchActiveRole('CARRIER');
    router.push('/truck-portal');
  };

  if (authLoading || !user) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm theme-muted">
        {t('Verifying authenticated session…', 'جاري التحقق من جلسة الدخول…')}
      </div>
    );
  }

  if (!canAccessShipperPortal(user)) {
    const primary = getPrimaryPortalForUser(user);
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="lightable-card rounded-2xl p-6 space-y-4 border-amber-500/40 text-center">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-extrabold">
            {t('Shipper & Warehouse Workspace Only', 'بوابة الشاحن والمستودعات مخصصة لأصحاب البضائع')}
          </h1>
          <p className="text-xs theme-muted">
            {t(
              `This workspace is reserved for Shippers, Warehouses, Brokers, and UN/NGO accounts. Your account (${user.role}) operates in ${primary.en}.`,
              `هذه البوابة مخصصة لحسابات الشاحنين والمستودعات والوسطاء والمنظمات. حسابك (${user.role}) يعمل عبر ${primary.ar}.`
            )}
          </p>
          <div className="pt-1">
            <Link
              href={primary.href}
              prefetch={false}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
            >
              <span>{t(`Open ${primary.en}`, `فتح ${primary.ar}`)}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <PortalSidebarShell
      portalId="shipper-portal"
      portalTitle={t('Shipper Operations', 'بوابة عمليات الشاحن')}
      portalSubtitle={user?.tenant_slug ? `/${user.tenant_slug}/loads` : '/shipper-portal'}
      portalIcon={<Package className="w-4 h-4" />}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as ShipperTab)}
      navItems={[
        {
          id: 'SHIPMENTS',
          label: t('My Shipments & Escrow', 'شحناتي والضمان'),
          icon: <Package className="w-4 h-4" />,
          badge: shipments.length,
        },
        {
          id: 'PUBLISH',
          label: t('Publish New Shipment', 'نشر شحنة جديدة'),
          icon: <PlusCircle className="w-4 h-4" />,
        },
        {
          id: 'BIDS',
          label: t('Carrier Bids', 'عروض الناقلين'),
          icon: <Gavel className="w-4 h-4" />,
          badge: openBidsCount,
        },
        {
          id: 'RENT_TRUCK',
          label: t('Rent Available Trucks', 'تأجير شاحنة مباشرة'),
          icon: <Truck className="w-4 h-4" />,
          badge: trucks.length,
        },
        {
          id: 'CONTROL_TOWER',
          label: t('GPS Control Tower', 'برج المراقبة GPS'),
          icon: <Radar className="w-4 h-4" />,
          badge: shipments.length,
        },
        {
          id: 'WMS_LOAD',
          label: t('WMS & 3D Load', 'المستودعات والتحميل 3D'),
          icon: <Boxes className="w-4 h-4" />,
        },
        {
          id: 'ESCROW_LEDGER',
          label: t('Escrow & Ledger', 'الضمان والدفتر المحاسبي'),
          icon: <Wallet className="w-4 h-4" />,
        },
        {
          id: 'AI_OPS',
          label: t('AI Concierge (Nova/Sentinel)', 'المساعد الذكي نوفا'),
          icon: <Bot className="w-4 h-4" />,
        },
        {
          id: 'RECORDS',
          label: t('Docs, Payments & Archive', 'المستندات والمدفوعات والأرشيف'),
          icon: <FileText className="w-4 h-4" />,
        },
      ]}
      headerActions={
        <>
          <Link
            href="/customs-portal"
            className="px-3 py-2 rounded-xl border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-violet-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Customs Portal', 'التخليص الجمركي')}</span>
          </Link>
          <Link
            href={
              user?.tenant_slug && user.tenant_slug !== 'platform-root'
                ? `https://${user.tenant_slug}.trucker-ye.online/portal?section=procurement`
                : '/for-shippers'
            }
            className="px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Procurement & PR/PO', 'المشتريات PR/PO')}</span>
          </Link>
          <Link
            href={
              user?.tenant_slug && user.tenant_slug !== 'platform-root'
                ? `https://${user.tenant_slug}.trucker-ye.online/portal?section=tenders`
                : '/enterprise'
            }
            className="px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <Gavel className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Tenant Tendering', 'المناقصات والعطاءات')}</span>
          </Link>
          {userAccess.canSubmitOperationsForms && (
            <>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>{t('Import Excel', 'استيراد إكسل')}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('PUBLISH')}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{t('Publish Shipment', 'نشر شحنة')}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            aria-label={t('Refresh portal', 'تحديث البوابة')}
            className="p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] hover:border-amber-500/60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </>
      }
    >
      <div className="space-y-6">
        <OnboardingChecklistBanner />

        {/* HYBRID Dual-Client Awareness Bar */}
        {isHybridDualClient && (
          <div className="lightable-card rounded-2xl p-4 border-emerald-500/40 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <div className="font-bold text-emerald-500 flex items-center gap-1.5">
                <ArrowLeftRight className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    'HYBRID DUAL-CLIENT ACCOUNT · Acting as Shipper-Client of Carriers',
                    'حساب هجين ثنائي الدور · تعمل حالياً كشاحن (عميل للناقلين)'
                  )}
                </span>
              </div>
              <p className="theme-muted">
                {t(
                  `${shipments.length} corridor loads active · ${rentals.filter((r) => r.status === 'PENDING_CARRIER').length} incoming carrier truck rental requests awaiting fleet dispatch.`,
                  `${shipments.length} شحنات نشطة · ${rentals.filter((r) => r.status === 'PENDING_CARRIER').length} طلبات تأجير شاحنات واردة بانتظار أسطولك.`
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSwitchToCarrierPortal()}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Truck className="w-4 h-4 shrink-0" />
              <span>{t('Switch to Carrier / Fleet Portal', 'التبديل لبوابة الناقل والأسطول')}</span>
            </button>
          </div>
        )}

        {/* Portal Header & Top KPIs */}
        <section className="lightable-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-mono font-bold text-amber-500">
                {t('SHIPPER-AS-CLIENT WORKSPACE', 'بوابة الشاحن والتاجر (عميل للناقلين)')} ·{' '}
                {user?.tenant_slug ? `/${user.tenant_slug}/loads` : '/shipper-portal'}
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold">
                {t('Shipper & Trader Operations Portal', 'بوابة عمليات الشاحنين والتجار')}
              </h1>
              <p className="text-xs sm:text-sm theme-muted max-w-2xl">
                {t(
                  'Publish corridor loads with SKU manifests, rent trucks directly, award carrier bids, fund milestone escrow in 1 click, and inspect live GPS + ePOD proof of delivery.',
                  'انشر الشحنات مع تفاصيل SKU، استأجر الشاحنات مباشرة، قم بترسية عروض الناقلين، موّل الضمان المالي بنقرة واحدة، وتابع GPS وإثبات التسليم ePOD.'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setActiveTab('PUBLISH')}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                <span>{t('Publish Shipment', 'نشر شحنة جديدة')}</span>
              </button>
              <button
                type="button"
                onClick={() => void loadWorkspace()}
                aria-label={t('Refresh portal', 'تحديث البوابة')}
                className="p-2.5 rounded-xl border theme-surface hover:border-amber-500/60 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Clean 4-Metric Operational Bar */}
          <div className="pt-4 border-t border-[var(--border-subtle)] grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="theme-muted">{t('Corridor Shipments', 'الشحنات النشطة')}</div>
              <div className="text-xl font-extrabold font-mono tabular-nums mt-0.5">
                {shipments.length}
              </div>
            </div>
            <div>
              <div className="theme-muted">{t('Escrow Funded (GAAP)', 'شحنات بضمان ممول')}</div>
              <div className="text-xl font-extrabold font-mono text-emerald-500 tabular-nums mt-0.5">
                {escrowFundedCount}
              </div>
            </div>
            <div>
              <div className="theme-muted">{t('Open Carrier Bids', 'عروض الناقلين المفتوحة')}</div>
              <div className="text-xl font-extrabold font-mono text-amber-500 tabular-nums mt-0.5">
                {openBidsCount}
              </div>
            </div>
            <div>
              <div className="theme-muted">{t('Direct Truck Rentals', 'تأجير الشاحنات المباشر')}</div>
              <div className="text-xl font-extrabold font-mono tabular-nums mt-0.5">
                {rentals.length}
              </div>
            </div>
          </div>
        </section>

        {feedback && (
          <div
            className={`p-4 rounded-xl text-xs font-semibold flex items-center gap-2 ${feedback.kind === 'ok'
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'bg-rose-500/15 text-rose-500'
              }`}
          >
            {feedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* TAB 1: MY SHIPMENTS & 1-CLICK ESCROW */}
        {activeTab === 'SHIPMENTS' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'ALL', en: 'All', ar: 'الكل' },
                    { id: 'OPEN', en: 'Open / Bidding', ar: 'مفتوحة / عروض' },
                    { id: 'ACTIVE', en: 'Escrow & In Transit', ar: 'بالضمان / في الطريق' },
                    { id: 'DELIVERED', en: 'Delivered / Settled', ar: 'تم التسليم / مسوّاة' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${statusFilter === f.id
                        ? 'bg-amber-500 text-slate-950 font-bold'
                        : 'border theme-surface theme-muted'
                      }`}
                  >
                    {t(f.en, f.ar)}
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t('Filter by ref, route, or cargo...', 'بحث بالمرجع أو المسار أو البضاعة...')}
                className="theme-input rounded-xl px-3.5 py-2 text-xs w-full sm:w-64"
              />
            </div>

            <div className="space-y-3">
              {filteredShipments.map((sh) => {
                const escrowFunded =
                  sh.escrowStatus === 'FUNDED' ||
                  sh.escrowStatus === 'FUEL_ADVANCE_DISBURSED' ||
                  sh.escrowStatus === 'RELEASED_SETTLED';
                const canConfirmDelivery =
                  !sh.deliveryConfirmedByShipper &&
                  ['AT_DELIVERY', 'DELIVERED'].includes(sh.status);

                return (
                  <article
                    key={sh.id}
                    className="lightable-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-amber-500" dir="ltr">
                          {sh.ref}
                        </span>
                        <span className="theme-muted">·</span>
                        <span className="font-mono font-semibold">{sh.status}</span>
                        <span className="theme-muted">·</span>
                        <span className="theme-muted">{sh.bookingMode || 'PUBLIC_BID'}</span>
                        <span className="theme-muted">·</span>
                        <span
                          className={`font-semibold ${escrowFunded ? 'text-emerald-500' : 'text-amber-500'
                            }`}
                        >
                          {escrowFunded
                            ? t(`Escrow: ${sh.escrowStatus}`, `الضمان: ${sh.escrowStatus}`)
                            : t('Escrow Pending Funding', 'بانتظار تمويل الضمان')}
                        </span>
                      </div>

                      <h3 className="font-bold text-base truncate">
                        {t(sh.titleEn, sh.titleAr)}
                      </h3>

                      <div className="text-xs theme-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{t(sh.route, sh.routeAr || sh.route)}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums" dir="ltr">
                          {((sh.cargoWeightKg || 24000) / 1000).toFixed(1)}t
                        </span>
                        <span>·</span>
                        <span>
                          {sh.bids} {t('bids', 'عروض')}
                        </span>
                        {sh.assignedCarrierNameEn && (
                          <>
                            <span>·</span>
                            <span className="text-[var(--text-primary)] font-semibold">
                              {t(
                                sh.assignedCarrierNameEn,
                                sh.assignedCarrierNameAr || sh.assignedCarrierNameEn
                              )}
                              {sh.assignedTruckPlate ? ` (${sh.assignedTruckPlate})` : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2.5 shrink-0">
                      {(() => {
                        const shPrice = formatShipmentPrimaryPrice(sh, formatMoney, locale === 'ar');
                        return (
                          <div className="text-start lg:text-end">
                            <div className="text-[10px] font-bold uppercase tracking-wide text-amber-500/90">
                              {shPrice.modeLabel}
                            </div>
                            <div className="font-mono text-lg font-extrabold text-amber-500 tabular-nums">
                              {shPrice.headline}
                            </div>
                            <div className="text-[11px] theme-muted max-w-[230px] truncate">
                              {shPrice.subline}
                            </div>
                            <div className="text-[10px] font-mono theme-muted tabular-nums" dir="ltr">
                              {sh.trackingToken || sh.slug}
                            </div>
                          </div>
                        );
                      })()}

                      <div className="flex flex-wrap items-center gap-2">
                        {!escrowFunded && (
                          <button
                            type="button"
                            disabled={busyId === sh.id}
                            onClick={() => void handleFundEscrow(sh)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {busyId === sh.id
                                ? t('Funding...', 'جاري التمويل...')
                                : t('1-Click Fund Escrow', 'تمويل الضمان الآن')}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setPaymentModalOp({ id: sh.id, ref: sh.ref })}
                          className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('Pay / Hold / Close', 'الدفع / التجميد / الإغلاق')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpenseModalShipment(sh)}
                          className="px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('Vouchers (سند) & Proof', 'السندات والمبيت والإثباتات')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDocModalOpId(sh.id)}
                          className="px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('eBOL / Bill / Receipt', 'البوليصة / الفاتورة')}</span>
                        </button>

                        {canConfirmDelivery && (
                          <button
                            type="button"
                            disabled={busyId === sh.id}
                            onClick={() => void handleConfirmDelivery(sh)}
                            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{t('Confirm Delivery', 'تأكيد الاستلام')}</span>
                          </button>
                        )}

                        <Link
                          href={`/shipments/${sh.id}`}
                          className="px-3 py-1.5 rounded-lg border theme-surface hover:border-amber-500/60 text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1"
                        >
                          <span>{t('GPS & ePOD', 'GPS و ePOD')}</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link>

                        <button
                          type="button"
                          onClick={() => void handleCopyTrack(sh)}
                          className="px-2.5 py-1.5 rounded-lg border theme-surface hover:border-amber-500/60 text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-amber-500" />
                          <span>
                            {copiedId === sh.id
                              ? t('Copied', 'نُسخ')
                              : t('Share Track', 'مشاركة التتبع')}
                          </span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 2: PUBLISH NEW SHIPMENT WITH HUBS, BOOKING MODE & SKU/UOM */}
        {activeTab === 'PUBLISH' && (
          <form
            onSubmit={handlePublishShipment}
            className="lightable-card rounded-2xl border border-amber-500/25 bg-slate-950/90 p-6 space-y-6"
          >
            {!isUnNgoTenant && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 rounded-2xl border border-amber-500/30 bg-slate-900/70 p-3">
                <div className="rounded-xl border border-amber-400 bg-amber-500/15 p-3">
                  <div className="text-xs font-extrabold text-amber-300 flex items-center justify-between gap-2">
                    <span>{t('Publish Direct Shipment', 'نشر شحنة مباشرة')}</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-extrabold">
                      {t('ACTIVE', 'نشط')}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {t('Direct spot load on Active Shipments & Open Market.', 'نشر فوري في الشحنات النشطة والسوق المفتوح.')}
                  </p>
                </div>
                <Link
                  href="/procurement-portal"
                  className="rounded-xl border border-amber-500/20 bg-slate-950/70 hover:border-emerald-400/60 p-3 transition-colors block"
                >
                  <div className="text-xs font-extrabold text-emerald-300 flex items-center justify-between gap-2">
                    <span>{t('Request Quotes (RFQ)', 'طلب عرض سعر')}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {t('Internal PR approval, RFQ comparison & PO award.', 'اعتماد طلب شراء، مقارنة عروض أسعار وإصدار PO.')}
                  </p>
                </Link>
                <Link
                  href="/tenders-portal"
                  className="rounded-xl border border-amber-500/20 bg-slate-950/70 hover:border-sky-400/60 p-3 transition-colors block"
                >
                  <div className="text-xs font-extrabold text-sky-300 flex items-center justify-between gap-2">
                    <span>{t('Tender / LTA', 'مناقصة / عقد طويل الأجل')}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-sky-400" />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {t('Formal multi-lot sealed bids & long-term carrier contracts.', 'مناقصات رسمية بمظاريف مختومة وعقود طويلة الأجل.')}
                  </p>
                </Link>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <PlusCircle className="w-5 h-5 text-amber-500" />
                  <span>
                    {isUnNgoTenant
                      ? t('Publish Humanitarian Corridor Shipment', 'نشر شحنة إغاثية على الممر')
                      : t('Publish Direct Commercial Shipment', 'نشر شحنة تجارية مباشرة على الممر')}
                  </span>
                </h2>
                <p className="text-xs theme-muted mt-0.5">
                  {t(
                    'Origin & destination hub geofences (0.5 mi) and integer USD-cent contract ledger (GL 1010 Escrow Trust) are created automatically.',
                    'يتم إنشاء السياج الجغرافي للمصدر والوجهة (0.5 ميل) وحساب ضمان العقد (GL 1010) بالسنت الصحيح تلقائياً.'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-950/50 text-emerald-300 font-mono text-[10px] font-bold">
                  {isUnNgoTenant
                    ? t('0% HUMANITARIAN FEE · GL 1010', 'عمولة 0% إغاثية · GL 1010')
                    : t('GL 1010 ESCROW SEGREGATED', 'ضمان GL 1010 معزول')}
                </span>
                <div className="font-mono text-xs text-amber-500 font-bold tabular-nums">
                  ~{estimatedDistanceKm} km {t('corridor', 'مسافة الممر')}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <div className="min-w-0">
                <ObsidianSelect
                  locale={locale}
                  label={t('Transport Mode (Sea / Air / Land / Multimodal)', 'وسيلة النقل (بري / بحري / جوي / متعدد الوسائط)')}
                  value={pubTransportMode}
                  onChange={(val) =>
                    setPubTransportMode(val as 'ROAD' | 'SEA' | 'AIR' | 'MULTIMODAL' | 'OTHER')
                  }
                  allowOther
                  customValue={pubCustomTransportMode}
                  onCustomValueChange={setPubCustomTransportMode}
                  customPlaceholder={t('Specify custom transport mode...', 'أدخل وسيلة نقل مخصصة...')}
                  options={[
                    { value: 'ROAD', label: t('Land Overland Fleet (Trucks · CMR)', 'بري / شاحنات (CMR)') },
                    { value: 'SEA', label: t('Sea Freight / Containers (B/L · FEU)', 'بحري / حاويات وتأجير (B/L · FEU)') },
                    { value: 'AIR', label: t('Air Cargo / Charter (e-AWB · ULD)', 'جوي / شحن وULD (e-AWB)') },
                    { value: 'MULTIMODAL', label: t('Multimodal Door-to-Door', 'متعدد الوسائط') },
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <label className="space-y-1.5">
                <span className="font-semibold block">
                  {t('Cargo Title (English) *', 'وصف الشحنة (إنجليزي) *')}
                </span>
                <input
                  required
                  value={pubTitleEn}
                  onChange={(e) => setPubTitleEn(e.target.value)}
                  placeholder="e.g. 24 Pallets Enriched Wheat Flour"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5"
                />
              </label>

              <label className="space-y-1.5">
                <span className="font-semibold block">
                  {t('Cargo Title (Arabic)', 'وصف الشحنة (عربي)')}
                </span>
                <input
                  value={pubTitleAr}
                  onChange={(e) => setPubTitleAr(e.target.value)}
                  placeholder="مثال: 24 طبلية دقيق قمح مدعم"
                  dir="rtl"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5"
                />
              </label>

              <div>
                <GlobalPortCombobox
                  value={originPortCode}
                  onChange={(code, port) => {
                    setOriginPortCode(code);
                    setOriginHubCode(port?.code || code);
                  }}
                  locale={locale}
                  label={t('Global Origin Port / Airport / Border (UN/LOCODE · IATA)', 'ميناء / مطار / منفذ الانطلاق العالمي (UN/LOCODE · IATA)')}
                />
              </div>

              <div>
                <GlobalPortCombobox
                  value={destPortCode}
                  onChange={(code, port) => {
                    setDestPortCode(code);
                    setDestHubCode(port?.code || code);
                  }}
                  locale={locale}
                  label={t('Global Destination Port / Airport / Checkpoint', 'ميناء / مطار / نقطة التسليم العالمية')}
                />
              </div>
            </div>

            {/* Phase 12 Multi-Unit Cargo Manifest (FM-Sheet) & Multi-Line Rate Card Builder */}
            <ManifestAndRateCardBuilder
              locale={locale}
              tenantType={canonicalTenantType}
              isUnNgoZeroFee={isUnNgoTenant}
              equipmentUnits={manifestEquipmentUnits}
              onEquipmentUnitsChange={setManifestEquipmentUnits}
              cargoLines={manifestCargoLines}
              onCargoLinesChange={(lines) => setManifestCargoLines(lines)}
              pricingLines={manifestPricingLines}
              onPricingLinesChange={setManifestPricingLines}
              showStickyCalculator
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
              <div className="min-w-0">
                <ObsidianSelect
                  locale={locale}
                  label={t('Booking Mode', 'نمط الحجز')}
                  value={bookingMode}
                  onChange={(val) => setBookingMode(val as BookingMode)}
                  allowOther
                  customPlaceholder={t('Specify custom booking mode...', 'أدخل نمط حجز مخصص...')}
                  options={[
                    {
                      value: 'PUBLIC_BID',
                      label: t('Public Marketplace Bidding', 'مزايدة في السوق المفتوح'),
                    },
                    {
                      value: 'MANAGED_RATE',
                      label: t('Managed Rate (Instant Book)', 'سعر ثابت (حجز فوري للناقل)'),
                    },
                    {
                      value: 'DIRECT_RENTAL',
                      label: t('Direct Charter', 'تأجير مباشر'),
                    },
                  ]}
                />
              </div>

              <div className="min-w-0">
                <ObsidianSelect
                  locale={locale}
                  label={t('Incoterms 2020', 'شروط التجارة (Incoterms 2020)')}
                  value={pubIncoterm}
                  onChange={(val) => setPubIncoterm(val as 'DPU' | 'CIF' | 'FOB' | 'DAP' | 'DDP')}
                  allowOther
                  customPlaceholder={t('Specify custom Incoterm (e.g. EXW, FCA)...', 'أدخل شرط Incoterm مخصص (مثل EXW، FCA)...')}
                  options={[
                    { value: 'DPU', label: 'DPU (Delivered at Place Unloaded)' },
                    { value: 'CIF', label: 'CIF (Cost, Insurance & Freight)' },
                    { value: 'FOB', label: 'FOB (Free On Board)' },
                    { value: 'DAP', label: 'DAP (Delivered at Place)' },
                    { value: 'DDP', label: 'DDP (Delivered Duty Paid)' },
                  ]}
                />
              </div>

              <div className="min-w-0">
                <EquipmentSelect
                  value={equipmentType}
                  onChange={(code) => setEquipmentType(code)}
                  locale={locale}
                  label={t('Equipment Type (22 Classes)', 'نوع الشاحنة المطلوبة (22 نوعاً)')}
                  compact
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-2">
                <DynamicQuantitySlotsField
                  locale={locale === 'ar' ? 'ar' : 'en'}
                  tenantType={canonicalTenantType}
                  slots={pubQuantitySlots}
                  onChange={setPubQuantitySlots}
                  readOnly={userAccess.isReadOnlyViewer}
                  showEscrow1010Badge
                  compact
                />
              </div>
            </div>

            {/* Shipper Freight Pricing Model & Live Total Quote */}
            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/5 p-4 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-extrabold text-sm text-amber-500">
                    {t('Shipper Freight Pricing Model', 'نموذج تسعير الشحنة للشاحن')}
                  </div>
                  <div className="text-[11px] theme-muted">
                    {t(
                      'Price by Pallet, MT, CBM, KG, Per Load, Corridor, Per KM, or Negotiable — matched automatically with carrier rate cards.',
                      'سعّر شحنتك بالطبالي أو الطن المتري أو المتر المكعب أو الكيلوجرام أو الحمولة الكاملة أو المسار — ليتم ربطها تلقائياً بتسعيرة أصحاب الشاحنات.'
                    )}
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pubPartialLoad}
                    onChange={(e) => setPubPartialLoad(e.target.checked)}
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>{t('Partial / LTL Load', 'حمولة جزئية (LTL)')}</span>
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    'PER_PALLET',
                    'PER_MT',
                    'PER_CBM',
                    'PER_KG',
                    'PER_LOAD',
                    'CORRIDOR_TRIP',
                    'PER_KM',
                    'NEGOTIABLE_QUOTE',
                  ] as TruckPricingMode[]
                ).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setPubPricingMode(mode);
                      if (mode === 'PER_PALLET' && (!pubUnitRate || Number(pubUnitRate) > 200)) setPubUnitRate('32');
                      if (mode === 'PER_MT') setPubUnitRate('28');
                      if (mode === 'PER_CBM') setPubUnitRate('18');
                      if (mode === 'PER_KG') setPubUnitRate('0.035');
                      if (mode === 'PER_KM') setPubUnitRate('2.1');
                    }}
                    className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                      pubPricingMode === mode
                        ? 'bg-amber-500 text-slate-950'
                        : 'border theme-surface theme-muted hover:border-amber-500/60'
                    }`}
                  >
                    {t(TRUCK_PRICING_MODE_LABELS[mode].en, TRUCK_PRICING_MODE_LABELS[mode].ar)}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                {pubPricingMode === 'PER_LOAD' ||
                pubPricingMode === 'CORRIDOR_TRIP' ||
                pubPricingMode === 'NEGOTIABLE_QUOTE' ? (
                  <label className="space-y-1.5">
                    <span className="font-semibold block">
                      {pubPricingMode === 'NEGOTIABLE_QUOTE'
                        ? t(`Reference Target Budget (${currencySpec.symbolEn})`, `الميزانية المرجعية (${currencySpec.symbolAr})`)
                        : t(`Total Freight Offer (${currencySpec.symbolEn})`, `إجمالي سعر الشحنة (${currencySpec.symbolAr})`)}
                    </span>
                    <input
                      type="number"
                      min={1}
                      step="any"
                      value={targetRateDisplay}
                      onChange={(e) => setTargetRateDisplay(e.target.value)}
                      className="theme-input w-full rounded-xl px-3 py-2.5 font-mono"
                      dir="ltr"
                    />
                  </label>
                ) : (
                  <label className="space-y-1.5">
                    <span className="font-semibold block">
                      {t(
                        `Unit Rate (${currencySpec.symbolEn} / ${TRUCK_PRICING_MODE_LABELS[pubPricingMode].en})`,
                        `سعر الوحدة (${currencySpec.symbolAr} / ${TRUCK_PRICING_MODE_LABELS[pubPricingMode].ar})`
                      )}
                    </span>
                    <input
                      type="number"
                      min={0.001}
                      step="any"
                      value={pubUnitRate}
                      onChange={(e) => setPubUnitRate(e.target.value)}
                      className="theme-input w-full rounded-xl px-3 py-2.5 font-mono"
                      dir="ltr"
                    />
                  </label>
                )}

                <div className="md:col-span-2 rounded-xl border theme-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wide theme-muted">
                      {t('Calculated Shipment Quote', 'إجمالي تسعيرة الشحنة المحسوبة')}
                    </div>
                    <div className="text-xs font-semibold">
                      {t(liveQuote.breakdownEn, liveQuote.breakdownAr)}
                    </div>
                  </div>
                  <div className="font-mono text-lg font-extrabold text-amber-500 tabular-nums" dir="ltr">
                    {formatMoney(liveQuote.totalUsdCents)}
                  </div>
                </div>
              </div>

              {/* Smart Matched Trucks & Rate Comparison Engine */}
              {matchedTrucks.length > 0 && (
                <div className="pt-3 border-t border-amber-500/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-xs">
                      {t(
                        'Smart Matched Trucks & Live Rate Comparison',
                        'الشاحنات المطابقة ذكياً ومقارنة الأسعار الفورية'
                      )}
                    </span>
                    <span className="text-[11px] theme-muted">
                      {t(
                        `Top ${matchedTrucks.length} carriers matched across MT, CBM, Pallet, KG & Corridor rate cards`,
                        `أفضل ${matchedTrucks.length} شاحنات مطابقة حسب بطاقات تسعير الناقلين والسعة والمسار`
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {matchedTrucks.map(({ truck, match }) => {
                      const truckPrice = formatTruckPrimaryPrice(truck, formatMoney, locale === 'ar');
                      const delta = match.budgetDeltaUsdCents;
                      return (
                        <div
                          key={truck.id}
                          className={`rounded-xl border p-3 space-y-2 ${
                            match.compatible
                              ? 'border-[var(--border-subtle)] theme-surface'
                              : 'border-rose-500/40 bg-rose-500/5'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-xs truncate">
                                {truck.model}{' '}
                                <span className="font-mono text-[10px] theme-muted">({truck.plate})</span>
                              </div>
                              <div className="text-[10px] theme-muted truncate">
                                {t(
                                  truck.carrier_name_en || 'Verified Carrier',
                                  truck.carrier_name_ar || 'ناقل معتمد'
                                )}{' '}
                                · {truckPrice.modeLabel}
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                                match.compatible
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {match.matchScore}% {t('Match', 'تطابق')}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="theme-muted truncate">
                              {t(match.breakdownEn, match.breakdownAr)}
                            </span>
                            <span className="font-mono font-extrabold text-amber-500 shrink-0" dir="ltr">
                              {formatMoney(match.estimatedTotalUsdCents)}
                            </span>
                          </div>

                          {match.warningsEn.length > 0 && (
                            <div className="text-[10px] text-rose-400">
                              {t(match.warningsEn[0], match.warningsAr[0])}
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[10px] theme-muted">
                              {match.corridorMatched
                                ? t('Exact corridor tariff', 'تعرفة مسار مطابقة')
                                : delta !== null
                                  ? delta <= 0
                                    ? t(
                                        `${formatMoney(Math.abs(delta))} under budget`,
                                        `أقل من الميزانية بـ ${formatMoney(Math.abs(delta))}`
                                      )
                                    : t(
                                        `+${formatMoney(delta)} vs target`,
                                        `+${formatMoney(delta)} عن المستهدف`
                                      )
                                  : t(TRUCK_PRICING_MODE_LABELS[match.appliedMode].en, TRUCK_PRICING_MODE_LABELS[match.appliedMode].ar)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const estUsd = Math.round(match.estimatedTotalUsdCents / 100);
                                setPubPricingMode('CORRIDOR_TRIP');
                                setTargetRateDisplay(String(estUsd));
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 font-bold text-[10px] cursor-pointer"
                            >
                              {t('Apply Carrier Rate', 'اعتماد سعر الشاحنة')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Urgency & Cold-Chain Control */}
            <div className="flex flex-wrap items-center gap-6 text-xs pt-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold theme-muted">{t('Urgency:', 'الأولوية:')}</span>
                {(['STANDARD', 'URGENT', 'CRITICAL'] as UrgencyLevel[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUrgency(u)}
                    className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${urgency === u
                        ? 'bg-amber-500 text-slate-950'
                        : 'border theme-surface theme-muted'
                      }`}
                  >
                    {u}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={requiresTemp}
                  onChange={(e) => setRequiresTemp(e.target.checked)}
                  className="w-4 h-4 accent-amber-500"
                />
                <Thermometer className="w-4 h-4 text-sky-400" />
                <span>{t('Cold-Chain Temperature Control', 'تبريد ومراقبة حرارة')}</span>
              </label>

              {requiresTemp && (
                <label className="inline-flex items-center gap-2">
                  <span className="theme-muted">{t('Target °C:', 'الدرجة المستهدفة °م:')}</span>
                  <input
                    type="number"
                    step="0.5"
                    value={targetTempC}
                    onChange={(e) => setTargetTempC(e.target.value)}
                    className="theme-input w-20 rounded-lg px-2.5 py-1 font-mono"
                    dir="ltr"
                  />
                </label>
              )}
            </div>

            {/* Dynamic SKU / UoM Manifest Rows */}
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">
                  {t('Cargo SKU & Unit-of-Measure Line Items', 'بنود الشحنة والوحدات (SKU / UoM)')}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setSkuRows((prev) => [
                      ...prev,
                      {
                        skuCode: `SKU-${prev.length + 101}`,
                        descriptionEn: '',
                        descriptionAr: '',
                        quantity: 10,
                        uom: 'PALLET',
                        weightKg: 5000,
                      },
                    ])
                  }
                  className="text-xs font-bold text-amber-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('Add SKU Line', 'إضافة بند SKU')}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {skuRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs"
                  >
                    <input
                      value={row.skuCode}
                      onChange={(e) =>
                        setSkuRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, skuCode: e.target.value } : r))
                        )
                      }
                      placeholder="SKU Code"
                      className="theme-input sm:col-span-2 rounded-lg px-2.5 py-2 font-mono"
                      dir="ltr"
                    />
                    <input
                      value={row.descriptionEn}
                      onChange={(e) =>
                        setSkuRows((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, descriptionEn: e.target.value, descriptionAr: e.target.value }
                              : r
                          )
                        )
                      }
                      placeholder={t('Commodity item description', 'وصف الصنف')}
                      className="theme-input sm:col-span-4 rounded-lg px-2.5 py-2"
                    />
                    <input
                      type="number"
                      min={1}
                      value={row.quantity}
                      onChange={(e) =>
                        setSkuRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, quantity: Number(e.target.value) || 1 } : r
                          )
                        )
                      }
                      className="theme-input sm:col-span-2 rounded-lg px-2.5 py-2 font-mono"
                      dir="ltr"
                    />
                    <select
                      value={row.uom}
                      onChange={(e) =>
                        setSkuRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, uom: e.target.value as ShipmentSkuItem['uom'] } : r
                          )
                        )
                      }
                      className="theme-input sm:col-span-2 rounded-lg px-2.5 py-2"
                    >
                      {UOM_OPTIONS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                    <div className="sm:col-span-2 flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        value={row.weightKg}
                        onChange={(e) =>
                          setSkuRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, weightKg: Number(e.target.value) || 100 } : r
                            )
                          )
                        }
                        className="theme-input w-full rounded-lg px-2.5 py-2 font-mono"
                        dir="ltr"
                      />
                      {skuRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSkuRows((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={t('Remove row', 'حذف البند')}
                          className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--border-subtle)]">
              <div className="text-xs theme-muted">
                {t('Ledger Base:', 'القيمة المحاسبية:')}{' '}
                <span className="font-mono font-bold text-amber-500">
                  {formatMoney(toUsdCents(Number(targetRateDisplay) || 1450, currency))}
                </span>
              </div>
              <button
                type="submit"
                disabled={busyId === 'publish' || !userAccess.canSubmitOperationsForms}
                className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
              >
                {!userAccess.canSubmitOperationsForms
                  ? t('Read-Only Viewer Role', 'للقراءة فقط')
                  : busyId === 'publish'
                    ? t('Publishing Shipment...', 'جاري نشر الشحنة...')
                    : t('Publish Shipment to Marketplace', 'نشر الشحنة الآن')}
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: CARRIER BIDS — AWARD / COUNTER / DECLINE */}
        {activeTab === 'BIDS' && (
          <section className="space-y-4">
            {bids.length === 0 ? (
              <div className="lightable-card rounded-2xl p-8 text-center text-xs theme-muted">
                {t('No carrier bids submitted yet.', 'لا توجد عروض ناقلين حالياً.')}
              </div>
            ) : (
              bids.map((bid) => {
                const linkedShipment = shipments.find((s) => s.id === bid.shipmentId);
                const actionable = bid.status === 'SUBMITTED' || bid.status === 'COUNTERED';
                return (
                  <article
                    key={bid.id}
                    className="lightable-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-amber-500" dir="ltr">
                          {linkedShipment?.ref || bid.shipmentId}
                        </span>
                        <span className="theme-muted">·</span>
                        <span className="font-mono font-bold">{bid.status}</span>
                        <span className="theme-muted">·</span>
                        <span className="theme-muted">
                          {bid.transitHoursEstimate}h {t('est. transit', 'زمن العبور')}
                        </span>
                      </div>
                      <div className="font-bold text-base">
                        {t(bid.carrierNameEn, bid.carrierNameAr)}{' '}
                        {bid.truckPlate ? (
                          <span className="font-mono text-xs text-amber-500" dir="ltr">
                            ({bid.truckPlate})
                          </span>
                        ) : null}
                      </div>
                      {linkedShipment && (
                        <div className="text-xs theme-muted">
                          {t(linkedShipment.titleEn, linkedShipment.titleAr)} ·{' '}
                          {t(linkedShipment.route, linkedShipment.routeAr || linkedShipment.route)}
                        </div>
                      )}
                      {bid.notes && <p className="text-xs theme-muted italic">{bid.notes}</p>}
                    </div>

                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 shrink-0">
                      <div className="text-start sm:text-end">
                        <div className="font-mono text-lg font-extrabold text-emerald-500 tabular-nums">
                          {formatMoney(bid.counterRateCents || bid.offeredRateCents)}
                        </div>
                        {bid.counterRateCents && (
                          <div className="text-[11px] theme-muted font-mono">
                            {t('Initial:', 'الأولي:')} {formatMoney(bid.offeredRateCents)}
                          </div>
                        )}
                      </div>

                      {actionable && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            step="any"
                            placeholder={t(`Counter (${currencySpec.symbolEn})`, `مقابل (${currencySpec.symbolAr})`)}
                            value={counterDrafts[bid.id] || ''}
                            onChange={(e) =>
                              setCounterDrafts((prev) => ({ ...prev, [bid.id]: e.target.value }))
                            }
                            className="theme-input w-28 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                            dir="ltr"
                          />
                          <button
                            type="button"
                            disabled={busyId === bid.id}
                            onClick={() => void handleBidDecision(bid, 'COUNTER')}
                            className="px-3 py-1.5 rounded-lg border theme-surface hover:border-amber-500/60 text-xs font-bold whitespace-nowrap cursor-pointer"
                          >
                            {t('Counter', 'عرض مقابل')}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === bid.id}
                            onClick={() => void handleBidDecision(bid, 'AWARD')}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
                          >
                            {t('Award Load', 'ترسية الشحنة')}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === bid.id}
                            onClick={() => void handleBidDecision(bid, 'DECLINE')}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            {t('Decline', 'رفض')}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </section>
        )}

        {/* TAB 4: BROWSE AVAILABLE TRUCKS & DIRECT TRUCK RENTALS */}
        {activeTab === 'RENT_TRUCK' && (
          <section className="space-y-6">
            {/* Direct Rental Composer Drawer (when a truck is selected) */}
            {rentTargetTruck && (
              <form
                onSubmit={handleCreateRental}
                className="lightable-card rounded-2xl p-6 border-amber-500/50 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-amber-500 font-bold">
                      {t('DIRECT TRUCK RENTAL TENDER', 'طلب تأجير شاحنة مباشر')} · {rentTargetTruck.plate}
                    </div>
                    <h3 className="text-base font-extrabold">
                      {rentTargetTruck.model} —{' '}
                      {t(
                        rentTargetTruck.carrier_name_en || rentTargetTruck.driver,
                        rentTargetTruck.carrier_name_ar || rentTargetTruck.driver
                      )}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRentTargetTruck(null)}
                    className="text-xs theme-muted hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('Cancel', 'إلغاء')}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <GlobalPortCombobox
                      value={rentOrigin}
                      onChange={(code) => {
                        if (code) setRentOrigin(code);
                      }}
                      locale={locale}
                      compact
                      label={t('Origin Port / Border / Hub', 'ميناء / منفذ الانطلاق')}
                    />
                  </div>
                  <div>
                    <GlobalPortCombobox
                      value={rentDest}
                      onChange={(code) => {
                        if (code) setRentDest(code);
                      }}
                      locale={locale}
                      compact
                      label={t('Destination Port / Checkpoint', 'ميناء / نقطة الوصول')}
                    />
                  </div>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Charter Days', 'عدد الأيام')}</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={rentDays}
                      onChange={(e) => setRentDays(e.target.value)}
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                      dir="ltr"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">
                      {t(
                        `Proposed Daily Rate (${currencySpec.symbolEn})`,
                        `الأجرة اليومية (${currencySpec.symbolAr})`
                      )}
                    </span>
                    <input
                      type="number"
                      step="any"
                      placeholder={formatMoney(rentTargetTruck.rate)}
                      value={rentDailyDisplay}
                      onChange={(e) => setRentDailyDisplay(e.target.value)}
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                      dir="ltr"
                    />
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={rentNotes}
                    onChange={(e) => setRentNotes(e.target.value)}
                    placeholder={t(
                      'Loading gate schedule, customs documents, or cargo handling notes...',
                      'موعد التحميل، المستندات الجمركية، أو ملاحظات المناولة...'
                    )}
                    className="theme-input flex-1 rounded-xl px-3.5 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busyId === rentTargetTruck.id}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
                  >
                    {t('Send Direct Rental Tender', 'إرسال طلب التأجير المباشر')}
                  </button>
                </div>
              </form>
            )}

            {/* Available Fleet Grid */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold">
                {isUnNgoTenant
                  ? t('Verified Certified Trucks Available for Direct Charter', 'شاحنات معتمدة وموثقة متاحة للتأجير المباشر')
                  : t('Verified Commercial Trucks Available for Direct Charter', 'شاحنات تجارية موثقة متاحة للتأجير المباشر')}
              </h2>
              <div className="w-full sm:w-64">
                <EquipmentSelect
                  value={truckFilterType}
                  onChange={(code) => setTruckFilterType(code)}
                  locale={locale}
                  includeAllOption
                  compact
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {availableTrucks.map((tr) => (
                <article
                  key={tr.id}
                  className="lightable-card rounded-2xl p-5 flex items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-amber-500" dir="ltr">
                        {tr.plate}
                      </span>
                      <span className="theme-muted">·</span>
                      <span className="font-mono">{tr.type}</span>
                      <span className="theme-muted">·</span>
                      <span
                        className={`font-semibold ${tr.status === 'AVAILABLE_NOW' ? 'text-emerald-500' : 'text-amber-500'
                          }`}
                      >
                        {tr.status}
                      </span>
                    </div>
                    <div className="font-bold text-base truncate">{tr.model}</div>
                    <div className="text-xs theme-muted">
                      {t(tr.city_en || 'Yemen', tr.city_ar || 'اليمن')} ·{' '}
                      {t(tr.carrier_name_en || tr.driver, tr.carrier_name_ar || tr.driver)}
                    </div>
                  </div>

                  <div className="text-end shrink-0 space-y-2">
                    <div>
                      <div className="font-mono text-base font-extrabold text-amber-500 tabular-nums">
                        {formatMoney(tr.rate)}
                      </div>
                      <div className="text-[11px] theme-muted">/{t('day', 'يوم')}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRentTargetTruck(tr);
                        setRentDailyDisplay('');
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
                    >
                      {t('Rent / Tender', 'استئجار مباشر')}
                    </button>
                  </div>
                </article>
              ))}
            </div>

            {/* Active Direct Rentals Status Table */}
            {rentals.length > 0 && (
              <div className="lightable-card rounded-2xl p-6 space-y-3">
                <h3 className="text-base font-bold">
                  {t('Direct Truck Rental Tenders', 'طلبات تأجير الشاحنات المباشرة')} ({rentals.length})
                </h3>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {rentals.map((r) => (
                    <div
                      key={r.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold">
                          <span className="font-mono text-amber-500 me-2" dir="ltr">
                            {r.referenceCode}
                          </span>
                          {r.truckPlate} ({r.truckModel}) · {r.originHubCode} → {r.destinationHubCode}
                        </div>
                        <div className="theme-muted">
                          {t(r.carrierNameEn, r.carrierNameAr)} · {r.days} {t('days', 'أيام')} ·{' '}
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            {r.status}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="font-mono font-extrabold text-amber-500 tabular-nums">
                          {formatMoney(r.totalRateCents)}
                        </span>
                        {r.linkedShipmentId && (
                          <Link
                            href={`/shipments/${r.linkedShipmentId}`}
                            className="text-emerald-500 font-bold hover:underline inline-flex items-center gap-1"
                          >
                            <span>{t('Open Live Trip', 'فتح الرحلة الحية')}</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Phase 6: Integrated Per-Operation Chat, Live Camera Capture & Attachments Vault */}
        {shipments.length > 0 && (() => {
          const activeChatShipment =
            shipments.find((s) => s.id === chatShipmentId) || shipments[0];
          if (!activeChatShipment) return null;
          return (
            <section className="space-y-3 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm font-extrabold">
                  {t('Direct Carrier Dispatch Chat & Document Vault', 'المحادثة المباشرة مع الناقلين وخزنة المستندات')}
                </div>
                <select
                  aria-label={t('Select Operation Thread', 'اختر العملية للمحادثة')}
                  value={activeChatShipment.id}
                  onChange={(e) => setChatShipmentId(e.target.value)}
                  className="theme-input rounded-xl px-3 py-1.5 text-xs font-semibold"
                >
                  {shipments.slice(0, 12).map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {sh.ref} — {locale === 'ar' ? sh.titleAr : sh.titleEn}
                    </option>
                  ))}
                </select>
              </div>
              <OperationCommunicationHub
                operationId={activeChatShipment.id}
                operationType="SHIPMENT"
                operationRef={activeChatShipment.ref}
                routeLabel={t(activeChatShipment.route, activeChatShipment.routeAr || activeChatShipment.route)}
                partnerPhone={activeChatShipment.contactPhone || '+967771234567'}
                trackingToken={activeChatShipment.trackingToken}
                compact
              />
            </section>
          );
        })()}
        {activeTab === 'CONTROL_TOWER' && (
          <LiveControlTowerPanel
            mode="SHIPPER"
            onOpenShipmentChat={(id) => {
              setChatShipmentId(id);
              setActiveTab('SHIPMENTS');
            }}
          />
        )}
        {activeTab === 'AI_OPS' && (
          <AiWorkflowsStudioPanel portalRole="SHIPPER" defaultAgent="NOVA" />
        )}
        {activeTab === 'WMS_LOAD' && (
          <WmsLoadBuilderPanel defaultView="LOAD_3D" />
        )}
        {activeTab === 'ESCROW_LEDGER' && (
          <UnifiedAccountingWorkspace mode="SHIPPER" />
        )}
        {activeTab === 'RECORDS' && (
          <UsersAndItemsGovernancePanel
            mode="SHIPPER"
            initialTab="ITEMS"
            onRefreshParent={() => void loadWorkspace()}
          />
        )}

        {docModalOpId && (
          <BrandedDocumentStudioModal
            open={Boolean(docModalOpId)}
            operationId={docModalOpId}
            onClose={() => setDocModalOpId(null)}
          />
        )}

        {paymentModalOp && (
          <PaymentLifecycleModal
            open={Boolean(paymentModalOp)}
            operationId={paymentModalOp.id}
            operationRef={paymentModalOp.ref}
            onClose={() => setPaymentModalOp(null)}
            onUpdated={() => void loadWorkspace()}
            onOpenDocuments={(opId) => {
              setPaymentModalOp(null);
              setDocModalOpId(opId);
            }}
          />
        )}

        {expenseModalShipment && (
          <ShipmentExpensesAndProofModal
            shipment={expenseModalShipment}
            mode="SHIPPER"
            onClose={() => setExpenseModalShipment(null)}
            onUpdated={() => void loadWorkspace()}
          />
        )}

        <ExcelImportModal
          open={importModalOpen}
          defaultEntity="SHIPMENTS"
          onClose={() => setImportModalOpen(false)}
          onCommitted={() => void loadWorkspace()}
        />
      </div>
    </PortalSidebarShell>
  );
}
