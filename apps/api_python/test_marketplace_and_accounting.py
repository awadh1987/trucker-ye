"""Trucker OS (trucker-ye.online) — Phase 3 Automated Test Suite (pytest + pytest-asyncio).

Verifies:
1. US GAAP double-entry balance invariants (SUM(debit_cents) == SUM(credit_cents))
2. QuickPay 2.5% + 40% Fuel Advance cap netting & exact USD-cent conservation
3. Multi-currency FX arithmetic across USD, SAR, YER_ADEN, and YER_SANAA
4. Pillar 1 truck registration & availability toggles (AVAILABLE_NOW -> EN_ROUTE_LOADED -> MAINTENANCE)
5. Pillar 2 direct truck rental fee math & Pillar 3 guest PII masking
6. 20-location Yemen/GCC gazetteer GeoJSON, 2-hour $75/hr detention timer, WMS UoM & 3D load-builder
7. Mercury AI negotiation >= 10% broker margin guardrail & Sentinel Vision OCR auditor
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
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_service import (
    AccountingService,
    FuelAdvanceCapExceededError,
    JournalLineInput,
    UnbalancedJournalError,
    calculate_escrow_split,
)
from apps.api_python.ai_agents_service import (
    AtlasCheckCallRequest,
    MercuryNegotiationRequest,
    SentinelAuditRequest,
    run_atlas_check_call,
    run_mercury_negotiation,
    run_sentinel_vision_audit,
)
from apps.api_python.currency_and_accounting_v2 import (
    format_currency_from_usd_cents,
    local_minor_to_usd_cents,
    usd_cents_to_local_minor,
)
from apps.api_python.main import app
from apps.api_python.models import (
    CurrencyCode,
    EscrowContract,
    EscrowStatus,
    GpsTelemetryPing,
    LocaleCode,
    LogisticsHub,
    Shipment,
    ShipmentStatus,
    Tenant,
    TenantType,
    Truck,
    TruckAvailabilityStatus,
    TruckType,
    bootstrap_database,
    get_async_session,
)
from apps.api_python.routers_marketplace import is_authenticated_caller, mask_phone_number
from apps.api_python.routers_search_engine import YEMEN_GCC_GAZETTEER, match_gazetteer
from apps.api_python.routers_telemetry import (
    _SEEN_EVENT_KEYS,
    _verify_eld_webhook_hmac,
    compute_detention_from_dwell,
    evaluate_reefer_excursion,
)
from apps.api_python.routers_wms import (
    CargoUnitInput,
    LoadBuilderPlanRequest,
    TrailerProfileCode,
    UomLadderConfig,
    WmsUomCode,
    convert_uom_quantity,
    plan_3d_trailer_load,
)


# ==============================================================================
# 1. US GAAP Double-Entry Invariants, QuickPay 2.5% & Fuel Advance 40% Cap
# ==============================================================================


def test_escrow_split_quickpay_and_fuel_advance_exact_conservation() -> None:
    """Gross = $2,400 (240,000¢), 5% comm, 40% fuel advance, 2.5% QuickPay must conserve every cent."""
    split = calculate_escrow_split(
        gross_amount_cents=240_000,
        platform_commission_bps=500,
        fuel_advance_cents=96_000,
        quickpay_elected=True,
        quickpay_fee_bps=250,
    )
    assert split.platform_commission_cents == 12_000  # 5% of 240,000
    assert split.max_fuel_advance_cents == 96_000  # 40% cap
    assert split.fuel_advance_cents == 96_000
    # Carrier gross entitlement = 240,000 - 12,000 = 228,000; 2.5% QuickPay = 5,700
    assert split.quickpay_fee_cents == 5_700
    assert split.carrier_net_payout_cents == 126_300
    assert split.is_exact_conservation is True
    assert split.sum_check_cents == 240_000


def test_fuel_advance_exceeding_40_percent_raises_error() -> None:
    """Any fuel advance strictly above 40% of gross freight must be rejected."""
    with pytest.raises(FuelAdvanceCapExceededError):
        calculate_escrow_split(
            gross_amount_cents=100_000,
            platform_commission_bps=500,
            fuel_advance_cents=40_001,
            quickpay_elected=False,
        )


def test_journal_line_rejects_dual_sided_or_zero_amounts() -> None:
    """US GAAP lines must strictly be debit-only OR credit-only."""
    with pytest.raises(ValidationError):
        JournalLineInput(account_code="1010", debit_cents=1000, credit_cents=1000)
    with pytest.raises(ValidationError):
        JournalLineInput(account_code="1010", debit_cents=0, credit_cents=0)


@pytest.mark.asyncio
async def test_post_journal_entry_rejects_unbalanced_lines() -> None:
    """AccountingService must raise UnbalancedJournalError when SUM(debit) != SUM(credit)."""
    mock_session = AsyncMock(spec=AsyncSession)
    mock_session.scalar.return_value = None

    with pytest.raises(UnbalancedJournalError):
        await AccountingService.post_journal_entry(
            mock_session,
            idempotency_key="test:unbalanced:1",
            reference_type="TEST",
            reference_id=uuid.uuid4(),
            description_en="Unbalanced test",
            description_ar="قيد غير متوازن",
            lines=[
                JournalLineInput(account_code="1010", debit_cents=50_000),
                JournalLineInput(account_code="2100", credit_cents=49_999),
            ],
        )


# ==============================================================================
# 2. Multi-Currency FX Engine (USD, SAR, YER Aden, YER Sana'a)
# ==============================================================================


def test_four_currency_conversion_and_bilingual_formatting() -> None:
    """Verify exact integer conversion across USD, SAR, YER Aden (2050), and YER Sana'a (535)."""
    usd_cents = 100_00  # $100.00
    assert usd_cents_to_local_minor(usd_cents, CurrencyCode.SAR, Decimal("3.750000")) == 37_500
    assert usd_cents_to_local_minor(usd_cents, CurrencyCode.YER_ADEN, Decimal("2050.000000")) == 205_000
    assert usd_cents_to_local_minor(usd_cents, CurrencyCode.YER_SANAA, Decimal("535.000000")) == 53_500

    # Round-trip back to USD cents
    assert local_minor_to_usd_cents(205_000, CurrencyCode.YER_ADEN, Decimal("2050.000000")) == 10_000
    assert local_minor_to_usd_cents(53_500, CurrencyCode.YER_SANAA, Decimal("535.000000")) == 10_000

    formatted_ar = format_currency_from_usd_cents(
        usd_cents, CurrencyCode.YER_ADEN, Decimal("2050.000000"), LocaleCode.AR
    )
    assert "205,000" in formatted_ar
    assert "عدن" in formatted_ar


