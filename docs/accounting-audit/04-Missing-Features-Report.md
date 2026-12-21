# 04 — Missing Features Report (`trucker-ye`)

This report documents every enterprise accounting module and capability confirmed `MISSING` after exhaustive inspection of `apps/api_python/`, `apps/web-marketplace/`, `packages/shared-contracts/`, and Alembic migrations.

---

## 1. Critical Missing Capabilities (Production Blockers)

| # | Missing Feature | Domain | Business & Accounting Impact |
|---|---|---|---|
| 1 | **Fiscal Years, Accounting Periods & Period Locking** | Financial Closing (K) | Without open/closed/locked periods, backdated or post-audit entries can silently alter historical financial statements. Violates IAS 1, IAS 8, and basic statutory auditability. |
| 2 | **Month-End & Year-End Closing Engine** | Financial Closing (K) | No mechanism to close Revenue (`4xxx`) and Expense (`5xxx`/`6xxx`) accounts into Retained Earnings (`3000`) or carry forward opening balances into a new fiscal year. |
| 3 | **Core Financial Statements (Balance Sheet, Cash Flow, Changes in Equity, Notes)** | Financial Reporting (L) | Platform cannot produce an IAS 1 complete set of financial statements. Stakeholders, auditors, banks, and regulators cannot verify solvency, liquidity, or equity movements. |
| 4 | **AR & AP Subledgers (Sales Invoices, Vendor Bills, Credit/Debit Notes, Aging)** | AR (C) & AP (D) | Freight shippers and carriers cannot receive legally compliant invoices, credit/debit notes, aging schedules, or reconciled account statements. |
| 5 | **Bank Accounts Register & Bank Reconciliation** | Cash & Bank (E) | No ability to reconcile GL Cash (`1000`) and Escrow Trust Cash (`1010`) against real bank/payment-gateway statements. Undetected settlement discrepancies or fraud risk. |
| 6 | **Realized & Unrealized FX Gain/Loss & Period-End Revaluation** | Multi-Currency (F) | Critical in Yemen's dual-rate economy (`YER_ADEN` vs `YER_SANAA` + `SAR`/`USD`). Exchange rate swings between booking, fuel advance, and final settlement create unrecorded FX gains/losses (violates IAS 21). |
| 7 | **Segregation of Duties & Journal Approval Workflow (Draft → Approve → Post)** | Internal Controls (N) | All entries post immediately without maker-checker review, enabling unilateral financial misstatement or fraud. |
| 8 | **Immutable DB-Backed Accounting Audit Trail** | Internal Controls (N) | Current admin/accounting audit logs live in volatile RAM (`adminStore.ts`, `admin_rbac_router.py`). Restarting services destroys compliance evidence. |

---

## 2. High-Severity Missing Capabilities

| # | Missing Feature | Domain | Business & Accounting Impact |
|---|---|---|---|
| 9 | **Tax Management Engine (VAT, Withholding Tax, Customs Duty Accounting)** | Tax Management (J) | Yemen & GCC (KSA 15% VAT, UAE 5% VAT, Oman 5% VAT) cross-border freight requires automated tax calculation, exemptions, WHT on carrier payouts, and tax return reports. GL `2200` is completely unused. |
| 10 | **Chart of Accounts Management (Hierarchy, Control Accounts, CRUD UI)** | Accounting Core (A) | Flat 17-account seed cannot scale to enterprise tenants; no parent/child roll-up or control account protection against manual direct postings to AR/AP/Escrow. |
| 11 | **General Ledger Detail / Account Ledger Report & Drill-Down** | General Ledger (B) & Reporting (L) | Accountants cannot inspect chronological transactions and running balances for any GL account or drill down from Trial Balance rows to source documents. |
| 12 | **Fixed Assets & Depreciation Module** | Fixed Assets (G) | Commercial fleet operators (`CARRIER_FLEET`) and warehouse operators (`WAREHOUSE_OPERATOR`) cannot capitalize trucks/trailers/equipment, run monthly depreciation (IAS 16), or record disposals/impairments. |
| 13 | **3-Way Matching (PO ↔ GRN ↔ Vendor Invoice)** | AP (D) & Integration (P) | Procurement module (`ProcurementOrderRecord`) records POs and GRNs, but has no AP invoice matching to prevent overbilling or phantom deliveries. |
| 14 | **Deferred Revenue & Accrual Schedules** | AR (C) & GL (B) | Annual/monthly SaaS subscriptions (`monetizationCmsHandlers.ts`) recognize 100% revenue immediately instead of amortizing over the service period (IFRS 15). |
| 15 | **Bad Debt Provisioning (ECL) & Write-Offs** | AR (C) & Standards (O) | No allowance for doubtful shipper receivables (IFRS 9) or controlled write-off approval. |
| 16 | **ERP Submodule GL Integrations (Procurement, Tenders, WMS, Customs, Sanad, Detention)** | ERP Integration (P) | Inventory valuation (IAS 2), customs duties/fees, road Sanad vouchers, and detention/standby charges occur outside the General Ledger. |
| 17 | **Financial Statement Export (Excel/PDF) & Comparative Date-Range Filtering** | Financial Reporting (L) | Trial Balance & Income Statement lack `from_date`/`to_date`, prior-period comparison, and Excel/PDF export hooks. |

---

## 3. Medium-Severity Missing Capabilities

| # | Missing Feature | Domain | Business & Accounting Impact |
|---|---|---|---|
| 18 | **Cost Centers, Profit Centers & Analytical Dimensions** | Cost Accounting (H) | Cannot measure profitability per corridor (e.g., Aden→Sana'a vs Jeddah→Aden), truck, warehouse, or humanitarian donor grant. |
| 19 | **Budgeting & Variance Control (Actual vs Budget)** | Budgeting (I) | Enterprise shippers and NGOs (who already enter `donor_or_grant_ref` and `estimated_budget_cents`) cannot enforce budget ceilings or track burn rates. |
| 20 | **Recurring & Auto-Reversing Journals** | General Ledger (B) | Manual effort required for monthly rent, insurance, accrued carrier linehaul, and subscription amortization. |
| 21 | **Cheque, Post-Dated Cheque (PDC) & Petty Cash Management** | Cash & Bank (E) | Common payment instruments in Yemen/GCC logistics (driver trip cash, port gate petty cash, corporate PDCs) have no accounting lifecycle. |
| 22 | **Multi-Company Consolidation & Intercompany Eliminations** | Consolidation (M) | Multi-branch/holding logistics groups cannot consolidate subsidiaries or eliminate intercompany freight charges. |
| 23 | **Gapless Statutory Document Numbering Sequences** | Accounting Core (A) | Random hex suffixes (`JE-20261221-A1B2C3`) prevent detecting missing/deleted vouchers during statutory audits. |
| 24 | **Transactional Outbox & Dead-Letter Event Recovery** | Technical Integrity | No durable event outbox guarantees that operational transitions (POD verified, GRN received) reliably produce GL postings under failure/retry. |
