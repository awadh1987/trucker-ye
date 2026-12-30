"""Trucker OS (trucker-ye.online) — Wave 2 A2: Tenant-Persisted Dynamic Custom Fields Engine.

Ported from OxenGL's ``custom_fields.py`` & ``dynamic_forms.py`` with strict per-tenant isolation:
- Supports 6 canonical logistics entities: SHIPMENT, TENDER, PR, MANIFEST, VEHICLE, KYB_DOC.
- Supports 7 typed fields: TEXT, NUMBER, DECIMAL, DATE, BOOLEAN, SELECT, MULTI_UOM.
- Supports promoting ad-hoc ``OTHER`` / ``أخرى`` entries into reusable tenant definitions or SELECT options.
"""

from __future__ import annotations

import re
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Final, Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.models import CustomFieldDefinition

CUSTOM_FIELD_ENTITIES: Final[frozenset[str]] = frozenset(
    {"SHIPMENT", "TENDER", "PR", "MANIFEST", "VEHICLE", "KYB_DOC"}
)
CUSTOM_FIELD_TYPES: Final[frozenset[str]] = frozenset(
    {"TEXT", "NUMBER", "DECIMAL", "DATE", "BOOLEAN", "SELECT", "MULTI_UOM"}
)

ENTITY_ALIASES: Final[dict[str, str]] = {
    "SHIPMENT": "SHIPMENT",
    "LOAD": "SHIPMENT",
    "TRIP": "SHIPMENT",
    "TENDER": "TENDER",
    "RFQ": "TENDER",
    "RFP": "TENDER",
    "PR": "PR",
    "PURCHASE_REQUISITION": "PR",
    "REQUISITION": "PR",
    "MANIFEST": "MANIFEST",
    "FM_SHEET": "MANIFEST",
    "FREIGHT_MANIFEST": "MANIFEST",
    "VEHICLE": "VEHICLE",
    "TRUCK": "VEHICLE",
    "FLEET": "VEHICLE",
    "KYB_DOC": "KYB_DOC",
    "KYB": "KYB_DOC",
    "KYC": "KYB_DOC",
    "COMPLIANCE_DOC": "KYB_DOC",
}

FIELD_TYPE_ALIASES: Final[dict[str, str]] = {
    "TEXT": "TEXT",
    "STRING": "TEXT",
    "TEXTAREA": "TEXT",
    "NUMBER": "NUMBER",
    "INT": "NUMBER",
    "INTEGER": "NUMBER",
    "DECIMAL": "DECIMAL",
    "NUMERIC": "DECIMAL",
    "FLOAT": "DECIMAL",
    "CURRENCY": "DECIMAL",
    "DATE": "DATE",
    "BOOLEAN": "BOOLEAN",
    "BOOL": "BOOLEAN",
    "CHECKBOX": "BOOLEAN",
    "SELECT": "SELECT",
    "DROPDOWN": "SELECT",
    "MULTI_UOM": "MULTI_UOM",
    "UOM_SLOTS": "MULTI_UOM",
}

MAX_KEY_LEN: Final[int] = 96
MAX_VALUE_LEN: Final[int] = 2000


class CustomFieldError(ValueError):
    """Base error for dynamic custom field operations."""


class CustomFieldNotFoundError(CustomFieldError):
    """Raised when a custom field definition does not exist in the tenant scope."""


