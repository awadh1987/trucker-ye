"""Trucker OS (trucker-ye.online) — Phase 3 WMS & 3D Load-Builder Router.

Implements:
- Warehouse SKU catalogue (POST /v2/wms/skus, GET /v2/wms/skus)
- Universal UoM converter across EA, BOX, CASE, and PALLET (POST /v2/wms/uom/convert)
- Idempotent offline-first ASN barcode receiving (POST /v2/wms/asn/receive)
- 3D trailer space & DOT legal weight load-builder (POST /v2/wms/load-builder/plan)
  for SPRINTER_VAN, BOX_TRUCK_26, and DRY_VAN_53
"""

from __future__ import annotations

import enum
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Final

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import (
    InventoryItem,
    InventoryStockBalance,
    ScanActionType,
    UnitOfMeasureConversion,
    UomType,
    WarehouseScanEvent,
    get_async_session,
)

router = APIRouter(tags=["WMS & 3D Load Builder"])


# ==============================================================================
# Universal UoM Converter (EA, BOX, CASE, PALLET)
# ==============================================================================


class WmsUomCode(str, enum.Enum):
    """Universal warehouse handling, weight, and volume UoM codes."""

    EA = "EA"
    PACK = "PACK"
    BOX = "BOX"
    CASE = "CASE"
    PALLET = "PALLET"
    KG = "KG"
    METRIC_TON = "METRIC_TON"
    CBM = "CBM"
    L = "L"


DEFAULT_UOM_TO_EA: Final[dict[WmsUomCode, Decimal]] = {
    WmsUomCode.EA: Decimal("1"),
    WmsUomCode.PACK: Decimal("6"),
    WmsUomCode.BOX: Decimal("12"),
    WmsUomCode.CASE: Decimal("48"),
    WmsUomCode.PALLET: Decimal("1920"),
    WmsUomCode.KG: Decimal("2"),
    WmsUomCode.METRIC_TON: Decimal("2000"),
    WmsUomCode.CBM: Decimal("500"),
    WmsUomCode.L: Decimal("0.5"),
}

WMS_TO_DB_UOM: Final[dict[WmsUomCode, UomType]] = {
    WmsUomCode.EA: UomType.UNIT,
    WmsUomCode.PACK: UomType.UNIT,
    WmsUomCode.BOX: UomType.CARTON,
    WmsUomCode.CASE: UomType.CARTON,
    WmsUomCode.PALLET: UomType.PALLET,
    WmsUomCode.KG: UomType.KILOGRAM,
    WmsUomCode.METRIC_TON: UomType.METRIC_TON,
    WmsUomCode.CBM: UomType.CBM,
    WmsUomCode.L: UomType.CBM,
}


class UomLadderConfig(BaseModel):
    """Customizable per-SKU UoM ratios anchored at EA (each = 1)."""

    ea_per_pack: Decimal = Field(default=Decimal("6"), gt=Decimal("0"))
    ea_per_box: Decimal = Field(default=Decimal("12"), gt=Decimal("0"))
    boxes_per_case: Decimal = Field(default=Decimal("4"), gt=Decimal("0"))
    cases_per_pallet: Decimal = Field(default=Decimal("40"), gt=Decimal("0"))
    unit_weight_kg: Decimal = Field(default=Decimal("0.5"), gt=Decimal("0"))
    unit_volume_cbm: Decimal = Field(default=Decimal("0.002"), gt=Decimal("0"))

    def factor_to_ea(self, uom: WmsUomCode) -> Decimal:
        if uom == WmsUomCode.EA:
            return Decimal("1")
        if uom == WmsUomCode.PACK:
            return self.ea_per_pack
        if uom == WmsUomCode.BOX:
            return self.ea_per_box
        if uom == WmsUomCode.CASE:
            return self.ea_per_box * self.boxes_per_case
        if uom == WmsUomCode.PALLET:
            return self.ea_per_box * self.boxes_per_case * self.cases_per_pallet
        if uom == WmsUomCode.KG:
            return Decimal("1") / self.unit_weight_kg
        if uom == WmsUomCode.METRIC_TON:
            return Decimal("1000") / self.unit_weight_kg
        if uom == WmsUomCode.CBM:
            return Decimal("1") / self.unit_volume_cbm
        # L (Liter): 1000 L = 1 CBM
        return Decimal("0.001") / self.unit_volume_cbm


