'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileText,
  Filter,
  Gavel,
  Globe2,
  KeyRound,
  PlusCircle,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Stamp,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  CUSTOMS_CLEARANCE_MODE_LABELS,
  CUSTOMS_CORRIDOR_REGIME_LABELS,
  CUSTOMS_LANE_LABELS,
  CUSTOMS_PORTS_AND_CROSSINGS,
  CUSTOMS_STAGE_LABELS,
  CUSTOMS_STAGE_ORDER,
  CURRENCY_CODES,
  CURRENCY_SPECS,
  GLOBAL_CURRENCY_CODES,
  YEMEN_GCC_CURRENCY_CODES,
  type CurrencyCode,
  type CustomsAuthorizationStatus,
  type CustomsBrokerProfile,
  type CustomsClearanceMode,
  type CustomsClearanceRecord,
  type CustomsClearanceStage,
  type CustomsCorridorRegime,
  type CustomsLaneStatus,
  type CustomsReadinessChecklist,
  type ShipmentOfficialVoucher,
  type ShipmentProofBundle,
  type ShipmentSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { PortalSidebarShell } from './PortalSidebarShell';
import { ShipmentExpensesAndProofModal } from './ShipmentExpensesAndProofModal';

type CustomsTab = 'QUEUE' | 'WORKSPACE' | 'BROKER_AUTH' | 'VOUCHERS_PROOF';

interface CustomsClearanceConsoleProps {
  tenantSlug?: string;
}

interface ClearanceQueueItem {
  shipment_id: string;
  reference_code: string;
  title_en: string;
  title_ar: string;
  route: string;
  route_ar?: string;
  status: string;
  shipper_slug?: string;
  shipper_name_en?: string;
  shipper_name_ar?: string;
  assigned_carrier_slug?: string;
  assigned_carrier_name_en?: string;
  assigned_truck_plate?: string;
  rate_cents: number;
  commodity_category?: string;
  official_vouchers: ShipmentOfficialVoucher[];
  proof_bundle: ShipmentProofBundle;
  customs_clearance: CustomsClearanceRecord;
  readiness_warnings: string[];
}

interface AvailableShipmentOption {
  id: string;
  ref: string;
  title_en: string;
  title_ar: string;
  route: string;
  route_ar?: string;
  shipper_slug?: string;
  status: string;
}

interface RegisteredBrokerSummary {
  user_id: string;
  full_name_en: string;
  full_name_ar: string;
  email: string;
  phone: string;
  tenant_slug: string;
  tenant_name_en: string;
  tenant_name_ar: string;
  broker_profile: CustomsBrokerProfile;
}

const REGIME_KEYS: CustomsCorridorRegime[] = [
  'YEMEN_PORT_BORDER',
  'GCC_CROSS_BORDER',
  'BONDED_TRANSIT',
  'UN_NGO_EXEMPT',
];

const MODE_KEYS: CustomsClearanceMode[] = [
  'DOOR_TO_DOOR_DDP',
  'PORT_TO_DOOR',
  'BONDED_SEALED',
  'EXEMPTION_RELIEF',
];

const LANE_KEYS: CustomsLaneStatus[] = ['GREEN', 'YELLOW', 'RED', 'EXEMPT'];

const LANE_STYLE: Record<CustomsLaneStatus, string> = {
  GREEN: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
  YELLOW: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
  RED: 'bg-rose-500/15 text-rose-400 border-rose-500/40',
  EXEMPT: 'bg-sky-500/15 text-sky-400 border-sky-500/40',
};

const AUTH_STYLE: Record<CustomsAuthorizationStatus, string> = {
  AUTHORIZED: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
  PENDING_AUTHORIZATION: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
  REVOKED: 'bg-rose-500/15 text-rose-400 border-rose-500/40',
};

