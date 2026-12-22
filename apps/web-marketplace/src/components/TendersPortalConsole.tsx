'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Gavel,
  Layers,
  Lock,
  PlusCircle,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Truck,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  VIEWER_PERSONA_PROFILES,
  getDefaultQuantitySlotsForTenant,
  getTenantCapabilityProfile,
  normalizeCanonicalTenantType,
  resolveFieldPlaceholders,
  resolveViewerPersona,
  resolveWorkspaceActionCapabilities,
  USER_ROLE_CLASS_BADGES,
  PHASE12_TENDER_DOC_LABELS,
  TENDER_BID_STATUS_LABELS,
  TENDER_ISSUER_LABELS,
  TENDER_SECTOR_LABELS,
  TENDER_STATUS_LABELS,
  TENDER_TYPE_LABELS,
  TRUCK_PRICING_MODE_LABELS,
  type CargoManifestLine,
  type CurrencyCode,
  type EquipmentUnitAllocation,
  type Phase12TenderDocCategory,
  type PricingRateLine,
  type QuantitySlotEntry,
  type TenderBidRecord,
  type TenderClusterOrSector,
  type TenderDocumentAuditItem,
  type TenderEligibilitySnapshot,
  type TenderIssuerType,
  type TenderLotSpec,
  type TenderRecord,
  type TenderStatus,
  type TenderType,
  type TruckPricingMode,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '@/context/TruckerContext';
import { canSeePortalPath, isFreeTierCode } from '../lib/portalVisibility';
import { exportMultiSheetExcel, exportRowsToPrintablePdf } from '../lib/excelPdfToolkit';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { ManifestAndRateCardBuilder } from './ManifestAndRateCardBuilder';
import { ObsidianSelect } from './ObsidianSelect';
import { DynamicQuantitySlotsField } from './DynamicQuantitySlotsField';
import { PortalSidebarShell } from './PortalSidebarShell';

type TendersTab = 'UN_NGO_CONTROL' | 'MANAGE_TENDERS' | 'BIDDING_WORKBENCH';

interface LinkedShipmentBadge {
  id: string;
  ref: string;
  slug: string;
  status: string;
  route: string;
  rate: number;
  assignedCarrierNameEn?: string;
  customsStage?: string | null;
  vouchersCount: number;
}

interface EnrichedTender extends TenderRecord {
  bids_count?: number;
  eligible_bids_count?: number;
  disqualified_bids_count?: number;
  linked_shipments?: LinkedShipmentBadge[];
}

interface ViewerTruckOption {
  id: string;
  plate: string;
  model: string;
  type: string;
  status: string;
  has_reefer_unit: boolean;
  gcc_cross_border_approved: boolean;
  certified: boolean;
}

interface TendersOverviewPayload {
  tenders: EnrichedTender[];
  bids: TenderBidRecord[];
  stats: {
    total_tenders: number;
    un_ngo_tenders: number;
    commercial_tenders: number;
    open_tenders: number;
    awarded_tenders: number;
    total_bids: number;
    eligible_bids: number;
    disqualified_bids: number;
    total_budget_cents: number;
  };
  viewer_role: string;
  viewer_tenant_slug: string;
  viewer_tenant_type: string;
  viewer_can_issue: boolean;
  viewer_is_un_ngo: boolean;
  viewer_fleet_eligibility: TenderEligibilitySnapshot;
  viewer_trucks: ViewerTruckOption[];
  eligibility_by_tender_id: Record<string, TenderEligibilitySnapshot>;
}

const PRICING_MODES = Object.keys(TRUCK_PRICING_MODE_LABELS) as TruckPricingMode[];
const TENDER_TYPES = Object.keys(TENDER_TYPE_LABELS) as TenderType[];
const TENDER_SECTORS = Object.keys(TENDER_SECTOR_LABELS) as TenderClusterOrSector[];
const UN_NGO_ONLY_SECTORS: readonly TenderClusterOrSector[] = [
  'FSAC',
  'COLD_CHAIN_MEDICAL',
  'WASH',
  'SHELTER_NFI',
];
const COMMERCIAL_ONLY_SECTORS: readonly TenderClusterOrSector[] = [
  'COMMERCIAL_CARGO',
  'INDUSTRIAL_BULK',
  'COLD_CHAIN_MEDICAL',
];

