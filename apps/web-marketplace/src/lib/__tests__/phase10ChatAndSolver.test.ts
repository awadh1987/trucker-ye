/**
 * Phase 10 Frontend Scoped Chat & Deterministic Solver Tests (run via npx jiti):
 * 1. ScopedChatAndSolverPanel.tsx uses obsidian/amber tokens, zero bg-white, RTL/LTR
 * 2. Renders Tenant-Scoped Threads, Quote/PO cards, SHA-256 audit refs & Maker-Checker guardrails
 * 3. evaluateSolverConstraints matches Python deterministic 1010, 40% fuel cap & HS/exemption rules
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateSolverConstraints } from '../solverConstraints';

const componentsDir = path.resolve(__dirname, '../../components');
const panelSrc = fs.readFileSync(path.join(componentsDir, 'ScopedChatAndSolverPanel.tsx'), 'utf8');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'TenantOperationsWorkspace.tsx'), 'utf8');

// 1. Theme & RTL/LTR
assert.ok(!panelSrc.includes('bg-white'), 'ScopedChatAndSolverPanel.tsx must NOT contain bg-white');
assert.ok(panelSrc.includes('bg-slate-950') && panelSrc.includes('amber-500'), 'Must use obsidian/amber tokens');
assert.ok(panelSrc.includes("dir={isAr ? 'rtl' : 'ltr'}"), 'Must support RTL/LTR');

// 2. Scoped threads, Quote/PO cards, SHA-256 & Maker-Checker wiring
for (const marker of ['TENANT SCOPED', 'PO CARD', 'QUOTE CARD', 'sha256:', 'MAKER-CHECKER ONLY', '1010']) {
  assert.ok(panelSrc.includes(marker), `ScopedChatAndSolverPanel missing '${marker}'`);
}
assert.ok(workspaceSrc.includes('<ScopedChatAndSolverPanel'), 'TenantOperationsWorkspace must mount ScopedChatAndSolverPanel');

// 3. Constraint math parity
const bad = evaluateSolverConstraints({
  grossFreightCents: 100_000,
  requestedFuelAdvanceCents: 55_000,
  sourceGlAccount: '1010',
  hsCode: '8471.30',
  exemptionHsCodes: ['3004.90'],
  exemptionExpired: true,
});
assert.equal(bad.escrow1010Blocked, true);
assert.equal(bad.fuelAdvanceCappedCents, 40_000);
assert.equal(bad.fuelAdvanceExceeded, true);
assert.equal(bad.hsExemptionValid, false);
assert.ok(bad.violations.includes('ESCROW_1010_DIRECT_MUTATION_BLOCKED'));
assert.ok(bad.violations.includes('FUEL_ADVANCE_EXCEEDS_40PCT_CAP'));
assert.ok(bad.violations.includes('EXEMPTION_EXPIRED'));
assert.ok(bad.violations.includes('HS_CODE_NOT_COVERED_BY_EXEMPTION'));

const good = evaluateSolverConstraints({
  grossFreightCents: 100_000,
  requestedFuelAdvanceCents: 35_000,
  sourceGlAccount: '1000',
  hsCode: '3004.90',
  exemptionHsCodes: ['3004.90'],
  exemptionExpired: false,
});
assert.equal(good.violations.length, 0);
assert.equal(good.hsExemptionValid, true);

console.log('PASS: Phase 10 scoped chat, Quote/PO card & deterministic solver checks passed.');
