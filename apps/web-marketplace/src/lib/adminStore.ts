import crypto from 'crypto';
import type {
  AccountCategory,
  AdminAuditLogEntry,
  ChartOfAccountsRow,
  ContractLaneRate,
  DisputeModerationRecord,
  DriverRosterRecord,
  FxRateHistoryItem,
  GatewayConfigState,
  HybridRevenueLedgerBreakdown,
  KybVerificationItem,
  NormalBalance,
  OrgSubUserRecord,
  PlatformPricingConfig,
  RbacMatrixRow,
  ShipperProcurementPolicy,
  TenantFeatureFlags,
  TrialBalanceSnapshot,
  WarehouseHubRecord,
} from '@trucker-os/shared-contracts';
import { getStore, isDemoMockDataEnabled, SEEDED_PLACEHOLDER_TENANT_SLUGS } from './mockStore';
import { loadEnterpriseState } from './enterprisePersistence';
import { loadSqliteSnapshot } from './sqlitePersistence';

export interface TenantGovernanceMeta {
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_KYB';
  creditLimitCents: number;
  featureFlags: TenantFeatureFlags;
}

export interface AdminStoreState {
  subUsers: OrgSubUserRecord[];
  drivers: DriverRosterRecord[];
  warehouses: WarehouseHubRecord[];
  contractLanes: ContractLaneRate[];
  shipperPolicies: Record<string, ShipperProcurementPolicy>;
  kybQueue: KybVerificationItem[];
  disputes: DisputeModerationRecord[];
  pricingConfig: PlatformPricingConfig;
  fxHistory: FxRateHistoryItem[];
  tenantGovernance: Record<string, TenantGovernanceMeta>;
  gatewayConfig: GatewayConfigState;
  auditLogs: AdminAuditLogEntry[];
}

export const CHART_OF_ACCOUNTS_CATALOG: {
  accountCode: string;
  accountNameEn: string;
  accountNameAr: string;
  category: AccountCategory;
  normalBalance: NormalBalance;
}[] = [
  { accountCode: '1000', accountNameEn: 'Operating Cash — USD Treasury', accountNameAr: 'النقد التشغيلي - الخزينة بالدولار', category: 'ASSET', normalBalance: 'DEBIT' },
  { accountCode: '1010', accountNameEn: 'Escrow Trust Cash Account', accountNameAr: 'حساب أمانة الضمان المالي', category: 'ASSET', normalBalance: 'DEBIT' },
  { accountCode: '1100', accountNameEn: 'Accounts Receivable — Shippers', accountNameAr: 'ذمم مدينة - الشاحنون', category: 'ASSET', normalBalance: 'DEBIT' },
  { accountCode: '1150', accountNameEn: 'Carrier Fuel Advances Receivable (40% Cap)', accountNameAr: 'سلف وقود الناقلين المدينة (سقف 40%)', category: 'ASSET', normalBalance: 'DEBIT' },
  { accountCode: '1190', accountNameEn: 'Allowance for Expected Credit Losses (ECL)', accountNameAr: 'مخصص خسائر الائتمان المتوقعة', category: 'ASSET', normalBalance: 'CREDIT' },
  { accountCode: '2000', accountNameEn: 'Accounts Payable — Carriers & Drivers', accountNameAr: 'ذمم دائنة - الناقلون والسائقون', category: 'LIABILITY', normalBalance: 'CREDIT' },
  { accountCode: '2100', accountNameEn: 'Shipper Escrow Deposit Liability', accountNameAr: 'التزام ودائع ضمان الشاحنين', category: 'LIABILITY', normalBalance: 'CREDIT' },
  { accountCode: '2150', accountNameEn: 'Escrow Hold & Dispute Reserve Liability', accountNameAr: 'احتياطي تجميد الضمان ومراجعة النزاعات', category: 'LIABILITY', normalBalance: 'CREDIT' },
  { accountCode: '2200', accountNameEn: 'VAT & Customs Clearing Payable', accountNameAr: 'ضريبة القيمة المضافة والتخليص الجمركي', category: 'LIABILITY', normalBalance: 'CREDIT' },
  { accountCode: '2210', accountNameEn: 'Withholding Tax (WHT) Payable', accountNameAr: 'ضريبة الاستقطاع المستحقة', category: 'LIABILITY', normalBalance: 'CREDIT' },
  { accountCode: '2300', accountNameEn: 'Deferred Subscription Revenue', accountNameAr: 'إيرادات الاشتراكات المؤجلة', category: 'LIABILITY', normalBalance: 'CREDIT' },
  { accountCode: '3000', accountNameEn: 'Owner Equity & Retained Earnings', accountNameAr: 'حقوق الملكية والأرباح المبقاة', category: 'EQUITY', normalBalance: 'CREDIT' },
  { accountCode: '4010', accountNameEn: 'Managed Brokerage Gross Revenue', accountNameAr: 'إيرادات الوساطة المدارة الإجمالية', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '4020', accountNameEn: 'Marketplace Freight Commission Revenue', accountNameAr: 'إيرادات عمولة سوق الشحن', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '4025', accountNameEn: 'Direct Truck Rental Platform Revenue', accountNameAr: 'إيرادات منصة تأجير الشاحنات المباشر', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '4030', accountNameEn: 'QuickPay Instant Settlement Fee Revenue (2.5%)', accountNameAr: 'إيرادات رسوم السداد السريع 2.5%', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '4035', accountNameEn: 'WMS Storage & Fulfillment Revenue', accountNameAr: 'إيرادات التخزين وإدارة المستودعات', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '4040', accountNameEn: 'SaaS & White-Label Subscription Revenue', accountNameAr: 'إيرادات اشتراكات المنصة والعلامة البيضاء', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '4100', accountNameEn: 'Realized & Unrealized FX Gain', accountNameAr: 'أرباح فروقات العملة المحققة وغير المحققة', category: 'REVENUE', normalBalance: 'CREDIT' },
  { accountCode: '5010', accountNameEn: 'Carrier Linehaul Settlement Cost', accountNameAr: 'تكلفة تسوية النقل للناقلين', category: 'EXPENSE', normalBalance: 'DEBIT' },
  { accountCode: '5100', accountNameEn: 'FX Conversion & Treasury Spread Expense', accountNameAr: 'مصروفات فروقات العملة والتحويل', category: 'EXPENSE', normalBalance: 'DEBIT' },
  { accountCode: '6100', accountNameEn: 'Payment Gateway & Operations Expense', accountNameAr: 'مصروفات بوابات الدفع والعمليات', category: 'EXPENSE', normalBalance: 'DEBIT' },
];

