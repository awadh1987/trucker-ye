"""Trucker OS (trucker-ye.online) — Per-Tenant Isolated PostgreSQL/SQLite DB & External Server Router.

Provides:
- AES-256-GCM encryption/decryption at rest for external/tenant DSNs
  (wire-compatible `enc:v1:<iv_b64>:<tag_b64>:<ct_b64>` format shared with Next.js).
- Strict credential redaction (`mask_dsn`) so secrets are never logged or returned.
- Automatic per-tenant isolated PostgreSQL database provisioning (`trucker_tenant_<slug>`)
  cloned from `trucker_tenant_template` (with PostGIS enabled) and bootstrapped with full schema.
- Deterministic tenant resolution: Custom Domain (Host) -> Subdomain (<slug>.trucker-ye.online)
  -> X-Tenant-Slug / query slug -> Platform Default.
- Per-tenant SQLAlchemy AsyncEngine & session cache for isolated PostgreSQL/SQLite DBs
  and external custom PostgreSQL servers.
- Live connectivity & PostgreSQL/PostGIS capability probe.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import ipaddress
import os
import re
import socket
import time
from collections.abc import AsyncGenerator
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse, urlunparse

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from apps.api_python.models import (
    AsyncSessionLocal,
    Base,
    Tenant,
    TenantDbConfig,
    get_async_session,
    seed_accounting_defaults,
)

PRIMARY_ROOT_DOMAIN = "trucker-ye.online"
DSN_ENC_PREFIX = "enc:v1:"
DEK_ENC_PREFIX = "enc:dek:v1:"
LOCAL_PG_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "postgres", "db"})
DISALLOWED_EXTERNAL_TLS_VALUES = frozenset({"disable", "false", "0", "off", "allow", "prefer"})
SAFE_SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
DNS_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
IPV4_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
SAFE_PG_IDENT_RE = re.compile(r"^[a-z][a-z0-9_]{1,62}$")
RESERVED_SUBDOMAINS = {
    "www",
    "market",
    "driver",
    "shipper",
    "track",
    "api",
    "admin",
    "platform",
    "super",
    "support",
    "help",
    "status",
    "docs",
    "cdn",
    "mail",
    "auth",
    "app",
    "mobile",
}


def _derive_dsn_key() -> bytes:
    secret = (
        os.getenv("TENANT_DB_ENCRYPTION_KEY", "").strip()
        or os.getenv("JWT_SECRET_KEY", "").strip()
    )
    if not secret:
        for var in ("TRUCKER_ENV", "APP_ENV", "ENV", "NODE_ENV"):
            if (os.getenv(var) or "").strip().lower() in {"prod", "production"}:
                raise RuntimeError(
                    "TENANT_DB_ENCRYPTION_KEY (or JWT_SECRET_KEY) is required in production."
                )
        secret = "trucker-os-local-tenant-dsn-fallback-v1"
    return hashlib.sha256(secret.encode("utf-8")).digest()


def encrypt_dsn(plain_dsn: str) -> str:
    """Encrypt a database DSN with AES-256-GCM into Node/Python wire format."""
    cleaned = plain_dsn.strip()
    if not cleaned:
        return ""
    if cleaned.startswith(DSN_ENC_PREFIX):
        return cleaned
    key = _derive_dsn_key()
    iv = os.urandom(12)
    aesgcm = AESGCM(key)
    ct_and_tag = aesgcm.encrypt(iv, cleaned.encode("utf-8"), None)
    ct, tag = ct_and_tag[:-16], ct_and_tag[-16:]
    return (
        f"{DSN_ENC_PREFIX}"
        f"{base64.b64encode(iv).decode('ascii')}:"
        f"{base64.b64encode(tag).decode('ascii')}:"
        f"{base64.b64encode(ct).decode('ascii')}"
    )


def decrypt_dsn(ciphertext: str | None) -> str | None:
    """Decrypt an `enc:v1:` AES-256-GCM DSN ciphertext safely."""
    if not ciphertext or not isinstance(ciphertext, str):
        return None
    if not ciphertext.startswith(DSN_ENC_PREFIX):
        return None
    parts = ciphertext[len(DSN_ENC_PREFIX) :].split(":")
    if len(parts) != 3:
        return None
    try:
        iv = base64.b64decode(parts[0])
        tag = base64.b64decode(parts[1])
        ct = base64.b64decode(parts[2])
        aesgcm = AESGCM(_derive_dsn_key())
        plain = aesgcm.decrypt(iv, ct + tag, None)
        return plain.decode("utf-8")
    except Exception:
        return None


# Shared AES-256-GCM (`enc:v1:...`) aliases for payment gateway & treasury secret encryption
encrypt_secret = encrypt_dsn
decrypt_secret = decrypt_dsn


def generate_tenant_dek_envelope(
    tenant_slug: str, kms_key_ref: str | None = None
) -> tuple[str, str]:
    """Generate a per-tenant 256-bit DEK and wrap it with the platform KEK (`enc:v1:...`)."""
    safe = sanitize_tenant_slug(tenant_slug) or "default"
    key_ref = (kms_key_ref or "").strip() or f"kms://trucker-os/tenants/{safe}/dek-v1"
    raw_dek = os.urandom(32)
    wrapped = encrypt_dsn(base64.b64encode(raw_dek).decode("ascii"))
    return key_ref, wrapped


def unwrap_tenant_dek(wrapped_dek_enc: str | None) -> bytes | None:
    """Unwrap a tenant's `enc:v1:...`-wrapped 256-bit DEK."""
    plain_b64 = decrypt_dsn(wrapped_dek_enc)
    if not plain_b64:
        return None
    try:
        dek = base64.b64decode(plain_b64)
        return dek if len(dek) == 32 else None
    except Exception:
        return None


