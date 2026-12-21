"""Phase 10 Global Upgrade: Tenant-Scoped Chat Threads, Immutable Quote/PO Cards & Attachments.

Revision ID: 20261230_0011
Revises: 20261229_0010
Create Date: 2026-12-21 18:30:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261230_0011"
down_revision: str | Sequence[str] | None = "20261229_0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"tenants", "users"}
    return sa.inspect(bind).has_table(table_name)


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()

    if not _table_exists(bind, "scoped_chat_threads"):
        op.create_table(
            "scoped_chat_threads",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("thread_code", sa.String(64), nullable=False),
            sa.Column("channel_type", sa.String(24), nullable=False, server_default=sa.text("'SHIPMENT'")),
            sa.Column("linked_entity_type", sa.String(32), nullable=False, server_default=sa.text("'SHIPMENT'")),
            sa.Column("linked_entity_id", sa.String(80), nullable=False),
            sa.Column("linked_entity_ref", sa.String(80), nullable=False),
            sa.Column("title_en", sa.String(200), nullable=False),
            sa.Column("title_ar", sa.String(200), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'OPEN'")),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("thread_code", name="uq_scoped_chat_threads_code"),
            sa.CheckConstraint(
                "channel_type IN ('SHIPMENT', 'TENDER', 'RFQ', 'PO', 'CUSTOMS', 'DISPATCH')",
                name="ck_scoped_chat_threads_channel",
            ),
            sa.CheckConstraint(
                "status IN ('OPEN', 'LOCKED', 'ARCHIVED')",
                name="ck_scoped_chat_threads_status",
            ),
        )
        op.create_index(
            "ix_scoped_chat_threads_tenant_entity",
            "scoped_chat_threads",
            ["tenant_id", "linked_entity_type", "linked_entity_id"],
        )

    if not _table_exists(bind, "scoped_chat_messages"):
        op.create_table(
            "scoped_chat_messages",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("thread_id", sa.UUID(as_uuid=True), sa.ForeignKey("scoped_chat_threads.id", ondelete="CASCADE"), nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("sender_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("sender_name", sa.String(160), nullable=False),
            sa.Column("sender_role", sa.String(40), nullable=False),
            sa.Column("message_type", sa.String(24), nullable=False, server_default=sa.text("'TEXT'")),
            sa.Column("body", sa.Text(), nullable=False),
            sa.Column("card_payload_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            sa.Column("audit_ref_sha256", sa.String(64), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "message_type IN ('TEXT', 'QUOTE_CARD', 'PO_CARD', 'APPROVAL_CARD', 'SYSTEM_AUDIT')",
                name="ck_scoped_chat_messages_type",
            ),
        )
        op.create_index(
            "ix_scoped_chat_messages_thread_created",
            "scoped_chat_messages",
            ["thread_id", "created_at"],
        )
        op.create_index(
            "ix_scoped_chat_messages_audit_sha",
            "scoped_chat_messages",
            ["audit_ref_sha256"],
        )

    if not _table_exists(bind, "scoped_chat_attachments"):
        op.create_table(
            "scoped_chat_attachments",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("message_id", sa.UUID(as_uuid=True), sa.ForeignKey("scoped_chat_messages.id", ondelete="CASCADE"), nullable=False),
            sa.Column("thread_id", sa.UUID(as_uuid=True), sa.ForeignKey("scoped_chat_threads.id", ondelete="CASCADE"), nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("file_name", sa.String(240), nullable=False),
            sa.Column("mime_type", sa.String(120), nullable=False),
            sa.Column("file_size_bytes", sa.BigInteger(), nullable=False),
            sa.Column("attachment_kind", sa.String(24), nullable=False, server_default=sa.text("'PDF'")),
            sa.Column("sha256_digest", sa.String(64), nullable=False),
            sa.Column("storage_url", sa.String(512), nullable=False),
            sa.Column("uploaded_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "file_size_bytes > 0 AND file_size_bytes <= 10485760",
                name="ck_scoped_chat_att_size",
            ),
            sa.CheckConstraint(
                "attachment_kind IN ('IMAGE', 'PDF', 'SPREADSHEET', 'DOC')",
                name="ck_scoped_chat_att_kind",
            ),
        )
        op.create_index(
            "ix_scoped_chat_att_thread_msg",
            "scoped_chat_attachments",
            ["thread_id", "message_id"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    offline = _is_offline()

    if offline or _table_exists(bind, "scoped_chat_attachments"):
        op.drop_index("ix_scoped_chat_att_thread_msg", table_name="scoped_chat_attachments")
        op.drop_table("scoped_chat_attachments")

    if offline or _table_exists(bind, "scoped_chat_messages"):
        op.drop_index("ix_scoped_chat_messages_audit_sha", table_name="scoped_chat_messages")
        op.drop_index("ix_scoped_chat_messages_thread_created", table_name="scoped_chat_messages")
        op.drop_table("scoped_chat_messages")

    if offline or _table_exists(bind, "scoped_chat_threads"):
        op.drop_index("ix_scoped_chat_threads_tenant_entity", table_name="scoped_chat_threads")
        op.drop_table("scoped_chat_threads")
