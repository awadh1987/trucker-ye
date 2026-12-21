"""Phase 8 Global Upgrade Tests: Sovereign TLS/DEK, Maker-Checker SoD, Sealed UNGM Tenders & AI Provenance."""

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
    AiToolProvenanceLog,
    Base,
    CurrencyCode,
    LocaleCode,
    TenderBidDbRecord,
    TenderDbRecord,
    Tenant,
    TenantType,
    User,
    UserRole,
)
from apps.api_python.tenant_db import (
    decrypt_with_tenant_dek,
    encrypt_with_tenant_dek,
    enforce_external_postgres_tls,
    generate_tenant_dek_envelope,
    get_tenant_async_session,
    test_dsn_connectivity,
)


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


def test_external_postgres_tls_enforcement_and_dek_envelope() -> None:
    # External host enforces ssl=require
    url, connect_args = enforce_external_postgres_tls(
        "postgresql+asyncpg://user:pass@db.sovereign-tenant.example:5432/trucker"
    )
    assert url.startswith("postgresql+asyncpg://")
    assert connect_args["ssl"] == "require"

    # Explicit sslmode=disable on external host must be rejected
    with pytest.raises(ValueError, match="require TLS"):
        enforce_external_postgres_tls(
            "postgresql+asyncpg://user:pass@db.sovereign-tenant.example:5432/trucker?sslmode=disable"
        )

    # Localhost does not require external TLS
    _, local_args = enforce_external_postgres_tls("postgresql+asyncpg://u:p@127.0.0.1:5432/trucker")
    assert "ssl" not in local_args

    # Per-tenant DEK envelope wrapping & isolation
    key_ref_a, wrapped_a = generate_tenant_dek_envelope("tenant-alpha")
    _, wrapped_b = generate_tenant_dek_envelope("tenant-beta")
    assert key_ref_a == "kms://trucker-os/tenants/tenant-alpha/dek-v1"
    ct = encrypt_with_tenant_dek("postgresql://secret:pw@ext.host/db", wrapped_a)
    assert ct.startswith("enc:dek:v1:")
    assert decrypt_with_tenant_dek(ct, wrapped_a) == "postgresql://secret:pw@ext.host/db"
    assert decrypt_with_tenant_dek(ct, wrapped_b) is None


@pytest.mark.asyncio
async def test_connectivity_probe_rejects_external_plaintext_dsn() -> None:
    res = await test_dsn_connectivity(
        "postgresql://user:pass@ext.example.com:5432/prod?sslmode=disable"
    )
    assert res["ok"] is False
    assert res["tls_enforced"] is False
    assert "TLS" in res["message"]


