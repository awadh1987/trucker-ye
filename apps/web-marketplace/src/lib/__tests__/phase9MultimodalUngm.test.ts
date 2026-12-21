/**
 * Phase 9 Frontend Multimodal & UNGM Tests (run via npx jiti):
 * 1. MultimodalUngmControlPanel.tsx uses obsidian/amber palette, zero bg-white, RTL/LTR
 * 2. Supports SEA/AIR/ROAD/RAIL, B/L & e-AWB, customs exemptions, 1010 escrow badge & 7-stage UNGM stepper
 * 3. computeLandedCostCents matches integer-cent CIF, duty/VAT, and exemption waiver math
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeLandedCostCents } from '../multimodalLandedCost';

const componentsDir = path.resolve(__dirname, '../../components');
const panelSrc = fs.readFileSync(path.join(componentsDir, 'MultimodalUngmControlPanel.tsx'), 'utf8');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'TenantOperationsWorkspace.tsx'), 'utf8');
const navSrc = fs.readFileSync(path.join(componentsDir, 'PartyWorkspaceNav.tsx'), 'utf8');

// 1. Theme & RTL/LTR checks
assert.ok(!panelSrc.includes('bg-white'), 'MultimodalUngmControlPanel.tsx must NOT contain bg-white');
assert.ok(panelSrc.includes('bg-slate-950') && panelSrc.includes('amber-500'), 'Must use obsidian/amber tokens');
assert.ok(panelSrc.includes("dir={isAr ? 'rtl' : 'ltr'}"), 'Must support RTL/LTR');

// 2. Modes, references, exemptions & UNGM pipeline markers
for (const token of ['SEA', 'AIR', 'ROAD', 'RAIL', 'e-AWB', 'B/L', '1010 ESCROW SEGREGATED', 'Maker-Checker']) {
  assert.ok(panelSrc.includes(token), `MultimodalUngmControlPanel missing '${token}'`);
}
assert.ok(workspaceSrc.includes('<MultimodalUngmControlPanel'), 'TenantOperationsWorkspace must mount MultimodalUngmControlPanel');
assert.ok(navSrc.includes("'MULTIMODAL'"), 'PartyWorkspaceNav must support MULTIMODAL tab');

// 3. Landed-cost integer-cent math parity
const commercial = computeLandedCostCents({
  cargoDeclaredValueCents: 100_000_00,
  baseFreightCents: 5_000_00,
  insuranceCents: 500_00,
  handlingCents: 400_00,
  drayageCents: 600_00,
  customsDutyBps: 500,
  vatBps: 500,
  exemptionActive: false,
});
assert.equal(commercial.cifCents, 105_500_00);
assert.equal(commercial.netDutyCents, 5_275_00);
assert.equal(commercial.netVatCents, 5_538_75);
assert.equal(commercial.exemptionSavingsCents, 0);

const exempt = computeLandedCostCents({
  cargoDeclaredValueCents: 100_000_00,
  baseFreightCents: 5_000_00,
  insuranceCents: 500_00,
  handlingCents: 400_00,
  drayageCents: 600_00,
  customsDutyBps: 500,
  vatBps: 500,
  exemptionActive: true,
});
assert.equal(exempt.netDutyCents, 0);
assert.equal(exempt.netVatCents, 0);
assert.ok(exempt.exemptionSavingsCents > 0);

console.log('PASS: Phase 9 multimodal, customs exemption & UNGM UI/math checks passed.');
