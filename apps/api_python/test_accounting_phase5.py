"""Phase 5 Accounting Acceptance Tests:
1. Multi-Company Consolidation: Group COA mapping, Intercompany billing & auto-match,
   balanced eliminations (4090/5090 & 2050/1160 -> 0), and IAS 21 CTA (3100) keeping Consolidated A = L + E + CTA
2. Transactional Outbox: Idempotent consumers for Tenders, Customs, ePOD, Fuel Advances (40% cap), and Payroll (IAS 19)
3. Retry exponential backoff & Dead-Letter Queue (DLQ) transition + audited Replay with payload override
4. Phase 5 HTTP authentication & RBAC enforcement
"""

from __future__ import annotations

import uuid
from datetime import date

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.accounting_service import AccountingService, JournalLineInput
from apps.api_python.consolidation_service import ConsolidationService
from apps.api_python.main import app
from apps.api_python.models import (
    AccountingOutboxDelivery,
    Base,
    CurrencyCode,
    Tenant,
    TenantType,
    seed_accounting_defaults,
)
from apps.api_python.outbox_accounting_service import OutboxAccountingService
from apps.api_python.tenant_db import get_tenant_async_session


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        await seed_accounting_defaults(session)
        await session.commit()
        yield session
    await engine.dispose()


@pytest.mark.asyncio
async def test_consolidation_group_coa_ic_eliminations_and_ias21_cta(db_session: AsyncSession) -> None:
    controller_id = uuid.uuid4()
    parent_tid = uuid.uuid4()
    sub_tid = uuid.uuid4()

    # Seed two tenants (Parent USD + KSA Subsidiary SAR)
    db_session.add(
        Tenant(
            id=parent_tid,
            slug="trucker-holding",
            name_en="Trucker Holding USD",
            name_ar="القابضة",
            tenant_type=TenantType.CARRIER_FLEET,
            default_currency=CurrencyCode.USD,
        )
    )
    db_session.add(
        Tenant(
            id=sub_tid,
            slug="trucker-ksa-sub",
            name_en="Trucker KSA Subsidiary",
            name_ar="فرع السعودية",
            tenant_type=TenantType.CARRIER_FLEET,
            default_currency=CurrencyCode.SAR,
        )
    )
    await db_session.flush()

    grp = await ConsolidationService.create_group(
        db_session,
        code="GRP-MENA",
        name_en="Trucker MENA Holding",
        name_ar="مجموعة تراكر مينا",
        reporting_currency=CurrencyCode.USD,
        actor_user_id=controller_id,
    )
    gid = uuid.UUID(grp["id"])

    await ConsolidationService.add_entity(
        db_session,
        group_id=gid,
        tenant_id=parent_tid,
        entity_name="Parent USD",
        functional_currency=CurrencyCode.USD,
        ownership_pct_bps=10000,
        is_parent=True,
    )
    await ConsolidationService.add_entity(
        db_session,
        group_id=gid,
        tenant_id=sub_tid,
        entity_name="KSA Subsidiary SAR",
        functional_currency=CurrencyCode.SAR,
        ownership_pct_bps=10000,
        is_parent=False,
    )

    # Group COA Mapping: map 4020 -> GRP-4000
    await ConsolidationService.upsert_coa_mapping(
        db_session,
        group_id=gid,
        local_account_code="4020",
        group_account_code="GRP-4000",
        group_account_name_en="Consolidated Freight Revenue",
        group_account_name_ar="إيرادات الشحن الموحدة",
    )

    # Post subsidiary equity ($10,000) & external revenue ($2,000) so Closing/Avg/Historical FX rates create real CTA!
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p5-sub-eq",
        reference_type="EQUITY",
        reference_id=uuid.uuid4(),
        description_en="Sub capital",
        description_ar="رأس مال الفرع",
        entry_date=date(2026, 1, 10),
        tenant_id=sub_tid,
        lines=[
            JournalLineInput(account_code="1000", debit_cents=10_000_00, credit_cents=0, tenant_id=sub_tid),
            JournalLineInput(account_code="3000", debit_cents=0, credit_cents=10_000_00, tenant_id=sub_tid),
        ],
    )
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p5-sub-rev",
        reference_type="FREIGHT",
        reference_id=uuid.uuid4(),
        description_en="Sub external freight",
        description_ar="إيراد شحن خارجي",
        entry_date=date(2026, 2, 10),
        tenant_id=sub_tid,
        lines=[
            JournalLineInput(account_code="1000", debit_cents=2_000_00, credit_cents=0, tenant_id=sub_tid),
            JournalLineInput(account_code="4020", debit_cents=0, credit_cents=2_000_00, tenant_id=sub_tid),
        ],
    )

    # Intercompany billing ($1,500) between Parent (Seller) and Sub (Buyer) + auto-match
    await ConsolidationService.create_intercompany_transaction(
        db_session,
        group_id=gid,
        reference_code="IC-2026-001",
        seller_tenant_id=parent_tid,
        buyer_tenant_id=sub_tid,
        tx_date=date(2026, 2, 15),
        amount_cents=1_500_00,
        description="Cross-border charter IC fee",
        actor_user_id=controller_id,
    )
    match_res = await ConsolidationService.auto_match_intercompany(db_session, group_id=gid)
    assert match_res["matched_count"] == 1
    assert match_res["disputed_count"] == 0

    # Run consolidation with distinct Closing (1.05), Average (1.02), and Historical Equity (1.00) ratios for SAR
    run = await ConsolidationService.run_consolidation(
        db_session,
        group_id=gid,
        period_name="2026-02",
        as_of_date=date(2026, 2, 28),
        closing_fx_ratios={"SAR": "1.05"},
        average_fx_ratios={"SAR": "1.02"},
        historical_equity_ratios={"SAR": "1.00"},
        actor_user_id=controller_id,
    )
    assert run["is_balanced"] is True
    assert run["eliminations_count"] == 1
    assert run["cta_total_cents"] != 0  # IAS 21 translation reserve captured in 3100

    tb_by_code = {row["group_account_code"]: row["balance_cents"] for row in run["consolidated_tb"]}
    assert tb_by_code["GRP-4000"] == 2_040_00  # 2,000 * 1.02 average rate mapped to Group COA
    assert tb_by_code["3100"] == run["cta_total_cents"]
    assert tb_by_code["4090"] == 0  # IC revenue eliminated
    assert tb_by_code["1160"] == 0  # IC receivable eliminated


