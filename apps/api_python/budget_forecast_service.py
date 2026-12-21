"""Trucker OS (trucker-ye.online) — Phase 4 Annual & Cost-Center Budgeting, Variance Alerts & Rolling Forecasts.

Implements:
- Annual and cost-center monthly budgets (12 periods) with exact integer-cent auto-spread
- Maker-Checker SoD budget approval (approver != creator) + persistent audit log
- Actual vs Budget variance engine with configurable WARNING / OVER_BUDGET alert flags
- 12-month Rolling Forecast (YTD Actuals + remaining period forecasts or YTD run-rate)
"""

from __future__ import annotations

import calendar
import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.journal_approval_service import (
    SeparationOfDutiesError,
    record_audit_log,
)
from apps.api_python.models import (
    AccountCategory,
    AccountingBudget,
    BudgetLine,
    FiscalYear,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
)


def classify_variance_status(
    *,
    actual_cents: int,
    budget_cents: int,
    alert_threshold_pct: int = 85,
) -> tuple[float, str]:
    """Classify utilization % into OK, WARNING (>= threshold), or OVER_BUDGET (> 100%)."""
    if budget_cents <= 0:
        return (100.0 if actual_cents > 0 else 0.0), ("OVER_BUDGET" if actual_cents > 0 else "OK")
    util = round((actual_cents / budget_cents) * 100.0, 2)
    if util > 100.0:
        return util, "OVER_BUDGET"
    if util >= float(alert_threshold_pct):
        return util, "WARNING"
    return util, "OK"


