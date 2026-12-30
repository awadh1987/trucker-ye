"""Trucker OS (trucker-ye.online) â€” Phase 2 FastAPI Entrypoint.

Wires:
- PostgreSQL 16 + PostGIS + TimescaleDB async session pooling & startup bootstrap
- Redis 7 Pub/Sub fan-out for 10-second live GPS telemetry across API replicas
- Strict CORS whitelist for trucker-ye.online and all portal subdomains
- Live GPS WebSocket Control Tower (/ws/telemetry/control-tower)
- Multi-currency FX & US GAAP Double-Entry Accounting REST APIs (/api/v2/...)
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import uuid
from collections.abc import AsyncIterator
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import redis.asyncio as aioredis
from fastapi import (
    Depends,
    FastAPI,
    Header,
    HTTPException,
    Query,
    Request,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    get_verified_accounting_actor,
    require_accounting_poster,
    require_accounting_reader,
    require_treasury_admin,
)
from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    CarrierSettlementDTO,
    EscrowSplitBreakdown,
    FuelAdvanceCapExceededError,
    InvalidSettlementStateError,
    JournalEntryDTO,
    PeriodClosedError,
    UnbalancedJournalError,
    calculate_escrow_split,
)
from apps.api_python.ai_agents_service import router as ai_agents_router
from apps.api_python.currency_and_accounting_v2 import (
    CurrencyConversionResult,
    FxRateDTO,
    IncomeStatementReportDTO,
    MultiCurrencyFxService,
    TrialBalanceReportDTO,
)
from apps.api_python.models import (
    AsyncSessionLocal,
    CurrencyCode,
    GlAccount,
    GpsTelemetryPing,
    LocaleCode,
    LogisticsHub,
    PeriodStatus,
    Shipment,
    Truck,
    bootstrap_database,
    engine,
    get_async_session,
)
from apps.api_python.tenant_db import get_tenant_async_session
from apps.api_python.routers_marketplace import router as marketplace_router
from apps.api_python.routers_search_engine import router as search_engine_router
from apps.api_python.routers_telemetry import router as telemetry_router
from apps.api_python.routers_wms import router as wms_router
from apps.api_python.communications_router import router as communications_router


# ==============================================================================
# Configuration & Constants
# ==============================================================================

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
GPS_PUBSUB_CHANNEL = "trucker:gps:live:v1"
from apps.api_python.accounting_auth import is_production_env

DEFAULT_CORS_ORIGINS = [
    "https://trucker-ye.online",
    "https://driver.trucker-ye.online",
    "https://shipper.trucker-ye.online",
    "https://market.trucker-ye.online",
    "https://api.trucker-ye.online",
    *([] if is_production_env() else ["http://localhost:3000"]),
]


def parse_cors_origins() -> list[str]:
    """Parse comma-separated CORS_ORIGINS env var while enforcing explicit origins."""
    raw = os.getenv("CORS_ORIGINS", "")
    parsed = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return parsed or DEFAULT_CORS_ORIGINS


# ==============================================================================
# Live GPS WebSocket Manager & Redis Pub/Sub Bridge
# ==============================================================================


class GpsTelemetryPayload(BaseModel):
    """Validated 10-second GPS ping ingested from driver mobile app or OBD tracker."""

    truck_id: uuid.UUID
    shipment_id: uuid.UUID | None = None
    latitude: Decimal = Field(..., ge=Decimal("-90"), le=Decimal("90"))
    longitude: Decimal = Field(..., ge=Decimal("-180"), le=Decimal("180"))
    speed_kmh: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    heading_deg: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"), le=Decimal("360"))
    fuel_level_pct: Decimal | None = Field(default=None, ge=Decimal("0"), le=Decimal("100"))
    reefer_temp_celsius: Decimal | None = None
    battery_pct: int | None = Field(default=None, ge=0, le=100)
    is_offline_synced: bool = False
    recorded_at: datetime | None = None


class GpsConnectionManager:
    """Manages Control Tower WebSocket rooms keyed by truck_id, shipment_id, or 'all'."""

    def __init__(self) -> None:
        self._rooms: dict[str, set[WebSocket]] = {}
        self._lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket, room_key: str) -> None:
        await websocket.accept()
        async with self._lock:
            self._rooms.setdefault(room_key, set()).add(websocket)

    async def disconnect(self, websocket: WebSocket, room_key: str) -> None:
        async with self._lock:
            members = self._rooms.get(room_key)
            if members:
                members.discard(websocket)
                if not members:
                    self._rooms.pop(room_key, None)

    async def broadcast_gps_event(self, payload: dict[str, Any]) -> None:
        """Fan out GPS ping JSON to subscribers watching 'all', truck_id, or shipment_id."""
        target_keys = {"all", f"truck:{payload['truck_id']}"}
        if payload.get("shipment_id"):
            target_keys.add(f"shipment:{payload['shipment_id']}")

        encoded = json.dumps(payload, default=str)
        async with self._lock:
            sockets: list[tuple[str, WebSocket]] = [
                (key, ws)
                for key in target_keys
                for ws in self._rooms.get(key, set())
            ]

        stale: list[tuple[str, WebSocket]] = []
        for key, ws in sockets:
            try:
                await ws.send_text(encoded)
            except Exception:
                stale.append((key, ws))

        if stale:
            async with self._lock:
                for key, ws in stale:
                    members = self._rooms.get(key)
                    if members:
                        members.discard(ws)


gps_manager = GpsConnectionManager()


async def persist_and_publish_gps_ping(
    session: AsyncSession,
    redis_client: aioredis.Redis,
    ping: GpsTelemetryPayload,
) -> dict[str, Any]:
    """Persist GPS ping into TimescaleDB hypertable, update PostGIS truck snapshot, and publish to Redis."""
    recorded_at = ping.recorded_at or datetime.now(timezone.utc)
    wkt_point = f"SRID=4326;POINT({ping.longitude} {ping.latitude})"

    session.add(
        GpsTelemetryPing(
            truck_id=ping.truck_id,
            recorded_at=recorded_at,
            shipment_id=ping.shipment_id,
            latitude=ping.latitude,
            longitude=ping.longitude,
            location=wkt_point,
            speed_kmh=ping.speed_kmh,
            heading_deg=ping.heading_deg,
            fuel_level_pct=ping.fuel_level_pct,
            reefer_temp_celsius=ping.reefer_temp_celsius,
            battery_pct=ping.battery_pct,
            is_offline_synced=ping.is_offline_synced,
        )
    )

    truck = await session.scalar(select(Truck).where(Truck.id == ping.truck_id))
    if truck is not None:
        truck.current_latitude = ping.latitude
        truck.current_longitude = ping.longitude
        truck.current_location = wkt_point
        truck.current_speed_kmh = ping.speed_kmh
        truck.current_heading_deg = ping.heading_deg
        truck.last_gps_ping_at = recorded_at

    await session.commit()

    event = {
        "event": "GPS_PING",
        "truck_id": str(ping.truck_id),
        "shipment_id": str(ping.shipment_id) if ping.shipment_id else None,
        "latitude": float(ping.latitude),
        "longitude": float(ping.longitude),
        "speed_kmh": float(ping.speed_kmh),
        "heading_deg": float(ping.heading_deg),
        "fuel_level_pct": float(ping.fuel_level_pct) if ping.fuel_level_pct is not None else None,
        "reefer_temp_celsius": (
            float(ping.reefer_temp_celsius) if ping.reefer_temp_celsius is not None else None
        ),
        "recorded_at": recorded_at.isoformat(),
    }

    with contextlib.suppress(Exception):
        await redis_client.publish(GPS_PUBSUB_CHANNEL, json.dumps(event))
        await redis_client.geoadd(
            "trucker:geo:trucks",
            (float(ping.longitude), float(ping.latitude), str(ping.truck_id)),
        )

    return event


async def _redis_gps_listener(redis_client: aioredis.Redis) -> None:
    """Background task bridging Redis Pub/Sub GPS pings to local WebSocket connections."""
    pubsub = redis_client.pubsub()
    await pubsub.subscribe(GPS_PUBSUB_CHANNEL)
    try:
        async for message in pubsub.listen():
            if message.get("type") != "message":
                continue
            raw_data = message.get("data")
            if isinstance(raw_data, bytes):
                raw_data = raw_data.decode("utf-8")
            if isinstance(raw_data, str):
                with contextlib.suppress(json.JSONDecodeError):
                    payload = json.loads(raw_data)
                    if isinstance(payload, dict) and "truck_id" in payload:
                        await gps_manager.broadcast_gps_event(payload)
    finally:
        await pubsub.unsubscribe(GPS_PUBSUB_CHANNEL)
        await pubsub.aclose()


# ==============================================================================
# FastAPI Lifespan & Application Initialization
# ==============================================================================


@contextlib.asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    """Bootstrap PostgreSQL/PostGIS/TimescaleDB and connect Redis Pub/Sub listener."""
    listener_task = None
    redis_client = None
    try:
        await bootstrap_database()
    except Exception as exc:
        print(f"[LOCAL MODE] Skipping Postgres/PostGIS bootstrap: {exc}")
    try:
        redis_client = aioredis.from_url(REDIS_URL, decode_responses=True)
        await redis_client.ping()
        application.state.redis = redis_client
        listener_task = asyncio.create_task(_redis_gps_listener(redis_client))
    except Exception as exc:
        print(f"[LOCAL MODE] Redis offline, running in-memory WebSocket mode: {exc}")
        application.state.redis = None
    try:
        yield
    finally:
        if listener_task:
            listener_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await listener_task
        if redis_client:
            await redis_client.aclose()
        await engine.dispose()


_IS_PROD_DOCS = is_production_env()
app = FastAPI(
    title="Trucker OS API — trucker-ye.online",
    version="3.0.0",
    description=(
        "Bilingual (Arabic RTL / English LTR), Multi-Currency (USD, SAR, YER Aden, YER Sana'a, AED, QAR, KWD, BHD, OMR, EUR, GBP, CNY, TRY, EGP, JOD, INR) "
        "Freight Marketplace, Omni-Search, TMS, WMS 3D Load Builder, Live GPS Control Tower, "
        "Autonomous AI Agents, and US GAAP Accounting Engine."
    ),
    docs_url=None if _IS_PROD_DOCS else "/docs",
    redoc_url=None if _IS_PROD_DOCS else "/redoc",
    openapi_url=None if _IS_PROD_DOCS else "/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Idempotency-Key", "X-Locale", "X-Currency"],
)

# Mount Phase 3 Domain Routers (Pillar 1/2/3 Marketplace, Geo Search, Telemetry, WMS, AI Agents)
app.include_router(marketplace_router)
app.include_router(search_engine_router)
app.include_router(telemetry_router)
app.include_router(wms_router)
app.include_router(ai_agents_router)
app.include_router(communications_router)


def get_redis() -> aioredis.Redis:
    """FastAPI dependency returning the shared async Redis client."""
    return app.state.redis


# ==============================================================================
# Request Bodies for Phase 2 Endpoints
# ==============================================================================


class PublishFxRateRequest(BaseModel):
    currency_code: CurrencyCode
    rate_per_usd: Decimal = Field(..., gt=Decimal("0"))
    source: str = Field(default="TREASURY_DESK", max_length=80)


class ConvertCurrencyRequest(BaseModel):
    usd_cents: int
    target_currency: CurrencyCode


class PreviewEscrowSplitRequest(BaseModel):
    gross_amount_cents: int = Field(..., gt=0)
    platform_commission_bps: int = Field(default=500, ge=0, le=5000)
    fuel_advance_cents: int = Field(default=0, ge=0)
    quickpay_elected: bool = False
    quickpay_fee_bps: int = Field(default=250, ge=0, le=1000)


class FundEscrowRequest(BaseModel):
    funding_currency: CurrencyCode = CurrencyCode.USD
    idempotency_key: str | None = Field(default=None, max_length=128)


class DisburseFuelAdvanceRequest(BaseModel):
    advance_cents: int = Field(..., gt=0)
    payout_currency: CurrencyCode = CurrencyCode.USD
    idempotency_key: str | None = Field(default=None, max_length=128)


class SettleEscrowRequest(BaseModel):
    quickpay_elected: bool = False
    payout_currency: CurrencyCode = CurrencyCode.USD
    idempotency_key: str | None = Field(default=None, max_length=128)


class ReverseJournalRequest(BaseModel):
    reason_en: str = Field(..., min_length=3, max_length=200)
    reason_ar: str = Field(..., min_length=3, max_length=200)
    idempotency_key: str | None = Field(default=None, max_length=128)


class LockPeriodRequest(BaseModel):
    target_status: PeriodStatus = PeriodStatus.LOCKED


# ==============================================================================
# Health, Regional Hubs & Multi-Currency FX Routes
# ==============================================================================


@app.get("/health", tags=["System"])
async def health_check() -> dict[str, str]:
    """Liveness probe for Kubernetes / Docker Compose."""
    return {
        "status": "ok",
        "service": "trucker-os-api",
        "domain": os.getenv("PRIMARY_DOMAIN", "trucker-ye.online"),
    }


@app.get("/health/ready", tags=["System"])
async def readiness_check(
    session: AsyncSession = Depends(get_async_session),
    redis_client: aioredis.Redis | None = Depends(get_redis),
) -> dict[str, Any]:
    """Readiness probe verifying database and Redis connectivity."""
    bind = session.get_bind()
    dialect_name = bind.dialect.name if bind is not None else "unknown"
    if dialect_name == "sqlite":
        await session.scalar(text("SELECT 1"))
        db_status = "ok"
    else:
        await session.scalar(text("SELECT 1"))
        db_status = "ok"
    redis_pong = False
    if redis_client is not None:
        with contextlib.suppress(Exception):
            redis_pong = bool(await redis_client.ping())
    return {
        "status": "ready",
        "database": db_status,
        "redis_connected": redis_pong,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/api/v2/hubs", tags=["Regional Logistics"])
async def list_logistics_hubs(
    country_iso2: str | None = Query(default=None, min_length=2, max_length=2),
    session: AsyncSession = Depends(get_async_session),
) -> list[dict[str, Any]]:
    """Return built-in Yemen & GCC logistics hubs with WGS84 coordinates."""
    stmt = select(LogisticsHub).order_by(LogisticsHub.country_iso2, LogisticsHub.hub_code)
    if country_iso2:
        stmt = stmt.where(LogisticsHub.country_iso2 == country_iso2.upper())
    hubs = (await session.scalars(stmt)).all()
    return [
        {
            "id": str(h.id),
            "hub_code": h.hub_code,
            "name_en": h.name_en,
            "name_ar": h.name_ar,
            "country_iso2": h.country_iso2,
            "region_zone": h.region_zone,
            "is_seaport": h.is_seaport,
            "is_border_crossing": h.is_border_crossing,
            "latitude": float(h.latitude),
            "longitude": float(h.longitude),
        }
        for h in hubs
    ]


@app.get("/api/v2/fx/rates", response_model=dict[CurrencyCode, FxRateDTO], tags=["FX & Multi-Currency"])
async def get_active_fx_rates(
    session: AsyncSession = Depends(get_async_session),
) -> dict[CurrencyCode, FxRateDTO]:
    """List current FX rates for USD, SAR, YER_ADEN, and YER_SANAA."""
    return await MultiCurrencyFxService.get_all_active_rates(session)


@app.post("/api/v2/fx/rates", response_model=FxRateDTO, status_code=status.HTTP_201_CREATED, tags=["FX & Multi-Currency"])
async def publish_fx_rate(
    body: PublishFxRateRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> FxRateDTO:
    """Publish a new timestamped FX snapshot (restricted to SUPER_ADMIN / FINANCE_CONTROLLER)."""
    dto = await MultiCurrencyFxService.publish_fx_rate(
        session=session,
        currency=body.currency_code,
        rate_per_usd=body.rate_per_usd,
        source=f"{body.source}:{actor.email}",
    )
    await session.commit()
    return dto


@app.post("/api/v2/fx/convert", response_model=CurrencyConversionResult, tags=["FX & Multi-Currency"])
async def convert_currency(
    body: ConvertCurrencyRequest,
    session: AsyncSession = Depends(get_async_session),
) -> CurrencyConversionResult:
    """Convert integer USD cents into formatted USD, SAR, YER Aden, or YER Sana'a."""
    return await MultiCurrencyFxService.convert_from_usd_cents(
        session=session,
        usd_cents=body.usd_cents,
        target_currency=body.target_currency,
    )


