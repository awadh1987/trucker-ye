# 11 — Recommended Implementation Roadmap (`trucker-ye`)

This phased roadmap sequences remediation strictly by **financial risk, security exposure, and architectural dependencies** to lift `trucker-ye` from its current **20.61 / 100 (Weak)** state to a trustworthy, audit-ready enterprise accounting system.

---

## Phase 0 — Security Containment & Ledger Integrity Emergency Fixes (P0 — Weeks 1–2)

**Goal:** Stop active security vulnerabilities, eliminate split-brain RAM persistence, and fix broken double-entry postings.

1. **Lock Down All FastAPI Accounting & FX Endpoints (`DEF-02`, `DEF-03`):**
   - Add strict JWT verification dependency (`get_current_verified_user`) and role guards (`FINANCE_CONTROLLER`, `ACCOUNTANT`, `SUPER_ADMIN`) on all `/api/v2/accounting/*` and `/api/v2/fx/rates` routes in `apps/api_python/main.py`.
   - Derive `actor_user_id` and `tenant_id` exclusively from the verified JWT—remove `actor_user_id` from request payloads.
   - Replace spoofable `X-Actor-Role`/`X-Actor-Tenant` header parsing in `apps/api_python/admin_rbac_router.py` with verified JWT claims and real 2FA token validation.
   - Fail-closed if `JWT_SECRET_KEY`, `TENANT_DB_ENCRYPTION_KEY`, or `TRUCKER_INTERNAL_API_KEY` are unset in production.
2. **Eliminate Split-Brain In-Memory UI Ledger (`DEF-01`, `DEF-07`):**
   - Extend `pg_platform_router.py` (or proxy directly to authenticated FastAPI accounting endpoints) so Next.js `/api/v2/accounting/*`, `/api/v2/admin/super/ledger/adjust`, `/api/v2/fx/rates`, and escrow/payment routes read/write **PostgreSQL** (`journal_entries`, `journal_lines`, `escrow_contracts`, `fx_rate_snapshots`), never `mockStore.ts`.
   - Enforce role-based access (`FINANCE_CONTROLLER`, `ACCOUNTANT`, `SUPER_ADMIN`) and strict `tenant_slug` / shipment ownership checks in Next.js accounting & escrow handlers.
3. **Unify the Chart of Accounts into One Canonical DB-Backed Schema (`DEF-04`):**
   - Reconcile all 4 conflicting COA definitions into one authoritative `gl_accounts` seed (eliminate duplicate `1150`/`1200`, fix `4000`/`4010`/`4020`/`4030` collisions, seed `2150` Dispute Reserve if used).
   - Seed `gl_accounts` and `fx_rate_snapshots` inside `tenant_db.py:bootstrap_tenant_engine_schema` and route tenant accounting requests via `get_tenant_async_session` (`DEF-08`).
4. **Fix Corrupted Double-Entry Postings & Rounding (`DEF-05`, `DEF-06`, `DEF-11`, `DEF-12`, `DEF-13`):**
   - Fix `ESCROW_RELEASE` (`CR 1020` or `DR 2100`) so clearing accounts net to zero.
   - Post the cash disbursement entry (`DR 2000 Carrier Payables / CR 1010 Escrow Trust Cash`) whenever `CarrierSettlement.is_paid = True` (QuickPay or payout execution).
   - Align Fuel Advance credit account (`1010`) and deterministic rounding (`ROUND_HALF_UP` integer arithmetic) across Python and TypeScript.
   - Preserve original `fx_rate_to_usd` & `original_amount_minor` on `reverse_journal_entry`.
   - Fix `build_trial_balance(tenant_id=...)` by moving `tenant_id` into the `LEFT OUTER JOIN` `ON` clause, and add `tenant_id` + `from_date`/`to_date` filters to `build_income_statement` (`DEF-10`, `DEF-15`).

**Phase 0 Exit Criteria:** Zero unauthenticated accounting endpoints; 100% of UI journals persist to PostgreSQL; single unified COA; Trial Balance stays balanced and clears escrow to zero across full lifecycle; CI passes new P0 security & integrity test suite.

---

## Phase 1 — Core Accounting Foundation, Fiscal Closing & Financial Statements (P1 — Weeks 3–6)

**Goal:** Achieve IAS 1 / US GAAP baseline auditability and trustworthy financial statements.

1. **Fiscal Years & Accounting Periods:**
   - Add `fiscal_years` and `accounting_periods` tables (`OPEN`, `SOFT_CLOSED`, `LOCKED`).
   - Enforce period-open validation inside `AccountingService.post_journal_entry` and `reverse_journal_entry`.
   - Implement Month-End & Year-End Closing service (close `4xxx`/`5xxx`/`6xxx` to `3000 Retained Earnings`, generate opening balance carry-forward & post-closing Trial Balance).
