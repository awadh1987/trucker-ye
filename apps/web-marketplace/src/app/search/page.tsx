'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Globe2, Search } from 'lucide-react';
import {
  GEO_COUNTRIES,
  HUB_CATEGORY_LABELS,
  MASTER_GEO_HUBS,
  findHubByCode,
  getEquipmentLabel,
  getYemenGovernoratesSummary,
  normalizeEquipmentCode,
  type GccYemenCountryIso2,
  type HubCategory,
  type LogisticsHub,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { API_BASE_URL, useTrucker } from '../../context/TruckerContext';
import { GlobalPortCombobox } from '../../components/GlobalPortCombobox';
import { EquipmentSelect } from '../../components/EquipmentSelect';
import { GlassSelect } from '../../components/GlassSelect';
import { YemenGccCorridorMap } from '../../components/YemenGccCorridorMap';

interface OmniTruckResult {
  vehicle_id: string;
  slug?: string;
  plate_number: string;
  make_model: string;
  truck_type: string;
  availability_status: string;
  latitude: number | null;
  longitude: number | null;
  distance_km: number | null;
  daily_rental_rate_cents: number;
  city_en?: string;
  city_ar?: string;
}

const HUB_CATEGORIES: (HubCategory | 'ALL')[] = [
  'ALL',
  'SEAPORT',
  'LAND_BORDER',
  'DRY_PORT',
  'INDUSTRIAL_CITY',
  'GOVERNORATE_CAPITAL',
  'COMMERCIAL_HUB',
];

const RADIUS_VALUES = [200, 450, 650, 1500, 3000];

export default function OmniSearchMapPage() {
  const { isAr, locale, t, formatCents } = useTrucker();
  const [query, setQuery] = useState('');
  const [countryFilter, setCountryFilter] = useState<GccYemenCountryIso2 | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<HubCategory | 'ALL'>('ALL');
  const [equipmentFilter, setEquipmentFilter] = useState<string>('ALL');
  const [selectedHubCode, setSelectedHubCode] = useState<string>('YE-ADE');
  const [radiusKm, setRadiusKm] = useState<number>(650);
  const [trucks, setTrucks] = useState<OmniTruckResult[]>([]);
  const [hubs, setHubs] = useState<LogisticsHub[]>([...MASTER_GEO_HUBS]);

  // Honor deep-link query params (?hub=YE-SAH&equipment=REEFER_53)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const hubParam = sp.get('hub');
    const eqParam = sp.get('equipment');
    if (hubParam && findHubByCode(hubParam)) {
      setSelectedHubCode(hubParam.toUpperCase());
    }
    if (eqParam) {
      setEquipmentFilter(eqParam.toUpperCase());
    }
  }, []);

  const yemenGovCount = useMemo(() => getYemenGovernoratesSummary().length, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      locale,
      hub_code: selectedHubCode,
      radius_km: String(radiusKm),
    });
    if (query.trim()) params.set('q', query.trim());
    if (countryFilter !== 'ALL') params.set('country', countryFilter);
    if (categoryFilter !== 'ALL') params.set('hub_category', categoryFilter);

    fetch(`${API_BASE_URL}/v2/search/omni?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setTrucks(data.trucks ?? []);
        if (Array.isArray(data.hubs)) setHubs(data.hubs);
      })
      .catch(() => {
        // Retain built-in 110-hub master registry offline
      });

    return () => {
      active = false;
    };
  }, [query, selectedHubCode, radiusKm, locale, countryFilter, categoryFilter]);

  const activeHub = useMemo(
    () => findHubByCode(selectedHubCode) ?? MASTER_GEO_HUBS[0],
    [selectedHubCode]
  );

  const visibleTrucks = useMemo(() => {
    if (equipmentFilter === 'ALL') return trucks;
    const normalizedFilter = normalizeEquipmentCode(equipmentFilter);
    return trucks.filter((tr) => normalizeEquipmentCode(tr.truck_type) === normalizedFilter);
  }, [trucks, equipmentFilter]);

  const mapTrucks: TruckUnitSummary[] = useMemo(
    () =>
      visibleTrucks
        .filter((tr) => tr.latitude !== null && tr.longitude !== null)
        .map((tr) => ({
          id: tr.vehicle_id,
          slug: tr.slug || tr.vehicle_id,
          plate: tr.plate_number,
          model: tr.make_model,
          type: tr.truck_type,
          driver: '',
          license: '',
          rate: tr.daily_rental_rate_cents,
          status: tr.availability_status,
          city_en: tr.city_en,
          city_ar: tr.city_ar,
          latitude: tr.latitude as number,
          longitude: tr.longitude as number,
        })),
    [visibleTrucks]
  );

  const countryOptions = useMemo(
    () => [
      { value: 'ALL', label: t('All 7 Countries (YE + GCC)', 'كل الدول الـ7 (اليمن والخليج)') },
      ...GEO_COUNTRIES.map((c) => ({
        value: c.iso2,
        label: isAr ? `${c.nameAr} (${c.iso2})` : `${c.nameEn} (${c.iso2})`,
      })),
    ],
    [isAr, t]
  );

  const hubCategoryOptions = useMemo(
    () =>
      HUB_CATEGORIES.map((cat) => ({
        value: cat,
        label:
          cat === 'ALL'
            ? t('All Hub Types', 'كل أنواع المحاور')
            : isAr
              ? HUB_CATEGORY_LABELS[cat].ar
              : HUB_CATEGORY_LABELS[cat].en,
      })),
    [isAr, t]
  );

  const radiusOptions = useMemo(
    () =>
      RADIUS_VALUES.map((val) => ({
        value: String(val),
        label: `${val} km`,
      })),
    []
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-500">
            <Globe2 className="w-4 h-4 shrink-0" />
            <span>
              {t(
                `Unified Geo-Network · ${MASTER_GEO_HUBS.length} Hubs · ${yemenGovCount} Yemen Governorates + 6 GCC Nations`,
                `الشبكة الجغرافية الموحدة · ${MASTER_GEO_HUBS.length} محور · ${yemenGovCount} محافظة يمنية و6 دول خليجية`
              )}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            {isAr ? 'البحث الجغرافي الشامل وخريطة اليمن والخليج' : 'Omni-Search & Yemen / GCC Live Corridor Map'}
          </h1>
          <p className="text-xs theme-muted max-w-2xl">
            {isAr
              ? 'صفّح جميع محافظات اليمن الـ22 وموانئ ومنافذ دول الخليج الست، وصفّ الشاحنات حسب 22 نوع معدة ونطاق PostGIS الجغرافي.'
              : 'Explore all 22 Yemeni governorates and 6 GCC nations by country, hub category, 22 commercial truck classes, or spatial radius.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/market"
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
          >
            <span>{t('Open Full Market', 'افتح السوق الكامل')}</span>
            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
          </Link>
        </div>
      </div>

      {/* Filter Bar: Glass Dropdowns + Searchable 110-Hub Combobox + 22-Type Equipment Filter */}
      <div className="lightable-card relative z-30 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
        <div className="min-w-0 lg:col-span-3">
          <label className="mb-1.5 block text-xs font-semibold theme-muted">
            {t('Keyword Search', 'بحث بالاسم أو اللوحة')}
          </label>
          <div className="relative">
            <Search className="w-4 h-4 theme-muted absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isAr ? 'محافظة، ميناء، منفذ، لوحة...' : 'Governorate, port, border, plate...'}
              className="theme-input ps-9 pe-3 py-2 text-xs rounded-xl w-full"
            />
          </div>
        </div>

        <div className="min-w-0 lg:col-span-2">
          <GlassSelect
            label={t('Country', 'الدولة')}
            ariaLabel={t('Country filter', 'تصفية الدولة')}
            value={countryFilter}
            onChange={(val) => setCountryFilter(val as GccYemenCountryIso2 | 'ALL')}
            options={countryOptions}
            compact
          />
        </div>

        <div className="min-w-0 lg:col-span-2">
          <GlassSelect
            label={t('Hub Category', 'تصنيف المحور')}
            ariaLabel={t('Hub category filter', 'تصفية تصنيف المحور')}
            value={categoryFilter}
            onChange={(val) => setCategoryFilter(val as HubCategory | 'ALL')}
            options={hubCategoryOptions}
            compact
          />
        </div>

        <div className="min-w-0 lg:col-span-3">
          <GlobalPortCombobox
            value={selectedHubCode}
            onChange={(code) => {
              if (code) setSelectedHubCode(code);
            }}
            locale={locale}
            allowCustomFallback
            compact
            label={t('Focus Port / Airport / Hub', 'الميناء أو المطار أو المحور المستهدف')}
          />
        </div>

        <div className="min-w-0 lg:col-span-2">
          <GlassSelect
            label={t('Search Radius', 'نطاق البحث')}
            ariaLabel="Radius in km"
            value={String(radiusKm)}
            onChange={(val) => setRadiusKm(Number(val))}
            options={radiusOptions}
            compact
            align="end"
          />
        </div>

        <div className="min-w-0 md:col-span-2 lg:col-span-5">
          <EquipmentSelect
            label={t('Truck / Equipment Class (22 Types)', 'نوع الشاحنة والمعدة (22 نوعاً)')}
            value={equipmentFilter}
            onChange={(code) => setEquipmentFilter(code)}
            locale={locale}
            includeAllOption
            compact
          />
        </div>
      </div>

      {/* Split-Screen Omni-Search Results + Smart-Zoom Interactive Corridor Map */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List Panel */}
        <div className="min-w-0 lg:col-span-5 lightable-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-bold truncate">
                {isAr ? `النتائج حول ${activeHub.name_ar}` : `Results near ${activeHub.name_en}`}
              </span>
              <Link
                href={`/${activeHub.slug}`}
                className="text-amber-500 hover:underline font-semibold whitespace-nowrap shrink-0"
              >
                {t('Hub Page →', 'صفحة المحور ←')}
              </Link>
            </div>
            <span className="font-mono tabular-nums theme-muted whitespace-nowrap shrink-0">
              {visibleTrucks.length} {isAr ? 'شاحنة' : 'trucks'} · {hubs.length} {isAr ? 'محور' : 'hubs'}
            </span>
          </div>

          <div className="soft-scroll divide-y divide-[var(--border-subtle)] flex-1 overflow-y-auto max-h-[540px]">
            {/* Nearby Trucks Section */}
            {visibleTrucks.length > 0 && (
              <div>
                <div className="sticky top-0 z-10 px-4 py-2 text-[10px] font-bold tracking-wider text-emerald-500 bg-[var(--bg-canvas)]/95 backdrop-blur-md">
                  {t(`Live Fleet Within ${radiusKm} km`, `شاحنات نشطة ضمن ${radiusKm} كم`)}
                </div>
                {visibleTrucks.map((truck) => (
                  <div
                    key={truck.vehicle_id}
                    className="soft-row p-3.5 flex items-center justify-between gap-3 text-xs border-t border-[var(--border-subtle)]"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-mono font-bold text-amber-500" dir="ltr">
                        {truck.slug ? (
                          <Link href={`/${truck.slug}`} className="hover:underline">
                            {truck.plate_number}
                          </Link>
                        ) : (
                          truck.plate_number
                        )}
                      </div>
                      <div className="font-semibold truncate">{truck.make_model}</div>
                      <div className="theme-muted truncate">
                        {getEquipmentLabel(truck.truck_type, locale)} ·{' '}
                        {truck.availability_status.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <div className="text-end font-mono tabular-nums space-y-1 shrink-0">
                      <div className="font-bold">{formatCents(truck.daily_rental_rate_cents)}</div>
                      {truck.distance_km !== null && (
                        <div className="theme-muted">{truck.distance_km} km</div>
                      )}
                      {truck.slug && (
                        <Link
                          href={`/${truck.slug}`}
                          className="block font-sans font-bold text-amber-500 hover:underline"
                        >
                          {t('Inspect →', 'معاينة ←')}
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Filtered Geo-Hubs Directory */}
            <div>
              <div className="px-4 py-2 text-[10px] font-bold tracking-wider text-amber-500 bg-[var(--bg-canvas)]">
                {t(`Matching Yemen & GCC Hubs (${hubs.length})`, `محاور اليمن والخليج المطابقة (${hubs.length})`)}
              </div>
              {hubs.length === 0 ? (
                <div className="p-6 text-xs theme-muted text-center">
                  {t('No hubs match your active filters.', 'لا توجد محاور مطابقة للفلاتر الحالية.')}
                </div>
              ) : (
                hubs.slice(0, 40).map((h) => {
                  const isSelected = h.hub_code === selectedHubCode;
                  return (
                    <div
                      key={h.hub_code}
                      className={`px-4 py-2.5 flex items-center justify-between gap-2 text-xs border-t border-[var(--border-subtle)] ${
                        isSelected ? 'bg-amber-500/10' : 'hover:bg-amber-500/5'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedHubCode(h.hub_code)}
                        className="text-start min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="font-semibold text-[var(--text-primary)] truncate">
                          {isAr ? h.name_ar : h.name_en}
                        </div>
                        <div className="theme-muted text-[11px] truncate">
                          <span className="font-mono text-amber-500">{h.hub_code}</span>
                          {' · '}
                          {isAr ? h.governorate_or_region_ar : h.governorate_or_region_en}
                          {' · '}
                          {isAr
                            ? HUB_CATEGORY_LABELS[h.hub_category].ar
                            : HUB_CATEGORY_LABELS[h.hub_category].en}
                        </div>
                      </button>
                      <Link
                        href={`/${h.slug}`}
                        className="text-[11px] font-bold text-amber-500 hover:underline whitespace-nowrap shrink-0"
                      >
                        {t('Open →', 'فتح ←')}
                      </Link>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Right Smart-Zoom Interactive Corridor Map */}
        <div className="min-w-0 lg:col-span-7">
          <YemenGccCorridorMap
            originHub={activeHub}
            selectedHubCode={selectedHubCode}
            trucks={mapTrucks}
            onSelectHub={(hub) => setSelectedHubCode(hub.hub_code)}
          />
        </div>
      </div>
    </div>
  );
}
