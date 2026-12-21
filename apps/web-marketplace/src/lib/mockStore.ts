import crypto from 'node:crypto';
import {
  DEFAULT_FX_RATES,
  MASTER_GEO_HUBS,
  buildEscrowFundingJournal,
  buildEscrowSettlementJournal,
  buildFuelAdvanceJournal,
  buildManagedBrokerageJournal,
  buildSubscriptionBillingJournal,
  calculateEscrowSplit,
  normalizeShipmentPricingProfile,
  normalizeSlug,
  normalizeTruckPricingProfile,
  type ActivePortalRole,
  type CurrencyCode,
  type CustomsBrokerProfile,
  type CustomsClearanceRecord,
  type DirectTruckRentalRecord,
  type EnterprisePartnerLead,
  type FxRateMap,
  type LinkedOrganization,
  type LogisticsHub,
  type MarketplaceNegotiation,
  type NotificationPreferences,
  type OperationAuditEvent,
  type PostedJournalEntry,
  type ProcurementOrder,
  type ProcurementQuote,
  type ProcurementRequisition,
  type ShipmentBidRecord,
  type ShipmentDocumentRecord,
  type ShipmentSummary,
  type TelemetryPingRecord,
  type TenderBidRecord,
  type TenderRecord,
  type TenantPublicProfile,
  type TenantType,
  type TruckComplianceItem,
  type TruckUnitSummary,
  type TwoFactorMethod,
  type UserSession,
} from '@trucker-os/shared-contracts';
import { hashPasswordScrypt } from './authSecurity';
import { loadEnterpriseState } from './enterprisePersistence';
import {
  loadSqliteSnapshot,
  mapDbCurrency,
  mapDbLocale,
  mapDbRoleToPortalRoles,
  mapDbTenantTypeToPortal,
  mapDbTruckTypeToPortal,
  parseBrandingConfig,
} from './sqlitePersistence';
import {
  listTenantDbConfigs,
  parseTenantHomeConfig,
  toPublicDbRouting,
} from './tenantDbManager';
import { fetchPgPlatformSnapshot } from './pgPlatformBridge';

export function isDemoMockDataEnabled(): boolean {
  // Never auto-seed demo/mock fixtures in production builds or runtime, even if legacy env flags exist.
  if (process.env.NODE_ENV === 'production') {
    return false;
  }
  const explicit = (process.env.TRUCKER_ENABLE_DEMO_MOCK_DATA || '').trim().toLowerCase();
  if (explicit === 'false' || explicit === '0') {
    return false;
  }
  if (explicit === 'true' || explicit === '1' || process.env.TRUCKER_ALLOW_DEMO_SEED === '1') {
    return true;
  }
  try {
    return !loadEnterpriseState().mockDataPurged;
  } catch {
    return false;
  }
}

export interface StoredUser {
  id: string;
  email: string;
  phone: string;
  full_name_ar: string;
  full_name_en: string;
  role: string;
  active_role: ActivePortalRole;
  available_roles: ActivePortalRole[];
  avatar_url: string;
  bio_en: string;
  bio_ar: string;
  company_role_title: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_name_en: string;
  tenant_name_ar: string;
  tenant_type: TenantType;
  linked_organizations: LinkedOrganization[];
  currency: CurrencyCode;
  payout_currency: CurrencyCode;
  locale: 'ar' | 'en';
  whatsapp_verified: boolean;
  two_factor_enabled: boolean;
  two_factor_method: TwoFactorMethod;
  notification_preferences: NotificationPreferences;
  kyc_verified: boolean;
  onboarding_completed: boolean;
  is_active?: boolean;
  broker_profile?: CustomsBrokerProfile;
  password_hash: string;
}

export const SEEDED_SAMPLE_TRUCK_IDS: ReadonlySet<string> = new Set([
  'trk-001',
  'trk-002',
  'trk-003',
  'trk-004',
  'trk-005',
  'trk-006',
]);

export const SEEDED_SAMPLE_SHIPMENT_IDS: ReadonlySet<string> = new Set([
  'shp-001',
  'shp-002',
  'shp-003',
  'shp-004',
  'shp-005',
  'shp-006',
  'shp-007',
]);

export function isSampleDemoTruck(
  truck: { id?: string; isSampleDemo?: boolean } | null | undefined
): boolean {
  if (!truck) return false;
  if (truck.isSampleDemo === true) return true;
  if (truck.isSampleDemo === false) return false;
  return Boolean(truck.id && SEEDED_SAMPLE_TRUCK_IDS.has(truck.id));
}

export function isSampleDemoShipment(
  shipment: { id?: string; isSampleDemo?: boolean } | null | undefined
): boolean {
  if (!shipment) return false;
  if (shipment.isSampleDemo === true) return true;
  if (shipment.isSampleDemo === false) return false;
  return Boolean(shipment.id && SEEDED_SAMPLE_SHIPMENT_IDS.has(shipment.id));
}

export const SEEDED_PLACEHOLDER_TENANT_SLUGS: ReadonlySet<string> = new Set([
  'al-saeed-overland',
  'hadramout-exports',
  'gulf-corridor-logistics',
  'yemen-grain-traders',
]);

export function normalizePlateKey(raw: string): string {
  return (raw || '').trim().toLowerCase().replace(/[\s/_-]+/g, '');
}

export const REGIONAL_HUBS: readonly LogisticsHub[] = MASTER_GEO_HUBS;

export const SEEDED_TENANTS: TenantPublicProfile[] = [
  {
    id: 'ten-alsaeed-01',
    slug: 'al-saeed-overland',
    tenant_type: 'HYBRID',
    name_en: 'Al-Saeed Overland Freight',
    name_ar: 'شركة السعيد للنقل البري واللوجستيات',
    city_en: "Sana'a & Aden",
    city_ar: 'صنعاء وعدن',
    country_iso2: 'YE',
    kyc_verified: true,
    rating: 4.9,
    completed_trips: 842,
    active_trucks_count: 18,
    active_loads_count: 5,
    corridors_en: ["Al Hudaydah ↔ Sana'a", "Aden ↔ Sana'a", 'Al Wadeeah ↔ Riyadh'],
    corridors_ar: ['الحديدة ↔ صنعاء', 'عدن ↔ صنعاء', 'الوديعة ↔ الرياض'],
    description_en:
      'Dual-licensed Yemen & GCC carrier and freight broker operating 12m flatbeds, reefers, and cross-border customs-cleared convoys with milestone escrow.',
    description_ar:
      'شركة نقل ووساطة شحن مرخصة وموثقة تدير أسطول سطحات 12 متر وبرادات مبردة وقوافل عابرة للحدود بنظام الضمان المالي.',
    contact_phone: '+967771223344',
    contact_email: 'dispatch@alsaeed-freight.ye',
    dual_role_enabled: true,
    branding: {
      primary_color: '#d97706',
      accent_color: '#10b981',
      logo_initials: 'AS',
      tagline_en: 'Yemen & GCC Hybrid Fleet + 3PL Brokerage Portal',
      tagline_ar: 'بوابة السعيد الموحدة لإدارة الأسطول والوساطة اللوجستية',
      commercial_reg_id: 'CR-YE-SAN-44109',
    },
  },
  {
    id: 'ten-grain-02',
    slug: 'yemen-grain-traders',
    tenant_type: 'SHIPPER',
    name_en: 'Yemen Grain & Food Traders',
    name_ar: 'المجموعة اليمنية لتجارة الحبوب والغذاء',
    city_en: 'Al Hudaydah',
    city_ar: 'الحديدة',
    country_iso2: 'YE',
    kyc_verified: true,
    rating: 4.8,
    completed_trips: 516,
    active_trucks_count: 0,
    active_loads_count: 11,
    corridors_en: ["Al Hudaydah → Sana'a", 'Aden → Taiz', 'Jeddah → Aden'],
    corridors_ar: ['الحديدة ← صنعاء', 'عدن ← تعز', 'جدة ← عدن'],
    description_en:
      'High-volume staple foods importer contracting verified heavy flatbeds and dry box trailers with pre-funded USD escrow and 40% fuel advances.',
    description_ar:
      'مستورد رئيسي للمواد الغذائية الأساسية يتعاقد مع الناقلين الموثقين بضمان مالي ممول مسبقاً بالدولار وسلف وقود حتى 40%.',
    contact_phone: '+967777889900',
    contact_email: 'logistics@yemengrain.ye',
    dual_role_enabled: false,
    branding: {
      primary_color: '#0284c7',
      accent_color: '#f59e0b',
      logo_initials: 'YG',
      tagline_en: 'Verified Red Sea Bulk Commodity Shipper Desk',
      tagline_ar: 'مكتب شحن الحبوب والمواد الغذائية — البحر الأحمر',
      commercial_reg_id: 'CR-YE-HOD-88210',
    },
  },
  {
    id: 'ten-hadramout-03',
    slug: 'hadramout-exports',
    tenant_type: 'HYBRID',
    name_en: 'Hadramout Cold-Chain & Exports',
    name_ar: 'حضرموت للتصدير وسلاسل التبريد',
    city_en: 'Al Mukalla & Aden',
    city_ar: 'المكلا وعدن',
    country_iso2: 'YE',
    kyc_verified: true,
    rating: 4.9,
    completed_trips: 394,
    active_trucks_count: 9,
    active_loads_count: 4,
    corridors_en: ['Jeddah → Aden Free Zone', 'Al Mukalla ↔ Salalah', 'Aden ↔ Al Wadeeah'],
    corridors_ar: ['جدة ← المنطقة الحرة عدن', 'المكلا ↔ صلالة', 'عدن ↔ منفذ الوديعة'],
    description_en:
      'Temperature-controlled (+2°C to -18°C) pharmaceutical, dairy, and fisheries transport operator with continuous 10-second reefer telemetry.',
    description_ar:
      'مشغّل متخصص في النقل المبرد (+2 إلى -18 درجة مئوية) للأدوية والألبان والأسماك مع تتبع حراري حي كل 10 ثوانٍ.',
    contact_phone: '+967733445566',
    contact_email: 'coldchain@hadramout-exports.ye',
    dual_role_enabled: true,
    branding: {
      primary_color: '#0d9488',
      accent_color: '#38bdf8',
      logo_initials: 'HC',
      tagline_en: 'Pharma & Perishable Cold-Chain Control Portal',
      tagline_ar: 'بوابة سلاسل التبريد والأدوية — حضرموت والخليج',
      commercial_reg_id: 'CR-YE-RIY-31042',
    },
  },
  {
    id: 'ten-gulf-04',
    slug: 'gulf-corridor-logistics',
    tenant_type: 'CARRIER',
    name_en: 'Gulf Corridor Heavy Logistics',
    name_ar: 'لوجستيات الممر الخليجي للنقل الثقيل',
    city_en: 'Riyadh & Al Wadeeah',
    city_ar: 'الرياض ومنفذ الوديعة',
    country_iso2: 'SA',
    kyc_verified: true,
    rating: 4.7,
    completed_trips: 628,
    active_trucks_count: 24,
    active_loads_count: 2,
    corridors_en: ['Riyadh ↔ Al Wadeeah', 'Jeddah ↔ Aden', 'Dubai ↔ Salalah'],
    corridors_ar: ['الرياض ↔ الوديعة', 'جدة ↔ عدن', 'دبي ↔ صلالة'],
    description_en:
      'GCC cross-border curtainside and heavy lowbed fleet specializing in solar equipment, industrial machinery, and bonded customs transit.',
    description_ar:
      'أسطول شاحنات ستارة ولوبد ثقيل عابر لحدود الخليج متخصص في معدات الطاقة الشمسية والآليات الصناعية والعبور الجمركي.',
    contact_phone: '+966501122334',
    contact_email: 'ops@gulfcorridor.sa',
    dual_role_enabled: false,
    branding: {
      primary_color: '#2563eb',
      accent_color: '#f59e0b',
      logo_initials: 'GC',
      tagline_en: 'Cross-Border GCC Heavy Fleet Operations',
      tagline_ar: 'عمليات الأسطول الثقيل العابر لحدود الخليج',
      commercial_reg_id: 'CR-SA-RUH-1010492',
    },
  },
];

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0088;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function buildDefaultComplianceItems(params: {
  gccApproved: boolean;
  hasReefer: boolean;
}): TruckComplianceItem[] {
  return [
    {
      key: 'GCC_BORDER_VISA',
      labelEn: 'All Yemen & GCC Land Border Clearances (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha)',
      labelAr: 'تصاريح العبور لجميع المنافذ البرية (الوديعة، شحن، صرفيت، الطوال، البطحاء)',
      verified: params.gccApproved,
      expiresAt: '2027-06-30',
    },
    {
      key: 'COMMERCIAL_INSPECTION',
      labelEn: 'Heavy Vehicle Technical Inspection',
      labelAr: 'الفحص الفني الدوري للشاحنة والمقطورة',
      verified: true,
      expiresAt: '2027-03-15',
    },
    {
      key: 'CARGO_INSURANCE',
      labelEn: 'Transit Cargo Liability Policy',
      labelAr: 'تأمين البضائع أثناء النقل البري',
      verified: true,
      expiresAt: '2027-01-31',
    },
    {
      key: 'GPS_ELD_ACTIVE',
      labelEn: 'Live GPS / ELD Telemetry Unit',
      labelAr: 'جهاز تتبع GPS وتسجيل ساعات القيادة',
      verified: true,
    },
    ...(params.hasReefer
      ? [
          {
            key: 'REEFER_CALIBRATION' as const,
            labelEn: 'Reefer Thermal Sensor Calibration',
            labelAr: 'معايرة حساسات التبريد للبراد',
            verified: true,
            expiresAt: '2026-12-31',
          },
        ]
      : []),
  ];
}

