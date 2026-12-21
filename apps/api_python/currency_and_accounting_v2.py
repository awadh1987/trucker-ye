"""Trucker OS (trucker-ye.online) — Phase 2 Multi-Currency FX & US GAAP Reporting Engine.

Provides:
- Integer USD-cent <-> local minor unit conversion for USD, SAR, YER_ADEN, and YER_SANAA
- Bilingual Arabic (RTL) / English (LTR) US GAAP Chart of Accounts metadata and formatting
- Database-backed FX rate snapshot lookup & publishing
- Live US GAAP Trial Balance & Income Statement builders over immutable JournalLine records
"""

from __future__ import annotations

import os
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Final

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Select, and_, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import (
    AccountCategory,
    CurrencyCode,
    FxRateSnapshot,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
    LocaleCode,
    NormalBalance,
)


# ==============================================================================
# Currency Metadata & Regional Bilingual Catalog
# ==============================================================================


@dataclass(frozen=True, slots=True)
class CurrencySpec:
    """Immutable metadata for each supported operational currency."""

    code: CurrencyCode
    group: str
    symbol_en: str
    symbol_ar: str
    name_en: str
    name_ar: str
    minor_unit_decimals: int
    env_key: str
    default_rate_per_usd: Decimal

    @property
    def minor_unit_scale(self) -> int:
        """Number of minor units per 1 major unit (1000 for KWD/BHD/OMR/JOD, 100 for USD/SAR/EUR, 1 for YER)."""
        return 10 ** self.minor_unit_decimals


PG_LEGACY_ENUM_CURRENCIES: Final[frozenset[CurrencyCode]] = frozenset(
    {
        CurrencyCode.USD,
        CurrencyCode.SAR,
        CurrencyCode.YER_ADEN,
        CurrencyCode.YER_SANAA,
    }
)

_EXTENDED_FX_OVERRIDES: dict[CurrencyCode, tuple[Decimal, str, datetime]] = {}


def _is_postgres_session(session: AsyncSession) -> bool:
    try:
        bind = session.get_bind()
        return getattr(getattr(bind, "dialect", None), "name", "") == "postgresql"
    except Exception:
        return False


