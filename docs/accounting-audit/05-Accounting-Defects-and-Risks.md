# 05 — Accounting Defects & Technical Risks (`trucker-ye`)

This report catalogs every **confirmed defect** (`IMPLEMENTED BUT DEFECTIVE`) and technical integrity risk found in existing code across backend, frontend, shared contracts, and database layers.

---

## 1. Critical Defects (`CRITICAL`)

### DEF-01: Split-Brain Volatile In-Memory UI Ledger (Data Loss on Restart)
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:**
  - `apps/web-marketplace/src/app/api/v2/[...path]/route.ts:1489-1510, 2297-2301, 6698-7057`
  - `apps/web-marketplace/src/lib/accountingApiHandlers.ts:132-375`
  - `apps/web-marketplace/src/lib/adminApiHandlers.ts:1338, 2088`
  - `apps/web-marketplace/src/lib/governanceStore.ts:348`
  - `apps/web-marketplace/src/lib/mockStore.ts:353, 1309`
- **Root Cause:** Every accounting route called by the Next.js UI (`/api/v2/accounting/overview`, `actions`, `journals/post`, `escrow/fund`, `fuel-advance`, `settlement`, `admin/super/ledger/adjust`, `governance/payments/*`, `monetization/*`) mutates `getStore().journalEntries` in Node.js process RAM. None of these routes write to PostgreSQL (`journal_entries` / `journal_lines`).
- **Impact:** Every service restart or deployment wipes all posted UI journal entries and resets balances to hardcoded demo seed data (`mockStore.ts:373-411`). PostgreSQL and UI ledgers are permanently out of sync.

### DEF-02: Unauthenticated FastAPI Accounting & FX Endpoints
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:** `apps/api_python/main.py:424-614` (`POST /api/v2/fx/rates`, `POST /api/v2/accounting/escrow/{id}/fund`, `/fuel-advance`, `/settle`, `POST /api/v2/accounting/journals/{id}/reverse`, `GET /api/v2/accounting/trial-balance`, `GET /api/v2/accounting/income-statement`)
- **Root Cause:** Zero authentication (`Depends(...)`) or role checks on any of these FastAPI endpoints. `actor_user_id` is accepted as an untrusted field in the JSON request body.
- **Impact:** Any unauthenticated caller able to reach the FastAPI service can manipulate FX rates, release escrows, reverse posted journals, spoof `created_by_user_id`, and exfiltrate any tenant's Trial Balance or Income Statement.

### DEF-03: Spoofable Header RBAC & Non-Persistent Manual Adjustments in FastAPI Admin Router
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:** `apps/api_python/admin_rbac_router.py:29-54, 224-249`
- **Root Cause:** `_parse_actor` checks only `authorization.startswith("Bearer ")` without verifying any JWT signature, and trusts client-supplied `X-Actor-Role`, `X-Actor-Tenant`, and `X-Actor-Email` headers. Furthermore, `POST /api/v2/admin/super/ledger/adjust` validates `action_verification_token` only by `min_length=8`, does not validate single-sided lines or GL account existence, and appends to a volatile Python list `_AUDIT_LOGS` without writing to PostgreSQL.
- **Impact:** Complete bypass of Super Admin RBAC and 2FA; manual ledger adjustments return HTTP 200 while silently dropping the entry from the database.

### DEF-04: Four Conflicting Charts of Accounts Causing Revenue Misclassification
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:**
  - `apps/api_python/models.py:1532-1550` (`GAAP_COA_SEED` — 17 accounts)
  - `apps/api_python/accounting_service.py:52-60` (12 GL constants) & `packages/shared-contracts/src/currency.ts:348-360`
  - `apps/web-marketplace/src/lib/adminStore.ts:44-120` (`CHART_OF_ACCOUNTS_CATALOG` — 11 accounts)
  - `apps/web-marketplace/src/lib/accountingApiHandlers.ts:16-26` & `apps/api_python/main.py:617-627` (`CANONICAL_GAAP_CHART` — 9 accounts)