export interface MockStore {
  users: StoredUser[];
  tenants: TenantPublicProfile[];
  trucks: TruckUnitSummary[];
  shipments: ShipmentSummary[];
  bids: ShipmentBidRecord[];
  rentals: DirectTruckRentalRecord[];
  documents: ShipmentDocumentRecord[];
  auditEvents: OperationAuditEvent[];
  telemetryPings: TelemetryPingRecord[];
  journalEntries: PostedJournalEntry[];
  negotiations: MarketplaceNegotiation[];
  partnerLeads: EnterprisePartnerLead[];
  procurementRequisitions: ProcurementRequisition[];
  procurementQuotes: ProcurementQuote[];
  procurementOrders: ProcurementOrder[];
  tenders: TenderRecord[];
  tenderBids: TenderBidRecord[];
  fxRates: FxRateMap;
  fxUpdatedAt: string;
}

const globalForStore = globalThis as unknown as { __truckerMockStoreV5?: MockStore };

export function getStore(): MockStore {
  if (!globalForStore.__truckerMockStoreV5) {
    const demoEnabled = isDemoMockDataEnabled();
    if (!demoEnabled) {
      globalForStore.__truckerMockStoreV5 = {
        users: [],
        tenants: [],
        trucks: [],
        shipments: [],
        bids: [],
        rentals: [],
        documents: [],
        auditEvents: [],
        telemetryPings: [],
        journalEntries: [],
        negotiations: [],
        partnerLeads: [],
        procurementRequisitions: [],
        procurementQuotes: [],
        procurementOrders: [],
        tenders: [],
        tenderBids: [],
        fxRates: { ...DEFAULT_FX_RATES },
        fxUpdatedAt: new Date().toISOString(),
      };
    } else {
      const now = Date.now();
      const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();
      const minsAgo = (m: number) => new Date(now - m * 60 * 1000).toISOString();

      const shp1Escrow = buildEscrowFundingJournal(145000);
      const shp2Escrow = buildEscrowFundingJournal(380000);

      // Seed Stream 1 (GL 4040): Active tenant SaaS & White-Label subscriptions
      const subAlSaeedJournal = buildSubscriptionBillingJournal({
        amountCents: 143_040,
        tenantSlug: 'al-saeed-overland',
        tierNameEn: 'Fleet Pro / 3PL Hybrid',
        tierNameAr: 'باقة الأساطيل المتقدمة و3PL المزدوج',
        billingCycle: 'ANNUAL',
        invoiceNumber: 'SUB-2026-1001',
      });
      const subHadramoutJournal = buildSubscriptionBillingJournal({
        amountCents: 449_100,
        tenantSlug: 'hadramout-exports',
        tierNameEn: 'White-Label Sovereign {slug}.trucker-ye.online',
        tierNameAr: 'باقة الهوية الخاصة السيادية',
        billingCycle: 'ANNUAL',
        invoiceNumber: 'SUB-2026-1003',
      });

      // Seed Stream 2 (GL 4020) + Stream 4 (GL 4030 QuickPay & GL 1150 Fuel Advance)
      const completedMarketplaceEscrow = buildEscrowFundingJournal(280_000);
      const completedMarketplaceFuelAdv = buildFuelAdvanceJournal(84_000); // 30% fuel advance (under 40% cap)
      const completedMarketplaceSplit = calculateEscrowSplit({
        grossAmountCents: 280_000,
        platformCommissionBps: 250, // Fleet Pro discounted 2.50% take-rate
        fuelAdvanceCents: 84_000,
        quickpayElected: true,
        quickpayFeeBps: 175, // Fleet Pro discounted 1.75% 48h QuickPay fee
      });
      const completedMarketplaceSettle = buildEscrowSettlementJournal(completedMarketplaceSplit);

      // Active fuel advance receivable on in-transit shipment shp-002 (GL 1150 active balance)
      const activeFuelAdvanceJournal = buildFuelAdvanceJournal(114_000); // 30% of $3,800

      // Seed Stream 3 (GL 4010 Gross Brokerage Revenue & GL 5010 Carrier Linehaul Cost = 14.5% spread)
      const managedBrokerageEscrow = buildEscrowFundingJournal(620_000);
      const managedBrokerageJournal = buildManagedBrokerageJournal({
        shipperGrossCents: 620_000, // $6,200 shipper bill rate
        carrierBuyRateCents: 530_100, // $5,301 carrier buy rate -> $899 (14.50%) net brokerage spread
        shipmentRef: 'TRK-BRK-2026-0882',
      });

      globalForStore.__truckerMockStoreV5 = {
      users: [
        {
          id: 'usr-hybrid-001',
          email: 'ops@alsaeed-freight.ye',
          phone: '+967771223344',
          full_name_ar: 'أحمد السعيد',
          full_name_en: 'Ahmed Al-Saeed',
          role: 'BROKER_AGENT',
          active_role: 'CARRIER',
          available_roles: ['CARRIER', 'SHIPPER', 'BROKER'],
          avatar_url: '',
          bio_en: 'Managing Director at Al-Saeed Overland Freight — Hybrid Yemen/GCC Fleet & 3PL.',
          bio_ar: 'المدير التنفيذي لشركة السعيد للنقل البري والوساطة اللوجستية.',
          company_role_title: 'Managing Director (HYBRID 3PL)',
          tenant_id: 'ten-alsaeed-01',
          tenant_slug: 'al-saeed-overland',
          tenant_name_en: 'Al-Saeed Overland Freight',
          tenant_name_ar: 'شركة السعيد للنقل البري واللوجستيات',
          tenant_type: 'HYBRID',
          linked_organizations: [
            {
              tenant_id: 'ten-alsaeed-01',
              slug: 'al-saeed-overland',
              name_en: 'Al-Saeed Overland Freight',
              name_ar: 'شركة السعيد للنقل البري واللوجستيات',
              tenant_type: 'HYBRID',
              roles: ['CARRIER', 'SHIPPER', 'BROKER'],
            },
          ],
          currency: 'USD',
          payout_currency: 'USD',
          locale: 'ar',
          whatsapp_verified: true,
          two_factor_enabled: false,
          two_factor_method: 'WHATSAPP_OTP',
          notification_preferences: { in_app: true, whatsapp: true, email: true },
          kyc_verified: true,
          onboarding_completed: true,
          password_hash: hashPasswordScrypt('Trucker2026!'),
        },
        {
          id: 'usr-shipper-002',
          email: 'logistics@yemengrain.ye',
          phone: '+967777889900',
          full_name_ar: 'خالد الشرعبي',
          full_name_en: 'Khaled Al-Sharabi',
          role: 'SHIPPER_ADMIN',
          active_role: 'SHIPPER',
          available_roles: ['SHIPPER'],
          avatar_url: '',
          bio_en: 'Procurement & Freight Dispatch Lead — Yemen Grain & Food Traders.',
          bio_ar: 'مسؤول المشتريات والشحن — المجموعة اليمنية لتجارة الحبوب.',
          company_role_title: 'Logistics Manager',
          tenant_id: 'ten-grain-02',
          tenant_slug: 'yemen-grain-traders',
          tenant_name_en: 'Yemen Grain & Food Traders',
          tenant_name_ar: 'المجموعة اليمنية لتجارة الحبوب والغذاء',
          tenant_type: 'SHIPPER',
          linked_organizations: [
            {
              tenant_id: 'ten-grain-02',
              slug: 'yemen-grain-traders',
              name_en: 'Yemen Grain & Food Traders',
              name_ar: 'المجموعة اليمنية لتجارة الحبوب والغذاء',
              tenant_type: 'SHIPPER',
              roles: ['SHIPPER'],
            },
          ],
          currency: 'SAR',
          payout_currency: 'USD',
          locale: 'ar',
          whatsapp_verified: true,
          two_factor_enabled: false,
          two_factor_method: 'WHATSAPP_OTP',
          notification_preferences: { in_app: true, whatsapp: true, email: true },
          kyc_verified: true,
          onboarding_completed: true,
          password_hash: hashPasswordScrypt('Shipper2026!'),
        },
        {
          id: 'usr-admin-003',
          email: 'admin@trucker-ye.online',
          phone: (process.env.SUPPORT_PHONE || '+967736735733').trim(),
          full_name_ar: 'إدارة منصة تراكر أُو إس',
          full_name_en: 'Trucker OS Platform Admin',
          role: 'SUPER_ADMIN',
          active_role: 'ADMIN',
          available_roles: ['ADMIN', 'SHIPPER', 'CARRIER'],
          avatar_url: '',
          bio_en: 'Super Admin & Treasury Operations Desk — trucker-ye.online.',
          bio_ar: 'الإدارة العليا ومكتب عمليات الخزينة والضمان المالي.',
          company_role_title: 'Platform Super Admin',
          tenant_id: 'ten-platform-00',
          tenant_slug: 'al-saeed-overland',
          tenant_name_en: 'Trucker OS Platform',
          tenant_name_ar: 'منصة تراكر أُو إس',
          tenant_type: 'PLATFORM',
          linked_organizations: [
            {
              tenant_id: 'ten-platform-00',
              slug: 'al-saeed-overland',
              name_en: 'Trucker OS Platform',
              name_ar: 'منصة تراكر أُو إس',
              tenant_type: 'PLATFORM',
              roles: ['ADMIN', 'SHIPPER', 'CARRIER'],
            },
          ],
          currency: 'USD',
          payout_currency: 'USD',
          locale: 'en',
          whatsapp_verified: true,
          two_factor_enabled: false,
          two_factor_method: 'WHATSAPP_OTP',
          notification_preferences: { in_app: true, whatsapp: true, email: true },
          kyc_verified: true,
          onboarding_completed: true,
          password_hash: hashPasswordScrypt('Admin2026!'),
        },
        {
          id: 'usr-platops-004',
          email: 'platform-ops@trucker-ye.online',
          phone: '+967777100255',
          full_name_ar: 'سارة المقطري — عمليات المنصة',
          full_name_en: 'Sara Al-Maqtari (Platform Ops)',
          role: 'PLATFORM_OPS',
          active_role: 'ADMIN',
          available_roles: ['ADMIN'],
          avatar_url: '',
          bio_en: 'Platform Trust, KYB Verification & Dispute Moderation Lead — trucker-ye.online.',
          bio_ar: 'مسؤولة التوثيق ومكافحة الاحتيال ومراقبة جودة الممرات — تراكر أُو إس.',
          company_role_title: 'Platform Operations & Trust Lead',
          tenant_id: 'ten-platform-00',
          tenant_slug: 'al-saeed-overland',
          tenant_name_en: 'Trucker OS Trust & Safety',
          tenant_name_ar: 'عمليات وثقة منصة تراكر أُو إس',
          tenant_type: 'PLATFORM',
          linked_organizations: [
            {
              tenant_id: 'ten-platform-00',
              slug: 'al-saeed-overland',
              name_en: 'Trucker OS Trust & Safety',
              name_ar: 'عمليات وثقة منصة تراكر أُو إس',
              tenant_type: 'PLATFORM',
              roles: ['ADMIN'],
            },
          ],
          currency: 'USD',
          payout_currency: 'USD',
          locale: 'en',
          whatsapp_verified: true,
          two_factor_enabled: false,
          two_factor_method: 'WHATSAPP_OTP',
          notification_preferences: { in_app: true, whatsapp: true, email: true },
          kyc_verified: true,
          onboarding_completed: true,
          password_hash: hashPasswordScrypt('PlatformOps2026!'),
        },
      ],
      tenants: [...SEEDED_TENANTS],
      trucks: [
        {
          id: 'trk-001',
          slug: normalizeSlug('YE-SAN-41092'),
          plate: 'YE-SAN-41092',
          model: 'Mercedes Actros 3340',
          type: 'FLATBED_12M',
          driver: 'صالح الحداد (+967771223344)',
          license: 'YE-HVY-8821',
          rate: 42000,
          perKmRateCents: 225,
          payloadKg: 30000,
          status: 'AVAILABLE_NOW',
          city_en: "Sana'a",
          city_ar: 'صنعاء',
          corridorLabelEn: "Al Hudaydah ↔ Sana'a ↔ Aden",
          corridorLabelAr: 'الحديدة ↔ صنعاء ↔ عدن',
          carrier_slug: 'al-saeed-overland',
          carrier_name_en: 'Al-Saeed Overland Freight',
          carrier_name_ar: 'شركة السعيد للنقل البري واللوجستيات',
          gcc_cross_border_approved: true,
          has_reefer_unit: false,
          imageUrl: '/images/hero_yemen_gcc_corridor.jpg',
          latitude: 15.3694,
          longitude: 44.191,
        },
        {
          id: 'trk-002',
          slug: normalizeSlug('YE-ADE-88214'),
          plate: 'YE-ADE-88214',
          model: 'Volvo FH16 540 Reefer',
          type: 'REEFER_53',
          driver: 'ماجد باوزير (+967733445566)',
          license: 'YE-HVY-4410',
          rate: 55000,
          perKmRateCents: 310,
          payloadKg: 26000,
          status: 'AVAILABLE_NOW',
          city_en: 'Aden Port',
          city_ar: 'ميناء عدن',
          corridorLabelEn: 'Aden Free Zone ↔ Jeddah',
          corridorLabelAr: 'المنطقة الحرة عدن ↔ جدة',
          carrier_slug: 'hadramout-exports',
          carrier_name_en: 'Hadramout Cold-Chain & Exports',
          carrier_name_ar: 'حضرموت للتصدير وسلاسل التبريد',
          gcc_cross_border_approved: true,
          has_reefer_unit: true,
          imageUrl: '/images/media_reefer_cold_chain.jpg',
          latitude: 12.7855,
          longitude: 45.0187,
        },
        {
          id: 'trk-003',
          slug: normalizeSlug('SA-RYD-7741'),
          plate: 'SA-RYD-7741',
          model: 'Scania R450 Highline',
          type: 'CURTAINSIDE',
          driver: 'فهد القحطاني (+966501122334)',
          license: 'SA-GCC-9912',
          rate: 48000,
          perKmRateCents: 260,
          payloadKg: 28500,
          status: 'AVAILABLE_SOON',
          city_en: 'Al-Wadeeah / Dammam',
          city_ar: 'منفذ الوديعة / الدمام',
          corridorLabelEn: 'Dammam ↔ Al-Batha ↔ Riyadh ↔ Al-Wadeeah ↔ Marib',
          corridorLabelAr: 'الدمام ↔ البطحاء ↔ الرياض ↔ الوديعة ↔ مأرب',
          carrier_slug: 'gulf-corridor-logistics',
          carrier_name_en: 'Gulf Corridor Heavy Logistics',
          carrier_name_ar: 'لوجستيات الممر الخليجي للنقل الثقيل',
          gcc_cross_border_approved: true,
          has_reefer_unit: false,
          imageUrl: '/images/media_border_customs_crossdock.jpg',
          latitude: 16.9522,
          longitude: 47.0689,
        },
        {
          id: 'trk-004',
          slug: normalizeSlug('YE-HOD-30518'),
          plate: 'YE-HOD-30518',
          model: 'MAN TGS 33.440 Container Chassis',
          type: 'CONTAINER_CHASSIS_40FT',
          driver: 'علي الشامي (+967772901122)',
          license: 'YE-HVY-5520',
          rate: 46000,
          perKmRateCents: 245,
          payloadKg: 34000,
          status: 'AVAILABLE_NOW',
          city_en: 'Al Hudaydah / Mocha',
          city_ar: 'الحديدة / المخا',
          corridorLabelEn: "Al Hudaydah & Mocha Ports ↔ Sana'a, Taiz & Al-Tuwal",
          corridorLabelAr: 'ميناء الحديدة والمخا ↔ صنعاء وتعز والطوال',
          carrier_slug: 'al-saeed-overland',
          carrier_name_en: 'Al-Saeed Overland Freight',
          carrier_name_ar: 'شركة السعيد للنقل البري واللوجستيات',
          gcc_cross_border_approved: false,
          has_reefer_unit: false,
          imageUrl: '/images/media_aden_port_terminal.jpg',
          latitude: 14.798,
          longitude: 42.9545,
        },
        {
          id: 'trk-005',
          slug: normalizeSlug('OM-SLL-6129'),
          plate: 'OM-SLL-6129',
          model: 'Volvo FMX 500 Heavy Lowbed',
          type: 'LOWBED_HEAVY',
          driver: 'سالم الكثيري (+96891234567)',
          license: 'OM-GCC-3104',
          rate: 69000,
          perKmRateCents: 410,
          payloadKg: 55000,
          status: 'AVAILABLE_NOW',
          city_en: 'Salalah / Shahn & Sarfait',
          city_ar: 'صلالة / شحن وصرفيت',
          corridorLabelEn: 'Jebel Ali ↔ Salalah ↔ Shahn & Sarfait ↔ Al Mukalla',
          corridorLabelAr: 'جبل علي ↔ صلالة ↔ شحن وصرفيت ↔ المكلا',
          carrier_slug: 'gulf-corridor-logistics',
          carrier_name_en: 'Gulf Corridor Heavy Logistics',
          carrier_name_ar: 'لوجستيات الممر الخليجي للنقل الثقيل',
          gcc_cross_border_approved: true,
          has_reefer_unit: false,
          imageUrl: '/images/hero_yemen_gcc_corridor.jpg',
          latitude: 17.7751,
          longitude: 52.4956,
        },
        {
          id: 'trk-006',
          slug: normalizeSlug('YE-MAR-21904'),
          plate: 'YE-MAR-21904',
          model: 'Mercedes Arocs 4145 Fuel Tanker',
          type: 'FUEL_TANKER',
          driver: 'حسين المرادي (+967711884422)',
          license: 'YE-ADR-7102',
          rate: 52000,
          perKmRateCents: 320,
          payloadKg: 32000,
          status: 'EN_ROUTE_LOADED',
          city_en: 'Marib',
          city_ar: 'مأرب',
          corridorLabelEn: 'Marib ↔ Aden & Al Mukalla',
          corridorLabelAr: 'مأرب ↔ عدن والمكلا',
          carrier_slug: 'al-saeed-overland',
          carrier_name_en: 'Al-Saeed Overland Freight',
          carrier_name_ar: 'شركة السعيد للنقل البري واللوجستيات',
          gcc_cross_border_approved: false,
          has_reefer_unit: false,
          trailerSpec: '36,000L Insulated ADR Tanker',
          complianceItems: buildDefaultComplianceItems({ gccApproved: false, hasReefer: false }),
          lastPingAt: minsAgo(4),
          imageUrl: '/images/media_border_customs_crossdock.jpg',
          latitude: 15.4542,
          longitude: 45.3269,
        },
      ].map((tr) => ({
        ...tr,
        isSampleDemo: true,
        trailerSpec:
          tr.trailerSpec ||
          (tr.has_reefer_unit
            ? '53ft ThermoKing Tri-Axle Reefer'
            : tr.type === 'LOWBED_HEAVY'
              ? '4-Axle Hydraulic Heavy Lowbed'
              : '12m Tri-Axle Reinforced Trailer'),
        complianceItems:
          tr.complianceItems ||
          buildDefaultComplianceItems({
            gccApproved: Boolean(tr.gcc_cross_border_approved),
            hasReefer: Boolean(tr.has_reefer_unit),
          }),
        lastPingAt: tr.lastPingAt || minsAgo(3),
      })),
      shipments: [
        {
          id: 'shp-001',
          slug: normalizeSlug('TRK-YE-2026-1001'),
          isSampleDemo: true,
          ref: 'TRK-YE-2026-1001',
          trackingToken: 'TRK-YE-2026-1001',
          bookingMode: 'PUBLIC_BID',
          titleEn: '24 Pallets Wheat Flour & Sugar',
          titleAr: '24 طبلية دقيق قمح وسكر',
          route: "Al Hudaydah Port -> Sana'a Industrial Zone",
          routeAr: 'ميناء الحديدة ← المنطقة الصناعية صنعاء',
          originHubCode: 'YE-HOD',
          destinationHubCode: 'YE-SAH',
          cargoWeightKg: 24000,
          requiredTruckType: 'FLATBED_12M',
          commodityCategory: 'FOOD_STAPLES',
          urgency: 'URGENT',
          distanceKm: 230,
          pickupWindowEn: 'Today 16:00 AST',
          pickupWindowAr: 'اليوم 4:00 مساءً',
          bids: 2,
          status: 'BIDDING',
          rate: 145000,
          escrowStatus: 'FUNDED',
          shipperSlug: 'yemen-grain-traders',
          shipperNameEn: 'Yemen Grain & Food Traders',
          shipperNameAr: 'المجموعة اليمنية لتجارة الحبوب والغذاء',
          contactPhone: '+967777889900',
          skuItems: [
            {
              skuCode: 'FLR-50KG-01',
              descriptionEn: 'Fortified Wheat Flour (50kg sacks)',
              descriptionAr: 'دقيق قمح مدعم (أكياس 50 كجم)',
              quantity: 16,
              uom: 'PALLET',
              weightKg: 16000,
            },
            {
              skuCode: 'SGR-50KG-02',
              descriptionEn: 'Refined White Sugar',
              descriptionAr: 'سكر أبيض مكرر',
              quantity: 8,
              uom: 'PALLET',
              weightKg: 8000,
            },
          ],
          requiresTempControl: false,
          targetTempCelsius: null,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'ON_TIME',
          imageUrl: '/images/media_aden_port_terminal.jpg',
        },
        {
          id: 'shp-002',
          slug: normalizeSlug('TRK-GCC-2026-1002'),
          isSampleDemo: true,
          ref: 'TRK-GCC-2026-1002',
          trackingToken: 'TRK-GCC-2026-1002',
          bookingMode: 'MANAGED_RATE',
          titleEn: 'Chilled Pharmaceuticals (+4°C)',
          titleAr: 'أدوية ومستلزمات طبية مبردة (+4°C)',
          route: 'Jeddah Seaport -> Aden Free Zone',
          routeAr: 'ميناء جدة ← المنطقة الحرة عدن',
          originHubCode: 'SA-JED',
          destinationHubCode: 'YE-ADE',
          cargoWeightKg: 18500,
          requiredTruckType: 'REEFER_53',
          commodityCategory: 'PHARMA_COLD_CHAIN',
          urgency: 'CRITICAL',
          distanceKm: 1380,
          pickupWindowEn: 'Dispatched & En Route',
          pickupWindowAr: 'تم التحميل وفي الطريق',
          bids: 1,
          status: 'IN_TRANSIT',
          rate: 380000,
          escrowStatus: 'FUNDED',
          shipperSlug: 'hadramout-exports',
          shipperNameEn: 'Hadramout Cold-Chain & Exports',
          shipperNameAr: 'حضرموت للتصدير وسلاسل التبريد',
          assignedTruckId: 'trk-002',
          assignedTruckPlate: 'YE-ADE-88214',
          assignedCarrierSlug: 'al-saeed-overland',
          assignedCarrierNameEn: 'Al-Saeed Overland Freight',
          assignedCarrierNameAr: 'شركة السعيد للنقل البري واللوجستيات',
          driverName: 'ماجد باوزير (+967733445566)',
          contactPhone: '+967733445566',
          skuItems: [
            {
              skuCode: 'PHR-VAC-4C',
              descriptionEn: 'Temperature-Controlled Medical Cartons (+4°C)',
              descriptionAr: 'كرتونات أدوية ومستلزمات مبردة (+4°C)',
              quantity: 320,
              uom: 'CARTON',
              weightKg: 18500,
            },
          ],
          requiresTempControl: true,
          targetTempCelsius: 4.0,
          deliveryConfirmedByShipper: false,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'ON_TIME',
          imageUrl: '/images/media_reefer_cold_chain.jpg',
        },
        {
          id: 'shp-003',
          slug: normalizeSlug('TRK-GCC-2026-1003'),
          isSampleDemo: true,
          ref: 'TRK-GCC-2026-1003',
          trackingToken: 'TRK-GCC-2026-1003',
          bookingMode: 'PUBLIC_BID',
          titleEn: '18 Solar Inverters & Lithium Battery Racks',
          titleAr: '18 عاكس طاقة شمسية وبطاريات ليثيوم',
          route: 'Riyadh Dry Port -> Al Wadeeah -> Marib',
          routeAr: 'الميناء الجاف بالرياض ← منفذ الوديعة ← مأرب',
          originHubCode: 'SA-RUH',
          destinationHubCode: 'YE-MAR',
          cargoWeightKg: 16200,
          requiredTruckType: 'CURTAINSIDE',
          commodityCategory: 'SOLAR_ENERGY',
          urgency: 'URGENT',
          distanceKm: 1120,
          pickupWindowEn: 'Tomorrow 08:00 AST',
          pickupWindowAr: 'غداً 8:00 صباحاً',
          bids: 2,
          status: 'BIDDING',
          rate: 295000,
          escrowStatus: 'PENDING_FUNDING',
          shipperSlug: 'al-saeed-overland',
          shipperNameEn: 'Al-Saeed Overland Freight',
          shipperNameAr: 'شركة السعيد للنقل البري واللوجستيات',
          contactPhone: '+967771223344',
          skuItems: [
            {
              skuCode: 'SOL-INV-50KW',
              descriptionEn: 'Hybrid Industrial Solar Inverters',
              descriptionAr: 'عواكس طاقة شمسية صناعية هجينة',
              quantity: 18,
              uom: 'PALLET',
              weightKg: 16200,
            },
          ],
          requiresTempControl: false,
          targetTempCelsius: null,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'WEATHER_TRAFFIC_RISK',
          imageUrl: '/images/media_border_customs_crossdock.jpg',
        },
        {
          id: 'shp-004',
          slug: normalizeSlug('TRK-YE-2026-1004'),
          isSampleDemo: true,
          ref: 'TRK-YE-2026-1004',
          trackingToken: 'TRK-YE-2026-1004',
          bookingMode: 'MANAGED_RATE',
          titleEn: '40ft High-Cube Commercial Electronics Container',
          titleAr: 'حاوية 40 قدم أجهزة ومعدات تجارية',
          route: 'Aden Port Terminal -> Taiz Industrial Hub',
          routeAr: 'محطة ميناء عدن ← المنطقة الصناعية تعز',
          originHubCode: 'YE-ADE',
          destinationHubCode: 'YE-TAI',
          cargoWeightKg: 27400,
          requiredTruckType: 'CONTAINER_CHASSIS_40FT',
          commodityCategory: 'CONTAINERIZED_RETAIL',
          urgency: 'STANDARD',
          distanceKm: 185,
          pickupWindowEn: 'Next 24 Hours',
          pickupWindowAr: 'خلال 24 ساعة',
          bids: 1,
          status: 'PUBLISHED',
          rate: 128000,
          escrowStatus: 'PENDING_FUNDING',
          shipperSlug: 'yemen-grain-traders',
          shipperNameEn: 'Yemen Grain & Food Traders',
          shipperNameAr: 'المجموعة اليمنية لتجارة الحبوب والغذاء',
          contactPhone: '+967777889900',
          skuItems: [
            {
              skuCode: 'CNT-40HC-04',
              descriptionEn: 'Sealed 40ft High-Cube Electronics Container',
              descriptionAr: 'حاوية 40 قدم مختومة أجهزة تجارية',
              quantity: 1,
              uom: 'CONTAINER_40FT',
              weightKg: 27400,
            },
          ],
          requiresTempControl: false,
          targetTempCelsius: null,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'ON_TIME',
          imageUrl: '/images/media_aden_port_terminal.jpg',
        },
        {
          id: 'shp-005',
          slug: normalizeSlug('TRK-GCC-2026-1005'),
          isSampleDemo: true,
          ref: 'TRK-GCC-2026-1005',
          trackingToken: 'TRK-GCC-2026-1005',
          bookingMode: 'PUBLIC_BID',
          titleEn: 'Heavy Excavator & Construction Transformers',
          titleAr: 'حفار ثقيل ومحولات كهربائية إنشائية',
          route: 'Salalah Port -> Shahn Border -> Al Mukalla',
          routeAr: 'ميناء صلالة ← منفذ شحن ← المكلا',
          originHubCode: 'OM-SLL',
          destinationHubCode: 'YE-RIY',
          cargoWeightKg: 42000,
          requiredTruckType: 'LOWBED_HEAVY',
          commodityCategory: 'HEAVY_MACHINERY',
          urgency: 'STANDARD',
          distanceKm: 640,
          pickupWindowEn: 'Within 48 Hours',
          pickupWindowAr: 'خلال 48 ساعة',
          bids: 1,
          status: 'PUBLISHED',
          rate: 440000,
          escrowStatus: 'PENDING_FUNDING',
          shipperSlug: 'hadramout-exports',
          shipperNameEn: 'Hadramout Cold-Chain & Exports',
          shipperNameAr: 'حضرموت للتصدير وسلاسل التبريد',
          contactPhone: '+967733445566',
          skuItems: [
            {
              skuCode: 'EQP-EXC-320',
              descriptionEn: 'CAT 320D Hydraulic Excavator + 2 Transformers',
              descriptionAr: 'حفار هيدروليكي كاتربيلر + محولان كهربائيان',
              quantity: 3,
              uom: 'UNIT',
              weightKg: 42000,
            },
          ],
          requiresTempControl: false,
          targetTempCelsius: null,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'ON_TIME',
          imageUrl: '/images/hero_yemen_gcc_corridor.jpg',
        },
        {
          id: 'shp-006',
          slug: normalizeSlug('TRK-NGO-2026-1006'),
          isSampleDemo: true,
          ref: 'TRK-NGO-2026-1006',
          trackingToken: 'TRK-NGO-2026-1006',
          bookingMode: 'PUBLIC_BID',
          titleEn: 'UN / NGO FSAC Food & WASH Emergency Convoy (0% Aid Fee)',
          titleAr: 'قافلة إغاثة إنسانية للأمن الغذائي والمياه (عمولة إغاثة 0%)',
          route: 'Mocha Port -> Taiz & Ibb Humanitarian Hubs',
          routeAr: 'ميناء المخا ← مراكز الإغاثة في تعز وإب',
          originHubCode: 'YE-MOK',
          destinationHubCode: 'YE-TAI',
          cargoWeightKg: 26000,
          requiredTruckType: 'FLATBED_12M',
          commodityCategory: 'HUMANITARIAN_RELIEF',
          urgency: 'CRITICAL',
          distanceKm: 195,
          pickupWindowEn: 'Priority Humanitarian Dispatch',
          pickupWindowAr: 'إرسال إنساني عاجل',
          bids: 3,
          status: 'BIDDING',
          rate: 165000,
          escrowStatus: 'FUNDED',
          shipperSlug: 'yemen-grain-traders',
          shipperNameEn: 'UN / NGO Humanitarian Logistics Desk',
          shipperNameAr: 'مكتب الإغاثة الإنسانية للمنظمات الأممية',
          contactPhone: '+967777889900',
          skuItems: [
            {
              skuCode: 'NGO-FSAC-KIT',
              descriptionEn: 'FSAC Emergency Food Baskets & WASH Hygiene Kits (Duty Exempt)',
              descriptionAr: 'سلال أمن غذائي FSAC ومستلزمات مياه وإصحاح (معفاة جمركياً)',
              quantity: 28,
              uom: 'PALLET',
              weightKg: 26000,
            },
          ],
          requiresTempControl: false,
          targetTempCelsius: null,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'ON_TIME',
          imageUrl: '/images/media_aden_port_terminal.jpg',
        },
        {
          id: 'shp-007',
          slug: normalizeSlug('TRK-CUS-2026-1007'),
          isSampleDemo: true,
          ref: 'TRK-CUS-2026-1007',
          trackingToken: 'TRK-CUS-2026-1007',
          bookingMode: 'MANAGED_RATE',
          titleEn: 'Bonded Customs Door-to-Door Industrial & Medical Equipment (ACD + HS Cleared)',
          titleAr: 'شحنة جمركية مؤمّنة من الباب إلى الباب لمعدات صناعية وطبية (تخليص ACD و HS)',
          route: 'Jebel Ali Port -> Al-Batha -> Dammam / Sarfait -> Al Mukalla',
          routeAr: 'ميناء جبل علي ← البطحاء ← الدمام / صرفيت ← المكلا',
          originHubCode: 'AE-DXB',
          destinationHubCode: 'YE-RIY',
          cargoWeightKg: 21500,
          requiredTruckType: 'CURTAINSIDE',
          commodityCategory: 'BONDED_CUSTOMS_DOOR_TO_DOOR',
          urgency: 'URGENT',
          distanceKm: 1580,
          pickupWindowEn: 'Cleared at Customs Gate',
          pickupWindowAr: 'جاهز بعد التخليص الجمركي',
          bids: 2,
          status: 'PUBLISHED',
          rate: 485000,
          escrowStatus: 'FUNDED',
          shipperSlug: 'al-saeed-overland',
          shipperNameEn: 'Al-Saeed 3PL & Licensed Customs Brokerage',
          shipperNameAr: 'السعيد لخدمات 3PL والتخليص الجمركي المرخص',
          contactPhone: '+967771223344',
          skuItems: [
            {
              skuCode: 'CUS-BND-8504',
              descriptionEn: 'HS 8504 Bonded Industrial Inverters & Hospital Backup Systems (ACD Pre-Cleared)',
              descriptionAr: 'معدات طاقة صناعية وطبية مؤمّنة جمركياً (رمز HS 8504 وإقرار ACD)',
              quantity: 22,
              uom: 'PALLET',
              weightKg: 21500,
            },
          ],
          requiresTempControl: false,
          targetTempCelsius: null,
          fuelAdvanceCents: 0,
          quickpayElected: false,
          telemetryHealth: 'ON_TIME',
          imageUrl: '/images/media_border_customs_crossdock.jpg',
        },
      ],
      bids: [
        {
          id: 'bid-101',
          shipmentId: 'shp-001',
          carrierSlug: 'al-saeed-overland',
          carrierNameEn: 'Al-Saeed Overland Freight',
          carrierNameAr: 'شركة السعيد للنقل البري واللوجستيات',
          truckId: 'trk-001',
          truckPlate: 'YE-SAN-41092',
          offeredRateCents: 142000,
          transitHoursEstimate: 7,
          notes: 'Actros 12m flatbed staged 15 min from Al Hudaydah port gate with tarps & chains.',
          status: 'SUBMITTED',
          createdAt: hoursAgo(3),
          updatedAt: hoursAgo(3),
        },
        {
          id: 'bid-102',
          shipmentId: 'shp-001',
          carrierSlug: 'gulf-corridor-logistics',
          carrierNameEn: 'Gulf Corridor Heavy Logistics',
          carrierNameAr: 'لوجستيات الممر الخليجي للنقل الثقيل',
          truckId: 'trk-003',
          truckPlate: 'SA-RYD-7741',
          offeredRateCents: 148500,
          transitHoursEstimate: 8,
          notes: 'Curtainside unit available with full transit cargo insurance.',
          status: 'SUBMITTED',
          createdAt: hoursAgo(2),
          updatedAt: hoursAgo(2),
        },
        {
          id: 'bid-103',
          shipmentId: 'shp-003',
          carrierSlug: 'gulf-corridor-logistics',
          carrierNameEn: 'Gulf Corridor Heavy Logistics',
          carrierNameAr: 'لوجستيات الممر الخليجي للنقل الثقيل',
          truckId: 'trk-003',
          truckPlate: 'SA-RYD-7741',
          offeredRateCents: 289000,
          transitHoursEstimate: 30,
          notes: 'GCC-approved Scania R450 ready at Riyadh Dry Port with customs manifest.',
          status: 'SUBMITTED',
          createdAt: hoursAgo(5),
          updatedAt: hoursAgo(5),
        },
      ],
      rentals: [
        {
          id: 'rnt-201',
          referenceCode: 'RNT-2026-201',
          truckId: 'trk-001',
          truckPlate: 'YE-SAN-41092',
          truckModel: 'Mercedes Actros 3340',
          carrierSlug: 'al-saeed-overland',
          carrierNameEn: 'Al-Saeed Overland Freight',
          carrierNameAr: 'شركة السعيد للنقل البري واللوجستيات',
          shipperSlug: 'yemen-grain-traders',
          shipperNameEn: 'Yemen Grain & Food Traders',
          shipperNameAr: 'المجموعة اليمنية لتجارة الحبوب والغذاء',
          originHubCode: 'YE-ADE',
          destinationHubCode: 'YE-SAH',
          days: 3,
          dailyRateCents: 42000,
          totalRateCents: 126000,
          status: 'PENDING_CARRIER',
          notes: 'Dedicated 3-day flatbed charter for grain warehouse replenishment Aden -> Sanaa.',
          createdAt: hoursAgo(1.5),
          updatedAt: hoursAgo(1.5),
        },
      ],
      documents: [
        {
          id: 'doc-seed-001',
          shipmentId: 'shp-002',
          category: 'EBOL',
          fileName: 'Jeddah-Aden-Pharma-eBOL-1002.jpg',
          fileUrl: '/images/media_reefer_cold_chain.jpg',
          mimeType: 'image/jpeg',
          notes: 'Signed customs manifest & reefer temperature calibration certificate (+4.0°C).',
          uploadedByName: 'Ahmed Al-Saeed',
          uploadedByRole: 'CARRIER',
          uploadedAt: hoursAgo(14),
        },
        {
          id: 'doc-seed-002',
          shipmentId: 'shp-002',
          category: 'SEAL_PHOTO',
          fileName: 'Container-Seal-YE-ADE-88214.jpg',
          fileUrl: '/images/media_border_customs_crossdock.jpg',
          mimeType: 'image/jpeg',
          notes: 'High-security bolt seal #SL-99412 verified at Jeddah departure gate.',
          uploadedByName: 'Majed Bawazir',
          uploadedByRole: 'DRIVER',
          uploadedAt: hoursAgo(13.5),
        },
      ],
      auditEvents: [
        {
          id: 'aud-001',
          shipmentId: 'shp-001',
          eventType: 'PUBLISHED',
          toStatus: 'PUBLISHED',
          actorName: 'Fatima Al-Khamisi',
          actorRole: 'SHIPPER',
          titleEn: 'Shipment published to Yemen & GCC open marketplace',
          titleAr: 'تم نشر الشحنة في السوق المفتوح لليمن والخليج',
          createdAt: hoursAgo(6),
        },
        {
          id: 'aud-002',
          shipmentId: 'shp-001',
          eventType: 'ESCROW_FUNDED',
          fromStatus: 'PUBLISHED',
          toStatus: 'BIDDING',
          actorName: 'Fatima Al-Khamisi',
          actorRole: 'SHIPPER',
          titleEn: 'Shipper escrow trust funded ($1,450.00)',
          titleAr: 'تم تمويل حساب الضمان المالي للشحنة ($1,450.00)',
          createdAt: hoursAgo(5.5),
        },
        {
          id: 'aud-003',
          shipmentId: 'shp-002',
          eventType: 'ESCROW_FUNDED',
          fromStatus: 'ASSIGNED',
          toStatus: 'ESCROW_FUNDED',
          actorName: 'Hadramout Cold-Chain Dispatch',
          actorRole: 'SHIPPER',
          titleEn: 'Milestone escrow funded ($3,800.00) & carrier dispatched',
          titleAr: 'تم تمويل الضمان المالي ($3,800.00) وتوجيه الناقل',
          createdAt: hoursAgo(16),
        },
        {
          id: 'aud-004',
          shipmentId: 'shp-002',
          eventType: 'CHECKPOINT',
          fromStatus: 'AT_PICKUP',
          toStatus: 'IN_TRANSIT',
          actorName: 'Majed Bawazir',
          actorRole: 'DRIVER',
          titleEn: 'Departed Jeddah Seaport geofence (+4.0°C sealed)',
          titleAr: 'مغادرة نطاق ميناء جدة الجغرافي (التبريد +4.0°C)',
          latitude: 21.4858,
          longitude: 39.1925,
          createdAt: hoursAgo(13),
        },
        {
          id: 'aud-005',
          shipmentId: 'shp-002',
          eventType: 'CHECKPOINT',
          fromStatus: 'IN_TRANSIT',
          toStatus: 'IN_TRANSIT',
          actorName: 'Majed Bawazir',
          actorRole: 'DRIVER',
          titleEn: 'Cleared Al Wadeeah Customs Crossing — southbound toward Aden',
          titleAr: 'عبور منفذ الوديعة الجمركي بنجاح — التوجه جنوباً نحو عدن',
          latitude: 16.9522,
          longitude: 47.0689,
          createdAt: hoursAgo(2),
        },
      ],
      telemetryPings: [
        {
          id: 'png-001',
          truckId: 'trk-002',
          shipmentId: 'shp-002',
          latitude: 21.4858,
          longitude: 39.1925,
          speedKmh: 4,
          headingDeg: 148,
          reeferTempCelsius: 4.0,
          hosRemainingHours: 10.5,
          geofenceState: 'ARRIVED_PICKUP',
          healthStatus: 'ON_TIME',
          checkpointNoteEn: 'Checked in at Jeddah Seaport Cold Dock',
          checkpointNoteAr: 'تسجيل الوصول في رصيف التبريد بميناء جدة',
          recordedAt: hoursAgo(14),
        },
        {
          id: 'png-002',
          truckId: 'trk-002',
          shipmentId: 'shp-002',
          latitude: 18.2164,
          longitude: 42.5053,
          speedKmh: 76,
          headingDeg: 142,
          reeferTempCelsius: 4.1,
          hosRemainingHours: 7.4,
          geofenceState: 'IN_TRANSIT',
          healthStatus: 'ON_TIME',
          checkpointNoteEn: 'Passing Abha / Khamis Mushait southern highway',
          checkpointNoteAr: 'عبور الطريق الجنوبي عبر أبها وخميس مشيط',
          recordedAt: hoursAgo(8),
        },
        {
          id: 'png-003',
          truckId: 'trk-002',
          shipmentId: 'shp-002',
          latitude: 16.9522,
          longitude: 47.0689,
          speedKmh: 12,
          headingDeg: 196,
          reeferTempCelsius: 4.2,
          hosRemainingHours: 6.2,
          geofenceState: 'AT_BORDER',
          healthStatus: 'ON_TIME',
          checkpointNoteEn: 'Al Wadeeah Border customs green-lane release',
          checkpointNoteAr: 'تخليص جمركي عبر المسار السريع في منفذ الوديعة',
          recordedAt: hoursAgo(2),
        },
        {
          id: 'png-004',
          truckId: 'trk-002',
          shipmentId: 'shp-002',
          latitude: 14.98,
          longitude: 45.82,
          speedKmh: 68,
          headingDeg: 204,
          reeferTempCelsius: 4.1,
          hosRemainingHours: 5.1,
          geofenceState: 'IN_TRANSIT',
          healthStatus: 'ON_TIME',
          checkpointNoteEn: 'En route on Marib–Shabwah–Aden corridor',
          checkpointNoteAr: 'في الطريق عبر ممر مأرب — شبوة — عدن',
          recordedAt: minsAgo(6),
        },
      ],
      journalEntries: [
        {
          id: 'je-seed-001',
          entryNumber: 'JE-2026-1001',
          referenceType: 'ESCROW_FUND',
          referenceId: 'shp-001',
          descriptionEn: 'Escrow funding deposit for TRK-YE-2026-1001',
          descriptionAr: 'إيداع الضمان المالي للشحنة TRK-YE-2026-1001',
          totalDebitCents: shp1Escrow.validation.totalDebitCents,
          totalCreditCents: shp1Escrow.validation.totalCreditCents,
          isBalanced: shp1Escrow.validation.isValid,
          postedByName: 'Fatima Al-Khamisi',
          postedByRole: 'SHIPPER',
          postedAt: hoursAgo(5.5),
          lines: shp1Escrow.lines,
        },
        {
          id: 'je-seed-002',
          entryNumber: 'JE-2026-1002',
          referenceType: 'ESCROW_FUND',
          referenceId: 'shp-002',
          descriptionEn: 'Escrow funding deposit for TRK-GCC-2026-1002',
          descriptionAr: 'إيداع الضمان المالي للشحنة TRK-GCC-2026-1002',
          totalDebitCents: shp2Escrow.validation.totalDebitCents,
          totalCreditCents: shp2Escrow.validation.totalCreditCents,
          isBalanced: shp2Escrow.validation.isValid,
          postedByName: 'Hadramout Cold-Chain Dispatch',
          postedByRole: 'SHIPPER',
          postedAt: hoursAgo(16),
          lines: shp2Escrow.lines,
        },
        {
          id: 'je-seed-003',
          entryNumber: 'JE-2026-1003',
          referenceType: 'FUEL_ADVANCE',
          referenceId: 'shp-002',
          descriptionEn: '30% Carrier Fuel Advance disbursed for TRK-GCC-2026-1002 (under 40% cap)',
          descriptionAr: 'صرف سلفة وقود للناقل (30% ضمن حد 40%) للشحنة TRK-GCC-2026-1002',
          totalDebitCents: activeFuelAdvanceJournal.validation.totalDebitCents,
          totalCreditCents: activeFuelAdvanceJournal.validation.totalCreditCents,
          isBalanced: activeFuelAdvanceJournal.validation.isValid,
          postedByName: 'Ahmed Al-Saeed',
          postedByRole: 'CARRIER',
          postedAt: hoursAgo(14),
          lines: activeFuelAdvanceJournal.lines,
        },
        {
          id: 'je-seed-004',
          entryNumber: 'JE-2026-1004',
          referenceType: 'ESCROW_FUND',
          referenceId: 'shp-hist-991',
          descriptionEn: 'Escrow deposit for completed Open Marketplace load TRK-YE-2026-0991',
          descriptionAr: 'إيداع ضمان مالي لشحنة السوق المفتوح المكتملة TRK-YE-2026-0991',
          totalDebitCents: completedMarketplaceEscrow.validation.totalDebitCents,
          totalCreditCents: completedMarketplaceEscrow.validation.totalCreditCents,
          isBalanced: completedMarketplaceEscrow.validation.isValid,
          postedByName: 'Yemen Grain Traders Finance',
          postedByRole: 'SHIPPER',
          postedAt: hoursAgo(42),
          lines: completedMarketplaceEscrow.lines,
        },
        {
          id: 'je-seed-005',
          entryNumber: 'JE-2026-1005',
          referenceType: 'FUEL_ADVANCE',
          referenceId: 'shp-hist-991',
          descriptionEn: 'Fuel advance disbursed on Open Marketplace load TRK-YE-2026-0991',
          descriptionAr: 'صرف سلفة وقود لشحنة السوق المفتوح TRK-YE-2026-0991',
          totalDebitCents: completedMarketplaceFuelAdv.validation.totalDebitCents,
          totalCreditCents: completedMarketplaceFuelAdv.validation.totalCreditCents,
          isBalanced: completedMarketplaceFuelAdv.validation.isValid,
          postedByName: 'Ahmed Al-Saeed',
          postedByRole: 'CARRIER',
          postedAt: hoursAgo(38),
          lines: completedMarketplaceFuelAdv.lines,
        },
        {
          id: 'je-seed-006',
          entryNumber: 'JE-2026-1006',
          referenceType: 'ESCROW_SETTLEMENT',
          referenceId: 'shp-hist-991',
          descriptionEn: 'Open Marketplace settlement (2.50% Fleet Pro take-rate + 1.75% QuickPay) — TRK-YE-2026-0991',
          descriptionAr: 'تسوية السوق المفتوح (عمولة 2.50% وسداد سريع 1.75% بباقة الأساطيل) — TRK-YE-2026-0991',
          totalDebitCents: completedMarketplaceSettle.validation.totalDebitCents,
          totalCreditCents: completedMarketplaceSettle.validation.totalCreditCents,
          isBalanced: completedMarketplaceSettle.validation.isValid,
          postedByName: 'Trucker OS Automated Clearing',
          postedByRole: 'ADMIN',
          postedAt: hoursAgo(26),
          lines: completedMarketplaceSettle.lines,
        },
        {
          id: 'je-seed-007',
          entryNumber: 'JE-2026-1007',
          referenceType: 'ESCROW_FUND',
          referenceId: 'brk-hist-882',
          descriptionEn: 'Escrow funding for Managed Brokerage corridor TRK-BRK-2026-0882 (Jeddah -> Aden)',
          descriptionAr: 'تمويل ضمان مالي لشحنة الوساطة المدارة TRK-BRK-2026-0882 (جدة ← عدن)',
          totalDebitCents: managedBrokerageEscrow.validation.totalDebitCents,
          totalCreditCents: managedBrokerageEscrow.validation.totalCreditCents,
          isBalanced: managedBrokerageEscrow.validation.isValid,
          postedByName: 'Hadramout Cold-Chain Dispatch',
          postedByRole: 'SHIPPER',
          postedAt: hoursAgo(32),
          lines: managedBrokerageEscrow.lines,
        },
        {
          id: 'je-seed-008',
          entryNumber: 'JE-2026-1008',
          referenceType: 'ESCROW_SETTLEMENT',
          referenceId: 'brk-hist-882',
          descriptionEn: 'Managed Brokerage settlement (GL 4010 Gross $6,200 / GL 5010 Carrier Cost $5,301 — 14.50% Spread)',
          descriptionAr: 'تسوية وساطة مدارة (إيراد 4010 بقيمة $6,200 وتكلفة 5010 بقيمة $5,301 — هامش 14.50%)',
          totalDebitCents: managedBrokerageJournal.validation.totalDebitCents,
          totalCreditCents: managedBrokerageJournal.validation.totalCreditCents,
          isBalanced: managedBrokerageJournal.validation.isValid,
          postedByName: 'Trucker OS Brokerage Desk',
          postedByRole: 'ADMIN',
          postedAt: hoursAgo(20),
          lines: managedBrokerageJournal.lines,
        },
        {
          id: 'je-seed-009',
          entryNumber: 'JE-2026-1009',
          referenceType: 'MANUAL_ADJUSTMENT',
          referenceId: 'SUB-2026-1001',
          descriptionEn: subAlSaeedJournal.descriptionEn,
          descriptionAr: subAlSaeedJournal.descriptionAr,
          totalDebitCents: subAlSaeedJournal.validation.totalDebitCents,
          totalCreditCents: subAlSaeedJournal.validation.totalCreditCents,
          isBalanced: subAlSaeedJournal.validation.isValid,
          postedByName: 'Trucker OS SaaS Billing',
          postedByRole: 'ADMIN',
          postedAt: hoursAgo(48),
          lines: subAlSaeedJournal.lines,
        },
        {
          id: 'je-seed-010',
          entryNumber: 'JE-2026-1010',
          referenceType: 'MANUAL_ADJUSTMENT',
          referenceId: 'SUB-2026-1003',
          descriptionEn: subHadramoutJournal.descriptionEn,
          descriptionAr: subHadramoutJournal.descriptionAr,
          totalDebitCents: subHadramoutJournal.validation.totalDebitCents,
          totalCreditCents: subHadramoutJournal.validation.totalCreditCents,
          isBalanced: subHadramoutJournal.validation.isValid,
          postedByName: 'Trucker OS SaaS Billing',
          postedByRole: 'ADMIN',
          postedAt: hoursAgo(36),
          lines: subHadramoutJournal.lines,
        },
      ],
      negotiations: [],
      partnerLeads: [],
      procurementRequisitions: [],
      procurementQuotes: [],
      procurementOrders: [],
      tenders: [],
      tenderBids: [],
      fxRates: { ...DEFAULT_FX_RATES },
      fxUpdatedAt: new Date().toISOString(),
    };
    }

    const persisted = loadEnterpriseState();
    const store = globalForStore.__truckerMockStoreV5;
    if (demoEnabled) {
      syncMockStoreFromSqlite(store);
    }
    if (persisted.partnerLeads.length > 0) {
      const seen = new Set(store.partnerLeads.map((l) => l.id));
      for (const lead of persisted.partnerLeads) {
        if (!seen.has(lead.id)) {
          store.partnerLeads.push(lead);
          seen.add(lead.id);
        }
      }
    }
    for (const [slug, savedTenant] of Object.entries(persisted.tenants)) {
      const lowerSlug = slug.toLowerCase();
      if (!demoEnabled && (DEMO_MOCK_SLUGS.has(lowerSlug) || lowerSlug.startsWith('smoke-'))) {
        continue;
      }
      const idx = store.tenants.findIndex((t) => t.slug === slug);
      if (idx >= 0) {
        store.tenants[idx] = {
          ...store.tenants[idx],
          ...savedTenant,
          branding: savedTenant.branding
            ? { ...store.tenants[idx].branding, ...savedTenant.branding }
            : store.tenants[idx].branding,
        };
      } else {
        store.tenants.unshift(savedTenant);
      }
    }
  }
  return globalForStore.__truckerMockStoreV5!;
}

