# Trucker OS — Phase 12 Refinement Architecture

**Baseline:** Commit `b5fe783` / Alembic `20261230_0011` (post-Phase 11 live cutover)  
**Target Migration:** `20261231_0012` (additive, zero destructive renames)  
**Theme Standard:** Obsidian/Amber (`theme-card`, `border-amber-500/25`, `bg-slate-950/60`, **zero `bg-white`**), RTL/LTR bilingual (`ar` / `en`)

---

## 1. Platform Multi-Type Tenant Taxonomy & Capability Matrix (10 Canonical Types)

Each tenant must ONLY see the KPIs, navigation tabs, forms, and primary CTA buttons that represent its `tenant_type`. Non-fleet tenants (such as `UN_NGO_HUMANITARIAN` on `unicef.trucker-ye.online`) must **never** see fleet/truck-registration KPIs or CTAs.

| `tenant_type` | Primary Identity | Enabled Tabs / Modules | Hidden Tabs | Primary CTA |
| :--- | :--- | :--- | :--- | :--- |
| `SHIPPER_COMMERCIAL` | Manufacturer / Importer / Exporter | Shipments, Cargo Catalogue, Tenders, PR/RFQ/PO, Customs, Escrow/AP | Fleet, Driver Assignment | `+ New Shipment / RFQ` |
| `UN_NGO_HUMANITARIAN` | UN Agency / INGO (`0%` fee) | Freight Manifests, Donor/Grant Cargo, Exemptions, Sealed Tenders, ePOD Audit | Fleet, Driver Assignment, Commercial Markup | `+ Publish Tender / Manifest` |
| `CARRIER_FLEET` | Trucking / Land Transport Company | Fleet & Drivers, Load Board, Tender Bidding, Fuel Advances (`40%` cap), Accounting | Tender Publishing (unless sub-contracting) | `+ Register Truck / Bid` |
| `OWNER_OPERATOR` | Single-Truck Owner / Independent Driver | My Truck, Assigned Loads, QuickPay/Escrow, Fuel Advances, Docs | Multi-Truck Fleet, HR/Roles, Tender Publishing | `+ Find Load` |
| `SEA_CARRIER_LINE` | Ocean Shipping Line / NVOCC | Vessels & Voyages, Containers (20'/40'/Reefer/ISO), B/L Management, Port Schedules | Land Trucks, Air ULDs | `+ Publish Voyage / B/L` |
| `AIR_CARRIER_CARGO` | Airline Cargo / GSA | Flights & Routes, ULDs & Capacity, e-AWB Management, Cold-Chain Slots | Land Trucks, Sea Containers | `+ Publish Flight / e-AWB` |
| `CUSTOMS_BROKER` | Licensed Customs Clearance Broker | Exemption Filings, Checkpoint Clearance (`Aden`/`Shahen`/`Afar`/`Sana'a`), Tariff Rate Cards, ACD/HS | Fleet, Ocean Vessels | `+ New Clearance File` |
| `FREIGHT_FORWARDER_3PL` | Dual Shipper+Carrier / 3PL / Broker | Full Multimodal Stack (Land+Sea+Air+Customs+Sub-contracting+Tenders+Accounting) | — | `+ New Multimodal Job` |
| `WAREHOUSE_OPERATOR` | Bonded / Free-Zone Warehouse | WH Zones/Bins, GRN/Dispatch, Batch/SLED Expiry, Pallet/CBM Storage | Trucks, Vessels | `+ Receive GRN / Stock` |
| `PLATFORM_SUPER_ADMIN` | Trucker OS Control Tower | All Tenants, Global `1010` Escrow, Gateways, Sanctions/KYB, World Ports | — | `Control Tower` |

---

## 2. Multi-Unit Shipment & Rate Catalogue

### A. Equipment & Container Matrix

Support mixing multiple unit types on a single shipment or tender:

- **Trucks:** `Flatbed 12m`, `Reefer 40ft`, `Curtainsider`, `Lowbed`, `Tanker`, `Box Truck`
- **Sea Containers:** `20'DC`, `40'DC`, `40'HC`, `20'RF`, `40'RF`, `Open Top`, `Flat Rack`, `ISO Tank`, `LCL`
- **Air Cargo:** `ULD (PMC/AKE)`, `Loose Pallet`, `DG/HazMat`, `Pharma Cold-Chain (+2°C to +8°C / -20°C)`
- **Cargo Units (UOM):** `MT`, `KG`, `CBM`, `PALLET`, `BOX`, `CARTON`, `SACHET`, `EA`, `TEU`, `FEU`, `TRUCK`

