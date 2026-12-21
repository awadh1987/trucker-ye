# 12 — Evidence & Source References (`trucker-ye`)

All findings across Reports `01` through `11` are grounded in the exact repository files, classes, functions, endpoints, tables, and test runs listed below. Zero files outside `docs/accounting-audit/` were modified during this audit.

---

## 1. Repository & Runtime Snapshot

- **Workspace:** `/srv/trucker-ye/app` (Host: `qat`)
- **Git Branch & Commit:** `main` @ `906e724` (`fix(trucker-ye): add confirmationGate parity, remove legacy model fallback, and clean copy`)
- **Audit Specification Reference:** `/srv/trucker-ye/app/docs/Comprehensive Accounting System Audit.md`
- **Internal GAAP Specification:** `/srv/trucker-ye/app/docs/03_Localization_Currency_and_GAAP_Spec.md`

---

## 2. Backend Python Source Evidence (`apps/api_python/`)

| File | Key Symbols & Line Ranges | Audited Behavior / Finding |
|---|---|---|
| `apps/api_python/accounting_service.py` | `GL_*` constants (`L52-60`), `calculate_escrow_split` (`L197-247`), `resolve_effective_fee_schedule` (`L290-322`), `calculate_managed_brokerage_spread` (`L325-349`), `_generate_doc_number` (`L352-356`), `AccountingService.post_journal_entry` (`L429-504`), `fund_escrow_deposit` (`L507-554`), `disburse_fuel_advance` (`L557-619`), `settle_escrow_and_release_carrier_payout` (`L622-776`), `post_direct_truck_rental_settlement` (`L779-834`), `reverse_journal_entry` (`L837-894`) | Balanced integer-cent PG posting, `with_for_update()` locking, idempotency key. **Defects:** COA code collisions (`4020`, `4030`, `1150` vs docstring `1200`), QuickPay `is_paid=True` omits `DR 2000 / CR 1010` cash outflow, floor division `//` vs TS `Math.round`, reversal fetches latest FX rate instead of original rate. |
| `apps/api_python/currency_and_accounting_v2.py` | `PG_LEGACY_ENUM_CURRENCIES` (`L60-67`), `_EXTENDED_FX_OVERRIDES` (`L69`), `CURRENCY_SPECS` (`L79-243`), `GAAP_ACCOUNT_CATALOG` (`L253-268`), `usd_cents_to_local_minor` (`L356-367`), `local_minor_to_usd_cents` (`L370-380`), `MultiCurrencyFxService.get_latest_rate_snapshot` (`L413-474`), `publish_fx_rate` (`L484-530`), `build_trial_balance` (`L553-620`), `build_income_statement` (`L622-682`) | 16 currencies, bilingual TB & P&L. **Defects:** 12 non-legacy currencies stored in volatile RAM dict on PG, `build_trial_balance` filters `tenant_id` after `outerjoin`, `build_income_statement` lacks `tenant_id` & date-range filters. |
| `apps/api_python/models.py` | `CurrencyCode` (`L103-124`), `UserRole` (`L162-182`), `AccountCategory` (`L249-256`), `NormalBalance` (`L259-263`), `JournalStatus` (`L266-270`), `EscrowContract` (`L786-835`), `InventoryItem` (`L988-1010`), `FxRateSnapshot` (`L1115-1132`), `GlAccount` (`L1135-1151`), `JournalEntry` (`L1154-1189`), `JournalLine` (`L1192-1229`), `CarrierSettlement` (`L1232-1261`), `Procurement*Record` (`L1268-1370`), `Tender*Record` (`L1373-1444`), `GAAP_COA_SEED` (`L1532-1550`), `bootstrap_database` (`L1579-1701`) | Strong `BIGINT` & `CheckConstraint` invariants on `journal_entries`, `journal_lines`, `escrow_contracts`. Missing fiscal periods, AR/AP subledgers, bank, tax, fixed assets, cost centers, audit log tables. `GAAP_COA_SEED` duplicates `1150`/`1200` and conflicts with `accounting_service.py` on `4000`–`4030`. |
| `apps/api_python/main.py` | `GET/POST /api/v2/fx/rates` (`L417-436`), `POST /api/v2/fx/convert` (`L439-449`), `POST /api/v2/accounting/escrow/*` (`L456-565`), `POST /api/v2/accounting/journals/{id}/reverse` (`L568-585`), `GET /api/v2/accounting/trial-balance` (`L588-601`), `GET /api/v2/accounting/income-statement` (`L604-614`), `CANONICAL_GAAP_CHART` (`L617-627`), `POST /api/v2/accounting/actions/simulate` (`L678-755`) | **Zero auth/RBAC** on all accounting & FX endpoints; conflicting 9-account `CANONICAL_GAAP_CHART` (`1010`, `1020`, `2010`); `ESCROW_RELEASE` simulation double-debits `1020`; duplicate `GET /api/v2/hubs` route (`L391`). |
| `apps/api_python/admin_rbac_router.py` | `_parse_actor` (`L29-54`), `_PRICING_CONFIG` & `_AUDIT_LOGS` (`L114-124`), `update_super_pricing` (`L196-221`), `post_manual_ledger_adjustment` (`L224-249`) | Spoofable `X-Actor-Role`/`X-Actor-Tenant` headers without JWT validation; non-persistent in-memory manual ledger adjustment and audit log. |
| `apps/api_python/tenant_db.py` | `_derive_dsn_key` (`L77-83`), `encrypt_dsn`/`decrypt_dsn`/`mask_dsn` (`L86-153`), `bootstrap_tenant_engine_schema` (`L309-336`), `provision_isolated_postgres_db` (`L339-410`), `get_tenant_async_session` (`L666-682`) | Solid per-tenant DB provisioning & AES-256-GCM encryption, but unused by accounting endpoints and does not seed `gl_accounts` or `fx_rate_snapshots`. |
| `apps/api_python/routers_marketplace.py` | `POST /v2/marketplace/trucks/rent` (`L428-520`), `GET /api/v2/hubs` (`L671`) | Calls `AccountingService.post_direct_truck_rental_settlement` only when `settle_immediately=True`; no auth. |
| `apps/api_python/shipments_router.py` | `_sf` (`L39-44`), `publish_load` (`L92-160`), `transition_shipment` (`L166-205`) | Per-request engine leak; references non-existent `TenantType.SHIPPER`, `ShipmentStatus.PUBLISHED`, `ShipmentStatus.DELIVERED`; zero GL integration. |
| `apps/api_python/pg_platform_router.py` | `_expected_internal_bridge_key` (`L56-64`), `GET /api/v2/internal/pg/snapshot` (`L211-300`) | Internal PG bridge covers operational entities only; zero accounting table endpoints. |
| `apps/api_python/alembic/versions/20261215_0001_baseline_schema_and_postgis_timescale.py` | `upgrade` (`L22-46`) | Single baseline migration using `Base.metadata.create_all`. |

