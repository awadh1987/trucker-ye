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
from pydantic import BaseModel, Field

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
    allowed_warehouse_ids: list[uuid.UUID] = Field(default_factory=list)
    allowed_fleet_regions: list[str] = Field(default_factory=list)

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

    raw_allowed_wh = claims.get("allowed_warehouse_ids") or []
    allowed_wh_claims = [
        uid
        for uid in (
            _safe_parse_uuid(part)
            for part in (raw_allowed_wh if isinstance(raw_allowed_wh, list) else [])
        )
        if uid is not None
    ]
    raw_allowed_reg = claims.get("allowed_fleet_regions") or []
    allowed_reg_claims = [
        str(part).strip()
        for part in (raw_allowed_reg if isinstance(raw_allowed_reg, list) else [])
        if str(part).strip()
    ]

    client_ip = request.client.host if request.client else "127.0.0.1"
    return VerifiedAccountingActor(
        user_id=parsed_uid,
        email=str(claims.get("email") or "verified@trucker-ye.online"),
        role=raw_role,
        tenant_id=parsed_tid,
        tenant_slug=str(claims.get("tenant_slug") or "").strip().lower(),
        two_factor_verified=bool(claims.get("mfa", False)),
        client_ip=client_ip,
        allowed_warehouse_ids=allowed_wh_claims,
        allowed_fleet_regions=allowed_reg_claims,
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


# ==============================================================================
# Wave 3 A5: Declarative ABAC & Segregation-of-Duties (SoD) Policy Guardrails
# ==============================================================================

PAYROLL_RESTRICTED_ROLES = frozenset(
    {"DRIVER", "LOGISTICS_DRIVER", "WAREHOUSE_OPERATOR", "VIEWER"}
)
SOD_PRIVILEGED_OVERRIDE_ROLES = frozenset(
    {"SUPER_ADMIN", "TENANT_ADMIN", "FINANCE_CONTROLLER"}
)
_WRITE_ACTION_TOKENS = ("WRITE", "CREATE", "DELETE", "ADJUST", "UPDATE", "EXPORT")


class ABACResourceScope(BaseModel):
    """Structural security attributes of the target record evaluated by ABAC."""

    tenant_id: uuid.UUID | None = None
    tenant_scope_type: str | None = None
    warehouse_id: uuid.UUID | None = None
    fleet_region: str | None = None
    allowed_warehouse_ids: list[uuid.UUID] = Field(default_factory=list)
    allowed_fleet_regions: list[str] = Field(default_factory=list)


def _safe_parse_uuid(raw: Any) -> uuid.UUID | None:
    if isinstance(raw, uuid.UUID):
        return raw
    if not raw:
        return None
    try:
        return uuid.UUID(str(raw).strip())
    except (ValueError, TypeError, AttributeError):
        return None


def evaluate_abac_policy(
    actor: VerifiedAccountingActor,
    resource: ABACResourceScope,
    action: str,
) -> bool:
    """Evaluate attribute-based access rules ported from OxenGL's ABAC engine."""
    action_upper = (action or "").strip().upper()
    role_upper = (actor.role or "").strip().upper().replace(" ", "_")

    # 1. Role-action guardrail: field drivers / warehouse operators / viewers cannot access payroll/WPS/treasury
    if action_upper.startswith(("PAYROLL_", "WPS_", "TREASURY_")) and role_upper in PAYROLL_RESTRICTED_ROLES:
        return False

    # 2. Platform SUPER_ADMIN has cross-tenant clearance (after role-action gate)
    if actor.is_super_admin:
        return True

    # 3. Non-negotiable tenant isolation
    if actor.tenant_id is None:
        return False
    if resource.tenant_id is not None and actor.tenant_id != resource.tenant_id:
        return False

    # 4. Warehouse-level write isolation when scopes are declared
    if (
        resource.warehouse_id is not None
        and resource.allowed_warehouse_ids
        and resource.warehouse_id not in resource.allowed_warehouse_ids
        and any(tok in action_upper for tok in _WRITE_ACTION_TOKENS)
    ):
        return False

    # 5. Fleet regional isolation when scopes are declared
    if (
        resource.fleet_region
        and resource.allowed_fleet_regions
        and resource.fleet_region.strip().upper()
        not in {r.strip().upper() for r in resource.allowed_fleet_regions}
    ):
        return False

    return True


def enforce_abac_policy(action: str):
    """FastAPI dependency factory enforcing ABAC isolation from verified JWT + resource headers/query."""

    def _dependency(
        request: Request,
        actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
    ) -> VerifiedAccountingActor:
        raw_tid = (
            request.headers.get("x-tenant-id")
            or request.query_params.get("tenant_id")
            or None
        )
        raw_wh = (
            request.headers.get("x-warehouse-id")
            or request.query_params.get("warehouse_id")
            or None
        )
        raw_region = (
            request.headers.get("x-fleet-region")
            or request.query_params.get("fleet_region")
            or None
        )
        parsed_tid = _safe_parse_uuid(raw_tid)
        if raw_tid and parsed_tid is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="ABAC Access Denied: Invalid tenant identifier.",
            )

        # SEC-015: Read allowed scopes strictly from verified JWT claims (never spoofable headers)
        resource = ABACResourceScope(
            tenant_id=parsed_tid,
            warehouse_id=_safe_parse_uuid(raw_wh),
            fleet_region=raw_region,
            allowed_warehouse_ids=list(actor.allowed_warehouse_ids),
            allowed_fleet_regions=list(actor.allowed_fleet_regions),
        )
        if not evaluate_abac_policy(actor, resource, action):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"ABAC Access Denied for action '{action}'.",
            )
        return actor

    return _dependency


