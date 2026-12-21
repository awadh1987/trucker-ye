# 03 — Comprehensive Accounting Requirements Matrix (`trucker-ye`)

Every requirement from Section 4 (Domains A–P) and Sections 5–7 of `docs/Comprehensive Accounting System Audit.md` is evaluated end-to-end (`UI → API → Service/Engine → DB → Tests`) with exact status, severity, and file-level evidence.

**Legend:** `IMPLEMENTED` | `PARTIALLY IMPLEMENTED` | `IMPLEMENTED BUT DEFECTIVE` | `MISSING` | `NOT VERIFIED` | `NOT APPLICABLE`  
**Severity:** `CRITICAL` | `HIGH` | `MEDIUM` | `LOW`

---

## Domain A: Financial Foundation & Accounting Configuration

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Entity Financial Settings | `PARTIALLY IMPLEMENTED` | `HIGH` | `Tenant` has `default_currency`, `default_locale`, `tax_vat_number` (`models.py:299-310`), but no accounting method (accrual/cash), fiscal year-end, functional currency lock, or reporting currency settings. |
| Chart of Accounts (COA) | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | 4 conflicting COAs across `models.py:1532` (17 accts), `accounting_service.py:52` (12 consts), `adminStore.ts:44` (11 accts), and `accountingApiHandlers.ts:16`/`main.py:617` (9 accts). No CRUD UI/API to manage COA. |
| Account Types & Normal Balance | `IMPLEMENTED` | `LOW` | `AccountCategory` (5 GAAP categories) & `NormalBalance` (`DEBIT`/`CREDIT`) in `models.py:249-263`, `GlAccount` (`models.py:1135`). |
| Account Hierarchy / Roll-up / Posting Levels | `MISSING` | `HIGH` | `GlAccount` is flat; no `parent_account_id`, account level, header/posting flag, or tree roll-up. |
| Control Accounts | `MISSING` | `HIGH` | No `is_control_account` flag or restriction preventing direct manual posting to AR (`1100`), AP (`2000`), or Escrow (`1010`/`2100`). |
| Auto-Posting Configuration | `PARTIALLY IMPLEMENTED` | `HIGH` | Posting account codes are hardcoded constants in `accounting_service.py:52-60` and `currency.ts:348-360` with mismatches; not configurable per tenant or operation type. |
| Default Operation Accounts | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | Hardcoded defaults collide (`4020` = Freight Commission AND Truck Rental in `accounting_service.py`; `4030` = QuickPay vs WMS in `models.py`). |
| Currency Precision & Rounding | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | Integer USD cents (`BIGINT`) + 16-currency `minor_unit_decimals` (0/2/3). However, TS uses `Math.round` while Python uses `//` floor division (`currency.ts:520` vs `accounting_service.py:216`). |
| Fiscal Years & Accounting Periods | `MISSING` | `CRITICAL` | No `fiscal_years` or `accounting_periods` tables, APIs, or UI anywhere in the repo. |
| Accounting Dimensions | `MISSING` | `MEDIUM` | `JournalLine` has only `tenant_id` (`models.py:1211`); no branch, cost center, project, corridor, or vehicle dimension FKs. |
| Accounting Policies | `MISSING` | `MEDIUM` | Only static markdown doc `docs/03_Localization_Currency_and_GAAP_Spec.md`; no system-enforced policy config. |
| Document Numbering Sequences | `IMPLEMENTED BUT DEFECTIVE` | `MEDIUM` | `_generate_doc_number` (`accounting_service.py:352`) uses random hex (`JE-YYYYMMDD-XXXXXX`), not gapless sequential numbering required by statutory audit. |

---

