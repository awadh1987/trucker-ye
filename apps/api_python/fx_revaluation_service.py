"""Phase 2 — IAS 21 Period-End Unrealized FX Revaluation Engine."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    GL_ACCOUNTS_RECEIVABLE,
    GL_CARRIER_PAYABLES,
    GL_FX_CONVERSION_EXPENSE,
    GL_FX_GAIN_REVENUE,
    AccountingError,
    AccountingService,
    JournalLineInput,
)
from apps.api_python.currency_and_accounting_v2 import (
    MultiCurrencyFxService,
    local_minor_to_usd_cents,
)
from apps.api_python.models import (
    ApBill,
    ArInvoice,
    CurrencyCode,
    FxRevaluationLine,
    FxRevaluationRun,
)


class FxRevaluationService:
    """Computes and posts balanced IAS 21 unrealized FX gain/loss on open foreign monetary balances."""

    @staticmethod
    async def _collect_revaluation_items(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None = None,
    ) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []

        # Pre-aggregate previously posted unrealized FX diffs per (source_type, source_id)
        # BIZ-004: Prevent consecutive monthly revaluations from double-counting prior adjustments.
        prior_diff_map: dict[tuple[str, uuid.UUID], int] = {}
        prior_stmt = (
            select(
                FxRevaluationLine.source_type,
                FxRevaluationLine.source_id,
                FxRevaluationLine.unrealized_diff_cents,
            )
            .join(FxRevaluationRun, FxRevaluationRun.id == FxRevaluationLine.run_id)
            .where(FxRevaluationRun.status == "POSTED")
        )
        if tenant_id is not None:
            prior_stmt = prior_stmt.where(FxRevaluationRun.tenant_id == tenant_id)
        for stype, sid, p_diff in (await session.execute(prior_stmt)).all():
            key = (str(stype), sid)
            prior_diff_map[key] = prior_diff_map.get(key, 0) + int(p_diff or 0)

        # 1. Open foreign-currency AR Invoices (Asset: higher USD value = unrealized gain)
        ar_stmt = select(ArInvoice).where(
            ArInvoice.status.in_(["ISSUED", "PARTIALLY_PAID"]),
            ArInvoice.currency_code != CurrencyCode.USD,
        )
        if tenant_id is not None:
            ar_stmt = ar_stmt.where(ArInvoice.tenant_id == tenant_id)
        for inv in (await session.scalars(ar_stmt)).all():
            open_local = inv.total_local_minor - inv.paid_local_minor
            book_usd = inv.total_cents - inv.paid_cents
            if open_local <= 0 or book_usd <= 0:
                continue
            closing_fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, inv.currency_code)
            revalued_usd = local_minor_to_usd_cents(open_local, inv.currency_code, closing_fx.rate_per_usd)
            prior_adj = prior_diff_map.get(("AR_INVOICE", inv.id), 0)
            diff = (revalued_usd - book_usd) - prior_adj  # incremental unrealized gain/loss
            if diff != 0:
                items.append(
                    {
                        "source_type": "AR_INVOICE",
                        "source_id": inv.id,
                        "gl_account_code": GL_ACCOUNTS_RECEIVABLE,
                        "currency_code": inv.currency_code,
                        "open_local_minor": open_local,
                        "book_usd_cents": book_usd + prior_adj,
                        "closing_fx_rate": closing_fx.rate_per_usd,
                        "revalued_usd_cents": revalued_usd,
                        "unrealized_diff_cents": diff,
                        "is_asset": True,
                    }
                )

        # 2. Open foreign-currency AP Bills (Liability: lower USD value = unrealized gain)
        ap_stmt = select(ApBill).where(
            ApBill.status.in_(["APPROVED", "PARTIALLY_PAID"]),
            ApBill.currency_code != CurrencyCode.USD,
        )
        if tenant_id is not None:
            ap_stmt = ap_stmt.where(ApBill.tenant_id == tenant_id)
        for bill in (await session.scalars(ap_stmt)).all():
            open_local = bill.total_local_minor - bill.paid_local_minor
            book_usd = bill.total_cents - bill.paid_cents
            if open_local <= 0 or book_usd <= 0:
                continue
            closing_fx = await MultiCurrencyFxService.get_latest_rate_snapshot(session, bill.currency_code)
            revalued_usd = local_minor_to_usd_cents(open_local, bill.currency_code, closing_fx.rate_per_usd)
            prior_adj = prior_diff_map.get(("AP_BILL", bill.id), 0)
            diff = (book_usd - revalued_usd) - prior_adj  # incremental unrealized gain/loss
            if diff != 0:
                items.append(
                    {
                        "source_type": "AP_BILL",
                        "source_id": bill.id,
                        "gl_account_code": GL_CARRIER_PAYABLES,
                        "currency_code": bill.currency_code,
                        "open_local_minor": open_local,
                        "book_usd_cents": book_usd - prior_adj,
                        "closing_fx_rate": closing_fx.rate_per_usd,
                        "revalued_usd_cents": revalued_usd,
                        "unrealized_diff_cents": diff,
                        "is_asset": False,
                    }
                )

        return items

    @classmethod
    async def preview_period_end_revaluation(
        cls,
        session: AsyncSession,
        *,
        as_of_date: date,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Dry-run IAS 21 FX revaluation without posting any journal entry."""
        items = await cls._collect_revaluation_items(session, tenant_id=tenant_id)
        total_gain = sum(i["unrealized_diff_cents"] for i in items if i["unrealized_diff_cents"] > 0)
        total_loss = sum(-i["unrealized_diff_cents"] for i in items if i["unrealized_diff_cents"] < 0)
        return {
            "as_of_date": as_of_date.isoformat(),
            "status": "PREVIEW",
            "items_count": len(items),
            "total_unrealized_gain_cents": total_gain,
            "total_unrealized_loss_cents": total_loss,
            "net_unrealized_cents": total_gain - total_loss,
            "lines": [
                {
                    "source_type": i["source_type"],
                    "source_id": str(i["source_id"]),
                    "gl_account_code": i["gl_account_code"],
                    "currency_code": i["currency_code"].value,
                    "open_local_minor": i["open_local_minor"],
                    "book_usd_cents": i["book_usd_cents"],
                    "closing_fx_rate": str(i["closing_fx_rate"]),
                    "revalued_usd_cents": i["revalued_usd_cents"],
                    "unrealized_diff_cents": i["unrealized_diff_cents"],
                }
                for i in items
            ],
        }

    @classmethod
    async def post_period_end_revaluation(
        cls,
        session: AsyncSession,
        *,
        as_of_date: date,
        tenant_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Persist FxRevaluationRun and post a strictly balanced IAS 21 unrealized FX journal."""
        idem = idempotency_key or f"fx-reval:{tenant_id or 'platform'}:{as_of_date.isoformat()}"
        existing = await session.scalar(
            select(FxRevaluationRun).where(FxRevaluationRun.idempotency_key == idem)
        )
        if existing is not None:
            return {
                "run_id": str(existing.id),
                "status": existing.status,
                "total_unrealized_gain_cents": existing.total_unrealized_gain_cents,
                "total_unrealized_loss_cents": existing.total_unrealized_loss_cents,
                "journal_entry_id": str(existing.journal_entry_id) if existing.journal_entry_id else None,
            }

        items = await cls._collect_revaluation_items(session, tenant_id=tenant_id)
        if not items:
            raise AccountingError("No foreign-currency unrealized FX differences to revalue.")

        je_lines: list[JournalLineInput] = []
        total_gain = 0
        total_loss = 0

        for item in items:
            diff = item["unrealized_diff_cents"]
            abs_diff = abs(diff)
            if diff > 0:
                total_gain += abs_diff
                # Gain: DR Asset (or DR Liability to reduce it) / CR 4100 FX Gain
                je_lines.append(
                    JournalLineInput(
                        account_code=item["gl_account_code"],
                        debit_cents=abs_diff,
                        tenant_id=tenant_id,
                        memo=f"IAS 21 unrealized FX gain on {item['source_type']} {item['source_id']}",
                    )
                )
                je_lines.append(
                    JournalLineInput(
                        account_code=GL_FX_GAIN_REVENUE,
                        credit_cents=abs_diff,
                        tenant_id=tenant_id,
                        memo=f"Unrealized FX gain ({item['currency_code'].value})",
                    )
                )
            else:
                total_loss += abs_diff
                # Loss: DR 5100 FX Loss / CR Asset (or CR Liability to increase it)
                je_lines.append(
                    JournalLineInput(
                        account_code=GL_FX_CONVERSION_EXPENSE,
                        debit_cents=abs_diff,
                        tenant_id=tenant_id,
                        memo=f"Unrealized FX loss ({item['currency_code'].value})",
                    )
                )
                je_lines.append(
                    JournalLineInput(
                        account_code=item["gl_account_code"],
                        credit_cents=abs_diff,
                        tenant_id=tenant_id,
                        memo=f"IAS 21 unrealized FX loss on {item['source_type']} {item['source_id']}",
                    )
                )

        run = FxRevaluationRun(
            tenant_id=tenant_id,
            as_of_date=as_of_date,
            status="POSTED",
            total_unrealized_gain_cents=total_gain,
            total_unrealized_loss_cents=total_loss,
            created_by_user_id=actor_user_id,
            idempotency_key=idem,
        )
        session.add(run)
        await session.flush()

        for item in items:
            session.add(
                FxRevaluationLine(
                    run_id=run.id,
                    source_type=item["source_type"],
                    source_id=item["source_id"],
                    gl_account_code=item["gl_account_code"],
                    currency_code=item["currency_code"],
                    open_local_minor=item["open_local_minor"],
                    book_usd_cents=item["book_usd_cents"],
                    closing_fx_rate=item["closing_fx_rate"],
                    revalued_usd_cents=item["revalued_usd_cents"],
                    unrealized_diff_cents=item["unrealized_diff_cents"],
                )
            )

        je = await AccountingService.post_journal_entry(
            session,
            idempotency_key=f"je:{idem}",
            reference_type="FX_REVALUATION",
            reference_id=run.id,
            description_en=f"IAS 21 Period-End FX Revaluation as of {as_of_date.isoformat()}",
            description_ar=f"إعادة تقييم فروقات العملة غير المحققة بتاريخ {as_of_date.isoformat()}",
            created_by_user_id=actor_user_id,
            entry_date=as_of_date,
            tenant_id=tenant_id,
            allow_control_account_posting=True,
            lines=je_lines,
        )
        run.journal_entry_id = je.id
        await session.flush()

        return {
            "run_id": str(run.id),
            "as_of_date": as_of_date.isoformat(),
            "status": run.status,
            "total_unrealized_gain_cents": total_gain,
            "total_unrealized_loss_cents": total_loss,
            "journal_entry_id": str(je.id),
            "entry_number": je.entry_number,
        }
