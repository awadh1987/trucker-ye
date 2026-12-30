"""Primary PostgreSQL Platform & Per-Tenant Isolated DB Bridge Router (/api/v2/internal/pg/*).

Consumed by Next.js server components and `/api/v2/*` route handlers on `127.0.0.1:18040`
so PostgreSQL (`trucker_prod` + per-tenant `trucker_tenant_<slug>` + external custom PG servers)
is the primary live database for the entire Trucker OS platform.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import is_production_env
from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    JournalLineInput,
)
from apps.api_python.currency_and_accounting_v2 import MultiCurrencyFxService
from apps.api_python.models import (
    AccountingPeriod,
    CurrencyCode,
    DriverProfile,
    GlAccount,
    JournalEntry,
    JournalLine,
    LocaleCode,
    LogisticsHub,
    PartnerInquiry,
    PeriodStatus,
    ProcurementOrderRecord,
    ProcurementQuoteRecord,
    ProcurementRequisitionRecord,
    Shipment,
    ShipmentStatus,
    TenderBidDbRecord,
    TenderDbRecord,
    Tenant,
    TenantDbConfig,
    TenantType,
    Truck,
    TruckAvailabilityStatus,
    TruckType,
    User,
    UserRole,
    get_async_session,
)
from apps.api_python.tenant_db import (
    encrypt_dsn,
    get_isolated_tenant_sqlite_path,
    get_pg_tenant_db_name,
    get_tenant_async_session,
    mask_dsn,
    normalize_async_dsn,
    normalize_custom_domain,
    provision_isolated_postgres_db,
    sanitize_tenant_slug,
    tenant_db_router,
)

router = APIRouter(prefix="/api/v2/internal/pg", tags=["Internal PostgreSQL Platform Bridge"])


def _expected_internal_bridge_key() -> str:
    raw = (os.getenv("TRUCKER_INTERNAL_API_KEY") or "").strip()
    if not raw:
        if is_production_env():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Internal PG bridge misconfigured: TRUCKER_INTERNAL_API_KEY is required in production.",
            )
        raw = (
            (os.getenv("JWT_SECRET_KEY") or "").strip()
            or (os.getenv("DATABASE_URL") or "").strip()
            or "trucker-os-local-internal-v1"
        )
    return hashlib.sha256(f"trucker-os:internal-pg-bridge:v1:{raw}".encode("utf-8")).hexdigest()


def require_internal_bridge_key(
    x_trucker_internal_key: str | None = Header(default=None),
) -> None:
    expected = _expected_internal_bridge_key()
    if not x_trucker_internal_key or not hmac.compare_digest(x_trucker_internal_key.strip(), expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Internal bridge authentication required.",
        )

REAL_PLATFORM_SLUGS = {"org-0ad023"}
REAL_PLATFORM_EMAILS = {"admin@trucker-ye.online", "platform-ops@trucker-ye.online"}


def _verify_scrypt(password: str, stored_hash: str) -> bool:
    if not password or not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    _, salt, expected_hex = parts
    try:
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt.encode("utf-8"),
            n=16384,
            r=8,
            p=1,
            dklen=64,
        ).hex()
        return hmac.compare_digest(derived, expected_hex)
    except Exception:
        return False


_PG_LEGACY_CURRENCY_ENUM = {"USD", "SAR", "YER_ADEN", "YER_SANAA"}


def _pg_enum_currency(raw: str | None) -> CurrencyCode:
    if not raw:
        return CurrencyCode.USD
    v = raw.strip().upper().replace("-", "_").replace(" ", "_")
    if v in _PG_LEGACY_CURRENCY_ENUM:
        return CurrencyCode[v]
    return CurrencyCode.USD


def _enum_or(enum_cls: Any, raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    v = raw.strip().upper().replace("-", "_").replace(" ", "_")
    mapping = {
        "TRUCKER": "OWNER_OPERATOR",
        "FLEET": "CARRIER_FLEET",
        "CARRIER": "CARRIER_FLEET",
        "SHIPPER": "SHIPPER_ENTERPRISE",
        "HYBRID": "FREIGHT_BROKER",
        "BROKER": "FREIGHT_BROKER",
        "PLATFORM": "PLATFORM_OPERATOR",
        "WAREHOUSE_3PL": "WAREHOUSE_OPERATOR",
        "NGO": "NGO_HUMANITARIAN",
        "UN": "NGO_HUMANITARIAN",
        "HUMANITARIAN": "NGO_HUMANITARIAN",
        "NGO_HUMANITARIAN": "NGO_HUMANITARIAN",
        "NGO_ADMIN": "NGO_ADMIN",
        "NGO_LOGISTICS_OFFICER": "NGO_LOGISTICS_OFFICER",
        "CUSTOMS_BROKER": "CUSTOMS_BROKER",
        "CUSTOMS": "CUSTOMS_BROKER",
        "REEFER_53": "REEFER_CHILLED",
        "CURTAINSIDE": "CURTAINSIDER",
    }
    v = mapping.get(v, v)
    for m in enum_cls:
        if m.name.upper() == v or str(m.value).upper() == v:
            return m
    return default


def _parse_uuid(raw: str | None) -> uuid.UUID:
    if raw:
        try:
            return uuid.UUID(str(raw))
        except Exception:
            pass
    return uuid.uuid4()


def _serialize_db_config(cfg: TenantDbConfig) -> dict[str, Any]:
    return {
        "tenant_slug": cfg.tenant_slug,
        "tenant_id": cfg.tenant_id,
        "isolation_mode": cfg.isolation_mode,
        "db_engine": cfg.db_engine,
        "isolated_db_path": cfg.isolated_db_path,
        "external_dsn_configured": bool(cfg.encrypted_dsn),
        "external_dsn_masked": cfg.external_dsn_masked,
        "subdomain": cfg.subdomain,
        "custom_domain": cfg.custom_domain,
        "home_config_json": cfg.home_config_json or "{}",
        "last_health_status": cfg.last_health_status,
        "last_health_checked_at": cfg.last_health_checked_at,
        "last_health_latency_ms": cfg.last_health_latency_ms,
        "last_health_message": cfg.last_health_message,
        "is_test_data": bool(cfg.is_test_data),
    }


def _extract_kyb_state(tenant: Tenant) -> tuple[str, dict[str, Any]]:
    branding = tenant.branding_config if isinstance(tenant.branding_config, dict) else {}
    raw_dossier = branding.get("kyb_dossier") if isinstance(branding.get("kyb_dossier"), dict) else {}
    docs = raw_dossier.get("documents") if isinstance(raw_dossier.get("documents"), list) else []
    raw_status = str(raw_dossier.get("kyb_status") or "").strip().upper()
    valid_statuses = {
        "UNVERIFIED_DRAFT",
        "SUBMITTED_UNDER_REVIEW",
        "CHANGES_REQUESTED",
        "APPROVED",
        "REJECTED",
    }
    if raw_status in valid_statuses:
        status_val = raw_status
    else:
        status_val = "APPROVED" if bool(tenant.kyc_verified) else "UNVERIFIED_DRAFT"
    dossier = {
        "kyb_status": status_val,
        "submitted_at": raw_dossier.get("submitted_at"),
        "reviewed_at": raw_dossier.get("reviewed_at"),
        "reviewed_by": raw_dossier.get("reviewed_by"),
        "reviewer_note": raw_dossier.get("reviewer_note"),
        "documents": docs,
    }
    return status_val, dossier


@router.get("/health")
async def pg_health(session: AsyncSession = Depends(get_async_session)) -> dict[str, Any]:
    dialect = session.bind.dialect.name if session.bind is not None else "unknown"
    db_name = None
    postgis_ver = None
    if dialect == "postgresql":
        db_name = (await session.execute(text("SELECT current_database()"))).scalar()
        try:
            postgis_ver = (
                await session.execute(
                    text("SELECT extversion FROM pg_extension WHERE extname = 'postgis'")
                )
            ).scalar()
        except Exception:
            postgis_ver = None
    return {
        "ok": dialect == "postgresql",
        "engine": dialect,
        "database": db_name,
        "postgis_version": postgis_ver,
    }


@router.get("/snapshot", dependencies=[Depends(require_internal_bridge_key)])
async def pg_snapshot(
    include_test_data: bool = Query(default=True),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    t_stmt = select(Tenant).order_by(Tenant.created_at.asc())
    if not include_test_data:
        t_stmt = t_stmt.where(Tenant.is_test_data.is_(False))
    tenants = (await session.scalars(t_stmt)).all()

    u_stmt = select(User, Tenant).join(Tenant, Tenant.id == User.tenant_id).order_by(User.created_at.asc())
    if not include_test_data:
        u_stmt = u_stmt.where(User.is_test_data.is_(False))
    user_rows = (await session.execute(u_stmt)).all()

    dp_stmt = (
        select(DriverProfile, User, Tenant)
        .join(User, User.id == DriverProfile.user_id)
        .join(Tenant, Tenant.id == User.tenant_id)
        .order_by(DriverProfile.created_at.asc())
    )
    if not include_test_data:
        dp_stmt = dp_stmt.where(User.is_test_data.is_(False))
    dp_rows = (await session.execute(dp_stmt)).all()

    tr_stmt = (
        select(Truck, Tenant, User, DriverProfile)
        .join(Tenant, Tenant.id == Truck.carrier_tenant_id)
        .outerjoin(User, User.id == Truck.assigned_driver_id)
        .outerjoin(DriverProfile, DriverProfile.user_id == Truck.assigned_driver_id)
        .order_by(Truck.created_at.asc())
    )
    if not include_test_data:
        tr_stmt = tr_stmt.where(Truck.is_test_data.is_(False))
    tr_rows = (await session.execute(tr_stmt)).all()

    inquiries = (await session.scalars(select(PartnerInquiry).order_by(PartnerInquiry.created_at.desc()))).all()
    shp_stmt = (
        select(Shipment, Tenant)
        .join(Tenant, Tenant.id == Shipment.shipper_tenant_id)
        .order_by(Shipment.created_at.desc())
    )
    if not include_test_data:
        shp_stmt = shp_stmt.where(Shipment.is_test_data.is_(False))
    shp_rows = (await session.execute(shp_stmt)).all()
    hubs_by_id = {h.id: h for h in (await session.scalars(select(LogisticsHub))).all()}
    cfg_stmt = select(TenantDbConfig).order_by(TenantDbConfig.updated_at.desc())
    if not include_test_data:
        cfg_stmt = cfg_stmt.where(TenantDbConfig.is_test_data.is_(False))
    db_configs = (await session.scalars(cfg_stmt)).all()

    pr_stmt = select(ProcurementRequisitionRecord).order_by(ProcurementRequisitionRecord.created_at.desc())
    qt_stmt = select(ProcurementQuoteRecord).order_by(ProcurementQuoteRecord.created_at.desc())
    po_stmt = select(ProcurementOrderRecord).order_by(ProcurementOrderRecord.updated_at.desc())
    if not include_test_data:
        pr_stmt = pr_stmt.where(ProcurementRequisitionRecord.is_test_data.is_(False))
        qt_stmt = qt_stmt.where(ProcurementQuoteRecord.is_test_data.is_(False))
        po_stmt = po_stmt.where(ProcurementOrderRecord.is_test_data.is_(False))
    procurement_prs = (await session.scalars(pr_stmt)).all()
    procurement_quotes = (await session.scalars(qt_stmt)).all()
    procurement_orders = (await session.scalars(po_stmt)).all()

    td_stmt = select(TenderDbRecord).order_by(TenderDbRecord.created_at.desc())
    tb_stmt = select(TenderBidDbRecord).order_by(TenderBidDbRecord.created_at.desc())
    if not include_test_data:
        td_stmt = td_stmt.where(TenderDbRecord.is_test_data.is_(False))
        tb_stmt = tb_stmt.where(TenderBidDbRecord.is_test_data.is_(False))
    tender_rows = (await session.scalars(td_stmt)).all()
    tender_bid_rows = (await session.scalars(tb_stmt)).all()

    truck_by_driver: dict[uuid.UUID, Truck] = {}
    for tr, _, _, _ in tr_rows:
        if tr.assigned_driver_id:
            truck_by_driver[tr.assigned_driver_id] = tr

    return {
        "engine": session.bind.dialect.name if session.bind is not None else "postgresql",
        "tenants": [
            {
                "id": str(t.id),
                "slug": t.slug,
                "name_en": t.name_en,
                "name_ar": t.name_ar,
                "tenant_type": t.tenant_type.value if hasattr(t.tenant_type, "value") else str(t.tenant_type),
                "custom_subdomain": t.custom_subdomain,
                "commercial_registration_no": t.commercial_registration_no,
                "default_currency": t.default_currency.value if hasattr(t.default_currency, "value") else str(t.default_currency),
                "default_locale": t.default_locale.value if hasattr(t.default_locale, "value") else str(t.default_locale),
                "kyc_verified": bool(t.kyc_verified),
                "kyb_status": _extract_kyb_state(t)[0],
                "kyb_dossier": _extract_kyb_state(t)[1],
                "is_active": bool(t.is_active),
                "is_test_data": bool(t.is_test_data),
                "branding_config": json.dumps(t.branding_config or {}),
            }
            for t in tenants
        ],
        "users": [
            {
                "id": str(u.id),
                "tenant_id": str(u.tenant_id),
                "email": u.email,
                "phone_e164": u.phone_e164,
                "full_name_en": u.full_name_en,
                "full_name_ar": u.full_name_ar,
                "role": u.role.value if hasattr(u.role, "value") else str(u.role),
                "preferred_locale": u.preferred_locale.value if hasattr(u.preferred_locale, "value") else str(u.preferred_locale),
                "preferred_currency": u.preferred_currency.value if hasattr(u.preferred_currency, "value") else str(u.preferred_currency),
                "is_active": bool(u.is_active),
                "is_test_data": bool(u.is_test_data),
                "tenant_slug": t.slug,
                "tenant_name_en": t.name_en,
                "tenant_name_ar": t.name_ar,
                "tenant_type": t.tenant_type.value if hasattr(t.tenant_type, "value") else str(t.tenant_type),
                "tenant_kyc_verified": bool(t.kyc_verified),
                "broker_profile": u.broker_profile if isinstance(u.broker_profile, dict) else {},
            }
            for u, t in user_rows
        ],
        "drivers": [
            {
                "id": str(dp.id),
                "user_id": str(dp.user_id),
                "heavy_license_number": dp.heavy_license_number,
                "license_expiry_date": dp.license_expiry_date.isoformat() if dp.license_expiry_date else "",
                "gcc_border_permit_valid": bool(dp.gcc_border_permit_valid),
                "rating_avg": float(dp.rating_avg or 5.0),
                "completed_trips_count": int(dp.completed_trips_count or 0),
                "full_name_en": u.full_name_en,
                "full_name_ar": u.full_name_ar,
                "phone_e164": u.phone_e164,
                "tenant_slug": t.slug,
                "assigned_truck_id": str(truck_by_driver[u.id].id) if u.id in truck_by_driver else None,
                "assigned_truck_plate": truck_by_driver[u.id].plate_number if u.id in truck_by_driver else None,
                "truck_status": (
                    truck_by_driver[u.id].availability_status.value
                    if u.id in truck_by_driver and hasattr(truck_by_driver[u.id].availability_status, "value")
                    else None
                ),
            }
            for dp, u, t in dp_rows
        ],
        "trucks": [
            {
                "id": str(tr.id),
                "plate_number": tr.plate_number,
                "plate_country_iso2": tr.plate_country_iso2,
                "truck_type": tr.truck_type.value if hasattr(tr.truck_type, "value") else str(tr.truck_type),
                "make_model": tr.make_model,
                "payload_capacity_kg": int(tr.payload_capacity_kg),
                "has_reefer_unit": bool(tr.has_reefer_unit),
                "gcc_cross_border_approved": bool(tr.gcc_cross_border_approved),
                "availability_status": tr.availability_status.value if hasattr(tr.availability_status, "value") else str(tr.availability_status),
                "daily_rental_rate_cents": int(tr.daily_rental_rate_cents),
                "per_km_rate_cents": int(tr.per_km_rate_cents),
                "pricing_profile": tr.pricing_profile if isinstance(tr.pricing_profile, dict) else {},
                "current_latitude": float(tr.current_latitude) if tr.current_latitude is not None else None,
                "current_longitude": float(tr.current_longitude) if tr.current_longitude is not None else None,
                "last_gps_ping_at": tr.last_gps_ping_at.isoformat() if tr.last_gps_ping_at else None,
                "carrier_slug": t.slug,
                "carrier_name_en": t.name_en,
                "carrier_name_ar": t.name_ar,
                "carrier_kyb_status": _extract_kyb_state(t)[0],
                "carrier_kyc_verified": bool(t.kyc_verified),
                "driver_name_ar": u.full_name_ar if u else None,
                "driver_name_en": u.full_name_en if u else None,
                "driver_phone": u.phone_e164 if u else None,
                "license_number": dp.heavy_license_number if dp else None,
                "is_test_data": bool(tr.is_test_data),
            }
            for tr, t, u, dp in tr_rows
        ],
        "shipments": [
            {
                "id": str(sh.id),
                "reference_code": sh.reference_code,
                "title_en": sh.title_en,
                "title_ar": sh.title_ar,
                "commodity_category": sh.commodity_category,
                "required_truck_type": sh.required_truck_type.value
                if hasattr(sh.required_truck_type, "value")
                else str(sh.required_truck_type),
                "cargo_weight_kg": int(sh.cargo_weight_kg),
                "cargo_volume_cbm": float(sh.cargo_volume_cbm or 0),
                "weight_mt": float(sh.weight_mt) if sh.weight_mt is not None else round(float(sh.cargo_weight_kg) / 1000.0, 3),
                "pallet_count": int(sh.pallet_count) if sh.pallet_count is not None else None,
                "estimated_distance_km": float(sh.estimated_distance_km or 0),
                "status": sh.status.value if hasattr(sh.status, "value") else str(sh.status),
                "target_rate_cents": int(sh.target_rate_cents),
                "pricing_mode": sh.pricing_mode or "PER_LOAD",
                "unit_rate_cents": int(sh.unit_rate_cents or 0),
                "pricing_quantity": float(sh.pricing_quantity or 1),
                "pricing_profile": sh.pricing_profile if isinstance(sh.pricing_profile, dict) else {},
                "official_vouchers": sh.official_vouchers if isinstance(sh.official_vouchers, list) else [],
                "standby_logs": sh.standby_logs if isinstance(sh.standby_logs, list) else [],
                "proof_bundle": sh.proof_bundle if isinstance(sh.proof_bundle, dict) else {},
                "customs_clearance": sh.customs_clearance if isinstance(sh.customs_clearance, dict) else {},
                "origin_hub_code": hubs_by_id[sh.origin_hub_id].hub_code if sh.origin_hub_id in hubs_by_id else None,
                "destination_hub_code": hubs_by_id[sh.destination_hub_id].hub_code if sh.destination_hub_id in hubs_by_id else None,
                "origin_address_en": sh.origin_address_en,
                "origin_address_ar": sh.origin_address_ar,
                "destination_address_en": sh.destination_address_en,
                "destination_address_ar": sh.destination_address_ar,
                "requires_temperature_control": bool(sh.requires_temperature_control),
                "target_temp_celsius": float(sh.target_temp_celsius) if sh.target_temp_celsius is not None else None,
                "shipper_slug": st.slug,
                "shipper_name_en": st.name_en,
                "shipper_name_ar": st.name_ar,
                "is_test_data": bool(sh.is_test_data),
            }
            for sh, st in shp_rows
        ],
        "partnerInquiries": [
            {
                "id": str(pi.id),
                "reference_code": pi.reference_code,
                "company_name": pi.company_name,
                "contact_name": pi.contact_name,
                "email": pi.email,
                "phone": pi.phone,
                "partner_type": pi.partner_type,
                "monthly_loads_volume": pi.monthly_loads_volume,
                "notes": pi.notes,
                "status": pi.status,
                "created_at": pi.created_at.isoformat() if pi.created_at else "",
                "updated_at": pi.updated_at.isoformat() if pi.updated_at else "",
            }
            for pi in inquiries
        ],
        "tenantDbConfigs": [_serialize_db_config(c) for c in db_configs],
        "procurementRequisitions": [
            {
                "id": pr.id,
                "tenant_id": pr.tenant_id,
                "tenant_slug": pr.tenant_slug,
                "pr_number": pr.pr_number,
                "title": pr.title,
                "category": pr.category,
                "donor_or_cost_center": pr.donor_or_cost_center,
                "origin": pr.origin,
                "destination": pr.destination,
                "origin_hub_code": pr.origin_hub_code,
                "destination_hub_code": pr.destination_hub_code,
                "pallet_count": int(pr.pallet_count or 0),
                "weight_mt": float(pr.weight_mt or 0),
                "volume_cbm": float(pr.volume_cbm or 0),
                "pricing_mode": pr.pricing_mode,
                "estimated_budget_cents": int(pr.estimated_budget_cents or 0),
                "currency": pr.currency,
                "needed_by_date": pr.needed_by_date,
                "approval_stage": pr.approval_stage,
                "approver_notes": pr.approver_notes,
                "created_at": pr.created_at.isoformat() if pr.created_at else "",
                "updated_at": pr.updated_at.isoformat() if pr.updated_at else "",
            }
            for pr in procurement_prs
        ],
        "procurementQuotes": [
            {
                "id": qt.id,
                "pr_id": qt.pr_id,
                "tenant_slug": qt.tenant_slug,
                "vendor_name": qt.vendor_name,
                "vendor_tenant_slug": qt.vendor_tenant_slug,
                "vendor_role": qt.vendor_role,
                "quoted_amount_cents": int(qt.quoted_amount_cents or 0),
                "currency": qt.currency,
                "pricing_mode": qt.pricing_mode,
                "standby_24h_cents": int(qt.standby_24h_cents or 0),
                "transit_days": int(qt.transit_days or 0),
                "compliance_verified": bool(qt.compliance_verified),
                "status": qt.status,
                "notes": qt.notes,
                "created_at": qt.created_at.isoformat() if qt.created_at else "",
            }
            for qt in procurement_quotes
        ],
        "procurementOrders": [
            {
                "id": po.id,
                "tenant_id": po.tenant_id,
                "tenant_slug": po.tenant_slug,
                "po_number": po.po_number,
                "pr_id": po.pr_id,
                "quote_id": po.quote_id,
                "shipment_id": po.shipment_id,
                "customs_clearance_id": po.customs_clearance_id,
                "vendor_name": po.vendor_name,
                "vendor_tenant_slug": po.vendor_tenant_slug,
                "origin": po.origin,
                "destination": po.destination,
                "total_amount_cents": int(po.total_amount_cents or 0),
                "currency": po.currency,
                "supply_chain_stage": po.supply_chain_stage,
                "grn_reference": po.grn_reference,
                "received_pallets": int(po.received_pallets or 0),
                "received_mt": float(po.received_mt or 0),
                "proof_complete": bool(po.proof_complete),
                "sanad_total_cents": int(po.sanad_total_cents or 0),
                "created_at": po.created_at.isoformat() if po.created_at else "",
                "updated_at": po.updated_at.isoformat() if po.updated_at else "",
            }
            for po in procurement_orders
        ],
        "tenders": [
            {
                "id": td.id,
                "tender_number": td.tender_number,
                "tenant_id": td.tenant_id or "",
                "tenant_slug": td.tenant_slug,
                "issuer_type": td.issuer_type,
                "title": td.title,
                "tender_type": td.tender_type,
                "cluster_or_sector": td.cluster_or_sector,
                "donor_or_grant_ref": td.donor_or_grant_ref,
                "origin": td.origin,
                "destination": td.destination,
                "lots": td.lots if isinstance(td.lots, list) else [],
                "pricing_mode": td.pricing_mode,
                "currency": td.currency,
                "estimated_budget_cents": int(td.estimated_budget_cents or 0),
                "standby_24h_allowed": bool(td.standby_24h_allowed),
                "road_sanad_reimbursable": bool(td.road_sanad_reimbursable),
                "require_customs_clearance": bool(td.require_customs_clearance),
                "min_certified_trucks": int(td.min_certified_trucks or 0),
                "require_un_ngo_standards": bool(td.require_un_ngo_standards),
                "submission_deadline": td.submission_deadline,
                "status": td.status,
                "awarded_bid_ids": td.awarded_bid_ids if isinstance(td.awarded_bid_ids, list) else [],
                "linked_shipment_ids": td.linked_shipment_ids if isinstance(td.linked_shipment_ids, list) else [],
                "created_at": td.created_at.isoformat() if td.created_at else "",
                "updated_at": td.updated_at.isoformat() if td.updated_at else "",
            }
            for td in tender_rows
        ],
        "tenderBids": [
            {
                "id": tb.id,
                "tender_id": tb.tender_id,
                "bidder_tenant_id": tb.bidder_tenant_id or "",
                "bidder_tenant_slug": tb.bidder_tenant_slug,
                "bidder_name": tb.bidder_name,
                "bidder_user_id": tb.bidder_user_id,
                "lot_codes": tb.lot_codes if isinstance(tb.lot_codes, list) else [],
                "pricing_mode": tb.pricing_mode,
                "unit_rate_cents": int(tb.unit_rate_cents or 0),
                "total_bid_cents": int(tb.total_bid_cents or 0),
                "currency": tb.currency,
                "offered_trucks_count": int(tb.offered_trucks_count or 0),
                "assigned_truck_ids": tb.assigned_truck_ids if isinstance(tb.assigned_truck_ids, list) else [],
                "standby_24h_cents": int(tb.standby_24h_cents or 0),
                "transit_days": int(tb.transit_days or 1),
                "no_commingling_attested": bool(tb.no_commingling_attested),
                "deconfliction_ready": bool(tb.deconfliction_ready),
                "proposal_notes": tb.proposal_notes,
                "eligibility_snapshot": tb.eligibility_snapshot if isinstance(tb.eligibility_snapshot, dict) else {},
                "score_breakdown": tb.score_breakdown if isinstance(tb.score_breakdown, dict) else {},
                "status": tb.status,
                "created_at": tb.created_at.isoformat() if tb.created_at else "",
                "updated_at": tb.updated_at.isoformat() if tb.updated_at else "",
            }
            for tb in tender_bid_rows
        ],
    }


class VerifyAuthRequest(BaseModel):
    identifier: str
    password: str
    tenant_slug: str | None = None


class ResetPasswordRequest(BaseModel):
    user_id: str | None = None
    email: str | None = None
    password_hash: str
    tenant_slug: str | None = None


@router.post("/auth/reset-password", dependencies=[Depends(require_internal_bridge_key)])
async def pg_reset_user_password(
    body: ResetPasswordRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Persist a new scrypt password hash to central PG and any isolated tenant PG DB."""
    new_hash = (body.password_hash or "").strip()
    if not new_hash.startswith("scrypt$") or len(new_hash.split("$")) != 3:
        raise HTTPException(status_code=400, detail="Invalid scrypt password hash format.")
    ident_email = (body.email or "").strip().lower()
    user_uuid: uuid.UUID | None = None
    if body.user_id:
        try:
            user_uuid = uuid.UUID(str(body.user_id).strip())
        except ValueError:
            user_uuid = None
    if user_uuid is None and not ident_email:
        raise HTTPException(status_code=400, detail="user_id or email is required.")

    c_user: User | None = None
    if user_uuid is not None:
        c_user = await session.scalar(select(User).where(User.id == user_uuid))
    if c_user is None and ident_email:
        c_user = await session.scalar(select(User).where(func.lower(User.email) == ident_email))

    updated_central = False
    target_email = ident_email
    target_uid = user_uuid
    tenant_slug_hint = sanitize_tenant_slug(body.tenant_slug)
    if c_user is not None:
        c_user.password_hash = new_hash
        target_email = c_user.email.lower()
        target_uid = c_user.id
        updated_central = True
        if not tenant_slug_hint:
            t_row = await session.scalar(select(Tenant).where(Tenant.id == c_user.tenant_id))
            if t_row is not None:
                tenant_slug_hint = sanitize_tenant_slug(t_row.slug)
        await session.commit()

    updated_isolated = False
    if tenant_slug_hint:
        cfg = await session.scalar(
            select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == tenant_slug_hint)
        )
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=False)
            if factory is not None:
                async with factory() as t_sess:
                    t_user = None
                    if target_uid is not None:
                        t_user = await t_sess.scalar(select(User).where(User.id == target_uid))
                    if t_user is None and target_email:
                        t_user = await t_sess.scalar(
                            select(User).where(func.lower(User.email) == target_email)
                        )
                    if t_user is not None:
                        t_user.password_hash = new_hash
                        await t_sess.commit()
                        updated_isolated = True

    if not updated_central and not updated_isolated:
        raise HTTPException(status_code=404, detail="User not found in PostgreSQL.")

    return {
        "ok": True,
        "updated_central": updated_central,
        "updated_isolated": updated_isolated,
    }


