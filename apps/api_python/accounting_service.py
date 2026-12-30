"""Trucker OS (trucker-ye.online) — Phase 2 US GAAP Double-Entry Accounting Service.

Enforces:
- All monetary ledger storage in integer USD cents (BIGINT)
- Strict double-entry balance invariant: SUM(debit_cents) == SUM(credit_cents)
- Idempotent journal posting and immutable GAAP reversal entries
- Escrow deposit funding, 40% Fuel Advance cap disbursement, 2.5% QuickPay fee settlement
- Direct truck rental revenue & carrier payable splits
"""

from __future__ import annotations

import os
import secrets
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Final

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from apps.api_python.currency_and_accounting_v2 import (
    MultiCurrencyFxService,
    format_currency_from_usd_cents,
    usd_cents_to_local_minor,
)
from apps.api_python.models import (
    AccountingPeriod,
    CarrierSettlement,
    CurrencyCode,
    EscrowContract,
    EscrowStatus,
    FiscalYear,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
    LocaleCode,
    PeriodStatus,
    RentalStatus,
    TruckRentalBooking,
    VoucherSequence,
)


# ==============================================================================
# US GAAP Account Constants & Basis Point Controls
# ==============================================================================

GL_OPERATING_CASH: Final[str] = "1000"
GL_ESCROW_TRUST_CASH: Final[str] = "1010"
GL_ACCOUNTS_RECEIVABLE: Final[str] = "1100"
GL_FUEL_ADVANCES_RECEIVABLE: Final[str] = "1150"
GL_ALLOWANCE_ECL: Final[str] = "1190"
GL_CARRIER_PAYABLES: Final[str] = "2000"
GL_SHIPPER_ESCROW_LIABILITY: Final[str] = "2100"
GL_ESCROW_HOLD_RESERVE: Final[str] = "2150"
GL_VAT_CUSTOMS_PAYABLE: Final[str] = "2200"
GL_WHT_PAYABLE: Final[str] = "2210"
GL_DEFERRED_SUBSCRIPTION_REVENUE: Final[str] = "2300"
GL_RETAINED_EARNINGS: Final[str] = "3000"
GL_MANAGED_BROKERAGE_REVENUE: Final[str] = "4010"
GL_FREIGHT_COMMISSION_REVENUE: Final[str] = "4020"
GL_TRUCK_RENTAL_REVENUE: Final[str] = "4025"
GL_QUICKPAY_FEE_REVENUE: Final[str] = "4030"
GL_WMS_STORAGE_REVENUE: Final[str] = "4035"
GL_SAAS_SUBSCRIPTION_REVENUE: Final[str] = "4040"
GL_FX_GAIN_REVENUE: Final[str] = "4100"
GL_CARRIER_LINEHAUL_COST: Final[str] = "5010"
GL_FX_CONVERSION_EXPENSE: Final[str] = "5100"
GL_PAYMENT_GATEWAY_OPS_EXPENSE: Final[str] = "6100"

DEFAULT_COMMISSION_BPS: Final[int] = int(os.getenv("DEFAULT_PLATFORM_COMMISSION_BPS", "350"))
QUICKPAY_DISCOUNT_BPS: Final[int] = int(os.getenv("QUICKPAY_DISCOUNT_BPS", "250"))
BROKERAGE_MARGIN_FLOOR_BPS: Final[int] = int(os.getenv("BROKERAGE_MARGIN_FLOOR_BPS", "1000"))
BROKERAGE_MARGIN_TARGET_BPS: Final[int] = int(os.getenv("BROKERAGE_MARGIN_TARGET_BPS", "1450"))
FUEL_ADVANCE_MAX_BPS: Final[int] = int(os.getenv("FUEL_ADVANCE_MAX_BPS", "4000"))


# ==============================================================================
# Domain Accounting Exceptions
# ==============================================================================


class AccountingError(ValueError):
    """Base exception for US GAAP ledger violations."""


class UnbalancedJournalError(AccountingError):
    """Raised whenever SUM(debit_cents) != SUM(credit_cents) or entry total <= 0."""


class FuelAdvanceCapExceededError(AccountingError):
    """Raised when requested fuel advance exceeds the 40% gross freight cap."""


class InvalidSettlementStateError(AccountingError):
    """Raised when an escrow or rental transition violates lifecycle rules."""


class AccountNotFoundError(AccountingError):
    """Raised when a required GL account code is absent from gl_accounts."""


class PeriodClosedError(AccountingError):
    """Raised when attempting to post or reverse a journal in a SOFT_CLOSED or LOCKED period."""


class ControlAccountPostingError(AccountingError):
    """Raised when a manual journal attempts direct posting to a protected control account."""


# ==============================================================================
# Pydantic v2 Request / Response Contracts
# ==============================================================================


class JournalLineInput(BaseModel):
    """Single atomic debit or credit instruction in integer USD cents."""

    account_code: str = Field(..., min_length=4, max_length=16)
    debit_cents: int = Field(default=0, ge=0)
    credit_cents: int = Field(default=0, ge=0)
    tenant_id: uuid.UUID | None = None
    memo: str | None = Field(default=None, max_length=240)
    cost_center_id: uuid.UUID | None = None
    corridor_code: str | None = Field(default=None, max_length=32)
    truck_id: uuid.UUID | None = None
    shipment_id: uuid.UUID | None = None
    tender_ref: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def validate_single_sided_positive(self) -> JournalLineInput:
        if (self.debit_cents > 0 and self.credit_cents > 0) or (
            self.debit_cents == 0 and self.credit_cents == 0
        ):
            raise ValueError(
                "Each journal line must have either debit_cents > 0 OR credit_cents > 0, never both."
            )
        return self