def convert_uom_quantity(
    quantity: Decimal,
    from_uom: WmsUomCode,
    to_uom: WmsUomCode,
    ladder: UomLadderConfig | None = None,
) -> dict[str, Any]:
    """Deterministically convert quantities across EA, PACK, BOX, CASE, PALLET, KG, METRIC_TON, CBM, and L."""
    cfg = ladder or UomLadderConfig()
    ea_qty = quantity * cfg.factor_to_ea(from_uom)
    converted = (ea_qty / cfg.factor_to_ea(to_uom)).quantize(
        Decimal("0.0001"), rounding=ROUND_HALF_UP
    )
    est_weight_kg = (ea_qty * cfg.unit_weight_kg).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    est_vol_cbm = (ea_qty * cfg.unit_volume_cbm).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    return {
        "input_quantity": float(quantity),
        "from_uom": from_uom.value,
        "to_uom": to_uom.value,
        "base_ea_quantity": float(ea_qty.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
        "converted_quantity": float(converted),
        "estimated_weight_kg": float(est_weight_kg),
        "estimated_volume_cbm": float(est_vol_cbm),
        "ladder": {
            code.value: float(cfg.factor_to_ea(code).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))
            for code in WmsUomCode
        },
    }


# ==============================================================================
# 3D Trailer Specifications & DOT Weight Load-Builder
# ==============================================================================


class TrailerProfileCode(str, enum.Enum):
    """Supported commercial cargo box profiles for 3D load planning."""

    SPRINTER_VAN = "SPRINTER_VAN"
    BOX_TRUCK_26 = "BOX_TRUCK_26"
    DRY_VAN_53 = "DRY_VAN_53"
    FLATBED_12M = "FLATBED_12M"
    REEFER_40FT = "REEFER_40FT"


@dataclass(frozen=True, slots=True)
class TrailerSpec:
    """Interior dimensions (cm) and DOT maximum legal cargo payload (kg / lbs)."""

    code: TrailerProfileCode
    name_en: str
    name_ar: str
    length_cm: int
    width_cm: int
    height_cm: int
    max_payload_kg: int
    max_payload_lbs: int

    @property
    def interior_volume_cbm(self) -> float:
        return round((self.length_cm * self.width_cm * self.height_cm) / 1_000_000.0, 2)


TRAILER_SPECS: Final[dict[TrailerProfileCode, TrailerSpec]] = {
    TrailerProfileCode.SPRINTER_VAN: TrailerSpec(
        code=TrailerProfileCode.SPRINTER_VAN,
        name_en="Sprinter High-Roof Cargo Van",
        name_ar="فان سبرنتر سقف مرتفع",
        length_cm=365,
        width_cm=175,
        height_cm=185,
        max_payload_kg=1_588,
        max_payload_lbs=3_500,
    ),
    TrailerProfileCode.BOX_TRUCK_26: TrailerSpec(
        code=TrailerProfileCode.BOX_TRUCK_26,
        name_en="26ft Commercial Box Truck",
        name_ar="شاحنة صندوق مغلق 26 قدم",
        length_cm=792,
        width_cm=244,
        height_cm=244,
        max_payload_kg=4_536,
        max_payload_lbs=10_000,
    ),
    TrailerProfileCode.DRY_VAN_53: TrailerSpec(
        code=TrailerProfileCode.DRY_VAN_53,
        name_en="53ft Dry Van Semi-Trailer (DOT Legal)",
        name_ar="تريلا مغلقة 53 قدم (معيار DOT)",
        length_cm=1_615,
        width_cm=254,
        height_cm=274,
        max_payload_kg=20_412,
        max_payload_lbs=45_000,
    ),
    TrailerProfileCode.FLATBED_12M: TrailerSpec(
        code=TrailerProfileCode.FLATBED_12M,
        name_en="12m Heavy Flatbed Trailer (GCC/Yemen)",
        name_ar="سطحة ثقيلة 12 متر (اليمن والخليج)",
        length_cm=1_220,
        width_cm=244,
        height_cm=260,
        max_payload_kg=28_000,
        max_payload_lbs=61_729,
    ),
    TrailerProfileCode.REEFER_40FT: TrailerSpec(
        code=TrailerProfileCode.REEFER_40FT,
        name_en="40ft Chilled Reefer Trailer",
        name_ar="براد مبرد 40 قدم",
        length_cm=1_156,
        width_cm=229,
        height_cm=250,
        max_payload_kg=24_000,
        max_payload_lbs=52_911,
    ),
}


