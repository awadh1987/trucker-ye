"""Trucker OS (trucker-ye.online) — Phase 4 Fleet Fixed Assets (IAS 16) & Impairment (IAS 36) Service.

Implements:
- Asset capitalization (DR 1500/1510 / CR 1000 or 2000) linked to Trucks, Warehouses & Cost Centers
- Idempotent monthly IAS 16 depreciation run (STRAIGHT_LINE & DECLINING_BALANCE, NBV >= salvage)
- Asset transfer across cost centers / yards with event & audit history
- IAS 36 impairment testing (Carrying Amount vs max(FVLCD, VIU) -> DR 6210 / CR 1595)
- Asset disposal derecognition (clears 1500/1510, 1590, 1595, records proceeds 1000/1100 & Gain 4110 / Loss 6220)
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    AccountingService,
    JournalLineInput,
)
from apps.api_python.journal_approval_service import record_audit_log
from apps.api_python.models import (
    AssetDepreciationSchedule,
    AssetEvent,
    FixedAsset,
    FixedAssetCategory,
)


class FixedAssetsService:
    """IAS 16 PPE register & IAS 36 impairment lifecycle engine."""

    @staticmethod
    def _serialize_asset(asset: FixedAsset, category_code: str = "") -> dict[str, Any]:
        return {
            "id": str(asset.id),
            "asset_code": asset.asset_code,
            "category_id": str(asset.category_id),
            "category_code": category_code,
            "name_en": asset.name_en,
            "name_ar": asset.name_ar,
            "linked_truck_id": str(asset.linked_truck_id) if asset.linked_truck_id else None,
            "linked_warehouse_id": str(asset.linked_warehouse_id) if asset.linked_warehouse_id else None,
            "cost_center_id": str(asset.cost_center_id) if asset.cost_center_id else None,
            "location_label": asset.location_label,
            "acquisition_date": asset.acquisition_date.isoformat(),
            "in_service_date": asset.in_service_date.isoformat(),
            "acquisition_cost_cents": int(asset.acquisition_cost_cents),
            "salvage_value_cents": int(asset.salvage_value_cents),
            "useful_life_months": int(asset.useful_life_months),
            "depreciation_method": asset.depreciation_method,
            "accumulated_depreciation_cents": int(asset.accumulated_depreciation_cents),
            "accumulated_impairment_cents": int(asset.accumulated_impairment_cents),
            "net_book_value_cents": int(asset.net_book_value_cents),
            "months_depreciated": int(asset.months_depreciated),
            "status": asset.status,
            "disposal_date": asset.disposal_date.isoformat() if asset.disposal_date else None,
            "disposal_proceeds_cents": int(asset.disposal_proceeds_cents)
            if asset.disposal_proceeds_cents is not None
            else None,
            "capitalization_journal_id": str(asset.capitalization_journal_id)
            if asset.capitalization_journal_id
            else None,
        }

    @classmethod
    async def capitalize_asset(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        category_code: str,
        asset_code: str,
        name_en: str,
        name_ar: str,
        acquisition_date: date,
        acquisition_cost_cents: int,
        salvage_value_cents: int | None = None,
        useful_life_months: int | None = None,
        depreciation_method: str | None = None,
        funding_account_code: str = "1000",
        linked_truck_id: uuid.UUID | None = None,
        linked_warehouse_id: uuid.UUID | None = None,
        cost_center_id: uuid.UUID | None = None,
        location_label: str = "Aden Fleet Yard",
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        if acquisition_cost_cents <= 0:
            raise ValueError("acquisition_cost_cents must be > 0.")

        cat = await session.scalar(
            select(FixedAssetCategory).where(FixedAssetCategory.code == category_code.strip().upper())
        )
        if cat is None:
            raise ValueError(f"Fixed asset category '{category_code}' not found.")

        salvage = (
            int(salvage_value_cents)
            if salvage_value_cents is not None
            else int(
                (Decimal(acquisition_cost_cents) * Decimal(cat.default_salvage_pct_bps) / Decimal(10_000)).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP
                )
            )
        )
        if salvage < 0 or salvage > acquisition_cost_cents:
            raise ValueError("salvage_value_cents must be between 0 and acquisition_cost_cents.")

        life = int(useful_life_months or cat.default_useful_life_months)
        method = (depreciation_method or cat.default_method).strip().upper()
        if method not in {"STRAIGHT_LINE", "DECLINING_BALANCE"}:
            raise ValueError(f"Unsupported depreciation_method '{method}'.")

        asset_id = uuid.uuid4()
        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"asset-cap:{tenant_id or 'global'}:{asset_code.strip().upper()}",
            reference_type="ASSET_CAPITALIZATION",
            reference_id=asset_id,
            description_en=f"Capitalize fixed asset {asset_code} — {name_en}",
            description_ar=f"رسملة أصل ثابت {asset_code} — {name_ar}",
            entry_date=acquisition_date,
            tenant_id=tenant_id,
            created_by_user_id=actor_user_id,
            allow_control_account_posting=True,
            lines=[
                JournalLineInput(
                    account_code=cat.asset_gl_code,
                    debit_cents=acquisition_cost_cents,
                    credit_cents=0,
                    tenant_id=tenant_id,
                    cost_center_id=cost_center_id,
                    truck_id=linked_truck_id,
                    memo=f"Capitalize {asset_code}",
                ),
                JournalLineInput(
                    account_code=funding_account_code.strip(),
                    debit_cents=0,
                    credit_cents=acquisition_cost_cents,
                    tenant_id=tenant_id,
                    cost_center_id=cost_center_id,
                    truck_id=linked_truck_id,
                    memo=f"Funding for {asset_code}",
                ),
            ],
        )

        asset = FixedAsset(
            id=asset_id,
            tenant_id=tenant_id,
            category_id=cat.id,
            asset_code=asset_code.strip().upper(),
            name_en=name_en.strip(),
            name_ar=name_ar.strip(),
            linked_truck_id=linked_truck_id,
            linked_warehouse_id=linked_warehouse_id,
            cost_center_id=cost_center_id,
            location_label=location_label.strip(),
            acquisition_date=acquisition_date,
            in_service_date=acquisition_date,
            acquisition_cost_cents=acquisition_cost_cents,
            salvage_value_cents=salvage,
            useful_life_months=life,
            depreciation_method=method,
            accumulated_depreciation_cents=0,
            accumulated_impairment_cents=0,
            net_book_value_cents=acquisition_cost_cents,
            months_depreciated=0,
            status="ACTIVE",
            capitalization_journal_id=je.id,
        )
        session.add(asset)
        session.add(
            AssetEvent(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                asset_id=asset.id,
                event_type="CAPITALIZATION",
                event_date=acquisition_date,
                amount_cents=acquisition_cost_cents,
                journal_entry_id=je.id,
                actor_user_id=actor_user_id,
                notes=f"Capitalized via {funding_account_code}",
            )
        )
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="FIXED_ASSET_CAPITALIZED",
            entity_type="FIXED_ASSET",
            entity_id=asset.id,
            tenant_id=tenant_id,
            after_json={"asset_code": asset.asset_code, "cost_cents": acquisition_cost_cents},
            client_ip=client_ip,
        )
        return cls._serialize_asset(asset, cat.code)

    @classmethod
    async def run_monthly_depreciation(
        cls,
        session: AsyncSession,
        *,
        period_name: str,
        posting_date: date,
        tenant_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Idempotently compute and post IAS 16 monthly depreciation for all ACTIVE assets."""
        stmt = select(FixedAsset, FixedAssetCategory).join(
            FixedAssetCategory, FixedAssetCategory.id == FixedAsset.category_id
        ).where(
            FixedAsset.status == "ACTIVE",
            FixedAsset.in_service_date <= posting_date,
        )
        if tenant_id is not None:
            stmt = stmt.where(FixedAsset.tenant_id == tenant_id)

        rows = (await session.execute(stmt)).all()
        posted_items: list[dict[str, Any]] = []
        skipped_already_run = 0
        total_depreciation_cents = 0

        for asset, cat in rows:
            existing = await session.scalar(
                select(AssetDepreciationSchedule).where(
                    AssetDepreciationSchedule.asset_id == asset.id,
                    AssetDepreciationSchedule.period_name == period_name.strip(),
                )
            )
            if existing is not None:
                skipped_already_run += 1
                continue

            remaining_months = max(1, asset.useful_life_months - asset.months_depreciated)
            depreciable_room = asset.net_book_value_cents - asset.salvage_value_cents
            if depreciable_room <= 0:
                continue

            if asset.depreciation_method == "DECLINING_BALANCE":
                # Double-declining monthly rate = 2 / useful_life_months
                raw_depr = int(
                    (Decimal(asset.net_book_value_cents) * Decimal(2) / Decimal(asset.useful_life_months)).quantize(
                        Decimal("1"), rounding=ROUND_HALF_UP
                    )
                )
            else:
                # Straight-line over remaining useful life (automatically reflects prior IAS 36 impairments!)
                raw_depr = int(
                    (Decimal(depreciable_room) / Decimal(remaining_months)).quantize(
                        Decimal("1"), rounding=ROUND_HALF_UP
                    )
                )

            depr_cents = min(depreciable_room, max(0, raw_depr))
            if depr_cents <= 0:
                continue

            je = await AccountingService.post_journal_entry(
                session,
                idempotency_key=f"asset-depr:{asset.id}:{period_name.strip()}",
                reference_type="ASSET_DEPRECIATION",
                reference_id=asset.id,
                description_en=f"Monthly depreciation ({period_name}) for {asset.asset_code}",
                description_ar=f"إهلاك شهري ({period_name}) للأصل {asset.asset_code}",
                entry_date=posting_date,
                tenant_id=tenant_id or asset.tenant_id,
                created_by_user_id=actor_user_id,
                lines=[
                    JournalLineInput(
                        account_code=cat.depr_expense_gl_code,
                        debit_cents=depr_cents,
                        credit_cents=0,
                        tenant_id=tenant_id or asset.tenant_id,
                        cost_center_id=asset.cost_center_id,
                        truck_id=asset.linked_truck_id,
                        memo=f"Depreciation {asset.asset_code} ({period_name})",
                    ),
                    JournalLineInput(
                        account_code=cat.accum_depr_gl_code,
                        debit_cents=0,
                        credit_cents=depr_cents,
                        tenant_id=tenant_id or asset.tenant_id,
                        cost_center_id=asset.cost_center_id,
                        truck_id=asset.linked_truck_id,
                        memo=f"Accumulated depreciation {asset.asset_code} ({period_name})",
                    ),
                ],
            )

            asset.accumulated_depreciation_cents += depr_cents
            asset.net_book_value_cents -= depr_cents
            asset.months_depreciated += 1

            session.add(
                AssetDepreciationSchedule(
                    id=uuid.uuid4(),
                    tenant_id=tenant_id or asset.tenant_id,
                    asset_id=asset.id,
                    period_name=period_name.strip(),
                    depreciation_cents=depr_cents,
                    accumulated_after_cents=asset.accumulated_depreciation_cents,
                    nbv_after_cents=asset.net_book_value_cents,
                    journal_entry_id=je.id,
                )
            )
            session.add(
                AssetEvent(
                    id=uuid.uuid4(),
                    tenant_id=tenant_id or asset.tenant_id,
                    asset_id=asset.id,
                    event_type="DEPRECIATION",
                    event_date=posting_date,
                    amount_cents=depr_cents,
                    journal_entry_id=je.id,
                    actor_user_id=actor_user_id,
                    notes=f"Period {period_name}",
                )
            )
            total_depreciation_cents += depr_cents
            posted_items.append(
                {
                    "asset_id": str(asset.id),
                    "asset_code": asset.asset_code,
                    "depreciation_cents": depr_cents,
                    "nbv_after_cents": int(asset.net_book_value_cents),
                    "journal_entry_id": str(je.id),
                }
            )

        await session.flush()
        if posted_items:
            await record_audit_log(
                session,
                actor_user_id=actor_user_id,
                actor_role=actor_role,
                action="FIXED_ASSET_DEPRECIATION_RUN",
                entity_type="FIXED_ASSET_BATCH",
                entity_id=period_name.strip(),
                tenant_id=tenant_id,
                after_json={"period_name": period_name, "assets_depreciated": len(posted_items), "total_cents": total_depreciation_cents},
                client_ip=client_ip,
            )

        return {
            "period_name": period_name,
            "posting_date": posting_date.isoformat(),
            "assets_depreciated": len(posted_items),
            "skipped_already_run": skipped_already_run,
            "total_depreciation_cents": total_depreciation_cents,
            "items": posted_items,
        }

    @classmethod
    async def transfer_asset(
        cls,
        session: AsyncSession,
        *,
        asset_id: uuid.UUID,
        new_cost_center_id: uuid.UUID | None,
        new_location_label: str,
        transfer_date: date,
        notes: str = "",
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        asset = await session.scalar(select(FixedAsset).where(FixedAsset.id == asset_id).with_for_update())
        if asset is None:
            raise ValueError(f"Fixed asset {asset_id} not found.")
        if asset.status != "ACTIVE":
            raise ValueError(f"Cannot transfer asset in status '{asset.status}'.")

        before = {"cost_center_id": str(asset.cost_center_id) if asset.cost_center_id else None, "location_label": asset.location_label}
        asset.cost_center_id = new_cost_center_id
        asset.location_label = new_location_label.strip()
        session.add(
            AssetEvent(
                id=uuid.uuid4(),
                tenant_id=asset.tenant_id,
                asset_id=asset.id,
                event_type="TRANSFER",
                event_date=transfer_date,
                amount_cents=0,
                actor_user_id=actor_user_id,
                notes=notes[:320] if notes else f"Transferred to {asset.location_label}",
                metadata_json={"before": before, "after": {"cost_center_id": str(new_cost_center_id) if new_cost_center_id else None, "location_label": asset.location_label}},
            )
        )
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="FIXED_ASSET_TRANSFERRED",
            entity_type="FIXED_ASSET",
            entity_id=asset.id,
            tenant_id=asset.tenant_id,
            before_json=before,
            after_json={"cost_center_id": str(new_cost_center_id) if new_cost_center_id else None, "location_label": asset.location_label},
            client_ip=client_ip,
        )
        return cls._serialize_asset(asset)

    @classmethod
    async def test_and_post_impairment(
        cls,
        session: AsyncSession,
        *,
        asset_id: uuid.UUID,
        assessment_date: date,
        fair_value_less_costs_cents: int,
        value_in_use_cents: int,
        notes: str = "",
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """IAS 36 Impairment Test: Recoverable = max(FVLCD, VIU); if NBV > Recoverable -> DR 6210 / CR 1595."""
        asset = await session.scalar(select(FixedAsset).where(FixedAsset.id == asset_id).with_for_update())
        if asset is None:
            raise ValueError(f"Fixed asset {asset_id} not found.")
        if asset.status != "ACTIVE":
            raise ValueError(f"Cannot test impairment on asset in status '{asset.status}'.")

        carrying_amount = int(asset.net_book_value_cents)
        recoverable_amount = max(int(fair_value_less_costs_cents), int(value_in_use_cents))
        impairment_loss = carrying_amount - recoverable_amount

        if impairment_loss <= 0:
            return {
                "asset_id": str(asset.id),
                "asset_code": asset.asset_code,
                "impaired": False,
                "carrying_amount_cents": carrying_amount,
                "recoverable_amount_cents": recoverable_amount,
                "impairment_loss_cents": 0,
                "nbv_after_cents": carrying_amount,
                "journal_entry_id": None,
            }

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"asset-impair:{asset.id}:{assessment_date.isoformat()}:{impairment_loss}",
            reference_type="ASSET_IMPAIRMENT",
            reference_id=asset.id,
            description_en=f"IAS 36 impairment loss for {asset.asset_code}",
            description_ar=f"خسارة انخفاض قيمة الأصل {asset.asset_code} (IAS 36)",
            entry_date=assessment_date,
            tenant_id=asset.tenant_id,
            created_by_user_id=actor_user_id,
            lines=[
                JournalLineInput(
                    account_code="6210",
                    debit_cents=impairment_loss,
                    credit_cents=0,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"IAS 36 impairment {asset.asset_code}",
                ),
                JournalLineInput(
                    account_code="1595",
                    debit_cents=0,
                    credit_cents=impairment_loss,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"Accumulated impairment {asset.asset_code}",
                ),
            ],
        )

        asset.accumulated_impairment_cents += impairment_loss
        asset.net_book_value_cents -= impairment_loss
        if asset.salvage_value_cents > asset.net_book_value_cents:
            asset.salvage_value_cents = asset.net_book_value_cents

        session.add(
            AssetEvent(
                id=uuid.uuid4(),
                tenant_id=asset.tenant_id,
                asset_id=asset.id,
                event_type="IMPAIRMENT",
                event_date=assessment_date,
                amount_cents=impairment_loss,
                journal_entry_id=je.id,
                actor_user_id=actor_user_id,
                notes=notes[:320] if notes else f"Recoverable {recoverable_amount} < Carrying {carrying_amount}",
            )
        )
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="FIXED_ASSET_IMPAIRED",
            entity_type="FIXED_ASSET",
            entity_id=asset.id,
            tenant_id=asset.tenant_id,
            before_json={"net_book_value_cents": carrying_amount},
            after_json={"net_book_value_cents": int(asset.net_book_value_cents), "impairment_loss_cents": impairment_loss},
            client_ip=client_ip,
        )
        return {
            "asset_id": str(asset.id),
            "asset_code": asset.asset_code,
            "impaired": True,
            "carrying_amount_cents": carrying_amount,
            "recoverable_amount_cents": recoverable_amount,
            "impairment_loss_cents": impairment_loss,
            "nbv_after_cents": int(asset.net_book_value_cents),
            "journal_entry_id": str(je.id),
        }

    @classmethod
    async def dispose_asset(
        cls,
        session: AsyncSession,
        *,
        asset_id: uuid.UUID,
        disposal_date: date,
        proceeds_cents: int,
        proceeds_account_code: str = "1000",
        notes: str = "",
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """IAS 16 Derecognition: clear 1500/1510, 1590, 1595; debit proceeds; post Gain (4110) or Loss (6220)."""
        if proceeds_cents < 0:
            raise ValueError("proceeds_cents must be >= 0.")

        row = (
            await session.execute(
                select(FixedAsset, FixedAssetCategory)
                .join(FixedAssetCategory, FixedAssetCategory.id == FixedAsset.category_id)
                .where(FixedAsset.id == asset_id)
                .with_for_update()
            )
        ).first()
        if row is None:
            raise ValueError(f"Fixed asset {asset_id} not found.")
        asset, cat = row
        if asset.status == "DISPOSED":
            raise ValueError(f"Fixed asset {asset.asset_code} is already DISPOSED.")

        nbv = int(asset.net_book_value_cents)
        gain_or_loss = proceeds_cents - nbv  # > 0 => Gain (CR 4110), < 0 => Loss (DR 6220)

        lines: list[JournalLineInput] = []
        if proceeds_cents > 0:
            lines.append(
                JournalLineInput(
                    account_code=proceeds_account_code.strip(),
                    debit_cents=proceeds_cents,
                    credit_cents=0,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"Disposal proceeds {asset.asset_code}",
                )
            )
        if asset.accumulated_depreciation_cents > 0:
            lines.append(
                JournalLineInput(
                    account_code=cat.accum_depr_gl_code,
                    debit_cents=int(asset.accumulated_depreciation_cents),
                    credit_cents=0,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"Clear accum depr {asset.asset_code}",
                )
            )
        if asset.accumulated_impairment_cents > 0:
            lines.append(
                JournalLineInput(
                    account_code="1595",
                    debit_cents=int(asset.accumulated_impairment_cents),
                    credit_cents=0,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"Clear accum impairment {asset.asset_code}",
                )
            )

        # Credit gross acquisition cost
        lines.append(
            JournalLineInput(
                account_code=cat.asset_gl_code,
                debit_cents=0,
                credit_cents=int(asset.acquisition_cost_cents),
                tenant_id=asset.tenant_id,
                cost_center_id=asset.cost_center_id,
                truck_id=asset.linked_truck_id,
                memo=f"Derecognize gross PPE {asset.asset_code}",
            )
        )

        if gain_or_loss > 0:
            lines.append(
                JournalLineInput(
                    account_code="4110",
                    debit_cents=0,
                    credit_cents=gain_or_loss,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"Gain on disposal {asset.asset_code}",
                )
            )
        elif gain_or_loss < 0:
            lines.append(
                JournalLineInput(
                    account_code="6220",
                    debit_cents=abs(gain_or_loss),
                    credit_cents=0,
                    tenant_id=asset.tenant_id,
                    cost_center_id=asset.cost_center_id,
                    truck_id=asset.linked_truck_id,
                    memo=f"Loss on disposal {asset.asset_code}",
                )
            )

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"asset-dispose:{asset.id}",
            reference_type="ASSET_DISPOSAL",
            reference_id=asset.id,
            description_en=f"IAS 16 disposal of fixed asset {asset.asset_code}",
            description_ar=f"استبعاد أصل ثابت {asset.asset_code} (IAS 16)",
            entry_date=disposal_date,
            tenant_id=asset.tenant_id,
            created_by_user_id=actor_user_id,
            allow_control_account_posting=True,
            lines=lines,
        )

        asset.status = "DISPOSED"
        asset.disposal_date = disposal_date
        asset.disposal_proceeds_cents = proceeds_cents
        asset.net_book_value_cents = 0

        session.add(
            AssetEvent(
                id=uuid.uuid4(),
                tenant_id=asset.tenant_id,
                asset_id=asset.id,
                event_type="DISPOSAL",
                event_date=disposal_date,
                amount_cents=proceeds_cents,
                journal_entry_id=je.id,
                actor_user_id=actor_user_id,
                notes=notes[:320] if notes else f"Proceeds {proceeds_cents}, Gain/Loss {gain_or_loss}",
            )
        )
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="FIXED_ASSET_DISPOSED",
            entity_type="FIXED_ASSET",
            entity_id=asset.id,
            tenant_id=asset.tenant_id,
            before_json={"status": "ACTIVE", "net_book_value_cents": nbv},
            after_json={"status": "DISPOSED", "proceeds_cents": proceeds_cents, "gain_or_loss_cents": gain_or_loss},
            client_ip=client_ip,
        )
        return {
            "asset_id": str(asset.id),
            "asset_code": asset.asset_code,
            "status": "DISPOSED",
            "nbv_at_disposal_cents": nbv,
            "proceeds_cents": proceeds_cents,
            "gain_or_loss_cents": gain_or_loss,
            "journal_entry_id": str(je.id),
        }

    @classmethod
    async def list_assets_and_summary(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
        status_filter: str | None = None,
    ) -> dict[str, Any]:
        stmt = select(FixedAsset, FixedAssetCategory).join(
            FixedAssetCategory, FixedAssetCategory.id == FixedAsset.category_id
        ).order_by(FixedAsset.asset_code.asc())
        if tenant_id is not None:
            stmt = stmt.where(FixedAsset.tenant_id == tenant_id)
        if status_filter:
            stmt = stmt.where(FixedAsset.status == status_filter.strip().upper())

        rows = (await session.execute(stmt)).all()
        items = [cls._serialize_asset(a, c.code) for a, c in rows]
        return {
            "count": len(items),
            "total_acquisition_cost_cents": sum(i["acquisition_cost_cents"] for i in items if i["status"] == "ACTIVE"),
            "total_accumulated_depreciation_cents": sum(i["accumulated_depreciation_cents"] for i in items if i["status"] == "ACTIVE"),
            "total_accumulated_impairment_cents": sum(i["accumulated_impairment_cents"] for i in items if i["status"] == "ACTIVE"),
            "total_net_book_value_cents": sum(i["net_book_value_cents"] for i in items if i["status"] == "ACTIVE"),
            "items": items,
        }
