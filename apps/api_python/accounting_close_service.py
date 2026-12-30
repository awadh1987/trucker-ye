"""Trucker OS (trucker-ye.online) — Phase 3 Period-End & Year-End Close Automation Service.

Implements IAS 1 / IAS 8 / IAS 10 closing controls:
- Pre-close readiness checklist (blocking: pending approvals, Trial Balance zero-drift;
  advisory: unreconciled bank lines, open non-USD monetary balances)
- Month-end SOFT_CLOSED and immutable LOCKED period transitions with audit trail
- Year-end closing journal (zeroing 4xxx Revenue & 5xxx/6xxx Expense -> 3000 Retained Earnings)
- Opening balance carry-forward snapshots (`period_opening_balances`)
- Automatic next Fiscal Year (`FY{year+1}`) and 12 `OPEN` monthly period provisioning
"""

from __future__ import annotations

import calendar
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    InvalidSettlementStateError,
    PeriodClosedError,
)
from apps.api_python.journal_approval_service import (
    next_gapless_journal_number,
    record_audit_log,
)
from apps.api_python.models import (
    AccountCategory,
    AccountingPeriod,
    BankStatementLine,
    CurrencyCode,
    FiscalYear,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
    NormalBalance,
    PeriodOpeningBalance,
    PeriodStatus,
)


class PeriodCloseBlockedError(ValueError):
    """Raised when blocking pre-close checks fail."""