@router.post("/auth/verify", dependencies=[Depends(require_internal_bridge_key)])
async def pg_verify_auth(
    body: VerifyAuthRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    ident = body.identifier.strip()
    compact = ident.replace(" ", "")
    scoped_slug = sanitize_tenant_slug(body.tenant_slug)

    # 1. Check tenant's isolated/external PostgreSQL DB first when scoped
    if scoped_slug:
        cfg = await session.scalar(
            select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == scoped_slug)
        )
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=False)
                if factory is not None:
                    async with factory() as t_sess:
                        t_user = await t_sess.scalar(
                            select(User).where(
                                or_(
                                    func.lower(User.email) == ident.lower(),
                                    User.phone_e164 == ident,
                                    func.replace(User.phone_e164, " ", "") == compact,
                                )
                            )
                        )
                        if t_user is not None:
                            if not t_user.is_active:
                                return {"found": True, "matched": False, "inactive": True, "source": "TENANT_ISOLATED_PG"}
                            return {
                                "found": True,
                                "matched": _verify_scrypt(body.password, t_user.password_hash),
                                "inactive": False,
                                "source": "TENANT_ISOLATED_PG",
                            }
            except Exception:
                pass

    # 2. Central PostgreSQL fallback
    c_user = await session.scalar(
        select(User).where(
            or_(
                func.lower(User.email) == ident.lower(),
                User.phone_e164 == ident,
                func.replace(User.phone_e164, " ", "") == compact,
            )
        )
    )
    if c_user is None:
        return {"found": False, "matched": False, "inactive": False, "source": "CENTRAL_PG"}
    if not c_user.is_active:
        return {"found": True, "matched": False, "inactive": True, "source": "CENTRAL_PG"}
    return {
        "found": True,
        "matched": _verify_scrypt(body.password, c_user.password_hash),
        "inactive": False,
        "source": "CENTRAL_PG",
    }


class RegisterTenantRequest(BaseModel):
    tenant_id: str | None = None
    tenant_slug: str
    company_name_en: str
    company_name_ar: str
    track: str = "SHIPPER"
    commercial_reg_id: str | None = None
    currency: str = "USD"
    locale: str = "ar"
    branding_config: dict[str, Any] = Field(default_factory=dict)
    user_id: str | None = None
    email: str
    phone: str
    password_hash: str
    full_name_en: str
    full_name_ar: str
    role: str = "SHIPPER_ADMIN"
    broker_profile: dict[str, Any] = Field(default_factory=dict)
    initial_truck: dict[str, Any] | None = None