CURRENCY_SPECS: Final[dict[CurrencyCode, CurrencySpec]] = {
    CurrencyCode.USD: CurrencySpec(
        code=CurrencyCode.USD,
        group="YEMEN_GCC",
        symbol_en="$",
        symbol_ar="$",
        name_en="US Dollar",
        name_ar="دولار أمريكي",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_USD",
        default_rate_per_usd=Decimal("1.000000"),
    ),
    CurrencyCode.SAR: CurrencySpec(
        code=CurrencyCode.SAR,
        group="YEMEN_GCC",
        symbol_en="SAR",
        symbol_ar="ر.س",
        name_en="Saudi Riyal",
        name_ar="ريال سعودي",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_SAR",
        default_rate_per_usd=Decimal("3.750000"),
    ),
    CurrencyCode.YER_ADEN: CurrencySpec(
        code=CurrencyCode.YER_ADEN,
        group="YEMEN_GCC",
        symbol_en="YER (Aden)",
        symbol_ar="ر.ي (عدن)",
        name_en="Yemeni Rial — Aden",
        name_ar="ريال يمني — عدن",
        minor_unit_decimals=0,
        env_key="FX_RATE_USD_TO_YER_ADEN",
        default_rate_per_usd=Decimal("2050.000000"),
    ),
    CurrencyCode.YER_SANAA: CurrencySpec(
        code=CurrencyCode.YER_SANAA,
        group="YEMEN_GCC",
        symbol_en="YER (Sana'a)",
        symbol_ar="ر.ي (صنعاء)",
        name_en="Yemeni Rial — Sana'a",
        name_ar="ريال يمني — صنعاء",
        minor_unit_decimals=0,
        env_key="FX_RATE_USD_TO_YER_SANAA",
        default_rate_per_usd=Decimal("535.000000"),
    ),
    CurrencyCode.AED: CurrencySpec(
        code=CurrencyCode.AED,
        group="YEMEN_GCC",
        symbol_en="AED",
        symbol_ar="د.إ",
        name_en="UAE Dirham",
        name_ar="درهم إماراتي",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_AED",
        default_rate_per_usd=Decimal("3.672500"),
    ),
    CurrencyCode.QAR: CurrencySpec(
        code=CurrencyCode.QAR,
        group="YEMEN_GCC",
        symbol_en="QAR",
        symbol_ar="ر.ق",
        name_en="Qatari Riyal",
        name_ar="ريال قطري",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_QAR",
        default_rate_per_usd=Decimal("3.640000"),
    ),
    CurrencyCode.KWD: CurrencySpec(
        code=CurrencyCode.KWD,
        group="YEMEN_GCC",
        symbol_en="KWD",
        symbol_ar="د.ك",
        name_en="Kuwaiti Dinar",
        name_ar="دينار كويتي",
        minor_unit_decimals=3,
        env_key="FX_RATE_USD_TO_KWD",
        default_rate_per_usd=Decimal("0.307000"),
    ),
    CurrencyCode.BHD: CurrencySpec(
        code=CurrencyCode.BHD,
        group="YEMEN_GCC",
        symbol_en="BHD",
        symbol_ar="د.ب",
        name_en="Bahraini Dinar",
        name_ar="دينار بحريني",
        minor_unit_decimals=3,
        env_key="FX_RATE_USD_TO_BHD",
        default_rate_per_usd=Decimal("0.376000"),
    ),
    CurrencyCode.OMR: CurrencySpec(
        code=CurrencyCode.OMR,
        group="YEMEN_GCC",
        symbol_en="OMR",
        symbol_ar="ر.ع",
        name_en="Omani Rial",
        name_ar="ريال عماني",
        minor_unit_decimals=3,
        env_key="FX_RATE_USD_TO_OMR",
        default_rate_per_usd=Decimal("0.385000"),
    ),
    CurrencyCode.EUR: CurrencySpec(
        code=CurrencyCode.EUR,
        group="GLOBAL",
        symbol_en="€",
        symbol_ar="€",
        name_en="Euro",
        name_ar="يورو",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_EUR",
        default_rate_per_usd=Decimal("0.920000"),
    ),
    CurrencyCode.GBP: CurrencySpec(
        code=CurrencyCode.GBP,
        group="GLOBAL",
        symbol_en="£",
        symbol_ar="£",
        name_en="British Pound",
        name_ar="جنيه إسترليني",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_GBP",
        default_rate_per_usd=Decimal("0.790000"),
    ),
    CurrencyCode.CNY: CurrencySpec(
        code=CurrencyCode.CNY,
        group="GLOBAL",
        symbol_en="CNY",
        symbol_ar="يوان",
        name_en="Chinese Yuan",
        name_ar="يوان صيني",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_CNY",
        default_rate_per_usd=Decimal("7.250000"),
    ),
    CurrencyCode.TRY: CurrencySpec(
        code=CurrencyCode.TRY,
        group="GLOBAL",
        symbol_en="TRY",
        symbol_ar="ل.ت",
        name_en="Turkish Lira",
        name_ar="ليرة تركية",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_TRY",
        default_rate_per_usd=Decimal("35.000000"),
    ),
    CurrencyCode.EGP: CurrencySpec(
        code=CurrencyCode.EGP,
        group="GLOBAL",
        symbol_en="EGP",
        symbol_ar="ج.م",
        name_en="Egyptian Pound",
        name_ar="جنيه مصري",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_EGP",
        default_rate_per_usd=Decimal("50.500000"),
    ),
    CurrencyCode.JOD: CurrencySpec(
        code=CurrencyCode.JOD,
        group="GLOBAL",
        symbol_en="JOD",
        symbol_ar="د.أ",
        name_en="Jordanian Dinar",
        name_ar="دينار أردني",
        minor_unit_decimals=3,
        env_key="FX_RATE_USD_TO_JOD",
        default_rate_per_usd=Decimal("0.709000"),
    ),
    CurrencyCode.INR: CurrencySpec(
        code=CurrencyCode.INR,
        group="GLOBAL",
        symbol_en="INR",
        symbol_ar="روبية",
        name_en="Indian Rupee",
        name_ar="روبية هندية",
        minor_unit_decimals=2,
        env_key="FX_RATE_USD_TO_INR",
        default_rate_per_usd=Decimal("84.500000"),
    ),
}

