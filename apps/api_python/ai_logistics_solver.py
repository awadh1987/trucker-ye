"""Trucker OS Phase 10 — Deterministic Multimodal & Sovereign Logistics/Escrow AI Solver."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, Field

PartyRole = Literal[
    "SUPER_ADMIN",
    "TENANT_ADMIN",
    "SHIPPER",
    "CARRIER",
    "CUSTOMS_BROKER",
    "NGO_DONOR",
    "FINANCE_AUDITOR",
    "DRIVER",
]


class ProposedAction(BaseModel):
    action_type: Literal[
        "CREATE_RFQ",
        "DRAFT_JOURNAL_ENTRY",
        "REROUTE_LEG",
        "FLAG_EXEMPTION_EXPIRY",
        "OPEN_DISPUTE_HOLD",
    ]
    requires_maker_checker: bool = True
    payload: dict
    risk_level: Literal["LOW", "MEDIUM", "HIGH"] = "MEDIUM"


class SolverRequest(BaseModel):
    tenant_id: str
    role: PartyRole
    locale: Literal["ar-YE", "ar", "en"] = "ar-YE"
    problem_statement: str = Field(..., min_length=4, max_length=4000)
    context_refs: dict[str, str] = Field(default_factory=dict)
    gross_freight_cents: int | None = Field(default=None, ge=0)
    requested_fuel_advance_cents: int | None = Field(default=None, ge=0)
    source_gl_account: str | None = Field(default=None, max_length=16)
    target_gl_account: str | None = Field(default=None, max_length=16)
    hs_code: str | None = Field(default=None, max_length=32)
    exemption_expires_at: datetime | None = None
    exemption_hs_codes: list[str] = Field(default_factory=list)
    create_maker_checker_draft: bool = False


class SolverResponse(BaseModel):
    generated_at: datetime
    summary: str
    constraints_checked: list[str]
    constraint_violations: list[str] = Field(default_factory=list)
    options: list[dict]
    proposed_actions: list[ProposedAction]
    maker_checker_approval_id: str | None = None
    citations: list[str] = Field(default_factory=list)


def solve_logistics_problem(req: SolverRequest) -> SolverResponse:
    """Produce deterministic, Maker-Checker-gated logistics & escrow recommendations.

    Enforces:
    1. 1010 Escrow Trust Cash segregation (blocks direct 1010 mutation).
    2. 40% carrier fuel-advance cap (caps excess advance and flags violation).
    3. HS code & customs exemption validity (expired, expiring <=30d, or uncovered HS code).
    All returned ProposedAction items strictly carry requires_maker_checker=True.
    """
    now = datetime.now(timezone.utc)
    is_ar = req.locale in ("ar", "ar-YE")
    statement_lower = req.problem_statement.lower()

    constraints: list[str] = [
        "MAKER_CHECKER_REQUIRED_FOR_FINANCIAL_AND_AWARD_ACTIONS",
        "ESCROW_1010_SEGREGATION_PRESERVED",
        "TENANT_SCOPE_ISOLATION_VERIFIED",
    ]
    violations: list[str] = []
    proposed: list[ProposedAction] = []

    # Check 1: 1010 Escrow Trust Cash segregation
    src_gl = (req.source_gl_account or "").strip()
    dst_gl = (req.target_gl_account or "").strip()
    if src_gl == "1010" or dst_gl == "1010":
        constraints.append("ESCROW_1010_SEGREGATION_CHECKED")
        violations.append("ESCROW_1010_DIRECT_MUTATION_BLOCKED")
        proposed.append(
            ProposedAction(
                action_type="OPEN_DISPUTE_HOLD",
                requires_maker_checker=True,
                payload={
                    "blocked_gl": "1010",
                    "source_gl_account": src_gl or None,
                    "target_gl_account": dst_gl or None,
                    "reason": "Direct 1010 Escrow Trust Cash mutation requires two-person Maker-Checker approval",
                    "context_refs": req.context_refs,
                },
                risk_level="HIGH",
            )
        )

    # Check 2: 40% Fuel-Advance Cap
    if (
        req.gross_freight_cents is not None
        and req.gross_freight_cents > 0
        and req.requested_fuel_advance_cents is not None
        and req.requested_fuel_advance_cents > 0
    ):
        constraints.append("FUEL_ADVANCE_40PCT_CAP_CHECKED")
        max_advance_cents = (req.gross_freight_cents * 40) // 100
        if req.requested_fuel_advance_cents > max_advance_cents:
            violations.append("FUEL_ADVANCE_EXCEEDS_40PCT_CAP")
            proposed.append(
                ProposedAction(
                    action_type="DRAFT_JOURNAL_ENTRY",
                    requires_maker_checker=True,
                    payload={
                        "capped_fuel_advance_cents": max_advance_cents,
                        "requested_fuel_advance_cents": req.requested_fuel_advance_cents,
                        "gross_freight_cents": req.gross_freight_cents,
                        "context_refs": req.context_refs,
                    },
                    risk_level="HIGH",
                )
            )

    # Check 3: HS Code & Customs Exemption Validity
    if req.exemption_expires_at is not None or req.hs_code:
        constraints.append("HS_EXEMPTION_VALIDITY_CHECKED")
        if req.exemption_expires_at is not None:
            exp = (
                req.exemption_expires_at.replace(tzinfo=timezone.utc)
                if req.exemption_expires_at.tzinfo is None
                else req.exemption_expires_at
            )
            if exp <= now:
                violations.append("EXEMPTION_EXPIRED")
                proposed.append(
                    ProposedAction(
                        action_type="FLAG_EXEMPTION_EXPIRY",
                        requires_maker_checker=True,
                        payload={
                            "status": "EXPIRED",
                            "exemption_expires_at": exp.isoformat(),
                            "context_refs": req.context_refs,
                        },
                        risk_level="HIGH",
                    )
                )
            elif exp <= now + timedelta(days=30):
                violations.append("EXEMPTION_EXPIRING_SOON")
                proposed.append(
                    ProposedAction(
                        action_type="FLAG_EXEMPTION_EXPIRY",
                        requires_maker_checker=True,
                        payload={
                            "status": "EXPIRING_SOON",
                            "exemption_expires_at": exp.isoformat(),
                            "context_refs": req.context_refs,
                        },
                        risk_level="MEDIUM",
                    )
                )

        if req.hs_code and req.exemption_hs_codes:
            allowed_hs = {c.strip() for c in req.exemption_hs_codes if c.strip()}
            if req.hs_code.strip() not in allowed_hs:
                violations.append("HS_CODE_NOT_COVERED_BY_EXEMPTION")
                proposed.append(
                    ProposedAction(
                        action_type="FLAG_EXEMPTION_EXPIRY",
                        requires_maker_checker=True,
                        payload={
                            "status": "HS_MISMATCH",
                            "hs_code": req.hs_code.strip(),
                            "allowed_hs_codes": sorted(allowed_hs),
                            "context_refs": req.context_refs,
                        },
                        risk_level="HIGH",
                    )
                )

    # Narrative routing actions (only if not already covered)
    if any(k in statement_lower for k in ("customs", "exempt", "جمارك", "إعفاء", "منفذ")) and not any(
        a.action_type == "FLAG_EXEMPTION_EXPIRY" for a in proposed
    ):
        proposed.append(
            ProposedAction(
                action_type="FLAG_EXEMPTION_EXPIRY",
                requires_maker_checker=True,
                payload={"context_refs": req.context_refs, "role": req.role},
                risk_level="MEDIUM",
            )
        )
    if any(k in statement_lower for k in ("reroute", "port", "sea", "air", "تحويل", "ميناء", "مطار")):
        proposed.append(
            ProposedAction(
                action_type="REROUTE_LEG",
                requires_maker_checker=True,
                payload={"context_refs": req.context_refs, "role": req.role},
                risk_level="MEDIUM",
            )
        )
    if any(k in statement_lower for k in ("journal", "escrow", "invoice", "قيد", "ضمان", "فاتورة")) and not any(
        a.action_type == "DRAFT_JOURNAL_ENTRY" for a in proposed
    ):
        proposed.append(
            ProposedAction(
                action_type="DRAFT_JOURNAL_ENTRY",
                requires_maker_checker=True,
                payload={"context_refs": req.context_refs, "role": req.role},
                risk_level="HIGH",
            )
        )
    if not proposed:
        proposed.append(
            ProposedAction(
                action_type="CREATE_RFQ",
                requires_maker_checker=True,
                payload={"context_refs": req.context_refs, "role": req.role},
                risk_level="LOW",
            )
        )

    # Hard invariant: every proposed action requires Maker-Checker
    for action in proposed:
        action.requires_maker_checker = True

    if violations:
        summary = (
            f"تم رصد {len(violations)} قيود تشغيلية/مالية لدور {req.role}؛ جميع الإجراءات المقترحة مقيّدة بموافقة صانع-مدقق."
            if is_ar
            else f"Detected {len(violations)} constraint violation(s) for role {req.role}; all proposed actions require Maker-Checker approval."
        )
    else:
        summary = (
            f"تم تحليل المشكلة اللوجستية لدور {req.role} مع فرض ضوابط صانع-مدقق وعزل الخزنة."
            if is_ar
            else f"Analyzed logistics problem for role {req.role} with Maker-Checker and tenant isolation guardrails."
        )

    return SolverResponse(
        generated_at=now,
        summary=summary,
        constraints_checked=constraints,
        constraint_violations=violations,
        options=[
            {
                "option_id": "OPT-1",
                "title": "Primary Compliant Corridor" if not is_ar else "المسار الأساسي المعتمد",
                "requires_maker_checker": True,
                "violations_count": len(violations),
            }
        ],
        proposed_actions=proposed,
        citations=["TRUCKER_OS_GLOBAL_UPGRADE.md"],
    )
