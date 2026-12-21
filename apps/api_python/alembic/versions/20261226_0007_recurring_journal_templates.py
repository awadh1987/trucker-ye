"""Wave 3 Accounting: SoD-Compliant Recurring & Auto-Reversing Journal Templates.

Revision ID: 20261226_0007
Revises: 20261225_0006
Create Date: 2026-12-21 16:36:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261226_0007"
down_revision: str | Sequence[str] | None = "20261225_0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ALL_CURRENCIES: tuple[str, ...] = (
    "USD", "SAR", "YER_ADEN", "YER_SANAA",
    "AED", "QAR", "KWD", "BHD", "OMR",
    "EUR", "GBP", "CNY", "TRY", "EGP", "JOD", "INR",
)


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"journal_entries", "tenants", "users"}
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind: sa.Connection, table_name: str, column_name: str) -> bool:
    if _is_offline():
        return False
    return any(col["name"] == column_name for col in sa.inspect(bind).get_columns(table_name))


def _currency_enum(is_postgres: bool) -> sa.TypeEngine:
    if is_postgres:
        return postgresql.ENUM(*ALL_CURRENCIES, name="currency_code_enum", create_type=False)
    return sa.Enum(*ALL_CURRENCIES, name="currency_code_enum")


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()
    curr_enum = _currency_enum(is_postgres)

    # 1. Create recurring_journal_schedules with Maker-Checker SoD constraint
    if not _table_exists(bind, "recurring_journal_schedules"):
        op.create_table(
            "recurring_journal_schedules",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("schedule_code", sa.String(40), nullable=False),
            sa.Column("name_en", sa.String(200), nullable=False),
            sa.Column("name_ar", sa.String(200), nullable=False),
            sa.Column("frequency", sa.String(16), nullable=False),
            sa.Column("original_currency", curr_enum, nullable=False, server_default=sa.text("'USD'")),
            sa.Column("start_date", sa.Date(), nullable=False),
            sa.Column("next_run_date", sa.Date(), nullable=False),
            sa.Column("end_date", sa.Date(), nullable=True),
            sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("auto_reverse_next_period", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("lines_json", json_type, nullable=False),
            sa.Column("total_debit_cents", sa.BigInteger(), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'PENDING_APPROVAL'")),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("approved_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("rejection_reason", sa.String(320), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "frequency IN ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL')",
                name="ck_rec_sched_frequency_valid",
            ),
            sa.CheckConstraint(
                "status IN ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'PAUSED', 'COMPLETED', 'REJECTED')",
                name="ck_rec_sched_status_valid",
            ),
            sa.CheckConstraint("total_debit_cents > 0", name="ck_rec_sched_total_pos"),
            sa.CheckConstraint(
                "approved_by_user_id IS NULL OR created_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id",
                name="ck_rec_sched_sod_maker_neq_checker",
            ),
            sa.UniqueConstraint("tenant_id", "schedule_code", name="uq_rec_sched_tenant_code"),
        )
        op.create_index(
            "ix_rec_sched_tenant_status_next_run",
            "recurring_journal_schedules",
            ["tenant_id", "status", "next_run_date"],
        )

    # 2. Additive columns on journal_entries (safe with trg_journal_entries_no_delete_posted)
    if _table_exists(bind, "journal_entries"):
        if not _column_exists(bind, "journal_entries", "auto_reverse_next_period"):
            op.add_column(
                "journal_entries",
                sa.Column(
                    "auto_reverse_next_period",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("false"),
                ),
            )
        if not _column_exists(bind, "journal_entries", "recurring_schedule_id"):
            op.add_column(
                "journal_entries",
                sa.Column(
                    "recurring_schedule_id",
                    sa.UUID(as_uuid=True),
                    sa.ForeignKey("recurring_journal_schedules.id", ondelete="SET NULL"),
                    nullable=True,
                ),
            )
            op.create_index(
                "ix_journal_entries_recurring_schedule_id",
                "journal_entries",
                ["recurring_schedule_id"],
            )
        if not _column_exists(bind, "journal_entries", "auto_reversed_by_entry_id"):
            op.add_column(
                "journal_entries",
                sa.Column(
                    "auto_reversed_by_entry_id",
                    sa.UUID(as_uuid=True),
                    sa.ForeignKey("journal_entries.id", ondelete="SET NULL"),
                    nullable=True,
                ),
            )


def downgrade() -> None:
    bind = op.get_bind()
    if _table_exists(bind, "journal_entries"):
        if _column_exists(bind, "journal_entries", "auto_reversed_by_entry_id"):
            op.drop_column("journal_entries", "auto_reversed_by_entry_id")
        if _column_exists(bind, "journal_entries", "recurring_schedule_id"):
            op.drop_index("ix_journal_entries_recurring_schedule_id", table_name="journal_entries")
            op.drop_column("journal_entries", "recurring_schedule_id")
        if _column_exists(bind, "journal_entries", "auto_reverse_next_period"):
            op.drop_column("journal_entries", "auto_reverse_next_period")

    if _table_exists(bind, "recurring_journal_schedules"):
        op.drop_index("ix_rec_sched_tenant_status_next_run", table_name="recurring_journal_schedules")
        op.drop_table("recurring_journal_schedules")
