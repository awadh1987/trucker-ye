"""Trucker OS (trucker-ye.online) — Phase 5 Transactional Outbox, Idempotent Consumers & DLQ Service.

Reliably bridges operational submodules to the PostgreSQL US GAAP General Ledger:
- TENDER_AWARD_ACCRUAL      -> DR 5010 / CR 2000 (tagged with tender_ref & cost_center_id)
- CUSTOMS_DUTY_CLEARED      -> DR 5020 / CR 2200 or 1000 (tagged with shipment_id & corridor_code)
- EPOD_DELIVERY_REVENUE     -> DR 1100 or 2100 / CR 4010|4020 (+ optional CR 2200 VAT)
- FUEL_ADVANCE_DISBURSED    -> Hard 40% cap check; DR 1150 / CR 1010 (tagged with shipment_id & truck_id)
- PAYROLL_RUN_POSTED        -> IAS 19 DR 6300 / CR 2220 (+ optional CR 2210 WHT / CR 1000 net cash)

Includes exponential-backoff retries, per-attempt delivery logs, Dead-Letter Queue (DLQ), and audited replay.
"""

from __future__ import annotations

import time
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import AccountingService, JournalLineInput
from apps.api_python.journal_approval_service import record_audit_log
from apps.api_python.models import (
    AccountingOutboxDelivery,
    AccountingOutboxEvent,
)

SUPPORTED_OUTBOX_EVENTS = frozenset(
    {
        "TENDER_AWARD_ACCRUAL",
        "CUSTOMS_DUTY_CLEARED",
        "EPOD_DELIVERY_REVENUE",
        "FUEL_ADVANCE_DISBURSED",
        "PAYROLL_RUN_POSTED",
    }
)


def _parse_opt_uuid(val: Any) -> uuid.UUID | None:
    if not val:
        return None
    return uuid.UUID(str(val))


def _parse_entry_date(val: Any) -> date:
    if isinstance(val, date):
        return val
    if isinstance(val, str) and val.strip():
        return date.fromisoformat(val.strip()[:10])
    return datetime.now(timezone.utc).date()


