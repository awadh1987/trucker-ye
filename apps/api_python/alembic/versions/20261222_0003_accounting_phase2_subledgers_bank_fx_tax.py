"""Phase 2 Accounting: AR/AP Subledgers, Bank Reconciliation, 16-Currency FX Revaluation & Tax Engine.

Revision ID: 20261222_0003
Revises: 20261221_0002
Create Date: 2026-12-21 14:20:00+00:00
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, datetime, timezone

import sqlalchemy as sa
from alembic import op

revision: str = "20261222_0003"
down_revision: str | Sequence[str] | None = "20261221_0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EXTENDED_CURRENCIES: tuple[str, ...] = (
    "AED", "QAR", "KWD", "BHD", "OMR",
    "EUR", "GBP", "CNY", "TRY", "EGP", "JOD", "INR",
)

PHASE2_COA_ROWS: list[tuple[str, str, str, str, str, bool]] = [
    ("1190", "Allowance for Expected Credit Losses (ECL)", "مخصص خسائر الائتمان المتوقعة", "ASSET", "CREDIT", False),
    ("2210", "Withholding Tax (WHT) Payable", "ضريبة الاستقطاع المستحقة", "LIABILITY", "CREDIT", False),
    ("2300", "Deferred Subscription Revenue", "إيرادات الاشتراكات المؤجلة", "LIABILITY", "CREDIT", False),
    ("4100", "Realized & Unrealized FX Gain", "أرباح فروقات العملة المحققة وغير المحققة", "REVENUE", "CREDIT", False),
]

DEFAULT_TAX_SEED: list[tuple[str, str, str, str, str, str, int]] = [
    ("SA_VAT_15", "Saudi Arabia Standard VAT (15%)", "ضريبة القيمة المضافة السعودية (15%)", "VAT_OUTPUT", "SA", "2200", 1500),
    ("AE_VAT_5", "UAE Standard VAT (5%)", "ضريبة القيمة المضافة الإماراتية (5%)", "VAT_OUTPUT", "AE", "2200", 500),
    ("OM_VAT_5", "Oman Standard VAT (5%)", "ضريبة القيمة المضافة العمانية (5%)", "VAT_OUTPUT", "OM", "2200", 500),
    ("YE_GST_5", "Yemen General Sales Tax (5%)", "الضريبة العامة على المبيعات - اليمن (5%)", "VAT_OUTPUT", "YE", "2200", 500),
    ("YE_EXEMPT_0", "Yemen Humanitarian / Export Exempt (0%)", "معفى من الضريبة - إغاثة / تصدير (0%)", "EXEMPT", "YE", "2200", 0),
    ("WHT_CARRIER_5", "Carrier Withholding Tax (5%)", "ضريبة استقطاع الناقلين (5%)", "WHT", "YE", "2210", 500),
]


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"gl_accounts", "journal_entries", "journal_lines"}
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind: sa.Connection, table_name: str, column_name: str) -> bool:
    if _is_offline():
        return False
    return any(col["name"] == column_name for col in sa.inspect(bind).get_columns(table_name))


def _currency_enum_type(is_postgres: bool) -> sa.TypeEngine:
    all_vals = ("USD", "SAR", "YER_ADEN", "YER_SANAA") + EXTENDED_CURRENCIES
    if is_postgres:
        return sa.dialects.postgresql.ENUM(*all_vals, name="currency_code_enum", create_type=False)
    return sa.Enum(*all_vals, name="currency_code_enum")


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    curr_enum = _currency_enum_type(is_postgres)

    # 1. Expand PostgreSQL currency_code_enum to all 16 currencies (eliminates RAM FX dict)
    if is_postgres:
        if _is_offline():
            for code in EXTENDED_CURRENCIES:
                op.execute(sa.text(f"ALTER TYPE currency_code_enum ADD VALUE IF NOT EXISTS '{code}';"))
        else:
            with op.get_context().autocommit_block():
                for code in EXTENDED_CURRENCIES:
                    op.execute(sa.text(f"ALTER TYPE currency_code_enum ADD VALUE IF NOT EXISTS '{code}';"))

    # 2. Add is_control_account to gl_accounts
    if _table_exists(bind, "gl_accounts") and not _column_exists(bind, "gl_accounts", "is_control_account"):
        op.add_column(
            "gl_accounts",
            sa.Column("is_control_account", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )

    # 3. Tax Engine tables
    if not _table_exists(bind, "tax_codes"):
        op.create_table(
            "tax_codes",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("code", sa.String(32), nullable=False),
            sa.Column("name_en", sa.String(160), nullable=False),
            sa.Column("name_ar", sa.String(160), nullable=False),
            sa.Column("tax_type", sa.String(24), nullable=False),
            sa.Column("country_iso2", sa.String(2), nullable=False, server_default="YE"),
            sa.Column("gl_account_code", sa.String(16), nullable=False, server_default="2200"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("tenant_id", "code", name="uq_tax_codes_tenant_code"),
        )
        op.create_index("ix_tax_codes_code", "tax_codes", ["code"])
        op.create_index("ix_tax_codes_country_iso2", "tax_codes", ["country_iso2"])

    if not _table_exists(bind, "tax_rates"):
        op.create_table(
            "tax_rates",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tax_code_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tax_codes.id", ondelete="CASCADE"), nullable=False),
            sa.Column("rate_bps", sa.Integer(), nullable=False),
            sa.Column("effective_from", sa.Date(), nullable=False),
            sa.Column("effective_to", sa.Date(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("rate_bps >= 0 AND rate_bps <= 5000", name="ck_tax_rate_bps_range"),
        )
        op.create_index("ix_tax_rates_code_effective", "tax_rates", ["tax_code_id", "effective_from"])

    if not _table_exists(bind, "tax_ledger_entries"):
        op.create_table(
            "tax_ledger_entries",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tax_code_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tax_codes.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("journal_entry_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("source_type", sa.String(32), nullable=False),
            sa.Column("source_id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("taxable_base_cents", sa.BigInteger(), nullable=False),
            sa.Column("tax_amount_cents", sa.BigInteger(), nullable=False),
            sa.Column("tax_date", sa.Date(), nullable=False),
            sa.Column("country_iso2", sa.String(2), nullable=False, server_default="YE"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_tax_ledger_country_date", "tax_ledger_entries", ["country_iso2", "tax_date"])

    # 4. AR & AP Subledger tables
    if not _table_exists(bind, "ar_invoices"):
        op.create_table(
            "ar_invoices",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("customer_tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("shipment_id", sa.Uuid(as_uuid=True), sa.ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True),
            sa.Column("invoice_number", sa.String(48), unique=True, nullable=False),
            sa.Column("doc_type", sa.String(16), nullable=False, server_default="INVOICE"),
            sa.Column("status", sa.String(24), nullable=False, server_default="DRAFT"),
            sa.Column("currency_code", curr_enum, nullable=False, server_default="USD"),
            sa.Column("fx_rate_to_usd", sa.Numeric(18, 6), nullable=False, server_default="1.000000"),
            sa.Column("issue_date", sa.Date(), nullable=False),
            sa.Column("due_date", sa.Date(), nullable=False),
            sa.Column("subtotal_cents", sa.BigInteger(), nullable=False),
            sa.Column("tax_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("total_cents", sa.BigInteger(), nullable=False),
            sa.Column("total_local_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("paid_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("paid_local_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("journal_entry_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("idempotency_key", sa.String(128), unique=True, nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("subtotal_cents >= 0 AND tax_cents >= 0 AND total_cents > 0", name="ck_ar_inv_amounts"),
            sa.CheckConstraint("paid_cents >= 0 AND paid_cents <= total_cents", name="ck_ar_inv_paid_bounds"),
        )
        op.create_index("ix_ar_invoices_tenant_status_due", "ar_invoices", ["tenant_id", "status", "due_date"])

    if not _table_exists(bind, "ar_invoice_lines"):
        op.create_table(
            "ar_invoice_lines",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("invoice_id", sa.Uuid(as_uuid=True), sa.ForeignKey("ar_invoices.id", ondelete="CASCADE"), nullable=False),
            sa.Column("description_en", sa.String(240), nullable=False),
            sa.Column("description_ar", sa.String(240), nullable=False),
            sa.Column("quantity", sa.Numeric(12, 3), nullable=False, server_default="1.000"),
            sa.Column("unit_price_cents", sa.BigInteger(), nullable=False),
            sa.Column("tax_code_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tax_codes.id", ondelete="SET NULL"), nullable=True),
            sa.Column("tax_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("line_total_cents", sa.BigInteger(), nullable=False),
            sa.Column("revenue_account_code", sa.String(16), nullable=False, server_default="4020"),
        )
        op.create_index("ix_ar_invoice_lines_invoice_id", "ar_invoice_lines", ["invoice_id"])

    if not _table_exists(bind, "ap_bills"):
        op.create_table(
            "ap_bills",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("vendor_tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("procurement_order_id", sa.String(64), sa.ForeignKey("procurement_orders.id", ondelete="SET NULL"), nullable=True),
            sa.Column("shipment_id", sa.Uuid(as_uuid=True), sa.ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True),
            sa.Column("vendor_invoice_number", sa.String(80), nullable=False),
            sa.Column("bill_number", sa.String(48), unique=True, nullable=False),
            sa.Column("doc_type", sa.String(16), nullable=False, server_default="BILL"),
            sa.Column("status", sa.String(24), nullable=False, server_default="DRAFT"),
            sa.Column("three_way_match_status", sa.String(24), nullable=False, server_default="NOT_REQUIRED"),
            sa.Column("currency_code", curr_enum, nullable=False, server_default="USD"),
            sa.Column("fx_rate_to_usd", sa.Numeric(18, 6), nullable=False, server_default="1.000000"),
            sa.Column("bill_date", sa.Date(), nullable=False),
            sa.Column("due_date", sa.Date(), nullable=False),
            sa.Column("subtotal_cents", sa.BigInteger(), nullable=False),
            sa.Column("tax_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("wht_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("total_cents", sa.BigInteger(), nullable=False),
            sa.Column("total_local_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("paid_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("paid_local_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("journal_entry_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("idempotency_key", sa.String(128), unique=True, nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("tenant_id", "vendor_tenant_id", "vendor_invoice_number", name="uq_ap_bills_vendor_inv_no"),
            sa.CheckConstraint("subtotal_cents >= 0 AND tax_cents >= 0 AND wht_cents >= 0 AND total_cents > 0", name="ck_ap_bill_amounts"),
            sa.CheckConstraint("paid_cents >= 0 AND paid_cents <= total_cents", name="ck_ap_bill_paid_bounds"),
        )
        op.create_index("ix_ap_bills_tenant_status_due", "ap_bills", ["tenant_id", "status", "due_date"])

    if not _table_exists(bind, "ap_bill_lines"):
        op.create_table(
            "ap_bill_lines",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("bill_id", sa.Uuid(as_uuid=True), sa.ForeignKey("ap_bills.id", ondelete="CASCADE"), nullable=False),
            sa.Column("description_en", sa.String(240), nullable=False),
            sa.Column("description_ar", sa.String(240), nullable=False),
            sa.Column("quantity", sa.Numeric(12, 3), nullable=False, server_default="1.000"),
            sa.Column("unit_cost_cents", sa.BigInteger(), nullable=False),
            sa.Column("tax_code_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tax_codes.id", ondelete="SET NULL"), nullable=True),
            sa.Column("tax_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("wht_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("line_total_cents", sa.BigInteger(), nullable=False),
            sa.Column("expense_account_code", sa.String(16), nullable=False, server_default="5010"),
        )
        op.create_index("ix_ap_bill_lines_bill_id", "ap_bill_lines", ["bill_id"])

    if not _table_exists(bind, "payment_allocations"):
        op.create_table(
            "payment_allocations",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("direction", sa.String(16), nullable=False),
            sa.Column("ar_invoice_id", sa.Uuid(as_uuid=True), sa.ForeignKey("ar_invoices.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("ap_bill_id", sa.Uuid(as_uuid=True), sa.ForeignKey("ap_bills.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("payment_journal_entry_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("allocated_usd_cents", sa.BigInteger(), nullable=False),
            sa.Column("allocated_local_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("settlement_fx_rate", sa.Numeric(18, 6), nullable=False, server_default="1.000000"),
            sa.Column("realized_fx_gain_loss_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("allocated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )

    # 5. Bank Reconciliation tables
    if not _table_exists(bind, "bank_accounts"):
        op.create_table(
            "bank_accounts",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("gl_account_id", sa.Uuid(as_uuid=True), sa.ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("bank_name", sa.String(160), nullable=False),
            sa.Column("account_name", sa.String(160), nullable=False),
            sa.Column("iban_masked", sa.String(64), nullable=False),
            sa.Column("swift_code", sa.String(32), nullable=True),
            sa.Column("currency_code", curr_enum, nullable=False, server_default="USD"),
            sa.Column("is_escrow_trust", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )

    if not _table_exists(bind, "bank_statement_imports"):
        op.create_table(
            "bank_statement_imports",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("bank_account_id", sa.Uuid(as_uuid=True), sa.ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False),
            sa.Column("format", sa.String(16), nullable=False, server_default="CSV"),
            sa.Column("file_sha256", sa.String(64), nullable=False),
            sa.Column("statement_from", sa.Date(), nullable=False),
            sa.Column("statement_to", sa.Date(), nullable=False),
            sa.Column("opening_balance_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("closing_balance_minor", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("imported_by_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("imported_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("bank_account_id", "file_sha256", name="uq_bank_stmt_import_sha"),
        )

    if not _table_exists(bind, "bank_reconciliations"):
        op.create_table(
            "bank_reconciliations",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("bank_account_id", sa.Uuid(as_uuid=True), sa.ForeignKey("bank_accounts.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("accounting_period_id", sa.Uuid(as_uuid=True), sa.ForeignKey("accounting_periods.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("as_of_date", sa.Date(), nullable=False),
            sa.Column("statement_ending_balance_cents", sa.BigInteger(), nullable=False),
            sa.Column("gl_ending_balance_cents", sa.BigInteger(), nullable=False),
            sa.Column("unreconciled_diff_cents", sa.BigInteger(), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default="DRAFT"),
            sa.Column("reconciled_by_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("reconciled_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )

    if not _table_exists(bind, "bank_statement_lines"):
        op.create_table(
            "bank_statement_lines",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("import_id", sa.Uuid(as_uuid=True), sa.ForeignKey("bank_statement_imports.id", ondelete="CASCADE"), nullable=False),
            sa.Column("bank_account_id", sa.Uuid(as_uuid=True), sa.ForeignKey("bank_accounts.id", ondelete="CASCADE"), nullable=False),
            sa.Column("value_date", sa.Date(), nullable=False),
            sa.Column("booking_date", sa.Date(), nullable=False),
            sa.Column("amount_minor", sa.BigInteger(), nullable=False),
            sa.Column("currency_code", curr_enum, nullable=False, server_default="USD"),
            sa.Column("counterparty", sa.String(180), nullable=False, server_default=""),
            sa.Column("reference", sa.String(180), nullable=False, server_default=""),
            sa.Column("match_status", sa.String(24), nullable=False, server_default="UNMATCHED"),
            sa.Column("matched_journal_line_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_lines.id", ondelete="SET NULL"), nullable=True),
            sa.Column("reconciliation_id", sa.Uuid(as_uuid=True), sa.ForeignKey("bank_reconciliations.id", ondelete="SET NULL"), nullable=True),
        )

    # 6. FX Revaluation tables
    if not _table_exists(bind, "fx_revaluation_runs"):
        op.create_table(
            "fx_revaluation_runs",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("accounting_period_id", sa.Uuid(as_uuid=True), sa.ForeignKey("accounting_periods.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("as_of_date", sa.Date(), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default="PREVIEW"),
            sa.Column("total_unrealized_gain_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("total_unrealized_loss_cents", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("journal_entry_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("reversal_journal_entry_id", sa.Uuid(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("created_by_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("idempotency_key", sa.String(128), unique=True, nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )

    if not _table_exists(bind, "fx_revaluation_lines"):
        op.create_table(
            "fx_revaluation_lines",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("run_id", sa.Uuid(as_uuid=True), sa.ForeignKey("fx_revaluation_runs.id", ondelete="CASCADE"), nullable=False),
            sa.Column("source_type", sa.String(24), nullable=False),
            sa.Column("source_id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("gl_account_code", sa.String(16), nullable=False),
            sa.Column("currency_code", curr_enum, nullable=False),
            sa.Column("open_local_minor", sa.BigInteger(), nullable=False),
            sa.Column("book_usd_cents", sa.BigInteger(), nullable=False),
            sa.Column("closing_fx_rate", sa.Numeric(18, 6), nullable=False),
            sa.Column("revalued_usd_cents", sa.BigInteger(), nullable=False),
            sa.Column("unrealized_diff_cents", sa.BigInteger(), nullable=False),
        )

    # 7. Seed Phase 2 GL accounts, mark control accounts, and seed default Yemen/GCC tax codes (live mode)
    if _is_offline():
        return

    now_utc = datetime.now(timezone.utc)
    if _table_exists(bind, "gl_accounts"):
        bind.execute(
            sa.text("UPDATE gl_accounts SET is_control_account = true, updated_at = :now WHERE account_code IN ('1100', '2000', '2100')"),
            {"now": now_utc},
        )
        for code, name_en, name_ar, category, normal_bal, is_ctrl in PHASE2_COA_ROWS:
            exists = bind.execute(sa.text("SELECT id FROM gl_accounts WHERE account_code = :c"), {"c": code}).scalar()
            if exists is None:
                bind.execute(
                    sa.text(
                        "INSERT INTO gl_accounts "
                        "(id, account_code, name_en, name_ar, category, normal_balance, is_system_account, is_control_account, is_active, created_at, updated_at) "
                        "VALUES (:id, :c, :en, :ar, :cat, :nb, true, :ctrl, true, :now, :now)"
                    ),
                    {"id": str(uuid.uuid4()), "c": code, "en": name_en, "ar": name_ar, "cat": category, "nb": normal_bal, "ctrl": is_ctrl, "now": now_utc},
                )

    for code, name_en, name_ar, tax_type, country, gl_code, rate_bps in DEFAULT_TAX_SEED:
        existing_tc = bind.execute(
            sa.text("SELECT id FROM tax_codes WHERE tenant_id IS NULL AND code = :c"),
            {"c": code},
        ).scalar()
        if existing_tc is None:
            tc_id = str(uuid.uuid4())
            bind.execute(
                sa.text(
                    "INSERT INTO tax_codes (id, tenant_id, code, name_en, name_ar, tax_type, country_iso2, gl_account_code, is_active, created_at, updated_at) "
                    "VALUES (:id, NULL, :c, :en, :ar, :tt, :co, :gl, true, :now, :now)"
                ),
                {"id": tc_id, "c": code, "en": name_en, "ar": name_ar, "tt": tax_type, "co": country, "gl": gl_code, "now": now_utc},
            )
            bind.execute(
                sa.text(
                    "INSERT INTO tax_rates (id, tax_code_id, rate_bps, effective_from, effective_to, created_at, updated_at) "
                    "VALUES (:id, :tc_id, :bps, :ef, NULL, :now, :now)"
                ),
                {"id": str(uuid.uuid4()), "tc_id": tc_id, "bps": rate_bps, "ef": date(2025, 1, 1), "now": now_utc},
            )


def downgrade() -> None:
    bind = op.get_bind()
    for tbl in (
        "fx_revaluation_lines",
        "fx_revaluation_runs",
        "bank_statement_lines",
        "bank_reconciliations",
        "bank_statement_imports",
        "bank_accounts",
        "payment_allocations",
        "ap_bill_lines",
        "ap_bills",
        "ar_invoice_lines",
        "ar_invoices",
        "tax_ledger_entries",
        "tax_rates",
        "tax_codes",
    ):
        if _table_exists(bind, tbl):
            op.drop_table(tbl)
    if _table_exists(bind, "gl_accounts") and _column_exists(bind, "gl_accounts", "is_control_account"):
        op.drop_column("gl_accounts", "is_control_account")
