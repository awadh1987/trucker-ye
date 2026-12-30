"""Trucker OS (trucker-ye.online) — Phase 5 Accounting FastAPI Router.

Exposes strictly authenticated, tenant-scoped endpoints for:
- Multi-Company Consolidation, Group COA Mapping, Intercompany Matching & IAS 21 CTA (`/api/v2/accounting/consolidation/*`)
- Transactional Outbox, Idempotent Event Consumers, Retry Processor & Dead-Letter Queue (`/api/v2/accounting/outbox/*`)
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_poster,
    require_accounting_reader,
    require_treasury_admin,
)
from apps.api_python.consolidation_service import ConsolidationService
from apps.api_python.models import (
    AccountingOutboxEvent,
    ConsolidationGroupEntity,
    CurrencyCode,
)
from apps.api_python.outbox_accounting_service import OutboxAccountingService
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/accounting", tags=["Phase 5 Accounting: Consolidation & Transactional Outbox"])


# ==============================================================================
# Pydantic Schemas
# ==============================================================================


class CreateGroupRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name_en: str = Field(..., min_length=2, max_length=160)
    name_ar: str = Field(..., min_length=2, max_length=160)
    reporting_currency: CurrencyCode = CurrencyCode.USD


class AddGroupEntityRequest(BaseModel):
    tenant_id: uuid.UUID
    entity_name: str = Field(..., min_length=2, max_length=160)
    functional_currency: CurrencyCode = CurrencyCode.USD
    ownership_pct_bps: int = Field(default=10000, ge=1, le=10000)
    consolidation_method: str = Field(default="FULL", max_length=16)
    is_parent: bool = False


class GroupCoaMappingRequest(BaseModel):
    local_account_code: str = Field(..., min_length=2, max_length=16)
    group_account_code: str = Field(..., min_length=2, max_length=16)
    group_account_name_en: str = Field(..., min_length=2, max_length=160)
    group_account_name_ar: str = Field(..., min_length=2, max_length=160)
    eliminate_on_consolidation: bool = False


class IntercompanyTxRequest(BaseModel):
    group_id: uuid.UUID
    reference_code: str = Field(..., min_length=2, max_length=64)
    seller_tenant_id: uuid.UUID
    buyer_tenant_id: uuid.UUID
    tx_date: date
    amount_cents: int = Field(..., gt=0)
    buyer_recorded_cents: int | None = Field(default=None, ge=0)
    currency_code: CurrencyCode = CurrencyCode.USD
    description: str = Field(default="", max_length=240)
    post_mirror_journals: bool = True


class RunConsolidationRequest(BaseModel):
    period_name: str = Field(..., min_length=4, max_length=24)
    as_of_date: date
    closing_fx_ratios: dict[str, str] = Field(default_factory=dict)
    average_fx_ratios: dict[str, str] = Field(default_factory=dict)
    historical_equity_ratios: dict[str, str] = Field(default_factory=dict)


class EnqueueOutboxRequest(BaseModel):
    idempotency_key: str = Field(..., min_length=4, max_length=128)
    event_type: str = Field(..., min_length=4, max_length=48)
    aggregate_type: str = Field(..., min_length=2, max_length=48)
    aggregate_id: str = Field(..., min_length=2, max_length=64)
    payload: dict[str, Any] = Field(default_factory=dict)
    max_retries: int = Field(default=5, ge=1, le=20)


class ReplayDeadLetterRequest(BaseModel):
    payload_override: dict[str, Any] | None = None
    process_immediately: bool = True


# ==============================================================================
# 1. Multi-Company Consolidation & Intercompany Endpoints
# ==============================================================================


async def _assert_group_member_or_super(
    session: AsyncSession,
    actor: VerifiedAccountingActor,
    group_id: uuid.UUID,
) -> uuid.UUID | None:
    """Ensure non-SUPER_ADMIN callers belong to the target consolidation group."""
    scoped_tid = enforce_tenant_scope(actor, None)
    if scoped_tid is None:
        return None
    membership = await session.scalar(
        select(ConsolidationGroupEntity.id).where(
            ConsolidationGroupEntity.group_id == group_id,
            ConsolidationGroupEntity.tenant_id == scoped_tid,
            ConsolidationGroupEntity.is_active.is_(True),
        )
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Caller tenant is not a member of this consolidation group.",
        )
    return scoped_tid


@router.get("/consolidation/groups")
async def list_consolidation_groups(
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    items = await ConsolidationService.list_groups(session)
    if scoped_tid is not None:
        tid_str = str(scoped_tid)
        items = [g for g in items if any(e["tenant_id"] == tid_str for e in g.get("entities", []))]
    return {"items": items, "count": len(items)}


@router.post("/consolidation/groups", status_code=status.HTTP_201_CREATED)
async def create_consolidation_group(
    payload: CreateGroupRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, None)
    res = await ConsolidationService.create_group(
        session,
        code=payload.code,
        name_en=payload.name_en,
        name_ar=payload.name_ar,
        reporting_currency=payload.reporting_currency,
        actor_user_id=actor.user_id,
        actor_role=actor.role,
        client_ip=actor.client_ip,
    )
    if scoped_tid is not None:
        # Automatically attach non-super creator's own tenant as parent entity
        await ConsolidationService.add_entity(
            session,
            group_id=uuid.UUID(res["id"]),
            tenant_id=scoped_tid,
            entity_name=actor.tenant_slug or str(scoped_tid),
            is_parent=True,
        )
    await session.commit()
    return res


@router.post("/consolidation/groups/{group_id}/entities", status_code=status.HTTP_201_CREATED)
async def add_consolidation_entity(
    group_id: uuid.UUID,
    payload: AddGroupEntityRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = await _assert_group_member_or_super(session, actor, group_id)
    if scoped_tid is not None and payload.tenant_id != scoped_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Non-super admins cannot attach foreign tenants to a consolidation group.",
        )
    try:
        res = await ConsolidationService.add_entity(
            session,
            group_id=group_id,
            tenant_id=payload.tenant_id,
            entity_name=payload.entity_name,
            functional_currency=payload.functional_currency,
            ownership_pct_bps=payload.ownership_pct_bps,
            consolidation_method=payload.consolidation_method,
            is_parent=payload.is_parent,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/consolidation/groups/{group_id}/coa-mappings", status_code=status.HTTP_201_CREATED)
async def upsert_group_coa_mapping(
    group_id: uuid.UUID,
    payload: GroupCoaMappingRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    await _assert_group_member_or_super(session, actor, group_id)
    res = await ConsolidationService.upsert_coa_mapping(
        session,
        group_id=group_id,
        local_account_code=payload.local_account_code,
        group_account_code=payload.group_account_code,
        group_account_name_en=payload.group_account_name_en,
        group_account_name_ar=payload.group_account_name_ar,
        eliminate_on_consolidation=payload.eliminate_on_consolidation,
    )
    await session.commit()
    return res


@router.post("/consolidation/intercompany", status_code=status.HTTP_201_CREATED)
async def create_intercompany_tx(
    payload: IntercompanyTxRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = await _assert_group_member_or_super(session, actor, payload.group_id)
    if scoped_tid is not None and scoped_tid not in {payload.seller_tenant_id, payload.buyer_tenant_id}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Caller tenant must be seller or buyer of the intercompany transaction.",
        )
    try:
        res = await ConsolidationService.create_intercompany_transaction(
            session,
            group_id=payload.group_id,
            reference_code=payload.reference_code,
            seller_tenant_id=payload.seller_tenant_id,
            buyer_tenant_id=payload.buyer_tenant_id,
            tx_date=payload.tx_date,
            amount_cents=payload.amount_cents,
            buyer_recorded_cents=payload.buyer_recorded_cents,
            currency_code=payload.currency_code,
            description=payload.description,
            post_mirror_journals=payload.post_mirror_journals,
            actor_user_id=actor.user_id,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/consolidation/intercompany/auto-match")
async def auto_match_intercompany(
    group_id: uuid.UUID = Query(...),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    await _assert_group_member_or_super(session, actor, group_id)
    res = await ConsolidationService.auto_match_intercompany(session, group_id=group_id)
    await session.commit()
    return res


@router.post("/consolidation/groups/{group_id}/run", status_code=status.HTTP_201_CREATED)
async def run_group_consolidation(
    group_id: uuid.UUID,
    payload: RunConsolidationRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    await _assert_group_member_or_super(session, actor, group_id)
    try:
        res = await ConsolidationService.run_consolidation(
            session,
            group_id=group_id,
            period_name=payload.period_name,
            as_of_date=payload.as_of_date,
            closing_fx_ratios=payload.closing_fx_ratios,
            average_fx_ratios=payload.average_fx_ratios,
            historical_equity_ratios=payload.historical_equity_ratios,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


# ==============================================================================
# 2. Transactional Outbox & Dead-Letter Queue (DLQ) Endpoints
# ==============================================================================


@router.get("/outbox/events")
async def list_outbox_events(
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return await OutboxAccountingService.list_events(
        session, status_filter=status_filter, tenant_id=scoped_tid, limit=limit
    )


@router.get("/outbox/dead-letter")
async def list_dead_letter_events(
    limit: int = Query(default=50, ge=1, le=200),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return await OutboxAccountingService.list_events(
        session, status_filter="DEAD_LETTER", tenant_id=scoped_tid, limit=limit
    )


@router.post("/outbox/events", status_code=status.HTTP_201_CREATED)
async def enqueue_outbox_event(
    payload: EnqueueOutboxRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await OutboxAccountingService.enqueue_event(
            session,
            idempotency_key=payload.idempotency_key,
            event_type=payload.event_type,
            aggregate_type=payload.aggregate_type,
            aggregate_id=payload.aggregate_id,
            payload=payload.payload,
            tenant_id=scoped_tid,
            max_retries=payload.max_retries,
        )
        await session.commit()
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/outbox/process")
async def process_outbox_batch(
    batch_size: int = Query(default=50, ge=1, le=200),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    res = await OutboxAccountingService.process_pending_batch(
        session, batch_size=batch_size, tenant_id=scoped_tid, actor_user_id=actor.user_id
    )
    await session.commit()
    return res


@router.post("/outbox/{event_id}/replay")
async def replay_dead_letter_event(
    event_id: uuid.UUID,
    payload: ReplayDeadLetterRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    if not actor.is_super_admin:
        ev = await session.scalar(select(AccountingOutboxEvent).where(AccountingOutboxEvent.id == event_id))
        if ev is not None and (ev.tenant_id is None or ev.tenant_id != scoped_tid):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: Cross-tenant or global outbox DLQ replay blocked.",
            )
    try:
        res = await OutboxAccountingService.replay_dead_letter(
            session,
            event_id=event_id,
            payload_override=payload.payload_override,
            process_immediately=payload.process_immediately,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
