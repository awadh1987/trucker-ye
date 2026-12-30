"""Wave 3 Track A Tests — Driver HRMS & WPS Payroll, ABAC/SoD, Host-Bound WebAuthn Passkeys & Alembic 0014."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import struct
import uuid
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import (
    ABACResourceScope,
    VerifiedAccountingActor,
    create_accounting_jwt,
    enforce_segregation_of_duties,
    evaluate_abac_policy,
)
from apps.api_python import auth_profile_router
from apps.api_python.driver_hrms_wps_router import router as driver_hrms_wps_router
from apps.api_python.driver_hrms_wps_service import (
    DriverHrmsWpsService,
    InvalidIbanError,
    compute_driver_wps_pay,
    evaluate_driver_compliance,
    generate_wps_payroll_file,
    normalize_and_validate_regional_iban,
)
from apps.api_python.models import (
    CurrencyCode,
    DriverContractWps,
    LocaleCode,
    Tenant,
    TenantType,
    User,
    UserRole,
    bootstrap_database,
)
from apps.api_python.tenant_db import get_tenant_async_session


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _fake_auth_data(rp_id: str, flags: int = 0x05, sign_count: int = 1) -> str:
    rp_hash = hashlib.sha256(rp_id.strip().lower().encode("utf-8")).digest()
    return _b64u(rp_hash + bytes([flags]) + struct.pack(">I", sign_count))


def _fake_client_data(ceremony_type: str, challenge: str, origin: str) -> str:
    payload = {"type": ceremony_type, "challenge": challenge, "origin": origin}
    return _b64u(json.dumps(payload).encode("utf-8"))


async def _make_db():
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    await bootstrap_database(eng)
    sf = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
    return eng, sf


def test_regional_iban_validation_and_checksum() -> None:
    # Valid Saudi IBAN (mod-97 == 1)
    assert (
        normalize_and_validate_regional_iban("SA03 8000 0000 6080 1016 7519")
        == "SA0380000000608010167519"
    )
    # Invalid Saudi checksum
    with pytest.raises(InvalidIbanError):
        normalize_and_validate_regional_iban("SA0480000000608010167519")
    # Valid Yemen routing format
    assert normalize_and_validate_regional_iban("YE-BANK-12345678") == "YE-BANK-12345678"
    # Unsupported prefix
    with pytest.raises(InvalidIbanError):
        normalize_and_validate_regional_iban("XX001234567890123456")


@pytest.mark.asyncio
async def test_driver_hrms_compliance_wps_sif_csv_and_ngo_exemption() -> None:
    eng, sf = await _make_db()
    today = date(2026, 12, 29)
    try:
        async with sf() as s:
            t_fleet = Tenant(
                slug="fleet-wps",
                name_en="Red Sea Fleet",
                name_ar="أسطول البحر الأحمر",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            t_ngo = Tenant(
                slug="ngo-wps",
                name_en="Relief Transport",
                name_ar="النقل الإنساني",
                tenant_type=TenantType.NGO_HUMANITARIAN,
            )
            s.add_all([t_fleet, t_ngo])
            await s.commit()

            # 1. Compliant commercial driver
            c_ok = await DriverHrmsWpsService.create_contract(
                s,
                tenant_id=t_fleet.id,
                employee_code="DRV-001",
                driver_name_en="Faisal Hamdani",
                driver_name_ar="فيصل الهمداني",
                tenant_scope_type="CARRIER_FLEET",
                identity_number="2456789012",
                cdl_license_number="CDL-1001",
                cdl_expiry_date=today + timedelta(days=180),
                medical_card_expiry_date=today + timedelta(days=90),
                contract_start_date=date(2026, 1, 1),
                iban_number="SA0380000000608010167519",
                bank_code="RJHI",
                bank_name="Al Rajhi",
                currency_code="SAR",
                base_salary_cents=400_000,
                housing_allowance_cents=100_000,
                transport_allowance_cents=40_000,
                trip_allowance_cents=60_000,
                fuel_advance_deduction_cents=100_000,
                other_deduction_cents=0,
            )
            comp_ok = evaluate_driver_compliance(c_ok, as_of=today)
            assert comp_ok["overall_status"] == "COMPLIANT"
            assert comp_ok["dispatch_eligible"] is True
            pay_ok = compute_driver_wps_pay(c_ok)
            assert pay_ok["gross_cents"] == 600_000
            assert pay_ok["net_pay_cents"] == 500_000
            assert pay_ok["is_humanitarian_fee_exempt"] is False
            assert pay_ok["wps_processing_fee_cents"] == 150

            # 2. Expiring soon driver
            c_expiring = await DriverHrmsWpsService.create_contract(
                s,
                tenant_id=t_fleet.id,
                employee_code="DRV-002",
                driver_name_en="Nabil Qahtan",
                driver_name_ar="نبيل قحطان",
                tenant_scope_type="FREIGHT_FORWARDER_3PL",
                identity_number="2311098456",
                cdl_license_number="CDL-1002",
                cdl_expiry_date=today + timedelta(days=12),
                medical_card_expiry_date=today + timedelta(days=60),
                contract_start_date=date(2026, 1, 1),
                iban_number="SA0380000000608010167519",
                bank_code="RJHI",
                bank_name="Al Rajhi",
                currency_code="SAR",
                base_salary_cents=350_000,
                trip_allowance_cents=50_000,
            )
            comp_warn = evaluate_driver_compliance(c_expiring, as_of=today)
            assert comp_warn["overall_status"] == "EXPIRING_SOON"
            assert comp_warn["dispatch_eligible"] is True

            # 3. Expired CDL driver (must be blocked & excluded from WPS batch)
            c_expired = await DriverHrmsWpsService.create_contract(
                s,
                tenant_id=t_fleet.id,
                employee_code="DRV-003",
                driver_name_en="Expired Driver",
                driver_name_ar="سائق منتهي الرخصة",
                tenant_scope_type="CARRIER_FLEET",
                identity_number="2999888777",
                cdl_license_number="CDL-1003",
                cdl_expiry_date=today - timedelta(days=5),
                medical_card_expiry_date=today + timedelta(days=30),
                contract_start_date=date(2025, 1, 1),
                iban_number="SA0380000000608010167519",
                bank_code="RJHI",
                bank_name="Al Rajhi",
                currency_code="SAR",
                base_salary_cents=300_000,
            )
            comp_exp = evaluate_driver_compliance(c_expired, as_of=today)
            assert comp_exp["overall_status"] == "EXPIRED"
            assert comp_exp["dispatch_eligible"] is False
            assert "CDL_EXPIRED" in comp_exp["blocking_reasons"]

            # 4. UN/NGO Humanitarian driver -> 0% WPS processing fee
            c_ngo = await DriverHrmsWpsService.create_contract(
                s,
                tenant_id=t_ngo.id,
                employee_code="NGO-DRV-1",
                driver_name_en="Relief Convoy Driver",
                driver_name_ar="سائق قافلة إغاثة",
                tenant_scope_type="UN_NGO_HUMANITARIAN",
                identity_number="1020304050",
                cdl_license_number="CDL-UN-01",
                cdl_expiry_date=today + timedelta(days=200),
                medical_card_expiry_date=today + timedelta(days=200),
                contract_start_date=date(2026, 1, 1),
                iban_number="SA0380000000608010167519",
                bank_code="RJHI",
                bank_name="Al Rajhi",
                currency_code="USD",
                base_salary_cents=150_000,
            )
            pay_ngo = compute_driver_wps_pay(c_ngo)
            assert pay_ngo["is_humanitarian_fee_exempt"] is True
            assert pay_ngo["wps_processing_fee_cents"] == 0

            # WPS SIF Export for commercial fleet excludes DRV-003
            sif = generate_wps_payroll_file(
                [c_ok, c_expiring, c_expired],
                pay_period="2026-12",
                establishment_id="EST-9041",
                bank_routing_code="RJHI",
                export_format="SIF",
                exclude_non_compliant=True,
                as_of=today,
            )
            assert sif["included_count"] == 2
            assert sif["excluded_count"] == 1
            assert sif["total_net_cents"] == 900_000
            assert sif["total_wps_fee_cents"] == 300
            assert sif["content"].count("EDR,") == 2
            assert "SCR,EST-9041,RJHI," in sif["content"]
            assert len(sif["file_sha256"]) == 64

            # CSV Export matches same totals
            csv_out = generate_wps_payroll_file(
                [c_ngo],
                pay_period="2026-12",
                establishment_id="EST-UN",
                bank_routing_code="RJHI",
                export_format="CSV",
                as_of=today,
            )
            assert csv_out["included_count"] == 1
            assert csv_out["total_wps_fee_cents"] == 0
            assert "employee_code,driver_name_en" in csv_out["content"]
            assert "NGO-DRV-1" in csv_out["content"]

            # Strict tenant isolation on compliance radar
            ngo_radar = await DriverHrmsWpsService.get_compliance_radar(
                s, tenant_id=t_ngo.id, as_of=today
            )
            assert ngo_radar["total_active_drivers"] == 1
    finally:
        await eng.dispose()


def test_abac_and_segregation_of_duties_guardrails() -> None:
    tid_a = uuid.uuid4()
    tid_b = uuid.uuid4()
    uid_1 = uuid.uuid4()
    uid_2 = uuid.uuid4()
    wh_1 = uuid.uuid4()
    wh_2 = uuid.uuid4()

    driver_actor = VerifiedAccountingActor(
        user_id=uid_1, email="drv@a.com", role="DRIVER", tenant_id=tid_a
    )
    assert evaluate_abac_policy(driver_actor, ABACResourceScope(tenant_id=tid_a), "PAYROLL_READ") is False
    assert evaluate_abac_policy(driver_actor, ABACResourceScope(tenant_id=tid_a), "WPS_EXPORT") is False

    admin_a = VerifiedAccountingActor(
        user_id=uid_1, email="admin@a.com", role="CARRIER_ADMIN", tenant_id=tid_a
    )
    assert evaluate_abac_policy(admin_a, ABACResourceScope(tenant_id=tid_a), "PAYROLL_WRITE") is True
    assert evaluate_abac_policy(admin_a, ABACResourceScope(tenant_id=tid_b), "PAYROLL_READ") is False
    assert (
        evaluate_abac_policy(
            admin_a,
            ABACResourceScope(
                tenant_id=tid_a, warehouse_id=wh_2, allowed_warehouse_ids=[wh_1]
            ),
            "INVENTORY_WRITE",
        )
        is False
    )

    # SoD: Maker == Checker blocked
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc_info:
        enforce_segregation_of_duties(
            admin_a,
            action="WPS_PAYROLL_EXPORT",
            entity_type="WPS_BATCH",
            entity_id="B-1",
            maker_user_id=uid_1,
        )
    assert exc_info.value.status_code == 403

    # Distinct checker allowed
    checker_a = VerifiedAccountingActor(
        user_id=uid_2, email="ctrl@a.com", role="FINANCE_CONTROLLER", tenant_id=tid_a
    )
    ok = enforce_segregation_of_duties(
        checker_a,
        action="WPS_PAYROLL_EXPORT",
        entity_type="WPS_BATCH",
        entity_id="B-1",
        maker_user_id=uid_1,
    )
    assert ok["override_used"] is False

    # Single-user override works ONLY when enabled and active_finance_users <= 1
    tenant_admin = VerifiedAccountingActor(
        user_id=uid_1, email="owner@a.com", role="TENANT_ADMIN", tenant_id=tid_a
    )
    ovr = enforce_segregation_of_duties(
        tenant_admin,
        action="WPS_PAYROLL_EXPORT",
        entity_type="WPS_BATCH",
        entity_id="B-1",
        maker_user_id=uid_1,
        single_user_override_enabled=True,
        active_finance_users=1,
    )
    assert ovr["override_used"] is True


@pytest.mark.asyncio
async def test_hrms_wps_router_abac_and_sod_endpoints(monkeypatch) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-wave3-jwt-secret-key-min-32-chars!!")
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            tenant = Tenant(
                slug="hrms-api-co",
                name_en="HRMS API Co",
                name_ar="شركة الموارد",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add(tenant)
            await s.commit()
            tid = tenant.id

        app = FastAPI()
        app.include_router(driver_hrms_wps_router)

        async def _override_session():
            async with sf() as s:
                yield s

        app.dependency_overrides[get_tenant_async_session] = _override_session
        client = TestClient(app)

        maker_id = uuid.uuid4()
        checker_id = uuid.uuid4()
        drv_token = create_accounting_jwt(user_id=uuid.uuid4(), role="DRIVER", tenant_id=tid)
        maker_token = create_accounting_jwt(
            user_id=maker_id, role="CARRIER_ADMIN", email="maker@hrms.co", tenant_id=tid
        )
        checker_token = create_accounting_jwt(
            user_id=checker_id, role="FINANCE_CONTROLLER", email="checker@hrms.co", tenant_id=tid
        )

        # DRIVER blocked 403 on payroll read
        r_drv = client.get(
            "/api/v2/hrms/drivers/contracts", headers={"Authorization": f"Bearer {drv_token}"}
        )
        assert r_drv.status_code == 403

        # Maker creates driver contract
        r_create = client.post(
            "/api/v2/hrms/drivers/contracts",
            headers={"Authorization": f"Bearer {maker_token}"},
            json={
                "employee_code": "DRV-API-1",
                "driver_name_en": "Saleh Al-Yemeni",
                "driver_name_ar": "صالح اليمني",
                "tenant_scope_type": "CARRIER_FLEET",
                "identity_number": "2400112233",
                "cdl_license_number": "CDL-API-99",
                "cdl_expiry_date": (date.today() + timedelta(days=120)).isoformat(),
                "medical_card_expiry_date": (date.today() + timedelta(days=120)).isoformat(),
                "contract_start_date": "2026-01-01",
                "iban_number": "SA0380000000608010167519",
                "bank_code": "RJHI",
                "bank_name": "Al Rajhi",
                "currency_code": "SAR",
                "base_salary_cents": 400_000,
                "trip_allowance_cents": 80_000,
                "fuel_advance_deduction_cents": 50_000,
            },
        )
        assert r_create.status_code == 201, r_create.text

        # Maker attempting self-export WPS batch -> 403 SoD block
        r_self = client.post(
            "/api/v2/hrms/drivers/wps/export",
            headers={"Authorization": f"Bearer {maker_token}"},
            json={
                "pay_period": "2026-12",
                "establishment_id": "EST-API",
                "bank_routing_code": "RJHI",
                "export_format": "SIF",
                "maker_user_id": str(maker_id),
            },
        )
        assert r_self.status_code == 403

        # BIZ-001: Maker omitting maker_user_id MUST STILL be blocked 403 (server-derived SoD)
        r_omit = client.post(
            "/api/v2/hrms/drivers/wps/export",
            headers={"Authorization": f"Bearer {maker_token}"},
            json={
                "pay_period": "2026-12",
                "establishment_id": "EST-API",
                "bank_routing_code": "RJHI",
                "export_format": "SIF",
            },
        )
        assert r_omit.status_code == 403

        # BIZ-001: Maker forging single_user_override_enabled + active_finance_users=1 MUST be blocked 403
        r_forge_override = client.post(
            "/api/v2/hrms/drivers/wps/export",
            headers={"Authorization": f"Bearer {maker_token}"},
            json={
                "pay_period": "2026-12",
                "establishment_id": "EST-API",
                "bank_routing_code": "RJHI",
                "export_format": "SIF",
                "single_user_override_enabled": True,
                "active_finance_users": 1,
            },
        )
        assert r_forge_override.status_code == 403

        # Distinct checker exports WPS batch -> 200 with persisted payroll_run_id
        r_ok = client.post(
            "/api/v2/hrms/drivers/wps/export",
            headers={"Authorization": f"Bearer {checker_token}"},
            json={
                "pay_period": "2026-12",
                "establishment_id": "EST-API",
                "bank_routing_code": "RJHI",
                "export_format": "SIF",
                "maker_user_id": str(maker_id),
            },
        )
        assert r_ok.status_code == 200, r_ok.text
        body = r_ok.json()
        assert body["included_count"] == 1
        assert body["total_net_cents"] == 430_000
        assert body["sod"]["sod_enforced"] is True
        assert body["payroll_run_id"]
        assert len(body["file_sha256"]) == 64

        # BIZ-001: Duplicate export for same (tenant, pay_period, establishment_id) -> 409 Conflict
        r_dup = client.post(
            "/api/v2/hrms/drivers/wps/export",
            headers={"Authorization": f"Bearer {checker_token}"},
            json={
                "pay_period": "2026-12",
                "establishment_id": "EST-API",
                "bank_routing_code": "RJHI",
                "export_format": "SIF",
                "maker_user_id": str(maker_id),
            },
        )
        assert r_dup.status_code == 409
    finally:
        await eng.dispose()


def _generate_ec_keypair_and_spki_b64():
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    priv = ec.generate_private_key(ec.SECP256R1())
    spki_der = priv.public_key().public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return priv, _b64u(spki_der)


def _sign_webauthn_assertion(priv, auth_data_b64: str, client_data_b64: str) -> str:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec

    auth_bytes = base64.urlsafe_b64decode(auth_data_b64 + "=" * (-len(auth_data_b64) % 4))
    client_bytes = base64.urlsafe_b64decode(client_data_b64 + "=" * (-len(client_data_b64) % 4))
    signed_payload = auth_bytes + hashlib.sha256(client_bytes).digest()
    sig = priv.sign(signed_payload, ec.ECDSA(hashes.SHA256()))
    return _b64u(sig)


def test_webauthn_passkeys_host_isolation_replay_and_signcount(tmp_path, monkeypatch) -> None:
    db_file = tmp_path / "passkeys_test.db"
    db_url = f"sqlite+aiosqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)

    import asyncio

    async def _seed() -> tuple[str, str]:
        eng = create_async_engine(db_url)
        await bootstrap_database(eng)
        sf = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
        async with sf() as s:
            t_alpha = Tenant(
                slug="alpha",
                name_en="Alpha Freight",
                name_ar="ألفا",
                tenant_type=TenantType.CARRIER_FLEET,
                default_currency=CurrencyCode.USD,
                default_locale=LocaleCode.EN,
            )
            s.add(t_alpha)
            await s.flush()
            user = User(
                tenant_id=t_alpha.id,
                email="pilot@alpha.com",
                phone_e164="+967770001122",
                password_hash=auth_profile_router._hash_password_scrypt("StrongPass#2026"),
                full_name_en="Alpha Pilot",
                full_name_ar="طيار ألفا",
                role=UserRole.CARRIER_ADMIN,
                preferred_locale=LocaleCode.EN,
                preferred_currency=CurrencyCode.USD,
                is_active=True,
            )
            s.add(user)
            await s.commit()
            token = auth_profile_router._create_session(
                str(user.id),
                tenant_id=str(t_alpha.id),
                tenant_slug="alpha",
                tenant_type="CARRIER_FLEET",
                role=user.role.value,
            )
        await eng.dispose()
        return str(t_alpha.id), token

    _, alpha_token = asyncio.run(_seed())
    app = FastAPI()
    app.include_router(auth_profile_router.router)
    client = TestClient(app)

    rp_alpha = "alpha.trucker-ye.online"
    rp_beta = "beta.trucker-ye.online"
    cred_id = "cred_alpha_touchid_001"

    # 1. Registration options on alpha.trucker-ye.online
    r_opt = client.post(
        "/api/v2/auth/passkeys/register/options",
        headers={"Authorization": f"Bearer {alpha_token}", "Host": rp_alpha},
        json={"device_label": "Mac Touch ID"},
    )
    assert r_opt.status_code == 200, r_opt.text
    reg_challenge = r_opt.json()["challenge"]
    assert r_opt.json()["rp"]["id"] == rp_alpha

    # 2. Cross-subdomain RP_ID mismatch rejected on register/options
    r_bad_rp = client.post(
        "/api/v2/auth/passkeys/register/options",
        headers={"Authorization": f"Bearer {alpha_token}", "Host": rp_alpha},
        json={"rp_id": rp_beta},
    )
    assert r_bad_rp.status_code == 403

    # 3. Complete passkey registration on alpha.trucker-ye.online with real EC P-256 public key
    priv_key, pub_key_b64 = _generate_ec_keypair_and_spki_b64()
    other_priv_key, _ = _generate_ec_keypair_and_spki_b64()
    r_reg = client.post(
        "/api/v2/auth/passkeys/register/verify",
        headers={"Authorization": f"Bearer {alpha_token}", "Host": rp_alpha},
        json={
            "credential_id": cred_id,
            "client_data_json": _fake_client_data(
                "webauthn.create", reg_challenge, f"https://{rp_alpha}"
            ),
            "authenticator_data": _fake_auth_data(rp_alpha, flags=0x05, sign_count=1),
            "public_key_b64": pub_key_b64,
            "device_label": "Mac Touch ID",
        },
    )
    assert r_reg.status_code == 201, r_reg.text

    # 4. Login options succeed on alpha host
    r_lopt = client.post(
        "/api/v2/auth/passkeys/login/options",
        headers={"Host": rp_alpha},
        json={"identifier": "pilot@alpha.com"},
    )
    assert r_lopt.status_code == 200, r_lopt.text
    login_ch = r_lopt.json()["challenge"]

    # 5. Cross-subdomain attack on beta host is BLOCKED (403/404)
    r_cross = client.post(
        "/api/v2/auth/passkeys/login/options",
        headers={"Host": rp_beta},
        json={"identifier": "pilot@alpha.com"},
    )
    assert r_cross.status_code in (403, 404)

    # 5b. SEC-001: Missing/empty signature is REJECTED (422)
    cd_login = _fake_client_data("webauthn.get", login_ch, f"https://{rp_alpha}")
    ad_login_2 = _fake_auth_data(rp_alpha, flags=0x05, sign_count=2)
    r_empty_sig = client.post(
        "/api/v2/auth/passkeys/login/verify",
        headers={"Host": rp_alpha},
        json={
            "identifier": "pilot@alpha.com",
            "credential_id": cred_id,
            "client_data_json": cd_login,
            "authenticator_data": ad_login_2,
            "signature": "",
        },
    )
    assert r_empty_sig.status_code == 422

    # 5c. SEC-001: Forged signature (signed with wrong key) is REJECTED (403)
    r_opt_forged = client.post(
        "/api/v2/auth/passkeys/login/options",
        headers={"Host": rp_alpha},
        json={"identifier": "pilot@alpha.com"},
    )
    cd_forged = _fake_client_data("webauthn.get", r_opt_forged.json()["challenge"], f"https://{rp_alpha}")
    r_bad_sig = client.post(
        "/api/v2/auth/passkeys/login/verify",
        headers={"Host": rp_alpha},
        json={
            "identifier": "pilot@alpha.com",
            "credential_id": cred_id,
            "client_data_json": cd_forged,
            "authenticator_data": ad_login_2,
            "signature": _sign_webauthn_assertion(other_priv_key, ad_login_2, cd_forged),
        },
    )
    assert r_bad_sig.status_code == 403

    # 5d. SEC-001: Missing origin in clientDataJSON is REJECTED (403)
    r_opt_noorig = client.post(
        "/api/v2/auth/passkeys/login/options",
        headers={"Host": rp_alpha},
        json={"identifier": "pilot@alpha.com"},
    )
    cd_no_origin = _b64u(
        json.dumps({"type": "webauthn.get", "challenge": r_opt_noorig.json()["challenge"]}).encode("utf-8")
    )
    r_no_orig = client.post(
        "/api/v2/auth/passkeys/login/verify",
        headers={"Host": rp_alpha},
        json={
            "identifier": "pilot@alpha.com",
            "credential_id": cred_id,
            "client_data_json": cd_no_origin,
            "authenticator_data": ad_login_2,
            "signature": _sign_webauthn_assertion(priv_key, ad_login_2, cd_no_origin),
        },
    )
    assert r_no_orig.status_code == 403

    # 6. Login verify succeeds on alpha host with valid EC signature and incremented signCount=2
    r_lver = client.post(
        "/api/v2/auth/passkeys/login/verify",
        headers={"Host": rp_alpha},
        json={
            "identifier": "pilot@alpha.com",
            "credential_id": cred_id,
            "client_data_json": cd_login,
            "authenticator_data": ad_login_2,
            "signature": _sign_webauthn_assertion(priv_key, ad_login_2, cd_login),
        },
    )
    assert r_lver.status_code == 200, r_lver.text
    assert r_lver.json()["authenticated"] is True
    assert r_lver.json()["rp_id"] == rp_alpha

    # 7. Replay of same consumed challenge is REJECTED
    ad_login_3 = _fake_auth_data(rp_alpha, flags=0x05, sign_count=3)
    r_replay = client.post(
        "/api/v2/auth/passkeys/login/verify",
        headers={"Host": rp_alpha},
        json={
            "identifier": "pilot@alpha.com",
            "credential_id": cred_id,
            "client_data_json": cd_login,
            "authenticator_data": ad_login_3,
            "signature": _sign_webauthn_assertion(priv_key, ad_login_3, cd_login),
        },
    )
    assert r_replay.status_code == 403

    # 8. signCount rollback attack (sign_count=1 <= stored 2) is REJECTED
    r_lopt2 = client.post(
        "/api/v2/auth/passkeys/login/options",
        headers={"Host": rp_alpha},
        json={"identifier": "pilot@alpha.com"},
    )
    login_ch2 = r_lopt2.json()["challenge"]
    cd_rollback = _fake_client_data("webauthn.get", login_ch2, f"https://{rp_alpha}")
    ad_rollback = _fake_auth_data(rp_alpha, flags=0x05, sign_count=1)
    r_rollback = client.post(
        "/api/v2/auth/passkeys/login/verify",
        headers={"Host": rp_alpha},
        json={
            "identifier": "pilot@alpha.com",
            "credential_id": cred_id,
            "client_data_json": cd_rollback,
            "authenticator_data": ad_rollback,
            "signature": _sign_webauthn_assertion(priv_key, ad_rollback, cd_rollback),
        },
    )
    assert r_rollback.status_code == 403


def test_alembic_0015_immutability_and_wps_runs_staged() -> None:
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261231_0015_wave1_ledger_immutability_and_wps_runs.py"
    )
    assert mig_path.exists()
    source = mig_path.read_text(encoding="utf-8")
    assert "BEFORE INSERT OR UPDATE OR DELETE ON journal_lines" in source
    assert "BEFORE UPDATE ON journal_entries" in source
    assert "wps_payroll_runs" in source
    spec = importlib.util.spec_from_file_location("alembic_0015", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261231_0015"
    assert mod.down_revision == "20261231_0014"
    assert callable(mod.upgrade)
    assert callable(mod.downgrade)


def test_alembic_0014_revision_chain_and_exports() -> None:
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261231_0014_wave3_driver_hrms_wps_and_passkeys.py"
    )
    assert mig_path.exists()
    spec = importlib.util.spec_from_file_location("alembic_0014", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261231_0014"
    assert mod.down_revision == "20261231_0013"
    assert callable(mod.upgrade)
    assert callable(mod.downgrade)
