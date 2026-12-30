"""Trucker OS (trucker-ye.online) — Phase 3 Three-Pillar Marketplace Router.

Implements:
- Pillar 1 (Truck Portal): Public truck registration & instant availability/GPS status toggles
- Pillar 2 (Shipper/Trader/Broker Portal): Shipment publishing & instant direct truck rental
- Pillar 3 (Public Marketplace): Dual public truck & shipment boards with guest PII masking
"""

from __future__ import annotations

import contextlib
import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    get_verified_accounting_actor,
)
from apps.api_python.accounting_service import (
    DEFAULT_COMMISSION_BPS,
    AccountingError,
    AccountingService,
)
from apps.api_python.currency_and_accounting_v2 import (
    MultiCurrencyFxService,
    format_currency_from_usd_cents,
)
from apps.api_python.models import (
    CurrencyCode,
    LocaleCode,
    LogisticsHub,
    RentalStatus,
    Shipment,
    ShipmentStatus,
    Tenant,
    TenantType,
    Truck,
    TruckAvailabilityLog,
    TruckAvailabilityStatus,
    TruckRentalBooking,
    TruckType,
    get_async_session,
)

router = APIRouter(tags=["3-Pillar Marketplace"])


# ==============================================================================
# Helper Functions (PII Masking, Auth Detection, Code Generation)
# ==============================================================================


def is_authenticated_caller(authorization: str | None) -> bool:
    """Detect whether caller supplied a bearer token (guest visitors have PII masked)."""
    if not authorization:
        return False
    parts = authorization.strip().split(" ", 1)
    return len(parts) == 2 and parts[0].lower() == "bearer" and len(parts[1].strip()) >= 12


def mask_phone_number(phone: str) -> str:
    """Redact phone digits for unauthenticated Pillar 3 marketplace visitors."""
    cleaned = phone.strip()
    if len(cleaned) <= 7:
        return "***-****"
    return f"{cleaned[:5]} *** **{cleaned[-2:]}"


def mask_company_name(locale: LocaleCode) -> str:
    """Return bilingual redacted shipper identity label for guest visitors."""
    if locale == LocaleCode.AR:
        return "شاحن موثّق (سجّل الدخول لعرض الهوية)"
    return "Verified Shipper (Sign in to reveal)"


def _generate_ref(prefix: str) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return f"{prefix}-{stamp}-{secrets.token_hex(3).upper()}"


async def _resolve_hub(
    session: AsyncSession,
    hub_id: uuid.UUID | None,
    hub_code: str | None,
) -> LogisticsHub | None:
    if hub_id is not None:
        return await session.scalar(select(LogisticsHub).where(LogisticsHub.id == hub_id))
    if hub_code:
        return await session.scalar(
            select(LogisticsHub).where(LogisticsHub.hub_code == hub_code.strip().upper())
        )
    return None


# ==============================================================================
# Request & Response Schemas
# ==============================================================================


class PublicTruckRegisterRequest(BaseModel):
    """Pillar 1 public commercial truck onboarding payload."""

    carrier_tenant_id: uuid.UUID | None = None
    carrier_name_en: str = Field(default="Independent Owner-Operator", min_length=2, max_length=180)
    carrier_name_ar: str = Field(default="ناقل مستقل", min_length=2, max_length=180)
    plate_number: str = Field(..., min_length=3, max_length=40)
    plate_country_iso2: str = Field(default="YE", min_length=2, max_length=2)
    truck_type: TruckType
    make_model: str = Field(..., min_length=2, max_length=120)
    manufacture_year: int = Field(..., ge=1990, le=2030)
    payload_capacity_kg: int = Field(..., gt=0, le=120_000)
    cargo_volume_cbm: Decimal = Field(default=Decimal("45.00"), gt=Decimal("0"))
    has_reefer_unit: bool = False
    gcc_cross_border_approved: bool = False
    home_hub_code: str | None = Field(default="YE-ADE", max_length=24)
    daily_rental_rate_cents: int = Field(default=35_000, ge=0)
    per_km_rate_cents: int = Field(default=180, ge=0)
    allow_direct_rental: bool = True
    is_public_listed: bool = True
    latitude: Decimal | None = Field(default=None, ge=Decimal("-90"), le=Decimal("90"))
    longitude: Decimal | None = Field(default=None, ge=Decimal("-180"), le=Decimal("180"))


