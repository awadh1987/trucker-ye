'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Gavel,
  Globe2,
  HeartHandshake,
  Layers,
  Package,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Thermometer,
  Truck,
} from 'lucide-react';
import {
  HUMANITARIAN_CLEARANCE_LABELS,
  HUMANITARIAN_CLUSTER_LABELS,
  TRUCK_PRICING_MODE_LABELS,
  calculateShipmentTotalQuote,
  formatShipmentPrimaryPrice,
  formatTruckPrimaryPrice,
  matchTrucksToShipment,
  type HumanitarianClearanceStatus,
  type HumanitarianCluster,
  type HumanitarianLogisticsMeta,
  type ShipmentPricingProfile,
  type ShipmentSummary,
  type TruckPricingMode,
  type TruckUnitSummary,
  type UrgencyLevel,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { canAccessNgoPortal, getPrimaryPortalForUser } from '../lib/portalVisibility';
import { PortalSidebarShell } from './PortalSidebarShell';
import { HubSearchCombobox } from './HubSearchCombobox';
import { EquipmentSelect } from './EquipmentSelect';
import { ShipmentExpensesAndProofModal } from './ShipmentExpensesAndProofModal';
import { estimateCorridorRoadKm, findClientHub } from '../lib/hubsCatalog';

type NgoTab = 'CONVOYS' | 'PUBLISH_CONVOY' | 'FLEET_MATCH' | 'COMPLIANCE_AUDIT';

interface NgoHumanitarianConsoleProps {
  tenantSlug?: string;
}

const CLUSTER_KEYS: HumanitarianCluster[] = [
  'FSAC',
  'MEDICAL_COLD_CHAIN',
  'WASH',
  'SHELTER_NFI',
  'MULTI_SECTOR_RELIEF',
];

const CLEARANCE_KEYS: HumanitarianClearanceStatus[] = [
  'NOT_REQUIRED',
  'PENDING_SUBMISSION',
  'SUBMITTED',
  'CLEARED',
];

const PRICING_MODE_OPTIONS: TruckPricingMode[] = [
  'PER_MT',
  'PER_PALLET',
  'PER_CBM',
  'PER_LOAD',
  'CORRIDOR_TRIP',
  'PER_KG',
  'PER_KM',
  'DAILY_CHARTER',
  'NEGOTIABLE_QUOTE',
];

export function NgoHumanitarianConsole({ tenantSlug }: NgoHumanitarianConsoleProps) {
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
  } = useTrucker();
  const router = useRouter();
  const isAr = locale === 'ar';

  const [activeTab, setActiveTab] = useState<NgoTab>('CONVOYS');
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [trucks, setTrucks] = useState<TruckUnitSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [clusterFilter, setClusterFilter] = useState<HumanitarianCluster | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [onlyMyOrg, setOnlyMyOrg] = useState(false);
  const [expenseModalShipment, setExpenseModalShipment] = useState<ShipmentSummary | null>(null);

  // Publish Humanitarian Convoy Form State
  const [titleAr, setTitleAr] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [cluster, setCluster] = useState<HumanitarianCluster>('MEDICAL_COLD_CHAIN');
  const [donorCode, setDonorCode] = useState('UNICEF');
  const [grantRef, setGrantRef] = useState('');
  const [ltaPoNumber, setLtaPoNumber] = useState('');
  const [implementingPartner, setImplementingPartner] = useState('');
  const [convoySize, setConvoySize] = useState('3');
  const [exemptionCertRef, setExemptionCertRef] = useState('');
  const [deconflictionStatus, setDeconflictionStatus] =
    useState<HumanitarianClearanceStatus>('SUBMITTED');
  const [deconflictionPermitRef, setDeconflictionPermitRef] = useState('');
  const [dedicatedHumanitarianOnly, setDedicatedHumanitarianOnly] = useState(true);
  const [coldChainRequired, setColdChainRequired] = useState(true);
  const [coldChainBand, setColdChainBand] = useState<'CHILLED_2_TO_8C' | 'FROZEN_MINUS_20C' | 'AMBIENT'>('CHILLED_2_TO_8C');
  const [targetTempC, setTargetTempC] = useState('4');

  // Route, Cargo & 9-Model Pricing State
  const [originHubCode, setOriginHubCode] = useState('YE-ADE');
  const [destHubCode, setDestHubCode] = useState('YE-SAH');
  const [equipmentType, setEquipmentType] = useState('REEFER_CHILLED');
  const [urgency, setUrgency] = useState<UrgencyLevel>('CRITICAL');
  const [weightMt, setWeightMt] = useState('18');
  const [palletCount, setPalletCount] = useState('22');
  const [volumeCbm, setVolumeCbm] = useState('44');
  const [pricingMode, setPricingMode] = useState<TruckPricingMode>('PER_MT');
  const [unitRateDisplay, setUnitRateDisplay] = useState('32');
  const [flatRateDisplay, setFlatRateDisplay] = useState('1250');
  const [selectedLeadTruckId, setSelectedLeadTruckId] = useState('');

  // Fleet Matcher filters
  const [matcherReeferOnly, setMatcherReeferOnly] = useState(false);
  const [matcherGccOnly, setMatcherGccOnly] = useState(false);

  const effectiveScopeSlug = (tenantSlug || user?.tenant_slug || '').toLowerCase();

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, tRes] = await Promise.all([
        authFetch('/v2/shipments/live'),
        authFetch('/v2/fleet/registered-units'),
      ]);
      if (sRes.ok) {
        const sData = await sRes.json();
        if (Array.isArray(sData)) setShipments(sData);
      }
      if (tRes.ok) {
        const tData = await tRes.json();
        if (Array.isArray(tData)) setTrucks(tData);
      }
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Could not load humanitarian logistics workspace.', 'تعذر تحميل بيانات بوابة الإغاثة.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, t]);

  useEffect(() => {
    if (!authLoading && !user) {
      const next = typeof window !== 'undefined' ? window.location.pathname : '/ngo-portal';
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (user) {
      void loadWorkspace();
    }
  }, [authLoading, user, loadWorkspace, router]);

  const humanitarianShipments = useMemo(() => {
    return shipments.filter((sh) => {
      const h = sh.humanitarian || sh.pricingProfile?.humanitarian;
      const isOrgMatch =
        effectiveScopeSlug && sh.shipperSlug?.toLowerCase() === effectiveScopeSlug;
      if (onlyMyOrg && effectiveScopeSlug && !isOrgMatch) return false;
      if (!h?.is_humanitarian && !isOrgMatch) return false;
      if (clusterFilter !== 'ALL' && h?.cluster !== clusterFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = [
          sh.ref,
          sh.titleEn,
          sh.titleAr,
          sh.route,
          h?.donor_code,
          h?.grant_reference,
          h?.lta_po_number,
          h?.implementing_partner,
          h?.exemption_certificate_ref,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [shipments, effectiveScopeSlug, onlyMyOrg, clusterFilter, searchTerm]);

  const estimatedDistanceKm = useMemo(
    () => estimateCorridorRoadKm(originHubCode, destHubCode),
    [originHubCode, destHubCode]
  );

  const convoyCountNum = Math.max(1, Math.min(200, Math.round(Number(convoySize) || 1)));

  const livePricingProfile = useMemo<ShipmentPricingProfile>(() => {
    const wtMt = Math.max(0.5, Number(weightMt) || 18);
    const wtKg = Math.round(wtMt * 1000);
    const pal = Math.max(1, Math.round(Number(palletCount) || 22));
    const cbm = Math.max(1, Number(volumeCbm) || 44);
    const originHub = findClientHub(originHubCode);
    const destHub = findClientHub(destHubCode);
    const isFlat =
      pricingMode === 'PER_LOAD' ||
      pricingMode === 'CORRIDOR_TRIP' ||
      pricingMode === 'NEGOTIABLE_QUOTE';
    const unitUsd =
      Number(unitRateDisplay) > 0 ? toUsdCents(Number(unitRateDisplay), currency) / 100 : undefined;
    const flatUsd =
      Number(flatRateDisplay) > 0 ? toUsdCents(Number(flatRateDisplay), currency) / 100 : undefined;

    const qty =
      pricingMode === 'PER_MT'
        ? wtMt
        : pricingMode === 'PER_PALLET'
          ? pal
          : pricingMode === 'PER_CBM'
            ? cbm
            : pricingMode === 'PER_KG'
              ? wtKg
              : pricingMode === 'PER_KM'
                ? estimatedDistanceKm
                : 1;

    const humanitarianMeta: HumanitarianLogisticsMeta = {
      is_humanitarian: true,
      cluster,
      donor_code: donorCode.trim() || undefined,
      grant_reference: grantRef.trim() || undefined,
      lta_po_number: ltaPoNumber.trim() || undefined,
      implementing_partner: implementingPartner.trim() || undefined,
      convoy_size: convoyCountNum,
      exemption_certificate_ref: exemptionCertRef.trim() || undefined,
      deconfliction_status: deconflictionStatus,
      deconfliction_permit_ref: deconflictionPermitRef.trim() || undefined,
      dedicated_humanitarian_only: dedicatedHumanitarianOnly,
      cold_chain_telemetry_required: coldChainRequired,
      cold_chain_band: coldChainRequired ? coldChainBand : 'AMBIENT',
      commercial_platform_fee_pct: 0,
    };

    return {
      pricing_mode: pricingMode,
      currency,
      unit_rate: isFlat ? undefined : unitUsd,
      quantity: qty,
      total_price: isFlat ? flatUsd : undefined,
      pallet_count: pal,
      volume_cbm: cbm,
      weight_mt: wtMt,
      weight_kg: wtKg,
      origin: originHub?.name_en || originHubCode,
      destination: destHub?.name_en || destHubCode,
      distance_km: estimatedDistanceKm,
      partial_load: !dedicatedHumanitarianOnly,
      negotiable: pricingMode === 'NEGOTIABLE_QUOTE',
      humanitarian: humanitarianMeta,
    };
  }, [
    weightMt,
    palletCount,
    volumeCbm,
    originHubCode,
    destHubCode,
    pricingMode,
    unitRateDisplay,
    flatRateDisplay,
    currency,
    toUsdCents,
    estimatedDistanceKm,
    cluster,
    donorCode,
    grantRef,
    ltaPoNumber,
    implementingPartner,
    convoyCountNum,
    exemptionCertRef,
    deconflictionStatus,
    deconflictionPermitRef,
    dedicatedHumanitarianOnly,
    coldChainRequired,
    coldChainBand,
  ]);

  const perTruckQuote = useMemo(
    () => calculateShipmentTotalQuote(livePricingProfile),
    [livePricingProfile]
  );

  const convoyTotalCents = perTruckQuote.totalUsdCents * convoyCountNum;

  const matchedFleet = useMemo(() => {
    const filteredPool = trucks.filter((tr) => {
      if (matcherReeferOnly && !tr.has_reefer_unit && !String(tr.type).includes('REEFER')) {
        return false;
      }
      if (matcherGccOnly && !tr.gcc_cross_border_approved) {
        return false;
      }
      return true;
    });
    return matchTrucksToShipment(filteredPool, {
      origin: livePricingProfile.origin,
      destination: livePricingProfile.destination,
      distanceKm: estimatedDistanceKm,
      palletCount: livePricingProfile.pallet_count,
      weightMt: livePricingProfile.weight_mt,
      weightKg: livePricingProfile.weight_kg,
      volumeCbm: livePricingProfile.volume_cbm,
      targetRateUsdCents: perTruckQuote.totalUsdCents,
      pricingMode,
      partialLoad: !dedicatedHumanitarianOnly,
      requiredTruckType: equipmentType,
      requiresTempControl: coldChainRequired,
    });
  }, [
    trucks,
    matcherReeferOnly,
    matcherGccOnly,
    livePricingProfile,
    estimatedDistanceKm,
    perTruckQuote.totalUsdCents,
    pricingMode,
    dedicatedHumanitarianOnly,
    equipmentType,
    coldChainRequired,
  ]);

  const handleClusterChange = (next: HumanitarianCluster) => {
    setCluster(next);
    if (next === 'MEDICAL_COLD_CHAIN') {
      setColdChainRequired(true);
      setColdChainBand('CHILLED_2_TO_8C');
      setTargetTempC('4');
      setEquipmentType('REEFER_CHILLED');
    } else if (next === 'FSAC') {
      setColdChainRequired(false);
      setColdChainBand('AMBIENT');
      setEquipmentType('FLATBED_12M');
      setPricingMode('PER_MT');
    } else if (next === 'WASH' || next === 'SHELTER_NFI') {
      setColdChainRequired(false);
      setColdChainBand('AMBIENT');
      setEquipmentType('CURTAINSIDER');
      setPricingMode('PER_PALLET');
    }
  };

  const handlePublishConvoy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFeedback(null);
    const cleanAr = titleAr.trim() || titleEn.trim();
    const cleanEn = titleEn.trim() || titleAr.trim();
    if (cleanAr.length < 2) {
      setFeedback({
        kind: 'err',
        text: t('Please provide a humanitarian cargo description.', 'يرجى إدخال وصف شحنة الإغاثة.'),
      });
      return;
    }

    setSubmitting(true);
    try {
      const originHub = findClientHub(originHubCode);
      const destHub = findClientHub(destHubCode);
      const res = await authFetch('/v2/shipments/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title_ar: cleanAr,
          title_en: cleanEn,
          origin_hub_code: originHubCode,
          destination_hub_code: destHubCode,
          origin_label: originHub?.name_en || originHubCode,
          destination_label: destHub?.name_en || destHubCode,
          booking_mode: 'PUBLIC_BID',
          required_truck_type: equipmentType,
          commodity_category: `HUMANITARIAN_${cluster}`,
          urgency,
          cargo_weight_kg: livePricingProfile.weight_kg,
          weight_mt: livePricingProfile.weight_mt,
          volume_cbm: livePricingProfile.volume_cbm,
          pallet_count: livePricingProfile.pallet_count,
          target_rate_cents: perTruckQuote.totalUsdCents,
          pricing_mode: pricingMode,
          currency,
          pricing_profile: livePricingProfile,
          humanitarian: livePricingProfile.humanitarian,
          requires_temp_control: coldChainRequired,
          target_temp_celsius: coldChainRequired ? Number(targetTempC) : null,
          assigned_truck_id: selectedLeadTruckId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: data?.detail || t('Failed to publish humanitarian convoy.', 'تعذر نشر شحنة الإغاثة.'),
        });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Humanitarian convoy ${data.ref || ''} published with 0% commercial platform fee (${convoyCountNum} truck(s)).`,
          `تم نشر شحنة الإغاثة ${data.ref || ''} بنجاح بعمولة منصة 0% (${convoyCountNum} شاحنة).`
        ),
      });
      setTitleAr('');
      setTitleEn('');
      setSelectedLeadTruckId('');
      await loadWorkspace();
      setActiveTab('CONVOYS');
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error publishing convoy.', 'خطأ في الاتصال أثناء نشر القافلة.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalConvoyTrucksRequested = useMemo(
    () =>
      humanitarianShipments.reduce(
        (sum, sh) => sum + ((sh.humanitarian || sh.pricingProfile?.humanitarian)?.convoy_size || 1),
        0
      ),
    [humanitarianShipments]
  );

  const coldChainCount = useMemo(
    () =>
      humanitarianShipments.filter(
        (sh) =>
          sh.requiresTempControl ||
          (sh.humanitarian || sh.pricingProfile?.humanitarian)?.cold_chain_telemetry_required
      ).length,
    [humanitarianShipments]
  );

  const navItems = [
    {
      id: 'CONVOYS',
      label: t('Humanitarian Convoys', 'القوافل والشحنات'),
      icon: <Package className="w-4 h-4" />,
      badge: humanitarianShipments.length,
    },
    {
      id: 'PUBLISH_CONVOY',
      label: t('Publish Aid / Convoy', 'نشر قافلة إغاثية'),
      icon: <PlusCircle className="w-4 h-4" />,
    },
    {
      id: 'FLEET_MATCH',
      label: t('Smart Fleet Matching', 'مطابقة الأساطيل الموثقة'),
      icon: <Truck className="w-4 h-4" />,
      badge: matchedFleet.filter((m) => m.match.compatible).length,
    },
    {
      id: 'COMPLIANCE_AUDIT',
      label: t('Clearance & Donor Audit', 'التصاريح وتدقيق المانحين'),
      icon: <ClipboardCheck className="w-4 h-4" />,
    },
  ];

  if (authLoading || !user) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm theme-muted">
        {t('Verifying authenticated session…', 'جاري التحقق من جلسة الدخول…')}
      </div>
    );
  }

  if (!canAccessNgoPortal(user)) {
    const primary = getPrimaryPortalForUser(user);
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="lightable-card rounded-2xl p-6 space-y-4 border-sky-500/40 text-center">
          <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-500/35 text-sky-400 flex items-center justify-center mx-auto">
            <HeartHandshake className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-extrabold">
            {t('UN & Humanitarian NGO Workspace Only', 'بوابة المنظمات الأممية والإنسانية فقط')}
          </h1>
          <p className="text-xs theme-muted">
            {t(
              `This workspace is reserved for verified UN & Humanitarian NGO accounts and Platform Ops. Your account (${user.role}) can participate in UN/NGO tenders via the Tendering Portal or manage operations in ${primary.en}.`,
              `هذه البوابة مخصصة لحسابات المنظمات الأممية والإنسانية الموثقة وعمليات المنصة. يمكن لحسابك (${user.role}) المشاركة في المناقصات الإغاثية عبر بوابة المناقصات أو إدارة عملياتك في ${primary.ar}.`
            )}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <Link
              href={primary.href}
              prefetch={false}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
            >
              <span>{t(`Open ${primary.en}`, `فتح ${primary.ar}`)}</span>
            </Link>
            <Link
              href={
                user?.tenant_slug && user.tenant_slug !== 'platform-root'
                  ? `https://${user.tenant_slug}.trucker-ye.online/portal?section=tenders`
                  : '/enterprise'
              }
              prefetch={false}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 font-bold text-xs"
            >
              <span>{t('Tenders & Bids', 'المناقصات والعطاءات')}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <PortalSidebarShell
      portalId="ngo-portal"
      portalTitle={t('UN & NGO Humanitarian Logistics', 'بوابة المنظمات الأممية والإنسانية')}
      portalSubtitle={
        tenantSlug
          ? `/${tenantSlug}/ngo-portal · $0 Free Base · 0% Aid Fee`
          : t('$0 Free Humanitarian Tier · 0% Commercial Platform Fee', 'باقة مجانية $0 · عمولة منصة تجارية 0%')
      }
      portalIcon={<HeartHandshake className="w-5 h-5 text-sky-400" />}
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as NgoTab)}
      breadcrumbs={[
        { label: t('Trucker OS', 'تراكر أُو إس'), href: '/' },
        ...(tenantSlug ? [{ label: tenantSlug, href: `/${tenantSlug}` }] : []),
        { label: t('UN & NGO Portal', 'بوابة المنظمات والإغاثة') },
      ]}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-[11px] font-mono font-bold">
            {t('FREE_NGO_HUMANITARIAN · $0 · 0% FEE', 'مجاني UN/NGO · $0 · عمولة 0%')}
          </span>
          <Link
            href={tenantSlug ? `/${tenantSlug}/customs-portal` : '/customs-portal'}
            className="px-3 py-1.5 rounded-xl border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-violet-300 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>{t('Customs & Exemptions', 'التخليص والإعفاءات')}</span>
          </Link>
          <Link
            href={
              (tenantSlug || user?.tenant_slug) &&
              (tenantSlug || user?.tenant_slug) !== 'platform-root'
                ? `https://${(tenantSlug || user?.tenant_slug || '').toLowerCase()}.trucker-ye.online/portal?section=procurement`
                : '/for-shippers'
            }
            className="px-3 py-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>{t('PR / RFQ / PO', 'المشتريات والعروض')}</span>
          </Link>
          <Link
            href={
              (tenantSlug || user?.tenant_slug) &&
              (tenantSlug || user?.tenant_slug) !== 'platform-root'
                ? `https://${(tenantSlug || user?.tenant_slug || '').toLowerCase()}.trucker-ye.online/portal?section=tenders`
                : '/enterprise'
            }
            className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Gavel className="w-3.5 h-3.5" />
            <span>{t('Tenant Tendering', 'المناقصات والعطاءات')}</span>
          </Link>
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="px-3 py-1.5 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-sky-500/60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Refresh', 'تحديث')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('PUBLISH_CONVOY')}
            className="px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>{t('New Aid Convoy', 'قافلة إغاثية جديدة')}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Top Humanitarian KPI & Optional Enterprise Upgrade Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Active Aid Shipments', 'شحنات الإغاثة النشطة')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-sky-400">
              {humanitarianShipments.length}
            </div>
            <div className="text-[11px] theme-muted">
              {t('PostgreSQL isolated tenant storage', 'تخزين معزول عبر PostgreSQL')}
            </div>
          </div>

          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Convoy Trucks Requested', 'إجمالي شاحنات القوافل')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-amber-400">
              {totalConvoyTrucksRequested}
            </div>
            <div className="text-[11px] theme-muted">
              {t('Dedicated no-commingling convoys', 'قوافل مخصصة دون خلط تجاري')}
            </div>
          </div>

          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Cold-Chain Telemetry Loads', 'شحنات التبريد المراقب')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-cyan-400">
              {coldChainCount}
            </div>
            <div className="text-[11px] theme-muted">
              {t('WHO/UNICEF 2°C–8°C & -20°C bands', 'نطاقات WHO/UNICEF الحرارية')}
            </div>
          </div>

          <div className="lightable-card rounded-2xl p-4 space-y-1 border border-emerald-500/35 bg-emerald-500/5">
            <div className="text-[11px] text-emerald-400 font-bold flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('Commercial Platform Fee', 'عمولة المنصة التجارية')}</span>
            </div>
            <div className="text-2xl font-extrabold font-mono text-emerald-400">0% ($0)</div>
            <div className="text-[11px] theme-muted">
              <Link href="/enterprise#subscription-plans" className="text-sky-400 hover:underline font-semibold">
                {t('Optional NGO Enterprise WMS / ERP →', 'ترقية WMS / ERP اختيارية ←')}
              </Link>
            </div>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-bold flex items-center gap-2 border ${
              feedback.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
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

        {/* TAB 1: CONVOYS */}
        {activeTab === 'CONVOYS' && (
          <section className="space-y-4">
            <div className="lightable-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setClusterFilter('ALL')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                    clusterFilter === 'ALL'
                      ? 'bg-sky-500 text-slate-950 border-sky-500'
                      : 'theme-surface theme-muted border-[var(--border-subtle)]'
                  }`}
                >
                  {t('All Clusters', 'جميع القطاعات')}
                </button>
                {CLUSTER_KEYS.map((ck) => (
                  <button
                    key={ck}
                    type="button"
                    onClick={() => setClusterFilter(ck)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                      clusterFilter === ck
                        ? 'bg-sky-500 text-slate-950 border-sky-500'
                        : 'theme-surface theme-muted border-[var(--border-subtle)]'
                    }`}
                  >
                    {HUMANITARIAN_CLUSTER_LABELS[ck].badge}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 theme-muted absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={t('Donor, Grant, LTA/PO, Ref...', 'المانح، المنحة، LTA/PO...')}
                    className="theme-input rounded-xl ps-8 pe-3 py-1.5 text-xs w-56"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyMyOrg}
                    onChange={(e) => setOnlyMyOrg(e.target.checked)}
                    className="rounded"
                  />
                  <span>{t('My Org Only', 'مؤسستي فقط')}</span>
                </label>
              </div>
            </div>

            {humanitarianShipments.length === 0 ? (
              <div className="lightable-card rounded-3xl p-10 text-center space-y-3">
                <HeartHandshake className="w-10 h-10 text-sky-400 mx-auto" />
                <h3 className="text-lg font-extrabold">
                  {t('No Humanitarian Convoys Published Yet', 'لا توجد قوافل إغاثية منشورة بعد')}
                </h3>
                <p className="text-xs theme-muted max-w-md mx-auto">
                  {t(
                    'Publish your first FSAC food security, WHO/UNICEF cold-chain medical, WASH, or NFI relief convoy with 0% commercial platform markup and instant vetted fleet matching.',
                    'انشر أول قافلة أمن غذائي FSAC أو إمدادات طبية مبردة WHO/UNICEF أو مياه وإصحاح WASH بعمولة منصة 0% ومطابقة فورية مع الشاحنات الموثقة.'
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('PUBLISH_CONVOY')}
                  className="px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs cursor-pointer inline-flex items-center gap-2"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>{t('Publish First Humanitarian Convoy', 'نشر أول قافلة إغاثية')}</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {humanitarianShipments.map((sh) => {
                  const h = sh.humanitarian || sh.pricingProfile?.humanitarian;
                  const priceInfo = formatShipmentPrimaryPrice(sh, formatMoney, isAr);
                  const convoyN = h?.convoy_size || 1;
                  const clusterInfo = h ? HUMANITARIAN_CLUSTER_LABELS[h.cluster] : null;
                  const clearanceInfo = h
                    ? HUMANITARIAN_CLEARANCE_LABELS[h.deconfliction_status]
                    : null;
                  return (
                    <div
                      key={sh.id}
                      className="lightable-card rounded-2xl p-5 space-y-4 border border-sky-500/25"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                            <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-400 font-bold">
                              {sh.ref}
                            </span>
                            {clusterInfo && (
                              <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-300 font-bold">
                                {clusterInfo.badge} · {t(clusterInfo.en, clusterInfo.ar)}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-400 font-bold">
                              {t('0% Platform Fee', 'عمولة 0%')}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-400 font-bold">
                              {convoyN} {t('Truck Convoy', 'شاحنة بالقافلة')}
                            </span>
                          </div>
                          <h3 className="text-base font-extrabold">
                            {t(sh.titleEn, sh.titleAr)}
                          </h3>
                          <div className="text-xs theme-muted">
                            {isAr ? sh.routeAr || sh.route : sh.route} · {sh.distanceKm || 250}{' '}
                            {t('km', 'كم')} · {sh.requiredTruckType}
                          </div>
                        </div>

                        <div className="text-end space-y-0.5">
                          <div className="text-[11px] theme-muted">{priceInfo.modeLabel}</div>
                          <div className="text-lg font-extrabold font-mono text-amber-400">
                            {priceInfo.headline}
                          </div>
                          {convoyN > 1 && (
                            <div className="text-[11px] font-mono text-sky-400">
                              {t('Convoy Total:', 'إجمالي القافلة:')}{' '}
                              {formatMoney(sh.rate * convoyN)}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Donor / Grant / LTA / Compliance Pills */}
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        {h?.donor_code && (
                          <span className="px-2.5 py-1 rounded-lg border theme-surface font-mono">
                            {t('Donor:', 'المانح:')} <strong>{h.donor_code}</strong>
                          </span>
                        )}
                        {h?.grant_reference && (
                          <span className="px-2.5 py-1 rounded-lg border theme-surface font-mono">
                            {t('Grant:', 'المنحة:')} <strong>{h.grant_reference}</strong>
                          </span>
                        )}
                        {h?.lta_po_number && (
                          <span className="px-2.5 py-1 rounded-lg border theme-surface font-mono">
                            LTA/PO: <strong>{h.lta_po_number}</strong>
                          </span>
                        )}
                        {h?.implementing_partner && (
                          <span className="px-2.5 py-1 rounded-lg border theme-surface">
                            {t('IP:', 'الشريك المنفذ:')} <strong>{h.implementing_partner}</strong>
                          </span>
                        )}
                        {h?.exemption_certificate_ref && (
                          <span className="px-2.5 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 font-mono">
                            {t('Tax/Customs Exempt:', 'إعفاء جمركي:')} {h.exemption_certificate_ref}
                          </span>
                        )}
                        {clearanceInfo && (
                          <span className="px-2.5 py-1 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-300">
                            {t('Deconfliction:', 'التصريح والممر:')}{' '}
                            <strong>{t(clearanceInfo.en, clearanceInfo.ar)}</strong>
                          </span>
                        )}
                        {h?.dedicated_humanitarian_only && (
                          <span className="px-2.5 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400 font-semibold">
                            {t('No-Commingling (Dedicated Humanitarian)', 'مخصص إغاثي فقط (يمنع الخلط)')}
                          </span>
                        )}
                        {(sh.requiresTempControl || h?.cold_chain_telemetry_required) && (
                          <span className="px-2.5 py-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 text-cyan-300 inline-flex items-center gap-1 font-mono">
                            <Thermometer className="w-3 h-3" />
                            <span>
                              {sh.targetTempCelsius != null
                                ? `${sh.targetTempCelsius}°C`
                                : h?.cold_chain_band === 'FROZEN_MINUS_20C'
                                  ? '-20°C'
                                  : '2°C–8°C'}
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)] text-xs">
                        <div className="theme-muted">
                          {t('Status:', 'الحالة:')}{' '}
                          <strong className="text-[var(--text-primary)]">{sh.status}</strong>
                          {sh.assignedTruckPlate && (
                            <span className="ms-3 font-mono text-emerald-400">
                              {t('Assigned Truck:', 'الشاحنة المعينة:')} {sh.assignedTruckPlate}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setExpenseModalShipment(sh)}
                            className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            <span>
                              {t('Sanad + ePOD + Delivery Note Bundle', 'حزمة السندات و ePOD وبوليصة التسليم')}
                            </span>
                          </button>
                          <Link
                            href={`/shipments/${encodeURIComponent(sh.id)}`}
                            className="px-3 py-1.5 rounded-xl border theme-surface font-bold hover:border-sky-500/60"
                          >
                            {t('Open Live Tracking', 'التتبع الحي')}
                          </Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: PUBLISH HUMANITARIAN CONVOY */}
        {activeTab === 'PUBLISH_CONVOY' && (
          <form onSubmit={handlePublishConvoy} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-5">
              {/* 1. Cluster & Cargo */}
              <div className="lightable-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-400" />
                    <span>
                      {t('1. Humanitarian Cluster & Cargo Classification', '1. القطاع الإنساني وتصنيف الحمولة')}
                    </span>
                  </h2>
                  <span className="text-[11px] font-mono text-emerald-400 font-bold">
                    {t('0% Commercial Markup', 'عمولة منصة 0%')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {CLUSTER_KEYS.map((ck) => {
                    const info = HUMANITARIAN_CLUSTER_LABELS[ck];
                    const active = cluster === ck;
                    return (
                      <button
                        key={ck}
                        type="button"
                        onClick={() => handleClusterChange(ck)}
                        className={`text-start p-3 rounded-xl border cursor-pointer transition-all ${
                          active
                            ? 'border-sky-500 bg-sky-500/15 ring-1 ring-sky-500/40'
                            : 'theme-surface border-[var(--border-subtle)] hover:border-sky-500/40'
                        }`}
                      >
                        <div className="text-[10px] font-mono font-bold text-sky-400">{info.badge}</div>
                        <div className="text-xs font-bold mt-0.5 leading-snug">
                          {t(info.en, info.ar)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold block">
                      {t('Humanitarian Cargo Title (Arabic) *', 'وصف الشحنة الإغاثية (عربي) *')}
                    </span>
                    <input
                      required
                      value={titleAr}
                      onChange={(e) => setTitleAr(e.target.value)}
                      placeholder="مثال: قافلة لقاحات وأدوية مبردة 2°C–8°C — عدن إلى صنعاء"
                      className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold block">
                      {t('Humanitarian Cargo Title (English)', 'وصف الشحنة (إنجليزي)')}
                    </span>
                    <input
                      value={titleEn}
                      onChange={(e) => setTitleEn(e.target.value)}
                      placeholder="e.g. WHO/UNICEF Cold-Chain Medical Convoy — Aden to Sanaa"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 text-sm"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1 text-xs">
                    <span className="font-semibold block">{t('Origin Hub / Port', 'محور الانطلاق / الميناء')}</span>
                    <HubSearchCombobox value={originHubCode} onChange={setOriginHubCode} locale={locale} />
                  </div>
                  <div className="space-y-1 text-xs">
                    <span className="font-semibold block">{t('Destination Hub / Governorate', 'وجهة التسليم / المحافظة')}</span>
                    <HubSearchCombobox value={destHubCode} onChange={setDestHubCode} locale={locale} />
                  </div>
                </div>
              </div>

              {/* 2. Donor, Grant, LTA/PO & Convoy Size */}
              <div className="lightable-card rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <Globe2 className="w-4 h-4 text-amber-400" />
                  <span>{t('2. Donor, Grant, LTA/PO & Multi-Truck Convoy Metadata', '2. بيانات المانح والمنحة و LTA/PO وحجم القافلة')}</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Donor / UN Agency Code', 'رمز المانح / الوكالة')}</span>
                    <input
                      value={donorCode}
                      onChange={(e) => setDonorCode(e.target.value)}
                      placeholder="WFP / UNICEF / WHO / OCHA"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Grant / Project Reference', 'رقم المنحة / المشروع')}</span>
                    <input
                      value={grantRef}
                      onChange={(e) => setGrantRef(e.target.value)}
                      placeholder="GR-YE-2026-041"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('LTA / PO Number', 'رقم اتفاقية LTA / أمر الشراء PO')}</span>
                    <input
                      value={ltaPoNumber}
                      onChange={(e) => setLtaPoNumber(e.target.value)}
                      placeholder="LTA-2026-8840"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="font-semibold block">{t('Implementing Partner (IP)', 'الشريك المنفذ (Implementing Partner)')}</span>
                    <input
                      value={implementingPartner}
                      onChange={(e) => setImplementingPartner(e.target.value)}
                      placeholder={t('e.g. National Relief Logistics Partner', 'مثال: الشريك الوطني للإغاثة اللوجستية')}
                      className="theme-input w-full rounded-xl px-3 py-2"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Convoy Size (1..N Trucks)', 'حجم القافلة (عدد الشاحنات)')}</span>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={convoySize}
                      onChange={(e) => setConvoySize(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                    />
                  </label>
                </div>
              </div>

              {/* 3. Humanitarian Compliance & Clearance Controls */}
              <div className="lightable-card rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>{t('3. Humanitarian Compliance, Exemption & Cold-Chain Controls', '3. الامتثال الإنساني والإعفاءات والتبريد')}</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Tax / Customs Exemption Cert Ref', 'مرجع شهادة الإعفاء الجمركي والضريبي')}</span>
                    <input
                      value={exemptionCertRef}
                      onChange={(e) => setExemptionCertRef(e.target.value)}
                      placeholder="EXEMPT-YE-2026-109"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Deconfliction / Corridor Permit Status', 'حالة تصريح الممر / عدم التعارض')}</span>
                    <select
                      value={deconflictionStatus}
                      onChange={(e) =>
                        setDeconflictionStatus(e.target.value as HumanitarianClearanceStatus)
                      }
                      className="theme-input w-full rounded-xl px-3 py-2"
                    >
                      {CLEARANCE_KEYS.map((st) => (
                        <option key={st} value={st}>
                          {t(HUMANITARIAN_CLEARANCE_LABELS[st].en, HUMANITARIAN_CLEARANCE_LABELS[st].ar)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Deconfliction Permit Ref', 'رقم تصريح الممر / الحركة')}</span>
                    <input
                      value={deconflictionPermitRef}
                      onChange={(e) => setDeconflictionPermitRef(e.target.value)}
                      placeholder="DECONF-YE-4421"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={dedicatedHumanitarianOnly}
                      onChange={(e) => setDedicatedHumanitarianOnly(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-amber-400">
                        {t('Strict No-Commingling (Dedicated Humanitarian Only)', 'منع الخلط الصارم (مخصص للشحنات الإنسانية فقط)')}
                      </strong>
                      <span className="theme-muted">
                        {t('Prohibits combining commercial cargo on assigned convoy trucks.', 'يمنع تحميل أي بضائع تجارية مع شحنة الإغاثة.')}
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-cyan-500/30 bg-cyan-500/5 cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={coldChainRequired}
                      onChange={(e) => setColdChainRequired(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-cyan-300">
                        {t('Cold-Chain Telemetry Required', 'مراقبة سلسلة التبريد إلزامية')}
                      </strong>
                      <span className="theme-muted">
                        {t('Requires calibrated reefer sensors & thermal excursion alerts.', 'يتطلب برادات معايرة وتنبيهات حرارة حية.')}
                      </span>
                    </span>
                  </label>
                </div>

                {coldChainRequired && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setColdChainBand('CHILLED_2_TO_8C');
                        setTargetTempC('4');
                        setEquipmentType('REEFER_CHILLED');
                      }}
                      className={`px-3 py-1.5 rounded-xl border font-mono font-bold cursor-pointer ${
                        coldChainBand === 'CHILLED_2_TO_8C'
                          ? 'bg-cyan-500 text-slate-950 border-cyan-500'
                          : 'theme-surface border-[var(--border-subtle)]'
                      }`}
                    >
                      WHO/UNICEF 2°C–8°C (+4°C)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setColdChainBand('FROZEN_MINUS_20C');
                        setTargetTempC('-20');
                        setEquipmentType('REEFER_FROZEN');
                      }}
                      className={`px-3 py-1.5 rounded-xl border font-mono font-bold cursor-pointer ${
                        coldChainBand === 'FROZEN_MINUS_20C'
                          ? 'bg-cyan-500 text-slate-950 border-cyan-500'
                          : 'theme-surface border-[var(--border-subtle)]'
                      }`}
                    >
                      Ultra-Cold Frozen (-20°C)
                    </button>
                    <label className="inline-flex items-center gap-2 ms-auto">
                      <span className="theme-muted">{t('Target °C:', 'الدرجة المستهدفة °C:')}</span>
                      <input
                        type="number"
                        value={targetTempC}
                        onChange={(e) => setTargetTempC(e.target.value)}
                        dir="ltr"
                        className="theme-input w-20 rounded-xl px-2.5 py-1 font-mono"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* 4. Equipment & 9-Model Pricing */}
              <div className="lightable-card rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-extrabold">
                  {t('4. Equipment Specs & 9-Model Freight Pricing (Zero Platform Markup)', '4. مواصفات الشاحنة والتسعير بـ 9 نماذج (عمولة 0%)')}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="sm:col-span-2 space-y-1">
                    <span className="font-semibold block">{t('Required Truck Type', 'نوع الشاحنة المطلوب')}</span>
                    <EquipmentSelect value={equipmentType} onChange={setEquipmentType} locale={locale} />
                  </div>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Weight / Truck (MT)', 'الوزن / شاحنة (طن)')}</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      value={weightMt}
                      onChange={(e) => setWeightMt(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Pallets / Truck', 'عدد الطبالي / شاحنة')}</span>
                    <input
                      type="number"
                      min="1"
                      value={palletCount}
                      onChange={(e) => setPalletCount(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">{t('Volume (CBM)', 'الحجم (متر مكعب)')}</span>
                    <input
                      type="number"
                      min="1"
                      value={volumeCbm}
                      onChange={(e) => setVolumeCbm(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="font-semibold block">{t('Freight Pricing Model', 'نموذج التسعير (9 نماذج)')}</span>
                    <select
                      value={pricingMode}
                      onChange={(e) => setPricingMode(e.target.value as TruckPricingMode)}
                      className="theme-input w-full rounded-xl px-3 py-2"
                    >
                      {PRICING_MODE_OPTIONS.map((pm) => (
                        <option key={pm} value={pm}>
                          {t(TRUCK_PRICING_MODE_LABELS[pm].en, TRUCK_PRICING_MODE_LABELS[pm].ar)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">
                      {pricingMode === 'PER_LOAD' ||
                      pricingMode === 'CORRIDOR_TRIP' ||
                      pricingMode === 'NEGOTIABLE_QUOTE'
                        ? t(`Budget / Truck (${currencySpec.symbolEn})`, `الميزانية / شاحنة (${currencySpec.symbolAr})`)
                        : t(`Unit Rate (${currencySpec.symbolEn})`, `سعر الوحدة (${currencySpec.symbolAr})`)}
                    </span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={
                        pricingMode === 'PER_LOAD' ||
                        pricingMode === 'CORRIDOR_TRIP' ||
                        pricingMode === 'NEGOTIABLE_QUOTE'
                          ? flatRateDisplay
                          : unitRateDisplay
                      }
                      onChange={(e) =>
                        pricingMode === 'PER_LOAD' ||
                        pricingMode === 'CORRIDOR_TRIP' ||
                        pricingMode === 'NEGOTIABLE_QUOTE'
                          ? setFlatRateDisplay(e.target.value)
                          : setUnitRateDisplay(e.target.value)
                      }
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 font-mono font-bold"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
                  <div className="text-xs space-y-0.5">
                    <div>
                      {t('Per-Truck Estimate:', 'تقدير الشاحنة:')}{' '}
                      <strong className="font-mono text-amber-400">
                        {formatMoney(perTruckQuote.totalUsdCents)}
                      </strong>{' '}
                      <span className="theme-muted">
                        ({isAr ? perTruckQuote.breakdownAr : perTruckQuote.breakdownEn})
                      </span>
                    </div>
                    <div>
                      {t(`Convoy (${convoyCountNum} trucks) Total:`, `إجمالي القافلة (${convoyCountNum} شاحنات):`)}{' '}
                      <strong className="font-mono text-sky-400">
                        {formatMoney(convoyTotalCents)}
                      </strong>{' '}
                      <span className="text-emerald-400 font-bold">
                        · {t('Platform Fee: $0 (0%)', 'عمولة المنصة: $0 (0%)')}
                      </span>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-6 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 font-extrabold text-xs cursor-pointer inline-flex items-center gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {submitting
                        ? t('Publishing Convoy...', 'جاري نشر القافلة...')
                        : t('Publish Humanitarian Convoy ($0 Fee)', 'نشر القافلة الإغاثية (عمولة 0%)')}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Smart Vetted Fleet Matching Preview */}
            <div className="lg:col-span-4 space-y-4">
              <div className="lightable-card rounded-2xl p-5 space-y-3 border border-sky-500/30">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold flex items-center gap-2">
                    <Truck className="w-4 h-4 text-sky-400" />
                    <span>{t('Live Smart Fleet Match', 'مطابقة الشاحنات الموثقة حياً')}</span>
                  </h3>
                  <span className="text-[11px] font-mono text-emerald-400 font-bold">
                    {matchedFleet.filter((m) => m.match.compatible).length} {t('ready', 'متوافقة')}
                  </span>
                </div>
                <p className="text-[11px] theme-muted">
                  {t(
                    'Transparent zero-markup carrier rates ranked by payload, cold-chain compliance & corridor tariff.',
                    'أسعار الناقلين الشفافة بدون هامش منصة، مرتبة حسب الحمولة ومطابقة التبريد وتعرفة الممر.'
                  )}
                </p>

                <div className="space-y-2.5 max-h-[540px] overflow-y-auto pe-1">
                  {matchedFleet.slice(0, 8).map(({ truck, match }) => {
                    const selected = selectedLeadTruckId === truck.id;
                    return (
                      <div
                        key={truck.id}
                        className={`rounded-xl p-3 border text-xs space-y-1.5 transition-colors ${
                          selected
                            ? 'border-sky-500 bg-sky-500/15'
                            : match.compatible
                              ? 'theme-surface border-[var(--border-subtle)]'
                              : 'theme-surface border-rose-500/30 opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-mono font-extrabold">{truck.plate}</div>
                          <span
                            className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-bold ${
                              match.compatible
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-rose-500/15 text-rose-400'
                            }`}
                          >
                            {match.matchScore}% {match.compatible ? t('Match', 'متوافق') : t('Check', 'تحقق')}
                          </span>
                        </div>
                        <div className="theme-muted text-[11px]">
                          {truck.model} · {truck.type}
                          {truck.has_reefer_unit && ' · Reefer'}
                        </div>
                        <div className="flex items-baseline justify-between pt-1">
                          <span className="font-mono font-extrabold text-amber-400">
                            {formatMoney(match.estimatedTotalUsdCents)}
                          </span>
                          <span className="text-[10px] theme-muted font-mono">
                            {convoyCountNum > 1
                              ? `${convoyCountNum}x = ${formatMoney(match.estimatedTotalUsdCents * convoyCountNum)}`
                              : match.appliedMode}
                          </span>
                        </div>
                        <div className="text-[10px] theme-muted">
                          {isAr ? match.breakdownAr : match.breakdownEn}
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedLeadTruckId(selected ? '' : truck.id)}
                          className={`w-full mt-1 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                            selected
                              ? 'bg-sky-500 text-slate-950'
                              : 'border border-sky-500/40 text-sky-400 hover:bg-sky-500/10'
                          }`}
                        >
                          {selected
                            ? t('Selected as Lead Truck ✓', 'مختارة كشاحنة قائدة ✓')
                            : t('Select Lead Truck', 'اختيار كشاحنة قائدة')}
                        </button>
                      </div>
                    );
                  })}
                  {matchedFleet.length === 0 && (
                    <div className="text-xs theme-muted py-6 text-center">
                      {t('No trucks currently match the selected filters.', 'لا توجد شاحنات مطابقة حالياً.')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </form>
        )}

        {/* TAB 3: FLEET MATCH */}
        {activeTab === 'FLEET_MATCH' && (
          <section className="space-y-4">
            <div className="lightable-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-extrabold text-sm">
                  {t('Vetted Humanitarian-Ready Fleet Matcher', 'محرك مطابقة الشاحنات الموثقة للقوافل الإنسانية')}
                </div>
                <div className="theme-muted">
                  {t(
                    `Evaluating ${trucks.length} fleet units for ${originHubCode} → ${destHubCode} (${estimatedDistanceKm} km) · ${convoyCountNum} truck convoy · 0% platform markup.`,
                    `تقييم ${trucks.length} شاحنة لمسار ${originHubCode} ← ${destHubCode} (${estimatedDistanceKm} كم) · قافلة ${convoyCountNum} شاحنة · عمولة 0%.`
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={matcherReeferOnly}
                    onChange={(e) => setMatcherReeferOnly(e.target.checked)}
                  />
                  <span>{t('Cold-Chain Reefer Only', 'برادات تبريد فقط')}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={matcherGccOnly}
                    onChange={(e) => setMatcherGccOnly(e.target.checked)}
                  />
                  <span>{t('Cross-Border GCC Cleared', 'مصرحة للعبور الخليجي')}</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {matchedFleet.map(({ truck, match }) => {
                const primaryPrice = formatTruckPrimaryPrice(truck, formatMoney, isAr);
                return (
                  <div key={truck.id} className="lightable-card rounded-2xl p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono font-extrabold text-sm">{truck.plate}</div>
                        <div className="text-xs theme-muted">
                          {truck.model} · {truck.type}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-1 rounded-lg font-mono text-[11px] font-bold ${
                          match.compatible
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-rose-500/15 text-rose-400'
                        }`}
                      >
                        {match.matchScore}%
                      </span>
                    </div>
                    <div className="rounded-xl border theme-surface p-3 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="theme-muted">{t('Carrier Base Rate', 'تسعيرة الناقل')}</span>
                        <span className="font-mono font-bold">{primaryPrice.headline}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="theme-muted">{t('Matched Estimate (0% Fee)', 'التكلفة المقدرة (عمولة 0%)')}</span>
                        <span className="font-mono font-extrabold text-amber-400">
                          {formatMoney(match.estimatedTotalUsdCents)}
                        </span>
                      </div>
                      <div className="text-[11px] theme-muted">
                        {isAr ? match.breakdownAr : match.breakdownEn}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      {truck.has_reefer_unit && (
                        <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 font-bold">
                          Cold-Chain Reefer
                        </span>
                      )}
                      {truck.gcc_cross_border_approved && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 font-bold">
                          GCC Border Cleared
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 font-bold">
                        {truck.status}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 4: COMPLIANCE & DONOR AUDIT */}
        {activeTab === 'COMPLIANCE_AUDIT' && (
          <section className="lightable-card rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-extrabold">
                {t('Donor Audit Trail, Tax Exemptions & Official Sanad / ePOD Bundles', 'سجل تدقيق المانحين والإعفاءات وحزم السندات و ePOD')}
              </h2>
              <p className="text-xs theme-muted mt-1">
                {t(
                  'Every humanitarian convoy retains its customs exemption reference, deconfliction status, official road/border vouchers (سند), Delivery Note, ePOD, and Signed Waybill for donor compliance.',
                  'تحتفظ كل قافلة إغاثية بمرجع الإعفاء الجمركي وحالة تصريح الممر والسندات الرسمية وبوليصة التسليم و ePOD لتقارير المانحين.'
                )}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="border-b border-[var(--border-subtle)] theme-muted">
                  <tr>
                    <th className="py-2.5 pe-3 text-start">{t('Ref / Donor', 'المرجع / المانح')}</th>
                    <th className="py-2.5 pe-3 text-start">{t('Cluster', 'القطاع')}</th>
                    <th className="py-2.5 pe-3 text-start">{t('Exemption & Permit', 'الإعفاء والتصريح')}</th>
                    <th className="py-2.5 pe-3 text-start">{t('Sanad Vouchers', 'السندات الرسمية')}</th>
                    <th className="py-2.5 pe-3 text-start">{t('Proof Bundle', 'حزمة الإثبات')}</th>
                    <th className="py-2.5 text-end">{t('Audit Action', 'إجراء التدقيق')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {humanitarianShipments.map((sh) => {
                    const h = sh.humanitarian || sh.pricingProfile?.humanitarian;
                    const vouchersCount = sh.officialVouchers?.length || 0;
                    const complete = Boolean(sh.proofBundle?.isComplete);
                    return (
                      <tr key={sh.id}>
                        <td className="py-3 pe-3">
                          <div className="font-mono font-bold text-sky-400">{sh.ref}</div>
                          <div className="theme-muted">
                            {h?.donor_code || 'UN/NGO'} {h?.lta_po_number ? `· ${h.lta_po_number}` : ''}
                          </div>
                        </td>
                        <td className="py-3 pe-3 font-mono">
                          {h ? HUMANITARIAN_CLUSTER_LABELS[h.cluster].badge : 'RELIEF'}
                        </td>
                        <td className="py-3 pe-3">
                          <div className="font-mono">{h?.exemption_certificate_ref || '—'}</div>
                          <div className="text-[11px] theme-muted">
                            {h
                              ? t(
                                  HUMANITARIAN_CLEARANCE_LABELS[h.deconfliction_status].en,
                                  HUMANITARIAN_CLEARANCE_LABELS[h.deconfliction_status].ar
                                )
                              : '—'}
                          </div>
                        </td>
                        <td className="py-3 pe-3 font-mono">{vouchersCount}</td>
                        <td className="py-3 pe-3">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${
                              complete
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-amber-500/15 text-amber-400'
                            }`}
                          >
                            {complete ? t('Complete (3/3)', 'مكتملة (3/3)') : t('In Progress', 'قيد الاستكمال')}
                          </span>
                        </td>
                        <td className="py-3 text-end">
                          <button
                            type="button"
                            onClick={() => setExpenseModalShipment(sh)}
                            className="px-3 py-1 rounded-lg border border-sky-500/40 text-sky-400 hover:bg-sky-500/10 font-bold cursor-pointer"
                          >
                            {t('Open Audit Bundle', 'فتح حزمة التدقيق')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {expenseModalShipment && (
        <ShipmentExpensesAndProofModal
          shipment={expenseModalShipment}
          mode="SHIPPER"
          onClose={() => setExpenseModalShipment(null)}
          onUpdated={() => void loadWorkspace()}
        />
      )}
    </PortalSidebarShell>
  );
}
