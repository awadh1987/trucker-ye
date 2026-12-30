"""Trucker OS (trucker-ye.online) — Phase 3 Live Telemetry, Geofence & Detention Router.

Implements:
- 10-second GPS & reefer temperature ingestion (POST /v2/telemetry/pings)
- PostGIS / WGS84 0.5-mile (804.672 m) geofence arrival & departure detection
- Automated 2-hour free-time detention timer billing $75/hr (7,500 USD cents/hr)
- Redis Pub/Sub live fan-out for Control Tower dashboards
- Zero-login public shipment tracking (GET /v2/tracking/public/{tracking_token})
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import math
import os
import re
import uuid
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Final
from weakref import WeakKeyDictionary

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import asc, desc, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import (
    GpsTelemetryPing,
    LocaleCode,
    LogisticsHub,
    Shipment,
    ShipmentStatus,
    Tenant,
    Truck,
    TruckAvailabilityStatus,
    User,
    get_async_session,
)
from apps.api_python.routers_search_engine import haversine_km

router = APIRouter(tags=["Live Telemetry & Public Tracking"])

HALF_MILE_METERS: Final[float] = 804.672
HALF_MILE_KM: Final[float] = 0.804672
DETENTION_FREE_SECONDS: Final[int] = 7_200  # 2 hours free wait time
DETENTION_HOURLY_RATE_CENTS: Final[int] = 7_500  # $75.00/hr in integer USD cents
REEFER_TOLERANCE_CELSIUS: Final[Decimal] = Decimal("2.50")
GPS_PUBSUB_CHANNEL: Final[str] = "trucker:gps:live:v1"
SAFE_PROVIDER_RE: Final[re.Pattern[str]] = re.compile(r"^[a-z0-9][a-z0-9_-]{1,39}$")
HEX64_SIG_RE: Final[re.Pattern[str]] = re.compile(r"^(?:sha256=)?([a-f0-9]{64})$", re.IGNORECASE)
DEFAULT_REPLAY_WINDOW_SECONDS: Final[int] = 300
MAX_SEEN_EVENT_KEYS: Final[int] = 5_000
_SEEN_EVENT_KEYS: OrderedDict[str, float] = OrderedDict()
_POSTGIS_ENGINE_CACHE: WeakKeyDictionary[Any, bool] = WeakKeyDictionary()


async def _session_supports_postgis(session: AsyncSession) -> bool:
    """Return True when the session targets a PostgreSQL engine with PostGIS enabled."""
    try:
        bind = session.get_bind()
    except Exception:
        return False
    dialect = getattr(bind, "dialect", None)
    if getattr(dialect, "name", None) != "postgresql":
        return False
    cached = _POSTGIS_ENGINE_CACHE.get(bind)
    if cached is not None:
        return cached
    try:
        enabled = bool(
            (
                await session.execute(
                    text("SELECT 1 FROM pg_extension WHERE extname = 'postgis';")
                )
            ).scalar()
        )
    except Exception:
        enabled = False
    with contextlib.suppress(TypeError):
        _POSTGIS_ENGINE_CACHE[bind] = enabled
    return enabled


# ==============================================================================
# Pure Geofence, Detention & Reefer Evaluation Functions
# ==============================================================================


class DetentionAssessment(BaseModel):
    """Exact integer USD-cent detention calculation after 2 hours of geofence dwell."""

    geofence_state: str
    distance_to_pickup_meters: float | None = None
    distance_to_delivery_meters: float | None = None
    dwell_seconds: int = 0
    free_time_seconds: int = DETENTION_FREE_SECONDS
    billable_detention_minutes: int = 0
    hourly_rate_cents: int = DETENTION_HOURLY_RATE_CENTS
    billable_detention_cents: int = 0
    is_detention_active: bool = False


def compute_detention_from_dwell(dwell_seconds: int, geofence_state: str) -> DetentionAssessment:
    """Compute exact billable detention at $75/hr (7,500 cents/hr) after 2 hours (7,200 s)."""
    safe_dwell = max(0, int(dwell_seconds))
    if safe_dwell <= DETENTION_FREE_SECONDS:
        return DetentionAssessment(
            geofence_state=geofence_state,
            dwell_seconds=safe_dwell,
            billable_detention_minutes=0,
            billable_detention_cents=0,
            is_detention_active=False,
        )

    overage_seconds = safe_dwell - DETENTION_FREE_SECONDS
    billable_minutes = math.ceil(overage_seconds / 60)
    # Exact integer cents: 7500 cents / 60 min = 125 cents per minute ($1.25/min = $75/hr)
    billable_cents = billable_minutes * (DETENTION_HOURLY_RATE_CENTS // 60)
    return DetentionAssessment(
        geofence_state=geofence_state,
        dwell_seconds=safe_dwell,
        billable_detention_minutes=billable_minutes,
        billable_detention_cents=billable_cents,
        is_detention_active=True,
    )


def evaluate_reefer_excursion(
    target_temp_celsius: Decimal | None,
    observed_temp_celsius: Decimal | None,
) -> dict[str, Any]:
    """Evaluate whether a reefer load has drifted beyond +/- 2.5 C tolerance."""
    if target_temp_celsius is None or observed_temp_celsius is None:
        return {"monitored": False, "alert": False, "delta_celsius": None}
    delta = observed_temp_celsius - target_temp_celsius
    alert = abs(delta) > REEFER_TOLERANCE_CELSIUS
    return {
        "monitored": True,
        "target_celsius": float(target_temp_celsius),
        "observed_celsius": float(observed_temp_celsius),
        "delta_celsius": round(float(delta), 2),
        "alert": alert,
    }


# ==============================================================================
# Request Payload
# ==============================================================================


class TelemetryPingIngestRequest(BaseModel):
    """10-second live GPS + reefer sensor ping from driver mobile or IoT ELD."""

    truck_id: uuid.UUID
    shipment_id: uuid.UUID | None = None
    client_event_id: str | None = Field(default=None, max_length=128)
    latitude: Decimal = Field(..., ge=Decimal("-90"), le=Decimal("90"))
    longitude: Decimal = Field(..., ge=Decimal("-180"), le=Decimal("180"))
    speed_kmh: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    heading_deg: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"), le=Decimal("360"))
    altitude_meters: Decimal | None = None
    fuel_level_pct: Decimal | None = Field(default=None, ge=Decimal("0"), le=Decimal("100"))
    reefer_temp_celsius: Decimal | None = None
    battery_pct: int | None = Field(default=None, ge=0, le=100)
    is_offline_synced: bool = False
    recorded_at: datetime | None = None


class EldWebhookIngestRequest(BaseModel):
    """External ELD/GPS provider webhook payload with flexible field & unit aliases."""

    provider_event_id: str | None = Field(default=None, max_length=128)
    client_event_id: str | None = Field(default=None, max_length=128)
    event_id: str | None = Field(default=None, max_length=128)
    truck_id: uuid.UUID | None = None
    vehicle_id: str | None = Field(default=None, max_length=128)
    external_device_id: str | None = Field(default=None, max_length=128)
    plate_number: str | None = Field(default=None, max_length=40)
    shipment_id: uuid.UUID | None = None
    latitude: Decimal | None = Field(default=None, ge=Decimal("-90"), le=Decimal("90"))
    lat: Decimal | None = Field(default=None, ge=Decimal("-90"), le=Decimal("90"))
    longitude: Decimal | None = Field(default=None, ge=Decimal("-180"), le=Decimal("180"))
    lng: Decimal | None = Field(default=None, ge=Decimal("-180"), le=Decimal("180"))
    lon: Decimal | None = Field(default=None, ge=Decimal("-180"), le=Decimal("180"))
    speed_kmh: Decimal | None = Field(default=None, ge=Decimal("0"))
    speed_mph: Decimal | None = Field(default=None, ge=Decimal("0"))
    speed_mps: Decimal | None = Field(default=None, ge=Decimal("0"))
    heading_deg: Decimal | None = Field(default=None, ge=Decimal("0"), le=Decimal("360"))
    heading: Decimal | None = Field(default=None, ge=Decimal("0"), le=Decimal("360"))
    altitude_meters: Decimal | None = None
    fuel_level_pct: Decimal | None = Field(default=None, ge=Decimal("0"), le=Decimal("100"))
    reefer_temp_celsius: Decimal | None = None
    reefer_temp_c: Decimal | None = None
    reefer_temp_fahrenheit: Decimal | None = None
    battery_pct: int | None = Field(default=None, ge=0, le=100)
    is_offline_synced: bool = False
    recorded_at: datetime | None = None
    timestamp: datetime | None = None


def _parse_webhook_timestamp(raw_ts: str) -> float:
    cleaned = raw_ts.strip()
    try:
        return float(cleaned)
    except ValueError:
        pass
    try:
        iso_val = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
        dt = datetime.fromisoformat(iso_val)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid ELD webhook timestamp header.",
        ) from exc


def _verify_eld_webhook_hmac(provider: str, raw_body: bytes, request: Request) -> str:
    """Verify HMAC-SHA256 signature and optional timestamp replay window for ELD webhooks."""
    norm_provider = provider.strip().lower()
    if not SAFE_PROVIDER_RE.match(norm_provider):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid telemetry provider identifier.",
        )

    env_key = f"ELD_WEBHOOK_SECRET_{norm_provider.upper().replace('-', '_')}"
    secret = os.getenv(env_key, "").strip() or os.getenv("ELD_WEBHOOK_SECRET", "").strip()

    sig_header = (
        request.headers.get("x-trucker-signature-256")
        or request.headers.get("x-eld-signature-256")
        or request.headers.get("x-hub-signature-256")
        or request.headers.get("x-webhook-signature")
        or ""
    ).strip()

    ts_header = (
        request.headers.get("x-trucker-timestamp")
        or request.headers.get("x-eld-timestamp")
        or request.headers.get("x-webhook-timestamp")
        or ""
    ).strip()

    if ts_header:
        req_ts = _parse_webhook_timestamp(ts_header)
        try:
            replay_window = int(
                os.getenv("ELD_WEBHOOK_REPLAY_WINDOW_SECONDS", str(DEFAULT_REPLAY_WINDOW_SECONDS))
            )
        except ValueError:
            replay_window = DEFAULT_REPLAY_WINDOW_SECONDS
        now_ts = datetime.now(timezone.utc).timestamp()
        if abs(now_ts - req_ts) > max(1, replay_window):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="ELD webhook timestamp outside permitted replay window.",
            )

    is_prod_eld = any(
        (os.getenv(v) or "").strip().lower() in {"prod", "production"}
        for v in ("TRUCKER_ENV", "APP_ENV", "ENV", "NODE_ENV")
    )
    if secret:
        if is_prod_eld and not ts_header:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing ELD webhook timestamp header.",
            )
        if not sig_header:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing ELD webhook HMAC-SHA256 signature header.",
            )
        match = HEX64_SIG_RE.match(sig_header)
        if not match:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Malformed ELD webhook HMAC-SHA256 signature header.",
            )
        provided_hex = match.group(1).lower()
        secret_bytes = secret.encode("utf-8")
        expected_raw = hmac.new(secret_bytes, raw_body, hashlib.sha256).hexdigest()
        valid = hmac.compare_digest(provided_hex, expected_raw)
        if not valid and ts_header:
            signed_payload = f"{ts_header}.".encode("utf-8") + raw_body
            expected_ts = hmac.new(secret_bytes, signed_payload, hashlib.sha256).hexdigest()
            valid = hmac.compare_digest(provided_hex, expected_ts)
        if not valid:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid ELD webhook HMAC-SHA256 signature.",
            )
        return "HMAC_VERIFIED"

    require_sig = os.getenv("ELD_WEBHOOK_REQUIRE_SIGNATURE", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if require_sig or is_prod_eld:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="ELD webhook signature secret is required in production (fail closed).",
        )

    if sig_header and not HEX64_SIG_RE.match(sig_header):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed ELD webhook HMAC-SHA256 signature header.",
        )
    return "SANDBOX_UNSIGNED"


def _remember_event_key(event_key: str) -> bool:
    """Record event_key in bounded LRU cache; return True if already seen."""
    if event_key in _SEEN_EVENT_KEYS:
        _SEEN_EVENT_KEYS.move_to_end(event_key)
        return True
    _SEEN_EVENT_KEYS[event_key] = datetime.now(timezone.utc).timestamp()
    while len(_SEEN_EVENT_KEYS) > MAX_SEEN_EVENT_KEYS:
        _SEEN_EVENT_KEYS.popitem(last=False)
    return False


async def _is_duplicate_event_key(request: Request, event_key: str) -> bool:
    """Check Redis + process-local LRU cache for idempotent webhook/ping replay."""
    redis_client = getattr(request.app.state, "redis", None)
    if redis_client is not None:
        with contextlib.suppress(Exception):
            acquired = await redis_client.set(
                f"trucker:telemetry:dedup:{event_key}",
                "1",
                nx=True,
                ex=86_400,
            )
            if not acquired:
                return True
            _remember_event_key(event_key)
            return False
    return _remember_event_key(event_key)


async def _resolve_eld_truck(
    session: AsyncSession, payload: EldWebhookIngestRequest
) -> Truck:
    """Resolve Truck from UUID, ELD_DEVICE_MAP_JSON mapping, or plate_number."""
    if payload.truck_id is not None:
        truck = await session.scalar(select(Truck).where(Truck.id == payload.truck_id))
        if truck is not None:
            return truck

    raw_map = os.getenv("ELD_DEVICE_MAP_JSON", "").strip()
    device_map: dict[str, str] = {}
    if raw_map:
        with contextlib.suppress(json.JSONDecodeError, TypeError):
            parsed = json.loads(raw_map)
            if isinstance(parsed, dict):
                device_map = {str(k).strip(): str(v).strip() for k, v in parsed.items()}

    candidates = [
        c.strip()
        for c in (payload.external_device_id, payload.vehicle_id, payload.plate_number)
        if c and c.strip()
    ]
    for candidate in candidates:
        mapped_id = device_map.get(candidate)
        if mapped_id:
            with contextlib.suppress(ValueError):
                mapped_uuid = uuid.UUID(mapped_id)
                truck = await session.scalar(select(Truck).where(Truck.id == mapped_uuid))
                if truck is not None:
                    return truck
        with contextlib.suppress(ValueError):
            parsed_uuid = uuid.UUID(candidate)
            truck = await session.scalar(select(Truck).where(Truck.id == parsed_uuid))
            if truck is not None:
                return truck

    for candidate in candidates:
        truck = await session.scalar(
            select(Truck).where(func.lower(Truck.plate_number) == candidate.lower())
        )
        if truck is not None:
            return truck

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Truck not found for provided ELD device or vehicle identifier.",
    )


def _normalize_eld_ping(
    payload: EldWebhookIngestRequest, truck: Truck
) -> TelemetryPingIngestRequest:
    """Normalize external ELD units (mph/mps -> km/h, Fahrenheit -> Celsius) and coordinates."""
    lat = payload.latitude if payload.latitude is not None else payload.lat
    lng = (
        payload.longitude
        if payload.longitude is not None
        else (payload.lng if payload.lng is not None else payload.lon)
    )
    if lat is None or lng is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Both latitude (or lat) and longitude (or lng/lon) are required.",
        )

    if payload.speed_kmh is not None:
        speed_kmh = payload.speed_kmh
    elif payload.speed_mph is not None:
        speed_kmh = (payload.speed_mph * Decimal("1.60934")).quantize(Decimal("0.01"))
    elif payload.speed_mps is not None:
        speed_kmh = (payload.speed_mps * Decimal("3.6")).quantize(Decimal("0.01"))
    else:
        speed_kmh = Decimal("0.00")

    heading_deg = (
        payload.heading_deg
        if payload.heading_deg is not None
        else (payload.heading if payload.heading is not None else Decimal("0.00"))
    )

    if payload.reefer_temp_celsius is not None:
        reefer_c = payload.reefer_temp_celsius
    elif payload.reefer_temp_c is not None:
        reefer_c = payload.reefer_temp_c
    elif payload.reefer_temp_fahrenheit is not None:
        reefer_c = (
            (payload.reefer_temp_fahrenheit - Decimal("32")) * Decimal("5") / Decimal("9")
        ).quantize(Decimal("0.01"))
    else:
        reefer_c = None

    event_id = payload.provider_event_id or payload.client_event_id or payload.event_id
    recorded_at = payload.recorded_at or payload.timestamp

    return TelemetryPingIngestRequest(
        truck_id=truck.id,
        shipment_id=payload.shipment_id,
        client_event_id=event_id,
        latitude=lat,
        longitude=lng,
        speed_kmh=speed_kmh,
        heading_deg=heading_deg,
        altitude_meters=payload.altitude_meters,
        fuel_level_pct=payload.fuel_level_pct,
        reefer_temp_celsius=reefer_c,
        battery_pct=payload.battery_pct,
        is_offline_synced=payload.is_offline_synced,
        recorded_at=recorded_at,
    )


# ==============================================================================
# Telemetry Ingestion & Public Zero-Login Tracking Endpoints
# ==============================================================================


async def _ingest_telemetry_core(
    body: TelemetryPingIngestRequest,
    request: Request,
    session: AsyncSession,
    *,
    provider: str = "direct",
    auth_mode: str = "DIRECT_API",
    resolved_truck: Truck | None = None,
) -> dict[str, Any]:
    """Idempotently persist 10s GPS & reefer ping, run 0.5-mile geofence + 2h detention, broadcast via Redis."""
    recorded_at = body.recorded_at or datetime.now(timezone.utc)
    if recorded_at.tzinfo is None:
        recorded_at = recorded_at.replace(tzinfo=timezone.utc)

    event_id = (
        body.client_event_id
        or request.headers.get("x-idempotency-key")
        or request.headers.get("x-event-id")
    )
    event_id = event_id.strip() if event_id and event_id.strip() else None

    if event_id is not None:
        dedup_key = f"{provider}:{event_id}"
        if await _is_duplicate_event_key(request, dedup_key):
            return {
                "event": "TELEMETRY_PING_V2",
                "provider": provider,
                "auth_mode": auth_mode,
                "event_id": event_id,
                "deduplicated": True,
                "idempotent_replay": True,
                "truck_id": str(body.truck_id),
                "shipment_id": str(body.shipment_id) if body.shipment_id else None,
                "recorded_at": recorded_at.isoformat(),
            }

    existing_ping = await session.scalar(
        select(GpsTelemetryPing).where(
            GpsTelemetryPing.truck_id == body.truck_id,
            GpsTelemetryPing.recorded_at == recorded_at,
        )
    )
    if existing_ping is not None:
        return {
            "event": "TELEMETRY_PING_V2",
            "provider": provider,
            "auth_mode": auth_mode,
            "event_id": event_id,
            "deduplicated": True,
            "idempotent_replay": True,
            "truck_id": str(body.truck_id),
            "shipment_id": str(existing_ping.shipment_id) if existing_ping.shipment_id else None,
            "latitude": float(existing_ping.latitude),
            "longitude": float(existing_ping.longitude),
            "recorded_at": recorded_at.isoformat(),
        }

    wkt_point = f"SRID=4326;POINT({body.longitude} {body.latitude})"

    ping = GpsTelemetryPing(
        truck_id=body.truck_id,
        recorded_at=recorded_at,
        shipment_id=body.shipment_id,
        latitude=body.latitude,
        longitude=body.longitude,
        location=wkt_point,
        speed_kmh=body.speed_kmh,
        heading_deg=body.heading_deg,
        altitude_meters=body.altitude_meters,
        fuel_level_pct=body.fuel_level_pct,
        reefer_temp_celsius=body.reefer_temp_celsius,
        battery_pct=body.battery_pct,
        is_offline_synced=body.is_offline_synced,
    )
    session.add(ping)

    truck = resolved_truck or await session.scalar(select(Truck).where(Truck.id == body.truck_id))
    if truck is not None:
        truck.current_latitude = body.latitude
        truck.current_longitude = body.longitude
        truck.current_location = wkt_point
        truck.current_speed_kmh = body.speed_kmh
        truck.current_heading_deg = body.heading_deg
        truck.last_gps_ping_at = recorded_at

    geofence_state = "IN_TRANSIT"
    dist_pickup_m: float | None = None
    dist_delivery_m: float | None = None
    detention = DetentionAssessment(geofence_state="IN_TRANSIT")
    reefer_status: dict[str, Any] = {"monitored": False, "alert": False, "delta_celsius": None}

    if body.shipment_id is not None:
        shipment = await session.scalar(select(Shipment).where(Shipment.id == body.shipment_id))
        if shipment is not None:
            use_postgis = await _session_supports_postgis(session)
            in_pickup_zone = False
            in_delivery_zone = False

            if use_postgis:
                try:
                    await session.flush()
                except IntegrityError:
                    await session.rollback()
                    return {
                        "event": "TELEMETRY_PING_V2",
                        "provider": provider,
                        "auth_mode": auth_mode,
                        "event_id": event_id,
                        "deduplicated": True,
                        "idempotent_replay": True,
                        "truck_id": str(body.truck_id),
                        "shipment_id": str(body.shipment_id) if body.shipment_id else None,
                        "recorded_at": recorded_at.isoformat(),
                    }

                zone_row = (
                    await session.execute(
                        text(
                            """
                            SELECT
                                CASE WHEN o.id IS NOT NULL THEN
                                    ROUND(CAST(ST_Distance(
                                        o.location,
                                        ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)::geography
                                    ) AS numeric), 2)
                                END AS dist_pickup_m,
                                CASE WHEN o.id IS NOT NULL THEN
                                    ST_DWithin(
                                        o.location,
                                        ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)::geography,
                                        CAST(:radius_m AS double precision)
                                    )
                                ELSE FALSE END AS in_pickup_zone,
                                CASE WHEN d.id IS NOT NULL THEN
                                    ROUND(CAST(ST_Distance(
                                        d.location,
                                        ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)::geography
                                    ) AS numeric), 2)
                                END AS dist_delivery_m,
                                CASE WHEN d.id IS NOT NULL THEN
                                    ST_DWithin(
                                        d.location,
                                        ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)::geography,
                                        CAST(:radius_m AS double precision)
                                    )
                                ELSE FALSE END AS in_delivery_zone
                            FROM shipments s
                            LEFT JOIN logistics_hubs o ON o.id = s.origin_hub_id
                            LEFT JOIN logistics_hubs d ON d.id = s.destination_hub_id
                            WHERE s.id = :shipment_id
                            """
                        ),
                        {
                            "lng": float(body.longitude),
                            "lat": float(body.latitude),
                            "radius_m": HALF_MILE_METERS,
                            "shipment_id": shipment.id,
                        },
                    )
                ).first()
                if zone_row is not None:
                    dist_pickup_m = float(zone_row.dist_pickup_m) if zone_row.dist_pickup_m is not None else None
                    dist_delivery_m = float(zone_row.dist_delivery_m) if zone_row.dist_delivery_m is not None else None
                    in_pickup_zone = bool(zone_row.in_pickup_zone)
                    in_delivery_zone = bool(zone_row.in_delivery_zone)
            else:
                origin_hub = await session.scalar(
                    select(LogisticsHub).where(LogisticsHub.id == shipment.origin_hub_id)
                )
                dest_hub = await session.scalar(
                    select(LogisticsHub).where(LogisticsHub.id == shipment.destination_hub_id)
                )

                if origin_hub is not None:
                    dist_pickup_m = round(
                        haversine_km(
                            float(body.latitude),
                            float(body.longitude),
                            float(origin_hub.latitude),
                            float(origin_hub.longitude),
                        )
                        * 1000.0,
                        2,
                    )
                if dest_hub is not None:
                    dist_delivery_m = round(
                        haversine_km(
                            float(body.latitude),
                            float(body.longitude),
                            float(dest_hub.latitude),
                            float(dest_hub.longitude),
                        )
                        * 1000.0,
                        2,
                    )

                in_pickup_zone = dist_pickup_m is not None and dist_pickup_m <= HALF_MILE_METERS
                in_delivery_zone = dist_delivery_m is not None and dist_delivery_m <= HALF_MILE_METERS

            if in_pickup_zone:
                geofence_state = "ARRIVED_PICKUP"
                if shipment.status in {ShipmentStatus.DISPATCHED, ShipmentStatus.ESCROW_FUNDED}:
                    shipment.status = ShipmentStatus.AT_PICKUP
            elif in_delivery_zone:
                geofence_state = "ARRIVED_DELIVERY"
                if shipment.status in {
                    ShipmentStatus.IN_TRANSIT,
                    ShipmentStatus.AT_BORDER_CUSTOMS,
                    ShipmentStatus.AT_PICKUP,
                }:
                    shipment.status = ShipmentStatus.AT_DELIVERY
            elif shipment.status == ShipmentStatus.AT_PICKUP:
                geofence_state = "DEPARTED_PICKUP"
                shipment.status = ShipmentStatus.IN_TRANSIT
            elif shipment.status == ShipmentStatus.AT_DELIVERY:
                geofence_state = "DEPARTED_DELIVERY"

            if in_pickup_zone or in_delivery_zone:
                if use_postgis:
                    anchor_hub_id = shipment.origin_hub_id if in_pickup_zone else shipment.destination_hub_id
                    lookback_since = recorded_at - timedelta(hours=24)
                    earliest_in_zone = (
                        await session.execute(
                            text(
                                """
                                WITH anchor AS (
                                    SELECT location AS geog FROM logistics_hubs WHERE id = :anchor_hub_id
                                ),
                                last_outside AS (
                                    SELECT MAX(p.recorded_at) AS ts
                                    FROM gps_telemetry_pings p, anchor a
                                    WHERE p.truck_id = :truck_id
                                      AND p.shipment_id = :shipment_id
                                      AND p.recorded_at < :recorded_at
                                      AND p.recorded_at >= :lookback_since
                                      AND NOT ST_DWithin(p.location, a.geog, CAST(:radius_m AS double precision))
                                )
                                SELECT COALESCE(MIN(p.recorded_at), :recorded_at) AS earliest_in_zone
                                FROM gps_telemetry_pings p, anchor a, last_outside lo
                                WHERE p.truck_id = :truck_id
                                  AND p.shipment_id = :shipment_id
                                  AND p.recorded_at <= :recorded_at
                                  AND p.recorded_at >= :lookback_since
                                  AND (lo.ts IS NULL OR p.recorded_at > lo.ts)
                                  AND ST_DWithin(p.location, a.geog, CAST(:radius_m AS double precision))
                                """
                            ),
                            {
                                "anchor_hub_id": anchor_hub_id,
                                "truck_id": body.truck_id,
                                "shipment_id": body.shipment_id,
                                "recorded_at": recorded_at,
                                "lookback_since": lookback_since,
                                "radius_m": HALF_MILE_METERS,
                            },
                        )
                    ).scalar_one()
                    if earliest_in_zone.tzinfo is None:
                        earliest_in_zone = earliest_in_zone.replace(tzinfo=timezone.utc)
                else:
                    anchor_lat = float(origin_hub.latitude) if (in_pickup_zone and origin_hub) else float(dest_hub.latitude)  # type: ignore[union-attr]
                    anchor_lng = float(origin_hub.longitude) if (in_pickup_zone and origin_hub) else float(dest_hub.longitude)  # type: ignore[union-attr]

                    recent_pings = (
                        await session.scalars(
                            select(GpsTelemetryPing)
                            .where(
                                GpsTelemetryPing.truck_id == body.truck_id,
                                GpsTelemetryPing.shipment_id == body.shipment_id,
                            )
                            .order_by(desc(GpsTelemetryPing.recorded_at))
                            .limit(720)
                        )
                    ).all()

                    earliest_in_zone = recorded_at
                    for past in recent_pings:
                        d_km = haversine_km(
                            float(past.latitude), float(past.longitude), anchor_lat, anchor_lng
                        )
                        if d_km <= HALF_MILE_KM:
                            past_ts = (
                                past.recorded_at.replace(tzinfo=timezone.utc)
                                if past.recorded_at.tzinfo is None
                                else past.recorded_at
                            )
                            if past_ts < earliest_in_zone:
                                earliest_in_zone = past_ts
                        else:
                            break

                dwell_seconds = int((recorded_at - earliest_in_zone).total_seconds())
                detention = compute_detention_from_dwell(dwell_seconds, geofence_state)
            else:
                detention = DetentionAssessment(geofence_state=geofence_state)

            detention.distance_to_pickup_meters = dist_pickup_m
            detention.distance_to_delivery_meters = dist_delivery_m

            if shipment.requires_temperature_control:
                reefer_status = evaluate_reefer_excursion(
                    shipment.target_temp_celsius, body.reefer_temp_celsius
                )

    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        return {
            "event": "TELEMETRY_PING_V2",
            "provider": provider,
            "auth_mode": auth_mode,
            "event_id": event_id,
            "deduplicated": True,
            "idempotent_replay": True,
            "truck_id": str(body.truck_id),
            "shipment_id": str(body.shipment_id) if body.shipment_id else None,
            "recorded_at": recorded_at.isoformat(),
        }

    broadcast_event = {
        "event": "TELEMETRY_PING_V2",
        "provider": provider,
        "auth_mode": auth_mode,
        "event_id": event_id,
        "deduplicated": False,
        "idempotent_replay": False,
        "truck_id": str(body.truck_id),
        "shipment_id": str(body.shipment_id) if body.shipment_id else None,
        "latitude": float(body.latitude),
        "longitude": float(body.longitude),
        "speed_kmh": float(body.speed_kmh),
        "heading_deg": float(body.heading_deg),
        "reefer_temp_celsius": (
            float(body.reefer_temp_celsius) if body.reefer_temp_celsius is not None else None
        ),
        "geofence_state": geofence_state,
        "detention": detention.model_dump(),
        "reefer_monitoring": reefer_status,
        "recorded_at": recorded_at.isoformat(),
    }

    redis_client = getattr(request.app.state, "redis", None)
    if redis_client is not None:
        with contextlib.suppress(Exception):
            await redis_client.publish(GPS_PUBSUB_CHANNEL, json.dumps(broadcast_event))
            await redis_client.geoadd(
                "trucker:geo:trucks",
                (float(body.longitude), float(body.latitude), str(body.truck_id)),
            )

    return broadcast_event


@router.post("/v2/telemetry/pings", status_code=status.HTTP_202_ACCEPTED)
async def ingest_telemetry_ping(
    body: TelemetryPingIngestRequest,
    request: Request,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Ingest 10s GPS & reefer ping, run 0.5-mile geofence + 2h detention timer, broadcast via Redis."""
    return await _ingest_telemetry_core(body, request, session)


