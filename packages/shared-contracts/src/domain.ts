/**
 * Trucker OS (trucker-ye.online) — Shared Domain Models & API Contracts.
 *
 * Mirrors the canonical SQLAlchemy / Pydantic v2 schema in `apps/api_python/models.py`
 * and extends it for the Three-Pillar Marketplace, dual client relationships,
 * communications, notifications, 2FA auth, and dynamic public `<slug>` entities.
 */

export type LocaleCode = 'en' | 'ar';
export type TextDirection = 'ltr' | 'rtl';
export type CurrencyGroup = 'YEMEN_GCC' | 'GLOBAL';
export type CurrencyCode =
  | 'USD'
  | 'SAR'
  | 'YER_ADEN'
  | 'YER_SANAA'
  | 'AED'
  | 'QAR'
  | 'KWD'
  | 'BHD'
  | 'OMR'
  | 'EUR'
  | 'GBP'
  | 'CNY'
  | 'TRY'
  | 'EGP'
  | 'JOD'
  | 'INR';
export type ThemeMode = 'dark' | 'light' | 'desert';

export type TenantType =
  | 'CARRIER'
  | 'SHIPPER'
  | 'BROKER'
  | 'HYBRID'
  | 'WAREHOUSE_3PL'
  | 'NGO_HUMANITARIAN'
  | 'CUSTOMS_BROKER'
  | 'PLATFORM'
  | 'SHIPPER_COMMERCIAL'
  | 'UN_NGO_HUMANITARIAN'
  | 'CARRIER_FLEET'
  | 'OWNER_OPERATOR'
  | 'SEA_CARRIER_LINE'
  | 'AIR_CARRIER_CARGO'
  | 'FREIGHT_FORWARDER_3PL'
  | 'WAREHOUSE_OPERATOR'
  | 'PLATFORM_SUPER_ADMIN';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'PLATFORM_OPS'
  | 'CARRIER_ADMIN'
  | 'DISPATCHER'
  | 'DRIVER'
  | 'SHIPPER_ADMIN'
  | 'BROKER_AGENT'
  | 'WAREHOUSE_MANAGER'
  | 'NGO_ADMIN'
  | 'NGO_LOGISTICS_OFFICER'
  | 'CUSTOMS_BROKER'
  | 'ACCOUNTANT';

export type TwoFactorMethod = 'NONE' | 'TOTP_APP' | 'SMS_OTP' | 'WHATSAPP_OTP' | 'EMAIL_OTP';

export type TruckType =
  | 'FLATBED_12M'
  | 'FLATBED_13_6M'
  | 'STEP_DECK'
  | 'LOWBED_HEAVY'
  | 'EXTENDABLE_BEAM'
  | 'CURTAINSIDE'
  | 'CURTAINSIDER'
  | 'DRY_BOX_VAN'
  | 'MEGA_TRAILER'
  | 'DYNA_LIGHT_TRUCK'
  | 'REEFER_53'
  | 'REEFER_CHILLED'
  | 'REEFER_FROZEN'
  | 'DUAL_TEMP_PHARMA_VAN'
  | 'CONTAINER_CHASSIS_40FT'
  | 'CONTAINER_CHASSIS_20FT'
  | 'SIDE_LOADER_CONTAINER'
  | 'FUEL_TANKER'
  | 'WATER_TANKER'
  | 'LIQUID_FOOD_TANKER'
  | 'PNEUMATIC_BULK_CEMENT'
  | 'TIPPER_DUMP'
  | 'CAR_CARRIER'
  | 'LIVESTOCK_CARRIER'
  | 'CRANE_BOOM_TRUCK'
  | 'PICKUP_HOTSHOT';

export type TruckAvailabilityStatus =
  | 'AVAILABLE_NOW'
  | 'AVAILABLE_SOON'
  | 'EN_ROUTE_LOADED'
  | 'NOT_AVAILABLE'
  | 'MAINTENANCE'
  | 'ARCHIVED';

export type TruckMediaCategory =
  | 'PHOTO'
  | 'PLATE'
  | 'DOCUMENT'
  | 'INSURANCE'
  | 'REGISTRATION';

export interface TruckMediaItem {
  id: string;
  url: string;
  category: TruckMediaCategory;
  label?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  isPrimary?: boolean;
}

export interface TruckRichProfile {
  year?: number;
  vin_or_chassis?: string;
  dimensions_m?: string;
  pallet_capacity?: number;
  cbm_capacity?: number;
  fuel_type?: 'DIESEL' | 'GASOLINE' | 'HYBRID' | 'CNG' | 'ELECTRIC' | string;
  gps_device_id?: string;
  driver_license_no?: string;
  insurance_policy?: string;
  roadworthy_verified?: boolean;
  un_ngo_certified?: boolean;
  cold_chain_certified?: boolean;
  notes?: string;
  primary_photo_url?: string;
  photo_urls?: string[];
  media?: TruckMediaItem[];
  /** Custom equipment/trailer label when truck_type === 'OTHER' */
  custom_equipment_label?: string;
}

export type ShipmentStatus =
  | 'DRAFT'
  | 'PUBLISHED'
  | 'BIDDING'
  | 'ASSIGNED'
  | 'ESCROW_FUNDED'
  | 'AT_PICKUP'
  | 'IN_TRANSIT'
  | 'AT_BORDER'
  | 'AT_DELIVERY'
  | 'DELIVERED'
  | 'SETTLED'
  | 'DISPUTED'
  | 'CANCELLED';

export type BookingMode = 'PUBLIC_BID' | 'DIRECT_RENTAL' | 'MANAGED_RATE';
export type TelemetryHealthStatus = 'ON_TIME' | 'WEATHER_TRAFFIC_RISK' | 'DELAYED_EXCEPTION';
export type DocumentCategory =
  | 'EBOL'
  | 'EPOD'
  | 'DELIVERY_NOTE'
  | 'SIGNED_WAYBILL'
  | 'OFFICIAL_VOUCHER_SANAD'
  | 'SEAL_PHOTO'
  | 'LOADING_PHOTO'
  | 'UNLOADING_PHOTO'
  | 'DAMAGE_CLAIM';

export type EscrowStatus =
  | 'PENDING_FUNDING'
  | 'FUNDED'
  | 'FUEL_ADVANCE_DISBURSED'
  | 'RELEASED_SETTLED'
  | 'DISPUTED'
  | 'REFUNDED';

export type JournalStatus = 'DRAFT' | 'POSTED' | 'REVERSED';
export type AccountCategory = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export type NormalBalance = 'DEBIT' | 'CREDIT';

export type NotificationChannel = 'IN_APP' | 'WHATSAPP' | 'SMS' | 'EMAIL' | 'PUSH' | 'WEBHOOK';
export type EntitySlugType = 'TENANT' | 'TRUCK' | 'SHIPMENT' | 'HUB';
export type SlugSubSection = 'overview' | 'fleet' | 'loads' | 'escrow' | 'tracking';

export type RegistrationTrack =
  | 'TRUCKER'
  | 'FLEET'
  | 'SHIPPER'
  | 'HYBRID'
  | 'NGO_HUMANITARIAN'
  | 'CUSTOMS_BROKER'
  | 'SEA_CARRIER_LINE'
  | 'AIR_CARRIER_CARGO'
  | 'WAREHOUSE_OPERATOR';
export type ActivePortalRole =
  | 'SHIPPER'
  | 'CARRIER'
  | 'DRIVER'
  | 'BROKER'
  | 'NGO'
  | 'CUSTOMS_BROKER'
  | 'ADMIN';
export type OtpPurpose =
  | 'LOGIN_2FA'
  | 'PASSWORDLESS_LOGIN'
  | 'PASSWORD_RESET'
  | 'SENSITIVE_ACTION'
  | 'PHONE_VERIFY';

export interface NotificationPreferences {
  in_app: boolean;
  whatsapp: boolean;
  email: boolean;
}

export interface LinkedOrganization {
  tenant_id: string;
  slug: string;
  name_en: string;
  name_ar: string;
  tenant_type: TenantType;
  roles: ActivePortalRole[];
}

export interface TenantBrandingConfig {
  primary_color: string;
  accent_color: string;
  surface_color?: string;
  logo_initials: string;
  logo_url?: string;
  banner_url?: string;
  tagline_en?: string;
  tagline_ar?: string;
  commercial_reg_id?: string;
}

export interface BilingualText {
  en: string;
  ar: string;
}

export interface UserSession {
  id: string;
  email: string;
  phone: string;
  full_name_ar: string;
  full_name_en: string;
  role: UserRole | string;
  active_role?: ActivePortalRole;
  available_roles?: ActivePortalRole[];
  avatar_url: string;
  bio_en?: string;
  bio_ar?: string;
  company_role_title?: string;
  tenant_id?: string;
  tenant_slug?: string;
  tenant_name_en?: string;
  tenant_name_ar?: string;
  tenant_type?: TenantType;
  linked_organizations?: LinkedOrganization[];
  currency?: CurrencyCode;
  payout_currency?: CurrencyCode;
  locale?: LocaleCode;
  whatsapp_verified?: boolean;
  two_factor_enabled?: boolean;
  two_factor_method?: TwoFactorMethod;
  notification_preferences?: NotificationPreferences;
  kyc_verified?: boolean;
  onboarding_completed?: boolean;
  broker_profile?: CustomsBrokerProfile;
}

export interface OtpDispatchResult {
  challenge_id: string;
  purpose: OtpPurpose;
  masked_destination: string;
  expires_in_seconds: number;
  resend_cooldown_seconds: number;
  delivery_provider: 'META_CLOUD_API' | 'TWILIO_WHATSAPP' | 'SANDBOX_PREVIEW';
  delivery_status: 'SENT' | 'FALLBACK_SENT' | 'SANDBOX_LOGGED';
  sandbox_otp?: string;
  message_preview_en?: string;
  message_preview_ar?: string;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  requires_2fa?: boolean;
  challenge?: OtpDispatchResult;
  access_token?: string;
  user?: UserSession;
  redirect_path?: string;
}

export type GccYemenCountryIso2 = 'YE' | 'SA' | 'AE' | 'OM' | 'KW' | 'QA' | 'BH';

export type HubCategory =
  | 'SEAPORT'
  | 'LAND_BORDER'
  | 'DRY_PORT'
  | 'INDUSTRIAL_CITY'
  | 'GOVERNORATE_CAPITAL'
  | 'COMMERCIAL_HUB';

export type LocalCurrencyZone =
  | 'YER_ADEN'
  | 'YER_SANAA'
  | 'SAR'
  | 'AED'
  | 'OMR'
  | 'KWD'
  | 'QAR'
  | 'BHD';

export type TerrainProfile =
  | 'HIGHLAND_MOUNTAIN'
  | 'COASTAL_HEAT'
  | 'DESERT_HIGHWAY'
  | 'PORT_TERMINAL'
  | 'ISLAND_SEA_AIR';

export type MapZoomPreset =
  | 'ALL_REGION'
  | 'YEMEN_DOMESTIC'
  | 'YEMEN_SAUDI'
  | 'YEMEN_OMAN'
  | 'GCC_GULF';

export interface LogisticsHub {
  hub_code: string;
  slug: string;
  aliases?: string[];
  name_en: string;
  name_ar: string;
  country_iso2: GccYemenCountryIso2;
  governorate_or_region_en: string;
  governorate_or_region_ar: string;
  yemen_governorate_id?: string;
  hub_category: HubCategory;
  facility_type: string;
  tier: 1 | 2 | 3;
  region_zone?: 'ADEN_SOUTH' | 'SANAA_NORTH' | 'GCC_CORRIDOR';
  local_currency_zone: LocalCurrencyZone;
  settlement_currency_hint: CurrencyCode;
  latitude: number;
  longitude: number;
  geofence_radius_meters: number;
  customs_clearance_available: boolean;
  customs_dwell_hours: number;
  terrain_profile: TerrainProfile;
  road_curvature_factor: number;
  terrain_surcharge_bps: number;
  is_sea_air_feeder?: boolean;
  border_partner_country_iso2?: GccYemenCountryIso2;
  summary_en?: string;
  summary_ar?: string;
}

export interface CustomsDocumentRequirement {
  code: string;
  labelEn: string;
  labelAr: string;
  mandatory: boolean;
}

export interface CustomsAdvisorInfo {
  required: boolean;
  crossingHubs: {
    hubCode: string;
    slug: string;
    nameEn: string;
    nameAr: string;
    dwellHours: number;
  }[];
  estimatedClearanceHours: number;
  documents: CustomsDocumentRequirement[];
  notesEn: string;
  notesAr: string;
}

export interface CorridorAdvisory {
  id: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  kind: 'HIGHLAND_GRADE' | 'COASTAL_HEAT_REEFER' | 'SEA_AIR_FEEDER' | 'BORDER_QUEUE' | 'DESERT_STAGING';
  titleEn: string;
  titleAr: string;
  detailEn: string;
  detailAr: string;
}

export interface CorridorItemizedBreakdownCents {
  baseLinehaulCents: number;
  crossBorderCustomsFeeCents: number;
  terrainAndPortSurchargeCents: number;
  coldChainReeferCents: number;
  urgencyAdjustmentCents: number;
  estimatedTotalCents: number;
}

export interface CorridorEstimateResult {
  originHubCode: string;
  destinationHubCode: string;
  waypointHubCode?: string;
  originHub: LogisticsHub;
  destinationHub: LogisticsHub;
  manualWaypointHub?: LogisticsHub;
  autoSelectedBorderHubs: LogisticsHub[];
  routeStops: LogisticsHub[];
  distanceKm: number;
  estimatedTransitHours: number;
  borderDwellHours: number;
  isCrossBorder: boolean;
  requiresSeaAirFeeder: boolean;
  equipmentType: string;
  weightTons: number;
  urgency: UrgencyLevel;
  estimatedTotalCents: number;
  breakdownCents: CorridorItemizedBreakdownCents;
  escrowSplit: EscrowSplitResult;
  currencies: Record<CurrencyCode, { usdCents: number; formattedEn: string; formattedAr: string; localMinorUnits: number; fxRatePerUsd: number }>;
  customsAdvisor: CustomsAdvisorInfo;
  corridorAdvisories: CorridorAdvisory[];
}

export interface BackhaulMatchSummary {
  destinationHubCode: string;
  matchingLoads: {
    id: string;
    slug: string;
    ref: string;
    titleEn: string;
    titleAr: string;
    route: string;
    routeAr?: string;
    rateCents: number;
    equipmentType: string;
    distanceFromDestKm: number;
  }[];
  nearbyAvailableTrucks: {
    id: string;
    slug: string;
    plate: string;
    model: string;
    type: string;
    rateCents: number;
    cityEn: string;
    cityAr: string;
    distanceFromDestKm: number;
  }[];
}


export type TenantDbIsolationMode =
  | 'ISOLATED_LOCAL_DB'
  | 'EXTERNAL_CUSTOM_SERVER_DB'
  | 'SHARED_FALLBACK';

export type TenantDbEngine = 'sqlite' | 'postgresql';

export type TenantDbHealthStatus = 'HEALTHY' | 'DEGRADED' | 'UNREACHABLE' | 'UNCHECKED';

export type CoordinatePrecisionMode = 'CITY_LEVEL' | 'LIVE_SHIPMENT';

export interface TenantHomeConfig {
  enabled: boolean;
  hero_eyebrow_en?: string;
  hero_eyebrow_ar?: string;
  hero_headline_en?: string;
  hero_headline_ar?: string;
  hero_subheadline_en?: string;
  hero_subheadline_ar?: string;
  hero_cta_label_en?: string;
  hero_cta_label_ar?: string;
  hero_cta_href?: string;
  featured_corridors_en?: string[];
  featured_corridors_ar?: string[];
  show_fleet_section?: boolean;
  show_loads_section?: boolean;
  show_rate_estimator?: boolean;
  show_escrow_metrics?: boolean;
  show_registration_cta?: boolean;
  show_demo_cta?: boolean;
  coordinate_precision_mode?: CoordinatePrecisionMode;
  support_phone?: string;
  support_email?: string;
}

export interface TenantDbRoutingPublic {
  isolation_mode: TenantDbIsolationMode;
  db_engine: TenantDbEngine;
  isolated_db_path?: string;
  external_dsn_configured: boolean;
  external_dsn_masked?: string;
  last_health_status?: TenantDbHealthStatus;
  last_health_checked_at?: string;
  last_health_latency_ms?: number;
  last_health_message?: string;
}

export type TenantKybStatus =
  | 'UNVERIFIED_DRAFT'
  | 'SUBMITTED_UNDER_REVIEW'
  | 'CHANGES_REQUESTED'
  | 'APPROVED'
  | 'REJECTED';

export type TenantKybDocumentStatus =
  | 'UPLOADED'
  | 'APPROVED'
  | 'CHANGES_REQUESTED'
  | 'REJECTED';

export interface TenantKybDocumentRecord {
  id: string;
  doc_type: string;
  document_number: string;
  issuing_authority: string;
  issue_date?: string;
  expiry_date?: string;
  file_url: string;
  file_name?: string;
  status: TenantKybDocumentStatus;
  reviewer_note?: string;
  uploaded_at: string;
  reviewed_at?: string;
  reviewed_by?: string;
}

export interface TenantKybDossier {
  kyb_status: TenantKybStatus;
  submitted_at?: string;
  reviewed_at?: string;
  reviewed_by?: string;
  reviewer_note?: string;
  documents: TenantKybDocumentRecord[];
}

export interface KybChecklistItem {
  doc_type: string;
  label_en: string;
  label_ar: string;
  required: boolean;
  hint_en: string;
  hint_ar: string;
}

export function isTenantKybApproved(
  tenant: { kyc_verified?: boolean; kyb_status?: TenantKybStatus | string } | null | undefined
): boolean {
  if (!tenant) return false;
  if (tenant.kyb_status) {
    return tenant.kyb_status === 'APPROVED';
  }
  return Boolean(tenant.kyc_verified);
}