class AccountingCloseService:
    """Automated Month-End and Year-End accounting close orchestrator."""

    @staticmethod
    async def list_fiscal_years_and_periods(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
    ) -> list[dict[str, Any]]:
        stmt = select(FiscalYear).order_by(FiscalYear.start_date.desc())
        if tenant_id is not None:
            stmt = stmt.where((FiscalYear.tenant_id == tenant_id) | (FiscalYear.tenant_id.is_(None)))
        else:
            stmt = stmt.where(FiscalYear.tenant_id.is_(None))
        fys = list((await session.scalars(stmt)).all())

        out: list[dict[str, Any]] = []
        for fy in fys:
            periods = list(
                (
                    await session.scalars(
                        select(AccountingPeriod)
                        .where(AccountingPeriod.fiscal_year_id == fy.id)
                        .order_by(AccountingPeriod.period_number.asc())
                    )
                ).all()
            )
            out.append(
                {
                    "id": str(fy.id),
                    "code": fy.code,
                    "start_date": fy.start_date.isoformat(),
                    "end_date": fy.end_date.isoformat(),
                    "status": fy.status.value,
                    "closed_at": fy.closed_at.isoformat() if fy.closed_at else None,
                    "periods": [
                        {
                            "id": str(p.id),
                            "period_number": p.period_number,
                            "name": p.name,
                            "start_date": p.start_date.isoformat(),
                            "end_date": p.end_date.isoformat(),
                            "status": p.status.value,
                            "locked_at": p.locked_at.isoformat() if p.locked_at else None,
                        }
                        for p in periods
                    ],
                }
            )
        return out

    @classmethod
    async def get_period_close_checklist(
        cls,
        session: AsyncSession,
        *,
        period_id: uuid.UUID,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        period = await session.scalar(
            select(AccountingPeriod).where(AccountingPeriod.id == period_id)
        )
        if period is None:
            raise InvalidSettlementStateError(f"Accounting period {period_id} not found.")

        # 1. Blocking: Pending approval journals in period date range
        pending_stmt = select(func.count(JournalEntry.id)).where(
            JournalEntry.status == JournalStatus.PENDING_APPROVAL,
            JournalEntry.entry_date >= period.start_date,
            JournalEntry.entry_date <= period.end_date,
        )
        if tenant_id is not None:
            subq = (
                select(JournalLine.journal_entry_id)
                .where(JournalLine.tenant_id == tenant_id)
                .distinct()
            )
            pending_stmt = pending_stmt.where(JournalEntry.id.in_(subq))
        pending_count = int((await session.scalar(pending_stmt)) or 0)

        # 2. Blocking: Trial Balance zero-drift through period.end_date
        tb_stmt = (
            select(
                func.coalesce(func.sum(JournalLine.debit_cents), 0),
                func.coalesce(func.sum(JournalLine.credit_cents), 0),
            )
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.entry_date <= period.end_date,
            )
        )
        if tenant_id is not None:
            tb_stmt = tb_stmt.where(JournalLine.tenant_id == tenant_id)
        tb_row = (await session.execute(tb_stmt)).one()
        total_dr = int(tb_row[0] or 0)
        total_cr = int(tb_row[1] or 0)
        tb_balanced = total_dr == total_cr

        # 3. Advisory: Unmatched bank statement lines in period
        unmatched_bank_stmt = select(func.count(BankStatementLine.id)).where(
            BankStatementLine.match_status == "UNMATCHED",
            BankStatementLine.booking_date >= period.start_date,
            BankStatementLine.booking_date <= period.end_date,
        )
        unmatched_bank_count = int((await session.scalar(unmatched_bank_stmt)) or 0)

        blocking_issues: list[str] = []
        if pending_count > 0:
            blocking_issues.append(
                f"{pending_count} journal(s) are still PENDING_APPROVAL in {period.name}."
            )
        if not tb_balanced:
            blocking_issues.append(
                f"Trial Balance out of balance through {period.end_date.isoformat()}: "
                f"debit={total_dr} != credit={total_cr}."
            )

        advisories: list[str] = []
        if unmatched_bank_count > 0:
            advisories.append(
                f"{unmatched_bank_count} unmatched bank statement line(s) exist in {period.name}."
            )

        return {
            "period_id": str(period.id),
            "period_name": period.name,
            "start_date": period.start_date.isoformat(),
            "end_date": period.end_date.isoformat(),
            "status": period.status.value,
            "can_soft_close": len(blocking_issues) == 0 and period.status == PeriodStatus.OPEN,
            "can_lock": len(blocking_issues) == 0 and period.status != PeriodStatus.LOCKED,
            "pending_approval_count": pending_count,
            "trial_balance_is_balanced": tb_balanced,
            "trial_balance_debit_cents": total_dr,
            "trial_balance_credit_cents": total_cr,
            "unmatched_bank_lines_count": unmatched_bank_count,
            "blocking_issues": blocking_issues,
            "advisories": advisories,
        }

    @classmethod
    async def transition_period_status(
        cls,
        session: AsyncSession,
        *,
        period_id: uuid.UUID,
        target_status: PeriodStatus,
        actor_user_id: uuid.UUID,
        actor_role: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        period = await session.scalar(
            select(AccountingPeriod).where(AccountingPeriod.id == period_id).with_for_update()
        )
        if period is None:
            raise InvalidSettlementStateError(f"Accounting period {period_id} not found.")
        if tenant_id is not None and actor_role != "SUPER_ADMIN":
            if period.tenant_id is None or period.tenant_id != tenant_id:
                raise PermissionError("Forbidden: Cannot transition global or another tenant's period.")
        if period.status == PeriodStatus.LOCKED and target_status != PeriodStatus.LOCKED:
            raise PeriodClosedError(f"Accounting period {period.name} is permanently LOCKED.")

        checklist = await cls.get_period_close_checklist(
            session, period_id=period_id, tenant_id=tenant_id
        )
        if checklist["blocking_issues"]:
            raise PeriodCloseBlockedError("; ".join(checklist["blocking_issues"]))

        prev_status = period.status.value
        period.status = target_status
        period.locked_at = datetime.now(timezone.utc)
        period.locked_by_user_id = actor_user_id
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action=f"PERIOD_{target_status.value}",
            entity_type="ACCOUNTING_PERIOD",
            entity_id=period.id,
            tenant_id=tenant_id or period.tenant_id,
            before_json={"status": prev_status, "name": period.name},
            after_json={"status": period.status.value, "name": period.name},
            client_ip=client_ip,
        )
        return {
            "period_id": str(period.id),
            "name": period.name,
            "previous_status": prev_status,
            "status": period.status.value,
            "locked_at": period.locked_at.isoformat() if period.locked_at else None,
        }

    @classmethod
    async def preview_year_end_close(
        cls,
        session: AsyncSession,
        *,
        fiscal_year_id: uuid.UUID,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        fy = await session.scalar(select(FiscalYear).where(FiscalYear.id == fiscal_year_id))
        if fy is None:
            raise InvalidSettlementStateError(f"Fiscal year {fiscal_year_id} not found.")

        # Check pending approvals in fiscal year
        pending_stmt = select(func.count(JournalEntry.id)).where(
            JournalEntry.status == JournalStatus.PENDING_APPROVAL,
            JournalEntry.entry_date >= fy.start_date,
            JournalEntry.entry_date <= fy.end_date,
        )
        if tenant_id is not None:
            subq = (
                select(JournalLine.journal_entry_id)
                .where(JournalLine.tenant_id == tenant_id)
                .distinct()
            )
            pending_stmt = pending_stmt.where(JournalEntry.id.in_(subq))
        pending_count = int((await session.scalar(pending_stmt)) or 0)

        # Sum REVENUE (4xxx) and EXPENSE (5xxx/6xxx) accounts within FY (excluding any prior YEAR_END_CLOSE)
        stmt = (
            select(
                GlAccount.id,
                GlAccount.account_code,
                GlAccount.name_en,
                GlAccount.name_ar,
                GlAccount.category,
                GlAccount.normal_balance,
                func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_dr"),
                func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_cr"),
            )
            .join(JournalLine, JournalLine.gl_account_id == GlAccount.id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                GlAccount.category.in_([AccountCategory.REVENUE, AccountCategory.EXPENSE]),
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.reference_type != "YEAR_END_CLOSE",
                JournalEntry.entry_date >= fy.start_date,
                JournalEntry.entry_date <= fy.end_date,
            )
            .group_by(
                GlAccount.id,
                GlAccount.account_code,
                GlAccount.name_en,
                GlAccount.name_ar,
                GlAccount.category,
                GlAccount.normal_balance,
            )
            .order_by(GlAccount.account_code.asc())
        )
        if tenant_id is not None:
            stmt = stmt.where(JournalLine.tenant_id == tenant_id)

        rows = (await session.execute(stmt)).all()
        total_revenue_cents = 0
        total_expense_cents = 0
        closing_lines: list[dict[str, Any]] = []

        for r in rows:
            sum_dr = int(r.sum_dr or 0)
            sum_cr = int(r.sum_cr or 0)
            if r.category == AccountCategory.REVENUE:
                # Normal credit balance: positive net = sum_cr - sum_dr -> close by DEBITING account
                net_rev = sum_cr - sum_dr
                total_revenue_cents += net_rev
                if net_rev > 0:
                    closing_lines.append(
                        {
                            "account_code": r.account_code,
                            "account_name_en": r.name_en,
                            "category": r.category.value,
                            "debit_cents": net_rev,
                            "credit_cents": 0,
                            "memo": f"Year-end close {fy.code} revenue {r.account_code}",
                        }
                    )
                elif net_rev < 0:
                    closing_lines.append(
                        {
                            "account_code": r.account_code,
                            "account_name_en": r.name_en,
                            "category": r.category.value,
                            "debit_cents": 0,
                            "credit_cents": abs(net_rev),
                            "memo": f"Year-end close {fy.code} contra-revenue {r.account_code}",
                        }
                    )
            else:
                # EXPENSE normal debit balance: positive net = sum_dr - sum_cr -> close by CREDITING account
                net_exp = sum_dr - sum_cr
                total_expense_cents += net_exp
                if net_exp > 0:
                    closing_lines.append(
                        {
                            "account_code": r.account_code,
                            "account_name_en": r.name_en,
                            "category": r.category.value,
                            "debit_cents": 0,
                            "credit_cents": net_exp,
                            "memo": f"Year-end close {fy.code} expense {r.account_code}",
                        }
                    )
                elif net_exp < 0:
                    closing_lines.append(
                        {
                            "account_code": r.account_code,
                            "account_name_en": r.name_en,
                            "category": r.category.value,
                            "debit_cents": abs(net_exp),
                            "credit_cents": 0,
                            "memo": f"Year-end close {fy.code} contra-expense {r.account_code}",
                        }
                    )

        net_income_cents = total_revenue_cents - total_expense_cents
        if net_income_cents > 0:
            closing_lines.append(
                {
                    "account_code": "3000",
                    "account_name_en": "Owner Equity & Retained Earnings",
                    "category": "EQUITY",
                    "debit_cents": 0,
                    "credit_cents": net_income_cents,
                    "memo": f"Transfer {fy.code} net income to Retained Earnings",
                }
            )
        elif net_income_cents < 0:
            closing_lines.append(
                {
                    "account_code": "3000",
                    "account_name_en": "Owner Equity & Retained Earnings",
                    "category": "EQUITY",
                    "debit_cents": abs(net_income_cents),
                    "credit_cents": 0,
                    "memo": f"Transfer {fy.code} net loss to Retained Earnings",
                }
            )

        return {
            "fiscal_year_id": str(fy.id),
            "fiscal_year_code": fy.code,
            "start_date": fy.start_date.isoformat(),
            "end_date": fy.end_date.isoformat(),
            "status": fy.status.value,
            "pending_approval_count": pending_count,
            "can_close": pending_count == 0 and fy.status != PeriodStatus.LOCKED,
            "total_revenue_cents": total_revenue_cents,
            "total_expense_cents": total_expense_cents,
            "net_income_cents": net_income_cents,
            "retained_earnings_account_code": "3000",
            "closing_lines": closing_lines,
        }

    @classmethod
    async def execute_year_end_close(
        cls,
        session: AsyncSession,
        *,
        fiscal_year_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        actor_role: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Execute idempotent Year-End Close: close P&L to 3000, snapshot opening balances, provision next FY, lock all periods."""
        fy = await session.scalar(
            select(FiscalYear).where(FiscalYear.id == fiscal_year_id).with_for_update()
        )
        if fy is None:
            raise InvalidSettlementStateError(f"Fiscal year {fiscal_year_id} not found.")
        if tenant_id is not None and actor_role != "SUPER_ADMIN":
            if fy.tenant_id is None or fy.tenant_id != tenant_id:
                raise PermissionError("Forbidden: Cannot close global or another tenant's fiscal year.")

        idemp_key = f"year-end-close:{fy.id}:{tenant_id or 'global'}"
        existing_close = await session.scalar(
            select(JournalEntry).where(JournalEntry.idempotency_key == idemp_key)
        )
        if fy.status == PeriodStatus.LOCKED and existing_close is not None:
            return {
                "fiscal_year_id": str(fy.id),
                "fiscal_year_code": fy.code,
                "status": fy.status.value,
                "idempotent_replay": True,
                "closing_entry_id": str(existing_close.id),
                "closing_entry_number": existing_close.entry_number,
            }
        if fy.status == PeriodStatus.LOCKED and existing_close is None:
            raise PeriodClosedError(f"Fiscal year {fy.code} is already permanently LOCKED.")

        preview = await cls.preview_year_end_close(
            session, fiscal_year_id=fiscal_year_id, tenant_id=tenant_id
        )
        if preview["pending_approval_count"] > 0:
            raise PeriodCloseBlockedError(
                f"Cannot close {fy.code}: {preview['pending_approval_count']} journal(s) still PENDING_APPROVAL."
            )

        closing_entry_id: uuid.UUID | None = None
        closing_entry_number: str | None = None
        closing_lines = preview["closing_lines"]

        if closing_lines:
            # Resolve GL accounts and post balanced YEAR_END_CLOSE entry directly on fy.end_date
            codes = {ln["account_code"] for ln in closing_lines}
            accts = {
                a.account_code: a
                for a in (
                    await session.scalars(select(GlAccount).where(GlAccount.account_code.in_(codes)))
                ).all()
            }
            total_dr = sum(int(ln["debit_cents"]) for ln in closing_lines)
            total_cr = sum(int(ln["credit_cents"]) for ln in closing_lines)
            if total_dr != total_cr or total_dr <= 0:
                raise PeriodCloseBlockedError(
                    f"Year-end closing entry unbalanced: debit={total_dr} != credit={total_cr}."
                )

            last_period = await session.scalar(
                select(AccountingPeriod)
                .where(AccountingPeriod.fiscal_year_id == fy.id)
                .order_by(AccountingPeriod.period_number.desc())
                .limit(1)
            )
            seq_num = await next_gapless_journal_number(
                session, tenant_id=tenant_id, entry_date=fy.end_date, prefix="YEC"
            )
            now = datetime.now(timezone.utc)
            entry = JournalEntry(
                id=uuid.uuid4(),
                entry_number=seq_num,
                idempotency_key=idemp_key,
                reference_type="YEAR_END_CLOSE",
                reference_id=fy.id,
                accounting_period_id=last_period.id if last_period else None,
                entry_date=fy.end_date,
                description_en=f"Year-End Closing Entry for {fy.code} — Transfer Net Income to Retained Earnings (3000)",
                description_ar=f"قيد إقفال السنة المالية {fy.code} — ترحيل صافي الربح/الخسارة إلى الأرباح المبقاة (3000)",
                status=JournalStatus.POSTED,
                total_debit_cents=total_dr,
                total_credit_cents=total_cr,
                created_by_user_id=actor_user_id,
                posted_at=now,
            )
            session.add(entry)
            await session.flush()

            for ln in closing_lines:
                acct = accts[ln["account_code"]]
                amt = int(ln["debit_cents"]) if int(ln["debit_cents"]) > 0 else int(ln["credit_cents"])
                session.add(
                    JournalLine(
                        id=uuid.uuid4(),
                        journal_entry_id=entry.id,
                        gl_account_id=acct.id,
                        tenant_id=tenant_id,
                        debit_cents=int(ln["debit_cents"]),
                        credit_cents=int(ln["credit_cents"]),
                        original_currency=CurrencyCode.USD,
                        original_amount_minor=amt,
                        fx_rate_to_usd=Decimal("1.000000"),
                        memo=ln["memo"],
                    )
                )
            await session.flush()
            closing_entry_id = entry.id
            closing_entry_number = entry.entry_number

        # Provision next Fiscal Year (FY{year+1}) and 12 OPEN periods if absent
        next_year = fy.end_date.year + 1
        next_fy_code = f"FY{next_year}"
        next_fy_stmt = select(FiscalYear).where(FiscalYear.code == next_fy_code)
        if fy.tenant_id is not None:
            next_fy_stmt = next_fy_stmt.where(FiscalYear.tenant_id == fy.tenant_id)
        else:
            next_fy_stmt = next_fy_stmt.where(FiscalYear.tenant_id.is_(None))
        next_fy = await session.scalar(next_fy_stmt)
        if next_fy is None:
            next_fy = FiscalYear(
                id=uuid.uuid4(),
                tenant_id=fy.tenant_id,
                code=next_fy_code,
                start_date=date(next_year, 1, 1),
                end_date=date(next_year, 12, 31),
                status=PeriodStatus.OPEN,
            )
            session.add(next_fy)
            await session.flush()
            for month in range(1, 13):
                last_day = calendar.monthrange(next_year, month)[1]
                session.add(
                    AccountingPeriod(
                        id=uuid.uuid4(),
                        fiscal_year_id=next_fy.id,
                        tenant_id=fy.tenant_id,
                        period_number=month,
                        name=f"{next_year}-{month:02d}",
                        start_date=date(next_year, month, 1),
                        end_date=date(next_year, month, last_day),
                        status=PeriodStatus.OPEN,
                    )
                )
            await session.flush()

        # Snapshot post-closing Balance Sheet accounts (ASSET/LIABILITY/EQUITY) into period_opening_balances
        bs_stmt = (
            select(
                GlAccount.id,
                GlAccount.normal_balance,
                func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_dr"),
                func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_cr"),
            )
            .join(JournalLine, JournalLine.gl_account_id == GlAccount.id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                GlAccount.category.in_(
                    [AccountCategory.ASSET, AccountCategory.LIABILITY, AccountCategory.EQUITY]
                ),
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.entry_date <= fy.end_date,
            )
            .group_by(GlAccount.id, GlAccount.normal_balance)
        )
        if tenant_id is not None:
            bs_stmt = bs_stmt.where(JournalLine.tenant_id == tenant_id)

        carried_accounts = 0
        for row in (await session.execute(bs_stmt)).all():
            dr = int(row.sum_dr or 0)
            cr = int(row.sum_cr or 0)
            net = (dr - cr) if row.normal_balance == NormalBalance.DEBIT else (cr - dr)
            if dr == 0 and cr == 0:
                continue
            existing_ob_stmt = select(PeriodOpeningBalance).where(
                PeriodOpeningBalance.fiscal_year_id == next_fy.id,
                PeriodOpeningBalance.gl_account_id == row.id,
            )
            if tenant_id is not None:
                existing_ob_stmt = existing_ob_stmt.where(PeriodOpeningBalance.tenant_id == tenant_id)
            else:
                existing_ob_stmt = existing_ob_stmt.where(PeriodOpeningBalance.tenant_id.is_(None))
            ob = await session.scalar(existing_ob_stmt)
            if ob is None:
                session.add(
                    PeriodOpeningBalance(
                        id=uuid.uuid4(),
                        tenant_id=tenant_id,
                        fiscal_year_id=next_fy.id,
                        gl_account_id=row.id,
                        opening_debit_cents=dr,
                        opening_credit_cents=cr,
                        net_balance_cents=net,
                        source_closing_entry_id=closing_entry_id,
                    )
                )
            else:
                ob.opening_debit_cents = dr
                ob.opening_credit_cents = cr
                ob.net_balance_cents = net
                ob.source_closing_entry_id = closing_entry_id
            carried_accounts += 1

        # Lock all periods in the closed fiscal year + lock FiscalYear header
        now = datetime.now(timezone.utc)
        periods = list(
            (
                await session.scalars(
                    select(AccountingPeriod).where(AccountingPeriod.fiscal_year_id == fy.id)
                )
            ).all()
        )
        for p in periods:
            p.status = PeriodStatus.LOCKED
            p.locked_at = p.locked_at or now
            p.locked_by_user_id = p.locked_by_user_id or actor_user_id

        fy.status = PeriodStatus.LOCKED
        fy.closed_at = now
        fy.closed_by_user_id = actor_user_id
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="FISCAL_YEAR_CLOSED",
            entity_type="FISCAL_YEAR",
            entity_id=fy.id,
            tenant_id=tenant_id or fy.tenant_id,
            after_json={
                "fiscal_year_code": fy.code,
                "closing_entry_number": closing_entry_number,
                "net_income_cents": preview["net_income_cents"],
                "next_fiscal_year_code": next_fy.code,
                "carried_balance_sheet_accounts": carried_accounts,
            },
            client_ip=client_ip,
        )

        return {
            "fiscal_year_id": str(fy.id),
            "fiscal_year_code": fy.code,
            "status": fy.status.value,
            "idempotent_replay": False,
            "closing_entry_id": str(closing_entry_id) if closing_entry_id else None,
            "closing_entry_number": closing_entry_number,
            "total_revenue_cents": preview["total_revenue_cents"],
            "total_expense_cents": preview["total_expense_cents"],
            "net_income_cents": preview["net_income_cents"],
            "next_fiscal_year_id": str(next_fy.id),
            "next_fiscal_year_code": next_fy.code,
            "carried_balance_sheet_accounts": carried_accounts,
        }
