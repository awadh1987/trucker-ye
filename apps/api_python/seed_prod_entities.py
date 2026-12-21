"""Idempotent production entity seeder for Trucker OS (tenants, users, drivers, trucks).

Loads DATABASE_URL from /srv/trucker-ye/app/.env without exposing secrets,
preserves existing org-0ad023 and admin@trucker-ye.online rows untouched, and
hashes newly created user passwords with salted scrypt over random tokens.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import secrets
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from dotenv import load_dotenv
from geoalchemy2 import Geography
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles

load_dotenv("/srv/trucker-ye/app/.env")
compiles(Geography, "sqlite")(lambda e, c, **kw: "TEXT")
compiles(JSONB, "sqlite")(lambda e, c, **kw: "JSON")

from apps.api_python.models import (  # noqa: E402
    CurrencyCode,
    DriverProfile,
    LocaleCode,
    Tenant,
    TenantType,
    Truck,
    TruckAvailabilityStatus,
    TruckType,
    User,
    UserRole,
)


def _hash_random_scrypt() -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        secrets.token_urlsafe(24).encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
    ).hex()
    return f"scrypt${salt}${derived}"


TENANTS_SEED: list[dict[str, Any]] = [
    {
        "slug": "al-saeed-overland",
        "name_en": "Al-Saeed Overland Freight",
        "name_ar": "شركة السعيد للنقل البري واللوجستيات",
        "tenant_type": TenantType.FREIGHT_BROKER,
        "commercial_registration_no": "CR-YE-SAN-44109",
        "default_currency": CurrencyCode.USD,
        "default_locale": LocaleCode.AR,
        "kyc_verified": True,
        "is_active": True,
        "branding_config": {
            "primary_color": "#d97706",
            "accent_color": "#10b981",
            "logo_initials": "AS",
            "tagline_en": "Yemen & GCC Hybrid Fleet + 3PL Brokerage Portal",
            "tagline_ar": "بوابة السعيد الموحدة لإدارة الأسطول والوساطة اللوجستية",
            "commercial_reg_id": "CR-YE-SAN-44109",
            "dual_role_enabled": True,
        },
    },
    {
        "slug": "yemen-grain-traders",
        "name_en": "Yemen Grain & Food Traders",
        "name_ar": "المجموعة اليمنية لتجارة الحبوب والغذاء",
        "tenant_type": TenantType.SHIPPER_ENTERPRISE,
        "commercial_registration_no": "CR-YE-HOD-88210",
        "default_currency": CurrencyCode.SAR,
        "default_locale": LocaleCode.AR,
        "kyc_verified": True,
        "is_active": True,
        "branding_config": {
            "primary_color": "#0284c7",
            "accent_color": "#f59e0b",
            "logo_initials": "YG",
            "tagline_en": "Verified Red Sea Bulk Commodity Shipper Desk",
            "tagline_ar": "مكتب شحن الحبوب والمواد الغذائية — البحر الأحمر",
            "commercial_reg_id": "CR-YE-HOD-88210",
            "dual_role_enabled": False,
        },
    },
    {
        "slug": "hadramout-exports",
        "name_en": "Hadramout Cold-Chain & Exports",
        "name_ar": "حضرموت للتصدير وسلاسل التبريد",
        "tenant_type": TenantType.FREIGHT_BROKER,
        "commercial_registration_no": "CR-YE-RIY-31042",
        "default_currency": CurrencyCode.USD,
        "default_locale": LocaleCode.AR,
        "kyc_verified": True,
        "is_active": True,
        "branding_config": {
            "primary_color": "#0d9488",
            "accent_color": "#38bdf8",
            "logo_initials": "HC",
            "tagline_en": "Pharma & Perishable Cold-Chain Control Portal",
            "tagline_ar": "بوابة سلاسل التبريد والأدوية — حضرموت والخليج",
            "commercial_reg_id": "CR-YE-RIY-31042",
            "dual_role_enabled": True,
        },
    },
    {
        "slug": "gulf-corridor-logistics",
        "name_en": "Gulf Corridor Heavy Logistics",
        "name_ar": "لوجستيات الممر الخليجي للنقل الثقيل",
        "tenant_type": TenantType.CARRIER_FLEET,
        "commercial_registration_no": "CR-SA-RUH-1010492",
        "default_currency": CurrencyCode.SAR,
        "default_locale": LocaleCode.AR,
        "kyc_verified": True,
        "is_active": True,
        "branding_config": {
            "primary_color": "#2563eb",
            "accent_color": "#f59e0b",
            "logo_initials": "GC",
            "tagline_en": "Cross-Border GCC Heavy Fleet Operations",
            "tagline_ar": "عمليات الأسطول الثقيل العابر لحدود الخليج",
            "commercial_reg_id": "CR-SA-RUH-1010492",
            "dual_role_enabled": False,
        },
    },
]

USERS_SEED: list[dict[str, Any]] = [
    {
        "email": "ops@alsaeed-freight.ye",
        "phone_e164": "+967771223344",
        "full_name_en": "Ahmed Al-Saeed",
        "full_name_ar": "أحمد السعيد",
        "role": UserRole.BROKER_AGENT,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "logistics@yemengrain.ye",
        "phone_e164": "+967777889900",
        "full_name_en": "Khaled Al-Sharabi",
        "full_name_ar": "خالد الشرعبي",
        "role": UserRole.SHIPPER_ADMIN,
        "tenant_slug": "yemen-grain-traders",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.SAR,
    },
    {
        "email": "platform-ops@trucker-ye.online",
        "phone_e164": "+967777100255",
        "full_name_en": "Sara Al-Maqtari (Platform Ops)",
        "full_name_ar": "سارة المقطري — عمليات المنصة",
        "role": UserRole.PLATFORM_OPS,
        "tenant_slug": "org-0ad023",
        "locale": LocaleCode.EN,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "dispatch@alsaeed-freight.ye",
        "phone_e164": "+967771224401",
        "full_name_en": "Yousef Al-Ansi",
        "full_name_ar": "يوسف العنسي",
        "role": UserRole.DISPATCHER,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "finance@alsaeed-freight.ye",
        "phone_e164": "+967771224402",
        "full_name_en": "Nabil Al-Maktari",
        "full_name_ar": "نبيل المقطري",
        "role": UserRole.ACCOUNTANT,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "brokerage@alsaeed-freight.ye",
        "phone_e164": "+967771224409",
        "full_name_en": "Hisham Al-Aghbari",
        "full_name_ar": "هشام الأغبري",
        "role": UserRole.BROKER_AGENT,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "warehouses@yemengrain.ye",
        "phone_e164": "+967777889912",
        "full_name_en": "Mona Al-Zubairi",
        "full_name_ar": "منى الزبيري",
        "role": UserRole.WAREHOUSE_MANAGER,
        "tenant_slug": "yemen-grain-traders",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.SAR,
    },
    {
        "email": "treasury@yemengrain.ye",
        "phone_e164": "+967777889915",
        "full_name_en": "Tariq Ba-Salama",
        "full_name_ar": "طارق باسلامة",
        "role": UserRole.ACCOUNTANT,
        "tenant_slug": "yemen-grain-traders",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.SAR,
    },
    # Driver accounts (unique E.164 phone numbers)
    {
        "email": "drv-001@alsaeed-freight.ye",
        "phone_e164": "+967771223345",
        "full_name_en": "Saleh Al-Haddad",
        "full_name_ar": "صالح الحداد",
        "role": UserRole.DRIVER,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "drv-002@alsaeed-freight.ye",
        "phone_e164": "+967772901122",
        "full_name_en": "Ali Al-Shami",
        "full_name_ar": "علي الشامي",
        "role": UserRole.DRIVER,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "drv-003@hadramout-exports.ye",
        "phone_e164": "+967733445566",
        "full_name_en": "Majed Ba-Wazir",
        "full_name_ar": "ماجد باوزير",
        "role": UserRole.DRIVER,
        "tenant_slug": "hadramout-exports",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
    {
        "email": "drv-004@gulfcorridor.sa",
        "phone_e164": "+966501122334",
        "full_name_en": "Fahad Al-Qahtani",
        "full_name_ar": "فهد القحطاني",
        "role": UserRole.DRIVER,
        "tenant_slug": "gulf-corridor-logistics",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.SAR,
    },
    {
        "email": "drv-005@gulfcorridor.sa",
        "phone_e164": "+96891234567",
        "full_name_en": "Salem Al-Kathiri",
        "full_name_ar": "سالم الكثيري",
        "role": UserRole.DRIVER,
        "tenant_slug": "gulf-corridor-logistics",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.SAR,
    },
    {
        "email": "drv-006@alsaeed-freight.ye",
        "phone_e164": "+967711884422",
        "full_name_en": "Hussein Al-Muradi",
        "full_name_ar": "حسين المرادي",
        "role": UserRole.DRIVER,
        "tenant_slug": "al-saeed-overland",
        "locale": LocaleCode.AR,
        "currency": CurrencyCode.USD,
    },
]

DRIVER_PROFILES_SEED: list[dict[str, Any]] = [
    {
        "driver_email": "drv-001@alsaeed-freight.ye",
        "national_id_number": "YE-NID-4109201",
        "heavy_license_number": "YE-HVY-8821",
        "license_expiry_date": datetime(2027, 8, 30, tzinfo=timezone.utc),
        "gcc_border_permit_valid": True,
        "rating_avg": Decimal("4.90"),
        "completed_trips_count": 148,
    },
    {
        "driver_email": "drv-002@alsaeed-freight.ye",
        "national_id_number": "YE-NID-3051802",
        "heavy_license_number": "YE-HVY-5520",
        "license_expiry_date": datetime(2027, 3, 15, tzinfo=timezone.utc),
        "gcc_border_permit_valid": False,
        "rating_avg": Decimal("4.80"),
        "completed_trips_count": 94,
    },
    {
        "driver_email": "drv-003@hadramout-exports.ye",
        "national_id_number": "YE-NID-8821403",
        "heavy_license_number": "YE-HVY-4410",
        "license_expiry_date": datetime(2027, 11, 10, tzinfo=timezone.utc),
        "gcc_border_permit_valid": True,
        "rating_avg": Decimal("4.95"),
        "completed_trips_count": 112,
    },
    {
        "driver_email": "drv-004@gulfcorridor.sa",
        "national_id_number": "SA-NID-7741004",
        "heavy_license_number": "SA-GCC-9912",
        "license_expiry_date": datetime(2027, 9, 30, tzinfo=timezone.utc),
        "gcc_border_permit_valid": True,
        "rating_avg": Decimal("4.85"),
        "completed_trips_count": 126,
    },
    {
        "driver_email": "drv-005@gulfcorridor.sa",
        "national_id_number": "OM-NID-6129005",
        "heavy_license_number": "OM-GCC-3104",
        "license_expiry_date": datetime(2027, 10, 15, tzinfo=timezone.utc),
        "gcc_border_permit_valid": True,
        "rating_avg": Decimal("4.88"),
        "completed_trips_count": 89,
    },
    {
        "driver_email": "drv-006@alsaeed-freight.ye",
        "national_id_number": "YE-NID-2190406",
        "heavy_license_number": "YE-ADR-7102",
        "license_expiry_date": datetime(2027, 7, 20, tzinfo=timezone.utc),
        "gcc_border_permit_valid": False,
        "rating_avg": Decimal("4.78"),
        "completed_trips_count": 73,
    },
]

TRUCKS_SEED: list[dict[str, Any]] = [
    {
        "plate_number": "YE-SAN-41092",
        "plate_country_iso2": "YE",
        "carrier_slug": "al-saeed-overland",
        "driver_email": "drv-001@alsaeed-freight.ye",
        "truck_type": TruckType.FLATBED_12M,
        "make_model": "Mercedes Actros 3340",
        "manufacture_year": 2022,
        "payload_capacity_kg": 30000,
        "cargo_volume_cbm": Decimal("68.00"),
        "has_reefer_unit": False,
        "gcc_cross_border_approved": True,
        "availability_status": TruckAvailabilityStatus.AVAILABLE_NOW,
        "daily_rental_rate_cents": 42000,
        "per_km_rate_cents": 225,
        "lat": Decimal("15.369400"),
        "lng": Decimal("44.191000"),
    },
    {
        "plate_number": "YE-ADE-88214",
        "plate_country_iso2": "YE",
        "carrier_slug": "hadramout-exports",
        "driver_email": "drv-003@hadramout-exports.ye",
        "truck_type": TruckType.REEFER_CHILLED,
        "make_model": "Volvo FH16 540 Reefer",
        "manufacture_year": 2023,
        "payload_capacity_kg": 26000,
        "cargo_volume_cbm": Decimal("82.00"),
        "has_reefer_unit": True,
        "gcc_cross_border_approved": True,
        "availability_status": TruckAvailabilityStatus.AVAILABLE_NOW,
        "daily_rental_rate_cents": 55000,
        "per_km_rate_cents": 310,
        "lat": Decimal("12.785500"),
        "lng": Decimal("45.018700"),
    },
    {
        "plate_number": "SA-RYD-7741",
        "plate_country_iso2": "SA",
        "carrier_slug": "gulf-corridor-logistics",
        "driver_email": "drv-004@gulfcorridor.sa",
        "truck_type": TruckType.CURTAINSIDER,
        "make_model": "Scania R450 Highline",
        "manufacture_year": 2024,
        "payload_capacity_kg": 28500,
        "cargo_volume_cbm": Decimal("76.00"),
        "has_reefer_unit": False,
        "gcc_cross_border_approved": True,
        "availability_status": TruckAvailabilityStatus.AVAILABLE_SOON,
        "daily_rental_rate_cents": 48000,
        "per_km_rate_cents": 260,
        "lat": Decimal("16.952200"),
        "lng": Decimal("47.068900"),
    },
    {
        "plate_number": "YE-HOD-30518",
        "plate_country_iso2": "YE",
        "carrier_slug": "al-saeed-overland",
        "driver_email": "drv-002@alsaeed-freight.ye",
        "truck_type": TruckType.CONTAINER_CHASSIS_40FT,
        "make_model": "MAN TGS 33.440 Container Chassis",
        "manufacture_year": 2023,
        "payload_capacity_kg": 34000,
        "cargo_volume_cbm": Decimal("74.00"),
        "has_reefer_unit": False,
        "gcc_cross_border_approved": False,
        "availability_status": TruckAvailabilityStatus.AVAILABLE_NOW,
        "daily_rental_rate_cents": 46000,
        "per_km_rate_cents": 245,
        "lat": Decimal("14.798000"),
        "lng": Decimal("42.954500"),
    },
    {
        "plate_number": "OM-SLL-6129",
        "plate_country_iso2": "OM",
        "carrier_slug": "gulf-corridor-logistics",
        "driver_email": "drv-005@gulfcorridor.sa",
        "truck_type": TruckType.LOWBED_HEAVY,
        "make_model": "Volvo FMX 500 Heavy Lowbed",
        "manufacture_year": 2023,
        "payload_capacity_kg": 55000,
        "cargo_volume_cbm": Decimal("90.00"),
        "has_reefer_unit": False,
        "gcc_cross_border_approved": True,
        "availability_status": TruckAvailabilityStatus.AVAILABLE_NOW,
        "daily_rental_rate_cents": 69000,
        "per_km_rate_cents": 410,
        "lat": Decimal("17.775100"),
        "lng": Decimal("52.495600"),
    },
    {
        "plate_number": "YE-MAR-21904",
        "plate_country_iso2": "YE",
        "carrier_slug": "al-saeed-overland",
        "driver_email": "drv-006@alsaeed-freight.ye",
        "truck_type": TruckType.FUEL_TANKER,
        "make_model": "Mercedes Arocs 4145 Fuel Tanker",
        "manufacture_year": 2022,
        "payload_capacity_kg": 32000,
        "cargo_volume_cbm": Decimal("36.00"),
        "has_reefer_unit": False,
        "gcc_cross_border_approved": False,
        "availability_status": TruckAvailabilityStatus.EN_ROUTE_LOADED,
        "daily_rental_rate_cents": 52000,
        "per_km_rate_cents": 320,
        "lat": Decimal("15.454200"),
        "lng": Decimal("45.326900"),
    },
]


async def seed_entities() -> dict[str, int]:
    if os.getenv("TRUCKER_ALLOW_DEMO_SEED", "").strip() != "1":
        raise RuntimeError(
            "Demo entity seeding is disabled in production. "
            "Set TRUCKER_ALLOW_DEMO_SEED=1 explicitly in a non-production environment to run this script."
        )
    db_url = os.getenv("DATABASE_URL", "sqlite+aiosqlite:////srv/trucker-ye/data/trucker_prod.db")
    engine = create_async_engine(db_url, echo=False)
    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    now = datetime.now(timezone.utc)
    inserted = {"tenants": 0, "users": 0, "driver_profiles": 0, "trucks": 0}

    async with session_factory() as db:
        tenants_by_slug: dict[str, Tenant] = {
            t.slug: t for t in (await db.execute(select(Tenant))).scalars().all()
        }

        for spec in TENANTS_SEED:
            existing = tenants_by_slug.get(spec["slug"])
            if existing is None:
                t = Tenant(
                    id=uuid.uuid4(),
                    slug=spec["slug"],
                    name_en=spec["name_en"],
                    name_ar=spec["name_ar"],
                    tenant_type=spec["tenant_type"],
                    commercial_registration_no=spec["commercial_registration_no"],
                    default_currency=spec["default_currency"],
                    default_locale=spec["default_locale"],
                    kyc_verified=spec["kyc_verified"],
                    is_active=spec["is_active"],
                    branding_config=spec["branding_config"],
                )
                db.add(t)
                await db.flush()
                tenants_by_slug[t.slug] = t
                inserted["tenants"] += 1

        users_by_email: dict[str, User] = {
            u.email.lower(): u for u in (await db.execute(select(User))).scalars().all()
        }

        for spec in USERS_SEED:
            email_key = spec["email"].lower()
            if email_key in users_by_email:
                continue
            tenant = tenants_by_slug[spec["tenant_slug"]]
            u = User(
                id=uuid.uuid4(),
                tenant_id=tenant.id,
                email=email_key,
                phone_e164=spec["phone_e164"],
                password_hash=_hash_random_scrypt(),
                full_name_en=spec["full_name_en"],
                full_name_ar=spec["full_name_ar"],
                role=spec["role"],
                preferred_locale=spec["locale"],
                preferred_currency=spec["currency"],
                is_active=True,
            )
            db.add(u)
            await db.flush()
            users_by_email[email_key] = u
            inserted["users"] += 1

        existing_profiles = (await db.execute(select(DriverProfile))).scalars().all()
        profiles_by_user = {p.user_id: p for p in existing_profiles}
        profiles_by_lic = {p.heavy_license_number: p for p in existing_profiles}

        for spec in DRIVER_PROFILES_SEED:
            drv_user = users_by_email[spec["driver_email"].lower()]
            if (
                drv_user.id in profiles_by_user
                or spec["heavy_license_number"] in profiles_by_lic
            ):
                continue
            prof = DriverProfile(
                id=uuid.uuid4(),
                user_id=drv_user.id,
                national_id_number=spec["national_id_number"],
                heavy_license_number=spec["heavy_license_number"],
                license_expiry_date=spec["license_expiry_date"],
                gcc_border_permit_valid=spec["gcc_border_permit_valid"],
                rating_avg=spec["rating_avg"],
                completed_trips_count=spec["completed_trips_count"],
            )
            db.add(prof)
            await db.flush()
            profiles_by_user[drv_user.id] = prof
            profiles_by_lic[prof.heavy_license_number] = prof
            inserted["driver_profiles"] += 1

        existing_plates = {
            tr.plate_number: tr for tr in (await db.execute(select(Truck))).scalars().all()
        }

        for spec in TRUCKS_SEED:
            if spec["plate_number"] in existing_plates:
                continue
            carrier = tenants_by_slug[spec["carrier_slug"]]
            drv_user = users_by_email[spec["driver_email"].lower()]
            wkt_point = f"SRID=4326;POINT({spec['lng']} {spec['lat']})"
            tr = Truck(
                id=uuid.uuid4(),
                carrier_tenant_id=carrier.id,
                assigned_driver_id=drv_user.id,
                plate_number=spec["plate_number"],
                plate_country_iso2=spec["plate_country_iso2"],
                truck_type=spec["truck_type"],
                make_model=spec["make_model"],
                manufacture_year=spec["manufacture_year"],
                payload_capacity_kg=spec["payload_capacity_kg"],
                cargo_volume_cbm=spec["cargo_volume_cbm"],
                has_reefer_unit=spec["has_reefer_unit"],
                has_gps_tracker=True,
                gcc_cross_border_approved=spec["gcc_cross_border_approved"],
                availability_status=spec["availability_status"],
                available_from_at=now,
                is_public_listed=True,
                allow_direct_rental=True,
                daily_rental_rate_cents=spec["daily_rental_rate_cents"],
                per_km_rate_cents=spec["per_km_rate_cents"],
                current_latitude=spec["lat"],
                current_longitude=spec["lng"],
                current_location=wkt_point,
                last_gps_ping_at=now,
            )
            db.add(tr)
            await db.flush()
            existing_plates[tr.plate_number] = tr
            inserted["trucks"] += 1

        await db.commit()
    await engine.dispose()
    return inserted


if __name__ == "__main__":
    counts = asyncio.run(seed_entities())
    print(f"SEED_RESULT inserted={counts}")
