"""Trucker OS (trucker-ye.online) — Phase 3 Accounting FastAPI Router.

Exposes strictly authenticated, tenant-scoped endpoints for:
- Period-End & Year-End Close Automation (`/api/v2/accounting/close/*`)
- Full Financial Statements, Account Ledger Drill-Down & CSV Export (`/api/v2/accounting/reports/*`)
- Maker-Checker SoD Journal Approval Workflow (`/api/v2/accounting/journals/{draft,submit,approve,reject,pending-approval,{id}}`)
- Persistent Append-Only Audit Trail (`/api/v2/accounting/audit-logs`) & Approval Policy (`/api/v2/accounting/policies/approval`)
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope as resolve_scoped_tenant_id,
    require_accounting_poster as require_accounting_post,
    require_accounting_reader as require_accounting_read,
    require_treasury_admin,
)
from apps.api_python.accounting_close_service import (
    AccountingCloseService,
    PeriodCloseBlockedError,
)
from apps.api_python.accounting_service import (
    ControlAccountPostingError,
    InvalidSettlementStateError,
    JournalLineInput,
    PeriodClosedError,
    UnbalancedJournalError,
)
from apps.api_python.financial_statements_service import FinancialStatementsService
from apps.api_python.journal_approval_service import (
    JournalApprovalService,
    JournalTenantScopeError,
    JournalWorkflowStateError,
    SeparationOfDutiesError,
)
from apps.api_python.recurring_journal_service import RecurringJournalService
from apps.api_python.models import (
    CurrencyCode,
    JournalEntry,
    JournalLine,
    LocaleCode,
    PeriodStatus,
)
from apps.api_python.tenant_db import get_tenant_async_session as get_tenant_scoped_session

router = APIRouter(prefix="/api/v2/accounting", tags=["Phase 3 Accounting: Close, Statements & SoD"])


# ==============================================================================
# Pydantic Request Schemas
# ==============================================================================


class DraftJournalLineRequest(BaseModel):
    account_code: str = Field(..., min_length=2, max_length=16)
    debit_cents: int = Field(default=0, ge=0)
    credit_cents: int = Field(default=0, ge=0)
    memo: str | None = Field(default=None, max_length=240)
    cost_center_id: uuid.UUID | None = None
    corridor_code: str | None = Field(default=None, max_length=32)
    truck_id: uuid.UUID | None = None
    shipment_id: uuid.UUID | None = None
    tender_ref: str | None = Field(default=None, max_length=64)


class CreateDraftJournalRequest(BaseModel):
    idempotency_key: str = Field(..., min_length=4, max_length=128)
    reference_type: str = Field(default="MANUAL_JOURNAL", min_length=2, max_length=64)
    reference_id: uuid.UUID | None = None
    description_en: str = Field(..., min_length=3, max_length=320)
    description_ar: str = Field(..., min_length=3, max_length=320)
    original_currency: CurrencyCode = CurrencyCode.USD
    entry_date: date | None = None
    auto_submit: bool = False
    lines: list[DraftJournalLineRequest] = Field(..., min_length=2)


class RejectJournalRequest(BaseModel):
    reason: str = Field(..., min_length=3, max_length=320)


class ApprovalPolicyUpdateRequest(BaseModel):
    manual_journal_threshold_cents: int = Field(default=0, ge=0)
    reversal_requires_approval: bool = True
    period_close_requires_dual_control: bool = True
    max_single_journal_cents: int | None = Field(default=None, gt=0)


class CreateRecurringScheduleRequest(BaseModel):
    name_en: str = Field(..., min_length=3, max_length=200)
    name_ar: str = Field(..., min_length=3, max_length=200)
    frequency: str = Field(..., pattern="^(DAILY|WEEKLY|MONTHLY|QUARTERLY|ANNUAL)$")
    start_date: date
    end_date: date | None = None
    auto_reverse_next_period: bool = False
    original_currency: CurrencyCode = CurrencyCode.USD
    lines: list[DraftJournalLineRequest] = Field(..., min_length=2)


class SetRecurringStatusRequest(BaseModel):
    status: str = Field(..., pattern="^(ACTIVE|PAUSED|COMPLETED|REJECTED)$")
    reason: str | None = Field(default=None, max_length=320)


class RunRecurringBatchRequest(BaseModel):
    as_of_date: date | None = None


# ==============================================================================
# 1. Period-End & Year-End Close Automation
# ==============================================================================


@router.get("/close/fiscal-years")
async def list_fiscal_years(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    items = await AccountingCloseService.list_fiscal_years_and_periods(session, tenant_id=scoped_tid)
    return {"fiscal_years": items, "count": len(items)}


@router.get("/close/periods/{period_id}/checklist")
async def get_period_close_checklist(
    period_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        return await AccountingCloseService.get_period_close_checklist(
            session, period_id=period_id, tenant_id=scoped_tid
        )
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/close/periods/{period_id}/soft-close")
async def soft_close_period(
    period_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await AccountingCloseService.transition_period_status(
            session,
            period_id=period_id,
            target_status=PeriodStatus.SOFT_CLOSED,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (PeriodClosedError, PeriodCloseBlockedError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/close/periods/{period_id}/lock")
async def lock_period_phase3(
    period_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await AccountingCloseService.transition_period_status(
            session,
            period_id=period_id,
            target_status=PeriodStatus.LOCKED,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (PeriodClosedError, PeriodCloseBlockedError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/close/fiscal-years/{fiscal_year_id}/preview")
async def preview_year_end_close(
    fiscal_year_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        return await AccountingCloseService.preview_year_end_close(
            session, fiscal_year_id=fiscal_year_id, tenant_id=scoped_tid
        )
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/close/fiscal-years/{fiscal_year_id}/execute", status_code=status.HTTP_201_CREATED)
async def execute_year_end_close(
    fiscal_year_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await AccountingCloseService.execute_year_end_close(
            session,
            fiscal_year_id=fiscal_year_id,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (PeriodClosedError, PeriodCloseBlockedError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


# ==============================================================================
# 2. Full Financial Statements (IAS 1 & IAS 7), Drill-Down & CSV Export
# ==============================================================================


@router.get("/reports/balance-sheet")
async def get_balance_sheet(
    as_of_date: date | None = Query(default=None),
    comparative_date: date | None = Query(default=None),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    return await FinancialStatementsService.build_balance_sheet(
        session,
        as_of_date=as_of_date,
        comparative_date=comparative_date,
        tenant_id=scoped_tid,
        display_currency=display_currency,
        locale=locale,
    )


@router.get("/reports/cash-flow")
async def get_cash_flow_statement(
    from_date: date = Query(default_factory=lambda: date(datetime.now(timezone.utc).year, 1, 1)),
    to_date: date = Query(default_factory=lambda: datetime.now(timezone.utc).date()),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    return await FinancialStatementsService.build_cash_flow_statement(
        session,
        from_date=from_date,
        to_date=to_date,
        tenant_id=scoped_tid,
        display_currency=display_currency,
        locale=locale,
    )


@router.get("/reports/equity-changes")
async def get_equity_changes_statement(
    from_date: date = Query(default_factory=lambda: date(datetime.now(timezone.utc).year, 1, 1)),
    to_date: date = Query(default_factory=lambda: datetime.now(timezone.utc).date()),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    return await FinancialStatementsService.build_equity_changes_statement(
        session,
        from_date=from_date,
        to_date=to_date,
        tenant_id=scoped_tid,
        display_currency=display_currency,
        locale=locale,
    )


@router.get("/reports/account-ledger/{account_code}")
async def get_account_ledger(
    account_code: str,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        return await FinancialStatementsService.build_account_ledger(
            session,
            account_code=account_code,
            from_date=from_date,
            to_date=to_date,
            tenant_id=scoped_tid,
            limit=limit,
            offset=offset,
            display_currency=display_currency,
            locale=locale,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/reports/{report_type}/export")
async def export_financial_report_csv(
    report_type: str,
    format: str = Query(default="csv"),
    as_of_date: date | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    account_code: str | None = Query(default=None),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> Response:
    if format.strip().lower() != "csv":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only format=csv is supported on server export; use client multi-sheet .xlsx / PDF toolkit for workbook export.",
        )
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    today = datetime.now(timezone.utc).date()
    f_date = from_date or date(today.year, 1, 1)
    t_date = to_date or today
    rt = report_type.strip().lower()

    if rt == "balance-sheet":
        payload = await FinancialStatementsService.build_balance_sheet(
            session,
            as_of_date=as_of_date or today,
            tenant_id=scoped_tid,
            display_currency=display_currency,
            locale=locale,
        )
    elif rt == "cash-flow":
        payload = await FinancialStatementsService.build_cash_flow_statement(
            session,
            from_date=f_date,
            to_date=t_date,
            tenant_id=scoped_tid,
            display_currency=display_currency,
            locale=locale,
        )
    elif rt == "equity-changes":
        payload = await FinancialStatementsService.build_equity_changes_statement(
            session,
            from_date=f_date,
            to_date=t_date,
            tenant_id=scoped_tid,
            display_currency=display_currency,
            locale=locale,
        )
    elif rt == "account-ledger":
        if not account_code:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="account_code query parameter is required for account-ledger export.",
            )
        payload = await FinancialStatementsService.build_account_ledger(
            session,
            account_code=account_code,
            from_date=from_date,
            to_date=to_date,
            tenant_id=scoped_tid,
            display_currency=display_currency,
            locale=locale,
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported report_type '{report_type}'.",
        )

    csv_body = FinancialStatementsService.export_report_csv(rt, payload)
    filename = f"trucker-os-{rt}-{today.isoformat()}.csv"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ==============================================================================
# 3. Maker-Checker SoD Workflow & Persistent Audit Logs
# ==============================================================================


@router.post("/journals/draft", status_code=status.HTTP_201_CREATED)
async def create_draft_journal(
    payload: CreateDraftJournalRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_post),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await JournalApprovalService.create_draft_journal(
            session,
            idempotency_key=payload.idempotency_key,
            reference_type=payload.reference_type,
            reference_id=payload.reference_id or uuid.uuid4(),
            description_en=payload.description_en,
            description_ar=payload.description_ar,
            lines=[
                JournalLineInput(
                    account_code=ln.account_code,
                    debit_cents=ln.debit_cents,
                    credit_cents=ln.credit_cents,
                    memo=ln.memo,
                    tenant_id=scoped_tid,
                    cost_center_id=ln.cost_center_id,
                    corridor_code=ln.corridor_code,
                    truck_id=ln.truck_id,
                    shipment_id=ln.shipment_id,
                    tender_ref=ln.tender_ref,
                )
                for ln in payload.lines
            ],
            original_currency=payload.original_currency,
            entry_date=payload.entry_date,
            tenant_id=scoped_tid,
            created_by_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
            auto_submit=payload.auto_submit,
        )
        await session.commit()
        return res
    except (UnbalancedJournalError, JournalWorkflowStateError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except PeriodClosedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/journals/pending-approval")
async def list_pending_approval_journals(
    limit: int = Query(default=50, ge=1, le=200),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_post),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    items = await JournalApprovalService.list_pending_approvals(
        session, tenant_id=scoped_tid, limit=limit
    )
    return {"items": items, "count": len(items)}


@router.get("/journals/{journal_entry_id}")
async def get_journal_entry_detail(
    journal_entry_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    entry = await session.scalar(select(JournalEntry).where(JournalEntry.id == journal_entry_id))
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Journal entry not found.")
    if scoped_tid is not None:
        line_tids = set(
            (
                await session.scalars(
                    select(JournalLine.tenant_id).where(JournalLine.journal_entry_id == entry.id)
                )
            ).all()
        )
        non_null_tids = {t for t in line_tids if t is not None}
        if non_null_tids and scoped_tid not in non_null_tids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: Cross-tenant journal inspection blocked.",
            )
    return await JournalApprovalService.serialize_workflow_entry(session, entry)


@router.post("/journals/{journal_entry_id}/submit")
async def submit_journal_for_approval(
    journal_entry_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_post),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await JournalApprovalService.submit_journal(
            session,
            journal_entry_id=journal_entry_id,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except JournalTenantScopeError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (JournalWorkflowStateError, PeriodClosedError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/journals/{journal_entry_id}/approve")
async def approve_and_post_journal(
    journal_entry_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await JournalApprovalService.approve_and_post_journal(
            session,
            journal_entry_id=journal_entry_id,
            approver_user_id=actor.user_id,
            approver_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except JournalTenantScopeError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except SeparationOfDutiesError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except (JournalWorkflowStateError, PeriodClosedError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/journals/{journal_entry_id}/reject")
async def reject_journal(
    journal_entry_id: uuid.UUID,
    payload: RejectJournalRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await JournalApprovalService.reject_journal(
            session,
            journal_entry_id=journal_entry_id,
            reviewer_user_id=actor.user_id,
            reviewer_role=actor.role,
            reason=payload.reason,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except JournalTenantScopeError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (JournalWorkflowStateError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/policies/approval")
async def get_approval_policy(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    return await JournalApprovalService.get_effective_policy(session, tenant_id=scoped_tid)


@router.post("/policies/approval")
async def update_approval_policy(
    payload: ApprovalPolicyUpdateRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await JournalApprovalService.upsert_policy(
            session,
            tenant_id=scoped_tid,
            manual_journal_threshold_cents=payload.manual_journal_threshold_cents,
            reversal_requires_approval=payload.reversal_requires_approval,
            period_close_requires_dual_control=payload.period_close_requires_dual_control,
            max_single_journal_cents=payload.max_single_journal_cents,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/audit-logs")
async def list_accounting_audit_logs(
    actor_user_id: uuid.UUID | None = Query(default=None),
    entity_type: str | None = Query(default=None),
    action: str | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_post),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    return await JournalApprovalService.list_audit_logs(
        session,
        tenant_id=scoped_tid,
        actor_user_id=actor_user_id,
        entity_type=entity_type,
        action=action,
        from_date=from_date,
        to_date=to_date,
        limit=limit,
        offset=offset,
    )


@router.get("/statements/counterparty")
async def get_counterparty_statement(
    party_type: str = Query(..., pattern="^(SHIPPER|CARRIER)$"),
    party_tenant_id: uuid.UUID | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    effective_party_id = party_tenant_id
    # Shipper/Carrier admins may only inspect their own organization's statement
    if actor.role in {"SHIPPER_ADMIN", "CARRIER_ADMIN"}:
        if party_tenant_id is not None and actor.tenant_id is not None and party_tenant_id != actor.tenant_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: Cross-organization counterparty statement access blocked.",
            )
        effective_party_id = actor.tenant_id
    try:
        return await FinancialStatementsService.build_counterparty_statement(
            session,
            party_type=party_type,
            party_tenant_id=effective_party_id,
            from_date=from_date,
            to_date=to_date,
            tenant_id=scoped_tid,
            display_currency=display_currency,
            locale=locale,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/reconciliation/tieout")
async def get_subledger_gl_tieout(
    as_of_date: date | None = Query(default=None),
    display_currency: CurrencyCode = Query(default=CurrencyCode.USD),
    locale: LocaleCode = Query(default=LocaleCode.EN),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    return await FinancialStatementsService.build_subledger_gl_tieout(
        session,
        as_of_date=as_of_date,
        tenant_id=scoped_tid,
        display_currency=display_currency,
        locale=locale,
    )


# ==============================================================================
# 4. Wave 3 — SoD-Compliant Recurring & Auto-Reversing Journal Templates
# ==============================================================================


@router.get("/recurring-schedules")
async def list_recurring_schedules(
    status_filter: str | None = Query(default=None, alias="status"),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_read),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    items = await RecurringJournalService.list_schedules(
        session, tenant_id=scoped_tid, status_filter=status_filter
    )
    return {"items": items, "count": len(items)}


@router.post("/recurring-schedules", status_code=status.HTTP_201_CREATED)
async def create_recurring_schedule(
    payload: CreateRecurringScheduleRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_post),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await RecurringJournalService.create_schedule(
            session,
            name_en=payload.name_en,
            name_ar=payload.name_ar,
            frequency=payload.frequency,
            start_date=payload.start_date,
            end_date=payload.end_date,
            auto_reverse_next_period=payload.auto_reverse_next_period,
            original_currency=payload.original_currency,
            lines=[
                JournalLineInput(
                    account_code=ln.account_code,
                    debit_cents=ln.debit_cents,
                    credit_cents=ln.credit_cents,
                    memo=ln.memo,
                    tenant_id=scoped_tid,
                    cost_center_id=ln.cost_center_id,
                    corridor_code=ln.corridor_code,
                    truck_id=ln.truck_id,
                    shipment_id=ln.shipment_id,
                    tender_ref=ln.tender_ref,
                )
                for ln in payload.lines
            ],
            tenant_id=scoped_tid,
            created_by_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except (UnbalancedJournalError, ControlAccountPostingError, JournalWorkflowStateError, ValueError) as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/recurring-schedules/{schedule_id}/approve")
async def approve_recurring_schedule(
    schedule_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await RecurringJournalService.approve_and_activate_schedule(
            session,
            schedule_id=schedule_id,
            approver_user_id=actor.user_id,
            approver_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (SeparationOfDutiesError, PermissionError) as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except JournalWorkflowStateError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/recurring-schedules/{schedule_id}/status")
async def set_recurring_schedule_status(
    schedule_id: uuid.UUID,
    payload: SetRecurringStatusRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    try:
        res = await RecurringJournalService.set_schedule_status(
            session,
            schedule_id=schedule_id,
            target_status=payload.status,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            tenant_id=scoped_tid,
            reason=payload.reason,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except InvalidSettlementStateError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except (JournalWorkflowStateError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/recurring-schedules/run-due")
async def run_due_recurring_schedules(
    payload: RunRecurringBatchRequest | None = None,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_scoped_session),
) -> dict[str, Any]:
    scoped_tid = resolve_scoped_tenant_id(actor, tenant_id)
    res = await RecurringJournalService.run_due_batch(
        session,
        as_of_date=payload.as_of_date if payload else None,
        tenant_id=scoped_tid,
        actor_user_id=actor.user_id,
        actor_role=actor.role,
        client_ip=actor.client_ip,
    )
    await session.commit()
    return res
