"""Trucker OS Phase 8 Global Upgrade Router.

Enforces all 4 invariants from docs/architecture/TRUCKER_OS_GLOBAL_UPGRADE.md:
1. Two-person Maker-Checker approval for AI-proposed journals, escrow releases, and tender awards.
2. Tenant-scoped KMS/DEK envelope encryption (`enc:dek:v1:...`) and strict `enforce_tenant_scope`.
3. Sealed UNGM tender bid custody (encrypted & hidden until `bid_opening_at`) + auditable Q&A broadcasts.
4. Short-lived ephemeral tokens for Gemini Live/Voice sessions + immutable tool-call provenance logs.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    get_verified_jwt_secret,
    require_accounting_poster,
    require_accounting_reader,
    require_treasury_admin,
)
from apps.api_python.ai_logistics_solver import (
    SolverRequest,
    SolverResponse,
    solve_logistics_problem,
)
from apps.api_python.phase11_ai_copilot_router import (
    build_ai_disclosure,
    get_configured_gemini_models,
)
from apps.api_python.phase12_router import (
    _enforce_tender_category_scope,
    _resolve_actor_canonical_tenant_type,
)
from apps.api_python.models import (
    AiToolProvenanceLog,
    AiVoiceSession,
    MakerCheckerApproval,
    TenderBidDbRecord,
    TenderDbRecord,
    TenderQaBroadcast,
    Tenant,
    TenantDbConfig,
    User,
)
from apps.api_python.tenant_db import (
    decrypt_with_tenant_dek,
    encrypt_with_tenant_dek,
    generate_tenant_dek_envelope,
    get_tenant_async_session,
)

router = APIRouter(tags=["Phase 8 Global Upgrade: Sovereign, Sealed Tenders & AI Governance"])

SENSITIVE_ARG_KEYS = ("secret", "token", "password", "passwd", "dsn", "api_key", "private_key")


def _canonical_sha256(obj: Any) -> str:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _redact_sensitive_args(payload: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in payload.items():
        if any(s in k.lower() for s in SENSITIVE_ARG_KEYS):
            out[k] = "***REDACTED***"
        elif isinstance(v, dict):
            out[k] = _redact_sensitive_args(v)
        else:
            out[k] = v
    return out


async def _ensure_tenant_dek(
    session: AsyncSession,
    tenant_slug: str,
) -> str:
    slug = (tenant_slug or "platform").strip().lower()
    cfg = await session.scalar(
        select(TenantDbConfig).where(func.lower(TenantDbConfig.tenant_slug) == slug)
    )
    if cfg and cfg.wrapped_dek_enc:
        return cfg.wrapped_dek_enc
    key_ref, wrapped = generate_tenant_dek_envelope(slug)
    if cfg is not None:
        cfg.kms_key_ref = cfg.kms_key_ref or key_ref
        cfg.wrapped_dek_enc = wrapped
        await session.flush()
    else:
        cfg = TenantDbConfig(
            tenant_slug=slug,
            isolation_mode="ISOLATED_LOCAL_DB",
            db_engine="postgresql",
            kms_key_ref=key_ref,
            wrapped_dek_enc=wrapped,
            home_config_json="{}",
        )
        session.add(cfg)
        await session.flush()
    return wrapped


# ==============================================================================
# 1. Two-Person Maker-Checker Approvals (AI & Sensitive Operations)
# ==============================================================================


class CreateMakerCheckerProposalRequest(BaseModel):
    action_type: str = Field(..., pattern="^(JOURNAL_POST|ESCROW_RELEASE|TENDER_AWARD)$")
    resource_type: str = Field(..., min_length=2, max_length=40)
    resource_id: str = Field(..., min_length=1, max_length=80)
    initiated_by_ai: bool = False
    ai_agent_name: str | None = Field(default=None, max_length=40)
    payload: dict[str, Any] = Field(default_factory=dict)
    maker_note: str | None = Field(default=None, max_length=320)
    tenant_id: uuid.UUID | None = None
    session_id: uuid.UUID | None = None


class DecideMakerCheckerProposalRequest(BaseModel):
    decision: str = Field(..., pattern="^(APPROVED|REJECTED)$")
    checker_note: str | None = Field(default=None, max_length=320)


def _serialize_proposal(row: MakerCheckerApproval) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "tenant_id": str(row.tenant_id) if row.tenant_id else None,
        "tenant_slug": row.tenant_slug,
        "action_type": row.action_type,
        "resource_type": row.resource_type,
        "resource_id": row.resource_id,
        "initiated_by_ai": bool(row.initiated_by_ai),
        "ai_agent_name": row.ai_agent_name,
        "maker_user_id": str(row.maker_user_id),
        "checker_user_id": str(row.checker_user_id) if row.checker_user_id else None,
        "status": row.status,
        "payload": row.payload_json or {},
        "payload_sha256": row.payload_sha256,
        "maker_note": row.maker_note,
        "checker_note": row.checker_note,
        "decided_at": row.decided_at.isoformat() if row.decided_at else None,
        "executed_at": row.executed_at.isoformat() if row.executed_at else None,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


@router.post("/api/v2/accounting/maker-checker/proposals", status_code=status.HTTP_201_CREATED)
async def create_maker_checker_proposal(
    body: CreateMakerCheckerProposalRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Queue a sensitive action (journal post, escrow release, or tender award) for independent Checker approval."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    redacted_payload = _redact_sensitive_args(body.payload)
    payload_hash = _canonical_sha256(redacted_payload)

    proposal = MakerCheckerApproval(
        tenant_id=scoped_tid,
        tenant_slug=actor.tenant_slug,
        action_type=body.action_type,
        resource_type=body.resource_type.strip().upper(),
        resource_id=body.resource_id.strip(),
        initiated_by_ai=body.initiated_by_ai,
        ai_agent_name=body.ai_agent_name.strip().upper() if body.ai_agent_name else None,
        maker_user_id=actor.user_id,
        status="PENDING_CHECKER",
        payload_json=redacted_payload,
        payload_sha256=payload_hash,
        maker_note=body.maker_note,
    )
    session.add(proposal)
    await session.flush()

    if body.initiated_by_ai:
        session.add(
            AiToolProvenanceLog(
                session_id=body.session_id,
                tenant_id=scoped_tid,
                tenant_slug=actor.tenant_slug,
                actor_user_id=actor.user_id,
                agent_name=(body.ai_agent_name or "CONCIERGE").strip().upper(),
                tool_name=f"propose_{body.action_type.lower()}",
                args_sha256=payload_hash,
                redacted_args_json=redacted_payload,
                approval_id=proposal.id,
                outcome_status="PENDING_APPROVAL",
            )
        )

    await session.commit()
    return {"proposal": _serialize_proposal(proposal)}


@router.get("/api/v2/accounting/maker-checker/proposals")
async def list_maker_checker_proposals(
    status_filter: str | None = Query(default=None, alias="status"),
    action_type: str | None = Query(default=None),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List Maker-Checker proposals strictly scoped to the verified actor's tenant."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = select(MakerCheckerApproval).order_by(MakerCheckerApproval.created_at.desc())
    if scoped_tid is not None:
        stmt = stmt.where(MakerCheckerApproval.tenant_id == scoped_tid)
    if status_filter:
        stmt = stmt.where(MakerCheckerApproval.status == status_filter.strip().upper())
    if action_type:
        stmt = stmt.where(MakerCheckerApproval.action_type == action_type.strip().upper())
    rows = (await session.scalars(stmt.limit(100))).all()
    return {"proposals": [_serialize_proposal(r) for r in rows], "count": len(rows)}


@router.post("/api/v2/accounting/maker-checker/proposals/{proposal_id}/decide")
async def decide_maker_checker_proposal(
    proposal_id: uuid.UUID,
    body: DecideMakerCheckerProposalRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Approve or reject a pending Maker-Checker proposal with strict two-person Separation of Duties."""
    proposal = await session.scalar(
        select(MakerCheckerApproval).where(MakerCheckerApproval.id == proposal_id)
    )
    if proposal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval proposal not found.")

    enforce_tenant_scope(actor, proposal.tenant_id)

    if proposal.status != "PENDING_CHECKER":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Proposal is already in terminal or decided state '{proposal.status}'.",
        )
    if proposal.maker_user_id == actor.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Separation of Duties violation: maker cannot approve or reject their own proposal.",
        )

    now = datetime.now(timezone.utc)
    proposal.checker_user_id = actor.user_id
    proposal.status = body.decision
    proposal.checker_note = body.checker_note
    proposal.decided_at = now
    await session.commit()
    return {"proposal": _serialize_proposal(proposal)}


