"""Trucker OS (trucker-ye.online) — Phase 1 Strict JWT Authentication & RBAC for Accounting/FX APIs.

Guardrail #2:
- Fails closed in production if `JWT_SECRET_KEY` (or `TRUCKER_INTERNAL_API_KEY` for internal bridge)
  is missing or shorter than 16 characters.
- Derives `user_id`, `role`, `tenant_id`, and `tenant_slug` strictly from verified signed JWT claims.
- NEVER trusts client-supplied `X-Actor-Role`, `X-Actor-Tenant`, or JSON body `actor_user_id`.
"""

from __future__ import annotations

import os
import secrets
import time
import uuid
from typing import Any

from fastapi import Depends, Header, HTTPException, Request, status
from jose import JWTError, jwt
from pydantic import BaseModel

JWT_ALGORITHM = "HS256"
_DEV_EPHEMERAL_JWT_SECRET = secrets.token_hex(32)

ACCOUNTING_READ_ROLES = frozenset(
    {
        "SUPER_ADMIN",
        "FINANCE_CONTROLLER",
        "ACCOUNTANT",
        "TENANT_ADMIN",
        "SHIPPER_ADMIN",
        "CARRIER_ADMIN",
        "NGO_ADMIN",
        "BROKER_AGENT",
        "WAREHOUSE_ADMIN",
    }
)
ACCOUNTING_POST_ROLES = frozenset(
    {
        "SUPER_ADMIN",
        "FINANCE_CONTROLLER",
        "ACCOUNTANT",
    }
)
TREASURY_ADMIN_ROLES = frozenset(
    {
        "SUPER_ADMIN",
        "FINANCE_CONTROLLER",
    }
)


def is_production_env() -> bool:
    """Detect production runtime to enforce fail-closed secret requirements."""
    for var in ("TRUCKER_ENV", "APP_ENV", "ENV", "NODE_ENV"):
        val = (os.getenv(var) or "").strip().lower()
        if val in {"prod", "production"}:
            return True
    return False


def get_verified_jwt_secret() -> str:
    """Resolve JWT signing secret; fails closed in production if unset or weak."""
    raw = (os.getenv("JWT_SECRET_KEY") or "").strip()
    if len(raw) >= 16:
        return raw
    if is_production_env():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Accounting authentication misconfigured: JWT_SECRET_KEY is required in production.",
        )
    return _DEV_EPHEMERAL_JWT_SECRET


def create_accounting_jwt(
    *,
    user_id: uuid.UUID | str,
    role: str,
    email: str = "finance@trucker-ye.online",
    tenant_id: uuid.UUID | str | None = None,
    tenant_slug: str = "",
    expires_in_seconds: int = 3600,
    two_factor_verified: bool = False,
) -> str:
    """Issue a signed HS256 JWT for verified accounting/treasury requests."""
    now = int(time.time())
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "role": role.strip().upper(),
        "email": email.strip(),
        "tenant_id": str(tenant_id) if tenant_id else None,
        "tenant_slug": tenant_slug.strip().lower(),
        "mfa": bool(two_factor_verified),
        "iat": now,
        "exp": now + max(60, expires_in_seconds),
    }
    return str(jwt.encode(payload, get_verified_jwt_secret(), algorithm=JWT_ALGORITHM))


class VerifiedAccountingActor(BaseModel):
    """Server-verified identity derived strictly from a signed JWT."""

    user_id: uuid.UUID
    email: str
    role: str
    tenant_id: uuid.UUID | None = None
    tenant_slug: str = ""
    two_factor_verified: bool = False
    client_ip: str = "127.0.0.1"

    @property
    def is_super_admin(self) -> bool:
        return self.role == "SUPER_ADMIN"


def get_verified_accounting_actor(
    request: Request,
    authorization: str | None = Header(default=None),
) -> VerifiedAccountingActor:
    """Verify Bearer HS256 JWT and extract immutable actor claims."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Bearer JWT authentication required for accounting and FX endpoints.",
        )
    token = authorization[7:].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Empty Bearer token.",
        )

    secret = get_verified_jwt_secret()
    try:
        claims = jwt.decode(token, secret, algorithms=[JWT_ALGORITHM])
    except JWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Bearer JWT.",
        ) from exc

    raw_sub = claims.get("sub")
    raw_role = str(claims.get("role") or "").strip().upper()
    if not raw_sub or not raw_role:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="JWT missing required subject or role claims.",
        )

    try:
        parsed_uid = uuid.UUID(str(raw_sub))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="JWT subject must be a valid UUID.",
        ) from exc

    parsed_tid: uuid.UUID | None = None
    raw_tid = claims.get("tenant_id")
    if raw_tid:
        try:
            parsed_tid = uuid.UUID(str(raw_tid))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="JWT tenant_id claim must be a valid UUID.",
            ) from exc

    client_ip = request.client.host if request.client else "127.0.0.1"
    return VerifiedAccountingActor(
        user_id=parsed_uid,
        email=str(claims.get("email") or "verified@trucker-ye.online"),
        role=raw_role,
        tenant_id=parsed_tid,
        tenant_slug=str(claims.get("tenant_slug") or "").strip().lower(),
        two_factor_verified=bool(claims.get("mfa", False)),
        client_ip=client_ip,
    )


def require_accounting_reader(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role not in ACCOUNTING_READ_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Role '{actor.role}' cannot read accounting ledgers or reports.",
        )
    return actor


def require_accounting_poster(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role not in ACCOUNTING_POST_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Role '{actor.role}' cannot post accounting transactions.",
        )
    return actor


def require_treasury_admin(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role not in TREASURY_ADMIN_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Role '{actor.role}' requires SUPER_ADMIN or FINANCE_CONTROLLER.",
        )
    return actor


def require_super_admin_jwt(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role != "SUPER_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Strictly restricted to verified SUPER_ADMIN.",
        )
    return actor


def enforce_tenant_scope(
    actor: VerifiedAccountingActor,
    requested_tenant_id: uuid.UUID | None,
) -> uuid.UUID | None:
    """Ensure non-SUPER_ADMIN actors can only query/post within their own verified tenant_id."""
    if actor.is_super_admin:
        return requested_tenant_id
    if actor.tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Non-super accounting token must carry a verified tenant_id.",
        )
    if requested_tenant_id is not None and requested_tenant_id != actor.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Cross-tenant accounting access blocked.",
        )
    return actor.tenant_id