async def _write_tenant_seed_to_isolated_db(
    cfg: TenantDbConfig,
    tenant_obj: Tenant,
    user_obj: User | None = None,
    driver_obj: DriverProfile | None = None,
    truck_obj: Truck | None = None,
) -> None:
    factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
    if factory is None:
        return
    async with factory() as t_sess:
        ex_t = await t_sess.scalar(select(Tenant).where(Tenant.slug == tenant_obj.slug))
        if ex_t is None:
            t_sess.add(
                Tenant(
                    id=tenant_obj.id,
                    slug=tenant_obj.slug,
                    name_en=tenant_obj.name_en,
                    name_ar=tenant_obj.name_ar,
                    tenant_type=tenant_obj.tenant_type,
                    custom_subdomain=tenant_obj.custom_subdomain,
                    commercial_registration_no=tenant_obj.commercial_registration_no,
                    default_currency=tenant_obj.default_currency,
                    default_locale=tenant_obj.default_locale,
                    kyc_verified=tenant_obj.kyc_verified,
                    is_active=tenant_obj.is_active,
                    is_test_data=False,
                    branding_config=tenant_obj.branding_config or {},
                )
            )
            await t_sess.flush()

        else:
            ex_t.name_en = tenant_obj.name_en
            ex_t.name_ar = tenant_obj.name_ar
            ex_t.kyc_verified = bool(tenant_obj.kyc_verified)
            if isinstance(tenant_obj.branding_config, dict):
                ex_t.branding_config = tenant_obj.branding_config

        if user_obj is not None:
            ex_u = await t_sess.scalar(
                select(User).where(
                    or_(User.id == user_obj.id, func.lower(User.email) == user_obj.email.lower())
                )
            )
            if ex_u is None:
                t_sess.add(
                    User(
                        id=user_obj.id,
                        tenant_id=ex_t.id if ex_t else tenant_obj.id,
                        email=user_obj.email,
                        phone_e164=user_obj.phone_e164,
                        password_hash=user_obj.password_hash,
                        full_name_en=user_obj.full_name_en,
                        full_name_ar=user_obj.full_name_ar,
                        role=user_obj.role,
                        preferred_locale=user_obj.preferred_locale,
                        preferred_currency=user_obj.preferred_currency,
                        is_active=user_obj.is_active,
                        is_test_data=False,
                        broker_profile=user_obj.broker_profile if isinstance(user_obj.broker_profile, dict) else {},
                    )
                )
                await t_sess.flush()
            else:
                ex_u.phone_e164 = user_obj.phone_e164
                if user_obj.password_hash:
                    ex_u.password_hash = user_obj.password_hash
                ex_u.full_name_en = user_obj.full_name_en
                ex_u.full_name_ar = user_obj.full_name_ar
                ex_u.role = user_obj.role
                ex_u.is_active = user_obj.is_active
                if isinstance(user_obj.broker_profile, dict):
                    ex_u.broker_profile = user_obj.broker_profile
                await t_sess.flush()

        if driver_obj is not None and user_obj is not None:
            ex_dp = await t_sess.scalar(select(DriverProfile).where(DriverProfile.user_id == user_obj.id))
            if ex_dp is None:
                t_sess.add(
                    DriverProfile(
                        id=driver_obj.id,
                        user_id=driver_obj.user_id,
                        national_id_number=driver_obj.national_id_number,
                        heavy_license_number=driver_obj.heavy_license_number,
                        license_expiry_date=driver_obj.license_expiry_date,
                        gcc_border_permit_valid=driver_obj.gcc_border_permit_valid,
                        rating_avg=driver_obj.rating_avg,
                        completed_trips_count=driver_obj.completed_trips_count,
                    )
                )
                await t_sess.flush()

        if truck_obj is not None:
            ex_tr = await t_sess.scalar(
                select(Truck).where(
                    or_(Truck.id == truck_obj.id, Truck.plate_number == truck_obj.plate_number)
                )
            )
            if ex_tr is None:
                t_sess.add(
                    Truck(
                        id=truck_obj.id,
                        carrier_tenant_id=ex_t.id if ex_t else tenant_obj.id,
                        assigned_driver_id=truck_obj.assigned_driver_id,
                        plate_number=truck_obj.plate_number,
                        plate_country_iso2=truck_obj.plate_country_iso2,
                        truck_type=truck_obj.truck_type,
                        make_model=truck_obj.make_model,
                        manufacture_year=truck_obj.manufacture_year,
                        payload_capacity_kg=truck_obj.payload_capacity_kg,
                        cargo_volume_cbm=truck_obj.cargo_volume_cbm,
                        has_reefer_unit=truck_obj.has_reefer_unit,
                        has_gps_tracker=truck_obj.has_gps_tracker,
                        gcc_cross_border_approved=truck_obj.gcc_cross_border_approved,
                        availability_status=truck_obj.availability_status,
                        is_public_listed=truck_obj.is_public_listed,
                        allow_direct_rental=truck_obj.allow_direct_rental,
                        daily_rental_rate_cents=truck_obj.daily_rental_rate_cents,
                        per_km_rate_cents=truck_obj.per_km_rate_cents,
                        pricing_profile=truck_obj.pricing_profile if isinstance(truck_obj.pricing_profile, dict) else {},
                        current_latitude=truck_obj.current_latitude,
                        current_longitude=truck_obj.current_longitude,
                        current_location=truck_obj.current_location,
                        is_test_data=False,
                    )
                )
            else:
                ex_tr.plate_number = truck_obj.plate_number
                ex_tr.truck_type = truck_obj.truck_type
                ex_tr.make_model = truck_obj.make_model
                ex_tr.payload_capacity_kg = truck_obj.payload_capacity_kg
                ex_tr.gcc_cross_border_approved = truck_obj.gcc_cross_border_approved
                ex_tr.has_reefer_unit = truck_obj.has_reefer_unit
                ex_tr.availability_status = truck_obj.availability_status
                ex_tr.is_public_listed = truck_obj.is_public_listed
                ex_tr.daily_rental_rate_cents = truck_obj.daily_rental_rate_cents
                ex_tr.per_km_rate_cents = truck_obj.per_km_rate_cents
                ex_tr.assigned_driver_id = truck_obj.assigned_driver_id
                if isinstance(truck_obj.pricing_profile, dict):
                    ex_tr.pricing_profile = truck_obj.pricing_profile
        await t_sess.commit()


@router.post("/register-tenant", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_internal_bridge_key)])
async def pg_register_tenant(
    body: RegisterTenantRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    safe_slug = sanitize_tenant_slug(body.tenant_slug)
    if not safe_slug:
        raise HTTPException(status_code=400, detail="Invalid tenant slug.")

    # Check collisions in central PostgreSQL
    if await session.scalar(select(Tenant.id).where(func.lower(Tenant.slug) == safe_slug)):
        raise HTTPException(status_code=409, detail="Tenant slug already exists.")
    if await session.scalar(select(User.id).where(func.lower(User.email) == body.email.strip().lower())):
        raise HTTPException(status_code=409, detail="Email already registered.")
    if await session.scalar(select(User.id).where(User.phone_e164 == body.phone.strip())):
        raise HTTPException(status_code=409, detail="Phone already registered.")

    tid = _parse_uuid(body.tenant_id)
    uid = _parse_uuid(body.user_id)
    tenant = Tenant(
        id=tid,
        slug=safe_slug,
        name_en=body.company_name_en.strip(),
        name_ar=body.company_name_ar.strip(),
        tenant_type=_enum_or(TenantType, body.track, TenantType.SHIPPER_ENTERPRISE),
        custom_subdomain=safe_slug,
        commercial_registration_no=body.commercial_reg_id,
        default_currency=_pg_enum_currency(body.currency),
        default_locale=_enum_or(LocaleCode, body.locale, LocaleCode.AR),
        kyc_verified=False,
        is_active=True,
        is_test_data=False,
        branding_config=body.branding_config or {},
    )
    user = User(
        id=uid,
        tenant_id=tid,
        email=body.email.strip().lower(),
        phone_e164=body.phone.strip(),
        password_hash=body.password_hash,
        full_name_en=body.full_name_en.strip(),
        full_name_ar=body.full_name_ar.strip(),
        role=_enum_or(UserRole, body.role, UserRole.SHIPPER_ADMIN),
        preferred_locale=_enum_or(LocaleCode, body.locale, LocaleCode.AR),
        preferred_currency=_pg_enum_currency(body.currency),
        is_active=True,
        is_test_data=False,
        broker_profile=body.broker_profile if isinstance(body.broker_profile, dict) else {},
    )
    session.add(tenant)
    await session.flush()
    session.add(user)
    await session.flush()

    driver_obj: DriverProfile | None = None
    truck_obj: Truck | None = None
    if body.initial_truck and str(body.initial_truck.get("plateNumber", "")).strip():
        tr_in = body.initial_truck
        plate = str(tr_in["plateNumber"]).strip().upper()
        lic = str(tr_in.get("licenseNumber") or f"PENDING-{plate}").strip().upper()
        driver_obj = DriverProfile(
            id=uuid.uuid4(),
            user_id=uid,
            national_id_number=f"NID-{lic}",
            heavy_license_number=lic,
            license_expiry_date=datetime.now(timezone.utc) + timedelta(days=730),
            gcc_border_permit_valid=bool(tr_in.get("gccCrossBorderApproved")),
            rating_avg=Decimal("5.00"),
            completed_trips_count=0,
        )
        lat = Decimal(str(tr_in.get("latitude", 15.3694)))
        lon = Decimal(str(tr_in.get("longitude", 44.1910)))
        ttype = _enum_or(TruckType, str(tr_in.get("truckType", "FLATBED_12M")), TruckType.FLATBED_12M)
        truck_obj = Truck(
            id=_parse_uuid(tr_in.get("truckId")),
            carrier_tenant_id=tid,
            assigned_driver_id=uid,
            plate_number=plate,
            plate_country_iso2=str(tr_in.get("plateCountryIso2", "YE"))[:2].upper(),
            truck_type=ttype,
            make_model=str(tr_in.get("makeModel", "Commercial Truck")).strip()[:120],
            manufacture_year=2024,
            payload_capacity_kg=max(1000, int(tr_in.get("payloadCapacityKg", 28000))),
            cargo_volume_cbm=Decimal("68.00"),
            has_reefer_unit=ttype in {TruckType.REEFER_CHILLED, TruckType.REEFER_FROZEN},
            has_gps_tracker=True,
            gcc_cross_border_approved=bool(tr_in.get("gccCrossBorderApproved")),
            availability_status=TruckAvailabilityStatus.AVAILABLE_NOW,
            is_public_listed=True,
            allow_direct_rental=True,
            daily_rental_rate_cents=max(0, int(tr_in.get("dailyRentalRateCents", 45000))),
            per_km_rate_cents=max(0, int(tr_in.get("perKmRateCents", 225))),
            pricing_profile=tr_in.get("pricingProfile") if isinstance(tr_in.get("pricingProfile"), dict) else (tr_in.get("pricing_profile") if isinstance(tr_in.get("pricing_profile"), dict) else {}),
            current_latitude=lat,
            current_longitude=lon,
            current_location=f"SRID=4326;POINT({lon} {lat})",
            is_test_data=False,
        )
        session.add(driver_obj)
        await session.flush()
        session.add(truck_obj)

    # Automatically provision an isolated PostgreSQL DB `trucker_tenant_<slug>` for every new real tenant!
    prov = await provision_isolated_postgres_db(safe_slug)
    now_iso = datetime.now(timezone.utc).isoformat()
    cfg = TenantDbConfig(
        tenant_slug=safe_slug,
        tenant_id=str(tid),
        isolation_mode="ISOLATED_LOCAL_DB",
        db_engine="postgresql",
        isolated_db_path=prov["db_name"],
        encrypted_dsn=prov["encrypted_dsn"],
        external_dsn_masked=prov["masked_dsn"],
        subdomain=safe_slug,
        custom_domain=None,
        home_config_json=json.dumps(
            {
                "enabled": True,
                "show_fleet_section": True,
                "show_loads_section": True,
                "show_rate_estimator": True,
                "show_escrow_metrics": True,
                "show_registration_cta": True,
                "show_demo_cta": True,
                "coordinate_precision_mode": "CITY_LEVEL",
            }
        ),
        last_health_status="HEALTHY",
        last_health_checked_at=now_iso,
        last_health_latency_ms=1,
        last_health_message=f"Isolated PostgreSQL DB '{prov['db_name']}' provisioned ({prov['tables_count']} tables, PostGIS={prov['postgis_available']}).",
        is_test_data=False,
    )
    session.add(cfg)
    await session.commit()

    await _write_tenant_seed_to_isolated_db(cfg, tenant, user, driver_obj, truck_obj)

    return {
        "tenant_id": str(tid),
        "user_id": str(uid),
        "truck_id": str(truck_obj.id) if truck_obj else None,
        "isolated_db_name": prov["db_name"],
        "db_config": _serialize_db_config(cfg),
    }


class UpsertTenantRequest(BaseModel):
    id: str | None = None
    slug: str
    name_en: str
    name_ar: str
    tenant_type: str = "HYBRID"
    subdomain: str | None = None
    custom_domain: str | None = None
    commercial_reg_id: str | None = None
    kyc_verified: bool = True
    is_active: bool = True
    branding_config: dict[str, Any] = Field(default_factory=dict)
    isolation_mode: str = "ISOLATED_LOCAL_DB"
    db_engine: str = "postgresql"
    external_dsn: str | None = None
    home_config: dict[str, Any] | None = None


@router.post("/tenants/upsert", dependencies=[Depends(require_internal_bridge_key)])
async def pg_upsert_tenant(
    body: UpsertTenantRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    safe_slug = sanitize_tenant_slug(body.slug)
    if not safe_slug:
        raise HTTPException(status_code=400, detail="Invalid tenant slug.")

    tenant = await session.scalar(select(Tenant).where(func.lower(Tenant.slug) == safe_slug))
    sub_val = sanitize_tenant_slug(body.subdomain) or safe_slug
    custom_dom = normalize_custom_domain(body.custom_domain) if body.custom_domain else None

    if tenant is None:
        tenant = Tenant(
            id=_parse_uuid(body.id),
            slug=safe_slug,
            name_en=body.name_en.strip(),
            name_ar=body.name_ar.strip(),
            tenant_type=_enum_or(TenantType, body.tenant_type, TenantType.FREIGHT_BROKER),
            custom_subdomain=sub_val,
            commercial_registration_no=body.commercial_reg_id,
            default_currency=CurrencyCode.USD,
            default_locale=LocaleCode.AR,
            kyc_verified=body.kyc_verified,
            is_active=body.is_active,
            is_test_data=False,
            branding_config=body.branding_config or {},
        )
        session.add(tenant)
        await session.flush()
    else:
        tenant.name_en = body.name_en.strip()
        tenant.name_ar = body.name_ar.strip()
        tenant.tenant_type = _enum_or(TenantType, body.tenant_type, tenant.tenant_type)
        tenant.custom_subdomain = sub_val
        if body.commercial_reg_id:
            tenant.commercial_registration_no = body.commercial_reg_id
        tenant.kyc_verified = body.kyc_verified
        tenant.is_active = body.is_active
        if body.branding_config:
            tenant.branding_config = {**(tenant.branding_config or {}), **body.branding_config}

    cfg = await session.scalar(select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug))
    mode = body.isolation_mode.upper() if body.isolation_mode else "ISOLATED_LOCAL_DB"
    eng = body.db_engine.lower() if body.db_engine else "postgresql"

    enc_dsn = cfg.encrypted_dsn if cfg else None
    masked = cfg.external_dsn_masked if cfg else None
    iso_path = cfg.isolated_db_path if cfg else None
    health_status = cfg.last_health_status if cfg else "UNCHECKED"
    health_msg = cfg.last_health_message if cfg else None
    now_iso = datetime.now(timezone.utc).isoformat()

    if mode == "EXTERNAL_CUSTOM_SERVER_DB" and body.external_dsn:
        eng_name, norm = normalize_async_dsn(body.external_dsn)
        eng = eng_name
        enc_dsn = encrypt_dsn(norm)
        masked = mask_dsn(norm)
    elif mode == "ISOLATED_LOCAL_DB" and eng == "postgresql":
        prov = await provision_isolated_postgres_db(safe_slug)
        iso_path = prov["db_name"]
        enc_dsn = prov["encrypted_dsn"]
        masked = prov["masked_dsn"]
        health_status = "HEALTHY"
        health_msg = f"Isolated PostgreSQL DB '{prov['db_name']}' ready ({prov['tables_count']} tables)."
    elif mode == "ISOLATED_LOCAL_DB" and eng == "sqlite":
        iso_path = str(get_isolated_tenant_sqlite_path(safe_slug))

    if cfg is None:
        cfg = TenantDbConfig(
            tenant_slug=safe_slug,
            tenant_id=str(tenant.id),
            isolation_mode=mode,
            db_engine=eng,
            isolated_db_path=iso_path,
            encrypted_dsn=enc_dsn,
            external_dsn_masked=masked,
            subdomain=sub_val,
            custom_domain=custom_dom,
            home_config_json=json.dumps(body.home_config or {"enabled": True, "coordinate_precision_mode": "CITY_LEVEL"}),
            last_health_status=health_status,
            last_health_checked_at=now_iso if health_status == "HEALTHY" else None,
            last_health_message=health_msg,
            is_test_data=bool(tenant.is_test_data),
        )
        session.add(cfg)
    else:
        cfg.isolation_mode = mode
        cfg.db_engine = eng
        cfg.isolated_db_path = iso_path
        cfg.encrypted_dsn = enc_dsn
        cfg.external_dsn_masked = masked
        cfg.subdomain = sub_val
        if body.custom_domain is not None:
            cfg.custom_domain = custom_dom
        if body.home_config is not None:
            cfg.home_config_json = json.dumps(body.home_config)
        cfg.last_health_status = health_status
        cfg.last_health_message = health_msg

    await session.commit()
    await tenant_db_router.dispose_tenant(safe_slug)

    if cfg.isolation_mode == "ISOLATED_LOCAL_DB" and cfg.db_engine == "postgresql":
        await _write_tenant_seed_to_isolated_db(cfg, tenant)

    return {"tenant_id": str(tenant.id), "db_config": _serialize_db_config(cfg)}


class UpdateTenantConfigRequest(BaseModel):
    subdomain: str | None = None
    custom_domain: str | None = None
    isolation_mode: str | None = None
    db_engine: str | None = None
    external_dsn: str | None = None
    clear_external_dsn: bool = False
    home_config: dict[str, Any] | None = None
    branding: dict[str, Any] | None = None


@router.post("/tenants/{slug}/config", dependencies=[Depends(require_internal_bridge_key)])
async def pg_update_tenant_config(
    slug: str,
    body: UpdateTenantConfigRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    safe_slug = sanitize_tenant_slug(slug)
    if not safe_slug:
        raise HTTPException(status_code=400, detail="Invalid tenant slug.")
    tenant = await session.scalar(select(Tenant).where(func.lower(Tenant.slug) == safe_slug))
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found in PostgreSQL.")

    cfg = await session.scalar(select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug))
    if cfg is None:
        cfg = TenantDbConfig(
            tenant_slug=safe_slug,
            tenant_id=str(tenant.id),
            isolation_mode="ISOLATED_LOCAL_DB",
            db_engine="postgresql",
            subdomain=safe_slug,
            home_config_json="{}",
            is_test_data=bool(tenant.is_test_data),
        )
        session.add(cfg)

    if body.subdomain is not None:
        clean_sub = sanitize_tenant_slug(body.subdomain.replace(".trucker-ye.online", "")) or safe_slug
        cfg.subdomain = clean_sub
        tenant.custom_subdomain = clean_sub

    if body.custom_domain is not None:
        if body.custom_domain.strip() == "":
            cfg.custom_domain = None
        else:
            norm_dom = normalize_custom_domain(body.custom_domain)
            if not norm_dom:
                raise HTTPException(status_code=400, detail="INVALID_CUSTOM_DOMAIN")
            clash = await session.scalar(
                select(TenantDbConfig.tenant_slug).where(
                    func.lower(TenantDbConfig.custom_domain) == norm_dom,
                    func.lower(TenantDbConfig.tenant_slug) != safe_slug,
                )
            )
            if clash:
                raise HTTPException(status_code=409, detail="CUSTOM_DOMAIN_ALREADY_ASSIGNED")
            cfg.custom_domain = norm_dom

    if body.isolation_mode:
        cfg.isolation_mode = body.isolation_mode.upper()
    if body.db_engine:
        cfg.db_engine = body.db_engine.lower()

    if body.clear_external_dsn:
        cfg.encrypted_dsn = None
        cfg.external_dsn_masked = None
    elif body.external_dsn and body.external_dsn.strip():
        try:
            eng_name, norm_dsn = normalize_async_dsn(body.external_dsn)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"INVALID_EXTERNAL_DSN:{exc}") from exc
        cfg.db_engine = eng_name
        cfg.encrypted_dsn = encrypt_dsn(norm_dsn)
        cfg.external_dsn_masked = mask_dsn(norm_dsn)

    if body.home_config is not None:
        cfg.home_config_json = json.dumps(body.home_config)

    if body.branding is not None and isinstance(body.branding, dict):
        merged = {**(tenant.branding_config or {})}
        for k in ("primary_color", "accent_color", "surface_color", "logo_initials", "logo_url", "banner_url", "tagline_en", "tagline_ar"):
            if k in body.branding and body.branding[k] is not None:
                merged[k] = str(body.branding[k]).strip()
        tenant.branding_config = merged

    if cfg.isolation_mode == "ISOLATED_LOCAL_DB" and cfg.db_engine == "postgresql":
        prov = await provision_isolated_postgres_db(safe_slug)
        cfg.isolated_db_path = prov["db_name"]
        cfg.encrypted_dsn = prov["encrypted_dsn"]
        cfg.external_dsn_masked = prov["masked_dsn"]
        cfg.last_health_status = "HEALTHY"
        cfg.last_health_checked_at = datetime.now(timezone.utc).isoformat()
        cfg.last_health_message = f"Isolated PostgreSQL DB '{prov['db_name']}' active ({prov['tables_count']} tables, PostGIS={prov['postgis_available']})."

    await session.commit()
    await tenant_db_router.dispose_tenant(safe_slug)

    if cfg.isolation_mode == "ISOLATED_LOCAL_DB" and cfg.db_engine == "postgresql":
        await _write_tenant_seed_to_isolated_db(cfg, tenant)

    return {
        "tenant_slug": safe_slug,
        "branding": tenant.branding_config or {},
        "db_config": _serialize_db_config(cfg),
    }


