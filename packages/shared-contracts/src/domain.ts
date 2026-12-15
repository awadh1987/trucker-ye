/**
 * Trucker OS (trucker-ye.online) — Shared Domain Models & API Contracts.
 *
 * Mirrors the canonical SQLAlchemy / Pydantic v2 schema in `apps/api_python/models.py`
 * and extends it for the Three-Pillar Marketplace, dual client relationships,
 * communications, notifications, 2FA auth, and dynamic public `<slug>` entities.
 */

export type LocaleCode = 'en' | 'ar';
export type TextDirection = 'ltr' | 'rtl';
export type CurrencyCode = 'USD' | 'SAR' | 'YER_ADEN' | 'YER_SANAA';
export type ThemeMode = 'dark' | 'light' | 'desert';

export type TenantType =
  | 'CARRIER'
  | 'SHIPPER'
  | 'BROKER'
  | 'HYBRID'
  | 'WAREHOUSE_3PL'
  | 'PLATFORM';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'PLATFORM_OPS'
  | 'CARRIER_ADMIN'
  | 'DISPATCHER'
  | 'DRIVER'
  | 'SHIPPER_ADMIN'
  | 'BROKER_AGENT'
  | 'WAREHOUSE_MANAGER'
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
  | 'MAINTENANCE';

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

export type NotificationChannel = 'IN_APP' | 'WHATSAPP' | 'SMS' | 'EMAIL' | 'PUSH';
export type EntitySlugType = 'TENANT' | 'TRUCK' | 'SHIPMENT' | 'HUB';
export type SlugSubSection = 'overview' | 'fleet' | 'loads' | 'escrow' | 'tracking';

export type RegistrationTrack = 'TRUCKER' | 'FLEET' | 'SHIPPER' | 'HYBRID';
export type ActivePortalRole = 'SHIPPER' | 'CARRIER' | 'DRIVER' | 'BROKER' | 'ADMIN';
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

export interface TruckUnitSummary {
  id: string;
  slug: string;
  plate: string;
  model: string;
  type: TruckType | string;
  driver: string;
  license: string;
  rate: number; // integer USD cents (BIGINT-safe)
  perKmRateCents?: number; // integer USD cents
  payloadKg?: number;
  status: TruckAvailabilityStatus | string;
  city_en?: string;
  city_ar?: string;
  corridorLabelEn?: string;
  corridorLabelAr?: string;
  carrier_slug?: string;
  carrier_name_en?: string;
  carrier_name_ar?: string;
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
  latitude: number;
  longitude: number;
  archived?: boolean;
  archivedAt?: string;
  deleted?: boolean;
}

export interface ShipmentSummary {
  id: string;
  slug: string;
  ref: string;
  titleEn: string;
  titleAr: string;
  route: string;
  routeAr?: string;
  originHubCode?: string;
  destinationHubCode?: string;
  cargoWeightKg?: number;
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
  | 'ADMIN_GOVERNANCE';

export type NotificationPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL';

export interface PlatformNotificationRecord {
  id: string;
  recipientUserId?: string;
  recipientTenantSlug?: string;
  recipientRoleScope?: 'ALL' | 'SHIPPER' | 'CARRIER' | 'ADMIN' | 'SUPER_ADMIN';
  category: NotificationCategory;
  priority: NotificationPriority;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  deepLink: string;
  operationId?: string;
  channelsDispatched: NotificationChannel[];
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
  channel: 'WHATSAPP' | 'EMAIL';
  direction: 'OUTBOUND' | 'INBOUND';
  provider: 'META_CLOUD_API' | 'TWILIO_WHATSAPP' | 'SMTP_LIVE' | 'SANDBOX_OUTBOX';
  status: 'SENT' | 'FALLBACK_SENT' | 'DELIVERED' | 'RECEIVED' | 'SANDBOX_LOGGED' | 'FAILED';
  destination: string;
  operationId?: string;
  templateType?: EmailTemplateType | string;
  subjectEn?: string;
  subjectAr?: string;
  bodyPreviewEn: string;
  bodyPreviewAr: string;
  htmlBody?: string;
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


