"""Trucker OS (trucker-ye.online) — Phase 6 FastAPI Communications, Media Vault & Notifications Router.

Mirrors the production omnichannel contract:
- Per-Operation Chat Threads + Unified Attachments Vault (/api/v2/communications/threads/{operation_id})
- Magic-Byte Validated PDF/Photo/Camera Uploads with path confinement + X-Content-Type-Options: nosniff
- Outbound WhatsApp & Inbound HMAC-SHA256 Verified Meta/Twilio Webhook
- HTML-Escaped Bilingual (AR RTL + EN LTR) Transactional & Operational Email Dispatch
- Central Event-Driven Notification Engine (/api/v2/notifications)
"""

from __future__ import annotations

import hashlib
import hmac
import html
import os
import re
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field

from apps.api_python.auth_profile_router import _resolve_session_user_id

router = APIRouter(prefix="/api/v2", tags=["Phase 6 Communications & Notifications"])

MAX_CHAT_MEDIA_BYTES = 8 * 1024 * 1024  # 8 MB strict cap
SAFE_MEDIA_FILENAME_RE = re.compile(r"^att_[a-f0-9]{24}\.(pdf|jpg|png|webp)$")

_MESSAGES: list[dict[str, Any]] = []
_ATTACHMENTS: list[dict[str, Any]] = []
_NOTIFICATIONS: list[dict[str, Any]] = []
_OUTBOX: list[dict[str, Any]] = []


def _require_auth_viewer(request: Request) -> dict[str, Any]:
    auth_header = request.headers.get("authorization")
    if not auth_header:
        cookie_tok = request.cookies.get("trucker_sid")
        if cookie_tok:
            auth_header = f"Bearer {cookie_tok}"
    uid = _resolve_session_user_id(auth_header)
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required for communications and notifications.",
        )
    return {
        "user_id": uid,
        "tenant_slug": request.headers.get("x-tenant-slug", "").strip() or None,
        "role": request.headers.get("x-user-role", "USER").strip().upper(),
    }


def _can_access_notification(item: dict[str, Any], viewer: dict[str, Any]) -> bool:
    role = (viewer.get("role") or "").upper()
    if role == "SUPER_ADMIN":
        return True
    uid = viewer.get("user_id")
    tslug = (viewer.get("tenant_slug") or "").lower()
    if item.get("recipientUserId"):
        return bool(uid and item["recipientUserId"] == uid)
    if item.get("recipientTenantSlug"):
        return bool(tslug and item["recipientTenantSlug"].lower() == tslug)
    scope = (item.get("recipientRoleScope") or "ALL").upper()
    if scope == "SUPER_ADMIN":
        return False
    if scope == "ADMIN":
        return role in ("SUPER_ADMIN", "PLATFORM_OPS")
    return True


def _chat_media_dir() -> Path:
    configured = os.getenv("CHAT_MEDIA_UPLOAD_DIR", "").strip()
    base = Path(configured) if configured else (Path.cwd() / ".uploads" / "chat-media")
    base.mkdir(parents=True, exist_ok=True)
    return base.resolve()


def _detect_magic_mime(data: bytes) -> tuple[str, str] | None:
    if len(data) < 12:
        return None
    if data[:4] == b"%PDF":
        return ("application/pdf", ".pdf")
    if data[:3] == b"\xff\xd8\xff":
        return ("image/jpeg", ".jpg")
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ("image/png", ".png")
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ("image/webp", ".webp")
    return None


def _verify_whatsapp_hmac(raw_body: bytes, sig_header: str | None) -> str:
    app_secret = os.getenv("WHATSAPP_APP_SECRET", "").strip()
    sig = (sig_header or "").strip()
    if app_secret:
        if not sig.startswith("sha256="):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing or malformed X-Hub-Signature-256 header.",
            )
        provided = sig[len("sha256=") :]
        expected = hmac.new(app_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(provided, expected):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid WhatsApp webhook HMAC-SHA256 signature.",
            )
        return "HMAC_VERIFIED"
    if sig and not re.match(r"^sha256=[a-f0-9]{64}$", sig, re.IGNORECASE):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed X-Hub-Signature-256 header.",
        )
    return "SANDBOX_UNSIGNED"


