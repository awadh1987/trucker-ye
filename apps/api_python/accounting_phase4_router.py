"""Trucker OS (trucker-ye.online) — Phase 4 Accounting FastAPI Router.

Exposes strictly authenticated, tenant-scoped endpoints for:
- Corridor/Truck/Shipment/Tender Cost & Profit Centers + Overhead Allocations (`/api/v2/accounting/cost-centers/*`)
- Annual & Cost-Center Budgets, Variance Alerts & Rolling Forecasts (`/api/v2/accounting/budgets/*`)
- Fleet Fixed Assets Register, IAS 16 Depreciation, Transfers, Disposals & IAS 36 Impairment (`/api/v2/accounting/assets/*`)
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import FixedAsset

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    require_accounting_poster,
    require_accounting_reader,
    require_treasury_admin,
)
from apps.api_python.accounting_service import PeriodClosedError
from apps.api_python.budget_forecast_service import BudgetForecastService
from apps.api_python.cost_accounting_service import CostAccountingService
from apps.api_python.fixed_assets_service import FixedAssetsService
from apps.api_python.journal_approval_service import SeparationOfDutiesError
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/accounting", tags=["Phase 4 Accounting: Costing, Budgets & Fixed Assets"])


# ==============================================================================
# Pydantic Request Schemas
# ==============================================================================


class CreateCostCenterRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name_en: str = Field(..., min_length=2, max_length=160)
    name_ar: str = Field(..., min_length=2, max_length=160)
    center_type: str = Field(default="CORRIDOR", max_length=24)
    is_profit_center: bool = True
    parent_id: uuid.UUID | None = None
    corridor_code: str | None = Field(default=None, max_length=32)
    linked_truck_id: uuid.UUID | None = None
    linked_warehouse_id: uuid.UUID | None = None


class AllocationTargetInput(BaseModel):
    target_cost_center_id: uuid.UUID
    weight_bps: int = Field(..., ge=0, le=10000)


class CreateAllocationRuleRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name_en: str = Field(..., min_length=2, max_length=160)
    name_ar: str = Field(..., min_length=2, max_length=160)
    source_cost_center_id: uuid.UUID
    expense_account_code: str = Field(default="6100", min_length=4, max_length=16)
    allocation_basis: str = Field(default="FIXED_PERCENT", max_length=24)
    targets: list[AllocationTargetInput] = Field(..., min_length=1)


class RunAllocationRequest(BaseModel):
    rule_id: uuid.UUID
    period_name: str = Field(..., min_length=4, max_length=24)
    from_date: date
    to_date: date


class BudgetLineSpecRequest(BaseModel):
    account_code: str = Field(..., min_length=4, max_length=16)
    annual_total_cents: int | None = Field(default=None, ge=0)
    period_number: int | None = Field(default=None, ge=1, le=12)
    budget_cents: int | None = Field(default=None, ge=0)
    forecast_cents: int | None = Field(default=None, ge=0)
    alert_threshold_pct: int = Field(default=85, ge=1, le=200)
    hard_block_over_budget: bool = False


class CreateBudgetRequest(BaseModel):
    fiscal_year_id: uuid.UUID
    name: str = Field(..., min_length=3, max_length=160)
    cost_center_id: uuid.UUID | None = None
    version: int = Field(default=1, ge=1)
    lines: list[BudgetLineSpecRequest] = Field(..., min_length=1)


class ForecastOverrideInput(BaseModel):
    account_code: str = Field(..., min_length=4, max_length=16)
    period_number: int = Field(..., ge=1, le=12)
    forecast_cents: int = Field(..., ge=0)


class RollingForecastRequest(BaseModel):
    as_of_period: int = Field(..., ge=0, le=12)
    use_ytd_run_rate: bool = False
    overrides: list[ForecastOverrideInput] = Field(default_factory=list)


class CapitalizeAssetRequest(BaseModel):
    category_code: str = Field(default="HEAVY_TRUCKS", min_length=2, max_length=32)
    asset_code: str = Field(..., min_length=2, max_length=40)
    name_en: str = Field(..., min_length=2, max_length=180)
    name_ar: str = Field(..., min_length=2, max_length=180)
    acquisition_date: date
    acquisition_cost_cents: int = Field(..., gt=0)
    salvage_value_cents: int | None = Field(default=None, ge=0)
    useful_life_months: int | None = Field(default=None, gt=0)
    depreciation_method: str | None = Field(default=None, max_length=24)
    funding_account_code: str = Field(default="1000", min_length=4, max_length=16)
    linked_truck_id: uuid.UUID | None = None
    linked_warehouse_id: uuid.UUID | None = None
    cost_center_id: uuid.UUID | None = None
    location_label: str = Field(default="Aden Fleet Yard", max_length=140)


class RunDepreciationRequest(BaseModel):
    period_name: str = Field(..., min_length=4, max_length=24)
    posting_date: date


class TransferAssetRequest(BaseModel):
    new_cost_center_id: uuid.UUID | None = None
    new_location_label: str = Field(..., min_length=2, max_length=140)
    transfer_date: date
    notes: str = Field(default="", max_length=320)


class ImpairmentTestRequest(BaseModel):
    assessment_date: date
    fair_value_less_costs_cents: int = Field(..., ge=0)
    value_in_use_cents: int = Field(..., ge=0)
    notes: str = Field(default="", max_length=320)


class DisposeAssetRequest(BaseModel):
    disposal_date: date
    proceeds_cents: int = Field(..., ge=0)
    proceeds_account_code: str = Field(default="1000", min_length=4, max_length=16)
    notes: str = Field(default="", max_length=320)


# ==============================================================================
# 1. Cost & Profit Centers + Allocations + Profitability
# ==============================================================================


@router.get("/cost-centers")
async def list_cost_centers(
    center_type: str | None = Query(default=None),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    items = await CostAccountingService.list_cost_centers(
        session, tenant_id=scoped_tid, center_type=center_type
    )
    return {"items": items, "count": len(items)}


@router.post("/cost-centers", status_code=status.HTTP_201_CREATED)
async def create_cost_center(
    payload: CreateCostCenterRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await CostAccountingService.create_cost_center(
            session,
            tenant_id=scoped_tid,
            code=payload.code,
            name_en=payload.name_en,
            name_ar=payload.name_ar,
            center_type=payload.center_type,
            is_profit_center=payload.is_profit_center,
            parent_id=payload.parent_id,
            corridor_code=payload.corridor_code,
            linked_truck_id=payload.linked_truck_id,
            linked_warehouse_id=payload.linked_warehouse_id,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/cost-centers/allocation-rules", status_code=status.HTTP_201_CREATED)
async def create_allocation_rule(
    payload: CreateAllocationRuleRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await CostAccountingService.create_allocation_rule(
            session,
            tenant_id=scoped_tid,
            code=payload.code,
            name_en=payload.name_en,
            name_ar=payload.name_ar,
            source_cost_center_id=payload.source_cost_center_id,
            expense_account_code=payload.expense_account_code,
            allocation_basis=payload.allocation_basis,
            targets=[t.model_dump() for t in payload.targets],
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/cost-centers/allocations/run", status_code=status.HTTP_201_CREATED)
async def run_cost_allocation(
    payload: RunAllocationRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await CostAccountingService.run_allocation(
            session,
            rule_id=payload.rule_id,
            period_name=payload.period_name,
            from_date=payload.from_date,
            to_date=payload.to_date,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except PeriodClosedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/cost-centers/profitability")
async def get_profitability_report(
    from_date: date = Query(default_factory=lambda: date(datetime.now(timezone.utc).year, 1, 1)),
    to_date: date = Query(default_factory=lambda: datetime.now(timezone.utc).date()),
    dimension: str = Query(default="COST_CENTER"),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        return await CostAccountingService.build_profitability_report(
            session,
            from_date=from_date,
            to_date=to_date,
            dimension=dimension,
            tenant_id=scoped_tid,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


# ==============================================================================
# 2. Annual & Cost-Center Budgets, Variance Alerts & Rolling Forecasts
# ==============================================================================


@router.get("/budgets")
async def list_budgets(
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    items = await BudgetForecastService.list_budgets(session, tenant_id=scoped_tid)
    return {"items": items, "count": len(items)}


@router.post("/budgets", status_code=status.HTTP_201_CREATED)
async def create_budget(
    payload: CreateBudgetRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await BudgetForecastService.create_budget(
            session,
            tenant_id=scoped_tid,
            fiscal_year_id=payload.fiscal_year_id,
            name=payload.name,
            cost_center_id=payload.cost_center_id,
            version=payload.version,
            lines_spec=[ln.model_dump() for ln in payload.lines],
            created_by_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/budgets/{budget_id}/approve")
async def approve_budget(
    budget_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await BudgetForecastService.approve_budget(
            session,
            budget_id=budget_id,
            approver_user_id=actor.user_id,
            approver_role=actor.role,
            tenant_id=scoped_tid,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except SeparationOfDutiesError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/budgets/{budget_id}/variance")
async def get_budget_variance(
    budget_id: uuid.UUID,
    through_period: int = Query(default=12, ge=1, le=12),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        return await BudgetForecastService.compute_variance_report(
            session,
            budget_id=budget_id,
            through_period=through_period,
            tenant_id=scoped_tid,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/budgets/{budget_id}/rolling-forecast")
async def compute_rolling_forecast(
    budget_id: uuid.UUID,
    payload: RollingForecastRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await BudgetForecastService.compute_rolling_forecast(
            session,
            budget_id=budget_id,
            as_of_period=payload.as_of_period,
            use_ytd_run_rate=payload.use_ytd_run_rate,
            overrides=[o.model_dump() for o in payload.overrides],
            tenant_id=scoped_tid,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


# ==============================================================================
# 3. Fleet Fixed Assets (IAS 16 Depreciation, Transfers, Disposals & IAS 36 Impairment)
# ==============================================================================


@router.get("/assets")
async def list_fixed_assets(
    status_filter: str | None = Query(default=None, alias="status"),
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    return await FixedAssetsService.list_assets_and_summary(
        session, tenant_id=scoped_tid, status_filter=status_filter
    )


@router.post("/assets", status_code=status.HTTP_201_CREATED)
async def capitalize_fixed_asset(
    payload: CapitalizeAssetRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_accounting_poster),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await FixedAssetsService.capitalize_asset(
            session,
            tenant_id=scoped_tid,
            category_code=payload.category_code,
            asset_code=payload.asset_code,
            name_en=payload.name_en,
            name_ar=payload.name_ar,
            acquisition_date=payload.acquisition_date,
            acquisition_cost_cents=payload.acquisition_cost_cents,
            salvage_value_cents=payload.salvage_value_cents,
            useful_life_months=payload.useful_life_months,
            depreciation_method=payload.depreciation_method,
            funding_account_code=payload.funding_account_code,
            linked_truck_id=payload.linked_truck_id,
            linked_warehouse_id=payload.linked_warehouse_id,
            cost_center_id=payload.cost_center_id,
            location_label=payload.location_label,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except PeriodClosedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/assets/depreciation/run", status_code=status.HTTP_201_CREATED)
async def run_asset_depreciation(
    payload: RunDepreciationRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    try:
        res = await FixedAssetsService.run_monthly_depreciation(
            session,
            period_name=payload.period_name,
            posting_date=payload.posting_date,
            tenant_id=scoped_tid,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except PeriodClosedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/assets/{asset_id}/transfer")
async def transfer_fixed_asset(
    asset_id: uuid.UUID,
    payload: TransferAssetRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    if scoped_tid is not None:
        fa = await session.scalar(select(FixedAsset).where(FixedAsset.id == asset_id))
        if fa is not None and fa.tenant_id is not None and fa.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant fixed asset transfer blocked.")
    try:
        res = await FixedAssetsService.transfer_asset(
            session,
            asset_id=asset_id,
            new_cost_center_id=payload.new_cost_center_id,
            new_location_label=payload.new_location_label,
            transfer_date=payload.transfer_date,
            notes=payload.notes,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/assets/{asset_id}/impairment")
async def test_asset_impairment(
    asset_id: uuid.UUID,
    payload: ImpairmentTestRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    if scoped_tid is not None:
        fa = await session.scalar(select(FixedAsset).where(FixedAsset.id == asset_id))
        if fa is not None and fa.tenant_id is not None and fa.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant fixed asset impairment blocked.")
    try:
        res = await FixedAssetsService.test_and_post_impairment(
            session,
            asset_id=asset_id,
            assessment_date=payload.assessment_date,
            fair_value_less_costs_cents=payload.fair_value_less_costs_cents,
            value_in_use_cents=payload.value_in_use_cents,
            notes=payload.notes,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PeriodClosedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/assets/{asset_id}/dispose")
async def dispose_fixed_asset(
    asset_id: uuid.UUID,
    payload: DisposeAssetRequest,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_treasury_admin),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    scoped_tid = enforce_tenant_scope(actor, tenant_id)
    if scoped_tid is not None:
        fa = await session.scalar(select(FixedAsset).where(FixedAsset.id == asset_id))
        if fa is not None and fa.tenant_id is not None and fa.tenant_id != scoped_tid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden: Cross-tenant fixed asset disposal blocked.")
    try:
        res = await FixedAssetsService.dispose_asset(
            session,
            asset_id=asset_id,
            disposal_date=payload.disposal_date,
            proceeds_cents=payload.proceeds_cents,
            proceeds_account_code=payload.proceeds_account_code,
            notes=payload.notes,
            actor_user_id=actor.user_id,
            actor_role=actor.role,
            client_ip=actor.client_ip,
        )
        await session.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PeriodClosedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
