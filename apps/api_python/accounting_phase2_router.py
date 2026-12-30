"""Phase 2 FastAPI Router — AR/AP Subledgers, Bank Reconciliation, FX Revaluation & Tax Engine.

All endpoints enforce verified JWT RBAC (`accounting_auth.py`) and tenant-isolated DB sessions
(`get_tenant_async_session`).
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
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
from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    FuelAdvanceCapExceededError,
    GaplessVoucherSequenceService,
    InvalidSettlementStateError,
    JournalLineInput,
    UnbalancedJournalError,
)
from apps.api_python.bank_reconciliation_service import (
    BankReconciliationService,
    DuplicateStatementImportError,
    ReconciliationUnbalancedError,
)
from apps.api_python.payment_gateway_service import PaymentGatewayService
from apps.api_python.fx_revaluation_service import FxRevaluationService
from apps.api_python.models import ArInvoice, BankAccount, CurrencyCode, TaxCode
from apps.api_python.subledger_service import (
    DuplicateVendorInvoiceError,
    SubledgerLineInput,
    SubledgerService,
    ThreeWayMatchError,
)
from apps.api_python.tax_engine_service import (
    TaxEngineService,
    verify_zatca_phase2_qr_base64,
)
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
    account_type: str = Field(default="BANK", pattern="^(VAULT|BANK|WALLET)$")
    provider_code: str = Field(default="MANUAL", min_length=2, max_length=32)
    party_scope: str = Field(default="TENANT", pattern="^(PLATFORM|TENANT|SHIPPER|CARRIER)$")
    account_holder_name: str = Field(default="", max_length=160)
    wallet_phone_or_number: str | None = Field(default=None, max_length=64)
    branch_or_agent: str | None = Field(default=None, max_length=120)
    transfer_fee_bps: int = Field(default=0, ge=0, le=2500)
    daily_limit_cents: int = Field(default=0, ge=0)
    is_default_receipt: bool = False
    is_default_disbursement: bool = False
    opening_balance_cents: int = Field(default=0, ge=0)
    opening_balance_date: date | None = None


class UpdateBankAccountRequest(BaseModel):
    bank_name: str | None = Field(default=None, min_length=2, max_length=160)
    account_name: str | None = Field(default=None, min_length=2, max_length=160)
    iban_masked: str | None = Field(default=None, min_length=4, max_length=64)
    swift_code: str | None = Field(default=None, max_length=32)
    account_holder_name: str | None = Field(default=None, max_length=160)
    wallet_phone_or_number: str | None = Field(default=None, max_length=64)
    branch_or_agent: str | None = Field(default=None, max_length=120)
    provider_code: str | None = Field(default=None, min_length=2, max_length=32)
    transfer_fee_bps: int | None = Field(default=None, ge=0, le=2500)
    daily_limit_cents: int | None = Field(default=None, ge=0)
    is_default_receipt: bool | None = None
    is_default_disbursement: bool | None = None
    is_active: bool | None = None


class CreatePaymentGatewayRequest(BaseModel):
    party_scope: str = Field(default="TENANT", pattern="^(PLATFORM|TENANT)$")
    bank_account_id: uuid.UUID | None = None
    provider: str = Field(..., min_length=2, max_length=32)
    display_name_en: str = Field(..., min_length=2, max_length=160)
    display_name_ar: str = Field(..., min_length=2, max_length=160)
    merchant_id: str = Field(..., min_length=2, max_length=128)
    endpoint_url: str = Field(default="", max_length=512)
    api_secret: str | None = Field(default=None, max_length=512)
    webhook_secret: str | None = Field(default=None, max_length=512)
    sandbox_mode: bool = True
    is_escrow_gateway: bool = False
    is_active: bool = True


class UpdatePaymentGatewayRequest(BaseModel):
    display_name_en: str | None = Field(default=None, min_length=2, max_length=160)
    display_name_ar: str | None = Field(default=None, min_length=2, max_length=160)
    merchant_id: str | None = Field(default=None, min_length=2, max_length=128)
    endpoint_url: str | None = Field(default=None, max_length=512)
    api_secret: str | None = Field(default=None, max_length=512)
    webhook_secret: str | None = Field(default=None, max_length=512)
    bank_account_id: uuid.UUID | None = None
    sandbox_mode: bool | None = None
    is_active: bool | None = None


class DispatchGatewayPayoutRequest(BaseModel):
    bank_account_id: uuid.UUID
    gateway_id: uuid.UUID | None = None
    source_type: str = Field(..., pattern="^(ESCROW_SETTLEMENT|FUEL_ADVANCE|QUICKPAY|AP_BILL|AR_INVOICE|SUBSCRIPTION)$")
    source_id: str = Field(..., min_length=1, max_length=64)
    beneficiary_name: str = Field(..., min_length=2, max_length=160)
    beneficiary_account: str = Field(..., min_length=3, max_length=80)
    amount_cents: int = Field(..., gt=0)
    gross_freight_cents: int | None = Field(default=None, gt=0)
    currency_code: CurrencyCode = CurrencyCode.USD
    idempotency_key: str | None = Field(default=None, max_length=128)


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
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scope = body.party_scope.strip().upper()
    if actor.role in {"SHIPPER_ADMIN", "CARRIER_ADMIN"}:
        expected_scope = "SHIPPER" if actor.role == "SHIPPER_ADMIN" else "CARRIER"
        if scope != expected_scope or body.is_escrow_trust or body.gl_account_code.strip() == "1010":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Forbidden: {actor.role} may only register {expected_scope} operating methods.",
            )
    elif actor.role not in {"SUPER_ADMIN", "FINANCE_CONTROLLER"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Treasury admin role required to create vault/bank accounts.",
        )

    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await PaymentGatewayService.create_vault_or_wallet(
            session,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            gl_account_code=body.gl_account_code,
            bank_name=body.bank_name,
            account_name=body.account_name,
            iban_masked=body.iban_masked,
            currency_code=body.currency_code,
            swift_code=body.swift_code,
            is_escrow_trust=body.is_escrow_trust,
            account_type=body.account_type,
            provider_code=body.provider_code,
            party_scope=scope,
            account_holder_name=body.account_holder_name,
            wallet_phone_or_number=body.wallet_phone_or_number,
            branch_or_agent=body.branch_or_agent,
            transfer_fee_bps=body.transfer_fee_bps,
            daily_limit_cents=body.daily_limit_cents,
            is_default_receipt=body.is_default_receipt,
            is_default_disbursement=body.is_default_disbursement,
            opening_balance_cents=body.opening_balance_cents,
            opening_balance_date=body.opening_balance_date,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.patch("/bank/accounts/{bank_account_id}")
async def update_bank_account(
    bank_account_id: uuid.UUID,
    body: UpdateBankAccountRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    if actor.role not in {"SUPER_ADMIN", "FINANCE_CONTROLLER", "SHIPPER_ADMIN", "CARRIER_ADMIN"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Insufficient role to edit treasury account.")
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await PaymentGatewayService.update_vault_or_wallet(
            session,
            bank_account_id=bank_account_id,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            updates=body.model_dump(exclude_unset=True),
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except InvalidSettlementStateError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


# ==============================================================================
# Wave 4 — Payment Gateways (AES-256-GCM Encrypted) & Payout Dispatch Log
# ==============================================================================


@router.get("/payment-gateways/public-channels")
async def list_public_payment_channels(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    items = await PaymentGatewayService.list_public_channels(session, tenant_id=scoped_tid)
    return {"items": items, "count": len(items)}


@router.get("/payment-gateways")
async def list_payment_gateways(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    items = await PaymentGatewayService.list_gateways(
        session, tenant_id=scoped_tid, actor_role=actor.role
    )
    return {"items": items, "count": len(items)}


@router.post("/payment-gateways", status_code=status.HTTP_201_CREATED)
async def create_payment_gateway(
    body: CreatePaymentGatewayRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await PaymentGatewayService.create_gateway(
            session,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            party_scope=body.party_scope,
            provider=body.provider,
            display_name_en=body.display_name_en,
            display_name_ar=body.display_name_ar,
            merchant_id=body.merchant_id,
            endpoint_url=body.endpoint_url,
            api_secret=body.api_secret,
            webhook_secret=body.webhook_secret,
            bank_account_id=body.bank_account_id,
            sandbox_mode=body.sandbox_mode,
            is_escrow_gateway=body.is_escrow_gateway,
            is_active=body.is_active,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.patch("/payment-gateways/{gateway_id}")
async def update_payment_gateway(
    gateway_id: uuid.UUID,
    body: UpdatePaymentGatewayRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await PaymentGatewayService.update_gateway(
            session,
            gateway_id=gateway_id,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            updates=body.model_dump(exclude_unset=True),
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except InvalidSettlementStateError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except AccountingError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/payment-gateways/dispatches")
async def list_gateway_dispatches(
    limit: int = Query(default=50, ge=1, le=200),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    items = await PaymentGatewayService.list_dispatches(session, tenant_id=scoped_tid, limit=limit)
    return {"items": items, "count": len(items)}


@router.post("/payment-gateways/dispatches", status_code=status.HTTP_201_CREATED)
async def dispatch_gateway_payout(
    body: DispatchGatewayPayoutRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    try:
        res = await PaymentGatewayService.dispatch_payout(
            session,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            bank_account_id=body.bank_account_id,
            gateway_id=body.gateway_id,
            source_type=body.source_type,
            source_id=body.source_id,
            beneficiary_name=body.beneficiary_name,
            beneficiary_account=body.beneficiary_account,
            amount_cents=body.amount_cents,
            gross_freight_cents=body.gross_freight_cents,
            currency_code=body.currency_code,
            idempotency_key=body.idempotency_key,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidSettlementStateError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (FuelAdvanceCapExceededError, AccountingError) as exc:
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


# ==============================================================================
# ZATCA Phase 2 UBL 2.1 XML, 9-Tag TLV QR & Hash Chain Endpoints
# ==============================================================================


class ZatcaGenerateInvoiceRequest(BaseModel):
    invoice_number: str = Field(..., min_length=1, max_length=64)
    seller_name: str = Field(..., min_length=1, max_length=200)
    seller_vat: str = Field(default="300000000000003", max_length=32)
    buyer_name: str = Field(..., min_length=1, max_length=200)
    buyer_vat: str = Field(default="", max_length=32)
    subtotal_cents: int = Field(..., ge=0)
    vat_rate_bps: int = Field(default=1500, ge=0, le=5000)
    vat_cents: int | None = Field(default=None, ge=0)
    currency_code: str = Field(default="SAR", min_length=3, max_length=3)
    is_b2b: bool = True
    document_type_code: str = Field(default="388", pattern="^(388|381|383)$")
    tenant_type: str | None = Field(default=None, max_length=48)
    line_description: str = Field(default="Freight & Logistics Services", max_length=240)
    billing_reference_id: str | None = Field(default=None, max_length=64)
    instruction_note: str | None = Field(default=None, max_length=240)
    mode: str = Field(default="sandbox", pattern="^(sandbox|simulation|production)$")
    tenant_id: uuid.UUID | None = None


class ZatcaVerifyQrRequest(BaseModel):
    qr_code_base64: str = Field(..., min_length=8, max_length=8192)


@router.post("/tax/zatca/generate")
async def generate_zatca_phase2_invoice(
    body: ZatcaGenerateInvoiceRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Generate signed ZATCA Phase 2 UBL 2.1 XML, SHA-256 hash-chain link, and 9-tag TLV QR."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    effective_tenant_type = body.tenant_type
    if not actor.is_super_admin and scoped_tid is not None:
        from apps.api_python.models import Tenant

        t_row = await session.scalar(select(Tenant).where(Tenant.id == scoped_tid))
        if t_row is not None and t_row.tenant_type is not None:
            effective_tenant_type = (
                t_row.tenant_type.value
                if hasattr(t_row.tenant_type, "value")
                else str(t_row.tenant_type)
            )
    try:
        return TaxEngineService.generate_zatca_phase2_invoice(
            tenant_id=scoped_tid,
            invoice_number=body.invoice_number,
            seller_name=body.seller_name,
            seller_vat=body.seller_vat,
            buyer_name=body.buyer_name,
            buyer_vat=body.buyer_vat,
            subtotal_cents=body.subtotal_cents,
            vat_rate_bps=body.vat_rate_bps,
            vat_cents=body.vat_cents,
            currency_code=body.currency_code,
            is_b2b=body.is_b2b,
            document_type_code=body.document_type_code,
            tenant_type=effective_tenant_type,
            line_description=body.line_description,
            billing_reference_id=body.billing_reference_id,
            instruction_note=body.instruction_note,
            mode=body.mode,
        )
    except AccountingError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc


@router.post("/treasury/gateways/{gateway_id}/webhook")
async def receive_payment_gateway_webhook(
    gateway_id: uuid.UUID,
    request: Request,
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Inbound signed payment gateway webhook with fail-closed HMAC-SHA256 & replay check."""
    import json as _json
    import time as _time

    from apps.api_python.models import PaymentGateway, PaymentGatewayTransaction
    from apps.api_python.payment_gateway_service import verify_gateway_hmac_signature

    gw = await session.scalar(select(PaymentGateway).where(PaymentGateway.id == gateway_id))
    if gw is None or not gw.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active gateway not found.")

    raw_body_bytes = await request.body()
    raw_body = raw_body_bytes.decode("utf-8", errors="replace")
    sig_header = (
        request.headers.get("x-gateway-signature")
        or request.headers.get("x-webhook-signature")
        or ""
    )
    if not verify_gateway_hmac_signature(raw_body, sig_header, gw.webhook_secret_enc):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid payment gateway webhook HMAC signature.",
        )

    ts_header = request.headers.get("x-webhook-timestamp")
    if ts_header:
        try:
            if abs(_time.time() - float(ts_header)) > 300:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Webhook timestamp outside 5-minute replay window.",
                )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid x-webhook-timestamp header.",
            ) from exc

    try:
        payload = _json.loads(raw_body) if raw_body.strip() else {}
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON payload.") from exc

    ext_ref = str(payload.get("external_reference_id") or payload.get("reference") or "").strip()
    new_status = str(payload.get("status") or "").strip().upper()
    if ext_ref and new_status in {"SETTLED", "EXECUTED", "FAILED"}:
        tx = await session.scalar(
            select(PaymentGatewayTransaction)
            .where(
                PaymentGatewayTransaction.gateway_id == gw.id,
                PaymentGatewayTransaction.external_reference_id == ext_ref,
            )
            .with_for_update()
        )
        if tx is not None and tx.status not in {"SETTLED", "FAILED"}:
            tx.status = new_status
            await session.commit()
            return {"ok": True, "updated": True, "dispatch_number": tx.dispatch_number, "status": tx.status}
    return {"ok": True, "updated": False}


