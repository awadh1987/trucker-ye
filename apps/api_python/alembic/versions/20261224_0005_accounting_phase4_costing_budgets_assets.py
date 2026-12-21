"""Phase 4 Accounting: Cost/Profit Centers, Budgets & Rolling Forecasts, IAS 16/36 Fleet Fixed Assets.

Revision ID: 20261224_0005
Revises: 20261223_0004
Create Date: 2026-12-21 15:00:00+00:00
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261224_0005"
down_revision: str | Sequence[str] | None = "20261223_0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PHASE4_COA_ROWS: list[tuple[str, str, str, str, str]] = [
    ("1500", "Fleet Trucks & Trailers (PPE)", "أسطول الشاحنات والمقطورات (أصول ثابتة)", "ASSET", "DEBIT"),
    ("1510", "Warehouses, Yards & Equipment (PPE)", "المستودعات والساحات والمعدات (أصول ثابتة)", "ASSET", "DEBIT"),
    ("1590", "Accumulated Depreciation — PPE", "مجمع الإهلاك - الأصول الثابتة", "ASSET", "CREDIT"),
    ("1595", "Accumulated Impairment Loss — PPE", "مجمع خسائر انخفاض القيمة - الأصول الثابتة", "ASSET", "CREDIT"),
    ("4110", "Gain on Disposal of Fixed Assets", "أرباح استبعاد الأصول الثابتة", "REVENUE", "CREDIT"),
    ("6200", "Depreciation Expense — Fleet & Facilities", "مصروف الإهلاك - الأسطول والمنشآت", "EXPENSE", "DEBIT"),
    ("6210", "Asset Impairment Loss Expense (IAS 36)", "مصروف انخفاض قيمة الأصول (IAS 36)", "EXPENSE", "DEBIT"),
    ("6220", "Loss on Disposal of Fixed Assets", "خسائر استبعاد الأصول الثابتة", "EXPENSE", "DEBIT"),
]

DEFAULT_ASSET_CATEGORIES: list[tuple[str, str, str, str, str, str, str, int, int]] = [
    ("HEAVY_TRUCKS", "Heavy Commercial Trucks", "الشاحنات التجارية الثقيلة", "1500", "1590", "6200", "STRAIGHT_LINE", 60, 1000),
    ("TRAILERS_REEFERS", "Trailers, Flatbeds & Reefers", "المقطورات والسطحات والبرادات", "1500", "1590", "6200", "STRAIGHT_LINE", 84, 1000),
    ("WAREHOUSE_EQUIPMENT", "Warehouses, Forklifts & Yards", "المستودعات والرافعات والساحات", "1510", "1590", "6200", "STRAIGHT_LINE", 120, 500),
]


def _is_offline() -> bool:
    return bool(op.get_context().as_sql)


def _table_exists(bind: sa.Connection, table_name: str) -> bool:
    if _is_offline():
        return table_name in {"gl_accounts", "journal_entries", "journal_lines", "fiscal_years", "trucks", "warehouses", "shipments", "users", "tenants"}
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind: sa.Connection, table_name: str, column_name: str) -> bool:
    if _is_offline():
        return False
    return any(col["name"] == column_name for col in sa.inspect(bind).get_columns(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    json_type = postgresql.JSONB() if is_postgres else sa.JSON()

    # 1. Seed 8 new collision-free Phase 4 PPE / Depreciation / Impairment / Disposal GL accounts
    if _table_exists(bind, "gl_accounts"):
        for code, name_en, name_ar, category, normal_bal in PHASE4_COA_ROWS:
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

    # 2. Cost & Profit Centers + Allocation Rules & Runs
    if not _table_exists(bind, "cost_centers"):
        op.create_table(
            "cost_centers",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("parent_id", sa.UUID(as_uuid=True), sa.ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True),
            sa.Column("code", sa.String(32), nullable=False),
            sa.Column("name_en", sa.String(160), nullable=False),
            sa.Column("name_ar", sa.String(160), nullable=False),
            sa.Column("center_type", sa.String(24), nullable=False, server_default=sa.text("'CORRIDOR'")),
            sa.Column("is_profit_center", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("corridor_code", sa.String(32), nullable=True),
            sa.Column("linked_truck_id", sa.UUID(as_uuid=True), sa.ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True),
            sa.Column("linked_warehouse_id", sa.UUID(as_uuid=True), sa.ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("tenant_id", "code", name="uq_cost_centers_tenant_code"),
        )
        op.create_index("ix_cost_centers_tenant_id", "cost_centers", ["tenant_id"])
        op.create_index("ix_cost_centers_type", "cost_centers", ["tenant_id", "center_type"])
        op.create_index("ix_cost_centers_corridor_code", "cost_centers", ["corridor_code"])

    if not _table_exists(bind, "cost_allocation_rules"):
        op.create_table(
            "cost_allocation_rules",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("code", sa.String(32), nullable=False),
            sa.Column("name_en", sa.String(160), nullable=False),
            sa.Column("name_ar", sa.String(160), nullable=False),
            sa.Column("source_cost_center_id", sa.UUID(as_uuid=True), sa.ForeignKey("cost_centers.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("expense_account_code", sa.String(16), nullable=False, server_default=sa.text("'6100'")),
            sa.Column("allocation_basis", sa.String(24), nullable=False, server_default=sa.text("'FIXED_PERCENT'")),
            sa.Column("targets_json", json_type, nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("tenant_id", "code", name="uq_cost_alloc_rules_tenant_code"),
        )
        op.create_index("ix_cost_allocation_rules_tenant_id", "cost_allocation_rules", ["tenant_id"])

    if not _table_exists(bind, "cost_allocation_runs"):
        op.create_table(
            "cost_allocation_runs",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("rule_id", sa.UUID(as_uuid=True), sa.ForeignKey("cost_allocation_rules.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("period_name", sa.String(24), nullable=False),
            sa.Column("total_allocated_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("journal_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("executed_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("rule_id", "period_name", name="uq_cost_alloc_run_rule_period"),
        )
        op.create_index("ix_cost_allocation_runs_tenant_id", "cost_allocation_runs", ["tenant_id"])

    # 3. Additive analytical dimensions on journal_lines
    if _table_exists(bind, "journal_lines"):
        jl_cols = [
            ("cost_center_id", sa.Column("cost_center_id", sa.UUID(as_uuid=True), sa.ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True)),
            ("corridor_code", sa.Column("corridor_code", sa.String(32), nullable=True)),
            ("truck_id", sa.Column("truck_id", sa.UUID(as_uuid=True), sa.ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True)),
            ("shipment_id", sa.Column("shipment_id", sa.UUID(as_uuid=True), sa.ForeignKey("shipments.id", ondelete="SET NULL"), nullable=True)),
            ("tender_ref", sa.Column("tender_ref", sa.String(64), nullable=True)),
        ]
        for col_name, col_def in jl_cols:
            if not _column_exists(bind, "journal_lines", col_name):
                op.add_column("journal_lines", col_def)
                op.create_index(f"ix_journal_lines_{col_name}", "journal_lines", [col_name])

    # 4. Annual & Cost-Center Budgets + Monthly Lines
    if not _table_exists(bind, "accounting_budgets"):
        op.create_table(
            "accounting_budgets",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("fiscal_year_id", sa.UUID(as_uuid=True), sa.ForeignKey("fiscal_years.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("cost_center_id", sa.UUID(as_uuid=True), sa.ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True),
            sa.Column("name", sa.String(160), nullable=False),
            sa.Column("version", sa.Integer(), nullable=False, server_default=sa.text("1")),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'DRAFT'")),
            sa.Column("created_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("approved_by_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "approved_by_user_id IS NULL OR created_by_user_id IS NULL OR approved_by_user_id <> created_by_user_id",
                name="ck_budget_sod_maker_neq_checker",
            ),
            sa.UniqueConstraint("tenant_id", "fiscal_year_id", "cost_center_id", "version", name="uq_budget_scope_ver"),
        )
        op.create_index("ix_accounting_budgets_tenant_id", "accounting_budgets", ["tenant_id"])
        op.create_index("ix_accounting_budgets_fy_id", "accounting_budgets", ["fiscal_year_id"])

    if not _table_exists(bind, "budget_lines"):
        op.create_table(
            "budget_lines",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("budget_id", sa.UUID(as_uuid=True), sa.ForeignKey("accounting_budgets.id", ondelete="CASCADE"), nullable=False),
            sa.Column("gl_account_id", sa.UUID(as_uuid=True), sa.ForeignKey("gl_accounts.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("period_number", sa.Integer(), nullable=False),
            sa.Column("budget_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("forecast_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("alert_threshold_pct", sa.Integer(), nullable=False, server_default=sa.text("85")),
            sa.Column("hard_block_over_budget", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.CheckConstraint("period_number >= 1 AND period_number <= 12", name="ck_budget_line_period"),
            sa.CheckConstraint("budget_cents >= 0 AND forecast_cents >= 0", name="ck_budget_line_nonneg"),
            sa.CheckConstraint("alert_threshold_pct >= 1 AND alert_threshold_pct <= 200", name="ck_budget_line_thresh"),
            sa.UniqueConstraint("budget_id", "gl_account_id", "period_number", name="uq_budget_line_acct_period"),
        )
        op.create_index("ix_budget_lines_budget_id", "budget_lines", ["budget_id"])

    # 5. IAS 16 / IAS 36 Fleet Fixed Assets Register, Schedules & Events
    if not _table_exists(bind, "fixed_asset_categories"):
        op.create_table(
            "fixed_asset_categories",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("code", sa.String(32), nullable=False),
            sa.Column("name_en", sa.String(140), nullable=False),
            sa.Column("name_ar", sa.String(140), nullable=False),
            sa.Column("asset_gl_code", sa.String(16), nullable=False, server_default=sa.text("'1500'")),
            sa.Column("accum_depr_gl_code", sa.String(16), nullable=False, server_default=sa.text("'1590'")),
            sa.Column("depr_expense_gl_code", sa.String(16), nullable=False, server_default=sa.text("'6200'")),
            sa.Column("default_method", sa.String(24), nullable=False, server_default=sa.text("'STRAIGHT_LINE'")),
            sa.Column("default_useful_life_months", sa.Integer(), nullable=False, server_default=sa.text("60")),
            sa.Column("default_salvage_pct_bps", sa.Integer(), nullable=False, server_default=sa.text("1000")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("default_useful_life_months > 0", name="ck_fac_life_pos"),
            sa.CheckConstraint("default_salvage_pct_bps >= 0 AND default_salvage_pct_bps <= 9000", name="ck_fac_salvage_bps"),
            sa.UniqueConstraint("tenant_id", "code", name="uq_fixed_asset_cat_tenant_code"),
        )
        op.create_index("ix_fixed_asset_categories_tenant_id", "fixed_asset_categories", ["tenant_id"])

        for code, en, ar, a_gl, ad_gl, de_gl, method, life_m, salv_bps in DEFAULT_ASSET_CATEGORIES:
            cid = uuid.uuid4()
            if _is_offline():
                op.execute(
                    sa.text(
                        "INSERT INTO fixed_asset_categories "
                        "(id, tenant_id, code, name_en, name_ar, asset_gl_code, accum_depr_gl_code, depr_expense_gl_code, "
                        "default_method, default_useful_life_months, default_salvage_pct_bps, created_at, updated_at) "
                        f"VALUES ('{cid}', NULL, '{code}', '{en}', '{ar}', '{a_gl}', '{ad_gl}', '{de_gl}', "
                        f"'{method}', {life_m}, {salv_bps}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                    )
                )
            else:
                exists = bind.execute(
                    sa.text("SELECT 1 FROM fixed_asset_categories WHERE tenant_id IS NULL AND code = :code"),
                    {"code": code},
                ).scalar()
                if not exists:
                    now = datetime.now(timezone.utc)
                    bind.execute(
                        sa.text(
                            "INSERT INTO fixed_asset_categories "
                            "(id, tenant_id, code, name_en, name_ar, asset_gl_code, accum_depr_gl_code, depr_expense_gl_code, "
                            "default_method, default_useful_life_months, default_salvage_pct_bps, created_at, updated_at) "
                            "VALUES (:id, NULL, :code, :en, :ar, :agl, :adgl, :degl, :meth, :life, :salv, :now, :now)"
                        ),
                        {"id": cid, "code": code, "en": en, "ar": ar, "agl": a_gl, "adgl": ad_gl, "degl": de_gl, "meth": method, "life": life_m, "salv": salv_bps, "now": now},
                    )

    if not _table_exists(bind, "fixed_assets"):
        op.create_table(
            "fixed_assets",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("category_id", sa.UUID(as_uuid=True), sa.ForeignKey("fixed_asset_categories.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("asset_code", sa.String(40), nullable=False),
            sa.Column("name_en", sa.String(180), nullable=False),
            sa.Column("name_ar", sa.String(180), nullable=False),
            sa.Column("linked_truck_id", sa.UUID(as_uuid=True), sa.ForeignKey("trucks.id", ondelete="SET NULL"), nullable=True),
            sa.Column("linked_warehouse_id", sa.UUID(as_uuid=True), sa.ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True),
            sa.Column("cost_center_id", sa.UUID(as_uuid=True), sa.ForeignKey("cost_centers.id", ondelete="SET NULL"), nullable=True),
            sa.Column("location_label", sa.String(140), nullable=False, server_default=sa.text("'Aden Fleet Yard'")),
            sa.Column("acquisition_date", sa.Date(), nullable=False),
            sa.Column("in_service_date", sa.Date(), nullable=False),
            sa.Column("acquisition_cost_cents", sa.BigInteger(), nullable=False),
            sa.Column("salvage_value_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("useful_life_months", sa.Integer(), nullable=False),
            sa.Column("depreciation_method", sa.String(24), nullable=False, server_default=sa.text("'STRAIGHT_LINE'")),
            sa.Column("accumulated_depreciation_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("accumulated_impairment_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("net_book_value_cents", sa.BigInteger(), nullable=False),
            sa.Column("months_depreciated", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'ACTIVE'")),
            sa.Column("disposal_date", sa.Date(), nullable=True),
            sa.Column("disposal_proceeds_cents", sa.BigInteger(), nullable=True),
            sa.Column("capitalization_journal_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("acquisition_cost_cents > 0", name="ck_fa_cost_pos"),
            sa.CheckConstraint("salvage_value_cents >= 0 AND salvage_value_cents <= acquisition_cost_cents", name="ck_fa_salvage_valid"),
            sa.CheckConstraint("useful_life_months > 0", name="ck_fa_life_pos"),
            sa.CheckConstraint("accumulated_depreciation_cents >= 0 AND accumulated_impairment_cents >= 0", name="ck_fa_accum_nonneg"),
            sa.CheckConstraint("net_book_value_cents >= 0", name="ck_fa_nbv_nonneg"),
            sa.UniqueConstraint("tenant_id", "asset_code", name="uq_fixed_assets_tenant_code"),
        )
        op.create_index("ix_fixed_assets_tenant_id", "fixed_assets", ["tenant_id"])
        op.create_index("ix_fixed_assets_status", "fixed_assets", ["status"])

    if not _table_exists(bind, "asset_depreciation_schedules"):
        op.create_table(
            "asset_depreciation_schedules",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("asset_id", sa.UUID(as_uuid=True), sa.ForeignKey("fixed_assets.id", ondelete="CASCADE"), nullable=False),
            sa.Column("period_name", sa.String(24), nullable=False),
            sa.Column("depreciation_cents", sa.BigInteger(), nullable=False),
            sa.Column("accumulated_after_cents", sa.BigInteger(), nullable=False),
            sa.Column("nbv_after_cents", sa.BigInteger(), nullable=False),
            sa.Column("journal_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("depreciation_cents > 0", name="ck_ads_depr_pos"),
            sa.UniqueConstraint("asset_id", "period_name", name="uq_asset_depr_period"),
        )
        op.create_index("ix_asset_depreciation_schedules_asset_id", "asset_depreciation_schedules", ["asset_id"])

    if not _table_exists(bind, "asset_events"):
        op.create_table(
            "asset_events",
            sa.Column("id", sa.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("tenant_id", sa.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("asset_id", sa.UUID(as_uuid=True), sa.ForeignKey("fixed_assets.id", ondelete="CASCADE"), nullable=False),
            sa.Column("event_type", sa.String(24), nullable=False),
            sa.Column("event_date", sa.Date(), nullable=False),
            sa.Column("amount_cents", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
            sa.Column("journal_entry_id", sa.UUID(as_uuid=True), sa.ForeignKey("journal_entries.id", ondelete="SET NULL"), nullable=True),
            sa.Column("actor_user_id", sa.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("notes", sa.String(320), nullable=True),
            sa.Column("metadata_json", json_type, nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_asset_events_asset_id", "asset_events", ["asset_id"])


def downgrade() -> None:
    op.drop_table("asset_events")
    op.drop_table("asset_depreciation_schedules")
    op.drop_table("fixed_assets")
    op.drop_table("fixed_asset_categories")
    op.drop_table("budget_lines")
    op.drop_table("accounting_budgets")
    for col in ("tender_ref", "shipment_id", "truck_id", "corridor_code", "cost_center_id"):
        op.drop_index(f"ix_journal_lines_{col}", table_name="journal_lines")
        op.drop_column("journal_lines", col)
    op.drop_table("cost_allocation_runs")
    op.drop_table("cost_allocation_rules")
    op.drop_table("cost_centers")
