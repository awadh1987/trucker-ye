/**
 * Phase 5 Frontend Accounting Unit Tests (run via npx jiti):
 * 1. Canonical COA includes all 8 Phase 5 Consolidation/IC/CTA/Customs/Payroll GL accounts with zero collisions
 * 2. Phase 5 role guards restrict consolidation runs & DLQ replay to SUPER_ADMIN / FINANCE_CONTROLLER
 */

import assert from 'node:assert/strict';
import {
  CANONICAL_CHART_OF_ACCOUNTS,
  hasAccountingPostRole,
  hasTreasuryAdminRole,
} from '../accountingApiHandlers';

// 1. All 8 Phase 5 GL accounts present with zero duplicate codes
{
  const codes = new Set(CANONICAL_CHART_OF_ACCOUNTS.map((a) => a.code));
  assert.equal(codes.size, CANONICAL_CHART_OF_ACCOUNTS.length, 'Canonical COA must have zero duplicate codes');
  for (const required of ['1160', '2050', '2220', '3100', '4090', '5020', '5090', '6300']) {
    assert.ok(codes.has(required), `Missing Phase 5 GL account ${required}`);
  }
  console.log('PASS: Phase 5 COA accounts 1160/2050/2220/3100/4090/5020/5090/6300 present with zero collisions');
}

// 2. Role hierarchy checks
{
  assert.equal(hasAccountingPostRole('DRIVER'), false);
  assert.equal(hasAccountingPostRole('ACCOUNTANT'), true);
  assert.equal(hasTreasuryAdminRole('ACCOUNTANT'), false);
  assert.equal(hasTreasuryAdminRole('FINANCE_CONTROLLER'), true);
  assert.equal(hasTreasuryAdminRole('SUPER_ADMIN'), true);
  console.log('PASS: Phase 5 consolidation & outbox role guards verified');
}