export function getKybDocumentChecklist(tenantTypeRaw: string | null | undefined): KybChecklistItem[] {
  const t = String(tenantTypeRaw || 'CARRIER').trim().toUpperCase();

  if (t.includes('NGO') || t.includes('HUMANITARIAN')) {
    return [
      {
        doc_type: 'NGO_MOPIC_AGREEMENT',
        label_en: 'Official NGO Registration / MoPIC Agreement',
        label_ar: 'شهادة تسجيل المنظمة / اتفاقية وزارة التخطيط والتعاون الدولي',
        required: true,
        hint_en: 'Valid Ministry of Planning & International Cooperation principal agreement or UN charter.',
        hint_ar: 'اتفاقية وزارة التخطيط والتعاون الدولي السارية أو اعتماد المنظمة الأممية.',
      },
      {
        doc_type: 'NGO_CLUSTER_ACCREDITATION',
        label_en: 'Logistics Cluster / Donor Accreditation',
        label_ar: 'اعتماد الكتلة اللوجستية / الجهة المانحة',
        required: true,
        hint_en: 'WFP Logistics Cluster, OCHA, or donor authorization certificate.',
        hint_ar: 'شهادة اعتماد الكتلة اللوجستية أو الجهة المانحة الدولية.',
      },
      {
        doc_type: 'TAX_CUSTOMS_EXEMPTION',
        label_en: 'Tax & Customs Exemption Letter',
        label_ar: 'خطاب الإعفاء الضريبي والجمركي',
        required: true,
        hint_en: 'Official humanitarian tax/customs exemption approval for aid corridors.',
        hint_ar: 'خطاب الإعفاء الجمركي والضريبي الرسمي للشحنات الإغاثية.',
      },
      {
        doc_type: 'AUTHORIZED_REPRESENTATIVE_ID',
        label_en: 'Authorized Representative ID & Delegation Letter',
        label_ar: 'هوية الممثل المفوّض وخطاب التفويض',
        required: true,
        hint_en: 'Country Director or Logistics Officer official ID and signed delegation.',
        hint_ar: 'الهوية الرسمية للمدير القطري أو مسؤول اللوجستيات مع خطاب التفويض.',
      },
    ];
  }

  if (t.includes('CUSTOMS') || t === 'FREIGHT_BROKER' || t === 'HYBRID' || t === 'BROKER') {
    return [
      {
        doc_type: 'COMMERCIAL_REGISTRATION',
        label_en: 'Commercial Registration Certificate',
        label_ar: 'السجل التجاري الساري',
        required: true,
        hint_en: 'Ministry of Industry & Trade commercial registry certificate.',
        hint_ar: 'شهادة السجل التجاري الصادرة من وزارة الصناعة والتجارة.',
      },
      {
        doc_type: 'TAX_CARD',
        label_en: 'Tax Registration Card',
        label_ar: 'البطاقة الضريبية السارية',
        required: true,
        hint_en: 'Active Tax Authority registration card.',
        hint_ar: 'البطاقة الضريبية السارية من مصلحة الضرائب.',
      },
      {
        doc_type: 'CUSTOMS_CLEARANCE_LICENSE',
        label_en: 'Official Customs Clearance License',
        label_ar: 'رخصة التخليص الجمركي الرسمية',
        required: true,
        hint_en: 'Valid Customs Authority broker operating license.',
        hint_ar: 'رخصة مزاولة التخليص الجمركي المعتمدة من مصلحة الجمارك.',
      },
      {
        doc_type: 'PORT_BORDER_AUTHORIZATION',
        label_en: 'Port / Border Crossing Authorization Card',
        label_ar: 'بطاقة تفويض الميناء / المنفذ الحدودي',
        required: true,
        hint_en: 'Active clearance authorization for Aden, Hodeidah, Mukalla, Al-Wadiah, or Shahn.',
        hint_ar: 'تفويض العمل في الموانئ أو المنافذ البرية (عدن، الحديدة، المكلا، الوديعة، شحن).',
      },
      {
        doc_type: 'AUTHORIZED_SIGNATORY_ID',
        label_en: 'Authorized Signatory ID / Delegation Letter',
        label_ar: 'هوية المخوّل بالتوقيع / خطاب التفويض',
        required: true,
        hint_en: 'National ID or passport of legal signatory.',
        hint_ar: 'البطاقة الشخصية أو جواز السفر للمخوّل بالتوقيع.',
      },
    ];
  }

  if (t.includes('SHIPPER') || t.includes('WAREHOUSE') || t.includes('TRADER')) {
    return [
      {
        doc_type: 'COMMERCIAL_REGISTRATION',
        label_en: 'Commercial Registration Certificate',
        label_ar: 'السجل التجاري الساري',
        required: true,
        hint_en: 'Active commercial registration for enterprise or trading entity.',
        hint_ar: 'السجل التجاري الساري للشركة أو المؤسسة التجارية.',
      },
      {
        doc_type: 'TAX_CARD',
        label_en: 'Tax Registration Card',
        label_ar: 'البطاقة الضريبية السارية',
        required: true,
        hint_en: 'Valid Tax Authority identification card.',
        hint_ar: 'البطاقة الضريبية السارية.',
      },
      {
        doc_type: 'IMPORT_EXPORT_WAREHOUSE_LICENSE',
        label_en: 'Import/Export or Warehouse Operating License',
        label_ar: 'رخصة الاستيراد والتصدير أو ترخيص المستودع',
        required: true,
        hint_en: 'Chamber of Commerce / Ministry import-export or storage permit.',
        hint_ar: 'بطاقة الاستيراد والتصدير أو ترخيص تشغيل المستودعات.',
      },
      {
        doc_type: 'AUTHORIZED_SIGNATORY_ID',
        label_en: 'Authorized Signatory ID / Delegation Letter',
        label_ar: 'هوية / تفويض المخوّل بالتوقيع',
        required: true,
        hint_en: 'Legal representative national ID or passport with authorization letter.',
        hint_ar: 'هوية الممثل القانوني مع خطاب التفويض الرسمي.',
      },
    ];
  }

  // Default: Carrier / Fleet / Owner-Operator
  return [
    {
      doc_type: 'COMMERCIAL_REGISTRATION',
      label_en: 'Commercial Registration Certificate',
      label_ar: 'السجل التجاري',
      required: true,
      hint_en: 'Active commercial registration (or owner-operator transport registry).',
      hint_ar: 'السجل التجاري الساري لشركة النقل أو مكتب النقليات.',
    },
    {
      doc_type: 'TAX_CARD',
      label_en: 'Tax Registration Card',
      label_ar: 'البطاقة الضريبية',
      required: true,
      hint_en: 'Valid Tax Authority card.',
      hint_ar: 'البطاقة الضريبية السارية.',
    },
    {
      doc_type: 'LAND_TRANSPORT_LICENSE',
      label_en: 'Land Transport Operating License',
      label_ar: 'ترخيص مزاولة نشاط النقل البري',
      required: true,
      hint_en: 'Ministry of Transport / Land Transport Regulatory Authority operating license.',
      hint_ar: 'ترخيص الهيئة العامة لتنظيم شؤون النقل البري الساري.',
    },
    {
      doc_type: 'GCC_TRANSIT_PERMIT',
      label_en: 'GCC Cross-Border Transit Permit',
      label_ar: 'تصريح العبور الخليجي',
      required: false,
      hint_en: 'Optional unless operating cross-border Yemen ↔ KSA / Oman / UAE corridors.',
      hint_ar: 'مطلوب للعمل عبر المنافذ الحدودية اليمنية الخليجية (الوديعة / شحن / صرفيت).',
    },
    {
      doc_type: 'FLEET_INSURANCE',
      label_en: 'Fleet & Cargo Liability Insurance',
      label_ar: 'وثيقة تأمين الأسطول والبضائع',
      required: true,
      hint_en: 'Valid commercial vehicle & cargo liability insurance policy.',
      hint_ar: 'وثيقة تأمين سارية للأسطول والمسؤولية التجارية.',
    },
    {
      doc_type: 'AUTHORIZED_SIGNATORY_ID',
      label_en: 'Authorized Signatory ID / Delegation Letter',
      label_ar: 'هوية / تفويض المخوّل بالتوقيع',
      required: true,
      hint_en: 'National ID or passport of fleet owner or authorized operations director.',
      hint_ar: 'البطاقة الشخصية أو الجواز لمالك الأسطول أو مدير العمليات المفوّض.',
    },
  ];
}

export interface TenantPublicProfile {
  id: string;
  slug: string;
  tenant_type: TenantType;
  name_en: string;
  name_ar: string;
  city_en: string;
  city_ar: string;
  country_iso2: string;
  kyc_verified: boolean;
  kyb_status?: TenantKybStatus;
  kyb_dossier?: TenantKybDossier;
  rating: number;
  completed_trips: number;
  active_trucks_count: number;
  active_loads_count: number;
  corridors_en: string[];
  corridors_ar: string[];
  description_en: string;
  description_ar: string;
  contact_phone: string;
  contact_email: string;
  dual_role_enabled: boolean;
  branding?: TenantBrandingConfig;
  subdomain?: string;
  custom_domain?: string;
  home_config?: TenantHomeConfig;
  db_routing?: TenantDbRoutingPublic;
  is_test_data?: boolean;
}

export type UrgencyLevel = 'STANDARD' | 'URGENT' | 'CRITICAL';
export type NegotiationKind = 'TRUCK_RENTAL' | 'LOAD_BID';
export type NegotiationStatus = 'OPEN' | 'COUNTERED' | 'ACCEPTED' | 'BOOKED' | 'DECLINED';

export type TruckPricingMode =
  | 'PER_LOAD'
  | 'CORRIDOR_TRIP'
  | 'PER_MT'
  | 'PER_CBM'
  | 'PER_PALLET'
  | 'PER_KG'
  | 'PER_KM'
  | 'DAILY_CHARTER'
  | 'NEGOTIABLE_QUOTE';

export type FreightPricingMode = TruckPricingMode;

export interface CorridorTariffRule {
  origin: string;
  destination: string;
  origin_ar?: string;
  destination_ar?: string;
  price: number; // major currency units (e.g., 680 USD)
  currency: CurrencyCode;
  estimated_km?: number;
  transit_days?: number;
}

export type TruckRegistrationPricingModel =
  | 'PER_TRIP'
  | 'PER_LANE'
  | 'PER_MT'
  | 'PER_CBM'
  | 'PER_PALLET'
  | 'PER_KM'
  | 'DAILY_RATE'
  | 'HOURLY_STANDBY'
  | 'CHARTER_LUMP_SUM'
  | 'NEGOTIABLE'
  | 'OTHER';

export const TRUCK_REGISTRATION_PRICING_MODELS: ReadonlyArray<{
  code: TruckRegistrationPricingModel;
  canonicalMode: TruckPricingMode;
  labelEn: string;
  labelAr: string;
  rateLabelEn: string;
  rateLabelAr: string;
  unitHintEn: string;
  unitHintAr: string;
}> = [
  {
    code: 'DAILY_RATE',
    canonicalMode: 'DAILY_CHARTER',
    labelEn: 'Daily Rate (Charter / Day)',
    labelAr: 'التسعيرة اليومية (يومي)',
    rateLabelEn: 'Daily Rate (USD)',
    rateLabelAr: 'التسعيرة اليومية (دولار)',
    unitHintEn: 'USD / Day',
    unitHintAr: 'دولار / يوم',
  },
  {
    code: 'PER_KM',
    canonicalMode: 'PER_KM',
    labelEn: 'Per Kilometer (KM)',
    labelAr: 'لكل كيلومتر (KM)',
    rateLabelEn: 'Per-Km Rate (USD)',
    rateLabelAr: 'سعر الكيلومتر (دولار)',
    unitHintEn: 'USD / KM',
    unitHintAr: 'دولار / كم',
  },
  {
    code: 'PER_TRIP',
    canonicalMode: 'PER_LOAD',
    labelEn: 'Per Trip / Full Load',
    labelAr: 'لكل رحلة / نقلة كاملة',
    rateLabelEn: 'Trip / Full Load Rate (USD)',
    rateLabelAr: 'سعر الرحلة / النقلة الكاملة (دولار)',
    unitHintEn: 'USD / Trip',
    unitHintAr: 'دولار / رحلة',
  },
  {
    code: 'PER_LANE',
    canonicalMode: 'CORRIDOR_TRIP',
    labelEn: 'Per Lane / Corridor Tariff',
    labelAr: 'لكل مسار / ممر محدد',
    rateLabelEn: 'Corridor Lane Rate (USD)',
    rateLabelAr: 'تعرفة المسار المحدد (دولار)',
    unitHintEn: 'USD / Lane',
    unitHintAr: 'دولار / مسار',
  },
  {
    code: 'PER_MT',
    canonicalMode: 'PER_MT',
    labelEn: 'Per Metric Ton (MT)',
    labelAr: 'لكل طن متري (MT)',
    rateLabelEn: 'Rate per Metric Ton (USD)',
    rateLabelAr: 'السعر لكل طن متري (دولار)',
    unitHintEn: 'USD / MT',
    unitHintAr: 'دولار / طن',
  },
  {
    code: 'PER_CBM',
    canonicalMode: 'PER_CBM',
    labelEn: 'Per Cubic Meter (CBM)',
    labelAr: 'لكل متر مكعب (CBM)',
    rateLabelEn: 'Rate per CBM (USD)',
    rateLabelAr: 'السعر لكل متر مكعب (دولار)',
    unitHintEn: 'USD / CBM',
    unitHintAr: 'دولار / م³',
  },
  {
    code: 'PER_PALLET',
    canonicalMode: 'PER_PALLET',
    labelEn: 'Per Pallet',
    labelAr: 'لكل طبلية (Pallet)',
    rateLabelEn: 'Rate per Pallet (USD)',
    rateLabelAr: 'السعر لكل طبلية (دولار)',
    unitHintEn: 'USD / Pallet',
    unitHintAr: 'دولار / طبلية',
  },
  {
    code: 'HOURLY_STANDBY',
    canonicalMode: 'DAILY_CHARTER',
    labelEn: 'Hourly / Standby Waiting',
    labelAr: 'بالساعة / انتظار واستعداد',
    rateLabelEn: 'Hourly Standby Rate (USD/hr)',
    rateLabelAr: 'سعر الساعة / الانتظار (دولار/ساعة)',
    unitHintEn: 'USD / Hour',
    unitHintAr: 'دولار / ساعة',
  },
  {
    code: 'CHARTER_LUMP_SUM',
    canonicalMode: 'PER_LOAD',
    labelEn: 'Charter Lump Sum',
    labelAr: 'استئجار مقطوع (Lump-Sum)',
    rateLabelEn: 'Charter Lump-Sum Rate (USD)',
    rateLabelAr: 'قيمة الاستئجار المقطوع (دولار)',
    unitHintEn: 'USD Lump Sum',
    unitHintAr: 'دولار مقطوع',
  },
  {
    code: 'NEGOTIABLE',
    canonicalMode: 'NEGOTIABLE_QUOTE',
    labelEn: 'Negotiable / Quote on Request',
    labelAr: 'قابل للتفاوض / عرض سعر عند الطلب',
    rateLabelEn: 'Indicative Base Quote (USD, optional)',
    rateLabelAr: 'سعر استرشادي مبدئي (دولار، اختياري)',
    unitHintEn: 'Quote',
    unitHintAr: 'عرض سعر',
  },
  {
    code: 'OTHER',
    canonicalMode: 'NEGOTIABLE_QUOTE',
    labelEn: 'Other (Custom Pricing Basis)',
    labelAr: 'أخرى (تخصيص نموذج التسعير)',
    rateLabelEn: 'Custom Rate Amount (USD)',
    rateLabelAr: 'قيمة التسعيرة المخصصة (دولار)',
    unitHintEn: 'Custom Unit',
    unitHintAr: 'وحدة مخصصة',
  },
] as const;

export interface TruckPricingProfile {
  pricing_mode: TruckPricingMode;
  /** High-level registration pricing model (PER_TRIP, PER_LANE, DAILY_RATE, HOURLY_STANDBY, CHARTER_LUMP_SUM, NEGOTIABLE, OTHER, etc.) */
  pricing_model?: TruckRegistrationPricingModel;
  custom_pricing_label?: string;
  custom_rate_unit?: string;
  custom_rate_amount?: number;
  hourly_standby_rate?: number;
  charter_lump_sum_rate?: number;
  currency: CurrencyCode;
  rate_per_load?: number;
  rate_per_mt?: number;
  min_mt?: number;
  rate_per_cbm?: number;
  min_cbm?: number;
  rate_per_pallet?: number;
  pallet_capacity?: number;
  stackable_pallets?: boolean;
  rate_per_kg?: number;
  min_kg?: number;
  rate_per_km?: number;
  min_trip_charge?: number;
  corridor_tariffs?: CorridorTariffRule[];
  /** @deprecated Alias for rate_per_mt kept for backward compatibility */
  rate_per_ton?: number;
  /** @deprecated Alias for min_mt kept for backward compatibility */
  min_tons?: number;
  daily_charter_rate?: number;
  included_km_per_day?: number;
  extra_km_rate?: number;
  demurrage_per_day?: number;
  standby_enabled?: boolean;
  standby_rate_per_24h?: number;
  standby_grace_hours?: number;
  standby_currency?: CurrencyCode;
  standby_rate_per_24h_by_type?: Record<string, number>;
  reefer_standby_per_24h?: number;
  deadhead_per_km?: number;
  road_official_fees_enabled?: boolean;
  estimated_road_fees_notes?: string;
  reimburse_against_official_voucher?: boolean;
  accepts_partial_load?: boolean;
  fuel_included: boolean;
  driver_included: boolean;
  border_fees_included: boolean;
  negotiable: boolean;
  notes_en?: string;
  notes_ar?: string;
}

export type OfficialVoucherCategory =
  | 'HIGHWAY_TOLL'
  | 'BORDER_CUSTOMS'
  | 'PORT_GATE_FEE'
  | 'WEIGHBRIDGE_FEE'
  | 'SECURITY_CHECKPOINT'
  | 'ESCORT_PERMIT'
  | 'MUNICIPAL_TAX'
  | 'OTHER_OFFICIAL';

export type OfficialVoucherStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'PAID';

export type StandbyLocationStage = 'LOADING' | 'UNLOADING' | 'BORDER' | 'PORT';

export interface ShipmentOfficialVoucher {
  id: string;
  shipmentId: string;
  voucherNumber: string; // رقم السند الرسمي
  authorityName: string; // الجهة المصدرة للسند
  category: OfficialVoucherCategory;
  amountUsdCents: number;
  originalAmount: number;
  currency: CurrencyCode;
  receiptAttachmentUrl?: string;
  receiptFileName?: string;
  notes?: string;
  status: OfficialVoucherStatus;
  submittedByName: string;
  submittedByRole: string;
  submittedAt: string;
  reviewedByName?: string;
  reviewedAt?: string;
  paidAt?: string;
  settlementRef?: string;
}

export interface ShipmentStandbyLog {
  id: string;
  shipmentId: string;
  locationStage: StandbyLocationStage;
  waitingHours: number;
  graceHours: number;
  billableHours: number;
  billable24hBlocks: number;
  ratePer24hUsd: number;
  reeferSurchargePer24hUsd?: number;
  totalUsdCents: number;
  currency: CurrencyCode;
  notes?: string;
  status: OfficialVoucherStatus;
  loggedByName: string;
  loggedAt: string;
  reviewedByName?: string;
  reviewedAt?: string;
  paidAt?: string;
  settlementRef?: string;
}

export interface ShipmentProofBundle {
  deliveryNoteUrl?: string;
  deliveryNoteRef?: string;
  epodUrl?: string;
  epodRef?: string;
  epodSignerName?: string;
  signedWaybillUrl?: string;
  signedWaybillRef?: string;
  updatedAt?: string;
  isComplete: boolean;
}

export interface ShipmentExpenseSettlementSummary {
  baseFreightCents: number;
  approvedVouchersCents: number;
  paidVouchersCents: number;
  pendingVouchersCents: number;
  approvedStandbyCents: number;
  paidStandbyCents: number;
  pendingStandbyCents: number;
  totalReimbursableCents: number;
  grandTotalSettlementCents: number;
  proofBundleComplete: boolean;
  missingProofDocs: ('DELIVERY_NOTE' | 'EPOD' | 'SIGNED_WAYBILL')[];
}

export type HumanitarianCluster =
  | 'FSAC'
  | 'MEDICAL_COLD_CHAIN'
  | 'WASH'
  | 'SHELTER_NFI'
  | 'MULTI_SECTOR_RELIEF';

export type HumanitarianClearanceStatus =
  | 'NOT_REQUIRED'
  | 'PENDING_SUBMISSION'
  | 'SUBMITTED'
  | 'CLEARED';

