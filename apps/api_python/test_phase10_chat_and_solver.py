"""Phase 10 Tests: Scoped Chat Threads, Quote/PO Cards, Attachments & Deterministic AI Solver Guardrails."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.ai_logistics_solver import SolverRequest, solve_logistics_problem
from apps.api_python.main import app
from apps.api_python.models import (
    Base,
    CurrencyCode,
    LocaleCode,
    Tenant,
    TenantType,
    User,
    UserRole,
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


def test_deterministic_solver_escrow_1010_fuel_cap_and_hs_exemption_checks() -> None:
    req = SolverRequest(
        tenant_id=str(uuid.uuid4()),
        role="TENANT_ADMIN",
        locale="en",
        problem_statement="Disburse fuel advance from 1010 escrow and clear customs cargo",
        gross_freight_cents=100_000,
        requested_fuel_advance_cents=55_000,  # > 40% cap (40,000)
        source_gl_account="1010",
        hs_code="8471.30",
        exemption_hs_codes=["3004.90"],
        exemption_expires_at=datetime.now(timezone.utc) - timedelta(days=2),
    )
    res = solve_logistics_problem(req)
    assert "ESCROW_1010_DIRECT_MUTATION_BLOCKED" in res.constraint_violations
    assert "FUEL_ADVANCE_EXCEEDS_40PCT_CAP" in res.constraint_violations
    assert "EXEMPTION_EXPIRED" in res.constraint_violations
    assert "HS_CODE_NOT_COVERED_BY_EXEMPTION" in res.constraint_violations
    assert all(a.requires_maker_checker is True for a in res.proposed_actions)

    fuel_action = next(a for a in res.proposed_actions if a.action_type == "DRAFT_JOURNAL_ENTRY")
    assert fuel_action.payload["capped_fuel_advance_cents"] == 40_000


@pytest.mark.asyncio
async def test_phase10_scoped_chat_quote_po_cards_and_solver_maker_checker_draft(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase10-jwt-secret-key-0123456789")

    tid_a = uuid.uuid4()
    tid_b = uuid.uuid4()
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()

    for tid, slug in ((tid_a, "tenant-a"), (tid_b, "tenant-b")):
        db_session.add(
            Tenant(
                id=tid,
                slug=slug,
                name_en=slug,
                name_ar=slug,
                tenant_type=TenantType.CARRIER_FLEET,
                default_currency=CurrencyCode.USD,
            )
        )
    await db_session.flush()

    for uid, tid, email in (
        (user_a, tid_a, "ops@tenant-a.org"),
        (user_b, tid_b, "ops@tenant-b.org"),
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
                role=UserRole.ACCOUNTANT,
                preferred_locale=LocaleCode.AR,
                preferred_currency=CurrencyCode.USD,
            )
        )
    await db_session.commit()

    hdr_a = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=user_a, role='FINANCE_CONTROLLER', tenant_id=tid_a, tenant_slug='tenant-a', email='ops@tenant-a.org')}"
    }
    hdr_b = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=user_b, role='FINANCE_CONTROLLER', tenant_id=tid_b, tenant_slug='tenant-b', email='ops@tenant-b.org')}"
    }

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Create scoped thread for Tenant A
            r_thr = await client.post(
                "/api/v2/phase10/chat/threads",
                headers=hdr_a,
                json={
                    "channel_type": "PO",
                    "linked_entity_type": "PO",
                    "linked_entity_id": "po-ungm-01",
                    "linked_entity_ref": "PO-UNGM-2026-001",
                    "title_en": "Cold-Chain PO Dispatch",
                    "title_ar": "تشغيل أمر شراء سلسلة التبريد",
                },
            )
            assert r_thr.status_code == 201
            thr_id = r_thr.json()["thread"]["id"]

            # 2. Post PO_CARD with SHA-256 attachment
            r_msg = await client.post(
                f"/api/v2/phase10/chat/threads/{thr_id}/messages",
                headers=hdr_a,
                json={
                    "message_type": "PO_CARD",
                    "body": "Issued PO-UNGM-2026-001 for 5 reefers.",
                    "card_payload": {
                        "entity_ref": "PO-UNGM-2026-001",
                        "amount_cents": 260_000_00,
                        "currency": "USD",
                        "status": "PO_ISSUED",
                    },
                    "attachments": [
                        {
                            "file_name": "PO_UNGM_2026_001.pdf",
                            "mime_type": "application/pdf",
                            "file_size_bytes": 124500,
                            "attachment_kind": "PDF",
                            "storage_url": "https://cdn.trucker-ye.online/docs/po-001.pdf",
                        }
                    ],
                },
            )
            assert r_msg.status_code == 201
            msg_json = r_msg.json()["message"]
            assert len(msg_json["audit_ref_sha256"]) == 64
            assert len(msg_json["attachments"]) == 1
            assert len(msg_json["attachments"][0]["sha256_digest"]) == 64

            # 3. Tenant B strictly blocked (403) from reading or posting to Tenant A's thread
            r_b_read = await client.get(
                f"/api/v2/phase10/chat/threads/{thr_id}/messages",
                headers=hdr_b,
            )
            assert r_b_read.status_code == 403

            r_b_post = await client.post(
                f"/api/v2/phase10/chat/threads/{thr_id}/messages",
                headers=hdr_b,
                json={"message_type": "TEXT", "body": "Cross-tenant intrusion attempt"},
            )
            assert r_b_post.status_code == 403

            # Tenant B listing threads sees 0 of Tenant A's threads
            r_b_list = await client.get("/api/v2/phase10/chat/threads", headers=hdr_b)
            assert r_b_list.status_code == 200
            assert r_b_list.json()["count"] == 0

            # 4. AI Logistics Solver queues Maker-Checker draft when create_maker_checker_draft=True
            r_slv = await client.post(
                "/api/v2/phase8/ai/logistics-solver",
                headers=hdr_a,
                json={
                    "tenant_id": str(tid_a),
                    "role": "TENANT_ADMIN",
                    "locale": "en",
                    "problem_statement": "Advance 50% fuel from 1010 escrow account",
                    "gross_freight_cents": 200_000,
                    "requested_fuel_advance_cents": 100_000,
                    "source_gl_account": "1010",
                    "create_maker_checker_draft": True,
                },
            )
            assert r_slv.status_code == 200
            slv_data = r_slv.json()
            assert slv_data["maker_checker_approval_id"] is not None
            assert "ESCROW_1010_DIRECT_MUTATION_BLOCKED" in slv_data["constraint_violations"]
            assert "FUEL_ADVANCE_EXCEEDS_40PCT_CAP" in slv_data["constraint_violations"]
    finally:
        app.dependency_overrides.pop(get_tenant_async_session, None)
