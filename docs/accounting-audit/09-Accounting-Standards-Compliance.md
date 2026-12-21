# 09 — Accounting Standards Compliance Matrix (IAS / IFRS & US GAAP) (`trucker-ye`)

Although `trucker-ye` documentation (`docs/03_Localization_Currency_and_GAAP_Spec.md`) targets US GAAP double-entry invariants, Section 4-O of `docs/Comprehensive Accounting System Audit.md` requires evaluating actual implementation against **14 core IAS/IFRS standards**, distinguishing what is proven in code, what is missing, what is not applicable, and what requires specialist CPA/IFRS review.

---

## 1. IAS / IFRS Compliance Matrix

| Standard | Relevance to `trucker-ye` | Status | Severity | Actual Implementation Evidence & Gaps | Specialist Review Needed? |
|---|---|---|---|---|---|
| **IAS 1: Presentation of Financial Statements** | Core (all entities) | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | Only Trial Balance and cumulative Income Statement exist in FastAPI (`currency_and_accounting_v2.py`). Missing Balance Sheet, Cash Flow, Statement of Changes in Equity, Notes, current/non-current split, and comparative periods. | Yes — chart structure & statement disclosures |
| **IAS 2: Inventories** | High (WMS module exists) | `MISSING` | `HIGH` | `InventoryItem.unit_cost_cents` and `InventoryStockBalance` exist (`models.py:988-1070`), but **zero** FIFO/Weighted Average costing, NRV write-down, or Inventory/COGS GL posting exists. | Yes — 3PL customer-owned vs company-owned inventory distinction |
| **IAS 7: Statement of Cash Flows** | Core (all entities) | `MISSING` | `CRITICAL` | No Direct or Indirect Cash Flow Statement; no Operating/Investing/Financing cash flow tagging on GL accounts or journal lines; QuickPay cash outflow is not even posted to GL. | Yes — escrow trust cash (`1010`) restricted-cash disclosure |
| **IAS 8: Accounting Policies, Changes & Errors** | Core (all entities) | `MISSING` | `HIGH` | No fiscal period locks, no prior-period error restatement workflow, no policy configuration store. | Yes — restatement disclosures |
| **IAS 10: Events after the Reporting Period** | Core (all entities) | `MISSING` | `MEDIUM` | No reporting period cut-off dates (`fiscal_periods`) to distinguish adjusting vs non-adjusting post-period events. | Yes — cut-off review |
| **IAS 12: Income Taxes** | High (operating companies) | `MISSING` | `HIGH` | No current income tax provision, deferred tax asset/liability tracking, or tax reconciliation. | Yes — Yemen/GCC corporate tax & Zakat treatment |
| **IAS 16: Property, Plant & Equipment** | High (commercial truck fleets & warehouses) | `MISSING` | `HIGH` | `Truck` and `Warehouse` operational tables exist, but **zero** asset capitalization, depreciation, component accounting, disposal, or revaluation exists. | Yes — useful lives & residual values for heavy trucks |
| **IAS 19: Employee Benefits** | Medium (if payroll in scope) | `NOT APPLICABLE` (currently) / `MISSING` (if ERP) | `LOW` | No HR/Payroll module exists in `trucker-ye`; end-of-service indemnity (Yemen/GCC labor law) is outside current system scope. | Yes — confirm if payroll stays external |
| **IAS 21: Effects of Changes in Foreign Exchange Rates** | **CRITICAL** (Yemen dual-rate `YER_ADEN`/`YER_SANAA` + `SAR`/`USD`) | `PARTIALLY IMPLEMENTED` | `CRITICAL` | Strong integer USD-cent base + `FxRateSnapshot` + `original_currency`/`fx_rate_to_usd` on `JournalLine`. **Missing:** realized/unrealized FX gain/loss (`5100` unused), period-end monetary revaluation, historical rate preservation on reversals (`accounting_service.py:876`), and OCI translation reserve. | **Mandatory** — Yemen dual exchange rate functional currency assessment |
| **IAS 36: Impairment of Assets** | Medium (fleet/warehouses/goodwill) | `MISSING` | `MEDIUM` | No asset impairment testing, CGU tracking, or impairment loss posting. | Yes — fleet impairment policy |
| **IAS 37: Provisions, Contingent Liabilities & Assets** | High (cargo claims, disputes, customs penalties) | `PARTIALLY IMPLEMENTED` | `HIGH` | `operationsGovernance.ts:209` posts dispute holds to unseeded GL `2150` in RAM only; no persistent legal/cargo-claim provisions or contingency disclosures. | Yes — cargo damage & dispute reserve policy |
| **IFRS 9: Financial Instruments** | High (Shipper AR, 40% Fuel Advances, QuickPay) | `MISSING` | `HIGH` | No Expected Credit Loss (ECL) allowance for `1100 AR Shippers` or `1150 Fuel Advances Receivable`; no financial instrument classification or impairment staging. | Yes — QuickPay factoring vs fee classification & ECL model |
| **IFRS 15: Revenue from Contracts with Customers** | **CRITICAL** (4 Hybrid Revenue Streams) | `IMPLEMENTED BUT DEFECTIVE` | `CRITICAL` | (1) **Principal vs Agent:** Managed Brokerage (`4010` gross / `5010` cost) vs Marketplace Take-Rate (`4020` net) is modeled conceptually, but `4020`/`4030` are misclassified in PG `gl_accounts`; (2) **Over-time recognition:** Annual/monthly SaaS subscriptions (`monetizationCmsHandlers.ts:591`) recognize 100% revenue upfront in RAM with zero deferred revenue liability; (3) **Performance obligation:** Freight revenue is recognized on escrow release, not verified against delivery/POD date cut-off. | **Mandatory** — Principal vs Agent (IFRS 15.B34-B38) for brokerage vs marketplace |
| **IFRS 16: Leases** | Medium (chartered trucks & leased warehouses) | `MISSING` | `MEDIUM` | `TruckRentalBooking` (`models.py:745`) handles short-term spot truck charters (likely exempt under IFRS 16.5 short-term lease exemption <=12 months), but long-term fleet/warehouse leases have no ROU Asset or Lease Liability accounting. | Yes — review LTA / long-term charter contracts |

---

## 2. US GAAP Spec Alignment Check (`docs/03_Localization_Currency_and_GAAP_Spec.md`)

Even against the system's own internal GAAP spec:
- **Integer-cent `BIGINT` storage:** `IMPLEMENTED` in PostgreSQL (`models.py`), violated in practice by UI RAM persistence (`mockStore.ts`).
- **Balanced double-entry invariant:** `IMPLEMENTED` in PG `CheckConstraint`, but **defective in accounting substance** (`ESCROW_RELEASE` double-debits `1020`, QuickPay omits cash credit, COA codes collide).
- **Immutable audit trail:** `PARTIALLY IMPLEMENTED` in FastAPI PG (no DB trigger), `MISSING` in Next.js UI (volatile RAM).
