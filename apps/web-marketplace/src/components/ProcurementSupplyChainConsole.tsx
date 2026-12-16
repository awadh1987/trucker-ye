'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  FileText,
  Gavel,
  PackageCheck,
  PlusCircle,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Truck,
  XCircle,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  PROCUREMENT_APPROVAL_LABELS,
  PROCUREMENT_CATEGORY_LABELS,
  PROCUREMENT_QUOTE_STATUS_LABELS,
  PROCUREMENT_VENDOR_ROLE_LABELS,
  SUPPLY_CHAIN_STAGE_LABELS,
  SUPPLY_CHAIN_STAGE_ORDER,
  TRUCK_PRICING_MODE_LABELS,
  calculateShipmentTotalQuote,
  formatTruckPrimaryPrice,
  matchTrucksToShipment,
  type CurrencyCode,
  type ProcurementApprovalStage,
  type ProcurementCategory,
  type ProcurementOrder,
  type ProcurementQuote,
  type ProcurementRequisition,
  type ProcurementVendorRole,
  type ShipmentProofBundle,
  type ShipmentSummary,
  type SupplyChainStage,
  type TruckPricingMode,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { isFreeTierCode } from '../lib/portalVisibility';
import { PortalSidebarShell } from './PortalSidebarShell';
import { HubSearchCombobox } from './HubSearchCombobox';
import { ShipmentExpensesAndProofModal } from './ShipmentExpensesAndProofModal';
import { estimateCorridorRoadKm, findClientHub } from '../lib/hubsCatalog';

type ProcurementTab = 'REQUISITIONS' | 'QUOTES_RFQ' | 'FULFILLMENT';

