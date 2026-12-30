"""Trucker OS (trucker-ye.online) — Phase 3 Omni-Search & Regional Geospatial Engine.

Implements:
- Unified omni-search (GET /v2/search/omni) across truck plate/ID/VIN/make, driver/shipper name,
  truck type, and load status
- Built-in 20-location Yemen & Regional GCC Logistics Gazetteer
- PostGIS radius filtering (ST_DWithin) returning live GeoJSON FeatureCollection for maps
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Final

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import (
    LocaleCode,
    Shipment,
    ShipmentStatus,
    Tenant,
    Truck,
    TruckType,
    User,
    get_async_session,
)

router = APIRouter(tags=["Omni-Search & Geospatial"])


# ==============================================================================
# Built-In 20-Location Yemen & Regional GCC Logistics Gazetteer
# ==============================================================================


@dataclass(frozen=True, slots=True)
class GazetteerLocation:
    """Built-in strategic corridor hub with exact WGS84 coordinates."""

    code: str
    name_en: str
    name_ar: str
    country_iso2: str
    facility_type: str
    latitude: float
    longitude: float


YEMEN_GCC_GAZETTEER: Final[tuple[GazetteerLocation, ...]] = (
    GazetteerLocation("YE-SAH", "Sana'a", "صنعاء", "YE", "INLAND_HUB", 15.369445, 44.191006),
    GazetteerLocation("YE-ADE", "Aden", "عدن", "YE", "SEAPORT", 12.785497, 45.018654),
    GazetteerLocation("YE-HOD", "Al Hudaydah", "الحديدة", "YE", "SEAPORT", 14.797971, 42.954517),
    GazetteerLocation("YE-TAI", "Taiz", "تعز", "YE", "INLAND_HUB", 13.577890, 44.017799),
    GazetteerLocation("YE-RIY", "Al Mukalla", "المكلا", "YE", "SEAPORT", 14.542480, 49.124241),
    GazetteerLocation("YE-IBB", "Ibb", "إب", "YE", "INLAND_HUB", 13.966667, 44.183333),
    GazetteerLocation("YE-MAR", "Marib", "مأرب", "YE", "ENERGY_HUB", 15.454200, 45.326900),
    GazetteerLocation("YE-DHM", "Dhamar", "ذمار", "YE", "INLAND_HUB", 14.542700, 44.405100),
    GazetteerLocation("YE-GXF", "Sayun", "سيئون", "YE", "INLAND_HUB", 15.943200, 48.787300),
    GazetteerLocation("YE-AAY", "Al Ghaydah", "الغيضة", "YE", "INLAND_HUB", 16.207900, 52.176000),
    GazetteerLocation("YE-SAD", "Sa'dah", "صعدة", "YE", "INLAND_HUB", 16.940200, 43.763900),
    GazetteerLocation("YE-WAD", "Al Wadeeah Border", "منفذ الوديعة البري", "YE", "BORDER_CROSSING", 16.952200, 47.068900),
    GazetteerLocation("YE-SHN", "Shahn Border", "منفذ شحن البري", "YE", "BORDER_CROSSING", 17.775100, 52.495600),
    GazetteerLocation("YE-SRF", "Sarfait Border", "منفذ صرفيت البري", "YE", "BORDER_CROSSING", 16.647200, 53.109700),
    GazetteerLocation("SA-RUH", "Riyadh", "الرياض", "SA", "DRY_PORT", 24.640830, 46.772780),
    GazetteerLocation("SA-JED", "Jeddah", "جدة", "SA", "SEAPORT", 21.485811, 39.192505),
    GazetteerLocation("SA-DMM", "Dammam", "الدمام", "SA", "SEAPORT", 26.420683, 50.088795),
    GazetteerLocation("OM-SLL", "Salalah", "صلالة", "OM", "SEAPORT", 16.956200, 54.006700),
    GazetteerLocation("OM-MCT", "Muscat", "مسقط", "OM", "SEAPORT", 23.588000, 58.382900),
    GazetteerLocation("AE-DXB", "Dubai", "دبي", "AE", "SEAPORT", 25.008500, 55.060900),
)

GAZETTEER_BY_CODE: Final[dict[str, GazetteerLocation]] = {
    loc.code: loc for loc in YEMEN_GCC_GAZETTEER
}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 coordinates."""
    radius_km = 6371.0088
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def match_gazetteer(query: str | None, country_iso2: str | None = None) -> list[GazetteerLocation]:
    """Search the 20 built-in Yemen & GCC hubs by Arabic/English name or hub code."""
    q = (query or "").strip().lower()
    matches: list[GazetteerLocation] = []
    for loc in YEMEN_GCC_GAZETTEER:
        if country_iso2 and loc.country_iso2 != country_iso2.upper():
            continue
        if (
            not q
            or q in loc.code.lower()
            or q in loc.name_en.lower()
            or q in loc.name_ar
            or q in loc.facility_type.lower()
        ):
            matches.append(loc)
    return matches