def encrypt_with_tenant_dek(plaintext: str, wrapped_dek_enc: str) -> str:
    """Encrypt tenant-scoped secret/payload (e.g., DSN or sealed tender bid) with tenant DEK."""
    cleaned = plaintext.strip()
    if not cleaned:
        return ""
    if cleaned.startswith(DEK_ENC_PREFIX):
        return cleaned
    dek = unwrap_tenant_dek(wrapped_dek_enc)
    if dek is None:
        raise ValueError("Invalid or undecryptable tenant wrapped DEK.")
    iv = os.urandom(12)
    ct_and_tag = AESGCM(dek).encrypt(iv, cleaned.encode("utf-8"), None)
    ct, tag = ct_and_tag[:-16], ct_and_tag[-16:]
    return (
        f"{DEK_ENC_PREFIX}"
        f"{base64.b64encode(iv).decode('ascii')}:"
        f"{base64.b64encode(tag).decode('ascii')}:"
        f"{base64.b64encode(ct).decode('ascii')}"
    )


def decrypt_with_tenant_dek(
    ciphertext: str | None, wrapped_dek_enc: str | None
) -> str | None:
    """Decrypt `enc:dek:v1:...` ciphertext using tenant DEK (with legacy `enc:v1:` fallback)."""
    if not ciphertext or not isinstance(ciphertext, str):
        return None
    if ciphertext.startswith(DSN_ENC_PREFIX):
        return decrypt_dsn(ciphertext)
    if not ciphertext.startswith(DEK_ENC_PREFIX):
        return None
    dek = unwrap_tenant_dek(wrapped_dek_enc)
    if dek is None:
        return None
    parts = ciphertext[len(DEK_ENC_PREFIX) :].split(":")
    if len(parts) != 3:
        return None
    try:
        iv = base64.b64decode(parts[0])
        tag = base64.b64decode(parts[1])
        ct = base64.b64decode(parts[2])
        return AESGCM(dek).decrypt(iv, ct + tag, None).decode("utf-8")
    except Exception:
        return None


def is_external_postgres_host(hostname: str | None) -> bool:
    """Return True if hostname refers to a non-local external PostgreSQL host."""
    host = (hostname or "").strip().lower().rstrip(".")
    if not host or host in LOCAL_PG_HOSTS or host.endswith(".local"):
        return False
    return True


def enforce_external_postgres_tls(
    async_url: str,
    tls_mode: str = "require",
) -> tuple[str, dict[str, Any]]:
    """Enforce TLS (`ssl=require`) on external PostgreSQL hosts; reject plaintext/disabled TLS."""
    parsed = urlparse(async_url.replace("postgresql+asyncpg://", "postgresql://", 1))
    connect_args: dict[str, Any] = {"timeout": 5}
    if not is_external_postgres_host(parsed.hostname):
        return async_url, connect_args

    query = parse_qs(parsed.query)
    for param in ("sslmode", "ssl"):
        for val in query.get(param, []):
            if val.strip().lower() in DISALLOWED_EXTERNAL_TLS_VALUES:
                raise ValueError(
                    "External PostgreSQL hosts require TLS (ssl=require); insecure sslmode/ssl rejected."
                )

    requested_mode = (tls_mode or "require").strip().lower()
    if requested_mode in DISALLOWED_EXTERNAL_TLS_VALUES:
        raise ValueError(
            "External PostgreSQL hosts require TLS (ssl=require); insecure tls_mode rejected."
        )
    connect_args["ssl"] = "verify-full" if requested_mode == "verify-full" else "require"
    return async_url, connect_args


def mask_dsn(raw_dsn: str | None) -> str:
    """Redact credentials from any SQLite or PostgreSQL DSN before logging/returning."""
    if not raw_dsn or not isinstance(raw_dsn, str):
        return ""
    cleaned = raw_dsn.strip()
    if not cleaned:
        return ""
    if cleaned.lower().startswith("sqlite"):
        stripped = re.sub(r"^sqlite(?:\+[^:]+)?:\/*", "", cleaned, flags=re.IGNORECASE)
        base_name = Path(stripped or "tenant.db").name
        return f"sqlite:///.../{base_name}"
    try:
        scheme = cleaned.split("://", 1)[0]
        normalized = re.sub(
            r"^(?:postgresql(?:\+[^:]+)?|postgres)://",
            "postgresql://",
            cleaned,
            flags=re.IGNORECASE,
        )
        parsed = urlparse(normalized)
        host_port = f"{parsed.hostname}:{parsed.port}" if parsed.port else (parsed.hostname or "")
        auth = "***:***@" if (parsed.username or parsed.password) else ""
        return f"{scheme}://{auth}{host_port}{parsed.path or ''}"
    except Exception:
        return re.sub(r"//[^@/\s]+@", "//***:***@", cleaned)