class TruckStatusToggleRequest(BaseModel):
    """Pillar 1 instant availability toggle with optional live GPS snapshot."""

    availability_status: TruckAvailabilityStatus
    reason_note: str | None = Field(default=None, max_length=280)
    available_from_at: datetime | None = None
    changed_by_user_id: uuid.UUID | None = None
    latitude: Decimal | None = Field(default=None, ge=Decimal("-90"), le=Decimal("90"))
    longitude: Decimal | None = Field(default=None, ge=Decimal("-180"), le=Decimal("180"))
    speed_kmh: Decimal | None = Field(default=None, ge=Decimal("0"))
    heading_deg: Decimal | None = Field(default=None, ge=Decimal("0"), le=Decimal("360"))


class PublishShipmentRequest(BaseModel):
    """Pillar 2 shipment publishing payload for marketplace & private dispatch."""

    shipper_tenant_id: uuid.UUID
    origin_hub_code: str = Field(..., min_length=3, max_length=24)
    destination_hub_code: str = Field(..., min_length=3, max_length=24)
    origin_address_en: str = Field(..., min_length=3, max_length=240)
    origin_address_ar: str = Field(..., min_length=3, max_length=240)
    destination_address_en: str = Field(..., min_length=3, max_length=240)
    destination_address_ar: str = Field(..., min_length=3, max_length=240)
    title_en: str = Field(..., min_length=3, max_length=200)
    title_ar: str = Field(..., min_length=3, max_length=200)
    commodity_category: str = Field(default="GENERAL_CARGO", max_length=80)
    required_truck_type: TruckType
    cargo_weight_kg: int = Field(..., gt=0)
    cargo_volume_cbm: Decimal = Field(default=Decimal("30.00"), gt=Decimal("0"))
    requires_temperature_control: bool = False
    target_temp_celsius: Decimal | None = None
    estimated_distance_km: Decimal = Field(default=Decimal("360.00"), gt=Decimal("0"))
    pickup_window_start: datetime
    pickup_window_end: datetime
    delivery_deadline_at: datetime
    target_rate_cents: int = Field(..., gt=0)
    display_currency: CurrencyCode = CurrencyCode.USD
    is_public_marketplace: bool = True
    mask_contact_for_guests: bool = True
    shipper_contact_phone: str = Field(..., min_length=7, max_length=32)
    consignee_contact_phone: str = Field(..., min_length=7, max_length=32)


class DirectTruckRentalRequest(BaseModel):
    """Pillar 2 instant direct truck charter booking request."""

    shipper_tenant_id: uuid.UUID | None = None
    vehicle_id: uuid.UUID
    start_at: datetime
    rental_days: int = Field(..., ge=1, le=90)
    display_currency: CurrencyCode = CurrencyCode.USD
    platform_commission_bps: int = Field(default=DEFAULT_COMMISSION_BPS, ge=0, le=3000)
    settle_immediately: bool = False
    actor_user_id: uuid.UUID | None = None


# ==============================================================================
# Pillar 1 — Truck Portal Endpoints
# ==============================================================================