const globalForAdminStore = globalThis as unknown as { __truckerAdminStoreV1?: AdminStoreState };

export function getAdminStore(): AdminStoreState {
  if (!globalForAdminStore.__truckerAdminStoreV1) {
    const now = Date.now();
    const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();
    const demoEnabled = isDemoMockDataEnabled();

    if (!demoEnabled) {
      globalForAdminStore.__truckerAdminStoreV1 = {
        subUsers: [],
        drivers: [],
        warehouses: [],
        contractLanes: [],
        shipperPolicies: {},
        kybQueue: [],
        disputes: [],
        pricingConfig: {
          managedBrokerageMarginFloorBps: 1000,
          managedBrokerageMarginTargetBps: 1450,
          marketplaceCommissionBps: 350,
          quickpayFeeBps: 250,
          maxFuelAdvancePct: 40,
          detentionHourlyRateCents: 7500,
          detentionFreeHours: 2,
          updatedAt: hoursAgo(24),
          updatedBy: 'Trucker OS Platform Admin',
        },
        fxHistory: [
          {
            id: 'fxh-001',
            currencyCode: 'YER_ADEN',
            previousRatePerUsd: 2040,
            newRatePerUsd: 2050,
            source: 'ADEN_TREASURY_DESK',
            publishedBy: 'Trucker OS Platform Admin',
            publishedAt: hoursAgo(36),
          },
          {
            id: 'fxh-002',
            currencyCode: 'YER_SANAA',
            previousRatePerUsd: 534,
            newRatePerUsd: 535,
            source: 'SANAA_TREASURY_DESK',
            publishedBy: 'Trucker OS Platform Admin',
            publishedAt: hoursAgo(36),
          },
          {
            id: 'fxh-003',
            currencyCode: 'SAR',
            previousRatePerUsd: 3.75,
            newRatePerUsd: 3.75,
            source: 'SAMA_PEG_ORACLE',
            publishedBy: 'Trucker OS Platform Admin',
            publishedAt: hoursAgo(48),
          },
        ],
        tenantGovernance: {},
        gatewayConfig: {
          whatsappMetaCloudEnabled: true,
          whatsappTwilioFallbackEnabled: true,
          emailSmtpEnabled: true,
          inAppRealtimeEnabled: true,
          enforce2faOnSuperAdminMutations: true,
          enforce2faOnCarrierPayouts: true,
          updatedAt: hoursAgo(18),
        },
        auditLogs: [],
      };
    } else {
      globalForAdminStore.__truckerAdminStoreV1 = {
      subUsers: [
        {
          id: 'sub-flt-001',
          tenantSlug: 'al-saeed-overland',
          portalKind: 'FLEET',
          fullNameEn: 'Yousef Al-Ansi',
          fullNameAr: 'يوسف العنسي',
          email: 'dispatch@alsaeed-freight.ye',
          phone: '+967771224401',
          roleTitle: 'DISPATCHER',
          status: 'ACTIVE',
          fleetPermissions: {
            fleet: 'WRITE',
            loadsBidding: 'APPROVE',
            liveGps: 'WRITE',
            epodDocs: 'WRITE',
            payoutsQuickpay: 'READ',
          },
          lastActiveAt: hoursAgo(1.2),
        },
        {
          id: 'sub-flt-002',
          tenantSlug: 'al-saeed-overland',
          portalKind: 'FLEET',
          fullNameEn: 'Nabil Al-Maktari',
          fullNameAr: 'نبيل المقطري',
          email: 'finance@alsaeed-freight.ye',
          phone: '+967771224402',
          roleTitle: 'ACCOUNTANT',
          status: 'ACTIVE',
          fleetPermissions: {
            fleet: 'READ',
            loadsBidding: 'READ',
            liveGps: 'READ',
            epodDocs: 'APPROVE',
            payoutsQuickpay: 'APPROVE',
          },
          lastActiveAt: hoursAgo(3.5),
        },
        {
          id: 'sub-shp-001',
          tenantSlug: 'yemen-grain-traders',
          portalKind: 'SHIPPER',
          fullNameEn: 'Mona Al-Zubairi',
          fullNameAr: 'منى الزبيري',
          email: 'warehouses@yemengrain.ye',
          phone: '+967777889912',
          roleTitle: 'WAREHOUSE_MANAGER',
          status: 'ACTIVE',
          warehouseScopeCodes: ['WH-HOD-01', 'WH-SAH-02'],
          shipperPermissions: {
            shipments: 'WRITE',
            warehouses: 'APPROVE',
            procurement: 'READ',
            escrowFinance: 'READ',
            epodAudit: 'APPROVE',
          },
          lastActiveAt: hoursAgo(0.8),
        },
        {
          id: 'sub-shp-002',
          tenantSlug: 'yemen-grain-traders',
          portalKind: 'SHIPPER',
          fullNameEn: 'Tariq Ba-Salama',
          fullNameAr: 'طارق باسلامة',
          email: 'treasury@yemengrain.ye',
          phone: '+967777889915',
          roleTitle: 'ACCOUNTANT',
          status: 'ACTIVE',
          warehouseScopeCodes: ['WH-ADE-03', 'WH-HOD-01', 'WH-SAH-02'],
          shipperPermissions: {
            shipments: 'READ',
            warehouses: 'READ',
            procurement: 'APPROVE',
            escrowFinance: 'APPROVE',
            epodAudit: 'READ',
          },
          lastActiveAt: hoursAgo(4.2),
        },
        {
          id: 'sub-shp-003',
          tenantSlug: 'al-saeed-overland',
          portalKind: 'SHIPPER',
          fullNameEn: 'Hisham Al-Aghbari',
          fullNameAr: 'هشام الأغبري',
          email: 'brokerage@alsaeed-freight.ye',
          phone: '+967771224409',
          roleTitle: 'BROKER_AGENT',
          status: 'ACTIVE',
          warehouseScopeCodes: ['WH-ALS-01'],
          shipperPermissions: {
            shipments: 'APPROVE',
            warehouses: 'WRITE',
            procurement: 'APPROVE',
            escrowFinance: 'WRITE',
            epodAudit: 'APPROVE',
          },
          lastActiveAt: hoursAgo(2.0),
        },
      ],
      drivers: [
        {
          id: 'drv-001',
          tenantSlug: 'al-saeed-overland',
          fullNameEn: 'Saleh Al-Haddad',
          fullNameAr: 'صالح الحداد',
          phone: '+967771223344',
          licenseNumber: 'YE-HVY-8821',
          licenseExpiresAt: '2027-08-30',
          gccBorderPermit: true,
          complianceVerified: true,
          assignedTruckId: 'trk-001',
          assignedTruckPlate: 'YE-SAN-41092',
          status: 'ACTIVE',
          completedTrips: 148,
          onTimeRatePct: 97.4,
          safetyScorePct: 98.2,
        },
        {
          id: 'drv-002',
          tenantSlug: 'al-saeed-overland',
          fullNameEn: 'Ali Al-Shami',
          fullNameAr: 'علي الشامي',
          phone: '+967772901122',
          licenseNumber: 'YE-HVY-5520',
          licenseExpiresAt: '2027-03-15',
          gccBorderPermit: false,
          complianceVerified: true,
          assignedTruckId: 'trk-004',
          assignedTruckPlate: 'YE-HOD-30518',
          status: 'ON_TRIP',
          completedTrips: 94,
          onTimeRatePct: 95.1,
          safetyScorePct: 96.8,
        },
        {
          id: 'drv-003',
          tenantSlug: 'hadramout-exports',
          fullNameEn: 'Majed Ba-Wazir',
          fullNameAr: 'ماجد باوزير',
          phone: '+967733445566',
          licenseNumber: 'YE-HVY-4410',
          licenseExpiresAt: '2027-11-10',
          gccBorderPermit: true,
          complianceVerified: true,
          assignedTruckId: 'trk-002',
          assignedTruckPlate: 'YE-ADE-88214',
          status: 'ON_TRIP',
          completedTrips: 112,
          onTimeRatePct: 98.1,
          safetyScorePct: 99.0,
        },
      ],
      warehouses: [
        {
          id: 'wh-001',
          tenantSlug: 'yemen-grain-traders',
          code: 'WH-HOD-01',
          nameEn: 'Al Hudaydah Silo & Bulk Terminal',
          nameAr: 'صوامع ومحطة الحديدة للغلال',
          hubCode: 'YE-HOD',
          cityEn: 'Al Hudaydah',
          cityAr: 'الحديدة',
          dockCount: 8,
          geofenceRadiusMeters: 805,
          latitude: 14.798,
          longitude: 42.9545,
          managerName: 'Mona Al-Zubairi',
          active: true,
        },
        {
          id: 'wh-002',
          tenantSlug: 'yemen-grain-traders',
          code: 'WH-SAH-02',
          nameEn: "Sana'a Industrial Distribution Hub",
          nameAr: 'مركز التوزيع الصناعي — صنعاء',
          hubCode: 'YE-SAH',
          cityEn: "Sana'a",
          cityAr: 'صنعاء',
          dockCount: 12,
          geofenceRadiusMeters: 805,
          latitude: 15.3694,
          longitude: 44.191,
          managerName: 'Khaled Al-Sharabi',
          active: true,
        },
        {
          id: 'wh-003',
          tenantSlug: 'yemen-grain-traders',
          code: 'WH-ADE-03',
          nameEn: 'Aden Free Zone Bonded Depot',
          nameAr: 'مستودع المنطقة الحرة الجمركي — عدن',
          hubCode: 'YE-ADE',
          cityEn: 'Aden Port',
          cityAr: 'ميناء عدن',
          dockCount: 6,
          geofenceRadiusMeters: 805,
          latitude: 12.7855,
          longitude: 45.0187,
          managerName: 'Tariq Ba-Salama',
          active: true,
        },
        {
          id: 'wh-004',
          tenantSlug: 'al-saeed-overland',
          code: 'WH-ALS-01',
          nameEn: 'Al-Saeed Cross-Dock & 3PL Yard',
          nameAr: 'ساحة العبور والمستودعات اللوجستية — السعيد',
          hubCode: 'YE-ADE',
          cityEn: 'Aden Port',
          cityAr: 'ميناء عدن',
          dockCount: 5,
          geofenceRadiusMeters: 805,
          latitude: 12.7912,
          longitude: 45.0241,
          managerName: 'Hisham Al-Aghbari',
          active: true,
        },
      ],
      contractLanes: [
        {
          id: 'lane-001',
          tenantSlug: 'yemen-grain-traders',
          originHubCode: 'YE-HOD',
          destinationHubCode: 'YE-SAH',
          equipmentType: 'FLATBED_12M',
          contractRateCents: 140000,
          preferredCarrierSlug: 'al-saeed-overland',
          preferredCarrierNameEn: 'Al-Saeed Overland Freight',
          preferredCarrierNameAr: 'شركة السعيد للنقل البري واللوجستيات',
          active: true,
        },
        {
          id: 'lane-002',
          tenantSlug: 'yemen-grain-traders',
          originHubCode: 'YE-ADE',
          destinationHubCode: 'YE-TAI',
          equipmentType: 'CONTAINER_CHASSIS_40FT',
          contractRateCents: 118000,
          preferredCarrierSlug: 'al-saeed-overland',
          preferredCarrierNameEn: 'Al-Saeed Overland Freight',
          preferredCarrierNameAr: 'شركة السعيد للنقل البري واللوجستيات',
          active: true,
        },
        {
          id: 'lane-003',
          tenantSlug: 'al-saeed-overland',
          originHubCode: 'SA-JED',
          destinationHubCode: 'YE-ADE',
          equipmentType: 'REEFER_53',
          contractRateCents: 375000,
          preferredCarrierSlug: 'hadramout-exports',
          preferredCarrierNameEn: 'Hadramout Cold-Chain & Exports',
          preferredCarrierNameAr: 'حضرموت للتصدير وسلاسل التبريد',
          active: true,
        },
      ],
      shipperPolicies: {
        'yemen-grain-traders': {
          tenantSlug: 'yemen-grain-traders',
          autoApproveThresholdCents: 150000,
          dualSignoffThresholdCents: 350000,
          allowedBookingModes: ['PUBLIC_BID', 'DIRECT_RENTAL', 'MANAGED_RATE'],
          preferredCarrierSlugs: ['al-saeed-overland', 'hadramout-exports'],
          requireEpodBeforeRelease: true,
          prepaidWalletBalanceCents: 2850000,
          creditLimitCents: 5000000,
          supportPhone: '+967777889900',
          supportEmail: 'logistics@yemengrain.ye',
          brandPrimaryColor: '#059669',
          brandAccentColor: '#f59e0b',
          taglineEn: 'Verified Bulk Commodity & Food Security Corridors',
          taglineAr: 'ممرات إمداد الحبوب والأمن الغذائي الموثقة',
        },
        'al-saeed-overland': {
          tenantSlug: 'al-saeed-overland',
          autoApproveThresholdCents: 250000,
          dualSignoffThresholdCents: 500000,
          allowedBookingModes: ['PUBLIC_BID', 'DIRECT_RENTAL', 'MANAGED_RATE'],
          preferredCarrierSlugs: ['hadramout-exports', 'gulf-corridor-logistics'],
          requireEpodBeforeRelease: true,
          prepaidWalletBalanceCents: 1920000,
          creditLimitCents: 6000000,
          supportPhone: '+967771223344',
          supportEmail: 'ops@alsaeed-freight.ye',
          brandPrimaryColor: '#f59e0b',
          brandAccentColor: '#10b981',
          taglineEn: 'Hybrid 3PL Carrier & Corridor Freight Brokerage',
          taglineAr: 'شركة نقل ووساطة لوجستية هجينة لليمن والخليج',
        },
      },
      kybQueue: [
        {
          id: 'kyb-901',
          entityType: 'CARRIER',
          tenantSlug: 'marib-fuel-logistics',
          entityNameEn: 'Marib Energy & Tanker Transport',
          entityNameAr: 'لوجستيات مأرب لنقل الطاقة والصهاريج',
          cityEn: 'Marib',
          cityAr: 'مأرب',
          submittedAt: hoursAgo(9),
          status: 'PENDING',
          checklist: [
            { key: 'cr', labelEn: 'Commercial Registration', labelAr: 'السجل التجاري', verified: true },
            { key: 'hazmat', labelEn: 'Tanker Safety Certificate', labelAr: 'شهادة سلامة الصهاريج', verified: true },
            { key: 'insurance', labelEn: 'Cargo Liability Insurance', labelAr: 'تأمين مسؤولية البضائع', verified: false },
          ],
        },
        {
          id: 'kyb-902',
          entityType: 'SHIPPER',
          tenantSlug: 'taiz-industrial-foods',
          entityNameEn: 'Taiz Industrial Food Group',
          entityNameAr: 'مجموعة تعز للصناعات الغذائية',
          cityEn: 'Taiz',
          cityAr: 'تعز',
          submittedAt: hoursAgo(5),
          status: 'PENDING',
          checklist: [
            { key: 'cr', labelEn: 'Commercial Registration', labelAr: 'السجل التجاري', verified: true },
            { key: 'tax', labelEn: 'Tax & Customs Importer Card', labelAr: 'البطاقة الضريبية والاستيراد', verified: true },
            { key: 'bank', labelEn: 'Escrow Settlement Bank IBAN', labelAr: 'حساب الضمان البنكي', verified: true },
          ],
        },
        {
          id: 'kyb-903',
          entityType: 'TRUCK',
          tenantSlug: 'al-saeed-overland',
          entityNameEn: 'Mercedes Actros 4144 · YE-ADE-77402',
          entityNameAr: 'مرسيدس أكتروس 4144 · YE-ADE-77402',
          cityEn: 'Aden Port',
          cityAr: 'ميناء عدن',
          submittedAt: hoursAgo(2.5),
          status: 'INFO_REQUESTED',
          checklist: [
            { key: 'plate', labelEn: 'Vehicle Registration Card', labelAr: 'استمارة الشاحنة', verified: true },
            { key: 'eld', labelEn: 'GPS / ELD Device Heartbeat', labelAr: 'تفعيل جهاز التتبع GPS', verified: true },
            { key: 'visa', labelEn: 'Al Wadeeah Border Permit', labelAr: 'تصريح منفذ الوديعة', verified: false },
          ],
          reviewerNotes: 'Awaiting renewed Al Wadeeah GCC border permit scan.',
        },
      ],
      disputes: [
        {
          id: 'dsp-401',
          referenceCode: 'DSP-2026-401',
          kind: 'DISPUTE_DETENTION',
          targetType: 'SHIPMENT',
          targetId: 'shp-002',
          targetLabelEn: 'TRK-GCC-2026-1002 · Jeddah → Aden Reefer',
          targetLabelAr: 'TRK-GCC-2026-1002 · براد جدة ← عدن',
          reportedBy: 'Hadramout Cold-Chain Dispatch',
          severity: 'MEDIUM',
          status: 'OPEN',
          summaryEn: 'Carrier reported 3.5h customs queue dwell at Al Wadeeah gate; verifying GPS geofence timestamps.',
          summaryAr: 'أبلغ الناقل عن انتظار 3.5 ساعات في منفذ الوديعة؛ جارٍ مطابقة سجلات GPS والسياج الجغرافي.',
          createdAt: hoursAgo(4),
          updatedAt: hoursAgo(2),
        },
        {
          id: 'dsp-402',
          referenceCode: 'MOD-2026-402',
          kind: 'DOUBLE_BROKER_FLAG',
          targetType: 'SHIPMENT',
          targetId: 'shp-001',
          targetLabelEn: 'TRK-YE-2026-1001 · Al Hudaydah → Sanaa Wheat',
          targetLabelAr: 'TRK-YE-2026-1001 · قمح الحديدة ← صنعاء',
          reportedBy: 'Automated Marketplace Guard',
          severity: 'LOW',
          status: 'OPEN',
          summaryEn: 'Duplicate corridor rate pattern flagged for manual broker authority check.',
          summaryAr: 'تم رصد تطابق سعر مكرر للمراجعة اليدوية لصلاحية الوساطة.',
          createdAt: hoursAgo(6),
          updatedAt: hoursAgo(6),
        },
      ],
      pricingConfig: {
        managedBrokerageMarginFloorBps: 1000, // 10.00% floor
        managedBrokerageMarginTargetBps: 1450, // 14.50% target (~13%–15.5%)
        marketplaceCommissionBps: 350, // 3.50% Starter base take-rate (GL 4020)
        quickpayFeeBps: 250, // 2.50% Starter base 48h QuickPay fee (GL 4030)
        maxFuelAdvancePct: 40, // Hard 40% cap (GL 1150)
        detentionHourlyRateCents: 7500,
        detentionFreeHours: 2,
        updatedAt: hoursAgo(24),
        updatedBy: 'Trucker OS Platform Admin',
      },
      fxHistory: [
        {
          id: 'fxh-001',
          currencyCode: 'YER_ADEN',
          previousRatePerUsd: 2040,
          newRatePerUsd: 2050,
          source: 'ADEN_TREASURY_DESK',
          publishedBy: 'Trucker OS Platform Admin',
          publishedAt: hoursAgo(36),
        },
        {
          id: 'fxh-002',
          currencyCode: 'YER_SANAA',
          previousRatePerUsd: 534,
          newRatePerUsd: 535,
          source: 'SANAA_TREASURY_DESK',
          publishedBy: 'Trucker OS Platform Admin',
          publishedAt: hoursAgo(36),
        },
        {
          id: 'fxh-003',
          currencyCode: 'SAR',
          previousRatePerUsd: 3.75,
          newRatePerUsd: 3.75,
          source: 'SAMA_PEG_ORACLE',
          publishedBy: 'Trucker OS Platform Admin',
          publishedAt: hoursAgo(48),
        },
      ],
      tenantGovernance: {
        'al-saeed-overland': {
          status: 'ACTIVE',
          creditLimitCents: 6000000,
          featureFlags: {
            wms_enabled: true,
            quickpay_enabled: true,
            direct_rental_enabled: true,
            hybrid_mode: true,
          },
        },
        'yemen-grain-traders': {
          status: 'ACTIVE',
          creditLimitCents: 5000000,
          featureFlags: {
            wms_enabled: true,
            quickpay_enabled: false,
            direct_rental_enabled: true,
            hybrid_mode: false,
          },
        },
        'hadramout-exports': {
          status: 'ACTIVE',
          creditLimitCents: 4500000,
          featureFlags: {
            wms_enabled: true,
            quickpay_enabled: true,
            direct_rental_enabled: true,
            hybrid_mode: true,
          },
        },
        'gulf-corridor-logistics': {
          status: 'ACTIVE',
          creditLimitCents: 8000000,
          featureFlags: {
            wms_enabled: false,
            quickpay_enabled: true,
            direct_rental_enabled: true,
            hybrid_mode: false,
          },
        },
      },
      gatewayConfig: {
        whatsappMetaCloudEnabled: true,
        whatsappTwilioFallbackEnabled: true,
        emailSmtpEnabled: true,
        inAppRealtimeEnabled: true,
        enforce2faOnSuperAdminMutations: true,
        enforce2faOnCarrierPayouts: true,
        updatedAt: hoursAgo(18),
      },
      auditLogs: [
        {
          id: 'aud-001',
          timestamp: hoursAgo(24),
          actorUserId: 'usr-admin-003',
          actorName: 'Trucker OS Platform Admin',
          actorRole: 'SUPER_ADMIN',
          scope: 'SUPER_ADMIN',
          action: 'PRICING_POLICY_VERIFIED',
          targetType: 'PRICING_CONFIG',
          targetId: 'global-guardrails',
          summaryEn: 'Verified 3.5% Starter marketplace take-rate, 2.5% QuickPay fee, 14.5% brokerage target spread, and 40% fuel advance ceiling.',
          summaryAr: 'تم توثيق عمولة السوق الأساسية 3.5% ورسوم السداد السريع 2.5% وهامش الوساطة 14.5% وسقف سلفة الوقود 40%.',
          twoFactorVerified: true,
          clientIp: '127.0.0.1',
        },
        {
          id: 'aud-002',
          timestamp: hoursAgo(12),
          actorUserId: 'usr-platops-004',
          actorName: 'Sara Al-Maqtari (Platform Ops)',
          actorRole: 'PLATFORM_OPS',
          scope: 'PLATFORM_ADMIN',
          action: 'KYB_INFO_REQUESTED',
          targetType: 'TRUCK',
          targetId: 'kyb-903',
          summaryEn: 'Requested updated Al Wadeeah GCC border permit for truck YE-ADE-77402.',
          summaryAr: 'تم طلب نسخة محدثة لتصريح منفذ الوديعة للشاحنة YE-ADE-77402.',
          twoFactorVerified: false,
          clientIp: '127.0.0.1',
        },
      ],
    };
    }

    const persisted = loadEnterpriseState();
    const adminStore = globalForAdminStore.__truckerAdminStoreV1;
    if (demoEnabled) {
      syncAdminStoreFromSqlite(adminStore);
    }
    for (const [slug, gov] of Object.entries(persisted.tenantGovernance)) {
      if (!demoEnabled && (SEEDED_PLACEHOLDER_TENANT_SLUGS.has(slug.toLowerCase()) || slug.toLowerCase().startsWith('smoke-'))) {
        continue;
      }
      adminStore.tenantGovernance[slug] = gov;
    }
    for (const [slug, pol] of Object.entries(persisted.shipperPolicies)) {
      if (!demoEnabled && (SEEDED_PLACEHOLDER_TENANT_SLUGS.has(slug.toLowerCase()) || slug.toLowerCase().startsWith('smoke-'))) {
        continue;
      }
      adminStore.shipperPolicies[slug] = {
        ...(adminStore.shipperPolicies[slug] || {}),
        ...(pol as ShipperProcurementPolicy),
      };
    }
  }
  return globalForAdminStore.__truckerAdminStoreV1;
}

