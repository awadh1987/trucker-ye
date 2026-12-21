/**
 * Trucker OS Phase 12 — Canonical 10-Type Tenant Taxonomy & Capability Matrix.
 *
 * Ensures every tenant ONLY sees KPIs, navigation tabs, forms, and primary CTAs
 * matching its `tenant_type`. Non-fleet tenants (such as `UN_NGO_HUMANITARIAN`
 * on `unicef.trucker-ye.online`) never see fleet/truck-registration KPIs or CTAs.
 */

export type CanonicalTenantType =
  | 'SHIPPER_COMMERCIAL'
  | 'UN_NGO_HUMANITARIAN'
  | 'CARRIER_FLEET'
  | 'OWNER_OPERATOR'
  | 'SEA_CARRIER_LINE'
  | 'AIR_CARRIER_CARGO'
  | 'CUSTOMS_BROKER'
  | 'FREIGHT_FORWARDER_3PL'
  | 'WAREHOUSE_OPERATOR'
  | 'PLATFORM_SUPER_ADMIN';

export const CANONICAL_TENANT_TYPES: readonly CanonicalTenantType[] = [
  'SHIPPER_COMMERCIAL',
  'UN_NGO_HUMANITARIAN',
  'CARRIER_FLEET',
  'OWNER_OPERATOR',
  'SEA_CARRIER_LINE',
  'AIR_CARRIER_CARGO',
  'CUSTOMS_BROKER',
  'FREIGHT_FORWARDER_3PL',
  'WAREHOUSE_OPERATOR',
  'PLATFORM_SUPER_ADMIN',
] as const;

export type WorkspaceCapabilityTabId =
  | 'OVERVIEW'
  | 'FLEET'
  | 'USERS'
  | 'OPERATIONS'
  | 'MULTIMODAL'
  | 'TENDERS'
  | 'PROCUREMENT'
  | 'VAULT'
  | 'KYB'
  | 'CHAT'
  | 'BRANDING';

export type TenantKpiMetricKey =
  | 'ACTIVE_TRUCKS'
  | 'TENANT_USERS'
  | 'CLIENT_REQUESTS'
  | 'DB_HEALTH'
  | 'ACTIVE_TENDERS'
  | 'FREIGHT_MANIFESTS'
  | 'CUSTOMS_EXEMPTIONS'
  | 'DONOR_CARGO_BATCHES'
  | 'ACTIVE_SHIPMENTS'
  | 'VESSEL_VOYAGES'
  | 'CONTAINERS_BOOKED'
  | 'AIR_FLIGHTS_AWB'
  | 'COLD_CHAIN_SLOTS'
  | 'CLEARANCE_FILES'
  | 'WH_PALLETS_CBM'
  | 'SLED_ALERTS';

export interface TenantKpiSpec {
  key: TenantKpiMetricKey;
  labelEn: string;
  labelAr: string;
  accent: 'amber' | 'emerald' | 'sky' | 'violet';
}

export type TransportModalityCode = 'ROAD' | 'SEA' | 'AIR' | 'RAIL';
export type EquipmentGroupCode = 'TRUCK' | 'SEA_CONTAINER' | 'AIR_CARGO';
export type TenderIssuerScopeMode = 'UN_NGO' | 'SHIPPER_COMPANY' | 'BOTH' | 'NONE';

export interface TenantCapabilityProfile {
  canonicalType: CanonicalTenantType;
  identityEn: string;
  identityAr: string;
  badgeEn: string;
  badgeAr: string;
  platformFeePct: number;
  showsFleetWidgets: boolean;
  canPublishTenders: boolean;
  canBidOnTenders: boolean;
  /** Pairwise & multi-way (VS) cross-tenant-type isolation controls */
  allowedModes: readonly TransportModalityCode[];
  allowedEquipmentGroups: readonly EquipmentGroupCode[];
  allowedTenderIssuerScope: TenderIssuerScopeMode;
  canSwitchCrossTypeFilters: boolean;
  showsMultiTruckDispatch: boolean;
  showsHrRoleMatrix: boolean;
  showsExemptionControls: boolean;
  showsWarehouseBinSledControls: boolean;
  showsCustomsHsAcdControls: boolean;
  showsSeaVesselBlControls: boolean;
  showsAirUldAwbControls: boolean;
  showsBidderEligibilityBanner: boolean;
  showsFuelAdvanceCtas: boolean;
  enabledTabs: readonly WorkspaceCapabilityTabId[];
  hiddenTabs: readonly WorkspaceCapabilityTabId[];
  primaryCtaEn: string;
  primaryCtaAr: string;
  primaryCtaTab: WorkspaceCapabilityTabId;
  primaryCtaOpensTruckModal: boolean;
  kpis: readonly [TenantKpiSpec, TenantKpiSpec, TenantKpiSpec, TenantKpiSpec];
}

