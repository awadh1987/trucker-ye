"""Trucker OS (trucker-ye.online) — Phase 4 Dual-Client Shipments, Bids, Milestones & ePOD Router."""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from dotenv import load_dotenv
from fastapi import APIRouter, HTTPException
from geoalchemy2 import Geography
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles

load_dotenv()
compiles(Geography, "sqlite")(lambda e, c, **kw: "TEXT")
compiles(JSONB, "sqlite")(lambda e, c, **kw: "JSON")

from apps.api_python.models import (  # noqa: E402
    Base,
    CurrencyCode,
    LocaleCode,
    Shipment,
    ShipmentStatus,
    Tenant,
    TenantType,
    TruckType,
)

router = APIRouter(prefix="/v2/shipments", tags=["Phase 4 Shipments, Bids & Operations"])


def _sf():
    eng = create_async_engine(
        os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./trucker_local.db"), echo=False
    )
    return eng, async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)


class PublishReq(BaseModel):
    title_ar: str = Field(..., min_length=2)
    title_en: str = ""
    origin_label: str = "Al Hudaydah Port"
    destination_label: str = "Sana'a Industrial Zone"
    origin_hub_code: str = "YE-HOD"
    destination_hub_code: str = "YE-SAH"
    cargo_weight_kg: int = Field(default=24000, gt=0)
    target_rate_usd: float = Field(default=1450.0, gt=0)
    target_rate_cents: int | None = None
    required_truck_type: str = "FLATBED_12M"
    booking_mode: str = "PUBLIC_BID"
    requires_temp_control: bool = False
    target_temp_celsius: float | None = None


from apps.api_python.weighbridge_state_service import (  # noqa: E402
    ImmutableRecordError,
    InvalidStateTransitionError,
    OptimisticConcurrencyError,
    WeighbridgeError,
    WeighbridgeService,
    assert_expected_version,
    serialize_weighbridge_ticket,
    validate_shipment_transition,
)


class TransitionReq(BaseModel):
    stage: str = Field(..., min_length=3)
    notes: str = ""
    expected_version: int | None = Field(default=None, ge=1)
    enforce_strict_state_machine: bool = True


class ShipmentWeighbridgeReq(BaseModel):
    vehicle_plate: str = Field(..., min_length=2, max_length=40)
    declared_weight: float | None = Field(default=None, ge=0.0)
    uom: str = Field(default="KG", max_length=16)
    scale_station_code: str = Field(default="WB-80T-MAIN", max_length=64)
    notes: str | None = Field(default=None, max_length=500)


@router.get("/live")
async def list_live() -> list[dict[str, Any]]:
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        rows = (await db.execute(select(Shipment).order_by(Shipment.created_at.desc()))).scalars().all()
        out = [
            {
                "id": str(s.id),
                "ref": s.reference_code,
                "trackingToken": s.reference_code,
                "titleEn": s.title_en,
                "titleAr": s.title_ar,
                "route": f"{s.origin_address_en} -> {s.destination_address_en}",
                "cargoWeightKg": s.cargo_weight_kg,
                "requiredTruckType": s.required_truck_type.value,
                "bids": 0,
                "status": s.status.value,
                "rate": s.target_rate_cents or 145000,
            }
            for s in rows
        ]
    await eng.dispose()
    return out