ACCOUNT_CATEGORY_LABELS: Final[dict[AccountCategory, tuple[str, str]]] = {
    AccountCategory.ASSET: ("Assets", "الأصول"),
    AccountCategory.LIABILITY: ("Liabilities", "الالتزامات"),
    AccountCategory.EQUITY: ("Equity", "حقوق الملكية"),
    AccountCategory.REVENUE: ("Revenue", "الإيرادات"),
    AccountCategory.EXPENSE: ("Expenses", "المصروفات"),
}

GAAP_ACCOUNT_CATALOG: Final[dict[str, tuple[str, str]]] = {
    "1000": ("Operating Cash — USD Treasury", "النقد التشغيلي - الخزينة بالدولار"),
    "1010": ("Escrow Trust Cash Account", "حساب أمانة الضمان المالي"),
    "1100": ("Accounts Receivable — Shippers", "ذمم مدينة - الشاحنون"),
    "1150": ("Carrier Fuel Advances Receivable (40% Cap)", "سلف وقود الناقلين المدينة (سقف 40%)"),
    "1160": ("Intercompany Due From Affiliates", "ذمم مدينة بين الشركات الشقيقة"),
    "1190": ("Allowance for Expected Credit Losses (ECL)", "مخصص خسائر الائتمان المتوقعة"),
    "1500": ("Fleet Trucks & Trailers (PPE)", "أسطول الشاحنات والمقطورات (أصول ثابتة)"),
    "1510": ("Warehouses, Yards & Equipment (PPE)", "المستودعات والساحات والمعدات (أصول ثابتة)"),
    "1590": ("Accumulated Depreciation — PPE", "مجمع الإهلاك - الأصول الثابتة"),
    "1595": ("Accumulated Impairment Loss — PPE", "مجمع خسائر انخفاض القيمة - الأصول الثابتة"),
    "2000": ("Accounts Payable — Carriers & Drivers", "ذمم دائنة - الناقلون والسائقون"),
    "2050": ("Intercompany Due To Affiliates", "ذمم دائنة بين الشركات الشقيقة"),
    "2100": ("Shipper Escrow Deposit Liability", "التزام ودائع ضمان الشاحنين"),
    "2150": ("Escrow Hold & Dispute Reserve Liability", "احتياطي تجميد الضمان ومراجعة النزاعات"),
    "2200": ("VAT & Customs Clearing Payable", "ضريبة القيمة المضافة والتخليص الجمركي"),
    "2210": ("Withholding Tax (WHT) Payable", "ضريبة الاستقطاع المستحقة"),
    "2220": ("Accrued Driver Payroll & EOSB Indemnity (IAS 19)", "رواتب السائقين ومكافأة نهاية الخدمة المستحقة"),
    "2300": ("Deferred Subscription Revenue", "إيرادات الاشتراكات المؤجلة"),
    "3000": ("Owner Equity & Retained Earnings", "حقوق الملكية والأرباح المبقاة"),
    "3100": ("Cumulative Translation Adjustment — OCI (IAS 21 CTA)", "احتياطي فروقات ترجمة العملات (IAS 21 CTA)"),
    "4010": ("Managed Brokerage Gross Revenue", "إيرادات الوساطة المدارة الإجمالية"),
    "4020": ("Marketplace Freight Commission Revenue", "إيرادات عمولة سوق الشحن"),
    "4025": ("Direct Truck Rental Platform Revenue", "إيرادات منصة تأجير الشاحنات المباشر"),
    "4030": ("QuickPay Instant Settlement Fee Revenue (2.5%)", "إيرادات رسوم السداد السريع 2.5%"),
    "4035": ("WMS Storage & Fulfillment Revenue", "إيرادات التخزين وإدارة المستودعات"),
    "4040": ("SaaS & White-Label Subscription Revenue", "إيرادات اشتراكات المنصة والعلامة البيضاء"),
    "4090": ("Intercompany Freight & Fleet Revenue", "إيرادات الشحن والأسطول بين الشركات الشقيقة"),
    "4100": ("Realized & Unrealized FX Gain", "أرباح فروقات العملة المحققة وغير المحققة"),
    "4110": ("Gain on Disposal of Fixed Assets", "أرباح استبعاد الأصول الثابتة"),
    "5010": ("Carrier Linehaul Settlement Cost", "تكلفة تسوية النقل للناقلين"),
    "5020": ("Customs Duties, Port & Brokerage Clearance Cost", "تكلفة الرسوم الجمركية والموانئ والتخليص"),
    "5090": ("Intercompany Freight & Fleet Cost", "تكلفة الشحن والأسطول بين الشركات الشقيقة"),
    "5100": ("FX Conversion & Treasury Spread Expense", "مصروفات فروقات العملة والتحويل"),
    "6100": ("Payment Gateway & Operations Expense", "مصروفات بوابات الدفع والعمليات"),
    "6200": ("Depreciation Expense — Fleet & Facilities", "مصروف الإهلاك - الأسطول والمنشآت"),
    "6210": ("Asset Impairment Loss Expense (IAS 36)", "مصروف انخفاض قيمة الأصول (IAS 36)"),
    "6220": ("Loss on Disposal of Fixed Assets", "خسائر استبعاد الأصول الثابتة"),
    "6300": ("Fleet Salaries, Driver Wages & EOSB Expense", "رواتب الأسطول وأجور السائقين ونهاية الخدمة"),
}


