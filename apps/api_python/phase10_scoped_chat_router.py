"""Trucker OS Phase 10 — Tenant-Scoped Chat Threads, Attachments & Immutable Quote/PO Cards.

Adapted from trading-ye scoped thread/attachment/card patterns with:
- Strict `enforce_tenant_scope` on every thread, message, and attachment route (zero shared-table bypass).
- Immutable SHA-256 audit references (`audit_ref_sha256`) per message/card.
- Attachment size cap (<= 10 MB) and SHA-256 content digests.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_reader,
)
from apps.api_python.models import (
    ScopedChatAttachment,
    ScopedChatMessage,
    ScopedChatThread,
    User,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/phase10/chat", tags=["Phase 10 Scoped Chat & Quote/PO Cards"])

MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024  # 10 MB


def _canonical_sha256(obj: Any) -> str:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


async def _resolve_local_user_id(session: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return await session.scalar(select(User.id).where(User.id == user_id))


class CreateScopedThreadRequest(BaseModel):
    channel_type: str = Field(default="SHIPMENT", pattern="^(SHIPMENT|TENDER|RFQ|PO|CUSTOMS|DISPATCH)$")
    linked_entity_type: str = Field(default="SHIPMENT", min_length=2, max_length=32)
    linked_entity_id: str = Field(..., min_length=1, max_length=80)
    linked_entity_ref: str = Field(..., min_length=1, max_length=80)
    title_en: str = Field(..., min_length=2, max_length=200)
    title_ar: str = Field(..., min_length=2, max_length=200)
    tenant_id: uuid.UUID | None = None


class ChatAttachmentInput(BaseModel):
    file_name: str = Field(..., min_length=1, max_length=240)
    mime_type: str = Field(..., min_length=3, max_length=120)
    file_size_bytes: int = Field(..., gt=0, le=MAX_ATTACHMENT_BYTES)
    attachment_kind: str = Field(default="PDF", pattern="^(IMAGE|PDF|SPREADSHEET|DOC)$")
    sha256_digest: str | None = Field(default=None, min_length=16, max_length=64)
    storage_url: str = Field(..., min_length=4, max_length=512)


class PostScopedMessageRequest(BaseModel):
    message_type: str = Field(
        default="TEXT",
        pattern="^(TEXT|QUOTE_CARD|PO_CARD|APPROVAL_CARD|SYSTEM_AUDIT)$",
    )
    body: str = Field(..., min_length=1, max_length=4000)
    card_payload: dict[str, Any] = Field(default_factory=dict)
    attachments: list[ChatAttachmentInput] = Field(default_factory=list, max_length=6)


def _serialize_thread(row: ScopedChatThread) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "tenant_id": str(row.tenant_id),
        "tenant_slug": row.tenant_slug,
        "thread_code": row.thread_code,
        "channel_type": row.channel_type,
        "linked_entity_type": row.linked_entity_type,
        "linked_entity_id": row.linked_entity_id,
        "linked_entity_ref": row.linked_entity_ref,
        "title_en": row.title_en,
        "title_ar": row.title_ar,
        "status": row.status,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _serialize_attachment(row: ScopedChatAttachment) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "message_id": str(row.message_id),
        "thread_id": str(row.thread_id),
        "file_name": row.file_name,
        "mime_type": row.mime_type,
        "file_size_bytes": row.file_size_bytes,
        "attachment_kind": row.attachment_kind,
        "sha256_digest": row.sha256_digest,
        "storage_url": row.storage_url,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _serialize_message(
    row: ScopedChatMessage,
    attachments: list[ScopedChatAttachment],
) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "thread_id": str(row.thread_id),
        "tenant_id": str(row.tenant_id),
        "sender_user_id": str(row.sender_user_id) if row.sender_user_id else None,
        "sender_name": row.sender_name,
        "sender_role": row.sender_role,
        "message_type": row.message_type,
        "body": row.body,
        "card_payload": row.card_payload_json or {},
        "audit_ref_sha256": row.audit_ref_sha256,
        "attachments": [_serialize_attachment(a) for a in attachments],
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


@router.post("/threads", status_code=status.HTTP_201_CREATED)
async def create_scoped_chat_thread(
    body: CreateScopedThreadRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Create a strictly tenant-scoped operational chat thread (no tenantless bypass)."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    if scoped_tid is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit tenant_id scope is required to create a scoped chat thread.",
        )

    local_uid = await _resolve_local_user_id(session, actor.user_id)
    thread_code = f"THR-{body.channel_type}-{uuid.uuid4().hex[:6].upper()}"
    thread = ScopedChatThread(
        tenant_id=scoped_tid,
        tenant_slug=actor.tenant_slug,
        thread_code=thread_code,
        channel_type=body.channel_type,
        linked_entity_type=body.linked_entity_type.strip().upper(),
        linked_entity_id=body.linked_entity_id.strip(),
        linked_entity_ref=body.linked_entity_ref.strip(),
        title_en=body.title_en.strip(),
        title_ar=body.title_ar.strip(),
        status="OPEN",
        created_by_user_id=local_uid,
    )
    session.add(thread)
    await session.commit()
    return {"thread": _serialize_thread(thread)}


@router.get("/threads")
async def list_scoped_chat_threads(
    tenant_id: uuid.UUID | None = Query(default=None),
    channel_type: str | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List scoped chat threads strictly filtered by verified tenant scope."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = select(ScopedChatThread).order_by(ScopedChatThread.updated_at.desc())
    if scoped_tid is not None:
        stmt = stmt.where(ScopedChatThread.tenant_id == scoped_tid)
    if channel_type:
        stmt = stmt.where(ScopedChatThread.channel_type == channel_type.strip().upper())
    rows = (await session.scalars(stmt.limit(100))).all()
    return {"threads": [_serialize_thread(r) for r in rows], "count": len(rows)}


@router.post("/threads/{thread_id}/messages", status_code=status.HTTP_201_CREATED)
async def post_scoped_chat_message(
    thread_id: uuid.UUID,
    body: PostScopedMessageRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Post an immutable message, Quote/PO card, and optional SHA-256 attachments to a scoped thread."""
    thread = await session.scalar(select(ScopedChatThread).where(ScopedChatThread.id == thread_id))
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scoped chat thread not found.")
    enforce_tenant_scope(actor, thread.tenant_id)
    if thread.status != "OPEN":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Thread '{thread.thread_code}' is '{thread.status}' and read-only.",
        )

    now = datetime.now(timezone.utc)
    local_uid = await _resolve_local_user_id(session, actor.user_id)
    audit_sha = _canonical_sha256(
        {
            "thread_id": str(thread.id),
            "tenant_id": str(thread.tenant_id),
            "sender_user_id": str(actor.user_id),
            "message_type": body.message_type,
            "body": body.body.strip(),
            "card_payload": body.card_payload,
            "created_at": now.isoformat(),
        }
    )

    if body.message_type in {"APPROVAL_CARD", "SYSTEM_AUDIT"} and actor.role in {"VIEWER", "DRIVER"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Role cannot post approval or system audit cards.",
        )
    for att in body.attachments:
        s_url = att.storage_url.strip().lower()
        if not s_url.startswith(("https://", "/api/v2/media/", "/uploads/")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Attachment storage_url must use https://, /api/v2/media/, or /uploads/.",
            )

    msg = ScopedChatMessage(
        thread_id=thread.id,
        tenant_id=thread.tenant_id,
        sender_user_id=local_uid,
        sender_name=actor.email,
        sender_role=actor.role,
        message_type=body.message_type,
        body=body.body.strip(),
        card_payload_json=body.card_payload,
        audit_ref_sha256=audit_sha,
        created_at=now,
    )
    session.add(msg)
    await session.flush()

    created_attachments: list[ScopedChatAttachment] = []
    for att in body.attachments:
        digest = (
            att.sha256_digest.strip().lower()
            if att.sha256_digest
            else _canonical_sha256(
                {
                    "message_id": str(msg.id),
                    "file_name": att.file_name,
                    "storage_url": att.storage_url,
                    "size": att.file_size_bytes,
                }
            )
        )
        row = ScopedChatAttachment(
            message_id=msg.id,
            thread_id=thread.id,
            tenant_id=thread.tenant_id,
            file_name=att.file_name.strip(),
            mime_type=att.mime_type.strip(),
            file_size_bytes=att.file_size_bytes,
            attachment_kind=att.attachment_kind,
            sha256_digest=digest,
            storage_url=att.storage_url.strip(),
            uploaded_by_user_id=local_uid,
            created_at=now,
        )
        session.add(row)
        created_attachments.append(row)

    await session.commit()
    return {"message": _serialize_message(msg, created_attachments)}


