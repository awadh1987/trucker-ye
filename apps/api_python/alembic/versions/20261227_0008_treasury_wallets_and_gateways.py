"""Wave 4 Accounting: Treasury Vaults/Wallets, Payment Gateways (AES-256-GCM) & Payout Dispatch Log.

Revision ID: 20261227_0008
Revises: 20261226_0007
Create Date: 2026-12-21 16:57:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261227_0008"
down_revision: str | Sequence[str] | None = "20261226_0007"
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
        return table_name in {"bank_accounts", "journal_entries", "tenants", "users"}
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

    # 1. Extend bank_accounts with additive Vault / Bank / E-Wallet & routing columns
    if _table_exists(bind, "bank_accounts"):
        add_cols = [
            ("account_type", sa.Column("account_type", sa.String(16), nullable=False, server_default=sa.text("'BANK'"))),
            ("provider_code", sa.Column("provider_code", sa.String(32), nullable=False, server_default=sa.text("'MANUAL'"))),
            ("party_scope", sa.Column("party_scope", sa.String(16), nullable=False, server_default=sa.text("'TENANT'"))),
            ("account_holder_name", sa.Column("account_holder_name", sa.String(160), nullable=False, server_default=sa.text("''"))),
            ("wallet_phone_or_number", sa.Column("wallet_phone_or_number", sa.String(64), nullable=True)),
            ("branch_or_agent", sa.Column("branch_or_agent", sa.String(120), nullable=True)),
            ("transfer_fee_bps", sa.Column("transfer_fee_bps", sa.Integer(), nullable=False, server_default=sa.text("0"))),
            ("daily_limit_cents", sa.Column("daily_limit_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0"))),
            ("is_default_receipt", sa.Column("is_default_receipt", sa.Boolean(), nullable=False, server_default=sa.text("false"))),
            ("is_default_disbursement", sa.Column("is_default_disbursement", sa.Boolean(), nullable=False, server_default=sa.text("false"))),
            ("opening_balance_cents", sa.Column("opening_balance_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0"))),
            ("opening_balance_date", sa.Column("opening_balance_date", sa.Date(), nullable=True)),
            ("opening_journal_entry_id", sa.Column("opening_journal_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True)),
            ("archived_at", sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True)),
        ]
        for col_name, col_def in add_cols:
            if not _column_exists(bind, "bank_accounts", col_name):
                op.add_column("bank_accounts", col_def)

    # 2. Create payment_gateways (AES-256-GCM enc:v1:... encrypted secrets, write-only)
    if not _table_exists(bind, "payment_gateways"):
        op.create_table(
            "payment_gateways",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("party_scope", sa.String(16), nullable=False, server_default=sa.text("'TENANT'")),
            sa.Column("bank_account_id", sa.UUID(as_uuid=True), sa.ForeignKey("bank_accounts.id", ondelete="SET NULL"), nullable=True),
            sa.Column("provider", sa.String(32), nullable=False),
            sa.Column("display_name_en", sa.String(160), nullable=False),
            sa.Column("display_name_ar", sa.String(160), nullable=False),
            sa.Column("merchant_id", sa.String(128), nullable=False),
            sa.Column("endpoint_url", sa.String(512), nullable=False, server_default=sa.text("''")),
            sa.Column("api_secret_enc", sa.Text(), nullable=True),
            sa.Column("api_secret_last4", sa.String(8), nullable=True),
            sa.Column("webhook_secret_enc", sa.Text(), nullable=True),
            sa.Column("sandbox_mode", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("is_escrow_gateway", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("updated_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("party_scope IN ('PLATFORM', 'TENANT')", name="ck_pgw_party_scope"),
            sa.UniqueConstraint("tenant_id", "provider", "merchant_id", name="uq_pgw_tenant_provider_merchant"),
        )
        op.create_index("ix_payment_gateways_tenant_active", "payment_gateways", ["tenant_id", "is_active"])

    # 3. Create payment_gateway_transactions (live payout dispatch & webhook callback audit log)
    if not _table_exists(bind, "payment_gateway_transactions"):
        op.create_table(
            "payment_gateway_transactions",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("gateway_id", sa.UUID(as_uuid=True), sa.ForeignKey("payment_gateways.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("bank_account_id", sa.UUID(as_uuid=True), sa.ForeignKey("bank_accounts.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("dispatch_number", sa.String(40), nullable=False),
            sa.Column("idempotency_key", sa.String(128), nullable=False),
            sa.Column("direction", sa.String(24), nullable=False, server_default=sa.text("'PAYOUT'")),
            sa.Column("source_type", sa.String(32), nullable=False),
            sa.Column("source_id", sa.String(64), nullable=False),
            sa.Column("beneficiary_name", sa.String(160), nullable=False),
            sa.Column("beneficiary_account", sa.String(80), nullable=False),
            sa.Column("amount_cents", sa.BigInteger(), nullable=False),
            sa.Column("fee_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("currency_code", curr_enum, nullable=False, server_default=sa.text("'USD'")),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'QUEUED'")),
            sa.Column("external_reference_id", sa.String(128), nullable=True),
            sa.Column("redacted_response_json", json_type, nullable=True),
            sa.Column("error_message", sa.String(320), nullable=True),
            sa.Column("journal_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("initiated_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("executed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("amount_cents > 0 AND fee_cents >= 0", name="ck_pgw_tx_amounts"),
            sa.CheckConstraint("direction IN ('PAYOUT', 'COLLECTION', 'WEBHOOK_CALLBACK')", name="ck_pgw_tx_direction"),
            sa.CheckConstraint("status IN ('QUEUED', 'PENDING_OTP', 'EXECUTED', 'FAILED', 'RECONCILED')", name="ck_pgw_tx_status"),
            sa.UniqueConstraint("dispatch_number", name="uq_pgw_tx_dispatch_number"),
            sa.UniqueConstraint("idempotency_key", name="uq_pgw_tx_idempotency_key"),
        )
        op.create_index("ix_pgw_tx_tenant_created", "payment_gateway_transactions", ["tenant_id", "created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    if _table_exists(bind, "payment_gateway_transactions"):
        op.drop_index("ix_pgw_tx_tenant_created", table_name="payment_gateway_transactions")
        op.drop_table("payment_gateway_transactions")
    if _table_exists(bind, "payment_gateways"):
        op.drop_index("ix_payment_gateways_tenant_active", table_name="payment_gateways")
        op.drop_table("payment_gateways")
    if _table_exists(bind, "bank_accounts"):
        for col_name in (
            "archived_at",
            "opening_journal_entry_id",
            "opening_balance_date",
            "opening_balance_cents",
            "is_default_disbursement",
            "is_default_receipt",
            "daily_limit_cents",
            "transfer_fee_bps",
            "branch_or_agent",
            "wallet_phone_or_number",
            "account_holder_name",
            "party_scope",
            "provider_code",
            "account_type",
        ):
            if _column_exists(bind, "bank_accounts", col_name):
                op.drop_column("bank_accounts", col_name)