class OutboxAccountingService:
    """Durable transactional outbox with idempotent consumers, retry backoff & DLQ."""

    @staticmethod
    def _serialize_event(ev: AccountingOutboxEvent) -> dict[str, Any]:
        return {
            "id": str(ev.id),
            "tenant_id": str(ev.tenant_id) if ev.tenant_id else None,
            "idempotency_key": ev.idempotency_key,
            "event_type": ev.event_type,
            "aggregate_type": ev.aggregate_type,
            "aggregate_id": ev.aggregate_id,
            "status": ev.status,
            "retry_count": int(ev.retry_count),
            "max_retries": int(ev.max_retries),
            "next_retry_at": ev.next_retry_at.isoformat(),
            "last_error": ev.last_error,
            "journal_entry_id": str(ev.journal_entry_id) if ev.journal_entry_id else None,
            "processed_at": ev.processed_at.isoformat() if ev.processed_at else None,
            "created_at": ev.created_at.isoformat(),
        }

    @classmethod
    async def enqueue_event(
        cls,
        session: AsyncSession,
        *,
        idempotency_key: str,
        event_type: str,
        aggregate_type: str,
        aggregate_id: str,
        payload: dict[str, Any],
        tenant_id: uuid.UUID | None = None,
        max_retries: int = 5,
    ) -> dict[str, Any]:
        """Idempotently enqueue an accounting outbox event inside the caller's DB transaction."""
        existing = await session.scalar(
            select(AccountingOutboxEvent).where(
                AccountingOutboxEvent.idempotency_key == idempotency_key.strip()
            )
        )
        if existing is not None:
            out = cls._serialize_event(existing)
            out["idempotent_replay"] = True
            return out

        et = event_type.strip().upper()
        if et not in SUPPORTED_OUTBOX_EVENTS:
            raise ValueError(f"Unsupported event_type '{et}'. Must be one of {sorted(SUPPORTED_OUTBOX_EVENTS)}.")

        ev = AccountingOutboxEvent(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            idempotency_key=idempotency_key.strip(),
            event_type=et,
            aggregate_type=aggregate_type.strip().upper(),
            aggregate_id=str(aggregate_id).strip(),
            payload_json=payload,
            status="PENDING",
            retry_count=0,
            max_retries=max(1, int(max_retries)),
            next_retry_at=datetime.now(timezone.utc),
        )
        session.add(ev)
        await session.flush()
        out = cls._serialize_event(ev)
        out["idempotent_replay"] = False
        return out

    @staticmethod
    def _build_consumer_journal_spec(ev: AccountingOutboxEvent) -> tuple[str, str, date, list[JournalLineInput]]:
        p = ev.payload_json or {}
        et = ev.event_type
        edate = _parse_entry_date(p.get("entry_date"))
        cc_id = _parse_opt_uuid(p.get("cost_center_id"))
        truck_id = _parse_opt_uuid(p.get("truck_id"))
        ship_id = _parse_opt_uuid(p.get("shipment_id"))
        corridor = str(p.get("corridor_code") or "").strip().upper() or None
        tender_ref = str(p.get("tender_ref") or "").strip() or None
        tid = ev.tenant_id

        if et == "TENDER_AWARD_ACCRUAL":
            amt = int(p.get("award_amount_cents") or 0)
            if amt <= 0:
                raise ValueError("TENDER_AWARD_ACCRUAL requires award_amount_cents > 0.")
            return (
                f"Tender award accrual ({tender_ref or ev.aggregate_id})",
                f"استحقاق ترسية مناقصة ({tender_ref or ev.aggregate_id})",
                edate,
                [
                    JournalLineInput(account_code="5010", debit_cents=amt, credit_cents=0, tenant_id=tid, cost_center_id=cc_id, tender_ref=tender_ref or ev.aggregate_id, memo="Tender linehaul accrual"),
                    JournalLineInput(account_code="2000", debit_cents=0, credit_cents=amt, tenant_id=tid, cost_center_id=cc_id, tender_ref=tender_ref or ev.aggregate_id, memo="Carrier AP accrual"),
                ],
            )

        if et == "CUSTOMS_DUTY_CLEARED":
            amt = int(p.get("duty_and_fee_cents") or 0)
            if amt <= 0:
                raise ValueError("CUSTOMS_DUTY_CLEARED requires duty_and_fee_cents > 0.")
            credit_acct = "1000" if bool(p.get("paid_in_cash", False)) else "2200"
            return (
                f"Customs duty & clearance ({ev.aggregate_id})",
                f"رسوم وتخليص جمركي ({ev.aggregate_id})",
                edate,
                [
                    JournalLineInput(account_code="5020", debit_cents=amt, credit_cents=0, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, corridor_code=corridor, memo="Customs duty & port clearance"),
                    JournalLineInput(account_code=credit_acct, debit_cents=0, credit_cents=amt, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, corridor_code=corridor, memo="Customs payable / cash"),
                ],
            )

        if et == "EPOD_DELIVERY_REVENUE":
            net_rev = int(p.get("revenue_cents") or 0)
            vat_cents = int(p.get("vat_cents") or 0)
            if net_rev <= 0 or vat_cents < 0:
                raise ValueError("EPOD_DELIVERY_REVENUE requires revenue_cents > 0 and vat_cents >= 0.")
            debit_acct = str(p.get("debit_account_code") or "1100").strip()
            rev_acct = str(p.get("revenue_account_code") or "4010").strip()
            if debit_acct not in {"1100", "1000"}:
                raise ValueError(
                    f"EPOD_DELIVERY_REVENUE debit_account_code '{debit_acct}' is not allowlisted (use 1100 or 1000)."
                )
            if rev_acct not in {"4010", "4020", "4030", "4090"}:
                raise ValueError(
                    f"EPOD_DELIVERY_REVENUE revenue_account_code '{rev_acct}' is not allowlisted."
                )
            total_dr = net_rev + vat_cents
            lines = [
                JournalLineInput(account_code=debit_acct, debit_cents=total_dr, credit_cents=0, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, corridor_code=corridor, truck_id=truck_id, memo="ePOD verified freight receivable"),
                JournalLineInput(account_code=rev_acct, debit_cents=0, credit_cents=net_rev, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, corridor_code=corridor, truck_id=truck_id, memo="IFRS 15 POD freight revenue"),
            ]
            if vat_cents > 0:
                lines.append(
                    JournalLineInput(account_code="2200", debit_cents=0, credit_cents=vat_cents, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, memo="Output VAT on freight")
                )
            return (
                f"ePOD verified freight revenue ({ev.aggregate_id})",
                f"إثبات إيراد شحن بعد توثيق التسليم ({ev.aggregate_id})",
                edate,
                lines,
            )

        if et == "FUEL_ADVANCE_DISBURSED":
            gross = int(p.get("gross_freight_cents") or 0)
            adv = int(p.get("advance_cents") or 0)
            if gross <= 0 or adv <= 0:
                raise ValueError("FUEL_ADVANCE_DISBURSED requires positive gross_freight_cents and advance_cents.")
            if adv * 100 > gross * 40:
                raise ValueError(
                    f"40% Fuel Advance Cap Violation: advance={adv} exceeds 40% of gross={gross}."
                )
            return (
                f"40%-capped fuel advance disbursement ({ev.aggregate_id})",
                f"صرف سلفة وقود ضمن سقف 40% ({ev.aggregate_id})",
                edate,
                [
                    JournalLineInput(account_code="1150", debit_cents=adv, credit_cents=0, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, truck_id=truck_id, memo="Fuel advance receivable"),
                    JournalLineInput(account_code="1010", debit_cents=0, credit_cents=adv, tenant_id=tid, cost_center_id=cc_id, shipment_id=ship_id, truck_id=truck_id, memo="Escrow trust cash disbursement"),
                ],
            )

        if et == "PAYROLL_RUN_POSTED":
            gross_wages = int(p.get("gross_wages_cents") or 0)
            eosb_cents = int(p.get("eosb_accrual_cents") or 0)
            wht_cents = int(p.get("wht_cents") or 0)
            paid_now = bool(p.get("paid_immediately", False))
            total_exp = gross_wages + eosb_cents
            if total_exp <= 0 or wht_cents < 0 or wht_cents > gross_wages:
                raise ValueError("PAYROLL_RUN_POSTED requires valid positive wages/EOSB and wht <= gross_wages.")
            net_pay = gross_wages - wht_cents
            lines = [
                JournalLineInput(account_code="6300", debit_cents=total_exp, credit_cents=0, tenant_id=tid, cost_center_id=cc_id, truck_id=truck_id, memo="Fleet wages & IAS 19 EOSB"),
            ]
            if wht_cents > 0:
                lines.append(
                    JournalLineInput(account_code="2210", debit_cents=0, credit_cents=wht_cents, tenant_id=tid, cost_center_id=cc_id, memo="Payroll WHT payable")
                )
            if paid_now and net_pay > 0:
                lines.append(
                    JournalLineInput(account_code="1000", debit_cents=0, credit_cents=net_pay, tenant_id=tid, cost_center_id=cc_id, truck_id=truck_id, memo="Net driver payroll cash disbursement")
                )
                if eosb_cents > 0:
                    lines.append(
                        JournalLineInput(account_code="2220", debit_cents=0, credit_cents=eosb_cents, tenant_id=tid, cost_center_id=cc_id, memo="IAS 19 EOSB indemnity accrual")
                    )
            else:
                accrued_total = net_pay + eosb_cents
                if accrued_total > 0:
                    lines.append(
                        JournalLineInput(account_code="2220", debit_cents=0, credit_cents=accrued_total, tenant_id=tid, cost_center_id=cc_id, truck_id=truck_id, memo="Accrued payroll & EOSB payable")
                    )
            return (
                f"Fleet payroll & EOSB run ({ev.aggregate_id})",
                f"قيد رواتب السائقين ومكافأة نهاية الخدمة ({ev.aggregate_id})",
                edate,
                lines,
            )

        raise ValueError(f"No consumer registered for event_type '{et}'.")

    @classmethod
    async def process_pending_batch(
        cls,
        session: AsyncSession,
        *,
        batch_size: int = 50,
        ignore_schedule: bool = False,
        tenant_id: uuid.UUID | None = None,
        only_event_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Process due PENDING outbox events with exponential retry backoff and DLQ transition."""
        now = datetime.now(timezone.utc)
        stmt = select(AccountingOutboxEvent).where(AccountingOutboxEvent.status == "PENDING")
        if only_event_id is not None:
            stmt = stmt.where(AccountingOutboxEvent.id == only_event_id)
        if tenant_id is not None:
            stmt = stmt.where(AccountingOutboxEvent.tenant_id == tenant_id)
        if not ignore_schedule:
            stmt = stmt.where(AccountingOutboxEvent.next_retry_at <= now)
        stmt = stmt.order_by(AccountingOutboxEvent.created_at.asc()).limit(max(1, min(200, batch_size)))
        if session.bind is not None and session.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update(skip_locked=True)

        events = list((await session.scalars(stmt)).all())
        processed_count = 0
        failed_count = 0
        dead_lettered_count = 0
        results: list[dict[str, Any]] = []

        for ev in events:
            t0 = time.monotonic()
            attempt_num = ev.retry_count + 1
            try:
                async with session.begin_nested():
                    desc_en, desc_ar, edate, lines = cls._build_consumer_journal_spec(ev)
                    try:
                        ref_uuid = uuid.UUID(ev.aggregate_id)
                    except ValueError:
                        ref_uuid = uuid.uuid5(uuid.NAMESPACE_DNS, f"{ev.aggregate_type}:{ev.aggregate_id}")

                    je = await AccountingService.post_journal_entry(
                        session,
                        idempotency_key=f"outbox:{ev.idempotency_key}",
                        reference_type=ev.event_type,
                        reference_id=ref_uuid,
                        description_en=desc_en,
                        description_ar=desc_ar,
                        lines=lines,
                        entry_date=edate,
                        tenant_id=ev.tenant_id,
                        created_by_user_id=actor_user_id,
                        allow_control_account_posting=True,
                    )
                    ev.status = "PROCESSED"
                    ev.journal_entry_id = je.id
                    ev.last_error = None
                    ev.processed_at = datetime.now(timezone.utc)
                    processed_count += 1
                    elapsed_ms = int((time.monotonic() - t0) * 1000)
                    session.add(
                        AccountingOutboxDelivery(
                            id=uuid.uuid4(),
                            event_id=ev.id,
                            attempt_number=attempt_num,
                            status="PROCESSED",
                            duration_ms=elapsed_ms,
                        )
                    )
                    results.append({"event_id": str(ev.id), "status": "PROCESSED", "journal_entry_id": str(je.id)})
            except Exception as exc:
                elapsed_ms = int((time.monotonic() - t0) * 1000)
                err_msg = str(exc)[:500]
                ev.retry_count = attempt_num
                ev.last_error = err_msg
                if ev.retry_count >= ev.max_retries:
                    ev.status = "DEAD_LETTER"
                    dead_lettered_count += 1
                    delivery_status = "DEAD_LETTER"
                else:
                    backoff_sec = 30 * (2 ** (ev.retry_count - 1))
                    ev.next_retry_at = datetime.now(timezone.utc) + timedelta(seconds=backoff_sec)
                    failed_count += 1
                    delivery_status = "RETRY_SCHEDULED"

                session.add(
                    AccountingOutboxDelivery(
                        id=uuid.uuid4(),
                        event_id=ev.id,
                        attempt_number=attempt_num,
                        status=delivery_status,
                        error_message=err_msg,
                        duration_ms=elapsed_ms,
                    )
                )
                results.append({"event_id": str(ev.id), "status": ev.status, "error": err_msg})

        await session.flush()
        return {
            "scanned": len(events),
            "processed": processed_count,
            "retry_scheduled": failed_count,
            "dead_lettered": dead_lettered_count,
            "results": results,
        }

    @classmethod
    async def list_events(
        cls,
        session: AsyncSession,
        *,
        status_filter: str | None = None,
        tenant_id: uuid.UUID | None = None,
        limit: int = 50,
    ) -> dict[str, Any]:
        stmt = select(AccountingOutboxEvent).order_by(desc(AccountingOutboxEvent.created_at))
        if status_filter:
            stmt = stmt.where(AccountingOutboxEvent.status == status_filter.strip().upper())
        if tenant_id is not None:
            stmt = stmt.where(AccountingOutboxEvent.tenant_id == tenant_id)
        rows = list((await session.scalars(stmt.limit(max(1, min(200, limit))))).all())
        return {"count": len(rows), "items": [cls._serialize_event(r) for r in rows]}

    @classmethod
    async def replay_dead_letter(
        cls,
        session: AsyncSession,
        *,
        event_id: uuid.UUID,
        payload_override: dict[str, Any] | None = None,
        process_immediately: bool = True,
        actor_user_id: uuid.UUID | None = None,
        actor_role: str = "FINANCE_CONTROLLER",
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        """Reset a DEAD_LETTER event back to PENDING (with optional corrected payload) and audit replay."""
        ev = await session.scalar(
            select(AccountingOutboxEvent).where(AccountingOutboxEvent.id == event_id).with_for_update()
        )
        if ev is None:
            raise ValueError(f"Outbox event {event_id} not found.")
        if ev.status != "DEAD_LETTER":
            raise ValueError(f"Only DEAD_LETTER events can be replayed (current status: {ev.status}).")

        before = {"status": ev.status, "retry_count": ev.retry_count, "last_error": ev.last_error}
        if payload_override is not None:
            ev.payload_json = {**(ev.payload_json or {}), **payload_override}
        ev.status = "PENDING"
        ev.retry_count = 0
        ev.last_error = None
        ev.next_retry_at = datetime.now(timezone.utc)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="OUTBOX_DLQ_REPLAYED",
            entity_type="ACCOUNTING_OUTBOX_EVENT",
            entity_id=ev.id,
            tenant_id=ev.tenant_id,
            before_json=before,
            after_json={"status": "PENDING", "payload_overridden": payload_override is not None},
            client_ip=client_ip,
        )

        if process_immediately:
            await cls.process_pending_batch(
                session,
                batch_size=1,
                ignore_schedule=True,
                tenant_id=ev.tenant_id,
                only_event_id=ev.id,
                actor_user_id=actor_user_id,
            )
            await session.refresh(ev)

        return cls._serialize_event(ev)
