"""Trucker OS (trucker-ye.online) — Wave 3 A5: Driver HRMS & Regional WPS Payroll Compliance Service.

Ported from OxenGL's HR domain with logistics-specific extensions:
- Contract, CDL heavy license, medical fitness card, and Iqama/border-permit expiry compliance radar
- ISO 13616 mod-97 regional IBAN validation (SA, AE, QA, KW, BH, OM, plus Yemen YE accounts)
- Tenant-scoped WPS (Wage Protection System) SIF & CSV bank payroll export with trip allowances,
  fuel-advance deductions (40% cap alert), and 0% WPS processing fee exemption for UN_NGO_HUMANITARIAN
"""

from __future__ import annotations

import csv
import hashlib
import io
import re
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import (
    AccountingAuditLog,
    DriverContractWps,
    User,
    UserRole,
    WpsPayrollRun,
)

ALLOWED_HRMS_TENANT_SCOPES = frozenset(
    {"CARRIER_FLEET", "FREIGHT_FORWARDER_3PL", "UN_NGO_HUMANITARIAN"}
)
ALLOWED_CDL_TYPES = frozenset({"HEAVY", "HAZMAT", "PUBLIC", "PRIVATE"})
ALLOWED_CONTRACT_TYPES = frozenset(
    {"FIXED_TERM", "INDEFINITE", "TRIP_BASED", "HUMANITARIAN_DISPATCH"}
)
ALLOWED_WPS_FORMATS = frozenset({"SIF", "CSV"})

EXPIRY_WARNING_DAYS = 30
MAX_FUEL_ADVANCE_DEDUCTION_PCT = Decimal("40.00")
STANDARD_WPS_PROCESSING_FEE_CENTS = 150

_GCC_IBAN_LENGTHS: dict[str, int] = {
    "SA": 24,
    "AE": 23,
    "QA": 29,
    "KW": 30,
    "BH": 22,
    "OM": 23,
}


class DriverHrmsError(ValueError):
    """Base error for driver HRMS and WPS payroll operations."""


class WpsComplianceError(DriverHrmsError):
    """Raised when a driver or payroll batch fails WPS compliance rules."""


class InvalidIbanError(WpsComplianceError):
    """Raised when a bank IBAN fails regional format or ISO 13616 mod-97 checksum validation."""


class DuplicatePayrollRunError(DriverHrmsError):
    """Raised when a WPS payroll run for (tenant, pay_period, establishment_id) already exists/was exported."""


_WPS_FINANCE_ROLES: tuple[UserRole, ...] = (
    UserRole.SUPER_ADMIN,
    UserRole.CARRIER_ADMIN,
    UserRole.SHIPPER_ADMIN,
    UserRole.ACCOUNTANT,
)


def _iso13616_mod97_valid(iban: str) -> bool:
    rearranged = iban[4:] + iban[:4]
    expanded = "".join(str(ord(ch) - ord("A") + 10) if ch.isalpha() else ch for ch in rearranged)
    remainder = 0
    for ch in expanded:
        if not ch.isdigit():
            return False
        remainder = (remainder * 10 + int(ch)) % 97
    return remainder == 1


def normalize_and_validate_regional_iban(raw: str | None) -> str:
    """Validate Saudi/GCC IBANs via ISO 13616 mod-97, plus Yemen YE bank routing codes."""
    if raw is None or not str(raw).strip():
        raise InvalidIbanError("IBAN is required for WPS payroll compliance.")
    normalized = re.sub(r"[\s]+", "", str(raw)).upper()

    prefix = normalized[:2]
    if prefix in _GCC_IBAN_LENGTHS:
        expected_len = _GCC_IBAN_LENGTHS[prefix]
        if len(normalized) != expected_len:
            raise InvalidIbanError(
                f"{prefix} IBAN must be exactly {expected_len} characters (got {len(normalized)})."
            )
        if not re.fullmatch(r"[A-Z]{2}[0-9]{2}[A-Z0-9]+", normalized):
            raise InvalidIbanError(f"{prefix} IBAN contains invalid characters.")
        if prefix == "SA" and not re.fullmatch(r"SA[0-9]{22}", normalized):
            raise InvalidIbanError("Saudi IBAN must be SA followed by exactly 22 digits.")
        if not _iso13616_mod97_valid(normalized):
            raise InvalidIbanError(f"{prefix} IBAN failed ISO 13616 mod-97 checksum verification.")
        return normalized

    if prefix == "YE":
        if normalized.startswith("YE-BANK-") and len(normalized) >= 14:
            return normalized
        if re.fullmatch(r"YE[A-Z0-9]{18,28}", normalized):
            return normalized
        raise InvalidIbanError(
            "Yemen bank account must be YE followed by 18-28 alphanumeric characters or YE-BANK-* format."
        )

    raise InvalidIbanError(
        f"Unsupported IBAN country prefix '{prefix}'. Expected SA, AE, QA, KW, BH, OM, or YE."
    )