@router.get("/tenants/{slug}/data", dependencies=[Depends(require_internal_bridge_key)])
async def pg_get_tenant_isolated_data(
    slug: str,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    safe_slug = sanitize_tenant_slug(slug)
    if not safe_slug:
        raise HTTPException(status_code=400, detail="Invalid tenant slug.")

    cfg = await session.scalar(select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug))
    source = "SHARED_FALLBACK"
    target_session = session
    close_after = False

    if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
        try:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=False)
            if factory is not None:
                target_session = factory()
                close_after = True
                source = cfg.isolation_mode
        except Exception:
            if cfg.isolation_mode == "EXTERNAL_CUSTOM_SERVER_DB":
                return {
                    "source": "EXTERNAL_CUSTOM_SERVER_DB",
                    "db_engine": cfg.db_engine,
                    "health_status": "UNREACHABLE",
                    "trucks": [],
                    "users_count": 0,
                }

    try:
        tr_stmt = (
            select(Truck, Tenant, User, DriverProfile)
            .join(Tenant, Tenant.id == Truck.carrier_tenant_id)
            .outerjoin(User, User.id == Truck.assigned_driver_id)
            .outerjoin(DriverProfile, DriverProfile.user_id == Truck.assigned_driver_id)
            .where(func.lower(Tenant.slug) == safe_slug)
        )
        tr_rows = (await target_session.execute(tr_stmt)).all()
        u_count = (
            await target_session.execute(
                select(func.count(User.id))
                .join(Tenant, Tenant.id == User.tenant_id)
                .where(func.lower(Tenant.slug) == safe_slug)
            )
        ).scalar() or 0

        trucks = [
            {
                "id": str(tr.id),
                "plate_number": tr.plate_number,
                "truck_type": tr.truck_type.value if hasattr(tr.truck_type, "value") else str(tr.truck_type),
                "make_model": tr.make_model,
                "payload_capacity_kg": int(tr.payload_capacity_kg),
                "has_reefer_unit": bool(tr.has_reefer_unit),
                "gcc_cross_border_approved": bool(tr.gcc_cross_border_approved),
                "availability_status": tr.availability_status.value if hasattr(tr.availability_status, "value") else str(tr.availability_status),
                "is_public_listed": bool(tr.is_public_listed),
                "daily_rental_rate_cents": int(tr.daily_rental_rate_cents),
                "per_km_rate_cents": int(tr.per_km_rate_cents),
                "pricing_profile": tr.pricing_profile if isinstance(tr.pricing_profile, dict) else {},
                "current_latitude": float(tr.current_latitude) if tr.current_latitude is not None else 15.3694,
                "current_longitude": float(tr.current_longitude) if tr.current_longitude is not None else 44.1910,
                "carrier_slug": t.slug,
                "carrier_name_en": t.name_en,
                "carrier_name_ar": t.name_ar,
                "carrier_kyb_status": _extract_kyb_state(t)[0],
                "carrier_kyc_verified": bool(t.kyc_verified),
                "driver_name_ar": u.full_name_ar if u else None,
                "driver_name_en": u.full_name_en if u else None,
                "license_number": dp.heavy_license_number if dp else None,
            }
            for tr, t, u, dp in tr_rows
        ]

        # Tenant-scoped shipments from isolated DB
        isolated_tenant = await target_session.scalar(
            select(Tenant).where(func.lower(Tenant.slug) == safe_slug)
        )
        shipments_out: list[dict[str, Any]] = []
        if isolated_tenant is not None:
            sh_rows = (
                await target_session.scalars(
                    select(Shipment).where(
                        or_(
                            Shipment.shipper_tenant_id == isolated_tenant.id,
                            Shipment.assigned_carrier_tenant_id == isolated_tenant.id,
                        )
                    )
                )
            ).all()
            shipments_out = [
                {
                    "id": str(sh.id),
                    "reference_code": sh.reference_code,
                    "title_en": sh.title_en,
                    "title_ar": sh.title_ar,
                    "status": sh.status.value if hasattr(sh.status, "value") else str(sh.status),
                    "origin_address_en": sh.origin_address_en,
                    "origin_address_ar": sh.origin_address_ar,
                    "destination_address_en": sh.destination_address_en,
                    "destination_address_ar": sh.destination_address_ar,
                    "cargo_weight_kg": int(sh.cargo_weight_kg or 0),
                    "target_rate_cents": int(sh.target_rate_cents or 0),
                    "proof_bundle": sh.proof_bundle if isinstance(sh.proof_bundle, dict) else None,
                    "official_vouchers": sh.official_vouchers if isinstance(sh.official_vouchers, list) else None,
                }
                for sh in sh_rows
            ]

        # Tenant-scoped client portal requests stored in PartnerInquiry inside isolated DB
        client_requests_out: list[dict[str, Any]] = []
        try:
            inq_rows = (
                await target_session.scalars(
                    select(PartnerInquiry)
                    .where(PartnerInquiry.partner_type == f"CLIENT_PORTAL:{safe_slug}")
                    .order_by(PartnerInquiry.created_at.desc())
                    .limit(100)
                )
            ).all()
            client_requests_out = [
                {
                    "id": str(inq.id),
                    "reference_code": inq.reference_code,
                    "client_company": inq.company_name,
                    "client_name": inq.contact_name,
                    "email": inq.email,
                    "phone": inq.phone,
                    "volume": inq.monthly_loads_volume,
                    "notes": inq.notes,
                    "status": inq.status,
                    "created_at": inq.created_at.isoformat() if inq.created_at else None,
                }
                for inq in inq_rows
            ]
        except Exception:
            client_requests_out = []

        # Tenant-scoped users & drivers from isolated DB
        users_out: list[dict[str, Any]] = []
        try:
            u_stmt = (
                select(User, DriverProfile)
                .join(Tenant, Tenant.id == User.tenant_id)
                .outerjoin(DriverProfile, DriverProfile.user_id == User.id)
                .where(func.lower(Tenant.slug) == safe_slug)
                .order_by(User.created_at.asc())
            )
            u_rows = (await target_session.execute(u_stmt)).all()
            plate_by_driver: dict[str, str] = {}
            for tr, _, _, _ in tr_rows:
                if tr.assigned_driver_id:
                    plate_by_driver[str(tr.assigned_driver_id)] = tr.plate_number
            users_out = [
                {
                    "id": str(u.id),
                    "email": u.email,
                    "phone": u.phone_e164,
                    "full_name_en": u.full_name_en,
                    "full_name_ar": u.full_name_ar,
                    "role": u.role.value if hasattr(u.role, "value") else str(u.role),
                    "is_active": bool(u.is_active),
                    "license_number": dp.heavy_license_number if dp else None,
                    "assigned_truck_plate": plate_by_driver.get(str(u.id)),
                }
                for u, dp in u_rows
            ]
        except Exception:
            users_out = []

        kyb_status_val = "UNVERIFIED_DRAFT"
        kyb_dossier_val: dict[str, Any] = {"kyb_status": "UNVERIFIED_DRAFT", "documents": []}
        kyc_verified_val = False
        central_t = await session.scalar(select(Tenant).where(func.lower(Tenant.slug) == safe_slug))
        if central_t is not None:
            kyb_status_val, kyb_dossier_val = _extract_kyb_state(central_t)
            kyc_verified_val = bool(central_t.kyc_verified)

        return {
            "source": source,
            "db_engine": cfg.db_engine if cfg else "postgresql",
            "db_name": cfg.isolated_db_path if cfg else None,
            "health_status": cfg.last_health_status if cfg else "HEALTHY",
            "kyc_verified": kyc_verified_val,
            "kyb_status": kyb_status_val,
            "kyb_dossier": kyb_dossier_val,
            "trucks": trucks,
            "shipments": shipments_out,
            "client_requests": client_requests_out,
            "users": users_out,
            "users_count": int(u_count),
        }
    finally:
        if close_after:
            await target_session.close()


class WriteEntityRequest(BaseModel):
    kind: str  # "user" | "truck"
    payload: dict[str, Any]


