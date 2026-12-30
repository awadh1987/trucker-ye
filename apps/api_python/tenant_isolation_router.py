"""FastAPI router for multi-tenant host/domain resolution, DB connectivity checks, and isolated schema bootstrap."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.admin_rbac_router import AdminActor, require_super_admin
from apps.api_python.models import Tenant, TenantDbConfig, get_async_session
from apps.api_python.tenant_db import (
    bootstrap_tenant_engine_schema,
    generate_tenant_dek_envelope,
    get_isolated_tenant_sqlite_path,
    mask_dsn,
    provision_isolated_postgres_db,
    resolve_tenant_context_from_request,
    run_failover_readonly_drill,
    sanitize_tenant_slug,
    tenant_db_router,
    test_dsn_connectivity,
)

router = APIRouter(prefix="/api/v2/tenants", tags=["Multi-Tenant DB Isolation"])


class DbConnectivityTestRequest(BaseModel):
    dsn: str = Field(..., min_length=6, max_length=1024)
    bootstrap_schema: bool = False
    tls_mode: str = Field(default="require", max_length=24)


class BootstrapTenantDbRequest(BaseModel):
    seed_metadata: bool = True


@router.get("/resolve")
async def resolve_tenant_endpoint(
    request: Request,
    slug: str | None = Query(default=None),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Resolve tenant deterministically from custom domain -> subdomain -> slug -> platform default."""
    ctx = await resolve_tenant_context_from_request(request, session, explicit_slug=slug)
    tenant: Tenant | None = ctx.get("tenant")
    cfg: TenantDbConfig | None = ctx.get("config")

    if not tenant and not cfg:
        return {
            "resolved_by": ctx["resolved_by"],
            "host_info": ctx["host_info"],
            "tenant": None,
            "db_routing": None,
            "home_config": None,
        }

    home_config: dict[str, Any] = {}
    if cfg and cfg.home_config_json:
        try:
            parsed = json.loads(cfg.home_config_json)
            if isinstance(parsed, dict):
                home_config = parsed
        except Exception:
            home_config = {}

    is_super_admin = False
    auth_hdr = request.headers.get("authorization") or ""
    if auth_hdr.lower().startswith("bearer "):
        try:
            from jose import jwt as _jwt

            from apps.api_python.accounting_auth import JWT_ALGORITHM, get_verified_jwt_secret

            claims = _jwt.decode(auth_hdr[7:].strip(), get_verified_jwt_secret(), algorithms=[JWT_ALGORITHM])
            is_super_admin = str(claims.get("role") or "").strip().upper() == "SUPER_ADMIN"
        except Exception:
            is_super_admin = False

    return {
        "resolved_by": ctx["resolved_by"],
        "host_info": ctx["host_info"],
        "tenant": (
            {
                "id": str(tenant.id),
                "slug": tenant.slug,
                "name_en": tenant.name_en,
                "name_ar": tenant.name_ar,
                "tenant_type": tenant.tenant_type.value
                if hasattr(tenant.tenant_type, "value")
                else str(tenant.tenant_type),
                "subdomain": (cfg.subdomain if cfg else None) or tenant.custom_subdomain or tenant.slug,
                "custom_domain": cfg.custom_domain if cfg else None,
                "kyc_verified": bool(tenant.kyc_verified),
                "is_active": bool(tenant.is_active),
            }
            if tenant
            else {
                "slug": cfg.tenant_slug if cfg else None,
                "subdomain": cfg.subdomain if cfg else None,
                "custom_domain": cfg.custom_domain if cfg else None,
            }
        ),
        "db_routing": (
            {
                "isolation_mode": cfg.isolation_mode,
                "db_engine": cfg.db_engine,
                "isolated_db_path": cfg.isolated_db_path if is_super_admin else None,
                "external_dsn_configured": bool(cfg.encrypted_dsn),
                "external_dsn_masked": cfg.external_dsn_masked if is_super_admin else None,
                "last_health_status": cfg.last_health_status,
                "last_health_checked_at": cfg.last_health_checked_at if is_super_admin else None,
                "last_health_latency_ms": cfg.last_health_latency_ms if is_super_admin else None,
                "last_health_message": cfg.last_health_message if is_super_admin else None,
                "tls_mode": cfg.tls_mode,
                "kms_key_ref": cfg.kms_key_ref if is_super_admin else None,
                "failover_state": cfg.failover_state,
                "last_failover_drill_at": (
                    cfg.last_failover_drill_at.isoformat()
                    if (is_super_admin and cfg.last_failover_drill_at)
                    else None
                ),
                "last_failover_drill_status": cfg.last_failover_drill_status if is_super_admin else None,
                "domain_verified_at": cfg.domain_verified_at.isoformat()
                if cfg.domain_verified_at
                else None,
            }
            if cfg
            else {
                "isolation_mode": "SHARED_FALLBACK",
                "db_engine": "sqlite",
                "external_dsn_configured": False,
                "last_health_status": "UNCHECKED",
            }
        ),
        "home_config": home_config,
    }


