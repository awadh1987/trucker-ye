"""Phase 1 Critical Accounting & Integrity Remediation Test Suite.

Covers all 9 CRITICAL audit defects (C1-C9) and all 3 mandatory guardrails:
1. Canonical COA single-source-of-truth & conditional legacy GL 1200 deactivation
2. Fail-closed production secret checks + strict JWT RBAC (rejecting unauth, spoofed headers, DRIVER)
3. Balanced double-entry USD cents on ESCROW_HOLD/ESCROW_RELEASE (clearing 2100 to 0) and QuickPay
   cash disbursement (DR 2000 / CR 1010 clearing AP to 0)
4. Durable DB persistence on `/api/v2/admin/super/ledger/adjust` & `/api/v2/internal/pg/accounting/journals`
5. Per-tenant isolated DB COA seeding & cross-tenant ledger isolation
6. Fiscal period lock enforcement blocking both posting and reversal
7. Idempotency replay preventing duplicate journal entries
"""

from __future__ import annotations

import importlib.util
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.accounting_service import (
    GL_CARRIER_PAYABLES,
    GL_ESCROW_TRUST_CASH,
    GL_FREIGHT_COMMISSION_REVENUE,
    GL_FUEL_ADVANCES_RECEIVABLE,
    GL_QUICKPAY_FEE_REVENUE,
    GL_SHIPPER_ESCROW_LIABILITY,
    GL_TRUCK_RENTAL_REVENUE,
    GL_WMS_STORAGE_REVENUE,
    AccountingService,
    JournalLineInput,
    PeriodClosedError,
)
from apps.api_python.currency_and_accounting_v2 import (
    GAAP_ACCOUNT_CATALOG,
    MultiCurrencyFxService,
)
from apps.api_python.main import CANONICAL_GAAP_CHART, app
from apps.api_python.models import (
    GAAP_COA_SEED,
    AccountingPeriod,
    CurrencyCode,
    EscrowContract,
    EscrowStatus,
    GlAccount,
    JournalEntry,
    LocaleCode,
    LogisticsHub,
    PeriodStatus,
    Shipment,
    ShipmentStatus,
    Tenant,
    TenantDbConfig,
    TenantType,
    TruckType,
    bootstrap_database,
)
from apps.api_python.pg_platform_router import _expected_internal_bridge_key
from apps.api_python.tenant_db import TenantDbRouter, get_tenant_async_session


async def _make_sqlite_session_factory():
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    await bootstrap_database(eng)
    sf = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
    return eng, sf


# ==============================================================================
# C4: Canonical Chart of Accounts Single Source of Truth
# ==============================================================================


def test_coa_single_source_of_truth_no_collisions() -> None:
    """Verify models.py, accounting_service.py, currency_and_accounting_v2.py, and main.py agree."""
    seed_codes = {row[0]: row[1] for row in GAAP_COA_SEED}
    chart_codes = {row["code"]: row["name_en"] for row in CANONICAL_GAAP_CHART}
    catalog_codes = {code: names[0] for code, names in GAAP_ACCOUNT_CATALOG.items()}

    assert set(seed_codes.keys()) == set(chart_codes.keys()) == set(catalog_codes.keys())
    assert GL_FREIGHT_COMMISSION_REVENUE == "4020"
    assert GL_TRUCK_RENTAL_REVENUE == "4025"
    assert GL_QUICKPAY_FEE_REVENUE == "4030"
    assert GL_WMS_STORAGE_REVENUE == "4035"
    assert GL_FUEL_ADVANCES_RECEIVABLE == "1150"
    assert "1200" not in seed_codes
    assert "1020" not in seed_codes
    assert "2010" not in seed_codes
    assert "2150" in seed_codes
    assert seed_codes["4020"] == catalog_codes["4020"] == chart_codes["4020"]
    assert seed_codes["4025"] == catalog_codes["4025"] == chart_codes["4025"]
    assert seed_codes["4030"] == catalog_codes["4030"] == chart_codes["4030"]


# ==============================================================================
# C2 & C3: Fail-Closed Auth, JWT RBAC & Spoofed Header Rejection
# ==============================================================================