# ==============================================================================
# 2. Sealed UNGM Tender Bid Custody & Auditable Q&A Broadcasts
# ==============================================================================


class SealedBidSubmitRequest(BaseModel):
    bid_id: str | None = Field(default=None, max_length=64)
    bidder_tenant_slug: str = Field(..., min_length=2, max_length=80)
    bidder_name: str = Field(..., min_length=2, max_length=180)
    unit_rate_cents: int = Field(..., gt=0)
    total_bid_cents: int = Field(..., gt=0)
    currency: str = Field(default="USD", max_length=16)
    offered_trucks_count: int = Field(default=5, ge=1)
    proposal_notes: str = Field(default="", max_length=2000)
    tenant_id: uuid.UUID | None = None


class TenderQaCreateRequest(BaseModel):
    question_text: str = Field(..., min_length=5, max_length=2000)
    answer_text: str | None = Field(default=None, max_length=4000)
    is_anonymized: bool = True
    broadcast_now: bool = False
    tenant_id: uuid.UUID | None = None


@router.post("/api/v2/phase8/tenders/{tender_id}/sealed-bids", status_code=status.HTTP_201_CREATED)
async def submit_sealed_tender_bid(
    tender_id: str,
    body: SealedBidSubmitRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Encrypt and store a sealed tender bid using the issuing tenant's DEK envelope."""
    enforce_tenant_scope(actor, body.tenant_id)
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    _enforce_tender_category_scope(
        actor_canonical_type,
        tender_issuer_type=tender.issuer_type,
    )
    if not tender.is_sealed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tender is not configured for sealed-bid custody.",
        )

    wrapped_dek = await _ensure_tenant_dek(session, tender.tenant_slug or actor.tenant_slug)
    secret_payload = {
        "unit_rate_cents": body.unit_rate_cents,
        "total_bid_cents": body.total_bid_cents,
        "proposal_notes": body.proposal_notes,
        "currency": body.currency,
    }
    payload_json = json.dumps(secret_payload, sort_keys=True, separators=(",", ":"))
    payload_sha256 = hashlib.sha256(payload_json.encode("utf-8")).hexdigest()
    sealed_enc = encrypt_with_tenant_dek(payload_json, wrapped_dek)

    bid = TenderBidDbRecord(
        id=body.bid_id or f"tbid-{uuid.uuid4().hex[:10]}",
        tender_id=tender.id,
        tenant_slug=tender.tenant_slug,
        bidder_tenant_id=str(actor.tenant_id) if actor.tenant_id else None,
        bidder_tenant_slug=body.bidder_tenant_slug.strip().lower(),
        bidder_name=body.bidder_name.strip(),
        bidder_user_id=str(actor.user_id),
        unit_rate_cents=0,
        total_bid_cents=0,
        currency=body.currency,
        offered_trucks_count=body.offered_trucks_count,
        proposal_notes="[SEALED UNTIL BID OPENING]",
        status="SUBMITTED",
        sealed_payload_enc=sealed_enc,
        sealed_sha256=payload_sha256,
    )
    session.add(bid)
    await session.commit()
    return {
        "bid_id": bid.id,
        "tender_id": tender.id,
        "sealed": True,
        "sealed_sha256": payload_sha256,
        "bid_opening_at": tender.bid_opening_at.isoformat() if tender.bid_opening_at else None,
    }