- **Specific Collisions:**
  - `1010` = *Escrow Trust Cash* in `models.py` / `accounting_service.py`, but **Operating Cash** in `accountingApiHandlers.ts` / `main.py`.
  - `1020` & `2010` used by `accountingApiHandlers.ts` / `main.py` **do not exist** in `gl_accounts`.
  - `1150` AND `1200` are both seeded with identical name *Carrier Fuel Advances Receivable* in `models.py:1535-1536` (and `accounting_service.py:473` docstring says `1200` while code uses `1150`).
  - `4010` = *QuickPay Fee Revenue* in `models.py:1544`, but *Managed Brokerage Revenue* in `accounting_service.py:57`.
  - `4020` = *Direct Truck Rental Revenue* in `models.py:1545`, but **BOTH** `GL_FREIGHT_COMMISSION_REVENUE` AND `GL_TRUCK_RENTAL_REVENUE` in `accounting_service.py:58-59`.
  - `4030` = *WMS Storage Revenue* in `models.py:1546`, but *QuickPay Fee Revenue* in `accounting_service.py:60`.
  - `2150` (*Escrow Hold & Dispute Reserve Liability*) is posted by `operationsGovernance.ts:209` but is **not seeded** in `models.py` or `adminStore.ts`.
- **Impact:** In PostgreSQL, marketplace freight commissions are reported as Direct Truck Rental Revenue (`4020`), and QuickPay fees are reported as WMS Storage Revenue (`4030`).

### DEF-05: Broken Double-Entry Logic in `ESCROW_RELEASE` (Double-Debit of `1020`)
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:** `apps/web-marketplace/src/lib/accountingApiHandlers.ts:285-305`, `apps/api_python/main.py:678-693`
- **Root Cause:**
  - `ESCROW_HOLD` posts: `DR 1020 Marketplace Escrow / CR 1010 Operating Cash`.
  - `ESCROW_RELEASE` posts: `DR 1020 Marketplace Escrow / CR 4020 Take-Rate, CR 2010 AP Carriers, CR 1150 Fuel Advances`.
- **Impact:** `1020` is **debited twice** (once on hold, once on release) instead of credited on release. Every completed escrow cycle permanently inflates Asset `1020` by `2 × gross` and never clears.

### DEF-06: Missing Cash Disbursement Journal on QuickPay Settlement (`is_paid=True`)
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:** `apps/api_python/accounting_service.py:652-755`
- **Root Cause:** When `quickpay_elected=True`, `settle_escrow_and_release_carrier_payout` posts `DR 2100 / CR 4020, CR 1150, CR 4030, CR 2000 Carrier Payables` and simultaneously creates `CarrierSettlement(..., is_paid=True, paid_at=now)`. No cash disbursement entry (`DR 2000 Carrier Payables / CR 1010 Escrow Trust Cash`) is ever posted.
- **Impact:** `1010 Escrow Trust Cash` and `2000 Carrier Payables` remain permanently overstated by every QuickPay payout even though the carrier is marked paid.

### DEF-07: Missing RBAC & Cross-Tenant Isolation in Next.js Accounting APIs
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:**
  - `apps/web-marketplace/src/lib/accountingApiHandlers.ts:121-189`
  - `apps/web-marketplace/src/app/api/v2/[...path]/route.ts:1493-1513, 6698-7057`
- **Root Cause:** `handleAccountingGet`, `handleAccountingPost`, and `GET /api/v2/accounting/journals` check only `if (!user)` with zero role restrictions and zero `tenant_slug` filtering. Similarly, `accounting/escrow/fund`, `fuel-advance`, and `settlement` do not verify that `authUser` belongs to the shipment's shipper or carrier tenant.
- **Impact:** Any authenticated user (including a `DRIVER` or rival tenant) can view all platform journals across all tenants and post unauthorized manual adjustments or escrow actions.

### DEF-08: Per-Tenant Isolated PostgreSQL DBs Bypassed & Unseeded for Accounting
- **Status:** `IMPLEMENTED BUT DEFECTIVE` | **Severity:** `CRITICAL`
- **Evidence:** `apps/api_python/main.py:424-614`, `apps/api_python/tenant_db.py:309-336, 666-682`
- **Root Cause:** All FastAPI accounting endpoints inject central `Depends(get_async_session)` instead of `Depends(get_tenant_async_session)`. Moreover, `bootstrap_tenant_engine_schema` in `tenant_db.py` runs `Base.metadata.create_all` without seeding `GAAP_COA_SEED` or `FxRateSnapshot` into isolated tenant databases.
- **Impact:** Multi-tenant physical DB isolation (`trucker_tenant_<slug>`) does not isolate accounting data; if routed to an isolated tenant DB, `AccountingService._resolve_gl_accounts` would immediately fail with `AccountNotFoundError`.

---

## 2. High-Severity Defects (`HIGH`)

