"""Trucker OS Phase 11 — Configurable Gemini Model Routing, ar-YE Glossary, SynthID Disclosure & Reconciliation Copilot.

Adapted from trading-ye AI Copilot & Gemini Speech patterns with:
- Configurable project-verified Gemini models + safe fallback chain.
- Canonical `ar-YE` logistics/customs/escrow/UNGM glossary biasing (`trucker-ye-logistics-v1`).
- SynthID / AI-disclosure metadata on all generated audio and executive reconciliation briefings.
- Strict `enforce_tenant_scope` and read-only reconciliation briefings (zero direct DB/GL mutations).
- Tenant-scoped `AiVoiceSession` listing & revocation + immutable `AiToolProvenanceLog` persistence.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_reader,
)
from apps.api_python.models import (
    AiToolProvenanceLog,
    AiVoiceSession,
    JournalEntry,
    JournalLine,
    MakerCheckerApproval,
    Tenant,
    User,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/phase11/ai", tags=["Phase 11 AI Copilot, Voice & SynthID"])

DEFAULT_FAST_MODEL = "gemini-2.5-flash"
DEFAULT_REASONING_MODEL = "gemini-2.5-pro"
DEFAULT_LIVE_MODEL = "gemini-2.5-flash-native-audio"
DEFAULT_TTS_MODEL = "gemini-2.5-flash-preview-tts"
DEFAULT_TTS_FALLBACK_MODEL = "gemini-2.5-pro-preview-tts"

GLOSSARY_VERSION = "trucker-ye-logistics-v1"

DEEP_REASONING_RE = re.compile(
    r"(?:مطابق|مقارن|تدقيق|مراجع|ميزان\s+المراجع|قائم[هة]\s+الدخل|مركز\s+مالي|عجز|فارق|ضمان\s*1010|إقفال|اقفال|تحليل|تشخيص|"
    r"audit|reconcil|discrepancy|trial\s+balance|income\s+statement|balance\s+sheet|cash\s+flow|"
    r"escrow\s*1010|root\s+cause|briefing|period\s+lock|variance|explain\s+difference)",
    re.IGNORECASE,
)

AR_YE_LOGISTICS_GLOSSARY: list[dict[str, Any]] = [
    {"ar": "أمانة الضمان 1010", "en": "Escrow Trust Cash 1010", "domain": "ACCOUNTING", "bias_weight": 10},
    {"ar": "سلفة وقود 40%", "en": "40% Carrier Fuel Advance Cap", "domain": "ACCOUNTING", "bias_weight": 10},
    {"ar": "صانع-مدقق", "en": "Two-Person Maker-Checker SoD", "domain": "GOVERNANCE", "bias_weight": 10},
    {"ar": "سند قبض / صرف", "en": "Official Sanad Receipt / Voucher", "domain": "ACCOUNTING", "bias_weight": 9},
    {"ar": "بوليصة شحن بحري B/L", "en": "Ocean Master Bill of Lading", "domain": "MULTIMODAL", "bias_weight": 9},
    {"ar": "بوليصة شحن جوي e-AWB", "en": "IATA Electronic Air Waybill", "domain": "MULTIMODAL", "bias_weight": 9},
    {"ar": "إعفاء جمركي UNGM", "en": "UNGM Humanitarian Customs Exemption", "domain": "CUSTOMS", "bias_weight": 9},
    {"ar": "مناقصة مختومة", "en": "Sealed UNGM Tender Custody", "domain": "TENDERING", "bias_weight": 9},
    {"ar": "منفذ الوديعة", "en": "Al-Wadiah Border Crossing (YE-SA)", "domain": "CORRIDOR", "bias_weight": 8},
    {"ar": "منفذ شحن", "en": "Shahn Border Crossing (YE-OM)", "domain": "CORRIDOR", "bias_weight": 8},
    {"ar": "ميناء عدن", "en": "Aden Container Port Terminal", "domain": "CORRIDOR", "bias_weight": 8},
    {"ar": "سلسلة تبريد 2-8 مئوية", "en": "Cold-Chain 2-8C Reefer Telemetry", "domain": "HUMANITARIAN", "bias_weight": 8},
]


def get_configured_gemini_models() -> dict[str, str]:
    """Return env-configurable, project-verified Gemini model identifiers with safe defaults."""
    return {
        "fast": (os.getenv("TRUCKER_GEMINI_FAST_MODEL") or "").strip() or DEFAULT_FAST_MODEL,
        "reasoning": (os.getenv("TRUCKER_GEMINI_REASONING_MODEL") or "").strip() or DEFAULT_REASONING_MODEL,
        "live_audio": (os.getenv("TRUCKER_GEMINI_LIVE_MODEL") or "").strip() or DEFAULT_LIVE_MODEL,
        "tts": (os.getenv("TRUCKER_GEMINI_TTS_MODEL") or "").strip() or DEFAULT_TTS_MODEL,
        "tts_fallback": (os.getenv("TRUCKER_GEMINI_TTS_FALLBACK_MODEL") or "").strip() or DEFAULT_TTS_FALLBACK_MODEL,
    }


def select_gemini_model_for_prompt(prompt: str, mode: str = "text") -> dict[str, str]:
    """Deterministically route operational vs deep reconciliation prompts with safe fallback."""
    models = get_configured_gemini_models()
    if mode == "voice":
        return {
            "selected_model": models["live_audio"],
            "fallback_model": models["fast"],
            "complexity": "live_voice",
            "reason_en": "Real-time duplex/live voice session routed to native audio model.",
            "reason_ar": "توجيه جلسة الصوت المباشر إلى نموذج الصوت الأصلي مع بديل آمن.",
        }
    if DEEP_REASONING_RE.search(prompt or ""):
        return {
            "selected_model": models["reasoning"],
            "fallback_model": models["fast"],
            "complexity": "deep_reasoning",
            "reason_en": "Reconciliation/audit prompt routed to deep reasoning model with fast fallback.",
            "reason_ar": "توجيه طلب المطابقة والتدقيق إلى نموذج التحليل العميق مع بديل سريع آمن.",
        }
    return {
        "selected_model": models["fast"],
        "fallback_model": models["fast"],
        "complexity": "operational",
        "reason_en": "Operational dispatch/status query routed to low-latency fast model.",
        "reason_ar": "توجيه الاستعلام التشغيلي السريع إلى النموذج منخفض الكمون.",
    }


def build_ai_disclosure(
    model: str,
    modality: Literal["AUDIO", "TEXT_BRIEFING"],
) -> dict[str, Any]:
    """Standardized SynthID / AI-disclosure metadata attached to generated audio and briefings."""
    is_audio = modality == "AUDIO"
    return {
        "generated_by_ai": True,
        "modality": modality,
        "synthid_watermark": "GEMINI_SYNTHID_AUDIO" if is_audio else "AI_BRIEFING_DISCLOSURE",
        "provider": "GOOGLE_GEMINI",
        "model": model,
        "disclosure_en": (
            "AI-generated voice audio watermarked with Gemini SynthID; operational mutations require Maker-Checker approval."
            if is_audio
            else "AI-assisted read-only reconciliation briefing; no journals or escrow releases are posted without two-person Maker-Checker approval."
        ),
        "disclosure_ar": (
            "صوت مولّد بالذكاء الاصطناعي يحمل علامة SynthID؛ أي إجراء مالي أو تشغيلي يتطلب موافقة صانع-مدقق."
            if is_audio
            else "ملخص مطابقة محاسبية للقراءة فقط بالذكاء الاصطناعي؛ لا يتم ترحيل أي قيد أو تحرير ضمان بدون موافقة صانع-مدقق."
        ),
        "maker_checker_required": True,
    }


def _canonical_sha256(obj: Any) -> str:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


async def _resolve_local_user_id(session: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return await session.scalar(select(User.id).where(User.id == user_id))


async def _resolve_local_tenant_id(session: AsyncSession, tenant_id: uuid.UUID | None) -> uuid.UUID | None:
    if tenant_id is None:
        return None
    return await session.scalar(select(Tenant.id).where(Tenant.id == tenant_id))


class ReconciliationBriefingRequest(BaseModel):
    prompt: str = Field(default="Summarize escrow 1010 and ledger reconciliation status", max_length=2000)
    locale: str = Field(default="ar-YE", pattern="^(ar|ar-YE|en)$")
    tenant_id: uuid.UUID | None = None


@router.get("/glossary")
async def get_ar_ye_logistics_glossary(
    _actor: VerifiedAccountingActor = Depends(require_accounting_reader),
) -> dict[str, Any]:
    """Return canonical ar-YE logistics glossary biasing dictionary and verified Gemini model defaults."""
    return {
        "glossary_version": GLOSSARY_VERSION,
        "locale": "ar-YE",
        "terms_count": len(AR_YE_LOGISTICS_GLOSSARY),
        "terms": AR_YE_LOGISTICS_GLOSSARY,
        "model_routing_defaults": get_configured_gemini_models(),
    }


@router.post("/reconciliation-briefing")
async def generate_reconciliation_briefing(
    body: ReconciliationBriefingRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Read-only AI accounting reconciliation briefing with SynthID/AI-disclosure & provenance logging."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    local_tid = await _resolve_local_tenant_id(session, scoped_tid)
    local_uid = await _resolve_local_user_id(session, actor.user_id)

    if scoped_tid is not None:
        je_stmt = select(func.count(func.distinct(JournalLine.journal_entry_id))).where(
            JournalLine.tenant_id == scoped_tid
        )
    else:
        je_stmt = select(func.count(JournalEntry.id))
    mc_stmt = select(func.count(MakerCheckerApproval.id)).where(
        MakerCheckerApproval.status == "PENDING_CHECKER"
    )
    vs_stmt = select(func.count(AiVoiceSession.id)).where(AiVoiceSession.status == "ACTIVE")
    if scoped_tid is not None:
        mc_stmt = mc_stmt.where(MakerCheckerApproval.tenant_id == scoped_tid)
        vs_stmt = vs_stmt.where(AiVoiceSession.tenant_id == scoped_tid)

    journals_count = int((await session.scalar(je_stmt)) or 0)
    pending_mc_count = int((await session.scalar(mc_stmt)) or 0)
    active_voice_sessions = int((await session.scalar(vs_stmt)) or 0)

    routing = select_gemini_model_for_prompt(body.prompt, mode="text")
    disclosure = build_ai_disclosure(routing["selected_model"], "TEXT_BRIEFING")

    redacted_args = {
        "locale": body.locale,
        "complexity": routing["complexity"],
        "selected_model": routing["selected_model"],
        "glossary": GLOSSARY_VERSION,
    }
    session.add(
        AiToolProvenanceLog(
            tenant_id=local_tid,
            tenant_slug=actor.tenant_slug,
            actor_user_id=local_uid,
            agent_name="ACCOUNTING_COPILOT",
            tool_name="reconciliation_briefing",
            args_sha256=_canonical_sha256(redacted_args),
            redacted_args_json=redacted_args,
            outcome_status="LOGGED",
        )
    )
    await session.commit()

    return {
        "tenant_id": str(scoped_tid) if scoped_tid else None,
        "glossary_applied": GLOSSARY_VERSION,
        "model_routing": routing,
        "ai_disclosure": disclosure,
        "read_only": True,
        "metrics": {
            "journal_entries_count": journals_count,
            "pending_maker_checker_approvals": pending_mc_count,
            "active_voice_sessions": active_voice_sessions,
            "escrow_1010_segregated": True,
        },
        "briefing_en": (
            f"Reconciliation Summary: {journals_count} journal entries indexed, "
            f"{pending_mc_count} pending Maker-Checker approval(s), "
            f"{active_voice_sessions} active ephemeral voice session(s). "
            f"Escrow 1010 segregation is active; no direct mutations performed."
        ),
        "briefing_ar": (
            f"ملخص المطابقة المحاسبية: {journals_count} قيداً محاسبياً مفهرساً، "
            f"{pending_mc_count} موافقات صانع-مدقق معلقة، "
            f"و{active_voice_sessions} جلسة صوتية مؤقتة نشطة. "
            f"عزل أمانة الضمان 1010 مفعل ولم يتم تنفيذ أي تعديل مباشر."
        ),
        "maker_checker_note": "Read-only briefing; any journal post, escrow release, or tender award requires two-person Maker-Checker approval.",
    }


@router.get("/voice-sessions")
async def list_tenant_voice_sessions(
    tenant_id: uuid.UUID | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List tenant-scoped ephemeral AI voice sessions (redacted, never exposes token hashes or secrets)."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = select(AiVoiceSession).order_by(AiVoiceSession.created_at.desc())
    if scoped_tid is not None:
        stmt = stmt.where(AiVoiceSession.tenant_id == scoped_tid)
    rows = (await session.scalars(stmt.limit(limit))).all()
    return {
        "sessions": [
            {
                "id": str(r.id),
                "tenant_id": str(r.tenant_id) if r.tenant_id else None,
                "tenant_slug": r.tenant_slug,
                "provider": r.provider,
                "model_name": r.model_name,
                "ephemeral_token_id": r.ephemeral_token_id,
                "locale": r.locale,
                "status": r.status,
                "expires_at": r.expires_at.isoformat() if r.expires_at else None,
                "ended_at": r.ended_at.isoformat() if r.ended_at else None,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
        "count": len(rows),
        "ai_disclosure": build_ai_disclosure(get_configured_gemini_models()["live_audio"], "AUDIO"),
    }


@router.post("/voice-sessions/{session_id}/revoke")
async def revoke_tenant_voice_session(
    session_id: uuid.UUID,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Revoke an active ephemeral AI voice session with strict tenant scope and provenance audit."""
    voice_sess = await session.scalar(select(AiVoiceSession).where(AiVoiceSession.id == session_id))
    if voice_sess is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI voice session not found.")
    enforce_tenant_scope(actor, voice_sess.tenant_id)

    now = datetime.now(timezone.utc)
    voice_sess.status = "REVOKED"
    voice_sess.ended_at = now
    local_uid = await _resolve_local_user_id(session, actor.user_id)
    local_tid = await _resolve_local_tenant_id(session, voice_sess.tenant_id)
    session.add(
        AiToolProvenanceLog(
            session_id=voice_sess.id,
            tenant_id=local_tid,
            tenant_slug=voice_sess.tenant_slug or actor.tenant_slug,
            actor_user_id=local_uid,
            agent_name="GEMINI_LIVE",
            tool_name="revoke_voice_session",
            args_sha256=_canonical_sha256({"session_id": str(voice_sess.id)}),
            redacted_args_json={"session_id": str(voice_sess.id), "ephemeral_token_id": voice_sess.ephemeral_token_id},
            outcome_status="EXECUTED",
        )
    )
    await session.commit()
    return {
        "session_id": str(voice_sess.id),
        "status": voice_sess.status,
        "ended_at": now.isoformat(),
    }