@router.post("/tenants/{slug}/write-entity", dependencies=[Depends(require_internal_bridge_key)])
async def pg_write_tenant_entity(
    slug: str,
    body: WriteEntityRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Persist a real user/sub-user or truck into both the tenant's isolated PostgreSQL DB and central index."""
    safe_slug = sanitize_tenant_slug(slug)
    if not safe_slug:
        raise HTTPException(status_code=400, detail="Invalid tenant slug.")
    tenant = await session.scalar(select(Tenant).where(func.lower(Tenant.slug) == safe_slug))
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found.")
    cfg = await session.scalar(select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug))

    p = body.payload
    if body.kind == "user":
        user_id_raw = p.get("id")
        email = str(p.get("email", "")).strip().lower()
        phone = str(p.get("phone", "")).strip()
        user: User | None = None
        if user_id_raw:
            try:
                user = await session.scalar(
                    select(User).where(User.id == _parse_uuid(str(user_id_raw)), User.tenant_id == tenant.id)
                )
            except Exception:
                user = None
        if user is None and email:
            user = await session.scalar(select(User).where(func.lower(User.email) == email))
        if user is None:
            if not email or not phone:
                raise HTTPException(status_code=400, detail="email and phone are required.")
            user = User(
                id=_parse_uuid(p.get("id")),
                tenant_id=tenant.id,
                email=email,
                phone_e164=phone,
                password_hash=str(p.get("password_hash") or ""),
                full_name_en=str(p.get("full_name_en") or email.split("@")[0]),
                full_name_ar=str(p.get("full_name_ar") or p.get("full_name_en") or email.split("@")[0]),
                role=_enum_or(UserRole, p.get("role"), UserRole.DISPATCHER),
                preferred_locale=_enum_or(LocaleCode, p.get("locale"), LocaleCode.AR),
                preferred_currency=_pg_enum_currency(p.get("currency")),
                is_active=bool(p.get("is_active", True)),
                is_test_data=False,
                broker_profile=p.get("broker_profile") if isinstance(p.get("broker_profile"), dict) else {},
            )
            session.add(user)
            await session.flush()
        else:
            if user.tenant_id != tenant.id:
                raise HTTPException(status_code=403, detail="User belongs to another tenant.")
            if p.get("full_name_en"):
                user.full_name_en = str(p["full_name_en"]).strip()
            if p.get("full_name_ar"):
                user.full_name_ar = str(p["full_name_ar"]).strip()
            if phone:
                user.phone_e164 = phone
            if p.get("role"):
                user.role = _enum_or(UserRole, p.get("role"), user.role)
            if "is_active" in p and p.get("is_active") is not None:
                user.is_active = bool(p["is_active"])
            if p.get("password_hash"):
                user.password_hash = str(p["password_hash"])
            if isinstance(p.get("broker_profile"), dict):
                user.broker_profile = p["broker_profile"]

        assigned_truck_obj: Truck | None = None
        assigned_plate = str(p.get("assigned_truck_plate") or "").strip().upper()
        assigned_truck_id = p.get("assigned_truck_id")
        if assigned_plate or assigned_truck_id:
            if assigned_truck_id:
                try:
                    assigned_truck_obj = await session.scalar(
                        select(Truck).where(
                            Truck.id == _parse_uuid(str(assigned_truck_id)),
                            Truck.carrier_tenant_id == tenant.id,
                        )
                    )
                except Exception:
                    assigned_truck_obj = None
            if assigned_truck_obj is None and assigned_plate:
                assigned_truck_obj = await session.scalar(
                    select(Truck).where(
                        Truck.plate_number == assigned_plate,
                        Truck.carrier_tenant_id == tenant.id,
                    )
                )
            if assigned_truck_obj is not None:
                assigned_truck_obj.assigned_driver_id = user.id

        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(
                cfg, tenant, user_obj=user, truck_obj=assigned_truck_obj
            )
        return {"ok": True, "kind": "user", "id": str(user.id)}

    if body.kind == "truck":
        tenant_type_key = str(getattr(tenant.tenant_type, "value", tenant.tenant_type) or "").upper()
        fleet_allowed_types = {
            "CARRIER",
            "CARRIER_FLEET",
            "OWNER_OPERATOR",
            "TRUCKER",
            "HYBRID",
            "BROKER",
            "FREIGHT_FORWARDER_3PL",
            "PLATFORM_SUPER_ADMIN",
        }
        if tenant_type_key not in fleet_allowed_types:
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "TENANT_TYPE_FLEET_FORBIDDEN",
                    "message_en": f"Fleet truck registration is not permitted for tenant type {tenant_type_key}.",
                    "message_ar": f"تسجيل الشاحنات غير متاح لفئة المؤسسة {tenant_type_key}.",
                },
            )
        plate = str(p.get("plate", "")).strip().upper()
        if not plate:
            raise HTTPException(status_code=400, detail="plate is required.")
        truck = await session.scalar(select(Truck).where(Truck.plate_number == plate))
        lat = Decimal(str(p.get("latitude", 15.3694)))
        lon = Decimal(str(p.get("longitude", 44.1910)))
        ttype = _enum_or(TruckType, str(p.get("type", "FLATBED_12M")), TruckType.FLATBED_12M)
        if truck is None:
            branding_dict = tenant.branding_config if isinstance(tenant.branding_config, dict) else {}
            tier_code = str(branding_dict.get("subscription_tier_code") or "STARTER_FREE").strip().upper()
            if tier_code in {"FREE", "STARTER_FREE", "FREE_SHIPPER"}:
                existing_active_count = (
                    await session.execute(
                        select(func.count(Truck.id)).where(
                            Truck.carrier_tenant_id == tenant.id,
                            Truck.availability_status != TruckAvailabilityStatus.NOT_AVAILABLE,
                        )
                    )
                ).scalar() or 0
                if int(existing_active_count) >= 1:
                    raise HTTPException(
                        status_code=402,
                        detail={
                            "code": "FREE_PLAN_TRUCK_LIMIT_REACHED",
                            "message_en": "Free tier includes 1 active truck. Upgrade to Fleet Pro to add truck #2+.",
                            "message_ar": "الباقة المجانية تشمل شاحنة نشطة واحدة فقط. يرجى الترقية إلى باقة الأساطيل لإضافة الشاحنة 2 فأكثر.",
                            "active_trucks_count": int(existing_active_count),
                            "max_active_trucks": 1,
                            "tier_code": tier_code,
                        },
                    )
            truck = Truck(
                id=_parse_uuid(p.get("id")),
                carrier_tenant_id=tenant.id,
                plate_number=plate,
                plate_country_iso2=str(p.get("plate_country_iso2", "YE"))[:2].upper(),
                truck_type=ttype,
                make_model=str(p.get("model", "Commercial Truck")).strip()[:120],
                manufacture_year=2024,
                payload_capacity_kg=max(1000, int(p.get("payload_kg", 28000))),
                cargo_volume_cbm=Decimal("68.00"),
                has_reefer_unit=ttype in {TruckType.REEFER_CHILLED, TruckType.REEFER_FROZEN},
                has_gps_tracker=True,
                gcc_cross_border_approved=bool(p.get("gcc_approved", False)),
                availability_status=_enum_or(
                    TruckAvailabilityStatus, p.get("status"), TruckAvailabilityStatus.AVAILABLE_NOW
                ),
                is_public_listed=bool(p.get("is_public_listed", True)),
                allow_direct_rental=True,
                daily_rental_rate_cents=max(0, int(p.get("daily_rental_rate_cents", 45000))),
                per_km_rate_cents=max(0, int(p.get("per_km_rate_cents", 225))),
                pricing_profile=p.get("pricing_profile") if isinstance(p.get("pricing_profile"), dict) else {},
                current_latitude=lat,
                current_longitude=lon,
                current_location=f"SRID=4326;POINT({lon} {lat})",
                is_test_data=False,
            )
            session.add(truck)
        else:
            if truck.carrier_tenant_id != tenant.id:
                raise HTTPException(status_code=403, detail="Truck belongs to another tenant.")
            truck.make_model = str(p.get("model", truck.make_model)).strip()[:120]
            truck.truck_type = ttype
            truck.availability_status = _enum_or(
                TruckAvailabilityStatus, p.get("status"), truck.availability_status
            )
            truck.daily_rental_rate_cents = max(
                0, int(p.get("daily_rental_rate_cents", truck.daily_rental_rate_cents))
            )
            if "per_km_rate_cents" in p and p.get("per_km_rate_cents") is not None:
                truck.per_km_rate_cents = max(0, int(p.get("per_km_rate_cents", truck.per_km_rate_cents)))
            if isinstance(p.get("pricing_profile"), dict):
                truck.pricing_profile = p["pricing_profile"]
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant, truck_obj=truck)
        return {"ok": True, "kind": "truck", "id": str(truck.id)}

    if body.kind == "shipment":
        ref_code = str(p.get("reference_code") or p.get("ref") or "").strip().upper()
        if not ref_code:
            raise HTTPException(status_code=400, detail="reference_code is required.")
        existing_sh = await session.scalar(select(Shipment).where(Shipment.reference_code == ref_code))

        origin_code = str(p.get("origin_hub_code") or "YE-HOD").strip().upper()
        dest_code = str(p.get("destination_hub_code") or "YE-SAH").strip().upper()
        origin_hub = await session.scalar(select(LogisticsHub).where(LogisticsHub.hub_code == origin_code))
        dest_hub = await session.scalar(select(LogisticsHub).where(LogisticsHub.hub_code == dest_code))
        if origin_hub is None or dest_hub is None:
            fallback_hubs = (await session.scalars(select(LogisticsHub).limit(2))).all()
            if not fallback_hubs:
                raise HTTPException(status_code=500, detail="No logistics hubs available in PostgreSQL.")
            origin_hub = origin_hub or fallback_hubs[0]
            dest_hub = dest_hub or fallback_hubs[-1]

        now = datetime.now(timezone.utc)
        ttype = _enum_or(TruckType, str(p.get("required_truck_type", "FLATBED_12M")), TruckType.FLATBED_12M)
        weight_kg = max(1, int(p.get("cargo_weight_kg") or 1000))
        weight_mt_val = p.get("weight_mt")
        weight_mt_dec = Decimal(str(weight_mt_val)) if weight_mt_val is not None else (Decimal(weight_kg) / Decimal(1000))
        vol_cbm = Decimal(str(p.get("volume_cbm") or p.get("cargo_volume_cbm") or 24))
        pallet_cnt = int(p["pallet_count"]) if p.get("pallet_count") is not None else None
        p_mode = str(p.get("pricing_mode") or "PER_LOAD").upper()[:32]
        unit_cents = max(0, int(p.get("unit_rate_cents") or 0))
        qty_dec = Decimal(str(p.get("pricing_quantity") or 1))
        target_cents = max(0, int(p.get("target_rate_cents") or 0))
        pricing_prof = p.get("pricing_profile") if isinstance(p.get("pricing_profile"), dict) else {}
        official_vouchers_val = p.get("official_vouchers") if isinstance(p.get("official_vouchers"), list) else None
        standby_logs_val = p.get("standby_logs") if isinstance(p.get("standby_logs"), list) else None
        proof_bundle_val = p.get("proof_bundle") if isinstance(p.get("proof_bundle"), dict) else None
        customs_clearance_val = p.get("customs_clearance") if isinstance(p.get("customs_clearance"), dict) else None

        if existing_sh is None:
            o_lat = float(origin_hub.latitude) if origin_hub.latitude is not None else 14.7978
            o_lon = float(origin_hub.longitude) if origin_hub.longitude is not None else 42.9545
            d_lat = float(dest_hub.latitude) if dest_hub.latitude is not None else 15.3694
            d_lon = float(dest_hub.longitude) if dest_hub.longitude is not None else 44.1910
            sh = Shipment(
                id=_parse_uuid(p.get("id")),
                reference_code=ref_code,
                is_test_data=False,
                shipper_tenant_id=tenant.id,
                origin_hub_id=origin_hub.id,
                destination_hub_id=dest_hub.id,
                origin_location=f"SRID=4326;POINT({o_lon} {o_lat})",
                destination_location=f"SRID=4326;POINT({d_lon} {d_lat})",
                origin_address_en=str(p.get("origin_address_en") or origin_hub.name_en)[:240],
                origin_address_ar=str(p.get("origin_address_ar") or origin_hub.name_ar)[:240],
                destination_address_en=str(p.get("destination_address_en") or dest_hub.name_en)[:240],
                destination_address_ar=str(p.get("destination_address_ar") or dest_hub.name_ar)[:240],
                title_en=str(p.get("title_en") or ref_code)[:200],
                title_ar=str(p.get("title_ar") or p.get("title_en") or ref_code)[:200],
                commodity_category=str(p.get("commodity_category") or "GENERAL_CARGO")[:80],
                required_truck_type=ttype,
                cargo_weight_kg=weight_kg,
                cargo_volume_cbm=vol_cbm,
                requires_temperature_control=bool(p.get("requires_temperature_control", False)),
                target_temp_celsius=Decimal(str(p["target_temp_celsius"])) if p.get("target_temp_celsius") is not None else None,
                estimated_distance_km=Decimal(str(p.get("distance_km") or 250)),
                pickup_window_start=now,
                pickup_window_end=now + timedelta(hours=24),
                delivery_deadline_at=now + timedelta(days=3),
                status=ShipmentStatus.OPEN_MARKETPLACE,
                is_public_marketplace=True,
                mask_contact_for_guests=True,
                shipper_contact_phone=str(p.get("contact_phone") or "+967777000000")[:32],
                consignee_contact_phone=str(p.get("contact_phone") or "+967777000000")[:32],
                target_rate_cents=target_cents,
                display_currency=_pg_enum_currency(p.get("currency")),
                pricing_mode=p_mode,
                unit_rate_cents=unit_cents,
                pricing_quantity=qty_dec,
                pallet_count=pallet_cnt,
                weight_mt=weight_mt_dec,
                pricing_profile=pricing_prof,
                official_vouchers=official_vouchers_val if official_vouchers_val is not None else [],
                standby_logs=standby_logs_val if standby_logs_val is not None else [],
                proof_bundle=proof_bundle_val if proof_bundle_val is not None else {},
                customs_clearance=customs_clearance_val if customs_clearance_val is not None else {},
            )
            session.add(sh)
            await session.commit()
            saved_sh = sh
        else:
            if existing_sh.shipper_tenant_id != tenant.id and getattr(existing_sh, "assigned_carrier_tenant_id", None) != tenant.id:
                raise HTTPException(status_code=403, detail="Shipment belongs to another tenant.")
            existing_sh.target_rate_cents = target_cents or existing_sh.target_rate_cents
            existing_sh.pricing_mode = p_mode
            existing_sh.unit_rate_cents = unit_cents
            existing_sh.pricing_quantity = qty_dec
            existing_sh.pallet_count = pallet_cnt
            existing_sh.weight_mt = weight_mt_dec
            existing_sh.cargo_weight_kg = weight_kg
            existing_sh.cargo_volume_cbm = vol_cbm
            if pricing_prof:
                existing_sh.pricing_profile = pricing_prof
            if official_vouchers_val is not None:
                existing_sh.official_vouchers = official_vouchers_val
            if standby_logs_val is not None:
                existing_sh.standby_logs = standby_logs_val
            if proof_bundle_val is not None:
                existing_sh.proof_bundle = proof_bundle_val
            if customs_clearance_val is not None:
                existing_sh.customs_clearance = customs_clearance_val
            await session.commit()
            saved_sh = existing_sh

        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
                if factory is not None:
                    async with factory() as t_sess:
                        ex_t = await t_sess.scalar(select(Tenant).where(Tenant.slug == tenant.slug))
                        if ex_t is None:
                            ex_t = Tenant(
                                id=tenant.id,
                                slug=tenant.slug,
                                name_en=tenant.name_en,
                                name_ar=tenant.name_ar,
                                tenant_type=tenant.tenant_type,
                                custom_subdomain=tenant.custom_subdomain,
                                commercial_registration_no=tenant.commercial_registration_no,
                                default_currency=tenant.default_currency,
                                default_locale=tenant.default_locale,
                                kyc_verified=tenant.kyc_verified,
                                is_active=tenant.is_active,
                                is_test_data=False,
                                branding_config=tenant.branding_config or {},
                            )
                            t_sess.add(ex_t)
                            await t_sess.flush()
                        t_origin = await t_sess.scalar(select(LogisticsHub).where(LogisticsHub.hub_code == origin_hub.hub_code))
                        t_dest = await t_sess.scalar(select(LogisticsHub).where(LogisticsHub.hub_code == dest_hub.hub_code))
                        if t_origin is None or t_dest is None:
                            t_hubs = (await t_sess.scalars(select(LogisticsHub).limit(2))).all()
                            t_origin = t_origin or (t_hubs[0] if t_hubs else None)
                            t_dest = t_dest or (t_hubs[-1] if t_hubs else None)
                        if t_origin is not None and t_dest is not None:
                            t_sh = await t_sess.scalar(select(Shipment).where(Shipment.reference_code == saved_sh.reference_code))
                            if t_sh is None:
                                t_sess.add(
                                    Shipment(
                                        id=saved_sh.id,
                                        reference_code=saved_sh.reference_code,
                                        is_test_data=False,
                                        shipper_tenant_id=ex_t.id,
                                        origin_hub_id=t_origin.id,
                                        destination_hub_id=t_dest.id,
                                        origin_location=saved_sh.origin_location,
                                        destination_location=saved_sh.destination_location,
                                        origin_address_en=saved_sh.origin_address_en,
                                        origin_address_ar=saved_sh.origin_address_ar,
                                        destination_address_en=saved_sh.destination_address_en,
                                        destination_address_ar=saved_sh.destination_address_ar,
                                        title_en=saved_sh.title_en,
                                        title_ar=saved_sh.title_ar,
                                        commodity_category=saved_sh.commodity_category,
                                        required_truck_type=saved_sh.required_truck_type,
                                        cargo_weight_kg=saved_sh.cargo_weight_kg,
                                        cargo_volume_cbm=saved_sh.cargo_volume_cbm,
                                        requires_temperature_control=saved_sh.requires_temperature_control,
                                        target_temp_celsius=saved_sh.target_temp_celsius,
                                        estimated_distance_km=saved_sh.estimated_distance_km,
                                        pickup_window_start=saved_sh.pickup_window_start,
                                        pickup_window_end=saved_sh.pickup_window_end,
                                        delivery_deadline_at=saved_sh.delivery_deadline_at,
                                        status=saved_sh.status,
                                        is_public_marketplace=saved_sh.is_public_marketplace,
                                        mask_contact_for_guests=saved_sh.mask_contact_for_guests,
                                        shipper_contact_phone=saved_sh.shipper_contact_phone,
                                        consignee_contact_phone=saved_sh.consignee_contact_phone,
                                        target_rate_cents=saved_sh.target_rate_cents,
                                        display_currency=saved_sh.display_currency,
                                        pricing_mode=saved_sh.pricing_mode,
                                        unit_rate_cents=saved_sh.unit_rate_cents,
                                        pricing_quantity=saved_sh.pricing_quantity,
                                        pallet_count=saved_sh.pallet_count,
                                        weight_mt=saved_sh.weight_mt,
                                        pricing_profile=saved_sh.pricing_profile or {},
                                        official_vouchers=saved_sh.official_vouchers or [],
                                        standby_logs=saved_sh.standby_logs or [],
                                        proof_bundle=saved_sh.proof_bundle or {},
                                        customs_clearance=saved_sh.customs_clearance or {},
                                    )
                                )
                            else:
                                t_sh.target_rate_cents = saved_sh.target_rate_cents
                                t_sh.pricing_profile = saved_sh.pricing_profile or {}
                                t_sh.official_vouchers = saved_sh.official_vouchers or []
                                t_sh.standby_logs = saved_sh.standby_logs or []
                                t_sh.proof_bundle = saved_sh.proof_bundle or {}
                                t_sh.customs_clearance = saved_sh.customs_clearance or {}
                            await t_sess.commit()
            except Exception:
                pass

        return {"ok": True, "kind": "shipment", "id": str(saved_sh.id), "reference_code": saved_sh.reference_code}

    if body.kind == "procurement_requisition":
        pr_id = str(p.get("id") or f"pr-{uuid.uuid4().hex[:10]}")[:64]
        pr_number = str(p.get("pr_number") or f"PR-{uuid.uuid4().hex[:6].upper()}")[:48]
        existing_pr = await session.scalar(
            select(ProcurementRequisitionRecord).where(
                or_(ProcurementRequisitionRecord.id == pr_id, ProcurementRequisitionRecord.pr_number == pr_number)
            )
        )
        pr_fields = {
            "tenant_id": str(p.get("tenant_id") or tenant.id)[:64],
            "tenant_slug": safe_slug,
            "pr_number": pr_number,
            "title": str(p.get("title") or pr_number)[:240],
            "category": str(p.get("category") or "SPOT_HAULAGE").upper()[:40],
            "donor_or_cost_center": str(p.get("donor_or_cost_center") or "")[:160],
            "origin": str(p.get("origin") or "Aden Port")[:180],
            "destination": str(p.get("destination") or "Sana'a")[:180],
            "origin_hub_code": str(p.get("origin_hub_code"))[:24] if p.get("origin_hub_code") else None,
            "destination_hub_code": str(p.get("destination_hub_code"))[:24] if p.get("destination_hub_code") else None,
            "pallet_count": max(0, int(p.get("pallet_count") or 0)),
            "weight_mt": Decimal(str(p.get("weight_mt") or 0)),
            "volume_cbm": Decimal(str(p.get("volume_cbm") or 0)),
            "pricing_mode": str(p.get("pricing_mode") or "PER_LOAD").upper()[:32],
            "estimated_budget_cents": max(0, int(p.get("estimated_budget_cents") or 0)),
            "currency": str(p.get("currency") or "USD").upper()[:16],
            "needed_by_date": str(p.get("needed_by_date") or "")[:32],
            "approval_stage": str(p.get("approval_stage") or "DRAFT").upper()[:32],
            "approver_notes": str(p.get("approver_notes") or ""),
            "is_test_data": False,
        }
        if existing_pr is None:
            saved_pr = ProcurementRequisitionRecord(id=pr_id, **pr_fields)
            session.add(saved_pr)
        else:
            if existing_pr.tenant_slug and existing_pr.tenant_slug.lower() != safe_slug.lower():
                raise HTTPException(status_code=403, detail="Procurement requisition belongs to another tenant.")
            for k, v in pr_fields.items():
                if k in {"tenant_id", "tenant_slug"}:
                    continue
                setattr(existing_pr, k, v)
            saved_pr = existing_pr
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
                if factory is not None:
                    async with factory() as t_sess:
                        t_pr = await t_sess.scalar(select(ProcurementRequisitionRecord).where(ProcurementRequisitionRecord.id == saved_pr.id))
                        if t_pr is None:
                            t_sess.add(ProcurementRequisitionRecord(id=saved_pr.id, **pr_fields))
                        else:
                            for k, v in pr_fields.items():
                                setattr(t_pr, k, v)
                        await t_sess.commit()
            except Exception:
                pass
        return {"ok": True, "kind": "procurement_requisition", "id": saved_pr.id, "pr_number": saved_pr.pr_number}

    if body.kind == "procurement_quote":
        qt_id = str(p.get("id") or f"qt-{uuid.uuid4().hex[:10]}")[:64]
        existing_qt = await session.scalar(select(ProcurementQuoteRecord).where(ProcurementQuoteRecord.id == qt_id))
        qt_fields = {
            "pr_id": str(p.get("pr_id") or "")[:64],
            "tenant_slug": safe_slug,
            "vendor_name": str(p.get("vendor_name") or "Vendor")[:180],
            "vendor_tenant_slug": str(p.get("vendor_tenant_slug"))[:80] if p.get("vendor_tenant_slug") else None,
            "vendor_role": str(p.get("vendor_role") or "CARRIER").upper()[:32],
            "quoted_amount_cents": max(0, int(p.get("quoted_amount_cents") or 0)),
            "currency": str(p.get("currency") or "USD").upper()[:16],
            "pricing_mode": str(p.get("pricing_mode") or "PER_LOAD").upper()[:32],
            "standby_24h_cents": max(0, int(p.get("standby_24h_cents") or 0)),
            "transit_days": max(0, int(p.get("transit_days") or 0)),
            "compliance_verified": bool(p.get("compliance_verified", False)),
            "status": str(p.get("status") or "SUBMITTED").upper()[:32],
            "notes": str(p.get("notes") or ""),
            "is_test_data": False,
        }
        if existing_qt is None:
            saved_qt = ProcurementQuoteRecord(id=qt_id, **qt_fields)
            session.add(saved_qt)
        else:
            if existing_qt.tenant_slug and existing_qt.tenant_slug.lower() != safe_slug.lower():
                raise HTTPException(status_code=403, detail="Procurement quote belongs to another tenant.")
            for k, v in qt_fields.items():
                if k in {"tenant_id", "tenant_slug"}:
                    continue
                setattr(existing_qt, k, v)
            saved_qt = existing_qt
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
                if factory is not None:
                    async with factory() as t_sess:
                        t_qt = await t_sess.scalar(select(ProcurementQuoteRecord).where(ProcurementQuoteRecord.id == saved_qt.id))
                        if t_qt is None:
                            t_sess.add(ProcurementQuoteRecord(id=saved_qt.id, **qt_fields))
                        else:
                            for k, v in qt_fields.items():
                                setattr(t_qt, k, v)
                        await t_sess.commit()
            except Exception:
                pass
        return {"ok": True, "kind": "procurement_quote", "id": saved_qt.id}

    if body.kind == "procurement_order":
        po_id = str(p.get("id") or f"po-{uuid.uuid4().hex[:10]}")[:64]
        po_number = str(p.get("po_number") or f"PO-{uuid.uuid4().hex[:6].upper()}")[:48]
        existing_po = await session.scalar(
            select(ProcurementOrderRecord).where(
                or_(ProcurementOrderRecord.id == po_id, ProcurementOrderRecord.po_number == po_number)
            )
        )
        po_fields = {
            "tenant_id": str(p.get("tenant_id") or tenant.id)[:64],
            "tenant_slug": safe_slug,
            "po_number": po_number,
            "pr_id": str(p.get("pr_id") or "")[:64],
            "quote_id": str(p.get("quote_id") or "")[:64],
            "shipment_id": str(p.get("shipment_id") or "")[:64],
            "customs_clearance_id": str(p.get("customs_clearance_id") or "")[:64],
            "vendor_name": str(p.get("vendor_name") or "Vendor")[:180],
            "vendor_tenant_slug": str(p.get("vendor_tenant_slug"))[:80] if p.get("vendor_tenant_slug") else None,
            "origin": str(p.get("origin") or "")[:180],
            "destination": str(p.get("destination") or "")[:180],
            "total_amount_cents": max(0, int(p.get("total_amount_cents") or 0)),
            "currency": str(p.get("currency") or "USD").upper()[:16],
            "supply_chain_stage": str(p.get("supply_chain_stage") or "PO_ISSUED").upper()[:40],
            "grn_reference": str(p.get("grn_reference") or "")[:80],
            "received_pallets": max(0, int(p.get("received_pallets") or 0)),
            "received_mt": Decimal(str(p.get("received_mt") or 0)),
            "proof_complete": bool(p.get("proof_complete", False)),
            "sanad_total_cents": max(0, int(p.get("sanad_total_cents") or 0)),
            "is_test_data": False,
        }
        if existing_po is None:
            saved_po = ProcurementOrderRecord(id=po_id, **po_fields)
            session.add(saved_po)
        else:
            if existing_po.tenant_slug and existing_po.tenant_slug.lower() != safe_slug.lower():
                raise HTTPException(status_code=403, detail="Procurement order belongs to another tenant.")
            for k, v in po_fields.items():
                if k in {"tenant_id", "tenant_slug"}:
                    continue
                setattr(existing_po, k, v)
            saved_po = existing_po
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
                if factory is not None:
                    async with factory() as t_sess:
                        t_po = await t_sess.scalar(select(ProcurementOrderRecord).where(ProcurementOrderRecord.id == saved_po.id))
                        if t_po is None:
                            t_sess.add(ProcurementOrderRecord(id=saved_po.id, **po_fields))
                        else:
                            for k, v in po_fields.items():
                                setattr(t_po, k, v)
                        await t_sess.commit()
            except Exception:
                pass
        return {"ok": True, "kind": "procurement_order", "id": saved_po.id, "po_number": saved_po.po_number}

    if body.kind == "tender":
        td_id = str(p.get("id") or f"tnd-{uuid.uuid4().hex[:10]}")[:64]
        tender_number = str(p.get("tender_number") or f"TND-{uuid.uuid4().hex[:6].upper()}")[:48]
        existing_td = await session.scalar(
            select(TenderDbRecord).where(
                or_(TenderDbRecord.id == td_id, TenderDbRecord.tender_number == tender_number)
            )
        )
        issuer_type = str(p.get("issuer_type") or "UN_NGO").upper()[:32]
        default_min_trucks = 5 if issuer_type == "UN_NGO" else 0
        raw_min_trucks = p.get("min_certified_trucks")
        min_trucks = int(raw_min_trucks) if raw_min_trucks is not None else default_min_trucks
        if issuer_type == "UN_NGO":
            min_trucks = max(5, min_trucks)
        else:
            min_trucks = max(0, min(50, min_trucks))
        td_fields = {
            "tenant_id": str(p.get("tenant_id") or tenant.id)[:64],
            "tenant_slug": safe_slug,
            "tender_number": tender_number,
            "issuer_type": issuer_type,
            "title": str(p.get("title") or tender_number)[:240],
            "tender_type": str(p.get("tender_type") or "SPOT_TENDER").upper()[:32],
            "cluster_or_sector": str(p.get("cluster_or_sector") or ("FSAC" if issuer_type == "UN_NGO" else "COMMERCIAL_CARGO")).upper()[:40],
            "donor_or_grant_ref": str(p.get("donor_or_grant_ref") or "")[:160],
            "origin": str(p.get("origin") or "Aden Port")[:180],
            "destination": str(p.get("destination") or "Sana'a")[:180],
            "lots": p.get("lots") if isinstance(p.get("lots"), list) else [],
            "pricing_mode": str(p.get("pricing_mode") or "PER_LOAD").upper()[:32],
            "currency": str(p.get("currency") or "USD").upper()[:16],
            "estimated_budget_cents": max(0, int(p.get("estimated_budget_cents") or 0)),
            "standby_24h_allowed": bool(p.get("standby_24h_allowed", True)),
            "road_sanad_reimbursable": bool(p.get("road_sanad_reimbursable", True)),
            "require_customs_clearance": bool(p.get("require_customs_clearance", False)),
            "min_certified_trucks": min_trucks,
            "require_un_ngo_standards": bool(p.get("require_un_ngo_standards", issuer_type == "UN_NGO")),
            "submission_deadline": str(p.get("submission_deadline") or "")[:40],
            "status": str(p.get("status") or "DRAFT").upper()[:32],
            "awarded_bid_ids": p.get("awarded_bid_ids") if isinstance(p.get("awarded_bid_ids"), list) else [],
            "linked_shipment_ids": p.get("linked_shipment_ids") if isinstance(p.get("linked_shipment_ids"), list) else [],
            "is_test_data": bool(p.get("is_test_data", False)),
        }
        if existing_td is None:
            saved_td = TenderDbRecord(id=td_id, **td_fields)
            session.add(saved_td)
        else:
            if existing_td.tenant_slug and existing_td.tenant_slug.lower() != safe_slug.lower():
                raise HTTPException(status_code=403, detail="Tender belongs to another tenant.")
            for k, v in td_fields.items():
                if k in {"tenant_id", "tenant_slug"}:
                    continue
                setattr(existing_td, k, v)
            saved_td = existing_td
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
                if factory is not None:
                    async with factory() as t_sess:
                        t_td = await t_sess.scalar(select(TenderDbRecord).where(TenderDbRecord.id == saved_td.id))
                        if t_td is None:
                            t_sess.add(TenderDbRecord(id=saved_td.id, **td_fields))
                        else:
                            for k, v in td_fields.items():
                                setattr(t_td, k, v)
                        await t_sess.commit()
            except Exception:
                pass
        return {"ok": True, "kind": "tender", "id": saved_td.id, "tender_number": saved_td.tender_number}

    if body.kind == "tender_bid":
        tb_id = str(p.get("id") or f"tbid-{uuid.uuid4().hex[:10]}")[:64]
        existing_tb = await session.scalar(select(TenderBidDbRecord).where(TenderBidDbRecord.id == tb_id))
        tb_fields = {
            "tender_id": str(p.get("tender_id") or "")[:64],
            "tenant_slug": safe_slug,
            "bidder_tenant_id": str(p.get("bidder_tenant_id") or "")[:64] or None,
            "bidder_tenant_slug": str(p.get("bidder_tenant_slug") or "")[:80],
            "bidder_name": str(p.get("bidder_name") or "Bidder")[:180],
            "bidder_user_id": str(p.get("bidder_user_id") or "")[:64],
            "lot_codes": p.get("lot_codes") if isinstance(p.get("lot_codes"), list) else [],
            "pricing_mode": str(p.get("pricing_mode") or "PER_LOAD").upper()[:32],
            "unit_rate_cents": max(0, int(p.get("unit_rate_cents") or 0)),
            "total_bid_cents": max(0, int(p.get("total_bid_cents") or 0)),
            "currency": str(p.get("currency") or "USD").upper()[:16],
            "offered_trucks_count": max(1, int(p.get("offered_trucks_count") or 1)),
            "assigned_truck_ids": p.get("assigned_truck_ids") if isinstance(p.get("assigned_truck_ids"), list) else [],
            "standby_24h_cents": max(0, int(p.get("standby_24h_cents") or 0)),
            "transit_days": max(1, int(p.get("transit_days") or 2)),
            "no_commingling_attested": bool(p.get("no_commingling_attested", False)),
            "deconfliction_ready": bool(p.get("deconfliction_ready", False)),
            "proposal_notes": str(p.get("proposal_notes") or ""),
            "eligibility_snapshot": p.get("eligibility_snapshot") if isinstance(p.get("eligibility_snapshot"), dict) else {},
            "score_breakdown": p.get("score_breakdown") if isinstance(p.get("score_breakdown"), dict) else {},
            "status": str(p.get("status") or "SUBMITTED").upper()[:32],
            "is_test_data": bool(p.get("is_test_data", False)),
        }
        if existing_tb is None:
            saved_tb = TenderBidDbRecord(id=tb_id, **tb_fields)
            session.add(saved_tb)
        else:
            if existing_tb.tenant_slug and existing_tb.tenant_slug.lower() != safe_slug.lower():
                raise HTTPException(status_code=403, detail="Tender bid belongs to another tenant.")
            for k, v in tb_fields.items():
                if k in {"tenant_id", "tenant_slug", "bidder_tenant_id", "bidder_tenant_slug"}:
                    continue
                setattr(existing_tb, k, v)
            saved_tb = existing_tb
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            try:
                factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
                if factory is not None:
                    async with factory() as t_sess:
                        t_tb = await t_sess.scalar(select(TenderBidDbRecord).where(TenderBidDbRecord.id == saved_tb.id))
                        if t_tb is None:
                            t_sess.add(TenderBidDbRecord(id=saved_tb.id, **tb_fields))
                        else:
                            for k, v in tb_fields.items():
                                setattr(t_tb, k, v)
                        await t_sess.commit()
            except Exception:
                pass
        return {"ok": True, "kind": "tender_bid", "id": saved_tb.id}

    if body.kind == "client_request":
        ref_code = str(p.get("reference_code") or f"REQ-{uuid.uuid4().hex[:8].upper()}")[:40]
        company_name = str(p.get("client_company") or p.get("client_name") or "Direct Client").strip()[:180]
        contact_name = str(p.get("client_name") or company_name).strip()[:180]
        email = str(p.get("client_email") or "client@trucker-ye.online").strip()[:255]
        phone = str(p.get("client_phone") or "").strip()[:64]
        volume = str(p.get("volume") or p.get("weight_tons") or "1 load").strip()[:64]
        notes = str(p.get("notes") or "").strip()
        partner_tag = f"CLIENT_PORTAL:{safe_slug}"[:40]
        req_id = _parse_uuid(p.get("id"))

        wrote_isolated = False
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
            if factory is not None:
                async with factory() as t_sess:
                    existing_inq = await t_sess.scalar(
                        select(PartnerInquiry).where(PartnerInquiry.reference_code == ref_code)
                    )
                    if existing_inq is None:
                        t_sess.add(
                            PartnerInquiry(
                                id=req_id,
                                reference_code=ref_code,
                                company_name=company_name,
                                contact_name=contact_name,
                                email=email,
                                phone=phone,
                                partner_type=partner_tag,
                                monthly_loads_volume=volume,
                                notes=notes,
                                status="NEW",
                            )
                        )
                        await t_sess.commit()
                    wrote_isolated = True

        if not wrote_isolated:
            existing_inq = await session.scalar(
                select(PartnerInquiry).where(PartnerInquiry.reference_code == ref_code)
            )
            if existing_inq is None:
                session.add(
                    PartnerInquiry(
                        id=req_id,
                        reference_code=ref_code,
                        company_name=company_name,
                        contact_name=contact_name,
                        email=email,
                        phone=phone,
                        partner_type=partner_tag,
                        monthly_loads_volume=volume,
                        notes=notes,
                        status="NEW",
                    )
                )
                await session.commit()

        return {
            "ok": True,
            "kind": "client_request",
            "id": str(req_id),
            "reference_code": ref_code,
            "isolated": wrote_isolated,
        }

    if body.kind == "truck_publish":
        plate = str(p.get("plate") or p.get("plate_number") or "").strip().upper()
        truck_id_raw = p.get("truck_id") or p.get("id")
        is_public = bool(p.get("is_public_listed", True))

        central_truck: Truck | None = None
        if truck_id_raw:
            try:
                central_truck = await session.scalar(
                    select(Truck).where(
                        Truck.id == _parse_uuid(str(truck_id_raw)),
                        Truck.carrier_tenant_id == tenant.id,
                    )
                )
            except Exception:
                central_truck = None
        if central_truck is None and plate:
            central_truck = await session.scalar(
                select(Truck).where(
                    Truck.plate_number == plate,
                    Truck.carrier_tenant_id == tenant.id,
                )
            )
        if central_truck is not None:
            central_truck.is_public_listed = is_public
            await session.commit()

        updated_isolated = False
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
            if factory is not None:
                async with factory() as t_sess:
                    t_truck: Truck | None = None
                    if plate:
                        t_truck = await t_sess.scalar(select(Truck).where(Truck.plate_number == plate))
                    if t_truck is None and truck_id_raw:
                        try:
                            t_truck = await t_sess.scalar(
                                select(Truck).where(Truck.id == _parse_uuid(str(truck_id_raw)))
                            )
                        except Exception:
                            t_truck = None
                    if t_truck is not None:
                        t_truck.is_public_listed = is_public
                        await t_sess.commit()
                        updated_isolated = True

        return {
            "ok": True,
            "kind": "truck_publish",
            "plate": plate or (central_truck.plate_number if central_truck else ""),
            "is_public_listed": is_public,
            "updated_isolated": updated_isolated,
        }

    if body.kind == "truck_delete":
        plate = str(p.get("plate") or p.get("plate_number") or "").strip().upper()
        truck_id_raw = p.get("truck_id") or p.get("id")
        deleted_central = False
        central_truck = None
        if truck_id_raw:
            try:
                central_truck = await session.scalar(
                    select(Truck).where(
                        Truck.id == _parse_uuid(str(truck_id_raw)),
                        Truck.carrier_tenant_id == tenant.id,
                    )
                )
            except Exception:
                central_truck = None
        if central_truck is None and plate:
            central_truck = await session.scalar(
                select(Truck).where(Truck.plate_number == plate, Truck.carrier_tenant_id == tenant.id)
            )
        if central_truck is not None:
            await session.delete(central_truck)
            await session.commit()
            deleted_central = True

        deleted_isolated = False
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=False)
            if factory is not None:
                async with factory() as t_sess:
                    t_truck = None
                    if plate:
                        t_truck = await t_sess.scalar(select(Truck).where(Truck.plate_number == plate))
                    if t_truck is None and truck_id_raw:
                        try:
                            t_truck = await t_sess.scalar(
                                select(Truck).where(Truck.id == _parse_uuid(str(truck_id_raw)))
                            )
                        except Exception:
                            t_truck = None
                    if t_truck is not None:
                        await t_sess.delete(t_truck)
                        await t_sess.commit()
                        deleted_isolated = True
        return {
            "ok": True,
            "kind": "truck_delete",
            "deleted_central": deleted_central,
            "deleted_isolated": deleted_isolated,
        }

    if body.kind == "user_delete":
        user_id_raw = p.get("user_id") or p.get("id")
        email = str(p.get("email") or "").strip().lower()
        target_user: User | None = None
        if user_id_raw:
            try:
                target_user = await session.scalar(
                    select(User).where(User.id == _parse_uuid(str(user_id_raw)), User.tenant_id == tenant.id)
                )
            except Exception:
                target_user = None
        if target_user is None and email:
            target_user = await session.scalar(
                select(User).where(func.lower(User.email) == email, User.tenant_id == tenant.id)
            )
        deleted_central = False
        target_email = target_user.email.lower() if target_user else email
        target_uid = target_user.id if target_user else None
        if target_user is not None:
            trucks_for_user = (
                await session.scalars(select(Truck).where(Truck.assigned_driver_id == target_user.id))
            ).all()
            for tr in trucks_for_user:
                tr.assigned_driver_id = None
            await session.execute(delete(DriverProfile).where(DriverProfile.user_id == target_user.id))
            await session.delete(target_user)
            await session.commit()
            deleted_central = True

        deleted_isolated = False
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=False)
            if factory is not None:
                async with factory() as t_sess:
                    tu = None
                    if target_uid is not None:
                        tu = await t_sess.scalar(select(User).where(User.id == target_uid))
                    if tu is None and target_email:
                        tu = await t_sess.scalar(select(User).where(func.lower(User.email) == target_email))
                    if tu is not None:
                        t_trucks = (
                            await t_sess.scalars(select(Truck).where(Truck.assigned_driver_id == tu.id))
                        ).all()
                        for tr in t_trucks:
                            tr.assigned_driver_id = None
                        await t_sess.execute(delete(DriverProfile).where(DriverProfile.user_id == tu.id))
                        await t_sess.delete(tu)
                        await t_sess.commit()
                        deleted_isolated = True
        return {
            "ok": True,
            "kind": "user_delete",
            "deleted_central": deleted_central,
            "deleted_isolated": deleted_isolated,
        }

    if body.kind == "tenant_profile":
        if p.get("name_en"):
            tenant.name_en = str(p["name_en"]).strip()[:180]
        if p.get("name_ar"):
            tenant.name_ar = str(p["name_ar"]).strip()[:180]
        existing_branding = dict(tenant.branding_config or {})
        for bkey in (
            "logo_url",
            "primary_color",
            "accent_color",
            "tagline_en",
            "tagline_ar",
            "contact_phone",
            "whatsapp_phone",
            "contact_email",
            "logo_initials",
        ):
            if bkey in p and p[bkey] is not None:
                existing_branding[bkey] = str(p[bkey]).strip()
        if isinstance(p.get("corridors_en"), list):
            existing_branding["corridors_en"] = [str(c).strip() for c in p["corridors_en"] if str(c).strip()]
        if isinstance(p.get("corridors_ar"), list):
            existing_branding["corridors_ar"] = [str(c).strip() for c in p["corridors_ar"] if str(c).strip()]
        tenant.branding_config = existing_branding

        if cfg is not None:
            try:
                hcfg = json.loads(cfg.home_config_json or "{}")
                if not isinstance(hcfg, dict):
                    hcfg = {}
            except Exception:
                hcfg = {}
            if p.get("contact_phone") or p.get("whatsapp_phone"):
                hcfg["support_phone"] = str(p.get("whatsapp_phone") or p.get("contact_phone")).strip()
            if p.get("contact_email"):
                hcfg["support_email"] = str(p["contact_email"]).strip()
            if p.get("tagline_en"):
                hcfg["hero_subheadline_en"] = str(p["tagline_en"]).strip()
            if p.get("tagline_ar"):
                hcfg["hero_subheadline_ar"] = str(p["tagline_ar"]).strip()
            if isinstance(p.get("corridors_en"), list):
                hcfg["featured_corridors_en"] = existing_branding.get("corridors_en", [])
            if isinstance(p.get("corridors_ar"), list):
                hcfg["featured_corridors_ar"] = existing_branding.get("corridors_ar", [])
            cfg.home_config_json = json.dumps(hcfg)

        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant)
        return {"ok": True, "kind": "tenant_profile", "tenant_slug": safe_slug}

    if body.kind == "client_request_action":
        ref_code = str(p.get("reference_code") or "").strip().upper()
        new_status = str(p.get("status") or "QUOTED").strip().upper()[:32]
        action_note = str(p.get("action_note") or "").strip()
        if not ref_code:
            raise HTTPException(status_code=400, detail="reference_code is required.")

        updated_req = False
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
            if factory is not None:
                async with factory() as t_sess:
                    inq = await t_sess.scalar(
                        select(PartnerInquiry).where(PartnerInquiry.reference_code == ref_code)
                    )
                    if inq is not None:
                        inq.status = new_status
                        if action_note:
                            inq.notes = f"{inq.notes} | {action_note}".strip(" |")
                        await t_sess.commit()
                        updated_req = True
        partner_tag = f"CLIENT_PORTAL:{safe_slug}"[:40]
        if not updated_req:
            inq = await session.scalar(
                select(PartnerInquiry).where(
                    PartnerInquiry.reference_code == ref_code,
                    PartnerInquiry.partner_type == partner_tag,
                )
            )
            if inq is not None:
                inq.status = new_status
                if action_note:
                    inq.notes = f"{inq.notes} | {action_note}".strip(" |")
                await session.commit()
                updated_req = True
        return {
            "ok": True,
            "kind": "client_request_action",
            "reference_code": ref_code,
            "status": new_status,
            "updated": updated_req,
        }

    if body.kind == "shipment_epod":
        ref_code = str(p.get("reference_code") or "").strip().upper()
        new_status = str(p.get("status") or "").strip().upper()
        voucher = p.get("voucher") if isinstance(p.get("voucher"), dict) else None
        epod_note = str(p.get("epod_note") or "").strip()
        if not ref_code:
            raise HTTPException(status_code=400, detail="reference_code is required.")

        async def _apply_epod(db_sess: AsyncSession) -> bool:
            sh = await db_sess.scalar(select(Shipment).where(Shipment.reference_code == ref_code))
            if sh is None:
                return False
            if (
                sh.shipper_tenant_id != tenant.id
                and getattr(sh, "assigned_carrier_tenant_id", None) != tenant.id
            ):
                raise HTTPException(status_code=403, detail="Shipment belongs to another tenant.")
            if new_status and new_status in ShipmentStatus._value2member_map_:
                sh.status = ShipmentStatus[new_status]
            if voucher:
                existing_v = list(sh.official_vouchers) if isinstance(sh.official_vouchers, list) else []
                existing_v.append(voucher)
                sh.official_vouchers = existing_v
            if epod_note:
                pb = dict(sh.proof_bundle) if isinstance(sh.proof_bundle, dict) else {}
                pb["verified_at"] = datetime.now(timezone.utc).isoformat()
                pb["notes"] = epod_note
                pb["verified_by_tenant"] = safe_slug
                sh.proof_bundle = pb
            await db_sess.commit()
            return True

        updated_central = await _apply_epod(session)
        updated_isolated = False
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=False)
            if factory is not None:
                async with factory() as t_sess:
                    updated_isolated = await _apply_epod(t_sess)
        return {
            "ok": True,
            "kind": "shipment_epod",
            "reference_code": ref_code,
            "updated_central": updated_central,
            "updated_isolated": updated_isolated,
        }

    if body.kind == "kyb_document":
        doc_type = str(p.get("doc_type") or "").strip().upper()
        if not doc_type:
            raise HTTPException(status_code=400, detail="doc_type is required.")
        now_iso = datetime.now(timezone.utc).isoformat()
        existing_branding = dict(tenant.branding_config or {})
        cur_status, cur_dossier = _extract_kyb_state(tenant)
        docs = [dict(d) for d in cur_dossier.get("documents", []) if isinstance(d, dict)]
        doc_id = str(p.get("id") or uuid.uuid4().hex)
        new_doc = {
            "id": doc_id,
            "doc_type": doc_type,
            "document_number": str(p.get("document_number") or "").strip()[:120],
            "issuing_authority": str(p.get("issuing_authority") or "").strip()[:180],
            "issue_date": str(p.get("issue_date") or "").strip()[:32] or None,
            "expiry_date": str(p.get("expiry_date") or "").strip()[:32] or None,
            "file_url": str(p.get("file_url") or "").strip()[:512],
            "file_name": str(p.get("file_name") or "").strip()[:200] or None,
            "status": "UPLOADED",
            "reviewer_note": None,
            "uploaded_at": now_iso,
            "reviewed_at": None,
            "reviewed_by": None,
        }
        replaced = False
        for idx, d in enumerate(docs):
            if d.get("id") == doc_id or d.get("doc_type") == doc_type:
                docs[idx] = new_doc
                replaced = True
                break
        if not replaced:
            docs.append(new_doc)
        next_status = "CHANGES_REQUESTED" if cur_status == "CHANGES_REQUESTED" else ("UNVERIFIED_DRAFT" if cur_status in {"UNVERIFIED_DRAFT", "REJECTED"} else cur_status)
        cur_dossier["kyb_status"] = next_status
        cur_dossier["documents"] = docs
        existing_branding["kyb_dossier"] = cur_dossier
        tenant.branding_config = existing_branding
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant)
        return {"ok": True, "kind": "kyb_document", "document": new_doc, "kyb_dossier": cur_dossier}

    if body.kind == "kyb_submit":
        now_iso = datetime.now(timezone.utc).isoformat()
        existing_branding = dict(tenant.branding_config or {})
        _, cur_dossier = _extract_kyb_state(tenant)
        cur_dossier["kyb_status"] = "SUBMITTED_UNDER_REVIEW"
        cur_dossier["submitted_at"] = now_iso
        existing_branding["kyb_dossier"] = cur_dossier
        tenant.branding_config = existing_branding
        tenant.kyc_verified = False
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant)
        return {"ok": True, "kind": "kyb_submit", "kyb_status": "SUBMITTED_UNDER_REVIEW", "kyb_dossier": cur_dossier}

    if body.kind == "kyb_review":
        now_iso = datetime.now(timezone.utc).isoformat()
        decision = str(p.get("kyb_status") or p.get("decision") or "").strip().upper()
        reviewer = str(p.get("reviewed_by") or "Platform Admin").strip()[:120]
        reviewer_note = str(p.get("reviewer_note") or "").strip()[:1000]
        doc_id = str(p.get("doc_id") or "").strip()
        doc_status = str(p.get("doc_status") or "").strip().upper()

        existing_branding = dict(tenant.branding_config or {})
        cur_status, cur_dossier = _extract_kyb_state(tenant)
        docs = [dict(d) for d in cur_dossier.get("documents", []) if isinstance(d, dict)]

        if doc_id and doc_status in {"APPROVED", "CHANGES_REQUESTED", "REJECTED", "UPLOADED"}:
            for d in docs:
                if d.get("id") == doc_id or d.get("doc_type") == doc_id:
                    d["status"] = doc_status
                    d["reviewer_note"] = reviewer_note or d.get("reviewer_note")
                    d["reviewed_at"] = now_iso
                    d["reviewed_by"] = reviewer
                    break

        valid_decisions = {"APPROVED", "CHANGES_REQUESTED", "REJECTED", "UNVERIFIED_DRAFT", "SUBMITTED_UNDER_REVIEW"}
        next_status = decision if decision in valid_decisions else cur_status
        if next_status == "APPROVED":
            for d in docs:
                if d.get("status") == "UPLOADED":
                    d["status"] = "APPROVED"
                    d["reviewed_at"] = now_iso
                    d["reviewed_by"] = reviewer
            tenant.kyc_verified = True
        elif decision in {"CHANGES_REQUESTED", "REJECTED", "UNVERIFIED_DRAFT", "SUBMITTED_UNDER_REVIEW"}:
            tenant.kyc_verified = False

        cur_dossier["kyb_status"] = next_status
        cur_dossier["reviewed_at"] = now_iso
        cur_dossier["reviewed_by"] = reviewer
        if reviewer_note or decision in valid_decisions:
            cur_dossier["reviewer_note"] = reviewer_note
        cur_dossier["documents"] = docs
        existing_branding["kyb_dossier"] = cur_dossier
        tenant.branding_config = existing_branding
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant)
        return {
            "ok": True,
            "kind": "kyb_review",
            "tenant_slug": safe_slug,
            "kyb_status": next_status,
            "kyc_verified": bool(tenant.kyc_verified),
            "kyb_dossier": cur_dossier,
        }

    raise HTTPException(status_code=400, detail="Unsupported entity kind.")


