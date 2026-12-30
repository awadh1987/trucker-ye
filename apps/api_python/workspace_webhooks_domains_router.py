"""Trucker OS (trucker-ye.online) — Workspace-Scoped Webhooks (HMAC-SHA256 + SSRF),
Custom Domain Link/Unlink & Governance Audit Trail (/api/v2/workspaces/{slug}/*).

Strictly isolated per workspace: Platform Super Admin receives 403 Forbidden.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import socket
import subprocess
import time
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Header, HTTPException, Request, status
from sqlalchemy import select, text

from apps.api_python.auth_profile_router import _resolve_session_user_id, _sf
from apps.api_python.models import Tenant, TenantDbConfig, User, UserRole
from apps.api_python.tenant_db import decrypt_secret, encrypt_secret

router = APIRouter(prefix="/api/v2/workspaces/{slug}", tags=["workspace-webhooks-domains"])

PRIMARY_PLATFORM_DOMAIN = os.environ.get("TRUCKER_ROOT_DOMAIN", "trucker-ye.online").strip().lower()
SERVER_IP_HINT = os.environ.get("TRUCKER_SERVER_PUBLIC_IP", "").strip()


def _encrypt_wh_secret(plain: str) -> str:
    try:
        return encrypt_secret(plain)
    except Exception:
        return plain


def _decrypt_wh_secret(stored: str) -> str:
    s = (stored or "").strip()
    if s.startswith("enc:v1:"):
        dec = decrypt_secret(s)
        if dec:
            return dec
    return s
ALLOW_SUPER_ADMIN_BREAK_GLASS = os.environ.get("TRUCKER_ALLOW_SUPER_ADMIN_BREAK_GLASS", "false").strip().lower() == "true"

ALLOWED_EVENTS = {
    "load.posted",
    "bid.accepted",
    "shipment.dispatched",
    "shipment.delivered",
    "epod.verified",
    "escrow.released",
    "domain.linked",
    "domain.verified",
    "domain.unlinked",
    "webhook.test",
}

HOSTNAME_RE = re.compile(r"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


async def _ensure_tables(sess: Any) -> None:
    await sess.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS workspace_webhooks (
                id TEXT PRIMARY KEY,
                workspace_slug TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                target_url TEXT NOT NULL,
                events_json TEXT NOT NULL DEFAULT '[]',
                signing_secret TEXT NOT NULL,
                is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                last_status_code INT,
                last_latency_ms INT,
                last_error TEXT NOT NULL DEFAULT '',
                last_triggered_at TEXT,
                created_by TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
    )
    await sess.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS workspace_webhook_deliveries (
                id TEXT PRIMARY KEY,
                delivery_id TEXT NOT NULL,
                webhook_id TEXT NOT NULL,
                workspace_slug TEXT NOT NULL,
                event_type TEXT NOT NULL,
                payload_json TEXT NOT NULL DEFAULT '{}',
                response_status INT,
                latency_ms INT,
                error_message TEXT NOT NULL DEFAULT '',
                attempt_count INT NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL
            )
            """
        )
    )
    await sess.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS workspace_custom_domains (
                id TEXT PRIMARY KEY,
                workspace_slug TEXT NOT NULL,
                domain TEXT NOT NULL UNIQUE,
                verification_token TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING_DNS',
                ssl_status TEXT NOT NULL DEFAULT 'PENDING',
                is_primary BOOLEAN NOT NULL DEFAULT TRUE,
                last_checked_at TEXT,
                verified_at TEXT,
                last_error TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
    )
    await sess.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS workspace_governance_audit_logs (
                id TEXT PRIMARY KEY,
                workspace_slug TEXT NOT NULL,
                actor_email TEXT NOT NULL DEFAULT '',
                actor_role TEXT NOT NULL DEFAULT '',
                action TEXT NOT NULL,
                resource_type TEXT NOT NULL,
                resource_id TEXT NOT NULL DEFAULT '',
                details_json TEXT NOT NULL DEFAULT '{}',
                ip_address TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            )
            """
        )
    )
    await sess.commit()


async def _record_audit(
    sess: Any,
    slug: str,
    actor_email: str,
    actor_role: str,
    action: str,
    resource_type: str,
    resource_id: str,
    details: dict[str, Any],
    request: Request,
) -> None:
    fwd = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    ip_addr = fwd or (request.client.host if request.client else "")
    now = datetime.now(UTC).isoformat()
    await sess.execute(
        text(
            """
            INSERT INTO workspace_governance_audit_logs (
                id, workspace_slug, actor_email, actor_role, action,
                resource_type, resource_id, details_json, ip_address, created_at
            ) VALUES (:id, :slug, :email, :role, :action, :rtype, :rid, :details, :ip, :now)
            """
        ),
        {
            "id": f"aud_{uuid.uuid4().hex[:14]}",
            "slug": slug,
            "email": actor_email[:160],
            "role": actor_role[:60],
            "action": action[:80],
            "rtype": resource_type[:60],
            "rid": resource_id[:120],
            "details": json.dumps(details or {}),
            "ip": ip_addr[:64],
            "now": now,
        },
    )
    await sess.commit()


async def _require_isolated_workspace_admin(
    sess: Any, slug: str, authorization: str | None, request: Request
) -> tuple[str, str, str]:
    uid = _resolve_session_user_id(authorization)
    if not uid:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentication required.")
    user = (await sess.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid session user.")

    clean_slug = (slug or "").strip().lower()
    if user.role == UserRole.SUPER_ADMIN:
        bg_reason = (request.headers.get("X-Break-Glass-Reason") or "").strip()
        if not (ALLOW_SUPER_ADMIN_BREAK_GLASS and bg_reason):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Platform Super Admin cannot access isolated workspace webhooks, secrets, or domain bindings.",
            )
        return clean_slug, str(user.email or "super_admin"), "super_admin_break_glass"

    tenant = (await sess.execute(select(Tenant).where(Tenant.id == user.tenant_id))).scalar_one_or_none()
    if not tenant:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "No active workspace bound to this account.")
    user_slug = str(getattr(tenant, "slug", "") or "").strip().lower()
    if not user_slug or (clean_slug and clean_slug != user_slug):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Cross-workspace access denied.")

    role_upper = str(user.role.value if hasattr(user.role, "value") else user.role).upper()
    allowed_ws_admin_roles = {
        "CARRIER_ADMIN",
        "DISPATCHER",
        "SHIPPER_ADMIN",
        "BROKER_AGENT",
        "WAREHOUSE_ADMIN",
        "WAREHOUSE_MANAGER",
        "TENANT_ADMIN",
        "NGO_ADMIN",
        "FINANCE_CONTROLLER",
    }
    if role_upper not in allowed_ws_admin_roles:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Workspace admin role required.")
    return user_slug, str(user.email or ""), role_upper


def _mask_secret(secret: str) -> str:
    s = (secret or "").strip()
    return f"whsec_••••••••{s[-4:]}" if len(s) > 8 else "whsec_••••••••"


def _is_forbidden_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def _validate_webhook_url(raw_url: str) -> str:
    cleaned = (raw_url or "").strip()
    if not cleaned or len(cleaned) > 512:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Valid webhook URL is required.")
    parsed = urlparse(cleaned)
    if (parsed.scheme or "").lower() != "https":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Webhook URL must use https://.")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or host in ("localhost", "localhost.localdomain", "metadata.google.internal", "0.0.0.0", "::1") or host.endswith(
        (".localhost", ".local", ".internal", ".home.arpa")
    ):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "SSRF guardrail: localhost and private hosts are rejected.")
    try:
        if _is_forbidden_ip(ipaddress.ip_address(host)):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "SSRF guardrail: private or loopback IPs are rejected.")
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, parsed.port or 443, proto=socket.IPPROTO_TCP)
        except socket.gaierror as exc:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SSRF guardrail: hostname DNS resolution failed (fail closed).",
            ) from exc
        if not infos:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SSRF guardrail: hostname resolved to no IP addresses.",
            )
        for info in infos:
            addr = str(info[4][0]).split("%", 1)[0]
            try:
                if _is_forbidden_ip(ipaddress.ip_address(addr)):
                    raise HTTPException(status.HTTP_400_BAD_REQUEST, "SSRF guardrail: hostname resolves to a private IP.")
            except ValueError as exc:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    "SSRF guardrail: hostname resolved to an invalid IP.",
                ) from exc
    return cleaned


async def _dispatch_signed_webhook(
    target_url: str,
    secret: str,
    event_type: str,
    payload: dict[str, Any],
    delivery_id: str,
) -> tuple[int | None, int, str, bool]:
    await asyncio.to_thread(_validate_webhook_url, target_url)
    ts = str(int(time.time()))
    body_str = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    sig = hmac.new(secret.encode("utf-8"), f"{ts}.{body_str}".encode("utf-8"), hashlib.sha256).hexdigest()
    headers = {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "TruckerOS-Webhook-Dispatcher/1.0",
        "X-Platform-Signature": f"t={ts},v1={sig}",
        "X-Platform-Timestamp": ts,
        "X-Platform-Delivery-Id": delivery_id,
        "X-Platform-Event": event_type,
    }
    t0 = time.monotonic()
    try:
        async with httpx.AsyncClient(follow_redirects=False, timeout=8.0) as client:
            resp = await client.post(target_url, content=body_str.encode("utf-8"), headers=headers)
            code = int(resp.status_code)
            err = "" if 200 <= code < 300 else f"HTTP {code}: redirects and non-2xx rejected"
            return code, int((time.monotonic() - t0) * 1000), err, 200 <= code < 300
    except Exception as exc:
        return None, int((time.monotonic() - t0) * 1000), str(exc)[:260], False


def _serialize_webhook(row: dict[str, Any], plain_secret: str | None = None) -> dict[str, Any]:
    try:
        events = json.loads(str(row.get("events_json") or "[]"))
    except Exception:
        events = []
    out = {
        "id": row["id"],
        "workspaceSlug": row["workspace_slug"],
        "name": row["name"],
        "description": row.get("description") or "",
        "url": row["target_url"],
        "events": events if isinstance(events, list) else [],
        "maskedSecret": _mask_secret(_decrypt_wh_secret(str(row.get("signing_secret") or ""))),
        "isEnabled": bool(row.get("is_enabled", True)),
        "lastStatusCode": row.get("last_status_code"),
        "lastLatencyMs": row.get("last_latency_ms"),
        "lastError": row.get("last_error") or "",
        "lastTriggeredAt": row.get("last_triggered_at"),
        "createdAt": row.get("created_at"),
        "updatedAt": row.get("updated_at"),
    }
    if plain_secret:
        out["plainSecret"] = plain_secret
    return out


def _serialize_delivery(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "deliveryId": row["delivery_id"],
        "webhookId": row["webhook_id"],
        "eventType": row["event_type"],
        "responseStatus": row.get("response_status"),
        "latencyMs": row.get("latency_ms"),
        "errorMessage": row.get("error_message") or "",
        "attemptCount": int(row.get("attempt_count") or 1),
        "status": row.get("status") or "failed",
        "createdAt": row.get("created_at"),
    }


def _validate_custom_domain(raw: str) -> str:
    cleaned = re.sub(r"^https?://", "", (raw or "").strip().lower()).split("/", 1)[0].split(":", 1)[0].rstrip(".")
    if not cleaned:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Custom domain hostname is required.")
    if cleaned == PRIMARY_PLATFORM_DOMAIN or cleaned.endswith(f".{PRIMARY_PLATFORM_DOMAIN}"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Primary platform domains ({PRIMARY_PLATFORM_DOMAIN}) are protected.")
    if cleaned in ("localhost", "localhost.localdomain") or cleaned.endswith((".localhost", ".local", ".internal")):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Local hostnames cannot be linked.")
    try:
        ipaddress.ip_address(cleaned)
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a domain hostname, not an IP address.")
    except ValueError:
        pass
    if not HOSTNAME_RE.match(cleaned):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid hostname format (example: fleet.yourdomain.com).")
    return cleaned


def _serialize_domain(row: dict[str, Any]) -> dict[str, Any]:
    dom = str(row["domain"])
    tok = str(row["verification_token"])
    return {
        "id": row["id"],
        "workspaceSlug": row["workspace_slug"],
        "domain": dom,
        "verificationToken": tok,
        "status": row.get("status") or "PENDING_DNS",
        "sslStatus": row.get("ssl_status") or "PENDING",
        "lastError": row.get("last_error") or "",
        "dnsRecords": [
            {"type": "CNAME", "host": dom, "value": PRIMARY_PLATFORM_DOMAIN, "ttl": "300 / Auto"},
            {"type": "A", "host": dom, "value": SERVER_IP_HINT, "ttl": "300 / Auto"},
            {"type": "TXT", "host": f"_trucker-verify.{dom}", "value": tok, "ttl": "300 / Auto"},
        ],
        "nginxNote": "Domain state & DNS checks are saved safely. Server-level Nginx vhost + Certbot SSL require a manual root Nginx/Certbot reload.",
    }


@router.get("/webhooks")
async def list_webhooks(slug: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, _, _ = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            whs = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE workspace_slug = :s ORDER BY updated_at DESC"), {"s": ws_slug})).mappings().all()
            dels = (await sess.execute(text("SELECT * FROM workspace_webhook_deliveries WHERE workspace_slug = :s ORDER BY created_at DESC LIMIT 25"), {"s": ws_slug})).mappings().all()
            return {"ok": True, "workspaceSlug": ws_slug, "webhooks": [_serialize_webhook(dict(r)) for r in whs], "deliveries": [_serialize_delivery(dict(r)) for r in dels]}
    finally:
        await eng.dispose()


@router.post("/webhooks", status_code=201)
async def create_webhook(slug: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            body = await request.json()
            target_url = _validate_webhook_url(str(body.get("url") or body.get("targetUrl") or ""))
            raw_events = body.get("events") if isinstance(body.get("events"), list) else []
            events = [str(e).strip() for e in raw_events if str(e).strip() in ALLOWED_EVENTS] or ["load.posted", "shipment.dispatched"]
            name = str(body.get("name") or "").strip()[:120] or (urlparse(target_url).hostname or "Fleet Webhook")
            desc = str(body.get("description") or "").strip()[:320]
            enabled = bool(body.get("isEnabled", True))
            wid = f"wh_{uuid.uuid4().hex[:14]}"
            secret = f"whsec_{secrets.token_hex(24)}"
            now = datetime.now(UTC).isoformat()
            await sess.execute(
                text(
                    """
                    INSERT INTO workspace_webhooks (
                        id, workspace_slug, name, description, target_url, events_json,
                        signing_secret, is_enabled, created_by, created_at, updated_at
                    ) VALUES (:id, :slug, :name, :desc, :url, :ev, :sec, :en, :by, :now, :now)
                    """
                ),
                {"id": wid, "slug": ws_slug, "name": name, "desc": desc, "url": target_url, "ev": json.dumps(events), "sec": _encrypt_wh_secret(secret), "en": enabled, "by": actor_email, "now": now},
            )
            await sess.commit()
            await _record_audit(sess, ws_slug, actor_email, actor_role, "webhook.created", "webhook", wid, {"name": name, "url": target_url}, request)
            row = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE id = :id"), {"id": wid})).mappings().first()
            return {"ok": True, "webhook": _serialize_webhook(dict(row), plain_secret=secret)}
    finally:
        await eng.dispose()


@router.patch("/webhooks/{webhook_id}")
async def update_webhook(slug: str, webhook_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            ex = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE id = :id AND workspace_slug = :s"), {"id": webhook_id, "s": ws_slug})).mappings().first()
            if not ex:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Webhook not found.")
            body = await request.json()
            target_url = _validate_webhook_url(str(body.get("url") or body.get("targetUrl") or "")) if ("url" in body or "targetUrl" in body) else ex["target_url"]
            name = str(body.get("name") or ex["name"]).strip()[:120]
            desc = str(body.get("description") if "description" in body else ex["description"]).strip()[:320]
            enabled = bool(body["isEnabled"]) if "isEnabled" in body else bool(ex["is_enabled"])
            events_json = json.dumps([str(e).strip() for e in body["events"] if str(e).strip() in ALLOWED_EVENTS] or ["load.posted"]) if isinstance(body.get("events"), list) else ex["events_json"]
            now = datetime.now(UTC).isoformat()
            await sess.execute(
                text("UPDATE workspace_webhooks SET name=:name, description=:desc, target_url=:url, events_json=:ev, is_enabled=:en, updated_at=:now WHERE id=:id AND workspace_slug=:s"),
                {"name": name, "desc": desc, "url": target_url, "ev": events_json, "en": enabled, "now": now, "id": webhook_id, "s": ws_slug},
            )
            await sess.commit()
            await _record_audit(sess, ws_slug, actor_email, actor_role, "webhook.updated", "webhook", webhook_id, {"name": name, "isEnabled": enabled}, request)
            row = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE id = :id"), {"id": webhook_id})).mappings().first()
            return {"ok": True, "webhook": _serialize_webhook(dict(row))}
    finally:
        await eng.dispose()


@router.post("/webhooks/{webhook_id}/rotate")
async def rotate_webhook_secret(slug: str, webhook_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            ex = (await sess.execute(text("SELECT id FROM workspace_webhooks WHERE id = :id AND workspace_slug = :s"), {"id": webhook_id, "s": ws_slug})).mappings().first()
            if not ex:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Webhook not found.")
            new_sec = f"whsec_{secrets.token_hex(24)}"
            now = datetime.now(UTC).isoformat()
            await sess.execute(text("UPDATE workspace_webhooks SET signing_secret=:sec, updated_at=:now WHERE id=:id AND workspace_slug=:s"), {"sec": _encrypt_wh_secret(new_sec), "now": now, "id": webhook_id, "s": ws_slug})
            await sess.commit()
            await _record_audit(sess, ws_slug, actor_email, actor_role, "webhook.secret_rotated", "webhook", webhook_id, {"masked": _mask_secret(new_sec)}, request)
            row = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE id = :id"), {"id": webhook_id})).mappings().first()
            return {"ok": True, "webhook": _serialize_webhook(dict(row), plain_secret=new_sec)}
    finally:
        await eng.dispose()


@router.delete("/webhooks/{webhook_id}")
async def delete_webhook(slug: str, webhook_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            ex = (await sess.execute(text("SELECT id, name FROM workspace_webhooks WHERE id = :id AND workspace_slug = :s"), {"id": webhook_id, "s": ws_slug})).mappings().first()
            if not ex:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Webhook not found.")
            await sess.execute(text("DELETE FROM workspace_webhooks WHERE id = :id AND workspace_slug = :s"), {"id": webhook_id, "s": ws_slug})
            await sess.commit()
            await _record_audit(sess, ws_slug, actor_email, actor_role, "webhook.deleted", "webhook", webhook_id, {"name": ex["name"]}, request)
            return {"ok": True, "deletedId": webhook_id}
    finally:
        await eng.dispose()


@router.post("/webhooks/{webhook_id}/test")
async def test_webhook(slug: str, webhook_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            wh = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE id = :id AND workspace_slug = :s"), {"id": webhook_id, "s": ws_slug})).mappings().first()
            if not wh:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Webhook not found.")
            delivery_id = f"dlv_{uuid.uuid4().hex[:16]}"
            row_id = f"wdr_{uuid.uuid4().hex[:14]}"
            now = datetime.now(UTC).isoformat()
            payload = {"id": delivery_id, "event": "webhook.test", "workspace": ws_slug, "timestamp": now, "test": True, "data": {"webhookId": webhook_id, "webhookName": wh["name"]}}
            code, latency, err_msg, ok_flag = await _dispatch_signed_webhook(wh["target_url"], _decrypt_wh_secret(wh["signing_secret"]), "webhook.test", payload, delivery_id)
            st = "delivered" if ok_flag else "failed"
            await sess.execute(
                text(
                    """
                    INSERT INTO workspace_webhook_deliveries (
                        id, delivery_id, webhook_id, workspace_slug, event_type, payload_json,
                        response_status, latency_ms, error_message, attempt_count, status, created_at
                    ) VALUES (:id, :did, :wid, :s, 'webhook.test', :p, :code, :lat, :err, 1, :st, :now)
                    """
                ),
                {"id": row_id, "did": delivery_id, "wid": webhook_id, "s": ws_slug, "p": json.dumps(payload), "code": code, "lat": latency, "err": err_msg, "st": st, "now": now},
            )
            await sess.execute(
                text("UPDATE workspace_webhooks SET last_status_code=:code, last_latency_ms=:lat, last_error=:err, last_triggered_at=:now, updated_at=:now WHERE id=:wid AND workspace_slug=:s"),
                {"code": code, "lat": latency, "err": err_msg, "now": now, "wid": webhook_id, "s": ws_slug},
            )
            await sess.commit()
            await _record_audit(sess, ws_slug, actor_email, actor_role, "webhook.tested", "webhook", webhook_id, {"deliveryId": delivery_id, "status": st}, request)
            row = (await sess.execute(text("SELECT * FROM workspace_webhook_deliveries WHERE id = :id"), {"id": row_id})).mappings().first()
            return {"ok": True, "delivered": ok_flag, "delivery": _serialize_delivery(dict(row))}
    finally:
        await eng.dispose()


@router.post("/webhooks/{webhook_id}/deliveries/{delivery_id}/retry")
async def retry_delivery(slug: str, webhook_id: str, delivery_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            wh = (await sess.execute(text("SELECT * FROM workspace_webhooks WHERE id = :id AND workspace_slug = :s"), {"id": webhook_id, "s": ws_slug})).mappings().first()
            if not wh:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Webhook not found.")
            prev = (await sess.execute(text("SELECT * FROM workspace_webhook_deliveries WHERE (delivery_id=:did OR id=:did) AND webhook_id=:wid AND workspace_slug=:s ORDER BY created_at DESC LIMIT 1"), {"did": delivery_id, "wid": webhook_id, "s": ws_slug})).mappings().first()
            if not prev:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Delivery not found.")
            payload = json.loads(str(prev.get("payload_json") or "{}"))
            orig_did = str(prev["delivery_id"])
            next_attempt = int(prev.get("attempt_count") or 1) + 1
            code, latency, err_msg, ok_flag = await _dispatch_signed_webhook(wh["target_url"], _decrypt_wh_secret(wh["signing_secret"]), str(prev["event_type"]), payload, orig_did)
            st = "delivered" if ok_flag else "failed"
            row_id = f"wdr_{uuid.uuid4().hex[:14]}"
            now = datetime.now(UTC).isoformat()
            await sess.execute(
                text(
                    """
                    INSERT INTO workspace_webhook_deliveries (
                        id, delivery_id, webhook_id, workspace_slug, event_type, payload_json,
                        response_status, latency_ms, error_message, attempt_count, status, created_at
                    ) VALUES (:id, :did, :wid, :s, :ev, :p, :code, :lat, :err, :att, :st, :now)
                    """
                ),
                {"id": row_id, "did": orig_did, "wid": webhook_id, "s": ws_slug, "ev": prev["event_type"], "p": json.dumps(payload), "code": code, "lat": latency, "err": err_msg, "att": next_attempt, "st": st, "now": now},
            )
            await sess.commit()
            await _record_audit(sess, ws_slug, actor_email, actor_role, "webhook.retried", "webhook", webhook_id, {"deliveryId": orig_did, "attempt": next_attempt}, request)
            row = (await sess.execute(text("SELECT * FROM workspace_webhook_deliveries WHERE id = :id"), {"id": row_id})).mappings().first()
            return {"ok": True, "delivered": ok_flag, "delivery": _serialize_delivery(dict(row))}
    finally:
        await eng.dispose()


@router.get("/domains")
async def list_domains(slug: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, _, _ = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            rows = (await sess.execute(text("SELECT * FROM workspace_custom_domains WHERE workspace_slug = :s ORDER BY created_at DESC"), {"s": ws_slug})).mappings().all()
            return {"ok": True, "workspaceSlug": ws_slug, "primaryPlatformDomain": PRIMARY_PLATFORM_DOMAIN, "subdomain": f"{ws_slug}.{PRIMARY_PLATFORM_DOMAIN}", "domains": [_serialize_domain(dict(r)) for r in rows]}
    finally:
        await eng.dispose()


async def _sync_domain_to_tenant_db_config(
    sess: Any,
    ws_slug: str,
    *,
    custom_domain: str | None,
    verification_token: str | None = None,
    verified_at: datetime | None = None,
) -> None:
    """Keep tenant_db_configs.custom_domain & verification metadata synchronized as single source of truth."""
    cfg = (
        await sess.execute(
            select(TenantDbConfig).where(TenantDbConfig.tenant_slug == ws_slug)
        )
    ).scalar_one_or_none()
    if cfg is None:
        return
    cfg.custom_domain = custom_domain
    if verification_token is not None:
        cfg.domain_verification_token = verification_token
    if custom_domain is None:
        cfg.domain_verification_token = None
        cfg.domain_verified_at = None
    elif verified_at is not None:
        cfg.domain_verified_at = verified_at
    await sess.commit()


@router.post("/domains", status_code=201)
async def link_domain(slug: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            body = await request.json()
            dom = _validate_custom_domain(str(body.get("domain") or body.get("customDomain") or ""))
            ex = (await sess.execute(text("SELECT id FROM workspace_custom_domains WHERE LOWER(domain) = :d"), {"d": dom})).mappings().first()
            if ex:
                raise HTTPException(status.HTTP_409_CONFLICT, f"Domain {dom} is already linked.")
            did = f"dom_{uuid.uuid4().hex[:14]}"
            tok = f"trucker-verify={secrets.token_hex(12)}"
            now = datetime.now(UTC).isoformat()
            await sess.execute(
                text("INSERT INTO workspace_custom_domains (id, workspace_slug, domain, verification_token, status, ssl_status, created_at, updated_at) VALUES (:id, :s, :d, :t, 'PENDING_DNS', 'PENDING', :now, :now)"),
                {"id": did, "s": ws_slug, "d": dom, "t": tok, "now": now},
            )
            await sess.commit()
            await _sync_domain_to_tenant_db_config(sess, ws_slug, custom_domain=dom, verification_token=tok)
            await _record_audit(sess, ws_slug, actor_email, actor_role, "domain.linked", "custom_domain", dom, {"domain": dom}, request)
            row = (await sess.execute(text("SELECT * FROM workspace_custom_domains WHERE id = :id"), {"id": did})).mappings().first()
            return {"ok": True, "domain": _serialize_domain(dict(row))}
    finally:
        await eng.dispose()


@router.post("/domains/{domain_id}/verify")
async def verify_domain(slug: str, domain_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            row = (await sess.execute(text("SELECT * FROM workspace_custom_domains WHERE id = :id AND workspace_slug = :s"), {"id": domain_id, "s": ws_slug})).mappings().first()
            if not row:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Custom domain not found.")
            dom = str(row["domain"])
            tok = str(row["verification_token"])
            def _check_dns() -> tuple[list[str], bool]:
                ips: list[str] = []
                try:
                    infos = socket.getaddrinfo(dom, 443, proto=socket.IPPROTO_TCP)
                    ips = sorted({str(i[4][0]) for i in infos})
                except Exception:
                    ips = []
                ok_txt = False
                try:
                    proc = subprocess.run(["dig", "+short", "TXT", f"_trucker-verify.{dom}"], capture_output=True, text=True, timeout=4, check=False)
                    ok_txt = tok in (proc.stdout or "")
                except Exception:
                    ok_txt = False
                return ips, ok_txt

            resolved_ips, txt_ok = await asyncio.to_thread(_check_dns)
            # SEC-013: Require TXT ownership proof (never verify based on DNS A/AAAA resolution alone)
            verified = bool(txt_ok)
            next_st = "VERIFIED" if verified else "PENDING_DNS"
            next_ssl = "SSL_PENDING" if verified else "PENDING"
            now = datetime.now(UTC).isoformat()
            note = (
                f"DNS verified for {dom} ({', '.join(resolved_ips[:2]) or 'TXT matched'}). SSL pending manual Nginx/Certbot reload."
                if verified
                else f"Pending DNS propagation for {dom}. Point CNAME to {PRIMARY_PLATFORM_DOMAIN} or add TXT record."
            )
            await sess.execute(
                text("UPDATE workspace_custom_domains SET status=:st, ssl_status=:ssl, last_checked_at=:now, verified_at=:v_at, last_error=:err, updated_at=:now WHERE id=:id AND workspace_slug=:s"),
                {"st": next_st, "ssl": next_ssl, "now": now, "v_at": now if verified else row.get("verified_at"), "err": "" if verified else note, "id": domain_id, "s": ws_slug},
            )
            await sess.commit()
            if verified:
                await _sync_domain_to_tenant_db_config(
                    sess,
                    ws_slug,
                    custom_domain=dom,
                    verification_token=tok,
                    verified_at=datetime.now(UTC),
                )
            await _record_audit(sess, ws_slug, actor_email, actor_role, "domain.verified", "custom_domain", dom, {"status": next_st}, request)
            updated = (await sess.execute(text("SELECT * FROM workspace_custom_domains WHERE id = :id"), {"id": domain_id})).mappings().first()
            return {"ok": True, "verified": verified, "note": note, "domain": _serialize_domain(dict(updated))}
    finally:
        await eng.dispose()


@router.delete("/domains/{domain_id}")
async def unlink_domain(slug: str, domain_id: str, request: Request, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, actor_email, actor_role = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            row = (await sess.execute(text("SELECT id, domain FROM workspace_custom_domains WHERE id = :id AND workspace_slug = :s"), {"id": domain_id, "s": ws_slug})).mappings().first()
            if not row:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Custom domain not found.")
            dom = str(row["domain"]).lower()
            if dom == PRIMARY_PLATFORM_DOMAIN or dom.endswith(f".{PRIMARY_PLATFORM_DOMAIN}"):
                raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Cannot unlink primary platform domain ({dom}).")
            await sess.execute(text("DELETE FROM workspace_custom_domains WHERE id = :id AND workspace_slug = :s"), {"id": domain_id, "s": ws_slug})
            await sess.commit()
            await _sync_domain_to_tenant_db_config(sess, ws_slug, custom_domain=None)
            await _record_audit(sess, ws_slug, actor_email, actor_role, "domain.unlinked", "custom_domain", dom, {"domain": dom}, request)
            return {"ok": True, "unlinkedId": domain_id, "unlinkedDomain": dom}
    finally:
        await eng.dispose()


@router.get("/audit-logs")
async def list_audit_logs(slug: str, request: Request, limit: int = 40, authorization: str | None = Header(default=None)):
    eng, sf = _sf()
    try:
        async with sf() as sess:
            ws_slug, _, _ = await _require_isolated_workspace_admin(sess, slug, authorization, request)
            await _ensure_tables(sess)
            lim = max(1, min(int(limit or 40), 100))
            rows = (await sess.execute(text("SELECT * FROM workspace_governance_audit_logs WHERE workspace_slug = :s ORDER BY created_at DESC LIMIT :lim"), {"s": ws_slug, "lim": lim})).mappings().all()
            return {
                "ok": True,
                "workspaceSlug": ws_slug,
                "logs": [
                    {
                        "id": r["id"],
                        "actorEmail": r["actor_email"],
                        "actorRole": r["actor_role"],
                        "action": r["action"],
                        "resourceType": r["resource_type"],
                        "resourceId": r["resource_id"],
                        "createdAt": r.get("created_at"),
                    }
                    for r in rows
                ],
            }
    finally:
        await eng.dispose()
