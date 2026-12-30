"""Phase 2 — Accounts Receivable (AR) & Accounts Payable (AP) Subledger Engine.

Implements:
- AR Invoices / Credit Notes with VAT calculation & balanced GL posting (DR 1100 / CR Revenue + CR 2200)
- AP Bills with duplicate vendor invoice detection, 3-way PO/GRN matching (`ProcurementOrderRecord`),
  Input VAT (`2200`), and Withholding Tax (`2210`)
- Payment Allocations with IAS 21 Realized FX Gain (`4100`) / Loss (`5100`)
- AR & AP Aging Reports (`CURRENT`, `1-30`, `31-60`, `61-90`, `90+`) reconciling to GL `1100`/`2000`
"""

from __future__ import annotations

import secrets
import uuid
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    GL_ACCOUNTS_RECEIVABLE,
    GL_CARRIER_PAYABLES,
    GL_FX_CONVERSION_EXPENSE,
    GL_FX_GAIN_REVENUE,
    GL_OPERATING_CASH,
    GL_VAT_CUSTOMS_PAYABLE,
    GL_WHT_PAYABLE,
    AccountingError,
    AccountingService,
    JournalLineInput,
)
from apps.api_python.currency_and_accounting_v2 import (
    MultiCurrencyFxService,
    local_minor_to_usd_cents,
    usd_cents_to_local_minor,
)
from apps.api_python.models import (
    ApBill,
    ApBillLine,
    ArInvoice,
    ArInvoiceLine,
    CurrencyCode,
    PaymentAllocation,
    ProcurementOrderRecord,
)
from apps.api_python.tax_engine_service import TaxEngineService, calculate_line_tax_cents


class DuplicateVendorInvoiceError(AccountingError):
    """Raised when a vendor invoice number is already recorded for the same vendor & tenant."""


class ThreeWayMatchError(AccountingError):
    """Raised when an AP bill fails PO/GRN 3-way matching."""


class SubledgerLineInput(BaseModel):
    description_en: str = Field(..., min_length=2, max_length=240)
    description_ar: str = Field(default="", max_length=240)
    quantity: Decimal = Field(default=Decimal("1.000"), gt=Decimal("0"))
    unit_amount_cents: int = Field(..., gt=0)
    account_code: str = Field(..., min_length=4, max_length=16)
    tax_code: str | None = Field(default=None, max_length=32)
    wht_code: str | None = Field(default=None, max_length=32)


def _doc_no(prefix: str) -> str:
    return f"{prefix}-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}"