def _doc_status(expiry: date | None, ref_date: date) -> tuple[str, int | None]:
    if expiry is None:
        return "NOT_APPLICABLE", None
    delta = (expiry - ref_date).days
    if delta < 0:
        return "EXPIRED", delta
    if delta <= EXPIRY_WARNING_DAYS:
        return "EXPIRING_SOON", delta
    return "COMPLIANT", delta


def evaluate_driver_compliance(
    contract: DriverContractWps,
    *,
    as_of: date | None = None,
) -> dict[str, Any]:
    """Compute CDL, medical-card, Iqama/border, and contract expiry compliance status."""
    ref = as_of or date.today()
    cdl_status, cdl_days = _doc_status(contract.cdl_expiry_date, ref)
    med_status, med_days = _doc_status(contract.medical_card_expiry_date, ref)
    iqama_status, iqama_days = _doc_status(contract.iqama_or_border_expiry_date, ref)
    contract_status, contract_days = _doc_status(contract.contract_end_date, ref)

    score = 100
    for st in (cdl_status, med_status, iqama_status, contract_status):
        if st == "EXPIRED":
            score -= 40
        elif st == "EXPIRING_SOON":
            score -= 15
    score = max(0, min(100, score))

    blocking_reasons: list[str] = []
    if not contract.is_active:
        blocking_reasons.append("DRIVER_INACTIVE")
    if cdl_status == "EXPIRED":
        blocking_reasons.append("CDL_EXPIRED")
    if med_status == "EXPIRED":
        blocking_reasons.append("MEDICAL_CARD_EXPIRED")
    if iqama_status == "EXPIRED":
        blocking_reasons.append("IQAMA_OR_BORDER_EXPIRED")

    dispatch_eligible = len(blocking_reasons) == 0
    if not dispatch_eligible:
        overall_status = "EXPIRED"
    elif "EXPIRING_SOON" in (cdl_status, med_status, iqama_status, contract_status):
        overall_status = "EXPIRING_SOON"
    else:
        overall_status = "COMPLIANT"

    return {
        "as_of": ref.isoformat(),
        "overall_status": overall_status,
        "dispatch_eligible": dispatch_eligible,
        "compliance_score_pct": score,
        "blocking_reasons": blocking_reasons,
        "cdl": {"status": cdl_status, "days_remaining": cdl_days, "expiry_date": contract.cdl_expiry_date.isoformat()},
        "medical_card": {
            "status": med_status,
            "days_remaining": med_days,
            "expiry_date": contract.medical_card_expiry_date.isoformat(),
        },
        "iqama_or_border": {
            "status": iqama_status,
            "days_remaining": iqama_days,
            "expiry_date": contract.iqama_or_border_expiry_date.isoformat()
            if contract.iqama_or_border_expiry_date
            else None,
        },
        "contract_term": {
            "status": contract_status,
            "days_remaining": contract_days,
            "end_date": contract.contract_end_date.isoformat() if contract.contract_end_date else None,
        },
    }


