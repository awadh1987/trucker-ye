"""Trucker OS (trucker-ye.online) — Wave 3 SoD-Compliant Recurring & Auto-Reversing Journals.

Enforces strict financial governance:
1. ZERO `skipApprovalCheck` bypass: every generated recurring journal enters `PENDING_APPROVAL`
   via `JournalApprovalService.create_draft_journal(..., auto_submit=True)`.
2. Template activation requires a distinct `TREASURY_ADMIN_ROLES` approver (`ck_rec_sched_sod_maker_neq_checker`).
3. Blocks `1010` Escrow Trust Cash and control accounts (`1100`, `2000`, `2100`) on recurring templates.
4. Preserves all 5 logistics analytical dimensions (`cost_center_id`, `corridor_code`, `truck_id`,
   `shipment_id`, `tender_ref`) and full `tenant_id` scoping.
"""

from __future__ import annotations

import calendar
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    ControlAccountPostingError,
    GL_ESCROW_TRUST_CASH,
    InvalidSettlementStateError,
    JournalLineInput,
    PeriodClosedError,
    UnbalancedJournalError,
)
from apps.api_python.journal_approval_service import (
    JournalApprovalService,
    JournalWorkflowStateError,
    SeparationOfDutiesError,
    record_audit_log,
)
from apps.api_python.models import (
    CurrencyCode,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
    RecurringJournalSchedule,
)

VALID_FREQUENCIES = frozenset({"DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL"})
RESTRICTED_RECURRING_ACCOUNTS = frozenset({GL_ESCROW_TRUST_CASH, "1100", "2000", "2100"})