class CargoUnitInput(BaseModel):
    """Individual cargo SKU batch to pack into a 3D trailer bay."""

    sku: str = Field(..., min_length=1, max_length=64)
    label: str = Field(default="Cargo Unit", max_length=120)
    quantity: int = Field(..., ge=1, le=500)
    length_cm: int = Field(..., ge=5, le=1600)
    width_cm: int = Field(..., ge=5, le=254)
    height_cm: int = Field(..., ge=5, le=274)
    weight_kg: float = Field(..., gt=0.0)
    stackable: bool = True
    allow_rotate_xy: bool = True


class LoadBuilderPlanRequest(BaseModel):
    """3D trailer space and DOT legal weight planning payload."""

    trailer_profile: TrailerProfileCode
    items: list[CargoUnitInput] = Field(..., min_length=1)


def plan_3d_trailer_load(request: LoadBuilderPlanRequest) -> dict[str, Any]:
    """Deterministic 3D shelf-layer bin packer enforcing trailer geometry & DOT weight caps."""
    spec = TRAILER_SPECS[request.trailer_profile]

    # Expand and sort heaviest / largest footprint items first for axle stability
    expanded: list[dict[str, Any]] = []
    for item in request.items:
        for idx in range(item.quantity):
            expanded.append(
                {
                    "unit_id": f"{item.sku}#{idx + 1}",
                    "sku": item.sku,
                    "label": item.label,
                    "length_cm": item.length_cm,
                    "width_cm": item.width_cm,
                    "height_cm": item.height_cm,
                    "weight_kg": item.weight_kg,
                    "stackable": item.stackable,
                    "allow_rotate_xy": item.allow_rotate_xy,
                }
            )
    expanded.sort(
        key=lambda u: (
            0 if u["stackable"] else 1,
            -(u["length_cm"] * u["width_cm"]),
            -u["weight_kg"],
        )
    )

    placed: list[dict[str, Any]] = []
    overflow: list[dict[str, Any]] = []

    cursor_x = 0  # Along trailer length (0 = nose, length_cm = rear doors)
    cursor_y = 0  # Across trailer width
    cursor_z = 0  # Vertical height layer
    row_depth_x = 0
    layer_height_z = 0
    loaded_weight_kg = 0.0
    loaded_volume_cm3 = 0
    weighted_x_moment = 0.0

    for unit in expanded:
        if loaded_weight_kg + unit["weight_kg"] > spec.max_payload_kg:
            overflow.append({**unit, "reason": "DOT_WEIGHT_LIMIT_EXCEEDED"})
            continue

        # Choose orientation minimizing row depth while fitting width & length
        orientations: list[tuple[int, int, bool]] = [(unit["length_cm"], unit["width_cm"], False)]
        if unit["allow_rotate_xy"] and unit["length_cm"] != unit["width_cm"]:
            orientations.append((unit["width_cm"], unit["length_cm"], True))

        fitted_coords: tuple[int, int, int, int, int, bool] | None = None

        for cand_l, cand_w, rotated in orientations:
            if cand_l > spec.length_cm or cand_w > spec.width_cm or unit["height_cm"] > spec.height_cm:
                continue

            # Try current row
            if cursor_y + cand_w <= spec.width_cm and cursor_x + cand_l <= spec.length_cm and cursor_z + unit["height_cm"] <= spec.height_cm:
                fitted_coords = (cursor_x, cursor_y, cursor_z, cand_l, cand_w, rotated)
                cursor_y += cand_w
                row_depth_x = max(row_depth_x, cand_l)
                layer_height_z = max(layer_height_z, unit["height_cm"])
                break

            # Try advancing to next row along length (X)
            next_x = cursor_x + row_depth_x
            if next_x + cand_l <= spec.length_cm and cand_w <= spec.width_cm and cursor_z + unit["height_cm"] <= spec.height_cm:
                cursor_x = next_x
                cursor_y = cand_w
                row_depth_x = cand_l
                layer_height_z = max(layer_height_z, unit["height_cm"])
                fitted_coords = (cursor_x, 0, cursor_z, cand_l, cand_w, rotated)
                break

            # Try starting a new vertical layer (Z) if stackable
            next_z = cursor_z + layer_height_z
            if unit["stackable"] and layer_height_z > 0 and next_z + unit["height_cm"] <= spec.height_cm:
                cursor_x = 0
                cursor_y = cand_w
                cursor_z = next_z
                row_depth_x = cand_l
                layer_height_z = unit["height_cm"]
                fitted_coords = (0, 0, cursor_z, cand_l, cand_w, rotated)
                break

        if fitted_coords is None:
            overflow.append({**unit, "reason": "TRAILER_VOLUME_EXCEEDED"})
            continue

        px, py, pz, pl, pw, rotated = fitted_coords
        loaded_weight_kg += unit["weight_kg"]
        loaded_volume_cm3 += pl * pw * unit["height_cm"]
        center_x = px + (pl / 2.0)
        weighted_x_moment += center_x * unit["weight_kg"]

        placed.append(
            {
                "unit_id": unit["unit_id"],
                "sku": unit["sku"],
                "label": unit["label"],
                "x_cm": px,
                "y_cm": py,
                "z_cm": pz,
                "length_cm": pl,
                "width_cm": pw,
                "height_cm": unit["height_cm"],
                "weight_kg": unit["weight_kg"],
                "rotated_xy": rotated,
            }
        )

    interior_cm3 = spec.length_cm * spec.width_cm * spec.height_cm
    volume_util_pct = round((loaded_volume_cm3 / interior_cm3) * 100.0, 2)
    weight_util_pct = round((loaded_weight_kg / spec.max_payload_kg) * 100.0, 2)

    cog_x_ratio = (
        (weighted_x_moment / loaded_weight_kg) / spec.length_cm
        if loaded_weight_kg > 0
        else 0.5
    )
    rear_axle_pct = round(min(max(cog_x_ratio * 100.0, 0.0), 100.0), 1)
    front_axle_pct = round(100.0 - rear_axle_pct, 1)

    return {
        "trailer": {
            "profile": spec.code.value,
            "name_en": spec.name_en,
            "name_ar": spec.name_ar,
            "interior_cm": {
                "length": spec.length_cm,
                "width": spec.width_cm,
                "height": spec.height_cm,
            },
            "interior_volume_cbm": spec.interior_volume_cbm,
            "max_payload_kg": spec.max_payload_kg,
            "max_payload_lbs": spec.max_payload_lbs,
        },
        "summary": {
            "total_requested_units": len(expanded),
            "placed_units": len(placed),
            "overflow_units": len(overflow),
            "loaded_weight_kg": round(loaded_weight_kg, 2),
            "remaining_payload_kg": round(spec.max_payload_kg - loaded_weight_kg, 2),
            "weight_utilization_pct": weight_util_pct,
            "volume_utilization_pct": volume_util_pct,
            "dot_weight_compliant": loaded_weight_kg <= spec.max_payload_kg,
            "axle_balance_pct": {
                "front_drive_axle": front_axle_pct,
                "rear_tandem_axle": rear_axle_pct,
            },
        },
        "placements": placed,
        "overflow": overflow,
    }


