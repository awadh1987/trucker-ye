"""Trucker OS (trucker-ye.online) — Wave 3 A5: Tenant-Scoped Driver HRMS & WPS Payroll Router.

Protected by:
- Verified JWT + ABAC guardrails (`enforce_abac_policy`)
- Strict tenant DB isolation (`enforce_tenant_scope` + `get_tenant_async_session`)
- Segregation-of-Duties (`enforce_segregation_of_duties`) on WPS payroll file export
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_abac_policy,
    enforce_segregation_of_duties,
    enforce_tenant_scope,
)
from apps.api_python.driver_hrms_wps_service import (
    DriverHrmsError,
    DriverHrmsWpsService,
    DuplicatePayrollRunError,
    InvalidIbanError,
    WpsComplianceError,
    serialize_driver_contract,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/hrms/drivers", tags=["Wave 3 Driver HRMS & WPS Payroll"])


def _resolve_tenant(actor: VerifiedAccountingActor, requested: uuid.UUID | None) -> uuid.UUID:
    resolved = enforce_tenant_scope(actor, requested)
    if resolved is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit tenant_id is required for driver HRMS/WPS operations.",
        )
    return resolved


class CreateDriverContractRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    driver_user_id: uuid.UUID | None = None
    employee_code: str = Field(..., min_length=2, max_length=48)
    driver_name_en: str = Field(..., min_length=2, max_length=160)
    driver_name_ar: str = Field(default="", max_length=160)
    tenant_scope_type: str = Field(default="CARRIER_FLEET", max_length=32)
    id_type: str = Field(default="IQAMA", max_length=32)
    identity_number: str = Field(..., min_length=5, max_length=32)
    cdl_license_number: str = Field(..., min_length=3, max_length=64)
    cdl_license_type: str = Field(default="HEAVY", max_length=24)
    cdl_expiry_date: date
    medical_card_number: str | None = Field(default=None, max_length=64)
    medical_card_expiry_date: date
    iqama_or_border_expiry_date: date | None = None
    contract_type: str = Field(default="FIXED_TERM", max_length=32)
    contract_start_date: date
    contract_end_date: date | None = None
    iban_number: str = Field(..., min_length=14, max_length=34)
    bank_code: str = Field(..., min_length=2, max_length=32)
    bank_name: str = Field(..., min_length=2, max_length=120)
    currency_code: str = Field(default="SAR", max_length=16)
    base_salary_cents: int = Field(default=0, ge=0)
    housing_allowance_cents: int = Field(default=0, ge=0)
    transport_allowance_cents: int = Field(default=0, ge=0)
    trip_allowance_cents: int = Field(default=0, ge=0)
    fuel_advance_deduction_cents: int = Field(default=0, ge=0)
    other_deduction_cents: int = Field(default=0, ge=0)
    custom_attributes: dict[str, Any] = Field(default_factory=dict)


class ExportWpsPayrollRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    pay_period: str = Field(..., pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    establishment_id: str = Field(..., min_length=2, max_length=48)
    bank_routing_code: str = Field(..., min_length=2, max_length=32)
    export_format: str = Field(default="SIF", pattern="^(SIF|CSV|sif|csv)$")
    tenant_scope_type: str | None = Field(default=None, max_length=32)
    exclude_non_compliant: bool = True
    maker_user_id: uuid.UUID | str | None = None
    maker_email: str | None = None
    single_user_override_enabled: bool = False
    active_finance_users: int = Field(default=2, ge=1)
    override_reason: str = Field(default="", max_length=240)


@router.get("/contracts")
async def list_driver_contracts(
    tenant_id: uuid.UUID | None = Query(default=None),
    tenant_scope_type: str | None = Query(default=None),
    include_inactive: bool = Query(default=False),
    actor: VerifiedAccountingActor = Depends(enforce_abac_policy("PAYROLL_READ")),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant(actor, tenant_id)
    try:
        rows = await DriverHrmsWpsService.list_contracts(
            session,
            tenant_id=resolved_tid,
            tenant_scope_type=tenant_scope_type,
            include_inactive=include_inactive,
        )
    except DriverHrmsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "tenant_id": str(resolved_tid),
        "count": len(rows),
        "contracts": [serialize_driver_contract(r) for r in rows],
    }


@router.post("/contracts", status_code=status.HTTP_201_CREATED)
async def create_driver_contract(
    body: CreateDriverContractRequest,
    actor: VerifiedAccountingActor = Depends(enforce_abac_policy("PAYROLL_WRITE")),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant(actor, body.tenant_id)
    try:
        record = await DriverHrmsWpsService.create_contract(
            session,
            tenant_id=resolved_tid,
            driver_user_id=body.driver_user_id,
            employee_code=body.employee_code,
            driver_name_en=body.driver_name_en,
            driver_name_ar=body.driver_name_ar or body.driver_name_en,
            tenant_scope_type=body.tenant_scope_type,
            id_type=body.id_type,
            identity_number=body.identity_number,
            cdl_license_number=body.cdl_license_number,
            cdl_license_type=body.cdl_license_type,
            cdl_expiry_date=body.cdl_expiry_date,
            medical_card_number=body.medical_card_number,
            medical_card_expiry_date=body.medical_card_expiry_date,
            iqama_or_border_expiry_date=body.iqama_or_border_expiry_date,
            contract_type=body.contract_type,
            contract_start_date=body.contract_start_date,
            contract_end_date=body.contract_end_date,
            iban_number=body.iban_number,
            bank_code=body.bank_code,
            bank_name=body.bank_name,
            currency_code=body.currency_code,
            base_salary_cents=body.base_salary_cents,
            housing_allowance_cents=body.housing_allowance_cents,
            transport_allowance_cents=body.transport_allowance_cents,
            trip_allowance_cents=body.trip_allowance_cents,
            fuel_advance_deduction_cents=body.fuel_advance_deduction_cents,
            other_deduction_cents=body.other_deduction_cents,
            custom_attributes=body.custom_attributes,
            created_by_user_id=actor.user_id,
        )
    except (InvalidIbanError, WpsComplianceError, DriverHrmsError) as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return serialize_driver_contract(record)


@router.get("/compliance-radar")
async def get_driver_compliance_radar(
    tenant_id: uuid.UUID | None = Query(default=None),
    tenant_scope_type: str | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(enforce_abac_policy("PAYROLL_READ")),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant(actor, tenant_id)
    try:
        return await DriverHrmsWpsService.get_compliance_radar(
            session,
            tenant_id=resolved_tid,
            tenant_scope_type=tenant_scope_type,
        )
    except DriverHrmsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/wps/runs", status_code=status.HTTP_201_CREATED)
async def create_wps_payroll_run(
    body: ExportWpsPayrollRequest,
    actor: VerifiedAccountingActor = Depends(enforce_abac_policy("PAYROLL_WRITE")),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    """Maker endpoint: register a persistent PENDING_APPROVAL WPS payroll run prior to checker export."""
    resolved_tid = _resolve_tenant(actor, body.tenant_id)
    try:
        run = await DriverHrmsWpsService.create_payroll_run(
            session,
            tenant_id=resolved_tid,
            pay_period=body.pay_period,
            establishment_id=body.establishment_id,
            bank_routing_code=body.bank_routing_code,
            export_format=body.export_format,
            created_by_user_id=actor.user_id,
        )
        await session.commit()
    except DuplicatePayrollRunError as exc:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {
        "payroll_run_id": str(run.id),
        "tenant_id": str(resolved_tid),
        "pay_period": run.pay_period,
        "establishment_id": run.establishment_id,
        "status": run.status,
        "created_by_user_id": str(run.created_by_user_id),
    }


@router.post("/wps/export")
async def export_wps_payroll_file(
    body: ExportWpsPayrollRequest,
    actor: VerifiedAccountingActor = Depends(enforce_abac_policy("PAYROLL_EXPORT")),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant(actor, body.tenant_id)

    try:
        existing_run, server_maker_ids, db_active_finance_users = (
            await DriverHrmsWpsService.resolve_server_sod_context(
                session,
                tenant_id=resolved_tid,
                pay_period=body.pay_period,
                establishment_id=body.establishment_id,
            )
        )
    except DuplicatePayrollRunError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    # Unconditional server-derived Maker-Checker SoD (never skipped when client omits maker_user_id)
    if existing_run is not None:
        authoritative_maker_id: uuid.UUID | None = existing_run.created_by_user_id
    elif actor.user_id in server_maker_ids:
        authoritative_maker_id = actor.user_id
    elif server_maker_ids:
        authoritative_maker_id = server_maker_ids[0]
    elif body.maker_user_id is not None:
        try:
            authoritative_maker_id = uuid.UUID(str(body.maker_user_id))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid maker_user_id UUID.",
            ) from exc
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maker-Checker SoD requires a server-recorded payroll run or distinct maker.",
        )

    sod_result = enforce_segregation_of_duties(
        actor,
        action="WPS_PAYROLL_EXPORT",
        entity_type="WPS_BATCH",
        entity_id=f"{resolved_tid}:{body.pay_period}:{body.establishment_id}",
        maker_user_id=authoritative_maker_id,
        maker_email=body.maker_email,
        single_user_override_enabled=body.single_user_override_enabled,
        active_finance_users=db_active_finance_users,
        override_reason=body.override_reason,
    )

    try:
        batch = await DriverHrmsWpsService.export_wps_batch(
            session,
            tenant_id=resolved_tid,
            pay_period=body.pay_period,
            establishment_id=body.establishment_id,
            bank_routing_code=body.bank_routing_code,
            export_format=body.export_format,
            tenant_scope_type=body.tenant_scope_type,
            exclude_non_compliant=body.exclude_non_compliant,
        )
    except (InvalidIbanError, WpsComplianceError, DriverHrmsError) as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    run, file_sha = await DriverHrmsWpsService.record_exported_payroll_run(
        session,
        existing_run=existing_run,
        tenant_id=resolved_tid,
        pay_period=body.pay_period,
        establishment_id=body.establishment_id,
        bank_routing_code=body.bank_routing_code,
        export_format=body.export_format,
        batch=batch,
        maker_user_id=authoritative_maker_id,
        checker_user_id=actor.user_id,
        checker_role=actor.role,
        override_used=bool(sod_result.get("override_used")),
        override_reason=body.override_reason,
    )

    batch["tenant_id"] = str(resolved_tid)
    batch["payroll_run_id"] = str(run.id)
    batch["file_sha256"] = file_sha
    batch["sod"] = sod_result
    return batch
