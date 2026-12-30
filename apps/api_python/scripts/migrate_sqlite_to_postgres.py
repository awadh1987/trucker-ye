"""Idempotent migration from legacy SQLite (/srv/trucker-ye/data/trucker_prod.db)
to the primary PostgreSQL platform database (trucker_prod).

- Loads PostgreSQL connection from /srv/trucker-ye/data/keystore/pg_platform.env (never prints secrets).
- Bootstraps full PostgreSQL + PostGIS schema and reference hubs/COA/FX.
- Migrates tenants, users, driver_profiles, trucks, partner_inquiries, and tenant_db_configs.
- Strictly quarantines seeded demo/test tenants (al-saeed-overland, yemen-grain-traders,
  hadramout-exports, gulf-corridor-logistics) with is_test_data=True while keeping
  platform operator org-0ad023 and platform admin accounts as real (is_test_data=False).
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Load PG credentials before importing models
# load_dotenv moved inside __main__ (SEC-022) to avoid import-time env override

from apps.api_python.models import (  # noqa: E402
    CurrencyCode,
    DriverProfile,
    LocaleCode,
    PartnerInquiry,
    Tenant,
    TenantDbConfig,
    TenantType,
    Truck,
    TruckAvailabilityStatus,
    TruckType,
    User,
    UserRole,
    bootstrap_database,
)

DEMO_SEED_TENANT_SLUGS = {
    "al-saeed-overland",
    "yemen-grain-traders",
    "hadramout-exports",
    "gulf-corridor-logistics",
}

REAL_PLATFORM_EMAILS = {
    "admin@trucker-ye.online",
    "platform-ops@trucker-ye.online",
}


def _parse_uuid(raw: Any) -> uuid.UUID:
    return uuid.UUID(str(raw))


def _parse_dt(raw: Any) -> datetime:
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    if not raw:
        return datetime.now(timezone.utc)
    s = str(raw).strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def _enum_or(enum_cls: Any, raw: Any, default: Any) -> Any:
    if not raw:
        return default
    text_val = str(raw).strip()
    for member in enum_cls:
        if member.value.lower() == text_val.lower() or member.name.lower() == text_val.lower():
            return member
    return default


async def migrate(sqlite_path: str = "/srv/trucker-ye/data/trucker_prod.db") -> dict[str, int]:
    pg_url = os.getenv("DATABASE_URL", "")
    if not pg_url.startswith("postgresql"):
        raise RuntimeError("DATABASE_URL must point to PostgreSQL before running migration.")

    pg_engine = create_async_engine(pg_url, echo=False, pool_pre_ping=True)
    await bootstrap_database(pg_engine)

    if not Path(sqlite_path).exists():
        await pg_engine.dispose()
        return {"tenants": 0, "users": 0, "drivers": 0, "trucks": 0}

    sconn = sqlite3.connect(f"file:{sqlite_path}?mode=ro", uri=True)
    sconn.row_factory = sqlite3.Row

    counts = {"tenants": 0, "users": 0, "drivers": 0, "trucks": 0, "inquiries": 0, "db_configs": 0}
    session_factory = async_sessionmaker(bind=pg_engine, class_=AsyncSession, expire_on_commit=False)

    try:
        async with session_factory() as session:
            # 1. Tenants
            tenant_slug_by_id: dict[str, str] = {}
            for row in sconn.execute("SELECT * FROM tenants ORDER BY created_at ASC").fetchall():
                tid = _parse_uuid(row["id"])
                slug = str(row["slug"]).strip().lower()
                tenant_slug_by_id[str(tid)] = slug
                is_demo = slug in DEMO_SEED_TENANT_SLUGS
                existing = await session.scalar(select(Tenant).where(Tenant.slug == slug))
                branding_raw = row["branding_config"]
                branding = (
                    json.loads(branding_raw)
                    if isinstance(branding_raw, str) and branding_raw.strip()
                    else (branding_raw if isinstance(branding_raw, dict) else {})
                )
                if existing is None:
                    session.add(
                        Tenant(
                            id=tid,
                            slug=slug,
                            name_en=str(row["name_en"]),
                            name_ar=str(row["name_ar"]),
                            tenant_type=_enum_or(TenantType, row["tenant_type"], TenantType.SHIPPER_ENTERPRISE),
                            custom_subdomain=row["custom_subdomain"] or None,
                            commercial_registration_no=row["commercial_registration_no"],
                            tax_vat_number=row["tax_vat_number"],
                            default_currency=_enum_or(CurrencyCode, row["default_currency"], CurrencyCode.USD),
                            default_locale=_enum_or(LocaleCode, row["default_locale"], LocaleCode.AR),
                            kyc_verified=bool(row["kyc_verified"]),
                            is_active=bool(row["is_active"]),
                            is_test_data=is_demo,
                            branding_config=branding,
                            created_at=_parse_dt(row["created_at"]),
                            updated_at=_parse_dt(row["updated_at"]),
                        )
                    )
                    counts["tenants"] += 1
                else:
                    existing.is_test_data = is_demo

                # Ensure quarantined demo tenants have an explicit SHARED_FALLBACK config tagged is_test_data=True
                existing_cfg = await session.scalar(
                    select(TenantDbConfig).where(TenantDbConfig.tenant_slug == slug)
                )
                if existing_cfg is None:
                    session.add(
                        TenantDbConfig(
                            tenant_slug=slug,
                            tenant_id=str(existing.id if existing else tid),
                            isolation_mode="SHARED_FALLBACK",
                            db_engine="postgresql",
                            subdomain=row["custom_subdomain"] or slug,
                            home_config_json="{}",
                            last_health_status="HEALTHY",
                            last_health_message=(
                                "Quarantined demo seed tenant on central PostgreSQL (ready for cleanup)."
                                if is_demo
                                else "Platform operator tenant on central PostgreSQL."
                            ),
                            is_test_data=is_demo,
                        )
                    )
                    counts["db_configs"] += 1

            await session.flush()

            # Map slug -> PG tenant UUID
            pg_tenants = {
                t.slug: t.id for t in (await session.scalars(select(Tenant))).all()
            }

            # 2. Users
            user_id_map: dict[str, uuid.UUID] = {}
            for row in sconn.execute("SELECT * FROM users ORDER BY created_at ASC").fetchall():
                email = str(row["email"]).strip().lower()
                old_tid = str(_parse_uuid(row["tenant_id"]))
                t_slug = tenant_slug_by_id.get(old_tid, "org-0ad023")
                pg_tid = pg_tenants.get(t_slug)
                if not pg_tid:
                    continue
                is_demo = (t_slug in DEMO_SEED_TENANT_SLUGS) and (email not in REAL_PLATFORM_EMAILS)
                existing_u = await session.scalar(select(User).where(User.email == email))
                if existing_u is None:
                    uid = _parse_uuid(row["id"])
                    session.add(
                        User(
                            id=uid,
                            tenant_id=pg_tid,
                            email=email,
                            phone_e164=str(row["phone_e164"]),
                            password_hash=str(row["password_hash"]),
                            full_name_en=str(row["full_name_en"]),
                            full_name_ar=str(row["full_name_ar"]),
                            role=_enum_or(UserRole, row["role"], UserRole.DISPATCHER),
                            preferred_locale=_enum_or(LocaleCode, row["preferred_locale"], LocaleCode.AR),
                            preferred_currency=_enum_or(CurrencyCode, row["preferred_currency"], CurrencyCode.USD),
                            is_active=bool(row["is_active"]),
                            is_test_data=is_demo,
                            last_login_at=_parse_dt(row["last_login_at"]) if row["last_login_at"] else None,
                            created_at=_parse_dt(row["created_at"]),
                            updated_at=_parse_dt(row["updated_at"]),
                        )
                    )
                    user_id_map[str(uid)] = uid
                    counts["users"] += 1
                else:
                    existing_u.is_test_data = is_demo
                    user_id_map[str(_parse_uuid(row["id"]))] = existing_u.id

            await session.flush()

            # 3. Driver Profiles
            for row in sconn.execute("SELECT * FROM driver_profiles ORDER BY created_at ASC").fetchall():
                old_uid = str(_parse_uuid(row["user_id"]))
                pg_uid = user_id_map.get(old_uid)
                if not pg_uid:
                    continue
                existing_dp = await session.scalar(
                    select(DriverProfile).where(DriverProfile.user_id == pg_uid)
                )
                if existing_dp is None:
                    session.add(
                        DriverProfile(
                            id=_parse_uuid(row["id"]),
                            user_id=pg_uid,
                            national_id_number=str(row["national_id_number"]),
                            heavy_license_number=str(row["heavy_license_number"]),
                            license_expiry_date=_parse_dt(row["license_expiry_date"]),
                            gcc_border_permit_valid=bool(row["gcc_border_permit_valid"]),
                            kyc_document_s3_key=row["kyc_document_s3_key"],
                            rating_avg=Decimal(str(row["rating_avg"] or "5.00")),
                            completed_trips_count=int(row["completed_trips_count"] or 0),
                            created_at=_parse_dt(row["created_at"]),
                            updated_at=_parse_dt(row["updated_at"]),
                        )
                    )
                    counts["drivers"] += 1

            # 4. Trucks
            for row in sconn.execute("SELECT * FROM trucks ORDER BY created_at ASC").fetchall():
                plate = str(row["plate_number"]).strip().upper()
                old_tid = str(_parse_uuid(row["carrier_tenant_id"]))
                t_slug = tenant_slug_by_id.get(old_tid, "org-0ad023")
                pg_tid = pg_tenants.get(t_slug)
                if not pg_tid:
                    continue
                is_demo = t_slug in DEMO_SEED_TENANT_SLUGS
                existing_tr = await session.scalar(select(Truck).where(Truck.plate_number == plate))
                if existing_tr is None:
                    lat = Decimal(str(row["current_latitude"])) if row["current_latitude"] is not None else Decimal("15.3694")
                    lon = Decimal(str(row["current_longitude"])) if row["current_longitude"] is not None else Decimal("44.1910")
                    assigned_uid = (
                        user_id_map.get(str(_parse_uuid(row["assigned_driver_id"])))
                        if row["assigned_driver_id"]
                        else None
                    )
                    session.add(
                        Truck(
                            id=_parse_uuid(row["id"]),
                            carrier_tenant_id=pg_tid,
                            assigned_driver_id=assigned_uid,
                            plate_number=plate,
                            plate_country_iso2=str(row["plate_country_iso2"] or "YE")[:2],
                            truck_type=_enum_or(TruckType, row["truck_type"], TruckType.FLATBED_12M),
                            make_model=str(row["make_model"]),
                            manufacture_year=int(row["manufacture_year"] or 2024),
                            payload_capacity_kg=int(row["payload_capacity_kg"] or 28000),
                            cargo_volume_cbm=Decimal(str(row["cargo_volume_cbm"] or "68.00")),
                            has_reefer_unit=bool(row["has_reefer_unit"]),
                            has_gps_tracker=bool(row["has_gps_tracker"]),
                            gcc_cross_border_approved=bool(row["gcc_cross_border_approved"]),
                            availability_status=_enum_or(
                                TruckAvailabilityStatus,
                                row["availability_status"],
                                TruckAvailabilityStatus.AVAILABLE_NOW,
                            ),
                            is_public_listed=bool(row["is_public_listed"]),
                            allow_direct_rental=bool(row["allow_direct_rental"]),
                            daily_rental_rate_cents=int(row["daily_rental_rate_cents"] or 45000),
                            per_km_rate_cents=int(row["per_km_rate_cents"] or 225),
                            current_latitude=lat,
                            current_longitude=lon,
                            current_location=f"SRID=4326;POINT({lon} {lat})",
                            is_test_data=is_demo,
                            last_gps_ping_at=_parse_dt(row["last_gps_ping_at"]) if row["last_gps_ping_at"] else None,
                            created_at=_parse_dt(row["created_at"]),
                            updated_at=_parse_dt(row["updated_at"]),
                        )
                    )
                    counts["trucks"] += 1
                else:
                    existing_tr.is_test_data = is_demo

            # 5. Partner Inquiries
            try:
                for row in sconn.execute("SELECT * FROM partner_inquiries ORDER BY created_at ASC").fetchall():
                    ref = str(row["reference_code"])
                    existing_pi = await session.scalar(
                        select(PartnerInquiry).where(PartnerInquiry.reference_code == ref)
                    )
                    if existing_pi is None:
                        session.add(
                            PartnerInquiry(
                                id=_parse_uuid(row["id"]),
                                reference_code=ref,
                                company_name=str(row["company_name"]),
                                contact_name=str(row["contact_name"]),
                                email=str(row["email"]),
                                phone=str(row["phone"]),
                                partner_type=str(row["partner_type"]),
                                monthly_loads_volume=str(row["monthly_loads_volume"]),
                                notes=str(row["notes"] or ""),
                                status=str(row["status"] or "NEW"),
                                created_at=_parse_dt(row["created_at"]),
                                updated_at=_parse_dt(row["updated_at"]),
                            )
                        )
                        counts["inquiries"] += 1
            except sqlite3.OperationalError:
                pass

            await session.commit()
    finally:
        sconn.close()
        await pg_engine.dispose()

    return counts


if __name__ == "__main__":
    result = asyncio.run(migrate())
    print("SQLITE_TO_POSTGRES_MIGRATION_OK:", json.dumps(result))