/**
 * Hydrates persisted driver_profiles and tenant sub-users from SQLite (`trucker_prod.db` read-only)
 * without exposing national IDs or password hashes.
 */
export function syncAdminStoreFromSqlite(adminStore: AdminStoreState): void {
  const snapshot = loadSqliteSnapshot();
  if (!snapshot) return;
  const demoEnabled = isDemoMockDataEnabled();
  const isScrubbedDemoSlug = (raw?: string | null): boolean => {
    const s = (raw || '').trim().toLowerCase();
    return Boolean(s && (SEEDED_PLACEHOLDER_TENANT_SLUGS.has(s) || s.startsWith('smoke-')));
  };

  // 0. Sync tenant governance status from SQLite tenants (including suspended / pending KYB)
  for (const row of snapshot.tenants) {
    if (!demoEnabled && isScrubbedDemoSlug(row.slug)) continue;
    const dbStatus: 'ACTIVE' | 'SUSPENDED' | 'PENDING_KYB' = !row.is_active
      ? 'SUSPENDED'
      : !row.kyc_verified
        ? 'PENDING_KYB'
        : 'ACTIVE';
    const existingGov = adminStore.tenantGovernance[row.slug];
    if (existingGov) {
      existingGov.status = dbStatus;
    } else {
      let dualRole = false;
      try {
        const parsed = row.branding_config ? (JSON.parse(row.branding_config) as Record<string, unknown>) : {};
        dualRole = Boolean(parsed.dual_role_enabled);
      } catch {
        dualRole = false;
      }
      adminStore.tenantGovernance[row.slug] = {
        status: dbStatus,
        creditLimitCents: 2_500_000,
        featureFlags: {
          wms_enabled: true,
          quickpay_enabled: true,
          direct_rental_enabled: true,
          hybrid_mode: dualRole,
        },
      };
    }
  }

  // 1. Merge persisted driver_profiles by licenseNumber
  for (const row of snapshot.drivers) {
    const licUpper = row.heavy_license_number.trim().toUpperCase();
    const existing = adminStore.drivers.find(
      (d) => d.licenseNumber.trim().toUpperCase() === licUpper
    );
    const derivedStatus: DriverRosterRecord['status'] =
      row.truck_status === 'EN_ROUTE_LOADED'
        ? 'ON_TRIP'
        : row.truck_status === 'MAINTENANCE' || row.truck_status === 'NOT_AVAILABLE'
          ? 'OFF_DUTY'
          : 'ACTIVE';
    const expiryDate = row.license_expiry_date
      ? row.license_expiry_date.slice(0, 10)
      : '2027-08-30';

    if (existing) {
      existing.tenantSlug = row.tenant_slug;
      existing.fullNameEn = row.full_name_en;
      existing.fullNameAr = row.full_name_ar;
      existing.phone = row.phone_e164;
      existing.licenseExpiresAt = expiryDate;
      existing.gccBorderPermit = Boolean(row.gcc_border_permit_valid);
      existing.completedTrips = Number(row.completed_trips_count) || existing.completedTrips;
      if (row.assigned_truck_plate) existing.assignedTruckPlate = row.assigned_truck_plate;
    } else {
      adminStore.drivers.push({
        id: row.id,
        tenantSlug: row.tenant_slug,
        fullNameEn: row.full_name_en,
        fullNameAr: row.full_name_ar,
        phone: row.phone_e164,
        licenseNumber: licUpper,
        licenseExpiresAt: expiryDate,
        gccBorderPermit: Boolean(row.gcc_border_permit_valid),
        complianceVerified: true,
        assignedTruckId: row.assigned_truck_id || undefined,
        assignedTruckPlate: row.assigned_truck_plate || undefined,
        status: derivedStatus,
        completedTrips: Number(row.completed_trips_count) || 0,
        onTimeRatePct: 97.0,
        safetyScorePct: Math.min(100, Math.round((Number(row.rating_avg) || 4.9) * 20 * 10) / 10),
      });
    }
  }

  // 2. Merge persisted org sub-users by email
  const subUserRoles = new Set([
    'DISPATCHER',
    'ACCOUNTANT',
    'BROKER_AGENT',
    'WAREHOUSE_MANAGER',
    'WAREHOUSE_SUPERVISOR',
    'SHIPPER_MANAGER',
    'CARRIER_ADMIN',
  ]);
  for (const row of snapshot.users) {
    const roleUpper = (row.role || '').toUpperCase();
    if (!subUserRoles.has(roleUpper)) continue;
    const emailLower = row.email.trim().toLowerCase();
    const existing = adminStore.subUsers.find(
      (s) => s.email.trim().toLowerCase() === emailLower
    );
    if (existing) {
      existing.fullNameEn = row.full_name_en;
      existing.fullNameAr = row.full_name_ar;
      existing.phone = row.phone_e164;
      existing.tenantSlug = row.tenant_slug;
    } else {
      const isShipperSide =
        row.tenant_type === 'SHIPPER_ENTERPRISE' ||
        roleUpper === 'WAREHOUSE_MANAGER' ||
        roleUpper === 'WAREHOUSE_SUPERVISOR' ||
        roleUpper === 'SHIPPER_MANAGER';
      adminStore.subUsers.push({
        id: row.id,
        tenantSlug: row.tenant_slug,
        portalKind: isShipperSide ? 'SHIPPER' : 'FLEET',
        fullNameEn: row.full_name_en,
        fullNameAr: row.full_name_ar,
        email: row.email,
        phone: row.phone_e164,
        roleTitle: roleUpper,
        status: row.is_active ? 'ACTIVE' : 'SUSPENDED',
        ...(isShipperSide
          ? {
              shipperPermissions: {
                shipments: 'WRITE',
                warehouses: 'WRITE',
                procurement: 'READ',
                escrowFinance: roleUpper === 'ACCOUNTANT' ? 'APPROVE' : 'READ',
                epodAudit: 'READ',
              },
            }
          : {
              fleetPermissions: {
                fleet: 'WRITE',
                loadsBidding: 'WRITE',
                liveGps: 'READ',
                epodDocs: 'WRITE',
                payoutsQuickpay: roleUpper === 'ACCOUNTANT' ? 'APPROVE' : 'READ',
              },
            }),
        lastActiveAt: new Date().toISOString(),
      });
    }
  }
}