@router.post("/publish", status_code=201)
async def publish_load(p: PublishReq) -> dict[str, Any]:
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    now = datetime.now(timezone.utc)
    async with sf() as db:
        sh = await db.scalar(select(Tenant).where(Tenant.tenant_type == TenantType.SHIPPER).limit(1))
        if not sh:
            sh = Tenant(
                id=uuid.uuid4(),
                slug="ye-gcc-shippers",
                name_en="Yemen & GCC Shippers",
                name_ar="تجار اليمن والخليج",
                tenant_type=TenantType.SHIPPER,
                default_currency=CurrencyCode.USD,
                default_locale=LocaleCode.AR,
                kyc_verified=True,
                is_active=True,
                branding_config={},
            )
            db.add(sh)
            await db.flush()
        ref = f"TRK-YE-{now.strftime('%Y')}-{uuid.uuid4().hex[:4].upper()}"
        orig = p.origin_label.split("|")[0].strip()
        dest = p.destination_label.split("|")[0].strip()
        try:
            truck_type = TruckType(p.required_truck_type)
        except ValueError:
            truck_type = TruckType.FLATBED_12M
        rate_cents = p.target_rate_cents if (p.target_rate_cents and p.target_rate_cents > 0) else int(round(p.target_rate_usd * 100))

        s = Shipment(
            id=uuid.uuid4(),
            reference_code=ref,
            shipper_tenant_id=sh.id,
            origin_address_en=orig,
            origin_address_ar=p.origin_label.strip(),
            destination_address_en=dest,
            destination_address_ar=p.destination_label.strip(),
            title_en=p.title_en.strip() or p.title_ar.strip(),
            title_ar=p.title_ar.strip(),
            commodity_category="GENERAL",
            required_truck_type=truck_type,
            cargo_weight_kg=p.cargo_weight_kg,
            cargo_volume_cbm=Decimal("60.0"),
            requires_temperature_control=p.requires_temp_control,
            target_temp_celsius=Decimal(str(p.target_temp_celsius)) if p.target_temp_celsius is not None else None,
            estimated_distance_km=250,
            pickup_window_start=now + timedelta(hours=4),
            pickup_window_end=now + timedelta(hours=18),
            delivery_deadline_at=now + timedelta(days=2),
            status=ShipmentStatus.PUBLISHED,
            is_public_marketplace=True,
            mask_contact_for_guests=True,
            shipper_contact_phone="+967777889900",
            consignee_contact_phone="+967771122334",
            target_rate_cents=rate_cents,
            display_currency=CurrencyCode.USD,
        )
        db.add(s)
        await db.commit()
        res = {
            "id": str(s.id),
            "ref": s.reference_code,
            "trackingToken": s.reference_code,
            "bookingMode": p.booking_mode,
            "titleEn": s.title_en,
            "titleAr": s.title_ar,
            "route": f"{orig} -> {dest}",
            "bids": 0,
            "status": s.status.value,
            "rate": s.target_rate_cents,
        }
    await eng.dispose()
    return res


@router.post("/{shipment_id}/transition")
async def transition_shipment(shipment_id: str, body: TransitionReq) -> dict[str, Any]:
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        shipment = None
        try:
            shipment = await db.scalar(select(Shipment).where(Shipment.id == uuid.UUID(shipment_id)))
        except ValueError:
            shipment = await db.scalar(select(Shipment).where(Shipment.reference_code == shipment_id))
        if not shipment:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="Shipment not found.")
        stage_upper = body.stage.upper()
        target_status = (
            ShipmentStatus.DELIVERED
            if stage_upper == "CONFIRM_DELIVERY"
            else ShipmentStatus(stage_upper)
            if stage_upper in {s.value for s in ShipmentStatus}
            else None
        )
        if target_status is None:
            await eng.dispose()
            raise HTTPException(status_code=400, detail=f"Invalid shipment stage: {body.stage}")

        current_version = int(shipment.updated_at.timestamp()) if shipment.updated_at else 1
        if body.expected_version is not None:
            try:
                assert_expected_version(
                    current_version,
                    body.expected_version,
                    entity_type="SHIPMENT",
                    entity_id=shipment.id,
                )
            except OptimisticConcurrencyError as exc:
                await eng.dispose()
                raise HTTPException(status_code=409, detail=str(exc)) from exc

        if body.enforce_strict_state_machine:
            try:
                validate_shipment_transition(
                    shipment.status.value,
                    target_status.value,
                    shipment_id=shipment.id,
                )
            except ImmutableRecordError as exc:
                await eng.dispose()
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            except InvalidStateTransitionError as exc:
                await eng.dispose()
                raise HTTPException(status_code=422, detail=str(exc)) from exc

        now = datetime.now(timezone.utc)
        shipment.status = target_status
        shipment.updated_at = now
        await db.commit()
        out = {
            "id": str(shipment.id),
            "ref": shipment.reference_code,
            "status": shipment.status.value,
            "version": int(now.timestamp()),
            "updated_at": now.isoformat(),
        }
    await eng.dispose()
    return out


@router.post("/{shipment_id}/weighbridge-ticket", status_code=201)
async def create_shipment_weighbridge_ticket(
    shipment_id: str, body: ShipmentWeighbridgeReq
) -> dict[str, Any]:
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        try:
            shipment = await db.scalar(select(Shipment).where(Shipment.id == uuid.UUID(shipment_id)))
        except ValueError:
            shipment = await db.scalar(select(Shipment).where(Shipment.reference_code == shipment_id))
        if not shipment:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="Shipment not found.")
        try:
            ticket = await WeighbridgeService.create_gate_in_ticket(
                db,
                tenant_id=shipment.shipper_tenant_id,
                shipment_id=shipment.id,
                vehicle_plate=body.vehicle_plate,
                declared_weight=body.declared_weight if body.declared_weight is not None else shipment.cargo_weight_kg,
                uom=body.uom,
                scale_station_code=body.scale_station_code,
                notes=body.notes,
            )
            out = serialize_weighbridge_ticket(ticket)
        except WeighbridgeError as exc:
            await eng.dispose()
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    await eng.dispose()
    return out