@router.post("/tax/zatca/verify-qr")
async def verify_zatca_phase2_qr(
    body: ZatcaVerifyQrRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
) -> dict[str, Any]:
    """Decode and cryptographically verify a ZATCA Phase 2 TLV Base64 QR code."""
    enforce_tenant_scope(actor, None)
    try:
        return verify_zatca_phase2_qr_base64(body.qr_code_base64)
    except AccountingError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc


@router.get("/tax/zatca/chain-status")
async def get_zatca_chain_status(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
) -> dict[str, Any]:
    """Return ZATCA PIH hash-chain continuity status strictly scoped to the caller's tenant."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return TaxEngineService.verify_tenant_zatca_chain(scoped_tid)


# ==============================================================================
# Gapless Voucher Sequence & Balanced Double-Entry Voucher Posting Endpoints
# ==============================================================================


class PostBalancedVoucherRequest(BaseModel):
    journal_scope: str = Field(
        default="GENERAL",
        pattern="^(ESCROW_1010|OPERATING_1000|GENERAL)$",
    )
    description_en: str = Field(..., min_length=2, max_length=320)
    description_ar: str = Field(default="", max_length=320)
    entry_date: date | None = None
    currency_code: CurrencyCode = CurrencyCode.USD
    reference_code: str | None = Field(default=None, max_length=64)
    idempotency_key: str | None = Field(default=None, max_length=128)
    lines: list[JournalLineInput] = Field(..., min_length=2)
    tenant_id: uuid.UUID | None = None


@router.get("/vouchers/sequence/preview")
async def preview_voucher_sequence(
    doc_type: str = Query(default="JV", min_length=2, max_length=16),
    fiscal_year: int | None = Query(default=None, ge=2000, le=2100),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Read-only preview of the next gapless tenant-scoped voucher sequence number."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    next_number = await GaplessVoucherSequenceService.preview_next_number(
        session,
        tenant_id=scoped_tid,
        doc_type=doc_type,
        fiscal_year=fiscal_year,
    )
    return {
        "doc_type": doc_type.strip().upper(),
        "fiscal_year": fiscal_year or date.today().year,
        "next_voucher_number": next_number,
        "tenant_scope": str(scoped_tid) if scoped_tid else "PLATFORM_GLOBAL",
    }


@router.post("/vouchers/balanced", status_code=status.HTTP_201_CREATED)
async def post_balanced_voucher_endpoint(
    body: PostBalancedVoucherRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Post a balanced double-entry voucher with gapless numbering and 1010/1000 segregation."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    try:
        dto = await AccountingService.post_balanced_voucher(
            session,
            tenant_id=scoped_tid,
            journal_scope=body.journal_scope,
            description_en=body.description_en,
            description_ar=body.description_ar or body.description_en,
            lines=body.lines,
            entry_date=body.entry_date,
            original_currency=body.currency_code,
            actor_user_id=actor.user_id,
            reference_code=body.reference_code,
            idempotency_key=body.idempotency_key,
            allow_control_account_posting=False,
        )
        await session.commit()
        return {
            "id": str(dto.id),
            "entry_number": dto.entry_number,
            "journal_scope": body.journal_scope,
            "reference_type": dto.reference_type,
            "reference_id": str(dto.reference_id),
            "description_en": dto.description_en,
            "description_ar": dto.description_ar,
            "status": dto.status.value,
            "total_debit_cents": dto.total_debit_cents,
            "total_credit_cents": dto.total_credit_cents,
            "is_balanced": dto.is_balanced,
            "posted_at": dto.posted_at.isoformat(),
            "lines": [
                {
                    "id": str(ln.id),
                    "account_code": ln.account_code,
                    "account_name_en": ln.account_name_en,
                    "account_name_ar": ln.account_name_ar,
                    "debit_cents": ln.debit_cents,
                    "credit_cents": ln.credit_cents,
                    "memo": ln.memo,
                }
                for ln in dto.lines
            ],
        }
    except PermissionError as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)
        ) from exc
    except (UnbalancedJournalError, AccountingError) as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
