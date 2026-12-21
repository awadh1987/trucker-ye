"""Trucker OS Phase 9 — Multimodal Freight (SEA/AIR/ROAD/RAIL), Customs Exemptions & UNGM PR->PO Router.

Enforces:
- Integer-cent multimodal landed-cost arithmetic (CIF, customs duty, VAT, port/airport handling, inland drayage, exemption waiver).
- Strict `enforce_tenant_scope` on all routes.
- Two-person Maker-Checker approval (`maker_checker_approvals`) + sealed-bid unsealing before UNGM Award -> PO.
- Preservation of `1010` Escrow Trust Cash segregation (no direct GL 1010 release on award/PO creation).
"""

from __future__ import annotations

import hashlib
import re
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_poster,
    require_accounting_reader,
    require_treasury_admin,
)
from apps.api_python.models import (
    CustomsExemption,
    MakerCheckerApproval,
    ProcurementOrderRecord,
    ProcurementRequisitionRecord,
    TenderBidDbRecord,
    TenderDbRecord,
    TenderDocument,
    TenderQaBroadcast,
    User,
)
from apps.api_python.phase12_router import (
    TENANT_CAPABILITY_PROFILES,
    _resolve_actor_canonical_tenant_type,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/phase9", tags=["Phase 9 Multimodal & Sealed-Tender Procurement"])

VALID_TRANSPORT_MODES = frozenset({"SEA", "AIR", "ROAD", "RAIL"})
EAWB_RE = re.compile(r"^\d{3}-\d{8}$")
BL_RE = re.compile(r"^[A-Z0-9][A-Z0-9-]{4,31}$")


def _bps_cents(base_cents: int, bps: int) -> int:
    if base_cents <= 0 or bps <= 0:
        return 0
    return int(
        (Decimal(base_cents) * Decimal(bps) / Decimal(10_000)).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


def validate_transport_reference(mode: str, reference: str | None) -> tuple[bool, str]:
    """Validate mode-specific transport document reference (e-AWB for AIR, B/L for SEA, waybill for ROAD/RAIL)."""
    clean_mode = mode.strip().upper()
    ref = (reference or "").strip().upper()
    if not ref:
        return True, "OPTIONAL_EMPTY"
    if clean_mode == "AIR":
        if not EAWB_RE.match(ref):
            return False, "AIR e-AWB must follow IATA 11-digit format NNN-NNNNNNNN (e.g. 176-12345675)."
        return True, "VALID_EAWB"
    if clean_mode == "SEA":
        if not BL_RE.match(ref):
            return False, "SEA Bill of Lading (B/L) must be 5-32 alphanumeric characters."
        return True, "VALID_BL"
    if len(ref) < 3 or len(ref) > 64:
        return False, f"{clean_mode} waybill reference must be 3-64 characters."
    return True, f"VALID_{clean_mode}_WAYBILL"


def calculate_multimodal_landed_cost(
    *,
    transport_mode: str,
    cargo_declared_value_cents: int,
    base_freight_cents: int,
    insurance_cents: int = 0,
    port_or_airport_handling_cents: int = 0,
    inland_drayage_cents: int = 0,
    customs_duty_bps: int = 500,
    vat_bps: int = 500,
    duty_waiver_bps: int = 0,
    vat_waiver_bps: int = 0,
    incoterm: str = "CIF",
) -> dict[str, Any]:
    """Deterministic integer-cent landed-cost breakdown for SEA/AIR/ROAD/RAIL shipments."""
    mode = transport_mode.strip().upper()
    if mode == "LAND":
        mode = "ROAD"
    if mode not in VALID_TRANSPORT_MODES:
        raise ValueError(f"Unsupported transport_mode '{transport_mode}'. Use SEA, AIR, ROAD, or RAIL.")

    cif_value_cents = cargo_declared_value_cents + base_freight_cents + insurance_cents
    gross_duty_cents = _bps_cents(cif_value_cents, customs_duty_bps)
    duty_waived_cents = _bps_cents(gross_duty_cents, min(10_000, max(0, duty_waiver_bps)))
    net_duty_cents = gross_duty_cents - duty_waived_cents

    vat_taxable_base = cif_value_cents + net_duty_cents
    gross_vat_cents = _bps_cents(vat_taxable_base, vat_bps)
    vat_waived_cents = _bps_cents(gross_vat_cents, min(10_000, max(0, vat_waiver_bps)))
    net_vat_cents = gross_vat_cents - vat_waived_cents

    exemption_savings_cents = duty_waived_cents + vat_waived_cents
    total_logistics_and_taxes_cents = (
        base_freight_cents
        + insurance_cents
        + port_or_airport_handling_cents
        + inland_drayage_cents
        + net_duty_cents
        + net_vat_cents
    )
    total_landed_cost_cents = cargo_declared_value_cents + total_logistics_and_taxes_cents

    return {
        "transport_mode": mode,
        "incoterm": incoterm.strip().upper() or "CIF",
        "cargo_declared_value_cents": cargo_declared_value_cents,
        "base_freight_cents": base_freight_cents,
        "insurance_cents": insurance_cents,
        "cif_value_cents": cif_value_cents,
        "port_or_airport_handling_cents": port_or_airport_handling_cents,
        "inland_drayage_cents": inland_drayage_cents,
        "gross_customs_duty_cents": gross_duty_cents,
        "net_customs_duty_cents": net_duty_cents,
        "gross_vat_cents": gross_vat_cents,
        "net_vat_cents": net_vat_cents,
        "exemption_savings_cents": exemption_savings_cents,
        "total_logistics_and_taxes_cents": total_logistics_and_taxes_cents,
        "total_landed_cost_cents": total_landed_cost_cents,
        "escrow_1010_segregated": True,
    }


def _classify_exemption_status(expires_at: datetime, explicit_status: str | None = None) -> str:
    if explicit_status == "REVOKED":
        return "REVOKED"
    now = datetime.now(timezone.utc)
    exp = expires_at.replace(tzinfo=timezone.utc) if expires_at.tzinfo is None else expires_at
    if exp <= now:
        return "EXPIRED"
    if exp <= now + timedelta(days=30):
        return "EXPIRING_SOON"
    return "ACTIVE"


async def _resolve_local_user_id(session: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return await session.scalar(select(User.id).where(User.id == user_id))


# ==============================================================================
# 1. Multimodal Landed-Cost Quote & Customs Exemptions
# ==============================================================================


class LandedCostQuoteRequest(BaseModel):
    transport_mode: str = Field(..., pattern="^(SEA|AIR|ROAD|RAIL|LAND)$")
    incoterm: str = Field(default="CIF", max_length=16)
    master_bl_or_awb: str | None = Field(default=None, max_length=64)
    cargo_declared_value_cents: int = Field(..., ge=0)
    base_freight_cents: int = Field(..., gt=0)
    insurance_cents: int = Field(default=0, ge=0)
    port_or_airport_handling_cents: int = Field(default=0, ge=0)
    inland_drayage_cents: int = Field(default=0, ge=0)
    customs_duty_bps: int = Field(default=500, ge=0, le=5000)
    vat_bps: int = Field(default=500, ge=0, le=3000)
    exemption_id: uuid.UUID | None = None
    tenant_id: uuid.UUID | None = None


class CreateCustomsExemptionRequest(BaseModel):
    certificate_number: str = Field(..., min_length=3, max_length=80)
    issuing_authority: str = Field(..., min_length=2, max_length=160)
    corridor_regime: str = Field(default="UN_NGO_EXEMPT", max_length=40)
    transport_mode: str = Field(default="SEA", pattern="^(SEA|AIR|ROAD|RAIL)$")
    hs_codes: list[str] = Field(default_factory=list)
    duty_waiver_bps: int = Field(default=10_000, ge=0, le=10_000)
    vat_waiver_bps: int = Field(default=10_000, ge=0, le=10_000)
    tender_id: str | None = Field(default=None, max_length=64)
    issued_at: datetime | None = None
    expires_at: datetime
    notes: str | None = Field(default=None, max_length=400)
    tenant_id: uuid.UUID | None = None


def _serialize_exemption(row: CustomsExemption) -> dict[str, Any]:
    computed = _classify_exemption_status(row.expires_at, row.status)
    return {
        "id": str(row.id),
        "tenant_id": str(row.tenant_id) if row.tenant_id else None,
        "tenant_slug": row.tenant_slug,
        "certificate_number": row.certificate_number,
        "issuing_authority": row.issuing_authority,
        "corridor_regime": row.corridor_regime,
        "transport_mode": row.transport_mode,
        "hs_codes": row.hs_codes_json or [],
        "duty_waiver_bps": row.duty_waiver_bps,
        "vat_waiver_bps": row.vat_waiver_bps,
        "tender_id": row.tender_id,
        "issued_at": row.issued_at.isoformat() if row.issued_at else None,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "status": computed,
        "notes": row.notes,
    }


@router.post("/multimodal/landed-cost/quote")
async def quote_multimodal_landed_cost(
    body: LandedCostQuoteRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Compute integer-cent landed cost for SEA/AIR/ROAD/RAIL with optional active CustomsExemption waiver."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    profile = TENANT_CAPABILITY_PROFILES.get(
        canonical_type, TENANT_CAPABILITY_PROFILES["CARRIER_FLEET"]
    )
    norm_mode = "ROAD" if body.transport_mode.strip().upper() == "LAND" else body.transport_mode.strip().upper()
    if canonical_type != "PLATFORM_SUPER_ADMIN" and norm_mode not in profile.get("allowed_modes", []):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Forbidden: Transport mode '{norm_mode}' is not permitted for tenant type "
                f"'{canonical_type}' (allowed: {profile.get('allowed_modes', [])})."
            ),
        )
    if body.exemption_id is not None and not profile.get("can_issue_exemptions", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Tenant type '{canonical_type}' cannot apply customs exemption waivers.",
        )
    ref_ok, ref_code = validate_transport_reference(body.transport_mode, body.master_bl_or_awb)
    if not ref_ok:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=ref_code)

    duty_waiver_bps = 0
    vat_waiver_bps = 0
    applied_exemption: dict[str, Any] | None = None
    if body.exemption_id is not None:
        ex = await session.scalar(
            select(CustomsExemption).where(CustomsExemption.id == body.exemption_id)
        )
        if ex is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customs exemption not found.")
        enforce_tenant_scope(actor, ex.tenant_id)
        live_status = _classify_exemption_status(ex.expires_at, ex.status)
        if live_status not in ("ACTIVE", "EXPIRING_SOON"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Customs exemption '{ex.certificate_number}' is {live_status} and cannot be applied.",
            )
        duty_waiver_bps = ex.duty_waiver_bps
        vat_waiver_bps = ex.vat_waiver_bps
        applied_exemption = _serialize_exemption(ex)

    breakdown = calculate_multimodal_landed_cost(
        transport_mode=body.transport_mode,
        cargo_declared_value_cents=body.cargo_declared_value_cents,
        base_freight_cents=body.base_freight_cents,
        insurance_cents=body.insurance_cents,
        port_or_airport_handling_cents=body.port_or_airport_handling_cents,
        inland_drayage_cents=body.inland_drayage_cents,
        customs_duty_bps=body.customs_duty_bps,
        vat_bps=body.vat_bps,
        duty_waiver_bps=duty_waiver_bps,
        vat_waiver_bps=vat_waiver_bps,
        incoterm=body.incoterm,
    )
    return {
        "tenant_id": str(scoped_tid) if scoped_tid else None,
        "reference_status": ref_code,
        "master_bl_or_awb": body.master_bl_or_awb,
        "applied_exemption": applied_exemption,
        "breakdown": breakdown,
    }