def compute_driver_wps_pay(contract: DriverContractWps) -> dict[str, Any]:
    """Compute exact integer-cents driver WPS earnings, fuel-advance deductions & NGO fee exemption."""
    base = int(contract.base_salary_cents or 0)
    housing = int(contract.housing_allowance_cents or 0)
    transport = int(contract.transport_allowance_cents or 0)
    trip = int(contract.trip_allowance_cents or 0)
    fuel_ded = int(contract.fuel_advance_deduction_cents or 0)
    other_ded = int(contract.other_deduction_cents or 0)

    fixed_salary_cents = base
    variable_allowances_cents = housing + transport + trip
    gross_cents = fixed_salary_cents + variable_allowances_cents
    total_deductions_cents = fuel_ded + other_ded
    net_pay_cents = gross_cents - total_deductions_cents

    fuel_advance_cap_exceeded = bool(
        gross_cents > 0 and (fuel_ded * 100) > (gross_cents * int(MAX_FUEL_ADVANCE_DEDUCTION_PCT))
    )
    is_humanitarian_exempt = contract.tenant_scope_type == "UN_NGO_HUMANITARIAN"
    wps_fee_cents = 0 if is_humanitarian_exempt else STANDARD_WPS_PROCESSING_FEE_CENTS

    return {
        "currency_code": contract.currency_code,
        "base_salary_cents": base,
        "housing_allowance_cents": housing,
        "transport_allowance_cents": transport,
        "trip_allowance_cents": trip,
        "variable_allowances_cents": variable_allowances_cents,
        "gross_cents": gross_cents,
        "fuel_advance_deduction_cents": fuel_ded,
        "other_deduction_cents": other_ded,
        "total_deductions_cents": total_deductions_cents,
        "net_pay_cents": net_pay_cents,
        "fuel_advance_cap_exceeded": fuel_advance_cap_exceeded,
        "is_humanitarian_fee_exempt": is_humanitarian_exempt,
        "wps_processing_fee_cents": wps_fee_cents,
    }


def _safe_csv_cell(raw: Any) -> str:
    """Neutralize Excel/Calc formula injection (CWE-1236) on exported text cells."""
    s = str(raw if raw is not None else "")
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{s}"
    return s


def _fmt_cents(cents: int) -> str:
    return f"{Decimal(cents) / Decimal(100):.2f}"