def sanitize_tenant_slug(raw_slug: str | None) -> str | None:
    if not raw_slug:
        return None
    cleaned = re.sub(r"[^a-z0-9-]+", "-", raw_slug.strip().lower()).strip("-")
    if not cleaned or len(cleaned) < 2 or len(cleaned) > 63 or not SAFE_SLUG_RE.match(cleaned):
        return None
    return cleaned


def get_pg_tenant_db_name(slug: str) -> str:
    """Derive a deterministic, PostgreSQL-safe isolated database name for a tenant slug."""
    safe = sanitize_tenant_slug(slug)
    if not safe:
        raise ValueError("Invalid tenant slug")
    underscored = safe.replace("-", "_")
    prefix = "trucker_tenant_"
    max_body = 63 - len(prefix)
    if len(underscored) <= max_body:
        candidate = f"{prefix}{underscored}"
    else:
        digest = hashlib.sha256(safe.encode("utf-8")).hexdigest()[:8]
        candidate = f"{prefix}{underscored[: max_body - 9]}_{digest}"
    if not SAFE_PG_IDENT_RE.match(candidate):
        raise ValueError("Derived PostgreSQL identifier is invalid")
    return candidate


def get_pg_tenant_admin_url() -> str | None:
    """Resolve the admin PostgreSQL URL (connected to 'postgres' DB) for CREATE DATABASE."""
    explicit = os.getenv("PG_TENANT_ADMIN_URL", "").strip()
    if explicit.startswith("postgresql"):
        _, async_url = normalize_async_dsn(explicit)
        return async_url
    db_url = os.getenv("DATABASE_URL", "").strip()
    if db_url.startswith("postgresql") or db_url.startswith("postgres://"):
        _, async_url = normalize_async_dsn(db_url)
        parsed = urlparse(async_url.replace("postgresql+asyncpg://", "postgresql://", 1))
        replaced = urlunparse(parsed._replace(path="/postgres"))
        return replaced.replace("postgresql://", "postgresql+asyncpg://", 1)
    return None


def build_local_pg_tenant_dsn(slug: str) -> str | None:
    """Build the asyncpg DSN for an isolated local PostgreSQL database `trucker_tenant_<slug>`."""
    admin_url = get_pg_tenant_admin_url()
    if not admin_url:
        return None
    db_name = get_pg_tenant_db_name(slug)
    parsed = urlparse(admin_url.replace("postgresql+asyncpg://", "postgresql://", 1))
    replaced = urlunparse(parsed._replace(path=f"/{db_name}"))
    return replaced.replace("postgresql://", "postgresql+asyncpg://", 1)


def normalize_custom_domain(raw_host: str | None) -> str | None:
    if not raw_host:
        return None
    cleaned = raw_host.split(",")[0].strip().lower()
    cleaned = re.sub(r"^https?://", "", cleaned).split("/")[0]
    cleaned = re.sub(r":\d+$", "", cleaned).rstrip(".")
    if not cleaned or len(cleaned) > 253 or "." not in cleaned:
        return None
    if (
        cleaned == "localhost"
        or cleaned.endswith(".localhost")
        or cleaned.endswith(".local")
        or cleaned == PRIMARY_ROOT_DOMAIN
        or cleaned.endswith(f".{PRIMARY_ROOT_DOMAIN}")
        or IPV4_RE.match(cleaned)
    ):
        return None
    labels = cleaned.split(".")
    if len(labels) < 2 or any(not DNS_LABEL_RE.match(lbl) for lbl in labels):
        return None
    if not re.match(r"^[a-z]{2,63}$", labels[-1]):
        return None
    return cleaned


def parse_host_routing(raw_host: str | None) -> dict[str, Any]:
    """Classify an incoming Host header into CUSTOM_DOMAIN, SUBDOMAIN, or PRIMARY."""
    host_no_port = re.sub(r":\d+$", "", (raw_host or "").split(",")[0].strip().lower())
    if not host_no_port or host_no_port in {"localhost", "127.0.0.1"} or host_no_port.endswith(".local"):
        return {"kind": "PRIMARY", "subdomain": None, "custom_domain": None}
    if host_no_port in {PRIMARY_ROOT_DOMAIN, f"www.{PRIMARY_ROOT_DOMAIN}"}:
        return {"kind": "PRIMARY", "subdomain": None, "custom_domain": None}
    if host_no_port.endswith(f".{PRIMARY_ROOT_DOMAIN}"):
        sub = host_no_port[: -(len(PRIMARY_ROOT_DOMAIN) + 1)]
        if sub and "." not in sub and DNS_LABEL_RE.match(sub) and sub not in RESERVED_SUBDOMAINS:
            return {"kind": "SUBDOMAIN", "subdomain": sub, "custom_domain": None}
        return {"kind": "PRIMARY", "subdomain": sub, "custom_domain": None}
    custom = normalize_custom_domain(host_no_port)
    if custom:
        return {"kind": "CUSTOM_DOMAIN", "subdomain": None, "custom_domain": custom}
    return {"kind": "PRIMARY", "subdomain": None, "custom_domain": None}