@router.post("/customs-exemptions", status_code=status.HTTP_201_CREATED)
async def create_customs_exemption(
    body: CreateCustomsExemptionRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Register a tenant-scoped customs exemption certificate (strictly restricted to authorized tenant types)."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    profile = TENANT_CAPABILITY_PROFILES.get(
        canonical_type, TENANT_CAPABILITY_PROFILES["CARRIER_FLEET"]
    )
    if not profile.get("can_issue_exemptions", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Forbidden: Tenant type '{canonical_type}' is not authorized to issue "
                "customs exemption certificates."
            ),
        )
    now = datetime.now(timezone.utc)
    issued = body.issued_at or now
    computed_status = _classify_exemption_status(body.expires_at)

    row = CustomsExemption(
        tenant_id=scoped_tid,
        tenant_slug=actor.tenant_slug,
        certificate_number=body.certificate_number.strip().upper(),
        issuing_authority=body.issuing_authority.strip(),
        corridor_regime=body.corridor_regime.strip().upper(),
        transport_mode=body.transport_mode.strip().upper(),
        hs_codes_json=[c.strip() for c in body.hs_codes if c.strip()][:32],
        duty_waiver_bps=body.duty_waiver_bps,
        vat_waiver_bps=body.vat_waiver_bps,
        tender_id=body.tender_id,
        issued_at=issued,
        expires_at=body.expires_at,
        status=computed_status,
        notes=body.notes,
    )
    session.add(row)
    await session.commit()
    return {"exemption": _serialize_exemption(row)}