def generate_wps_payroll_file(
    contracts: list[DriverContractWps],
    *,
    pay_period: str,
    establishment_id: str,
    bank_routing_code: str,
    export_format: str = "SIF",
    exclude_non_compliant: bool = True,
    as_of: date | None = None,
) -> dict[str, Any]:
    """Generate a regional WPS bank SIF or CSV payroll file with SHA-256 digest."""
    period = (pay_period or "").strip()
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", period):
        raise WpsComplianceError("pay_period must follow YYYY-MM format (e.g., 2026-12).")
    est_id = (establishment_id or "").strip()
    routing = (bank_routing_code or "").strip().upper()
    if not est_id or not routing:
        raise WpsComplianceError("establishment_id and bank_routing_code are required.")
    fmt = (export_format or "SIF").strip().upper()
    if fmt not in ALLOWED_WPS_FORMATS:
        raise WpsComplianceError(f"Unsupported WPS export format '{fmt}'. Expected SIF or CSV.")

    ref_date = as_of or date.today()
    year_i, month_i = int(period[:4]), int(period[5:7])
    period_start = date(year_i, month_i, 1)
    if month_i == 12:
        period_end = date(year_i, 12, 31)
    else:
        period_end = date.fromordinal(date(year_i, month_i + 1, 1).toordinal() - 1)
    days_in_period = (period_end - period_start).days + 1

    included_rows: list[tuple[DriverContractWps, dict[str, Any], dict[str, Any], str]] = []
    excluded_drivers: list[dict[str, Any]] = []

    for c in contracts:
        comp = evaluate_driver_compliance(c, as_of=ref_date)
        pay = compute_driver_wps_pay(c)
        reasons: list[str] = []
        valid_iban = ""
        try:
            valid_iban = normalize_and_validate_regional_iban(c.iban_number)
        except InvalidIbanError as exc:
            reasons.append(f"INVALID_IBAN: {exc}")

        if not c.is_active:
            reasons.append("INACTIVE_DRIVER")
        if exclude_non_compliant and not comp["dispatch_eligible"]:
            reasons.extend(comp["blocking_reasons"])
        if pay["net_pay_cents"] <= 0:
            reasons.append("NON_POSITIVE_NET_PAY")

        if reasons:
            excluded_drivers.append(
                {
                    "employee_code": c.employee_code,
                    "driver_name_en": c.driver_name_en,
                    "reasons": sorted(set(reasons)),
                }
            )
            continue

        included_rows.append((c, comp, pay, valid_iban))

    total_gross = sum(p["gross_cents"] for _, _, p, _ in included_rows)
    total_deductions = sum(p["total_deductions_cents"] for _, _, p, _ in included_rows)
    total_net = sum(p["net_pay_cents"] for _, _, p, _ in included_rows)
    total_fee = sum(p["wps_processing_fee_cents"] for _, _, p, _ in included_rows)
    distinct_currencies = {str(c.currency_code or "").upper() for c, _, _, _ in included_rows if c.currency_code}
    if len(distinct_currencies) > 1:
        raise ValueError(
            f"WPS export cannot sum mixed currencies in a single batch: {sorted(distinct_currencies)}."
        )
    primary_currency = included_rows[0][0].currency_code if included_rows else "SAR"

    if fmt == "SIF":
        lines: list[str] = []
        for c, _comp, pay, valid_iban in included_rows:
            lines.append(
                ",".join(
                    [
                        "EDR",
                        c.employee_code,
                        c.identity_number,
                        c.bank_code.upper(),
                        valid_iban,
                        period_start.isoformat(),
                        period_end.isoformat(),
                        str(days_in_period),
                        _fmt_cents(pay["base_salary_cents"]),
                        _fmt_cents(pay["variable_allowances_cents"]),
                        _fmt_cents(pay["total_deductions_cents"]),
                        _fmt_cents(pay["net_pay_cents"]),
                        c.currency_code,
                    ]
                )
            )
        lines.append(
            ",".join(
                [
                    "SCR",
                    est_id,
                    routing,
                    datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                    period,
                    str(len(included_rows)),
                    _fmt_cents(total_net),
                    primary_currency,
                ]
            )
        )
        content = "\n".join(lines) + "\n"
        ext = "sif"
    else:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "employee_code",
                "driver_name_en",
                "driver_name_ar",
                "tenant_scope_type",
                "identity_number",
                "iban_number",
                "bank_code",
                "currency",
                "base_salary",
                "housing_allowance",
                "transport_allowance",
                "trip_allowance",
                "fuel_advance_deduction",
                "other_deduction",
                "net_pay",
                "compliance_status",
            ]
        )
        for c, comp, pay, valid_iban in included_rows:
            writer.writerow(
                [
                    _safe_csv_cell(c.employee_code),
                    _safe_csv_cell(c.driver_name_en),
                    _safe_csv_cell(c.driver_name_ar),
                    _safe_csv_cell(c.tenant_scope_type),
                    _safe_csv_cell(c.identity_number),
                    _safe_csv_cell(valid_iban),
                    _safe_csv_cell(c.bank_code.upper()),
                    _safe_csv_cell(c.currency_code),
                    _fmt_cents(pay["base_salary_cents"]),
                    _fmt_cents(pay["housing_allowance_cents"]),
                    _fmt_cents(pay["transport_allowance_cents"]),
                    _fmt_cents(pay["trip_allowance_cents"]),
                    _fmt_cents(pay["fuel_advance_deduction_cents"]),
                    _fmt_cents(pay["other_deduction_cents"]),
                    _fmt_cents(pay["net_pay_cents"]),
                    _safe_csv_cell(comp["overall_status"]),
                ]
            )
        content = buf.getvalue()
        ext = "csv"

    file_sha256 = hashlib.sha256(content.encode("utf-8")).hexdigest()
    safe_est = re.sub(r"[^A-Za-z0-9_-]+", "", est_id)[:24] or "EST"
    file_name = f"WPS_{safe_est}_{period.replace('-', '')}.{ext}"

    return {
        "file_name": file_name,
        "format": fmt,
        "pay_period": period,
        "establishment_id": est_id,
        "bank_routing_code": routing,
        "currency_code": primary_currency,
        "included_count": len(included_rows),
        "excluded_count": len(excluded_drivers),
        "excluded_drivers": excluded_drivers,
        "total_gross_cents": total_gross,
        "total_deductions_cents": total_deductions,
        "total_net_cents": total_net,
        "total_wps_fee_cents": total_fee,
        "file_sha256": file_sha256,
        "content": content,
    }


