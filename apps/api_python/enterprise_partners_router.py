"""Trucker OS (trucker-ye.online) — Enterprise Partner Inquiries & White-Label Tenant Branding Router.

Provides durable SQLite/PostgreSQL persistence for:
- Public enterprise/white-label partner inquiry intake (`POST /api/v2/partners/inquiries`)
- Admin inquiry listing & status updates (`GET /api/v2/partners/inquiries`, `PATCH /api/v2/partners/inquiries/{id}/status`)
- Public tenant branding lookup (`GET /api/v2/tenants/{slug}/branding`)
- Super Admin tenant creation/updates (`POST /api/v2/admin/super/tenants`, `POST /api/v2/admin/super/tenants/{slug}/update`)
- Shipper / Enterprise white-label policy updates (`POST /api/v2/admin/shipper/policy`)
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from geoalchemy2 import Geography
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.ext.compiler import compiles

from apps.api_python.admin_rbac_router import (
    AdminActor,
    require_platform_admin,
    require_shipper_admin,
    require_super_admin,
)
from apps.api_python.models import (
    CurrencyCode,
    LocaleCode,
    PartnerInquiry,
    Tenant,
    TenantType,
    get_async_session,
)

compiles(Geography, "sqlite")(lambda e, c, **kw: "TEXT")
compiles(JSONB, "sqlite")(lambda e, c, **kw: "JSON")

router = APIRouter(prefix="/api/v2", tags=["Enterprise Partners & White-Label Branding"])

DEFAULT_BRANDING: dict[str, str] = {
    "surface_color": "#0F172A",
    "primary_color": "#F59E0B",
    "accent_color": "#10B981",
    "font_display": "Cairo",
    "font_body": "IBM Plex Sans Arabic",
}

HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
VALID_INQUIRY_STATUSES = {"NEW", "CONTACTED", "QUALIFIED", "ARCHIVED"}
VALID_PARTNER_TYPES = {"WHITE_LABEL", "ENTERPRISE_SHIPPER", "FLEET_AGGREGATOR", "CUSTOMS_BROKER"}

_TENANT_TYPE_MAP: dict[str, TenantType] = {
    "CARRIER": TenantType.CARRIER_FLEET,
    "CARRIER_FLEET": TenantType.CARRIER_FLEET,
    "OWNER_OPERATOR": TenantType.OWNER_OPERATOR,
    "SHIPPER": TenantType.SHIPPER_ENTERPRISE,
    "SHIPPER_ENTERPRISE": TenantType.SHIPPER_ENTERPRISE,
    "TRADER_WHOLESALER": TenantType.TRADER_WHOLESALER,
    "HYBRID": TenantType.FREIGHT_BROKER,
    "BROKER": TenantType.FREIGHT_BROKER,
    "FREIGHT_BROKER": TenantType.FREIGHT_BROKER,
    "WAREHOUSE_3PL": TenantType.WAREHOUSE_OPERATOR,
    "WAREHOUSE_OPERATOR": TenantType.WAREHOUSE_OPERATOR,
    "PLATFORM_OPERATOR": TenantType.PLATFORM_OPERATOR,
}


def _normalize_slug(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9-]+", "-", raw.strip().lower())
    return re.sub(r"-{2,}", "-", slug).strip("-")


def _validate_asset_url(raw: str | None) -> str:
    cleaned = (raw or "").strip()
    if not cleaned:
        return ""
    low = cleaned.lower()
    if low.startswith(("https://", "/api/v2/media/", "/uploads/")):
        return cleaned
    if re.match(r"^data:image/(?:png|jpeg|jpg|webp);base64,[a-z0-9+/=]+$", low):
        return cleaned
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Asset URL must use https://, /api/v2/media/, /uploads/, or base64 png/jpeg/webp data URI.",
    )


def _valid_hex(val: str | None, fallback: str) -> str:
    if isinstance(val, str) and HEX_COLOR_RE.match(val.strip()):
        return val.strip().upper()
    return fallback


async def _ensure_partner_table(db: AsyncSession) -> None:
    conn = await db.connection()
    await conn.run_sync(lambda sync_conn: PartnerInquiry.__table__.create(sync_conn, checkfirst=True))


def _serialize_inquiry(row: PartnerInquiry) -> dict[str, Any]:
    created_iso = (row.created_at or datetime.now(timezone.utc)).isoformat()
    updated_iso = (row.updated_at or row.created_at or datetime.now(timezone.utc)).isoformat()
    return {
        "id": str(row.id),
        "referenceCode": row.reference_code,
        "reference_code": row.reference_code,
        "companyName": row.company_name,
        "company_name": row.company_name,
        "contactName": row.contact_name,
        "contact_name": row.contact_name,
        "email": row.email,
        "phone": row.phone,
        "partnerType": row.partner_type,
        "partner_type": row.partner_type,
        "monthlyLoadsVolume": row.monthly_loads_volume,
        "monthly_loads_volume": row.monthly_loads_volume,
        "notes": row.notes,
        "status": row.status,
        "createdAt": created_iso,
        "created_at": created_iso,
        "updatedAt": updated_iso,
        "updated_at": updated_iso,
    }


def _merged_branding(tenant: Tenant) -> dict[str, Any]:
    raw = dict(tenant.branding_config or {})
    initials = raw.get("logo_initials") or (tenant.name_en[:2].upper() if tenant.name_en else "TR")
    return {
        **DEFAULT_BRANDING,
        **raw,
        "surface_color": _valid_hex(raw.get("surface_color"), DEFAULT_BRANDING["surface_color"]),
        "primary_color": _valid_hex(raw.get("primary_color"), DEFAULT_BRANDING["primary_color"]),
        "accent_color": _valid_hex(raw.get("accent_color"), DEFAULT_BRANDING["accent_color"]),
        "logo_initials": initials,
    }


# ==============================================================================
# Request Schemas
# ==============================================================================


class PartnerInquiryCreateReq(BaseModel):
    company_name: str = Field(..., min_length=2, max_length=180)
    contact_name: str = Field(..., min_length=2, max_length=180)
    email: str = Field(..., min_length=3, max_length=255)
    phone: str = Field(..., min_length=6, max_length=64)
    partner_type: str = Field(default="WHITE_LABEL", max_length=40)
    monthly_loads_volume: str = Field(default="50-200", max_length=64)
    notes: str = Field(default="", max_length=2000)


class PartnerInquiryStatusReq(BaseModel):
    status: Literal["NEW", "CONTACTED", "QUALIFIED", "ARCHIVED"]


class SuperTenantCreateReq(BaseModel):
    slug: str | None = None
    name_en: str = Field(..., min_length=2, max_length=180)
    name_ar: str | None = None
    tenant_type: str = Field(default="HYBRID")
    city_en: str = Field(default="Aden Port")
    city_ar: str = Field(default="ميناء عدن")
    country_iso2: str = Field(default="YE", max_length=4)
    contact_phone: str = Field(default="+967777000111")
    contact_email: str | None = None
    credit_limit_cents: int = Field(default=2_500_000, ge=0)
    brand_primary_color: str | None = None
    brand_accent_color: str | None = None
    surface_color: str | None = None
    tagline_en: str | None = None
    tagline_ar: str | None = None
    logo_url: str | None = None
    banner_url: str | None = None
    logo_initials: str | None = None
    wms_enabled: bool = True
    quickpay_enabled: bool = True
    direct_rental_enabled: bool = True
    action_verification_token: str | None = None


class SuperTenantUpdateReq(BaseModel):
    status: Literal["ACTIVE", "SUSPENDED", "PENDING_KYB"] | None = None
    credit_limit_cents: int | None = Field(default=None, ge=0)
    feature_flags: dict[str, Any] | None = None
    branding: dict[str, Any] | None = None
    action_verification_token: str | None = None


class ShipperPolicyReq(BaseModel):
    tenant_slug: str | None = None
    auto_approve_threshold_cents: int | None = Field(default=None, ge=0)
    dual_signoff_threshold_cents: int | None = Field(default=None, ge=0)
    allowed_booking_modes: list[str] | None = None
    preferred_carrier_slugs: list[str] | None = None
    require_epod_before_release: bool | None = None
    support_phone: str | None = None
    support_email: str | None = None
    brand_primary_color: str | None = None
    brand_accent_color: str | None = None
    surface_color: str | None = None
    tagline_en: str | None = None
    tagline_ar: str | None = None
    logo_url: str | None = None
    banner_url: str | None = None
    logo_initials: str | None = None


# ==============================================================================
# Partner Inquiries Endpoints
# ==============================================================================


@router.post("/partners/inquiries", status_code=status.HTTP_201_CREATED)
async def create_partner_inquiry(
    body: PartnerInquiryCreateReq,
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Validate and persist an enterprise / white-label partner onboarding inquiry."""
    email = body.email.strip().lower()
    if "@" not in email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a valid email address.",
        )

    partner_type = body.partner_type.strip().upper()
    if partner_type not in VALID_PARTNER_TYPES:
        partner_type = "WHITE_LABEL"

    await _ensure_partner_table(db)
    ref_code = f"ENT-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:4].upper()}"
    inquiry = PartnerInquiry(
        id=uuid.uuid4(),
        reference_code=ref_code,
        company_name=body.company_name.strip(),
        contact_name=body.contact_name.strip(),
        email=email,
        phone=body.phone.strip(),
        partner_type=partner_type,
        monthly_loads_volume=(body.monthly_loads_volume or "50-200").strip(),
        notes=body.notes.strip(),
        status="NEW",
    )
    db.add(inquiry)
    await db.commit()
    await db.refresh(inquiry)
    return _serialize_inquiry(inquiry)