### B. Multi-Line Rate Card Builder

Modeled after `Price List_COTO OS26009.xlsx`—bidders quote separate line items with live currency subtotals:

- Freight charges
- Origin clearance
- Exemption filing (`Aden` / `Sana'a`)
- Direct Release Order / Provisional Customs Clearance (`Aden`)
- Border checkpoint clearance (`Shahen`)
- Inland checkpoint clearance (`Afar/Dhamar`)
- Regulatory/Authority fees (`SCAMCHA`)
- Discounts & calculated total

### C. Excel Freight Manifest (`FM-Sheet`) Importer

One-click `.xlsx` import mapping `BL/AWB#`, `PO#`, `Material`, `Batch`, `SLED/BBD`, `CBM`, `Weight kg`, `Pallets`, and `WH/Zone/Bin` directly into validated `cargo_lines` JSON.

---

## 3. Tender Portal: Mandatory Document & Attachment Publishing

Every published tender includes a versioned **Public / Bidder Document Pack**:

- Document categories: `RFP_ITB_PACK`, `BOQ_RATE_TEMPLATE`, `FREIGHT_MANIFEST`, `TECH_SPEC`, `EXEMPTION_CERT`, `ADDENDUM`, `AWARD_NOTICE`
- Required metadata per file: file size, `version_no`, `sha256_digest`, published timestamp, and bidder download audit log.
- Bidders can upload completed `.xlsx` rate lists alongside their sealed bid.

---

## 4. Global Air / Sea / Land Ports Engine (`global_ports_catalogue`)

- **Schema:** `code`, `unlocode`, `iata_code`, `icao_code`, `name_en`, `name_ar`, `country_iso2`, `city`, `mode` (`SEA` | `AIR` | `LAND_BORDER` | `INLAND_CHECKPOINT`), `lat`, `lng`, `is_active`
- **API:** `GET /api/v2/phase12/ports?q=&mode=&country=`
- **Seeding:** Curated global starter pack (major world seaports, IATA cargo airports, Yemen/Oman/Saudi/UAE/Djibouti ports & land checkpoints: `Aden`, `Hodeidah`, `Mukalla`, `Salalah`, `Jeddah`, `Jebel Ali`, `Djibouti`, `Shahen`, `Al Wadeeah`, `Afar/Dhamar`) + CLI loader `scripts/import_global_ports.py` for full UN/LOCODE & OurAirports CSV datasets.
- **UI:** Reusable `GlobalPortCombobox.tsx` (obsidian/amber, RTL/LTR, searchable by city, country, IATA, UN/LOCODE, or Arabic name) wired into both Origin and Destination on Shipments and Tenders.

---

## 5. UI/UX Upgrade Checklist

- **Role-Aware Overview Header:** Hide fleet/truck-registration widgets on non-fleet portals (`unicef.trucker-ye.online`); display Active Tenders, Freight Manifests, Customs Exemptions, and Donor Stock Batches instead.
- **Balanced `/register` Grid:** Add `SEA_CARRIER_LINE`, `AIR_CARRIER_CARGO`, and `WAREHOUSE_OPERATOR` cards in a balanced 3×3 or 2×4 grid (zero orphan cards).
- **Multi-Step Wizards:** Convert long forms into 3–4 step obsidian/amber wizards (`1. Mode & Origin/Dest → 2. Cargo/Units/Manifest → 3. Rate Card & Exemptions → 4. Attachments & Publish`).
- **Sticky Live Calculators:** Pin summary bar showing `Total Trucks / TEUs / CBM`, `Total Weight (kg)`, `Estimated Landed Cost`, and `Escrow/Fee Breakdown (0% for UN/NGO)`.

---

## 6. Hard Security & Isolation Invariants

- Preserve `enforce_tenant_scope()` on all endpoints and strict `trucker_tenant_*` DB isolation.
- Preserve `1010` Escrow Trust Cash segregation from `1000` Operating Cash.
- Preserve Maker-Checker SoD for journals, escrow releases, and tender awards.
- Zero `bg-white` surfaces across all new/updated components.