@router.post("/v2/trucks/public-register", status_code=status.HTTP_201_CREATED)
async def public_register_truck(
    body: PublicTruckRegisterRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Pillar 1: Register a commercial truck onto the public marketplace & driver portal."""
    existing_plate = await session.scalar(
        select(Truck).where(Truck.plate_number == body.plate_number.strip().upper())
    )
    if existing_plate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Truck plate {body.plate_number} is already registered.",
        )

    carrier_tenant_id = body.carrier_tenant_id
    if carrier_tenant_id is None:
        slug = f"carrier-{secrets.token_hex(4)}"
        tenant = Tenant(
            slug=slug,
            name_en=body.carrier_name_en,
            name_ar=body.carrier_name_ar,
            tenant_type=TenantType.OWNER_OPERATOR,
            default_currency=CurrencyCode.USD,
            default_locale=LocaleCode.AR,
        )
        session.add(tenant)
        await session.flush()
        carrier_tenant_id = tenant.id

    home_hub = await _resolve_hub(session, None, body.home_hub_code)
    lat = body.latitude if body.latitude is not None else (home_hub.latitude if home_hub else None)
    lng = body.longitude if body.longitude is not None else (home_hub.longitude if home_hub else None)
    wkt_point = f"SRID=4326;POINT({lng} {lat})" if lat is not None and lng is not None else None

    now = datetime.now(timezone.utc)
    truck = Truck(
        carrier_tenant_id=carrier_tenant_id,
        home_hub_id=home_hub.id if home_hub else None,
        plate_number=body.plate_number.strip().upper(),
        plate_country_iso2=body.plate_country_iso2.upper(),
        truck_type=body.truck_type,
        make_model=body.make_model.strip(),
        manufacture_year=body.manufacture_year,
        payload_capacity_kg=body.payload_capacity_kg,
        cargo_volume_cbm=body.cargo_volume_cbm,
        has_reefer_unit=body.has_reefer_unit,
        gcc_cross_border_approved=body.gcc_cross_border_approved,
        availability_status=TruckAvailabilityStatus.AVAILABLE_NOW,
        available_from_at=now,
        is_public_listed=body.is_public_listed,
        allow_direct_rental=body.allow_direct_rental,
        daily_rental_rate_cents=body.daily_rental_rate_cents,
        per_km_rate_cents=body.per_km_rate_cents,
        current_latitude=lat,
        current_longitude=lng,
        current_location=wkt_point,
        last_gps_ping_at=now if wkt_point else None,
    )
    session.add(truck)
    await session.flush()

    session.add(
        TruckAvailabilityLog(
            truck_id=truck.id,
            previous_status=TruckAvailabilityStatus.NOT_AVAILABLE,
            new_status=TruckAvailabilityStatus.AVAILABLE_NOW,
            reason_note="Initial Pillar 1 public truck registration",
            changed_at=now,
        )
    )
    await session.commit()

    return {
        "vehicle_id": str(truck.id),
        "carrier_tenant_id": str(truck.carrier_tenant_id),
        "plate_number": truck.plate_number,
        "truck_type": truck.truck_type.value,
        "availability_status": truck.availability_status.value,
        "home_hub_code": home_hub.hub_code if home_hub else None,
        "daily_rental_rate_cents": truck.daily_rental_rate_cents,
        "per_km_rate_cents": truck.per_km_rate_cents,
        "is_public_listed": truck.is_public_listed,
        "registered_at": now.isoformat(),
    }


@router.patch("/v2/trucks/{vehicle_id}/status")
async def update_truck_availability_status(
    vehicle_id: uuid.UUID,
    body: TruckStatusToggleRequest,
    request: Request,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Pillar 1: Instant truck availability & live GPS toggle with immutable audit trail."""
    if actor.role in {"VIEWER", "SHIPPER_ADMIN", "TRADER"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Role cannot modify truck availability.",
        )
    truck = await session.scalar(
        select(Truck).where(Truck.id == vehicle_id).with_for_update()
    )
    if truck is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Truck not found.")
    if not actor.is_super_admin and (actor.tenant_id is None or truck.carrier_tenant_id != actor.tenant_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Cannot update truck belonging to another tenant.",
        )

    previous_status = truck.availability_status
    now = datetime.now(timezone.utc)

    truck.availability_status = body.availability_status
    if body.available_from_at is not None:
        truck.available_from_at = body.available_from_at
    elif body.availability_status == TruckAvailabilityStatus.AVAILABLE_NOW:
        truck.available_from_at = now

    if body.latitude is not None and body.longitude is not None:
        truck.current_latitude = body.latitude
        truck.current_longitude = body.longitude
        truck.current_location = f"SRID=4326;POINT({body.longitude} {body.latitude})"
        truck.last_gps_ping_at = now
    if body.speed_kmh is not None:
        truck.current_speed_kmh = body.speed_kmh
    if body.heading_deg is not None:
        truck.current_heading_deg = body.heading_deg

    log_entry = TruckAvailabilityLog(
        truck_id=truck.id,
        changed_by_user_id=actor.user_id,
        previous_status=previous_status,
        new_status=body.availability_status,
        reason_note=body.reason_note,
        changed_at=now,
    )
    session.add(log_entry)
    await session.commit()

    redis_client = getattr(request.app.state, "redis", None)
    if redis_client is not None:
        payload = {
            "event": "TRUCK_STATUS_CHANGED",
            "vehicle_id": str(truck.id),
            "plate_number": truck.plate_number,
            "previous_status": previous_status.value,
            "new_status": body.availability_status.value,
            "latitude": float(truck.current_latitude) if truck.current_latitude is not None else None,
            "longitude": float(truck.current_longitude) if truck.current_longitude is not None else None,
            "changed_at": now.isoformat(),
        }
        with contextlib.suppress(Exception):
            await redis_client.publish("trucker:marketplace:status:v1", json.dumps(payload))

    return {
        "vehicle_id": str(truck.id),
        "plate_number": truck.plate_number,
        "previous_status": previous_status.value,
        "availability_status": truck.availability_status.value,
        "audit_log_id": str(log_entry.id),
        "latitude": float(truck.current_latitude) if truck.current_latitude is not None else None,
        "longitude": float(truck.current_longitude) if truck.current_longitude is not None else None,
        "updated_at": now.isoformat(),
    }


# ==============================================================================
# Pillar 2 — Shipper / Trader / Broker Portal Endpoints
# ==============================================================================


SHIPMENT_PUBLISH_FORBIDDEN_ROLES = frozenset(
    {
        "VIEWER",
        "READ_ONLY",
        "AUDITOR",
        "DRIVER",
        "CARRIER_ADMIN",
        "CARRIER_FLEET",
        "OWNER_OPERATOR",
        "SEA_CARRIER_LINE",
        "AIR_CARRIER_CARGO",
        "CUSTOMS_BROKER",
    }
)


@router.post("/v2/shipments/publish", status_code=status.HTTP_201_CREATED)
async def publish_shipment(
    body: PublishShipmentRequest,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Pillar 2: Publish a bilingual freight load onto the open marketplace or private board."""
    actor_role = actor.role.strip().upper()
    if actor_role in SHIPMENT_PUBLISH_FORBIDDEN_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Role '{actor_role}' is not permitted to publish shipper loads.",
        )
    scoped_tenant_id = enforce_tenant_scope(actor, body.shipper_tenant_id)
    effective_shipper_tenant_id = scoped_tenant_id or body.shipper_tenant_id

    origin_hub = await _resolve_hub(session, None, body.origin_hub_code)
    dest_hub = await _resolve_hub(session, None, body.destination_hub_code)
    if origin_hub is None or dest_hub is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Origin or destination hub_code not found in logistics_hubs.",
        )

    reference_code = _generate_ref("SHP")
    shipment = Shipment(
        reference_code=reference_code,
        shipper_tenant_id=effective_shipper_tenant_id,
        origin_hub_id=origin_hub.id,
        destination_hub_id=dest_hub.id,
        origin_location=f"SRID=4326;POINT({origin_hub.longitude} {origin_hub.latitude})",
        destination_location=f"SRID=4326;POINT({dest_hub.longitude} {dest_hub.latitude})",
        origin_address_en=body.origin_address_en,
        origin_address_ar=body.origin_address_ar,
        destination_address_en=body.destination_address_en,
        destination_address_ar=body.destination_address_ar,
        title_en=body.title_en,
        title_ar=body.title_ar,
        commodity_category=body.commodity_category,
        required_truck_type=body.required_truck_type,
        cargo_weight_kg=body.cargo_weight_kg,
        cargo_volume_cbm=body.cargo_volume_cbm,
        requires_temperature_control=body.requires_temperature_control,
        target_temp_celsius=body.target_temp_celsius,
        estimated_distance_km=body.estimated_distance_km,
        pickup_window_start=body.pickup_window_start,
        pickup_window_end=body.pickup_window_end,
        delivery_deadline_at=body.delivery_deadline_at,
        status=(
            ShipmentStatus.OPEN_MARKETPLACE
            if body.is_public_marketplace
            else ShipmentStatus.DRAFT
        ),
        is_public_marketplace=body.is_public_marketplace,
        mask_contact_for_guests=body.mask_contact_for_guests,
        shipper_contact_phone=body.shipper_contact_phone,
        consignee_contact_phone=body.consignee_contact_phone,
        target_rate_cents=body.target_rate_cents,
        display_currency=body.display_currency,
    )
    session.add(shipment)
    await session.commit()

    fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, body.display_currency)
    return {
        "shipment_id": str(shipment.id),
        "reference_code": shipment.reference_code,
        "public_tracking_token": f"TRK-{shipment.reference_code}",
        "status": shipment.status.value,
        "origin_hub_code": origin_hub.hub_code,
        "destination_hub_code": dest_hub.hub_code,
        "target_rate_cents": shipment.target_rate_cents,
        "display_rate_en": format_currency_from_usd_cents(
            shipment.target_rate_cents, body.display_currency, fx.rate_per_usd, LocaleCode.EN
        ),
        "display_rate_ar": format_currency_from_usd_cents(
            shipment.target_rate_cents, body.display_currency, fx.rate_per_usd, LocaleCode.AR
        ),
        "mask_contact_for_guests": shipment.mask_contact_for_guests,
    }


_RENTAL_BLOCKED_ROLES = frozenset({"VIEWER", "DRIVER", "WAREHOUSE_SCANNER"})
_RENTAL_SETTLE_ROLES = frozenset(
    {"SUPER_ADMIN", "FINANCE_CONTROLLER", "ACCOUNTANT", "SHIPPER_ADMIN", "TENANT_ADMIN"}
)


@router.post("/v2/marketplace/trucks/rent", status_code=status.HTTP_201_CREATED)
async def rent_truck_directly(
    body: DirectTruckRentalRequest,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Pillar 2: Instantly charter an available public truck with server-enforced auth and fee split."""
    if actor.role in _RENTAL_BLOCKED_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{actor.role}' is not authorized to charter trucks.",
        )
    resolved_shipper_tid = enforce_tenant_scope(actor, body.shipper_tenant_id)
    if resolved_shipper_tid is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit shipper_tenant_id is required for direct truck rentals.",
        )
    if body.settle_immediately and actor.role not in _RENTAL_SETTLE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{actor.role}' is not authorized to post immediate rental GL settlements.",
        )

    truck = await session.scalar(
        select(Truck).where(Truck.id == body.vehicle_id).with_for_update()
    )
    if truck is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Truck not found.")
    if not truck.allow_direct_rental:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This truck is not enabled for direct charter rentals.",
        )
    if truck.availability_status not in {
        TruckAvailabilityStatus.AVAILABLE_NOW,
        TruckAvailabilityStatus.AVAILABLE_SOON,
    }:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Truck is currently {truck.availability_status.value} and cannot be rented.",
        )
    if truck.daily_rental_rate_cents <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Truck must have a positive daily_rental_rate_cents configured.",
        )

    # Server-side commission enforcement: only SUPER_ADMIN may override DEFAULT_COMMISSION_BPS
    commission_bps = (
        body.platform_commission_bps if actor.is_super_admin else DEFAULT_COMMISSION_BPS
    )
    base_rental_cents = truck.daily_rental_rate_cents * body.rental_days
    platform_fee_cents = (base_rental_cents * commission_bps) // 10_000
    total_rental_cents = base_rental_cents + platform_fee_cents
    end_at = body.start_at + timedelta(days=body.rental_days)

    booking = TruckRentalBooking(
        booking_code=_generate_ref("RNT"),
        shipper_tenant_id=resolved_shipper_tid,
        carrier_tenant_id=truck.carrier_tenant_id,
        truck_id=truck.id,
        start_at=body.start_at,
        end_at=end_at,
        rental_days=body.rental_days,
        daily_rate_cents=truck.daily_rental_rate_cents,
        total_rental_cents=total_rental_cents,
        platform_fee_cents=platform_fee_cents,
        display_currency=body.display_currency,
        status=RentalStatus.CONFIRMED,
    )
    session.add(booking)

    prev_status = truck.availability_status
    truck.availability_status = TruckAvailabilityStatus.EN_ROUTE_LOADED
    session.add(
        TruckAvailabilityLog(
            truck_id=truck.id,
            changed_by_user_id=actor.user_id,
            previous_status=prev_status,
            new_status=TruckAvailabilityStatus.EN_ROUTE_LOADED,
            reason_note=f"Direct truck rental booked ({booking.booking_code})",
        )
    )
    await session.flush()

    journal_entry_number: str | None = None
    if body.settle_immediately:
        try:
            journal = await AccountingService.post_direct_truck_rental_settlement(
                session,
                rental_id=booking.id,
                payment_currency=body.display_currency,
                actor_user_id=actor.user_id,
            )
            journal_entry_number = journal.entry_number
        except AccountingError as exc:
            await session.rollback()
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    await session.commit()

    fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, body.display_currency)
    return {
        "booking_id": str(booking.id),
        "booking_code": booking.booking_code,
        "vehicle_id": str(truck.id),
        "plate_number": truck.plate_number,
        "rental_days": booking.rental_days,
        "daily_rate_cents": booking.daily_rate_cents,
        "platform_fee_cents": booking.platform_fee_cents,
        "total_rental_cents": booking.total_rental_cents,
        "carrier_payout_cents": booking.total_rental_cents - booking.platform_fee_cents,
        "display_total_en": format_currency_from_usd_cents(
            booking.total_rental_cents, body.display_currency, fx.rate_per_usd, LocaleCode.EN
        ),
        "display_total_ar": format_currency_from_usd_cents(
            booking.total_rental_cents, body.display_currency, fx.rate_per_usd, LocaleCode.AR
        ),
        "status": booking.status.value,
        "journal_entry_number": journal_entry_number,
    }