export interface HumanitarianLogisticsMeta {
  is_humanitarian: boolean;
  cluster: HumanitarianCluster;
  donor_code?: string;
  grant_reference?: string;
  lta_po_number?: string;
  implementing_partner?: string;
  convoy_size: number;
  exemption_certificate_ref?: string;
  deconfliction_status: HumanitarianClearanceStatus;
  deconfliction_permit_ref?: string;
  dedicated_humanitarian_only: boolean;
  cold_chain_telemetry_required: boolean;
  cold_chain_band?: 'CHILLED_2_TO_8C' | 'FROZEN_MINUS_20C' | 'AMBIENT';
  commercial_platform_fee_pct: number;
}

export const HUMANITARIAN_CLUSTER_LABELS: Record<
  HumanitarianCluster,
  { en: string; ar: string; badge: string }
> = {
  FSAC: {
    en: 'Food Security & Agriculture (FSAC)',
    ar: 'الأمن الغذائي والزراعة (FSAC)',
    badge: 'FSAC',
  },
  MEDICAL_COLD_CHAIN: {
    en: 'Medical & Cold-Chain (WHO/UNICEF 2°C–8°C / -20°C)',
    ar: 'الإمدادات الطبية وسلسلة التبريد (WHO/UNICEF)',
    badge: 'WHO/UNICEF',
  },
  WASH: {
    en: 'Water, Sanitation & Hygiene (WASH)',
    ar: 'المياه والإصحاح البيئي (WASH)',
    badge: 'WASH',
  },
  SHELTER_NFI: {
    en: 'Shelter & Non-Food Items (NFI)',
    ar: 'المأوى والمواد غير الغذائية (NFI)',
    badge: 'NFI',
  },
  MULTI_SECTOR_RELIEF: {
    en: 'Multi-Sector Emergency Relief',
    ar: 'الإغاثة الطارئة متعددة القطاعات',
    badge: 'RELIEF',
  },
};

export const HUMANITARIAN_CLEARANCE_LABELS: Record<
  HumanitarianClearanceStatus,
  { en: string; ar: string }
> = {
  NOT_REQUIRED: { en: 'Not Required', ar: 'غير مطلوب' },
  PENDING_SUBMISSION: { en: 'Pending Submission', ar: 'قيد الإعداد للتقديم' },
  SUBMITTED: { en: 'Submitted to Authorities', ar: 'مُقدّم للجهات المختصة' },
  CLEARED: { en: 'Corridor Cleared / Deconflicted', ar: 'تم التصريح وفتح الممر' },
};

// ==============================================================================
// End-to-End / Door-to-Door Customs Clearance & Licensed CUSTOMS_BROKER Contracts
// ==============================================================================

export type CustomsCorridorRegime =
  | 'YEMEN_PORT_BORDER'
  | 'GCC_CROSS_BORDER'
  | 'BONDED_TRANSIT'
  | 'UN_NGO_EXEMPT';

export type CustomsClearanceMode =
  | 'DOOR_TO_DOOR_DDP'
  | 'PORT_TO_DOOR'
  | 'BONDED_SEALED'
  | 'EXEMPTION_RELIEF';

export type CustomsAuthorizationStatus =
  | 'PENDING_AUTHORIZATION'
  | 'AUTHORIZED'
  | 'REVOKED';

export type CustomsClearanceStage =
  | 'DOCS_PENDING'
  | 'PRE_ARRIVAL_FILED'
  | 'UNDER_REVIEW'
  | 'INSPECTION_HOLD'
  | 'DUTY_PAID'
  | 'RELEASED'
  | 'GATE_OUT';

export type CustomsLaneStatus = 'GREEN' | 'YELLOW' | 'RED' | 'EXEMPT';

export interface CustomsBrokerProfile {
  broker_license: string;
  licensing_authority: string;
  assigned_ports_or_crossings: string[];
  supported_regimes: CustomsCorridorRegime[];
  authorization_scope: string;
}

export interface CustomsReadinessChecklist {
  invoice_ready: boolean;
  packing_list_ready: boolean;
  bol_waybill_ready: boolean;
  origin_cert_ready: boolean;
  exemption_or_permit_ready: boolean;
}

export interface CustomsClearanceEvent {
  id: string;
  timestamp: string;
  actor_name: string;
  actor_role: string;
  action: string;
  stage?: CustomsClearanceStage;
  note?: string;
}

export interface CustomsClearanceRecord {
  corridor_regime: CustomsCorridorRegime;
  port_or_crossing: string;
  clearance_mode: CustomsClearanceMode;
  declaration_number?: string;
  acd_reference?: string;
  hs_codes?: string[];
  certificate_of_origin_ref?: string;
  exemption_or_conformity_ref?: string;
  bonded_seal_number?: string;
  assigned_broker_user_id?: string;
  assigned_broker_name?: string;
  assigned_broker_tenant_slug?: string;
  broker_license?: string;
  authorization_status: CustomsAuthorizationStatus;
  clearance_stage: CustomsClearanceStage;
  lane_status: CustomsLaneStatus;
  readiness: CustomsReadinessChecklist;
  events: CustomsClearanceEvent[];
  created_at: string;
  updated_at: string;
}

export const CUSTOMS_CORRIDOR_REGIME_LABELS: Record<
  CustomsCorridorRegime,
  { en: string; ar: string; badge: string }
> = {
  YEMEN_PORT_BORDER: {
    en: 'Yemen Seaports & Land Borders',
    ar: 'الموانئ والمنافذ البرية اليمنية',
    badge: 'YE-PORT',
  },
  GCC_CROSS_BORDER: {
    en: 'GCC Cross-Border (FASAH / SABER)',
    ar: 'العبور الخليجي (فسح / سابر)',
    badge: 'GCC-XB',
  },
  BONDED_TRANSIT: {
    en: 'Bonded Sealed Transit',
    ar: 'الترانزيت الجمركي المرسّم والمختوم',
    badge: 'BONDED',
  },
  UN_NGO_EXEMPT: {
    en: 'UN / Humanitarian Tax-Exempt Relief',
    ar: 'إعفاء جمركي للمنظمات الأممية والإنسانية',
    badge: 'UN/NGO',
  },
};

export const CUSTOMS_CLEARANCE_MODE_LABELS: Record<
  CustomsClearanceMode,
  { en: string; ar: string }
> = {
  DOOR_TO_DOOR_DDP: {
    en: 'Door-to-Door (DDP Full Clearance)',
    ar: 'من الباب إلى الباب (DDP تخليص شامل)',
  },
  PORT_TO_DOOR: {
    en: 'Port-to-Door Clearance & Delivery',
    ar: 'من الميناء إلى المستودع (تخليص وتوصيل)',
  },
  BONDED_SEALED: {
    en: 'Bonded Sealed Transfer',
    ar: 'نقل جمركي مختوم بالرصاص',
  },
  EXEMPTION_RELIEF: {
    en: 'Duty-Exempt Humanitarian / Diplomatic Relief',
    ar: 'إعفاء جمركي للإغاثة الإنسانية / الدبلوماسية',
  },
};

export const CUSTOMS_STAGE_ORDER: CustomsClearanceStage[] = [
  'DOCS_PENDING',
  'PRE_ARRIVAL_FILED',
  'UNDER_REVIEW',
  'INSPECTION_HOLD',
  'DUTY_PAID',
  'RELEASED',
  'GATE_OUT',
];

export const CUSTOMS_STAGE_LABELS: Record<
  CustomsClearanceStage,
  { en: string; ar: string }
> = {
  DOCS_PENDING: { en: 'Docs Pending', ar: 'بانتظار المستندات' },
  PRE_ARRIVAL_FILED: { en: 'Pre-Arrival Filed (ACD / Bayan)', ar: 'تم التقديم المسبق (ACD / البيان)' },
  UNDER_REVIEW: { en: 'Under Customs Review', ar: 'قيد المراجعة الجمركية' },
  INSPECTION_HOLD: { en: 'Inspection / X-Ray Hold', ar: 'حجز للفحص والمعاينة' },
  DUTY_PAID: { en: 'Duties & Fees Paid', ar: 'تم سداد الرسوم الجمركية' },
  RELEASED: { en: 'Customs Released', ar: 'تم الإفراج الجمركي' },
  GATE_OUT: { en: 'Gate-Out Dispatched', ar: 'خروج الشاحنة من المنفذ' },
};

export const CUSTOMS_LANE_LABELS: Record<
  CustomsLaneStatus,
  { en: string; ar: string }
> = {
  GREEN: { en: 'Green Lane (Fast Release)', ar: 'المسار الأخضر (إفراج سريع)' },
  YELLOW: { en: 'Yellow Lane (Document Audit)', ar: 'المسار الأصفر (تدقيق مستندي)' },
  RED: { en: 'Red Lane (Physical Inspection)', ar: 'المسار الأحمر (معاينة فعلية)' },
  EXEMPT: { en: 'Exempt / Relief Priority', ar: 'مسار الإعفاء / الإغاثة' },
};

export const CUSTOMS_PORTS_AND_CROSSINGS: readonly {
  id: string;
  en: string;
  ar: string;
  country: GccYemenCountryIso2;
  kind: 'SEAPORT' | 'LAND_BORDER';
}[] = [
  { id: 'Aden Port', en: 'Aden Port', ar: 'ميناء عدن', country: 'YE', kind: 'SEAPORT' },
  { id: 'Al Hudaydah Port', en: 'Al Hudaydah Port', ar: 'ميناء الحديدة', country: 'YE', kind: 'SEAPORT' },
  { id: 'Mukalla Port', en: 'Mukalla Port', ar: 'ميناء المكلا', country: 'YE', kind: 'SEAPORT' },
  { id: 'Mocha Port', en: 'Mocha Port', ar: 'ميناء المخا', country: 'YE', kind: 'SEAPORT' },
  { id: 'Al-Wadeeah Border', en: 'Al-Wadeeah Border', ar: 'منفذ الوديعة البري', country: 'YE', kind: 'LAND_BORDER' },
  { id: 'Shahn Border', en: 'Shahn Border', ar: 'منفذ شحن البري', country: 'YE', kind: 'LAND_BORDER' },
  { id: 'Al-Tuwal Border', en: 'Al-Tuwal Border', ar: 'منفذ الطوال البري', country: 'YE', kind: 'LAND_BORDER' },
  { id: 'Jeddah Islamic Port', en: 'Jeddah Islamic Port', ar: 'ميناء جدة الإسلامي', country: 'SA', kind: 'SEAPORT' },
  { id: 'King Abdulaziz Port Dammam', en: 'King Abdulaziz Port Dammam', ar: 'ميناء الملك عبدالعزيز بالدمام', country: 'SA', kind: 'SEAPORT' },
  { id: 'Jebel Ali Port', en: 'Jebel Ali Port', ar: 'ميناء جبل علي', country: 'AE', kind: 'SEAPORT' },
  { id: 'Salalah Port', en: 'Salalah Port', ar: 'ميناء صلالة', country: 'OM', kind: 'SEAPORT' },
  { id: 'Batha Border', en: 'Batha Border', ar: 'منفذ البطحاء البري', country: 'SA', kind: 'LAND_BORDER' },
] as const;

// ==============================================================================
// End-to-End Supply Chain & Procurement Contracts (PR -> RFQ/Bid -> PO/LTA -> GRN)
// ==============================================================================

export type ProcurementCategory =
  | 'FREIGHT_CONTRACT'
  | 'SPOT_HAULAGE'
  | 'COLD_CHAIN'
  | 'HUMANITARIAN_RELIEF'
  | 'WAREHOUSE_3PL'
  | 'CUSTOMS_BROKERAGE';

export type ProcurementApprovalStage =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CONVERTED_TO_PO';

export type ProcurementVendorRole =
  | 'CARRIER'
  | 'FREIGHT_BROKER'
  | 'CUSTOMS_BROKER'
  | 'WAREHOUSE_3PL';

export type ProcurementQuoteStatus =
  | 'SUBMITTED'
  | 'SHORTLISTED'
  | 'AWARDED'
  | 'REJECTED';

export type SupplyChainStage =
  | 'PO_ISSUED'
  | 'SOURCING_DISPATCH'
  | 'CUSTOMS_IN_PROGRESS'
  | 'IN_TRANSIT'
  | 'GRN_RECEIVED'
  | 'PROOF_AND_SANAD_VERIFIED'
  | 'SETTLED';

export interface ProcurementRequisition {
  id: string;
  tenant_id: string;
  tenant_slug: string;
  pr_number: string;
  title: string;
  category: ProcurementCategory;
  donor_or_cost_center: string;
  origin: string;
  destination: string;
  origin_hub_code?: string;
  destination_hub_code?: string;
  pallet_count: number;
  weight_mt: number;
  volume_cbm: number;
  quantity_slots?: Array<{
    unit_code: string;
    custom_unit_label?: string;
    quantity: number;
  }>;
  pricing_mode: TruckPricingMode;
  estimated_budget_cents: number;
  currency: CurrencyCode;
  needed_by_date: string;
  approval_stage: ProcurementApprovalStage;
  approver_notes: string;
  created_at: string;
  updated_at?: string;
}

export interface ProcurementQuote {
  id: string;
  pr_id: string;
  tenant_slug?: string;
  vendor_name: string;
  vendor_tenant_slug?: string;
  vendor_role: ProcurementVendorRole;
  quoted_amount_cents: number;
  currency: CurrencyCode;
  pricing_mode: TruckPricingMode;
  standby_24h_cents: number;
  transit_days: number;
  compliance_verified: boolean;
  status: ProcurementQuoteStatus;
  notes?: string;
  created_at?: string;
}

export interface ProcurementOrder {
  id: string;
  tenant_id?: string;
  tenant_slug?: string;
  po_number: string;
  pr_id: string;
  quote_id: string;
  shipment_id: string;
  customs_clearance_id: string;
  vendor_name: string;
  vendor_tenant_slug?: string;
  origin: string;
  destination: string;
  total_amount_cents: number;
  currency: CurrencyCode;
  supply_chain_stage: SupplyChainStage;
  grn_reference: string;
  received_pallets: number;
  received_mt: number;
  proof_complete: boolean;
  sanad_total_cents: number;
  created_at?: string;
  updated_at: string;
}

export const PROCUREMENT_CATEGORY_LABELS: Record<
  ProcurementCategory,
  { en: string; ar: string }
> = {
  FREIGHT_CONTRACT: { en: 'Freight Contract / LTA', ar: 'عقد نقل طويل الأجل (LTA)' },
  SPOT_HAULAGE: { en: 'Spot Haulage & Corridor Dispatch', ar: 'نقل فوري للممرات' },
  COLD_CHAIN: { en: 'Cold-Chain / Pharma Reefer', ar: 'سلاسل التبريد والأدوية' },
  HUMANITARIAN_RELIEF: { en: 'Humanitarian & UN Relief Aid', ar: 'إمدادات الإغاثة الإنسانية' },
  WAREHOUSE_3PL: { en: 'Warehouse & 3PL Fulfillment', ar: 'التخزين وخدمات 3PL' },
  CUSTOMS_BROKERAGE: { en: 'Customs Clearance & Port Brokerage', ar: 'التخليص الجمركي والموانئ' },
};

export const PROCUREMENT_APPROVAL_LABELS: Record<
  ProcurementApprovalStage,
  { en: string; ar: string }
> = {
  DRAFT: { en: 'Draft PR', ar: 'مسودة طلب شراء' },
  PENDING_APPROVAL: { en: 'Pending Approval', ar: 'بانتظار الاعتماد' },
  APPROVED: { en: 'Approved for RFQ', ar: 'معتمد لطلب العروض' },
  REJECTED: { en: 'Rejected', ar: 'مرفوض' },
  CONVERTED_TO_PO: { en: 'Converted to PO', ar: 'تم تحويله لأمر شراء (PO)' },
};

export const PROCUREMENT_VENDOR_ROLE_LABELS: Record<
  ProcurementVendorRole,
  { en: string; ar: string }
> = {
  CARRIER: { en: 'Fleet Carrier', ar: 'شركة نقل / أسطول' },
  FREIGHT_BROKER: { en: 'Freight Broker / 3PL', ar: 'وسيط شحن / 3PL' },
  CUSTOMS_BROKER: { en: 'Licensed Customs Broker', ar: 'مخلص جمركي مرخص' },
  WAREHOUSE_3PL: { en: 'Warehouse / 3PL Operator', ar: 'مشغل مستودعات 3PL' },
};

export const PROCUREMENT_QUOTE_STATUS_LABELS: Record<
  ProcurementQuoteStatus,
  { en: string; ar: string }
> = {
  SUBMITTED: { en: 'Submitted', ar: 'عرض مقدّم' },
  SHORTLISTED: { en: 'Shortlisted', ar: 'قائمة مختصرة' },
  AWARDED: { en: 'Awarded PO', ar: 'تمت الترسية' },
  REJECTED: { en: 'Not Selected', ar: 'غير مختار' },
};

export const SUPPLY_CHAIN_STAGE_ORDER: SupplyChainStage[] = [
  'PO_ISSUED',
  'SOURCING_DISPATCH',
  'CUSTOMS_IN_PROGRESS',
  'IN_TRANSIT',
  'GRN_RECEIVED',
  'PROOF_AND_SANAD_VERIFIED',
  'SETTLED',
];

export const SUPPLY_CHAIN_STAGE_LABELS: Record<
  SupplyChainStage,
  { en: string; ar: string }
> = {
  PO_ISSUED: { en: 'PO / LTA Issued', ar: 'إصدار أمر الشراء / النقل' },
  SOURCING_DISPATCH: { en: 'Sourcing & Truck Dispatch', ar: 'تخصيص الشاحنة والإرسال' },
  CUSTOMS_IN_PROGRESS: { en: 'Customs & Border Clearance', ar: 'التخليص الجمركي والمنفذ' },
  IN_TRANSIT: { en: 'In Transit', ar: 'قيد النقل على الممر' },
  GRN_RECEIVED: { en: 'GRN Warehouse Received', ar: 'استلام المستودع (GRN)' },
  PROOF_AND_SANAD_VERIFIED: { en: 'Proof & Sanad Verified', ar: 'توثيق ePOD والسندات' },
  SETTLED: { en: 'Settled & Closed', ar: 'تمت التسوية والإغلاق' },
};

export interface ShipmentPricingProfile {
  pricing_mode: TruckPricingMode;
  currency: CurrencyCode;
  unit_rate?: number;
  quantity?: number;
  total_price?: number;
  pallet_count?: number;
  volume_cbm?: number;
  weight_mt?: number;
  weight_kg?: number;
  origin?: string;
  destination?: string;
  distance_km?: number;
  charter_days?: number;
  partial_load?: boolean;
  negotiable?: boolean;
  humanitarian?: HumanitarianLogisticsMeta;
}

export interface TruckUnitSummary {
  id: string;
  slug: string;
  isSampleDemo?: boolean;
  unclaimedLegacy?: boolean;
  claimedOwnerEmail?: string;
  claimedAt?: string;
  plate: string;
  model: string;
  type: TruckType | string;
  driver: string;
  license: string;
  rate: number; // integer USD cents (BIGINT-safe; legacy/reference rate)
  perKmRateCents?: number; // integer USD cents
  pricingProfile?: TruckPricingProfile;
  payloadKg?: number;
  status: TruckAvailabilityStatus | string;
  city_en?: string;
  city_ar?: string;
  corridorLabelEn?: string;
  corridorLabelAr?: string;
  carrier_slug?: string;
  carrier_name_en?: string;
  carrier_name_ar?: string;
  carrier_kyb_status?: TenantKybStatus;
  carrier_kyc_verified?: boolean;
  gcc_cross_border_approved?: boolean;
  has_reefer_unit?: boolean;
  trailerSpec?: string;
  complianceItems?: TruckComplianceItem[];
  assignedShipmentRef?: string;
  lastPingAt?: string;
  vin?: string;
  eldDeviceStatus?: 'CONNECTED' | 'IDLE' | 'OFFLINE';
  publicMarketplaceVisible?: boolean;
  inspectionExpiresAt?: string;
  imageUrl?: string;
  richProfile?: TruckRichProfile;
  latitude: number;
  longitude: number;
  archived?: boolean;
  archivedAt?: string;
  deleted?: boolean;
}