interface ProcurementSupplyChainConsoleProps {
  tenantSlug?: string;
  embedded?: boolean;
  onSwitchToTenders?: () => void;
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

export function ProcurementSupplyChainConsole({
  tenantSlug,
  embedded = false,
  onSwitchToTenders,
}: ProcurementSupplyChainConsoleProps) {
  const { t, locale, authFetch, user, authLoading, formatMoney, feeSchedule } = useTrucker();
  const router = useRouter();
  const isAr = locale === 'ar';

  const [activeTab, setActiveTab] = useState<ProcurementTab>('REQUISITIONS');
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

  // Create PR Form
  const [prTitle, setPrTitle] = useState('');
  const [prCategory, setPrCategory] = useState<ProcurementCategory>('FREIGHT_CONTRACT');
  const [prCostCenter, setPrCostCenter] = useState('');
  const [prOriginHub, setPrOriginHub] = useState('YE-ADE');
  const [prDestHub, setPrDestHub] = useState('YE-SAH');
  const [prPallets, setPrPallets] = useState('24');
  const [prWeightMt, setPrWeightMt] = useState('22');
  const [prVolumeCbm, setPrVolumeCbm] = useState('48');
  const [prPricingMode, setPrPricingMode] = useState<TruckPricingMode>('PER_MT');
  const [prUnitRateUsd, setPrUnitRateUsd] = useState('95');
  const [prCurrency, setPrCurrency] = useState<CurrencyCode>('USD');
  const [prNeededBy, setPrNeededBy] = useState(() =>
    new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  );
  const [prInitialStage, setPrInitialStage] = useState<'DRAFT' | 'PENDING_APPROVAL'>(
    'PENDING_APPROVAL'
  );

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

  // Live 9-model estimate & truck matching for current PR form
  const originHubObj = useMemo(() => findClientHub(prOriginHub), [prOriginHub]);
  const destHubObj = useMemo(() => findClientHub(prDestHub), [prDestHub]);
  const estimatedRoadKm = useMemo(
    () => estimateCorridorRoadKm(prOriginHub, prDestHub) || 340,
    [prOriginHub, prDestHub]
  );

  const livePrEstimate = useMemo(() => {
    const unitRate = Number(prUnitRateUsd) || 0;
    const weightMt = Number(prWeightMt) || 0;
    const volumeCbm = Number(prVolumeCbm) || 0;
    const pallets = Number(prPallets) || 0;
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
  }, [prPricingMode, prCurrency, prUnitRateUsd, prWeightMt, prVolumeCbm, prPallets, estimatedRoadKm]);

  const matchedFleet = useMemo(() => {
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
  }, [trucks, prWeightMt, prPallets, prVolumeCbm, estimatedRoadKm, prCategory, prPricingMode]);

  const handleCreatePr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prTitle.trim()) return;
    setSaving(true);
    setFeedback(null);
    try {
      const originLabel = originHubObj ? originHubObj.name_en : prOriginHub;
      const destLabel = destHubObj ? destHubObj.name_en : prDestHub;
      const res = await authFetch('/v2/procurement/requisitions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: prTitle.trim(),
          category: prCategory,
          donor_or_cost_center: prCostCenter.trim(),
          origin: originLabel,
          destination: destLabel,
          origin_hub_code: prOriginHub,
          destination_hub_code: prDestHub,
          pallet_count: Number(prPallets) || 0,
          weight_mt: Number(prWeightMt) || 0,
          volume_cbm: Number(prVolumeCbm) || 0,
          pricing_mode: prPricingMode,
          estimated_budget_cents: Math.max(100, livePrEstimate.totalUsdCents || Math.round((Number(prUnitRateUsd) || 1000) * 100)),
          currency: prCurrency,
          needed_by_date: prNeededBy,
          approval_stage: prInitialStage,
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
        {
          id: 'REQUISITIONS',
          label: t('Requisitions (PR) & Matching', 'طلبات الشراء ومطابقة الأسعار'),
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
          : t('$0 FREE BASE · SHIPPERS & UN/NGO', 'مجاني $0 للشاحنين والمنظمات')}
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
            className={`rounded-2xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.kind === 'ok'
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

        {/* TAB 1: REQUISITIONS (PR) & LIVE 9-MODEL RATE MATCHING */}
        {activeTab === 'REQUISITIONS' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Create PR Form */}
            {!viewerIsVendor && viewerCanCreatePr && (
              <form
                onSubmit={handleCreatePr}
                className="lg:col-span-7 lightable-card rounded-2xl p-5 space-y-4"
              >
                <h2 className="text-sm font-extrabold flex items-center gap-2 text-emerald-400">
                  <PlusCircle className="w-4 h-4" />
                  {t(
                    'Create Procurement Requisition (PR) — All 9 Pricing Models',
                    'إنشاء طلب شراء / نقل (PR) — يدعم 9 نماذج تسعير'
                  )}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold block mb-1">
                      {t('Requisition Title *', 'عنوان طلب الشراء / الشحن *')}
                    </label>
                    <input
                      required
                      value={prTitle}
                      onChange={(e) => setPrTitle(e.target.value)}
                      placeholder={t(
                        'e.g. Aden Port to Sana’a Medical Cold-Chain Haulage (24 Pallets)',
                        'مثال: نقل سلسلة تبريد طبية من ميناء عدن إلى صنعاء (24 طبلية)'
                      )}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Procurement Category', 'تصنيف المشتريات')}
                    </label>
                    <select
                      value={prCategory}
                      onChange={(e) => setPrCategory(e.target.value as ProcurementCategory)}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      {CATEGORY_KEYS.map((ck) => (
                        <option key={ck} value={ck}>
                          {t(PROCUREMENT_CATEGORY_LABELS[ck].en, PROCUREMENT_CATEGORY_LABELS[ck].ar)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Donor Code / Grant / Cost Center', 'رمز المانح / المنحة / مركز التكلفة')}
                    </label>
                    <input
                      value={prCostCenter}
                      onChange={(e) => setPrCostCenter(e.target.value)}
                      placeholder="UNICEF-YE-2026 / CC-OPS-04"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <HubSearchCombobox
                      value={prOriginHub}
                      onChange={(c) => c && setPrOriginHub(c)}
                      locale={locale}
                      label={t('Origin Hub / Port', 'محور / ميناء الانطلاق')}
                    />
                  </div>
                  <div>
                    <HubSearchCombobox
                      value={prDestHub}
                      onChange={(c) => c && setPrDestHub(c)}
                      locale={locale}
                      label={t('Destination Hub / Warehouse', 'محور / مستودع الوصول')}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Pricing Model (9 Supported)', 'نموذج التسعير (9 نماذج)')}
                    </label>
                    <select
                      value={prPricingMode}
                      onChange={(e) => setPrPricingMode(e.target.value as TruckPricingMode)}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      {PRICING_MODE_KEYS.map((pm) => (
                        <option key={pm} value={pm}>
                          {t(TRUCK_PRICING_MODE_LABELS[pm].en, TRUCK_PRICING_MODE_LABELS[pm].ar)}
                        </option>
                      ))}
                    </select>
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
                      <label className="text-xs font-semibold block mb-1">
                        {t('Currency', 'العملة')}
                      </label>
                      <select
                        value={prCurrency}
                        onChange={(e) => setPrCurrency(e.target.value as CurrencyCode)}
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      >
                        {CURRENCY_CODES.map((cc) => (
                          <option key={cc} value={cc}>
                            {cc}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Pallets', 'طبليات')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={prPallets}
                        onChange={(e) => setPrPallets(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Weight (MT)', 'الوزن (طن)')}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={prWeightMt}
                        onChange={(e) => setPrWeightMt(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Volume (CBM)', 'الحجم (م³)')}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={prVolumeCbm}
                        onChange={(e) => setPrVolumeCbm(e.target.value)}
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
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
                    <label className="text-xs font-semibold block mb-1">
                      {t('Initial Stage', 'الحالة الأولية')}
                    </label>
                    <select
                      value={prInitialStage}
                      onChange={(e) =>
                        setPrInitialStage(e.target.value as 'DRAFT' | 'PENDING_APPROVAL')
                      }
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="PENDING_APPROVAL">
                        {t('Submit for Approval', 'إرسال للاعتماد')}
                      </option>
                      <option value="DRAFT">{t('Save as Draft', 'حفظ كمسودة')}</option>
                    </select>
                  </div>
                </div>

                {/* Live Calculated Budget Bar */}
                <div className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-emerald-400">
                      {t('Live Estimated PR Budget', 'الميزانية التقديرية الحية لطلب الشراء')} (~
                      {estimatedRoadKm} km)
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
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? t('Creating PR...', 'جاري إنشاء طلب الشراء...')
                    : t('Create Procurement Requisition (PR)', 'إنشاء طلب الشراء (PR)')}
                </button>
              </form>
            )}

            {/* Live Fleet / Corridor Rate Matching Panel (Buyer-only; never expose external demo cards to carrier vendors) */}
            {!viewerIsVendor && (
            <div className="lg:col-span-5 lightable-card rounded-2xl p-5 space-y-3.5">
              <h3 className="text-sm font-extrabold flex items-center gap-2 text-amber-400">
                <Sparkles className="w-4 h-4" />
                {t(
                  'Live Trucker OS Rate & Fleet Matching',
                  'مطابقة الشاحنات والأسعار الحية على الممر'
                )}
              </h3>
              <p className="text-xs theme-muted">
                {t(
                  'Real-time `matchTrucksToShipment` benchmark against active verified carriers for your PR weight, pallets, and corridor distance.',
                  'مقارنة فورية لأسعار الناقلين الموثقين بناءً على الوزن والطبليات ومسافة الممر.'
                )}
              </p>
              {matchedFleet.length === 0 ? (
                <div className="text-xs theme-muted py-6 text-center border border-dashed border-[var(--border-subtle)] rounded-xl">
                  {t('No live registered trucks matched this corridor yet.', 'لا توجد شاحنات مسجلة وحقيقية مطابقة لهذا الممر حالياً.')}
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
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              APPROVAL_BADGE[pr.approval_stage]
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
                            {pr.weight_mt} MT · {pr.pallet_count} {t('Pallets', 'طبلية')} ·{' '}
                            {pr.volume_cbm} CBM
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
                  <label className="text-xs font-semibold block mb-1">
                    {t('Target Requisition (PR) *', 'طلب الشراء المستهدف *')}
                  </label>
                  <select
                    required
                    value={quotePrId}
                    onChange={(e) => setQuotePrId(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="">{t('-- Select PR --', '-- اختر طلب شراء --')}</option>
                    {requisitions
                      .filter((r) => r.approval_stage !== 'REJECTED')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.pr_number} ({r.approval_stage}) — {r.title}
                        </option>
                      ))}
                  </select>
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
                    <label className="text-xs font-semibold block mb-1">
                      {t('Vendor Role', 'صفة المورد')}
                    </label>
                    <select
                      value={quoteVendorRole}
                      onChange={(e) => setQuoteVendorRole(e.target.value as ProcurementVendorRole)}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      {VENDOR_ROLE_KEYS.map((vr) => (
                        <option key={vr} value={vr}>
                          {t(
                            PROCUREMENT_VENDOR_ROLE_LABELS[vr].en,
                            PROCUREMENT_VENDOR_ROLE_LABELS[vr].ar
                          )}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Pricing Mode', 'نموذج التسعير')}
                    </label>
                    <select
                      value={quotePricingMode}
                      onChange={(e) => setQuotePricingMode(e.target.value as TruckPricingMode)}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      {PRICING_MODE_KEYS.map((pm) => (
                        <option key={pm} value={pm}>
                          {t(TRUCK_PRICING_MODE_LABELS[pm].en, TRUCK_PRICING_MODE_LABELS[pm].ar)}
                        </option>
                      ))}
                    </select>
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
                            className={`p-2.5 rounded-xl border text-start transition-all cursor-pointer ${
                              isCur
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
                            className={`p-2.5 rounded-xl border text-center font-bold ${
                              ok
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
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
                    isAct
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