# ==============================================================================
# WMS Request Schemas & Endpoints
# ==============================================================================


class CreateSkuRequest(BaseModel):
    tenant_id: uuid.UUID
    sku: str = Field(..., min_length=2, max_length=64)
    barcode_ean13: str | None = Field(default=None, max_length=64)
    name_en: str = Field(..., min_length=2, max_length=200)
    name_ar: str = Field(..., min_length=2, max_length=200)
    unit_weight_kg: Decimal = Field(..., gt=Decimal("0"))
    unit_volume_cbm: Decimal = Field(..., gt=Decimal("0"))
    unit_cost_cents: int = Field(default=0, ge=0)
    requires_lot_tracking: bool = False
    uom_ladder: UomLadderConfig = Field(default_factory=UomLadderConfig)


class UomConvertRequest(BaseModel):
    quantity: Decimal = Field(..., gt=Decimal("0"))
    from_uom: WmsUomCode
    to_uom: WmsUomCode
    uom_ladder: UomLadderConfig = Field(default_factory=UomLadderConfig)


class AsnBarcodeReceiveRequest(BaseModel):
    client_event_id: str = Field(..., min_length=4, max_length=128)
    warehouse_id: uuid.UUID
    zone_id: uuid.UUID
    item_id: uuid.UUID
    scanned_by_user_id: uuid.UUID
    shipment_id: uuid.UUID | None = None
    scanned_barcode: str = Field(..., min_length=3, max_length=128)
    scanned_uom: WmsUomCode = WmsUomCode.CASE
    quantity_scanned: Decimal = Field(..., gt=Decimal("0"))
    lot_number: str = Field(default="DEFAULT", max_length=64)
    expiry_date: datetime | None = None
    uom_ladder: UomLadderConfig = Field(default_factory=UomLadderConfig)
    device_recorded_at: datetime | None = None


