"""Wave 1 Hardening Migration: Complete Ledger Immutability Triggers (DB-001) & WPS Payroll Runs (BIZ-001).

Revision ID: 20261231_0015
Revises: 20261231_0014
Create Date: 2026-12-30 02:05:00+00:00

WARNING: STAGED FOR REVIEW ONLY — DO NOT EXECUTE AGAINST LIVE PRODUCTION DBS
WITHOUT PRE-CHANGE BACKUP (`remediation-backups/wave1-pg-pre/`) AND MAINTENANCE WINDOW.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261231_0015"
down_revision: str | Sequence[str] | None = "20261231_0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return False
    return sa.inspect(bind).has_table(table_name)


def _index_exists(bind: sa.Connection, table_name: str, index_name: str) -> bool:
    if _is_offline():
        return False
    return any(idx["name"] == index_name for idx in sa.inspect(bind).get_indexes(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    # 1. DB-001: Close PostgreSQL ledger immutability trigger gaps
    #    - Extend journal_lines trigger to BEFORE INSERT OR UPDATE OR DELETE
    #    - Add BEFORE UPDATE trigger on journal_entries allowing only POSTED -> REVERSED linkage
    if is_postgres:
        op.execute(
            sa.text(
                "DROP TRIGGER IF EXISTS trg_journal_lines_immutable_posted ON journal_lines;"
            )
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_journal_lines_immutable_posted
                BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
                FOR EACH ROW
                EXECUTE FUNCTION fn_prevent_posted_journal_line_mutation();
                """
            )
        )

        op.execute(
            sa.text(
                """
                CREATE OR REPLACE FUNCTION fn_prevent_posted_journal_entry_update()
                RETURNS TRIGGER AS $$
                BEGIN
                    IF OLD.status::text IN ('POSTED', 'REVERSED') THEN
                        IF NOT (
                            OLD.status::text = 'POSTED'
                            AND NEW.status::text = 'REVERSED'
                            AND NEW.entry_number IS NOT DISTINCT FROM OLD.entry_number
                            AND NEW.reference_type IS NOT DISTINCT FROM OLD.reference_type
                            AND NEW.reference_id IS NOT DISTINCT FROM OLD.reference_id
                            AND NEW.entry_date IS NOT DISTINCT FROM OLD.entry_date
                            AND NEW.description_en IS NOT DISTINCT FROM OLD.description_en
                            AND NEW.description_ar IS NOT DISTINCT FROM OLD.description_ar
                            AND NEW.original_currency IS NOT DISTINCT FROM OLD.original_currency
                            AND NEW.fx_rate_to_usd IS NOT DISTINCT FROM OLD.fx_rate_to_usd
                            AND NEW.total_debit_cents IS NOT DISTINCT FROM OLD.total_debit_cents
                            AND NEW.total_credit_cents IS NOT DISTINCT FROM OLD.total_credit_cents
                            AND NEW.accounting_period_id IS NOT DISTINCT FROM OLD.accounting_period_id
                            AND NEW.created_by_user_id IS NOT DISTINCT FROM OLD.created_by_user_id
                            AND NEW.posted_at IS NOT DISTINCT FROM OLD.posted_at
                        ) THEN
                            RAISE EXCEPTION
                                'Immutable ledger violation: cannot UPDATE financial/header fields on % journal_entry %',
                                OLD.status::text, OLD.id;
                        END IF;
                    END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;
                """
            )
        )
        op.execute(
            sa.text(
                "DROP TRIGGER IF EXISTS trg_journal_entries_immutable_posted ON journal_entries;"
            )
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_journal_entries_immutable_posted
                BEFORE UPDATE ON journal_entries
                FOR EACH ROW
                EXECUTE FUNCTION fn_prevent_posted_journal_entry_update();
                """
            )
        )

    # 2. BIZ-001: Persistent WPS Payroll Runs table for duplicate protection & server-side SoD
    if not _table_exists(bind, "wps_payroll_runs"):
        op.create_table(
            "wps_payroll_runs",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column("pay_period", sa.String(7), nullable=False),
            sa.Column("establishment_id", sa.String(48), nullable=False),
            sa.Column("bank_routing_code", sa.String(32), nullable=False),
            sa.Column("export_format", sa.String(8), nullable=False, server_default=sa.text("'SIF'")),
            sa.Column(
                "status",
                sa.String(24),
                nullable=False,
                server_default=sa.text("'PENDING_APPROVAL'"),
            ),
            sa.Column("included_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("total_net_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("file_sha256", sa.String(64), nullable=True),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), nullable=False),
            sa.Column("approved_by_user_id", sa.UUID(as_uuid=True), nullable=True),
            sa.Column("exported_by_user_id", sa.UUID(as_uuid=True), nullable=True),
            sa.Column("override_used", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("override_reason", sa.String(240), nullable=True),
            sa.Column(
                "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
            ),
            sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("exported_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint(
                "tenant_id",
                "pay_period",
                "establishment_id",
                name="uq_wps_payroll_runs_tenant_period_est",
            ),
            sa.CheckConstraint(
                "status IN ('PENDING_APPROVAL', 'APPROVED', 'EXPORTED')",
                name="ck_wps_payroll_runs_status",
            ),
            sa.CheckConstraint(
                "included_count >= 0 AND total_net_cents >= 0",
                name="ck_wps_payroll_runs_nonneg",
            ),
            sa.CheckConstraint(
                "approved_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id OR override_used = true",
                name="ck_wps_payroll_runs_sod",
            ),
        )
    if _table_exists(bind, "wps_payroll_runs") and not _index_exists(
        bind, "wps_payroll_runs", "ix_wps_payroll_runs_tenant_period"
    ):
        op.create_index(
            "ix_wps_payroll_runs_tenant_period",
            "wps_payroll_runs",
            ["tenant_id", "pay_period"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.execute(
            sa.text(
                "DROP TRIGGER IF EXISTS trg_journal_entries_immutable_posted ON journal_entries;"
            )
        )
        op.execute(
            sa.text("DROP FUNCTION IF EXISTS fn_prevent_posted_journal_entry_update();")
        )
        op.execute(
            sa.text(
                "DROP TRIGGER IF EXISTS trg_journal_lines_immutable_posted ON journal_lines;"
            )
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

    if _table_exists(bind, "wps_payroll_runs"):
        op.drop_table("wps_payroll_runs")
