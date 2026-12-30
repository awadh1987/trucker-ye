"""Trucker OS (trucker-ye.online) — Wave 2 A3: IoT 80-Ton Weighbridge & Optimistic State Machine.

Ported from OxenGL's ``state_machine.py`` and ``utils/uom.py``:
- Gross / Tare / Net ticket calculator with exact Decimal UoM conversion (KG, MT, LB, G, Arabic aliases).
- Shrinkage / Overload tolerance variance alerts & 80-ton legal capacity guard.
- SHA-256 digital scale ticket hash chaining.
- Strict lifecycle transitions: GATE_IN -> TARE_SCALED -> GROSS_SCALED -> NET_VERIFIED -> DISPATCHED.
- Optimistic concurrency control (CONC-001) on weighbridge tickets and shipment state transitions.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import WeighbridgeTicket

MAX_WEIGHBRIDGE_CAPACITY_KG: Final[Decimal] = Decimal("80000.000")
DEFAULT_VARIANCE_TOLERANCE_PCT: Final[Decimal] = Decimal("2.00")
_KG_QUANT: Final[Decimal] = Decimal("0.001")
_PCT_QUANT: Final[Decimal] = Decimal("0.01")

WEIGHT_UOM_FACTORS_TO_KG: Final[dict[str, Decimal]] = {
    "KG": Decimal("1"),
    "KILOGRAM": Decimal("1"),
    "كجم": Decimal("1"),
    "كيلو": Decimal("1"),
    "كيلوجرام": Decimal("1"),
    "MT": Decimal("1000"),
    "METRIC_TON": Decimal("1000"),
    "TON": Decimal("1000"),
    "TONS": Decimal("1000"),
    "طن": Decimal("1000"),
    "طن متري": Decimal("1000"),
    "G": Decimal("0.001"),
    "GRAM": Decimal("0.001"),
    "جم": Decimal("0.001"),
    "جرام": Decimal("0.001"),
    "LB": Decimal("0.45359237"),
    "LBS": Decimal("0.45359237"),
    "POUND": Decimal("0.45359237"),
}

WEIGHBRIDGE_ALLOWED_TRANSITIONS: Final[dict[str, frozenset[str]]] = {
    "GATE_IN": frozenset({"TARE_SCALED"}),
    "TARE_SCALED": frozenset({"GROSS_SCALED"}),
    "GROSS_SCALED": frozenset({"NET_VERIFIED"}),
    "NET_VERIFIED": frozenset({"DISPATCHED"}),
    "DISPATCHED": frozenset(),
}
WEIGHBRIDGE_IMMUTABLE_STATES: Final[frozenset[str]] = frozenset({"DISPATCHED"})

SHIPMENT_ALLOWED_TRANSITIONS: Final[dict[str, frozenset[str]]] = {
    "DRAFT": frozenset({"PUBLISHED", "CANCELLED"}),
    "PUBLISHED": frozenset({"BIDDING", "AWARDED", "CANCELLED"}),
    "BIDDING": frozenset({"AWARDED", "CANCELLED"}),
    "AWARDED": frozenset({"ESCROW_FUNDED", "IN_TRANSIT", "CANCELLED"}),
    "ESCROW_FUNDED": frozenset({"IN_TRANSIT", "DISPUTED"}),
    "IN_TRANSIT": frozenset({"AT_CUSTOMS", "DELIVERED", "DISPUTED"}),
    "AT_CUSTOMS": frozenset({"IN_TRANSIT", "DELIVERED", "DISPUTED"}),
    "DELIVERED": frozenset({"SETTLED", "DISPUTED"}),
    "DISPUTED": frozenset({"SETTLED", "CANCELLED"}),
    "SETTLED": frozenset(),
    "CANCELLED": frozenset(),
}
SHIPMENT_IMMUTABLE_STATES: Final[frozenset[str]] = frozenset({"SETTLED", "CANCELLED"})


class WeighbridgeError(ValueError):
    """Base error for weighbridge operations."""


class InvalidStateTransitionError(WeighbridgeError):
    """Maps to HTTP 422 STATE-001."""

    code = "STATE-001"


class ImmutableRecordError(WeighbridgeError):
    """Maps to HTTP 409 STATE-002."""

    code = "STATE-002"


class OptimisticConcurrencyError(WeighbridgeError):
    """Maps to HTTP 409 CONC-001."""

    code = "CONC-001"


def _to_decimal(raw: Decimal | float | int | str, label: str = "weight") -> Decimal:
    if isinstance(raw, bool):
        raise WeighbridgeError(f"Invalid boolean value for {label}.")
    try:
        dec = raw if isinstance(raw, Decimal) else Decimal(str(raw).strip())
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise WeighbridgeError(f"Invalid numeric value for {label}: {raw!r}") from exc
    if not dec.is_finite():
        raise WeighbridgeError(f"Non-finite numeric value for {label}.")
    return dec


def convert_weight_to_kg(raw_value: Decimal | float | int | str, uom: str = "KG") -> Decimal:
    """Convert supported weight UoM readings (KG, MT, LB, G, Arabic aliases) to exact kg."""
    dec = _to_decimal(raw_value, "weight")
    if dec < Decimal("0"):
        raise WeighbridgeError("Weight reading cannot be negative.")
    raw_uom = " ".join(str(uom or "KG").strip().split())
    factor = WEIGHT_UOM_FACTORS_TO_KG.get(raw_uom.upper()) or WEIGHT_UOM_FACTORS_TO_KG.get(raw_uom)
    if factor is None:
        raise WeighbridgeError(f"Unsupported weight UoM '{uom}'. Supported: KG, MT, G, LB.")
    return (dec * factor).quantize(_KG_QUANT, rounding=ROUND_HALF_UP)


def compute_ticket_hash(payload: dict[str, Any]) -> str:
    """Compute canonical SHA-256 hex seal over ticket state & scale weights."""
    canonical = json.dumps(payload, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def calculate_weighbridge_metrics(
    gross_weight: Decimal | float | int | str,
    tare_weight: Decimal | float | int | str,
    *,
    uom: str = "KG",
    declared_weight: Decimal | float | int | str | None = None,
    tolerance_pct: Decimal | float | int | str = DEFAULT_VARIANCE_TOLERANCE_PCT,
    max_legal_gross_kg: Decimal | float | int | str = MAX_WEIGHBRIDGE_CAPACITY_KG,
    reject_over_capacity: bool = False,
) -> dict[str, Any]:
    """Calculate exact Gross / Tare / Net weighbridge metrics, variance alerts & ticket hash."""
    gross_kg = convert_weight_to_kg(gross_weight, uom)
    tare_kg = convert_weight_to_kg(tare_weight, uom)
    max_cap_kg = _to_decimal(max_legal_gross_kg, "max_legal_gross_kg").quantize(_KG_QUANT)
    tol_pct = _to_decimal(tolerance_pct, "tolerance_pct").quantize(_PCT_QUANT)

    if gross_kg < tare_kg:
        raise WeighbridgeError(
            f"Gross weight ({gross_kg} kg) cannot be less than Tare weight ({tare_kg} kg)."
        )
    if max_cap_kg <= Decimal("0") or max_cap_kg > MAX_WEIGHBRIDGE_CAPACITY_KG:
        raise WeighbridgeError(
            f"max_legal_gross_kg must be between 1 and {MAX_WEIGHBRIDGE_CAPACITY_KG} kg."
        )
    if tol_pct < Decimal("0"):
        raise WeighbridgeError("tolerance_pct cannot be negative.")

    net_kg = (gross_kg - tare_kg).quantize(_KG_QUANT, rounding=ROUND_HALF_UP)
    net_mt = (net_kg / Decimal("1000")).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    cap_util_pct = ((gross_kg / max_cap_kg) * Decimal("100")).quantize(_PCT_QUANT, rounding=ROUND_HALF_UP)

    declared_kg: Decimal | None = None
    variance_kg: Decimal | None = None
    variance_pct: Decimal | None = None
    alert_level = "OK"

    if declared_weight is not None:
        declared_kg = convert_weight_to_kg(declared_weight, uom)
        if declared_kg > Decimal("0"):
            variance_kg = (net_kg - declared_kg).quantize(_KG_QUANT, rounding=ROUND_HALF_UP)
            variance_pct = ((variance_kg / declared_kg) * Decimal("100")).quantize(
                Decimal("0.001"), rounding=ROUND_HALF_UP
            )
            if variance_pct < -tol_pct:
                alert_level = "SHRINKAGE_ALERT"
            elif variance_pct > tol_pct:
                alert_level = "OVERLOAD_ALERT"

    over_capacity = gross_kg > max_cap_kg
    if over_capacity:
        alert_level = "MAX_CAPACITY_EXCEEDED"
        if reject_over_capacity:
            raise WeighbridgeError(
                f"Gross weight {gross_kg} kg exceeds 80-ton legal weighbridge capacity ({max_cap_kg} kg)."
            )

    seal_payload = {
        "input_uom": str(uom).upper(),
        "tare_weight_kg": str(tare_kg),
        "gross_weight_kg": str(gross_kg),
        "net_weight_kg": str(net_kg),
        "declared_weight_kg": str(declared_kg) if declared_kg is not None else None,
        "variance_alert_level": alert_level,
        "max_legal_gross_kg": str(max_cap_kg),
    }

    return {
        "input_uom": str(uom).upper(),
        "tare_weight_kg": float(tare_kg),
        "gross_weight_kg": float(gross_kg),
        "net_weight_kg": float(net_kg),
        "net_weight_mt": float(net_mt),
        "declared_weight_kg": float(declared_kg) if declared_kg is not None else None,
        "max_legal_gross_kg": float(max_cap_kg),
        "capacity_utilization_pct": float(cap_util_pct),
        "over_capacity": over_capacity,
        "tolerance_pct": float(tol_pct),
        "variance_kg": float(variance_kg) if variance_kg is not None else None,
        "variance_pct": float(variance_pct) if variance_pct is not None else None,
        "variance_alert_level": alert_level,
        "ticket_hash_sha256": compute_ticket_hash(seal_payload),
    }


def assert_expected_version(
    current_version: int,
    expected_version: int | None,
    *,
    entity_type: str,
    entity_id: Any = None,
) -> None:
    """Enforce optimistic concurrency lock; raises OptimisticConcurrencyError (CONC-001)."""
    if expected_version is None:
        return
    if int(current_version) != int(expected_version):
        raise OptimisticConcurrencyError(
            f"CONC-001: Optimistic concurrency conflict on {entity_type} {entity_id or ''}: "
            f"expected version {expected_version}, current version is {current_version}."
        )


def validate_weighbridge_transition(
    current_status: str,
    target_status: str,
    *,
    ticket_id: Any = None,
) -> tuple[str, str]:
    curr = (current_status or "").strip().upper()
    tgt = (target_status or "").strip().upper()
    if curr in WEIGHBRIDGE_IMMUTABLE_STATES:
        raise ImmutableRecordError(
            f"STATE-002: Weighbridge ticket {ticket_id or ''} is in immutable state '{curr}'."
        )
    allowed = WEIGHBRIDGE_ALLOWED_TRANSITIONS.get(curr, frozenset())
    if tgt not in allowed:
        raise InvalidStateTransitionError(
            f"STATE-001: Invalid weighbridge transition '{curr}' -> '{tgt}'. "
            f"Allowed: {sorted(allowed)}."
        )
    return curr, tgt


def validate_shipment_transition(
    current_status: str,
    target_status: str,
    *,
    shipment_id: Any = None,
) -> tuple[str, str]:
    curr = (current_status or "").strip().upper()
    tgt = (target_status or "").strip().upper()
    if curr in SHIPMENT_IMMUTABLE_STATES:
        raise ImmutableRecordError(
            f"STATE-002: Shipment {shipment_id or ''} is in immutable state '{curr}'."
        )
    allowed = SHIPMENT_ALLOWED_TRANSITIONS.get(curr, frozenset())
    if tgt not in allowed:
        raise InvalidStateTransitionError(
            f"STATE-001: Invalid shipment transition '{curr}' -> '{tgt}'. "
            f"Allowed: {sorted(allowed)}."
        )
    return curr, tgt


def serialize_weighbridge_ticket(ticket: WeighbridgeTicket) -> dict[str, Any]:
    return {
        "id": str(ticket.id),
        "tenant_id": str(ticket.tenant_id),
        "shipment_id": str(ticket.shipment_id) if ticket.shipment_id else None,
        "ticket_number": ticket.ticket_number,
        "vehicle_plate": ticket.vehicle_plate,
        "scale_station_code": ticket.scale_station_code,
        "status": ticket.status,
        "version": int(ticket.version),
        "input_uom": ticket.input_uom,
        "tare_weight_kg": float(ticket.tare_weight_kg) if ticket.tare_weight_kg is not None else None,
        "gross_weight_kg": float(ticket.gross_weight_kg) if ticket.gross_weight_kg is not None else None,
        "net_weight_kg": float(ticket.net_weight_kg) if ticket.net_weight_kg is not None else None,
        "declared_weight_kg": (
            float(ticket.declared_weight_kg) if ticket.declared_weight_kg is not None else None
        ),
        "max_legal_gross_kg": float(ticket.max_legal_gross_kg),
        "tolerance_pct": float(ticket.tolerance_pct),
        "variance_kg": float(ticket.variance_kg) if ticket.variance_kg is not None else None,
        "variance_pct": float(ticket.variance_pct) if ticket.variance_pct is not None else None,
        "variance_alert_level": ticket.variance_alert_level,
        "ticket_hash_sha256": ticket.ticket_hash_sha256,
        "prev_ticket_hash": ticket.prev_ticket_hash,
        "custom_attributes": dict(ticket.custom_attributes or {}),
        "operator_user_id": str(ticket.operator_user_id) if ticket.operator_user_id else None,
        "notes": ticket.notes,
        "gated_in_at": ticket.gated_in_at.isoformat() if ticket.gated_in_at else None,
        "tare_scaled_at": ticket.tare_scaled_at.isoformat() if ticket.tare_scaled_at else None,
        "gross_scaled_at": ticket.gross_scaled_at.isoformat() if ticket.gross_scaled_at else None,
        "net_verified_at": ticket.net_verified_at.isoformat() if ticket.net_verified_at else None,
        "dispatched_at": ticket.dispatched_at.isoformat() if ticket.dispatched_at else None,
    }


def _build_ticket_seal(ticket: WeighbridgeTicket) -> str:
    return compute_ticket_hash(
        {
            "tenant_id": str(ticket.tenant_id),
            "ticket_number": ticket.ticket_number,
            "vehicle_plate": ticket.vehicle_plate,
            "status": ticket.status,
            "version": int(ticket.version),
            "tare_weight_kg": str(ticket.tare_weight_kg) if ticket.tare_weight_kg is not None else None,
            "gross_weight_kg": str(ticket.gross_weight_kg) if ticket.gross_weight_kg is not None else None,
            "net_weight_kg": str(ticket.net_weight_kg) if ticket.net_weight_kg is not None else None,
            "variance_alert_level": ticket.variance_alert_level,
            "prev_ticket_hash": ticket.prev_ticket_hash,
        }
    )


class WeighbridgeService:
    """Tenant-scoped IoT 80-Ton Weighbridge persistence & optimistic lifecycle engine."""

    @staticmethod
    async def create_gate_in_ticket(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        vehicle_plate: str,
        shipment_id: uuid.UUID | None = None,
        declared_weight: Decimal | float | int | str | None = None,
        uom: str = "KG",
        scale_station_code: str = "WB-80T-MAIN",
        tolerance_pct: Decimal | float | int | str = DEFAULT_VARIANCE_TOLERANCE_PCT,
        max_legal_gross_kg: Decimal | float | int | str = MAX_WEIGHBRIDGE_CAPACITY_KG,
        operator_user_id: uuid.UUID | None = None,
        notes: str | None = None,
        custom_attributes: dict[str, Any] | None = None,
    ) -> WeighbridgeTicket:
        now = datetime.now(timezone.utc)
        plate = vehicle_plate.strip().upper()
        if not plate:
            raise WeighbridgeError("vehicle_plate is required.")

        declared_kg = convert_weight_to_kg(declared_weight, uom) if declared_weight is not None else None
        tol_pct = _to_decimal(tolerance_pct, "tolerance_pct").quantize(_PCT_QUANT)
        max_cap_kg = _to_decimal(max_legal_gross_kg, "max_legal_gross_kg").quantize(_KG_QUANT)
        if max_cap_kg <= Decimal("0") or max_cap_kg > MAX_WEIGHBRIDGE_CAPACITY_KG:
            raise WeighbridgeError(
                f"max_legal_gross_kg must be between 1 and {MAX_WEIGHBRIDGE_CAPACITY_KG} kg."
            )
        ticket_no = f"WB-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"

        ticket = WeighbridgeTicket(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            shipment_id=shipment_id,
            ticket_number=ticket_no,
            vehicle_plate=plate,
            scale_station_code=scale_station_code.strip().upper()[:64] or "WB-80T-MAIN",
            status="GATE_IN",
            version=1,
            input_uom=str(uom).strip().upper()[:16] or "KG",
            declared_weight_kg=declared_kg,
            max_legal_gross_kg=max_cap_kg,
            tolerance_pct=tol_pct,
            variance_alert_level="OK",
            ticket_hash_sha256="0" * 64,
            prev_ticket_hash=None,
            custom_attributes=dict(custom_attributes or {}),
            operator_user_id=operator_user_id,
            notes=notes[:500] if notes else None,
            gated_in_at=now,
        )
        ticket.ticket_hash_sha256 = _build_ticket_seal(ticket)
        session.add(ticket)
        await session.commit()
        await session.refresh(ticket)
        return ticket

    @staticmethod
    async def list_tickets(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        shipment_id: uuid.UUID | None = None,
        status_filter: str | None = None,
    ) -> list[WeighbridgeTicket]:
        stmt = select(WeighbridgeTicket).where(WeighbridgeTicket.tenant_id == tenant_id)
        if shipment_id is not None:
            stmt = stmt.where(WeighbridgeTicket.shipment_id == shipment_id)
        if status_filter:
            stmt = stmt.where(WeighbridgeTicket.status == status_filter.strip().upper())
        stmt = stmt.order_by(WeighbridgeTicket.created_at.desc())
        return list((await session.scalars(stmt)).all())

    @staticmethod
    async def transition_ticket(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        ticket_id: uuid.UUID,
        target_status: str,
        expected_version: int | None,
        weight_reading: Decimal | float | int | str | None = None,
        uom: str | None = None,
        operator_user_id: uuid.UUID | None = None,
        notes: str | None = None,
    ) -> WeighbridgeTicket:
        ticket = await session.scalar(
            select(WeighbridgeTicket)
            .where(
                WeighbridgeTicket.id == ticket_id,
                WeighbridgeTicket.tenant_id == tenant_id,
            )
            .with_for_update()
        )
        if ticket is None:
            raise LookupError(f"Weighbridge ticket {ticket_id} not found for this tenant.")

        assert_expected_version(
            ticket.version,
            expected_version,
            entity_type="WEIGHBRIDGE_TICKET",
            entity_id=ticket.id,
        )
        _, next_status = validate_weighbridge_transition(
            ticket.status, target_status, ticket_id=ticket.id
        )

        now = datetime.now(timezone.utc)
        effective_uom = (uom or ticket.input_uom or "KG").strip().upper()

        if next_status == "TARE_SCALED":
            if weight_reading is None:
                raise WeighbridgeError("weight_reading is required for TARE_SCALED.")
            tare_kg = convert_weight_to_kg(weight_reading, effective_uom)
            if tare_kg <= Decimal("0"):
                raise WeighbridgeError("Tare weight must be strictly greater than zero.")
            ticket.tare_weight_kg = tare_kg
            ticket.tare_scaled_at = now

        elif next_status == "GROSS_SCALED":
            if weight_reading is None:
                raise WeighbridgeError("weight_reading is required for GROSS_SCALED.")
            if ticket.tare_weight_kg is None:
                raise InvalidStateTransitionError(
                    "STATE-003: Cannot record GROSS_SCALED before TARE_SCALED weight."
                )
            gross_kg = convert_weight_to_kg(weight_reading, effective_uom)
            metrics = calculate_weighbridge_metrics(
                gross_weight=gross_kg,
                tare_weight=ticket.tare_weight_kg,
                uom="KG",
                declared_weight=ticket.declared_weight_kg,
                tolerance_pct=ticket.tolerance_pct,
                max_legal_gross_kg=ticket.max_legal_gross_kg,
                reject_over_capacity=False,
            )
            ticket.gross_weight_kg = Decimal(str(metrics["gross_weight_kg"])).quantize(_KG_QUANT)
            ticket.net_weight_kg = Decimal(str(metrics["net_weight_kg"])).quantize(_KG_QUANT)
            ticket.variance_kg = (
                Decimal(str(metrics["variance_kg"])).quantize(_KG_QUANT)
                if metrics["variance_kg"] is not None
                else None
            )
            ticket.variance_pct = (
                Decimal(str(metrics["variance_pct"])).quantize(Decimal("0.001"))
                if metrics["variance_pct"] is not None
                else None
            )
            ticket.variance_alert_level = metrics["variance_alert_level"]
            ticket.gross_scaled_at = now

        elif next_status == "NET_VERIFIED":
            if ticket.net_weight_kg is None:
                raise InvalidStateTransitionError(
                    "STATE-003: Cannot verify net weight before GROSS_SCALED."
                )
            if ticket.variance_alert_level == "MAX_CAPACITY_EXCEEDED":
                raise WeighbridgeError(
                    "Cannot verify ticket exceeding maximum 80-ton legal weighbridge capacity."
                )
            ticket.net_verified_at = now

        elif next_status == "DISPATCHED":
            ticket.dispatched_at = now

        ticket.prev_ticket_hash = ticket.ticket_hash_sha256
        ticket.status = next_status
        ticket.version = int(ticket.version) + 1
        if operator_user_id is not None:
            ticket.operator_user_id = operator_user_id
        if notes is not None:
            ticket.notes = notes[:500]
        ticket.ticket_hash_sha256 = _build_ticket_seal(ticket)

        await session.commit()
        await session.refresh(ticket)
        return ticket
