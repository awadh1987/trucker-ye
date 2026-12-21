# 02 — Accounting Modules Inventory (`trucker-ye`)

This inventory catalogs every accounting-related module, database table, backend service, API endpoint, shared contract, frontend component, and test file present in `/srv/trucker-ye/app`, verified directly from source code.

---

## 1. Architectural Overview: Dual Split-Brain Accounting Stack

`trucker-ye` currently runs **two separate, disconnected accounting implementations**:
1. **Backend FastAPI + PostgreSQL/SQLAlchemy Engine (`apps/api_python/`)**: Persists to PostgreSQL (`gl_accounts`, `journal_entries`, `journal_lines`, `escrow_contracts`, `carrier_settlements`, `fx_rate_snapshots`), enforces DB-level check constraints, and computes Trial Balance & Income Statement. **Not wired to Next.js UI accounting panels.**
2. **Frontend Next.js Catch-All Route + Volatile RAM Store (`apps/web-marketplace/src/`)**: Intercepts all `/api/v2/accounting/*`, `/api/v2/admin/super/*`, and `/api/v2/fx/rates` calls from the browser and stores posted journals in `getStore().journalEntries` (`mockStore.ts` — Node.js in-memory singleton). **Not persisted to PostgreSQL.**

---

## 2. Database Schema & ORM Entities (`apps/api_python/models.py`)

Alembic baseline migration: `apps/api_python/alembic/versions/20261215_0001_baseline_schema_and_postgis_timescale.py` (uses `Base.metadata.create_all`).

| Table Name | ORM Class | Accounting Purpose | Key Constraints & Columns | Status |
|---|---|---|---|---|
| `gl_accounts` | `GlAccount` (`models.py:1135`) | US GAAP Chart of Accounts (17 seeded accounts in `GAAP_COA_SEED`) | `account_code` unique; `category` (`ASSET`..`EXPENSE`), `normal_balance` (`DEBIT`/`CREDIT`), `is_system_account`, `is_active`. Missing `parent_id`, `tenant_id`, control-account flag. | `PARTIALLY IMPLEMENTED` |
| `journal_entries` | `JournalEntry` (`models.py:1154`) | Immutable double-entry journal header | `CheckConstraint(total_debit_cents = total_credit_cents)`, `CheckConstraint(total_debit_cents > 0)`, unique `entry_number`, unique `idempotency_key`, `status` (`POSTED`/`REVERSED`). Missing `fiscal_period_id`, `approved_by`, `tenant_id`. | `PARTIALLY IMPLEMENTED` |
| `journal_lines` | `JournalLine` (`models.py:1192`) | Double-entry debit/credit lines | `BIGINT` `debit_cents`/`credit_cents`, `CheckConstraint` non-negative & strictly one side positive, `original_currency`, `original_amount_minor`, `fx_rate_to_usd`, optional `tenant_id`. Missing `cost_center_id`, `branch_id`, `project_id`. | `PARTIALLY IMPLEMENTED` |
| `fx_rate_snapshots` | `FxRateSnapshot` (`models.py:1115`) | Timestamped FX rates per 1 USD | `CheckConstraint(rate_per_usd > 0)`, `Numeric(18, 6)`, `currency_code` PG enum (legacy 4 values only on PG). | `IMPLEMENTED BUT DEFECTIVE` |
| `escrow_contracts` | `EscrowContract` (`models.py:786`) | Freight escrow, 40% fuel advance cap, 2.5% QuickPay | `BIGINT` amounts, `CheckConstraint(fuel_advance_cents <= (gross_amount_cents * 40) / 100)`, `status` (`EscrowStatus`). | `IMPLEMENTED` |
| `carrier_settlements` | `CarrierSettlement` (`models.py:1232`) | Final carrier payout breakdown linked to escrow & journal | `BIGINT` gross/commission/fuel/quickpay/net, `payout_currency`, `fx_rate_applied`, `is_paid`, `paid_at`. | `IMPLEMENTED BUT DEFECTIVE` |
| `truck_rental_bookings` | `TruckRentalBooking` (`models.py:745`) | Pillar 2 direct truck charter pricing & fee | `BIGINT` `daily_rate_cents`, `total_rental_cents`, `platform_fee_cents`. | `PARTIALLY IMPLEMENTED` |
| `procurement_requisitions` / `procurement_quotes` / `procurement_orders` | `Procurement*Record` (`models.py:1268-1370`) | PR -> RFQ -> PO/GRN supply chain records | `estimated_budget_cents`, `quoted_amount_cents`, `total_amount_cents`, `sanad_total_cents`, `donor_or_cost_center`. **Zero FK or posting to GL.** | `PARTIALLY IMPLEMENTED` (Ops only; `MISSING` GL) |
| `tenders` / `tender_bids` | `TenderDbRecord` / `TenderBidDbRecord` (`models.py:1373-1444`) | Humanitarian & commercial tenders | `estimated_budget_cents`, `total_bid_cents`, `standby_24h_cents`. **Zero GL link.** | `PARTIALLY IMPLEMENTED` (Ops only; `MISSING` GL) |
| `inventory_items` / `inventory_stock_balances` / `warehouse_scan_events` | WMS tables (`models.py:988-1105`) | Multi-UoM warehouse inventory | `unit_cost_cents` (`BIGINT`) on `InventoryItem`. **Zero inventory valuation or COGS GL posting.** | `PARTIALLY IMPLEMENTED` (Ops only; `MISSING` GL) |

