'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  MapPin,
  Package,
  PlusCircle,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  X,
} from 'lucide-react';
import {
  GEO_COUNTRIES,
  HUB_CATEGORY_LABELS,
  MASTER_GEO_HUBS,
  findHubByCode,
  maskPhoneForGuest,
  normalizeEquipmentCode,
  type GccYemenCountryIso2,
  type HubCategory,
  type LogisticsHub,
  type MarketplaceNegotiation,
  type NegotiationKind,
  type ShipmentSummary,
  type TenantPublicProfile,
  type TruckUnitSummary,
  calculateStandbyCharge,
  estimateTruckFreightUsdCents,
  formatShipmentPrimaryPrice,
  formatTruckPrimaryPrice,
  getDefaultStandby24hRate,
  normalizeTruckPricingProfile,
  TRUCK_PRICING_MODE_LABELS,
  type TruckPricingMode,
  type TruckPricingProfile,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { EquipmentSelect } from './EquipmentSelect';
import { GlassSelect } from './GlassSelect';
import { MediaFrame } from './MediaFrame';
import { YemenGccCorridorMap } from './YemenGccCorridorMap';
import { SelfGuidedJourneyBar } from './SelfGuidedJourneyBar';

type MarketTab = 'trucks' | 'loads' | 'organizations';
type ViewMode = 'grid' | 'map';
type SortOption = 'rate_asc' | 'rate_desc' | 'weight_desc' | 'urgency_desc';
type CapabilityFilter =
  | 'ALL'
  | 'standby_24h'
  | 'sanad_fees'
  | 'gcc_approved'
  | 'ngo_5_trucks'
  | 'unclaimed_legacy';

function normalizePlateSearch(raw: string): string {
  return (raw || '').trim().toLowerCase().replace(/[\s/_-]+/g, '');
}

interface ModalTarget {
  kind: NegotiationKind;
  id: string;
  slug: string;
  titleEn: string;
  titleAr: string;
  subtitleEn: string;
  subtitleAr: string;
  suggestedRateCents: number;
  pricingProfile?: TruckPricingProfile;
  previewOnly?: boolean;
}

const URGENCY_RANK: Record<string, number> = {
  CRITICAL: 3,
  URGENT: 2,
  STANDARD: 1,
};

const HUB_TYPE_FILTERS: (HubCategory | 'ALL')[] = [
  'ALL',
  'SEAPORT',
  'LAND_BORDER',
  'DRY_PORT',
  'INDUSTRIAL_CITY',
  'GOVERNORATE_CAPITAL',
  'COMMERCIAL_HUB',
];

function statusLabel(status: string, t: (en: string, ar: string) => string): string {
  switch (status) {
    case 'AVAILABLE_NOW':
      return t('Available Now', 'متاح الآن');
    case 'AVAILABLE_SOON':
      return t('Available Soon', 'متاح قريباً');
    case 'EN_ROUTE_LOADED':
      return t('En Route Loaded', 'في الطريق محمّل');
    case 'PUBLISHED':
      return t('Open for Bids', 'مفتوح للعروض');
    case 'BIDDING':
      return t('Active Bidding', 'مزايدة نشطة');
    case 'ESCROW_FUNDED':
      return t('Escrow Funded', 'الضمان مموّل');
    case 'IN_TRANSIT':
      return t('In Transit', 'في الطريق');
    default:
      return status.replace(/_/g, ' ');
  }
}

export function MarketplaceBoard() {
  const { t, locale, formatMoney, apiBase, user, authFetch, setUser } = useTrucker();
  const [activeTab, setActiveTab] = useState<MarketTab>('trucks');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [equipmentFilter, setEquipmentFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [urgencyFilter, setUrgencyFilter] = useState<'ALL' | UrgencyLevel>('ALL');
  const [pricingModeFilter, setPricingModeFilter] = useState<'ALL' | TruckPricingMode>('ALL');
  const [capabilityFilter, setCapabilityFilter] = useState<CapabilityFilter>('ALL');
  const [countryFilter, setCountryFilter] = useState<GccYemenCountryIso2 | 'ALL'>('ALL');
  const [hubCategoryFilter, setHubCategoryFilter] = useState<HubCategory | 'ALL'>('ALL');
  const [hubFilter, setHubFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('rate_asc');

  const [trucks, setTrucks] = useState<TruckUnitSummary[]>([]);
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [sampleTrucks, setSampleTrucks] = useState<TruckUnitSummary[]>([]);
  const [sampleShipments, setSampleShipments] = useState<ShipmentSummary[]>([]);
  const [organizations, setOrganizations] = useState<TenantPublicProfile[]>([]);
  const [hubs, setHubs] = useState<LogisticsHub[]>([]);
  const [negotiations, setNegotiations] = useState<MarketplaceNegotiation[]>([]);
  const [loading, setLoading] = useState(true);

  // Claim / Link Legacy Truck Ownership Modal State
  const [claimTarget, setClaimTarget] = useState<TruckUnitSummary | null>(null);
  const [claimFullName, setClaimFullName] = useState('');
  const [claimPhone, setClaimPhone] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [claimCompany, setClaimCompany] = useState('');
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [claimSuccessMsg, setClaimSuccessMsg] = useState('');
  const [pendingClaimParam, setPendingClaimParam] = useState('');

  // Modal State
  const [modalTarget, setModalTarget] = useState<ModalTarget | null>(null);
  const [offeredRateUsd, setOfferedRateUsd] = useState('');
  const [daysOrTrips, setDaysOrTrips] = useState('1');
  const [proposerName, setProposerName] = useState('');
  const [proposerPhone, setProposerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');
  const [createdNegotiation, setCreatedNegotiation] = useState<MarketplaceNegotiation | null>(null);
  const [estCalcMode, setEstCalcMode] = useState<TruckPricingMode>('PER_KM');
  const [estCorridorIdx, setEstCorridorIdx] = useState(0);
  const [estDistanceKm, setEstDistanceKm] = useState('350');
  const [estTons, setEstTons] = useState('20');
  const [estWeightKg, setEstWeightKg] = useState('18000');
  const [estCbm, setEstCbm] = useState('40');
  const [estPallets, setEstPallets] = useState('20');
  const [estDays, setEstDays] = useState('2');
  const [estWaitHours, setEstWaitHours] = useState('0');

  // Initialize tab & deep-link query params (?tab=loads|trucks|organizations&q=...&claim=...)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get('tab');
      if (tabParam === 'loads' || tabParam === 'trucks' || tabParam === 'organizations') {
        setActiveTab(tabParam);
      }
      const viewParam = sp.get('view');
      if (viewParam === 'map' || viewParam === 'grid') {
        setViewMode(viewParam);
      }
      const qParam = sp.get('q');
      if (qParam) setSearchQuery(qParam);
      const claimParam = sp.get('claim');
      if (claimParam) setPendingClaimParam(claimParam);
    }
  }, []);

  // Load live marketplace overview
  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`${apiBase}/v2/marketplace/overview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const allTrucks = (data.trucks ?? []) as TruckUnitSummary[];
        const allShipments = (data.shipments ?? []) as ShipmentSummary[];
        const liveTrucks = Array.isArray(data.realTrucks)
          ? (data.realTrucks as TruckUnitSummary[])
          : allTrucks.filter((tr) => !tr.isSampleDemo);
        const liveShipments = Array.isArray(data.realShipments)
          ? (data.realShipments as ShipmentSummary[])
          : allShipments.filter((sh) => !sh.isSampleDemo);
        const demoTrucks = Array.isArray(data.sampleTrucks)
          ? (data.sampleTrucks as TruckUnitSummary[])
          : allTrucks.filter((tr) => Boolean(tr.isSampleDemo));
        const demoShipments = Array.isArray(data.sampleShipments)
          ? (data.sampleShipments as ShipmentSummary[])
          : allShipments.filter((sh) => Boolean(sh.isSampleDemo));
        setTrucks(liveTrucks);
        setShipments(liveShipments);
        setSampleTrucks(demoTrucks);
        setSampleShipments(demoShipments);
        setOrganizations((data.tenants ?? []) as TenantPublicProfile[]);
        setHubs(data.hubs ?? []);
        setNegotiations(data.negotiations ?? []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiBase]);

  // Auto-open claim modal when navigated via /market?claim=<truckId>
  useEffect(() => {
    if (!pendingClaimParam || trucks.length === 0) return;
    const match = trucks.find(
      (tr) =>
        tr.id === pendingClaimParam ||
        tr.slug === pendingClaimParam ||
        normalizePlateSearch(tr.plate) === normalizePlateSearch(pendingClaimParam)
    );
    if (match && match.unclaimedLegacy) {
      openClaimModal(match);
      setPendingClaimParam('');
    }
  }, [pendingClaimParam, trucks]);

  function openClaimModal(truck: TruckUnitSummary) {
    setClaimTarget(truck);
    setClaimFullName(user ? (locale === 'ar' ? user.full_name_ar : user.full_name_en) : '');
    setClaimPhone(user?.phone || '');
    setClaimEmail(user?.email || '');
    setClaimPassword('');
    setClaimCompany(user ? ((locale === 'ar' ? user.tenant_name_ar : user.tenant_name_en) || '') : '');
    setClaimError('');
    setClaimSuccessMsg('');
  }

  async function handleClaimSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!claimTarget) return;
    setClaimError('');
    setClaimSuccessMsg('');
    setClaimSubmitting(true);
    try {
      const isAdmin = Boolean(user && (user.role === 'SUPER_ADMIN' || user.role === 'PLATFORM_OPS'));
      const payload: Record<string, unknown> = {
        truck_id: claimTarget.id,
        plate: claimTarget.plate,
      };
      if (isAdmin && claimEmail.trim()) {
        payload.target_email = claimEmail.trim();
        if (claimPassword.trim()) payload.reset_password = claimPassword.trim();
        if (claimFullName.trim()) payload.full_name_en = claimFullName.trim();
        if (claimPhone.trim()) payload.phone = claimPhone.trim();
        if (claimCompany.trim()) payload.company_name_en = claimCompany.trim();
      } else if (!user) {
        payload.full_name_en = claimFullName.trim();
        payload.full_name_ar = claimFullName.trim();
        payload.phone = claimPhone.trim();
        payload.email = claimEmail.trim();
        payload.password = claimPassword;
        payload.company_name_en = claimCompany.trim() || `${claimFullName.trim()} Fleet`;
        payload.company_name_ar = claimCompany.trim() || claimFullName.trim();
      }

      const res = await authFetch('/v2/fleet/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setClaimError(
          (locale === 'ar' && data?.detail_ar) ||
            data?.detail ||
            t('Could not claim truck ownership. Please check your details.', 'تعذر ربط ملكية الشاحنة. يرجى التحقق من البيانات.')
        );
      } else {
        if (data?.truck) {
          setTrucks((prev) =>
            prev.map((tr) => (tr.id === data.truck.id ? { ...tr, ...data.truck } : tr))
          );
        }
        if (data?.user && !user) {
          setUser(data.user);
        }
        setClaimSuccessMsg(
          t(
            `Ownership of ${claimTarget.model} (${claimTarget.plate || claimTarget.slug}) is now linked and verified!`,
            `تم توثيق وربط ملكية الشاحنة ${claimTarget.model} (${claimTarget.plate || claimTarget.slug}) بنجاح!`
          )
        );
      }
    } catch {
      setClaimError(t('Network error while claiming truck ownership.', 'حدث خطأ في الاتصال أثناء توثيق الملكية.'));
    } finally {
      setClaimSubmitting(false);
    }
  }

  // Open negotiation modal with pre-filled values
  function openNegotiationModal(target: ModalTarget) {
    setModalTarget(target);
    setOfferedRateUsd(String(Math.round(target.suggestedRateCents / 100)));
    setDaysOrTrips('1');
    if (target.pricingProfile) {
      setEstCalcMode(target.pricingProfile.pricing_mode);
      setEstCorridorIdx(0);
      setEstDistanceKm(
        String(target.pricingProfile.corridor_tariffs?.[0]?.estimated_km || 350)
      );
      setEstTons(String(target.pricingProfile.min_mt || target.pricingProfile.min_tons || 20));
      setEstWeightKg(String(target.pricingProfile.min_kg || 18000));
      setEstCbm(String(target.pricingProfile.min_cbm || 40));
      setEstPallets(String(Math.min(20, target.pricingProfile.pallet_capacity || 20)));
      setEstDays('2');
      setEstWaitHours('0');
    }
    setProposerName(user ? (locale === 'ar' ? user.full_name_ar : user.full_name_en) : '');
    setProposerPhone(user?.phone || '');
    setNotes('');
    setModalError('');
    setCreatedNegotiation(null);
  }

  async function handleNegotiationSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!modalTarget || modalTarget.previewOnly) return;
    setModalError('');
    setSubmitting(true);
    try {
      const res = await fetch(`${apiBase}/v2/marketplace/negotiations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: modalTarget.kind,
          target_id: modalTarget.id,
          offered_rate_usd: Number(offeredRateUsd),
          days_or_trips: Number(daysOrTrips) || 1,
          proposer_name: proposerName,
          proposer_phone: proposerPhone,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setModalError(
          data?.detail ||
            t('Please enter a valid rate, name, and phone number.', 'يرجى إدخال السعر والاسم ورقم الهاتف بشكل صحيح.')
        );
      } else {
        const neg = data as MarketplaceNegotiation;
        setCreatedNegotiation(neg);
        setNegotiations((prev) => [neg, ...prev]);
        if (modalTarget.kind === 'LOAD_BID') {
          setShipments((prev) =>
            prev.map((s) =>
              s.id === modalTarget.id
                ? {
                    ...s,
                    bids: s.bids + 1,
                    status: s.status === 'PUBLISHED' ? 'BIDDING' : s.status,
                  }
                : s
            )
          );
        }
      }
    } catch {
      setModalError(
        t('Could not submit request. Check your connection and retry.', 'تعذر إرسال الطلب. تحقق من الاتصال وحاول مجدداً.')
      );
    } finally {
      setSubmitting(false);
    }
  }

  const filterTruckList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qPlate = normalizePlateSearch(searchQuery);
    const selectedHub = hubFilter ? findHubByCode(hubFilter) ?? hubs.find((h) => h.hub_code === hubFilter) : undefined;
    return (source: TruckUnitSummary[]) => {
      const list = source.filter((tr) => {
        if (
          equipmentFilter !== 'ALL' &&
          normalizeEquipmentCode(tr.type) !== normalizeEquipmentCode(equipmentFilter)
        ) {
          return false;
        }
        if (statusFilter !== 'ALL' && tr.status !== statusFilter) return false;
        const prof = normalizeTruckPricingProfile(tr.pricingProfile, {
          dailyRateCents: tr.rate,
          perKmRateCents: tr.perKmRateCents,
        });
        if (pricingModeFilter !== 'ALL' && prof.pricing_mode !== pricingModeFilter) return false;
        if (capabilityFilter === 'standby_24h' && !prof.standby_enabled) return false;
        if (capabilityFilter === 'sanad_fees' && !prof.road_official_fees_enabled) return false;
        if (capabilityFilter === 'gcc_approved' && !tr.gcc_cross_border_approved) return false;
        if (capabilityFilter === 'unclaimed_legacy' && !tr.unclaimedLegacy) return false;
        if (countryFilter !== 'ALL') {
          const isYemen = tr.latitude < 19.2 && tr.longitude < 54.5;
          if (countryFilter === 'YE' && !isYemen) return false;
          if (countryFilter !== 'YE' && isYemen && !tr.gcc_cross_border_approved) return false;
        }
        if (selectedHub) {
          const cityMatch =
            (tr.city_en || '').toLowerCase().includes(selectedHub.name_en.toLowerCase().split(' ')[0]) ||
            (tr.city_en || '').toLowerCase().includes(selectedHub.governorate_or_region_en.toLowerCase().split(' ')[0]) ||
            (tr.corridorLabelEn || '').toLowerCase().includes(selectedHub.name_en.toLowerCase().split(' ')[0]);
          if (!cityMatch) return false;
        }
        if (q) {
          const plateNorm = normalizePlateSearch(tr.plate);
          const slugNorm = normalizePlateSearch(tr.slug);
          const plateMatch = Boolean(qPlate && (plateNorm.includes(qPlate) || slugNorm.includes(qPlate)));
          const modeLabel = TRUCK_PRICING_MODE_LABELS[prof.pricing_mode];
          const hay = [
            tr.plate,
            tr.slug,
            tr.model,
            tr.type,
            tr.type.replace(/_/g, ' '),
            tr.city_en,
            tr.city_ar,
            tr.corridorLabelEn,
            tr.corridorLabelAr,
            tr.carrier_name_en,
            tr.carrier_name_ar,
            prof.pricing_mode,
            modeLabel?.en,
            modeLabel?.ar,
            prof.currency,
            prof.standby_enabled ? 'standby 24h مبيت انتظار' : '',
            prof.road_official_fees_enabled ? 'sanad سند official fees' : '',
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!plateMatch && !hay.includes(q)) return false;
        }
        return true;
      });
      return [...list].sort((a, b) => {
        if (sortBy === 'rate_asc') return a.rate - b.rate;
        if (sortBy === 'rate_desc') return b.rate - a.rate;
        if (sortBy === 'weight_desc') return (b.payloadKg ?? 0) - (a.payloadKg ?? 0);
        return (a.status === 'AVAILABLE_NOW' ? 0 : 1) - (b.status === 'AVAILABLE_NOW' ? 0 : 1);
      });
    };
  }, [hubs, searchQuery, equipmentFilter, statusFilter, pricingModeFilter, capabilityFilter, countryFilter, hubFilter, sortBy]);

  const filteredTrucks = useMemo(() => filterTruckList(trucks), [filterTruckList, trucks]);
  const filteredSampleTrucks = useMemo(() => filterTruckList(sampleTrucks), [filterTruckList, sampleTrucks]);

  const filteredOrganizations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return organizations.filter((tn) => {
      const fleetCount = Math.max(
        tn.active_trucks_count || 0,
        trucks.filter((tr) => tr.carrier_slug === tn.slug).length
      );
      if (capabilityFilter === 'ngo_5_trucks' && fleetCount < 5) return false;
      if (countryFilter !== 'ALL' && tn.country_iso2 !== countryFilter) return false;
      if (q) {
        const hay = [
          tn.name_en,
          tn.name_ar,
          tn.slug,
          tn.tenant_type,
          tn.city_en,
          tn.city_ar,
          ...(tn.corridors_en || []),
          ...(tn.corridors_ar || []),
          tn.description_en,
          tn.description_ar,
          fleetCount >= 5 ? '5 certified trucks tender ngo مناقصات' : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [organizations, trucks, searchQuery, capabilityFilter, countryFilter]);

  const filterShipmentList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (source: ShipmentSummary[]) => {
      const list = source.filter((sh) => {
        const originHub = findHubByCode(sh.originHubCode);
        const destHub = findHubByCode(sh.destinationHubCode);
        if (equipmentFilter !== 'ALL' && sh.requiredTruckType !== equipmentFilter) return false;
        if (urgencyFilter !== 'ALL' && (sh.urgency || 'STANDARD') !== urgencyFilter) return false;
        if (
          countryFilter !== 'ALL' &&
          originHub?.country_iso2 !== countryFilter &&
          destHub?.country_iso2 !== countryFilter
        ) {
          return false;
        }
        if (
          hubCategoryFilter !== 'ALL' &&
          originHub?.hub_category !== hubCategoryFilter &&
          destHub?.hub_category !== hubCategoryFilter
        ) {
          return false;
        }
        if (
          hubFilter &&
          sh.originHubCode !== hubFilter &&
          sh.destinationHubCode !== hubFilter
        ) {
          return false;
        }
        if (q) {
          const hay = [
            sh.ref,
            sh.titleEn,
            sh.titleAr,
            sh.route,
            sh.routeAr,
            sh.commodityCategory,
            sh.requiredTruckType,
            sh.shipperNameEn,
            sh.shipperNameAr,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return [...list].sort((a, b) => {
        if (sortBy === 'rate_asc') return a.rate - b.rate;
        if (sortBy === 'rate_desc') return b.rate - a.rate;
        if (sortBy === 'weight_desc') return (b.cargoWeightKg ?? 0) - (a.cargoWeightKg ?? 0);
        return (
          (URGENCY_RANK[b.urgency || 'STANDARD'] ?? 1) -
            (URGENCY_RANK[a.urgency || 'STANDARD'] ?? 1) || b.bids - a.bids
        );
      });
    };
  }, [searchQuery, equipmentFilter, urgencyFilter, countryFilter, hubCategoryFilter, hubFilter, sortBy]);

  const filteredShipments = useMemo(() => filterShipmentList(shipments), [filterShipmentList, shipments]);
  const filteredSampleShipments = useMemo(
    () => filterShipmentList(sampleShipments),
    [filterShipmentList, sampleShipments]
  );

  function resetFilters() {
    setSearchQuery('');
    setEquipmentFilter('ALL');
    setStatusFilter('ALL');
    setUrgencyFilter('ALL');
    setPricingModeFilter('ALL');
    setCapabilityFilter('ALL');
    setCountryFilter('ALL');
    setHubCategoryFilter('ALL');
    setHubFilter('');
    setSortBy('rate_asc');
  }

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      equipmentFilter !== 'ALL' ||
      statusFilter !== 'ALL' ||
      urgencyFilter !== 'ALL' ||
      pricingModeFilter !== 'ALL' ||
      capabilityFilter !== 'ALL' ||
      countryFilter !== 'ALL' ||
      hubCategoryFilter !== 'ALL' ||
      hubFilter
  );

  const offeredUsdNum = Number(offeredRateUsd);
  const previewCents =
    Number.isFinite(offeredUsdNum) && offeredUsdNum > 0 ? Math.round(offeredUsdNum * 100) : 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Page Header & Direct Action Strip */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="text-xs font-semibold text-amber-500">
            {t('LIVE YEMEN & GCC FREIGHT EXCHANGE', 'سوق الشحن الحي — اليمن والخليج')}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
            {t('Public Marketplace — Available Trucks & Open Loads', 'السوق العام — الشاحنات المتاحة والشحنات المفتوحة')}
          </h1>
          <p className="text-sm theme-muted">
            {t(
              'Filter verified capacity and escrow-backed commercial, cold-chain, humanitarian aid, industrial/solar, and bonded customs loads across all 22 Yemeni governorates, seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali), and land borders (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha).',
              'صفِّ الشاحنات المعتمدة والشحنات التجارية والمبردة والإغاثية والصناعية والجمركية المؤمّنة عبر جميع محافظات اليمن الـ22 والموانئ البحرية (عدن، الحديدة، المكلا، المخا، جدة، الدمام، صلالة، جبل علي) والمنافذ البرية (الوديعة، شحن، صرفيت، الطوال، البطحاء).'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/truck-portal"
            className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap flex items-center gap-1.5 hover:border-amber-500/60 transition-colors"
          >
            <PlusCircle className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>{t('List a Truck', 'أضف شاحنة')}</span>
          </Link>
          <Link
            href="/shipper-portal"
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold whitespace-nowrap flex items-center gap-1.5 transition-colors"
          >
            <PlusCircle className="w-4 h-4 shrink-0" />
            <span>{t('Post a Load', 'انشر شحنة')}</span>
          </Link>
        </div>
      </section>

      {/* Self-Guided Role Journey Bar */}
      <SelfGuidedJourneyBar defaultPersona="shipper" compact />

      {/* Live Real Market Counters Strip (Strictly Real User-Published Only) */}
      <section
        data-testid="live-market-counters"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3.5"
      >
        <div className="lightable-card rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 border border-emerald-500/30">
          <div>
            <div className="text-[11px] font-bold text-emerald-500">
              {t('Real Verified Trucks', 'الشاحنات الحقيقية الموثقة')}
            </div>
            <div className="text-xs theme-muted mt-0.5">
              {t('Live carrier-published units only', 'الشاحنات المنشورة فعلياً من الناقلين فقط')}
            </div>
          </div>
          <span className="font-mono text-2xl font-extrabold text-emerald-400">
            {trucks.length}
          </span>
        </div>

        <div className="lightable-card rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 border border-amber-500/30">
          <div>
            <div className="text-[11px] font-bold text-amber-500">
              {t('Live Real Loads', 'الشحنات الحقيقية المباشرة')}
            </div>
            <div className="text-xs theme-muted mt-0.5">
              {t('Live shipper & NGO-published cargo only', 'الشحنات المنشورة فعلياً من الشاحنين والمنظمات فقط')}
            </div>
          </div>
          <span className="font-mono text-2xl font-extrabold text-amber-400">
            {shipments.length}
          </span>
        </div>

        {sampleTrucks.length > 0 || sampleShipments.length > 0 ? (
          <div className="lightable-card rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 border border-dashed border-sky-500/35 bg-sky-500/5">
            <div>
              <div className="text-[11px] font-bold text-sky-400">
                {t('Isolated Visitor Demo Showcase', 'معاينة تجريبية للزوار (معزولة)')}
              </div>
              <div className="text-xs theme-muted mt-0.5">
                {t(
                  `${sampleTrucks.length} sample trucks · ${sampleShipments.length} sample loads (read-only)`,
                  `${sampleTrucks.length} شاحنات نموذجية · ${sampleShipments.length} شحنات نموذجية (للمعاينة فقط)`
                )}
              </div>
            </div>
            <a
              href="#visitor-sample-showcase"
              className="text-xs font-bold text-sky-400 hover:underline whitespace-nowrap"
            >
              {t('View Below ↓', 'عرض بالأسفل ↓')}
            </a>
          </div>
        ) : (
          <div className="lightable-card rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 border border-amber-500/25">
            <div>
              <div className="text-[11px] font-bold text-amber-400">
                {t('Verified Organizations', 'المؤسسات الموثقة')}
              </div>
              <div className="text-xs theme-muted mt-0.5">
                {t('Active production shipper, carrier & NGO portals', 'البوابات الإنتاجية النشطة للشاحنين والناقلين والمنظمات')}
              </div>
            </div>
            <span className="font-mono text-2xl font-extrabold text-amber-300">
              {organizations.length}
            </span>
          </div>
        )}
      </section>

      {/* Tabs + View Switcher + Filter Toolbar */}
      <section className="lightable-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Primary Marketplace Tabs */}
          <div className="inline-flex p-1 rounded-xl border theme-surface gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('trucks')}
              className={`px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-2 cursor-pointer transition-colors ${
                activeTab === 'trucks'
                  ? 'bg-amber-500 text-slate-950'
                  : 'theme-muted hover:text-[var(--text-primary)]'
              }`}
            >
              <Truck className="w-4 h-4 shrink-0" />
              <span>{t('Available Trucks', 'الشاحنات المتاحة')}</span>
              <span className="font-mono text-[11px] opacity-80">({filteredTrucks.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('loads')}
              className={`px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-2 cursor-pointer transition-colors ${
                activeTab === 'loads'
                  ? 'bg-amber-500 text-slate-950'
                  : 'theme-muted hover:text-[var(--text-primary)]'
              }`}
            >
              <Package className="w-4 h-4 shrink-0" />
              <span>{t('Open Freight Loads', 'الشحنات المفتوحة')}</span>
              <span className="font-mono text-[11px] opacity-80">({filteredShipments.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('organizations')}
              className={`px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-2 cursor-pointer transition-colors ${
                activeTab === 'organizations'
                  ? 'bg-amber-500 text-slate-950'
                  : 'theme-muted hover:text-[var(--text-primary)]'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span>{t('Transporters & Companies', 'الناقلون والشركات')}</span>
              <span className="font-mono text-[11px] opacity-80">({filteredOrganizations.length})</span>
            </button>
          </div>

          {/* Grid vs Map View Toggle */}
          <div className="flex items-center gap-2">
            <div className="inline-flex p-1 rounded-xl border theme-surface gap-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-[var(--text-primary)] text-[var(--bg-app)]'
                    : 'theme-muted'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>{t('Cards View', 'عرض البطاقات')}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('map')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'map'
                    ? 'bg-[var(--text-primary)] text-[var(--bg-app)]'
                    : 'theme-muted'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>{t('Corridor Map', 'خريطة الممرات')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Rich Filters Row */}
        <div className="relative z-30 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 pt-2 border-t border-[var(--border-subtle)]">
          <div className="min-w-0 lg:col-span-4 relative">
            <Search className="w-4 h-4 theme-muted absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeTab === 'trucks'
                  ? t('Search plate (1/46850, 46850), Fuso, carrier, corridor, standby, سند...', 'ابحث باللوحة (1/46850)، الطراز، الناقل، الممر، مبيت، سند...')
                  : activeTab === 'loads'
                    ? t('Search load ref, cargo, shipper, NGO, port/border, pricing mode...', 'ابحث برقم الشحنة، البضاعة، الشاحن، المنظمة، الميناء/المنفذ...')
                    : t('Search transporter, shipper, UN/NGO, 3PL, customs broker, corridor...', 'ابحث عن ناقل، شركة، منظمة، 3PL، مخلّص جمركي، ممر...')
              }
              className="theme-input w-full rounded-xl ps-10 pe-3 py-2 text-xs"
            />
          </div>

          <div className="min-w-0 lg:col-span-2">
            <EquipmentSelect
              value={equipmentFilter}
              onChange={(code) => setEquipmentFilter(code)}
              locale={locale}
              includeAllOption
              compact
            />
          </div>

          <div className="min-w-0 lg:col-span-2">
            {activeTab === 'trucks' ? (
              <GlassSelect
                ariaLabel={t('Availability filter', 'تصفية الجاهزية')}
                value={statusFilter}
                onChange={(val) => setStatusFilter(val)}
                compact
                options={[
                  { value: 'ALL', label: t('All Statuses', 'جميع الحالات') },
                  { value: 'AVAILABLE_NOW', label: t('Available Now', 'متاح الآن') },
                  { value: 'AVAILABLE_SOON', label: t('Available Soon', 'متاح قريباً') },
                  { value: 'EN_ROUTE_LOADED', label: t('En Route Loaded', 'في الطريق محمّل') },
                ]}
              />
            ) : (
              <GlassSelect
                ariaLabel={t('Urgency filter', 'تصفية الأولوية')}
                value={urgencyFilter}
                onChange={(val) => setUrgencyFilter(val as 'ALL' | UrgencyLevel)}
                compact
                options={[
                  { value: 'ALL', label: t('All Urgencies', 'جميع الأولويات') },
                  { value: 'CRITICAL', label: t('Critical Priority', 'طارئ جداً') },
                  { value: 'URGENT', label: t('Urgent Dispatch', 'عاجل') },
                  { value: 'STANDARD', label: t('Standard Schedule', 'جدول عادي') },
                ]}
              />
            )}
          </div>

          <div className="min-w-0 lg:col-span-2">
            <GlassSelect
              ariaLabel={t('Country filter', 'تصفية الدولة')}
              value={countryFilter}
              onChange={(val) => setCountryFilter(val as GccYemenCountryIso2 | 'ALL')}
              compact
              options={[
                { value: 'ALL', label: t('All Countries (YE + GCC)', 'كل الدول (اليمن والخليج)') },
                ...GEO_COUNTRIES.map((c) => ({
                  value: c.iso2,
                  label: locale === 'ar' ? `${c.nameAr} (${c.iso2})` : `${c.nameEn} (${c.iso2})`,
                })),
              ]}
            />
          </div>

          <div className="min-w-0 lg:col-span-2">
            <GlassSelect
              ariaLabel={t('Hub type filter', 'تصفية نوع المحور')}
              value={hubCategoryFilter}
              onChange={(val) => setHubCategoryFilter(val as HubCategory | 'ALL')}
              compact
              align="end"
              options={HUB_TYPE_FILTERS.map((cat) => ({
                value: cat,
                label:
                  cat === 'ALL'
                    ? t('All Hub Types', 'كل أنواع المحاور')
                    : locale === 'ar'
                      ? HUB_CATEGORY_LABELS[cat].ar
                      : HUB_CATEGORY_LABELS[cat].en,
              }))}
            />
          </div>

          <div className="min-w-0 lg:col-span-4">
            <GlobalPortCombobox
              value={hubFilter}
              onChange={(code) => setHubFilter(code)}
              locale={locale}
              allowCustomFallback
              compact
              placeholder={t('All Global Ports, Airports & Hubs', 'جميع الموانئ والمطارات والمحاور')}
            />
          </div>

          <div className="min-w-0 lg:col-span-4">
            <GlassSelect
              ariaLabel={t('Sort results', 'ترتيب النتائج')}
              value={sortBy}
              onChange={(val) => setSortBy(val as SortOption)}
              compact
              options={[
                { value: 'rate_asc', label: t('Rate: Low → High', 'السعر: الأقل ← الأعلى') },
                { value: 'rate_desc', label: t('Rate: High → Low', 'السعر: الأعلى ← الأقل') },
                { value: 'weight_desc', label: t('Heaviest Capacity', 'الأعلى حمولة') },
                {
                  value: 'urgency_desc',
                  label:
                    activeTab === 'trucks'
                      ? t('Available First', 'المتاح الآن أولاً')
                      : t('Urgency & Most Bids', 'الأولوية والأكثر عروضاً'),
                },
              ]}
            />
          </div>
          <div className="min-w-0 lg:col-span-3">
            <GlassSelect
              ariaLabel={t('Pricing model filter', 'تصفية نموذج التسعير')}
              value={pricingModeFilter}
              onChange={(val) => setPricingModeFilter(val as 'ALL' | TruckPricingMode)}
              compact
              options={[
                { value: 'ALL', label: t('All 9 Pricing Modes', 'كل نماذج التسعير (9)') },
                ...(Object.keys(TRUCK_PRICING_MODE_LABELS) as TruckPricingMode[]).map((mode) => ({
                  value: mode,
                  label:
                    locale === 'ar'
                      ? TRUCK_PRICING_MODE_LABELS[mode].ar
                      : TRUCK_PRICING_MODE_LABELS[mode].en,
                })),
              ]}
            />
          </div>

          <div className="min-w-0 lg:col-span-3">
            <GlassSelect
              ariaLabel={t('Operational capability filter', 'تصفية المزايا التشغيلية')}
              value={capabilityFilter}
              onChange={(val) => setCapabilityFilter(val as CapabilityFilter)}
              compact
              options={[
                { value: 'ALL', label: t('All Capabilities', 'كل المزايا التشغيلية') },
                { value: 'standby_24h', label: t('24h Standby Supported', 'يدعم مبيت 24 ساعة') },
                { value: 'sanad_fees', label: t('Official Fees via Sanad (سند)', 'الرسوم الرسمية بسند') },
                { value: 'gcc_approved', label: t('GCC Cross-Border Approved', 'معتمد للعبور الخليجي') },
                { value: 'ngo_5_trucks', label: t('>= 5 Certified Trucks (UN/NGO)', '≥ 5 شاحنات معتمدة للمناقصات') },
                { value: 'unclaimed_legacy', label: t('Unclaimed Legacy Trucks', 'شاحنات بانتظار ربط المالك') },
              ]}
            />
          </div>

          <div className="min-w-0 lg:col-span-2 flex items-center justify-end">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="w-full px-3 py-2 rounded-xl border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-xs font-bold cursor-pointer transition-colors"
              >
                {t('Clear Filters', 'مسح الفلاتر')}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Listings Area: Cards View OR Map Split View */}
      {loading ? (
        <div className="lightable-card rounded-2xl p-10 text-center text-sm theme-muted">
          {t('Loading live Yemen & GCC marketplace inventory...', 'جاري تحميل بيانات السوق الحية لممرات اليمن والخليج...')}
        </div>
      ) : (
        <div
          className={
            viewMode === 'map'
              ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'
              : 'space-y-6'
          }
        >
          {/* Smart-Zoom Interactive Corridor Map Panel when Map View is Active */}
          {viewMode === 'map' && (
            <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-2">
              <YemenGccCorridorMap
                originHub={hubFilter ? findHubByCode(hubFilter) : null}
                selectedHubCode={hubFilter || undefined}
                trucks={filteredTrucks}
                compact
                onSelectHub={(hub) =>
                  setHubFilter((prev) => (prev === hub.hub_code ? '' : hub.hub_code))
                }
              />
              {hubFilter && (
                <div className="flex items-center justify-between px-2 text-xs theme-muted">
                  <span>
                    {t('Filtered by hub:', 'تصفية حسب المحور:')}{' '}
                    <span className="font-mono font-bold text-amber-500">{hubFilter}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setHubFilter('')}
                    className="text-amber-500 hover:underline font-semibold cursor-pointer"
                  >
                    {t('Clear Hub Filter', 'إزالة تصفية المحور')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Listings Grid */}
          <div className={viewMode === 'map' ? 'lg:col-span-7' : ''}>
            {activeTab === 'organizations' ? (
              filteredOrganizations.length === 0 ? (
                <div className="lightable-card rounded-2xl p-10 text-center space-y-3">
                  <Building2 className="w-6 h-6 theme-muted mx-auto" />
                  <p className="text-sm font-semibold">
                    {t('No transporters, shippers, NGOs, or brokers matched your filters.', 'لا توجد شركات أو ناقلون أو منظمات مطابقة لخيارات البحث.')}
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    {t('Reset All Filters', 'إعادة ضبط الفلاتر')}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredOrganizations.map((tn) => {
                    const fleetCount = Math.max(
                      tn.active_trucks_count || 0,
                      trucks.filter((tr) => tr.carrier_slug === tn.slug).length
                    );
                    const ngoEligible = fleetCount >= 5;
                    return (
                      <article
                        key={tn.id}
                        className="lightable-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-500 font-mono font-bold text-[10px]">
                              {tn.tenant_type.replace(/_/g, ' ')}
                            </span>
                            {ngoEligible && (
                              <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-400 font-mono font-bold text-[10px]">
                                {t('>= 5 Certified Fleet', '≥ 5 شاحنات معتمدة')}
                              </span>
                            )}
                          </div>
                          <div>
                            <h3 className="text-base font-extrabold leading-snug">
                              <Link href={`/${tn.slug}`} className="hover:text-amber-500 transition-colors">
                                {t(tn.name_en, tn.name_ar)}
                              </Link>
                            </h3>
                            <div className="text-xs theme-muted mt-0.5">
                              {t(tn.city_en, tn.city_ar)} · {tn.country_iso2}
                            </div>
                          </div>
                          <p className="text-xs theme-muted leading-relaxed line-clamp-3">
                            {t(tn.description_en, tn.description_ar)}
                          </p>
                          {(tn.corridors_en?.length || 0) > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {(locale === 'ar' ? tn.corridors_ar || tn.corridors_en : tn.corridors_en)
                                .slice(0, 3)
                                .map((cor) => (
                                  <span
                                    key={cor}
                                    className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] text-[10px] theme-muted"
                                  >
                                    {cor}
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>
                        <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
                          <span className="font-mono theme-muted">
                            {fleetCount} {t('trucks', 'شاحنات')} · {tn.completed_trips} {t('trips', 'رحلة')}
                          </span>
                          <Link
                            href={`/${tn.slug}`}
                            className="font-bold text-amber-500 hover:underline inline-flex items-center gap-1"
                          >
                            <span>{t('Open Profile', 'فتح الملف')}</span>
                            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                          </Link>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : activeTab === 'trucks' ? (
              filteredTrucks.length === 0 ? (
                <div className="lightable-card rounded-2xl p-8 sm:p-10 text-center space-y-4">
                  <Truck className="w-7 h-7 text-amber-500 mx-auto" />
                  <div className="space-y-1.5 max-w-lg mx-auto">
                    <p className="text-base font-extrabold">
                      {trucks.length === 0
                        ? t(
                            'No real user-published trucks are live right now.',
                            'لا توجد شاحنات حقيقية منشورة من الناقلين في هذه اللحظة.'
                          )
                        : t(
                            'No real user-published trucks matched your active filters.',
                            'لا توجد شاحنات حقيقية مطابقة لخيارات التصفية الحالية.'
                          )}
                    </p>
                    <p className="text-xs theme-muted leading-relaxed">
                      {t(
                        'List your fleet for free to appear immediately in the live transactional market, or inspect the read-only Visitor Sample & Demo Overview cards directly below.',
                        'أضف شاحنتك مجاناً لتظهر فوراً في السوق الحي، أو استعرض بطاقات المعاينة التجريبية للزوار في القسم المعزول بالأسفل.'
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <Link
                      href="/truck-portal"
                      className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                    >
                      <PlusCircle className="w-4 h-4 shrink-0" />
                      <span>{t('+ List a Truck', '+ أضف شاحنة')}</span>
                    </Link>
                    <Link
                      href="/shipper-portal"
                      className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 hover:border-amber-500/60 transition-colors"
                    >
                      <PlusCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>{t('+ Post a Load', '+ انشر شحنة')}</span>
                    </Link>
                    {trucks.length > 0 && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer hover:border-amber-500/60"
                      >
                        {t('Reset All Filters', 'إعادة ضبط جميع الفلاتر')}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  className={
                    viewMode === 'map'
                      ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                      : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5'
                  }
                >
                  {filteredTrucks.map((truck) => {
                    const isFocused = Boolean(hubFilter);
                    return (
                      <article
                        key={truck.id}
                        className={`lightable-card rounded-2xl overflow-hidden flex flex-col justify-between group transition-colors ${
                          isFocused ? 'border-amber-500 ring-1 ring-amber-500/40' : ''
                        }`}
                      >
                        <div>
                          <MediaFrame
                            src={
                              truck.richProfile?.primary_photo_url ||
                              truck.imageUrl ||
                              '/images/hero_yemen_gcc_corridor.jpg'
                            }
                            alt={`${truck.model} (${truck.plate})`}
                            aspectClassName="aspect-[16/10]"
                            fallbackTitle={truck.model}
                            fallbackSubtitle={truck.plate}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono font-bold text-amber-300" dir="ltr">
                                {truck.plate}
                              </span>
                              <span
                                className={
                                  truck.status === 'AVAILABLE_NOW'
                                    ? 'font-bold text-emerald-300'
                                    : 'font-semibold text-sky-300'
                                }
                              >
                                {statusLabel(truck.status, t)}
                              </span>
                            </div>
                          </MediaFrame>

                          <div className="p-5 space-y-3">
                            <div>
                              <h2 className="text-base font-extrabold leading-snug">
                                <Link href={`/${truck.slug}`} className="hover:text-amber-500 transition-colors">
                                  {truck.model}
                                </Link>
                              </h2>
                              <div className="text-xs theme-muted mt-1">
                                {truck.type.replace(/_/g, ' ')} ·{' '}
                                {truck.payloadKg
                                  ? `${(truck.payloadKg / 1000).toFixed(0)}T`
                                  : '30T'}{' '}
                                {truck.gcc_cross_border_approved
                                  ? `· ${t('GCC Approved', 'معتمد للخليج')}`
                                  : ''}
                              </div>
                            </div>

                            <div className="text-xs theme-muted flex items-start gap-1.5">
                              <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                              <span>
                                {t(
                                  truck.corridorLabelEn || truck.city_en || 'Yemen Corridor',
                                  truck.corridorLabelAr || truck.city_ar || 'ممر اليمن'
                                )}
                              </span>
                            </div>

                            <div className="text-xs theme-muted flex flex-wrap items-center gap-1.5">
                              <span>{t('Carrier:', 'الناقل:')}</span>
                              {truck.carrier_slug ? (
                                <Link
                                  href={`/${truck.carrier_slug}`}
                                  className="font-semibold text-[var(--text-primary)] hover:text-amber-500"
                                >
                                  {t(
                                    truck.carrier_name_en || truck.carrier_slug,
                                    truck.carrier_name_ar || truck.carrier_slug
                                  )}
                                </Link>
                              ) : (
                                <span>{t('Registered Fleet', 'أسطول مسجل')}</span>
                              )}
                              {truck.carrier_kyb_status === 'APPROVED' || truck.carrier_kyc_verified === true ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                                  {t('Approved', 'معتمد رسمياً')}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400">
                                  {t('Pending Verification', 'قيد المراجعة والتوثيق')}
                                </span>
                              )}
                            </div>

                            {/* Guest PII protection strip */}
                            {!user && (
                              <div className="text-[11px] theme-muted flex items-center gap-1.5 pt-1">
                                <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                <span>
                                  {t('Driver contact masked:', 'هاتف السائق محجوب:')}{' '}
                                  <span className="font-mono" dir="ltr">
                                    {maskPhoneForGuest('+967770412990')}
                                  </span>
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {(() => {
                          const priced = formatTruckPrimaryPrice(truck, formatMoney, locale === 'ar');
                          const prof = priced.profile;
                          const extraCorridors = (prof.corridor_tariffs || []).slice(
                            prof.pricing_mode === 'CORRIDOR_TRIP' ? 1 : 0,
                            prof.pricing_mode === 'CORRIDOR_TRIP' ? 3 : 2
                          );
                          return (
                            <div className="px-5 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3">
                              <div className="flex items-end justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-[11px] font-semibold theme-muted">
                                    {priced.modeLabel}
                                  </div>
                                  <div className="text-base sm:text-lg font-extrabold font-mono text-amber-500">
                                    {priced.headline}
                                  </div>
                                  {priced.subline && (
                                    <div className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
                                      {priced.subline}
                                    </div>
                                  )}
                                </div>
                                <Link
                                  href={`/${truck.slug}`}
                                  className="text-xs font-semibold theme-muted hover:text-amber-500 whitespace-nowrap shrink-0"
                                >
                                  {t('Inspect Details →', 'التفاصيل ←')}
                                </Link>
                              </div>

                              {/* Secondary Corridor Tariff Pills */}
                              {extraCorridors.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {extraCorridors.map((c, idx) => (
                                    <span
                                      key={`${c.origin}-${c.destination}-${idx}`}
                                      className="px-2 py-0.5 rounded-lg border border-amber-500/30 bg-amber-500/8 text-[10px] font-semibold"
                                    >
                                      {locale === 'ar'
                                        ? `${c.origin_ar || c.origin} ↔ ${c.destination_ar || c.destination}`
                                        : `${c.origin} ↔ ${c.destination}`}
                                      :{' '}
                                      <span className="font-mono text-amber-500">
                                        {formatMoney(Math.round(c.price * 100))}
                                      </span>
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Owner Operational Inclusions & Terms */}
                              <div className="flex flex-wrap gap-1.5 text-[10px]">
                                {prof.accepts_partial_load && (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-500 font-semibold">
                                    {t('Accepts Partial Load', 'يقبل حمولة جزئية')}
                                  </span>
                                )}
                                {prof.pallet_capacity && (
                                  <span className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] theme-muted font-mono">
                                    {prof.pallet_capacity} {t('Pallets', 'طبلية')}
                                  </span>
                                )}
                                {prof.fuel_included && (
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-500 font-semibold">
                                    {t('Fuel Included', 'شامل الوقود')}
                                  </span>
                                )}
                                {prof.driver_included && (
                                  <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-400 font-semibold">
                                    {t('With Driver', 'مع سائق')}
                                  </span>
                                )}
                                {prof.border_fees_included && (
                                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/12 text-indigo-400 font-semibold">
                                    {t('Border Fees Incl.', 'شامل رسوم المنافذ')}
                                  </span>
                                )}
                                {prof.negotiable && (
                                  <span className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] theme-muted font-semibold">
                                    {t('Negotiable', 'قابل للتفاوض')}
                                  </span>
                                )}
                                {prof.standby_enabled && (
                                  <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-400 font-mono font-semibold">
                                    {t('Standby:', 'مبيت:')}{' '}
                                    {formatMoney(
                                      Math.round(
                                        (prof.standby_rate_per_24h || getDefaultStandby24hRate(truck.type)) * 100
                                      )
                                    )}
                                    /24h ({prof.standby_grace_hours ?? 12}h {t('free', 'سماح')})
                                  </span>
                                )}
                                {prof.road_official_fees_enabled && (
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-500 font-semibold">
                                    {t('Official Fees via Sanad (سند)', 'الرسوم الرسمية بسند (سند)')}
                                  </span>
                                )}
                                {!prof.standby_enabled && prof.demurrage_per_day && (
                                  <span className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] theme-muted font-mono">
                                    {t('Waiting:', 'انتظار:')}{' '}
                                    {formatMoney(Math.round(prof.demurrage_per_day * 100))}/{t('d', 'يوم')}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openNegotiationModal({
                                      kind: 'TRUCK_RENTAL',
                                      id: truck.id,
                                      slug: truck.slug,
                                      titleEn: truck.plate ? `${truck.model} (${truck.plate})` : truck.model,
                                      titleAr: truck.plate ? `${truck.model} (${truck.plate})` : truck.model,
                                      subtitleEn: truck.corridorLabelEn || truck.city_en || 'Yemen Corridor',
                                      subtitleAr: truck.corridorLabelAr || truck.city_ar || 'ممر اليمن',
                                      suggestedRateCents: priced.suggestedUsdCents,
                                      pricingProfile: prof,
                                    })
                                  }
                                  className="flex-1 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer transition-colors"
                                >
                                  {t('Estimate & Request Truck', 'احسب التسعيرة واطلب الشاحنة')}
                                </button>
                                {!user && (
                                  <Link
                                    href="/login"
                                    className="px-3 py-2.5 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
                                  >
                                    {t('Sign In', 'دخول')}
                                  </Link>
                                )}
                                {truck.unclaimedLegacy && (
                                  <button
                                    type="button"
                                    onClick={() => openClaimModal(truck)}
                                    className="w-full px-3.5 py-2 rounded-xl border border-sky-500/45 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                  >
                                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                                    <span>{t('Claim / Link Truck Ownership', 'توثيق وربط ملكية الشاحنة')}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </article>
                    );
                  })}
                </div>
              )
            ) : filteredShipments.length === 0 ? (
              <div className="lightable-card rounded-2xl p-8 sm:p-10 text-center space-y-4">
                <Package className="w-7 h-7 text-amber-500 mx-auto" />
                <div className="space-y-1.5 max-w-lg mx-auto">
                  <p className="text-base font-extrabold">
                    {shipments.length === 0
                      ? t(
                          'No real user-published freight loads are live yet.',
                          'لا توجد شحنات حقيقية منشورة من الشاحنين أو المنظمات بعد.'
                        )
                      : t(
                          'No real open shipments matched your active filters.',
                          'لا توجد شحنات حقيقية مفتوحة مطابقة لخيارات التصفية.'
                        )}
                  </p>
                  <p className="text-xs theme-muted leading-relaxed">
                    {t(
                      'Publish a real shipment for free ($0) to receive verified carrier bids, or check the visibly-displayed Visitor Sample & Demo Overview cards below to inspect pricing models, standby, and سند terms.',
                      'انشر شحنتك الحقيقية مجاناً ($0) لاستقبال عروض الناقلين المعتمدين، أو استعرض بطاقات المعاينة التجريبية للزوار بالأسفل للاطلاع على نماذج التسعير والمبيت والسندات.'
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <Link
                    href="/shipper-portal"
                    className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                  >
                    <PlusCircle className="w-4 h-4 shrink-0" />
                    <span>{t('+ Post a Load', '+ انشر شحنة')}</span>
                  </Link>
                  <Link
                    href="/truck-portal"
                    className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 hover:border-amber-500/60 transition-colors"
                  >
                    <PlusCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>{t('+ List a Truck', '+ أضف شاحنة')}</span>
                  </Link>
                  {shipments.length > 0 && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer hover:border-amber-500/60"
                    >
                      {t('Reset All Filters', 'إعادة ضبط الفلاتر')}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                className={
                  viewMode === 'map'
                    ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                    : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5'
                }
              >
                {filteredShipments.map((sh) => (
                  <article
                    key={sh.id}
                    className="lightable-card rounded-2xl overflow-hidden flex flex-col justify-between group"
                  >
                    <div>
                      <MediaFrame
                        src={sh.imageUrl || '/images/media_aden_port_terminal.jpg'}
                        alt={t(sh.titleEn, sh.titleAr)}
                        aspectClassName="aspect-[16/10]"
                        fallbackTitle={t(sh.titleEn, sh.titleAr)}
                        fallbackSubtitle={sh.ref}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-bold text-amber-300" dir="ltr">
                            {sh.ref}
                          </span>
                          <span
                            className={
                              sh.urgency === 'CRITICAL'
                                ? 'font-bold text-rose-300'
                                : sh.urgency === 'URGENT'
                                  ? 'font-bold text-amber-300'
                                  : 'font-semibold text-slate-200'
                            }
                          >
                            {sh.urgency || 'STANDARD'} · {statusLabel(sh.status, t)}
                          </span>
                        </div>
                      </MediaFrame>

                      <div className="p-5 space-y-3">
                        <div>
                          <h2 className="text-base font-extrabold leading-snug">
                            <Link href={`/${sh.slug}`} className="hover:text-amber-500 transition-colors">
                              {t(sh.titleEn, sh.titleAr)}
                            </Link>
                          </h2>
                          <div className="text-xs theme-muted mt-1">
                            {t(sh.route, sh.routeAr || sh.route)}
                          </div>
                        </div>

                        <div className="text-xs theme-muted">
                          {(sh.requiredTruckType || 'FLATBED_12M').replace(/_/g, ' ')} ·{' '}
                          {sh.cargoWeightKg
                            ? `${(sh.cargoWeightKg / 1000).toFixed(1)} ${t('Tons', 'طن')}`
                            : `24 ${t('Tons', 'طن')}`}{' '}
                          {sh.distanceKm ? `· ${sh.distanceKm} km` : ''}
                        </div>

                        <div className="text-xs theme-muted flex items-center justify-between gap-2">
                          <span>
                            {t(
                              sh.pickupWindowEn || 'Immediate loading',
                              sh.pickupWindowAr || 'تحميل فوري'
                            )}
                          </span>
                          <span className="font-mono font-semibold text-[var(--text-primary)]">
                            {sh.bids} {t('bids', 'عروض')}
                          </span>
                        </div>

                        {!user && (
                          <div className="text-[11px] theme-muted flex items-center gap-1.5 pt-1">
                            <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>
                              {t('Shipper phone masked until verified booking', 'هاتف الشاحن محجوب حتى توثيق الحجز')}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="px-5 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3">
                      {(() => {
                        const shPrice = formatShipmentPrimaryPrice(sh, formatMoney, locale === 'ar');
                        return (
                          <div className="flex items-end justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold theme-muted">
                                {shPrice.modeLabel}
                              </div>
                              <div className="text-lg font-extrabold font-mono text-amber-500">
                                {shPrice.headline}
                              </div>
                              {shPrice.subline && (
                                <div className="text-[11px] theme-muted truncate">
                                  {shPrice.subline}
                                </div>
                              )}
                            </div>
                            <Link
                              href={`/${sh.slug}`}
                              className="text-xs font-semibold theme-muted hover:text-amber-500 whitespace-nowrap shrink-0"
                            >
                              {t('Inspect Details →', 'التفاصيل ←')}
                            </Link>
                          </div>
                        );
                      })()}

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            openNegotiationModal({
                              kind: 'LOAD_BID',
                              id: sh.id,
                              slug: sh.slug,
                              titleEn: `${sh.ref} — ${sh.titleEn}`,
                              titleAr: `${sh.ref} — ${sh.titleAr}`,
                              subtitleEn: sh.route,
                              subtitleAr: sh.routeAr || sh.route,
                              suggestedRateCents: sh.rate,
                            })
                          }
                          className="flex-1 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer transition-colors"
                        >
                          {t('Bid / Book Load', 'تقديم عرض / حجز الشحنة')}
                        </button>
                        {!user && (
                          <Link
                            href="/login"
                            className="px-3 py-2.5 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
                          >
                            {t('Register to Unlock', 'سجّل لفتح البيانات')}
                          </Link>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Visibly-Rendered, Processing-Isolated Visitor Sample & Demo Overview Section */}
      {!loading && (sampleTrucks.length > 0 || sampleShipments.length > 0) && (
        <section
          id="visitor-sample-showcase"
          data-testid="visitor-sample-showcase"
          className="rounded-3xl border-2 border-dashed border-amber-500/35 bg-amber-500/[0.03] p-5 sm:p-7 space-y-6"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
            <div className="space-y-2 max-w-3xl">
              <div className="inline-flex flex-wrap items-center gap-2 text-[11px] font-mono font-extrabold text-amber-500">
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35">
                  {t('READ-ONLY DEMO SHOWCASE', 'معاينة تجريبية للقراءة فقط')}
                </span>
                <span>
                  {t(
                    'ISOLATED FROM LIVE MARKET COUNTERS, BOOKINGS & DATABASE MUTATIONS',
                    'معزولة تماماً عن عدادات السوق الحية والحجوزات وعمليات قاعدة البيانات'
                  )}
                </span>
              </div>
              <h2 className="text-2xl font-extrabold">
                {t(
                  'Visitor Sample & Demo Overview — Illustrative Corridors, Pricing Models, Standby & سند Terms',
                  'معاينة تجريبية للزوار — بيانات نموذجية للممرات ونماذج التسعير والمبيت والسندات'
                )}
              </h2>
              <p className="text-xs theme-muted leading-relaxed">
                {t(
                  'Explore these sample truck and freight cards to see how multi-model rate cards, 24h standby billing, and official Sanad (سند) fee reimbursement work across Yemen & GCC. Sample cards are strictly read-only previews and cannot trigger real bookings, bids, or escrow transactions.',
                  'استعرض بطاقات الشاحنات والشحنات النموذجية للتعرف على بطاقات الأسعار متعددة النماذج، ورسوم المبيت لكل 24 ساعة، وتعويض الرسوم الرسمية بموجب سند (سند) عبر اليمن والخليج. هذه البطاقات للمعاينة فقط ولا تنفذ أي حجوزات أو مزايدات حقيقية.'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                href="/truck-portal"
                className="px-4 py-2 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
              >
                {t('Publish Your Own Real Truck', 'أضف شاحنتك الحقيقية')}
              </Link>
              <Link
                href="/shipper-portal"
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold whitespace-nowrap transition-colors"
              >
                {t('Publish Your Own Real Load', 'انشر شحنتك الحقيقية')}
              </Link>
            </div>
          </div>

          {activeTab === 'trucks' ? (
            filteredSampleTrucks.length === 0 ? (
              <div className="rounded-2xl border theme-surface p-6 text-center space-y-2.5">
                <p className="text-xs theme-muted">
                  {t('No sample trucks match your current filters.', 'لا توجد شاحنات نموذجية مطابقة للفلاتر الحالية.')}
                </p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3.5 py-1.5 rounded-lg border theme-surface text-xs font-bold hover:border-amber-500/60 cursor-pointer"
                >
                  {t('Show All Sample Trucks', 'عرض جميع الشاحنات النموذجية')}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredSampleTrucks.map((truck) => {
                  const priced = formatTruckPrimaryPrice(truck, formatMoney, locale === 'ar');
                  const prof = priced.profile;
                  const extraCorridors = (prof.corridor_tariffs || []).slice(
                    prof.pricing_mode === 'CORRIDOR_TRIP' ? 1 : 0,
                    prof.pricing_mode === 'CORRIDOR_TRIP' ? 3 : 2
                  );
                  return (
                    <article
                      key={truck.id}
                      data-sample-card="truck"
                      className="lightable-card rounded-2xl overflow-hidden flex flex-col justify-between border border-dashed border-amber-500/35"
                    >
                      <div>
                        <MediaFrame
                          src={truck.imageUrl || '/images/hero_yemen_gcc_corridor.jpg'}
                          alt={`${truck.model} (${t('Demo Sample', 'عينة تجريبية')})`}
                          aspectClassName="aspect-[16/10]"
                          fallbackTitle={truck.model}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 font-mono text-[10px] font-extrabold">
                              {t('DEMO SAMPLE', 'عينة تجريبية')}
                            </span>
                            <span className="font-semibold text-sky-200">
                              {statusLabel(truck.status, t)}
                            </span>
                          </div>
                        </MediaFrame>

                        <div className="p-5 space-y-3">
                          <div>
                            <h3 className="text-base font-extrabold leading-snug">{truck.model}</h3>
                            <div className="text-xs theme-muted mt-1">
                              {truck.type.replace(/_/g, ' ')} ·{' '}
                              {truck.payloadKg ? `${(truck.payloadKg / 1000).toFixed(0)}T` : '30T'}{' '}
                              {truck.gcc_cross_border_approved
                                ? `· ${t('GCC Approved', 'معتمد للخليج')}`
                                : ''}
                            </div>
                          </div>

                          <div className="text-xs theme-muted flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                            <span>
                              {t(
                                truck.corridorLabelEn || truck.city_en || 'Yemen & GCC Corridor',
                                truck.corridorLabelAr || truck.city_ar || 'ممرات اليمن والخليج'
                              )}
                            </span>
                          </div>

                          <div className="text-xs theme-muted">
                            {t('Sample Fleet:', 'أسطول نموذجي:')}{' '}
                            <span className="font-semibold text-[var(--text-primary)]">
                              {t(
                                truck.carrier_name_en || 'Sample Verified Fleet',
                                truck.carrier_name_ar || 'أسطول نموذجي موثق'
                              )}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="px-5 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3">
                        <div>
                          <div className="text-[11px] font-semibold theme-muted">{priced.modeLabel}</div>
                          <div className="text-base sm:text-lg font-extrabold font-mono text-amber-500">
                            {priced.headline}
                          </div>
                          {priced.subline && (
                            <div className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
                              {priced.subline}
                            </div>
                          )}
                        </div>

                        {extraCorridors.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {extraCorridors.map((c, idx) => (
                              <span
                                key={`${c.origin}-${c.destination}-${idx}`}
                                className="px-2 py-0.5 rounded-lg border border-amber-500/30 bg-amber-500/8 text-[10px] font-semibold"
                              >
                                {locale === 'ar'
                                  ? `${c.origin_ar || c.origin} ↔ ${c.destination_ar || c.destination}`
                                  : `${c.origin} ↔ ${c.destination}`}
                                :{' '}
                                <span className="font-mono text-amber-500">
                                  {formatMoney(Math.round(c.price * 100))}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-400 font-mono font-semibold">
                            {t('Standby:', 'مبيت:')}{' '}
                            {formatMoney(
                              Math.round(
                                (prof.standby_rate_per_24h || getDefaultStandby24hRate(truck.type)) * 100
                              )
                            )}
                            /24h ({prof.standby_grace_hours ?? 12}h {t('free', 'سماح')})
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-500 font-semibold">
                            {t('Official Fees via Sanad (سند)', 'الرسوم الرسمية بسند (سند)')}
                          </span>
                          {prof.pallet_capacity && (
                            <span className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] theme-muted font-mono">
                              {prof.pallet_capacity} {t('Pallets', 'طبلية')}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              openNegotiationModal({
                                kind: 'TRUCK_RENTAL',
                                id: truck.id,
                                slug: truck.slug,
                                titleEn: `${truck.model} (${t('Demo Preview', 'معاينة نموذجية')})`,
                                titleAr: `${truck.model} (معاينة نموذجية)`,
                                subtitleEn: truck.corridorLabelEn || truck.city_en || 'Yemen & GCC Corridor',
                                subtitleAr: truck.corridorLabelAr || truck.city_ar || 'ممرات اليمن والخليج',
                                suggestedRateCents: priced.suggestedUsdCents,
                                pricingProfile: prof,
                                previewOnly: true,
                              })
                            }
                            className="flex-1 px-3.5 py-2 rounded-xl border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-extrabold text-xs whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {t('Preview Rate Estimator', 'معاينة حاسبة السعر')}
                          </button>
                          <Link
                            href="/truck-portal"
                            className="px-3 py-2 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
                          >
                            {t('List Your Truck', 'أضف شاحنتك')}
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : filteredSampleShipments.length === 0 ? (
            <div className="rounded-2xl border theme-surface p-6 text-center space-y-2.5">
              <p className="text-xs theme-muted">
                {t('No sample loads match your current filters.', 'لا توجد شحنات نموذجية مطابقة للفلاتر الحالية.')}
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="px-3.5 py-1.5 rounded-lg border theme-surface text-xs font-bold hover:border-amber-500/60 cursor-pointer"
              >
                {t('Show All Sample Loads', 'عرض جميع الشحنات النموذجية')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredSampleShipments.map((sh) => {
                const shPrice = formatShipmentPrimaryPrice(sh, formatMoney, locale === 'ar');
                return (
                  <article
                    key={sh.id}
                    data-sample-card="shipment"
                    className="lightable-card rounded-2xl overflow-hidden flex flex-col justify-between border border-dashed border-amber-500/35"
                  >
                    <div>
                      <MediaFrame
                        src={sh.imageUrl || '/images/media_aden_port_terminal.jpg'}
                        alt={t(sh.titleEn, sh.titleAr)}
                        aspectClassName="aspect-[16/10]"
                        fallbackTitle={t(sh.titleEn, sh.titleAr)}
                        fallbackSubtitle={sh.ref}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 font-mono text-[10px] font-extrabold">
                            {t('DEMO SAMPLE', 'عينة تجريبية')}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-amber-200" dir="ltr">
                            {sh.ref}
                          </span>
                        </div>
                      </MediaFrame>

                      <div className="p-5 space-y-3">
                        <div>
                          <h3 className="text-base font-extrabold leading-snug">
                            {t(sh.titleEn, sh.titleAr)}
                          </h3>
                          <div className="text-xs theme-muted mt-1">
                            {t(sh.route, sh.routeAr || sh.route)}
                          </div>
                        </div>

                        <div className="text-xs theme-muted">
                          {(sh.requiredTruckType || 'FLATBED_12M').replace(/_/g, ' ')} ·{' '}
                          {sh.cargoWeightKg
                            ? `${(sh.cargoWeightKg / 1000).toFixed(1)} ${t('Tons', 'طن')}`
                            : `24 ${t('Tons', 'طن')}`}{' '}
                          {sh.distanceKm ? `· ${sh.distanceKm} km` : ''}
                        </div>

                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          {sh.commodityCategory && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-500 font-semibold">
                              {sh.commodityCategory.replace(/_/g, ' ')}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-400 font-semibold">
                            {t('Optional 24h Standby Supported', 'يدعم مبيت 24 ساعة اختياري')}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-500 font-semibold">
                            {t('Sanad (سند) & ePOD Settlement', 'تسوية بسند و ePOD')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-5 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3">
                      <div>
                        <div className="text-[11px] font-semibold theme-muted">{shPrice.modeLabel}</div>
                        <div className="text-lg font-extrabold font-mono text-amber-500">
                          {shPrice.headline}
                        </div>
                        {shPrice.subline && (
                          <div className="text-[11px] theme-muted truncate">{shPrice.subline}</div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            openNegotiationModal({
                              kind: 'LOAD_BID',
                              id: sh.id,
                              slug: sh.slug,
                              titleEn: `${sh.ref} — ${sh.titleEn}`,
                              titleAr: `${sh.ref} — ${sh.titleAr}`,
                              subtitleEn: sh.route,
                              subtitleAr: sh.routeAr || sh.route,
                              suggestedRateCents: sh.rate,
                              previewOnly: true,
                            })
                          }
                          className="flex-1 px-3.5 py-2 rounded-xl border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-extrabold text-xs whitespace-nowrap cursor-pointer transition-colors"
                        >
                          {t('Preview Rate Estimator', 'معاينة حاسبة السعر')}
                        </button>
                        <Link
                          href="/shipper-portal"
                          className="px-3 py-2 rounded-xl border theme-surface text-xs font-bold whitespace-nowrap hover:border-amber-500/60 transition-colors"
                        >
                          {t('Post Real Load', 'انشر شحنة حقيقية')}
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Active Negotiations & Bookings Queue */}
      <section className="lightable-card rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 shrink-0" />
              <span>{t('LIVE NEGOTIATION & BOOKING QUEUE', 'سجل التفاوض والعروض والحجوزات الحية')}</span>
            </div>
            <h2 className="text-xl font-extrabold">
              {t('Recent Rental Tenders & Carrier Bids', 'أحدث طلبات استئجار الشاحنات وعروض الناقلين')}
            </h2>
          </div>
          <span className="text-xs font-mono theme-muted">
            {negotiations.length} {t('active records', 'سجلات نشطة')}
          </span>
        </div>

        {negotiations.length === 0 ? (
          <p className="text-xs theme-muted">
            {t(
              'No negotiations submitted yet. Click "Rent / Tender Truck" or "Bid / Book Load" on any listing above.',
              'لا توجد عروض مسجلة بعد. انقر على "استئجار الشاحنة" أو "تقديم عرض" في أي بطاقة أعلاه.'
            )}
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {negotiations.slice(0, 6).map((neg) => (
              <div
                key={neg.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-amber-500">{neg.referenceCode}</span>
                    <span>·</span>
                    <span className="font-semibold">
                      {neg.kind === 'TRUCK_RENTAL'
                        ? t('Truck Rental Tender', 'طلب استئجار شاحنة')
                        : t('Freight Load Bid', 'عرض سعر شحنة')}
                    </span>
                    <span>·</span>
                    <span className="text-emerald-500 font-semibold">{neg.status}</span>
                  </div>
                  <div className="font-bold text-sm">
                    <Link href={`/${neg.targetSlug}`} className="hover:text-amber-500 transition-colors">
                      {t(neg.targetLabelEn, neg.targetLabelAr)}
                    </Link>
                  </div>
                  <div className="theme-muted">
                    {neg.proposerName} · {user ? neg.proposerPhone : maskPhoneForGuest(neg.proposerPhone)}
                    {neg.notes ? ` · ${neg.notes}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-end">
                    <div className="font-mono font-extrabold text-sm text-amber-500">
                      {formatMoney(neg.offeredRateCents)}
                    </div>
                    <div className="text-[11px] theme-muted">
                      {neg.daysOrTrips}{' '}
                      {neg.kind === 'TRUCK_RENTAL' ? t('days', 'أيام') : t('trip(s)', 'رحلة')}
                    </div>
                  </div>
                  <Link
                    href={`/${neg.targetSlug}/escrow`}
                    className="px-3 py-2 rounded-xl border theme-surface font-bold hover:border-amber-500/60 whitespace-nowrap inline-flex items-center gap-1 transition-colors"
                  >
                    <span>{t('Escrow', 'الضمان')}</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Claim / Link Legacy Truck Ownership Modal (e.g. 1/46850 Fuso) */}
      {claimTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('Claim / Link Truck Ownership', 'توثيق وربط ملكية الشاحنة')}
          className="fixed inset-0 z-[80] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClaimTarget(null)}
        >
          <div
            className="lightable-card w-full max-w-lg rounded-3xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <div className="text-xs font-mono font-bold text-amber-500">
                  {t('LEGACY REAL TRUCK RECOVERY', 'توثيق وربط ملكية شاحنة حقيقية')}
                </div>
                <h2 className="text-lg font-extrabold mt-0.5">
                  {claimTarget.model} · <span className="font-mono" dir="ltr">{claimTarget.plate || claimTarget.slug}</span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setClaimTarget(null)}
                className="p-1.5 rounded-lg border theme-surface cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {claimSuccessMsg ? (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
                <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>{claimSuccessMsg}</span>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setClaimTarget(null)}
                    className="px-4 py-2 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                  >
                    {t('Close', 'إغلاق')}
                  </button>
                  <Link
                    href="/truck-portal"
                    className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold"
                  >
                    {t('Open Trucker Portal', 'افتح بوابة الناقل')}
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleClaimSubmit} className="space-y-3.5 text-xs">
                <p className="theme-muted leading-relaxed">
                  {user && (user.role === 'SUPER_ADMIN' || user.role === 'PLATFORM_OPS')
                    ? t(
                        'Admin Binding: Enter the real owner email (and optional password to provision or reset credentials) to bind this real truck permanently.',
                        'ربط إداري: أدخل البريد الإلكتروني للمالك الحقيقي (وكلمة مرور اختيارية لإنشاء أو إعادة تعيين الحساب) لربط الشاحنة بشكل دائم.'
                      )
                    : user
                      ? t(
                          `Signed in as ${user.full_name_en} (${user.tenant_name_en}). Confirm below to bind this unclaimed legacy truck to your account.`,
                          `مسجل الدخول باسم ${user.full_name_ar} (${user.tenant_name_ar}). أكّد أدناه لربط هذه الشاحنة بحسابك.`
                        )
                      : t(
                          'No username or password yet? Fill in your owner details below to create your free carrier credentials and immediately link this truck to your account.',
                          'ليس لديك اسم مستخدم أو كلمة مرور بعد؟ أدخل بياناتك أدناه لإنشاء حسابك المجاني وربط هذه الشاحنة بملكيتك فوراً.'
                        )}
                </p>

                {(!user || user.role === 'SUPER_ADMIN' || user.role === 'PLATFORM_OPS') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="font-semibold block">{t('Owner Full Name *', 'الاسم الكامل للمالك *')}</label>
                      <input
                        type="text"
                        required={!user}
                        value={claimFullName}
                        onChange={(e) => setClaimFullName(e.target.value)}
                        placeholder={t('e.g. Abdullah Al-Yemeni', 'مثال: عبدالله اليمني')}
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold block">{t('Phone / WhatsApp *', 'رقم الهاتف / واتساب *')}</label>
                      <input
                        type="tel"
                        required={!user}
                        value={claimPhone}
                        onChange={(e) => setClaimPhone(e.target.value)}
                        placeholder="+967 770 000 000"
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold block">{t('Owner Email *', 'البريد الإلكتروني للمالك *')}</label>
                      <input
                        type="email"
                        required
                        value={claimEmail}
                        onChange={(e) => setClaimEmail(e.target.value)}
                        placeholder={t('owner@fleet-org.com', 'البريد الإلكتروني للمالك')}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold block">
                        {user
                          ? t('New / Reset Password (optional, min 8)', 'كلمة مرور جديدة / إعادة تعيين (اختياري)')
                          : t('Create Password (min 8 chars) *', 'إنشاء كلمة مرور (8 أحرف على الأقل) *')}
                      </label>
                      <input
                        type="password"
                        required={!user}
                        minLength={8}
                        value={claimPassword}
                        onChange={(e) => setClaimPassword(e.target.value)}
                        placeholder="••••••••"
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="font-semibold block">{t('Fleet / Company Name (Optional)', 'اسم الأسطول أو المكتب (اختياري)')}</label>
                      <input
                        type="text"
                        value={claimCompany}
                        onChange={(e) => setClaimCompany(e.target.value)}
                        placeholder={t('e.g. Al-Noor Fuso Transport', 'مثال: مكتب النور للنقل')}
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                )}

                {claimError && <div className="font-semibold text-rose-500">{claimError}</div>}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setClaimTarget(null)}
                    className="px-4 py-2 rounded-xl border theme-surface font-bold cursor-pointer"
                  >
                    {t('Cancel', 'إلغاء')}
                  </button>
                  <button
                    type="submit"
                    disabled={claimSubmitting}
                    className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold cursor-pointer transition-colors"
                  >
                    {claimSubmitting
                      ? t('Linking...', 'جاري الربط...')
                      : user
                        ? t('Confirm Ownership Link', 'تأكيد ربط الملكية')
                        : t('Create Account & Claim Truck', 'إنشاء الحساب وتوثيق الشاحنة')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Interactive Tender / Bid Modal */}
      {modalTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="soft-drawer soft-scroll w-full max-w-lg rounded-3xl border p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-amber-500">
                  {modalTarget.kind === 'TRUCK_RENTAL'
                    ? t('DIRECT TRUCK RENTAL TENDER', 'طلب استئجار شاحنة مباشر')
                    : t('ESCROW-BACKED LOAD BID / BOOKING', 'تقديم عرض سعر / حجز شحنة بالضمان')}
                </div>
                <h3 className="text-lg font-extrabold leading-snug">
                  {t(modalTarget.titleEn, modalTarget.titleAr)}
                </h3>
                <p className="text-xs theme-muted">
                  {t(modalTarget.subtitleEn, modalTarget.subtitleAr)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalTarget(null)}
                aria-label={t('Close modal', 'إغلاق النافذة')}
                className="p-2 rounded-xl border theme-surface theme-muted hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdNegotiation ? (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 space-y-4">
                <div className="flex items-center gap-2 text-emerald-500 font-extrabold">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    {modalTarget.kind === 'TRUCK_RENTAL'
                      ? t('Truck Rental Tender Submitted', 'تم إرسال طلب استئجار الشاحنة بنجاح')
                      : t('Freight Bid Submitted to Escrow Queue', 'تم إرسال عرض السعر إلى طابور الترسية')}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl border theme-surface">
                    <div className="theme-muted">{t('Negotiation Ref', 'مرجع التفاوض')}</div>
                    <div className="font-mono font-bold text-amber-500 mt-0.5">
                      {createdNegotiation.referenceCode}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border theme-surface">
                    <div className="theme-muted">{t('Offered Rate', 'السعر المقترح')}</div>
                    <div className="font-mono font-bold mt-0.5">
                      {formatMoney(createdNegotiation.offeredRateCents)}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Link
                    href={`/${createdNegotiation.targetSlug}/escrow`}
                    className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap transition-colors"
                  >
                    {t('Open Escrow & Settlement View', 'فتح صفحة الضمان والتسوية')}
                  </Link>
                  <button
                    type="button"
                    onClick={() => setModalTarget(null)}
                    className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                  >
                    {t('Return to Marketplace', 'العودة إلى السوق')}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleNegotiationSubmit} className="space-y-4">
                {modalTarget.kind === 'TRUCK_RENTAL' && modalTarget.pricingProfile && (() => {
                  const prof = normalizeTruckPricingProfile(modalTarget.pricingProfile);
                  const availableModes: TruckPricingMode[] = [];
                  if (prof.rate_per_load) availableModes.push('PER_LOAD');
                  if (prof.corridor_tariffs && prof.corridor_tariffs.length > 0) availableModes.push('CORRIDOR_TRIP');
                  if (prof.rate_per_pallet) availableModes.push('PER_PALLET');
                  if (prof.rate_per_mt || prof.rate_per_ton) availableModes.push('PER_MT');
                  if (prof.rate_per_cbm) availableModes.push('PER_CBM');
                  if (prof.rate_per_kg) availableModes.push('PER_KG');
                  if (prof.rate_per_km) availableModes.push('PER_KM');
                  if (prof.daily_charter_rate) availableModes.push('DAILY_CHARTER');
                  if (!availableModes.includes(prof.pricing_mode)) availableModes.unshift(prof.pricing_mode);
                  const activeMode = availableModes.includes(estCalcMode) ? estCalcMode : availableModes[0];
                  const est = estimateTruckFreightUsdCents(prof, {
                    calcMode: activeMode,
                    corridorIndex: estCorridorIdx,
                    distanceKm: Number(estDistanceKm) || 350,
                    weightMt: Number(estTons) || 20,
                    weightKg: Number(estWeightKg) || 18000,
                    volumeCbm: Number(estCbm) || 40,
                    palletCount: Number(estPallets) || 20,
                    days: Number(estDays) || 1,
                  });
                  return (
                    <div className="rounded-2xl border border-amber-500/35 bg-amber-500/8 p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-extrabold text-amber-500">
                          {t('Interactive Freight Rate Estimator', 'حاسبة التسعيرة التفاعلية من بطاقة المالك')}
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {availableModes.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setEstCalcMode(m)}
                              className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                                activeMode === m
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'border border-[var(--border-subtle)] theme-muted'
                              }`}
                            >
                              {t(TRUCK_PRICING_MODE_LABELS[m].en, TRUCK_PRICING_MODE_LABELS[m].ar)}
                            </button>
                          ))}
                        </div>
                      </div>

                      {activeMode === 'PER_LOAD' && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="theme-muted">
                            {t('Full truckload flat rate configured by owner.', 'سعر ثابت للحمولة الكاملة محدد من المالك.')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                            className="px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer shrink-0"
                          >
                            {t('Apply Load Rate', 'اعتماد سعر الحمولة')}
                          </button>
                        </div>
                      )}

                      {activeMode === 'CORRIDOR_TRIP' && prof.corridor_tariffs && (
                        <select
                          value={estCorridorIdx}
                          onChange={(e) => {
                            const idx = Number(e.target.value);
                            setEstCorridorIdx(idx);
                            const r = prof.corridor_tariffs?.[idx];
                            if (r) setOfferedRateUsd(String(Math.round(r.price)));
                          }}
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                        >
                          {prof.corridor_tariffs.map((c, idx) => (
                            <option key={`${c.origin}-${c.destination}-${idx}`} value={idx}>
                              {locale === 'ar'
                                ? `${c.origin_ar || c.origin} ← ${c.destination_ar || c.destination} (${formatMoney(Math.round(c.price * 100))})`
                                : `${c.origin} → ${c.destination} (${formatMoney(Math.round(c.price * 100))})`}
                            </option>
                          ))}
                        </select>
                      )}

                      {activeMode === 'PER_PALLET' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold block">
                              {t('Pallet Count', 'عدد الطبالي')}
                              {prof.pallet_capacity ? ` (max ${prof.pallet_capacity})` : ''}
                            </label>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={estPallets}
                              onChange={(e) => setEstPallets(e.target.value)}
                              dir="ltr"
                              className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                              className="w-full py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer"
                            >
                              {t('Apply Estimate', 'اعتماد التقدير')}
                            </button>
                          </div>
                        </div>
                      )}

                      {activeMode === 'PER_CBM' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold block">
                              {t('Cargo Volume (CBM / m³)', 'حجم الشحنة (متر مكعب)')}
                            </label>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={estCbm}
                              onChange={(e) => setEstCbm(e.target.value)}
                              dir="ltr"
                              className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                              className="w-full py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer"
                            >
                              {t('Apply Estimate', 'اعتماد التقدير')}
                            </button>
                          </div>
                        </div>
                      )}

                      {activeMode === 'PER_MT' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold block">
                              {t('Cargo Weight (Metric Tons / MT)', 'وزن الحمولة (طن متري)')}
                            </label>
                            <input
                              type="number"
                              min={0.5}
                              step={0.5}
                              value={estTons}
                              onChange={(e) => setEstTons(e.target.value)}
                              dir="ltr"
                              className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                              className="w-full py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer"
                            >
                              {t('Apply Estimate', 'اعتماد التقدير')}
                            </button>
                          </div>
                        </div>
                      )}

                      {activeMode === 'PER_KG' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold block">
                              {t('Cargo Weight (Kilograms / KG)', 'وزن الحمولة (كيلوجرام)')}
                            </label>
                            <input
                              type="number"
                              min={50}
                              step={100}
                              value={estWeightKg}
                              onChange={(e) => setEstWeightKg(e.target.value)}
                              dir="ltr"
                              className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                              className="w-full py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer"
                            >
                              {t('Apply Estimate', 'اعتماد التقدير')}
                            </button>
                          </div>
                        </div>
                      )}

                      {(activeMode === 'PER_KM' || activeMode === 'NEGOTIABLE_QUOTE') && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold block">
                              {t('Estimated Distance (km)', 'المسافة التقديرية (كم)')}
                            </label>
                            <input
                              type="number"
                              min={10}
                              step={10}
                              value={estDistanceKm}
                              onChange={(e) => setEstDistanceKm(e.target.value)}
                              dir="ltr"
                              className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                              className="w-full py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer"
                            >
                              {t('Apply Estimate', 'اعتماد التقدير')}
                            </button>
                          </div>
                        </div>
                      )}

                      {activeMode === 'DAILY_CHARTER' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold block">
                              {t('Charter Days', 'عدد أيام التأجير')}
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={60}
                              value={estDays}
                              onChange={(e) => {
                                setEstDays(e.target.value);
                                setDaysOrTrips(e.target.value);
                              }}
                              dir="ltr"
                              className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() => setOfferedRateUsd(String(Math.round(est.totalUsdCents / 100)))}
                              className="w-full py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 font-bold cursor-pointer"
                            >
                              {t('Apply Estimate', 'اعتماد التقدير')}
                            </button>
                          </div>
                        </div>
                      )}

                      {prof.standby_enabled && (() => {
                        const standbyCalc = calculateStandbyCharge({
                          waitingHours: Number(estWaitHours) || 0,
                          graceHours: prof.standby_grace_hours ?? 12,
                          ratePer24h: prof.standby_rate_per_24h || 95,
                          reeferStandbyPer24h: prof.reefer_standby_per_24h,
                          isReefer: Boolean(prof.reefer_standby_per_24h),
                          standbyEnabled: true,
                        });
                        const combinedCents = est.totalUsdCents + standbyCalc.totalUsdCents;
                        return (
                          <div className="pt-2 border-t border-amber-500/20 space-y-2">
                            <div className="grid grid-cols-2 gap-2 items-end">
                              <div className="space-y-1">
                                <label className="text-[11px] font-semibold block">
                                  {t(
                                    `Optional Waiting Hours (Grace ${prof.standby_grace_hours ?? 12}h)`,
                                    `ساعات الانتظار التقديرية (سماح ${prof.standby_grace_hours ?? 12} ساعة)`
                                  )}
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={4}
                                  value={estWaitHours}
                                  onChange={(e) => setEstWaitHours(e.target.value)}
                                  dir="ltr"
                                  className="theme-input w-full rounded-xl px-3 py-1.5 font-mono"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => setOfferedRateUsd(String(Math.round(combinedCents / 100)))}
                                className="w-full py-2 rounded-xl bg-sky-500/20 text-sky-400 hover:bg-sky-500/30 font-bold cursor-pointer"
                              >
                                {t('Apply Freight + Standby', 'اعتماد الشحن + المبيت')}
                              </button>
                            </div>
                            {Number(estWaitHours) > 0 && (
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="theme-muted">
                                  {t(standbyCalc.breakdownEn, standbyCalc.breakdownAr)}
                                </span>
                                <span className="font-mono font-bold text-sky-400" dir="ltr">
                                  +{formatMoney(standbyCalc.totalUsdCents)}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {prof.road_official_fees_enabled && (
                        <div className="text-[11px] text-emerald-500 font-semibold pt-1">
                          {t(
                            'Road & official authority fees are reimbursed separately against each official Sanad (سند) alongside Delivery Note, ePOD & Signed Waybill.',
                            'رسوم الطريق والموانئ والجهات الرسمية تُسدَّد بموجب سند رسمي (سند) مع سند التسليم وإثبات التسليم ePOD وبوليصة الشحن الموقعة.'
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-500/25">
                        <span className="theme-muted">{t(est.breakdownEn, est.breakdownAr)}</span>
                        <span className="font-mono font-extrabold text-amber-500 text-sm" dir="ltr">
                          {formatMoney(est.totalUsdCents)}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {modalTarget.previewOnly ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2 text-xs">
                      <div className="font-extrabold text-amber-500">
                        {t(
                          'Read-Only Visitor Sample Preview — Isolated from Live Bookings & Database',
                          'معاينة تجريبية للقراءة فقط — معزولة عن الحجوزات الفعلية وقاعدة البيانات'
                        )}
                      </div>
                      <p className="theme-muted leading-relaxed">
                        {t(
                          'You can freely inspect pricing units, 24h standby calculations, and official Sanad (سند) terms above. Real bids, bookings, and escrow transactions are disabled on sample cards.',
                          'يمكنك معاينة وحدات التسعير وحسابات المبيت لكل 24 ساعة وشروط السندات الرسمية أعلاه بحرية. العروض والحجوزات الحقيقية ومعاملات الضمان المالي معطّلة على البطاقات النموذجية.'
                        )}
                      </p>
                      <div className="font-mono font-bold text-amber-400">
                        {t('Illustrative Target Value:', 'القيمة التقديرية النموذجية:')}{' '}
                        {formatMoney(modalTarget.suggestedRateCents)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setModalTarget(null)}
                        className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                      >
                        {t('Close Preview', 'إغلاق المعاينة')}
                      </button>
                      <Link
                        href={modalTarget.kind === 'TRUCK_RENTAL' ? '/truck-portal' : '/shipper-portal'}
                        className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs transition-colors"
                      >
                        {modalTarget.kind === 'TRUCK_RENTAL'
                          ? t('Publish Your Own Real Truck', 'أضف شاحنتك الحقيقية الآن')
                          : t('Publish Your Own Real Load', 'انشر شحنتك الحقيقية الآن')}
                      </Link>
                    </div>
                  </div>
                ) : (
                  <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Proposed Trip / Quote Offer (USD) *', 'السعر المقترح للرحلة / العرض (دولار) *')}
                    </label>
                    <input
                      type="number"
                      min={50}
                      step={10}
                      required
                      value={offeredRateUsd}
                      onChange={(e) => setOfferedRateUsd(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
                    />
                    {previewCents > 0 && (
                      <div className="text-[11px] font-mono text-amber-500">
                        ≈ {formatMoney(previewCents)}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {modalTarget.kind === 'TRUCK_RENTAL' &&
                      modalTarget.pricingProfile?.pricing_mode === 'DAILY_CHARTER'
                        ? t('Charter Duration (Days)', 'مدة التأجير المخصص (أيام)')
                        : t('Trips / Truck Units', 'عدد الرحلات / الشاحنات')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      required
                      value={daysOrTrips}
                      onChange={(e) => setDaysOrTrips(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Your Name / Company *', 'الاسم أو اسم الشركة *')}
                    </label>
                    <input
                      type="text"
                      required
                      value={proposerName}
                      onChange={(e) => setProposerName(e.target.value)}
                      placeholder={t('e.g. Al-Qalam Trading Co.', 'مثال: شركة القلم التجارية')}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Phone / WhatsApp *', 'رقم الهاتف / واتساب *')}
                    </label>
                    <input
                      type="tel"
                      required
                      value={proposerPhone}
                      onChange={(e) => setProposerPhone(e.target.value)}
                      placeholder="+967 770 000 000"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Operational Notes (Pickup Gate, Customs, Fuel Advance)', 'ملاحظات تشغيلية (بوابة التحميل، الجمارك، سلفة الوقود)')}
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={t(
                      'e.g. Ready to load tomorrow 07:00 AM at Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, or Jebel Ali gate',
                      'مثال: جاهز للتحميل غداً الساعة 7 صباحاً من بوابة عدن أو الحديدة أو المكلا أو المخا أو جدة أو الدمام أو صلالة أو جبل علي'
                    )}
                    className="theme-input w-full rounded-xl px-3.5 py-2 text-sm"
                  />
                </div>

                <div className="p-3 rounded-xl border theme-surface text-[11px] theme-muted flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span>
                    {t(
                      'Protected by Trucker OS US GAAP Escrow. 40% fuel advance cap & 5% platform fee apply upon mutual acceptance.',
                      'محمي بنظام الضمان المالي US GAAP في Trucker OS مع سقف سلفة وقود 40% وعمولة 5% عند القبول المتبادل.'
                    )}
                  </span>
                </div>

                {modalError && <div className="text-xs font-semibold text-rose-500">{modalError}</div>}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setModalTarget(null)}
                    className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                  >
                    {t('Cancel', 'إلغاء')}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold text-xs cursor-pointer transition-colors"
                  >
                    {submitting
                      ? t('Submitting...', 'جاري الإرسال...')
                      : modalTarget.kind === 'TRUCK_RENTAL'
                        ? t('Send Rental Tender', 'إرسال طلب الاستئجار')
                        : t('Submit Freight Bid', 'إرسال عرض السعر')}
                  </button>
                </div>
                  </>
                )}
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
