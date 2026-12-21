# Trucker OS — Phase 12 UN/NGO Dossier, Charter TOR & Compliance Addendum
**Baseline:** Commit `b5fe783` / Alembic `20261230_0011` (post-Phase 11 live cutover)  
**Target Migration:** `20261231_0012` (additive, zero destructive renames)  
**Applies To:** `UN_NGO_HUMANITARIAN` (`0%` platform fee), `SEA_CARRIER_LINE`, `AIR_CARRIER_CARGO`, `CUSTOMS_BROKER`, `FREIGHT_FORWARDER_3PL`, and `PLATFORM_SUPER_ADMIN`

---

## 1. Charter Vessel & Multi-Stop Air Pricing Basis Lock
- Support explicit `pricing_basis` modes on tenders and shipments: `PER_FEU_INDICATIVE`, `PER_CBM`, `LUMP_SUM_CHARTER`, and `SPLIT_MULTI_AWARD`.
- Lock the indicative conversion ratio on the tender/TOR (e.g., `15,943.71 CBM` ≈ `324 FEU` at `~49.2 CBM/FEU`) so bidders cannot substitute an unapproved conversion rate during bid submission.
- Keep final billing reconcilable against actual loaded units/CBM while preserving Maker-Checker approval for variance adjustments.
- Support multi-leg charter profiles:
  - **Sea Charter / Break-Bulk:** IMO/SOLAS/ISPS compliance, crane/gear availability, reefer power/backup, quayside discharge/shunting/tally outturn liability, and corridor-specific rules (e.g., `Salalah -> Aden` vs. `Salalah -> Hodeidah`).
  - **Air Charter:** Aircraft/tail metadata, double/multi-stop routing (e.g., `NBO -> ADE -> SAH`), ULD/cool-chain slots, and LTA rate breakdowns.

## 2. Incoterms 2020 Handover, Liability & Multi-Award Rules
- Capture structured `handover_point` transitions (`POST_CUSTOMS_ORIGIN`, `QUAYSIDE_TALLY_SIGNED`, `DOOR_DELIVERED`), `war_risk_insurance_included`, `stevedoring_shunting_included`, and `split_award_allowed`.
- Enforce corridor-specific penalty/demurrage clocks and post-discharge force-majeure boundaries without mutating `1010` Escrow Trust Cash outside approved workflows.

## 3. COTO Dossier Packs & Pharmaceutical Compliance
- Group tender and shipment attachments by `COTO`, `PO`, `SO`, and `BL/AWB` reference with SHA-256 digests, version numbers, and bidder download audit trails.
- Support mandatory document slots for cold-chain/health/nutrition cargo: `RFP_ITB_PACK`, `BOQ_RATE_TEMPLATE`, `FREIGHT_MANIFEST`, `COO`, `COA_COC_BATCH`, `COPP`, `PRE_ADVICE_CHARTER`, `PORT_OUTTURN_TALLY`, `EXEMPTION_CERT`, and `ADDENDUM`.
- Support dual-envelope tender workflows separating technical readiness proposals from financial offers.

## 4. Manifest Ingestion, SLED/Batch Quarantine & UI Guardrails
- Allow `.xlsx` freight manifest and rate-card imports to emit non-blocking sheet/header tolerance warnings (merged headers, blank sheets, legacy Excel metadata) while blocking invalid totals or missing required lots.
- Track `batch_no`, `vendor_batch`, `gen_batch`, and `SLED/BBD` expiry dates with quarantine/hold flags for expired or temperature-excursion lots.
- Maintain strict `enforce_tenant_scope()`, `1010` vs. `1000` segregation, RTL/LTR support, and zero `bg-white` surfaces.