@router.get("/kyb/queue", dependencies=[Depends(require_internal_bridge_key)])
async def pg_get_kyb_queue(
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Return all non-test tenants' KYB dossiers for Platform Admin review."""
    tenants = (
        await session.scalars(
            select(Tenant).where(Tenant.is_test_data.is_(False)).order_by(Tenant.created_at.desc())
        )
    ).all()
    order_rank = {
        "SUBMITTED_UNDER_REVIEW": 0,
        "CHANGES_REQUESTED": 1,
        "UNVERIFIED_DRAFT": 2,
        "REJECTED": 3,
        "APPROVED": 4,
    }
    items = []
    for t in tenants:
        if t.slug == "org-0ad023":
            continue
        kstatus, dossier = _extract_kyb_state(t)
        items.append(
            {
                "tenant_id": str(t.id),
                "tenant_slug": t.slug,
                "name_en": t.name_en,
                "name_ar": t.name_ar,
                "tenant_type": t.tenant_type.value if hasattr(t.tenant_type, "value") else str(t.tenant_type),
                "kyc_verified": bool(t.kyc_verified),
                "kyb_status": kstatus,
                "kyb_dossier": dossier,
            }
        )
    items.sort(key=lambda x: (order_rank.get(x["kyb_status"], 9), x["tenant_slug"]))
    return {"items": items}


@router.post(
    "/tenants/{slug}/provision-isolated",
    dependencies=[Depends(require_internal_bridge_key)],
)
async def pg_provision_isolated_tenant_db(
    slug: str,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Idempotently provision `trucker_tenant_<safe_slug>` and backfill tenant entities into it."""
    safe_slug = sanitize_tenant_slug(slug)
    if not safe_slug:
        raise HTTPException(status_code=400, detail="Invalid tenant slug.")
    tenant = await session.scalar(select(Tenant).where(func.lower(Tenant.slug) == safe_slug))
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found.")

    prov = await provision_isolated_postgres_db(safe_slug)
    now_iso = datetime.now(timezone.utc).isoformat()
    cfg = await session.scalar(
        select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug)
    )
    if cfg is None:
        cfg = TenantDbConfig(
            tenant_slug=safe_slug,
            tenant_id=str(tenant.id),
            isolation_mode="ISOLATED_LOCAL_DB",
            db_engine="postgresql",
            isolated_db_path=prov["db_name"],
            encrypted_dsn=prov["encrypted_dsn"],
            external_dsn_masked=prov["masked_dsn"],
            subdomain=safe_slug,
            home_config_json="{}",
            last_health_status="HEALTHY",
            last_health_checked_at=now_iso,
            last_health_latency_ms=1,
            last_health_message=f"Isolated PostgreSQL DB '{prov['db_name']}' provisioned ({prov['tables_count']} tables).",
            is_test_data=bool(tenant.is_test_data),
        )
        session.add(cfg)
    else:
        cfg.tenant_id = str(tenant.id)
        cfg.isolation_mode = "ISOLATED_LOCAL_DB"
        cfg.db_engine = "postgresql"
        cfg.isolated_db_path = prov["db_name"]
        cfg.encrypted_dsn = prov["encrypted_dsn"]
        cfg.external_dsn_masked = prov["masked_dsn"]
        cfg.subdomain = cfg.subdomain or safe_slug
        cfg.last_health_status = "HEALTHY"
        cfg.last_health_checked_at = now_iso
        cfg.last_health_message = f"Isolated PostgreSQL DB '{prov['db_name']}' ready ({prov['tables_count']} tables)."
    await session.commit()

    users = (await session.scalars(select(User).where(User.tenant_id == tenant.id))).all()
    trucks = (await session.scalars(select(Truck).where(Truck.carrier_tenant_id == tenant.id))).all()
    await _write_tenant_seed_to_isolated_db(cfg, tenant)
    for u in users:
        dp = await session.scalar(select(DriverProfile).where(DriverProfile.user_id == u.id))
        await _write_tenant_seed_to_isolated_db(cfg, tenant, user_obj=u, driver_obj=dp)
    for tr in trucks:
        await _write_tenant_seed_to_isolated_db(cfg, tenant, truck_obj=tr)

    return {
        "ok": True,
        "tenant_slug": safe_slug,
        "isolated_db_name": prov["db_name"],
        "created": prov["created"],
        "users_synced": len(users),
        "trucks_synced": len(trucks),
        "db_config": _serialize_db_config(cfg),
    }


class CleanupTestDataRequest(BaseModel):
    dry_run: bool = True


@router.post("/cleanup-test-data", dependencies=[Depends(require_internal_bridge_key)])
async def pg_cleanup_test_data(
    body: CleanupTestDataRequest,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Preview (dry_run=True) or purge quarantined is_test_data=True records while preserving real data."""
    test_tenants = (
        await session.scalars(
            select(Tenant).where(
                Tenant.is_test_data.is_(True),
                Tenant.slug.notin_(REAL_PLATFORM_SLUGS),
            )
        )
    ).all()
    real_tenants = (
        await session.scalars(select(Tenant).where(Tenant.is_test_data.is_(False)))
    ).all()
    test_users = (
        await session.scalars(
            select(User).where(
                User.is_test_data.is_(True),
                func.lower(User.email).notin_(REAL_PLATFORM_EMAILS),
            )
        )
    ).all()
    test_trucks = (
        await session.scalars(select(Truck).where(Truck.is_test_data.is_(True)))
    ).all()
    test_shipments = (
        await session.scalars(select(Shipment).where(Shipment.is_test_data.is_(True)))
    ).all()
    test_tenders = (
        await session.scalars(select(TenderDbRecord).where(TenderDbRecord.is_test_data.is_(True)))
    ).all()
    test_tender_bids = (
        await session.scalars(select(TenderBidDbRecord).where(TenderBidDbRecord.is_test_data.is_(True)))
    ).all()
    test_configs = (
        await session.scalars(
            select(TenantDbConfig).where(
                TenantDbConfig.is_test_data.is_(True),
                TenantDbConfig.tenant_slug.notin_(REAL_PLATFORM_SLUGS),
            )
        )
    ).all()

    summary = {
        "dry_run": body.dry_run,
        "quarantined_test_tenants": [t.slug for t in test_tenants],
        "quarantined_counts": {
            "tenants": len(test_tenants),
            "users": len(test_users),
            "trucks": len(test_trucks),
            "shipments": len(test_shipments),
            "tenders": len(test_tenders),
            "tender_bids": len(test_tender_bids),
            "tenant_db_configs": len(test_configs),
        },
        "preserved_real_tenants": [t.slug for t in real_tenants],
        "executed": False,
    }

    if body.dry_run:
        return summary

    # Delete ONLY quarantined test rows in dependency-safe order
    if test_tender_bids:
        await session.execute(delete(TenderBidDbRecord).where(TenderBidDbRecord.id.in_([b.id for b in test_tender_bids])))
    if test_tenders:
        await session.execute(delete(TenderDbRecord).where(TenderDbRecord.id.in_([t.id for t in test_tenders])))
    if test_shipments:
        await session.execute(delete(Shipment).where(Shipment.id.in_([s.id for s in test_shipments])))
    if test_trucks:
        await session.execute(delete(Truck).where(Truck.id.in_([tr.id for tr in test_trucks])))
    if test_users:
        await session.execute(delete(User).where(User.id.in_([u.id for u in test_users])))
    if test_configs:
        await session.execute(
            delete(TenantDbConfig).where(
                TenantDbConfig.tenant_slug.in_([c.tenant_slug for c in test_configs])
            )
        )
    if test_tenants:
        await session.execute(delete(Tenant).where(Tenant.id.in_([t.id for t in test_tenants])))

    await session.commit()
    summary["executed"] = True
    return summary


# ==============================================================================
# Durable PostgreSQL Accounting Bridge Endpoints (Phase 1 Critical Remediation)
# ==============================================================================


class InternalJournalLinePayload(BaseModel):
    account_code: str = Field(..., min_length=4, max_length=16)
    debit_cents: int = Field(default=0, ge=0)
    credit_cents: int = Field(default=0, ge=0)
    memo: str | None = Field(default=None, max_length=240)


class InternalPostJournalPayload(BaseModel):
    idempotency_key: str = Field(..., min_length=4, max_length=128)
    reference_type: str = Field(..., min_length=2, max_length=64)
    reference_id: str = Field(..., min_length=1, max_length=128)
    description_en: str = Field(..., min_length=2, max_length=320)
    description_ar: str = Field(..., min_length=2, max_length=320)
    actor_user_id: str | None = None
    actor_name: str = "Verified Finance User"
    actor_role: str = "ACCOUNTANT"
    tenant_id: str | None = None
    original_currency: str = "USD"
    lines: list[InternalJournalLinePayload] = Field(..., min_length=2)


class InternalReverseJournalPayload(BaseModel):
    reason_en: str = Field(..., min_length=3, max_length=200)
    reason_ar: str = Field(..., min_length=3, max_length=200)
    actor_user_id: str | None = None
    idempotency_key: str | None = Field(default=None, max_length=128)


class InternalLockPeriodPayload(BaseModel):
    target_status: PeriodStatus = PeriodStatus.LOCKED
    actor_user_id: str | None = None


def _stable_uuid(raw: str | None) -> uuid.UUID:
    if raw:
        try:
            return uuid.UUID(str(raw))
        except Exception:
            return uuid.uuid5(uuid.NAMESPACE_URL, f"trucker-os:{raw}")
    return uuid.uuid4()


def _optional_uuid(raw: str | None) -> uuid.UUID | None:
    if not raw:
        return None
    try:
        return uuid.UUID(str(raw))
    except Exception:
        return None


@router.get("/accounting/overview", dependencies=[Depends(require_internal_bridge_key)])
async def pg_accounting_overview(
    tenant_id: str | None = Query(default=None),
    limit: int = Query(default=40, ge=1, le=200),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Return canonical DB-backed Chart of Accounts, Trial Balance, and Journals from PostgreSQL."""
    parsed_tid = _optional_uuid(tenant_id)
    tb = await MultiCurrencyFxService.build_trial_balance(
        session=session,
        display_currency=CurrencyCode.USD,
        locale=LocaleCode.EN,
        tenant_id=parsed_tid,
    )

    acc_rows = (
        await session.scalars(
            select(GlAccount)
            .where(GlAccount.is_active.is_(True))
            .order_by(GlAccount.account_code.asc())
        )
    ).all()
    accounts = [
        {
            "code": a.account_code,
            "category": a.category.value,
            "nameEn": a.name_en,
            "nameAr": a.name_ar,
        }
        for a in acc_rows
    ]

    je_stmt = select(JournalEntry).order_by(JournalEntry.posted_at.desc()).limit(limit)
    if parsed_tid is not None:
        je_stmt = (
            select(JournalEntry)
            .join(JournalLine, JournalLine.journal_entry_id == JournalEntry.id)
            .where(JournalLine.tenant_id == parsed_tid)
            .distinct()
            .order_by(JournalEntry.posted_at.desc())
            .limit(limit)
        )
    entries = (await session.scalars(je_stmt)).all()
    journals = []
    for entry in entries:
        dto = await AccountingService._serialize_journal_entry(session, entry)
        journals.append(
            {
                "id": str(dto.id),
                "entryNumber": dto.entry_number,
                "referenceType": dto.reference_type,
                "referenceId": str(dto.reference_id),
                "descriptionEn": dto.description_en,
                "descriptionAr": dto.description_ar,
                "totalDebitCents": dto.total_debit_cents,
                "totalCreditCents": dto.total_credit_cents,
                "isBalanced": dto.is_balanced,
                "postedByName": "PostgreSQL Ledger",
                "postedByRole": "ACCOUNTANT",
                "postedAt": dto.posted_at.isoformat(),
                "lines": [
                    {
                        "accountCode": ln.account_code,
                        "accountNameEn": ln.account_name_en,
                        "accountNameAr": ln.account_name_ar,
                        "debitCents": ln.debit_cents,
                        "creditCents": ln.credit_cents,
                        "memoEn": ln.memo,
                        "memoAr": ln.memo,
                    }
                    for ln in dto.lines
                ],
            }
        )

    trial_balance = [
        {
            "code": row.account_code,
            "category": row.category.value,
            "nameEn": row.account_name_en,
            "nameAr": row.account_name_ar,
            "debitCents": row.total_debit_cents,
            "creditCents": row.total_credit_cents,
            "netCents": row.total_debit_cents - row.total_credit_cents,
        }
        for row in tb.rows
    ]

    total_debit = sum(r["debitCents"] for r in trial_balance)
    total_credit = sum(r["creditCents"] for r in trial_balance)
    return {
        "accounts": accounts,
        "trialBalance": trial_balance,
        "journals": journals,
        "totals": {
            "totalDebitCents": total_debit,
            "totalCreditCents": total_credit,
            "imbalanceCents": total_debit - total_credit,
            "isBalanced": total_debit == total_credit,
            "entriesCount": len(journals),
        },
    }


@router.post("/accounting/journals", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_internal_bridge_key)])
async def pg_post_accounting_journal(
    body: InternalPostJournalPayload,
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Persist a balanced double-entry journal directly into PostgreSQL via AccountingService."""
    parsed_tid = _optional_uuid(body.tenant_id)
    parsed_actor_uid = _optional_uuid(body.actor_user_id)
    try:
        currency = _pg_enum_currency(body.original_currency)
        lines = [
            JournalLineInput(
                account_code=ln.account_code.strip(),
                debit_cents=ln.debit_cents,
                credit_cents=ln.credit_cents,
                tenant_id=parsed_tid,
                memo=ln.memo,
            )
            for ln in body.lines
        ]
        dto = await AccountingService.post_journal_entry(
            session,
            idempotency_key=body.idempotency_key,
            reference_type=body.reference_type,
            reference_id=_stable_uuid(body.reference_id),
            description_en=body.description_en,
            description_ar=body.description_ar,
            original_currency=currency,
            created_by_user_id=parsed_actor_uid,
            tenant_id=parsed_tid,
            lines=lines,
        )
        await session.commit()
    except (ValueError, AccountingError) as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return {
        "ok": True,
        "is_balanced": dto.is_balanced,
        "total_debit_cents": dto.total_debit_cents,
        "total_credit_cents": dto.total_credit_cents,
        "journal_entry": {
            "id": str(dto.id),
            "entryNumber": dto.entry_number,
            "referenceType": dto.reference_type,
            "referenceId": body.reference_id,
            "descriptionEn": dto.description_en,
            "descriptionAr": dto.description_ar,
            "totalDebitCents": dto.total_debit_cents,
            "totalCreditCents": dto.total_credit_cents,
            "isBalanced": dto.is_balanced,
            "postedByName": body.actor_name,
            "postedByRole": body.actor_role,
            "postedAt": dto.posted_at.isoformat(),
            "lines": [
                {
                    "accountCode": ln.account_code,
                    "accountNameEn": ln.account_name_en,
                    "accountNameAr": ln.account_name_ar,
                    "debitCents": ln.debit_cents,
                    "creditCents": ln.credit_cents,
                    "memoEn": ln.memo,
                    "memoAr": ln.memo,
                }
                for ln in dto.lines
            ],
        },
    }


@router.post("/accounting/journals/{journal_entry_id}/reverse", dependencies=[Depends(require_internal_bridge_key)])
async def pg_reverse_accounting_journal(
    journal_entry_id: uuid.UUID,
    body: InternalReverseJournalPayload,
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Post an immutable GAAP reversal entry in PostgreSQL."""
    try:
        dto = await AccountingService.reverse_journal_entry(
            session,
            journal_entry_id=journal_entry_id,
            reason_en=body.reason_en,
            reason_ar=body.reason_ar,
            actor_user_id=_optional_uuid(body.actor_user_id),
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {"ok": True, "journal_entry": dto.model_dump(mode="json")}


@router.post("/accounting/periods/{period_id}/lock", dependencies=[Depends(require_internal_bridge_key)])
async def pg_lock_accounting_period(
    period_id: uuid.UUID,
    body: InternalLockPeriodPayload,
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Lock or soft-close an accounting period in PostgreSQL."""
    try:
        period = await AccountingService.lock_accounting_period(
            session,
            period_id=period_id,
            actor_user_id=_optional_uuid(body.actor_user_id),
            target_status=body.target_status,
        )
        await session.commit()
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {"ok": True, "id": str(period.id), "name": period.name, "status": period.status.value}
