'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Anchor,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Globe2,
  MapPin,
  Package,
  Phone,
  Plane,
  Receipt,
  Search,
  Send,
  ShieldCheck,
  Truck,
  Warehouse,
} from 'lucide-react';
import {
  VIEWER_PERSONA_PROFILES,
  deriveLegacyMetricsFromQuantitySlots,
  getDefaultQuantitySlotsForTenant,
  getTenantCapabilityProfile,
  isTenantKybApproved,
  resolveFieldPlaceholders,
  resolveTenantBillingFinanceProfile,
  resolveViewerPersona,
  type GlobalPortMode,
  type QuantitySlotEntry,
  type TenantPublicProfile,
  type TransportModalityCode,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { DynamicQuantitySlotsField } from './DynamicQuantitySlotsField';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { ObsidianSelect } from './ObsidianSelect';
import { TenantStandaloneShell } from './TenantStandaloneShell';

interface TenantClientPortalViewProps {
  tenant: TenantPublicProfile;
  trucks: TruckUnitSummary[];
  supportPhone?: string;
}

type ClientTab = 'REQUEST' | 'TRACK' | 'QUOTES';

interface TrackLookupResult {
  found: boolean;
  kind?: 'SHIPMENT' | 'CLIENT_REQUEST';
  reference_code?: string;
  title_en?: string;
  title_ar?: string;
  client_name?: string;
  status?: string;
  origin_en?: string;
  origin_ar?: string;
  destination_en?: string;
  destination_ar?: string;
  cargo_weight_kg?: number;
  quoted_amount_cents?: number;
  volume?: string;
  notes?: string;
  created_at?: string;
  epod_verified?: boolean;
  vouchers_count?: number;
  proof_bundle?: Record<string, unknown> | null;
  official_vouchers?: Record<string, unknown>[];
  detail?: string;
}

export function TenantClientPortalView({
  tenant,
  trucks,
  supportPhone,
}: TenantClientPortalViewProps) {
  const { t, locale, formatMoney, isStandaloneTenantHost } = useTrucker();
  const isAr = locale === 'ar';
  const capability = useMemo(
    () => getTenantCapabilityProfile(tenant.tenant_type),
    [tenant.tenant_type]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(capability.canonicalType),
    [capability.canonicalType]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const billingProfile = useMemo(
    () => resolveTenantBillingFinanceProfile(capability.canonicalType),
    [capability.canonicalType]
  );
  const fieldPlaceholders = useMemo(
    () =>
      resolveFieldPlaceholders(
        capability.canonicalType,
        viewerPersona,
        isAr,
        tenant.slug
      ),
    [capability.canonicalType, viewerPersona, isAr, tenant.slug]
  );
  const showsFleetCards = capability.showsFleetWidgets;

  const [activeTab, setActiveTab] = useState<ClientTab>('REQUEST');

  // Client Request Form state (Global Ports + Dynamic Quantity Slots + Modality + OTHER)
  const defaultModeValue =
    capability.allowedModes.length > 1
      ? 'MULTIMODAL'
      : capability.allowedModes[0] || 'ROAD';
  const [transportMode, setTransportMode] = useState<string>(defaultModeValue);
  const [customTransportMode, setCustomTransportMode] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientCompany, setClientCompany] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [origin, setOrigin] = useState('');
  const [originPortCode, setOriginPortCode] = useState('');
  const [destination, setDestination] = useState('');
  const [destinationPortCode, setDestinationPortCode] = useState('');
  const [cargoDescription, setCargoDescription] = useState('');
  const [quantitySlots, setQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant(capability.canonicalType, capability.allowedModes[0])
  );
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  // Track & ePOD Verification state
  const [trackRef, setTrackRef] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackResult, setTrackResult] = useState<TrackLookupResult | null>(null);

  const primaryColor = tenant.branding?.primary_color || '#f59e0b';
  const portModeFilter: GlobalPortMode | 'ALL' =
    transportMode === 'SEA'
      ? 'SEA'
      : transportMode === 'AIR'
        ? 'AIR'
        : transportMode === 'ROAD'
          ? 'LAND_BORDER'
          : 'ALL';
  const activeSlotMode: TransportModalityCode | null =
    transportMode === 'SEA' || transportMode === 'AIR' || transportMode === 'ROAD'
      ? transportMode
      : null;

  const modeSelectOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    if (capability.allowedModes.includes('ROAD')) {
      opts.push({
        value: 'ROAD',
        label: t('Road Overland / Land Corridors', 'نقل بري / شاحنات وممرات حدودية'),
      });
    }
    if (capability.allowedModes.includes('SEA')) {
      opts.push({
        value: 'SEA',
        label: t('Sea Freight / Containers & Charter', 'شحن بحري / حاويات وتأجير سفن'),
      });
    }
    if (capability.allowedModes.includes('AIR')) {
      opts.push({
        value: 'AIR',
        label: t('Air Cargo / ULD & e-AWB', 'شحن جوي / وحدات ULD وبوليصة e-AWB'),
      });
    }
    if (capability.allowedModes.length > 1) {
      opts.push({
        value: 'MULTIMODAL',
        label: t('Multimodal Sea + Air + Land', 'متعدد الوسائط (بحري + جوي + بري)'),
      });
    }
    return opts;
  }, [capability.allowedModes, t]);

  const personaPortalCopy = useMemo(() => {
    switch (viewerPersona) {
      case 'ISSUER_NGO':
        return {
          eyebrowEn: 'Humanitarian Partner & Vendor Desk · 0% Commercial Fee',
          eyebrowAr: 'بوابة الشركاء ومزودي العمليات الإنسانية · عمولة 0%',
          heroDescEn:
            'Coordinate relief dispatches, customs exemption packs, Freight Manifest (FM-Sheet) inquiries, and verify cryptographic سند / ePOD proofs directly with our humanitarian operations desk.',
          heroDescAr:
            'نسّق عمليات الإمداد الإغاثي وحزم الإعفاءات الجمركية واستفسارات منافيست الشحن (FM-Sheet)، وتحقق من سندات الاستلام والتسليم الإلكترونية (ePOD) مباشرة مع مكتب العمليات الإنسانية.',
          formTitleEn: 'Submit Humanitarian Supply / Dispatch Inquiry',
          formTitleAr: 'تقديم طلب تنسيق إمداد إغاثي أو استفسار شحن',
          sideTitleEn: 'Humanitarian Operations & Compliance Desk',
          sideTitleAr: 'مكتب العمليات الإنسانية والامتثال',
          sideBodyEn:
            'All humanitarian tenders and freight dispatches operate under a locked 0% commercial platform fee with strict GL 1010 Escrow Trust segregation and customs exemption tracking.',
          sideBodyAr:
            'تعمل كافة المناقصات وعمليات الإمداد الإنساني بعمولة منصة تجارية 0% مقفلة، مع فصل صارم لحساب أمانة الضمان 1010 وتتبع الإعفاءات الجمركية.',
          quotesTitleEn: 'Sealed Tenders, FM-Sheets & Rate Cards',
          quotesTitleAr: 'المناقصات المختومة والمنافيست وجداول الأسعار',
          quotesDescEn:
            'Authorized carriers and vendors submit sealed bids and itemized rate cards against published solicitations. Contact our logistics desk for active tender dossiers.',
          quotesDescAr:
            'يقدّم الناقلون والموردون المعتمدون عطاءات مختومة وجداول أسعار مفصلة على المناقصات المنشورة. تواصل مع مكتب اللوجستيات لملفات المناقصات النشطة.',
        };
      case 'ISSUER_COMMERCIAL':
        return {
          eyebrowEn: 'Commercial Shipper Partner & Vendor Portal',
          eyebrowAr: 'بوابة الشركاء والموردين — شاحن تجاري',
          heroDescEn:
            'Submit carrier proposals, track commercial consignments, review RFQ schedules, and verify official سند / ePOD proofs directly with our supply-chain team.',
          heroDescAr:
            'قدّم عروض النقل وتابع الشحنات التجارية واطلع على جداول طلبات العروض، وتحقق من سندات الاستلام الإلكترونية (ePOD) مباشرة مع فريق سلسلة الإمداد.',
          formTitleEn: 'Submit Commercial Dispatch / Partner Inquiry',
          formTitleAr: 'تقديم طلب شحن تجاري أو عرض شريك',
          sideTitleEn: 'Commercial Supply-Chain & Escrow Desk',
          sideTitleAr: 'مكتب سلسلة الإمداد والضمان المالي',
          sideBodyEn:
            'All commercial freight awards and invoices are settled under segregated GL 1010 Escrow Trust controls with verified ePOD release.',
          sideBodyAr:
            'تتم تسوية كافة عقود وفواتير الشحن التجاري تحت ضوابط حساب أمانة الضمان 1010 المعزول وتحرير الدفعات بعد توثيق ePOD.',
          quotesTitleEn: 'Commercial RFQ Schedules & Invoices',
          quotesTitleAr: 'جداول عروض الأسعار والفواتير التجارية',
          quotesDescEn:
            'Approved vendors and logistics partners receive formal rate confirmations and digital invoices upon RFQ / Tender award.',
          quotesDescAr:
            'يتلقى الموردون وشركاء النقل المعتمدون تأكيدات الأسعار الرسمية والفواتير الرقمية فور ترسية طلبات العروض والمناقصات.',
        };
      case 'OPERATOR_SEA':
        return {
          eyebrowEn: 'Ocean Shipping Line & B/L Booking Portal',
          eyebrowAr: 'بوابة حجز الخط الملاحي وبوالص الشحن البحري',
          heroDescEn:
            'Request TEU/FEU container space or vessel charter bookings, track ocean B/L voyages, and verify quayside outturn tallies.',
          heroDescAr:
            'اطلب حجز مساحات حاويات TEU/FEU أو استئجار السفن، وتابع الرحلات البحرية وبوالص B/L، وتحقق من محاضر فرز الأرصفة.',
          formTitleEn: 'New Ocean Container / Charter Booking Request',
          formTitleAr: 'طلب حجز حاويات بحرية أو استئجار سفينة',
          sideTitleEn: 'Ocean Capacity & Charter Specifications',
          sideTitleAr: 'طاقة الشحن البحري ومواصفات التأجير',
          sideBodyEn:
            'Supports UN/LOCODE seaports, locked 49.2 CBM/FEU charter ratios, Incoterms 2020 (DPU/CIF/FOB), and Master B/L tracking.',
          sideBodyAr:
            'يدعم الموانئ البحرية بترميز UN/LOCODE ونسبة التحويل المعتمدة 49.2 CBM/FEU وشروط Incoterms 2020 وتتبع بوالص B/L.',
          quotesTitleEn: 'Ocean Freight Tariffs & Charter Quotes',
          quotesTitleAr: 'تعرفة الشحن البحري وعروض التأجير',
          quotesDescEn:
            'Submit your port pair and TEU/FEU/CBM volume to receive an itemized ocean freight quotation and proforma invoice.',
          quotesDescAr:
            'أدخل ميناء التحميل والوجهة وكميات TEU/FEU/CBM للحصول على عرض سعر بحري مفصل وفاتورة مبدئية.',
        };
      case 'OPERATOR_AIR':
        return {
          eyebrowEn: 'Air Cargo & IATA e-AWB Booking Portal',
          eyebrowAr: 'بوابة حجز الشحن الجوي وبوالص e-AWB',
          heroDescEn:
            'Book urgent air cargo, ULD allocations, or pharma cold-chain flights, track e-AWB milestones, and verify airport handover proofs.',
          heroDescAr:
            'احجز الشحن الجوي العاجل أو حصص ULD أو رحلات سلسلة التبريد الدوائية، وتابع بوالص e-AWB ومحاضر التسليم بالمطارات.',
          formTitleEn: 'New Air Cargo / ULD Charter Request',
          formTitleAr: 'طلب حجز شحن جوي أو استئجار طائرة',
          sideTitleEn: 'Air Cargo & Cold-Chain Readiness',
          sideTitleAr: 'جاهزية الشحن الجوي وسلسلة التبريد',
          sideBodyEn:
            'Supports IATA cargo airports, ULD/AWB chargeable weight calculations, pharma SLED/batch compliance, and rapid charter dispatch.',
          sideBodyAr:
            'يدعم مطارات الشحن الجوي (IATA) وحسابات الوزن الخاضع للشحن ULD/AWB وامتثال صلاحية الأدوية SLED.',
          quotesTitleEn: 'Air Freight Rates & Charter Quotes',
          quotesTitleAr: 'تعرفة الشحن الجوي وعروض الاستئجار',
          quotesDescEn:
            'Submit origin/destination IATA codes and ULD/KG quantities for an itemized air cargo quote.',
          quotesDescAr:
            'أدخل رموز مطارات IATA وكميات ULD/KG للحصول على عرض سعر شحن جوي مفصل.',
        };
      case 'CLEARANCE_BROKER':
        return {
          eyebrowEn: 'Licensed Customs Clearance & Exemptions Desk',
          eyebrowAr: 'بوابة التخليص الجمركي والإعفاءات المعتمدة',
          heroDescEn:
            'Submit customs clearance dossiers, HS/ACD declarations, Aden/Sanaa exemption files, and border checkpoint releases.',
          heroDescAr:
            'قدّم ملفات التخليص الجمركي وبيانات HS/ACD وملفات الإعفاءات في عدن وصنعاء وإفراجات المنافذ الحدودية.',
          formTitleEn: 'New Customs Clearance / Exemption Filing Request',
          formTitleAr: 'طلب تخليص جمركي أو ملف إعفاء جديد',
          sideTitleEn: 'Active Ports & Border Checkpoints',
          sideTitleAr: 'الموانئ والمنافذ الحدودية المغطاة',
          sideBodyEn:
            'Direct customs representation across Aden, Hodeidah, Salalah, Shahen, Al Wadeeah, and Afar/Dhamar checkpoints with itemized authority receipts.',
          sideBodyAr:
            'تمثيل جمركي مباشر في عدن والحديدة وصلالة ومنفذ شحن والوديعة ونقطة عفار/ذمار بسندات رسوم مفصلة.',
          quotesTitleEn: 'Clearance Fee Schedule & Disbursements',
          quotesTitleAr: 'جدول رسوم التخليص والسندات الجمركية',
          quotesDescEn:
            'Submit your port of entry and cargo units to receive an itemized customs clearance and release-order schedule.',
          quotesDescAr:
            'أدخل منفذ الدخول وتفاصيل البضاعة للحصول على جدول رسوم التخليص وأوامر الإفراج المفصل.',
        };
      case 'WAREHOUSE_WH':
        return {
          eyebrowEn: 'Bonded Warehouse, Cold-Chain & GRN Portal',
          eyebrowAr: 'بوابة المستودع الجمركي وسلاسل التبريد والاستلام',
          heroDescEn:
            'Book bonded pallet/CBM storage, request cold-chain SLED batch receiving (GRN), and verify warehouse release vouchers.',
          heroDescAr:
            'احجز مساحات تخزين جمركي بالطبليات أو CBM، واطلب استلام دفعات مبردة (GRN) بمراقبة صلاحية SLED، وتحقق من سندات الصرف.',
          formTitleEn: 'New Storage / Inbound GRN Request',
          formTitleAr: 'طلب تخزين مستودعي أو استلام GRN جديد',
          sideTitleEn: 'Bonded Zones & SLED Quarantine Controls',
          sideTitleAr: 'مناطق التخزين الجمركي وضوابط SLED',
          sideBodyEn:
            'Ambient, chilled (+2°C to +8°C), and bonded fulfillment zones with batch SLED quarantine tracking and GAAP GL 4035 billing.',
          sideBodyAr:
            'مناطق تخزين جافة ومبردة (+2 إلى +8 درجات) ومستودعات جمركية بتتبع حجر الصلاحية SLED وفوترة محاسبية دقيقة.',
          quotesTitleEn: 'Storage & Handling Tariffs',
          quotesTitleAr: 'تعرفة التخزين والمناولة المستودعية',
          quotesDescEn:
            'Submit pallet/CBM/carton counts and temperature needs for a tailored warehousing rate card.',
          quotesDescAr:
            'أدخل عدد الطبليات أو CBM أو الكراتين ومتطلبات التبريد للحصول على جدول تسعير التخزين.',
        };
      default:
        return {
          eyebrowEn: 'Dedicated Client & Partner Portal',
          eyebrowAr: 'بوابة العملاء والشركاء المخصصة',
          heroDescEn:
            'Submit direct freight & service requests, track active shipments, inspect quotes/invoices, and verify official سند / ePOD delivery proofs directly with our operations team.',
          heroDescAr:
            'أرسل طلبات الشحن والخدمات مباشرة، وتابع شحناتك الحية، واطلع على عروض الأسعار والفواتير، وتحقق من سندات الاستلام والتسليم الإلكترونية (ePOD) مباشرة مع فريق العمليات لدينا.',
          formTitleEn: 'New Service / Shipment Request',
          formTitleAr: 'طلب شحن أو خدمة نقل جديدة',
          sideTitleEn: 'Available Fleet Units',
          sideTitleAr: 'الشاحنات المتاحة لدى المؤسسة',
          sideBodyEn:
            'Submit your shipment details and our dispatch team will assign the optimal unit.',
          sideBodyAr:
            'أرسل تفاصيل شحنتك وسيقوم فريق التشغيل بتخصيص الشاحنة المناسبة.',
          quotesTitleEn: 'Service Rates, Quotes & Invoices',
          quotesTitleAr: 'عروض الأسعار والتسعير والفواتير',
          quotesDescEn:
            'Standard indicative tariffs for this organization. Final quotes and digital invoices are issued upon shipment request confirmation.',
          quotesDescAr:
            'التعرفة الاسترشادية للمؤسسة. يتم إصدار عروض الأسعار النهائية والفواتير الرقمية فور تأكيد طلب الشحن.',
        };
    }
  }, [viewerPersona]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSubmittedRef(null);
    if (!origin.trim() || !destination.trim()) {
      setSubmitError(
        t(
          'Please select or enter both Origin and Destination ports/locations.',
          'يرجى اختيار أو إدخال ميناء/موقع التحميل والوجهة.'
        )
      );
      return;
    }
    setSubmitting(true);
    try {
      const legacyMetrics = deriveLegacyMetricsFromQuantitySlots(quantitySlots);
      const effectiveMode =
        transportMode === 'OTHER' && customTransportMode.trim()
          ? `OTHER:${customTransportMode.trim()}`
          : transportMode;
      const res = await fetch('/api/v2/tenant-portal/client-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant-Slug': tenant.slug,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          transport_mode: effectiveMode,
          request_scope: capability.canonicalType,
          client_name: clientName,
          client_company: clientCompany || clientName,
          client_phone: clientPhone,
          client_email: clientEmail,
          origin,
          origin_port_code: originPortCode || undefined,
          destination,
          destination_port_code: destinationPortCode || undefined,
          cargo_description: cargoDescription,
          weight_tons: String(legacyMetrics.weight_mt || 1),
          quantity_slots: quantitySlots,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(
          data?.detail || t('Could not submit request. Please check your details.', 'تعذر إرسال الطلب. يرجى مراجعة البيانات.')
        );
        return;
      }
      setSubmittedRef(data.reference_code);
      setTrackRef(data.reference_code);
      setClientName('');
      setClientCompany('');
      setClientPhone('');
      setClientEmail('');
      setOrigin('');
      setOriginPortCode('');
      setDestination('');
      setDestinationPortCode('');
      setCargoDescription('');
      setQuantitySlots(
        getDefaultQuantitySlotsForTenant(capability.canonicalType, capability.allowedModes[0])
      );
      setNotes('');
    } catch {
      setSubmitError(t('Connection error while sending request.', 'حدث خطأ في الاتصال أثناء إرسال الطلب.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = trackRef.trim();
    if (!cleaned) return;
    setTrackingLoading(true);
    setTrackResult(null);
    try {
      const res = await fetch(
        `/api/v2/tenant-portal/track?slug=${encodeURIComponent(tenant.slug)}&ref=${encodeURIComponent(cleaned)}`,
        {
          headers: {
            'X-Tenant-Slug': tenant.slug,
          },
        }
      );
      const data = (await res.json()) as TrackLookupResult;
      setTrackResult(data);
    } catch {
      setTrackResult({
        found: false,
        detail: t('Unable to query tracking status right now.', 'تعذر الاستعلام عن حالة التتبع حالياً.'),
      });
    } finally {
      setTrackingLoading(false);
    }
  };

  const tabs: { id: ClientTab; icon: typeof ClipboardList; en: string; ar: string }[] = [
    {
      id: 'REQUEST',
      icon: Send,
      en: viewerPersona === 'ISSUER_NGO' ? 'Partner Dispatch Inquiry' : 'Submit Service Request',
      ar: viewerPersona === 'ISSUER_NGO' ? 'طلب تنسيق إمداد إغاثي' : 'طلب شحن / خدمة',
    },
    { id: 'TRACK', icon: FileCheck2, en: 'Track & Verify سند / ePOD', ar: 'التتبع والتحقق من السند' },
    {
      id: 'QUOTES',
      icon: Receipt,
      en: viewerPersona === 'ISSUER_NGO' ? 'Tenders & Rate Cards' : 'Quotes, Rates & Invoices',
      ar: viewerPersona === 'ISSUER_NGO' ? 'المناقصات وجداول الأسعار' : 'عروض الأسعار والفواتير',
    },
  ];

  const loginHref = isStandaloneTenantHost ? '/login' : `/${tenant.slug}/login`;

  return (
    <TenantStandaloneShell tenant={tenant} activeNav="client-portal" supportPhone={supportPhone}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8 overflow-x-hidden">
        {/* Client Portal Hero (Obsidian/Amber + Persona-Aware) */}
        <section
          className="rounded-3xl bg-slate-950/95 p-6 sm:p-8 border border-amber-500/30 space-y-4 shadow-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                <span className="px-2.5 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-400 font-mono">
                  {t(personaMeta.workspaceBadgeEn, personaMeta.workspaceBadgeAr)}
                </span>
                <span className="text-amber-400">
                  {t(personaPortalCopy.eyebrowEn, personaPortalCopy.eyebrowAr)}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-100 break-words">
                {t(tenant.name_en, tenant.name_ar)}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
                {t(personaPortalCopy.heroDescEn, personaPortalCopy.heroDescAr)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isTenantKybApproved(tenant) ? (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-950/50 text-emerald-300"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{t('Approved', 'معتمد رسمياً')}</span>
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-amber-500/40 bg-amber-950/50 text-amber-300"
                >
                  <span>{t('Pending Verification', 'قيد المراجعة والتوثيق')}</span>
                </span>
              )}
              {supportPhone && (
                <a
                  href={`https://wa.me/${supportPhone.replace(/[^\d]/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-950/50 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/20 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span dir="ltr">{supportPhone}</span>
                </a>
              )}
            </div>
          </div>

          {/* Portal Tabs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-3 px-4 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors border ${
                    active
                      ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                      : 'bg-slate-900/90 border-amber-500/25 text-slate-300 hover:border-amber-500/50 hover:text-amber-300'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t(tab.en, tab.ar)}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Tab 1: Submit Service / Partner Dispatch Request */}
        {activeTab === 'REQUEST' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSubmitRequest}
              className="lg:col-span-8 min-w-0 rounded-3xl bg-slate-950/95 border border-amber-500/30 p-6 sm:p-8 space-y-5 shadow-xl"
            >
              <div className="space-y-1">
                <h2 className="text-lg font-extrabold text-slate-100 flex items-center gap-2">
                  <Package className="w-5 h-5 text-amber-400 shrink-0" />
                  <span>{t(personaPortalCopy.formTitleEn, personaPortalCopy.formTitleAr)}</span>
                </h2>
                <p className="text-xs text-slate-400">
                  {t(
                    'Your request is recorded directly inside this organization’s isolated operations database.',
                    'يتم حفظ طلبك مباشرة داخل قاعدة بيانات العمليات المعزولة لهذه المؤسسة فقط.'
                  )}
                </p>
              </div>

              {submittedRef && (
                <div className="p-4 rounded-2xl border border-emerald-500/40 bg-emerald-950/40 text-emerald-300 text-xs space-y-1.5">
                  <div className="font-extrabold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {t('Request Submitted Successfully!', 'تم استلام الطلب بنجاح!')}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-100" dir="ltr">
                    {t('Reference Code:', 'رقم المرجع:')} {submittedRef}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('TRACK')}
                    className="underline font-bold text-amber-400 cursor-pointer"
                  >
                    {t('Track this request now →', 'تتبع هذا الطلب الآن ←')}
                  </button>
                </div>
              )}

              {submitError && (
                <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-950/40 text-rose-300 text-xs font-bold">
                  {submitError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {t('Your Name *', 'الاسم الكامل *')}
                  </label>
                  <input
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder={t('e.g. Abdullah Al-Mansoor', 'مثال: عبدالله المنصور')}
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {t('Organization / Partner Name', 'اسم الجهة / الشريك')}
                  </label>
                  <input
                    value={clientCompany}
                    onChange={(e) => setClientCompany(e.target.value)}
                    placeholder={t('Optional', 'اختياري')}
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {t('WhatsApp / Phone *', 'رقم الهاتف / واتساب *')}
                  </label>
                  <input
                    required
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder={fieldPlaceholders.phone}
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3.5 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {t('Email (Optional)', 'البريد الإلكتروني (اختياري)')}
                  </label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder={fieldPlaceholders.email}
                    dir="ltr"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3.5 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* Transport Mode Selector (Scoped by Tenant Capability + OTHER escape hatch) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {t('Transport Mode / Service Line', 'وسيلة النقل / خط الخدمة')}
                  </label>
                  <ObsidianSelect
                    value={transportMode}
                    onChange={setTransportMode}
                    locale={locale}
                    allowOther
                    customValue={customTransportMode}
                    onCustomValueChange={setCustomTransportMode}
                    otherLabelEn="Other (Custom Service Mode)"
                    otherLabelAr="أخرى (وسيلة أو خدمة مخصصة)"
                    customPlaceholder={t(
                      'Specify custom transport or logistics mode...',
                      'حدد وسيلة النقل أو الخدمة المخصصة...'
                    )}
                    options={modeSelectOptions}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {t('Cargo / Relief Description *', 'وصف البضاعة / الإمدادات *')}
                  </label>
                  <input
                    required
                    value={cargoDescription}
                    onChange={(e) => setCargoDescription(e.target.value)}
                    placeholder={fieldPlaceholders.cargoDescription}
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* Global Air / Sea / Land Ports & Checkpoints with OTHER custom fallback */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <GlobalPortCombobox
                  value={origin}
                  onChange={(val, port) => {
                    setOrigin(port ? (isAr ? port.name_ar : port.name_en) : val);
                    setOriginPortCode(port?.code || '');
                  }}
                  locale={locale}
                  label={t('Origin Port / City / Checkpoint *', 'ميناء / مدينة / منفذ التحميل *')}
                  placeholderEn="Search Salalah, Aden, Jeddah, DXB or enter custom..."
                  placeholderAr="ابحث عن صلالة، عدن، جدة، شحن أو أدخل موقعاً مخصصاً..."
                  modeFilter={portModeFilter}
                  valueMode="name"
                  allowCustomFallback
                />
                <GlobalPortCombobox
                  value={destination}
                  onChange={(val, port) => {
                    setDestination(port ? (isAr ? port.name_ar : port.name_en) : val);
                    setDestinationPortCode(port?.code || '');
                  }}
                  locale={locale}
                  label={t('Destination Port / Hub / Checkpoint *', 'ميناء / وجهة / منفذ التفريغ *')}
                  placeholderEn="Search Sana'a, Aden, Shahen, Afar or enter custom..."
                  placeholderAr="ابحث عن صنعاء، عدن، شحن، عفار أو أدخل وجهة مخصصة..."
                  modeFilter={portModeFilter}
                  valueMode="name"
                  allowCustomFallback
                />
              </div>

              {/* Dynamic Quantity / Equipment Unit Slots + OTHER custom unit */}
              <DynamicQuantitySlotsField
                locale={locale}
                label={t(
                  'Cargo Quantities & Equipment Units (Containers, Trucks, ULD, CBM, MT, Pallets or Other)',
                  'الكميات ووحدات الشحن والمعدات (حاويات، شاحنات، ULD، م³، طن، طبليات أو أخرى)'
                )}
                tenantType={capability.canonicalType}
                activeMode={activeSlotMode}
                slots={quantitySlots}
                onChange={setQuantitySlots}
                showEscrow1010Badge
              />

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-200 block">
                  {t('Additional Notes / Special Handling', 'ملاحظات إضافية أو متطلبات خاصة')}
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t(
                    'Preferred loading date, customs exemption / Incoterms 2020, cold-chain SLED, or special handling...',
                    'تاريخ التحميل المفضل، الإعفاءات الجمركية / شروط Incoterms 2020، سلسلة التبريد SLED، أو متطلبات خاصة...'
                  )}
                  className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>
                  {submitting
                    ? t('Submitting Request...', 'جاري إرسال الطلب...')
                    : t('Submit Direct Request', 'إرسال الطلب مباشرة')}
                </span>
              </button>
            </form>

            {/* Right Sidebar: Persona-Aware Capability Snapshot (Fleet cards strictly ONLY for fleet-capable tenants) */}
            <aside className="lg:col-span-4 space-y-4">
              <div className="rounded-3xl bg-slate-950/95 border border-amber-500/30 p-6 space-y-4 shadow-xl">
                <h3 className="font-extrabold text-sm text-slate-100 flex items-center gap-2">
                  {showsFleetCards ? (
                    <Truck className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : viewerPersona === 'OPERATOR_SEA' ? (
                    <Anchor className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : viewerPersona === 'OPERATOR_AIR' ? (
                    <Plane className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : viewerPersona === 'WAREHOUSE_WH' ? (
                    <Warehouse className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : (
                    <Globe2 className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span>{t(personaPortalCopy.sideTitleEn, personaPortalCopy.sideTitleAr)}</span>
                </h3>

                {showsFleetCards ? (
                  trucks.length === 0 ? (
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {t(personaPortalCopy.sideBodyEn, personaPortalCopy.sideBodyAr)}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {trucks.slice(0, 4).map((tr) => (
                        <div
                          key={tr.id}
                          className="rounded-2xl border border-amber-500/25 bg-slate-900/90 p-3.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-amber-400" dir="ltr">
                              {tr.plate || tr.model}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400">
                              {tr.status}
                            </span>
                          </div>
                          <div className="font-bold text-slate-100">{tr.model}</div>
                          <div className="text-slate-400">
                            {tr.type} · {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons', 'طن')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : (
                  <div className="space-y-3 text-xs">
                    <p className="text-slate-300 leading-relaxed">
                      {t(personaPortalCopy.sideBodyEn, personaPortalCopy.sideBodyAr)}
                    </p>
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/30 p-3.5 space-y-1.5">
                      <div className="font-extrabold text-emerald-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>{t(billingProfile.billingBadgeEn, billingProfile.billingBadgeAr)}</span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t(
                          'US GAAP GL 1010 Escrow Trust vs GL 1000 Operating Cash strictly segregated.',
                          'فصل محاسبي صارم بين حساب أمانة الضمان 1010 والنقد التشغيلي 1000.'
                        )}
                      </div>
                    </div>
                    <Link
                      href={loginHref}
                      className="w-full py-2.5 px-4 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-extrabold text-xs inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>{t('Authorized Staff / Partner Sign In', 'دخول فريق العمليات والشركاء')}</span>
                    </Link>
                  </div>
                )}
              </div>
            </aside>
          </section>
        )}

        {/* Tab 2: Track Shipment & Verify سند / ePOD */}
        {activeTab === 'TRACK' && (
          <section className="lightable-card rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold flex items-center gap-2">
                <FileCheck2 className="w-5 h-5" style={{ color: primaryColor }} />
                <span>{t('Track Shipment & Verify سند / ePOD Proof', 'تتبع الشحنات والتحقق من سند الاستلام (ePOD)')}</span>
              </h2>
              <p className="text-xs theme-muted">
                {t(
                  'Enter your shipment reference, client request reference (REQ-...), or official سند voucher code.',
                  'أدخل رقم مرجع الشحنة أو رقم الطلب (REQ-...) أو رمز السند الرسمي للتحقق من الحالة وإثبات التسليم.'
                )}
              </p>
            </div>

            <form onSubmit={handleTrackLookup} className="flex flex-col sm:flex-row gap-3">
              <input
                required
                value={trackRef}
                onChange={(e) => setTrackRef(e.target.value)}
                placeholder="REQ-... / TRK-..."
                dir="ltr"
                className="theme-input flex-1 rounded-xl px-4 py-3 font-mono text-sm"
              />
              <button
                type="submit"
                disabled={trackingLoading}
                className="px-6 py-3 rounded-xl text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                <Search className="w-4 h-4" />
                <span>{trackingLoading ? t('Searching...', 'جاري البحث...') : t('Verify & Track', 'تحقق وتتبع')}</span>
              </button>
            </form>

            {trackResult && (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 text-xs">
                {!trackResult.found ? (
                  <div className="text-rose-600 dark:text-rose-400 font-bold">
                    {trackResult.detail ||
                      t('No record found matching this reference.', 'لم يتم العثور على سجل مطابق لهذا المرجع.')}
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-sm font-extrabold" style={{ color: primaryColor }} dir="ltr">
                          {trackResult.reference_code}
                        </div>
                        <div className="font-bold text-base mt-0.5">
                          {trackResult.kind === 'CLIENT_REQUEST'
                            ? `${t('Client Request', 'طلب عميل')} — ${trackResult.client_name || ''}`
                            : t(trackResult.title_en || '', trackResult.title_ar || trackResult.title_en || '')}
                        </div>
                      </div>
                      <span className="px-3 py-1 rounded-full font-mono font-bold bg-emerald-500/15 text-emerald-500">
                        {trackResult.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-1">
                        <div className="theme-muted flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>{t('Corridor / Notes', 'المسار / التفاصيل')}</span>
                        </div>
                        <div className="font-semibold">
                          {trackResult.notes ||
                            `${t(trackResult.origin_en || '', trackResult.origin_ar || '')}${
                              trackResult.destination_en ? ` → ${t(trackResult.destination_en, trackResult.destination_ar || '')}` : ''
                            }`}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-1">
                        <div className="theme-muted">{t('Weight / Volume', 'الوزن / الحمولة')}</div>
                        <div className="font-mono font-bold" dir="ltr">
                          {trackResult.volume ||
                            `${((trackResult.cargo_weight_kg || 0) / 1000).toFixed(1)} MT`}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-1">
                        <div className="theme-muted">{t('سند / ePOD Verification', 'التحقق من السند / ePOD')}</div>
                        <div className="font-bold text-emerald-500 flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {trackResult.epod_verified
                              ? t('ePOD Cryptographic Proof Verified', 'تم التحقق من السند الإلكتروني ePOD')
                              : t('Registered in Tenant Isolated DB', 'مسجل وموثق في قاعدة المؤسسة')}
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Quotes, Rate Cards & Invoices (Persona-Aware) */}
        {activeTab === 'QUOTES' && (
          <section className="rounded-3xl bg-slate-950/95 border border-amber-500/30 p-6 sm:p-8 space-y-5 shadow-xl">
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-slate-100 flex items-center gap-2">
                <Receipt className="w-5 h-5 text-amber-400" />
                <span>{t(personaPortalCopy.quotesTitleEn, personaPortalCopy.quotesTitleAr)}</span>
              </h2>
              <p className="text-xs text-slate-400">
                {t(personaPortalCopy.quotesDescEn, personaPortalCopy.quotesDescAr)}
              </p>
            </div>

            {!showsFleetCards || trucks.length === 0 ? (
              <div className="rounded-2xl border border-amber-500/25 bg-slate-900/80 p-6 text-xs text-slate-300 space-y-3">
                <p>
                  {t(
                    'Submit your corridor, port pair, and dynamic cargo quantities on the Request tab to receive an itemized rate card or quotation from our operations desk.',
                    'أدخل المسار والموانئ والكميات عبر تبويب الطلبات للحصول على جدول أسعار مفصل أو عرض سعر رسمي من مكتب العمليات.'
                  )}
                </p>
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-3 py-1.5 text-[11px] font-bold text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{t(billingProfile.billingBadgeEn, billingProfile.billingBadgeAr)}</span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {trucks.map((tr) => (
                  <div
                    key={tr.id}
                    className="rounded-2xl border border-amber-500/25 bg-slate-900/90 p-5 flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="font-mono text-xs font-bold text-amber-400" dir="ltr">
                        {tr.plate || tr.model} · {tr.type}
                      </div>
                      <div className="font-extrabold text-sm text-slate-100">{tr.model}</div>
                      <div className="text-xs text-slate-400">
                        {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons capacity', 'طن حمولة')}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="font-mono font-extrabold text-base text-amber-400" dir="ltr">
                        {formatMoney(tr.rate || 45000)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t('Daily / Charter Base', 'التسعيرة اليومية الاسترشادية')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </TenantStandaloneShell>
  );
}
