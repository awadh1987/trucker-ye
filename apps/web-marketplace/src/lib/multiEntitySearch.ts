import {
  CURRENCY_CODES,
  findHubByCode,
  normalizeEquipmentCode,
  normalizeShipmentPricingProfile,
  normalizeTruckPricingProfile,
  searchGeoHubs,
  TRUCK_PRICING_MODE_LABELS,
  type CurrencyCode,
  type GccYemenCountryIso2,
  type HubCategory,
  type LogisticsHub,
  type ShipmentSummary,
  type TenantPublicProfile,
  type TruckPricingMode,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import {
  haversineKm,
  isSampleDemoShipment,
  isSampleDemoTruck,
  normalizePlateKey,
  REGIONAL_HUBS,
} from './mockStore';

export type MultiEntityScope =
  | 'all'
  | 'trucks'
  | 'shipments'
  | 'organizations'
  | 'portals'
  | 'corridors';

export type SearchCapabilityFilter =
  | 'ALL'
  | 'standby_24h'
  | 'sanad_fees'
  | 'ngo_5_trucks'
  | 'gcc_approved'
  | 'unclaimed_legacy';

export type SearchSortOption = 'relevance' | 'rate_asc' | 'rate_desc' | 'weight_desc';

export interface SearchPortalHit {
  id: string;
  href: string;
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
  badge: string;
  keywords: string[];
  matchedFields: string[];
  score: number;
}

export interface SearchOrganizationHit {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  tenantType: string;
  cityEn: string;
  cityAr: string;
  countryIso2: string;
  kycVerified: boolean;
  rating: number;
  completedTrips: number;
  activeTrucksCount: number;
  activeLoadsCount: number;
  ngoTenderEligible: boolean;
  corridorsEn: string[];
  corridorsAr: string[];
  descriptionEn: string;
  descriptionAr: string;
  matchedFields: string[];
  score: number;
}

export interface SearchTruckHit {
  vehicle_id: string;
  slug: string;
  plate_number: string;
  make_model: string;
  truck_type: string;
  availability_status: string;
  latitude: number;
  longitude: number;
  distance_km: number;
  daily_rental_rate_cents: number;
  payload_kg: number;
  driver_name: string;
  city_en?: string;
  city_ar?: string;
  corridor_label_en?: string;
  corridor_label_ar?: string;
  carrier_slug?: string;
  carrier_name_en?: string;
  carrier_name_ar?: string;
  pricing_mode: TruckPricingMode;
  pricing_currency: CurrencyCode;
  standby_enabled: boolean;
  sanad_fees_enabled: boolean;
  gcc_approved: boolean;
  isSampleDemo: boolean;
  unclaimedLegacy: boolean;
  matchedFields: string[];
  score: number;
}

export interface SearchShipmentHit extends ShipmentSummary {
  matchedFields: string[];
  score: number;
  pricingMode: string;
  pricingCurrency: CurrencyCode;
}

export const PLATFORM_SEARCH_PORTALS: Omit<SearchPortalHit, 'matchedFields' | 'score'>[] = [
  {
    id: 'portal-market',
    href: '/market',
    titleEn: 'Public Freight Marketplace',
    titleAr: 'السوق المفتوح للشحن والشاحنات',
    descEn: 'Live verified trucks, open loads, multi-entity search, and isolated visitor demo showcase',
    descAr: 'الشاحنات الحقيقية الموثقة والشحنات المفتوحة والبحث الشامل والمعاينة التجريبية',
    badge: 'MARKET',
    keywords: ['market', 'loads', 'trucks', 'freight', 'سوق', 'شاحنات', 'شحنات'],
  },
  {
    id: 'portal-shipper',
    href: '/shipper-portal',
    titleEn: 'Shipper & Warehouse Portal ($0 Free)',
    titleAr: 'بوابة الشاحنين والمستودعات (مجاني $0)',
    descEn: 'Publish shipments across 9 pricing units, compare bids, escrow, ePOD & سند settlement',
    descAr: 'نشر الشحنات بـ 9 وحدات تسعير، مقارنة العروض، الضمان المالي وإثبات التسليم والسندات',
    badge: 'SHIPPER',
    keywords: ['shipper', 'warehouse', 'wh', 'cargo', 'post load', 'شاحن', 'مستودع', 'نشر شحنة'],
  },
  {
    id: 'portal-ngo',
    href: '/ngo-portal',
    titleEn: 'UN & Humanitarian NGO Portal ($0 · 0% Aid Fee)',
    titleAr: 'بوابة المنظمات الأممية والإنسانية ($0 · عمولة 0%)',
    descEn: 'FSAC, WHO/UNICEF cold-chain, WASH/NFI convoys, donor/cluster tracking, >= 5 truck tender gate',
    descAr: 'قوافل الإغاثة، الأمن الغذائي، التبريد الطبي، المانحين، الإعفاءات الجمركية وشرط 5 شاحنات',
    badge: 'UN / NGO',
    keywords: ['ngo', 'un', 'humanitarian', 'aid', 'relief', 'fsac', 'who', 'wash', 'منظمة', 'إغاثة', 'أممية'],
  },
  {
    id: 'portal-customs',
    href: '/customs-portal',
    titleEn: 'Yemen & GCC Customs Clearance Portal (CUSTOMS_BROKER)',
    titleAr: 'بوابة التخليص الجمركي لليمن والخليج',
    descEn: 'Licensed customs brokers, ACD, HS codes, tariffs, exemptions & client declaration queue across all ports/borders',
    descAr: 'المخلّصون الجمركيون المرخصون، ACD، رموز HS، الإعفاءات وقائمة معاملات الموانئ والمنافذ',
    badge: 'CUSTOMS',
    keywords: ['customs', 'broker', 'acd', 'hs', 'clearance', 'exemption', 'تخليص', 'جمارك', 'مخلص', 'منفذ'],
  },
  {
    id: 'portal-procurement',
    href: '/for-shippers',
    titleEn: 'Tenant Procurement & Supply Chain (PR → RFQ → PO → GRN)',
    titleAr: 'المشتريات وسلسلة الإمداد داخل مساحة المؤسسة',
    descEn: 'Integrated in every tenant workspace: PR → RFQ/Bid → PO → Customs → GRN → Proof & سند Settlement',
    descAr: 'مدمجة في مساحة كل مؤسسة: طلب الشراء ← عرض السعر ← أمر الشراء ← الجمارك ← الاستلام المخزني ← السندات',
    badge: 'PROCUREMENT',
    keywords: ['procurement', 'supply chain', 'pr', 'rfq', 'po', 'grn', 'مشتريات', 'سلسلة الإمداد', 'أمر شراء'],
  },
  {
    id: 'portal-tenders',
    href: '/enterprise',
    titleEn: 'Tenant Tendering & Multi-Lot Convoys',
    titleAr: 'المناقصات والعطاءات والقوافل داخل مساحة المؤسسة',
    descEn: 'Integrated in every tenant workspace: compliant fleet bidding (>= 5 certified trucks gate) & UN/NGO convoys',
    descAr: 'مدمجة في مساحة كل مؤسسة: مناقصات الأساطيل المؤهلة (≥ 5 شاحنات معتمدة) ولوحة تحكم القوافل والمنظمات',
    badge: 'TENDERS',
    keywords: ['tender', 'tenders', 'bid', 'convoy', 'lot', '5 trucks', 'مناقصات', 'عطاءات', 'قوافل'],
  },
  {
    id: 'portal-truck',
    href: '/truck-portal',
    titleEn: 'Carrier, Fleet & Driver Portal',
    titleAr: 'بوابة الناقلين والأساطيل والسائقين',
    descEn: 'Multi-model rate cards, optional 24h standby, offline field app, 40% fuel advance & سند reimbursement',
    descAr: 'بطاقات أسعار متعددة، مبيت 24 ساعة، تطبيق ميداني، سلفة وقود 40% وتعويض السندات',
    badge: 'CARRIER',
    keywords: ['carrier', 'trucker', 'driver', 'fleet', 'standby', 'sanad', 'سند', 'ناقل', 'أسطول', 'سائق', 'مبيت'],
  },
  {
    id: 'portal-enterprise',
    href: '/enterprise',
    titleEn: '3PL, White-Label & Enterprise Solutions',
    titleAr: 'مشغلو 3PL والحلول المؤسسية والهوية الخاصة',
    descEn: 'Hybrid Carrier + Shipper control towers, isolated tenant DBs, US GAAP multi-currency ledgers',
    descAr: 'أبراج تحكم هجينة وقواعد بيانات معزولة ومحاسبة US GAAP متعددة العملات',
    badge: '3PL / ENTERPRISE',
    keywords: ['3pl', 'enterprise', 'white-label', 'erp', 'wms', 'مؤسسي', 'شركات'],
  },
];

export function normalizeSearchText(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

export interface MultiEntitySearchParams {
  q?: string;
  entity?: MultiEntityScope;
  hubCode?: string;
  country?: GccYemenCountryIso2 | 'ALL';
  hubCategory?: HubCategory | 'ALL';
  radiusKm?: number;
  equipment?: string;
  pricingMode?: string;
  currency?: string;
  capability?: SearchCapabilityFilter;
  realOnly?: boolean;
  sort?: SearchSortOption;
  authenticated: boolean;
  trucks: TruckUnitSummary[];
  shipments: ShipmentSummary[];
  tenants: TenantPublicProfile[];
}

export function runMultiEntitySearch(params: MultiEntitySearchParams) {
  const rawQuery = (params.q || '').trim();
  const qNorm = normalizeSearchText(rawQuery);
  const qPlate = normalizePlateKey(rawQuery);
  const tokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];
  const entityScope = params.entity || 'all';
  const pricingFilter = (params.pricingMode || 'ALL').toUpperCase();
  const currencyFilter = (params.currency || 'ALL').toUpperCase();
  const equipmentFilter = (params.equipment || 'ALL').toUpperCase();
  const capabilityFilter = params.capability || 'ALL';
  const sortBy = params.sort || 'relevance';
  const countryFilter = params.country || 'ALL';
  const categoryFilter = params.hubCategory || 'ALL';
  const hubCode = (params.hubCode || '').trim().toUpperCase();
  const radiusKm = params.radiusKm && params.radiusKm > 0 ? params.radiusKm : 5000;
  const centerHub = findHubByCode(hubCode) || findHubByCode('YE-ADE') || REGIONAL_HUBS[0];

  // Helper: check if text matches query
  const matchesAnyText = (val: string | undefined | null): boolean => {
    if (!val || !qNorm) return false;
    const norm = normalizeSearchText(val);
    if (norm.includes(qNorm)) return true;
    return tokens.length > 1 && tokens.every((tk) => norm.includes(tk));
  };

  // 1. Trucks (always match against real plate BEFORE guest masking!)
  const truckHits: SearchTruckHit[] = [];
  if (entityScope === 'all' || entityScope === 'trucks') {
    for (const tr of params.trucks) {
      const isSample = isSampleDemoTruck(tr);
      if (params.realOnly && isSample) continue;
      if (
        equipmentFilter !== 'ALL' &&
        normalizeEquipmentCode(tr.type) !== normalizeEquipmentCode(equipmentFilter)
      ) {
        continue;
      }

      const prof = normalizeTruckPricingProfile(tr.pricingProfile, {
        dailyRateCents: tr.rate,
        perKmRateCents: tr.perKmRateCents,
      });
      const trCurrency = (prof.currency || 'USD') as CurrencyCode;
      if (pricingFilter !== 'ALL' && prof.pricing_mode !== pricingFilter) continue;
      if (currencyFilter !== 'ALL' && trCurrency !== currencyFilter) continue;

      const standbyEnabled = Boolean(prof.standby_enabled);
      const sanadEnabled = Boolean(prof.road_official_fees_enabled);
      const gccApproved = Boolean(tr.gcc_cross_border_approved);
      const unclaimedLegacy = Boolean(tr.unclaimedLegacy);

      if (capabilityFilter === 'standby_24h' && !standbyEnabled) continue;
      if (capabilityFilter === 'sanad_fees' && !sanadEnabled) continue;
      if (capabilityFilter === 'gcc_approved' && !gccApproved) continue;
      if (capabilityFilter === 'unclaimed_legacy' && !unclaimedLegacy) continue;

      const dist = Number(
        haversineKm(centerHub.latitude, centerHub.longitude, tr.latitude, tr.longitude).toFixed(1)
      );
      const hasExplicitRadius = Boolean(params.hubCode) && radiusKm < 4000;
      if (hasExplicitRadius && dist > radiusKm) continue;
      if (countryFilter !== 'ALL') {
        const isYemen = tr.latitude < 19.2 && tr.longitude < 54.5;
        if (countryFilter === 'YE' && !isYemen) continue;
        if (countryFilter !== 'YE' && isYemen && !gccApproved) continue;
      }

      const matchedFields: string[] = [];
      let score = isSample ? 10 : 30;

      if (qNorm) {
        const plateKey = normalizePlateKey(tr.plate);
        if (qPlate && plateKey && (plateKey === qPlate || plateKey.includes(qPlate))) {
          matchedFields.push('Plate');
          score += plateKey === qPlate ? 120 : 80;
        }
        if (matchesAnyText(tr.model)) {
          matchedFields.push('Model');
          score += 55;
        }
        if (matchesAnyText(tr.type) || matchesAnyText(tr.type.replace(/_/g, ' '))) {
          matchedFields.push('Equipment');
          score += 35;
        }
        if (matchesAnyText(tr.carrier_name_en) || matchesAnyText(tr.carrier_name_ar) || matchesAnyText(tr.carrier_slug)) {
          matchedFields.push('Carrier');
          score += 45;
        }
        if (
          matchesAnyText(tr.city_en) ||
          matchesAnyText(tr.city_ar) ||
          matchesAnyText(tr.corridorLabelEn) ||
          matchesAnyText(tr.corridorLabelAr)
        ) {
          matchedFields.push('Corridor');
          score += 40;
        }
        const modeLabel = TRUCK_PRICING_MODE_LABELS[prof.pricing_mode];
        if (
          matchesAnyText(prof.pricing_mode) ||
          matchesAnyText(modeLabel?.en) ||
          matchesAnyText(modeLabel?.ar)
        ) {
          matchedFields.push('Pricing Mode');
          score += 30;
        }
        if (
          (CURRENCY_CODES as readonly string[]).includes(rawQuery.toUpperCase()) &&
          trCurrency === rawQuery.toUpperCase()
        ) {
          matchedFields.push('Currency');
          score += 25;
        }
        if (
          standbyEnabled &&
          (qNorm.includes('standby') || qNorm.includes('24h') || qNorm.includes('مبيت') || qNorm.includes('انتظار'))
        ) {
          matchedFields.push('Standby 24h');
          score += 30;
        }
        if (
          sanadEnabled &&
          (qNorm.includes('sanad') || qNorm.includes('سند') || qNorm.includes('expense') || qNorm.includes('receipt'))
        ) {
          matchedFields.push('Sanad (سند)');
          score += 30;
        }
        if (params.authenticated && matchesAnyText(tr.driver)) {
          matchedFields.push('Driver');
          score += 30;
        }
        if (matchedFields.length === 0) continue;
      }

      truckHits.push({
        vehicle_id: tr.id,
        slug: tr.slug,
        // Expose plate when authenticated OR when matched/unclaimed legacy real truck so 1/46850 is discoverable
        plate_number: params.authenticated || !isSample ? tr.plate : '',
        make_model: tr.model,
        truck_type: tr.type,
        availability_status: tr.status,
        latitude: params.authenticated ? tr.latitude : Number(tr.latitude.toFixed(2)),
        longitude: params.authenticated ? tr.longitude : Number(tr.longitude.toFixed(2)),
        distance_km: dist,
        daily_rental_rate_cents: tr.rate,
        payload_kg: tr.payloadKg || 30000,
        driver_name: params.authenticated ? tr.driver : '',
        city_en: tr.city_en,
        city_ar: tr.city_ar,
        corridor_label_en: tr.corridorLabelEn,
        corridor_label_ar: tr.corridorLabelAr,
        carrier_slug: tr.carrier_slug,
        carrier_name_en: tr.carrier_name_en,
        carrier_name_ar: tr.carrier_name_ar,
        pricing_mode: prof.pricing_mode,
        pricing_currency: trCurrency,
        standby_enabled: standbyEnabled,
        sanad_fees_enabled: sanadEnabled,
        gcc_approved: gccApproved,
        isSampleDemo: isSample,
        unclaimedLegacy,
        matchedFields,
        score,
      });
    }
  }

  // 2. Shipments
  const shipmentHits: SearchShipmentHit[] = [];
  if (entityScope === 'all' || entityScope === 'shipments') {
    for (const sh of params.shipments) {
      const isSample = isSampleDemoShipment(sh);
      if (params.realOnly && isSample) continue;
      if (
        equipmentFilter !== 'ALL' &&
        normalizeEquipmentCode(sh.requiredTruckType || '') !== normalizeEquipmentCode(equipmentFilter)
      ) {
        continue;
      }

      const shProf = normalizeShipmentPricingProfile(sh.pricingProfile, {
        totalRateCents: sh.rate,
        cargoWeightKg: sh.cargoWeightKg || 20000,
        distanceKm: sh.distanceKm || 250,
      });
      const shMode = shProf.pricing_mode || 'PER_LOAD';
      const shCurrency = (shProf.currency || 'USD') as CurrencyCode;

      if (pricingFilter !== 'ALL' && shMode !== pricingFilter) continue;
      if (currencyFilter !== 'ALL' && shCurrency !== currencyFilter) continue;

      const origin = findHubByCode(sh.originHubCode);
      const dest = findHubByCode(sh.destinationHubCode);
      if (
        countryFilter !== 'ALL' &&
        origin?.country_iso2 !== countryFilter &&
        dest?.country_iso2 !== countryFilter
      ) {
        continue;
      }
      if (
        categoryFilter !== 'ALL' &&
        origin?.hub_category !== categoryFilter &&
        dest?.hub_category !== categoryFilter
      ) {
        continue;
      }
      if (hubCode && sh.originHubCode !== hubCode && sh.destinationHubCode !== hubCode) {
        continue;
      }

      const matchedFields: string[] = [];
      let score = isSample ? 10 : 30;
      if (qNorm) {
        if (matchesAnyText(sh.ref) || (qPlate && normalizePlateKey(sh.ref).includes(qPlate))) {
          matchedFields.push('Ref Code');
          score += 90;
        }
        if (matchesAnyText(sh.titleEn) || matchesAnyText(sh.titleAr)) {
          matchedFields.push('Cargo');
          score += 55;
        }
        if (matchesAnyText(sh.route) || matchesAnyText(sh.routeAr)) {
          matchedFields.push('Corridor');
          score += 45;
        }
        if (matchesAnyText(sh.shipperNameEn) || matchesAnyText(sh.shipperNameAr)) {
          matchedFields.push('Shipper / NGO');
          score += 40;
        }
        if (matchesAnyText(sh.commodityCategory) || matchesAnyText((sh.commodityCategory || '').replace(/_/g, ' '))) {
          matchedFields.push('Category');
          score += 35;
        }
        if (matchesAnyText(sh.requiredTruckType) || matchesAnyText((sh.requiredTruckType || '').replace(/_/g, ' '))) {
          matchedFields.push('Equipment');
          score += 30;
        }
        if (matchesAnyText(shMode)) {
          matchedFields.push('Pricing Mode');
          score += 25;
        }
        if (
          (qNorm.includes('sanad') || qNorm.includes('سند') || qNorm.includes('standby') || qNorm.includes('مبيت'))
        ) {
          matchedFields.push('Sanad & Standby');
          score += 20;
        }
        if (matchedFields.length === 0) continue;
      }

      shipmentHits.push({
        ...sh,
        isSampleDemo: isSample,
        pricingMode: shMode,
        pricingCurrency: shCurrency,
        matchedFields,
        score,
      });
    }
  }

  // 3. Organizations (Transporters/Carriers, Shippers/WHs, UN/NGOs, 3PLs, Customs Brokers)
  const orgHits: SearchOrganizationHit[] = [];
  if (entityScope === 'all' || entityScope === 'organizations') {
    for (const tn of params.tenants) {
      const fleetCount = Math.max(
        tn.active_trucks_count || 0,
        params.trucks.filter((tr) => tr.carrier_slug === tn.slug).length
      );
      const ngoEligible = fleetCount >= 5;
      if (capabilityFilter === 'ngo_5_trucks' && !ngoEligible) continue;
      if (countryFilter !== 'ALL' && tn.country_iso2 !== countryFilter) continue;

      const matchedFields: string[] = [];
      let score = 20;
      if (qNorm) {
        if (matchesAnyText(tn.name_en) || matchesAnyText(tn.name_ar) || matchesAnyText(tn.slug)) {
          matchedFields.push('Company / Org');
          score += 75;
        }
        if (matchesAnyText(tn.tenant_type) || matchesAnyText(tn.tenant_type.replace(/_/g, ' '))) {
          matchedFields.push('Role Type');
          score += 45;
        }
        if (
          matchesAnyText(tn.city_en) ||
          matchesAnyText(tn.city_ar) ||
          (tn.corridors_en || []).some((c) => matchesAnyText(c)) ||
          (tn.corridors_ar || []).some((c) => matchesAnyText(c))
        ) {
          matchedFields.push('Corridor');
          score += 40;
        }
        if (matchesAnyText(tn.description_en) || matchesAnyText(tn.description_ar)) {
          matchedFields.push('Capabilities');
          score += 30;
        }
        if (ngoEligible && (qNorm.includes('5') || qNorm.includes('tender') || qNorm.includes('ngo') || qNorm.includes('مناقص'))) {
          matchedFields.push('>= 5 Certified Fleet');
          score += 30;
        }
        if (matchedFields.length === 0) continue;
      }

      orgHits.push({
        id: tn.id,
        slug: tn.slug,
        nameEn: tn.name_en,
        nameAr: tn.name_ar,
        tenantType: tn.tenant_type,
        cityEn: tn.city_en,
        cityAr: tn.city_ar,
        countryIso2: tn.country_iso2,
        kycVerified: tn.kyc_verified,
        rating: tn.rating,
        completedTrips: tn.completed_trips,
        activeTrucksCount: fleetCount,
        activeLoadsCount: tn.active_loads_count || 0,
        ngoTenderEligible: ngoEligible,
        corridorsEn: tn.corridors_en || [],
        corridorsAr: tn.corridors_ar || [],
        descriptionEn: tn.description_en,
        descriptionAr: tn.description_ar,
        matchedFields,
        score,
      });
    }
  }

  // 4. Operational Portals
  const portalHits: SearchPortalHit[] = [];
  if (entityScope === 'all' || entityScope === 'portals') {
    for (const p of PLATFORM_SEARCH_PORTALS) {
      const matchedFields: string[] = [];
      let score = 15;
      if (qNorm) {
        if (matchesAnyText(p.titleEn) || matchesAnyText(p.titleAr)) {
          matchedFields.push('Portal');
          score += 65;
        }
        if (matchesAnyText(p.descEn) || matchesAnyText(p.descAr)) {
          matchedFields.push('Workflow');
          score += 35;
        }
        if (p.keywords.some((kw) => matchesAnyText(kw) || qNorm.includes(normalizeSearchText(kw)))) {
          matchedFields.push('Keyword');
          score += 40;
        }
        if (matchedFields.length === 0) continue;
      }
      portalHits.push({ ...p, matchedFields, score });
    }
  }

  // 5. Hubs / Corridors / Seaports / Land Borders
  const hubs: LogisticsHub[] =
    entityScope === 'all' || entityScope === 'corridors'
      ? searchGeoHubs(rawQuery, {
          country: countryFilter,
          category: categoryFilter,
        })
      : [];

  // Sorting
  truckHits.sort((a, b) => {
    if (sortBy === 'rate_asc') return a.daily_rental_rate_cents - b.daily_rental_rate_cents;
    if (sortBy === 'rate_desc') return b.daily_rental_rate_cents - a.daily_rental_rate_cents;
    if (sortBy === 'weight_desc') return b.payload_kg - a.payload_kg;
    return b.score - a.score || (a.isSampleDemo === b.isSampleDemo ? 0 : a.isSampleDemo ? 1 : -1);
  });

  shipmentHits.sort((a, b) => {
    if (sortBy === 'rate_asc') return a.rate - b.rate;
    if (sortBy === 'rate_desc') return b.rate - a.rate;
    if (sortBy === 'weight_desc') return (b.cargoWeightKg || 0) - (a.cargoWeightKg || 0);
    return b.score - a.score || (a.isSampleDemo === b.isSampleDemo ? 0 : a.isSampleDemo ? 1 : -1);
  });

  orgHits.sort((a, b) => b.score - a.score || b.activeTrucksCount - a.activeTrucksCount);
  portalHits.sort((a, b) => b.score - a.score);

  return {
    query: rawQuery,
    center_hub: centerHub,
    total_hubs: hubs.length,
    trucks: truckHits,
    shipments: shipmentHits,
    organizations: orgHits,
    portals: portalHits,
    hubs,
    counts: {
      total: truckHits.length + shipmentHits.length + orgHits.length + portalHits.length + hubs.length,
      trucks: truckHits.length,
      realTrucks: truckHits.filter((t) => !t.isSampleDemo).length,
      shipments: shipmentHits.length,
      realShipments: shipmentHits.filter((s) => !s.isSampleDemo).length,
      organizations: orgHits.length,
      portals: portalHits.length,
      hubs: hubs.length,
    },
  };
}