export function TendersPortalConsole({
  tenantSlug,
  tenantType,
  tenantNameEn,
  tenantNameAr,
  isolatedDbName,
  embedded = false,
  onSwitchToProcurement,
  onSwitchToDirectShipment,
  onSwitchToMultimodal,
}: {
  tenantSlug?: string;
  tenantType?: string;
  tenantNameEn?: string;
  tenantNameAr?: string;
  isolatedDbName?: string;
  embedded?: boolean;
  onSwitchToProcurement?: () => void;
  onSwitchToDirectShipment?: () => void;
  onSwitchToMultimodal?: () => void;
}) {
  const { isAr, t, user, formatMoney, feeSchedule } = useTrucker();
  const router = useRouter();

  const [overview, setOverview] = useState<TendersOverviewPayload | null>(null);

  const effectiveTenantType = normalizeCanonicalTenantType(
    tenantType || overview?.viewer_tenant_type || user?.tenant_type,
    overview?.viewer_role || user?.role
  );
  const tenantCapability = useMemo(
    () => getTenantCapabilityProfile(effectiveTenantType, overview?.viewer_role || user?.role),
    [effectiveTenantType, overview?.viewer_role, user?.role]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(effectiveTenantType, overview?.viewer_role || user?.role),
    [effectiveTenantType, overview?.viewer_role, user?.role]
  );
  const userAccess = useMemo(
    () =>
      resolveWorkspaceActionCapabilities(
        effectiveTenantType,
        overview?.viewer_role || user?.role,
        user?.active_role
      ),
    [effectiveTenantType, overview?.viewer_role, user?.role, user?.active_role]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const fieldPlaceholders = useMemo(
    () => resolveFieldPlaceholders(effectiveTenantType, viewerPersona, isAr, tenantSlug),
    [effectiveTenantType, viewerPersona, isAr, tenantSlug]
  );
  const isStrictUnNgo = viewerPersona === 'ISSUER_NGO';
  const isStrictCommercial =
    viewerPersona === 'ISSUER_COMMERCIAL' || viewerPersona === 'WAREHOUSE_WH';
  const resolvedDbBadge =
    isolatedDbName ||
    (tenantSlug ? `trucker_tenant_${tenantSlug.toLowerCase().replace(/[^a-z0-9_]+/g, '_')}` : '');
  const canSwitchIssuerFilter = tenantCapability.canSwitchCrossTypeFilters;
  const lockedIssuerType: TenderIssuerType | null = isStrictUnNgo
    ? 'UN_NGO'
    : isStrictCommercial
      ? 'SHIPPER_COMPANY'
      : null;

  const [activeTab, setActiveTab] = useState<TendersTab>('UN_NGO_CONTROL');
  const hasInitializedTabRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [selectedTenderId, setSelectedTenderId] = useState<string>('');
  const [issuerFilter, setIssuerFilter] = useState<'ALL' | TenderIssuerType>(
    lockedIssuerType ?? 'ALL'
  );

  // Create Tender Form state
  const [formIssuerType, setFormIssuerType] = useState<TenderIssuerType>(
    isStrictCommercial ? 'SHIPPER_COMPANY' : 'UN_NGO'
  );
  const [formTitle, setFormTitle] = useState('');
  const [formTenderType, setFormTenderType] = useState<TenderType>('MULTI_LOT_CONVOY');
  const [formSector, setFormSector] = useState<TenderClusterOrSector>(
    isStrictCommercial ? 'COMMERCIAL_CARGO' : 'FSAC'
  );
  const [formDonorRef, setFormDonorRef] = useState('');
  const [formOrigin, setFormOrigin] = useState('Aden Container Port');
  const [formDestination, setFormDestination] = useState("Sana'a Logistics Hub");
  const [formPricingMode, setFormPricingMode] = useState<TruckPricingMode>('PER_MT');
  const [formCurrency, setFormCurrency] = useState<CurrencyCode>('USD');
  const [formBudgetUsd, setFormBudgetUsd] = useState('45000');
  const [formStandbyAllowed, setFormStandbyAllowed] = useState(true);
  const [formSanadReimbursable, setFormSanadReimbursable] = useState(true);
  const [formRequireCustoms, setFormRequireCustoms] = useState(true);
  const [formMinCertifiedTrucks, setFormMinCertifiedTrucks] = useState(
    isStrictCommercial ? '0' : '5'
  );
  const [formRequireUnNgoStandards, setFormRequireUnNgoStandards] = useState(!isStrictCommercial);
  const [formDeadline, setFormDeadline] = useState(
    new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10)
  );
  const [formLots, setFormLots] = useState<TenderLotSpec[]>([
    {
      lot_code: 'LOT-1',
      origin: 'Aden Container Port',
      destination: "Sana'a Logistics Hub",
      trucks_required: 5,
      truck_type: 'FLATBED_12M',
      pricing_mode: 'PER_MT',
      estimated_budget_cents: 2500000,
    },
    {
      lot_code: 'LOT-2',
      origin: 'Aden Container Port',
      destination: 'Taiz Industrial Corridor',
      trucks_required: 3,
      truck_type: 'REEFER_53',
      pricing_mode: 'PER_LOAD',
      estimated_budget_cents: 2000000,
    },
  ]);

  // Phase 12 4-Step Tender Creation Wizard state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [formOriginPortCode, setFormOriginPortCode] = useState('OMSLL');
  const [formDestPortCode, setFormDestPortCode] = useState('YE-SAH-HUB');
  const [formEquipmentUnits, setFormEquipmentUnits] = useState<EquipmentUnitAllocation[]>([
    { equipment_code: 'REEFER_40FT', group: 'TRUCK', quantity: 2 },
  ]);
  const [formQuantitySlots, setFormQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant(effectiveTenantType)
  );
  const [formCargoLines, setFormCargoLines] = useState<CargoManifestLine[]>([]);
  const [formPricingLines, setFormPricingLines] = useState<PricingRateLine[]>([]);

  // Phase 12 Publish Documents & Attachments state (staged + live audit)
  const [stagedDocuments, setStagedDocuments] = useState<
    Array<{
      doc_type: Phase12TenderDocCategory;
      title: string;
      file_url: string;
      file_size_bytes: number;
      sha256_digest: string;
      version_no: number;
      is_public_to_bidders: boolean;
    }>
  >([
    {
      doc_type: 'RFP_ITB_PACK',
      title: 'ITB-2026-COTO Solicitation Instructions & Terms.pdf',
      file_url: '/docs/tenders/itb-2026-coto-pack.pdf',
      file_size_bytes: 482_140,
      sha256_digest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      version_no: 1,
      is_public_to_bidders: true,
    },
    {
      doc_type: 'BOQ_RATE_TEMPLATE',
      title: 'Price List_COTO OS26009 Rate Card Template.xlsx',
      file_url: '/docs/tenders/price-list-coto-os26009.xlsx',
      file_size_bytes: 94_720,
      sha256_digest: '7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069',
      version_no: 1,
      is_public_to_bidders: true,
    },
  ]);
  const [newDocType, setNewDocType] = useState<Phase12TenderDocCategory>('FREIGHT_MANIFEST');
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocUrl, setNewDocUrl] = useState('');
  const [newDocSizeBytes, setNewDocSizeBytes] = useState('128400');
  const [publishedDocsByTender, setPublishedDocsByTender] = useState<Record<string, TenderDocumentAuditItem[]>>({});
  const [docBusy, setDocBusy] = useState(false);

  // Bid Form state (Carrier / 3PL Workbench)
  const [bidTenderId, setBidTenderId] = useState('');
  const [bidUnitRateUsd, setBidUnitRateUsd] = useState('4200');
  const [bidTotalUsd, setBidTotalUsd] = useState('42000');
  const [bidOfferedTrucks, setBidOfferedTrucks] = useState('5');
  const [bidStandby24hUsd, setBidStandby24hUsd] = useState('110');
  const [bidTransitDays, setBidTransitDays] = useState('3');
  const [bidNoCommingling, setBidNoCommingling] = useState(true);
  const [bidDeconfliction, setBidDeconfliction] = useState(true);
  const [bidAssignedTruckIds, setBidAssignedTruckIds] = useState<string[]>([]);
  const [bidSelectedLots, setBidSelectedLots] = useState<string[]>([]);
  const [bidNotes, setBidNotes] = useState('');

  // Split-lot award selection map: { [lot_code]: bid_id }
  const [splitLotSelections, setSplitLotSelections] = useState<Record<string, string>>({});

  // Evaluation inline notes
  const [evalNotesByBid, setEvalNotesByBid] = useState<Record<string, string>>({});

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const qs = tenantSlug ? `?tenant_slug=${encodeURIComponent(tenantSlug)}` : '';
      const res = await fetch(`/api/v2/tenders${qs}`, { cache: 'no-store' });
      if (res.status === 401) {
        const next = typeof window !== 'undefined' ? window.location.pathname : '/tenders-portal';
        router.push(`/login?next=${encodeURIComponent(next)}`);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: data.detail || t('Failed to load Tendering Portal.', 'تعذر تحميل بوابة المناقصات.'),
        });
        return;
      }
      const payload = data as TendersOverviewPayload;
      setOverview(payload);

      if (payload.viewer_is_un_ngo) {
        setFormIssuerType('UN_NGO');
        setFormMinCertifiedTrucks('5');
        setFormRequireUnNgoStandards(true);
      } else if (!payload.viewer_can_issue) {
        if (!hasInitializedTabRef.current) {
          setActiveTab('BIDDING_WORKBENCH');
        } else {
          setActiveTab((prev) => (prev === 'MANAGE_TENDERS' ? 'BIDDING_WORKBENCH' : prev));
        }
      } else if (payload.viewer_role !== 'SUPER_ADMIN' && payload.viewer_role !== 'PLATFORM_OPS') {
        setFormIssuerType('SHIPPER_COMPANY');
        setFormMinCertifiedTrucks('0');
        setFormRequireUnNgoStandards(false);
      }
      hasInitializedTabRef.current = true;

      if (payload.tenders.length > 0) {
        setSelectedTenderId((prev) =>
          prev && payload.tenders.some((td) => td.id === prev) ? prev : payload.tenders[0].id
        );
        const firstOpen =
          payload.tenders.find((td) => td.status === 'BIDDING_OPEN' || td.status === 'PUBLISHED') ||
          payload.tenders[0];
        if (firstOpen) {
          setBidTenderId((prev) =>
            prev && payload.tenders.some((td) => td.id === prev) ? prev : firstOpen.id
          );
        }
      }

      const certIds = payload.viewer_trucks.filter((tr) => tr.certified).map((tr) => tr.id);
      setBidAssignedTruckIds((prev) => (prev.length > 0 ? prev : certIds.slice(0, 5)));
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error while loading tenders.', 'خطأ في الاتصال أثناء تحميل المناقصات.'),
      });
    } finally {
      setLoading(false);
    }
  }, [router, t, tenantSlug]);

  useEffect(() => {
    if (lockedIssuerType) {
      setIssuerFilter(lockedIssuerType);
      setFormIssuerType(lockedIssuerType);
      if (lockedIssuerType === 'UN_NGO') {
        setFormMinCertifiedTrucks('5');
        setFormRequireUnNgoStandards(true);
        setFormSector((prev) =>
          UN_NGO_ONLY_SECTORS.includes(prev) ? prev : 'FSAC'
        );
      } else {
        setFormMinCertifiedTrucks('0');
        setFormRequireUnNgoStandards(false);
        setFormSector((prev) =>
          COMMERCIAL_ONLY_SECTORS.includes(prev) ? prev : 'COMMERCIAL_CARGO'
        );
      }
    }
  }, [lockedIssuerType]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const tenders = overview?.tenders || [];
  const bids = overview?.bids || [];
  const stats = overview?.stats || {
    total_tenders: 0,
    un_ngo_tenders: 0,
    commercial_tenders: 0,
    open_tenders: 0,
    awarded_tenders: 0,
    total_bids: 0,
    eligible_bids: 0,
    disqualified_bids: 0,
    total_budget_cents: 0,
  };

  const scopedTenders = useMemo(() => {
    if (lockedIssuerType) {
      return tenders.filter((td) => td.issuer_type === lockedIssuerType);
    }
    return tenders;
  }, [tenders, lockedIssuerType]);

  const filteredTenders = useMemo(() => {
    if (lockedIssuerType) return scopedTenders;
    if (issuerFilter === 'ALL') return scopedTenders;
    return scopedTenders.filter((td) => td.issuer_type === issuerFilter);
  }, [scopedTenders, issuerFilter, lockedIssuerType]);

  const selectedTender = useMemo(
    () => scopedTenders.find((td) => td.id === selectedTenderId) || filteredTenders[0] || null,
    [scopedTenders, filteredTenders, selectedTenderId]
  );

  const availableSectors: readonly TenderClusterOrSector[] = isStrictUnNgo
    ? UN_NGO_ONLY_SECTORS
    : isStrictCommercial
      ? COMMERCIAL_ONLY_SECTORS
      : TENDER_SECTORS;

  const selectedTenderBids = useMemo(() => {
    if (!selectedTender) return [];
    return bids
      .filter((b) => b.tender_id === selectedTender.id)
      .sort((a, b) => (b.score_breakdown?.weighted_total || 0) - (a.score_breakdown?.weighted_total || 0));
  }, [bids, selectedTender]);

  const bidTargetTender = useMemo(
    () => tenders.find((td) => td.id === bidTenderId) || null,
    [tenders, bidTenderId]
  );

  const bidTargetEligibility = useMemo(() => {
    if (!bidTargetTender || !overview) return null;
    return overview.eligibility_by_tender_id[bidTargetTender.id] || overview.viewer_fleet_eligibility;
  }, [bidTargetTender, overview]);

  const isGlobalAdmin =
    overview?.viewer_role === 'SUPER_ADMIN' || overview?.viewer_role === 'PLATFORM_OPS';

  const canManageSelectedTender = useMemo(() => {
    if (!selectedTender || !overview) return false;
    if (isGlobalAdmin) return true;
    return (
      selectedTender.tenant_slug.toLowerCase() ===
      (overview.viewer_tenant_slug || '').toLowerCase()
    );
  }, [selectedTender, overview, isGlobalAdmin]);

  const handleIssuerTypeChange = (next: TenderIssuerType) => {
    setFormIssuerType(next);
    if (next === 'UN_NGO') {
      setFormMinCertifiedTrucks('5');
      setFormRequireUnNgoStandards(true);
      setFormSector('FSAC');
    } else {
      setFormMinCertifiedTrucks('0');
      setFormRequireUnNgoStandards(false);
      setFormSector('COMMERCIAL_CARGO');
    }
  };

  const handleAddLot = () => {
    const idx = formLots.length + 1;
    setFormLots((prev) => [
      ...prev,
      {
        lot_code: `LOT-${idx}`,
        origin: formOrigin,
        destination: formDestination,
        trucks_required: formIssuerType === 'UN_NGO' ? 5 : 2,
        truck_type: formSector === 'COLD_CHAIN_MEDICAL' ? 'REEFER_53' : 'FLATBED_12M',
        pricing_mode: formPricingMode,
        estimated_budget_cents: 1500000,
      },
    ]);
  };

  const loadTenderDocuments = useCallback(async (tenderId: string) => {
    if (!tenderId) return;
    try {
      const res = await fetch(`/api/v2/phase12/tenders/${encodeURIComponent(tenderId)}/documents`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { documents?: TenderDocumentAuditItem[] };
      if (Array.isArray(data.documents)) {
        setPublishedDocsByTender((prev) => ({ ...prev, [tenderId]: data.documents || [] }));
      }
    } catch {
      // Ignore offline fetch failures
    }
  }, []);

  useEffect(() => {
    if (selectedTender?.id) {
      void loadTenderDocuments(selectedTender.id);
    }
  }, [selectedTender?.id, loadTenderDocuments]);

  const computeBrowserSha256 = async (textOrFile: string | File): Promise<string> => {
    try {
      const buf =
        typeof textOrFile === 'string'
          ? new TextEncoder().encode(textOrFile)
          : new Uint8Array(await textOrFile.arrayBuffer());
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        const hashBuf = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(hashBuf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      }
    } catch {
      // Fallback below
    }
    return `sha256_${Date.now().toString(16).padEnd(57, '0')}`.slice(0, 64);
  };

  const handleStageDocument = async (file?: File | null) => {
    const title = (file ? file.name : newDocTitle).trim();
    const url = (file ? `/uploads/tenders/${encodeURIComponent(file.name)}` : newDocUrl).trim();
    if (!title || !url) return;
    const size = file ? file.size : Math.max(1024, Number(newDocSizeBytes) || 64000);
    const digest = await computeBrowserSha256(file || `${newDocType}:${title}:${url}:${size}`);
    const nextVer =
      stagedDocuments
        .filter((d) => d.doc_type === newDocType)
        .reduce((m, d) => Math.max(m, d.version_no), 0) + 1;
    setStagedDocuments((prev) => [
      ...prev,
      {
        doc_type: newDocType,
        title,
        file_url: url,
        file_size_bytes: size,
        sha256_digest: digest,
        version_no: nextVer,
        is_public_to_bidders: true,
      },
    ]);
    setNewDocTitle('');
    setNewDocUrl('');
  };

  const handlePublishDocToTender = async (
    tenderId: string,
    doc: {
      doc_type: Phase12TenderDocCategory;
      title: string;
      file_url: string;
      file_size_bytes: number;
      sha256_digest?: string;
      is_public_to_bidders?: boolean;
    }
  ) => {
    setDocBusy(true);
    try {
      const res = await fetch(`/api/v2/phase12/tenders/${encodeURIComponent(tenderId)}/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify(doc),
      });
      if (res.ok) {
        await loadTenderDocuments(tenderId);
      }
    } finally {
      setDocBusy(false);
    }
  };

  const handleTrackedDocDownload = async (tenderId: string, doc: TenderDocumentAuditItem) => {
    setDocBusy(true);
    try {
      const res = await fetch(
        `/api/v2/phase12/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(doc.id)}/download`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify({
            bidder_name: user?.full_name_en || user?.email || 'Verified Bidder',
            bidder_tenant_slug: user?.tenant_slug || overview?.viewer_tenant_slug || '',
          }),
        }
      );
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t(
            `Download audited for ${doc.title} (v${doc.version_no} · SHA-256 ${doc.sha256_digest.slice(0, 12)}…).`,
            `تم تسجيل تحميل المستند ${doc.title} (الإصدار ${doc.version_no}) في سجل التدقيق.`
          ),
        });
        await loadTenderDocuments(tenderId);
      }
    } finally {
      setDocBusy(false);
    }
  };

  const handleCreateTender = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/v2/tenders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({
          issuer_type: formIssuerType,
          title: formTitle,
          tender_type: formTenderType,
          cluster_or_sector: formSector,
          donor_or_grant_ref: formDonorRef,
          origin: formOrigin,
          destination: formDestination,
          origin_port_code: formOriginPortCode,
          destination_port_code: formDestPortCode,
          equipment_units: formEquipmentUnits,
          quantity_slots: formQuantitySlots,
          cargo_lines: formCargoLines,
          pricing_lines: formPricingLines,
          lots: formLots,
          pricing_mode: formPricingMode,
          currency: formCurrency,
          estimated_budget_usd: Number(formBudgetUsd || 0),
          standby_24h_allowed: formStandbyAllowed,
          road_sanad_reimbursable: formSanadReimbursable,
          require_customs_clearance: formRequireCustoms,
          min_certified_trucks: Number(formMinCertifiedTrucks || 0),
          require_un_ngo_standards: formRequireUnNgoStandards,
          submission_deadline: formDeadline,
          status: 'BIDDING_OPEN',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Failed to create tender.', 'تعذر إنشاء المناقصة.') });
        return;
      }
      // Publish all staged Tender Documents with SHA-256 & version metadata
      if (data.tender?.id && stagedDocuments.length > 0) {
        for (const doc of stagedDocuments) {
          await handlePublishDocToTender(data.tender.id, doc);
        }
      }
      setFormTitle('');
      setFormDonorRef('');
      setWizardStep(1);
      setFeedback({
        kind: 'ok',
        text: t(
          `Tender ${data.tender.tender_number} published with ${stagedDocuments.length} audited document(s) and open for qualified bids.`,
          `تم نشر المناقصة ${data.tender.tender_number} مع ${stagedDocuments.length} مستند موثق وفتح باب العطاءات للمؤهلين.`
        ),
      });
      setSelectedTenderId(data.tender.id);
      setActiveTab('UN_NGO_CONTROL');
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error creating tender.', 'خطأ في الاتصال أثناء إنشاء المناقصة.') });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTenderStatusChange = async (tenderId: string, nextStatus: TenderStatus) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v2/tenders/${encodeURIComponent(tenderId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Status update failed.', 'تعذر تحديث الحالة.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Tender ${data.tender.tender_number} moved to ${nextStatus}.`,
          `تم نقل المناقصة ${data.tender.tender_number} إلى حالة ${TENDER_STATUS_LABELS[nextStatus]?.ar || nextStatus}.`
        ),
      });
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bidTenderId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v2/tenders/${encodeURIComponent(bidTenderId)}/bids`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({
          lot_codes: bidSelectedLots.length > 0 ? bidSelectedLots : undefined,
          pricing_mode: bidTargetTender?.pricing_mode || 'PER_LOAD',
          unit_rate_usd: Number(bidUnitRateUsd || 0),
          total_bid_usd: Number(bidTotalUsd || 0),
          currency: bidTargetTender?.currency || 'USD',
          offered_trucks_count: Number(bidOfferedTrucks || 1),
          assigned_truck_ids: bidAssignedTruckIds,
          standby_24h_usd: Number(bidStandby24hUsd || 0),
          transit_days: Number(bidTransitDays || 3),
          no_commingling_attested: bidNoCommingling,
          deconfliction_ready: bidDeconfliction,
          proposal_notes: bidNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text:
            data.detail ||
            t(
              'Bid blocked: your fleet does not meet this tender eligibility threshold.',
              'تم رفض العطاء: أسطولك لا يستوفي شروط الأهلية لهذه المناقصة.'
            ),
        });
        return;
      }
      setBidNotes('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Structured bid ${data.bid.id} submitted with eligibility verified (${data.bid.eligibility_snapshot?.certified_trucks_count} certified trucks).`,
          `تم تقديم العطاء ${data.bid.id} بنجاح بعد التحقق من أهلية الأسطول (${data.bid.eligibility_snapshot?.certified_trucks_count} شاحنة معتمدة).`
        ),
      });
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  };

  const handleEvaluateBid = async (
    tenderId: string,
    bid: TenderBidRecord,
    nextStatus: 'SHORTLISTED' | 'REJECTED' | 'DISQUALIFIED'
  ) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/v2/tenders/${encodeURIComponent(tenderId)}/bids/${encodeURIComponent(bid.id)}/evaluate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify({
            price_score: bid.score_breakdown?.price_score ?? 85,
            fleet_readiness_score: bid.score_breakdown?.fleet_readiness_score ?? 90,
            compliance_score: bid.score_breakdown?.compliance_score ?? 92,
            transit_score: bid.score_breakdown?.transit_score ?? 86,
            status: nextStatus,
            notes: evalNotesByBid[bid.id] || bid.score_breakdown?.notes || '',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Evaluation update failed.', 'فشل تحديث التقييم.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Bid from ${bid.bidder_name} marked as ${nextStatus} (Weighted Score: ${data.bid.score_breakdown?.weighted_total}/100).`,
          `تم تحديث عطاء ${bid.bidder_name} إلى ${TENDER_BID_STATUS_LABELS[nextStatus]?.ar || nextStatus} (النتيجة المرجحة: ${data.bid.score_breakdown?.weighted_total}/100).`
        ),
      });
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  };

  const handleAwardTender = async (tenderId: string, bidId: string) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v2/tenders/${encodeURIComponent(tenderId)}/award`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ bid_id: bidId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Tender award failed.', 'تعذرت ترسية المناقصة.') });
        return;
      }
      const refs = (data.shipments || []).map((s: { ref: string }) => s.ref).join(', ');
      setFeedback({
        kind: 'ok',
        text: t(
          `Tender ${data.tender.tender_number} awarded! Linked shipment(s) created: ${refs}.`,
          `تمت ترسية المناقصة ${data.tender.tender_number}! تم إنشاء الشحنات المرتبطة: ${refs}.`
        ),
      });
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSplitLotAward = async (tender: EnrichedTender) => {
    const lotAwards = tender.lots
      .map((l) => ({ lot_code: l.lot_code, bid_id: splitLotSelections[l.lot_code] || '' }))
      .filter((x) => Boolean(x.bid_id));
    if (lotAwards.length === 0) {
      setFeedback({
        kind: 'err',
        text: t(
          'Select at least one winning bid for a lot before executing a split-lot award.',
          'اختر عطاءً فائزاً لحزمة واحدة على الأقل قبل تنفيذ الترسية المجزأة.'
        ),
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v2/tenders/${encodeURIComponent(tender.id)}/award`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ lot_awards: lotAwards }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Split-lot award failed.', 'تعذرت الترسية المجزأة.') });
        return;
      }
      const refs = (data.shipments || []).map((s: { ref: string }) => s.ref).join(', ');
      setFeedback({
        kind: 'ok',
        text: t(
          `Split-lot award completed for ${tender.tender_number}! Linked shipments: ${refs}.`,
          `تمت الترسية المجزأة للمناقصة ${tender.tender_number}! الشحنات المرتبطة: ${refs}.`
        ),
      });
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  };

  const fleetElig = overview?.viewer_fleet_eligibility;
  const viewerCanIssue =
    (overview ? Boolean(overview.viewer_can_issue) : tenantCapability.canPublishTenders) &&
    userAccess.canPublishTenders;
  const viewerCanApproveOrAward = userAccess.canApproveOrAward;
  const viewerCanBid = tenantCapability.canBidOnTenders && userAccess.canBidOnTenders;
  const viewerIsUnNgo = isStrictUnNgo || Boolean(overview?.viewer_is_un_ngo);
  const isFreeTier = isFreeTierCode(feeSchedule.tierCode);

  const scopedTenderCount = isStrictUnNgo
    ? stats.un_ngo_tenders
    : isStrictCommercial
      ? stats.commercial_tenders
      : stats.total_tenders;

  const navItems = viewerCanIssue
    ? [
      {
        id: 'UN_NGO_CONTROL',
        label: t(personaMeta.controlTabLabelEn, personaMeta.controlTabLabelAr),
        icon: <ShieldCheck className="w-4 h-4" />,
        badge: String(scopedTenderCount),
      },
      {
        id: 'MANAGE_TENDERS',
        label: t('Create & Manage Tenders', 'إنشاء وإدارة المناقصات'),
        icon: <PlusCircle className="w-4 h-4" />,
        badge: String(scopedTenderCount),
      },
      ...(viewerCanBid
        ? [
          {
            id: 'BIDDING_WORKBENCH',
            label: t('Bids & Carrier Workbench', 'منصة العطاءات والناقلين'),
            icon: <Truck className="w-4 h-4" />,
            badge: String(stats.open_tenders),
          },
        ]
        : []),
    ]
    : [
      {
        id: 'BIDDING_WORKBENCH',
        label: t('Open Tenders & My Bids', 'المناقصات المفتوحة وعطاءاتي'),
        icon: <Truck className="w-4 h-4" />,
        badge: String(stats.open_tenders),
      },
      {
        id: 'UN_NGO_CONTROL',
        label: t(personaMeta.controlTabLabelEn, personaMeta.controlTabLabelAr),
        icon: <ShieldCheck className="w-4 h-4" />,
        badge: String(stats.total_tenders),
      },
    ];

  const headerActionsNode = (
    <div className="flex flex-wrap items-center gap-2">
      {personaMeta.showBidderTruckGateBadge && (
        <span className="px-2.5 py-1 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-500 dark:text-amber-400 text-[11px] font-mono font-bold">
          {t('UN/NGO GATE: >= 5 CERTIFIED TRUCKS', 'شرط UN/NGO: 5+ شاحنات معتمدة')}
        </span>
      )}
      {viewerPersona === 'ISSUER_NGO' && (
        <span className="px-2.5 py-1 rounded-xl border border-emerald-500/40 bg-emerald-950/50 text-emerald-300 text-[11px] font-mono font-bold inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>{t('0% FEE · MAKER-CHECKER READY', 'عمولة 0% · جاهزية صانع-مدقق')}</span>
        </span>
      )}
      {(viewerPersona === 'ISSUER_NGO' || tenantCapability.showsExemptionControls) &&
        (onSwitchToMultimodal ? (
          <button
            type="button"
            onClick={onSwitchToMultimodal}
            className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{t('FM-Sheet & Exemptions', 'منافيست FM-Sheet والإعفاءات')}</span>
          </button>
        ) : (
          <Link
            href={tenantSlug ? `/${tenantSlug}/portal?section=multimodal` : '/portal?section=multimodal'}
            prefetch={false}
            className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{t('FM-Sheet & Exemptions', 'منافيست FM-Sheet والإعفاءات')}</span>
          </Link>
        ))}
      {!embedded && !isStrictCommercial && viewerPersona !== 'ISSUER_NGO' && canSeePortalPath('/ngo-portal', user) && (
        <Link
          href={tenantSlug ? `/${tenantSlug}/ngo-portal` : '/ngo-portal'}
          prefetch={false}
          className="px-3 py-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-300 text-xs font-bold inline-flex items-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{t('Humanitarian Portal', 'بوابة المنظمات')}</span>
        </Link>
      )}
      {viewerPersona === 'ISSUER_COMMERCIAL' &&
        (onSwitchToDirectShipment ? (
          <button
            type="button"
            onClick={onSwitchToDirectShipment}
            className="px-3 py-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Truck className="w-3.5 h-3.5" />
            <span>{t('Publish Direct Shipment', 'نشر شحنة مباشرة')}</span>
          </button>
        ) : (
          <Link
            href={tenantSlug ? `/${tenantSlug}/portal?section=procurement` : '/procurement-portal'}
            prefetch={false}
            className="px-3 py-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            <Truck className="w-3.5 h-3.5" />
            <span>{t('Publish Direct Shipment', 'نشر شحنة مباشرة')}</span>
          </Link>
        ))}
      {onSwitchToProcurement ? (
        <button
          type="button"
          onClick={onSwitchToProcurement}
          className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ClipboardCheck className="w-3.5 h-3.5" />
          <span>
            {viewerCanIssue
              ? t('Procurement & SC', 'المشتريات والإمداد')
              : t('RFQs & Orders', 'طلبات العروض والأوامر')}
          </span>
        </button>
      ) : (
        <Link
          href={tenantSlug ? `/${tenantSlug}/portal?section=procurement` : '/for-shippers'}
          prefetch={false}
          className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5"
        >
          <ClipboardCheck className="w-3.5 h-3.5" />
          <span>
            {viewerCanIssue
              ? t('Procurement', 'المشتريات')
              : t('RFQs & Orders', 'طلبات العروض')}
          </span>
        </Link>
      )}
      <button
        type="button"
        onClick={() => {
          const rows = (overview?.tenders || []).map((tnd) => ({
            TenderNo: tnd.tender_number,
            Title: tnd.title,
            IssuerType: tnd.issuer_type,
            Status: tnd.status,
            Origin: tnd.origin,
            Destination: tnd.destination,
            BudgetUsd: ((tnd.estimated_budget_cents || 0) / 100).toFixed(2),
            Bids: tnd.bids_count || 0,
          }));
          exportMultiSheetExcel(
            [{ sheetName: 'Tenant_Tenders', rows }],
            `${tenantSlug || 'tenant'}-tenders-${new Date().toISOString().slice(0, 10)}`
          );
        }}
        className="px-2.5 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
      >
        <FileSpreadsheet className="w-3.5 h-3.5" />
        <span>{t('Export .xlsx', 'تصدير Excel')}</span>
      </button>
      <button
        type="button"
        onClick={() =>
          exportRowsToPrintablePdf({
            titleEn: `${tenantNameEn || tenantSlug || 'Organization'} — Tenders Register`,
            titleAr: `${tenantNameAr || tenantNameEn || tenantSlug || 'المؤسسة'} — سجل المناقصات`,
            subtitleEn: `Scope: ${effectiveTenantType} · Total: ${(overview?.tenders || []).length}`,
            subtitleAr: `النطاق: ${effectiveTenantType} · الإجمالي: ${(overview?.tenders || []).length}`,
            rows: (overview?.tenders || []).map((tnd) => ({
              No: tnd.tender_number,
              Title: tnd.title,
              Corridor: `${tnd.origin} -> ${tnd.destination}`,
              Status: tnd.status,
              Budget: formatMoney(tnd.estimated_budget_cents || 0),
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
        className="px-3 py-1.5 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-amber-500/60"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        <span>{t('Refresh', 'تحديث')}</span>
      </button>
    </div>
  );

  const mainContent = (
    <div className="space-y-6">
      {!loading && overview && !viewerCanIssue && tenantCapability.showsBidderEligibilityBanner && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/8 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  {fleetElig && !fleetElig.eligible
                    ? t(
                      `UN/NGO Tender Eligibility Gate: ${fleetElig.certified_trucks_count} / 5 Certified Trucks`,
                      `شرط أهلية مناقصات الأمم المتحدة والمنظمات: ${fleetElig.certified_trucks_count} / 5 شاحنات معتمدة`
                    )
                    : t(
                      'Carrier Tendering Mode — Bid on Eligible Open Tenders',
                      'وضع الناقل في المناقصات — تقديم العطاءات على المناقصات المؤهلة'
                    )}
                </span>
              </div>
              <p className="text-xs theme-muted max-w-3xl">
                {fleetElig && !fleetElig.eligible
                  ? t(
                    'UN/NGO humanitarian tenders require a verified fleet of at least 5 certified trucks. You can still bid on commercial shipper tenders that accept single-truck or smaller fleets, and register/certify additional trucks from your Fleet Portal.',
                    'تتطلب مناقصات الأمم المتحدة والمنظمات الإنسانية أسطولاً موثقاً لا يقل عن 5 شاحنات معتمدة. لا يزال بإمكانك تقديم عطاءات على المناقصات التجارية التي تقبل شاحنة واحدة أو أساطيل أصغر، وتسجيل وتوثيق شاحنات إضافية من بوابة الناقل.'
                  )
                  : t(
                    'Tender issuance and UN/NGO award controls are reserved for Shipper, Enterprise, and UN/NGO issuer accounts. Use this workbench to submit and track your carrier bids.',
                    'إصدار المناقصات ولوحة الترسية مخصصة لحسابات الشاحنين والشركات والمنظمات الأممية. استخدم هذه المنصة لتقديم ومتابعة عطاءات أسطولك.'
                  )}
              </p>
              {fleetElig && !fleetElig.eligible && fleetElig.reasons && fleetElig.reasons.length > 0 && (
                <div className="text-[11px] text-amber-300/90 font-semibold">
                  {(isAr && fleetElig.reasons_ar?.length ? fleetElig.reasons_ar : fleetElig.reasons).join(' · ')}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                href="/truck-portal"
                prefetch={false}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5"
              >
                <Truck className="w-3.5 h-3.5" />
                <span>{t('Add & Certify Trucks', 'إضافة وتوثيق الشاحنات')}</span>
              </Link>
              {isFreeTier && (
                <Link
                  href="/account"
                  prefetch={false}
                  className="px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('Upgrade Fleet Plan', 'ترقية باقة الأسطول')}</span>
                </Link>
              )}
            </div>
          </div>
          {isFreeTier && (
            <div className="pt-2 border-t border-amber-500/20 text-[11px] theme-muted flex flex-wrap items-center justify-between gap-2">
              <span>
                {t(
                  `Current Plan: ${feeSchedule.tierNameEn} · ${feeSchedule.upgradeHintEn || 'Upgrade to a Paid Fleet Tier for lower marketplace commission, priority 48h QuickPay, and multi-truck tender operations.'}`,
                  `الباقة الحالية: ${feeSchedule.tierNameAr} · ${feeSchedule.upgradeHintAr || 'قم بالترقية إلى باقة الأسطول المدفوعة لعمولة سوق أقل، سداد سريع أولوي خلال 48 ساعة، وأدوات مناقصات الأساطيل.'}`
                )}
              </span>
            </div>
          )}
        </div>
      )}
      {feedback && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${feedback.kind === 'ok'
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
            : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
            }`}
        >
          <div className="flex items-center gap-2">
            {feedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            {t('Dismiss', 'إغلاق')}
          </button>
        </div>
      )}

      {/* Top KPI Strip (Persona-Aware) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="lightable-card rounded-2xl p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
            {t(personaMeta.kpiPrimaryLabelEn, personaMeta.kpiPrimaryLabelAr)}
          </div>
          <div className="text-2xl font-extrabold">{scopedTenderCount}</div>
          <div className="text-xs text-amber-400 font-semibold">
            {canSwitchIssuerFilter ? (
              <>
                {stats.un_ngo_tenders} UN/NGO · {stats.commercial_tenders}{' '}
                {t('Commercial', 'تجارية')}
              </>
            ) : (
              t(personaMeta.kpiPrimarySubEn, personaMeta.kpiPrimarySubAr)
            )}
          </div>
        </div>
        <div className="lightable-card rounded-2xl p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
            {t(personaMeta.kpiSecondaryLabelEn, personaMeta.kpiSecondaryLabelAr)}
          </div>
          <div className="text-2xl font-extrabold text-emerald-400">
            {stats.eligible_bids}{' '}
            <span className="text-sm text-rose-400 font-bold">
              / {stats.disqualified_bids} {t('Disqualified', 'مستبعد')}
            </span>
          </div>
          <div className="text-xs text-slate-400">
            {t(personaMeta.kpiSecondarySubEn, personaMeta.kpiSecondarySubAr)}
          </div>
        </div>
        <div className="lightable-card rounded-2xl p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
            {t('Awarded & Linked Shipments', 'المناقصات المرساة والشحنات')}
          </div>
          <div className="text-2xl font-extrabold text-sky-400">{stats.awarded_tenders}</div>
          <div className="text-xs text-slate-400">
            {t(personaMeta.kpiAwardSubEn, personaMeta.kpiAwardSubAr)}
          </div>
        </div>
        <div className="lightable-card rounded-2xl p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
            {t('Total Tender Portfolio', 'إجمالي ميزانية المناقصات')}
          </div>
          <div className="text-2xl font-extrabold">
            {formatMoney(stats.total_budget_cents)}
          </div>
          <div className="text-xs text-slate-400">
            {t(personaMeta.kpiPortfolioSubEn, personaMeta.kpiPortfolioSubAr)}
          </div>
        </div>
      </div>

      {/* ================================================================ */}
      {/* TAB 1: TENDERING CONTROL PANEL                                   */}
      {/* ================================================================ */}
      {activeTab === 'UN_NGO_CONTROL' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {canSwitchIssuerFilter ? (
              <div className="flex flex-wrap items-center gap-2">
                {(['ALL', 'UN_NGO', 'SHIPPER_COMPANY'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setIssuerFilter(kind)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${issuerFilter === kind
                      ? 'border-amber-500 bg-amber-500/15 text-amber-400'
                      : 'border-[var(--border-subtle)] theme-surface text-slate-400'
                      }`}
                  >
                    {kind === 'ALL'
                      ? t('All Issuers', 'الكل')
                      : isAr
                        ? TENDER_ISSUER_LABELS[kind].ar
                        : TENDER_ISSUER_LABELS[kind].en}
                  </button>
                ))}
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-300 text-xs font-bold">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>{t(personaMeta.scopeBadgeEn, personaMeta.scopeBadgeAr)}</span>
              </div>
            )}
            {viewerCanIssue && (
              <button
                type="button"
                onClick={() => setActiveTab('MANAGE_TENDERS')}
                className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>{t('Create New Tender', 'إصدار مناقصة جديدة')}</span>
              </button>
            )}
          </div>

          {filteredTenders.length === 0 ? (
            <div className="lightable-card rounded-2xl p-8 text-center space-y-3 border border-amber-500/20 bg-slate-950/60">
              <Gavel className="w-8 h-8 text-amber-400 mx-auto" />
              <div className="font-bold text-sm text-slate-100">
                {t(personaMeta.emptyTitleEn, personaMeta.emptyTitleAr)}
              </div>
              <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
                {t(personaMeta.emptyDescEn, personaMeta.emptyDescAr)}
              </p>
              {viewerPersona === 'ISSUER_NGO' && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('MANAGE_TENDERS')}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>{t('Issue Relief Tender', 'إصدار مناقصة إغاثية')}</span>
                  </button>
                  {onSwitchToMultimodal && (
                    <button
                      type="button"
                      onClick={onSwitchToMultimodal}
                      className="px-4 py-2 rounded-xl border border-amber-500/40 bg-slate-900 hover:bg-amber-500/15 text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>{t('Import FM-Sheet & Exemptions', 'استيراد FM-Sheet والإعفاءات')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left Tender List */}
              <div className="lg:col-span-4 space-y-2.5">
                {filteredTenders.map((td) => {
                  const active = selectedTender?.id === td.id;
                  return (
                    <button
                      key={td.id}
                      type="button"
                      onClick={() => setSelectedTenderId(td.id)}
                      className={`w-full text-start rounded-2xl border p-3.5 transition cursor-pointer ${active
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-[var(--border-subtle)] lightable-card hover:border-amber-500/40'
                        }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono text-[11px] font-bold text-amber-400">
                          {td.tender_number}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${td.issuer_type === 'UN_NGO'
                            ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                            : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            }`}
                        >
                          {td.issuer_type === 'UN_NGO'
                            ? 'UN / NGO'
                            : t('Commercial', 'تجاري')}
                        </span>
                      </div>
                      <div className="font-bold text-sm line-clamp-2">{td.title}</div>
                      <div className="text-xs text-slate-400 mt-1">
                        {td.origin} → {td.destination}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5 pt-2 border-t border-[var(--border-subtle)] text-[11px]">
                        <span className="font-bold">
                          {formatMoney(td.estimated_budget_cents)}
                        </span>
                        <span className="text-slate-400">
                          {isAr
                            ? TENDER_STATUS_LABELS[td.status]?.ar
                            : TENDER_STATUS_LABELS[td.status]?.en}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2 text-[10px]">
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-300 font-semibold">
                          {t(
                            `Min ${td.min_certified_trucks} certified trucks`,
                            `الحد الأدنى ${td.min_certified_trucks} شاحنات معتمدة`
                          )}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300 font-semibold">
                          {td.eligible_bids_count ?? 0} {t('Qualified', 'مؤهل')}
                        </span>
                        {(td.disqualified_bids_count ?? 0) > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-300 font-semibold">
                            {td.disqualified_bids_count} {t('Disqualified', 'مستبعد')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right UN/NGO Control Panel Detail */}
              {selectedTender && (
                <div className="lg:col-span-8 space-y-4">
                  <div className="lightable-card rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-amber-400">
                            {selectedTender.tender_number}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-sky-500/15 text-sky-400 border border-sky-500/30">
                            {isAr
                              ? TENDER_SECTOR_LABELS[selectedTender.cluster_or_sector]?.ar
                              : TENDER_SECTOR_LABELS[selectedTender.cluster_or_sector]?.en}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                            {isAr
                              ? TENDER_STATUS_LABELS[selectedTender.status]?.ar
                              : TENDER_STATUS_LABELS[selectedTender.status]?.en}
                          </span>
                        </div>
                        <h2 className="text-lg font-extrabold">{selectedTender.title}</h2>
                        <div className="text-xs text-slate-400">
                          {selectedTender.origin} → {selectedTender.destination} ·{' '}
                          {isAr
                            ? TENDER_TYPE_LABELS[selectedTender.tender_type]?.ar
                            : TENDER_TYPE_LABELS[selectedTender.tender_type]?.en}
                          {selectedTender.donor_or_grant_ref
                            ? ` · ${t('Donor/Ref:', 'المانح/المرجع:')} ${selectedTender.donor_or_grant_ref}`
                            : ''}
                        </div>
                      </div>
                      <div className="text-end">
                        <div className="text-xs text-slate-400">
                          {t('Estimated Budget', 'الميزانية التقديرية')}
                        </div>
                        <div className="text-xl font-extrabold text-amber-400">
                          {formatMoney(selectedTender.estimated_budget_cents)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {isAr
                            ? TRUCK_PRICING_MODE_LABELS[selectedTender.pricing_mode]?.ar
                            : TRUCK_PRICING_MODE_LABELS[selectedTender.pricing_mode]?.en}
                        </div>
                      </div>
                    </div>

                    {/* Compliance & UN/NGO Standards Checklist */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
                        <div className="text-[10px] text-amber-300 font-bold uppercase">
                          {t('Fleet Minimum', 'الحد الأدنى للأسطول')}
                        </div>
                        <div className="font-extrabold mt-0.5">
                          &gt;= {selectedTender.min_certified_trucks}{' '}
                          {t('Certified Trucks', 'شاحنات معتمدة')}
                        </div>
                      </div>
                      <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5">
                        <div className="text-[10px] text-sky-300 font-bold uppercase">
                          {isStrictCommercial
                            ? t('Compliance Standard', 'معيار الامتثال')
                            : t('UN/NGO Standards', 'معايير الأمم المتحدة')}
                        </div>
                        <div className="font-extrabold mt-0.5">
                          {selectedTender.require_un_ngo_standards && !isStrictCommercial
                            ? t('Enforced (KYC + No-Commingling)', 'إلزامي (توثيق + عدم خلط)')
                            : t('Verified Standard (KYB)', 'معيار قياسي موثق')}
                        </div>
                      </div>
                      <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-2.5">
                        <div className="text-[10px] text-violet-300 font-bold uppercase">
                          {t('Customs Clearance', 'التخليص الجمركي')}
                        </div>
                        <div className="font-extrabold mt-0.5">
                          {selectedTender.require_customs_clearance
                            ? t('Auto-Link /customs-portal', 'ربط تلقائي بالجمارك')
                            : t('Domestic / Optional', 'داخلي / اختياري')}
                        </div>
                      </div>
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                        <div className="text-[10px] text-emerald-300 font-bold uppercase">
                          {t('Standby & Sanad', 'المبيت والسندات')}
                        </div>
                        <div className="font-extrabold mt-0.5">
                          {selectedTender.standby_24h_allowed ? '24h Standby ✓' : 'No Standby'} ·{' '}
                          {selectedTender.road_sanad_reimbursable ? t('Sanad ✓', 'سندات ✓') : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Lots Table */}
                    {selectedTender.lots && selectedTender.lots.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-bold flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-amber-400" />
                          <span>
                            {t(
                              `Convoy / Tender Lots (${selectedTender.lots.length})`,
                              `حزم وقوافل المناقصة (${selectedTender.lots.length})`
                            )}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs border-collapse">
                            <thead>
                              <tr className="border-b border-[var(--border-subtle)] text-slate-400 text-[11px]">
                                <th className="py-2 text-start">{t('Lot', 'الحزمة')}</th>
                                <th className="py-2 text-start">{t('Corridor', 'المسار')}</th>
                                <th className="py-2 text-start">{t('Fleet Req', 'الشاحنات')}</th>
                                <th className="py-2 text-start">{t('Budget', 'الميزانية')}</th>
                                {canManageSelectedTender && selectedTender.status !== 'AWARDED' && (
                                  <th className="py-2 text-start">
                                    {t('Split-Lot Winner', 'ترسية الحزمة')}
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {selectedTender.lots.map((lot) => (
                                <tr
                                  key={lot.lot_code}
                                  className="border-b border-[var(--border-subtle)]/60"
                                >
                                  <td className="py-2 font-mono font-bold text-amber-400">
                                    {lot.lot_code}
                                  </td>
                                  <td className="py-2">
                                    {lot.origin} → {lot.destination}
                                  </td>
                                  <td className="py-2">
                                    {lot.trucks_required} × {lot.truck_type}
                                  </td>
                                  <td className="py-2 font-bold">
                                    {formatMoney(lot.estimated_budget_cents)}
                                  </td>
                                  {canManageSelectedTender &&
                                    selectedTender.status !== 'AWARDED' && (
                                      <td className="py-2">
                                        <select
                                          value={splitLotSelections[lot.lot_code] || ''}
                                          onChange={(e) =>
                                            setSplitLotSelections((prev) => ({
                                              ...prev,
                                              [lot.lot_code]: e.target.value,
                                            }))
                                          }
                                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-2 py-1 text-xs"
                                        >
                                          <option value="">
                                            {t('Select qualified bid...', 'اختر عطاءً مؤهلاً...')}
                                          </option>
                                          {selectedTenderBids
                                            .filter((b) => b.eligibility_snapshot?.eligible)
                                            .map((b) => (
                                              <option key={b.id} value={b.id}>
                                                {b.bidder_name} ({formatMoney(b.total_bid_cents)})
                                              </option>
                                            ))}
                                        </select>
                                      </td>
                                    )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {canManageSelectedTender &&
                          selectedTender.lots.length > 1 &&
                          selectedTender.status !== 'AWARDED' &&
                          selectedTenderBids.some((b) => b.eligibility_snapshot?.eligible) && (
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleSplitLotAward(selectedTender)}
                                className="px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Award className="w-3.5 h-3.5" />
                                <span>
                                  {t('Execute Split-Lot Award', 'تنفيذ الترسية المجزأة للحزم')}
                                </span>
                              </button>
                            </div>
                          )}
                      </div>
                    )}

                    {/* Status Controls for Issuer */}
                    {canManageSelectedTender && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
                        <span className="text-[11px] font-bold text-slate-400">
                          {t('Lifecycle:', 'حالة المناقصة:')}
                        </span>
                        {(['PUBLISHED', 'BIDDING_OPEN', 'EVALUATION', 'CANCELLED'] as TenderStatus[]).map(
                          (st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={submitting || selectedTender.status === st || selectedTender.status === 'AWARDED'}
                              onClick={() => void handleTenderStatusChange(selectedTender.id, st)}
                              className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500/60 text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                            >
                              {isAr ? TENDER_STATUS_LABELS[st].ar : TENDER_STATUS_LABELS[st].en}
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  {/* Linked Shipments & Settlement Links after Award */}
                  {selectedTender.linked_shipments && selectedTender.linked_shipments.length > 0 && (
                    <div className="lightable-card rounded-2xl p-4 border-emerald-500/40 bg-emerald-500/5 space-y-3">
                      <div className="text-xs font-extrabold text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {t(
                            'Awarded Shipments Linked to Customs & Sanad Settlement',
                            'الشحنات المرساة المرتبطة بالتخليص الجمركي وتسوية السندات'
                          )}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {selectedTender.linked_shipments.map((sh) => (
                          <div
                            key={sh.id}
                            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] p-3 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-extrabold text-emerald-400">
                                {sh.ref}
                              </span>
                              <span className="font-bold">{formatMoney(sh.rate)}</span>
                            </div>
                            <div className="text-slate-400">{sh.route}</div>
                            {sh.assignedCarrierNameEn && (
                              <div className="text-[11px]">
                                {t('Awarded Carrier:', 'الناقل الفائز:')}{' '}
                                <span className="font-bold">{sh.assignedCarrierNameEn}</span>
                              </div>
                            )}
                            <div className="flex flex-wrap gap-2 pt-1">
                              <Link
                                href={`/shipments/${sh.id}`}
                                className="px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-400 font-bold text-[11px] inline-flex items-center gap-1"
                              >
                                <Receipt className="w-3 h-3" />
                                <span>{t('Sanad & Proof Settlement', 'السندات والإثباتات')}</span>
                              </Link>
                              <Link
                                href={tenantSlug ? `/${tenantSlug}/customs-portal` : '/customs-portal'}
                                className="px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-300 font-bold text-[11px] inline-flex items-center gap-1"
                              >
                                <FileCheck2 className="w-3 h-3" />
                                <span>
                                  {sh.customsStage
                                    ? `${t('Customs:', 'الجمارك:')} ${sh.customsStage}`
                                    : t('Customs Portal', 'بوابة الجمارك')}
                                </span>
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Phase 12 Published Tender Document Pack & Bidder Download Audit */}
                  <div className="rounded-2xl border border-amber-500/25 bg-slate-950/80 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-extrabold text-sm text-amber-300 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-amber-400" />
                        <span>
                          {t(
                            `Published Document Pack & Bidder Download Audit (${(publishedDocsByTender[selectedTender.id] || []).length})`,
                            `حزمة مستندات المناقصة وسجل تحميل المتقدمين (${(publishedDocsByTender[selectedTender.id] || []).length})`
                          )}
                        </span>
                      </h3>
                      <span className="text-[10px] font-mono text-emerald-400">
                        SHA-256 · VERSIONED · AUDIT LOGGED
                      </span>
                    </div>

                    {(publishedDocsByTender[selectedTender.id] || []).length === 0 ? (
                      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-400">
                        {t(
                          'No solicitation attachments published yet for this tender. Use Step 4 of Create & Manage Tenders or publish below.',
                          'لم يتم نشر مرفقات لهذه المناقصة بعد.'
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {(publishedDocsByTender[selectedTender.id] || []).map((doc) => (
                          <div
                            key={doc.id}
                            className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 font-mono text-[10px] font-bold">
                                  {doc.doc_type}
                                </span>
                                <span className="font-bold text-slate-100">{doc.title}</span>
                                <span className="font-mono text-[10px] text-sky-400">v{doc.version_no}</span>
                              </div>
                              <div className="font-mono text-[10px] text-slate-400 flex flex-wrap gap-3" dir="ltr">
                                <span>SHA-256: {doc.sha256_digest.slice(0, 16)}…</span>
                                <span>Size: {(doc.file_size_bytes / 1024).toFixed(1)} KB</span>
                                <span className="text-emerald-400">
                                  Downloads: {doc.download_count}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={docBusy}
                              onClick={() => void handleTrackedDocDownload(selectedTender.id, doc)}
                              className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{t('Download (Audited)', 'تحميل موثق')}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Bid Comparison & Weighted Scoring Table */}
                  <div className="lightable-card rounded-2xl p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-extrabold text-sm flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-amber-400" />
                        <span>
                          {t(
                            `Submitted Bids & Automated Fleet Vetting (${selectedTenderBids.length})`,
                            `العطاءات المقدمة وتدقيق الأسطول الآلي (${selectedTenderBids.length})`
                          )}
                        </span>
                      </h3>
                      <span className="text-[11px] text-slate-400">
                        {t(
                          'Weights: Price 40% · Fleet 25% · Compliance 20% · Transit 15%',
                          'الأوزان: السعر 40% · الأسطول 25% · الامتثال 20% · السرعة 15%'
                        )}
                      </span>
                    </div>

                    {selectedTenderBids.length === 0 ? (
                      <div className="text-xs text-slate-400 py-6 text-center">
                        {t(
                          'No bids received yet for this tender. Qualified carriers can submit bids from the Carrier / 3PL Bidding Workbench.',
                          'لم يتم استلام عطاءات بعد لهذه المناقصة. يمكن للناقلين المؤهلين تقديم العطاءات من منصة الناقلين.'
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {selectedTenderBids.map((bid) => {
                          const snap = bid.eligibility_snapshot;
                          const eligible = Boolean(snap?.eligible);
                          return (
                            <div
                              key={bid.id}
                              className={`rounded-2xl border p-4 space-y-3 ${bid.status === 'AWARDED'
                                ? 'border-emerald-500/60 bg-emerald-500/10'
                                : !eligible || bid.status === 'DISQUALIFIED'
                                  ? 'border-rose-500/40 bg-rose-500/5'
                                  : 'border-[var(--border-subtle)] bg-[var(--glass-input-bg)]/50'
                                }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-extrabold text-sm">
                                      {bid.bidder_name}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-400">
                                      @{bid.bidder_tenant_slug}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 ${eligible
                                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                        : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                        }`}
                                    >
                                      {eligible ? (
                                        <CheckCircle2 className="w-3 h-3" />
                                      ) : (
                                        <XCircle className="w-3 h-3" />
                                      )}
                                      <span>
                                        {snap?.certified_trucks_count ?? 0} /{' '}
                                        {snap?.min_required_trucks ?? 5}+{' '}
                                        {t('Certified Trucks', 'شاحنات معتمدة')}
                                      </span>
                                    </span>
                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/15 text-amber-400">
                                      {isAr
                                        ? TENDER_BID_STATUS_LABELS[bid.status]?.ar
                                        : TENDER_BID_STATUS_LABELS[bid.status]?.en}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                                    <span>
                                      {t('Offered Fleet:', 'الشاحنات المعروضة:')}{' '}
                                      <strong className="text-[var(--text-primary)]">
                                        {bid.offered_trucks_count}
                                      </strong>
                                    </span>
                                    <span>
                                      {t('Transit:', 'المدة:')}{' '}
                                      <strong className="text-[var(--text-primary)]">
                                        {bid.transit_days} {t('days', 'أيام')}
                                      </strong>
                                    </span>
                                    <span>
                                      {t('24h Standby:', 'مبيت 24س:')}{' '}
                                      <strong className="text-[var(--text-primary)]">
                                        {formatMoney(bid.standby_24h_cents)}
                                      </strong>
                                    </span>
                                    <span>
                                      {bid.no_commingling_attested
                                        ? t('No-Commingling ✓', 'عدم الخلط ✓')
                                        : t('No-Commingling ✗', 'عدم الخلط ✗')}
                                    </span>
                                    <span>
                                      {bid.deconfliction_ready
                                        ? t('Deconfliction ✓', 'فض الاشتباك ✓')
                                        : t('Deconfliction ✗', 'فض الاشتباك ✗')}
                                    </span>
                                  </div>
                                </div>

                                <div className="text-end">
                                  <div className="text-lg font-extrabold text-amber-400">
                                    {formatMoney(bid.total_bid_cents)}
                                  </div>
                                  <div className="text-xs font-bold text-sky-400">
                                    {t('Weighted Score:', 'النتيجة المرجحة:')}{' '}
                                    {bid.score_breakdown?.weighted_total ?? 0}/100
                                  </div>
                                </div>
                              </div>

                              {snap && snap.reasons && snap.reasons.length > 0 && (
                                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300 space-y-1">
                                  <div className="font-bold">
                                    {t('Eligibility Disqualification Reasons:', 'أسباب عدم الأهلية:')}
                                  </div>
                                  {(isAr && snap.reasons_ar?.length ? snap.reasons_ar : snap.reasons).map(
                                    (reason, idx) => (
                                      <div key={idx}>• {reason}</div>
                                    )
                                  )}
                                </div>
                              )}

                              <div className="grid grid-cols-4 gap-2 text-[11px] text-center">
                                <div className="rounded-lg border border-[var(--border-subtle)] p-1.5">
                                  <div className="text-slate-400">{t('Price', 'السعر')}</div>
                                  <div className="font-extrabold">
                                    {bid.score_breakdown?.price_score ?? 0}
                                  </div>
                                </div>
                                <div className="rounded-lg border border-[var(--border-subtle)] p-1.5">
                                  <div className="text-slate-400">{t('Fleet', 'الأسطول')}</div>
                                  <div className="font-extrabold">
                                    {bid.score_breakdown?.fleet_readiness_score ?? 0}
                                  </div>
                                </div>
                                <div className="rounded-lg border border-[var(--border-subtle)] p-1.5">
                                  <div className="text-slate-400">
                                    {isStrictCommercial ? t('Compliance', 'الامتثال') : t('UN/NGO', 'الامتثال')}
                                  </div>
                                  <div className="font-extrabold">
                                    {bid.score_breakdown?.compliance_score ?? 0}
                                  </div>
                                </div>
                                <div className="rounded-lg border border-[var(--border-subtle)] p-1.5">
                                  <div className="text-slate-400">{t('Transit', 'السرعة')}</div>
                                  <div className="font-extrabold">
                                    {bid.score_breakdown?.transit_score ?? 0}
                                  </div>
                                </div>
                              </div>

                              {canManageSelectedTender && selectedTender.status !== 'AWARDED' && (
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                                  <input
                                    type="text"
                                    value={evalNotesByBid[bid.id] ?? bid.score_breakdown?.notes ?? ''}
                                    onChange={(e) =>
                                      setEvalNotesByBid((prev) => ({
                                        ...prev,
                                        [bid.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={t(
                                      'Committee evaluation note...',
                                      'ملاحظة لجنة التقييم...'
                                    )}
                                    className="flex-1 min-w-[180px] rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-1.5 text-xs"
                                  />
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {viewerCanApproveOrAward ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={submitting || !eligible}
                                          onClick={() =>
                                            void handleEvaluateBid(selectedTender.id, bid, 'SHORTLISTED')
                                          }
                                          className="px-3 py-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 text-xs font-bold disabled:opacity-40 cursor-pointer"
                                        >
                                          {t('Shortlist', 'قائمة مختصرة')}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={submitting}
                                          onClick={() =>
                                            void handleEvaluateBid(selectedTender.id, bid, 'DISQUALIFIED')
                                          }
                                          className="px-3 py-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-bold disabled:opacity-40 cursor-pointer"
                                        >
                                          {t('Disqualify', 'استبعاد')}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={submitting || !eligible}
                                          onClick={() =>
                                            void handleAwardTender(selectedTender.id, bid.id)
                                          }
                                          className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                                        >
                                          <Award className="w-3.5 h-3.5" />
                                          <span>{t('Award Full Tender', 'ترسية كاملة')}</span>
                                        </button>
                                      </>
                                    ) : (
                                      <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${USER_ROLE_CLASS_BADGES[userAccess.roleClass].tone}`}>
                                        {userAccess.isReadOnlyViewer
                                          ? t('Read-Only Viewer · Award Locked', 'مشاهد للقراءة فقط · الترسية مغلقة')
                                          : t('Maker-Checker SoD · Checker/Admin Required to Award', 'حوكمة صانع-مدقق · الترسية تتطلب مدققاً أو مديراً')}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: CREATE & MANAGE TENDERS                                   */}
      {/* ================================================================ */}
      {activeTab === 'MANAGE_TENDERS' && (
        <div className="space-y-5">
          {!viewerCanIssue ? (
            <div className="lightable-card rounded-2xl p-6 flex items-start gap-3 border-amber-500/40">
              <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-extrabold text-sm">
                  {userAccess.isReadOnlyViewer
                    ? t('Read-Only Viewer Role — Tender Creation Disabled', 'دور المشاهد للقراءة فقط — إصدار المناقصات معطل')
                    : userAccess.roleClass === 'CHECKER'
                      ? t('Checker / Approver Role — Use Evaluation Tab to Award', 'دور المدقق / المعتمد — استخدم تبويب التقييم للترسية')
                      : t(
                          'Tender Issuance Restricted to Authorized Issuer Organizations',
                          'إصدار المناقصات مقتصر على الجهات الطارحة المخولة'
                        )}
                </div>
                <p className="text-slate-400">
                  {userAccess.isReadOnlyViewer || userAccess.roleClass === 'CHECKER'
                    ? t(
                        `Active role (${userAccess.roleClass}) follows Maker-Checker segregation and cannot draft or publish new tenders.`,
                        `الدور الحالي (${userAccess.roleClass}) يخضع لحوكمة صانع-مدقق ولا يملك صلاحية إصدار مناقصات جديدة.`
                      )
                    : t(
                        'Your account is scoped as a carrier/vendor. Switch to the Bidding Workbench to review open tenders and submit structured bids.',
                        'حسابك مصنف كناقل/مورد. انتقل إلى منصة العطاءات لاستعراض المناقصات المفتوحة وتقديم العطاءات.'
                      )}
                </p>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleCreateTender}
              className="lightable-card rounded-2xl p-5 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-amber-300">
                    {isStrictUnNgo
                      ? t('Issue New Humanitarian Tender (4-Step Wizard)', 'إصدار مناقصة إغاثية جديدة (معالج من 4 خطوات)')
                      : isStrictCommercial
                        ? t('Issue New Commercial Freight Tender (4-Step Wizard)', 'إصدار مناقصة نقل تجاري جديدة (معالج من 4 خطوات)')
                        : t('Issue New Freight / Humanitarian Tender (4-Step Wizard)', 'إصدار مناقصة نقل أو إغاثة جديدة (معالج من 4 خطوات)')}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {viewerPersona === 'ISSUER_NGO'
                      ? t(
                        '0% platform fee, FM-Sheet manifest import, customs exemptions, and Maker-Checker sealed-bid evaluation across 4 steps.',
                        'عمولة 0%، استيراد منافيست FM-Sheet، الإعفاءات الجمركية، وتقييم العطاءات المختومة بموافقة صانع-مدقق خلال 4 خطوات.'
                      )
                      : isStrictCommercial
                        ? t(
                          'Configure origin/destination ports, multi-unit cargo manifest, commercial rate card, and bidder document pack in 4 steps.',
                          'حدّد الموانئ والمنافيست وبطاقة الأسعار التجارية وحزمة مستندات المناقصة خلال 4 خطوات.'
                        )
                        : t(
                          'Complete all 4 steps including origin/destination ports, cargo manifest, rate card, and Publish Documents & Attachments.',
                          'أكمل الخطوات الأربع بما فيها الموانئ ومنافيست الشحن وبطاقة الأسعار ونشر المستندات والمرفقات.'
                        )}
                  </p>
                </div>
              </div>

              {/* Phase 12 4-Step Obsidian/Amber Wizard Stepper */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                {(
                  [
                    { n: 1, en: '1. Mode & Origin/Dest', ar: '1. النمط والموانئ' },
                    { n: 2, en: '2. Cargo / Units / Manifest', ar: '2. الشحنة ومنافيست FM' },
                    { n: 3, en: '3. Rate Card & Exemptions', ar: '3. بطاقة الأسعار والأهلية' },
                    { n: 4, en: '4. Publish Documents & Attachments', ar: '4. نشر المستندات والمرفقات' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.n}
                    type="button"
                    onClick={() => setWizardStep(st.n)}
                    className={`rounded-xl border px-3 py-2.5 text-start font-extrabold cursor-pointer transition-colors ${wizardStep === st.n
                      ? 'border-amber-400 bg-amber-500 text-slate-950'
                      : wizardStep > st.n
                        ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-amber-500/40'
                      }`}
                  >
                    {t(st.en, st.ar)}
                  </button>
                ))}
              </div>

              {wizardStep === 1 && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                    <div className="space-y-1 text-xs">
                      {canSwitchIssuerFilter ? (
                        <ObsidianSelect
                          locale={isAr ? 'ar' : 'en'}
                          label={t('Issuer Track', 'فئة الجهة المصدرة')}
                          value={formIssuerType}
                          onChange={(val) => handleIssuerTypeChange(val as TenderIssuerType)}
                          options={[
                            {
                              value: 'UN_NGO',
                              label: isAr ? TENDER_ISSUER_LABELS.UN_NGO.ar : TENDER_ISSUER_LABELS.UN_NGO.en,
                            },
                            {
                              value: 'SHIPPER_COMPANY',
                              label: isAr
                                ? TENDER_ISSUER_LABELS.SHIPPER_COMPANY.ar
                                : TENDER_ISSUER_LABELS.SHIPPER_COMPANY.en,
                            },
                          ]}
                        />
                      ) : (
                        <>
                          <span className="font-bold block">{t('Issuer Track', 'فئة الجهة المصدرة')}</span>
                          <div className="w-full rounded-xl border border-amber-500/35 bg-slate-950/80 px-3 py-2 text-xs font-extrabold text-amber-300 flex items-center justify-between gap-2">
                            <span>
                              {formIssuerType === 'UN_NGO'
                                ? isAr
                                  ? TENDER_ISSUER_LABELS.UN_NGO.ar
                                  : TENDER_ISSUER_LABELS.UN_NGO.en
                                : isAr
                                  ? TENDER_ISSUER_LABELS.SHIPPER_COMPANY.ar
                                  : TENDER_ISSUER_LABELS.SHIPPER_COMPANY.en}
                            </span>
                            <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          </div>
                        </>
                      )}
                    </div>

                    <label className="space-y-1 text-xs md:col-span-2">
                      <span className="font-bold">{t('Tender Title', 'عنوان المناقصة')}</span>
                      <input
                        type="text"
                        required
                        value={formTitle}
                        onChange={(e) => setFormTitle(e.target.value)}
                        placeholder={fieldPlaceholders.tenderTitle}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2 text-xs"
                      />
                    </label>

                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Tender Type', 'نوع المناقصة')}
                        value={formTenderType}
                        onChange={(val) => setFormTenderType(val as TenderType)}
                        allowOther
                        customPlaceholder={t('Specify custom tender type...', 'أدخل نوع مناقصة مخصص...')}
                        options={TENDER_TYPES.map((tt) => ({
                          value: tt,
                          label: isAr ? TENDER_TYPE_LABELS[tt].ar : TENDER_TYPE_LABELS[tt].en,
                        }))}
                      />
                    </div>

                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Cluster / Sector', 'القطاع / الكتلة')}
                        value={formSector}
                        onChange={(val) => setFormSector(val as TenderClusterOrSector)}
                        allowOther
                        customPlaceholder={t('Specify custom sector / cluster...', 'أدخل قطاعاً أو كتلة مخصصة...')}
                        options={availableSectors.map((sec) => ({
                          value: sec,
                          label: isAr ? TENDER_SECTOR_LABELS[sec].ar : TENDER_SECTOR_LABELS[sec].en,
                        }))}
                      />
                    </div>

                    <label className="space-y-1 text-xs">
                      <span className="font-bold">
                        {t('Donor / Grant / Cost Center Ref', 'مرجع المانح / المنحة / مركز التكلفة')}
                      </span>
                      <input
                        type="text"
                        value={formDonorRef}
                        onChange={(e) => setFormDonorRef(e.target.value)}
                        placeholder={fieldPlaceholders.referenceId}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2 text-xs"
                      />
                    </label>

                    <div>
                      <GlobalPortCombobox
                        value={formOriginPortCode}
                        onChange={(code, port) => {
                          setFormOriginPortCode(code);
                          if (port) setFormOrigin(isAr ? port.name_ar : port.name_en);
                        }}
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Origin Port / Airport / Border *', 'ميناء / مطار / منفذ الانطلاق *')}
                        compact
                      />
                    </div>

                    <div>
                      <GlobalPortCombobox
                        value={formDestPortCode}
                        onChange={(code, port) => {
                          setFormDestPortCode(code);
                          if (port) setFormDestination(isAr ? port.name_ar : port.name_en);
                        }}
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Destination Port / Airport / Checkpoint *', 'ميناء / مطار / نقطة التسليم *')}
                        compact
                      />
                    </div>

                    <label className="space-y-1 text-xs">
                      <span className="font-bold">{t('Submission Deadline', 'آخر موعد للعطاءات')}</span>
                      <input
                        type="date"
                        value={formDeadline}
                        onChange={(e) => setFormDeadline(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2 text-xs"
                      />
                    </label>

                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Pricing Mode (All 9 Modes)', 'نموذج التسعير (9 نماذج)')}
                        value={formPricingMode}
                        onChange={(val) => setFormPricingMode(val as TruckPricingMode)}
                        allowOther
                        customPlaceholder={t('Specify custom pricing mode...', 'أدخل نموذج تسعير مخصص...')}
                        options={PRICING_MODES.map((m) => ({
                          value: m,
                          label: isAr ? TRUCK_PRICING_MODE_LABELS[m].ar : TRUCK_PRICING_MODE_LABELS[m].en,
                        }))}
                      />
                    </div>

                    <div>
                      <ObsidianSelect
                        locale={isAr ? 'ar' : 'en'}
                        label={t('Currency', 'العملة')}
                        value={formCurrency}
                        onChange={(val) => setFormCurrency(val as CurrencyCode)}
                        options={CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
                      />
                    </div>

                    <label className="space-y-1 text-xs">
                      <span className="font-bold">{t('Estimated Budget (USD)', 'الميزانية التقديرية ($)')}</span>
                      <input
                        type="number"
                        min={100}
                        value={formBudgetUsd}
                        onChange={(e) => setFormBudgetUsd(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2 text-xs"
                      />
                    </label>
                  </div>

                  {/* Dynamic Cargo Quantities & Unit Mix (Step 1) */}
                  <DynamicQuantitySlotsField
                    locale={isAr ? 'ar' : 'en'}
                    tenantType={effectiveTenantType}
                    slots={formQuantitySlots}
                    onChange={setFormQuantitySlots}
                    readOnly={userAccess.isReadOnlyViewer}
                    showEscrow1010Badge
                    compact
                  />

                  {/* Multi-Lot Convoy Breakdown Builder (Step 1) */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold">
                        {t('Multi-Lot Convoy Breakdown', 'تفصيل الحزم والقوافل (Lots)')}
                      </span>
                      <button
                        type="button"
                        onClick={handleAddLot}
                        className="px-3 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>{t('Add Lot', 'إضافة حزمة')}</span>
                      </button>
                    </div>
                    <div className="space-y-2">
                      {formLots.map((lot, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-1 md:grid-cols-6 gap-2 rounded-xl border border-[var(--border-subtle)] p-2.5 text-xs items-center"
                        >
                          <input
                            type="text"
                            value={lot.lot_code}
                            onChange={(e) =>
                              setFormLots((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, lot_code: e.target.value } : x))
                              )
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-2 py-1.5 font-mono"
                          />
                          <input
                            type="text"
                            value={lot.origin}
                            onChange={(e) =>
                              setFormLots((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, origin: e.target.value } : x))
                              )
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-2 py-1.5"
                          />
                          <input
                            type="text"
                            value={lot.destination}
                            onChange={(e) =>
                              setFormLots((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, destination: e.target.value } : x
                                )
                              )
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-2 py-1.5"
                          />
                          <input
                            type="number"
                            min={1}
                            value={lot.trucks_required}
                            onChange={(e) =>
                              setFormLots((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? { ...x, trucks_required: Math.max(1, Number(e.target.value || 1)) }
                                    : x
                                )
                              )
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-2 py-1.5"
                          />
                          <input
                            type="number"
                            min={0}
                            value={Math.round(lot.estimated_budget_cents / 100)}
                            onChange={(e) =>
                              setFormLots((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? { ...x, estimated_budget_cents: Math.round(Number(e.target.value || 0) * 100) }
                                    : x
                                )
                              )
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-2 py-1.5"
                          />
                          <div className="flex justify-end">
                            {formLots.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setFormLots((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* STEP 2: CARGO / MULTI-UNIT EQUIPMENT & FREIGHT MANIFEST (FM-Sheet) */}
              {wizardStep === 2 && (
                <ManifestAndRateCardBuilder
                  locale={isAr ? 'ar' : 'en'}
                  tenantType={effectiveTenantType}
                  isUnNgoZeroFee={formIssuerType === 'UN_NGO'}
                  equipmentUnits={formEquipmentUnits}
                  onEquipmentUnitsChange={setFormEquipmentUnits}
                  cargoLines={formCargoLines}
                  onCargoLinesChange={(lines) => setFormCargoLines(lines)}
                  pricingLines={formPricingLines}
                  onPricingLinesChange={setFormPricingLines}
                  section="CARGO_MANIFEST"
                  showStickyCalculator
                />
              )}

              {/* STEP 3: MULTI-LINE RATE CARD & BIDDER ELIGIBILITY / EXEMPTIONS */}
              {wizardStep === 3 && (
                <div className="space-y-4">
                  <ManifestAndRateCardBuilder
                    locale={isAr ? 'ar' : 'en'}
                    tenantType={effectiveTenantType}
                    isUnNgoZeroFee={formIssuerType === 'UN_NGO'}
                    equipmentUnits={formEquipmentUnits}
                    onEquipmentUnitsChange={setFormEquipmentUnits}
                    cargoLines={formCargoLines}
                    onCargoLinesChange={(lines) => setFormCargoLines(lines)}
                    pricingLines={formPricingLines}
                    onPricingLinesChange={setFormPricingLines}
                    section="RATE_CARD"
                    showStickyCalculator
                  />

                  {/* Bidder Eligibility & Rules */}
                  <div className="rounded-2xl border border-amber-500/30 bg-slate-950/70 p-4 space-y-3">
                    <div className="text-xs font-extrabold text-amber-400">
                      {t(
                        'Bidder Eligibility Gate & Expense Rules',
                        'شروط أهلية المتقدمين وقواعد المصروفات والسندات'
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="font-bold">
                          {t('Min Certified Fleet Trucks', 'الحد الأدنى للشاحنات المعتمدة')}
                        </span>
                        <input
                          type="number"
                          min={formIssuerType === 'UN_NGO' || formRequireUnNgoStandards ? 5 : 0}
                          max={50}
                          value={formMinCertifiedTrucks}
                          onChange={(e) => setFormMinCertifiedTrucks(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs"
                        />
                      </label>

                      {!isStrictCommercial && (
                        <label className="flex items-center gap-2 pt-4 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={formRequireUnNgoStandards}
                            disabled={formIssuerType === 'UN_NGO'}
                            onChange={(e) => {
                              setFormRequireUnNgoStandards(e.target.checked);
                              if (e.target.checked && Number(formMinCertifiedTrucks) < 5) {
                                setFormMinCertifiedTrucks('5');
                              }
                            }}
                          />
                          <span className="font-bold">
                            {t('Require UN/NGO Standards', 'إلزام معايير UN/NGO')}
                          </span>
                        </label>
                      )}

                      <label className="flex items-center gap-2 pt-4 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formStandbyAllowed}
                          onChange={(e) => setFormStandbyAllowed(e.target.checked)}
                        />
                        <span className="font-bold">
                          {t('Optional 24h Standby Rate', 'السماح بأجر المبيت 24 ساعة')}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 pt-4 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formSanadReimbursable}
                          onChange={(e) => setFormSanadReimbursable(e.target.checked)}
                        />
                        <span className="font-bold">
                          {t('Road Sanad Reimbursable', 'تعويض مصروفات الطريق بسند')}
                        </span>
                      </label>
                    </div>
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formRequireCustoms}
                        onChange={(e) => setFormRequireCustoms(e.target.checked)}
                      />
                      <span className="font-bold">
                        {t(
                          'Require Customs Clearance (Auto-create /customs-portal file on award)',
                          'يتطلب تخليص جمركي (إنشاء ملف جمركي تلقائياً عند الترسية)'
                        )}
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {/* STEP 4: PUBLISH DOCUMENTS & ATTACHMENTS (VERSIONED + SHA-256 + BIDDER DOWNLOAD AUDIT) */}
              {wizardStep === 4 && (
                <div className="rounded-2xl border border-amber-500/30 bg-slate-950/80 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-amber-300 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-amber-400" />
                        <span>
                          {t(
                            'Publish Documents & Attachments (Public / Bidder Document Pack)',
                            'نشر مستندات ومرفقات المناقصة (حزمة وثائق المتقدمين)'
                          )}
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400">
                        {t(
                          'Attach versioned RFP_ITB_PACK, BOQ_RATE_TEMPLATE, FREIGHT_MANIFEST, EXEMPTION_CERT, or ADDENDUM files with automatic SHA-256 digest & bidder download tracking.',
                          'أرفق وثائق المناقصة المؤرخة (RFP/ITB، جدول الأسعار، منافيست الشحن، شهادة الإعفاء، الملاحق) مع بصمة SHA-256 وسجل تحميل المتقدمين.'
                        )}
                      </p>
                    </div>
                    <label className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t('Compute SHA-256 from File', 'رفع وحساب SHA-256')}</span>
                      <input
                        type="file"
                        className="hidden"
                        onChange={(e) => void handleStageDocument(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
                    <select
                      value={newDocType}
                      onChange={(e) => setNewDocType(e.target.value as Phase12TenderDocCategory)}
                      className="md:col-span-3 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-amber-300 font-bold"
                    >
                      {(Object.keys(PHASE12_TENDER_DOC_LABELS) as Phase12TenderDocCategory[]).map((dt) => (
                        <option key={dt} value={dt}>
                          {isAr ? PHASE12_TENDER_DOC_LABELS[dt].ar : PHASE12_TENDER_DOC_LABELS[dt].en}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newDocTitle}
                      onChange={(e) => setNewDocTitle(e.target.value)}
                      placeholder={fieldPlaceholders.documentTitle}
                      className="md:col-span-4 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
                    />
                    <input
                      type="text"
                      value={newDocUrl}
                      onChange={(e) => setNewDocUrl(e.target.value)}
                      placeholder="/docs/tenders/attachment.xlsx"
                      dir="ltr"
                      className="md:col-span-3 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => void handleStageDocument(null)}
                      className="md:col-span-2 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 font-extrabold py-2 cursor-pointer"
                    >
                      {t('+ Stage Doc', '+ إضافة مستند')}
                    </button>
                  </div>

                  <div className="space-y-2">
                    {stagedDocuments.map((doc, idx) => (
                      <div
                        key={`${doc.doc_type}-${idx}`}
                        className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 font-mono text-[10px] font-bold">
                              {doc.doc_type}
                            </span>
                            <span className="font-bold text-slate-100">{doc.title}</span>
                            <span className="font-mono text-[10px] text-sky-400">v{doc.version_no}</span>
                          </div>
                          <div className="font-mono text-[10px] text-slate-400 flex flex-wrap gap-3" dir="ltr">
                            <span>SHA-256: {doc.sha256_digest.slice(0, 20)}…</span>
                            <span>Size: {(doc.file_size_bytes / 1024).toFixed(1)} KB</span>
                            <span className="text-emerald-400">Bidder Download Tracking: Enabled</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setStagedDocuments((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-2">
                  {wizardStep > 1 && (
                    <button
                      type="button"
                      onClick={() => setWizardStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
                      className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 text-slate-200 font-bold text-xs cursor-pointer hover:border-amber-500/50"
                    >
                      {t('← Previous Step', 'الخطوة السابقة →')}
                    </button>
                  )}
                  {wizardStep < 4 && (
                    <button
                      type="button"
                      onClick={() => setWizardStep((s) => (s < 4 ? ((s + 1) as 1 | 2 | 3 | 4) : s))}
                      className="px-4 py-2 rounded-xl border border-amber-500/50 bg-amber-500/15 text-amber-300 font-extrabold text-xs cursor-pointer hover:bg-amber-500/25"
                    >
                      {t('Next Step →', '← الخطوة التالية')}
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Gavel className="w-4 h-4" />
                  <span>
                    {submitting
                      ? t('Publishing Tender...', 'جاري نشر المناقصة...')
                      : t('Publish Tender & Document Pack', 'نشر المناقصة وحزمة المستندات')}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: CARRIER / 3PL BIDDING WORKBENCH                           */}
      {/* ================================================================ */}
      {activeTab === 'BIDDING_WORKBENCH' && (
        <div className="space-y-5">
          {/* Fleet Certification Status Banner */}
          {fleetElig && (
            <div
              className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 ${fleetElig.eligible
                ? 'border-emerald-500/40 bg-emerald-500/10'
                : 'border-rose-500/40 bg-rose-500/10'
                }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-extrabold text-sm">
                  {fleetElig.eligible ? (
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 text-rose-400" />
                  )}
                  <span>
                    {t(
                      `Your Registered Fleet: ${fleetElig.certified_trucks_count} / 5+ Certified Trucks (${fleetElig.total_fleet_trucks} active)`,
                      `أسطولك المسجل: ${fleetElig.certified_trucks_count} / 5+ شاحنات معتمدة (${fleetElig.total_fleet_trucks} نشطة)`
                    )}
                  </span>
                </div>
                <div className="text-xs text-slate-300">
                  {fleetElig.eligible
                    ? t(
                      'Your organization meets the UN/NGO >= 5 certified fleet trucks and compliance threshold to bid on all UN/NGO & commercial tenders.',
                      'منظمتك تستوفي شرط >= 5 شاحنات معتمدة ومعايير UN/NGO لتقديم العطاءات على جميع مناقصات الأمم المتحدة والشركات.'
                    )
                    : (isAr && fleetElig.reasons_ar?.length
                      ? fleetElig.reasons_ar
                      : fleetElig.reasons
                    ).join(' · ')}
                </div>
              </div>
              {!fleetElig.eligible && (
                <div className="flex flex-wrap gap-2">
                  <Link
                    href="/truck-portal"
                    className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Truck className="w-3.5 h-3.5" />
                    <span>{t('Register & Certify More Trucks', 'تسجيل وتوثيق شاحنات إضافية')}</span>
                  </Link>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Open Tenders Selector */}
            <div className="lg:col-span-5 space-y-2.5">
              <div className="text-xs font-extrabold text-slate-400 uppercase">
                {t('Open Tenders Board', 'المناقصات المفتوحة للعطاءات')}
              </div>
              {tenders.filter((td) => td.status === 'PUBLISHED' || td.status === 'BIDDING_OPEN')
                .length === 0 ? (
                <div className="lightable-card rounded-2xl p-6 text-xs text-slate-400 text-center">
                  {t('No open tenders accepting bids right now.', 'لا توجد مناقصات مفتوحة حالياً.')}
                </div>
              ) : (
                tenders
                  .filter((td) => td.status === 'PUBLISHED' || td.status === 'BIDDING_OPEN')
                  .map((td) => {
                    const elig = overview?.eligibility_by_tender_id[td.id];
                    const active = bidTenderId === td.id;
                    return (
                      <button
                        key={td.id}
                        type="button"
                        onClick={() => {
                          setBidTenderId(td.id);
                          setBidSelectedLots(td.lots.map((l) => l.lot_code));
                        }}
                        className={`w-full text-start rounded-2xl border p-3.5 cursor-pointer ${active
                          ? 'border-amber-500 bg-amber-500/10'
                          : 'border-[var(--border-subtle)] lightable-card hover:border-amber-500/40'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold text-amber-400">
                            {td.tender_number}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${elig?.eligible
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-rose-500/15 text-rose-400'
                              }`}
                          >
                            {elig?.eligible
                              ? t('Eligible to Bid', 'مؤهل لتقديم العطاء')
                              : t('Blocked: Ineligible', 'محظور: غير مستوفٍ للشروط')}
                          </span>
                        </div>
                        <div className="font-bold text-sm mt-1">{td.title}</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {td.origin} → {td.destination} · {formatMoney(td.estimated_budget_cents)}
                        </div>
                        <div className="text-[11px] text-amber-300 mt-1.5 font-semibold">
                          {t(
                            `Requires >= ${td.min_certified_trucks} certified trucks`,
                            `يتطلب >= ${td.min_certified_trucks} شاحنات معتمدة`
                          )}
                          {td.require_un_ngo_standards
                            ? t(' + UN/NGO Standards', ' + معايير UN/NGO')
                            : ''}
                        </div>
                      </button>
                    );
                  })
              )}
            </div>

            {/* Structured Bid Form */}
            <div className="lg:col-span-7">
              {bidTargetTender ? (
                <form
                  onSubmit={handleSubmitBid}
                  className="lightable-card rounded-2xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs text-amber-400 font-bold">
                        {bidTargetTender.tender_number}
                      </div>
                      <h3 className="text-base font-extrabold">{bidTargetTender.title}</h3>
                    </div>
                    <span className="text-xs font-bold text-slate-400">
                      {t('Budget:', 'الميزانية:')}{' '}
                      {formatMoney(bidTargetTender.estimated_budget_cents)}
                    </span>
                  </div>

                  {bidTargetEligibility && !bidTargetEligibility.eligible && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-300 space-y-1.5">
                      <div className="font-extrabold flex items-center gap-1.5">
                        <Lock className="w-4 h-4" />
                        <span>
                          {t(
                            'Bid Submission Blocked by UN/NGO Fleet Eligibility Gate',
                            'تم حظر تقديم العطاء بواسطة بوابة أهلية أسطول UN/NGO'
                          )}
                        </span>
                      </div>
                      {(isAr && bidTargetEligibility.reasons_ar?.length
                        ? bidTargetEligibility.reasons_ar
                        : bidTargetEligibility.reasons
                      ).map((r, i) => (
                        <div key={i}>• {r}</div>
                      ))}
                      <div className="pt-1">
                        <Link
                          href="/truck-admin"
                          className="underline font-bold text-amber-300"
                        >
                          {t(
                            'Go to Fleet Admin to register and certify >= 5 trucks →',
                            'انتقل إلى إدارة الأسطول لتسجيل وتوثيق 5+ شاحنات ←'
                          )}
                        </Link>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="space-y-1">
                      <span className="font-bold">
                        {t('Unit Rate (USD)', 'سعر الوحدة ($)')}
                      </span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={bidUnitRateUsd}
                        onChange={(e) => setBidUnitRateUsd(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold">
                        {t('Total Bid Amount (USD)', 'إجمالي قيمة العطاء ($)')}
                      </span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={bidTotalUsd}
                        onChange={(e) => setBidTotalUsd(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold">
                        {t('Offered Trucks Count', 'عدد الشاحنات المعروضة')}
                      </span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={bidOfferedTrucks}
                        onChange={(e) => setBidOfferedTrucks(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold">
                        {t('Transit Time (Days)', 'مدة التوصيل (أيام)')}
                      </span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={bidTransitDays}
                        onChange={(e) => setBidTransitDays(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="font-bold">
                        {t('Optional 24h Standby Rate (USD/24h)', 'أجر المبيت الاختياري (دولار/24 ساعة)')}
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={bidStandby24hUsd}
                        onChange={(e) => setBidStandby24hUsd(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2"
                      />
                    </label>
                  </div>

                  {/* Assign Certified Trucks */}
                  {overview && overview.viewer_trucks.length > 0 && (
                    <div className="space-y-1.5 text-xs">
                      <div className="font-bold">
                        {t('Assign Registered Certified Trucks', 'تعيين الشاحنات المسجلة المعتمدة')}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                        {overview.viewer_trucks.map((tr) => {
                          const checked = bidAssignedTruckIds.includes(tr.id);
                          return (
                            <label
                              key={tr.id}
                              className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setBidAssignedTruckIds((prev) =>
                                    e.target.checked
                                      ? [...prev, tr.id]
                                      : prev.filter((id) => id !== tr.id)
                                  )
                                }
                              />
                              <span className="font-mono font-bold">{tr.plate}</span>
                              <span className="text-slate-400 truncate">{tr.type}</span>
                              {tr.certified && (
                                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 ms-auto" />
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* UN/NGO Compliance Attestations */}
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 space-y-2 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bidNoCommingling}
                        onChange={(e) => setBidNoCommingling(e.target.checked)}
                      />
                      <span className="font-bold">
                        {t(
                          'Dedicated Humanitarian Cargo Attestation (No commercial commingling)',
                          'التعهد بتخصيص الشاحنات للإغاثة الإنسانية (عدم خلط البضائع التجارية)'
                        )}
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bidDeconfliction}
                        onChange={(e) => setBidDeconfliction(e.target.checked)}
                      />
                      <span className="font-bold">
                        {t(
                          'Humanitarian Corridor Deconfliction & GPS Safety Telemetry Ready',
                          'جاهزية تصاريح فض الاشتباك والتتبع المباشر عبر GPS ومعايير السلامة'
                        )}
                      </span>
                    </label>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="font-bold">{t('Technical Proposal Notes', 'ملاحظات العرض الفني')}</span>
                    <textarea
                      rows={2}
                      value={bidNotes}
                      onChange={(e) => setBidNotes(e.target.value)}
                      placeholder={t(
                        'Fleet dispatch schedule, cold-chain backup, border readiness...',
                        'خطة الانطلاق، تجهيز سلسلة التبريد، الجاهزية الحدودية...'
                      )}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] px-3 py-2"
                    />
                  </label>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={submitting || Boolean(bidTargetEligibility && !bidTargetEligibility.eligible)}
                      className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
                    >
                      <Gavel className="w-4 h-4" />
                      <span>
                        {submitting
                          ? t('Submitting Bid...', 'جاري تقديم العطاء...')
                          : t('Submit Qualified Bid', 'تقديم العطاء المؤهل')}
                      </span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="lightable-card rounded-2xl p-8 text-center text-xs text-slate-400">
                  {t(
                    'Select an open tender from the left panel to review eligibility and submit a bid.',
                    'اختر مناقصة مفتوحة من القائمة الجانبية للتحقق من الأهلية وتقديم عطائك.'
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="space-y-5">
        <div className="lightable-card rounded-2xl p-5 border border-amber-500/25 bg-slate-950/75 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              {(tenantNameEn || tenantNameAr || resolvedDbBadge) && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  {(tenantNameEn || tenantNameAr) && (
                    <span className="px-2.5 py-0.5 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-300 font-extrabold">
                      {t(tenantNameEn || tenantSlug || '', tenantNameAr || tenantNameEn || tenantSlug || '')}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-300 font-bold">
                    {viewerPersona}
                  </span>
                  {resolvedDbBadge && (
                    <span className="px-2 py-0.5 rounded-lg border border-emerald-500/35 bg-emerald-950/40 text-emerald-300 inline-flex items-center gap-1 font-bold" dir="ltr">
                      <Database className="w-3 h-3 shrink-0" />
                      <span>{resolvedDbBadge}</span>
                    </span>
                  )}
                </div>
              )}
              <h2 className="text-lg font-extrabold flex items-center gap-2 text-slate-100">
                <Gavel className="w-5 h-5 text-amber-500 shrink-0" />
                <span>{t(personaMeta.deskTitleEn, personaMeta.deskTitleAr)}</span>
              </h2>
              <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
                {t(personaMeta.deskSubtitleEn, personaMeta.deskSubtitleAr)}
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
                  onClick={() => setActiveTab(item.id as TendersTab)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${isAct
                    ? 'bg-amber-500 text-slate-950 border-amber-500'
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
      portalId="tenders-portal"
      portalTitle={t(personaMeta.deskTitleEn, personaMeta.deskTitleAr)}
      portalSubtitle={t(personaMeta.deskSubtitleEn, personaMeta.deskSubtitleAr)}
      portalIcon={<Gavel className="w-5 h-5 text-amber-400" />}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as TendersTab)}
      breadcrumbs={[
        { label: t('Trucker OS', 'تراكر أُو إس'), href: '/' },
        ...(tenantSlug ? [{ label: tenantSlug, href: `/${tenantSlug}` }] : []),
        {
          label: viewerCanIssue
            ? t('Tendering', 'المناقصات والعطاءات')
            : t('Tenders & Bids', 'المناقصات وتقديم العطاءات'),
        },
      ]}
      navItems={navItems}
      headerActions={headerActionsNode}
    >
      {mainContent}
    </PortalSidebarShell>
  );
}