2. **Journal Approval Workflow (Maker-Checker) & Immutable Audit Trail:**
   - Add `DRAFT` and `PENDING_APPROVAL` statuses to `JournalStatus`; require distinct `created_by_user_id != approved_by_user_id` for manual journals and adjustments above policy thresholds.
   - Add PostgreSQL `accounting_audit_logs` table and `BEFORE UPDATE OR DELETE` immutability triggers on posted `journal_lines`.
   - Replace random hex `JE-...` numbers with gapless per-tenant/per-year PostgreSQL sequences.
3. **Complete Core Financial Statements & Drill-Down:**
   - Implement **Balance Sheet**, **Cash Flow Statement (Indirect/Direct)**, **Statement of Changes in Equity**, and **Account Ledger Detail** (running balance + drill-down to source documents) in FastAPI and Next.js UI.
   - Wire `excelPdfToolkit.ts` (`.xlsx`, `.csv`, Print-to-PDF) to all financial statements and GL detail reports.
   - Remove `Math.max(0, ...)` loss-masking in `buildHybridRevenueLedgerBreakdown`.
4. **PostgreSQL Multi-Currency Enum & IAS 21 FX Engine:**
   - Migrate `currency_code_enum` to `VARCHAR(16)` or add all 16 currencies via Alembic so `_EXTENDED_FX_OVERRIDES` RAM dict is eliminated (`DEF-09`).
   - Implement realized FX gain/loss on settlement and period-end unrealized FX revaluation posting to GL `5100`.

---

## Phase 2 — Subledgers (AR/AP), Bank Reconciliation & Tax Engine (P2 — Weeks 7–11)

**Goal:** Enable real commercial invoicing, carrier payables, bank reconciliation, and Yemen/GCC VAT/WHT compliance.

1. **AR & AP Subledgers:**
   - Add `ar_invoices`, `ap_bills`, `credit_debit_notes`, `payment_allocations`, and `is_control_account` enforcement on `1100`/`2000`.
   - Build AR/AP Aging reports (0–30, 31–60, 61–90, 90+ days), Customer/Carrier Statements, duplicate vendor invoice detection, and IFRS 9 ECL bad debt provisioning.
   - Enforce `ShipperProcurementPolicy.creditLimitCents` and `dualSignoffThresholdCents` at booking/invoicing time.
2. **Cash & Bank Reconciliation:**
   - Add `bank_accounts`, `bank_transfers`, `bank_statement_lines`, and `bank_reconciliations` (CSV/OFX/MT940 import + auto-matching against GL `1000`/`1010`).
   - Add Cheque/PDC and Petty Cash registers (linking driver Road Sanad vouchers).
3. **Tax Management Engine (Yemen & GCC):**
   - Add `tax_codes`, `tax_rates` (effective-dated), VAT/WHT calculation hooks on freight, brokerage, rental, and subscription invoices posting to `2200`, and VAT/WHT return reports.
4. **IFRS 15 Deferred Revenue:**
   - Post annual/monthly SaaS subscriptions to `2300 Deferred Subscription Revenue` and amortize monthly to `4040` via scheduled recurring journals.

---

## Phase 3 — Full ERP Integration, Fixed Assets, Costing & Enterprise Governance (P3 — Weeks 12–16)

**Goal:** Close remaining ERP integration gaps and enterprise modules.

1. **ERP Submodule GL Integration via Transactional Outbox:**
   - Implement `outbox_events` table + reliable worker for Procurement (PO/GRN accruals & 3-way match), WMS (Inventory/COGS/Shrinkage under IAS 2), Customs Clearance (duties/fees to `2200`), Road Sanad vouchers, and Standby/Detention billing.
   - Fix or retire broken `apps/api_python/shipments_router.py` (`DEF-14`).
2. **Fixed Assets & Fleet Accounting (IAS 16):**
   - Add `fixed_assets`, `asset_categories`, and `depreciation_schedules` linked to `trucks` and `warehouses` (acquisition, monthly depreciation posting, disposal, impairment).
3. **Cost Centers, Corridor Profitability & Budgeting:**
   - Add `cost_center_id`, `branch_id`, and `project_id` dimensions to `journal_lines`; build Budget vs Actual variance and corridor/vehicle profitability reports.
4. **Multi-Company Consolidation (Optional / Holding Entities):**
   - Group COA mapping, intercompany due-to/due-from journals, elimination entries, and consolidated statements.
5. **Comprehensive Automated Test Suite:**
   - Add `pythonpath = ["."]` to `pyproject.toml`; enable CI live PostgreSQL integration tests; add Vitest/Playwright frontend accounting tests covering all 17 categories in `10-Accounting-Testing-Gaps.md`.