def _render_bilingual_email_html(
    subject_en: str, subject_ar: str, body_en: str, body_ar: str, action_url: str | None = None
) -> str:
    safe_sub_en = html.escape(subject_en)
    safe_sub_ar = html.escape(subject_ar)
    safe_body_en = html.escape(body_en)
    safe_body_ar = html.escape(body_ar)
    raw_url = (action_url or "").strip()
    if raw_url.startswith("/"):
        safe_url = html.escape(f"https://trucker-ye.online{raw_url}")
    elif raw_url.startswith("https://") or raw_url.startswith("http://"):
        safe_url = html.escape(raw_url)
    else:
        safe_url = "https://trucker-ye.online"
    return (
        "<!DOCTYPE html><html lang='ar' dir='rtl'><body>"
        f"<div dir='rtl'><h2>{safe_sub_ar}</h2><p>{safe_body_ar}</p>"
        f"<a href='{safe_url}'>فتح في منصة تراكر أُو إس</a></div>"
        f"<hr/><div dir='ltr'><h2>{safe_sub_en}</h2><p>{safe_body_en}</p>"
        f"<a href='{safe_url}'>Open in Trucker OS</a></div></body></html>"
    )


class ChatMessageRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=4000)
    operation_type: str = "SHIPMENT"
    operation_ref: str = ""
    sender_name: str = "Operations User"
    sender_role: str = "DISPATCHER"
    structured_chip: dict[str, Any] | None = None


class WhatsAppSendRequest(BaseModel):
    phone: str = Field(..., min_length=6)
    body_en: str = Field(..., min_length=1)
    body_ar: str | None = None
    operation_id: str | None = None
    locale: str = "ar"


class EmailSendRequest(BaseModel):
    to: str = Field(..., min_length=5)
    template_type: str = "MILESTONE_GEOFENCE_EPOD"
    subject_en: str = Field(..., min_length=1)
    subject_ar: str | None = None
    body_en: str = Field(..., min_length=1)
    body_ar: str | None = None
    action_url: str | None = None
    operation_id: str | None = None


class NotificationDispatchRequest(BaseModel):
    recipient_user_id: str | None = None
    recipient_tenant_id: str | None = None
    recipient_tenant_slug: str | None = None
    recipient_role_scope: str = "ALL"
    idempotency_key: str | None = None
    title_en: str = Field(..., min_length=1)
    title_ar: str | None = None
    body_en: str = Field(..., min_length=1)
    body_ar: str | None = None
    category: str = "SHIPMENT_MILESTONE"
    priority: str = "NORMAL"
    deep_link: str = "/"
    operation_id: str | None = None
    source: dict[str, Any] | None = None
    channels: list[str] = Field(default_factory=lambda: ["IN_APP"])


class NotificationReadRequest(BaseModel):
    notification_id: str = Field(..., min_length=1)


@router.get("/communications/threads/{operation_id}")
async def get_operation_thread(operation_id: str, request: Request) -> dict[str, Any]:
    _require_auth_viewer(request)
    msgs = [m for m in _MESSAGES if m["operationId"] == operation_id]
    atts = [a for a in _ATTACHMENTS if a["operationId"] == operation_id]
    return {
        "operationId": operation_id,
        "messages": msgs,
        "attachments": atts,
        "totalMessages": len(msgs),
        "totalAttachments": len(atts),
    }


