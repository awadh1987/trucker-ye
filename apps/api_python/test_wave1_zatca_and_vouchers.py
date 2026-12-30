"""Wave 1 Acceptance Tests — ZATCA Phase 2 UBL 2.1, TLV QR, Hash Chain & Gapless Vouchers."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    GaplessVoucherSequenceService,
    JournalLineInput,
    UnbalancedJournalError,
)
from apps.api_python.models import Tenant, TenantType, bootstrap_database
from apps.api_python.tax_engine_service import (
    ZATCA_GENESIS_HASH,
    TaxEngineService,
    canonicalize_ubl_xml_pure_python,
    decode_zatca_tlv_base64,
    enforce_un_ngo_zero_tax_lock,
    generate_secp256k1_keypair,
    is_un_ngo_tax_exempt_tenant,
    verify_zatca_phase2_qr_base64,
)


async def _make_db():
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    await bootstrap_database(eng)
    sf = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
    return eng, sf


def test_zatca_phase2_ubl21_qr_and_hash_chain_isolation() -> None:
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    TaxEngineService.reset_tenant_zatca_chain(tenant_a)
    TaxEngineService.reset_tenant_zatca_chain(tenant_b)

    inv1 = TaxEngineService.generate_zatca_phase2_invoice(
        tenant_id=tenant_a,
        invoice_number="INV-A-0001",
        seller_name="Trucker-YE Logistics LLC",
        seller_vat="300000000000003",
        buyer_name="Red Sea Imports & Co.",
        buyer_vat="311111111100003",
        subtotal_cents=100_000,
        vat_rate_bps=1500,
        currency_code="SAR",
        is_b2b=True,
        document_type_code="388",
        issue_datetime=datetime(2026, 12, 29, 10, 0, 0, tzinfo=timezone.utc),
    )
    assert inv1["icv"] == 1
    assert inv1["previous_invoice_hash"] == ZATCA_GENESIS_HASH
    assert inv1["vat_cents"] == 15_000
    assert inv1["total_cents"] == 115_000
    assert inv1["qr_verified"] is True
    assert inv1["simulated"] is True
    assert inv1["certified_production_gateway"] is False
    assert "<ext:UBLExtensions>" in inv1["ubl_xml"]
    assert "<ext:UBLExtensions>" not in canonicalize_ubl_xml_pure_python(inv1["ubl_xml"]).decode("utf-8")

    tags = decode_zatca_tlv_base64(inv1["qr_code_base64"])
    assert set(range(1, 10)).issubset(tags.keys())
    qr_check = verify_zatca_phase2_qr_base64(inv1["qr_code_base64"])
    assert qr_check["valid"] is True
    assert qr_check["ecdsa_signature_valid"] is True
    assert qr_check["phase"] == 2
    assert qr_check["total_amount"] == "1150.00"
    assert qr_check["vat_amount"] == "150.00"

    inv2 = TaxEngineService.generate_zatca_phase2_invoice(
        tenant_id=tenant_a,
        invoice_number="INV-A-0002",
        seller_name="Trucker-YE Logistics LLC",
        seller_vat="300000000000003",
        buyer_name="Red Sea Imports & Co.",
        buyer_vat="311111111100003",
        subtotal_cents=50_000,
        vat_rate_bps=1500,
        document_type_code="381",
        billing_reference_id="INV-A-0001",
        instruction_note="Rate adjustment credit note",
    )
    assert inv2["icv"] == 2
    assert inv2["previous_invoice_hash"] == inv1["invoice_hash_b64"]
    assert "<cac:BillingReference>" in inv2["ubl_xml"]

    # Tenant B chain starts independently at genesis
    inv_b1 = TaxEngineService.generate_zatca_phase2_invoice(
        tenant_id=tenant_b,
        invoice_number="INV-B-0001",
        seller_name="Aden Marine Corp",
        seller_vat="300000000000003",
        buyer_name="Sana'a Trading",
        subtotal_cents=25_000,
        vat_rate_bps=500,
    )
    assert inv_b1["icv"] == 1
    assert inv_b1["previous_invoice_hash"] == ZATCA_GENESIS_HASH

    assert TaxEngineService.verify_tenant_zatca_chain(tenant_a)["valid"] is True
    assert TaxEngineService.verify_tenant_zatca_chain(tenant_a)["chain_length"] == 2
    assert TaxEngineService.verify_tenant_zatca_chain(tenant_b)["chain_length"] == 1


def test_zatca_un_ngo_humanitarian_zero_tax_exempt_lock() -> None:
    assert is_un_ngo_tax_exempt_tenant("UN_NGO_HUMANITARIAN") is True
    assert is_un_ngo_tax_exempt_tenant("SHIPPER_COMMERCIAL") is False
    assert enforce_un_ngo_zero_tax_lock("UN_NGO_HUMANITARIAN", vat_rate_bps=0, vat_amount_cents=0) == (0, 0)

    with pytest.raises(AccountingError, match="UN_NGO_HUMANITARIAN"):
        enforce_un_ngo_zero_tax_lock("UN_NGO_HUMANITARIAN", vat_rate_bps=1500, vat_amount_cents=0)

    with pytest.raises(AccountingError, match="UN_NGO_HUMANITARIAN"):
        TaxEngineService.generate_zatca_phase2_invoice(
            tenant_id=uuid.uuid4(),
            invoice_number="NGO-BAD-001",
            seller_name="UNICEF Relief Corridor",
            seller_vat="300000000000003",
            buyer_name="Yemen Nutrition Hub",
            subtotal_cents=100_000,
            vat_rate_bps=1500,
            tenant_type="UN_NGO_HUMANITARIAN",
        )

    ngo_ok = TaxEngineService.generate_zatca_phase2_invoice(
        tenant_id=uuid.uuid4(),
        invoice_number="NGO-OK-001",
        seller_name="UNICEF Relief Corridor",
        seller_vat="300000000000003",
        buyer_name="Yemen Nutrition Hub",
        subtotal_cents=200_000,
        vat_rate_bps=0,
        tenant_type="UN_NGO_HUMANITARIAN",
    )
    assert ngo_ok["is_un_ngo_exempt"] is True
    assert ngo_ok["tax_category"] == "E"
    assert ngo_ok["vat_cents"] == 0
    assert ngo_ok["total_cents"] == 200_000
    assert "VATEX-SA-29" in ngo_ok["ubl_xml"]
    assert ngo_ok["qr_verification"]["is_zero_vat"] is True


def test_zatca_production_mode_fail_closed() -> None:
    _, priv_pem, _ = generate_secp256k1_keypair()
    with pytest.raises(AccountingError, match="15-digit Saudi VAT"):
        TaxEngineService.generate_zatca_phase2_invoice(
            invoice_number="PROD-001",
            seller_name="Bad VAT Seller",
            seller_vat="12345",
            buyer_name="Buyer",
            subtotal_cents=1000,
            mode="production",
            private_key_pem=priv_pem,
            certificate_pem="stub",
        )


@pytest.mark.asyncio
async def test_gapless_voucher_sequence_and_1010_vs_1000_segregation() -> None:
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            tenant_a = Tenant(
                slug="voucher-a",
                name_en="Tenant A",
                name_ar="أ",
                tenant_type=TenantType.SHIPPER_ENTERPRISE,
            )
            tenant_b = Tenant(
                slug="voucher-b",
                name_en="Tenant B",
                name_ar="ب",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add_all([tenant_a, tenant_b])
            await s.flush()

            preview = await GaplessVoucherSequenceService.preview_next_number(
                s, tenant_id=tenant_a.id, doc_type="ESC", fiscal_year=2026
            )
            assert preview == "ESC-2026-000001"

            v1 = await AccountingService.post_balanced_voucher(
                s,
                tenant_id=tenant_a.id,
                journal_scope="ESCROW_1010",
                description_en="Escrow deposit #1",
                description_ar="إيداع ضمان 1",
                entry_date=date(2026, 12, 29),
                allow_control_account_posting=True,
                lines=[
                    JournalLineInput(account_code="1010", debit_cents=50_000),
                    JournalLineInput(account_code="2100", credit_cents=50_000),
                ],
            )
            v2 = await AccountingService.post_balanced_voucher(
                s,
                tenant_id=tenant_a.id,
                journal_scope="ESCROW_1010",
                description_en="Escrow deposit #2",
                description_ar="إيداع ضمان 2",
                entry_date=date(2026, 12, 29),
                allow_control_account_posting=True,
                lines=[
                    JournalLineInput(account_code="1010", debit_cents=25_000),
                    JournalLineInput(account_code="2100", credit_cents=25_000),
                ],
            )
            opx_b1 = await AccountingService.post_balanced_voucher(
                s,
                tenant_id=tenant_b.id,
                journal_scope="OPERATING_1000",
                description_en="Operating payout B #1",
                description_ar="صرف تشغيلي ب 1",
                entry_date=date(2026, 12, 29),
                allow_control_account_posting=True,
                lines=[
                    JournalLineInput(account_code="2000", debit_cents=10_000),
                    JournalLineInput(account_code="1000", credit_cents=10_000),
                ],
            )
            assert v1.entry_number == "ESC-2026-000001"
            assert v2.entry_number == "ESC-2026-000002"
            assert opx_b1.entry_number == "OPX-2026-000001"

            # SEC-006: Direct posting to control accounts MUST be blocked by default
            with pytest.raises(AccountingError):
                await AccountingService.post_balanced_voucher(
                    s,
                    tenant_id=tenant_a.id,
                    journal_scope="OPERATING_1000",
                    description_en="Direct control account bypass attempt",
                    description_ar="محاولة تجاوز حساب رقابي",
                    entry_date=date(2026, 12, 29),
                    lines=[
                        JournalLineInput(account_code="2000", debit_cents=10_000),
                        JournalLineInput(account_code="1000", credit_cents=10_000),
                    ],
                )

            # SEC-006: Cross-tenant ledger line poisoning MUST be rejected
            with pytest.raises(PermissionError, match="Cross-tenant"):
                await AccountingService.post_balanced_voucher(
                    s,
                    tenant_id=tenant_a.id,
                    journal_scope="OPERATING_1000",
                    description_en="Cross-tenant poison attempt",
                    description_ar="تسميم دفتر أستاذ",
                    entry_date=date(2026, 12, 29),
                    lines=[
                        JournalLineInput(account_code="5010", debit_cents=5_000, tenant_id=tenant_b.id),
                        JournalLineInput(account_code="1000", credit_cents=5_000),
                    ],
                )

            # Direct commingling between 1010 and 1000 MUST be blocked
            with pytest.raises(AccountingError, match="commingling"):
                await AccountingService.post_balanced_voucher(
                    s,
                    tenant_id=tenant_a.id,
                    journal_scope="GENERAL",
                    description_en="Illegal transfer 1010->1000",
                    description_ar="تحويل غير مسموح",
                    entry_date=date(2026, 12, 29),
                    lines=[
                        JournalLineInput(account_code="1000", debit_cents=10_000),
                        JournalLineInput(account_code="1010", credit_cents=10_000),
                    ],
                )

            # Unbalanced voucher MUST be blocked
            with pytest.raises(UnbalancedJournalError):
                await AccountingService.post_balanced_voucher(
                    s,
                    tenant_id=tenant_a.id,
                    journal_scope="OPERATING_1000",
                    description_en="Unbalanced test",
                    description_ar="غير متوازن",
                    entry_date=date(2026, 12, 29),
                    lines=[
                        JournalLineInput(account_code="5010", debit_cents=10_000),
                        JournalLineInput(account_code="1000", credit_cents=9_000),
                    ],
                )
    finally:
        await eng.dispose()