@router.post("/v2/telemetry/webhooks/{provider}", status_code=status.HTTP_202_ACCEPTED)
@router.post("/api/v2/telemetry/webhooks/{provider}", status_code=status.HTTP_202_ACCEPTED)
async def ingest_eld_provider_webhook(
    provider: str,
    request: Request,
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Authenticated external ELD/GPS webhook endpoint with HMAC-SHA256 & idempotent replay."""
    raw_body = await request.body()
    auth_mode = _verify_eld_webhook_hmac(provider, raw_body, request)

    try:
        raw_json = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JSON payload for ELD telemetry webhook.",
        ) from exc

    payload = EldWebhookIngestRequest.model_validate(raw_json)
    truck = await _resolve_eld_truck(session, payload)
    normalized = _normalize_eld_ping(payload, truck)

    if normalized.shipment_id is None:
        active_shipment_id = await session.scalar(
            select(Shipment.id).where(
                Shipment.assigned_truck_id == truck.id,
                Shipment.status.in_(ACTIVE_SHIPMENT_STATUSES),
            )
        )
        if active_shipment_id is not None:
            normalized.shipment_id = active_shipment_id

    return await _ingest_telemetry_core(
        normalized,
        request,
        session,
        provider=provider.strip().lower(),
        auth_mode=auth_mode,
        resolved_truck=truck,
    )


@router.get("/v2/tracking/public/{tracking_token}")
async def public_zero_login_tracking(
    tracking_token: str,
    locale: LocaleCode = Query(default=LocaleCode.EN),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Zero-login public shipment tracking link returning live GPS, ETA, detention & route GeoJSON."""
    normalized = tracking_token.strip()
    ref_candidate = normalized[4:] if normalized.upper().startswith("TRK-") else normalized

    shipment = await session.scalar(
        select(Shipment).where(Shipment.reference_code == ref_candidate)
    )
    if shipment is None:
        with contextlib.suppress(ValueError):
            parsed_uuid = uuid.UUID(ref_candidate)
            shipment = await session.scalar(select(Shipment).where(Shipment.id == parsed_uuid))

    if shipment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Tracking token '{tracking_token}' not found.",
        )

    origin_hub = await session.scalar(
        select(LogisticsHub).where(LogisticsHub.id == shipment.origin_hub_id)
    )
    dest_hub = await session.scalar(
        select(LogisticsHub).where(LogisticsHub.id == shipment.destination_hub_id)
    )

    pings = (
        await session.scalars(
            select(GpsTelemetryPing)
            .where(GpsTelemetryPing.shipment_id == shipment.id)
            .order_by(asc(GpsTelemetryPing.recorded_at))
            .limit(500)
        )
    ).all()

    latest_ping = pings[-1] if pings else None
    remaining_km: float | None = None
    eta_hours: float | None = None
    if latest_ping is not None and dest_hub is not None:
        if await _session_supports_postgis(session):
            pg_km = (
                await session.execute(
                    text(
                        """
                        SELECT ROUND(
                            CAST(
                                ST_Distance(
                                    ST_SetSRID(ST_MakePoint(CAST(:p_lng AS double precision), CAST(:p_lat AS double precision)), 4326)::geography,
                                    location
                                ) / 1000.0 AS numeric
                            ),
                            2
                        )
                        FROM logistics_hubs
                        WHERE id = :dest_id
                        """
                    ),
                    {
                        "p_lng": float(latest_ping.longitude),
                        "p_lat": float(latest_ping.latitude),
                        "dest_id": dest_hub.id,
                    },
                )
            ).scalar_one_or_none()
            remaining_km = float(pg_km) if pg_km is not None else None
        else:
            remaining_km = round(
                haversine_km(
                    float(latest_ping.latitude),
                    float(latest_ping.longitude),
                    float(dest_hub.latitude),
                    float(dest_hub.longitude),
                ),
                2,
            )
        if remaining_km is not None:
            avg_speed = max(float(latest_ping.speed_kmh), 55.0)
            eta_hours = round(remaining_km / avg_speed, 2)

    breadcrumb_coords = [[float(p.longitude), float(p.latitude)] for p in pings]
    features: list[dict[str, Any]] = []
    if origin_hub is not None:
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [float(origin_hub.longitude), float(origin_hub.latitude)],
                },
                "properties": {
                    "point_role": "ORIGIN",
                    "hub_code": origin_hub.hub_code,
                    "name": origin_hub.name_ar if locale == LocaleCode.AR else origin_hub.name_en,
                },
            }
        )
    if dest_hub is not None:
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [float(dest_hub.longitude), float(dest_hub.latitude)],
                },
                "properties": {
                    "point_role": "DESTINATION",
                    "hub_code": dest_hub.hub_code,
                    "name": dest_hub.name_ar if locale == LocaleCode.AR else dest_hub.name_en,
                },
            }
        )
    if len(breadcrumb_coords) >= 2:
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": breadcrumb_coords},
                "properties": {"point_role": "TRAJECTORY"},
            }
        )
    if latest_ping is not None:
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [float(latest_ping.longitude), float(latest_ping.latitude)],
                },
                "properties": {
                    "point_role": "LIVE_VEHICLE",
                    "speed_kmh": float(latest_ping.speed_kmh),
                    "heading_deg": float(latest_ping.heading_deg),
                    "reefer_temp_celsius": (
                        float(latest_ping.reefer_temp_celsius)
                        if latest_ping.reefer_temp_celsius is not None
                        else None
                    ),
                },
            }
        )

    return {
        "tracking_token": f"TRK-{shipment.reference_code}",
        "reference_code": shipment.reference_code,
        "status": shipment.status.value,
        "cargo_title": shipment.title_ar if locale == LocaleCode.AR else shipment.title_en,
        "origin_hub_code": origin_hub.hub_code if origin_hub else None,
        "destination_hub_code": dest_hub.hub_code if dest_hub else None,
        "remaining_distance_km": remaining_km,
        "estimated_eta_hours": eta_hours,
        "latest_position": (
            {
                "latitude": float(latest_ping.latitude),
                "longitude": float(latest_ping.longitude),
                "speed_kmh": float(latest_ping.speed_kmh),
                "heading_deg": float(latest_ping.heading_deg),
                "reefer_temp_celsius": (
                    float(latest_ping.reefer_temp_celsius)
                    if latest_ping.reefer_temp_celsius is not None
                    else None
                ),
                "recorded_at": latest_ping.recorded_at.isoformat(),
            }
            if latest_ping
            else None
        ),
        "geojson": {"type": "FeatureCollection", "features": features},
    }