def get_isolated_tenant_sqlite_path(slug: str, base_dir: str | None = None) -> Path:
    safe = sanitize_tenant_slug(slug)
    if not safe:
        raise ValueError("Invalid tenant slug")
    root = Path(base_dir or os.getenv("TRUCKER_TENANTS_DATA_DIR", "/srv/trucker-ye/data/tenants")).resolve()
    target = (root / safe / "trucker_tenant.db").resolve()
    if root not in target.parents:
        raise ValueError("Resolved tenant DB path escapes tenant base directory")
    return target


def _is_prod_runtime() -> bool:
    for var in ("TRUCKER_ENV", "APP_ENV", "ENV", "NODE_ENV"):
        if (os.getenv(var) or "").strip().lower() in {"prod", "production"}:
            return True
    return False


def _validate_sqlite_path_confined(file_path: str) -> str:
    if not file_path or ".." in file_path or "\x00" in file_path:
        raise ValueError("Invalid SQLite path in DSN.")
    resolved = Path(file_path).resolve()
    allowed_roots = [
        Path(os.getenv("TRUCKER_TENANTS_DATA_DIR", "/srv/trucker-ye/data/tenants")).resolve(),
        Path("/srv/trucker-ye/data").resolve(),
    ]
    if not _is_prod_runtime():
        allowed_roots.append(Path("/tmp").resolve())
    if not any(root == resolved or root in resolved.parents for root in allowed_roots):
        raise ValueError(
            "SQLite DSN path must reside strictly within TRUCKER_TENANTS_DATA_DIR (/srv/trucker-ye/data/)."
        )
    return str(resolved)


def _validate_external_pg_host(hostname: str) -> None:
    if os.getenv("TRUCKER_ALLOW_PRIVATE_EXTERNAL_DB", "").strip().lower() == "true":
        return
    host_l = hostname.strip().lower().rstrip(".")
    if host_l in {"localhost", "localhost.localdomain", "metadata.google.internal", "0.0.0.0", "::1"} or host_l.endswith(
        (".localhost", ".local", ".internal")
    ):
        raise ValueError("External PostgreSQL DSN cannot target loopback or internal metadata hosts.")
    try:
        ip_obj = ipaddress.ip_address(host_l)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
            raise ValueError("External PostgreSQL DSN cannot target private or loopback IP addresses.")
    except ValueError as exc:
        if "External PostgreSQL DSN" in str(exc):
            raise
        try:
            infos = socket.getaddrinfo(host_l, 5432, proto=socket.IPPROTO_TCP)
        except socket.gaierror:
            return
        for info in infos:
            addr = str(info[4][0]).split("%", 1)[0]
            try:
                ip_obj = ipaddress.ip_address(addr)
                if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
                    raise ValueError("External PostgreSQL hostname resolves to a private or loopback IP.")
            except ValueError as inner:
                if "External PostgreSQL" in str(inner):
                    raise


def normalize_async_dsn(raw_dsn: str) -> tuple[str, str]:
    """Validate and normalize a DSN to an async SQLAlchemy URL; returns (engine_name, async_url)."""
    cleaned = raw_dsn.strip()
    if not cleaned or len(cleaned) > 1024:
        raise ValueError("Database DSN must be non-empty and under 1024 characters.")

    lower = cleaned.lower()
    if lower.startswith("sqlite+aiosqlite:///"):
        file_path = cleaned[len("sqlite+aiosqlite:///") :]
        safe_path = _validate_sqlite_path_confined(file_path)
        return "sqlite", f"sqlite+aiosqlite:///{safe_path}"
    if lower.startswith("sqlite:///"):
        file_path = cleaned[len("sqlite:///") :]
        safe_path = _validate_sqlite_path_confined(file_path)
        return "sqlite", f"sqlite+aiosqlite:///{safe_path}"
    if lower.startswith("postgresql+asyncpg://"):
        parsed = urlparse(cleaned.replace("postgresql+asyncpg://", "postgresql://", 1))
        if not parsed.hostname:
            raise ValueError("PostgreSQL DSN must contain a valid hostname.")
        _validate_external_pg_host(parsed.hostname)
        return "postgresql", cleaned
    if lower.startswith("postgresql://"):
        parsed = urlparse(cleaned)
        if not parsed.hostname:
            raise ValueError("PostgreSQL DSN must contain a valid hostname.")
        _validate_external_pg_host(parsed.hostname)
        return "postgresql", cleaned.replace("postgresql://", "postgresql+asyncpg://", 1)
    if lower.startswith("postgres://"):
        parsed = urlparse(cleaned.replace("postgres://", "postgresql://", 1))
        if not parsed.hostname:
            raise ValueError("PostgreSQL DSN must contain a valid hostname.")
        _validate_external_pg_host(parsed.hostname)
        return "postgresql", cleaned.replace("postgres://", "postgresql+asyncpg://", 1)

    raise ValueError("Unsupported DSN scheme. Use postgresql://, postgresql+asyncpg://, or sqlite:///.")


