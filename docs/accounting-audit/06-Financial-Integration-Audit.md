# 06 — Financial Integration Audit (`trucker-ye`)

This report traces every operational module in `trucker-ye` (Domain P: ERP Financial Integration) from **Source Document → Event → Debit/Credit Accounts → Amount/FX → Tenant/Cost Center → Journal Posting → Timing → Approval → Reliability → Traceability**.

---

## 1. End-to-End Integration Matrix

| ERP / Operational Module | Source Document | GL Integration Status | Debit / Credit Accounts | Persistence | Approval Gate | Reliability / Outbox | Traceability |
|---|---|---|---|---|---|---|---|
| **Freight Escrow Deposit** | `EscrowContract` / `Shipment` | `IMPLEMENTED BUT DEFECTIVE` | FastAPI: `DR 1010 / CR 2100`; Next.js UI `ESCROW_HOLD`: `DR 1020 / CR 1010` (broken) | FastAPI: PG; UI: **RAM** | None | FastAPI: Idempotency key; UI: RAM only | `reference_id` = escrow/shipment ID |
| **Carrier 40% Fuel Advance** | `EscrowContract` / `Shipment` | `IMPLEMENTED BUT DEFECTIVE` | FastAPI: `DR 1150 / CR 1010`; Next.js TS: `DR 1150 / CR 1000` (mismatch) | FastAPI: PG; UI: **RAM** | UI: WhatsApp 2FA; FastAPI: **None** | FastAPI: Idempotency key; UI: RAM only | `reference_id` = escrow/shipment ID |
| **Escrow Settlement & QuickPay** | `CarrierSettlement` / `EscrowContract` | `IMPLEMENTED BUT DEFECTIVE` | FastAPI: `DR 2100 / CR 4020*, 1150, 4030*, 2000` (*wrong DB titles + missing cash outflow `DR 2000/CR 1010`); UI `ESCROW_RELEASE`: double-debits `1020` | FastAPI: PG; UI: **RAM** | UI: WhatsApp 2FA; FastAPI: **None** | FastAPI: Idempotency key; UI: RAM only | `CarrierSettlement.journal_entry_id` |
| **Direct Truck Rental (Pillar 2)** | `TruckRentalBooking` | `PARTIALLY IMPLEMENTED` | FastAPI: `DR 1000 / CR 4020, CR 2000` (only when `settle_immediately=True`) | FastAPI: PG; UI: Not wired | None | Idempotency key `rental:settle:{id}` | `reference_id` = `rental.id` |
| **Managed Brokerage Spread** | Shipment (Stream 3) | `PARTIALLY IMPLEMENTED` | `buildManagedBrokerageJournal`: `DR 2100/CR 4010` & `DR 5010/CR 2000`; UI `BROKERAGE_ACCRUAL`: `DR 1100/CR 4010` & `DR 5010/CR 2010` | **RAM only** (Not wired to PG) | None | None | Shipment ref string |
| **Payment Lifecycle (Receipts, Holds, Refunds, Cancellations)** | `PaymentTransactionRecord` (`governanceApiHandlers.ts`) | `IMPLEMENTED BUT DEFECTIVE` | Receipt: `DR method / CR 2100`; Hold: `DR 2100 / CR 2150` (unseeded GL); Refund: `DR 2100 / CR method` | **RAM only** (`governanceStore.ts` + `mockStore.ts`) | Role check in Next.js | None | `tx.journalEntryId` (lost on restart) |
| **SaaS Subscriptions & Billing** | Subscription Checkout (`monetizationCmsHandlers.ts:591`) | `IMPLEMENTED BUT DEFECTIVE` | `DR 1000 / CR 4040` (100% upfront; no deferred revenue) | **RAM only** | Auth only | RAM idempotency cache | `lastJournalEntryId` (lost on restart) |
| **Procurement (PR → RFQ → PO → GRN)** | `ProcurementRequisitionRecord`, `ProcurementOrderRecord` (`models.py:1268-1370`) | `MISSING` | **None** — PO issuance and GRN receipt produce zero accruals, AP bills, or GL entries | PG (Ops only) | Stage string only | None | None |
| **Tenders (UN/NGO & Commercial)** | `TenderDbRecord`, `TenderBidDbRecord` (`models.py:1373-1444`) | `MISSING` | **None** — Tender awards do not create encumbrances, budgets, or GL commitments | PG (Ops only) | None | None | None |
| **WMS Inventory & Scanner Events** | `InventoryItem`, `InventoryStockBalance`, `WarehouseScanEvent` (`models.py:988-1105`) | `MISSING` | **None** — Inbound receiving, picking, outbound loading, cycle count, and damage quarantine produce zero Inventory/COGS/Shrinkage GL postings despite `unit_cost_cents` | PG (Ops only) | None | `client_event_id` unique (WMS only) | None |
| **Customs Clearance** | `Shipment.customs_clearance` JSONB (`customsApiHandlers.ts`) | `MISSING` | **None** — Customs duties, port fees, and broker charges never post to GL `2200` or expense accounts | PG JSONB / RAM | Broker role check | None | None |
| **Shipment Road Sanad Vouchers & Standby/Detention** | `Shipment.official_vouchers`, `Shipment.standby_logs`, `computeDetentionCents` | `MISSING` | **None** — Approved Sanad receipts and $75/hr detention fees never post to AR/AP/Expense GLs | PG JSONB / RAM | None | None | None |
| **Payroll & Human Resources** | Driver Roster (`adminStore.ts`) | `NOT APPLICABLE` / `MISSING` | No payroll module exists; driver commissions/wages are not accounted for in GL | N/A | N/A | N/A | N/A |
| **Fixed Assets & Fleet Maintenance** | `Truck`, `Warehouse` | `MISSING` | **None** — Fleet acquisition, depreciation, and maintenance costs have zero GL integration | N/A | N/A | N/A | N/A |
| **Banking & Payment Gateways** | `gatewayConfig` (`adminStore.ts`) | `MISSING` | **None** — No live payment gateway settlement webhook or bank feed reconciliation | N/A | N/A | N/A | N/A |
| **Tax Management** | `Tenant.tax_vat_number`, GL `2200` | `MISSING` | **None** — No operational transaction calculates or posts VAT/WHT to GL `2200` | N/A | N/A | N/A | N/A |

---

## 2. Critical Integration Architectural Flaws

1. **No Unified Posting Gateway:** Posting logic is duplicated across 6 separate files (`accounting_service.py`, `main.py`, `packages/shared-contracts/src/currency.ts`, `operationsGovernance.ts`, `monetizationCms.ts`, `accountingApiHandlers.ts`), each using slightly different account codes, credit accounts, and rounding rules.
2. **Next.js-to-PostgreSQL Bridge Omits Accounting:** `pg_platform_router.py` (`/api/v2/internal/pg/*`) bridges Tenants, Users, Trucks, Shipments, Procurement, and Tenders between Next.js and PostgreSQL, but has **zero endpoints** for `gl_accounts`, `journal_entries`, `journal_lines`, `escrow_contracts`, `carrier_settlements`, or `fx_rate_snapshots`.
3. **No Transactional Outbox or Event Consumer:** Operational milestones (e.g., `POD_VERIFIED` in `shipments_router.py` or `GRN` in `procurementApiHandlers.ts`) do not emit durable outbox events to trigger accounting postings reliably.
4. **No Cost Center / Branch / Vehicle Dimension Propagation:** Even where journals are posted, `JournalLine` carries only `tenant_id`—losing corridor, shipment cost center, warehouse, and vehicle attribution.