def enforce_segregation_of_duties(
    actor: VerifiedAccountingActor,
    *,
    action: str,
    entity_type: str,
    entity_id: Any,
    maker_user_id: uuid.UUID | str | None,
    maker_email: str | None = None,
    single_user_override_enabled: bool = False,
    active_finance_users: int = 2,
    override_reason: str = "",
) -> dict[str, Any]:
    """Enforce Maker != Checker separation of duties with audited single-user override."""
    actor_uid = str(actor.user_id).strip().lower()
    actor_email = (actor.email or "").strip().lower()
    maker_uid_norm = str(maker_user_id).strip().lower() if maker_user_id is not None else ""
    maker_email_norm = (maker_email or "").strip().lower()

    same_actor = bool(
        (maker_uid_norm and maker_uid_norm == actor_uid)
        or (maker_uid_norm and maker_uid_norm == actor_email)
        or (maker_email_norm and maker_email_norm == actor_email)
    )
    if not same_actor:
        return {
            "sod_enforced": True,
            "override_used": False,
            "action": action,
            "entity_type": entity_type,
            "entity_id": str(entity_id),
            "checker_id": str(actor.user_id),
        }

    clean_reason = (override_reason or "").strip()
    role_upper = (actor.role or "").strip().upper()
    single_user_ok = (
        single_user_override_enabled
        and role_upper in SOD_PRIVILEGED_OVERRIDE_ROLES
        and active_finance_users <= 1
    )
    emergency_super_ok = (
        single_user_override_enabled
        and actor.is_super_admin
        and len(clean_reason) >= 10
    )
    if single_user_ok or emergency_super_ok:
        return {
            "sod_enforced": True,
            "override_used": True,
            "action": action,
            "entity_type": entity_type,
            "entity_id": str(entity_id),
            "checker_id": str(actor.user_id),
            "override_reason": clean_reason or "Single-user workspace override",
        }

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            f"Segregation of Duties violation: user cannot perform '{action}' on "
            f"{entity_type} '{entity_id}' they created/initiated."
        ),
    )
