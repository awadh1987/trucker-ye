"""Trucker OS (trucker-ye.online) — Phase 1 Database Models & Bootstrap.

SQLAlchemy 2.0 Async + GeoAlchemy2 (PostGIS) + TimescaleDB schema covering:
- Multi-Tenant IAM & White-Label Portal Configuration
- Yemen & GCC Logistics Hubs (12 built-in geospatial hubs)
- Pillar 1: Truck Portal (driver.trucker-ye.online) & Live Availability Toggles
- Pillar 2: Shipper/Trader/Broker Portal (shipper.trucker-ye.online) & Direct Rentals
- Pillar 3: Public Marketplace (market.trucker-ye.online) with Guest PII Masking
- 10-Second Live GPS Telemetry (TimescaleDB Hypertable)
- WMS Multi-UoM Inventory & Offline-First Warehouse Scanner Ledger
- US GAAP Double-Entry Accounting Engine (Integer USD Cents BIGINT + Multi-Currency)
"""

from __future__ import annotations

import enum
import os
import uuid
from collections.abc import AsyncGenerator
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from geoalchemy2 import Geography
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Index,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


# ==============================================================================
# Dialect-Agnostic Type Helpers & Declarative Base
# ==============================================================================

# Use SQLAlchemy 2.0 Uuid(as_uuid=True) natively on PostgreSQL and portably on SQLite.
UUID = Uuid
JSON_TYPE = JSON().with_variant(JSONB(), "postgresql")


def geo_point_type() -> Any:
    """PostGIS Geography(POINT, 4326) on PostgreSQL; WKT Text fallback on SQLite."""
    return Geography(geometry_type="POINT", srid=4326, spatial_index=True).with_variant(
        Text(), "sqlite"
    )


class Base(DeclarativeBase):
    """Root declarative base for all Trucker OS ORM entities."""

    type_annotation_map = {
        dict[str, Any]: JSON_TYPE,
    }


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class TimestampMixin:
    """Standard audit timestamps for mutable operational tables."""

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
        nullable=False,
    )


# ==============================================================================
# Core Domain Enumerations
# ==============================================================================


class CurrencyCode(str, enum.Enum):
    """Supported display & settlement currencies (ledger base is always USD cents)."""

    # Yemen & GCC (9 — YER_ADEN and YER_SANAA kept strictly distinct)
    USD = "USD"
    SAR = "SAR"
    YER_ADEN = "YER_ADEN"
    YER_SANAA = "YER_SANAA"
    AED = "AED"
    QAR = "QAR"
    KWD = "KWD"
    BHD = "BHD"
    OMR = "OMR"
    # Global Trade & Humanitarian (7)
    EUR = "EUR"
    GBP = "GBP"
    CNY = "CNY"
    TRY = "TRY"
    EGP = "EGP"
    JOD = "JOD"
    INR = "INR"


class LocaleCode(str, enum.Enum):
    """Bilingual RTL / LTR UI & notification locales."""

    AR = "ar"
    EN = "en"


class TenantType(str, enum.Enum):
    """Multi-tenant organization classifications across the 3-Pillar & Phase 12 platform."""

    PLATFORM_OPERATOR = "PLATFORM_OPERATOR"
    CARRIER_FLEET = "CARRIER_FLEET"
    OWNER_OPERATOR = "OWNER_OPERATOR"
    SHIPPER_ENTERPRISE = "SHIPPER_ENTERPRISE"
    TRADER_WHOLESALER = "TRADER_WHOLESALER"
    FREIGHT_BROKER = "FREIGHT_BROKER"
    WAREHOUSE_OPERATOR = "WAREHOUSE_OPERATOR"
    NGO_HUMANITARIAN = "NGO_HUMANITARIAN"
    CUSTOMS_BROKER = "CUSTOMS_BROKER"
    # Phase 12 Canonical 10-Type Taxonomy additions (additive, non-breaking)
    SHIPPER_COMMERCIAL = "SHIPPER_COMMERCIAL"
    UN_NGO_HUMANITARIAN = "UN_NGO_HUMANITARIAN"
    SEA_CARRIER_LINE = "SEA_CARRIER_LINE"
    AIR_CARRIER_CARGO = "AIR_CARRIER_CARGO"
    FREIGHT_FORWARDER_3PL = "FREIGHT_FORWARDER_3PL"
    PLATFORM_SUPER_ADMIN = "PLATFORM_SUPER_ADMIN"


class UserRole(str, enum.Enum):
    """Role-based access control across white-label portals and mobile apps."""

    SUPER_ADMIN = "SUPER_ADMIN"
    PLATFORM_OPS = "PLATFORM_OPS"
    FINANCE_CONTROLLER = "FINANCE_CONTROLLER"
    TENANT_ADMIN = "TENANT_ADMIN"
    CARRIER_ADMIN = "CARRIER_ADMIN"
    SHIPPER_ADMIN = "SHIPPER_ADMIN"
    DISPATCHER = "DISPATCHER"
    DRIVER = "DRIVER"
    SHIPPER_MANAGER = "SHIPPER_MANAGER"
    BROKER_AGENT = "BROKER_AGENT"
    ACCOUNTANT = "ACCOUNTANT"
    WAREHOUSE_MANAGER = "WAREHOUSE_MANAGER"
    WAREHOUSE_SUPERVISOR = "WAREHOUSE_SUPERVISOR"
    WAREHOUSE_SCANNER = "WAREHOUSE_SCANNER"
    NGO_ADMIN = "NGO_ADMIN"
    NGO_LOGISTICS_OFFICER = "NGO_LOGISTICS_OFFICER"
    CUSTOMS_BROKER = "CUSTOMS_BROKER"


class TruckAvailabilityStatus(str, enum.Enum):
    """Pillar 1 instant availability toggles for registered commercial trucks."""

    AVAILABLE_NOW = "AVAILABLE_NOW"
    AVAILABLE_SOON = "AVAILABLE_SOON"
    EN_ROUTE_LOADED = "EN_ROUTE_LOADED"
    NOT_AVAILABLE = "NOT_AVAILABLE"
    MAINTENANCE = "MAINTENANCE"


class TruckType(str, enum.Enum):
    """Commercial heavy vehicle body classes common across Yemen & GCC corridors."""

    FLATBED_12M = "FLATBED_12M"
    CURTAINSIDER = "CURTAINSIDER"
    REEFER_CHILLED = "REEFER_CHILLED"
    REEFER_FROZEN = "REEFER_FROZEN"
    DRY_BOX_VAN = "DRY_BOX_VAN"
    FUEL_TANKER = "FUEL_TANKER"
    WATER_TANKER = "WATER_TANKER"
    LOWBED_HEAVY = "LOWBED_HEAVY"
    TIPPER_DUMP = "TIPPER_DUMP"
    CONTAINER_CHASSIS_40FT = "CONTAINER_CHASSIS_40FT"
    CONTAINER_CHASSIS_20FT = "CONTAINER_CHASSIS_20FT"
    DYNA_LIGHT_TRUCK = "DYNA_LIGHT_TRUCK"


class ShipmentStatus(str, enum.Enum):
    """End-to-end freight lifecycle from marketplace publication to settled POD."""

    DRAFT = "DRAFT"
    OPEN_MARKETPLACE = "OPEN_MARKETPLACE"
    BIDDING_REVIEW = "BIDDING_REVIEW"
    BOOKED_ESCROW_PENDING = "BOOKED_ESCROW_PENDING"
    ESCROW_FUNDED = "ESCROW_FUNDED"
    DISPATCHED = "DISPATCHED"
    AT_PICKUP = "AT_PICKUP"
    IN_TRANSIT = "IN_TRANSIT"
    AT_BORDER_CUSTOMS = "AT_BORDER_CUSTOMS"
    AT_DELIVERY = "AT_DELIVERY"
    POD_VERIFIED = "POD_VERIFIED"
    SETTLED = "SETTLED"
    DISPUTED = "DISPUTED"
    CANCELLED = "CANCELLED"


class BidStatus(str, enum.Enum):
    """Marketplace carrier bid lifecycle."""

    SUBMITTED = "SUBMITTED"
    SHORTLISTED = "SHORTLISTED"
    ACCEPTED = "ACCEPTED"
    REJECTED = "REJECTED"
    WITHDRAWN = "WITHDRAWN"
    EXPIRED = "EXPIRED"


class RentalStatus(str, enum.Enum):
    """Pillar 2 direct truck rental lifecycle."""

    REQUESTED = "REQUESTED"
    CONFIRMED = "CONFIRMED"
    ACTIVE = "ACTIVE"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


class EscrowStatus(str, enum.Enum):
    """Escrow contract funding & release states."""

    PENDING_DEPOSIT = "PENDING_DEPOSIT"
    FUNDED = "FUNDED"
    FUEL_ADVANCE_DISBURSED = "FUEL_ADVANCE_DISBURSED"
    RELEASED_TO_CARRIER = "RELEASED_TO_CARRIER"
    REFUNDED_TO_SHIPPER = "REFUNDED_TO_SHIPPER"
    DISPUTE_FROZEN = "DISPUTE_FROZEN"


class AccountCategory(str, enum.Enum):
    """US GAAP 5-category double-entry chart of accounts."""

    ASSET = "ASSET"
    LIABILITY = "LIABILITY"
    EQUITY = "EQUITY"
    REVENUE = "REVENUE"
    EXPENSE = "EXPENSE"


class NormalBalance(str, enum.Enum):
    """Normal accounting side for US GAAP GL accounts."""

    DEBIT = "DEBIT"
    CREDIT = "CREDIT"


class JournalStatus(str, enum.Enum):
    """Double-entry journal posting & Maker-Checker approval state."""

    DRAFT = "DRAFT"
    PENDING_APPROVAL = "PENDING_APPROVAL"
    POSTED = "POSTED"
    REJECTED = "REJECTED"
    REVERSED = "REVERSED"


class PeriodStatus(str, enum.Enum):
    """Accounting period lifecycle status for financial closing & lock controls."""

    OPEN = "OPEN"
    SOFT_CLOSED = "SOFT_CLOSED"
    LOCKED = "LOCKED"


class UomType(str, enum.Enum):
    """Standard warehouse inventory Units of Measure."""

    UNIT = "UNIT"
    CARTON = "CARTON"
    PALLET = "PALLET"
    BAG_50KG = "BAG_50KG"
    DRUM_200L = "DRUM_200L"
    KILOGRAM = "KILOGRAM"
    METRIC_TON = "METRIC_TON"
    CBM = "CBM"


class ScanActionType(str, enum.Enum):
    """Mobile Warehouse Scanner operations (offline-first queue)."""

    INBOUND_RECEIVING = "INBOUND_RECEIVING"
    PUTAWAY = "PUTAWAY"
    PICKING = "PICKING"
    PACKING = "PACKING"
    OUTBOUND_LOADING = "OUTBOUND_LOADING"
    CYCLE_COUNT = "CYCLE_COUNT"
    DAMAGE_QUARANTINE = "DAMAGE_QUARANTINE"


# ==============================================================================
# 1. Multi-Tenant IAM, White-Label Branding & Regional Logistics Hubs
# ==============================================================================


class Tenant(Base, TimestampMixin):
    """Multi-tenant organization with white-label domain and currency preferences."""

    __tablename__ = "tenants"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(180), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(180), nullable=False)
    tenant_type: Mapped[TenantType] = mapped_column(
        SAEnum(TenantType, name="tenant_type_enum"),
        nullable=False,
        index=True,
    )
    canonical_tenant_type: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    custom_subdomain: Mapped[str | None] = mapped_column(String(180), unique=True, nullable=True)
    commercial_registration_no: Mapped[str | None] = mapped_column(String(100), nullable=True)
    tax_vat_number: Mapped[str | None] = mapped_column(String(100), nullable=True)
    default_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    default_locale: Mapped[LocaleCode] = mapped_column(
        SAEnum(LocaleCode, name="locale_code_enum"),
        default=LocaleCode.AR,
        nullable=False,
    )
    kyc_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )
    branding_config: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )

    users: Mapped[list[User]] = relationship(back_populates="tenant", cascade="all, delete-orphan")
    trucks: Mapped[list[Truck]] = relationship(back_populates="carrier_tenant")
    warehouses: Mapped[list[Warehouse]] = relationship(back_populates="tenant")


class TenantDbConfig(Base, TimestampMixin):
    """Per-tenant database isolation, custom domain, subdomain, and home-page routing metadata."""

    __tablename__ = "tenant_db_configs"

    tenant_slug: Mapped[str] = mapped_column(String(80), primary_key=True)
    tenant_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    isolation_mode: Mapped[str] = mapped_column(
        String(32), default="ISOLATED_LOCAL_DB", nullable=False
    )
    db_engine: Mapped[str] = mapped_column(String(24), default="sqlite", nullable=False)
    isolated_db_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    encrypted_dsn: Mapped[str | None] = mapped_column(Text, nullable=True)
    external_dsn_masked: Mapped[str | None] = mapped_column(String(512), nullable=True)
    subdomain: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    custom_domain: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True, index=True)
    home_config_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    last_health_status: Mapped[str] = mapped_column(String(24), default="UNCHECKED", nullable=False)
    last_health_checked_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_health_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_health_message: Mapped[str | None] = mapped_column(String(512), nullable=True)
    tls_mode: Mapped[str] = mapped_column(
        String(24), default="require", server_default=text("'require'"), nullable=False
    )
    kms_key_ref: Mapped[str | None] = mapped_column(String(160), nullable=True)
    wrapped_dek_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    read_replica_dsn_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    failover_state: Mapped[str] = mapped_column(
        String(24), default="PRIMARY_ACTIVE", server_default=text("'PRIMARY_ACTIVE'"), nullable=False
    )
    last_failover_drill_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_failover_drill_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    domain_verification_token: Mapped[str | None] = mapped_column(String(128), nullable=True)
    domain_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )


class PartnerInquiry(Base, TimestampMixin):
    """Durable enterprise & white-label partner onboarding inquiry."""

    __tablename__ = "partner_inquiries"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    reference_code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    company_name: Mapped[str] = mapped_column(String(180), nullable=False)
    contact_name: Mapped[str] = mapped_column(String(180), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    phone: Mapped[str] = mapped_column(String(64), nullable=False)
    partner_type: Mapped[str] = mapped_column(String(40), default="WHITE_LABEL", nullable=False)
    monthly_loads_volume: Mapped[str] = mapped_column(String(64), default="50-200", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="NEW", nullable=False, index=True)


class User(Base, TimestampMixin):
    """Authenticated portal or mobile user bound to a tenant and role."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    phone_e164: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name_en: Mapped[str] = mapped_column(String(180), nullable=False)
    full_name_ar: Mapped[str] = mapped_column(String(180), nullable=False)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )
    role: Mapped[UserRole] = mapped_column(
        SAEnum(UserRole, name="user_role_enum"),
        nullable=False,
        index=True,
    )
    preferred_locale: Mapped[LocaleCode] = mapped_column(
        SAEnum(LocaleCode, name="locale_code_enum"),
        default=LocaleCode.AR,
        nullable=False,
    )
    preferred_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    broker_profile: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, nullable=False
    )

    tenant: Mapped[Tenant] = relationship(back_populates="users")
    driver_profile: Mapped[DriverProfile | None] = relationship(
        back_populates="user", uselist=False, cascade="all, delete-orphan"
    )


class LogisticsHub(Base, TimestampMixin):
    """Built-in Yemen & GCC strategic ports, cities, and land border crossings."""

    __tablename__ = "logistics_hubs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    hub_code: Mapped[str] = mapped_column(String(24), unique=True, nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(120), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(120), nullable=False)
    country_iso2: Mapped[str] = mapped_column(String(2), nullable=False, index=True)
    region_zone: Mapped[str] = mapped_column(String(64), nullable=False)
    is_seaport: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_airport: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    is_border_crossing: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    iata_code: Mapped[str | None] = mapped_column(String(8), nullable=True, index=True)
    unlocode: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    supported_modes: Mapped[list[str]] = mapped_column(
        JSON_TYPE, default=lambda: ["LAND"], server_default=text("'[\"LAND\"]'"), nullable=False
    )
    latitude: Mapped[Decimal] = mapped_column(Numeric(9, 6), nullable=False)
    longitude: Mapped[Decimal] = mapped_column(Numeric(9, 6), nullable=False)
    geofence_radius_meters: Mapped[int] = mapped_column(Integer, default=15000, nullable=False)
    location: Mapped[Any] = mapped_column(
        geo_point_type(),
        nullable=False,
    )


# ==============================================================================
# 2. Pillar 1 — Truck Portal (driver.trucker-ye.online)
# ==============================================================================


class DriverProfile(Base, TimestampMixin):
    """Driver compliance, licensing, and cross-border GCC/Yemen documentation."""

    __tablename__ = "driver_profiles"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    national_id_number: Mapped[str] = mapped_column(String(64), nullable=False)
    heavy_license_number: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    license_expiry_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    gcc_border_permit_valid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    kyc_document_s3_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    rating_avg: Mapped[Decimal] = mapped_column(Numeric(3, 2), default=Decimal("5.00"), nullable=False)
    completed_trips_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    user: Mapped[User] = relationship(back_populates="driver_profile")


class Truck(Base, TimestampMixin):
    """Registered commercial truck with live GPS coordinates and instant availability toggle."""

    __tablename__ = "trucks"
    __table_args__ = (
        CheckConstraint("payload_capacity_kg > 0", name="ck_trucks_payload_positive"),
        CheckConstraint("daily_rental_rate_cents >= 0", name="ck_trucks_daily_rate_nonneg"),
        CheckConstraint("per_km_rate_cents >= 0", name="ck_trucks_per_km_rate_nonneg"),
        Index("ix_trucks_public_status", "is_public_listed", "availability_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    carrier_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assigned_driver_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    home_hub_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("logistics_hubs.id", ondelete="SET NULL"), nullable=True
    )
    plate_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    plate_country_iso2: Mapped[str] = mapped_column(String(2), default="YE", nullable=False)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )
    truck_type: Mapped[TruckType] = mapped_column(
        SAEnum(TruckType, name="truck_type_enum"),
        nullable=False,
        index=True,
    )
    make_model: Mapped[str] = mapped_column(String(120), nullable=False)
    manufacture_year: Mapped[int] = mapped_column(Integer, nullable=False)
    payload_capacity_kg: Mapped[int] = mapped_column(Integer, nullable=False)
    cargo_volume_cbm: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    has_reefer_unit: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    has_gps_tracker: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    gcc_cross_border_approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # Pillar 1 Live Status & Marketplace Visibility
    availability_status: Mapped[TruckAvailabilityStatus] = mapped_column(
        SAEnum(TruckAvailabilityStatus, name="truck_availability_status_enum"),
        default=TruckAvailabilityStatus.AVAILABLE_NOW,
        nullable=False,
        index=True,
    )
    available_from_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_public_listed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allow_direct_rental: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    # Financial Pricing (Always Integer USD Cents BIGINT + Multi-Model Owner Pricing Profile)
    daily_rental_rate_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    per_km_rate_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    pricing_profile: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE,
        default=dict,
        nullable=False,
    )

    # Latest Broadcasted GPS Snapshot (PostGIS Geography Point)
    current_latitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6), nullable=True)
    current_longitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6), nullable=True)
    current_location: Mapped[Any | None] = mapped_column(
        geo_point_type(),
        nullable=True,
    )
    current_heading_deg: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    current_speed_kmh: Mapped[Decimal | None] = mapped_column(Numeric(6, 2), nullable=True)
    last_gps_ping_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    carrier_tenant: Mapped[Tenant] = relationship(back_populates="trucks")
    availability_logs: Mapped[list[TruckAvailabilityLog]] = relationship(
        back_populates="truck", cascade="all, delete-orphan"
    )


class TruckAvailabilityLog(Base):
    """Immutable audit log of every Pillar 1 truck availability toggle."""

    __tablename__ = "truck_availability_logs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    truck_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    changed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    previous_status: Mapped[TruckAvailabilityStatus] = mapped_column(
        SAEnum(TruckAvailabilityStatus, name="truck_availability_status_enum"),
        nullable=False,
    )
    new_status: Mapped[TruckAvailabilityStatus] = mapped_column(
        SAEnum(TruckAvailabilityStatus, name="truck_availability_status_enum"),
        nullable=False,
    )
    reason_note: Mapped[str | None] = mapped_column(String(280), nullable=True)
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )

    truck: Mapped[Truck] = relationship(back_populates="availability_logs")


# ==============================================================================
# 3. Pillar 2 (Shipper Portal) & Pillar 3 (Public Marketplace)
# ==============================================================================


class Shipment(Base, TimestampMixin):
    """Published freight load with PostGIS origin/destination and integer USD cents pricing."""

    __tablename__ = "shipments"
    __table_args__ = (
        CheckConstraint("target_rate_cents >= 0", name="ck_shipments_target_rate_nonneg"),
        CheckConstraint(
            "agreed_rate_cents IS NULL OR agreed_rate_cents > 0",
            name="ck_shipments_agreed_rate_pos",
        ),
        CheckConstraint("cargo_weight_kg > 0", name="ck_shipments_weight_pos"),
        Index("ix_shipments_market_search", "is_public_marketplace", "status", "required_truck_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    reference_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )
    shipper_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    assigned_carrier_tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="SET NULL"), nullable=True, index=True
    )
    assigned_truck_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True, index=True
    )
    origin_hub_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("logistics_hubs.id", ondelete="RESTRICT"), nullable=False
    )
    destination_hub_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("logistics_hubs.id", ondelete="RESTRICT"), nullable=False
    )
    origin_location: Mapped[Any] = mapped_column(
        geo_point_type(), nullable=False
    )
    destination_location: Mapped[Any] = mapped_column(
        geo_point_type(), nullable=False
    )
    origin_address_en: Mapped[str] = mapped_column(String(240), nullable=False)
    origin_address_ar: Mapped[str] = mapped_column(String(240), nullable=False)
    destination_address_en: Mapped[str] = mapped_column(String(240), nullable=False)
    destination_address_ar: Mapped[str] = mapped_column(String(240), nullable=False)

    # Bilingual Cargo Details
    title_en: Mapped[str] = mapped_column(String(200), nullable=False)
    title_ar: Mapped[str] = mapped_column(String(200), nullable=False)
    commodity_category: Mapped[str] = mapped_column(String(80), nullable=False)
    required_truck_type: Mapped[TruckType] = mapped_column(
        SAEnum(TruckType, name="truck_type_enum"), nullable=False
    )
    cargo_weight_kg: Mapped[int] = mapped_column(Integer, nullable=False)
    cargo_volume_cbm: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    requires_temperature_control: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    target_temp_celsius: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    estimated_distance_km: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)

    # Schedule & Status
    pickup_window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    pickup_window_end: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    delivery_deadline_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[ShipmentStatus] = mapped_column(
        SAEnum(ShipmentStatus, name="shipment_status_enum"),
        default=ShipmentStatus.OPEN_MARKETPLACE,
        nullable=False,
        index=True,
    )

    # Pillar 3 Public Marketplace & PII Masking Controls
    is_public_marketplace: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    mask_contact_for_guests: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    shipper_contact_phone: Mapped[str] = mapped_column(String(32), nullable=False)
    consignee_contact_phone: Mapped[str] = mapped_column(String(32), nullable=False)

    # Monetary Amounts (Always Integer USD Cents BIGINT + Multi-Model Shipment Pricing)
    target_rate_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    agreed_rate_cents: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    display_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    pricing_mode: Mapped[str] = mapped_column(
        String(32), default="PER_LOAD", server_default=text("'PER_LOAD'"), nullable=False
    )
    unit_rate_cents: Mapped[int] = mapped_column(
        BigInteger, default=0, server_default=text("0"), nullable=False
    )
    pricing_quantity: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), default=Decimal("1.000"), server_default=text("1.000"), nullable=False
    )
    pallet_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    weight_mt: Mapped[Decimal | None] = mapped_column(Numeric(10, 3), nullable=True)
    pricing_profile: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, nullable=False
    )
    official_vouchers: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, nullable=False
    )
    standby_logs: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, nullable=False
    )
    proof_bundle: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, nullable=False
    )
    customs_clearance: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, nullable=False
    )

    # Phase 8 Global Multimodal Freight (Sea / Air / Land)
    transport_mode: Mapped[str] = mapped_column(
        String(24), default="LAND", server_default=text("'LAND'"), nullable=False, index=True
    )
    incoterm: Mapped[str | None] = mapped_column(String(16), nullable=True)
    master_bl_or_awb: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    vessel_or_flight_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    container_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    container_iso_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    multimodal_legs: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    landed_cost_breakdown_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    customs_exemption_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("customs_exemptions.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Phase 12 Global Ports, Charter Pricing Basis, Incoterms Handover, Multi-Unit Manifest & Rate Card
    origin_port_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    destination_port_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    pricing_basis: Mapped[str] = mapped_column(
        String(32), default="PER_CBM", server_default=text("'PER_CBM'"), nullable=False
    )
    cbm_per_feu_ratio: Mapped[Decimal] = mapped_column(
        Numeric(8, 3), default=Decimal("49.200"), server_default=text("49.200"), nullable=False
    )
    conversion_ratio_locked: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    handover_point: Mapped[str | None] = mapped_column(String(32), nullable=True)
    war_risk_insurance_included: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    stevedoring_shunting_included: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    split_award_allowed: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    charter_profile_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    equipment_units_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    cargo_lines_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    pricing_lines_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    freight_manifest_meta_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )

    # S3 Proof of Delivery & Bill of Lading References
    bol_s3_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    pod_s3_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    pod_signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    bids: Mapped[list[ShipmentBid]] = relationship(
        back_populates="shipment", cascade="all, delete-orphan"
    )
    escrow_contract: Mapped[EscrowContract | None] = relationship(
        back_populates="shipment", uselist=False, cascade="all, delete-orphan"
    )


class ShipmentBid(Base, TimestampMixin):
    """Carrier / driver competitive quote submitted on Pillar 3 marketplace shipments."""

    __tablename__ = "shipment_bids"
    __table_args__ = (
        CheckConstraint("bid_amount_cents > 0", name="ck_shipment_bids_amount_pos"),
        UniqueConstraint("shipment_id", "truck_id", name="uq_shipment_bids_shipment_truck"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    shipment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    carrier_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    truck_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="CASCADE"), nullable=False
    )
    bid_amount_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    quote_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    proposed_pickup_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[BidStatus] = mapped_column(
        SAEnum(BidStatus, name="bid_status_enum"),
        default=BidStatus.SUBMITTED,
        nullable=False,
        index=True,
    )

    shipment: Mapped[Shipment] = relationship(back_populates="bids")


class TruckRentalBooking(Base, TimestampMixin):
    """Pillar 2 direct truck charter / rental agreement from Shipper Portal."""

    __tablename__ = "truck_rental_bookings"
    __table_args__ = (
        CheckConstraint("rental_days > 0", name="ck_rental_days_pos"),
        CheckConstraint("total_rental_cents > 0", name="ck_rental_total_pos"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    shipper_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    carrier_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    truck_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    rental_days: Mapped[int] = mapped_column(Integer, nullable=False)
    daily_rate_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_rental_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    platform_fee_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    display_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    status: Mapped[RentalStatus] = mapped_column(
        SAEnum(RentalStatus, name="rental_status_enum"),
        default=RentalStatus.REQUESTED,
        nullable=False,
        index=True,
    )


class EscrowContract(Base, TimestampMixin):
    """Escrow split contract supporting 40% Fuel Advances and 2.5% QuickPay settlements."""

    __tablename__ = "escrow_contracts"
    __table_args__ = (
        CheckConstraint("gross_amount_cents > 0", name="ck_escrow_gross_pos"),
        CheckConstraint("platform_commission_cents >= 0", name="ck_escrow_comm_nonneg"),
        CheckConstraint("fuel_advance_cents >= 0", name="ck_escrow_fuel_adv_nonneg"),
        CheckConstraint("quickpay_fee_cents >= 0", name="ck_escrow_quickpay_nonneg"),
        CheckConstraint(
            "fuel_advance_cents <= (gross_amount_cents * 40) / 100",
            name="ck_escrow_fuel_advance_max_40pct",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    shipment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="RESTRICT"), unique=True, nullable=False
    )
    shipper_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False
    )
    carrier_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False
    )
    gross_amount_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    platform_commission_bps: Mapped[int] = mapped_column(Integer, default=500, nullable=False)
    platform_commission_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fuel_advance_requested: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    fuel_advance_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    quickpay_elected: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    quickpay_fee_bps: Mapped[int] = mapped_column(Integer, default=250, nullable=False)
    quickpay_fee_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    carrier_net_payout_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    settlement_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    status: Mapped[EscrowStatus] = mapped_column(
        SAEnum(EscrowStatus, name="escrow_status_enum"),
        default=EscrowStatus.PENDING_DEPOSIT,
        nullable=False,
        index=True,
    )
    funded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    shipment: Mapped[Shipment] = relationship(back_populates="escrow_contract")


# ==============================================================================
# 4. 10-Second Live GPS Telemetry (TimescaleDB Hypertable)
# ==============================================================================


class GpsTelemetryPing(Base):
    """High-frequency 10-second GPS telemetry partitioned as a TimescaleDB hypertable."""

    __tablename__ = "gps_telemetry_pings"
    __table_args__ = (
        Index("ix_gps_pings_shipment_time", "shipment_id", "recorded_at"),
    )

    truck_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="CASCADE"), primary_key=True
    )
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), primary_key=True, default=utcnow
    )
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True
    )
    latitude: Mapped[Decimal] = mapped_column(Numeric(9, 6), nullable=False)
    longitude: Mapped[Decimal] = mapped_column(Numeric(9, 6), nullable=False)
    location: Mapped[Any] = mapped_column(
        geo_point_type(), nullable=False
    )
    speed_kmh: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=Decimal("0.00"), nullable=False)
    heading_deg: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0.00"), nullable=False)
    altitude_meters: Mapped[Decimal | None] = mapped_column(Numeric(7, 2), nullable=True)
    fuel_level_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    reefer_temp_celsius: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    battery_pct: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_offline_synced: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    nearest_hub_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("logistics_hubs.id", ondelete="SET NULL"), nullable=True
    )


# ==============================================================================
# 5. WMS Multi-UoM Inventory & Offline Warehouse Scanner
# ==============================================================================


class Warehouse(Base, TimestampMixin):
    """Physical warehouse facility tied to a Yemen/GCC hub and tenant."""

    __tablename__ = "warehouses"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    hub_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("logistics_hubs.id", ondelete="RESTRICT"), nullable=False
    )
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    total_capacity_cbm: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    is_cold_storage: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    location: Mapped[Any] = mapped_column(
        geo_point_type(), nullable=False
    )

    tenant: Mapped[Tenant] = relationship(back_populates="warehouses")
    zones: Mapped[list[WarehouseZone]] = relationship(
        back_populates="warehouse", cascade="all, delete-orphan"
    )


class WarehouseZone(Base, TimestampMixin):
    """Rack / aisle / bin zone inside a warehouse."""

    __tablename__ = "warehouse_zones"
    __table_args__ = (
        UniqueConstraint("warehouse_id", "zone_code", name="uq_warehouse_zones_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False
    )
    zone_code: Mapped[str] = mapped_column(String(40), nullable=False)
    zone_type: Mapped[str] = mapped_column(String(40), default="AMBIENT_RACK", nullable=False)
    max_weight_kg: Mapped[int] = mapped_column(Integer, nullable=False)

    warehouse: Mapped[Warehouse] = relationship(back_populates="zones")


class InventoryItem(Base, TimestampMixin):
    """SKU master record with base Unit of Measure and USD cents unit valuation."""

    __tablename__ = "inventory_items"
    __table_args__ = (
        UniqueConstraint("tenant_id", "sku", name="uq_inventory_items_tenant_sku"),
        CheckConstraint("unit_cost_cents >= 0", name="ck_inventory_unit_cost_nonneg"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sku: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    barcode_ean13: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    name_en: Mapped[str] = mapped_column(String(200), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(200), nullable=False)
    base_uom: Mapped[UomType] = mapped_column(
        SAEnum(UomType, name="uom_type_enum"), default=UomType.UNIT, nullable=False
    )
    unit_weight_kg: Mapped[Decimal] = mapped_column(Numeric(10, 3), nullable=False)
    unit_volume_cbm: Mapped[Decimal] = mapped_column(Numeric(10, 4), nullable=False)
    unit_cost_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    requires_lot_tracking: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    uom_conversions: Mapped[list[UnitOfMeasureConversion]] = relationship(
        back_populates="item", cascade="all, delete-orphan"
    )


class UnitOfMeasureConversion(Base):
    """Multi-UoM conversion ladder per SKU (e.g., 1 PALLET = 40 CARTON = 480 UNIT)."""

    __tablename__ = "uom_conversions"
    __table_args__ = (
        UniqueConstraint("item_id", "from_uom", "to_uom", name="uq_uom_conversion_pair"),
        CheckConstraint("conversion_factor > 0", name="ck_uom_factor_positive"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False
    )
    from_uom: Mapped[UomType] = mapped_column(SAEnum(UomType, name="uom_type_enum"), nullable=False)
    to_uom: Mapped[UomType] = mapped_column(SAEnum(UomType, name="uom_type_enum"), nullable=False)
    conversion_factor: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)

    item: Mapped[InventoryItem] = relationship(back_populates="uom_conversions")


class InventoryStockBalance(Base, TimestampMixin):
    """Real-time base-UoM stock balance per warehouse zone and lot."""

    __tablename__ = "inventory_stock_balances"
    __table_args__ = (
        UniqueConstraint(
            "warehouse_id", "zone_id", "item_id", "lot_number", name="uq_stock_balance_slot"
        ),
        CheckConstraint("quantity_base_uom >= 0", name="ck_stock_qty_nonneg"),
        CheckConstraint("reserved_base_uom >= 0", name="ck_stock_reserved_nonneg"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False
    )
    zone_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouse_zones.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False
    )
    lot_number: Mapped[str] = mapped_column(String(64), default="DEFAULT", nullable=False)
    expiry_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    quantity_base_uom: Mapped[Decimal] = mapped_column(
        Numeric(16, 4), default=Decimal("0"), nullable=False
    )
    reserved_base_uom: Mapped[Decimal] = mapped_column(
        Numeric(16, 4), default=Decimal("0"), nullable=False
    )


class WarehouseScanEvent(Base):
    """Offline-first mobile scanner event log with client idempotency key."""

    __tablename__ = "warehouse_scan_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    client_event_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    zone_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouse_zones.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False
    )
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True
    )
    scanned_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    action_type: Mapped[ScanActionType] = mapped_column(
        SAEnum(ScanActionType, name="scan_action_type_enum"), nullable=False
    )
    scanned_barcode: Mapped[str] = mapped_column(String(128), nullable=False)
    scanned_uom: Mapped[UomType] = mapped_column(
        SAEnum(UomType, name="uom_type_enum"), nullable=False
    )
    quantity_scanned: Mapped[Decimal] = mapped_column(Numeric(16, 4), nullable=False)
    quantity_base_delta: Mapped[Decimal] = mapped_column(Numeric(16, 4), nullable=False)
    lot_number: Mapped[str] = mapped_column(String(64), default="DEFAULT", nullable=False)
    device_recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    server_synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


# ==============================================================================
# 6. US GAAP Double-Entry Accounting & Multi-Currency FX Engine
# ==============================================================================


class FxRateSnapshot(Base):
    """Timestamped FX rate table mapping 1 USD to SAR, YER Aden, and YER Sana'a."""

    __tablename__ = "fx_rate_snapshots"
    __table_args__ = (
        CheckConstraint("rate_per_usd > 0", name="ck_fx_rate_positive"),
        Index("ix_fx_currency_effective", "currency_code", "effective_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), nullable=False
    )
    rate_per_usd: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)
    source: Mapped[str] = mapped_column(String(80), default="TRUCKER_TREASURY_ORACLE", nullable=False)
    effective_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class GlAccount(Base, TimestampMixin):
    """US GAAP Chart of Accounts supporting bilingual reporting."""

    __tablename__ = "gl_accounts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    account_code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    category: Mapped[AccountCategory] = mapped_column(
        SAEnum(AccountCategory, name="account_category_enum"), nullable=False, index=True
    )
    normal_balance: Mapped[NormalBalance] = mapped_column(
        SAEnum(NormalBalance, name="normal_balance_enum"), nullable=False
    )
    is_system_account: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_control_account: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class FiscalYear(Base, TimestampMixin):
    """Fiscal year container governing accounting periods and year-end closing."""

    __tablename__ = "fiscal_years"
    __table_args__ = (
        CheckConstraint("end_date >= start_date", name="ck_fiscal_year_date_order"),
        UniqueConstraint("tenant_id", "code", name="uq_fiscal_years_tenant_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    code: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[PeriodStatus] = mapped_column(
        SAEnum(PeriodStatus, name="period_status_enum"),
        default=PeriodStatus.OPEN,
        nullable=False,
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    periods: Mapped[list[AccountingPeriod]] = relationship(
        back_populates="fiscal_year", cascade="all, delete-orphan"
    )


class AccountingPeriod(Base, TimestampMixin):
    """Monthly/custom accounting period enforcing open/soft-closed/locked posting controls."""

    __tablename__ = "accounting_periods"
    __table_args__ = (
        CheckConstraint("end_date >= start_date", name="ck_accounting_period_date_order"),
        CheckConstraint("period_number >= 1 AND period_number <= 13", name="ck_accounting_period_number"),
        UniqueConstraint("fiscal_year_id", "period_number", name="uq_accounting_periods_fy_num"),
        Index("ix_accounting_periods_tenant_dates", "tenant_id", "start_date", "end_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    fiscal_year_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fiscal_years.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    period_number: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(48), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[PeriodStatus] = mapped_column(
        SAEnum(PeriodStatus, name="period_status_enum"),
        default=PeriodStatus.OPEN,
        nullable=False,
        index=True,
    )
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    locked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    fiscal_year: Mapped[FiscalYear] = relationship(back_populates="periods")


class VoucherSequence(Base):
    """Tenant-scoped atomic gapless financial voucher counter (ESC, OPX, JV, JE, REV, etc.)."""

    __tablename__ = "voucher_sequences"
    __table_args__ = (
        UniqueConstraint(
            "tenant_scope_key",
            "doc_type",
            "fiscal_year",
            name="uq_voucher_sequences_scope_type_year",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_scope_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    doc_type: Mapped[str] = mapped_column(String(32), nullable=False)
    fiscal_year: Mapped[int] = mapped_column(Integer, nullable=False)
    prefix: Mapped[str] = mapped_column(String(16), nullable=False)
    last_number: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class CustomFieldDefinition(Base, TimestampMixin):
    """Tenant-persisted dynamic custom field definition (Wave 2 A2)."""

    __tablename__ = "custom_field_definitions"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "entity_type",
            "field_key",
            name="uq_custom_field_defs_tenant_entity_key",
        ),
        Index("ix_custom_field_defs_tenant_entity", "tenant_id", "entity_type"),
        CheckConstraint(
            "entity_type IN ('SHIPMENT', 'TENDER', 'PR', 'MANIFEST', 'VEHICLE', 'KYB_DOC')",
            name="ck_custom_field_defs_entity_type",
        ),
        CheckConstraint(
            "field_type IN ('TEXT', 'NUMBER', 'DECIMAL', 'DATE', 'BOOLEAN', 'SELECT', 'MULTI_UOM')",
            name="ck_custom_field_defs_field_type",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    field_key: Mapped[str] = mapped_column(String(96), nullable=False)
    label_en: Mapped[str] = mapped_column(String(160), nullable=False)
    label_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    field_type: Mapped[str] = mapped_column(String(24), nullable=False, default="TEXT")
    is_required: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    promoted_from_other: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    options_json: Mapped[list[Any]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    validation_rules_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    default_value_json: Mapped[Any | None] = mapped_column(JSON_TYPE, nullable=True)
    sort_order: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class WeighbridgeTicket(Base, TimestampMixin):
    """IoT 80-Ton Weighbridge Scale Ticket with SHA-256 hash chain & optimistic locking (Wave 2 A3)."""

    __tablename__ = "weighbridge_tickets"
    __table_args__ = (
        UniqueConstraint("tenant_id", "ticket_number", name="uq_weighbridge_tickets_tenant_number"),
        CheckConstraint(
            "status IN ('GATE_IN', 'TARE_SCALED', 'GROSS_SCALED', 'NET_VERIFIED', 'DISPATCHED')",
            name="ck_weighbridge_tickets_status",
        ),
        CheckConstraint("version >= 1", name="ck_weighbridge_tickets_version_pos"),
        Index("ix_weighbridge_tickets_tenant_status", "tenant_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True, index=True
    )
    ticket_number: Mapped[str] = mapped_column(String(64), nullable=False)
    vehicle_plate: Mapped[str] = mapped_column(String(40), nullable=False)
    scale_station_code: Mapped[str] = mapped_column(String(64), default="WB-80T-MAIN", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="GATE_IN", nullable=False, index=True)
    version: Mapped[int] = mapped_column(Integer, default=1, server_default=text("1"), nullable=False)
    input_uom: Mapped[str] = mapped_column(String(16), default="KG", nullable=False)
    tare_weight_kg: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    gross_weight_kg: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    net_weight_kg: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    declared_weight_kg: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    max_legal_gross_kg: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), default=Decimal("80000.000"), nullable=False
    )
    tolerance_pct: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), default=Decimal("2.00"), nullable=False
    )
    variance_kg: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    variance_pct: Mapped[Decimal | None] = mapped_column(Numeric(8, 3), nullable=True)
    variance_alert_level: Mapped[str] = mapped_column(String(32), default="OK", nullable=False)
    ticket_hash_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    prev_ticket_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    custom_attributes: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    operator_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
    gated_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    tare_scaled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    gross_scaled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    net_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class DriverContractWps(Base, TimestampMixin):
    """Wave 3 A5: Driver HRMS contract, CDL/medical compliance & WPS payroll record."""

    __tablename__ = "driver_contracts_wps"
    __table_args__ = (
        UniqueConstraint("tenant_id", "employee_code", name="uq_driver_contracts_wps_tenant_code"),
        CheckConstraint(
            "tenant_scope_type IN ('CARRIER_FLEET', 'FREIGHT_FORWARDER_3PL', 'UN_NGO_HUMANITARIAN')",
            name="ck_driver_contracts_wps_scope_type",
        ),
        CheckConstraint(
            "base_salary_cents >= 0 AND housing_allowance_cents >= 0 AND transport_allowance_cents >= 0 "
            "AND trip_allowance_cents >= 0 AND fuel_advance_deduction_cents >= 0 AND other_deduction_cents >= 0",
            name="ck_driver_contracts_wps_nonneg",
        ),
        Index("ix_driver_contracts_wps_tenant_active", "tenant_id", "is_active"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    driver_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    employee_code: Mapped[str] = mapped_column(String(48), nullable=False)
    driver_name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    driver_name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    tenant_scope_type: Mapped[str] = mapped_column(
        String(32), default="CARRIER_FLEET", nullable=False
    )
    id_type: Mapped[str] = mapped_column(String(32), default="IQAMA", nullable=False)
    identity_number: Mapped[str] = mapped_column(String(32), nullable=False)
    cdl_license_number: Mapped[str] = mapped_column(String(64), nullable=False)
    cdl_license_type: Mapped[str] = mapped_column(String(24), default="HEAVY", nullable=False)
    cdl_expiry_date: Mapped[date] = mapped_column(Date, nullable=False)
    medical_card_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    medical_card_expiry_date: Mapped[date] = mapped_column(Date, nullable=False)
    iqama_or_border_expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    contract_type: Mapped[str] = mapped_column(String(32), default="FIXED_TERM", nullable=False)
    contract_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    contract_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    iban_number: Mapped[str] = mapped_column(String(34), nullable=False)
    bank_code: Mapped[str] = mapped_column(String(32), nullable=False)
    bank_name: Mapped[str] = mapped_column(String(120), nullable=False)
    currency_code: Mapped[str] = mapped_column(String(16), default="SAR", nullable=False)
    base_salary_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    housing_allowance_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    transport_allowance_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    trip_allowance_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    fuel_advance_deduction_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    other_deduction_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    custom_attributes: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class UserWebAuthnPasskey(Base, TimestampMixin):
    """Wave 3 A5: Host-bound (RP_ID) & tenant-isolated WebAuthn Passkey credential."""

    __tablename__ = "user_webauthn_passkeys"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "rp_id",
            "credential_id",
            name="uq_user_webauthn_passkeys_tenant_rp_cred",
        ),
        Index(
            "ix_user_webauthn_passkeys_tenant_rp_email",
            "tenant_id",
            "rp_id",
            "user_email",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_email: Mapped[str] = mapped_column(String(255), nullable=False)
    rp_id: Mapped[str] = mapped_column(String(255), nullable=False)
    credential_id: Mapped[str] = mapped_column(String(512), nullable=False)
    public_key_b64: Mapped[str | None] = mapped_column(Text, nullable=True)
    sign_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )
    device_label: Mapped[str] = mapped_column(
        String(128), default="Platform Biometric Passkey", nullable=False
    )
    transports_json: Mapped[list[str]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class JournalEntry(Base):
    """Immutable US GAAP double-entry journal header with DB-enforced balance invariant."""

    __tablename__ = "journal_entries"
    __table_args__ = (
        CheckConstraint(
            "total_debit_cents = total_credit_cents",
            name="ck_journal_entry_balanced_debits_eq_credits",
        ),
        CheckConstraint("total_debit_cents > 0", name="ck_journal_entry_positive_total"),
        CheckConstraint(
            "approved_by_user_id IS NULL OR created_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id",
            name="ck_journal_sod_maker_neq_checker",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    entry_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    reference_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    reference_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    accounting_period_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("accounting_periods.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    entry_date: Mapped[date] = mapped_column(
        Date, default=lambda: datetime.now(timezone.utc).date(), nullable=False, index=True
    )
    reversed_by_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    description_en: Mapped[str] = mapped_column(String(320), nullable=False)
    description_ar: Mapped[str] = mapped_column(String(320), nullable=False)
    status: Mapped[JournalStatus] = mapped_column(
        SAEnum(JournalStatus, name="journal_status_enum"),
        default=JournalStatus.POSTED,
        nullable=False,
    )
    total_debit_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_credit_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    submitted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rejected_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    rejected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rejection_reason: Mapped[str | None] = mapped_column(String(320), nullable=True)
    auto_reverse_next_period: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    recurring_schedule_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("recurring_journal_schedules.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    auto_reversed_by_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("journal_entries.id", ondelete="SET NULL"),
        nullable=True,
    )
    posted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )

    lines: Mapped[list[JournalLine]] = relationship(
        back_populates="journal_entry", cascade="all, delete-orphan"
    )


class JournalLine(Base):
    """Atomic US GAAP ledger line in integer USD cents with original currency FX audit trail."""

    __tablename__ = "journal_lines"
    __table_args__ = (
        CheckConstraint("debit_cents >= 0 AND credit_cents >= 0", name="ck_jl_non_negative"),
        CheckConstraint(
            "(debit_cents > 0 AND credit_cents = 0) OR (credit_cents > 0 AND debit_cents = 0)",
            name="ck_jl_strictly_one_side_positive",
        ),
        Index("ix_journal_lines_account_tenant", "gl_account_id", "tenant_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    journal_entry_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="CASCADE"), nullable=False, index=True
    )
    gl_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False
    )
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True
    )
    debit_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    credit_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)

    # Multi-Currency Presentation Audit (USD, SAR, YER_ADEN, YER_SANAA)
    original_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    original_amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fx_rate_to_usd: Mapped[Decimal] = mapped_column(
        Numeric(18, 6), default=Decimal("1.000000"), nullable=False
    )
    memo: Mapped[str | None] = mapped_column(String(240), nullable=True)

    # Phase 4 Analytical Dimensions (nullable, backward-compatible)
    cost_center_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True, index=True
    )
    corridor_code: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    truck_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True, index=True
    )
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True, index=True
    )
    tender_ref: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)

    journal_entry: Mapped[JournalEntry] = relationship(back_populates="lines")


