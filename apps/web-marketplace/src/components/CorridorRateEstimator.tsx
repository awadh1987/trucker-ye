'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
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
  MessageCircle,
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
  GLOBAL_CURRENCY_CODES,
  MASTER_GEO_HUBS,
  POPULAR_CORRIDOR_SHORTCUTS,
  YEMEN_GCC_CURRENCY_CODES,
  calculateTierAwareOperationFees,
  estimateCorridorFreight,
  evaluateTruckCargoCompatibility,
  findEquipmentSpec,
  findHubByCode,
  type BackhaulMatchSummary,
  type CargoProfileId,
  type CorridorEstimateResult,
  type CurrencyCode,
  type ResolvedFeeSchedule,
  type TierAwareOperationFeeBreakdown,
  type TruckType,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { HubSearchCombobox } from './HubSearchCombobox';
import { EquipmentSelect } from './EquipmentSelect';
import { GlassSelect } from './GlassSelect';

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
  const { locale, currency, setCurrency, formatMoney, fxRates, feeSchedule, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [origin, setOrigin] = useState(initialOriginCode);
  const [dest, setDest] = useState(initialDestinationCode);
  const [waypoint, setWaypoint] = useState('');
  const [showWaypoint, setShowWaypoint] = useState(false);
  const [equipment, setEquipment] = useState<string>('FLATBED_12M');
  const [cargoProfile, setCargoProfile] = useState<CargoProfileId>('GENERAL_DRY');
  const [weightTons, setWeightTons] = useState(24);
  const [urgency, setUrgency] = useState<UrgencyLevel>('STANDARD');
  const [compareCurrency, setCompareCurrency] = useState<CurrencyCode>('AED');
  const [apiEstimate, setApiEstimate] = useState<EstimateApiPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedQuote, setCopiedQuote] = useState(false);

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

  // Smart Truck-to-Cargo & Corridor Compatibility Engine
  const compatibilityItems = useMemo(
    () =>
      evaluateTruckCargoCompatibility({
        equipmentCode: equipment,
        cargoProfile,
        weightTons,
        originHub: estimate.originHub,
        destinationHub: estimate.destinationHub,
        routeStops: estimate.routeStops,
      }),
    [equipment, cargoProfile, weightTons, estimate.originHub, estimate.destinationHub, estimate.routeStops]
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
      cargoProfile,
    });
  }

  function applySavedRoute(saved: SavedRecentRoute) {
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
    setWeightTons(saved.weightTons);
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

  const breakdownRows = [
    {
      key: 'base',
      labelEn: `Base Linehaul (${estimate.distanceKm.toLocaleString('en-US')} km · ${weightTons}t)`,
      labelAr: `النقل الأساسي (${estimate.distanceKm.toLocaleString('en-US')} كم · ${weightTons} طن)`,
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
  ];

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
                ? `حاسبة تكلفة الشحن الموحدة — 22 محافظة يمنية و6 دول خليجية (${MASTER_GEO_HUBS.length} محور)`
                : `Unified Yemen (22 Governorates) & 6-Country GCC Estimator (${MASTER_GEO_HUBS.length} Hubs)`}
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold text-[var(--text-primary)] sm:text-2xl">
            {isAr
              ? 'تسعير فوري متعدد العملات مع التوجيه الجمركي التلقائي'
              : 'Instant Multi-Currency Corridor Quote with Auto-Border Routing'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            {isAr
              ? 'اختر من 110 محوراً و22 نوع شاحنة ومقطورة مع فحص ذكي لتوافق البضاعة وتصدير فوري لعرض السعر.'
              : 'Pair any of 110 Yemen & GCC hubs with 22 commercial truck classes for itemized integer-cent quotes, compatibility guidance, and instant quote sharing.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] shrink-0">
          <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
            {estimate.distanceKm.toLocaleString('en-US')} km
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
            ~{estimate.estimatedTransitHours}h
          </span>
          {estimate.isCrossBorder && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-amber-500">
                {isAr ? 'عابر للحدود' : 'Cross-Border'}
              </span>
            </>
          )}
          {estimate.requiresSeaAirFeeder && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-rose-500">
                {isAr ? 'نقل بحري/جوي (سقطرى)' : 'Sea/Air Feeder'}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Popular Corridor Shortcuts + Saved Recent Routes + Favorite Trucks */}
      <div className="mb-5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-[11px] font-semibold text-[var(--text-secondary)]">
            {isAr ? 'ممرات شائعة:' : 'Quick Corridors:'}
          </span>
          {POPULAR_CORRIDOR_SHORTCUTS.map((sc) => {
            const isActive =
              origin === sc.originHubCode && dest === sc.destinationHubCode && !showWaypoint;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => {
                  setOrigin(sc.originHubCode);
                  setDest(sc.destinationHubCode);
                  setWaypoint('');
                  setShowWaypoint(false);
                }}
                className={`whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-amber-500/50 hover:text-[var(--text-primary)]'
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
            <HubSearchCombobox
              id="estimator-origin"
              value={origin}
              onChange={(code) => {
                if (code) setOrigin(code);
              }}
              locale={locale}
              label={isAr ? 'نقطة الانطلاق (الأصل)' : 'Origin Hub / Governorate'}
            />

            <button
              type="button"
              onClick={handleSwap}
              title={isAr ? 'عكس الأصل والوجهة' : 'Swap Origin & Destination'}
              aria-label={isAr ? 'عكس الأصل والوجهة' : 'Swap Origin & Destination'}
              className="flex h-11 w-11 shrink-0 items-center justify-center self-end rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-amber-500 transition-colors hover:border-amber-500 hover:bg-amber-500/10 cursor-pointer"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <HubSearchCombobox
              id="estimator-dest"
              value={dest}
              onChange={(code) => {
                if (code) setDest(code);
              }}
              locale={locale}
              label={isAr ? 'نقطة الوصول (الوجهة)' : 'Destination Hub / Governorate'}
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
              className="text-xs font-semibold text-amber-500 hover:underline cursor-pointer"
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
            <HubSearchCombobox
              id="estimator-waypoint"
              value={waypoint}
              onChange={(code) => setWaypoint(code)}
              locale={locale}
              allowEmpty
              emptyLabelEn="Auto-select optimal land border"
              emptyLabelAr="توجيه تلقائي عبر أفضل منفذ بري"
              label={isAr ? 'محطة توقف أو منفذ حدودي وسيط' : 'Intermediate Waypoint / Border Stop'}
            />
          )}

          {/* Row: 22-Type Glass Equipment Selector + Cargo Profile Compatibility Selector */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <EquipmentSelect
              id="estimator-equipment"
              value={equipment}
              onChange={(code, spec) => {
                setEquipment(code);
                if (spec && weightTons > spec.typicalPayloadMaxTons) {
                  setWeightTons(Math.round(spec.defaultWeightTons));
                }
              }}
              locale={locale}
              label={isAr ? 'نوع الشاحنة والمعدة (22 نوعاً)' : 'Truck / Equipment Class (22 Types)'}
              favoriteCodes={favoriteTrucks}
              onToggleFavorite={handleToggleFavoriteTruck}
            />

            <GlassSelect
              id="estimator-cargo-profile"
              value={cargoProfile}
              onChange={(val) => setCargoProfile(val as CargoProfileId)}
              options={cargoOptions}
              label={isAr ? 'طبيعة البضاعة (فحص التوافق الذكي)' : 'Cargo Type (Smart Compatibility)'}
            />
          </div>

          {/* Row: Weight Slider + Dispatch Urgency */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
              <label
                htmlFor="estimator-weight-range"
                className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]"
              >
                <span>{isAr ? 'وزن الحمولة' : 'Cargo Payload'}</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {weightTons} {isAr ? 'طن' : 'tons'}{' '}
                  <span className="text-[10px] text-[var(--text-secondary)]">
                    (max {activeEquipmentSpec.typicalPayloadMaxTons}t)
                  </span>
                </span>
              </label>
              <input
                id="estimator-weight-range"
                type="range"
                min={1}
                max={60}
                step={1}
                value={weightTons}
                onChange={(e) => setWeightTons(Number(e.target.value))}
                className="mt-2 h-2 w-full cursor-pointer accent-amber-500"
              />
            </div>

            <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
              <div className="mb-1.5 text-xs font-semibold text-[var(--text-secondary)]">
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
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                      if (weightTons > nextSpec.typicalPayloadMaxTons) {
                        setWeightTons(Math.round(nextSpec.defaultWeightTons));
                      }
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
              {formatMoney(estimate.estimatedTotalCents)}
            </div>
            <div className="mt-1 truncate text-[11px] text-[var(--text-secondary)]">
              {isAr ? activeEquipmentSpec.nameAr : activeEquipmentSpec.nameEn} · {weightTons}{' '}
              {isAr ? 'طن' : 't'}
            </div>

            {/* Multi-Currency Strip: Core Yemen/GCC + Live 16-Currency Converter */}
            <div className="mt-3 space-y-2.5 border-y border-[var(--border-subtle)] py-3">
              <div className="grid grid-cols-2 gap-2.5">
                {CORE_YEMEN_GCC_CURRENCY_CODES.map((code) => {
                  const spec = CURRENCY_SPECS[code];
                  const conv = estimate.currencies[code];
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
                        {conv ? (isAr ? conv.formattedAr : conv.formattedEn) : formatMoney(estimate.estimatedTotalCents, code)}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="estimator-multi-currency"
                    className="text-[10px] font-bold text-amber-500"
                  >
                    {isAr ? `محوّل العملات (${CURRENCY_CODES.length} عملة)` : `Multi-Currency Converter (${CURRENCY_CODES.length} FX)`}
                  </label>
                  <span className="font-mono text-[10px] text-[var(--text-secondary)]" dir="ltr">
                    1 USD = {(fxRates[compareCurrency] ?? CURRENCY_SPECS[compareCurrency].defaultRatePerUsd).toLocaleString('en-US')} {compareCurrency.replace('_', ' ')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <select
                    id="estimator-multi-currency"
                    value={compareCurrency}
                    onChange={(e) => {
                      const next = e.target.value as CurrencyCode;
                      setCompareCurrency(next);
                      setCurrency(next);
                    }}
                    className="theme-input rounded-lg px-2 py-1 text-[11px] font-semibold min-w-0 flex-1 cursor-pointer"
                  >
                    <optgroup label={isAr ? 'اليمن والخليج (Yemen & GCC)' : 'Yemen & GCC'}>
                      {YEMEN_GCC_CURRENCY_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code.replace('_', ' ')} — {isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={isAr ? 'التجارة العالمية والإغاثة (Global)' : 'Global Trade & Humanitarian'}>
                      {GLOBAL_CURRENCY_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code} — {isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].nameEn}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <span className="shrink-0 font-mono text-xs font-extrabold tabular-nums text-amber-500">
                    {formatMoney(estimate.estimatedTotalCents, compareCurrency)}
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
                    {formatMoney(estimate.escrowSplit.maxFuelAdvanceCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span className="truncate">
                    {isAr
                      ? `عمولة السوق (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}% · ${activeSchedule.tierNameAr})`
                      : `Marketplace Take-Rate (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}% · ${activeSchedule.tierNameEn})`}
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatMoney(activeTierFees.effectiveMarketplaceFeeCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span className="truncate">
                    {isAr
                      ? `السداد السريع 48 ساعة (${(activeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%)`
                      : `Optional 48h QuickPay (${(activeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%)`}
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-sky-400">
                    {formatMoney(activeTierFees.effectiveQuickpayFeeCents)}
                  </span>
                </div>

                {/* Tier Discount Savings Badge OR Upgrade Hint */}
                {activeTierFees.totalTierSavingsCents > 0 ? (
                  <div className="mt-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-400">
                    <div className="font-bold">
                      {isAr
                        ? `وفر ${formatMoney(activeTierFees.totalTierSavingsCents)} بهذه الشحنة — ${activeSchedule.tierNameAr}`
                        : `${activeSchedule.tierNameEn}: Saving ${formatMoney(activeTierFees.totalTierSavingsCents)} on this load`}
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-90">
                      {isAr
                        ? `خصم ${(activeSchedule.marketplaceDiscountBps / 100).toFixed(2)}% على عمولة السوق و${(activeSchedule.quickpayDiscountBps / 100).toFixed(2)}% على السداد السريع`
                        : `${(activeSchedule.marketplaceDiscountBps / 100).toFixed(2)}% Marketplace off · ${(activeSchedule.quickpayDiscountBps / 100).toFixed(2)}% QuickPay off`}
                    </div>
                  </div>
                ) : (
                  <Link
                    href="/#subscription-plans"
                    className="mt-2 block rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-400 hover:bg-amber-500/15 transition-colors"
                  >
                    <div className="font-bold">
                      {isAr
                        ? `باقة البداية (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%) — ترقَّ لـ Fleet Pro ووفّر ${formatMoney(potentialProSavingsCents)}/شحنة`
                        : `Starter (${(activeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%) — Upgrade to Pro & save ${formatMoney(potentialProSavingsCents)}/load`}
                    </div>
                  </Link>
                )}
              </div>
            </div>
          </div>

          {/* One-Click Copy Quote, WhatsApp Share & Dispatch Actions */}
          <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-500">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {isAr
                  ? 'تسوية US GAAP متوازنة بالكامل عبر حساب الأمانة'
                  : 'Balanced US GAAP integer-cent escrow settlement'}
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
            {estimate.customsAdvisor.required && (
              <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-amber-500">
                ~{estimate.customsAdvisor.estimatedClearanceHours}h{' '}
                {isAr ? 'تخليص' : 'clearance'}
              </span>
            )}
          </div>

          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            {isAr ? estimate.customsAdvisor.notesAr : estimate.customsAdvisor.notesEn}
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
