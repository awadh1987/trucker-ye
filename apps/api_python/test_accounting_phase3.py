"""Phase 3 Accounting Acceptance Tests:
- Maker-Checker SoD workflow (DRAFT -> PENDING_APPROVAL -> POSTED/REJECTED, maker != checker)
- Gapless per-tenant / per-FY journal numbering
- Persistent append-only accounting_audit_logs
- Month-End Close checklist, SOFT_CLOSED / LOCKED transitions & Year-End Close (4xxx/5xxx/6xxx -> 3000)
- Full Financial Statements: Balance Sheet (A = L + E, Restricted Cash 1010), Indirect Cash Flow (reconciled),
  Changes in Equity, Account Ledger Detail with running balance, and UTF-8 BOM CSV export with formula sanitization
- Security & RBAC enforcement on Phase 3 HTTP endpoints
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
from apps.api_python.accounting_close_service import (
    AccountingCloseService,
    PeriodCloseBlockedError,
)
from apps.api_python.accounting_service import (
    AccountingService,
    JournalLineInput,
    PeriodClosedError,
)
from apps.api_python.currency_and_accounting_v2 import MultiCurrencyFxService
from apps.api_python.financial_statements_service import (
    FinancialStatementsService,
    sanitize_csv_cell,
)
from apps.api_python.journal_approval_service import (
    JournalApprovalService,
    SeparationOfDutiesError,
)
from apps.api_python.main import app
from apps.api_python.models import (
    AccountingPeriod,
    Base,
    CurrencyCode,
    FiscalYear,
    JournalStatus,
    PeriodStatus,
    seed_accounting_defaults,
)
from apps.api_python.tenant_db import get_tenant_async_session as get_tenant_scoped_session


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
async def test_maker_checker_sod_and_gapless_sequence(db_session: AsyncSession) -> None:
    maker_id = uuid.uuid4()
    checker_id = uuid.uuid4()

    # 1. Maker creates DRAFT journal -> must NOT affect Trial Balance
    draft = await JournalApprovalService.create_draft_journal(
        db_session,
        idempotency_key="p3-draft-001",
        reference_type="MANUAL_JOURNAL",
        reference_id=uuid.uuid4(),
        description_en="Manual office rent accrual",
        description_ar="قيد استحقاق إيجار مكتبي",
        lines=[
            JournalLineInput(account_code="6100", debit_cents=250_00, credit_cents=0, memo="Office ops"),
            JournalLineInput(account_code="1000", debit_cents=0, credit_cents=250_00, memo="Cash paid"),
        ],
        entry_date=date(2026, 5, 10),
        created_by_user_id=maker_id,
        actor_role="ACCOUNTANT",
        auto_submit=False,
    )
    assert draft["status"] == "DRAFT"

    tb_before = await MultiCurrencyFxService.build_trial_balance(db_session)
    assert tb_before.total_debit_cents == 0

    # 2. Maker submits -> PENDING_APPROVAL (still excluded from Trial Balance)
    submitted = await JournalApprovalService.submit_journal(
        db_session,
        journal_entry_id=uuid.UUID(draft["id"]),
        actor_user_id=maker_id,
        actor_role="ACCOUNTANT",
    )
    assert submitted["status"] == "PENDING_APPROVAL"
    tb_pending = await MultiCurrencyFxService.build_trial_balance(db_session)
    assert tb_pending.total_debit_cents == 0

    # 3. Same user (Maker) attempting to approve own journal -> Hard SoD error
    with pytest.raises(SeparationOfDutiesError):
        await JournalApprovalService.approve_and_post_journal(
            db_session,
            journal_entry_id=uuid.UUID(draft["id"]),
            approver_user_id=maker_id,
            approver_role="FINANCE_CONTROLLER",
        )

    # 4. Distinct Checker approves -> POSTED with gapless JE-2026-000001 + audit trail
    posted = await JournalApprovalService.approve_and_post_journal(
        db_session,
        journal_entry_id=uuid.UUID(draft["id"]),
        approver_user_id=checker_id,
        approver_role="FINANCE_CONTROLLER",
    )
    assert posted["status"] == "POSTED"
    assert posted["entry_number"] == "JE-2026-000001"
    assert posted["approved_by_user_id"] == str(checker_id)

    tb_after = await MultiCurrencyFxService.build_trial_balance(db_session)
    assert tb_after.is_balanced is True
    assert tb_after.total_debit_cents == 250_00

    # 5. Audit log captured all 3 transitions
    logs = await JournalApprovalService.list_audit_logs(db_session, entity_type="JOURNAL_ENTRY")
    actions = {item["action"] for item in logs["items"]}
    assert {"JOURNAL_DRAFT_CREATED", "JOURNAL_SUBMITTED", "JOURNAL_APPROVED_AND_POSTED"}.issubset(actions)


@pytest.mark.asyncio
async def test_period_close_blocks_pending_and_year_end_close_zeroes_pl(db_session: AsyncSession) -> None:
    maker_id = uuid.uuid4()
    controller_id = uuid.uuid4()

    # Post revenue ($1,000) and expense ($400) in FY2026 -> Net Income = $600
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p3-rev-1",
        reference_type="FREIGHT_SETTLEMENT",
        reference_id=uuid.uuid4(),
        description_en="Freight commission revenue",
        description_ar="إيراد عمولة شحن",
        entry_date=date(2026, 6, 15),
        lines=[
            JournalLineInput(account_code="1000", debit_cents=1000_00, credit_cents=0),
            JournalLineInput(account_code="4020", debit_cents=0, credit_cents=1000_00),
        ],
    )
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p3-exp-1",
        reference_type="OPERATING_EXPENSE",
        reference_id=uuid.uuid4(),
        description_en="Payment gateway expense",
        description_ar="مصروفات بوابة الدفع",
        entry_date=date(2026, 6, 20),
        lines=[
            JournalLineInput(account_code="6100", debit_cents=400_00, credit_cents=0),
            JournalLineInput(account_code="1000", debit_cents=0, credit_cents=400_00),
        ],
    )

    # Create a PENDING_APPROVAL journal in June 2026 -> must block June period lock!
    pending = await JournalApprovalService.create_draft_journal(
        db_session,
        idempotency_key="p3-pending-june",
        reference_type="MANUAL_JOURNAL",
        reference_id=uuid.uuid4(),
        description_en="Unapproved adjustment",
        description_ar="قيد تسوية معلق",
        entry_date=date(2026, 6, 25),
        lines=[
            JournalLineInput(account_code="6100", debit_cents=50_00, credit_cents=0),
            JournalLineInput(account_code="1000", debit_cents=0, credit_cents=50_00),
        ],
        created_by_user_id=maker_id,
        actor_role="ACCOUNTANT",
        auto_submit=True,
    )

    june_period = await db_session.scalar(
        select(AccountingPeriod).where(AccountingPeriod.name == "2026-06")
    )
    assert june_period is not None

    checklist = await AccountingCloseService.get_period_close_checklist(
        db_session, period_id=june_period.id
    )
    assert checklist["can_lock"] is False
    assert checklist["pending_approval_count"] == 1

    with pytest.raises(PeriodCloseBlockedError):
        await AccountingCloseService.transition_period_status(
            db_session,
            period_id=june_period.id,
            target_status=PeriodStatus.LOCKED,
            actor_user_id=controller_id,
            actor_role="FINANCE_CONTROLLER",
        )

    # Reject the pending journal -> now June can lock cleanly
    await JournalApprovalService.reject_journal(
        db_session,
        journal_entry_id=uuid.UUID(pending["id"]),
        reviewer_user_id=controller_id,
        reviewer_role="FINANCE_CONTROLLER",
        reason="Missing vendor invoice support",
    )
    locked = await AccountingCloseService.transition_period_status(
        db_session,
        period_id=june_period.id,
        target_status=PeriodStatus.LOCKED,
        actor_user_id=controller_id,
        actor_role="FINANCE_CONTROLLER",
    )
    assert locked["status"] == "LOCKED"

    # Posting into locked June period must fail
    with pytest.raises(PeriodClosedError):
        await AccountingService.post_journal_entry(
            db_session,
            idempotency_key="p3-blocked-june",
            reference_type="MANUAL_JOURNAL",
            reference_id=uuid.uuid4(),
            description_en="Late June entry",
            description_ar="قيد متأخر",
            entry_date=date(2026, 6, 28),
            lines=[
                JournalLineInput(account_code="6100", debit_cents=10_00, credit_cents=0),
                JournalLineInput(account_code="1000", debit_cents=0, credit_cents=10_00),
            ],
        )

    # Execute Year-End Close for FY2026
    fy2026 = await db_session.scalar(select(FiscalYear).where(FiscalYear.code == "FY2026"))
    assert fy2026 is not None

    yec = await AccountingCloseService.execute_year_end_close(
        db_session,
        fiscal_year_id=fy2026.id,
        actor_user_id=controller_id,
        actor_role="FINANCE_CONTROLLER",
    )
    assert yec["status"] == "LOCKED"
    assert yec["net_income_cents"] == 600_00
    assert yec["next_fiscal_year_code"] == "FY2027"
    assert yec["closing_entry_number"] == "YEC-2026-000001"

    # Post-closing Balance Sheet: Assets ($600) == Liabilities ($0) + Equity ($600 in 3000)
    bs = await FinancialStatementsService.build_balance_sheet(
        db_session, as_of_date=date(2026, 12, 31)
    )
    assert bs["accounting_equation_balanced"] is True
    assert bs["totals"]["total_assets_cents"] == 600_00
    assert bs["totals"]["total_equity_cents"] == 600_00

    # Idempotent replay of Year-End Close returns same closing entry
    replay = await AccountingCloseService.execute_year_end_close(
        db_session,
        fiscal_year_id=fy2026.id,
        actor_user_id=controller_id,
        actor_role="FINANCE_CONTROLLER",
    )
    assert replay["idempotent_replay"] is True
    assert replay["closing_entry_id"] == yec["closing_entry_id"]


@pytest.mark.asyncio
async def test_financial_statements_drilldown_and_csv_sanitization(db_session: AsyncSession) -> None:
    # 1. Escrow deposit (Restricted Cash 1010 +500 / Escrow Liability 2100 +500)
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p3-fs-1",
        reference_type="ESCROW_FUND",
        reference_id=uuid.uuid4(),
        description_en="=SUM(A1:A5) Shipper escrow deposit",
        description_ar="وديعة ضمان شاحن",
        entry_date=date(2026, 3, 5),
        lines=[
            JournalLineInput(account_code="1010", debit_cents=500_00, credit_cents=0),
            JournalLineInput(account_code="2100", debit_cents=0, credit_cents=500_00),
        ],
    )
    # 2. Operating revenue collected in cash (1000 +200 / 4020 +200)
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p3-fs-2",
        reference_type="MARKETPLACE_COMMISSION",
        reference_id=uuid.uuid4(),
        description_en="Marketplace commission",
        description_ar="عمولة السوق",
        entry_date=date(2026, 3, 10),
        lines=[
            JournalLineInput(account_code="1000", debit_cents=200_00, credit_cents=0),
            JournalLineInput(account_code="4020", debit_cents=0, credit_cents=200_00),
        ],
    )

    # Balance Sheet
    bs = await FinancialStatementsService.build_balance_sheet(
        db_session, as_of_date=date(2026, 3, 31)
    )
    assert bs["accounting_equation_balanced"] is True
    assert bs["totals"]["total_assets_cents"] == 700_00
    assert bs["totals"]["total_liabilities_cents"] == 500_00
    assert bs["totals"]["total_equity_cents"] == 200_00
    assert bs["cash_disclosure"]["restricted_escrow_trust_cash_1010_cents"] == 500_00
    assert bs["cash_disclosure"]["unrestricted_operating_cash_1000_cents"] == 200_00

    # Indirect Cash Flow Statement
    cf = await FinancialStatementsService.build_cash_flow_statement(
        db_session, from_date=date(2026, 3, 1), to_date=date(2026, 3, 31)
    )
    assert cf["is_reconciled"] is True
    assert cf["summary"]["opening_cash_cents"] == 0
    assert cf["summary"]["net_change_in_cash_cents"] == 700_00
    assert cf["summary"]["closing_cash_cents"] == 700_00

    # Statement of Changes in Equity
    eq = await FinancialStatementsService.build_equity_changes_statement(
        db_session, from_date=date(2026, 3, 1), to_date=date(2026, 3, 31)
    )
    assert eq["is_reconciled"] is True
    assert eq["net_income_cents"] == 200_00
    assert eq["closing_equity_cents"] == 200_00

    # Account Ledger Detail + CSV formula neutralization
    ledger = await FinancialStatementsService.build_account_ledger(
        db_session, account_code="1010", from_date=date(2026, 3, 1), to_date=date(2026, 3, 31)
    )
    assert ledger["opening_balance_cents"] == 0
    assert ledger["closing_balance_cents"] == 500_00
    assert len(ledger["entries"]) == 1
    assert ledger["entries"][0]["running_balance_cents"] == 500_00

    csv_text = FinancialStatementsService.export_report_csv("account-ledger", ledger)
    assert csv_text.startswith("\ufeff")
    assert "'=SUM(A1:A5) Shipper escrow deposit" in csv_text
    assert sanitize_csv_cell("+cmd") == "'+cmd"


@pytest.mark.asyncio
async def test_phase3_http_auth_and_sod_rbac(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase3-jwt-secret-key-0123456789")
    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_scoped_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Unauthenticated requests -> 401
            for path in (
                "/api/v2/accounting/reports/balance-sheet",
                "/api/v2/accounting/reports/cash-flow",
                "/api/v2/accounting/reports/equity-changes",
                "/api/v2/accounting/close/fiscal-years",
                "/api/v2/accounting/audit-logs",
            ):
                r = await client.get(path)
                assert r.status_code == 401, f"{path} returned {r.status_code}"

            # 2. DRIVER role -> 403 on reports and audit logs
            driver_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="DRIVER")
            r_drv = await client.get(
                "/api/v2/accounting/reports/balance-sheet",
                headers={"Authorization": f"Bearer {driver_tok}"},
            )
            assert r_drv.status_code == 403

            # 3. Maker (ACCOUNTANT) creates & submits draft, cannot approve (403)
            tenant_id = uuid.uuid4()
            maker_id = uuid.uuid4()
            maker_tok = create_accounting_jwt(user_id=maker_id, role="ACCOUNTANT", tenant_id=tenant_id)
            controller_tok = create_accounting_jwt(
                user_id=uuid.uuid4(), role="FINANCE_CONTROLLER", tenant_id=tenant_id
            )

            r_draft = await client.post(
                "/api/v2/accounting/journals/draft",
                headers={"Authorization": f"Bearer {maker_tok}"},
                json={
                    "idempotency_key": "http-p3-draft-1",
                    "description_en": "HTTP Maker-Checker test",
                    "description_ar": "اختبار الرقابة الثنائية",
                    "entry_date": "2026-04-10",
                    "auto_submit": True,
                    "lines": [
                        {"account_code": "1000", "debit_cents": 15000, "credit_cents": 0},
                        {"account_code": "4040", "debit_cents": 0, "credit_cents": 15000},
                    ],
                },
            )
            assert r_draft.status_code == 201
            je_id = r_draft.json()["id"]

            # Accountant cannot approve (requires TREASURY_ADMIN_ROLES -> 403)
            r_self_approve = await client.post(
                f"/api/v2/accounting/journals/{je_id}/approve",
                headers={"Authorization": f"Bearer {maker_tok}"},
            )
            assert r_self_approve.status_code == 403

            # Distinct Finance Controller approves -> 200 POSTED
            r_ok = await client.post(
                f"/api/v2/accounting/journals/{je_id}/approve",
                headers={"Authorization": f"Bearer {controller_tok}"},
            )
            assert r_ok.status_code == 200
            assert r_ok.json()["status"] == "POSTED"

            # CSV export endpoint returns 200 with UTF-8 BOM
            r_csv = await client.get(
                "/api/v2/accounting/reports/balance-sheet/export?format=csv",
                headers={"Authorization": f"Bearer {controller_tok}"},
            )
            assert r_csv.status_code == 200
            assert "text/csv" in r_csv.headers["content-type"]
            assert r_csv.content.startswith(b"\xef\xbb\xbf")

            # Wave 1.2: Draft journal with logistics dimensions (corridor_code, tender_ref)
            r_dim = await client.post(
                "/api/v2/accounting/journals/draft",
                headers={"Authorization": f"Bearer {maker_tok}"},
                json={
                    "idempotency_key": "http-wave1-dims-1",
                    "description_en": "Corridor accrual import",
                    "description_ar": "استيراد استحقاق مسار",
                    "entry_date": "2026-04-12",
                    "auto_submit": False,
                    "lines": [
                        {
                            "account_code": "5010",
                            "debit_cents": 22000,
                            "credit_cents": 0,
                            "corridor_code": "ade-ruh",
                            "tender_ref": "TND-2026-099",
                        },
                        {
                            "account_code": "2000",
                            "debit_cents": 0,
                            "credit_cents": 22000,
                            "corridor_code": "ade-ruh",
                            "tender_ref": "TND-2026-099",
                        },
                    ],
                },
            )
            assert r_dim.status_code == 201
            dim_lines = r_dim.json()["lines"]
            assert dim_lines[0]["corridor_code"] == "ADE-RUH"
            assert dim_lines[0]["tender_ref"] == "TND-2026-099"

            # Wave 1.3: Audit log query filter by actor_user_id & action
            r_aud = await client.get(
                f"/api/v2/accounting/audit-logs?actor_user_id={maker_id}&action=JOURNAL_DRAFT_CREATED",
                headers={"Authorization": f"Bearer {controller_tok}"},
            )
            assert r_aud.status_code == 200
            aud_items = r_aud.json()["items"]
            assert len(aud_items) >= 1
            assert all(item["actor_user_id"] == str(maker_id) for item in aud_items)
            assert all(item["action"] == "JOURNAL_DRAFT_CREATED" for item in aud_items)

            # Wave 2.5: Shipper & Carrier Statement Ledgers
            r_ship_stmt = await client.get(
                "/api/v2/accounting/statements/counterparty?party_type=SHIPPER",
                headers={"Authorization": f"Bearer {controller_tok}"},
            )
            assert r_ship_stmt.status_code == 200
            assert r_ship_stmt.json()["report_type"] == "COUNTERPARTY_STATEMENT"
            assert r_ship_stmt.json()["party_type"] == "SHIPPER"

            r_car_stmt = await client.get(
                "/api/v2/accounting/statements/counterparty?party_type=CARRIER",
                headers={"Authorization": f"Bearer {controller_tok}"},
            )
            assert r_car_stmt.status_code == 200
            assert r_car_stmt.json()["party_type"] == "CARRIER"

            # Wave 2.5: Sub-Ledger vs GL Tie-Out
            r_tie = await client.get(
                "/api/v2/accounting/reconciliation/tieout?as_of_date=2026-04-30",
                headers={"Authorization": f"Bearer {controller_tok}"},
            )
            assert r_tie.status_code == 200
            tie_body = r_tie.json()
            assert tie_body["report_type"] == "SUBLEDGER_GL_TIEOUT"
            check_keys = {c["key"] for c in tie_body["checks"]}
            assert {"AR_1100", "AP_2000", "ESCROW_1010", "ESCROW_2100", "FUEL_1150", "BANK_GL"}.issubset(check_keys)
            assert tie_body["escrow_trust_coverage_ok"] is True
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_wave3_recurring_and_auto_reversing_sod_and_migration_0007(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Wave 3: Migration 20261226_0007 chain, 1010/control-account block, SoD activation, PENDING_APPROVAL runs, and auto-reversal."""
    import importlib.util
    from pathlib import Path

    # 1. Verify Alembic migration 20261226_0007 chain
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261226_0007_recurring_journal_templates.py"
    )
    assert mig_path.exists()
    spec = importlib.util.spec_from_file_location("mig_0007", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261226_0007"
    assert mod.down_revision == "20261225_0006"

    monkeypatch.setenv("JWT_SECRET_KEY", "test-wave3-jwt-secret-key-0123456789")

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_scoped_session] = _override_session
    try:
        tenant_id = uuid.uuid4()
        maker_ctrl_id = uuid.uuid4()
        checker_ctrl_id = uuid.uuid4()
        third_ctrl_id = uuid.uuid4()
        maker_tok = create_accounting_jwt(
            user_id=maker_ctrl_id, role="FINANCE_CONTROLLER", tenant_id=tenant_id
        )
        checker_tok = create_accounting_jwt(
            user_id=checker_ctrl_id, role="FINANCE_CONTROLLER", tenant_id=tenant_id
        )
        third_tok = create_accounting_jwt(
            user_id=third_ctrl_id, role="FINANCE_CONTROLLER", tenant_id=tenant_id
        )

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 2. Block 1010 Escrow Trust Cash on recurring templates -> 422
            r_1010 = await client.post(
                "/api/v2/accounting/recurring-schedules",
                headers={"Authorization": f"Bearer {maker_tok}"},
                json={
                    "name_en": "Forbidden Escrow Recurring",
                    "name_ar": "قالب ضمان محظور",
                    "frequency": "MONTHLY",
                    "start_date": "2026-04-15",
                    "lines": [
                        {"account_code": "1010", "debit_cents": 10000, "credit_cents": 0},
                        {"account_code": "3000", "debit_cents": 0, "credit_cents": 10000},
                    ],
                },
            )
            assert r_1010.status_code == 422

            # 3. Block control account 2000 on recurring templates -> 422
            r_ctrl = await client.post(
                "/api/v2/accounting/recurring-schedules",
                headers={"Authorization": f"Bearer {maker_tok}"},
                json={
                    "name_en": "Forbidden AP Control Recurring",
                    "name_ar": "قالب ذمم محظور",
                    "frequency": "MONTHLY",
                    "start_date": "2026-04-15",
                    "lines": [
                        {"account_code": "6100", "debit_cents": 10000, "credit_cents": 0},
                        {"account_code": "2000", "debit_cents": 0, "credit_cents": 10000},
                    ],
                },
            )
            assert r_ctrl.status_code == 422

            # 4. Create valid MONTHLY auto-reversing template with logistics dimensions -> PENDING_APPROVAL
            r_create = await client.post(
                "/api/v2/accounting/recurring-schedules",
                headers={"Authorization": f"Bearer {maker_tok}"},
                json={
                    "name_en": "Fleet Insurance Monthly Accrual",
                    "name_ar": "استحقاق تأمين الأسطول الشهري",
                    "frequency": "MONTHLY",
                    "start_date": "2026-04-15",
                    "auto_reverse_next_period": True,
                    "lines": [
                        {
                            "account_code": "6100",
                            "debit_cents": 35000,
                            "credit_cents": 0,
                            "corridor_code": "ade-ruh",
                            "tender_ref": "TND-REC-1",
                        },
                        {
                            "account_code": "1000",
                            "debit_cents": 0,
                            "credit_cents": 35000,
                            "corridor_code": "ade-ruh",
                            "tender_ref": "TND-REC-1",
                        },
                    ],
                },
            )
            assert r_create.status_code == 201
            sched = r_create.json()
            assert sched["status"] == "PENDING_APPROVAL"
            sched_id = sched["id"]

            # 5. Same-user self-approval blocked (SoD -> 403)
            r_self = await client.post(
                f"/api/v2/accounting/recurring-schedules/{sched_id}/approve",
                headers={"Authorization": f"Bearer {maker_tok}"},
            )
            assert r_self.status_code == 403

            # 6. Distinct checker activates schedule -> ACTIVE
            r_act = await client.post(
                f"/api/v2/accounting/recurring-schedules/{sched_id}/approve",
                headers={"Authorization": f"Bearer {checker_tok}"},
            )
            assert r_act.status_code == 200
            assert r_act.json()["status"] == "ACTIVE"

            # 7. Run due batch on 2026-04-15 -> queues PENDING_APPROVAL (NO skipApprovalCheck!)
            r_run = await client.post(
                "/api/v2/accounting/recurring-schedules/run-due",
                headers={"Authorization": f"Bearer {checker_tok}"},
                json={"as_of_date": "2026-04-15"},
            )
            assert r_run.status_code == 200
            run_body = r_run.json()
            assert len(run_body["generated"]) == 1
            gen_je_id = run_body["generated"][0]["journal_entry_id"]
            assert run_body["generated"][0]["status"] == "PENDING_APPROVAL"

            # Verify logistics dimensions preserved on generated JE
            r_det = await client.get(
                f"/api/v2/accounting/journals/{gen_je_id}",
                headers={"Authorization": f"Bearer {checker_tok}"},
            )
            assert r_det.status_code == 200
            det = r_det.json()
            assert det["auto_reverse_next_period"] is True
            assert det["lines"][0]["corridor_code"] == "ADE-RUH"
            assert det["lines"][0]["tender_ref"] == "TND-REC-1"

            # 8. Idempotent re-run on same date -> 0 new entries
            r_run2 = await client.post(
                "/api/v2/accounting/recurring-schedules/run-due",
                headers={"Authorization": f"Bearer {checker_tok}"},
                json={"as_of_date": "2026-04-15"},
            )
            assert r_run2.status_code == 200
            assert len(r_run2.json()["generated"]) == 0

            # 9. Distinct 3rd controller approves & posts the generated entry, then 2026-05-01 triggers auto-reversal in PENDING_APPROVAL
            r_post = await client.post(
                f"/api/v2/accounting/journals/{gen_je_id}/approve",
                headers={"Authorization": f"Bearer {third_tok}"},
            )
            assert r_post.status_code == 200
            assert r_post.json()["status"] == "POSTED"

            r_rev_run = await client.post(
                "/api/v2/accounting/recurring-schedules/run-due",
                headers={"Authorization": f"Bearer {checker_tok}"},
                json={"as_of_date": "2026-05-01"},
            )
            assert r_rev_run.status_code == 200
            revs = r_rev_run.json()["auto_reversals"]
            assert len(revs) == 1
            assert revs[0]["original_entry_id"] == gen_je_id
            assert revs[0]["status"] == "PENDING_APPROVAL"
            assert revs[0]["reversal_date"] == "2026-05-01"
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_sec007_cross_tenant_journal_approval_idor_blocked(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """SEC-007: Tenant A cannot submit, approve, or reject Tenant B's journal entries."""
    from apps.api_python.models import Tenant, TenantType
    from apps.api_python.tenant_db import get_tenant_async_session

    monkeypatch.setenv("JWT_SECRET_KEY", "test-sec007-jwt-secret-key-min-32-chars!!")

    tenant_a = Tenant(
        slug="sec007-a", name_en="Tenant A", name_ar="أ", tenant_type=TenantType.SHIPPER_ENTERPRISE
    )
    tenant_b = Tenant(
        slug="sec007-b", name_en="Tenant B", name_ar="ب", tenant_type=TenantType.CARRIER_FLEET
    )
    db_session.add_all([tenant_a, tenant_b])
    await db_session.commit()
    tid_a, tid_b = tenant_a.id, tenant_b.id

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        tok_b_maker = create_accounting_jwt(user_id=uuid.uuid4(), role="ACCOUNTANT", tenant_id=tid_b)
        tok_a_poster = create_accounting_jwt(user_id=uuid.uuid4(), role="ACCOUNTANT", tenant_id=tid_a)
        tok_a_admin = create_accounting_jwt(
            user_id=uuid.uuid4(), role="FINANCE_CONTROLLER", tenant_id=tid_a
        )
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r_draft = await client.post(
                "/api/v2/accounting/journals/draft",
                headers={"Authorization": f"Bearer {tok_b_maker}"},
                json={
                    "idempotency_key": f"sec007-draft-{uuid.uuid4()}",
                    "entry_date": "2026-04-10",
                    "description_en": "Tenant B confidential draft",
                    "description_ar": "مسودة المستأجر ب",
                    "currency_code": "USD",
                    "auto_submit": False,
                    "lines": [
                        {"account_code": "5010", "debit_cents": 15000, "credit_cents": 0},
                        {"account_code": "1000", "debit_cents": 0, "credit_cents": 15000},
                    ],
                },
            )
            assert r_draft.status_code == 201, r_draft.text
            je_id = r_draft.json()["id"]

            r_sub = await client.post(
                f"/api/v2/accounting/journals/{je_id}/submit",
                headers={"Authorization": f"Bearer {tok_a_poster}"},
            )
            assert r_sub.status_code == 403

            r_app = await client.post(
                f"/api/v2/accounting/journals/{je_id}/approve",
                headers={"Authorization": f"Bearer {tok_a_admin}"},
            )
            assert r_app.status_code == 403

            r_rej = await client.post(
                f"/api/v2/accounting/journals/{je_id}/reject",
                headers={"Authorization": f"Bearer {tok_a_admin}"},
                json={"reason": "Cross-tenant hijack attempt"},
            )
            assert r_rej.status_code == 403
    finally:
        app.dependency_overrides.clear()