## Domain B: General Ledger (GL)

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Journal Entries (Core) | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | FastAPI `AccountingService.post_journal_entry` persists balanced JEs to PG; Next.js UI posts to volatile RAM `mockStore.ts` (`accountingApiHandlers.ts:237`). |
| Manual Journals | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | Next.js `super/ledger/adjust` & `journals/post` write to RAM only; FastAPI `admin_rbac_router.py:224` does not persist to DB at all. |
| Recurring Journals | `MISSING` | `MEDIUM` | No recurring journal templates or scheduler. |
| Reversing Journals (Auto-Reverse) | `MISSING` | `MEDIUM` | Only manual on-demand reversal exists in FastAPI; no auto-reversing accrual flag/date. |
| Accrual Entries | `PARTIALLY IMPLEMENTED` | `MEDIUM` | `BROKERAGE_ACCRUAL` exists only in simulation/RAM (`accountingApiHandlers.ts:307`); no period-end expense/revenue accrual workflow. |
| Adjustment Entries | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `MANUAL_ADJUSTMENT` exists in Next.js RAM & FastAPI non-persistent mock (`admin_rbac_router.py:224`). |
| Opening Balances | `MISSING` | `HIGH` | No opening balance import, posting, or carry-forward workflow. |
| Journal Approval Workflow | `MISSING` | `CRITICAL` | `JournalStatus` has only `POSTED` and `REVERSED` (`models.py:266`); no `DRAFT` or `PENDING_APPROVAL` state, no maker-checker. |
| Journal Posting | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | Works in FastAPI PG (`accounting_service.py:429`) with idempotency, but unauthenticated; UI bypasses it completely. |
| Journal Reversal | `PARTIALLY IMPLEMENTED` | `HIGH` | `AccountingService.reverse_journal_entry` (`accounting_service.py:837`) creates mirror entry in PG, but has **no UI button**, **no Next.js handler**, and **no auth** on FastAPI route. |
| General Ledger / Account Ledger | `MISSING` | `HIGH` | No per-account chronological GL ledger query with running balance in FastAPI or Next.js. |
| Trial Balance | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | FastAPI `build_trial_balance` (`currency_and_accounting_v2.py:553`) has defective tenant `WHERE` after `outerjoin`; Next.js `buildTrialBalanceSnapshot` (`adminStore.ts:863`) reads volatile RAM. |
| Account Reconciliation | `MISSING` | `HIGH` | No GL account clearing/reconciliation module (e.g., escrow clearing `1020`, AP/AR clearing). |
| Suspense Accounts | `MISSING` | `MEDIUM` | No suspense account workflow or unallocated items resolution. |
| Intercompany Journals | `MISSING` | `MEDIUM` | No intercompany due-to/due-from journal generation. |
| Journal Audit Trail | `PARTIALLY IMPLEMENTED` | `HIGH` | `JournalEntry` stores `created_by_user_id` & `posted_at`, but FastAPI takes `actor_user_id` from unauthenticated request body; Next.js audit log is in-memory (`adminStore.ts`). |

---

## Domain C: Accounts Receivable (AR)

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Customer Management & Balances | `PARTIALLY IMPLEMENTED` | `HIGH` | Shipper `Tenant` exists; no AR subledger balance table or live customer balance query. |
| Sales Invoices | `MISSING` | `CRITICAL` | No `invoices` table or AR invoice lifecycle (`DRAFT → ISSUED → PAID`). Only print HTML template in `excelPdfToolkit.ts` and string `invoiceNumber` in RAM subscriptions. |
| Debit & Credit Notes | `MISSING` | `HIGH` | Refund journal in `operationsGovernance.ts:262` calls itself a credit memo in RAM only; no persistent credit/debit note documents. |
| Cash Receipts & Collections | `PARTIALLY IMPLEMENTED` | `HIGH` | `buildPaymentSettlementJournal` (`governanceApiHandlers.ts:394`) posts to RAM only; FastAPI `fund_escrow_deposit` records trust deposit only. |
| Customer Advances / Deposits | `PARTIALLY IMPLEMENTED` | `MEDIUM` | Shipper Escrow Deposit (`2100`) & Prepaid Wallet (`adminApiHandlers.ts:1328`, RAM only). |
| Customer Settlements / Allocation | `MISSING` | `HIGH` | No invoice-to-receipt payment allocation engine. |
| AR Aging Analysis | `MISSING` | `HIGH` | No 30/60/90/120+ day aging report or due-date tracking. |
| Credit Limits | `PARTIALLY IMPLEMENTED` | `MEDIUM` | `creditLimitCents` stored in RAM (`adminStore.ts:835`), never enforced during shipment booking or invoicing. |
| Customer Statements | `MISSING` | `HIGH` | `adminStore.ts:1032` claims "OWN INVOICES" in RBAC matrix, but no customer statement generator exists. |
| Bad Debt Provision & Write-offs | `MISSING` | `HIGH` | No ECL/allowance for doubtful accounts (IFRS 9) or write-off workflow. |
| Revenue Recognition | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | Escrow commission recognized at settlement, SaaS subscription recognized 100% upfront in RAM (`monetizationCmsHandlers.ts:591`) without deferred revenue amortization (IFRS 15). |

