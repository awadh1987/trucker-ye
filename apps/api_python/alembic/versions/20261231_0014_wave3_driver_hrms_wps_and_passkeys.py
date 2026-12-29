"""Wave 3 Additive Schema: Driver HRMS & WPS Payroll Contracts + Host-Bound WebAuthn Passkeys.

Revision ID: 20261231_0014
Revises: 20261231_0013
Create Date: 2026-12-29 14:55:00+00:00

NOTE: Authored for review ONLY. Do NOT execute automatically against live production DBs.
All operations are idempotent (`IF NOT EXISTS` safe on PostgreSQL and SQLite).
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261231_0014"
down_revision: str | Sequence[str] | None = "20261231_0013"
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
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()
    empty_obj_default = sa.text("'{}'::jsonb") if is_postgres else sa.text("'{}'")
    empty_arr_default = sa.text("'[]'::jsonb") if is_postgres else sa.text("'[]'")

    # 1. Wave 3 A5: Driver HRMS Contracts, Compliance & Regional WPS Payroll
    if not _table_exists(bind, "driver_contracts_wps"):
        op.create_table(
            "driver_contracts_wps",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "driver_user_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("employee_code", sa.String(48), nullable=False),
            sa.Column("driver_name_en", sa.String(160), nullable=False),
            sa.Column("driver_name_ar", sa.String(160), nullable=False),
            sa.Column(
                "tenant_scope_type",
                sa.String(32),
                nullable=False,
                server_default=sa.text("'CARRIER_FLEET'"),
            ),
            sa.Column("id_type", sa.String(32), nullable=False, server_default=sa.text("'IQAMA'")),
            sa.Column("identity_number", sa.String(32), nullable=False),
            sa.Column("cdl_license_number", sa.String(64), nullable=False),
            sa.Column(
                "cdl_license_type", sa.String(24), nullable=False, server_default=sa.text("'HEAVY'")
            ),
            sa.Column("cdl_expiry_date", sa.Date(), nullable=False),
            sa.Column("medical_card_number", sa.String(64), nullable=True),
            sa.Column("medical_card_expiry_date", sa.Date(), nullable=False),
            sa.Column("iqama_or_border_expiry_date", sa.Date(), nullable=True),
            sa.Column(
                "contract_type",
                sa.String(32),
                nullable=False,
                server_default=sa.text("'FIXED_TERM'"),
            ),
            sa.Column("contract_start_date", sa.Date(), nullable=False),
            sa.Column("contract_end_date", sa.Date(), nullable=True),
            sa.Column("iban_number", sa.String(34), nullable=False),
            sa.Column("bank_code", sa.String(32), nullable=False),
            sa.Column("bank_name", sa.String(120), nullable=False),
            sa.Column("currency_code", sa.String(16), nullable=False, server_default=sa.text("'SAR'")),
            sa.Column("base_salary_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column(
                "housing_allowance_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")
            ),
            sa.Column(
                "transport_allowance_cents",
                sa.BigInteger(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column(
                "trip_allowance_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")
            ),
            sa.Column(
                "fuel_advance_deduction_cents",
                sa.BigInteger(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column(
                "other_deduction_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")
            ),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column(
                "custom_attributes", json_type, nullable=False, server_default=empty_obj_default
            ),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), nullable=True),
            sa.Column(
                "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
            ),
            sa.Column(
                "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
            ),
            sa.UniqueConstraint(
                "tenant_id", "employee_code", name="uq_driver_contracts_wps_tenant_code"
            ),
            sa.CheckConstraint(
                "tenant_scope_type IN ('CARRIER_FLEET', 'FREIGHT_FORWARDER_3PL', 'UN_NGO_HUMANITARIAN')",
                name="ck_driver_contracts_wps_scope_type",
            ),
            sa.CheckConstraint(
                "base_salary_cents >= 0 AND housing_allowance_cents >= 0 "
                "AND transport_allowance_cents >= 0 AND trip_allowance_cents >= 0 "
                "AND fuel_advance_deduction_cents >= 0 AND other_deduction_cents >= 0",
                name="ck_driver_contracts_wps_nonneg",
            ),
        )
    if _table_exists(bind, "driver_contracts_wps") and not _index_exists(
        bind, "driver_contracts_wps", "ix_driver_contracts_wps_tenant_active"
    ):
        op.create_index(
            "ix_driver_contracts_wps_tenant_active",
            "driver_contracts_wps",
            ["tenant_id", "is_active"],
        )

    # 2. Wave 3 A5: Host-Bound (RP_ID) & Tenant-Isolated WebAuthn Passkeys
    if not _table_exists(bind, "user_webauthn_passkeys"):
        op.create_table(
            "user_webauthn_passkeys",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("user_email", sa.String(255), nullable=False),
            sa.Column("rp_id", sa.String(255), nullable=False),
            sa.Column("credential_id", sa.String(512), nullable=False),
            sa.Column("public_key_b64", sa.Text(), nullable=True),
            sa.Column("sign_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column(
                "device_label",
                sa.String(128),
                nullable=False,
                server_default=sa.text("'Platform Biometric Passkey'"),
            ),
            sa.Column(
                "transports_json", json_type, nullable=False, server_default=empty_arr_default
            ),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
            ),
            sa.Column(
                "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
            ),
            sa.UniqueConstraint(
                "tenant_id",
                "rp_id",
                "credential_id",
                name="uq_user_webauthn_passkeys_tenant_rp_cred",
            ),
        )
    if _table_exists(bind, "user_webauthn_passkeys") and not _index_exists(
        bind, "user_webauthn_passkeys", "ix_user_webauthn_passkeys_tenant_rp_email"
    ):
        op.create_index(
            "ix_user_webauthn_passkeys_tenant_rp_email",
            "user_webauthn_passkeys",
            ["tenant_id", "rp_id", "user_email"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    for table_name in ("user_webauthn_passkeys", "driver_contracts_wps"):
        if _table_exists(bind, table_name):
            op.drop_table(table_name)
