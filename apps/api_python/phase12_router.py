"""Trucker OS Phase 12 Router — Global Tenant Taxonomy (10 Types), World Ports Catalogue,
Multi-Unit Freight Manifest (`FM-Sheet`) & Rate Card (`.xlsx`) Engine, and Tender Document Audit.

Hard Invariants Enforced:
- `enforce_tenant_scope` on all tenant-scoped mutations and reads.
- `1010` Escrow Trust Cash segregation preserved (zero direct GL 1010 touches).
- `UN_NGO_HUMANITARIAN` strictly 0% platform fee and zero fleet/truck widgets.
- Integer USD cents for all financial/pricing line calculations.
"""

from __future__ import annotations

import base64
import hashlib
import uuid
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_poster,
    require_accounting_reader,
)
from apps.api_python.global_ports_seed import GLOBAL_PORTS_STARTER_PACK
from apps.api_python.models import (
    GlobalPortCatalogue,
    Shipment,
    Tenant,
    TenderDbRecord,
    TenderDocument,
    TenderDocumentDownload,
    User,
)
from apps.api_python.phase12_excel_importer import (
    parse_freight_manifest_xlsx,
    parse_rate_card_xlsx,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/phase12", tags=["Phase 12 Taxonomy, Global Ports & Manifest Engine"])


# ==============================================================================
# 1. Canonical 10-Type Tenant Taxonomy & Capability Matrix
# ==============================================================================

TENANT_CAPABILITY_PROFILES: dict[str, dict[str, Any]] = {
    "SHIPPER_COMMERCIAL": {
        "tenant_type": "SHIPPER_COMMERCIAL",
        "primary_identity": "Manufacturer / Importer / Exporter",
        "enabled_tabs": ["OVERVIEW", "OPERATIONS", "MULTIMODAL", "TENDERS", "PROCUREMENT", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["FLEET"],
        "shows_fleet_widgets": False,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": True,
        "can_bid_on_tenders": False,
        "can_issue_exemptions": False,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["ROAD", "SEA", "AIR"],
        "allowed_equipment_groups": ["TRUCK", "SEA_CONTAINER", "AIR_CARGO"],
        "platform_fee_pct": 3.5,
        "primary_cta": "+ New Shipment / RFQ",
    },
    "UN_NGO_HUMANITARIAN": {
        "tenant_type": "UN_NGO_HUMANITARIAN",
        "primary_identity": "UN Agency / INGO (0% fee)",
        "enabled_tabs": ["OVERVIEW", "TENDERS", "MULTIMODAL", "PROCUREMENT", "OPERATIONS", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["FLEET"],
        "shows_fleet_widgets": False,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": True,
        "can_bid_on_tenders": False,
        "can_issue_exemptions": True,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["ROAD", "SEA", "AIR"],
        "allowed_equipment_groups": ["TRUCK", "SEA_CONTAINER", "AIR_CARGO"],
        "platform_fee_pct": 0.0,
        "primary_cta": "+ Publish Tender / Manifest",
    },
    "CARRIER_FLEET": {
        "tenant_type": "CARRIER_FLEET",
        "primary_identity": "Trucking / Land Transport Company",
        "enabled_tabs": ["OVERVIEW", "FLEET", "USERS", "OPERATIONS", "TENDERS", "PROCUREMENT", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["MULTIMODAL"],
        "shows_fleet_widgets": True,
        "shows_multi_truck_dispatch": True,
        "can_publish_tenders": False,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": False,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["ROAD"],
        "allowed_equipment_groups": ["TRUCK"],
        "platform_fee_pct": 3.5,
        "primary_cta": "+ Register Truck / Bid",
    },
    "OWNER_OPERATOR": {
        "tenant_type": "OWNER_OPERATOR",
        "primary_identity": "Single-Truck Owner / Independent Driver",
        "enabled_tabs": ["OVERVIEW", "FLEET", "OPERATIONS", "TENDERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["USERS", "PROCUREMENT", "MULTIMODAL"],
        "shows_fleet_widgets": True,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": False,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": False,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["ROAD"],
        "allowed_equipment_groups": ["TRUCK"],
        "platform_fee_pct": 3.5,
        "primary_cta": "+ Find Load",
    },
    "SEA_CARRIER_LINE": {
        "tenant_type": "SEA_CARRIER_LINE",
        "primary_identity": "Ocean Shipping Line / NVOCC",
        "enabled_tabs": ["OVERVIEW", "MULTIMODAL", "OPERATIONS", "TENDERS", "PROCUREMENT", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["FLEET"],
        "shows_fleet_widgets": False,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": False,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": False,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["SEA"],
        "allowed_equipment_groups": ["SEA_CONTAINER"],
        "platform_fee_pct": 2.5,
        "primary_cta": "+ Publish Voyage / B/L",
    },
    "AIR_CARRIER_CARGO": {
        "tenant_type": "AIR_CARRIER_CARGO",
        "primary_identity": "Airline Cargo / GSA",
        "enabled_tabs": ["OVERVIEW", "MULTIMODAL", "OPERATIONS", "TENDERS", "PROCUREMENT", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["FLEET"],
        "shows_fleet_widgets": False,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": False,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": False,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["AIR"],
        "allowed_equipment_groups": ["AIR_CARGO"],
        "platform_fee_pct": 2.5,
        "primary_cta": "+ Publish Flight / e-AWB",
    },
    "CUSTOMS_BROKER": {
        "tenant_type": "CUSTOMS_BROKER",
        "primary_identity": "Licensed Customs Clearance Broker",
        "enabled_tabs": ["OVERVIEW", "MULTIMODAL", "OPERATIONS", "TENDERS", "PROCUREMENT", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["FLEET"],
        "shows_fleet_widgets": False,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": False,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": True,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["ROAD", "SEA", "AIR"],
        "allowed_equipment_groups": ["TRUCK", "SEA_CONTAINER", "AIR_CARGO"],
        "platform_fee_pct": 2.0,
        "primary_cta": "+ New Clearance File",
    },
    "FREIGHT_FORWARDER_3PL": {
        "tenant_type": "FREIGHT_FORWARDER_3PL",
        "primary_identity": "Dual Shipper+Carrier / 3PL / Broker",
        "enabled_tabs": ["OVERVIEW", "FLEET", "MULTIMODAL", "OPERATIONS", "TENDERS", "PROCUREMENT", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": [],
        "shows_fleet_widgets": True,
        "shows_multi_truck_dispatch": True,
        "can_publish_tenders": True,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": True,
        "can_switch_cross_type_filters": True,
        "allowed_modes": ["ROAD", "SEA", "AIR", "RAIL"],
        "allowed_equipment_groups": ["TRUCK", "SEA_CONTAINER", "AIR_CARGO"],
        "platform_fee_pct": 3.0,
        "primary_cta": "+ New Multimodal Job",
    },
    "WAREHOUSE_OPERATOR": {
        "tenant_type": "WAREHOUSE_OPERATOR",
        "primary_identity": "Bonded / Free-Zone Warehouse",
        "enabled_tabs": ["OVERVIEW", "OPERATIONS", "MULTIMODAL", "PROCUREMENT", "USERS", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": ["FLEET", "TENDERS"],
        "shows_fleet_widgets": False,
        "shows_multi_truck_dispatch": False,
        "can_publish_tenders": False,
        "can_bid_on_tenders": False,
        "can_issue_exemptions": False,
        "can_switch_cross_type_filters": False,
        "allowed_modes": ["ROAD"],
        "allowed_equipment_groups": ["TRUCK"],
        "platform_fee_pct": 2.0,
        "primary_cta": "+ Receive GRN / Stock",
    },
    "PLATFORM_SUPER_ADMIN": {
        "tenant_type": "PLATFORM_SUPER_ADMIN",
        "primary_identity": "Trucker OS Control Tower",
        "enabled_tabs": ["OVERVIEW", "FLEET", "USERS", "OPERATIONS", "MULTIMODAL", "TENDERS", "PROCUREMENT", "VAULT", "KYB", "CHAT", "BRANDING"],
        "hidden_tabs": [],
        "shows_fleet_widgets": True,
        "shows_multi_truck_dispatch": True,
        "can_publish_tenders": True,
        "can_bid_on_tenders": True,
        "can_issue_exemptions": True,
        "can_switch_cross_type_filters": True,
        "allowed_modes": ["ROAD", "SEA", "AIR", "RAIL"],
        "allowed_equipment_groups": ["TRUCK", "SEA_CONTAINER", "AIR_CARGO"],
        "platform_fee_pct": 0.0,
        "primary_cta": "Control Tower",
    },
}


def normalize_canonical_tenant_type(raw: str | None) -> str:
    key = (raw or "").strip().upper()
    mapping = {
        "SHIPPER": "SHIPPER_COMMERCIAL",
        "SHIPPER_ENTERPRISE": "SHIPPER_COMMERCIAL",
        "TRADER_WHOLESALER": "SHIPPER_COMMERCIAL",
        "NGO_HUMANITARIAN": "UN_NGO_HUMANITARIAN",
        "UN_NGO": "UN_NGO_HUMANITARIAN",
        "CARRIER": "CARRIER_FLEET",
        "FLEET": "CARRIER_FLEET",
        "TRUCKER": "OWNER_OPERATOR",
        "HYBRID": "FREIGHT_FORWARDER_3PL",
        "BROKER": "FREIGHT_FORWARDER_3PL",
        "FREIGHT_BROKER": "FREIGHT_FORWARDER_3PL",
        "WAREHOUSE_3PL": "WAREHOUSE_OPERATOR",
        "PLATFORM": "PLATFORM_SUPER_ADMIN",
        "PLATFORM_OPERATOR": "PLATFORM_SUPER_ADMIN",
    }
    resolved = mapping.get(key, key)
    return resolved if resolved in TENANT_CAPABILITY_PROFILES else "CARRIER_FLEET"


async def _resolve_actor_canonical_tenant_type(
    actor: VerifiedAccountingActor,
    session: AsyncSession,
) -> str:
    """Resolve caller's canonical Phase 12 tenant type from DB Tenant row (fallback to JWT role)."""
    if actor.is_super_admin or actor.role in ("SUPER_ADMIN", "PLATFORM_OPS"):
        return "PLATFORM_SUPER_ADMIN"
    tenant: Tenant | None = None
    if actor.tenant_id is not None:
        tenant = await session.scalar(select(Tenant).where(Tenant.id == actor.tenant_id))
    if tenant is None and actor.tenant_slug:
        tenant = await session.scalar(select(Tenant).where(Tenant.slug == actor.tenant_slug))
    if tenant is not None:
        raw_tt = tenant.canonical_tenant_type or (
            tenant.tenant_type.value if hasattr(tenant.tenant_type, "value") else str(tenant.tenant_type)
        )
        return normalize_canonical_tenant_type(raw_tt)
    role = (actor.role or "").strip().upper()
    if role in ("NGO_ADMIN", "NGO_LOGISTICS_OFFICER"):
        return "UN_NGO_HUMANITARIAN"
    if role in ("SHIPPER_ADMIN", "SHIPPER_MANAGER"):
        return "SHIPPER_COMMERCIAL"
    if role in ("WAREHOUSE_MANAGER", "WAREHOUSE_SUPERVISOR", "WAREHOUSE_SCANNER"):
        return "WAREHOUSE_OPERATOR"
    if role == "BROKER_AGENT":
        return "FREIGHT_FORWARDER_3PL"
    if role == "CUSTOMS_BROKER":
        return "CUSTOMS_BROKER"
    if role == "DRIVER":
        return "OWNER_OPERATOR"
    return "CARRIER_FLEET"


def _enforce_tender_category_scope(
    canonical_tenant_type: str,
    *,
    tender_issuer_type: str | None = None,
    is_un_ngo_zero_fee: bool = False,
) -> None:
    """Reject cross-tenant-type tender/rate-card access or mutations for non-admin single-type tenants."""
    if canonical_tenant_type in ("PLATFORM_SUPER_ADMIN", "FREIGHT_FORWARDER_3PL"):
        return
    issuer = (tender_issuer_type or "").strip().upper()
    if canonical_tenant_type == "UN_NGO_HUMANITARIAN":
        if issuer == "SHIPPER_COMPANY":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: UN_NGO_HUMANITARIAN tenant cannot access or mutate commercial SHIPPER_COMPANY tenders.",
            )
    elif canonical_tenant_type in ("SHIPPER_COMMERCIAL", "WAREHOUSE_OPERATOR"):
        if issuer == "UN_NGO":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: SHIPPER_COMMERCIAL tenant cannot access or mutate UN_NGO humanitarian tenders.",
            )
        if is_un_ngo_zero_fee:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: Only UN_NGO_HUMANITARIAN or PLATFORM_SUPER_ADMIN tenants may apply 0% UN/NGO zero-fee pricing.",
            )
    elif is_un_ngo_zero_fee:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Tenant type {canonical_tenant_type} cannot apply 0% UN/NGO zero-fee pricing.",
        )


def _enforce_modality_and_equipment_scope(
    canonical_tenant_type: str,
    *,
    equipment_units: list[EquipmentUnitInput] | None = None,
    pricing_lines: list[Any] | None = None,
    require_tender_publisher: bool = False,
) -> None:
    """Enforce universal pairwise (VS) modality, equipment-group, exemption, and publisher guards."""
    if canonical_tenant_type == "PLATFORM_SUPER_ADMIN":
        return
    profile = TENANT_CAPABILITY_PROFILES.get(
        canonical_tenant_type, TENANT_CAPABILITY_PROFILES["CARRIER_FLEET"]
    )
    if require_tender_publisher and not profile.get("can_publish_tenders", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Tenant type {canonical_tenant_type} cannot publish or mutate tender specifications.",
        )
    allowed_groups = set(profile.get("allowed_equipment_groups", []))
    if equipment_units:
        for unit in equipment_units:
            grp = (unit.group or "").strip().upper()
            if grp and grp not in allowed_groups:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        f"Forbidden: Equipment group '{grp}' is not permitted for tenant type "
                        f"'{canonical_tenant_type}' (allowed: {sorted(allowed_groups)})."
                    ),
                )
    if pricing_lines and not profile.get("can_issue_exemptions", False):
        for pl in pricing_lines:
            if (pl.category or "").strip().upper() == "EXEMPTION_FEE":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        f"Forbidden: Tenant type '{canonical_tenant_type}' cannot submit "
                        "EXEMPTION_FEE rate lines."
                    ),
                )


@router.get("/taxonomy")
async def get_tenant_taxonomy(
    tenant_type: str | None = Query(default=None),
    _actor: VerifiedAccountingActor = Depends(require_accounting_reader),
) -> dict[str, Any]:
    """Return all 10 canonical Phase 12 tenant capability profiles (or a single resolved profile)."""
    if tenant_type:
        canonical = normalize_canonical_tenant_type(tenant_type)
        return {"canonical_type": canonical, "profile": TENANT_CAPABILITY_PROFILES[canonical]}
    return {
        "count": len(TENANT_CAPABILITY_PROFILES),
        "profiles": list(TENANT_CAPABILITY_PROFILES.values()),
    }


# ==============================================================================
# 2. Global Air / Sea / Land Ports Engine (`global_ports_catalogue`)
# ==============================================================================


async def ensure_global_ports_seeded(session: AsyncSession) -> int:
    """Idempotently seed curated global & Yemen/GCC starter ports if table is empty."""
    count = (await session.scalar(select(func.count(GlobalPortCatalogue.id)))) or 0
    if count > 0:
        return int(count)
    for rec in GLOBAL_PORTS_STARTER_PACK:
        session.add(GlobalPortCatalogue(**rec, is_active=True))
    await session.commit()
    return len(GLOBAL_PORTS_STARTER_PACK)


def _serialize_port(row: GlobalPortCatalogue) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "code": row.code,
        "unlocode": row.unlocode,
        "iata_code": row.iata_code,
        "icao_code": row.icao_code,
        "name_en": row.name_en,
        "name_ar": row.name_ar,
        "country_iso2": row.country_iso2,
        "city": row.city,
        "mode": row.mode,
        "lat": float(row.lat),
        "lng": float(row.lng),
        "is_active": row.is_active,
    }


@router.get("/ports")
async def search_global_ports(
    q: str = Query(default="", max_length=120),
    mode: str | None = Query(default=None),
    country: str | None = Query(default=None, min_length=2, max_length=2),
    limit: int = Query(default=50, ge=1, le=200),
    _actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Fast searchable Global Air/Sea/Land Ports endpoint (`code`, `unlocode`, `iata`, `city`, Arabic/English name)."""
    await ensure_global_ports_seeded(session)

    stmt = select(GlobalPortCatalogue).where(GlobalPortCatalogue.is_active.is_(True))
    if mode and mode.strip().upper() != "ALL":
        clean_mode = mode.strip().upper()
        if clean_mode not in ("SEA", "AIR", "LAND_BORDER", "INLAND_CHECKPOINT"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid mode. Use SEA, AIR, LAND_BORDER, or INLAND_CHECKPOINT.",
            )
        stmt = stmt.where(GlobalPortCatalogue.mode == clean_mode)

    if country:
        stmt = stmt.where(GlobalPortCatalogue.country_iso2 == country.strip().upper())

    clean_q = q.strip()
    if clean_q:
        like_pat = f"%{clean_q}%"
        stmt = stmt.where(
            or_(
                GlobalPortCatalogue.code.ilike(like_pat),
                GlobalPortCatalogue.unlocode.ilike(like_pat),
                GlobalPortCatalogue.iata_code.ilike(like_pat),
                GlobalPortCatalogue.icao_code.ilike(like_pat),
                GlobalPortCatalogue.name_en.ilike(like_pat),
                GlobalPortCatalogue.name_ar.ilike(like_pat),
                GlobalPortCatalogue.city.ilike(like_pat),
                GlobalPortCatalogue.country_iso2.ilike(like_pat),
            )
        )

    stmt = stmt.order_by(GlobalPortCatalogue.country_iso2.asc(), GlobalPortCatalogue.code.asc()).limit(limit)
    rows = (await session.scalars(stmt)).all()
    return {
        "ports": [_serialize_port(r) for r in rows],
        "count": len(rows),
    }


# ==============================================================================
# 3. Multi-Unit Cargo Manifest (`FM-Sheet`) & Multi-Line Rate Card Engine
# ==============================================================================


class CargoLineInput(BaseModel):
    line_no: int = Field(default=1, ge=1)
    bl_or_awb: str | None = None
    shipment_no: str | None = None
    batch_no: str | None = None
    vendor_batch: str | None = None
    gen_batch: str | None = None
    sales_doc: str | None = None
    po_number: str | None = None
    delivery_no: str | None = None
    material_sku: str = Field(..., min_length=1, max_length=80)
    material_description: str = Field(..., min_length=1, max_length=240)
    uom: str = Field(default="CARTON", max_length=24)
    qty: float = Field(default=1.0, ge=0)
    pallets: float = Field(default=0.0, ge=0)
    cartons: float = Field(default=0.0, ge=0)
    cbm: float = Field(default=0.0, ge=0)
    gross_weight_kg: float = Field(default=0.0, ge=0)
    value_usd_cents: int = Field(default=0, ge=0)
    value_eur_cents: int = Field(default=0, ge=0)
    mfg_date: str | None = None
    sled_expiry_date: str | None = None
    gr_date: str | None = None
    warehouse: str | None = None
    zone: str | None = None
    bin: str | None = None
    quarantine_flag: bool = False
    quarantine_reason: str | None = None
    temp_excursion_flag: bool = False


class PricingLineInput(BaseModel):
    line_no: int = Field(default=1, ge=1)
    description: str = Field(..., min_length=1, max_length=240)
    category: str = Field(
        default="FREIGHT",
        pattern="^(FREIGHT|ORIGIN_CLEARANCE|EXEMPTION_FEE|RELEASE_ORDER|BORDER_CLEARANCE|INLAND_CLEARANCE|AUTHORITY_FEE|DISCOUNT)$",
    )
    location: str | None = None
    equipment_type: str | None = None
    rate_usd_cents: int
    quantity: float = Field(default=1.0, gt=0)
    total_usd_cents: int | None = None


class EquipmentUnitInput(BaseModel):
    equipment_code: str = Field(..., min_length=1, max_length=40)
    group: str = Field(default="TRUCK", pattern="^(TRUCK|SEA_CONTAINER|AIR_CARGO)$")
    quantity: int = Field(default=1, ge=1)
    notes: str | None = None


class Base64XlsxImportRequest(BaseModel):
    file_name: str = Field(default="upload.xlsx", max_length=200)
    content_base64: str = Field(..., min_length=16)
    shipment_id: uuid.UUID | None = None
    tender_id: str | None = None
    tenant_id: uuid.UUID | None = None


class SaveManifestAndRatesRequest(BaseModel):
    origin_port_code: str | None = Field(default=None, max_length=32)
    destination_port_code: str | None = Field(default=None, max_length=32)
    pricing_basis: str = Field(
        default="PER_CBM",
        pattern="^(PER_FEU_INDICATIVE|PER_CBM|LUMP_SUM_CHARTER|SPLIT_MULTI_AWARD)$",
    )
    cbm_per_feu_ratio: Decimal = Field(default=Decimal("49.200"), gt=Decimal("0"), le=Decimal("200"))
    conversion_ratio_locked: bool = False
    handover_point: str | None = Field(
        default=None,
        pattern="^(POST_CUSTOMS_ORIGIN|QUAYSIDE_TALLY_SIGNED|DOOR_DELIVERED)$",
    )
    war_risk_insurance_included: bool = False
    stevedoring_shunting_included: bool = False
    split_award_allowed: bool = False
    dual_envelope_enabled: bool = False
    charter_profile: dict[str, Any] = Field(default_factory=dict)
    equipment_units: list[EquipmentUnitInput] = Field(default_factory=list)
    cargo_lines: list[CargoLineInput] = Field(default_factory=list)
    pricing_lines: list[PricingLineInput] = Field(default_factory=list)
    manifest_header: dict[str, Any] = Field(default_factory=dict)
    is_un_ngo_zero_fee: bool = False
    tenant_id: uuid.UUID | None = None


def _compute_rate_summary(pricing_lines: list[dict[str, Any]], is_un_ngo_zero_fee: bool = False) -> dict[str, Any]:
    gross = 0
    discount = 0
    normalized: list[dict[str, Any]] = []
    for idx, line in enumerate(pricing_lines, start=1):
        rate = int(line["rate_usd_cents"])
        qty = float(line.get("quantity", 1.0))
        total = line.get("total_usd_cents")
        if total is None:
            total = int((Decimal(rate) * Decimal(str(qty))).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        else:
            total = int(total)
        cat = str(line.get("category", "FREIGHT")).upper()
        if cat == "DISCOUNT" or total < 0:
            discount += abs(total)
        else:
            gross += total
        normalized.append({**line, "line_no": idx, "total_usd_cents": total})
    net = max(0, gross - discount)
    fee_bps = 0 if is_un_ngo_zero_fee else 350
    fee_cents = int((Decimal(net) * Decimal(fee_bps) / Decimal(10_000)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return {
        "pricing_lines": normalized,
        "gross_usd_cents": gross,
        "discount_usd_cents": discount,
        "net_landed_cost_usd_cents": net,
        "platform_fee_bps": fee_bps,
        "platform_fee_usd_cents": fee_cents,
        "escrow_deposit_usd_cents": net + fee_cents,
        "escrow_1010_segregated": True,
    }


@router.post("/import/freight-manifest")
async def import_freight_manifest_xlsx(
    file: UploadFile = File(...),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
) -> dict[str, Any]:
    """Import `.xlsx` Freight Manifest (`FM-Sheet` layout) into validated JSON `cargo_lines`."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    raw = await file.read()
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="File exceeds 15 MB limit.")
    try:
        parsed = parse_freight_manifest_xlsx(raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "tenant_id": str(scoped_tid) if scoped_tid else None,
        "file_name": file.filename,
        "sha256_digest": hashlib.sha256(raw).hexdigest(),
        "file_size_bytes": len(raw),
        **parsed,
    }


@router.post("/import/freight-manifest-b64")
async def import_freight_manifest_b64(
    body: Base64XlsxImportRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
) -> dict[str, Any]:
    """Import base64-encoded `.xlsx` Freight Manifest into validated JSON `cargo_lines`."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    max_b64_len = ((15 * 1024 * 1024) * 4) // 3 + 4
    if len(body.content_base64 or "") > max_b64_len:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Base64 payload exceeds 15 MB decoded limit.",
        )
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
        if len(raw) > 15 * 1024 * 1024:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="File exceeds 15 MB limit.")
        parsed = parse_freight_manifest_xlsx(raw)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "tenant_id": str(scoped_tid) if scoped_tid else None,
        "file_name": body.file_name,
        "sha256_digest": hashlib.sha256(raw).hexdigest(),
        "file_size_bytes": len(raw),
        **parsed,
    }


@router.post("/import/rate-card")
async def import_rate_card_xlsx(
    file: UploadFile = File(...),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
) -> dict[str, Any]:
    """Import `.xlsx` Rate Card (`Price List_COTO OS26009` layout) into validated JSON `pricing_lines`."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    raw = await file.read()
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="File exceeds 15 MB limit.")
    try:
        parsed = parse_rate_card_xlsx(raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "tenant_id": str(scoped_tid) if scoped_tid else None,
        "file_name": file.filename,
        "sha256_digest": hashlib.sha256(raw).hexdigest(),
        "file_size_bytes": len(raw),
        **parsed,
    }