# ==============================================================================
# Pillar 3 — Public Marketplace Search Boards (With Guest PII Masking)
# ==============================================================================


@router.get("/v2/marketplace/public/trucks")
async def list_public_marketplace_trucks(
    truck_type: TruckType | None = Query(default=None),
    availability_status: TruckAvailabilityStatus | None = Query(default=None),
    min_payload_kg: int | None = Query(default=None, ge=0),
    allow_direct_rental: bool | None = Query(default=None),
    currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    limit: int = Query(default=50, ge=1, le=200),
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Pillar 3: Public marketplace truck exchange with guest PII redaction."""
    authenticated = is_authenticated_caller(authorization)
    fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, currency)

    stmt = (
        select(Truck, Tenant, LogisticsHub)
        .join(Tenant, Tenant.id == Truck.carrier_tenant_id)
        .outerjoin(LogisticsHub, LogisticsHub.id == Truck.home_hub_id)
        .where(Truck.is_public_listed.is_(True))
        .order_by(Truck.updated_at.desc())
        .limit(limit)
    )
    if truck_type is not None:
        stmt = stmt.where(Truck.truck_type == truck_type)
    if availability_status is not None:
        stmt = stmt.where(Truck.availability_status == availability_status)
    if min_payload_kg is not None:
        stmt = stmt.where(Truck.payload_capacity_kg >= min_payload_kg)
    if allow_direct_rental is not None:
        stmt = stmt.where(Truck.allow_direct_rental.is_(allow_direct_rental))

    rows = (await session.execute(stmt)).all()
    items = []
    for truck, carrier, hub in rows:
        carrier_label = (
            (carrier.name_ar if locale == LocaleCode.AR else carrier.name_en)
            if authenticated
            else ("ناقل موثّق (سجّل الدخول)" if locale == LocaleCode.AR else "Verified Carrier (Sign in)")
        )
        items.append(
            {
                "vehicle_id": str(truck.id),
                "plate_number": truck.plate_number if authenticated else f"{truck.plate_country_iso2}-***-{truck.plate_number[-3:]}",
                "truck_type": truck.truck_type.value,
                "make_model": truck.make_model,
                "payload_capacity_kg": truck.payload_capacity_kg,
                "has_reefer_unit": truck.has_reefer_unit,
                "gcc_cross_border_approved": truck.gcc_cross_border_approved,
                "availability_status": truck.availability_status.value,
                "allow_direct_rental": truck.allow_direct_rental,
                "home_hub_code": hub.hub_code if hub else None,
                "home_hub_name": (
                    (hub.name_ar if locale == LocaleCode.AR else hub.name_en) if hub else None
                ),
                "daily_rental_rate_cents": truck.daily_rental_rate_cents,
                "display_daily_rate": format_currency_from_usd_cents(
                    truck.daily_rental_rate_cents, currency, fx.rate_per_usd, locale
                ),
                "carrier_name": carrier_label,
                "pii_masked": not authenticated,
            }
        )

    return {
        "authenticated": authenticated,
        "currency": currency.value,
        "locale": locale.value,
        "count": len(items),
        "trucks": items,
    }


@router.get("/v2/marketplace/public/shipments")
async def list_public_marketplace_shipments(
    required_truck_type: TruckType | None = Query(default=None),
    origin_hub_code: str | None = Query(default=None),
    destination_hub_code: str | None = Query(default=None),
    currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    limit: int = Query(default=50, ge=1, le=200),
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Pillar 3: Public marketplace load board enforcing shipper PII masking for guest visitors."""
    authenticated = is_authenticated_caller(authorization)
    fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, currency)

    origin_hub_filter = await _resolve_hub(session, None, origin_hub_code) if origin_hub_code else None
    dest_hub_filter = await _resolve_hub(session, None, destination_hub_code) if destination_hub_code else None

    stmt = (
        select(Shipment, Tenant)
        .join(Tenant, Tenant.id == Shipment.shipper_tenant_id)
        .where(
            Shipment.is_public_marketplace.is_(True),
            Shipment.status.in_([ShipmentStatus.OPEN_MARKETPLACE, ShipmentStatus.BIDDING_REVIEW]),
        )
        .order_by(Shipment.created_at.desc())
        .limit(limit)
    )
    if required_truck_type is not None:
        stmt = stmt.where(Shipment.required_truck_type == required_truck_type)
    if origin_hub_filter is not None:
        stmt = stmt.where(Shipment.origin_hub_id == origin_hub_filter.id)
    if dest_hub_filter is not None:
        stmt = stmt.where(Shipment.destination_hub_id == dest_hub_filter.id)

    rows = (await session.execute(stmt)).all()
    items = []
    for shipment, shipper in rows:
        should_mask = (not authenticated) and shipment.mask_contact_for_guests
        items.append(
            {
                "shipment_id": str(shipment.id),
                "reference_code": shipment.reference_code,
                "title": shipment.title_ar if locale == LocaleCode.AR else shipment.title_en,
                "origin_address": (
                    shipment.origin_address_ar if locale == LocaleCode.AR else shipment.origin_address_en
                ),
                "destination_address": (
                    shipment.destination_address_ar
                    if locale == LocaleCode.AR
                    else shipment.destination_address_en
                ),
                "required_truck_type": shipment.required_truck_type.value,
                "cargo_weight_kg": shipment.cargo_weight_kg,
                "estimated_distance_km": float(shipment.estimated_distance_km),
                "target_rate_cents": shipment.target_rate_cents,
                "display_target_rate": format_currency_from_usd_cents(
                    shipment.target_rate_cents, currency, fx.rate_per_usd, locale
                ),
                "shipper_name": (
                    mask_company_name(locale)
                    if should_mask
                    else (shipper.name_ar if locale == LocaleCode.AR else shipper.name_en)
                ),
                "shipper_contact_phone": (
                    mask_phone_number(shipment.shipper_contact_phone)
                    if should_mask
                    else shipment.shipper_contact_phone
                ),
                "pii_masked": should_mask,
                "pickup_window_start": shipment.pickup_window_start.isoformat(),
                "delivery_deadline_at": shipment.delivery_deadline_at.isoformat(),
            }
        )

    return {
        "authenticated": authenticated,
        "currency": currency.value,
        "locale": locale.value,
        "count": len(items),
        "shipments": items,
    }


