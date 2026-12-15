"""Trucker OS (trucker-ye.online) — Alembic Environment Configuration.

Supports both PostgreSQL (asyncpg / psycopg) with PostGIS + TimescaleDB and
SQLite (aiosqlite / sqlite3) while resolving DSNs strictly from environment
variables without logging credentials.
"""

from __future__ import annotations

import asyncio
import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine

from apps.api_python.models import Base, get_database_url

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def _resolve_database_url() -> str:
    """Resolve database URL from env vars without mutating or printing secrets."""
    return (
        os.getenv("ALEMBIC_DATABASE_URL", "").strip()
        or os.getenv("TEST_DATABASE_URL", "").strip()
        or os.getenv("DATABASE_URL", "").strip()
        or get_database_url()
    )


def _is_async_url(url: str) -> bool:
    return url.startswith("postgresql+asyncpg://") or url.startswith("sqlite+aiosqlite://")


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    url = _resolve_database_url()
    is_sqlite = url.startswith("sqlite")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        compare_type=True,
        render_as_batch=is_sqlite,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    """Execute migrations synchronously on an open SQLAlchemy Connection."""
    is_sqlite = connection.dialect.name == "sqlite"
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
        render_as_batch=is_sqlite,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations(url: str) -> None:
    """Run migrations using an AsyncEngine (asyncpg / aiosqlite)."""
    connectable = create_async_engine(url, poolclass=pool.NullPool)
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode across sync or async SQLAlchemy drivers."""
    url = _resolve_database_url()
    if _is_async_url(url):
        asyncio.run(run_async_migrations(url))
        return

    connectable = create_engine(url, poolclass=pool.NullPool)
    with connectable.connect() as connection:
        do_run_migrations(connection)
    connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