@pytest.mark.asyncio
async def test_outbox_all_five_consumers_and_idempotency(db_session: AsyncSession) -> None:
    actor_id = uuid.uuid4()
    ship_id = uuid.uuid4()

    events_to_enqueue = [
        ("ob-tender-1", "TENDER_AWARD_ACCRUAL", "TENDER", "TND-2026-01", {"award_amount_cents": 5000_00, "tender_ref": "TND-2026-01", "entry_date": "2026-03-01"}),
        ("ob-customs-1", "CUSTOMS_DUTY_CLEARED", "CUSTOMS", "CUS-2026-01", {"duty_and_fee_cents": 350_00, "corridor_code": "SA-JED->YE-ADE", "entry_date": "2026-03-02"}),
        ("ob-epod-1", "EPOD_DELIVERY_REVENUE", "SHIPMENT", str(ship_id), {"revenue_cents": 4000_00, "vat_cents": 200_00, "corridor_code": "YE-ADE->YE-SAH", "entry_date": "2026-03-03"}),
        ("ob-fuel-1", "FUEL_ADVANCE_DISBURSED", "SHIPMENT", str(ship_id), {"gross_freight_cents": 4000_00, "advance_cents": 1600_00, "entry_date": "2026-03-03"}),
        ("ob-payroll-1", "PAYROLL_RUN_POSTED", "PAYROLL", "PAY-2026-03", {"gross_wages_cents": 3000_00, "eosb_accrual_cents": 250_00, "wht_cents": 150_00, "paid_immediately": True, "entry_date": "2026-03-04"}),
    ]
    for ikey, etype, atype, aid, payload in events_to_enqueue:
        ev = await OutboxAccountingService.enqueue_event(
            db_session,
            idempotency_key=ikey,
            event_type=etype,
            aggregate_type=atype,
            aggregate_id=aid,
            payload=payload,
        )
        assert ev["idempotent_replay"] is False

    # Re-enqueue duplicate idempotency_key -> idempotent replay
    dup = await OutboxAccountingService.enqueue_event(
        db_session,
        idempotency_key="ob-tender-1",
        event_type="TENDER_AWARD_ACCRUAL",
        aggregate_type="TENDER",
        aggregate_id="TND-2026-01",
        payload={"award_amount_cents": 5000_00},
    )
    assert dup["idempotent_replay"] is True

    batch = await OutboxAccountingService.process_pending_batch(
        db_session, batch_size=20, ignore_schedule=True, actor_user_id=actor_id
    )
    assert batch["scanned"] == 5
    assert batch["processed"] == 5
    assert batch["dead_lettered"] == 0


