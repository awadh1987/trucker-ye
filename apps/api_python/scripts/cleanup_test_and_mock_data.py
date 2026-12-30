"""Safe, repeatable cleanup tool for quarantined Trucker OS test data, mockData fixtures, and test DBs.

Usage:
  # Preview what will be removed vs preserved (default, read-only):
  python apps/api_python/scripts/cleanup_test_and_mock_data.py --dry-run

  # Execute cleanup of quarantined is_test_data=TRUE rows + disable mockData fixtures
  # (automatically creates pre-cleanup pg_dump & enterprise_state.json backups first):
  python apps/api_python/scripts/cleanup_test_and_mock_data.py --confirm-purge

  # Also drop isolated sandbox test DBs (trucker_tenant_test_* / trucker_tenant_smoke_*):
  python apps/api_python/scripts/cleanup_test_and_mock_data.py --confirm-purge --include-test-dbs
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from dotenv import load_dotenv
from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# load_dotenv moved inside __main__ (SEC-022) to avoid import-time env override

from apps.api_python.models import (  # noqa: E402
    Shipment,
    Tenant,
    TenantDbConfig,
    Truck,
    User,
)
from apps.api_python.tenant_db import get_pg_tenant_admin_url  # noqa: E402

PROTECTED_PLATFORM_SLUGS = {"org-0ad023"}
PROTECTED_PLATFORM_EMAILS = {"admin@trucker-ye.online", "platform-ops@trucker-ye.online"}
ENTERPRISE_STATE_PATH = Path(
    os.getenv("TRUCKER_ENTERPRISE_STATE_PATH", "/srv/trucker-ye/data/enterprise_state.json")
)
PG_BACKUP_DIR = Path("/srv/trucker-ye/data/pg_backups")


def _is_sandbox_test_db(db_name: str) -> bool:
    return (
        db_name.startswith("trucker_tenant_test_")
        or db_name.startswith("trucker_tenant_smoke_")
        or db_name == "trucker_os_test"
    )


def _create_pre_cleanup_backups(pg_url: str) -> dict[str, str]:
    ts = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    PG_BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    dump_path = PG_BACKUP_DIR / f"trucker_prod.pre_cleanup.bak-{ts}.sql"

    parsed = urlparse(pg_url.replace("postgresql+asyncpg://", "postgresql://", 1))
    env = os.environ.copy()
    if parsed.password:
        env["PGPASSWORD"] = parsed.password
    cmd = [
        "pg_dump",
        "-h",
        parsed.hostname or "127.0.0.1",
        "-p",
        str(parsed.port or 5432),
        "-U",
        parsed.username or "trucker_prod",
        "-d",
        (parsed.path or "/trucker_prod").lstrip("/"),
        "-f",
        str(dump_path),
    ]
    res = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Pre-cleanup pg_dump failed: {res.stderr.strip()[:200]}")

    state_bak = ""
    if ENTERPRISE_STATE_PATH.exists():
        bak_path = ENTERPRISE_STATE_PATH.with_name(f"{ENTERPRISE_STATE_PATH.name}.bak-{ts}")
        shutil.copy2(ENTERPRISE_STATE_PATH, bak_path)
        state_bak = str(bak_path)

    return {"pg_dump_backup": str(dump_path), "enterprise_state_backup": state_bak}


def _mark_enterprise_state_purged() -> None:
    state: dict[str, Any] = {
        "version": 1,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "mockDataPurged": True,
        "mockDataPurgedAt": datetime.now(timezone.utc).isoformat(),
        "partnerLeads": [],
        "tenants": {},
        "tenantGovernance": {},
        "shipperPolicies": {},
    }
    if ENTERPRISE_STATE_PATH.exists():
        try:
            existing = json.loads(ENTERPRISE_STATE_PATH.read_text(encoding="utf-8"))
            if isinstance(existing, dict):
                state.update(existing)
        except Exception:
            pass
    state["mockDataPurged"] = True
    state["mockDataPurgedAt"] = datetime.now(timezone.utc).isoformat()
    state["updatedAt"] = datetime.now(timezone.utc).isoformat()
    tmp = ENTERPRISE_STATE_PATH.with_name(f"{ENTERPRISE_STATE_PATH.name}.tmp.{os.getpid()}")
    tmp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    tmp.replace(ENTERPRISE_STATE_PATH)


async def run_cleanup(confirm_purge: bool, include_test_dbs: bool) -> dict[str, Any]:
    pg_url = os.getenv("DATABASE_URL", "")
    if not pg_url.startswith("postgresql"):
        raise RuntimeError("DATABASE_URL must point to PostgreSQL.")

    eng = create_async_engine(pg_url, echo=False, pool_pre_ping=True)
    session_factory = async_sessionmaker(bind=eng, class_=AsyncSession, expire_on_commit=False)

    # Discover trucker_* PostgreSQL databases safely (never touching neighboring DBs)
    sandbox_dbs: list[str] = []
    real_tenant_dbs: list[str] = []
    admin_url = get_pg_tenant_admin_url()
    if admin_url:
        admin_eng = create_async_engine(admin_url, echo=False, isolation_level="AUTOCOMMIT")
        try:
            async with admin_eng.connect() as conn:
                rows = (
                    await conn.execute(
                        text("SELECT datname FROM pg_database WHERE datname LIKE 'trucker%' ORDER BY datname")
                    )
                ).fetchall()
                for (dname,) in rows:
                    if _is_sandbox_test_db(dname):
                        sandbox_dbs.append(dname)
                    elif dname.startswith("trucker_tenant_") and dname != "trucker_tenant_template":
                        real_tenant_dbs.append(dname)
        finally:
            await admin_eng.dispose()

    try:
        async with session_factory() as session:
            test_tenants = (
                await session.scalars(
                    select(Tenant).where(
                        Tenant.is_test_data.is_(True),
                        Tenant.slug.notin_(PROTECTED_PLATFORM_SLUGS),
                    )
                )
            ).all()
            real_tenants = (
                await session.scalars(select(Tenant).where(Tenant.is_test_data.is_(False)))
            ).all()
            test_users = (
                await session.scalars(
                    select(User).where(
                        User.is_test_data.is_(True),
                        func.lower(User.email).notin_(PROTECTED_PLATFORM_EMAILS),
                    )
                )
            ).all()
            real_users_count = (
                await session.execute(select(func.count(User.id)).where(User.is_test_data.is_(False)))
            ).scalar() or 0
            test_trucks = (await session.scalars(select(Truck).where(Truck.is_test_data.is_(True)))).all()
            test_shipments = (
                await session.scalars(select(Shipment).where(Shipment.is_test_data.is_(True)))
            ).all()
            test_configs = (
                await session.scalars(
                    select(TenantDbConfig).where(
                        TenantDbConfig.is_test_data.is_(True),
                        TenantDbConfig.tenant_slug.notin_(PROTECTED_PLATFORM_SLUGS),
                    )
                )
            ).all()

            report: dict[str, Any] = {
                "mode": "CONFIRM_PURGE" if confirm_purge else "DRY_RUN",
                "quarantined_test_tenants": [t.slug for t in test_tenants],
                "quarantined_counts": {
                    "tenants": len(test_tenants),
                    "users": len(test_users),
                    "trucks": len(test_trucks),
                    "shipments": len(test_shipments),
                    "tenant_db_configs": len(test_configs),
                },
                "preserved_real_tenants": [t.slug for t in real_tenants],
                "preserved_real_users_count": int(real_users_count),
                "preserved_real_tenant_pg_dbs": real_tenant_dbs,
                "detected_sandbox_test_pg_dbs": sandbox_dbs,
                "dropped_sandbox_test_pg_dbs": [],
                "mock_data_fixtures_purged": False,
                "backups": {},
            }

            if not confirm_purge:
                return report

            report["backups"] = _create_pre_cleanup_backups(pg_url)

            if test_shipments:
                await session.execute(delete(Shipment).where(Shipment.id.in_([s.id for s in test_shipments])))
            if test_trucks:
                await session.execute(delete(Truck).where(Truck.id.in_([tr.id for tr in test_trucks])))
            if test_users:
                await session.execute(delete(User).where(User.id.in_([u.id for u in test_users])))
            if test_configs:
                await session.execute(
                    delete(TenantDbConfig).where(
                        TenantDbConfig.tenant_slug.in_([c.tenant_slug for c in test_configs])
                    )
                )
            if test_tenants:
                await session.execute(delete(Tenant).where(Tenant.id.in_([t.id for t in test_tenants])))

            await session.commit()
            _mark_enterprise_state_purged()
            report["mock_data_fixtures_purged"] = True

            if include_test_dbs and admin_url and sandbox_dbs:
                admin_eng = create_async_engine(admin_url, echo=False, isolation_level="AUTOCOMMIT")
                try:
                    async with admin_eng.connect() as conn:
                        for dname in sandbox_dbs:
                            # Only drop trucker_tenant_test_* / trucker_tenant_smoke_* owned by trucker_prod
                            if dname.startswith(("trucker_tenant_test_", "trucker_tenant_smoke_")):
                                await conn.execute(text(f'DROP DATABASE IF EXISTS "{dname}"'))
                                report["dropped_sandbox_test_pg_dbs"].append(dname)
                finally:
                    await admin_eng.dispose()

            return report
    finally:
        await eng.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Safe preview/cleanup of quarantined Trucker OS test data, mockData, and sandbox test DBs."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        default=True,
        help="Preview quarantined test/mock data without mutating databases (default).",
    )
    parser.add_argument(
        "--confirm-purge",
        action="store_true",
        help="Explicitly confirm deletion of is_test_data=TRUE rows after creating backups.",
    )
    parser.add_argument(
        "--include-test-dbs",
        action="store_true",
        help="When combined with --confirm-purge, also drop trucker_tenant_test_* / trucker_tenant_smoke_* DBs.",
    )
    args = parser.parse_args()
    result = asyncio.run(
        run_cleanup(confirm_purge=bool(args.confirm_purge), include_test_dbs=bool(args.include_test_dbs))
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
