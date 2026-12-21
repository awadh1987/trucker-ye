# 10 — Accounting Testing Gaps Audit (`trucker-ye`)

This report audits all automated tests in `/srv/trucker-ye/app` against the 17 required testing categories in Section 7 of `docs/Comprehensive Accounting System Audit.md`.

---

## 1. Existing Test Execution Summary (Strictly Read-Only Run)

Executed read-only with `TEST_DATABASE_URL` unset (zero writes to any PostgreSQL database) and pytest cache directed to `/tmp/pytest_audit_cache`:

```text
PYTHONPATH=/srv/trucker-ye/app /srv/trucker-ye/venv/bin/pytest -v -o cache_dir=/tmp/pytest_audit_cache \
  apps/api_python/test_marketplace_and_accounting.py apps/api_python/test_tenant_isolation.py
Result: 20 passed, 2 skipped in 4.29s
```

- **Accounting-specific tests that ran and passed (5):**
  1. `test_escrow_split_quickpay_and_fuel_advance_exact_conservation` (`test_marketplace_and_accounting.py:92`)
  2. `test_fuel_advance_exceeding_40_percent_raises_error` (`test_marketplace_and_accounting.py:113`)
  3. `test_journal_line_rejects_dual_sided_or_zero_amounts` (`test_marketplace_and_accounting.py:124`)
  4. `test_post_journal_entry_rejects_unbalanced_lines` (`test_marketplace_and_accounting.py:132`, mocked `AsyncSession`)
  5. `test_four_currency_conversion_and_bilingual_formatting` (`test_marketplace_and_accounting.py:156`)
- **Accounting integration test SKIPPED (1):**
  - `test_live_postgres_end_to_end_escrow_double_entry_settlement` (`test_marketplace_and_accounting.py:594`) — skipped unless `TEST_DATABASE_URL` is configured.
- **Note on `pytest` Invocation Defect:** Running `pytest` directly from `/srv/trucker-ye/app` without `PYTHONPATH=/srv/trucker-ye/app` fails with `ModuleNotFoundError: No module named 'apps'` because `pyproject.toml` does not set `pythonpath = ["."]`.

---

## 2. 17-Category Accounting Test Coverage Matrix

