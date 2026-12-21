"""Phase 11 Tests: Gemini Model Routing, ar-YE Glossary, SynthID Disclosure, Reconciliation Copilot & Voice Session Scope."""

from __future__ import annotations

import uuid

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
    Tenant,
    TenantType,
    User,
    UserRole,
)
from apps.api_python.phase11_ai_copilot_router import (
    GLOSSARY_VERSION,
    build_ai_disclosure,
    select_gemini_model_for_prompt,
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


def test_gemini_model_routing_and_synthid_disclosure(monkeypatch: pytest.MonkeyPatch) -> None:
    fast = select_gemini_model_for_prompt("Where is truck YE-4401 right now?")
    assert fast["complexity"] == "operational"
    assert fast["selected_model"] == "gemini-2.5-flash"

    deep = select_gemini_model_for_prompt("مطابقة حساب أمانة الضمان 1010 وتدقيق الفروقات")
    assert deep["complexity"] == "deep_reasoning"
    assert deep["selected_model"] == "gemini-2.5-pro"
    assert deep["fallback_model"] == "gemini-2.5-flash"

    monkeypatch.setenv("TRUCKER_GEMINI_LIVE_MODEL", "gemini-2.5-flash-native-audio")
    voice = select_gemini_model_for_prompt("hello", mode="voice")
    assert voice["complexity"] == "live_voice"
    assert voice["selected_model"] == "gemini-2.5-flash-native-audio"

    audio_disc = build_ai_disclosure("gemini-2.5-flash-preview-tts", "AUDIO")
    assert audio_disc["synthid_watermark"] == "GEMINI_SYNTHID_AUDIO"
    assert audio_disc["maker_checker_required"] is True


@pytest.mark.asyncio
async def test_phase11_glossary_reconciliation_briefing_and_voice_session_scope(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase11-jwt-secret-key-0123456789")

    tid_a = uuid.uuid4()
    tid_b = uuid.uuid4()
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()

    for tid, slug in ((tid_a, "tenant-alpha"), (tid_b, "tenant-beta")):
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
        (user_a, tid_a, "fin@alpha.org"),
        (user_b, tid_b, "fin@beta.org"),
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
        "Authorization": f"Bearer {create_accounting_jwt(user_id=user_a, role='FINANCE_CONTROLLER', tenant_id=tid_a, tenant_slug='tenant-alpha', email='fin@alpha.org')}"
    }
    hdr_b = {
        "Authorization": f"Bearer {create_accounting_jwt(user_id=user_b, role='FINANCE_CONTROLLER', tenant_id=tid_b, tenant_slug='tenant-beta', email='fin@beta.org')}"
    }

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Glossary endpoint
            r_gl = await client.get("/api/v2/phase11/ai/glossary", headers=hdr_a)
            assert r_gl.status_code == 200
            assert r_gl.json()["glossary_version"] == GLOSSARY_VERSION
            assert r_gl.json()["terms_count"] >= 10

            # 2. Read-only reconciliation briefing + SynthID disclosure + cross-tenant block
            r_br_cross = await client.post(
                "/api/v2/phase11/ai/reconciliation-briefing",
                headers=hdr_b,
                json={"prompt": "Audit trial balance", "tenant_id": str(tid_a)},
            )
            assert r_br_cross.status_code == 403

            r_br = await client.post(
                "/api/v2/phase11/ai/reconciliation-briefing",
                headers=hdr_a,
                json={"prompt": "Reconcile escrow 1010 and trial balance", "locale": "ar-YE"},
            )
            assert r_br.status_code == 200
            bj = r_br.json()
            assert bj["read_only"] is True
            assert bj["model_routing"]["selected_model"] == "gemini-2.5-pro"
            assert bj["ai_disclosure"]["synthid_watermark"] == "AI_BRIEFING_DISCLOSURE"
            assert bj["metrics"]["escrow_1010_segregated"] is True

            # 3. Mint ephemeral voice session -> verify SynthID audio disclosure & tenant-scoped listing/revocation
            r_vs = await client.post(
                "/api/v2/ai/voice-session",
                headers=hdr_a,
                json={"mode": "duplex", "locale": "ar-YE"},
            )
            assert r_vs.status_code == 200
            vs_json = r_vs.json()
            sess_id = vs_json["session_id"]
            assert vs_json["ai_disclosure"]["synthid_watermark"] == "GEMINI_SYNTHID_AUDIO"

            # Tenant A lists its session (redacted, no token hash)
            r_list_a = await client.get("/api/v2/phase11/ai/voice-sessions", headers=hdr_a)
            assert r_list_a.status_code == 200
            assert r_list_a.json()["count"] == 1
            assert "ephemeral_token_hash" not in r_list_a.json()["sessions"][0]

            # Tenant B sees 0 sessions and gets 403 trying to revoke Tenant A's session
            r_list_b = await client.get("/api/v2/phase11/ai/voice-sessions", headers=hdr_b)
            assert r_list_b.status_code == 200
            assert r_list_b.json()["count"] == 0

            r_rev_b = await client.post(
                f"/api/v2/phase11/ai/voice-sessions/{sess_id}/revoke",
                headers=hdr_b,
            )
            assert r_rev_b.status_code == 403

            # Tenant A revokes its own session cleanly
            r_rev_a = await client.post(
                f"/api/v2/phase11/ai/voice-sessions/{sess_id}/revoke",
                headers=hdr_a,
            )
            assert r_rev_a.status_code == 200
            assert r_rev_a.json()["status"] == "REVOKED"

            prov_rows = (await db_session.scalars(select(AiToolProvenanceLog))).all()
            tool_names = {p.tool_name for p in prov_rows}
            assert {"reconciliation_briefing", "mint_ephemeral_voice_session", "revoke_voice_session"}.issubset(
                tool_names
            )
    finally:
        app.dependency_overrides.pop(get_tenant_async_session, None)
