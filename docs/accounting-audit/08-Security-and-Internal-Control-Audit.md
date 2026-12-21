# 08 — Security, RBAC & Internal Control Audit (`trucker-ye`)

This report evaluates Domain N (Internal Control & Financial Governance) and Multi-Tenant Security across both FastAPI (`apps/api_python/`) and Next.js (`apps/web-marketplace/`).

---

## 1. Access Control & Authentication Audit

| Layer / Endpoint Group | Auth Mechanism | RBAC Enforcement | Tenant Isolation | Audit Verdict |
|---|---|---|---|---|
| **FastAPI Accounting & FX** (`main.py:424-614`: `/api/v2/fx/rates`, `/api/v2/accounting/escrow/*`, `/journals/*/reverse`, `/trial-balance`, `/income-statement`) | **NONE** | **NONE** | **NONE** (`tenant_id` is an unauthenticated query param) | `MISSING` — **`CRITICAL`** |
| **FastAPI Admin RBAC Router** (`admin_rbac_router.py:29-249`: `/api/v2/admin/super/pricing`, `/super/ledger/adjust`) | Checks only `Bearer ` prefix (no JWT signature verification) | Trusts spoofable `X-Actor-Role` header | Trusts spoofable `X-Actor-Tenant` header | `IMPLEMENTED BUT DEFECTIVE` — **`CRITICAL`** |
| **Next.js Accounting API** (`accountingApiHandlers.ts:121-375`: `/api/v2/accounting/overview`, `journals/post`, `actions`; `route.ts:1493` `accounting/journals`) | Valid signed session cookie / Bearer (`getRequestUser`) | **NONE** (any logged-in role, including `DRIVER`, can post & read) | **NONE** (global `store.journalEntries` shared across all tenants) | `IMPLEMENTED BUT DEFECTIVE` — **`CRITICAL`** |
| **Next.js Escrow Operations** (`route.ts:6698-7057`: `escrow/fund`, `fuel-advance`, `settlement`) | Valid signed session (`getAuthenticatedUser`) | No role/ownership check verifying caller is the shipment's shipper or carrier | **Missing** (any authenticated user knowing a shipment ID can fund/advance/settle) | `IMPLEMENTED BUT DEFECTIVE` — **`CRITICAL`** |
| **Next.js Super Admin Ledger & FX** (`adminApiHandlers.ts:1971-2110`: `super/fx`, `super/pricing`, `super/ledger/adjust`) | Valid signed session + `requireSuperAdminAccess` + WhatsApp 2FA (`consumeVerifiedActionToken`) | Enforced (`SUPER_ADMIN` only) | Global Super Admin scope | `PARTIALLY IMPLEMENTED` (Good RBAC/2FA, but writes to volatile RAM & lacks Maker-Checker) |
| **Internal PG Bridge** (`pg_platform_router.py:56-75`: `/api/v2/internal/pg/*`) | HMAC-compared `X-Trucker-Internal-Key` derived from env secret | Internal service-to-service | Per-tenant helpers exist | `IMPLEMENTED` (Does not cover accounting tables) |

---

## 2. Internal Control Matrix (COSO / Enterprise ERP Controls)

| Control Area | Status | Severity | Findings & Evidence |
|---|---|---|---|
| **Segregation of Duties (SoD / Maker-Checker)** | `MISSING` | `CRITICAL` | No separation between journal preparer, reviewer/approver, and poster. A single actor creates and posts entries immediately (`JournalStatus.POSTED`). |
| **Multi-Level Approval Workflows** | `MISSING` | `HIGH` | `adminStore.ts:829` defines `autoApproveThresholdCents` and `dualSignoffThresholdCents` in `ShipperProcurementPolicy`, but these thresholds are **never enforced** on any escrow funding, settlement, or journal posting route. |
| **Posting Permissions** | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | `UserRole.FINANCE_CONTROLLER` and `UserRole.ACCOUNTANT` exist in `models.py:165-182`, but are **never checked** on any accounting endpoint in FastAPI or Next.js! |
| **Period Lock Permissions** | `MISSING` | `CRITICAL` | No accounting periods exist; no permission or technical control blocks posting to prior/closed periods. |
| **Audit Trail & Change History** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `appendAdminAuditLog` (`adminStore.ts`) and `_AUDIT_LOGS` (`admin_rbac_router.py:124`) are **in-memory arrays** destroyed on process restart. PostgreSQL has no `accounting_audit_logs` table. |
| **Immutability of Posted Journals** | `PARTIALLY IMPLEMENTED` | `HIGH` | FastAPI `AccountingService` never updates/deletes `JournalLine` rows (reversals create mirror entries, mutating only `JournalEntry.status = REVERSED`). However, there is no PostgreSQL trigger (`BEFORE UPDATE OR DELETE`) preventing direct tampering at the DB layer, and Next.js `mockStore` is trivially mutable RAM. |
| **Duplicate Transaction Prevention** | `PARTIALLY IMPLEMENTED` | `HIGH` | PostgreSQL `journal_entries.idempotency_key` unique constraint prevents duplicates in FastAPI; Next.js `withIdempotency` uses volatile RAM cache (`monetizationCmsStore.ts`). |
| **Financial Limits & Exception Monitoring** | `PARTIALLY IMPLEMENTED` | `MEDIUM` | 40% Fuel Advance cap is enforced via PostgreSQL `CheckConstraint` (`ck_escrow_fuel_advance_max_40pct`), Python, and TypeScript. However, there are no per-user journal dollar limits, velocity alerts, or fraud indicator dashboards. |
| **Reversal Controls** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | FastAPI `reverse_journal_entry` blocks double-reversal (`status == REVERSED`), but has no auth, no supervisor approval, no link column `reversed_by_entry_id` on the original header, and no UI. |
| **Multi-Tenant Data & Cache Isolation** | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | `tenant_db.py` implements AES-256-GCM DSN encryption and per-tenant PG DB provisioning (`trucker_tenant_<slug>`), but **accounting routes bypass it entirely**, and Next.js caches all tenants' journals in one shared `mockStore.journalEntries` array. |

---

## 3. High-Risk Security Observations

1. **Default Fallback Encryption & Internal Bridge Keys:** `tenant_db.py:78-82` and `pg_platform_router.py:56-62` fall back to hardcoded strings (`"trucker-os-local-tenant-dsn-fallback-v1"`, `"trucker-os-local-internal-v1"`) if env vars are unset. Production deployments must fail-closed if secrets are missing.
2. **Untrusted `actor_user_id` Spoofing:** FastAPI `FundEscrowRequest`, `DisburseFuelAdvanceRequest`, `SettleEscrowRequest`, and `ReverseJournalRequest` (`main.py:310-340`) accept `actor_user_id` directly from the client payload instead of deriving it from a verified JWT session.
3. **2FA Toggle Bypass Risk:** `route.ts:183` allows disabling 2FA via `TRUCKER_ENABLE_2FA`, while `admin_rbac_router.py:137` accepts any 8-character string as `action_verification_token` without validating it.