# ==============================================================================
# US GAAP Double-Entry Accounting & Escrow Settlement Routes
# ==============================================================================


@app.post("/api/v2/accounting/escrow/preview-split", response_model=EscrowSplitBreakdown, tags=["US GAAP Accounting"])
async def preview_escrow_split(body: PreviewEscrowSplitRequest) -> EscrowSplitBreakdown:
    """Preview exact integer USD-cent Escrow, 40% Fuel Advance cap, and 2.5% QuickPay split."""
    try:
        return calculate_escrow_split(
            gross_amount_cents=body.gross_amount_cents,
            platform_commission_bps=body.platform_commission_bps,
            fuel_advance_cents=body.fuel_advance_cents,
            quickpay_elected=body.quickpay_elected,
            quickpay_fee_bps=body.quickpay_fee_bps,
        )
    except AccountingError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@app.post("/api/v2/accounting/escrow/{escrow_id}/fund", response_model=JournalEntryDTO, tags=["US GAAP Accounting"])
async def fund_escrow(
    escrow_id: uuid.UUID,
    body: FundEscrowRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> JournalEntryDTO:
    """Fund shipper escrow contract and post balanced double-entry journal."""
    try:
        journal = await AccountingService.fund_escrow_deposit(
            session,
            escrow_id=escrow_id,
            funding_currency=body.funding_currency,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return journal
    except (InvalidSettlementStateError, UnbalancedJournalError, PeriodClosedError, AccountingError) as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@app.post("/api/v2/accounting/escrow/{escrow_id}/fuel-advance", response_model=JournalEntryDTO, tags=["US GAAP Accounting"])
async def disburse_fuel_advance(
    escrow_id: uuid.UUID,
    body: DisburseFuelAdvanceRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> JournalEntryDTO:
    """Disburse carrier fuel advance strictly enforced at <= 40% of gross freight."""
    try:
        journal = await AccountingService.disburse_fuel_advance(
            session,
            escrow_id=escrow_id,
            advance_cents=body.advance_cents,
            payout_currency=body.payout_currency,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return journal
    except FuelAdvanceCapExceededError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@app.post("/api/v2/accounting/escrow/{escrow_id}/settle", response_model=CarrierSettlementDTO, tags=["US GAAP Accounting"])
async def settle_escrow(
    escrow_id: uuid.UUID,
    body: SettleEscrowRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> CarrierSettlementDTO:
    """Release escrow and settle carrier payout with commission, fuel recovery, and optional 2.5% QuickPay."""
    try:
        settlement = await AccountingService.settle_escrow_and_release_carrier_payout(
            session,
            escrow_id=escrow_id,
            quickpay_elected=body.quickpay_elected,
            payout_currency=body.payout_currency,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return settlement
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@app.post("/api/v2/accounting/journals/{journal_entry_id}/reverse", response_model=JournalEntryDTO, tags=["US GAAP Accounting"])
async def reverse_journal(
    journal_entry_id: uuid.UUID,
    body: ReverseJournalRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> JournalEntryDTO:
    """Post an immutable GAAP-compliant reversal entry offsetting a posted journal."""
    try:
        reversal = await AccountingService.reverse_journal_entry(
            session,
            journal_entry_id=journal_entry_id,
            reason_en=body.reason_en,
            reason_ar=body.reason_ar,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return reversal
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@app.post("/api/v2/accounting/periods/{period_id}/lock", tags=["US GAAP Accounting"])
async def lock_accounting_period(
    period_id: uuid.UUID,
    body: LockPeriodRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Soft-close or permanently lock an accounting period against further posting/reversals."""
    try:
        period = await AccountingService.lock_accounting_period(
            session,
            period_id=period_id,
            actor_user_id=actor.user_id,
            target_status=body.target_status,
        )
        await session.commit()
        return {
            "id": str(period.id),
            "name": period.name,
            "status": period.status.value,
            "locked_at": period.locked_at.isoformat() if period.locked_at else None,
            "locked_by_user_id": str(period.locked_by_user_id) if period.locked_by_user_id else None,
        }
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@app.get("/api/v2/accounting/trial-balance", response_model=TrialBalanceReportDTO, tags=["US GAAP Accounting"])
async def get_trial_balance(
    currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> TrialBalanceReportDTO:
    """Return bilingual US GAAP Trial Balance converted to USD, SAR, YER Aden, or YER Sana'a."""
    scoped_tenant_id = enforce_tenant_scope(actor, tenant_id)
    return await MultiCurrencyFxService.build_trial_balance(
        session=session,
        display_currency=currency,
        locale=locale,
        tenant_id=scoped_tenant_id,
        from_date=from_date,
        to_date=to_date,
    )


@app.get("/api/v2/accounting/income-statement", response_model=IncomeStatementReportDTO, tags=["US GAAP Accounting"])
async def get_income_statement(
    currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> IncomeStatementReportDTO:
    """Return bilingual US GAAP Income Statement (P&L) in integer USD cents and regional currency."""
    scoped_tenant_id = enforce_tenant_scope(actor, tenant_id)
    return await MultiCurrencyFxService.build_income_statement(
        session=session,
        display_currency=currency,
        locale=locale,
        tenant_id=scoped_tenant_id,
        from_date=from_date,
        to_date=to_date,
    )


CANONICAL_GAAP_CHART: list[dict[str, str]] = [
    {"code": "1000", "category": "ASSET", "name_en": "Operating Cash — USD Treasury", "name_ar": "النقد التشغيلي - الخزينة بالدولار"},
    {"code": "1010", "category": "ASSET", "name_en": "Escrow Trust Cash Account", "name_ar": "حساب أمانة الضمان المالي"},
    {"code": "1100", "category": "ASSET", "name_en": "Accounts Receivable — Shippers", "name_ar": "ذمم مدينة - الشاحنون"},
    {"code": "1150", "category": "ASSET", "name_en": "Carrier Fuel Advances Receivable (40% Cap)", "name_ar": "سلف وقود الناقلين المدينة (سقف 40%)"},
    {"code": "1160", "category": "ASSET", "name_en": "Intercompany Due From Affiliates", "name_ar": "ذمم مدينة بين الشركات الشقيقة"},
    {"code": "1190", "category": "ASSET", "name_en": "Allowance for Expected Credit Losses (ECL)", "name_ar": "مخصص خسائر الائتمان المتوقعة"},
    {"code": "1500", "category": "ASSET", "name_en": "Fleet Trucks & Trailers (PPE)", "name_ar": "أسطول الشاحنات والمقطورات (أصول ثابتة)"},
    {"code": "1510", "category": "ASSET", "name_en": "Warehouses, Yards & Equipment (PPE)", "name_ar": "المستودعات والساحات والمعدات (أصول ثابتة)"},
    {"code": "1590", "category": "ASSET", "name_en": "Accumulated Depreciation — PPE", "name_ar": "مجمع الإهلاك - الأصول الثابتة"},
    {"code": "1595", "category": "ASSET", "name_en": "Accumulated Impairment Loss — PPE", "name_ar": "مجمع خسائر انخفاض القيمة - الأصول الثابتة"},
    {"code": "2000", "category": "LIABILITY", "name_en": "Accounts Payable — Carriers & Drivers", "name_ar": "ذمم دائنة - الناقلون والسائقون"},
    {"code": "2050", "category": "LIABILITY", "name_en": "Intercompany Due To Affiliates", "name_ar": "ذمم دائنة بين الشركات الشقيقة"},
    {"code": "2100", "category": "LIABILITY", "name_en": "Shipper Escrow Deposit Liability", "name_ar": "التزام ودائع ضمان الشاحنين"},
    {"code": "2150", "category": "LIABILITY", "name_en": "Escrow Hold & Dispute Reserve Liability", "name_ar": "احتياطي تجميد الضمان ومراجعة النزاعات"},
    {"code": "2200", "category": "LIABILITY", "name_en": "VAT & Customs Clearing Payable", "name_ar": "ضريبة القيمة المضافة والتخليص الجمركي"},
    {"code": "2210", "category": "LIABILITY", "name_en": "Withholding Tax (WHT) Payable", "name_ar": "ضريبة الاستقطاع المستحقة"},
    {"code": "2220", "category": "LIABILITY", "name_en": "Accrued Driver Payroll & EOSB Indemnity (IAS 19)", "name_ar": "رواتب السائقين ومكافأة نهاية الخدمة المستحقة"},
    {"code": "2300", "category": "LIABILITY", "name_en": "Deferred Subscription Revenue", "name_ar": "إيرادات الاشتراكات المؤجلة"},
    {"code": "3000", "category": "EQUITY", "name_en": "Owner Equity & Retained Earnings", "name_ar": "حقوق الملكية والأرباح المبقاة"},
    {"code": "3100", "category": "EQUITY", "name_en": "Cumulative Translation Adjustment — OCI (IAS 21 CTA)", "name_ar": "احتياطي فروقات ترجمة العملات (IAS 21 CTA)"},
    {"code": "4010", "category": "REVENUE", "name_en": "Managed Brokerage Gross Revenue", "name_ar": "إيرادات الوساطة المدارة الإجمالية"},
    {"code": "4020", "category": "REVENUE", "name_en": "Marketplace Freight Commission Revenue", "name_ar": "إيرادات عمولة سوق الشحن"},
    {"code": "4025", "category": "REVENUE", "name_en": "Direct Truck Rental Platform Revenue", "name_ar": "إيرادات منصة تأجير الشاحنات المباشر"},
    {"code": "4030", "category": "REVENUE", "name_en": "QuickPay Instant Settlement Fee Revenue (2.5%)", "name_ar": "إيرادات رسوم السداد السريع 2.5%"},
    {"code": "4035", "category": "REVENUE", "name_en": "WMS Storage & Fulfillment Revenue", "name_ar": "إيرادات التخزين وإدارة المستودعات"},
    {"code": "4040", "category": "REVENUE", "name_en": "SaaS & White-Label Subscription Revenue", "name_ar": "إيرادات اشتراكات المنصة والعلامة البيضاء"},
    {"code": "4090", "category": "REVENUE", "name_en": "Intercompany Freight & Fleet Revenue", "name_ar": "إيرادات الشحن والأسطول بين الشركات الشقيقة"},
    {"code": "4100", "category": "REVENUE", "name_en": "Realized & Unrealized FX Gain", "name_ar": "أرباح فروقات العملة المحققة وغير المحققة"},
    {"code": "4110", "category": "REVENUE", "name_en": "Gain on Disposal of Fixed Assets", "name_ar": "أرباح استبعاد الأصول الثابتة"},
    {"code": "5010", "category": "EXPENSE", "name_en": "Carrier Linehaul Settlement Cost", "name_ar": "تكلفة تسوية النقل للناقلين"},
    {"code": "5020", "category": "EXPENSE", "name_en": "Customs Duties, Port & Brokerage Clearance Cost", "name_ar": "تكلفة الرسوم الجمركية والموانئ والتخليص"},
    {"code": "5090", "category": "EXPENSE", "name_en": "Intercompany Freight & Fleet Cost", "name_ar": "تكلفة الشحن والأسطول بين الشركات الشقيقة"},
    {"code": "5100", "category": "EXPENSE", "name_en": "FX Conversion & Treasury Spread Expense", "name_ar": "مصروفات فروقات العملة والتحويل"},
    {"code": "6100", "category": "EXPENSE", "name_en": "Payment Gateway & Operations Expense", "name_ar": "مصروفات بوابات الدفع والعمليات"},
    {"code": "6200", "category": "EXPENSE", "name_en": "Depreciation Expense — Fleet & Facilities", "name_ar": "مصروف الإهلاك - الأسطول والمنشآت"},
    {"code": "6210", "category": "EXPENSE", "name_en": "Asset Impairment Loss Expense (IAS 36)", "name_ar": "مصروف انخفاض قيمة الأصول (IAS 36)"},
    {"code": "6220", "category": "EXPENSE", "name_en": "Loss on Disposal of Fixed Assets", "name_ar": "خسائر استبعاد الأصول الثابتة"},
    {"code": "6300", "category": "EXPENSE", "name_en": "Fleet Salaries, Driver Wages & EOSB Expense", "name_ar": "رواتب الأسطول وأجور السائقين ونهاية الخدمة"},
]


class JournalLineValidateInput(BaseModel):
    account_code: str = Field(..., min_length=4, max_length=16)
    debit_cents: int = Field(default=0, ge=0)
    credit_cents: int = Field(default=0, ge=0)
    memo: str | None = Field(default=None, max_length=240)


class JournalValidateRequest(BaseModel):
    lines: list[JournalLineValidateInput] = Field(..., min_length=2)


class AccountingActionSimulateRequest(BaseModel):
    action_type: str = Field(
        ...,
        pattern="^(ESCROW_HOLD|ESCROW_RELEASE|BROKERAGE_ACCRUAL|FUEL_ADVANCE|QUICKPAY_PAYOUT)$",
    )
    shipment_ref: str = Field(..., min_length=2, max_length=64)
    gross_amount_cents: int = Field(..., gt=0)
    carrier_cost_cents: int | None = Field(default=None, gt=0)
    commission_bps: int = Field(default=350, ge=0, le=3500)
    fuel_advance_pct: float = Field(default=40.0, gt=0.0, le=100.0)
    fuel_advance_deduction_cents: int = Field(default=0, ge=0)
    quickpay_fee_bps: int = Field(default=250, ge=0, le=1000)


@app.get("/v2/accounting/chart-of-accounts", tags=["US GAAP Accounting"])
@app.get("/api/v2/accounting/chart-of-accounts", tags=["US GAAP Accounting"])
async def get_canonical_chart_of_accounts(
    _actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Return canonical double-entry Chart of Accounts backed by gl_accounts."""
    rows = (
        await session.scalars(
            select(GlAccount)
            .where(GlAccount.is_active.is_(True))
            .order_by(GlAccount.account_code.asc())
        )
    ).all()
    if rows:
        accounts = [
            {
                "code": acc.account_code,
                "category": acc.category.value,
                "name_en": acc.name_en,
                "name_ar": acc.name_ar,
            }
            for acc in rows
        ]
        return {"accounts": accounts, "count": len(accounts)}
    return {"accounts": CANONICAL_GAAP_CHART, "count": len(CANONICAL_GAAP_CHART)}


@app.post("/v2/accounting/journals/validate", tags=["US GAAP Accounting"])
@app.post("/api/v2/accounting/journals/validate", tags=["US GAAP Accounting"])
async def validate_double_entry_journal(
    body: JournalValidateRequest,
    _actor: VerifiedAccountingActor = Depends(require_accounting_reader),
) -> dict[str, Any]:
    """Enforce single-sided positive integer-cent lines and SUM(debit_cents) == SUM(credit_cents)."""
    total_debit = 0
    total_credit = 0
    for idx, line in enumerate(body.lines):
        if (line.debit_cents > 0 and line.credit_cents > 0) or (
            line.debit_cents == 0 and line.credit_cents == 0
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Line {idx + 1} ({line.account_code}) must have either debit_cents > 0 OR credit_cents > 0.",
            )
        total_debit += line.debit_cents
        total_credit += line.credit_cents

    if total_debit <= 0 or total_debit != total_credit:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Unbalanced double-entry journal rejected: SUM(debit_cents)={total_debit} "
                f"!= SUM(credit_cents)={total_credit}."
            ),
        )
    return {
        "is_balanced": True,
        "total_debit_cents": total_debit,
        "total_credit_cents": total_credit,
        "line_count": len(body.lines),
    }


@app.post("/v2/accounting/actions/simulate", tags=["US GAAP Accounting"])
@app.post("/api/v2/accounting/actions/simulate", tags=["US GAAP Accounting"])
async def simulate_accounting_action(
    body: AccountingActionSimulateRequest,
    _actor: VerifiedAccountingActor = Depends(require_accounting_reader),
) -> dict[str, Any]:
    """Construct and validate balanced integer-cent GL entries for escrow, brokerage, fuel advance & QuickPay."""
    gross = body.gross_amount_cents
    lines: list[dict[str, Any]] = []

    if body.action_type == "ESCROW_HOLD":
        # Canonical trust deposit: DR 1010 Escrow Trust Cash / CR 2100 Shipper Escrow Liability
        lines = [
            {"account_code": "1010", "debit_cents": gross, "credit_cents": 0, "memo": f"Escrow trust cash received for {body.shipment_ref}"},
            {"account_code": "2100", "debit_cents": 0, "credit_cents": gross, "memo": f"Shipper escrow deposit liability for {body.shipment_ref}"},
        ]
    elif body.action_type == "ESCROW_RELEASE":
        # Clears 2100 Shipper Escrow Liability cleanly to zero: DR 2100 / CR 4020, CR 2000, CR 1150
        take_rate = (gross * body.commission_bps) // 10_000
        fuel_ded = min(body.fuel_advance_deduction_cents, gross - take_rate)
        carrier_ap = gross - take_rate - fuel_ded
        lines = [
            {"account_code": "2100", "debit_cents": gross, "credit_cents": 0, "memo": f"Clear shipper escrow liability for {body.shipment_ref}"},
            {"account_code": "4020", "debit_cents": 0, "credit_cents": take_rate, "memo": f"Marketplace freight commission ({body.commission_bps / 100:.2f}%)"},
            {"account_code": "2000", "debit_cents": 0, "credit_cents": carrier_ap, "memo": f"Net AP payable to carrier for {body.shipment_ref}"},
        ]
        if fuel_ded > 0:
            lines.append({"account_code": "1150", "debit_cents": 0, "credit_cents": fuel_ded, "memo": "Net fuel advance recovery"})
    elif body.action_type == "BROKERAGE_ACCRUAL":
        carrier_cost = body.carrier_cost_cents if body.carrier_cost_cents is not None else (gross * 8500) // 10_000
        if carrier_cost >= gross:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Carrier cost must be below gross shipper revenue.")
        lines = [
            {"account_code": "1100", "debit_cents": gross, "credit_cents": 0, "memo": f"AR Shipper invoice for {body.shipment_ref}"},
            {"account_code": "4010", "debit_cents": 0, "credit_cents": gross, "memo": f"Managed brokerage revenue for {body.shipment_ref}"},
            {"account_code": "5010", "debit_cents": carrier_cost, "credit_cents": 0, "memo": f"Carrier linehaul cost for {body.shipment_ref}"},
            {"account_code": "2000", "debit_cents": 0, "credit_cents": carrier_cost, "memo": f"AP Carrier accrual for {body.shipment_ref}"},
        ]
    elif body.action_type == "FUEL_ADVANCE":
        if body.fuel_advance_pct > 40.0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Fuel advance cannot exceed strict 40% cap of gross shipment rate.",
            )
        adv_cents = int((Decimal(gross) * Decimal(str(body.fuel_advance_pct))) / Decimal("100"))
        if adv_cents <= 0:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Fuel advance must be positive.")
        lines = [
            {"account_code": "1150", "debit_cents": adv_cents, "credit_cents": 0, "memo": f"Fuel advance receivable ({body.fuel_advance_pct:.1f}%)"},
            {"account_code": "1010", "debit_cents": 0, "credit_cents": adv_cents, "memo": f"Escrow trust cash disbursement for {body.shipment_ref}"},
        ]
    else:  # QUICKPAY_PAYOUT
        qp_fee = (gross * body.quickpay_fee_bps) // 10_000
        cash_out = gross - qp_fee
        lines = [
            {"account_code": "2000", "debit_cents": gross, "credit_cents": 0, "memo": f"Settle carrier AP via 48h QuickPay ({body.shipment_ref})"},
            {"account_code": "4030", "debit_cents": 0, "credit_cents": qp_fee, "memo": f"QuickPay fintech fee ({body.quickpay_fee_bps / 100:.2f}%)"},
            {"account_code": "1010", "debit_cents": 0, "credit_cents": cash_out, "memo": f"48h QuickPay cash disbursement for {body.shipment_ref}"},
        ]

    total_debit = sum(l["debit_cents"] for l in lines)
    total_credit = sum(l["credit_cents"] for l in lines)
    if total_debit <= 0 or total_debit != total_credit:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Double-entry invariant violated: {total_debit} != {total_credit}",
        )
    return {
        "action_type": body.action_type,
        "shipment_ref": body.shipment_ref,
        "is_balanced": True,
        "total_debit_cents": total_debit,
        "total_credit_cents": total_credit,
        "lines": lines,
    }


# ==============================================================================
# Live 10-Second GPS Telemetry (HTTP + WebSocket Control Tower)
# ==============================================================================


def _resolve_telemetry_actor(
    conn: Request | WebSocket,
    authorization: str | None = None,
    query_token: str | None = None,
) -> VerifiedAccountingActor:
    """Authenticate telemetry HTTP/WS callers via Bearer JWT, trucker_sid cookie, or WS query token."""
    from apps.api_python.auth_profile_router import _resolve_session_record

    raw_auth = (authorization or conn.headers.get("authorization") or "").strip()
    if not raw_auth:
        cookie_tok = conn.cookies.get("trucker_sid")
        if cookie_tok:
            raw_auth = f"Bearer {cookie_tok}"
        elif query_token:
            raw_auth = f"Bearer {query_token.strip()}"
    if not raw_auth:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required for GPS telemetry.",
        )

    sess_rec = _resolve_session_record(raw_auth)
    if sess_rec:
        try:
            uid = uuid.UUID(str(sess_rec["user_id"]))
        except (KeyError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid telemetry session user.",
            ) from exc
        raw_tid = sess_rec.get("tenant_id")
        tid: uuid.UUID | None = None
        if raw_tid:
            with contextlib.suppress(ValueError):
                tid = uuid.UUID(str(raw_tid))
        return VerifiedAccountingActor(
            user_id=uid,
            email="",
            role=str(sess_rec.get("role") or "DRIVER").strip().upper(),
            tenant_id=tid,
            tenant_slug=str(sess_rec.get("tenant_slug") or "").strip().lower(),
        )

    return get_verified_accounting_actor(conn, authorization=raw_auth)  # type: ignore[arg-type]


@app.post("/api/v2/telemetry/ping", status_code=status.HTTP_202_ACCEPTED, tags=["GPS Control Tower"])
async def ingest_gps_ping_http(
    ping: GpsTelemetryPayload,
    request: Request,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_async_session),
    redis_client: aioredis.Redis = Depends(get_redis),
) -> dict[str, Any]:
    """Authenticated HTTP ingestion endpoint for 10-second driver GPS telemetry pings."""
    actor = _resolve_telemetry_actor(request, authorization=authorization)
    truck = await session.scalar(select(Truck).where(Truck.id == ping.truck_id))
    if truck is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Truck not found.")
    if actor.role not in {"SUPER_ADMIN", "PLATFORM_OPS"} and truck.carrier_tenant_id != actor.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: cannot ingest GPS telemetry for another tenant's truck.",
        )
    return await persist_and_publish_gps_ping(session, redis_client, ping)


@app.websocket("/ws/telemetry/control-tower")
async def gps_control_tower_websocket(
    websocket: WebSocket,
    truck_id: uuid.UUID | None = Query(default=None),
    shipment_id: uuid.UUID | None = Query(default=None),
    token: str | None = Query(default=None),
) -> None:
    """Authenticated, tenant-scoped live GPS WebSocket Control Tower stream."""
    try:
        actor = _resolve_telemetry_actor(websocket, query_token=token)
    except HTTPException:
        await websocket.close(code=1008)
        return

    is_privileged = actor.role in {"SUPER_ADMIN", "PLATFORM_OPS"}
    if not is_privileged and actor.tenant_id is None:
        await websocket.close(code=1008)
        return

    if shipment_id is not None:
        if not is_privileged:
            async with AsyncSessionLocal() as session:
                shp = await session.scalar(select(Shipment).where(Shipment.id == shipment_id))
            if shp is None or shp.shipper_tenant_id != actor.tenant_id:
                await websocket.close(code=1008)
                return
        room_key = f"shipment:{shipment_id}"
    elif truck_id is not None:
        if not is_privileged:
            async with AsyncSessionLocal() as session:
                trk = await session.scalar(select(Truck).where(Truck.id == truck_id))
            if trk is None or trk.carrier_tenant_id != actor.tenant_id:
                await websocket.close(code=1008)
                return
        room_key = f"truck:{truck_id}"
    elif is_privileged:
        room_key = "all"
    else:
        room_key = f"tenant:{actor.tenant_id}"

    await gps_manager.connect(websocket, room_key)
    redis_client: aioredis.Redis = websocket.app.state.redis

    try:
        await websocket.send_json(
            {
                "event": "CONNECTED",
                "room": room_key,
                "ping_interval_seconds": int(os.getenv("TELEMETRY_PING_INTERVAL_SECONDS", "10")),
            }
        )
        while True:
            raw_message = await websocket.receive_json()
            if raw_message.get("type") == "HEARTBEAT":
                await websocket.send_json({"event": "HEARTBEAT_ACK"})
                continue

            ping = GpsTelemetryPayload.model_validate(raw_message)
            async with AsyncSessionLocal() as session:
                trk = await session.scalar(select(Truck).where(Truck.id == ping.truck_id))
                if trk is None:
                    await websocket.send_json({"event": "ERROR", "detail": "Truck not found."})
                    continue
                if not is_privileged and trk.carrier_tenant_id != actor.tenant_id:
                    await websocket.send_json(
                        {"event": "ERROR", "detail": "Forbidden: cross-tenant telemetry rejected."}
                    )
                    await websocket.close(code=1008)
                    return
                published = await persist_and_publish_gps_ping(session, redis_client, ping)
            await websocket.send_json({"event": "PING_ACK", "recorded_at": published["recorded_at"]})
    except WebSocketDisconnect:
        await gps_manager.disconnect(websocket, room_key)
    except Exception:
        await gps_manager.disconnect(websocket, room_key)
        with contextlib.suppress(Exception):
            await websocket.close(code=status.WS_1011_INTERNAL_ERROR)


from apps.api_python.fleet_registration_router import router as fleet_reg_router
app.include_router(fleet_reg_router)

from apps.api_python.shipments_router import router as shipments_live_router
app.include_router(shipments_live_router)

from apps.api_python.auth_profile_router import router as auth_profile_router
app.include_router(auth_profile_router)

from apps.api_python.admin_rbac_router import router as admin_rbac_router
app.include_router(admin_rbac_router)

from apps.api_python.enterprise_partners_router import router as enterprise_partners_router
app.include_router(enterprise_partners_router)

from apps.api_python.tenant_isolation_router import router as tenant_isolation_router
app.include_router(tenant_isolation_router)

from apps.api_python.pg_platform_router import router as pg_platform_router
app.include_router(pg_platform_router)

from apps.api_python.workspace_webhooks_domains_router import router as workspace_webhooks_domains_router
app.include_router(workspace_webhooks_domains_router)

from apps.api_python.accounting_phase2_router import router as accounting_phase2_router
from apps.api_python.accounting_phase3_router import router as accounting_phase3_router
from apps.api_python.accounting_phase4_router import router as accounting_phase4_router
from apps.api_python.accounting_phase5_router import router as accounting_phase5_router
from apps.api_python.phase8_global_router import router as phase8_global_router
from apps.api_python.phase9_multimodal_ungm_router import router as phase9_multimodal_ungm_router
from apps.api_python.phase10_scoped_chat_router import router as phase10_scoped_chat_router
from apps.api_python.phase11_ai_copilot_router import router as phase11_ai_copilot_router
from apps.api_python.phase12_router import router as phase12_router
from apps.api_python.custom_fields_router import router as custom_fields_router
from apps.api_python.driver_hrms_wps_router import router as driver_hrms_wps_router
app.include_router(accounting_phase2_router)
app.include_router(accounting_phase3_router)
app.include_router(accounting_phase4_router)
app.include_router(accounting_phase5_router)
app.include_router(phase8_global_router)
app.include_router(phase9_multimodal_ungm_router)
app.include_router(phase10_scoped_chat_router)
app.include_router(phase11_ai_copilot_router)
app.include_router(phase12_router)
app.include_router(custom_fields_router)
app.include_router(driver_hrms_wps_router)