def serialize_driver_contract(
    contract: DriverContractWps,
    *,
    as_of: date | None = None,
) -> dict[str, Any]:
    return {
        "id": str(contract.id),
        "tenant_id": str(contract.tenant_id),
        "driver_user_id": str(contract.driver_user_id) if contract.driver_user_id else None,
        "employee_code": contract.employee_code,
        "driver_name_en": contract.driver_name_en,
        "driver_name_ar": contract.driver_name_ar,
        "tenant_scope_type": contract.tenant_scope_type,
        "id_type": contract.id_type,
        "identity_number": contract.identity_number,
        "cdl_license_number": contract.cdl_license_number,
        "cdl_license_type": contract.cdl_license_type,
        "cdl_expiry_date": contract.cdl_expiry_date.isoformat(),
        "medical_card_number": contract.medical_card_number,
        "medical_card_expiry_date": contract.medical_card_expiry_date.isoformat(),
        "iqama_or_border_expiry_date": (
            contract.iqama_or_border_expiry_date.isoformat()
            if contract.iqama_or_border_expiry_date
            else None
        ),
        "contract_type": contract.contract_type,
        "contract_start_date": contract.contract_start_date.isoformat(),
        "contract_end_date": (
            contract.contract_end_date.isoformat() if contract.contract_end_date else None
        ),
        "iban_number": contract.iban_number,
        "bank_code": contract.bank_code,
        "bank_name": contract.bank_name,
        "currency_code": contract.currency_code,
        "is_active": bool(contract.is_active),
        "custom_attributes": contract.custom_attributes or {},
        "compliance": evaluate_driver_compliance(contract, as_of=as_of),
        "wps_pay": compute_driver_wps_pay(contract),
    }


