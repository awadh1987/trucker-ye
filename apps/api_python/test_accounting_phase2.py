"""Phase 2 Accounting Acceptance Tests — AR/AP Subledgers, Bank Recon, IAS 21 FX Revaluation & Tax."""

from __future__ import annotations

import importlib.util
import uuid
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_service import (
    AccountingError,
    AccountingService,
    ControlAccountPostingError,
    JournalLineInput,
)
from apps.api_python.bank_reconciliation_service import (
    BankReconciliationService,
    DuplicateStatementImportError,
    ReconciliationUnbalancedError,
)
from apps.api_python.currency_and_accounting_v2 import MultiCurrencyFxService
from apps.api_python.fx_revaluation_service import FxRevaluationService
from apps.api_python.models import (
    CurrencyCode,
    ProcurementOrderRecord,
    Tenant,
    TenantType,
    bootstrap_database,
)
from apps.api_python.subledger_service import (
    DuplicateVendorInvoiceError,
    SubledgerLineInput,
    SubledgerService,
    ThreeWayMatchError,
)
from apps.api_python.tax_engine_service import TaxEngineService, calculate_line_tax_cents


async def _make_db():
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    await bootstrap_database(eng)
    sf = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
    return eng, sf


@pytest.mark.asyncio
async def test_control_account_blocks_manual_direct_posting() -> None:
    """Manual JEs targeting control accounts (1100, 2000, 2100) must be rejected."""
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            with pytest.raises(ControlAccountPostingError):
                await AccountingService.post_journal_entry(
                    s,
                    idempotency_key="ctrl-block:1",
                    reference_type="MANUAL_ADJUSTMENT",
                    reference_id=uuid.uuid4(),
                    description_en="Illegal direct AR manual post",
                    description_ar="قيد يدوي مباشر ممنوع",
                    allow_control_account_posting=False,
                    lines=[
                        JournalLineInput(account_code="1100", debit_cents=10_000),
                        JournalLineInput(account_code="4020", credit_cents=10_000),
                    ],
                )
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_ar_invoice_receipt_allocation_realized_fx_and_aging() -> None:
    """AR invoice in SAR at 3.75 settled at 3.80 records exact realized FX loss and clears AR 1100."""
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            cust = Tenant(
                slug="shipper-ar-1",
                name_en="Gulf Trader",
                name_ar="تاجر الخليج",
                tenant_type=TenantType.SHIPPER_ENTERPRISE,
            )
            s.add(cust)
            await s.flush()

            await MultiCurrencyFxService.publish_fx_rate(s, CurrencyCode.SAR, Decimal("3.750000"))
            inv = await SubledgerService.create_and_issue_ar_invoice(
                s,
                tenant_id=cust.id,
                customer_tenant_id=cust.id,
                issue_date=date(2026, 6, 1),
                due_date=date(2026, 6, 15),
                currency_code=CurrencyCode.SAR,
                lines=[
                    SubledgerLineInput(
                        description_en="Cross-border haulage",
                        unit_amount_cents=100_000,  # $1,000 base
                        account_code="4020",
                        tax_code="SA_VAT_15",  # $150 VAT -> $1,150 total = 4,312.50 SAR (431,250 halalas)
                    )
                ],
            )
            assert inv["subtotal_cents"] == 100_000
            assert inv["tax_cents"] == 15_000
            assert inv["total_cents"] == 115_000
            assert inv["total_local_minor"] == 431_250

            # Aging on 2026-07-05 (20 days past due -> 1_30 bucket)
            aging = await SubledgerService.build_aging_report(
                s, kind="AR", as_of_date=date(2026, 7, 5), tenant_id=cust.id
            )
            assert aging["buckets_cents"]["1_30"] == 115_000
            assert aging["total_open_cents"] == 115_000

            # SAR weakens to 3.80 per USD -> collecting 431,250 halalas yields fewer USD cents -> FX loss
            await MultiCurrencyFxService.publish_fx_rate(s, CurrencyCode.SAR, Decimal("3.800000"))
            alloc = await SubledgerService.allocate_ar_receipt(
                s,
                invoice_id=uuid.UUID(inv["id"]),
                received_local_minor=431_250,
                receipt_date=date(2026, 7, 5),
            )
            assert alloc["invoice_status"] == "PAID"
            assert alloc["ar_cleared_usd_cents"] == 115_000
            assert alloc["realized_fx_gain_loss_cents"] < 0
            await s.commit()

            tb = await MultiCurrencyFxService.build_trial_balance(s, tenant_id=cust.id)
            assert tb.is_balanced is True
            by_code = {r.account_code: r for r in tb.rows}
            assert by_code["1100"].net_debit_cents == 0
            assert by_code["2200"].net_credit_cents == 15_000
            assert by_code["5100"].net_debit_cents == -alloc["realized_fx_gain_loss_cents"]
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_ap_bill_duplicate_detection_three_way_match_and_wht() -> None:
    """AP bill enforces 3-way PO/GRN matching, blocks duplicates, and posts WHT to GL 2210."""
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            vendor = Tenant(
                slug="carrier-ap-1",
                name_en="Aden Carrier",
                name_ar="ناقل عدن",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add(vendor)
            po_no_grn = ProcurementOrderRecord(
                id="po-no-grn",
                tenant_slug="carrier-ap-1",
                po_number="PO-2026-001",
                pr_id="pr-1",
                vendor_name="Aden Carrier",
                origin="Aden",
                destination="Sanaa",
                total_amount_cents=100_000,
                grn_reference="",
            )
            po_ok = ProcurementOrderRecord(
                id="po-ok",
                tenant_slug="carrier-ap-1",
                po_number="PO-2026-002",
                pr_id="pr-2",
                vendor_name="Aden Carrier",
                origin="Aden",
                destination="Sanaa",
                total_amount_cents=100_000,
                grn_reference="GRN-2026-002",
            )
            s.add_all([po_no_grn, po_ok])
            await s.flush()

            # Missing GRN -> blocked
            with pytest.raises(ThreeWayMatchError):
                await SubledgerService.create_and_approve_ap_bill(
                    s,
                    tenant_id=vendor.id,
                    vendor_tenant_id=vendor.id,
                    vendor_invoice_number="VINV-001",
                    bill_date=date(2026, 6, 10),
                    due_date=date(2026, 7, 10),
                    currency_code=CurrencyCode.USD,
                    procurement_order_id="po-no-grn",
                    lines=[SubledgerLineInput(description_en="Linehaul", unit_amount_cents=100_000, account_code="5010")],
                )

            # Over-billed above PO amount -> blocked
            with pytest.raises(ThreeWayMatchError):
                await SubledgerService.create_and_approve_ap_bill(
                    s,
                    tenant_id=vendor.id,
                    vendor_tenant_id=vendor.id,
                    vendor_invoice_number="VINV-002",
                    bill_date=date(2026, 6, 10),
                    due_date=date(2026, 7, 10),
                    currency_code=CurrencyCode.USD,
                    procurement_order_id="po-ok",
                    lines=[SubledgerLineInput(description_en="Linehaul", unit_amount_cents=120_000, account_code="5010")],
                )

            # Valid 3-way match with 5% WHT -> succeeds
            bill = await SubledgerService.create_and_approve_ap_bill(
                s,
                tenant_id=vendor.id,
                vendor_tenant_id=vendor.id,
                vendor_invoice_number="VINV-003",
                bill_date=date(2026, 6, 10),
                due_date=date(2026, 7, 10),
                currency_code=CurrencyCode.USD,
                procurement_order_id="po-ok",
                lines=[
                    SubledgerLineInput(
                        description_en="Linehaul",
                        unit_amount_cents=100_000,
                        account_code="5010",
                        wht_code="WHT_CARRIER_5",
                    )
                ],
            )
            assert bill["three_way_match_status"] == "MATCHED"
            assert bill["wht_cents"] == 5_000
            assert bill["net_payable_cents"] == 95_000

            # Duplicate vendor invoice number -> blocked
            with pytest.raises(DuplicateVendorInvoiceError):
                await SubledgerService.create_and_approve_ap_bill(
                    s,
                    tenant_id=vendor.id,
                    vendor_tenant_id=vendor.id,
                    vendor_invoice_number="VINV-003",
                    bill_date=date(2026, 6, 11),
                    due_date=date(2026, 7, 11),
                    currency_code=CurrencyCode.USD,
                    lines=[SubledgerLineInput(description_en="Dup", unit_amount_cents=10_000, account_code="5010")],
                )
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_bank_statement_import_dedup_auto_match_and_finalize() -> None:
    """Bank recon blocks duplicate CSV, auto-matches GL lines, and blocks non-zero diff finalize."""
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            ba = await BankReconciliationService.create_bank_account(
                s,
                tenant_id=None,
                gl_account_code="1000",
                bank_name="CAC Bank",
                account_name="USD Operating",
                iban_masked="YE**1234",
            )
            ba_id = uuid.UUID(ba["id"])

            await AccountingService.post_journal_entry(
                s,
                idempotency_key="bank-gl:1",
                reference_type="MANUAL_ADJUSTMENT",
                reference_id=uuid.uuid4(),
                description_en="Capital deposit",
                description_ar="إيداع",
                entry_date=date(2026, 6, 10),
                lines=[
                    JournalLineInput(account_code="1000", debit_cents=250_000),
                    JournalLineInput(account_code="3000", credit_cents=250_000),
                ],
            )

            csv_body = "value_date,amount_minor,counterparty,reference\n2026-06-11,250000,Owner,CAP-001\n"
            imp = await BankReconciliationService.import_csv_statement(
                s,
                bank_account_id=ba_id,
                csv_content=csv_body,
                statement_from=date(2026, 6, 1),
                statement_to=date(2026, 6, 30),
                opening_balance_minor=0,
                closing_balance_minor=250_000,
            )
            assert imp["lines_imported"] == 1

            # Duplicate import blocked
            with pytest.raises(DuplicateStatementImportError):
                await BankReconciliationService.import_csv_statement(
                    s,
                    bank_account_id=ba_id,
                    csv_content=csv_body,
                    statement_from=date(2026, 6, 1),
                    statement_to=date(2026, 6, 30),
                    opening_balance_minor=0,
                    closing_balance_minor=250_000,
                )

            match = await BankReconciliationService.auto_match_statement_lines(s, bank_account_id=ba_id)
            assert match["matched"] == 1

            # Non-zero diff blocks finalize
            with pytest.raises(ReconciliationUnbalancedError):
                await BankReconciliationService.create_and_finalize_reconciliation(
                    s,
                    bank_account_id=ba_id,
                    as_of_date=date(2026, 6, 30),
                    statement_ending_balance_minor=240_000,
                )

            # Exact match finalizes cleanly
            fin = await BankReconciliationService.create_and_finalize_reconciliation(
                s,
                bank_account_id=ba_id,
                as_of_date=date(2026, 6, 30),
                statement_ending_balance_minor=250_000,
            )
            assert fin["status"] == "RECONCILED"
            assert fin["unreconciled_diff_cents"] == 0
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_16_currency_persistence_fx_revaluation_and_historical_reversal_rate() -> None:
    """Extended currencies (KWD/AED) persist to DB, FX revaluation posts balanced JE, and reversal keeps historical rate."""
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            cust = Tenant(
                slug="shipper-fx-1",
                name_en="Kuwait Logistics",
                name_ar="لوجستيات الكويت",
                tenant_type=TenantType.SHIPPER_ENTERPRISE,
            )
            s.add(cust)
            await s.flush()

            # Publish 3-decimal KWD rate to DB
            await MultiCurrencyFxService.publish_fx_rate(s, CurrencyCode.KWD, Decimal("0.307000"))
            inv = await SubledgerService.create_and_issue_ar_invoice(
                s,
                tenant_id=cust.id,
                customer_tenant_id=cust.id,
                issue_date=date(2026, 6, 1),
                due_date=date(2026, 6, 30),
                currency_code=CurrencyCode.KWD,
                lines=[SubledgerLineInput(description_en="GCC Freight", unit_amount_cents=100_000, account_code="4020")],
            )
            # KWD strengthens to 0.300000 per USD -> open KWD receivable worth MORE in USD -> unrealized gain
            await MultiCurrencyFxService.publish_fx_rate(s, CurrencyCode.KWD, Decimal("0.300000"))

            preview = await FxRevaluationService.preview_period_end_revaluation(
                s, as_of_date=date(2026, 6, 30), tenant_id=cust.id
            )
            assert preview["total_unrealized_gain_cents"] > 0

            posted = await FxRevaluationService.post_period_end_revaluation(
                s, as_of_date=date(2026, 6, 30), tenant_id=cust.id
            )
            assert posted["status"] == "POSTED"
            assert posted["total_unrealized_gain_cents"] == preview["total_unrealized_gain_cents"]

            # Reversal of original invoice JE must preserve historical 0.307000 rate (not 0.300000)
            rev = await AccountingService.reverse_journal_entry(
                s,
                journal_entry_id=uuid.UUID(inv["journal_entry_id"]),
                reason_en="Historical FX check",
                reason_ar="فحص سعر الصرف التاريخي",
            )
            assert rev.lines[0].fx_rate_to_usd == Decimal("0.307000")
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_tax_effective_dates_and_trial_balance_tenant_outer_join() -> None:
    """Tax engine resolves effective-dated rates and Trial Balance preserves zero rows for other tenants."""
    assert calculate_line_tax_cents(100_000, 1500) == 15_000
    assert calculate_line_tax_cents(333, 1500) == 50  # 49.95 -> 50 ROUND_HALF_UP

    eng, sf = await _make_db()
    try:
        async with sf() as s:
            # Add a future rate change on SA_VAT_15 effective 2027-01-01
            await TaxEngineService.create_tax_code_with_rate(
                s,
                code="SA_VAT_15",
                name_en="Saudi VAT",
                name_ar="ضريبة السعودية",
                tax_type="VAT_OUTPUT",
                country_iso2="SA",
                gl_account_code="2200",
                rate_bps=1600,
                effective_from=date(2027, 1, 1),
            )
            _, rate_2026 = await TaxEngineService.resolve_effective_tax_rate(
                s, tax_code_str="SA_VAT_15", as_of_date=date(2026, 6, 1)
            )
            _, rate_2027 = await TaxEngineService.resolve_effective_tax_rate(
                s, tax_code_str="SA_VAT_15", as_of_date=date(2027, 2, 1)
            )
            assert rate_2026 == 1500
            assert rate_2027 == 1600

            # Trial Balance outer-join tenant isolation check
            t_a = uuid.uuid4()
            t_b = uuid.uuid4()
            await AccountingService.post_journal_entry(
                s,
                idempotency_key="tb-iso:a",
                reference_type="MANUAL_ADJUSTMENT",
                reference_id=uuid.uuid4(),
                description_en="Tenant A cash",
                description_ar="نقد أ",
                entry_date=date(2026, 6, 15),
                tenant_id=t_a,
                lines=[
                    JournalLineInput(account_code="1000", debit_cents=50_000, tenant_id=t_a),
                    JournalLineInput(account_code="3000", credit_cents=50_000, tenant_id=t_a),
                ],
            )
            tb_b = await MultiCurrencyFxService.build_trial_balance(s, tenant_id=t_b)
            codes_b = {r.account_code for r in tb_b.rows}
            # Tenant B must still see account 1000 with 0 balance (not dropped by outer join)
            assert "1000" in codes_b
            assert tb_b.total_debit_cents == 0
    finally:
        await eng.dispose()


def test_alembic_migration_20261222_0003_chain() -> None:
    """Verify migration 20261222_0003 chains cleanly off 20261221_0002."""
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261222_0003_accounting_phase2_subledgers_bank_fx_tax.py"
    )
    assert mig_path.exists()
    spec = importlib.util.spec_from_file_location("mig_0003", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261222_0003"
    assert mod.down_revision == "20261221_0002"


@pytest.mark.asyncio
async def test_bank_transfer_escrow_trust_segregation_and_cross_tenant_guard() -> None:
    """Wave 1.4: list_bank_accounts reports 1010 trust flag; post_bank_transfer blocks 1010<->1000 commingling & cross-tenant transfers."""
    eng, sf = await _make_db()
    try:
        async with sf() as s:
            t_a = Tenant(
                slug="bank-guard-a",
                name_en="Guard Tenant A",
                name_ar="مؤسسة أ",
                tenant_type=TenantType.SHIPPER_ENTERPRISE,
            )
            t_b = Tenant(
                slug="bank-guard-b",
                name_en="Guard Tenant B",
                name_ar="مؤسسة ب",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add_all([t_a, t_b])
            await s.flush()

            op_a1 = await BankReconciliationService.create_bank_account(
                s,
                tenant_id=t_a.id,
                gl_account_code="1000",
                bank_name="Al-Kuraimi",
                account_name="Operating Vault A1",
                iban_masked="YE11****0001",
                is_escrow_trust=False,
            )
            op_a2 = await BankReconciliationService.create_bank_account(
                s,
                tenant_id=t_a.id,
                gl_account_code="1000",
                bank_name="CAC Bank",
                account_name="Operating Vault A2",
                iban_masked="YE11****0002",
                is_escrow_trust=False,
            )
            trust_a = await BankReconciliationService.create_bank_account(
                s,
                tenant_id=t_a.id,
                gl_account_code="1010",
                bank_name="Escrow Custodian Bank",
                account_name="1010 Escrow Trust A",
                iban_masked="YE99****1010",
                is_escrow_trust=True,
            )
            op_b = await BankReconciliationService.create_bank_account(
                s,
                tenant_id=t_b.id,
                gl_account_code="1000",
                bank_name="Saba Bank",
                account_name="Operating Vault B",
                iban_masked="YE22****0001",
                is_escrow_trust=False,
            )

            listed_a = await BankReconciliationService.list_bank_accounts(s, tenant_id=t_a.id)
            assert len(listed_a) == 3
            assert any(item["is_escrow_trust"] and item["gl_account_code"] == "1010" for item in listed_a)

            # 1. Block 1010 Escrow Trust <-> 1000 Operating Cash commingling
            with pytest.raises(AccountingError, match="Escrow trust cash segregation violation"):
                await BankReconciliationService.post_bank_transfer(
                    s,
                    from_bank_account_id=uuid.UUID(trust_a["id"]),
                    to_bank_account_id=uuid.UUID(op_a1["id"]),
                    amount_usd_cents=50_000,
                    transfer_date=date(2026, 6, 20),
                )

            # 2. Block cross-tenant transfer
            with pytest.raises(AccountingError, match="Cross-tenant bank transfer blocked"):
                await BankReconciliationService.post_bank_transfer(
                    s,
                    from_bank_account_id=uuid.UUID(op_a1["id"]),
                    to_bank_account_id=uuid.UUID(op_b["id"]),
                    amount_usd_cents=25_000,
                    transfer_date=date(2026, 6, 20),
                )

            # 3. Block self-transfer
            with pytest.raises(AccountingError, match="must be distinct"):
                await BankReconciliationService.post_bank_transfer(
                    s,
                    from_bank_account_id=uuid.UUID(op_a1["id"]),
                    to_bank_account_id=uuid.UUID(op_a1["id"]),
                    amount_usd_cents=10_000,
                    transfer_date=date(2026, 6, 20),
                )

            # 4. Same-tenant Operating -> Operating succeeds
            ok_xfer = await BankReconciliationService.post_bank_transfer(
                s,
                from_bank_account_id=uuid.UUID(op_a1["id"]),
                to_bank_account_id=uuid.UUID(op_a2["id"]),
                amount_usd_cents=15_000,
                transfer_date=date(2026, 6, 20),
            )
            assert ok_xfer["amount_usd_cents"] == 15_000
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_wave4_vaults_gateways_aes_gcm_redaction_and_40pct_fuel_cap() -> None:
    """Wave 4: Migration 20261227_0008 chain, AES-256-GCM secret redaction, SUPER_ADMIN 1010 gate, SoD opening balance & 40% fuel cap."""
    import hashlib
    import hmac
    import json
    from apps.api_python.accounting_service import FuelAdvanceCapExceededError
    from apps.api_python.models import PaymentGateway
    from apps.api_python.payment_gateway_service import (
        PaymentGatewayService,
        verify_gateway_hmac_signature,
    )

    # 1. Verify Alembic migration 20261227_0008 chain
    mig_path = (
        Path(__file__).resolve().parent
        / "alembic"
        / "versions"
        / "20261227_0008_treasury_wallets_and_gateways.py"
    )
    assert mig_path.exists()
    spec = importlib.util.spec_from_file_location("mig_0008", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261227_0008"
    assert mod.down_revision == "20261226_0007"

    eng, sf = await _make_db()
    try:
        async with sf() as s:
            tenant = Tenant(
                slug="wave4-fleet",
                name_en="Wave 4 Fleet",
                name_ar="أسطول المرحلة 4",
                tenant_type=TenantType.CARRIER_FLEET,
            )
            s.add(tenant)
            await s.flush()

            admin_id = uuid.uuid4()
            ctrl_id = uuid.uuid4()

            # 2. Register Kuraimi Wallet with opening balance -> queues PENDING_APPROVAL SoD draft
            wallet = await PaymentGatewayService.create_vault_or_wallet(
                s,
                tenant_id=tenant.id,
                actor_user_id=ctrl_id,
                actor_role="FINANCE_CONTROLLER",
                gl_account_code="1000",
                bank_name="Al-Kuraimi Islamic Bank",
                account_name="Kuraimi Operating Wallet",
                iban_masked="KRM****7701",
                account_type="WALLET",
                provider_code="KURAIMI",
                party_scope="TENANT",
                is_default_receipt=True,
                opening_balance_cents=50_000,
                opening_balance_date=date(2026, 6, 1),
            )
            assert wallet["account_type"] == "WALLET"
            assert wallet["provider_code"] == "KURAIMI"
            assert wallet["is_default_receipt"] is True
            assert wallet["opening_journal_entry_id"] is not None

            # 3. Non-SUPER_ADMIN blocked from creating PLATFORM / 1010 Escrow gateway
            with pytest.raises(PermissionError, match="SUPER_ADMIN"):
                await PaymentGatewayService.create_gateway(
                    s,
                    tenant_id=tenant.id,
                    actor_user_id=ctrl_id,
                    actor_role="FINANCE_CONTROLLER",
                    party_scope="PLATFORM",
                    provider="KURAIMI_API",
                    display_name_en="Unauthorized Escrow Gate",
                    display_name_ar="بوابة غير مصرح بها",
                    merchant_id="M-UNAUTH",
                    endpoint_url="https://api.example/v1",
                    api_secret="should-fail-1234",
                    webhook_secret=None,
                    bank_account_id=None,
                    is_escrow_gateway=True,
                )

            # 4. SUPER_ADMIN creates AES-256-GCM encrypted gateway; GET never exposes plaintext secret
            plain_api = "super-secret-kuraimi-9876"
            plain_wh = "wh-hmac-secret-5555"
            gw = await PaymentGatewayService.create_gateway(
                s,
                tenant_id=None,
                actor_user_id=admin_id,
                actor_role="SUPER_ADMIN",
                party_scope="PLATFORM",
                provider="KURAIMI_API",
                display_name_en="Platform Kuraimi Escrow",
                display_name_ar="بوابة الكريمي للضمان",
                merchant_id="M-KRM-001",
                endpoint_url="https://api.kuraimi.example/v1",
                api_secret=plain_api,
                webhook_secret=plain_wh,
                bank_account_id=uuid.UUID(wallet["id"]),
                sandbox_mode=True,
                is_escrow_gateway=True,
            )
            assert gw["has_api_secret"] is True
            assert gw["api_secret_masked"] == "••••9876"
            assert gw["has_webhook_secret"] is True
            serialized_dump = json.dumps(gw)
            assert plain_api not in serialized_dump
            assert plain_wh not in serialized_dump

            # Verify ciphertext stored at rest starts with enc:v1: and HMAC verification works
            gw_row = await s.get(PaymentGateway, uuid.UUID(gw["id"]))
            assert gw_row is not None and gw_row.api_secret_enc is not None
            assert gw_row.api_secret_enc.startswith("enc:v1:")
            payload_str = '{"event":"PAID","amount":1000}'
            valid_sig = hmac.new(plain_wh.encode(), payload_str.encode(), hashlib.sha256).hexdigest()
            assert verify_gateway_hmac_signature(payload_str, f"sha256={valid_sig}", gw_row.webhook_secret_enc) is True
            assert verify_gateway_hmac_signature(payload_str, "sha256=badhex", gw_row.webhook_secret_enc) is False

            # 5. Live Payout Dispatch enforces 40% Fuel-Advance Cap
            with pytest.raises(FuelAdvanceCapExceededError):
                await PaymentGatewayService.dispatch_payout(
                    s,
                    tenant_id=tenant.id,
                    actor_user_id=ctrl_id,
                    actor_role="FINANCE_CONTROLLER",
                    bank_account_id=uuid.UUID(wallet["id"]),
                    gateway_id=None,
                    source_type="FUEL_ADVANCE",
                    source_id="SHP-CAP-1",
                    beneficiary_name="Driver Ahmed",
                    beneficiary_account="777123456",
                    amount_cents=45_000,
                    gross_freight_cents=100_000,
                )

            ok_dsp = await PaymentGatewayService.dispatch_payout(
                s,
                tenant_id=tenant.id,
                actor_user_id=ctrl_id,
                actor_role="FINANCE_CONTROLLER",
                bank_account_id=uuid.UUID(wallet["id"]),
                gateway_id=None,
                source_type="FUEL_ADVANCE",
                source_id="SHP-CAP-1",
                beneficiary_name="Driver Ahmed",
                beneficiary_account="777123456",
                amount_cents=40_000,
                gross_freight_cents=100_000,
            )
            assert ok_dsp["status"] == "EXECUTED"
            assert ok_dsp["amount_cents"] == 40_000
    finally:
        await eng.dispose()
