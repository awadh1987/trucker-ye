/**
 * Phase 4 Frontend Accounting Unit Tests (run via npx jiti):
 * 1. Canonical COA includes all 8 collision-free Phase 4 PPE / Depreciation / Impairment / Disposal codes
 * 2. classifyBudgetVarianceStatus deterministically classifies OK / WARNING / OVER_BUDGET
 * 3. Phase 4 treasury role guards enforce separation between ACCOUNTANT and FINANCE_CONTROLLER / SUPER_ADMIN
 */

import assert from 'node:assert/strict';
import {
  CANONICAL_CHART_OF_ACCOUNTS,
  classifyBudgetVarianceStatus,
  hasAccountingPostRole,
  hasTreasuryAdminRole,
} from '../accountingApiHandlers';

// 1. All 8 Phase 4 GL accounts present with unique codes
{
  const codes = new Set(CANONICAL_CHART_OF_ACCOUNTS.map((a) => a.code));
  assert.equal(codes.size, CANONICAL_CHART_OF_ACCOUNTS.length, 'Canonical COA must have zero duplicate codes');
  for (const required of ['1500', '1510', '1590', '1595', '4110', '6200', '6210', '6220']) {
    assert.ok(codes.has(required), `Missing Phase 4 GL account ${required}`);
  }
  console.log('PASS: Phase 4 COA accounts 1500-6220 present with zero collisions');
}

// 2. Budget variance alert classification
{
  assert.equal(classifyBudgetVarianceStatus(50_000, 100_000, 85).status, 'OK');
  assert.equal(classifyBudgetVarianceStatus(85_000, 100_000, 85).status, 'WARNING');
  assert.equal(classifyBudgetVarianceStatus(105_000, 100_000, 85).status, 'OVER_BUDGET');
  assert.equal(classifyBudgetVarianceStatus(0, 0, 85).status, 'OK');
  assert.equal(classifyBudgetVarianceStatus(100, 0, 85).status, 'OVER_BUDGET');
  console.log('PASS: Budget variance alert status classification verified');
}

// 3. Role guards for Phase 4 operations
{
  assert.equal(hasAccountingPostRole('ACCOUNTANT'), true);
  assert.equal(hasTreasuryAdminRole('ACCOUNTANT'), false);
  assert.equal(hasTreasuryAdminRole('FINANCE_CONTROLLER'), true);
  assert.equal(hasTreasuryAdminRole('SUPER_ADMIN'), true);
  console.log('PASS: Phase 4 role guards verified');
}