class DriverHrmsWpsService:
    """Async DB service for tenant-isolated driver HRMS contracts and WPS exports."""

    @staticmethod
    async def create_contract(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        employee_code: str,
        driver_name_en: str,
        driver_name_ar: str,
        tenant_scope_type: str = "CARRIER_FLEET",
        id_type: str = "IQAMA",
        identity_number: str,
        cdl_license_number: str,
        cdl_license_type: str = "HEAVY",
        cdl_expiry_date: date,
        medical_card_number: str | None = None,
        medical_card_expiry_date: date,
        iqama_or_border_expiry_date: date | None = None,
        contract_type: str = "FIXED_TERM",
        contract_start_date: date,
        contract_end_date: date | None = None,
        iban_number: str,
        bank_code: str,
        bank_name: str,
        currency_code: str = "SAR",
        base_salary_cents: int = 0,
        housing_allowance_cents: int = 0,
        transport_allowance_cents: int = 0,
        trip_allowance_cents: int = 0,
        fuel_advance_deduction_cents: int = 0,
        other_deduction_cents: int = 0,
        driver_user_id: uuid.UUID | None = None,
        custom_attributes: dict[str, Any] | None = None,
        created_by_user_id: uuid.UUID | None = None,
    ) -> DriverContractWps:
        scope_norm = (tenant_scope_type or "").strip().upper()
        if scope_norm not in ALLOWED_HRMS_TENANT_SCOPES:
            raise DriverHrmsError(
                f"Invalid tenant_scope_type '{scope_norm}'. Allowed: {sorted(ALLOWED_HRMS_TENANT_SCOPES)}."
            )
        cdl_norm = (cdl_license_type or "HEAVY").strip().upper()
        if cdl_norm not in ALLOWED_CDL_TYPES:
            raise DriverHrmsError(f"Invalid cdl_license_type '{cdl_norm}'.")
        ctype_norm = (contract_type or "FIXED_TERM").strip().upper()
        if ctype_norm not in ALLOWED_CONTRACT_TYPES:
            raise DriverHrmsError(f"Invalid contract_type '{ctype_norm}'.")

        valid_iban = normalize_and_validate_regional_iban(iban_number)
        emp_code = employee_code.strip().upper()
        if not emp_code:
            raise DriverHrmsError("employee_code is required.")

        existing = await session.scalar(
            select(DriverContractWps).where(
                DriverContractWps.tenant_id == tenant_id,
                DriverContractWps.employee_code == emp_code,
            )
        )
        if existing is not None:
            raise DriverHrmsError(
                f"Driver employee_code '{emp_code}' already exists for this tenant."
            )

        for label, amt in (
            ("base_salary_cents", base_salary_cents),
            ("housing_allowance_cents", housing_allowance_cents),
            ("transport_allowance_cents", transport_allowance_cents),
            ("trip_allowance_cents", trip_allowance_cents),
            ("fuel_advance_deduction_cents", fuel_advance_deduction_cents),
            ("other_deduction_cents", other_deduction_cents),
        ):
            if amt < 0:
                raise DriverHrmsError(f"{label} cannot be negative.")

        record = DriverContractWps(
            tenant_id=tenant_id,
            driver_user_id=driver_user_id,
            employee_code=emp_code,
            driver_name_en=driver_name_en.strip(),
            driver_name_ar=(driver_name_ar or driver_name_en).strip(),
            tenant_scope_type=scope_norm,
            id_type=(id_type or "IQAMA").strip().upper(),
            identity_number=identity_number.strip(),
            cdl_license_number=cdl_license_number.strip().upper(),
            cdl_license_type=cdl_norm,
            cdl_expiry_date=cdl_expiry_date,
            medical_card_number=medical_card_number.strip() if medical_card_number else None,
            medical_card_expiry_date=medical_card_expiry_date,
            iqama_or_border_expiry_date=iqama_or_border_expiry_date,
            contract_type=ctype_norm,
            contract_start_date=contract_start_date,
            contract_end_date=contract_end_date,
            iban_number=valid_iban,
            bank_code=bank_code.strip().upper(),
            bank_name=bank_name.strip(),
            currency_code=(currency_code or "SAR").strip().upper(),
            base_salary_cents=base_salary_cents,
            housing_allowance_cents=housing_allowance_cents,
            transport_allowance_cents=transport_allowance_cents,
            trip_allowance_cents=trip_allowance_cents,
            fuel_advance_deduction_cents=fuel_advance_deduction_cents,
            other_deduction_cents=other_deduction_cents,
            is_active=True,
            custom_attributes=custom_attributes or {},
            created_by_user_id=created_by_user_id,
        )
        session.add(record)
        await session.commit()
        await session.refresh(record)
        return record

    @staticmethod
    async def list_contracts(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        tenant_scope_type: str | None = None,
        include_inactive: bool = False,
    ) -> list[DriverContractWps]:
        stmt = select(DriverContractWps).where(DriverContractWps.tenant_id == tenant_id)
        if tenant_scope_type:
            scope_norm = tenant_scope_type.strip().upper()
            if scope_norm not in ALLOWED_HRMS_TENANT_SCOPES:
                raise DriverHrmsError(f"Invalid tenant_scope_type '{scope_norm}'.")
            stmt = stmt.where(DriverContractWps.tenant_scope_type == scope_norm)
        if not include_inactive:
            stmt = stmt.where(DriverContractWps.is_active.is_(True))
        stmt = stmt.order_by(DriverContractWps.employee_code.asc())
        return list((await session.scalars(stmt)).all())

    @staticmethod
    async def get_compliance_radar(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        tenant_scope_type: str | None = None,
        as_of: date | None = None,
    ) -> dict[str, Any]:
        contracts = await DriverHrmsWpsService.list_contracts(
            session,
            tenant_id=tenant_id,
            tenant_scope_type=tenant_scope_type,
            include_inactive=False,
        )
        ref = as_of or date.today()
        compliant = expiring = expired = eligible = 0
        total_net_cents = 0
        total_score = 0
        alerts: list[dict[str, Any]] = []

        for c in contracts:
            comp = evaluate_driver_compliance(c, as_of=ref)
            pay = compute_driver_wps_pay(c)
            total_net_cents += max(0, pay["net_pay_cents"])
            total_score += comp["compliance_score_pct"]
            if comp["dispatch_eligible"]:
                eligible += 1
            if comp["overall_status"] == "COMPLIANT":
                compliant += 1
            elif comp["overall_status"] == "EXPIRING_SOON":
                expiring += 1
                alerts.append(
                    {
                        "employee_code": c.employee_code,
                        "driver_name_en": c.driver_name_en,
                        "status": "EXPIRING_SOON",
                        "cdl_days": comp["cdl"]["days_remaining"],
                        "medical_days": comp["medical_card"]["days_remaining"],
                    }
                )
            else:
                expired += 1
                alerts.append(
                    {
                        "employee_code": c.employee_code,
                        "driver_name_en": c.driver_name_en,
                        "status": "EXPIRED",
                        "blocking_reasons": comp["blocking_reasons"],
                    }
                )

        avg_score = round(total_score / len(contracts), 1) if contracts else 100.0
        return {
            "tenant_id": str(tenant_id),
            "as_of": ref.isoformat(),
            "total_active_drivers": len(contracts),
            "dispatch_eligible_count": eligible,
            "compliant_count": compliant,
            "expiring_soon_count": expiring,
            "expired_count": expired,
            "overall_compliance_score_pct": avg_score,
            "projected_monthly_net_wps_cents": total_net_cents,
            "alerts": alerts,
        }

    @staticmethod
    async def create_payroll_run(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        pay_period: str,
        establishment_id: str,
        bank_routing_code: str,
        export_format: str,
        created_by_user_id: uuid.UUID,
    ) -> WpsPayrollRun:
        est = establishment_id.strip()
        existing = await session.scalar(
            select(WpsPayrollRun).where(
                WpsPayrollRun.tenant_id == tenant_id,
                WpsPayrollRun.pay_period == pay_period,
                WpsPayrollRun.establishment_id == est,
            )
        )
        if existing is not None:
            raise DuplicatePayrollRunError(
                f"WPS payroll run already exists for {pay_period} / {est} (status: {existing.status})."
            )
        run = WpsPayrollRun(
            tenant_id=tenant_id,
            pay_period=pay_period,
            establishment_id=est,
            bank_routing_code=bank_routing_code.strip().upper(),
            export_format=export_format.strip().upper(),
            status="PENDING_APPROVAL",
            created_by_user_id=created_by_user_id,
        )
        session.add(run)
        await session.flush()
        return run

    @staticmethod
    async def resolve_server_sod_context(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        pay_period: str,
        establishment_id: str,
    ) -> tuple[WpsPayrollRun | None, list[uuid.UUID], int]:
        """Derive authoritative maker ID(s) and active finance user count from PostgreSQL."""
        est = establishment_id.strip()
        existing_run = await session.scalar(
            select(WpsPayrollRun).where(
                WpsPayrollRun.tenant_id == tenant_id,
                WpsPayrollRun.pay_period == pay_period,
                WpsPayrollRun.establishment_id == est,
            )
        )
        if existing_run is not None and existing_run.status == "EXPORTED":
            raise DuplicatePayrollRunError(
                f"WPS payroll run for {pay_period} / {est} was already exported (duplicate blocked)."
            )

        maker_ids: list[uuid.UUID] = []
        if existing_run is not None:
            maker_ids.append(existing_run.created_by_user_id)
        else:
            contract_makers = (
                await session.scalars(
                    select(DriverContractWps.created_by_user_id).where(
                        DriverContractWps.tenant_id == tenant_id,
                        DriverContractWps.is_active.is_(True),
                        DriverContractWps.created_by_user_id.is_not(None),
                    )
                )
            ).all()
            seen: set[uuid.UUID] = set()
            for uid in contract_makers:
                if uid is not None and uid not in seen:
                    seen.add(uid)
                    maker_ids.append(uid)

        db_count = int(
            (
                await session.scalar(
                    select(func.count(User.id)).where(
                        User.tenant_id == tenant_id,
                        User.is_active.is_(True),
                        User.role.in_(_WPS_FINANCE_ROLES),
                    )
                )
            )
            or 0
        )
        # Fail safe: if tenant has no user rows in an isolated fixture, never allow self-override
        active_finance_users = db_count if db_count > 0 else 2
        return existing_run, maker_ids, active_finance_users

    @staticmethod
    async def record_exported_payroll_run(
        session: AsyncSession,
        *,
        existing_run: WpsPayrollRun | None,
        tenant_id: uuid.UUID,
        pay_period: str,
        establishment_id: str,
        bank_routing_code: str,
        export_format: str,
        batch: dict[str, Any],
        maker_user_id: uuid.UUID,
        checker_user_id: uuid.UUID,
        checker_role: str,
        override_used: bool,
        override_reason: str = "",
    ) -> tuple[WpsPayrollRun, str]:
        now = datetime.now(timezone.utc)
        raw_content = str(batch.get("file_content") or batch.get("content") or "")
        file_sha = hashlib.sha256(raw_content.encode("utf-8")).hexdigest()
        included_count = int(batch.get("included_count") or 0)
        total_net_cents = int(batch.get("total_net_cents") or 0)
        est = establishment_id.strip()

        if existing_run is None:
            run = WpsPayrollRun(
                tenant_id=tenant_id,
                pay_period=pay_period,
                establishment_id=est,
                bank_routing_code=bank_routing_code.strip().upper(),
                export_format=export_format.strip().upper(),
                status="EXPORTED",
                included_count=included_count,
                total_net_cents=total_net_cents,
                file_sha256=file_sha,
                created_by_user_id=maker_user_id,
                approved_by_user_id=checker_user_id,
                exported_by_user_id=checker_user_id,
                override_used=override_used,
                override_reason=(override_reason.strip()[:240] or None) if override_used else None,
                approved_at=now,
                exported_at=now,
            )
            session.add(run)
        else:
            run = existing_run
            run.status = "EXPORTED"
            run.included_count = included_count
            run.total_net_cents = total_net_cents
            run.file_sha256 = file_sha
            run.approved_by_user_id = checker_user_id
            run.exported_by_user_id = checker_user_id
            run.override_used = override_used
            run.override_reason = (override_reason.strip()[:240] or None) if override_used else None
            run.approved_at = now
            run.exported_at = now

        await session.flush()
        session.add(
            AccountingAuditLog(
                tenant_id=tenant_id,
                actor_user_id=checker_user_id,
                actor_role=checker_role,
                action="WPS_PAYROLL_EXPORTED",
                entity_type="WPS_PAYROLL_RUN",
                entity_id=str(run.id),
                after_json={
                    "pay_period": pay_period,
                    "establishment_id": est,
                    "included_count": included_count,
                    "total_net_cents": total_net_cents,
                    "file_sha256": file_sha,
                    "override_used": override_used,
                },
            )
        )
        await session.commit()
        return run, file_sha

    @staticmethod
    async def export_wps_batch(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        pay_period: str,
        establishment_id: str,
        bank_routing_code: str,
        export_format: str = "SIF",
        tenant_scope_type: str | None = None,
        exclude_non_compliant: bool = True,
        as_of: date | None = None,
    ) -> dict[str, Any]:
        contracts = await DriverHrmsWpsService.list_contracts(
            session,
            tenant_id=tenant_id,
            tenant_scope_type=tenant_scope_type,
            include_inactive=False,
        )
        return generate_wps_payroll_file(
            contracts,
            pay_period=pay_period,
            establishment_id=establishment_id,
            bank_routing_code=bank_routing_code,
            export_format=export_format,
            exclude_non_compliant=exclude_non_compliant,
            as_of=as_of,
        )
