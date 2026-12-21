'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Anchor,
  ArrowLeftRight,
  ArrowRight,
  Bookmark,
  Calculator,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  FileCheck2,
  History,
  Layers,
  MessageCircle,
  Plane,
  Repeat2,
  Route,
  ShieldCheck,
  Ship,
  Star,
  Truck,
} from 'lucide-react';
import {
  CARGO_PROFILES,
  CORE_YEMEN_GCC_CURRENCY_CODES,
  CURRENCY_CODES,
  CURRENCY_SPECS,
  DEFAULT_CBM_PER_FEU_RATIO,
  GLOBAL_CURRENCY_CODES,
  POPULAR_CORRIDOR_SHORTCUTS,
  YEMEN_GCC_CURRENCY_CODES,
  calculateTierAwareOperationFees,
  deriveLegacyMetricsFromQuantitySlots,
  estimateCorridorFreight,
  evaluateTruckCargoCompatibility,
  findEquipmentSpec,
  findHubByCode,
  getDefaultQuantitySlotsForTenant,
  resolveWorkspaceActionCapabilities,
  type BackhaulMatchSummary,
  type CargoProfileId,
  type CorridorEstimateResult,
  type CurrencyCode,
  type QuantitySlotEntry,
  type ResolvedFeeSchedule,
  type TierAwareOperationFeeBreakdown,
  type TransportModalityCode,
  type TruckType,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { DynamicQuantitySlotsField } from './DynamicQuantitySlotsField';
import { ObsidianSelect } from './ObsidianSelect';
import { EquipmentSelect } from './EquipmentSelect';

type PublicShippingLineMode = 'LAND' | 'SEA' | 'AIR' | 'MULTIMODAL';

const SHIPPING_LINE_MODES: readonly {
  id: PublicShippingLineMode;
  icon: typeof Truck;
  en: string;
  ar: string;
  subEn: string;
  subAr: string;
}[] = [
  {
    id: 'LAND',
    icon: Truck,
    en: 'Land / Trucks',
    ar: 'بري / شاحنات',
    subEn: 'Overland Fleet & Borders',
    subAr: 'أساطيل برية ومنافذ حدودية',
  },
  {
    id: 'SEA',
    icon: Anchor,
    en: 'Sea / Containers',
    ar: 'بحري / حاويات وتأجير',
    subEn: 'FCL / FEU (49.2 CBM) & Charter',
    subAr: 'حاويات FEU (49.2 م³) وسفن',
  },
  {
    id: 'AIR',
    icon: Plane,
    en: 'Air / Cargo & ULD',
    ar: 'جوي / شحن وULD',
    subEn: 'IATA e-AWB & Cold-Chain',
    subAr: 'شحن جوي e-AWB وسلسلة تبريد',
  },
  {
    id: 'MULTIMODAL',
    icon: Layers,
    en: 'Multimodal',
    ar: 'متعدد الوسائط',
    subEn: 'Sea/Air + Customs + Road',
    subAr: 'بحري/جوي + جمارك + نقل بري',
  },
];

const MODE_CORRIDOR_PRESETS: Record<
  Exclude<PublicShippingLineMode, 'LAND'>,
  readonly {
    id: string;
    originCode: string;
    destCode: string;
    originLabelEn: string;
    originLabelAr: string;
    destLabelEn: string;
    destLabelAr: string;
    labelEn: string;
    labelAr: string;
    distanceKm: number;
    transitHours: number;
    baseUnitUsd: number;
  }[]
> = {
  SEA: [
    {
      id: 'sea-sll-ade',
      originCode: 'OMSLL',
      destCode: 'YEADE',
      originLabelEn: 'Port of Salalah (OMSLL)',
      originLabelAr: 'ميناء صلالة (OMSLL)',
      destLabelEn: 'Port of Aden (YEADE)',
      destLabelAr: 'ميناء عدن (YEADE)',
      labelEn: 'Salalah → Aden (Sea)',
      labelAr: 'صلالة ← عدن (بحري)',
      distanceKm: 1080,
      transitHours: 64,
      baseUnitUsd: 3450,
    },
    {
      id: 'sea-jea-hod',
      originCode: 'AEJEA',
      destCode: 'YEHOD',
      originLabelEn: 'Jebel Ali Port (AEJEA)',
      originLabelAr: 'ميناء جبل علي (AEJEA)',
      destLabelEn: 'Port of Hodeidah (YEHOD)',
      destLabelAr: 'ميناء الحديدة (YEHOD)',
      labelEn: 'Jebel Ali → Hodeidah (Sea)',
      labelAr: 'جبل علي ← الحديدة (بحري)',
      distanceKm: 2420,
      transitHours: 132,
      baseUnitUsd: 4200,
    },
    {
      id: 'sea-jib-ade',
      originCode: 'DJJIB',
      destCode: 'YEADE',
      originLabelEn: 'Port of Djibouti (DJJIB)',
      originLabelAr: 'ميناء جيبوتي (DJJIB)',
      destLabelEn: 'Port of Aden (YEADE)',
      destLabelAr: 'ميناء عدن (YEADE)',
      labelEn: 'Djibouti → Aden (Feeder)',
      labelAr: 'جيبوتي ← عدن (تغذية بحرية)',
      distanceKm: 265,
      transitHours: 24,
      baseUnitUsd: 1950,
    },
    {
      id: 'sea-jed-mkx',
      originCode: 'SAJED',
      destCode: 'YEMKX',
      originLabelEn: 'Jeddah Islamic Port (SAJED)',
      originLabelAr: 'ميناء جدة الإسلامي (SAJED)',
      destLabelEn: 'Port of Mukalla (YEMKX)',
      destLabelAr: 'ميناء المكلا (YEMKX)',
      labelEn: 'Jeddah → Mukalla (Sea)',
      labelAr: 'جدة ← المكلا (بحري)',
      distanceKm: 1790,
      transitHours: 96,
      baseUnitUsd: 3850,
    },
  ],
  AIR: [
    {
      id: 'air-dxb-ade',
      originCode: 'DXB',
      destCode: 'ADE',
      originLabelEn: 'Dubai Intl Cargo (DXB)',
      originLabelAr: 'مطار دبي للشحن (DXB)',
      destLabelEn: 'Aden Intl Airport (ADE)',
      destLabelAr: 'مطار عدن الدولي (ADE)',
      labelEn: 'Dubai (DXB) → Aden (ADE)',
      labelAr: 'دبي (DXB) ← عدن (ADE)',
      distanceKm: 1740,
      transitHours: 8,
      baseUnitUsd: 3.4,
    },
    {
      id: 'air-ruh-sah',
      originCode: 'RUH',
      destCode: 'SAH',
      originLabelEn: 'Riyadh Cargo (RUH)',
      originLabelAr: 'مطار الرياض للشحن (RUH)',
      destLabelEn: "Sana'a Intl Airport (SAH)",
      destLabelAr: 'مطار صنعاء الدولي (SAH)',
      labelEn: "Riyadh (RUH) → Sana'a (SAH)",
      labelAr: 'الرياض (RUH) ← صنعاء (SAH)',
      distanceKm: 1120,
      transitHours: 6,
      baseUnitUsd: 2.9,
    },
    {
      id: 'air-amm-ade',
      originCode: 'AMM',
      destCode: 'ADE',
      originLabelEn: 'Amman Cargo (AMM)',
      originLabelAr: 'مطار عمّان للشحن (AMM)',
      destLabelEn: 'Aden Intl Airport (ADE)',
      destLabelAr: 'مطار عدن الدولي (ADE)',
      labelEn: 'Amman (AMM) → Aden (ADE)',
      labelAr: 'عمّان (AMM) ← عدن (ADE)',
      distanceKm: 2240,
      transitHours: 10,
      baseUnitUsd: 3.85,
    },
    {
      id: 'air-jib-sah',
      originCode: 'JIB',
      destCode: 'SAH',
      originLabelEn: 'Djibouti Cargo (JIB)',
      originLabelAr: 'مطار جيبوتي للشحن (JIB)',
      destLabelEn: "Sana'a Intl Airport (SAH)",
      destLabelAr: 'مطار صنعاء الدولي (SAH)',
      labelEn: "Djibouti (JIB) → Sana'a (SAH)",
      labelAr: 'جيبوتي (JIB) ← صنعاء (SAH)',
      distanceKm: 410,
      transitHours: 4,
      baseUnitUsd: 2.45,
    },
  ],
  MULTIMODAL: [
    {
      id: 'mm-sll-sah',
      originCode: 'OMSLL',
      destCode: 'YE-SAH-HUB',
      originLabelEn: 'Port of Salalah (OMSLL)',
      originLabelAr: 'ميناء صلالة (OMSLL)',
      destLabelEn: "Sana'a Logistics Hub",
      destLabelAr: 'مركز لوجستيات صنعاء',
      labelEn: "Salalah → Sana'a (Sea+Road)",
      labelAr: 'صلالة ← صنعاء (بحري+بري)',
      distanceKm: 1460,
      transitHours: 96,
      baseUnitUsd: 4850,
    },
    {
      id: 'mm-jea-ade-sah',
      originCode: 'AEJEA',
      destCode: 'YE-SAH-HUB',
      originLabelEn: 'Jebel Ali Port (AEJEA)',
      originLabelAr: 'ميناء جبل علي (AEJEA)',
      destLabelEn: "Sana'a Logistics Hub",
      destLabelAr: 'مركز لوجستيات صنعاء',
      labelEn: "Jebel Ali → Sana'a (DPU)",
      labelAr: 'جبل علي ← صنعاء (متعدد)',
      distanceKm: 2790,
      transitHours: 156,
      baseUnitUsd: 5900,
    },
    {
      id: 'mm-jib-tai',
      originCode: 'DJJIB',
      destCode: 'YEADE',
      originLabelEn: 'Port of Djibouti (DJJIB)',
      originLabelAr: 'ميناء جيبوتي (DJJIB)',
      destLabelEn: 'Port of Aden (YEADE)',
      destLabelAr: 'ميناء عدن (YEADE)',
      labelEn: 'Djibouti → Aden / Taiz (DPU)',
      labelAr: 'جيبوتي ← عدن / تعز (متعدد)',
      distanceKm: 480,
      transitHours: 42,
      baseUnitUsd: 2950,
    },
  ],
};

const INCOTERMS_2020_OPTIONS = [
  { value: 'DPU', label: 'DPU — Delivered at Place Unloaded' },
  { value: 'CIF', label: 'CIF — Cost, Insurance & Freight' },
  { value: 'FOB', label: 'FOB — Free On Board' },
  { value: 'DAP', label: 'DAP — Delivered at Place' },
  { value: 'DDP', label: 'DDP — Delivered Duty Paid' },
] as const;

interface CorridorRateEstimatorProps {
  initialOriginCode?: string;
  initialDestinationCode?: string;
}

type EstimateApiPayload = CorridorEstimateResult & {
  roadDistanceKm?: number;
  backhaulMatches?: BackhaulMatchSummary;
  feeSchedule?: ResolvedFeeSchedule;
  tierAwareFees?: TierAwareOperationFeeBreakdown;
};

interface SavedRecentRoute {
  id: string;
  originHubCode: string;
  destinationHubCode: string;
  waypointHubCode?: string;
  equipmentCode: string;
  weightTons: number;
  urgency: UrgencyLevel;
  cargoProfile: CargoProfileId;
  savedAt: number;
}

const RECENT_ROUTES_STORAGE_KEY = 'trucker_os_recent_routes_v1';
const FAVORITE_TRUCKS_STORAGE_KEY = 'trucker_os_favorite_trucks_v1';

export function CorridorRateEstimator({
  initialOriginCode = 'YE-HOD',
  initialDestinationCode = 'YE-SAH',
}: CorridorRateEstimatorProps) {
  const { locale, currency, setCurrency, formatMoney, fxRates, feeSchedule, authFetch, user } = useTrucker();
  const isAr = locale === 'ar';
  const userAccess = useMemo(
    () =>
      user
        ? resolveWorkspaceActionCapabilities(user.tenant_type, user.role, user.active_role)
        : null,
    [user]
  );

  const [shippingMode, setShippingMode] = useState<PublicShippingLineMode>('LAND');
  const [origin, setOrigin] = useState(initialOriginCode);
  const [dest, setDest] = useState(initialDestinationCode);
  const [originPortLabel, setOriginPortLabel] = useState('');
  const [destPortLabel, setDestPortLabel] = useState('');
  const [waypoint, setWaypoint] = useState('');
  const [showWaypoint, setShowWaypoint] = useState(false);
  const [equipment, setEquipment] = useState<string>('FLATBED_12M');
  const [cargoProfile, setCargoProfile] = useState<CargoProfileId | 'OTHER'>('GENERAL_DRY');
  const [customCargoProfile, setCustomCargoProfile] = useState('');
  const [incoterm2020, setIncoterm2020] = useState<string>('DPU');
  const [customIncoterm, setCustomIncoterm] = useState('');
  const [quantitySlots, setQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant('FREIGHT_FORWARDER_3PL', 'ROAD')
  );
  const derivedQty = useMemo(
    () => deriveLegacyMetricsFromQuantitySlots(quantitySlots, DEFAULT_CBM_PER_FEU_RATIO),
    [quantitySlots]
  );
  const weightTons = Math.max(1, Math.round(derivedQty.weight_mt || 24));
  const [urgency, setUrgency] = useState<UrgencyLevel>('STANDARD');
  const [compareCurrency, setCompareCurrency] = useState<CurrencyCode>('AED');
  const [apiEstimate, setApiEstimate] = useState<EstimateApiPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedQuote, setCopiedQuote] = useState(false);

  const handleSelectShippingMode = (nextMode: PublicShippingLineMode) => {
    setShippingMode(nextMode);
    if (nextMode === 'LAND') {
      setOrigin('YE-HOD');
      setDest('YE-SAH');
      setOriginPortLabel('');
      setDestPortLabel('');
      setQuantitySlots(getDefaultQuantitySlotsForTenant('CARRIER_FLEET', 'ROAD'));
      return;
    }
    const preset = MODE_CORRIDOR_PRESETS[nextMode][0];
    if (preset) {
      setOrigin(preset.originCode);
      setDest(preset.destCode);
      setOriginPortLabel(isAr ? preset.originLabelAr : preset.originLabelEn);
      setDestPortLabel(isAr ? preset.destLabelAr : preset.destLabelEn);
    }
    const modalityArg: TransportModalityCode =
      nextMode === 'SEA' ? 'SEA' : nextMode === 'AIR' ? 'AIR' : 'SEA';
    setQuantitySlots(
      nextMode === 'MULTIMODAL'
        ? [
            { unit_code: '40FT_REEFER', quantity: 1 },
            { unit_code: 'CBM', quantity: DEFAULT_CBM_PER_FEU_RATIO },
            { unit_code: 'MT', quantity: 22 },
          ]
        : getDefaultQuantitySlotsForTenant('FREIGHT_FORWARDER_3PL', modalityArg)
    );
  };

  // Persisted Recent Routes & Favorite Truck Types
  const [recentRoutes, setRecentRoutes] = useState<SavedRecentRoute[]>([]);
  const [favoriteTrucks, setFavoriteTrucks] = useState<string[]>([
    'FLATBED_12M',
    'REEFER_53',
    'CURTAINSIDE',
  ]);

  useEffect(() => {
    try {
      const rawRoutes = window.localStorage.getItem(RECENT_ROUTES_STORAGE_KEY);
      if (rawRoutes) {
        const parsed = JSON.parse(rawRoutes) as SavedRecentRoute[];
        if (Array.isArray(parsed)) setRecentRoutes(parsed.slice(0, 6));
      }
      const rawFavs = window.localStorage.getItem(FAVORITE_TRUCKS_STORAGE_KEY);
      if (rawFavs) {
        const parsedFavs = JSON.parse(rawFavs) as string[];
        if (Array.isArray(parsedFavs) && parsedFavs.length > 0) {
          setFavoriteTrucks(parsedFavs.slice(0, 8));
        }
      }
    } catch {
      // Ignore storage access errors in restricted iframes
    }
  }, []);

  function persistRecentRoute(entry: Omit<SavedRecentRoute, 'id' | 'savedAt'>) {
    const id = `${entry.originHubCode}_${entry.destinationHubCode}_${entry.equipmentCode}`;
    setRecentRoutes((prev) => {
      const next: SavedRecentRoute[] = [
        { ...entry, id, savedAt: Date.now() },
        ...prev.filter((r) => r.id !== id),
      ].slice(0, 5);
      try {
        window.localStorage.setItem(RECENT_ROUTES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }

  function handleToggleFavoriteTruck(code: TruckType) {
    setFavoriteTrucks((prev) => {
      const exists = prev.includes(code);
      const next = exists ? prev.filter((c) => c !== code) : [code, ...prev].slice(0, 8);
      try {
        window.localStorage.setItem(FAVORITE_TRUCKS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }

  // Synchronous local calculation so UI updates with zero flicker
  const localEstimate = useMemo(
    () =>
      estimateCorridorFreight({
        originHubCode: origin,
        destinationHubCode: dest,
        waypointHubCode: showWaypoint && waypoint ? waypoint : undefined,
        equipmentType: equipment,
        weightTons,
        urgency,
        fxRates,
        platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
        quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
      }),
    [origin, dest, waypoint, showWaypoint, equipment, weightTons, urgency, fxRates, feeSchedule]
  );

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      authFetch('/v2/marketplace/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin_hub_code: origin,
          destination_hub_code: dest,
          waypoint_hub_code: showWaypoint && waypoint ? waypoint : undefined,
          truck_type: equipment,
          weight_tons: weightTons,
          urgency,
          quickpay_elected: true,
        }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: EstimateApiPayload | null) => {
          if (active && data) setApiEstimate(data);
        })
        .catch(() => {
          // Local shared-contracts calculation keeps UI accurate offline
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 140);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authFetch, origin, dest, waypoint, showWaypoint, equipment, weightTons, urgency, feeSchedule.tierCode]);

  const estimate: EstimateApiPayload =
    apiEstimate &&
    apiEstimate.originHubCode === origin &&
    apiEstimate.destinationHubCode === dest &&
    apiEstimate.equipmentType === equipment &&
    apiEstimate.urgency === urgency
      ? apiEstimate
      : localEstimate;

  const activeSchedule = estimate.feeSchedule || feeSchedule;
  const activeTierFees = useMemo(
    () =>
      estimate.tierAwareFees ||
      calculateTierAwareOperationFees({
        grossAmountCents: estimate.estimatedTotalCents,
        schedule: activeSchedule,
        quickpayElected: true,
      }),
    [estimate.tierAwareFees, estimate.estimatedTotalCents, activeSchedule]
  );
  const potentialProSavingsCents = useMemo(() => {
    // Compare Starter (0 discount) against Fleet Pro (-100 bps marketplace, -75 bps quickpay)
    return Math.round((estimate.estimatedTotalCents * 175) / 10_000);
  }, [estimate.estimatedTotalCents]);

  const activeEquipmentSpec = useMemo(() => findEquipmentSpec(equipment), [equipment]);

  // Mode-aware integer-cent calculation for SEA, AIR, and MULTIMODAL lines (LAND uses corridor engine above)
  const modeQuoteSummary = useMemo(() => {
    const urgencyMult = urgency === 'CRITICAL' ? 1.28 : urgency === 'URGENT' ? 1.14 : 1.0;
    if (shippingMode === 'LAND') {
      return {
        totalCents: estimate.estimatedTotalCents,
        distanceKm: estimate.distanceKm,
        transitHours: estimate.estimatedTransitHours,
        rows: [
          {
            key: 'base',
            labelEn: `Base Road Linehaul (${estimate.distanceKm.toLocaleString('en-US')} km · ${weightTons}t)`,
            labelAr: `النقل البري الأساسي (${estimate.distanceKm.toLocaleString('en-US')} كم · ${weightTons} طن)`,
            cents: estimate.breakdownCents.baseLinehaulCents,
          },
          {
            key: 'customs',
            labelEn: 'Cross-Border Customs & Transit Filing',
            labelAr: 'رسوم التخليص الجمركي والعبور الحدودي',
            cents: estimate.breakdownCents.crossBorderCustomsFeeCents,
          },
          {
            key: 'terrain',
            labelEn: estimate.requiresSeaAirFeeder
              ? 'Mountain / Port Handling & Socotra Sea-Air Feeder'
              : 'Mountain Grade / Terrain & Seaport Handling',
            labelAr: estimate.requiresSeaAirFeeder
              ? 'تضاريس / مناولة ميناء وشحن مغذي لسقطرى'
              : 'معامل المرتفعات الجبلية ومناولة الموانئ',
            cents: estimate.breakdownCents.terrainAndPortSurchargeCents,
          },
          {
            key: 'reefer',
            labelEn: 'Cold-Chain Reefer & Coastal Heat Diesel',
            labelAr: 'سلسلة التبريد وديزل البراد لحرارة الساحل',
            cents: estimate.breakdownCents.coldChainReeferCents,
          },
          {
            key: 'urgency',
            labelEn: `Priority Dispatch Tier (${urgency})`,
            labelAr: `أولوية التسيير والتنفيذ (${urgency})`,
            cents: estimate.breakdownCents.urgencyAdjustmentCents,
          },
        ],
        advisoryEn: estimate.customsAdvisor.notesEn,
        advisoryAr: estimate.customsAdvisor.notesAr,
        clearanceHours: estimate.customsAdvisor.estimatedClearanceHours,
      };
    }

    const presets = MODE_CORRIDOR_PRESETS[shippingMode];
    const matchedPreset =
      presets.find((p) => p.originCode === origin && p.destCode === dest) || presets[0];

    if (shippingMode === 'SEA') {
      const feus = Math.max(0.5, derivedQty.feu_equivalent || Math.max(1, (derivedQty.volume_cbm || DEFAULT_CBM_PER_FEU_RATIO) / DEFAULT_CBM_PER_FEU_RATIO));
      const oceanFreightCents = Math.round(feus * matchedPreset.baseUnitUsd * 100 * urgencyMult);
      const thcStevedoringCents = Math.round(feus * 420 * 100);
      const warRiskCents = Math.round(oceanFreightCents * 0.045);
      const portClearanceCents = Math.round(feus * 380 * 100);
      const totalCents = oceanFreightCents + thcStevedoringCents + warRiskCents + portClearanceCents;
      return {
        totalCents,
        distanceKm: matchedPreset.distanceKm,
        transitHours: matchedPreset.transitHours,
        rows: [
          {
            key: 'base',
            labelEn: `Ocean Container / Charter Freight (${feus.toFixed(2)} FEU · ${DEFAULT_CBM_PER_FEU_RATIO} CBM/FEU)`,
            labelAr: `الشحن البحري / الحاويات (${feus.toFixed(2)} FEU · معامل 49.2 م³/FEU)`,
            cents: oceanFreightCents,
          },
          {
            key: 'thc',
            labelEn: 'Quayside Stevedoring, Shunting & Port Outturn Tally',
            labelAr: 'مناولة الرصيف والقطر ومحضر الفرز على الرصيف',
            cents: thcStevedoringCents,
          },
          {
            key: 'war_risk',
            labelEn: 'Red Sea / Gulf of Aden Marine & War-Risk Cover',
            labelAr: 'التأمين البحري وتغطية مخاطر الحرب (البحر الأحمر / خليج عدن)',
            cents: warRiskCents,
          },
          {
            key: 'customs',
            labelEn: `Port Customs Clearance & Direct Release (${incoterm2020})`,
            labelAr: `تخليص الميناء وأمر الإفراج المباشر (${incoterm2020})`,
            cents: portClearanceCents,
          },
        ],
        advisoryEn: `Ocean container & charter line locked at ${DEFAULT_CBM_PER_FEU_RATIO} CBM/FEU under ${incoterm2020}. Requires Master B/L, Packing List, COO, and Quayside Outturn Tally.`,
        advisoryAr: `الشحن البحري والحاويات مضبوط على معامل ${DEFAULT_CBM_PER_FEU_RATIO} م³/FEU وفق شرط ${incoterm2020}. يتطلب بوليصة شحن بحري B/L، قائمة تعبئة، شهادة منشأ، ومحضر فرز الرصيف.`,
        clearanceHours: 18,
      };
    }

    if (shippingMode === 'AIR') {
      const actualKg = Math.max(100, derivedQty.weight_kg || weightTons * 1000);
      const volKg = Math.round((derivedQty.volume_cbm || 0) * 167);
      const chargeableKg = Math.max(actualKg, volKg);
      const airFreightCents = Math.round(chargeableKg * matchedPreset.baseUnitUsd * 100 * urgencyMult);
      const uldHandlingCents = Math.round(Math.max(1, Math.ceil(chargeableKg / 1500)) * 260 * 100);
      const securityAwbCents = 18500;
      const airportClearanceCents = 32000;
      const totalCents = airFreightCents + uldHandlingCents + securityAwbCents + airportClearanceCents;
      return {
        totalCents,
        distanceKm: matchedPreset.distanceKm,
        transitHours: matchedPreset.transitHours,
        rows: [
          {
            key: 'base',
            labelEn: `Air Freight (${chargeableKg.toLocaleString('en-US')} kg chargeable · IATA 167 kg/CBM)`,
            labelAr: `الشحن الجوي (${chargeableKg.toLocaleString('en-US')} كجم خاضع للشحن · معيار IATA)`,
            cents: airFreightCents,
          },
          {
            key: 'uld',
            labelEn: 'Airport ULD Build-Up & Cold-Chain Ramp Handling',
            labelAr: 'مناولة وحدات ULD وسلسلة التبريد في ساحة المطار',
            cents: uldHandlingCents,
          },
          {
            key: 'awb',
            labelEn: 'IATA e-AWB Issuance, Screening & Security Surcharge',
            labelAr: 'إصدار بوليصة e-AWB والفحص الأمني الجوي',
            cents: securityAwbCents,
          },
          {
            key: 'customs',
            labelEn: `Airport Express Customs Release (${incoterm2020})`,
            labelAr: `الإفراج الجمركي الجوي السريع (${incoterm2020})`,
            cents: airportClearanceCents,
          },
        ],
        advisoryEn: `Air cargo priced on IATA chargeable weight (${chargeableKg.toLocaleString('en-US')} kg = max(actual ${actualKg.toLocaleString('en-US')} kg, volumetric ${volKg.toLocaleString('en-US')} kg)) under ${incoterm2020}. Requires IATA e-AWB, COA/COPP for pharma, and cold-chain thermal logger.`,
        advisoryAr: `يُحتسب الشحن الجوي بالوزن الخاضع للشحن (${chargeableKg.toLocaleString('en-US')} كجم وفق معادلة IATA 167 كجم/م³) تحت شرط ${incoterm2020}. يتطلب بوليصة e-AWB وشهادات الدفعات والتبريد.`,
        clearanceHours: 6,
      };
    }

    // MULTIMODAL (Ocean/Main Leg + Port Release + Overland Road Drayage + Checkpoint Clearance)
    const feus = Math.max(1, derivedQty.feu_equivalent || Math.max(1, (derivedQty.volume_cbm || DEFAULT_CBM_PER_FEU_RATIO) / DEFAULT_CBM_PER_FEU_RATIO));
    const mainLegCents = Math.round(feus * matchedPreset.baseUnitUsd * 0.62 * 100 * urgencyMult);
    const portReleaseCents = Math.round(feus * 480 * 100);
    const roadDrayageCents = Math.round(feus * matchedPreset.baseUnitUsd * 0.34 * 100 * urgencyMult);
    const checkpointCents = Math.round(feus * 390 * 100);
    const totalCents = mainLegCents + portReleaseCents + roadDrayageCents + checkpointCents;
    return {
      totalCents,
      distanceKm: matchedPreset.distanceKm,
      transitHours: matchedPreset.transitHours,
      rows: [
        {
          key: 'base',
          labelEn: `Main Ocean/Air Leg (${feus.toFixed(2)} FEU · ${DEFAULT_CBM_PER_FEU_RATIO} CBM/FEU)`,
          labelAr: `المرحلة البحرية/الجوية الرئيسية (${feus.toFixed(2)} FEU · 49.2 م³/FEU)`,
          cents: mainLegCents,
        },
        {
          key: 'port',
          labelEn: 'Port Clearance, Exemption & Direct Release Order',
          labelAr: 'التخليص بالميناء والإعفاء وأمر الإفراج المباشر',
          cents: portReleaseCents,
        },
        {
          key: 'drayage',
          labelEn: `Inland Overland Drayage & Mountain Transit (${incoterm2020})`,
          labelAr: `النقل البري الداخلي وعبور المرتفعات (${incoterm2020})`,
          cents: roadDrayageCents,
        },
        {
          key: 'checkpoint',
          labelEn: 'Border & Inland Checkpoints (Shahen / Afar / Dhamar)',
          labelAr: 'تخليص المنافذ ونقاط التفتيش (شحن / عفار / ذمار)',
          cents: checkpointCents,
        },
      ],
      advisoryEn: `End-to-end Multimodal (${incoterm2020}) combining Master B/L, Port Direct Release Order, and Overland CMR with 1010 escrow segregation across sea, border, and inland legs.`,
      advisoryAr: `نقل متعدد الوسائط (${incoterm2020}) يجمع بين بوليصة الشحن البحري B/L وأمر الإفراج المباشر وسند النقل البري CMR مع عزل الضمان المحاسبي 1010 عبر جميع المراحل.`,
      clearanceHours: 24,
    };
  }, [shippingMode, estimate, weightTons, urgency, origin, dest, derivedQty, incoterm2020]);

  const effectiveTotalCents = modeQuoteSummary.totalCents;
  const effectiveTierFees = useMemo(
    () =>
      calculateTierAwareOperationFees({
        grossAmountCents: effectiveTotalCents,
        schedule: activeSchedule,
        quickpayElected: true,
      }),
    [effectiveTotalCents, activeSchedule]
  );
  const effectiveProSavingsCents = useMemo(
    () => Math.round((effectiveTotalCents * 175) / 10_000),
    [effectiveTotalCents]
  );
  const showFleetProUpsell =
    shippingMode === 'LAND' && (!userAccess || userAccess.canSeeCarrierCommissionUpsells);

  // Smart Truck-to-Cargo & Corridor Compatibility Engine
  const compatibilityItems = useMemo(
    () =>
      shippingMode === 'LAND'
        ? evaluateTruckCargoCompatibility({
            equipmentCode: equipment,
            cargoProfile: cargoProfile === 'OTHER' ? 'GENERAL_DRY' : cargoProfile,
            weightTons,
            originHub: estimate.originHub,
            destinationHub: estimate.destinationHub,
            routeStops: estimate.routeStops,
          })
        : [],
    [shippingMode, equipment, cargoProfile, weightTons, estimate.originHub, estimate.destinationHub, estimate.routeStops]
  );

  function handleSwap() {
    setOrigin(dest);
    setDest(origin);
  }

  function handleSaveCurrentRoute() {
    persistRecentRoute({
      originHubCode: origin,
      destinationHubCode: dest,
      waypointHubCode: showWaypoint && waypoint ? waypoint : undefined,
      equipmentCode: equipment,
      weightTons,
      urgency,
      cargoProfile: cargoProfile === 'OTHER' ? 'GENERAL_DRY' : cargoProfile,
    });
  }

  function applySavedRoute(saved: SavedRecentRoute) {
    setShippingMode('LAND');
    setOrigin(saved.originHubCode);
    setDest(saved.destinationHubCode);
    if (saved.waypointHubCode) {
      setWaypoint(saved.waypointHubCode);
      setShowWaypoint(true);
    } else {
      setWaypoint('');
      setShowWaypoint(false);
    }
    setEquipment(saved.equipmentCode);
    setQuantitySlots([
      { unit_code: 'FLATBED', quantity: 1 },
      { unit_code: 'MT', quantity: saved.weightTons || 24 },
      { unit_code: 'CBM', quantity: 48 },
    ]);
    setUrgency(saved.urgency);
    setCargoProfile(saved.cargoProfile);
  }

  // Bilingual Multi-Currency Shareable Quote Summary
  const shareQuoteText = useMemo(() => {
    const stopsLine = estimate.routeStops
      .map((s) => (isAr ? s.name_ar : s.name_en))
      .join(isAr ? ' ← ' : ' → ');
    const usd = estimate.currencies.USD;
    const sar = estimate.currencies.SAR;
    const yerAden = estimate.currencies.YER_ADEN;
    const yerSanaa = estimate.currencies.YER_SANAA;
    const extraCode: CurrencyCode =
      !(CORE_YEMEN_GCC_CURRENCY_CODES as readonly string[]).includes(currency)
        ? currency
        : compareCurrency;
    const extraConv = estimate.currencies[extraCode];
    const extraSpec = CURRENCY_SPECS[extraCode];
    if (isAr) {
      return [
        `عرض سعر فوري — منصة تراكر أُو إس (trucker-ye.online)`,
        `المسار: ${stopsLine}`,
        `المسافة: ${estimate.distanceKm.toLocaleString('en-US')} كم · المدة التقديرية: ~${estimate.estimatedTransitHours} ساعة`,
        `نوع الشاحنة: ${activeEquipmentSpec.nameAr} · الوزن: ${weightTons} طن · الأولوية: ${urgency}`,
        `التكلفة التقديرية متعددة العملات:`,
        `- الدولار (USD): ${usd.formattedAr}`,
        `- الريال السعودي (SAR): ${sar.formattedAr}`,
        `- الريال اليمني (عدن): ${yerAden.formattedAr}`,
        `- الريال اليمني (صنعاء): ${yerSanaa.formattedAr}`,
        ...(extraConv ? [`- ${extraSpec.nameAr} (${extraCode}): ${extraConv.formattedAr}`] : []),
      ].join('\n');
    }
    return [
      `Trucker OS Corridor Quote (trucker-ye.online)`,
      `Route: ${stopsLine}`,
      `Distance: ${estimate.distanceKm.toLocaleString('en-US')} km · Transit: ~${estimate.estimatedTransitHours}h`,
      `Equipment: ${activeEquipmentSpec.nameEn} · Payload: ${weightTons}t · Urgency: ${urgency}`,
      `Multi-Currency Estimate:`,
      `- USD: ${usd.formattedEn}`,
      `- SAR: ${sar.formattedEn}`,
      `- YER (Aden): ${yerAden.formattedEn}`,
      `- YER (Sana'a): ${yerSanaa.formattedEn}`,
      ...(extraConv ? [`- ${extraCode} (${extraSpec.nameEn}): ${extraConv.formattedEn}`] : []),
    ].join('\n');
  }, [estimate, activeEquipmentSpec, weightTons, urgency, isAr, currency, compareCurrency]);

  const whatsappShareHref = useMemo(
    () => `https://wa.me/?text=${encodeURIComponent(shareQuoteText)}`,
    [shareQuoteText]
  );

  async function handleCopyQuote() {
    try {
      await navigator.clipboard.writeText(shareQuoteText);
      setCopiedQuote(true);
      handleSaveCurrentRoute();
      setTimeout(() => setCopiedQuote(false), 2200);
    } catch {
      // Fallback copy via textarea for restricted iframe sandboxes
      const ta = document.createElement('textarea');
      ta.value = shareQuoteText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopiedQuote(true);
        handleSaveCurrentRoute();
        setTimeout(() => setCopiedQuote(false), 2200);
      } finally {
        document.body.removeChild(ta);
      }
    }
  }

  const cargoOptions = useMemo(
    () =>
      CARGO_PROFILES.map((cp) => ({
        value: cp.id,
        label: isAr ? cp.labelAr : cp.labelEn,
      })),
    [isAr]
  );

  const breakdownRows = modeQuoteSummary.rows;

  const backhaul = apiEstimate?.backhaulMatches;

  return (
    <section
      id="rate-estimator"
      className="lightable-card scroll-mt-24 relative w-full max-w-full rounded-2xl p-5 sm:p-7"
    >
      <div id="corridor-estimator" className="sr-only scroll-mt-24" />

      {/* Header Row */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-500">
            <Calculator className="h-4 w-4 shrink-0" />
            <span>
              {isAr
                ? 'حاسبة الشحن الموحدة — بري، بحري، جوي ومتعدد الوسائط (موانئ ومطارات ومنافذ عالمية)'
                : 'Unified Shipping Calculator — Air, Sea, Land & Multimodal Global Ports'}
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold text-[var(--text-primary)] sm:text-2xl">
            {isAr
              ? 'تسعير فوري متعدد العملات مع الموانئ العالمية وIncoterms 2020'
              : 'Instant Multi-Currency Quote with Global Ports & Incoterms® 2020'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            {isAr
              ? 'قارن خطوط الشحن البري والبحري (49.2 م³/FEU) والجوي (ULD/e-AWB) ومتعدد الوسائط بوحدات كمية ديناميكية وخيار "أخرى" وتوازن محاسبي US GAAP.'
              : 'Estimate Land, Sea (49.2 CBM/FEU), Air (ULD/e-AWB), and Multimodal lanes with dynamic unit slots, custom "Other" entries, Incoterms 2020, and US GAAP 1010 escrow clarity.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] shrink-0">
          <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
            {modeQuoteSummary.distanceKm.toLocaleString('en-US')} km
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
            ~{modeQuoteSummary.transitHours}h
          </span>
          <span aria-hidden="true">·</span>
          <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-400">
            {shippingMode} · {incoterm2020 === 'OTHER' ? customIncoterm || 'OTHER' : incoterm2020}
          </span>
        </div>
      </div>

      {/* Explicit Transport Mode / Shipping Line Switcher (LAND | SEA | AIR | MULTIMODAL) */}
      <div className="mb-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
        {SHIPPING_LINE_MODES.map((m) => {
          const Icon = m.icon;
          const active = shippingMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => handleSelectShippingMode(m.id)}
              className={`rounded-xl border px-3 py-2.5 text-start transition-colors cursor-pointer ${
                active
                  ? 'border-amber-400 bg-amber-500 text-slate-950 shadow-md'
                  : 'border-amber-500/25 bg-slate-950/85 text-slate-200 hover:border-amber-400/60 hover:bg-amber-500/10'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{isAr ? m.ar : m.en}</span>
              </div>
              <div
                className={`mt-0.5 truncate text-[10px] font-medium ${
                  active ? 'text-slate-900/80' : 'text-slate-400'
                }`}
              >
                {isAr ? m.subAr : m.subEn}
              </div>
            </button>
          );
        })}
      </div>

      {/* Mode-Aware Corridor Presets + Saved Recent Routes + Favorite Trucks */}
      <div className="mb-5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-[11px] font-semibold text-[var(--text-secondary)]">
            {isAr ? 'ممرات جاهزة:' : 'Quick Corridors:'}
          </span>
          {shippingMode === 'LAND'
            ? POPULAR_CORRIDOR_SHORTCUTS.map((sc) => {
                const isActive =
                  origin === sc.originHubCode && dest === sc.destinationHubCode && !showWaypoint;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      setOrigin(sc.originHubCode);
                      setDest(sc.destinationHubCode);
                      setOriginPortLabel('');
                      setDestPortLabel('');
                      setWaypoint('');
                      setShowWaypoint(false);
                    }}
                    className={`whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'border-amber-500 bg-amber-500/15 text-amber-400'
                        : 'border-amber-500/25 bg-slate-950 text-slate-300 hover:border-amber-500/50 hover:text-amber-300'
                    }`}
                  >
                    {isAr ? sc.labelAr : sc.labelEn}
                  </button>
                );
              })
            : MODE_CORRIDOR_PRESETS[shippingMode].map((sc) => {
                const isActive = origin === sc.originCode && dest === sc.destCode;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      setOrigin(sc.originCode);
                      setDest(sc.destCode);
                      setOriginPortLabel(isAr ? sc.originLabelAr : sc.originLabelEn);
                      setDestPortLabel(isAr ? sc.destLabelAr : sc.destLabelEn);
                    }}
                    className={`whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'border-amber-500 bg-amber-500/15 text-amber-400'
                        : 'border-amber-500/25 bg-slate-950 text-slate-300 hover:border-amber-500/50 hover:text-amber-300'
                    }`}
                  >
                    {isAr ? sc.labelAr : sc.labelEn}
                  </button>
                );
              })}
        </div>

        {/* Saved Recent Routes & Favorite Truck Quick Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
              <Star className="h-3 w-3 text-amber-500" />
              {isAr ? 'شاحناتك المفضلة:' : 'Favorite Trucks:'}
            </span>
            {favoriteTrucks.map((code) => {
              const spec = findEquipmentSpec(code);
              const active = equipment === spec.code;
              return (
                <button
                  key={spec.code}
                  type="button"
                  onClick={() => setEquipment(spec.code)}
                  className={`whitespace-nowrap shrink-0 rounded-md border px-2 py-0.5 font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-amber-500/50 hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isAr ? spec.shortAr : spec.shortEn}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleSaveCurrentRoute}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-semibold text-amber-500 hover:border-amber-500 transition-colors cursor-pointer"
          >
            <Bookmark className="h-3 w-3" />
            <span>{isAr ? 'حفظ هذا المسار' : 'Save Route'}</span>
          </button>
        </div>

        {recentRoutes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
              <History className="h-3 w-3 text-emerald-500" />
              {isAr ? 'مساراتك المحفوظة:' : 'Saved Routes:'}
            </span>
            {recentRoutes.map((r) => {
              const o = findHubByCode(r.originHubCode);
              const d = findHubByCode(r.destinationHubCode);
              const eq = findEquipmentSpec(r.equipmentCode);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => applySavedRoute(r)}
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-[var(--text-primary)] hover:border-emerald-400 transition-colors cursor-pointer"
                >
                  <span>
                    {isAr ? o?.name_ar || r.originHubCode : o?.name_en || r.originHubCode}
                  </span>
                  <span className="opacity-60">{isAr ? '←' : '→'}</span>
                  <span>
                    {isAr ? d?.name_ar || r.destinationHubCode : d?.name_en || r.destinationHubCode}
                  </span>
                  <span className="font-mono text-[10px] text-amber-500">
                    · {isAr ? eq.shortAr : eq.shortEn}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main 12-Col Controls + Estimate Result Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Left: Route, Equipment, Cargo Profile & Compatibility Intelligence */}
        <div className="min-w-0 space-y-4 lg:col-span-7">
          <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <GlobalPortCombobox
              value={origin}
              onChange={(code, port) => {
                if (code) setOrigin(code);
                if (port) setOriginPortLabel(isAr ? port.name_ar : port.name_en);
              }}
              locale={isAr ? 'ar' : 'en'}
              modeFilter={shippingMode === 'SEA' ? 'SEA' : shippingMode === 'AIR' ? 'AIR' : 'ALL'}
              label={
                shippingMode === 'SEA'
                  ? isAr
                    ? 'ميناء التحميل (UN/LOCODE)'
                    : 'Port of Loading (UN/LOCODE)'
                  : shippingMode === 'AIR'
                    ? isAr
                      ? 'مطار الإقلاع (IATA)'
                      : 'Origin Cargo Airport (IATA)'
                    : isAr
                      ? 'ميناء / مطار / منفذ الانطلاق'
                      : 'Origin Port / Airport / Border'
              }
              allowCustomFallback
              compact
            />

            <button
              type="button"
              onClick={handleSwap}
              title={isAr ? 'عكس الأصل والوجهة' : 'Swap Origin & Destination'}
              aria-label={isAr ? 'عكس الأصل والوجهة' : 'Swap Origin & Destination'}
              className="flex h-10 w-10 shrink-0 items-center justify-center self-end rounded-xl border border-amber-500/30 bg-slate-950 text-amber-400 transition-colors hover:border-amber-400 hover:bg-amber-500/15 cursor-pointer"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <GlobalPortCombobox
              value={dest}
              onChange={(code, port) => {
                if (code) setDest(code);
                if (port) setDestPortLabel(isAr ? port.name_ar : port.name_en);
              }}
              locale={isAr ? 'ar' : 'en'}
              modeFilter={shippingMode === 'SEA' ? 'SEA' : shippingMode === 'AIR' ? 'AIR' : 'ALL'}
              label={
                shippingMode === 'SEA'
                  ? isAr
                    ? 'ميناء التفريغ (UN/LOCODE)'
                    : 'Port of Discharge (UN/LOCODE)'
                  : shippingMode === 'AIR'
                    ? isAr
                      ? 'مطار الوصول (IATA)'
                      : 'Destination Airport (IATA)'
                    : isAr
                      ? 'ميناء / مطار / نقطة الوصول'
                      : 'Destination Port / Airport / Hub'
              }
              allowCustomFallback
              compact
            />
          </div>

          {/* Optional Intermediate Stop / Border Override */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (showWaypoint) {
                  setWaypoint('');
                  setShowWaypoint(false);
                } else {
                  setShowWaypoint(true);
                }
              }}
              className="text-xs font-semibold text-amber-400 hover:underline cursor-pointer"
            >
              {showWaypoint
                ? isAr
                  ? '− إزالة نقطة التوقف الوسيطة (الاعتماد على التوجيه التلقائي)'
                  : '− Remove intermediate stop (use auto-border router)'
                : isAr
                  ? '+ إضافة نقطة توقف أو منفذ حدودي مخصص (متعدد المحطات)'
                  : '+ Add optional intermediate stop / manual border waypoint'}
            </button>
          </div>

          {showWaypoint && (
            <GlobalPortCombobox
              value={waypoint}
              onChange={(code) => setWaypoint(code)}
              locale={isAr ? 'ar' : 'en'}
              modeFilter="ALL"
              allowCustomFallback
              compact
              label={isAr ? 'محطة توقف أو منفذ حدودي وسيط' : 'Intermediate Waypoint / Border Stop'}
            />
          )}

          {/* Dynamic Quantity / Unit Slots (+ OTHER / أخرى custom unit entry & 49.2 CBM/FEU) */}
          <DynamicQuantitySlotsField
            locale={isAr ? 'ar' : 'en'}
            tenantType={
              shippingMode === 'LAND'
                ? 'CARRIER_FLEET'
                : shippingMode === 'SEA'
                  ? 'SEA_CARRIER_LINE'
                  : shippingMode === 'AIR'
                    ? 'AIR_CARRIER_CARGO'
                    : 'FREIGHT_FORWARDER_3PL'
            }
            activeMode={
              shippingMode === 'LAND'
                ? 'ROAD'
                : shippingMode === 'SEA'
                  ? 'SEA'
                  : shippingMode === 'AIR'
                    ? 'AIR'
                    : null
            }
            slots={quantitySlots}
            onChange={setQuantitySlots}
            showEscrow1010Badge
            compact
          />

          {/* Row: Equipment (Land) / Incoterms 2020 + Cargo Profile (ObsidianSelect with OTHER / أخرى) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {shippingMode === 'LAND' ? (
              <EquipmentSelect
                id="estimator-equipment"
                value={equipment}
                onChange={(code) => setEquipment(code)}
                locale={locale}
                label={isAr ? 'نوع الشاحنة والمعدة (22 نوعاً)' : 'Truck / Equipment Class (22 Types)'}
                favoriteCodes={favoriteTrucks}
                onToggleFavorite={handleToggleFavoriteTruck}
              />
            ) : (
              <ObsidianSelect
                locale={isAr ? 'ar' : 'en'}
                label={isAr ? 'شروط التجارة (Incoterms® 2020)' : 'Incoterms® 2020'}
                value={incoterm2020}
                onChange={setIncoterm2020}
                allowOther
                customValue={customIncoterm}
                onCustomValueChange={setCustomIncoterm}
                customPlaceholder={isAr ? 'أدخل شرط Incoterm مخصص (EXW, FCA)...' : 'Enter custom Incoterm (EXW, FCA)...'}
                options={INCOTERMS_2020_OPTIONS}
              />
            )}

            <ObsidianSelect
              locale={isAr ? 'ar' : 'en'}
              label={isAr ? 'طبيعة البضاعة (فحص التوافق الذكي)' : 'Cargo Type (Smart Compatibility)'}
              value={cargoProfile}
              onChange={(val) => setCargoProfile(val as CargoProfileId | 'OTHER')}
              allowOther
              customValue={customCargoProfile}
              onCustomValueChange={setCustomCargoProfile}
              customPlaceholder={isAr ? 'أدخل طبيعة بضاعة مخصصة...' : 'Specify custom cargo profile...'}
              options={cargoOptions}
            />
          </div>

          {/* Row: Incoterms (for Land) + Dispatch Urgency */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {shippingMode === 'LAND' ? (
              <ObsidianSelect
                locale={isAr ? 'ar' : 'en'}
                label={isAr ? 'شروط التجارة (Incoterms® 2020)' : 'Incoterms® 2020'}
                value={incoterm2020}
                onChange={setIncoterm2020}
                allowOther
                customValue={customIncoterm}
                onCustomValueChange={setCustomIncoterm}
                customPlaceholder={isAr ? 'أدخل شرط Incoterm مخصص (EXW, FCA)...' : 'Enter custom Incoterm (EXW, FCA)...'}
                options={INCOTERMS_2020_OPTIONS}
              />
            ) : (
              <div className="min-w-0 rounded-xl border border-amber-500/25 bg-slate-950/85 px-3.5 py-2.5 text-xs flex flex-col justify-center">
                <div className="font-bold text-amber-300">
                  {shippingMode === 'SEA'
                    ? isAr
                      ? 'معامل التحويل البحري المقفل: 49.2 م³ / FEU'
                      : 'Locked Ocean Ratio: 49.2 CBM / FEU'
                    : shippingMode === 'AIR'
                      ? isAr
                        ? 'معيار الوزن الحجمي IATA: 167 كجم / م³'
                        : 'IATA Volumetric Standard: 167 kg / CBM'
                      : isAr
                        ? 'ربط متعدد الوسائط: بحري/جوي + تخليص + بري'
                        : 'End-to-End Multimodal: Main Leg + Clearance + Road'}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                  {originPortLabel || origin} {isAr ? '←' : '→'} {destPortLabel || dest}
                </div>
              </div>
            )}

            <div className="min-w-0 rounded-xl border border-amber-500/25 bg-slate-950/85 px-3.5 py-2.5">
              <div className="mb-1.5 text-xs font-semibold text-slate-300">
                {isAr ? 'أولوية التنفيذ' : 'Dispatch Urgency'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['STANDARD', 'URGENT', 'CRITICAL'] as UrgencyLevel[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUrgency(u)}
                    className={`whitespace-nowrap rounded-lg border px-2 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      urgency === u
                        ? 'border-amber-500 bg-amber-500 text-slate-950'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-500/40 hover:text-amber-300'
                    }`}
                  >
                    {u === 'STANDARD'
                      ? isAr
                        ? 'عادي'
                        : 'Std'
                      : u === 'URGENT'
                        ? isAr
                          ? 'عاجل'
                          : 'Urgent'
                        : isAr
                          ? 'حرج'
                          : 'Crit'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Smart Truck-to-Cargo Compatibility Check Panel */}
          <div className="space-y-2">
            {compatibilityItems.map((item) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-start justify-between gap-2.5 rounded-xl border p-3 text-xs ${
                  item.severity === 'CRITICAL'
                    ? 'border-rose-500/45 bg-rose-500/10 text-[var(--text-primary)]'
                    : item.severity === 'WARNING'
                      ? 'border-amber-500/45 bg-amber-500/10 text-[var(--text-primary)]'
                      : item.severity === 'OPTIMAL'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  {item.severity === 'OPTIMAL' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  ) : (
                    <AlertTriangle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        item.severity === 'CRITICAL'
                          ? 'text-rose-500'
                          : item.severity === 'WARNING'
                            ? 'text-amber-500'
                            : 'text-sky-400'
                      }`}
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold leading-snug">{isAr ? item.titleAr : item.titleEn}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {isAr ? item.detailAr : item.detailEn}
                    </p>
                  </div>
                </div>
                {item.suggestedEquipmentCode && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextSpec = findEquipmentSpec(item.suggestedEquipmentCode);
                      setEquipment(nextSpec.code);
                    }}
                    className="whitespace-nowrap shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
                  >
                    {isAr
                      ? `تبديل إلى ${findEquipmentSpec(item.suggestedEquipmentCode).shortAr}`
                      : `Switch to ${findEquipmentSpec(item.suggestedEquipmentCode).shortEn}`}
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Computed Route Path Strip */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <Route className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                <span>{isAr ? 'المسار المعتمد ومحطات العبور' : 'Active Corridor Legs & Border Routing'}</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {estimate.routeStops.length} {isAr ? 'نقاط' : 'stops'}
                {estimate.borderDwellHours > 0
                  ? ` · +${estimate.borderDwellHours}h ${isAr ? 'جمارك' : 'customs'}`
                  : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {estimate.routeStops.map((stop, idx) => (
                <React.Fragment key={`${stop.hub_code}-${idx}`}>
                  <Link
                    href={`/${stop.slug}`}
                    className={`inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors hover:text-amber-500 ${
                      stop.hub_category === 'LAND_BORDER'
                        ? 'border border-amber-500/40 bg-amber-500/10 text-amber-500'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="font-mono text-[10px] opacity-75 shrink-0">{stop.hub_code}</span>
                    <span className="truncate">{isAr ? stop.name_ar : stop.name_en}</span>
                  </Link>
                  {idx < estimate.routeStops.length - 1 && (
                    <ArrowRight
                      className={`h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)] ${
                        isAr ? 'rotate-180' : ''
                      }`}
                    />
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* Terrain, Weather & Sea-Feeder Risk Advisories */}
          {estimate.corridorAdvisories.length > 0 && (
            <div className="space-y-2">
              {estimate.corridorAdvisories.map((adv) => (
                <div
                  key={adv.id}
                  className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                    adv.severity === 'CRITICAL'
                      ? 'border-rose-500/40 bg-rose-500/10 text-[var(--text-primary)]'
                      : adv.severity === 'WARNING'
                        ? 'border-amber-500/40 bg-amber-500/10 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]'
                  }`}
                >
                  {adv.kind === 'SEA_AIR_FEEDER' ? (
                    <Ship className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                  ) : (
                    <AlertTriangle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        adv.severity === 'WARNING' ? 'text-amber-500' : 'text-sky-500'
                      }`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-bold leading-snug">{isAr ? adv.titleAr : adv.titleEn}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {isAr ? adv.detailAr : adv.detailEn}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: 4-Currency Total + Itemized Integer-Cent Breakdown + Copy/Share Quote */}
        <div className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5 lg:col-span-5">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text-secondary)]">
                {isAr ? 'التكلفة التقديرية المضمونة' : 'Escrow-Ready Estimate'}
              </span>
              {loading && (
                <span className="font-mono text-[11px] text-amber-500">
                  {isAr ? 'تحديث...' : 'Updating...'}
                </span>
              )}
            </div>

            <div className="mt-1.5 font-mono text-3xl font-extrabold tabular-nums text-[var(--text-primary)]">
              {formatMoney(effectiveTotalCents)}
            </div>
            <div className="mt-1 truncate text-[11px] text-[var(--text-secondary)]">
              {shippingMode === 'LAND'
                ? `${isAr ? activeEquipmentSpec.nameAr : activeEquipmentSpec.nameEn} · ${isAr ? derivedQty.summary_ar : derivedQty.summary_en}`
                : `${shippingMode} · ${isAr ? derivedQty.summary_ar : derivedQty.summary_en}`}
            </div>

            {/* Multi-Currency Strip: Core Yemen/GCC + Live 16-Currency Converter */}
            <div className="mt-3 space-y-2.5 border-y border-[var(--border-subtle)] py-3">
              <div className="grid grid-cols-2 gap-2.5">
                {CORE_YEMEN_GCC_CURRENCY_CODES.map((code) => {
                  const spec = CURRENCY_SPECS[code];
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setCurrency(code)}
                      className={`min-w-0 text-start rounded-lg px-2 py-1.5 border transition-colors cursor-pointer ${
                        currency === code
                          ? 'border-amber-500/55 bg-amber-500/10'
                          : 'border-transparent hover:border-[var(--border-subtle)]'
                      }`}
                    >
                      <div className="truncate text-[10px] font-semibold text-[var(--text-secondary)]">
                        {isAr ? spec.nameAr : spec.nameEn}
                      </div>
                      <div className="truncate font-mono text-xs font-bold tabular-nums text-[var(--text-primary)]">
                        {formatMoney(effectiveTotalCents, code)}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-lg border border-amber-500/25 bg-slate-950/80 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-amber-400">
                    {isAr ? `محوّل العملات (${CURRENCY_CODES.length} عملة)` : `Multi-Currency Converter (${CURRENCY_CODES.length} FX)`}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400" dir="ltr">
                    1 USD = {(fxRates[compareCurrency] ?? CURRENCY_SPECS[compareCurrency].defaultRatePerUsd).toLocaleString('en-US')} {compareCurrency.replace('_', ' ')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <ObsidianSelect
                      locale={isAr ? 'ar' : 'en'}
                      ariaLabel={isAr ? 'محوّل العملات' : 'Multi-Currency Converter'}
                      value={compareCurrency}
                      compact
                      onChange={(val) => {
                        const next = val as CurrencyCode;
                        setCompareCurrency(next);
                        setCurrency(next);
                      }}
                      options={[
                        ...YEMEN_GCC_CURRENCY_CODES.map((code) => ({
                          value: code,
                          label: `${code.replace('_', ' ')} — ${isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}`,
                          group: isAr ? 'اليمن والخليج (Yemen & GCC)' : 'Yemen & GCC',
                        })),
                        ...GLOBAL_CURRENCY_CODES.map((code) => ({
                          value: code,
                          label: `${code} — ${isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}`,
                          group: isAr ? 'التجارة العالمية والإغاثة (Global)' : 'Global Trade & Humanitarian',
                        })),
                      ]}
                    />
                  </div>
                  <span className="shrink-0 font-mono text-xs font-extrabold tabular-nums text-amber-400">
                    {formatMoney(effectiveTotalCents, compareCurrency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Itemized Integer-Cent Cost Breakdown */}
            <div className="mt-3 space-y-2 text-xs">
              <div className="text-[11px] font-bold text-amber-500">
                {isAr ? 'تفصيل التكلفة (بسنتات الدولار الصحيحة)' : 'Itemized Cost Breakdown'}
              </div>
              {breakdownRows
                .filter((row) => row.cents > 0 || row.key === 'base')
                .map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                  >
                    <span className="min-w-0 truncate">{isAr ? row.labelAr : row.labelEn}</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                      {formatMoney(row.cents)}
                    </span>
                  </div>
                ))}

              <div className="border-t border-[var(--border-subtle)] pt-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span className="truncate">
                    {isAr
                      ? `سقف سلفة الوقود (${activeSchedule.maxFuelAdvancePct}%)`
                      : `Max Carrier Fuel Advance (${activeSchedule.maxFuelAdvancePct}%)`}
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-emerald-500">
                    {formatMoney(Math.floor((effectiveTotalCents * activeSchedule.maxFuelAdvancePct) / 100))}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span className="truncate">
                    {isAr
                      ? `عمولة السوق (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}% · ${activeSchedule.tierNameAr})`
                      : `Marketplace Take-Rate (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}% · ${activeSchedule.tierNameEn})`}
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatMoney(effectiveTierFees.effectiveMarketplaceFeeCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span className="truncate">
                    {isAr
                      ? `السداد السريع 48 ساعة (${(activeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%)`
                      : `Optional 48h QuickPay (${(activeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%)`}
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-sky-400">
                    {formatMoney(effectiveTierFees.effectiveQuickpayFeeCents)}
                  </span>
                </div>

                {/* Tier Discount Savings Badge OR Gated Fleet Pro Upsell (ONLY on Commercial Land Carrier mode) */}
                {effectiveTierFees.totalTierSavingsCents > 0 ? (
                  <div className="mt-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-400">
                    <div className="font-bold">
                      {isAr
                        ? `وفر ${formatMoney(effectiveTierFees.totalTierSavingsCents)} بهذه الشحنة — ${activeSchedule.tierNameAr}`
                        : `${activeSchedule.tierNameEn}: Saving ${formatMoney(effectiveTierFees.totalTierSavingsCents)} on this load`}
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-90">
                      {isAr
                        ? `خصم ${(activeSchedule.marketplaceDiscountBps / 100).toFixed(2)}% على عمولة السوق و${(activeSchedule.quickpayDiscountBps / 100).toFixed(2)}% على السداد السريع`
                        : `${(activeSchedule.marketplaceDiscountBps / 100).toFixed(2)}% Marketplace off · ${(activeSchedule.quickpayDiscountBps / 100).toFixed(2)}% QuickPay off`}
                    </div>
                  </div>
                ) : showFleetProUpsell ? (
                  <Link
                    href="/#subscription-plans"
                    className="mt-2 block rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-400 hover:bg-amber-500/15 transition-colors"
                  >
                    <div className="font-bold">
                      {isAr
                        ? `باقة البداية (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%) — ترقَّ لـ Fleet Pro ووفّر ${formatMoney(effectiveProSavingsCents)}/شحنة`
                        : `Starter (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%) — Upgrade to Fleet Pro & save ${formatMoney(effectiveProSavingsCents)}/load`}
                    </div>
                  </Link>
                ) : null}
              </div>
            </div>
          </div>

          {/* One-Click Copy Quote, WhatsApp Share & Dispatch Actions */}
          <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {isAr
                  ? 'تسوية US GAAP متوازنة بالكامل · عزل حساب الضمان 1010 عن النقد التشغيلي 1000'
                  : 'Balanced US GAAP integer-cent escrow · GL 1010 Escrow Trust ≠ GL 1000 Operating Cash'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleCopyQuote}
                className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-amber-500 cursor-pointer"
              >
                {copiedQuote ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    <span className="text-emerald-500">{isAr ? 'تم نسخ العرض' : 'Quote Copied'}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                    <span>{isAr ? 'نسخ عرض السعر' : 'Copy Quote'}</span>
                  </>
                )}
              </button>

              <a
                href={whatsappShareHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleSaveCurrentRoute}
                className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-xs font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/20"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{isAr ? 'مشاركة واتساب' : 'Share WhatsApp'}</span>
              </a>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Link
                href={`/shipper-portal?origin=${origin}&dest=${dest}&equipment=${equipment}`}
                prefetch={false}
                onClick={handleSaveCurrentRoute}
                className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-amber-500 px-3 py-2.5 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400"
              >
                <span>{isAr ? 'انشر شحنة بهذا المسار' : 'Publish Load'}</span>
              </Link>
              <Link
                href={`/search?hub=${origin}&equipment=${equipment}`}
                onClick={handleSaveCurrentRoute}
                className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-amber-500"
              >
                <span>{isAr ? 'شاحنات هذا المحور' : 'Browse Trucks'}</span>
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Intelligence Row: Border Customs Readiness Advisor + Return-Load / Backhaul Matcher */}
      <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-5 lg:grid-cols-2">
        {/* Border Crossing & Customs Readiness Advisor */}
        <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
              <FileCheck2 className="h-4 w-4 shrink-0 text-amber-500" />
              <span className="truncate">
                {isAr
                  ? 'مستشار الجمارك والعبور الحدودي'
                  : 'Border Crossing & Customs Readiness Advisor'}
              </span>
            </div>
            {(estimate.customsAdvisor.required || shippingMode !== 'LAND') && (
              <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-amber-500">
                ~{modeQuoteSummary.clearanceHours}h{' '}
                {isAr ? 'تخليص' : 'clearance'}
              </span>
            )}
          </div>

          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            {isAr ? modeQuoteSummary.advisoryAr : modeQuoteSummary.advisoryEn}
          </p>

          {estimate.customsAdvisor.documents.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {estimate.customsAdvisor.documents.map((doc) => (
                <li
                  key={doc.code}
                  className="flex items-start gap-2 text-xs text-[var(--text-primary)]"
                >
                  <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  <span className="min-w-0">{isAr ? doc.labelAr : doc.labelEn}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Return-Load / Backhaul Matcher */}
        <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
              <Repeat2 className="h-4 w-4 shrink-0 text-emerald-500" />
              <span className="truncate">
                {isAr
                  ? `فرص شحنات العودة والشاحنات عند ${estimate.destinationHub.name_ar}`
                  : `Return-Load / Backhaul Matches near ${estimate.destinationHub.name_en}`}
              </span>
            </div>
            <Link
              href={`/${estimate.destinationHub.slug}`}
              className="whitespace-nowrap shrink-0 text-[11px] font-semibold text-amber-500 hover:underline"
            >
              {isAr ? 'صفحة المحور ←' : 'Hub Page →'}
            </Link>
          </div>

          {backhaul && (backhaul.matchingLoads.length > 0 || backhaul.nearbyAvailableTrucks.length > 0) ? (
            <div className="mt-3 space-y-2">
              {backhaul.matchingLoads.slice(0, 2).map((ld) => (
                <Link
                  key={ld.id}
                  href={`/${ld.slug}`}
                  className="flex min-w-0 items-center justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 transition-colors hover:border-amber-500"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {isAr ? ld.titleAr : ld.titleEn}
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-secondary)]">
                      <span className="font-mono">{ld.ref}</span>
                      {' · '}
                      {isAr ? ld.routeAr || ld.route : ld.route}
                    </div>
                  </div>
                  <div className="shrink-0 text-end">
                    <div className="font-mono text-xs font-bold tabular-nums text-emerald-500">
                      {formatMoney(ld.rateCents)}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                      {ld.distanceFromDestKm} km
                    </div>
                  </div>
                </Link>
              ))}

              {backhaul.nearbyAvailableTrucks.slice(0, 1).map((tr) => (
                <Link
                  key={tr.id}
                  href={`/${tr.slug}`}
                  className="flex min-w-0 items-center justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 transition-colors hover:border-amber-500"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Truck className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {tr.plate} · {tr.model}
                      </div>
                      <div className="truncate text-[11px] text-[var(--text-secondary)]">
                        {isAr ? tr.cityAr : tr.cityEn} · {tr.distanceFromDestKm} km
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-amber-500">
                    {formatMoney(tr.rateCents)}/{isAr ? 'يوم' : 'd'}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="mt-3 text-xs text-[var(--text-secondary)]">
              {isAr
                ? 'استعرض السوق المفتوح لربط شحنة عودة فورية من الوجهة وتقليل المسافة الفارغة.'
                : 'Open the live marketplace to pair a return backhaul load and eliminate empty deadhead miles.'}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
