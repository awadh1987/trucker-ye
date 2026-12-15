"""Primary PostgreSQL Platform & Per-Tenant Isolated DB Bridge Router (/api/v2/internal/pg/*).

Consumed by Next.js server components and `/api/v2/*` route handlers on `127.0.0.1:18040`
so PostgreSQL (`trucker_prod` + per-tenant `trucker_tenant_<slug>` + external custom PG servers)
is the primary live database for the entire Trucker OS platform.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import (
    CurrencyCode,
    DriverProfile,
    LocaleCode,
    PartnerInquiry,
    Shipment,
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
    mask_dsn,
    normalize_async_dsn,
    normalize_custom_domain,
    provision_isolated_postgres_db,
    sanitize_tenant_slug,
    tenant_db_router,
)

router = APIRouter(prefix="/api/v2/internal/pg", tags=["Internal PostgreSQL Platform Bridge"])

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


@router.get("/snapshot")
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
    cfg_stmt = select(TenantDbConfig).order_by(TenantDbConfig.updated_at.desc())
    if not include_test_data:
        cfg_stmt = cfg_stmt.where(TenantDbConfig.is_test_data.is_(False))
    db_configs = (await session.scalars(cfg_stmt)).all()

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
                "current_latitude": float(tr.current_latitude) if tr.current_latitude is not None else None,
                "current_longitude": float(tr.current_longitude) if tr.current_longitude is not None else None,
                "last_gps_ping_at": tr.last_gps_ping_at.isoformat() if tr.last_gps_ping_at else None,
                "carrier_slug": t.slug,
                "carrier_name_en": t.name_en,
                "carrier_name_ar": t.name_ar,
                "driver_name_ar": u.full_name_ar if u else None,
                "driver_name_en": u.full_name_en if u else None,
                "driver_phone": u.phone_e164 if u else None,
                "license_number": dp.heavy_license_number if dp else None,
                "is_test_data": bool(tr.is_test_data),
            }
            for tr, t, u, dp in tr_rows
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
    }


class VerifyAuthRequest(BaseModel):
    identifier: str
    password: str
    tenant_slug: str | None = None


@router.post("/auth/verify")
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

        if user_obj is not None:
            ex_u = await t_sess.scalar(select(User).where(func.lower(User.email) == user_obj.email.lower()))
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
                    )
                )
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

        if truck_obj is not None:
            ex_tr = await t_sess.scalar(select(Truck).where(Truck.plate_number == truck_obj.plate_number))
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
                        current_latitude=truck_obj.current_latitude,
                        current_longitude=truck_obj.current_longitude,
                        current_location=truck_obj.current_location,
                        is_test_data=False,
                    )
                )
        await t_sess.commit()


@router.post("/register-tenant", status_code=status.HTTP_201_CREATED)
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
        default_currency=_enum_or(CurrencyCode, body.currency, CurrencyCode.USD),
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
        preferred_currency=_enum_or(CurrencyCode, body.currency, CurrencyCode.USD),
        is_active=True,
        is_test_data=False,
    )
    session.add(tenant)
    session.add(user)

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
            current_latitude=lat,
            current_longitude=lon,
            current_location=f"SRID=4326;POINT({lon} {lat})",
            is_test_data=False,
        )
        session.add(driver_obj)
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


@router.post("/tenants/upsert")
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


@router.post("/tenants/{slug}/config")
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


@router.get("/tenants/{slug}/data")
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
                "daily_rental_rate_cents": int(tr.daily_rental_rate_cents),
                "per_km_rate_cents": int(tr.per_km_rate_cents),
                "current_latitude": float(tr.current_latitude) if tr.current_latitude is not None else 15.3694,
                "current_longitude": float(tr.current_longitude) if tr.current_longitude is not None else 44.1910,
                "carrier_slug": t.slug,
                "carrier_name_en": t.name_en,
                "carrier_name_ar": t.name_ar,
                "driver_name_ar": u.full_name_ar if u else None,
                "driver_name_en": u.full_name_en if u else None,
                "license_number": dp.heavy_license_number if dp else None,
            }
            for tr, t, u, dp in tr_rows
        ]
        return {
            "source": source,
            "db_engine": cfg.db_engine if cfg else "postgresql",
            "health_status": cfg.last_health_status if cfg else "HEALTHY",
            "trucks": trucks,
            "users_count": int(u_count),
        }
    finally:
        if close_after:
            await target_session.close()


class WriteEntityRequest(BaseModel):
    kind: str  # "user" | "truck"
    payload: dict[str, Any]


@router.post("/tenants/{slug}/write-entity")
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
        email = str(p.get("email", "")).strip().lower()
        phone = str(p.get("phone", "")).strip()
        if not email or not phone:
            raise HTTPException(status_code=400, detail="email and phone are required.")
        user = await session.scalar(select(User).where(func.lower(User.email) == email))
        if user is None:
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
                preferred_currency=_enum_or(CurrencyCode, p.get("currency"), CurrencyCode.USD),
                is_active=bool(p.get("is_active", True)),
                is_test_data=False,
            )
            session.add(user)
        else:
            user.full_name_en = str(p.get("full_name_en") or user.full_name_en)
            user.full_name_ar = str(p.get("full_name_ar") or user.full_name_ar)
            user.role = _enum_or(UserRole, p.get("role"), user.role)
            user.is_active = bool(p.get("is_active", user.is_active))
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant, user_obj=user)
        return {"ok": True, "kind": "user", "id": str(user.id)}

    if body.kind == "truck":
        plate = str(p.get("plate", "")).strip().upper()
        if not plate:
            raise HTTPException(status_code=400, detail="plate is required.")
        truck = await session.scalar(select(Truck).where(Truck.plate_number == plate))
        lat = Decimal(str(p.get("latitude", 15.3694)))
        lon = Decimal(str(p.get("longitude", 44.1910)))
        ttype = _enum_or(TruckType, str(p.get("type", "FLATBED_12M")), TruckType.FLATBED_12M)
        if truck is None:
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
                current_latitude=lat,
                current_longitude=lon,
                current_location=f"SRID=4326;POINT({lon} {lat})",
                is_test_data=False,
            )
            session.add(truck)
        else:
            truck.make_model = str(p.get("model", truck.make_model)).strip()[:120]
            truck.truck_type = ttype
            truck.availability_status = _enum_or(
                TruckAvailabilityStatus, p.get("status"), truck.availability_status
            )
            truck.daily_rental_rate_cents = max(
                0, int(p.get("daily_rental_rate_cents", truck.daily_rental_rate_cents))
            )
        await session.commit()
        if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
            await _write_tenant_seed_to_isolated_db(cfg, tenant, truck_obj=truck)
        return {"ok": True, "kind": "truck", "id": str(truck.id)}

    raise HTTPException(status_code=400, detail="Unsupported entity kind.")


class CleanupTestDataRequest(BaseModel):
    dry_run: bool = True


@router.post("/cleanup-test-data")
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
            "tenant_db_configs": len(test_configs),
        },
        "preserved_real_tenants": [t.slug for t in real_tenants],
        "executed": False,
    }

    if body.dry_run:
        return summary

    # Delete ONLY quarantined test rows in dependency-safe order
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
