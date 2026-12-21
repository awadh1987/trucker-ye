"""Trucker OS (trucker-ye.online) — Phase 3 Full Financial Statements, Drill-Down & Export Engine.

Implements IAS 1 & IAS 7 financial statements from PostgreSQL double-entry ledger:
- Classified Balance Sheet (Assets = Liabilities + Equity, Restricted Escrow Cash 1010 disclosure, comparative column)
- Indirect Cash Flow Statement (Operating, Investing, Financing + exact opening/closing cash reconciliation)
- Statement of Changes in Equity (Opening + Net Income + Direct Movements + Closing)
- Account Ledger Detail (opening balance, chronological running balance, source document drill-down)
- Zero-dependency UTF-8 BOM CSV export with formula-injection neutralization
"""

from __future__ import annotations

import csv
import io
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.currency_and_accounting_v2 import (
    MultiCurrencyFxService,
    format_currency_from_usd_cents,
    get_bilingual_account_name,
)
from apps.api_python.models import (
    AccountCategory,
    CurrencyCode,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
    LocaleCode,
    NormalBalance,
)

# IAS 1 Current vs Non-Current & IAS 7 Cash Flow classification maps
CASH_ACCOUNT_CODES = frozenset({"1000", "1010"})
RESTRICTED_CASH_CODES = frozenset({"1010"})
CURRENT_ASSET_CODES = frozenset({"1000", "1010", "1100", "1150", "1190", "1200"})
CURRENT_LIABILITY_CODES = frozenset({"2000", "2100", "2150", "2200", "2210", "2300"})
NON_CASH_OPERATING_CODES = frozenset({"1190", "1590", "1595"})
WORKING_CAPITAL_ASSET_CODES = frozenset({"1100", "1150", "1200"})
WORKING_CAPITAL_LIABILITY_CODES = frozenset({"2000", "2100", "2150", "2200", "2210", "2300"})


def sanitize_csv_cell(val: Any) -> str:
    """Prevent Excel/Sheets CSV formula injection (=, +, -, @, tab, CR)."""
    s = "" if val is None else str(val)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{s}"
    return s


async def _fetch_account_totals(
    session: AsyncSession,
    *,
    as_of_date: date | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
    tenant_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    """Aggregate POSTED/REVERSED journal lines per GL account (strictly excluding DRAFT/PENDING/REJECTED)."""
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
        .where(JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]))
    )
    if as_of_date is not None:
        stmt = stmt.where(JournalEntry.entry_date <= as_of_date)
    if from_date is not None:
        stmt = stmt.where(JournalEntry.entry_date >= from_date)
    if to_date is not None:
        stmt = stmt.where(JournalEntry.entry_date <= to_date)
    if tenant_id is not None:
        stmt = stmt.where(JournalLine.tenant_id == tenant_id)

    stmt = stmt.group_by(
        GlAccount.id,
        GlAccount.account_code,
        GlAccount.name_en,
        GlAccount.name_ar,
        GlAccount.category,
        GlAccount.normal_balance,
    ).order_by(GlAccount.account_code.asc())

    rows = (await session.execute(stmt)).all()
    results: list[dict[str, Any]] = []
    for r in rows:
        dr = int(r.sum_dr or 0)
        cr = int(r.sum_cr or 0)
        # Signed natural balance by category:
        # ASSET/EXPENSE: positive = debit - credit (note: contra-asset 1190 has credit normal balance -> negative asset!)
        # LIABILITY/EQUITY/REVENUE: positive = credit - debit
        if r.category in {AccountCategory.ASSET, AccountCategory.EXPENSE}:
            signed_cents = dr - cr
        else:
            signed_cents = cr - dr
        results.append(
            {
                "account_id": str(r.id),
                "account_code": r.account_code,
                "name_en": r.name_en,
                "name_ar": r.name_ar,
                "category": r.category.value,
                "normal_balance": r.normal_balance.value,
                "debit_cents": dr,
                "credit_cents": cr,
                "balance_cents": signed_cents,
            }
        )
    return results