**Missing Core Tables:** `fiscal_years`, `accounting_periods`, `ar_invoices`, `ap_bills`, `credit_notes`, `debit_notes`, `bank_accounts`, `bank_statements`, `bank_reconciliations`, `cheques`, `tax_rates`, `tax_returns`, `fixed_assets`, `depreciation_schedules`, `cost_centers`, `budgets`, `budget_lines`, `fx_revaluations`, `accounting_audit_logs`, `outbox_events`.

---

## 3. Backend Services & Routers (`apps/api_python/`)

| File | Component / Class | Capabilities Implemented | Audit Status |
|---|---|---|---|
| `accounting_service.py` | `AccountingService`, `calculate_escrow_split`, `resolve_effective_fee_schedule`, `calculate_managed_brokerage_spread` | Double-entry posting (`post_journal_entry`), Escrow funding (`fund_escrow_deposit`), 40% fuel advance (`disburse_fuel_advance`), Escrow release & settlement (`settle_escrow_and_release_carrier_payout`), Direct truck rental settlement (`post_direct_truck_rental_settlement`), Reversal (`reverse_journal_entry`). | `IMPLEMENTED BUT DEFECTIVE` (COA code mismatch `4020`/`4030`, missing QuickPay cash outflow JE) |
| `currency_and_accounting_v2.py` | `MultiCurrencyFxService`, `usd_cents_to_local_minor`, `local_minor_to_usd_cents`, `format_currency_from_usd_cents` | 16-currency specs, `get_latest_rate_snapshot`, `publish_fx_rate`, `convert_from_usd_cents`, `build_trial_balance`, `build_income_statement`. | `IMPLEMENTED BUT DEFECTIVE` (12 currencies in RAM `_EXTENDED_FX_OVERRIDES`, defective TB tenant filter, no IS tenant filter) |
| `main.py` | FastAPI accounting & FX routes (`L417-755`) | `GET/POST /api/v2/fx/rates`, `POST /api/v2/fx/convert`, `POST /api/v2/accounting/escrow/*`, `POST /api/v2/accounting/journals/{id}/reverse`, `GET /api/v2/accounting/trial-balance`, `GET /api/v2/accounting/income-statement`, `GET /api/v2/accounting/chart-of-accounts`, `POST /api/v2/accounting/journals/validate`, `POST /api/v2/accounting/actions/simulate`. | `IMPLEMENTED BUT DEFECTIVE` (**Zero Auth/RBAC**, conflicting `CANONICAL_GAAP_CHART`, broken `ESCROW_RELEASE` simulation) |
| `admin_rbac_router.py` | `POST /api/v2/admin/super/pricing`, `POST /api/v2/admin/super/ledger/adjust` | Pricing guardrail updates & manual journal adjustment endpoint. | `IMPLEMENTED BUT DEFECTIVE` (Spoofable `X-Actor-Role`, no JWT validation, writes to RAM `_AUDIT_LOGS`, no DB persistence) |
| `routers_marketplace.py` | `POST /v2/marketplace/trucks/rent` | Optional immediate posting via `AccountingService.post_direct_truck_rental_settlement` when `settle_immediately=True`. | `PARTIALLY IMPLEMENTED` (No auth; only posts if flag set) |
| `tenant_db.py` | `TenantDbRouter`, `get_tenant_async_session`, `provision_isolated_postgres_db` | Per-tenant isolated PG/SQLite DB routing & AES-256-GCM DSN encryption. | `PARTIALLY IMPLEMENTED` (Accounting routes do not use it; tenant DB bootstrap does not seed `gl_accounts`) |

---

## 4. Shared Contracts (`packages/shared-contracts/src/`)

| File | Exports | Purpose | Audit Status |
|---|---|---|---|
| `currency.ts` | `CURRENCY_SPECS`, `GAAP_ACCOUNTS`, `calculateEscrowSplit`, `validateBalancedJournalEntry`, `buildEscrowFundingJournal`, `buildFuelAdvanceJournal`, `buildEscrowSettlementJournal`, `buildManagedBrokerageJournal`, `computeDetentionCents` | TypeScript mirror of multi-currency conversion, escrow split, and GAAP journal builders. | `IMPLEMENTED BUT DEFECTIVE` (`Math.round` vs Python `//`, `buildFuelAdvanceJournal` credits `1000` vs Python `1010`) |
| `operationsGovernance.ts` | `buildPaymentSettlementJournal`, `buildPaymentHoldJournal`, `buildRefundOrCancellationJournal` | Journal builders for partial/full payments, dispute holds (uses unseeded GL `2150`), and refunds. | `PARTIALLY IMPLEMENTED` (RAM-only consumers) |
| `monetizationCms.ts` | `buildSubscriptionBillingJournal` | SaaS subscription billing journal (`DR 1000 / CR 4040`). | `PARTIALLY IMPLEMENTED` (RAM-only consumer) |