@router.get("/customs-exemptions")
async def list_customs_exemptions(
    tenant_id: uuid.UUID | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List tenant-scoped customs exemption certificates."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = select(CustomsExemption).order_by(CustomsExemption.expires_at.asc())
    if scoped_tid is not None:
        stmt = stmt.where(CustomsExemption.tenant_id == scoped_tid)
    rows = (await session.scalars(stmt.limit(100))).all()
    serialized = [_serialize_exemption(r) for r in rows]
    if status_filter:
        want = status_filter.strip().upper()
        serialized = [r for r in serialized if r["status"] == want]
    return {"exemptions": serialized, "count": len(serialized)}


# ==============================================================================
# 2. UNGM End-to-End Workflow: PR -> RFQ/Tender -> Documents -> Q&A -> Sealed Bids -> Award -> PO
# ==============================================================================


class PromotePrToTenderRequest(BaseModel):
    pr_id: str = Field(..., min_length=2, max_length=64)
    tender_type: str = Field(default="SPOT_TENDER", pattern="^(SPOT_TENDER|MULTI_LOT_CONVOY|LTA_CALLOFF)$")
    bid_opening_at: datetime
    is_sealed: bool = True
    min_certified_trucks: int = Field(default=5, ge=0, le=50)
    tenant_id: uuid.UUID | None = None


class AddTenderDocumentRequest(BaseModel):
    doc_type: str = Field(
        ..., pattern="^(RFP_PACK|BOQ|TECH_SPEC|ADDENDUM|EXEMPTION_CERT|AWARD_NOTICE)$"
    )
    title: str = Field(..., min_length=2, max_length=200)
    file_url: str = Field(..., min_length=4, max_length=512)
    sha256_digest: str | None = Field(default=None, min_length=16, max_length=64)
    is_public_to_bidders: bool = True
    tenant_id: uuid.UUID | None = None


class AwardTenderToPoRequest(BaseModel):
    winning_bid_id: str = Field(..., min_length=2, max_length=64)
    approval_id: uuid.UUID
    tenant_id: uuid.UUID | None = None


@router.post("/ungm/tenders/from-pr", status_code=status.HTTP_201_CREATED)
async def promote_pr_to_ungm_tender(
    body: PromotePrToTenderRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Step 1->2 of sealed-tender flow: promote an approved Purchase Requisition (PR) to a sealed RFQ/Tender."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    canonical_type = await _resolve_actor_canonical_tenant_type(actor, session)
    profile = TENANT_CAPABILITY_PROFILES.get(
        canonical_type, TENANT_CAPABILITY_PROFILES["CARRIER_FLEET"]
    )
    if not profile.get("can_publish_tenders", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Tenant type '{canonical_type}' cannot promote PRs into published tenders.",
        )
    derived_issuer_type = (
        "SHIPPER_COMPANY" if canonical_type == "SHIPPER_COMMERCIAL" else "UN_NGO"
    )
    pr = await session.scalar(
        select(ProcurementRequisitionRecord).where(ProcurementRequisitionRecord.id == body.pr_id)
    )
    if pr is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Purchase requisition (PR) not found.")
    if pr.tenant_id:
        try:
            enforce_tenant_scope(actor, uuid.UUID(pr.tenant_id))
        except ValueError:
            pass

    tender_id = f"tnd-{uuid.uuid4().hex[:10]}"
    tender_number = f"TND-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:5].upper()}"
    tender = TenderDbRecord(
        id=tender_id,
        tender_number=tender_number,
        tenant_id=str(scoped_tid) if scoped_tid else pr.tenant_id,
        tenant_slug=pr.tenant_slug or actor.tenant_slug,
        issuer_type=derived_issuer_type,
        title=pr.title,
        tender_type=body.tender_type,
        cluster_or_sector="COMMERCIAL_CARGO" if derived_issuer_type == "SHIPPER_COMPANY" else "FSAC",
        donor_or_grant_ref=pr.donor_or_cost_center,
        origin=pr.origin,
        destination=pr.destination,
        pricing_mode=pr.pricing_mode,
        currency=pr.currency,
        estimated_budget_cents=pr.estimated_budget_cents,
        min_certified_trucks=body.min_certified_trucks if derived_issuer_type == "UN_NGO" else 0,
        require_un_ngo_standards=(derived_issuer_type == "UN_NGO"),
        submission_deadline=body.bid_opening_at.date().isoformat(),
        status="BIDDING_OPEN",
        is_sealed=body.is_sealed,
        bid_opening_at=body.bid_opening_at,
        award_approval_status="PENDING_MAKER_CHECKER",
        pr_id=pr.id,
    )
    session.add(tender)
    await session.commit()
    return {
        "tender": {
            "id": tender.id,
            "tender_number": tender.tender_number,
            "pr_id": tender.pr_id,
            "is_sealed": tender.is_sealed,
            "bid_opening_at": tender.bid_opening_at.isoformat() if tender.bid_opening_at else None,
            "status": tender.status,
            "award_approval_status": tender.award_approval_status,
        }
    }


@router.post("/ungm/tenders/{tender_id}/documents", status_code=status.HTTP_201_CREATED)
async def add_ungm_tender_document(
    tender_id: str,
    body: AddTenderDocumentRequest,
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Step 3 of UNGM flow: attach versioned RFP/BoQ/Addendum document with SHA-256 digest."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    if tender.tenant_id:
        try:
            enforce_tenant_scope(actor, uuid.UUID(tender.tenant_id))
        except ValueError:
            pass

    existing_ver = (
        await session.scalar(
            select(func.max(TenderDocument.version_no)).where(
                TenderDocument.tender_id == tender.id,
                TenderDocument.doc_type == body.doc_type,
            )
        )
    ) or 0
    digest = (
        body.sha256_digest.strip().lower()
        if body.sha256_digest
        else hashlib.sha256(f"{tender.id}:{body.doc_type}:{body.file_url}".encode("utf-8")).hexdigest()
    )
    local_uid = await _resolve_local_user_id(session, actor.user_id)
    doc = TenderDocument(
        tender_id=tender.id,
        tenant_id=scoped_tid,
        tenant_slug=tender.tenant_slug or actor.tenant_slug,
        doc_type=body.doc_type,
        title=body.title.strip(),
        file_url=body.file_url.strip(),
        sha256_digest=digest,
        version_no=int(existing_ver) + 1,
        is_public_to_bidders=body.is_public_to_bidders,
        uploaded_by_user_id=local_uid,
    )
    session.add(doc)
    await session.commit()
    return {
        "document": {
            "id": str(doc.id),
            "tender_id": doc.tender_id,
            "doc_type": doc.doc_type,
            "title": doc.title,
            "file_url": doc.file_url,
            "sha256_digest": doc.sha256_digest,
            "version_no": doc.version_no,
            "is_public_to_bidders": doc.is_public_to_bidders,
        }
    }


@router.get("/ungm/tenders/{tender_id}/documents")
async def list_ungm_tender_documents(
    tender_id: str,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """List versioned solicitation documents for a UNGM tender."""
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    stmt = (
        select(TenderDocument)
        .where(TenderDocument.tender_id == tender_id)
        .order_by(TenderDocument.created_at.asc())
    )
    if scoped_tid is not None:
        stmt = stmt.where(
            (TenderDocument.tenant_id == scoped_tid) | (TenderDocument.is_public_to_bidders.is_(True))
        )
    rows = (await session.scalars(stmt)).all()
    return {
        "documents": [
            {
                "id": str(d.id),
                "tender_id": d.tender_id,
                "doc_type": d.doc_type,
                "title": d.title,
                "file_url": d.file_url,
                "sha256_digest": d.sha256_digest,
                "version_no": d.version_no,
                "is_public_to_bidders": d.is_public_to_bidders,
            }
            for d in rows
        ],
        "count": len(rows),
    }


@router.post("/ungm/tenders/{tender_id}/award-to-po", status_code=status.HTTP_201_CREATED)
async def award_ungm_tender_to_po(
    tender_id: str,
    body: AwardTenderToPoRequest,
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Step 6->7 of UNGM flow: award unsealed bid to Purchase Order ONLY with approved Maker-Checker SoD."""
    scoped_tid = enforce_tenant_scope(actor, body.tenant_id)
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    if tender.tenant_id:
        try:
            enforce_tenant_scope(actor, uuid.UUID(tender.tenant_id))
        except ValueError:
            pass

    bid = await session.scalar(
        select(TenderBidDbRecord).where(
            TenderBidDbRecord.id == body.winning_bid_id,
            TenderBidDbRecord.tender_id == tender.id,
        )
    )
    if bid is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Winning tender bid not found.")
    if tender.is_sealed and bid.unsealed_at is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot award a sealed bid before official bid opening and unsealing.",
        )

    approval = await session.scalar(
        select(MakerCheckerApproval).where(MakerCheckerApproval.id == body.approval_id)
    )
    if approval is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Maker-Checker approval record not found.",
        )
    enforce_tenant_scope(actor, approval.tenant_id)
    if (
        approval.action_type != "TENDER_AWARD"
        or approval.status != "APPROVED"
        or approval.checker_user_id is None
        or approval.checker_user_id == approval.maker_user_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Sealed tender award blocked: requires two-person APPROVED Maker-Checker TENDER_AWARD approval.",
        )

    now = datetime.now(timezone.utc)
    po_id = f"po-{uuid.uuid4().hex[:10]}"
    po_number = f"PO-TND-{now.year}-{uuid.uuid4().hex[:5].upper()}"
    po = ProcurementOrderRecord(
        id=po_id,
        tenant_id=str(scoped_tid) if scoped_tid else tender.tenant_id,
        tenant_slug=tender.tenant_slug or actor.tenant_slug,
        po_number=po_number,
        pr_id=tender.pr_id or "",
        quote_id=bid.id,
        vendor_name=bid.bidder_name,
        vendor_tenant_slug=bid.bidder_tenant_slug,
        origin=tender.origin,
        destination=tender.destination,
        total_amount_cents=bid.total_bid_cents,
        currency=bid.currency,
        supply_chain_stage="PO_ISSUED",
    )
    session.add(po)

    bid.status = "AWARDED"
    tender.status = "AWARDED"
    tender.award_approval_status = "APPROVED"
    tender.awarded_bid_ids = list({*(tender.awarded_bid_ids or []), bid.id})
    tender.awarded_po_id = po.id
    approval.status = "EXECUTED"
    approval.executed_at = now
    await session.commit()

    return {
        "tender_id": tender.id,
        "winning_bid_id": bid.id,
        "approval_id": str(approval.id),
        "escrow_1010_untouched": True,
        "po": {
            "id": po.id,
            "po_number": po.po_number,
            "pr_id": po.pr_id,
            "vendor_name": po.vendor_name,
            "total_amount_cents": po.total_amount_cents,
            "currency": po.currency,
            "supply_chain_stage": po.supply_chain_stage,
        },
    }


@router.get("/ungm/tenders/{tender_id}/lifecycle")
async def get_ungm_tender_lifecycle(
    tender_id: str,
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Return 7-stage UNGM workflow completion summary (PR -> RFQ -> Docs -> Q&A -> Sealed Bids -> Award -> PO)."""
    tender = await session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tender_id))
    if tender is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tender not found.")
    if tender.tenant_id:
        try:
            enforce_tenant_scope(actor, uuid.UUID(tender.tenant_id))
        except ValueError:
            pass

    docs_count = (
        await session.scalar(
            select(func.count(TenderDocument.id)).where(TenderDocument.tender_id == tender.id)
        )
    ) or 0
    qa_count = (
        await session.scalar(
            select(func.count(TenderQaBroadcast.id)).where(TenderQaBroadcast.tender_id == tender.id)
        )
    ) or 0
    bids = (
        await session.scalars(
            select(TenderBidDbRecord).where(TenderBidDbRecord.tender_id == tender.id)
        )
    ).all()
    unsealed_bids = sum(1 for b in bids if b.unsealed_at is not None)

    return {
        "tender_id": tender.id,
        "tender_number": tender.tender_number,
        "stages": {
            "pr_linked": bool(tender.pr_id),
            "rfq_published": tender.status in ("PUBLISHED", "BIDDING_OPEN", "EVALUATION", "AWARDED"),
            "documents_count": int(docs_count),
            "qa_broadcasts_count": int(qa_count),
            "sealed_bids_count": len(bids),
            "unsealed_bids_count": unsealed_bids,
            "maker_checker_award_approved": tender.award_approval_status == "APPROVED",
            "po_issued": bool(tender.awarded_po_id),
        },
        "pr_id": tender.pr_id,
        "awarded_po_id": tender.awarded_po_id,
    }