/**
 * Hydrates and merges persisted records from SQLite (`trucker_prod.db` in read-only mode)
 * into the in-memory store without exposing password hashes or overwriting runtime enterprise overlays.
 */
function applyPersistedTruckOverrides(store: MockStore): void {
  const entState = loadEnterpriseState();
  const deletedSet = new Set(entState.deletedTruckIds || []);
  if (deletedSet.size > 0) {
    store.trucks = store.trucks.filter((tr) => !deletedSet.has(tr.id));
  }
  const profiles = entState.truckProfiles || {};
  for (const truck of store.trucks) {
    const ov = profiles[truck.id];
    if (!ov) continue;
    if (ov.model) truck.model = ov.model;
    if (ov.plate) {
      truck.plate = ov.plate;
      truck.slug = normalizeSlug(ov.plate);
    }
    if (ov.type) truck.type = ov.type;
    if (typeof ov.payloadKg === 'number' && ov.payloadKg > 0) truck.payloadKg = ov.payloadKg;
    if (ov.driver) truck.driver = ov.driver;
    if (ov.license) truck.license = ov.license;
    if (typeof ov.rate === 'number' && ov.rate >= 0) truck.rate = ov.rate;
    if (typeof ov.perKmRateCents === 'number' && ov.perKmRateCents >= 0) {
      truck.perKmRateCents = ov.perKmRateCents;
    }
    if (typeof ov.gcc_cross_border_approved === 'boolean') {
      truck.gcc_cross_border_approved = ov.gcc_cross_border_approved;
    }
    if (typeof ov.has_reefer_unit === 'boolean') {
      truck.has_reefer_unit = ov.has_reefer_unit;
    }
    if (ov.pricingProfile) {
      truck.pricingProfile = ov.pricingProfile;
    }
    if (ov.richProfile) {
      truck.richProfile = { ...(truck.richProfile || {}), ...ov.richProfile };
      if (ov.richProfile.vin_or_chassis) truck.vin = ov.richProfile.vin_or_chassis;
      if (ov.richProfile.primary_photo_url) {
        truck.imageUrl = ov.richProfile.primary_photo_url;
      } else if (ov.richProfile.photo_urls && ov.richProfile.photo_urls.length > 0) {
        truck.imageUrl = ov.richProfile.photo_urls[0];
      }
    }
    if (typeof ov.archived === 'boolean') {
      truck.archived = ov.archived;
      truck.archivedAt = ov.archived ? ov.archivedAt || ov.updatedAt : undefined;
      truck.publicMarketplaceVisible = !ov.archived;
      if (ov.archived) {
        truck.status = 'ARCHIVED';
      } else if (ov.status) {
        truck.status = ov.status;
      }
    } else if (ov.status) {
      truck.status = ov.status;
    }
  }
}

