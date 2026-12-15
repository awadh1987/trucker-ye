"""Baseline schema + PostGIS & TimescaleDB extensions.

Revision ID: 20261215_0001
Revises:
Create Date: 2026-12-15 09:30:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api_python.models import Base

revision: str = "20261215_0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"
    has_timescaledb = False

    if is_postgres:
        op.execute(sa.text("CREATE EXTENSION IF NOT EXISTS postgis;"))
        has_timescaledb = bool(
            bind.execute(
                sa.text("SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb';")
            ).scalar()
        )
        if has_timescaledb:
            op.execute(sa.text("CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;"))

    Base.metadata.create_all(bind=bind, checkfirst=True)

    if is_postgres and has_timescaledb:
        op.execute(
            sa.text(
                "SELECT create_hypertable("
                "'gps_telemetry_pings', 'recorded_at', "
                "if_not_exists => TRUE, migrate_data => TRUE);"
            )
        )


def downgrade() -> None:
    bind = op.get_bind()
    Base.metadata.drop_all(bind=bind, checkfirst=True)