async def bootstrap_tenant_engine_schema(target_engine: AsyncEngine) -> list[str]:
    """Create core schema idempotently on a tenant's isolated PostgreSQL or SQLite DB."""
    is_sqlite = target_engine.dialect.name == "sqlite"
    async with target_engine.begin() as conn:
        if is_sqlite:
            await conn.execute(text("PRAGMA journal_mode = WAL;"))
            await conn.execute(text("PRAGMA busy_timeout = 5000;"))
            await conn.execute(text("PRAGMA foreign_keys = ON;"))
        else:
            has_pgis = bool(
                (await conn.execute(text("SELECT 1 FROM pg_extension WHERE extname = 'postgis';"))).scalar()
            )
            if not has_pgis:
                try:
                    await conn.execute(text("CREATE EXTENSION IF NOT EXISTS postgis;"))
                except Exception:
                    # Non-superuser on external PG without postgis: continue so core tables can still create if compatible
                    pass
        await conn.run_sync(Base.metadata.create_all)
        if is_sqlite:
            res = await conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC")
            )
            tables = [row[0] for row in res.fetchall()]
        else:
            res = await conn.execute(
                text(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema = 'public' ORDER BY table_name ASC"
                )
            )
            tables = [row[0] for row in res.fetchall()]

    # Seed canonical US GAAP Chart of Accounts, FX snapshots, and open fiscal periods into isolated tenant DB
    tenant_sf = async_sessionmaker(bind=target_engine, class_=AsyncSession, expire_on_commit=False)
    async with tenant_sf() as seed_session:
        await seed_accounting_defaults(seed_session)
        await seed_session.commit()

    return tables


async def provision_isolated_postgres_db(slug: str) -> dict[str, Any]:
    """Create and bootstrap an isolated PostgreSQL database `trucker_tenant_<slug>` for a real tenant."""
    safe = sanitize_tenant_slug(slug)
    if not safe:
        raise ValueError("Invalid tenant slug")
    admin_url = get_pg_tenant_admin_url()
    if not admin_url:
        raise RuntimeError("PostgreSQL admin URL is not configured.")

    db_name = get_pg_tenant_db_name(safe)
    template_db = os.getenv("PG_TENANT_TEMPLATE_DB", "trucker_tenant_template").strip()
    if not SAFE_PG_IDENT_RE.match(template_db):
        template_db = "template0"

    admin_engine = create_async_engine(
        admin_url,
        echo=False,
        isolation_level="AUTOCOMMIT",
        connect_args={"timeout": 5},
    )
    created = False
    try:
        async with admin_engine.connect() as conn:
            exists = bool(
                (
                    await conn.execute(
                        text("SELECT 1 FROM pg_database WHERE datname = :db"),
                        {"db": db_name},
                    )
                ).scalar()
            )
            if not exists:
                has_tpl = bool(
                    (
                        await conn.execute(
                            text("SELECT 1 FROM pg_database WHERE datname = :tpl"),
                            {"tpl": template_db},
                        )
                    ).scalar()
                )
                if has_tpl:
                    await conn.execute(text(f'CREATE DATABASE "{db_name}" TEMPLATE "{template_db}"'))
                else:
                    await conn.execute(text(f'CREATE DATABASE "{db_name}"'))
                created = True
    finally:
        await admin_engine.dispose()

    tenant_dsn = build_local_pg_tenant_dsn(safe)
    if not tenant_dsn:
        raise RuntimeError("Failed to derive tenant PostgreSQL DSN.")

    tenant_engine = create_async_engine(tenant_dsn, echo=False, connect_args={"timeout": 5})
    postgis_version: str | None = None
    try:
        tables = await bootstrap_tenant_engine_schema(tenant_engine)
        async with tenant_engine.connect() as conn:
            postgis_version = (
                await conn.execute(
                    text("SELECT extversion FROM pg_extension WHERE extname = 'postgis';")
                )
            ).scalar()
    finally:
        await tenant_engine.dispose()

    return {
        "db_name": db_name,
        "created": created,
        "encrypted_dsn": encrypt_dsn(tenant_dsn),
        "masked_dsn": mask_dsn(tenant_dsn),
        "tables_count": len(tables),
        "postgis_available": bool(postgis_version),
        "postgis_version": postgis_version,
    }