class CarrierSettlement(Base, TimestampMixin):
    """Final carrier payout breakdown linking Escrow, 40% Fuel Advance, and 2.5% QuickPay."""

    __tablename__ = "carrier_settlements"
    __table_args__ = (
        CheckConstraint("gross_freight_cents > 0", name="ck_settlement_gross_pos"),
        CheckConstraint("net_payout_cents >= 0", name="ck_settlement_net_nonneg"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    settlement_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    escrow_contract_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("escrow_contracts.id", ondelete="RESTRICT"), nullable=False
    )
    carrier_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True
    )
    gross_freight_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    platform_commission_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fuel_advance_deduction_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    quickpay_discount_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    net_payout_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    payout_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    fx_rate_applied: Mapped[Decimal] = mapped_column(
        Numeric(18, 6), default=Decimal("1.000000"), nullable=False
    )
    payout_amount_local_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    is_paid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# ==============================================================================
# 6a. Phase 2 — Tax Engine, AR/AP Subledgers, Bank Reconciliation & FX Revaluation
# ==============================================================================


class TaxCode(Base, TimestampMixin):
    """Yemen & GCC VAT / GST / Withholding Tax code definition."""

    __tablename__ = "tax_codes"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_tax_codes_tenant_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    tax_type: Mapped[str] = mapped_column(String(24), nullable=False)  # VAT_OUTPUT, VAT_INPUT, WHT, EXEMPT, ZERO_RATED
    country_iso2: Mapped[str] = mapped_column(String(2), default="YE", nullable=False, index=True)
    gl_account_code: Mapped[str] = mapped_column(String(16), default="2200", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    rates: Mapped[list[TaxRate]] = relationship(back_populates="tax_code", cascade="all, delete-orphan")


class TaxRate(Base, TimestampMixin):
    """Effective-dated tax rate in integer basis points (e.g., 1500 = 15.00%)."""

    __tablename__ = "tax_rates"
    __table_args__ = (
        CheckConstraint("rate_bps >= 0 AND rate_bps <= 5000", name="ck_tax_rate_bps_range"),
        Index("ix_tax_rates_code_effective", "tax_code_id", "effective_from"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tax_code_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tax_codes.id", ondelete="CASCADE"), nullable=False
    )
    rate_bps: Mapped[int] = mapped_column(Integer, nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)

    tax_code: Mapped[TaxCode] = relationship(back_populates="rates")


class TaxLedgerEntry(Base):
    """Immutable statutory tax audit entry linking source invoice/bill to posted GL journal."""

    __tablename__ = "tax_ledger_entries"
    __table_args__ = (
        Index("ix_tax_ledger_country_date", "country_iso2", "tax_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tax_code_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tax_codes.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    journal_entry_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    taxable_base_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tax_amount_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tax_date: Mapped[date] = mapped_column(Date, nullable=False)
    country_iso2: Mapped[str] = mapped_column(String(2), default="YE", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ArInvoice(Base, TimestampMixin):
    """Accounts Receivable invoice / credit note / debit note linked to GL 1100."""

    __tablename__ = "ar_invoices"
    __table_args__ = (
        CheckConstraint("subtotal_cents >= 0 AND tax_cents >= 0 AND total_cents > 0", name="ck_ar_inv_amounts"),
        CheckConstraint("paid_cents >= 0 AND paid_cents <= total_cents", name="ck_ar_inv_paid_bounds"),
        Index("ix_ar_invoices_tenant_status_due", "tenant_id", "status", "due_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    customer_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True
    )
    invoice_number: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    doc_type: Mapped[str] = mapped_column(String(16), default="INVOICE", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="DRAFT", nullable=False, index=True)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    fx_rate_to_usd: Mapped[Decimal] = mapped_column(Numeric(18, 6), default=Decimal("1.000000"), nullable=False)
    issue_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    subtotal_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tax_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_local_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    paid_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    paid_local_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)

    lines: Mapped[list[ArInvoiceLine]] = relationship(back_populates="invoice", cascade="all, delete-orphan")


class ArInvoiceLine(Base):
    """Line item on an AR invoice."""

    __tablename__ = "ar_invoice_lines"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ar_invoices.id", ondelete="CASCADE"), nullable=False, index=True
    )
    description_en: Mapped[str] = mapped_column(String(240), nullable=False)
    description_ar: Mapped[str] = mapped_column(String(240), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("1.000"), nullable=False)
    unit_price_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tax_code_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tax_codes.id", ondelete="SET NULL"), nullable=True
    )
    tax_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    line_total_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    revenue_account_code: Mapped[str] = mapped_column(String(16), default="4020", nullable=False)

    invoice: Mapped[ArInvoice] = relationship(back_populates="lines")


class ApBill(Base, TimestampMixin):
    """Accounts Payable vendor/carrier bill with duplicate detection & 3-way PO/GRN matching."""

    __tablename__ = "ap_bills"
    __table_args__ = (
        UniqueConstraint("tenant_id", "vendor_tenant_id", "vendor_invoice_number", name="uq_ap_bills_vendor_inv_no"),
        CheckConstraint("subtotal_cents >= 0 AND tax_cents >= 0 AND wht_cents >= 0 AND total_cents > 0", name="ck_ap_bill_amounts"),
        CheckConstraint("paid_cents >= 0 AND paid_cents <= total_cents", name="ck_ap_bill_paid_bounds"),
        Index("ix_ap_bills_tenant_status_due", "tenant_id", "status", "due_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    vendor_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    procurement_order_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("procurement_orders.id", ondelete="SET NULL"), nullable=True, index=True
    )
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True
    )
    vendor_invoice_number: Mapped[str] = mapped_column(String(80), nullable=False)
    bill_number: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    doc_type: Mapped[str] = mapped_column(String(16), default="BILL", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="DRAFT", nullable=False, index=True)
    three_way_match_status: Mapped[str] = mapped_column(String(24), default="NOT_REQUIRED", nullable=False)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    fx_rate_to_usd: Mapped[Decimal] = mapped_column(Numeric(18, 6), default=Decimal("1.000000"), nullable=False)
    bill_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    subtotal_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tax_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    wht_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_local_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    paid_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    paid_local_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)

    lines: Mapped[list[ApBillLine]] = relationship(back_populates="bill", cascade="all, delete-orphan")


class ApBillLine(Base):
    """Line item on an AP bill."""

    __tablename__ = "ap_bill_lines"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    bill_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ap_bills.id", ondelete="CASCADE"), nullable=False, index=True
    )
    description_en: Mapped[str] = mapped_column(String(240), nullable=False)
    description_ar: Mapped[str] = mapped_column(String(240), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("1.000"), nullable=False)
    unit_cost_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tax_code_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tax_codes.id", ondelete="SET NULL"), nullable=True
    )
    tax_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    wht_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    line_total_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    expense_account_code: Mapped[str] = mapped_column(String(16), default="5010", nullable=False)

    bill: Mapped[ApBill] = relationship(back_populates="lines")