class JournalLineDTO(BaseModel):
    """Serialized double-entry journal line with original currency audit metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    account_code: str
    account_name_en: str
    account_name_ar: str
    tenant_id: uuid.UUID | None
    debit_cents: int
    credit_cents: int
    original_currency: CurrencyCode
    original_amount_minor: int
    fx_rate_to_usd: Decimal
    memo: str | None


class JournalEntryDTO(BaseModel):
    """Serialized US GAAP journal entry verifying balanced totals."""

    id: uuid.UUID
    entry_number: str
    idempotency_key: str
    reference_type: str
    reference_id: uuid.UUID
    description_en: str
    description_ar: str
    status: JournalStatus
    total_debit_cents: int
    total_credit_cents: int
    is_balanced: bool
    posted_at: datetime
    lines: list[JournalLineDTO]


class EscrowSplitBreakdown(BaseModel):
    """Deterministic integer USD-cent split for freight escrow, 40% fuel advance, and 2.5% QuickPay."""

    gross_amount_cents: int
    platform_commission_bps: int
    platform_commission_cents: int
    max_fuel_advance_cents: int
    fuel_advance_cents: int
    quickpay_elected: bool
    quickpay_fee_bps: int
    quickpay_fee_cents: int
    carrier_net_payout_cents: int
    sum_check_cents: int
    is_exact_conservation: bool


class CarrierSettlementDTO(BaseModel):
    """Carrier settlement record returned after escrow release."""

    settlement_number: str
    escrow_contract_id: uuid.UUID
    carrier_tenant_id: uuid.UUID
    journal_entry_id: uuid.UUID
    gross_freight_cents: int
    platform_commission_cents: int
    fuel_advance_deduction_cents: int
    quickpay_discount_cents: int
    net_payout_cents: int
    payout_currency: CurrencyCode
    fx_rate_applied: Decimal
    payout_amount_local_minor: int
    display_net_payout_en: str
    display_net_payout_ar: str
    journal_entry: JournalEntryDTO
    disbursement_journal_entry: JournalEntryDTO | None = None


# ==============================================================================
# Pure Deterministic Escrow Split Math (Zero Floating-Point Rounding Drift)
# ==============================================================================


def calculate_escrow_split(
    gross_amount_cents: int,
    platform_commission_bps: int = DEFAULT_COMMISSION_BPS,
    fuel_advance_cents: int = 0,
    quickpay_elected: bool = False,
    quickpay_fee_bps: int = QUICKPAY_DISCOUNT_BPS,
) -> EscrowSplitBreakdown:
    """Calculate exact integer-cent Escrow, 40% Fuel Advance cap, and 2.5% QuickPay splits."""
    if gross_amount_cents <= 0:
        raise AccountingError("gross_amount_cents must be strictly positive.")
    if not (0 <= platform_commission_bps <= 5000):
        raise AccountingError("platform_commission_bps must be between 0 and 5000 (50%).")
    if fuel_advance_cents < 0:
        raise AccountingError("fuel_advance_cents cannot be negative.")
    if not (0 <= quickpay_fee_bps <= 1000):
        raise AccountingError("quickpay_fee_bps must be between 0 and 1000 (10%).")

    max_fuel_advance_cents = (gross_amount_cents * FUEL_ADVANCE_MAX_BPS) // 10_000
    if fuel_advance_cents > max_fuel_advance_cents:
        raise FuelAdvanceCapExceededError(
            f"Requested fuel advance ({fuel_advance_cents} cents) exceeds the 40% cap "
            f"({max_fuel_advance_cents} cents) for gross freight {gross_amount_cents} cents."
        )

    platform_commission_cents = (gross_amount_cents * platform_commission_bps) // 10_000
    carrier_gross_entitlement_cents = gross_amount_cents - platform_commission_cents

    quickpay_fee_cents = (
        (carrier_gross_entitlement_cents * quickpay_fee_bps) // 10_000
        if quickpay_elected
        else 0
    )

    carrier_net_payout_cents = (
        carrier_gross_entitlement_cents - fuel_advance_cents - quickpay_fee_cents
    )
    if carrier_net_payout_cents < 0:
        raise AccountingError(
            "Deductions (commission + fuel advance + QuickPay fee) exceed gross freight amount."
        )

    sum_check_cents = (
        platform_commission_cents
        + fuel_advance_cents
        + quickpay_fee_cents
        + carrier_net_payout_cents
    )
    return EscrowSplitBreakdown(
        gross_amount_cents=gross_amount_cents,
        platform_commission_bps=platform_commission_bps,
        platform_commission_cents=platform_commission_cents,
        max_fuel_advance_cents=max_fuel_advance_cents,
        fuel_advance_cents=fuel_advance_cents,
        quickpay_elected=quickpay_elected,
        quickpay_fee_bps=quickpay_fee_bps if quickpay_elected else 0,
        quickpay_fee_cents=quickpay_fee_cents,
        carrier_net_payout_cents=carrier_net_payout_cents,
        sum_check_cents=sum_check_cents,
        is_exact_conservation=sum_check_cents == gross_amount_cents,
    )


class TierFeePerks(BaseModel):
    """Per-operation fee discounts unlocked by an active subscription tier (integer bps)."""

    tier_code: str = "STARTER_FREE"
    tier_name_en: str = "Starter / Free Marketplace"
    tier_name_ar: str = "الباقة الأساسية / السوق المجاني"
    marketplace_fee_discount_bps: int = Field(default=0, ge=0, le=2000)
    quickpay_fee_discount_bps: int = Field(default=0, ge=0, le=500)


class GlobalPricingGuardrails(BaseModel):
    """Global Super Admin pricing & margin guardrails in deterministic integer bps."""

    marketplace_commission_bps: int = Field(default=DEFAULT_COMMISSION_BPS, ge=50, le=2500)
    quickpay_fee_bps: int = Field(default=QUICKPAY_DISCOUNT_BPS, ge=50, le=1000)
    managed_brokerage_margin_floor_bps: int = Field(default=BROKERAGE_MARGIN_FLOOR_BPS, ge=500, le=3000)
    managed_brokerage_margin_target_bps: int = Field(default=BROKERAGE_MARGIN_TARGET_BPS, ge=500, le=3500)
    max_fuel_advance_pct: int = Field(default=40, ge=10, le=40)


class ResolvedFeeSchedule(BaseModel):
    """Python mirror of TypeScript resolveEffectiveFeeSchedule."""

    tier_code: str
    tier_name_en: str
    tier_name_ar: str
    base_marketplace_bps: int
    marketplace_discount_bps: int
    effective_marketplace_bps: int
    base_quickpay_bps: int
    quickpay_discount_bps: int
    effective_quickpay_bps: int
    brokerage_margin_floor_bps: int
    brokerage_margin_target_bps: int
    max_fuel_advance_pct: int
    is_discounted: bool


def resolve_effective_fee_schedule(
    guardrails: GlobalPricingGuardrails | None = None,
    tier_perks: TierFeePerks | None = None,
) -> ResolvedFeeSchedule:
    """Resolve effective per-operation fees combining Super Admin guardrails + active tier discounts."""
    g = guardrails or GlobalPricingGuardrails()
    p = tier_perks or TierFeePerks()

    effective_mkt = max(50, g.marketplace_commission_bps - p.marketplace_fee_discount_bps)
    mkt_discount = max(0, g.marketplace_commission_bps - effective_mkt)

    effective_qp = max(50, g.quickpay_fee_bps - p.quickpay_fee_discount_bps)
    qp_discount = max(0, g.quickpay_fee_bps - effective_qp)

    return ResolvedFeeSchedule(
        tier_code=p.tier_code,
        tier_name_en=p.tier_name_en,
        tier_name_ar=p.tier_name_ar,
        base_marketplace_bps=g.marketplace_commission_bps,
        marketplace_discount_bps=mkt_discount,
        effective_marketplace_bps=effective_mkt,
        base_quickpay_bps=g.quickpay_fee_bps,
        quickpay_discount_bps=qp_discount,
        effective_quickpay_bps=effective_qp,
        brokerage_margin_floor_bps=g.managed_brokerage_margin_floor_bps,
        brokerage_margin_target_bps=max(
            g.managed_brokerage_margin_floor_bps, g.managed_brokerage_margin_target_bps
        ),
        max_fuel_advance_pct=min(40, max(10, g.max_fuel_advance_pct)),
        is_discounted=(mkt_discount > 0 or qp_discount > 0),
    )


def calculate_managed_brokerage_spread(
    shipper_gross_cents: int,
    carrier_buy_rate_cents: int,
    margin_floor_bps: int = BROKERAGE_MARGIN_FLOOR_BPS,
) -> dict[str, int | bool]:
    """Validate Stream 3 managed brokerage spread (GL 4010 gross - GL 5010 carrier buy-rate)."""
    if shipper_gross_cents <= 0 or carrier_buy_rate_cents <= 0:
        raise AccountingError("Managed brokerage amounts must be strictly positive integer cents.")
    if carrier_buy_rate_cents >= shipper_gross_cents:
        raise AccountingError("Carrier buy-rate must be strictly less than shipper gross linehaul.")
    spread_cents = shipper_gross_cents - carrier_buy_rate_cents
    spread_bps = round((spread_cents * 10_000) / shipper_gross_cents)
    return {
        "shipper_gross_cents": shipper_gross_cents,
        "carrier_buy_rate_cents": carrier_buy_rate_cents,
        "net_spread_cents": spread_cents,
        "spread_bps": spread_bps,
        "meets_margin_floor": spread_bps >= margin_floor_bps,
    }


def _generate_doc_number(prefix: str) -> str:
    """Create collision-resistant human-readable accounting document numbers."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = secrets.token_hex(3).upper()
    return f"{prefix}-{stamp}-{suffix}"


