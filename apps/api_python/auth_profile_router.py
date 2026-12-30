"""Trucker OS (trucker-ye.online) — Phase 3 Canonical Identity, Profile, Avatar & WhatsApp 2FA Router.

Implements:
- Multi-role & Dual-Role (HYBRID) registration (`POST /api/v2/auth/register`) + slug check (`GET /api/v2/tenants/check-slug`)
- Role-aware & tenant-scoped login, logout, session introspection, and HYBRID role switching
- User profile updates & safe path-confined avatar uploads (`POST /api/v2/auth/profile/avatar` + `GET /api/v2/media/avatars/{file_name}`)
- 3-Step Self-Service Password Reset (`/password/forgot`, `/password/verify-reset`, `/password/reset`) with session revocation
- Automated WhatsApp 2FA / OTP Engine (`/2fa/send`, `/2fa/verify`, `/2fa/toggle`) with Meta Cloud API + Twilio fallback + dev sandbox mode
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Literal

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from dotenv import load_dotenv
from fastapi import APIRouter, File, Header, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import Response
from geoalchemy2 import Geography
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles

load_dotenv()
compiles(Geography, "sqlite")(lambda e, c, **kw: "TEXT")
compiles(JSONB, "sqlite")(lambda e, c, **kw: "JSON")

from apps.api_python.models import (  # noqa: E402
    Base,
    CurrencyCode,
    LocaleCode,
    Tenant,
    TenantDbConfig,
    TenantType,
    User,
    UserRole,
    UserWebAuthnPasskey,
)
from apps.api_python.tenant_db import (  # noqa: E402
    get_pg_tenant_db_name,
    provision_isolated_postgres_db,
)

router = APIRouter(prefix="/api/v2", tags=["Phase 3 Auth, Profile, Avatar & WhatsApp 2FA"])

# ==============================================================================
# Server-Side Secret, Salted Scrypt, Session & Hashed OTP Stores
# ==============================================================================

_EPHEMERAL_SECRET = secrets.token_hex(32)
_SESSIONS: dict[str, dict[str, Any]] = {}
_OTP_CHALLENGES: dict[str, dict[str, Any]] = {}
_VERIFIED_TOKENS: dict[str, dict[str, Any]] = {}
_PHONE_RATE_LIMIT: dict[str, list[float]] = {}
_USER_EXTRAS: dict[str, dict[str, Any]] = {}

RESERVED_SLUGS = {
    "account",
    "api",
    "enterprise",
    "for-shippers",
    "for-truckers",
    "forgot-password",
    "login",
    "market",
    "register",
    "reset-password",
    "search",
    "shipper-portal",
    "super-admin",
    "truck-portal",
}

ALLOWED_IMAGE_MIMES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}

SESSION_TTL_SECONDS = 60 * 60 * 24 * 7
OTP_TTL_SECONDS = 300
OTP_RESEND_COOLDOWN_SECONDS = 60
OTP_MAX_ATTEMPTS = 5
RATE_LIMIT_WINDOW_SECONDS = 900
RATE_LIMIT_MAX_SENDS = 6
ACTION_TOKEN_TTL_SECONDS = 600
MAX_AVATAR_BYTES = 2 * 1024 * 1024


def _signing_secret() -> bytes:
    env_secret = (os.getenv("JWT_SECRET_KEY") or "").strip()
    return (env_secret if len(env_secret) >= 16 else _EPHEMERAL_SECRET).encode("utf-8")


def _hmac_hex(value: str) -> str:
    return hmac.new(_signing_secret(), value.encode("utf-8"), hashlib.sha256).hexdigest()


def _hash_password_scrypt(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64
    ).hex()
    return f"scrypt${salt}${derived}"


def _verify_password_scrypt(password: str, stored_hash: str) -> bool:
    if not password or not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    _, salt, expected_hex = parts
    derived = hashlib.scrypt(
        password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64
    ).hex()
    return hmac.compare_digest(derived, expected_hex)


def _normalize_slug(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9\u0600-\u06FF]+", "-", raw.strip().lower())
    return slug.strip("-")


def _mask_phone(phone: str) -> str:
    cleaned = phone.strip()
    if len(cleaned) <= 7:
        return "***-****"
    return f"{cleaned[:5]} *** **{cleaned[-2:]}"


def _extract_request_tenant_slug(request: Request | None, explicit_slug: str = "") -> str:
    """Resolve the organization slug bound to the incoming Host / tenant headers."""
    host_slug = ""
    if request is not None:
        raw_host = (
            request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
        ).split(",")[0].strip().lower()
        hostname = raw_host.split(":")[0]
        if hostname.endswith(".trucker-ye.online"):
            sub = hostname[: -len(".trucker-ye.online")]
            if sub and sub != "www" and "." not in sub and sub not in RESERVED_SLUGS:
                host_slug = _normalize_slug(sub)
        if not host_slug:
            hdr_sub = (request.headers.get("x-trucker-tenant-subdomain") or "").strip()
            if hdr_sub and hdr_sub.lower() not in RESERVED_SLUGS:
                host_slug = _normalize_slug(hdr_sub)
    body_slug = _normalize_slug(explicit_slug) if explicit_slug else ""
    if host_slug and body_slug and host_slug != body_slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Host organization '{host_slug}' does not match '{body_slug}'.",
        )
    if host_slug:
        return host_slug
    if body_slug:
        return body_slug
    if request is not None:
        hdr_slug = (request.headers.get("x-tenant-slug") or "").strip()
        if hdr_slug and hdr_slug.lower() not in RESERVED_SLUGS:
            return _normalize_slug(hdr_slug)
    return ""


def _create_session(
    user_id: str,
    *,
    tenant_id: str = "",
    tenant_slug: str = "",
    tenant_type: str = "",
    role: str = "",
) -> str:
    raw = f"trk_{secrets.token_urlsafe(32)}"
    token_hash = _hmac_hex(raw)
    now = time.time()
    _SESSIONS[token_hash] = {
        "user_id": user_id,
        "tenant_id": tenant_id,
        "tenant_slug": _normalize_slug(tenant_slug) if tenant_slug else "",
        "tenant_type": tenant_type,
        "role": role.strip().upper(),
        "created_at": now,
        "expires_at": now + SESSION_TTL_SECONDS,
    }
    return raw


def _resolve_session_record(authorization: str | None) -> dict[str, Any] | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    raw = authorization[7:].strip()
    if not raw:
        return None
    rec = _SESSIONS.get(_hmac_hex(raw))
    if not rec:
        return None
    if time.time() > rec["expires_at"]:
        _SESSIONS.pop(_hmac_hex(raw), None)
        return None
    return rec


def _resolve_session_user_id(authorization: str | None) -> str | None:
    rec = _resolve_session_record(authorization)
    return rec["user_id"] if rec else None


def _assert_session_matches_request_tenant(
    request: Request | None,
    session_rec: dict[str, Any],
    *,
    fallback_slug: str = "",
    fallback_role: str = "",
) -> None:
    req_slug = _extract_request_tenant_slug(request)
    if not req_slug:
        return
    role = (session_rec.get("role") or fallback_role or "").strip().upper()
    if role in ("SUPER_ADMIN", "PLATFORM_OPS"):
        return
    sess_slug = _normalize_slug(str(session_rec.get("tenant_slug") or fallback_slug or ""))
    if not sess_slug or sess_slug != req_slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Session bound to '{sess_slug or 'unknown'}' cannot be used on '{req_slug}'.",
        )


def _revoke_all_sessions(user_id: str) -> int:
    keys = [k for k, v in _SESSIONS.items() if v["user_id"] == user_id]
    for k in keys:
        _SESSIONS.pop(k, None)
    return len(keys)


def _sf():
    eng = create_async_engine(
        os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./trucker_local.db"), echo=False
    )
    return eng, async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)


def _redirect_for_role(active_role: str) -> str:
    if active_role in ("CARRIER", "DRIVER"):
        return "/truck-portal"
    if active_role == "ADMIN":
        return "/super-admin"
    return "/shipper-portal"


def _user_dict(u: User, tenant: Tenant | None = None) -> dict[str, Any]:
    uid = str(u.id)
    extras = _USER_EXTRAS.get(uid, {})
    default_active = (
        "ADMIN"
        if u.role == UserRole.SUPER_ADMIN
        else "DRIVER"
        if u.role == UserRole.DRIVER
        else "CARRIER"
        if u.role in (UserRole.CARRIER_ADMIN, UserRole.DISPATCHER)
        else "SHIPPER"
    )
    available = extras.get(
        "available_roles",
        ["CARRIER", "SHIPPER", "BROKER"]
        if tenant and tenant.tenant_type == TenantType.FREIGHT_BROKER
        else [default_active],
    )
    active_role = extras.get("active_role", default_active)
    return {
        "id": uid,
        "email": u.email,
        "phone": u.phone_e164,
        "full_name_ar": u.full_name_ar or u.full_name_en,
        "full_name_en": u.full_name_en,
        "role": u.role.value,
        "active_role": active_role,
        "available_roles": available,
        "avatar_url": getattr(u, "avatar_url", None) or extras.get("avatar_url", ""),
        "bio_en": extras.get("bio_en", ""),
        "bio_ar": extras.get("bio_ar", ""),
        "company_role_title": extras.get("company_role_title", ""),
        "tenant_id": str(u.tenant_id),
        "tenant_slug": tenant.slug if tenant else extras.get("tenant_slug", ""),
        "tenant_name_en": tenant.name_en if tenant else extras.get("tenant_name_en", ""),
        "tenant_name_ar": tenant.name_ar if tenant else extras.get("tenant_name_ar", ""),
        "tenant_type": tenant.tenant_type.value if tenant else extras.get("tenant_type", "SHIPPER"),
        "currency": u.preferred_currency.value,
        "payout_currency": extras.get("payout_currency", u.preferred_currency.value),
        "locale": u.preferred_locale.value,
        "whatsapp_verified": bool(extras.get("whatsapp_verified", False)),
        "two_factor_enabled": bool(extras.get("two_factor_enabled", False)),
        "two_factor_method": extras.get("two_factor_method", "WHATSAPP_OTP"),
        "notification_preferences": extras.get(
            "notification_preferences", {"in_app": True, "whatsapp": True, "email": True}
        ),
        "kyc_verified": bool(tenant.kyc_verified) if tenant else False,
        "onboarding_completed": bool(extras.get("onboarding_completed", False)),
    }


# ==============================================================================
# WhatsApp Cloud API + Twilio Fallback + Sandbox Preview Adapter
# ==============================================================================


def _bilingual_otp_message(code: str, purpose: str) -> tuple[str, str]:
    labels = {
        "LOGIN_2FA": ("login verification", "تأكيد تسجيل الدخول"),
        "PASSWORDLESS_LOGIN": ("WhatsApp instant sign-in", "الدخول السريع عبر واتساب"),
        "PASSWORD_RESET": ("password reset", "إعادة تعيين كلمة المرور"),
        "SENSITIVE_ACTION": ("sensitive security / payout action", "تأكيد إجراء أمني أو مالي حساس"),
        "PHONE_VERIFY": ("WhatsApp number verification", "توثيق رقم واتساب"),
    }
    en_lbl, ar_lbl = labels.get(purpose, ("security verification", "التحقق الأمني"))
    msg_en = f"Trucker OS (trucker-ye.online): Your 6-digit {en_lbl} code is {code}. Valid for 5 minutes."
    msg_ar = f"تراكر أُو إس (trucker-ye.online): رمز {ar_lbl} هو {code}. صالح لمدة 5 دقائق."
    return msg_en, msg_ar


def _dispatch_whatsapp(phone: str, body_text: str) -> tuple[str, str]:
    clean_phone = re.sub(r"[^\d+]", "", phone)
    meta_token = (os.getenv("WHATSAPP_CLOUD_ACCESS_TOKEN") or "").strip()
    meta_phone_id = (os.getenv("WHATSAPP_CLOUD_PHONE_NUMBER_ID") or "").strip()
    meta_ver = (os.getenv("WHATSAPP_CLOUD_API_VERSION") or "v21.0").strip()

    twilio_sid = (os.getenv("TWILIO_ACCOUNT_SID") or "").strip()
    twilio_token = (os.getenv("TWILIO_AUTH_TOKEN") or "").strip()
    twilio_from = (os.getenv("TWILIO_WHATSAPP_FROM") or "").strip()

    # 1. Primary: Meta WhatsApp Cloud API
    if meta_token and meta_phone_id:
        try:
            url = f"https://graph.facebook.com/{meta_ver}/{meta_phone_id}/messages"
            payload = json.dumps(
                {
                    "messaging_product": "whatsapp",
                    "to": clean_phone.lstrip("+"),
                    "type": "text",
                    "text": {"body": body_text},
                },
                ensure_ascii=False,
            ).encode("utf-8")
            req = urllib.request.Request(
                url,
                data=payload,
                headers={
                    "Authorization": f"Bearer {meta_token}",
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                if 200 <= resp.status < 300:
                    return "META_CLOUD_API", "SENT"
        except Exception:
            pass

    # 2. Fallback: Twilio WhatsApp API
    if twilio_sid and twilio_token and twilio_from:
        try:
            url = f"https://api.twilio.com/2010-04-01/Accounts/{twilio_sid}/Messages.json"
            to_wa = clean_phone if clean_phone.startswith("whatsapp:") else f"whatsapp:{clean_phone}"
            from_wa = twilio_from if twilio_from.startswith("whatsapp:") else f"whatsapp:{twilio_from}"
            data = urllib.parse.urlencode({"From": from_wa, "To": to_wa, "Body": body_text}).encode()
            auth_b64 = base64.b64encode(f"{twilio_sid}:{twilio_token}".encode()).decode()
            req = urllib.request.Request(
                url,
                data=data,
                headers={
                    "Authorization": f"Basic {auth_b64}",
                    "Content-Type": "application/x-www-form-urlencoded",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                if 200 <= resp.status < 300:
                    return "TWILIO_WHATSAPP", "FALLBACK_SENT" if meta_token else "SENT"
        except Exception:
            pass

    # 3. Non-production Sandbox Preview Mode
    return "SANDBOX_PREVIEW", "SANDBOX_LOGGED"


def _issue_otp_challenge(
    *, phone: str, identifier: str, purpose: str, user_id: str | None = None, locale: str = "ar"
) -> dict[str, Any]:
    now = time.time()
    norm_phone = phone.strip()

    for rec in _OTP_CHALLENGES.values():
        if (
            not rec["consumed"]
            and rec["phone"] == norm_phone
            and rec["purpose"] == purpose
            and rec["resend_available_at"] > now
        ):
            wait_sec = int(rec["resend_available_at"] - now) + 1
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Please wait {wait_sec}s before requesting another WhatsApp OTP.",
            )

    recent = [t for t in _PHONE_RATE_LIMIT.get(norm_phone, []) if now - t < RATE_LIMIT_WINDOW_SECONDS]
    if len(recent) >= RATE_LIMIT_MAX_SENDS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many OTP requests for this WhatsApp number. Try again in 15 minutes.",
        )
    recent.append(now)
    _PHONE_RATE_LIMIT[norm_phone] = recent

    code = f"{secrets.randbelow(900000) + 100000}"
    challenge_id = f"otp_{secrets.token_urlsafe(12)}"
    msg_en, msg_ar = _bilingual_otp_message(code, purpose)
    outbound = f"{msg_en}\n\n{msg_ar}" if locale == "en" else f"{msg_ar}\n\n{msg_en}"

    _OTP_CHALLENGES[challenge_id] = {
        "challenge_id": challenge_id,
        "user_id": user_id,
        "phone": norm_phone,
        "identifier": identifier.lower().strip(),
        "purpose": purpose,
        "code_hash": _hmac_hex(f"{challenge_id}:{code}"),
        "attempts": 0,
        "max_attempts": OTP_MAX_ATTEMPTS,
        "created_at": now,
        "expires_at": now + OTP_TTL_SECONDS,
        "resend_available_at": now + OTP_RESEND_COOLDOWN_SECONDS,
        "consumed": False,
    }

    provider, delivery_status = _dispatch_whatsapp(norm_phone, outbound)
    from apps.api_python.accounting_auth import is_production_env

    is_prod_strict = is_production_env()
    if is_prod_strict and provider == "SANDBOX_PREVIEW":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="OTP delivery provider is not configured in production.",
        )
    payload: dict[str, Any] = {
        "challenge_id": challenge_id,
        "purpose": purpose,
        "masked_destination": _mask_phone(norm_phone),
        "expires_in_seconds": OTP_TTL_SECONDS,
        "resend_cooldown_seconds": OTP_RESEND_COOLDOWN_SECONDS,
        "delivery_provider": provider,
        "delivery_status": delivery_status,
    }
    if provider == "SANDBOX_PREVIEW" and not is_prod_strict:
        payload["sandbox_otp"] = code
        payload["message_preview_en"] = msg_en
        payload["message_preview_ar"] = msg_ar
    return payload


def _verify_otp_challenge(
    challenge_id: str, otp_code: str, expected_purpose: str | None = None
) -> tuple[dict[str, Any], str]:
    rec = _OTP_CHALLENGES.get(challenge_id.strip())
    if not rec or rec["consumed"]:
        raise HTTPException(status_code=400, detail="Invalid or already used OTP challenge.")
    if expected_purpose and rec["purpose"] != expected_purpose:
        raise HTTPException(status_code=400, detail="OTP challenge purpose mismatch.")
    if time.time() > rec["expires_at"]:
        rec["consumed"] = True
        raise HTTPException(status_code=400, detail="OTP code expired. Please request a new code.")
    if rec["attempts"] >= rec["max_attempts"]:
        rec["consumed"] = True
        raise HTTPException(status_code=429, detail="Maximum OTP attempts exceeded.")

    candidate = _hmac_hex(f"{rec['challenge_id']}:{otp_code.strip()}")
    if not hmac.compare_digest(candidate, rec["code_hash"]):
        rec["attempts"] += 1
        remaining = max(0, rec["max_attempts"] - rec["attempts"])
        if remaining == 0:
            rec["consumed"] = True
        raise HTTPException(
            status_code=400, detail=f"Incorrect 6-digit OTP. {remaining} attempt(s) remaining."
        )

    rec["consumed"] = True
    verified_token = f"vtok_{secrets.token_urlsafe(24)}"
    _VERIFIED_TOKENS[_hmac_hex(verified_token)] = {
        "user_id": rec["user_id"],
        "phone": rec["phone"],
        "identifier": rec["identifier"],
        "purpose": rec["purpose"],
        "expires_at": time.time() + ACTION_TOKEN_TTL_SECONDS,
        "consumed": False,
    }
    return rec, verified_token


def _consume_verified_token(
    token: str, expected_purpose: str, user_id: str | None = None
) -> dict[str, Any]:
    if not token:
        raise HTTPException(
            status_code=403, detail="WhatsApp 2FA verification token is required for this action."
        )
    rec = _VERIFIED_TOKENS.get(_hmac_hex(token.strip()))
    if not rec or rec["consumed"] or time.time() > rec["expires_at"]:
        raise HTTPException(
            status_code=403, detail="Verification token invalid or expired. Please verify again."
        )
    if rec["purpose"] != expected_purpose:
        raise HTTPException(status_code=403, detail="Verification token purpose mismatch.")
    if user_id and rec.get("user_id") and rec["user_id"] != user_id:
        raise HTTPException(status_code=403, detail="Verification token user mismatch.")
    rec["consumed"] = True
    return rec


def _avatar_dir() -> Path:
    configured = (os.getenv("AVATAR_UPLOAD_DIR") or "").strip()
    base = Path(configured).resolve() if configured else (Path.cwd() / ".uploads" / "avatars").resolve()
    base.mkdir(parents=True, exist_ok=True)
    return base


def _detect_image_mime(raw: bytes) -> str | None:
    if len(raw) < 12:
        return None
    if raw[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if raw[:4] == b"\x89PNG":
        return "image/png"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return None


# ==============================================================================
# Pydantic v2 Request Schemas
# ==============================================================================


def _is_2fa_enabled() -> bool:
    return (os.getenv("TRUCKER_ENABLE_2FA") or "").strip().lower() == "true"


class RegisterReq(BaseModel):
    track: Literal[
        "TRUCKER",
        "FLEET",
        "SHIPPER",
        "HYBRID",
        "NGO_HUMANITARIAN",
        "CUSTOMS_BROKER",
        "SEA_CARRIER_LINE",
        "AIR_CARRIER_CARGO",
        "WAREHOUSE_OPERATOR",
    ] = "SHIPPER"
    full_name_ar: str = Field(..., min_length=2, max_length=160)
    full_name_en: str = Field(default="", max_length=160)
    email: str = Field(..., min_length=4, max_length=200)
    phone: str = Field(..., min_length=7, max_length=32)
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str | None = Field(default=None, max_length=128)
    company_name_en: str = Field(default="", max_length=180)
    company_name_ar: str = Field(default="", max_length=180)
    tenant_slug: str = Field(default="", max_length=80)
    commercial_reg_id: str = Field(default="", max_length=80)
    home_hub_code: str = Field(default="YE-ADE", max_length=16)
    currency: str = Field(default="USD")
    payout_currency: str = Field(default="USD")
    locale: Literal["ar", "en"] = "ar"
    enable_whatsapp_2fa: bool = False


class LoginReq(BaseModel):
    identifier: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)
    tenant_slug: str = ""
    locale: Literal["ar", "en"] = "ar"


class SwitchRoleReq(BaseModel):
    active_role: Literal["SHIPPER", "CARRIER", "DRIVER", "BROKER", "ADMIN"]


class ProfileUpdateReq(BaseModel):
    full_name_ar: str | None = None
    full_name_en: str | None = None
    email: str | None = None
    phone: str | None = None
    bio_en: str | None = None
    bio_ar: str | None = None
    company_role_title: str | None = None
    locale: Literal["ar", "en"] | None = None
    currency: str | None = None
    payout_currency: str | None = None
    notification_preferences: dict[str, bool] | None = None
    onboarding_completed: bool | None = None
    new_password: str = ""
    action_verification_token: str = ""


class ForgotPasswordReq(BaseModel):
    identifier: str = Field(..., min_length=3)
    locale: Literal["ar", "en"] = "ar"


class VerifyResetReq(BaseModel):
    challenge_id: str = Field(..., min_length=4)
    otp_code: str = Field(..., pattern=r"^\d{6}$")


class ResetPasswordReq(BaseModel):
    reset_token: str = Field(..., min_length=8)
    new_password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)


class Send2FAReq(BaseModel):
    purpose: Literal[
        "LOGIN_2FA", "PASSWORDLESS_LOGIN", "PASSWORD_RESET", "SENSITIVE_ACTION", "PHONE_VERIFY"
    ] = "SENSITIVE_ACTION"
    identifier: str = ""
    phone: str = ""
    locale: Literal["ar", "en"] = "ar"


class Verify2FAReq(BaseModel):
    challenge_id: str = Field(..., min_length=4)
    otp_code: str = Field(..., pattern=r"^\d{6}$")
    purpose: str | None = None


class Toggle2FAReq(BaseModel):
    enabled: bool
    action_verification_token: str = ""


# ==============================================================================
# Tenant Slug Check & Avatar Media Endpoints
# ==============================================================================


@router.get("/tenants/check-slug")
async def check_tenant_slug(slug: str = Query(..., min_length=1)):
    normalized = _normalize_slug(slug)
    if len(normalized) < 3:
        return {
            "available": False,
            "normalized_slug": normalized,
            "reason": "Slug must be at least 3 characters.",
        }
    if normalized in RESERVED_SLUGS:
        return {
            "available": False,
            "normalized_slug": normalized,
            "reason": "Slug is reserved by Trucker OS system routes.",
            "suggestions": [f"{normalized}-ye", f"{normalized}-freight"],
        }
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        existing = await db.scalar(select(Tenant).where(Tenant.slug == normalized))
    await eng.dispose()
    if existing:
        return {
            "available": False,
            "normalized_slug": normalized,
            "reason": "This organization slug is already taken.",
            "suggestions": [f"{normalized}-ye", f"{normalized}-gcc"],
        }
    return {"available": True, "normalized_slug": normalized}


@router.get("/media/avatars/{file_name}")
async def serve_avatar(file_name: str):
    if not re.fullmatch(r"av_[a-f0-9]{24}\.(jpg|png|webp)", file_name):
        raise HTTPException(status_code=404, detail="Avatar not found.")
    base = _avatar_dir()
    resolved = (base / file_name).resolve()
    if not str(resolved).startswith(str(base) + os.sep) or not resolved.exists():
        raise HTTPException(status_code=404, detail="Avatar not found.")
    ext = resolved.suffix.lower()
    mime = "image/png" if ext == ".png" else "image/webp" if ext == ".webp" else "image/jpeg"
    return Response(
        content=resolved.read_bytes(),
        media_type=mime,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )


# ==============================================================================
# Auth, Registration, Login, Logout, Session & Role Switching
# ==============================================================================


@router.post("/auth/register", status_code=status.HTTP_201_CREATED)
async def register_user(p: RegisterReq):
    if p.confirm_password is not None and p.confirm_password != p.password:
        raise HTTPException(status_code=400, detail="Passwords do not match.")
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)

    email = p.email.lower().strip()
    phone = p.phone.strip()

    async with sf() as db:
        exists = await db.scalar(
            select(User).where(or_(User.email == email, User.phone_e164 == phone))
        )
        if exists:
            await eng.dispose()
            raise HTTPException(
                status_code=409, detail="Email or WhatsApp phone already registered."
            )

        if p.track == "TRUCKER":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.OWNER_OPERATOR,
                "OWNER_OPERATOR",
                UserRole.DRIVER,
                "DRIVER",
                ["DRIVER", "CARRIER"],
            )
        elif p.track == "FLEET":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.CARRIER_FLEET,
                "CARRIER_FLEET",
                UserRole.CARRIER_ADMIN,
                "CARRIER",
                ["CARRIER", "DRIVER"],
            )
        elif p.track == "HYBRID":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.FREIGHT_BROKER,
                "FREIGHT_FORWARDER_3PL",
                UserRole.BROKER_AGENT,
                "CARRIER",
                ["CARRIER", "SHIPPER", "BROKER"],
            )
        elif p.track == "NGO_HUMANITARIAN":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.NGO_HUMANITARIAN,
                "UN_NGO_HUMANITARIAN",
                UserRole.NGO_ADMIN,
                "NGO",
                ["NGO", "SHIPPER"],
            )
        elif p.track == "CUSTOMS_BROKER":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.CUSTOMS_BROKER,
                "CUSTOMS_BROKER",
                UserRole.CUSTOMS_BROKER,
                "CUSTOMS_BROKER",
                ["CUSTOMS_BROKER"],
            )
        elif p.track == "SEA_CARRIER_LINE":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.SEA_CARRIER_LINE,
                "SEA_CARRIER_LINE",
                UserRole.CARRIER_ADMIN,
                "CARRIER",
                ["CARRIER"],
            )
        elif p.track == "AIR_CARRIER_CARGO":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.AIR_CARRIER_CARGO,
                "AIR_CARRIER_CARGO",
                UserRole.CARRIER_ADMIN,
                "CARRIER",
                ["CARRIER"],
            )
        elif p.track == "WAREHOUSE_OPERATOR":
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.WAREHOUSE_OPERATOR,
                "WAREHOUSE_OPERATOR",
                UserRole.WAREHOUSE_MANAGER,
                "SHIPPER",
                ["SHIPPER"],
            )
        else:
            t_type, canonical_t, u_role, active_role, avail_roles = (
                TenantType.SHIPPER_ENTERPRISE,
                "SHIPPER_COMMERCIAL",
                UserRole.SHIPPER_ADMIN,
                "SHIPPER",
                ["SHIPPER"],
            )

        company_en = p.company_name_en.strip() or p.company_name_ar.strip() or p.full_name_en or p.full_name_ar
        company_ar = p.company_name_ar.strip() or p.full_name_ar.strip()
        slug = _normalize_slug(p.tenant_slug or company_en)
        if len(slug) < 3 or slug in RESERVED_SLUGS:
            slug = f"org-{uuid.uuid4().hex[:6]}"
        existing_t = await db.scalar(select(Tenant).where(Tenant.slug == slug))
        if existing_t:
            slug = f"{slug}-{uuid.uuid4().hex[:4]}"

        pref_currency = CurrencyCode(p.currency) if p.currency in CurrencyCode._value2member_map_ else CurrencyCode.USD
        pref_locale = LocaleCode.EN if p.locale == "en" else LocaleCode.AR

        tenant = Tenant(
            id=uuid.uuid4(),
            slug=slug,
            name_en=company_en,
            name_ar=company_ar,
            tenant_type=t_type,
            canonical_tenant_type=canonical_t,
            default_currency=pref_currency,
            default_locale=pref_locale,
            kyc_verified=False,
            is_active=True,
            branding_config={
                "primary_color": "#d97706" if p.track == "HYBRID" else "#f59e0b",
                "accent_color": "#10b981",
                "commercial_reg_id": p.commercial_reg_id.strip(),
            },
        )
        db.add(tenant)
        await db.flush()

        u = User(
            id=uuid.uuid4(),
            tenant_id=tenant.id,
            email=email,
            phone_e164=phone,
            password_hash=_hash_password_scrypt(p.password),
            full_name_en=p.full_name_en.strip() or p.full_name_ar.strip(),
            full_name_ar=p.full_name_ar.strip(),
            role=u_role,
            preferred_locale=pref_locale,
            preferred_currency=pref_currency,
            is_active=True,
        )
        db.add(u)
        await db.commit()

        isolated_db_name: str | None = None
        db_url_env = os.getenv("DATABASE_URL", "").strip().lower()
        if db_url_env.startswith("postgresql") or db_url_env.startswith("postgres://"):
            try:
                from datetime import datetime, timezone
                from apps.api_python.pg_platform_router import _write_tenant_seed_to_isolated_db

                prov = await provision_isolated_postgres_db(slug)
                isolated_db_name = prov["db_name"]
                now_iso = datetime.now(timezone.utc).isoformat()
                cfg = TenantDbConfig(
                    tenant_slug=slug,
                    tenant_id=str(tenant.id),
                    isolation_mode="ISOLATED_LOCAL_DB",
                    db_engine="postgresql",
                    isolated_db_path=prov["db_name"],
                    encrypted_dsn=prov["encrypted_dsn"],
                    external_dsn_masked=prov["masked_dsn"],
                    subdomain=slug,
                    custom_domain=None,
                    home_config_json="{}",
                    last_health_status="HEALTHY",
                    last_health_checked_at=now_iso,
                    last_health_latency_ms=1,
                    last_health_message=f"Isolated PostgreSQL DB '{prov['db_name']}' provisioned ({prov['tables_count']} tables).",
                    is_test_data=False,
                )
                db.add(cfg)
                await db.commit()
                await _write_tenant_seed_to_isolated_db(cfg, tenant, user_obj=u)
            except Exception:
                # Preserve registration if isolated DB helper is unavailable in a non-PG test harness
                isolated_db_name = get_pg_tenant_db_name(slug)

        uid = str(u.id)
        two_factor_active = bool(p.enable_whatsapp_2fa) if _is_2fa_enabled() else False
        _USER_EXTRAS[uid] = {
            "active_role": active_role,
            "available_roles": avail_roles,
            "payout_currency": p.payout_currency,
            "two_factor_enabled": two_factor_active,
            "two_factor_method": "WHATSAPP_OTP" if two_factor_active else "NONE",
            "whatsapp_verified": False,
            "onboarding_completed": False,
            "notification_preferences": {"in_app": True, "whatsapp": True, "email": True},
        }
        token = _create_session(
            uid,
            tenant_id=str(tenant.id),
            tenant_slug=slug,
            tenant_type=canonical_t,
            role=u_role.value,
        )
        payload = {
            "authenticated": True,
            "requires_2fa": False,
            "access_token": token,
            "user": _user_dict(u, tenant),
            "isolated_db_name": isolated_db_name,
            "subdomain": f"{slug}.trucker-ye.online",
            "redirect_path": _redirect_for_role(active_role),
        }
    await eng.dispose()
    return payload


@router.post("/auth/login")
async def login_user(p: LoginReq, request: Request):
    scoped_slug = _extract_request_tenant_slug(request, p.tenant_slug)
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    ident = p.identifier.lower().strip()
    async with sf() as db:
        u = await db.scalar(
            select(User).where(or_(User.email == ident, User.phone_e164 == p.identifier.strip()))
        )
        client_ip = request.client.host if request.client else "unknown"
        rl_key = f"login:{ident}@{client_ip}"
        now_ts = time.time()
        recent_fails = [t for t in _PHONE_RATE_LIMIT.get(rl_key, []) if now_ts - t < 900]
        if len(recent_fails) >= 10:
            await eng.dispose()
            raise HTTPException(
                status_code=429,
                detail="Too many failed login attempts. Please wait 15 minutes before retrying.",
            )
        if u is not None and not u.is_active:
            await eng.dispose()
            raise HTTPException(status_code=403, detail="Account is deactivated.")
        if not u or not _verify_password_scrypt(p.password, u.password_hash):
            recent_fails.append(now_ts)
            _PHONE_RATE_LIMIT[rl_key] = recent_fails
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Invalid email/phone or password.")
        _PHONE_RATE_LIMIT.pop(rl_key, None)
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        if (
            scoped_slug
            and u.role != UserRole.SUPER_ADMIN
            and (not tenant or _normalize_slug(tenant.slug) != scoped_slug)
        ):
            await eng.dispose()
            raise HTTPException(
                status_code=403,
                detail=f"Account does not belong to organization '{scoped_slug}'.",
            )

        uid = str(u.id)
        extras = _USER_EXTRAS.get(uid, {})
        if _is_2fa_enabled() and extras.get("two_factor_enabled"):
            two_factor_method = extras.get("two_factor_method", "WHATSAPP_OTP")
            meta_configured = bool(
                (os.getenv("WHATSAPP_CLOUD_ACCESS_TOKEN") or "").strip()
                and (os.getenv("WHATSAPP_CLOUD_PHONE_NUMBER_ID") or "").strip()
            )
            twilio_configured = bool(
                (os.getenv("TWILIO_ACCOUNT_SID") or "").strip()
                and (os.getenv("TWILIO_AUTH_TOKEN") or "").strip()
                and (os.getenv("TWILIO_WHATSAPP_FROM") or "").strip()
            )
            allow_sandbox_2fa = os.getenv("ALLOW_SANDBOX_LOGIN_2FA", "").strip().lower() == "true"
            if two_factor_method != "WHATSAPP_OTP" or meta_configured or twilio_configured or allow_sandbox_2fa:
                challenge = _issue_otp_challenge(
                    phone=u.phone_e164,
                    identifier=u.email,
                    purpose="LOGIN_2FA",
                    user_id=uid,
                    locale=p.locale,
                )
                await eng.dispose()
                return {"authenticated": False, "requires_2fa": True, "challenge": challenge}

        tenant_type_val = (
            getattr(tenant, "canonical_tenant_type", None)
            or (tenant.tenant_type.value if tenant else "")
        )
        token = _create_session(
            uid,
            tenant_id=str(u.tenant_id) if u.tenant_id else "",
            tenant_slug=tenant.slug if tenant else "",
            tenant_type=str(tenant_type_val),
            role=u.role.value,
        )
        ud = _user_dict(u, tenant)
        res = {
            "authenticated": True,
            "requires_2fa": False,
            "access_token": token,
            "user": ud,
            "session_scope": {
                "tenant_id": str(u.tenant_id) if u.tenant_id else "",
                "tenant_slug": tenant.slug if tenant else "",
                "tenant_type": str(tenant_type_val),
                "role": u.role.value,
            },
            "redirect_path": _redirect_for_role(ud["active_role"]),
        }
    await eng.dispose()
    return res


@router.post("/auth/logout")
async def logout_user(authorization: str | None = Header(default=None)):
    if authorization and authorization.lower().startswith("bearer "):
        _SESSIONS.pop(_hmac_hex(authorization[7:].strip()), None)
    return {"logged_out": True}


@router.get("/auth/me")
async def get_current_user(request: Request, authorization: str | None = Header(default=None)):
    rec = _resolve_session_record(authorization)
    if not rec:
        raise HTTPException(status_code=401, detail="Not authenticated.")
    uid = rec["user_id"]
    eng, sf = _sf()
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Session user not found.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        _assert_session_matches_request_tenant(
            request,
            rec,
            fallback_slug=tenant.slug if tenant else "",
            fallback_role=u.role.value,
        )
        ud = _user_dict(u, tenant)
        tenant_type_val = (
            getattr(tenant, "canonical_tenant_type", None)
            or (tenant.tenant_type.value if tenant else "")
        )
    await eng.dispose()
    return {
        "authenticated": True,
        "user": ud,
        "session_scope": {
            "tenant_id": str(u.tenant_id) if u.tenant_id else "",
            "tenant_slug": tenant.slug if tenant else "",
            "tenant_type": str(tenant_type_val),
            "role": u.role.value,
        },
        "redirect_path": _redirect_for_role(ud["active_role"]),
    }


@router.post("/auth/refresh")
@router.post("/auth/session/refresh")
async def refresh_session_token(
    request: Request,
    authorization: str | None = Header(default=None),
):
    rec = _resolve_session_record(authorization)
    if not rec:
        raise HTTPException(status_code=401, detail="Session expired or not authenticated.")
    uid = rec["user_id"]
    eng, sf = _sf()
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
        if not u or not u.is_active:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Session user inactive or not found.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        _assert_session_matches_request_tenant(
            request,
            rec,
            fallback_slug=tenant.slug if tenant else "",
            fallback_role=u.role.value,
        )
        tenant_type_val = (
            getattr(tenant, "canonical_tenant_type", None)
            or (tenant.tenant_type.value if tenant else "")
        )
        if authorization and authorization.lower().startswith("bearer "):
            _SESSIONS.pop(_hmac_hex(authorization[7:].strip()), None)
        fresh_token = _create_session(
            str(u.id),
            tenant_id=str(u.tenant_id) if u.tenant_id else "",
            tenant_slug=tenant.slug if tenant else "",
            tenant_type=str(tenant_type_val),
            role=u.role.value,
        )
        ud = _user_dict(u, tenant)
    await eng.dispose()
    return {
        "refreshed": True,
        "access_token": fresh_token,
        "user": ud,
        "session_scope": {
            "tenant_id": str(u.tenant_id) if u.tenant_id else "",
            "tenant_slug": tenant.slug if tenant else "",
            "tenant_type": str(tenant_type_val),
            "role": u.role.value,
        },
    }


@router.post("/auth/switch-role")
async def switch_active_role(p: SwitchRoleReq, authorization: str | None = Header(default=None)):
    uid = _resolve_session_user_id(authorization)
    if not uid:
        raise HTTPException(status_code=401, detail="Authentication required.")
    extras = _USER_EXTRAS.setdefault(uid, {})
    allowed = extras.get("available_roles")
    if not allowed:
        # Derive strictly from persisted DB User/Tenant record (never default single-type tenants to multi-role!)
        eng, sf = _sf()
        async with sf() as db:
            u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
            if not u:
                await eng.dispose()
                raise HTTPException(status_code=404, detail="User not found.")
            tenant = (
                await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
                if u.tenant_id
                else None
            )
            tt_raw = (
                (tenant.canonical_tenant_type or tenant.tenant_type.value)
                if tenant
                else u.role.value
            )
            tt = str(tt_raw or "").upper()
            if tt in ("PLATFORM_SUPER_ADMIN", "PLATFORM_OPERATOR", "FREIGHT_FORWARDER_3PL", "HYBRID"):
                allowed = ["SHIPPER", "CARRIER", "BROKER", "NGO"]
            elif tt in ("UN_NGO_HUMANITARIAN", "NGO_HUMANITARIAN", "UN_NGO"):
                allowed = ["NGO"]
            elif tt in ("SHIPPER_COMMERCIAL", "SHIPPER", "SHIPPER_ENTERPRISE", "TRADER_WHOLESALER"):
                allowed = ["SHIPPER"]
            elif tt in ("WAREHOUSE_OPERATOR", "WAREHOUSE_3PL"):
                allowed = ["WAREHOUSE"]
            elif tt == "CUSTOMS_BROKER":
                allowed = ["CUSTOMS_BROKER"]
            else:
                allowed = ["CARRIER"]
        await eng.dispose()
        extras["available_roles"] = allowed
    if p.active_role not in allowed:
        raise HTTPException(status_code=403, detail="Role not available for this account.")
    extras["active_role"] = p.active_role
    return {"active_role": p.active_role, "redirect_path": _redirect_for_role(p.active_role)}


# ==============================================================================
# User Profile & Cropped Avatar Upload
# ==============================================================================


@router.post("/auth/profile/update")
async def update_profile(p: ProfileUpdateReq, authorization: str | None = Header(default=None)):
    uid = _resolve_session_user_id(authorization)
    if not uid:
        raise HTTPException(status_code=401, detail="Authentication required.")
    extras = _USER_EXTRAS.setdefault(uid, {})
    is_sensitive = bool(p.new_password) or (
        bool(p.payout_currency) and p.payout_currency != extras.get("payout_currency")
    )
    if p.email or p.phone:
        is_sensitive = True
    if is_sensitive:
        _consume_verified_token(p.action_verification_token, "SENSITIVE_ACTION", user_id=uid)

    eng, sf = _sf()
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="User not found.")
        if p.full_name_ar:
            u.full_name_ar = p.full_name_ar.strip()
        if p.full_name_en:
            u.full_name_en = p.full_name_en.strip()
        identity_changed = False
        if p.email and "@" in p.email:
            new_email = p.email.lower().strip()
            if new_email != (u.email or "").lower():
                dup_email = await db.scalar(
                    select(User).where(User.email == new_email, User.id != u.id)
                )
                if dup_email:
                    await eng.dispose()
                    raise HTTPException(status_code=409, detail="Email address is already in use.")
                u.email = new_email
                identity_changed = True
        if p.phone and len(p.phone.strip()) >= 7:
            new_phone = p.phone.strip()
            if new_phone != u.phone_e164:
                dup_phone = await db.scalar(
                    select(User).where(User.phone_e164 == new_phone, User.id != u.id)
                )
                if dup_phone:
                    await eng.dispose()
                    raise HTTPException(status_code=409, detail="Phone number is already in use.")
                u.phone_e164 = new_phone
                extras["whatsapp_verified"] = False
                identity_changed = True
        if identity_changed or p.new_password:
            for tok, owner in list(_SESSIONS.items()):
                if owner == uid:
                    _SESSIONS.pop(tok, None)
        if p.locale:
            u.preferred_locale = LocaleCode.EN if p.locale == "en" else LocaleCode.AR
        if p.currency and p.currency in CurrencyCode._value2member_map_:
            u.preferred_currency = CurrencyCode(p.currency)
        if p.bio_en is not None:
            extras["bio_en"] = p.bio_en.strip()
        if p.bio_ar is not None:
            extras["bio_ar"] = p.bio_ar.strip()
        if p.company_role_title is not None:
            extras["company_role_title"] = p.company_role_title.strip()
        if p.payout_currency:
            extras["payout_currency"] = p.payout_currency
        if p.notification_preferences is not None:
            extras["notification_preferences"] = p.notification_preferences
        if p.onboarding_completed is not None:
            extras["onboarding_completed"] = p.onboarding_completed
        if p.new_password:
            if len(p.new_password) < 8:
                await eng.dispose()
                raise HTTPException(status_code=400, detail="New password must be at least 8 characters.")
            u.password_hash = _hash_password_scrypt(p.new_password)
        await db.commit()
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        res = _user_dict(u, tenant)
    await eng.dispose()
    return res


@router.post("/auth/profile/avatar")
async def upload_profile_avatar(
    avatar: UploadFile = File(...),
    authorization: str | None = Header(default=None),
):
    uid = _resolve_session_user_id(authorization)
    if not uid:
        raise HTTPException(status_code=401, detail="Authentication required.")
    raw = await avatar.read()
    if len(raw) == 0 or len(raw) > MAX_AVATAR_BYTES:
        raise HTTPException(status_code=400, detail="Avatar image must be non-empty and <= 2 MB.")
    mime = _detect_image_mime(raw)
    if not mime or mime not in ALLOWED_IMAGE_MIMES:
        raise HTTPException(status_code=400, detail="Only valid JPEG, PNG, or WebP images are permitted.")
    ext = ALLOWED_IMAGE_MIMES[mime]
    file_name = f"av_{secrets.token_hex(12)}{ext}"
    base = _avatar_dir()
    resolved = (base / file_name).resolve()
    if not str(resolved).startswith(str(base) + os.sep):
        raise HTTPException(status_code=400, detail="Invalid upload path.")
    resolved.write_bytes(raw)
    avatar_url = f"/api/v2/media/avatars/{file_name}"

    eng, sf = _sf()
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
        if u:
            _USER_EXTRAS.setdefault(uid, {})["avatar_url"] = avatar_url
            if hasattr(u, "avatar_url"):
                u.avatar_url = avatar_url
                await db.commit()
            tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
            ud = _user_dict(u, tenant)
        else:
            ud = None
    await eng.dispose()
    return {"avatar_url": avatar_url, "mime_type": mime, "user": ud}


# ==============================================================================
# 3-Step Self-Service Password Reset
# ==============================================================================


@router.post("/auth/password/forgot")
async def forgot_password(p: ForgotPasswordReq):
    eng, sf = _sf()
    ident = p.identifier.lower().strip()
    async with sf() as db:
        u = await db.scalar(
            select(User).where(or_(User.email == ident, User.phone_e164 == p.identifier.strip()))
        )
        if not u:
            await eng.dispose()
            # SEC-021: Uniform response prevents account enumeration
            return {
                "sent": True,
                "message": "If an account matches that identifier, a verification code has been dispatched.",
            }
        challenge = _issue_otp_challenge(
            phone=u.phone_e164,
            identifier=u.email,
            purpose="PASSWORD_RESET",
            user_id=str(u.id),
            locale=p.locale,
        )
    await eng.dispose()
    return {"sent": True, **challenge}


@router.post("/auth/password/verify-reset")
async def verify_password_reset_otp(p: VerifyResetReq):
    rec, reset_token = _verify_otp_challenge(
        p.challenge_id, p.otp_code, expected_purpose="PASSWORD_RESET"
    )
    return {"verified": True, "reset_token": reset_token, "identifier": rec["identifier"]}


@router.post("/auth/password/reset")
async def execute_password_reset(p: ResetPasswordReq):
    if p.new_password != p.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match.")
    rec = _consume_verified_token(p.reset_token, "PASSWORD_RESET")
    eng, sf = _sf()
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(rec["user_id"])))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="Account not found.")
        u.password_hash = _hash_password_scrypt(p.new_password)
        await db.commit()
        revoked = _revoke_all_sessions(str(u.id))
    await eng.dispose()
    return {"reset": True, "sessions_revoked": revoked}


# ==============================================================================
# WhatsApp 2FA / OTP Engine Endpoints
# ==============================================================================


@router.post("/auth/2fa/send")
async def send_whatsapp_2fa(
    p: Send2FAReq,
    request: Request,
    authorization: str | None = Header(default=None),
):
    if not _is_2fa_enabled():
        raise HTTPException(
            status_code=503,
            detail="Two-factor authentication is currently disabled until provider tokens are configured.",
        )
    client_ip = request.client.host if request.client else "unknown"
    ip_key = f"otp_ip:{client_ip}"
    now_ts = time.time()
    recent_ip = [t for t in _PHONE_RATE_LIMIT.get(ip_key, []) if now_ts - t < 900]
    if len(recent_ip) >= 20:
        raise HTTPException(status_code=429, detail="Too many OTP requests from this IP address.")
    recent_ip.append(now_ts)
    _PHONE_RATE_LIMIT[ip_key] = recent_ip
    uid = _resolve_session_user_id(authorization)
    eng, sf = _sf()
    async with sf() as db:
        u: User | None = None
        if uid:
            u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
        if not u and (p.identifier or p.phone):
            ident = (p.identifier or p.phone).strip()
            u = await db.scalar(
                select(User).where(or_(User.email == ident.lower(), User.phone_e164 == ident))
            )
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="No matching account found.")
        result = _issue_otp_challenge(
            phone=u.phone_e164,
            identifier=u.email,
            purpose=p.purpose,
            user_id=str(u.id),
            locale=p.locale,
        )
    await eng.dispose()
    return result


@router.post("/auth/2fa/verify")
async def verify_whatsapp_2fa(p: Verify2FAReq):
    if not _is_2fa_enabled():
        raise HTTPException(
            status_code=503,
            detail="Two-factor authentication is currently disabled until provider tokens are configured.",
        )
    rec, verified_token = _verify_otp_challenge(
        p.challenge_id, p.otp_code, expected_purpose=p.purpose
    )
    uid = rec.get("user_id")
    if rec["purpose"] in ("LOGIN_2FA", "PASSWORDLESS_LOGIN") and uid:
        eng, sf = _sf()
        async with sf() as db:
            u = await db.scalar(select(User).where(User.id == uuid.UUID(uid)))
            tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id)) if u else None
            if not u:
                await eng.dispose()
                raise HTTPException(status_code=404, detail="Account not found.")
            _USER_EXTRAS.setdefault(uid, {})["whatsapp_verified"] = True
            token = _create_session(
                uid,
                tenant_id=str(u.tenant_id),
                tenant_slug=tenant.slug if tenant else "",
                role=u.role.value,
            )
            ud = _user_dict(u, tenant)
        await eng.dispose()
        return {
            "verified": True,
            "authenticated": True,
            "access_token": token,
            "user": ud,
            "redirect_path": _redirect_for_role(ud["active_role"]),
        }

    if rec["purpose"] == "PHONE_VERIFY" and uid:
        _USER_EXTRAS.setdefault(uid, {})["whatsapp_verified"] = True

    return {
        "verified": True,
        "purpose": rec["purpose"],
        "action_verification_token": verified_token,
    }


@router.post("/auth/2fa/toggle")
async def toggle_whatsapp_2fa(p: Toggle2FAReq, authorization: str | None = Header(default=None)):
    if not _is_2fa_enabled():
        raise HTTPException(
            status_code=503,
            detail="Two-factor authentication is currently disabled until provider tokens are configured.",
        )
    uid = _resolve_session_user_id(authorization)
    if not uid:
        raise HTTPException(status_code=401, detail="Authentication required.")
    if not p.enabled:
        _consume_verified_token(p.action_verification_token, "SENSITIVE_ACTION", user_id=uid)
    extras = _USER_EXTRAS.setdefault(uid, {})
    extras["two_factor_enabled"] = p.enabled
    extras["two_factor_method"] = "WHATSAPP_OTP" if p.enabled else "NONE"
    return {
        "two_factor_enabled": extras["two_factor_enabled"],
        "two_factor_method": extras["two_factor_method"],
    }


# ==============================================================================
# Wave 3 A5: Pure-Stdlib Host-Bound WebAuthn Passkeys (Zero External Deps)
# ==============================================================================

WEBAUTHN_CHALLENGE_TTL_SECONDS = 300
_WEBAUTHN_USED_NONCES: dict[str, float] = {}


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(val: str) -> bytes:
    cleaned = (val or "").strip().replace("-", "+").replace("_", "/")
    pad = (-len(cleaned)) % 4
    if pad:
        cleaned += "=" * pad
    return base64.b64decode(cleaned)


def _resolve_webauthn_rp_id(request: Request | None, explicit_rp_id: str = "") -> str:
    """Bind WebAuthn relying-party ID strictly to the current HTTP Host/subdomain."""
    host_rp = ""
    if request is not None:
        raw_host = (
            request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
        ).split(",")[0].strip().lower()
        host_rp = raw_host.split(":")[0].strip()
    if not host_rp or host_rp in ("testserver", ""):
        host_rp = "trucker-ye.online"

    req_rp = (explicit_rp_id or "").strip().lower().split(":")[0]
    if req_rp and req_rp != host_rp:
        # In local TestClient where default host is `testserver`, honor explicit_rp_id ONLY if header wasn't a real host
        raw_hdr = ""
        if request is not None:
            raw_hdr = (
                request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
            ).split(",")[0].strip().lower().split(":")[0]
        if raw_hdr and raw_hdr != "testserver":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"WebAuthn RP_ID mismatch: host '{host_rp}' does not match '{req_rp}'.",
            )
        return req_rp
    return host_rp


def _generate_passkey_challenge(
    *,
    tenant_id: str,
    rp_id: str,
    user_email: str,
    purpose: str = "login",
    ttl_seconds: int = WEBAUTHN_CHALLENGE_TTL_SECONDS,
) -> dict[str, Any]:
    nonce = secrets.token_urlsafe(24)
    expires_at = int(time.time()) + ttl_seconds
    tid_norm = str(tenant_id).strip().lower()
    rp_norm = str(rp_id).strip().lower()
    email_norm = str(user_email).strip().lower()
    payload_str = f"{nonce}|{tid_norm}|{rp_norm}|{email_norm}|{purpose}|{expires_at}"
    sig = _hmac_hex(payload_str)
    challenge_b64 = _b64url_encode(f"{payload_str}|{sig}".encode("utf-8"))
    return {
        "challenge": challenge_b64,
        "rp_id": rp_norm,
        "tenant_id": tid_norm,
        "purpose": purpose,
        "expires_at": expires_at,
        "ttl_seconds": ttl_seconds,
    }


def _verify_passkey_challenge(
    challenge_b64: str,
    *,
    expected_tenant_id: str,
    expected_rp_id: str,
    expected_email: str,
    expected_purpose: str,
    consume: bool = True,
) -> tuple[bool, str]:
    try:
        raw = _b64url_decode(challenge_b64).decode("utf-8")
        parts = raw.split("|")
        if len(parts) != 7:
            return False, "Malformed WebAuthn challenge token."
        nonce, tid_norm, rp_norm, email_norm, purpose, expires_str, sig = parts
        expires_at = int(expires_str)
    except Exception:
        return False, "Invalid WebAuthn challenge encoding."

    now = int(time.time())
    if now > expires_at:
        return False, "WebAuthn challenge has expired."

    expected_payload = f"{nonce}|{tid_norm}|{rp_norm}|{email_norm}|{purpose}|{expires_at}"
    if not hmac.compare_digest(sig, _hmac_hex(expected_payload)):
        return False, "WebAuthn challenge signature mismatch."

    if tid_norm != str(expected_tenant_id).strip().lower():
        return False, "Cross-tenant WebAuthn challenge rejected."
    if rp_norm != str(expected_rp_id).strip().lower():
        return False, "Cross-subdomain WebAuthn RP_ID mismatch rejected."
    if email_norm != str(expected_email).strip().lower():
        return False, "WebAuthn challenge user mismatch."
    if purpose != expected_purpose:
        return False, f"WebAuthn challenge purpose mismatch (expected {expected_purpose})."

    expired = [k for k, exp in _WEBAUTHN_USED_NONCES.items() if exp < now]
    for k in expired:
        _WEBAUTHN_USED_NONCES.pop(k, None)
    if nonce in _WEBAUTHN_USED_NONCES:
        return False, "WebAuthn challenge nonce has already been consumed (replay blocked)."
    if consume:
        _WEBAUTHN_USED_NONCES[nonce] = float(expires_at + 60)
    return True, "ok"


def _verify_passkey_client_data(
    client_data_b64: str,
    *,
    expected_type: str,
    expected_tenant_id: str,
    expected_rp_id: str,
    expected_email: str,
    expected_purpose: str,
) -> tuple[bool, str, dict[str, Any]]:
    try:
        client_data = json.loads(_b64url_decode(client_data_b64).decode("utf-8"))
    except Exception:
        return False, "Unable to decode WebAuthn clientDataJSON.", {}

    if client_data.get("type") != expected_type:
        return (
            False,
            f"Unexpected WebAuthn ceremony type '{client_data.get('type')}' (expected '{expected_type}').",
            client_data,
        )

    origin = str(client_data.get("origin") or "").strip()
    if not origin:
        return False, "WebAuthn clientDataJSON missing required origin.", client_data
    parsed_origin = urllib.parse.urlparse(origin)
    origin_scheme = (parsed_origin.scheme or "").strip().lower()
    origin_host = (parsed_origin.hostname or "").strip().lower()
    expected_host = expected_rp_id.strip().lower()
    if origin_scheme != "https" and not (
        origin_scheme == "http" and origin_host in {"localhost", "127.0.0.1"}
    ):
        return (
            False,
            f"WebAuthn origin scheme '{origin_scheme or 'missing'}' is not allowed.",
            client_data,
        )
    if not origin_host or origin_host != expected_host:
        return (
            False,
            f"WebAuthn origin host '{origin_host}' does not match RP_ID '{expected_rp_id}'.",
            client_data,
        )

    ok, reason = _verify_passkey_challenge(
        str(client_data.get("challenge") or ""),
        expected_tenant_id=expected_tenant_id,
        expected_rp_id=expected_rp_id,
        expected_email=expected_email,
        expected_purpose=expected_purpose,
    )
    if not ok:
        return False, reason, client_data
    return True, "ok", client_data


def _parse_authenticator_data(
    auth_data_b64: str,
    *,
    expected_rp_id: str,
    require_user_verification: bool = False,
) -> tuple[bool, str, int]:
    try:
        data = _b64url_decode(auth_data_b64)
    except Exception:
        return False, "Unable to decode WebAuthn authenticatorData.", 0
    if len(data) < 37:
        return False, "authenticatorData is too short (must be >= 37 bytes).", 0
    expected_hash = hashlib.sha256(expected_rp_id.strip().lower().encode("utf-8")).digest()
    if not hmac.compare_digest(data[:32], expected_hash):
        return False, "authenticatorData rpIdHash does not match the current host RP_ID.", 0
    flags = data[32]
    if not (flags & 0x01):
        return False, "User presence (UP) flag is not set.", 0
    if require_user_verification and not (flags & 0x04):
        return False, "User verification (UV) flag is not set.", 0
    sign_count = int.from_bytes(data[33:37], "big")
    return True, "ok", sign_count


def _load_webauthn_public_key(
    public_key_b64: str,
) -> ec.EllipticCurvePublicKey | rsa.RSAPublicKey:
    """Parse a base64/base64url DER SPKI or PEM WebAuthn public key (EC or RSA)."""
    raw = (public_key_b64 or "").strip()
    if not raw:
        raise ValueError("WebAuthn public key is required.")
    if raw.startswith("-----BEGIN"):
        key = serialization.load_pem_public_key(raw.encode("utf-8"))
    else:
        der = _b64url_decode(raw)
        key = serialization.load_der_public_key(der)
    if isinstance(key, (ec.EllipticCurvePublicKey, rsa.RSAPublicKey)):
        return key
    raise ValueError("Unsupported WebAuthn public key algorithm (expected EC or RSA).")


def _verify_webauthn_assertion_signature(
    *,
    public_key_b64: str | None,
    authenticator_data_b64: str,
    client_data_b64: str,
    signature_b64: str,
) -> tuple[bool, str]:
    """Cryptographically verify WebAuthn assertion signature over authenticatorData || sha256(clientDataJSON)."""
    if not public_key_b64 or not public_key_b64.strip():
        return False, "Registered passkey has no public key; re-registration is required."
    if not signature_b64 or not signature_b64.strip():
        return False, "WebAuthn assertion signature is required."
    try:
        pub_key = _load_webauthn_public_key(public_key_b64)
        auth_bytes = _b64url_decode(authenticator_data_b64)
        client_bytes = _b64url_decode(client_data_b64)
        sig_bytes = _b64url_decode(signature_b64)
    except Exception:
        return False, "Unable to decode WebAuthn public key or assertion signature."

    if len(sig_bytes) < 16:
        return False, "WebAuthn assertion signature is malformed or too short."

    signed_payload = auth_bytes + hashlib.sha256(client_bytes).digest()
    try:
        if isinstance(pub_key, ec.EllipticCurvePublicKey):
            try:
                pub_key.verify(sig_bytes, signed_payload, ec.ECDSA(hashes.SHA256()))
            except InvalidSignature:
                # Support raw IEEE P1363 (r || s) 64-byte P-256 signatures
                if len(sig_bytes) == 64:
                    r = int.from_bytes(sig_bytes[:32], "big")
                    s = int.from_bytes(sig_bytes[32:], "big")
                    der_sig = encode_dss_signature(r, s)
                    pub_key.verify(der_sig, signed_payload, ec.ECDSA(hashes.SHA256()))
                else:
                    raise
        else:
            pub_key.verify(sig_bytes, signed_payload, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature:
        return False, "WebAuthn cryptographic signature verification failed."
    except Exception:
        return False, "WebAuthn cryptographic signature verification failed."
    return True, "ok"


class PasskeyRegisterOptionsReq(BaseModel):
    rp_id: str = ""
    device_label: str = "Platform Biometric Passkey"


class PasskeyRegisterVerifyReq(BaseModel):
    credential_id: str = Field(..., min_length=4, max_length=512)
    client_data_json: str = Field(..., min_length=4)
    authenticator_data: str = Field(..., min_length=4)
    public_key_b64: str = Field(..., min_length=16)
    device_label: str = Field(default="Platform Biometric Passkey", max_length=128)
    transports: list[str] = Field(default_factory=lambda: ["internal"])
    rp_id: str = ""


class PasskeyLoginOptionsReq(BaseModel):
    identifier: str = Field(..., min_length=3)
    tenant_slug: str = ""
    rp_id: str = ""


class PasskeyLoginVerifyReq(BaseModel):
    identifier: str = Field(..., min_length=3)
    credential_id: str = Field(..., min_length=4, max_length=512)
    client_data_json: str = Field(..., min_length=4)
    authenticator_data: str = Field(..., min_length=4)
    signature: str = Field(..., min_length=16)
    tenant_slug: str = ""
    rp_id: str = ""


@router.post("/auth/passkeys/register/options")
async def passkey_register_options(
    p: PasskeyRegisterOptionsReq,
    request: Request,
    authorization: str | None = Header(default=None),
):
    rec = _resolve_session_record(authorization)
    if not rec:
        raise HTTPException(status_code=401, detail="Authentication required.")
    rp_id = _resolve_webauthn_rp_id(request, p.rp_id)
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(rec["user_id"])))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Session user not found.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        _assert_session_matches_request_tenant(
            request, rec, fallback_slug=tenant.slug if tenant else "", fallback_role=u.role.value
        )
        existing = (
            await db.scalars(
                select(UserWebAuthnPasskey).where(
                    UserWebAuthnPasskey.tenant_id == u.tenant_id,
                    UserWebAuthnPasskey.user_id == u.id,
                    UserWebAuthnPasskey.rp_id == rp_id,
                    UserWebAuthnPasskey.is_active.is_(True),
                )
            )
        ).all()
        ch = _generate_passkey_challenge(
            tenant_id=str(u.tenant_id),
            rp_id=rp_id,
            user_email=u.email,
            purpose="register",
        )
        resp = {
            "challenge": ch["challenge"],
            "rp": {
                "id": rp_id,
                "name": tenant.name_en if tenant else "Trucker OS",
            },
            "user": {
                "id": _b64url_encode(str(u.id).encode("utf-8")),
                "name": u.email,
                "displayName": u.full_name_en or u.full_name_ar or u.email,
            },
            "pubKeyCredParams": [
                {"type": "public-key", "alg": -7},
                {"type": "public-key", "alg": -257},
            ],
            "timeout": 60000,
            "authenticatorSelection": {
                "authenticatorAttachment": "platform",
                "userVerification": "preferred",
            },
            "excludeCredentials": [
                {"type": "public-key", "id": k.credential_id, "transports": k.transports_json or ["internal"]}
                for k in existing
            ],
            "expires_at": ch["expires_at"],
        }
    await eng.dispose()
    return resp


@router.post("/auth/passkeys/register/verify", status_code=status.HTTP_201_CREATED)
async def passkey_register_verify(
    p: PasskeyRegisterVerifyReq,
    request: Request,
    authorization: str | None = Header(default=None),
):
    from datetime import datetime, timezone

    rec = _resolve_session_record(authorization)
    if not rec:
        raise HTTPException(status_code=401, detail="Authentication required.")
    rp_id = _resolve_webauthn_rp_id(request, p.rp_id)
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(rec["user_id"])))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Session user not found.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        _assert_session_matches_request_tenant(
            request, rec, fallback_slug=tenant.slug if tenant else "", fallback_role=u.role.value
        )
        ok_cd, reason_cd, _ = _verify_passkey_client_data(
            p.client_data_json,
            expected_type="webauthn.create",
            expected_tenant_id=str(u.tenant_id),
            expected_rp_id=rp_id,
            expected_email=u.email,
            expected_purpose="register",
        )
        if not ok_cd:
            await eng.dispose()
            raise HTTPException(status_code=403, detail=reason_cd)
        ok_ad, reason_ad, sign_count = _parse_authenticator_data(
            p.authenticator_data, expected_rp_id=rp_id, require_user_verification=False
        )
        if not ok_ad:
            await eng.dispose()
            raise HTTPException(status_code=403, detail=reason_ad)

        try:
            _load_webauthn_public_key(p.public_key_b64)
        except Exception as exc:
            await eng.dispose()
            raise HTTPException(
                status_code=422,
                detail=f"Invalid WebAuthn public_key_b64 (expected EC/RSA SPKI DER or PEM): {exc}",
            ) from exc

        dup = await db.scalar(
            select(UserWebAuthnPasskey).where(
                UserWebAuthnPasskey.tenant_id == u.tenant_id,
                UserWebAuthnPasskey.rp_id == rp_id,
                UserWebAuthnPasskey.credential_id == p.credential_id.strip(),
            )
        )
        if dup is not None and dup.is_active:
            await eng.dispose()
            raise HTTPException(status_code=409, detail="Passkey credential already registered on this host.")

        now = datetime.now(timezone.utc)
        if dup is not None:
            dup.is_active = True
            dup.user_id = u.id
            dup.user_email = u.email.lower()
            dup.public_key_b64 = p.public_key_b64
            dup.sign_count = sign_count
            dup.device_label = p.device_label.strip()[:128] or "Platform Biometric Passkey"
            dup.transports_json = p.transports or ["internal"]
            dup.last_used_at = now
            row = dup
        else:
            row = UserWebAuthnPasskey(
                tenant_id=u.tenant_id,
                user_id=u.id,
                user_email=u.email.lower(),
                rp_id=rp_id,
                credential_id=p.credential_id.strip(),
                public_key_b64=p.public_key_b64,
                sign_count=sign_count,
                device_label=p.device_label.strip()[:128] or "Platform Biometric Passkey",
                transports_json=p.transports or ["internal"],
                is_active=True,
                last_used_at=now,
            )
            db.add(row)
        await db.commit()
        await db.refresh(row)
        result = {
            "registered": True,
            "passkey": {
                "id": str(row.id),
                "credential_id": row.credential_id,
                "rp_id": row.rp_id,
                "device_label": row.device_label,
                "sign_count": row.sign_count,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            },
        }
    await eng.dispose()
    return result


@router.get("/auth/passkeys")
async def list_passkeys(
    request: Request,
    rp_id: str = Query(default=""),
    authorization: str | None = Header(default=None),
):
    rec = _resolve_session_record(authorization)
    if not rec:
        raise HTTPException(status_code=401, detail="Authentication required.")
    resolved_rp = _resolve_webauthn_rp_id(request, rp_id)
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(rec["user_id"])))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Session user not found.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        _assert_session_matches_request_tenant(
            request, rec, fallback_slug=tenant.slug if tenant else "", fallback_role=u.role.value
        )
        rows = (
            await db.scalars(
                select(UserWebAuthnPasskey).where(
                    UserWebAuthnPasskey.tenant_id == u.tenant_id,
                    UserWebAuthnPasskey.user_id == u.id,
                    UserWebAuthnPasskey.rp_id == resolved_rp,
                    UserWebAuthnPasskey.is_active.is_(True),
                )
            )
        ).all()
        out = {
            "rp_id": resolved_rp,
            "passkeys": [
                {
                    "id": str(r.id),
                    "credential_id": r.credential_id,
                    "rp_id": r.rp_id,
                    "device_label": r.device_label,
                    "sign_count": r.sign_count,
                    "transports": r.transports_json or ["internal"],
                    "created_at": r.created_at.isoformat() if r.created_at else None,
                    "last_used_at": r.last_used_at.isoformat() if r.last_used_at else None,
                }
                for r in rows
            ],
        }
    await eng.dispose()
    return out


@router.delete("/auth/passkeys/{credential_id}")
async def revoke_passkey(
    credential_id: str,
    request: Request,
    rp_id: str = Query(default=""),
    authorization: str | None = Header(default=None),
):
    rec = _resolve_session_record(authorization)
    if not rec:
        raise HTTPException(status_code=401, detail="Authentication required.")
    resolved_rp = _resolve_webauthn_rp_id(request, rp_id)
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        u = await db.scalar(select(User).where(User.id == uuid.UUID(rec["user_id"])))
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Session user not found.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        _assert_session_matches_request_tenant(
            request, rec, fallback_slug=tenant.slug if tenant else "", fallback_role=u.role.value
        )
        row = await db.scalar(
            select(UserWebAuthnPasskey).where(
                UserWebAuthnPasskey.tenant_id == u.tenant_id,
                UserWebAuthnPasskey.user_id == u.id,
                UserWebAuthnPasskey.rp_id == resolved_rp,
                UserWebAuthnPasskey.credential_id == credential_id.strip(),
                UserWebAuthnPasskey.is_active.is_(True),
            )
        )
        if not row:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="Passkey not found on this host.")
        row.is_active = False
        await db.commit()
    await eng.dispose()
    return {"revoked": True, "credential_id": credential_id.strip(), "rp_id": resolved_rp}


@router.post("/auth/passkeys/login/options")
async def passkey_login_options(p: PasskeyLoginOptionsReq, request: Request):
    rp_id = _resolve_webauthn_rp_id(request, p.rp_id)
    scoped_slug = _extract_request_tenant_slug(request, p.tenant_slug)
    ident = p.identifier.lower().strip()
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        u = await db.scalar(
            select(User).where(or_(User.email == ident, User.phone_e164 == p.identifier.strip()))
        )
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=404, detail="No passkeys registered for this account on this host.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        if (
            scoped_slug
            and u.role != UserRole.SUPER_ADMIN
            and (not tenant or _normalize_slug(tenant.slug) != scoped_slug)
        ):
            await eng.dispose()
            raise HTTPException(
                status_code=403,
                detail=f"Account does not belong to organization '{scoped_slug}'.",
            )
        rows = (
            await db.scalars(
                select(UserWebAuthnPasskey).where(
                    UserWebAuthnPasskey.tenant_id == u.tenant_id,
                    UserWebAuthnPasskey.user_id == u.id,
                    UserWebAuthnPasskey.rp_id == rp_id,
                    UserWebAuthnPasskey.is_active.is_(True),
                )
            )
        ).all()
        if not rows:
            await eng.dispose()
            raise HTTPException(
                status_code=404,
                detail=f"No passkey registered for this host ({rp_id}). Passkeys never cross tenant subdomains.",
            )
        ch = _generate_passkey_challenge(
            tenant_id=str(u.tenant_id),
            rp_id=rp_id,
            user_email=u.email,
            purpose="login",
        )
        resp = {
            "challenge": ch["challenge"],
            "rpId": rp_id,
            "timeout": 60000,
            "userVerification": "preferred",
            "allowCredentials": [
                {"type": "public-key", "id": r.credential_id, "transports": r.transports_json or ["internal"]}
                for r in rows
            ],
            "expires_at": ch["expires_at"],
        }
    await eng.dispose()
    return resp


@router.post("/auth/passkeys/login/verify")
async def passkey_login_verify(p: PasskeyLoginVerifyReq, request: Request):
    from datetime import datetime, timezone

    rp_id = _resolve_webauthn_rp_id(request, p.rp_id)
    scoped_slug = _extract_request_tenant_slug(request, p.tenant_slug)
    ident = p.identifier.lower().strip()
    eng, sf = _sf()
    async with eng.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with sf() as db:
        u = await db.scalar(
            select(User).where(or_(User.email == ident, User.phone_e164 == p.identifier.strip()))
        )
        if not u:
            await eng.dispose()
            raise HTTPException(status_code=401, detail="Invalid passkey authentication attempt.")
        tenant = await db.scalar(select(Tenant).where(Tenant.id == u.tenant_id))
        if (
            scoped_slug
            and u.role != UserRole.SUPER_ADMIN
            and (not tenant or _normalize_slug(tenant.slug) != scoped_slug)
        ):
            await eng.dispose()
            raise HTTPException(
                status_code=403,
                detail=f"Account does not belong to organization '{scoped_slug}'.",
            )
        cred = await db.scalar(
            select(UserWebAuthnPasskey).where(
                UserWebAuthnPasskey.tenant_id == u.tenant_id,
                UserWebAuthnPasskey.user_id == u.id,
                UserWebAuthnPasskey.rp_id == rp_id,
                UserWebAuthnPasskey.credential_id == p.credential_id.strip(),
                UserWebAuthnPasskey.is_active.is_(True),
            )
        )
        if not cred:
            await eng.dispose()
            raise HTTPException(
                status_code=403,
                detail="Passkey credential not found for this tenant and host RP_ID.",
            )
        ok_cd, reason_cd, _ = _verify_passkey_client_data(
            p.client_data_json,
            expected_type="webauthn.get",
            expected_tenant_id=str(u.tenant_id),
            expected_rp_id=rp_id,
            expected_email=u.email,
            expected_purpose="login",
        )
        if not ok_cd:
            await eng.dispose()
            raise HTTPException(status_code=403, detail=reason_cd)
        ok_ad, reason_ad, new_sign_count = _parse_authenticator_data(
            p.authenticator_data, expected_rp_id=rp_id, require_user_verification=False
        )
        if not ok_ad:
            await eng.dispose()
            raise HTTPException(status_code=403, detail=reason_ad)
        ok_sig, reason_sig = _verify_webauthn_assertion_signature(
            public_key_b64=cred.public_key_b64,
            authenticator_data_b64=p.authenticator_data,
            client_data_b64=p.client_data_json,
            signature_b64=p.signature,
        )
        if not ok_sig:
            await eng.dispose()
            raise HTTPException(status_code=403, detail=reason_sig)
        if cred.sign_count > 0 and new_sign_count <= cred.sign_count:
            await eng.dispose()
            raise HTTPException(
                status_code=403,
                detail="WebAuthn signCount replay/rollback detected. Assertion rejected.",
            )
        cred.sign_count = new_sign_count
        cred.last_used_at = datetime.now(timezone.utc)
        await db.commit()

        tenant_type_val = (
            getattr(tenant, "canonical_tenant_type", None)
            or (tenant.tenant_type.value if tenant else "")
        )
        token = _create_session(
            str(u.id),
            tenant_id=str(u.tenant_id) if u.tenant_id else "",
            tenant_slug=tenant.slug if tenant else "",
            tenant_type=str(tenant_type_val),
            role=u.role.value,
        )
        ud = _user_dict(u, tenant)
        res = {
            "authenticated": True,
            "verified_by": "WEBAUTHN_PASSKEY",
            "rp_id": rp_id,
            "access_token": token,
            "user": ud,
            "session_scope": {
                "tenant_id": str(u.tenant_id) if u.tenant_id else "",
                "tenant_slug": tenant.slug if tenant else "",
                "tenant_type": str(tenant_type_val),
                "role": u.role.value,
            },
            "redirect_path": _redirect_for_role(ud["active_role"]),
        }
    await eng.dispose()
    return res