class PaymentAllocation(Base):
    """AR receipt / AP payment allocation with realized FX gain/loss tracking."""

    __tablename__ = "payment_allocations"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    direction: Mapped[str] = mapped_column(String(16), nullable=False)  # AR_RECEIPT or AP_PAYMENT
    ar_invoice_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ar_invoices.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    ap_bill_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ap_bills.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    payment_journal_entry_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=False
    )
    allocated_usd_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    allocated_local_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    settlement_fx_rate: Mapped[Decimal] = mapped_column(Numeric(18, 6), default=Decimal("1.000000"), nullable=False)
    realized_fx_gain_loss_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    allocated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class BankAccount(Base, TimestampMixin):
    """Bank / treasury account mapped to a cash GL account (1000 / 1010)."""

    __tablename__ = "bank_accounts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    gl_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False
    )
    bank_name: Mapped[str] = mapped_column(String(160), nullable=False)
    account_name: Mapped[str] = mapped_column(String(160), nullable=False)
    iban_masked: Mapped[str] = mapped_column(String(64), nullable=False)
    swift_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    is_escrow_trust: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Wave 4: Vault / Bank / E-Wallet metadata, default routing & SoD opening balance link
    account_type: Mapped[str] = mapped_column(String(16), default="BANK", server_default=text("'BANK'"), nullable=False)
    provider_code: Mapped[str] = mapped_column(String(32), default="MANUAL", server_default=text("'MANUAL'"), nullable=False)
    party_scope: Mapped[str] = mapped_column(String(16), default="TENANT", server_default=text("'TENANT'"), nullable=False)
    account_holder_name: Mapped[str] = mapped_column(String(160), default="", server_default=text("''"), nullable=False)
    wallet_phone_or_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    branch_or_agent: Mapped[str | None] = mapped_column(String(120), nullable=True)
    transfer_fee_bps: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"), nullable=False)
    daily_limit_cents: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"), nullable=False)
    is_default_receipt: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"), nullable=False)
    is_default_disbursement: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"), nullable=False)
    opening_balance_cents: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"), nullable=False)
    opening_balance_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    opening_journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PaymentGateway(Base, TimestampMixin):
    """Wave 4: Per-party API payment gateway config with AES-256-GCM encrypted secrets."""

    __tablename__ = "payment_gateways"
    __table_args__ = (
        CheckConstraint("party_scope IN ('PLATFORM', 'TENANT')", name="ck_pgw_party_scope"),
        UniqueConstraint("tenant_id", "provider", "merchant_id", name="uq_pgw_tenant_provider_merchant"),
        Index("ix_payment_gateways_tenant_active", "tenant_id", "is_active"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    party_scope: Mapped[str] = mapped_column(String(16), default="TENANT", nullable=False)
    bank_account_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_accounts.id", ondelete="SET NULL"), nullable=True
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    display_name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    display_name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    merchant_id: Mapped[str] = mapped_column(String(128), nullable=False)
    endpoint_url: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    api_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    api_secret_last4: Mapped[str | None] = mapped_column(String(8), nullable=True)
    webhook_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    sandbox_mode: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_escrow_gateway: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class PaymentGatewayTransaction(Base):
    """Wave 4: Live gateway payout dispatch & inbound webhook callback audit log."""

    __tablename__ = "payment_gateway_transactions"
    __table_args__ = (
        CheckConstraint("amount_cents > 0 AND fee_cents >= 0", name="ck_pgw_tx_amounts"),
        CheckConstraint("direction IN ('PAYOUT', 'COLLECTION', 'WEBHOOK_CALLBACK')", name="ck_pgw_tx_direction"),
        CheckConstraint("status IN ('QUEUED', 'PENDING_OTP', 'EXECUTED', 'FAILED', 'RECONCILED')", name="ck_pgw_tx_status"),
        Index("ix_pgw_tx_tenant_created", "tenant_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    gateway_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("payment_gateways.id", ondelete="RESTRICT"), nullable=True
    )
    bank_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_accounts.id", ondelete="RESTRICT"), nullable=False
    )
    dispatch_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    direction: Mapped[str] = mapped_column(String(24), default="PAYOUT", nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    beneficiary_name: Mapped[str] = mapped_column(String(160), nullable=False)
    beneficiary_account: Mapped[str] = mapped_column(String(80), nullable=False)
    amount_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fee_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    status: Mapped[str] = mapped_column(String(24), default="QUEUED", nullable=False)
    external_reference_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    redacted_response_json: Mapped[dict[str, Any] | None] = mapped_column(JSON_TYPE, nullable=True)
    error_message: Mapped[str | None] = mapped_column(String(320), nullable=True)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    initiated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    executed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class BankStatementImport(Base):
    """Imported bank statement batch (CSV/OFX/MT940) with SHA-256 deduplication."""

    __tablename__ = "bank_statement_imports"
    __table_args__ = (
        UniqueConstraint("bank_account_id", "file_sha256", name="uq_bank_stmt_import_sha"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    bank_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    format: Mapped[str] = mapped_column(String(16), default="CSV", nullable=False)
    file_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    statement_from: Mapped[date] = mapped_column(Date, nullable=False)
    statement_to: Mapped[date] = mapped_column(Date, nullable=False)
    opening_balance_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    closing_balance_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    imported_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class BankReconciliation(Base, TimestampMixin):
    """Period-end bank reconciliation header enforcing zero unreconciled difference on finalize."""

    __tablename__ = "bank_reconciliations"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    bank_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_accounts.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    accounting_period_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("accounting_periods.id", ondelete="RESTRICT"), nullable=True
    )
    as_of_date: Mapped[date] = mapped_column(Date, nullable=False)
    statement_ending_balance_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    gl_ending_balance_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    unreconciled_diff_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="DRAFT", nullable=False)
    reconciled_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reconciled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BankStatementLine(Base):
    """Individual bank transaction line matched against GL journal_lines."""

    __tablename__ = "bank_statement_lines"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    import_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_statement_imports.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bank_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    value_date: Mapped[date] = mapped_column(Date, nullable=False)
    booking_date: Mapped[date] = mapped_column(Date, nullable=False)
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    counterparty: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    reference: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    match_status: Mapped[str] = mapped_column(String(24), default="UNMATCHED", nullable=False, index=True)
    matched_journal_line_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_lines.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reconciliation_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("bank_reconciliations.id", ondelete="SET NULL"), nullable=True
    )


class FxRevaluationRun(Base, TimestampMixin):
    """IAS 21 period-end unrealized FX revaluation run."""

    __tablename__ = "fx_revaluation_runs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    accounting_period_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("accounting_periods.id", ondelete="RESTRICT"), nullable=True
    )
    as_of_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="PREVIEW", nullable=False)
    total_unrealized_gain_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_unrealized_loss_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True
    )
    reversal_journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)

    lines: Mapped[list[FxRevaluationLine]] = relationship(back_populates="run", cascade="all, delete-orphan")