class CustomFieldValidationError(CustomFieldError):
    """Raised when incoming custom field values fail schema validation."""

    def __init__(self, message: str, field_errors: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.field_errors: dict[str, str] = dict(field_errors or {})


def normalize_entity_type(raw: str) -> str:
    cleaned = (raw or "").strip().upper().replace("-", "_").replace(" ", "_")
    resolved = ENTITY_ALIASES.get(cleaned)
    if not resolved or resolved not in CUSTOM_FIELD_ENTITIES:
        raise CustomFieldError(
            f"Unsupported entity_type '{raw}'. Allowed: {sorted(CUSTOM_FIELD_ENTITIES)}."
        )
    return resolved


def normalize_field_type(raw: str) -> str:
    cleaned = (raw or "").strip().upper().replace("-", "_").replace(" ", "_")
    resolved = FIELD_TYPE_ALIASES.get(cleaned)
    if not resolved or resolved not in CUSTOM_FIELD_TYPES:
        raise CustomFieldError(
            f"Unsupported field_type '{raw}'. Allowed: {sorted(CUSTOM_FIELD_TYPES)}."
        )
    return resolved


def slugify_field_key(raw: str) -> str:
    key = re.sub(r"[^\w]+", "_", str(raw or "").strip().lower(), flags=re.UNICODE).strip("_")
    key = key[:MAX_KEY_LEN]
    if not key:
        raise CustomFieldError("field_key must contain at least one alphanumeric character.")
    if key[0].isdigit():
        key = f"f_{key}"[:MAX_KEY_LEN]
    return key


def _extract_select_option_values(options_json: Sequence[Any] | None) -> list[str]:
    values: list[str] = []
    for opt in options_json or []:
        if isinstance(opt, dict):
            val = opt.get("value")
            if val is None:
                val = opt.get("label_en") or opt.get("label") or opt.get("label_ar")
            if val is not None and str(val).strip():
                values.append(str(val).strip())
        elif opt is not None and str(opt).strip():
            values.append(str(opt).strip())
    return values


def _is_missing_value(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and not value.strip():
        return True
    if isinstance(value, list) and len(value) == 0:
        return True
    return False


def _validate_single_value(
    field_key: str,
    field_type: str,
    value: Any,
    options_json: Sequence[Any] | None,
    rules: dict[str, Any] | None,
) -> Any:
    """Validate and coerce a single custom field value; raises ValueError with concise reason."""
    r = rules if isinstance(rules, dict) else {}

    if field_type == "TEXT":
        if not isinstance(value, str):
            raise ValueError(f"Field '{field_key}' must be text.")
        trimmed = value.strip()
        if len(trimmed) > MAX_VALUE_LEN:
            raise ValueError(f"Field '{field_key}' exceeds maximum length ({MAX_VALUE_LEN}).")
        if r.get("minLength") is not None and len(trimmed) < int(r["minLength"]):
            raise ValueError(f"Field '{field_key}' must contain at least {int(r['minLength'])} characters.")
        if r.get("maxLength") is not None and len(trimmed) > int(r["maxLength"]):
            raise ValueError(f"Field '{field_key}' must contain at most {int(r['maxLength'])} characters.")
        pattern = r.get("pattern")
        if pattern:
            pat_str = str(pattern)
            if len(pat_str) > 200:
                raise ValueError(f"Field '{field_key}' regex pattern exceeds maximum length (200).")
            # BIZ-006: Reject nested-quantifier ReDoS patterns such as (a+)+ or (.*)*
            if re.search(r"\([^)]*[+*][^)]*\)\s*[+*?{]", pat_str):
                raise ValueError(f"Field '{field_key}' regex pattern rejected due to ReDoS risk.")
            try:
                if re.search(pat_str, trimmed) is None:
                    raise ValueError(f"Field '{field_key}' does not match required pattern.")
            except re.error as exc:
                raise ValueError(f"Field '{field_key}' has invalid regex rule: {exc}.") from exc
        return trimmed

    if field_type == "NUMBER":
        if isinstance(value, bool):
            raise ValueError(f"Field '{field_key}' must be an integer, not boolean.")
        if isinstance(value, int):
            num = value
        elif isinstance(value, str) and re.fullmatch(r"-?\d+", value.strip()):
            num = int(value.strip())
        elif isinstance(value, float) and value.is_integer():
            num = int(value)
        else:
            raise ValueError(f"Field '{field_key}' must be an integer.")
        if r.get("min") is not None and num < Decimal(str(r["min"])):
            raise ValueError(f"Field '{field_key}' must be >= {r['min']}.")
        if r.get("max") is not None and num > Decimal(str(r["max"])):
            raise ValueError(f"Field '{field_key}' must be <= {r['max']}.")
        return num

    if field_type == "DECIMAL":
        if isinstance(value, bool):
            raise ValueError(f"Field '{field_key}' must be a decimal number, not boolean.")
        try:
            dec = value if isinstance(value, Decimal) else Decimal(str(value).strip())
        except (InvalidOperation, ValueError, TypeError) as exc:
            raise ValueError(f"Field '{field_key}' must be a valid decimal number.") from exc
        if not dec.is_finite():
            raise ValueError(f"Field '{field_key}' must be a finite decimal number.")
        if r.get("min") is not None and dec < Decimal(str(r["min"])):
            raise ValueError(f"Field '{field_key}' must be >= {r['min']}.")
        if r.get("max") is not None and dec > Decimal(str(r["max"])):
            raise ValueError(f"Field '{field_key}' must be <= {r['max']}.")
        return str(dec)

    if field_type == "DATE":
        if isinstance(value, date):
            return value.isoformat()
        if not isinstance(value, str):
            raise ValueError(f"Field '{field_key}' must be an ISO date string (YYYY-MM-DD).")
        raw_date = value.strip()
        try:
            parsed = date.fromisoformat(raw_date[:10])
        except ValueError as exc:
            raise ValueError(f"Field '{field_key}' must be a valid ISO date (YYYY-MM-DD).") from exc
        if len(raw_date) != 10:
            raise ValueError(f"Field '{field_key}' must use strict YYYY-MM-DD format.")
        return parsed.isoformat()

    if field_type == "BOOLEAN":
        if not isinstance(value, bool):
            raise ValueError(f"Field '{field_key}' must be a boolean (true/false).")
        return value

    if field_type == "SELECT":
        allowed = _extract_select_option_values(options_json)
        allow_other = bool(r.get("allow_other", False))
        if isinstance(value, dict):
            selected = str(value.get("selected") or value.get("value") or "").strip()
            other_label = str(value.get("other_label") or value.get("custom_label") or "").strip()
            if selected.upper() == "OTHER" and allow_other:
                if not other_label:
                    raise ValueError(f"Field '{field_key}' requires a non-empty other_label when OTHER is selected.")
                return {"selected": "OTHER", "other_label": other_label[:MAX_VALUE_LEN]}
            raise ValueError(f"Field '{field_key}' has invalid SELECT payload.")
        if not isinstance(value, str):
            raise ValueError(f"Field '{field_key}' must be a string option.")
        choice = value.strip()
        if choice in allowed:
            return choice
        if allow_other and choice.upper() == "OTHER":
            raise ValueError(f"Field '{field_key}' requires {{'selected': 'OTHER', 'other_label': '...'}} when selecting OTHER.")
        raise ValueError(f"Field '{field_key}' value '{choice}' is not in allowed options: {allowed}.")

    if field_type == "MULTI_UOM":
        if not isinstance(value, list) or len(value) == 0:
            raise ValueError(f"Field '{field_key}' must be a non-empty list of UoM quantity entries.")
        sanitized_slots: list[dict[str, Any]] = []
        for idx, slot in enumerate(value, start=1):
            if not isinstance(slot, dict):
                raise ValueError(f"Field '{field_key}' entry #{idx} must be an object with unit_code and quantity.")
            unit_code = str(slot.get("unit_code") or "").strip().upper()
            if not unit_code:
                raise ValueError(f"Field '{field_key}' entry #{idx} is missing unit_code.")
            raw_qty = slot.get("quantity")
            if isinstance(raw_qty, bool) or raw_qty is None:
                raise ValueError(f"Field '{field_key}' entry #{idx} requires a positive numeric quantity.")
            try:
                qty = Decimal(str(raw_qty))
            except (InvalidOperation, ValueError, TypeError) as exc:
                raise ValueError(f"Field '{field_key}' entry #{idx} has invalid quantity.") from exc
            if not qty.is_finite() or qty <= Decimal("0"):
                raise ValueError(f"Field '{field_key}' entry #{idx} quantity must be > 0.")
            item: dict[str, Any] = {"unit_code": unit_code[:32], "quantity": float(qty)}
            custom_lbl = str(slot.get("custom_unit_label") or "").strip()
            if unit_code == "OTHER":
                if not custom_lbl:
                    raise ValueError(f"Field '{field_key}' entry #{idx} requires custom_unit_label when unit_code is OTHER.")
                item["custom_unit_label"] = custom_lbl[:160]
            elif custom_lbl:
                item["custom_unit_label"] = custom_lbl[:160]
            sanitized_slots.append(item)
        return sanitized_slots

    raise ValueError(f"Unsupported field_type '{field_type}' on '{field_key}'.")


def validate_custom_field_values(
    definitions: Sequence[CustomFieldDefinition],
    values: dict[str, Any] | None,
    *,
    reject_unknown: bool = True,
) -> dict[str, Any]:
    """Validate incoming key/value dictionary against tenant CustomFieldDefinition rows."""
    incoming = dict(values or {})
    active_defs = {d.field_key: d for d in definitions if getattr(d, "is_active", True)}
    errors: dict[str, str] = {}
    sanitized: dict[str, Any] = {}

    if reject_unknown:
        for key in incoming:
            if key not in active_defs:
                errors[key] = f"Unexpected custom field '{key}'. It is not defined for this tenant/entity."

    for key, defn in active_defs.items():
        raw_val = incoming.get(key)
        if _is_missing_value(raw_val):
            if defn.is_required:
                errors[key] = f"Custom field '{key}' is required."
            continue
        try:
            sanitized[key] = _validate_single_value(
                key,
                defn.field_type,
                raw_val,
                defn.options_json,
                defn.validation_rules_json,
            )
        except ValueError as exc:
            errors[key] = str(exc)

    if errors:
        first_msg = next(iter(errors.values()))
        raise CustomFieldValidationError(first_msg, field_errors=errors)

    return sanitized


def serialize_custom_field(defn: CustomFieldDefinition) -> dict[str, Any]:
    return {
        "id": str(defn.id),
        "tenant_id": str(defn.tenant_id),
        "entity_type": defn.entity_type,
        "field_key": defn.field_key,
        "label_en": defn.label_en,
        "label_ar": defn.label_ar,
        "field_type": defn.field_type,
        "is_required": bool(defn.is_required),
        "is_active": bool(defn.is_active),
        "promoted_from_other": bool(defn.promoted_from_other),
        "options_json": list(defn.options_json or []),
        "validation_rules_json": dict(defn.validation_rules_json or {}),
        "default_value_json": defn.default_value_json,
        "sort_order": int(defn.sort_order or 0),
        "created_by_user_id": str(defn.created_by_user_id) if defn.created_by_user_id else None,
        "created_at": defn.created_at.isoformat() if defn.created_at else None,
        "updated_at": defn.updated_at.isoformat() if defn.updated_at else None,
    }


class CustomFieldsService:
    """Async multi-tenant CRUD, validation & OTHER-entry promotion service."""

    @staticmethod
    async def list_definitions(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        entity_type: str | None = None,
        include_inactive: bool = False,
    ) -> list[CustomFieldDefinition]:
        stmt = select(CustomFieldDefinition).where(CustomFieldDefinition.tenant_id == tenant_id)
        if entity_type:
            norm_entity = normalize_entity_type(entity_type)
            stmt = stmt.where(CustomFieldDefinition.entity_type == norm_entity)
        if not include_inactive:
            stmt = stmt.where(CustomFieldDefinition.is_active.is_(True))
        stmt = stmt.order_by(CustomFieldDefinition.sort_order, CustomFieldDefinition.created_at)
        return list((await session.scalars(stmt)).all())

    @staticmethod
    async def create_definition(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        entity_type: str,
        field_key: str,
        label_en: str,
        label_ar: str | None = None,
        field_type: str = "TEXT",
        is_required: bool = False,
        options_json: list[Any] | None = None,
        validation_rules_json: dict[str, Any] | None = None,
        default_value_json: Any | None = None,
        sort_order: int = 0,
        promoted_from_other: bool = False,
        created_by_user_id: uuid.UUID | None = None,
    ) -> CustomFieldDefinition:
        norm_entity = normalize_entity_type(entity_type)
        norm_type = normalize_field_type(field_type)
        norm_key = slugify_field_key(field_key)

        existing = await session.scalar(
            select(CustomFieldDefinition).where(
                CustomFieldDefinition.tenant_id == tenant_id,
                CustomFieldDefinition.entity_type == norm_entity,
                CustomFieldDefinition.field_key == norm_key,
            )
        )
        if existing is not None:
            raise CustomFieldError(
                f"Custom field '{norm_key}' already exists for entity '{norm_entity}' in this tenant."
            )

        clean_en = label_en.strip()[:160]
        clean_ar = (label_ar or clean_en).strip()[:160]
        if not clean_en:
            raise CustomFieldError("label_en is required.")

        defn = CustomFieldDefinition(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            entity_type=norm_entity,
            field_key=norm_key,
            label_en=clean_en,
            label_ar=clean_ar,
            field_type=norm_type,
            is_required=bool(is_required),
            is_active=True,
            promoted_from_other=bool(promoted_from_other),
            options_json=list(options_json or []),
            validation_rules_json=dict(validation_rules_json or {}),
            default_value_json=default_value_json,
            sort_order=int(sort_order),
            created_by_user_id=created_by_user_id,
        )
        session.add(defn)
        await session.commit()
        await session.refresh(defn)
        return defn

    @staticmethod
    async def update_definition(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        field_id: uuid.UUID,
        label_en: str | None = None,
        label_ar: str | None = None,
        is_required: bool | None = None,
        is_active: bool | None = None,
        options_json: list[Any] | None = None,
        validation_rules_json: dict[str, Any] | None = None,
        default_value_json: Any | None = None,
        sort_order: int | None = None,
    ) -> CustomFieldDefinition:
        defn = await session.scalar(
            select(CustomFieldDefinition).where(
                CustomFieldDefinition.id == field_id,
                CustomFieldDefinition.tenant_id == tenant_id,
            )
        )
        if defn is None:
            raise CustomFieldNotFoundError(f"Custom field {field_id} not found for this tenant.")

        if label_en is not None:
            defn.label_en = label_en.strip()[:160] or defn.label_en
        if label_ar is not None:
            defn.label_ar = label_ar.strip()[:160] or defn.label_ar
        if is_required is not None:
            defn.is_required = bool(is_required)
        if is_active is not None:
            defn.is_active = bool(is_active)
        if options_json is not None:
            defn.options_json = list(options_json)
        if validation_rules_json is not None:
            defn.validation_rules_json = dict(validation_rules_json)
        if default_value_json is not None:
            defn.default_value_json = default_value_json
        if sort_order is not None:
            defn.sort_order = int(sort_order)

        await session.commit()
        await session.refresh(defn)
        return defn

    @staticmethod
    async def deactivate_definition(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        field_id: uuid.UUID,
    ) -> CustomFieldDefinition:
        return await CustomFieldsService.update_definition(
            session, tenant_id=tenant_id, field_id=field_id, is_active=False
        )

    @staticmethod
    async def promote_other_entry(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        entity_type: str,
        raw_value: str,
        target_field_key: str | None = None,
        label_en: str | None = None,
        label_ar: str | None = None,
        field_type: str = "TEXT",
        actor_user_id: uuid.UUID | None = None,
    ) -> tuple[CustomFieldDefinition, str]:
        """Promote an ad-hoc OTHER / أخرى entry into a persisted option or new reusable field."""
        norm_entity = normalize_entity_type(entity_type)
        cleaned_val = str(raw_value or "").strip()
        if not cleaned_val:
            raise CustomFieldError("raw_value must be non-empty to promote an OTHER entry.")

        if target_field_key:
            norm_target = slugify_field_key(target_field_key)
            existing = await session.scalar(
                select(CustomFieldDefinition).where(
                    CustomFieldDefinition.tenant_id == tenant_id,
                    CustomFieldDefinition.entity_type == norm_entity,
                    CustomFieldDefinition.field_key == norm_target,
                )
            )
            if existing is not None and existing.field_type == "SELECT":
                current_opts = list(existing.options_json or [])
                existing_vals = {v.lower() for v in _extract_select_option_values(current_opts)}
                if cleaned_val.lower() not in existing_vals:
                    new_opt: Any = (
                        {
                            "value": cleaned_val[:120],
                            "label_en": (label_en or cleaned_val).strip()[:160],
                            "label_ar": (label_ar or cleaned_val).strip()[:160],
                        }
                        if (label_en or label_ar)
                        else cleaned_val[:120]
                    )
                    current_opts.append(new_opt)
                    existing.options_json = current_opts
                existing.promoted_from_other = True
                existing.is_active = True
                await session.commit()
                await session.refresh(existing)
                return existing, "OPTION_APPENDED"

        new_key = slugify_field_key(target_field_key or cleaned_val)
        existing_def = await session.scalar(
            select(CustomFieldDefinition).where(
                CustomFieldDefinition.tenant_id == tenant_id,
                CustomFieldDefinition.entity_type == norm_entity,
                CustomFieldDefinition.field_key == new_key,
            )
        )
        if existing_def is not None:
            existing_def.promoted_from_other = True
            existing_def.is_active = True
            await session.commit()
            await session.refresh(existing_def)
            return existing_def, "EXISTING_FIELD_REACTIVATED"

        defn = await CustomFieldsService.create_definition(
            session,
            tenant_id=tenant_id,
            entity_type=norm_entity,
            field_key=new_key,
            label_en=(label_en or cleaned_val).strip()[:160],
            label_ar=(label_ar or cleaned_val).strip()[:160],
            field_type=field_type,
            is_required=False,
            promoted_from_other=True,
            created_by_user_id=actor_user_id,
        )
        return defn, "FIELD_CREATED"

    @staticmethod
    async def validate_for_entity(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID,
        entity_type: str,
        values: dict[str, Any] | None,
        reject_unknown: bool = True,
    ) -> dict[str, Any]:
        defs = await CustomFieldsService.list_definitions(
            session, tenant_id=tenant_id, entity_type=entity_type, include_inactive=False
        )
        return validate_custom_field_values(defs, values, reject_unknown=reject_unknown)
