"""Trucker OS (trucker-ye.online) — Wave 4 Treasury Vaults/Wallets, Payment Gateways & Payout Dispatch Service.

Security & Logistics Guardrails:
1. AES-256-GCM encryption-at-rest (`enc:v1:...` via `tenant_db.encrypt_secret`) for `api_secret` & `webhook_secret`.
2. Write-only secrets: `GET` responses NEVER include plaintext `api_secret` or `webhook_secret`
   (only `has_api_secret`, `api_secret_masked`, `has_webhook_secret`).
3. `party_scope='PLATFORM'` and `is_escrow_gateway=True` (GL `1010`) strictly restricted to `SUPER_ADMIN`.
4. 40% Fuel-Advance Cap (`FUEL_ADVANCE_MAX_BPS=4000`) enforced server-side on `FUEL_ADVANCE` dispatches.
5. Non-zero opening balances on newly registered vaults/banks/wallets queue a `PENDING_APPROVAL` draft
   via `JournalApprovalService` (Maker-Checker SoD intact).
"""

from __future__ import annotations

import hashlib
import hmac
import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import desc, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import (
    AccountingError,
    FUEL_ADVANCE_MAX_BPS,
    FuelAdvanceCapExceededError,
    GL_ESCROW_TRUST_CASH,
    InvalidSettlementStateError,
    JournalLineInput,
)
from apps.api_python.journal_approval_service import (
    JournalApprovalService,
    record_audit_log,
)
from apps.api_python.models import (
    BankAccount,
    CurrencyCode,
    GlAccount,
    PaymentGateway,
    PaymentGatewayTransaction,
)
from apps.api_python.tenant_db import decrypt_secret, encrypt_secret

VALID_ACCOUNT_TYPES = frozenset({"VAULT", "BANK", "WALLET"})
VALID_PARTY_SCOPES = frozenset({"PLATFORM", "TENANT", "SHIPPER", "CARRIER"})
VALID_GATEWAY_PROVIDERS = frozenset(
    {
        "KURAIMI_API",
        "QUTAIBI_API",
        "JAWALI_API",
        "FLOSAK_API",
        "JEEB_API",
        "ONECASH_API",
        "STRIPE",
        "MADA_SADAD",
        "CUSTOM_WEBHOOK",
    }
)


def _mask_last4(last4: str | None, has_secret: bool) -> str | None:
    if not has_secret:
        return None
    suffix = (last4 or "").strip()[-4:]
    return f"••••{suffix}" if suffix else "••••••••"


