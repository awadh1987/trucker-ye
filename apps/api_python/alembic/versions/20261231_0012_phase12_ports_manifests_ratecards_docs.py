"""Phase 12 Global Upgrade: Tenant Taxonomy, Global Air/Sea/Land Ports Catalogue,
Multi-Unit Freight Manifests & Rate Cards, and Tender Document Download Audit.

Revision ID: 20261231_0012
Revises: 20261230_0011
Create Date: 2026-12-21 19:25:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261231_0012"
down_revision: str | Sequence[str] | None = "20261230_0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"tenants", "users", "shipments", "tenders", "tender_documents"}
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

    # 1. Global Air / Sea / Land Ports & Checkpoints Catalogue
    if not _table_exists(bind, "global_ports_catalogue"):
        op.create_table(
            "global_ports_catalogue",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("code", sa.String(32), nullable=False),
            sa.Column("unlocode", sa.String(16), nullable=True),
            sa.Column("iata_code", sa.String(8), nullable=True),
            sa.Column("icao_code", sa.String(8), nullable=True),
            sa.Column("name_en", sa.String(160), nullable=False),
            sa.Column("name_ar", sa.String(160), nullable=False),
            sa.Column("country_iso2", sa.String(2), nullable=False),
            sa.Column("city", sa.String(120), nullable=False),
            sa.Column("mode", sa.String(24), nullable=False),
            sa.Column("lat", sa.Numeric(9, 6), nullable=False, server_default=sa.text("0.000000")),
            sa.Column("lng", sa.Numeric(9, 6), nullable=False, server_default=sa.text("0.000000")),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("code", name="uq_global_ports_catalogue_code"),
            sa.CheckConstraint(
                "mode IN ('SEA', 'AIR', 'LAND_BORDER', 'INLAND_CHECKPOINT')",
                name="ck_global_ports_catalogue_mode",
            ),
        )
        op.create_index("ix_global_ports_mode_country", "global_ports_catalogue", ["mode", "country_iso2"])
        op.create_index("ix_global_ports_unlocode", "global_ports_catalogue", ["unlocode"])
        op.create_index("ix_global_ports_iata", "global_ports_catalogue", ["iata_code"])
        op.create_index("ix_global_ports_city", "global_ports_catalogue", ["city"])

    # 2. Additive canonical_tenant_type on tenants (10 canonical taxonomy profiles)
    if _table_exists(bind, "tenants"):
        if not _column_exists(bind, "tenants", "canonical_tenant_type"):
            op.add_column(
                "tenants",
                sa.Column("canonical_tenant_type", sa.String(40), nullable=True),
            )
        if not _index_exists(bind, "tenants", "ix_tenants_canonical_type"):
            op.create_index("ix_tenants_canonical_type", "tenants", ["canonical_tenant_type"])

    # 3. Additive multi-unit cargo_lines, pricing_lines, charter pricing basis & Incoterms handover on shipments
    if _table_exists(bind, "shipments"):
        if not _column_exists(bind, "shipments", "origin_port_code"):
            op.add_column("shipments", sa.Column("origin_port_code", sa.String(32), nullable=True))
        if not _column_exists(bind, "shipments", "destination_port_code"):
            op.add_column("shipments", sa.Column("destination_port_code", sa.String(32), nullable=True))
        if not _column_exists(bind, "shipments", "pricing_basis"):
            op.add_column(
                "shipments",
                sa.Column("pricing_basis", sa.String(32), nullable=False, server_default=sa.text("'PER_CBM'")),
            )
        if not _column_exists(bind, "shipments", "cbm_per_feu_ratio"):
            op.add_column(
                "shipments",
                sa.Column("cbm_per_feu_ratio", sa.Numeric(8, 3), nullable=False, server_default=sa.text("49.200")),
            )
        if not _column_exists(bind, "shipments", "conversion_ratio_locked"):
            op.add_column(
                "shipments",
                sa.Column("conversion_ratio_locked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "shipments", "handover_point"):
            op.add_column("shipments", sa.Column("handover_point", sa.String(32), nullable=True))
        if not _column_exists(bind, "shipments", "war_risk_insurance_included"):
            op.add_column(
                "shipments",
                sa.Column("war_risk_insurance_included", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "shipments", "stevedoring_shunting_included"):
            op.add_column(
                "shipments",
                sa.Column("stevedoring_shunting_included", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "shipments", "split_award_allowed"):
            op.add_column(
                "shipments",
                sa.Column("split_award_allowed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "shipments", "charter_profile_json"):
            op.add_column(
                "shipments",
                sa.Column("charter_profile_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            )
        if not _column_exists(bind, "shipments", "equipment_units_json"):
            op.add_column(
                "shipments",
                sa.Column("equipment_units_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            )
        if not _column_exists(bind, "shipments", "cargo_lines_json"):
            op.add_column(
                "shipments",
                sa.Column("cargo_lines_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            )
        if not _column_exists(bind, "shipments", "pricing_lines_json"):
            op.add_column(
                "shipments",
                sa.Column("pricing_lines_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            )
        if not _column_exists(bind, "shipments", "freight_manifest_meta_json"):
            op.add_column(
                "shipments",
                sa.Column("freight_manifest_meta_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            )

    # 4. Additive multi-unit cargo_lines, pricing_lines, charter pricing basis & Incoterms handover on tenders
    if _table_exists(bind, "tenders"):
        if not _column_exists(bind, "tenders", "origin_port_code"):
            op.add_column("tenders", sa.Column("origin_port_code", sa.String(32), nullable=True))
        if not _column_exists(bind, "tenders", "destination_port_code"):
            op.add_column("tenders", sa.Column("destination_port_code", sa.String(32), nullable=True))
        if not _column_exists(bind, "tenders", "pricing_basis"):
            op.add_column(
                "tenders",
                sa.Column("pricing_basis", sa.String(32), nullable=False, server_default=sa.text("'PER_CBM'")),
            )
        if not _column_exists(bind, "tenders", "cbm_per_feu_ratio"):
            op.add_column(
                "tenders",
                sa.Column("cbm_per_feu_ratio", sa.Numeric(8, 3), nullable=False, server_default=sa.text("49.200")),
            )
        if not _column_exists(bind, "tenders", "conversion_ratio_locked"):
            op.add_column(
                "tenders",
                sa.Column("conversion_ratio_locked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "tenders", "handover_point"):
            op.add_column("tenders", sa.Column("handover_point", sa.String(32), nullable=True))
        if not _column_exists(bind, "tenders", "war_risk_insurance_included"):
            op.add_column(
                "tenders",
                sa.Column("war_risk_insurance_included", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "tenders", "stevedoring_shunting_included"):
            op.add_column(
                "tenders",
                sa.Column("stevedoring_shunting_included", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "tenders", "split_award_allowed"):
            op.add_column(
                "tenders",
                sa.Column("split_award_allowed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "tenders", "dual_envelope_enabled"):
            op.add_column(
                "tenders",
                sa.Column("dual_envelope_enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            )
        if not _column_exists(bind, "tenders", "charter_profile_json"):
            op.add_column(
                "tenders",
                sa.Column("charter_profile_json", json_type, nullable=False, server_default=sa.text("'{}'")),
            )
        if not _column_exists(bind, "tenders", "equipment_units_json"):
            op.add_column(
                "tenders",
                sa.Column("equipment_units_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            )
        if not _column_exists(bind, "tenders", "cargo_lines_json"):
            op.add_column(
                "tenders",
                sa.Column("cargo_lines_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            )
        if not _column_exists(bind, "tenders", "pricing_lines_json"):
            op.add_column(
                "tenders",
                sa.Column("pricing_lines_json", json_type, nullable=False, server_default=sa.text("'[]'")),
            )

    # 5. Extend tender_documents metadata (size, published_at, downloads, COTO/PO/SO/BL-AWB dossier refs, pharma doc slots)
    if _table_exists(bind, "tender_documents"):
        if not _column_exists(bind, "tender_documents", "file_size_bytes"):
            op.add_column(
                "tender_documents",
                sa.Column("file_size_bytes", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            )
        if not _column_exists(bind, "tender_documents", "published_at"):
            op.add_column(
                "tender_documents",
                sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
            )
        if not _column_exists(bind, "tender_documents", "download_count"):
            op.add_column(
                "tender_documents",
                sa.Column("download_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            )
        if not _column_exists(bind, "tender_documents", "coto_ref"):
            op.add_column("tender_documents", sa.Column("coto_ref", sa.String(64), nullable=True))
        if not _column_exists(bind, "tender_documents", "po_ref"):
            op.add_column("tender_documents", sa.Column("po_ref", sa.String(64), nullable=True))
        if not _column_exists(bind, "tender_documents", "so_ref"):
            op.add_column("tender_documents", sa.Column("so_ref", sa.String(64), nullable=True))
        if not _column_exists(bind, "tender_documents", "bl_or_awb_ref"):
            op.add_column("tender_documents", sa.Column("bl_or_awb_ref", sa.String(64), nullable=True))
        if not _column_exists(bind, "tender_documents", "envelope_type"):
            op.add_column(
                "tender_documents",
                sa.Column("envelope_type", sa.String(24), nullable=False, server_default=sa.text("'PUBLIC_PACK'")),
            )
        if not _index_exists(bind, "tender_documents", "ix_tender_documents_dossier_refs"):
            op.create_index(
                "ix_tender_documents_dossier_refs",
                "tender_documents",
                ["tender_id", "coto_ref", "po_ref"],
            )
        if is_postgres:
            op.drop_constraint("ck_tender_documents_type", "tender_documents", type_="check")
            op.create_check_constraint(
                "ck_tender_documents_type",
                "tender_documents",
                "doc_type IN ('RFP_PACK', 'RFP_ITB_PACK', 'BOQ', 'BOQ_RATE_TEMPLATE', "
                "'FREIGHT_MANIFEST', 'COO', 'COA_COC_BATCH', 'COPP', 'PRE_ADVICE_CHARTER', "
                "'PORT_OUTTURN_TALLY', 'TECH_SPEC', 'ADDENDUM', 'EXEMPTION_CERT', 'AWARD_NOTICE')",
            )

    # 6. Create tender_document_downloads audit log table
    if not _table_exists(bind, "tender_document_downloads"):
        op.create_table(
            "tender_document_downloads",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "document_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tender_documents.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "tender_id",
                sa.String(64),
                sa.ForeignKey("tenders.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "tenant_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="RESTRICT"),
                nullable=True,
            ),
            sa.Column(
                "bidder_user_id",
                sa.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("bidder_name", sa.String(160), nullable=False),
            sa.Column("bidder_tenant_slug", sa.String(80), nullable=False, server_default=sa.text("''")),
            sa.Column("ip_hash", sa.String(64), nullable=True),
            sa.Column("downloaded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index(
            "ix_tender_doc_downloads_doc_time",
            "tender_document_downloads",
            ["document_id", "downloaded_at"],
        )
        op.create_index(
            "ix_tender_doc_downloads_tender",
            "tender_document_downloads",
            ["tender_id", "downloaded_at"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    offline = _is_offline()
    is_postgres = bind.dialect.name == "postgresql"

    if offline or _table_exists(bind, "tender_document_downloads"):
        op.drop_index("ix_tender_doc_downloads_tender", table_name="tender_document_downloads")
        op.drop_index("ix_tender_doc_downloads_doc_time", table_name="tender_document_downloads")
        op.drop_table("tender_document_downloads")

    if offline or _table_exists(bind, "tender_documents"):
        if is_postgres:
            op.drop_constraint("ck_tender_documents_type", "tender_documents", type_="check")
            op.create_check_constraint(
                "ck_tender_documents_type",
                "tender_documents",
                "doc_type IN ('RFP_PACK', 'BOQ', 'TECH_SPEC', 'ADDENDUM', 'EXEMPTION_CERT', 'AWARD_NOTICE')",
            )
        if offline or _index_exists(bind, "tender_documents", "ix_tender_documents_dossier_refs"):
            op.drop_index("ix_tender_documents_dossier_refs", table_name="tender_documents")
        for col_name in (
            "envelope_type",
            "bl_or_awb_ref",
            "so_ref",
            "po_ref",
            "coto_ref",
            "download_count",
            "published_at",
            "file_size_bytes",
        ):
            if offline or _column_exists(bind, "tender_documents", col_name):
                op.drop_column("tender_documents", col_name)

    if offline or _table_exists(bind, "tenders"):
        for col_name in (
            "pricing_lines_json",
            "cargo_lines_json",
            "equipment_units_json",
            "charter_profile_json",
            "dual_envelope_enabled",
            "split_award_allowed",
            "stevedoring_shunting_included",
            "war_risk_insurance_included",
            "handover_point",
            "conversion_ratio_locked",
            "cbm_per_feu_ratio",
            "pricing_basis",
            "destination_port_code",
            "origin_port_code",
        ):
            if offline or _column_exists(bind, "tenders", col_name):
                op.drop_column("tenders", col_name)

    if offline or _table_exists(bind, "shipments"):
        for col_name in (
            "freight_manifest_meta_json",
            "pricing_lines_json",
            "cargo_lines_json",
            "equipment_units_json",
            "charter_profile_json",
            "split_award_allowed",
            "stevedoring_shunting_included",
            "war_risk_insurance_included",
            "handover_point",
            "conversion_ratio_locked",
            "cbm_per_feu_ratio",
            "pricing_basis",
            "destination_port_code",
            "origin_port_code",
        ):
            if offline or _column_exists(bind, "shipments", col_name):
                op.drop_column("shipments", col_name)

    if offline or _table_exists(bind, "tenants"):
        if offline or _index_exists(bind, "tenants", "ix_tenants_canonical_type"):
            op.drop_index("ix_tenants_canonical_type", table_name="tenants")
        if offline or _column_exists(bind, "tenants", "canonical_tenant_type"):
            op.drop_column("tenants", "canonical_tenant_type")

    if offline or _table_exists(bind, "global_ports_catalogue"):
        op.drop_index("ix_global_ports_city", table_name="global_ports_catalogue")
        op.drop_index("ix_global_ports_iata", table_name="global_ports_catalogue")
        op.drop_index("ix_global_ports_unlocode", table_name="global_ports_catalogue")
        op.drop_index("ix_global_ports_mode_country", table_name="global_ports_catalogue")
        op.drop_table("global_ports_catalogue")