# ==============================================================================
# Search & GeoJSON Endpoints
# ==============================================================================


@router.get("/v2/search/gazetteer")
async def search_gazetteer(
    q: str | None = Query(default=None, description="Arabic or English city/port/border name"),
    country_iso2: str | None = Query(default=None, min_length=2, max_length=2),
    locale: LocaleCode = Query(default=LocaleCode.EN),
) -> dict[str, Any]:
    """Query the 20 built-in Yemen & GCC hubs and return a map-ready GeoJSON FeatureCollection."""
    locations = match_gazetteer(q, country_iso2)
    features = [
        {
            "type": "Feature",
            "id": loc.code,
            "geometry": {
                "type": "Point",
                "coordinates": [loc.longitude, loc.latitude],
            },
            "properties": {
                "entity_type": "LOGISTICS_HUB",
                "hub_code": loc.code,
                "name": loc.name_ar if locale == LocaleCode.AR else loc.name_en,
                "name_en": loc.name_en,
                "name_ar": loc.name_ar,
                "country_iso2": loc.country_iso2,
                "facility_type": loc.facility_type,
            },
        }
        for loc in locations
    ]
    return {
        "count": len(locations),
        "geojson": {
            "type": "FeatureCollection",
            "features": features,
        },
    }


def _mask_plate(plate: str) -> str:
    cleaned = (plate or "").strip()
    if len(cleaned) <= 4:
        return "****"
    return f"{cleaned[:3]}***{cleaned[-2:]}"


def _is_verified_search_caller(authorization: str | None) -> bool:
    if not authorization or not authorization.lower().startswith("bearer "):
        return False
    token = authorization[7:].strip()
    if not token:
        return False
    try:
        from jose import jwt as jose_jwt

        from apps.api_python.accounting_auth import JWT_ALGORITHM, get_verified_jwt_secret

        jose_jwt.decode(token, get_verified_jwt_secret(), algorithms=[JWT_ALGORITHM])
        return True
    except Exception:
        return False