@router.post("/db-connectivity-test")
async def db_connectivity_test_endpoint(
    body: DbConnectivityTestRequest,
    _actor: AdminActor = Depends(require_super_admin),
) -> dict[str, Any]:
    """Validate and probe a SQLite or PostgreSQL external custom server DSN with TLS enforcement & redaction."""
    return await test_dsn_connectivity(
        body.dsn,
        bootstrap_schema=body.bootstrap_schema,
        tls_mode=body.tls_mode,
    )


@router.post("/{slug}/failover-drill")
async def failover_drill_endpoint(
    slug: str,
    _actor: AdminActor = Depends(require_super_admin),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Run a read-only failover drill on the tenant's replica or isolated DB and persist drill status."""
    from datetime import datetime, timezone

    safe_slug = sanitize_tenant_slug(slug)
    if not safe_slug:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid tenant slug.")
    cfg = await session.scalar(
        select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug)
    )
    if cfg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant DB config not found.")

    dsn = tenant_db_router.resolve_dsn_for_config(cfg)
    if not dsn:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tenant has no isolated or external DSN configured for failover drill.",
        )

    result = await run_failover_readonly_drill(dsn, tls_mode=cfg.tls_mode or "require")
    cfg.last_failover_drill_at = datetime.now(timezone.utc)
    cfg.last_failover_drill_status = result["status"]
    if not cfg.kms_key_ref or not cfg.wrapped_dek_enc:
        key_ref, wrapped = generate_tenant_dek_envelope(safe_slug)
        cfg.kms_key_ref = key_ref
        cfg.wrapped_dek_enc = wrapped
    await session.commit()
    return {"tenant_slug": safe_slug, "failover_state": cfg.failover_state, **result}


@router.post("/{slug}/bootstrap-db")
async def bootstrap_tenant_db_endpoint(
    slug: str,
    _body: BootstrapTenantDbRequest | None = None,
    _actor: AdminActor = Depends(require_super_admin),
    session: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Bootstrap core schema on a tenant's isolated local SQLite or configured external custom DB."""
    safe_slug = sanitize_tenant_slug(slug)
    if not safe_slug:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid tenant slug.")

    cfg = await session.scalar(
        select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == safe_slug)
    )
    if cfg is None:
        prov = await provision_isolated_postgres_db(safe_slug)
        cfg = TenantDbConfig(
            tenant_slug=safe_slug,
            isolation_mode="ISOLATED_LOCAL_DB",
            db_engine="postgresql",
            isolated_db_path=prov["db_name"],
            encrypted_dsn=prov["encrypted_dsn"],
            external_dsn_masked=prov["masked_dsn"],
            subdomain=safe_slug,
            home_config_json="{}",
            last_health_status="HEALTHY",
            last_health_message=f"Isolated PostgreSQL DB '{prov['db_name']}' ready ({prov['tables_count']} tables).",
        )
        session.add(cfg)
        await session.commit()
    elif cfg.isolation_mode == "ISOLATED_LOCAL_DB" and cfg.db_engine == "postgresql":
        prov = await provision_isolated_postgres_db(safe_slug)
        cfg.isolated_db_path = prov["db_name"]
        cfg.encrypted_dsn = prov["encrypted_dsn"]
        cfg.external_dsn_masked = prov["masked_dsn"]
        cfg.last_health_status = "HEALTHY"
        await session.commit()

    dsn = tenant_db_router.resolve_dsn_for_config(cfg)
    if not dsn:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tenant isolation mode does not have an isolated or external DSN configured.",
        )

    factory = await tenant_db_router.get_sessionmaker(cfg, bootstrap=True)
    if factory is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to initialize tenant database engine.",
        )

    # Confirm schema tables on cached engine
    cached_entry = tenant_db_router._cache.get(safe_slug)
    tables = await bootstrap_tenant_engine_schema(cached_entry[1]) if cached_entry else []
    return {
        "tenant_slug": safe_slug,
        "isolation_mode": cfg.isolation_mode,
        "db_engine": cfg.db_engine,
        "target_masked": mask_dsn(dsn),
        "tables_count": len(tables),
        "tables": tables,
    }