# ==============================================================================
# Pydantic v2 Schemas
# ==============================================================================


class FxRateDTO(BaseModel):
    """Active FX rate snapshot for a supported currency."""

    model_config = ConfigDict(from_attributes=True)

    currency_code: CurrencyCode
    group: str = "YEMEN_GCC"
    rate_per_usd: Decimal
    symbol_en: str
    symbol_ar: str
    name_en: str
    name_ar: str
    minor_unit_decimals: int
    source: str
    effective_at: datetime


class CurrencyConversionResult(BaseModel):
    """Exact conversion result between base USD cents and target regional currency."""

    usd_cents: int
    target_currency: CurrencyCode
    fx_rate_per_usd: Decimal
    local_minor_units: int
    local_major_amount: Decimal
    formatted_en: str
    formatted_ar: str


class TrialBalanceRowDTO(BaseModel):
    """Single US GAAP account balance row with bilingual labels and currency presentation."""

    account_code: str
    account_name: str
    account_name_en: str
    account_name_ar: str
    category: AccountCategory
    category_label: str
    normal_balance: NormalBalance
    total_debit_cents: int
    total_credit_cents: int
    net_debit_cents: int
    net_credit_cents: int
    display_net_debit: str
    display_net_credit: str


class TrialBalanceReportDTO(BaseModel):
    """Complete US GAAP Trial Balance guaranteeing total debits equal total credits."""

    generated_at: datetime
    locale: LocaleCode
    display_currency: CurrencyCode
    fx_rate_per_usd: Decimal
    is_balanced: bool
    total_debit_cents: int
    total_credit_cents: int
    display_total_debit: str
    display_total_credit: str
    rows: list[TrialBalanceRowDTO]