@pytest.mark.asyncio
async def test_outbox_retry_dead_letter_and_audited_replay(db_session: AsyncSession) -> None:
    controller_id = uuid.uuid4()

    # Fuel advance violating 40% cap (50% requested) with max_retries=2 -> fails twice -> DEAD_LETTER
    ev = await OutboxAccountingService.enqueue_event(
        db_session,
        idempotency_key="ob-dlq-fuel-1",
        event_type="FUEL_ADVANCE_DISBURSED",
        aggregate_type="SHIPMENT",
        aggregate_id=str(uuid.uuid4()),
        payload={"gross_freight_cents": 2000_00, "advance_cents": 1000_00, "entry_date": "2026-03-10"},
        max_retries=2,
    )
    ev_id = uuid.UUID(ev["id"])

    # Attempt 1 -> RETRY_SCHEDULED
    b1 = await OutboxAccountingService.process_pending_batch(db_session, ignore_schedule=True)
    assert b1["retry_scheduled"] == 1
    assert b1["dead_lettered"] == 0

    # Attempt 2 -> DEAD_LETTER
    b2 = await OutboxAccountingService.process_pending_batch(db_session, ignore_schedule=True)
    assert b2["dead_lettered"] == 1

    deliveries = list(
        (await db_session.scalars(select(AccountingOutboxDelivery).where(AccountingOutboxDelivery.event_id == ev_id))).all()
    )
    assert len(deliveries) == 2

    # Replay DLQ with corrected 40%-compliant advance ($800) -> PROCESSED with balanced journal!
    replayed = await OutboxAccountingService.replay_dead_letter(
        db_session,
        event_id=ev_id,
        payload_override={"advance_cents": 800_00},
        process_immediately=True,
        actor_user_id=controller_id,
        actor_role="FINANCE_CONTROLLER",
    )
    assert replayed["status"] == "PROCESSED"
    assert replayed["journal_entry_id"] is not None


@pytest.mark.asyncio
async def test_phase5_http_auth_and_rbac(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase5-jwt-secret-key-0123456789")

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            for path in (
                "/api/v2/accounting/consolidation/groups",
                "/api/v2/accounting/outbox/events",
                "/api/v2/accounting/outbox/dead-letter",
            ):
                r = await client.get(path)
                assert r.status_code == 401, f"{path} returned {r.status_code}"

            tid = uuid.uuid4()
            driver_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="DRIVER", tenant_id=tid)
            acct_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="ACCOUNTANT", tenant_id=tid)
            ctrl_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="FINANCE_CONTROLLER", tenant_id=tid)

            # DRIVER blocked (403)
            r_drv = await client.get(
                "/api/v2/accounting/consolidation/groups",
                headers={"Authorization": f"Bearer {driver_tok}"},
            )
            assert r_drv.status_code == 403

            # ACCOUNTANT cannot process outbox batch (requires TREASURY_ADMIN -> 403)
            r_acct = await client.post(
                "/api/v2/accounting/outbox/process",
                headers={"Authorization": f"Bearer {acct_tok}"},
            )
            assert r_acct.status_code == 403

            # FINANCE_CONTROLLER succeeds (200)
            r_ctrl = await client.post(
                "/api/v2/accounting/outbox/process",
                headers={"Authorization": f"Bearer {ctrl_tok}"},
            )
            assert r_ctrl.status_code == 200
    finally:
        app.dependency_overrides.clear()
