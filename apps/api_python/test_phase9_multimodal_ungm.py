"""Phase 9 Tests: Multimodal Landed-Cost (SEA/AIR/ROAD/RAIL), Customs Exemptions & UNGM PR->PO Workflow."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.main import app
from apps.api_python.models import (
    Base,
    CurrencyCode,
    LocaleCode,
    ProcurementRequisitionRecord,
    TenderDbRecord,
    Tenant,
    TenantType,
    User,
    UserRole,
)
from apps.api_python.phase9_multimodal_ungm_router import (
    calculate_multimodal_landed_cost,
    validate_transport_reference,
)
from apps.api_python.tenant_db import get_tenant_async_session


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


def test_multimodal_landed_cost_and_reference_validation() -> None:
    ok_air, code_air = validate_transport_reference("AIR", "176-12345675")
    assert ok_air and code_air == "VALID_EAWB"
    bad_air, _ = validate_transport_reference("AIR", "INVALID-AWB")
    assert not bad_air

    ok_sea, code_sea = validate_transport_reference("SEA", "MSCUAD20260091")
    assert ok_sea and code_sea == "VALID_BL"

    # Commercial dutiable SEA shipment
    commercial = calculate_multimodal_landed_cost(
        transport_mode="SEA",
        cargo_declared_value_cents=100_000_00,
        base_freight_cents=5_000_00,
        insurance_cents=500_00,
        port_or_airport_handling_cents=400_00,
        inland_drayage_cents=600_00,
        customs_duty_bps=500,  # 5% of 105,500 = 5,275.00
        vat_bps=500,  # 5% of (105,500 + 5,275) = 5,538.75
    )
    assert commercial["cif_value_cents"] == 105_500_00
    assert commercial["net_customs_duty_cents"] == 5_275_00
    assert commercial["net_vat_cents"] == 5_538_75
    assert commercial["exemption_savings_cents"] == 0
    assert commercial["escrow_1010_segregated"] is True

    # UN/NGO 100% duty + VAT exempted AIR shipment
    exempt = calculate_multimodal_landed_cost(
        transport_mode="AIR",
        cargo_declared_value_cents=100_000_00,
        base_freight_cents=8_000_00,
        insurance_cents=500_00,
        customs_duty_bps=500,
        vat_bps=500,
        duty_waiver_bps=10_000,
        vat_waiver_bps=10_000,
    )
    assert exempt["net_customs_duty_cents"] == 0
    assert exempt["net_vat_cents"] == 0
    assert exempt["exemption_savings_cents"] > 0


@pytest.mark.asyncio
async def test_phase9_exemptions_and_full_ungm_pr_to_po_workflow(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase9-jwt-secret-key-0123456789")

    tid_a = uuid.uuid4()
    tid_b = uuid.uuid4()
    maker_a = uuid.uuid4()
    checker_a = uuid.uuid4()
    user_b = uuid.uuid4()

    for tid, slug in ((tid_a, "ungm-relief"), (tid_b, "other-tenant")):
        db_session.add(
            Tenant(
                id=tid,
                slug=slug,
                name_en=slug,
                name_ar=slug,
                tenant_type=TenantType.NGO_HUMANITARIAN,
                default_currency=CurrencyCode.USD,
            )
        )
    await db_session.flush()

    for uid, tid, email, role in (
        (maker_a, tid_a, "maker@relief.org", UserRole.ACCOUNTANT),
        (checker_a, tid_a, "checker@relief.org", UserRole.SUPER_ADMIN),
        (user_b, tid_b, "other@other.org", UserRole.ACCOUNTANT),
    ):
        db_session.add(
            User(
                id=uid,
                tenant_id=tid,
                email=email,
                phone_e164=f"+9677{uid.hex[:8]}",
                password_hash="scrypt$salt$hash",
                full_name_en=email,
                full_name_ar=email,
                role=role,
                preferred_locale=LocaleCode.AR,
                preferred_currency=CurrencyCode.USD,
            )
        )

    pr = ProcurementRequisitionRecord(
        id="pr-ungm-001",
        tenant_id=str(tid_a),
        tenant_slug="ungm-relief",
        pr_number="PR-2026-0091",
        title="Emergency Cold-Chain Sea+Road Convoy Aden to Sanaa",
        category="COLD_CHAIN_MEDICAL",
        donor_or_cost_center="UN-OCHA-2026-88",
        origin="Aden Port",
        destination="Sanaa Hub",
        estimated_budget_cents=300_000_00,
        currency="USD",
        approval_stage="APPROVED",
    )
    db_session.add(pr)
    await db_session.commit()

    hdr_maker_a = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=maker_a, role='FINANCE_CONTROLLER', tenant_id=tid_a, tenant_slug='ungm-relief', email='maker@relief.org')}"
    }
    hdr_checker_a = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=checker_a, role='FINANCE_CONTROLLER', tenant_id=tid_a, tenant_slug='ungm-relief', email='checker@relief.org')}"
    }
    hdr_user_b = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=user_b, role='FINANCE_CONTROLLER', tenant_id=tid_b, tenant_slug='other-tenant', email='other@other.org')}"
    }

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Create customs exemption & apply to landed-cost quote
            r_ex = await client.post(
                "/api/v2/phase9/customs-exemptions",
                headers=hdr_maker_a,
                json={
                    "certificate_number": "UNGM-EX-2026-771",
                    "issuing_authority": "Yemen Customs Authority",
                    "transport_mode": "AIR",
                    "hs_codes": ["3004.90"],
                    "expires_at": (datetime.now(timezone.utc) + timedelta(days=90)).isoformat(),
                },
            )
            assert r_ex.status_code == 201
            ex_id = r_ex.json()["exemption"]["id"]

            # Cross-tenant cannot apply Tenant A's exemption -> 403
            r_cross_q = await client.post(
                "/api/v2/phase9/multimodal/landed-cost/quote",
                headers=hdr_user_b,
                json={
                    "transport_mode": "AIR",
                    "master_bl_or_awb": "176-12345675",
                    "cargo_declared_value_cents": 50_000_00,
                    "base_freight_cents": 4_000_00,
                    "exemption_id": ex_id,
                },
            )
            assert r_cross_q.status_code == 403

            # Same-tenant quote applies exemption cleanly
            r_q = await client.post(
                "/api/v2/phase9/multimodal/landed-cost/quote",
                headers=hdr_maker_a,
                json={
                    "transport_mode": "AIR",
                    "master_bl_or_awb": "176-12345675",
                    "cargo_declared_value_cents": 50_000_00,
                    "base_freight_cents": 4_000_00,
                    "exemption_id": ex_id,
                },
            )
            assert r_q.status_code == 200
            assert r_q.json()["breakdown"]["net_customs_duty_cents"] == 0
            assert r_q.json()["breakdown"]["exemption_savings_cents"] > 0

            # 2. UNGM Flow: PR -> Sealed Tender
            open_at = datetime.now(timezone.utc) + timedelta(hours=1)
            r_tnd = await client.post(
                "/api/v2/phase9/ungm/tenders/from-pr",
                headers=hdr_maker_a,
                json={
                    "pr_id": "pr-ungm-001",
                    "tender_type": "MULTI_LOT_CONVOY",
                    "bid_opening_at": open_at.isoformat(),
                    "is_sealed": True,
                },
            )
            assert r_tnd.status_code == 201
            tnd_id = r_tnd.json()["tender"]["id"]
            assert r_tnd.json()["tender"]["pr_id"] == "pr-ungm-001"

            # 3. Attach RFP Pack Document
            r_doc = await client.post(
                f"/api/v2/phase9/ungm/tenders/{tnd_id}/documents",
                headers=hdr_maker_a,
                json={
                    "doc_type": "RFP_PACK",
                    "title": "UNGM Solicitation Pack v1",
                    "file_url": "https://cdn.trucker-ye.online/rfp/ungm-001.pdf",
                },
            )
            assert r_doc.status_code == 201
            assert r_doc.json()["document"]["version_no"] == 1

            # 4. Q&A Broadcast (Phase 8 endpoint)
            r_qa = await client.post(
                f"/api/v2/phase8/tenders/{tnd_id}/qa",
                headers=hdr_maker_a,
                json={
                    "question_text": "Confirm cold-chain 2-8C logger specification?",
                    "answer_text": "WHO PQS calibrated loggers required on all 5 reefers.",
                    "broadcast_now": True,
                },
            )
            assert r_qa.status_code == 201

            # 5. Sealed Bid Submission (Phase 8 endpoint)
            r_bid = await client.post(
                f"/api/v2/phase8/tenders/{tnd_id}/sealed-bids",
                headers=hdr_maker_a,
                json={
                    "bidder_tenant_slug": "nayif-alziadi-fleet",
                    "bidder_name": "Nayif Al-Ziadi Fleet",
                    "unit_rate_cents": 52_000_00,
                    "total_bid_cents": 260_000_00,
                    "offered_trucks_count": 5,
                    "proposal_notes": "WHO PQS reefers ready",
                },
            )
            assert r_bid.status_code == 201
            bid_id = r_bid.json()["bid_id"]

            # Create Maker-Checker TENDER_AWARD proposal (Maker A -> Checker A)
            r_mc = await client.post(
                "/api/v2/accounting/maker-checker/proposals",
                headers=hdr_maker_a,
                json={
                    "action_type": "TENDER_AWARD",
                    "resource_type": "TENDER",
                    "resource_id": tnd_id,
                    "initiated_by_ai": True,
                    "ai_agent_name": "LOGISTICS_SOLVER",
                    "payload": {"winning_bid_id": bid_id},
                },
            )
            assert r_mc.status_code == 201
            appr_id = r_mc.json()["proposal"]["id"]

            # Award BEFORE unsealing AND BEFORE checker approval -> blocked (403)
            r_blk_sealed = await client.post(
                f"/api/v2/phase9/ungm/tenders/{tnd_id}/award-to-po",
                headers=hdr_checker_a,
                json={"winning_bid_id": bid_id, "approval_id": appr_id},
            )
            assert r_blk_sealed.status_code == 403

            # Unseal after bid_opening_at
            tnd_row = await db_session.scalar(select(TenderDbRecord).where(TenderDbRecord.id == tnd_id))
            assert tnd_row is not None
            tnd_row.bid_opening_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            await db_session.commit()
            r_unseal = await client.post(
                f"/api/v2/phase8/tenders/{tnd_id}/unseal",
                headers=hdr_checker_a,
            )
            assert r_unseal.status_code == 200

            # Still blocked before Maker-Checker approval -> 403
            r_blk_unappr = await client.post(
                f"/api/v2/phase9/ungm/tenders/{tnd_id}/award-to-po",
                headers=hdr_checker_a,
                json={"winning_bid_id": bid_id, "approval_id": appr_id},
            )
            assert r_blk_unappr.status_code == 403

            # Checker A approves Maker-Checker proposal
            r_dec = await client.post(
                f"/api/v2/accounting/maker-checker/proposals/{appr_id}/decide",
                headers=hdr_checker_a,
                json={"decision": "APPROVED", "checker_note": "Committee approved"},
            )
            assert r_dec.status_code == 200

            # 6->7. Award -> PO succeeds with 1010 escrow untouched
            r_po = await client.post(
                f"/api/v2/phase9/ungm/tenders/{tnd_id}/award-to-po",
                headers=hdr_checker_a,
                json={"winning_bid_id": bid_id, "approval_id": appr_id},
            )
            assert r_po.status_code == 201
            assert r_po.json()["escrow_1010_untouched"] is True
            assert r_po.json()["po"]["total_amount_cents"] == 260_000_00

            # Verify 7-stage lifecycle endpoint
            r_lc = await client.get(
                f"/api/v2/phase9/ungm/tenders/{tnd_id}/lifecycle",
                headers=hdr_maker_a,
            )
            assert r_lc.status_code == 200
            stages = r_lc.json()["stages"]
            assert stages["pr_linked"] is True
            assert stages["documents_count"] == 1
            assert stages["qa_broadcasts_count"] == 1
            assert stages["unsealed_bids_count"] == 1
            assert stages["maker_checker_award_approved"] is True
            assert stages["po_issued"] is True
    finally:
        app.dependency_overrides.pop(get_tenant_async_session, None)