@router.post("/communications/threads/{operation_id}/messages", status_code=status.HTTP_201_CREATED)
async def post_operation_message(
    operation_id: str, payload: ChatMessageRequest, request: Request
) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    now = datetime.now(timezone.utc).isoformat()
    op_ref = payload.operation_ref or operation_id.upper()
    msg = {
        "id": f"msg-{uuid.uuid4().hex[:8]}",
        "operationId": operation_id,
        "operationType": payload.operation_type.upper(),
        "operationRef": op_ref,
        "senderUserId": viewer["user_id"],
        "senderName": payload.sender_name,
        "senderRole": payload.sender_role,
        "channelOrigin": "IN_APP",
        "body": payload.body.strip(),
        "structuredChip": payload.structured_chip,
        "attachments": [],
        "deliveryState": "DELIVERED",
        "readByUserIds": [viewer["user_id"]],
        "createdAt": now,
    }
    _MESSAGES.append(msg)
    chat_href = f"/shipments/{operation_id}?section=chat&threadId={operation_id}#operation-comms-hub"
    notif = {
        "id": f"ntf-{uuid.uuid4().hex[:8]}",
        "idempotencyKey": f"chat:{msg['id']}",
        "recipientTenantSlug": viewer.get("tenant_slug"),
        "recipientRoleScope": "ALL",
        "actorUserId": viewer["user_id"],
        "category": "CHAT_MESSAGE",
        "priority": "NORMAL",
        "titleEn": f"New Message on {op_ref}",
        "titleAr": f"رسالة جديدة على العملية {op_ref}",
        "bodyEn": f"{payload.sender_name}: {msg['body'][:140]}",
        "bodyAr": f"{payload.sender_name}: {msg['body'][:140]}",
        "deepLink": chat_href,
        "operationId": operation_id,
        "source": {
            "href": chat_href,
            "portal": "shipments",
            "section": "chat",
            "entityType": "CHAT_THREAD",
            "entityId": operation_id,
            "operationId": operation_id,
            "threadId": operation_id,
            "labelEn": f"Operation Chat · {op_ref}",
            "labelAr": f"محادثة العملية · {op_ref}",
        },
        "channelsDispatched": ["IN_APP"],
        "channelDeliveries": [
            {
                "channel": "IN_APP",
                "status": "DELIVERED",
                "provider": "TRUCKER_IN_APP",
                "updatedAt": now,
            }
        ],
        "readByUserIds": [],
        "createdAt": now,
    }
    _NOTIFICATIONS.insert(0, notif)
    return {"message": msg, "notification": notif}


@router.post("/communications/threads/{operation_id}/upload", status_code=status.HTTP_201_CREATED)
async def upload_operation_media(
    operation_id: str,
    request: Request,
    file: UploadFile = File(...),
    body: str = Form(default=""),
    category: str = Form(default="CARGO_PHOTO"),
    capture_source: str = Form(default="FILE_UPLOAD"),
    operation_type: str = Form(default="SHIPMENT"),
    operation_ref: str = Form(default=""),
    sender_name: str = Form(default="Operations User"),
) -> dict[str, Any]:
    _require_auth_viewer(request)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded attachment is empty.")
    if len(data) > MAX_CHAT_MEDIA_BYTES:
        raise HTTPException(status_code=400, detail="Attachment exceeds the 8 MB limit.")
    detected = _detect_magic_mime(data)
    if not detected:
        raise HTTPException(
            status_code=400,
            detail="Invalid file signature. Only valid PDF, JPEG, PNG, or WebP files are allowed.",
        )

    mime_type, ext = detected
    stored_name = f"att_{secrets.token_hex(12)}{ext}"
    base_dir = _chat_media_dir()
    target = (base_dir / stored_name).resolve()
    if not str(target).startswith(str(base_dir) + os.sep):
        raise HTTPException(status_code=400, detail="Invalid upload path.")
    target.write_bytes(data)

    now = datetime.now(timezone.utc).isoformat()
    att = {
        "id": f"att-{uuid.uuid4().hex[:8]}",
        "operationId": operation_id,
        "operationType": operation_type.upper(),
        "category": category.upper(),
        "originalFileName": Path(file.filename or f"upload{ext}").name,
        "storedFileName": stored_name,
        "fileUrl": f"/api/v2/media/chat/{stored_name}",
        "mimeType": mime_type,
        "sizeBytes": len(data),
        "captureSource": capture_source.upper(),
        "uploadedByName": sender_name,
        "uploadedByRole": "USER",
        "uploadedAt": now,
    }
    _ATTACHMENTS.insert(0, att)
    msg = {
        "id": f"msg-{uuid.uuid4().hex[:8]}",
        "operationId": operation_id,
        "operationType": operation_type.upper(),
        "operationRef": operation_ref or operation_id.upper(),
        "senderName": sender_name,
        "senderRole": "USER",
        "channelOrigin": "IN_APP",
        "body": body.strip() or f"Uploaded {att['originalFileName']}",
        "attachments": [att],
        "deliveryState": "DELIVERED",
        "readByUserIds": [],
        "createdAt": now,
    }
    _MESSAGES.append(msg)
    return {"message": msg, "attachment": att}