export interface ShipmentSummary {
  id: string;
  slug: string;
  isSampleDemo?: boolean;
  ref: string;
  titleEn: string;
  titleAr: string;
  route: string;
  routeAr?: string;
  originHubCode?: string;
  destinationHubCode?: string;
  cargoWeightKg?: number;
  weightMt?: number;
  volumeCbm?: number;
  palletCount?: number;
  pricingProfile?: ShipmentPricingProfile;
  humanitarian?: HumanitarianLogisticsMeta;
  officialVouchers?: ShipmentOfficialVoucher[];
  standbyLogs?: ShipmentStandbyLog[];
  proofBundle?: ShipmentProofBundle;
  customs_clearance?: CustomsClearanceRecord;
  requiredTruckType?: TruckType | string;
  commodityCategory?: string;
  urgency?: UrgencyLevel;
  distanceKm?: number;
  pickupWindowEn?: string;
  pickupWindowAr?: string;
  bids: number;
  status: ShipmentStatus | string;
  rate: number; // integer USD cents (BIGINT-safe)
  escrowStatus?: EscrowStatus;
  shipperSlug?: string;
  shipperNameEn?: string;
  shipperNameAr?: string;
  contactPhone?: string;
  imageUrl?: string;
  bookingMode?: BookingMode;
  trackingToken?: string;
  skuItems?: ShipmentSkuItem[];
  requiresTempControl?: boolean;
  targetTempCelsius?: number | null;
  assignedTruckId?: string;
  assignedTruckPlate?: string;
  assignedCarrierSlug?: string;
  assignedCarrierNameEn?: string;
  assignedCarrierNameAr?: string;
  driverName?: string;
  deliveryConfirmedByShipper?: boolean;
  fuelAdvanceCents?: number;
  quickpayElected?: boolean;
  telemetryHealth?: TelemetryHealthStatus;
  archived?: boolean;
  archivedAt?: string;
  closedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
  paymentHoldActive?: boolean;
  paymentHoldReason?: string;
  deleted?: boolean;
}

export interface MarketplaceNegotiation {
  id: string;
  referenceCode: string;
  kind: NegotiationKind;
  targetId: string;
  targetSlug: string;
  targetLabelEn: string;
  targetLabelAr: string;
  offeredRateCents: number;
  daysOrTrips: number;
  proposerName: string;
  proposerPhone: string;
  notes: string;
  status: NegotiationStatus;
  createdAt: string;
}

export interface EnterprisePartnerLead {
  id: string;
  referenceCode: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  partnerType: 'WHITE_LABEL' | 'ENTERPRISE_SHIPPER' | 'FLEET_AGGREGATOR' | 'CUSTOMS_BROKER';
  monthlyLoadsVolume: string;
  notes: string;
  status?: 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'ARCHIVED';
  createdAt: string;
  updatedAt?: string;
}

export type PublicSlugResolution =
  | { kind: 'TENANT'; slug: string; entity: TenantPublicProfile; trucks: TruckUnitSummary[]; shipments: ShipmentSummary[] }
  | { kind: 'TRUCK'; slug: string; entity: TruckUnitSummary; carrier?: TenantPublicProfile }
  | { kind: 'SHIPMENT'; slug: string; entity: ShipmentSummary; shipper?: TenantPublicProfile }
  | { kind: 'HUB'; slug: string; entity: LogisticsHub; nearbyTrucks: TruckUnitSummary[]; corridorShipments: ShipmentSummary[] };

export interface JournalLineSpec {
  accountCode: string;
  accountNameEn: string;
  accountNameAr: string;
  debitCents: number;
  creditCents: number;
  memoEn?: string;
  memoAr?: string;
}

export interface BalancedJournalValidation {
  isValid: boolean;
  totalDebitCents: number;
  totalCreditCents: number;
  imbalanceCents: number;
  errors: string[];
}

export interface EscrowSplitResult {
  grossAmountCents: number;
  platformCommissionBps: number;
  platformCommissionCents: number;
  maxFuelAdvanceCents: number;
  fuelAdvanceCents: number;
  quickpayElected: boolean;
  quickpayFeeBps: number;
  quickpayFeeCents: number;
  netCarrierSettlementCents: number;
}

export interface ShipmentSkuItem {
  skuCode: string;
  descriptionEn: string;
  descriptionAr: string;
  quantity: number;
  uom: 'PALLET' | 'TON' | 'CARTON' | 'CONTAINER_20FT' | 'CONTAINER_40FT' | 'DRUM' | 'UNIT';
  weightKg: number;
}

