"""Trucker OS (trucker-ye.online) — Phase 4 Cost & Profit Center Accounting Service.

Implements:
- Corridor / Truck / Shipment / Tender / Warehouse / Donor / Overhead cost & profit centers
- Overhead allocation rules (FIXED_PERCENT summing to 10000 bps) & idempotent period allocation runs
- Multi-dimension profitability analytics (Revenue, Direct Cost, Allocated Overhead, Gross/Net Margin)
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    AccountingService,
    JournalLineInput,
)
from apps.api_python.journal_approval_service import record_audit_log
from apps.api_python.models import (
    AccountCategory,
    CostAllocationRule,
    CostAllocationRun,
    CostCenter,
    GlAccount,
    JournalEntry,
    JournalLine,
    JournalStatus,
)

VALID_CENTER_TYPES = frozenset(
    {"CORRIDOR", "TRUCK", "SHIPMENT", "TENDER", "WAREHOUSE", "BRANCH", "DONOR_GRANT", "OVERHEAD"}
)


class CostAccountingService:
    """Cost/profit center master, overhead allocation, and corridor/truck profitability engine."""

    @staticmethod
    async def create_cost_center(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        code: str,
        name_en: str,
        name_ar: str,
        center_type: str = "CORRIDOR",
        is_profit_center: bool = True,
        parent_id: uuid.UUID | None = None,
        corridor_code: str | None = None,
        linked_truck_id: uuid.UUID | None = None,
        linked_warehouse_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "ACCOUNTANT",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        ct = center_type.strip().upper()
        if ct not in VALID_CENTER_TYPES:
            raise ValueError(f"Unsupported center_type '{ct}'. Must be one of {sorted(VALID_CENTER_TYPES)}.")

        cc = CostCenter(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            parent_id=parent_id,
            code=code.strip().upper(),
            name_en=name_en.strip(),
            name_ar=name_ar.strip(),
            center_type=ct,
            is_profit_center=is_profit_center,
            corridor_code=corridor_code.strip().upper() if corridor_code else None,
            linked_truck_id=linked_truck_id,
            linked_warehouse_id=linked_warehouse_id,
            is_active=True,
        )
        session.add(cc)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="COST_CENTER_CREATED",
            entity_type="COST_CENTER",
            entity_id=cc.id,
            tenant_id=tenant_id,
            after_json={"code": cc.code, "center_type": cc.center_type, "is_profit_center": cc.is_profit_center},
            client_ip=client_ip,
        )
        return CostAccountingService._serialize_center(cc)

    @staticmethod
    def _serialize_center(cc: CostCenter) -> dict[str, Any]:
        return {
            "id": str(cc.id),
            "tenant_id": str(cc.tenant_id) if cc.tenant_id else None,
            "parent_id": str(cc.parent_id) if cc.parent_id else None,
            "code": cc.code,
            "name_en": cc.name_en,
            "name_ar": cc.name_ar,
            "center_type": cc.center_type,
            "is_profit_center": bool(cc.is_profit_center),
            "corridor_code": cc.corridor_code,
            "linked_truck_id": str(cc.linked_truck_id) if cc.linked_truck_id else None,
            "linked_warehouse_id": str(cc.linked_warehouse_id) if cc.linked_warehouse_id else None,
            "is_active": bool(cc.is_active),
        }

    @classmethod
    async def list_cost_centers(
        cls,
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
        center_type: str | None = None,
    ) -> list[dict[str, Any]]:
        stmt = select(CostCenter).where(CostCenter.is_active.is_(True)).order_by(CostCenter.code.asc())
        if tenant_id is not None:
            stmt = stmt.where((CostCenter.tenant_id == tenant_id) | (CostCenter.tenant_id.is_(None)))
        if center_type:
            stmt = stmt.where(CostCenter.center_type == center_type.strip().upper())
        rows = list((await session.scalars(stmt)).all())
        return [cls._serialize_center(r) for r in rows]

    @staticmethod
    async def create_allocation_rule(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        code: str,
        name_en: str,
        name_ar: str,
        source_cost_center_id: uuid.UUID,
        expense_account_code: str,
        allocation_basis: str,
        targets: list[dict[str, Any]],
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        basis = allocation_basis.strip().upper()
        if basis not in {"FIXED_PERCENT", "REVENUE_SHARE", "TRUCK_COUNT"}:
            raise ValueError(f"Unsupported allocation_basis '{basis}'.")
        if not targets:
            raise ValueError("Allocation rule requires at least one target cost center.")

        if basis == "FIXED_PERCENT":
            total_bps = sum(int(t.get("weight_bps", 0)) for t in targets)
            if total_bps != 10_000:
                raise ValueError(f"FIXED_PERCENT target weight_bps must sum to exactly 10000 (got {total_bps}).")

        src = await session.scalar(select(CostCenter).where(CostCenter.id == source_cost_center_id))
        if src is None:
            raise ValueError(f"Source cost center {source_cost_center_id} not found.")

        rule = CostAllocationRule(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            code=code.strip().upper(),
            name_en=name_en.strip(),
            name_ar=name_ar.strip(),
            source_cost_center_id=source_cost_center_id,
            expense_account_code=expense_account_code.strip(),
            allocation_basis=basis,
            targets_json=[
                {"target_cost_center_id": str(t["target_cost_center_id"]), "weight_bps": int(t.get("weight_bps", 0))}
                for t in targets
            ],
            is_active=True,
        )
        session.add(rule)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="COST_ALLOCATION_RULE_CREATED",
            entity_type="COST_ALLOCATION_RULE",
            entity_id=rule.id,
            tenant_id=tenant_id,
            after_json={"code": rule.code, "basis": rule.allocation_basis, "targets": rule.targets_json},
            client_ip=client_ip,
        )
        return {
            "id": str(rule.id),
            "code": rule.code,
            "name_en": rule.name_en,
            "name_ar": rule.name_ar,
            "source_cost_center_id": str(rule.source_cost_center_id),
            "expense_account_code": rule.expense_account_code,
            "allocation_basis": rule.allocation_basis,
            "targets": rule.targets_json,
        }

    @classmethod
    async def run_allocation(
        cls,
        session: AsyncSession,
        *,
        rule_id: uuid.UUID,
        period_name: str,
        from_date: date,
        to_date: date,
        tenant_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Execute an idempotent period overhead allocation posting a balanced COST_ALLOCATION journal."""
        rule = await session.scalar(select(CostAllocationRule).where(CostAllocationRule.id == rule_id))
        if rule is None:
            raise ValueError(f"Cost allocation rule {rule_id} not found.")

        existing_run = await session.scalar(
            select(CostAllocationRun).where(
                CostAllocationRun.rule_id == rule.id,
                CostAllocationRun.period_name == period_name.strip(),
            )
        )
        if existing_run is not None:
            return {
                "run_id": str(existing_run.id),
                "rule_code": rule.code,
                "period_name": existing_run.period_name,
                "idempotent_replay": True,
                "total_allocated_cents": int(existing_run.total_allocated_cents),
                "journal_entry_id": str(existing_run.journal_entry_id) if existing_run.journal_entry_id else None,
            }

        # Compute unallocated net expense in source cost center for period
        acct = await session.scalar(
            select(GlAccount).where(GlAccount.account_code == rule.expense_account_code)
        )
        if acct is None:
            raise ValueError(f"Expense account '{rule.expense_account_code}' not found.")

        bal_stmt = (
            select(func.coalesce(func.sum(JournalLine.debit_cents - JournalLine.credit_cents), 0))
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                JournalLine.gl_account_id == acct.id,
                JournalLine.cost_center_id == rule.source_cost_center_id,
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.entry_date >= from_date,
                JournalEntry.entry_date <= to_date,
            )
        )
        if tenant_id is not None:
            bal_stmt = bal_stmt.where(JournalLine.tenant_id == tenant_id)
        pool_cents = int((await session.scalar(bal_stmt)) or 0)

        if pool_cents <= 0:
            run = CostAllocationRun(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                rule_id=rule.id,
                period_name=period_name.strip(),
                total_allocated_cents=0,
                journal_entry_id=None,
                executed_by_user_id=actor_user_id,
            )
            session.add(run)
            await session.flush()
            return {
                "run_id": str(run.id),
                "rule_code": rule.code,
                "period_name": run.period_name,
                "idempotent_replay": False,
                "total_allocated_cents": 0,
                "journal_entry_id": None,
                "allocations": [],
            }

        # Distribute pool_cents with exact cent conservation (remainder absorbed on last target)
        targets = rule.targets_json
        total_weight = sum(int(t.get("weight_bps", 0)) for t in targets) or len(targets)
        lines: list[JournalLineInput] = [
            JournalLineInput(
                account_code=rule.expense_account_code,
                debit_cents=0,
                credit_cents=pool_cents,
                tenant_id=tenant_id,
                cost_center_id=rule.source_cost_center_id,
                memo=f"Overhead allocation out ({rule.code} · {period_name})",
            )
        ]
        allocations: list[dict[str, Any]] = []
        allocated_so_far = 0
        for idx, t in enumerate(targets):
            target_cc_id = uuid.UUID(str(t["target_cost_center_id"]))
            if idx == len(targets) - 1:
                share = pool_cents - allocated_so_far
            else:
                w = int(t.get("weight_bps", 1))
                share = int(
                    (Decimal(pool_cents) * Decimal(w) / Decimal(total_weight)).quantize(
                        Decimal("1"), rounding=ROUND_HALF_UP
                    )
                )
            allocated_so_far += share
            if share > 0:
                lines.append(
                    JournalLineInput(
                        account_code=rule.expense_account_code,
                        debit_cents=share,
                        credit_cents=0,
                        tenant_id=tenant_id,
                        cost_center_id=target_cc_id,
                        memo=f"Allocated overhead ({rule.code} · {period_name})",
                    )
                )
            allocations.append({"target_cost_center_id": str(target_cc_id), "allocated_cents": share})

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"cost-alloc:{rule.id}:{period_name.strip()}",
            reference_type="COST_ALLOCATION",
            reference_id=rule.id,
            description_en=f"Overhead cost allocation {rule.code} for {period_name}",
            description_ar=f"توزيع التكاليف غير المباشرة {rule.code} للفترة {period_name}",
            lines=lines,
            entry_date=to_date,
            tenant_id=tenant_id,
            created_by_user_id=actor_user_id,
        )

        run = CostAllocationRun(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            rule_id=rule.id,
            period_name=period_name.strip(),
            total_allocated_cents=pool_cents,
            journal_entry_id=je.id,
            executed_by_user_id=actor_user_id,
        )
        session.add(run)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="COST_ALLOCATION_EXECUTED",
            entity_type="COST_ALLOCATION_RUN",
            entity_id=run.id,
            tenant_id=tenant_id,
            after_json={"rule_code": rule.code, "period_name": period_name, "total_allocated_cents": pool_cents},
            client_ip=client_ip,
        )
        return {
            "run_id": str(run.id),
            "rule_code": rule.code,
            "period_name": period_name,
            "idempotent_replay": False,
            "total_allocated_cents": pool_cents,
            "journal_entry_id": str(je.id),
            "allocations": allocations,
        }

    @staticmethod
    async def build_profitability_report(
        session: AsyncSession,
        *,
        from_date: date,
        to_date: date,
        dimension: str = "COST_CENTER",
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Compute Revenue, Direct Cost, Operating/Allocated Overhead, Gross & Net Profit by dimension."""
        dim = dimension.strip().upper()
        dim_col_map = {
            "COST_CENTER": JournalLine.cost_center_id,
            "CORRIDOR": JournalLine.corridor_code,
            "TRUCK": JournalLine.truck_id,
            "SHIPMENT": JournalLine.shipment_id,
            "TENDER": JournalLine.tender_ref,
        }
        if dim not in dim_col_map:
            raise ValueError(f"Unsupported dimension '{dim}'. Choose from {sorted(dim_col_map.keys())}.")
        dim_col = dim_col_map[dim]

        stmt = (
            select(
                dim_col.label("dim_key"),
                GlAccount.category,
                GlAccount.account_code,
                func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_dr"),
                func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_cr"),
            )
            .join(GlAccount, GlAccount.id == JournalLine.gl_account_id)
            .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
            .where(
                dim_col.is_not(None),
                GlAccount.category.in_([AccountCategory.REVENUE, AccountCategory.EXPENSE]),
                JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                JournalEntry.reference_type != "YEAR_END_CLOSE",
                JournalEntry.entry_date >= from_date,
                JournalEntry.entry_date <= to_date,
            )
            .group_by(dim_col, GlAccount.category, GlAccount.account_code)
        )
        if tenant_id is not None:
            stmt = stmt.where(JournalLine.tenant_id == tenant_id)

        rows = (await session.execute(stmt)).all()

        # Optional label lookup for COST_CENTER dimension
        cc_labels: dict[str, dict[str, str]] = {}
        if dim == "COST_CENTER":
            ccs = list((await session.scalars(select(CostCenter))).all())
            cc_labels = {
                str(c.id): {"code": c.code, "name_en": c.name_en, "name_ar": c.name_ar, "center_type": c.center_type}
                for c in ccs
            }

        buckets: dict[str, dict[str, Any]] = {}
        for r in rows:
            key = str(r.dim_key)
            b = buckets.setdefault(
                key,
                {
                    "dimension_key": key,
                    "label_code": cc_labels.get(key, {}).get("code", key),
                    "label_en": cc_labels.get(key, {}).get("name_en", key),
                    "label_ar": cc_labels.get(key, {}).get("name_ar", key),
                    "revenue_cents": 0,
                    "direct_cost_cents": 0,
                    "overhead_expense_cents": 0,
                },
            )
            dr = int(r.sum_dr or 0)
            cr = int(r.sum_cr or 0)
            if r.category == AccountCategory.REVENUE:
                b["revenue_cents"] += cr - dr
            elif r.account_code.startswith("5"):
                b["direct_cost_cents"] += dr - cr
            else:
                b["overhead_expense_cents"] += dr - cr

        items: list[dict[str, Any]] = []
        for b in sorted(buckets.values(), key=lambda x: x["label_code"]):
            rev = b["revenue_cents"]
            direct = b["direct_cost_cents"]
            oh = b["overhead_expense_cents"]
            gross = rev - direct
            net = gross - oh
            margin_pct = round((net / rev) * 100.0, 2) if rev > 0 else 0.0
            items.append(
                {
                    **b,
                    "gross_profit_cents": gross,
                    "net_profit_cents": net,
                    "net_margin_pct": margin_pct,
                }
            )

        return {
            "dimension": dim,
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "count": len(items),
            "total_revenue_cents": sum(i["revenue_cents"] for i in items),
            "total_direct_cost_cents": sum(i["direct_cost_cents"] for i in items),
            "total_overhead_expense_cents": sum(i["overhead_expense_cents"] for i in items),
            "total_net_profit_cents": sum(i["net_profit_cents"] for i in items),
            "items": items,
        }