class SubledgerService:
    """Transactional AR/AP subledger engine posting strictly balanced USD-cent journals."""

    @classmethod
    async def create_and_issue_ar_invoice(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        customer_tenant_id: uuid.UUID,
        issue_date: date,
        due_date: date,
        currency_code: CurrencyCode,
        lines: list[SubledgerLineInput],
        doc_type: str = "INVOICE",
        shipment_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Create and issue an AR Invoice or Credit Note and post balanced GL + tax ledger entries."""
        if not lines:
            raise AccountingError("AR invoice requires at least one line.")
        if due_date < issue_date:
            raise AccountingError("due_date cannot precede issue_date.")

        idem = idempotency_key or f"ar-inv:{customer_tenant_id}:{uuid.uuid4().hex}"
        existing = await session.scalar(select(ArInvoice).where(ArInvoice.idempotency_key == idem))
        if existing is not None:
            return {
                "id": str(existing.id),
                "invoice_number": existing.invoice_number,
                "status": existing.status,
                "total_cents": existing.total_cents,
                "journal_entry_id": str(existing.journal_entry_id) if existing.journal_entry_id else None,
            }

        fx_dto = await MultiCurrencyFxService.get_latest_rate_snapshot(session, currency_code)
        subtotal_cents = 0
        total_tax_cents = 0
        prepared_lines: list[dict[str, Any]] = []
        tax_entries_to_record: list[tuple[Any, int, int]] = []

        for ln in lines:
            line_base = int(
                (Decimal(ln.unit_amount_cents) * ln.quantity).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP
                )
            )
            tax_cents = 0
            tc_obj = None
            if ln.tax_code:
                tc_obj, rate_bps = await TaxEngineService.resolve_effective_tax_rate(
                    session, tax_code_str=ln.tax_code, as_of_date=issue_date, tenant_id=tenant_id
                )
                tax_cents = calculate_line_tax_cents(line_base, rate_bps)
                tax_entries_to_record.append((tc_obj, line_base, tax_cents))
            subtotal_cents += line_base
            total_tax_cents += tax_cents
            prepared_lines.append(
                {
                    "description_en": ln.description_en,
                    "description_ar": ln.description_ar or ln.description_en,
                    "quantity": ln.quantity,
                    "unit_price_cents": ln.unit_amount_cents,
                    "tax_code_id": tc_obj.id if tc_obj else None,
                    "tax_cents": tax_cents,
                    "line_total_cents": line_base + tax_cents,
                    "revenue_account_code": ln.account_code,
                    "line_base_cents": line_base,
                    "tax_gl_code": tc_obj.gl_account_code if tc_obj else GL_VAT_CUSTOMS_PAYABLE,
                }
            )

        total_cents = subtotal_cents + total_tax_cents
        total_local_minor = usd_cents_to_local_minor(total_cents, currency_code, fx_dto.rate_per_usd)
        inv = ArInvoice(
            tenant_id=tenant_id,
            customer_tenant_id=customer_tenant_id,
            shipment_id=shipment_id,
            invoice_number=_doc_no("INV" if doc_type == "INVOICE" else "CRN"),
            doc_type=doc_type,
            status="ISSUED",
            currency_code=currency_code,
            fx_rate_to_usd=fx_dto.rate_per_usd,
            issue_date=issue_date,
            due_date=due_date,
            subtotal_cents=subtotal_cents,
            tax_cents=total_tax_cents,
            total_cents=total_cents,
            total_local_minor=total_local_minor,
            paid_cents=0,
            paid_local_minor=0,
            idempotency_key=idem,
        )
        session.add(inv)
        await session.flush()

        for pl in prepared_lines:
            session.add(
                ArInvoiceLine(
                    invoice_id=inv.id,
                    description_en=pl["description_en"],
                    description_ar=pl["description_ar"],
                    quantity=pl["quantity"],
                    unit_price_cents=pl["unit_price_cents"],
                    tax_code_id=pl["tax_code_id"],
                    tax_cents=pl["tax_cents"],
                    line_total_cents=pl["line_total_cents"],
                    revenue_account_code=pl["revenue_account_code"],
                )
            )

        is_credit_note = doc_type == "CREDIT_NOTE"
        je_lines: list[JournalLineInput] = []
        if not is_credit_note:
            je_lines.append(
                JournalLineInput(
                    account_code=GL_ACCOUNTS_RECEIVABLE,
                    debit_cents=total_cents,
                    tenant_id=tenant_id or customer_tenant_id,
                    memo=f"AR Invoice {inv.invoice_number}",
                )
            )
            for pl in prepared_lines:
                je_lines.append(
                    JournalLineInput(
                        account_code=pl["revenue_account_code"],
                        credit_cents=pl["line_base_cents"],
                        tenant_id=tenant_id or customer_tenant_id,
                        memo=pl["description_en"][:200],
                    )
                )
                if pl["tax_cents"] > 0:
                    je_lines.append(
                        JournalLineInput(
                            account_code=pl["tax_gl_code"],
                            credit_cents=pl["tax_cents"],
                            tenant_id=tenant_id or customer_tenant_id,
                            memo=f"Output VAT on {inv.invoice_number}",
                        )
                    )
        else:
            je_lines.append(
                JournalLineInput(
                    account_code=GL_ACCOUNTS_RECEIVABLE,
                    credit_cents=total_cents,
                    tenant_id=tenant_id or customer_tenant_id,
                    memo=f"AR Credit Note {inv.invoice_number}",
                )
            )
            for pl in prepared_lines:
                je_lines.append(
                    JournalLineInput(
                        account_code=pl["revenue_account_code"],
                        debit_cents=pl["line_base_cents"],
                        tenant_id=tenant_id or customer_tenant_id,
                        memo=pl["description_en"][:200],
                    )
                )
                if pl["tax_cents"] > 0:
                    je_lines.append(
                        JournalLineInput(
                            account_code=pl["tax_gl_code"],
                            debit_cents=pl["tax_cents"],
                            tenant_id=tenant_id or customer_tenant_id,
                            memo=f"VAT reversal on {inv.invoice_number}",
                        )
                    )

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"je:{idem}",
            reference_type=f"AR_{doc_type}",
            reference_id=inv.id,
            description_en=f"AR {doc_type} {inv.invoice_number}",
            description_ar=f"فاتورة ذمم مدينة {inv.invoice_number}",
            original_currency=currency_code,
            created_by_user_id=actor_user_id,
            entry_date=issue_date,
            tenant_id=tenant_id or customer_tenant_id,
            allow_control_account_posting=True,
            lines=je_lines,
        )
        inv.journal_entry_id = je.id

        for tc_obj, base_c, tax_c in tax_entries_to_record:
            await TaxEngineService.record_tax_ledger_entry(
                session,
                tenant_id=tenant_id or customer_tenant_id,
                tax_code=tc_obj,
                journal_entry_id=je.id,
                source_type=f"AR_{doc_type}",
                source_id=inv.id,
                taxable_base_cents=-base_c if is_credit_note else base_c,
                tax_amount_cents=-tax_c if is_credit_note else tax_c,
                tax_date=issue_date,
            )

        await session.flush()
        return {
            "id": str(inv.id),
            "invoice_number": inv.invoice_number,
            "doc_type": inv.doc_type,
            "status": inv.status,
            "currency_code": inv.currency_code.value,
            "fx_rate_to_usd": str(inv.fx_rate_to_usd),
            "subtotal_cents": inv.subtotal_cents,
            "tax_cents": inv.tax_cents,
            "total_cents": inv.total_cents,
            "total_local_minor": inv.total_local_minor,
            "journal_entry_id": str(je.id),
            "entry_number": je.entry_number,
        }

    @classmethod
    async def allocate_ar_receipt(
        cls,
        session: AsyncSession,
        *,
        invoice_id: uuid.UUID,
        received_local_minor: int,
        receipt_date: date,
        cash_account_code: str = GL_OPERATING_CASH,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Allocate customer receipt to an AR invoice and post IAS 21 Realized FX Gain/Loss."""
        inv = await session.scalar(
            select(ArInvoice).where(ArInvoice.id == invoice_id).with_for_update()
        )
        if inv is None:
            raise AccountingError(f"AR invoice {invoice_id} not found.")
        if inv.status in {"PAID", "VOID"}:
            raise AccountingError(f"Cannot allocate receipt to invoice in status {inv.status}.")
        if received_local_minor <= 0:
            raise AccountingError("received_local_minor must be strictly positive.")

        open_local = inv.total_local_minor - inv.paid_local_minor
        if received_local_minor > open_local:
            raise AccountingError(
                f"Receipt ({received_local_minor}) exceeds open local balance ({open_local})."
            )

        # Historical USD value of the portion being settled
        if received_local_minor == open_local:
            ar_book_usd_cents = inv.total_cents - inv.paid_cents
        else:
            ar_book_usd_cents = local_minor_to_usd_cents(
                received_local_minor, inv.currency_code, inv.fx_rate_to_usd
            )

        spot_fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, inv.currency_code)
        cash_usd_cents = local_minor_to_usd_cents(
            received_local_minor, inv.currency_code, spot_fx.rate_per_usd
        )
        fx_diff = cash_usd_cents - ar_book_usd_cents  # >0 gain, <0 loss

        je_lines: list[JournalLineInput] = [
            JournalLineInput(
                account_code=cash_account_code,
                debit_cents=cash_usd_cents,
                tenant_id=inv.tenant_id or inv.customer_tenant_id,
                memo=f"Receipt for {inv.invoice_number}",
            ),
            JournalLineInput(
                account_code=GL_ACCOUNTS_RECEIVABLE,
                credit_cents=ar_book_usd_cents,
                tenant_id=inv.tenant_id or inv.customer_tenant_id,
                memo=f"Clear AR on {inv.invoice_number}",
            ),
        ]
        if fx_diff > 0:
            je_lines.append(
                JournalLineInput(
                    account_code=GL_FX_GAIN_REVENUE,
                    credit_cents=fx_diff,
                    tenant_id=inv.tenant_id or inv.customer_tenant_id,
                    memo=f"Realized FX gain on {inv.invoice_number}",
                )
            )
        elif fx_diff < 0:
            je_lines.append(
                JournalLineInput(
                    account_code=GL_FX_CONVERSION_EXPENSE,
                    debit_cents=-fx_diff,
                    tenant_id=inv.tenant_id or inv.customer_tenant_id,
                    memo=f"Realized FX loss on {inv.invoice_number}",
                )
            )

        idem = idempotency_key or f"ar-rcpt:{inv.id}:{uuid.uuid4().hex}"
        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=idem,
            reference_type="AR_RECEIPT",
            reference_id=inv.id,
            description_en=f"AR receipt allocation on {inv.invoice_number}",
            description_ar=f"تحصيل فاتورة {inv.invoice_number}",
            original_currency=inv.currency_code,
            created_by_user_id=actor_user_id,
            entry_date=receipt_date,
            tenant_id=inv.tenant_id or inv.customer_tenant_id,
            allow_control_account_posting=True,
            lines=je_lines,
        )

        inv.paid_cents += ar_book_usd_cents
        inv.paid_local_minor += received_local_minor
        inv.status = "PAID" if inv.paid_cents >= inv.total_cents else "PARTIALLY_PAID"

        alloc = PaymentAllocation(
            tenant_id=inv.tenant_id or inv.customer_tenant_id,
            direction="AR_RECEIPT",
            ar_invoice_id=inv.id,
            payment_journal_entry_id=je.id,
            allocated_usd_cents=ar_book_usd_cents,
            allocated_local_minor=received_local_minor,
            settlement_fx_rate=spot_fx.rate_per_usd,
            realized_fx_gain_loss_cents=fx_diff,
        )
        session.add(alloc)
        await session.flush()

        return {
            "allocation_id": str(alloc.id),
            "invoice_id": str(inv.id),
            "invoice_status": inv.status,
            "cash_usd_cents": cash_usd_cents,
            "ar_cleared_usd_cents": ar_book_usd_cents,
            "realized_fx_gain_loss_cents": fx_diff,
            "journal_entry_id": str(je.id),
        }

    @classmethod
    async def create_and_approve_ap_bill(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        vendor_tenant_id: uuid.UUID,
        vendor_invoice_number: str,
        bill_date: date,
        due_date: date,
        currency_code: CurrencyCode,
        lines: list[SubledgerLineInput],
        procurement_order_id: str | None = None,
        shipment_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Create & approve an AP bill with duplicate invoice detection, 3-way PO/GRN match, VAT & WHT."""
        if not lines:
            raise AccountingError("AP bill requires at least one line.")
        clean_vinv = vendor_invoice_number.strip()
        dup = await session.scalar(
            select(ApBill).where(
                ApBill.vendor_tenant_id == vendor_tenant_id,
                ApBill.vendor_invoice_number == clean_vinv,
                ApBill.tenant_id == tenant_id if tenant_id else ApBill.tenant_id.is_(None),
            )
        )
        if dup is not None:
            raise DuplicateVendorInvoiceError(
                f"Duplicate vendor invoice '{clean_vinv}' already exists as bill {dup.bill_number}."
            )

        fx_dto = await MultiCurrencyFxService.get_latest_rate_snapshot(session, currency_code)
        subtotal_cents = 0
        total_tax_cents = 0
        total_wht_cents = 0
        prepared_lines: list[dict[str, Any]] = []
        tax_entries_to_record: list[tuple[Any, int, int]] = []

        for ln in lines:
            line_base = int(
                (Decimal(ln.unit_amount_cents) * ln.quantity).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP
                )
            )
            tax_cents = 0
            wht_cents = 0
            tc_obj = None
            if ln.tax_code:
                tc_obj, rate_bps = await TaxEngineService.resolve_effective_tax_rate(
                    session, tax_code_str=ln.tax_code, as_of_date=bill_date, tenant_id=tenant_id
                )
                tax_cents = calculate_line_tax_cents(line_base, rate_bps)
                tax_entries_to_record.append((tc_obj, line_base, tax_cents))
            wht_obj = None
            if ln.wht_code:
                wht_obj, wht_bps = await TaxEngineService.resolve_effective_tax_rate(
                    session, tax_code_str=ln.wht_code, as_of_date=bill_date, tenant_id=tenant_id
                )
                wht_cents = calculate_line_tax_cents(line_base, wht_bps)
                tax_entries_to_record.append((wht_obj, line_base, wht_cents))

            subtotal_cents += line_base
            total_tax_cents += tax_cents
            total_wht_cents += wht_cents
            prepared_lines.append(
                {
                    "description_en": ln.description_en,
                    "description_ar": ln.description_ar or ln.description_en,
                    "quantity": ln.quantity,
                    "unit_cost_cents": ln.unit_amount_cents,
                    "tax_code_id": tc_obj.id if tc_obj else None,
                    "tax_cents": tax_cents,
                    "wht_cents": wht_cents,
                    "line_total_cents": line_base + tax_cents,
                    "expense_account_code": ln.account_code,
                    "line_base_cents": line_base,
                    "tax_gl_code": tc_obj.gl_account_code if tc_obj else GL_VAT_CUSTOMS_PAYABLE,
                    "wht_gl_code": wht_obj.gl_account_code if wht_obj else GL_WHT_PAYABLE,
                }
            )

        total_cents = subtotal_cents + total_tax_cents
        match_status = "NOT_REQUIRED"
        if procurement_order_id:
            po = await session.scalar(
                select(ProcurementOrderRecord).where(ProcurementOrderRecord.id == procurement_order_id)
            )
            if po is None:
                raise ThreeWayMatchError(f"Procurement Order {procurement_order_id} not found for 3-way match.")
            if not (po.grn_reference or "").strip():
                raise ThreeWayMatchError(
                    f"3-way match blocked: PO {po.po_number} has no Goods Receipt Note (GRN) recorded."
                )
            if total_cents > po.total_amount_cents:
                raise ThreeWayMatchError(
                    f"3-way match variance blocked: AP bill ({total_cents}¢) exceeds PO {po.po_number} ({po.total_amount_cents}¢)."
                )
            match_status = "MATCHED"

        net_ap_payable_cents = total_cents - total_wht_cents
        if net_ap_payable_cents <= 0:
            raise AccountingError("WHT deduction cannot equal or exceed AP bill total.")

        total_local_minor = usd_cents_to_local_minor(net_ap_payable_cents, currency_code, fx_dto.rate_per_usd)
        idem = idempotency_key or f"ap-bill:{vendor_tenant_id}:{clean_vinv}"
        bill = ApBill(
            tenant_id=tenant_id,
            vendor_tenant_id=vendor_tenant_id,
            procurement_order_id=procurement_order_id,
            shipment_id=shipment_id,
            vendor_invoice_number=clean_vinv,
            bill_number=_doc_no("BILL"),
            doc_type="BILL",
            status="APPROVED",
            three_way_match_status=match_status,
            currency_code=currency_code,
            fx_rate_to_usd=fx_dto.rate_per_usd,
            bill_date=bill_date,
            due_date=due_date,
            subtotal_cents=subtotal_cents,
            tax_cents=total_tax_cents,
            wht_cents=total_wht_cents,
            total_cents=net_ap_payable_cents,
            total_local_minor=total_local_minor,
            paid_cents=0,
            paid_local_minor=0,
            idempotency_key=idem,
        )
        session.add(bill)
        await session.flush()

        je_lines: list[JournalLineInput] = []
        for pl in prepared_lines:
            session.add(
                ApBillLine(
                    bill_id=bill.id,
                    description_en=pl["description_en"],
                    description_ar=pl["description_ar"],
                    quantity=pl["quantity"],
                    unit_cost_cents=pl["unit_cost_cents"],
                    tax_code_id=pl["tax_code_id"],
                    tax_cents=pl["tax_cents"],
                    wht_cents=pl["wht_cents"],
                    line_total_cents=pl["line_total_cents"],
                    expense_account_code=pl["expense_account_code"],
                )
            )
            je_lines.append(
                JournalLineInput(
                    account_code=pl["expense_account_code"],
                    debit_cents=pl["line_base_cents"],
                    tenant_id=tenant_id or vendor_tenant_id,
                    memo=pl["description_en"][:200],
                )
            )
            if pl["tax_cents"] > 0:
                je_lines.append(
                    JournalLineInput(
                        account_code=pl["tax_gl_code"],
                        debit_cents=pl["tax_cents"],
                        tenant_id=tenant_id or vendor_tenant_id,
                        memo=f"Input VAT on {bill.bill_number}",
                    )
                )

        je_lines.append(
            JournalLineInput(
                account_code=GL_CARRIER_PAYABLES,
                credit_cents=net_ap_payable_cents,
                tenant_id=tenant_id or vendor_tenant_id,
                memo=f"AP Bill {bill.bill_number} (vendor inv {clean_vinv})",
            )
        )
        if total_wht_cents > 0:
            je_lines.append(
                JournalLineInput(
                    account_code=GL_WHT_PAYABLE,
                    credit_cents=total_wht_cents,
                    tenant_id=tenant_id or vendor_tenant_id,
                    memo=f"WHT payable on {bill.bill_number}",
                )
            )

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"je:{idem}",
            reference_type="AP_BILL",
            reference_id=bill.id,
            description_en=f"AP Bill {bill.bill_number} ({clean_vinv})",
            description_ar=f"فاتورة مورد/ناقل {bill.bill_number}",
            original_currency=currency_code,
            created_by_user_id=actor_user_id,
            entry_date=bill_date,
            tenant_id=tenant_id or vendor_tenant_id,
            allow_control_account_posting=True,
            lines=je_lines,
        )
        bill.journal_entry_id = je.id

        for tc_obj, base_c, tax_c in tax_entries_to_record:
            await TaxEngineService.record_tax_ledger_entry(
                session,
                tenant_id=tenant_id or vendor_tenant_id,
                tax_code=tc_obj,
                journal_entry_id=je.id,
                source_type="AP_BILL",
                source_id=bill.id,
                taxable_base_cents=base_c,
                tax_amount_cents=tax_c,
                tax_date=bill_date,
            )

        await session.flush()
        return {
            "id": str(bill.id),
            "bill_number": bill.bill_number,
            "vendor_invoice_number": bill.vendor_invoice_number,
            "status": bill.status,
            "three_way_match_status": bill.three_way_match_status,
            "subtotal_cents": bill.subtotal_cents,
            "tax_cents": bill.tax_cents,
            "wht_cents": bill.wht_cents,
            "net_payable_cents": bill.total_cents,
            "journal_entry_id": str(je.id),
        }

    @staticmethod
    def _bucket_for_days_past_due(days_overdue: int) -> str:
        if days_overdue <= 0:
            return "CURRENT"
        if days_overdue <= 30:
            return "1_30"
        if days_overdue <= 60:
            return "31_60"
        if days_overdue <= 90:
            return "61_90"
        return "90_PLUS"

    @classmethod
    async def build_aging_report(
        cls,
        session: AsyncSession,
        *,
        kind: str,  # "AR" or "AP"
        as_of_date: date,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Compute AR or AP aging buckets (CURRENT, 1_30, 31_60, 61_90, 90_PLUS) from open balances."""
        buckets = {"CURRENT": 0, "1_30": 0, "31_60": 0, "61_90": 0, "90_PLUS": 0}
        items: list[dict[str, Any]] = []

        if kind == "AR":
            stmt = select(ArInvoice).where(ArInvoice.status.in_(["ISSUED", "PARTIALLY_PAID"]))
            if tenant_id is not None:
                stmt = stmt.where(ArInvoice.tenant_id == tenant_id)
            rows = (await session.scalars(stmt)).all()
            for row in rows:
                open_c = row.total_cents - row.paid_cents
                if open_c <= 0:
                    continue
                days_over = (as_of_date - row.due_date).days
                b = cls._bucket_for_days_past_due(days_over)
                buckets[b] += open_c
                items.append(
                    {
                        "id": str(row.id),
                        "number": row.invoice_number,
                        "counterparty_tenant_id": str(row.customer_tenant_id),
                        "due_date": row.due_date.isoformat(),
                        "days_overdue": max(0, days_over),
                        "bucket": b,
                        "open_cents": open_c,
                    }
                )
        else:
            stmt = select(ApBill).where(ApBill.status.in_(["APPROVED", "PARTIALLY_PAID"]))
            if tenant_id is not None:
                stmt = stmt.where(ApBill.tenant_id == tenant_id)
            rows = (await session.scalars(stmt)).all()
            for row in rows:
                open_c = row.total_cents - row.paid_cents
                if open_c <= 0:
                    continue
                days_over = (as_of_date - row.due_date).days
                b = cls._bucket_for_days_past_due(days_over)
                buckets[b] += open_c
                items.append(
                    {
                        "id": str(row.id),
                        "number": row.bill_number,
                        "counterparty_tenant_id": str(row.vendor_tenant_id),
                        "due_date": row.due_date.isoformat(),
                        "days_overdue": max(0, days_over),
                        "bucket": b,
                        "open_cents": open_c,
                    }
                )

        return {
            "kind": kind,
            "as_of_date": as_of_date.isoformat(),
            "buckets_cents": buckets,
            "total_open_cents": sum(buckets.values()),
            "items": items,
        }