export interface ShipmentBidRecord {
  id: string;
  shipmentId: string;
  carrierSlug: string;
  carrierNameEn: string;
  carrierNameAr: string;
  truckId?: string;
  truckPlate?: string;
  offeredRateCents: number;
  counterRateCents?: number;
  transitHoursEstimate: number;
  notes: string;
  status: 'SUBMITTED' | 'COUNTERED' | 'AWARDED' | 'DECLINED';
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentDocumentRecord {
  id: string;
  shipmentId: string;
  category: DocumentCategory;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  signerName?: string;
  signatureUrl?: string;
  notes?: string;
  uploadedByName: string;
  uploadedByRole: ActivePortalRole | string;
  uploadedAt: string;
}

export interface OperationAuditEvent {
  id: string;
  shipmentId: string;
  eventType:
  | 'PUBLISHED'
  | 'BID_PLACED'
  | 'BID_COUNTERED'
  | 'AWARDED'
  | 'DIRECT_RENTAL'
  | 'ESCROW_FUNDED'
  | 'FUEL_ADVANCE'
  | 'CHECKPOINT'
  | 'DOCUMENT_UPLOADED'
  | 'DELIVERY_CONFIRMED'
  | 'SETTLED';
  fromStatus?: string;
  toStatus?: string;
  actorName: string;
  actorRole: ActivePortalRole | string;
  titleEn: string;
  titleAr: string;
  notes?: string;
  latitude?: number;
  longitude?: number;
  createdAt: string;
}

export interface TelemetryPingRecord {
  id: string;
  truckId: string;
  shipmentId?: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDeg: number;
  reeferTempCelsius?: number | null;
  hosRemainingHours: number;
  geofenceState:
  | 'ARRIVED_PICKUP'
  | 'DEPARTED_PICKUP'
  | 'IN_TRANSIT'
  | 'AT_BORDER'
  | 'ARRIVED_DELIVERY'
  | 'DEPARTED_DELIVERY';
  healthStatus: TelemetryHealthStatus;
  checkpointNoteEn?: string;
  checkpointNoteAr?: string;
  recordedAt: string;
}

export interface DetentionSummary {
  geofenceState: string;
  distanceToPickupMeters: number | null;
  distanceToDeliveryMeters: number | null;
  dwellSeconds: number;
  freeTimeSeconds: number;
  billableDetentionMinutes: number;
  hourlyRateCents: number;
  billableDetentionCents: number;
  isDetentionActive: boolean;
}

export interface PostedJournalEntry {
  id: string;
  entryNumber: string;
  referenceType: 'ESCROW_FUND' | 'FUEL_ADVANCE' | 'ESCROW_SETTLEMENT' | 'TRUCK_RENTAL' | 'MANUAL_ADJUSTMENT';
  referenceId: string;
  descriptionEn: string;
  descriptionAr: string;
  totalDebitCents: number;
  totalCreditCents: number;
  isBalanced: boolean;
  postedByName: string;
  postedByRole: ActivePortalRole | string;
  postedAt: string;
  lines: JournalLineSpec[];
}

export interface TruckComplianceItem {
  key: 'GCC_BORDER_VISA' | 'COMMERCIAL_INSPECTION' | 'CARGO_INSURANCE' | 'GPS_ELD_ACTIVE' | 'REEFER_CALIBRATION';
  labelEn: string;
  labelAr: string;
  verified: boolean;
  expiresAt?: string;
}

export interface DirectTruckRentalRecord {
  id: string;
  referenceCode: string;
  truckId: string;
  truckPlate: string;
  truckModel: string;
  carrierSlug: string;
  carrierNameEn: string;
  carrierNameAr: string;
  shipperSlug: string;
  shipperNameEn: string;
  shipperNameAr: string;
  originHubCode: string;
  destinationHubCode: string;
  days: number;
  dailyRateCents: number;
  totalRateCents: number;
  status: 'PENDING_CARRIER' | 'ACCEPTED' | 'COUNTERED' | 'ACTIVE_TRIP' | 'COMPLETED' | 'DECLINED';
  linkedShipmentId?: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentOperationDetail extends ShipmentSummary {
  originHub?: LogisticsHub;
  destinationHub?: LogisticsHub;
  remainingDistanceKm: number;
  estimatedEtaHours: number;
  hosRemainingHours: number;
  corridorNotesEn: string;
  corridorNotesAr: string;
  latestPing?: TelemetryPingRecord;
  pings: TelemetryPingRecord[];
  detention: DetentionSummary;
  bidsList: ShipmentBidRecord[];
  documents: ShipmentDocumentRecord[];
  auditTrail: OperationAuditEvent[];
  journalEntries: PostedJournalEntry[];
  escrowSplit: EscrowSplitResult;
}

// ============================================================================
// PHASE 5: Multi-Tier Admin Portals, RBAC/ABAC, Governance & US GAAP Ledger
// ============================================================================

export type PermissionAccessLevel = 'NONE' | 'READ' | 'WRITE' | 'APPROVE';

export interface FleetAdminPermissions {
  fleet: PermissionAccessLevel;
  loadsBidding: PermissionAccessLevel;
  liveGps: PermissionAccessLevel;
  epodDocs: PermissionAccessLevel;
  payoutsQuickpay: PermissionAccessLevel;
}

export interface ShipperAdminPermissions {
  shipments: PermissionAccessLevel;
  warehouses: PermissionAccessLevel;
  procurement: PermissionAccessLevel;
  escrowFinance: PermissionAccessLevel;
  epodAudit: PermissionAccessLevel;
}

export interface OrgSubUserRecord {
  id: string;
  tenantSlug: string;
  portalKind: 'FLEET' | 'SHIPPER';
  fullNameEn: string;
  fullNameAr: string;
  email: string;
  phone: string;
  roleTitle: UserRole | string;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
  warehouseScopeCodes?: string[];
  fleetPermissions?: FleetAdminPermissions;
  shipperPermissions?: ShipperAdminPermissions;
  lastActiveAt: string;
}

export interface DriverRosterRecord {
  id: string;
  tenantSlug: string;
  fullNameEn: string;
  fullNameAr: string;
  phone: string;
  licenseNumber: string;
  licenseExpiresAt: string;
  gccBorderPermit: boolean;
  complianceVerified: boolean;
  assignedTruckId?: string;
  assignedTruckPlate?: string;
  status: 'ACTIVE' | 'ON_TRIP' | 'OFF_DUTY' | 'SUSPENDED';
  completedTrips: number;
  onTimeRatePct: number;
  safetyScorePct: number;
}

export interface WarehouseHubRecord {
  id: string;
  tenantSlug: string;
  code: string;
  nameEn: string;
  nameAr: string;
  hubCode: string;
  cityEn: string;
  cityAr: string;
  dockCount: number;
  geofenceRadiusMeters: number;
  latitude: number;
  longitude: number;
  managerName: string;
  active: boolean;
}

export interface ContractLaneRate {
  id: string;
  tenantSlug: string;
  originHubCode: string;
  destinationHubCode: string;
  equipmentType: TruckType | string;
  contractRateCents: number;
  preferredCarrierSlug: string;
  preferredCarrierNameEn: string;
  preferredCarrierNameAr: string;
  active: boolean;
}

export interface ShipperProcurementPolicy {
  tenantSlug: string;
  autoApproveThresholdCents: number;
  dualSignoffThresholdCents: number;
  allowedBookingModes: BookingMode[];
  preferredCarrierSlugs: string[];
  requireEpodBeforeRelease: boolean;
  prepaidWalletBalanceCents: number;
  creditLimitCents: number;
  supportPhone: string;
  supportEmail: string;
  brandPrimaryColor: string;
  brandAccentColor: string;
  taglineEn: string;
  taglineAr: string;
}

export interface KybVerificationItem {
  id: string;
  entityType: 'CARRIER' | 'SHIPPER' | 'BROKER' | 'TRUCK' | 'HYBRID';
  tenantSlug?: string;
  entityNameEn: string;
  entityNameAr: string;
  cityEn: string;
  cityAr: string;
  submittedAt: string;
  status: 'PENDING' | 'INFO_REQUESTED' | 'APPROVED' | 'SUSPENDED';
  checklist: { key: string; labelEn: string; labelAr: string; verified: boolean }[];
  reviewerNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface DisputeModerationRecord {
  id: string;
  referenceCode: string;
  kind: 'DISPUTE_EPOD' | 'DISPUTE_DETENTION' | 'SUSPICIOUS_LISTING' | 'DOUBLE_BROKER_FLAG';
  targetType: 'SHIPMENT' | 'TRUCK';
  targetId: string;
  targetLabelEn: string;
  targetLabelAr: string;
  reportedBy: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'QUARANTINED' | 'RESOLVED' | 'DISMISSED';
  summaryEn: string;
  summaryAr: string;
  resolutionNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformPricingConfig {
  managedBrokerageMarginFloorBps: number;
  managedBrokerageMarginTargetBps: number;
  marketplaceCommissionBps: number;
  quickpayFeeBps: number;
  maxFuelAdvancePct: number;
  detentionHourlyRateCents: number;
  detentionFreeHours: number;
  updatedAt: string;
  updatedBy: string;
}

export interface FxRateHistoryItem {
  id: string;
  currencyCode: CurrencyCode;
  previousRatePerUsd: number;
  newRatePerUsd: number;
  source: string;
  publishedBy: string;
  publishedAt: string;
}

export interface TenantFeatureFlags {
  wms_enabled: boolean;
  quickpay_enabled: boolean;
  direct_rental_enabled: boolean;
  hybrid_mode: boolean;
}

export interface TenantGovernanceRecord {
  tenantId: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  tenantType: TenantType;
  cityEn: string;
  cityAr: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_KYB';
  kycVerified: boolean;
  creditLimitCents: number;
  featureFlags: TenantFeatureFlags;
  brandPrimaryColor: string;
  brandAccentColor: string;
  logoUrl?: string;
  logoInitials?: string;
  activeTrucks: number;
  activeShipments: number;
  subdomain?: string;
  customDomain?: string;
  homeConfig?: TenantHomeConfig;
  dbRouting?: TenantDbRoutingPublic;
  isTestData?: boolean;
}

export interface ChartOfAccountsRow {
  accountCode: string;
  accountNameEn: string;
  accountNameAr: string;
  category: AccountCategory;
  normalBalance: NormalBalance;
  debitCents: number;
  creditCents: number;
  netBalanceCents: number;
}

export interface TrialBalanceSnapshot {
  generatedAt: string;
  totalDebitCents: number;
  totalCreditCents: number;
  imbalanceCents: number;
  isBalanced: boolean;
  accounts: ChartOfAccountsRow[];
}

export interface GatewayConfigState {
  whatsappMetaCloudEnabled: boolean;
  whatsappTwilioFallbackEnabled: boolean;
  emailSmtpEnabled: boolean;
  inAppRealtimeEnabled: boolean;
  enforce2faOnSuperAdminMutations: boolean;
  enforce2faOnCarrierPayouts: boolean;
  updatedAt: string;
}

export interface AdminAuditLogEntry {
  id: string;
  timestamp: string;
  actorUserId: string;
  actorName: string;
  actorRole: string;
  tenantSlug?: string;
  scope: 'FLEET_ADMIN' | 'SHIPPER_ADMIN' | 'PLATFORM_ADMIN' | 'SUPER_ADMIN' | 'SECURITY_DENY';
  action: string;
  targetType: string;
  targetId: string;
  summaryEn: string;
  summaryAr: string;
  twoFactorVerified: boolean;
  clientIp: string;
}

export interface RbacMatrixRow {
  capabilityEn: string;
  capabilityAr: string;
  truckAdmin: string;
  shipperAdmin: string;
  platformAdmin: string;
  superAdmin: string;
}

// ============================================================================
// PHASE 6: Per-Operation Chat, Media Vault, WhatsApp/Email & Notification Engine
// ============================================================================

export type OperationType =
  | 'SHIPMENT'
  | 'RENTAL'
  | 'WAREHOUSE_DISPATCH'
  | 'MARKETPLACE_NEGOTIATION'
  | 'TENANT_SUPPORT';

export type ChatAttachmentCategory =
  | 'EBOL'
  | 'EPOD'
  | 'RATE_CONFIRMATION'
  | 'INVOICE'
  | 'CUSTOMS_PERMIT'
  | 'LUMPER_RECEIPT'
  | 'CARGO_PHOTO'
  | 'CAMERA_CAPTURE'
  | 'GENERAL_PDF';

export interface OperationAttachmentRecord {
  id: string;
  operationId: string;
  operationType: OperationType;
  category: ChatAttachmentCategory;
  originalFileName: string;
  storedFileName: string;
  fileUrl: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  captureSource: 'FILE_UPLOAD' | 'MOBILE_CAMERA' | 'LIVE_VIEWFINDER' | 'WHATSAPP_INBOUND';
  uploadedByName: string;
  uploadedByRole: string;
  uploadedAt: string;
  notes?: string;
}

export interface OperationChatMessage {
  id: string;
  operationId: string;
  operationType: OperationType;
  operationRef: string;
  senderUserId?: string;
  senderName: string;
  senderRole: string;
  senderTenantSlug?: string;
  channelOrigin: 'IN_APP' | 'WHATSAPP_INBOUND' | 'EMAIL_RELAY' | 'SYSTEM';
  body: string;
  structuredChip?: {
    kind: 'STATUS_UPDATE' | 'ETA_UPDATE' | 'DETENTION_ALERT' | 'FUEL_ADVANCE' | 'EPOD_READY';
    labelEn: string;
    labelAr: string;
  };
  attachments: OperationAttachmentRecord[];
  deliveryState: 'SENT' | 'DELIVERED' | 'READ';
  readByUserIds: string[];
  createdAt: string;
}

export type NotificationCategory =
  | 'MARKETPLACE_BID'
  | 'DIRECT_RENTAL'
  | 'SHIPMENT_MILESTONE'
  | 'GEOFENCE_ALERT'
  | 'TELEMETRY_EXCEPTION'
  | 'EPOD_SIGNED'
  | 'CHAT_MESSAGE'
  | 'CHAT_ATTACHMENT'
  | 'AUTH_SECURITY'
  | 'ESCROW_SETTLEMENT'
  | 'FUEL_ADVANCE'
  | 'ADMIN_GOVERNANCE'
  | 'TENDER_LIFECYCLE'
  | 'PROCUREMENT_WORKFLOW'
  | 'CUSTOMS_CLEARANCE';

export type NotificationPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL';

export type NotificationDeliveryStatus =
  | 'QUEUED'
  | 'SENT'
  | 'DELIVERED'
  | 'FALLBACK_SENT'
  | 'SANDBOX_LOGGED'
  | 'FAILED'
  | 'SKIPPED';

export interface NotificationChannelDelivery {
  channel: NotificationChannel;
  status: NotificationDeliveryStatus;
  provider: string;
  destination?: string;
  externalMessageId?: string;
  errorDetail?: string;
  updatedAt: string;
}

export interface NotificationSourceMetadata {
  href: string;
  portal?: string;
  section?: string;
  tab?: string;
  entityType?: string;
  entityId?: string;
  operationId?: string;
  threadId?: string;
  labelEn?: string;
  labelAr?: string;
}

export interface PlatformNotificationRecord {
  id: string;
  recipientUserId?: string;
  recipientTenantId?: string;
  recipientTenantSlug?: string;
  recipientRoleScope?: 'ALL' | 'SHIPPER' | 'CARRIER' | 'ADMIN' | 'SUPER_ADMIN';
  preferredLocale?: LocaleCode;
  idempotencyKey?: string;
  actorUserId?: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  deepLink: string;
  operationId?: string;
  source?: NotificationSourceMetadata;
  channelsDispatched: NotificationChannel[];
  channelDeliveries?: NotificationChannelDelivery[];
  readByUserIds: string[];
  createdAt: string;
}

export type EmailTemplateType =
  | 'REGISTRATION_VERIFY'
  | 'PASSWORD_RESET'
  | 'BID_AWARD_RENTAL'
  | 'MILESTONE_GEOFENCE_EPOD'
  | 'DISPUTE_ALERT'
  | 'INVOICE_PAYOUT';

export interface OmnichannelDispatchLog {
  id: string;
  notificationId?: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'SMS' | 'WEBHOOK';
  direction: 'OUTBOUND' | 'INBOUND';
  provider:
    | 'META_CLOUD_API'
    | 'TWILIO_WHATSAPP'
    | 'SMTP_LIVE'
    | 'RESEND_API'
    | 'WEBHOOK_RELAY'
    | 'SANDBOX_OUTBOX';
  status:
    | 'QUEUED'
    | 'SENT'
    | 'FALLBACK_SENT'
    | 'DELIVERED'
    | 'RECEIVED'
    | 'SANDBOX_LOGGED'
    | 'FAILED'
    | 'SKIPPED';
  destination: string;
  operationId?: string;
  recipientUserId?: string;
  recipientTenantSlug?: string;
  templateType?: EmailTemplateType | string;
  subjectEn?: string;
  subjectAr?: string;
  bodyPreviewEn: string;
  bodyPreviewAr: string;
  htmlBody?: string;
  externalMessageId?: string;
  errorDetail?: string;
  createdAt: string;
}

export function buildWhatsAppDeepLink(params: {
  phone?: string;
  locale: LocaleCode;
  operationRef: string;
  routeLabel?: string;
  trackingUrl?: string;
  customNote?: string;
}): string {
  const digits = (params.phone || '+967777100200').replace(/[^\d]/g, '');
  const trackingLine = params.trackingUrl
    ? params.locale === 'ar'
      ? `\nرابط التتبع الحي: ${params.trackingUrl}`
      : `\nLive Tracking: ${params.trackingUrl}`
    : '';
  const routeLine = params.routeLabel ? ` (${params.routeLabel})` : '';
  const message =
    params.locale === 'ar'
      ? `مرحباً من منصة تراكر أُو إس (trucker-ye.online) بخصوص العملية ${params.operationRef}${routeLine}.${params.customNote ? ` ${params.customNote}` : ''}${trackingLine}`
      : `Hello from Trucker OS (trucker-ye.online) regarding operation ${params.operationRef}${routeLine}.${params.customNote ? ` ${params.customNote}` : ''}${trackingLine}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

// ============================================================================
// Multi-Model Owner & Shipper Freight Pricing + Logical Matching Engine
// ============================================================================

const VALID_PRICING_MODES: readonly TruckPricingMode[] = [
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

const VALID_CURRENCIES: readonly CurrencyCode[] = [
  'USD',
  'SAR',
  'YER_ADEN',
  'YER_SANAA',
  'AED',
  'QAR',
  'KWD',
  'BHD',
  'OMR',
  'EUR',
  'GBP',
  'CNY',
  'TRY',
  'EGP',
  'JOD',
  'INR',
];

export const TRUCK_PRICING_MODE_LABELS: Record<TruckPricingMode, { en: string; ar: string }> = {
  PER_LOAD: { en: 'Per Full Load / Trip', ar: 'لكل حمولة / نقلة كاملة' },
  CORRIDOR_TRIP: { en: 'Corridor Tariff (From → To)', ar: 'تعرفة مسار (من ← إلى)' },
  PER_MT: { en: 'Per Metric Ton (MT)', ar: 'لكل طن متري (MT)' },
  PER_CBM: { en: 'Per Cubic Meter (CBM)', ar: 'لكل متر مكعب (CBM)' },
  PER_PALLET: { en: 'Per Pallet', ar: 'لكل طبلية (Pallet)' },
  PER_KG: { en: 'Per Kilogram (KG)', ar: 'لكل كيلوجرام (KG)' },
  PER_KM: { en: 'Per Kilometer (KM)', ar: 'لكل كيلومتر (KM)' },
  DAILY_CHARTER: { en: 'Daily Charter (Optional)', ar: 'تأجير يومي مخصص' },
  NEGOTIABLE_QUOTE: { en: 'Route Quote / Negotiable', ar: 'عرض سعر / قابل للتفاوض' },
};

function sanitizePositiveNumber(v: unknown, decimals = 2): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

export function canonicalizePricingMode(raw: unknown): TruckPricingMode | null {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'PER_TON' || upper === 'TON' || upper === 'MT') return 'PER_MT';
  if (upper === 'CBM' || upper === 'M3') return 'PER_CBM';
  if (upper === 'PALLET') return 'PER_PALLET';
  if (upper === 'KG') return 'PER_KG';
  if (upper === 'KM') return 'PER_KM';
  if (upper === 'LOAD' || upper === 'FLAT_LOAD' || upper === 'PER_TRIP' || upper === 'CHARTER_LUMP_SUM') return 'PER_LOAD';
  if (upper === 'PER_LANE') return 'CORRIDOR_TRIP';
  if (upper === 'DAILY_RATE' || upper === 'HOURLY_STANDBY') return 'DAILY_CHARTER';
  if (upper === 'NEGOTIABLE' || upper === 'OTHER') return 'NEGOTIABLE_QUOTE';
  if ((VALID_PRICING_MODES as readonly string[]).includes(upper)) {
    return upper as TruckPricingMode;
  }
  return null;
}

export function normalizeTruckPricingProfile(
  raw?: Partial<TruckPricingProfile> | Record<string, unknown> | null,
  fallback?: { dailyRateCents?: number; perKmRateCents?: number }
): TruckPricingProfile {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const canonicalMode = canonicalizePricingMode(obj.pricing_mode ?? obj.pricing_model);
  const rawPricingModelUpper = String(obj.pricing_model || '').trim().toUpperCase();
  const validRegistrationModels: readonly string[] = TRUCK_REGISTRATION_PRICING_MODELS.map((m) => m.code);
  const pricingModel: TruckRegistrationPricingModel | undefined = validRegistrationModels.includes(rawPricingModelUpper)
    ? (rawPricingModelUpper as TruckRegistrationPricingModel)
    : undefined;
  const customPricingLabel = String(obj.custom_pricing_label || '').trim().slice(0, 120) || undefined;
  const customRateUnit = String(obj.custom_rate_unit || '').trim().slice(0, 60) || undefined;
  const customRateAmount = sanitizePositiveNumber(obj.custom_rate_amount);
  const hourlyStandbyRate = sanitizePositiveNumber(obj.hourly_standby_rate);
  const charterLumpSumRate = sanitizePositiveNumber(obj.charter_lump_sum_rate);
  const rawCurr = String(obj.currency || 'USD').toUpperCase() as CurrencyCode;
  const currency: CurrencyCode = VALID_CURRENCIES.includes(rawCurr) ? rawCurr : 'USD';

  const fallbackPerKm =
    fallback?.perKmRateCents && fallback.perKmRateCents > 0
      ? Math.round(fallback.perKmRateCents) / 100
      : undefined;
  const fallbackDaily =
    fallback?.dailyRateCents && fallback.dailyRateCents > 0
      ? Math.round(fallback.dailyRateCents) / 100
      : undefined;

  const corridorTariffsRaw = Array.isArray(obj.corridor_tariffs) ? obj.corridor_tariffs : [];
  const corridorTariffs: CorridorTariffRule[] = corridorTariffsRaw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const origin = String(r.origin || '').trim();
      const destination = String(r.destination || '').trim();
      const price = sanitizePositiveNumber(r.price);
      if (!origin || !destination || !price) return null;
      const rc = String(r.currency || currency).toUpperCase() as CurrencyCode;
      return {
        origin,
        destination,
        origin_ar: String(r.origin_ar || '').trim() || undefined,
        destination_ar: String(r.destination_ar || '').trim() || undefined,
        price,
        currency: VALID_CURRENCIES.includes(rc) ? rc : currency,
        estimated_km: sanitizePositiveNumber(r.estimated_km),
        transit_days: sanitizePositiveNumber(r.transit_days),
      } as CorridorTariffRule;
    })
    .filter((x): x is CorridorTariffRule => Boolean(x));

  const ratePerLoad = sanitizePositiveNumber(obj.rate_per_load);
  const ratePerMt = sanitizePositiveNumber(obj.rate_per_mt) ?? sanitizePositiveNumber(obj.rate_per_ton);
  const minMt = sanitizePositiveNumber(obj.min_mt) ?? sanitizePositiveNumber(obj.min_tons);
  const ratePerCbm = sanitizePositiveNumber(obj.rate_per_cbm);
  const minCbm = sanitizePositiveNumber(obj.min_cbm);
  const ratePerPallet = sanitizePositiveNumber(obj.rate_per_pallet);
  const palletCapacity = sanitizePositiveNumber(obj.pallet_capacity, 0);
  const ratePerKg = sanitizePositiveNumber(obj.rate_per_kg, 4);
  const minKg = sanitizePositiveNumber(obj.min_kg, 0);
  const ratePerKm = sanitizePositiveNumber(obj.rate_per_km) ?? fallbackPerKm;
  const minTripCharge = sanitizePositiveNumber(obj.min_trip_charge);
  const dailyCharterRate = sanitizePositiveNumber(obj.daily_charter_rate);
  const includedKmPerDay = sanitizePositiveNumber(obj.included_km_per_day);
  const extraKmRate = sanitizePositiveNumber(obj.extra_km_rate);
  const demurragePerDay = sanitizePositiveNumber(obj.demurrage_per_day);
  const standbyRatePer24h = sanitizePositiveNumber(obj.standby_rate_per_24h) ?? demurragePerDay;
  const standbyGraceHours =
    obj.standby_grace_hours !== undefined && Number.isFinite(Number(obj.standby_grace_hours))
      ? Math.max(0, Math.min(72, Math.round(Number(obj.standby_grace_hours))))
      : DEFAULT_STANDBY_GRACE_HOURS;
  const rawStandbyCurr = String(obj.standby_currency || currency).toUpperCase() as CurrencyCode;
  const standbyCurrency: CurrencyCode = VALID_CURRENCIES.includes(rawStandbyCurr)
    ? rawStandbyCurr
    : currency;
  const reeferStandbyPer24h = sanitizePositiveNumber(obj.reefer_standby_per_24h);
  const deadheadPerKm = sanitizePositiveNumber(obj.deadhead_per_km);
  const standbyEnabled =
    obj.standby_enabled !== undefined ? Boolean(obj.standby_enabled) : Boolean(standbyRatePer24h);
  const roadOfficialFeesEnabled =
    obj.road_official_fees_enabled !== undefined ? Boolean(obj.road_official_fees_enabled) : false;
  const reimburseAgainstOfficialVoucher =
    obj.reimburse_against_official_voucher !== undefined
      ? Boolean(obj.reimburse_against_official_voucher)
      : true;
  const standbyByType =
    obj.standby_rate_per_24h_by_type && typeof obj.standby_rate_per_24h_by_type === 'object'
      ? (obj.standby_rate_per_24h_by_type as Record<string, number>)
      : undefined;

  let pricingMode: TruckPricingMode;
  if (canonicalMode) {
    pricingMode = canonicalMode;
  } else if (corridorTariffs.length > 0) {
    pricingMode = 'CORRIDOR_TRIP';
  } else if (ratePerLoad) {
    pricingMode = 'PER_LOAD';
  } else if (ratePerPallet) {
    pricingMode = 'PER_PALLET';
  } else if (ratePerCbm) {
    pricingMode = 'PER_CBM';
  } else if (ratePerMt) {
    pricingMode = 'PER_MT';
  } else if (ratePerKg) {
    pricingMode = 'PER_KG';
  } else if (ratePerKm) {
    pricingMode = 'PER_KM';
  } else {
    pricingMode = 'NEGOTIABLE_QUOTE';
  }

  return {
    pricing_mode: pricingMode,
    pricing_model: pricingModel,
    custom_pricing_label: customPricingLabel,
    custom_rate_unit: customRateUnit,
    custom_rate_amount: customRateAmount,
    hourly_standby_rate: hourlyStandbyRate,
    charter_lump_sum_rate: charterLumpSumRate,
    currency,
    rate_per_load: ratePerLoad,
    rate_per_mt: ratePerMt,
    min_mt: minMt,
    rate_per_ton: ratePerMt,
    min_tons: minMt,
    rate_per_cbm: ratePerCbm,
    min_cbm: minCbm,
    rate_per_pallet: ratePerPallet,
    pallet_capacity: palletCapacity,
    stackable_pallets: Boolean(obj.stackable_pallets),
    rate_per_kg: ratePerKg,
    min_kg: minKg,
    rate_per_km: ratePerKm,
    min_trip_charge: minTripCharge,
    corridor_tariffs: corridorTariffs.length > 0 ? corridorTariffs : undefined,
    daily_charter_rate:
      pricingMode === 'DAILY_CHARTER' ? (dailyCharterRate ?? fallbackDaily) : dailyCharterRate,
    included_km_per_day: includedKmPerDay,
    extra_km_rate: extraKmRate,
    demurrage_per_day: demurragePerDay,
    standby_enabled: standbyEnabled,
    standby_rate_per_24h: standbyRatePer24h,
    standby_grace_hours: standbyGraceHours,
    standby_currency: standbyCurrency,
    standby_rate_per_24h_by_type: standbyByType,
    reefer_standby_per_24h: reeferStandbyPer24h,
    deadhead_per_km: deadheadPerKm,
    road_official_fees_enabled: roadOfficialFeesEnabled,
    estimated_road_fees_notes: String(obj.estimated_road_fees_notes || '').trim() || undefined,
    reimburse_against_official_voucher: reimburseAgainstOfficialVoucher,
    accepts_partial_load:
      obj.accepts_partial_load !== undefined
        ? Boolean(obj.accepts_partial_load)
        : Boolean(ratePerPallet || ratePerCbm || ratePerKg),
    fuel_included: obj.fuel_included !== undefined ? Boolean(obj.fuel_included) : true,
    driver_included: obj.driver_included !== undefined ? Boolean(obj.driver_included) : true,
    border_fees_included: Boolean(obj.border_fees_included),
    negotiable: obj.negotiable !== undefined ? Boolean(obj.negotiable) : true,
    notes_en: String(obj.notes_en || '').trim() || undefined,
    notes_ar: String(obj.notes_ar || '').trim() || undefined,
  };
}

export function normalizeShipmentPricingProfile(
  raw?: Partial<ShipmentPricingProfile> | Record<string, unknown> | null,
  fallback?: { totalRateCents?: number; cargoWeightKg?: number; distanceKm?: number }
): ShipmentPricingProfile {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mode = canonicalizePricingMode(obj.pricing_mode) || 'PER_LOAD';
  const rawCurr = String(obj.currency || 'USD').toUpperCase() as CurrencyCode;
  const currency: CurrencyCode = VALID_CURRENCIES.includes(rawCurr) ? rawCurr : 'USD';

  const weightKgRaw = sanitizePositiveNumber(obj.weight_kg, 0) ?? fallback?.cargoWeightKg;
  const weightMtRaw =
    sanitizePositiveNumber(obj.weight_mt, 3) ??
    (weightKgRaw ? Math.round((weightKgRaw / 1000) * 1000) / 1000 : undefined);
  const weightKg = weightKgRaw ?? (weightMtRaw ? Math.round(weightMtRaw * 1000) : undefined);

  const palletCount = sanitizePositiveNumber(obj.pallet_count, 0);
  const volumeCbm = sanitizePositiveNumber(obj.volume_cbm, 2);
  const distanceKm = sanitizePositiveNumber(obj.distance_km, 0) ?? fallback?.distanceKm;
  const charterDays = sanitizePositiveNumber(obj.charter_days, 0);
  const unitRate = sanitizePositiveNumber(obj.unit_rate, 4);
  const quantity = sanitizePositiveNumber(obj.quantity, 3);
  const fallbackTotal =
    fallback?.totalRateCents && fallback.totalRateCents > 0
      ? Math.round(fallback.totalRateCents) / 100
      : undefined;
  const totalPrice = sanitizePositiveNumber(obj.total_price, 2) ?? fallbackTotal;

  let humanitarian: HumanitarianLogisticsMeta | undefined;
  if (obj.humanitarian && typeof obj.humanitarian === 'object') {
    const h = obj.humanitarian as Record<string, unknown>;
    const rawCluster = String(h.cluster || 'MULTI_SECTOR_RELIEF').trim().toUpperCase();
    const validClusters: HumanitarianCluster[] = [
      'FSAC',
      'MEDICAL_COLD_CHAIN',
      'WASH',
      'SHELTER_NFI',
      'MULTI_SECTOR_RELIEF',
    ];
    const cluster: HumanitarianCluster = validClusters.includes(rawCluster as HumanitarianCluster)
      ? (rawCluster as HumanitarianCluster)
      : 'MULTI_SECTOR_RELIEF';

    const rawStatus = String(h.deconfliction_status || 'PENDING_SUBMISSION').trim().toUpperCase();
    const validStatuses: HumanitarianClearanceStatus[] = [
      'NOT_REQUIRED',
      'PENDING_SUBMISSION',
      'SUBMITTED',
      'CLEARED',
    ];
    const deconfliction_status: HumanitarianClearanceStatus = validStatuses.includes(
      rawStatus as HumanitarianClearanceStatus
    )
      ? (rawStatus as HumanitarianClearanceStatus)
      : 'PENDING_SUBMISSION';

    const rawBand = String(h.cold_chain_band || '').trim().toUpperCase();
    const cold_chain_band: HumanitarianLogisticsMeta['cold_chain_band'] =
      rawBand === 'CHILLED_2_TO_8C' || rawBand === 'FROZEN_MINUS_20C' || rawBand === 'AMBIENT'
        ? rawBand
        : undefined;

    const convoyRaw = Number(h.convoy_size);
    const convoy_size =
      Number.isFinite(convoyRaw) && convoyRaw >= 1 ? Math.min(200, Math.round(convoyRaw)) : 1;

    humanitarian = {
      is_humanitarian: h.is_humanitarian !== false,
      cluster,
      donor_code: String(h.donor_code || '').trim() || undefined,
      grant_reference: String(h.grant_reference || '').trim() || undefined,
      lta_po_number: String(h.lta_po_number || '').trim() || undefined,
      implementing_partner: String(h.implementing_partner || '').trim() || undefined,
      convoy_size,
      exemption_certificate_ref: String(h.exemption_certificate_ref || '').trim() || undefined,
      deconfliction_status,
      deconfliction_permit_ref: String(h.deconfliction_permit_ref || '').trim() || undefined,
      dedicated_humanitarian_only: h.dedicated_humanitarian_only !== false,
      cold_chain_telemetry_required: Boolean(h.cold_chain_telemetry_required),
      cold_chain_band,
      commercial_platform_fee_pct: 0,
    };
  }

  return {
    pricing_mode: mode,
    currency,
    unit_rate: unitRate,
    quantity,
    total_price: totalPrice,
    pallet_count: palletCount,
    volume_cbm: volumeCbm,
    weight_mt: weightMtRaw,
    weight_kg: weightKg,
    origin: String(obj.origin || '').trim() || undefined,
    destination: String(obj.destination || '').trim() || undefined,
    distance_km: distanceKm,
    charter_days: charterDays,
    partial_load: Boolean(obj.partial_load),
    negotiable: obj.negotiable !== undefined ? Boolean(obj.negotiable) : true,
    ...(humanitarian ? { humanitarian } : {}),
  };
}

export function calculateShipmentTotalQuote(
  rawPricing: Partial<ShipmentPricingProfile>
): {
  totalUsdCents: number;
  effectiveQuantity: number;
  unitLabelEn: string;
  unitLabelAr: string;
  breakdownEn: string;
  breakdownAr: string;
} {
  const p = normalizeShipmentPricingProfile(rawPricing);
  const mode = p.pricing_mode;
  const unitRate = p.unit_rate ?? 0;

  if (mode === 'PER_PALLET') {
    const qty = p.pallet_count || p.quantity || 1;
    const rate = unitRate || (p.total_price ? p.total_price / qty : 30);
    const total = Math.round(qty * rate * 100);
    return {
      totalUsdCents: total,
      effectiveQuantity: qty,
      unitLabelEn: 'pallet',
      unitLabelAr: 'طبلية',
      breakdownEn: `${qty} pallet(s) × $${rate.toFixed(2)}/pallet`,
      breakdownAr: `${qty} طبلية × $${rate.toFixed(2)}/طبلية`,
    };
  }

  if (mode === 'PER_MT') {
    const qty = p.weight_mt || (p.weight_kg ? p.weight_kg / 1000 : p.quantity || 1);
    const rate = unitRate || (p.total_price ? p.total_price / qty : 28);
    const total = Math.round(qty * rate * 100);
    return {
      totalUsdCents: total,
      effectiveQuantity: Math.round(qty * 100) / 100,
      unitLabelEn: 'MT',
      unitLabelAr: 'طن متري',
      breakdownEn: `${qty.toFixed(2)} MT × $${rate.toFixed(2)}/MT`,
      breakdownAr: `${qty.toFixed(2)} طن متري × $${rate.toFixed(2)}/طن`,
    };
  }

  if (mode === 'PER_CBM') {
    const qty = p.volume_cbm || p.quantity || 1;
    const rate = unitRate || (p.total_price ? p.total_price / qty : 18);
    const total = Math.round(qty * rate * 100);
    return {
      totalUsdCents: total,
      effectiveQuantity: qty,
      unitLabelEn: 'CBM',
      unitLabelAr: 'م³',
      breakdownEn: `${qty} CBM × $${rate.toFixed(2)}/CBM`,
      breakdownAr: `${qty} م³ × $${rate.toFixed(2)}/م³`,
    };
  }

  if (mode === 'PER_KG') {
    const qty = p.weight_kg || (p.weight_mt ? Math.round(p.weight_mt * 1000) : p.quantity || 1000);
    const rate = unitRate || (p.total_price ? p.total_price / qty : 0.04);
    const total = Math.round(qty * rate * 100);
    return {
      totalUsdCents: total,
      effectiveQuantity: qty,
      unitLabelEn: 'kg',
      unitLabelAr: 'كجم',
      breakdownEn: `${qty.toLocaleString('en-US')} kg × $${rate.toFixed(4)}/kg`,
      breakdownAr: `${qty.toLocaleString('en-US')} كجم × $${rate.toFixed(4)}/كجم`,
    };
  }

  if (mode === 'PER_KM') {
    const qty = p.distance_km || p.quantity || 350;
    const rate = unitRate || (p.total_price ? p.total_price / qty : 2.0);
    const total = Math.round(qty * rate * 100);
    return {
      totalUsdCents: total,
      effectiveQuantity: qty,
      unitLabelEn: 'km',
      unitLabelAr: 'كم',
      breakdownEn: `${qty} km × $${rate.toFixed(2)}/km`,
      breakdownAr: `${qty} كم × $${rate.toFixed(2)}/كم`,
    };
  }

  if (mode === 'DAILY_CHARTER') {
    const qty = p.charter_days || p.quantity || 1;
    const rate = unitRate || (p.total_price ? p.total_price / qty : 450);
    const total = Math.round(qty * rate * 100);
    return {
      totalUsdCents: total,
      effectiveQuantity: qty,
      unitLabelEn: 'day',
      unitLabelAr: 'يوم',
      breakdownEn: `${qty} day(s) × $${rate.toFixed(2)}/day`,
      breakdownAr: `${qty} يوم × $${rate.toFixed(2)}/يوم`,
    };
  }

  if (mode === 'CORRIDOR_TRIP') {
    const totalUsd = p.total_price || unitRate || 950;
    return {
      totalUsdCents: Math.round(totalUsd * 100),
      effectiveQuantity: 1,
      unitLabelEn: 'trip',
      unitLabelAr: 'رحلة',
      breakdownEn: p.origin && p.destination
        ? `Corridor target: ${p.origin} → ${p.destination}`
        : 'Fixed corridor trip target',
      breakdownAr: p.origin && p.destination
        ? `سعر المسار المستهدف: ${p.origin} ← ${p.destination}`
        : 'سعر رحلة مسار ثابت',
    };
  }

  if (mode === 'NEGOTIABLE_QUOTE') {
    const totalUsd = p.total_price || unitRate || 0;
    return {
      totalUsdCents: Math.round(totalUsd * 100),
      effectiveQuantity: 1,
      unitLabelEn: 'quote',
      unitLabelAr: 'تفاوض',
      breakdownEn: totalUsd > 0 ? `Negotiable target budget ($${totalUsd})` : 'Open carrier quotes / negotiable',
      breakdownAr: totalUsd > 0 ? `ميزانية قابلة للتفاوض ($${totalUsd})` : 'عروض مفتوحة قابلة للتفاوض',
    };
  }

  // PER_LOAD
  const qty = p.quantity || 1;
  const totalUsd = p.total_price || (unitRate > 0 ? unitRate * qty : 1100);
  return {
    totalUsdCents: Math.round(totalUsd * 100),
    effectiveQuantity: qty,
    unitLabelEn: 'load',
    unitLabelAr: 'حمولة',
    breakdownEn: qty > 1 ? `${qty} loads × $${(totalUsd / qty).toFixed(2)}/load` : 'Flat per-load rate',
    breakdownAr: qty > 1 ? `${qty} حمولات × $${(totalUsd / qty).toFixed(2)}/حمولة` : 'سعر ثابت للحمولة الكاملة',
  };
}

export interface FormattedTruckPrice {
  mode: TruckPricingMode;
  modeLabel: string;
  headline: string;
  subline?: string;
  suggestedUsdCents: number;
  profile: TruckPricingProfile;
}

export function formatTruckPrimaryPrice(
  truck: Pick<TruckUnitSummary, 'rate' | 'perKmRateCents' | 'pricingProfile'>,
  formatMoney: (usdCents: number) => string,
  isAr: boolean
): FormattedTruckPrice {
  const profile = normalizeTruckPricingProfile(truck.pricingProfile, {
    dailyRateCents: truck.rate,
    perKmRateCents: truck.perKmRateCents,
  });
  const labels = TRUCK_PRICING_MODE_LABELS[profile.pricing_mode];
  const modeLabel = isAr ? labels.ar : labels.en;

  if (profile.pricing_mode === 'PER_LOAD' && profile.rate_per_load) {
    const cents = Math.round(profile.rate_per_load * 100);
    return {
      mode: 'PER_LOAD',
      modeLabel,
      headline: `${formatMoney(cents)} / ${isAr ? 'حمولة' : 'load'}`,
      subline: profile.accepts_partial_load
        ? isAr ? 'يقبل حمولات جزئية' : 'Accepts partial loads'
        : isAr ? 'حمولة شاحنة كاملة' : 'Full truckload (FTL)',
      suggestedUsdCents: cents,
      profile,
    };
  }

  if (profile.pricing_mode === 'CORRIDOR_TRIP' && profile.corridor_tariffs && profile.corridor_tariffs.length > 0) {
    const first = profile.corridor_tariffs[0];
    const fromLbl = isAr ? first.origin_ar || first.origin : first.origin;
    const toLbl = isAr ? first.destination_ar || first.destination : first.destination;
    const cents = Math.round(first.price * 100);
    return {
      mode: 'CORRIDOR_TRIP',
      modeLabel,
      headline: `${formatMoney(cents)} / ${isAr ? 'رحلة' : 'trip'}`,
      subline: `${fromLbl} ↔ ${toLbl}`,
      suggestedUsdCents: cents,
      profile,
    };
  }

  if (profile.pricing_mode === 'PER_MT' && profile.rate_per_mt) {
    const perMtCents = Math.round(profile.rate_per_mt * 100);
    const minMt = profile.min_mt || 15;
    return {
      mode: 'PER_MT',
      modeLabel,
      headline: `${formatMoney(perMtCents)} / ${isAr ? 'طن متري' : 'MT'}`,
      subline: `${isAr ? 'الحد الأدنى:' : 'Min:'} ${minMt} ${isAr ? 'طن' : 'MT'}`,
      suggestedUsdCents: perMtCents * minMt,
      profile,
    };
  }

  if (profile.pricing_mode === 'PER_CBM' && profile.rate_per_cbm) {
    const perCbmCents = Math.round(profile.rate_per_cbm * 100);
    const minCbm = profile.min_cbm || 20;
    return {
      mode: 'PER_CBM',
      modeLabel,
      headline: `${formatMoney(perCbmCents)} / ${isAr ? 'م³' : 'CBM'}`,
      subline: `${isAr ? 'الحد الأدنى:' : 'Min:'} ${minCbm} ${isAr ? 'م³' : 'CBM'}`,
      suggestedUsdCents: perCbmCents * minCbm,
      profile,
    };
  }

  if (profile.pricing_mode === 'PER_PALLET' && profile.rate_per_pallet) {
    const perPalCents = Math.round(profile.rate_per_pallet * 100);
    const cap = profile.pallet_capacity || 24;
    return {
      mode: 'PER_PALLET',
      modeLabel,
      headline: `${formatMoney(perPalCents)} / ${isAr ? 'طبلية' : 'pallet'}`,
      subline: `${isAr ? 'السعة:' : 'Cap:'} ${cap} ${isAr ? 'طبلية' : 'pallets'}`,
      suggestedUsdCents: perPalCents * Math.min(cap, 16),
      profile,
    };
  }

  if (profile.pricing_mode === 'PER_KG' && profile.rate_per_kg) {
    const minKg = profile.min_kg || 5000;
    const estCents = Math.round(profile.rate_per_kg * minKg * 100);
    return {
      mode: 'PER_KG',
      modeLabel,
      headline: `$${profile.rate_per_kg.toFixed(3)} / ${isAr ? 'كجم' : 'kg'}`,
      subline: `${isAr ? 'الحد الأدنى:' : 'Min:'} ${minKg.toLocaleString('en-US')} ${isAr ? 'كجم' : 'kg'}`,
      suggestedUsdCents: Math.max(estCents, 25000),
      profile,
    };
  }

  if (profile.pricing_mode === 'PER_KM' && profile.rate_per_km) {
    const perKmCents = Math.round(profile.rate_per_km * 100);
    const minCents = profile.min_trip_charge ? Math.round(profile.min_trip_charge * 100) : 0;
    return {
      mode: 'PER_KM',
      modeLabel,
      headline: `${formatMoney(perKmCents)} / ${isAr ? 'كم' : 'km'}`,
      subline: minCents
        ? `${isAr ? 'حد أدنى للرحلة:' : 'Min trip:'} ${formatMoney(minCents)}`
        : undefined,
      suggestedUsdCents: Math.max(minCents, perKmCents * 350),
      profile,
    };
  }

  if (profile.pricing_mode === 'DAILY_CHARTER' && (profile.daily_charter_rate || truck.rate > 0)) {
    const dailyCents = profile.daily_charter_rate
      ? Math.round(profile.daily_charter_rate * 100)
      : truck.rate;
    return {
      mode: 'DAILY_CHARTER',
      modeLabel,
      headline: `${formatMoney(dailyCents)} / ${isAr ? 'يوم' : 'day'}`,
      subline: profile.included_km_per_day
        ? isAr
          ? `يشمل ${profile.included_km_per_day} كم/يوم`
          : `Includes ${profile.included_km_per_day} km/day`
        : undefined,
      suggestedUsdCents: dailyCents,
      profile,
    };
  }

  const fallbackCents = profile.min_trip_charge
    ? Math.round(profile.min_trip_charge * 100)
    : profile.corridor_tariffs?.[0]
      ? Math.round(profile.corridor_tariffs[0].price * 100)
      : truck.rate || 65000;
  return {
    mode: 'NEGOTIABLE_QUOTE',
    modeLabel,
    headline: isAr ? 'عرض سعر حسب المسار' : 'Custom Route Quote',
    subline: profile.rate_per_km
      ? `${isAr ? 'مرجعي:' : 'Ref:'} ${formatMoney(Math.round(profile.rate_per_km * 100))}/${isAr ? 'كم' : 'km'}`
      : isAr
        ? 'قابل للتفاوض المباشر'
        : 'Direct carrier quote',
    suggestedUsdCents: fallbackCents,
    profile,
  };
}

export function formatShipmentPrimaryPrice(
  shipment: Pick<ShipmentSummary, 'rate' | 'cargoWeightKg' | 'distanceKm' | 'pricingProfile'>,
  formatMoney: (usdCents: number) => string,
  isAr: boolean
): { mode: TruckPricingMode; modeLabel: string; headline: string; subline?: string } {
  if (!shipment.pricingProfile) {
    return {
      mode: 'PER_LOAD',
      modeLabel: isAr ? 'الميزانية المضمونة' : 'Escrow Target Budget',
      headline: formatMoney(shipment.rate),
    };
  }
  const p = normalizeShipmentPricingProfile(shipment.pricingProfile, {
    totalRateCents: shipment.rate,
    cargoWeightKg: shipment.cargoWeightKg,
    distanceKm: shipment.distanceKm,
  });
  const lbl = TRUCK_PRICING_MODE_LABELS[p.pricing_mode];
  const calc = calculateShipmentTotalQuote(p);
  const totalCents = shipment.rate > 0 ? shipment.rate : calc.totalUsdCents;
  return {
    mode: p.pricing_mode,
    modeLabel: isAr ? lbl.ar : lbl.en,
    headline:
      p.pricing_mode === 'NEGOTIABLE_QUOTE' && totalCents <= 0
        ? isAr ? 'قابل للتفاوض' : 'Negotiable'
        : formatMoney(totalCents),
    subline: isAr ? calc.breakdownAr : calc.breakdownEn,
  };
}

export function estimateTruckFreightUsdCents(
  profile: TruckPricingProfile,
  input: {
    calcMode?: TruckPricingMode;
    corridorIndex?: number;
    distanceKm?: number;
    tons?: number;
    weightMt?: number;
    weightKg?: number;
    volumeCbm?: number;
    palletCount?: number;
    days?: number;
  }
): { totalUsdCents: number; breakdownEn: string; breakdownAr: string } {
  const mode = input.calcMode || profile.pricing_mode;

  if (mode === 'PER_LOAD') {
    const loadRate =
      profile.rate_per_load ||
      profile.corridor_tariffs?.[0]?.price ||
      profile.min_trip_charge ||
      850;
    return {
      totalUsdCents: Math.round(loadRate * 100),
      breakdownEn: `Flat per-load rate ($${loadRate.toFixed(2)}/load)`,
      breakdownAr: `سعر ثابت للحمولة الكاملة ($${loadRate.toFixed(2)}/حمولة)`,
    };
  }

  if (mode === 'CORRIDOR_TRIP' && profile.corridor_tariffs && profile.corridor_tariffs.length > 0) {
    const idx = Math.max(0, Math.min(profile.corridor_tariffs.length - 1, input.corridorIndex ?? 0));
    const rule = profile.corridor_tariffs[idx];
    const total = Math.round(rule.price * 100);
    return {
      totalUsdCents: total,
      breakdownEn: `Corridor tariff: ${rule.origin} → ${rule.destination}${rule.estimated_km ? ` (~${rule.estimated_km} km)` : ''}`,
      breakdownAr: `تعرفة المسار: ${rule.origin_ar || rule.origin} ← ${rule.destination_ar || rule.destination}${rule.estimated_km ? ` (~${rule.estimated_km} كم)` : ''}`,
    };
  }

  if (mode === 'PER_MT') {
    const minMt = profile.min_mt || profile.min_tons || 15;
    const rawMt =
      input.weightMt ??
      input.tons ??
      (input.weightKg ? input.weightKg / 1000 : minMt);
    const billableMt = Math.max(minMt, Math.max(0.5, Number(rawMt) || minMt));
    const rate =
      profile.rate_per_mt ||
      profile.rate_per_ton ||
      (profile.rate_per_kg ? profile.rate_per_kg * 1000 : 28);
    return {
      totalUsdCents: Math.round(billableMt * rate * 100),
      breakdownEn: `${billableMt.toFixed(2)} MT × $${rate.toFixed(2)}/MT${rawMt < minMt ? ` (min ${minMt} MT applied)` : ''}`,
      breakdownAr: `${billableMt.toFixed(2)} طن متري × $${rate.toFixed(2)}/طن${rawMt < minMt ? ` (الحد الأدنى ${minMt} طن)` : ''}`,
    };
  }

  if (mode === 'PER_CBM') {
    const minCbm = profile.min_cbm || 15;
    const rawCbm = Math.max(1, Number(input.volumeCbm) || minCbm);
    const billableCbm = Math.max(minCbm, rawCbm);
    const rate = profile.rate_per_cbm || 18;
    return {
      totalUsdCents: Math.round(billableCbm * rate * 100),
      breakdownEn: `${billableCbm} CBM × $${rate.toFixed(2)}/CBM${rawCbm < minCbm ? ` (min ${minCbm} CBM)` : ''}`,
      breakdownAr: `${billableCbm} م³ × $${rate.toFixed(2)}/م³${rawCbm < minCbm ? ` (الحد الأدنى ${minCbm} م³)` : ''}`,
    };
  }

  if (mode === 'PER_PALLET') {
    const pallets = Math.max(1, Math.round(Number(input.palletCount) || 12));
    const rate = profile.rate_per_pallet || 32;
    const minCharge = profile.min_trip_charge || 0;
    const raw = pallets * rate;
    const finalUsd = Math.max(minCharge, raw);
    return {
      totalUsdCents: Math.round(finalUsd * 100),
      breakdownEn: `${pallets} pallet(s) × $${rate.toFixed(2)}/pallet${minCharge > raw ? ` (min $${minCharge})` : ''}`,
      breakdownAr: `${pallets} طبلية × $${rate.toFixed(2)}/طبلية${minCharge > raw ? ` (الحد الأدنى $${minCharge})` : ''}`,
    };
  }

  if (mode === 'PER_KG') {
    const minKg = profile.min_kg || 2000;
    const rawKg =
      input.weightKg ??
      (input.weightMt ? Math.round(input.weightMt * 1000) : input.tons ? Math.round(input.tons * 1000) : minKg);
    const billableKg = Math.max(minKg, Math.max(50, Number(rawKg) || minKg));
    const rate =
      profile.rate_per_kg ||
      (profile.rate_per_mt ? profile.rate_per_mt / 1000 : 0.035);
    return {
      totalUsdCents: Math.round(billableKg * rate * 100),
      breakdownEn: `${billableKg.toLocaleString('en-US')} kg × $${rate.toFixed(4)}/kg${rawKg < minKg ? ` (min ${minKg} kg)` : ''}`,
      breakdownAr: `${billableKg.toLocaleString('en-US')} كجم × $${rate.toFixed(4)}/كجم${rawKg < minKg ? ` (الحد الأدنى ${minKg} كجم)` : ''}`,
    };
  }

  if (mode === 'PER_KM') {
    const km = Math.max(10, Number(input.distanceKm) || 350);
    const rate = profile.rate_per_km || 2.0;
    const minCharge = profile.min_trip_charge || 0;
    const raw = km * rate;
    const finalUsd = Math.max(minCharge, raw);
    return {
      totalUsdCents: Math.round(finalUsd * 100),
      breakdownEn: `${km} km × $${rate.toFixed(2)}/km${minCharge > raw ? ` (min charge $${minCharge})` : ''}`,
      breakdownAr: `${km} كم × $${rate.toFixed(2)}/كم${minCharge > raw ? ` (الحد الأدنى $${minCharge})` : ''}`,
    };
  }

  if (mode === 'DAILY_CHARTER') {
    const days = Math.max(1, Math.round(Number(input.days) || 1));
    const daily = profile.daily_charter_rate || 450;
    const km = Math.max(0, Number(input.distanceKm) || 0);
    const includedKm = (profile.included_km_per_day || 0) * days;
    const extraKm = includedKm > 0 && km > includedKm ? km - includedKm : 0;
    const extraCost = extraKm * (profile.extra_km_rate || profile.rate_per_km || 0);
    return {
      totalUsdCents: Math.round((days * daily + extraCost) * 100),
      breakdownEn: `${days} day(s) × $${daily}/day${extraKm > 0 ? ` + ${extraKm} extra km` : ''}`,
      breakdownAr: `${days} يوم × $${daily}/يوم${extraKm > 0 ? ` + ${extraKm} كم إضافي` : ''}`,
    };
  }

  // NEGOTIABLE_QUOTE fallback estimator
  const km = Math.max(50, Number(input.distanceKm) || 400);
  const refRate = profile.rate_per_km || 2.2;
  const est = Math.max(profile.min_trip_charge || 0, km * refRate);
  return {
    totalUsdCents: Math.round(est * 100),
    breakdownEn: `Reference quote for ${km} km (~$${refRate.toFixed(2)}/km — negotiable)`,
    breakdownAr: `سعر مرجعي لمسافة ${km} كم (~$${refRate.toFixed(2)}/كم — قابل للتفاوض)`,
  };
}

export interface ShipmentMatchSpec {
  origin?: string;
  destination?: string;
  distanceKm?: number;
  palletCount?: number;
  weightMt?: number;
  weightKg?: number;
  volumeCbm?: number;
  charterDays?: number;
  targetRateUsdCents?: number;
  pricingMode?: TruckPricingMode;
  partialLoad?: boolean;
  requiredTruckType?: string;
  requiresTempControl?: boolean;
}

export interface TruckShipmentMatchResult {
  truckId: string;
  truckSlug: string;
  appliedMode: TruckPricingMode;
  estimatedTotalUsdCents: number;
  budgetDeltaUsdCents: number | null;
  matchScore: number; // 0..100
  compatible: boolean;
  corridorMatched: boolean;
  breakdownEn: string;
  breakdownAr: string;
  warningsEn: string[];
  warningsAr: string[];
}

function normCityToken(s: string | undefined): string {
  return (s || '')
    .toLowerCase()
    .replace(/['’`\-_]/g, ' ')
    .replace(/\b(al|port|city|hub|border|ميناء|منفذ)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingCorridorIndex(
  tariffs: CorridorTariffRule[] | undefined,
  origin?: string,
  destination?: string
): number {
  if (!tariffs || tariffs.length === 0 || !origin || !destination) return -1;
  const oNorm = normCityToken(origin);
  const dNorm = normCityToken(destination);
  if (!oNorm || !dNorm) return -1;
  return tariffs.findIndex((c) => {
    const co = normCityToken(c.origin);
    const coAr = normCityToken(c.origin_ar);
    const cd = normCityToken(c.destination);
    const cdAr = normCityToken(c.destination_ar);
    const forward =
      ((co && (oNorm.includes(co) || co.includes(oNorm))) ||
        (coAr && (oNorm.includes(coAr) || coAr.includes(oNorm)))) &&
      ((cd && (dNorm.includes(cd) || cd.includes(dNorm))) ||
        (cdAr && (dNorm.includes(cdAr) || cdAr.includes(dNorm))));
    const reverse =
      ((co && (dNorm.includes(co) || co.includes(dNorm))) ||
        (coAr && (dNorm.includes(coAr) || coAr.includes(dNorm)))) &&
      ((cd && (oNorm.includes(cd) || cd.includes(oNorm))) ||
        (cdAr && (oNorm.includes(cdAr) || cdAr.includes(oNorm))));
    return forward || reverse;
  });
}

export function estimateTruckForShipment(
  truck: TruckUnitSummary,
  spec: ShipmentMatchSpec
): TruckShipmentMatchResult {
  const profile = normalizeTruckPricingProfile(truck.pricingProfile, {
    dailyRateCents: truck.rate,
    perKmRateCents: truck.perKmRateCents,
  });

  const weightKg =
    spec.weightKg ?? (spec.weightMt ? Math.round(spec.weightMt * 1000) : undefined);
  const weightMt =
    spec.weightMt ?? (weightKg ? Math.round((weightKg / 1000) * 1000) / 1000 : undefined);

  const warningsEn: string[] = [];
  const warningsAr: string[] = [];
  let compatible = true;
  let score = 62;

  // Capacity & operational checks
  if (weightKg && truck.payloadKg && weightKg > truck.payloadKg) {
    compatible = false;
    score -= 35;
    warningsEn.push(
      `Cargo weight (${(weightKg / 1000).toFixed(1)} MT) exceeds truck payload (${(truck.payloadKg / 1000).toFixed(1)} MT).`
    );
    warningsAr.push(
      `وزن الشحنة (${(weightKg / 1000).toFixed(1)} طن) يتجاوز حمولة الشاحنة (${(truck.payloadKg / 1000).toFixed(1)} طن).`
    );
  } else if (weightKg && truck.payloadKg) {
    score += 8;
  }

  if (spec.palletCount && profile.pallet_capacity && spec.palletCount > profile.pallet_capacity) {
    compatible = false;
    score -= 30;
    warningsEn.push(
      `Pallet count (${spec.palletCount}) exceeds truck pallet capacity (${profile.pallet_capacity}).`
    );
    warningsAr.push(
      `عدد الطبالي (${spec.palletCount}) يتجاوز سعة الشاحنة (${profile.pallet_capacity} طبلية).`
    );
  }

  if (spec.requiresTempControl && !truck.has_reefer_unit && !String(truck.type).includes('REEFER')) {
    compatible = false;
    score -= 30;
    warningsEn.push('Cold-chain reefer unit required by shipment.');
    warningsAr.push('الشحنة تتطلب شاحنة مبردة (Reefer).');
  }

  if (spec.partialLoad && !profile.accepts_partial_load) {
    score -= 12;
    warningsEn.push('Carrier prefers full truckload (FTL); confirm partial-load availability.');
    warningsAr.push('الناقل يفضل الحمولة الكاملة؛ يُنصح بتأكيد قبول الحمولة الجزئية.');
  } else if (spec.partialLoad && profile.accepts_partial_load) {
    score += 10;
  }

  if (spec.requiredTruckType && String(truck.type).toUpperCase() === spec.requiredTruckType.toUpperCase()) {
    score += 10;
  }

  // Choose the most logical pricing mode from the owner's rate card
  const corridorIdx = findMatchingCorridorIndex(profile.corridor_tariffs, spec.origin, spec.destination);
  const corridorMatched = corridorIdx >= 0;

  let appliedMode: TruckPricingMode = profile.pricing_mode;
  if (corridorMatched) {
    appliedMode = 'CORRIDOR_TRIP';
    score += 18;
  } else if (spec.pricingMode && spec.pricingMode === profile.pricing_mode) {
    appliedMode = spec.pricingMode;
    score += 14;
  } else if (spec.pricingMode === 'PER_PALLET' && profile.rate_per_pallet) {
    appliedMode = 'PER_PALLET';
    score += 12;
  } else if (spec.pricingMode === 'PER_CBM' && profile.rate_per_cbm) {
    appliedMode = 'PER_CBM';
    score += 12;
  } else if ((spec.pricingMode === 'PER_MT' || spec.pricingMode === 'PER_KG') && (profile.rate_per_mt || profile.rate_per_kg)) {
    appliedMode = spec.pricingMode === 'PER_KG' && profile.rate_per_kg ? 'PER_KG' : 'PER_MT';
    score += 12;
  } else if (profile.pricing_mode === 'CORRIDOR_TRIP' && !corridorMatched) {
    if (profile.rate_per_km) appliedMode = 'PER_KM';
    else if (profile.rate_per_load) appliedMode = 'PER_LOAD';
    else if (profile.rate_per_mt) appliedMode = 'PER_MT';
    else appliedMode = 'NEGOTIABLE_QUOTE';
  }

  const est = estimateTruckFreightUsdCents(profile, {
    calcMode: appliedMode,
    corridorIndex: corridorMatched ? corridorIdx : 0,
    distanceKm: spec.distanceKm,
    weightMt,
    weightKg,
    volumeCbm: spec.volumeCbm,
    palletCount: spec.palletCount,
    days: spec.charterDays || Math.max(1, Math.ceil((spec.distanceKm || 350) / 350)),
  });

  let budgetDeltaUsdCents: number | null = null;
  if (spec.targetRateUsdCents && spec.targetRateUsdCents > 0) {
    budgetDeltaUsdCents = est.totalUsdCents - spec.targetRateUsdCents;
    const ratio = est.totalUsdCents / spec.targetRateUsdCents;
    if (ratio <= 1.05) score += 12;
    else if (ratio <= 1.2) score += 4;
    else score -= 8;
  }

  if (truck.status === 'AVAILABLE_NOW') score += 6;
  else if (truck.status === 'EN_ROUTE_LOADED' || truck.status === 'MAINTENANCE') score -= 12;

  return {
    truckId: truck.id,
    truckSlug: truck.slug,
    appliedMode,
    estimatedTotalUsdCents: est.totalUsdCents,
    budgetDeltaUsdCents,
    matchScore: Math.max(5, Math.min(100, Math.round(score))),
    compatible,
    corridorMatched,
    breakdownEn: est.breakdownEn,
    breakdownAr: est.breakdownAr,
    warningsEn,
    warningsAr,
  };
}

export function matchTrucksToShipment(
  trucks: TruckUnitSummary[],
  spec: ShipmentMatchSpec
): { truck: TruckUnitSummary; match: TruckShipmentMatchResult }[] {
  return trucks
    .filter((tr) => !tr.deleted && !tr.archived)
    .map((truck) => ({
      truck,
      match: estimateTruckForShipment(truck, spec),
    }))
    .sort((a, b) => {
      if (a.match.compatible !== b.match.compatible) return a.match.compatible ? -1 : 1;
      if (b.match.matchScore !== a.match.matchScore) return b.match.matchScore - a.match.matchScore;
      return a.match.estimatedTotalUsdCents - b.match.estimatedTotalUsdCents;
    });
}

// ============================================================================
// Optional 24-Hour Per-Truck-Type Standby & Receipt-Backed (سند) Official Fees
// ============================================================================

export const DEFAULT_STANDBY_GRACE_HOURS = 12;
export const DEFAULT_STANDBY_CURRENCY: CurrencyCode = 'USD';

export const STANDBY_RATE_PER_24H_BY_TYPE: Record<string, number> = {
  PICKUP_HOTSHOT: 45,
  DYNA_LIGHT_TRUCK: 55,
  FLATBED_12M: 95,
  FLATBED_13_6M: 110,
  STEP_DECK: 135,
  LOWBED_HEAVY: 195,
  EXTENDABLE_BEAM: 185,
  CURTAINSIDE: 105,
  CURTAINSIDER: 105,
  DRY_BOX_VAN: 100,
  DRY_VAN_13M: 105,
  MEGA_TRAILER: 120,
  REEFER_53: 165,
  REEFER_CHILLED: 160,
  REEFER_FROZEN: 175,
  DUAL_TEMP_PHARMA_VAN: 180,
  CONTAINER_CHASSIS_40FT: 120,
  CONTAINER_CHASSIS_20FT: 95,
  SIDE_LOADER_CONTAINER: 155,
  FUEL_TANKER: 145,
  WATER_TANKER: 110,
  LIQUID_FOOD_TANKER: 150,
  PNEUMATIC_BULK_CEMENT: 140,
  TIPPER_DUMP: 115,
  CAR_CARRIER: 160,
  LIVESTOCK_CARRIER: 130,
  CRANE_BOOM_TRUCK: 185,
};

export function getDefaultStandby24hRate(truckType?: string): number {
  if (!truckType) return 95;
  const key = String(truckType).trim().toUpperCase().replace(/[\s-]+/g, '_');
  return STANDBY_RATE_PER_24H_BY_TYPE[key] ?? 95;
}

export const OFFICIAL_VOUCHER_CATEGORY_LABELS: Record<
  OfficialVoucherCategory,
  { en: string; ar: string }
> = {
  HIGHWAY_TOLL: { en: 'Highway / Road Toll', ar: 'رسوم طريق / ميزان عبور' },
  BORDER_CUSTOMS: { en: 'Border & Customs Clearance', ar: 'رسوم منفذ وجمرك' },
  PORT_GATE_FEE: { en: 'Port Gate / Terminal Fee', ar: 'رسوم بوابة ميناء / ساحة' },
  WEIGHBRIDGE_FEE: { en: 'Official Weighbridge Fee', ar: 'رسوم ميزان رسمي' },
  SECURITY_CHECKPOINT: { en: 'Official Transit / Authority Fee', ar: 'رسوم عبور جهات رسمية' },
  ESCORT_PERMIT: { en: 'Heavy / Oversize Escort Permit', ar: 'تصريح مرافقة وحمولة ثقيلة' },
  MUNICIPAL_TAX: { en: 'Municipal / Local Authority Fee', ar: 'رسوم بلدية / سلطة محلية' },
  OTHER_OFFICIAL: { en: 'Other Official Receipt (Sanad)', ar: 'مصروف رسمي آخر (بسند)' },
};

export const STANDBY_STAGE_LABELS: Record<StandbyLocationStage, { en: string; ar: string }> = {
  LOADING: { en: 'Loading / Pickup Waiting', ar: 'انتظار التحميل' },
  UNLOADING: { en: 'Unloading / Delivery Waiting', ar: 'انتظار التفريغ' },
  BORDER: { en: 'Border Crossing Waiting', ar: 'انتظار المنفذ الحدودي' },
  PORT: { en: 'Port / Customs Terminal Waiting', ar: 'انتظار الميناء / الجمرك' },
};

export function calculateStandbyCharge(input: {
  waitingHours: number;
  graceHours?: number;
  ratePer24h: number;
  reeferStandbyPer24h?: number;
  isReefer?: boolean;
  standbyEnabled?: boolean;
}): {
  billableHours: number;
  billable24hBlocks: number;
  effectiveRatePer24hUsd: number;
  totalUsdCents: number;
  breakdownEn: string;
  breakdownAr: string;
} {
  const waiting = Math.max(0, Number(input.waitingHours) || 0);
  const grace = Math.max(0, Number(input.graceHours ?? DEFAULT_STANDBY_GRACE_HOURS) || 0);
  const base24h = Math.max(0, Number(input.ratePer24h) || 0);
  const reefer24h = input.isReefer ? Math.max(0, Number(input.reeferStandbyPer24h) || 0) : 0;
  const effective24h = base24h + reefer24h;

  if (input.standbyEnabled === false || waiting <= grace || effective24h <= 0) {
    return {
      billableHours: 0,
      billable24hBlocks: 0,
      effectiveRatePer24hUsd: effective24h,
      totalUsdCents: 0,
      breakdownEn:
        waiting <= grace
          ? `Within ${grace}h free grace period (0 standby blocks)`
          : 'Optional 24h standby disabled',
      breakdownAr:
        waiting <= grace
          ? `ضمن فترة السماح المجانية (${grace} ساعة — لا يوجد أجر مبيت)`
          : 'أجر التوقف الاختياري غير مفعل',
    };
  }

  const billableHours = Math.round((waiting - grace) * 100) / 100;
  const billable24hBlocks = Math.ceil(billableHours / 24);
  const totalUsdCents = Math.round(billable24hBlocks * effective24h * 100);

  return {
    billableHours,
    billable24hBlocks,
    effectiveRatePer24hUsd: effective24h,
    totalUsdCents,
    breakdownEn: `${waiting}h waiting - ${grace}h grace = ${billableHours}h → ${billable24hBlocks} × 24h block(s) @ $${effective24h.toFixed(2)}/24h`,
    breakdownAr: `${waiting} ساعة انتظار - ${grace} ساعة سماح = ${billableHours} ساعة ← ${billable24hBlocks} × (24 ساعة) × $${effective24h.toFixed(2)}`,
  };
}

export function evaluateProofBundle(bundle?: Partial<ShipmentProofBundle> | null): ShipmentProofBundle {
  const b = bundle || {};
  const hasDeliveryNote = Boolean(b.deliveryNoteRef?.trim() || b.deliveryNoteUrl?.trim());
  const hasEpod = Boolean(b.epodRef?.trim() || b.epodUrl?.trim() || b.epodSignerName?.trim());
  const hasSignedWaybill = Boolean(b.signedWaybillRef?.trim() || b.signedWaybillUrl?.trim());
  return {
    deliveryNoteUrl: b.deliveryNoteUrl?.trim() || undefined,
    deliveryNoteRef: b.deliveryNoteRef?.trim() || undefined,
    epodUrl: b.epodUrl?.trim() || undefined,
    epodRef: b.epodRef?.trim() || undefined,
    epodSignerName: b.epodSignerName?.trim() || undefined,
    signedWaybillUrl: b.signedWaybillUrl?.trim() || undefined,
    signedWaybillRef: b.signedWaybillRef?.trim() || undefined,
    updatedAt: b.updatedAt || new Date().toISOString(),
    isComplete: hasDeliveryNote && hasEpod && hasSignedWaybill,
  };
}

export function calculateShipmentExpenseSettlement(
  baseFreightCents: number,
  vouchers: ShipmentOfficialVoucher[] = [],
  standbyLogs: ShipmentStandbyLog[] = [],
  proofBundle?: Partial<ShipmentProofBundle> | null
): ShipmentExpenseSettlementSummary {
  const evaluated = evaluateProofBundle(proofBundle);
  const missingProofDocs: ('DELIVERY_NOTE' | 'EPOD' | 'SIGNED_WAYBILL')[] = [];
  if (!evaluated.deliveryNoteRef && !evaluated.deliveryNoteUrl) missingProofDocs.push('DELIVERY_NOTE');
  if (!evaluated.epodRef && !evaluated.epodUrl && !evaluated.epodSignerName) missingProofDocs.push('EPOD');
  if (!evaluated.signedWaybillRef && !evaluated.signedWaybillUrl) missingProofDocs.push('SIGNED_WAYBILL');

  let approvedVouchersCents = 0;
  let paidVouchersCents = 0;
  let pendingVouchersCents = 0;
  for (const v of vouchers) {
    if (v.status === 'APPROVED') approvedVouchersCents += v.amountUsdCents;
    else if (v.status === 'PAID') paidVouchersCents += v.amountUsdCents;
    else if (v.status === 'PENDING_REVIEW') pendingVouchersCents += v.amountUsdCents;
  }

  let approvedStandbyCents = 0;
  let paidStandbyCents = 0;
  let pendingStandbyCents = 0;
  for (const s of standbyLogs) {
    if (s.status === 'APPROVED') approvedStandbyCents += s.totalUsdCents;
    else if (s.status === 'PAID') paidStandbyCents += s.totalUsdCents;
    else if (s.status === 'PENDING_REVIEW') pendingStandbyCents += s.totalUsdCents;
  }

  const totalReimbursableCents =
    approvedVouchersCents + paidVouchersCents + approvedStandbyCents + paidStandbyCents;
  const grandTotalSettlementCents = Math.max(0, baseFreightCents) + totalReimbursableCents;

  return {
    baseFreightCents: Math.max(0, baseFreightCents),
    approvedVouchersCents,
    paidVouchersCents,
    pendingVouchersCents,
    approvedStandbyCents,
    paidStandbyCents,
    pendingStandbyCents,
    totalReimbursableCents,
    grandTotalSettlementCents,
    proofBundleComplete: evaluated.isComplete,
    missingProofDocs,
  };
}

// ============================================================================
// End-to-End Tendering Portal & UN/NGO Bidder Eligibility (>= 5 Certified Trucks)
// ============================================================================

export type TenderIssuerType = 'UN_NGO' | 'SHIPPER_COMPANY';

export type TenderType = 'SPOT_TENDER' | 'MULTI_LOT_CONVOY' | 'LTA_CALLOFF';

export type TenderClusterOrSector =
  | 'FSAC'
  | 'COLD_CHAIN_MEDICAL'
  | 'WASH'
  | 'SHELTER_NFI'
  | 'COMMERCIAL_CARGO'
  | 'INDUSTRIAL_BULK';

export type TenderStatus =
  | 'DRAFT'
  | 'PUBLISHED'
  | 'BIDDING_OPEN'
  | 'EVALUATION'
  | 'AWARDED'
  | 'CANCELLED';

export type TenderBidStatus =
  | 'SUBMITTED'
  | 'SHORTLISTED'
  | 'AWARDED'
  | 'REJECTED'
  | 'DISQUALIFIED';

export interface TenderLotSpec {
  lot_code: string;
  origin: string;
  destination: string;
  trucks_required: number;
  truck_type: TruckType | string;
  pricing_mode: TruckPricingMode;
  estimated_budget_cents: number;
  awarded_bid_id?: string;
  awarded_tenant_slug?: string;
  shipment_id?: string;
}

export interface TenderRecord {
  id: string;
  tender_number: string;
  tenant_id: string;
  tenant_slug: string;
  issuer_type: TenderIssuerType;
  title: string;
  tender_type: TenderType;
  cluster_or_sector: TenderClusterOrSector;
  donor_or_grant_ref: string;
  origin: string;
  destination: string;
  lots: TenderLotSpec[];
  quantity_slots?: Array<{
    unit_code: string;
    custom_unit_label?: string;
    quantity: number;
  }>;
  pricing_mode: TruckPricingMode;
  currency: CurrencyCode;
  estimated_budget_cents: number;
  standby_24h_allowed: boolean;
  road_sanad_reimbursable: boolean;
  require_customs_clearance: boolean;
  min_certified_trucks: number;
  require_un_ngo_standards: boolean;
  submission_deadline: string;
  status: TenderStatus;
  awarded_bid_ids?: string[];
  linked_shipment_ids?: string[];
  created_at: string;
  updated_at?: string;
}

export interface TenderEligibilitySnapshot {
  total_fleet_trucks: number;
  certified_trucks_count: number;
  min_required_trucks: number;
  meets_fleet_minimum: boolean;
  meets_un_ngo_standards: boolean;
  eligible: boolean;
  reasons: string[];
  reasons_ar?: string[];
  reefer_certified_count?: number;
  border_ready_count?: number;
  certified_truck_ids?: string[];
}

export interface TenderScoreBreakdown {
  price_score: number;
  fleet_readiness_score: number;
  compliance_score: number;
  transit_score: number;
  weighted_total: number;
  evaluated_by?: string;
  evaluated_at?: string;
  notes?: string;
}

export interface TenderBidRecord {
  id: string;
  tender_id: string;
  bidder_tenant_id: string;
  bidder_tenant_slug: string;
  bidder_name: string;
  bidder_user_id: string;
  lot_codes?: string[];
  pricing_mode: TruckPricingMode;
  unit_rate_cents: number;
  total_bid_cents: number;
  currency: CurrencyCode;
  offered_trucks_count: number;
  assigned_truck_ids: string[];
  standby_24h_cents: number;
  transit_days: number;
  no_commingling_attested: boolean;
  deconfliction_ready: boolean;
  proposal_notes: string;
  eligibility_snapshot: TenderEligibilitySnapshot;
  score_breakdown: TenderScoreBreakdown;
  status: TenderBidStatus;
  created_at: string;
  updated_at?: string;
}

export const TENDER_ISSUER_LABELS: Record<TenderIssuerType, { en: string; ar: string }> = {
  UN_NGO: { en: 'UN / Humanitarian NGO', ar: 'منظمة أممية / إغاثية (UN/NGO)' },
  SHIPPER_COMPANY: { en: 'Commercial Shipper / Enterprise', ar: 'شركة تجارية / شاحن مؤسسي' },
};

export const TENDER_TYPE_LABELS: Record<TenderType, { en: string; ar: string }> = {
  SPOT_TENDER: { en: 'Spot Freight Tender', ar: 'مناقصة نقل فورية' },
  MULTI_LOT_CONVOY: { en: 'Multi-Lot Convoy Tender', ar: 'مناقصة قوافل متعددة الحزم' },
  LTA_CALLOFF: { en: 'LTA Framework Call-Off', ar: 'استدعاء اتفاقية طويلة الأجل (LTA)' },
};

export const TENDER_SECTOR_LABELS: Record<
  TenderClusterOrSector,
  { en: string; ar: string; badge: string }
> = {
  FSAC: {
    en: 'Food Security & Agriculture (FSAC)',
    ar: 'الأمن الغذائي والزراعة (FSAC)',
    badge: 'FSAC',
  },
  COLD_CHAIN_MEDICAL: {
    en: 'Medical & Cold-Chain (WHO/UNICEF)',
    ar: 'الإمدادات الطبية وسلسلة التبريد',
    badge: 'COLD-CHAIN',
  },
  WASH: {
    en: 'Water, Sanitation & Hygiene (WASH)',
    ar: 'المياه والإصحاح البيئي (WASH)',
    badge: 'WASH',
  },
  SHELTER_NFI: {
    en: 'Shelter & Non-Food Items (NFI)',
    ar: 'المأوى والمواد غير الغذائية (NFI)',
    badge: 'NFI',
  },
  COMMERCIAL_CARGO: {
    en: 'Commercial Freight & FMCG',
    ar: 'الشحن التجاري والسلع الاستهلاكية',
    badge: 'COMMERCIAL',
  },
  INDUSTRIAL_BULK: {
    en: 'Industrial, Energy & Bulk Cargo',
    ar: 'الشحن الصناعي والطاقة والصب',
    badge: 'INDUSTRIAL',
  },
};

export const TENDER_STATUS_LABELS: Record<TenderStatus, { en: string; ar: string }> = {
  DRAFT: { en: 'Draft', ar: 'مسودة' },
  PUBLISHED: { en: 'Published', ar: 'منشورة' },
  BIDDING_OPEN: { en: 'Bidding Open', ar: 'باب العطاءات مفتوح' },
  EVALUATION: { en: 'Under Evaluation', ar: 'قيد التقييم الفني والمالي' },
  AWARDED: { en: 'Awarded', ar: 'تمت الترسية' },
  CANCELLED: { en: 'Cancelled', ar: 'ملغاة' },
};

export const TENDER_BID_STATUS_LABELS: Record<TenderBidStatus, { en: string; ar: string }> = {
  SUBMITTED: { en: 'Submitted', ar: 'مُقدّم' },
  SHORTLISTED: { en: 'Shortlisted', ar: 'في القائمة المختصرة' },
  AWARDED: { en: 'Awarded', ar: 'فائز بالترسية' },
  REJECTED: { en: 'Rejected', ar: 'مرفوض' },
  DISQUALIFIED: { en: 'Disqualified', ar: 'مستبعد لعدم الأهلية' },
};

export function isTruckCertifiedForTender(
  truck: TruckUnitSummary,
  options?: { requireColdChain?: boolean }
): boolean {
  if (!truck || truck.deleted || truck.archived) return false;
  const st = String(truck.status || '').toUpperCase();
  if (st === 'MAINTENANCE' || st === 'NOT_AVAILABLE') return false;

  const isReefer =
    Boolean(truck.has_reefer_unit) ||
    String(truck.type || '')
      .toUpperCase()
      .includes('REEFER') ||
    String(truck.type || '')
      .toUpperCase()
      .includes('PHARMA');

  if (options?.requireColdChain && !isReefer) {
    return false;
  }

  const items = truck.complianceItems;
  if (Array.isArray(items) && items.length > 0) {
    const byKey = new Map(items.map((item) => [item.key, item]));
    const inspection = byKey.get('COMMERCIAL_INSPECTION');
    const insurance = byKey.get('CARGO_INSURANCE');
    const gps = byKey.get('GPS_ELD_ACTIVE');

    if (inspection && !inspection.verified) return false;
    if (insurance && !insurance.verified) return false;
    if (gps && !gps.verified) return false;

    const coreVerifiedCount = [inspection, insurance, gps].filter((x) => x?.verified).length;
    if (coreVerifiedCount < 3) return false;

    if (options?.requireColdChain) {
      const reeferCal = byKey.get('REEFER_CALIBRATION');
      if (reeferCal && !reeferCal.verified) return false;
    }
    return true;
  }

  if (truck.eldDeviceStatus === 'OFFLINE') return false;
  return true;
}

export function evaluateBidderForTender(
  tender: Pick<
    TenderRecord,
    'issuer_type' | 'min_certified_trucks' | 'require_un_ngo_standards' | 'cluster_or_sector'
  >,
  bidderTenant: Pick<TenantPublicProfile, 'id' | 'slug' | 'kyc_verified' | 'tenant_type'> | null | undefined,
  bidderTrucks: TruckUnitSummary[],
  attestations?: {
    no_commingling_attested?: boolean;
    deconfliction_ready?: boolean;
  }
): TenderEligibilitySnapshot {
  const activeFleet = (bidderTrucks || []).filter((tr) => !tr.deleted && !tr.archived);
  const certifiedTrucks = activeFleet.filter((tr) => isTruckCertifiedForTender(tr));
  const reeferCertifiedTrucks = activeFleet.filter((tr) =>
    isTruckCertifiedForTender(tr, { requireColdChain: true })
  );
  const borderReadyCount = certifiedTrucks.filter((tr) => {
    if (tr.gcc_cross_border_approved) return true;
    return Boolean(tr.complianceItems?.some((c) => c.key === 'GCC_BORDER_VISA' && c.verified));
  }).length;

  const requiresUnNgo = Boolean(
    tender.require_un_ngo_standards || tender.issuer_type === 'UN_NGO'
  );
  const rawMin = Number(tender.min_certified_trucks ?? (requiresUnNgo ? 5 : 0));
  const minRequired = requiresUnNgo
    ? Math.max(5, Number.isFinite(rawMin) ? Math.round(rawMin) : 5)
    : Math.max(0, Math.min(50, Number.isFinite(rawMin) ? Math.round(rawMin) : 0));

  const meetsFleetMinimum = certifiedTrucks.length >= minRequired;
  const reasons: string[] = [];
  const reasonsAr: string[] = [];

  if (!bidderTenant) {
    reasons.push('Bidder organization is not registered as a verified tenant on Trucker OS.');
    reasonsAr.push('الجهة المقدمة للعطاء غير مسجلة كمنظمة معتمدة في المنصة.');
  }

  if (!meetsFleetMinimum) {
    reasons.push(
      `Minimum ${minRequired} certified fleet trucks required (found ${certifiedTrucks.length} certified out of ${activeFleet.length} active trucks).`
    );
    reasonsAr.push(
      `يتطلب العطاء ما لا يقل عن ${minRequired} شاحنات معتمدة (المتوفر حالياً ${certifiedTrucks.length} معتمدة من أصل ${activeFleet.length} شاحنة نشطة).`
    );
  }

  let meetsUnNgoStandards = true;
  if (requiresUnNgo) {
    if (!bidderTenant || !bidderTenant.kyc_verified) {
      meetsUnNgoStandards = false;
      reasons.push('UN/NGO standards require a KYC-verified registered carrier/3PL organization profile.');
      reasonsAr.push('معايير المنظمات الأممية تتطلب توثيق ملف الشركة (KYC) بشكل معتمد.');
    }
    if (!meetsFleetMinimum) {
      meetsUnNgoStandards = false;
    }
    if (tender.cluster_or_sector === 'COLD_CHAIN_MEDICAL' && reeferCertifiedTrucks.length < 1) {
      meetsUnNgoStandards = false;
      reasons.push(
        'Cold-chain medical UN/NGO tender requires at least 1 calibrated reefer/cold-chain certified truck.'
      );
      reasonsAr.push(
        'مناقصة الإمدادات الطبية تتطلب شاحنة مبردة واحدة على الأقل بمعايرة حرارية معتمدة.'
      );
    }
    if (attestations) {
      if (!attestations.no_commingling_attested) {
        meetsUnNgoStandards = false;
        reasons.push(
          'UN/NGO standards require signed attestation of dedicated humanitarian cargo (no commingling).'
        );
        reasonsAr.push(
          'معايير المنظمات الأممية تتطلب التعهد بعدم خلط الشحنات الإغاثية مع بضائع تجارية.'
        );
      }
      if (!attestations.deconfliction_ready) {
        meetsUnNgoStandards = false;
        reasons.push(
          'UN/NGO standards require humanitarian corridor deconfliction and safety compliance readiness.'
        );
        reasonsAr.push(
          'معايير المنظمات الأممية تتطلب الجاهزية لإجراءات فض الاشتباك والتصاريح الإنسانية والسلامة.'
        );
      }
    }
  }

  const eligible = Boolean(bidderTenant) && meetsFleetMinimum && (!requiresUnNgo || meetsUnNgoStandards);

  return {
    total_fleet_trucks: activeFleet.length,
    certified_trucks_count: certifiedTrucks.length,
    min_required_trucks: minRequired,
    meets_fleet_minimum: meetsFleetMinimum,
    meets_un_ngo_standards: meetsUnNgoStandards,
    eligible,
    reasons,
    reasons_ar: reasonsAr,
    reefer_certified_count: reeferCertifiedTrucks.length,
    border_ready_count: borderReadyCount,
    certified_truck_ids: certifiedTrucks.map((tr) => tr.id),
  };
}

export function computeTenderBidScore(
  tender: Pick<TenderRecord, 'estimated_budget_cents' | 'min_certified_trucks' | 'require_un_ngo_standards' | 'issuer_type'>,
  bid: Pick<
    TenderBidRecord,
    'total_bid_cents' | 'offered_trucks_count' | 'transit_days' | 'no_commingling_attested' | 'deconfliction_ready' | 'eligibility_snapshot'
  >,
  allBids?: Pick<TenderBidRecord, 'total_bid_cents'>[]
): TenderScoreBreakdown {
  const validTotals = (allBids || [])
    .map((b) => b.total_bid_cents)
    .filter((v) => Number.isFinite(v) && v > 0);
  const lowestBid =
    validTotals.length > 0
      ? Math.min(...validTotals, bid.total_bid_cents || Number.MAX_SAFE_INTEGER)
      : bid.total_bid_cents;
  const referencePrice =
    tender.estimated_budget_cents > 0 ? tender.estimated_budget_cents : lowestBid || 1;

  let priceScore = 70;
  if (bid.total_bid_cents > 0) {
    const ratioToBudget = bid.total_bid_cents / Math.max(1, referencePrice);
    if (ratioToBudget <= 0.85) priceScore = 98;
    else if (ratioToBudget <= 1.0) priceScore = Math.round(95 - (ratioToBudget - 0.85) * 80);
    else if (ratioToBudget <= 1.2) priceScore = Math.round(83 - (ratioToBudget - 1.0) * 140);
    else priceScore = Math.max(25, Math.round(55 - (ratioToBudget - 1.2) * 60));
  }

  const snap = bid.eligibility_snapshot;
  const requiredMin = Math.max(1, snap?.min_required_trucks || tender.min_certified_trucks || 5);
  const certCount = snap?.certified_trucks_count ?? 0;
  const fleetRatio = certCount / requiredMin;
  const fleetReadinessScore = snap?.meets_fleet_minimum
    ? Math.min(100, Math.round(75 + Math.min(25, (fleetRatio - 1) * 25 + (bid.offered_trucks_count >= requiredMin ? 10 : 0))))
    : Math.max(10, Math.round(fleetRatio * 50));

  let complianceScore = 50;
  if (snap?.eligible) complianceScore += 25;
  if (snap?.meets_un_ngo_standards) complianceScore += 10;
  if (bid.no_commingling_attested) complianceScore += 8;
  if (bid.deconfliction_ready) complianceScore += 7;
  complianceScore = Math.min(100, Math.max(0, complianceScore));

  const transitDays = Math.max(1, Number(bid.transit_days) || 3);
  const transitScore =
    transitDays <= 2 ? 96 : transitDays <= 4 ? 86 : transitDays <= 7 ? 74 : Math.max(40, 80 - transitDays * 3);

  const weightedTotal = Math.round(
    priceScore * 0.4 +
    fleetReadinessScore * 0.25 +
    complianceScore * 0.2 +
    transitScore * 0.15
  );

  return {
    price_score: Math.min(100, Math.max(0, priceScore)),
    fleet_readiness_score: Math.min(100, Math.max(0, fleetReadinessScore)),
    compliance_score: Math.min(100, Math.max(0, complianceScore)),
    transit_score: Math.min(100, Math.max(0, transitScore)),
    weighted_total: Math.min(100, Math.max(0, weightedTotal)),
    evaluated_at: new Date().toISOString(),
  };
}




