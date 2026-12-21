"""Phase 9 Global Upgrade: Multimodal Landed Cost, Customs Exemptions & UNGM PR->RFQ->Docs->Award->PO.

Revision ID: 20261229_0010
Revises: 20261228_0009
Create Date: 2026-12-21 18:15:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261229_0010"
down_revision: str | Sequence[str] | None = "20261228_0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"shipments", "tenders", "tenants", "users"}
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

    # 1. Create customs_exemptions before referencing from shipments
    if not _table_exists(bind, "customs_exemptions"):
        op.create_table(
            "customs_exemptions",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("certificate_number", sa.String(80), nullable=False),
            sa.Column("issuing_authority", sa.String(160), nullable=False),
            sa.Column("corridor_regime", sa.String(40), nullable=False, server_default=sa.text("'UN_NGO_EXEMPT'")),
            sa.Column("transport_mode", sa.String(24), nullable=False, server_default=sa.text("'SEA'")),
            sa.Column("hs_codes_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            sa.Column("duty_waiver_bps", sa.Integer(), nullable=False, server_default=sa.text("10000")),
            sa.Column("vat_waiver_bps", sa.Integer(), nullable=False, server_default=sa.text("10000")),
            sa.Column("tender_id", sa.String(64), sa.ForeignKey("tenders.id", ondelete="SET NULL"), nullable=True),
            sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'ACTIVE'")),
            sa.Column("notes", sa.String(400), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("certificate_number", name="uq_customs_exemptions_cert_no"),
            sa.CheckConstraint(
                "status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'REVOKED')",
                name="ck_customs_exemptions_status",
            ),
        )
        op.create_index("ix_customs_exemptions_tenant_status", "customs_exemptions", ["tenant_id", "status"])

    # 2. Create tender_documents (versioned UNGM RFP/BoQ/Addenda/Award Notice)
    if not _table_exists(bind, "tender_documents"):
        op.create_table(
            "tender_documents",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tender_id", sa.String(64), sa.ForeignKey("tenders.id", ondelete="CASCADE"), nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("doc_type", sa.String(32), nullable=False),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("file_url", sa.String(512), nullable=False),
            sa.Column("sha256_digest", sa.String(64), nullable=False),
            sa.Column("version_no", sa.Integer(), nullable=False, server_default=sa.text("1")),
            sa.Column("is_public_to_bidders", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("uploaded_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "doc_type IN ('RFP_PACK', 'BOQ', 'TECH_SPEC', 'ADDENDUM', 'EXEMPTION_CERT', 'AWARD_NOTICE')",
                name="ck_tender_documents_type",
            ),
        )
        op.create_index("ix_tender_documents_tender_ver", "tender_documents", ["tender_id", "version_no"])

    # 3. Extend shipments with landed_cost_breakdown_json and customs_exemption_id
    if _table_exists(bind, "shipments"):
        if not _column_exists(bind, "shipments", "landed_cost_breakdown_json"):
            op.add_column(
                "shipments",
                sa.Column("landed_cost_breakdown_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            )
        if not _column_exists(bind, "shipments", "customs_exemption_id"):
            op.add_column(
                "shipments",
                sa.Column(
                    "customs_exemption_id",
                    sa.UUID(as_uuid=True),
                    sa.ForeignKey("customs_exemptions.id", ondelete="SET NULL"),
                    nullable=True,
                ),
            )

    # 4. Extend tenders with pr_id and awarded_po_id
    if _table_exists(bind, "tenders"):
        if not _column_exists(bind, "tenders", "pr_id"):
            op.add_column("tenders", sa.Column("pr_id", sa.String(64), nullable=True))
        if not _column_exists(bind, "tenders", "awarded_po_id"):
            op.add_column("tenders", sa.Column("awarded_po_id", sa.String(64), nullable=True))
        if not _index_exists(bind, "tenders", "ix_tenders_pr_id"):
            op.create_index("ix_tenders_pr_id", "tenders", ["pr_id"])
        if not _index_exists(bind, "tenders", "ix_tenders_awarded_po_id"):
            op.create_index("ix_tenders_awarded_po_id", "tenders", ["awarded_po_id"])


def downgrade() -> None:
    bind = op.get_bind()
    offline = _is_offline()

    if offline or _table_exists(bind, "tenders"):
        if offline or _index_exists(bind, "tenders", "ix_tenders_awarded_po_id"):
            op.drop_index("ix_tenders_awarded_po_id", table_name="tenders")
        if offline or _index_exists(bind, "tenders", "ix_tenders_pr_id"):
            op.drop_index("ix_tenders_pr_id", table_name="tenders")
        for col_name in ("awarded_po_id", "pr_id"):
            if offline or _column_exists(bind, "tenders", col_name):
                op.drop_column("tenders", col_name)

    if offline or _table_exists(bind, "shipments"):
        for col_name in ("customs_exemption_id", "landed_cost_breakdown_json"):
            if offline or _column_exists(bind, "shipments", col_name):
                op.drop_column("shipments", col_name)

    if offline or _table_exists(bind, "tender_documents"):
        op.drop_index("ix_tender_documents_tender_ver", table_name="tender_documents")
        op.drop_table("tender_documents")

    if offline or _table_exists(bind, "customs_exemptions"):
        op.drop_index("ix_customs_exemptions_tenant_status", table_name="customs_exemptions")
        op.drop_table("customs_exemptions")
