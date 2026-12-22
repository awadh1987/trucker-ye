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
import { NextRequest } from 'next/server';
import {
  CANONICAL_TENANT_TYPES,
  GLOBAL_PORTS_STARTER_PACK,
  PHASE12_QUANTITY_UNIT_CATALOG,
  PHASE12_RATE_CARD_TEMPLATES,
  RATE_CARD_TEMPLATE_GROUP_LABELS,
  TENANT_BILLING_FINANCE_MATRIX,
  TENANT_CAPABILITY_MATRIX,
  TRUCK_REGISTRATION_PRICING_MODELS,
  VIEWER_PERSONAS,
  VIEWER_PERSONA_PROFILES,
  calculateManifestAndRateCardSummary,
  deriveLegacyMetricsFromQuantitySlots,
  canTenantIssueTenderType,
  getDefaultQuantitySlotsForTenant,
  getQuantityUnitsForTenant,
  getRateCardTemplatesForTenant,
  getTenantCapabilityProfile,
  getTenantRoleOptionsForType,
  isAccountingActionAllowedForTenant,
  isEquipmentGroupAllowedForTenant,
  isModalityAllowedForTenant,
  isSubscriptionCategoryAllowedForTenant,
  isTabEnabledForTenant,
  normalizeCanonicalTenantType,
  normalizeTruckPricingProfile,
  resolveFieldPlaceholders,
  resolveTenantBillingFinanceProfile,
  resolveUserRoleClass,
  resolveViewerPersona,
  resolveWorkspaceActionCapabilities,
  searchGlobalPortsLocal,
} from '../../../../../packages/shared-contracts/src/index';
import { handleAccountingPost } from '../accountingApiHandlers';
import { createSignedSessionToken } from '../authSecurity';
import { getStore } from '../mockStore';
import { handlePlatformJsonPost } from '../monetizationCmsHandlers';
import { sanitizeNextRedirectPath } from '../authRedirect';
import { handlePhase12Get, handlePhase12JsonPost } from '../phase12ApiHandlers';
import { handleProcurementPost } from '../procurementApiHandlers';
import { handleTendersGet, handleTendersPost } from '../tendersApiHandlers';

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

// =========================================================================
// 7. Strict Cross-Tenant-Type UI & API Isolation Regression Tests
// =========================================================================
assert.ok(
  workspaceSrc.includes('tenantType={capability.canonicalType}'),
  'TenantOperationsWorkspace must pass tenantType={capability.canonicalType} to TendersPortalConsole'
);
assert.ok(
  tendersSrc.includes('isStrictUnNgo') &&
    tendersSrc.includes('isStrictCommercial') &&
    tendersSrc.includes('canSwitchIssuerFilter'),
  'TendersPortalConsole must enforce strict tenantType locking (isStrictUnNgo / isStrictCommercial / canSwitchIssuerFilter)'
);
assert.ok(
  tendersSrc.includes('{canSwitchIssuerFilter ? (') &&
    tendersSrc.includes('{!isStrictCommercial && (') &&
    tendersSrc.includes('UN_NGO_ONLY_SECTORS') &&
    tendersSrc.includes('COMMERCIAL_ONLY_SECTORS'),
  'TendersPortalConsole must gate issuer switcher, UN/NGO badges, and sector options by tenantType'
);