| ID | Defect | Evidence | Impact |
|---|---|---|---|
| **DEF-09** | **PostgreSQL Extended Currencies Stored in Volatile RAM Dict** | `currency_and_accounting_v2.py:69-71, 419-441, 491-505` | Publishing FX rates for 12 non-legacy currencies (`AED`, `QAR`, `KWD`, `BHD`, `OMR`, `EUR`, `GBP`, `CNY`, `TRY`, `EGP`, `JOD`, `INR`) writes to `_EXTENDED_FX_OVERRIDES` in process RAM instead of PostgreSQL because PG `currency_code_enum` only has 4 values. Lost on restart and inconsistent across workers. |
| **DEF-10** | **Defective Tenant Filter in FastAPI Trial Balance & Missing Filter in Income Statement** | `currency_and_accounting_v2.py:570-580, 622-635` | `build_trial_balance` places `WHERE (JournalLine.tenant_id == tenant_id) | (JournalLine.id.is_(None))` *after* `outerjoin`, which silently excludes GL accounts that have lines for other tenants. `build_income_statement` accepts no `tenant_id` parameter at all. |
| **DEF-11** | **Fuel Advance Credit Account Mismatch (TS vs Python)** | `packages/shared-contracts/src/currency.ts:775` vs `apps/api_python/accounting_service.py:499` | TypeScript `buildFuelAdvanceJournal` credits `1000 Operating Cash`, while Python `disburse_fuel_advance` credits `1010 Escrow Trust Cash`. |
| **DEF-12** | **Rounding Drift Between TypeScript (`Math.round`) and Python (`//`)** | `packages/shared-contracts/src/currency.ts:520, 534` vs `apps/api_python/accounting_service.py:216-220` | Commission and QuickPay fee calculations can differ by 1 cent between frontend preview and backend settlement posting. |
| **DEF-13** | **Journal Reversal Uses Latest FX Rate Instead of Original Transaction Rate** | `apps/api_python/accounting_service.py:876-890` | `reverse_journal_entry` calls `post_journal_entry` which fetches `get_latest_rate_snapshot` instead of copying the original journal's `fx_rate_to_usd` and `original_amount_minor`, creating foreign-currency audit trail discrepancies. |
| **DEF-14** | **Broken Enum References & Per-Request Engine Leak in `shipments_router.py`** | `apps/api_python/shipments_router.py:39-44, 100, 141, 185` | Calls `TenantType.SHIPPER`, `ShipmentStatus.PUBLISHED`, and `ShipmentStatus.DELIVERED` which do not exist in `models.py` (`AttributeError`), and creates a new SQLAlchemy engine per request. |
| **DEF-15** | **No Date-Range Filtering or Comparative Periods on Any Financial Report** | `currency_and_accounting_v2.py:553, 622`, `adminStore.ts:863` | Trial Balance and Income Statement aggregate *all-time* cumulative lines with no `from_date` / `to_date` or fiscal period filter. |
| **DEF-16** | **Duplicate Route Collision on `GET /api/v2/hubs`** | `apps/api_python/main.py:391` & `apps/api_python/routers_marketplace.py:671` | Both `main.py` and `routers_marketplace.py` register `GET /api/v2/hubs` with different response schemas. |

---

## 3. Medium-Severity Defects (`MEDIUM`)

| ID | Defect | Evidence | Impact |
|---|---|---|---|
| **DEF-17** | **Random Hex Document Numbers Instead of Gapless Sequences** | `accounting_service.py:352`, `accountingApiHandlers.ts:224` | `JE-YYYYMMDD-XXXXXX` cannot guarantee gap detection for statutory tax/financial audits. |
| **DEF-18** | **In-Memory Idempotency Cache in Next.js** | `apps/web-marketplace/src/lib/monetizationCmsStore.ts` (`readIdempotencyCache`) | Restarting Next.js clears idempotency keys, risking duplicate operational/journal submissions. |
| **DEF-19** | **No Optimistic Concurrency Tokens (`version`) on Financial Tables** | `models.py:786-835, 1154-1260` | `EscrowContract` and `CarrierSettlement` rely solely on `with_for_update()` in FastAPI and have no version column for API-level optimistic concurrency. |
| **DEF-20** | **Hardcoded Demo Seed Journals Mixed into Live Next.js Trial Balance** | `apps/web-marketplace/src/lib/mockStore.ts:373-411, 1309` | Production Next.js `mockStore` initializes with hardcoded demo escrow/brokerage journals, polluting live Trial Balance totals. |