export function appendAdminAuditLog(entry: Omit<AdminAuditLogEntry, 'id' | 'timestamp'>): AdminAuditLogEntry {
  const adminStore = getAdminStore();
  const full: AdminAuditLogEntry = {
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  adminStore.auditLogs.unshift(full);
  if (adminStore.auditLogs.length > 500) {
    adminStore.auditLogs.length = 500;
  }
  return full;
}

export function ensureShipperPolicy(tenantSlug: string): ShipperProcurementPolicy {
  const adminStore = getAdminStore();
  if (!adminStore.shipperPolicies[tenantSlug]) {
    const store = getStore();
    const tenant = store.tenants.find((x) => x.slug === tenantSlug);
    adminStore.shipperPolicies[tenantSlug] = {
      tenantSlug,
      autoApproveThresholdCents: 150000,
      dualSignoffThresholdCents: 350000,
      allowedBookingModes: ['PUBLIC_BID', 'DIRECT_RENTAL', 'MANAGED_RATE'],
      preferredCarrierSlugs: [],
      requireEpodBeforeRelease: true,
      prepaidWalletBalanceCents: 1000000,
      creditLimitCents: 3000000,
      supportPhone: tenant?.contact_phone || '+967777000000',
      supportEmail: tenant?.contact_email || `ops@${tenantSlug}.ye`,
      brandPrimaryColor: tenant?.branding?.primary_color || '#f59e0b',
      brandAccentColor: tenant?.branding?.accent_color || '#10b981',
      taglineEn: tenant?.branding?.tagline_en || 'Verified Corridor Freight Shipper',
      taglineAr: tenant?.branding?.tagline_ar || 'شاحن تجاري موثق على ممرات اليمن والخليج',
    };
  }
  return adminStore.shipperPolicies[tenantSlug];
}

export function ensureTenantGovernance(tenantSlug: string): TenantGovernanceMeta {
  const adminStore = getAdminStore();
  if (!adminStore.tenantGovernance[tenantSlug]) {
    const store = getStore();
    const tenant = store.tenants.find((x) => x.slug === tenantSlug);
    adminStore.tenantGovernance[tenantSlug] = {
      status: tenant?.kyc_verified ? 'ACTIVE' : 'PENDING_KYB',
      creditLimitCents: 2500000,
      featureFlags: {
        wms_enabled: true,
        quickpay_enabled: tenant?.tenant_type !== 'SHIPPER',
        direct_rental_enabled: true,
        hybrid_mode: tenant?.tenant_type === 'HYBRID',
      },
    };
  }
  return adminStore.tenantGovernance[tenantSlug];
}

/**
 * Computes live US GAAP Trial Balance across Chart of Accounts (1010–6100)
 * from all posted immutable double-entry journal lines in integer USD cents.
 */
export function buildTrialBalanceSnapshot(): TrialBalanceSnapshot {
  const store = getStore();
  const map = new Map<string, ChartOfAccountsRow>();

  for (const spec of CHART_OF_ACCOUNTS_CATALOG) {
    map.set(spec.accountCode, {
      ...spec,
      debitCents: 0,
      creditCents: 0,
      netBalanceCents: 0,
    });
  }

  let totalDebitCents = 0;
  let totalCreditCents = 0;

  for (const je of store.journalEntries) {
    for (const line of je.lines) {
      let row = map.get(line.accountCode);
      if (!row) {
        row = {
          accountCode: line.accountCode,
          accountNameEn: line.accountNameEn,
          accountNameAr: line.accountNameAr,
          category: line.accountCode.startsWith('1')
            ? 'ASSET'
            : line.accountCode.startsWith('2')
              ? 'LIABILITY'
              : line.accountCode.startsWith('4')
                ? 'REVENUE'
                : 'EXPENSE',
          normalBalance:
            line.accountCode.startsWith('1') || line.accountCode.startsWith('5') || line.accountCode.startsWith('6')
              ? 'DEBIT'
              : 'CREDIT',
          debitCents: 0,
          creditCents: 0,
          netBalanceCents: 0,
        };
        map.set(line.accountCode, row);
      }
      row.debitCents += line.debitCents;
      row.creditCents += line.creditCents;
      totalDebitCents += line.debitCents;
      totalCreditCents += line.creditCents;
    }
  }

  const accounts = Array.from(map.values())
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode))
    .map((row) => ({
      ...row,
      netBalanceCents:
        row.normalBalance === 'DEBIT'
          ? row.debitCents - row.creditCents
          : row.creditCents - row.debitCents,
    }));

  const imbalanceCents = totalDebitCents - totalCreditCents;
  return {
    generatedAt: new Date().toISOString(),
    totalDebitCents,
    totalCreditCents,
    imbalanceCents,
    isBalanced: imbalanceCents === 0,
    accounts,
  };
}