---

## Domain D: Accounts Payable (AP)

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Vendor / Carrier Management | `PARTIALLY IMPLEMENTED` | `MEDIUM` | Carrier `Tenant` exists; no vendor master accounting terms or AP subledger. |
| Purchase / Carrier Invoices | `MISSING` | `CRITICAL` | No `ap_bills` or vendor invoice table; `CarrierSettlement` only tracks escrow payouts. |
| AP Debit & Credit Notes | `MISSING` | `HIGH` | Not implemented. |
| Payment Vouchers / Disbursements | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | `CarrierSettlement` sets `is_paid=True` on QuickPay without posting cash outflow JE (`DR 2000 / CR 1010`). |
| Vendor Advances | `PARTIALLY IMPLEMENTED` | `MEDIUM` | 40%-capped Carrier Fuel Advance (`GL 1150`) implemented in FastAPI PG and Next.js RAM (with conflicting credit accounts `1010` vs `1000`). |
| Payment Scheduling | `MISSING` | `MEDIUM` | No AP payment run / batch scheduling. |
| 3-Way Matching (PO / GRN / Invoice) | `MISSING` | `HIGH` | `ProcurementOrderRecord` tracks `grn_reference` & `received_pallets` (`models.py:1357`), but no AP invoice or 3-way match exists. |
| Vendor Reconciliation / AP Aging / Statements | `MISSING` | `HIGH` | None implemented. |
| Withholding Tax (WHT) | `MISSING` | `HIGH` | No WHT calculation or GL liability. |
| Duplicate Invoice Detection | `MISSING` | `HIGH` | No vendor invoice table or duplicate check. |

---

## Domain E: Cash & Bank Management

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Cash Accounts | `PARTIALLY IMPLEMENTED` | `HIGH` | GL `1000` (Operating Cash) & `1010` (Escrow Trust Cash) exist, but no cash book or cash register entity. |
| Cash Receipts & Payments | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | Escrow funding debits `1010`; QuickPay settlement fails to credit `1010`/`1000`; UI `ESCROW_HOLD` credits `1010` erroneously. |
| Bank Accounts & Bank Transfers | `MISSING` | `HIGH` | No `bank_accounts` master, IBAN/SWIFT management, or inter-bank transfer journals. |
| Cheque & Post-Dated Cheque (PDC) Management | `MISSING` | `MEDIUM` | Not implemented. |
| Bank Reconciliation & Statement Import | `MISSING` | `CRITICAL` | No bank statement import (CSV/OFX/MT940), auto-matching, or reconciliation workflow. |
| Cash Flow & Cash Forecasting | `MISSING` | `HIGH` | No Cash Flow Statement or liquidity forecast. |
| Petty Cash & Cash Position Reporting | `MISSING` | `MEDIUM` | Not implemented (Road Sanad vouchers in `Shipment.official_vouchers` are not linked to petty cash or GL). |

---