export function CustomsClearanceConsole({ tenantSlug }: CustomsClearanceConsoleProps) {
  const { t, locale, authFetch, user, authLoading, formatMoney } = useTrucker();
  const router = useRouter();
  const isAr = locale === 'ar';

  const [activeTab, setActiveTab] = useState<CustomsTab>('QUEUE');
  const [clearances, setClearances] = useState<ClearanceQueueItem[]>([]);
  const [availableShipments, setAvailableShipments] = useState<AvailableShipmentOption[]>([]);
  const [registeredBrokers, setRegisteredBrokers] = useState<RegisteredBrokerSummary[]>([]);
  const [stats, setStats] = useState({
    total_files: 0,
    in_review_or_hold: 0,
    released_or_gate_out: 0,
    pending_broker_auth: 0,
  });
  const [viewerIsBroker, setViewerIsBroker] = useState(false);
  const [viewerIsCarrierOnly, setViewerIsCarrierOnly] = useState(false);
  const [viewerCanInitialize, setViewerCanInitialize] = useState(false);
  const [viewerCanAuthorizeBroker, setViewerCanAuthorizeBroker] = useState(false);
  const [viewerCanEditDeclaration, setViewerCanEditDeclaration] = useState(false);
  const [viewerBrokerProfile, setViewerBrokerProfile] = useState<CustomsBrokerProfile | null>(null);

  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [regimeFilter, setRegimeFilter] = useState<string>('ALL');
  const [laneFilter, setLaneFilter] = useState<string>('ALL');

  // Initialize new customs file state
  const [initOpen, setInitOpen] = useState(false);
  const [initShipmentId, setInitShipmentId] = useState('');
  const [initRegime, setInitRegime] = useState<CustomsCorridorRegime>('YEMEN_PORT_BORDER');
  const [initPort, setInitPort] = useState<string>('Aden Port');
  const [initMode, setInitMode] = useState<CustomsClearanceMode>('DOOR_TO_DOOR_DDP');
  const [initBrokerUserId, setInitBrokerUserId] = useState('');
  const [initDeclarationNo, setInitDeclarationNo] = useState('');

  // Workspace editor state for selected shipment
  const [edRegime, setEdRegime] = useState<CustomsCorridorRegime>('YEMEN_PORT_BORDER');
  const [edPort, setEdPort] = useState('Aden Port');
  const [edMode, setEdMode] = useState<CustomsClearanceMode>('DOOR_TO_DOOR_DDP');
  const [edDeclarationNo, setEdDeclarationNo] = useState('');
  const [edAcdRef, setEdAcdRef] = useState('');
  const [edHsCodes, setEdHsCodes] = useState('');
  const [edOriginCertRef, setEdOriginCertRef] = useState('');
  const [edExemptionRef, setEdExemptionRef] = useState('');
  const [edBondedSeal, setEdBondedSeal] = useState('');
  const [edStage, setEdStage] = useState<CustomsClearanceStage>('DOCS_PENDING');
  const [edLane, setEdLane] = useState<CustomsLaneStatus>('YELLOW');
  const [edReadiness, setEdReadiness] = useState<CustomsReadinessChecklist>({
    invoice_ready: false,
    packing_list_ready: false,
    bol_waybill_ready: false,
    origin_cert_ready: false,
    exemption_or_permit_ready: false,
  });
  const [edNote, setEdNote] = useState('');

  // Broker authorization form
  const [authBrokerId, setAuthBrokerId] = useState('');
  const [authBrokerName, setAuthBrokerName] = useState('');
  const [authBrokerLicense, setAuthBrokerLicense] = useState('');
  const [authNote, setAuthNote] = useState('');

  // Inline official Sanad customs voucher form + full modal
  const [sanadNumber, setSanadNumber] = useState('');
  const [sanadAuthority, setSanadAuthority] = useState('Yemen Customs Authority — Aden Port');
  const [sanadCategory, setSanadCategory] = useState<'BORDER_CUSTOMS' | 'PORT_GATE_FEE'>('BORDER_CUSTOMS');
  const [sanadAmount, setSanadAmount] = useState('');
  const [sanadCurrency, setSanadCurrency] = useState<CurrencyCode>('USD');
  const [sanadNotes, setSanadNotes] = useState('');
  const [expenseModalShipment, setExpenseModalShipment] = useState<ShipmentSummary | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (tenantSlug) qs.set('tenant_slug', tenantSlug);
      const res = await authFetch(`/v2/customs/clearances${qs.toString() ? `?${qs.toString()}` : ''}`);
      if (res.status === 401) {
        const next = typeof window !== 'undefined' ? window.location.pathname : '/customs-portal';
        router.replace(`/login?next=${encodeURIComponent(next)}`);
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setFeedback({
          kind: 'err',
          text: String(err.detail || t('Unable to load customs workspace.', 'تعذر تحميل بوابة التخليص الجمركي.')),
        });
        return;
      }
      const data = await res.json();
      const rows = (data.clearances || []) as ClearanceQueueItem[];
      setClearances(rows);
      setAvailableShipments((data.available_shipments || []) as AvailableShipmentOption[]);
      setRegisteredBrokers((data.registered_brokers || []) as RegisteredBrokerSummary[]);
      if (data.stats) setStats(data.stats);
      const isBrokerFlag = Boolean(data.viewer_is_broker);
      const isCarrierOnlyFlag = Boolean(data.viewer_is_carrier_only);
      setViewerIsBroker(isBrokerFlag);
      setViewerIsCarrierOnly(isCarrierOnlyFlag);
      setViewerCanInitialize(
        data.viewer_can_initialize !== undefined
          ? Boolean(data.viewer_can_initialize)
          : !isBrokerFlag && !isCarrierOnlyFlag
      );
      setViewerCanAuthorizeBroker(
        data.viewer_can_authorize_broker !== undefined
          ? Boolean(data.viewer_can_authorize_broker)
          : !isBrokerFlag && !isCarrierOnlyFlag
      );
      setViewerCanEditDeclaration(
        data.viewer_can_edit_declaration !== undefined
          ? Boolean(data.viewer_can_edit_declaration)
          : !isCarrierOnlyFlag
      );
      setViewerBrokerProfile(data.viewer_broker_profile || null);
      if (isCarrierOnlyFlag) {
        setActiveTab((prev) => (prev === 'BROKER_AUTH' ? 'QUEUE' : prev));
      }

      setSelectedId((prev) => {
        if (prev && rows.some((r) => r.shipment_id === prev)) return prev;
        return rows[0]?.shipment_id || '';
      });
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error while loading customs declarations.', 'خطأ في الاتصال أثناء تحميل ملفات التخليص.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, router, t, tenantSlug]);

  useEffect(() => {
    if (!authLoading) {
      if (!user) {
        const next = typeof window !== 'undefined' ? window.location.pathname : '/customs-portal';
        router.replace(`/login?next=${encodeURIComponent(next)}`);
      } else {
        void loadWorkspace();
      }
    }
  }, [authLoading, user, router, loadWorkspace]);

  const selectedItem = useMemo(
    () => clearances.find((c) => c.shipment_id === selectedId) || clearances[0] || null,
    [clearances, selectedId]
  );

  // Sync editor form whenever selected clearance changes
  useEffect(() => {
    if (!selectedItem) return;
    const cc = selectedItem.customs_clearance;
    setEdRegime(cc.corridor_regime);
    setEdPort(cc.port_or_crossing || 'Aden Port');
    setEdMode(cc.clearance_mode);
    setEdDeclarationNo(cc.declaration_number || '');
    setEdAcdRef(cc.acd_reference || '');
    setEdHsCodes((cc.hs_codes || []).join(', '));
    setEdOriginCertRef(cc.certificate_of_origin_ref || '');
    setEdExemptionRef(cc.exemption_or_conformity_ref || '');
    setEdBondedSeal(cc.bonded_seal_number || '');
    setEdStage(cc.clearance_stage);
    setEdLane(cc.lane_status);
    setEdReadiness({
      invoice_ready: Boolean(cc.readiness?.invoice_ready),
      packing_list_ready: Boolean(cc.readiness?.packing_list_ready),
      bol_waybill_ready: Boolean(cc.readiness?.bol_waybill_ready),
      origin_cert_ready: Boolean(cc.readiness?.origin_cert_ready),
      exemption_or_permit_ready: Boolean(cc.readiness?.exemption_or_permit_ready),
    });
    setAuthBrokerId(cc.assigned_broker_user_id || '');
    setAuthBrokerName(cc.assigned_broker_name || '');
    setAuthBrokerLicense(cc.broker_license || '');
  }, [selectedItem]);

  const filteredClearances = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return clearances.filter((item) => {
      const cc = item.customs_clearance;
      if (stageFilter !== 'ALL' && cc.clearance_stage !== stageFilter) return false;
      if (regimeFilter !== 'ALL' && cc.corridor_regime !== regimeFilter) return false;
      if (laneFilter !== 'ALL' && cc.lane_status !== laneFilter) return false;
      if (q) {
        const hay = [
          item.reference_code,
          item.title_en,
          item.title_ar,
          item.shipper_name_en || '',
          item.shipper_name_ar || '',
          cc.declaration_number || '',
          cc.acd_reference || '',
          cc.port_or_crossing || '',
          cc.assigned_broker_name || '',
          cc.broker_license || '',
          ...(cc.hs_codes || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clearances, searchTerm, stageFilter, regimeFilter, laneFilter]);

  const liveReadinessWarnings = useMemo(() => {
    const warnings: string[] = [];
    if (!edReadiness.invoice_ready)
      warnings.push(t('Commercial Invoice not ready', 'الفاتورة التجارية غير جاهزة'));
    if (!edReadiness.packing_list_ready)
      warnings.push(t('Packing List not ready', 'قائمة التعبئة غير جاهزة'));
    if (!edReadiness.bol_waybill_ready)
      warnings.push(t('Bill of Lading / Waybill not ready', 'بوليصة الشحن غير جاهزة'));
    if (!edReadiness.origin_cert_ready)
      warnings.push(t('Certificate of Origin not ready', 'شهادة المنشأ غير جاهزة'));
    if (
      (edRegime === 'UN_NGO_EXEMPT' || edRegime === 'GCC_CROSS_BORDER' || edMode === 'EXEMPTION_RELIEF') &&
      !edReadiness.exemption_or_permit_ready
    ) {
      warnings.push(
        t(
          'UN/NGO Exemption or GCC SABER/SFDA Conformity Permit not marked ready',
          'إعفاء المنظمات أو شهادة مطابقة سابر/الغذاء والدواء غير جاهزة'
        )
      );
    }
    if (edRegime === 'YEMEN_PORT_BORDER' && !edAcdRef.trim()) {
      warnings.push(
        t('Yemen Pre-Loading ACD Reference is missing', 'الرقم المرجعي للشحن المسبق (ACD) غير مُدخل')
      );
    }
    if (edMode === 'BONDED_SEALED' && !edBondedSeal.trim()) {
      warnings.push(t('Bonded Customs Seal Number is missing', 'رقم الرصاص الجمركي غير مُدخل'));
    }
    return warnings;
  }, [edReadiness, edRegime, edMode, edAcdRef, edBondedSeal, t]);

  const handleInitClearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initShipmentId) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/customs/clearances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipment_id: initShipmentId,
          corridor_regime: initRegime,
          port_or_crossing: initPort,
          clearance_mode: initMode,
          declaration_number: initDeclarationNo.trim() || undefined,
          assigned_broker_user_id: initBrokerUserId || undefined,
          authorization_status: initBrokerUserId ? 'AUTHORIZED' : 'PENDING_AUTHORIZATION',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Failed to initialize customs file.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          'Customs clearance file initialized and persisted to PostgreSQL.',
          'تم إنشاء ملف التخليص الجمركي وحفظه في قاعدة بيانات PostgreSQL.'
        ),
      });
      setInitOpen(false);
      setInitShipmentId('');
      setInitDeclarationNo('');
      setInitBrokerUserId('');
      await loadWorkspace();
      if (data.clearance?.shipment_id) {
        setSelectedId(data.clearance.shipment_id);
        setActiveTab('WORKSPACE');
      }
    } catch {
      setFeedback({ kind: 'err', text: t('Network error.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWorkspace = async (overrideStage?: CustomsClearanceStage) => {
    if (!selectedItem) return;
    setSaving(true);
    setFeedback(null);
    const nextStage = overrideStage || edStage;
    try {
      const res = await authFetch(
        `/v2/customs/clearances/${encodeURIComponent(selectedItem.shipment_id)}/update`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            corridor_regime: edRegime,
            port_or_crossing: edPort,
            clearance_mode: edMode,
            declaration_number: edDeclarationNo.trim(),
            acd_reference: edAcdRef.trim(),
            hs_codes: edHsCodes,
            certificate_of_origin_ref: edOriginCertRef.trim(),
            exemption_or_conformity_ref: edExemptionRef.trim(),
            bonded_seal_number: edBondedSeal.trim(),
            clearance_stage: nextStage,
            lane_status: edLane,
            readiness: edReadiness,
            note: edNote.trim() || undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Update failed.') });
        return;
      }
      setEdStage(nextStage);
      setEdNote('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Declaration saved (${CUSTOMS_STAGE_LABELS[nextStage].en}) and persisted to PostgreSQL.`,
          `تم حفظ البيان الجمركي (${CUSTOMS_STAGE_LABELS[nextStage].ar}) في قاعدة البيانات.`
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error saving declaration.', 'خطأ في الاتصال أثناء الحفظ.') });
    } finally {
      setSaving(false);
    }
  };

  const handleBrokerAuthorization = async (statusToSet: CustomsAuthorizationStatus) => {
    if (!selectedItem) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/v2/customs/clearances/${encodeURIComponent(selectedItem.shipment_id)}/authorize-broker`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            broker_user_id: authBrokerId || undefined,
            assigned_broker_name: authBrokerName.trim() || undefined,
            broker_license: authBrokerLicense.trim() || undefined,
            authorization_status: statusToSet,
            note: authNote.trim() || undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Authorization update failed.') });
        return;
      }
      setAuthNote('');
      setFeedback({
        kind: 'ok',
        text: t(
          `Broker authorization updated to ${statusToSet}.`,
          `تم تحديث حالة تفويض المخلص الجمركي إلى ${statusToSet}.`
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const handleAttachSanadVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/v2/shipments/${encodeURIComponent(selectedItem.shipment_id)}/expenses/voucher`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            voucher_number: sanadNumber.trim(),
            authority_name: sanadAuthority.trim(),
            category: sanadCategory,
            amount: Number(sanadAmount),
            currency: sanadCurrency,
            notes: sanadNotes.trim() || `Customs Declaration ${edDeclarationNo || selectedItem.reference_code}`,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: String(data.detail || 'Failed to attach official voucher.') });
        return;
      }
      setSanadNumber('');
      setSanadAmount('');
      setSanadNotes('');
      setFeedback({
        kind: 'ok',
        text: t(
          'Official Sanad customs voucher attached and linked to shipment settlement & proof bundle.',
          'تم إرفاق السند الرسمي لرسوم الجمرك/المنفذ وربطه بملف التسوية والإثباتات.'
        ),
      });
      await loadWorkspace();
    } catch {
      setFeedback({ kind: 'err', text: t('Network error attaching voucher.', 'خطأ في الاتصال.') });
    } finally {
      setSaving(false);
    }
  };

  const openProofModalForSelected = () => {
    if (!selectedItem) return;
    setExpenseModalShipment({
      id: selectedItem.shipment_id,
      slug: selectedItem.reference_code.toLowerCase(),
      ref: selectedItem.reference_code,
      titleEn: selectedItem.title_en,
      titleAr: selectedItem.title_ar,
      route: selectedItem.route,
      routeAr: selectedItem.route_ar,
      bids: 0,
      status: selectedItem.status,
      rate: selectedItem.rate_cents,
      shipperSlug: selectedItem.shipper_slug,
      officialVouchers: selectedItem.official_vouchers,
      proofBundle: selectedItem.proof_bundle,
    });
  };

  const customsNavItems = [
    {
      id: 'QUEUE',
      label: viewerIsCarrierOnly
        ? t('Assigned Loads Customs', 'تخليص شحناتي المسندة')
        : t('Declaration Queue', 'قائمة البيانات الجمركية'),
      icon: <ClipboardCheck className="w-4 h-4" />,
      badge: String(stats.total_files),
    },
    {
      id: 'WORKSPACE',
      label: viewerIsCarrierOnly
        ? t('Clearance Status', 'تفاصيل حالة التخليص')
        : t('Clearance Workspace', 'مساحة التخليص والمراحل'),
      icon: <FileCheck2 className="w-4 h-4" />,
    },
    ...(!viewerIsCarrierOnly
      ? [
          {
            id: 'BROKER_AUTH',
            label: viewerIsBroker
              ? t('Broker Profile & Clients', 'ملف المخلص والعملاء')
              : t('Broker Authorization', 'تفويض المخلص الجمركي'),
            icon: <UserCheck className="w-4 h-4" />,
            badge:
              !viewerIsBroker && stats.pending_broker_auth > 0
                ? String(stats.pending_broker_auth)
                : undefined,
          },
        ]
      : []),
    {
      id: 'VOUCHERS_PROOF',
      label: viewerIsCarrierOnly
        ? t('Border Sanad & Proofs', 'سندات المنافذ والإثباتات')
        : t('Sanad Vouchers & Proof Bundle', 'سندات الجمارك وحزمة الإثباتات'),
      icon: <Receipt className="w-4 h-4" />,
    },
  ];

  return (
    <PortalSidebarShell
      portalId="customs-portal"
      portalTitle={
        viewerIsCarrierOnly
          ? t('Assigned Loads — Customs Status', 'حالة التخليص الجمركي لشحناتي')
          : t('End-to-End Customs Clearance Portal', 'بوابة التخليص الجمركي الشامل (من الباب إلى الباب)')
      }
      portalSubtitle={
        viewerIsCarrierOnly
          ? t(
              'Monitor customs clearance stages & submit border Sanad/proofs for loads assigned to your fleet',
              'متابعة مراحل التخليص الجمركي ورفع سندات المنافذ وإثباتات التسليم للشحنات المسندة لأسطولك'
            )
          : tenantSlug
            ? `/${tenantSlug}/customs-portal · ${
                viewerIsBroker
                  ? t('Licensed Customs Broker Workspace', 'مساحة عمل المخلص الجمركي المعتمد')
                  : t('Door-to-Door Customs & Broker Desk', 'مكتب التخليص الجمركي وتفويض المخلصين')
              }`
            : viewerIsBroker
              ? t('Authorized Client Declarations & Stage Filing Queue', 'قائمة بيانات العملاء المفوّضة وتحديث مراحل الإفراج')
              : t('Yemen Ports, GCC Cross-Border, Bonded Transit & UN/NGO Exemptions', 'موانئ اليمن، منافذ الخليج، الترانزيت المختوم، وإعفاءات المنظمات')
      }
      portalIcon={<FileCheck2 className="w-5 h-5 text-violet-400" />}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as CustomsTab)}
      breadcrumbs={[
        { label: t('Trucker OS', 'تراكر أُو إس'), href: '/' },
        ...(tenantSlug ? [{ label: tenantSlug, href: `/${tenantSlug}` }] : []),
        {
          label: viewerIsCarrierOnly
            ? t('Assigned Loads Customs', 'تخليص شحناتي المسندة')
            : t('Customs Portal', 'بوابة التخليص الجمركي'),
        },
      ]}
      navItems={customsNavItems}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={
              (tenantSlug || user?.tenant_slug) &&
              (tenantSlug || user?.tenant_slug) !== 'platform-root'
                ? `https://${(tenantSlug || user?.tenant_slug || '').toLowerCase()}.trucker-ye.online/portal?section=procurement`
                : '/for-shippers'
            }
            className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>
              {viewerIsCarrierOnly
                ? t('RFQs & Orders', 'طلبات العروض')
                : t('Procurement & POs', 'المشتريات وأوامر الشراء')}
            </span>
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
            <span>
              {viewerIsCarrierOnly
                ? t('Tenders & Bids', 'المناقصات والعطاءات')
                : t('Tenant Tendering', 'المناقصات والعطاءات')}
            </span>
          </Link>
          {viewerCanInitialize && availableShipments.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setInitShipmentId(availableShipments[0]?.id || '');
                setInitOpen(true);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{t('New Customs File', 'فتح ملف جمركي')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="px-3 py-1.5 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-violet-500/60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Refresh', 'تحديث')}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Feedback Banner */}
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
              className="text-xs underline cursor-pointer"
            >
              {t('Dismiss', 'إغلاق')}
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Active Customs Files', 'ملفات التخليص النشطة')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-violet-400">{stats.total_files}</div>
            <div className="text-[11px] theme-muted">
              {viewerIsBroker
                ? t('Authorized client declarations', 'البيانات المفوّضة لك')
                : t('Linked to live PostgreSQL shipments', 'مرتبطة بشحنات PostgreSQL')}
            </div>
          </div>
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Pre-Arrival / Review / Hold', 'التقديم المسبق / المراجعة / الفحص')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-amber-400">
              {stats.in_review_or_hold}
            </div>
            <div className="text-[11px] theme-muted">
              {t('ACD, Bayan & X-Ray queues', 'قيد التدقيق والمعاينة')}
            </div>
          </div>
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {t('Released & Gate-Out', 'المفرج عنها والخارجة')}
            </div>
            <div className="text-2xl font-extrabold font-mono text-emerald-400">
              {stats.released_or_gate_out}
            </div>
            <div className="text-[11px] theme-muted">
              {t('Cleared for door-to-door dispatch', 'جاهزة للنقل النهائي')}
            </div>
          </div>
          <div className="lightable-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] theme-muted font-semibold">
              {viewerIsBroker
                ? t('Broker License Status', 'رخصة التخليص المعتمدة')
                : t('Pending Broker Auth', 'بانتظار تفويض مخلص')}
            </div>
            <div className="text-lg font-extrabold font-mono text-sky-400 truncate">
              {viewerIsBroker
                ? viewerBrokerProfile?.broker_license || t('Active Broker', 'مخلص نشط')
                : stats.pending_broker_auth}
            </div>
            <div className="text-[11px] theme-muted truncate">
              {viewerIsBroker
                ? viewerBrokerProfile?.licensing_authority || t('CUSTOMS_BROKER Role', 'دور المخلص الجمركي')
                : `${registeredBrokers.length} ${t('licensed brokers available', 'مخلص جمركي مسجل')}`}
            </div>
          </div>
        </div>

        {/* Initialize Customs File Modal/Card */}
        {initOpen && viewerCanInitialize && (
          <form
            onSubmit={handleInitClearance}
            className="lightable-card rounded-2xl p-5 border-violet-500/40 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold flex items-center gap-2 text-violet-400">
                <PlusCircle className="w-4 h-4" />
                {t('Initialize Shipment Customs File', 'فتح ملف تخليص جمركي لشحنة')}
              </h2>
              <button
                type="button"
                onClick={() => setInitOpen(false)}
                className="text-xs theme-muted hover:underline cursor-pointer"
              >
                {t('Cancel', 'إلغاء')}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1">
                  {t('Select Shipment *', 'اختر الشحنة *')}
                </label>
                <select
                  required
                  value={initShipmentId}
                  onChange={(e) => setInitShipmentId(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="">{t('-- Select Shipment --', '-- اختر شحنة --')}</option>
                  {availableShipments.map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {sh.ref} — {isAr ? sh.title_ar : sh.title_en}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">
                  {t('Corridor Regime', 'النظام الجمركي للممر')}
                </label>
                <select
                  value={initRegime}
                  onChange={(e) => setInitRegime(e.target.value as CustomsCorridorRegime)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {REGIME_KEYS.map((rk) => (
                    <option key={rk} value={rk}>
                      {t(CUSTOMS_CORRIDOR_REGIME_LABELS[rk].en, CUSTOMS_CORRIDOR_REGIME_LABELS[rk].ar)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">
                  {t('Port or Border Crossing', 'الميناء أو المنفذ البري')}
                </label>
                <select
                  value={initPort}
                  onChange={(e) => setInitPort(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {CUSTOMS_PORTS_AND_CROSSINGS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {isAr ? `${p.ar} (${p.country})` : `${p.en} (${p.country})`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">
                  {t('Clearance Mode', 'نمط التخليص')}
                </label>
                <select
                  value={initMode}
                  onChange={(e) => setInitMode(e.target.value as CustomsClearanceMode)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {MODE_KEYS.map((mk) => (
                    <option key={mk} value={mk}>
                      {t(CUSTOMS_CLEARANCE_MODE_LABELS[mk].en, CUSTOMS_CLEARANCE_MODE_LABELS[mk].ar)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">
                  {t('Authorize Licensed Broker (Optional)', 'تفويض مخلص جمركي (اختياري)')}
                </label>
                <select
                  value={initBrokerUserId}
                  onChange={(e) => setInitBrokerUserId(e.target.value)}
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="">{t('-- Assign Later --', '-- التعيين لاحقاً --')}</option>
                  {registeredBrokers.map((b) => (
                    <option key={b.user_id} value={b.user_id}>
                      {isAr ? b.full_name_ar : b.full_name_en} ({b.broker_profile?.broker_license || b.tenant_slug})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">
                  {t('Initial Declaration # (Optional)', 'رقم البيان الأولي (اختياري)')}
                </label>
                <input
                  value={initDeclarationNo}
                  onChange={(e) => setInitDeclarationNo(e.target.value)}
                  placeholder="BAYAN-YE-2026-0041"
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving || !initShipmentId}
                className="px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {saving ? t('Creating...', 'جاري الإنشاء...') : t('Create Customs File', 'إنشاء ملف التخليص')}
              </button>
            </div>
          </form>
        )}

        {viewerIsCarrierOnly && (
          <div className="rounded-2xl border border-violet-500/35 bg-violet-500/8 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-extrabold text-violet-300 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    'Carrier Customs Visibility — Assigned Loads Only',
                    'متابعة التخليص الجمركي للناقل — الشحنات المسندة فقط'
                  )}
                </span>
              </div>
              <p className="text-xs theme-muted max-w-3xl">
                {t(
                  'Customs declaration filing and licensed broker authorization are managed by the owning Shipper/NGO and their authorized Customs Broker. As the assigned carrier, you can track clearance readiness and upload official border Sanad receipts & proofs.',
                  'فتح البيانات الجمركية وتفويض المخلصين الجمركيين مخصص لحسابات الشاحنين والمنظمات والمخلصين المعتمدين. بصفتك الناقل المسند إليه الشحنة، يمكنك متابعة جاهزية التخليص ورفع سندات المنافذ الرسمية وإثباتات التسليم.'
                )}
              </p>
            </div>
            <Link
              href="/truck-portal"
              prefetch={false}
              className="px-3.5 py-2 rounded-xl border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{t('Back to Trucker Portal', 'العودة لبوابة الناقل')}</span>
            </Link>
          </div>
        )}

        {/* TAB 1: DECLARATION QUEUE */}
        {activeTab === 'QUEUE' && (
          <div className="space-y-4">
            <div className="lightable-card rounded-2xl p-4 flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 theme-muted absolute top-1/2 -translate-y-1/2 start-3" />
                <input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={t(
                    'Search declaration #, ACD ref, HS code, port, shipment ref...',
                    'ابحث برقم البيان، ACD، رمز HS، المنفذ، أو رقم الشحنة...'
                  )}
                  className="theme-input w-full rounded-xl ps-9 pe-3 py-2 text-xs"
                />
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Filter className="w-3.5 h-3.5 theme-muted" />
                <select
                  value={stageFilter}
                  onChange={(e) => setStageFilter(e.target.value)}
                  className="theme-input rounded-xl px-2.5 py-2 text-xs"
                >
                  <option value="ALL">{t('All Stages', 'كل المراحل')}</option>
                  {CUSTOMS_STAGE_ORDER.map((st) => (
                    <option key={st} value={st}>
                      {t(CUSTOMS_STAGE_LABELS[st].en, CUSTOMS_STAGE_LABELS[st].ar)}
                    </option>
                  ))}
                </select>
                <select
                  value={regimeFilter}
                  onChange={(e) => setRegimeFilter(e.target.value)}
                  className="theme-input rounded-xl px-2.5 py-2 text-xs"
                >
                  <option value="ALL">{t('All Regimes', 'كل الأنظمة')}</option>
                  {REGIME_KEYS.map((rk) => (
                    <option key={rk} value={rk}>
                      {t(CUSTOMS_CORRIDOR_REGIME_LABELS[rk].en, CUSTOMS_CORRIDOR_REGIME_LABELS[rk].ar)}
                    </option>
                  ))}
                </select>
                <select
                  value={laneFilter}
                  onChange={(e) => setLaneFilter(e.target.value)}
                  className="theme-input rounded-xl px-2.5 py-2 text-xs"
                >
                  <option value="ALL">{t('All Lanes', 'كل المسارات')}</option>
                  {LANE_KEYS.map((lk) => (
                    <option key={lk} value={lk}>
                      {t(CUSTOMS_LANE_LABELS[lk].en, CUSTOMS_LANE_LABELS[lk].ar)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredClearances.length === 0 ? (
              <div className="lightable-card rounded-2xl p-10 text-center space-y-3">
                <FileCheck2 className="w-10 h-10 text-violet-400 mx-auto" />
                <div className="font-bold text-sm">
                  {viewerIsBroker
                    ? t(
                        'No authorized client declarations assigned to your broker license yet.',
                        'لا توجد بيانات عملاء مفوّضة لرخصة التخليص الخاصة بك حتى الآن.'
                      )
                    : t(
                        'No customs clearance files match your filters.',
                        'لا توجد ملفات تخليص جمركي مطابقة للتصفية الحالية.'
                      )}
                </div>
                <p className="text-xs theme-muted max-w-md mx-auto">
                  {viewerIsBroker
                    ? t(
                        'Once a shipper, warehouse, or UN/NGO client authorizes your broker account on a shipment, it will appear immediately in your live queue.',
                        'بمجرد أن يقوم الشاحن أو المستودع أو المنظمة بتفويض حسابك على شحنة، ستظهر فوراً في قائمة عملك.'
                      )
                    : t(
                        'Initialize a customs clearance file on any shipment to assign a licensed broker, track ACD/HS/exemption compliance, and attach official Sanad receipts.',
                        'افتح ملف تخليص جمركي لأي شحنة لتفويض مخلص مرخص ومتابعة أرقام ACD و HS والإعفاءات وإرفاق السندات الرسمية.'
                      )}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5">
                {filteredClearances.map((item) => {
                  const cc = item.customs_clearance;
                  const isSel = selectedItem?.shipment_id === item.shipment_id;
                  return (
                    <div
                      key={item.shipment_id}
                      onClick={() => setSelectedId(item.shipment_id)}
                      className={`lightable-card rounded-2xl p-4 cursor-pointer transition-all ${
                        isSel ? 'border-violet-500 ring-1 ring-violet-500/40' : 'hover:border-violet-500/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-extrabold text-violet-400">
                              {item.reference_code}
                            </span>
                            {cc.declaration_number && (
                              <span className="px-2 py-0.5 rounded-md border border-violet-500/30 bg-violet-500/10 font-mono text-[11px]">
                                #{cc.declaration_number}
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${LANE_STYLE[cc.lane_status]}`}
                            >
                              {t(CUSTOMS_LANE_LABELS[cc.lane_status].en, CUSTOMS_LANE_LABELS[cc.lane_status].ar)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${AUTH_STYLE[cc.authorization_status]}`}
                            >
                              {cc.authorization_status}
                            </span>
                          </div>
                          <div className="font-bold text-sm truncate">
                            {isAr ? item.title_ar : item.title_en}
                          </div>
                          <div className="text-xs theme-muted flex flex-wrap items-center gap-3">
                            <span>
                              <Globe2 className="w-3.5 h-3.5 inline me-1" />
                              {cc.port_or_crossing} ·{' '}
                              {t(
                                CUSTOMS_CORRIDOR_REGIME_LABELS[cc.corridor_regime].en,
                                CUSTOMS_CORRIDOR_REGIME_LABELS[cc.corridor_regime].ar
                              )}
                            </span>
                            {cc.assigned_broker_name && (
                              <span>
                                <UserCheck className="w-3.5 h-3.5 inline me-1 text-emerald-400" />
                                {cc.assigned_broker_name} ({cc.broker_license || 'Licensed'})
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <span className="px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-400 text-xs font-extrabold">
                            {t(
                              CUSTOMS_STAGE_LABELS[cc.clearance_stage].en,
                              CUSTOMS_STAGE_LABELS[cc.clearance_stage].ar
                            )}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedId(item.shipment_id);
                                setActiveTab('WORKSPACE');
                              }}
                              className="px-3 py-1 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 text-violet-300 text-xs font-bold cursor-pointer"
                            >
                              {t('Open Workspace', 'فتح الملف')}
                            </button>
                            {viewerCanAuthorizeBroker && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedId(item.shipment_id);
                                  setActiveTab('BROKER_AUTH');
                                }}
                                className="px-3 py-1 rounded-lg border theme-surface text-xs font-semibold cursor-pointer"
                              >
                                {t('Broker', 'المخلص')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      {item.readiness_warnings.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-[var(--border-subtle)] flex items-center gap-2 text-[11px] text-amber-400">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {t('Pre-dispatch readiness alerts:', 'تنبيهات جاهزية المستندات:')}{' '}
                            {item.readiness_warnings.slice(0, 2).join(' · ')}
                            {item.readiness_warnings.length > 2
                              ? ` (+${item.readiness_warnings.length - 2})`
                              : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CLEARANCE WORKSPACE & STAGE PIPELINE */}
        {activeTab === 'WORKSPACE' && (
          <div className="space-y-5">
            {!selectedItem ? (
              <div className="lightable-card rounded-2xl p-8 text-center text-xs theme-muted">
                {t('Select a declaration from the Queue tab first.', 'يرجى اختيار ملف تخليص من قائمة البيانات أولاً.')}
              </div>
            ) : (
              <>
                {/* Selected Shipment Header + Stage Pipeline */}
                <div className="lightable-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-bold text-violet-400">
                        {selectedItem.reference_code} · {selectedItem.route}
                      </div>
                      <h2 className="text-lg font-extrabold">
                        {isAr ? selectedItem.title_ar : selectedItem.title_en}
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedItem.shipment_id}
                        onChange={(e) => setSelectedId(e.target.value)}
                        className="theme-input rounded-xl px-3 py-1.5 text-xs font-mono"
                      >
                        {clearances.map((c) => (
                          <option key={c.shipment_id} value={c.shipment_id}>
                            {c.reference_code} ({c.customs_clearance.clearance_stage})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={openProofModalForSelected}
                        className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs font-bold cursor-pointer"
                      >
                        {t('Proof Bundle & Sanad', 'السندات والإثباتات')}
                      </button>
                    </div>
                  </div>

                  {/* 7-Stage Pipeline Bar */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    {CUSTOMS_STAGE_ORDER.map((stage, idx) => {
                      const currentIdx = CUSTOMS_STAGE_ORDER.indexOf(edStage);
                      const isCurrent = stage === edStage;
                      const isDone = idx < currentIdx;
                      return (
                        <button
                          key={stage}
                          type="button"
                          disabled={saving || !viewerCanEditDeclaration}
                          onClick={() => {
                            if (viewerCanEditDeclaration) {
                              void handleSaveWorkspace(stage);
                            }
                          }}
                          className={`p-2.5 rounded-xl border text-start transition-all ${
                            viewerCanEditDeclaration ? 'cursor-pointer' : 'cursor-default opacity-90'
                          } ${
                            isCurrent
                              ? 'border-violet-500 bg-violet-500/20 text-violet-200 font-extrabold'
                              : isDone
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                                : 'border-[var(--border-subtle)] theme-surface theme-muted hover:border-violet-500/50'
                          }`}
                        >
                          <div className="text-[10px] font-mono opacity-80">0{idx + 1}</div>
                          <div className="text-[11px] font-bold leading-tight mt-0.5">
                            {t(CUSTOMS_STAGE_LABELS[stage].en, CUSTOMS_STAGE_LABELS[stage].ar)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Pre-Dispatch Readiness Warning Banner */}
                {liveReadinessWarnings.length > 0 && (
                  <div className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-4 space-y-1.5">
                    <div className="text-xs font-extrabold text-amber-400 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      {t(
                        'Pre-Dispatch Document Readiness Warning',
                        'تحذير جاهزية مستندات التخليص قبل الإرسال'
                      )}
                    </div>
                    <ul className="list-disc list-inside text-xs text-amber-300/90 space-y-0.5">
                      {liveReadinessWarnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Main Declaration Form + Readiness Checklist */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-8 lightable-card rounded-2xl p-5 space-y-4">
                    <h3 className="text-sm font-extrabold flex items-center gap-2">
                      <Stamp className="w-4 h-4 text-violet-400" />
                      {t('Customs Declaration, ACD, HS & Seal Metadata', 'بيانات البيان الجمركي، ACD، رموز HS والرصاص')}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Corridor Regime', 'نظام الممر الجمركي')}
                        </label>
                        <select
                          value={edRegime}
                          onChange={(e) => setEdRegime(e.target.value as CustomsCorridorRegime)}
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                        >
                          {REGIME_KEYS.map((rk) => (
                            <option key={rk} value={rk}>
                              {t(CUSTOMS_CORRIDOR_REGIME_LABELS[rk].en, CUSTOMS_CORRIDOR_REGIME_LABELS[rk].ar)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Port or Border Crossing', 'الميناء أو المنفذ')}
                        </label>
                        <select
                          value={edPort}
                          onChange={(e) => setEdPort(e.target.value)}
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                        >
                          {CUSTOMS_PORTS_AND_CROSSINGS.map((p) => (
                            <option key={p.id} value={p.id}>
                              {isAr ? `${p.ar} (${p.country})` : `${p.en} (${p.country})`}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Clearance Mode', 'نمط التخليص')}
                        </label>
                        <select
                          value={edMode}
                          onChange={(e) => setEdMode(e.target.value as CustomsClearanceMode)}
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                        >
                          {MODE_KEYS.map((mk) => (
                            <option key={mk} value={mk}>
                              {t(CUSTOMS_CLEARANCE_MODE_LABELS[mk].en, CUSTOMS_CLEARANCE_MODE_LABELS[mk].ar)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Customs Lane Status', 'مسار الفحص الجمركي')}
                        </label>
                        <select
                          value={edLane}
                          onChange={(e) => setEdLane(e.target.value as CustomsLaneStatus)}
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                        >
                          {LANE_KEYS.map((lk) => (
                            <option key={lk} value={lk}>
                              {t(CUSTOMS_LANE_LABELS[lk].en, CUSTOMS_LANE_LABELS[lk].ar)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Declaration / Bayan Number', 'رقم البيان الجمركي')}
                        </label>
                        <input
                          value={edDeclarationNo}
                          onChange={(e) => setEdDeclarationNo(e.target.value)}
                          placeholder="YE-ADE-2026-99104"
                          dir="ltr"
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Yemen Pre-Loading ACD Reference', 'مرجع الشحن المسبق (Yemen ACD)')}
                        </label>
                        <input
                          value={edAcdRef}
                          onChange={(e) => setEdAcdRef(e.target.value)}
                          placeholder="ACD-YE-2026-88412"
                          dir="ltr"
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('HS Tariff Codes (comma separated)', 'رموز التعرفة الجمركية HS')}
                        </label>
                        <input
                          value={edHsCodes}
                          onChange={(e) => setEdHsCodes(e.target.value)}
                          placeholder="1001.99, 3004.90, 8541.40"
                          dir="ltr"
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Certificate of Origin Ref', 'رقم شهادة المنشأ')}
                        </label>
                        <input
                          value={edOriginCertRef}
                          onChange={(e) => setEdOriginCertRef(e.target.value)}
                          placeholder="COO-GCC-2026-5102"
                          dir="ltr"
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('UN/NGO Exemption or GCC SABER/SFDA Ref', 'مرجع إعفاء UN/NGO أو سابر/SFDA')}
                        </label>
                        <input
                          value={edExemptionRef}
                          onChange={(e) => setEdExemptionRef(e.target.value)}
                          placeholder="UN-EXEMPT-2026-77 / SABER-9921"
                          dir="ltr"
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">
                          {t('Bonded Customs Seal Number', 'رقم الرصاص الجمركي')}
                        </label>
                        <input
                          value={edBondedSeal}
                          onChange={(e) => setEdBondedSeal(e.target.value)}
                          placeholder="SEAL-YE-774019"
                          dir="ltr"
                          className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    {viewerCanEditDeclaration ? (
                      <>
                        <div>
                          <label className="text-xs font-semibold block mb-1">
                            {t('Stage / Filing Audit Note', 'ملاحظة التحديث لسجل المراجعة')}
                          </label>
                          <input
                            value={edNote}
                            onChange={(e) => setEdNote(e.target.value)}
                            placeholder={t(
                              'e.g. Bayan submitted at Aden Free Zone customs desk; duty voucher attached',
                              'مثال: تم تقديم البيان في جمرك عدن الحرة وإرفاق سند الرسوم'
                            )}
                            className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                          />
                        </div>

                        <div className="flex flex-wrap justify-end gap-2 pt-2">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleSaveWorkspace()}
                            className="px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            {saving ? t('Saving...', 'جاري الحفظ...') : t('Save Declaration Updates', 'حفظ تحديثات البيان')}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="rounded-xl border border-violet-500/30 bg-violet-500/8 px-3.5 py-2.5 text-xs text-violet-200">
                        {t(
                          'Read-only carrier view: Declaration fields and stages are updated by the owning Shipper/NGO or authorized Customs Broker. Use "Proof Bundle & Sanad" to attach road/border receipts.',
                          'عرض قراءة فقط للناقل: يتم تحديث حقول البيان ومراحله بواسطة الشاحن/المنظمة أو المخلص الجمركي المفوّض. استخدم "السندات والإثباتات" لإرفاق سندات المنافذ.'
                        )}
                      </div>
                    )}
                  </div>

                  {/* Readiness Checklist & Event History */}
                  <div className="lg:col-span-4 space-y-5">
                    <div className="lightable-card rounded-2xl p-5 space-y-3">
                      <h3 className="text-sm font-extrabold flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        {t('Document Readiness Checklist', 'قائمة جاهزية المستندات')}
                      </h3>
                      {(
                        [
                          ['invoice_ready', 'Commercial Invoice', 'الفاتورة التجارية'],
                          ['packing_list_ready', 'Packing List', 'قائمة التعبئة'],
                          ['bol_waybill_ready', 'Bill of Lading / Waybill', 'بوليصة الشحن / البوليصة البرية'],
                          ['origin_cert_ready', 'Certificate of Origin', 'شهادة المنشأ'],
                          [
                            'exemption_or_permit_ready',
                            'Tax Exemption / SABER / Import Permit',
                            'إعفاء جمركي / سابر / تصريح استيراد',
                          ],
                        ] as const
                      ).map(([key, en, ar]) => (
                        <label
                          key={key}
                          className="flex items-center gap-2.5 p-2.5 rounded-xl border border-[var(--border-subtle)] cursor-pointer text-xs hover:border-violet-500/50"
                        >
                          <input
                            type="checkbox"
                            disabled={!viewerCanEditDeclaration}
                            checked={edReadiness[key]}
                            onChange={(e) => {
                              if (!viewerCanEditDeclaration) return;
                              setEdReadiness((prev) => ({ ...prev, [key]: e.target.checked }));
                            }}
                            className="accent-violet-500 w-4 h-4 disabled:opacity-60"
                          />
                          <span className="font-semibold">{t(en, ar)}</span>
                        </label>
                      ))}
                    </div>

                    <div className="lightable-card rounded-2xl p-5 space-y-3">
                      <h3 className="text-sm font-extrabold flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-400" />
                        {t('Timestamped Event History', 'سجل أحداث التخليص')}
                      </h3>
                      <div className="space-y-2.5 max-h-[300px] overflow-y-auto pe-1">
                        {(selectedItem.customs_clearance.events || []).map((ev) => (
                          <div
                            key={ev.id}
                            className="p-2.5 rounded-xl border border-[var(--border-subtle)] text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-violet-400 text-[11px]">
                                {ev.action}
                              </span>
                              <span className="text-[10px] theme-muted font-mono">
                                {new Date(ev.timestamp).toLocaleString(isAr ? 'ar-YE' : 'en-US')}
                              </span>
                            </div>
                            {ev.note && <div className="text-[11px]">{ev.note}</div>}
                            <div className="text-[10px] theme-muted">
                              {ev.actor_name} ({ev.actor_role})
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: BROKER AUTHORIZATION / PROFILE */}
        {activeTab === 'BROKER_AUTH' && (
          <div className="space-y-5">
            {viewerIsBroker ? (
              <div className="lightable-card rounded-2xl p-6 space-y-4">
                <h3 className="text-base font-extrabold flex items-center gap-2 text-violet-400">
                  <KeyRound className="w-5 h-5" />
                  {t('Licensed Customs Broker Profile', 'ملف المخلص الجمركي المرخص')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                    <div className="theme-muted">{t('License Number', 'رقم الرخصة الجمركية')}</div>
                    <div className="font-mono font-bold text-sm mt-1">
                      {viewerBrokerProfile?.broker_license || '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                    <div className="theme-muted">{t('Licensing Authority', 'الجهة المانحة للترخيص')}</div>
                    <div className="font-bold text-sm mt-1">
                      {viewerBrokerProfile?.licensing_authority || '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)]">
                    <div className="theme-muted">{t('Authorization Scope', 'نطاق التفويض')}</div>
                    <div className="font-bold text-sm mt-1">
                      {viewerBrokerProfile?.authorization_scope || '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)] sm:col-span-2 lg:col-span-3">
                    <div className="theme-muted mb-1.5">
                      {t('Assigned Ports & Crossings', 'الموانئ والمنافذ المعتمدة')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(viewerBrokerProfile?.assigned_ports_or_crossings || []).map((p) => (
                        <span
                          key={p}
                          className="px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-500/30 text-violet-300 font-semibold"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : !selectedItem ? (
              <div className="lightable-card rounded-2xl p-8 text-center text-xs theme-muted">
                {t('Select or initialize a customs file first.', 'اختر أو أنشئ ملف تخليص جمركي أولاً.')}
              </div>
            ) : (
              <div className="lightable-card rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-extrabold flex items-center gap-2">
                      <UserCheck className="w-5 h-5 text-violet-400" />
                      {t('Authorize Licensed Customs Broker', 'تفويض مخلص جمركي معتمد')}
                    </h3>
                    <p className="text-xs theme-muted mt-0.5">
                      {t(
                        `Shipment ${selectedItem.reference_code} — Current Status: ${selectedItem.customs_clearance.authorization_status}`,
                        `الشحنة ${selectedItem.reference_code} — حالة التفويض الحالية: ${selectedItem.customs_clearance.authorization_status}`
                      )}
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-xl border text-xs font-extrabold ${
                      AUTH_STYLE[selectedItem.customs_clearance.authorization_status]
                    }`}
                  >
                    {selectedItem.customs_clearance.authorization_status}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Select Registered CUSTOMS_BROKER Partner', 'اختر مخلصاً جمركياً مسجلاً بالمنصة')}
                    </label>
                    <select
                      value={authBrokerId}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setAuthBrokerId(uid);
                        const match = registeredBrokers.find((b) => b.user_id === uid);
                        if (match) {
                          setAuthBrokerName(match.full_name_en);
                          setAuthBrokerLicense(match.broker_profile?.broker_license || '');
                        }
                      }}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="">{t('-- Select Broker Account --', '-- اختر حساب مخلص --')}</option>
                      {registeredBrokers.map((b) => (
                        <option key={b.user_id} value={b.user_id}>
                          {isAr ? b.full_name_ar : b.full_name_en} —{' '}
                          {b.broker_profile?.broker_license || b.tenant_slug} ({b.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Broker Display Name', 'اسم المخلص الجمركي')}
                    </label>
                    <input
                      value={authBrokerName}
                      onChange={(e) => setAuthBrokerName(e.target.value)}
                      placeholder="Al-Bahr Clearance Office"
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Broker License Number', 'رقم رخصة التخليص')}
                    </label>
                    <input
                      value={authBrokerLicense}
                      onChange={(e) => setAuthBrokerLicense(e.target.value)}
                      placeholder="YE-CB-2026-441"
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold block mb-1">
                      {t('Authorization Scope Note', 'ملاحظة التفويض')}
                    </label>
                    <input
                      value={authNote}
                      onChange={(e) => setAuthNote(e.target.value)}
                      placeholder={t('Full port clearance & duty payment', 'تخليص كامل وسداد رسوم الميناء')}
                      className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleBrokerAuthorization('AUTHORIZED')}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {t('Authorize Broker on Declaration', 'اعتماد وتفويض المخلص')}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleBrokerAuthorization('REVOKED')}
                    className="px-4 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    {t('Revoke Broker Access', 'إلغاء تفويض المخلص')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: OFFICIAL SANAD VOUCHERS & PROOF BUNDLE */}
        {activeTab === 'VOUCHERS_PROOF' && (
          <div className="space-y-5">
            {!selectedItem ? (
              <div className="lightable-card rounded-2xl p-8 text-center text-xs theme-muted">
                {t('Select a customs file first to manage official Sanad vouchers.', 'اختر ملف تخليص أولاً لإدارة السندات الرسمية.')}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <form
                  onSubmit={handleAttachSanadVoucher}
                  className="lg:col-span-6 lightable-card rounded-2xl p-5 space-y-4"
                >
                  <h3 className="text-sm font-extrabold flex items-center gap-2 text-amber-400">
                    <Receipt className="w-4 h-4" />
                    {t(
                      'Attach Official Sanad (سند) Customs / Port Receipt',
                      'إرفاق سند رسمي (سند) لرسوم الجمارك أو المنفذ'
                    )}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Sanad Voucher Number *', 'رقم السند الرسمي *')}
                      </label>
                      <input
                        required
                        value={sanadNumber}
                        onChange={(e) => setSanadNumber(e.target.value)}
                        placeholder="SND-ADE-2026-308"
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Expense Category', 'تصنيف السند')}
                      </label>
                      <select
                        value={sanadCategory}
                        onChange={(e) =>
                          setSanadCategory(e.target.value as 'BORDER_CUSTOMS' | 'PORT_GATE_FEE')
                        }
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      >
                        <option value="BORDER_CUSTOMS">
                          {t('Border & Customs Clearance', 'رسوم منفذ وتخليص جمركي')}
                        </option>
                        <option value="PORT_GATE_FEE">
                          {t('Port Gate & Terminal Handling', 'رسوم بوابة الميناء والمناولة')}
                        </option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-xs font-semibold block mb-1">
                        {t('Issuing Authority *', 'الجهة المصدرة للسند *')}
                      </label>
                      <input
                        required
                        value={sanadAuthority}
                        onChange={(e) => setSanadAuthority(e.target.value)}
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Amount *', 'المبلغ *')}
                      </label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={sanadAmount}
                        onChange={(e) => setSanadAmount(e.target.value)}
                        placeholder="450"
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">
                        {t('Currency', 'العملة')}
                      </label>
                      <select
                        value={sanadCurrency}
                        onChange={(e) => setSanadCurrency(e.target.value as CurrencyCode)}
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      >
                        <optgroup label={t('Yemen & GCC', 'اليمن والخليج')}>
                          {YEMEN_GCC_CURRENCY_CODES.map((code) => (
                            <option key={code} value={code}>
                              {code.replace('_', ' ')} — {t(CURRENCY_SPECS[code].nameEn, CURRENCY_SPECS[code].nameAr)}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label={t('Global Trade & Humanitarian', 'التجارة العالمية والإغاثة')}>
                          {GLOBAL_CURRENCY_CODES.map((code) => (
                            <option key={code} value={code}>
                              {code} — {t(CURRENCY_SPECS[code].nameEn, CURRENCY_SPECS[code].nameAr)}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-xs font-semibold block mb-1">
                        {t('Notes', 'ملاحظات')}
                      </label>
                      <input
                        value={sanadNotes}
                        onChange={(e) => setSanadNotes(e.target.value)}
                        placeholder={t('Customs duty & terminal release receipt', 'رسوم الجمرك وإذن الإفراج')}
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {saving ? t('Attaching...', 'جاري الإرفاق...') : t('Attach Official Sanad Voucher', 'إرفاق السند الرسمي')}
                  </button>
                </form>

                <div className="lg:col-span-6 lightable-card rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold flex items-center gap-2">
                      <FileText className="w-4 h-4 text-emerald-400" />
                      {t('Linked Proof Bundle & Vouchers', 'حزمة الإثباتات والسندات المرتبطة')}
                    </h3>
                    <button
                      type="button"
                      onClick={openProofModalForSelected}
                      className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 text-xs font-bold cursor-pointer"
                    >
                      {t('Manage Delivery Note / ePOD / Waybill', 'إدارة سند التسليم / ePOD / البوليصة')}
                    </button>
                  </div>

                  {/* Proof Bundle Status Pills */}
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    {[
                      ['Delivery Note', 'سند الاستلام', Boolean(selectedItem.proof_bundle?.deliveryNoteRef || selectedItem.proof_bundle?.deliveryNoteUrl)],
                      ['ePOD', 'إثبات التسليم', Boolean(selectedItem.proof_bundle?.epodRef || selectedItem.proof_bundle?.epodUrl)],
                      ['Signed Waybill', 'البوليصة الموقّعة', Boolean(selectedItem.proof_bundle?.signedWaybillRef || selectedItem.proof_bundle?.signedWaybillUrl)],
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
                        <div className="text-[10px] mt-0.5">{ok ? t('Attached', 'مرفق') : t('Missing', 'غير مرفق')}</div>
                      </div>
                    ))}
                  </div>

                  {/* Attached Official Vouchers List */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold theme-muted">
                      {t('Official Vouchers (سندات):', 'السندات الرسمية المرفقة:')} ({selectedItem.official_vouchers.length})
                    </div>
                    {selectedItem.official_vouchers.length === 0 ? (
                      <div className="text-xs theme-muted py-4 text-center border border-dashed border-[var(--border-subtle)] rounded-xl">
                        {t('No official Sanad vouchers attached yet.', 'لا توجد سندات رسمية مرفقة بعد.')}
                      </div>
                    ) : (
                      selectedItem.official_vouchers.map((v) => (
                        <div
                          key={v.id}
                          className="p-3 rounded-xl border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-mono font-bold text-amber-400">
                              #{v.voucherNumber} · {v.category}
                            </div>
                            <div className="text-[11px] theme-muted">{v.authorityName}</div>
                          </div>
                          <div className="text-end">
                            <div className="font-mono font-extrabold">{formatMoney(v.amountUsdCents)}</div>
                            <div className="text-[10px] theme-muted">{v.status}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Quick Portal Footer Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs theme-muted border-t border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-violet-400" />
            <span>
              {t(
                'Connected to Shipper, Carrier/3PL & UN/NGO Logistics Portals with strict RBAC isolation.',
                'متصل ببوابات الشاحن والناقل والمنظمات الإنسانية مع عزل صارم للصلاحيات.'
              )}
            </span>
          </div>
          <Link href="/market" className="font-bold text-violet-400 hover:underline">
            {t('Open Marketplace →', 'العودة للسوق ←')}
          </Link>
        </div>
      </div>

      {expenseModalShipment && (
        <ShipmentExpensesAndProofModal
          shipment={expenseModalShipment}
          mode={viewerIsBroker || viewerIsCarrierOnly ? 'CARRIER' : 'SHIPPER'}
          onClose={() => setExpenseModalShipment(null)}
          onUpdated={() => void loadWorkspace()}
        />
      )}
    </PortalSidebarShell>
  );
}
