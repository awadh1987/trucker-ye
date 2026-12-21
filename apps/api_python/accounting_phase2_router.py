"""Phase 2 FastAPI Router — AR/AP Subledgers, Bank Reconciliation, FX Revaluation & Tax Engine.

All endpoints enforce verified JWT RBAC (`accounting_auth.py`) and tenant-isolated DB sessions
(`get_tenant_async_session`).
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_poster,
    require_accounting_reader,
    require_treasury_admin,
)
from apps.api_python.accounting_service import AccountingError
from apps.api_python.bank_reconciliation_service import (
    BankReconciliationService,
    DuplicateStatementImportError,
    ReconciliationUnbalancedError,
)
from apps.api_python.fx_revaluation_service import FxRevaluationService
from apps.api_python.models import ArInvoice, BankAccount, CurrencyCode, TaxCode
from apps.api_python.subledger_service import (
    DuplicateVendorInvoiceError,
    SubledgerLineInput,
    SubledgerService,
    ThreeWayMatchError,
)
from apps.api_python.tax_engine_service import TaxEngineService
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/accounting", tags=["Phase 2 Subledgers, Bank, FX & Tax"])


# ==============================================================================
# AR & AP Subledger Endpoints
# ==============================================================================


class CreateArInvoiceRequest(BaseModel):
    customer_tenant_id: uuid.UUID
    issue_date: date
    due_date: date
    currency_code: CurrencyCode = CurrencyCode.USD
    doc_type: str = Field(default="INVOICE", pattern="^(INVOICE|CREDIT_NOTE|DEBIT_NOTE)$")
    shipment_id: uuid.UUID | None = None
    idempotency_key: str | None = Field(default=None, max_length=128)
    lines: list[SubledgerLineInput] = Field(..., min_length=1)


class AllocateArReceiptRequest(BaseModel):
    invoice_id: uuid.UUID
    received_local_minor: int = Field(..., gt=0)
    receipt_date: date
    cash_account_code: str = Field(default="1000", min_length=4, max_length=16)
    idempotency_key: str | None = Field(default=None, max_length=128)


class CreateApBillRequest(BaseModel):
    vendor_tenant_id: uuid.UUID
    vendor_invoice_number: str = Field(..., min_length=1, max_length=80)
    bill_date: date
    due_date: date
    currency_code: CurrencyCode = CurrencyCode.USD
    procurement_order_id: str | None = Field(default=None, max_length=64)
    shipment_id: uuid.UUID | None = None
    idempotency_key: str | None = Field(default=None, max_length=128)
    lines: list[SubledgerLineInput] = Field(..., min_length=1)


@router.post("/ar/invoices", status_code=status.HTTP_201_CREATED)
async def create_ar_invoice(
    body: CreateArInvoiceRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await SubledgerService.create_and_issue_ar_invoice(
            session,
            tenant_id=scoped_tid,
            customer_tenant_id=body.customer_tenant_id,
            issue_date=body.issue_date,
            due_date=body.due_date,
            currency_code=body.currency_code,
            doc_type=body.doc_type,
            shipment_id=body.shipment_id,
            lines=body.lines,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return res
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/ar/allocations", status_code=status.HTTP_201_CREATED)
async def allocate_ar_receipt(
    body: AllocateArReceiptRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    if scoped_tid is not None:
        inv = await session.scalar(select(ArInvoice).where(ArInvoice.id == body.invoice_id))
        if inv is not None and inv.tenant_id is not None and inv.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant AR allocation blocked.")
    try:
        res = await SubledgerService.allocate_ar_receipt(
            session,
            invoice_id=body.invoice_id,
            received_local_minor=body.received_local_minor,
            receipt_date=body.receipt_date,
            cash_account_code=body.cash_account_code,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return res
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/ar/aging")
async def get_ar_aging(
    as_of_date: date = Query(default_factory=date.today),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return await SubledgerService.build_aging_report(
        session, kind="AR", as_of_date=as_of_date, tenant_id=scoped_tid
    )


@router.post("/ap/bills", status_code=status.HTTP_201_CREATED)
async def create_ap_bill(
    body: CreateApBillRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await SubledgerService.create_and_approve_ap_bill(
            session,
            tenant_id=scoped_tid,
            vendor_tenant_id=body.vendor_tenant_id,
            vendor_invoice_number=body.vendor_invoice_number,
            bill_date=body.bill_date,
            due_date=body.due_date,
            currency_code=body.currency_code,
            procurement_order_id=body.procurement_order_id,
            shipment_id=body.shipment_id,
            lines=body.lines,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return res
    except DuplicateVendorInvoiceError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (ThreeWayMatchError, AccountingError) as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/ap/aging")
async def get_ap_aging(
    as_of_date: date = Query(default_factory=date.today),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return await SubledgerService.build_aging_report(
        session, kind="AP", as_of_date=as_of_date, tenant_id=scoped_tid
    )


# ==============================================================================
# Bank Reconciliation Endpoints
# ==============================================================================


class CreateBankAccountRequest(BaseModel):
    gl_account_code: str = Field(default="1000", min_length=4, max_length=16)
    bank_name: str = Field(..., min_length=2, max_length=160)
    account_name: str = Field(..., min_length=2, max_length=160)
    iban_masked: str = Field(..., min_length=4, max_length=64)
    currency_code: CurrencyCode = CurrencyCode.USD
    swift_code: str | None = Field(default=None, max_length=32)
    is_escrow_trust: bool = False


class ImportBankStatementRequest(BaseModel):
    bank_account_id: uuid.UUID
    csv_content: str = Field(..., min_length=5)
    statement_from: date
    statement_to: date
    opening_balance_minor: int = 0
    closing_balance_minor: int = 0


class FinalizeReconciliationRequest(BaseModel):
    bank_account_id: uuid.UUID
    as_of_date: date
    statement_ending_balance_minor: int


class BankTransferRequest(BaseModel):
    from_bank_account_id: uuid.UUID
    to_bank_account_id: uuid.UUID
    amount_usd_cents: int = Field(..., gt=0)
    transfer_date: date
    idempotency_key: str | None = Field(default=None, max_length=128)


@router.get("/bank/accounts")
async def list_bank_accounts(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    items = await BankReconciliationService.list_bank_accounts(session, tenant_id=scoped_tid)
    return {"items": items, "count": len(items)}


@router.post("/bank/accounts", status_code=status.HTTP_201_CREATED)
async def create_bank_account(
    body: CreateBankAccountRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await BankReconciliationService.create_bank_account(
            session,
            tenant_id=scoped_tid,
            gl_account_code=body.gl_account_code,
            bank_name=body.bank_name,
            account_name=body.account_name,
            iban_masked=body.iban_masked,
            currency_code=body.currency_code,
            swift_code=body.swift_code,
            is_escrow_trust=body.is_escrow_trust,
        )
        await session.commit()
        return res
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/bank/statements/import", status_code=status.HTTP_201_CREATED)
async def import_bank_statement(
    body: ImportBankStatementRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    if scoped_tid is not None:
        ba = await session.scalar(select(BankAccount).where(BankAccount.id == body.bank_account_id))
        if ba is not None and ba.tenant_id is not None and ba.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant bank statement import blocked.")
    try:
        res = await BankReconciliationService.import_csv_statement(
            session,
            bank_account_id=body.bank_account_id,
            csv_content=body.csv_content,
            statement_from=body.statement_from,
            statement_to=body.statement_to,
            opening_balance_minor=body.opening_balance_minor,
            closing_balance_minor=body.closing_balance_minor,
            actor_user_id=actor.user_id,
        )
        await session.commit()
        return res
    except DuplicateStatementImportError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/bank/reconciliations/auto-match")
async def auto_match_bank_lines(
    bank_account_id: uuid.UUID = Query(...),
    date_window_days: int = Query(default=3, ge=0, le=30),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    if scoped_tid is not None:
        ba = await session.scalar(select(BankAccount).where(BankAccount.id == bank_account_id))
        if ba is not None and ba.tenant_id is not None and ba.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant bank auto-match blocked.")
    try:
        res = await BankReconciliationService.auto_match_statement_lines(
            session, bank_account_id=bank_account_id, date_window_days=date_window_days
        )
        await session.commit()
        return res
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/bank/reconciliations/finalize", status_code=status.HTTP_201_CREATED)
async def finalize_bank_reconciliation(
    body: FinalizeReconciliationRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    if scoped_tid is not None:
        ba = await session.scalar(select(BankAccount).where(BankAccount.id == body.bank_account_id))
        if ba is not None and ba.tenant_id is not None and ba.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant bank reconciliation blocked.")
    try:
        res = await BankReconciliationService.create_and_finalize_reconciliation(
            session,
            bank_account_id=body.bank_account_id,
            as_of_date=body.as_of_date,
            statement_ending_balance_minor=body.statement_ending_balance_minor,
            actor_user_id=actor.user_id,
        )
        await session.commit()
        return res
    except (ReconciliationUnbalancedError, AccountingError) as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/bank/transfers", status_code=status.HTTP_201_CREATED)
async def post_bank_transfer(
    body: BankTransferRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    if scoped_tid is not None:
        for ba_id in (body.from_bank_account_id, body.to_bank_account_id):
            ba = await session.scalar(select(BankAccount).where(BankAccount.id == ba_id))
            if ba is not None and ba.tenant_id is not None and ba.tenant_id != scoped_tid:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant bank transfer blocked.")
    try:
        res = await BankReconciliationService.post_bank_transfer(
            session,
            from_bank_account_id=body.from_bank_account_id,
            to_bank_account_id=body.to_bank_account_id,
            amount_usd_cents=body.amount_usd_cents,
            transfer_date=body.transfer_date,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return res
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


# ==============================================================================
# FX Revaluation (IAS 21) & Tax Engine Endpoints
# ==============================================================================


class FxRevaluationRequest(BaseModel):
    as_of_date: date
    idempotency_key: str | None = Field(default=None, max_length=128)


class CreateTaxCodeRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name_en: str = Field(..., min_length=2, max_length=160)
    name_ar: str = Field(default="", max_length=160)
    tax_type: str = Field(..., pattern="^(VAT_OUTPUT|VAT_INPUT|WHT|EXEMPT|ZERO_RATED)$")
    country_iso2: str = Field(..., min_length=2, max_length=2)
    gl_account_code: str = Field(default="2200", min_length=4, max_length=16)
    rate_bps: int = Field(..., ge=0, le=5000)
    effective_from: date
    effective_to: date | None = None


@router.post("/fx/revaluation/preview")
async def preview_fx_revaluation(
    body: FxRevaluationRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    return await FxRevaluationService.preview_period_end_revaluation(
        session, as_of_date=body.as_of_date, tenant_id=scoped_tid
    )


@router.post("/fx/revaluation/post", status_code=status.HTTP_201_CREATED)
async def post_fx_revaluation(
    body: FxRevaluationRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await FxRevaluationService.post_period_end_revaluation(
            session,
            as_of_date=body.as_of_date,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            idempotency_key=body.idempotency_key,
        )
        await session.commit()
        return res
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/tax/codes")
async def list_tax_codes(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = select(TaxCode).where(TaxCode.is_active.is_(True)).order_by(TaxCode.code)
    if scoped_tid is not None:
        stmt = stmt.where((TaxCode.tenant_id == scoped_tid) | (TaxCode.tenant_id.is_(None)))
    rows = (await session.scalars(stmt)).all()
    return {
        "tax_codes": [
            {
                "id": str(tc.id),
                "code": tc.code,
                "name_en": tc.name_en,
                "name_ar": tc.name_ar,
                "tax_type": tc.tax_type,
                "country_iso2": tc.country_iso2,
                "gl_account_code": tc.gl_account_code,
            }
            for tc in rows
        ]
    }


@router.post("/tax/codes", status_code=status.HTTP_201_CREATED)
async def create_tax_code(
    body: CreateTaxCodeRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    res = await TaxEngineService.create_tax_code_with_rate(
        session,
        code=body.code,
        name_en=body.name_en,
        name_ar=body.name_ar or body.name_en,
        tax_type=body.tax_type,
        country_iso2=body.country_iso2,
        gl_account_code=body.gl_account_code,
        rate_bps=body.rate_bps,
        effective_from=body.effective_from,
        effective_to=body.effective_to,
        tenant_id=scoped_tid,
    )
    await session.commit()
    return res


@router.get("/tax/returns/summary")
async def get_tax_return_summary(
    from_date: date = Query(...),
    to_date: date = Query(...),
    country_iso2: str | None = Query(default=None),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return await TaxEngineService.build_tax_return_summary(
        session,
        from_date=from_date,
        to_date=to_date,
        country_iso2=country_iso2,
        tenant_id=scoped_tid,
    )
