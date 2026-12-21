'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Anchor,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCheck2,
  HeartHandshake,
  Layers,
  Loader2,
  Package,
  Plane,
  Truck,
  Warehouse,
} from 'lucide-react';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  CUSTOMS_CORRIDOR_REGIME_LABELS,
  CUSTOMS_PORTS_AND_CROSSINGS,
  TRUCK_PRICING_MODE_LABELS,
  VIEWER_PERSONA_PROFILES,
  getTenantCapabilityProfile,
  normalizeSlug,
  resolveFieldPlaceholders,
  resolveViewerPersona,
  type CurrencyCode,
  type CustomsCorridorRegime,
  type RegistrationTrack,
  type TruckPricingMode,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import {
  useFeedbackAndSafety,
  useUnsavedChangesGuard,
} from '../context/FeedbackAndSafetyContext';
import { GlobalPortCombobox } from './GlobalPortCombobox';
import { ObsidianSelect } from './ObsidianSelect';
import { EquipmentSelect } from './EquipmentSelect';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';

const TRACK_CARDS: {
  id: RegistrationTrack;
  icon: typeof Truck;
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
  rolesEn: string;
  rolesAr: string;
}[] = [
    {
      id: 'TRUCKER',
      icon: Truck,
      titleEn: 'Individual Trucker / Owner-Operator',
      titleAr: 'سائق مستقل / مالك شاحنة',
      descEn: 'Register yourself and your truck to receive direct rentals, bid on loads, and unlock 40% fuel advances.',
      descAr: 'سجّل بياناتك وشاحنتك لاستقبال طلبات التأجير المباشر والمزايدة على الشحنات وسلف الوقود حتى 40%.',
      rolesEn: 'DRIVER · CARRIER',
      rolesAr: 'سائق · ناقل',
    },
    {
      id: 'FLEET',
      icon: Building2,
      titleEn: 'Fleet / Carrier Company',
      titleAr: 'شركة نقل / أسطول شاحنات',
      descEn: 'Reserve your branded `/slug` portal, onboard multi-truck fleets, and manage dispatch & GAAP settlements.',
      descAr: 'احجز رابط شركتك الخاص، أدر أسطول شاحناتك وسائقيك، وتابع الإرسال والتسويات المحاسبية.',
      rolesEn: 'CARRIER ADMIN · DISPATCHER',
      rolesAr: 'إدارة أسطول · إرسال',
    },
    {
      id: 'SHIPPER',
      icon: Package,
      titleEn: 'Shipper / Warehouse / Company (Free $0)',
      titleAr: 'شاحن / مستودع / شركة (مجاني $0)',
      descEn: 'Free ($0) base access: get your isolated PostgreSQL DB + branded home page, publish shipments & compare 9-model carrier quotes.',
      descAr: 'مجاني ($0): احصل على قاعدة بيانات PostgreSQL معزولة وصفحة مؤسسية مستقلة وانشر الشحنات مجاناً بدون حواجز دفع.',
      rolesEn: 'FREE_SHIPPER ($0) · WAREHOUSE · COMPANY',
      rolesAr: 'مجاني $0 · شاحن · مستودع · شركة',
    },
    {
      id: 'NGO_HUMANITARIAN',
      icon: HeartHandshake,
      titleEn: 'UN Agency & Humanitarian NGO (Free $0 · 0% Fee)',
      titleAr: 'منظمة أممية أو إنسانية UN & NGOs (مجاني $0 · عمولة 0%)',
      descEn: 'Dedicated /ngo-portal with 0% commercial platform fee on humanitarian aid, FSAC/WHO cold-chain convoys, donor/grant tracking & Sanad/ePOD audit bundles.',
      descAr: 'بوابة مستقلة /ngo-portal بعمولة منصة 0% على شحنات الإغاثة وسلاسل التبريد الطبية وتوثيق المانحين والسندات مجاناً.',
      rolesEn: 'FREE_NGO_HUMANITARIAN ($0) · 0% AID FEE',
      rolesAr: 'مجاني $0 · عمولة 0% · UN & NGOs',
    },
    {
      id: 'HYBRID',
      icon: Layers,
      titleEn: 'Broker / Hybrid 3PL Partner',
      titleAr: 'وسيط شحن / شريك 3PL مزدوج',
      descEn: 'Dual-role HYBRID organization operating both as a Shipper client of carriers and as a Carrier/Broker for shippers.',
      descAr: 'حساب مزدوج يتيح لمؤسستك العمل كشاحن يستأجر الشاحنات وناقل/وسيط يخدم التجار دون إعادة تسجيل دخول.',
      rolesEn: 'CARRIER · SHIPPER · BROKER',
      rolesAr: 'ناقل · شاحن · وسيط',
    },
    {
      id: 'CUSTOMS_BROKER',
      icon: FileCheck2,
      titleEn: 'Licensed Customs Broker Partner',
      titleAr: 'مخلص جمركي مرخص (شريك تخليص)',
      descEn: 'Access /customs-portal to manage authorized client declarations, Yemen ACD/HS/exemption filings, bonded seals, and official Sanad customs receipts.',
      descAr: 'بوابة /customs-portal لإدارة بيانات العملاء المفوّضة، مراجع ACD و HS والإعفاءات، مراحل الإفراج، وإرفاق سندات الجمارك الرسمية.',
      rolesEn: 'CUSTOMS_BROKER · PORTS & BORDERS',
      rolesAr: 'مخلص جمركي · موانئ ومنافذ',
    },
    {
      id: 'SEA_CARRIER_LINE',
      icon: Anchor,
      titleEn: 'Ocean Shipping Line / NVOCC',
      titleAr: 'خط ملاحي بحري / مشغل حاويات NVOCC',
      descEn: 'Publish vessel voyages, container slots (20\'/40\'/Reefer/ISO Tank), Master B/Ls, and port schedules across Aden, Hodeidah, Salalah, Jeddah & global ports.',
      descAr: 'انشر الرحلات البحرية وسعات الحاويات (20/40/مبرد/ISO) وبوالص الشحن وجداول الموانئ الإقليمية والعالمية.',
      rolesEn: 'SEA_CARRIER_LINE · VESSELS & B/L',
      rolesAr: 'خط شحن بحري · سفن وبوالص',
    },
    {
      id: 'AIR_CARRIER_CARGO',
      icon: Plane,
      titleEn: 'Air Cargo Airline / GSA',
      titleAr: 'ناقل شحن جوي / وكيل مبيعات عام GSA',
      descEn: 'Manage cargo flights, ULD (PMC/AKE) capacity, IATA e-AWBs, and pharma cold-chain slots (+2°C to +8°C / -20°C) across global IATA airports.',
      descAr: 'أدر رحلات الشحن الجوي وسعات ULD وبوالص e-AWB وممرات سلسلة التبريد الطبية عبر مطارات IATA العالمية.',
      rolesEn: 'AIR_CARRIER_CARGO · FLIGHTS & e-AWB',
      rolesAr: 'شحن جوي · رحلات وe-AWB',
    },
    {
      id: 'WAREHOUSE_OPERATOR',
      icon: Warehouse,
      titleEn: 'Bonded / Free-Zone Warehouse Operator',
      titleAr: 'مشغل مستودعات جمركية / منطقة حرة',
      descEn: 'Run WMS zones & bins, GRN receiving/dispatch, batch & SLED/BBD expiry tracking, and pallet/CBM storage billing for commercial & humanitarian cargo.',
      descAr: 'أدر مناطق ورفوف المستودعات، سندات الاستلام GRN، تتبع الدفعات وتواريخ الصلاحية SLED، وفوترة الطبالي وCBM.',
      rolesEn: 'WAREHOUSE_OPERATOR · WMS & GRN',
      rolesAr: 'مشغل مستودعات · WMS وGRN',
    },
  ];