---

## 5. Frontend Next.js API Handlers & UI Components (`apps/web-marketplace/src/`)

| File | Role | Persistence Layer | Audit Status |
|---|---|---|---|
| `lib/accountingApiHandlers.ts` | Handles `GET /api/v2/accounting/overview`, `chart-of-accounts`; `POST /api/v2/accounting/journals/validate`, `journals/post`, `actions` | **Volatile RAM (`mockStore.ts`)** | `IMPLEMENTED BUT DEFECTIVE` (No RBAC, no tenant isolation, double-debits `1020` on release) |
| `app/api/v2/[...path]/route.ts` | Handles `accounting/journals`, `accounting/escrow/preview-split`, `accounting/escrow/fund`, `accounting/fuel-advance`, `accounting/settlement`, `fx/rates` | **Volatile RAM (`mockStore.ts`)** | `IMPLEMENTED BUT DEFECTIVE` (Never persists to PG; missing carrier/shipper ownership checks on escrow actions) |
| `lib/adminStore.ts` & `lib/adminApiHandlers.ts` | `buildTrialBalanceSnapshot`, `buildHybridRevenueLedgerBreakdown`, `super/fx`, `super/pricing`, `super/ledger/adjust`, prepaid wallet deposit | **Volatile RAM (`mockStore.ts` + `adminStore.ts`)** | `IMPLEMENTED BUT DEFECTIVE` (RAM-only, 11-account COA conflicts with other 3 COAs) |
| `lib/governanceStore.ts` & `lib/governanceApiHandlers.ts` | `postBalancedGovernanceJournal`, payment receipts, holds/releases, refunds, cancellation fees | **Volatile RAM (`mockStore.ts` + `governanceStore.ts`)** | `IMPLEMENTED BUT DEFECTIVE` (RAM-only; uses unseeded GL `2150`) |
| `lib/monetizationCmsHandlers.ts` | SaaS tier checkout posting `DR 1000 / CR 4040` | **Volatile RAM (`mockStore.ts`)** | `IMPLEMENTED BUT DEFECTIVE` (RAM-only; no payment gateway settlement verification) |
| `components/AccountingEscrowLedgerPanel.tsx` | Interactive ledger & escrow posting desk (used in Super Admin, Shipper, Shipper Admin, Carrier consoles) | Calls `/v2/accounting/overview` & `/v2/accounting/actions` | `IMPLEMENTED BUT DEFECTIVE` (UI works against broken RAM handler; no reversal/approval/export controls) |
| `components/SuperAdminControlTower.tsx` | Displays Trial Balance, 4-stream revenue breakdown, FX publisher, manual journal adjustment modal | Calls `/v2/admin/super/*` | `PARTIALLY IMPLEMENTED` (Reads RAM store; no Balance Sheet/P&L/Cash Flow/export) |
| `components/PaymentLifecycleModal.tsx` | Payment receipts, holds, refunds, cancellation fees UI | Calls `/v2/governance/payments/*` | `PARTIALLY IMPLEMENTED` (RAM-only) |
| `components/ShipmentExpensesAndProofModal.tsx` | Road Sanad vouchers & Standby detention tracker | Shipment JSONB only (**no GL posting**) | `PARTIALLY IMPLEMENTED` (Ops only; `MISSING` GL) |
| `lib/excelPdfToolkit.ts` | SheetJS `.xlsx`, UTF-8 BOM `.csv`, hidden-iframe Print-to-PDF | Client-side export | `PARTIALLY IMPLEMENTED` (Not wired to Trial Balance, P&L, or GL exports) |

---

## 6. Automated Test Inventory

| File | Accounting Tests Included | Execution Result (Read-Only) |
|---|---|---|
| `apps/api_python/test_marketplace_and_accounting.py` | `test_escrow_split_quickpay_and_fuel_advance_exact_conservation`, `test_fuel_advance_exceeding_40_percent_raises_error`, `test_journal_line_rejects_dual_sided_or_zero_amounts`, `test_post_journal_entry_rejects_unbalanced_lines`, `test_four_currency_conversion_and_bilingual_formatting`, `test_live_postgres_end_to_end_escrow_double_entry_settlement` (skipped without `TEST_DATABASE_URL`) | 5 unit tests PASSED, 1 live PG test SKIPPED |
| `apps/api_python/test_tenant_isolation.py` | Tenant DB routing & DSN encryption tests (none test accounting isolation) | 5 unit tests PASSED |
| Frontend / Web Tests (`apps/web-marketplace`) | **None exist** (`0` `.test.ts` / `.spec.ts` files) | `MISSING` |