class IncomeStatementLineDTO(BaseModel):
    """Revenue or expense account line item for P&L reporting."""

    account_code: str
    account_name: str
    account_name_en: str
    account_name_ar: str
    category: AccountCategory
    amount_cents: int
    display_amount: str


class IncomeStatementReportDTO(BaseModel):
    """US GAAP Income Statement (P&L) in integer USD cents and active regional currency."""

    generated_at: datetime
    locale: LocaleCode
    display_currency: CurrencyCode
    fx_rate_per_usd: Decimal
    total_revenue_cents: int
    total_expense_cents: int
    net_income_cents: int
    display_total_revenue: str
    display_total_expense: str
    display_net_income: str
    revenue_lines: list[IncomeStatementLineDTO]
    expense_lines: list[IncomeStatementLineDTO]


# ==============================================================================
# Pure Deterministic Multi-Currency Arithmetic
# ==============================================================================


def get_env_fallback_rate(currency: CurrencyCode) -> Decimal:
    """Resolve fallback FX rate from environment or specification defaults."""
    spec = CURRENCY_SPECS[currency]
    raw = os.getenv(spec.env_key)
    if raw:
        parsed = Decimal(raw)
        if parsed > 0:
            return parsed.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
    return spec.default_rate_per_usd


def usd_cents_to_local_minor(
    usd_cents: int,
    currency: CurrencyCode,
    rate_per_usd: Decimal,
) -> int:
    """Convert integer USD cents to integer minor units of the target currency."""
    if rate_per_usd <= 0:
        raise ValueError("FX rate_per_usd must be strictly positive.")
    spec = CURRENCY_SPECS[currency]
    usd_major = Decimal(usd_cents) / Decimal(100)
    local_major = usd_major * rate_per_usd
    local_minor = (local_major * Decimal(spec.minor_unit_scale)).quantize(
        Decimal("1"), rounding=ROUND_HALF_UP
    )
    return int(local_minor)