def verify_gateway_hmac_signature(raw_body: str, signature_header: str | None, encrypted_secret: str | None) -> bool:
    """Verify inbound HMAC-SHA256 webhook signature using decrypted gateway secret."""
    if not signature_header or not encrypted_secret:
        return False
    secret = decrypt_secret(encrypted_secret)
    if not secret:
        return False
    cleaned = signature_header.strip().lower()
    for prefix in ("sha256=", "hmac-sha256="):
        if cleaned.startswith(prefix):
            cleaned = cleaned[len(prefix) :].strip()
    expected = hmac.new(secret.encode("utf-8"), raw_body.encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(cleaned, expected)


def serialize_gateway(gw: PaymentGateway) -> dict[str, Any]:
    """Serialize gateway config strictly redacting all encrypted secrets."""
    has_api = bool(gw.api_secret_enc)
    has_wh = bool(gw.webhook_secret_enc)
    return {
        "id": str(gw.id),
        "tenant_id": str(gw.tenant_id) if gw.tenant_id else None,
        "party_scope": gw.party_scope,
        "bank_account_id": str(gw.bank_account_id) if gw.bank_account_id else None,
        "provider": gw.provider,
        "display_name_en": gw.display_name_en,
        "display_name_ar": gw.display_name_ar,
        "merchant_id": gw.merchant_id,
        "endpoint_url": gw.endpoint_url,
        "has_api_secret": has_api,
        "api_secret_masked": _mask_last4(gw.api_secret_last4, has_api),
        "has_webhook_secret": has_wh,
        "sandbox_mode": bool(gw.sandbox_mode),
        "is_escrow_gateway": bool(gw.is_escrow_gateway),
        "is_active": bool(gw.is_active),
        "created_at": gw.created_at.isoformat() if gw.created_at else None,
        "updated_at": gw.updated_at.isoformat() if gw.updated_at else None,
    }


def serialize_public_channel(gw: PaymentGateway) -> dict[str, Any]:
    """Sanitized rail summary for Shipper/Carrier UI (zero credentials, endpoints, or merchant secrets)."""
    return {
        "id": str(gw.id),
        "provider": gw.provider,
        "display_name_en": gw.display_name_en,
        "display_name_ar": gw.display_name_ar,
        "sandbox_mode": bool(gw.sandbox_mode),
        "is_escrow_gateway": bool(gw.is_escrow_gateway),
        "is_active": bool(gw.is_active),
    }


def serialize_dispatch(tx: PaymentGatewayTransaction) -> dict[str, Any]:
    return {
        "id": str(tx.id),
        "tenant_id": str(tx.tenant_id) if tx.tenant_id else None,
        "gateway_id": str(tx.gateway_id) if tx.gateway_id else None,
        "bank_account_id": str(tx.bank_account_id),
        "dispatch_number": tx.dispatch_number,
        "idempotency_key": tx.idempotency_key,
        "direction": tx.direction,
        "source_type": tx.source_type,
        "source_id": tx.source_id,
        "beneficiary_name": tx.beneficiary_name,
        "beneficiary_account": tx.beneficiary_account,
        "amount_cents": int(tx.amount_cents),
        "fee_cents": int(tx.fee_cents),
        "currency_code": tx.currency_code.value,
        "status": tx.status,
        "external_reference_id": tx.external_reference_id,
        "error_message": tx.error_message,
        "journal_entry_id": str(tx.journal_entry_id) if tx.journal_entry_id else None,
        "executed_at": tx.executed_at.isoformat() if tx.executed_at else None,
        "created_at": tx.created_at.isoformat() if tx.created_at else None,
    }


def _validate_gateway_endpoint_url(raw_url: str) -> str:
    import ipaddress
    from urllib.parse import urlparse

    cleaned = (raw_url or "").strip()
    if not cleaned:
        raise AccountingError("endpoint_url is required.")
    parsed = urlparse(cleaned)
    if (parsed.scheme or "").lower() != "https":
        raise AccountingError("Gateway endpoint_url must use https://.")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or host in {"localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"}:
        raise AccountingError("Gateway endpoint_url cannot target localhost or metadata endpoints.")
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            raise AccountingError("Gateway endpoint_url cannot target private/loopback IP ranges.")
    except ValueError:
        pass
    return cleaned


class PaymentGatewayService:
    """Vault/Bank/Wallet CRUD extensions, AES-256-GCM Payment Gateways, and Payout Dispatches."""

    @staticmethod
    async def create_vault_or_wallet(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        gl_account_code: str,
        bank_name: str,
        account_name: str,
        iban_masked: str,
        currency_code: CurrencyCode = CurrencyCode.USD,
        swift_code: str | None = None,
        is_escrow_trust: bool = False,
        account_type: str = "BANK",
        provider_code: str = "MANUAL",
        party_scope: str = "TENANT",
        account_holder_name: str = "",
        wallet_phone_or_number: str | None = None,
        branch_or_agent: str | None = None,
        transfer_fee_bps: int = 0,
        daily_limit_cents: int = 0,
        is_default_receipt: bool = False,
        is_default_disbursement: bool = False,
        opening_balance_cents: int = 0,
        opening_balance_date: date | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        acct_type = account_type.strip().upper()
        scope = party_scope.strip().upper()
        if acct_type not in VALID_ACCOUNT_TYPES:
            raise AccountingError(f"Invalid account_type '{account_type}'.")
        if scope not in VALID_PARTY_SCOPES:
            raise AccountingError(f"Invalid party_scope '{party_scope}'.")
        if transfer_fee_bps < 0 or transfer_fee_bps > 2500:
            raise AccountingError("transfer_fee_bps must be between 0 and 2500.")
        if daily_limit_cents < 0 or opening_balance_cents < 0:
            raise AccountingError("daily_limit_cents and opening_balance_cents must be >= 0.")

        gl_code = gl_account_code.strip()
        is_trust = bool(is_escrow_trust or gl_code == GL_ESCROW_TRUST_CASH)
        if (is_trust or scope == "PLATFORM") and actor_role != "SUPER_ADMIN":
            raise PermissionError(
                "Forbidden: Only SUPER_ADMIN may register PLATFORM or 1010 Escrow Trust Cash accounts."
            )

        gl = await session.scalar(select(GlAccount).where(GlAccount.account_code == gl_code))
        if gl is None:
            raise AccountingError(f"GL account '{gl_code}' not found.")

        # Atomically clear prior default flags within same (tenant_id, is_escrow_trust, party_scope)
        if is_default_receipt:
            await session.execute(
                update(BankAccount)
                .where(
                    BankAccount.tenant_id == tenant_id,
                    BankAccount.is_escrow_trust.is_(is_trust),
                    BankAccount.party_scope == scope,
                )
                .values(is_default_receipt=False)
            )
        if is_default_disbursement:
            await session.execute(
                update(BankAccount)
                .where(
                    BankAccount.tenant_id == tenant_id,
                    BankAccount.is_escrow_trust.is_(is_trust),
                    BankAccount.party_scope == scope,
                )
                .values(is_default_disbursement=False)
            )

        acct = BankAccount(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            gl_account_id=gl.id,
            bank_name=bank_name.strip(),
            account_name=account_name.strip(),
            iban_masked=iban_masked.strip(),
            swift_code=swift_code.strip() if swift_code else None,
            currency_code=currency_code,
            is_escrow_trust=is_trust,
            is_active=True,
            account_type=acct_type,
            provider_code=provider_code.strip().upper(),
            party_scope=scope,
            account_holder_name=account_holder_name.strip(),
            wallet_phone_or_number=wallet_phone_or_number.strip() if wallet_phone_or_number else None,
            branch_or_agent=branch_or_agent.strip() if branch_or_agent else None,
            transfer_fee_bps=transfer_fee_bps,
            daily_limit_cents=daily_limit_cents,
            is_default_receipt=is_default_receipt,
            is_default_disbursement=is_default_disbursement,
            opening_balance_cents=opening_balance_cents,
            opening_balance_date=opening_balance_date,
        )
        session.add(acct)
        await session.flush()

        # Non-zero opening balance strictly queues a PENDING_APPROVAL draft (Maker-Checker SoD!)
        opening_je_id: str | None = None
        if opening_balance_cents > 0:
            if is_trust:
                raise AccountingError(
                    "Opening balance cannot be auto-queued on 1010 Escrow Trust Cash; use escrow funding."
                )
            ob_date = opening_balance_date or datetime.now(timezone.utc).date()
            draft = await JournalApprovalService.create_draft_journal(
                session,
                idempotency_key=f"vault-ob:{acct.id}",
                reference_type="OPENING_BALANCE",
                reference_id=acct.id,
                description_en=f"Opening balance for {acct.account_name} ({acct.provider_code})",
                description_ar=f"رصيد افتتاحي لحساب {acct.account_name} ({acct.provider_code})",
                lines=[
                    JournalLineInput(account_code=gl.account_code, debit_cents=opening_balance_cents, tenant_id=tenant_id, memo="Vault/Bank opening balance"),
                    JournalLineInput(account_code="3000", credit_cents=opening_balance_cents, tenant_id=tenant_id, memo="Retained earnings opening offset"),
                ],
                original_currency=currency_code,
                entry_date=ob_date,
                tenant_id=tenant_id,
                created_by_user_id=actor_user_id,
                actor_role=actor_role,
                client_ip=client_ip,
                auto_submit=True,
            )
            acct.opening_journal_entry_id = uuid.UUID(draft["id"])
            opening_je_id = draft["id"]
            await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="TREASURY_ACCOUNT_CREATED",
            entity_type="BANK_ACCOUNT",
            entity_id=acct.id,
            tenant_id=tenant_id,
            after_json={
                "account_name": acct.account_name,
                "account_type": acct.account_type,
                "provider_code": acct.provider_code,
                "party_scope": acct.party_scope,
                "gl_account_code": gl.account_code,
                "is_escrow_trust": acct.is_escrow_trust,
                "opening_journal_entry_id": opening_je_id,
            },
            client_ip=client_ip,
        )

        return {
            "id": str(acct.id),
            "bank_name": acct.bank_name,
            "account_name": acct.account_name,
            "iban_masked": acct.iban_masked,
            "gl_account_code": gl.account_code,
            "currency_code": acct.currency_code.value,
            "is_escrow_trust": acct.is_escrow_trust,
            "account_type": acct.account_type,
            "provider_code": acct.provider_code,
            "party_scope": acct.party_scope,
            "is_default_receipt": acct.is_default_receipt,
            "is_default_disbursement": acct.is_default_disbursement,
            "opening_journal_entry_id": opening_je_id,
        }

    @staticmethod
    async def update_vault_or_wallet(
        session: AsyncSession,
        *,
        bank_account_id: uuid.UUID,
        tenant_id: uuid.UUID | None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        updates: dict[str, Any],
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        acct = await session.scalar(
            select(BankAccount).where(BankAccount.id == bank_account_id).with_for_update()
        )
        if acct is None:
            raise InvalidSettlementStateError(f"Bank/Wallet account {bank_account_id} not found.")
        if tenant_id is not None and acct.tenant_id is not None and acct.tenant_id != tenant_id:
            raise PermissionError("Forbidden: Cross-tenant treasury account update blocked.")
        if (acct.is_escrow_trust or acct.party_scope == "PLATFORM") and actor_role != "SUPER_ADMIN":
            raise PermissionError("Forbidden: Only SUPER_ADMIN may modify PLATFORM or 1010 Escrow Trust accounts.")

        before = {
            "account_name": acct.account_name,
            "is_active": acct.is_active,
            "is_default_receipt": acct.is_default_receipt,
            "is_default_disbursement": acct.is_default_disbursement,
            "transfer_fee_bps": acct.transfer_fee_bps,
            "daily_limit_cents": acct.daily_limit_cents,
        }

        if updates.get("is_default_receipt") is True:
            await session.execute(
                update(BankAccount)
                .where(
                    BankAccount.tenant_id == acct.tenant_id,
                    BankAccount.is_escrow_trust.is_(acct.is_escrow_trust),
                    BankAccount.party_scope == acct.party_scope,
                    BankAccount.id != acct.id,
                )
                .values(is_default_receipt=False)
            )
        if updates.get("is_default_disbursement") is True:
            await session.execute(
                update(BankAccount)
                .where(
                    BankAccount.tenant_id == acct.tenant_id,
                    BankAccount.is_escrow_trust.is_(acct.is_escrow_trust),
                    BankAccount.party_scope == acct.party_scope,
                    BankAccount.id != acct.id,
                )
                .values(is_default_disbursement=False)
            )

        for field in (
            "bank_name",
            "account_name",
            "iban_masked",
            "swift_code",
            "account_holder_name",
            "wallet_phone_or_number",
            "branch_or_agent",
            "provider_code",
            "transfer_fee_bps",
            "daily_limit_cents",
            "is_default_receipt",
            "is_default_disbursement",
            "is_active",
        ):
            if field in updates and updates[field] is not None:
                val = updates[field]
                if field == "provider_code":
                    val = str(val).strip().upper()
                setattr(acct, field, val)

        if "is_active" in updates:
            acct.archived_at = None if updates["is_active"] else datetime.now(timezone.utc)

        await session.flush()
        after = {
            "account_name": acct.account_name,
            "is_active": acct.is_active,
            "is_default_receipt": acct.is_default_receipt,
            "is_default_disbursement": acct.is_default_disbursement,
            "transfer_fee_bps": acct.transfer_fee_bps,
            "daily_limit_cents": acct.daily_limit_cents,
        }
        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="TREASURY_ACCOUNT_UPDATED",
            entity_type="BANK_ACCOUNT",
            entity_id=acct.id,
            tenant_id=acct.tenant_id,
            before_json=before,
            after_json=after,
            client_ip=client_ip,
        )
        return {"id": str(acct.id), **after}

    @staticmethod
    async def list_gateways(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        actor_role: str,
    ) -> list[dict[str, Any]]:
        stmt = select(PaymentGateway).order_by(desc(PaymentGateway.is_escrow_gateway), PaymentGateway.provider.asc())
        if actor_role != "SUPER_ADMIN":
            stmt = stmt.where(
                PaymentGateway.tenant_id == tenant_id,
                PaymentGateway.party_scope == "TENANT",
                PaymentGateway.is_escrow_gateway.is_(False),
            )
        elif tenant_id is not None:
            stmt = stmt.where(PaymentGateway.tenant_id == tenant_id)
        rows = list((await session.scalars(stmt)).all())
        return [serialize_gateway(g) for g in rows]

    @staticmethod
    async def list_public_channels(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
    ) -> list[dict[str, Any]]:
        """Sanitized active rails for Shipper/Carrier checkout & payout views (zero secrets)."""
        stmt = (
            select(PaymentGateway)
            .where(PaymentGateway.is_active.is_(True))
            .order_by(desc(PaymentGateway.is_escrow_gateway), PaymentGateway.provider.asc())
        )
        if tenant_id is not None:
            stmt = stmt.where(
                (PaymentGateway.tenant_id == tenant_id) | (PaymentGateway.party_scope == "PLATFORM")
            )
        rows = list((await session.scalars(stmt)).all())
        return [serialize_public_channel(g) for g in rows]

    @staticmethod
    async def create_gateway(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        party_scope: str,
        provider: str,
        display_name_en: str,
        display_name_ar: str,
        merchant_id: str,
        endpoint_url: str,
        api_secret: str | None,
        webhook_secret: str | None,
        bank_account_id: uuid.UUID | None,
        sandbox_mode: bool = True,
        is_escrow_gateway: bool = False,
        is_active: bool = True,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        scope = party_scope.strip().upper()
        prov = provider.strip().upper()
        if scope not in {"PLATFORM", "TENANT"}:
            raise AccountingError("party_scope must be 'PLATFORM' or 'TENANT'.")
        if prov not in VALID_GATEWAY_PROVIDERS:
            raise AccountingError(f"Unsupported gateway provider '{provider}'.")
        if (scope == "PLATFORM" or is_escrow_gateway) and actor_role != "SUPER_ADMIN":
            raise PermissionError(
                "Forbidden: Only SUPER_ADMIN may configure PLATFORM or 1010 Escrow gateways."
            )

        _validate_gateway_endpoint_url(endpoint_url)
        clean_secret = (api_secret or "").strip()
        clean_wh = (webhook_secret or "").strip()
        gw = PaymentGateway(
            id=uuid.uuid4(),
            tenant_id=None if scope == "PLATFORM" else tenant_id,
            party_scope=scope,
            bank_account_id=bank_account_id,
            provider=prov,
            display_name_en=display_name_en.strip(),
            display_name_ar=display_name_ar.strip(),
            merchant_id=merchant_id.strip(),
            endpoint_url=endpoint_url.strip(),
            api_secret_enc=encrypt_secret(clean_secret) if clean_secret else None,
            api_secret_last4=clean_secret[-4:] if len(clean_secret) >= 4 else None,
            webhook_secret_enc=encrypt_secret(clean_wh) if clean_wh else None,
            sandbox_mode=bool(sandbox_mode),
            is_escrow_gateway=bool(is_escrow_gateway),
            is_active=bool(is_active),
            created_by_user_id=actor_user_id,
            updated_by_user_id=actor_user_id,
        )
        session.add(gw)
        await session.flush()

        serialized = serialize_gateway(gw)
        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="PAYMENT_GATEWAY_CREATED",
            entity_type="PAYMENT_GATEWAY",
            entity_id=gw.id,
            tenant_id=gw.tenant_id,
            after_json={
                "provider": gw.provider,
                "party_scope": gw.party_scope,
                "merchant_id": gw.merchant_id,
                "sandbox_mode": gw.sandbox_mode,
                "is_escrow_gateway": gw.is_escrow_gateway,
                "has_api_secret": serialized["has_api_secret"],
            },
            client_ip=client_ip,
        )
        return serialized

    @staticmethod
    async def update_gateway(
        session: AsyncSession,
        *,
        gateway_id: uuid.UUID,
        tenant_id: uuid.UUID | None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        updates: dict[str, Any],
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        gw = await session.scalar(
            select(PaymentGateway).where(PaymentGateway.id == gateway_id).with_for_update()
        )
        if gw is None:
            raise InvalidSettlementStateError(f"Payment gateway {gateway_id} not found.")
        if (gw.party_scope == "PLATFORM" or gw.is_escrow_gateway) and actor_role != "SUPER_ADMIN":
            raise PermissionError("Forbidden: Only SUPER_ADMIN may modify PLATFORM or 1010 Escrow gateways.")
        if tenant_id is not None and gw.tenant_id is not None and gw.tenant_id != tenant_id:
            raise PermissionError("Forbidden: Cross-tenant payment gateway update blocked.")

        before = {"sandbox_mode": gw.sandbox_mode, "is_active": gw.is_active, "endpoint_url": gw.endpoint_url}
        if updates.get("endpoint_url") is not None:
            _validate_gateway_endpoint_url(str(updates["endpoint_url"]))
        for field in ("display_name_en", "display_name_ar", "merchant_id", "endpoint_url", "sandbox_mode", "is_active", "bank_account_id"):
            if field in updates and updates[field] is not None:
                setattr(gw, field, updates[field])

        # Write-only secret rotation: leave existing encrypted secret untouched when omitted/blank
        if updates.get("api_secret") and str(updates["api_secret"]).strip():
            raw_sec = str(updates["api_secret"]).strip()
            gw.api_secret_enc = encrypt_secret(raw_sec)
            gw.api_secret_last4 = raw_sec[-4:] if len(raw_sec) >= 4 else None
        if updates.get("webhook_secret") and str(updates["webhook_secret"]).strip():
            gw.webhook_secret_enc = encrypt_secret(str(updates["webhook_secret"]).strip())

        gw.updated_by_user_id = actor_user_id
        await session.flush()

        serialized = serialize_gateway(gw)
        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="PAYMENT_GATEWAY_UPDATED",
            entity_type="PAYMENT_GATEWAY",
            entity_id=gw.id,
            tenant_id=gw.tenant_id,
            before_json=before,
            after_json={
                "sandbox_mode": gw.sandbox_mode,
                "is_active": gw.is_active,
                "endpoint_url": gw.endpoint_url,
                "has_api_secret": serialized["has_api_secret"],
            },
            client_ip=client_ip,
        )
        return serialized

    @staticmethod
    async def dispatch_payout(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        actor_user_id: uuid.UUID,
        actor_role: str,
        bank_account_id: uuid.UUID,
        gateway_id: uuid.UUID | None,
        source_type: str,
        source_id: str,
        beneficiary_name: str,
        beneficiary_account: str,
        amount_cents: int,
        gross_freight_cents: int | None = None,
        currency_code: CurrencyCode = CurrencyCode.USD,
        idempotency_key: str | None = None,
        client_ip: str = "127.0.0.1",
    ) -> dict[str, Any]:
        if amount_cents <= 0:
            raise AccountingError("Payout amount_cents must be strictly positive.")

        src_type = source_type.strip().upper()
        # Server-side 40% Fuel-Advance Cap enforcement
        if src_type == "FUEL_ADVANCE":
            if gross_freight_cents is None or gross_freight_cents <= 0:
                raise FuelAdvanceCapExceededError(
                    "gross_freight_cents is required to validate the 40% fuel-advance cap."
                )
            max_allowed = (gross_freight_cents * FUEL_ADVANCE_MAX_BPS) // 10_000
            if amount_cents > max_allowed:
                raise FuelAdvanceCapExceededError(
                    f"Fuel advance {amount_cents}¢ exceeds the 40% cap ({max_allowed}¢ on {gross_freight_cents}¢ gross)."
                )

        idemp = (idempotency_key or "").strip() or f"dsp:{bank_account_id}:{source_id}:{uuid.uuid4().hex[:8]}"
        existing = await session.scalar(
            select(PaymentGatewayTransaction).where(PaymentGatewayTransaction.idempotency_key == idemp)
        )
        if existing is not None:
            return serialize_dispatch(existing)

        acct = await session.scalar(select(BankAccount).where(BankAccount.id == bank_account_id))
        if acct is None or not acct.is_active:
            raise InvalidSettlementStateError("Active bank/wallet account not found.")
        if actor_role != "SUPER_ADMIN":
            if acct.tenant_id is None or (tenant_id is not None and acct.tenant_id != tenant_id):
                raise PermissionError("Forbidden: Cross-tenant or global bank account payout dispatch blocked.")
        elif tenant_id is not None and acct.tenant_id is not None and acct.tenant_id != tenant_id:
            raise PermissionError("Forbidden: Cross-tenant payout dispatch blocked.")
        daily_limit = getattr(acct, "daily_limit_cents", None)
        if daily_limit is not None and int(daily_limit) > 0:
            day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
            from sqlalchemy import func as _func

            used_today = int(
                (
                    await session.scalar(
                        select(_func.coalesce(_func.sum(PaymentGatewayTransaction.amount_cents), 0)).where(
                            PaymentGatewayTransaction.bank_account_id == acct.id,
                            PaymentGatewayTransaction.created_at >= day_start,
                            PaymentGatewayTransaction.status.in_(["QUEUED", "EXECUTED", "SETTLED"]),
                        )
                    )
                )
                or 0
            )
            if used_today + amount_cents > int(daily_limit):
                raise AccountingError(
                    f"Payout exceeds daily account limit ({used_today + amount_cents}¢ > {int(daily_limit)}¢)."
                )
        if acct.is_escrow_trust and src_type not in {"ESCROW_SETTLEMENT", "FUEL_ADVANCE", "QUICKPAY"}:
            raise AccountingError(
                "1010 Escrow Trust Cash accounts may only dispatch ESCROW_SETTLEMENT, FUEL_ADVANCE, or QUICKPAY payouts."
            )

        gw: PaymentGateway | None = None
        if gateway_id is not None:
            gw = await session.scalar(select(PaymentGateway).where(PaymentGateway.id == gateway_id))
            if gw is None or not gw.is_active:
                raise InvalidSettlementStateError("Active payment gateway not found.")
            if actor_role != "SUPER_ADMIN":
                if gw.tenant_id is None or (tenant_id is not None and gw.tenant_id != tenant_id):
                    raise PermissionError("Forbidden: Cross-tenant or global gateway dispatch blocked.")
            elif tenant_id is not None and gw.tenant_id is not None and gw.tenant_id != tenant_id:
                raise PermissionError("Forbidden: Cross-tenant gateway dispatch blocked.")

        fee_cents = (amount_cents * int(acct.transfer_fee_bps or 0)) // 10_000
        now = datetime.now(timezone.utc)
        dispatch_number = f"DSP-{now.year}-{uuid.uuid4().hex[:6].upper()}"
        ext_ref = f"{(gw.provider if gw else acct.provider_code)[:3]}-{uuid.uuid4().hex[:8].upper()}"

        tx = PaymentGatewayTransaction(
            id=uuid.uuid4(),
            tenant_id=acct.tenant_id or tenant_id,
            gateway_id=gw.id if gw else None,
            bank_account_id=acct.id,
            dispatch_number=dispatch_number,
            idempotency_key=idemp,
            direction="PAYOUT",
            source_type=src_type,
            source_id=source_id.strip(),
            beneficiary_name=beneficiary_name.strip(),
            beneficiary_account=beneficiary_account.strip(),
            amount_cents=amount_cents,
            fee_cents=fee_cents,
            currency_code=currency_code,
            status="EXECUTED" if (gw is None or gw.sandbox_mode) else "QUEUED",
            external_reference_id=ext_ref,
            redacted_response_json={
                "mode": "SANDBOX" if (gw is None or gw.sandbox_mode) else "LIVE_QUEUED",
                "provider": gw.provider if gw else acct.provider_code,
            },
            initiated_by_user_id=actor_user_id,
            executed_at=now if (gw is None or gw.sandbox_mode) else None,
        )
        session.add(tx)
        await session.flush()

        await record_audit_log(
            session,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action="GATEWAY_PAYOUT_DISPATCHED",
            entity_type="PAYMENT_GATEWAY_TRANSACTION",
            entity_id=tx.id,
            tenant_id=tx.tenant_id,
            after_json={
                "dispatch_number": tx.dispatch_number,
                "source_type": tx.source_type,
                "amount_cents": tx.amount_cents,
                "fee_cents": tx.fee_cents,
                "status": tx.status,
            },
            client_ip=client_ip,
        )
        return serialize_dispatch(tx)

    @staticmethod
    async def list_dispatches(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        stmt = (
            select(PaymentGatewayTransaction)
            .order_by(desc(PaymentGatewayTransaction.created_at))
            .limit(max(1, min(200, limit)))
        )
        if tenant_id is not None:
            stmt = stmt.where(PaymentGatewayTransaction.tenant_id == tenant_id)
        rows = list((await session.scalars(stmt)).all())
        return [serialize_dispatch(r) for r in rows]