// Verify Tenders API enforces 403 on cross-tenant-type queries & creations
async function runCrossTenantTendersApiIsolationAssertions() {
  const store = getStore();
  const ngoUser = {
    id: 'test-unicef-ngo-user',
    email: 'test-unicef@unicef.org',
    passwordHash: 'x',
    nameEn: 'UNICEF Ops',
    nameAr: 'عمليات يونيسف',
    role: 'NGO_ADMIN',
    active_role: 'NGO',
    tenant_id: 'tid-unicef-test',
    tenant_slug: 'unicef-test',
    tenant_type: 'NGO_HUMANITARIAN' as const,
    available_roles: ['NGO'],
    createdAt: new Date().toISOString(),
  };
  const shipperUser = {
    id: 'test-commercial-shipper-user',
    email: 'test-shipper@acme.ye',
    passwordHash: 'x',
    nameEn: 'Acme Shipper',
    nameAr: 'شركة أكمي',
    role: 'SHIPPER_ADMIN',
    active_role: 'SHIPPER',
    tenant_id: 'tid-acme-test',
    tenant_slug: 'acme-test',
    tenant_type: 'SHIPPER' as const,
    available_roles: ['SHIPPER'],
    createdAt: new Date().toISOString(),
  };
  store.users.push(ngoUser as any, shipperUser as any);

  const ngoToken = createSignedSessionToken(ngoUser);
  const shipperToken = createSignedSessionToken(shipperUser);

  try {
    // 1. UN_NGO_HUMANITARIAN querying ?issuer_type=SHIPPER_COMPANY -> 403
    const reqNgoCrossGet = new NextRequest(
      'https://unicef.trucker-ye.online/api/v2/tenders?issuer_type=SHIPPER_COMPANY',
      { headers: { authorization: `Bearer ${ngoToken}` } }
    );
    const resNgoCrossGet = await handleTendersGet(reqNgoCrossGet, ['tenders']);
    assert.strictEqual(resNgoCrossGet.status, 403, 'UN_NGO querying SHIPPER_COMPANY tenders must return 403');

    // 2. UN_NGO_HUMANITARIAN default GET returns ONLY UN_NGO tenders (zero SHIPPER_COMPANY)
    const reqNgoGet = new NextRequest(
      'https://unicef.trucker-ye.online/api/v2/tenders',
      { headers: { authorization: `Bearer ${ngoToken}` } }
    );
    const resNgoGet = await handleTendersGet(reqNgoGet, ['tenders']);
    assert.strictEqual(resNgoGet.status, 200);
    const ngoPayload = (await resNgoGet.json()) as { tenders: Array<{ issuer_type: string }> };
    assert.ok(
      ngoPayload.tenders.every((td) => td.issuer_type === 'UN_NGO'),
      'UN_NGO GET /api/v2/tenders must never return SHIPPER_COMPANY tenders'
    );

    // 3. UN_NGO_HUMANITARIAN creating SHIPPER_COMPANY tender -> 403
    const reqNgoCrossPost = new NextRequest('https://unicef.trucker-ye.online/api/v2/tenders', {
      method: 'POST',
      headers: { authorization: `Bearer ${ngoToken}` },
    });
    const resNgoCrossPost = await handleTendersPost(reqNgoCrossPost, ['tenders'], {
      title: 'Illegal Commercial Tender from UN/NGO',
      origin: 'Aden',
      destination: 'Sanaa',
      issuer_type: 'SHIPPER_COMPANY',
    });
    assert.strictEqual(resNgoCrossPost.status, 403, 'UN_NGO creating SHIPPER_COMPANY tender must return 403');

    // 4. SHIPPER_COMMERCIAL querying ?issuer_type=UN_NGO -> 403
    const reqShipperCrossGet = new NextRequest(
      'https://trucker-ye.online/api/v2/tenders?issuer_type=UN_NGO',
      { headers: { authorization: `Bearer ${shipperToken}` } }
    );
    const resShipperCrossGet = await handleTendersGet(reqShipperCrossGet, ['tenders']);
    assert.strictEqual(resShipperCrossGet.status, 403, 'SHIPPER_COMMERCIAL querying UN_NGO tenders must return 403');

    // 5. SHIPPER_COMMERCIAL default GET returns ONLY SHIPPER_COMPANY tenders (zero UN_NGO)
    const reqShipperGet = new NextRequest('https://trucker-ye.online/api/v2/tenders', {
      headers: { authorization: `Bearer ${shipperToken}` },
    });
    const resShipperGet = await handleTendersGet(reqShipperGet, ['tenders']);
    assert.strictEqual(resShipperGet.status, 200);
    const shipperPayload = (await resShipperGet.json()) as { tenders: Array<{ issuer_type: string }> };
    assert.ok(
      shipperPayload.tenders.every((td) => td.issuer_type === 'SHIPPER_COMPANY'),
      'SHIPPER_COMMERCIAL GET /api/v2/tenders must never return UN_NGO tenders'
    );

    // 6. SHIPPER_COMMERCIAL creating UN_NGO tender -> 403
    const reqShipperCrossPost = new NextRequest('https://trucker-ye.online/api/v2/tenders', {
      method: 'POST',
      headers: { authorization: `Bearer ${shipperToken}` },
    });
    const resShipperCrossPost = await handleTendersPost(reqShipperCrossPost, ['tenders'], {
      title: 'Illegal UN/NGO Tender from Commercial Shipper',
      origin: 'Aden',
      destination: 'Sanaa',
      issuer_type: 'UN_NGO',
    });
    assert.strictEqual(resShipperCrossPost.status, 403, 'SHIPPER_COMMERCIAL creating UN_NGO tender must return 403');

    // =========================================================================
    // 8. Exhaustive Pairwise & Multi-Way (VS) Matrix Assertions (All 10 Types)
    // =========================================================================
    // A) Cross-type switcher exclusivity: ONLY PLATFORM_SUPER_ADMIN and FREIGHT_FORWARDER_3PL
    const switcherAllowed = CANONICAL_TENANT_TYPES.filter(
      (tt) => TENANT_CAPABILITY_MATRIX[tt].canSwitchCrossTypeFilters
    ).sort();
    assert.deepEqual(switcherAllowed, ['FREIGHT_FORWARDER_3PL', 'PLATFORM_SUPER_ADMIN']);

    // B) UN_NGO_HUMANITARIAN vs SHIPPER_COMMERCIAL
    const ngoProf = TENANT_CAPABILITY_MATRIX.UN_NGO_HUMANITARIAN;
    const shipProf = TENANT_CAPABILITY_MATRIX.SHIPPER_COMMERCIAL;
    assert.equal(ngoProf.allowedTenderIssuerScope, 'UN_NGO');
    assert.equal(shipProf.allowedTenderIssuerScope, 'SHIPPER_COMPANY');
    assert.equal(ngoProf.showsExemptionControls, true);
    assert.equal(shipProf.showsExemptionControls, false);
    assert.equal(canTenantIssueTenderType('UN_NGO', 'UN_NGO_HUMANITARIAN'), true);
    assert.equal(canTenantIssueTenderType('SHIPPER_COMPANY', 'UN_NGO_HUMANITARIAN'), false);
    assert.equal(canTenantIssueTenderType('SHIPPER_COMPANY', 'SHIPPER_COMMERCIAL'), true);
    assert.equal(canTenantIssueTenderType('UN_NGO', 'SHIPPER_COMMERCIAL'), false);

    // C) Issuers vs Carriers / Owner-Operator
    const fleetProf = TENANT_CAPABILITY_MATRIX.CARRIER_FLEET;
    const ownerProf = TENANT_CAPABILITY_MATRIX.OWNER_OPERATOR;
    assert.equal(ngoProf.showsFleetWidgets, false);
    assert.equal(ngoProf.showsBidderEligibilityBanner, false);
    assert.equal(ngoProf.showsFuelAdvanceCtas, false);
    assert.equal(shipProf.showsFleetWidgets, false);
    assert.equal(shipProf.showsBidderEligibilityBanner, false);
    assert.equal(shipProf.showsFuelAdvanceCtas, false);
    assert.equal(fleetProf.canPublishTenders, false);
    assert.equal(fleetProf.showsExemptionControls, false);
    assert.equal(ownerProf.canPublishTenders, false);
    assert.equal(ownerProf.showsExemptionControls, false);

    // D) CARRIER_FLEET vs OWNER_OPERATOR (multi-truck dispatch & HR/roles strictly isolated)
    assert.equal(fleetProf.showsMultiTruckDispatch, true);
    assert.equal(fleetProf.showsHrRoleMatrix, true);
    assert.equal(fleetProf.showsBidderEligibilityBanner, true);
    assert.equal(ownerProf.showsMultiTruckDispatch, false);
    assert.equal(ownerProf.showsHrRoleMatrix, false);
    assert.equal(ownerProf.showsBidderEligibilityBanner, false);
    assert.equal(isTabEnabledForTenant('USERS', 'OWNER_OPERATOR'), false);
    assert.equal(isTabEnabledForTenant('USERS', 'CARRIER_FLEET'), true);

    // E) SEA_CARRIER_LINE vs AIR_CARRIER_CARGO vs CARRIER_FLEET (mode & equipment isolation)
    assert.equal(isModalityAllowedForTenant('SEA', 'SEA_CARRIER_LINE'), true);
    assert.equal(isModalityAllowedForTenant('AIR', 'SEA_CARRIER_LINE'), false);
    assert.equal(isModalityAllowedForTenant('ROAD', 'SEA_CARRIER_LINE'), false);
    assert.equal(isEquipmentGroupAllowedForTenant('SEA_CONTAINER', 'SEA_CARRIER_LINE'), true);
    assert.equal(isEquipmentGroupAllowedForTenant('AIR_CARGO', 'SEA_CARRIER_LINE'), false);
    assert.equal(isEquipmentGroupAllowedForTenant('TRUCK', 'SEA_CARRIER_LINE'), false);

    assert.equal(isModalityAllowedForTenant('AIR', 'AIR_CARRIER_CARGO'), true);
    assert.equal(isModalityAllowedForTenant('SEA', 'AIR_CARRIER_CARGO'), false);
    assert.equal(isModalityAllowedForTenant('ROAD', 'AIR_CARRIER_CARGO'), false);
    assert.equal(isEquipmentGroupAllowedForTenant('AIR_CARGO', 'AIR_CARRIER_CARGO'), true);
    assert.equal(isEquipmentGroupAllowedForTenant('SEA_CONTAINER', 'AIR_CARRIER_CARGO'), false);
    assert.equal(isEquipmentGroupAllowedForTenant('TRUCK', 'AIR_CARRIER_CARGO'), false);

    assert.equal(isModalityAllowedForTenant('ROAD', 'CARRIER_FLEET'), true);
    assert.equal(isModalityAllowedForTenant('SEA', 'CARRIER_FLEET'), false);
    assert.equal(isModalityAllowedForTenant('AIR', 'CARRIER_FLEET'), false);
    assert.equal(isEquipmentGroupAllowedForTenant('TRUCK', 'CARRIER_FLEET'), true);
    assert.equal(isEquipmentGroupAllowedForTenant('SEA_CONTAINER', 'CARRIER_FLEET'), false);
    assert.equal(isEquipmentGroupAllowedForTenant('AIR_CARGO', 'CARRIER_FLEET'), false);

    // F) CUSTOMS_BROKER vs WAREHOUSE_OPERATOR vs FREIGHT_FORWARDER_3PL
    const brokerProf = TENANT_CAPABILITY_MATRIX.CUSTOMS_BROKER;
    const whProf = TENANT_CAPABILITY_MATRIX.WAREHOUSE_OPERATOR;
    const tplProf = TENANT_CAPABILITY_MATRIX.FREIGHT_FORWARDER_3PL;
    assert.equal(brokerProf.showsExemptionControls, true);
    assert.equal(brokerProf.showsCustomsHsAcdControls, true);
    assert.equal(brokerProf.showsWarehouseBinSledControls, false);
    assert.equal(whProf.showsWarehouseBinSledControls, true);
    assert.equal(whProf.showsExemptionControls, false);
    assert.equal(whProf.showsCustomsHsAcdControls, false);
    assert.equal(whProf.canPublishTenders, false);
    assert.equal(whProf.canBidOnTenders, false);
    assert.equal(tplProf.canSwitchCrossTypeFilters, true);
    assert.equal(tplProf.showsExemptionControls, true);
    assert.equal(tplProf.showsWarehouseBinSledControls, true);
    assert.equal(tplProf.showsMultiTruckDispatch, true);

    // G) UI wiring checks across MultimodalUngmControlPanel, ManifestAndRateCardBuilder, HoverHierarchySidebar, TenantOperationsWorkspace
    assert.ok(
      multimodalSrc.includes('tenantType?: string') &&
        multimodalSrc.includes('isSingleModeLocked') &&
        multimodalSrc.includes('showsExemptionControls'),
      'MultimodalUngmControlPanel must enforce mode lock & exemption visibility by tenantType'
    );
    assert.ok(
      builderSrc.includes('tenantType?: string') &&
        builderSrc.includes('allowedEquipmentGroups') &&
        builderSrc.includes('showsSledQuarantine') &&
        builderSrc.includes('showsCharterSeaControls'),
      'ManifestAndRateCardBuilder must gate equipment, charter sea/air controls, SLED quarantine & rate categories by tenantType'
    );
    assert.ok(
      hoverSidebarSrc.includes('showsMultiTruckDispatch') &&
        hoverSidebarSrc.includes('showsHrRoleMatrix') &&
        workspaceSrc.includes('showsMultiTruckDispatch={capability.showsMultiTruckDispatch}') &&
        workspaceSrc.includes('tenantType={capability.canonicalType}'),
      'Sidebar and Workspace must enforce OWNER_OPERATOR vs CARRIER_FLEET and propagate tenantType to all child panels'
    );

    // H) Additional API 403 checks: Carrier/Warehouse cannot publish tenders or docs; Issuers cannot bid on tenders
    const carrierUser = {
      id: 'test-carrier-fleet-user',
      email: 'carrier@fleet.ye',
      passwordHash: 'x',
      nameEn: 'Fleet Ops',
      nameAr: 'أسطول',
      role: 'CARRIER_ADMIN',
      active_role: 'CARRIER',
      tenant_id: 'tid-fleet-test',
      tenant_slug: 'fleet-test',
      tenant_type: 'CARRIER' as const,
      available_roles: ['CARRIER'],
      createdAt: new Date().toISOString(),
    };
    const whUser = {
      id: 'test-warehouse-user',
      email: 'wh@bonded.ye',
      passwordHash: 'x',
      nameEn: 'Bonded WH',
      nameAr: 'مستودع جمركي',
      role: 'WAREHOUSE_MANAGER',
      active_role: 'WAREHOUSE',
      tenant_id: 'tid-wh-test',
      tenant_slug: 'wh-test',
      tenant_type: 'WAREHOUSE_3PL' as const,
      available_roles: ['WAREHOUSE'],
      createdAt: new Date().toISOString(),
    };
    store.users.push(carrierUser as any, whUser as any);
    const carrierToken = createSignedSessionToken(carrierUser);
    const whToken = createSignedSessionToken(whUser);

    try {
      // Carrier cannot publish tenders -> 403
      const resCarrierTender = await handleTendersPost(
        new NextRequest('https://trucker-ye.online/api/v2/tenders', {
          method: 'POST',
          headers: { authorization: `Bearer ${carrierToken}` },
        }),
        ['tenders'],
        { title: 'Carrier Illegal Tender', origin: 'Aden', destination: 'Taiz' }
      );
      assert.strictEqual(resCarrierTender.status, 403, 'CARRIER_FLEET must not publish tenders');

      // Warehouse cannot publish tenders -> 403
      const resWhTender = await handleTendersPost(
        new NextRequest('https://trucker-ye.online/api/v2/tenders', {
          method: 'POST',
          headers: { authorization: `Bearer ${whToken}` },
        }),
        ['tenders'],
        { title: 'WH Illegal Tender', origin: 'Aden', destination: 'Taiz' }
      );
      assert.strictEqual(resWhTender.status, 403, 'WAREHOUSE_OPERATOR must not publish tenders');

      // Carrier cannot publish tender docs -> 403
      const resCarrierDoc = await handlePhase12JsonPost(
        new NextRequest('https://trucker-ye.online/api/v2/phase12/tenders/tnd-1/documents', {
          method: 'POST',
          headers: { authorization: `Bearer ${carrierToken}` },
        }),
        ['phase12', 'tenders', 'tnd-1', 'documents'],
        { doc_type: 'RFP_ITB_PACK', title: 'Illegal Pack', file_url: '/x.pdf' }
      );
      assert.strictEqual(resCarrierDoc.status, 403, 'CARRIER_FLEET must not publish tender documents');

      // UN_NGO issuer cannot submit carrier bids on a tender -> 403
      const resNgoBid = await handleTendersPost(
        new NextRequest('https://unicef.trucker-ye.online/api/v2/tenders/tnd-1/bids', {
          method: 'POST',
          headers: { authorization: `Bearer ${ngoToken}` },
        }),
        ['tenders', 'tnd-1', 'bids'],
        { total_bid_usd: 15000 }
      );
      assert.strictEqual(resNgoBid.status, 403, 'UN_NGO_HUMANITARIAN issuer must not submit carrier bids');

      // Commercial shipper issuer cannot submit carrier bids on a tender -> 403
      const resShipperBid = await handleTendersPost(
        new NextRequest('https://trucker-ye.online/api/v2/tenders/tnd-1/bids', {
          method: 'POST',
          headers: { authorization: `Bearer ${shipperToken}` },
        }),
        ['tenders', 'tnd-1', 'bids'],
        { total_bid_usd: 15000 }
      );
      assert.strictEqual(resShipperBid.status, 403, 'SHIPPER_COMMERCIAL issuer must not submit carrier bids');

      // Phase 12 GET taxonomy includes VS capability keys
      const resTax = await handlePhase12Get(
        new NextRequest('https://trucker-ye.online/api/v2/phase12/taxonomy?tenant_type=SEA_CARRIER_LINE', {
          headers: { authorization: `Bearer ${carrierToken}` },
        }),
        ['phase12', 'taxonomy']
      );
      assert.strictEqual(resTax.status, 200);
      const taxJson = (await resTax.json()) as { profile: { allowedModes: string[]; showsAirUldAwbControls: boolean } };
      assert.deepEqual(taxJson.profile.allowedModes, ['SEA']);
      assert.strictEqual(taxJson.profile.showsAirUldAwbControls, false);

      // =========================================================================
      // 9. Viewer Persona Framing Checks (All 10 Personas)
      // =========================================================================
      assert.equal(VIEWER_PERSONAS.length, 10);
      assert.equal(resolveViewerPersona('UN_NGO_HUMANITARIAN'), 'ISSUER_NGO');
      assert.equal(resolveViewerPersona('NGO_HUMANITARIAN'), 'ISSUER_NGO');
      assert.equal(resolveViewerPersona('SHIPPER_COMMERCIAL'), 'ISSUER_COMMERCIAL');
      assert.equal(resolveViewerPersona('CARRIER_FLEET'), 'BIDDER_CARRIER');
      assert.equal(resolveViewerPersona('OWNER_OPERATOR'), 'OPERATOR_SINGLE_TRUCK');
      assert.equal(resolveViewerPersona('SEA_CARRIER_LINE'), 'OPERATOR_SEA');
      assert.equal(resolveViewerPersona('AIR_CARRIER_CARGO'), 'OPERATOR_AIR');
      assert.equal(resolveViewerPersona('CUSTOMS_BROKER'), 'CLEARANCE_BROKER');
      assert.equal(resolveViewerPersona('WAREHOUSE_OPERATOR'), 'WAREHOUSE_WH');
      assert.equal(resolveViewerPersona('FREIGHT_FORWARDER_3PL'), 'FORWARDER_3PL');
      assert.equal(resolveViewerPersona('PLATFORM_SUPER_ADMIN'), 'SUPER_ADMIN');

      // ISSUER_NGO must frame as Tender Issuer / Evaluation Desk with zero 5+ trucks bidder badges or redundant الأممية
      const ngoPersona = VIEWER_PERSONA_PROFILES.ISSUER_NGO;
      assert.equal(ngoPersona.roleFraming, 'ISSUER');
      assert.equal(ngoPersona.showBidderTruckGateBadge, false);
      assert.ok(!ngoPersona.kpiSecondaryLabelAr.includes('5+ شاحنات'));
      assert.ok(!ngoPersona.emptyDescAr.includes('5+ شاحنات'));
      assert.ok(!ngoPersona.deskTitleAr.includes('الأممية'));
      assert.ok(ngoPersona.deskSubtitleEn.includes('FM-Sheet') && ngoPersona.deskSubtitleEn.includes('Maker-Checker'));

      // Non-fleet / single-truck / issuer personas must NOT show 5+ trucks bidder badge
      for (const p of ['ISSUER_NGO', 'ISSUER_COMMERCIAL', 'OPERATOR_SINGLE_TRUCK', 'OPERATOR_SEA', 'OPERATOR_AIR', 'CLEARANCE_BROKER', 'WAREHOUSE_WH'] as const) {
        assert.equal(VIEWER_PERSONA_PROFILES[p].showBidderTruckGateBadge, false, `${p} must not show 5+ trucks bidder badge`);
      }
      assert.equal(VIEWER_PERSONA_PROFILES.BIDDER_CARRIER.showBidderTruckGateBadge, true);

      // UI wiring check: TendersPortalConsole & TenantOperationsWorkspace use resolveViewerPersona & pass tenant context
      assert.ok(
        tendersSrc.includes('resolveViewerPersona') &&
          tendersSrc.includes('personaMeta.showBidderTruckGateBadge') &&
          tendersSrc.includes('FM-Sheet & Exemptions') &&
          workspaceSrc.includes('resolveViewerPersona') &&
          workspaceSrc.includes('isolatedDbName={dbNameDisplay}') &&
          workspaceSrc.includes('onSwitchToMultimodal'),
        'TendersPortalConsole and TenantOperationsWorkspace must wire resolveViewerPersona, tenant DB context & FM-Sheet link'
      );

      // =========================================================================
      // 10. Unified Form/Subform Parity Checks (GlobalPortCombobox, ObsidianSelect,
      //     Incoterms 2020, 49.2 CBM/FEU, Pharma Slots, Modality-Gated Live Matcher)
      // =========================================================================
      const procurementSrc = fs.readFileSync(path.join(componentsDir, 'ProcurementSupplyChainConsole.tsx'), 'utf8');
      const obsidianSelectSrc = fs.readFileSync(path.join(componentsDir, 'ObsidianSelect.tsx'), 'utf8');
      const ngoSrc = fs.readFileSync(path.join(componentsDir, 'NgoHumanitarianConsole.tsx'), 'utf8');

      // Zero bg-white in ObsidianSelect and ProcurementSupplyChainConsole
      assert.ok(!obsidianSelectSrc.includes('bg-white'), 'ObsidianSelect must NOT contain bg-white');
      assert.ok(!procurementSrc.includes('bg-white'), 'ProcurementSupplyChainConsole must NOT contain bg-white');
      assert.ok(
        obsidianSelectSrc.includes('bg-slate-950') &&
          obsidianSelectSrc.includes('border-amber-500/30') &&
          obsidianSelectSrc.includes('hover:bg-amber-500/15'),
        'ObsidianSelect must enforce obsidian/amber hover & surface tokens'
      );

      // Zero legacy HubSearchCombobox in PR, Shipments, NGO, and Registration forms
      for (const [fname, fsrc] of [
        ['ProcurementSupplyChainConsole.tsx', procurementSrc],
        ['ShipperOperationsConsole.tsx', shipperSrc],
        ['NgoHumanitarianConsole.tsx', ngoSrc],
        ['RegistrationWizard.tsx', registerSrc],
      ]) {
        assert.ok(!fsrc.includes('<HubSearchCombobox'), `${fname} must use GlobalPortCombobox instead of legacy HubSearchCombobox`);
        assert.ok(fsrc.includes('<GlobalPortCombobox'), `${fname} must wire GlobalPortCombobox`);
      }

      // Procurement PR subform: Phase 12 Pricing Basis + Incoterms 2020 + Pharma Slots + Inline ManifestBuilder + Modality-Gated Live Matcher
      for (const token of [
        'ObsidianSelect',
        'PER_FEU_INDICATIVE',
        'CBM/FEU',
        'DPU',
        'war_risk_insurance_included',
        'stevedoring_shunting_included',
        'COA_COC_BATCH',
        'PORT_OUTTURN_TALLY',
        '<ManifestAndRateCardBuilder',
        "effectivePrModality !== 'ROAD'",
      ]) {
        assert.ok(procurementSrc.includes(token), `ProcurementSupplyChainConsole missing Phase 12 parity feature '${token}'`);
      }

      // All 8 core portal/wizard components consume resolveViewerPersona()
      for (const [fname, fsrc] of [
        ['TenantOperationsWorkspace.tsx', workspaceSrc],
        ['TendersPortalConsole.tsx', tendersSrc],
        ['ShipperOperationsConsole.tsx', shipperSrc],
        ['ProcurementSupplyChainConsole.tsx', procurementSrc],
        ['MultimodalUngmControlPanel.tsx', multimodalSrc],
        ['ManifestAndRateCardBuilder.tsx', builderSrc],
        ['PartyWorkspaceNav.tsx', navSrc],
        ['HoverHierarchySidebar.tsx', hoverSidebarSrc],
        ['RegistrationWizard.tsx', registerSrc],
      ]) {
        assert.ok(fsrc.includes('resolveViewerPersona'), `${fname} must consume resolveViewerPersona()`);
      }

      // =========================================================================
      // 11. Grouped Ready Rate-Card Templates (`نموذج جاهز`) & Multi-Mode Filter
      // =========================================================================
      assert.ok(
        builderSrc.includes('نموذج جاهز') &&
          builderSrc.includes('Ready Template') &&
          !builderSrc.includes('نموذج صلالة←صنعاء') &&
          !builderSrc.includes("Salalah→Sana'a Preset"),
        'ManifestAndRateCardBuilder must replace hardcoded Salalah preset with general Ready Template (نموذج جاهز) ObsidianSelect'
      );
      assert.ok(
        Object.keys(RATE_CARD_TEMPLATE_GROUP_LABELS).length === 6 &&
          PHASE12_RATE_CARD_TEMPLATES.length >= 6,
        'phase12Catalog must expose all 6 template groups (SEA, AIR, LAND, MULTIMODAL, COLD_CHAIN, CUSTOMS_WAREHOUSE)'
      );

      // FREIGHT_FORWARDER_3PL & PLATFORM_SUPER_ADMIN see ALL templates
      assert.equal(
        getRateCardTemplatesForTenant({ tenantType: 'FREIGHT_FORWARDER_3PL' }).length,
        PHASE12_RATE_CARD_TEMPLATES.length
      );
      assert.equal(
        getRateCardTemplatesForTenant({ tenantType: 'PLATFORM_SUPER_ADMIN' }).length,
        PHASE12_RATE_CARD_TEMPLATES.length
      );

      // SEA_CARRIER_LINE sees SEA templates and zero AIR/LAND-only templates
      const seaTpls = getRateCardTemplatesForTenant({ tenantType: 'SEA_CARRIER_LINE' });
      assert.ok(seaTpls.some((x) => x.group === 'SEA'));
      assert.ok(seaTpls.every((x) => x.group !== 'AIR' && x.group !== 'LAND'));

      // AIR_CARRIER_CARGO sees AIR templates and zero SEA/LAND-only templates
      const airTpls = getRateCardTemplatesForTenant({ tenantType: 'AIR_CARRIER_CARGO' });
      assert.ok(airTpls.some((x) => x.group === 'AIR'));
      assert.ok(airTpls.every((x) => x.group !== 'SEA' && x.group !== 'LAND'));

      // CARRIER_FLEET sees LAND templates and zero SEA/AIR/exemption templates
      const landTpls = getRateCardTemplatesForTenant({ tenantType: 'CARRIER_FLEET' });
      assert.ok(landTpls.some((x) => x.group === 'LAND'));
      assert.ok(landTpls.every((x) => x.group !== 'SEA' && x.group !== 'AIR' && !x.requiresExemptionCapability));

      // SHIPPER_COMMERCIAL sees zero EXEMPTION_FEE lines inside any returned template
      const commTpls = getRateCardTemplatesForTenant({ tenantType: 'SHIPPER_COMMERCIAL' });
      assert.ok(commTpls.every((x) => !x.requiresExemptionCapability));
      for (const tpl of commTpls) {
        assert.ok(tpl.pricingLines.every((pl) => pl.category !== 'EXEMPTION_FEE' && pl.category !== 'AUTHORITY_FEE'));
      }

      // UN_NGO_HUMANITARIAN sees MULTIMODAL_HUMANITARIAN_RELIEF with Humanitarian Volume Discount & 0% fee math
      const ngoTpls = getRateCardTemplatesForTenant({ tenantType: 'UN_NGO_HUMANITARIAN', isUnNgoZeroFee: true });
      const reliefTpl = ngoTpls.find((x) => x.id === 'MULTIMODAL_HUMANITARIAN_RELIEF');
      assert.ok(reliefTpl, 'UN_NGO_HUMANITARIAN must see MULTIMODAL_HUMANITARIAN_RELIEF template');
      const reliefSummary = calculateManifestAndRateCardSummary({
        equipmentUnits: [{ equipment_code: '40RF', group: 'SEA_CONTAINER', quantity: 2 }],
        cargoLines: [
          {
            line_no: 1,
            material_sku: 'S0000240',
            material_description: 'RUTF',
            uom: 'CARTON',
            qty: 1200,
            pallets: 20,
            cartons: 1200,
            cbm: 98.4,
            gross_weight_kg: 18200,
            value_usd_cents: 5400000,
          },
        ],
        pricingLines: [...reliefTpl.pricingLines],
        isUnNgoZeroFee: true,
      });
      assert.equal(reliefSummary.platform_fee_bps, 0);
      assert.equal(reliefSummary.indicative_feus_from_cbm, 2);
      assert.equal(reliefSummary.escrow_1010_segregated, true);

      // =========================================================================
      // 12. Zero Internal "(المرحلة 12)" UI Labels & Universal OTHER / أخرى Fallback
      // =========================================================================
      for (const [fname, fsrc] of [
        ['ProcurementSupplyChainConsole.tsx', procurementSrc],
        ['ShipperOperationsConsole.tsx', shipperSrc],
        ['TenantOperationsWorkspace.tsx', workspaceSrc],
        ['TendersPortalConsole.tsx', tendersSrc],
        ['MultimodalUngmControlPanel.tsx', multimodalSrc],
        ['ManifestAndRateCardBuilder.tsx', builderSrc],
        ['ObsidianSelect.tsx', obsidianSelectSrc],
        ['GlobalPortCombobox.tsx', portBoxSrc],
      ]) {
        assert.ok(!fsrc.includes('المرحلة 12'), `${fname} must NOT contain internal Arabic '(المرحلة 12)' UI jargon`);
        assert.ok(!fsrc.includes('Phase 12 Pricing'), `${fname} must NOT contain internal 'Phase 12 Pricing' UI jargon`);
      }

      assert.ok(
        obsidianSelectSrc.includes("OBSIDIAN_OTHER_VALUE = 'OTHER'") &&
          obsidianSelectSrc.includes('allowOther') &&
          obsidianSelectSrc.includes('أخرى'),
        'ObsidianSelect must provide universal OTHER / أخرى option with custom text input'
      );
      assert.ok(
        portBoxSrc.includes('allowCustomFallback') &&
          portBoxSrc.includes('أخرى') &&
          portBoxSrc.includes('CUSTOM-'),
        'GlobalPortCombobox must provide OTHER / أخرى custom port/checkpoint fallback'
      );
      for (const [fname, fsrc] of [
        ['ProcurementSupplyChainConsole.tsx', procurementSrc],
        ['ManifestAndRateCardBuilder.tsx', builderSrc],
        ['TendersPortalConsole.tsx', tendersSrc],
        ['ShipperOperationsConsole.tsx', shipperSrc],
      ]) {
        assert.ok(fsrc.includes('allowOther'), `${fname} must enable allowOther custom escape hatch on form dropdowns`);
      }
      assert.ok(procurementSrc.includes('other_detail'), 'ProcurementSupplyChainConsole must persist other_detail custom values');

      // =========================================================================
      // 13. Per-Tenant-Type + Per-User (tenantType + viewerPersona + userRole)
      //     Vault/Modal Isolation & Maker-Checker / Viewer Role Gating
      // =========================================================================
      // 13a. Non-fleet / non-bidder tenants MUST NEVER see Fleet Pro modal, 0/1 quota meter, or carrier 3.50%/2.50% upsells
      for (const nonFleetType of [
        'UN_NGO_HUMANITARIAN',
        'SHIPPER_COMMERCIAL',
        'SEA_CARRIER_LINE',
        'AIR_CARRIER_CARGO',
        'CUSTOMS_BROKER',
        'WAREHOUSE_OPERATOR',
      ] as const) {
        const adminCaps = resolveWorkspaceActionCapabilities(nonFleetType, 'TENANT_ADMIN');
        assert.equal(adminCaps.canSeeFleetUpgradeModal, false, `${nonFleetType} must never see Fleet Pro upgrade modal`);
        assert.equal(adminCaps.canSeeFleetQuotaMeters, false, `${nonFleetType} must never see 0/1 truck quota meters`);
        assert.equal(adminCaps.canSeeCarrierCommissionUpsells, false, `${nonFleetType} must never see carrier 3.50%/2.50% commission upsells`);
        assert.equal(adminCaps.canMutateFleet, false, `${nonFleetType} must never mutate commercial trucks`);
        assert.equal(adminCaps.canUseFuelAdvancePayouts, false, `${nonFleetType} must never see carrier fuel-advance/QuickPay payout options`);
      }

      // Carrier fleet admin CAN see Fleet Pro upgrade modal & fleet quota meters, but Carrier VIEWER cannot
      const carrierAdminCaps = resolveWorkspaceActionCapabilities('CARRIER_FLEET', 'CARRIER_ADMIN');
      assert.equal(carrierAdminCaps.canSeeFleetUpgradeModal, true);
      assert.equal(carrierAdminCaps.canSeeFleetQuotaMeters, true);
      assert.equal(carrierAdminCaps.canMutateFleet, true);
      assert.equal(carrierAdminCaps.canPublishTenders, false);

      const carrierViewerCaps = resolveWorkspaceActionCapabilities('CARRIER_FLEET', 'VIEWER');
      assert.equal(carrierViewerCaps.isReadOnlyViewer, true);
      assert.equal(carrierViewerCaps.canSeeFleetUpgradeModal, false);
      assert.equal(carrierViewerCaps.canMutateFleet, false);
      assert.equal(carrierViewerCaps.canBidOnTenders, false);
      assert.equal(carrierViewerCaps.canUseOtherCustomEntry, false);

      // 13b. Maker vs Checker vs Admin vs Viewer segregation on UN_NGO_HUMANITARIAN
      assert.equal(resolveUserRoleClass('VIEWER'), 'VIEWER');
      assert.equal(resolveUserRoleClass('AUDITOR'), 'VIEWER');
      assert.equal(resolveUserRoleClass('NGO_LOGISTICS_OFFICER'), 'MAKER');
      assert.equal(resolveUserRoleClass('FINANCE_CONTROLLER'), 'CHECKER');
      assert.equal(resolveUserRoleClass('NGO_ADMIN'), 'ADMIN');
      assert.equal(resolveUserRoleClass('SUPER_ADMIN'), 'SUPER_ADMIN');

      const ngoViewer = resolveWorkspaceActionCapabilities('UN_NGO_HUMANITARIAN', 'VIEWER');
      assert.equal(ngoViewer.isReadOnlyViewer, true);
      assert.equal(ngoViewer.canPublishTenders, false);
      assert.equal(ngoViewer.canApproveOrAward, false);
      assert.equal(ngoViewer.canCreateProcurementPr, false);
      assert.equal(ngoViewer.canApproveProcurementPr, false);
      assert.equal(ngoViewer.canSubmitOperationsForms, false);
      assert.equal(ngoViewer.canDispatchTreasuryPayouts, false);
      assert.equal(ngoViewer.canManageUsers, false);
      assert.equal(ngoViewer.canManageBranding, false);
      assert.equal(ngoViewer.canManageKyb, false);
      assert.equal(ngoViewer.canUseOtherCustomEntry, false);
      assert.equal(ngoViewer.canSeeFleetUpgradeModal, false);

      const ngoMaker = resolveWorkspaceActionCapabilities('UN_NGO_HUMANITARIAN', 'NGO_LOGISTICS_OFFICER');
      assert.equal(ngoMaker.roleClass, 'MAKER');
      assert.equal(ngoMaker.canPublishTenders, true);
      assert.equal(ngoMaker.canCreateProcurementPr, true);
      assert.equal(ngoMaker.canApproveOrAward, false, 'MAKER must not unilaterally award tenders');
      assert.equal(ngoMaker.canApproveProcurementPr, false, 'MAKER must not unilaterally approve PRs');
      assert.equal(ngoMaker.canDispatchTreasuryPayouts, false, 'MAKER must not directly execute payouts');
      assert.equal(ngoMaker.canUseOtherCustomEntry, true);

      const ngoChecker = resolveWorkspaceActionCapabilities('UN_NGO_HUMANITARIAN', 'FINANCE_CONTROLLER');
      assert.equal(ngoChecker.roleClass, 'CHECKER');
      assert.equal(ngoChecker.canPublishTenders, false, 'CHECKER must not draft/publish new tenders');
      assert.equal(ngoChecker.canCreateProcurementPr, false, 'CHECKER must not draft new PRs');
      assert.equal(ngoChecker.canApproveOrAward, true, 'CHECKER can approve & award');
      assert.equal(ngoChecker.canApproveProcurementPr, true, 'CHECKER can approve PRs');
      assert.equal(ngoChecker.canDispatchTreasuryPayouts, true, 'CHECKER can authorize payouts');
      assert.equal(ngoChecker.canSeeFleetUpgradeModal, false);

      // NGO role options must exclude DRIVER / CARRIER_ADMIN and include Maker/Checker/Viewer roles
      const ngoRoleOpts = getTenantRoleOptionsForType('UN_NGO_HUMANITARIAN');
      assert.ok(ngoRoleOpts.some((o) => o.value === 'NGO_ADMIN'));
      assert.ok(ngoRoleOpts.some((o) => o.value === 'NGO_LOGISTICS_OFFICER'));
      assert.ok(ngoRoleOpts.some((o) => o.value === 'FINANCE_CONTROLLER'));
      assert.ok(ngoRoleOpts.some((o) => o.value === 'VIEWER'));
      assert.ok(!ngoRoleOpts.some((o) => o.value === 'DRIVER' || o.value === 'CARRIER_ADMIN'));

      // 13c. Static UI guards on FleetUpgradeGateModal, TenantOperationsWorkspace Vault, GatewayPayoutModal, PaymentLifecycleModal
      const fleetModalSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/FleetUpgradeGateModal.tsx'),
        'utf-8'
      );
      const payoutModalSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/GatewayPayoutModal.tsx'),
        'utf-8'
      );
      const paymentModalSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/PaymentLifecycleModal.tsx'),
        'utf-8'
      );
      const treasuryDrawerSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TreasuryVaultAndGatewayDrawer.tsx'),
        'utf-8'
      );
      assert.ok(
        fleetModalSrc.includes('resolveWorkspaceActionCapabilities') &&
          fleetModalSrc.includes('actionAccess.canSeeFleetUpgradeModal'),
        'FleetUpgradeGateModal must self-guard against non-fleet/non-bidder/non-admin callers'
      );
      assert.ok(
        workspaceSrc.includes('userAccess.canSeeFleetQuotaMeters') &&
          workspaceSrc.includes('userAccess.canSeeFleetUpgradeModal') &&
          workspaceSrc.includes('Humanitarian 0% Fee & 1010 Escrow Policy'),
        'TenantOperationsWorkspace Vault must render 0% Humanitarian Escrow Policy instead of Fleet Pro billing gate for NGOs'
      );
      assert.ok(
        payoutModalSrc.includes('userAccess.canUseFuelAdvancePayouts') &&
          payoutModalSrc.includes('userAccess.canDispatchTreasuryPayouts'),
        'GatewayPayoutModal must hide carrier Fuel Advance/QuickPay for non-fleet tenants and require Checker/Admin'
      );
      assert.ok(
        paymentModalSrc.includes('userAccess.canDispatchTreasuryPayouts') &&
          treasuryDrawerSrc.includes('userAccess.canDispatchTreasuryPayouts'),
        'PaymentLifecycleModal & TreasuryVaultAndGatewayDrawer must enforce Maker-Checker/Viewer guards'
      );
      for (const [fname, fsrc] of [
        ['FleetUpgradeGateModal.tsx', fleetModalSrc],
        ['GatewayPayoutModal.tsx', payoutModalSrc],
        ['PaymentLifecycleModal.tsx', paymentModalSrc],
        ['TreasuryVaultAndGatewayDrawer.tsx', treasuryDrawerSrc],
      ]) {
        assert.ok(!fsrc.includes('bg-white'), `${fname} must preserve obsidian/amber surface (zero bg-white)`);
      }

      // 13d. End-to-End API Role & Non-Fleet Guard Checks (403, NEVER 402 Fleet Pro for NGO)
      const ngoViewerUser = {
        ...ngoUser,
        id: 'usr-phase12-ngo-viewer',
        email: 'viewer@unicef-phase12.test',
        role: 'VIEWER',
      } as unknown as (typeof store.users)[number];
      const ngoMakerUser = {
        ...ngoUser,
        id: 'usr-phase12-ngo-maker',
        email: 'maker@unicef-phase12.test',
        role: 'NGO_LOGISTICS_OFFICER',
      } as unknown as (typeof store.users)[number];
      store.users.push(ngoViewerUser, ngoMakerUser);
      try {
        const viewerTok = createSignedSessionToken(ngoViewerUser);
        const makerTok = createSignedSessionToken(ngoMakerUser);

        // VIEWER cannot create a tender -> 403
        const resViewerTender = await handleTendersPost(
          new NextRequest('https://unicef.trucker-ye.online/api/v2/tenders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${viewerTok}`,
            },
            body: JSON.stringify({
              title: 'Viewer Unauthorized Tender',
              issuer_type: 'UN_NGO',
              sector: 'FSAC',
              origin: 'Aden',
              destination: "Sana'a",
              estimated_budget_usd: 15000,
            }),
          }),
          ['tenders'],
          {
            title: 'Viewer Unauthorized Tender',
            issuer_type: 'UN_NGO',
            sector: 'FSAC',
            origin: 'Aden',
            destination: "Sana'a",
            estimated_budget_usd: 15000,
          }
        );
        assert.equal(resViewerTender.status, 403, 'VIEWER must receive 403 when attempting to create a tender');

        // VIEWER cannot create a procurement PR -> 403
        const resViewerPr = await handleProcurementPost(
          new NextRequest('https://unicef.trucker-ye.online/api/v2/procurement/requisitions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${viewerTok}`,
            },
            body: JSON.stringify({
              title: 'Viewer Unauthorized PR',
              origin: 'Salalah',
              destination: 'Aden',
            }),
          }),
          ['procurement', 'requisitions'],
          { title: 'Viewer Unauthorized PR', origin: 'Salalah', destination: 'Aden' }
        );
        assert.equal(resViewerPr.status, 403, 'VIEWER must receive 403 when attempting to create a PR');

        // MAKER can create a PR (201), but CANNOT approve it (403 Maker-Checker SoD)
        const resMakerPr = await handleProcurementPost(
          new NextRequest('https://unicef.trucker-ye.online/api/v2/procurement/requisitions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${makerTok}`,
            },
            body: JSON.stringify({
              title: 'Maker Relief PR',
              category: 'HUMANITARIAN_RELIEF',
              origin: 'Salalah',
              destination: 'Aden',
            }),
          }),
          ['procurement', 'requisitions'],
          {
            title: 'Maker Relief PR',
            category: 'HUMANITARIAN_RELIEF',
            origin: 'Salalah',
            destination: 'Aden',
          }
        );
        assert.equal(resMakerPr.status, 201, 'MAKER must be able to draft/submit a PR');
        const createdPrJson = (await resMakerPr.json()) as { requisition: { id: string } };
        const resMakerApprove = await handleProcurementPost(
          new NextRequest(
            `https://unicef.trucker-ye.online/api/v2/procurement/requisitions/${createdPrJson.requisition.id}/approve`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${makerTok}`,
              },
              body: JSON.stringify({ approval_stage: 'APPROVED' }),
            }
          ),
          ['procurement', 'requisitions', createdPrJson.requisition.id, 'approve'],
          { approval_stage: 'APPROVED' }
        );
        assert.equal(resMakerApprove.status, 403, 'MAKER must receive 403 when attempting to self-approve a PR');
        store.procurementRequisitions = store.procurementRequisitions.filter(
          (r) => r.id !== createdPrJson.requisition.id
        );

        // UN_NGO_HUMANITARIAN attempting truck registration must be blocked with HTTP 403 BEFORE 402 Fleet Pro quota check
        const apiV2RouteSrc = fs.readFileSync(
          path.resolve(__dirname, '../../app/api/v2/[...path]/route.ts'),
          'utf-8'
        );
        assert.ok(
          apiV2RouteSrc.includes('TENANT_TYPE_OR_ROLE_FLEET_FORBIDDEN') &&
            apiV2RouteSrc.includes('if (!fleetAccess.canMutateFleet)'),
          'API v2 route must guard fleet truck registration with 403 TENANT_TYPE_OR_ROLE_FLEET_FORBIDDEN'
        );
        const idx403Guard = apiV2RouteSrc.indexOf('TENANT_TYPE_OR_ROLE_FLEET_FORBIDDEN');
        const idx402Quota = apiV2RouteSrc.indexOf('FREE_PLAN_TRUCK_LIMIT_REACHED');
        assert.ok(
          idx403Guard > 0 && idx402Quota > idx403Guard,
          'Non-fleet 403 guard must execute before 402 FREE_PLAN_TRUCK_LIMIT_REACHED check in API v2 route'
        );
      } finally {
        store.users = store.users.filter((u) => u.id !== ngoViewerUser.id && u.id !== ngoMakerUser.id);
      }



      // =========================================================================
      // 14. Dynamic Quantity Slots & Extensible Unit Catalog (+ OTHER / أخرى)
      // =========================================================================
      const requiredUnitCodes = [
        '20FT_GP', '40FT_HC', '40FT_REEFER', 'FEU', 'TEU', 'ISO_TANK',
        'FLATBED', 'REEFER_TRUCK', 'CURTAINSIDER', 'LOWBED', 'BOX_TRUCK', 'TANKER',
        'ULD', 'AWB_KG',
        'CBM', 'MT', 'KG', 'PALLETS', 'CARTONS', 'CHARTER_LOT',
        'OTHER',
      ];
      for (const code of requiredUnitCodes) {
        assert.ok(
          PHASE12_QUANTITY_UNIT_CATALOG.some((u) => u.code === code),
          `PHASE12_QUANTITY_UNIT_CATALOG must include unit code ${code}`
        );
      }

      // Tenant-type & modality unit filtering (3PL & Super Admin get full access; OTHER always present)
      const seaUnits = getQuantityUnitsForTenant({ tenantType: 'SEA_CARRIER_LINE' }).map((u) => u.code);
      assert.ok(seaUnits.includes('FEU') && seaUnits.includes('40FT_REEFER') && seaUnits.includes('CBM') && seaUnits.includes('OTHER'));
      assert.ok(!seaUnits.includes('FLATBED') && !seaUnits.includes('ULD'));

      const airUnits = getQuantityUnitsForTenant({ tenantType: 'AIR_CARRIER_CARGO' }).map((u) => u.code);
      assert.ok(airUnits.includes('ULD') && airUnits.includes('AWB_KG') && airUnits.includes('CBM') && airUnits.includes('OTHER'));
      assert.ok(!airUnits.includes('FEU') && !airUnits.includes('FLATBED'));

      const fleetUnits = getQuantityUnitsForTenant({ tenantType: 'CARRIER_FLEET' }).map((u) => u.code);
      assert.ok(fleetUnits.includes('FLATBED') && fleetUnits.includes('REEFER_TRUCK') && fleetUnits.includes('OTHER'));
      assert.ok(!fleetUnits.includes('FEU') && !fleetUnits.includes('ULD'));

      const full3plUnits = getQuantityUnitsForTenant({ tenantType: 'FREIGHT_FORWARDER_3PL' }).map((u) => u.code);
      assert.equal(full3plUnits.length, PHASE12_QUANTITY_UNIT_CATALOG.length, '3PL must have full unit catalog access');
      const fullAdminUnits = getQuantityUnitsForTenant({ tenantType: 'PLATFORM_SUPER_ADMIN' }).map((u) => u.code);
      assert.equal(fullAdminUnits.length, PHASE12_QUANTITY_UNIT_CATALOG.length, 'Super Admin must have full unit catalog access');

      // 49.2 CBM/FEU locked conversion & OTHER custom unit label derivation
      const derivedContainerSlots = deriveLegacyMetricsFromQuantitySlots([
        { unit_code: '40FT_REEFER', quantity: 2 },
        { unit_code: 'MT', quantity: 36.5 },
        { unit_code: 'OTHER', custom_unit_label: 'Vaccine Cold Box', quantity: 14 },
      ]);
      assert.equal(derivedContainerSlots.feu_equivalent, 2);
      assert.equal(derivedContainerSlots.volume_cbm, 98.4);
      assert.equal(derivedContainerSlots.volume_m3, 98.4);
      assert.equal(derivedContainerSlots.weight_mt, 36.5);
      assert.ok(derivedContainerSlots.summary_en.includes('14 Vaccine Cold Box'));

      const derivedCbmOnly = deriveLegacyMetricsFromQuantitySlots([{ unit_code: 'CBM', quantity: 98.4 }]);
      assert.equal(derivedCbmOnly.feu_equivalent, 2, '98.4 CBM must convert to 2.00 FEU at 49.2 CBM/FEU');

      const ngoDefaults = getDefaultQuantitySlotsForTenant('UN_NGO_HUMANITARIAN');
      assert.ok(ngoDefaults.some((s) => s.unit_code === 'FEU') && ngoDefaults.some((s) => s.unit_code === 'CBM'));

      // API persistence: POST /v2/procurement/requisitions persists quantity_slots & derives legacy volume_cbm
      const resQtyPr = await handleProcurementPost(
        new NextRequest('https://unicef.trucker-ye.online/api/v2/procurement/requisitions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ngoToken}`,
          },
          body: JSON.stringify({
            title: 'Dynamic Unit Slots Charter PR',
            category: 'HUMANITARIAN_RELIEF',
            origin: 'Port of Salalah',
            destination: 'Port of Aden',
            quantity_slots: [
              { unit_code: '40FT_REEFER', quantity: 2 },
              { unit_code: 'MT', quantity: 40 },
              { unit_code: 'OTHER', custom_unit_label: 'Cold Box', quantity: 12 },
            ],
          }),
        }),
        ['procurement', 'requisitions'],
        {
          title: 'Dynamic Unit Slots Charter PR',
          category: 'HUMANITARIAN_RELIEF',
          origin: 'Port of Salalah',
          destination: 'Port of Aden',
          quantity_slots: [
            { unit_code: '40FT_REEFER', quantity: 2 },
            { unit_code: 'MT', quantity: 40 },
            { unit_code: 'OTHER', custom_unit_label: 'Cold Box', quantity: 12 },
          ],
        }
      );
      assert.equal(resQtyPr.status, 201);
      const qtyPrJson = (await resQtyPr.json()) as {
        requisition: { id: string; volume_cbm: number; weight_mt: number; quantity_slots?: Array<{ unit_code: string; custom_unit_label?: string; quantity: number }> };
      };
      assert.equal(qtyPrJson.requisition.volume_cbm, 98.4);
      assert.equal(qtyPrJson.requisition.weight_mt, 40);
      assert.equal(qtyPrJson.requisition.quantity_slots?.length, 3);
      assert.equal(qtyPrJson.requisition.quantity_slots?.[2]?.custom_unit_label, 'Cold Box');
      store.procurementRequisitions = store.procurementRequisitions.filter((r) => r.id !== qtyPrJson.requisition.id);

      // Static UI assertions for DynamicQuantitySlotsField & cross-form adoption (zero bg-white, zero fixed 3-box grid)
      const dynSlotsSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/DynamicQuantitySlotsField.tsx'),
        'utf-8'
      );
      const ngoConsoleSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/NgoHumanitarianConsole.tsx'),
        'utf-8'
      );
      assert.ok(!dynSlotsSrc.includes('bg-white'), 'DynamicQuantitySlotsField must preserve obsidian/amber surface');
      assert.ok(
        dynSlotsSrc.includes('ObsidianSelect') &&
          dynSlotsSrc.includes('custom_unit_label') &&
          dynSlotsSrc.includes('49.2') || dynSlotsSrc.includes('cbmPerFeuRatio'),
        'DynamicQuantitySlotsField must use ObsidianSelect, custom_unit_label, and CBM/FEU ratio'
      );
      assert.ok(
        !procurementSrc.includes("t('Pallets', 'طبليات')") &&
          !procurementSrc.includes("t('Weight (MT)', 'الوزن (طن)')") &&
          !procurementSrc.includes("t('Volume (CBM)', 'الحجم (م³)')"),
        'ProcurementSupplyChainConsole must replace fixed 3-box Pallets/Weight/Volume inputs with DynamicQuantitySlotsField'
      );
      for (const [fname, fsrc] of [
        ['ProcurementSupplyChainConsole.tsx', procurementSrc],
        ['ShipperOperationsConsole.tsx', shipperSrc],
        ['NgoHumanitarianConsole.tsx', ngoConsoleSrc],
        ['TendersPortalConsole.tsx', tendersSrc],
        ['MultimodalUngmControlPanel.tsx', multimodalSrc],
      ]) {
        assert.ok(
          fsrc.includes('DynamicQuantitySlotsField'),
          `${fname} must render DynamicQuantitySlotsField`
        );
      }

      // =========================================================================
      // 15. Tenant- & Persona-Aware Login, Auth & Cross-Form Placeholders
      // =========================================================================
      const ngoLoginAr = resolveFieldPlaceholders('UN_NGO_HUMANITARIAN', 'ISSUER_NGO', true, 'unicef');
      assert.equal(ngoLoginAr.email, 'logistics@unicef.org');
      assert.equal(ngoLoginAr.authIdentifier, 'logistics@unicef.org');
      assert.equal(ngoLoginAr.showDualLoginTabs, false, 'UN_NGO_HUMANITARIAN login must hide dual Shipper vs Carrier tabs');
      assert.equal(ngoLoginAr.trackingPrefix, 'COTO-');
      assert.ok(!ngoLoginAr.loginScopeLabel.includes('شاحن / تاجر'));
      assert.ok(!ngoLoginAr.trackingHelperText.includes('لوحة الشاحنة'));

      const ngoDefaultEn = resolveFieldPlaceholders('UN_NGO_HUMANITARIAN', 'ISSUER_NGO', false);
      assert.equal(ngoDefaultEn.email, 'logistics@agency.org');

      const shipperLoginEn = resolveFieldPlaceholders('SHIPPER_COMMERCIAL', 'ISSUER_COMMERCIAL', false);
      assert.equal(shipperLoginEn.email, 'supply@enterprise.com');
      assert.equal(shipperLoginEn.showDualLoginTabs, false, 'SHIPPER_COMMERCIAL login must hide dual Shipper vs Carrier tabs');
      assert.equal(shipperLoginEn.trackingPrefix, 'TRK-COMM-');
      assert.ok(!shipperLoginEn.email.includes('name@company.ye'));

      for (const tt of CANONICAL_TENANT_TYPES) {
        const phEn = resolveFieldPlaceholders(tt, undefined, false);
        const phAr = resolveFieldPlaceholders(tt, undefined, true);
        assert.ok(phEn.email.includes('@') && !phEn.email.includes('name@company.ye'), `${tt} must not use hardcoded name@company.ye`);
        assert.ok(phEn.trackingPrefix.length >= 3 && phEn.trackingRef.length >= 6, `${tt} must define role-specific tracking prefix/ref`);
        assert.ok(phAr.loginScopeLabel.length > 0 && phEn.kybDocNumber.length > 0);
        if (tt === 'FREIGHT_FORWARDER_3PL' || tt === 'PLATFORM_SUPER_ADMIN') {
          assert.equal(phEn.showDualLoginTabs, true, `${tt} may show dual role tabs`);
        } else {
          assert.equal(phEn.showDualLoginTabs, false, `Single-type tenant ${tt} must not show dual Shipper/Carrier tabs`);
        }
      }

      const loginViewSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/PortalLoginView.tsx'),
        'utf-8'
      );
      const forgotViewSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/ForgotPasswordFlow.tsx'),
        'utf-8'
      );
      const regWizardSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/RegistrationWizard.tsx'),
        'utf-8'
      );
      const kybPanelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TenantKybVerificationPanel.tsx'),
        'utf-8'
      );
      assert.ok(!loginViewSrc.includes('name@company.ye'), 'PortalLoginView must not hardcode name@company.ye');
      assert.ok(loginViewSrc.includes('resolveFieldPlaceholders') && loginViewSrc.includes('showDualRoleTabs'));
      for (const [fname, fsrc] of [
        ['PortalLoginView.tsx', loginViewSrc],
        ['ForgotPasswordFlow.tsx', forgotViewSrc],
        ['RegistrationWizard.tsx', regWizardSrc],
        ['TenantKybVerificationPanel.tsx', kybPanelSrc],
        ['ProcurementSupplyChainConsole.tsx', procurementSrc],
        ['TendersPortalConsole.tsx', tendersSrc],
        ['ManifestAndRateCardBuilder.tsx', builderSrc],
        ['TenantOperationsWorkspace.tsx', workspaceSrc],
      ]) {
        assert.ok(fsrc.includes('resolveFieldPlaceholders'), `${fname} must use centralized resolveFieldPlaceholders helper`);
        assert.ok(!fsrc.includes('bg-white'), `${fname} must preserve obsidian/amber surface (zero bg-white)`);
      }

      // =========================================================================
      // 16. Public Air/Sea/Land/Multimodal Calculator & Full HubSearchCombobox Sweep
      // =========================================================================
      const estimatorSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/CorridorRateEstimator.tsx'),
        'utf-8'
      );
      const platformHomeSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/PlatformHomeView.tsx'),
        'utf-8'
      );
      const shipperAdminSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/ShipperAdminConsole.tsx'),
        'utf-8'
      );
      const marketBoardSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/MarketplaceBoard.tsx'),
        'utf-8'
      );
      const carrierConsoleSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/CarrierOperationsConsole.tsx'),
        'utf-8'
      );
      const searchPageSrc = fs.readFileSync(
        path.resolve(__dirname, '../../app/search/page.tsx'),
        'utf-8'
      );

      for (const marker of [
        'بري / شاحنات',
        'بحري / حاويات وتأجير',
        'جوي / شحن وULD',
        'متعدد الوسائط',
        'GlobalPortCombobox',
        'DynamicQuantitySlotsField',
        'ObsidianSelect',
        'Incoterms',
        '49.2',
        '1010',
        'showFleetProUpsell',
      ]) {
        assert.ok(estimatorSrc.includes(marker), `CorridorRateEstimator must include ${marker}`);
      }
      assert.ok(!estimatorSrc.includes('<select'), 'CorridorRateEstimator must use ObsidianSelect instead of native <select>');
      assert.ok(!estimatorSrc.includes('bg-white'), 'CorridorRateEstimator must have zero bg-white');
      assert.ok(!estimatorSrc.includes('110 محور'), 'CorridorRateEstimator must replace legacy 110 محور copy');
      assert.ok(!platformHomeSrc.includes('bg-white'), 'PlatformHomeView must have zero bg-white');
      assert.ok(!platformHomeSrc.includes('110 محوراً'), 'PlatformHomeView must replace legacy 110 محوراً copy');

      for (const [fname, fsrc] of [
        ['CorridorRateEstimator.tsx', estimatorSrc],
        ['ShipperAdminConsole.tsx', shipperAdminSrc],
        ['MarketplaceBoard.tsx', marketBoardSrc],
        ['CarrierOperationsConsole.tsx', carrierConsoleSrc],
        ['app/search/page.tsx', searchPageSrc],
      ]) {
        assert.ok(!fsrc.includes('<HubSearchCombobox'), `${fname} must use GlobalPortCombobox instead of legacy HubSearchCombobox`);
      }

      // =========================================================================
      // 17. Production Scrub Regression Checks (Zero Hardcoded Demo Orgs / Refs)
      // =========================================================================
      const scrubLoginViewSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/PortalLoginView.tsx'),
        'utf-8'
      );
      const forTruckersSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/ForTruckersLanding.tsx'),
        'utf-8'
      );
      const liveOpSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/LiveOperationControlView.tsx'),
        'utf-8'
      );
      const mockStoreSrc = fs.readFileSync(
        path.resolve(__dirname, '../mockStore.ts'),
        'utf-8'
      );
      for (const [fname, fsrc] of [
        ['PortalLoginView.tsx', scrubLoginViewSrc],
        ['ForTruckersLanding.tsx', forTruckersSrc],
        ['LiveOperationControlView.tsx', liveOpSrc],
        ['ShipperAdminConsole.tsx', shipperAdminSrc],
      ]) {
        for (const banned of [
          'al-saeed-overland',
          'yemen-grain-traders',
          'hadramout-exports',
          'TRK-YE-2026-1001',
          'TRK-GCC-2026-1002',
        ]) {
          assert.ok(!fsrc.includes(banned), `${fname} must not contain demo token "${banned}"`);
        }
      }
      assert.ok(
        !scrubLoginViewSrc.includes('bg-white') && !/UNGM|UNMG/i.test(scrubLoginViewSrc),
        'PortalLoginView must preserve obsidian/amber (zero bg-white) and zero UNGM/UNMG'
      );
      assert.ok(
        mockStoreSrc.includes("if (process.env.NODE_ENV === 'production') {\n    return false;\n  }"),
        'mockStore.isDemoMockDataEnabled() must default to false in production'
      );

      // =========================================================================
      // 18. Responsive Layout, Per-Tenant Billing/Finance Matrix & 403 Guards
      // =========================================================================
      assert.equal(
        Object.keys(TENANT_BILLING_FINANCE_MATRIX).length,
        10,
        'TENANT_BILLING_FINANCE_MATRIX must cover all 10 canonical tenant types'
      );
      for (const tt of CANONICAL_TENANT_TYPES) {
        const bf = TENANT_BILLING_FINANCE_MATRIX[tt];
        assert.equal(bf.escrowTrustGlAccount, '1010', `${tt} must segregate escrow in GL 1010`);
        assert.equal(bf.operatingCashGlAccount, '1000', `${tt} must keep operating cash in GL 1000`);
        assert.equal(bf.strictEscrowSegregation, true);
        assert.ok(bf.allowedSubscriptionCategories.length >= 1, `${tt} must define allowed billing categories`);
        assert.ok(bf.allowedAccountingActions.length >= 2, `${tt} must define allowed accounting actions`);
      }

      // UN_NGO_HUMANITARIAN strict 0% humanitarian fee lock & zero Fleet Pro paywall
      const ngoBilling = resolveTenantBillingFinanceProfile('UN_NGO_HUMANITARIAN', 'NGO_ADMIN', 'NGO');
      assert.equal(ngoBilling.platformFeeBps, 0);
      assert.equal(ngoBilling.humanitarianZeroFeeLocked, true);
      assert.equal(ngoBilling.showsFleetProPaywall, false);
      assert.equal(isSubscriptionCategoryAllowedForTenant('CARRIER_FLEET', 'UN_NGO_HUMANITARIAN'), false);
      assert.equal(isSubscriptionCategoryAllowedForTenant('NGO_HUMANITARIAN', 'UN_NGO_HUMANITARIAN'), true);
      assert.equal(isAccountingActionAllowedForTenant('FUEL_ADVANCE', 'UN_NGO_HUMANITARIAN'), false);
      assert.equal(isAccountingActionAllowedForTenant('QUICKPAY_PAYOUT', 'UN_NGO_HUMANITARIAN'), false);
      assert.equal(isAccountingActionAllowedForTenant('ESCROW_HOLD', 'UN_NGO_HUMANITARIAN'), true);

      // Role-class gating: VIEWER cannot manage billing or post accounting/payments
      const ngoViewerBilling = resolveTenantBillingFinanceProfile('UN_NGO_HUMANITARIAN', 'VIEWER', 'VIEWER');
      assert.equal(ngoViewerBilling.roleClass, 'VIEWER');
      assert.equal(ngoViewerBilling.canManageBillingSubscription, false);
      assert.equal(ngoViewerBilling.canPostAccountingActions, false);
      assert.equal(ngoViewerBilling.canRecordOrRefundPayments, false);

      // Live API 403 checks: NGO attempting Fleet Pro checkout -> 403 BILLING_TIER_TENANT_MISMATCH
      const resNgoFleetSub = await handlePlatformJsonPost(
        new NextRequest('https://unicef.trucker-ye.online/api/v2/platform/subscription/checkout', {
          method: 'POST',
          headers: { authorization: `Bearer ${ngoToken}` },
        }),
        ['platform', 'subscription', 'checkout'],
        { tierId: 'tier-carrier-pro', billingCycle: 'MONTHLY' }
      );
      assert.strictEqual(resNgoFleetSub.status, 403, 'UN_NGO_HUMANITARIAN must get 403 on CARRIER_FLEET subscription checkout');

      // Live API 403 checks: NGO attempting carrier FUEL_ADVANCE accounting action -> 403
      const resNgoFuel = await handleAccountingPost(
        new NextRequest('https://unicef.trucker-ye.online/api/v2/accounting/actions', {
          method: 'POST',
          headers: { authorization: `Bearer ${ngoToken}` },
        }),
        ['accounting', 'actions'],
        { action_type: 'FUEL_ADVANCE', shipment_ref: 'TRK-NGO-1', gross_amount_cents: 100000 }
      );
      assert.strictEqual(resNgoFuel.status, 403, 'UN_NGO_HUMANITARIAN must get 403 on FUEL_ADVANCE accounting action');

      // Responsive drawer & KYB collision invariants + zero bg-white sweep
      const auditSidebarSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/HoverHierarchySidebar.tsx'),
        'utf-8'
      );
      const auditKybPanelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TenantKybVerificationPanel.tsx'),
        'utf-8'
      );
      const auditConciergeSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TruckerAiConciergeWidget.tsx'),
        'utf-8'
      );
      const auditWebhooksSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/WorkspaceWebhooksDomainsPanel.tsx'),
        'utf-8'
      );
      const auditProfileDrawerSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/UserProfileDrawer.tsx'),
        'utf-8'
      );
      assert.ok(
        auditSidebarSrc.includes('(min-width: 1440px)') && auditSidebarSrc.includes('onPinnedChange'),
        'HoverHierarchySidebar must overlay/auto-unpin below 1440px and notify parent when pinned'
      );
      assert.ok(
        workspaceSrc.includes('min-[1440px]:ps-[18.5rem]') && workspaceSrc.includes('overflow-x-hidden'),
        'TenantOperationsWorkspace must shift cleanly on >=1440px pin and prevent horizontal overflow'
      );
      assert.ok(
        auditKybPanelSrc.includes('ObsidianSelect') && auditKybPanelSrc.includes('allowOther'),
        'TenantKybVerificationPanel must use ObsidianSelect with OTHER custom document type'
      );
      for (const [fname, fsrc] of [
        ['TruckerAiConciergeWidget.tsx', auditConciergeSrc],
        ['WorkspaceWebhooksDomainsPanel.tsx', auditWebhooksSrc],
        ['UserProfileDrawer.tsx', auditProfileDrawerSrc],
        ['HoverHierarchySidebar.tsx', auditSidebarSrc],
        ['TenantKybVerificationPanel.tsx', auditKybPanelSrc],
      ]) {
        assert.ok(!/(?<![\w-])bg-white(?![\w/-])/.test(fsrc), `${fname} must have zero bg-white`);
      }

      // =========================================================================
      // 19. Standalone /client-portal & Secondary Route Parity + Intake 403 Guards
      // =========================================================================
      const clientPortalSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TenantClientPortalView.tsx'),
        'utf-8'
      );
      const tenantHomeSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TenantHomePageView.tsx'),
        'utf-8'
      );
      assert.ok(!clientPortalSrc.includes('client@company.ye'), 'TenantClientPortalView must not contain client@company.ye');
      assert.ok(!clientPortalSrc.includes('الوزن التقديري (طن)'), 'TenantClientPortalView must replace fixed weight box with DynamicQuantitySlotsField');
      assert.ok(!/(?<![\w-])bg-white(?![\w/-])/.test(clientPortalSrc), 'TenantClientPortalView must have zero bg-white');
      assert.ok(!/\b(UNGM|UNMG)\b/i.test(clientPortalSrc), 'TenantClientPortalView must have zero UNGM/UNMG');
      assert.ok(!clientPortalSrc.includes('المرحلة 12'), 'TenantClientPortalView must have zero internal phase labels');
      for (const marker of [
        'GlobalPortCombobox',
        'allowCustomFallback',
        'DynamicQuantitySlotsField',
        'ObsidianSelect',
        'allowOther',
        'resolveFieldPlaceholders',
        'resolveViewerPersona',
        'showsFleetCards',
      ]) {
        assert.ok(clientPortalSrc.includes(marker), `TenantClientPortalView must include ${marker}`);
      }
      assert.ok(
        tenantHomeSrc.includes('capability.showsFleetWidgets') &&
          tenantHomeSrc.includes('resolveViewerPersona'),
        'TenantHomePageView must gate fleet sections by capability.showsFleetWidgets and viewerPersona'
      );

      // Backend route.ts 403 scope/modality/role guard checks on /client-portal intake & fleet publish
      const apiRouteSrc = fs.readFileSync(
        path.resolve(__dirname, '../../app/api/v2/[...path]/route.ts'),
        'utf-8'
      );
      for (const guardCode of [
        'CLIENT_REQUEST_SCOPE_FORBIDDEN',
        'CLIENT_REQUEST_MODALITY_FORBIDDEN',
        'CLIENT_REQUEST_ACTION_ROLE_FORBIDDEN',
        'FLEET_PUBLISH_FORBIDDEN',
      ]) {
        assert.ok(apiRouteSrc.includes(guardCode), `route.ts must enforce ${guardCode}`);
      }

      // =========================================================================
      // 20. Multi-Option Truck Pricing Model + Universal OTHER Custom Entry
      // =========================================================================
      const regModelCodes = TRUCK_REGISTRATION_PRICING_MODELS.map((m) => m.code);
      for (const reqCode of [
        'PER_TRIP',
        'PER_LANE',
        'PER_MT',
        'PER_CBM',
        'PER_PALLET',
        'PER_KM',
        'DAILY_RATE',
        'HOURLY_STANDBY',
        'CHARTER_LUMP_SUM',
        'NEGOTIABLE',
        'OTHER',
      ] as const) {
        assert.ok(regModelCodes.includes(reqCode), `TRUCK_REGISTRATION_PRICING_MODELS must include ${reqCode}`);
      }

      // normalizeTruckPricingProfile preserves OTHER custom pricing & backwards-compatible DAILY/KM defaults
      const customPricingNorm = normalizeTruckPricingProfile(
        {
          pricing_model: 'OTHER',
          custom_pricing_label: 'Per Escort Convoy',
          custom_rate_unit: 'USD / Convoy',
          custom_rate_amount: 1250,
          currency: 'USD',
        },
        { dailyRateCents: 45000, perKmRateCents: 220 }
      );
      assert.equal(customPricingNorm.pricing_model, 'OTHER');
      assert.equal(customPricingNorm.custom_pricing_label, 'Per Escort Convoy');
      assert.equal(customPricingNorm.custom_rate_unit, 'USD / Convoy');
      assert.equal(customPricingNorm.custom_rate_amount, 1250);
      assert.equal(customPricingNorm.rate_per_km, 2.2);

      const hourlyNorm = normalizeTruckPricingProfile({
        pricing_model: 'HOURLY_STANDBY',
        hourly_standby_rate: 45,
        currency: 'USD',
      });
      assert.equal(hourlyNorm.pricing_model, 'HOURLY_STANDBY');
      assert.equal(hourlyNorm.hourly_standby_rate, 45);

      const equipmentSelectSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/EquipmentSelect.tsx'),
        'utf-8'
      );
      const truckPricingEditorSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TruckPricingProfileEditor.tsx'),
        'utf-8'
      );
      assert.ok(
        equipmentSelectSrc.includes('allowOther') &&
          equipmentSelectSrc.includes('customEquipmentLabel') &&
          equipmentSelectSrc.includes('أخرى'),
        'EquipmentSelect must support universal OTHER / أخرى custom equipment entry'
      );
      assert.ok(
        workspaceSrc.includes('TRUCK_REGISTRATION_PRICING_MODELS') &&
          workspaceSrc.includes('newPricingModel') &&
          workspaceSrc.includes('newCustomPricingLabel') &&
          workspaceSrc.includes('newCustomRateUnit') &&
          workspaceSrc.includes('newCustomEquipmentLabel') &&
          workspaceSrc.includes('capability.showsFleetWidgets && userAccess.canMutateFleet && showRegisterTruckModal'),
        'TenantOperationsWorkspace truck modal must wire 11-option pricing, OTHER custom inputs & strict tenant/role gating'
      );
      assert.ok(
        truckPricingEditorSrc.includes('ObsidianSelect') &&
          truckPricingEditorSrc.includes('custom_pricing_label') &&
          truckPricingEditorSrc.includes('custom_rate_unit'),
        'TruckPricingProfileEditor must use ObsidianSelect and support OTHER custom pricing basis/unit'
      );

      // 21. Direct Shipment Publishing for SHIPPER_COMMERCIAL (ISSUER_COMMERCIAL) vs RFQ vs Tender/LTA
      const directProcSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/ProcurementSupplyChainConsole.tsx'),
        'utf-8'
      );
      const directShipperSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/ShipperOperationsConsole.tsx'),
        'utf-8'
      );
      const directTendersSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TendersPortalConsole.tsx'),
        'utf-8'
      );
      const directApiRouteSrc = fs.readFileSync(
        path.resolve(__dirname, '../../app/api/v2/[...path]/route.ts'),
        'utf-8'
      );
      // Verify 3-mode commercial publishing switcher in ProcurementSupplyChainConsole
      assert.ok(
        directProcSrc.includes('نشر شحنة مباشرة') &&
          directProcSrc.includes('طلب عرض سعر') &&
          directProcSrc.includes('مناقصة / عقد طويل الأجل') &&
          directProcSrc.includes('Publish Direct Shipment') &&
          directProcSrc.includes('Request Quotes (RFQ)') &&
          directProcSrc.includes('Tender / LTA'),
        'ProcurementSupplyChainConsole must present explicit 3-mode commercial publishing switcher'
      );
      // Verify Direct Shipment form wires GlobalPortCombobox, DynamicQuantitySlotsField, Incoterms 2020, Sea/Air/Land/Multimodal, GL 1010 escrow & /v2/shipments/publish
      assert.ok(
        directProcSrc.includes("activeTab === 'DIRECT_SHIPMENT'") &&
          directProcSrc.includes('/v2/shipments/publish') &&
          directProcSrc.includes('GlobalPortCombobox') &&
          directProcSrc.includes('DynamicQuantitySlotsField') &&
          directProcSrc.includes('Incoterms® 2020') &&
          directProcSrc.includes('GL 1010') &&
          directProcSrc.includes('!isNgoIssuer'),
        'Direct Shipment publisher must wire GlobalPortCombobox, DynamicQuantitySlotsField, Incoterms 2020, GL 1010 escrow & isolate ISSUER_NGO'
      );
      // Verify TenantOperationsWorkspace focuses Direct Shipment on CTA & immediately prepends published shipment
      assert.ok(
        workspaceSrc.includes('procurementFocusSignal') &&
          workspaceSrc.includes("initialMode={capability.canonicalType === 'SHIPPER_COMMERCIAL' ? 'DIRECT_SHIPMENT' : undefined}") &&
          workspaceSrc.includes('onShipmentPublished=') &&
          workspaceSrc.includes('onSwitchToDirectShipment='),
        'TenantOperationsWorkspace must focus Direct Shipment publisher on CTA and surface published shipments immediately'
      );
      // Verify ShipperOperationsConsole & TendersPortalConsole commercial clarity while keeping ISSUER_NGO isolated
      assert.ok(
        directShipperSrc.includes('نشر شحنة مباشرة') &&
          directShipperSrc.includes('طلب عرض سعر') &&
          directShipperSrc.includes('مناقصة / عقد طويل الأجل') &&
          directShipperSrc.includes('!isUnNgoTenant'),
        'ShipperOperationsConsole must include 3-mode switcher gated strictly away from UN/NGO tenants'
      );
      assert.ok(
        directTendersSrc.includes("viewerPersona === 'ISSUER_COMMERCIAL'") &&
          directTendersSrc.includes('onSwitchToDirectShipment') &&
          directTendersSrc.includes('نشر شحنة مباشرة'),
        'TendersPortalConsole must offer Direct Shipment switch for ISSUER_COMMERCIAL only'
      );
      // Verify backend route.ts enforces tenant scope, role & tenant-type guards on shipments/publish + surfaces PUBLISHED loads in shipments/live
      assert.ok(
        directApiRouteSrc.includes('SHIPMENT_PUBLISH_ROLE_FORBIDDEN') &&
          directApiRouteSrc.includes('SHIPMENT_PUBLISH_TENANT_FORBIDDEN') &&
          directApiRouteSrc.includes('CROSS_TENANT_SHIPMENT_FORBIDDEN') &&
          directApiRouteSrc.includes("sh.status === 'PUBLISHED'"),
        'POST /api/v2/shipments/publish must enforce role/tenant-type/cross-tenant 403 guards and surface published loads in shipments/live'
      );

      // 22. Workspace-Wide Finance/Accounting, Payments, Billing Gates, PDF/XLS(X) Import/Export & KYB Responsive Guards
      const finAcctHandlerSrc = fs.readFileSync(
        path.resolve(__dirname, '../accountingApiHandlers.ts'),
        'utf-8'
      );
      const finGovHandlerSrc = fs.readFileSync(
        path.resolve(__dirname, '../governanceApiHandlers.ts'),
        'utf-8'
      );
      const finManifestBuilderSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/ManifestAndRateCardBuilder.tsx'),
        'utf-8'
      );
      const finKybPanelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/TenantKybVerificationPanel.tsx'),
        'utf-8'
      );
      const finHoverSidebarSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/HoverHierarchySidebar.tsx'),
        'utf-8'
      );
      assert.ok(
        workspaceSrc.includes('AccountingEscrowLedgerPanel') &&
          workspaceSrc.includes('PaymentLifecycleModal') &&
          workspaceSrc.includes('resolveTenantBillingFinanceProfile') &&
          workspaceSrc.includes('Export Finance .xlsx') &&
          workspaceSrc.includes('Export Statement PDF') &&
          workspaceSrc.includes('Finance, Vault & Billing'),
        'TenantOperationsWorkspace must wire AccountingEscrowLedgerPanel, PaymentLifecycleModal, billing profile & PDF/XLSX export'
      );
      assert.ok(
        finManifestBuilderSrc.includes('accept=".xlsx,.xls,.csv"') &&
          finManifestBuilderSrc.includes('exportMultiSheetExcel') &&
          finManifestBuilderSrc.includes('exportRowsToPrintablePdf') &&
          directTendersSrc.includes('exportMultiSheetExcel') &&
          directTendersSrc.includes('exportRowsToPrintablePdf') &&
          directProcSrc.includes('exportMultiSheetExcel') &&
          directProcSrc.includes('exportRowsToPrintablePdf'),
        'Manifest/RateCard, Tenders & Procurement consoles must all wire scoped PDF and Excel (.xlsx/.csv) import/export'
      );
      assert.ok(
        finAcctHandlerSrc.includes('CROSS_TENANT_ACCOUNTING_FORBIDDEN') &&
          finAcctHandlerSrc.includes('ACCOUNTING_ACTION_ROLE_FORBIDDEN') &&
          finAcctHandlerSrc.includes('ACCOUNTING_ACTION_TENANT_FORBIDDEN') &&
          finAcctHandlerSrc.includes("'NGO_ADMIN'") &&
          finGovHandlerSrc.includes('CROSS_TENANT_EXPORT_FORBIDDEN') &&
          finGovHandlerSrc.includes('IMPORT_ROLE_FORBIDDEN') &&
          finGovHandlerSrc.includes('CROSS_TENANT_IMPORT_FORBIDDEN'),
        'Backend accounting & governance handlers must enforce cross-tenant and role 403 guards across finance, payments, exports & imports'
      );
      assert.ok(
        finHoverSidebarSrc.includes("effectivePinned ? 'top-16 bottom-0 z-30' : 'inset-y-0 z-50'") &&
          finKybPanelSrc.includes('space-y-6 min-w-0 overflow-x-hidden') &&
          !finKybPanelSrc.includes('bg-white') &&
          !finHoverSidebarSrc.includes('bg-white') &&
          !finManifestBuilderSrc.includes('bg-white'),
        'HoverHierarchySidebar and TenantKybVerificationPanel must enforce responsive pin/overflow guards with zero bg-white'
      );

      // 23. Strict Per-Tenant Login, Host-Only Cookie, Session Binding & Open-Redirect Prevention
      assert.equal(sanitizeNextRedirectPath('https://evil.com/phish', 'unicef'), null);
      assert.equal(sanitizeNextRedirectPath('//evil.com/phish', 'unicef'), null);
      assert.equal(sanitizeNextRedirectPath('/\\evil.com', 'unicef'), null);
      assert.equal(sanitizeNextRedirectPath('/%2f/evil.com', 'unicef'), null);
      assert.equal(sanitizeNextRedirectPath('/javascript:alert(1)', 'unicef'), null);
      assert.equal(sanitizeNextRedirectPath('/login?next=/portal', 'unicef'), null);
      assert.equal(sanitizeNextRedirectPath('/api/v2/auth/me', 'unicef'), null);
      assert.equal(
        sanitizeNextRedirectPath('/ycg/portal?section=overview', 'unicef'),
        null,
        'Cross-tenant next= path jump (/ycg/portal from unicef) must be blocked'
      );
      assert.equal(
        sanitizeNextRedirectPath('/portal?section=overview', 'unicef'),
        '/portal?section=overview'
      );
      assert.equal(
        sanitizeNextRedirectPath('/unicef/portal?section=tenders', 'unicef'),
        '/unicef/portal?section=tenders'
      );

      const authMiddlewareSrc = fs.readFileSync(
        path.resolve(__dirname, '../../middleware.ts'),
        'utf-8'
      );
      const authLoginViewSrc = fs.readFileSync(
        path.resolve(__dirname, '../../components/PortalLoginView.tsx'),
        'utf-8'
      );
      assert.ok(
        directApiRouteSrc.includes('CROSS_TENANT_SESSION_MISMATCH') &&
          directApiRouteSrc.includes('CROSS_TENANT_LOGIN_MISMATCH') &&
          directApiRouteSrc.includes("route === 'auth/session/refresh' || route === 'auth/refresh'") &&
          directApiRouteSrc.includes('return origHost === reqHost;') &&
          !directApiRouteSrc.includes("return '.trucker-ye.online';"),
        'route.ts must enforce host-only cookies, exact same-origin check, and 403 cross-tenant session/login mismatch guards'
      );
      assert.ok(
        authMiddlewareSrc.includes('sanitizeNextRedirectPath') &&
          authMiddlewareSrc.indexOf("reason: 'cross_tenant'") <
            authMiddlewareSrc.indexOf("protectedMatch.section === 'tenders-portal'"),
        'middleware.ts must enforce cross_tenant 403 BEFORE portal redirects and sanitize next= redirects'
      );
      assert.ok(
        authLoginViewSrc.includes('sanitizeNextRedirectPath') &&
          !authLoginViewSrc.includes('window.location.assign') &&
          !authLoginViewSrc.includes('bg-white'),
        'PortalLoginView must sanitize next= redirects, avoid external window.location.assign jumps, and have zero bg-white'
      );

    } finally {
      store.users = store.users.filter((u) => u.id !== carrierUser.id && u.id !== whUser.id);
    }
  } finally {
    store.users = store.users.filter((u) => u.id !== ngoUser.id && u.id !== shipperUser.id);
  }
}

runCrossTenantTendersApiIsolationAssertions()
  .then(() => {
    console.log('PASS: Phase 12 taxonomy, global ports, manifest/rate-card engine, tender docs & cross-tenant-type isolation checks passed.');
  })
  .catch((err) => {
    console.error('FAIL:', err);
    process.exit(1);
  });