## Domain F: Multi-Currency Management

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Multi-Currency Support | `PARTIALLY IMPLEMENTED` | `HIGH` | 16 currencies defined in `currency_and_accounting_v2.py` & `currency.ts` (distinct `YER_ADEN` and `YER_SANAA`). However, PostgreSQL `currency_code_enum` only supports 4 (`USD, SAR, YER_ADEN, YER_SANAA`); 12 others fall back to volatile `_EXTENDED_FX_OVERRIDES` dict (`currency_and_accounting_v2.py:69`). |
| Base / Functional / Presentation Currency | `PARTIALLY IMPLEMENTED` | `MEDIUM` | Base ledger is USD cents; presentation currency conversion works in reports/UI; no per-tenant functional currency selection. |
| Historical & Transaction FX Rates | `PARTIALLY IMPLEMENTED` | `MEDIUM` | `FxRateSnapshot` stores timestamped rates; `JournalLine` stores `original_currency`, `original_amount_minor`, `fx_rate_to_usd`. However, `reverse_journal_entry` re-fetches *latest* FX rate instead of using original rate! |
| Foreign Currency Revaluation | `MISSING` | `CRITICAL` | No period-end revaluation of open foreign-currency AR/AP/Cash balances (IAS 21). |
| Realized & Unrealized FX Gain/Loss | `MISSING` | `CRITICAL` | GL `5100 FX Conversion & Treasury Spread Expense` is seeded in `models.py:1550` but **never posted to anywhere in the codebase**. |
| Currency Translation & Rounding | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | Rounding uses `ROUND_HALF_UP` in Python `Decimal` and `Math.round` in TS float; no FX translation reserve (OCI). |
| Foreign Currency Reconciliation | `MISSING` | `HIGH` | Not implemented. |

---

## Domains G, H, I, J, K, L, M (Summary Matrix)

| Domain & Requirement | Status | Severity | Evidence & Notes |
|---|---|---|---|
| **G. Fixed Assets** (Register, Categories, Acquisition, Capitalization, Depreciation, Transfer, Disposal, Revaluation, Impairment, Components, Reports) | `MISSING` | `HIGH` | **0% implemented.** Critical gap for a commercial fleet/logistics platform owning/tracking trucks & warehouses. |
| **H. Cost & Management Accounting** (Cost/Profit Centers, Elements, Allocation, Overhead, Product/Service/Route Costing, Variance, Dimensions) | `MISSING` (except free-text `donor_or_cost_center`) | `MEDIUM` | Only `ProcurementRequisitionRecord.donor_or_cost_center` (`models.py:1278`). No cost centers table or GL dimensions. |
| **I. Budgeting & Financial Planning** (Annual/Dept/Branch/Project/CC Budgets, Approval, Control, Actual vs Budget, Forecasting) | `MISSING` (except `estimated_budget_cents`) | `MEDIUM` | Only `estimated_budget_cents` on PRs/Tenders. No budget engine or variance reporting. |
| **J. Tax Management** (VAT, WHT, Sales/Purchase Tax, Exemptions, Effective Dates, Tax Calculation, Returns, Reconciliation, Audit Trail) | `MISSING` | `HIGH` | Only `Tenant.tax_vat_number` & unused GL `2200`. Zero tax calculation or statutory reporting (Yemen/GCC VAT). |
| **K. Financial Closing & Fiscal Year** (Fiscal Years, Periods, Open/Close/Lock, Month/Year-End Close, Accruals, P&L Close, Retained Earnings, Carry-Forward, Post-Closing TB) | `MISSING` | `CRITICAL` | **0% implemented.** No period tables, no date-lock validation on posting, no closing entries to `3000`. |
| **L. Financial Statements — Trial Balance** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | FastAPI `GET /api/v2/accounting/trial-balance` (unauthenticated, defective `tenant_id` filter); Next.js `buildTrialBalanceSnapshot` (volatile RAM). |
| **L. Financial Statements — Income Statement (P&L)** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | FastAPI `GET /api/v2/accounting/income-statement` (unauthenticated, no `tenant_id` or date range filter, misclassified `4020`/`4030`). Not exposed in Next.js UI. |
| **L. Financial Statements — Balance Sheet, Cash Flow, Equity Statement, Notes** | `MISSING` | `CRITICAL` | Completely absent in both FastAPI and Next.js. |
| **L. Financial Reports — Aging, Bank Recon, Fixed Assets, Tax, Cost, Budget, Comparative, Drill-down, Excel/PDF** | `MISSING` (except operational PDF/Excel toolkit) | `HIGH` | `excelPdfToolkit.ts` supports `.xlsx`/`.csv`/Print-PDF for operational tables, NOT wired to financial statements. |
| **M. Consolidation & Multi-Company** (Intercompany, Eliminations, Translation, Group COA, Consolidated Statements) | `MISSING` | `MEDIUM` | Not implemented (`NOT APPLICABLE` for single-tenant SMEs, `MISSING` for multi-entity holding/platform consolidation). |

