"""Phase 2 — Yemen & GCC Tax Rules Engine (VAT, GST, Exemptions & Withholding Tax).

Enforces deterministic integer USD-cent ROUND_HALF_UP tax calculation, effective-dated rate
resolution, and statutory tax return aggregation backed by `tax_ledger_entries`.
"""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from sqlalchemy import and_, desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import AccountingError
from apps.api_python.models import TaxCode, TaxLedgerEntry, TaxRate


def calculate_line_tax_cents(base_cents: int, rate_bps: int) -> int:
    """Deterministic integer-cent tax calculation using ROUND_HALF_UP (matches TypeScript parity)."""
    if base_cents < 0:
        raise AccountingError("Taxable base_cents cannot be negative.")
    if not (0 <= rate_bps <= 5000):
        raise AccountingError("Tax rate_bps must be between 0 and 5000 (50%).")
    if base_cents == 0 or rate_bps == 0:
        return 0
    exact = (Decimal(base_cents) * Decimal(rate_bps)) / Decimal(10_000)
    return int(exact.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


class TaxEngineService:
    """Async Yemen/GCC VAT & WHT configuration, lookup, ledgering, and reporting service."""

    @staticmethod
    async def resolve_effective_tax_rate(
        session: AsyncSession,
        *,
        tax_code_str: str,
        as_of_date: date,
        tenant_id: uuid.UUID | None = None,
    ) -> tuple[TaxCode, int]:
        """Resolve an active TaxCode and its effective rate_bps for `as_of_date`."""
        code_norm = tax_code_str.strip().upper()
        tc: TaxCode | None = None
        if tenant_id is not None:
            tc = await session.scalar(
                select(TaxCode).where(
                    TaxCode.tenant_id == tenant_id,
                    TaxCode.code == code_norm,
                    TaxCode.is_active.is_(True),
                )
            )
        if tc is None:
            tc = await session.scalar(
                select(TaxCode).where(
                    TaxCode.tenant_id.is_(None),
                    TaxCode.code == code_norm,
                    TaxCode.is_active.is_(True),
                )
            )
        if tc is None:
            raise AccountingError(f"Active tax code '{code_norm}' not found.")

        rate = await session.scalar(
            select(TaxRate)
            .where(
                TaxRate.tax_code_id == tc.id,
                TaxRate.effective_from <= as_of_date,
                or_(TaxRate.effective_to.is_(None), TaxRate.effective_to >= as_of_date),
            )
            .order_by(desc(TaxRate.effective_from))
            .limit(1)
        )
        if rate is None:
            raise AccountingError(
                f"No effective tax rate configured for '{code_norm}' on {as_of_date.isoformat()}."
            )
        return tc, int(rate.rate_bps)

    @staticmethod
    async def create_tax_code_with_rate(
        session: AsyncSession,
        *,
        code: str,
        name_en: str,
        name_ar: str,
        tax_type: str,
        country_iso2: str,
        gl_account_code: str,
        rate_bps: int,
        effective_from: date,
        effective_to: date | None = None,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Create a new tax code or add a new effective-dated rate tier to an existing code."""
        code_norm = code.strip().upper()
        existing = await session.scalar(
            select(TaxCode).where(
                TaxCode.code == code_norm,
                TaxCode.tenant_id == tenant_id if tenant_id else TaxCode.tenant_id.is_(None),
            )
        )
        if existing is None:
            existing = TaxCode(
                tenant_id=tenant_id,
                code=code_norm,
                name_en=name_en.strip(),
                name_ar=name_ar.strip(),
                tax_type=tax_type.strip().upper(),
                country_iso2=country_iso2.strip().upper(),
                gl_account_code=gl_account_code.strip(),
                is_active=True,
            )
            session.add(existing)
            await session.flush()

        rate = TaxRate(
            tax_code_id=existing.id,
            rate_bps=rate_bps,
            effective_from=effective_from,
            effective_to=effective_to,
        )
        session.add(rate)
        await session.flush()
        return {
            "tax_code_id": str(existing.id),
            "code": existing.code,
            "tax_type": existing.tax_type,
            "country_iso2": existing.country_iso2,
            "gl_account_code": existing.gl_account_code,
            "rate_id": str(rate.id),
            "rate_bps": rate.rate_bps,
            "effective_from": rate.effective_from.isoformat(),
            "effective_to": rate.effective_to.isoformat() if rate.effective_to else None,
        }

    @staticmethod
    async def record_tax_ledger_entry(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        tax_code: TaxCode,
        journal_entry_id: uuid.UUID,
        source_type: str,
        source_id: uuid.UUID,
        taxable_base_cents: int,
        tax_amount_cents: int,
        tax_date: date,
    ) -> TaxLedgerEntry:
        """Persist an immutable statutory tax ledger entry linked to a posted journal."""
        entry = TaxLedgerEntry(
            tenant_id=tenant_id,
            tax_code_id=tax_code.id,
            journal_entry_id=journal_entry_id,
            source_type=source_type,
            source_id=source_id,
            taxable_base_cents=taxable_base_cents,
            tax_amount_cents=tax_amount_cents,
            tax_date=tax_date,
            country_iso2=tax_code.country_iso2,
        )
        session.add(entry)
        await session.flush()
        return entry

    @staticmethod
    async def build_tax_return_summary(
        session: AsyncSession,
        *,
        from_date: date,
        to_date: date,
        country_iso2: str | None = None,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Aggregate Output VAT, Input VAT, Net VAT Payable (2200), and WHT Payable (2210)."""
        stmt = (
            select(TaxLedgerEntry, TaxCode)
            .join(TaxCode, TaxCode.id == TaxLedgerEntry.tax_code_id)
            .where(
                and_(
                    TaxLedgerEntry.tax_date >= from_date,
                    TaxLedgerEntry.tax_date <= to_date,
                )
            )
        )
        if country_iso2:
            stmt = stmt.where(TaxLedgerEntry.country_iso2 == country_iso2.strip().upper())
        if tenant_id is not None:
            stmt = stmt.where(TaxLedgerEntry.tenant_id == tenant_id)

        rows = (await session.execute(stmt)).all()
        output_vat_cents = 0
        input_vat_cents = 0
        wht_payable_cents = 0
        exempt_base_cents = 0
        by_code: dict[str, dict[str, Any]] = {}

        for tle, tc in rows:
            bucket = by_code.setdefault(
                tc.code,
                {
                    "code": tc.code,
                    "name_en": tc.name_en,
                    "name_ar": tc.name_ar,
                    "tax_type": tc.tax_type,
                    "country_iso2": tc.country_iso2,
                    "gl_account_code": tc.gl_account_code,
                    "taxable_base_cents": 0,
                    "tax_amount_cents": 0,
                    "entries_count": 0,
                },
            )
            bucket["taxable_base_cents"] += tle.taxable_base_cents
            bucket["tax_amount_cents"] += tle.tax_amount_cents
            bucket["entries_count"] += 1

            if tc.tax_type == "VAT_OUTPUT":
                output_vat_cents += tle.tax_amount_cents
            elif tc.tax_type == "VAT_INPUT":
                input_vat_cents += tle.tax_amount_cents
            elif tc.tax_type == "WHT":
                wht_payable_cents += tle.tax_amount_cents
            elif tc.tax_type in {"EXEMPT", "ZERO_RATED"}:
                exempt_base_cents += tle.taxable_base_cents

        return {
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "country_iso2": country_iso2.upper() if country_iso2 else "ALL",
            "output_vat_cents": output_vat_cents,
            "input_vat_cents": input_vat_cents,
            "net_vat_payable_cents": output_vat_cents - input_vat_cents,
            "wht_payable_cents": wht_payable_cents,
            "exempt_base_cents": exempt_base_cents,
            "breakdown_by_code": list(by_code.values()),
        }
