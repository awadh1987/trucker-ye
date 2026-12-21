"""Phase 1 Accounting Integrity: Canonical COA reconciliation, fiscal years & accounting periods.

Revision ID: 20261221_0002
Revises: 20261215_0001
Create Date: 2026-12-21 14:00:00+00:00

Guardrail #1:
- Legacy duplicate GL account `1200` is deactivated (`is_active = false`) ONLY when it has
  zero references in `journal_lines`. If historical `journal_lines` reference `1200`, it
  remains active and readable for historical Trial Balance parity.
"""

from __future__ import annotations

import calendar
import uuid
from collections.abc import Sequence
from datetime import date, datetime, timezone

import sqlalchemy as sa
from alembic import op

revision: str = "20261221_0002"
down_revision: str | Sequence[str] | None = "20261215_0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CANONICAL_COA_ROWS: list[tuple[str, str, str, str, str]] = [
    ("1000", "Operating Cash — USD Treasury", "النقد التشغيلي - الخزينة بالدولار", "ASSET", "DEBIT"),
    ("1010", "Escrow Trust Cash Account", "حساب أمانة الضمان المالي", "ASSET", "DEBIT"),
    ("1100", "Accounts Receivable — Shippers", "ذمم مدينة - الشاحنون", "ASSET", "DEBIT"),
    ("1150", "Carrier Fuel Advances Receivable (40% Cap)", "سلف وقود الناقلين المدينة (سقف 40%)", "ASSET", "DEBIT"),
    ("2000", "Accounts Payable — Carriers & Drivers", "ذمم دائنة - الناقلون والسائقون", "LIABILITY", "CREDIT"),
    ("2100", "Shipper Escrow Deposit Liability", "التزام ودائع ضمان الشاحنين", "LIABILITY", "CREDIT"),
    ("2150", "Escrow Hold & Dispute Reserve Liability", "احتياطي تجميد الضمان ومراجعة النزاعات", "LIABILITY", "CREDIT"),
    ("2200", "VAT & Customs Clearing Payable", "ضريبة القيمة المضافة والتخليص الجمركي", "LIABILITY", "CREDIT"),
    ("3000", "Owner Equity & Retained Earnings", "حقوق الملكية والأرباح المبقاة", "EQUITY", "CREDIT"),
    ("4010", "Managed Brokerage Gross Revenue", "إيرادات الوساطة المدارة الإجمالية", "REVENUE", "CREDIT"),
    ("4020", "Marketplace Freight Commission Revenue", "إيرادات عمولة سوق الشحن", "REVENUE", "CREDIT"),
    ("4025", "Direct Truck Rental Platform Revenue", "إيرادات منصة تأجير الشاحنات المباشر", "REVENUE", "CREDIT"),
    ("4030", "QuickPay Instant Settlement Fee Revenue (2.5%)", "إيرادات رسوم السداد السريع 2.5%", "REVENUE", "CREDIT"),
    ("4035", "WMS Storage & Fulfillment Revenue", "إيرادات التخزين وإدارة المستودعات", "REVENUE", "CREDIT"),
    ("4040", "SaaS & White-Label Subscription Revenue", "إيرادات اشتراكات المنصة والعلامة البيضاء", "REVENUE", "CREDIT"),
    ("5010", "Carrier Linehaul Settlement Cost", "تكلفة تسوية النقل للناقلين", "EXPENSE", "DEBIT"),
    ("5100", "FX Conversion & Treasury Spread Expense", "مصروفات فروقات العملة والتحويل", "EXPENSE", "DEBIT"),
    ("6100", "Payment Gateway & Operations Expense", "مصروفات بوابات الدفع والعمليات", "EXPENSE", "DEBIT"),
]


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"journal_entries", "gl_accounts"}
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind: sa.Connection, table_name: str, column_name: str) -> bool:
    if _is_offline():
        return False
    return any(col["name"] == column_name for col in sa.inspect(bind).get_columns(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        sa.Enum("OPEN", "SOFT_CLOSED", "LOCKED", name="period_status_enum").create(bind, checkfirst=True)
        period_status_enum = sa.dialects.postgresql.ENUM(
            "OPEN", "SOFT_CLOSED", "LOCKED", name="period_status_enum", create_type=False
        )
    else:
        period_status_enum = sa.Enum("OPEN", "SOFT_CLOSED", "LOCKED", name="period_status_enum")

    if not _table_exists(bind, "fiscal_years"):
        op.create_table(
            "fiscal_years",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("code", sa.String(24), nullable=False),
            sa.Column("start_date", sa.Date(), nullable=False),
            sa.Column("end_date", sa.Date(), nullable=False),
            sa.Column("status", period_status_enum, nullable=False, server_default="OPEN"),
            sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("closed_by_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("end_date >= start_date", name="ck_fiscal_year_date_order"),
            sa.UniqueConstraint("tenant_id", "code", name="uq_fiscal_years_tenant_code"),
        )
        op.create_index("ix_fiscal_years_tenant_id", "fiscal_years", ["tenant_id"])
        op.create_index("ix_fiscal_years_code", "fiscal_years", ["code"])

    if not _table_exists(bind, "accounting_periods"):
        op.create_table(
            "accounting_periods",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("fiscal_year_id", sa.Uuid(as_uuid=True), sa.ForeignKey("fiscal_years.id", ondelete="CASCADE"), nullable=False),
            sa.Column("tenant_id", sa.Uuid(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("period_number", sa.Integer(), nullable=False),
            sa.Column("name", sa.String(48), nullable=False),
            sa.Column("start_date", sa.Date(), nullable=False),
            sa.Column("end_date", sa.Date(), nullable=False),
            sa.Column("status", period_status_enum, nullable=False, server_default="OPEN"),
            sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("locked_by_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("end_date >= start_date", name="ck_accounting_period_date_order"),
            sa.CheckConstraint("period_number >= 1 AND period_number <= 13", name="ck_accounting_period_number"),
            sa.UniqueConstraint("fiscal_year_id", "period_number", name="uq_accounting_periods_fy_num"),
        )
        op.create_index("ix_accounting_periods_fiscal_year_id", "accounting_periods", ["fiscal_year_id"])
        op.create_index("ix_accounting_periods_tenant_dates", "accounting_periods", ["tenant_id", "start_date", "end_date"])
        op.create_index("ix_accounting_periods_status", "accounting_periods", ["status"])

    if _table_exists(bind, "journal_entries"):
        if not _column_exists(bind, "journal_entries", "accounting_period_id"):
            op.add_column(
                "journal_entries",
                sa.Column("accounting_period_id", sa.Uuid(as_uuid=True), nullable=True),
            )
            if is_postgres:
                op.create_foreign_key(
                    "fk_journal_entries_accounting_period_id",
                    "journal_entries",
                    "accounting_periods",
                    ["accounting_period_id"],
                    ["id"],
                    ondelete="RESTRICT",
                )
            op.create_index("ix_journal_entries_accounting_period_id", "journal_entries", ["accounting_period_id"])

        if not _column_exists(bind, "journal_entries", "entry_date"):
            op.add_column(
                "journal_entries",
                sa.Column("entry_date", sa.Date(), nullable=False, server_default=sa.text("CURRENT_DATE")),
            )
            op.create_index("ix_journal_entries_entry_date", "journal_entries", ["entry_date"])

        if not _column_exists(bind, "journal_entries", "reversed_by_entry_id"):
            op.add_column(
                "journal_entries",
                sa.Column("reversed_by_entry_id", sa.Uuid(as_uuid=True), nullable=True),
            )
            if is_postgres:
                op.create_foreign_key(
                    "fk_journal_entries_reversed_by_entry_id",
                    "journal_entries",
                    "journal_entries",
                    ["reversed_by_entry_id"],
                    ["id"],
                    ondelete="SET NULL",
                )

    # Canonical COA upsert (non-destructive; skipped in static --sql mode since it queries live counts)
    if not _is_offline() and _table_exists(bind, "gl_accounts"):
        now_utc = datetime.now(timezone.utc)
        for code, name_en, name_ar, category, normal_bal in CANONICAL_COA_ROWS:
            exists = bind.execute(
                sa.text("SELECT id FROM gl_accounts WHERE account_code = :code"),
                {"code": code},
            ).scalar()
            if exists is None:
                bind.execute(
                    sa.text(
                        "INSERT INTO gl_accounts "
                        "(id, account_code, name_en, name_ar, category, normal_balance, is_system_account, is_active, created_at, updated_at) "
                        "VALUES (:id, :code, :name_en, :name_ar, :category, :normal_bal, true, true, :now, :now)"
                    ),
                    {
                        "id": str(uuid.uuid4()),
                        "code": code,
                        "name_en": name_en,
                        "name_ar": name_ar,
                        "category": category,
                        "normal_bal": normal_bal,
                        "now": now_utc,
                    },
                )
            else:
                bind.execute(
                    sa.text(
                        "UPDATE gl_accounts "
                        "SET name_en = :name_en, name_ar = :name_ar, category = :category, normal_balance = :normal_bal, updated_at = :now "
                        "WHERE account_code = :code"
                    ),
                    {
                        "code": code,
                        "name_en": name_en,
                        "name_ar": name_ar,
                        "category": category,
                        "normal_bal": normal_bal,
                        "now": now_utc,
                    },
                )

        # Guardrail #1: Deactivate legacy duplicate `1200` ONLY when zero journal_lines reference it.
        legacy_1200_id = bind.execute(
            sa.text("SELECT id FROM gl_accounts WHERE account_code = '1200'")
        ).scalar()
        if legacy_1200_id is not None:
            ref_count = int(
                bind.execute(
                    sa.text(
                        "SELECT COUNT(*) FROM journal_lines jl "
                        "JOIN gl_accounts ga ON ga.id = jl.gl_account_id "
                        "WHERE ga.account_code = '1200'"
                    )
                ).scalar()
                or 0
            )
            if ref_count == 0:
                bind.execute(
                    sa.text(
                        "UPDATE gl_accounts SET is_active = false, updated_at = :now "
                        "WHERE account_code = '1200'"
                    ),
                    {"now": now_utc},
                )
            else:
                print(
                    f"[MIGRATION 20261221_0002] Legacy GL 1200 has {ref_count} historical journal_lines; "
                    "keeping is_active = true for historical Trial Balance parity."
                )

    # Seed default OPEN fiscal year + 12 monthly periods idempotently (live DB mode)
    if _is_offline():
        return
    year = datetime.now(timezone.utc).year
    fy_code = f"FY{year}"
    existing_fy = bind.execute(
        sa.text("SELECT id FROM fiscal_years WHERE tenant_id IS NULL AND code = :code"),
        {"code": fy_code},
    ).scalar()
    if existing_fy is None:
        fy_id = str(uuid.uuid4())
        now_utc = datetime.now(timezone.utc)
        bind.execute(
            sa.text(
                "INSERT INTO fiscal_years (id, tenant_id, code, start_date, end_date, status, created_at, updated_at) "
                "VALUES (:id, NULL, :code, :start_date, :end_date, 'OPEN', :now, :now)"
            ),
            {
                "id": fy_id,
                "code": fy_code,
                "start_date": date(year, 1, 1),
                "end_date": date(year, 12, 31),
                "now": now_utc,
            },
        )
        for month in range(1, 13):
            last_day = calendar.monthrange(year, month)[1]
            bind.execute(
                sa.text(
                    "INSERT INTO accounting_periods "
                    "(id, fiscal_year_id, tenant_id, period_number, name, start_date, end_date, status, created_at, updated_at) "
                    "VALUES (:id, :fy_id, NULL, :num, :name, :start_date, :end_date, 'OPEN', :now, :now)"
                ),
                {
                    "id": str(uuid.uuid4()),
                    "fy_id": fy_id,
                    "num": month,
                    "name": f"{year}-{month:02d}",
                    "start_date": date(year, month, 1),
                    "end_date": date(year, month, last_day),
                    "now": now_utc,
                },
            )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if _table_exists(bind, "journal_entries"):
        if _column_exists(bind, "journal_entries", "reversed_by_entry_id"):
            if is_postgres:
                op.drop_constraint("fk_journal_entries_reversed_by_entry_id", "journal_entries", type_="foreignkey")
            op.drop_column("journal_entries", "reversed_by_entry_id")
        if _column_exists(bind, "journal_entries", "entry_date"):
            op.drop_index("ix_journal_entries_entry_date", table_name="journal_entries")
            op.drop_column("journal_entries", "entry_date")
        if _column_exists(bind, "journal_entries", "accounting_period_id"):
            if is_postgres:
                op.drop_constraint("fk_journal_entries_accounting_period_id", "journal_entries", type_="foreignkey")
            op.drop_index("ix_journal_entries_accounting_period_id", table_name="journal_entries")
            op.drop_column("journal_entries", "accounting_period_id")

    if _table_exists(bind, "accounting_periods"):
        op.drop_table("accounting_periods")
    if _table_exists(bind, "fiscal_years"):
        op.drop_table("fiscal_years")
    if is_postgres:
        sa.Enum("OPEN", "SOFT_CLOSED", "LOCKED", name="period_status_enum").drop(bind, checkfirst=True)
