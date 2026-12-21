"""Phase 7 Cross-Tenant Isolation Tests for Hardened Phase 2–5 Accounting Endpoints.

Verifies that non-SUPER_ADMIN actors from Tenant B receive 403 Forbidden when attempting
to read or mutate Tenant A's AR invoices, bank accounts, journals, fixed assets,
consolidation groups, or outbox DLQ events even on a shared fallback database session.
"""

from __future__ import annotations

import uuid
from datetime import date

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.accounting_service import AccountingService, JournalLineInput
from apps.api_python.bank_reconciliation_service import BankReconciliationService
from apps.api_python.consolidation_service import ConsolidationService
from apps.api_python.fixed_assets_service import FixedAssetsService
from apps.api_python.main import app
from apps.api_python.models import Base, CurrencyCode, Tenant, TenantType, seed_accounting_defaults
from apps.api_python.outbox_accounting_service import OutboxAccountingService
from apps.api_python.subledger_service import SubledgerLineInput, SubledgerService
from apps.api_python.tenant_db import get_tenant_async_session


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        await seed_accounting_defaults(session)
        await session.commit()
        yield session
    await engine.dispose()


@pytest.mark.asyncio
async def test_phase7_cross_tenant_blocking_across_phases_2_to_5(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase7-jwt-secret-key-0123456789")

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

    # Seed Tenant A objects: AR invoice, Bank Account, Journal, Fixed Asset, Consolidation Group, Outbox DLQ
    inv_a = await SubledgerService.create_and_issue_ar_invoice(
        db_session,
        tenant_id=tid_a,
        customer_tenant_id=tid_a,
        issue_date=date(2026, 5, 1),
        due_date=date(2026, 5, 31),
        currency_code=CurrencyCode.USD,
        lines=[
            SubledgerLineInput(
                description_en="Tenant A freight",
                description_ar="شحنة أ",
                unit_amount_cents=1000_00,
                account_code="4020",
            )
        ],
        actor_user_id=user_a,
    )
    ba_a = await BankReconciliationService.create_bank_account(
        db_session,
        tenant_id=tid_a,
        account_name="Tenant A Treasury",
        bank_name="CAC Bank",
        iban_masked="YE00****001",
        currency_code=CurrencyCode.USD,
        gl_account_code="1000",
    )
    je_a = await AccountingService.post_journal_entry(
        db_session,
        idempotency_key="p7-je-a-1",
        reference_type="MANUAL",
        reference_id=uuid.uuid4(),
        description_en="Tenant A entry",
        description_ar="قيد أ",
        entry_date=date(2026, 5, 2),
        tenant_id=tid_a,
        lines=[
            JournalLineInput(account_code="1000", debit_cents=500_00, credit_cents=0, tenant_id=tid_a),
            JournalLineInput(account_code="4020", debit_cents=0, credit_cents=500_00, tenant_id=tid_a),
        ],
    )
    fa_a = await FixedAssetsService.capitalize_asset(
        db_session,
        tenant_id=tid_a,
        category_code="HEAVY_TRUCKS",
        asset_code="TRK-A-01",
        name_en="Truck A",
        name_ar="شاحنة أ",
        acquisition_date=date(2026, 5, 2),
        acquisition_cost_cents=50_000_00,
        actor_user_id=user_a,
    )
    grp_a = await ConsolidationService.create_group(
        db_session, code="GRP-A", name_en="Group A", name_ar="مجموعة أ", actor_user_id=user_a
    )
    await ConsolidationService.add_entity(
        db_session, group_id=uuid.UUID(grp_a["id"]), tenant_id=tid_a, entity_name="Alpha", is_parent=True
    )
    ob_a = await OutboxAccountingService.enqueue_event(
        db_session,
        idempotency_key="p7-dlq-a-1",
        event_type="FUEL_ADVANCE_DISBURSED",
        aggregate_type="SHIPMENT",
        aggregate_id=str(uuid.uuid4()),
        payload={"gross_freight_cents": 1000_00, "advance_cents": 900_00},
        tenant_id=tid_a,
        max_retries=1,
    )
    await OutboxAccountingService.process_pending_batch(db_session, ignore_schedule=True, tenant_id=tid_a)
    await db_session.commit()

    tok_b_ctrl = create_accounting_jwt(
        user_id=user_b, role="FINANCE_CONTROLLER", tenant_id=tid_b, tenant_slug="tenant-beta"
    )
    hdr_b = {"Authorization": f"Bearer {tok_b_ctrl}"}

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Phase 2: Cross-tenant AR allocation -> 403
            r1 = await client.post(
                "/api/v2/accounting/ar/allocations",
                headers=hdr_b,
                json={
                    "invoice_id": inv_a["id"],
                    "received_local_minor": 100_00,
                    "receipt_date": "2026-05-05",
                },
            )
            assert r1.status_code == 403

            # Phase 2: Cross-tenant Bank auto-match -> 403
            r2 = await client.post(
                f"/api/v2/accounting/bank/reconciliations/auto-match?bank_account_id={ba_a['id']}",
                headers=hdr_b,
            )
            assert r2.status_code == 403

            # Phase 3: Cross-tenant Journal detail -> 403
            r3 = await client.get(f"/api/v2/accounting/journals/{je_a.id}", headers=hdr_b)
            assert r3.status_code == 403

            # Phase 4: Cross-tenant Fixed Asset transfer -> 403
            r4 = await client.post(
                f"/api/v2/accounting/assets/{fa_a['id']}/transfer",
                headers=hdr_b,
                json={"new_location_label": "Hijacked Yard", "transfer_date": "2026-05-10"},
            )
            assert r4.status_code == 403

            # Phase 5: Cross-tenant Consolidation run -> 403
            r5 = await client.post(
                f"/api/v2/accounting/consolidation/groups/{grp_a['id']}/run",
                headers=hdr_b,
                json={"period_name": "2026-05", "as_of_date": "2026-05-31"},
            )
            assert r5.status_code == 403

            # Phase 5: Cross-tenant Outbox DLQ replay -> 403
            r6 = await client.post(
                f"/api/v2/accounting/outbox/{ob_a['id']}/replay",
                headers=hdr_b,
                json={"payload_override": {"advance_cents": 300_00}},
            )
            assert r6.status_code == 403

            # Wave 1/2: Cross-tenant Bank Accounts, Tie-Out & Counterparty Statements -> 403
            r7 = await client.get(
                f"/api/v2/accounting/bank/accounts?tenant_id={tid_a}",
                headers=hdr_b,
            )
            assert r7.status_code == 403

            r8 = await client.get(
                f"/api/v2/accounting/reconciliation/tieout?tenant_id={tid_a}",
                headers=hdr_b,
            )
            assert r8.status_code == 403

            r9 = await client.get(
                f"/api/v2/accounting/statements/counterparty?party_type=SHIPPER&tenant_id={tid_a}",
                headers=hdr_b,
            )
            assert r9.status_code == 403

            # Shipper Admin of Tenant B cannot inspect Tenant A's party statement -> 403
            tok_b_shipper = create_accounting_jwt(
                user_id=uuid.uuid4(),
                role="SHIPPER_ADMIN",
                tenant_id=tid_b,
                tenant_slug="tenant-beta",
            )
            r10 = await client.get(
                f"/api/v2/accounting/statements/counterparty?party_type=SHIPPER&party_tenant_id={tid_a}",
                headers={"Authorization": f"Bearer {tok_b_shipper}"},
            )
            assert r10.status_code == 403

            # Wave 3: Cross-tenant Recurring Schedules list & run-due -> 403
            r11 = await client.get(
                f"/api/v2/accounting/recurring-schedules?tenant_id={tid_a}",
                headers=hdr_b,
            )
            assert r11.status_code == 403

            r12 = await client.post(
                f"/api/v2/accounting/recurring-schedules/run-due?tenant_id={tid_a}",
                headers=hdr_b,
                json={"as_of_date": "2026-05-15"},
            )
            assert r12.status_code == 403

            # Wave 4: Shipper cannot access private payment gateways -> 403, but can read sanitized public-channels -> 200
            r13 = await client.get(
                "/api/v2/accounting/payment-gateways",
                headers={"Authorization": f"Bearer {tok_b_shipper}"},
            )
            assert r13.status_code == 403

            r14 = await client.get(
                "/api/v2/accounting/payment-gateways/public-channels",
                headers={"Authorization": f"Bearer {tok_b_shipper}"},
            )
            assert r14.status_code == 200

            # Wave 4: Tenant B controller cannot inspect Tenant A gateways or create PLATFORM 1010 escrow gateway -> 403
            r15 = await client.get(
                f"/api/v2/accounting/payment-gateways?tenant_id={tid_a}",
                headers=hdr_b,
            )
            assert r15.status_code == 403

            r16 = await client.post(
                "/api/v2/accounting/payment-gateways",
                headers=hdr_b,
                json={
                    "party_scope": "PLATFORM",
                    "provider": "KURAIMI_API",
                    "display_name_en": "Hijack Escrow",
                    "display_name_ar": "محاولة اختراق",
                    "merchant_id": "M-BAD",
                    "is_escrow_gateway": True,
                },
            )
            assert r16.status_code == 403
    finally:
        app.dependency_overrides.clear()
