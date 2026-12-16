"""Unit tests for multi-tenant DB isolation, DSN encryption/redaction, and host routing."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.models import Base, Tenant, TenantDbConfig, TenantType
from apps.api_python.tenant_db import (
    TenantDbRouter,
    decrypt_dsn,
    encrypt_dsn,
    get_pg_tenant_db_name,
    mask_dsn,
    normalize_custom_domain,
    parse_host_routing,
    test_dsn_connectivity as probe_dsn_connectivity,
)


def test_dsn_encryption_roundtrip_and_redaction() -> None:
    secret_dsn = "postgresql+asyncpg://tenant_user:SuperSecretPass!23@db.tenant.example:5432/tenant_prod"
    encrypted = encrypt_dsn(secret_dsn)
    assert encrypted.startswith("enc:v1:")
    assert "SuperSecretPass" not in encrypted
    assert "tenant_user" not in encrypted
    assert decrypt_dsn(encrypted) == secret_dsn

    masked = mask_dsn(secret_dsn)
    assert "SuperSecretPass" not in masked
    assert "tenant_user" not in masked
    assert "db.tenant.example:5432/tenant_prod" in masked
    assert masked.startswith("postgresql+asyncpg://***:***@")


def test_deterministic_host_and_custom_domain_parsing() -> None:
    assert parse_host_routing("trucker-ye.online")["kind"] == "PRIMARY"
    assert parse_host_routing("www.trucker-ye.online")["kind"] == "PRIMARY"
    assert parse_host_routing("market.trucker-ye.online")["kind"] == "PRIMARY"

    sub = parse_host_routing("al-saeed-overland.trucker-ye.online")
    assert sub["kind"] == "SUBDOMAIN"
    assert sub["subdomain"] == "al-saeed-overland"

    custom = parse_host_routing("freight.custom-logistics.com:443")
    assert custom["kind"] == "CUSTOM_DOMAIN"
    assert custom["custom_domain"] == "freight.custom-logistics.com"

    assert normalize_custom_domain("https://Portal.Acme-Freight.co/path") == "portal.acme-freight.co"
    assert normalize_custom_domain("127.0.0.1") is None
    assert normalize_custom_domain("trucker-ye.online") is None
    assert normalize_custom_domain("sub.trucker-ye.online") is None


def test_isolated_per_tenant_sqlite_bootstrap_and_isolation(tmp_path: Path) -> None:
    async def _run() -> None:
        router = TenantDbRouter()
        db_a = tmp_path / "tenant-alpha" / "trucker_tenant.db"
        db_b = tmp_path / "tenant-beta" / "trucker_tenant.db"

        cfg_a = TenantDbConfig(
            tenant_slug="tenant-alpha",
            isolation_mode="ISOLATED_LOCAL_DB",
            db_engine="sqlite",
            isolated_db_path=str(db_a),
            subdomain="tenant-alpha",
            home_config_json="{}",
        )
        cfg_b = TenantDbConfig(
            tenant_slug="tenant-beta",
            isolation_mode="ISOLATED_LOCAL_DB",
            db_engine="sqlite",
            isolated_db_path=str(db_b),
            subdomain="tenant-beta",
            home_config_json="{}",
        )

        factory_a = await router.get_sessionmaker(cfg_a, bootstrap=True)
        factory_b = await router.get_sessionmaker(cfg_b, bootstrap=True)
        assert factory_a is not None and factory_b is not None
        assert db_a.exists() and db_b.exists()

        async with factory_a() as sa:
            sa.add(
                Tenant(
                    slug="tenant-alpha",
                    name_en="Alpha Logistics",
                    name_ar="ألفا للنقليات",
                    tenant_type=TenantType.CARRIER_FLEET,
                )
            )
            await sa.commit()

        async with factory_b() as sb:
            res = await sb.execute(text("SELECT slug FROM tenants"))
            rows = [r[0] for r in res.fetchall()]
            assert "tenant-alpha" not in rows

        await router.dispose_all()

    asyncio.run(_run())


def test_connectivity_probe_sqlite_and_redacted_postgres_error(tmp_path: Path) -> None:
    async def _run() -> None:
        ext_sqlite = tmp_path / "external_custom.db"
        ok_res = await probe_dsn_connectivity(f"sqlite:///{ext_sqlite}", bootstrap_schema=True)
        assert ok_res["ok"] is True
        assert ok_res["status"] == "HEALTHY"
        assert "tenants" in ok_res["tables_verified"]

        bad_pg = await probe_dsn_connectivity(
            "postgresql+asyncpg://secretuser:UltraSecret99@127.0.0.1:1/nonexistent_db",
            bootstrap_schema=False,
        )
        assert bad_pg["ok"] is False
        assert bad_pg["status"] == "UNREACHABLE"
        assert "UltraSecret99" not in bad_pg["target_masked"]
        assert "UltraSecret99" not in bad_pg["message"]

    asyncio.run(_run())


def test_pg_tenant_db_name_derivation() -> None:
    assert get_pg_tenant_db_name("acme-freight") == "trucker_tenant_acme_freight"
    assert get_pg_tenant_db_name("nayif-alziadi-fleet") == "trucker_tenant_nayif_alziadi_fleet"
    sub_nayif = parse_host_routing("nayif-alziadi-fleet.trucker-ye.online")
    assert sub_nayif["kind"] == "SUBDOMAIN"
    assert sub_nayif["subdomain"] == "nayif-alziadi-fleet"
    long_slug = "a" * 60
    derived = get_pg_tenant_db_name(long_slug)
    assert derived.startswith("trucker_tenant_")
    assert len(derived) <= 63