async def test_dsn_connectivity(
    raw_dsn: str,
    bootstrap_schema: bool = False,
    tls_mode: str = "require",
) -> dict[str, Any]:
    """Test connectivity + PostgreSQL/PostGIS capability without leaking credentials.

    Enforces TLS (`ssl=require`) on all external PostgreSQL hosts.
    """
    started = time.perf_counter()
    masked = mask_dsn(raw_dsn)
    try:
        engine_name, async_url = normalize_async_dsn(raw_dsn)
        connect_args: dict[str, Any] = {"timeout": 5}
        tls_enforced = False
        if engine_name == "postgresql":
            async_url, connect_args = enforce_external_postgres_tls(async_url, tls_mode=tls_mode)
            tls_enforced = "ssl" in connect_args
    except ValueError as exc:
        return {
            "ok": False,
            "status": "UNREACHABLE",
            "engine": "postgresql" if "postgres" in raw_dsn.lower() else "sqlite",
            "latency_ms": int((time.perf_counter() - started) * 1000),
            "target_masked": masked,
            "tables_verified": [],
            "postgis_available": False,
            "tls_enforced": False,
            "message": str(exc),
        }

    if engine_name == "sqlite":
        file_str = async_url[len("sqlite+aiosqlite:///") :]
        db_file = Path(file_str)
        db_file.parent.mkdir(parents=True, exist_ok=True)
        test_engine = create_async_engine(async_url, echo=False)
    else:
        test_engine = create_async_engine(
            async_url,
            echo=False,
            pool_pre_ping=True,
            connect_args=connect_args,
        )

    try:
        tables: list[str] = []
        pg_version: str | None = None
        postgis_version: str | None = None
        if bootstrap_schema:
            tables = await bootstrap_tenant_engine_schema(test_engine)
        async with test_engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
            if engine_name == "postgresql":
                ver_raw = (await conn.execute(text("SELECT version()"))).scalar()
                pg_version = str(ver_raw).split(",")[0] if ver_raw else None
                try:
                    postgis_version = (
                        await conn.execute(
                            text("SELECT extversion FROM pg_extension WHERE extname = 'postgis'")
                        )
                    ).scalar()
                except Exception:
                    postgis_version = None
            if not tables:
                if engine_name == "sqlite":
                    res = await conn.execute(
                        text("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC")
                    )
                    tables = [row[0] for row in res.fetchall()]
                else:
                    res = await conn.execute(
                        text(
                            "SELECT table_name FROM information_schema.tables "
                            "WHERE table_schema = 'public' ORDER BY table_name ASC"
                        )
                    )
                    tables = [row[0] for row in res.fetchall()]
        pg_note = f" · PostGIS {postgis_version}" if postgis_version else ""
        return {
            "ok": True,
            "status": "HEALTHY",
            "engine": engine_name,
            "latency_ms": int((time.perf_counter() - started) * 1000),
            "target_masked": masked,
            "tables_verified": tables,
            "pg_version": pg_version,
            "postgis_available": bool(postgis_version),
            "postgis_version": postgis_version,
            "tls_enforced": tls_enforced,
            "message": f"Connected to {engine_name} database ({len(tables)} tables verified{pg_note}).",
        }
    except Exception as exc:
        safe_err = mask_dsn(str(exc))[:240]
        return {
            "ok": False,
            "status": "UNREACHABLE",
            "engine": engine_name,
            "latency_ms": int((time.perf_counter() - started) * 1000),
            "target_masked": masked,
            "tables_verified": [],
            "postgis_available": False,
            "tls_enforced": tls_enforced,
            "message": f"Connectivity check failed: {type(exc).__name__}: {safe_err}",
        }
    finally:
        await test_engine.dispose()


async def run_failover_readonly_drill(
    raw_dsn: str,
    tls_mode: str = "require",
) -> dict[str, Any]:
    """Execute a non-destructive read-only failover drill against a tenant DB or replica."""
    started = time.perf_counter()
    masked = mask_dsn(raw_dsn)
    try:
        engine_name, async_url = normalize_async_dsn(raw_dsn)
        connect_args: dict[str, Any] = {"timeout": 5}
        tls_enforced = False
        if engine_name == "postgresql":
            async_url, connect_args = enforce_external_postgres_tls(async_url, tls_mode=tls_mode)
            tls_enforced = "ssl" in connect_args
    except ValueError as exc:
        return {
            "ok": False,
            "status": "FAILED",
            "target_masked": masked,
            "tls_enforced": False,
            "read_only_verified": False,
            "in_recovery": False,
            "latency_ms": int((time.perf_counter() - started) * 1000),
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "message": str(exc),
        }

    drill_engine = (
        create_async_engine(async_url, echo=False)
        if engine_name == "sqlite"
        else create_async_engine(async_url, echo=False, pool_pre_ping=True, connect_args=connect_args)
    )
    try:
        async with drill_engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
            in_recovery = False
            if engine_name == "postgresql":
                in_recovery = bool((await conn.execute(text("SELECT pg_is_in_recovery()"))).scalar())
            return {
                "ok": True,
                "status": "PASSED",
                "target_masked": masked,
                "tls_enforced": tls_enforced,
                "read_only_verified": True,
                "in_recovery": in_recovery,
                "latency_ms": int((time.perf_counter() - started) * 1000),
                "checked_at": datetime.now(timezone.utc).isoformat(),
                "message": "Read-only failover drill passed.",
            }
    except Exception as exc:
        return {
            "ok": False,
            "status": "FAILED",
            "target_masked": masked,
            "tls_enforced": tls_enforced,
            "read_only_verified": False,
            "in_recovery": False,
            "latency_ms": int((time.perf_counter() - started) * 1000),
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "message": f"Failover drill failed: {type(exc).__name__}: {mask_dsn(str(exc))[:200]}",
        }
    finally:
        await drill_engine.dispose()