/**
 * Separates live General Ledger totals cleanly across the 4 Hybrid Revenue streams:
 * - Stream 1: GL 4040 (SaaS & White-Label Subscriptions)
 * - Stream 2: GL 4020 (Open Marketplace & Direct Rental Tech Take-Rate)
 * - Stream 3: GL 4010 minus GL 5010 (Managed Brokerage Net Spread)
 * - Stream 4: GL 4030 (48h QuickPay Fintech Fees) + GL 1150 (Active 40%-capped Fuel Advances)
 */
export function buildHybridRevenueLedgerBreakdown(
  trialBalance: TrialBalanceSnapshot
): HybridRevenueLedgerBreakdown {
  const byCode = (code: string) =>
    trialBalance.accounts.find((a) => a.accountCode === code)?.netBalanceCents ?? 0;

  // Preserve exact signed balances (never clamp with Math.max(0, ...)) so refunds,
  // contra-revenue adjustments, and negative brokerage spreads are never masked.
  const stream1Saas4040Cents = byCode('4040');
  const stream2Marketplace4020Cents = byCode('4020');
  const stream3BrokerageGross4010Cents = byCode('4010');
  const stream3BrokerageCost5010Cents = byCode('5010');
  const stream3BrokerageNetSpreadCents =
    stream3BrokerageGross4010Cents - stream3BrokerageCost5010Cents;
  const stream4FintechQuickpay4030Cents = byCode('4030');
  const fuelAdvancesActive1150Cents = byCode('1150');

  const totalGrossRevenueCents =
    stream1Saas4040Cents +
    stream2Marketplace4020Cents +
    stream3BrokerageGross4010Cents +
    stream4FintechQuickpay4030Cents;

  const totalNetPlatformRevenueCents =
    stream1Saas4040Cents +
    stream2Marketplace4020Cents +
    stream3BrokerageNetSpreadCents +
    stream4FintechQuickpay4030Cents;

  return {
    stream1Saas4040Cents,
    stream2Marketplace4020Cents,
    stream3BrokerageGross4010Cents,
    stream3BrokerageCost5010Cents,
    stream3BrokerageNetSpreadCents,
    stream4FintechQuickpay4030Cents,
    fuelAdvancesActive1150Cents,
    totalGrossRevenueCents,
    totalNetPlatformRevenueCents,
    trialBalanceTotalDebitCents: trialBalance.totalDebitCents,
    trialBalanceTotalCreditCents: trialBalance.totalCreditCents,
    trialBalanceImbalanceCents: trialBalance.imbalanceCents,
    isTrialBalanceZeroDrift: trialBalance.isBalanced && trialBalance.imbalanceCents === 0,
  };
}