@router.get("/media/chat/{filename}")
async def serve_chat_media(filename: str, request: Request, download: int = Query(default=0)) -> Response:
    _require_auth_viewer(request)
    if not SAFE_MEDIA_FILENAME_RE.match(filename):
        raise HTTPException(status_code=404, detail="Attachment not found.")
    base_dir = _chat_media_dir()
    target = (base_dir / filename).resolve()
    if not str(target).startswith(str(base_dir) + os.sep) or not target.exists():
        raise HTTPException(status_code=404, detail="Attachment not found.")
    ext = target.suffix.lower()
    mime = (
        "application/pdf"
        if ext == ".pdf"
        else "image/png"
        if ext == ".png"
        else "image/webp"
        if ext == ".webp"
        else "image/jpeg"
    )
    disp = "attachment" if download == 1 else "inline"
    return Response(
        content=target.read_bytes(),
        media_type=mime,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'{disp}; filename="{filename}"',
        },
    )


@router.get("/communications/whatsapp/webhook")
async def verify_whatsapp_webhook(
    hub_mode: str = Query(default="", alias="hub.mode"),
    hub_verify_token: str = Query(default="", alias="hub.verify_token"),
    hub_challenge: str = Query(default="", alias="hub.challenge"),
) -> PlainTextResponse:
    expected = os.getenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "trucker-ye-webhook-verify").strip()
    if hub_mode == "subscribe" and hub_verify_token == expected:
        return PlainTextResponse(content=hub_challenge, status_code=200)
    raise HTTPException(status_code=403, detail="Webhook verification token mismatch.")


@router.post("/communications/whatsapp/webhook", status_code=status.HTTP_201_CREATED)
async def receive_whatsapp_webhook(request: Request) -> dict[str, Any]:
    raw = await request.body()
    mode = _verify_whatsapp_hmac(raw, request.headers.get("x-hub-signature-256"))
    payload = await request.json()
    text_body = str(payload.get("body") or payload.get("Body") or "").strip()
    op_id = str(payload.get("operation_id") or "shp-101").strip()
    sender = str(payload.get("sender_name") or payload.get("from") or "WhatsApp Partner")
    now = datetime.now(timezone.utc).isoformat()
    msg = {
        "id": f"msg-{uuid.uuid4().hex[:8]}",
        "operationId": op_id,
        "operationType": "SHIPMENT",
        "operationRef": op_id.upper(),
        "senderName": sender,
        "senderRole": "WHATSAPP_PARTNER",
        "channelOrigin": "WHATSAPP_INBOUND",
        "body": text_body,
        "attachments": [],
        "deliveryState": "DELIVERED",
        "readByUserIds": [],
        "createdAt": now,
    }
    _MESSAGES.append(msg)
    return {"ok": True, "verification_mode": mode, "operation_id": op_id, "message": msg}


