"""Wave 2 Track A Tests — Dynamic Custom Fields, 80T Weighbridge Scale Tickets & Alembic 0013."""

from __future__ import annotations

import importlib.util
import uuid
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.custom_fields_router import router as custom_fields_router
from apps.api_python.custom_fields_service import (
    CUSTOM_FIELD_ENTITIES,
    CUSTOM_FIELD_TYPES,
    CustomFieldValidationError,
    CustomFieldsService,
)
from apps.api_python.models import Tenant, TenantType, bootstrap_database
from apps.api_python.tenant_db import get_tenant_async_session
from apps.api_python.weighbridge_state_service import (
    ImmutableRecordError,
    InvalidStateTransitionError,
    OptimisticConcurrencyError,
    WeighbridgeError,
    WeighbridgeService,
    assert_expected_version,
    calculate_weighbridge_metrics,
    convert_weight_to_kg,
    validate_shipment_transition,
    validate_weighbridge_transition,
)


async def _make_db():
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    await bootstrap_database(eng)
    sf = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
    return eng, sf


@pytest.mark.asyncio
async def test_custom_fields_all_entities_types_and_other_promotion() -> None:
    assert CUSTOM_FIELD_ENTITIES == {"SHIPMENT", "TENDER", "PR", "MANIFEST", "VEHICLE", "KYB_DOC"}
    assert CUSTOM_FIELD_TYPES == {"TEXT", "NUMBER", "DECIMAL", "DATE", "BOOLEAN", "SELECT", "MULTI_UOM"}

    eng, sf = await _make_db()
    try:
        async with sf() as s:
            tenant_a = Tenant(
                slug="cf-alpha",
                name_en="Alpha Logistics",
                name_ar="ألفا",
                tenant_type=TenantType.SHIPPER_ENTERPRISE,
            )
            tenant_b = Tenant(
                slug="cf-beta",
                name_en="Beta Fleet",
                name_ar="بيتا",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add_all([tenant_a, tenant_b])
            await s.commit()

            # Define all 7 field types on SHIPMENT for Tenant A
            specs = [
                ("seal_code", "Seal Code", "TEXT", True, [], {"minLength": 4}),
                ("pallet_qty", "Pallet Qty", "NUMBER", True, [], {"min": 1, "max": 100}),
                ("temp_c", "Temperature C", "DECIMAL", False, [], {"min": -30, "max": 45}),
                ("expiry_date", "Expiry Date", "DATE", False, [], {}),
                ("hazmat", "Hazmat", "BOOLEAN", False, [], {}),
                ("priority", "Priority", "SELECT", True, ["STANDARD", "EXPRESS"], {"allow_other": True}),
                ("cargo_mix", "Cargo Mix", "MULTI_UOM", False, [], {}),
            ]
            for key, label, ftype, req, opts, rules in specs:
                await CustomFieldsService.create_definition(
                    s,
                    tenant_id=tenant_a.id,
                    entity_type="SHIPMENT",
                    field_key=key,
                    label_en=label,
                    label_ar=label,
                    field_type=ftype,
                    is_required=req,
                    options_json=opts,
                    validation_rules_json=rules,
                )

            # Tenant B has zero definitions (strict isolation)
            assert await CustomFieldsService.list_definitions(s, tenant_id=tenant_b.id, entity_type="SHIPMENT") == []

            # Valid payload passes
            sanitized = await CustomFieldsService.validate_for_entity(
                s,
                tenant_id=tenant_a.id,
                entity_type="SHIPMENT",
                values={
                    "seal_code": "SL-9988",
                    "pallet_qty": 12,
                    "temp_c": "4.25",
                    "expiry_date": "2027-06-30",
                    "hazmat": False,
                    "priority": {"selected": "OTHER", "other_label": "HUMANITARIAN_AIRDROP"},
                    "cargo_mix": [{"unit_code": "OTHER", "quantity": 5, "custom_unit_label": "Vaccine Box"}],
                },
            )
            assert sanitized["pallet_qty"] == 12
            assert sanitized["temp_c"] == "4.25"
            assert sanitized["expiry_date"] == "2027-06-30"

            # Unknown key rejected
            with pytest.raises(CustomFieldValidationError) as exc_info:
                await CustomFieldsService.validate_for_entity(
                    s,
                    tenant_id=tenant_a.id,
                    entity_type="SHIPMENT",
                    values={"seal_code": "SL-9988", "pallet_qty": 5, "priority": "STANDARD", "rogue_key": 1},
                )
            assert "rogue_key" in exc_info.value.field_errors

            # Missing required & wrong type rejected
            with pytest.raises(CustomFieldValidationError) as exc_info2:
                await CustomFieldsService.validate_for_entity(
                    s,
                    tenant_id=tenant_a.id,
                    entity_type="SHIPMENT",
                    values={"pallet_qty": True, "priority": "INVALID_OPT"},
                )
            assert "seal_code" in exc_info2.value.field_errors
            assert "pallet_qty" in exc_info2.value.field_errors
            assert "priority" in exc_info2.value.field_errors

            # Promote OTHER option onto SELECT field
            updated, action = await CustomFieldsService.promote_other_entry(
                s,
                tenant_id=tenant_a.id,
                entity_type="SHIPMENT",
                raw_value="HUMANITARIAN_AIRDROP",
                target_field_key="priority",
            )
            assert action == "OPTION_APPENDED"
            assert updated.promoted_from_other is True
            assert "HUMANITARIAN_AIRDROP" in updated.options_json

            # Promote standalone OTHER entry into new reusable field on KYB_DOC
            created, action2 = await CustomFieldsService.promote_other_entry(
                s,
                tenant_id=tenant_a.id,
                entity_type="KYB_DOC",
                raw_value="Chamber Stamp ID",
                field_type="TEXT",
            )
            assert action2 == "FIELD_CREATED"
            assert created.field_key == "chamber_stamp_id"
            assert created.promoted_from_other is True
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_custom_fields_router_rbac_and_tenant_isolation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "wave2-test-jwt-secret-key-32chars-min")
    eng, sf = await _make_db()
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    async with sf() as s:
        s.add_all(
            [
                Tenant(id=tenant_a, slug="rb-a", name_en="RB A", name_ar="أ", tenant_type=TenantType.SHIPPER_ENTERPRISE),
                Tenant(id=tenant_b, slug="rb-b", name_en="RB B", name_ar="ب", tenant_type=TenantType.CARRIER_FLEET),
            ]
        )
        await s.commit()

    app = FastAPI()
    app.include_router(custom_fields_router)

    async def _override_session():
        async with sf() as session:
            yield session

    app.dependency_overrides[get_tenant_async_session] = _override_session

    maker_token = create_accounting_jwt(user_id=uuid.uuid4(), role="MAKER", tenant_id=tenant_a)
    viewer_token = create_accounting_jwt(user_id=uuid.uuid4(), role="VIEWER", tenant_id=tenant_a)

    client = TestClient(app)
    try:
        # VIEWER cannot create custom field (403)
        r_viewer_create = client.post(
            "/api/v2/custom-fields/definitions",
            headers={"Authorization": f"Bearer {viewer_token}"},
            json={"entity_type": "VEHICLE", "field_key": "gps_imei", "label_en": "GPS IMEI"},
        )
        assert r_viewer_create.status_code == 403

        # MAKER creates custom field for tenant A (201)
        r_maker_create = client.post(
            "/api/v2/custom-fields/definitions",
            headers={"Authorization": f"Bearer {maker_token}"},
            json={"entity_type": "VEHICLE", "field_key": "gps_imei", "label_en": "GPS IMEI", "is_required": True},
        )
        assert r_maker_create.status_code == 201

        # VIEWER can read definitions for own tenant (200)
        r_viewer_get = client.get(
            "/api/v2/custom-fields/definitions?entity_type=VEHICLE",
            headers={"Authorization": f"Bearer {viewer_token}"},
        )
        assert r_viewer_get.status_code == 200
        assert r_viewer_get.json()["count"] == 1

        # Cross-tenant access blocked (403)
        r_cross = client.get(
            f"/api/v2/custom-fields/definitions?tenant_id={tenant_b}",
            headers={"Authorization": f"Bearer {maker_token}"},
        )
        assert r_cross.status_code == 403

        # Validate endpoint returns 422 on missing required field
        r_bad_val = client.post(
            "/api/v2/custom-fields/validate",
            headers={"Authorization": f"Bearer {viewer_token}"},
            json={"entity_type": "VEHICLE", "values": {}},
        )
        assert r_bad_val.status_code == 422
    finally:
        await eng.dispose()