export const TENANT_CAPABILITY_MATRIX: Record<CanonicalTenantType, TenantCapabilityProfile> = {
  SHIPPER_COMMERCIAL: {
    canonicalType: 'SHIPPER_COMMERCIAL',
    identityEn: 'Manufacturer / Importer / Exporter',
    identityAr: 'مصنّع / مستورد / مصدّر تجاري',
    badgeEn: 'Commercial Shipper',
    badgeAr: 'شاحن تجاري',
    platformFeePct: 3.5,
    showsFleetWidgets: false,
    canPublishTenders: true,
    canBidOnTenders: false,
    allowedModes: ['ROAD', 'SEA', 'AIR'],
    allowedEquipmentGroups: ['TRUCK', 'SEA_CONTAINER', 'AIR_CARGO'],
    allowedTenderIssuerScope: 'SHIPPER_COMPANY',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: true,
    showsExemptionControls: false,
    showsWarehouseBinSledControls: false,
    showsCustomsHsAcdControls: true,
    showsSeaVesselBlControls: true,
    showsAirUldAwbControls: true,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: false,
    enabledTabs: ['OVERVIEW', 'OPERATIONS', 'MULTIMODAL', 'TENDERS', 'PROCUREMENT', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['FLEET'],
    primaryCtaEn: '+ New Shipment / RFQ',
    primaryCtaAr: '+ شحنة جديدة / طلب عرض سعر',
    primaryCtaTab: 'PROCUREMENT',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'ACTIVE_SHIPMENTS', labelEn: 'Active Shipments', labelAr: 'الشحنات النشطة', accent: 'amber' },
      { key: 'ACTIVE_TENDERS', labelEn: 'Active Tenders & RFQs', labelAr: 'المناقصات وطلبات العروض', accent: 'sky' },
      { key: 'FREIGHT_MANIFESTS', labelEn: 'Cargo Manifests', labelAr: 'قوائم الشحن والمنافيست', accent: 'violet' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  UN_NGO_HUMANITARIAN: {
    canonicalType: 'UN_NGO_HUMANITARIAN',
    identityEn: 'UN Agency / INGO (0% Fee)',
    identityAr: 'وكالة أممية / منظمة إنسانية (عمولة 0%)',
    badgeEn: 'UN / NGO Humanitarian · 0% Fee',
    badgeAr: 'منظمة أممية / إغاثية · عمولة 0%',
    platformFeePct: 0,
    showsFleetWidgets: false,
    canPublishTenders: true,
    canBidOnTenders: false,
    allowedModes: ['ROAD', 'SEA', 'AIR'],
    allowedEquipmentGroups: ['TRUCK', 'SEA_CONTAINER', 'AIR_CARGO'],
    allowedTenderIssuerScope: 'UN_NGO',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: true,
    showsExemptionControls: true,
    showsWarehouseBinSledControls: true,
    showsCustomsHsAcdControls: true,
    showsSeaVesselBlControls: true,
    showsAirUldAwbControls: true,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: false,
    enabledTabs: ['OVERVIEW', 'TENDERS', 'MULTIMODAL', 'PROCUREMENT', 'OPERATIONS', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['FLEET'],
    primaryCtaEn: '+ Publish Tender / Manifest',
    primaryCtaAr: '+ نشر مناقصة / منافيست شحن',
    primaryCtaTab: 'TENDERS',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'ACTIVE_TENDERS', labelEn: 'Active Tenders', labelAr: 'المناقصات النشطة', accent: 'amber' },
      { key: 'FREIGHT_MANIFESTS', labelEn: 'Freight Manifests', labelAr: 'منافيست الشحن (FM-Sheet)', accent: 'sky' },
      { key: 'CUSTOMS_EXEMPTIONS', labelEn: 'Customs Exemptions', labelAr: 'الإعفاءات الجمركية', accent: 'emerald' },
      { key: 'DONOR_CARGO_BATCHES', labelEn: 'Donor Cargo Batches', labelAr: 'دفعات شحنات المانحين', accent: 'violet' },
    ],
  },
  CARRIER_FLEET: {
    canonicalType: 'CARRIER_FLEET',
    identityEn: 'Trucking / Land Transport Company',
    identityAr: 'شركة نقل بري / أسطول شاحنات',
    badgeEn: 'Carrier Fleet',
    badgeAr: 'أسطول نقل بري',
    platformFeePct: 3.5,
    showsFleetWidgets: true,
    canPublishTenders: false,
    canBidOnTenders: true,
    allowedModes: ['ROAD'],
    allowedEquipmentGroups: ['TRUCK'],
    allowedTenderIssuerScope: 'NONE',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: true,
    showsHrRoleMatrix: true,
    showsExemptionControls: false,
    showsWarehouseBinSledControls: false,
    showsCustomsHsAcdControls: false,
    showsSeaVesselBlControls: false,
    showsAirUldAwbControls: false,
    showsBidderEligibilityBanner: true,
    showsFuelAdvanceCtas: true,
    enabledTabs: ['OVERVIEW', 'FLEET', 'USERS', 'OPERATIONS', 'TENDERS', 'PROCUREMENT', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['MULTIMODAL'],
    primaryCtaEn: '+ Register Truck / Bid',
    primaryCtaAr: '+ تسجيل شاحنة / عطاء',
    primaryCtaTab: 'FLEET',
    primaryCtaOpensTruckModal: true,
    kpis: [
      { key: 'ACTIVE_TRUCKS', labelEn: 'Active Fleet Units', labelAr: 'شاحنات الأسطول النشطة', accent: 'amber' },
      { key: 'TENANT_USERS', labelEn: 'Tenant Users & Drivers', labelAr: 'المستخدمون والسائقون', accent: 'emerald' },
      { key: 'CLIENT_REQUESTS', labelEn: 'Client Portal Requests', labelAr: 'طلبات بوابة العملاء', accent: 'sky' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  OWNER_OPERATOR: {
    canonicalType: 'OWNER_OPERATOR',
    identityEn: 'Single-Truck Owner / Independent Driver',
    identityAr: 'مالك شاحنة فردي / سائق مستقل',
    badgeEn: 'Owner-Operator',
    badgeAr: 'سائق مستقل / مالك شاحنة',
    platformFeePct: 3.5,
    showsFleetWidgets: true,
    canPublishTenders: false,
    canBidOnTenders: true,
    allowedModes: ['ROAD'],
    allowedEquipmentGroups: ['TRUCK'],
    allowedTenderIssuerScope: 'NONE',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: false,
    showsExemptionControls: false,
    showsWarehouseBinSledControls: false,
    showsCustomsHsAcdControls: false,
    showsSeaVesselBlControls: false,
    showsAirUldAwbControls: false,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: true,
    enabledTabs: ['OVERVIEW', 'FLEET', 'OPERATIONS', 'TENDERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['USERS', 'PROCUREMENT', 'MULTIMODAL'],
    primaryCtaEn: '+ Find Load',
    primaryCtaAr: '+ ابحث عن حمولة',
    primaryCtaTab: 'OPERATIONS',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'ACTIVE_TRUCKS', labelEn: 'My Registered Truck', labelAr: 'شاحنتي المسجلة', accent: 'amber' },
      { key: 'ACTIVE_SHIPMENTS', labelEn: 'Assigned Loads', labelAr: 'الحمولات المسندة', accent: 'sky' },
      { key: 'CLIENT_REQUESTS', labelEn: 'Direct Rental Requests', labelAr: 'طلبات التأجير المباشر', accent: 'violet' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  SEA_CARRIER_LINE: {
    canonicalType: 'SEA_CARRIER_LINE',
    identityEn: 'Ocean Shipping Line / NVOCC',
    identityAr: 'خط ملاحي بحري / مشغل حاويات NVOCC',
    badgeEn: 'Sea Carrier Line',
    badgeAr: 'خط شحن بحري',
    platformFeePct: 2.5,
    showsFleetWidgets: false,
    canPublishTenders: false,
    canBidOnTenders: true,
    allowedModes: ['SEA'],
    allowedEquipmentGroups: ['SEA_CONTAINER'],
    allowedTenderIssuerScope: 'NONE',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: true,
    showsExemptionControls: false,
    showsWarehouseBinSledControls: false,
    showsCustomsHsAcdControls: false,
    showsSeaVesselBlControls: true,
    showsAirUldAwbControls: false,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: false,
    enabledTabs: ['OVERVIEW', 'MULTIMODAL', 'OPERATIONS', 'TENDERS', 'PROCUREMENT', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['FLEET'],
    primaryCtaEn: '+ Publish Voyage / B/L',
    primaryCtaAr: '+ نشر رحلة بحرية / بوليصة شحن',
    primaryCtaTab: 'MULTIMODAL',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'VESSEL_VOYAGES', labelEn: 'Active Vessel Voyages', labelAr: 'الرحلات البحرية النشطة', accent: 'sky' },
      { key: 'CONTAINERS_BOOKED', labelEn: 'Containers & B/Ls', labelAr: 'الحاويات وبوالص الشحن', accent: 'amber' },
      { key: 'FREIGHT_MANIFESTS', labelEn: 'Vessel Manifests', labelAr: 'منافيست السفن', accent: 'violet' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  AIR_CARRIER_CARGO: {
    canonicalType: 'AIR_CARRIER_CARGO',
    identityEn: 'Airline Cargo / GSA',
    identityAr: 'شحن جوي / وكيل مبيعات عام GSA',
    badgeEn: 'Air Carrier Cargo',
    badgeAr: 'ناقل شحن جوي',
    platformFeePct: 2.5,
    showsFleetWidgets: false,
    canPublishTenders: false,
    canBidOnTenders: true,
    allowedModes: ['AIR'],
    allowedEquipmentGroups: ['AIR_CARGO'],
    allowedTenderIssuerScope: 'NONE',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: true,
    showsExemptionControls: false,
    showsWarehouseBinSledControls: false,
    showsCustomsHsAcdControls: false,
    showsSeaVesselBlControls: false,
    showsAirUldAwbControls: true,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: false,
    enabledTabs: ['OVERVIEW', 'MULTIMODAL', 'OPERATIONS', 'TENDERS', 'PROCUREMENT', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['FLEET'],
    primaryCtaEn: '+ Publish Flight / e-AWB',
    primaryCtaAr: '+ نشر رحلة جوية / بوليصة e-AWB',
    primaryCtaTab: 'MULTIMODAL',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'AIR_FLIGHTS_AWB', labelEn: 'Active Flights & e-AWBs', labelAr: 'الرحلات وبوالص e-AWB', accent: 'sky' },
      { key: 'COLD_CHAIN_SLOTS', labelEn: 'Cold-Chain & ULD Slots', labelAr: 'وحدات ULD وسلسلة التبريد', accent: 'amber' },
      { key: 'FREIGHT_MANIFESTS', labelEn: 'Air Cargo Manifests', labelAr: 'منافيست الشحن الجوي', accent: 'violet' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  CUSTOMS_BROKER: {
    canonicalType: 'CUSTOMS_BROKER',
    identityEn: 'Licensed Customs Clearance Broker',
    identityAr: 'مخلص جمركي مرخص',
    badgeEn: 'Customs Broker',
    badgeAr: 'مخلص جمركي',
    platformFeePct: 2.0,
    showsFleetWidgets: false,
    canPublishTenders: false,
    canBidOnTenders: true,
    allowedModes: ['ROAD', 'SEA', 'AIR'],
    allowedEquipmentGroups: ['TRUCK', 'SEA_CONTAINER', 'AIR_CARGO'],
    allowedTenderIssuerScope: 'NONE',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: true,
    showsExemptionControls: true,
    showsWarehouseBinSledControls: false,
    showsCustomsHsAcdControls: true,
    showsSeaVesselBlControls: true,
    showsAirUldAwbControls: true,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: false,
    enabledTabs: ['OVERVIEW', 'MULTIMODAL', 'OPERATIONS', 'TENDERS', 'PROCUREMENT', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['FLEET'],
    primaryCtaEn: '+ New Clearance File',
    primaryCtaAr: '+ ملف تخليص جمركي جديد',
    primaryCtaTab: 'MULTIMODAL',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'CLEARANCE_FILES', labelEn: 'Active Clearance Files', labelAr: 'ملفات التخليص النشطة', accent: 'amber' },
      { key: 'CUSTOMS_EXEMPTIONS', labelEn: 'Exemption Filings', labelAr: 'ملفات الإعفاءات الجمركية', accent: 'emerald' },
      { key: 'CLIENT_REQUESTS', labelEn: 'Checkpoint Clearances', labelAr: 'تخليص المنافذ ونقاط التفتيش', accent: 'sky' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  FREIGHT_FORWARDER_3PL: {
    canonicalType: 'FREIGHT_FORWARDER_3PL',
    identityEn: 'Dual Shipper+Carrier / 3PL / Broker',
    identityAr: 'وكيل شحن دولي / شريك 3PL مزدوج',
    badgeEn: 'Freight Forwarder 3PL',
    badgeAr: 'شريك 3PL ووكيل شحن',
    platformFeePct: 3.0,
    showsFleetWidgets: true,
    canPublishTenders: true,
    canBidOnTenders: true,
    allowedModes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    allowedEquipmentGroups: ['TRUCK', 'SEA_CONTAINER', 'AIR_CARGO'],
    allowedTenderIssuerScope: 'BOTH',
    canSwitchCrossTypeFilters: true,
    showsMultiTruckDispatch: true,
    showsHrRoleMatrix: true,
    showsExemptionControls: true,
    showsWarehouseBinSledControls: true,
    showsCustomsHsAcdControls: true,
    showsSeaVesselBlControls: true,
    showsAirUldAwbControls: true,
    showsBidderEligibilityBanner: true,
    showsFuelAdvanceCtas: true,
    enabledTabs: ['OVERVIEW', 'FLEET', 'MULTIMODAL', 'OPERATIONS', 'TENDERS', 'PROCUREMENT', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: [],
    primaryCtaEn: '+ New Multimodal Job',
    primaryCtaAr: '+ عملية شحن متعددة الوسائط',
    primaryCtaTab: 'MULTIMODAL',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'ACTIVE_SHIPMENTS', labelEn: 'Multimodal Jobs', labelAr: 'عمليات الشحن المتعددة', accent: 'amber' },
      { key: 'ACTIVE_TRUCKS', labelEn: 'Fleet & Sub-Carriers', labelAr: 'الأسطول والناقلون', accent: 'emerald' },
      { key: 'ACTIVE_TENDERS', labelEn: 'Tenders & RFQs', labelAr: 'المناقصات وعروض الأسعار', accent: 'sky' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  WAREHOUSE_OPERATOR: {
    canonicalType: 'WAREHOUSE_OPERATOR',
    identityEn: 'Bonded / Free-Zone Warehouse',
    identityAr: 'مشغل مستودعات جمركية / منطقة حرة',
    badgeEn: 'Warehouse Operator',
    badgeAr: 'مشغل مستودعات',
    platformFeePct: 2.0,
    showsFleetWidgets: false,
    canPublishTenders: false,
    canBidOnTenders: false,
    allowedModes: ['ROAD'],
    allowedEquipmentGroups: ['TRUCK'],
    allowedTenderIssuerScope: 'NONE',
    canSwitchCrossTypeFilters: false,
    showsMultiTruckDispatch: false,
    showsHrRoleMatrix: true,
    showsExemptionControls: false,
    showsWarehouseBinSledControls: true,
    showsCustomsHsAcdControls: false,
    showsSeaVesselBlControls: false,
    showsAirUldAwbControls: false,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: false,
    enabledTabs: ['OVERVIEW', 'OPERATIONS', 'MULTIMODAL', 'PROCUREMENT', 'USERS', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: ['FLEET', 'TENDERS'],
    primaryCtaEn: '+ Receive GRN / Stock',
    primaryCtaAr: '+ استلام مخزون / سند GRN',
    primaryCtaTab: 'OPERATIONS',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'WH_PALLETS_CBM', labelEn: 'Pallets & CBM Stored', labelAr: 'الطبالي والمتر المكعب', accent: 'amber' },
      { key: 'FREIGHT_MANIFESTS', labelEn: 'GRN & Dispatch Lists', labelAr: 'سندات الاستلام والتسليم', accent: 'sky' },
      { key: 'SLED_ALERTS', labelEn: 'Batch / SLED Expiry', labelAr: 'تنبيهات صلاحية الدفعات', accent: 'violet' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
  PLATFORM_SUPER_ADMIN: {
    canonicalType: 'PLATFORM_SUPER_ADMIN',
    identityEn: 'Trucker OS Control Tower',
    identityAr: 'برج التحكم المركزي — تراكر أُو إس',
    badgeEn: 'Control Tower · Super Admin',
    badgeAr: 'برج التحكم المركزي',
    platformFeePct: 0,
    showsFleetWidgets: true,
    canPublishTenders: true,
    canBidOnTenders: true,
    allowedModes: ['ROAD', 'SEA', 'AIR', 'RAIL'],
    allowedEquipmentGroups: ['TRUCK', 'SEA_CONTAINER', 'AIR_CARGO'],
    allowedTenderIssuerScope: 'BOTH',
    canSwitchCrossTypeFilters: true,
    showsMultiTruckDispatch: true,
    showsHrRoleMatrix: true,
    showsExemptionControls: true,
    showsWarehouseBinSledControls: true,
    showsCustomsHsAcdControls: true,
    showsSeaVesselBlControls: true,
    showsAirUldAwbControls: true,
    showsBidderEligibilityBanner: false,
    showsFuelAdvanceCtas: true,
    enabledTabs: ['OVERVIEW', 'FLEET', 'USERS', 'OPERATIONS', 'MULTIMODAL', 'TENDERS', 'PROCUREMENT', 'VAULT', 'KYB', 'CHAT', 'BRANDING'],
    hiddenTabs: [],
    primaryCtaEn: 'Control Tower',
    primaryCtaAr: 'برج التحكم',
    primaryCtaTab: 'OVERVIEW',
    primaryCtaOpensTruckModal: false,
    kpis: [
      { key: 'ACTIVE_SHIPMENTS', labelEn: 'Platform Shipments', labelAr: 'شحنات المنصة', accent: 'amber' },
      { key: 'ACTIVE_TRUCKS', labelEn: 'Fleet Units', labelAr: 'وحدات الأسطول', accent: 'emerald' },
      { key: 'TENANT_USERS', labelEn: 'Tenant Operators', labelAr: 'مشغلو المؤسسة', accent: 'sky' },
      { key: 'DB_HEALTH', labelEn: 'Isolated PG Status', labelAr: 'حالة القاعدة المعزولة', accent: 'emerald' },
    ],
  },
};

/**
 * Normalize any legacy or canonical tenant_type string (plus optional user role hint)
 * into one of the 10 canonical Phase 12 `CanonicalTenantType` values.
 */
export function normalizeCanonicalTenantType(
  rawTenantType?: string | null,
  roleHint?: string | null
): CanonicalTenantType {
  const key = String(rawTenantType || '').trim().toUpperCase();
  const role = String(roleHint || '').trim().toUpperCase();

  if (key === 'UN_NGO_HUMANITARIAN' || key === 'NGO_HUMANITARIAN' || key === 'UN_NGO' || key === 'NGO') {
    return 'UN_NGO_HUMANITARIAN';
  }
  if (key === 'SHIPPER_COMMERCIAL' || key === 'SHIPPER' || key === 'SHIPPER_ENTERPRISE' || key === 'TRADER_WHOLESALER') {
    return 'SHIPPER_COMMERCIAL';
  }
  if (key === 'OWNER_OPERATOR' || key === 'TRUCKER') {
    return 'OWNER_OPERATOR';
  }
  if (key === 'SEA_CARRIER_LINE' || key === 'SEA_CARRIER' || key === 'OCEAN_LINE' || key === 'NVOCC') {
    return 'SEA_CARRIER_LINE';
  }
  if (key === 'AIR_CARRIER_CARGO' || key === 'AIR_CARRIER' || key === 'AIRLINE_CARGO' || key === 'GSA') {
    return 'AIR_CARRIER_CARGO';
  }
  if (key === 'CUSTOMS_BROKER') {
    return 'CUSTOMS_BROKER';
  }
  if (key === 'FREIGHT_FORWARDER_3PL' || key === 'HYBRID' || key === 'BROKER' || key === 'FREIGHT_BROKER' || key === '3PL') {
    return 'FREIGHT_FORWARDER_3PL';
  }
  if (key === 'WAREHOUSE_OPERATOR' || key === 'WAREHOUSE_3PL' || key === 'WAREHOUSE') {
    return 'WAREHOUSE_OPERATOR';
  }
  if (key === 'PLATFORM_SUPER_ADMIN' || key === 'PLATFORM' || key === 'PLATFORM_OPERATOR') {
    return 'PLATFORM_SUPER_ADMIN';
  }
  if (key === 'CARRIER_FLEET' || key === 'CARRIER' || key === 'FLEET') {
    return 'CARRIER_FLEET';
  }

  // Fallback to role hint if tenant_type is absent
  if (role === 'NGO_ADMIN' || role === 'NGO_LOGISTICS_OFFICER') return 'UN_NGO_HUMANITARIAN';
  if (role === 'CUSTOMS_BROKER') return 'CUSTOMS_BROKER';
  if (role === 'WAREHOUSE_MANAGER' || role === 'WAREHOUSE_SUPERVISOR') return 'WAREHOUSE_OPERATOR';
  if (role === 'SHIPPER_ADMIN' || role === 'SHIPPER_MANAGER') return 'SHIPPER_COMMERCIAL';
  if (role === 'BROKER_AGENT') return 'FREIGHT_FORWARDER_3PL';
  if (role === 'SUPER_ADMIN' || role === 'PLATFORM_OPS') return 'PLATFORM_SUPER_ADMIN';
  if (role === 'DRIVER') return 'OWNER_OPERATOR';

  return 'CARRIER_FLEET';
}

export function getTenantCapabilityProfile(
  rawTenantType?: string | null,
  roleHint?: string | null
): TenantCapabilityProfile {
  const canonical = normalizeCanonicalTenantType(rawTenantType, roleHint);
  return TENANT_CAPABILITY_MATRIX[canonical];
}

export function isTabEnabledForTenant(
  tabId: WorkspaceCapabilityTabId,
  rawTenantType?: string | null,
  roleHint?: string | null
): boolean {
  const profile = getTenantCapabilityProfile(rawTenantType, roleHint);
  return profile.enabledTabs.includes(tabId) && !profile.hiddenTabs.includes(tabId);
}

export function isModalityAllowedForTenant(
  mode: string,
  rawTenantType?: string | null,
  roleHint?: string | null
): boolean {
  const profile = getTenantCapabilityProfile(rawTenantType, roleHint);
  const norm = String(mode || '').trim().toUpperCase();
  const mapped = (norm === 'LAND' ? 'ROAD' : norm) as TransportModalityCode;
  return profile.allowedModes.includes(mapped);
}

export function isEquipmentGroupAllowedForTenant(
  group: EquipmentGroupCode,
  rawTenantType?: string | null,
  roleHint?: string | null
): boolean {
  const profile = getTenantCapabilityProfile(rawTenantType, roleHint);
  return profile.allowedEquipmentGroups.includes(group);
}

export function canTenantIssueTenderType(
  issuerType: 'UN_NGO' | 'SHIPPER_COMPANY',
  rawTenantType?: string | null,
  roleHint?: string | null
): boolean {
  const profile = getTenantCapabilityProfile(rawTenantType, roleHint);
  if (!profile.canPublishTenders) return false;
  if (profile.allowedTenderIssuerScope === 'BOTH') return true;
  return profile.allowedTenderIssuerScope === issuerType;
}

// ============================================================================
// Viewer Persona Framing (10 Canonical Tenant Personas)
// ============================================================================

export type ViewerPersona =
  | 'ISSUER_NGO'
  | 'ISSUER_COMMERCIAL'
  | 'BIDDER_CARRIER'
  | 'OPERATOR_SINGLE_TRUCK'
  | 'OPERATOR_SEA'
  | 'OPERATOR_AIR'
  | 'CLEARANCE_BROKER'
  | 'WAREHOUSE_WH'
  | 'FORWARDER_3PL'
  | 'SUPER_ADMIN';

export const VIEWER_PERSONAS: readonly ViewerPersona[] = [
  'ISSUER_NGO',
  'ISSUER_COMMERCIAL',
  'BIDDER_CARRIER',
  'OPERATOR_SINGLE_TRUCK',
  'OPERATOR_SEA',
  'OPERATOR_AIR',
  'CLEARANCE_BROKER',
  'WAREHOUSE_WH',
  'FORWARDER_3PL',
  'SUPER_ADMIN',
] as const;

export interface ViewerPersonaProfile {
  persona: ViewerPersona;
  canonicalType: CanonicalTenantType;
  roleFraming: 'ISSUER' | 'BIDDER' | 'OPERATOR' | 'DUAL' | 'ADMIN';
  showBidderTruckGateBadge: boolean;
  workspaceBadgeEn: string;
  workspaceBadgeAr: string;
  deskTitleEn: string;
  deskTitleAr: string;
  deskSubtitleEn: string;
  deskSubtitleAr: string;
  controlTabLabelEn: string;
  controlTabLabelAr: string;
  scopeBadgeEn: string;
  scopeBadgeAr: string;
  kpiPrimaryLabelEn: string;
  kpiPrimaryLabelAr: string;
  kpiPrimarySubEn: string;
  kpiPrimarySubAr: string;
  kpiSecondaryLabelEn: string;
  kpiSecondaryLabelAr: string;
  kpiSecondarySubEn: string;
  kpiSecondarySubAr: string;
  kpiAwardSubEn: string;
  kpiAwardSubAr: string;
  kpiPortfolioSubEn: string;
  kpiPortfolioSubAr: string;
  emptyTitleEn: string;
  emptyTitleAr: string;
  emptyDescEn: string;
  emptyDescAr: string;
}

export const VIEWER_PERSONA_PROFILES: Record<ViewerPersona, ViewerPersonaProfile> = {
  ISSUER_NGO: {
    persona: 'ISSUER_NGO',
    canonicalType: 'UN_NGO_HUMANITARIAN',
    roleFraming: 'ISSUER',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Tender Issuer & Evaluation Desk · 0% Fee',
    workspaceBadgeAr: 'مكتب إصدار وتقييم المناقصات الإغاثية · عمولة 0%',
    deskTitleEn: 'Humanitarian Tender Issuer & Evaluation Desk',
    deskTitleAr: 'مكتب إصدار وتقييم المناقصات الإغاثية',
    deskSubtitleEn:
      'Publish multi-lot relief tenders, link FM-Sheet manifests & customs exemptions, evaluate encrypted sealed bids, and execute Maker-Checker awards at 0% platform fee.',
    deskSubtitleAr:
      'أصدر مناقصات الإغاثة متعددة الدفعات، اربط منافيست FM-Sheet والإعفاءات الجمركية، قيّم العطاءات المختومة ونفّذ الترسية بموافقة صانع-مدقق بعمولة 0%.',
    controlTabLabelEn: 'Issued Tenders & Bid Evaluation',
    controlTabLabelAr: 'المناقصات الصادرة وتقييم العطاءات',
    scopeBadgeEn: 'Humanitarian Issuer & Evaluation Desk · 0% Fee',
    scopeBadgeAr: 'مكتب الجهة الطارحة والتقييم الإغاثي · عمولة 0%',
    kpiPrimaryLabelEn: 'Issued Relief Tenders',
    kpiPrimaryLabelAr: 'المناقصات الإغاثية الصادرة',
    kpiPrimarySubEn: '0% Platform Fee · Sealed Envelopes',
    kpiPrimarySubAr: 'عمولة 0% · مظاريف مختومة',
    kpiSecondaryLabelEn: 'Received Sealed Bids & Maker-Checker',
    kpiSecondaryLabelAr: 'العطاءات المختومة وجاهزية الترسية',
    kpiSecondarySubEn: 'Encrypted sealed bids · Two-person Maker-Checker approval',
    kpiSecondarySubAr: 'عطاءات مختومة مشفرة · ترسية بموافقة صانع-مدقق',
    kpiAwardSubEn: 'Maker-Checker Award → PO & Customs Exemptions',
    kpiAwardSubAr: 'ترسية صانع-مدقق ← أمر شراء وإعفاءات جمركية',
    kpiPortfolioSubEn: 'FM-Sheet manifests & multi-line rate cards',
    kpiPortfolioSubAr: 'منافيست FM-Sheet وبطاقات الأسعار متعددة البنود',
    emptyTitleEn: 'No relief tenders published from this desk yet.',
    emptyTitleAr: 'لم يتم إصدار أي مناقصة إغاثية من هذا المكتب بعد.',
    emptyDescEn:
      'Use Create & Manage Tenders to publish a sealed multi-lot tender, attach FM-Sheet cargo manifests and exemption certificates, and evaluate carrier bids under Maker-Checker control.',
    emptyDescAr:
      'استخدم تبويب إنشاء وإدارة المناقصات لإصدار مناقصة مختومة متعددة الدفعات، إرفاق منافيست FM-Sheet وشهادات الإعفاء، وتقييم عروض الناقلين عبر موافقة صانع-مدقق.',
  },
  ISSUER_COMMERCIAL: {
    persona: 'ISSUER_COMMERCIAL',
    canonicalType: 'SHIPPER_COMMERCIAL',
    roleFraming: 'ISSUER',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Commercial Shipper Issuer Desk',
    workspaceBadgeAr: 'مكتب إصدار المناقصات التجارية للشاحن',
    deskTitleEn: 'Commercial Freight Tender Issuer & Award Desk',
    deskTitleAr: 'مكتب إصدار وترسية المناقصات التجارية',
    deskSubtitleEn:
      'Publish commercial multi-lot corridor tenders, configure carrier fleet requirements, evaluate sealed bids, and convert Maker-Checker awards directly to escrow shipments.',
    deskSubtitleAr:
      'أصدر المناقصات التجارية متعددة الدفعات، حدّد متطلبات الأسطول، قيّم العروض المختومة وحوّل الترسية مباشرة إلى شحنات مضمونة.',
    controlTabLabelEn: 'Commercial Tenders & Bid Evaluation',
    controlTabLabelAr: 'المناقصات التجارية وتقييم العروض',
    scopeBadgeEn: 'Commercial Shipper Issuer Desk',
    scopeBadgeAr: 'مكتب الجهة الطارحة للمناقصات التجارية',
    kpiPrimaryLabelEn: 'Active Commercial Tenders',
    kpiPrimaryLabelAr: 'المناقصات التجارية النشطة',
    kpiPrimarySubEn: 'Enterprise Corridor & Contract Freight',
    kpiPrimarySubAr: 'مناقصات النقل التجاري والعقود',
    kpiSecondaryLabelEn: 'Received Bids & Qualification',
    kpiSecondaryLabelAr: 'العروض المستلمة وتأهيل الناقلين',
    kpiSecondarySubEn: 'Weighted price, KYB & transit scoring',
    kpiSecondarySubAr: 'تقييم مرجح للسعر والتوثيق والسرعة',
    kpiAwardSubEn: 'Award → Escrow 1010 Contract & Customs File',
    kpiAwardSubAr: 'ترسية ← عقد ضمان 1010 وملف جمركي',
    kpiPortfolioSubEn: 'All 9 commercial freight pricing modes',
    kpiPortfolioSubAr: 'يدعم جميع نماذج التسعير التجاري الـ 9',
    emptyTitleEn: 'No commercial freight tenders issued yet.',
    emptyTitleAr: 'لا توجد مناقصات نقل تجاري صادرة بعد.',
    emptyDescEn:
      'Create a commercial freight tender with corridor ports, cargo lines, and commercial rate cards from Create & Manage Tenders.',
    emptyDescAr:
      'أنشئ مناقصة نقل تجاري بمسارات الموانئ وقوائم الشحن وبطاقات الأسعار من تبويب إنشاء وإدارة المناقصات.',
  },
  BIDDER_CARRIER: {
    persona: 'BIDDER_CARRIER',
    canonicalType: 'CARRIER_FLEET',
    roleFraming: 'BIDDER',
    showBidderTruckGateBadge: true,
    workspaceBadgeEn: 'Fleet Carrier & Qualified Bidding Desk',
    workspaceBadgeAr: 'مكتب أسطول النقل وتقديم العطاءات المؤهلة',
    deskTitleEn: 'Fleet Carrier Bidding & Eligibility Workbench',
    deskTitleAr: 'منصة تقديم العطاءات وتأهيل أسطول النقل',
    deskSubtitleEn:
      'Review open corridor tenders, verify your >= 5 certified trucks fleet readiness, submit sealed technical & financial bids, and track awards.',
    deskSubtitleAr:
      'استعرض المناقصات المفتوحة، تحقق من جاهزية أسطولك (5+ شاحنات معتمدة)، قدّم عطاءاتك المختومة وتابع الترسية.',
    controlTabLabelEn: 'Open Tenders & Fleet Eligibility',
    controlTabLabelAr: 'دليل المناقصات وأهلية الأسطول',
    scopeBadgeEn: 'Fleet Carrier Bidder Workbench',
    scopeBadgeAr: 'منصة الناقل لتقديم العطاءات',
    kpiPrimaryLabelEn: 'Open Tenders Available',
    kpiPrimaryLabelAr: 'المناقصات المفتوحة للعطاءات',
    kpiPrimarySubEn: 'Matched to Road Fleet Capacity',
    kpiPrimarySubAr: 'متوافقة مع طاقة الأسطول البري',
    kpiSecondaryLabelEn: 'Bidder Vetting Gate (>= 5 Trucks)',
    kpiSecondaryLabelAr: 'بوابة أهلية الأسطول (5+ شاحنات)',
    kpiSecondarySubEn: 'Server-enforced fleet & KYB certification',
    kpiSecondarySubAr: 'تحقق إلزامي من توثيق الأسطول وKYB',
    kpiAwardSubEn: 'Awarded Contracts → Fleet Dispatch',
    kpiAwardSubAr: 'العقود المرساة ← تشغيل وتوجيه الأسطول',
    kpiPortfolioSubEn: 'All 9 road freight pricing modes',
    kpiPortfolioSubAr: 'جميع نماذج تسعير النقل البري',
    emptyTitleEn: 'No open road tenders matching your fleet right now.',
    emptyTitleAr: 'لا توجد مناقصات نقل بري مفتوحة حالياً.',
    emptyDescEn:
      'Keep your fleet trucks certified in Fleet Control Panel to unlock instant sealed bidding as soon as new tenders open.',
    emptyDescAr:
      'حافظ على توثيق شاحناتك في لوحة الأسطول لتتمكن من تقديم العطاءات فور طرح مناقصات جديدة.',
  },
  OPERATOR_SINGLE_TRUCK: {
    persona: 'OPERATOR_SINGLE_TRUCK',
    canonicalType: 'OWNER_OPERATOR',
    roleFraming: 'OPERATOR',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Owner-Operator Direct Loads Desk',
    workspaceBadgeAr: 'مكتب السائق المستقل والحمولات المباشرة',
    deskTitleEn: 'Owner-Operator Open Loads & Direct Bidding',
    deskTitleAr: 'حمولات ومناقصات السائق المستقل (شاحنة واحدة)',
    deskSubtitleEn:
      'Browse single-truck commercial loads and spot tenders suited to your registered truck, submit direct quotes, and manage instant ePOD.',
    deskSubtitleAr:
      'تصفح الحمولات والمناقصات الفورية المناسبة لشاحنتك الفردية، قدّم عروض الأسعار المباشرة وأدر تسليم ePOD.',
    controlTabLabelEn: 'Single-Truck Spot Tenders',
    controlTabLabelAr: 'المناقصات الفورية للشاحنة الفردية',
    scopeBadgeEn: 'Single-Truck Owner-Operator Scope',
    scopeBadgeAr: 'نطاق السائق المستقل (شاحنة واحدة)',
    kpiPrimaryLabelEn: 'Eligible Single-Truck Tenders',
    kpiPrimaryLabelAr: 'المناقصات المتاحة لشاحنتك',
    kpiPrimarySubEn: 'Spot & Direct Corridor Loads',
    kpiPrimarySubAr: 'حمولات فورية ومسارات مباشرة',
    kpiSecondaryLabelEn: 'Submitted Direct Quotes',
    kpiSecondaryLabelAr: 'العروض المباشرة المقدمة',
    kpiSecondarySubEn: 'Verified single-truck compliance',
    kpiSecondarySubAr: 'تحقق سريع من أهلية الشاحنة',
    kpiAwardSubEn: 'Awarded Trips → Direct ePOD & QuickPay',
    kpiAwardSubAr: 'الرحلات المسندة ← تسليم ePOD وسداد سريع',
    kpiPortfolioSubEn: 'Per-Load, Per-KM & Spot Trip pricing',
    kpiPortfolioSubAr: 'تسعير بالرحلة أو الكيلومتر أو الفوري',
    emptyTitleEn: 'No single-truck spot tenders open right now.',
    emptyTitleAr: 'لا توجد مناقصات فورية للشاحنات الفردية حالياً.',
    emptyDescEn:
      'Check your Operations tab for direct corridor load assignments or refresh to see newly opened spot tenders.',
    emptyDescAr:
      'راجع تبويب العمليات للحمولات المباشرة أو حدّث الصفحة لمتابعة المناقصات الفورية الجديدة.',
  },
  OPERATOR_SEA: {
    persona: 'OPERATOR_SEA',
    canonicalType: 'SEA_CARRIER_LINE',
    roleFraming: 'OPERATOR',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Ocean Shipping Line & B/L Desk',
    workspaceBadgeAr: 'مكتب الخط الملاحي وبوالص الشحن البحري',
    deskTitleEn: 'Ocean Line Tender Bidding & Vessel Charter Desk',
    deskTitleAr: 'مكتب عطاءات الشحن البحري واستئجار السفن',
    deskSubtitleEn:
      'Bid on ocean container (TEU/FEU) and breakbulk charter tenders, attach vessel schedules & Master B/L specs, and track quayside tally awards.',
    deskSubtitleAr:
      'قدّم عطاءاتك على مناقصات الحاويات البحرية (TEU/FEU) واستئجار السفن، أرفق جداول الرحلات وبوالص B/L وتابع الترسية.',
    controlTabLabelEn: 'Ocean & Charter Tenders',
    controlTabLabelAr: 'مناقصات الشحن البحري والسفن',
    scopeBadgeEn: 'Ocean Carrier Line (SEA / B-L) Scope',
    scopeBadgeAr: 'نطاق الخط الملاحي البحري (SEA / B-L)',
    kpiPrimaryLabelEn: 'Open Ocean & Charter Tenders',
    kpiPrimaryLabelAr: 'مناقصات الشحن البحري المفتوحة',
    kpiPrimarySubEn: 'TEU / FEU & Vessel Charter Corridors',
    kpiPrimarySubAr: 'ممرات الحاويات واستئجار السفن',
    kpiSecondaryLabelEn: 'Ocean Bid Qualification',
    kpiSecondaryLabelAr: 'تأهيل العروض البحرية',
    kpiSecondarySubEn: 'Vessel IMO/SOLAS & Master B/L compliance',
    kpiSecondarySubAr: 'امتثال السفن IMO/SOLAS وبوالص B/L',
    kpiAwardSubEn: 'Awarded Voyages → Quayside Outturn Tally',
    kpiAwardSubAr: 'الرحلات المرساة ← محضر فرز الرصيف',
    kpiPortfolioSubEn: 'Per-FEU (49.2 CBM), Per-CBM & Lump-Sum Charter',
    kpiPortfolioSubAr: 'تسعير بالحاوية FEU أو CBM أو استئجار مقطوع',
    emptyTitleEn: 'No ocean or vessel charter tenders open right now.',
    emptyTitleAr: 'لا توجد مناقصات شحن بحري مفتوحة حالياً.',
    emptyDescEn:
      'Open your Ocean Voyages & B/L workspace to prepare vessel landed-cost quotes and TEU/FEU schedules.',
    emptyDescAr:
      'انتقل إلى مكتب الرحلات البحرية لإعداد عروض تكلفة الوصول وجداول الحاويات TEU/FEU.',
  },
  OPERATOR_AIR: {
    persona: 'OPERATOR_AIR',
    canonicalType: 'AIR_CARRIER_CARGO',
    roleFraming: 'OPERATOR',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Air Cargo & e-AWB Desk',
    workspaceBadgeAr: 'مكتب الشحن الجوي وبوالص e-AWB',
    deskTitleEn: 'Air Cargo Tender Bidding & Charter Desk',
    deskTitleAr: 'مكتب عطاءات الشحن الجوي والاستئجار',
    deskSubtitleEn:
      'Bid on urgent air-cargo, cold-chain pharma, and multi-stop aircraft charter tenders with IATA e-AWB and ULD allocations.',
    deskSubtitleAr:
      'قدّم عطاءاتك على مناقصات الشحن الجوي السريع وسلسلة التبريد الدوائية واستئجار الطائرات ببوالص e-AWB ووحدات ULD.',
    controlTabLabelEn: 'Air Cargo & Charter Tenders',
    controlTabLabelAr: 'مناقصات الشحن الجوي والطائرات',
    scopeBadgeEn: 'Air Cargo Carrier (AIR / e-AWB) Scope',
    scopeBadgeAr: 'نطاق الشحن الجوي (AIR / e-AWB)',
    kpiPrimaryLabelEn: 'Open Air Cargo Tenders',
    kpiPrimaryLabelAr: 'مناقصات الشحن الجوي المفتوحة',
    kpiPrimarySubEn: 'ULD, Pharma Cold-Chain & Air Charter',
    kpiPrimarySubAr: 'وحدات ULD وسلسلة التبريد والاستئجار الجوي',
    kpiSecondaryLabelEn: 'Air Cargo Bid Qualification',
    kpiSecondaryLabelAr: 'تأهيل عروض الشحن الجوي',
    kpiSecondarySubEn: 'IATA e-AWB & cold-chain compliance',
    kpiSecondarySubAr: 'امتثال IATA e-AWB وسلسلة التبريد',
    kpiAwardSubEn: 'Awarded Flights → Airport Handling & Handover',
    kpiAwardSubAr: 'الرحلات المرساة ← مناولة المطار والتسليم',
    kpiPortfolioSubEn: 'Per-KG, Per-CBM & Multi-Stop Air Charter',
    kpiPortfolioSubAr: 'تسعير بالكيلو أو CBM أو استئجار جوي',
    emptyTitleEn: 'No air cargo tenders open right now.',
    emptyTitleAr: 'لا توجد مناقصات شحن جوي مفتوحة حالياً.',
    emptyDescEn:
      'Open your Air Flights & e-AWB desk to prepare ULD allocations and airport landed-cost quotes.',
    emptyDescAr:
      'انتقل إلى مكتب الرحلات الجوية لإعداد حصص ULD وعروض تكلفة الوصول الجوي.',
  },
  CLEARANCE_BROKER: {
    persona: 'CLEARANCE_BROKER',
    canonicalType: 'CUSTOMS_BROKER',
    roleFraming: 'OPERATOR',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Customs Clearance & Exemptions Desk',
    workspaceBadgeAr: 'مكتب التخليص الجمركي والإعفاءات',
    deskTitleEn: 'Customs Clearance & Border Checkpoint Tender Desk',
    deskTitleAr: 'مكتب مناقصات التخليص الجمركي والمنافذ الحدودية',
    deskSubtitleEn:
      'Bid on customs clearance, Aden/Sanaa exemption filing, Direct Release Order, and Shahen/Afar checkpoint lots.',
    deskSubtitleAr:
      'قدّم عروضك على حزم التخليص الجمركي وملفات الإعفاءات وأوامر الإفراج المباشر وتخليص منافذ شحن وعفار.',
    controlTabLabelEn: 'Clearance & Exemption Lots',
    controlTabLabelAr: 'حزم التخليص الجمركي والإعفاءات',
    scopeBadgeEn: 'Licensed Customs Broker (HS / ACD) Scope',
    scopeBadgeAr: 'نطاق المخلص الجمركي المرخص (HS / ACD)',
    kpiPrimaryLabelEn: 'Clearance-Linked Tenders',
    kpiPrimaryLabelAr: 'المناقصات المرتبطة بالتخليص',
    kpiPrimarySubEn: 'Exemptions, Release Orders & Borders',
    kpiPrimarySubAr: 'الإعفاءات وأوامر الإفراج والمنافذ',
    kpiSecondaryLabelEn: 'Broker Bid Qualification',
    kpiSecondaryLabelAr: 'تأهيل عروض التخليص',
    kpiSecondarySubEn: 'Licensed customs & HS/ACD compliance',
    kpiSecondarySubAr: 'توثيق رخصة التخليص ورموز HS/ACD',
    kpiAwardSubEn: 'Awarded Files → /customs-portal Clearance',
    kpiAwardSubAr: 'الملفات المرساة ← بوابة التخليص الجمركي',
    kpiPortfolioSubEn: 'Itemized clearance & checkpoint fee schedules',
    kpiPortfolioSubAr: 'جداول رسوم التخليص والمنافذ المفصلة',
    emptyTitleEn: 'No clearance-linked tenders open right now.',
    emptyTitleAr: 'لا توجد مناقصات مرتبطة بالتخليص الجمركي حالياً.',
    emptyDescEn:
      'Open your HS / ACD & Exemptions desk to manage customs exemption filings and landed-cost calculations.',
    emptyDescAr:
      'انتقل إلى مكتب التخليص وHS لإدارة شهادات الإعفاء وحسابات تكلفة الوصول.',
  },
  WAREHOUSE_WH: {
    persona: 'WAREHOUSE_WH',
    canonicalType: 'WAREHOUSE_OPERATOR',
    roleFraming: 'OPERATOR',
    showBidderTruckGateBadge: false,
    workspaceBadgeEn: 'Bonded Warehouse & SLED Desk',
    workspaceBadgeAr: 'مكتب المستودع الجمركي وحجر الصلاحية SLED',
    deskTitleEn: 'Warehouse Receiving & Storage Scope',
    deskTitleAr: 'نطاق استلام وتخزين المستودع الجمركي',
    deskSubtitleEn:
      'Track inbound manifests, pallet/CBM storage allocations, GRN receiving, and batch SLED quarantine alerts.',
    deskSubtitleAr:
      'تابع منافيست الاستلام، سعة الطبالي وCBM، سندات GRN وتنبيهات حجر صلاحية الدفعات SLED.',
    controlTabLabelEn: 'Warehouse Receiving Overview',
    controlTabLabelAr: 'نظرة عامة لاستلام المستودع',
    scopeBadgeEn: 'Bonded Warehouse Operator Scope',
    scopeBadgeAr: 'نطاق مشغل المستودعات الجمركية',
    kpiPrimaryLabelEn: 'Linked Inbound Orders',
    kpiPrimaryLabelAr: 'أوامر الاستلام المرتبطة',
    kpiPrimarySubEn: 'GRN & Bonded Storage Manifests',
    kpiPrimarySubAr: 'سندات GRN ومنافيست التخزين',
    kpiSecondaryLabelEn: 'Quality & SLED Compliance',
    kpiSecondaryLabelAr: 'مطابقة الجودة وصلاحية SLED',
    kpiSecondarySubEn: 'Zone/Bin allocation & cold-chain hold',
    kpiSecondarySubAr: 'توزيع المواقع والحجر الحراري',
    kpiAwardSubEn: 'Inbound Dispatches → GRN Verification',
    kpiAwardSubAr: 'الشحنات الواردة ← مطابقة سند الاستلام GRN',
    kpiPortfolioSubEn: 'Storage handling & pallet unit tracking',
    kpiPortfolioSubAr: 'تتبع الطبالي ووحدات التخزين',
    emptyTitleEn: 'Tendering is not active for Bonded Warehouse workspaces.',
    emptyTitleAr: 'المناقصات غير مفعلة لمساحة عمل المستودعات الجمركية.',
    emptyDescEn:
      'Manage inbound FM-Sheet stock manifests, zone/bin storage, and SLED quarantine directly from Stock Manifests & Operations.',
    emptyDescAr:
      'أدر منافيست المخزون الوارد وتوزيع المواقع وحجر الصلاحية SLED مباشرة من تبويب المخزون والعمليات.',
  },
  FORWARDER_3PL: {
    persona: 'FORWARDER_3PL',
    canonicalType: 'FREIGHT_FORWARDER_3PL',
    roleFraming: 'DUAL',
    showBidderTruckGateBadge: true,
    workspaceBadgeEn: 'Dual 3PL & Multimodal Forwarder Desk',
    workspaceBadgeAr: 'مكتب وكيل الشحن الدولي و3PL متعدد الوسائط',
    deskTitleEn: 'Dual 3PL Tendering, Sub-Contracting & Bidding Desk',
    deskTitleAr: 'مكتب 3PL المزدوج لإصدار المناقصات وتقديم العطاءات',
    deskSubtitleEn:
      'Operate in dual mode: bid on humanitarian & commercial multimodal tenders and issue sub-carrier convoy lots across Sea, Air, and Road.',
    deskSubtitleAr:
      'اعمل بالوضع المزدوج: قدّم عطاءاتك على المناقصات متعددة الوسائط وأصدر حزم النقل الفرعية بحرياً وجوياً وبرياً.',
    controlTabLabelEn: 'Dual 3PL Tenders Control Panel',
    controlTabLabelAr: 'لوحة تحكم مناقصات 3PL المزدوجة',
    scopeBadgeEn: 'Dual 3PL Multimodal Scope (Issuer + Bidder)',
    scopeBadgeAr: 'نطاق 3PL المزدوج (جهة طارحة + مقدم عطاء)',
    kpiPrimaryLabelEn: 'Managed & Open Tenders',
    kpiPrimaryLabelAr: 'المناقصات المدارة والمفتوحة',
    kpiPrimarySubEn: 'Multimodal Humanitarian & Commercial',
    kpiPrimarySubAr: 'مناقصات إغاثية وتجارية متعددة الوسائط',
    kpiSecondaryLabelEn: 'Bidder Vetting Gate (>= 5 Trucks)',
    kpiSecondaryLabelAr: 'بوابة أهلية الأسطول (5+ شاحنات)',
    kpiSecondarySubEn: 'Fleet readiness & dual-mode compliance',
    kpiSecondarySubAr: 'جاهزية الأسطول والامتثال المزدوج',
    kpiAwardSubEn: 'Awarded Lots → Customs, Manifests & Escrow',
    kpiAwardSubAr: 'الحزم المرساة ← الجمارك والمنافيست والضمان',
    kpiPortfolioSubEn: 'All 9 pricing modes + Sea/Air/Road rate cards',
    kpiPortfolioSubAr: 'جميع نماذج التسعير + بطاقات الأسعار المتعددة',
    emptyTitleEn: 'No tenders published or open for this filter yet.',
    emptyTitleAr: 'لا توجد مناقصات ضمن هذا التصنيف بعد.',
    emptyDescEn:
      'Switch between Humanitarian and Commercial scopes, publish a sub-carrier tender, or open the Bidding Workbench.',
    emptyDescAr:
      'بدّل بين النطاقين الإغاثي والتجاري، أصدر مناقصة ناقلين فرعيين، أو افتح منصة تقديم العطاءات.',
  },
  SUPER_ADMIN: {
    persona: 'SUPER_ADMIN',
    canonicalType: 'PLATFORM_SUPER_ADMIN',
    roleFraming: 'ADMIN',
    showBidderTruckGateBadge: true,
    workspaceBadgeEn: 'Platform Control Tower · Super Admin',
    workspaceBadgeAr: 'برج التحكم المركزي للمنصة',
    deskTitleEn: 'Platform Tendering Control Tower & Oversight',
    deskTitleAr: 'برج التحكم والإشراف المركزي على المناقصات',
    deskSubtitleEn:
      'Cross-tenant oversight across humanitarian and commercial tenders, sealed-bid auditing, Maker-Checker governance, and 1010 escrow segregation.',
    deskSubtitleAr:
      'إشراف مركزي على المناقصات الإغاثية والتجارية وتدقيق العطاءات المختومة وحوكمة صانع-مدقق وعزل الضمان 1010.',
    controlTabLabelEn: 'All Platform Tenders Control Tower',
    controlTabLabelAr: 'برج التحكم بجميع مناقصات المنصة',
    scopeBadgeEn: 'Platform Super Admin (All Scopes)',
    scopeBadgeAr: 'إشراف المنصة المركزي (جميع النطاقات)',
    kpiPrimaryLabelEn: 'Platform Active & Total Tenders',
    kpiPrimaryLabelAr: 'إجمالي مناقصات المنصة',
    kpiPrimarySubEn: 'Cross-Tenant Oversight (Humanitarian & Commercial)',
    kpiPrimarySubAr: 'إشراف شامل (إغاثي وتجاري)',
    kpiSecondaryLabelEn: 'Bidder Vetting & Sealed Bids',
    kpiSecondaryLabelAr: 'تدقيق الأهلية والعطاءات المختومة',
    kpiSecondarySubEn: 'Platform-wide fleet & Maker-Checker audit',
    kpiSecondarySubAr: 'تدقيق شامل للأساطيل وموافقات صانع-مدقق',
    kpiAwardSubEn: 'Auto-linked to Customs & 1010 Escrow Settlement',
    kpiAwardSubAr: 'مرتبطة تلقائياً بالجمارك وتسوية الضمان 1010',
    kpiPortfolioSubEn: 'All 9 platform pricing modes supported',
    kpiPortfolioSubAr: 'يدعم جميع نماذج التسعير الـ 9',
    emptyTitleEn: 'No platform tenders published for this filter yet.',
    emptyTitleAr: 'لا توجد مناقصات منشورة ضمن هذا التصنيف بعد.',
    emptyDescEn:
      'Select All Issuers or create a new tender from Create & Manage Tenders.',
    emptyDescAr:
      'اختر الكل أو أنشئ مناقصة جديدة من تبويب إنشاء وإدارة المناقصات.',
  },
};

export function resolveViewerPersona(
  rawTenantType?: string | null,
  roleHint?: string | null
): ViewerPersona {
  const canonical = normalizeCanonicalTenantType(rawTenantType, roleHint);
  switch (canonical) {
    case 'UN_NGO_HUMANITARIAN':
      return 'ISSUER_NGO';
    case 'SHIPPER_COMMERCIAL':
      return 'ISSUER_COMMERCIAL';
    case 'CARRIER_FLEET':
      return 'BIDDER_CARRIER';
    case 'OWNER_OPERATOR':
      return 'OPERATOR_SINGLE_TRUCK';
    case 'SEA_CARRIER_LINE':
      return 'OPERATOR_SEA';
    case 'AIR_CARRIER_CARGO':
      return 'OPERATOR_AIR';
    case 'CUSTOMS_BROKER':
      return 'CLEARANCE_BROKER';
    case 'WAREHOUSE_OPERATOR':
      return 'WAREHOUSE_WH';
    case 'FREIGHT_FORWARDER_3PL':
      return 'FORWARDER_3PL';
    case 'PLATFORM_SUPER_ADMIN':
      return 'SUPER_ADMIN';
    default:
      return 'BIDDER_CARRIER';
  }
}