export function syncMockStoreFromSqlite(store: MockStore): void {
  const snapshot = loadSqliteSnapshot();
  if (!snapshot) return;

  const demoEnabled = isDemoMockDataEnabled();
  const isScrubbedDemoSlug = (raw?: string | null): boolean => {
    const s = (raw || '').trim().toLowerCase();
    return Boolean(s && (DEMO_MOCK_SLUGS.has(s) || s.startsWith('smoke-')));
  };
  const persisted = loadEnterpriseState();
  const dbConfigsBySlug = new Map(
    listTenantDbConfigs().map((cfg) => [cfg.tenant_slug.toLowerCase(), cfg])
  );

  // 1. Merge tenants by slug
  for (const row of snapshot.tenants) {
    const slug = row.slug;
    if (!demoEnabled && isScrubbedDemoSlug(slug)) continue;
    const portalType = mapDbTenantTypeToPortal(row.tenant_type, row.branding_config);
    const initials = (row.name_en || slug).slice(0, 2).toUpperCase();
    const { branding, dualRoleEnabled } = parseBrandingConfig(row.branding_config, initials);
    const hasEnterpriseOverride = Boolean(persisted.tenants[slug]);
    const existing = store.tenants.find((t) => t.slug === slug);
    const dbCfg = dbConfigsBySlug.get(slug.toLowerCase());
    const dbRouting = toPublicDbRouting(dbCfg, slug);
    const homeConfig = parseTenantHomeConfig(dbCfg?.home_config_json);
    const subdomain = dbCfg?.subdomain || row.custom_subdomain || slug;
    const customDomain = dbCfg?.custom_domain || undefined;

    if (existing) {
      if (!hasEnterpriseOverride) {
        existing.name_en = row.name_en;
        existing.name_ar = row.name_ar;
        existing.kyc_verified = Boolean(row.kyc_verified);
        existing.kyb_status = row.kyb_status || (row.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT');
        existing.kyb_dossier = row.kyb_dossier || existing.kyb_dossier;
        existing.branding = {
          ...existing.branding,
          ...branding,
          commercial_reg_id:
            row.commercial_registration_no ||
            branding.commercial_reg_id ||
            existing.branding?.commercial_reg_id,
        };
      } else {
        existing.kyc_verified = Boolean(row.kyc_verified);
        existing.kyb_status = row.kyb_status || (row.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT');
        existing.kyb_dossier = row.kyb_dossier || existing.kyb_dossier;
      }
      existing.subdomain = subdomain;
      existing.custom_domain = customDomain;
      existing.home_config = homeConfig;
      existing.db_routing = dbRouting;
    } else {
      store.tenants.push({
        id: row.id,
        slug,
        tenant_type: portalType,
        name_en: row.name_en,
        name_ar: row.name_ar,
        city_en: portalType === 'PLATFORM' ? 'Yemen & GCC' : 'Yemen',
        city_ar: portalType === 'PLATFORM' ? 'اليمن والخليج' : 'اليمن',
        country_iso2: 'YE',
        kyc_verified: Boolean(row.kyc_verified),
        rating: 4.9,
        completed_trips: 0,
        active_trucks_count: snapshot.trucks.filter((tr) => tr.carrier_slug === slug).length,
        active_loads_count: 0,
        corridors_en: ["Al Hudaydah ↔ Sana'a", 'Aden ↔ Al Wadeeah'],
        corridors_ar: ['الحديدة ↔ صنعاء', 'عدن ↔ منفذ الوديعة'],
        description_en: branding.tagline_en || `${row.name_en} — Verified Trucker OS Organization`,
        description_ar: branding.tagline_ar || `${row.name_ar} — مؤسسة موثقة على منصة تراكر أُو إس`,
        contact_phone: '+967736735733',
        contact_email: `ops@${slug}.trucker-ye.online`,
        dual_role_enabled: dualRoleEnabled,
        branding: {
          ...branding,
          commercial_reg_id: row.commercial_registration_no || branding.commercial_reg_id,
        },
        subdomain,
        custom_domain: customDomain,
        home_config: homeConfig,
        db_routing: dbRouting,
      });
    }
  }

  // 2. Merge users by email (never exposes or copies DB password_hash)
  for (const row of snapshot.users) {
    if (!demoEnabled && isScrubbedDemoSlug(row.tenant_slug)) continue;
    const emailLower = row.email.trim().toLowerCase();
    const existing = store.users.find((u) => u.email.trim().toLowerCase() === emailLower);
    const portalTenant = store.tenants.find((t) => t.slug === row.tenant_slug);
    const tenantType = portalTenant?.tenant_type || mapDbTenantTypeToPortal(row.tenant_type);
    const { activeRole, availableRoles } = mapDbRoleToPortalRoles(row.role, tenantType);

    if (existing) {
      existing.full_name_en = row.full_name_en;
      existing.full_name_ar = row.full_name_ar;
      existing.phone = row.phone_e164;
      existing.role = row.role;
      existing.kyc_verified = Boolean(row.tenant_kyc_verified);
      existing.is_active = Boolean(row.is_active);
    } else {
      store.users.push({
        id: row.id,
        email: row.email,
        phone: row.phone_e164,
        full_name_ar: row.full_name_ar,
        full_name_en: row.full_name_en,
        role: row.role,
        active_role: activeRole,
        available_roles: availableRoles,
        avatar_url: '',
        bio_en: `${row.full_name_en} — ${row.tenant_name_en}`,
        bio_ar: `${row.full_name_ar} — ${row.tenant_name_ar}`,
        company_role_title: row.role,
        tenant_id: row.tenant_id,
        tenant_slug: row.tenant_slug,
        tenant_name_en: row.tenant_name_en,
        tenant_name_ar: row.tenant_name_ar,
        tenant_type: tenantType,
        linked_organizations: [
          {
            tenant_id: row.tenant_id,
            slug: row.tenant_slug,
            name_en: row.tenant_name_en,
            name_ar: row.tenant_name_ar,
            tenant_type: tenantType,
            roles: availableRoles,
          },
        ],
        currency: mapDbCurrency(row.preferred_currency),
        payout_currency: mapDbCurrency(row.preferred_currency),
        locale: mapDbLocale(row.preferred_locale),
        whatsapp_verified: true,
        two_factor_enabled: false,
        two_factor_method: 'WHATSAPP_OTP',
        notification_preferences: { in_app: true, whatsapp: true, email: true },
        kyc_verified: Boolean(row.tenant_kyc_verified),
        onboarding_completed: true,
        is_active: Boolean(row.is_active),
        password_hash: hashPasswordScrypt(crypto.randomBytes(24).toString('hex')),
      });
    }
  }

  // 3. Merge trucks by plate number
  for (const row of snapshot.trucks) {
    if (!demoEnabled && isScrubbedDemoSlug(row.carrier_slug)) continue;
    const plateUpper = row.plate_number.trim().toUpperCase();
    const portalType = mapDbTruckTypeToPortal(row.truck_type);
    const driverDisplay = row.driver_name_ar || row.driver_name_en
      ? `${row.driver_name_ar || row.driver_name_en}${row.driver_phone ? ` (${row.driver_phone})` : ''}`
      : 'Unassigned';
    const existing = store.trucks.find((tr) => tr.plate.trim().toUpperCase() === plateUpper);

    if (existing) {
      existing.model = row.make_model || existing.model;
      existing.type = portalType;
      existing.driver = driverDisplay;
      existing.license = row.license_number || existing.license;
      existing.rate = Number(row.daily_rental_rate_cents) || existing.rate;
      existing.perKmRateCents = Number(row.per_km_rate_cents) || existing.perKmRateCents;
      existing.payloadKg = Number(row.payload_capacity_kg) || existing.payloadKg;
      existing.status = row.availability_status || existing.status;
      existing.carrier_slug = row.carrier_slug;
      existing.carrier_kyb_status = row.carrier_kyb_status;
      existing.carrier_kyc_verified = Boolean(row.carrier_kyc_verified);
      existing.carrier_name_en = row.carrier_name_en;
      existing.carrier_name_ar = row.carrier_name_ar;
      existing.gcc_cross_border_approved = Boolean(row.gcc_cross_border_approved);
      existing.has_reefer_unit = Boolean(row.has_reefer_unit);
      if (row.current_latitude != null) existing.latitude = Number(row.current_latitude);
      if (row.current_longitude != null) existing.longitude = Number(row.current_longitude);
      if (row.last_gps_ping_at) existing.lastPingAt = row.last_gps_ping_at;
    } else {
      const hasReefer = Boolean(row.has_reefer_unit);
      const gccApproved = Boolean(row.gcc_cross_border_approved);
      const persistedClaim = loadEnterpriseState().truckOwnershipClaims?.[row.id];
      const effectiveSlug = persistedClaim?.tenantSlug || row.carrier_slug;
      const effectiveNameEn = persistedClaim?.tenantNameEn || row.carrier_name_en;
      const effectiveNameAr = persistedClaim?.tenantNameAr || row.carrier_name_ar;
      const isUnclaimedLegacy = persistedClaim
        ? false
        : SEEDED_PLACEHOLDER_TENANT_SLUGS.has((effectiveSlug || '').toLowerCase());
      store.trucks.push({
        id: row.id,
        slug: normalizeSlug(plateUpper),
        isSampleDemo: false,
        unclaimedLegacy: isUnclaimedLegacy,
        claimedOwnerEmail: persistedClaim?.ownerEmail,
        claimedAt: persistedClaim?.claimedAt,
        plate: plateUpper,
        model: row.make_model,
        type: portalType,
        driver: driverDisplay,
        license: row.license_number || 'VERIFIED-YE',
        rate: Number(row.daily_rental_rate_cents) || 45000,
        perKmRateCents: Number(row.per_km_rate_cents) || 225,
        payloadKg: Number(row.payload_capacity_kg) || 30000,
        status: row.availability_status || 'AVAILABLE_NOW',
        city_en: row.plate_country_iso2 === 'SA' ? 'Riyadh' : row.plate_country_iso2 === 'OM' ? 'Salalah' : "Sana'a",
        city_ar: row.plate_country_iso2 === 'SA' ? 'الرياض' : row.plate_country_iso2 === 'OM' ? 'صلالة' : 'صنعاء',
        corridorLabelEn: `${effectiveNameEn} Corridor`,
        corridorLabelAr: `ممر ${effectiveNameAr}`,
        carrier_slug: effectiveSlug,
        carrier_name_en: effectiveNameEn,
        carrier_name_ar: effectiveNameAr,
        carrier_kyb_status: row.carrier_kyb_status,
        carrier_kyc_verified: Boolean(row.carrier_kyc_verified),
        gcc_cross_border_approved: gccApproved,
        has_reefer_unit: hasReefer,
        trailerSpec: hasReefer ? '53ft ThermoKing Tri-Axle Reefer' : '12m Tri-Axle Reinforced Trailer',
        complianceItems: buildDefaultComplianceItems({ gccApproved, hasReefer }),
        lastPingAt: row.last_gps_ping_at || new Date().toISOString(),
        imageUrl: '/images/hero_yemen_gcc_corridor.jpg',
        latitude: row.current_latitude != null ? Number(row.current_latitude) : 15.3694,
        longitude: row.current_longitude != null ? Number(row.current_longitude) : 44.191,
      });
    }
  }

  // 4. Merge persisted partner inquiries from SQLite
  if (Array.isArray(snapshot.partnerInquiries)) {
    for (const row of snapshot.partnerInquiries) {
      const existing = store.partnerLeads.find(
        (l) => l.id === row.id || l.referenceCode === row.reference_code
      );
      const validStatus = (
        ['NEW', 'CONTACTED', 'QUALIFIED', 'ARCHIVED'].includes(row.status.toUpperCase())
          ? row.status.toUpperCase()
          : 'NEW'
      ) as EnterprisePartnerLead['status'];
      const validType = (
        ['ENTERPRISE_SHIPPER', 'FLEET_CARRIER', 'HYBRID_3PL', 'GOVERNMENT_NGO', 'CUSTOMS_BROKER'].includes(
          row.partner_type.toUpperCase()
        )
          ? row.partner_type.toUpperCase()
          : 'ENTERPRISE_SHIPPER'
      ) as EnterprisePartnerLead['partnerType'];
      if (existing) {
        existing.status = validStatus;
        existing.updatedAt = row.updated_at;
      } else {
        store.partnerLeads.push({
          id: row.id,
          referenceCode: row.reference_code,
          companyName: row.company_name,
          contactName: row.contact_name,
          email: row.email,
          phone: row.phone,
          partnerType: validType,
          monthlyLoadsVolume: row.monthly_loads_volume,
          notes: row.notes,
          status: validStatus,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
      }
    }
  }

  applyPersistedTruckOverrides(store);
}

const DEMO_MOCK_SLUGS = new Set([
  'al-saeed-overland',
  'yemen-grain-traders',
  'hadramout-exports',
  'gulf-corridor-logistics',
]);

/**
 * Primary PostgreSQL live synchronization for Next.js API routes and Server Components.
 * Falls back to legacy SQLite (`syncMockStoreFromSqlite`) only if PostgreSQL/FastAPI is unreachable.
 */
export async function syncMockStoreFromPostgresAsync(
  store: MockStore,
  forceRefresh = false
): Promise<boolean> {
  const demoEnabled = isDemoMockDataEnabled();
  const pgSnap = await fetchPgPlatformSnapshot({
    forceRefresh,
    includeTestData: demoEnabled,
  });

  if (!pgSnap) {
    syncMockStoreFromSqlite(store);
    return false;
  }

  // If demo/mock data has been purged or disabled, strip hardcoded mock fixtures from memory
  if (!demoEnabled) {
    const pgTenantSlugs = new Set(pgSnap.tenants.map((t) => t.slug.toLowerCase()));
    const pgUserEmails = new Set(pgSnap.users.map((u) => u.email.toLowerCase()));
    const pgTruckPlates = new Set(pgSnap.trucks.map((tr) => tr.plate_number.toUpperCase()));
    store.tenants = store.tenants.filter(
      (t) =>
        pgTenantSlugs.has(t.slug.toLowerCase()) &&
        !t.is_test_data &&
        !DEMO_MOCK_SLUGS.has(t.slug.toLowerCase()) &&
        !t.slug.toLowerCase().startsWith('smoke-')
    );
    store.users = store.users.filter(
      (u) =>
        pgUserEmails.has(u.email.toLowerCase()) &&
        !DEMO_MOCK_SLUGS.has((u.tenant_slug || '').toLowerCase())
    );
    store.trucks = store.trucks.filter(
      (tr) =>
        pgTruckPlates.has(tr.plate.toUpperCase()) &&
        !isSampleDemoTruck(tr) &&
        !DEMO_MOCK_SLUGS.has((tr.carrier_slug || '').toLowerCase())
    );
    store.shipments = store.shipments.filter(
      (sh) =>
        !isSampleDemoShipment(sh) &&
        !DEMO_MOCK_SLUGS.has((sh.shipperSlug || '').toLowerCase())
    );
    store.bids = store.bids.filter(
      (b) =>
        !SEEDED_SAMPLE_SHIPMENT_IDS.has(b.shipmentId) &&
        !DEMO_MOCK_SLUGS.has((b.carrierSlug || '').toLowerCase())
    );
    store.rentals = store.rentals.filter(
      (r) =>
        r.id !== 'rnt-201' &&
        !SEEDED_SAMPLE_TRUCK_IDS.has(r.truckId) &&
        !DEMO_MOCK_SLUGS.has((r.carrierSlug || '').toLowerCase())
    );
    store.documents = store.documents.filter(
      (d) => !d.id.startsWith('doc-seed-') && !SEEDED_SAMPLE_SHIPMENT_IDS.has(d.shipmentId)
    );
    store.auditEvents = store.auditEvents.filter(
      (a) => !SEEDED_SAMPLE_SHIPMENT_IDS.has(a.shipmentId)
    );
    store.telemetryPings = store.telemetryPings.filter(
      (p) => !SEEDED_SAMPLE_TRUCK_IDS.has(p.truckId) && !SEEDED_SAMPLE_SHIPMENT_IDS.has(p.shipmentId || '')
    );
    store.journalEntries = store.journalEntries.filter((je) => !je.id.startsWith('je-seed-'));
  }

  const persisted = loadEnterpriseState();
  const dbCfgBySlug = new Map(
    (pgSnap.tenantDbConfigs || []).map((c) => [c.tenant_slug.toLowerCase(), c])
  );

  // 1. Merge tenants from PostgreSQL
  for (const row of pgSnap.tenants) {
    const slug = row.slug;
    const portalType = mapDbTenantTypeToPortal(row.tenant_type, row.branding_config);
    const initials = (row.name_en || slug).slice(0, 2).toUpperCase();
    const { branding, dualRoleEnabled } = parseBrandingConfig(row.branding_config, initials);
    const hasEnterpriseOverride = Boolean(persisted.tenants[slug]);
    const existing = store.tenants.find((t) => t.slug === slug);
    const dbCfg = dbCfgBySlug.get(slug.toLowerCase());
    const dbRouting = dbCfg
      ? {
          isolation_mode: dbCfg.isolation_mode,
          db_engine: dbCfg.db_engine,
          isolated_db_path: dbCfg.isolated_db_path || undefined,
          external_dsn_configured: dbCfg.external_dsn_configured,
          external_dsn_masked: dbCfg.external_dsn_masked || undefined,
          last_health_status: dbCfg.last_health_status,
          last_health_checked_at: dbCfg.last_health_checked_at || undefined,
          last_health_latency_ms:
            typeof dbCfg.last_health_latency_ms === 'number'
              ? dbCfg.last_health_latency_ms
              : undefined,
          last_health_message: dbCfg.last_health_message || undefined,
        }
      : toPublicDbRouting(null, slug);
    const homeConfig = parseTenantHomeConfig(dbCfg?.home_config_json);
    const subdomain = dbCfg?.subdomain || row.custom_subdomain || slug;
    const customDomain = dbCfg?.custom_domain || undefined;

    if (existing) {
      if (!hasEnterpriseOverride) {
        existing.name_en = row.name_en;
        existing.name_ar = row.name_ar;
        existing.kyc_verified = Boolean(row.kyc_verified);
        existing.kyb_status = row.kyb_status || (row.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT');
        existing.kyb_dossier = row.kyb_dossier || existing.kyb_dossier;
        existing.branding = {
          ...existing.branding,
          ...branding,
          commercial_reg_id:
            row.commercial_registration_no ||
            branding.commercial_reg_id ||
            existing.branding?.commercial_reg_id,
        };
      } else {
        existing.kyc_verified = Boolean(row.kyc_verified);
        existing.kyb_status = row.kyb_status || (row.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT');
        existing.kyb_dossier = row.kyb_dossier || existing.kyb_dossier;
      }
      existing.subdomain = subdomain;
      existing.custom_domain = customDomain;
      existing.home_config = homeConfig;
      existing.db_routing = dbRouting;
      existing.is_test_data = Boolean(row.is_test_data);
    } else {
      store.tenants.push({
        id: row.id,
        slug,
        tenant_type: portalType,
        name_en: row.name_en,
        name_ar: row.name_ar,
        city_en: portalType === 'PLATFORM' ? 'Yemen & GCC' : 'Yemen',
        city_ar: portalType === 'PLATFORM' ? 'اليمن والخليج' : 'اليمن',
        country_iso2: 'YE',
        kyc_verified: Boolean(row.kyc_verified),
        kyb_status: row.kyb_status || (row.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT'),
        kyb_dossier: row.kyb_dossier || undefined,
        rating: 4.9,
        completed_trips: 0,
        active_trucks_count: pgSnap.trucks.filter((tr) => tr.carrier_slug === slug).length,
        active_loads_count: 0,
        corridors_en: ["Al Hudaydah ↔ Sana'a", 'Aden ↔ Al Wadeeah'],
        corridors_ar: ['الحديدة ↔ صنعاء', 'عدن ↔ منفذ الوديعة'],
        description_en: branding.tagline_en || `${row.name_en} — Registered Trucker OS Organization`,
        description_ar: branding.tagline_ar || `${row.name_ar} — مؤسسة مسجلة على منصة تراكر أُو إس`,
        contact_phone: '+967736735733',
        contact_email: `ops@${slug}.trucker-ye.online`,
        dual_role_enabled: dualRoleEnabled,
        branding: {
          ...branding,
          commercial_reg_id: row.commercial_registration_no || branding.commercial_reg_id,
        },
        subdomain,
        custom_domain: customDomain,
        home_config: homeConfig,
        db_routing: dbRouting,
        is_test_data: Boolean(row.is_test_data),
      });
    }
  }

  // 2. Merge users from PostgreSQL (never copies password_hash)
  for (const row of pgSnap.users) {
    const emailLower = row.email.trim().toLowerCase();
    const existing = store.users.find((u) => u.email.trim().toLowerCase() === emailLower);
    const portalTenant = store.tenants.find((t) => t.slug === row.tenant_slug);
    const tenantType = portalTenant?.tenant_type || mapDbTenantTypeToPortal(row.tenant_type);
    const { activeRole, availableRoles } = mapDbRoleToPortalRoles(row.role, tenantType);
    const brokerProfileRaw =
      row.broker_profile && typeof row.broker_profile === 'object' && Object.keys(row.broker_profile).length > 0
        ? (row.broker_profile as unknown as CustomsBrokerProfile)
        : undefined;
    if (existing) {
      existing.full_name_en = row.full_name_en;
      existing.full_name_ar = row.full_name_ar;
      existing.phone = row.phone_e164;
      existing.role = row.role;
      existing.active_role = activeRole;
      existing.available_roles = availableRoles;
      existing.tenant_type = tenantType;
      existing.kyc_verified = Boolean(row.tenant_kyc_verified);
      existing.is_active = Boolean(row.is_active);
      if (brokerProfileRaw) {
        existing.broker_profile = brokerProfileRaw;
      }
    } else {
      store.users.push({
        id: row.id,
        email: row.email,
        phone: row.phone_e164,
        full_name_ar: row.full_name_ar,
        full_name_en: row.full_name_en,
        role: row.role,
        active_role: activeRole,
        available_roles: availableRoles,
        avatar_url: '',
        bio_en: `${row.full_name_en} — ${row.tenant_name_en}`,
        bio_ar: `${row.full_name_ar} — ${row.tenant_name_ar}`,
        company_role_title: row.role,
        tenant_id: row.tenant_id,
        tenant_slug: row.tenant_slug,
        tenant_name_en: row.tenant_name_en,
        tenant_name_ar: row.tenant_name_ar,
        tenant_type: tenantType,
        linked_organizations: [
          {
            tenant_id: row.tenant_id,
            slug: row.tenant_slug,
            name_en: row.tenant_name_en,
            name_ar: row.tenant_name_ar,
            tenant_type: tenantType,
            roles: availableRoles,
          },
        ],
        currency: mapDbCurrency(row.preferred_currency),
        payout_currency: mapDbCurrency(row.preferred_currency),
        locale: mapDbLocale(row.preferred_locale),
        whatsapp_verified: true,
        two_factor_enabled: false,
        two_factor_method: 'NONE',
        notification_preferences: { in_app: true, whatsapp: true, email: true },
        kyc_verified: Boolean(row.tenant_kyc_verified),
        onboarding_completed: true,
        is_active: Boolean(row.is_active),
        broker_profile: brokerProfileRaw,
        password_hash: '',
      });
    }
  }

  // 3. Merge trucks from PostgreSQL
  for (const row of pgSnap.trucks) {
    const plateUpper = row.plate_number.trim().toUpperCase();
    const existing = store.trucks.find((tr) => tr.plate.trim().toUpperCase() === plateUpper);
    const portalType = mapDbTruckTypeToPortal(row.truck_type);
    const driverDisplay = row.driver_name_ar || row.driver_name_en || row.carrier_name_ar;
    const normalizedPricing = normalizeTruckPricingProfile(row.pricing_profile, {
      dailyRateCents: Number(row.daily_rental_rate_cents) || 45000,
      perKmRateCents: Number(row.per_km_rate_cents) || 225,
    });
    if (existing) {
      existing.model = row.make_model;
      existing.type = portalType;
      existing.status = row.availability_status || existing.status;
      existing.rate = Number(row.daily_rental_rate_cents) || existing.rate;
      existing.perKmRateCents = Number(row.per_km_rate_cents) || existing.perKmRateCents;
      existing.pricingProfile = normalizedPricing;
      existing.carrier_slug = row.carrier_slug;
      existing.carrier_kyb_status = row.carrier_kyb_status;
      existing.carrier_kyc_verified = Boolean(row.carrier_kyc_verified);
    } else {
      const hasReefer = Boolean(row.has_reefer_unit);
      const gccApproved = Boolean(row.gcc_cross_border_approved);
      const persistedClaim = loadEnterpriseState().truckOwnershipClaims?.[row.id];
      const effectiveSlug = persistedClaim?.tenantSlug || row.carrier_slug;
      const effectiveNameEn = persistedClaim?.tenantNameEn || row.carrier_name_en;
      const effectiveNameAr = persistedClaim?.tenantNameAr || row.carrier_name_ar;
      const isUnclaimedLegacy = persistedClaim
        ? false
        : SEEDED_PLACEHOLDER_TENANT_SLUGS.has((effectiveSlug || '').toLowerCase());
      store.trucks.push({
        id: row.id,
        slug: normalizeSlug(plateUpper),
        isSampleDemo: false,
        unclaimedLegacy: isUnclaimedLegacy,
        claimedOwnerEmail: persistedClaim?.ownerEmail,
        claimedAt: persistedClaim?.claimedAt,
        plate: plateUpper,
        model: row.make_model,
        type: portalType,
        driver: driverDisplay,
        license: row.license_number || 'VERIFIED-YE',
        rate: Number(row.daily_rental_rate_cents) || 45000,
        perKmRateCents: Number(row.per_km_rate_cents) || 225,
        pricingProfile: normalizedPricing,
        payloadKg: Number(row.payload_capacity_kg) || 30000,
        status: row.availability_status || 'AVAILABLE_NOW',
        city_en: row.plate_country_iso2 === 'SA' ? 'Riyadh' : row.plate_country_iso2 === 'OM' ? 'Salalah' : "Sana'a",
        city_ar: row.plate_country_iso2 === 'SA' ? 'الرياض' : row.plate_country_iso2 === 'OM' ? 'صلالة' : 'صنعاء',
        corridorLabelEn: `${effectiveNameEn} Corridor`,
        corridorLabelAr: `ممر ${effectiveNameAr}`,
        carrier_slug: effectiveSlug,
        carrier_name_en: effectiveNameEn,
        carrier_name_ar: effectiveNameAr,
        carrier_kyb_status: row.carrier_kyb_status,
        carrier_kyc_verified: Boolean(row.carrier_kyc_verified),
        gcc_cross_border_approved: gccApproved,
        has_reefer_unit: hasReefer,
        trailerSpec: hasReefer ? '53ft ThermoKing Tri-Axle Reefer' : '12m Tri-Axle Reinforced Trailer',
        complianceItems: buildDefaultComplianceItems({ gccApproved, hasReefer }),
        lastPingAt: row.last_gps_ping_at || new Date().toISOString(),
        imageUrl: '/images/hero_yemen_gcc_corridor.jpg',
        latitude: row.current_latitude != null ? Number(row.current_latitude) : 15.3694,
        longitude: row.current_longitude != null ? Number(row.current_longitude) : 44.191,
      });
    }
  }

  // 4. Merge real shipments from PostgreSQL (including multi-model pricingProfile)
  for (const row of pgSnap.shipments || []) {
    const refUpper = row.reference_code.trim().toUpperCase();
    const existing = store.shipments.find((sh) => sh.ref.trim().toUpperCase() === refUpper || sh.id === row.id);
    const normalizedShipmentPricing = normalizeShipmentPricingProfile(
      {
        ...(row.pricing_profile || {}),
        pricing_mode: (row.pricing_profile as Record<string, unknown> | null)?.pricing_mode || row.pricing_mode,
        pallet_count: row.pallet_count ?? undefined,
        volume_cbm: row.cargo_volume_cbm || undefined,
        weight_mt: row.weight_mt ?? undefined,
        weight_kg: row.cargo_weight_kg || undefined,
        distance_km: row.estimated_distance_km || undefined,
      },
      {
        totalRateCents: Number(row.target_rate_cents) || 0,
        cargoWeightKg: Number(row.cargo_weight_kg) || 0,
        distanceKm: Number(row.estimated_distance_km) || 0,
      }
    );
    const pgVouchers = Array.isArray(row.official_vouchers)
      ? (row.official_vouchers as unknown as ShipmentSummary['officialVouchers'])
      : undefined;
    const pgStandby = Array.isArray(row.standby_logs)
      ? (row.standby_logs as unknown as ShipmentSummary['standbyLogs'])
      : undefined;
    const pgProof =
      row.proof_bundle && typeof row.proof_bundle === 'object' && Object.keys(row.proof_bundle).length > 0
        ? (row.proof_bundle as unknown as ShipmentSummary['proofBundle'])
        : undefined;
    const pgCustoms =
      row.customs_clearance &&
      typeof row.customs_clearance === 'object' &&
      Object.keys(row.customs_clearance).length > 0
        ? (row.customs_clearance as unknown as CustomsClearanceRecord)
        : undefined;
    if (existing) {
      existing.rate = Number(row.target_rate_cents) || existing.rate;
      existing.cargoWeightKg = Number(row.cargo_weight_kg) || existing.cargoWeightKg;
      existing.weightMt = row.weight_mt ?? existing.weightMt;
      existing.volumeCbm = row.cargo_volume_cbm || existing.volumeCbm;
      existing.palletCount = row.pallet_count ?? existing.palletCount;
      existing.pricingProfile = normalizedShipmentPricing;
      if (normalizedShipmentPricing.humanitarian) {
        existing.humanitarian = normalizedShipmentPricing.humanitarian;
      }
      if (pgVouchers && pgVouchers.length > 0) existing.officialVouchers = pgVouchers;
      if (pgStandby && pgStandby.length > 0) existing.standbyLogs = pgStandby;
      if (pgProof) existing.proofBundle = pgProof;
      if (pgCustoms) existing.customs_clearance = pgCustoms;
    } else {
      store.shipments.unshift({
        id: row.id,
        slug: normalizeSlug(refUpper),
        isSampleDemo: false,
        ref: refUpper,
        trackingToken: refUpper,
        bookingMode: 'PUBLIC_BID',
        titleEn: row.title_en,
        titleAr: row.title_ar,
        route: `${row.origin_address_en} -> ${row.destination_address_en}`,
        routeAr: `${row.origin_address_ar} ← ${row.destination_address_ar}`,
        originHubCode: row.origin_hub_code || undefined,
        destinationHubCode: row.destination_hub_code || undefined,
        cargoWeightKg: Number(row.cargo_weight_kg) || 20000,
        weightMt: row.weight_mt ?? Math.round((Number(row.cargo_weight_kg) / 1000) * 1000) / 1000,
        volumeCbm: Number(row.cargo_volume_cbm) || undefined,
        palletCount: row.pallet_count ?? undefined,
        pricingProfile: normalizedShipmentPricing,
        humanitarian: normalizedShipmentPricing.humanitarian,
        officialVouchers: pgVouchers || [],
        standbyLogs: pgStandby || [],
        proofBundle: pgProof,
        customs_clearance: pgCustoms,
        requiredTruckType: mapDbTruckTypeToPortal(row.required_truck_type),
        commodityCategory: row.commodity_category || 'GENERAL_CARGO',
        urgency: 'STANDARD',
        distanceKm: Math.round(Number(row.estimated_distance_km) || 250),
        pickupWindowEn: 'Within 24 Hours',
        pickupWindowAr: 'خلال 24 ساعة',
        bids: 0,
        status: row.status === 'OPEN_MARKETPLACE' ? 'PUBLISHED' : row.status || 'PUBLISHED',
        rate: Number(row.target_rate_cents) || 0,
        escrowStatus: 'PENDING_FUNDING',
        shipperSlug: row.shipper_slug,
        shipperNameEn: row.shipper_name_en,
        shipperNameAr: row.shipper_name_ar,
        requiresTempControl: Boolean(row.requires_temperature_control),
        targetTempCelsius: row.target_temp_celsius,
        fuelAdvanceCents: 0,
        quickpayElected: false,
        telemetryHealth: 'ON_TIME',
        imageUrl: row.requires_temperature_control
          ? '/images/media_reefer_cold_chain.jpg'
          : '/images/media_aden_port_terminal.jpg',
      });
    }
  }

  // 5. Merge End-to-End Supply Chain & Procurement entities from PostgreSQL
  if (Array.isArray(pgSnap.procurementRequisitions)) {
    for (const row of pgSnap.procurementRequisitions) {
      const idx = store.procurementRequisitions.findIndex(
        (r) => r.id === row.id || r.pr_number === row.pr_number
      );
      if (idx >= 0) {
        store.procurementRequisitions[idx] = { ...store.procurementRequisitions[idx], ...row };
      } else {
        store.procurementRequisitions.push(row);
      }
    }
  }
  if (Array.isArray(pgSnap.procurementQuotes)) {
    for (const row of pgSnap.procurementQuotes) {
      const idx = store.procurementQuotes.findIndex((q) => q.id === row.id);
      if (idx >= 0) {
        store.procurementQuotes[idx] = { ...store.procurementQuotes[idx], ...row };
      } else {
        store.procurementQuotes.push(row);
      }
    }
  }
  if (Array.isArray(pgSnap.procurementOrders)) {
    for (const row of pgSnap.procurementOrders) {
      const idx = store.procurementOrders.findIndex(
        (o) => o.id === row.id || o.po_number === row.po_number
      );
      if (idx >= 0) {
        store.procurementOrders[idx] = { ...store.procurementOrders[idx], ...row };
      } else {
        store.procurementOrders.push(row);
      }
    }
  }

  // 6. Merge End-to-End Tendering Portal & UN/NGO Bids from PostgreSQL
  if (Array.isArray(pgSnap.tenders)) {
    for (const row of pgSnap.tenders) {
      const idx = store.tenders.findIndex(
        (td) => td.id === row.id || td.tender_number === row.tender_number
      );
      if (idx >= 0) {
        store.tenders[idx] = { ...store.tenders[idx], ...row };
      } else {
        store.tenders.push(row);
      }
    }
  }
  if (Array.isArray(pgSnap.tenderBids)) {
    for (const row of pgSnap.tenderBids) {
      const idx = store.tenderBids.findIndex((b) => b.id === row.id);
      if (idx >= 0) {
        store.tenderBids[idx] = { ...store.tenderBids[idx], ...row };
      } else {
        store.tenderBids.push(row);
      }
    }
  }

  applyPersistedTruckOverrides(store);
  return true;
}

export function sanitizeUser(u: StoredUser): UserSession {
  return {
    id: u.id,
    email: u.email,
    phone: u.phone,
    full_name_ar: u.full_name_ar,
    full_name_en: u.full_name_en,
    role: u.role,
    active_role: u.active_role,
    available_roles: u.available_roles,
    avatar_url: u.avatar_url,
    bio_en: u.bio_en,
    bio_ar: u.bio_ar,
    company_role_title: u.company_role_title,
    tenant_id: u.tenant_id,
    tenant_slug: u.tenant_slug,
    tenant_name_en: u.tenant_name_en,
    tenant_name_ar: u.tenant_name_ar,
    tenant_type: u.tenant_type,
    linked_organizations: u.linked_organizations,
    currency: u.currency,
    payout_currency: u.payout_currency,
    locale: u.locale,
    whatsapp_verified: u.whatsapp_verified,
    two_factor_enabled: u.two_factor_enabled,
    two_factor_method: u.two_factor_method,
    notification_preferences: u.notification_preferences,
    kyc_verified: u.kyc_verified,
    onboarding_completed: u.onboarding_completed,
    broker_profile: u.broker_profile,
  };
}

export function resolveRedirectPathForRole(activeRole: ActivePortalRole): string {
  switch (activeRole) {
    case 'CARRIER':
    case 'DRIVER':
      return '/truck-portal';
    case 'NGO':
      return '/ngo-portal';
    case 'CUSTOMS_BROKER':
      return '/customs-portal';
    case 'ADMIN':
      return '/super-admin';
    case 'SHIPPER':
    case 'BROKER':
    default:
      return '/shipper-portal';
  }
}