@router.get("/v2/search/omni")
async def omni_search(
    q: str | None = Query(
        default=None,
        description="Search by truck number, plate, VIN/make, driver/shipper name, or shipment ref",
    ),
    truck_type: TruckType | None = Query(default=None),
    load_status: ShipmentStatus | None = Query(default=None),
    hub_code: str | None = Query(default=None, description="Center radius search on a gazetteer hub"),
    lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    lng: float | None = Query(default=None, ge=-180.0, le=180.0),
    radius_km: float | None = Query(default=None, gt=0.0, le=2500.0),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    limit: int = Query(default=50, ge=1, le=200),
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Omni-search across fleet, shipments, and Yemen/GCC gazetteer with PostGIS radius & GeoJSON output."""
    is_authenticated = _is_verified_search_caller(authorization)
    search_term = (q or "").strip()
    like_pattern = f"%{search_term}%" if search_term else None

    # Resolve geographic center from explicit lat/lng OR hub_code gazetteer lookup
    center_lat = lat
    center_lng = lng
    resolved_hub: GazetteerLocation | None = None
    if hub_code:
        resolved_hub = GAZETTEER_BY_CODE.get(hub_code.strip().upper())
        if resolved_hub is not None and (center_lat is None or center_lng is None):
            center_lat = resolved_hub.latitude
            center_lng = resolved_hub.longitude

    effective_radius_km = radius_km if radius_km is not None else (150.0 if resolved_hub else None)

    # 1. Query Trucks (plate, ID, make/VIN, driver name, carrier name, truck_type, PostGIS radius)
    truck_stmt = (
        select(Truck, Tenant, User)
        .join(Tenant, Tenant.id == Truck.carrier_tenant_id)
        .outerjoin(User, User.id == Truck.assigned_driver_id)
        .order_by(Truck.updated_at.desc())
        .limit(limit)
    )
    if truck_type is not None:
        truck_stmt = truck_stmt.where(Truck.truck_type == truck_type)
    if like_pattern:
        plate_norm = (
            search_term.replace("/", "").replace("-", "").replace("_", "").replace(" ", "")
        )
        plate_norm_like = f"%{plate_norm}%" if plate_norm else like_pattern
        normalized_plate_col = func.replace(
            func.replace(
                func.replace(func.replace(Truck.plate_number, "/", ""), "-", ""),
                "_",
                "",
            ),
            " ",
            "",
        )
        truck_stmt = truck_stmt.where(
            or_(
                Truck.plate_number.ilike(like_pattern),
                normalized_plate_col.ilike(plate_norm_like),
                Truck.make_model.ilike(like_pattern),
                cast(Truck.id, String).ilike(like_pattern),
                Tenant.name_en.ilike(like_pattern),
                Tenant.name_ar.ilike(like_pattern),
                User.full_name_en.ilike(like_pattern),
                User.full_name_ar.ilike(like_pattern),
            )
        )

    use_postgis = session.bind is not None and session.bind.dialect.name == "postgresql"
    if (
        use_postgis
        and center_lat is not None
        and center_lng is not None
        and effective_radius_km is not None
    ):
        center_geog = func.ST_SetSRID(func.ST_MakePoint(center_lng, center_lat), 4326)
        truck_stmt = truck_stmt.where(
            Truck.current_location.is_not(None),
            func.ST_DWithin(Truck.current_location, center_geog, effective_radius_km * 1000.0),
        )

    truck_rows = (await session.execute(truck_stmt)).all()

    matched_trucks: list[dict[str, Any]] = []
    geojson_features: list[dict[str, Any]] = []

    for truck, carrier, driver in truck_rows:
        t_lat = float(truck.current_latitude) if truck.current_latitude is not None else None
        t_lng = float(truck.current_longitude) if truck.current_longitude is not None else None
        distance_km: float | None = None

        if center_lat is not None and center_lng is not None and t_lat is not None and t_lng is not None:
            distance_km = round(haversine_km(center_lat, center_lng, t_lat, t_lng), 2)
            if not use_postgis and effective_radius_km is not None and distance_km > effective_radius_km:
                continue

        pub_lat = t_lat if is_authenticated or t_lat is None else round(t_lat, 1)
        pub_lng = t_lng if is_authenticated or t_lng is None else round(t_lng, 1)
        pub_plate = truck.plate_number if is_authenticated else _mask_plate(truck.plate_number)

        truck_record = {
            "vehicle_id": str(truck.id),
            "plate_number": pub_plate,
            "make_model": truck.make_model,
            "truck_type": truck.truck_type.value,
            "availability_status": truck.availability_status.value,
            "carrier_name": carrier.name_ar if locale == LocaleCode.AR else carrier.name_en,
            "driver_name": (
                (driver.full_name_ar if locale == LocaleCode.AR else driver.full_name_en)
                if (driver and is_authenticated)
                else None
            ),
            "latitude": pub_lat,
            "longitude": pub_lng,
            "distance_km": distance_km,
            "daily_rental_rate_cents": truck.daily_rental_rate_cents,
        }
        matched_trucks.append(truck_record)

        if pub_lat is not None and pub_lng is not None:
            geojson_features.append(
                {
                    "type": "Feature",
                    "id": str(truck.id),
                    "geometry": {"type": "Point", "coordinates": [pub_lng, pub_lat]},
                    "properties": {
                        "entity_type": "TRUCK",
                        "plate_number": pub_plate,
                        "truck_type": truck.truck_type.value,
                        "availability_status": truck.availability_status.value,
                        "distance_km": distance_km,
                    },
                }
            )

    # 2. Query Shipments (reference code, cargo title, shipper name, truck type, load status)
    shipment_stmt = (
        select(Shipment, Tenant)
        .join(Tenant, Tenant.id == Shipment.shipper_tenant_id)
        .order_by(Shipment.created_at.desc())
        .limit(limit)
    )
    if truck_type is not None:
        shipment_stmt = shipment_stmt.where(Shipment.required_truck_type == truck_type)
    if load_status is not None:
        shipment_stmt = shipment_stmt.where(Shipment.status == load_status)
    if like_pattern:
        shipment_stmt = shipment_stmt.where(
            or_(
                Shipment.reference_code.ilike(like_pattern),
                Shipment.title_en.ilike(like_pattern),
                Shipment.title_ar.ilike(like_pattern),
                Shipment.origin_address_en.ilike(like_pattern),
                Shipment.destination_address_en.ilike(like_pattern),
                Tenant.name_en.ilike(like_pattern),
                Tenant.name_ar.ilike(like_pattern),
            )
        )

    shipment_rows = (await session.execute(shipment_stmt)).all()
    matched_shipments = [
        {
            "shipment_id": str(shp.id),
            "reference_code": shp.reference_code,
            "title": shp.title_ar if locale == LocaleCode.AR else shp.title_en,
            "status": shp.status.value,
            "required_truck_type": shp.required_truck_type.value,
            "shipper_name": shipper.name_ar if locale == LocaleCode.AR else shipper.name_en,
            "target_rate_cents": shp.target_rate_cents,
        }
        for shp, shipper in shipment_rows
    ]

    # 3. Match Yemen & GCC Gazetteer Hubs and append to GeoJSON
    matched_hubs = match_gazetteer(search_term or (resolved_hub.code if resolved_hub else None))
    for loc in matched_hubs:
        geojson_features.append(
            {
                "type": "Feature",
                "id": loc.code,
                "geometry": {"type": "Point", "coordinates": [loc.longitude, loc.latitude]},
                "properties": {
                    "entity_type": "LOGISTICS_HUB",
                    "hub_code": loc.code,
                    "name": loc.name_ar if locale == LocaleCode.AR else loc.name_en,
                    "country_iso2": loc.country_iso2,
                    "facility_type": loc.facility_type,
                },
            }
        )

    return {
        "query": search_term,
        "radius_center": (
            {"latitude": center_lat, "longitude": center_lng, "radius_km": effective_radius_km}
            if center_lat is not None and center_lng is not None
            else None
        ),
        "totals": {
            "trucks": len(matched_trucks),
            "shipments": len(matched_shipments),
            "hubs": len(matched_hubs),
        },
        "trucks": matched_trucks,
        "shipments": matched_shipments,
        "hubs": [
            {
                "hub_code": h.code,
                "name_en": h.name_en,
                "name_ar": h.name_ar,
                "country_iso2": h.country_iso2,
                "facility_type": h.facility_type,
                "latitude": h.latitude,
                "longitude": h.longitude,
            }
            for h in matched_hubs
        ],
        "geojson": {
            "type": "FeatureCollection",
            "features": geojson_features,
        },
    }