@router.post("/import/rate-card-b64")
async def import_rate_card_b64(
    body: Base64XlsxImportRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
) -> dict[str, Any]:
    """Import base64-encoded `.xlsx` Rate Card into validated JSON `pricing_lines`."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    max_b64_len = ((15 * 1024 * 1024) * 4) // 3 + 4
    if len(body.content_base64 or "") > max_b64_len:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Base64 payload exceeds 15 MB decoded limit.",
        )
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
        if len(raw) > 15 * 1024 * 1024:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="File exceeds 15 MB limit.")
        parsed = parse_rate_card_xlsx(raw)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "tenant_id": str(scoped_tid) if scoped_tid else None,
        "file_name": body.file_name,
        "sha256_digest": hashlib.sha256(raw).hexdigest(),
        "file_size_bytes": len(raw),
        **parsed,
    }


@router.put("/shipments/{shipment_id}/manifest-and-rates")
async def save_shipment_manifest_and_rates(
    shipment_id: uuid.UUID,
    body: SaveManifestAndRatesRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Persist multi-unit equipment, global ports, cargo_lines & pricing_lines onto a Shipment."""
    shipment = await session.scalar(select(Shipment).where(Shipment.id == shipment_id))
    if shipment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shipment not found.")
    enforce_tenant_scope(actor, shipment.shipper_tenant_id)
    actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    _enforce_tender_category_scope(
        actor_canonical_type,
        is_un_ngo_zero_fee=body.is_un_ngo_zero_fee,
    )
    _enforce_modality_and_equipment_scope(
        actor_canonical_type,
        equipment_units=body.equipment_units,
        pricing_lines=body.pricing_lines,
    )

    if (
        shipment.conversion_ratio_locked
        and Decimal(str(shipment.cbm_per_feu_ratio)) != Decimal(str(body.cbm_per_feu_ratio))
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Conversion ratio is locked at {shipment.cbm_per_feu_ratio} CBM/FEU "
                "and cannot be substituted without Maker-Checker amendment."
            ),
        )

    rate_summary = _compute_rate_summary(
        [pl.model_dump() for pl in body.pricing_lines],
        is_un_ngo_zero_fee=body.is_un_ngo_zero_fee,
    )
    shipment.origin_port_code = body.origin_port_code
    shipment.destination_port_code = body.destination_port_code
    shipment.pricing_basis = body.pricing_basis
    shipment.cbm_per_feu_ratio = body.cbm_per_feu_ratio
    shipment.conversion_ratio_locked = body.conversion_ratio_locked or shipment.conversion_ratio_locked
    shipment.handover_point = body.handover_point
    shipment.war_risk_insurance_included = body.war_risk_insurance_included
    shipment.stevedoring_shunting_included = body.stevedoring_shunting_included
    shipment.split_award_allowed = body.split_award_allowed
    shipment.charter_profile_json = body.charter_profile
    shipment.equipment_units_json = [u.model_dump() for u in body.equipment_units]
    shipment.cargo_lines_json = [c.model_dump() for c in body.cargo_lines]
    shipment.pricing_lines_json = rate_summary["pricing_lines"]
    shipment.freight_manifest_meta_json = body.manifest_header
    await session.commit()

    total_cbm = round(sum(float(c.cbm) for c in body.cargo_lines), 3)
    ratio_f = float(shipment.cbm_per_feu_ratio)
    quarantined_count = sum(1 for c in body.cargo_lines if c.quarantine_flag or c.temp_excursion_flag)

    return {
        "shipment_id": str(shipment.id),
        "origin_port_code": shipment.origin_port_code,
        "destination_port_code": shipment.destination_port_code,
        "pricing_basis": shipment.pricing_basis,
        "cbm_per_feu_ratio": ratio_f,
        "conversion_ratio_locked": shipment.conversion_ratio_locked,
        "indicative_feus": round(total_cbm / ratio_f, 2) if total_cbm > 0 and ratio_f > 0 else 0.0,
        "handover_point": shipment.handover_point,
        "war_risk_insurance_included": shipment.war_risk_insurance_included,
        "stevedoring_shunting_included": shipment.stevedoring_shunting_included,
        "split_award_allowed": shipment.split_award_allowed,
        "cargo_lines_count": len(shipment.cargo_lines_json),
        "quarantined_lots_count": quarantined_count,
        "pricing_lines_count": len(shipment.pricing_lines_json),
        "rate_summary": {k: v for k, v in rate_summary.items() if k != "pricing_lines"},
    }