@router.post("/communications/whatsapp/send", status_code=status.HTTP_201_CREATED)
async def send_whatsapp_message(payload: WhatsAppSendRequest, request: Request) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    entry = {
        "id": f"wa-{uuid.uuid4().hex[:8]}",
        "channel": "WHATSAPP",
        "direction": "OUTBOUND",
        "provider": "SANDBOX_OUTBOX",
        "status": "SANDBOX_LOGGED",
        "destination": payload.phone,
        "operationId": payload.operation_id,
        "recipientUserId": viewer["user_id"],
        "recipientTenantSlug": viewer.get("tenant_slug"),
        "bodyPreviewEn": payload.body_en,
        "bodyPreviewAr": payload.body_ar or payload.body_en,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    _OUTBOX.insert(0, entry)
    return {"dispatch": entry}


@router.post("/communications/email/send", status_code=status.HTTP_201_CREATED)
async def send_bilingual_email(payload: EmailSendRequest, request: Request) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    if "@" not in payload.to:
        raise HTTPException(status_code=400, detail="Valid recipient email is required.")
    html_body = _render_bilingual_email_html(
        payload.subject_en,
        payload.subject_ar or payload.subject_en,
        payload.body_en,
        payload.body_ar or payload.body_en,
        payload.action_url,
    )
    entry = {
        "id": f"eml-{uuid.uuid4().hex[:8]}",
        "channel": "EMAIL",
        "direction": "OUTBOUND",
        "provider": "SANDBOX_OUTBOX",
        "status": "SANDBOX_LOGGED",
        "destination": payload.to,
        "operationId": payload.operation_id,
        "recipientUserId": viewer["user_id"],
        "recipientTenantSlug": viewer.get("tenant_slug"),
        "templateType": payload.template_type,
        "subjectEn": payload.subject_en,
        "subjectAr": payload.subject_ar or payload.subject_en,
        "htmlBody": html_body,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    _OUTBOX.insert(0, entry)
    return {"dispatch": entry}


@router.get("/notifications")
async def list_notifications(request: Request) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    reader_key = viewer["user_id"]
    scoped = [n for n in _NOTIFICATIONS if _can_access_notification(n, viewer)]
    unread = sum(1 for n in scoped if reader_key not in n.get("readByUserIds", []))
    return {
        "notifications": scoped[:60],
        "unreadCount": unread,
        "readerKey": reader_key,
    }


@router.post("/notifications/dispatch", status_code=status.HTTP_201_CREATED)
async def dispatch_notification(
    payload: NotificationDispatchRequest, request: Request
) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    if payload.idempotency_key:
        for existing in _NOTIFICATIONS:
            if existing.get("idempotencyKey") == payload.idempotency_key:
                return {"notification": existing}
    now = datetime.now(timezone.utc).isoformat()
    channels = payload.channels or ["IN_APP"]
    deliveries = [
        {
            "channel": ch,
            "status": "DELIVERED" if ch == "IN_APP" else "SANDBOX_LOGGED",
            "provider": "TRUCKER_IN_APP" if ch == "IN_APP" else "SANDBOX_OUTBOX",
            "updatedAt": now,
        }
        for ch in channels
    ]
    source_meta = payload.source or {
        "href": payload.deep_link,
        "operationId": payload.operation_id,
    }
    rec = {
        "id": f"ntf-{uuid.uuid4().hex[:8]}",
        "idempotencyKey": payload.idempotency_key,
        "recipientUserId": payload.recipient_user_id,
        "recipientTenantId": payload.recipient_tenant_id,
        "recipientTenantSlug": payload.recipient_tenant_slug or viewer.get("tenant_slug"),
        "recipientRoleScope": payload.recipient_role_scope.upper(),
        "category": payload.category.upper(),
        "priority": payload.priority.upper(),
        "titleEn": payload.title_en,
        "titleAr": payload.title_ar or payload.title_en,
        "bodyEn": payload.body_en,
        "bodyAr": payload.body_ar or payload.body_en,
        "deepLink": source_meta.get("href", payload.deep_link),
        "operationId": payload.operation_id,
        "source": source_meta,
        "channelsDispatched": channels,
        "channelDeliveries": deliveries,
        "readByUserIds": [],
        "createdAt": now,
    }
    _NOTIFICATIONS.insert(0, rec)
    return {"notification": rec}


@router.post("/notifications/read")
async def mark_notification_read(
    payload: NotificationReadRequest, request: Request
) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    reader_key = viewer["user_id"]
    for item in _NOTIFICATIONS:
        if item["id"] == payload.notification_id:
            if not _can_access_notification(item, viewer):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Forbidden: notification does not belong to your identity or tenant.",
                )
            if reader_key not in item["readByUserIds"]:
                item["readByUserIds"].append(reader_key)
            return {"ok": True, "notification": item}
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")


@router.post("/notifications/read-all")
async def mark_all_notifications_read(request: Request) -> dict[str, Any]:
    viewer = _require_auth_viewer(request)
    reader_key = viewer["user_id"]
    marked = 0
    for item in _NOTIFICATIONS:
        if _can_access_notification(item, viewer) and reader_key not in item["readByUserIds"]:
            item["readByUserIds"].append(reader_key)
            marked += 1
    return {"ok": True, "markedCount": marked}