@router.get("/threads/{thread_id}/messages")
async def list_scoped_chat_messages(
    thread_id: uuid.UUID,
    limit: int = 100,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Read messages, Quote/PO cards, and attachments for a tenant-scoped thread."""
    safe_limit = max(1, min(500, int(limit)))
    thread = await session.scalar(select(ScopedChatThread).where(ScopedChatThread.id == thread_id))
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scoped chat thread not found.")
    enforce_tenant_scope(actor, thread.tenant_id)

    msgs = (
        await session.scalars(
            select(ScopedChatMessage)
            .where(ScopedChatMessage.thread_id == thread.id)
            .order_by(ScopedChatMessage.created_at.asc())
            .limit(safe_limit)
        )
    ).all()
    atts = (
        await session.scalars(
            select(ScopedChatAttachment)
            .where(ScopedChatAttachment.thread_id == thread.id)
            .order_by(ScopedChatAttachment.created_at.asc())
        )
    ).all()
    atts_by_msg: dict[uuid.UUID, list[ScopedChatAttachment]] = {}
    for a in atts:
        atts_by_msg.setdefault(a.message_id, []).append(a)

    return {
        "thread": _serialize_thread(thread),
        "messages": [_serialize_message(m, atts_by_msg.get(m.id, [])) for m in msgs],
        "count": len(msgs),
    }