def local_minor_to_usd_cents(
    local_minor: int,
    currency: CurrencyCode,
    rate_per_usd: Decimal,
) -> int:
    """Convert integer minor units of a regional currency into integer USD cents."""
    if rate_per_usd <= 0:
        raise ValueError("FX rate_per_usd must be strictly positive.")
    spec = CURRENCY_SPECS[currency]
    local_major = Decimal(local_minor) / Decimal(spec.minor_unit_scale)
    usd_major = local_major / rate_per_usd
    usd_cents = (usd_major * Decimal(100)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(usd_cents)


def format_currency_from_usd_cents(
    usd_cents: int,
    currency: CurrencyCode,
    rate_per_usd: Decimal,
    locale: LocaleCode = LocaleCode.EN,
) -> str:
    """Format an integer USD-cent figure into localized USD, SAR, YER Aden, or YER Sana'a text."""
    spec = CURRENCY_SPECS[currency]
    local_minor = usd_cents_to_local_minor(usd_cents, currency, rate_per_usd)
    major = Decimal(local_minor) / Decimal(spec.minor_unit_scale)
    if spec.minor_unit_decimals > 0:
        numeric_str = f"{major:,.{spec.minor_unit_decimals}f}"
    else:
        numeric_str = f"{int(major):,d}"

    symbol = spec.symbol_ar if locale == LocaleCode.AR else spec.symbol_en
    if currency == CurrencyCode.USD:
        return f"-${numeric_str[1:]}" if numeric_str.startswith("-") else f"${numeric_str}"
    if currency == CurrencyCode.EUR:
        return f"-€{numeric_str[1:]}" if numeric_str.startswith("-") else f"€{numeric_str}"
    if currency == CurrencyCode.GBP:
        return f"-£{numeric_str[1:]}" if numeric_str.startswith("-") else f"£{numeric_str}"
    return f"{numeric_str} {symbol}"


def get_bilingual_account_name(account: GlAccount, locale: LocaleCode) -> str:
    """Return Arabic or English account name with catalog fallback."""
    if locale == LocaleCode.AR:
        return account.name_ar or GAAP_ACCOUNT_CATALOG.get(account.account_code, ("", account.name_en))[1]
    return account.name_en or GAAP_ACCOUNT_CATALOG.get(account.account_code, (account.name_ar, ""))[0]


# ==============================================================================
# Async FX & Bilingual US GAAP Reporting Service
# ==============================================================================


class MultiCurrencyFxService:
    """Async FX oracle and bilingual US GAAP financial statement engine."""

    @staticmethod
    async def get_latest_rate_snapshot(
        session: AsyncSession,
        currency: CurrencyCode,
    ) -> FxRateDTO:
        """Fetch latest FX snapshot for any of the 16 supported currencies from DB with env fallback."""
        spec = CURRENCY_SPECS[currency]
        stmt = (
            select(FxRateSnapshot)
            .where(FxRateSnapshot.currency_code == currency)
            .order_by(desc(FxRateSnapshot.effective_at))
            .limit(1)
        )
        snapshot = await session.scalar(stmt)
        if snapshot is not None:
            return FxRateDTO(
                currency_code=currency,
                group=spec.group,
                rate_per_usd=snapshot.rate_per_usd,
                symbol_en=spec.symbol_en,
                symbol_ar=spec.symbol_ar,
                name_en=spec.name_en,
                name_ar=spec.name_ar,
                minor_unit_decimals=spec.minor_unit_decimals,
                source=snapshot.source,
                effective_at=snapshot.effective_at,
            )

        return FxRateDTO(
            currency_code=currency,
            group=spec.group,
            rate_per_usd=get_env_fallback_rate(currency),
            symbol_en=spec.symbol_en,
            symbol_ar=spec.symbol_ar,
            name_en=spec.name_en,
            name_ar=spec.name_ar,
            minor_unit_decimals=spec.minor_unit_decimals,
            source="ENV_FALLBACK",
            effective_at=datetime.now(timezone.utc),
        )

    @staticmethod
    async def get_all_active_rates(session: AsyncSession) -> dict[CurrencyCode, FxRateDTO]:
        """Return active FX rates for all supported Yemen, GCC & Global currencies."""
        rates: dict[CurrencyCode, FxRateDTO] = {}
        for code in CurrencyCode:
            rates[code] = await MultiCurrencyFxService.get_latest_rate_snapshot(session, code)
        return rates

    @staticmethod
    async def publish_fx_rate(
        session: AsyncSession,
        currency: CurrencyCode,
        rate_per_usd: Decimal,
        source: str = "TREASURY_MANUAL_DESK",
    ) -> FxRateDTO:
        """Persist a new timestamped FX rate snapshot (USD always locked to 1.000000)."""
        if rate_per_usd <= 0:
            raise ValueError("rate_per_usd must be greater than zero.")
        effective_rate = (
            Decimal("1.000000")
            if currency == CurrencyCode.USD
            else rate_per_usd.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
        )
        now_utc = datetime.now(timezone.utc)
        clean_source = source.strip() or "TREASURY_MANUAL_DESK"
        spec = CURRENCY_SPECS[currency]

        snapshot = FxRateSnapshot(
            currency_code=currency,
            rate_per_usd=effective_rate,
            source=clean_source,
            effective_at=now_utc,
        )
        session.add(snapshot)
        await session.flush()
        return FxRateDTO(
            currency_code=currency,
            group=spec.group,
            rate_per_usd=snapshot.rate_per_usd,
            symbol_en=spec.symbol_en,
            symbol_ar=spec.symbol_ar,
            name_en=spec.name_en,
            name_ar=spec.name_ar,
            minor_unit_decimals=spec.minor_unit_decimals,
            source=snapshot.source,
            effective_at=snapshot.effective_at,
        )

    @staticmethod
    async def convert_from_usd_cents(
        session: AsyncSession,
        usd_cents: int,
        target_currency: CurrencyCode,
    ) -> CurrencyConversionResult:
        """Convert integer USD cents into target currency using the latest stored FX rate."""
        rate_dto = await MultiCurrencyFxService.get_latest_rate_snapshot(session, target_currency)
        spec = CURRENCY_SPECS[target_currency]
        local_minor = usd_cents_to_local_minor(usd_cents, target_currency, rate_dto.rate_per_usd)
        local_major = Decimal(local_minor) / Decimal(spec.minor_unit_scale)
        return CurrencyConversionResult(
            usd_cents=usd_cents,
            target_currency=target_currency,
            fx_rate_per_usd=rate_dto.rate_per_usd,
            local_minor_units=local_minor,
            local_major_amount=local_major,
            formatted_en=format_currency_from_usd_cents(
                usd_cents, target_currency, rate_dto.rate_per_usd, LocaleCode.EN
            ),
            formatted_ar=format_currency_from_usd_cents(
                usd_cents, target_currency, rate_dto.rate_per_usd, LocaleCode.AR
            ),
        )

    @staticmethod
    async def build_trial_balance(
        session: AsyncSession,
        display_currency: CurrencyCode = CurrencyCode.USD,
        locale: LocaleCode = LocaleCode.EN,
        tenant_id: uuid.UUID | None = None,
        from_date: date | None = None,
        to_date: date | None = None,
    ) -> TrialBalanceReportDTO:
        """Compute live US GAAP Trial Balance with proper outer-join tenant & date-range scoping."""
        rate_dto = await MultiCurrencyFxService.get_latest_rate_snapshot(session, display_currency)

        # Build filtered subquery of posted/reversed lines first so GlAccount outer-join
        # ALWAYS retains zero-balance accounts even when other tenants have lines on them.
        jl_sub = (
            select(
                JournalLine.gl_account_id.label("gl_account_id"),
                func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_debit"),
                func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_credit"),
            )
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]))
        )
        if tenant_id is not None:
            jl_sub = jl_sub.where(JournalLine.tenant_id == tenant_id)
        if from_date is not None:
            jl_sub = jl_sub.where(JournalEntry.entry_date >= from_date)
        if to_date is not None:
            jl_sub = jl_sub.where(JournalEntry.entry_date <= to_date)
        jl_agg = jl_sub.group_by(JournalLine.gl_account_id).subquery()

        stmt: Select[tuple[GlAccount, int, int]] = (
            select(
                GlAccount,
                func.coalesce(jl_agg.c.sum_debit, 0).label("sum_debit"),
                func.coalesce(jl_agg.c.sum_credit, 0).label("sum_credit"),
            )
            .outerjoin(jl_agg, jl_agg.c.gl_account_id == GlAccount.id)
            .order_by(GlAccount.account_code.asc())
        )

        result = await session.execute(stmt)
        rows: list[TrialBalanceRowDTO] = []
        grand_debit_cents = 0
        grand_credit_cents = 0

        for account, sum_debit_raw, sum_credit_raw in result.all():
            sum_debit = int(sum_debit_raw or 0)
            sum_credit = int(sum_credit_raw or 0)
            net_diff = sum_debit - sum_credit
            net_debit = net_diff if net_diff > 0 else 0
            net_credit = -net_diff if net_diff < 0 else 0
            grand_debit_cents += net_debit
            grand_credit_cents += net_credit

            cat_en, cat_ar = ACCOUNT_CATEGORY_LABELS[account.category]
            rows.append(
                TrialBalanceRowDTO(
                    account_code=account.account_code,
                    account_name=get_bilingual_account_name(account, locale),
                    account_name_en=account.name_en,
                    account_name_ar=account.name_ar,
                    category=account.category,
                    category_label=cat_ar if locale == LocaleCode.AR else cat_en,
                    normal_balance=account.normal_balance,
                    total_debit_cents=sum_debit,
                    total_credit_cents=sum_credit,
                    net_debit_cents=net_debit,
                    net_credit_cents=net_credit,
                    display_net_debit=format_currency_from_usd_cents(
                        net_debit, display_currency, rate_dto.rate_per_usd, locale
                    ),
                    display_net_credit=format_currency_from_usd_cents(
                        net_credit, display_currency, rate_dto.rate_per_usd, locale
                    ),
                )
            )

        return TrialBalanceReportDTO(
            generated_at=datetime.now(timezone.utc),
            locale=locale,
            display_currency=display_currency,
            fx_rate_per_usd=rate_dto.rate_per_usd,
            is_balanced=grand_debit_cents == grand_credit_cents,
            total_debit_cents=grand_debit_cents,
            total_credit_cents=grand_credit_cents,
            display_total_debit=format_currency_from_usd_cents(
                grand_debit_cents, display_currency, rate_dto.rate_per_usd, locale
            ),
            display_total_credit=format_currency_from_usd_cents(
                grand_credit_cents, display_currency, rate_dto.rate_per_usd, locale
            ),
            rows=rows,
        )

    @staticmethod
    async def build_income_statement(
        session: AsyncSession,
        display_currency: CurrencyCode = CurrencyCode.USD,
        locale: LocaleCode = LocaleCode.EN,
        tenant_id: uuid.UUID | None = None,
        from_date: date | None = None,
        to_date: date | None = None,
    ) -> IncomeStatementReportDTO:
        """Compute bilingual US GAAP Income Statement (Revenue - Expenses) from posted journals."""
        trial_balance = await MultiCurrencyFxService.build_trial_balance(
            session=session,
            display_currency=display_currency,
            locale=locale,
            tenant_id=tenant_id,
            from_date=from_date,
            to_date=to_date,
        )
        revenue_lines: list[IncomeStatementLineDTO] = []
        expense_lines: list[IncomeStatementLineDTO] = []
        total_revenue_cents = 0
        total_expense_cents = 0

        for row in trial_balance.rows:
            if row.category == AccountCategory.REVENUE:
                amount = row.total_credit_cents - row.total_debit_cents
                total_revenue_cents += amount
                revenue_lines.append(
                    IncomeStatementLineDTO(
                        account_code=row.account_code,
                        account_name=row.account_name,
                        account_name_en=row.account_name_en,
                        account_name_ar=row.account_name_ar,
                        category=row.category,
                        amount_cents=amount,
                        display_amount=format_currency_from_usd_cents(
                            amount, display_currency, trial_balance.fx_rate_per_usd, locale
                        ),
                    )
                )
            elif row.category == AccountCategory.EXPENSE:
                amount = row.total_debit_cents - row.total_credit_cents
                total_expense_cents += amount
                expense_lines.append(
                    IncomeStatementLineDTO(
                        account_code=row.account_code,
                        account_name=row.account_name,
                        account_name_en=row.account_name_en,
                        account_name_ar=row.account_name_ar,
                        category=row.category,
                        amount_cents=amount,
                        display_amount=format_currency_from_usd_cents(
                            amount, display_currency, trial_balance.fx_rate_per_usd, locale
                        ),
                    )
                )

        net_income_cents = total_revenue_cents - total_expense_cents
        return IncomeStatementReportDTO(
            generated_at=trial_balance.generated_at,
            locale=locale,
            display_currency=display_currency,
            fx_rate_per_usd=trial_balance.fx_rate_per_usd,
            total_revenue_cents=total_revenue_cents,
            total_expense_cents=total_expense_cents,
            net_income_cents=net_income_cents,
            display_total_revenue=format_currency_from_usd_cents(
                total_revenue_cents, display_currency, trial_balance.fx_rate_per_usd, locale
            ),
            display_total_expense=format_currency_from_usd_cents(
                total_expense_cents, display_currency, trial_balance.fx_rate_per_usd, locale
            ),
            display_net_income=format_currency_from_usd_cents(
                net_income_cents, display_currency, trial_balance.fx_rate_per_usd, locale
            ),
            revenue_lines=revenue_lines,
            expense_lines=expense_lines,
        )