@router.get("/api/v2/hubs")
async def list_yemen_gcc_hubs(
    country: str | None = Query(default=None),
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> dict[str, Any]:
    """Return the unified 104-hub Yemen (all 22 governorates) & 6-country GCC geo-registry."""
    from apps.api_python.geo_registry_yemen_gcc import MASTER_GEO_HUBS

    q_lower = (q or "").strip().lower()
    c_upper = (country or "").strip().upper()
    cat_upper = (category or "").strip().upper()

    results = []
    for h in MASTER_GEO_HUBS:
        if c_upper and c_upper != "ALL" and h.country_iso2 != c_upper:
            continue
        if cat_upper and cat_upper != "ALL" and h.hub_category != cat_upper:
            continue
        if q_lower:
            hay = f"{h.hub_code} {h.slug} {h.name_en} {h.name_ar} {h.governorate_or_region_en} {h.governorate_or_region_ar}".lower()
            if q_lower not in hay:
                continue
        results.append(
            {
                "hub_code": h.hub_code,
                "slug": h.slug,
                "name_en": h.name_en,
                "name_ar": h.name_ar,
                "country_iso2": h.country_iso2,
                "governorate_or_region_en": h.governorate_or_region_en,
                "governorate_or_region_ar": h.governorate_or_region_ar,
                "hub_category": h.hub_category,
                "tier": h.tier,
                "local_currency_zone": h.local_currency_zone,
                "latitude": h.latitude,
                "longitude": h.longitude,
                "customs_clearance_available": h.customs_clearance_available,
                "customs_dwell_hours": h.customs_dwell_hours,
                "terrain_profile": h.terrain_profile,
                "is_sea_air_feeder": h.is_sea_air_feeder,
            }
        )
    return {"total": len(results), "master_total": len(MASTER_GEO_HUBS), "hubs": results}


class CorridorEstimatePayload(BaseModel):
    origin_hub_code: str = Field(default="YE-ADE")
    destination_hub_code: str = Field(default="YE-SAH")
    truck_type: str = Field(default="FLATBED_12M")
    weight_tons: float = Field(default=20.0, ge=1.0, le=60.0)
    urgency: str = Field(default="STANDARD")


@router.post("/api/v2/marketplace/estimate")
async def estimate_corridor_rate_v2(payload: CorridorEstimatePayload) -> dict[str, Any]:
    """Deterministic integer USD-cent corridor freight estimator mirroring shared-contracts."""
    from apps.api_python.geo_registry_yemen_gcc import estimate_corridor_cents_python

    return estimate_corridor_cents_python(
        origin_code=payload.origin_hub_code,
        destination_code=payload.destination_hub_code,
        equipment_type=payload.truck_type,
        weight_tons=payload.weight_tons,
        urgency=payload.urgency,
    )

