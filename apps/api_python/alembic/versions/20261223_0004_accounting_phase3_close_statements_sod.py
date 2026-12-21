"""Phase 3 Accounting: Period/Year-End Close, Gapless Sequences, Maker-Checker SoD & Immutability Triggers.

Revision ID: 20261223_0004
Revises: 20261222_0003
Create Date: 2026-12-21 14:40:00+00:00
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261223_0004"
down_revision: str | Sequence[str] | None = "20261222_0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_JOURNAL_STATUSES: tuple[str, ...] = ("DRAFT", "PENDING_APPROVAL", "REJECTED")


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"journal_entries", "journal_lines", "fiscal_years", "gl_accounts", "users", "tenants"}
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind: sa.Connection, table_name: str, column_name: str) -> bool:
    if _is_offline():
        return False
    return any(col["name"] == column_name for col in sa.inspect(bind).get_columns(table_name))


def _constraint_exists(bind: sa.Connection, table_name: str, constraint_name: str) -> bool:
    if _is_offline():
        return False
    insp = sa.inspect(bind)
    for ck in insp.get_check_constraints(table_name):
        if ck.get("name") == constraint_name:
            return True
    return False


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()

    # 1. Guardrail #1: Safely expand PostgreSQL journal_status_enum via autocommit_block()
    if is_postgres:
        if _is_offline():
            for val in NEW_JOURNAL_STATUSES:
                op.execute(sa.text(f"ALTER TYPE journal_status_enum ADD VALUE IF NOT EXISTS '{val}'"))
        else:
            with op.get_context().autocommit_block():
                for val in NEW_JOURNAL_STATUSES:
                    op.execute(sa.text(f"ALTER TYPE journal_status_enum ADD VALUE IF NOT EXISTS '{val}'"))

    # 2. Add Maker-Checker approval columns & SoD constraint to journal_entries
    if _table_exists(bind, "journal_entries"):
        add_cols = [
            ("requires_approval", sa.Column("requires_approval", sa.Boolean(), nullable=False, server_default=sa.text("false"))),
            ("submitted_by_user_id", sa.Column("submitted_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)),
            ("submitted_at", sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True)),
            ("approved_by_user_id", sa.Column("approved_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)),
            ("approved_at", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True)),
            ("rejected_by_user_id", sa.Column("rejected_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)),
            ("rejected_at", sa.Column("rejected_at", sa.DateTime(timezone=True), nullable=True)),
            ("rejection_reason", sa.Column("rejection_reason", sa.String(320), nullable=True)),
        ]
        for col_name, col_def in add_cols:
            if not _column_exists(bind, "journal_entries", col_name):
                op.add_column("journal_entries", col_def)

        if not _constraint_exists(bind, "journal_entries", "ck_journal_sod_maker_neq_checker"):
            op.create_check_constraint(
                "ck_journal_sod_maker_neq_checker",
                "journal_entries",
                "approved_by_user_id IS NULL OR created_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id",
            )

    # 3. Gapless journal sequences table
    if not _table_exists(bind, "journal_sequences"):
        op.create_table(
            "journal_sequences",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("fiscal_year_code", sa.String(24), nullable=False),
            sa.Column("prefix", sa.String(16), nullable=False, server_default=sa.text("'JE'")),
            sa.Column("last_number", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("last_number >= 0", name="ck_journal_seq_nonneg"),
            sa.UniqueConstraint("tenant_id", "fiscal_year_code", "prefix", name="uq_journal_seq_scope"),
        )
        op.create_index("ix_journal_sequences_tenant_id", "journal_sequences", ["tenant_id"])

    # 4. Period opening balance carry-forward snapshots
    if not _table_exists(bind, "period_opening_balances"):
        op.create_table(
            "period_opening_balances",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("fiscal_year_id", sa.UUID(as_uuid=True), sa.ForeignKey("fiscal_years.id", ondelete="CASCADE"), nullable=False),
            sa.Column("gl_account_id", sa.UUID(as_uuid=True), sa.ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("opening_debit_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("opening_credit_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("net_balance_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("source_closing_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("opening_debit_cents >= 0 AND opening_credit_cents >= 0", name="ck_pob_nonneg"),
            sa.UniqueConstraint("tenant_id", "fiscal_year_id", "gl_account_id", name="uq_pob_tenant_fy_acct"),
        )
        op.create_index("ix_period_opening_balances_tenant_id", "period_opening_balances", ["tenant_id"])
        op.create_index("ix_period_opening_balances_fy_id", "period_opening_balances", ["fiscal_year_id"])

    # 5. Accounting approval policies table
    if not _table_exists(bind, "accounting_approval_policies"):
        op.create_table(
            "accounting_approval_policies",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("manual_journal_threshold_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("reversal_requires_approval", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("period_close_requires_dual_control", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("max_single_journal_cents", sa.BigInteger(), nullable=True),
            sa.Column("updated_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("manual_journal_threshold_cents >= 0", name="ck_aap_threshold_nonneg"),
            sa.CheckConstraint(
                "max_single_journal_cents IS NULL OR max_single_journal_cents > 0",
                name="ck_aap_max_journal_pos",
            ),
            sa.UniqueConstraint("tenant_id", name="uq_accounting_approval_policies_tenant"),
        )
        op.create_index("ix_accounting_approval_policies_tenant_id", "accounting_approval_policies", ["tenant_id"])

        # Seed default platform-level approval policy
        now = datetime.now(timezone.utc)
        policy_id = uuid.uuid4()
        if _is_offline():
            op.execute(
                sa.text(
                    "INSERT INTO accounting_approval_policies "
                    "(id, tenant_id, manual_journal_threshold_cents, reversal_requires_approval, "
                    "period_close_requires_dual_control, created_at, updated_at) "
                    f"VALUES ('{policy_id}', NULL, 0, true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                )
            )
        else:
            existing_global = bind.execute(
                sa.text("SELECT COUNT(1) FROM accounting_approval_policies WHERE tenant_id IS NULL")
            ).scalar()
            if not existing_global:
                bind.execute(
                    sa.text(
                        "INSERT INTO accounting_approval_policies "
                        "(id, tenant_id, manual_journal_threshold_cents, reversal_requires_approval, "
                        "period_close_requires_dual_control, created_at, updated_at) "
                        "VALUES (:id, NULL, 0, true, true, :now, :now)"
                    ),
                    {"id": policy_id, "now": now},
                )

    # 6. Persistent append-only accounting_audit_logs table
    if not _table_exists(bind, "accounting_audit_logs"):
        op.create_table(
            "accounting_audit_logs",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("actor_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("actor_role", sa.String(48), nullable=False),
            sa.Column("action", sa.String(64), nullable=False),
            sa.Column("entity_type", sa.String(48), nullable=False),
            sa.Column("entity_id", sa.String(64), nullable=False),
            sa.Column("before_json", json_type, nullable=True),
            sa.Column("after_json", json_type, nullable=True),
            sa.Column("client_ip", sa.String(64), nullable=False, server_default=sa.text("'127.0.0.1'")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_acct_audit_tenant_created", "accounting_audit_logs", ["tenant_id", "created_at"])
        op.create_index("ix_acct_audit_entity", "accounting_audit_logs", ["entity_type", "entity_id"])
        op.create_index("ix_acct_audit_action", "accounting_audit_logs", ["action"])

    # 7. Guardrail #2: PostgreSQL immutability triggers
    # - Block all UPDATE/DELETE on posted/reversed journal_lines
    # - Block DELETE on posted/reversed journal_entries (while permitting reversed_by_entry_id/status header updates)
    # - Block all UPDATE/DELETE on accounting_audit_logs (append-only)
    if is_postgres:
        op.execute(
            sa.text(
                """
                CREATE OR REPLACE FUNCTION fn_prevent_posted_journal_line_mutation()
                RETURNS TRIGGER AS $$
                DECLARE
                    v_status TEXT;
                BEGIN
                    SELECT status::text INTO v_status
                    FROM journal_entries
                    WHERE id = COALESCE(OLD.journal_entry_id, NEW.journal_entry_id);

                    IF v_status IN ('POSTED', 'REVERSED') THEN
                        RAISE EXCEPTION 'Immutable ledger violation: cannot % journal_lines for % journal_entry %',
                            TG_OP, v_status, COALESCE(OLD.journal_entry_id, NEW.journal_entry_id);
                    END IF;

                    IF TG_OP = 'DELETE' THEN
                        RETURN OLD;
                    END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;
                """
            )
        )
        op.execute(
            sa.text("DROP TRIGGER IF EXISTS trg_journal_lines_immutable_posted ON journal_lines;")
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_journal_lines_immutable_posted
                BEFORE UPDATE OR DELETE ON journal_lines
                FOR EACH ROW
                EXECUTE FUNCTION fn_prevent_posted_journal_line_mutation();
                """
            )
        )

        op.execute(
            sa.text(
                """
                CREATE OR REPLACE FUNCTION fn_prevent_posted_journal_entry_delete()
                RETURNS TRIGGER AS $$
                BEGIN
                    IF OLD.status::text IN ('POSTED', 'REVERSED') THEN
                        RAISE EXCEPTION 'Immutable ledger violation: cannot DELETE % journal_entry %',
                            OLD.status::text, OLD.id;
                    END IF;
                    RETURN OLD;
                END;
                $$ LANGUAGE plpgsql;
                """
            )
        )
        op.execute(
            sa.text("DROP TRIGGER IF EXISTS trg_journal_entries_no_delete_posted ON journal_entries;")
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_journal_entries_no_delete_posted
                BEFORE DELETE ON journal_entries
                FOR EACH ROW
                EXECUTE FUNCTION fn_prevent_posted_journal_entry_delete();
                """
            )
        )

        op.execute(
            sa.text(
                """
                CREATE OR REPLACE FUNCTION fn_prevent_accounting_audit_log_mutation()
                RETURNS TRIGGER AS $$
                BEGIN
                    RAISE EXCEPTION 'Immutable audit trail violation: accounting_audit_logs is append-only (cannot %)',
                        TG_OP;
                END;
                $$ LANGUAGE plpgsql;
                """
            )
        )
        op.execute(
            sa.text("DROP TRIGGER IF EXISTS trg_accounting_audit_logs_append_only ON accounting_audit_logs;")
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_accounting_audit_logs_append_only
                BEFORE UPDATE OR DELETE ON accounting_audit_logs
                FOR EACH ROW
                EXECUTE FUNCTION fn_prevent_accounting_audit_log_mutation();
                """
            )
        )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.execute(sa.text("DROP TRIGGER IF EXISTS trg_accounting_audit_logs_append_only ON accounting_audit_logs;"))
        op.execute(sa.text("DROP FUNCTION IF EXISTS fn_prevent_accounting_audit_log_mutation();"))
        op.execute(sa.text("DROP TRIGGER IF EXISTS trg_journal_entries_no_delete_posted ON journal_entries;"))
        op.execute(sa.text("DROP FUNCTION IF EXISTS fn_prevent_posted_journal_entry_delete();"))
        op.execute(sa.text("DROP TRIGGER IF EXISTS trg_journal_lines_immutable_posted ON journal_lines;"))
        op.execute(sa.text("DROP FUNCTION IF EXISTS fn_prevent_posted_journal_line_mutation();"))

    op.drop_table("accounting_audit_logs")
    op.drop_table("accounting_approval_policies")
    op.drop_table("period_opening_balances")
    op.drop_table("journal_sequences")

    op.drop_constraint("ck_journal_sod_maker_neq_checker", "journal_entries", type_="check")
    for col in (
        "rejection_reason",
        "rejected_at",
        "rejected_by_user_id",
        "approved_at",
        "approved_by_user_id",
        "submitted_at",
        "submitted_by_user_id",
        "requires_approval",
    ):
        op.drop_column("journal_entries", col)
