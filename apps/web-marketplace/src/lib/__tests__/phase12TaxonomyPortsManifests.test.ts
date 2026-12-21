/**
 * Phase 12 Frontend Verification Suite (run via npx jiti):
 * 1. Canonical 10-type Tenant Taxonomy & Capability Matrix (UN_NGO_HUMANITARIAN hides all fleet widgets & 0% fee)
 * 2. Balanced /register 3x3 grid including SEA_CARRIER_LINE, AIR_CARRIER_CARGO, WAREHOUSE_OPERATOR (zero orphan cards)
 * 3. GlobalPortCombobox (obsidian/amber, zero bg-white, RTL/LTR) wired into Shipments and Tenders
 * 4. Multi-Unit Equipment, Freight Manifest (FM-Sheet) & Multi-Line Rate Card math + Tender 4-Step Document Publish Audit
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CANONICAL_TENANT_TYPES,
  GLOBAL_PORTS_STARTER_PACK,
  TENANT_CAPABILITY_MATRIX,
  calculateManifestAndRateCardSummary,
  getTenantCapabilityProfile,
  isTabEnabledForTenant,
  normalizeCanonicalTenantType,
  searchGlobalPortsLocal,
} from '../../../../../packages/shared-contracts/src/index';

// 1. Canonical 10-Type Tenant Taxonomy & Capability Matrix
assert.equal(CANONICAL_TENANT_TYPES.length, 10, 'Must define exactly 10 canonical tenant types');
for (const tt of [
  'SHIPPER_COMMERCIAL',
  'UN_NGO_HUMANITARIAN',
  'CARRIER_FLEET',
  'OWNER_OPERATOR',
  'SEA_CARRIER_LINE',
  'AIR_CARRIER_CARGO',
  'CUSTOMS_BROKER',
  'FREIGHT_FORWARDER_3PL',
  'WAREHOUSE_OPERATOR',
  'PLATFORM_SUPER_ADMIN',
] as const) {
  assert.ok(TENANT_CAPABILITY_MATRIX[tt], `Missing capability profile for ${tt}`);
}

const unicefCap = getTenantCapabilityProfile('NGO_HUMANITARIAN', 'NGO_ADMIN');
assert.equal(unicefCap.canonicalType, 'UN_NGO_HUMANITARIAN');
assert.equal(unicefCap.showsFleetWidgets, false, 'UN_NGO_HUMANITARIAN must hide fleet widgets');
assert.equal(unicefCap.platformFeePct, 0, 'UN_NGO_HUMANITARIAN must have 0% platform fee');
assert.equal(unicefCap.primaryCtaOpensTruckModal, false);
assert.equal(isTabEnabledForTenant('FLEET', 'UN_NGO_HUMANITARIAN'), false, 'UN_NGO_HUMANITARIAN must hide FLEET tab');
assert.equal(isTabEnabledForTenant('TENDERS', 'UN_NGO_HUMANITARIAN'), true);
assert.deepEqual(
  unicefCap.kpis.map((k) => k.key),
  ['ACTIVE_TENDERS', 'FREIGHT_MANIFESTS', 'CUSTOMS_EXEMPTIONS', 'DONOR_CARGO_BATCHES']
);
assert.equal(normalizeCanonicalTenantType('HYBRID'), 'FREIGHT_FORWARDER_3PL');
assert.equal(normalizeCanonicalTenantType('WAREHOUSE_3PL'), 'WAREHOUSE_OPERATOR');

// 2. Global Ports Starter Pack & Local Search
assert.ok(GLOBAL_PORTS_STARTER_PACK.length >= 45, 'Starter pack must include curated global + Yemen/GCC ports');
assert.ok(searchGlobalPortsLocal('Shahen', { mode: 'LAND_BORDER' }).some((p) => p.code === 'YE-SHN'));
assert.ok(searchGlobalPortsLocal('Afar', { mode: 'INLAND_CHECKPOINT' }).some((p) => p.code === 'YE-AFAR'));
assert.ok(searchGlobalPortsLocal('صلالة').some((p) => p.unlocode === 'OMSLL'));
assert.ok(searchGlobalPortsLocal('DXB', { mode: 'AIR' }).some((p) => p.iata_code === 'DXB'));
assert.ok(searchGlobalPortsLocal('Aden', { mode: 'SEA' }).some((p) => p.unlocode === 'YEADE'));

// 3. Manifest & Multi-Line Rate Card Integer-Cent Math Parity
const unSummary = calculateManifestAndRateCardSummary({
  equipmentUnits: [
    { equipment_code: 'REEFER_40FT', group: 'TRUCK', quantity: 2 },
    { equipment_code: '40RF', group: 'SEA_CONTAINER', quantity: 1 },
  ],
  cargoLines: [
    {
      line_no: 1,
      material_sku: 'S0000240',
      material_description: 'RUTF Therapeutic Food',
      uom: 'CAR-150',
      qty: 1200,
      pallets: 20,
      cartons: 1200,
      cbm: 34.5,
      gross_weight_kg: 18200,
      value_usd_cents: 5400000,
    },
  ],
  pricingLines: [
    { line_no: 1, description: "Freight Salalah to Sana'a", category: 'FREIGHT', rate_usd_cents: 485000, quantity: 2, total_usd_cents: 970000 },
    { line_no: 2, description: 'Shahen Border Clearance', category: 'BORDER_CLEARANCE', rate_usd_cents: 28000, quantity: 2, total_usd_cents: 56000 },
    { line_no: 3, description: 'Afar/Dhamar Inland Clearance', category: 'INLAND_CLEARANCE', rate_usd_cents: 19500, quantity: 2, total_usd_cents: 39000 },
    { line_no: 4, description: 'SCAMCHA Authority Fee', category: 'AUTHORITY_FEE', rate_usd_cents: 25000, quantity: 1, total_usd_cents: 25000 },
    { line_no: 5, description: 'Humanitarian Discount', category: 'DISCOUNT', rate_usd_cents: -15000, quantity: 1, total_usd_cents: -15000 },
  ],
  isUnNgoZeroFee: true,
  cbmPerFeuRatio: 49.2,
});
assert.equal(unSummary.total_trucks, 2);
assert.equal(unSummary.total_teus, 2);
assert.equal(unSummary.total_cbm, 34.5);
assert.equal(unSummary.cbm_per_feu_ratio, 49.2);
assert.equal(unSummary.indicative_feus_from_cbm, 0.7);
assert.equal(unSummary.total_weight_kg, 18200);
assert.equal(unSummary.net_landed_cost_usd_cents, 1075000);
assert.equal(unSummary.platform_fee_bps, 0);
assert.equal(unSummary.platform_fee_usd_cents, 0);
assert.equal(unSummary.escrow_1010_segregated, true);

// Charter 15,943.71 CBM @ 49.2 CBM/FEU ~= 324.06 FEU + quarantine counter
const charterSummary = calculateManifestAndRateCardSummary({
  equipmentUnits: [],
  cargoLines: [
    {
      line_no: 1,
      material_sku: 'S0009991',
      material_description: 'Charter Health Cargo',
      uom: 'CBM',
      qty: 1,
      pallets: 100,
      cartons: 5000,
      cbm: 15943.71,
      gross_weight_kg: 120000,
      value_usd_cents: 90000000,
      quarantine_flag: true,
      quarantine_reason: 'EXPIRED_SLED',
    },
  ],
  pricingLines: [],
  isUnNgoZeroFee: true,
  cbmPerFeuRatio: 49.2,
});
assert.equal(charterSummary.indicative_feus_from_cbm, 324.06);
assert.equal(charterSummary.quarantined_lots_count, 1);

// 4. Component Static Checks: Obsidian/Amber, Zero bg-white, RTL/LTR & Wiring
const componentsDir = path.resolve(__dirname, '../../components');
const portBoxSrc = fs.readFileSync(path.join(componentsDir, 'GlobalPortCombobox.tsx'), 'utf8');
const builderSrc = fs.readFileSync(path.join(componentsDir, 'ManifestAndRateCardBuilder.tsx'), 'utf8');
const hoverSidebarSrc = fs.readFileSync(path.join(componentsDir, 'HoverHierarchySidebar.tsx'), 'utf8');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'TenantOperationsWorkspace.tsx'), 'utf8');
const registerSrc = fs.readFileSync(path.join(componentsDir, 'RegistrationWizard.tsx'), 'utf8');
const tendersSrc = fs.readFileSync(path.join(componentsDir, 'TendersPortalConsole.tsx'), 'utf8');
const shipperSrc = fs.readFileSync(path.join(componentsDir, 'ShipperOperationsConsole.tsx'), 'utf8');

for (const [name, src] of [
  ['GlobalPortCombobox.tsx', portBoxSrc],
  ['ManifestAndRateCardBuilder.tsx', builderSrc],
  ['HoverHierarchySidebar.tsx', hoverSidebarSrc],
  ['TenantOperationsWorkspace.tsx', workspaceSrc],
  ['RegistrationWizard.tsx', registerSrc],
  ['TendersPortalConsole.tsx', tendersSrc],
]) {
  assert.ok(!src.includes('bg-white'), `${name} must NOT contain bg-white`);
}

// HoverHierarchySidebar: collapsed by default, 280ms grace delay, Pin toggle, Esc to close, RTL/LTR, obsidian/amber
assert.ok(hoverSidebarSrc.includes('HOVER_CLOSE_DELAY_MS = 280'), 'HoverHierarchySidebar must define 280ms grace delay');
assert.ok(hoverSidebarSrc.includes('useState(false)') && hoverSidebarSrc.includes('isPinned'), 'HoverHierarchySidebar must start collapsed with Pin toggle');
assert.ok(hoverSidebarSrc.includes("e.key === 'Escape'"), 'HoverHierarchySidebar must support Esc to close');
assert.ok(hoverSidebarSrc.includes("dir={isAr ? 'rtl' : 'ltr'}"), 'HoverHierarchySidebar must support RTL/LTR');
assert.ok(hoverSidebarSrc.includes('bg-slate-950') && hoverSidebarSrc.includes('amber-500'), 'HoverHierarchySidebar must use obsidian/amber tokens');
assert.ok(workspaceSrc.includes('<HoverHierarchySidebar'), 'TenantOperationsWorkspace must mount HoverHierarchySidebar');

// Zero user-facing UNGM/UNMG branding across UI copy & glossary
const navSrc = fs.readFileSync(path.join(componentsDir, 'PartyWorkspaceNav.tsx'), 'utf8');
const multimodalSrc = fs.readFileSync(path.join(componentsDir, 'MultimodalUngmControlPanel.tsx'), 'utf8');
const scopedChatSrc = fs.readFileSync(path.join(componentsDir, 'ScopedChatAndSolverPanel.tsx'), 'utf8');
const copilotCfgSrc = fs.readFileSync(path.resolve(__dirname, '../aiVoiceCopilotConfig.ts'), 'utf8');
for (const [name, src] of [
  ['HoverHierarchySidebar.tsx', hoverSidebarSrc],
  ['PartyWorkspaceNav.tsx', navSrc],
  ['ScopedChatAndSolverPanel.tsx', scopedChatSrc],
  ['TendersPortalConsole.tsx', tendersSrc],
  ['aiVoiceCopilotConfig.ts', copilotCfgSrc],
]) {
  assert.ok(!/ungm|unmg/i.test(src), `${name} must NOT contain user-facing UNGM/UNMG branding`);
}
assert.ok(
  multimodalSrc.includes('مسار المناقصات المختومة (من طلب الشراء حتى أمر الشراء)') &&
    !multimodalSrc.includes('UNGM Procurement') &&
    !multimodalSrc.includes('مناقصات UNGM'),
  'MultimodalUngmControlPanel must use de-branded Sealed-Tender labels'
);

assert.ok(portBoxSrc.includes("dir={isAr ? 'rtl' : 'ltr'}") && portBoxSrc.includes('/api/v2/phase12/ports'));
assert.ok(builderSrc.includes("dir={isAr ? 'rtl' : 'ltr'}") && builderSrc.includes('/api/v2/phase12/import/freight-manifest'));
assert.ok(builderSrc.includes('/api/v2/phase12/import/rate-card') && builderSrc.includes('Escrow 1010'));

// /register balanced 3x3 grid with all 3 new tracks
assert.ok(registerSrc.includes('lg:grid-cols-3'), 'RegistrationWizard must use balanced 3x3 grid (lg:grid-cols-3)');
for (const track of ['SEA_CARRIER_LINE', 'AIR_CARRIER_CARGO', 'WAREHOUSE_OPERATOR']) {
  assert.ok(registerSrc.includes(`'${track}'`), `RegistrationWizard missing ${track}`);
}

// TenantOperationsWorkspace uses capability matrix
assert.ok(workspaceSrc.includes('getTenantCapabilityProfile') && workspaceSrc.includes('isTabEnabledForTenant'));
assert.ok(workspaceSrc.includes('capability.showsFleetWidgets'));

// GlobalPortCombobox wired into Shipments & Tenders + 4-step Tender Document Publish Wizard
assert.ok(shipperSrc.includes('<GlobalPortCombobox'), 'ShipperOperationsConsole must wire GlobalPortCombobox');
assert.ok(tendersSrc.includes('<GlobalPortCombobox'), 'TendersPortalConsole must wire GlobalPortCombobox');
assert.ok(tendersSrc.includes('Publish Documents & Attachments'), 'TendersPortalConsole missing Publish Documents & Attachments step');
for (const docType of [
  'RFP_ITB_PACK',
  'BOQ_RATE_TEMPLATE',
  'FREIGHT_MANIFEST',
  'COO',
  'COA_COC_BATCH',
  'COPP',
  'PRE_ADVICE_CHARTER',
  'PORT_OUTTURN_TALLY',
  'EXEMPTION_CERT',
  'ADDENDUM',
]) {
  assert.ok(
    tendersSrc.includes(docType) || fs.readFileSync(path.resolve(__dirname, '../../../../../packages/shared-contracts/src/phase12Catalog.ts'), 'utf8').includes(docType),
    `Missing tender doc category ${docType}`
  );
}
for (const token of ['49.2 CBM/FEU', 'war_risk_insurance_included', 'stevedoring_shunting_included', 'split_award_allowed', 'quarantine_flag']) {
  assert.ok(builderSrc.includes(token), `ManifestAndRateCardBuilder missing UN/NGO dossier control '${token}'`);
}

console.log('PASS: Phase 12 taxonomy, global ports, manifest/rate-card engine & tender docs UI checks passed.');