VOUCHER_DOC_TYPE_PREFIXES: Final[dict[str, str]] = {
    "JV": "JV",
    "JE": "JE",
    "VCH": "JV",
    "ESC": "ESC",
    "ESCROW_1010": "ESC",
    "OPX": "OPX",
    "OPERATING_1000": "OPX",
    "REV": "REV",
    "INV": "INV",
    "CRN": "CRN",
    "DBN": "DBN",
    "PAY": "PAY",
    "RCP": "RCP",
}


class GaplessVoucherSequenceService:
    """Tenant-scoped atomic gapless voucher numbering (ported from OxenGL FinanceSequenceService)."""

    @staticmethod
    def _normalize_doc_type_and_prefix(
        doc_type: str,
        prefix: str | None = None,
    ) -> tuple[str, str]:
        norm_type = (doc_type or "JV").strip().upper()[:32]
        if norm_type in {"VCH", "VOUCHER"}:
            norm_type = "JV"
        elif norm_type == "ESCROW_1010":
            norm_type = "ESC"
        elif norm_type == "OPERATING_1000":
            norm_type = "OPX"
        eff_prefix = (prefix or VOUCHER_DOC_TYPE_PREFIXES.get(norm_type, norm_type)).strip().upper()[:16]
        return norm_type, eff_prefix

    @classmethod
    async def next_number(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        doc_type: str = "JV",
        fiscal_year: int | None = None,
        prefix: str | None = None,
    ) -> str:
        """Atomically allocate and format the next gapless number `{PREFIX}-{YYYY}-{NNNNNN}`."""
        scope_key = str(tenant_id) if tenant_id is not None else "PLATFORM_GLOBAL"
        fy = int(fiscal_year if fiscal_year is not None else datetime.now(timezone.utc).year)
        norm_type, eff_prefix = cls._normalize_doc_type_and_prefix(doc_type, prefix)

        bind = session.get_bind()
        dialect_name = getattr(getattr(bind, "dialect", None), "name", "") if bind is not None else ""

        if dialect_name == "postgresql":
            try:
                async with session.begin_nested():
                    res = await session.execute(
                        text(
                            """
                            INSERT INTO voucher_sequences (
                                id, tenant_scope_key, doc_type, fiscal_year, prefix, last_number, updated_at
                            )
                            VALUES (
                                :id, :scope_key, :doc_type, :fiscal_year, :prefix, 1, NOW()
                            )
                            ON CONFLICT (tenant_scope_key, doc_type, fiscal_year)
                            DO UPDATE SET
                                last_number = voucher_sequences.last_number + 1,
                                updated_at = NOW()
                            RETURNING last_number, prefix
                            """
                        ),
                        {
                            "id": uuid.uuid4(),
                            "scope_key": scope_key,
                            "doc_type": norm_type,
                            "fiscal_year": fy,
                            "prefix": eff_prefix,
                        },
                    )
                    row = res.fetchone()
                if row:
                    return f"{(row[1] or eff_prefix)}-{fy:04d}-{int(row[0]):06d}"
            except Exception:
                # Fallback if live DB has not yet run the additive voucher_sequences migration
                count_like = await session.scalar(
                    select(func.count(JournalEntry.id)).where(
                        JournalEntry.entry_number.like(f"{eff_prefix}-{fy:04d}-%")
                    )
                )
                return f"{eff_prefix}-{fy:04d}-{(int(count_like or 0) + 1):06d}"

        # SQLite / ORM transactional path
        seq_row = await session.scalar(
            select(VoucherSequence)
            .where(
                VoucherSequence.tenant_scope_key == scope_key,
                VoucherSequence.doc_type == norm_type,
                VoucherSequence.fiscal_year == fy,
            )
            .with_for_update()
        )
        if seq_row is None:
            seq_row = VoucherSequence(
                tenant_scope_key=scope_key,
                doc_type=norm_type,
                fiscal_year=fy,
                prefix=eff_prefix,
                last_number=1,
            )
            session.add(seq_row)
            await session.flush()
            return f"{eff_prefix}-{fy:04d}-000001"

        seq_row.last_number = int(seq_row.last_number or 0) + 1
        seq_row.updated_at = datetime.now(timezone.utc)
        await session.flush()
        active_prefix = seq_row.prefix or eff_prefix
        return f"{active_prefix}-{fy:04d}-{int(seq_row.last_number):06d}"

    @classmethod
    async def preview_next_number(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        doc_type: str = "JV",
        fiscal_year: int | None = None,
    ) -> str:
        """Read-only peek at the next gapless sequence number without mutating the counter."""
        scope_key = str(tenant_id) if tenant_id is not None else "PLATFORM_GLOBAL"
        fy = int(fiscal_year if fiscal_year is not None else datetime.now(timezone.utc).year)
        norm_type, eff_prefix = cls._normalize_doc_type_and_prefix(doc_type)

        try:
            async with session.begin_nested():
                seq_row = await session.scalar(
                    select(VoucherSequence).where(
                        VoucherSequence.tenant_scope_key == scope_key,
                        VoucherSequence.doc_type == norm_type,
                        VoucherSequence.fiscal_year == fy,
                    )
                )
            if seq_row is not None:
                return f"{(seq_row.prefix or eff_prefix)}-{fy:04d}-{(int(seq_row.last_number or 0) + 1):06d}"
            return f"{eff_prefix}-{fy:04d}-000001"
        except Exception:
            count_like = await session.scalar(
                select(func.count(JournalEntry.id)).where(
                    JournalEntry.entry_number.like(f"{eff_prefix}-{fy:04d}-%")
                )
            )
            return f"{eff_prefix}-{fy:04d}-{(int(count_like or 0) + 1):06d}"


