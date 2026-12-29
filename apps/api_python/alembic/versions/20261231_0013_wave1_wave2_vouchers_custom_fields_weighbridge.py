"""Wave 1 + Wave 2 Additive Schema: Gapless Voucher Sequences, Tenant Custom Fields & 80T Weighbridge Tickets.

Revision ID: 20261231_0013
Revises: 20261231_0012
Create Date: 2026-12-29 14:40:00+00:00

NOTE: Authored for review ONLY. Do NOT execute automatically against live production DBs.
All operations are idempotent (`IF NOT EXISTS` safe on PostgreSQL and SQLite).
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261231_0013"
down_revision: str | Sequence[str] | None = "20261231_0012"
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

    # 1. Wave 1: Gapless Atomic Voucher Sequences
    if not _table_exists(bind, "voucher_sequences"):
        op.create_table(
            "voucher_sequences",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_scope_key", sa.String(64), nullable=False),
            sa.Column("doc_type", sa.String(32), nullable=False),
            sa.Column("fiscal_year", sa.Integer(), nullable=False),
            sa.Column("prefix", sa.String(16), nullable=False),
            sa.Column("last_number", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint(
                "tenant_scope_key",
                "doc_type",
                "fiscal_year",
                name="uq_voucher_sequences_scope_type_year",
            ),
        )
    if _table_exists(bind, "voucher_sequences") and not _index_exists(
        bind, "voucher_sequences", "ix_voucher_sequences_tenant_scope_key"
    ):
        op.create_index(
            "ix_voucher_sequences_tenant_scope_key", "voucher_sequences", ["tenant_scope_key"]
        )

    # 2. Wave 2 A2: Tenant-Persisted Dynamic Custom Field Definitions
    if not _table_exists(bind, "custom_field_definitions"):
        op.create_table(
            "custom_field_definitions",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("entity_type", sa.String(32), nullable=False),
            sa.Column("field_key", sa.String(96), nullable=False),
            sa.Column("label_en", sa.String(160), nullable=False),
            sa.Column("label_ar", sa.String(160), nullable=False),
            sa.Column("field_type", sa.String(24), nullable=False, server_default=sa.text("'TEXT'")),
            sa.Column("is_required", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("promoted_from_other", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("options_json", json_type, nullable=False, server_default=empty_arr_default),
            sa.Column("validation_rules_json", json_type, nullable=False, server_default=empty_obj_default),
            sa.Column("default_value_json", json_type, nullable=True),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint(
                "tenant_id",
                "entity_type",
                "field_key",
                name="uq_custom_field_defs_tenant_entity_key",
            ),
            sa.CheckConstraint(
                "entity_type IN ('SHIPMENT', 'TENDER', 'PR', 'MANIFEST', 'VEHICLE', 'KYB_DOC')",
                name="ck_custom_field_defs_entity_type",
            ),
            sa.CheckConstraint(
                "field_type IN ('TEXT', 'NUMBER', 'DECIMAL', 'DATE', 'BOOLEAN', 'SELECT', 'MULTI_UOM')",
                name="ck_custom_field_defs_field_type",
            ),
        )
    if _table_exists(bind, "custom_field_definitions") and not _index_exists(
        bind, "custom_field_definitions", "ix_custom_field_defs_tenant_entity"
    ):
        op.create_index(
            "ix_custom_field_defs_tenant_entity",
            "custom_field_definitions",
            ["tenant_id", "entity_type"],
        )

    # 3. Wave 2 A3: IoT 80-Ton Weighbridge Scale Tickets
    if not _table_exists(bind, "weighbridge_tickets"):
        op.create_table(
            "weighbridge_tickets",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "shipment_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("shipments.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("ticket_number", sa.String(64), nullable=False),
            sa.Column("vehicle_plate", sa.String(40), nullable=False),
            sa.Column("scale_station_code", sa.String(64), nullable=False, server_default=sa.text("'WB-80T-MAIN'")),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'GATE_IN'")),
            sa.Column("version", sa.Integer(), nullable=False, server_default=sa.text("1")),
            sa.Column("input_uom", sa.String(16), nullable=False, server_default=sa.text("'KG'")),
            sa.Column("tare_weight_kg", sa.Numeric(12, 3), nullable=True),
            sa.Column("gross_weight_kg", sa.Numeric(12, 3), nullable=True),
            sa.Column("net_weight_kg", sa.Numeric(12, 3), nullable=True),
            sa.Column("declared_weight_kg", sa.Numeric(12, 3), nullable=True),
            sa.Column("max_legal_gross_kg", sa.Numeric(12, 3), nullable=False, server_default=sa.text("80000.000")),
            sa.Column("tolerance_pct", sa.Numeric(5, 2), nullable=False, server_default=sa.text("2.00")),
            sa.Column("variance_kg", sa.Numeric(12, 3), nullable=True),
            sa.Column("variance_pct", sa.Numeric(8, 3), nullable=True),
            sa.Column("variance_alert_level", sa.String(32), nullable=False, server_default=sa.text("'OK'")),
            sa.Column("ticket_hash_sha256", sa.String(64), nullable=False),
            sa.Column("prev_ticket_hash", sa.String(64), nullable=True),
            sa.Column("custom_attributes", json_type, nullable=False, server_default=empty_obj_default),
            sa.Column("operator_user_id", sa.UUID(as_uuid=True), nullable=True),
            sa.Column("notes", sa.String(500), nullable=True),
            sa.Column("gated_in_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("tare_scaled_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("gross_scaled_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("net_verified_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("dispatched_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("tenant_id", "ticket_number", name="uq_weighbridge_tickets_tenant_number"),
            sa.CheckConstraint(
                "status IN ('GATE_IN', 'TARE_SCALED', 'GROSS_SCALED', 'NET_VERIFIED', 'DISPATCHED')",
                name="ck_weighbridge_tickets_status",
            ),
            sa.CheckConstraint("version >= 1", name="ck_weighbridge_tickets_version_pos"),
        )
    if _table_exists(bind, "weighbridge_tickets") and not _index_exists(
        bind, "weighbridge_tickets", "ix_weighbridge_tickets_tenant_status"
    ):
        op.create_index(
            "ix_weighbridge_tickets_tenant_status", "weighbridge_tickets", ["tenant_id", "status"]
        )
    if _table_exists(bind, "weighbridge_tickets") and not _index_exists(
        bind, "weighbridge_tickets", "ix_weighbridge_tickets_shipment_id"
    ):
        op.create_index(
            "ix_weighbridge_tickets_shipment_id", "weighbridge_tickets", ["shipment_id"]
        )


def downgrade() -> None:
    bind = op.get_bind()
    for table_name in ("weighbridge_tickets", "custom_field_definitions", "voucher_sequences"):
        if _table_exists(bind, table_name):
            op.drop_table(table_name)