def test_weighbridge_80t_calculator_and_uom_conversions() -> None:
    assert convert_weight_to_kg(28, "MT") == Decimal("28000.000")
    assert convert_weight_to_kg(28, "طن") == Decimal("28000.000")
    assert convert_weight_to_kg(1000, "LB") == Decimal("453.592")

    ok = calculate_weighbridge_metrics(42800, 14500, uom="KG", declared_weight=28000, tolerance_pct=2.0)
    assert ok["net_weight_kg"] == 28300.0
    assert ok["variance_alert_level"] == "OK"
    assert len(ok["ticket_hash_sha256"]) == 64

    shrink = calculate_weighbridge_metrics(40000, 14500, uom="KG", declared_weight=28000, tolerance_pct=2.0)
    assert shrink["variance_alert_level"] == "SHRINKAGE_ALERT"

    overload = calculate_weighbridge_metrics(46000, 14500, uom="KG", declared_weight=28000, tolerance_pct=2.0)
    assert overload["variance_alert_level"] == "OVERLOAD_ALERT"

    max_cap = calculate_weighbridge_metrics(82000, 15000, uom="KG")
    assert max_cap["over_capacity"] is True
    assert max_cap["variance_alert_level"] == "MAX_CAPACITY_EXCEEDED"

    with pytest.raises(WeighbridgeError):
        calculate_weighbridge_metrics(10000, 15000, uom="KG")