ACTIVE_SHIPMENT_STATUSES = {
    ShipmentStatus.ESCROW_FUNDED,
    ShipmentStatus.DISPATCHED,
    ShipmentStatus.AT_PICKUP,
    ShipmentStatus.IN_TRANSIT,
    ShipmentStatus.AT_BORDER_CUSTOMS,
    ShipmentStatus.AT_DELIVERY,
}


@router.get("/v2/telemetry/control-tower")
@router.get("/api/v2/telemetry/control-tower")
async def get_telemetry_control_tower(
    carrier_slug: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    near_lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    near_lng: float | None = Query(default=None, ge=-180.0, le=180.0),
    radius_meters: float = Query(default=50_000.0, gt=0.0, le=500_000.0),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Read-only Live GPS & Geofence Control Tower snapshot with city-level privacy and optional PostGIS radius filter."""
    spatial_filter_active = near_lat is not None and near_lng is not None
    postgis_active = await _session_supports_postgis(session)
    postgis_matched_ids: set[uuid.UUID] | None = None
    if spatial_filter_active and postgis_active:
        rows = (
            await session.execute(
                text(
                    """
                    SELECT t.id
                    FROM trucks t
                    LEFT JOIN logistics_hubs h ON h.id = t.home_hub_id
                    WHERE COALESCE(t.current_location, h.location) IS NOT NULL
                      AND ST_DWithin(
                          COALESCE(t.current_location, h.location),
                          ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)::geography,
                          CAST(:radius_m AS double precision)
                      )
                    """
                ),
                {"lng": float(near_lng), "lat": float(near_lat), "radius_m": float(radius_meters)},  # type: ignore[arg-type]
            )
        ).scalars().all()
        postgis_matched_ids = set(rows)

    trucks = (await session.scalars(select(Truck).order_by(asc(Truck.plate_number)))).all()
    tenants = (await session.scalars(select(Tenant))).all()
    hubs = (await session.scalars(select(LogisticsHub))).all()
    shipments = (await session.scalars(select(Shipment))).all()
    users = (await session.scalars(select(User))).all()
    recent_pings = (
        await session.scalars(
            select(GpsTelemetryPing).order_by(desc(GpsTelemetryPing.recorded_at)).limit(40)
        )
    ).all()

    tenant_by_id = {t.id: t for t in tenants}
    hub_by_id = {h.id: h for h in hubs}
    user_by_id = {u.id: u for u in users}
    truck_by_id = {tr.id: tr for tr in trucks}

    active_shipment_by_truck: dict[uuid.UUID, Shipment] = {}
    for sh in shipments:
        if sh.assigned_truck_id and sh.status in ACTIVE_SHIPMENT_STATUSES:
            active_shipment_by_truck[sh.assigned_truck_id] = sh

    latest_ping_by_truck: dict[uuid.UUID, GpsTelemetryPing] = {}
    for ping in recent_pings:
        if ping.truck_id not in latest_ping_by_truck:
            latest_ping_by_truck[ping.truck_id] = ping

    units: list[dict[str, Any]] = []
    live_truck_ids: set[uuid.UUID] = set()
    available_now = 0
    available_soon = 0
    en_route_loaded = 0

    for tr in trucks:
        carrier = tenant_by_id.get(tr.carrier_tenant_id)
        c_slug = carrier.slug if carrier else None
        if carrier_slug and (not c_slug or c_slug.lower() != carrier_slug.strip().lower()):
            continue

        tr_status = tr.availability_status.value
        if status_filter and tr_status.upper() != status_filter.strip().upper():
            continue

        active_sh = active_shipment_by_truck.get(tr.id)
        latest_ping = latest_ping_by_truck.get(tr.id)
        home_hub = hub_by_id.get(tr.home_hub_id) if tr.home_hub_id else None
        driver = user_by_id.get(tr.assigned_driver_id) if tr.assigned_driver_id else None

        raw_lat = (
            float(latest_ping.latitude)
            if latest_ping is not None
            else float(tr.current_latitude)
            if tr.current_latitude is not None
            else float(home_hub.latitude)
            if home_hub is not None
            else 15.3694
        )
        raw_lng = (
            float(latest_ping.longitude)
            if latest_ping is not None
            else float(tr.current_longitude)
            if tr.current_longitude is not None
            else float(home_hub.longitude)
            if home_hub is not None
            else 44.1910
        )

        if spatial_filter_active:
            if postgis_matched_ids is not None:
                if tr.id not in postgis_matched_ids:
                    continue
            else:
                dist_m = haversine_km(raw_lat, raw_lng, float(near_lat), float(near_lng)) * 1000.0  # type: ignore[arg-type]
                if dist_m > float(radius_meters):
                    continue

        if tr.availability_status == TruckAvailabilityStatus.AVAILABLE_NOW:
            available_now += 1
        elif tr.availability_status == TruckAvailabilityStatus.AVAILABLE_SOON:
            available_soon += 1
        elif tr.availability_status == TruckAvailabilityStatus.EN_ROUTE_LOADED:
            en_route_loaded += 1

        is_live_shipment = (
            active_sh is not None or tr.availability_status == TruckAvailabilityStatus.EN_ROUTE_LOADED
        )
        if is_live_shipment:
            live_truck_ids.add(tr.id)

        # City-level privacy for public available trucks; full precision only for live shipment tracking
        privacy_mode = "LIVE_SHIPMENT" if is_live_shipment else "CITY_LEVEL"
        lat = round(raw_lat, 5) if is_live_shipment else round(raw_lat, 2)
        lng = round(raw_lng, 5) if is_live_shipment else round(raw_lng, 2)

        units.append(
            {
                "id": str(tr.id),
                "plate": tr.plate_number,
                "make_model": tr.make_model,
                "truck_type": tr.truck_type.value,
                "status": tr_status,
                "privacy_mode": privacy_mode,
                "carrier_slug": c_slug,
                "carrier_name_en": carrier.name_en if carrier else None,
                "carrier_name_ar": carrier.name_ar if carrier else None,
                "driver_name_en": driver.full_name_en if driver else None,
                "driver_name_ar": driver.full_name_ar if driver else None,
                "home_hub_code": home_hub.hub_code if home_hub else None,
                "home_city_en": home_hub.name_en if home_hub else None,
                "home_city_ar": home_hub.name_ar if home_hub else None,
                "latitude": lat,
                "longitude": lng,
                "speed_kmh": (
                    float(latest_ping.speed_kmh)
                    if is_live_shipment and latest_ping is not None
                    else float(tr.current_speed_kmh)
                    if is_live_shipment and tr.current_speed_kmh is not None
                    else 0.0
                ),
                "heading_deg": (
                    float(latest_ping.heading_deg)
                    if is_live_shipment and latest_ping is not None
                    else float(tr.current_heading_deg)
                    if is_live_shipment and tr.current_heading_deg is not None
                    else 0.0
                ),
                "last_gps_ping_at": (
                    latest_ping.recorded_at.isoformat()
                    if latest_ping is not None
                    else tr.last_gps_ping_at.isoformat()
                    if tr.last_gps_ping_at is not None
                    else None
                ),
                "shipment_ref": active_sh.reference_code if active_sh else None,
                "tracking_token": f"TRK-{active_sh.reference_code}" if active_sh else None,
                "geofence_state": (
                    active_sh.status.value if active_sh else "CITY_HUB_STANDBY"
                ),
            }
        )

    geofence_events = []
    for p in recent_pings:
        tr = truck_by_id.get(p.truck_id)
        is_live = p.truck_id in live_truck_ids or (
            tr is not None and tr.availability_status == TruckAvailabilityStatus.EN_ROUTE_LOADED
        )
        geofence_events.append(
            {
                "truck_id": str(p.truck_id),
                "plate": tr.plate_number if tr is not None else None,
                "shipment_id": str(p.shipment_id) if p.shipment_id else None,
                "privacy_mode": "LIVE_SHIPMENT" if is_live else "CITY_LEVEL",
                "latitude": round(float(p.latitude), 5 if is_live else 2),
                "longitude": round(float(p.longitude), 5 if is_live else 2),
                "speed_kmh": float(p.speed_kmh) if is_live else 0.0,
                "reefer_temp_celsius": (
                    float(p.reefer_temp_celsius) if p.reefer_temp_celsius is not None else None
                ),
                "recorded_at": p.recorded_at.isoformat(),
            }
        )

    return {
        "summary": {
            "total_trucks": len(units),
            "available_now": available_now,
            "available_soon": available_soon,
            "en_route_loaded": en_route_loaded,
            "active_shipments": len(active_shipment_by_truck),
            "geofence_events_count": len(geofence_events),
            "half_mile_meters": HALF_MILE_METERS,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        },
        "units": units,
        "geofence_events": geofence_events,
    }