export function getRbacPermissionMatrix(): RbacMatrixRow[] {
  return [
    {
      capabilityEn: 'Own Fleet Equipment, Drivers & Sub-Users',
      capabilityAr: 'إدارة الشاحنات والسائقين وفريق الناقل',
      truckAdmin: 'FULL (Tenant-Scoped)',
      shipperAdmin: 'NONE',
      platformAdmin: 'READ / VERIFY',
      superAdmin: 'FULL (Global)',
    },
    {
      capabilityEn: 'Own Warehouses, Geofences, Lanes & Escrow',
      capabilityAr: 'إدارة المستودعات والأسعار والضمان المالي',
      truckAdmin: 'NONE',
      shipperAdmin: 'FULL (Tenant-Scoped)',
      platformAdmin: 'READ / AUDIT',
      superAdmin: 'FULL (Global)',
    },
    {
      capabilityEn: 'KYB/KYC Verification & Dispute Moderation',
      capabilityAr: 'توثيق الشركات ومراقبة السوق والنزاعات',
      truckAdmin: 'NONE',
      shipperAdmin: 'NONE',
      platformAdmin: 'FULL',
      superAdmin: 'FULL',
    },
    {
      capabilityEn: 'Tenant Suspension, Credit Limits & Feature Flags',
      capabilityAr: 'تعليق الشركات والحدود الائتمانية والميزات',
      truckAdmin: 'NONE',
      shipperAdmin: 'NONE',
      platformAdmin: 'ESCALATE ONLY',
      superAdmin: 'FULL (WhatsApp 2FA)',
    },
    {
      capabilityEn: 'Live FX Publishing & Dynamic Pricing Guardrails',
      capabilityAr: 'نشر أسعار الصرف وقواعد العمولات والهامش',
      truckAdmin: 'NONE',
      shipperAdmin: 'NONE',
      platformAdmin: 'READ ONLY',
      superAdmin: 'FULL (WhatsApp 2FA)',
    },
    {
      capabilityEn: 'US GAAP General Ledger & Manual Adjustments',
      capabilityAr: 'دفتر الأستاذ العام والقيود اليدوية المتوازنة',
      truckAdmin: 'OWN STATEMENTS',
      shipperAdmin: 'OWN INVOICES',
      platformAdmin: 'READ AUDIT',
      superAdmin: 'FULL (WhatsApp 2FA)',
    },
  ];
}
