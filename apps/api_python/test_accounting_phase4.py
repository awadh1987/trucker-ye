"""Phase 4 Accounting Acceptance Tests:
1. Corridor/Truck/Tender cost & profit centers, FIXED_PERCENT overhead allocation & profitability report
2. Annual/cost-center budgets (exact 12-month spread), Maker-Checker SoD approval, variance alerts & rolling forecast
3. Fleet Fixed Assets (IAS 16 capitalization, idempotent monthly depreciation, transfer, IAS 36 impairment, disposal gain/loss)
   plus Balance Sheet (A = L + E) and IAS 7 Indirect Cash Flow reconciliation verification
4. Phase 4 HTTP authentication, RBAC & tenant scoping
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
from apps.api_python.budget_forecast_service import BudgetForecastService
from apps.api_python.cost_accounting_service import CostAccountingService
from apps.api_python.financial_statements_service import FinancialStatementsService
from apps.api_python.fixed_assets_service import FixedAssetsService
from apps.api_python.journal_approval_service import SeparationOfDutiesError
from apps.api_python.main import app
from apps.api_python.models import Base, FiscalYear, seed_accounting_defaults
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
async def test_cost_centers_overhead_allocation_and_profitability(db_session: AsyncSession) -> None:
    actor_id = uuid.uuid4()

    hq_oh = await CostAccountingService.create_cost_center(
        db_session,
        tenant_id=None,
        code="CC-HQ-OH",
        name_en="HQ Dispatch Overhead",
        name_ar="مصروفات الإرسال المركزية",
        center_type="OVERHEAD",
        is_profit_center=False,
        actor_user_id=actor_id,
    )
    corridor_a = await CostAccountingService.create_cost_center(
        db_session,
        tenant_id=None,
        code="CC-ADE-SAH",
        name_en="Aden -> Sanaa Corridor",
        name_ar="مسار عدن - صنعاء",
        center_type="CORRIDOR",
        is_profit_center=True,
        corridor_code="YE-ADE->YE-SAH",
        actor_user_id=actor_id,
    )
    corridor_b = await CostAccountingService.create_cost_center(
        db_session,
        tenant_id=None,
        code="CC-JED-ADE",
        name_en="Jeddah -> Aden Corridor",
        name_ar="مسار جدة - عدن",
        center_type="CORRIDOR",
        is_profit_center=True,
        corridor_code="SA-JED->YE-ADE",
        actor_user_id=actor_id,
    )

    # Post HQ overhead ($1,000), Corridor A revenue ($3,000) & direct cost ($1,800)
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p4-oh-1",
        reference_type="OVERHEAD_EXPENSE",
        reference_id=uuid.uuid4(),
        description_en="HQ dispatch ops",
        description_ar="عمليات الإرسال",
        entry_date=date(2026, 4, 5),
        lines=[
            JournalLineInput(account_code="6100", debit_cents=1000_00, credit_cents=0, cost_center_id=uuid.UUID(hq_oh["id"])),
            JournalLineInput(account_code="1000", debit_cents=0, credit_cents=1000_00),
        ],
    )
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p4-cor-a-1",
        reference_type="FREIGHT_SETTLEMENT",
        reference_id=uuid.uuid4(),
        description_en="Aden-Sanaa freight",
        description_ar="شحنة عدن صنعاء",
        entry_date=date(2026, 4, 12),
        lines=[
            JournalLineInput(account_code="1000", debit_cents=3000_00, credit_cents=0),
            JournalLineInput(
                account_code="4010",
                debit_cents=0,
                credit_cents=3000_00,
                cost_center_id=uuid.UUID(corridor_a["id"]),
                corridor_code="YE-ADE->YE-SAH",
            ),
        ],
    )
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p4-cor-a-2",
        reference_type="LINEHAUL_COST",
        reference_id=uuid.uuid4(),
        description_en="Aden-Sanaa carrier linehaul",
        description_ar="تكلفة نقل عدن صنعاء",
        entry_date=date(2026, 4, 12),
        lines=[
            JournalLineInput(
                account_code="5010",
                debit_cents=1800_00,
                credit_cents=0,
                cost_center_id=uuid.UUID(corridor_a["id"]),
                corridor_code="YE-ADE->YE-SAH",
            ),
            JournalLineInput(account_code="1000", debit_cents=0, credit_cents=1800_00),
        ],
    )

    # Create 60/40 FIXED_PERCENT allocation rule & run for 2026-04
    rule = await CostAccountingService.create_allocation_rule(
        db_session,
        tenant_id=None,
        code="ALLOC-HQ-60-40",
        name_en="HQ 60/40 Corridor Split",
        name_ar="توزيع 60/40 للمسارات",
        source_cost_center_id=uuid.UUID(hq_oh["id"]),
        expense_account_code="6100",
        allocation_basis="FIXED_PERCENT",
        targets=[
            {"target_cost_center_id": corridor_a["id"], "weight_bps": 6000},
            {"target_cost_center_id": corridor_b["id"], "weight_bps": 4000},
        ],
        actor_user_id=actor_id,
    )

    run = await CostAccountingService.run_allocation(
        db_session,
        rule_id=uuid.UUID(rule["id"]),
        period_name="2026-04",
        from_date=date(2026, 4, 1),
        to_date=date(2026, 4, 30),
        actor_user_id=actor_id,
    )
    assert run["total_allocated_cents"] == 1000_00
    assert run["idempotent_replay"] is False

    # Idempotent replay
    replay = await CostAccountingService.run_allocation(
        db_session,
        rule_id=uuid.UUID(rule["id"]),
        period_name="2026-04",
        from_date=date(2026, 4, 1),
        to_date=date(2026, 4, 30),
        actor_user_id=actor_id,
    )
    assert replay["idempotent_replay"] is True

    # Profitability by COST_CENTER: Corridor A has $3,000 rev - $1,800 direct - $600 alloc OH = $600 net (20% margin)
    prof = await CostAccountingService.build_profitability_report(
        db_session,
        from_date=date(2026, 4, 1),
        to_date=date(2026, 4, 30),
        dimension="COST_CENTER",
    )
    cor_a_row = next(i for i in prof["items"] if i["label_code"] == "CC-ADE-SAH")
    assert cor_a_row["revenue_cents"] == 3000_00
    assert cor_a_row["direct_cost_cents"] == 1800_00
    assert cor_a_row["overhead_expense_cents"] == 600_00
    assert cor_a_row["net_profit_cents"] == 600_00
    assert cor_a_row["net_margin_pct"] == 20.0


@pytest.mark.asyncio
async def test_budgets_sod_variance_alerts_and_rolling_forecast(db_session: AsyncSession) -> None:
    maker_id = uuid.uuid4()
    checker_id = uuid.uuid4()
    fy2026 = await db_session.scalar(select(FiscalYear).where(FiscalYear.code == "FY2026"))
    assert fy2026 is not None

    # Create annual budget ($12,000 on 6100 -> $1,000/mo, alert at 85%)
    budget = await BudgetForecastService.create_budget(
        db_session,
        tenant_id=None,
        fiscal_year_id=fy2026.id,
        name="FY2026 Ops Budget",
        lines_spec=[{"account_code": "6100", "annual_total_cents": 12_000_00, "alert_threshold_pct": 85}],
        created_by_user_id=maker_id,
    )
    assert budget["total_budget_cents"] == 12_000_00
    assert budget["lines_count"] == 12

    # Same user cannot approve own budget
    with pytest.raises(SeparationOfDutiesError):
        await BudgetForecastService.approve_budget(
            db_session,
            budget_id=uuid.UUID(budget["id"]),
            approver_user_id=maker_id,
            approver_role="FINANCE_CONTROLLER",
        )

    approved = await BudgetForecastService.approve_budget(
        db_session,
        budget_id=uuid.UUID(budget["id"]),
        approver_user_id=checker_id,
        approver_role="FINANCE_CONTROLLER",
    )
    assert approved["status"] == "APPROVED"

    # Post $1,100 expense in Jan 2026 -> 110% of Jan $1,000 budget -> OVER_BUDGET alert!
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p4-bud-act-1",
        reference_type="OPS_EXP",
        reference_id=uuid.uuid4(),
        description_en="Jan ops spend",
        description_ar="مصروفات يناير",
        entry_date=date(2026, 1, 15),
        lines=[
            JournalLineInput(account_code="6100", debit_cents=1100_00, credit_cents=0),
            JournalLineInput(account_code="1000", debit_cents=0, credit_cents=1100_00),
        ],
    )

    var = await BudgetForecastService.compute_variance_report(
        db_session, budget_id=uuid.UUID(budget["id"]), through_period=1
    )
    assert var["alerts_count"] == 1
    assert var["items"][0]["alert_status"] == "OVER_BUDGET"
    assert var["items"][0]["utilization_pct"] == 110.0

    # Rolling forecast as of Period 1 using YTD run-rate ($1,100 * 12 = $13,200 -> -$1,200 variance)
    fc = await BudgetForecastService.compute_rolling_forecast(
        db_session,
        budget_id=uuid.UUID(budget["id"]),
        as_of_period=1,
        use_ytd_run_rate=True,
    )
    assert fc["total_projected_full_year_cents"] == 13_200_00
    assert fc["total_projected_variance_cents"] == -1_200_00


@pytest.mark.asyncio
async def test_fixed_assets_ias16_ias36_lifecycle_and_statements_parity(db_session: AsyncSession) -> None:
    controller_id = uuid.uuid4()

    # Seed opening cash ($100,000 equity contribution) so cash stays positive
    await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p4-seed-equity",
        reference_type="EQUITY_CONTRIBUTION",
        reference_id=uuid.uuid4(),
        description_en="Initial capital",
        description_ar="رأس المال الابتدائي",
        entry_date=date(2026, 1, 1),
        lines=[
            JournalLineInput(account_code="1000", debit_cents=100_000_00, credit_cents=0),
            JournalLineInput(account_code="3000", debit_cents=0, credit_cents=100_000_00),
        ],
    )

    # 1. Capitalize Heavy Truck ($60,000 cost, $6,000 salvage, 60 months Straight-Line -> $900/month)
    asset = await FixedAssetsService.capitalize_asset(
        db_session,
        tenant_id=None,
        category_code="HEAVY_TRUCKS",
        asset_code="TRK-ACTROS-01",
        name_en="Mercedes Actros 4144",
        name_ar="شاحنة مرسيدس أكتروس 4144",
        acquisition_date=date(2026, 1, 2),
        acquisition_cost_cents=60_000_00,
        salvage_value_cents=6_000_00,
        useful_life_months=60,
        actor_user_id=controller_id,
    )
    assert asset["net_book_value_cents"] == 60_000_00

    # 2. Monthly IAS 16 Depreciation for 2026-01 -> exact $900.00
    depr = await FixedAssetsService.run_monthly_depreciation(
        db_session, period_name="2026-01", posting_date=date(2026, 1, 31), actor_user_id=controller_id
    )
    assert depr["assets_depreciated"] == 1
    assert depr["total_depreciation_cents"] == 900_00
    assert depr["items"][0]["nbv_after_cents"] == 59_100_00

    # Idempotent re-run skips already depreciated period
    depr_replay = await FixedAssetsService.run_monthly_depreciation(
        db_session, period_name="2026-01", posting_date=date(2026, 1, 31), actor_user_id=controller_id
    )
    assert depr_replay["assets_depreciated"] == 0
    assert depr_replay["skipped_already_run"] == 1

    # 3. Transfer to Mukalla Yard
    transferred = await FixedAssetsService.transfer_asset(
        db_session,
        asset_id=uuid.UUID(asset["id"]),
        new_cost_center_id=None,
        new_location_label="Mukalla Port Fleet Yard",
        transfer_date=date(2026, 2, 5),
        actor_user_id=controller_id,
    )
    assert transferred["location_label"] == "Mukalla Port Fleet Yard"

    # 4. IAS 36 Impairment Test: recoverable ($50,000) < carrying ($59,100) -> $9,100 impairment loss
    imp = await FixedAssetsService.test_and_post_impairment(
        db_session,
        asset_id=uuid.UUID(asset["id"]),
        assessment_date=date(2026, 2, 10),
        fair_value_less_costs_cents=48_000_00,
        value_in_use_cents=50_000_00,
        actor_user_id=controller_id,
    )
    assert imp["impaired"] is True
    assert imp["impairment_loss_cents"] == 9_100_00
    assert imp["nbv_after_cents"] == 50_000_00

    # Verify Balance Sheet (A = L + E) and IAS 7 Cash Flow reconciliation BEFORE disposal
    bs_mid = await FinancialStatementsService.build_balance_sheet(db_session, as_of_date=date(2026, 2, 15))
    assert bs_mid["accounting_equation_balanced"] is True
    assert bs_mid["totals"]["total_non_current_assets_cents"] == 50_000_00

    cf_mid = await FinancialStatementsService.build_cash_flow_statement(
        db_session, from_date=date(2026, 1, 1), to_date=date(2026, 2, 15)
    )
    assert cf_mid["is_reconciled"] is True

    # 5. Dispose asset for $52,000 proceeds (NBV $50,000 -> $2,000 Gain on Disposal CR 4110)
    disp = await FixedAssetsService.dispose_asset(
        db_session,
        asset_id=uuid.UUID(asset["id"]),
        disposal_date=date(2026, 2, 20),
        proceeds_cents=52_000_00,
        actor_user_id=controller_id,
    )
    assert disp["status"] == "DISPOSED"
    assert disp["gain_or_loss_cents"] == 2_000_00

    # Disposed asset is excluded from 2026-02 depreciation
    depr_feb = await FixedAssetsService.run_monthly_depreciation(
        db_session, period_name="2026-02", posting_date=date(2026, 2, 28), actor_user_id=controller_id
    )
    assert depr_feb["assets_depreciated"] == 0

    # Final Balance Sheet & Cash Flow stay 100% balanced and reconciled!
    bs_end = await FinancialStatementsService.build_balance_sheet(db_session, as_of_date=date(2026, 2, 28))
    assert bs_end["accounting_equation_balanced"] is True
    assert bs_end["totals"]["total_non_current_assets_cents"] == 0

    cf_end = await FinancialStatementsService.build_cash_flow_statement(
        db_session, from_date=date(2026, 1, 1), to_date=date(2026, 2, 28)
    )
    assert cf_end["is_reconciled"] is True


@pytest.mark.asyncio
async def test_phase4_http_auth_and_rbac(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase4-jwt-secret-key-0123456789")

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            for path in (
                "/api/v2/accounting/cost-centers",
                "/api/v2/accounting/cost-centers/profitability",
                "/api/v2/accounting/budgets",
                "/api/v2/accounting/assets",
            ):
                r = await client.get(path)
                assert r.status_code == 401, f"{path} returned {r.status_code}"

            tid = uuid.uuid4()
            driver_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="DRIVER", tenant_id=tid)
            acct_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="ACCOUNTANT", tenant_id=tid)
            ctrl_tok = create_accounting_jwt(user_id=uuid.uuid4(), role="FINANCE_CONTROLLER", tenant_id=tid)

            # DRIVER blocked (403)
            r_drv = await client.get(
                "/api/v2/accounting/assets",
                headers={"Authorization": f"Bearer {driver_tok}"},
            )
            assert r_drv.status_code == 403

            # ACCOUNTANT cannot run monthly depreciation (requires TREASURY_ADMIN -> 403)
            r_acct_depr = await client.post(
                "/api/v2/accounting/assets/depreciation/run",
                headers={"Authorization": f"Bearer {acct_tok}"},
                json={"period_name": "2026-01", "posting_date": "2026-01-31"},
            )
            assert r_acct_depr.status_code == 403

            # FINANCE_CONTROLLER succeeds (201)
            r_ctrl_depr = await client.post(
                "/api/v2/accounting/assets/depreciation/run",
                headers={"Authorization": f"Bearer {ctrl_tok}"},
                json={"period_name": "2026-01", "posting_date": "2026-01-31"},
            )
            assert r_ctrl_depr.status_code == 201
    finally:
        app.dependency_overrides.clear()