@router.post("/api/v2/phase8/tenders/{tender_id}/unseal")
async def unseal_tender_bids(
    tender_id: str,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Unseal encrypted tender bids strictly on or after `bid_opening_at`."""
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    if tender.tenant_id:
        try:
            enforce_tenant_scope(actor, uuid.UUID(tender.tenant_id))
        except ValueError:
            pass
    actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    _enforce_tender_category_scope(
        actor_canonical_type,
        tender_issuer_type=tender.issuer_type,
    )

    now = datetime.now(timezone.utc)
    if tender.bid_opening_at is not None:
        opening_at = (
            tender.bid_opening_at.replace(tzinfo=timezone.utc)
            if tender.bid_opening_at.tzinfo is None
            else tender.bid_opening_at
        )
        if now < opening_at:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Sealed bids cannot be unsealed before bid_opening_at ({opening_at.isoformat()}).",
            )

    wrapped_dek = await _ensure_tenant_dek(session, tender.tenant_slug or actor.tenant_slug)
    bids = (
        await session.scalars(
            select(TenderBidDbRecord).where(TenderBidDbRecord.tender_id == tender.id)
        )
    ).all()

    unsealed_count = 0
    for bid in bids:
        if not bid.sealed_payload_enc or bid.unsealed_at is not None:
            continue
        plain_str = decrypt_with_tenant_dek(bid.sealed_payload_enc, wrapped_dek)
        if not plain_str:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to decrypt sealed payload for bid {bid.id}.",
            )
        if bid.sealed_sha256 and hashlib.sha256(plain_str.encode("utf-8")).hexdigest() != bid.sealed_sha256:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Integrity hash mismatch on sealed bid {bid.id}.",
            )
        decoded = json.loads(plain_str)
        bid.unit_rate_cents = int(decoded["unit_rate_cents"])
        bid.total_bid_cents = int(decoded["total_bid_cents"])
        bid.proposal_notes = str(decoded.get("proposal_notes") or "")
        bid.unsealed_at = now
        bid.unsealed_by_user_id = actor.user_id
        unsealed_count += 1

    tender.unsealing_audit_json = {
        "unsealed_at": now.isoformat(),
        "unsealed_by_user_id": str(actor.user_id),
        "unsealed_by_email": actor.email,
        "unsealed_bids_count": unsealed_count,
    }
    await session.commit()
    return {
        "tender_id": tender.id,
        "unsealed_bids_count": unsealed_count,
        "unsealing_audit": tender.unsealing_audit_json,
    }


@router.post("/api/v2/phase8/tenders/{tender_id}/qa", status_code=status.HTTP_201_CREATED)
async def create_tender_qa_broadcast(
    tender_id: str,
    body: TenderQaCreateRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Record an auditable UNGM tender Q&A question/broadcast."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    actor_canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    _enforce_tender_category_scope(
        actor_canonical_type,
        tender_issuer_type=tender.issuer_type,
    )

    existing_count = (
        await session.scalar(
            select(func.count(TenderQaBroadcast.id)).where(TenderQaBroadcast.tender_id == tender.id)
        )
    ) or 0
    now = datetime.now(timezone.utc)
    qa = TenderQaBroadcast(
        tender_id=tender.id,
        tenant_id=scoped_tid,
        tenant_slug=tender.tenant_slug or actor.tenant_slug,
        question_number=int(existing_count) + 1,
        asked_by_user_id=actor.user_id,
        question_text=body.question_text.strip(),
        answer_text=body.answer_text.strip() if body.answer_text else None,
        answered_by_user_id=actor.user_id if body.answer_text else None,
        is_anonymized=body.is_anonymized,
        broadcast_at=now if (body.broadcast_now and body.answer_text) else None,
    )
    session.add(qa)
    await session.commit()
    return {
        "qa": {
            "id": str(qa.id),
            "tender_id": qa.tender_id,
            "question_number": qa.question_number,
            "question_text": qa.question_text,
            "answer_text": qa.answer_text,
            "is_anonymized": qa.is_anonymized,
            "broadcast_at": qa.broadcast_at.isoformat() if qa.broadcast_at else None,
        }
    }


@router.get("/api/v2/phase8/tenders/{tender_id}/qa")
async def list_tender_qa_broadcasts(
    tender_id: str,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List auditable Q&A broadcasts for a tender."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = (
        select(TenderQaBroadcast)
        .where(TenderQaBroadcast.tender_id == tender_id)
        .order_by(TenderQaBroadcast.question_number.asc())
    )
    if scoped_tid is not None:
        stmt = stmt.where(
            (TenderQaBroadcast.tenant_id == scoped_tid) | (TenderQaBroadcast.broadcast_at.is_not(None))
        )
    rows = (await session.scalars(stmt)).all()
    return {
        "items": [
            {
                "id": str(r.id),
                "tender_id": r.tender_id,
                "question_number": r.question_number,
                "question_text": r.question_text,
                "answer_text": r.answer_text,
                "is_anonymized": r.is_anonymized,
                "broadcast_at": r.broadcast_at.isoformat() if r.broadcast_at else None,
            }
            for r in rows
        ],
        "count": len(rows),
    }


# ==============================================================================
# 3. Gemini Live / Voice Ephemeral Tokens & Tool-Call Provenance
# ==============================================================================


class IssueVoiceEphemeralTokenRequest(BaseModel):
    mode: str = Field(default="live", pattern="^(live|duplex)$")
    locale: str = Field(default="ar-YE", pattern="^(ar|ar-YE|en)$")
    dialect_glossary: str = Field(default="trucker-ye-logistics-v1", max_length=80)
    model_name: str = Field(default="gemini-2.5-flash-native-audio", max_length=80)
    ttl_seconds: int = Field(default=180, ge=30, le=300)
    tenant_id: uuid.UUID | None = None


class LogAiToolProvenanceRequest(BaseModel):
    session_id: uuid.UUID | None = None
    agent_name: str = Field(..., min_length=2, max_length=40)
    tool_name: str = Field(..., min_length=2, max_length=80)
    args: dict[str, Any] = Field(default_factory=dict)
    approval_id: uuid.UUID | None = None
    outcome_status: str = Field(
        default="LOGGED",
        pattern="^(LOGGED|PENDING_APPROVAL|EXECUTED|BLOCKED|FAILED)$",
    )
    tenant_id: uuid.UUID | None = None


async def _resolve_local_user_id(
    session: AsyncSession, user_id: uuid.UUID
) -> uuid.UUID | None:
    """Return user_id if present in the active tenant DB's users table, else None for cross-DB SUPER_ADMIN."""
    return await session.scalar(select(User.id).where(User.id == user_id))


async def _resolve_local_tenant_id(
    session: AsyncSession, tenant_id: uuid.UUID | None
) -> uuid.UUID | None:
    """Return tenant_id if present in the active DB's tenants table, else None."""
    if tenant_id is None:
        return None
    return await session.scalar(select(Tenant.id).where(Tenant.id == tenant_id))


async def _mint_voice_ephemeral_session(
    body: IssueVoiceEphemeralTokenRequest,
    actor: VerifiedAccountingActor,
    session: AsyncSession,
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    local_tid = await _resolve_local_tenant_id(session, scoped_tid)
    local_uid = await _resolve_local_user_id(session, actor.user_id)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(seconds=body.ttl_seconds)
    token_id = f"eph_{uuid.uuid4().hex[:16]}"
    nonce = secrets.token_hex(16)
    secret = get_verified_jwt_secret().encode("utf-8")
    sig = hmac.new(
        secret,
        f"{token_id}:{actor.user_id}:{int(expires_at.timestamp())}:{nonce}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    ephemeral_token = f"{token_id}.{int(expires_at.timestamp())}.{sig}"
    token_hash = hashlib.sha256(ephemeral_token.encode("utf-8")).hexdigest()
    resolved_model = (
        body.model_name
        if body.model_name != "gemini-2.5-flash-native-audio"
        else get_configured_gemini_models()["live_audio"]
    )

    voice_sess = AiVoiceSession(
        tenant_id=local_tid,
        tenant_slug=actor.tenant_slug,
        user_id=local_uid,
        provider="GEMINI_LIVE",
        model_name=resolved_model,
        ephemeral_token_id=token_id,
        ephemeral_token_hash=token_hash,
        locale=body.locale,
        status="ACTIVE",
        expires_at=expires_at,
    )
    session.add(voice_sess)
    await session.flush()
    session.add(
        AiToolProvenanceLog(
            session_id=voice_sess.id,
            tenant_id=local_tid,
            tenant_slug=actor.tenant_slug,
            actor_user_id=local_uid,
            agent_name="GEMINI_LIVE",
            tool_name="mint_ephemeral_voice_session",
            args_sha256=_canonical_sha256(
                {
                    "mode": body.mode,
                    "locale": body.locale,
                    "dialect_glossary": body.dialect_glossary,
                    "model_name": resolved_model,
                }
            ),
            redacted_args_json={
                "mode": body.mode,
                "locale": body.locale,
                "dialect_glossary": body.dialect_glossary,
                "model_name": resolved_model,
            },
            outcome_status="EXECUTED",
        )
    )
    await session.commit()
    return {
        "session_id": str(voice_sess.id),
        "mode": body.mode,
        "dialect_glossary": body.dialect_glossary,
        "ephemeral_token_id": token_id,
        "ephemeral_token": ephemeral_token,
        "model_name": voice_sess.model_name,
        "locale": voice_sess.locale,
        "ttl_seconds": body.ttl_seconds,
        "expires_at": expires_at.isoformat(),
        "ai_disclosure": build_ai_disclosure(voice_sess.model_name, "AUDIO"),
    }


@router.post("/api/v2/ai/voice-session", status_code=status.HTTP_200_OK)
async def create_voice_session_alias(
    body: IssueVoiceEphemeralTokenRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Canonical Next.js bridge endpoint for short-lived Gemini Live/Voice ephemeral sessions."""
    return await _mint_voice_ephemeral_session(body, actor, session)


@router.post("/api/v2/phase8/ai/voice-sessions/ephemeral-token", status_code=status.HTTP_201_CREATED)
async def issue_voice_ephemeral_token(
    body: IssueVoiceEphemeralTokenRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Mint a short-lived ephemeral token (<=300s) for Gemini Live/Voice sessions without exposing GEMINI_API_KEY."""
    return await _mint_voice_ephemeral_session(body, actor, session)


@router.post("/api/v2/phase8/ai/logistics-solver", response_model=SolverResponse)
async def run_ai_logistics_solver(
    body: SolverRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> SolverResponse:
    """Run Maker-Checker-gated multimodal & sovereign logistics solver with provenance logging."""
    req_tid: uuid.UUID | None = None
    try:
        req_tid = uuid.UUID(body.tenant_id)
    except ValueError:
        req_tid = actor.tenant_id
    scoped_tid = enforce_tenant_scope(actor, req_tid)
    local_tid = await _resolve_local_tenant_id(session, scoped_tid)
    local_uid = await _resolve_local_user_id(session, actor.user_id)
    result = solve_logistics_problem(body)
    redacted_args = _redact_sensitive_args(
        {
            "role": body.role,
            "locale": body.locale,
            "context_refs": body.context_refs,
            "constraint_violations": result.constraint_violations,
        }
    )

    approval_id: uuid.UUID | None = None
    outcome = "LOGGED"
    if body.create_maker_checker_draft and result.proposed_actions:
        mc_action_type = (
            "ESCROW_RELEASE"
            if "ESCROW_1010_DIRECT_MUTATION_BLOCKED" in result.constraint_violations
            else "JOURNAL_POST"
        )
        draft_payload = {
            "proposed_actions": [a.model_dump() for a in result.proposed_actions],
            "constraint_violations": result.constraint_violations,
        }
        proposal = MakerCheckerApproval(
            tenant_id=local_tid,
            tenant_slug=actor.tenant_slug,
            action_type=mc_action_type,
            resource_type="SOLVER_PROPOSAL",
            resource_id=f"slv-{uuid.uuid4().hex[:10]}",
            initiated_by_ai=True,
            ai_agent_name="LOGISTICS_SOLVER",
            maker_user_id=actor.user_id,
            status="PENDING_CHECKER",
            payload_json=draft_payload,
            payload_sha256=_canonical_sha256(draft_payload),
            maker_note=result.summary[:320],
        )
        session.add(proposal)
        await session.flush()
        approval_id = proposal.id
        result.maker_checker_approval_id = str(proposal.id)
        outcome = "PENDING_APPROVAL"

    session.add(
        AiToolProvenanceLog(
            tenant_id=local_tid,
            tenant_slug=actor.tenant_slug,
            actor_user_id=local_uid,
            agent_name="LOGISTICS_SOLVER",
            tool_name="solve_logistics_problem",
            args_sha256=_canonical_sha256(redacted_args),
            redacted_args_json=redacted_args,
            approval_id=approval_id,
            outcome_status=outcome,
        )
    )
    await session.commit()
    return result


@router.post("/api/v2/phase8/ai/tool-provenance", status_code=status.HTTP_201_CREATED)
async def log_ai_tool_provenance(
    body: LogAiToolProvenanceRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Persist an immutable, redacted tool-call provenance record."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    redacted = _redact_sensitive_args(body.args)
    args_hash = _canonical_sha256(redacted)
    row = AiToolProvenanceLog(
        session_id=body.session_id,
        tenant_id=scoped_tid,
        tenant_slug=actor.tenant_slug,
        actor_user_id=actor.user_id,
        agent_name=body.agent_name.strip().upper(),
        tool_name=body.tool_name.strip(),
        args_sha256=args_hash,
        redacted_args_json=redacted,
        approval_id=body.approval_id,
        outcome_status=body.outcome_status,
    )
    session.add(row)
    await session.commit()
    return {
        "id": str(row.id),
        "agent_name": row.agent_name,
        "tool_name": row.tool_name,
        "args_sha256": row.args_sha256,
        "redacted_args": row.redacted_args_json,
        "outcome_status": row.outcome_status,
    }


@router.get("/api/v2/phase8/ai/tool-provenance")
async def list_ai_tool_provenance(
    tenant_id: uuid.UUID | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List tenant-scoped AI tool-call provenance logs."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = select(AiToolProvenanceLog).order_by(AiToolProvenanceLog.created_at.desc())
    if scoped_tid is not None:
        stmt = stmt.where(AiToolProvenanceLog.tenant_id == scoped_tid)
    rows = (await session.scalars(stmt.limit(limit))).all()
    return {
        "items": [
            {
                "id": str(r.id),
                "session_id": str(r.session_id) if r.session_id else None,
                "agent_name": r.agent_name,
                "tool_name": r.tool_name,
                "args_sha256": r.args_sha256,
                "redacted_args": r.redacted_args_json,
                "approval_id": str(r.approval_id) if r.approval_id else None,
                "outcome_status": r.outcome_status,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
        "count": len(rows),
    }
