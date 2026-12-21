import asyncio, os, uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from dotenv import load_dotenv
from geoalchemy2 import Geography
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles

load_dotenv()
compiles(Geography, "sqlite")(lambda e, c, **kw: "TEXT")
compiles(JSONB, "sqlite")(lambda e, c, **kw: "JSON")

from apps.api_python.models import (
    Base, CurrencyCode, LocaleCode, LogisticsHub, Shipment, ShipmentStatus,
    Tenant, TenantType, Truck, TruckAvailabilityStatus, TruckType, User, UserRole, YEMEN_GCC_HUBS_SEED
)

async def seed():
    if os.getenv("TRUCKER_ALLOW_DEMO_SEED", "").strip() != "1":
        raise RuntimeError(
            "Demo Yemen/GCC seeding is disabled in production. "
            "Set TRUCKER_ALLOW_DEMO_SEED=1 explicitly in a non-production environment to run this script."
        )
    engine = create_async_engine(os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./trucker_local.db"))
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)() as db:
        if await db.scalar(select(Tenant).limit(1)):
            print("Already seeded."); return await engine.dispose()
        now = datetime.now(timezone.utc)
        hubs = {}
        for h in YEMEN_GCC_HUBS_SEED:
            obj = LogisticsHub(id=uuid.uuid4(), code=h["code"], name_en=h["name_en"], name_ar=h["name_ar"], country_iso2=h["country_iso2"], hub_type=h["hub_type"], latitude=h["latitude"], longitude=h["longitude"], is_border_crossing=h.get("is_border_crossing", False))
            db.add(obj); hubs[obj.code] = obj
        await db.flush()
        hid = lambda c: hubs[c].id if c in hubs else None
        t1 = Tenant(id=uuid.uuid4(), slug="al-saeed-ye", name_en="Al-Saeed Overland Transport", name_ar="شركة السعيد للنقل البري", tenant_type=TenantType.CARRIER, default_currency=CurrencyCode.YER_SANAA, default_locale=LocaleCode.AR, kyc_verified=True, is_active=True, branding_config={})
        t2 = Tenant(id=uuid.uuid4(), slug="aden-gulf-ye", name_en="Aden Gulf Heavy Haulage", name_ar="نقليات خليج عدن الثقيلة", tenant_type=TenantType.CARRIER, default_currency=CurrencyCode.YER_ADEN, default_locale=LocaleCode.AR, kyc_verified=True, is_active=True, branding_config={})
        t3 = Tenant(id=uuid.uuid4(), slug="al-wadeeah-sa", name_en="Al-Wadeeah Cross-Border", name_ar="لوجستيات الوديعة العابرة", tenant_type=TenantType.CARRIER, default_currency=CurrencyCode.SAR, default_locale=LocaleCode.AR, kyc_verified=True, is_active=True, branding_config={})
        t4 = Tenant(id=uuid.uuid4(), slug="red-sea-imports", name_en="Red Sea Food & Grain", name_ar="شركة البحر الأحمر للاستيراد", tenant_type=TenantType.SHIPPER, default_currency=CurrencyCode.USD, default_locale=LocaleCode.AR, kyc_verified=True, is_active=True, branding_config={})
        db.add_all([t1, t2, t3, t4]); await db.flush()
        d1 = User(id=uuid.uuid4(), tenant_id=t1.id, email="tariq@alsaeed-ye.com", phone_e164="+967771234501", password_hash="x", full_name_en="Tariq Al-Ansi", full_name_ar="طارق العنسي", role=UserRole.DRIVER, preferred_locale=LocaleCode.AR, preferred_currency=CurrencyCode.YER_SANAA, is_active=True)
        d2 = User(id=uuid.uuid4(), tenant_id=t2.id, email="salem@adengulf-ye.com", phone_e164="+967734567802", password_hash="x", full_name_en="Salem Ba-Wazir", full_name_ar="سالم باوزير", role=UserRole.DRIVER, preferred_locale=LocaleCode.AR, preferred_currency=CurrencyCode.YER_ADEN, is_active=True)
        d3 = User(id=uuid.uuid4(), tenant_id=t3.id, email="fahad@alwadeeah-sa.com", phone_e164="+966501234503", password_hash="x", full_name_en="Fahad Al-Qahtani", full_name_ar="فهد القحطاني", role=UserRole.DRIVER, preferred_locale=LocaleCode.AR, preferred_currency=CurrencyCode.SAR, is_active=True)
        db.add_all([d1, d2, d3]); await db.flush()
        db.add_all([
            Truck(id=uuid.uuid4(), carrier_tenant_id=t1.id, assigned_driver_id=d1.id, home_hub_id=hid("YE-SAH"), plate_number="YE-SAN-41092", plate_country_iso2="YE", truck_type=TruckType.FLATBED_12M, make_model="Mercedes Actros 3340", manufacture_year=2022, payload_capacity_kg=30000, cargo_volume_cbm=Decimal("68.0"), has_reefer_unit=False, has_gps_tracker=True, gcc_cross_border_approved=True, availability_status=TruckAvailabilityStatus.AVAILABLE_NOW, available_from_at=now, is_public_listed=True, allow_direct_rental=True, daily_rental_rate_cents=42000, per_km_rate_cents=210, current_latitude=15.3694, current_longitude=44.1910, last_gps_ping_at=now),
            Truck(id=uuid.uuid4(), carrier_tenant_id=t2.id, assigned_driver_id=d2.id, home_hub_id=hid("YE-ADE"), plate_number="YE-ADE-88214", plate_country_iso2="YE", truck_type=TruckType.REEFER_53, make_model="Volvo FH16 540 Reefer", manufacture_year=2023, payload_capacity_kg=26000, cargo_volume_cbm=Decimal("82.0"), has_reefer_unit=True, has_gps_tracker=True, gcc_cross_border_approved=True, availability_status=TruckAvailabilityStatus.AVAILABLE_NOW, available_from_at=now, is_public_listed=True, allow_direct_rental=True, daily_rental_rate_cents=55000, per_km_rate_cents=260, current_latitude=12.7855, current_longitude=45.0187, last_gps_ping_at=now),
            Truck(id=uuid.uuid4(), carrier_tenant_id=t3.id, assigned_driver_id=d3.id, home_hub_id=hid("YE-WAD"), plate_number="SA-RYD-7741", plate_country_iso2="SA", truck_type=TruckType.CURTAINSIDE, make_model="Scania R450 Highline", manufacture_year=2024, payload_capacity_kg=28500, cargo_volume_cbm=Decimal("76.0"), has_reefer_unit=False, has_gps_tracker=True, gcc_cross_border_approved=True, availability_status=TruckAvailabilityStatus.AVAILABLE_SOON, available_from_at=now+timedelta(hours=3), is_public_listed=True, allow_direct_rental=True, daily_rental_rate_cents=48000, per_km_rate_cents=235, current_latitude=15.9633, current_longitude=47.0672, last_gps_ping_at=now),
            Shipment(id=uuid.uuid4(), reference_code="TRK-YE-2026-1001", shipper_tenant_id=t4.id, origin_hub_id=hid("YE-HOD"), destination_hub_id=hid("YE-SAH"), origin_address_en="Al Hudaydah Port Berth 4", origin_address_ar="ميناء الحديدة رصيف 4", destination_address_en="Sana'a Industrial Zone", destination_address_ar="المنطقة الصناعية صنعاء", title_en="24 Pallets Wheat Flour & Sugar", title_ar="24 طبلية دقيق قمح وسكر", commodity_category="FOOD_GRAIN", required_truck_type=TruckType.FLATBED_12M, cargo_weight_kg=24000, cargo_volume_cbm=Decimal("58.0"), requires_temperature_control=False, estimated_distance_km=226, pickup_window_start=now+timedelta(hours=6), pickup_window_end=now+timedelta(hours=18), delivery_deadline_at=now+timedelta(days=2), status=ShipmentStatus.PUBLISHED, is_public_marketplace=True, mask_contact_for_guests=True, shipper_contact_phone="+967777889900", consignee_contact_phone="+967771122334", target_rate_cents=145000, display_currency=CurrencyCode.USD),
            Shipment(id=uuid.uuid4(), reference_code="TRK-GCC-2026-1002", shipper_tenant_id=t4.id, origin_hub_id=hid("SA-JED"), destination_hub_id=hid("YE-ADE"), origin_address_en="Jeddah Islamic Port", origin_address_ar="ميناء جدة الإسلامي", destination_address_en="Aden Free Zone Warehouse B12", destination_address_ar="المنطقة الحرة عدن مستودع B12", title_en="Chilled Pharmaceuticals (+4C)", title_ar="أدوية ومشتقات ألبان مبردة", commodity_category="PHARMA", required_truck_type=TruckType.REEFER_53, cargo_weight_kg=19500, cargo_volume_cbm=Decimal("74.0"), requires_temperature_control=True, target_temp_celsius=Decimal("4.0"), estimated_distance_km=1680, pickup_window_start=now+timedelta(hours=12), pickup_window_end=now+timedelta(days=1), delivery_deadline_at=now+timedelta(days=4), status=ShipmentStatus.PUBLISHED, is_public_marketplace=True, mask_contact_for_guests=True, shipper_contact_phone="+966509988776", consignee_contact_phone="+967733445566", target_rate_cents=380000, display_currency=CurrencyCode.SAR),
        ])
        await db.commit()
        print("SUCCESS: Seeded 20 Hubs, 4 Tenants, 3 Drivers, 3 Trucks, and 2 Live Shipments!")
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(seed())