@pytest.mark.asyncio
async def test_weighbridge_lifecycle_optimistic_lock_and_shipment_sm() -> None:
    # Shipment state machine guards
    assert validate_shipment_transition("PUBLISHED", "BIDDING") == ("PUBLISHED", "BIDDING")
    with pytest.raises(InvalidStateTransitionError):
        validate_shipment_transition("PUBLISHED", "DELIVERED")
    with pytest.raises(ImmutableRecordError):
        validate_shipment_transition("SETTLED", "IN_TRANSIT")
    with pytest.raises(OptimisticConcurrencyError):
        assert_expected_version(2, 1, entity_type="SHIPMENT")

    # Weighbridge illegal jumps
    with pytest.raises(InvalidStateTransitionError):
        validate_weighbridge_transition("GATE_IN", "DISPATCHED")

    eng, sf = await _make_db()
    try:
        async with sf() as s:
            t = Tenant(
                slug="wb-tenant",
                name_en="WB Logistics",
                name_ar="قبان",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add(t)
            await s.commit()

            ticket = await WeighbridgeService.create_gate_in_ticket(
                s,
                tenant_id=t.id,
                vehicle_plate="YE-99-1234",
                declared_weight=28,
                uom="MT",
            )
            assert ticket.status == "GATE_IN"
            assert ticket.version == 1
            h1 = ticket.ticket_hash_sha256

            # Stale version rejected (CONC-001)
            with pytest.raises(OptimisticConcurrencyError):
                await WeighbridgeService.transition_ticket(
                    s,
                    tenant_id=t.id,
                    ticket_id=ticket.id,
                    target_status="TARE_SCALED",
                    expected_version=99,
                    weight_reading=14.5,
                    uom="MT",
                )

            ticket = await WeighbridgeService.transition_ticket(
                s,
                tenant_id=t.id,
                ticket_id=ticket.id,
                target_status="TARE_SCALED",
                expected_version=1,
                weight_reading=14.5,
                uom="MT",
            )
            assert ticket.status == "TARE_SCALED"
            assert ticket.version == 2
            assert ticket.prev_ticket_hash == h1

            ticket = await WeighbridgeService.transition_ticket(
                s,
                tenant_id=t.id,
                ticket_id=ticket.id,
                target_status="GROSS_SCALED",
                expected_version=2,
                weight_reading=42.8,
                uom="MT",
            )
            assert ticket.status == "GROSS_SCALED"
            assert float(ticket.net_weight_kg) == 28300.0
            assert ticket.variance_alert_level == "OK"

            ticket = await WeighbridgeService.transition_ticket(
                s,
                tenant_id=t.id,
                ticket_id=ticket.id,
                target_status="NET_VERIFIED",
                expected_version=3,
            )
            ticket = await WeighbridgeService.transition_ticket(
                s,
                tenant_id=t.id,
                ticket_id=ticket.id,
                target_status="DISPATCHED",
                expected_version=4,
            )
            assert ticket.status == "DISPATCHED"
            assert ticket.version == 5

            # Terminal DISPATCHED ticket is immutable (STATE-002)
            with pytest.raises(ImmutableRecordError):
                await WeighbridgeService.transition_ticket(
                    s,
                    tenant_id=t.id,
                    ticket_id=ticket.id,
                    target_status="GATE_IN",
                    expected_version=5,
                )
    finally:
        await eng.dispose()


def test_alembic_0013_migration_file_structure() -> None:
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261231_0013_wave1_wave2_vouchers_custom_fields_weighbridge.py"
    )
    assert mig_path.exists()
    spec = importlib.util.spec_from_file_location("alembic_0013", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261231_0013"
    assert mod.down_revision == "20261231_0012"
    assert callable(mod.upgrade)
    assert callable(mod.downgrade)
    src = mig_path.read_text(encoding="utf-8")
    for tbl in ("voucher_sequences", "custom_field_definitions", "weighbridge_tickets"):
        assert tbl in src