test_dsn_connectivity.__test__ = False  # type: ignore[attr-defined]


class TenantDbRouter:
    """In-memory per-tenant AsyncEngine & sessionmaker cache with safe disposal."""

    def __init__(self, max_cached: int = 48) -> None:
        self._max_cached = max_cached
        self._cache: dict[str, tuple[str, AsyncEngine, async_sessionmaker[AsyncSession]]] = {}
        self._lock = asyncio.Lock()

    def resolve_dsn_for_config(self, config: TenantDbConfig) -> str | None:
        if config.isolation_mode == "ISOLATED_LOCAL_DB":
            if config.db_engine == "postgresql":
                if config.encrypted_dsn:
                    plain = decrypt_dsn(config.encrypted_dsn)
                    if plain:
                        _, async_url = normalize_async_dsn(plain)
                        return async_url
                return build_local_pg_tenant_dsn(config.tenant_slug)
            db_path = (
                Path(config.isolated_db_path)
                if config.isolated_db_path
                else get_isolated_tenant_sqlite_path(config.tenant_slug)
            )
            db_path.parent.mkdir(parents=True, exist_ok=True)
            return f"sqlite+aiosqlite:///{db_path}"
        if config.isolation_mode == "EXTERNAL_CUSTOM_SERVER_DB" and config.encrypted_dsn:
            plain = decrypt_with_tenant_dek(
                config.encrypted_dsn,
                getattr(config, "wrapped_dek_enc", None),
            )
            if not plain:
                return None
            _, async_url = normalize_async_dsn(plain)
            return async_url
        return None

    async def get_sessionmaker(
        self,
        config: TenantDbConfig,
        *,
        bootstrap: bool = False,
    ) -> async_sessionmaker[AsyncSession] | None:
        dsn = self.resolve_dsn_for_config(config)
        if not dsn:
            return None
        dsn_hash = hashlib.sha256(dsn.encode("utf-8")).hexdigest()[:16]
        async with self._lock:
            cached = self._cache.get(config.tenant_slug)
            if cached and cached[0] == dsn_hash:
                return cached[2]
            if cached:
                await cached[1].dispose()
                self._cache.pop(config.tenant_slug, None)

            if len(self._cache) >= self._max_cached:
                oldest_key = next(iter(self._cache))
                _, old_eng, _ = self._cache.pop(oldest_key)
                await old_eng.dispose()

            if dsn.startswith("sqlite"):
                eng = create_async_engine(dsn, echo=False)
            else:
                dsn, pg_connect_args = enforce_external_postgres_tls(
                    dsn, tls_mode=getattr(config, "tls_mode", "require") or "require"
                )
                eng = create_async_engine(
                    dsn,
                    echo=False,
                    pool_size=5,
                    max_overflow=5,
                    pool_pre_ping=True,
                    connect_args=pg_connect_args,
                )

            if bootstrap:
                await bootstrap_tenant_engine_schema(eng)

            factory = async_sessionmaker(bind=eng, class_=AsyncSession, expire_on_commit=False, autoflush=False)
            self._cache[config.tenant_slug] = (dsn_hash, eng, factory)
            return factory

    async def dispose_tenant(self, slug: str) -> None:
        entry = self._cache.pop(slug, None)
        if entry:
            await entry[1].dispose()

    async def dispose_all(self) -> None:
        for _, eng, _ in list(self._cache.values()):
            await eng.dispose()
        self._cache.clear()


tenant_db_router = TenantDbRouter()


