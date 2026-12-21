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