@pytest.mark.asyncio
async def test_phase8_maker_checker_sealed_tenders_and_ai_provenance(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase8-jwt-secret-key-0123456789")

    tid_a = uuid.uuid4()
    tid_b = uuid.uuid4()
    maker_a = uuid.uuid4()
    checker_a = uuid.uuid4()
    user_b = uuid.uuid4()

    for tid, slug in ((tid_a, "ungm-alpha"), (tid_b, "carrier-beta")):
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
        (maker_a, tid_a, "maker@alpha.org", UserRole.ACCOUNTANT),
        (checker_a, tid_a, "checker@alpha.org", UserRole.SUPER_ADMIN),
        (user_b, tid_b, "ctrl@beta.org", UserRole.ACCOUNTANT),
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

    future_open = datetime.now(timezone.utc) + timedelta(hours=2)
    tender = TenderDbRecord(
        id="tnd-sealed-001",
        tender_number="UN-TND-2026-SEAL1",
        tenant_id=str(tid_a),
        tenant_slug="ungm-alpha",
        issuer_type="UN_NGO",
        title="Sealed Relief Convoy Aden -> Sanaa",
        origin="Aden Port",
        destination="Sanaa Hub",
        is_sealed=True,
        bid_opening_at=future_open,
        status="BIDDING_OPEN",
    )
    db_session.add(tender)
    await db_session.commit()

    hdr_maker_a = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=maker_a, role='FINANCE_CONTROLLER', tenant_id=tid_a, tenant_slug='ungm-alpha', email='maker@alpha.org')}"
    }
    hdr_checker_a = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=checker_a, role='FINANCE_CONTROLLER', tenant_id=tid_a, tenant_slug='ungm-alpha', email='checker@alpha.org')}"
    }
    hdr_user_b = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=user_b, role='FINANCE_CONTROLLER', tenant_id=tid_b, tenant_slug='carrier-beta', email='ctrl@beta.org')}"
    }

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. AI-proposed Escrow Release enters PENDING_CHECKER + logs provenance
            r_prop = await client.post(
                "/api/v2/accounting/maker-checker/proposals",
                headers=hdr_maker_a,
                json={
                    "action_type": "ESCROW_RELEASE",
                    "resource_type": "ESCROW_CONTRACT",
                    "resource_id": "esc-1001",
                    "initiated_by_ai": True,
                    "ai_agent_name": "MERCURY",
                    "payload": {"amount_cents": 250000, "api_secret": "must-redact"},
                },
            )
            assert r_prop.status_code == 201
            prop_id = r_prop.json()["proposal"]["id"]
            assert r_prop.json()["proposal"]["payload"]["api_secret"] == "***REDACTED***"

            # Maker cannot approve own proposal -> 403 SoD
            r_self = await client.post(
                f"/api/v2/accounting/maker-checker/proposals/{prop_id}/decide",
                headers=hdr_maker_a,
                json={"decision": "APPROVED"},
            )
            assert r_self.status_code == 403

            # Cross-tenant checker blocked -> 403
            r_cross = await client.post(
                f"/api/v2/accounting/maker-checker/proposals/{prop_id}/decide",
                headers=hdr_user_b,
                json={"decision": "APPROVED"},
            )
            assert r_cross.status_code == 403

            # Independent same-tenant checker approves -> 200
            r_ok = await client.post(
                f"/api/v2/accounting/maker-checker/proposals/{prop_id}/decide",
                headers=hdr_checker_a,
                json={"decision": "APPROVED", "checker_note": "Verified ePOD"},
            )
            assert r_ok.status_code == 200
            assert r_ok.json()["proposal"]["status"] == "APPROVED"

            # 2. Sealed tender bid custody
            r_bid = await client.post(
                "/api/v2/phase8/tenders/tnd-sealed-001/sealed-bids",
                headers=hdr_maker_a,
                json={
                    "bidder_tenant_slug": "carrier-beta",
                    "bidder_name": "Beta Logistics",
                    "unit_rate_cents": 45000,
                    "total_bid_cents": 225000,
                    "proposal_notes": "5 certified reefers ready",
                },
            )
            assert r_bid.status_code == 201
            bid_id = r_bid.json()["bid_id"]
            stored_bid = await db_session.scalar(
                select(TenderBidDbRecord).where(TenderBidDbRecord.id == bid_id)
            )
            assert stored_bid is not None
            assert stored_bid.total_bid_cents == 0
            assert stored_bid.sealed_payload_enc is not None
            assert stored_bid.sealed_payload_enc.startswith("enc:dek:v1:")

            # Cannot unseal before bid_opening_at -> 403
            r_early = await client.post(
                "/api/v2/phase8/tenders/tnd-sealed-001/unseal",
                headers=hdr_checker_a,
            )
            assert r_early.status_code == 403

            # Advance past bid_opening_at -> unseal succeeds
            tender.bid_opening_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            await db_session.commit()

            r_unseal = await client.post(
                "/api/v2/phase8/tenders/tnd-sealed-001/unseal",
                headers=hdr_checker_a,
            )
            assert r_unseal.status_code == 200
            assert r_unseal.json()["unsealed_bids_count"] == 1
            await db_session.refresh(stored_bid)
            assert stored_bid.total_bid_cents == 225000
            assert stored_bid.proposal_notes == "5 certified reefers ready"

            # 3. Auditable Q&A broadcast
            r_qa = await client.post(
                "/api/v2/phase8/tenders/tnd-sealed-001/qa",
                headers=hdr_maker_a,
                json={
                    "question_text": "Is customs exemption certificate issued by UN cluster?",
                    "answer_text": "Yes, UNGM exemption certificate is attached to Lot-1.",
                    "broadcast_now": True,
                },
            )
            assert r_qa.status_code == 201
            assert r_qa.json()["qa"]["broadcast_at"] is not None

            # 4. Gemini Live ephemeral token + tool provenance redaction
            r_tok = await client.post(
                "/api/v2/phase8/ai/voice-sessions/ephemeral-token",
                headers=hdr_maker_a,
                json={"locale": "ar", "ttl_seconds": 120},
            )
            assert r_tok.status_code == 201
            sess_id = r_tok.json()["session_id"]
            assert r_tok.json()["ephemeral_token"].startswith("eph_")

            r_prov = await client.post(
                "/api/v2/phase8/ai/tool-provenance",
                headers=hdr_maker_a,
                json={
                    "session_id": sess_id,
                    "agent_name": "NOVA",
                    "tool_name": "quote_corridor",
                    "args": {"origin": "YE-ADE", "dsn": "postgresql://u:p@host/db"},
                    "outcome_status": "EXECUTED",
                },
            )
            assert r_prov.status_code == 201
            assert r_prov.json()["redacted_args"]["dsn"] == "***REDACTED***"

            prov_rows = (await db_session.scalars(select(AiToolProvenanceLog))).all()
            assert len(prov_rows) >= 2
    finally:
        app.dependency_overrides.pop(get_tenant_async_session, None)