# ==============================================================================
# Async US GAAP Double-Entry Accounting Engine
# ==============================================================================


class AccountingService:
    """Transactional double-entry US GAAP service operating strictly in integer USD cents."""

    @staticmethod
    async def _resolve_gl_accounts(
        session: AsyncSession,
        account_codes: set[str],
    ) -> dict[str, GlAccount]:
        """Load and validate all required GL accounts in a single query."""
        stmt = select(GlAccount).where(
            GlAccount.account_code.in_(account_codes),
            GlAccount.is_active.is_(True),
        )
        accounts = (await session.scalars(stmt)).all()
        by_code = {acc.account_code: acc for acc in accounts}
        missing = account_codes - set(by_code.keys())
        if missing:
            raise AccountNotFoundError(
                f"Required US GAAP account codes missing or inactive: {sorted(missing)}"
            )
        return by_code

    @staticmethod
    async def _serialize_journal_entry(
        session: AsyncSession,
        entry: JournalEntry,
    ) -> JournalEntryDTO:
        """Load journal entry lines with GL account titles into a clean DTO."""
        stmt = (
            select(JournalLine, GlAccount)
            .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
            .where(JournalLine.journal_entry_id == entry.id)
        )
        rows = (await session.execute(stmt)).all()
        line_dtos = [
            JournalLineDTO(
                id=line.id,
                account_code=acc.account_code,
                account_name_en=acc.name_en,
                account_name_ar=acc.name_ar,
                tenant_id=line.tenant_id,
                debit_cents=line.debit_cents,
                credit_cents=line.credit_cents,
                original_currency=line.original_currency,
                original_amount_minor=line.original_amount_minor,
                fx_rate_to_usd=line.fx_rate_to_usd,
                memo=line.memo,
            )
            for line, acc in rows
        ]
        return JournalEntryDTO(
            id=entry.id,
            entry_number=entry.entry_number,
            idempotency_key=entry.idempotency_key,
            reference_type=entry.reference_type,
            reference_id=entry.reference_id,
            description_en=entry.description_en,
            description_ar=entry.description_ar,
            status=entry.status,
            total_debit_cents=entry.total_debit_cents,
            total_credit_cents=entry.total_credit_cents,
            is_balanced=entry.total_debit_cents == entry.total_credit_cents,
            posted_at=entry.posted_at,
            lines=line_dtos,
        )

    @staticmethod
    async def _resolve_open_accounting_period(
        session: AsyncSession,
        entry_date: date,
        tenant_id: uuid.UUID | None = None,
    ) -> AccountingPeriod | None:
        """Validate that the accounting period covering entry_date is OPEN (never SOFT_CLOSED or LOCKED)."""
        period: AccountingPeriod | None = None
        if tenant_id is not None:
            period = await session.scalar(
                select(AccountingPeriod)
                .where(
                    AccountingPeriod.tenant_id == tenant_id,
                    AccountingPeriod.start_date <= entry_date,
                    AccountingPeriod.end_date >= entry_date,
                )
                .limit(1)
            )
        if period is None:
            period = await session.scalar(
                select(AccountingPeriod)
                .where(
                    AccountingPeriod.tenant_id.is_(None),
                    AccountingPeriod.start_date <= entry_date,
                    AccountingPeriod.end_date >= entry_date,
                )
                .limit(1)
            )
        if period is None:
            return None
        if period.status != PeriodStatus.OPEN:
            raise PeriodClosedError(
                f"Accounting period {period.name} ({period.start_date}..{period.end_date}) is "
                f"{period.status.value}; posting and reversals are blocked."
            )
        return period

    @classmethod
    async def lock_accounting_period(
        cls,
        session: AsyncSession,
        *,
        period_id: uuid.UUID,
        actor_user_id: uuid.UUID | None = None,
        target_status: PeriodStatus = PeriodStatus.LOCKED,
    ) -> AccountingPeriod:
        """Transition an accounting period to SOFT_CLOSED or LOCKED (immutable once LOCKED)."""
        period = await session.scalar(
            select(AccountingPeriod).where(AccountingPeriod.id == period_id).with_for_update()
        )
        if period is None:
            raise InvalidSettlementStateError(f"Accounting period {period_id} not found.")
        if period.status == PeriodStatus.LOCKED and target_status != PeriodStatus.LOCKED:
            raise PeriodClosedError(f"Accounting period {period.name} is permanently LOCKED.")
        period.status = target_status
        period.locked_at = datetime.now(timezone.utc)
        period.locked_by_user_id = actor_user_id
        await session.flush()
        return period

    @classmethod
    async def post_journal_entry(
        cls,
        session: AsyncSession,
        *,
        idempotency_key: str,
        reference_type: str,
        reference_id: uuid.UUID,
        description_en: str,
        description_ar: str,
        lines: list[JournalLineInput],
        original_currency: CurrencyCode = CurrencyCode.USD,
        created_by_user_id: uuid.UUID | None = None,
        entry_date: date | None = None,
        tenant_id: uuid.UUID | None = None,
        allow_control_account_posting: bool = True,
        override_fx_rate_to_usd: Decimal | None = None,
        override_original_amounts_minor: list[int] | None = None,
        explicit_entry_number: str | None = None,
    ) -> JournalEntryDTO:
        """Validate, period-check, control-check, balance-check, and persist an immutable US GAAP journal."""
        existing = await session.scalar(
            select(JournalEntry).where(JournalEntry.idempotency_key == idempotency_key)
        )
        if existing is not None:
            if tenant_id is not None:
                line_tids = set(
                    (
                        await session.scalars(
                            select(JournalLine.tenant_id).where(
                                JournalLine.journal_entry_id == existing.id,
                                JournalLine.tenant_id.is_not(None),
                            )
                        )
                    ).all()
                )
                if line_tids and tenant_id not in line_tids:
                    raise PermissionError(
                        "Idempotency key belongs to a different tenant (cross-tenant replay blocked)."
                    )
            return await cls._serialize_journal_entry(session, existing)

        if len(lines) < 2:
            raise UnbalancedJournalError(
                "A double-entry journal requires at least two balanced lines."
            )

        total_debit_cents = sum(line.debit_cents for line in lines)
        total_credit_cents = sum(line.credit_cents for line in lines)

        if total_debit_cents <= 0 or total_debit_cents != total_credit_cents:
            raise UnbalancedJournalError(
                f"Journal entry out of balance: SUM(debit_cents)={total_debit_cents} "
                f"!= SUM(credit_cents)={total_credit_cents}."
            )

        effective_date = entry_date or datetime.now(timezone.utc).date()
        effective_tenant_id = tenant_id or next(
            (ln.tenant_id for ln in lines if ln.tenant_id is not None), None
        )
        open_period = await cls._resolve_open_accounting_period(
            session, effective_date, effective_tenant_id
        )

        gl_accounts = await cls._resolve_gl_accounts(
            session, {line.account_code for line in lines}
        )
        if not allow_control_account_posting:
            blocked = sorted(
                acc.account_code for acc in gl_accounts.values() if acc.is_control_account
            )
            if blocked:
                raise ControlAccountPostingError(
                    f"Direct manual posting to control accounts {blocked} is blocked; "
                    "post through the AR/AP/Escrow subledger instead."
                )

        if override_fx_rate_to_usd is not None:
            effective_fx_rate = override_fx_rate_to_usd
        else:
            fx_snapshot = await MultiCurrencyFxService.get_latest_rate_snapshot(
                session, original_currency
            )
            effective_fx_rate = fx_snapshot.rate_per_usd

        entry = JournalEntry(
            entry_number=explicit_entry_number or _generate_doc_number("JE"),
            idempotency_key=idempotency_key,
            reference_type=reference_type,
            reference_id=reference_id,
            accounting_period_id=open_period.id if open_period is not None else None,
            entry_date=effective_date,
            description_en=description_en,
            description_ar=description_ar,
            status=JournalStatus.POSTED,
            total_debit_cents=total_debit_cents,
            total_credit_cents=total_credit_cents,
            created_by_user_id=created_by_user_id,
            posted_at=datetime.now(timezone.utc),
        )
        session.add(entry)
        await session.flush()

        for idx, line in enumerate(lines):
            usd_amount = line.debit_cents if line.debit_cents > 0 else line.credit_cents
            if override_original_amounts_minor is not None and idx < len(override_original_amounts_minor):
                local_minor = override_original_amounts_minor[idx]
            else:
                local_minor = usd_cents_to_local_minor(
                    usd_amount, original_currency, effective_fx_rate
                )
            session.add(
                JournalLine(
                    journal_entry_id=entry.id,
                    gl_account_id=gl_accounts[line.account_code].id,
                    tenant_id=line.tenant_id,
                    debit_cents=line.debit_cents,
                    credit_cents=line.credit_cents,
                    original_currency=original_currency,
                    original_amount_minor=local_minor,
                    fx_rate_to_usd=effective_fx_rate,
                    memo=line.memo,
                    cost_center_id=line.cost_center_id,
                    corridor_code=line.corridor_code,
                    truck_id=line.truck_id,
                    shipment_id=line.shipment_id,
                    tender_ref=line.tender_ref,
                )
            )

        await session.flush()
        return await cls._serialize_journal_entry(session, entry)

    @classmethod
    async def fund_escrow_deposit(
        cls,
        session: AsyncSession,
        *,
        escrow_id: uuid.UUID,
        funding_currency: CurrencyCode = CurrencyCode.USD,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> JournalEntryDTO:
        """Record shipper escrow funding: DR 1010 Escrow Trust Cash / CR 2100 Shipper Escrow Liability."""
        escrow = await session.scalar(
            select(EscrowContract).where(EscrowContract.id == escrow_id).with_for_update()
        )
        if escrow is None:
            raise InvalidSettlementStateError(f"Escrow contract {escrow_id} not found.")
        if escrow.status not in {EscrowStatus.PENDING_DEPOSIT, EscrowStatus.FUNDED}:
            raise InvalidSettlementStateError(
                f"Cannot fund escrow in status {escrow.status.value}."
            )

        idem_key = idempotency_key or f"escrow:fund:{escrow.id}"
        journal = await cls.post_journal_entry(
            session,
            idempotency_key=idem_key,
            reference_type="ESCROW_DEPOSIT",
            reference_id=escrow.id,
            description_en=f"Shipper escrow deposit funded for shipment {escrow.shipment_id}",
            description_ar=f"تمويل وديعة الضمان للشحنة {escrow.shipment_id}",
            original_currency=funding_currency,
            created_by_user_id=actor_user_id,
            lines=[
                JournalLineInput(
                    account_code=GL_ESCROW_TRUST_CASH,
                    debit_cents=escrow.gross_amount_cents,
                    tenant_id=escrow.shipper_tenant_id,
                    memo="Escrow cash receipt into trust account",
                ),
                JournalLineInput(
                    account_code=GL_SHIPPER_ESCROW_LIABILITY,
                    credit_cents=escrow.gross_amount_cents,
                    tenant_id=escrow.shipper_tenant_id,
                    memo="Deferred shipper escrow obligation",
                ),
            ],
        )

        if escrow.status == EscrowStatus.PENDING_DEPOSIT:
            escrow.status = EscrowStatus.FUNDED
            escrow.funded_at = datetime.now(timezone.utc)
            await session.flush()

        return journal

    @classmethod
    async def disburse_fuel_advance(
        cls,
        session: AsyncSession,
        *,
        escrow_id: uuid.UUID,
        advance_cents: int,
        payout_currency: CurrencyCode = CurrencyCode.USD,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> JournalEntryDTO:
        """Disburse up to 40% fuel advance to carrier: DR 1200 Fuel Advances Receivable / CR 1010 Escrow Cash."""
        escrow = await session.scalar(
            select(EscrowContract).where(EscrowContract.id == escrow_id).with_for_update()
        )
        if escrow is None:
            raise InvalidSettlementStateError(f"Escrow contract {escrow_id} not found.")
        if escrow.status not in {EscrowStatus.FUNDED, EscrowStatus.FUEL_ADVANCE_DISBURSED}:
            raise InvalidSettlementStateError(
                f"Fuel advance requires FUNDED escrow; current status is {escrow.status.value}."
            )
        if advance_cents <= 0:
            raise AccountingError("advance_cents must be strictly positive.")

        cumulative_advance = escrow.fuel_advance_cents + advance_cents
        max_allowed = (escrow.gross_amount_cents * FUEL_ADVANCE_MAX_BPS) // 10_000
        if cumulative_advance > max_allowed:
            raise FuelAdvanceCapExceededError(
                f"Cumulative fuel advance ({cumulative_advance} cents) exceeds 40% limit ({max_allowed} cents)."
            )

        idem_key = idempotency_key or f"escrow:fuel-advance:{escrow.id}:{cumulative_advance}"
        existing_je = await session.scalar(
            select(JournalEntry).where(JournalEntry.idempotency_key == idem_key)
        )
        if existing_je is not None:
            return await cls._serialize_journal_entry(session, existing_je)
        journal = await cls.post_journal_entry(
            session,
            idempotency_key=idem_key,
            reference_type="FUEL_ADVANCE",
            reference_id=escrow.id,
            description_en=f"Carrier fuel advance disbursed ({advance_cents} USD cents) for escrow {escrow.id}",
            description_ar=f"صرف سلفة وقود للناقل ({advance_cents} سنت دولار) لعقد الضمان {escrow.id}",
            original_currency=payout_currency,
            created_by_user_id=actor_user_id,
            lines=[
                JournalLineInput(
                    account_code=GL_FUEL_ADVANCES_RECEIVABLE,
                    debit_cents=advance_cents,
                    tenant_id=escrow.carrier_tenant_id,
                    memo="40%-capped carrier fuel advance receivable",
                ),
                JournalLineInput(
                    account_code=GL_ESCROW_TRUST_CASH,
                    credit_cents=advance_cents,
                    tenant_id=escrow.carrier_tenant_id,
                    memo="Trust cash disbursement for driver fuel advance",
                ),
            ],
        )

        escrow.fuel_advance_requested = True
        escrow.fuel_advance_cents = cumulative_advance
        escrow.status = EscrowStatus.FUEL_ADVANCE_DISBURSED
        await session.flush()
        return journal

    @classmethod
    async def settle_escrow_and_release_carrier_payout(
        cls,
        session: AsyncSession,
        *,
        escrow_id: uuid.UUID,
        quickpay_elected: bool = False,
        payout_currency: CurrencyCode = CurrencyCode.USD,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> CarrierSettlementDTO:
        """Release escrow upon POD verification with balanced US GAAP commission, fuel recovery, and QuickPay lines."""
        escrow = await session.scalar(
            select(EscrowContract).where(EscrowContract.id == escrow_id).with_for_update()
        )
        if escrow is None:
            raise InvalidSettlementStateError(f"Escrow contract {escrow_id} not found.")
        if escrow.status not in {EscrowStatus.FUNDED, EscrowStatus.FUEL_ADVANCE_DISBURSED}:
            raise InvalidSettlementStateError(
                f"Cannot settle escrow in status {escrow.status.value}."
            )

        split = calculate_escrow_split(
            gross_amount_cents=escrow.gross_amount_cents,
            platform_commission_bps=escrow.platform_commission_bps,
            fuel_advance_cents=escrow.fuel_advance_cents,
            quickpay_elected=quickpay_elected,
            quickpay_fee_bps=escrow.quickpay_fee_bps or QUICKPAY_DISCOUNT_BPS,
        )

        journal_lines: list[JournalLineInput] = [
            JournalLineInput(
                account_code=GL_SHIPPER_ESCROW_LIABILITY,
                debit_cents=split.gross_amount_cents,
                tenant_id=escrow.shipper_tenant_id,
                memo="Release shipper escrow deposit upon POD verification",
            )
        ]

        if split.platform_commission_cents > 0:
            journal_lines.append(
                JournalLineInput(
                    account_code=GL_FREIGHT_COMMISSION_REVENUE,
                    credit_cents=split.platform_commission_cents,
                    tenant_id=escrow.shipper_tenant_id,
                    memo=f"Marketplace freight commission ({split.platform_commission_bps} bps)",
                )
            )

        if split.fuel_advance_cents > 0:
            journal_lines.append(
                JournalLineInput(
                    account_code=GL_FUEL_ADVANCES_RECEIVABLE,
                    credit_cents=split.fuel_advance_cents,
                    tenant_id=escrow.carrier_tenant_id,
                    memo="Recovery of prior carrier fuel advance (40% cap)",
                )
            )

        if split.quickpay_fee_cents > 0:
            journal_lines.append(
                JournalLineInput(
                    account_code=GL_QUICKPAY_FEE_REVENUE,
                    credit_cents=split.quickpay_fee_cents,
                    tenant_id=escrow.carrier_tenant_id,
                    memo="QuickPay instant settlement fee (2.5%)",
                )
            )

        if split.carrier_net_payout_cents > 0:
            journal_lines.append(
                JournalLineInput(
                    account_code=GL_CARRIER_PAYABLES,
                    credit_cents=split.carrier_net_payout_cents,
                    tenant_id=escrow.carrier_tenant_id,
                    memo="Net carrier settlement payable",
                )
            )

        idem_key = idempotency_key or f"escrow:settle:{escrow.id}"
        journal = await cls.post_journal_entry(
            session,
            idempotency_key=idem_key,
            reference_type="ESCROW_SETTLEMENT",
            reference_id=escrow.id,
            description_en=(
                f"Freight escrow settlement for shipment {escrow.shipment_id} "
                f"(QuickPay={'Yes' if quickpay_elected else 'No'})"
            ),
            description_ar=(
                f"تسوية ضمان الشحنة {escrow.shipment_id} "
                f"(السداد السريع={'نعم' if quickpay_elected else 'لا'})"
            ),
            original_currency=payout_currency,
            created_by_user_id=actor_user_id,
            lines=journal_lines,
        )

        disbursement_journal: JournalEntryDTO | None = None
        if quickpay_elected and split.carrier_net_payout_cents > 0:
            # Guardrail #3: QuickPay marks settlement is_paid=True, so cash outflow MUST be posted
            # atomically: DR 2000 Carrier Payables / CR 1010 Escrow Trust Cash (balanced in USD cents).
            disbursement_journal = await cls.post_journal_entry(
                session,
                idempotency_key=f"{idem_key}:quickpay-disburse",
                reference_type="QUICKPAY_DISBURSEMENT",
                reference_id=escrow.id,
                description_en=(
                    f"QuickPay carrier cash disbursement for shipment {escrow.shipment_id}"
                ),
                description_ar=(
                    f"صرف نقدي فوري للناقل (QuickPay) للشحنة {escrow.shipment_id}"
                ),
                original_currency=payout_currency,
                created_by_user_id=actor_user_id,
                lines=[
                    JournalLineInput(
                        account_code=GL_CARRIER_PAYABLES,
                        debit_cents=split.carrier_net_payout_cents,
                        tenant_id=escrow.carrier_tenant_id,
                        memo="Clear carrier payable upon QuickPay cash disbursement",
                    ),
                    JournalLineInput(
                        account_code=GL_ESCROW_TRUST_CASH,
                        credit_cents=split.carrier_net_payout_cents,
                        tenant_id=escrow.carrier_tenant_id,
                        memo="Escrow trust cash disbursed via QuickPay payout",
                    ),
                ],
            )

        fx_dto = await MultiCurrencyFxService.get_latest_rate_snapshot(session, payout_currency)
        local_payout_minor = usd_cents_to_local_minor(
            split.carrier_net_payout_cents, payout_currency, fx_dto.rate_per_usd
        )

        escrow.platform_commission_cents = split.platform_commission_cents
        escrow.quickpay_elected = quickpay_elected
        escrow.quickpay_fee_cents = split.quickpay_fee_cents
        escrow.carrier_net_payout_cents = split.carrier_net_payout_cents
        escrow.settlement_currency = payout_currency
        escrow.status = EscrowStatus.RELEASED_TO_CARRIER
        escrow.released_at = datetime.now(timezone.utc)

        settlement = CarrierSettlement(
            settlement_number=_generate_doc_number("STL"),
            escrow_contract_id=escrow.id,
            carrier_tenant_id=escrow.carrier_tenant_id,
            journal_entry_id=journal.id,
            gross_freight_cents=split.gross_amount_cents,
            platform_commission_cents=split.platform_commission_cents,
            fuel_advance_deduction_cents=split.fuel_advance_cents,
            quickpay_discount_cents=split.quickpay_fee_cents,
            net_payout_cents=split.carrier_net_payout_cents,
            payout_currency=payout_currency,
            fx_rate_applied=fx_dto.rate_per_usd,
            payout_amount_local_minor=local_payout_minor,
            is_paid=quickpay_elected,
            paid_at=datetime.now(timezone.utc) if quickpay_elected else None,
        )
        session.add(settlement)
        await session.flush()

        return CarrierSettlementDTO(
            settlement_number=settlement.settlement_number,
            escrow_contract_id=settlement.escrow_contract_id,
            carrier_tenant_id=settlement.carrier_tenant_id,
            journal_entry_id=journal.id,
            gross_freight_cents=settlement.gross_freight_cents,
            platform_commission_cents=settlement.platform_commission_cents,
            fuel_advance_deduction_cents=settlement.fuel_advance_deduction_cents,
            quickpay_discount_cents=settlement.quickpay_discount_cents,
            net_payout_cents=settlement.net_payout_cents,
            payout_currency=payout_currency,
            fx_rate_applied=fx_dto.rate_per_usd,
            payout_amount_local_minor=local_payout_minor,
            display_net_payout_en=format_currency_from_usd_cents(
                settlement.net_payout_cents, payout_currency, fx_dto.rate_per_usd, LocaleCode.EN
            ),
            display_net_payout_ar=format_currency_from_usd_cents(
                settlement.net_payout_cents, payout_currency, fx_dto.rate_per_usd, LocaleCode.AR
            ),
            journal_entry=journal,
            disbursement_journal_entry=disbursement_journal,
        )

    @classmethod
    async def post_direct_truck_rental_settlement(
        cls,
        session: AsyncSession,
        *,
        rental_id: uuid.UUID,
        payment_currency: CurrencyCode = CurrencyCode.USD,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> JournalEntryDTO:
        """Post Pillar 2 direct truck charter revenue split: DR 1000 Cash / CR 4020 Rental Revenue + CR 2000 Carrier Payable."""
        rental = await session.scalar(
            select(TruckRentalBooking).where(TruckRentalBooking.id == rental_id).with_for_update()
        )
        if rental is None:
            raise InvalidSettlementStateError(f"Truck rental booking {rental_id} not found.")
        if rental.status == RentalStatus.CANCELLED:
            raise InvalidSettlementStateError("Cannot settle a cancelled truck rental booking.")
        if rental.status == RentalStatus.COMPLETED and not idempotency_key:
            raise InvalidSettlementStateError("Truck rental booking is already settled/completed.")

        carrier_share_cents = rental.total_rental_cents - rental.platform_fee_cents
        if carrier_share_cents <= 0:
            raise AccountingError("Direct truck rental platform fee cannot exceed total rental value.")

        idem_key = idempotency_key or f"rental:settle:{rental.id}"
        journal = await cls.post_journal_entry(
            session,
            idempotency_key=idem_key,
            reference_type="TRUCK_RENTAL",
            reference_id=rental.id,
            description_en=f"Direct truck charter settlement {rental.booking_code} ({rental.rental_days} days)",
            description_ar=f"تسوية تأجير الشاحنة المباشر {rental.booking_code} ({rental.rental_days} أيام)",
            original_currency=payment_currency,
            created_by_user_id=actor_user_id,
            lines=[
                JournalLineInput(
                    account_code=GL_OPERATING_CASH,
                    debit_cents=rental.total_rental_cents,
                    tenant_id=rental.shipper_tenant_id,
                    memo="Shipper charter payment received",
                ),
                JournalLineInput(
                    account_code=GL_TRUCK_RENTAL_REVENUE,
                    credit_cents=rental.platform_fee_cents,
                    tenant_id=rental.shipper_tenant_id,
                    memo="Direct truck rental platform revenue",
                ),
                JournalLineInput(
                    account_code=GL_CARRIER_PAYABLES,
                    credit_cents=carrier_share_cents,
                    tenant_id=rental.carrier_tenant_id,
                    memo="Carrier direct charter payable",
                ),
            ],
        )

        rental.status = RentalStatus.COMPLETED
        await session.flush()
        return journal

    @classmethod
    async def reverse_journal_entry(
        cls,
        session: AsyncSession,
        *,
        journal_entry_id: uuid.UUID,
        reason_en: str,
        reason_ar: str,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> JournalEntryDTO:
        """Create a GAAP-compliant offsetting reversal journal entry (never hard-deletes ledger rows)."""
        stmt = (
            select(JournalEntry)
            .options(selectinload(JournalEntry.lines))
            .where(JournalEntry.id == journal_entry_id)
            .with_for_update()
        )
        original = await session.scalar(stmt)
        if original is None:
            raise InvalidSettlementStateError(f"Journal entry {journal_entry_id} not found.")
        if original.status == JournalStatus.REVERSED:
            raise InvalidSettlementStateError(
                f"Journal entry {original.entry_number} is already reversed."
            )

        acc_ids = {line.gl_account_id for line in original.lines}
        accounts = (await session.scalars(select(GlAccount).where(GlAccount.id.in_(acc_ids)))).all()
        code_by_id = {acc.id: acc.account_code for acc in accounts}

        mirror_lines = [
            JournalLineInput(
                account_code=code_by_id[line.gl_account_id],
                debit_cents=line.credit_cents,
                credit_cents=line.debit_cents,
                tenant_id=line.tenant_id,
                memo=f"Reversal of {original.entry_number}",
            )
            for line in original.lines
        ]
        currency = (
            original.lines[0].original_currency if original.lines else CurrencyCode.USD
        )
        historical_fx_rate = (
            original.lines[0].fx_rate_to_usd if original.lines else Decimal("1.000000")
        )
        historical_local_amounts = [line.original_amount_minor for line in original.lines]

        reversal_dto = await cls.post_journal_entry(
            session,
            idempotency_key=idempotency_key or f"reverse:{original.id}",
            reference_type="JOURNAL_REVERSAL",
            reference_id=original.id,
            description_en=f"Reversal of {original.entry_number}: {reason_en}",
            description_ar=f"قيد عكسي للقيد {original.entry_number}: {reason_ar}",
            original_currency=currency,
            created_by_user_id=actor_user_id,
            entry_date=original.entry_date,
            allow_control_account_posting=True,
            override_fx_rate_to_usd=historical_fx_rate,
            override_original_amounts_minor=historical_local_amounts,
            lines=mirror_lines,
        )

        original.status = JournalStatus.REVERSED
        original.reversed_by_entry_id = reversal_dto.id
        await session.flush()
        return reversal_dto

    @classmethod
    async def post_balanced_voucher(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        journal_scope: str = "GENERAL",
        description_en: str,
        description_ar: str,
        lines: list[JournalLineInput],
        entry_date: date | None = None,
        original_currency: CurrencyCode = CurrencyCode.USD,
        actor_user_id: uuid.UUID | None = None,
        reference_code: str | None = None,
        idempotency_key: str | None = None,
        allow_control_account_posting: bool = False,
    ) -> JournalEntryDTO:
        """Post a balanced voucher with gapless sequence numbering, 1010/1000 segregation, and tenant/control-account guards."""
        scope = (journal_scope or "GENERAL").strip().upper()
        if scope not in {"ESCROW_1010", "OPERATING_1000", "GENERAL"}:
            raise AccountingError(
                f"Unsupported journal_scope '{journal_scope}'. Use ESCROW_1010, OPERATING_1000, or GENERAL."
            )
        if len(lines) < 2:
            raise UnbalancedJournalError("A double-entry voucher requires at least two lines.")

        codes_present = {ln.account_code.strip() for ln in lines}
        if GL_ESCROW_TRUST_CASH in codes_present and GL_OPERATING_CASH in codes_present:
            raise AccountingError(
                "Direct commingling between GL 1010 Escrow Trust Cash and GL 1000 Operating Cash is prohibited."
            )
        if scope == "ESCROW_1010" and GL_ESCROW_TRUST_CASH not in codes_present:
            raise AccountingError("ESCROW_1010 vouchers must include GL 1010 Escrow Trust Cash.")
        if scope == "OPERATING_1000" and GL_OPERATING_CASH not in codes_present:
            raise AccountingError("OPERATING_1000 vouchers must include GL 1000 Operating Cash.")

        total_dr = sum(ln.debit_cents for ln in lines)
        total_cr = sum(ln.credit_cents for ln in lines)
        if total_dr <= 0 or total_dr != total_cr:
            raise UnbalancedJournalError(
                f"Voucher out of balance: SUM(debit_cents)={total_dr} != SUM(credit_cents)={total_cr}."
            )

        effective_date = entry_date or datetime.now(timezone.utc).date()
        scoped_lines: list[JournalLineInput] = []
        for ln in lines:
            if tenant_id is not None and ln.tenant_id is not None and ln.tenant_id != tenant_id:
                raise PermissionError(
                    f"Cross-tenant ledger line rejected: line tenant_id {ln.tenant_id} != scoped tenant_id {tenant_id}."
                )
            scoped_lines.append(
                ln.model_copy(update={"tenant_id": tenant_id if tenant_id is not None else ln.tenant_id})
            )
        idem_key = idempotency_key or f"voucher:{scope}:{tenant_id or 'global'}:{uuid.uuid4()}"
        existing = await session.scalar(
            select(JournalEntry).where(JournalEntry.idempotency_key == idem_key)
        )
        if existing is not None:
            return await cls._serialize_journal_entry(session, existing)

        doc_type = "ESC" if scope == "ESCROW_1010" else ("OPX" if scope == "OPERATING_1000" else "JV")
        voucher_number = await GaplessVoucherSequenceService.next_number(
            session,
            tenant_id=tenant_id,
            doc_type=doc_type,
            fiscal_year=effective_date.year,
        )
        ref_id = uuid.uuid5(uuid.NAMESPACE_DNS, f"trucker-voucher:{reference_code or voucher_number}")

        return await cls.post_journal_entry(
            session,
            idempotency_key=idem_key,
            reference_type=f"BALANCED_VOUCHER_{scope}",
            reference_id=ref_id,
            description_en=description_en,
            description_ar=description_ar,
            lines=scoped_lines,
            original_currency=original_currency,
            created_by_user_id=actor_user_id,
            entry_date=effective_date,
            tenant_id=tenant_id,
            allow_control_account_posting=allow_control_account_posting,
            explicit_entry_number=voucher_number,
        )