const CARGO_CATEGORIES = [
  { code: 'FOOD_STAPLES', en: 'Grain, Flour & Food Staples', ar: 'حبوب ودقيق ومواد غذائية' },
  { code: 'PHARMA_COLD_CHAIN', en: 'Pharma & Cold-Chain (+4°C / -18°C)', ar: 'أدوية وسلاسل تبريد' },
  { code: 'CONTAINERIZED_RETAIL', en: 'Containerized Commercial Retail', ar: 'حاويات وبضائع تجارية' },
  { code: 'SOLAR_ENERGY', en: 'Solar, Batteries & Electronics', ar: 'طاقة شمسية وإلكترونيات' },
  { code: 'HEAVY_MACHINERY', en: 'Construction & Heavy Machinery', ar: 'معدات ثقيلة ومواد بناء' },
];

export function RegistrationWizard() {
  const { t, locale, apiBase, authFetch, setSession } = useTrucker();
  const { notifyAction, beginBusy } = useFeedbackAndSafety();
  const router = useRouter();

  const [track, setTrack] = useState<RegistrationTrack>('SHIPPER');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedPlanCode, setSelectedPlanCode] = useState<string>('');
  const [selectedPlanCycle, setSelectedPlanCycle] = useState<string>('ANNUAL');

  // Step 1: Identity
  const [fullNameAr, setFullNameAr] = useState('');
  const [fullNameEn, setFullNameEn] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('+967');

  // Step 2: Role-specific operational details
  const [companyNameAr, setCompanyNameAr] = useState('');
  const [companyNameEn, setCompanyNameEn] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const fieldPlaceholders = resolveFieldPlaceholders(
    track,
    resolveViewerPersona(track),
    locale === 'ar',
    tenantSlug
  );
  const [slugStatus, setSlugStatus] = useState<{
    checking: boolean;
    available: boolean | null;
    reason?: string;
    suggestions?: string[];
  }>({ checking: false, available: null });
  const [commercialRegId, setCommercialRegId] = useState('');
  const [homeHub, setHomeHub] = useState('YE-ADE');
  const [fleetSize, setFleetSize] = useState('5');
  const [seatCount, setSeatCount] = useState('5');
  const [cargoCategory, setCargoCategory] = useState('FOOD_STAPLES');

  // Trucker-specific fields
  const [driverLicense, setDriverLicense] = useState('');
  const [truckType, setTruckType] = useState('FLATBED_12M');
  const [plateNumber, setPlateNumber] = useState('');
  const [truckModel, setTruckModel] = useState('');
  const [vinOrChassis, setVinOrChassis] = useState('');
  const [pricingMode, setPricingMode] = useState<TruckPricingMode>('PER_KM');
  const [primaryRateUsd, setPrimaryRateUsd] = useState('1.85');
  const [gccApproved, setGccApproved] = useState(true);

  // Customs Broker partner fields
  const [brokerLicense, setBrokerLicense] = useState('');
  const [licensingAuthority, setLicensingAuthority] = useState('Yemen Customs Authority');
  const [assignedPorts, setAssignedPorts] = useState<string[]>(['Aden Port', 'Al-Wadeeah Border']);
  const [supportedRegimes, setSupportedRegimes] = useState<CustomsCorridorRegime[]>([
    'YEMEN_PORT_BORDER',
    'GCC_CROSS_BORDER',
  ]);
  const [authorizationScope, setAuthorizationScope] = useState(
    'Door-to-Door Import, Export & Transit Clearance'
  );

  // Step 3: Preferences & Password
  const [preferredCurrency, setPreferredCurrency] = useState<CurrencyCode>('USD');
  const [payoutCurrency, setPayoutCurrency] = useState<CurrencyCode>('USD');
  const [preferredLocale, setPreferredLocale] = useState<'ar' | 'en'>(locale);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useUnsavedChangesGuard(
    'registration-wizard',
    !submitting && Boolean(fullNameAr.trim() || email.trim() || companyNameEn.trim())
  );

  // Deep-link support (?role=trucker|fleet|shipper|hybrid & ?plan=FLEET_PRO_3PL&cycle=ANNUAL)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const r = (sp.get('role') || sp.get('track') || '').toLowerCase();
      if (r === 'trucker' || r === 'driver') setTrack('TRUCKER');
      else if (r === 'fleet' || r === 'carrier') setTrack('FLEET');
      else if (r === 'hybrid' || r === 'broker' || r === '3pl') setTrack('HYBRID');
      else if (r === 'ngo' || r === 'un' || r === 'humanitarian' || r === 'ngo_humanitarian') {
        setTrack('NGO_HUMANITARIAN');
      } else if (r === 'customs' || r === 'customs_broker' || r === 'clearance') {
        setTrack('CUSTOMS_BROKER');
      } else if (r === 'sea' || r === 'sea_carrier' || r === 'sea_carrier_line' || r === 'ocean') {
        setTrack('SEA_CARRIER_LINE');
      } else if (r === 'air' || r === 'air_carrier' || r === 'air_carrier_cargo' || r === 'airline') {
        setTrack('AIR_CARRIER_CARGO');
      } else if (r === 'warehouse_operator' || r === 'wms') {
        setTrack('WAREHOUSE_OPERATOR');
      } else if (r === 'shipper' || r === 'trader' || r === 'warehouse') setTrack('SHIPPER');
      const plan = (sp.get('plan') || '').trim().toUpperCase();
      if (plan) setSelectedPlanCode(plan);
      else if (r === 'ngo' || r === 'un' || r === 'humanitarian' || r === 'ngo_humanitarian') {
        setSelectedPlanCode('FREE_NGO_HUMANITARIAN');
      } else if (r === 'shipper' || r === 'trader' || r === 'warehouse') {
        setSelectedPlanCode('FREE_SHIPPER');
      }
      const cycle = (sp.get('cycle') || '').trim().toUpperCase();
      if (cycle === 'MONTHLY' || cycle === 'ANNUAL') setSelectedPlanCycle(cycle);
    }
  }, []);

  // Auto-suggest slug from English company name if user hasn't manually edited slug
  useEffect(() => {
    if (track === 'TRUCKER') return;
    if (companyNameEn && !tenantSlug) {
      setTenantSlug(normalizeSlug(companyNameEn));
    }
  }, [companyNameEn, tenantSlug, track]);

  // Debounced live slug availability check
  useEffect(() => {
    const cleaned = normalizeSlug(tenantSlug);
    if (!cleaned || cleaned.length < 3) {
      setSlugStatus({ checking: false, available: null });
      return;
    }
    setSlugStatus((prev) => ({ ...prev, checking: true }));
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${apiBase}/v2/tenants/check-slug?slug=${encodeURIComponent(cleaned)}`);
        const data = await res.json();
        setSlugStatus({
          checking: false,
          available: Boolean(data.available),
          reason: data.reason,
          suggestions: data.suggestions,
        });
      } catch {
        setSlugStatus({ checking: false, available: null });
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [tenantSlug, apiBase]);

  const validateStep1 = (): boolean => {
    setErrorMsg('');
    if (fullNameAr.trim().length < 2) {
      setErrorMsg(t('Please enter your full name.', 'يرجى إدخال الاسم الكامل.'));
      return false;
    }
    if (!email.includes('@')) {
      setErrorMsg(t('Please enter a valid email address.', 'يرجى إدخال بريد إلكتروني صحيح.'));
      return false;
    }
    if (phone.trim().length < 8) {
      setErrorMsg(t('Please enter a valid phone / WhatsApp number (+967 / +966...).', 'يرجى إدخال رقم هاتف / واتساب صحيح (+967 / +966...).'));
      return false;
    }
    return true;
  };

  const validateStep2 = (): boolean => {
    setErrorMsg('');
    if (track === 'TRUCKER') {
      if (driverLicense.trim().length < 4 || plateNumber.trim().length < 3) {
        setErrorMsg(
          t('Please enter your heavy driver license and truck plate number.', 'يرجى إدخال رقم رخصة القيادة الثقيلة ورقم لوحة الشاحنة.')
        );
        return false;
      }
      return true;
    }
    if (companyNameAr.trim().length < 2 && companyNameEn.trim().length < 2) {
      setErrorMsg(t('Please enter your company or trading name.', 'يرجى إدخال اسم الشركة أو النشاط التجاري.'));
      return false;
    }
    if (track === 'CUSTOMS_BROKER' && brokerLicense.trim().length < 3) {
      setErrorMsg(
        t('Please enter your official customs broker license number.', 'يرجى إدخال رقم رخصة التخليص الجمركي المعتمدة.')
      );
      return false;
    }
    if (tenantSlug.trim().length >= 3 && slugStatus.available === false) {
      setErrorMsg(t('Please choose an available organization slug before continuing.', 'يرجى اختيار رابط مؤسسة متاح قبل المتابعة.'));
      return false;
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');
    if (password.length < 8) {
      setErrorMsg(t('Password must be at least 8 characters long.', 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.'));
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(t('Passwords do not match.', 'كلمتا المرور غير متطابقتين.'));
      return;
    }

    setSubmitting(true);
    const release = beginBusy('Creating your Trucker OS workspace...', 'جاري إنشاء حسابك وبوابة مؤسستك...');
    const idemKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `reg-${crypto.randomUUID()}`
        : `reg-${Date.now()}`;
    try {
      const res = await authFetch('/v2/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({
          track,
          full_name_ar: fullNameAr.trim(),
          full_name_en: fullNameEn.trim() || fullNameAr.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          password,
          confirm_password: confirmPassword,
          company_name_ar: companyNameAr.trim() || fullNameAr.trim(),
          company_name_en: companyNameEn.trim() || fullNameEn.trim() || fullNameAr.trim(),
          tenant_slug: normalizeSlug(tenantSlug || companyNameEn || fullNameEn || fullNameAr),
          commercial_reg_id: commercialRegId.trim(),
          home_hub_code: homeHub,
          fleet_size: Number(fleetSize) || 1,
          seat_count: Number(seatCount) || 1,
          cargo_category: cargoCategory,
          driver_license: driverLicense.trim(),
          truck_type: truckType,
          plate_number: plateNumber.trim(),
          truck_model: truckModel.trim() || vinOrChassis.trim() || 'Heavy Commercial Truck',
          daily_rate_usd: pricingMode === 'DAILY_CHARTER' ? Number(primaryRateUsd) || 450 : 450,
          per_km_rate_usd: pricingMode === 'PER_KM' ? Number(primaryRateUsd) || 1.85 : 1.85,
          pricing_profile: {
            pricing_mode: pricingMode,
            currency: preferredCurrency,
            ...(pricingMode === 'PER_LOAD' ? { rate_per_load: Number(primaryRateUsd) || 950 } : {}),
            ...(pricingMode === 'PER_KM' ? { rate_per_km: Number(primaryRateUsd) || 1.85 } : {}),
            ...(pricingMode === 'PER_MT' ? { rate_per_mt: Number(primaryRateUsd) || 28, min_mt: 15 } : {}),
            ...(pricingMode === 'PER_CBM' ? { rate_per_cbm: Number(primaryRateUsd) || 19, min_cbm: 15 } : {}),
            ...(pricingMode === 'PER_PALLET' ? { rate_per_pallet: Number(primaryRateUsd) || 34, pallet_capacity: 28, accepts_partial_load: true } : {}),
            ...(pricingMode === 'PER_KG' ? { rate_per_kg: Number(primaryRateUsd) || 0.032, min_kg: 5000, accepts_partial_load: true } : {}),
            ...(pricingMode === 'DAILY_CHARTER' ? { daily_charter_rate: Number(primaryRateUsd) || 480 } : {}),
            fuel_included: true,
            driver_included: true,
            border_fees_included: false,
            negotiable: true,
          },
          gcc_approved: gccApproved,
          ...(track === 'CUSTOMS_BROKER'
            ? {
              broker_profile: {
                broker_license: brokerLicense.trim(),
                licensing_authority: licensingAuthority.trim() || 'Yemen Customs Authority',
                assigned_ports_or_crossings: assignedPorts.length > 0 ? assignedPorts : ['Aden Port'],
                supported_regimes:
                  supportedRegimes.length > 0 ? supportedRegimes : ['YEMEN_PORT_BORDER'],
                authorization_scope:
                  authorizationScope.trim() || 'Door-to-Door Import, Export & Transit Clearance',
              },
            }
            : {}),
          currency: preferredCurrency,
          payout_currency: payoutCurrency,
          locale: preferredLocale,
          selected_plan_code:
            selectedPlanCode ||
            (track === 'NGO_HUMANITARIAN'
              ? 'FREE_NGO_HUMANITARIAN'
              : track === 'SHIPPER'
                ? 'FREE_SHIPPER'
                : undefined),
          selected_plan_cycle: selectedPlanCycle,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data?.detail || t('Registration failed. Please review your details.', 'فشل إنشاء الحساب. يرجى مراجعة البيانات.');
        setErrorMsg(msg);
        notifyAction({ kind: 'ERROR', titleEn: 'Registration Error', titleAr: 'تعذر إنشاء الحساب', detailEn: msg, detailAr: msg });
        return;
      }
      setSession(data.user, data.access_token);
      notifyAction({
        kind: 'SAVED',
        titleEn: 'Account Created Successfully',
        titleAr: 'تم إنشاء الحساب بنجاح',
        detailEn: selectedPlanCode
          ? `Workspace provisioned with ${selectedPlanCode} free trial.`
          : 'Welcome to Trucker OS.',
        detailAr: selectedPlanCode
          ? `تم تفعيل البوابة مع تجربة مجانية لباقة ${selectedPlanCode}.`
          : 'مرحباً بك في منصة تراكر أُو إس.',
      });
      const target = data.redirect_path || '/account';
      if (/^https?:\/\//i.test(target) && typeof window !== 'undefined') {
        window.location.assign(target);
      } else {
        router.push(target);
      }
    } catch {
      setErrorMsg(t('Network error completing registration.', 'خطأ في الاتصال أثناء إتمام التسجيل.'));
    } finally {
      release();
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-amber-500">
            {t('MULTI-ROLE & HYBRID 3PL ONBOARDING', 'التسجيل الموحد للناقلين والشاحنين وشركاء 3PL')}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
            {t('Create Your Trucker OS Account', 'أنشئ حسابك على منصة تراكر أُو إس')}
          </h1>
          <p className="text-sm theme-muted">
            {t(
              'Select your operational track, reserve your public organization slug, and launch directly into your portal.',
              'اختر مسار عملك، احجز رابط مؤسستك العام، وابدأ التشغيل مباشرة عبر بوابتك المخصصة.'
            )}
          </p>
        </div>
        <div className="text-xs theme-muted">
          {t('Already registered?', 'لديك حساب بالفعل؟')}{' '}
          <Link href="/login" className="font-bold text-amber-500 hover:underline">
            {t('Sign In →', 'تسجيل الدخول ←')}
          </Link>
        </div>
      </div>

      {selectedPlanCode && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            <strong className="text-amber-400">{t('Selected Subscription Plan:', 'الباقة المختارة:')}</strong>{' '}
            <span className="font-mono font-bold">{selectedPlanCode}</span> ({selectedPlanCycle})
          </span>
          <Link href="/enterprise#subscription-plans" className="text-amber-400 font-bold hover:underline">
            {t('Change Plan', 'تغيير الباقة')}
          </Link>
        </div>
      )}

      {/* 9-Track Balanced 3x3 Role Selector (Zero Orphan Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {TRACK_CARDS.map((card) => {
          const Icon = card.icon;
          const active = track === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setTrack(card.id);
                if (card.id === 'NGO_HUMANITARIAN') setSelectedPlanCode('FREE_NGO_HUMANITARIAN');
                else if (card.id === 'SHIPPER') setSelectedPlanCode('FREE_SHIPPER');
                setErrorMsg('');
              }}
              className={`text-start p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-3 ${active
                ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/40'
                : 'lightable-card hover:border-amber-500/40'
                }`}
            >
              <div className="space-y-2">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center ${active ? 'bg-amber-500 text-slate-950' : 'bg-amber-500/15 text-amber-500'
                    }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="font-extrabold text-sm leading-snug">
                  {t(card.titleEn, card.titleAr)}
                </div>
                <p className="text-[11px] theme-muted leading-relaxed">
                  {t(card.descEn, card.descAr)}
                </p>
              </div>
              <div className="text-[10px] font-mono font-bold text-amber-500 pt-2 border-t border-[var(--border-subtle)]">
                {t(card.rolesEn, card.rolesAr)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Track Capability & Viewer Persona Preview Strip */}
      {(() => {
        const selectedCap = getTenantCapabilityProfile(track);
        const selectedPersona = resolveViewerPersona(selectedCap.canonicalType);
        const selectedMeta = VIEWER_PERSONA_PROFILES[selectedPersona];
        return (
          <div className="rounded-2xl border border-amber-500/30 bg-slate-950/85 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 font-mono text-[11px] font-extrabold text-amber-300">
                {selectedCap.canonicalType}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 font-mono text-[11px] font-bold text-slate-300">
                {selectedPersona}
              </span>
              <span className="font-bold text-slate-100">
                {t(selectedMeta.workspaceBadgeEn, selectedMeta.workspaceBadgeAr)}
              </span>
            </div>
            <span className="text-[11px] font-mono text-emerald-300 font-bold">
              {selectedCap.platformFeePct === 0
                ? t('0% Platform Fee · Isolated PG DB', 'عمولة 0% · قاعدة بيانات معزولة')
                : `${selectedCap.platformFeePct}% ${t('Fee · Isolated PG DB', 'عمولة · قاعدة معزولة')}`}
            </span>
          </div>
        );
      })()}

      {/* 3-Step Wizard Container */}
      <div className="lightable-card rounded-3xl p-6 sm:p-8 space-y-6">
        {/* Step Indicator */}
        <div className="grid grid-cols-3 gap-2 pb-4 border-b border-[var(--border-subtle)] text-xs">
          {(
            [
              { n: 1, en: '1. Identity & Contact', ar: '1. الهوية والتواصل' },
              {
                n: 2,
                en: track === 'TRUCKER' ? '2. License & Truck Specs' : '2. Organization & Slug',
                ar: track === 'TRUCKER' ? '2. الرخصة وبيانات الشاحنة' : '2. المؤسسة والرابط العام',
              },
              { n: 3, en: '3. Currency & Password', ar: '3. العملة وكلمة المرور' },
            ] as const
          ).map((item) => {
            const isCurrent = step === item.n;
            const isDone = step > item.n;
            return (
              <div
                key={item.n}
                className={`p-3 rounded-xl border transition-colors font-bold flex items-center gap-2 ${isCurrent
                  ? 'border-amber-500 bg-amber-500/10 text-amber-500'
                  : isDone
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                    : 'theme-surface theme-muted'
                  }`}
              >
                {isDone && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                <span className="truncate">{t(item.en, item.ar)}</span>
              </div>
            );
          })}
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* STEP 1: Identity & WhatsApp */}
          {step === 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Full Name (Arabic) *', 'الاسم الكامل (بالعربية) *')}
                </label>
                <input
                  required
                  value={fullNameAr}
                  onChange={(e) => setFullNameAr(e.target.value)}
                  placeholder="مثال: سالم عبدالله الحضرمي"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Full Name (English)', 'الاسم الكامل (بالإنجليزية)')}
                </label>
                <input
                  value={fullNameEn}
                  onChange={(e) => setFullNameEn(e.target.value)}
                  placeholder="e.g. Salem Abdullah Al-Hadrami"
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Work or Personal Email *', 'البريد الإلكتروني *')}
                </label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={fieldPlaceholders.email}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Phone / WhatsApp Number *', 'رقم الهاتف / واتساب *')}
                </label>
                <input
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={fieldPlaceholders.phone}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                />
              </div>
            </div>
          )}

          {/* STEP 2: Role-Specific Operational Details */}
          {step === 2 && track === 'TRUCKER' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Heavy Driver License / CDL Number *', 'رقم رخصة القيادة الثقيلة *')}
                  </label>
                  <input
                    required
                    value={driverLicense}
                    onChange={(e) => setDriverLicense(e.target.value)}
                    placeholder="YE-HVY-77401"
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Truck Plate Number *', 'رقم لوحة الشاحنة *')}
                  </label>
                  <input
                    required
                    value={plateNumber}
                    onChange={(e) => setPlateNumber(e.target.value)}
                    placeholder="YE-ADE-55210"
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                  />
                </div>

                <div className="min-w-0">
                  <EquipmentSelect
                    value={truckType}
                    onChange={(code) => setTruckType(code)}
                    locale={locale}
                    label={t('Truck / Trailer Equipment Class (22 Types)', 'نوع الشاحنة / المقطورة (22 نوعاً)')}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Make, Model & VIN', 'الطراز ورقم الهيكل (VIN)')}
                  </label>
                  <input
                    value={truckModel}
                    onChange={(e) => setTruckModel(e.target.value)}
                    placeholder="Mercedes Actros 3340 · VIN WDB934..."
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <GlobalPortCombobox
                    value={homeHub}
                    onChange={(code) => {
                      if (code) setHomeHub(code);
                    }}
                    locale={locale}
                    label={t('Home Corridor / Primary Port or Hub', 'ميناء / مركز التشغيل الرئيسي')}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Freight Pricing Model', 'نموذج تسعير الشاحنة')}
                  </label>
                  <select
                    value={pricingMode}
                    onChange={(e) => {
                      const next = e.target.value as TruckPricingMode;
                      setPricingMode(next);
                      if (next === 'PER_KM') setPrimaryRateUsd('1.85');
                      else if (next === 'PER_MT') setPrimaryRateUsd('28');
                      else if (next === 'PER_CBM') setPrimaryRateUsd('19');
                      else if (next === 'PER_PALLET') setPrimaryRateUsd('34');
                      else if (next === 'PER_KG') setPrimaryRateUsd('0.035');
                      else if (next === 'PER_LOAD') setPrimaryRateUsd('950');
                      else if (next === 'DAILY_CHARTER') setPrimaryRateUsd('480');
                      else setPrimaryRateUsd('680');
                    }}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
                  >
                    {(Object.keys(TRUCK_PRICING_MODE_LABELS) as TruckPricingMode[]).map((m) => (
                      <option key={m} value={m}>
                        {t(TRUCK_PRICING_MODE_LABELS[m].en, TRUCK_PRICING_MODE_LABELS[m].ar)}
                      </option>
                    ))}
                  </select>
                </div>

                {pricingMode !== 'NEGOTIABLE_QUOTE' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {pricingMode === 'PER_KM'
                        ? t('Rate per KM (USD)', 'السعر لكل كيلومتر (دولار)')
                        : pricingMode === 'PER_MT'
                          ? t('Rate per Metric Ton (USD/MT)', 'السعر لكل طن متري (دولار/MT)')
                          : pricingMode === 'PER_CBM'
                            ? t('Rate per CBM (USD/m³)', 'السعر لكل متر مكعب (دولار/CBM)')
                            : pricingMode === 'PER_PALLET'
                              ? t('Rate per Pallet (USD)', 'السعر لكل طبلية (دولار)')
                              : pricingMode === 'PER_KG'
                                ? t('Rate per KG (USD/kg)', 'السعر لكل كيلوجرام (دولار/كجم)')
                                : pricingMode === 'PER_LOAD'
                                  ? t('Flat Rate per Load (USD)', 'السعر الثابت لكل حمولة (دولار)')
                                  : pricingMode === 'DAILY_CHARTER'
                                    ? t('Optional Daily Charter Rate (USD)', 'الأجر اليومي للتأجير المخصص (دولار)')
                                    : t('Reference Corridor Trip Price (USD)', 'سعر المسار المرجعي (دولار)')}
                    </label>
                    <input
                      type="number"
                      step={pricingMode === 'PER_KG' ? '0.005' : '0.05'}
                      min={pricingMode === 'PER_KG' ? 0.001 : 0.2}
                      value={primaryRateUsd}
                      onChange={(e) => setPrimaryRateUsd(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={gccApproved}
                  onChange={(e) => setGccApproved(e.target.checked)}
                  className="accent-amber-500 w-4 h-4"
                />
                <span>
                  {t(
                    'Approved for GCC Cross-Border Corridors (Al Wadeeah / Shahn)',
                    'مصرّح بالعبور الحدودي للخليج (منفذ الوديعة / منفذ شحن)'
                  )}
                </span>
              </label>
            </div>
          )}

          {step === 2 && track !== 'TRUCKER' && (
            <div className="space-y-4">
              {track === 'HYBRID' && (
                <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-1">
                  <div className="font-extrabold text-amber-500">
                    {t('Dual-Role HYBRID 3PL Mode Active', 'تفعيل حساب 3PL المزدوج (HYBRID)')}
                  </div>
                  <p className="theme-muted leading-relaxed">
                    {t(
                      'Your organization receives unified access to Shipper, Carrier, and Broker workspaces so you can both publish overflow loads and rent out your own fleet under one US GAAP ledger.',
                      'تحصل مؤسستك على صلاحية موحدة لبوابات الشاحن والناقل والوسيط لنشر الشحنات وتشغيل أسطولك ضمن دفتر محاسبي موحد.'
                    )}
                  </p>
                </div>
              )}

              {track === 'CUSTOMS_BROKER' && (
                <div className="p-4 rounded-2xl border border-violet-500/40 bg-violet-500/10 text-xs space-y-3">
                  <div className="font-extrabold text-violet-400">
                    {t('Licensed Customs Broker Partner Details', 'بيانات رخصة المخلص الجمركي والمنافذ المعتمدة')}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold block">
                        {t('Customs Broker License Number *', 'رقم رخصة التخليص الجمركي *')}
                      </label>
                      <input
                        required
                        value={brokerLicense}
                        onChange={(e) => setBrokerLicense(e.target.value)}
                        placeholder="YE-CB-2026-4410"
                        dir="ltr"
                        className="theme-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold block">
                        {t('Licensing Authority *', 'الجهة المانحة للترخيص *')}
                      </label>
                      <input
                        required
                        value={licensingAuthority}
                        onChange={(e) => setLicensingAuthority(e.target.value)}
                        placeholder="Yemen Customs Authority / ZATCA"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-xs font-semibold block">
                        {t('Authorization Scope', 'نطاق التفويض والتخليص')}
                      </label>
                      <input
                        value={authorizationScope}
                        onChange={(e) => setAuthorizationScope(e.target.value)}
                        placeholder="Door-to-Door Import, Export, Bonded Transit & UN/NGO Relief"
                        className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold">
                      {t('Assigned Ports & Border Crossings', 'الموانئ والمنافذ التي تعمل بها')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {CUSTOMS_PORTS_AND_CROSSINGS.map((port) => {
                        const active = assignedPorts.includes(port.id);
                        return (
                          <button
                            key={port.id}
                            type="button"
                            onClick={() =>
                              setAssignedPorts((prev) =>
                                prev.includes(port.id)
                                  ? prev.filter((p) => p !== port.id)
                                  : [...prev, port.id]
                              )
                            }
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${active
                              ? 'border-violet-500 bg-violet-500/20 text-violet-300'
                              : 'border-[var(--border-subtle)] theme-surface theme-muted'
                              }`}
                          >
                            {locale === 'ar' ? port.ar : port.en}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold">
                      {t('Supported Clearance Regimes', 'الأنظمة الجمركية المدعومة')}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(Object.keys(CUSTOMS_CORRIDOR_REGIME_LABELS) as CustomsCorridorRegime[]).map(
                        (rk) => {
                          const checked = supportedRegimes.includes(rk);
                          return (
                            <label
                              key={rk}
                              className="flex items-center gap-2 p-2 rounded-xl border border-[var(--border-subtle)] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSupportedRegimes((prev) =>
                                    prev.includes(rk)
                                      ? prev.filter((item) => item !== rk)
                                      : [...prev, rk]
                                  )
                                }
                                className="accent-violet-500"
                              />
                              <span className="font-semibold">
                                {t(
                                  CUSTOMS_CORRIDOR_REGIME_LABELS[rk].en,
                                  CUSTOMS_CORRIDOR_REGIME_LABELS[rk].ar
                                )}
                              </span>
                            </label>
                          );
                        }
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Company Legal Name (Arabic) *', 'الاسم القانوني للشركة (عربي) *')}
                  </label>
                  <input
                    required
                    value={companyNameAr}
                    onChange={(e) => setCompanyNameAr(e.target.value)}
                    placeholder="مثال: شركة البحر الأحمر للشحن واللوجستيات"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Company Legal Name (English) *', 'الاسم القانوني للشركة (إنجليزي) *')}
                  </label>
                  <input
                    required
                    value={companyNameEn}
                    onChange={(e) => setCompanyNameEn(e.target.value)}
                    placeholder="e.g. Red Sea Freight & Logistics"
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              {/* Live Public Slug Reservation */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Reserve Public Organization & White-Label Login Slug', 'احجز الرابط العام وبوابة الدخول الخاصة بمؤسستك')}
                </label>
                <div className="flex items-center rounded-xl border theme-input overflow-hidden" dir="ltr">
                  <span className="px-3 py-2.5 text-xs font-mono theme-muted border-e border-[var(--border-subtle)] bg-[var(--bg-app)]">
                    trucker-ye.online/
                  </span>
                  <input
                    value={tenantSlug}
                    onChange={(e) => setTenantSlug(normalizeSlug(e.target.value))}
                    placeholder="red-sea-logistics"
                    className="flex-1 bg-transparent px-3 py-2.5 font-mono text-sm focus:outline-none"
                  />
                  <div className="px-3">
                    {slugStatus.checking ? (
                      <Loader2 className="w-4 h-4 animate-spin theme-muted" />
                    ) : slugStatus.available === true ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    ) : slugStatus.available === false ? (
                      <AlertCircle className="w-4 h-4 text-rose-500" />
                    ) : null}
                  </div>
                </div>
                {slugStatus.available === true && (
                  <div className="text-[11px] font-semibold text-emerald-500">
                    {t(
                      `Available! Your white-label login will be live at /${normalizeSlug(tenantSlug)}/login`,
                      `متاح! ستعمل بوابة الدخول الخاصة بشركتك على /${normalizeSlug(tenantSlug)}/login`
                    )}
                  </div>
                )}
                {slugStatus.available === false && (
                  <div className="text-[11px] text-rose-500 space-y-1">
                    <div>{slugStatus.reason}</div>
                    {slugStatus.suggestions && slugStatus.suggestions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="theme-muted">{t('Try:', 'جرّب:')}</span>
                        {slugStatus.suggestions.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => setTenantSlug(sug)}
                            className="px-2 py-0.5 rounded-md border theme-surface font-mono text-amber-500 cursor-pointer"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Commercial Reg / DOT / Tax ID', 'السجل التجاري / الرقم الضريبي')}
                  </label>
                  <input
                    value={commercialRegId}
                    onChange={(e) => setCommercialRegId(e.target.value)}
                    placeholder={fieldPlaceholders.kybDocNumber}
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <GlobalPortCombobox
                    value={homeHub}
                    onChange={(code) => {
                      if (code) setHomeHub(code);
                    }}
                    locale={locale}
                    label={t('Primary Port / Airport / Warehouse Hub', 'الميناء / المطار / المستودع الرئيسي')}
                  />
                </div>

                {track === 'SHIPPER' ? (
                  <div className="space-y-1.5">
                    <ObsidianSelect
                      locale={locale}
                      label={t('Primary Cargo Category', 'نوع البضائع الرئيسي')}
                      value={cargoCategory}
                      onChange={(val) => setCargoCategory(val)}
                      allowOther
                      customPlaceholder={t('Specify custom cargo category...', 'أدخل نوع بضائع مخصص...')}
                      options={CARGO_CATEGORIES.map((c) => ({
                        value: c.code,
                        label: t(c.en, c.ar),
                      }))}
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Active Fleet Size (Trucks)', 'حجم الأسطول (عدد الشاحنات)')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={fleetSize}
                      onChange={(e) => setFleetSize(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                    />
                  </div>
                )}
              </div>

              {(track === 'SHIPPER' || track === 'HYBRID') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Team / Sub-User Seat Count', 'عدد مقاعد فريق العمل والمستخدمين الفرعيين')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={seatCount}
                      onChange={(e) => setSeatCount(e.target.value)}
                      dir="ltr"
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold block">
                      {t('Secondary Dispatch / VIN Note (Optional)', 'ملاحظات إضافية للتشغيل (اختياري)')}
                    </label>
                    <input
                      value={vinOrChassis}
                      onChange={(e) => setVinOrChassis(e.target.value)}
                      placeholder={t('e.g. Bonded warehouse in Aden Free Zone', 'مثال: مستودع جمركي في المنطقة الحرة عدن')}
                      className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Currency, Locale & Strong Password */}
          {step === 3 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Default Display Currency', 'عملة العرض الافتراضية')}
                  </label>
                  <select
                    value={preferredCurrency}
                    onChange={(e) => setPreferredCurrency(e.target.value as CurrencyCode)}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
                  >
                    {CURRENCY_CODES.map((c) => (
                      <option key={c} value={c}>
                        {locale === 'ar' ? CURRENCY_SPECS[c].nameAr : CURRENCY_SPECS[c].nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Preferred Settlement / Escrow Currency', 'عملة التسوية / الضمان المفضلة')}
                  </label>
                  <select
                    value={payoutCurrency}
                    onChange={(e) => setPayoutCurrency(e.target.value as CurrencyCode)}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
                  >
                    {CURRENCY_CODES.map((c) => (
                      <option key={c} value={c}>
                        {locale === 'ar' ? CURRENCY_SPECS[c].nameAr : CURRENCY_SPECS[c].nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Preferred Interface Language', 'لغة الواجهة الافتراضية')}
                  </label>
                  <select
                    value={preferredLocale}
                    onChange={(e) => setPreferredLocale(e.target.value as 'ar' | 'en')}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm cursor-pointer"
                  >
                    <option value="ar">العربية (RTL)</option>
                    <option value="en">English (LTR)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Password *', 'كلمة المرور *')}
                  </label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                  <PasswordStrengthMeter password={password} />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Confirm Password *', 'تأكيد كلمة المرور *')}
                  </label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                  {confirmPassword && confirmPassword !== password && (
                    <div className="text-[11px] font-semibold text-rose-500">
                      {t('Passwords do not match yet.', 'كلمتا المرور غير متطابقتين.')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Wizard Navigation Footer */}
          <div className="flex items-center justify-between gap-3 pt-4 border-t border-[var(--border-subtle)]">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setStep((prev) => (prev === 3 ? 2 : 1));
                }}
                className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
                <span>{t('Previous Step', 'الخطوة السابقة')}</span>
              </button>
            ) : (
              <Link href="/login" className="text-xs font-semibold theme-muted hover:text-amber-500">
                {t('Back to Sign In', 'العودة لتسجيل الدخول')}
              </Link>
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={() => {
                  if (step === 1 && validateStep1()) setStep(2);
                  else if (step === 2 && validateStep2()) setStep(3);
                }}
                className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{t('Continue', 'متابعة')}</span>
                <ArrowRight className="w-4 h-4 rtl:rotate-180" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {submitting
                    ? t('Provisioning Workspace...', 'جاري تهيئة حسابك ومؤسستك...')
                    : t('Complete Registration & Enter Portal', 'إتمام التسجيل والدخول للبوابة')}
                </span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