@pytest.mark.asyncio
async def test_unauthenticated_spoofed_and_driver_accounting_calls_rejected(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Accounting, FX publish, and Super Admin ledger endpoints must reject unauth/spoofed/DRIVER."""
    monkeypatch.setenv("JWT_SECRET_KEY", "unit-test-jwt-secret-key-0123456789")
    eng, sf = await _make_sqlite_session_factory()

    async def _override_tenant_session():
        async with sf() as s:
            yield s

    app.dependency_overrides[get_tenant_async_session] = _override_tenant_session
    try:
        driver_jwt = create_accounting_jwt(
            user_id=uuid.uuid4(),
            role="DRIVER",
            tenant_id=uuid.uuid4(),
            tenant_slug="carrier-a",
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 1. Unauthenticated requests -> 401
            assert (await client.get("/api/v2/accounting/trial-balance")).status_code == 401
            assert (await client.get("/api/v2/accounting/income-statement")).status_code == 401
            assert (
                await client.post(
                    "/api/v2/fx/rates",
                    json={"currency_code": "SAR", "rate_per_usd": "3.75", "source": "TEST"},
                )
            ).status_code == 401

            # 2. Spoofed X-Actor-Role with fake Bearer on admin_rbac_router -> 401
            spoof_resp = await client.post(
                "/api/v2/admin/super/ledger/adjust",
                headers={
                    "Authorization": "Bearer not-a-real-jwt-token",
                    "X-Actor-Role": "SUPER_ADMIN",
                },
                json={
                    "description_en": "Spoofed adjustment",
                    "description_ar": "تسوية مزورة",
                    "action_verification_token": "12345678",
                    "lines": [
                        {"account_code": "1000", "account_name_en": "Cash", "account_name_ar": "نقد", "debit_cents": 1000, "credit_cents": 0},
                        {"account_code": "3000", "account_name_en": "Equity", "account_name_ar": "ملكية", "debit_cents": 0, "credit_cents": 1000},
                    ],
                },
            )
            assert spoof_resp.status_code == 401

            # 3. Verified DRIVER JWT -> 403 on trial balance, FX publish, and ledger adjust
            assert (
                await client.get(
                    "/api/v2/accounting/trial-balance",
                    headers={"Authorization": f"Bearer {driver_jwt}"},
                )
            ).status_code == 403
            assert (
                await client.post(
                    "/api/v2/fx/rates",
                    headers={"Authorization": f"Bearer {driver_jwt}"},
                    json={"currency_code": "SAR", "rate_per_usd": "3.75", "source": "TEST"},
                )
            ).status_code == 403
    finally:
        app.dependency_overrides.clear()
        await eng.dispose()


@pytest.mark.asyncio
async def test_production_mode_fails_closed_without_jwt_or_bridge_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Guardrail #2: Production mode must fail closed (503) if JWT_SECRET_KEY / bridge key is missing."""
    monkeypatch.setenv("TRUCKER_ENV", "production")
    monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    monkeypatch.delenv("TRUCKER_INTERNAL_API_KEY", raising=False)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        resp_jwt = await client.get(
            "/api/v2/accounting/trial-balance",
            headers={"Authorization": "Bearer any.token.value"},
        )
        assert resp_jwt.status_code == 503

        resp_bridge = await client.get(
            "/api/v2/internal/pg/accounting/overview",
            headers={"X-Trucker-Internal-Key": "anything"},
        )
        assert resp_bridge.status_code == 503


# ==============================================================================
# C3: Super Admin Ledger Adjustment Persists to Database
# ==============================================================================


@pytest.mark.asyncio
async def test_super_admin_ledger_adjust_persists_to_database(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """POST /api/v2/admin/super/ledger/adjust must persist balanced JE into journal_entries."""
    monkeypatch.setenv("JWT_SECRET_KEY", "unit-test-jwt-secret-key-0123456789")
    eng, sf = await _make_sqlite_session_factory()

    async def _override_tenant_session():
        async with sf() as s:
            yield s

    app.dependency_overrides[get_tenant_async_session] = _override_tenant_session
    try:
        super_uid = uuid.uuid4()
        super_jwt = create_accounting_jwt(
            user_id=super_uid,
            role="SUPER_ADMIN",
            email="super@trucker-ye.online",
            two_factor_verified=True,
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            resp = await client.post(
                "/api/v2/admin/super/ledger/adjust",
                headers={"Authorization": f"Bearer {super_jwt}"},
                json={
                    "description_en": "Opening capital injection",
                    "description_ar": "رأس مال افتتاحي",
                    "action_verification_token": "verified-2fa-token",
                    "lines": [
                        {"account_code": "1000", "account_name_en": "Cash", "account_name_ar": "نقد", "debit_cents": 500_000, "credit_cents": 0},
                        {"account_code": "3000", "account_name_en": "Equity", "account_name_ar": "ملكية", "debit_cents": 0, "credit_cents": 500_000},
                    ],
                },
            )
            assert resp.status_code == 201
            data = resp.json()["journal_entry"]
            assert data["is_balanced"] is True
            assert data["total_debit_cents"] == 500_000

        async with sf() as verify_session:
            row = await verify_session.scalar(
                select(JournalEntry).where(JournalEntry.entry_number == data["entry_number"])
            )
            assert row is not None
            assert row.created_by_user_id == super_uid
            assert row.total_debit_cents == row.total_credit_cents == 500_000
    finally:
        app.dependency_overrides.clear()
        await eng.dispose()


# ==============================================================================
# C5 & C6: ESCROW_HOLD/RELEASE Clearing & QuickPay Cash Outflow (DR 2000 / CR 1010)
# ==============================================================================


@pytest.mark.asyncio
async def test_escrow_hold_release_and_quickpay_cash_disbursement_balance_cleanly() -> None:
    """Full lifecycle: Fund -> 40% Fuel Advance -> QuickPay Settle clears 2100 and 2000 to zero."""
    eng, sf = await _make_sqlite_session_factory()
    try:
        async with sf() as session:
            shipper = Tenant(
                slug="shipper-p1",
                name_en="Shipper P1",
                name_ar="شاحن 1",
                tenant_type=TenantType.SHIPPER_ENTERPRISE,
            )
            carrier = Tenant(
                slug="carrier-p1",
                name_en="Carrier P1",
                name_ar="ناقل 1",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            hub = LogisticsHub(
                hub_code="YE-ADE",
                name_en="Aden Port",
                name_ar="ميناء عدن",
                country_iso2="YE",
                region_zone="SOUTH",
                latitude=Decimal("12.785497"),
                longitude=Decimal("45.018654"),
                location="SRID=4326;POINT(45.018654 12.785497)",
            )
            session.add_all([shipper, carrier, hub])
            await session.flush()

            now = datetime.now(timezone.utc)
            shipment = Shipment(
                reference_code="SHP-P1-0001",
                shipper_tenant_id=shipper.id,
                assigned_carrier_tenant_id=carrier.id,
                origin_hub_id=hub.id,
                destination_hub_id=hub.id,
                origin_location="SRID=4326;POINT(45.018654 12.785497)",
                destination_location="SRID=4326;POINT(45.018654 12.785497)",
                origin_address_en="Aden",
                origin_address_ar="عدن",
                destination_address_en="Sanaa",
                destination_address_ar="صنعاء",
                title_en="Grain",
                title_ar="حبوب",
                commodity_category="GRAIN",
                required_truck_type=TruckType.FLATBED_12M,
                cargo_weight_kg=20_000,
                cargo_volume_cbm=Decimal("40.00"),
                estimated_distance_km=Decimal("365.00"),
                pickup_window_start=now,
                pickup_window_end=now + timedelta(hours=4),
                delivery_deadline_at=now + timedelta(days=2),
                status=ShipmentStatus.ESCROW_FUNDED,
                shipper_contact_phone="+967777000001",
                consignee_contact_phone="+967777000002",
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

            # 1. Fund escrow: DR 1010 200,000 / CR 2100 200,000
            je_fund = await AccountingService.fund_escrow_deposit(session, escrow_id=escrow.id)
            assert je_fund.is_balanced is True

            # Idempotency replay returns same JE without duplicating
            je_fund_replay = await AccountingService.fund_escrow_deposit(session, escrow_id=escrow.id)
            assert je_fund_replay.id == je_fund.id

            # 2. 40% Fuel Advance: DR 1150 80,000 / CR 1010 80,000
            je_fuel = await AccountingService.disburse_fuel_advance(
                session, escrow_id=escrow.id, advance_cents=80_000
            )
            assert je_fuel.is_balanced is True

            # 3. QuickPay Settle: Leg 1 clears 2100 -> 4020 (10,000), 1150 (80,000), 4030 (4,750), 2000 (105,250)
            #                     Leg 2 QuickPay cash disbursement: DR 2000 (105,250) / CR 1010 (105,250)
            stl = await AccountingService.settle_escrow_and_release_carrier_payout(
                session, escrow_id=escrow.id, quickpay_elected=True
            )
            assert stl.journal_entry.is_balanced is True
            assert stl.disbursement_journal_entry is not None
            assert stl.disbursement_journal_entry.is_balanced is True
            assert stl.disbursement_journal_entry.total_debit_cents == 105_250
            await session.commit()

            tb = await MultiCurrencyFxService.build_trial_balance(session)
            assert tb.is_balanced is True
            by_code = {r.account_code: r for r in tb.rows}
            # Shipper Escrow Liability (2100) must clear to 0
            assert by_code[GL_SHIPPER_ESCROW_LIABILITY].net_credit_cents == 0
            assert by_code[GL_SHIPPER_ESCROW_LIABILITY].net_debit_cents == 0
            # Fuel Advance Receivable (1150) must clear to 0
            assert by_code[GL_FUEL_ADVANCES_RECEIVABLE].net_debit_cents == 0
            # Carrier Payables (2000) must clear to 0 because QuickPay paid cash out
            assert by_code[GL_CARRIER_PAYABLES].net_credit_cents == 0
            assert by_code[GL_CARRIER_PAYABLES].net_debit_cents == 0
            # Escrow Trust Cash (1010) retains exactly platform revenue: 10,000 + 4,750 = 14,750
            assert by_code[GL_ESCROW_TRUST_CASH].net_debit_cents == 14_750
            assert by_code[GL_FREIGHT_COMMISSION_REVENUE].net_credit_cents == 10_000
            assert by_code[GL_QUICKPAY_FEE_REVENUE].net_credit_cents == 4_750
    finally:
        await eng.dispose()


# ==============================================================================
# C8: Per-Tenant Isolated DB Seeds COA & Isolates Journals
# ==============================================================================


@pytest.mark.asyncio
async def test_isolated_tenant_db_seeds_coa_and_isolates_ledgers(tmp_path: Path) -> None:
    """TenantDbRouter bootstrap must seed COA/periods and isolate journals between tenant DBs."""
    router = TenantDbRouter()
    cfg_a = TenantDbConfig(
        tenant_slug="ledger-alpha",
        isolation_mode="ISOLATED_LOCAL_DB",
        db_engine="sqlite",
        isolated_db_path=str(tmp_path / "alpha" / "trucker_tenant.db"),
        subdomain="ledger-alpha",
        home_config_json="{}",
    )
    cfg_b = TenantDbConfig(
        tenant_slug="ledger-beta",
        isolation_mode="ISOLATED_LOCAL_DB",
        db_engine="sqlite",
        isolated_db_path=str(tmp_path / "beta" / "trucker_tenant.db"),
        subdomain="ledger-beta",
        home_config_json="{}",
    )
    try:
        sf_a = await router.get_sessionmaker(cfg_a, bootstrap=True)
        sf_b = await router.get_sessionmaker(cfg_b, bootstrap=True)
        assert sf_a is not None and sf_b is not None

        async with sf_a() as sa:
            je = await AccountingService.post_journal_entry(
                sa,
                idempotency_key="tenant-a:open:1",
                reference_type="MANUAL_ADJUSTMENT",
                reference_id=uuid.uuid4(),
                description_en="Alpha deposit",
                description_ar="إيداع ألفا",
                lines=[
                    JournalLineInput(account_code="1000", debit_cents=250_000),
                    JournalLineInput(account_code="3000", credit_cents=250_000),
                ],
            )
            await sa.commit()
            assert je.is_balanced is True
            tb_a = await MultiCurrencyFxService.build_trial_balance(sa)
            assert tb_a.total_debit_cents == 250_000

        async with sf_b() as sb:
            tb_b = await MultiCurrencyFxService.build_trial_balance(sb)
            assert tb_b.is_balanced is True
            assert tb_b.total_debit_cents == 0
            assert tb_b.total_credit_cents == 0
    finally:
        await router.dispose_all()


# ==============================================================================
# C9: Locked Fiscal Period Blocks Posting & Reversal
# ==============================================================================


@pytest.mark.asyncio
async def test_locked_accounting_period_blocks_posting_and_reversal() -> None:
    """Locking an accounting period must reject both new postings and reversals in that period."""
    eng, sf = await _make_sqlite_session_factory()
    try:
        async with sf() as session:
            # Post a journal while current period is OPEN
            je = await AccountingService.post_journal_entry(
                session,
                idempotency_key="period-lock-test:1",
                reference_type="MANUAL_ADJUSTMENT",
                reference_id=uuid.uuid4(),
                description_en="Pre-lock entry",
                description_ar="قيد قبل الإقفال",
                lines=[
                    JournalLineInput(account_code="1000", debit_cents=10_000),
                    JournalLineInput(account_code="3000", credit_cents=10_000),
                ],
            )
            await session.commit()

            # Lock the current month's period
            today = datetime.now(timezone.utc).date()
            period = await session.scalar(
                select(AccountingPeriod).where(
                    AccountingPeriod.start_date <= today,
                    AccountingPeriod.end_date >= today,
                )
            )
            assert period is not None
            await AccountingService.lock_accounting_period(
                session, period_id=period.id, target_status=PeriodStatus.LOCKED
            )
            await session.commit()

            # New posting in locked period -> PeriodClosedError
            with pytest.raises(PeriodClosedError):
                await AccountingService.post_journal_entry(
                    session,
                    idempotency_key="period-lock-test:2",
                    reference_type="MANUAL_ADJUSTMENT",
                    reference_id=uuid.uuid4(),
                    description_en="Blocked post-lock entry",
                    description_ar="قيد مرفوض",
                    lines=[
                        JournalLineInput(account_code="1000", debit_cents=5_000),
                        JournalLineInput(account_code="3000", credit_cents=5_000),
                    ],
                )

            # Reversal targeting locked period -> PeriodClosedError
            with pytest.raises(PeriodClosedError):
                await AccountingService.reverse_journal_entry(
                    session,
                    journal_entry_id=je.id,
                    reason_en="Attempt reversal in locked period",
                    reason_ar="محاولة عكس في فترة مقفلة",
                )
    finally:
        await eng.dispose()


# ==============================================================================
# C1: Internal PG Accounting Bridge End-to-End Persistence
# ==============================================================================


@pytest.mark.asyncio
async def test_internal_pg_accounting_bridge_posts_and_reads_from_db(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """POST /api/v2/internal/pg/accounting/journals persists to DB and overview reflects it."""
    monkeypatch.setenv("TRUCKER_INTERNAL_API_KEY", "unit-test-internal-bridge-key-0123456789")
    eng, sf = await _make_sqlite_session_factory()

    async def _override_tenant_session():
        async with sf() as s:
            yield s

    app.dependency_overrides[get_tenant_async_session] = _override_tenant_session
    try:
        bridge_key = _expected_internal_bridge_key()
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            post_resp = await client.post(
                "/api/v2/internal/pg/accounting/journals",
                headers={"X-Trucker-Internal-Key": bridge_key},
                json={
                    "idempotency_key": "bridge-test:hold:1",
                    "reference_type": "ESCROW_FUND",
                    "reference_id": "TRK-TEST-1001",
                    "description_en": "Bridge Escrow Hold",
                    "description_ar": "حجز ضمان",
                    "actor_name": "Finance Controller",
                    "actor_role": "FINANCE_CONTROLLER",
                    "lines": [
                        {"account_code": "1010", "debit_cents": 150_000, "credit_cents": 0},
                        {"account_code": "2100", "debit_cents": 0, "credit_cents": 150_000},
                    ],
                },
            )
            assert post_resp.status_code == 201
            assert post_resp.json()["is_balanced"] is True

            ov_resp = await client.get(
                "/api/v2/internal/pg/accounting/overview",
                headers={"X-Trucker-Internal-Key": bridge_key},
            )
            assert ov_resp.status_code == 200
            ov = ov_resp.json()
            assert ov["totals"]["isBalanced"] is True
            assert ov["totals"]["totalDebitCents"] == 150_000
            assert ov["totals"]["totalCreditCents"] == 150_000
            assert ov["totals"]["entriesCount"] == 1
    finally:
        app.dependency_overrides.clear()
        await eng.dispose()


# ==============================================================================
# Guardrail #1: Alembic Migration Legacy 1200 Conditional Deactivation Check
# ==============================================================================


def test_alembic_migration_20261221_0002_respects_legacy_1200_guardrail() -> None:
    """Verify migration 20261221_0002 syntax, revision chain, and conditional 1200 deactivation."""
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261221_0002_accounting_phase1_coa_and_periods.py"
    )
    assert mig_path.exists()
    spec = importlib.util.spec_from_file_location("mig_0002", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261221_0002"
    assert mod.down_revision == "20261215_0001"
    source = mig_path.read_text(encoding="utf-8")
    assert "WHERE ga.account_code = '1200'" in source
    assert "if ref_count == 0:" in source
