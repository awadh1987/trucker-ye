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
  ClipboardCheck,
  Copy,
  FileText,
  Fuel,
  Gavel,
  Lock,
  Navigation,
  Package,
  Radar,
  RefreshCw,
  Scale,
  ShieldCheck,
  Truck,
  Upload,
  UserPlus,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  calculateEscrowSplit,
  type DirectTruckRentalRecord,
  type PostedJournalEntry,
  type ShipmentSummary,
  type TruckAvailabilityStatus,
  type TruckComplianceItem,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { OnboardingChecklistBanner } from './OnboardingChecklistBanner';
import { OperationCommunicationHub } from './OperationCommunicationHub';
import { WhatsApp2FAModal } from './WhatsApp2FAModal';
import { HubSearchCombobox } from './HubSearchCombobox';
import { EquipmentSelect } from './EquipmentSelect';
import { PortalSidebarShell } from './PortalSidebarShell';
import { BrandedDocumentStudioModal } from './BrandedDocumentStudioModal';
import { PaymentLifecycleModal } from './PaymentLifecycleModal';
import { ExcelImportModal } from './ExcelImportExportPanel';
import { UsersAndItemsGovernancePanel } from './UsersAndItemsGovernancePanel';
import { LiveControlTowerPanel } from './LiveControlTowerPanel';
import { AiWorkflowsStudioPanel } from './AiWorkflowsStudioPanel';
import { WmsLoadBuilderPanel } from './WmsLoadBuilderPanel';
import { AccountingEscrowLedgerPanel } from './AccountingEscrowLedgerPanel';

type CarrierTab = 'FLEET' | 'LOADS' | 'TRIPS' | 'CONTROL_TOWER' | 'WMS_LOAD' | 'AI_OPS' | 'EARNINGS' | 'RECORDS';

interface PendingPayoutAction {
  kind: 'FUEL_ADVANCE' | 'SETTLEMENT';
  shipment: ShipmentSummary;
  advancePct: number;
  quickpayElected: boolean;
}

const AVAILABILITY_OPTIONS: { value: TruckAvailabilityStatus; en: string; ar: string }[] = [
  { value: 'AVAILABLE_NOW', en: 'Available Now', ar: 'متاح للنقل الآن' },
  { value: 'AVAILABLE_SOON', en: 'Available Soon', ar: 'متاح قريباً' },
  { value: 'EN_ROUTE_LOADED', en: 'En Route (Loaded)', ar: 'في الطريق (محمّل)' },
  { value: 'NOT_AVAILABLE', en: 'Not Available', ar: 'غير متاح' },
  { value: 'MAINTENANCE', en: 'Maintenance / Inspection', ar: 'صيانة / فحص' },
];

