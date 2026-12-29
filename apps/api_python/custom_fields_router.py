"""Trucker OS (trucker-ye.online) — Wave 2 A2: Tenant-Scoped Dynamic Custom Fields Router.

Exposes CRUD, ``OTHER``/``أخرى`` promotion, and typed payload validation under ``/api/v2/custom-fields/*``.
Enforces ``enforce_tenant_scope`` on every endpoint:
- ``VIEWER``+ roles can read definitions & validate payloads.
- ``MAKER`` / ``ADMIN`` roles can create, update, deactivate, and promote ``OTHER`` entries.
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_auth import (
    VerifiedAccountingActor,
    enforce_tenant_scope,
    get_verified_accounting_actor,
)
from apps.api_python.custom_fields_service import (
    CustomFieldError,
    CustomFieldNotFoundError,
    CustomFieldsService,
    CustomFieldValidationError,
    serialize_custom_field,
)
from apps.api_python.tenant_db import get_tenant_async_session

router = APIRouter(prefix="/api/v2/custom-fields", tags=["Dynamic Custom Fields"])

CUSTOM_FIELD_READ_ROLES = frozenset(
    {
        "VIEWER",
        "DRIVER",
        "BROKER_AGENT",
        "CARRIER_ADMIN",
        "SHIPPER_ADMIN",
        "NGO_ADMIN",
        "WAREHOUSE_ADMIN",
        "TENANT_ADMIN",
        "ACCOUNTANT",
        "FINANCE_CONTROLLER",
        "MAKER",
        "CHECKER",
        "ADMIN",
        "SUPER_ADMIN",
    }
)

CUSTOM_FIELD_DEFINE_ROLES = frozenset(
    {
        "MAKER",
        "ADMIN",
        "TENANT_ADMIN",
        "SUPER_ADMIN",
        "FINANCE_CONTROLLER",
        "SHIPPER_ADMIN",
        "CARRIER_ADMIN",
        "NGO_ADMIN",
        "WAREHOUSE_ADMIN",
    }
)


def require_custom_field_reader(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role not in CUSTOM_FIELD_READ_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Role '{actor.role}' cannot read custom field definitions.",
        )
    return actor


def require_custom_field_definer(
    actor: VerifiedAccountingActor = Depends(get_verified_accounting_actor),
) -> VerifiedAccountingActor:
    if actor.role not in CUSTOM_FIELD_DEFINE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden: Role '{actor.role}' cannot define or modify custom fields (requires MAKER/ADMIN).",
        )
    return actor


def _resolve_tenant_uuid(actor: VerifiedAccountingActor, requested: uuid.UUID | None) -> uuid.UUID:
    resolved = enforce_tenant_scope(actor, requested)
    if resolved is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="tenant_id is required for custom field operations.",
        )
    return resolved


class CreateCustomFieldRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    entity_type: str = Field(..., min_length=2, max_length=32)
    field_key: str = Field(..., min_length=1, max_length=96)
    label_en: str = Field(..., min_length=1, max_length=160)
    label_ar: str | None = Field(default=None, max_length=160)
    field_type: str = Field(default="TEXT", max_length=24)
    is_required: bool = False
    options_json: list[Any] = Field(default_factory=list)
    validation_rules_json: dict[str, Any] = Field(default_factory=dict)
    default_value_json: Any | None = None
    sort_order: int = 0


class UpdateCustomFieldRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    label_en: str | None = Field(default=None, max_length=160)
    label_ar: str | None = Field(default=None, max_length=160)
    is_required: bool | None = None
    is_active: bool | None = None
    options_json: list[Any] | None = None
    validation_rules_json: dict[str, Any] | None = None
    default_value_json: Any | None = None
    sort_order: int | None = None


class PromoteOtherRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    entity_type: str = Field(..., min_length=2, max_length=32)
    raw_value: str = Field(..., min_length=1, max_length=160)
    target_field_key: str | None = Field(default=None, max_length=96)
    label_en: str | None = Field(default=None, max_length=160)
    label_ar: str | None = Field(default=None, max_length=160)
    field_type: str = Field(default="TEXT", max_length=24)


class ValidateCustomFieldsRequest(BaseModel):
    tenant_id: uuid.UUID | None = None
    entity_type: str = Field(..., min_length=2, max_length=32)
    values: dict[str, Any] = Field(default_factory=dict)
    reject_unknown: bool = True


@router.get("/definitions")
async def list_custom_field_definitions(
    entity_type: str | None = Query(default=None),
    tenant_id: uuid.UUID | None = Query(default=None),
    include_inactive: bool = Query(default=False),
    actor: VerifiedAccountingActor = Depends(require_custom_field_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant_uuid(actor, tenant_id)
    try:
        rows = await CustomFieldsService.list_definitions(
            session,
            tenant_id=resolved_tid,
            entity_type=entity_type,
            include_inactive=include_inactive,
        )
    except CustomFieldError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "tenant_id": str(resolved_tid),
        "entity_type": entity_type.upper() if entity_type else None,
        "count": len(rows),
        "definitions": [serialize_custom_field(r) for r in rows],
    }


@router.post("/definitions", status_code=status.HTTP_201_CREATED)
async def create_custom_field_definition(
    body: CreateCustomFieldRequest,
    actor: VerifiedAccountingActor = Depends(require_custom_field_definer),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant_uuid(actor, body.tenant_id)
    try:
        defn = await CustomFieldsService.create_definition(
            session,
            tenant_id=resolved_tid,
            entity_type=body.entity_type,
            field_key=body.field_key,
            label_en=body.label_en,
            label_ar=body.label_ar,
            field_type=body.field_type,
            is_required=body.is_required,
            options_json=body.options_json,
            validation_rules_json=body.validation_rules_json,
            default_value_json=body.default_value_json,
            sort_order=body.sort_order,
            created_by_user_id=actor.user_id,
        )
    except CustomFieldError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return serialize_custom_field(defn)


@router.patch("/definitions/{field_id}")
async def update_custom_field_definition(
    field_id: uuid.UUID,
    body: UpdateCustomFieldRequest,
    actor: VerifiedAccountingActor = Depends(require_custom_field_definer),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant_uuid(actor, body.tenant_id)
    try:
        defn = await CustomFieldsService.update_definition(
            session,
            tenant_id=resolved_tid,
            field_id=field_id,
            label_en=body.label_en,
            label_ar=body.label_ar,
            is_required=body.is_required,
            is_active=body.is_active,
            options_json=body.options_json,
            validation_rules_json=body.validation_rules_json,
            default_value_json=body.default_value_json,
            sort_order=body.sort_order,
        )
    except CustomFieldNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except CustomFieldError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return serialize_custom_field(defn)


@router.delete("/definitions/{field_id}")
async def deactivate_custom_field_definition(
    field_id: uuid.UUID,
    tenant_id: uuid.UUID | None = Query(default=None),
    actor: VerifiedAccountingActor = Depends(require_custom_field_definer),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant_uuid(actor, tenant_id)
    try:
        defn = await CustomFieldsService.deactivate_definition(
            session, tenant_id=resolved_tid, field_id=field_id
        )
    except CustomFieldNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"deactivated": True, "definition": serialize_custom_field(defn)}


@router.post("/promote-other", status_code=status.HTTP_201_CREATED)
async def promote_other_entry(
    body: PromoteOtherRequest,
    actor: VerifiedAccountingActor = Depends(require_custom_field_definer),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant_uuid(actor, body.tenant_id)
    try:
        defn, action = await CustomFieldsService.promote_other_entry(
            session,
            tenant_id=resolved_tid,
            entity_type=body.entity_type,
            raw_value=body.raw_value,
            target_field_key=body.target_field_key,
            label_en=body.label_en,
            label_ar=body.label_ar,
            field_type=body.field_type,
            actor_user_id=actor.user_id,
        )
    except CustomFieldError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {"action": action, "definition": serialize_custom_field(defn)}


@router.post("/validate")
async def validate_custom_field_payload(
    body: ValidateCustomFieldsRequest,
    actor: VerifiedAccountingActor = Depends(require_custom_field_reader),
    session: AsyncSession = Depends(get_tenant_async_session),
) -> dict[str, Any]:
    resolved_tid = _resolve_tenant_uuid(actor, body.tenant_id)
    try:
        sanitized = await CustomFieldsService.validate_for_entity(
            session,
            tenant_id=resolved_tid,
            entity_type=body.entity_type,
            values=body.values,
            reject_unknown=body.reject_unknown,
        )
    except CustomFieldValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": str(exc), "field_errors": exc.field_errors},
        ) from exc
    except CustomFieldError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {
        "valid": True,
        "tenant_id": str(resolved_tid),
        "entity_type": body.entity_type.upper(),
        "sanitized_values": sanitized,
    }
