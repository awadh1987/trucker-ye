"""Trucker OS (trucker-ye.online) — Phase 5 Multi-Company Consolidation & IAS 21 CTA Engine.

Implements:
- Consolidation group & subsidiary entity registry (functional currency + ownership %)
- Local-to-Group Chart of Accounts mapping (`group_coa_mappings`)
- Intercompany billing (mirror DR 1160 / CR 4090 & DR 5090 / CR 2050) and exact auto-matching
- Automated intercompany elimination entries (`4090`/`5090` and `2050`/`1160` -> exact 0)
- IAS 21 Multi-Currency Subsidiary Translation (Closing BS, Average P&L, Historical Equity)
  booking exact Cumulative Translation Adjustment (CTA) to GL `3100` (OCI) so Consolidated A = L + E + CTA
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import AccountingService, JournalLineInput
from apps.api_python.journal_approval_service import record_audit_log
from apps.api_python.models import (
    AccountCategory,
    ConsolidationGroup,
    ConsolidationGroupEntity,
    ConsolidationRun,
    CurrencyCode,
    GlAccount,
    GroupCoaMapping,
    IntercompanyTransaction,
    JournalEntry,
    JournalLine,
    JournalStatus,
)


def _scale_by_fx_ratio(amount_cents: int, fx_ratio: Decimal) -> int:
    """Translate integer cents by a Decimal FX ratio using ROUND_HALF_UP."""
    if amount_cents == 0 or fx_ratio == Decimal("1"):
        return amount_cents
    return int((Decimal(amount_cents) * fx_ratio).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


class ConsolidationService:
    """Multi-company consolidation, intercompany matching/eliminations, and IAS 21 CTA engine."""

    @staticmethod
    async def create_group(
        session: AsyncSession,
        *,
        code: str,
        name_en: str,
        name_ar: str,
        reporting_currency: CurrencyCode = CurrencyCode.USD,
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        grp = ConsolidationGroup(
            id=uuid.uuid4(),
            code=code.strip().upper(),
            name_en=name_en.strip(),
            name_ar=name_ar.strip(),
            reporting_currency=reporting_currency,
            is_active=True,
        )
        session.add(grp)
        await session.flush()
        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="CONSOLIDATION_GROUP_CREATED",
            entity_type="CONSOLIDATION_GROUP",
            entity_id=grp.id,
            after_json={"code": grp.code, "reporting_currency": grp.reporting_currency.value},
            client_ip=client_ip,
        )
        return {
            "id": str(grp.id),
            "code": grp.code,
            "name_en": grp.name_en,
            "name_ar": grp.name_ar,
            "reporting_currency": grp.reporting_currency.value,
        }

    @staticmethod
    async def list_groups(session: AsyncSession) -> list[dict[str, Any]]:
        groups = list(
            (
                await session.scalars(
                    select(ConsolidationGroup)
                    .where(ConsolidationGroup.is_active.is_(True))
                    .order_by(ConsolidationGroup.code.asc())
                )
            ).all()
        )
        out: list[dict[str, Any]] = []
        for g in groups:
            ents = list(
                (
                    await session.scalars(
                        select(ConsolidationGroupEntity).where(
                            ConsolidationGroupEntity.group_id == g.id,
                            ConsolidationGroupEntity.is_active.is_(True),
                        )
                    )
                ).all()
            )
            out.append(
                {
                    "id": str(g.id),
                    "code": g.code,
                    "name_en": g.name_en,
                    "name_ar": g.name_ar,
                    "reporting_currency": g.reporting_currency.value,
                    "entities": [
                        {
                            "id": str(e.id),
                            "tenant_id": str(e.tenant_id),
                            "entity_name": e.entity_name,
                            "functional_currency": e.functional_currency.value,
                            "ownership_pct_bps": e.ownership_pct_bps,
                            "consolidation_method": e.consolidation_method,
                            "is_parent": bool(e.is_parent),
                        }
                        for e in ents
                    ],
                }
            )
        return out

    @staticmethod
    async def add_entity(
        session: AsyncSession,
        *,
        group_id: uuid.UUID,
        tenant_id: uuid.UUID,
        entity_name: str,
        functional_currency: CurrencyCode = CurrencyCode.USD,
        ownership_pct_bps: int = 10000,
        consolidation_method: str = "FULL",
        is_parent: bool = False,
    ) -> dict[str, Any]:
        grp = await session.scalar(select(ConsolidationGroup).where(ConsolidationGroup.id == group_id))
        if grp is None:
            raise ValueError(f"Consolidation group {group_id} not found.")
        ent = ConsolidationGroupEntity(
            id=uuid.uuid4(),
            group_id=group_id,
            tenant_id=tenant_id,
            entity_name=entity_name.strip(),
            functional_currency=functional_currency,
            ownership_pct_bps=ownership_pct_bps,
            consolidation_method=consolidation_method.strip().upper(),
            is_parent=is_parent,
            is_active=True,
        )
        session.add(ent)
        await session.flush()
        return {
            "id": str(ent.id),
            "group_id": str(ent.group_id),
            "tenant_id": str(ent.tenant_id),
            "entity_name": ent.entity_name,
            "functional_currency": ent.functional_currency.value,
            "ownership_pct_bps": ent.ownership_pct_bps,
            "is_parent": bool(ent.is_parent),
        }

    @staticmethod
    async def upsert_coa_mapping(
        session: AsyncSession,
        *,
        group_id: uuid.UUID,
        local_account_code: str,
        group_account_code: str,
        group_account_name_en: str,
        group_account_name_ar: str,
        eliminate_on_consolidation: bool = False,
    ) -> dict[str, Any]:
        existing = await session.scalar(
            select(GroupCoaMapping).where(
                GroupCoaMapping.group_id == group_id,
                GroupCoaMapping.local_account_code == local_account_code.strip(),
            )
        )
        if existing is None:
            m = GroupCoaMapping(
                id=uuid.uuid4(),
                group_id=group_id,
                local_account_code=local_account_code.strip(),
                group_account_code=group_account_code.strip(),
                group_account_name_en=group_account_name_en.strip(),
                group_account_name_ar=group_account_name_ar.strip(),
                eliminate_on_consolidation=eliminate_on_consolidation,
            )
            session.add(m)
        else:
            existing.group_account_code = group_account_code.strip()
            existing.group_account_name_en = group_account_name_en.strip()
            existing.group_account_name_ar = group_account_name_ar.strip()
            existing.eliminate_on_consolidation = eliminate_on_consolidation
            m = existing
        await session.flush()
        return {
            "id": str(m.id),
            "local_account_code": m.local_account_code,
            "group_account_code": m.group_account_code,
            "group_account_name_en": m.group_account_name_en,
            "eliminate_on_consolidation": bool(m.eliminate_on_consolidation),
        }

    @staticmethod
    async def create_intercompany_transaction(
        session: AsyncSession,
        *,
        group_id: uuid.UUID,
        reference_code: str,
        seller_tenant_id: uuid.UUID,
        buyer_tenant_id: uuid.UUID,
        tx_date: date,
        amount_cents: int,
        buyer_recorded_cents: int | None = None,
        currency_code: CurrencyCode = CurrencyCode.USD,
        description: str = "",
        post_mirror_journals: bool = True,
        actor_user_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        if seller_tenant_id == buyer_tenant_id:
            raise ValueError("seller_tenant_id and buyer_tenant_id must be distinct entities.")
        if amount_cents <= 0:
            raise ValueError("amount_cents must be > 0.")

        member_ids = set(
            (
                await session.scalars(
                    select(ConsolidationGroupEntity.tenant_id).where(
                        ConsolidationGroupEntity.group_id == group_id,
                        ConsolidationGroupEntity.is_active.is_(True),
                    )
                )
            ).all()
        )
        if seller_tenant_id not in member_ids or buyer_tenant_id not in member_ids:
            raise PermissionError(
                "Both seller_tenant_id and buyer_tenant_id must be active members of the consolidation group."
            )

        ic_id = uuid.uuid4()
        seller_je_id: uuid.UUID | None = None
        buyer_je_id: uuid.UUID | None = None
        buyer_amt = amount_cents if buyer_recorded_cents is None else int(buyer_recorded_cents)

        if post_mirror_journals:
            s_je = await AccountingService.post_journal_entry(
                session,
                idempotency_key=f"ic-seller:{group_id}:{reference_code.strip()}",
                reference_type="INTERCOMPANY_BILLING",
                reference_id=ic_id,
                description_en=f"Intercompany billing {reference_code} (Seller)",
                description_ar=f"فوترة بين الشركات الشقيقة {reference_code} (البائع)",
                entry_date=tx_date,
                tenant_id=seller_tenant_id,
                created_by_user_id=actor_user_id,
                lines=[
                    JournalLineInput(account_code="1160", debit_cents=amount_cents, credit_cents=0, tenant_id=seller_tenant_id, memo=f"IC Due From ({reference_code})"),
                    JournalLineInput(account_code="4090", debit_cents=0, credit_cents=amount_cents, tenant_id=seller_tenant_id, memo=f"IC Revenue ({reference_code})"),
                ],
            )
            seller_je_id = s_je.id

            if buyer_amt > 0:
                b_je = await AccountingService.post_journal_entry(
                    session,
                    idempotency_key=f"ic-buyer:{group_id}:{reference_code.strip()}",
                    reference_type="INTERCOMPANY_BILLING",
                    reference_id=ic_id,
                    description_en=f"Intercompany charge {reference_code} (Buyer)",
                    description_ar=f"قيد تكلفة بين الشركات الشقيقة {reference_code} (المشتري)",
                    entry_date=tx_date,
                    tenant_id=buyer_tenant_id,
                    created_by_user_id=actor_user_id,
                    lines=[
                        JournalLineInput(account_code="5090", debit_cents=buyer_amt, credit_cents=0, tenant_id=buyer_tenant_id, memo=f"IC Cost ({reference_code})"),
                        JournalLineInput(account_code="2050", debit_cents=0, credit_cents=buyer_amt, tenant_id=buyer_tenant_id, memo=f"IC Due To ({reference_code})"),
                    ],
                )
                buyer_je_id = b_je.id

        tx = IntercompanyTransaction(
            id=ic_id,
            group_id=group_id,
            reference_code=reference_code.strip().upper(),
            seller_tenant_id=seller_tenant_id,
            buyer_tenant_id=buyer_tenant_id,
            tx_date=tx_date,
            amount_cents=amount_cents,
            buyer_recorded_cents=buyer_amt,
            currency_code=currency_code,
            status="OPEN",
            seller_journal_id=seller_je_id,
            buyer_journal_id=buyer_je_id,
            description=description.strip()[:240],
        )
        session.add(tx)
        await session.flush()
        return {
            "id": str(tx.id),
            "reference_code": tx.reference_code,
            "status": tx.status,
            "amount_cents": int(tx.amount_cents),
            "buyer_recorded_cents": int(tx.buyer_recorded_cents or 0),
            "seller_journal_id": str(seller_je_id) if seller_je_id else None,
            "buyer_journal_id": str(buyer_je_id) if buyer_je_id else None,
        }

    @staticmethod
    async def auto_match_intercompany(
        session: AsyncSession,
        *,
        group_id: uuid.UUID,
    ) -> dict[str, Any]:
        """Match OPEN intercompany transactions with 0-cent tolerance; flag mismatches as DISPUTED."""
        txs = list(
            (
                await session.scalars(
                    select(IntercompanyTransaction).where(
                        IntercompanyTransaction.group_id == group_id,
                        IntercompanyTransaction.status == "OPEN",
                    )
                )
            ).all()
        )
        matched = 0
        disputed = 0
        discrepancies: list[dict[str, Any]] = []
        for tx in txs:
            if tx.buyer_recorded_cents is not None and int(tx.buyer_recorded_cents) == int(tx.amount_cents):
                tx.status = "MATCHED"
                matched += 1
            else:
                tx.status = "DISPUTED"
                disputed += 1
                discrepancies.append(
                    {
                        "id": str(tx.id),
                        "reference_code": tx.reference_code,
                        "seller_cents": int(tx.amount_cents),
                        "buyer_cents": int(tx.buyer_recorded_cents or 0),
                        "discrepancy_cents": int(tx.amount_cents) - int(tx.buyer_recorded_cents or 0),
                    }
                )
        await session.flush()
        return {
            "group_id": str(group_id),
            "matched_count": matched,
            "disputed_count": disputed,
            "discrepancies": discrepancies,
        }

    @classmethod
    async def run_consolidation(
        cls,
        session: AsyncSession,
        *,
        group_id: uuid.UUID,
        period_name: str,
        as_of_date: date,
        closing_fx_ratios: dict[str, str] | None = None,
        average_fx_ratios: dict[str, str] | None = None,
        historical_equity_ratios: dict[str, str] | None = None,
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Execute Group COA roll-up, IAS 21 multi-currency translation + CTA (3100), and IC eliminations."""
        grp = await session.scalar(select(ConsolidationGroup).where(ConsolidationGroup.id == group_id))
        if grp is None:
            raise ValueError(f"Consolidation group {group_id} not found.")

        existing_run = await session.scalar(
            select(ConsolidationRun).where(
                ConsolidationRun.group_id == group_id,
                ConsolidationRun.period_name == period_name.strip(),
            )
        )
        if existing_run is not None:
            return {
                "run_id": str(existing_run.id),
                "group_code": grp.code,
                "period_name": existing_run.period_name,
                "idempotent_replay": True,
                "is_balanced": bool(existing_run.is_balanced),
                "total_assets_cents": int(existing_run.total_assets_cents),
                "total_liabilities_cents": int(existing_run.total_liabilities_cents),
                "total_equity_cents": int(existing_run.total_equity_cents),
                "cta_total_cents": int(existing_run.cta_total_cents),
                "eliminations_count": int(existing_run.eliminations_count),
                "consolidated_tb": existing_run.consolidated_tb_json,
                "eliminations": existing_run.eliminations_json,
            }

        entities = list(
            (
                await session.scalars(
                    select(ConsolidationGroupEntity).where(
                        ConsolidationGroupEntity.group_id == group_id,
                        ConsolidationGroupEntity.is_active.is_(True),
                    )
                )
            ).all()
        )
        mappings = {
            m.local_account_code: m
            for m in (
                await session.scalars(
                    select(GroupCoaMapping).where(GroupCoaMapping.group_id == group_id)
                )
            ).all()
        }

        closing_map = {k.upper(): Decimal(str(v)) for k, v in (closing_fx_ratios or {}).items()}
        avg_map = {k.upper(): Decimal(str(v)) for k, v in (average_fx_ratios or {}).items()}
        hist_map = {k.upper(): Decimal(str(v)) for k, v in (historical_equity_ratios or {}).items()}

        # Consolidated Trial Balance bucketed by Group COA code
        group_tb: dict[str, dict[str, Any]] = {}
        cta_total_cents = 0

        for ent in entities:
            fcurr = ent.functional_currency.value
            close_r = closing_map.get(fcurr, Decimal("1"))
            avg_r = avg_map.get(fcurr, close_r)
            hist_r = hist_map.get(fcurr, close_r)

            stmt = (
                select(
                    GlAccount.account_code,
                    GlAccount.name_en,
                    GlAccount.name_ar,
                    GlAccount.category,
                    func.coalesce(func.sum(JournalLine.debit_cents), 0).label("sum_dr"),
                    func.coalesce(func.sum(JournalLine.credit_cents), 0).label("sum_cr"),
                )
                .join(JournalLine, JournalLine.gl_account_id == GlAccount.id)
                .join(JournalEntry, JournalEntry.id == JournalLine.journal_entry_id)
                .where(
                    JournalLine.tenant_id == ent.tenant_id,
                    JournalEntry.status.in_([JournalStatus.POSTED, JournalStatus.REVERSED]),
                    JournalEntry.entry_date <= as_of_date,
                )
                .group_by(GlAccount.account_code, GlAccount.name_en, GlAccount.name_ar, GlAccount.category)
            )
            rows = (await session.execute(stmt)).all()

            ent_assets = 0
            ent_liabs = 0
            ent_equity = 0
            ent_rev = 0
            ent_exp = 0

            for r in rows:
                dr = int(r.sum_dr or 0)
                cr = int(r.sum_cr or 0)
                cat = r.category
                signed_local = (dr - cr) if cat in {AccountCategory.ASSET, AccountCategory.EXPENSE} else (cr - dr)
                if signed_local == 0:
                    continue

                if cat in {AccountCategory.ASSET, AccountCategory.LIABILITY}:
                    translated = _scale_by_fx_ratio(signed_local, close_r)
                elif cat in {AccountCategory.REVENUE, AccountCategory.EXPENSE}:
                    translated = _scale_by_fx_ratio(signed_local, avg_r)
                else:
                    translated = _scale_by_fx_ratio(signed_local, hist_r)

                if cat == AccountCategory.ASSET:
                    ent_assets += translated
                elif cat == AccountCategory.LIABILITY:
                    ent_liabs += translated
                elif cat == AccountCategory.EQUITY:
                    ent_equity += translated
                elif cat == AccountCategory.REVENUE:
                    ent_rev += translated
                else:
                    ent_exp += translated

                mapped = mappings.get(r.account_code)
                g_code = mapped.group_account_code if mapped else r.account_code
                g_en = mapped.group_account_name_en if mapped else r.name_en
                g_ar = mapped.group_account_name_ar if mapped else r.name_ar

                bucket = group_tb.setdefault(
                    g_code,
                    {
                        "group_account_code": g_code,
                        "name_en": g_en,
                        "name_ar": g_ar,
                        "category": cat.value,
                        "balance_cents": 0,
                    },
                )
                bucket["balance_cents"] += translated

            # IAS 21 CTA for this entity = Translated Assets - (Translated Liabilities + Equity + Net Income)
            ent_cta = ent_assets - (ent_liabs + ent_equity + (ent_rev - ent_exp))
            cta_total_cents += ent_cta

        if cta_total_cents != 0:
            cta_bucket = group_tb.setdefault(
                "3100",
                {
                    "group_account_code": "3100",
                    "name_en": "Cumulative Translation Adjustment — OCI (IAS 21 CTA)",
                    "name_ar": "احتياطي فروقات ترجمة العملات (IAS 21 CTA)",
                    "category": "EQUITY",
                    "balance_cents": 0,
                },
            )
            cta_bucket["balance_cents"] += cta_total_cents

        # Automated Intercompany Eliminations for all MATCHED or previously ELIMINATED transactions <= as_of_date
        # BIZ-004: Keep ELIMINATED rows included so subsequent consolidation runs do not re-inflate IC balances.
        matched_ics = list(
            (
                await session.scalars(
                    select(IntercompanyTransaction).where(
                        IntercompanyTransaction.group_id == group_id,
                        IntercompanyTransaction.status.in_(["MATCHED", "ELIMINATED"]),
                        IntercompanyTransaction.tx_date <= as_of_date,
                    )
                )
            ).all()
        )
        eliminations_json: list[dict[str, Any]] = []
        for tx in matched_ics:
            amt = int(tx.amount_cents)
            # Map IC codes through Group COA if mapped
            c_1160 = mappings["1160"].group_account_code if "1160" in mappings else "1160"
            c_2050 = mappings["2050"].group_account_code if "2050" in mappings else "2050"
            c_4090 = mappings["4090"].group_account_code if "4090" in mappings else "4090"
            c_5090 = mappings["5090"].group_account_code if "5090" in mappings else "5090"

            if c_4090 in group_tb:
                group_tb[c_4090]["balance_cents"] -= amt
            if c_5090 in group_tb:
                group_tb[c_5090]["balance_cents"] -= amt
            if c_2050 in group_tb:
                group_tb[c_2050]["balance_cents"] -= amt
            if c_1160 in group_tb:
                group_tb[c_1160]["balance_cents"] -= amt

            tx.status = "ELIMINATED"
            eliminations_json.append(
                {
                    "intercompany_tx_id": str(tx.id),
                    "reference_code": tx.reference_code,
                    "eliminated_amount_cents": amt,
                    "entries": [
                        {"debit": c_4090, "credit": c_5090, "amount_cents": amt},
                        {"debit": c_2050, "credit": c_1160, "amount_cents": amt},
                    ],
                }
            )

        tb_list = sorted(group_tb.values(), key=lambda x: x["group_account_code"])
        total_assets = sum(x["balance_cents"] for x in tb_list if x["category"] == "ASSET")
        total_liabs = sum(x["balance_cents"] for x in tb_list if x["category"] == "LIABILITY")
        total_eq_direct = sum(x["balance_cents"] for x in tb_list if x["category"] == "EQUITY")
        total_rev = sum(x["balance_cents"] for x in tb_list if x["category"] == "REVENUE")
        total_exp = sum(x["balance_cents"] for x in tb_list if x["category"] == "EXPENSE")
        total_equity = total_eq_direct + (total_rev - total_exp)
        is_balanced = total_assets == (total_liabs + total_equity)

        run = ConsolidationRun(
            id=uuid.uuid4(),
            group_id=group_id,
            period_name=period_name.strip(),
            as_of_date=as_of_date,
            reporting_currency=grp.reporting_currency,
            total_assets_cents=total_assets,
            total_liabilities_cents=total_liabs,
            total_equity_cents=total_equity,
            cta_total_cents=cta_total_cents,
            eliminations_count=len(eliminations_json),
            is_balanced=is_balanced,
            consolidated_tb_json=tb_list,
            eliminations_json=eliminations_json,
            executed_by_user_id=actor_user_id,
        )
        session.add(run)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="CONSOLIDATION_RUN_EXECUTED",
            entity_type="CONSOLIDATION_RUN",
            entity_id=run.id,
            after_json={
                "group_code": grp.code,
                "period_name": period_name,
                "cta_total_cents": cta_total_cents,
                "eliminations_count": len(eliminations_json),
                "is_balanced": is_balanced,
            },
            client_ip=client_ip,
        )
        return {
            "run_id": str(run.id),
            "group_code": grp.code,
            "period_name": period_name,
            "idempotent_replay": False,
            "is_balanced": is_balanced,
            "total_assets_cents": total_assets,
            "total_liabilities_cents": total_liabs,
            "total_equity_cents": total_equity,
            "cta_total_cents": cta_total_cents,
            "eliminations_count": len(eliminations_json),
            "consolidated_tb": tb_list,
            "eliminations": eliminations_json,
        }
