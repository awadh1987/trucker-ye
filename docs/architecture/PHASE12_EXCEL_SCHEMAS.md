# Phase 12 — Real-World Excel Import Schemas

## 1. Rate Card Schema (`Price List_COTO OS26009.xlsx`)

- **Sheets:** `Sheet1` (Sectors: `Health`, `Nutrition`, `Education`), `Custom Clearance`, `Transportation`
- **Route Example:** `Salalah to Sana'a` (`Shahen` border → `Afar/Dhamar` inland → `Sana'a`)
- **Expected Line Items (`pricing_lines`):**
  - `description` (string)
  - `category` (`FREIGHT` | `EXEMPTION_FEE` | `RELEASE_ORDER` | `BORDER_CLEARANCE` | `INLAND_CLEARANCE` | `AUTHORITY_FEE` | `DISCOUNT`)
  - `location` (e.g., `Aden`, `Sana'a`, `Shahen`, `Afar/Dhamar`)
  - `equipment_type` (optional, e.g., `40ft Reefer`, `40ft Dry`)
  - `rate_usd_cents` (integer)
  - `quantity` (numeric)
  - `total_usd_cents` (integer)

## 2. Freight Manifest Schema (`FM COTO OA26009 Nutrition _ Revised _ Sana'a _New(2).xlsx`)

- **Sheets:** `Sheet1`, `FM-Sheet`, `STOCK`, `UNICEF`, `Sheet2`
- **Header Fields:** `ref_no`, `sll_ref`, `modality`, `origin_warehouse`, `destination_warehouse`, `shipper`, `consignee`, `clearing_agent`, `final_dest_contacts`
- **Line Fields (`cargo_lines`):**
  - `bl_or_awb`
  - `shipment_no`
  - `batch_no` / `vendor_batch` / `gen_batch`
  - `sales_doc` / `po_number` / `delivery_no`
  - `material_sku` (e.g., `A0200209`, `S0000240`)
  - `material_description`
  - `uom` (`BOX`, `CAR-150`, `EA`, `PALLET`, `MT`, `CBM`)
  - `qty`, `pallets`, `cartons`, `cbm`, `gross_weight_kg`
  - `value_usd_cents`, `value_eur_cents`
  - `mfg_date`, `sled_expiry_date`, `gr_date`, `warehouse`, `zone`, `bin`
