"""Phase 5 Accounting: Multi-Company Consolidation (IAS 21 CTA), Intercompany Eliminations & Transactional Outbox/DLQ.

Revision ID: 20261225_0006
Revises: 20261224_0005
Create Date: 2026-12-21 15:10:00+00:00
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261225_0006"
down_revision: str | Sequence[str] | None = "20261224_0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ALL_CURRENCIES: tuple[str, ...] = (
    "USD", "SAR", "YER_ADEN", "YER_SANAA",
    "AED", "QAR", "KWD", "BHD", "OMR",
    "EUR", "GBP", "CNY", "TRY", "EGP", "JOD", "INR",
)

PHASE5_COA_ROWS: list[tuple[str, str, str, str, str]] = [
    ("1160", "Intercompany Due From Affiliates", "ذمم مدينة بين الشركات الشقيقة", "ASSET", "DEBIT"),
    ("2050", "Intercompany Due To Affiliates", "ذمم دائنة بين الشركات الشقيقة", "LIABILITY", "CREDIT"),
    ("2220", "Accrued Driver Payroll & EOSB Indemnity (IAS 19)", "رواتب السائقين ومكافأة نهاية الخدمة المستحقة", "LIABILITY", "CREDIT"),
    ("3100", "Cumulative Translation Adjustment — OCI (IAS 21 CTA)", "احتياطي فروقات ترجمة العملات (IAS 21 CTA)", "EQUITY", "CREDIT"),
    ("4090", "Intercompany Freight & Fleet Revenue", "إيرادات الشحن والأسطول بين الشركات الشقيقة", "REVENUE", "CREDIT"),
    ("5020", "Customs Duties, Port & Brokerage Clearance Cost", "تكلفة الرسوم الجمركية والموانئ والتخليص", "EXPENSE", "DEBIT"),
    ("5090", "Intercompany Freight & Fleet Cost", "تكلفة الشحن والأسطول بين الشركات الشقيقة", "EXPENSE", "DEBIT"),
    ("6300", "Fleet Salaries, Driver Wages & EOSB Expense", "رواتب الأسطول وأجور السائقين ونهاية الخدمة", "EXPENSE", "DEBIT"),
]


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"gl_accounts", "journal_entries", "tenants", "users"}
    return sa.inspect(bind).has_table(table_name)


def _currency_enum(is_postgres: bool) -> sa.TypeEngine:
    if is_postgres:
        return postgresql.ENUM(*ALL_CURRENCIES, name="currency_code_enum", create_type=False)
    return sa.Enum(*ALL_CURRENCIES, name="currency_code_enum")


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()
    curr_enum = _currency_enum(is_postgres)

    # 1. Seed 8 new Phase 5 GL accounts (is_system_account=true, is_active=true, is_control_account=false)
    if _table_exists(bind, "gl_accounts"):
        for code, name_en, name_ar, category, normal_bal in PHASE5_COA_ROWS:
            aid = uuid.uuid4()
            if _is_offline():
                op.execute(
                    sa.text(
                        "INSERT INTO gl_accounts "
                        "(id, account_code, name_en, name_ar, category, normal_balance, is_system_account, is_active, is_control_account, created_at, updated_at) "
                        f"VALUES ('{aid}', '{code}', '{name_en.replace(chr(39), chr(39)*2)}', '{name_ar.replace(chr(39), chr(39)*2)}', "
                        f"'{category}', '{normal_bal}', true, true, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) "
                        "ON CONFLICT (account_code) DO NOTHING"
                    )
                )
            else:
                exists = bind.execute(
                    sa.text("SELECT 1 FROM gl_accounts WHERE account_code = :code"),
                    {"code": code},
                ).scalar()
                if not exists:
                    now = datetime.now(timezone.utc)
                    bind.execute(
                        sa.text(
                            "INSERT INTO gl_accounts "
                            "(id, account_code, name_en, name_ar, category, normal_balance, is_system_account, is_active, is_control_account, created_at, updated_at) "
                            "VALUES (:id, :code, :en, :ar, :cat, :nb, true, true, false, :now, :now)"
                        ),
                        {"id": aid, "code": code, "en": name_en, "ar": name_ar, "cat": category, "nb": normal_bal, "now": now},
                    )

    # 2. Multi-Company Consolidation & Intercompany Tables
    if not _table_exists(bind, "consolidation_groups"):
        op.create_table(
            "consolidation_groups",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("code", sa.String(32), nullable=False),
            sa.Column("name_en", sa.String(160), nullable=False),
            sa.Column("name_ar", sa.String(160), nullable=False),
            sa.Column("reporting_currency", curr_enum, nullable=False, server_default=sa.text("'USD'")),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("code", name="uq_consolidation_groups_code"),
        )

    if not _table_exists(bind, "consolidation_group_entities"):
        op.create_table(
            "consolidation_group_entities",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("group_id", sa.UUID(as_uuid=True), sa.ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("entity_name", sa.String(160), nullable=False),
            sa.Column("functional_currency", curr_enum, nullable=False, server_default=sa.text("'USD'")),
            sa.Column("ownership_pct_bps", sa.Integer(), nullable=False, server_default=sa.text("10000")),
            sa.Column("consolidation_method", sa.String(16), nullable=False, server_default=sa.text("'FULL'")),
            sa.Column("is_parent", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("ownership_pct_bps >= 1 AND ownership_pct_bps <= 10000", name="ck_cge_ownership_bps"),
            sa.UniqueConstraint("group_id", "tenant_id", name="uq_cge_group_tenant"),
        )
        op.create_index("ix_cge_group_id", "consolidation_group_entities", ["group_id"])

    if not _table_exists(bind, "group_coa_mappings"):
        op.create_table(
            "group_coa_mappings",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("group_id", sa.UUID(as_uuid=True), sa.ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False),
            sa.Column("local_account_code", sa.String(16), nullable=False),
            sa.Column("group_account_code", sa.String(16), nullable=False),
            sa.Column("group_account_name_en", sa.String(160), nullable=False),
            sa.Column("group_account_name_ar", sa.String(160), nullable=False),
            sa.Column("eliminate_on_consolidation", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("group_id", "local_account_code", name="uq_group_coa_local_code"),
        )
        op.create_index("ix_group_coa_mappings_group_id", "group_coa_mappings", ["group_id"])

    if not _table_exists(bind, "intercompany_transactions"):
        op.create_table(
            "intercompany_transactions",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("group_id", sa.UUID(as_uuid=True), sa.ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False),
            sa.Column("reference_code", sa.String(64), nullable=False),
            sa.Column("seller_tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("buyer_tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("tx_date", sa.Date(), nullable=False),
            sa.Column("amount_cents", sa.BigInteger(), nullable=False),
            sa.Column("buyer_recorded_cents", sa.BigInteger(), nullable=True),
            sa.Column("currency_code", curr_enum, nullable=False, server_default=sa.text("'USD'")),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'OPEN'")),
            sa.Column("seller_journal_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("buyer_journal_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("elimination_journal_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("description", sa.String(240), nullable=False, server_default=sa.text("''")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("amount_cents > 0", name="ck_ic_tx_amount_pos"),
            sa.CheckConstraint("seller_tenant_id <> buyer_tenant_id", name="ck_ic_tx_distinct_entities"),
        )
        op.create_index("ix_ic_tx_group_id", "intercompany_transactions", ["group_id"])
        op.create_index("ix_ic_tx_status", "intercompany_transactions", ["status"])

    if not _table_exists(bind, "consolidation_runs"):
        op.create_table(
            "consolidation_runs",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("group_id", sa.UUID(as_uuid=True), sa.ForeignKey("consolidation_groups.id", ondelete="CASCADE"), nullable=False),
            sa.Column("period_name", sa.String(24), nullable=False),
            sa.Column("as_of_date", sa.Date(), nullable=False),
            sa.Column("reporting_currency", curr_enum, nullable=False, server_default=sa.text("'USD'")),
            sa.Column("total_assets_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("total_liabilities_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("total_equity_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("cta_total_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("eliminations_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("is_balanced", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("consolidated_tb_json", json_type, nullable=False),
            sa.Column("eliminations_json", json_type, nullable=False),
            sa.Column("executed_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("group_id", "period_name", name="uq_consolidation_run_group_period"),
        )

    # 3. Transactional Outbox & Dead-Letter Queue (DLQ) Tables
    if not _table_exists(bind, "accounting_outbox_events"):
        op.create_table(
            "accounting_outbox_events",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("idempotency_key", sa.String(128), nullable=False),
            sa.Column("event_type", sa.String(48), nullable=False),
            sa.Column("aggregate_type", sa.String(48), nullable=False),
            sa.Column("aggregate_id", sa.String(64), nullable=False),
            sa.Column("payload_json", json_type, nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'PENDING'")),
            sa.Column("retry_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("max_retries", sa.Integer(), nullable=False, server_default=sa.text("5")),
            sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("last_error", sa.String(500), nullable=True),
            sa.Column("journal_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("retry_count >= 0 AND max_retries >= 1", name="ck_outbox_retry_bounds"),
            sa.UniqueConstraint("idempotency_key", name="uq_accounting_outbox_idempotency"),
        )
        op.create_index("ix_outbox_status_next_retry", "accounting_outbox_events", ["status", "next_retry_at"])
        op.create_index("ix_outbox_event_type", "accounting_outbox_events", ["event_type"])

    if not _table_exists(bind, "accounting_outbox_deliveries"):
        op.create_table(
            "accounting_outbox_deliveries",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("event_id", sa.UUID(as_uuid=True), sa.ForeignKey("accounting_outbox_events.id", ondelete="CASCADE"), nullable=False),
            sa.Column("attempt_number", sa.Integer(), nullable=False),
            sa.Column("status", sa.String(24), nullable=False),
            sa.Column("error_message", sa.String(500), nullable=True),
            sa.Column("duration_ms", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("attempted_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_outbox_deliveries_event_id", "accounting_outbox_deliveries", ["event_id"])


def downgrade() -> None:
    op.drop_table("accounting_outbox_deliveries")
    op.drop_table("accounting_outbox_events")
    op.drop_table("consolidation_runs")
    op.drop_table("intercompany_transactions")
    op.drop_table("group_coa_mappings")
    op.drop_table("consolidation_group_entities")
    op.drop_table("consolidation_groups")