export function CarrierOperationsConsole() {
  const {
    t,
    locale,
    currency,
    currencySpec,
    formatMoney,
    toUsdCents,
    authFetch,
    user,
    switchActiveRole,
    feeSchedule,
  } = useTrucker();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<CarrierTab>('FLEET');
  const [fleet, setFleet] = useState<TruckUnitSummary[]>([]);
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [rentals, setRentals] = useState<DirectTruckRentalRecord[]>([]);
  const [journals, setJournals] = useState<PostedJournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [chatShipmentId, setChatShipmentId] = useState('');
  const [docModalOpId, setDocModalOpId] = useState<string | null>(null);
  const [paymentModalOp, setPaymentModalOp] = useState<{ id: string; ref?: string } | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Fleet registration drawer toggle & form
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [drv, setDrv] = useState({
    nameAr: '',
    nameEn: '',
    phone: '+967',
    license: '',
    idNo: '',
    gcc: true,
  });
  const [trk, setTrk] = useState({
    plate: '',
    country: 'YE',
    type: 'FLATBED_12M',
    model: '',
    payload: '30000',
    daily: '450',
    perKm: '2.20',
  });

  // Load bidding drafts per shipment
  const [bidRateDrafts, setBidRateDrafts] = useState<Record<string, string>>({});
  const [bidTruckDrafts, setBidTruckDrafts] = useState<Record<string, string>>({});
  const [bidHoursDrafts, setBidHoursDrafts] = useState<Record<string, string>>({});
  const [rentalCounterDrafts, setRentalCounterDrafts] = useState<Record<string, string>>({});

  // Earnings & Payout controls per shipment
  const [fuelPctByShipment, setFuelPctByShipment] = useState<Record<string, number>>({});
  const [quickpayByShipment, setQuickpayByShipment] = useState<Record<string, boolean>>({});
  const [pendingPayout, setPendingPayout] = useState<PendingPayoutAction | null>(null);

  const isHybridDualClient = Boolean(
    user &&
      (user.tenant_type === 'HYBRID' ||
        (user.available_roles?.includes('CARRIER') &&
          (user.available_roles?.includes('SHIPPER') || user.available_roles?.includes('BROKER'))))
  );

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [fRes, sRes, rRes, jRes] = await Promise.all([
        authFetch('/v2/fleet/registered-units'),
        authFetch('/v2/shipments/live'),
        authFetch('/v2/fleet/rentals'),
        authFetch('/v2/accounting/journals'),
      ]);
      if (fRes.ok) {
        const d = await fRes.json();
        if (Array.isArray(d)) setFleet(d);
      }
      if (sRes.ok) {
        const d = await sRes.json();
        if (Array.isArray(d)) setShipments(d);
      }
      if (rRes.ok) {
        const d = await rRes.json();
        if (Array.isArray(d)) setRentals(d);
      }
      if (jRes.ok) {
        const d = await jRes.json();
        if (Array.isArray(d)) setJournals(d);
      }
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Could not load carrier operations data.', 'تعذر تحميل بيانات بوابة الناقل.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, t]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const openLoads = useMemo(
    () => shipments.filter((s) => ['PUBLISHED', 'BIDDING'].includes(s.status)),
    [shipments]
  );

  const activeTrips = useMemo(
    () =>
      shipments.filter((s) =>
        [
          'ASSIGNED',
          'ESCROW_FUNDED',
          'AT_PICKUP',
          'IN_TRANSIT',
          'AT_BORDER',
          'AT_DELIVERY',
          'DELIVERED',
          'SETTLED',
        ].includes(s.status)
      ),
    [shipments]
  );

  const pendingRentals = useMemo(
    () => rentals.filter((r) => r.status === 'PENDING_CARRIER' || r.status === 'COUNTERED'),
    [rentals]
  );

  const earningsTotals = useMemo(() => {
    let gross = 0;
    let commission = 0;
    let advances = 0;
    let netRemaining = 0;
    activeTrips.forEach((sh) => {
      const split = calculateEscrowSplit({
        grossAmountCents: sh.rate,
        platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
        fuelAdvanceCents: sh.fuelAdvanceCents || 0,
        quickpayElected: Boolean(sh.quickpayElected),
        quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
      });
      gross += split.grossAmountCents;
      commission += split.platformCommissionCents;
      advances += split.fuelAdvanceCents;
      netRemaining += split.netCarrierSettlementCents;
    });
    return { gross, commission, advances, netRemaining };
  }, [activeTrips, feeSchedule]);

  const handleUpdateTruck = async (
    truck: TruckUnitSummary,
    patch: {
      status?: string;
      hub_code?: string;
      compliance_items?: TruckComplianceItem[];
    }
  ) => {
    setBusyId(truck.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Could not update truck.', 'تعذر تحديث الشاحنة.') });
        return;
      }
      setFleet((prev) => prev.map((u) => (u.id === truck.id ? data : u)));
      setFeedback({
        kind: 'ok',
        text: t(
          `Updated ${truck.plate} live status (${data.status}) & compliance broadcast.`,
          `تم تحديث حالة الشاحنة ${truck.plate} (${data.status}) وبيانات الجاهزية.`
        ),
      });
    } catch {
      setFeedback({ kind: 'err', text: t('Network error updating truck unit.', 'خطأ في الاتصال أثناء تحديث الشاحنة.') });
    } finally {
      setBusyId('');
    }
  };

  const handleRegisterUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('register');
    setFeedback(null);
    try {
      const res = await authFetch('/v2/fleet/register-driver-and-truck', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_name_ar: drv.nameAr || drv.nameEn,
          driver_name_en: drv.nameEn || drv.nameAr,
          phone_e164: drv.phone,
          license_number: drv.license,
          national_id_or_passport: drv.idNo,
          gcc_cross_border_approved: drv.gcc,
          plate_country_iso2: trk.country,
          plate_number: trk.plate,
          truck_type: trk.type,
          make_model: trk.model || 'Heavy Commercial Truck',
          payload_capacity_kg: parseInt(trk.payload || '30000', 10),
          daily_rental_rate_usd: parseFloat(trk.daily || '450'),
          per_km_rate_usd: parseFloat(trk.perKm || '2.20'),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Registration failed.', 'فشل تسجيل الشاحنة.') });
        return;
      }
      setFleet((prev) => [data, ...prev]);
      setShowRegisterForm(false);
      setTrk({ ...trk, plate: '', model: '' });
      setDrv({ ...drv, nameAr: '', nameEn: '', license: '', idNo: '' });
      setFeedback({
        kind: 'ok',
        text: t(
          `Driver & truck ${data.plate} registered and live on the corridor marketplace.`,
          `تم تسجيل السائق والشاحنة ${data.plate} ونشرهما مباشرة في السوق.`
        ),
      });
    } catch {
      setFeedback({ kind: 'err', text: t('Network error registering unit.', 'خطأ أثناء التسجيل.') });
    } finally {
      setBusyId('');
    }
  };

  const handleRespondRental = async (
    rental: DirectTruckRentalRecord,
    decision: 'ACCEPT' | 'COUNTER' | 'DECLINE'
  ) => {
    setBusyId(rental.id);
    setFeedback(null);
    try {
      const counterInput = Number(rentalCounterDrafts[rental.id] || '');
      const counterDailyCents =
        decision === 'COUNTER' && Number.isFinite(counterInput) && counterInput > 0
          ? toUsdCents(counterInput, currency)
          : undefined;
      if (decision === 'COUNTER' && !counterDailyCents) {
        setFeedback({
          kind: 'err',
          text: t('Enter a valid daily counter rate first.', 'أدخل أجرة يومية مقابلة أولاً.'),
        });
        setBusyId('');
        return;
      }

      const res = await authFetch(`/v2/fleet/rentals/${encodeURIComponent(rental.id)}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          counter_daily_rate_cents: counterDailyCents,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Could not respond to rental.', 'تعذر الرد على الطلب.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text:
          decision === 'ACCEPT'
            ? t(
                `Direct rental ${rental.referenceCode} accepted! Active shipment ${data.linked_shipment?.ref || ''} created for dispatch.`,
                `تم قبول طلب التأجير المباشر ${rental.referenceCode} وإنشاء الرحلة النشطة ${data.linked_shipment?.ref || ''}!`
              )
            : decision === 'COUNTER'
              ? t('Counter daily rate sent to shipper.', 'تم إرسال السعر اليومي المقابل للشاحن.')
              : t('Rental tender declined.', 'تم رفض طلب التأجير.'),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error responding to rental.', 'خطأ أثناء الرد على طلب التأجير.') });
    } finally {
      setBusyId('');
    }
  };

  const handleBidOrBook = async (sh: ShipmentSummary, instantBook: boolean) => {
    setBusyId(sh.id);
    setFeedback(null);
    try {
      const rawDraft = Number(bidRateDrafts[sh.id] || '');
      const offeredRateCents =
        !instantBook && Number.isFinite(rawDraft) && rawDraft > 0
          ? toUsdCents(rawDraft, currency)
          : sh.rate;
      const truckId = bidTruckDrafts[sh.id] || fleet[0]?.id || '';
      const transitHours = Number(bidHoursDrafts[sh.id] || '12') || 12;

      const res = await authFetch(`/v2/shipments/${encodeURIComponent(sh.id)}/bids`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offered_rate_cents: offeredRateCents,
          truck_id: truckId,
          transit_hours_estimate: transitHours,
          instant_book: instantBook,
          notes: instantBook
            ? 'Instant-booked at managed rate via Carrier Portal.'
            : 'Competitive corridor bid with GPS-tracked unit.',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Could not submit bid.', 'تعذر إرسال العرض.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: instantBook
          ? t(
              `Load ${sh.ref} instant-booked and assigned to your fleet!`,
              `تم حجز الشحنة ${sh.ref} فوراً وإسنادها لأسطولك!`
            )
          : t(
              `Bid submitted on ${sh.ref} at ${formatMoney(offeredRateCents)}.`,
              `تم تقديم عرضك على الشحنة ${sh.ref} بمبلغ ${formatMoney(offeredRateCents)}.`
            ),
      });
      if (instantBook) setActiveTab('TRIPS');
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error submitting bid.', 'خطأ في الاتصال أثناء تقديم العرض.') });
    } finally {
      setBusyId('');
    }
  };

  const handleAdvanceTrip = async (sh: ShipmentSummary, nextStatus: string) => {
    setBusyId(sh.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(sh.id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ next_status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data?.detail || t('Stage transition failed.', 'تعذر تحديث المرحلة.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(`Trip ${sh.ref} advanced to ${nextStatus}.`, `تم تحديث مرحلة الرحلة ${sh.ref} إلى ${nextStatus}.`),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error advancing trip.', 'خطأ في الاتصال أثناء تحديث الرحلة.') });
    } finally {
      setBusyId('');
    }
  };

  const initiateProtectedPayout = (action: PendingPayoutAction) => {
    if (!user) {
      setFeedback({
        kind: 'err',
        text: t(
          'Sign in to your Carrier or HYBRID account (e.g. ops@alsaeed-freight.ye) to authorize WhatsApp 2FA fuel advances and settlements.',
          'سجل الدخول بحساب الناقل أو الحساب الهجين (مثل ops@alsaeed-freight.ye) لتفويض سلف الوقود والتسويات عبر التحقق الثنائي.'
        ),
      });
      return;
    }
    setPendingPayout(action);
  };

  const executeVerifiedPayout = async (actionToken?: string) => {
    if (!pendingPayout) return;
    const { kind, shipment, advancePct, quickpayElected } = pendingPayout;
    setPendingPayout(null);

    if (!actionToken) {
      setFeedback({
        kind: 'err',
        text: t('WhatsApp 2FA verification token missing.', 'رمز التحقق الثنائي مفقود.'),
      });
      return;
    }

    setBusyId(shipment.id);
    setFeedback(null);
    try {
      const endpoint =
        kind === 'FUEL_ADVANCE' ? '/v2/accounting/fuel-advance' : '/v2/accounting/settlement';
      const body =
        kind === 'FUEL_ADVANCE'
          ? {
              shipment_id: shipment.id,
              advance_percent: advancePct,
              action_verification_token: actionToken,
            }
          : {
              shipment_id: shipment.id,
              quickpay_elected: quickpayElected,
              action_verification_token: actionToken,
            };

      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: data?.detail || t('Could not complete financial disbursement.', 'تعذر تنفيذ العملية المالية.'),
        });
        return;
      }

      setFeedback({
        kind: 'ok',
        text:
          kind === 'FUEL_ADVANCE'
            ? t(
                `Disbursed ${advancePct}% fuel advance (${formatMoney(data.advance_cents)}) · Balanced GAAP Journal ${data.journal_entry?.entryNumber || ''} posted.`,
                `تم صرف سلفة وقود بنسبة ${advancePct}% (${formatMoney(data.advance_cents)}) وترحيل القيد المتوازن ${data.journal_entry?.entryNumber || ''}.`
              )
            : t(
                `Settlement posted (${quickpayElected ? '48h QuickPay' : 'Standard'}) · Net Carrier Payout ${formatMoney(data.split?.netCarrierSettlementCents || 0)} · Journal ${data.journal_entry?.entryNumber || ''} balanced.`,
                `تم ترحيل التسوية (${quickpayElected ? 'سداد سريع 48 ساعة' : 'تسوية قياسية'}) بمبلغ صافي ${formatMoney(data.split?.netCarrierSettlementCents || 0)} وبقيد متوازن.`
              ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error executing payout.', 'خطأ أثناء تنفيذ الصرف المالي.'),
      });
    } finally {
      setBusyId('');
    }
  };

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

  const handleSwitchToShipperPortal = async () => {
    await switchActiveRole('SHIPPER');
    router.push('/shipper-portal');
  };

  return (
    <PortalSidebarShell
      portalId="truck-portal"
      portalTitle={t('Trucker & Fleet Portal', 'بوابة الناقل والأسطول')}
      portalSubtitle={user?.tenant_slug ? `/${user.tenant_slug}/fleet` : '/truck-portal'}
      portalIcon={<Truck className="w-4 h-4" />}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as CarrierTab)}
      navItems={[
        {
          id: 'FLEET',
          label: t('Fleet & Compliance', 'الأسطول والتوفر'),
          icon: <Truck className="w-4 h-4" />,
          badge: fleet.length,
        },
        {
          id: 'LOADS',
          label: t('Loads & Rentals', 'الشحنات والتأجير'),
          icon: <Gavel className="w-4 h-4" />,
          badge: openLoads.length + pendingRentals.length,
        },
        {
          id: 'TRIPS',
          label: t('Active Trips', 'الرحلات النشطة'),
          icon: <Navigation className="w-4 h-4" />,
          badge: activeTrips.length,
        },
        {
          id: 'CONTROL_TOWER',
          label: t('GPS Control Tower', 'برج المراقبة GPS'),
          icon: <Radar className="w-4 h-4" />,
          badge: activeTrips.length,
        },
        {
          id: 'WMS_LOAD',
          label: t('3D Load & Axle Plan', 'تخطيط التحميل 3D'),
          icon: <Boxes className="w-4 h-4" />,
        },
        {
          id: 'AI_OPS',
          label: t('AI Ops (Atlas/Mercury)', 'العمليات الذكية'),
          icon: <Bot className="w-4 h-4" />,
        },
        {
          id: 'EARNINGS',
          label: t('Earnings & QuickPay', 'الأرباح و QuickPay'),
          icon: <Wallet className="w-4 h-4" />,
        },
        {
          id: 'RECORDS',
          label: t('Docs, Payments & Fleet Excel', 'المستندات والمدفوعات وإكسل الأسطول'),
          icon: <FileText className="w-4 h-4" />,
        },
      ]}
      headerActions={
        <>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 font-bold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Import Fleet', 'استيراد أسطول')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('FLEET');
              setShowRegisterForm((v) => !v);
            }}
            className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Add Truck', 'إضافة شاحنة')}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            aria-label={t('Refresh fleet workspace', 'تحديث بوابة الأسطول')}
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
        <div className="lightable-card rounded-2xl p-4 border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-amber-500 flex items-center gap-1.5">
              <ArrowLeftRight className="w-4 h-4 shrink-0" />
              <span>
                {t(
                  'HYBRID DUAL-CLIENT ACCOUNT · Acting as Carrier-Client of Shippers & Brokers',
                  'حساب هجين ثنائي الدور · تعمل حالياً كناقل (عميل للشاحنين والوسطاء)'
                )}
              </span>
            </div>
            <p className="theme-muted">
              {t(
                `${fleet.length} fleet units tracked · ${openLoads.length} open loads & ${pendingRentals.length} direct rental tenders ready for carrier response.`,
                `${fleet.length} شاحنات مسجلة · ${openLoads.length} شحنات مفتوحة و ${pendingRentals.length} طلبات تأجير مباشر جاهزة للرد.`
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSwitchToShipperPortal()}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Package className="w-4 h-4 shrink-0" />
            <span>{t('Switch to Shipper / Trader Portal', 'التبديل لبوابة الشاحن والتاجر')}</span>
          </button>
        </div>
      )}

      {/* Header & KPI Bar */}
      <section className="lightable-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-mono font-bold text-emerald-500">
              {t('CARRIER-AS-CLIENT WORKSPACE', 'بوابة الناقل والأسطول (عميل للشاحنين والوسطاء)')} ·{' '}
              {user?.tenant_slug ? `/${user.tenant_slug}/fleet` : '/truck-portal'}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold">
              {t('Trucker, Fleet & Dispatch Portal', 'بوابة الشاحنات والأسطول والتشغيل')}
            </h1>
            <p className="text-xs sm:text-sm theme-muted max-w-2xl">
              {t(
                'Broadcast live truck availability & compliance, bid or instant-book corridor loads, accept direct shipper rentals, advance GPS checkpoints, and draw 2FA-verified 40% fuel advances & 48h QuickPay.',
                'بث توفر الشاحنات والامتثال حياً، قدّم عروضك أو احجز الشحنات فوراً، اقبل طلبات التأجير المباشر، حدّث مراحل الرحلة، واطلب سلف الوقود 40% والسداد السريع بتحقق واتساب ثنائي.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setActiveTab('FLEET');
                setShowRegisterForm((v) => !v);
              }}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>{t('Register Driver & Truck', 'تسجيل سائق وشاحنة')}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadWorkspace()}
              aria-label={t('Refresh fleet workspace', 'تحديث بوابة الأسطول')}
              className="p-2.5 rounded-xl border theme-surface hover:border-amber-500/60 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 4-Metric Operational Strip */}
        <div className="pt-4 border-t border-[var(--border-subtle)] grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="theme-muted">{t('Registered Fleet Units', 'الشاحنات المسجلة')}</div>
            <div className="text-xl font-extrabold font-mono tabular-nums mt-0.5">
              {fleet.length}{' '}
              <span className="text-xs text-emerald-500">
                ({fleet.filter((u) => u.status === 'AVAILABLE_NOW').length}{' '}
                {t('avail', 'متاح')})
              </span>
            </div>
          </div>
          <div>
            <div className="theme-muted">{t('Direct Rental Tenders', 'طلبات التأجير المباشر')}</div>
            <div className="text-xl font-extrabold font-mono text-amber-500 tabular-nums mt-0.5">
              {pendingRentals.length}
            </div>
          </div>
          <div>
            <div className="theme-muted">{t('Active Dispatched Trips', 'الرحلات قيد التشغيل')}</div>
            <div className="text-xl font-extrabold font-mono tabular-nums mt-0.5">
              {activeTrips.length}
            </div>
          </div>
          <div>
            <div className="theme-muted">{t('Net Carrier Settlements', 'صافي تسويات الناقل')}</div>
            <div className="text-xl font-extrabold font-mono text-emerald-500 tabular-nums mt-0.5">
              {formatMoney(earningsTotals.netRemaining)}
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            feedback.kind === 'ok'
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

      {/* TAB 1: FLEET ROSTER, LIVE AVAILABILITY & COMPLIANCE CHECKLIST */}
      {activeTab === 'FLEET' && (
        <section className="space-y-5">
          {showRegisterForm && (
            <form
              onSubmit={handleRegisterUnit}
              className="lightable-card rounded-2xl p-6 border-amber-500/50 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-amber-500" />
                  <span>{t('Register New Driver & Commercial Truck', 'تسجيل سائق وشاحنة تجارية جديدة')}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setShowRegisterForm(false)}
                  className="text-xs theme-muted hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {t('Close', 'إغلاق')}
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <input
                  required
                  placeholder={t('Driver Name (Arabic)*', 'اسم السائق (عربي)*')}
                  value={drv.nameAr}
                  onChange={(e) => setDrv({ ...drv, nameAr: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2"
                />
                <input
                  placeholder={t('Driver Name (English)', 'اسم السائق (إنجليزي)')}
                  value={drv.nameEn}
                  onChange={(e) => setDrv({ ...drv, nameEn: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2"
                />
                <input
                  required
                  placeholder="+967771234567"
                  value={drv.phone}
                  onChange={(e) => setDrv({ ...drv, phone: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2 font-mono"
                  dir="ltr"
                />
                <input
                  required
                  placeholder={t('Commercial License No.*', 'رقم الرخصة التجارية*')}
                  value={drv.license}
                  onChange={(e) => setDrv({ ...drv, license: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2 font-mono"
                  dir="ltr"
                />
                <input
                  required
                  placeholder="YE-ADE-99210 *"
                  value={trk.plate}
                  onChange={(e) => setTrk({ ...trk, plate: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2 font-mono"
                  dir="ltr"
                />
                <div className="min-w-0">
                  <EquipmentSelect
                    value={trk.type}
                    onChange={(code) => setTrk({ ...trk, type: code })}
                    locale={locale}
                    compact
                  />
                </div>
                <input
                  placeholder={t('Truck Make / Model', 'الماركة والموديل')}
                  value={trk.model}
                  onChange={(e) => setTrk({ ...trk, model: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2"
                />
                <input
                  type="number"
                  placeholder="Daily USD ($)"
                  value={trk.daily}
                  onChange={(e) => setTrk({ ...trk, daily: e.target.value })}
                  className="theme-input rounded-xl px-3 py-2 font-mono"
                  dir="ltr"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={drv.gcc}
                    onChange={(e) => setDrv({ ...drv, gcc: e.target.checked })}
                    className="accent-amber-500"
                  />
                  <span>{t('GCC / Al Wadeeah Cross-Border Visa Approved', 'تصريح عبور خليجي / منفذ الوديعة')}</span>
                </label>
                <button
                  type="submit"
                  disabled={busyId === 'register'}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  {busyId === 'register'
                    ? t('Saving Unit...', 'جاري الحفظ...')
                    : t('Save & Broadcast Live', 'حفظ ونشر في السوق')}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-4">
            {fleet.map((tr) => {
              const compliance = tr.complianceItems || [];
              const verifiedCount = compliance.filter((c) => c.verified).length;
              return (
                <article key={tr.id} className="lightable-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-amber-500" dir="ltr">
                          {tr.plate}
                        </span>
                        <span className="theme-muted">·</span>
                        <span className="font-mono">{tr.type}</span>
                        <span className="theme-muted">·</span>
                        <span className="theme-muted">
                          {t('Driver:', 'السائق:')} {tr.driver} ({tr.license})
                        </span>
                      </div>
                      <h3 className="text-base font-extrabold">{tr.model}</h3>
                      <div className="text-xs theme-muted">
                        {t(tr.city_en || 'Yemen', tr.city_ar || 'اليمن')} ·{' '}
                        {tr.trailerSpec || `${((tr.payloadKg || 30000) / 1000).toFixed(1)}t`} ·{' '}
                        <span className="font-mono text-amber-500 font-bold">
                          {formatMoney(tr.rate)}/{t('day', 'يوم')}
                        </span>
                      </div>
                    </div>

                    {/* Live Availability & Hub GPS Broadcast Controls */}
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <select
                        aria-label={t('Availability status', 'حالة التوفر')}
                        value={tr.status}
                        disabled={busyId === tr.id}
                        onChange={(e) =>
                          void handleUpdateTruck(tr, { status: e.target.value })
                        }
                        className="theme-input rounded-xl px-3 py-2 font-semibold"
                      >
                        {AVAILABILITY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {t(opt.en, opt.ar)}
                          </option>
                        ))}
                      </select>

                      <div className="min-w-[210px]">
                        <HubSearchCombobox
                          value=""
                          onChange={(code) => {
                            if (code && busyId !== tr.id) {
                              void handleUpdateTruck(tr, { hub_code: code });
                            }
                          }}
                          locale={locale}
                          compact
                          placeholderEn="Broadcast Hub GPS (104 hubs)..."
                          placeholderAr="تحديث موقع GPS (104 محور)..."
                        />
                      </div>
                    </div>
                  </div>

                  {/* Interactive Compliance & Inspection Checklist */}
                  {compliance.length > 0 && (
                    <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold flex items-center gap-1.5">
                          <ClipboardCheck className="w-3.5 h-3.5 text-emerald-500" />
                          <span>
                            {t('Compliance & Inspection Checklist', 'قائمة الامتثال والفحص الفني')}
                          </span>
                        </span>
                        <span className="font-mono text-emerald-500 tabular-nums">
                          {verifiedCount}/{compliance.length} {t('verified', 'موثق')}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {compliance.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            disabled={busyId === tr.id}
                            onClick={() => {
                              const updated = compliance.map((c) =>
                                c.key === item.key ? { ...c, verified: !c.verified } : c
                              );
                              void handleUpdateTruck(tr, { compliance_items: updated });
                            }}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              item.verified
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : 'border theme-surface theme-muted'
                            }`}
                          >
                            <CheckCircle2
                              className={`w-3.5 h-3.5 ${item.verified ? 'opacity-100' : 'opacity-35'}`}
                            />
                            <span>{t(item.labelEn, item.labelAr)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB 2: DIRECT TRUCK RENTAL INBOX & OPEN MARKETPLACE LOAD BOARD */}
      {activeTab === 'LOADS' && (
        <section className="space-y-6">
          {/* Incoming Direct Truck Rentals */}
          <div className="space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-500" />
              <span>
                {t('Direct Truck Rental Requests from Shippers', 'طلبات تأجير الشاحنات المباشرة من الشاحنين')} (
                {rentals.length})
              </span>
            </h2>

            {rentals.length === 0 ? (
              <div className="lightable-card rounded-2xl p-6 text-xs theme-muted">
                {t('No direct truck rental tenders yet.', 'لا توجد طلبات تأجير مباشرة حالياً.')}
              </div>
            ) : (
              rentals.map((r) => {
                const actionable = r.status === 'PENDING_CARRIER' || r.status === 'COUNTERED';
                return (
                  <article
                    key={r.id}
                    className="lightable-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-amber-500" dir="ltr">
                          {r.referenceCode}
                        </span>
                        <span className="theme-muted">·</span>
                        <span className="font-mono font-bold">{r.status}</span>
                        <span className="theme-muted">·</span>
                        <span>
                          {r.truckPlate} ({r.truckModel})
                        </span>
                      </div>
                      <div className="font-bold text-base">
                        {t(r.shipperNameEn, r.shipperNameAr)} · {r.originHubCode} →{' '}
                        {r.destinationHubCode} ({r.days} {t('days', 'أيام')})
                      </div>
                      {r.notes && <p className="text-xs theme-muted">{r.notes}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <div className="text-end me-2">
                        <div className="font-mono text-base font-extrabold text-emerald-500 tabular-nums">
                          {formatMoney(r.totalRateCents)}
                        </div>
                        <div className="text-[11px] font-mono theme-muted tabular-nums">
                          {formatMoney(r.dailyRateCents)}/{t('day', 'يوم')}
                        </div>
                      </div>

                      {actionable ? (
                        <>
                          <input
                            type="number"
                            step="any"
                            placeholder={t(`Daily (${currencySpec.symbolEn})`, `يومي (${currencySpec.symbolAr})`)}
                            value={rentalCounterDrafts[r.id] || ''}
                            onChange={(e) =>
                              setRentalCounterDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                            }
                            className="theme-input w-24 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                            dir="ltr"
                          />
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => void handleRespondRental(r, 'COUNTER')}
                            className="px-3 py-1.5 rounded-lg border theme-surface text-xs font-bold cursor-pointer"
                          >
                            {t('Counter', 'عرض مقابل')}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => void handleRespondRental(r, 'ACCEPT')}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
                          >
                            {t('Accept & Start Charter', 'قبول وبدء الرحلة')}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => void handleRespondRental(r, 'DECLINE')}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            {t('Decline', 'رفض')}
                          </button>
                        </>
                      ) : r.linkedShipmentId ? (
                        <Link
                          href={`/shipments/${r.linkedShipmentId}`}
                          className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1"
                        >
                          <span>{t('Open Linked Trip', 'فتح الرحلة المرتبطة')}</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link>
                      ) : null}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Open Marketplace Shipments for Bidding / Instant-Book */}
          <div className="space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Gavel className="w-5 h-5 text-amber-500" />
              <span>
                {t('Open Corridor Shipments (Bid or Instant Book)', 'الشحنات المفتوحة على الممرات (مزايدة أو حجز فوري)')}{' '}
                ({openLoads.length})
              </span>
            </h2>

            {openLoads.map((sh) => (
              <article key={sh.id} className="lightable-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-amber-500" dir="ltr">
                        {sh.ref}
                      </span>
                      <span className="theme-muted">·</span>
                      <span className="font-mono">{sh.bookingMode || 'PUBLIC_BID'}</span>
                      <span className="theme-muted">·</span>
                      <span>{sh.requiredTruckType || 'FLATBED_12M'}</span>
                      <span className="theme-muted">·</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {((sh.cargoWeightKg || 24000) / 1000).toFixed(1)}t
                      </span>
                    </div>
                    <h3 className="text-base font-bold">{t(sh.titleEn, sh.titleAr)}</h3>
                    <div className="text-xs theme-muted">
                      {t(sh.route, sh.routeAr || sh.route)} · {sh.bids} {t('bids', 'عروض')}
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="text-xs theme-muted">{t('Target Rate', 'السعر المستهدف')}</div>
                    <div className="font-mono text-lg font-extrabold text-amber-500 tabular-nums">
                      {formatMoney(sh.rate)}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2.5 text-xs">
                  <select
                    value={bidTruckDrafts[sh.id] || fleet[0]?.id || ''}
                    onChange={(e) =>
                      setBidTruckDrafts((prev) => ({ ...prev, [sh.id]: e.target.value }))
                    }
                    className="theme-input rounded-xl px-3 py-2"
                  >
                    {fleet.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.plate} · {u.type}
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    step="any"
                    placeholder={t(
                      `Bid (${currencySpec.symbolEn})`,
                      `سعر العرض (${currencySpec.symbolAr})`
                    )}
                    value={bidRateDrafts[sh.id] || ''}
                    onChange={(e) =>
                      setBidRateDrafts((prev) => ({ ...prev, [sh.id]: e.target.value }))
                    }
                    className="theme-input w-32 rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />

                  <input
                    type="number"
                    min={2}
                    max={168}
                    placeholder={t('Transit hrs', 'ساعات العبور')}
                    value={bidHoursDrafts[sh.id] || ''}
                    onChange={(e) =>
                      setBidHoursDrafts((prev) => ({ ...prev, [sh.id]: e.target.value }))
                    }
                    className="theme-input w-28 rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />

                  <button
                    type="button"
                    disabled={busyId === sh.id}
                    onClick={() => void handleBidOrBook(sh, false)}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold whitespace-nowrap cursor-pointer"
                  >
                    {t('Submit Bid', 'تقديم عرض')}
                  </button>

                  {sh.bookingMode === 'MANAGED_RATE' && (
                    <button
                      type="button"
                      disabled={busyId === sh.id}
                      onClick={() => void handleBidOrBook(sh, true)}
                      className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>{t('Instant Book', 'حجز فوري')}</span>
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* TAB 3: ACTIVE TRIPS & STAGE DISPATCH */}
      {activeTab === 'TRIPS' && (
        <section className="space-y-4">
          {activeTrips.map((sh) => {
            const nextStages: { code: string; en: string; ar: string }[] = [
              { code: 'AT_PICKUP', en: 'Pickup Check-In', ar: 'وصول للتحميل' },
              { code: 'IN_TRANSIT', en: 'In Transit', ar: 'انطلاق / في الطريق' },
              { code: 'AT_BORDER', en: 'Border Checkpoint', ar: 'نقطة منفذ' },
              { code: 'AT_DELIVERY', en: 'At Delivery', ar: 'وصول للتسليم' },
              { code: 'DELIVERED', en: 'Mark Delivered', ar: 'تم التسليم' },
            ];
            return (
              <article key={sh.id} className="lightable-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-amber-500" dir="ltr">
                        {sh.ref}
                      </span>
                      <span className="theme-muted">·</span>
                      <span className="font-mono font-bold text-emerald-500">{sh.status}</span>
                      <span className="theme-muted">·</span>
                      <span className="theme-muted">
                        {sh.assignedTruckPlate || t('Unit Assigned', 'شاحنة معينة')}
                      </span>
                    </div>
                    <h3 className="text-base font-bold">{t(sh.titleEn, sh.titleAr)}</h3>
                    <div className="text-xs theme-muted">
                      {t(sh.route, sh.routeAr || sh.route)} · {t('Escrow:', 'الضمان:')}{' '}
                      <span className="font-mono">{sh.escrowStatus || 'PENDING_FUNDING'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/shipments/${sh.id}`}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-1"
                    >
                      <span>{t('Live GPS & ePOD Studio', 'خريطة GPS واستوديو ePOD')}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => setDocModalOpId(sh.id)}
                      className="px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{t('eBOL / ePOD / Receipt', 'البوليصة / الإيصال')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentModalOp({ id: sh.id, ref: sh.ref })}
                      className="px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>{t('Payments / Close', 'المدفوعات / الإغلاق')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyTrack(sh)}
                      className="px-3 py-2 rounded-xl border theme-surface text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-amber-500" />
                      <span>
                        {copiedId === sh.id ? t('Copied', 'نُسخ') : t('Copy Track', 'نسخ التتبع')}
                      </span>
                    </button>
                  </div>
                </div>

                {sh.status !== 'SETTLED' && (
                  <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap gap-2">
                    {nextStages.map((st) => (
                      <button
                        key={st.code}
                        type="button"
                        disabled={busyId === sh.id || sh.status === st.code}
                        onClick={() => void handleAdvanceTrip(sh, st.code)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                          sh.status === st.code
                            ? 'bg-emerald-500/20 text-emerald-500 font-bold'
                            : 'border theme-surface hover:border-amber-500/60'
                        }`}
                      >
                        {t(st.en, st.ar)}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}

      {/* TAB 4: EARNINGS, 40% FUEL ADVANCE & 48H QUICKPAY (WHATSAPP 2FA PROTECTED) */}
      {activeTab === 'EARNINGS' && (
        <section className="space-y-6">
          <AccountingEscrowLedgerPanel mode="CARRIER" />
          {!user && (
            <div className="lightable-card rounded-2xl p-4 border-amber-500/40 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-500 shrink-0" />
                <span>
                  {t(
                    'Sign in to authorize 40% Fuel Advances and 48-Hour QuickPay payouts with WhatsApp 2FA.',
                    'سجل الدخول لتفويض سلف الوقود (40%) والسداد السريع خلال 48 ساعة عبر التحقق الثنائي.'
                  )}
                </span>
              </div>
              <Link
                href="/login"
                className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-extrabold whitespace-nowrap"
              >
                {t('Sign In Now', 'تسجيل الدخول')}
              </Link>
            </div>
          )}

          {/* Carrier Financial Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="lightable-card rounded-2xl p-4 space-y-1">
              <div className="theme-muted">{t('Gross Freight Value', 'إجمالي عقود النقل')}</div>
              <div className="text-xl font-extrabold font-mono tabular-nums">
                {formatMoney(earningsTotals.gross)}
              </div>
            </div>
            <div className="lightable-card rounded-2xl p-4 space-y-1">
              <div className="theme-muted">{t('Platform Commission (5%)', 'عمولة المنصة (5%)')}</div>
              <div className="text-xl font-extrabold font-mono text-amber-500 tabular-nums">
                {formatMoney(earningsTotals.commission)}
              </div>
            </div>
            <div className="lightable-card rounded-2xl p-4 space-y-1">
              <div className="theme-muted">{t('Fuel Advances Disbursed', 'سلف الوقود المصروفة')}</div>
              <div className="text-xl font-extrabold font-mono text-sky-400 tabular-nums">
                {formatMoney(earningsTotals.advances)}
              </div>
            </div>
            <div className="lightable-card rounded-2xl p-4 space-y-1">
              <div className="theme-muted">{t('Net Carrier Settlement', 'صافي المستحق للناقل')}</div>
              <div className="text-xl font-extrabold font-mono text-emerald-500 tabular-nums">
                {formatMoney(earningsTotals.netRemaining)}
              </div>
            </div>
          </div>

          {/* Per-Shipment Fuel Advance & QuickPay Payout Cards */}
          <div className="space-y-4">
            {activeTrips.map((sh) => {
              const pct = fuelPctByShipment[sh.id] ?? 30;
              const quickpay = quickpayByShipment[sh.id] ?? true;
              const maxAdv = Math.floor((sh.rate * 40) / 100);
              const existingAdv = sh.fuelAdvanceCents || 0;
              const requestedAdv = Math.floor((sh.rate * pct) / 100);
              const previewSplit = calculateEscrowSplit({
                grossAmountCents: sh.rate,
                platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
                fuelAdvanceCents: existingAdv,
                quickpayElected: quickpay,
                quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
              });
              const tierSavingsOnLoadCents =
                Math.round((sh.rate * feeSchedule.marketplaceDiscountBps) / 10_000) +
                (quickpay ? Math.round((sh.rate * feeSchedule.quickpayDiscountBps) / 10_000) : 0);
              const potentialProSavingsOnLoadCents =
                Math.round((sh.rate * 100) / 10_000) +
                (quickpay ? Math.round((sh.rate * 75) / 10_000) : 0);
              const canDrawFuel =
                sh.status !== 'SETTLED' &&
                existingAdv < maxAdv &&
                (sh.escrowStatus === 'FUNDED' || sh.escrowStatus === 'FUEL_ADVANCE_DISBURSED');
              const canSettle =
                sh.status !== 'SETTLED' &&
                (sh.escrowStatus === 'FUNDED' || sh.escrowStatus === 'FUEL_ADVANCE_DISBURSED');

              return (
                <article key={sh.id} className="lightable-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-amber-500" dir="ltr">
                          {sh.ref}
                        </span>
                        <span className="theme-muted">·</span>
                        <span className="font-mono">{sh.status}</span>
                        <span className="theme-muted">·</span>
                        <span className="font-mono text-emerald-500">
                          {sh.escrowStatus || 'PENDING_FUNDING'}
                        </span>
                      </div>
                      <h3 className="font-bold text-base mt-0.5">{t(sh.titleEn, sh.titleAr)}</h3>
                    </div>

                    <div className="text-end text-xs">
                      <div className="theme-muted">{t('Net Settlement Preview', 'صافي التسوية المتوقع')}</div>
                      <div className="font-mono text-lg font-extrabold text-emerald-500 tabular-nums">
                        {formatMoney(previewSplit.netCarrierSettlementCents)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-[var(--border-subtle)] text-xs">
                    {/* 40% Fuel Advance Box */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between font-semibold">
                        <span className="flex items-center gap-1.5">
                          <Fuel className="w-4 h-4 text-amber-500" />
                          <span>{t('Fuel Advance (Hard Cap 40%)', 'سلفة الوقود (حد أقصى 40%)')}</span>
                        </span>
                        <span className="font-mono text-amber-500 tabular-nums">
                          {pct}% ({formatMoney(requestedAdv)})
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={40}
                        step={5}
                        value={pct}
                        onChange={(e) =>
                          setFuelPctByShipment((prev) => ({
                            ...prev,
                            [sh.id]: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="theme-muted">
                          {t('Drawn:', 'المسحوب:')} {formatMoney(existingAdv)} / {formatMoney(maxAdv)}
                        </span>
                        <button
                          type="button"
                          disabled={!canDrawFuel || busyId === sh.id}
                          onClick={() =>
                            initiateProtectedPayout({
                              kind: 'FUEL_ADVANCE',
                              shipment: sh,
                              advancePct: pct,
                              quickpayElected: false,
                            })
                          }
                          className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-extrabold whitespace-nowrap cursor-pointer"
                        >
                          {t('Draw Fuel Advance (2FA)', 'صرف سلفة الوقود (2FA)')}
                        </button>
                      </div>
                    </div>

                    {/* 48-Hour QuickPay / Standard Settlement Box */}
                    <div className="space-y-2.5">
                      <label className="flex items-center gap-2 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={quickpay}
                          onChange={(e) =>
                            setQuickpayByShipment((prev) => ({
                              ...prev,
                              [sh.id]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-emerald-500"
                        />
                        <Zap className="w-4 h-4 text-emerald-500" />
                        <span>
                          {t(
                            `48-Hour QuickPay Settlement (${(feeSchedule.effectiveQuickpayBps / 100).toFixed(2)}% fee) vs Standard (0%)`,
                            `سداد سريع خلال 48 ساعة (رسوم ${(feeSchedule.effectiveQuickpayBps / 100).toFixed(2)}%) مقابل التسوية القياسية (0%)`
                          )}
                        </span>
                      </label>
                      <div className="theme-muted font-mono tabular-nums">
                        {t(
                          `Marketplace (${(feeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%):`,
                          `عمولة السوق (${(feeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}%):`
                        )}{' '}
                        {formatMoney(previewSplit.platformCommissionCents)} ·{' '}
                        {t('QuickPay Fee:', 'رسوم السريع:')}{' '}
                        {formatMoney(previewSplit.quickpayFeeCents)}
                      </div>
                      {tierSavingsOnLoadCents > 0 ? (
                        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-400">
                          {t(
                            `${feeSchedule.tierNameEn}: Saving ${formatMoney(tierSavingsOnLoadCents)} on this payout`,
                            `${feeSchedule.tierNameAr}: توفر ${formatMoney(tierSavingsOnLoadCents)} في هذه التسوية`
                          )}
                        </div>
                      ) : (
                        <Link
                          href="/truck-admin?tab=billing"
                          className="block rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-400 hover:bg-amber-500/15"
                        >
                          {t(
                            `Upgrade to Fleet Pro to save ${formatMoney(potentialProSavingsOnLoadCents)} on this payout (2.50% / 1.75%) →`,
                            `ترقَّ لباقة الأساطيل لتوفير ${formatMoney(potentialProSavingsOnLoadCents)} في هذه التسوية (2.50% / 1.75%) ←`
                          )}
                        </Link>
                      )}
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!canSettle || busyId === sh.id}
                          onClick={() =>
                            initiateProtectedPayout({
                              kind: 'SETTLEMENT',
                              shipment: sh,
                              advancePct: 0,
                              quickpayElected: quickpay,
                            })
                          }
                          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold whitespace-nowrap cursor-pointer"
                        >
                          {sh.status === 'SETTLED'
                            ? t('Settled in US GAAP Ledger', 'تمت التسوية محاسبياً')
                            : quickpay
                              ? t('Request 48h QuickPay (2FA)', 'طلب سداد سريع 48 ساعة (2FA)')
                              : t('Request Standard Settlement (2FA)', 'طلب تسوية قياسية (2FA)')}
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Live Balanced US GAAP Journal Ledger */}
          <div className="lightable-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Scale className="w-5 h-5 text-amber-500" />
                <span>
                  {t('Posted Double-Entry US GAAP Journals', 'قيود اليومية المزدوجة المرحلة (US GAAP)')}{' '}
                  ({journals.length})
                </span>
              </h2>
              <span className="text-xs font-mono text-emerald-500 font-bold inline-flex items-center gap-1">
                <ShieldCheck className="w-4 h-4" />
                {t('SUM(Debits) === SUM(Credits)', 'توازن المدين والدائن 100%')}
              </span>
            </div>

            <div className="space-y-4">
              {journals.slice(0, 8).map((je) => (
                <div
                  key={je.id}
                  className="pt-3 border-t border-[var(--border-subtle)] first:border-t-0 first:pt-0 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-amber-500" dir="ltr">
                      {je.entryNumber} · {je.referenceType}
                    </span>
                    <span className="font-mono text-emerald-500 font-bold tabular-nums">
                      {formatMoney(je.totalDebitCents)} = {formatMoney(je.totalCreditCents)} ·{' '}
                      {je.isBalanced ? 'BALANCED' : 'ERR'}
                    </span>
                  </div>
                  <div className="text-xs theme-muted">
                    {t(je.descriptionEn, je.descriptionAr)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Phase 6: Integrated Carrier-Shipper Operation Chat, Live Camera & Media Vault */}
      {shipments.length > 0 && (() => {
        const activeChatShipment =
          shipments.find((s) => s.id === chatShipmentId) || shipments[0];
        if (!activeChatShipment) return null;
        return (
          <section className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-extrabold">
                {t('Live Trip Chat, Camera Capture & ePOD Vault', 'محادثة الرحلة المباشرة والتقاط الصور وخزنة المستندات')}
              </div>
              <select
                aria-label={t('Select Load Thread', 'اختر الشحنة للمحادثة')}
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
              partnerPhone={activeChatShipment.contactPhone || '+967777889900'}
              trackingToken={activeChatShipment.trackingToken}
              compact
            />
          </section>
        );
      })()}

      {/* WhatsApp 2FA Modal for Mandatory Payout Authorization */}
      <WhatsApp2FAModal
        open={Boolean(pendingPayout)}
        onClose={() => setPendingPayout(null)}
        purpose="SENSITIVE_ACTION"
        titleEn={
          pendingPayout?.kind === 'FUEL_ADVANCE'
            ? 'Authorize 40% Fuel Advance Disbursement'
            : 'Authorize Carrier Settlement / 48h QuickPay'
        }
        titleAr={
          pendingPayout?.kind === 'FUEL_ADVANCE'
            ? 'تأكيد صرف سلفة الوقود (حد أقصى 40%)'
            : 'تأكيد تسوية الناقل / السداد السريع 48 ساعة'
        }
        subtitleEn={
          pendingPayout
            ? `Verify via WhatsApp OTP before posting balanced US GAAP journal for ${pendingPayout.shipment.ref}.`
            : ''
        }
        subtitleAr={
          pendingPayout
            ? `أكمل التحقق عبر واتساب قبل ترحيل القيد المحاسبي المزدوج للشحنة ${pendingPayout.shipment.ref}.`
            : ''
        }
        onVerified={(res) => {
          void executeVerifiedPayout(res.actionToken);
        }}
      />
      {activeTab === 'CONTROL_TOWER' && (
        <LiveControlTowerPanel
          mode="CARRIER"
          onOpenShipmentChat={(id) => {
            setChatShipmentId(id);
            setActiveTab('TRIPS');
          }}
        />
      )}
      {activeTab === 'AI_OPS' && (
        <AiWorkflowsStudioPanel portalRole="CARRIER" defaultAgent="ATLAS" />
      )}
      {activeTab === 'WMS_LOAD' && (
        <WmsLoadBuilderPanel defaultView="LOAD_3D" />
      )}
      {activeTab === 'RECORDS' && (
        <UsersAndItemsGovernancePanel
          mode="FLEET"
          initialTab="ITEMS"
          onRefreshParent={() => void loadWorkspace()}
        />
      )}

      {docModalOpId && (
        <BrandedDocumentStudioModal
          open={Boolean(docModalOpId)}
          operationId={docModalOpId}
          initialKind="EBOL"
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

      <ExcelImportModal
        open={importModalOpen}
        defaultEntity="FLEET_DRIVERS"
        onClose={() => setImportModalOpen(false)}
        onCommitted={() => void loadWorkspace()}
      />
      </div>
    </PortalSidebarShell>
  );
}