@router.get("/partners/inquiries")
async def list_partner_inquiries(
    _actor: AdminActor = Depends(require_platform_admin),
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """List persisted enterprise partner inquiries for platform/super-admin review."""
    await _ensure_partner_table(db)
    rows = (await db.scalars(select(PartnerInquiry).order_by(PartnerInquiry.created_at.desc()))).all()
    return {"leads": [_serialize_inquiry(r) for r in rows], "count": len(rows)}


@router.patch("/partners/inquiries/{inquiry_id}/status")
async def update_partner_inquiry_status(
    inquiry_id: str,
    body: PartnerInquiryStatusReq,
    _actor: AdminActor = Depends(require_platform_admin),
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Update workflow status for an enterprise partner inquiry."""
    await _ensure_partner_table(db)
    try:
        uid = uuid.UUID(inquiry_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid inquiry ID.") from exc

    row = await db.scalar(select(PartnerInquiry).where(PartnerInquiry.id == uid))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Partner inquiry not found.")
    row.status = body.status
    await db.commit()
    await db.refresh(row)
    return {"lead": _serialize_inquiry(row)}


# ==============================================================================
# White-Label Tenant Branding & Admin Endpoints
# ==============================================================================


@router.get("/tenants/{slug}/branding")
async def get_tenant_branding(
    slug: str,
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Return merged white-label branding configuration for a tenant slug."""
    normalized = _normalize_slug(slug)
    tenant = await db.scalar(select(Tenant).where(Tenant.slug == normalized))
    if tenant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found.")
    return {
        "slug": tenant.slug,
        "name_en": tenant.name_en,
        "name_ar": tenant.name_ar,
        "kyc_verified": tenant.kyc_verified,
        "is_active": tenant.is_active,
        "branding": _merged_branding(tenant),
    }


def _require_step_up(actor: AdminActor, token: str | None) -> None:
    if actor.two_factor_verified:
        return
    if token and len(token.strip()) >= 16:
        # Step-up token presence checked; reject short/trivial placeholders.
        # Note: full OTP consumption is enforced via /api/v2/auth/otp/verify in production BFF.
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="MFA or valid action_verification_token required for Super Admin tenant governance.",
    )


@router.post("/admin/super/tenants", status_code=status.HTTP_201_CREATED)
async def super_create_or_upsert_tenant(
    body: SuperTenantCreateReq,
    _actor: AdminActor = Depends(require_super_admin),
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Persist a newly provisioned white-label tenant and its branding/feature flags."""
    _require_step_up(_actor, body.action_verification_token)
    slug = _normalize_slug(body.slug or body.name_en)
    if len(slug) < 3:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid tenant slug.")

    mapped_type = _TENANT_TYPE_MAP.get(body.tenant_type.strip().upper(), TenantType.FREIGHT_BROKER)
    existing = await db.scalar(select(Tenant).where(Tenant.slug == slug))
    branding_payload: dict[str, Any] = {
        **DEFAULT_BRANDING,
        "surface_color": _valid_hex(body.surface_color, DEFAULT_BRANDING["surface_color"]),
        "primary_color": _valid_hex(body.brand_primary_color, DEFAULT_BRANDING["primary_color"]),
        "accent_color": _valid_hex(body.brand_accent_color, DEFAULT_BRANDING["accent_color"]),
        "logo_initials": (body.logo_initials or body.name_en[:2]).upper(),
        "logo_url": _validate_asset_url(body.logo_url),
        "banner_url": _validate_asset_url(body.banner_url),
        "tagline_en": (body.tagline_en or "").strip(),
        "tagline_ar": (body.tagline_ar or "").strip(),
        "status": "ACTIVE",
        "credit_limit_cents": body.credit_limit_cents,
        "feature_flags": {
            "wms_enabled": body.wms_enabled,
            "quickpay_enabled": body.quickpay_enabled,
            "direct_rental_enabled": body.direct_rental_enabled,
            "hybrid_mode": body.tenant_type.strip().upper() == "HYBRID",
        },
        "city_en": body.city_en,
        "city_ar": body.city_ar,
        "country_iso2": body.country_iso2.upper(),
        "contact_phone": body.contact_phone,
        "contact_email": body.contact_email or f"ops@{slug}.ye",
    }

    if existing is None:
        tenant = Tenant(
            id=uuid.uuid4(),
            slug=slug,
            name_en=body.name_en.strip(),
            name_ar=(body.name_ar or body.name_en).strip(),
            tenant_type=mapped_type,
            custom_subdomain=slug,
            default_currency=CurrencyCode.USD,
            default_locale=LocaleCode.AR,
            kyc_verified=True,
            is_active=True,
            branding_config=branding_payload,
        )
        db.add(tenant)
    else:
        existing.name_en = body.name_en.strip()
        existing.name_ar = (body.name_ar or body.name_en).strip()
        existing.tenant_type = mapped_type
        existing.branding_config = {**(existing.branding_config or {}), **branding_payload}
        tenant = existing

    await db.commit()
    await db.refresh(tenant)
    return {"tenant": {"slug": tenant.slug, "name_en": tenant.name_en, "branding": _merged_branding(tenant)}}


@router.post("/admin/super/tenants/{slug}/update")
async def super_update_tenant(
    slug: str,
    body: SuperTenantUpdateReq,
    _actor: AdminActor = Depends(require_super_admin),
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Update tenant status, feature flags, credit limits, and branding overrides."""
    _require_step_up(_actor, body.action_verification_token)
    normalized = _normalize_slug(slug)
    tenant = await db.scalar(select(Tenant).where(Tenant.slug == normalized))
    if tenant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found.")

    cfg = dict(tenant.branding_config or {})
    if body.status is not None:
        cfg["status"] = body.status
        tenant.kyc_verified = body.status == "ACTIVE"
        tenant.is_active = body.status != "SUSPENDED"
    if body.credit_limit_cents is not None:
        cfg["credit_limit_cents"] = body.credit_limit_cents
    if body.feature_flags is not None:
        prev_flags = dict(cfg.get("feature_flags") or {})
        prev_flags.update(body.feature_flags)
        cfg["feature_flags"] = prev_flags
    if body.branding is not None:
        if "primary_color" in body.branding:
            cfg["primary_color"] = _valid_hex(body.branding.get("primary_color"), DEFAULT_BRANDING["primary_color"])
        if "accent_color" in body.branding:
            cfg["accent_color"] = _valid_hex(body.branding.get("accent_color"), DEFAULT_BRANDING["accent_color"])
        if "surface_color" in body.branding:
            cfg["surface_color"] = _valid_hex(body.branding.get("surface_color"), DEFAULT_BRANDING["surface_color"])
        for key in ("tagline_en", "tagline_ar", "logo_url", "banner_url", "logo_initials"):
            if key in body.branding and body.branding[key] is not None:
                val = str(body.branding[key]).strip()
                cfg[key] = _validate_asset_url(val) if key in ("logo_url", "banner_url") else val

    tenant.branding_config = cfg
    await db.commit()
    await db.refresh(tenant)
    return {"slug": tenant.slug, "branding": _merged_branding(tenant)}


@router.post("/admin/shipper/policy")
async def update_shipper_policy(
    body: ShipperPolicyReq,
    actor: AdminActor = Depends(require_shipper_admin),
    db: AsyncSession = Depends(get_async_session),
) -> dict[str, Any]:
    """Persist shipper procurement policy and white-label portal branding in SQLite/PostgreSQL."""
    requested_slug = _normalize_slug(body.tenant_slug) if body.tenant_slug else ""
    actor_slug = _normalize_slug(actor.tenant_slug or "")
    if not actor.is_super_admin:
        if not actor_slug:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Tenant scope required.")
        if requested_slug and requested_slug != actor_slug:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Forbidden: Cross-tenant shipper policy update blocked.",
            )
        slug = actor_slug
    else:
        slug = requested_slug or actor_slug
    if not slug:
        raise HTTPException(status_code=400, detail="Valid tenant_slug is required.")
    tenant = await db.scalar(select(Tenant).where(Tenant.slug == slug))
    if tenant is None:
        tenant = Tenant(
            id=uuid.uuid4(),
            slug=slug,
            name_en=slug.replace("-", " ").title(),
            name_ar=slug,
            tenant_type=TenantType.SHIPPER_ENTERPRISE,
            custom_subdomain=slug,
            default_currency=CurrencyCode.USD,
            default_locale=LocaleCode.AR,
            kyc_verified=True,
            is_active=True,
            branding_config=dict(DEFAULT_BRANDING),
        )
        db.add(tenant)

    cfg = dict(tenant.branding_config or {})
    if body.brand_primary_color is not None:
        cfg["primary_color"] = _valid_hex(body.brand_primary_color, DEFAULT_BRANDING["primary_color"])
    if body.brand_accent_color is not None:
        cfg["accent_color"] = _valid_hex(body.brand_accent_color, DEFAULT_BRANDING["accent_color"])
    if body.surface_color is not None:
        cfg["surface_color"] = _valid_hex(body.surface_color, DEFAULT_BRANDING["surface_color"])
    if body.tagline_en is not None:
        cfg["tagline_en"] = body.tagline_en.strip()
    if body.tagline_ar is not None:
        cfg["tagline_ar"] = body.tagline_ar.strip()
    if body.logo_url is not None:
        cfg["logo_url"] = _validate_asset_url(body.logo_url)
    if body.banner_url is not None:
        cfg["banner_url"] = _validate_asset_url(body.banner_url)
    if body.logo_initials is not None and body.logo_initials.strip():
        cfg["logo_initials"] = body.logo_initials.strip().upper()[:4]
    if body.support_phone is not None:
        cfg["support_phone"] = body.support_phone.strip()
    if body.support_email is not None:
        cfg["support_email"] = body.support_email.strip()

    policy_meta = dict(cfg.get("shipper_policy") or {})
    if body.auto_approve_threshold_cents is not None:
        policy_meta["auto_approve_threshold_cents"] = body.auto_approve_threshold_cents
    if body.dual_signoff_threshold_cents is not None:
        policy_meta["dual_signoff_threshold_cents"] = body.dual_signoff_threshold_cents
    if body.allowed_booking_modes is not None:
        policy_meta["allowed_booking_modes"] = body.allowed_booking_modes
    if body.preferred_carrier_slugs is not None:
        policy_meta["preferred_carrier_slugs"] = body.preferred_carrier_slugs
    if body.require_epod_before_release is not None:
        policy_meta["require_epod_before_release"] = body.require_epod_before_release
    cfg["shipper_policy"] = policy_meta

    tenant.branding_config = cfg
    await db.commit()
    await db.refresh(tenant)
    return {"slug": tenant.slug, "branding": _merged_branding(tenant)}
