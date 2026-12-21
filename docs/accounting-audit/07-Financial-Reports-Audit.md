# 07 — Financial Reports & Statements Audit (`trucker-ye`)

This report evaluates every financial statement and accounting report required under Domain L of `docs/Comprehensive Accounting System Audit.md`, verifying calculation accuracy, data source integrity, multi-currency translation, drill-down, and export capabilities.

---

## 1. Financial Statements & Reporting Inventory

| Report / Statement | Status | Severity | Implementation & Evidence | Accuracy & Trustworthiness Assessment |
|---|---|---|---|---|
| **Trial Balance (FastAPI)** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `GET /api/v2/accounting/trial-balance` → `MultiCurrencyFxService.build_trial_balance` (`currency_and_accounting_v2.py:553-620`) | Sums `POSTED` & `REVERSED` lines (correct for mirror reversals). **Defects:** (1) Unauthenticated; (2) `WHERE (JournalLine.tenant_id == tenant_id) \| (JournalLine.id.is_(None))` after `outerjoin` drops accounts used by other tenants; (3) No date-range/period filter; (4) Translates all balances at a single spot FX rate; (5) Not connected to Next.js UI. |
| **Trial Balance (Next.js UI)** | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | `buildTrialBalanceSnapshot` (`adminStore.ts:863-931`), `handleAccountingGet('overview')` (`accountingApiHandlers.ts:138-177`) | **Untrustworthy:** Reads volatile RAM `mockStore.journalEntries` pre-seeded with demo data; corrupted by `ESCROW_RELEASE` double-debiting `1020`; no tenant scoping; no date filters; lost on restart. |
| **Income Statement / P&L (FastAPI)** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `GET /api/v2/accounting/income-statement` → `MultiCurrencyFxService.build_income_statement` (`currency_and_accounting_v2.py:622-682`) | **Defects:** (1) Unauthenticated; (2) No `tenant_id` parameter (exposes platform-wide P&L only); (3) No `from_date`/`to_date` period filter (all-time cumulative); (4) Revenue misclassified due to COA mismatch (`4020`/`4030`); (5) Not rendered anywhere in Next.js UI. |
| **4-Stream Hybrid Revenue Breakdown (Next.js)** | `IMPLEMENTED BUT DEFECTIVE` | `HIGH` | `buildHybridRevenueLedgerBreakdown` (`adminStore.ts:939-984`), rendered in `SuperAdminControlTower.tsx` | Reads RAM Trial Balance; uses `Math.max(0, ...)` which **silently hides negative/contra revenue balances or net brokerage losses**! |
| **Balance Sheet** | `MISSING` | `CRITICAL` | Not implemented in FastAPI or Next.js. | Cannot verify `Assets = Liabilities + Equity` or current vs non-current classification (IAS 1). |
| **Cash Flow Statement (Direct/Indirect)** | `MISSING` | `CRITICAL` | Not implemented in FastAPI or Next.js. | Violates IAS 7; cannot distinguish Operating, Investing, and Financing cash flows. |
| **Statement of Changes in Equity** | `MISSING` | `HIGH` | Not implemented. | Violates IAS 1; Retained Earnings (`3000`) is never updated by closing entries. |
| **Notes to Financial Statements** | `MISSING` | `MEDIUM` | Not implemented. | No accounting policy notes, FX rate disclosures, or contingent liability disclosures. |
| **General Ledger / Account Ledger Detail** | `MISSING` | `HIGH` | Not implemented. | No chronological per-account transaction ledger with opening/running/closing balance. |
| **Journal Register / Journal Reports** | `PARTIALLY IMPLEMENTED` | `HIGH` | `GET /api/v2/accounting/journals` (`route.ts:1493`), `AccountingEscrowLedgerPanel.tsx:274` | RAM-only, capped at 40 rows in overview, no date/account/reference filtering, no server-side pagination, no export. |
| **AR & AP Aging Reports (30/60/90/120+)** | `MISSING` | `HIGH` | Not implemented. | No invoice due dates or aging buckets. |
| **Customer & Vendor Statements** | `MISSING` | `HIGH` | Not implemented. | RBAC matrix (`adminStore.ts:1032`) lists "OWN STATEMENTS" / "OWN INVOICES", but no endpoints or views exist. |
| **Bank Reconciliation Report** | `MISSING` | `CRITICAL` | Not implemented. | No bank ledger or statement matching. |
| **Fixed Assets & Depreciation Reports** | `MISSING` | `HIGH` | Not implemented. | No fixed asset register. |
| **Cost Accounting / Route Profitability Reports** | `MISSING` | `MEDIUM` | Not implemented. | No cost centers or route-level P&L. |
| **Budget vs Actual Report** | `MISSING` | `MEDIUM` | Not implemented. | No budget tables. |
| **Tax / VAT / WHT Returns & Reports** | `MISSING` | `HIGH` | Not implemented. | GL `2200` has zero postings and no tax reporting. |
| **Financial Ratios & Comparative Statements** | `MISSING` | `MEDIUM` | Not implemented. | No YoY/MoM comparative columns or liquidity/margin ratios. |
| **Drill-Down to Source Documents** | `PARTIALLY IMPLEMENTED` | `MEDIUM` | Deep links exist in notifications (`route.ts:6761`), not on Trial Balance rows. | Clicking a Trial Balance account row does not drill down to its journal lines or source shipment/escrow. |
| **Export to Excel (.xlsx) & PDF** | `PARTIALLY IMPLEMENTED` | `MEDIUM` | `excelPdfToolkit.ts` implements SheetJS `.xlsx`, UTF-8 BOM `.csv`, and Print-to-PDF with formula-injection sanitization. | **Not wired** to `AccountingEscrowLedgerPanel.tsx` or `SuperAdminControlTower.tsx` Trial Balance / Journal tables. |

---

## 2. Key Reporting Integrity Conclusions

1. **Statements Cannot Be Relied Upon:** Neither the FastAPI reports nor the Next.js Trial Balance can be used for financial management, investor reporting, tax filing, or external audit.
2. **Silent Masking of Losses:** `buildHybridRevenueLedgerBreakdown` (`adminStore.ts:945-955`) wraps every stream in `Math.max(0, ...)`, masking negative brokerage spreads or refund-driven negative revenue.
3. **Currency Translation Distortion:** `build_trial_balance` converts all historical USD-cent balances using the *latest* FX rate, without separating historical-rate equity/P&L items from closing-rate monetary items (IAS 21).
