"""Wave 2 Hardening Migration: Missing UNIQUE Constraints & Persistent ZATCA Hash Chain (DB-002, BIZ-003).

Revision ID: 20261231_0016
Revises: 20261231_0015
Create Date: 2026-12-30 02:25:00+00:00

WARNING: STAGED FOR REVIEW ONLY — DO NOT EXECUTE AGAINST LIVE PRODUCTION DBS
WITHOUT PRE-CHANGE BACKUP, DUPLICATE CHECK, AND MAINTENANCE WINDOW.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261231_0016"
down_revision: str | Sequence[str] | None = "20261231_0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_UNIQUE_SPECS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("ap_bills", "ap_bills_bill_number_key", ("bill_number",)),
    ("ap_bills", "ap_bills_idempotency_key_key", ("idempotency_key",)),
    ("ar_invoices", "ar_invoices_idempotency_key_key", ("idempotency_key",)),
    ("ar_invoices", "ar_invoices_invoice_number_key", ("invoice_number",)),
    ("fx_revaluation_runs", "fx_revaluation_runs_idempotency_key_key", ("idempotency_key",)),
    ("accounting_outbox_events", "uq_accounting_outbox_idempotency", ("idempotency_key",)),
)


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _constraint_exists(bind: sa.Connection, table_name: str, constraint_name: str) -> bool:
    if _is_offline() or bind.dialect.name != "postgresql":
        return False
    res = bind.execute(
        sa.text(
            """
            SELECT 1
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = current_schema()
              AND t.relname = :tbl
              AND c.conname = :cname
            LIMIT 1
            """
        ),
        {"tbl": table_name, "cname": constraint_name},
    ).scalar()
    return res is not None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = None if _is_offline() else sa.inspect(bind)

    # 1. Idempotently add the 6 missing UNIQUE constraints on template & drifted tenant DBs
    if bind.dialect.name == "postgresql":
        for table_name, constraint_name, cols in _UNIQUE_SPECS:
            if not _is_offline() and inspector is not None and not inspector.has_table(table_name):
                continue
            if _constraint_exists(bind, table_name, constraint_name):
                continue
            col_list = ", ".join(cols)
            op.execute(
                sa.text(
                    f"""
                    DO $$
                    BEGIN
                        IF NOT EXISTS (
                            SELECT 1 FROM pg_constraint
                            WHERE conname = '{constraint_name}'
                              AND conrelid = '{table_name}'::regclass
                        ) THEN
                            ALTER TABLE {table_name}
                                ADD CONSTRAINT {constraint_name} UNIQUE ({col_list});
                        END IF;
                    END $$;
                    """
                )
            )
    else:
        for table_name, constraint_name, cols in _UNIQUE_SPECS:
            if inspector is not None and inspector.has_table(table_name):
                existing_idx = {idx["name"] for idx in inspector.get_indexes(table_name)}
                if constraint_name not in existing_idx:
                    op.create_index(constraint_name, table_name, list(cols), unique=True)

    # 2. Persistent ZATCA Phase 2 invoice hash chain (BIZ-003)
    if _is_offline() or (inspector is not None and not inspector.has_table("zatca_invoice_chain")):
        op.create_table(
            "zatca_invoice_chain",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("tenant_id", sa.String(length=36), nullable=True),
            sa.Column("icv", sa.Integer(), nullable=False),
            sa.Column("invoice_uuid", sa.String(length=36), nullable=False),
            sa.Column("invoice_number", sa.String(length=120), nullable=False),
            sa.Column("previous_invoice_hash", sa.String(length=128), nullable=False),
            sa.Column("invoice_hash_b64", sa.String(length=128), nullable=False),
            sa.Column("invoice_hash_hex", sa.String(length=128), nullable=False),
            sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("tenant_id", "icv", name="uq_zatca_chain_tenant_icv"),
            sa.UniqueConstraint("invoice_uuid", name="uq_zatca_chain_invoice_uuid"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = None if _is_offline() else sa.inspect(bind)
    if _is_offline() or (inspector is not None and inspector.has_table("zatca_invoice_chain")):
        op.drop_table("zatca_invoice_chain")

    if bind.dialect.name == "postgresql":
        for table_name, constraint_name, _ in reversed(_UNIQUE_SPECS):
            op.execute(
                sa.text(
                    f"ALTER TABLE IF EXISTS {table_name} DROP CONSTRAINT IF EXISTS {constraint_name};"
                )
            )
    else:
        for table_name, constraint_name, _ in reversed(_UNIQUE_SPECS):
            if inspector is not None and inspector.has_table(table_name):
                op.drop_index(constraint_name, table_name=table_name)