---

## Domain N: Internal Control & Financial Governance

| Requirement | Status | Severity | Evidence & End-to-End Trace |
|---|---|---|---|
| Segregation of Duties (Maker-Checker) | `MISSING` | `CRITICAL` | Any authorized (or unauthenticated on FastAPI) actor can create and immediately post journals with zero second-party approval. |
| Role-Based Access Control (RBAC) | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | FastAPI `/api/v2/accounting/*` & `/api/v2/fx/rates` have **no auth**; `admin_rbac_router.py` trusts spoofable `X-Actor-Role`; Next.js `accountingApiHandlers.ts` lacks role checks. |
| Multi-Level Approval Workflows | `MISSING` | `HIGH` | No approval workflows for journals, payouts, or credit limits (only PR stage string in Procurement). |
| Posting & Period Lock Permissions | `MISSING` | `CRITICAL` | No posting permission gate or period lock permission. |
| Audit Trail & Change History | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `adminStore.ts` `auditLogs` & `admin_rbac_router.py` `_AUDIT_LOGS` are volatile in-memory lists. |
| Financial Document Traceability | `PARTIALLY IMPLEMENTED` | `MEDIUM` | `JournalEntry` has `reference_type`/`reference_id`; UI links to `/shipments/[id]`, but RAM journals vanish on restart. |
| Duplicate Transaction Prevention | `PARTIALLY IMPLEMENTED` | `HIGH` | FastAPI `JournalEntry.idempotency_key` unique constraint works; Next.js `withIdempotency` uses in-memory cache (`monetizationCmsStore.ts`). |
| Unauthorized Posting Prevention | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | Broken on both FastAPI (no auth) and Next.js `accountingApiHandlers.ts` (any logged-in role). |
| Financial Limits & Fraud Indicators | `PARTIALLY IMPLEMENTED` | `MEDIUM` | 40% fuel advance cap enforced in DB & code; no per-user posting limits or anomaly alerts. |
| Reversal Controls | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | FastAPI `reverse_journal_entry` checks `status == REVERSED`, but has no auth, no reason audit persistence beyond description, and no UI. |

---

## Domains O, P & Technical / UI / Testing Audit Summary

| Area | Status | Severity | Key Finding |
|---|---|---|---|
| **O. Accounting Standards (IAS 1, 2, 7, 8, 10, 12, 16, 19, 21, 36, 37; IFRS 9, 15, 16)** | `MISSING` / `PARTIALLY IMPLEMENTED` | `HIGH` | See `09-Accounting-Standards-Compliance.md` for full 14-standard matrix. |
| **P. ERP Financial Integration** | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | See `06-Financial-Integration-Audit.md` (Escrow/Rental partial; Procurement/Tenders/WMS/Customs/Sanad/Detention = 0% GL). |
| **Technical: Financial Data Integrity** | `PARTIALLY IMPLEMENTED` | `CRITICAL` | `BIGINT` USD cents & PG check constraints are strong; UI RAM store & COA mismatches corrupt balances. |
| **Technical: Transaction Management & Outbox** | `PARTIALLY IMPLEMENTED` | `HIGH` | FastAPI uses async transactions + `with_for_update()`; no transactional outbox, retry/DLQ, or optimistic concurrency tokens. |
| **Technical: Multi-Tenancy Isolation** | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | FastAPI accounting ignores `get_tenant_async_session`; Next.js `store.journalEntries` is global across all tenants. |
| **UI / UX Accounting Audit** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `AccountingEscrowLedgerPanel` posts to broken RAM handler; missing COA manager, reversal UI, Balance Sheet, P&L, Cash Flow, period close, exports. |
| **Automated Testing** | `PARTIALLY IMPLEMENTED` | `HIGH` | 20 pytest unit tests pass (2 PG skipped); 0 frontend accounting tests; major scenario gaps (see `10-Accounting-Testing-Gaps.md`). |
