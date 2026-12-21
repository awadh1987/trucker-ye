"""Phase 2 — Bank Accounts, Transfers, Statement Import (CSV) & Auto-Matching Reconciliation."""

from __future__ import annotations

import csv
import hashlib
import io
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    JournalLineInput,
)
from apps.api_python.currency_and_accounting_v2 import (
    MultiCurrencyFxService,
    local_minor_to_usd_cents,
)
from apps.api_python.models import (
    BankAccount,
    BankReconciliation,
    BankStatementImport,
    BankStatementLine,
    CurrencyCode,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
)


class DuplicateStatementImportError(AccountingError):
    """Raised when an identical bank statement file (SHA-256) was already imported."""


class ReconciliationUnbalancedError(AccountingError):
    """Raised when finalizing a bank reconciliation with non-zero unreconciled difference."""


class BankReconciliationService:
    """Cash & Bank account registry, statement ingestion, auto-matching, and sign-off."""

    @staticmethod
    async def create_bank_account(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        gl_account_code: str,
        bank_name: str,
        account_name: str,
        iban_masked: str,
        currency_code: CurrencyCode = CurrencyCode.USD,
        swift_code: str | None = None,
        is_escrow_trust: bool = False,
    ) -> dict[str, Any]:
        gl = await session.scalar(
            select(GlAccount).where(GlAccount.account_code == gl_account_code.strip())
        )
        if gl is None:
            raise AccountingError(f"GL account '{gl_account_code}' not found.")
        acct = BankAccount(
            tenant_id=tenant_id,
            gl_account_id=gl.id,
            bank_name=bank_name.strip(),
            account_name=account_name.strip(),
            iban_masked=iban_masked.strip(),
            swift_code=swift_code.strip() if swift_code else None,
            currency_code=currency_code,
            is_escrow_trust=is_escrow_trust,
            is_active=True,
        )
        session.add(acct)
        await session.flush()
        return {
            "id": str(acct.id),
            "bank_name": acct.bank_name,
            "account_name": acct.account_name,
            "gl_account_code": gl.account_code,
            "currency_code": acct.currency_code.value,
            "is_escrow_trust": acct.is_escrow_trust,
        }

    @staticmethod
    async def list_bank_accounts(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
    ) -> list[dict[str, Any]]:
        """List active bank/wallet sub-ledger accounts with live GL balances & recon status."""
        stmt = (
            select(BankAccount, GlAccount)
            .join(GlAccount, GlAccount.id == BankAccount.gl_account_id)
            .where(BankAccount.is_active.is_(True))
            .order_by(BankAccount.is_escrow_trust.desc(), BankAccount.bank_name.asc())
        )
        if tenant_id is not None:
            stmt = stmt.where(BankAccount.tenant_id == tenant_id)

        rows = (await session.execute(stmt)).all()
        items: list[dict[str, Any]] = []
        for acct, gl in rows:
            gl_stmt = (
                select(JournalLine.debit_cents, JournalLine.credit_cents)
                .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
                .where(
                    JournalLine.gl_account_id == acct.gl_account_id,
                    JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                )
            )
            if tenant_id is not None:
                gl_stmt = gl_stmt.where(JournalLine.tenant_id == tenant_id)
            gl_lines = (await session.execute(gl_stmt)).all()
            gl_balance_cents = sum(int(dr) - int(cr) for dr, cr in gl_lines)

            unmatched_rows = (
                await session.scalars(
                    select(BankStatementLine.id).where(
                        BankStatementLine.bank_account_id == acct.id,
                        BankStatementLine.match_status == "UNMATCHED",
                    )
                )
            ).all()

            last_recon = await session.scalar(
                select(BankReconciliation)
                .where(
                    BankReconciliation.bank_account_id == acct.id,
                    BankReconciliation.status == "RECONCILED",
                )
                .order_by(BankReconciliation.as_of_date.desc())
                .limit(1)
            )

            items.append(
                {
                    "id": str(acct.id),
                    "tenant_id": str(acct.tenant_id) if acct.tenant_id else None,
                    "bank_name": acct.bank_name,
                    "account_name": acct.account_name,
                    "iban_masked": acct.iban_masked,
                    "swift_code": acct.swift_code,
                    "gl_account_code": gl.account_code,
                    "gl_account_name_en": gl.name_en,
                    "gl_account_name_ar": gl.name_ar,
                    "currency_code": acct.currency_code.value,
                    "is_escrow_trust": bool(acct.is_escrow_trust or gl.account_code == "1010"),
                    "is_active": bool(acct.is_active),
                    "account_type": acct.account_type,
                    "provider_code": acct.provider_code,
                    "party_scope": acct.party_scope,
                    "account_holder_name": acct.account_holder_name,
                    "wallet_phone_or_number": acct.wallet_phone_or_number,
                    "branch_or_agent": acct.branch_or_agent,
                    "transfer_fee_bps": int(acct.transfer_fee_bps or 0),
                    "daily_limit_cents": int(acct.daily_limit_cents or 0),
                    "is_default_receipt": bool(acct.is_default_receipt),
                    "is_default_disbursement": bool(acct.is_default_disbursement),
                    "opening_balance_cents": int(acct.opening_balance_cents or 0),
                    "opening_balance_date": acct.opening_balance_date.isoformat() if acct.opening_balance_date else None,
                    "opening_journal_entry_id": str(acct.opening_journal_entry_id) if acct.opening_journal_entry_id else None,
                    "gl_balance_cents": gl_balance_cents,
                    "unmatched_statement_lines_count": len(unmatched_rows),
                    "last_reconciled_date": last_recon.as_of_date.isoformat() if last_recon else None,
                }
            )
        return items

    @staticmethod
    async def import_csv_statement(
        session: AsyncSession,
        *,
        bank_account_id: uuid.UUID,
        csv_content: str,
        statement_from: date,
        statement_to: date,
        opening_balance_minor: int,
        closing_balance_minor: int,
        actor_user_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Import a CSV bank statement (columns: value_date,amount_minor,counterparty,reference) with SHA-256 dedup."""
        acct = await session.scalar(select(BankAccount).where(BankAccount.id == bank_account_id))
        if acct is None:
            raise AccountingError(f"Bank account {bank_account_id} not found.")

        file_hash = hashlib.sha256(csv_content.encode("utf-8")).hexdigest()
        existing = await session.scalar(
            select(BankStatementImport).where(
                BankStatementImport.bank_account_id == bank_account_id,
                BankStatementImport.file_sha256 == file_hash,
            )
        )
        if existing is not None:
            raise DuplicateStatementImportError(
                f"Duplicate bank statement import blocked (sha256={file_hash[:12]}...)."
            )

        imp = BankStatementImport(
            tenant_id=acct.tenant_id,
            bank_account_id=acct.id,
            format="CSV",
            file_sha256=file_hash,
            statement_from=statement_from,
            statement_to=statement_to,
            opening_balance_minor=opening_balance_minor,
            closing_balance_minor=closing_balance_minor,
            imported_by_user_id=actor_user_id,
        )
        session.add(imp)
        await session.flush()

        reader = csv.DictReader(io.StringIO(csv_content.strip()))
        line_count = 0
        for row in reader:
            raw_date = (row.get("value_date") or row.get("date") or "").strip()
            raw_amt = (row.get("amount_minor") or row.get("amount") or "0").strip()
            if not raw_date:
                continue
            vdate = date.fromisoformat(raw_date)
            amt_minor = int(Decimal(raw_amt))
            session.add(
                BankStatementLine(
                    import_id=imp.id,
                    bank_account_id=acct.id,
                    value_date=vdate,
                    booking_date=vdate,
                    amount_minor=amt_minor,
                    currency_code=acct.currency_code,
                    counterparty=(row.get("counterparty") or "").strip()[:180],
                    reference=(row.get("reference") or "").strip()[:180],
                    match_status="UNMATCHED",
                )
            )
            line_count += 1

        await session.flush()
        return {
            "import_id": str(imp.id),
            "bank_account_id": str(acct.id),
            "file_sha256": file_hash,
            "lines_imported": line_count,
        }

    @staticmethod
    async def auto_match_statement_lines(
        session: AsyncSession,
        *,
        bank_account_id: uuid.UUID,
        date_window_days: int = 3,
    ) -> dict[str, Any]:
        """Auto-match UNMATCHED bank statement lines to unlinked GL journal lines on the bank's GL account."""
        acct = await session.scalar(select(BankAccount).where(BankAccount.id == bank_account_id))
        if acct is None:
            raise AccountingError(f"Bank account {bank_account_id} not found.")

        unmatched = (
            await session.scalars(
                select(BankStatementLine).where(
                    BankStatementLine.bank_account_id == bank_account_id,
                    BankStatementLine.match_status == "UNMATCHED",
                )
            )
        ).all()

        already_matched_ids = set(
            (
                await session.scalars(
                    select(BankStatementLine.matched_journal_line_id).where(
                        BankStatementLine.bank_account_id == bank_account_id,
                        BankStatementLine.matched_journal_line_id.is_not(None),
                    )
                )
            ).all()
        )

        gl_rows = (
            await session.execute(
                select(JournalLine, JournalEntry)
                .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
                .where(
                    JournalLine.gl_account_id == acct.gl_account_id,
                    JournalEntry.status == JournalStatus.POSTED,
                )
            )
        ).all()

        matched_count = 0
        for bsl in unmatched:
            for jl, je in gl_rows:
                if jl.id in already_matched_ids:
                    continue
                signed_gl_minor = (
                    jl.original_amount_minor if jl.debit_cents > 0 else -jl.original_amount_minor
                )
                if signed_gl_minor != bsl.amount_minor:
                    continue
                if abs((je.entry_date - bsl.value_date).days) > date_window_days:
                    continue
                bsl.matched_journal_line_id = jl.id
                bsl.match_status = "AUTO_MATCHED"
                already_matched_ids.add(jl.id)
                matched_count += 1
                break

        await session.flush()
        return {
            "bank_account_id": str(bank_account_id),
            "evaluated": len(unmatched),
            "matched": matched_count,
            "remaining_unmatched": len(unmatched) - matched_count,
        }

    @staticmethod
    async def create_and_finalize_reconciliation(
        session: AsyncSession,
        *,
        bank_account_id: uuid.UUID,
        as_of_date: date,
        statement_ending_balance_minor: int,
        actor_user_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Compute GL vs Statement ending balance and finalize ONLY when unreconciled_diff_cents == 0."""
        acct = await session.scalar(select(BankAccount).where(BankAccount.id == bank_account_id))
        if acct is None:
            raise AccountingError(f"Bank account {bank_account_id} not found.")

        fx_dto = await MultiCurrencyFxService.get_latest_rate_snapshot(session, acct.currency_code)
        stmt_usd_cents = local_minor_to_usd_cents(
            statement_ending_balance_minor, acct.currency_code, fx_dto.rate_per_usd
        )

        gl_rows = (
            await session.execute(
                select(JournalLine, JournalEntry)
                .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
                .where(
                    JournalLine.gl_account_id == acct.gl_account_id,
                    JournalEntry.entry_date <= as_of_date,
                    JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                )
            )
        ).all()
        gl_ending_cents = sum(jl.debit_cents - jl.credit_cents for jl, _ in gl_rows)
        diff_cents = stmt_usd_cents - gl_ending_cents

        recon = BankReconciliation(
            tenant_id=acct.tenant_id,
            bank_account_id=acct.id,
            as_of_date=as_of_date,
            statement_ending_balance_cents=stmt_usd_cents,
            gl_ending_balance_cents=gl_ending_cents,
            unreconciled_diff_cents=diff_cents,
            status="DRAFT",
        )
        session.add(recon)
        await session.flush()

        if diff_cents != 0:
            raise ReconciliationUnbalancedError(
                f"Cannot finalize bank reconciliation: unreconciled difference is {diff_cents} USD cents "
                f"(statement={stmt_usd_cents}¢ vs GL={gl_ending_cents}¢)."
            )

        recon.status = "RECONCILED"
        recon.reconciled_by_user_id = actor_user_id
        recon.reconciled_at = datetime.now(timezone.utc)
        await session.flush()

        return {
            "reconciliation_id": str(recon.id),
            "bank_account_id": str(acct.id),
            "as_of_date": as_of_date.isoformat(),
            "statement_ending_balance_cents": stmt_usd_cents,
            "gl_ending_balance_cents": gl_ending_cents,
            "unreconciled_diff_cents": diff_cents,
            "status": recon.status,
        }

    @staticmethod
    async def post_bank_transfer(
        session: AsyncSession,
        *,
        from_bank_account_id: uuid.UUID,
        to_bank_account_id: uuid.UUID,
        amount_usd_cents: int,
        transfer_date: date,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Post balanced inter-bank cash transfer between two bank accounts' GLs."""
        src = await session.scalar(select(BankAccount).where(BankAccount.id == from_bank_account_id))
        dst = await session.scalar(select(BankAccount).where(BankAccount.id == to_bank_account_id))
        if src is None or dst is None:
            raise AccountingError("Source or destination bank account not found.")
        if src.id == dst.id:
            raise AccountingError("Source and destination bank accounts must be distinct.")
        if (src.tenant_id is not None or dst.tenant_id is not None) and src.tenant_id != dst.tenant_id:
            raise AccountingError(
                "Cross-tenant bank transfer blocked: source and destination accounts belong to different tenants."
            )
        src_gl = await session.scalar(select(GlAccount).where(GlAccount.id == src.gl_account_id))
        dst_gl = await session.scalar(select(GlAccount).where(GlAccount.id == dst.gl_account_id))
        if src_gl is None or dst_gl is None:
            raise AccountingError("Mapped GL account not found.")
        src_is_trust = bool(src.is_escrow_trust or src_gl.account_code == "1010")
        dst_is_trust = bool(dst.is_escrow_trust or dst_gl.account_code == "1010")
        if src_is_trust != dst_is_trust:
            raise AccountingError(
                "Escrow trust cash segregation violation: direct transfer between 1010 Escrow Trust Cash "
                "and Operating Cash is forbidden; use escrow settlement or fuel-advance workflows."
            )
        if amount_usd_cents <= 0:
            raise AccountingError("Transfer amount_usd_cents must be strictly positive.")

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=idempotency_key or f"bank-xfer:{src.id}:{dst.id}:{uuid.uuid4().hex}",
            reference_type="BANK_TRANSFER",
            reference_id=dst.id,
            description_en=f"Bank transfer {src.account_name} -> {dst.account_name}",
            description_ar=f"تحويل بنكي من {src.account_name} إلى {dst.account_name}",
            created_by_user_id=actor_user_id,
            entry_date=transfer_date,
            tenant_id=src.tenant_id,
            lines=[
                JournalLineInput(account_code=dst_gl.account_code, debit_cents=amount_usd_cents, tenant_id=dst.tenant_id, memo="Incoming bank transfer"),
                JournalLineInput(account_code=src_gl.account_code, credit_cents=amount_usd_cents, tenant_id=src.tenant_id, memo="Outgoing bank transfer"),
            ],
        )
        return {"journal_entry_id": str(je.id), "entry_number": je.entry_number, "amount_usd_cents": amount_usd_cents}