| # | Test Category (Section 7) | Status | Severity | Evidence & Specific Gaps |
|---|---|---|---|---|
| 1 | **Unit Tests (Backend)** | `PARTIALLY IMPLEMENTED` | `MEDIUM` | 5 unit tests in `test_marketplace_and_accounting.py` cover split math, 40% cap, dual-sided line rejection, unbalanced rejection, and 4-currency conversion. Missing tests for `resolve_effective_fee_schedule`, `calculate_managed_brokerage_spread`, and the other 12 currencies. |
| 2 | **Integration Tests (Backend DB)** | `PARTIALLY IMPLEMENTED` | `HIGH` | Only 1 skipped PG test (`test_live_postgres_end_to_end_escrow_double_entry_settlement`). Does NOT assert Trial Balance, Income Statement, GL account names, or QuickPay cash balance! |
| 3 | **API Tests (FastAPI & Next.js)** | `MISSING` | `CRITICAL` | Zero API tests for `/api/v2/accounting/escrow/*`, `/journals/*/reverse`, `/trial-balance`, `/income-statement`, `/fx/rates`, `/admin/super/ledger/adjust`, or any Next.js `/api/v2/accounting/*` route. |
| 4 | **Database Constraint Tests** | `MISSING` | `HIGH` | No test verifies PostgreSQL `CheckConstraint` enforcement (`ck_journal_entry_balanced_debits_eq_credits`, `ck_jl_strictly_one_side_positive`, `ck_escrow_fuel_advance_max_40pct`) or `idempotency_key` unique violation directly against DB. |
| 5 | **Frontend Component Tests** | `MISSING` | `HIGH` | Zero `.test.ts` / `.test.tsx` files in `apps/web-marketplace/` or `packages/shared-contracts/`. `AccountingEscrowLedgerPanel.tsx`, `PaymentLifecycleModal.tsx`, and `currency.ts` have **0% automated test coverage**. |
| 6 | **UI / E2E Tests** | `MISSING` | `HIGH` | No Playwright/Cypress E2E tests for Escrow Fund → Fuel Advance → Settlement → Trial Balance verification. |
| 7 | **Financial Calculation Tests** | `PARTIALLY IMPLEMENTED` | `HIGH` | Python `calculate_escrow_split` is tested, but **no cross-language parity test** exists between TS `calculateEscrowSplit` (`Math.round`) and Python `calculate_escrow_split` (`//`), which would have caught DEF-12! |
| 8 | **Journal Balancing Tests** | `PARTIALLY IMPLEMENTED` | `HIGH` | Rejects unbalanced lines on mock session, but no test verifies Trial Balance `total_debit == total_credit` after multi-step escrow + fuel advance + reversal cycles. |
| 9 | **Multi-Currency Tests** | `PARTIALLY IMPLEMENTED` | `MEDIUM` | Only 4 currencies tested (`USD, SAR, YER_ADEN, YER_SANAA`); 3-decimal GCC currencies (`KWD, BHD, OMR, JOD`) and PG extended-currency persistence are untested. |
| 10 | **Exchange Revaluation Tests** | `MISSING` | `HIGH` | Feature does not exist; 0 tests. |
| 11 | **Period Closing Tests** | `MISSING` | `CRITICAL` | Feature does not exist; 0 tests. |
| 12 | **Concurrency Tests** | `MISSING` | `CRITICAL` | Zero tests simulating concurrent `fund_escrow_deposit`, `disburse_fuel_advance`, or `settle_escrow_and_release_carrier_payout` requests racing on the same `EscrowContract`. |
| 13 | **Idempotency Tests** | `MISSING` | `CRITICAL` | Zero tests verifying that replaying `post_journal_entry`, `fund_escrow_deposit`, or `reverse_journal_entry` with the same `idempotency_key` returns the original entry without double-posting. |
| 14 | **Authorization / RBAC Tests** | `MISSING` | `CRITICAL` | Zero tests verifying `401`/`403` on unauthenticated or unauthorized roles (`DRIVER`, `SHIPPER_ADMIN`, `PLATFORM_OPS`) hitting FastAPI or Next.js accounting/FX endpoints. |
| 15 | **Multi-Tenant Isolation Tests (Accounting)** | `MISSING` | `CRITICAL` | `test_tenant_isolation.py` tests `tenants` table isolation in SQLite, but has **zero tests** for cross-tenant `journal_entries`, `trial_balance`, or `escrow_contracts` isolation. |
| 16 | **Accounting Integration Tests (ERP)** | `MISSING` | `HIGH` | Zero tests for `post_direct_truck_rental_settlement`, `reverse_journal_entry`, `ESCROW_HOLD`/`ESCROW_RELEASE` round-trip balance clearing, or subscription/payment lifecycle journals. |
| 17 | **Financial Regression Tests** | `MISSING` | `HIGH` | No golden-master regression suite asserting COA code-to-name alignment or zero-drift Trial Balance across releases. |

---

## 3. Critical Untested Scenarios That Allowed Defects Into `main`

Had the following 6 tests existed, **6 of the 9 CRITICAL defects** would have failed CI immediately:
1. `test_coa_single_source_of_truth` → would have caught **DEF-04** (4 conflicting COAs).
2. `test_escrow_hold_then_release_clears_1020_to_zero` → would have caught **DEF-05** (double-debit of `1020`).
3. `test_quickpay_settlement_reduces_cash_and_clears_carrier_payable` → would have caught **DEF-06**.
4. `test_unauthenticated_accounting_and_fx_endpoints_return_401` → would have caught **DEF-02 & DEF-03**.
5. `test_driver_role_cannot_post_manual_journal_or_view_other_tenant_ledger` → would have caught **DEF-07**.
6. `test_ui_posted_journal_persists_in_postgres_across_restart` → would have caught **DEF-01**.