---

## 3. Shared Contracts & Frontend Evidence (`packages/shared-contracts/` & `apps/web-marketplace/`)

| File | Key Symbols & Line Ranges | Audited Behavior / Finding |
|---|---|---|
| `packages/shared-contracts/src/currency.ts` | `CURRENCY_SPECS` (`L65-315`), `GAAP_ACCOUNTS` (`L348-360`), `calculateEscrowSplit` (`L506-550`), `validateBalancedJournalEntry` (`L558-602`), `buildEscrowSettlementJournal` (`L607-676`), `buildEscrowFundingJournal` (`L681-708`), `buildFuelAdvanceJournal` (`L713-738`), `buildManagedBrokerageJournal` (`L745-816`), `computeDetentionCents` (`L822-842`) | Deterministic integer-cent TS mirror. **Defects:** `Math.round` vs Python `//`, `buildFuelAdvanceJournal` credits `1000` vs Python `1010`. |
| `packages/shared-contracts/src/operationsGovernance.ts` | `buildPaymentSettlementJournal` (`L166`), `buildPaymentHoldJournal` (`L199`, uses GL `2150`), `buildRefundOrCancellationJournal` (`L262`) | Payment lifecycle journal builders; GL `2150` not seeded in DB. |
| `packages/shared-contracts/src/monetizationCms.ts` | `buildSubscriptionBillingJournal` (`L504-530`) | Posts 100% upfront `DR 1000 / CR 4040` without IFRS 15 deferred revenue. |
| `apps/web-marketplace/src/lib/accountingApiHandlers.ts` | `CANONICAL_CHART_OF_ACCOUNTS` (`L16-26`), `validateDoubleEntryLines` (`L46-119`), `handleAccountingGet` (`L121-180`), `handleAccountingPost` (`L182-375`) | **Volatile RAM `mockStore.ts`**, no RBAC role check, no tenant isolation, `ESCROW_RELEASE` (`L293-304`) double-debits `1020`. |
| `apps/web-marketplace/src/app/api/v2/[...path]/route.ts` | `accounting/overview` (`L1489`), `accounting/journals` (`L1493`), `accounting/actions` (`L2299`), `accounting/escrow/fund` (`L6698-6782`), `accounting/fuel-advance` (`L6784-6919`), `accounting/settlement` (`L6921-7060`) | Intercepts all browser `/api/v2/accounting/*` calls and writes to volatile `store.journalEntries`; missing shipper/carrier ownership checks. |
| `apps/web-marketplace/src/lib/adminStore.ts` | `CHART_OF_ACCOUNTS_CATALOG` (`L44-120`), `buildTrialBalanceSnapshot` (`L863-931`), `buildHybridRevenueLedgerBreakdown` (`L939-984`), `getRbacPermissionMatrix` (`L986-1041`) | RAM-only Trial Balance & audit logs; 11-account COA conflicts with other 3 COAs; `Math.max(0, ...)` hides negative revenue/brokerage losses. |
| `apps/web-marketplace/src/lib/adminApiHandlers.ts` | `prepaid wallet deposit` (`L1317-1372`), `super/pricing` (`L1904-1968`), `super/fx` (`L1971-2044`), `super/ledger/adjust` (`L2046-2110`) | Strong `requireSuperAdminAccess` + 2FA, but mutates volatile RAM `mockStore` / `adminStore` only. |
| `apps/web-marketplace/src/lib/adminRbac.ts` | `getRequestUser`, `requireFleetAdminAccess`, `requireShipperAdminAccess`, `requirePlatformAdminAccess`, `requireSuperAdminAccess` (`L1-319`) | Signed cookie/Bearer RBAC for admin routes; NOT applied to `accountingApiHandlers.ts`. |
| `apps/web-marketplace/src/lib/governanceStore.ts` & `governanceApiHandlers.ts` | `postBalancedGovernanceJournal` (`governanceStore.ts:320-350`), payment/hold/refund routes (`governanceApiHandlers.ts:401, 520, 594, 699`) | Posts payment lifecycle journals to volatile RAM `mockStore`. |
| `apps/web-marketplace/src/lib/monetizationCmsHandlers.ts` | Subscription checkout (`L575-625`) | Posts `DR 1000 / CR 4040` to volatile RAM `mockStore`. |
| `apps/web-marketplace/src/lib/mockStore.ts` | Seeded demo journals (`L373-411, 1309`), `journalEntries` (`L353`) | Global in-memory store mixing demo seed journals into live UI Trial Balance. |
| `apps/web-marketplace/src/components/AccountingEscrowLedgerPanel.tsx` | Full component (`L1-359`) | UI desk for `/v2/accounting/overview` & `/v2/accounting/actions`; lacks reversal, approval, date filter, Balance Sheet, P&L, and Excel/PDF export. |
| `apps/web-marketplace/src/components/SuperAdminControlTower.tsx` | Trial Balance display (`L82-83, 452, 1421, 1484-1512`) | Renders RAM Trial Balance & manual adjustment modal. |
| `apps/web-marketplace/src/lib/excelPdfToolkit.ts` | `exportRowsToExcel`, `exportRowsToCsv`, `buildBrandedDocumentPrintHtml` (`L1-250`) | Real SheetJS/CSV/Print-PDF toolkit, not wired to financial statements. |

---

## 4. Test Suite Evidence

- `apps/api_python/test_marketplace_and_accounting.py` (`17` tests: `15 passed`, `2 skipped` for `TEST_DATABASE_URL`)
- `apps/api_python/test_tenant_isolation.py` (`5` tests: `5 passed`)
- `apps/web-marketplace/` (`0` test files)