def advance_recurring_date(current: date, frequency: str) -> date:
    """Advance next_run_date cleanly across calendar month/year boundaries."""
    freq = frequency.strip().upper()
    if freq == "DAILY":
        return current + timedelta(days=1)
    if freq == "WEEKLY":
        return current + timedelta(days=7)
    if freq in {"MONTHLY", "QUARTERLY"}:
        months = 1 if freq == "MONTHLY" else 3
        total_m = (current.month - 1) + months
        target_y = current.year + (total_m // 12)
        target_m = (total_m % 12) + 1
        last_day = calendar.monthrange(target_y, target_m)[1]
        return date(target_y, target_m, min(current.day, last_day))
    if freq == "ANNUAL":
        target_y = current.year + 1
        last_day = calendar.monthrange(target_y, current.month)[1]
        return date(target_y, current.month, min(current.day, last_day))
    raise ValueError(f"Unsupported recurring frequency '{frequency}'.")


def first_day_of_next_month(d: date) -> date:
    """Compute the 1st day of the period immediately following `d`."""
    if d.month == 12:
        return date(d.year + 1, 1, 1)
    return date(d.year, d.month + 1, 1)


def _serialize_schedule(sched: RecurringJournalSchedule) -> dict[str, Any]:
    return {
        "id": str(sched.id),
        "tenant_id": str(sched.tenant_id) if sched.tenant_id else None,
        "schedule_code": sched.schedule_code,
        "name_en": sched.name_en,
        "name_ar": sched.name_ar,
        "frequency": sched.frequency,
        "original_currency": sched.original_currency.value,
        "start_date": sched.start_date.isoformat(),
        "next_run_date": sched.next_run_date.isoformat(),
        "end_date": sched.end_date.isoformat() if sched.end_date else None,
        "last_run_at": sched.last_run_at.isoformat() if sched.last_run_at else None,
        "auto_reverse_next_period": bool(sched.auto_reverse_next_period),
        "total_debit_cents": int(sched.total_debit_cents),
        "status": sched.status,
        "lines": list(sched.lines_json or []),
        "created_by_user_id": str(sched.created_by_user_id) if sched.created_by_user_id else None,
        "approved_by_user_id": str(sched.approved_by_user_id) if sched.approved_by_user_id else None,
        "approved_at": sched.approved_at.isoformat() if sched.approved_at else None,
        "rejection_reason": sched.rejection_reason,
        "created_at": sched.created_at.isoformat() if sched.created_at else None,
    }


def _line_dict_to_input(raw: dict[str, Any], tenant_id: uuid.UUID | None) -> JournalLineInput:
    return JournalLineInput(
        account_code=str(raw["account_code"]).strip(),
        debit_cents=int(raw.get("debit_cents", 0)),
        credit_cents=int(raw.get("credit_cents", 0)),
        memo=raw.get("memo"),
        tenant_id=tenant_id,
        cost_center_id=uuid.UUID(raw["cost_center_id"]) if raw.get("cost_center_id") else None,
        corridor_code=str(raw["corridor_code"]).strip().upper() if raw.get("corridor_code") else None,
        truck_id=uuid.UUID(raw["truck_id"]) if raw.get("truck_id") else None,
        shipment_id=uuid.UUID(raw["shipment_id"]) if raw.get("shipment_id") else None,
        tender_ref=str(raw["tender_ref"]).strip() if raw.get("tender_ref") else None,
    )


class RecurringJournalService:
    """SoD-enforced recurring & auto-reversing journal template manager and runner."""

    @classmethod
    async def list_schedules(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
        status_filter: str | None = None,
    ) -> list[dict[str, Any]]:
        stmt = select(RecurringJournalSchedule).order_by(desc(RecurringJournalSchedule.created_at))
        if tenant_id is not None:
            stmt = stmt.where(RecurringJournalSchedule.tenant_id == tenant_id)
        if status_filter:
            stmt = stmt.where(RecurringJournalSchedule.status == status_filter.strip().upper())
        rows = list((await session.scalars(stmt)).all())
        return [_serialize_schedule(r) for r in rows]

    @classmethod
    async def create_schedule(
        cls,
        session: AsyncSession,
        *,
        name_en: str,
        name_ar: str,
        frequency: str,
        start_date: date,
        end_date: date | None,
        auto_reverse_next_period: bool,
        lines: list[JournalLineInput],
        original_currency: CurrencyCode = CurrencyCode.USD,
        tenant_id: uuid.UUID | None = None,
        created_by_user_id: uuid.UUID,
        actor_role: str,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        freq = frequency.strip().upper()
        if freq not in VALID_FREQUENCIES:
            raise ValueError(f"Invalid frequency '{frequency}'. Must be one of {sorted(VALID_FREQUENCIES)}.")
        if end_date is not None and end_date < start_date:
            raise ValueError("end_date must be on or after start_date.")
        if len(lines) < 2:
            raise UnbalancedJournalError("Recurring schedule requires at least 2 balanced journal lines.")

        total_dr = sum(ln.debit_cents for ln in lines)
        total_cr = sum(ln.credit_cents for ln in lines)
        if total_dr <= 0 or total_dr != total_cr:
            raise UnbalancedJournalError(
                f"Recurring template out of balance: debit={total_dr} != credit={total_cr}."
            )

        # Enforce approval policy cap
        policy = await JournalApprovalService.get_effective_policy(session, tenant_id=tenant_id)
        max_cap = policy.get("max_single_journal_cents")
        if max_cap is not None and total_dr > int(max_cap):
            raise JournalWorkflowStateError(
                f"Recurring schedule amount {total_dr} exceeds max_single_journal_cents ({max_cap})."
            )

        # Resolve GL accounts & enforce strict 1010 Escrow Trust + Control Account guardrails
        gl_accounts = await AccountingService._resolve_gl_accounts(
            session, {ln.account_code for ln in lines}
        )
        for ln in lines:
            acct: GlAccount = gl_accounts[ln.account_code]
            if acct.account_code == GL_ESCROW_TRUST_CASH:
                raise ControlAccountPostingError(
                    "Escrow Trust Cash (1010) cannot be used in recurring journal templates; "
                    "use dedicated escrow funding/settlement workflows."
                )
            if acct.account_code in RESTRICTED_RECURRING_ACCOUNTS or bool(acct.is_control_account):
                raise ControlAccountPostingError(
                    f"Control account '{acct.account_code}' ({acct.name_en}) cannot be posted via recurring templates."
                )

        serialized_lines = [
            {
                "account_code": ln.account_code,
                "debit_cents": int(ln.debit_cents),
                "credit_cents": int(ln.credit_cents),
                "memo": ln.memo,
                "cost_center_id": str(ln.cost_center_id) if ln.cost_center_id else None,
                "corridor_code": ln.corridor_code.strip().upper() if ln.corridor_code else None,
                "truck_id": str(ln.truck_id) if ln.truck_id else None,
                "shipment_id": str(ln.shipment_id) if ln.shipment_id else None,
                "tender_ref": ln.tender_ref.strip() if ln.tender_ref else None,
            }
            for ln in lines
        ]

        schedule_code = f"REC-{start_date.year}-{uuid.uuid4().hex[:6].upper()}"
        sched = RecurringJournalSchedule(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            schedule_code=schedule_code,
            name_en=name_en.strip(),
            name_ar=name_ar.strip(),
            frequency=freq,
            original_currency=original_currency,
            start_date=start_date,
            next_run_date=start_date,
            end_date=end_date,
            auto_reverse_next_period=bool(auto_reverse_next_period),
            lines_json=serialized_lines,
            total_debit_cents=total_dr,
            status="PENDING_APPROVAL",
            created_by_user_id=created_by_user_id,
        )
        session.add(sched)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=created_by_user_id,
            actor_role=actor_role,
            action="RECURRING_SCHEDULE_CREATED",
            entity_type="RECURRING_JOURNAL_SCHEDULE",
            entity_id=sched.id,
            tenant_id=tenant_id,
            after_json={
                "schedule_code": sched.schedule_code,
                "frequency": sched.frequency,
                "total_debit_cents": sched.total_debit_cents,
                "status": sched.status,
            },
            client_ip=client_ip,
        )
        return _serialize_schedule(sched)

    @classmethod
    async def approve_and_activate_schedule(
        cls,
        session: AsyncSession,
        *,
        schedule_id: uuid.UUID,
        approver_user_id: uuid.UUID,
        approver_role: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        sched = await session.scalar(
            select(RecurringJournalSchedule)
            .where(RecurringJournalSchedule.id == schedule_id)
            .with_for_update()
        )
        if sched is None:
            raise InvalidSettlementStateError(f"Recurring schedule {schedule_id} not found.")
        if tenant_id is not None and sched.tenant_id is not None and sched.tenant_id != tenant_id:
            raise PermissionError("Forbidden: Cross-tenant recurring schedule approval blocked.")
        if sched.status not in {"DRAFT", "PENDING_APPROVAL"}:
            raise JournalWorkflowStateError(
                f"Only DRAFT or PENDING_APPROVAL schedules can be activated (current: {sched.status})."
            )
        if sched.created_by_user_id is not None and sched.created_by_user_id == approver_user_id:
            raise SeparationOfDutiesError(
                "Separation of Duties violation: the maker who created this recurring schedule cannot approve it."
            )

        prev_status = sched.status
        sched.status = "ACTIVE"
        sched.approved_by_user_id = approver_user_id
        sched.approved_at = datetime.now(timezone.utc)
        sched.rejection_reason = None
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=approver_user_id,
            actor_role=approver_role,
            action="RECURRING_SCHEDULE_APPROVED",
            entity_type="RECURRING_JOURNAL_SCHEDULE",
            entity_id=sched.id,
            tenant_id=sched.tenant_id,
            before_json={"status": prev_status},
            after_json={"status": "ACTIVE", "approved_by_user_id": str(approver_user_id)},
            client_ip=client_ip,
        )
        return _serialize_schedule(sched)

    @classmethod
    async def set_schedule_status(
        cls,
        session: AsyncSession,
        *,
        schedule_id: uuid.UUID,
        target_status: str,
        actor_user_id: uuid.UUID,
        actor_role: str,
        tenant_id: uuid.UUID | None = None,
        reason: str | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        target = target_status.strip().upper()
        if target not in {"ACTIVE", "PAUSED", "COMPLETED", "REJECTED"}:
            raise ValueError("target_status must be ACTIVE, PAUSED, COMPLETED, or REJECTED.")
        sched = await session.scalar(
            select(RecurringJournalSchedule)
            .where(RecurringJournalSchedule.id == schedule_id)
            .with_for_update()
        )
        if sched is None:
            raise InvalidSettlementStateError(f"Recurring schedule {schedule_id} not found.")
        if tenant_id is not None and sched.tenant_id is not None and sched.tenant_id != tenant_id:
            raise PermissionError("Forbidden: Cross-tenant recurring schedule update blocked.")
        if target == "ACTIVE" and sched.approved_by_user_id is None:
            raise JournalWorkflowStateError(
                "Cannot resume unapproved schedule to ACTIVE; use /approve with a distinct checker."
            )

        prev_status = sched.status
        sched.status = target
        if target == "REJECTED" and reason:
            sched.rejection_reason = reason.strip()[:320]
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action=f"RECURRING_SCHEDULE_{target}",
            entity_type="RECURRING_JOURNAL_SCHEDULE",
            entity_id=sched.id,
            tenant_id=sched.tenant_id,
            before_json={"status": prev_status},
            after_json={"status": target, "reason": sched.rejection_reason},
            client_ip=client_ip,
        )
        return _serialize_schedule(sched)

    @classmethod
    async def run_due_batch(
        cls,
        session: AsyncSession,
        *,
        as_of_date: date | None = None,
        tenant_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Execute due ACTIVE schedules & due auto-reversals WITHOUT bypassing Maker-Checker SoD."""
        target_date = as_of_date or datetime.now(timezone.utc).date()

        stmt = (
            select(RecurringJournalSchedule)
            .where(
                RecurringJournalSchedule.status == "ACTIVE",
                RecurringJournalSchedule.next_run_date <= target_date,
            )
            .order_by(RecurringJournalSchedule.next_run_date.asc())
        )
        if tenant_id is not None:
            stmt = stmt.where(RecurringJournalSchedule.tenant_id == tenant_id)

        schedules = list((await session.scalars(stmt)).all())
        generated: list[dict[str, Any]] = []
        skipped: list[dict[str, Any]] = []

        for sched in schedules:
            if sched.end_date is not None and sched.next_run_date > sched.end_date:
                sched.status = "COMPLETED"
                skipped.append({"schedule_code": sched.schedule_code, "reason": "PAST_END_DATE"})
                continue

            run_day = sched.next_run_date
            idemp_key = f"rec:{sched.id}:{run_day.isoformat()}"
            already = await session.scalar(
                select(JournalEntry).where(JournalEntry.idempotency_key == idemp_key)
            )
            if already is not None:
                skipped.append({"schedule_code": sched.schedule_code, "reason": "ALREADY_GENERATED"})
                continue

            line_inputs = [_line_dict_to_input(raw, sched.tenant_id) for raw in (sched.lines_json or [])]
            try:
                # Strictly route through JournalApprovalService (PENDING_APPROVAL) — NO skipApprovalCheck!
                queued = await JournalApprovalService.create_draft_journal(
                    session,
                    idempotency_key=idemp_key,
                    reference_type="RECURRING_JOURNAL",
                    reference_id=sched.id,
                    description_en=f"Recurring ({sched.schedule_code}): {sched.name_en} — {run_day.isoformat()}",
                    description_ar=f"قيد دوري ({sched.schedule_code}): {sched.name_ar} — {run_day.isoformat()}",
                    lines=line_inputs,
                    original_currency=sched.original_currency,
                    entry_date=run_day,
                    tenant_id=sched.tenant_id,
                    created_by_user_id=actor_user_id,
                    actor_role=actor_role,
                    client_ip=client_ip,
                    auto_submit=True,
                    auto_reverse_next_period=bool(sched.auto_reverse_next_period),
                    recurring_schedule_id=sched.id,
                )
            except PeriodClosedError as exc:
                skipped.append({"schedule_code": sched.schedule_code, "reason": f"PERIOD_CLOSED: {exc}"})
                continue

            next_date = advance_recurring_date(run_day, sched.frequency)
            sched.last_run_at = datetime.now(timezone.utc)
            sched.next_run_date = next_date
            if sched.end_date is not None and next_date > sched.end_date:
                sched.status = "COMPLETED"

            generated.append(
                {
                    "schedule_id": str(sched.id),
                    "schedule_code": sched.schedule_code,
                    "journal_entry_id": queued["id"],
                    "entry_number": queued["entry_number"],
                    "status": queued["status"],
                    "entry_date": run_day.isoformat(),
                }
            )

        # 2. Due Auto-Reversals for POSTED entries flagged with auto_reverse_next_period=True
        auto_reversals: list[dict[str, Any]] = []
        rev_stmt = (
            select(JournalEntry)
            .where(
                JournalEntry.status == JournalStatus.POSTED,
                JournalEntry.auto_reverse_next_period.is_(True),
                JournalEntry.auto_reversed_by_entry_id.is_(None),
            )
            .order_by(JournalEntry.entry_date.asc())
        )
        if tenant_id is not None:
            subq = (
                select(JournalLine.journal_entry_id)
                .where(JournalLine.tenant_id == tenant_id)
                .distinct()
            )
            rev_stmt = rev_stmt.where(JournalEntry.id.in_(subq))

        candidates = list((await session.scalars(rev_stmt)).all())
        for orig in candidates:
            rev_date = first_day_of_next_month(orig.entry_date)
            if rev_date > target_date:
                continue

            rev_idemp = f"autorev:{orig.id}"
            existing_rev = await session.scalar(
                select(JournalEntry).where(JournalEntry.idempotency_key == rev_idemp)
            )
            if existing_rev is not None:
                orig.auto_reversed_by_entry_id = existing_rev.id
                continue

            orig_rows = (
                await session.execute(
                    select(JournalLine, GlAccount)
                    .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
                    .where(JournalLine.journal_entry_id == orig.id)
                )
            ).all()
            if not orig_rows:
                continue

            orig_tenant = next((ln.tenant_id for ln, _ in orig_rows if ln.tenant_id is not None), tenant_id)
            mirror_lines = [
                JournalLineInput(
                    account_code=gl.account_code,
                    debit_cents=int(ln.credit_cents),
                    credit_cents=int(ln.debit_cents),
                    memo=f"Auto-reversal of {orig.entry_number}",
                    tenant_id=ln.tenant_id or orig_tenant,
                    cost_center_id=ln.cost_center_id,
                    corridor_code=ln.corridor_code,
                    truck_id=ln.truck_id,
                    shipment_id=ln.shipment_id,
                    tender_ref=ln.tender_ref,
                )
                for ln, gl in orig_rows
            ]

            try:
                rev_queued = await JournalApprovalService.create_draft_journal(
                    session,
                    idempotency_key=rev_idemp,
                    reference_type="AUTO_REVERSAL",
                    reference_id=orig.id,
                    description_en=f"Auto-Reversal of {orig.entry_number} ({orig.description_en})",
                    description_ar=f"قيد عكسي تلقائي لـ {orig.entry_number} ({orig.description_ar})",
                    lines=mirror_lines,
                    original_currency=orig_rows[0][0].original_currency,
                    entry_date=rev_date,
                    tenant_id=orig_tenant,
                    created_by_user_id=actor_user_id,
                    actor_role=actor_role,
                    client_ip=client_ip,
                    auto_submit=True,
                    auto_reverse_next_period=False,
                    recurring_schedule_id=orig.recurring_schedule_id,
                )
            except PeriodClosedError as exc:
                skipped.append({"entry_number": orig.entry_number, "reason": f"AUTO_REV_PERIOD_CLOSED: {exc}"})
                continue

            orig.auto_reversed_by_entry_id = uuid.UUID(rev_queued["id"])
            auto_reversals.append(
                {
                    "original_entry_id": str(orig.id),
                    "original_entry_number": orig.entry_number,
                    "reversal_entry_id": rev_queued["id"],
                    "reversal_entry_number": rev_queued["entry_number"],
                    "status": rev_queued["status"],
                    "reversal_date": rev_date.isoformat(),
                }
            )

        await session.flush()
        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="RECURRING_BATCH_EXECUTED",
            entity_type="RECURRING_JOURNAL_SCHEDULE",
            entity_id=str(tenant_id or "PLATFORM"),
            tenant_id=tenant_id,
            after_json={
                "as_of_date": target_date.isoformat(),
                "generated_count": len(generated),
                "auto_reversals_count": len(auto_reversals),
                "skipped_count": len(skipped),
            },
            client_ip=client_ip,
        )
        return {
            "as_of_date": target_date.isoformat(),
            "generated": generated,
            "auto_reversals": auto_reversals,
            "skipped": skipped,
        }