class FxRevaluationLine(Base):
    """Item-level unrealized FX gain/loss detail for an IAS 21 revaluation run."""

    __tablename__ = "fx_revaluation_lines"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fx_revaluation_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_type: Mapped[str] = mapped_column(String(24), nullable=False)
    source_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    gl_account_code: Mapped[str] = mapped_column(String(16), nullable=False)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), nullable=False
    )
    open_local_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    book_usd_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    closing_fx_rate: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)
    revalued_usd_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    unrealized_diff_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)

    run: Mapped[FxRevaluationRun] = relationship(back_populates="lines")


# ==============================================================================
# 6a-3. Phase 3 Accounting: Period/Year-End Close, Gapless Sequences & SoD Audit
# ==============================================================================


class JournalSequence(Base, TimestampMixin):
    """Gapless per-tenant / per-fiscal-year journal sequence counter."""

    __tablename__ = "journal_sequences"
    __table_args__ = (
        CheckConstraint("last_number >= 0", name="ck_journal_seq_nonneg"),
        UniqueConstraint("tenant_id", "fiscal_year_code", "prefix", name="uq_journal_seq_scope"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    fiscal_year_code: Mapped[str] = mapped_column(String(24), nullable=False)
    prefix: Mapped[str] = mapped_column(String(16), default="JE", nullable=False)
    last_number: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)


class PeriodOpeningBalance(Base):
    """Post-closing opening balance carry-forward snapshot per fiscal year and GL account."""

    __tablename__ = "period_opening_balances"
    __table_args__ = (
        CheckConstraint("opening_debit_cents >= 0 AND opening_credit_cents >= 0", name="ck_pob_nonneg"),
        UniqueConstraint("tenant_id", "fiscal_year_id", "gl_account_id", name="uq_pob_tenant_fy_acct"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    fiscal_year_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fiscal_years.id", ondelete="CASCADE"), nullable=False, index=True
    )
    gl_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    opening_debit_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    opening_credit_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    net_balance_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    source_closing_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AccountingApprovalPolicy(Base, TimestampMixin):
    """Per-tenant / global Maker-Checker approval thresholds and SoD governance policy."""

    __tablename__ = "accounting_approval_policies"
    __table_args__ = (
        CheckConstraint("manual_journal_threshold_cents >= 0", name="ck_aap_threshold_nonneg"),
        CheckConstraint(
            "max_single_journal_cents IS NULL OR max_single_journal_cents > 0",
            name="ck_aap_max_journal_pos",
        ),
        UniqueConstraint("tenant_id", name="uq_accounting_approval_policies_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    manual_journal_threshold_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    reversal_requires_approval: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    period_close_requires_dual_control: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    max_single_journal_cents: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class RecurringJournalSchedule(Base, TimestampMixin):
    """Wave 3: SoD-governed recurring & auto-reversing journal schedule template."""

    __tablename__ = "recurring_journal_schedules"
    __table_args__ = (
        CheckConstraint(
            "frequency IN ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL')",
            name="ck_rec_sched_frequency_valid",
        ),
        CheckConstraint(
            "status IN ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'PAUSED', 'COMPLETED', 'REJECTED')",
            name="ck_rec_sched_status_valid",
        ),
        CheckConstraint("total_debit_cents > 0", name="ck_rec_sched_total_pos"),
        CheckConstraint(
            "approved_by_user_id IS NULL OR created_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id",
            name="ck_rec_sched_sod_maker_neq_checker",
        ),
        UniqueConstraint("tenant_id", "schedule_code", name="uq_rec_sched_tenant_code"),
        Index("ix_rec_sched_tenant_status_next_run", "tenant_id", "status", "next_run_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    schedule_code: Mapped[str] = mapped_column(String(40), nullable=False)
    name_en: Mapped[str] = mapped_column(String(200), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(200), nullable=False)
    frequency: Mapped[str] = mapped_column(String(16), nullable=False)
    original_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"),
        default=CurrencyCode.USD,
        nullable=False,
    )
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    next_run_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    auto_reverse_next_period: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    lines_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON_TYPE, nullable=False)
    total_debit_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="PENDING_APPROVAL", nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rejection_reason: Mapped[str | None] = mapped_column(String(320), nullable=True)


class AccountingAuditLog(Base):
    """Append-only PostgreSQL accounting audit trail (protected by DB immutability trigger)."""

    __tablename__ = "accounting_audit_logs"
    __table_args__ = (
        Index("ix_acct_audit_tenant_created", "tenant_id", "created_at"),
        Index("ix_acct_audit_entity", "entity_type", "entity_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    actor_role: Mapped[str] = mapped_column(String(48), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(48), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False)
    before_json: Mapped[dict[str, Any] | None] = mapped_column(JSON_TYPE, nullable=True)
    after_json: Mapped[dict[str, Any] | None] = mapped_column(JSON_TYPE, nullable=True)
    client_ip: Mapped[str] = mapped_column(String(64), default="127.0.0.1", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )


# ==============================================================================
# 6a-4. Phase 4 Accounting: Cost/Profit Centers, Budgets & IAS 16/36 Fixed Assets
# ==============================================================================


class CostCenter(Base, TimestampMixin):
    """Hierarchical cost & profit center (Corridor, Truck, Shipment, Tender, Warehouse, Branch, Donor, Overhead)."""

    __tablename__ = "cost_centers"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_cost_centers_tenant_code"),
        Index("ix_cost_centers_type", "tenant_id", "center_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    center_type: Mapped[str] = mapped_column(String(24), default="CORRIDOR", nullable=False)
    is_profit_center: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    corridor_code: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    linked_truck_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True
    )
    linked_warehouse_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class CostAllocationRule(Base, TimestampMixin):
    """Overhead allocation rule distributing source cost center balances across target profit centers."""

    __tablename__ = "cost_allocation_rules"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_cost_alloc_rules_tenant_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    source_cost_center_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cost_centers.id", ondelete="RESTRICT"), nullable=False
    )
    expense_account_code: Mapped[str] = mapped_column(String(16), default="6100", nullable=False)
    allocation_basis: Mapped[str] = mapped_column(String(24), default="FIXED_PERCENT", nullable=False)
    targets_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON_TYPE, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class CostAllocationRun(Base):
    """Idempotent execution record of an overhead cost allocation for a specific period."""

    __tablename__ = "cost_allocation_runs"
    __table_args__ = (
        UniqueConstraint("rule_id", "period_name", name="uq_cost_alloc_run_rule_period"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    rule_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cost_allocation_rules.id", ondelete="RESTRICT"), nullable=False
    )
    period_name: Mapped[str] = mapped_column(String(24), nullable=False)
    total_allocated_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    executed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AccountingBudget(Base, TimestampMixin):
    """Annual or cost-center budget header with Maker-Checker SoD approval."""

    __tablename__ = "accounting_budgets"
    __table_args__ = (
        CheckConstraint(
            "approved_by_user_id IS NULL OR created_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id",
            name="ck_budget_sod_maker_neq_checker",
        ),
        UniqueConstraint("tenant_id", "fiscal_year_id", "cost_center_id", "version", name="uq_budget_scope_ver"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    fiscal_year_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fiscal_years.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    cost_center_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="DRAFT", nullable=False, index=True)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    lines: Mapped[list[BudgetLine]] = relationship(back_populates="budget", cascade="all, delete-orphan")


class BudgetLine(Base):
    """Monthly GL account budget & rolling forecast allocation."""

    __tablename__ = "budget_lines"
    __table_args__ = (
        CheckConstraint("period_number >= 1 AND period_number <= 12", name="ck_budget_line_period"),
        CheckConstraint("budget_cents >= 0 AND forecast_cents >= 0", name="ck_budget_line_nonneg"),
        CheckConstraint("alert_threshold_pct >= 1 AND alert_threshold_pct <= 200", name="ck_budget_line_thresh"),
        UniqueConstraint("budget_id", "gl_account_id", "period_number", name="uq_budget_line_acct_period"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    budget_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("accounting_budgets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    gl_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False
    )
    period_number: Mapped[int] = mapped_column(Integer, nullable=False)
    budget_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    forecast_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    alert_threshold_pct: Mapped[int] = mapped_column(Integer, default=85, nullable=False)
    hard_block_over_budget: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    budget: Mapped[AccountingBudget] = relationship(back_populates="lines")


class FixedAssetCategory(Base, TimestampMixin):
    """IAS 16 fixed asset category defining GL accounts and default depreciation policy."""

    __tablename__ = "fixed_asset_categories"
    __table_args__ = (
        CheckConstraint("default_useful_life_months > 0", name="ck_fac_life_pos"),
        CheckConstraint("default_salvage_pct_bps >= 0 AND default_salvage_pct_bps <= 9000", name="ck_fac_salvage_bps"),
        UniqueConstraint("tenant_id", "code", name="uq_fixed_asset_cat_tenant_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name_en: Mapped[str] = mapped_column(String(140), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(140), nullable=False)
    asset_gl_code: Mapped[str] = mapped_column(String(16), default="1500", nullable=False)
    accum_depr_gl_code: Mapped[str] = mapped_column(String(16), default="1590", nullable=False)
    depr_expense_gl_code: Mapped[str] = mapped_column(String(16), default="6200", nullable=False)
    default_method: Mapped[str] = mapped_column(String(24), default="STRAIGHT_LINE", nullable=False)
    default_useful_life_months: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    default_salvage_pct_bps: Mapped[int] = mapped_column(Integer, default=1000, nullable=False)


class FixedAsset(Base, TimestampMixin):
    """IAS 16 / IAS 36 fleet & facility fixed asset register entry."""

    __tablename__ = "fixed_assets"
    __table_args__ = (
        CheckConstraint("acquisition_cost_cents > 0", name="ck_fa_cost_pos"),
        CheckConstraint("salvage_value_cents >= 0 AND salvage_value_cents <= acquisition_cost_cents", name="ck_fa_salvage_valid"),
        CheckConstraint("useful_life_months > 0", name="ck_fa_life_pos"),
        CheckConstraint("accumulated_depreciation_cents >= 0 AND accumulated_impairment_cents >= 0", name="ck_fa_accum_nonneg"),
        CheckConstraint("net_book_value_cents >= 0", name="ck_fa_nbv_nonneg"),
        UniqueConstraint("tenant_id", "asset_code", name="uq_fixed_assets_tenant_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    category_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fixed_asset_categories.id", ondelete="RESTRICT"), nullable=False
    )
    asset_code: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(180), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(180), nullable=False)
    linked_truck_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True, index=True
    )
    linked_warehouse_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True
    )
    cost_center_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True, index=True
    )
    location_label: Mapped[str] = mapped_column(String(140), default="Aden Fleet Yard", nullable=False)
    acquisition_date: Mapped[date] = mapped_column(Date, nullable=False)
    in_service_date: Mapped[date] = mapped_column(Date, nullable=False)
    acquisition_cost_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    salvage_value_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    useful_life_months: Mapped[int] = mapped_column(Integer, nullable=False)
    depreciation_method: Mapped[str] = mapped_column(String(24), default="STRAIGHT_LINE", nullable=False)
    accumulated_depreciation_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    accumulated_impairment_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    net_book_value_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    months_depreciated: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="ACTIVE", nullable=False, index=True)
    disposal_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    disposal_proceeds_cents: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    capitalization_journal_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )


class AssetDepreciationSchedule(Base):
    """Idempotent monthly depreciation ledger row per fixed asset and period."""

    __tablename__ = "asset_depreciation_schedules"
    __table_args__ = (
        CheckConstraint("depreciation_cents > 0", name="ck_ads_depr_pos"),
        UniqueConstraint("asset_id", "period_name", name="uq_asset_depr_period"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    asset_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fixed_assets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    period_name: Mapped[str] = mapped_column(String(24), nullable=False)
    depreciation_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    accumulated_after_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    nbv_after_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AssetEvent(Base):
    """Lifecycle audit log for fixed assets (CAPITALIZATION, DEPRECIATION, TRANSFER, IMPAIRMENT, DISPOSAL)."""

    __tablename__ = "asset_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    asset_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fixed_assets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    event_type: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    event_date: Mapped[date] = mapped_column(Date, nullable=False)
    amount_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[str | None] = mapped_column(String(320), nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JSON_TYPE, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


# ==============================================================================
# 6a-5. Phase 5 Accounting: Multi-Company Consolidation (IAS 21 CTA) & Outbox/DLQ
# ==============================================================================


class ConsolidationGroup(Base, TimestampMixin):
    """Multi-company holding/group consolidation scope."""

    __tablename__ = "consolidation_groups"
    __table_args__ = (UniqueConstraint("code", name="uq_consolidation_groups_code"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    reporting_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class ConsolidationGroupEntity(Base, TimestampMixin):
    """Subsidiary/parent membership within a consolidation group with functional currency & ownership %."""

    __tablename__ = "consolidation_group_entities"
    __table_args__ = (
        CheckConstraint("ownership_pct_bps >= 1 AND ownership_pct_bps <= 10000", name="ck_cge_ownership_bps"),
        UniqueConstraint("group_id", "tenant_id", name="uq_cge_group_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    entity_name: Mapped[str] = mapped_column(String(160), nullable=False)
    functional_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    ownership_pct_bps: Mapped[int] = mapped_column(Integer, default=10000, nullable=False)
    consolidation_method: Mapped[str] = mapped_column(String(16), default="FULL", nullable=False)
    is_parent: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class GroupCoaMapping(Base, TimestampMixin):
    """Maps subsidiary/local GL account codes to standardized Group COA codes."""

    __tablename__ = "group_coa_mappings"
    __table_args__ = (
        UniqueConstraint("group_id", "local_account_code", name="uq_group_coa_local_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    local_account_code: Mapped[str] = mapped_column(String(16), nullable=False)
    group_account_code: Mapped[str] = mapped_column(String(16), nullable=False)
    group_account_name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    group_account_name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    eliminate_on_consolidation: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class IntercompanyTransaction(Base, TimestampMixin):
    """Intercompany billing & matching record between two entities in a consolidation group."""

    __tablename__ = "intercompany_transactions"
    __table_args__ = (
        CheckConstraint("amount_cents > 0", name="ck_ic_tx_amount_pos"),
        CheckConstraint("seller_tenant_id <> buyer_tenant_id", name="ck_ic_tx_distinct_entities"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reference_code: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    seller_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    buyer_tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    tx_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    amount_cents: Mapped[int] = mapped_column(BigInteger, nullable=False)
    buyer_recorded_cents: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    currency_code: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    status: Mapped[str] = mapped_column(String(24), default="OPEN", nullable=False, index=True)
    seller_journal_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    buyer_journal_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    elimination_journal_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    description: Mapped[str] = mapped_column(String(240), default="", nullable=False)


class ConsolidationRun(Base):
    """Snapshot of a period consolidation run including eliminations & IAS 21 CTA."""

    __tablename__ = "consolidation_runs"
    __table_args__ = (
        UniqueConstraint("group_id", "period_name", name="uq_consolidation_run_group_period"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    period_name: Mapped[str] = mapped_column(String(24), nullable=False)
    as_of_date: Mapped[date] = mapped_column(Date, nullable=False)
    reporting_currency: Mapped[CurrencyCode] = mapped_column(
        SAEnum(CurrencyCode, name="currency_code_enum"), default=CurrencyCode.USD, nullable=False
    )
    total_assets_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_liabilities_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_equity_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    cta_total_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    eliminations_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_balanced: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    consolidated_tb_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON_TYPE, nullable=False)
    eliminations_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON_TYPE, nullable=False)
    executed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AccountingOutboxEvent(Base, TimestampMixin):
    """Transactional outbox event driving idempotent GL postings with exponential retry & DLQ."""

    __tablename__ = "accounting_outbox_events"
    __table_args__ = (
        CheckConstraint("retry_count >= 0 AND max_retries >= 1", name="ck_outbox_retry_bounds"),
        Index("ix_outbox_status_next_retry", "status", "next_retry_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    aggregate_type: Mapped[str] = mapped_column(String(48), nullable=False)
    aggregate_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON_TYPE, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="PENDING", nullable=False, index=True)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_retries: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    next_retry_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    last_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    journal_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AccountingOutboxDelivery(Base):
    """Per-attempt execution trace for transactional outbox consumers."""

    __tablename__ = "accounting_outbox_deliveries"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    event_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("accounting_outbox_events.id", ondelete="CASCADE"), nullable=False, index=True
    )
    attempt_number: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    error_message: Mapped[str | None] = mapped_column(String(500), nullable=True)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    attempted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


# ==============================================================================
# 6b. End-to-End Supply Chain & Procurement (PR -> RFQ/Bid -> PO/LTA -> GRN)
# ==============================================================================


class ProcurementRequisitionRecord(Base, TimestampMixin):
    """Procurement Requisition (PR) across all 9 freight & 3PL pricing models."""

    __tablename__ = "procurement_requisitions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    tenant_slug: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    pr_number: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    category: Mapped[str] = mapped_column(String(40), default="SPOT_HAULAGE", nullable=False)
    donor_or_cost_center: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    origin: Mapped[str] = mapped_column(String(180), nullable=False)
    destination: Mapped[str] = mapped_column(String(180), nullable=False)
    origin_hub_code: Mapped[str | None] = mapped_column(String(24), nullable=True)
    destination_hub_code: Mapped[str | None] = mapped_column(String(24), nullable=True)
    pallet_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    weight_mt: Mapped[Decimal] = mapped_column(Numeric(10, 3), default=Decimal("0.000"), nullable=False)
    volume_cbm: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    pricing_mode: Mapped[str] = mapped_column(String(32), default="PER_LOAD", nullable=False)
    estimated_budget_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    currency: Mapped[str] = mapped_column(String(16), default="USD", nullable=False)
    needed_by_date: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    approval_stage: Mapped[str] = mapped_column(String(32), default="DRAFT", nullable=False, index=True)
    approver_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )


class ProcurementQuoteRecord(Base, TimestampMixin):
    """Supplier, Carrier, 3PL, or Licensed Customs Broker quote on an RFQ/PR."""

    __tablename__ = "procurement_quotes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    pr_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", nullable=False, index=True)
    vendor_name: Mapped[str] = mapped_column(String(180), nullable=False)
    vendor_tenant_slug: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    vendor_role: Mapped[str] = mapped_column(String(32), default="CARRIER", nullable=False)
    quoted_amount_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    currency: Mapped[str] = mapped_column(String(16), default="USD", nullable=False)
    pricing_mode: Mapped[str] = mapped_column(String(32), default="PER_LOAD", nullable=False)
    standby_24h_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    transit_days: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    compliance_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="SUBMITTED", nullable=False, index=True)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )


class ProcurementOrderRecord(Base, TimestampMixin):
    """Purchase / Transport Order (PO/LTA) tracking full supply chain fulfillment to Settlement."""

    __tablename__ = "procurement_orders"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", nullable=False, index=True)
    po_number: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    pr_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    quote_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    shipment_id: Mapped[str] = mapped_column(String(64), default="", nullable=False, index=True)
    customs_clearance_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    vendor_name: Mapped[str] = mapped_column(String(180), nullable=False)
    vendor_tenant_slug: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    origin: Mapped[str] = mapped_column(String(180), nullable=False)
    destination: Mapped[str] = mapped_column(String(180), nullable=False)
    total_amount_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    currency: Mapped[str] = mapped_column(String(16), default="USD", nullable=False)
    supply_chain_stage: Mapped[str] = mapped_column(String(40), default="PO_ISSUED", nullable=False, index=True)
    grn_reference: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    received_pallets: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    received_mt: Mapped[Decimal] = mapped_column(Numeric(10, 3), default=Decimal("0.000"), nullable=False)
    proof_complete: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sanad_total_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )


class TenderDbRecord(Base, TimestampMixin):
    """End-to-End Freight & Humanitarian Tender (UN/NGO >= 5 certified trucks & Commercial Shippers)."""

    __tablename__ = "tenders"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tender_number: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    tenant_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", nullable=False, index=True)
    issuer_type: Mapped[str] = mapped_column(String(32), default="UN_NGO", nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    tender_type: Mapped[str] = mapped_column(String(32), default="SPOT_TENDER", nullable=False)
    cluster_or_sector: Mapped[str] = mapped_column(String(40), default="FSAC", nullable=False)
    donor_or_grant_ref: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    origin: Mapped[str] = mapped_column(String(180), nullable=False)
    destination: Mapped[str] = mapped_column(String(180), nullable=False)
    lots: Mapped[list[dict[str, Any]]] = mapped_column(JSON_TYPE, default=list, nullable=False)
    pricing_mode: Mapped[str] = mapped_column(String(32), default="PER_LOAD", nullable=False)
    currency: Mapped[str] = mapped_column(String(16), default="USD", nullable=False)
    estimated_budget_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    standby_24h_allowed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    road_sanad_reimbursable: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    require_customs_clearance: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    min_certified_trucks: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    require_un_ngo_standards: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    submission_deadline: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="DRAFT", nullable=False, index=True)
    awarded_bid_ids: Mapped[list[str]] = mapped_column(JSON_TYPE, default=list, nullable=False)
    linked_shipment_ids: Mapped[list[str]] = mapped_column(JSON_TYPE, default=list, nullable=False)
    is_sealed: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    bid_opening_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unsealing_audit_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    award_approval_status: Mapped[str] = mapped_column(
        String(24), default="NOT_REQUIRED", server_default=text("'NOT_REQUIRED'"), nullable=False
    )
    pr_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    awarded_po_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    origin_port_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    destination_port_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    pricing_basis: Mapped[str] = mapped_column(
        String(32), default="PER_CBM", server_default=text("'PER_CBM'"), nullable=False
    )
    cbm_per_feu_ratio: Mapped[Decimal] = mapped_column(
        Numeric(8, 3), default=Decimal("49.200"), server_default=text("49.200"), nullable=False
    )
    conversion_ratio_locked: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    handover_point: Mapped[str | None] = mapped_column(String(32), nullable=True)
    war_risk_insurance_included: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    stevedoring_shunting_included: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    split_award_allowed: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    dual_envelope_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    charter_profile_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    equipment_units_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    cargo_lines_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    pricing_lines_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )


class TenderBidDbRecord(Base, TimestampMixin):
    """Structured Carrier / 3PL Bid with Fleet Eligibility Snapshot & Weighted Scoring."""

    __tablename__ = "tender_bids"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tender_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", nullable=False, index=True)
    bidder_tenant_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    bidder_tenant_slug: Mapped[str] = mapped_column(String(80), default="", nullable=False, index=True)
    bidder_name: Mapped[str] = mapped_column(String(180), nullable=False)
    bidder_user_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    lot_codes: Mapped[list[str]] = mapped_column(JSON_TYPE, default=list, nullable=False)
    pricing_mode: Mapped[str] = mapped_column(String(32), default="PER_LOAD", nullable=False)
    unit_rate_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_bid_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    currency: Mapped[str] = mapped_column(String(16), default="USD", nullable=False)
    offered_trucks_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    assigned_truck_ids: Mapped[list[str]] = mapped_column(JSON_TYPE, default=list, nullable=False)
    standby_24h_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    transit_days: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    no_commingling_attested: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deconfliction_ready: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    proposal_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    eligibility_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON_TYPE, default=dict, nullable=False)
    score_breakdown: Mapped[dict[str, Any]] = mapped_column(JSON_TYPE, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="SUBMITTED", nullable=False, index=True)
    sealed_payload_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    sealed_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    unsealed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unsealed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_test_data: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False, index=True
    )


class TenderQaBroadcast(Base, TimestampMixin):
    """Auditable UNGM Tender Q&A Clarification & Broadcast Log."""

    __tablename__ = "tender_qa_broadcasts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tender_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("tenders.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    question_number: Mapped[int] = mapped_column(Integer, default=1, server_default=text("1"), nullable=False)
    asked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    answer_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    answered_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_anonymized: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    broadcast_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MakerCheckerApproval(Base, TimestampMixin):
    """Two-Person Maker-Checker Approval Queue for AI-Proposed Journals, Escrow Releases & Tender Awards."""

    __tablename__ = "maker_checker_approvals"
    __table_args__ = (
        CheckConstraint(
            "checker_user_id IS NULL OR checker_user_id <> maker_user_id",
            name="ck_mc_approvals_sod",
        ),
        CheckConstraint(
            "action_type IN ('JOURNAL_POST', 'ESCROW_RELEASE', 'TENDER_AWARD')",
            name="ck_mc_approvals_action_type",
        ),
        CheckConstraint(
            "status IN ('PENDING_CHECKER', 'APPROVED', 'REJECTED', 'EXECUTED', 'CANCELLED')",
            name="ck_mc_approvals_status",
        ),
        Index("ix_mc_approvals_tenant_status", "tenant_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    action_type: Mapped[str] = mapped_column(String(40), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(40), nullable=False)
    resource_id: Mapped[str] = mapped_column(String(80), nullable=False)
    initiated_by_ai: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    ai_agent_name: Mapped[str | None] = mapped_column(String(40), nullable=True)
    maker_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    checker_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(24), default="PENDING_CHECKER", server_default=text("'PENDING_CHECKER'"), nullable=False
    )
    payload_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    payload_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    maker_note: Mapped[str | None] = mapped_column(String(320), nullable=True)
    checker_note: Mapped[str | None] = mapped_column(String(320), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    executed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AiVoiceSession(Base, TimestampMixin):
    """Short-Lived Ephemeral Token Session Registry for Gemini Live / Voice AI."""

    __tablename__ = "ai_voice_sessions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE', 'EXPIRED', 'REVOKED', 'CLOSED')",
            name="ck_ai_voice_sessions_status",
        ),
        Index("ix_ai_voice_sessions_tenant_created", "tenant_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    provider: Mapped[str] = mapped_column(
        String(32), default="GEMINI_LIVE", server_default=text("'GEMINI_LIVE'"), nullable=False
    )
    model_name: Mapped[str] = mapped_column(
        String(80),
        default="gemini-2.5-flash-native-audio",
        server_default=text("'gemini-2.5-flash-native-audio'"),
        nullable=False,
    )
    ephemeral_token_id: Mapped[str] = mapped_column(String(96), unique=True, nullable=False)
    ephemeral_token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    locale: Mapped[str] = mapped_column(String(16), default="ar", server_default=text("'ar'"), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), default="ACTIVE", server_default=text("'ACTIVE'"), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AiToolProvenanceLog(Base):
    """Immutable Tool-Call Provenance Audit Trail for AI / Voice Sessions."""

    __tablename__ = "ai_tool_provenance_logs"
    __table_args__ = (
        CheckConstraint(
            "outcome_status IN ('LOGGED', 'PENDING_APPROVAL', 'EXECUTED', 'BLOCKED', 'FAILED')",
            name="ck_ai_tool_prov_outcome",
        ),
        Index("ix_ai_tool_prov_tenant_created", "tenant_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ai_voice_sessions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    agent_name: Mapped[str] = mapped_column(String(40), nullable=False)
    tool_name: Mapped[str] = mapped_column(String(80), nullable=False)
    args_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    redacted_args_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    approval_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("maker_checker_approvals.id", ondelete="SET NULL"),
        nullable=True,
    )
    outcome_status: Mapped[str] = mapped_column(
        String(24), default="LOGGED", server_default=text("'LOGGED'"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), server_default=func.now(), nullable=False
    )


class CustomsExemption(Base, TimestampMixin):
    """Humanitarian/UNGM & Commercial Customs Duty/VAT Exemption Certificate Registry."""

    __tablename__ = "customs_exemptions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'REVOKED')",
            name="ck_customs_exemptions_status",
        ),
        Index("ix_customs_exemptions_tenant_status", "tenant_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    certificate_number: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    issuing_authority: Mapped[str] = mapped_column(String(160), nullable=False)
    corridor_regime: Mapped[str] = mapped_column(
        String(40), default="UN_NGO_EXEMPT", server_default=text("'UN_NGO_EXEMPT'"), nullable=False
    )
    transport_mode: Mapped[str] = mapped_column(
        String(24), default="SEA", server_default=text("'SEA'"), nullable=False
    )
    hs_codes_json: Mapped[list[str]] = mapped_column(
        JSON_TYPE, default=list, server_default=text("'[]'"), nullable=False
    )
    duty_waiver_bps: Mapped[int] = mapped_column(Integer, default=10_000, server_default=text("10000"), nullable=False)
    vat_waiver_bps: Mapped[int] = mapped_column(Integer, default=10_000, server_default=text("10000"), nullable=False)
    tender_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("tenders.id", ondelete="SET NULL"), nullable=True
    )
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), default="ACTIVE", server_default=text("'ACTIVE'"), nullable=False
    )
    notes: Mapped[str | None] = mapped_column(String(400), nullable=True)


class TenderDocument(Base, TimestampMixin):
    """Versioned UNGM / Phase 12 Tender Solicitation Pack, BoQ, Manifest, Pharma Dossier, Addendum, or Award Notice."""

    __tablename__ = "tender_documents"
    __table_args__ = (
        CheckConstraint(
            "doc_type IN ('RFP_PACK', 'RFP_ITB_PACK', 'BOQ', 'BOQ_RATE_TEMPLATE', "
            "'FREIGHT_MANIFEST', 'COO', 'COA_COC_BATCH', 'COPP', 'PRE_ADVICE_CHARTER', "
            "'PORT_OUTTURN_TALLY', 'TECH_SPEC', 'ADDENDUM', 'EXEMPTION_CERT', 'AWARD_NOTICE')",
            name="ck_tender_documents_type",
        ),
        Index("ix_tender_documents_tender_ver", "tender_id", "version_no"),
        Index("ix_tender_documents_dossier_refs", "tender_id", "coto_ref", "po_ref"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tender_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("tenders.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    doc_type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    file_url: Mapped[str] = mapped_column(String(512), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(
        BigInteger, default=0, server_default=text("0"), nullable=False
    )
    sha256_digest: Mapped[str] = mapped_column(String(64), nullable=False)
    version_no: Mapped[int] = mapped_column(Integer, default=1, server_default=text("1"), nullable=False)
    is_public_to_bidders: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    download_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )
    coto_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    po_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    so_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    bl_or_awb_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    envelope_type: Mapped[str] = mapped_column(
        String(24), default="PUBLIC_PACK", server_default=text("'PUBLIC_PACK'"), nullable=False
    )
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class TenderDocumentDownload(Base):
    """Bidder download audit log for published Tender Documents."""

    __tablename__ = "tender_document_downloads"
    __table_args__ = (
        Index("ix_tender_doc_downloads_doc_time", "document_id", "downloaded_at"),
        Index("ix_tender_doc_downloads_tender", "tender_id", "downloaded_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tender_documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tender_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("tenders.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    bidder_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    bidder_name: Mapped[str] = mapped_column(String(160), nullable=False)
    bidder_tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    downloaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, server_default=func.now(), nullable=False
    )


class GlobalPortCatalogue(Base, TimestampMixin):
    """Phase 12 Global Air / Sea / Land Border & Inland Checkpoint Ports Catalogue."""

    __tablename__ = "global_ports_catalogue"
    __table_args__ = (
        CheckConstraint(
            "mode IN ('SEA', 'AIR', 'LAND_BORDER', 'INLAND_CHECKPOINT')",
            name="ck_global_ports_catalogue_mode",
        ),
        Index("ix_global_ports_mode_country", "mode", "country_iso2"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    unlocode: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    iata_code: Mapped[str | None] = mapped_column(String(8), nullable=True, index=True)
    icao_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    name_en: Mapped[str] = mapped_column(String(160), nullable=False)
    name_ar: Mapped[str] = mapped_column(String(160), nullable=False)
    country_iso2: Mapped[str] = mapped_column(String(2), nullable=False, index=True)
    city: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    mode: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    lat: Mapped[Decimal] = mapped_column(Numeric(9, 6), default=Decimal("0.000000"), nullable=False)
    lng: Mapped[Decimal] = mapped_column(Numeric(9, 6), default=Decimal("0.000000"), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )


class ScopedChatThread(Base, TimestampMixin):
    """Tenant-Scoped Operational Chat Thread (adapted from trading-ye, strict tenant_id isolation)."""

    __tablename__ = "scoped_chat_threads"
    __table_args__ = (
        CheckConstraint(
            "channel_type IN ('SHIPMENT', 'TENDER', 'RFQ', 'PO', 'CUSTOMS', 'DISPATCH')",
            name="ck_scoped_chat_threads_channel",
        ),
        CheckConstraint(
            "status IN ('OPEN', 'LOCKED', 'ARCHIVED')",
            name="ck_scoped_chat_threads_status",
        ),
        Index(
            "ix_scoped_chat_threads_tenant_entity",
            "tenant_id",
            "linked_entity_type",
            "linked_entity_id",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    tenant_slug: Mapped[str] = mapped_column(String(80), default="", server_default=text("''"), nullable=False)
    thread_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    channel_type: Mapped[str] = mapped_column(
        String(24), default="SHIPMENT", server_default=text("'SHIPMENT'"), nullable=False
    )
    linked_entity_type: Mapped[str] = mapped_column(
        String(32), default="SHIPMENT", server_default=text("'SHIPMENT'"), nullable=False
    )
    linked_entity_id: Mapped[str] = mapped_column(String(80), nullable=False)
    linked_entity_ref: Mapped[str] = mapped_column(String(80), nullable=False)
    title_en: Mapped[str] = mapped_column(String(200), nullable=False)
    title_ar: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), default="OPEN", server_default=text("'OPEN'"), nullable=False
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class ScopedChatMessage(Base):
    """Immutable Tenant-Scoped Chat Message with Inline Quote/PO Cards and SHA-256 Audit Reference."""

    __tablename__ = "scoped_chat_messages"
    __table_args__ = (
        CheckConstraint(
            "message_type IN ('TEXT', 'QUOTE_CARD', 'PO_CARD', 'APPROVAL_CARD', 'SYSTEM_AUDIT')",
            name="ck_scoped_chat_messages_type",
        ),
        Index("ix_scoped_chat_messages_thread_created", "thread_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    thread_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scoped_chat_threads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    sender_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    sender_name: Mapped[str] = mapped_column(String(160), nullable=False)
    sender_role: Mapped[str] = mapped_column(String(40), nullable=False)
    message_type: Mapped[str] = mapped_column(
        String(24), default="TEXT", server_default=text("'TEXT'"), nullable=False
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    card_payload_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_TYPE, default=dict, server_default=text("'{}'"), nullable=False
    )
    audit_ref_sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), server_default=func.now(), nullable=False
    )


class ScopedChatAttachment(Base):
    """SHA-256 Checksummed Attachment Bound to a Scoped Chat Thread & Message."""

    __tablename__ = "scoped_chat_attachments"
    __table_args__ = (
        CheckConstraint(
            "file_size_bytes > 0 AND file_size_bytes <= 10485760",
            name="ck_scoped_chat_att_size",
        ),
        CheckConstraint(
            "attachment_kind IN ('IMAGE', 'PDF', 'SPREADSHEET', 'DOC')",
            name="ck_scoped_chat_att_kind",
        ),
        Index("ix_scoped_chat_att_thread_msg", "thread_id", "message_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    message_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scoped_chat_messages.id", ondelete="CASCADE"), nullable=False, index=True
    )
    thread_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scoped_chat_threads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    file_name: Mapped[str] = mapped_column(String(240), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(120), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    attachment_kind: Mapped[str] = mapped_column(
        String(24), default="PDF", server_default=text("'PDF'"), nullable=False
    )
    sha256_digest: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_url: Mapped[str] = mapped_column(String(512), nullable=False)
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), server_default=func.now(), nullable=False
    )


# ==============================================================================
# 7. Built-In Seed Data (Yemen & GCC Hubs + US GAAP Chart of Accounts + FX)
# ==============================================================================


YEMEN_GCC_HUBS_SEED: list[dict[str, Any]] = [
    {
        "hub_code": "YE-SAH",
        "name_en": "Sana'a Logistics Hub",
        "name_ar": "مركز صنعاء اللوجستي",
        "country_iso2": "YE",
        "region_zone": "NORTH_YEMEN",
        "is_seaport": False,
        "is_border_crossing": False,
        "latitude": Decimal("15.369445"),
        "longitude": Decimal("44.191006"),
    },
    {
        "hub_code": "YE-ADE",
        "name_en": "Aden Container Port",
        "name_ar": "ميناء عدن للحاويات",
        "country_iso2": "YE",
        "region_zone": "SOUTH_YEMEN",
        "is_seaport": True,
        "is_border_crossing": False,
        "latitude": Decimal("12.785497"),
        "longitude": Decimal("45.018654"),
    },
    {
        "hub_code": "YE-HOD",
        "name_en": "Al Hudaydah Red Sea Port",
        "name_ar": "ميناء الحديدة البحري",
        "country_iso2": "YE",
        "region_zone": "RED_SEA_COAST",
        "is_seaport": True,
        "is_border_crossing": False,
        "latitude": Decimal("14.797971"),
        "longitude": Decimal("42.954517"),
    },
    {
        "hub_code": "YE-TAI",
        "name_en": "Taiz Industrial Corridor",
        "name_ar": "ممر تعز الصناعي",
        "country_iso2": "YE",
        "region_zone": "CENTRAL_YEMEN",
        "is_seaport": False,
        "is_border_crossing": False,
        "latitude": Decimal("13.577890"),
        "longitude": Decimal("44.017799"),
    },
    {
        "hub_code": "YE-RIY",
        "name_en": "Al Mukalla Hadramout Port",
        "name_ar": "ميناء المكلا حضرموت",
        "country_iso2": "YE",
        "region_zone": "EAST_YEMEN",
        "is_seaport": True,
        "is_border_crossing": False,
        "latitude": Decimal("14.542480"),
        "longitude": Decimal("49.124241"),
    },
    {
        "hub_code": "YE-MAR",
        "name_en": "Marib Energy & Freight Hub",
        "name_ar": "مركز مأرب للطاقة والشحن",
        "country_iso2": "YE",
        "region_zone": "EAST_YEMEN",
        "is_seaport": False,
        "is_border_crossing": False,
        "latitude": Decimal("15.454200"),
        "longitude": Decimal("45.326900"),
    },
    {
        "hub_code": "YE-WAD",
        "name_en": "Al Wadeeah Land Border (YE-SA)",
        "name_ar": "منفذ الوديعة البري",
        "country_iso2": "YE",
        "region_zone": "BORDER_KSA",
        "is_seaport": False,
        "is_border_crossing": True,
        "latitude": Decimal("16.952200"),
        "longitude": Decimal("47.068900"),
    },
    {
        "hub_code": "YE-SHN",
        "name_en": "Shahn Land Border (YE-OM)",
        "name_ar": "منفذ شحن البري",
        "country_iso2": "YE",
        "region_zone": "BORDER_OMAN",
        "is_seaport": False,
        "is_border_crossing": True,
        "latitude": Decimal("17.775100"),
        "longitude": Decimal("52.495600"),
    },
    {
        "hub_code": "SA-RUH",
        "name_en": "Riyadh Dry Port & Freight Hub",
        "name_ar": "الميناء الجاف بالرياض",
        "country_iso2": "SA",
        "region_zone": "GCC_CENTRAL",
        "is_seaport": False,
        "is_border_crossing": False,
        "latitude": Decimal("24.640830"),
        "longitude": Decimal("46.772780"),
    },
    {
        "hub_code": "SA-JED",
        "name_en": "Jeddah Islamic Port",
        "name_ar": "ميناء جدة الإسلامي",
        "country_iso2": "SA",
        "region_zone": "GCC_WEST",
        "is_seaport": True,
        "is_border_crossing": False,
        "latitude": Decimal("21.485811"),
        "longitude": Decimal("39.192505"),
    },
    {
        "hub_code": "OM-SLL",
        "name_en": "Port of Salalah Free Zone",
        "name_ar": "ميناء صلالة والمنطقة الحرة",
        "country_iso2": "OM",
        "region_zone": "GCC_SOUTH",
        "is_seaport": True,
        "is_border_crossing": False,
        "latitude": Decimal("16.956200"),
        "longitude": Decimal("54.006700"),
    },
    {
        "hub_code": "AE-DXB",
        "name_en": "Dubai Jebel Ali Port",
        "name_ar": "ميناء جبل علي دبي",
        "country_iso2": "AE",
        "region_zone": "GCC_EAST",
        "is_seaport": True,
        "is_border_crossing": False,
        "latitude": Decimal("25.008500"),
        "longitude": Decimal("55.060900"),
    },
]

CONTROL_ACCOUNT_CODES: frozenset[str] = frozenset({"1100", "2000", "2100"})

GAAP_COA_SEED: list[tuple[str, str, str, AccountCategory, NormalBalance]] = [
    ("1000", "Operating Cash — USD Treasury", "النقد التشغيلي - الخزينة بالدولار", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1010", "Escrow Trust Cash Account", "حساب أمانة الضمان المالي", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1100", "Accounts Receivable — Shippers", "ذمم مدينة - الشاحنون", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1150", "Carrier Fuel Advances Receivable (40% Cap)", "سلف وقود الناقلين المدينة (سقف 40%)", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1160", "Intercompany Due From Affiliates", "ذمم مدينة بين الشركات الشقيقة", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1190", "Allowance for Expected Credit Losses (ECL)", "مخصص خسائر الائتمان المتوقعة", AccountCategory.ASSET, NormalBalance.CREDIT),
    ("1500", "Fleet Trucks & Trailers (PPE)", "أسطول الشاحنات والمقطورات (أصول ثابتة)", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1510", "Warehouses, Yards & Equipment (PPE)", "المستودعات والساحات والمعدات (أصول ثابتة)", AccountCategory.ASSET, NormalBalance.DEBIT),
    ("1590", "Accumulated Depreciation — PPE", "مجمع الإهلاك - الأصول الثابتة", AccountCategory.ASSET, NormalBalance.CREDIT),
    ("1595", "Accumulated Impairment Loss — PPE", "مجمع خسائر انخفاض القيمة - الأصول الثابتة", AccountCategory.ASSET, NormalBalance.CREDIT),
    ("2000", "Accounts Payable — Carriers & Drivers", "ذمم دائنة - الناقلون والسائقون", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2050", "Intercompany Due To Affiliates", "ذمم دائنة بين الشركات الشقيقة", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2100", "Shipper Escrow Deposit Liability", "التزام ودائع ضمان الشاحنين", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2150", "Escrow Hold & Dispute Reserve Liability", "احتياطي تجميد الضمان ومراجعة النزاعات", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2200", "VAT & Customs Clearing Payable", "ضريبة القيمة المضافة والتخليص الجمركي", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2210", "Withholding Tax (WHT) Payable", "ضريبة الاستقطاع المستحقة", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2220", "Accrued Driver Payroll & EOSB Indemnity (IAS 19)", "رواتب السائقين ومكافأة نهاية الخدمة المستحقة", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("2300", "Deferred Subscription Revenue", "إيرادات الاشتراكات المؤجلة", AccountCategory.LIABILITY, NormalBalance.CREDIT),
    ("3000", "Owner Equity & Retained Earnings", "حقوق الملكية والأرباح المبقاة", AccountCategory.EQUITY, NormalBalance.CREDIT),
    ("3100", "Cumulative Translation Adjustment — OCI (IAS 21 CTA)", "احتياطي فروقات ترجمة العملات (IAS 21 CTA)", AccountCategory.EQUITY, NormalBalance.CREDIT),
    ("4010", "Managed Brokerage Gross Revenue", "إيرادات الوساطة المدارة الإجمالية", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4020", "Marketplace Freight Commission Revenue", "إيرادات عمولة سوق الشحن", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4025", "Direct Truck Rental Platform Revenue", "إيرادات منصة تأجير الشاحنات المباشر", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4030", "QuickPay Instant Settlement Fee Revenue (2.5%)", "إيرادات رسوم السداد السريع 2.5%", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4035", "WMS Storage & Fulfillment Revenue", "إيرادات التخزين وإدارة المستودعات", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4040", "SaaS & White-Label Subscription Revenue", "إيرادات اشتراكات المنصة والعلامة البيضاء", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4090", "Intercompany Freight & Fleet Revenue", "إيرادات الشحن والأسطول بين الشركات الشقيقة", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4100", "Realized & Unrealized FX Gain", "أرباح فروقات العملة المحققة وغير المحققة", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("4110", "Gain on Disposal of Fixed Assets", "أرباح استبعاد الأصول الثابتة", AccountCategory.REVENUE, NormalBalance.CREDIT),
    ("5010", "Carrier Linehaul Settlement Cost", "تكلفة تسوية النقل للناقلين", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("5020", "Customs Duties, Port & Brokerage Clearance Cost", "تكلفة الرسوم الجمركية والموانئ والتخليص", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("5090", "Intercompany Freight & Fleet Cost", "تكلفة الشحن والأسطول بين الشركات الشقيقة", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("5100", "FX Conversion & Treasury Spread Expense", "مصروفات فروقات العملة والتحويل", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("6100", "Payment Gateway & Operations Expense", "مصروفات بوابات الدفع والعمليات", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("6200", "Depreciation Expense — Fleet & Facilities", "مصروف الإهلاك - الأسطول والمنشآت", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("6210", "Asset Impairment Loss Expense (IAS 36)", "مصروف انخفاض قيمة الأصول (IAS 36)", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("6220", "Loss on Disposal of Fixed Assets", "خسائر استبعاد الأصول الثابتة", AccountCategory.EXPENSE, NormalBalance.DEBIT),
    ("6300", "Fleet Salaries, Driver Wages & EOSB Expense", "رواتب الأسطول وأجور السائقين ونهاية الخدمة", AccountCategory.EXPENSE, NormalBalance.DEBIT),
]

class WpsPayrollRun(Base):
    """Persistent WPS payroll run enforcing duplicate-period protection & server-side Maker-Checker SoD (BIZ-001)."""

    __tablename__ = "wps_payroll_runs"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "pay_period",
            "establishment_id",
            name="uq_wps_payroll_runs_tenant_period_est",
        ),
        CheckConstraint(
            "status IN ('PENDING_APPROVAL', 'APPROVED', 'EXPORTED')",
            name="ck_wps_payroll_runs_status",
        ),
        CheckConstraint(
            "included_count >= 0 AND total_net_cents >= 0",
            name="ck_wps_payroll_runs_nonneg",
        ),
        CheckConstraint(
            "approved_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id OR override_used = true",
            name="ck_wps_payroll_runs_sod",
        ),
        Index("ix_wps_payroll_runs_tenant_period", "tenant_id", "pay_period"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tenants.id", ondelete="RESTRICT"),
        nullable=False,
    )
    pay_period: Mapped[str] = mapped_column(String(7), nullable=False)
    establishment_id: Mapped[str] = mapped_column(String(48), nullable=False)
    bank_routing_code: Mapped[str] = mapped_column(String(32), nullable=False)
    export_format: Mapped[str] = mapped_column(String(8), nullable=False, default="SIF")
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="PENDING_APPROVAL", server_default=text("'PENDING_APPROVAL'")
    )
    included_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default=text("0"))
    total_net_cents: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default=text("0"))
    file_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_by_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    approved_by_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    exported_by_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    override_used: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    override_reason: Mapped[str | None] = mapped_column(String(240), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    exported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


DEFAULT_FIXED_ASSET_CATEGORIES_SEED: list[tuple[str, str, str, str, str, str, str, int, int]] = [
    ("HEAVY_TRUCKS", "Heavy Commercial Trucks", "الشاحنات التجارية الثقيلة", "1500", "1590", "6200", "STRAIGHT_LINE", 60, 1000),
    ("TRAILERS_REEFERS", "Trailers, Flatbeds & Reefers", "المقطورات والسطحات والبرادات", "1500", "1590", "6200", "STRAIGHT_LINE", 84, 1000),
    ("WAREHOUSE_EQUIPMENT", "Warehouses, Forklifts & Yards", "المستودعات والرافعات والساحات", "1510", "1590", "6200", "STRAIGHT_LINE", 120, 500),
]

DEFAULT_TAX_CODES_SEED: list[tuple[str, str, str, str, str, str, int]] = [
    ("SA_VAT_15", "Saudi Arabia Standard VAT (15%)", "ضريبة القيمة المضافة السعودية (15%)", "VAT_OUTPUT", "SA", "2200", 1500),
    ("AE_VAT_5", "UAE Standard VAT (5%)", "ضريبة القيمة المضافة الإماراتية (5%)", "VAT_OUTPUT", "AE", "2200", 500),
    ("OM_VAT_5", "Oman Standard VAT (5%)", "ضريبة القيمة المضافة العمانية (5%)", "VAT_OUTPUT", "OM", "2200", 500),
    ("YE_GST_5", "Yemen General Sales Tax (5%)", "الضريبة العامة على المبيعات - اليمن (5%)", "VAT_OUTPUT", "YE", "2200", 500),
    ("YE_EXEMPT_0", "Yemen Humanitarian / Export Exempt (0%)", "معفى من الضريبة - إغاثة / تصدير (0%)", "EXEMPT", "YE", "2200", 0),
    ("WHT_CARRIER_5", "Carrier Withholding Tax (5%)", "ضريبة استقطاع الناقلين (5%)", "WHT", "YE", "2210", 500),
]


async def seed_accounting_defaults(
    session: AsyncSession,
    *,
    fiscal_year_num: int | None = None,
) -> None:
    """Idempotently seed canonical US GAAP COA, baseline FX snapshots, and open fiscal periods."""
    import calendar

    existing_accounts = {
        acc.account_code: acc for acc in (await session.scalars(select(GlAccount))).all()
    }
    for code, name_en, name_ar, category, normal_bal in GAAP_COA_SEED:
        is_ctrl = code in CONTROL_ACCOUNT_CODES
        if code not in existing_accounts:
            session.add(
                GlAccount(
                    account_code=code,
                    name_en=name_en,
                    name_ar=name_ar,
                    category=category,
                    normal_balance=normal_bal,
                    is_system_account=True,
                    is_control_account=is_ctrl,
                    is_active=True,
                )
            )
        else:
            acc = existing_accounts[code]
            acc.name_en = name_en
            acc.name_ar = name_ar
            acc.category = category
            acc.normal_balance = normal_bal
            acc.is_control_account = is_ctrl

    existing_fx = await session.scalar(select(FxRateSnapshot.id).limit(1))
    if existing_fx is None:
        initial_fx: list[tuple[CurrencyCode, str]] = [
            (CurrencyCode.USD, os.getenv("FX_RATE_USD_TO_USD", "1.000000")),
            (CurrencyCode.SAR, os.getenv("FX_RATE_USD_TO_SAR", "3.750000")),
            (CurrencyCode.YER_ADEN, os.getenv("FX_RATE_USD_TO_YER_ADEN", "2050.000000")),
            (CurrencyCode.YER_SANAA, os.getenv("FX_RATE_USD_TO_YER_SANAA", "535.000000")),
        ]
        for curr, rate_str in initial_fx:
            session.add(
                FxRateSnapshot(
                    currency_code=curr,
                    rate_per_usd=Decimal(rate_str),
                    source="PHASE_1_ENV_BOOTSTRAP",
                )
            )

    year = fiscal_year_num or datetime.now(timezone.utc).year
    fy_code = f"FY{year}"
    existing_fy = await session.scalar(
        select(FiscalYear).where(FiscalYear.tenant_id.is_(None), FiscalYear.code == fy_code)
    )
    if existing_fy is None:
        fy = FiscalYear(
            tenant_id=None,
            code=fy_code,
            start_date=date(year, 1, 1),
            end_date=date(year, 12, 31),
            status=PeriodStatus.OPEN,
        )
        session.add(fy)
        await session.flush()
        for month in range(1, 13):
            last_day = calendar.monthrange(year, month)[1]
            session.add(
                AccountingPeriod(
                    fiscal_year_id=fy.id,
                    tenant_id=None,
                    period_number=month,
                    name=f"{year}-{month:02d}",
                    start_date=date(year, month, 1),
                    end_date=date(year, month, last_day),
                    status=PeriodStatus.OPEN,
                )
            )
    # Seed default Yemen & GCC tax codes + effective-dated rates idempotently
    existing_tax = {
        tc.code: tc
        for tc in (await session.scalars(select(TaxCode).where(TaxCode.tenant_id.is_(None)))).all()
    }
    for code, name_en, name_ar, tax_type, country, gl_code, rate_bps in DEFAULT_TAX_CODES_SEED:
        if code not in existing_tax:
            tc = TaxCode(
                tenant_id=None,
                code=code,
                name_en=name_en,
                name_ar=name_ar,
                tax_type=tax_type,
                country_iso2=country,
                gl_account_code=gl_code,
                is_active=True,
            )
            session.add(tc)
            await session.flush()
            session.add(
                TaxRate(
                    tax_code_id=tc.id,
                    rate_bps=rate_bps,
                    effective_from=date(2025, 1, 1),
                    effective_to=None,
                )
            )
    # Seed default IAS 16 Fixed Asset categories idempotently
    existing_cats = {
        c.code: c
        for c in (
            await session.scalars(select(FixedAssetCategory).where(FixedAssetCategory.tenant_id.is_(None)))
        ).all()
    }
    for code, name_en, name_ar, a_gl, ad_gl, de_gl, method, life_m, salvage_bps in DEFAULT_FIXED_ASSET_CATEGORIES_SEED:
        if code not in existing_cats:
            session.add(
                FixedAssetCategory(
                    tenant_id=None,
                    code=code,
                    name_en=name_en,
                    name_ar=name_ar,
                    asset_gl_code=a_gl,
                    accum_depr_gl_code=ad_gl,
                    depr_expense_gl_code=de_gl,
                    default_method=method,
                    default_useful_life_months=life_m,
                    default_salvage_pct_bps=salvage_bps,
                )
            )
    await session.flush()


# ==============================================================================
# 8. Async Engine, Session Factory & One-Command Database Bootstrap
# ==============================================================================


def get_database_url() -> str:
    """Resolve async PostgreSQL DSN from environment."""
    return os.getenv(
        "DATABASE_URL",
        "postgresql+asyncpg://trucker_admin:trucker_dev_password_change_me@localhost:5432/trucker_os",
    )


def create_engine_from_env() -> AsyncEngine:
    """Build pooled SQLAlchemy 2.0 AsyncEngine configured for PostgreSQL/asyncpg or SQLite."""
    db_url = get_database_url()
    echo = os.getenv("SQL_ECHO", "false").lower() == "true"
    if db_url.startswith("sqlite"):
        return create_async_engine(db_url, echo=echo)
    return create_async_engine(
        db_url,
        echo=echo,
        pool_size=int(os.getenv("DATABASE_POOL_SIZE", "20")),
        max_overflow=int(os.getenv("DATABASE_MAX_OVERFLOW", "10")),
        pool_pre_ping=True,
    )


engine: AsyncEngine = create_engine_from_env()
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_async_session() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an async database session."""
    async with AsyncSessionLocal() as session:
        yield session


async def bootstrap_database(target_engine: AsyncEngine | None = None) -> None:
    """Enable PostGIS + optional TimescaleDB (on PostgreSQL), create tables, and seed reference data."""
    active_engine = target_engine or engine
    is_sqlite = active_engine.dialect.name == "sqlite"

    async with active_engine.begin() as conn:
        has_timescaledb = False
        if not is_sqlite:
            has_postgis = bool(
                (
                    await conn.execute(
                        text("SELECT 1 FROM pg_extension WHERE extname = 'postgis';")
                    )
                ).scalar()
            )
            if not has_postgis:
                await conn.execute(text("CREATE EXTENSION IF NOT EXISTS postgis;"))
            has_timescaledb = bool(
                (
                    await conn.execute(
                        text("SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb';")
                    )
                ).scalar()
            )
            if has_timescaledb:
                await conn.execute(text("CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;"))
        await conn.run_sync(Base.metadata.create_all)
        if not is_sqlite:
            has_tenant_enum = bool(
                (
                    await conn.execute(
                        text("SELECT 1 FROM pg_type WHERE typname = 'tenant_type_enum';")
                    )
                ).scalar()
            )
            if has_tenant_enum:
                await conn.execute(
                    text("ALTER TYPE tenant_type_enum ADD VALUE IF NOT EXISTS 'CUSTOMS_BROKER';")
                )
            has_role_enum = bool(
                (
                    await conn.execute(
                        text("SELECT 1 FROM pg_type WHERE typname = 'user_role_enum';")
                    )
                ).scalar()
            )
            if has_role_enum:
                await conn.execute(
                    text("ALTER TYPE user_role_enum ADD VALUE IF NOT EXISTS 'CUSTOMS_BROKER';")
                )
            await conn.execute(
                text(
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS "
                    "broker_profile JSONB NOT NULL DEFAULT '{}'::jsonb;"
                )
            )
            await conn.execute(
                text(
                    "ALTER TABLE trucks ADD COLUMN IF NOT EXISTS "
                    "pricing_profile JSONB NOT NULL DEFAULT '{}'::jsonb;"
                )
            )
            await conn.execute(
                text(
                    "ALTER TABLE shipments "
                    "ADD COLUMN IF NOT EXISTS pricing_mode VARCHAR(32) NOT NULL DEFAULT 'PER_LOAD', "
                    "ADD COLUMN IF NOT EXISTS unit_rate_cents BIGINT NOT NULL DEFAULT 0, "
                    "ADD COLUMN IF NOT EXISTS pricing_quantity NUMERIC(12, 3) NOT NULL DEFAULT 1.000, "
                    "ADD COLUMN IF NOT EXISTS pallet_count INTEGER, "
                    "ADD COLUMN IF NOT EXISTS weight_mt NUMERIC(10, 3), "
                    "ADD COLUMN IF NOT EXISTS pricing_profile JSONB NOT NULL DEFAULT '{}'::jsonb, "
                    "ADD COLUMN IF NOT EXISTS official_vouchers JSONB NOT NULL DEFAULT '[]'::jsonb, "
                    "ADD COLUMN IF NOT EXISTS standby_logs JSONB NOT NULL DEFAULT '[]'::jsonb, "
                    "ADD COLUMN IF NOT EXISTS proof_bundle JSONB NOT NULL DEFAULT '{}'::jsonb, "
                    "ADD COLUMN IF NOT EXISTS customs_clearance JSONB NOT NULL DEFAULT '{}'::jsonb;"
                )
            )
        if not is_sqlite and has_timescaledb:
            await conn.execute(
                text(
                    "SELECT create_hypertable("
                    "'gps_telemetry_pings', 'recorded_at', "
                    "if_not_exists => TRUE, migrate_data => TRUE);"
                )
            )

    session_factory = async_sessionmaker(bind=active_engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as session:
        # Seed 12 Yemen & GCC Logistics Hubs idempotently (PostgreSQL/PostGIS; skip if SQLite lacks SpatiaLite)
        if not is_sqlite:
            existing_hubs = set((await session.scalars(select(LogisticsHub.hub_code))).all())
            for hub in YEMEN_GCC_HUBS_SEED:
                if hub["hub_code"] not in existing_hubs:
                    wkt_point = f"SRID=4326;POINT({hub['longitude']} {hub['latitude']})"
                    session.add(LogisticsHub(**hub, location=wkt_point))

        # Seed canonical US GAAP Chart of Accounts, FX snapshots, and open fiscal periods
        await seed_accounting_defaults(session)
        await session.commit()


from sqlalchemy import event, text as _sa_text
from sqlalchemy.engine import Engine as _SaEngine


@event.listens_for(_SaEngine, "connect")
def _sqlite_register_geo_shims(dbapi_connection: Any, _connection_record: Any) -> None:
    if hasattr(dbapi_connection, "create_function"):
        dbapi_connection.create_function("AsBinary", 1, lambda x: x)
        dbapi_connection.create_function("ST_GeogFromText", 1, lambda x: x)


@event.listens_for(Base.metadata, "before_create")
def _sqlite_compat(target: Any, connection: Any, **kw: Any) -> None:
    if connection.dialect.name == "sqlite":
        for tbl in target.tables.values():
            for col in tbl.columns:
                if getattr(col.type, "spatial_index", False):
                    col.type.spatial_index = False
                if col.server_default is not None:
                    raw = str(getattr(col.server_default, "arg", ""))
                    if "::" in raw:
                        col.server_default.arg = _sa_text(raw.split("::")[0])
                    elif "TIMEZONE" in raw.upper():
                        col.server_default.arg = _sa_text("CURRENT_TIMESTAMP")