class FinancialStatementsService:
    """IAS 1 / IAS 7 financial statement generator & account ledger drill-down engine."""

    @classmethod
    async def build_balance_sheet(
        cls,
        session: AsyncSession,
        *,
        as_of_date: date | None = None,
        comparative_date: date | None = None,
        tenant_id: uuid.UUID | None = None,
        display_currency: CurrencyCode = CurrencyCode.USD,
        locale: LocaleCode = LocaleCode.EN,
    ) -> dict[str, Any]:
        target_date = as_of_date or datetime.now(timezone.utc).date()
        fx_snap = await MultiCurrencyFxService.get_latest_rate_snapshot(session, display_currency)
        fx_rate = fx_snap.rate_per_usd

        def fmt(cents: int) -> str:
            return format_currency_from_usd_cents(cents, display_currency, fx_rate, locale)

        rows = await _fetch_account_totals(session, as_of_date=target_date, tenant_id=tenant_id)
        comp_map: dict[str, int] = {}
        comp_unclosed_net_income = 0
        if comparative_date is not None:
            comp_rows = await _fetch_account_totals(
                session, as_of_date=comparative_date, tenant_id=tenant_id
            )
            for cr in comp_rows:
                if cr["category"] == "REVENUE":
                    comp_unclosed_net_income += cr["balance_cents"]
                elif cr["category"] == "EXPENSE":
                    comp_unclosed_net_income -= cr["balance_cents"]
                else:
                    comp_map[cr["account_code"]] = cr["balance_cents"]

        current_assets: list[dict[str, Any]] = []
        non_current_assets: list[dict[str, Any]] = []
        current_liabilities: list[dict[str, Any]] = []
        non_current_liabilities: list[dict[str, Any]] = []
        equity_lines: list[dict[str, Any]] = []

        unclosed_net_income_cents = 0
        restricted_escrow_cash_cents = 0
        unrestricted_operating_cash_cents = 0

        for r in rows:
            code = r["account_code"]
            bal = int(r["balance_cents"])
            comp_bal = comp_map.get(code, 0) if comparative_date else None
            if r["category"] == "REVENUE":
                unclosed_net_income_cents += bal
                continue
            if r["category"] == "EXPENSE":
                unclosed_net_income_cents -= bal
                continue

            if code == "1000":
                unrestricted_operating_cash_cents += bal
            elif code == "1010":
                restricted_escrow_cash_cents += bal

            item: dict[str, Any] = {
                "account_code": code,
                "account_name": r["name_ar"] if locale == LocaleCode.AR else r["name_en"],
                "account_name_en": r["name_en"],
                "account_name_ar": r["name_ar"],
                "is_restricted_cash": code in RESTRICTED_CASH_CODES,
                "balance_cents": bal,
                "display_balance": fmt(bal),
            }
            if comparative_date is not None and comp_bal is not None:
                item["comparative_balance_cents"] = comp_bal
                item["variance_cents"] = bal - comp_bal

            if r["category"] == "ASSET":
                if code in CURRENT_ASSET_CODES or code.startswith("10") or code.startswith("11") or code.startswith("12"):
                    current_assets.append(item)
                else:
                    non_current_assets.append(item)
            elif r["category"] == "LIABILITY":
                if code in CURRENT_LIABILITY_CODES or code.startswith("20") or code.startswith("21") or code.startswith("22") or code.startswith("23"):
                    current_liabilities.append(item)
                else:
                    non_current_liabilities.append(item)
            elif r["category"] == "EQUITY":
                equity_lines.append(item)

        # Include unclosed current-period net income in Equity so Assets == Liabilities + Equity holds at any date
        if unclosed_net_income_cents != 0 or (comparative_date is not None and comp_unclosed_net_income != 0):
            cy_item: dict[str, Any] = {
                "account_code": "CURRENT_PERIOD_NET_INCOME",
                "account_name": "صافي ربح / (خسارة) الفترة الجارية غير المقفل"
                if locale == LocaleCode.AR
                else "Current-Period Unclosed Net Income / (Loss)",
                "account_name_en": "Current-Period Unclosed Net Income / (Loss)",
                "account_name_ar": "صافي ربح / (خسارة) الفترة الجارية غير المقفل",
                "is_restricted_cash": False,
                "balance_cents": unclosed_net_income_cents,
                "display_balance": fmt(unclosed_net_income_cents),
            }
            if comparative_date is not None:
                cy_item["comparative_balance_cents"] = comp_unclosed_net_income
                cy_item["variance_cents"] = unclosed_net_income_cents - comp_unclosed_net_income
            equity_lines.append(cy_item)

        total_current_assets = sum(i["balance_cents"] for i in current_assets)
        total_non_current_assets = sum(i["balance_cents"] for i in non_current_assets)
        total_assets = total_current_assets + total_non_current_assets

        total_current_liabilities = sum(i["balance_cents"] for i in current_liabilities)
        total_non_current_liabilities = sum(i["balance_cents"] for i in non_current_liabilities)
        total_liabilities = total_current_liabilities + total_non_current_liabilities

        total_equity = sum(i["balance_cents"] for i in equity_lines)
        total_liabilities_and_equity = total_liabilities + total_equity

        return {
            "report_type": "BALANCE_SHEET",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "as_of_date": target_date.isoformat(),
            "comparative_date": comparative_date.isoformat() if comparative_date else None,
            "locale": locale.value,
            "display_currency": display_currency.value,
            "fx_rate_per_usd": str(fx_rate),
            "accounting_equation_balanced": total_assets == total_liabilities_and_equity,
            "imbalance_cents": total_assets - total_liabilities_and_equity,
            "cash_disclosure": {
                "unrestricted_operating_cash_1000_cents": unrestricted_operating_cash_cents,
                "restricted_escrow_trust_cash_1010_cents": restricted_escrow_cash_cents,
                "total_cash_and_equivalents_cents": unrestricted_operating_cash_cents + restricted_escrow_cash_cents,
            },
            "sections": {
                "current_assets": current_assets,
                "non_current_assets": non_current_assets,
                "current_liabilities": current_liabilities,
                "non_current_liabilities": non_current_liabilities,
                "equity": equity_lines,
            },
            "totals": {
                "total_current_assets_cents": total_current_assets,
                "total_non_current_assets_cents": total_non_current_assets,
                "total_assets_cents": total_assets,
                "total_current_liabilities_cents": total_current_liabilities,
                "total_non_current_liabilities_cents": total_non_current_liabilities,
                "total_liabilities_cents": total_liabilities,
                "total_equity_cents": total_equity,
                "total_liabilities_and_equity_cents": total_liabilities_and_equity,
                "display_total_assets": fmt(total_assets),
                "display_total_liabilities": fmt(total_liabilities),
                "display_total_equity": fmt(total_equity),
            },
        }

    @classmethod
    async def build_cash_flow_statement(
        cls,
        session: AsyncSession,
        *,
        from_date: date,
        to_date: date,
        tenant_id: uuid.UUID | None = None,
        display_currency: CurrencyCode = CurrencyCode.USD,
        locale: LocaleCode = LocaleCode.EN,
    ) -> dict[str, Any]:
        """IAS 7 Indirect Cash Flow Statement reconciling exact opening -> closing cash (1000 + 1010)."""
        fx_snap = await MultiCurrencyFxService.get_latest_rate_snapshot(session, display_currency)
        fx_rate = fx_snap.rate_per_usd

        def fmt(cents: int) -> str:
            return format_currency_from_usd_cents(cents, display_currency, fx_rate, locale)

        # Opening balances strictly before from_date
        prior_date = date.fromordinal(from_date.toordinal() - 1)
        opening_rows = await _fetch_account_totals(session, as_of_date=prior_date, tenant_id=tenant_id)
        closing_rows = await _fetch_account_totals(session, as_of_date=to_date, tenant_id=tenant_id)
        period_rows = await _fetch_account_totals(
            session, from_date=from_date, to_date=to_date, tenant_id=tenant_id
        )

        open_map = {r["account_code"]: r["balance_cents"] for r in opening_rows}
        close_map = {r["account_code"]: r["balance_cents"] for r in closing_rows}
        meta_map = {r["account_code"]: r for r in (closing_rows + opening_rows + period_rows)}

        opening_operating_cash = open_map.get("1000", 0)
        opening_escrow_cash = open_map.get("1010", 0)
        opening_cash_cents = opening_operating_cash + opening_escrow_cash

        closing_operating_cash = close_map.get("1000", 0)
        closing_escrow_cash = close_map.get("1010", 0)
        closing_cash_cents = closing_operating_cash + closing_escrow_cash

        # Period Net Income (excluding YEAR_END_CLOSE transfer entries so closing doesn't distort P&L cash flow)
        rev_exp_stmt = (
            select(
                GlAccount.category,
                func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_dr"),
                func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_cr"),
            )
            .join(JournalLine, JournalLine.gl_account_id == GlAccount.id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                GlAccount.category.in_([AccountCategory.REVENUE, AccountCategory.EXPENSE]),
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.reference_type != "YEAR_END_CLOSE",
                JournalEntry.entry_date >= from_date,
                JournalEntry.entry_date <= to_date,
            )
            .group_by(GlAccount.category)
        )
        if tenant_id is not None:
            rev_exp_stmt = rev_exp_stmt.where(JournalLine.tenant_id == tenant_id)

        net_income_cents = 0
        for row in (await session.execute(rev_exp_stmt)).all():
            dr = int(row.sum_dr or 0)
            cr = int(row.sum_cr or 0)
            if row.category == AccountCategory.REVENUE:
                net_income_cents += cr - dr
            else:
                net_income_cents -= dr - cr

        operating_items: list[dict[str, Any]] = [
            {
                "code": "NET_INCOME",
                "label_en": "Net Income / (Loss)",
                "label_ar": "صافي الربح / (الخسارة)",
                "amount_cents": net_income_cents,
                "display_amount": fmt(net_income_cents),
            }
        ]
        investing_items: list[dict[str, Any]] = []
        financing_items: list[dict[str, Any]] = []

        all_bs_codes = sorted(
            {
                code
                for code, m in meta_map.items()
                if m["category"] in {"ASSET", "LIABILITY", "EQUITY"} and code not in CASH_ACCOUNT_CODES
            }
        )

        # Compute cash impact of every non-cash balance sheet account change
        # Asset increase -> cash outflow (-delta); Liability/Equity increase -> cash inflow (+delta)
        # For Equity 3000, subtract any YEAR_END_CLOSE net income transfer already captured in net_income_cents!
        yec_equity_stmt = (
            select(
                func.coalesce(func.sum(JournalLine.credit_cents - JournalLine.debit_cents), 0)
            )
            .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                GlAccount.account_code == "3000",
                JournalEntry.reference_type == "YEAR_END_CLOSE",
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.entry_date >= from_date,
                JournalEntry.entry_date <= to_date,
            )
        )
        if tenant_id is not None:
            yec_equity_stmt = yec_equity_stmt.where(JournalLine.tenant_id == tenant_id)
        yec_3000_transfer = int((await session.scalar(yec_equity_stmt)) or 0)

        for code in all_bs_codes:
            meta = meta_map[code]
            delta = close_map.get(code, 0) - open_map.get(code, 0)
            if code == "3000":
                delta -= yec_3000_transfer
            if delta == 0:
                continue

            cat = meta["category"]
            cash_effect = -delta if cat == "ASSET" else delta
            entry = {
                "code": code,
                "label_en": f"Change in {meta['name_en']} ({code})",
                "label_ar": f"التغير في {meta['name_ar']} ({code})",
                "amount_cents": cash_effect,
                "display_amount": fmt(cash_effect),
            }
            if code in NON_CASH_OPERATING_CODES or code in WORKING_CAPITAL_ASSET_CODES or code in WORKING_CAPITAL_LIABILITY_CODES:
                operating_items.append(entry)
            elif cat == "ASSET":
                investing_items.append(entry)
            else:
                financing_items.append(entry)

        operating_cash_flow_cents = sum(i["amount_cents"] for i in operating_items)
        investing_cash_flow_cents = sum(i["amount_cents"] for i in investing_items)
        financing_cash_flow_cents = sum(i["amount_cents"] for i in financing_items)
        net_change_in_cash_cents = (
            operating_cash_flow_cents + investing_cash_flow_cents + financing_cash_flow_cents
        )
        computed_closing_cash_cents = opening_cash_cents + net_change_in_cash_cents

        return {
            "report_type": "CASH_FLOW_INDIRECT",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "locale": locale.value,
            "display_currency": display_currency.value,
            "fx_rate_per_usd": str(fx_rate),
            "is_reconciled": computed_closing_cash_cents == closing_cash_cents,
            "reconciliation_diff_cents": closing_cash_cents - computed_closing_cash_cents,
            "operating_activities": {
                "items": operating_items,
                "net_cash_cents": operating_cash_flow_cents,
                "display_net_cash": fmt(operating_cash_flow_cents),
            },
            "investing_activities": {
                "items": investing_items,
                "net_cash_cents": investing_cash_flow_cents,
                "display_net_cash": fmt(investing_cash_flow_cents),
            },
            "financing_activities": {
                "items": financing_items,
                "net_cash_cents": financing_cash_flow_cents,
                "display_net_cash": fmt(financing_cash_flow_cents),
            },
            "summary": {
                "opening_cash_cents": opening_cash_cents,
                "opening_operating_cash_1000_cents": opening_operating_cash,
                "opening_restricted_escrow_1010_cents": opening_escrow_cash,
                "net_change_in_cash_cents": net_change_in_cash_cents,
                "closing_cash_cents": closing_cash_cents,
                "closing_operating_cash_1000_cents": closing_operating_cash,
                "closing_restricted_escrow_1010_cents": closing_escrow_cash,
                "display_opening_cash": fmt(opening_cash_cents),
                "display_net_change": fmt(net_change_in_cash_cents),
                "display_closing_cash": fmt(closing_cash_cents),
            },
        }

    @classmethod
    async def build_equity_changes_statement(
        cls,
        session: AsyncSession,
        *,
        from_date: date,
        to_date: date,
        tenant_id: uuid.UUID | None = None,
        display_currency: CurrencyCode = CurrencyCode.USD,
        locale: LocaleCode = LocaleCode.EN,
    ) -> dict[str, Any]:
        """IAS 1 Statement of Changes in Equity."""
        fx_snap = await MultiCurrencyFxService.get_latest_rate_snapshot(session, display_currency)
        fx_rate = fx_snap.rate_per_usd

        def fmt(cents: int) -> str:
            return format_currency_from_usd_cents(cents, display_currency, fx_rate, locale)

        prior_date = date.fromordinal(from_date.toordinal() - 1)
        opening_rows = await _fetch_account_totals(session, as_of_date=prior_date, tenant_id=tenant_id)
        closing_rows = await _fetch_account_totals(session, as_of_date=to_date, tenant_id=tenant_id)

        def _total_equity_from_rows(rows: list[dict[str, Any]]) -> int:
            eq = sum(r["balance_cents"] for r in rows if r["category"] == "EQUITY")
            rev = sum(r["balance_cents"] for r in rows if r["category"] == "REVENUE")
            exp = sum(r["balance_cents"] for r in rows if r["category"] == "EXPENSE")
            return eq + (rev - exp)

        opening_equity_cents = _total_equity_from_rows(opening_rows)
        closing_equity_cents = _total_equity_from_rows(closing_rows)

        # Period Net Income (excluding YEAR_END_CLOSE)
        rev_exp_stmt = (
            select(
                GlAccount.category,
                func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_dr"),
                func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_cr"),
            )
            .join(JournalLine, JournalLine.gl_account_id == GlAccount.id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                GlAccount.category.in_([AccountCategory.REVENUE, AccountCategory.EXPENSE]),
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.reference_type != "YEAR_END_CLOSE",
                JournalEntry.entry_date >= from_date,
                JournalEntry.entry_date <= to_date,
            )
            .group_by(GlAccount.category)
        )
        if tenant_id is not None:
            rev_exp_stmt = rev_exp_stmt.where(JournalLine.tenant_id == tenant_id)
        net_income_cents = 0
        for row in (await session.execute(rev_exp_stmt)).all():
            dr = int(row.sum_dr or 0)
            cr = int(row.sum_cr or 0)
            if row.category == AccountCategory.REVENUE:
                net_income_cents += cr - dr
            else:
                net_income_cents -= dr - cr

        # Direct equity contributions / distributions (non-YEAR_END_CLOSE postings to EQUITY accounts)
        direct_eq_stmt = (
            select(
                func.coalesce(func.sum(JournalLine.credit_cents - JournalLine.debit_cents), 0)
            )
            .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                GlAccount.category == AccountCategory.EQUITY,
                JournalEntry.reference_type != "YEAR_END_CLOSE",
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.entry_date >= from_date,
                JournalEntry.entry_date <= to_date,
            )
        )
        if tenant_id is not None:
            direct_eq_stmt = direct_eq_stmt.where(JournalLine.tenant_id == tenant_id)
        direct_equity_movements_cents = int((await session.scalar(direct_eq_stmt)) or 0)

        computed_closing = opening_equity_cents + net_income_cents + direct_equity_movements_cents

        return {
            "report_type": "STATEMENT_OF_CHANGES_IN_EQUITY",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "locale": locale.value,
            "display_currency": display_currency.value,
            "fx_rate_per_usd": str(fx_rate),
            "is_reconciled": computed_closing == closing_equity_cents,
            "opening_equity_cents": opening_equity_cents,
            "net_income_cents": net_income_cents,
            "direct_equity_movements_cents": direct_equity_movements_cents,
            "closing_equity_cents": closing_equity_cents,
            "display_opening_equity": fmt(opening_equity_cents),
            "display_net_income": fmt(net_income_cents),
            "display_direct_movements": fmt(direct_equity_movements_cents),
            "display_closing_equity": fmt(closing_equity_cents),
        }

    @classmethod
    async def build_account_ledger(
        cls,
        session: AsyncSession,
        *,
        account_code: str,
        from_date: date | None = None,
        to_date: date | None = None,
        tenant_id: uuid.UUID | None = None,
        limit: int = 100,
        offset: int = 0,
        display_currency: CurrencyCode = CurrencyCode.USD,
        locale: LocaleCode = LocaleCode.EN,
    ) -> dict[str, Any]:
        """Chronological General Ledger / Account Ledger Detail with opening/running/closing balance & drill-down."""
        acct = await session.scalar(select(GlAccount).where(GlAccount.account_code == account_code.strip()))
        if acct is None:
            raise ValueError(f"GL account '{account_code}' not found.")

        fx_snap = await MultiCurrencyFxService.get_latest_rate_snapshot(session, display_currency)
        fx_rate = fx_snap.rate_per_usd

        def fmt(cents: int) -> str:
            return format_currency_from_usd_cents(cents, display_currency, fx_rate, locale)

        is_debit_normal = acct.normal_balance == NormalBalance.DEBIT

        # Opening balance strictly before from_date
        opening_balance_cents = 0
        if from_date is not None:
            ob_stmt = (
                select(
                    func.coalesce(func.sum(JournalLine.debit_cents), 0),
                    func.coalesce(func.sum(JournalLine.credit_cents), 0),
                )
                .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
                .where(
                    JournalLine.gl_account_id == acct.id,
                    JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                    JournalEntry.entry_date < from_date,
                )
            )
            if tenant_id is not None:
                ob_stmt = ob_stmt.where(JournalLine.tenant_id == tenant_id)
            ob_dr, ob_cr = (await session.execute(ob_stmt)).one()
            opening_balance_cents = (int(ob_dr or 0) - int(ob_cr or 0)) if is_debit_normal else (int(ob_cr or 0) - int(ob_dr or 0))

        # Period transactions ordered chronologically
        tx_stmt = (
            select(JournalLine, JournalEntry)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                JournalLine.gl_account_id == acct.id,
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
            )
        )
        if from_date is not None:
            tx_stmt = tx_stmt.where(JournalEntry.entry_date >= from_date)
        if to_date is not None:
            tx_stmt = tx_stmt.where(JournalEntry.entry_date <= to_date)
        if tenant_id is not None:
            tx_stmt = tx_stmt.where(JournalLine.tenant_id == tenant_id)

        tx_stmt = tx_stmt.order_by(JournalEntry.entry_date.asc(), JournalEntry.posted_at.asc(), JournalLine.id.asc())
        all_rows = (await session.execute(tx_stmt)).all()

        running = opening_balance_cents
        entries: list[dict[str, Any]] = []
        total_period_debit = 0
        total_period_credit = 0

        for ln, je in all_rows:
            dr = int(ln.debit_cents)
            cr = int(ln.credit_cents)
            total_period_debit += dr
            total_period_credit += cr
            running += (dr - cr) if is_debit_normal else (cr - dr)
            entries.append(
                {
                    "journal_entry_id": str(je.id),
                    "entry_number": je.entry_number,
                    "entry_date": je.entry_date.isoformat(),
                    "posted_at": je.posted_at.isoformat(),
                    "status": je.status.value,
                    "reference_type": je.reference_type,
                    "reference_id": str(je.reference_id),
                    "description": je.description_ar if locale == LocaleCode.AR else je.description_en,
                    "memo": ln.memo,
                    "debit_cents": dr,
                    "credit_cents": cr,
                    "running_balance_cents": running,
                    "display_running_balance": fmt(running),
                    "original_currency": ln.original_currency.value,
                    "original_amount_minor": int(ln.original_amount_minor),
                    "fx_rate_to_usd": str(ln.fx_rate_to_usd),
                }
            )

        closing_balance_cents = running
        paged_entries = entries[max(0, offset) : max(0, offset) + max(1, min(500, limit))]

        return {
            "report_type": "ACCOUNT_LEDGER",
            "account_code": acct.account_code,
            "account_name": get_bilingual_account_name(acct, locale),
            "account_name_en": acct.name_en,
            "account_name_ar": acct.name_ar,
            "category": acct.category.value,
            "normal_balance": acct.normal_balance.value,
            "from_date": from_date.isoformat() if from_date else None,
            "to_date": to_date.isoformat() if to_date else None,
            "display_currency": display_currency.value,
            "opening_balance_cents": opening_balance_cents,
            "display_opening_balance": fmt(opening_balance_cents),
            "period_debit_cents": total_period_debit,
            "period_credit_cents": total_period_credit,
            "closing_balance_cents": closing_balance_cents,
            "display_closing_balance": fmt(closing_balance_cents),
            "total_count": len(entries),
            "limit": limit,
            "offset": offset,
            "entries": paged_entries,
        }

    @staticmethod
    def export_report_csv(report_type: str, payload: dict[str, Any]) -> str:
        """Render a financial statement payload as UTF-8 BOM CSV with formula-injection neutralization."""
        buf = io.StringIO()
        writer = csv.writer(buf)

        rt = report_type.strip().lower()
        if rt == "balance-sheet":
            writer.writerow(["Section", "Account Code", "Account Name (EN)", "Account Name (AR)", "Balance (USD Cents)", "Display Balance"])
            sections = payload.get("sections") or {}
            for sec_name, items in sections.items():
                for item in items:
                    writer.writerow([
                        sanitize_csv_cell(sec_name),
                        sanitize_csv_cell(item.get("account_code")),
                        sanitize_csv_cell(item.get("account_name_en")),
                        sanitize_csv_cell(item.get("account_name_ar")),
                        sanitize_csv_cell(item.get("balance_cents")),
                        sanitize_csv_cell(item.get("display_balance")),
                    ])
        elif rt == "cash-flow":
            writer.writerow(["Section", "Code", "Label (EN)", "Label (AR)", "Amount (USD Cents)", "Display Amount"])
            for sec_key in ("operating_activities", "investing_activities", "financing_activities"):
                sec = payload.get(sec_key) or {}
                for item in sec.get("items") or []:
                    writer.writerow([
                        sanitize_csv_cell(sec_key),
                        sanitize_csv_cell(item.get("code")),
                        sanitize_csv_cell(item.get("label_en")),
                        sanitize_csv_cell(item.get("label_ar")),
                        sanitize_csv_cell(item.get("amount_cents")),
                        sanitize_csv_cell(item.get("display_amount")),
                    ])
        elif rt == "equity-changes":
            writer.writerow(["Component", "Amount (USD Cents)", "Display Amount"])
            writer.writerow(["Opening Equity", sanitize_csv_cell(payload.get("opening_equity_cents")), sanitize_csv_cell(payload.get("display_opening_equity"))])
            writer.writerow(["Net Income / (Loss)", sanitize_csv_cell(payload.get("net_income_cents")), sanitize_csv_cell(payload.get("display_net_income"))])
            writer.writerow(["Direct Equity Movements", sanitize_csv_cell(payload.get("direct_equity_movements_cents")), sanitize_csv_cell(payload.get("display_direct_movements"))])
            writer.writerow(["Closing Equity", sanitize_csv_cell(payload.get("closing_equity_cents")), sanitize_csv_cell(payload.get("display_closing_equity"))])
        elif rt == "account-ledger":
            writer.writerow(["Date", "Entry Number", "Status", "Reference Type", "Reference ID", "Description", "Debit (Cents)", "Credit (Cents)", "Running Balance (Cents)"])
            for e in payload.get("entries") or []:
                writer.writerow([
                    sanitize_csv_cell(e.get("entry_date")),
                    sanitize_csv_cell(e.get("entry_number")),
                    sanitize_csv_cell(e.get("status")),
                    sanitize_csv_cell(e.get("reference_type")),
                    sanitize_csv_cell(e.get("reference_id")),
                    sanitize_csv_cell(e.get("description")),
                    sanitize_csv_cell(e.get("debit_cents")),
                    sanitize_csv_cell(e.get("credit_cents")),
                    sanitize_csv_cell(e.get("running_balance_cents")),
                ])
        else:
            writer.writerow(["Key", "Value"])
            for k, v in payload.items():
                writer.writerow([sanitize_csv_cell(k), sanitize_csv_cell(v)])

        return "\ufeff" + buf.getvalue()