class BudgetForecastService:
    """Budgeting, variance alerting, and rolling forecast engine."""

    @classmethod
    async def create_budget(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        fiscal_year_id: uuid.UUID,
        name: str,
        cost_center_id: uuid.UUID | None = None,
        version: int = 1,
        lines_spec: list[dict[str, Any]],
        created_by_user_id: uuid.UUID,
        actor_role: str = "ACCOUNTANT",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        fy = await session.scalar(select(FiscalYear).where(FiscalYear.id == fiscal_year_id))
        if fy is None:
            raise ValueError(f"Fiscal year {fiscal_year_id} not found.")
        if not lines_spec:
            raise ValueError("Budget must include at least one account allocation.")

        codes = {str(item["account_code"]).strip() for item in lines_spec}
        accts = {
            a.account_code: a
            for a in (await session.scalars(select(GlAccount).where(GlAccount.account_code.in_(codes)))).all()
        }
        missing = codes - set(accts.keys())
        if missing:
            raise ValueError(f"Unknown GL account code(s) in budget: {sorted(missing)}")

        budget = AccountingBudget(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            fiscal_year_id=fiscal_year_id,
            cost_center_id=cost_center_id,
            name=name.strip(),
            version=version,
            status="DRAFT",
            created_by_user_id=created_by_user_id,
        )
        session.add(budget)
        await session.flush()

        total_budget_cents = 0
        created_lines = 0
        for spec in lines_spec:
            acct = accts[str(spec["account_code"]).strip()]
            thresh = int(spec.get("alert_threshold_pct", 85))
            hard_block = bool(spec.get("hard_block_over_budget", False))

            if spec.get("annual_total_cents") is not None:
                annual = int(spec["annual_total_cents"])
                if annual < 0:
                    raise ValueError("annual_total_cents must be >= 0.")
                base_monthly = annual // 12
                remainder = annual - (base_monthly * 12)
                for m in range(1, 13):
                    amt = base_monthly + (remainder if m == 12 else 0)
                    session.add(
                        BudgetLine(
                            id=uuid.uuid4(),
                            budget_id=budget.id,
                            gl_account_id=acct.id,
                            period_number=m,
                            budget_cents=amt,
                            forecast_cents=amt,
                            alert_threshold_pct=thresh,
                            hard_block_over_budget=hard_block,
                        )
                    )
                    total_budget_cents += amt
                    created_lines += 1
            else:
                period_num = int(spec["period_number"])
                amt = int(spec["budget_cents"])
                f_amt = int(spec.get("forecast_cents", amt))
                session.add(
                    BudgetLine(
                        id=uuid.uuid4(),
                        budget_id=budget.id,
                        gl_account_id=acct.id,
                        period_number=period_num,
                        budget_cents=amt,
                        forecast_cents=f_amt,
                        alert_threshold_pct=thresh,
                        hard_block_over_budget=hard_block,
                    )
                )
                total_budget_cents += amt
                created_lines += 1

        await session.flush()
        await record_audit_log(
            session,
            actor_user_id=created_by_user_id,
            actor_role=actor_role,
            action="BUDGET_CREATED",
            entity_type="ACCOUNTING_BUDGET",
            entity_id=budget.id,
            tenant_id=tenant_id,
            after_json={"name": budget.name, "version": budget.version, "total_budget_cents": total_budget_cents},
            client_ip=client_ip,
        )
        return {
            "id": str(budget.id),
            "name": budget.name,
            "fiscal_year_id": str(budget.fiscal_year_id),
            "fiscal_year_code": fy.code,
            "cost_center_id": str(budget.cost_center_id) if budget.cost_center_id else None,
            "version": budget.version,
            "status": budget.status,
            "lines_count": created_lines,
            "total_budget_cents": total_budget_cents,
        }

    @staticmethod
    async def approve_budget(
        session: AsyncSession,
        *,
        budget_id: uuid.UUID,
        approver_user_id: uuid.UUID,
        approver_role: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        budget = await session.scalar(
            select(AccountingBudget).where(AccountingBudget.id == budget_id).with_for_update()
        )
        if budget is None:
            raise ValueError(f"Budget {budget_id} not found.")
        if budget.status != "DRAFT":
            raise ValueError(f"Only DRAFT budgets can be approved (current status: {budget.status}).")
        if budget.created_by_user_id is not None and budget.created_by_user_id == approver_user_id:
            raise SeparationOfDutiesError(
                "Separation of Duties violation: budget creator cannot approve their own budget."
            )

        budget.status = "APPROVED"
        budget.approved_by_user_id = approver_user_id
        budget.approved_at = datetime.now(timezone.utc)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=approver_user_id,
            actor_role=approver_role,
            action="BUDGET_APPROVED",
            entity_type="ACCOUNTING_BUDGET",
            entity_id=budget.id,
            tenant_id=tenant_id or budget.tenant_id,
            before_json={"status": "DRAFT"},
            after_json={"status": "APPROVED", "approved_by_user_id": str(approver_user_id)},
            client_ip=client_ip,
        )
        return {
            "id": str(budget.id),
            "name": budget.name,
            "status": budget.status,
            "approved_by_user_id": str(approver_user_id),
            "approved_at": budget.approved_at.isoformat() if budget.approved_at else None,
        }

    @staticmethod
    async def list_budgets(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
    ) -> list[dict[str, Any]]:
        stmt = select(AccountingBudget).order_by(AccountingBudget.created_at.desc())
        if tenant_id is not None:
            stmt = stmt.where((AccountingBudget.tenant_id == tenant_id) | (AccountingBudget.tenant_id.is_(None)))
        rows = list((await session.scalars(stmt)).all())
        return [
            {
                "id": str(b.id),
                "name": b.name,
                "fiscal_year_id": str(b.fiscal_year_id),
                "cost_center_id": str(b.cost_center_id) if b.cost_center_id else None,
                "version": b.version,
                "status": b.status,
                "approved_at": b.approved_at.isoformat() if b.approved_at else None,
            }
            for b in rows
        ]

    @staticmethod
    async def _fetch_actuals_by_account_and_month(
        session: AsyncSession,
        *,
        fy: FiscalYear,
        tenant_id: uuid.UUID | None,
        cost_center_id: uuid.UUID | None,
    ) -> dict[tuple[uuid.UUID, int], int]:
        stmt = (
            select(
                JournalLine.gl_account_id,
                JournalEntry.entry_date,
                GlAccount.category,
                JournalLine.debit_cents,
                JournalLine.credit_cents,
            )
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
            .where(
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.reference_type != "YEAR_END_CLOSE",
                JournalEntry.entry_date >= fy.start_date,
                JournalEntry.entry_date <= fy.end_date,
            )
        )
        if tenant_id is not None:
            stmt = stmt.where(JournalLine.tenant_id == tenant_id)
        if cost_center_id is not None:
            stmt = stmt.where(JournalLine.cost_center_id == cost_center_id)

        actuals: dict[tuple[uuid.UUID, int], int] = {}
        for acct_id, edate, cat, dr, cr in (await session.execute(stmt)).all():
            month = edate.month
            net = (int(cr) - int(dr)) if cat in {AccountCategory.REVENUE, AccountCategory.LIABILITY, AccountCategory.EQUITY} else (int(dr) - int(cr))
            key = (acct_id, month)
            actuals[key] = actuals.get(key, 0) + net
        return actuals

    @classmethod
    async def compute_variance_report(
        cls,
        session: AsyncSession,
        *,
        budget_id: uuid.UUID,
        through_period: int = 12,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        budget = await session.scalar(select(AccountingBudget).where(AccountingBudget.id == budget_id))
        if budget is None:
            raise ValueError(f"Budget {budget_id} not found.")
        fy = await session.scalar(select(FiscalYear).where(FiscalYear.id == budget.fiscal_year_id))
        assert fy is not None

        lines = (
            await session.execute(
                select(BudgetLine, GlAccount)
                .join(GlAccount, GlAccount.id == BudgetLine.gl_account_id)
                .where(BudgetLine.budget_id == budget.id, BudgetLine.period_number <= max(1, min(12, through_period)))
                .order_by(GlAccount.account_code.asc(), BudgetLine.period_number.asc())
            )
        ).all()

        actuals_map = await cls._fetch_actuals_by_account_and_month(
            session,
            fy=fy,
            tenant_id=tenant_id or budget.tenant_id,
            cost_center_id=budget.cost_center_id,
        )

        # Aggregate YTD per GL account
        acct_agg: dict[str, dict[str, Any]] = {}
        for bl, acct in lines:
            row = acct_agg.setdefault(
                acct.account_code,
                {
                    "account_code": acct.account_code,
                    "account_name_en": acct.name_en,
                    "account_name_ar": acct.name_ar,
                    "category": acct.category.value,
                    "budget_cents": 0,
                    "actual_cents": 0,
                    "alert_threshold_pct": bl.alert_threshold_pct,
                    "hard_block_over_budget": bl.hard_block_over_budget,
                },
            )
            row["budget_cents"] += int(bl.budget_cents)
            row["actual_cents"] += actuals_map.get((acct.id, bl.period_number), 0)

        items: list[dict[str, Any]] = []
        alerts: list[dict[str, Any]] = []
        for row in acct_agg.values():
            util, alert_status = classify_variance_status(
                actual_cents=row["actual_cents"],
                budget_cents=row["budget_cents"],
                alert_threshold_pct=row["alert_threshold_pct"],
            )
            variance_cents = row["budget_cents"] - row["actual_cents"]
            enriched = {
                **row,
                "variance_cents": variance_cents,
                "utilization_pct": util,
                "alert_status": alert_status,
            }
            items.append(enriched)
            if alert_status in {"WARNING", "OVER_BUDGET"}:
                alerts.append(
                    {
                        "account_code": row["account_code"],
                        "alert_status": alert_status,
                        "utilization_pct": util,
                        "overrun_cents": max(0, row["actual_cents"] - row["budget_cents"]),
                    }
                )

        return {
            "budget_id": str(budget.id),
            "budget_name": budget.name,
            "fiscal_year_code": fy.code,
            "through_period": through_period,
            "status": budget.status,
            "total_budget_cents": sum(i["budget_cents"] for i in items),
            "total_actual_cents": sum(i["actual_cents"] for i in items),
            "total_variance_cents": sum(i["variance_cents"] for i in items),
            "alerts_count": len(alerts),
            "alerts": alerts,
            "items": items,
        }

    @classmethod
    async def compute_rolling_forecast(
        cls,
        session: AsyncSession,
        *,
        budget_id: uuid.UUID,
        as_of_period: int,
        use_ytd_run_rate: bool = False,
        overrides: list[dict[str, Any]] | None = None,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Compute 12-month Rolling Forecast = YTD Actuals (1..as_of_period) + Forecast (as_of_period+1..12)."""
        budget = await session.scalar(select(AccountingBudget).where(AccountingBudget.id == budget_id))
        if budget is None:
            raise ValueError(f"Budget {budget_id} not found.")
        fy = await session.scalar(select(FiscalYear).where(FiscalYear.id == budget.fiscal_year_id))
        assert fy is not None

        clamped_period = max(0, min(12, as_of_period))

        # Apply optional forecast overrides on future periods
        if overrides:
            acct_map = {
                a.account_code: a.id
                for a in (await session.scalars(select(GlAccount))).all()
            }
            for ov in overrides:
                acct_id = acct_map.get(str(ov["account_code"]).strip())
                p_num = int(ov["period_number"])
                if acct_id and p_num > clamped_period:
                    bl = await session.scalar(
                        select(BudgetLine).where(
                            BudgetLine.budget_id == budget.id,
                            BudgetLine.gl_account_id == acct_id,
                            BudgetLine.period_number == p_num,
                        )
                    )
                    if bl is not None:
                        bl.forecast_cents = max(0, int(ov["forecast_cents"]))
            await session.flush()

        actuals_map = await cls._fetch_actuals_by_account_and_month(
            session,
            fy=fy,
            tenant_id=tenant_id or budget.tenant_id,
            cost_center_id=budget.cost_center_id,
        )

        lines = (
            await session.execute(
                select(BudgetLine, GlAccount)
                .join(GlAccount, GlAccount.id == BudgetLine.gl_account_id)
                .where(BudgetLine.budget_id == budget.id)
                .order_by(GlAccount.account_code.asc(), BudgetLine.period_number.asc())
            )
        ).all()

        by_acct: dict[str, dict[str, Any]] = {}
        for bl, acct in lines:
            rec = by_acct.setdefault(
                acct.account_code,
                {
                    "account_code": acct.account_code,
                    "account_name_en": acct.name_en,
                    "annual_budget_cents": 0,
                    "ytd_actual_cents": 0,
                    "remaining_forecast_cents": 0,
                    "remaining_periods": 0,
                },
            )
            rec["annual_budget_cents"] += int(bl.budget_cents)
            if bl.period_number <= clamped_period:
                rec["ytd_actual_cents"] += actuals_map.get((acct.id, bl.period_number), 0)
            else:
                rec["remaining_forecast_cents"] += int(bl.forecast_cents)
                rec["remaining_periods"] += 1

        items: list[dict[str, Any]] = []
        for rec in by_acct.values():
            rem_forecast = rec["remaining_forecast_cents"]
            if use_ytd_run_rate and clamped_period > 0 and rec["remaining_periods"] > 0:
                monthly_rate = rec["ytd_actual_cents"] // clamped_period
                rem_forecast = monthly_rate * rec["remaining_periods"]
            projected_full_year = rec["ytd_actual_cents"] + rem_forecast
            projected_variance = rec["annual_budget_cents"] - projected_full_year
            items.append(
                {
                    "account_code": rec["account_code"],
                    "account_name_en": rec["account_name_en"],
                    "annual_budget_cents": rec["annual_budget_cents"],
                    "ytd_actual_cents": rec["ytd_actual_cents"],
                    "remaining_forecast_cents": rem_forecast,
                    "projected_full_year_cents": projected_full_year,
                    "projected_variance_cents": projected_variance,
                }
            )

        return {
            "budget_id": str(budget.id),
            "budget_name": budget.name,
            "fiscal_year_code": fy.code,
            "as_of_period": clamped_period,
            "use_ytd_run_rate": use_ytd_run_rate,
            "total_annual_budget_cents": sum(i["annual_budget_cents"] for i in items),
            "total_projected_full_year_cents": sum(i["projected_full_year_cents"] for i in items),
            "total_projected_variance_cents": sum(i["projected_variance_cents"] for i in items),
            "items": items,
        }