@router.put("/tenders/{tender_id}/manifest-and-rates")
async def save_tender_manifest_and_rates(
    tender_id: str,
    body: SaveManifestAndRatesRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Persist multi-unit equipment, global ports, charter pricing lock, cargo_lines & pricing_lines onto a Tender."""
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    if tender.tenant_id:
        try:
            tender_tid = uuid.UUID(str(tender.tenant_id))
        except ValueError as exc:
            if not actor.is_super_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Invalid tender tenant identifier.",
                ) from exc
            tender_tid = None
        if tender_tid is not None:
            enforce_tenant_scope(actor, tender_tid)
    actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    _enforce_tender_category_scope(
        actor_canonical_type,
        tender_issuer_type=tender.issuer_type,
        is_un_ngo_zero_fee=body.is_un_ngo_zero_fee,
    )
    _enforce_modality_and_equipment_scope(
        actor_canonical_type,
        equipment_units=body.equipment_units,
        pricing_lines=body.pricing_lines,
        require_tender_publisher=True,
    )

    if (
        tender.conversion_ratio_locked
        and Decimal(str(tender.cbm_per_feu_ratio)) != Decimal(str(body.cbm_per_feu_ratio))
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Tender conversion ratio is locked at {tender.cbm_per_feu_ratio} CBM/FEU; "
                "bidders/editors cannot substitute an unapproved conversion rate."
            ),
        )

    is_zero = body.is_un_ngo_zero_fee or (tender.issuer_type == "UN_NGO")
    rate_summary = _compute_rate_summary(
        [pl.model_dump() for pl in body.pricing_lines],
        is_un_ngo_zero_fee=is_zero,
    )
    tender.origin_port_code = body.origin_port_code
    tender.destination_port_code = body.destination_port_code
    tender.pricing_basis = body.pricing_basis
    tender.cbm_per_feu_ratio = body.cbm_per_feu_ratio
    tender.conversion_ratio_locked = body.conversion_ratio_locked or tender.conversion_ratio_locked
    tender.handover_point = body.handover_point
    tender.war_risk_insurance_included = body.war_risk_insurance_included
    tender.stevedoring_shunting_included = body.stevedoring_shunting_included
    tender.split_award_allowed = body.split_award_allowed
    tender.dual_envelope_enabled = body.dual_envelope_enabled
    tender.charter_profile_json = body.charter_profile
    tender.equipment_units_json = [u.model_dump() for u in body.equipment_units]
    tender.cargo_lines_json = [c.model_dump() for c in body.cargo_lines]
    tender.pricing_lines_json = rate_summary["pricing_lines"]
    await session.commit()

    total_cbm = round(sum(float(c.cbm) for c in body.cargo_lines), 3)
    ratio_f = float(tender.cbm_per_feu_ratio)
    quarantined_count = sum(1 for c in body.cargo_lines if c.quarantine_flag or c.temp_excursion_flag)

    return {
        "tender_id": tender.id,
        "origin_port_code": tender.origin_port_code,
        "destination_port_code": tender.destination_port_code,
        "pricing_basis": tender.pricing_basis,
        "cbm_per_feu_ratio": ratio_f,
        "conversion_ratio_locked": tender.conversion_ratio_locked,
        "indicative_feus": round(total_cbm / ratio_f, 2) if total_cbm > 0 and ratio_f > 0 else 0.0,
        "handover_point": tender.handover_point,
        "war_risk_insurance_included": tender.war_risk_insurance_included,
        "stevedoring_shunting_included": tender.stevedoring_shunting_included,
        "split_award_allowed": tender.split_award_allowed,
        "dual_envelope_enabled": tender.dual_envelope_enabled,
        "cargo_lines_count": len(tender.cargo_lines_json),
        "quarantined_lots_count": quarantined_count,
        "pricing_lines_count": len(tender.pricing_lines_json),
        "rate_summary": {k: v for k, v in rate_summary.items() if k != "pricing_lines"},
    }


# ==============================================================================
# 4. Tender Document Publishing & Bidder Download Audit
# ==============================================================================


class PublishTenderDocumentRequest(BaseModel):
    doc_type: str = Field(
        ...,
        pattern=(
            "^(RFP_ITB_PACK|RFP_PACK|BOQ_RATE_TEMPLATE|BOQ|FREIGHT_MANIFEST|"
            "COO|COA_COC_BATCH|COPP|PRE_ADVICE_CHARTER|PORT_OUTTURN_TALLY|"
            "TECH_SPEC|EXEMPTION_CERT|ADDENDUM|AWARD_NOTICE)$"
        ),
    )
    title: str = Field(..., min_length=2, max_length=200)
    file_url: str = Field(..., min_length=3, max_length=512)
    file_size_bytes: int = Field(default=0, ge=0)
    sha256_digest: str | None = Field(default=None, min_length=16, max_length=64)
    is_public_to_bidders: bool = True
    coto_ref: str | None = Field(default=None, max_length=64)
    po_ref: str | None = Field(default=None, max_length=64)
    so_ref: str | None = Field(default=None, max_length=64)
    bl_or_awb_ref: str | None = Field(default=None, max_length=64)
    envelope_type: str = Field(default="PUBLIC_PACK", pattern="^(PUBLIC_PACK|TECHNICAL|FINANCIAL)$")
    tenant_id: uuid.UUID | None = None


class RecordDocumentDownloadRequest(BaseModel):
    bidder_name: str | None = Field(default=None, max_length=160)
    bidder_tenant_slug: str | None = Field(default=None, max_length=80)
    client_ip: str | None = Field(default=None, max_length=64)


async def _resolve_local_user_id(session: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return await session.scalar(select(User.id).where(User.id == user_id))


@router.post("/tenders/{tender_id}/documents", status_code=status.HTTP_201_CREATED)
async def publish_phase12_tender_document(
    tender_id: str,
    body: PublishTenderDocumentRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Publish a versioned Tender Document Pack attachment with SHA-256 digest & size."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    if tender.tenant_id:
        try:
            tender_tid = uuid.UUID(str(tender.tenant_id))
        except ValueError as exc:
            if not actor.is_super_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Invalid tender tenant identifier.",
                ) from exc
            tender_tid = None
        if tender_tid is not None:
            enforce_tenant_scope(actor, tender_tid)
    actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    _enforce_tender_category_scope(
        actor_canonical_type,
        tender_issuer_type=tender.issuer_type,
    )
    _enforce_modality_and_equipment_scope(
        actor_canonical_type,
        require_tender_publisher=True,
    )

    existing_ver = (
        await session.scalar(
            select(func.max(TenderDocument.version_no)).where(
                TenderDocument.tender_id == tender.id,
                TenderDocument.doc_type == body.doc_type,
            )
        )
    ) or 0
    now = datetime.now(timezone.utc)
    digest = (
        body.sha256_digest.strip().lower()
        if body.sha256_digest
        else hashlib.sha256(
            f"{tender.id}:{body.doc_type}:{int(existing_ver) + 1}:{body.file_url}:{body.file_size_bytes}".encode("utf-8")
        ).hexdigest()
    )
    local_uid = await _resolve_local_user_id(session, actor.user_id)
    doc = TenderDocument(
        tender_id=tender.id,
        tenant_id=scoped_tid,
        tenant_slug=tender.tenant_slug or actor.tenant_slug,
        doc_type=body.doc_type,
        title=body.title.strip(),
        file_url=body.file_url.strip(),
        file_size_bytes=body.file_size_bytes,
        sha256_digest=digest,
        version_no=int(existing_ver) + 1,
        is_public_to_bidders=body.is_public_to_bidders,
        published_at=now,
        download_count=0,
        coto_ref=body.coto_ref.strip().upper() if body.coto_ref else None,
        po_ref=body.po_ref.strip().upper() if body.po_ref else None,
        so_ref=body.so_ref.strip().upper() if body.so_ref else None,
        bl_or_awb_ref=body.bl_or_awb_ref.strip().upper() if body.bl_or_awb_ref else None,
        envelope_type=body.envelope_type,
        uploaded_by_user_id=local_uid,
    )
    session.add(doc)
    await session.commit()
    return {
        "document": {
            "id": str(doc.id),
            "tender_id": doc.tender_id,
            "doc_type": doc.doc_type,
            "title": doc.title,
            "file_url": doc.file_url,
            "file_size_bytes": doc.file_size_bytes,
            "sha256_digest": doc.sha256_digest,
            "version_no": doc.version_no,
            "is_public_to_bidders": doc.is_public_to_bidders,
            "published_at": doc.published_at.isoformat() if doc.published_at else None,
            "download_count": doc.download_count,
            "coto_ref": doc.coto_ref,
            "po_ref": doc.po_ref,
            "so_ref": doc.so_ref,
            "bl_or_awb_ref": doc.bl_or_awb_ref,
            "envelope_type": doc.envelope_type,
        }
    }


@router.get("/tenders/{tender_id}/documents")
async def list_phase12_tender_documents(
    tender_id: str,
    coto_ref: str | None = Query(default=None, max_length=64),
    po_ref: str | None = Query(default=None, max_length=64),
    envelope_type: str | None = Query(default=None, max_length=24),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List published tender documents grouped by COTO/PO/SO/BL-AWB with version, SHA-256, size & download audit."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is not None:
        actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
        _enforce_tender_category_scope(
            actor_canonical_type,
            tender_issuer_type=tender.issuer_type,
        )
    stmt = (
        select(TenderDocument)
        .where(TenderDocument.tender_id == tender_id)
        .order_by(TenderDocument.created_at.asc())
    )
    if scoped_tid is not None:
        stmt = stmt.where(
            (TenderDocument.tenant_id == scoped_tid) | (TenderDocument.is_public_to_bidders.is_(True))
        )
    if coto_ref:
        stmt = stmt.where(TenderDocument.coto_ref == coto_ref.strip().upper())
    if po_ref:
        stmt = stmt.where(TenderDocument.po_ref == po_ref.strip().upper())
    if envelope_type:
        stmt = stmt.where(TenderDocument.envelope_type == envelope_type.strip().upper())
    docs = (await session.scalars(stmt)).all()
    doc_ids = [d.id for d in docs]
    downloads_by_doc: dict[uuid.UUID, list[dict[str, Any]]] = {}
    if doc_ids:
        dl_rows = (
            await session.scalars(
                select(TenderDocumentDownload)
                .where(TenderDocumentDownload.document_id.in_(doc_ids))
                .order_by(TenderDocumentDownload.downloaded_at.desc())
                .limit(200)
            )
        ).all()
        for dl in dl_rows:
            downloads_by_doc.setdefault(dl.document_id, []).append(
                {
                    "id": str(dl.id),
                    "bidder_name": dl.bidder_name,
                    "bidder_tenant_slug": dl.bidder_tenant_slug,
                    "downloaded_at": dl.downloaded_at.isoformat() if dl.downloaded_at else None,
                }
            )

    return {
        "documents": [
            {
                "id": str(d.id),
                "tender_id": d.tender_id,
                "doc_type": d.doc_type,
                "title": d.title,
                "file_url": d.file_url,
                "file_size_bytes": d.file_size_bytes,
                "sha256_digest": d.sha256_digest,
                "version_no": d.version_no,
                "is_public_to_bidders": d.is_public_to_bidders,
                "published_at": (d.published_at or d.created_at).isoformat() if (d.published_at or d.created_at) else None,
                "download_count": d.download_count,
                "coto_ref": d.coto_ref,
                "po_ref": d.po_ref,
                "so_ref": d.so_ref,
                "bl_or_awb_ref": d.bl_or_awb_ref,
                "envelope_type": d.envelope_type,
                "recent_downloads": downloads_by_doc.get(d.id, [])[:10],
            }
            for d in docs
        ],
        "count": len(docs),
    }


@router.post("/tenders/{tender_id}/documents/{document_id}/download")
async def record_tender_document_download(
    tender_id: str,
    document_id: uuid.UUID,
    body: RecordDocumentDownloadRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Record auditable bidder download of a published Tender Document."""
    doc = await session.scalar(
        select(TenderDocument).where(
            TenderDocument.id == document_id,
            TenderDocument.tender_id == tender_id,
        )
    )
    if doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender document not found.")
    if not doc.is_public_to_bidders and doc.tenant_id is not None:
        enforce_tenant_scope(actor, doc.tenant_id)

    local_uid = await _resolve_local_user_id(session, actor.user_id)
    ip_hash = hashlib.sha256(body.client_ip.encode("utf-8")).hexdigest() if body.client_ip else None
    dl = TenderDocumentDownload(
        document_id=doc.id,
        tender_id=doc.tender_id,
        tenant_id=actor.tenant_id,
        bidder_user_id=local_uid,
        bidder_name=(body.bidder_name or actor.email).strip()[:160],
        bidder_tenant_slug=(body.bidder_tenant_slug or actor.tenant_slug).strip()[:80],
        ip_hash=ip_hash,
    )
    doc.download_count = int(doc.download_count or 0) + 1
    session.add(dl)
    await session.commit()
    return {
        "document_id": str(doc.id),
        "download_id": str(dl.id),
        "download_count": doc.download_count,
        "sha256_digest": doc.sha256_digest,
        "file_url": doc.file_url,
        "downloaded_at": dl.downloaded_at.isoformat() if dl.downloaded_at else None,
    }
