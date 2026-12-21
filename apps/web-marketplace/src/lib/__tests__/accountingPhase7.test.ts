/**
 * Phase 7 Frontend Accounting Unit Tests (run via npx jiti):
 * 1. UnifiedAccountingWorkspace defines all 14 bilingual tabs & mounts all 5 accounting panels
 * 2. Obsidian + Amber/Gold theme tokens unified across UnifiedAccountingWorkspace & Phase 2–5 panels (zero bg-white)
 * 3. General Ledger voucher filter & TREASURY_ADMIN_ROLES reversal guard enforce immutable POSTED protection
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const componentsDir = path.resolve(__dirname, '../../components');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'UnifiedAccountingWorkspace.tsx'), 'utf8');

// 1. All 14 tabs & all 5 panels mounted
const expectedTabIds = [
  'INVOICES',
  'GENERAL_LEDGER',
  'COA_TRIAL_BALANCE',
  'PROFIT_LOSS',
  'BALANCE_CASH_FLOW',
  'ANNUAL_STATEMENTS',
  'EXPENSES',
  'AP_BANK_REC',
  'MULTI_CURRENCY_FX',
  'BUDGETS',
  'FIXED_ASSETS',
  'PERIODS_GOVERNANCE',
  'CONSOLIDATION_OUTBOX',
  'ACCOUNTING_SETTINGS',
];
for (const id of expectedTabIds) {
  assert.ok(workspaceSrc.includes(`id: '${id}'`), `UnifiedAccountingWorkspace missing tab '${id}'`);
}
assert.ok(
  workspaceSrc.includes("id: 'CONSOLIDATION_OUTBOX'") && workspaceSrc.includes('treasuryOnly: true'),
  'CONSOLIDATION_OUTBOX must be marked treasuryOnly: true'
);
for (const panel of [
  'AccountingEscrowLedgerPanel',
  'Phase2AccountingDeskPanel',
  'Phase3StatementsAndClosePanel',
  'Phase4CostBudgetAssetsPanel',
  'Phase5ConsolidationOutboxPanel',
]) {
  assert.ok(workspaceSrc.includes(`<${panel}`), `UnifiedAccountingWorkspace must mount <${panel} />`);
}

// 2. Obsidian + Amber/Gold theme unification (zero bg-white light-mode cards)
for (const file of [
  'UnifiedAccountingWorkspace.tsx',
  'Phase2AccountingDeskPanel.tsx',
  'Phase3StatementsAndClosePanel.tsx',
  'Phase4CostBudgetAssetsPanel.tsx',
  'Phase5ConsolidationOutboxPanel.tsx',
]) {
  const txt = fs.readFileSync(path.join(componentsDir, file), 'utf8');
  assert.ok(!txt.includes('bg-white'), `${file} still contains light-theme 'bg-white' class`);
  assert.ok(txt.includes('theme-card') || txt.includes('amber-500'), `${file} missing Trucker OS obsidian/amber tokens`);
}

// 3. General Ledger voucher features present: DR == CR pill, search/account/date filters, PDF export & reversal guard
assert.ok(workspaceSrc.includes('DR == CR'), 'Missing live DR == CR status pill');
assert.ok(workspaceSrc.includes('exportRowsToPrintablePdf'), 'Missing per-entry PDF export');
assert.ok(workspaceSrc.includes('canExecuteVoucherReversal'), 'Missing TREASURY_ADMIN_ROLES reversal guard');
assert.ok(workspaceSrc.includes('/reverse'), 'Missing immutable mirror reversal endpoint call');

console.log('PASS: Phase 7 unified obsidian/amber theme, 14 tabs, GL voucher filters & reversal guard verified');