# ==============================================================================
# 3. Pillar 1 Status Toggles, Pillar 2 Direct Rental & Pillar 3 PII Masking
# ==============================================================================


def test_pillar_3_guest_pii_masking_rules() -> None:
    """Unauthenticated visitors must receive redacted phone strings."""
    assert is_authenticated_caller(None) is False
    assert is_authenticated_caller("Bearer short") is False
    assert is_authenticated_caller("Bearer valid_jwt_token_payload_12345") is True
    masked = mask_phone_number("+967 777 312 884")
    assert "***" in masked
    assert "312" not in masked
    assert masked.endswith("84")


@pytest.mark.asyncio
async def test_pillar_1_truck_status_toggle_and_pillar_2_direct_rental_api() -> None:
    """Verify PATCH /v2/trucks/{id}/status & POST /v2/marketplace/trucks/rent via ASGI client."""
    truck_id = uuid.uuid4()
    carrier_id = uuid.uuid4()
    shipper_id = uuid.uuid4()

    truck = Truck(
        id=truck_id,
        carrier_tenant_id=carrier_id,
        plate_number="YE-ADE-55011",
        plate_country_iso2="YE",
        truck_type=TruckType.FLATBED_12M,
        make_model="Mercedes Actros 3340",
        manufacture_year=2023,
        payload_capacity_kg=28_000,
        cargo_volume_cbm=Decimal("65.00"),
        availability_status=TruckAvailabilityStatus.AVAILABLE_NOW,
        allow_direct_rental=True,
        is_public_listed=True,
        daily_rental_rate_cents=40_000,
        per_km_rate_cents=200,
    )

    mock_session = AsyncMock(spec=AsyncSession)
    mock_session.add = MagicMock()
    mock_session.scalar.side_effect = [truck, truck, truck, None]

    async def override_session():
        yield mock_session

    app.dependency_overrides[get_async_session] = override_session
    app.state.redis = None
    try:
        from apps.api_python.accounting_auth import create_accounting_jwt

        carrier_tok = create_accounting_jwt(
            user_id=uuid.uuid4(),
            role="CARRIER_ADMIN",
            tenant_id=carrier_id,
            tenant_slug="carrier-owner",
        )
        other_carrier_tok = create_accounting_jwt(
            user_id=uuid.uuid4(),
            role="CARRIER_ADMIN",
            tenant_id=uuid.uuid4(),
            tenant_slug="other-carrier",
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 0a. SEC-011: Unauthenticated truck status toggle MUST be rejected (401)
            unauth_toggle = await client.patch(
                f"/v2/trucks/{truck_id}/status",
                json={"availability_status": "AVAILABLE_SOON"},
            )
            assert unauth_toggle.status_code == 401

            # 0b. SEC-011: Cross-tenant truck status toggle MUST be rejected (403)
            cross_toggle = await client.patch(
                f"/v2/trucks/{truck_id}/status",
                headers={"Authorization": f"Bearer {other_carrier_tok}"},
                json={"availability_status": "AVAILABLE_SOON"},
            )
            assert cross_toggle.status_code == 403

            # 1. Toggle availability status to AVAILABLE_SOON with live Aden coordinates
            toggle_resp = await client.patch(
                f"/v2/trucks/{truck_id}/status",
                headers={"Authorization": f"Bearer {carrier_tok}"},
                json={
                    "availability_status": "AVAILABLE_SOON",
                    "reason_note": "Finishing unloading at Aden Port",
                    "latitude": 12.7855,
                    "longitude": 45.0187,
                },
            )
            assert toggle_resp.status_code == 200
            toggle_data = toggle_resp.json()
            assert toggle_data["previous_status"] == "AVAILABLE_NOW"
            assert toggle_data["availability_status"] == "AVAILABLE_SOON"

            # 2. SEC-004: Unauthenticated direct rental MUST be rejected (401)
            r_unauth = await client.post(
                "/v2/marketplace/trucks/rent",
                json={
                    "shipper_tenant_id": str(shipper_id),
                    "vehicle_id": str(truck_id),
                    "start_at": datetime.now(timezone.utc).isoformat(),
                    "rental_days": 5,
                    "display_currency": "USD",
                    "platform_commission_bps": 0,
                    "settle_immediately": False,
                },
            )
            assert r_unauth.status_code == 401

            # 2b. Cross-tenant rental attempt MUST be rejected (403)
            other_shipper_tok = create_accounting_jwt(
                user_id=uuid.uuid4(),
                role="SHIPPER_ADMIN",
                tenant_id=uuid.uuid4(),
                tenant_slug="other-shipper",
            )
            r_cross = await client.post(
                "/v2/marketplace/trucks/rent",
                headers={"Authorization": f"Bearer {other_shipper_tok}"},
                json={
                    "shipper_tenant_id": str(shipper_id),
                    "vehicle_id": str(truck_id),
                    "start_at": datetime.now(timezone.utc).isoformat(),
                    "rental_days": 5,
                    "display_currency": "USD",
                    "platform_commission_bps": 0,
                    "settle_immediately": False,
                },
            )
            assert r_cross.status_code == 403

            # 2c. Authorized shipper sending platform_commission_bps=0 STILL gets server-side 5% fee
            shipper_tok = create_accounting_jwt(
                user_id=uuid.uuid4(),
                role="SHIPPER_ADMIN",
                tenant_id=shipper_id,
                tenant_slug="shipper-a",
            )
            rent_resp = await client.post(
                "/v2/marketplace/trucks/rent",
                headers={"Authorization": f"Bearer {shipper_tok}"},
                json={
                    "shipper_tenant_id": str(shipper_id),
                    "vehicle_id": str(truck_id),
                    "start_at": datetime.now(timezone.utc).isoformat(),
                    "rental_days": 5,
                    "display_currency": "USD",
                    "platform_commission_bps": 0,
                    "settle_immediately": False,
                },
            )
            assert rent_resp.status_code == 201
            rent_data = rent_resp.json()
            assert rent_data["daily_rate_cents"] == 40_000
            assert rent_data["platform_fee_cents"] == 7_000
            assert rent_data["total_rental_cents"] == 207_000
            assert rent_data["carrier_payout_cents"] == 200_000
            assert truck.availability_status == TruckAvailabilityStatus.EN_ROUTE_LOADED
    finally:
        app.dependency_overrides.clear()


# ==============================================================================
# 4. Geospatial Gazetteer, Detention Timer, WMS 3D Load Builder & AI Guardrails
# ==============================================================================


def test_gazetteer_contains_all_20_yemen_and_gcc_hubs() -> None:
    """Confirm all 20 required Yemen & GCC hubs are indexed with valid coordinates."""
    assert len(YEMEN_GCC_GAZETTEER) == 20
    assert len(match_gazetteer("Wadeeah")) == 1
    assert len(match_gazetteer("صرفيت")) == 1
    assert len(match_gazetteer("Dubai")) == 1


def test_detention_timer_2_hours_free_and_75_per_hour_billable() -> None:
    """2 hours free; 2h 30m dwell = 30 billable minutes = $37.50 (3,750 USD cents)."""
    free_check = compute_detention_from_dwell(7_200, "ARRIVED_PICKUP")
    assert free_check.is_detention_active is False
    assert free_check.billable_detention_cents == 0

    billable = compute_detention_from_dwell(9_000, "ARRIVED_PICKUP")
    assert billable.is_detention_active is True
    assert billable.billable_detention_minutes == 30
    assert billable.billable_detention_cents == 3_750

    reefer_alert = evaluate_reefer_excursion(Decimal("-18.0"), Decimal("-12.0"))
    assert reefer_alert["alert"] is True


@pytest.mark.asyncio
async def test_eld_webhook_hmac_verification_and_replay_window(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify HMAC-SHA256 raw/timestamped signature checks and replay rejection."""
    from fastapi import HTTPException
    from starlette.requests import Request

    secret = "test-eld-secret-samsara"
    monkeypatch.setenv("ELD_WEBHOOK_SECRET_SAMSARA", secret)
    monkeypatch.setenv("ELD_WEBHOOK_REPLAY_WINDOW_SECONDS", "300")

    body = b'{"lat": 12.7855, "lng": 45.0187}'
    now_ts = str(int(datetime.now(timezone.utc).timestamp()))
    raw_sig = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    ts_sig = "sha256=" + hmac.new(secret.encode(), f"{now_ts}.".encode() + body, hashlib.sha256).hexdigest()

    def make_req(headers: dict[str, str]) -> Request:
        scope = {
            "type": "http",
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        }
        return Request(scope)

    assert _verify_eld_webhook_hmac("samsara", body, make_req({"x-trucker-signature-256": raw_sig})) == "HMAC_VERIFIED"
    assert (
        _verify_eld_webhook_hmac(
            "samsara",
            body,
            make_req({"x-trucker-signature-256": ts_sig, "x-trucker-timestamp": now_ts}),
        )
        == "HMAC_VERIFIED"
    )

    with pytest.raises(HTTPException) as exc_missing:
        _verify_eld_webhook_hmac("samsara", body, make_req({}))
    assert exc_missing.value.status_code == 401

    with pytest.raises(HTTPException) as exc_bad:
        _verify_eld_webhook_hmac("samsara", body, make_req({"x-trucker-signature-256": "sha256=" + "0" * 64}))
    assert exc_bad.value.status_code == 401

    expired_ts = str(int(datetime.now(timezone.utc).timestamp()) - 900)
    expired_sig = "sha256=" + hmac.new(secret.encode(), f"{expired_ts}.".encode() + body, hashlib.sha256).hexdigest()
    with pytest.raises(HTTPException) as exc_exp:
        _verify_eld_webhook_hmac(
            "samsara",
            body,
            make_req({"x-trucker-signature-256": expired_sig, "x-trucker-timestamp": expired_ts}),
        )
    assert exc_exp.value.status_code == 401


@pytest.mark.asyncio
async def test_eld_webhook_ingestion_idempotency_and_control_tower_privacy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify POST /v2/telemetry/webhooks/{provider} (202, replay, 401) & CITY_LEVEL privacy."""
    _SEEN_EVENT_KEYS.clear()
    secret = "test-eld-webhook-secret"
    monkeypatch.setenv("ELD_WEBHOOK_SECRET_SAMSARA", secret)

    truck_id = uuid.uuid4()
    carrier_id = uuid.uuid4()
    truck = Truck(
        id=truck_id,
        carrier_tenant_id=carrier_id,
        plate_number="YE-ADE-77402",
        plate_country_iso2="YE",
        truck_type=TruckType.REEFER_CHILLED,
        make_model="Volvo FH16",
        manufacture_year=2024,
        payload_capacity_kg=24_000,
        cargo_volume_cbm=Decimal("60.00"),
        availability_status=TruckAvailabilityStatus.AVAILABLE_NOW,
    )

    mock_session = AsyncMock(spec=AsyncSession)
    mock_session.add = MagicMock()
    # Calls: 1) _resolve_eld_truck -> truck, 2) active shipment -> None, 3) existing_ping -> None
    mock_session.scalar.side_effect = [truck, None, None]

    async def override_session():
        yield mock_session

    app.dependency_overrides[get_async_session] = override_session
    app.state.redis = None
    try:
        payload_dict = {
            "provider_event_id": "sam-evt-998811",
            "plate_number": "YE-ADE-77402",
            "lat": 12.785497,
            "lng": 45.018654,
            "speed_mph": 50,
            "heading": 120,
            "reefer_temp_fahrenheit": 35.6,
            "recorded_at": "2026-12-15T09:00:00Z",
        }
        raw_body = json.dumps(payload_dict).encode("utf-8")
        good_sig = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 1. Invalid HMAC rejected with 401
            bad_resp = await client.post(
                "/v2/telemetry/webhooks/samsara",
                content=raw_body,
                headers={"Content-Type": "application/json", "X-Trucker-Signature-256": "sha256=" + "f" * 64},
            )
            assert bad_resp.status_code == 401

            # 2. Valid signed ping accepted (202) with mph->km/h & F->C normalization
            ok_resp = await client.post(
                "/v2/telemetry/webhooks/samsara",
                content=raw_body,
                headers={"Content-Type": "application/json", "X-Trucker-Signature-256": good_sig},
            )
            assert ok_resp.status_code == 202
            ok_data = ok_resp.json()
            assert ok_data["deduplicated"] is False
            assert ok_data["auth_mode"] == "HMAC_VERIFIED"
            assert ok_data["provider"] == "samsara"
            assert ok_data["speed_kmh"] == pytest.approx(80.47, rel=1e-2)
            assert ok_data["reefer_temp_celsius"] == pytest.approx(2.0, rel=1e-2)

            # 3. Duplicate replay returns 202 with deduplicated=True and zero extra DB writes
            mock_session.scalar.side_effect = [truck, None]
            replay_resp = await client.post(
                "/v2/telemetry/webhooks/samsara",
                content=raw_body,
                headers={"Content-Type": "application/json", "X-Trucker-Signature-256": good_sig},
            )
            assert replay_resp.status_code == 202
            replay_data = replay_resp.json()
            assert replay_data["deduplicated"] is True
            assert replay_data["idempotent_replay"] is True

            # 4. Control tower enforces CITY_LEVEL rounding on geofence_events for non-live trucks
            live_truck_id = uuid.uuid4()
            live_truck = Truck(
                id=live_truck_id,
                carrier_tenant_id=carrier_id,
                plate_number="SA-RUH-90418",
                plate_country_iso2="SA",
                truck_type=TruckType.FLATBED_12M,
                make_model="Scania R500",
                manufacture_year=2024,
                payload_capacity_kg=28_000,
                cargo_volume_cbm=Decimal("65.00"),
                availability_status=TruckAvailabilityStatus.EN_ROUTE_LOADED,
            )
            now_dt = datetime.now(timezone.utc)
            ping_city = GpsTelemetryPing(
                truck_id=truck_id,
                recorded_at=now_dt,
                latitude=Decimal("12.785497"),
                longitude=Decimal("45.018654"),
                location="SRID=4326;POINT(45.018654 12.785497)",
                speed_kmh=Decimal("40.00"),
                heading_deg=Decimal("90.00"),
            )
            ping_live = GpsTelemetryPing(
                truck_id=live_truck_id,
                recorded_at=now_dt,
                latitude=Decimal("15.369445"),
                longitude=Decimal("44.191006"),
                location="SRID=4326;POINT(44.191006 15.369445)",
                speed_kmh=Decimal("75.00"),
                heading_deg=Decimal("10.00"),
            )

            class _ScalarList:
                def __init__(self, rows: list[Any]) -> None:
                    self._rows = rows

                def all(self) -> list[Any]:
                    return self._rows

            mock_session.scalars.side_effect = [
                _ScalarList([truck, live_truck]),  # trucks
                _ScalarList([]),  # tenants
                _ScalarList([]),  # hubs
                _ScalarList([]),  # shipments
                _ScalarList([]),  # users
                _ScalarList([ping_city, ping_live]),  # recent_pings
            ]

            ct_resp = await client.get("/v2/telemetry/control-tower")
            assert ct_resp.status_code == 200
            ct_data = ct_resp.json()
            ev_by_truck = {e["truck_id"]: e for e in ct_data["geofence_events"]}
            assert ev_by_truck[str(truck_id)]["privacy_mode"] == "CITY_LEVEL"
            assert ev_by_truck[str(truck_id)]["latitude"] == 12.79
            assert ev_by_truck[str(truck_id)]["longitude"] == 45.02
            assert ev_by_truck[str(truck_id)]["speed_kmh"] == 0.0
            assert ev_by_truck[str(live_truck_id)]["privacy_mode"] == "LIVE_SHIPMENT"
            assert ev_by_truck[str(live_truck_id)]["latitude"] == 15.36945
            assert ev_by_truck[str(live_truck_id)]["longitude"] == 44.19101
    finally:
        _SEEN_EVENT_KEYS.clear()
        app.dependency_overrides.clear()


def test_wms_uom_converter_and_3d_load_builder_dot_weight() -> None:
    """Verify EA/BOX/CASE/PALLET conversion and 3D trailer DOT payload enforcement."""
    conv = convert_uom_quantity(
        Decimal("2"),
        WmsUomCode.PALLET,
        WmsUomCode.BOX,
        UomLadderConfig(ea_per_box=Decimal("12"), boxes_per_case=Decimal("4"), cases_per_pallet=Decimal("40")),
    )
    assert conv["base_ea_quantity"] == 3840.0
    assert conv["converted_quantity"] == 320.0

    plan = plan_3d_trailer_load(
        LoadBuilderPlanRequest(
            trailer_profile=TrailerProfileCode.SPRINTER_VAN,
            items=[
                CargoUnitInput(
                    sku="MED-PAL-01",
                    label="Medical Cold Box",
                    quantity=4,
                    length_cm=120,
                    width_cm=80,
                    height_cm=90,
                    weight_kg=500.0,
                )
            ],
        )
    )
    # Sprinter max payload is 1,588 kg -> 3 units (1,500 kg) fit, 4th overflows DOT weight
    assert plan["summary"]["placed_units"] == 3
    assert plan["summary"]["overflow_units"] == 1
    assert plan["overflow"][0]["reason"] == "DOT_WEIGHT_LIMIT_EXCEEDED"
    assert plan["summary"]["dot_weight_compliant"] is True


@pytest.mark.asyncio
async def test_ai_agents_atlas_mercury_margin_guardrail_and_sentinel() -> None:
    """Verify Mercury NEVER violates >=10% broker margin, Atlas triages delays, Sentinel audits seals."""
    # Mercury asked for 95% of shipper sell rate (only 5% margin) -> must counter/walk-away at <= 90%
    negotiation = run_mercury_negotiation(
        MercuryNegotiationRequest(
            shipment_ref="SHP-2026-0991",
            shipper_sell_rate_cents=300_000,
            carrier_ask_cents=285_000,
            negotiation_round=4,
            locale=LocaleCode.EN,
        )
    )
    assert negotiation["decision"] == "WALK_AWAY_MARGIN_GUARDRAIL"
    assert negotiation["counter_or_accepted_cents"] == 270_000
    assert negotiation["projected_broker_margin_pct"] >= 10.0
    assert negotiation["margin_guardrail_enforced"] is True

    # Atlas detects customs delay in Arabic transcript
    atlas = run_atlas_check_call(
        AtlasCheckCallRequest(
            shipment_ref="SHP-2026-0991",
            driver_name="صالح اليافعي",
            driver_phone_e164="+967771482910",
            locale=LocaleCode.AR,
            scheduled_eta_hours=6.0,
            gps_estimated_eta_hours=9.5,
            last_location_label="منفذ الوديعة البري",
            driver_transcript="يوجد تأخير في طابور الجمارك بالمنفذ",
        )
    )
    assert atlas["requires_human_dispatcher"] is True
    assert atlas["triage_status"] == "DELAY_WARNING"

    # Sentinel seal & lumper checks
    seal_ok = await run_sentinel_vision_audit(
        SentinelAuditRequest(
            shipment_ref="SHP-2026-0991",
            audit_type="SEAL_VERIFICATION",
            expected_seal_number="YE-SEAL-88412",
            ocr_extracted_text="Container rear door intact bolt seal YE-SEAL-88412",
        )
    )
    assert seal_ok["audit_passed"] is True

    lumper_over = await run_sentinel_vision_audit(
        SentinelAuditRequest(
            shipment_ref="SHP-2026-0991",
            audit_type="LUMPER_RECEIPT",
            ocr_extracted_text="Warehouse Unloading Lumper Total: $425.00",
            max_approved_lumper_cents=35_000,
        )
    )
    assert lumper_over["audit_passed"] is False
    assert lumper_over["anomaly_code"] == "LUMPER_FEE_EXCEEDS_POLICY_CAP"


# ==============================================================================
# 5. Live PostgreSQL + PostGIS Integration Test (Runs when TEST_DATABASE_URL is set)
# ==============================================================================


@pytest.mark.asyncio
async def test_live_postgres_end_to_end_escrow_double_entry_settlement() -> None:
    """End-to-end PostgreSQL integration test: Escrow Fund -> 40% Fuel Advance -> QuickPay Settle."""
    test_db_url = os.getenv("TEST_DATABASE_URL")
    if not test_db_url:
        pytest.skip("Set TEST_DATABASE_URL to run live PostgreSQL/PostGIS integration test.")

    test_engine = create_async_engine(test_db_url)
    await bootstrap_database(test_engine)
    session_factory = async_sessionmaker(test_engine, expire_on_commit=False)

    async with session_factory() as session:
        shipper = Tenant(
            slug=f"shipper-{uuid.uuid4().hex[:6]}",
            name_en="Test Shipper",
            name_ar="شاحن تجريبي",
            tenant_type=TenantType.SHIPPER_ENTERPRISE,
        )
        carrier = Tenant(
            slug=f"carrier-{uuid.uuid4().hex[:6]}",
            name_en="Test Carrier",
            name_ar="ناقل تجريبي",
            tenant_type=TenantType.CARRIER_FLEET,
        )
        session.add_all([shipper, carrier])
        await session.flush()

        origin_hub = await session.scalar(
            select(LogisticsHub).where(LogisticsHub.hub_code == "YE-ADE")
        )
        dest_hub = await session.scalar(
            select(LogisticsHub).where(LogisticsHub.hub_code == "YE-SAH")
        )
        assert origin_hub is not None and dest_hub is not None

        now = datetime.now(timezone.utc)
        shipment = Shipment(
            reference_code=f"SHP-TEST-{uuid.uuid4().hex[:6].upper()}",
            shipper_tenant_id=shipper.id,
            assigned_carrier_tenant_id=carrier.id,
            origin_hub_id=origin_hub.id,
            destination_hub_id=dest_hub.id,
            origin_location="SRID=4326;POINT(45.018654 12.785497)",
            destination_location="SRID=4326;POINT(44.191006 15.369445)",
            origin_address_en="Aden Port",
            origin_address_ar="ميناء عدن",
            destination_address_en="Sanaa Hub",
            destination_address_ar="مركز صنعاء",
            title_en="20 MT Grain",
            title_ar="20 طن حبوب",
            commodity_category="GRAIN",
            required_truck_type=TruckType.FLATBED_12M,
            cargo_weight_kg=20_000,
            cargo_volume_cbm=Decimal("40.00"),
            estimated_distance_km=Decimal("365.00"),
            pickup_window_start=now,
            pickup_window_end=now + timedelta(hours=4),
            delivery_deadline_at=now + timedelta(days=2),
            status=ShipmentStatus.ESCROW_FUNDED,
            shipper_contact_phone="+967777000111",
            consignee_contact_phone="+967777000222",
            target_rate_cents=200_000,
            agreed_rate_cents=200_000,
        )
        session.add(shipment)
        await session.flush()

        escrow = EscrowContract(
            shipment_id=shipment.id,
            shipper_tenant_id=shipper.id,
            carrier_tenant_id=carrier.id,
            gross_amount_cents=200_000,
            platform_commission_bps=500,
            platform_commission_cents=10_000,
            carrier_net_payout_cents=190_000,
            status=EscrowStatus.PENDING_DEPOSIT,
        )
        session.add(escrow)
        await session.flush()

        je_fund = await AccountingService.fund_escrow_deposit(
            session, escrow_id=escrow.id, funding_currency=CurrencyCode.USD
        )
        assert je_fund.is_balanced is True

        je_fuel = await AccountingService.disburse_fuel_advance(
            session, escrow_id=escrow.id, advance_cents=80_000, payout_currency=CurrencyCode.YER_ADEN
        )
        assert je_fuel.is_balanced is True

        settlement = await AccountingService.settle_escrow_and_release_carrier_payout(
            session, escrow_id=escrow.id, quickpay_elected=True, payout_currency=CurrencyCode.SAR
        )
        assert settlement.journal_entry.is_balanced is True
        assert settlement.net_payout_cents == 105_250  # 200k - 10k comm - 80k fuel - 4,750 QuickPay
        await session.rollback()

    await test_engine.dispose()


@pytest.mark.asyncio
async def test_dialect_agnostic_sqlite_metadata_create_all() -> None:
    """Verify Uuid, JSON variant, func.now(), and Geo POINT variant create cleanly on in-memory SQLite."""
    sqlite_engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        await bootstrap_database(sqlite_engine)
        session_factory = async_sessionmaker(sqlite_engine, expire_on_commit=False)
        async with session_factory() as session:
            tenant = Tenant(
                slug=f"sqlite-check-{uuid.uuid4().hex[:6]}",
                name_en="SQLite Compatibility Fleet",
                name_ar="أسطول توافق SQLite",
                tenant_type=TenantType.CARRIER_FLEET,
                branding_config={"accent": "#F59E0B"},
            )
            session.add(tenant)
            await session.flush()
            truck = Truck(
                carrier_tenant_id=tenant.id,
                plate_number=f"YE-TST-{uuid.uuid4().hex[:5].upper()}",
                truck_type=TruckType.FLATBED_12M,
                make_model="Volvo FH16",
                manufacture_year=2024,
                payload_capacity_kg=25_000,
                cargo_volume_cbm=Decimal("60.00"),
                current_location="SRID=4326;POINT(45.018654 12.785497)",
            )
            session.add(truck)
            await session.commit()
            assert tenant.created_at is not None
            assert tenant.branding_config == {"accent": "#F59E0B"}
            assert truck.id is not None
    finally:
        await sqlite_engine.dispose()


@pytest.mark.asyncio
async def test_live_postgres_postgis_st_dwithin_geofence_detention_and_control_tower() -> None:
    """Verify PostGIS ST_DWithin/ST_Distance geofence arrival, 2.5h detention, departure & radius filter."""
    test_db_url = os.getenv("TEST_DATABASE_URL")
    if not test_db_url:
        pytest.skip("Set TEST_DATABASE_URL to run live PostgreSQL/PostGIS geofence integration test.")

    from apps.api_python.routers_telemetry import _session_supports_postgis

    test_engine = create_async_engine(test_db_url)
    await bootstrap_database(test_engine)
    session_factory = async_sessionmaker(test_engine, expire_on_commit=False)

    created_ids: dict[str, uuid.UUID] = {}
    async with session_factory() as session:
        assert await _session_supports_postgis(session) is True

        shipper = Tenant(
            slug=f"pg-shipper-{uuid.uuid4().hex[:6]}",
            name_en="PostGIS Shipper",
            name_ar="شاحن بوستجيس",
            tenant_type=TenantType.SHIPPER_ENTERPRISE,
        )
        carrier = Tenant(
            slug=f"pg-carrier-{uuid.uuid4().hex[:6]}",
            name_en="PostGIS Carrier",
            name_ar="ناقل بوستجيس",
            tenant_type=TenantType.CARRIER_FLEET,
        )
        session.add_all([shipper, carrier])
        await session.flush()

        origin_hub = await session.scalar(select(LogisticsHub).where(LogisticsHub.hub_code == "YE-ADE"))
        dest_hub = await session.scalar(select(LogisticsHub).where(LogisticsHub.hub_code == "YE-SAH"))
        assert origin_hub is not None and dest_hub is not None

        truck = Truck(
            carrier_tenant_id=carrier.id,
            home_hub_id=origin_hub.id,
            plate_number=f"YE-PG-{uuid.uuid4().hex[:5].upper()}",
            truck_type=TruckType.FLATBED_12M,
            make_model="Mercedes Actros",
            manufacture_year=2024,
            payload_capacity_kg=25_000,
            cargo_volume_cbm=Decimal("60.00"),
            availability_status=TruckAvailabilityStatus.EN_ROUTE_LOADED,
        )
        session.add(truck)
        await session.flush()

        now = datetime.now(timezone.utc)
        shipment = Shipment(
            reference_code=f"SHP-PG-{uuid.uuid4().hex[:6].upper()}",
            shipper_tenant_id=shipper.id,
            assigned_carrier_tenant_id=carrier.id,
            assigned_truck_id=truck.id,
            origin_hub_id=origin_hub.id,
            destination_hub_id=dest_hub.id,
            origin_location="SRID=4326;POINT(45.018654 12.785497)",
            destination_location="SRID=4326;POINT(44.191006 15.369445)",
            origin_address_en="Aden Port",
            origin_address_ar="ميناء عدن",
            destination_address_en="Sanaa Hub",
            destination_address_ar="مركز صنعاء",
            title_en="PostGIS Freight",
            title_ar="شحنة بوستجيس",
            commodity_category="GENERAL",
            required_truck_type=TruckType.FLATBED_12M,
            cargo_weight_kg=18_000,
            cargo_volume_cbm=Decimal("35.00"),
            estimated_distance_km=Decimal("365.00"),
            pickup_window_start=now - timedelta(hours=3),
            pickup_window_end=now + timedelta(hours=1),
            delivery_deadline_at=now + timedelta(days=2),
            status=ShipmentStatus.DISPATCHED,
            shipper_contact_phone="+967777000111",
            consignee_contact_phone="+967777000222",
            target_rate_cents=150_000,
            agreed_rate_cents=150_000,
        )
        session.add(shipment)
        await session.commit()
        created_ids = {
            "shipper_id": shipper.id,
            "carrier_id": carrier.id,
            "truck_id": truck.id,
            "shipment_id": shipment.id,
        }

    async def override_session():
        async with session_factory() as s:
            yield s

    app.dependency_overrides[get_async_session] = override_session
    app.state.redis = None
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            t_start = now - timedelta(seconds=9_000)  # 2h 30m ago inside Aden Port geofence
            p1 = await client.post(
                "/v2/telemetry/pings",
                json={
                    "truck_id": str(created_ids["truck_id"]),
                    "shipment_id": str(created_ids["shipment_id"]),
                    "latitude": 12.7856,
                    "longitude": 45.0187,
                    "speed_kmh": 0.0,
                    "recorded_at": t_start.isoformat(),
                },
            )
            assert p1.status_code == 202
            assert p1.json()["geofence_state"] == "ARRIVED_PICKUP"

            p2 = await client.post(
                "/v2/telemetry/pings",
                json={
                    "truck_id": str(created_ids["truck_id"]),
                    "shipment_id": str(created_ids["shipment_id"]),
                    "latitude": 12.7856,
                    "longitude": 45.0187,
                    "speed_kmh": 0.0,
                    "recorded_at": now.isoformat(),
                },
            )
            assert p2.status_code == 202
            d2 = p2.json()
            assert d2["geofence_state"] == "ARRIVED_PICKUP"
            assert d2["detention"]["is_detention_active"] is True
            assert d2["detention"]["billable_detention_minutes"] == 30
            assert d2["detention"]["billable_detention_cents"] == 3_750
            assert d2["detention"]["distance_to_pickup_meters"] < 804.672

            p3 = await client.post(
                "/v2/telemetry/pings",
                json={
                    "truck_id": str(created_ids["truck_id"]),
                    "shipment_id": str(created_ids["shipment_id"]),
                    "latitude": 12.8300,
                    "longitude": 45.0500,
                    "speed_kmh": 65.0,
                    "recorded_at": (now + timedelta(seconds=30)).isoformat(),
                },
            )
            assert p3.status_code == 202
            d3 = p3.json()
            assert d3["geofence_state"] == "DEPARTED_PICKUP"
            assert d3["detention"]["distance_to_pickup_meters"] > 804.672

            ct = await client.get(
                "/v2/telemetry/control-tower",
                params={"near_lat": 12.8300, "near_lng": 45.0500, "radius_meters": 2000},
            )
            assert ct.status_code == 200
            matched_units = [u for u in ct.json()["units"] if u["id"] == str(created_ids["truck_id"])]
            assert len(matched_units) == 1
            assert matched_units[0]["privacy_mode"] == "LIVE_SHIPMENT"
    finally:
        app.dependency_overrides.clear()
        async with session_factory() as cleanup:
            sh_row = await cleanup.get(Shipment, created_ids["shipment_id"])
            if sh_row is not None:
                await cleanup.delete(sh_row)
            tr_row = await cleanup.get(Truck, created_ids["truck_id"])
            if tr_row is not None:
                await cleanup.delete(tr_row)
            for tid in (created_ids["shipper_id"], created_ids["carrier_id"]):
                t_row = await cleanup.get(Tenant, tid)
                if t_row is not None:
                    await cleanup.delete(t_row)
            await cleanup.commit()
        await test_engine.dispose()


@pytest.mark.asyncio
async def test_sqlite_fallback_geofence_and_detention() -> None:
    """Verify haversine_km SQLite fallback produces identical geofence & 2.5h detention outcomes."""
    from apps.api_python.routers_telemetry import _session_supports_postgis

    sqlite_engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    await bootstrap_database(sqlite_engine)
    session_factory = async_sessionmaker(sqlite_engine, expire_on_commit=False)

    async with session_factory() as session:
        assert await _session_supports_postgis(session) is False

        shipper = Tenant(
            slug="sq-shipper",
            name_en="SQLite Shipper",
            name_ar="شاحن SQLite",
            tenant_type=TenantType.SHIPPER_ENTERPRISE,
        )
        carrier = Tenant(
            slug="sq-carrier",
            name_en="SQLite Carrier",
            name_ar="ناقل SQLite",
            tenant_type=TenantType.CARRIER_FLEET,
        )
        origin_hub = LogisticsHub(
            hub_code="YE-ADE-TST",
            name_en="Aden Port Test",
            name_ar="ميناء عدن تجريبي",
            country_iso2="YE",
            region_zone="SOUTH_YEMEN",
            latitude=Decimal("12.785497"),
            longitude=Decimal("45.018654"),
            location="SRID=4326;POINT(45.018654 12.785497)",
        )
        dest_hub = LogisticsHub(
            hub_code="YE-SAH-TST",
            name_en="Sanaa Test",
            name_ar="صنعاء تجريبي",
            country_iso2="YE",
            region_zone="NORTH_YEMEN",
            latitude=Decimal("15.369445"),
            longitude=Decimal("44.191006"),
            location="SRID=4326;POINT(44.191006 15.369445)",
        )
        session.add_all([shipper, carrier, origin_hub, dest_hub])
        await session.flush()

        truck = Truck(
            carrier_tenant_id=carrier.id,
            home_hub_id=origin_hub.id,
            plate_number="YE-SQ-10001",
            truck_type=TruckType.FLATBED_12M,
            make_model="Volvo FH",
            manufacture_year=2024,
            payload_capacity_kg=25_000,
            cargo_volume_cbm=Decimal("60.00"),
            availability_status=TruckAvailabilityStatus.EN_ROUTE_LOADED,
        )
        session.add(truck)
        await session.flush()

        now = datetime.now(timezone.utc)
        shipment = Shipment(
            reference_code="SHP-SQ-10001",
            shipper_tenant_id=shipper.id,
            assigned_carrier_tenant_id=carrier.id,
            assigned_truck_id=truck.id,
            origin_hub_id=origin_hub.id,
            destination_hub_id=dest_hub.id,
            origin_location="SRID=4326;POINT(45.018654 12.785497)",
            destination_location="SRID=4326;POINT(44.191006 15.369445)",
            origin_address_en="Aden",
            origin_address_ar="عدن",
            destination_address_en="Sanaa",
            destination_address_ar="صنعاء",
            title_en="SQLite Fallback Freight",
            title_ar="شحنة SQLite",
            commodity_category="GENERAL",
            required_truck_type=TruckType.FLATBED_12M,
            cargo_weight_kg=18_000,
            cargo_volume_cbm=Decimal("35.00"),
            estimated_distance_km=Decimal("365.00"),
            pickup_window_start=now - timedelta(hours=3),
            pickup_window_end=now + timedelta(hours=1),
            delivery_deadline_at=now + timedelta(days=2),
            status=ShipmentStatus.DISPATCHED,
            shipper_contact_phone="+967777000111",
            consignee_contact_phone="+967777000222",
            target_rate_cents=150_000,
            agreed_rate_cents=150_000,
        )
        session.add(shipment)
        await session.commit()
        truck_id, shipment_id = truck.id, shipment.id

    async def override_session():
        async with session_factory() as s:
            yield s

    app.dependency_overrides[get_async_session] = override_session
    app.state.redis = None
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            t_start = now - timedelta(seconds=9_000)
            p1 = await client.post(
                "/v2/telemetry/pings",
                json={
                    "truck_id": str(truck_id),
                    "shipment_id": str(shipment_id),
                    "latitude": 12.7856,
                    "longitude": 45.0187,
                    "speed_kmh": 0.0,
                    "recorded_at": t_start.isoformat(),
                },
            )
            assert p1.status_code == 202
            assert p1.json()["geofence_state"] == "ARRIVED_PICKUP"

            p2 = await client.post(
                "/v2/telemetry/pings",
                json={
                    "truck_id": str(truck_id),
                    "shipment_id": str(shipment_id),
                    "latitude": 12.7856,
                    "longitude": 45.0187,
                    "speed_kmh": 0.0,
                    "recorded_at": now.isoformat(),
                },
            )
            assert p2.status_code == 202
            d2 = p2.json()
            assert d2["detention"]["is_detention_active"] is True
            assert d2["detention"]["billable_detention_minutes"] == 30
            assert d2["detention"]["billable_detention_cents"] == 3_750

            p3 = await client.post(
                "/v2/telemetry/pings",
                json={
                    "truck_id": str(truck_id),
                    "shipment_id": str(shipment_id),
                    "latitude": 12.8300,
                    "longitude": 45.0500,
                    "speed_kmh": 65.0,
                    "recorded_at": (now + timedelta(seconds=30)).isoformat(),
                },
            )
            assert p3.status_code == 202
            assert p3.json()["geofence_state"] == "DEPARTED_PICKUP"
    finally:
        app.dependency_overrides.clear()
        await sqlite_engine.dispose()
