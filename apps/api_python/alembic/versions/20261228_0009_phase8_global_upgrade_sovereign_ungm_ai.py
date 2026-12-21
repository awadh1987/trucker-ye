"""Phase 8 Global Upgrade: Sovereign DB TLS/KMS/Failover, Multimodal Sea/Air/Land, Sealed UNGM Tenders & AI Provenance.

Revision ID: 20261228_0009
Revises: 20261227_0008
Create Date: 2026-12-21 17:58:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261228_0009"
down_revision: str | Sequence[str] | None = "20261227_0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {
            "tenant_db_configs",
            "logistics_hubs",
            "shipments",
            "tenders",
            "tender_bids",
            "tenants",
            "users",
        }
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind: sa.Connection, table_name: str, column_name: str) -> bool:
    if _is_offline():
        return False
    return any(col["name"] == column_name for col in sa.inspect(bind).get_columns(table_name))


def _index_exists(bind: sa.Connection, table_name: str, index_name: str) -> bool:
    if _is_offline():
        return False
    return any(idx["name"] == index_name for idx in sa.inspect(bind).get_indexes(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()

    # 1. Extend tenant_db_configs (TLS, tenant KMS/DEK envelope, failover drills, unified domain verification)
    if _table_exists(bind, "tenant_db_configs"):
        tenant_cfg_cols = [
            ("tls_mode", sa.Column("tls_mode", sa.String(24), nullable=False, server_default=sa.text("'require'"))),
            ("kms_key_ref", sa.Column("kms_key_ref", sa.String(160), nullable=True)),
            ("wrapped_dek_enc", sa.Column("wrapped_dek_enc", sa.Text(), nullable=True)),
            ("read_replica_dsn_enc", sa.Column("read_replica_dsn_enc", sa.Text(), nullable=True)),
            ("failover_state", sa.Column("failover_state", sa.String(24), nullable=False, server_default=sa.text("'PRIMARY_ACTIVE'"))),
            ("last_failover_drill_at", sa.Column("last_failover_drill_at", sa.DateTime(timezone=True), nullable=True)),
            ("last_failover_drill_status", sa.Column("last_failover_drill_status", sa.String(24), nullable=True)),
            ("domain_verification_token", sa.Column("domain_verification_token", sa.String(128), nullable=True)),
            ("domain_verified_at", sa.Column("domain_verified_at", sa.DateTime(timezone=True), nullable=True)),
        ]
        for col_name, col_def in tenant_cfg_cols:
            if not _column_exists(bind, "tenant_db_configs", col_name):
                op.add_column("tenant_db_configs", col_def)

    # 2. Extend logistics_hubs with Sea / Air / Land multimodal identifiers
    if _table_exists(bind, "logistics_hubs"):
        hub_cols = [
            ("is_airport", sa.Column("is_airport", sa.Boolean(), nullable=False, server_default=sa.text("false"))),
            ("iata_code", sa.Column("iata_code", sa.String(8), nullable=True)),
            ("unlocode", sa.Column("unlocode", sa.String(16), nullable=True)),
            ("supported_modes", sa.Column("supported_modes", json_type, nullable=False, server_default=sa.text("'[\"LAND\"]'"))),
        ]
        for col_name, col_def in hub_cols:
            if not _column_exists(bind, "logistics_hubs", col_name):
                op.add_column("logistics_hubs", col_def)
        if not _index_exists(bind, "logistics_hubs", "ix_logistics_hubs_iata_code"):
            op.create_index("ix_logistics_hubs_iata_code", "logistics_hubs", ["iata_code"])
        if not _index_exists(bind, "logistics_hubs", "ix_logistics_hubs_unlocode"):
            op.create_index("ix_logistics_hubs_unlocode", "logistics_hubs", ["unlocode"])

    # 3. Extend shipments with Sea / Air / Land multimodal freight fields
    if _table_exists(bind, "shipments"):
        shipment_cols = [
            ("transport_mode", sa.Column("transport_mode", sa.String(24), nullable=False, server_default=sa.text("'LAND'"))),
            ("incoterm", sa.Column("incoterm", sa.String(16), nullable=True)),
            ("master_bl_or_awb", sa.Column("master_bl_or_awb", sa.String(64), nullable=True)),
            ("vessel_or_flight_no", sa.Column("vessel_or_flight_no", sa.String(64), nullable=True)),
            ("container_number", sa.Column("container_number", sa.String(32), nullable=True)),
            ("container_iso_type", sa.Column("container_iso_type", sa.String(16), nullable=True)),
            ("multimodal_legs", sa.Column("multimodal_legs", json_type, nullable=False, server_default=sa.text("'[]'"))),
        ]
        for col_name, col_def in shipment_cols:
            if not _column_exists(bind, "shipments", col_name):
                op.add_column("shipments", col_def)
        if not _index_exists(bind, "shipments", "ix_shipments_transport_mode"):
            op.create_index("ix_shipments_transport_mode", "shipments", ["transport_mode"])
        if not _index_exists(bind, "shipments", "ix_shipments_master_bl_or_awb"):
            op.create_index("ix_shipments_master_bl_or_awb", "shipments", ["master_bl_or_awb"])

    # 4. Extend tenders & tender_bids for UNGM sealed-bid custody
    if _table_exists(bind, "tenders"):
        tender_cols = [
            ("is_sealed", sa.Column("is_sealed", sa.Boolean(), nullable=False, server_default=sa.text("false"))),
            ("bid_opening_at", sa.Column("bid_opening_at", sa.DateTime(timezone=True), nullable=True)),
            ("unsealing_audit_json", sa.Column("unsealing_audit_json", json_type, nullable=False, server_default=sa.text("'{}'"))),
            ("award_approval_status", sa.Column("award_approval_status", sa.String(24), nullable=False, server_default=sa.text("'NOT_REQUIRED'"))),
        ]
        for col_name, col_def in tender_cols:
            if not _column_exists(bind, "tenders", col_name):
                op.add_column("tenders", col_def)

    if _table_exists(bind, "tender_bids"):
        bid_cols = [
            ("sealed_payload_enc", sa.Column("sealed_payload_enc", sa.Text(), nullable=True)),
            ("sealed_sha256", sa.Column("sealed_sha256", sa.String(64), nullable=True)),
            ("unsealed_at", sa.Column("unsealed_at", sa.DateTime(timezone=True), nullable=True)),
            ("unsealed_by_user_id", sa.Column("unsealed_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)),
        ]
        for col_name, col_def in bid_cols:
            if not _column_exists(bind, "tender_bids", col_name):
                op.add_column("tender_bids", col_def)

    # 5. Create tender_qa_broadcasts
    if not _table_exists(bind, "tender_qa_broadcasts"):
        op.create_table(
            "tender_qa_broadcasts",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tender_id", sa.String(64), sa.ForeignKey("tenders.id", ondelete="CASCADE"), nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("question_number", sa.Integer(), nullable=False, server_default=sa.text("1")),
            sa.Column("asked_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("question_text", sa.Text(), nullable=False),
            sa.Column("answer_text", sa.Text(), nullable=True),
            sa.Column("answered_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("is_anonymized", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("broadcast_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_tender_qa_broadcasts_tender_id", "tender_qa_broadcasts", ["tender_id"])
        op.create_index("ix_tender_qa_broadcasts_tenant_id", "tender_qa_broadcasts", ["tenant_id"])

    # 6. Create maker_checker_approvals (strict SoD: checker_user_id IS NULL OR checker_user_id <> maker_user_id)
    if not _table_exists(bind, "maker_checker_approvals"):
        op.create_table(
            "maker_checker_approvals",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("action_type", sa.String(40), nullable=False),
            sa.Column("resource_type", sa.String(40), nullable=False),
            sa.Column("resource_id", sa.String(80), nullable=False),
            sa.Column("initiated_by_ai", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("ai_agent_name", sa.String(40), nullable=True),
            sa.Column("maker_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("checker_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'PENDING_CHECKER'")),
            sa.Column("payload_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            sa.Column("payload_sha256", sa.String(64), nullable=False),
            sa.Column("maker_note", sa.String(320), nullable=True),
            sa.Column("checker_note", sa.String(320), nullable=True),
            sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("executed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "checker_user_id IS NULL OR checker_user_id <> maker_user_id",
                name="ck_mc_approvals_sod",
            ),
            sa.CheckConstraint(
                "action_type IN ('JOURNAL_POST', 'ESCROW_RELEASE', 'TENDER_AWARD')",
                name="ck_mc_approvals_action_type",
            ),
            sa.CheckConstraint(
                "status IN ('PENDING_CHECKER', 'APPROVED', 'REJECTED', 'EXECUTED', 'CANCELLED')",
                name="ck_mc_approvals_status",
            ),
        )
        op.create_index("ix_mc_approvals_tenant_status", "maker_checker_approvals", ["tenant_id", "status"])

    # 7. Create ai_voice_sessions (ephemeral token registry)
    if not _table_exists(bind, "ai_voice_sessions"):
        op.create_table(
            "ai_voice_sessions",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("provider", sa.String(32), nullable=False, server_default=sa.text("'GEMINI_LIVE'")),
            sa.Column("model_name", sa.String(80), nullable=False, server_default=sa.text("'gemini-2.5-flash-native-audio'")),
            sa.Column("ephemeral_token_id", sa.String(96), nullable=False),
            sa.Column("ephemeral_token_hash", sa.String(64), nullable=False),
            sa.Column("locale", sa.String(16), nullable=False, server_default=sa.text("'ar'")),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'ACTIVE'")),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("ephemeral_token_id", name="uq_ai_voice_sessions_token_id"),
            sa.CheckConstraint(
                "status IN ('ACTIVE', 'EXPIRED', 'REVOKED', 'CLOSED')",
                name="ck_ai_voice_sessions_status",
            ),
        )
        op.create_index("ix_ai_voice_sessions_tenant_created", "ai_voice_sessions", ["tenant_id", "created_at"])

    # 8. Create ai_tool_provenance_logs
    if not _table_exists(bind, "ai_tool_provenance_logs"):
        op.create_table(
            "ai_tool_provenance_logs",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("session_id", sa.UUID(as_uuid=True), sa.ForeignKey("ai_voice_sessions.id", ondelete="SET NULL"), nullable=True),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("actor_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("agent_name", sa.String(40), nullable=False),
            sa.Column("tool_name", sa.String(80), nullable=False),
            sa.Column("args_sha256", sa.String(64), nullable=False),
            sa.Column("redacted_args_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            sa.Column("approval_id", sa.UUID(as_uuid=True), sa.ForeignKey("maker_checker_approvals.id", ondelete="SET NULL"), nullable=True),
            sa.Column("outcome_status", sa.String(24), nullable=False, server_default=sa.text("'LOGGED'")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "outcome_status IN ('LOGGED', 'PENDING_APPROVAL', 'EXECUTED', 'BLOCKED', 'FAILED')",
                name="ck_ai_tool_prov_outcome",
            ),
        )
        op.create_index("ix_ai_tool_prov_tenant_created", "ai_tool_provenance_logs", ["tenant_id", "created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    offline = _is_offline()

    if offline or _table_exists(bind, "ai_tool_provenance_logs"):
        op.drop_index("ix_ai_tool_prov_tenant_created", table_name="ai_tool_provenance_logs")
        op.drop_table("ai_tool_provenance_logs")

    if offline or _table_exists(bind, "ai_voice_sessions"):
        op.drop_index("ix_ai_voice_sessions_tenant_created", table_name="ai_voice_sessions")
        op.drop_table("ai_voice_sessions")

    if offline or _table_exists(bind, "maker_checker_approvals"):
        op.drop_index("ix_mc_approvals_tenant_status", table_name="maker_checker_approvals")
        op.drop_table("maker_checker_approvals")

    if offline or _table_exists(bind, "tender_qa_broadcasts"):
        op.drop_index("ix_tender_qa_broadcasts_tenant_id", table_name="tender_qa_broadcasts")
        op.drop_index("ix_tender_qa_broadcasts_tender_id", table_name="tender_qa_broadcasts")
        op.drop_table("tender_qa_broadcasts")

    if offline or _table_exists(bind, "tender_bids"):
        for col_name in ("unsealed_by_user_id", "unsealed_at", "sealed_sha256", "sealed_payload_enc"):
            if offline or _column_exists(bind, "tender_bids", col_name):
                op.drop_column("tender_bids", col_name)

    if offline or _table_exists(bind, "tenders"):
        for col_name in ("award_approval_status", "unsealing_audit_json", "bid_opening_at", "is_sealed"):
            if offline or _column_exists(bind, "tenders", col_name):
                op.drop_column("tenders", col_name)

    if offline or _table_exists(bind, "shipments"):
        if offline or _index_exists(bind, "shipments", "ix_shipments_master_bl_or_awb"):
            op.drop_index("ix_shipments_master_bl_or_awb", table_name="shipments")
        if offline or _index_exists(bind, "shipments", "ix_shipments_transport_mode"):
            op.drop_index("ix_shipments_transport_mode", table_name="shipments")
        for col_name in (
            "multimodal_legs",
            "container_iso_type",
            "container_number",
            "vessel_or_flight_no",
            "master_bl_or_awb",
            "incoterm",
            "transport_mode",
        ):
            if offline or _column_exists(bind, "shipments", col_name):
                op.drop_column("shipments", col_name)

    if offline or _table_exists(bind, "logistics_hubs"):
        if offline or _index_exists(bind, "logistics_hubs", "ix_logistics_hubs_unlocode"):
            op.drop_index("ix_logistics_hubs_unlocode", table_name="logistics_hubs")
        if offline or _index_exists(bind, "logistics_hubs", "ix_logistics_hubs_iata_code"):
            op.drop_index("ix_logistics_hubs_iata_code", table_name="logistics_hubs")
        for col_name in ("supported_modes", "unlocode", "iata_code", "is_airport"):
            if offline or _column_exists(bind, "logistics_hubs", col_name):
                op.drop_column("logistics_hubs", col_name)

    if offline or _table_exists(bind, "tenant_db_configs"):
        for col_name in (
            "domain_verified_at",
            "domain_verification_token",
            "last_failover_drill_status",
            "last_failover_drill_at",
            "failover_state",
            "read_replica_dsn_enc",
            "wrapped_dek_enc",
            "kms_key_ref",
            "tls_mode",
        ):
            if offline or _column_exists(bind, "tenant_db_configs", col_name):
                op.drop_column("tenant_db_configs", col_name)