@router.post("/v2/wms/skus", status_code=status.HTTP_201_CREATED)
async def create_wms_sku(
    body: CreateSkuRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Create a warehouse SKU with bilingual titles, USD cents valuation, and UoM conversion ladder."""
    item = InventoryItem(
        tenant_id=body.tenant_id,
        sku=body.sku.strip().upper(),
        barcode_ean13=body.barcode_ean13,
        name_en=body.name_en,
        name_ar=body.name_ar,
        base_uom=UomType.UNIT,
        unit_weight_kg=body.unit_weight_kg,
        unit_volume_cbm=body.unit_volume_cbm,
        unit_cost_cents=body.unit_cost_cents,
        requires_lot_tracking=body.requires_lot_tracking,
    )
    session.add(item)
    await session.flush()

    session.add_all(
        [
            UnitOfMeasureConversion(
                item_id=item.id,
                from_uom=UomType.CARTON,
                to_uom=UomType.UNIT,
                conversion_factor=body.uom_ladder.factor_to_ea(WmsUomCode.CASE),
            ),
            UnitOfMeasureConversion(
                item_id=item.id,
                from_uom=UomType.PALLET,
                to_uom=UomType.UNIT,
                conversion_factor=body.uom_ladder.factor_to_ea(WmsUomCode.PALLET),
            ),
        ]
    )
    await session.commit()

    return {
        "item_id": str(item.id),
        "sku": item.sku,
        "barcode_ean13": item.barcode_ean13,
        "name_en": item.name_en,
        "name_ar": item.name_ar,
        "unit_cost_cents": item.unit_cost_cents,
        "uom_ladder": body.uom_ladder.model_dump(),
    }


@router.get("/v2/wms/skus")
async def list_wms_skus(
    tenant_id: uuid.UUID | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """List warehouse SKU catalogue entries."""
    stmt = select(InventoryItem).order_by(InventoryItem.created_at.desc()).limit(limit)
    if tenant_id is not None:
        stmt = stmt.where(InventoryItem.tenant_id == tenant_id)
    if q:
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            InventoryItem.sku.ilike(pattern)
            | InventoryItem.name_en.ilike(pattern)
            | InventoryItem.name_ar.ilike(pattern)
        )
    items = (await session.scalars(stmt)).all()
    return {
        "count": len(items),
        "items": [
            {
                "item_id": str(i.id),
                "sku": i.sku,
                "barcode_ean13": i.barcode_ean13,
                "name_en": i.name_en,
                "name_ar": i.name_ar,
                "base_uom": i.base_uom.value,
                "unit_weight_kg": float(i.unit_weight_kg),
                "unit_volume_cbm": float(i.unit_volume_cbm),
                "unit_cost_cents": i.unit_cost_cents,
            }
            for i in items
        ],
    }


@router.get("/v2/wms/overview")
@router.get("/api/v2/wms/overview")
async def get_wms_overview(
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Read-only WMS overview returning supported UoM codes, trailer specs, and live SKU count."""
    sku_count = await session.scalar(select(func.count()).select_from(InventoryItem))
    return {
        "uom_codes": [code.value for code in WmsUomCode],
        "trailers": [
            {
                "profile": spec.code.value,
                "name_en": spec.name_en,
                "name_ar": spec.name_ar,
                "interior_cm": {
                    "length": spec.length_cm,
                    "width": spec.width_cm,
                    "height": spec.height_cm,
                },
                "interior_volume_cbm": spec.interior_volume_cbm,
                "max_payload_kg": spec.max_payload_kg,
                "max_payload_lbs": spec.max_payload_lbs,
            }
            for spec in TRAILER_SPECS.values()
        ],
        "sku_count": int(sku_count or 0),
    }


@router.post("/v2/wms/uom/convert")
@router.post("/api/v2/wms/uom/convert")
async def api_convert_uom(body: UomConvertRequest) -> dict[str, Any]:
    """Universal UoM converter across EA, PACK, BOX, CASE, PALLET, KG, METRIC_TON, CBM, and L."""
    return convert_uom_quantity(
        quantity=body.quantity,
        from_uom=body.from_uom,
        to_uom=body.to_uom,
        ladder=body.uom_ladder,
    )


@router.post("/v2/wms/asn/receive", status_code=status.HTTP_201_CREATED)
async def receive_asn_barcode(
    body: AsnBarcodeReceiveRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Idempotent offline-first ASN barcode receiving updating base-EA warehouse stock."""
    existing_scan = await session.scalar(
        select(WarehouseScanEvent).where(WarehouseScanEvent.client_event_id == body.client_event_id)
    )
    if existing_scan is not None:
        return {
            "scan_event_id": str(existing_scan.id),
            "client_event_id": existing_scan.client_event_id,
            "idempotent_replay": True,
            "quantity_base_ea_added": float(existing_scan.quantity_base_delta),
        }

    item = await session.scalar(select(InventoryItem).where(InventoryItem.id == body.item_id))
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inventory SKU not found.")

    base_ea_delta = body.quantity_scanned * body.uom_ladder.factor_to_ea(body.scanned_uom)
    recorded_at = body.device_recorded_at or datetime.now(timezone.utc)

    scan = WarehouseScanEvent(
        client_event_id=body.client_event_id,
        warehouse_id=body.warehouse_id,
        zone_id=body.zone_id,
        item_id=body.item_id,
        shipment_id=body.shipment_id,
        scanned_by_user_id=body.scanned_by_user_id,
        action_type=ScanActionType.INBOUND_RECEIVING,
        scanned_barcode=body.scanned_barcode,
        scanned_uom=WMS_TO_DB_UOM[body.scanned_uom],
        quantity_scanned=body.quantity_scanned,
        quantity_base_delta=base_ea_delta,
        lot_number=body.lot_number,
        device_recorded_at=recorded_at,
    )
    session.add(scan)

    balance = await session.scalar(
        select(InventoryStockBalance)
        .where(
            InventoryStockBalance.warehouse_id == body.warehouse_id,
            InventoryStockBalance.zone_id == body.zone_id,
            InventoryStockBalance.item_id == body.item_id,
            InventoryStockBalance.lot_number == body.lot_number,
        )
        .with_for_update()
    )
    if balance is None:
        balance = InventoryStockBalance(
            warehouse_id=body.warehouse_id,
            zone_id=body.zone_id,
            item_id=body.item_id,
            lot_number=body.lot_number,
            expiry_date=body.expiry_date,
            quantity_base_uom=base_ea_delta,
            reserved_base_uom=Decimal("0"),
        )
        session.add(balance)
    else:
        balance.quantity_base_uom = balance.quantity_base_uom + base_ea_delta

    await session.commit()

    return {
        "scan_event_id": str(scan.id),
        "client_event_id": scan.client_event_id,
        "idempotent_replay": False,
        "sku": item.sku,
        "scanned_uom": body.scanned_uom.value,
        "quantity_scanned": float(body.quantity_scanned),
        "quantity_base_ea_added": float(base_ea_delta),
        "new_zone_balance_ea": float(balance.quantity_base_uom),
        "lot_number": body.lot_number,
    }


@router.post("/v2/wms/load-builder/plan")
@router.post("/api/v2/wms/load-builder/plan")
async def build_3d_trailer_load_plan(body: LoadBuilderPlanRequest) -> dict[str, Any]:
    """Generate a 3D coordinate packing plan & DOT axle/weight check for commercial trailers."""
    return plan_3d_trailer_load(body)


# ==============================================================================
# Wave 2 A3 — IoT 80-Ton Weighbridge Scale Tickets & Lifecycle Endpoints
# ==============================================================================

from apps.api_python.accounting_auth import (  # noqa: E402
    VerifiedAccountingActor,
    enforce_tenant_scope,
    get_verified_accounting_actor,
)
from apps.api_python.tenant_db import get_tenant_async_session  # noqa: E402
from apps.api_python.weighbridge_state_service import (  # noqa: E402
    DEFAULT_VARIANCE_TOLERANCE_PCT,
    ImmutableRecordError,
    InvalidStateTransitionError,
    MAX_WEIGHBRIDGE_CAPACITY_KG,
    OptimisticConcurrencyError,
    WeighbridgeError,
    WeighbridgeService,
    calculate_weighbridge_metrics,
    serialize_weighbridge_ticket,
)


class WeighbridgeCalculateRequest(BaseModel):
    gross_weight: Decimal = Field(..., ge=Decimal("0"))
    tare_weight: Decimal = Field(..., ge=Decimal("0"))
    uom: str = Field(default="KG", max_length=16)
    declared_weight: Decimal | None = Field(default=None, ge=Decimal("0"))
    tolerance_pct: Decimal = Field(default=DEFAULT_VARIANCE_TOLERANCE_PCT, ge=Decimal("0"))
    max_legal_gross_kg: Decimal = Field(default=MAX_WEIGHBRIDGE_CAPACITY_KG, gt=Decimal("0"), le=Decimal("80000"))


class WeighbridgeCreateRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    vehicle_plate: str = Field(..., min_length=2, max_length=40)
    shipment_id: uuid.UUID | None = None
    declared_weight: Decimal | None = Field(default=None, ge=Decimal("0"))
    uom: str = Field(default="KG", max_length=16)
    scale_station_code: str = Field(default="WB-80T-MAIN", max_length=64)
    tolerance_pct: Decimal = Field(default=DEFAULT_VARIANCE_TOLERANCE_PCT, ge=Decimal("0"))
    max_legal_gross_kg: Decimal = Field(default=MAX_WEIGHBRIDGE_CAPACITY_KG, gt=Decimal("0"), le=Decimal("80000"))
    notes: str | None = Field(default=None, max_length=500)
    custom_attributes: dict[str, Any] = Field(default_factory=dict)


class WeighbridgeTransitionRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    target_status: str = Field(..., min_length=3, max_length=24)
    expected_version: int = Field(..., ge=1)
    weight_reading: Decimal | None = Field(default=None, ge=Decimal("0"))
    uom: str | None = Field(default=None, max_length=16)
    notes: str | None = Field(default=None, max_length=500)


@router.post("/v2/wms/weighbridge/calculate")
@router.post("/api/v2/wms/weighbridge/calculate")
async def calculate_weighbridge_ticket_preview(body: WeighbridgeCalculateRequest) -> dict[str, Any]:
    """Stateless 80-ton Gross / Tare / Net weighbridge calculator & SHA-256 preview."""
    try:
        return calculate_weighbridge_metrics(
            gross_weight=body.gross_weight,
            tare_weight=body.tare_weight,
            uom=body.uom,
            declared_weight=body.declared_weight,
            tolerance_pct=body.tolerance_pct,
            max_legal_gross_kg=body.max_legal_gross_kg,
        )
    except WeighbridgeError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/v2/wms/weighbridge/tickets")
@router.get("/api/v2/wms/weighbridge/tickets")
async def list_weighbridge_tickets(
    tenant_id: uuid.UUID | None = Query(default=None),
    shipment_id: uuid.UUID | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = enforce_tenant_scope(actor, tenant_id)
    if resolved_tid is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="tenant_id is required.")
    rows = await WeighbridgeService.list_tickets(
        session, tenant_id=resolved_tid, shipment_id=shipment_id, status_filter=status_filter
    )
    return {
        "tenant_id": str(resolved_tid),
        "count": len(rows),
        "tickets": [serialize_weighbridge_ticket(t) for t in rows],
    }


@router.post("/v2/wms/weighbridge/tickets", status_code=status.HTTP_201_CREATED)
@router.post("/api/v2/wms/weighbridge/tickets", status_code=status.HTTP_201_CREATED)
async def create_weighbridge_ticket(
    body: WeighbridgeCreateRequest,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    if actor.role in {"VIEWER", "DRIVER", "LOGISTICS_DRIVER"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Role cannot create weighbridge tickets.",
        )
    resolved_tid = enforce_tenant_scope(actor, body.tenant_id)
    if resolved_tid is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="tenant_id is required.")
    try:
        ticket = await WeighbridgeService.create_gate_in_ticket(
            session,
            tenant_id=resolved_tid,
            vehicle_plate=body.vehicle_plate,
            shipment_id=body.shipment_id,
            declared_weight=body.declared_weight,
            uom=body.uom,
            scale_station_code=body.scale_station_code,
            tolerance_pct=body.tolerance_pct,
            max_legal_gross_kg=body.max_legal_gross_kg,
            operator_user_id=actor.user_id,
            notes=body.notes,
            custom_attributes=body.custom_attributes,
        )
    except WeighbridgeError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return serialize_weighbridge_ticket(ticket)


@router.post("/v2/wms/weighbridge/tickets/{ticket_id}/transition")
@router.post("/api/v2/wms/weighbridge/tickets/{ticket_id}/transition")
async def transition_weighbridge_ticket(
    ticket_id: uuid.UUID,
    body: WeighbridgeTransitionRequest,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    if actor.role in {"VIEWER", "DRIVER", "LOGISTICS_DRIVER"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Role cannot transition weighbridge tickets.",
        )
    resolved_tid = enforce_tenant_scope(actor, body.tenant_id)
    if resolved_tid is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="tenant_id is required.")
    try:
        ticket = await WeighbridgeService.transition_ticket(
            session,
            tenant_id=resolved_tid,
            ticket_id=ticket_id,
            target_status=body.target_status,
            expected_version=body.expected_version,
            weight_reading=body.weight_reading,
            uom=body.uom,
            operator_user_id=actor.user_id,
            notes=body.notes,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (ImmutableRecordError, OptimisticConcurrencyError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except InvalidStateTransitionError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except WeighbridgeError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return serialize_weighbridge_ticket(ticket)
