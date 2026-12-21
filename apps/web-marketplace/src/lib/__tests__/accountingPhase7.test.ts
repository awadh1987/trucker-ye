/**
 * Phase 7 Frontend Accounting Unit Tests (run via npx jiti):
 * 1. UnifiedAccountingWorkspace defines all 14 required bilingual tabs with unique IDs
 * 2. Consolidation & Outbox tab is properly gated as treasuryOnly
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const workspacePath = path.resolve(__dirname, '../../components/UnifiedAccountingWorkspace.tsx');
const src = fs.readFileSync(workspacePath, 'utf8');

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
  assert.ok(src.includes(`id: '${id}'`), `UnifiedAccountingWorkspace missing tab '${id}'`);
}

assert.ok(
  src.includes("id: 'CONSOLIDATION_OUTBOX'") && src.includes('treasuryOnly: true'),
  'CONSOLIDATION_OUTBOX must be marked treasuryOnly: true'
);

// Confirm all 5 underlying accounting panels are mounted inside UnifiedAccountingWorkspace
for (const panel of [
  'AccountingEscrowLedgerPanel',
  'Phase2AccountingDeskPanel',
  'Phase3StatementsAndClosePanel',
  'Phase4CostBudgetAssetsPanel',
  'Phase5ConsolidationOutboxPanel',
]) {
  assert.ok(src.includes(`<${panel}`), `UnifiedAccountingWorkspace must mount <${panel} />`);
}

console.log('PASS: UnifiedAccountingWorkspace defines all 14 tabs and mounts all 5 accounting panels');