def _extract_verified_jwt_claims(request: Request) -> dict[str, Any] | None:
    """Decode Bearer HS256 JWT if present; returns None for unauthenticated requests."""
    auth_header = request.headers.get("authorization") or ""
    if not auth_header.lower().startswith("bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    try:
        from jose import jwt as jose_jwt

        from apps.api_python.accounting_auth import JWT_ALGORITHM, get_verified_jwt_secret

        return jose_jwt.decode(token, get_verified_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except Exception:
        return None


async def resolve_tenant_context_from_request(
    request: Request,
    central_session: AsyncSession,
    explicit_slug: str | None = None,
) -> dict[str, Any]:
    """Resolve tenant deterministically: verified JWT tenant -> Custom Domain -> Subdomain -> Explicit Slug -> Platform Default."""
    raw_host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
    custom_hdr = normalize_custom_domain(request.headers.get("x-trucker-custom-domain"))
    sub_hdr = (request.headers.get("x-trucker-tenant-subdomain") or "").strip().lower() or None
    slug_hint = sanitize_tenant_slug(
        explicit_slug
        or request.query_params.get("slug")
        or request.query_params.get("tenant_slug")
        or request.headers.get("x-tenant-slug")
    )

    host_info = parse_host_routing(raw_host)

    # SEC-009: Bind non-privileged authenticated callers strictly to their verified JWT tenant.
    claims = _extract_verified_jwt_claims(request)
    if claims:
        role = str(claims.get("role") or "").strip().upper()
        if role not in {"SUPER_ADMIN", "PLATFORM_OPS"}:
            jwt_slug = sanitize_tenant_slug(str(claims.get("tenant_slug") or ""))
            jwt_tid = str(claims.get("tenant_id") or "").strip()
            if slug_hint and jwt_slug and slug_hint.lower() != jwt_slug.lower():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Forbidden: Cross-tenant header/query override blocked.",
                )
            sub_candidate = sub_hdr or host_info.get("subdomain")
            if (
                sub_candidate
                and sub_candidate not in RESERVED_SUBDOMAINS
                and jwt_slug
                and sub_candidate.lower() != jwt_slug.lower()
            ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Forbidden: Cross-tenant subdomain override blocked.",
                )
            custom_candidate = custom_hdr or host_info.get("custom_domain")
            if custom_candidate:
                c_cfg = await central_session.scalar(
                    select(TenantDbConfig).where(
                        func.lower(TenantDbConfig.custom_domain) == custom_candidate
                    )
                )
                if c_cfg and jwt_slug and c_cfg.tenant_slug.lower() != jwt_slug.lower():
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Forbidden: Cross-tenant custom domain override blocked.",
                    )
            if jwt_slug:
                tenant = await central_session.scalar(
                    select(Tenant).where(func.lower(Tenant.slug) == jwt_slug.lower())
                )
                cfg = await central_session.scalar(
                    select(TenantDbConfig).where(
                        func.lower(TenantDbConfig.tenant_slug) == jwt_slug.lower()
                    )
                )
                if tenant or cfg:
                    return {
                        "resolved_by": "VERIFIED_JWT",
                        "tenant": tenant,
                        "config": cfg,
                        "host_info": host_info,
                    }
            if jwt_tid:
                try:
                    import uuid as _uuid

                    tenant = await central_session.scalar(
                        select(Tenant).where(Tenant.id == _uuid.UUID(jwt_tid))
                    )
                    if tenant:
                        cfg = await central_session.scalar(
                            select(TenantDbConfig).where(
                                func.lower(TenantDbConfig.tenant_slug) == tenant.slug.lower()
                            )
                        )
                        return {
                            "resolved_by": "VERIFIED_JWT",
                            "tenant": tenant,
                            "config": cfg,
                            "host_info": host_info,
                        }
                except ValueError:
                    pass
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: Authenticated caller missing valid tenant scope.",
            )

    # 1. Custom Domain
    custom_domain = custom_hdr or host_info.get("custom_domain")
    if custom_domain:
        cfg = await central_session.scalar(
            select(TenantDbConfig).where(func.lower(TenantDbConfig.custom_domain) == custom_domain)
        )
        if cfg:
            tenant = await central_session.scalar(
                select(Tenant).where(func.lower(Tenant.slug) == cfg.tenant_slug.lower())
            )
            return {
                "resolved_by": "CUSTOM_DOMAIN",
                "tenant": tenant,
                "config": cfg,
                "host_info": host_info,
            }

    # 2. Subdomain (<slug>.trucker-ye.online)
    subdomain = sub_hdr or host_info.get("subdomain")
    if subdomain and subdomain not in RESERVED_SUBDOMAINS:
        cfg = await central_session.scalar(
            select(TenantDbConfig).where(
                (func.lower(TenantDbConfig.subdomain) == subdomain)
                | (func.lower(TenantDbConfig.tenant_slug) == subdomain)
            )
        )
        target_slug = cfg.tenant_slug if cfg else subdomain
        tenant = await central_session.scalar(
            select(Tenant).where(func.lower(Tenant.slug) == target_slug.lower())
        )
        if tenant or cfg:
            return {
                "resolved_by": "SUBDOMAIN",
                "tenant": tenant,
                "config": cfg,
                "host_info": host_info,
            }

    # 3. Explicit slug
    if slug_hint:
        tenant = await central_session.scalar(
            select(Tenant).where(func.lower(Tenant.slug) == slug_hint.lower())
        )
        cfg = await central_session.scalar(
            select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == slug_hint.lower())
        )
        if tenant or cfg:
            return {
                "resolved_by": "URL_SLUG",
                "tenant": tenant,
                "config": cfg,
                "host_info": host_info,
            }

    # 4. Platform default
    return {
        "resolved_by": "PLATFORM_DEFAULT",
        "tenant": None,
        "config": None,
        "host_info": host_info,
    }


async def get_tenant_async_session(
    request: Request,
    central_session: AsyncSession = Depends(get_async_session),
) -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an AsyncSession bound to the resolved tenant's isolated/external DB."""
    ctx = await resolve_tenant_context_from_request(request, central_session)
    cfg: TenantDbConfig | None = ctx.get("config")
    if cfg and cfg.isolation_mode in {"ISOLATED_LOCAL_DB", "EXTERNAL_CUSTOM_SERVER_DB"}:
        factory = await tenant_db_router.get_sessionmaker(
            cfg, bootstrap=(cfg.isolation_mode == "ISOLATED_LOCAL_DB")
        )
        if factory is not None:
            async with factory() as tenant_session:
                yield tenant_session
                return

    async with AsyncSessionLocal() as fallback_session:
        yield fallback_session
