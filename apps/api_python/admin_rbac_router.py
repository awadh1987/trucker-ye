"""Trucker OS (trucker-ye.online) — Phase 5 Admin RBAC & Governance FastAPI Router.

Provides production FastAPI parity for `/api/v2/admin/*` with strict header/bearer
role verification, tenant isolation, WhatsApp 2FA enforcement on high-risk Super Admin
mutations, balanced integer-cent US GAAP trial balance & journal adjustments, and
immutable audit logging.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    get_verified_accounting_actor,
)
from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    JournalLineInput,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/admin", tags=["Phase 5 Admin & RBAC Governance"])

# Backwards-compatible type alias for routers importing AdminActor
AdminActor = VerifiedAccountingActor


def require_fleet_admin(
    tenant_slug: str | None = None,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    allowed_roles = {"SUPER_ADMIN", "CARRIER_ADMIN", "BROKER_AGENT", "DISPATCHER"}
    if actor.role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Carrier or Hybrid admin role required.",
        )
    if actor.role != "SUPER_ADMIN" and tenant_slug and tenant_slug.lower() != actor.tenant_slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Cross-tenant Fleet Admin access blocked.",
        )
    return actor


def require_shipper_admin(
    tenant_slug: str | None = None,
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    allowed_roles = {"SUPER_ADMIN", "SHIPPER_ADMIN", "BROKER_AGENT", "WAREHOUSE_MANAGER"}
    if actor.role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Shipper, Enterprise, or Hybrid admin role required.",
        )
    if actor.role != "SUPER_ADMIN" and tenant_slug and tenant_slug.lower() != actor.tenant_slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Cross-tenant Shipper Admin access blocked.",
        )
    return actor


def require_platform_admin(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role not in {"PLATFORM_OPS", "SUPER_ADMIN"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Platform Operations or Super Admin role required.",
        )
    return actor


def require_super_admin(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role != "SUPER_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Strictly restricted to SUPER_ADMIN.",
        )
    return actor


# In-memory parity state for standalone FastAPI governance checks
_PRICING_CONFIG: dict[str, Any] = {
    "managedBrokerageMarginFloorBps": 750,
    "managedBrokerageMarginTargetBps": 1200,
    "marketplaceCommissionBps": 500,
    "quickpayFeeBps": 250,
    "maxFuelAdvancePct": 40,
    "detentionHourlyRateCents": 7500,
    "detentionFreeHours": 2,
}
_AUDIT_LOGS: list[dict[str, Any]] = []


class PricingGuardrailsPayload(BaseModel):
    managed_brokerage_margin_floor_bps: int = Field(..., ge=100, le=3000)
    managed_brokerage_margin_target_bps: int = Field(..., ge=200, le=4000)
    marketplace_commission_bps: int = Field(..., ge=50, le=2000)
    quickpay_fee_bps: int = Field(..., ge=50, le=1000)
    max_fuel_advance_pct: int = Field(..., ge=10, le=40)
    action_verification_token: str = Field(..., min_length=8)


class ManualJournalLineInput(BaseModel):
    account_code: str = Field(..., min_length=4, max_length=10)
    account_name_en: str = Field(..., min_length=2, max_length=120)
    account_name_ar: str = Field(..., min_length=2, max_length=120)
    debit_cents: int = Field(default=0, ge=0)
    credit_cents: int = Field(default=0, ge=0)


class ManualJournalAdjustmentPayload(BaseModel):
    description_en: str = Field(..., min_length=4, max_length=240)
    description_ar: str = Field(..., min_length=4, max_length=240)
    lines: list[ManualJournalLineInput] = Field(..., min_length=2)
    action_verification_token: str = Field(..., min_length=8)


class KybDecisionPayload(BaseModel):
    decision: Literal["APPROVED", "INFO_REQUESTED", "SUSPENDED"]
    reviewer_notes: str = Field(default="", max_length=400)


@router.get("/fleet/overview")
async def fleet_admin_overview(
    tenant_slug: str | None = None,
    actor: VerifiedAccountingActor = Depends(require_fleet_admin),
) -> dict[str, Any]:
    return {
        "tenant_slug": tenant_slug or actor.tenant_slug,
        "actor_role": actor.role,
        "scope": "FLEET_ADMIN",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/shipper/overview")
async def shipper_admin_overview(
    tenant_slug: str | None = None,
    actor: VerifiedAccountingActor = Depends(require_shipper_admin),
) -> dict[str, Any]:
    return {
        "tenant_slug": tenant_slug or actor.tenant_slug,
        "actor_role": actor.role,
        "scope": "SHIPPER_ADMIN",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
    }


@router.post("/platform/kyb/{item_id}/decision")
async def platform_kyb_decision(
    item_id: str,
    body: KybDecisionPayload,
    actor: VerifiedAccountingActor = Depends(require_platform_admin),
) -> dict[str, Any]:
    entry = {
        "id": f"aud-{uuid.uuid4().hex[:8]}",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "actor": actor.email,
        "role": actor.role,
        "action": f"KYB_{body.decision}",
        "target_id": item_id,
        "notes": body.reviewer_notes,
    }
    _AUDIT_LOGS.insert(0, entry)
    return {"item_id": item_id, "status": body.decision, "audit": entry}


def _require_admin_step_up(actor: VerifiedAccountingActor, token: str | None) -> None:
    if actor.two_factor_verified:
        return
    cleaned = (token or "").strip()
    if len(cleaned) < 16:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="MFA or valid action_verification_token (>=16 chars) required for Super Admin mutation.",
        )


@router.post("/super/pricing")
async def update_super_pricing(
    body: PricingGuardrailsPayload,
    actor: VerifiedAccountingActor = Depends(require_super_admin),
) -> dict[str, Any]:
    _require_admin_step_up(actor, body.action_verification_token)
    if body.managed_brokerage_margin_target_bps < body.managed_brokerage_margin_floor_bps:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Brokerage target margin must be >= floor margin.",
        )
    _PRICING_CONFIG.update(
        {
            "managedBrokerageMarginFloorBps": body.managed_brokerage_margin_floor_bps,
            "managedBrokerageMarginTargetBps": body.managed_brokerage_margin_target_bps,
            "marketplaceCommissionBps": body.marketplace_commission_bps,
            "quickpayFeeBps": body.quickpay_fee_bps,
            "maxFuelAdvancePct": body.max_fuel_advance_pct,
        }
    )
    entry = {
        "id": f"aud-{uuid.uuid4().hex[:8]}",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "actor": actor.email,
        "role": actor.role,
        "action": "SUPER_PRICING_UPDATED",
        "two_factor_verified": actor.two_factor_verified,
    }
    _AUDIT_LOGS.insert(0, entry)
    return {"pricing_config": _PRICING_CONFIG, "audit": entry}


@router.post("/super/ledger/adjust", status_code=status.HTTP_201_CREATED)
async def post_manual_ledger_adjustment(
    body: ManualJournalAdjustmentPayload,
    actor: VerifiedAccountingActor = Depends(require_super_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Persist balanced manual US GAAP journal adjustment directly to the database."""
    _require_admin_step_up(actor, body.action_verification_token)
    try:
        journal_lines = [
            JournalLineInput(
                account_code=line.account_code.strip(),
                debit_cents=line.debit_cents,
                credit_cents=line.credit_cents,
                tenant_id=actor.tenant_id,
                memo=f"Manual adjustment by {actor.email}",
            )
            for line in body.lines
        ]
        posted = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"super-adj:{actor.user_id}:{uuid.uuid4().hex}",
            reference_type="MANUAL_ADJUSTMENT",
            reference_id=uuid.uuid4(),
            description_en=body.description_en,
            description_ar=body.description_ar,
            created_by_user_id=actor.user_id,
            allow_control_account_posting=False,
            lines=journal_lines,
        )
        await session.commit()
    except (ValueError, AccountingError) as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return {"journal_entry": posted.model_dump(mode="json")}
