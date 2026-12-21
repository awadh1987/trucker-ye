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

// ============================================================================
// Per-Tenant-Type + Per-User Role Capability Matrix (Maker / Checker / Admin / Viewer)
// ============================================================================

export type UserRoleClass = 'SUPER_ADMIN' | 'ADMIN' | 'CHECKER' | 'MAKER' | 'VIEWER';

export const USER_ROLE_CLASSES: readonly UserRoleClass[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'CHECKER',
  'MAKER',
  'VIEWER',
] as const;

export const USER_ROLE_CLASS_BADGES: Record<
  UserRoleClass,
  { en: string; ar: string; tone: string }
> = {
  SUPER_ADMIN: {
    en: 'Super Admin · Full Governance',
    ar: 'مدير المنصة · صلاحيات كاملة',
    tone: 'border-amber-400/50 bg-amber-500/15 text-amber-300',
  },
  ADMIN: {
    en: 'Organization Admin · Maker + Checker',
    ar: 'مدير المؤسسة · صلاحيات إدارية وموافقة',
    tone: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  CHECKER: {
    en: 'Checker / Approver · Approve & Award Only',
    ar: 'مدقق / معتمد · اعتماد وترسية فقط',
    tone: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
  MAKER: {
    en: 'Maker / Operator · Draft & Submit Only',
    ar: 'صانع / مشغّل · إنشاء وتقديم فقط',
    tone: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  },
  VIEWER: {
    en: 'Read-Only Viewer / Auditor',
    ar: 'مشاهد / مدقق للقراءة فقط',
    tone: 'border-slate-500/40 bg-slate-800/70 text-slate-300',
  },
};

const READ_ONLY_ROLE_TOKENS = new Set([
  'VIEWER',
  'AUDITOR',
  'READ_ONLY',
  'READONLY',
  'OBSERVER',
  'GUEST',
  'MONITOR',
  'DONOR_VIEWER',
  'EXTERNAL_AUDITOR',
]);

const SUPER_ADMIN_ROLE_TOKENS = new Set(['SUPER_ADMIN', 'PLATFORM_OPS']);

const ADMIN_ROLE_TOKENS = new Set([
  'TENANT_ADMIN',
  'CARRIER_ADMIN',
  'SHIPPER_ADMIN',
  'NGO_ADMIN',
  'WAREHOUSE_MANAGER',
  'BROKER_AGENT',
  'CUSTOMS_BROKER',
  'ADMIN',
  'OWNER',
]);

const CHECKER_ROLE_TOKENS = new Set([
  'FINANCE_CONTROLLER',
  'CHECKER',
  'APPROVER',
  'FINANCE_CHECKER',
  'PROCUREMENT_APPROVER',
  'TENDER_CHECKER',
  'AUDIT_CHECKER',
]);

/**
 * Resolves any backend or session role string into one of the 5 canonical
 * Maker-Checker-Admin-Viewer classes (`SUPER_ADMIN`, `ADMIN`, `CHECKER`, `MAKER`, `VIEWER`).
 */
export function resolveUserRoleClass(
  rawUserRole?: string | null,
  rawActiveRole?: string | null
): UserRoleClass {
  const role = String(rawUserRole || '').trim().toUpperCase();
  const active = String(rawActiveRole || '').trim().toUpperCase();

  // Read-only / Viewer roles always take precedence and cannot be elevated by active_role
  if (READ_ONLY_ROLE_TOKENS.has(role) || READ_ONLY_ROLE_TOKENS.has(active)) {
    return 'VIEWER';
  }
  if (SUPER_ADMIN_ROLE_TOKENS.has(role) || SUPER_ADMIN_ROLE_TOKENS.has(active)) {
    return 'SUPER_ADMIN';
  }
  if (CHECKER_ROLE_TOKENS.has(role) || CHECKER_ROLE_TOKENS.has(active)) {
    return 'CHECKER';
  }
  if (ADMIN_ROLE_TOKENS.has(role)) {
    return 'ADMIN';
  }
  // Standard operational roles (NGO_LOGISTICS_OFFICER, SHIPPER_MANAGER, DISPATCHER, ACCOUNTANT, DRIVER, MAKER, etc.)
  if (role || active) {
    return 'MAKER';
  }
  return 'VIEWER';
}

export interface WorkspaceActionCapabilities {
  canonicalType: CanonicalTenantType;
  viewerPersona: ViewerPersona;
  roleClass: UserRoleClass;
  isReadOnlyViewer: boolean;
  /** Fleet Pro / 1-truck upgrade modal strictly gated to fleet+bidder tenants & admin roles */
  canSeeFleetUpgradeModal: boolean;
  /** Fleet quota meters (0 / 1 truck) strictly gated to fleet+bidder tenants */
  canSeeFleetQuotaMeters: boolean;
  /** Carrier commission / 2.50%-3.50% QuickPay upsells strictly gated to fleet+bidder tenants */
  canSeeCarrierCommissionUpsells: boolean;
  /** Register / edit / archive / publish trucks */
  canMutateFleet: boolean;
  /** Publish & draft sealed tenders (Maker / Admin / Super Admin in issuer-capable tenant) */
  canPublishTenders: boolean;
  /** Evaluate & award tenders or approve Maker-Checker awards (Checker / Admin / Super Admin) */
  canApproveOrAward: boolean;
  /** Submit carrier / vendor bids or quotes */
  canBidOnTenders: boolean;
  /** Create buyer procurement requisitions (PR) */
  canCreateProcurementPr: boolean;
  /** Approve / reject / convert PR to PO (Maker-Checker: Checker / Admin / Super Admin) */
  canApproveProcurementPr: boolean;
  /** Submit operational forms (ePOD, manifests, rate cards, client requests) */
  canSubmitOperationsForms: boolean;
  /** Dispatch payouts, refunds, escrow holds/releases, treasury vault mutations */
  canDispatchTreasuryPayouts: boolean;
  /** Carrier-only fuel advance (40% cap) & QuickPay payout options */
  canUseFuelAdvancePayouts: boolean;
  /** Manage tenant users & role assignments */
  canManageUsers: boolean;
  /** Manage organization profile & branding */
  canManageBranding: boolean;
  /** Upload & submit KYB verification dossier */
  canManageKyb: boolean;
  /** Whether the user may use the OTHER / أخرى custom-entry escape hatch on forms */
  canUseOtherCustomEntry: boolean;
}

/**
 * Single source of truth combining `(tenantType, viewerPersona, userRole)` across every
 * modal, dialog, form, subform, drawer, CTA, and backend mutation handler.
 */
export function resolveWorkspaceActionCapabilities(
  rawTenantType?: string | null,
  rawUserRole?: string | null,
  rawActiveRole?: string | null
): WorkspaceActionCapabilities {
  const canonicalType = normalizeCanonicalTenantType(rawTenantType, rawUserRole);
  const capability = TENANT_CAPABILITY_MATRIX[canonicalType];
  const viewerPersona = resolveViewerPersona(canonicalType, rawUserRole);
  const roleClass = resolveUserRoleClass(rawUserRole, rawActiveRole);
  const isReadOnlyViewer = roleClass === 'VIEWER';
  const isAdminOrSuper = roleClass === 'SUPER_ADMIN' || roleClass === 'ADMIN';
  const isCheckerOrAdmin = isAdminOrSuper || roleClass === 'CHECKER';
  const isMakerOrAdmin = isAdminOrSuper || roleClass === 'MAKER';

  // Fleet-quota meters, Fleet Pro modal, and carrier commission upsells are NEVER shown to
  // UN_NGO_HUMANITARIAN, SHIPPER_COMMERCIAL, SEA_CARRIER_LINE, AIR_CARRIER_CARGO,
  // CUSTOMS_BROKER, WAREHOUSE_OPERATOR, or any non-fleet/non-bidder tenant.
  const isRoadFleetBidderTenant =
    capability.showsFleetWidgets && capability.canBidOnTenders;

  const canSeeFleetQuotaMeters = isRoadFleetBidderTenant;
  const canSeeCarrierCommissionUpsells = isRoadFleetBidderTenant;
  const canSeeFleetUpgradeModal = isRoadFleetBidderTenant && isAdminOrSuper;

  const canMutateFleet = capability.showsFleetWidgets && isMakerOrAdmin;
  const canPublishTenders = capability.canPublishTenders && isMakerOrAdmin;
  const canApproveOrAward =
    (capability.canPublishTenders || canonicalType === 'PLATFORM_SUPER_ADMIN') &&
    isCheckerOrAdmin;
  const canBidOnTenders = capability.canBidOnTenders && isMakerOrAdmin;

  const canCreateProcurementPr =
    (capability.canPublishTenders ||
      canonicalType === 'WAREHOUSE_OPERATOR' ||
      canonicalType === 'FREIGHT_FORWARDER_3PL' ||
      canonicalType === 'PLATFORM_SUPER_ADMIN') &&
    isMakerOrAdmin;
  const canApproveProcurementPr =
    (capability.canPublishTenders ||
      canonicalType === 'WAREHOUSE_OPERATOR' ||
      canonicalType === 'FREIGHT_FORWARDER_3PL' ||
      canonicalType === 'PLATFORM_SUPER_ADMIN') &&
    isCheckerOrAdmin;

  const canSubmitOperationsForms = !isReadOnlyViewer;
  const canDispatchTreasuryPayouts = isCheckerOrAdmin;
  const canUseFuelAdvancePayouts =
    capability.showsFuelAdvanceCtas && isCheckerOrAdmin;
  const canManageUsers = capability.showsHrRoleMatrix && isAdminOrSuper;
  const canManageBranding = isAdminOrSuper;
  const canManageKyb = isMakerOrAdmin;
  const canUseOtherCustomEntry = !isReadOnlyViewer;

  return {
    canonicalType,
    viewerPersona,
    roleClass,
    isReadOnlyViewer,
    canSeeFleetUpgradeModal,
    canSeeFleetQuotaMeters,
    canSeeCarrierCommissionUpsells,
    canMutateFleet,
    canPublishTenders,
    canApproveOrAward,
    canBidOnTenders,
    canCreateProcurementPr,
    canApproveProcurementPr,
    canSubmitOperationsForms,
    canDispatchTreasuryPayouts,
    canUseFuelAdvancePayouts,
    canManageUsers,
    canManageBranding,
    canManageKyb,
    canUseOtherCustomEntry,
  };
}

export interface TenantRoleOption {
  value: string;
  en: string;
  ar: string;
  roleClass: UserRoleClass;
}

/**
 * Returns tenant-scoped user role options so non-fleet tenants (e.g. UN/NGO)
 * never see Driver / Carrier Admin roles, while all organizations support
 * Maker-Checker (`FINANCE_CONTROLLER` / `ACCOUNTANT`) and read-only `VIEWER` roles.
 */
export function getTenantRoleOptionsForType(
  rawTenantType?: string | null
): readonly TenantRoleOption[] {
  const canonical = normalizeCanonicalTenantType(rawTenantType);
  const sharedGovernance: TenantRoleOption[] = [
    { value: 'FINANCE_CONTROLLER', en: 'Finance Checker / Approver', ar: 'مدقق ومعتمد مالي (Checker)', roleClass: 'CHECKER' },
    { value: 'ACCOUNTANT', en: 'Accountant (Maker)', ar: 'محاسب (Maker)', roleClass: 'MAKER' },
    { value: 'VIEWER', en: 'Read-Only Viewer / Auditor', ar: 'مشاهد / مدقق (قراءة فقط)', roleClass: 'VIEWER' },
  ];

  switch (canonical) {
    case 'UN_NGO_HUMANITARIAN':
      return [
        { value: 'NGO_ADMIN', en: 'UN / NGO Admin (Issuer + Checker)', ar: 'مدير المنظمة (إصدار واعتماد)', roleClass: 'ADMIN' },
        { value: 'NGO_LOGISTICS_OFFICER', en: 'Humanitarian Logistics Officer (Maker)', ar: 'مسؤول لوجستيات الإغاثة (Maker)', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'SHIPPER_COMMERCIAL':
      return [
        { value: 'SHIPPER_ADMIN', en: 'Shipper / Logistics Admin', ar: 'مدير الشحن والعمليات', roleClass: 'ADMIN' },
        { value: 'SHIPPER_MANAGER', en: 'Supply Chain Officer (Maker)', ar: 'منسق سلسلة الإمداد (Maker)', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'CARRIER_FLEET':
      return [
        { value: 'CARRIER_ADMIN', en: 'Fleet / Carrier Admin', ar: 'مدير الأسطول والعمليات', roleClass: 'ADMIN' },
        { value: 'DISPATCHER', en: 'Fleet Dispatcher (Maker)', ar: 'منسق تشغيل ورحلات (Maker)', roleClass: 'MAKER' },
        { value: 'DRIVER', en: 'Commercial Driver', ar: 'سائق شاحنة', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'OWNER_OPERATOR':
      return [
        { value: 'DRIVER', en: 'Owner-Operator / Driver', ar: 'مالك الشاحنة / السائق', roleClass: 'MAKER' },
        { value: 'VIEWER', en: 'Read-Only Viewer / Auditor', ar: 'مشاهد / مدقق (قراءة فقط)', roleClass: 'VIEWER' },
      ];
    case 'SEA_CARRIER_LINE':
      return [
        { value: 'CARRIER_ADMIN', en: 'Ocean Line Operations Admin', ar: 'مدير عمليات الخط الملاحي', roleClass: 'ADMIN' },
        { value: 'DISPATCHER', en: 'Voyage & B/L Coordinator (Maker)', ar: 'منسق الرحلات وبوالص B/L (Maker)', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'AIR_CARRIER_CARGO':
      return [
        { value: 'CARRIER_ADMIN', en: 'Air Cargo GSA Admin', ar: 'مدير عمليات الشحن الجوي', roleClass: 'ADMIN' },
        { value: 'DISPATCHER', en: 'Flight & e-AWB Coordinator (Maker)', ar: 'منسق الرحلات وبوالص e-AWB (Maker)', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'CUSTOMS_BROKER':
      return [
        { value: 'CUSTOMS_BROKER', en: 'Licensed Customs Broker Admin', ar: 'مخلّص جمركي مرخص', roleClass: 'ADMIN' },
        { value: 'DISPATCHER', en: 'Clearance Officer (Maker)', ar: 'مسؤول تخليص جمركي (Maker)', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'WAREHOUSE_OPERATOR':
      return [
        { value: 'WAREHOUSE_MANAGER', en: 'Warehouse Manager (Admin)', ar: 'مدير المستودع الجمركي', roleClass: 'ADMIN' },
        { value: 'WAREHOUSE_SUPERVISOR', en: 'Warehouse Supervisor (Maker)', ar: 'مشرف المستودع (Maker)', roleClass: 'MAKER' },
        { value: 'WAREHOUSE_SCANNER', en: 'GRN / Barcode Operator', ar: 'مشغّل استلام وباركود GRN', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
    case 'FREIGHT_FORWARDER_3PL':
    case 'PLATFORM_SUPER_ADMIN':
    default:
      return [
        { value: 'TENANT_ADMIN', en: '3PL / Organization Admin', ar: 'مدير عمليات 3PL والمؤسسة', roleClass: 'ADMIN' },
        { value: 'BROKER_AGENT', en: 'Freight Forwarder / 3PL Agent', ar: 'وكيل شحن دولي 3PL', roleClass: 'ADMIN' },
        { value: 'CUSTOMS_BROKER', en: 'Customs Broker', ar: 'مخلّص جمركي', roleClass: 'ADMIN' },
        { value: 'DISPATCHER', en: 'Multimodal Dispatcher (Maker)', ar: 'منسق عمليات متعددة الوسائط (Maker)', roleClass: 'MAKER' },
        { value: 'DRIVER', en: 'Fleet Driver', ar: 'سائق شاحنة', roleClass: 'MAKER' },
        ...sharedGovernance,
      ];
  }
}

// ============================================================================
// Centralized Tenant- & Persona-Aware Field Placeholders (Auth, PR, Tender, Manifest, Vault, KYB)
// ============================================================================

export interface TenantFieldPlaceholders {
  canonicalType: CanonicalTenantType;
  viewerPersona: ViewerPersona;
  /** Role-appropriate email placeholder (never generic name@company.ye on NGO/specialized tenants) */
  email: string;
  /** Phone / WhatsApp placeholder */
  phone: string;
  /** Combined email/phone identifier placeholder for login & password recovery */
  authIdentifier: string;
  /** Helper copy beneath the login identifier field */
  loginHelperText: string;
  /** Single-tenant workspace login pill label */
  loginScopeLabel: string;
  /** Dual Shipper vs Carrier login tabs ONLY for global login, 3PL, or Super Admin */
  showDualLoginTabs: boolean;
  /** Primary tracking reference prefix */
  trackingPrefix: string;
  /** Role-appropriate tracking reference example */
  trackingRef: string;
  /** Helper copy for quick-track widget */
  trackingHelperText: string;
  /** PR / Tender / Donor / Cost-Center reference placeholder */
  referenceId: string;
  /** PR title placeholder */
  requisitionTitle: string;
  /** Tender title placeholder */
  tenderTitle: string;
  /** Tender attachment title placeholder */
  documentTitle: string;
  /** Manifest cargo line description placeholder */
  cargoDescription: string;
  /** Rate card corridor / location placeholder */
  rateCardLocation: string;
  /** KYB document / license number placeholder */
  kybDocNumber: string;
  /** KYB issuing authority placeholder */
  kybAuthority: string;
  /** Vault / ePOD / voucher reference placeholder */
  vaultRef: string;
}

/**
 * Resolves tenant-, persona-, and RTL/LTR-aware placeholders across login, auth,
 * tracking, PR, tender, manifest, rate-card, KYB, and vault forms.
 */
export function resolveFieldPlaceholders(
  rawTenantType?: string | null,
  explicitPersona?: ViewerPersona | null,
  rtl: boolean = false,
  tenantSlug?: string | null
): TenantFieldPlaceholders {
  const canonicalType = normalizeCanonicalTenantType(rawTenantType);
  const viewerPersona = explicitPersona || resolveViewerPersona(canonicalType);
  const cleanSlug = String(tenantSlug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '');
  const pick = (en: string, ar: string) => (rtl ? ar : en);

  switch (canonicalType) {
    case 'UN_NGO_HUMANITARIAN': {
      const email = cleanSlug ? `logistics@${cleanSlug}.org` : 'logistics@agency.org';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+967 770 000 000',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your agency humanitarian logistics email or verified WhatsApp number.',
          'سجّل الدخول ببريد اللوجستيات الرسمي للوكالة أو رقم واتساب المعتمد.'
        ),
        loginScopeLabel: pick(
          'UN / NGO Humanitarian Agency · 0% Fee Portal',
          'بوابة الوكالة الأممية / الإغاثية · عمولة 0%'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'COTO-',
        trackingRef: 'COTO-OA26009',
        trackingHelperText: pick(
          'Enter a humanitarian COTO dossier, relief shipment ref, or sealed tender ref (e.g. COTO-OA26009) to check exemption & handover status.',
          'أدخل مرجع ملف COTO أو رقم الشحنة الإغاثية أو المناقصة المختومة (مثل COTO-OA26009) لمتابعة الإعفاء والتسليم.'
        ),
        referenceId: 'COTO-OA26009 / PO-45001234',
        requisitionTitle: pick(
          'Relief Cold-Chain Vaccines / RUTF Nutrition Charter',
          'توريد ونقل شحنة تغذية علاجية (RUTF) أو لقاحات مبردة'
        ),
        tenderTitle: pick(
          "Humanitarian Multi-Lot Relief Freight Tender — Salalah → Aden / Sana'a",
          'مناقصة نقل إغاثي مبرد متعددة الدفعات — صلالة ← عدن / صنعاء'
        ),
        documentTitle: pick(
          'FM COTO OA26009.xlsx / Customs Exemption Pack',
          'FM COTO OA26009.xlsx / حزمة الإعفاء الجمركي'
        ),
        cargoDescription: pick(
          'RUTF Nutrition / Vaccines / Relief Kit...',
          'تغذية علاجية RUTF / لقاحات / مستلزمات إغاثية...'
        ),
        rateCardLocation: pick(
          "Salalah → Aden / Shahen / Afar",
          'صلالة ← عدن / شحن / عفار'
        ),
        kybDocNumber: 'UN-INGO-2026-001',
        kybAuthority: pick(
          'MoPIC / OCHA / Humanitarian Coordination Authority',
          'وزارة التخطيط / مكتب تنسيق الشؤون الإنسانية'
        ),
        vaultRef: 'COTO-OA26009',
      };
    }
    case 'SHIPPER_COMMERCIAL': {
      const email = cleanSlug ? `supply@${cleanSlug}.com` : 'supply@enterprise.com';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+967 771 234 567',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your commercial supply-chain email or verified WhatsApp number.',
          'سجّل الدخول ببريد سلسلة الإمداد التجاري أو رقم واتساب الموثق.'
        ),
        loginScopeLabel: pick(
          'Commercial Shipper & Enterprise Portal',
          'بوابة الشاحن التجاري والمؤسسي'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'TRK-COMM-',
        trackingRef: 'TRK-COMM-2026-1042',
        trackingHelperText: pick(
          'Enter a commercial shipment reference or PO number (e.g. TRK-COMM-2026-1042) to track corridor transit and escrow milestones.',
          'أدخل رقم مرجع الشحنة التجارية أو أمر الشراء (مثل TRK-COMM-2026-1042) لمتابعة المسار والضمان.'
        ),
        referenceId: 'PO-2026-8841 / CC-OPS-04',
        requisitionTitle: pick(
          "Commercial Cargo Haulage — Aden Port → Sana'a / Mukalla",
          'نقل بضائع تجارية — ميناء عدن ← صنعاء / المكلا'
        ),
        tenderTitle: pick(
          'Annual Commercial Corridor Freight Contract Tender',
          'مناقصة عقد نقل تجاري سنوي للممرات والموانئ'
        ),
        documentTitle: pick(
          'BoQ_Commercial_Freight_2026.xlsx / Commercial Invoice',
          'BoQ_Commercial_Freight_2026.xlsx / الفاتورة التجارية'
        ),
        cargoDescription: pick(
          'Industrial Bulk / FMCG / Commercial Goods...',
          'مواد غذائية / بضائع تجارية / معدات صناعية...'
        ),
        rateCardLocation: pick("Aden Port → Taiz / Sana'a", 'ميناء عدن ← تعز / صنعاء'),
        kybDocNumber: 'CR-COMM-2026-8812',
        kybAuthority: pick(
          'Ministry of Industry & Trade / Chamber of Commerce',
          'وزارة الصناعة والتجارة / الغرفة التجارية'
        ),
        vaultRef: 'TRK-COMM-2026-1042',
      };
    }
    case 'OWNER_OPERATOR': {
      const email = cleanSlug ? `driver@${cleanSlug}.com` : 'driver@owner-operator.com';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+967 773 456 789',
        authIdentifier: `+967773456789 / ${email}`,
        loginHelperText: pick(
          'Sign in with your driver WhatsApp number or registered email to view direct loads & ePOD.',
          'سجّل الدخول برقم واتساب السائق أو البريد المسجل لمتابعة الحمولات المباشرة وePOD.'
        ),
        loginScopeLabel: pick(
          'Owner-Operator · Single-Truck Portal',
          'بوابة السائق المستقل ومالك الشاحنة'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'TRK-DRV-',
        trackingRef: 'TRK-DRV-2026-0811',
        trackingHelperText: pick(
          'Enter your trip reference or plate number (e.g. TRK-DRV-2026-0811) to check active trip status.',
          'أدخل مرجع الرحلة أو رقم اللوحة (مثل TRK-DRV-2026-0811) لمتابعة حالة الرحلة.'
        ),
        referenceId: 'TRIP-2026-0811',
        requisitionTitle: pick('Single-Truck Spot Haulage Trip', 'رحلة نقل فوري لشاحنة فردية'),
        tenderTitle: pick('Direct Single-Truck Spot Load', 'حمولة فورية مباشرة لشاحنة فردية'),
        documentTitle: pick('ePOD_Signed_Waybill.pdf', 'سند التسليم الإلكتروني ePOD.pdf'),
        cargoDescription: pick('General Dry Cargo / Palletized Load...', 'بضائع جافة / حمولة طبالي...'),
        rateCardLocation: pick("Aden → Sana'a / Mukalla", 'عدن ← صنعاء / المكلا'),
        kybDocNumber: 'DRV-HVY-2026-77401',
        kybAuthority: pick(
          'Traffic Authority / Heavy Commercial License',
          'إدارة المرور / رخصة النقل الثقيل'
        ),
        vaultRef: 'TRK-DRV-2026-0811',
      };
    }
    case 'SEA_CARRIER_LINE': {
      const email = cleanSlug ? `chartering@${cleanSlug}.com` : 'chartering@ocean-line.com';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+968 2321 0000',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your shipping line chartering or vessel operations email.',
          'سجّل الدخول ببريد عمليات السفن أو التأجير البحري للخط الملاحي.'
        ),
        loginScopeLabel: pick(
          'Ocean Shipping Line · Vessel & B/L Portal',
          'بوابة الخط الملاحي البحري وبوالص B/L'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'BL-SEA-',
        trackingRef: 'BL-SEA-2026-9901',
        trackingHelperText: pick(
          'Enter a Master B/L number, voyage code, or container ref (e.g. BL-SEA-2026-9901) to view ocean status.',
          'أدخل رقم بوليصة الشحن البحري B/L أو رمز الرحلة أو الحاوية (مثل BL-SEA-2026-9901) لمتابعة الشحنة البحرية.'
        ),
        referenceId: 'VOY-2026-SLL-ADE',
        requisitionTitle: pick(
          'Ocean Container / Vessel Charter Booking — Salalah → Aden',
          'حجز حاويات بحرية أو استئجار سفينة — صلالة ← عدن'
        ),
        tenderTitle: pick(
          'Ocean FCL / Reefer Vessel Charter Bid',
          'عرض استئجار سفينة وحاويات بحرية FCL / مبردة'
        ),
        documentTitle: pick('Master_BL_Vessel_Manifest.pdf', 'بوليصة الشحن البحري ومنافيست السفينة.pdf'),
        cargoDescription: pick(
          '40ft Reefer Containers / Ocean Breakbulk...',
          'حاويات 40 قدم مبردة / بضائع بحرية عامة...'
        ),
        rateCardLocation: pick('Salalah (OMSLL) → Aden (YEADE)', 'ميناء صلالة ← ميناء عدن / الحديدة'),
        kybDocNumber: 'IMO-NVOCC-2026-550',
        kybAuthority: pick(
          'Maritime Affairs & Port Authority',
          'الهيئة العامة للشؤون البحرية ومؤسسة الموانئ'
        ),
        vaultRef: 'BL-SEA-2026-9901',
      };
    }
    case 'AIR_CARRIER_CARGO': {
      const email = cleanSlug ? `cargo@${cleanSlug}.aero` : 'cargo@air-freight.aero';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+971 4 200 0000',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your airline cargo / GSA operations email.',
          'سجّل الدخول ببريد عمليات الشحن الجوي أو الوكيل العام GSA.'
        ),
        loginScopeLabel: pick(
          'Air Cargo & e-AWB Operations Portal',
          'بوابة الشحن الجوي وبوالص e-AWB'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'AWB-AIR-',
        trackingRef: 'AWB-176-20268812',
        trackingHelperText: pick(
          'Enter an IATA e-AWB number or flight charter reference (e.g. AWB-176-20268812) to track air cargo.',
          'أدخل رقم بوليصة الشحن الجوي e-AWB أو مرجع الرحلة (مثل AWB-176-20268812) لمتابعة الشحنة الجوية.'
        ),
        referenceId: 'FLT-ULD-2026-440',
        requisitionTitle: pick(
          'Urgent Air Cargo Cold-Chain Charter — DXB → ADE',
          'رحلة شحن جوي مبرد عاجلة — دبي (DXB) ← عدن (ADE)'
        ),
        tenderTitle: pick('Air Cargo & Multi-Stop Charter Bid', 'عرض شحن جوي واستئجار طائرة شحن'),
        documentTitle: pick('IATA_eAWB_ULD_Manifest.pdf', 'بوليصة الشحن الجوي e-AWB ومنافيست ULD.pdf'),
        cargoDescription: pick(
          'Pharma Cold-Chain / Air ULD Pallets...',
          'شحنات دوائية مبردة / وحدات شحن جوي ULD...'
        ),
        rateCardLocation: pick('Dubai Intl (DXB) → Aden Intl (ADE)', 'مطار دبي (DXB) ← مطار عدن (ADE)'),
        kybDocNumber: 'IATA-GSA-2026-119',
        kybAuthority: pick(
          'Civil Aviation Authority / IATA',
          'الهيئة العامة للطيران المدني / اتحاد النقل الجوي IATA'
        ),
        vaultRef: 'AWB-176-20268812',
      };
    }
    case 'CUSTOMS_BROKER': {
      const email = cleanSlug ? `clearance@${cleanSlug}.com` : 'clearance@customs-broker.com';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+967 772 345 678',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your licensed customs brokerage email or WhatsApp number.',
          'سجّل الدخول ببريد مكتب التخليص الجمركي المرخص أو رقم واتساب.'
        ),
        loginScopeLabel: pick(
          'Licensed Customs Clearance & Exemptions Portal',
          'بوابة التخليص الجمركي المرخص والإعفاءات'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'ACD-CUS-',
        trackingRef: 'ACD-CUS-2026-7104',
        trackingHelperText: pick(
          'Enter a customs declaration, ACD/SAD filing, or exemption file ID (e.g. ACD-CUS-2026-7104).',
          'أدخل رقم البيان الجمركي أو ملف الإعفاء أو ACD (مثل ACD-CUS-2026-7104) لمتابعة حالة التخليص.'
        ),
        referenceId: 'SAD-EXM-2026-220',
        requisitionTitle: pick(
          'Port & Border Customs Clearance & Release Order',
          'تخليص جمركي وأمر إفراج مباشر للميناء والمنفذ الحدودي'
        ),
        tenderTitle: pick(
          'Customs Clearance & Border Checkpoint Lot Bid',
          'عرض حزمة تخليص جمركي وتخليص المنافذ الحدودية'
        ),
        documentTitle: pick('SAD_Declaration_Exemption_Pack.pdf', 'ملف البيان الجمركي وشهادة الإعفاء.pdf'),
        cargoDescription: pick(
          'HS-Classified Cargo / Bonded Transit Entry...',
          'بضائع مصنفة برموز HS / عبور جمركي...'
        ),
        rateCardLocation: pick('Aden Port / Shahen / Al Wadeeah', 'ميناء عدن / منفذ شحن / الوديعة'),
        kybDocNumber: 'CB-LIC-2026-4410',
        kybAuthority: pick('Customs Authority / ZATCA', 'مصلحة الجمارك / هيئة الزكاة والجمارك'),
        vaultRef: 'ACD-CUS-2026-7104',
      };
    }
    case 'WAREHOUSE_OPERATOR': {
      const email = cleanSlug ? `wms@${cleanSlug}.com` : 'wms@bonded-warehouse.com';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+967 774 567 890',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your bonded warehouse / WMS operations email.',
          'سجّل الدخول ببريد عمليات المستودع الجمركي ونظام WMS.'
        ),
        loginScopeLabel: pick(
          'Bonded Warehouse & SLED Inventory Portal',
          'بوابة المستودعات الجمركية وإدارة المخزون SLED'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'GRN-WMS-',
        trackingRef: 'GRN-WMS-2026-0891',
        trackingHelperText: pick(
          'Enter a GRN receipt number, warehouse stock batch, or dispatch ID (e.g. GRN-WMS-2026-0891).',
          'أدخل رقم سند الاستلام GRN أو دفعة المخزون (مثل GRN-WMS-2026-0891) لمتابعة حالة التخزين.'
        ),
        referenceId: 'GRN-WMS-2026-0891',
        requisitionTitle: pick(
          'Bonded Cold-Storage Receiving & Pallet Handling',
          'استلام وتخزين مبرد جمركي ومناولة الطبالي'
        ),
        tenderTitle: pick('Bonded Warehouse Storage & Handling Schedule', 'جدول خدمات التخزين والمناولة الجمركية'),
        documentTitle: pick('GRN_Tally_SLED_Batch_Sheet.xlsx', 'سند استلام GRN وكشف صلاحية الدفعات.xlsx'),
        cargoDescription: pick(
          'Bonded Pallets / SLED-Tracked Stock...',
          'طبالي مخزنة / دفعات خاضعة لصلاحية SLED...'
        ),
        rateCardLocation: pick('Aden Free Zone / Bonded Hub', 'المنطقة الحرة عدن / المستودع الجمركي'),
        kybDocNumber: 'WH-BOND-2026-309',
        kybAuthority: pick(
          'Free Zone Authority / Bonded Customs',
          'هيئة المنطقة الحرة / مصلحة الجمارك'
        ),
        vaultRef: 'GRN-WMS-2026-0891',
      };
    }
    case 'FREIGHT_FORWARDER_3PL': {
      const email = cleanSlug ? `ops@${cleanSlug}.com` : 'ops@3pl-forwarder.com';
      return {
        canonicalType,
        viewerPersona,
        email,
        phone: '+967 775 678 901',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your 3PL multimodal forwarding email or WhatsApp number.',
          'سجّل الدخول ببريد وكيل الشحن الدولي و3PL أو رقم واتساب.'
        ),
        loginScopeLabel: pick(
          '3PL & Multimodal Freight Forwarder Portal',
          'بوابة وكيل الشحن الدولي و3PL متعدد الوسائط'
        ),
        showDualLoginTabs: true,
        trackingPrefix: 'TRK-3PL-',
        trackingRef: 'TRK-3PL-2026-5501',
        trackingHelperText: pick(
          'Enter a multimodal job ref, B/L, AWB, or truck shipment ref (e.g. TRK-3PL-2026-5501).',
          'أدخل مرجع عملية الشحن المتعددة أو بوليصة B/L أو AWB (مثل TRK-3PL-2026-5501).'
        ),
        referenceId: 'JOB-3PL-2026-901',
        requisitionTitle: pick(
          "Multimodal Sea-to-Road Corridor Job — Salalah → Sana'a",
          'عملية شحن متعددة الوسائط (بحري-بري) — صلالة ← صنعاء'
        ),
        tenderTitle: pick(
          'Multimodal 3PL Sub-Carrier Convoy Tender',
          'مناقصة نقل متعددة الوسائط للناقلين الفرعيين 3PL'
        ),
        documentTitle: pick('Multimodal_Manifest_RateCard.xlsx', 'منافيست وبطاقة أسعار متعددة الوسائط.xlsx'),
        cargoDescription: pick(
          'Containerized FCL / Palletized Multimodal Cargo...',
          'حاويات FCL / بضائع متعددة الوسائط...'
        ),
        rateCardLocation: pick("Salalah → Aden / Shahen / Sana'a", 'صلالة ← عدن / شحن / صنعاء'),
        kybDocNumber: '3PL-FF-2026-6102',
        kybAuthority: pick(
          'Ministry of Transport / Freight Forwarders Association',
          'وزارة النقل / اتحاد وكلاء الشحن الدولي'
        ),
        vaultRef: 'TRK-3PL-2026-5501',
      };
    }
    case 'PLATFORM_SUPER_ADMIN': {
      return {
        canonicalType,
        viewerPersona,
        email: 'ops@trucker-ye.online',
        phone: '+967 736 735 733',
        authIdentifier: 'ops@trucker-ye.online',
        loginHelperText: pick(
          'Sign in with your platform governance credentials.',
          'سجّل الدخول ببيانات برج التحكم المركزي للمنصة.'
        ),
        loginScopeLabel: pick(
          'Trucker OS Control Tower · Super Admin',
          'برج التحكم المركزي — تراكر أُو إس'
        ),
        showDualLoginTabs: true,
        trackingPrefix: 'TRK-OS-',
        trackingRef: 'TRK-OS-2026-1001',
        trackingHelperText: pick(
          'Enter any platform shipment ref, COTO dossier, B/L, or AWB to inspect corridor status.',
          'أدخل أي مرجع شحنة أو ملف COTO أو بوليصة B/L أو AWB لمتابعة الحالة على المنصة.'
        ),
        referenceId: 'ADM-2026-001',
        requisitionTitle: pick('Platform Oversighted Corridor Requisition', 'طلب شحن خاضع لإشراف المنصة'),
        tenderTitle: pick('Platform Multi-Corridor Freight Tender', 'مناقصة نقل مركزية على الممرات'),
        documentTitle: pick('Solicitation_Pack_2026.pdf', 'حزمة وثائق المناقصة 2026.pdf'),
        cargoDescription: pick('General / Relief / Cold-Chain Cargo...', 'بضائع عامة / إغاثية / مبردة...'),
        rateCardLocation: pick("Aden / Salalah / Sana'a", 'عدن / صلالة / صنعاء'),
        kybDocNumber: 'PLATFORM-GOV-2026',
        kybAuthority: pick('Trucker OS Governance', 'حوكمة منصة تراكر أُو إس'),
        vaultRef: 'TRK-OS-2026-1001',
      };
    }
    case 'CARRIER_FLEET':
    default: {
      const email = cleanSlug ? `dispatch@${cleanSlug}.com` : 'dispatch@fleet-carrier.com';
      return {
        canonicalType: 'CARRIER_FLEET',
        viewerPersona,
        email,
        phone: '+967 771 223 344',
        authIdentifier: email,
        loginHelperText: pick(
          'Sign in with your fleet dispatch email or verified WhatsApp number.',
          'سجّل الدخول ببريد إدارة الأسطول والتشغيل أو رقم واتساب الموثق.'
        ),
        loginScopeLabel: pick(
          'Carrier Fleet & Dispatch Portal',
          'بوابة أسطول النقل البري والتشغيل'
        ),
        showDualLoginTabs: false,
        trackingPrefix: 'TRK-FLT-',
        trackingRef: 'TRK-FLT-2026-2055',
        trackingHelperText: pick(
          'Enter a shipment reference or commercial truck plate (e.g. TRK-FLT-2026-2055) to track fleet status.',
          'أدخل رقم الشحنة أو رقم لوحة الشاحنة (مثل TRK-FLT-2026-2055) لمتابعة حالة الأسطول.'
        ),
        referenceId: 'FLT-BID-2026-301',
        requisitionTitle: pick('Overland Fleet Transport Order', 'أمر نقل بري لأسطول الشاحنات'),
        tenderTitle: pick('Road Fleet Convoy Bid', 'عطاء قافلة نقل بري'),
        documentTitle: pick('Fleet_Compliance_Insurance_Pack.pdf', 'ملف امتثال الأسطول والتأمين.pdf'),
        cargoDescription: pick('Flatbed / Reefer / Dry Box Road Cargo...', 'شحنة مسطحة / مبردة / صندوق مغلق...'),
        rateCardLocation: pick("Aden → Sana'a / Shahen", 'عدن ← صنعاء / منفذ شحن'),
        kybDocNumber: 'FLT-LIC-2026-4410',
        kybAuthority: pick(
          'Land Transport Regulatory Authority',
          'الهيئة العامة لتنظيم شؤون النقل البري'
        ),
        vaultRef: 'TRK-FLT-2026-2055',
      };
    }
  }
}

// ============================================================================
// Per-Tenant Billing, Finance, Payments & Accounting Gate Matrix (All 10 Types)
// ============================================================================

export type BillingSubscriptionCategory =
  | 'SHIPPER_ENTERPRISE'
  | 'NGO_HUMANITARIAN'
  | 'CARRIER_FLEET'
  | 'BROKER_3PL'
  | 'WHITE_LABEL';

export type CanonicalAccountingActionCode =
  | 'ESCROW_HOLD'
  | 'ESCROW_RELEASE'
  | 'BROKERAGE_ACCRUAL'
  | 'FUEL_ADVANCE'
  | 'QUICKPAY_PAYOUT';

export type CanonicalPaymentMethodKey =
  | 'ESCROW_WALLET'
  | 'BANK_WIRE_ACH'
  | 'LETTER_OF_CREDIT'
  | 'CORPORATE_CREDIT'
  | 'KURAIMI_E_WALLET'
  | 'JAWALI_WALLET'
  | 'QUICKPAY_48H';

export interface TenantBillingFinanceSpec {
  canonicalType: CanonicalTenantType;
  /** Platform marketplace commission in basis points (0 = strict 0% humanitarian lock) */
  platformFeeBps: number;
  /** Strict 0% humanitarian fee lock (UN_NGO_HUMANITARIAN only) */
  humanitarianZeroFeeLocked: boolean;
  /** Whether Fleet Pro / carrier truck-quota paywalls may ever be displayed or subscribed */
  showsFleetProPaywall: boolean;
  /** Strictly allowed subscription plan categories for this tenant type */
  allowedSubscriptionCategories: readonly BillingSubscriptionCategory[];
  /** Strictly allowed accounting action codes for this tenant type */
  allowedAccountingActions: readonly CanonicalAccountingActionCode[];
  /** Strictly allowed settlement / payment methods */
  allowedPaymentMethods: readonly CanonicalPaymentMethodKey[];
  /** US GAAP GL segregation invariants */
  escrowTrustGlAccount: '1010';
  operatingCashGlAccount: '1000';
  strictEscrowSegregation: true;
  billingBadgeEn: string;
  billingBadgeAr: string;
}

export const TENANT_BILLING_FINANCE_MATRIX: Record<
  CanonicalTenantType,
  TenantBillingFinanceSpec
> = {
  UN_NGO_HUMANITARIAN: {
    canonicalType: 'UN_NGO_HUMANITARIAN',
    platformFeeBps: 0,
    humanitarianZeroFeeLocked: true,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: ['NGO_HUMANITARIAN'],
    allowedAccountingActions: ['ESCROW_HOLD', 'ESCROW_RELEASE'],
    allowedPaymentMethods: [
      'ESCROW_WALLET',
      'BANK_WIRE_ACH',
      'LETTER_OF_CREDIT',
      'CORPORATE_CREDIT',
    ],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: '0% Humanitarian Fee Locked · GL 1010 Escrow Trust',
    billingBadgeAr: 'عمولة إنسانية 0% مقفلة · حساب أمانة الضمان 1010',
  },
  SHIPPER_COMMERCIAL: {
    canonicalType: 'SHIPPER_COMMERCIAL',
    platformFeeBps: 350,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: ['SHIPPER_ENTERPRISE', 'WHITE_LABEL'],
    allowedAccountingActions: ['ESCROW_HOLD', 'ESCROW_RELEASE'],
    allowedPaymentMethods: [
      'ESCROW_WALLET',
      'BANK_WIRE_ACH',
      'LETTER_OF_CREDIT',
      'CORPORATE_CREDIT',
      'KURAIMI_E_WALLET',
    ],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Commercial Shipper Escrow · GL 1010 / 1000 Segregated',
    billingBadgeAr: 'ضمان الشاحن التجاري · فصل كامل بين 1010 و1000',
  },
  CARRIER_FLEET: {
    canonicalType: 'CARRIER_FLEET',
    platformFeeBps: 350,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: true,
    allowedSubscriptionCategories: ['CARRIER_FLEET', 'WHITE_LABEL'],
    allowedAccountingActions: ['ESCROW_RELEASE', 'FUEL_ADVANCE', 'QUICKPAY_PAYOUT'],
    allowedPaymentMethods: [
      'ESCROW_WALLET',
      'BANK_WIRE_ACH',
      'KURAIMI_E_WALLET',
      'JAWALI_WALLET',
      'QUICKPAY_48H',
    ],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Carrier Fleet Settlements · 40% Fuel Cap & 48h QuickPay',
    billingBadgeAr: 'تسويات أسطول النقل · سقف سلفة 40% وQuickPay 48س',
  },
  OWNER_OPERATOR: {
    canonicalType: 'OWNER_OPERATOR',
    platformFeeBps: 350,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: true,
    allowedSubscriptionCategories: ['CARRIER_FLEET'],
    allowedAccountingActions: ['ESCROW_RELEASE', 'FUEL_ADVANCE', 'QUICKPAY_PAYOUT'],
    allowedPaymentMethods: [
      'ESCROW_WALLET',
      'KURAIMI_E_WALLET',
      'JAWALI_WALLET',
      'QUICKPAY_48H',
    ],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Owner-Operator Direct Payouts · GL 1010 Escrow Protected',
    billingBadgeAr: 'مستحقات السائق المستقل · محمية بحساب الضمان 1010',
  },
  SEA_CARRIER_LINE: {
    canonicalType: 'SEA_CARRIER_LINE',
    platformFeeBps: 250,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: ['BROKER_3PL', 'WHITE_LABEL'],
    allowedAccountingActions: ['ESCROW_HOLD', 'ESCROW_RELEASE'],
    allowedPaymentMethods: ['ESCROW_WALLET', 'BANK_WIRE_ACH', 'LETTER_OF_CREDIT'],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Ocean Line Charter & B/L Settlements · GL 1010 Escrow',
    billingBadgeAr: 'تسويات الخط الملاحي وبوالص B/L · ضمان 1010',
  },
  AIR_CARRIER_CARGO: {
    canonicalType: 'AIR_CARRIER_CARGO',
    platformFeeBps: 250,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: ['BROKER_3PL', 'WHITE_LABEL'],
    allowedAccountingActions: ['ESCROW_HOLD', 'ESCROW_RELEASE'],
    allowedPaymentMethods: ['ESCROW_WALLET', 'BANK_WIRE_ACH', 'LETTER_OF_CREDIT'],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Air Cargo & e-AWB Charter Settlements · GL 1010 Escrow',
    billingBadgeAr: 'تسويات الشحن الجوي وe-AWB · ضمان 1010',
  },
  CUSTOMS_BROKER: {
    canonicalType: 'CUSTOMS_BROKER',
    platformFeeBps: 200,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: ['BROKER_3PL', 'WHITE_LABEL'],
    allowedAccountingActions: ['ESCROW_HOLD', 'ESCROW_RELEASE'],
    allowedPaymentMethods: ['ESCROW_WALLET', 'BANK_WIRE_ACH', 'KURAIMI_E_WALLET'],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Customs Disbursement & Clearance Ledger · GL 1010 / 2200',
    billingBadgeAr: 'دفتر التخليص الجمركي والرسوم · حساب 1010 / 2200',
  },
  WAREHOUSE_OPERATOR: {
    canonicalType: 'WAREHOUSE_OPERATOR',
    platformFeeBps: 250,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: ['SHIPPER_ENTERPRISE', 'WHITE_LABEL'],
    allowedAccountingActions: ['ESCROW_HOLD', 'ESCROW_RELEASE'],
    allowedPaymentMethods: ['ESCROW_WALLET', 'BANK_WIRE_ACH', 'CORPORATE_CREDIT'],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Bonded WMS Storage & Fulfillment Billing · GL 4035 / 1010',
    billingBadgeAr: 'فوترة التخزين والمستودعات الجمركية · حساب 4035 / 1010',
  },
  FREIGHT_FORWARDER_3PL: {
    canonicalType: 'FREIGHT_FORWARDER_3PL',
    platformFeeBps: 250,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: true,
    allowedSubscriptionCategories: ['BROKER_3PL', 'CARRIER_FLEET', 'WHITE_LABEL'],
    allowedAccountingActions: [
      'ESCROW_HOLD',
      'ESCROW_RELEASE',
      'BROKERAGE_ACCRUAL',
      'FUEL_ADVANCE',
      'QUICKPAY_PAYOUT',
    ],
    allowedPaymentMethods: [
      'ESCROW_WALLET',
      'BANK_WIRE_ACH',
      'LETTER_OF_CREDIT',
      'CORPORATE_CREDIT',
      'KURAIMI_E_WALLET',
      'JAWALI_WALLET',
      'QUICKPAY_48H',
    ],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Hybrid 3PL Brokerage & Multimodal Escrow · GL 1010 / 4010',
    billingBadgeAr: 'الوساطة الهجينة 3PL والضمان متعدد الوسائط · 1010 / 4010',
  },
  PLATFORM_SUPER_ADMIN: {
    canonicalType: 'PLATFORM_SUPER_ADMIN',
    platformFeeBps: 0,
    humanitarianZeroFeeLocked: false,
    showsFleetProPaywall: false,
    allowedSubscriptionCategories: [
      'SHIPPER_ENTERPRISE',
      'NGO_HUMANITARIAN',
      'CARRIER_FLEET',
      'BROKER_3PL',
      'WHITE_LABEL',
    ],
    allowedAccountingActions: [
      'ESCROW_HOLD',
      'ESCROW_RELEASE',
      'BROKERAGE_ACCRUAL',
      'FUEL_ADVANCE',
      'QUICKPAY_PAYOUT',
    ],
    allowedPaymentMethods: [
      'ESCROW_WALLET',
      'BANK_WIRE_ACH',
      'LETTER_OF_CREDIT',
      'CORPORATE_CREDIT',
      'KURAIMI_E_WALLET',
      'JAWALI_WALLET',
      'QUICKPAY_48H',
    ],
    escrowTrustGlAccount: '1010',
    operatingCashGlAccount: '1000',
    strictEscrowSegregation: true,
    billingBadgeEn: 'Platform Treasury Oversight · GL 1010 vs 1000 Segregated',
    billingBadgeAr: 'الرقابة المركزية للخزينة · فصل صارم بين 1010 و1000',
  },
};

export interface ResolvedTenantBillingFinanceProfile extends TenantBillingFinanceSpec {
  roleClass: UserRoleClass;
  canManageBillingSubscription: boolean;
  canPostAccountingActions: boolean;
  canDispatchGatewayPayouts: boolean;
  canRecordOrRefundPayments: boolean;
}

export function resolveTenantBillingFinanceProfile(
  rawTenantType?: string | null,
  rawUserRole?: string | null,
  rawActiveRole?: string | null
): ResolvedTenantBillingFinanceProfile {
  const canonical = normalizeCanonicalTenantType(rawTenantType, rawUserRole);
  const spec = TENANT_BILLING_FINANCE_MATRIX[canonical];
  const roleClass = resolveUserRoleClass(rawUserRole, rawActiveRole);
  const isAdminOrSuper = roleClass === 'SUPER_ADMIN' || roleClass === 'ADMIN';
  const isCheckerOrAdmin = isAdminOrSuper || roleClass === 'CHECKER';

  return {
    ...spec,
    roleClass,
    canManageBillingSubscription: isAdminOrSuper,
    canPostAccountingActions: isCheckerOrAdmin,
    canDispatchGatewayPayouts: isCheckerOrAdmin,
    canRecordOrRefundPayments: isCheckerOrAdmin,
  };
}

export function isSubscriptionCategoryAllowedForTenant(
  category: string,
  rawTenantType?: string | null,
  rawUserRole?: string | null
): boolean {
  const canonical = normalizeCanonicalTenantType(rawTenantType, rawUserRole);
  const spec = TENANT_BILLING_FINANCE_MATRIX[canonical];
  return spec.allowedSubscriptionCategories.includes(
    String(category || '').trim().toUpperCase() as BillingSubscriptionCategory
  );
}

export function isAccountingActionAllowedForTenant(
  actionCode: string,
  rawTenantType?: string | null,
  rawUserRole?: string | null
): boolean {
  const canonical = normalizeCanonicalTenantType(rawTenantType, rawUserRole);
  const spec = TENANT_BILLING_FINANCE_MATRIX[canonical];
  return spec.allowedAccountingActions.includes(
    String(actionCode || '').trim().toUpperCase() as CanonicalAccountingActionCode
  );
}
