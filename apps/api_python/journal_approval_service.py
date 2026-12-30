"""Trucker OS (trucker-ye.online) — Phase 3 Maker-Checker SoD & Persistent Audit Trail Service.

Implements:
- Draft -> Pending Approval -> Posted / Rejected journal workflow
- Hard Separation of Duties (SoD): approver (checker) must differ from creator (maker)
- Per-tenant / global AccountingApprovalPolicy governance
- Append-only PostgreSQL accounting_audit_logs writer & query API
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    AccountingService,
    InvalidSettlementStateError,
    JournalLineInput,
    PeriodClosedError,
    UnbalancedJournalError,
)
from apps.api_python.currency_and_accounting_v2 import MultiCurrencyFxService, usd_cents_to_local_minor
from apps.api_python.models import (
    AccountingApprovalPolicy,
    AccountingAuditLog,
    AccountingPeriod,
    CurrencyCode,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalSequence,
    JournalStatus,
    PeriodStatus,
)


class SeparationOfDutiesError(PermissionError):
    """Raised when the same user attempts to both create (make) and approve (check) an entry."""


class JournalWorkflowStateError(ValueError):
    """Raised when a journal transition violates Draft/Pending/Posted/Rejected state rules."""


class JournalTenantScopeError(PermissionError):
    """Raised when a caller attempts to mutate a journal entry belonging to another tenant."""


async def record_audit_log(
    session: AsyncSession,
    *,
    actor_user_id: uuid.UUID | None,
    actor_role: str,
    action: str,
    entity_type: str,
    entity_id: str | uuid.UUID,
    tenant_id: uuid.UUID | None = None,
    before_json: dict[str, Any] | None = None,
    after_json: dict[str, Any] | None = None,
    client_ip: str = "127.0.0.1",
) -> AccountingAuditLog:
    """Append an immutable accounting governance audit record."""
    row = AccountingAuditLog(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        actor_role=(actor_role or "SYSTEM").strip().upper(),
        action=action.strip().upper(),
        entity_type=entity_type.strip().upper(),
        entity_id=str(entity_id),
        before_json=before_json,
        after_json=after_json,
        client_ip=(client_ip or "127.0.0.1")[:64],
        created_at=datetime.now(timezone.utc),
    )
    session.add(row)
    await session.flush()
    return row


async def next_gapless_journal_number(
    session: AsyncSession,
    *,
    tenant_id: uuid.UUID | None,
    entry_date: date,
    prefix: str = "JE",
) -> str:
    """Allocate a gapless per-tenant / per-fiscal-year journal sequence number (e.g. JE-2026-000001)."""
    fy_code = f"FY{entry_date.year}"
    stmt = select(JournalSequence).where(
        JournalSequence.fiscal_year_code == fy_code,
        JournalSequence.prefix == prefix,
    )
    if tenant_id is not None:
        stmt = stmt.where(JournalSequence.tenant_id == tenant_id)
    else:
        stmt = stmt.where(JournalSequence.tenant_id.is_(None))

    seq = await session.scalar(stmt.with_for_update())
    if seq is None:
        seq = JournalSequence(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            fiscal_year_code=fy_code,
            prefix=prefix,
            last_number=0,
        )
        session.add(seq)
        await session.flush()

    seq.last_number += 1
    await session.flush()
    return f"{prefix}-{entry_date.year}-{seq.last_number:06d}"


class JournalApprovalService:
    """Maker-Checker journal approval engine with strict SoD enforcement."""

    @staticmethod
    async def get_effective_policy(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        policy: AccountingApprovalPolicy | None = None
        if tenant_id is not None:
            policy = await session.scalar(
                select(AccountingApprovalPolicy).where(AccountingApprovalPolicy.tenant_id == tenant_id)
            )
        if policy is None:
            policy = await session.scalar(
                select(AccountingApprovalPolicy).where(AccountingApprovalPolicy.tenant_id.is_(None))
            )
        if policy is None:
            return {
                "id": None,
                "tenant_id": str(tenant_id) if tenant_id else None,
                "manual_journal_threshold_cents": 0,
                "reversal_requires_approval": True,
                "period_close_requires_dual_control": True,
                "max_single_journal_cents": None,
            }
        return {
            "id": str(policy.id),
            "tenant_id": str(policy.tenant_id) if policy.tenant_id else None,
            "manual_journal_threshold_cents": int(policy.manual_journal_threshold_cents),
            "reversal_requires_approval": bool(policy.reversal_requires_approval),
            "period_close_requires_dual_control": bool(policy.period_close_requires_dual_control),
            "max_single_journal_cents": int(policy.max_single_journal_cents)
            if policy.max_single_journal_cents is not None
            else None,
        }

    @classmethod
    async def upsert_policy(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        manual_journal_threshold_cents: int,
        reversal_requires_approval: bool,
        period_close_requires_dual_control: bool,
        max_single_journal_cents: int | None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        if manual_journal_threshold_cents < 0:
            raise ValueError("manual_journal_threshold_cents must be >= 0.")
        if max_single_journal_cents is not None and max_single_journal_cents <= 0:
            raise ValueError("max_single_journal_cents must be > 0 when set.")

        before = await cls.get_effective_policy(session, tenant_id=tenant_id)
        stmt = select(AccountingApprovalPolicy)
        if tenant_id is not None:
            stmt = stmt.where(AccountingApprovalPolicy.tenant_id == tenant_id)
        else:
            stmt = stmt.where(AccountingApprovalPolicy.tenant_id.is_(None))
        policy = await session.scalar(stmt)

        if policy is None:
            policy = AccountingApprovalPolicy(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                manual_journal_threshold_cents=manual_journal_threshold_cents,
                reversal_requires_approval=reversal_requires_approval,
                period_close_requires_dual_control=period_close_requires_dual_control,
                max_single_journal_cents=max_single_journal_cents,
                updated_by_user_id=actor_user_id,
            )
            session.add(policy)
        else:
            policy.manual_journal_threshold_cents = manual_journal_threshold_cents
            policy.reversal_requires_approval = reversal_requires_approval
            policy.period_close_requires_dual_control = period_close_requires_dual_control
            policy.max_single_journal_cents = max_single_journal_cents
            policy.updated_by_user_id = actor_user_id

        await session.flush()
        after = await cls.get_effective_policy(session, tenant_id=tenant_id)
        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="APPROVAL_POLICY_UPDATED",
            entity_type="ACCOUNTING_APPROVAL_POLICY",
            entity_id=policy.id,
            tenant_id=tenant_id,
            before_json=before,
            after_json=after,
            client_ip=client_ip,
        )
        return after

    @classmethod
    async def create_draft_journal(
        cls,
        session: AsyncSession,
        *,
        idempotency_key: str,
        reference_type: str,
        reference_id: uuid.UUID,
        description_en: str,
        description_ar: str,
        lines: list[JournalLineInput],
        original_currency: CurrencyCode = CurrencyCode.USD,
        entry_date: date | None = None,
        tenant_id: uuid.UUID | None = None,
        created_by_user_id: uuid.UUID,
        actor_role: str,
        client_ip: str = "127.0.0.1",
        auto_submit: bool = False,
        auto_reverse_next_period: bool = False,
        recurring_schedule_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Create a balanced DRAFT (or immediately submitted PENDING_APPROVAL) journal entry."""
        existing = await session.scalar(
            select(JournalEntry).where(JournalEntry.idempotency_key == idempotency_key)
        )
        if existing is not None:
            return await cls.serialize_workflow_entry(session, existing)

        if len(lines) < 2:
            raise UnbalancedJournalError("A double-entry journal requires at least two balanced lines.")

        total_debit_cents = sum(ln.debit_cents for ln in lines)
        total_credit_cents = sum(ln.credit_cents for ln in lines)
        if total_debit_cents <= 0 or total_debit_cents != total_credit_cents:
            raise UnbalancedJournalError(
                f"Journal entry out of balance: debit={total_debit_cents} != credit={total_credit_cents}."
            )

        effective_date = entry_date or datetime.now(timezone.utc).date()
        effective_tenant_id = tenant_id or next(
            (ln.tenant_id for ln in lines if ln.tenant_id is not None), None
        )
        policy = await cls.get_effective_policy(session, tenant_id=effective_tenant_id)
        max_cap = policy.get("max_single_journal_cents")
        if max_cap is not None and total_debit_cents > int(max_cap):
            raise JournalWorkflowStateError(
                f"Journal amount {total_debit_cents} exceeds max_single_journal_cents policy limit ({max_cap})."
            )

        open_period = await AccountingService._resolve_open_accounting_period(
            session, effective_date, effective_tenant_id
        )
        gl_accounts = await AccountingService._resolve_gl_accounts(
            session, {ln.account_code for ln in lines}
        )
        fx_snapshot = await MultiCurrencyFxService.get_latest_rate_snapshot(session, original_currency)
        fx_rate = fx_snapshot.rate_per_usd

        now = datetime.now(timezone.utc)
        initial_status = JournalStatus.PENDING_APPROVAL if auto_submit else JournalStatus.DRAFT
        draft_number = f"DFT-{effective_date.year}-{uuid.uuid4().hex[:8].upper()}"

        entry = JournalEntry(
            id=uuid.uuid4(),
            entry_number=draft_number,
            idempotency_key=idempotency_key,
            reference_type=reference_type.strip().upper(),
            reference_id=reference_id,
            accounting_period_id=open_period.id if open_period else None,
            entry_date=effective_date,
            description_en=description_en.strip(),
            description_ar=description_ar.strip(),
            status=initial_status,
            total_debit_cents=total_debit_cents,
            total_credit_cents=total_credit_cents,
            created_by_user_id=created_by_user_id,
            requires_approval=True,
            submitted_by_user_id=created_by_user_id if auto_submit else None,
            submitted_at=now if auto_submit else None,
            auto_reverse_next_period=auto_reverse_next_period,
            recurring_schedule_id=recurring_schedule_id,
            posted_at=now,
        )
        session.add(entry)
        await session.flush()

        for ln in lines:
            acct = gl_accounts[ln.account_code]
            usd_cents = ln.debit_cents if ln.debit_cents > 0 else ln.credit_cents
            local_minor = usd_cents_to_local_minor(usd_cents, original_currency, fx_rate)
            session.add(
                JournalLine(
                    id=uuid.uuid4(),
                    journal_entry_id=entry.id,
                    gl_account_id=acct.id,
                    tenant_id=ln.tenant_id or effective_tenant_id,
                    debit_cents=ln.debit_cents,
                    credit_cents=ln.credit_cents,
                    original_currency=original_currency,
                    original_amount_minor=local_minor,
                    fx_rate_to_usd=fx_rate,
                    memo=ln.memo,
                    cost_center_id=ln.cost_center_id,
                    corridor_code=ln.corridor_code.strip().upper() if ln.corridor_code else None,
                    truck_id=ln.truck_id,
                    shipment_id=ln.shipment_id,
                    tender_ref=ln.tender_ref.strip() if ln.tender_ref else None,
                )
            )
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=created_by_user_id,
            actor_role=actor_role,
            action="JOURNAL_SUBMITTED" if auto_submit else "JOURNAL_DRAFT_CREATED",
            entity_type="JOURNAL_ENTRY",
            entity_id=entry.id,
            tenant_id=effective_tenant_id,
            after_json={
                "entry_number": entry.entry_number,
                "status": entry.status.value,
                "total_debit_cents": entry.total_debit_cents,
                "entry_date": entry.entry_date.isoformat(),
            },
            client_ip=client_ip,
        )
        return await cls.serialize_workflow_entry(session, entry)

    @classmethod
    async def _assert_journal_tenant_access(
        cls,
        session: AsyncSession,
        journal_entry_id: uuid.UUID,
        tenant_id: uuid.UUID | None,
    ) -> None:
        """Enforce tenant ownership on journal approval state mutations."""
        if tenant_id is None:
            return
        line_tids = set(
            (
                await session.scalars(
                    select(JournalLine.tenant_id).where(
                        JournalLine.journal_entry_id == journal_entry_id
                    )
                )
            ).all()
        )
        non_null_tids = {t for t in line_tids if t is not None}
        if non_null_tids and tenant_id not in non_null_tids:
            raise JournalTenantScopeError(
                "Forbidden: Cross-tenant journal mutation blocked."
            )
        if len(non_null_tids) > 1 and any(t != tenant_id for t in non_null_tids):
            raise JournalTenantScopeError(
                "Forbidden: Journal entry contains lines belonging to another tenant."
            )

    @classmethod
    async def submit_journal(
        cls,
        session: AsyncSession,
        *,
        journal_entry_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        actor_role: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        entry = await session.scalar(
            select(JournalEntry).where(JournalEntry.id == journal_entry_id).with_for_update()
        )
        if entry is None:
            raise InvalidSettlementStateError(f"Journal entry {journal_entry_id} not found.")
        await cls._assert_journal_tenant_access(session, entry.id, tenant_id)
        if entry.status not in {JournalStatus.DRAFT, JournalStatus.REJECTED}:
            raise JournalWorkflowStateError(
                f"Only DRAFT or REJECTED journals can be submitted (current status: {entry.status.value})."
            )

        await AccountingService._resolve_open_accounting_period(session, entry.entry_date, tenant_id)
        prev_status = entry.status.value
        entry.status = JournalStatus.PENDING_APPROVAL
        entry.requires_approval = True
        entry.submitted_by_user_id = actor_user_id
        entry.submitted_at = datetime.now(timezone.utc)
        entry.rejection_reason = None
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="JOURNAL_SUBMITTED",
            entity_type="JOURNAL_ENTRY",
            entity_id=entry.id,
            tenant_id=tenant_id,
            before_json={"status": prev_status},
            after_json={"status": entry.status.value, "entry_number": entry.entry_number},
            client_ip=client_ip,
        )
        return await cls.serialize_workflow_entry(session, entry)

    @classmethod
    async def approve_and_post_journal(
        cls,
        session: AsyncSession,
        *,
        journal_entry_id: uuid.UUID,
        approver_user_id: uuid.UUID,
        approver_role: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Approve a PENDING_APPROVAL journal with hard Maker != Checker SoD and post to GL."""
        entry = await session.scalar(
            select(JournalEntry).where(JournalEntry.id == journal_entry_id).with_for_update()
        )
        if entry is None:
            raise InvalidSettlementStateError(f"Journal entry {journal_entry_id} not found.")
        await cls._assert_journal_tenant_access(session, entry.id, tenant_id)
        if entry.status != JournalStatus.PENDING_APPROVAL:
            raise JournalWorkflowStateError(
                f"Only PENDING_APPROVAL journals can be approved (current status: {entry.status.value})."
            )

        # Hard Maker-Checker Separation of Duties (SoD)
        if entry.created_by_user_id is not None and entry.created_by_user_id == approver_user_id:
            raise SeparationOfDutiesError(
                "Separation of Duties violation: the maker who created this journal cannot approve it."
            )
        if entry.submitted_by_user_id is not None and entry.submitted_by_user_id == approver_user_id:
            raise SeparationOfDutiesError(
                "Separation of Duties violation: the submitter of this journal cannot approve it."
            )

        open_period = await AccountingService._resolve_open_accounting_period(
            session, entry.entry_date, tenant_id
        )
        now = datetime.now(timezone.utc)
        prev_number = entry.entry_number
        seq_number = await next_gapless_journal_number(
            session, tenant_id=tenant_id, entry_date=entry.entry_date, prefix="JE"
        )

        entry.entry_number = seq_number
        entry.status = JournalStatus.POSTED
        entry.accounting_period_id = open_period.id if open_period else entry.accounting_period_id
        entry.approved_by_user_id = approver_user_id
        entry.approved_at = now
        entry.posted_at = now
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=approver_user_id,
            actor_role=approver_role,
            action="JOURNAL_APPROVED_AND_POSTED",
            entity_type="JOURNAL_ENTRY",
            entity_id=entry.id,
            tenant_id=tenant_id,
            before_json={"status": "PENDING_APPROVAL", "entry_number": prev_number},
            after_json={
                "status": "POSTED",
                "entry_number": entry.entry_number,
                "approved_by_user_id": str(approver_user_id),
                "total_debit_cents": entry.total_debit_cents,
            },
            client_ip=client_ip,
        )
        return await cls.serialize_workflow_entry(session, entry)

    @classmethod
    async def reject_journal(
        cls,
        session: AsyncSession,
        *,
        journal_entry_id: uuid.UUID,
        reviewer_user_id: uuid.UUID,
        reviewer_role: str,
        reason: str,
        tenant_id: uuid.UUID | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        clean_reason = (reason or "").strip()
        if len(clean_reason) < 3:
            raise ValueError("A rejection reason of at least 3 characters is required.")

        entry = await session.scalar(
            select(JournalEntry).where(JournalEntry.id == journal_entry_id).with_for_update()
        )
        if entry is None:
            raise InvalidSettlementStateError(f"Journal entry {journal_entry_id} not found.")
        await cls._assert_journal_tenant_access(session, entry.id, tenant_id)
        if entry.status != JournalStatus.PENDING_APPROVAL:
            raise JournalWorkflowStateError(
                f"Only PENDING_APPROVAL journals can be rejected (current status: {entry.status.value})."
            )

        now = datetime.now(timezone.utc)
        entry.status = JournalStatus.REJECTED
        entry.rejected_by_user_id = reviewer_user_id
        entry.rejected_at = now
        entry.rejection_reason = clean_reason[:320]
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=reviewer_user_id,
            actor_role=reviewer_role,
            action="JOURNAL_REJECTED",
            entity_type="JOURNAL_ENTRY",
            entity_id=entry.id,
            tenant_id=tenant_id,
            before_json={"status": "PENDING_APPROVAL"},
            after_json={"status": "REJECTED", "rejection_reason": entry.rejection_reason},
            client_ip=client_ip,
        )
        return await cls.serialize_workflow_entry(session, entry)

    @classmethod
    async def list_pending_approvals(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        stmt = (
            select(JournalEntry)
            .where(JournalEntry.status == JournalStatus.PENDING_APPROVAL)
            .order_by(desc(JournalEntry.submitted_at), desc(JournalEntry.posted_at))
            .limit(max(1, min(200, limit)))
        )
        if tenant_id is not None:
            subq = (
                select(JournalLine.journal_entry_id)
                .where(JournalLine.tenant_id == tenant_id)
                .distinct()
            )
            stmt = stmt.where(JournalEntry.id.in_(subq))

        entries = list((await session.scalars(stmt)).all())
        return [await cls.serialize_workflow_entry(session, e) for e in entries]

    @staticmethod
    async def serialize_workflow_entry(
        session: AsyncSession,
        entry: JournalEntry,
    ) -> dict[str, Any]:
        rows = (
            await session.execute(
                select(JournalLine, GlAccount)
                .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
                .where(JournalLine.journal_entry_id == entry.id)
            )
        ).all()
        return {
            "id": str(entry.id),
            "entry_number": entry.entry_number,
            "idempotency_key": entry.idempotency_key,
            "reference_type": entry.reference_type,
            "reference_id": str(entry.reference_id),
            "accounting_period_id": str(entry.accounting_period_id) if entry.accounting_period_id else None,
            "entry_date": entry.entry_date.isoformat(),
            "description_en": entry.description_en,
            "description_ar": entry.description_ar,
            "status": entry.status.value,
            "total_debit_cents": int(entry.total_debit_cents),
            "total_credit_cents": int(entry.total_credit_cents),
            "requires_approval": bool(entry.requires_approval),
            "created_by_user_id": str(entry.created_by_user_id) if entry.created_by_user_id else None,
            "submitted_by_user_id": str(entry.submitted_by_user_id) if entry.submitted_by_user_id else None,
            "submitted_at": entry.submitted_at.isoformat() if entry.submitted_at else None,
            "approved_by_user_id": str(entry.approved_by_user_id) if entry.approved_by_user_id else None,
            "approved_at": entry.approved_at.isoformat() if entry.approved_at else None,
            "rejected_by_user_id": str(entry.rejected_by_user_id) if entry.rejected_by_user_id else None,
            "rejected_at": entry.rejected_at.isoformat() if entry.rejected_at else None,
            "rejection_reason": entry.rejection_reason,
            "reversed_by_entry_id": str(entry.reversed_by_entry_id) if entry.reversed_by_entry_id else None,
            "auto_reverse_next_period": bool(entry.auto_reverse_next_period),
            "recurring_schedule_id": str(entry.recurring_schedule_id) if entry.recurring_schedule_id else None,
            "auto_reversed_by_entry_id": str(entry.auto_reversed_by_entry_id) if entry.auto_reversed_by_entry_id else None,
            "posted_at": entry.posted_at.isoformat(),
            "lines": [
                {
                    "id": str(ln.id),
                    "account_code": acct.account_code,
                    "account_name_en": acct.name_en,
                    "account_name_ar": acct.name_ar,
                    "category": acct.category.value,
                    "debit_cents": int(ln.debit_cents),
                    "credit_cents": int(ln.credit_cents),
                    "original_currency": ln.original_currency.value,
                    "original_amount_minor": int(ln.original_amount_minor),
                    "fx_rate_to_usd": str(ln.fx_rate_to_usd),
                    "memo": ln.memo,
                    "cost_center_id": str(ln.cost_center_id) if ln.cost_center_id else None,
                    "corridor_code": ln.corridor_code,
                    "truck_id": str(ln.truck_id) if ln.truck_id else None,
                    "shipment_id": str(ln.shipment_id) if ln.shipment_id else None,
                    "tender_ref": ln.tender_ref,
                }
                for ln, acct in rows
            ],
        }

    @staticmethod
    async def list_audit_logs(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        entity_type: str | None = None,
        action: str | None = None,
        from_date: date | None = None,
        to_date: date | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        stmt = select(AccountingAuditLog)
        if tenant_id is not None:
            stmt = stmt.where(AccountingAuditLog.tenant_id == tenant_id)
        if actor_user_id is not None:
            stmt = stmt.where(AccountingAuditLog.actor_user_id == actor_user_id)
        if entity_type:
            stmt = stmt.where(AccountingAuditLog.entity_type == entity_type.strip().upper())
        if action:
            stmt = stmt.where(AccountingAuditLog.action == action.strip().upper())
        if from_date is not None:
            stmt = stmt.where(
                AccountingAuditLog.created_at
                >= datetime(from_date.year, from_date.month, from_date.day, tzinfo=timezone.utc)
            )
        if to_date is not None:
            stmt = stmt.where(
                AccountingAuditLog.created_at
                <= datetime(to_date.year, to_date.month, to_date.day, 23, 59, 59, tzinfo=timezone.utc)
            )

        rows = list(
            (
                await session.scalars(
                    stmt.order_by(desc(AccountingAuditLog.created_at))
                    .offset(max(0, offset))
                    .limit(max(1, min(200, limit)))
                )
            ).all()
        )
        return {
            "count": len(rows),
            "limit": limit,
            "offset": offset,
            "items": [
                {
                    "id": str(r.id),
                    "tenant_id": str(r.tenant_id) if r.tenant_id else None,
                    "actor_user_id": str(r.actor_user_id) if r.actor_user_id else None,
                    "actor_role": r.actor_role,
                    "action": r.action,
                    "entity_type": r.entity_type,
                    "entity_id": r.entity_id,
                    "before_json": r.before_json,
                    "after_json": r.after_json,
                    "client_ip": r.client_ip,
                    "created_at": r.created_at.isoformat(),
                }
                for r in rows
            ],
        }
