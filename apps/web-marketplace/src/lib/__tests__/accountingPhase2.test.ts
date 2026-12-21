import assert from 'node:assert/strict';
import test from 'node:test';
import { GAAP_ACCOUNTS, calculateLineTaxCents } from '@trucker-os/shared-contracts';
import {
  CANONICAL_CHART_OF_ACCOUNTS,
  hasTreasuryAdminRole,
} from '../accountingApiHandlers';

test('Phase 2: calculateLineTaxCents matches Python ROUND_HALF_UP parity', () => {
  assert.equal(calculateLineTaxCents(100_000, 1500), 15_000);
  assert.equal(calculateLineTaxCents(333, 1500), 50); // 49.95 -> 50
  assert.equal(calculateLineTaxCents(100_000, 500), 5_000);
  assert.equal(calculateLineTaxCents(100_000, 0), 0);
  assert.throws(() => calculateLineTaxCents(-100, 500));
  assert.throws(() => calculateLineTaxCents(100, 6000));
});

test('Phase 2: Canonical COA includes 1190 ECL, 2210 WHT, 2300 Deferred Rev, and 4100 FX Gain', () => {
  const byCode = new Map(CANONICAL_CHART_OF_ACCOUNTS.map((a) => [a.code, a]));
  assert.equal(byCode.get('1190')?.nameEn, GAAP_ACCOUNTS.ALLOWANCE_ECL.en);
  assert.equal(byCode.get('2210')?.nameEn, GAAP_ACCOUNTS.WHT_PAYABLE.en);
  assert.equal(byCode.get('2300')?.nameEn, GAAP_ACCOUNTS.DEFERRED_SUBSCRIPTION_REVENUE.en);
  assert.equal(byCode.get('4100')?.nameEn, GAAP_ACCOUNTS.FX_GAIN_REVENUE.en);
});

test('Phase 2: Treasury admin guard restricts FX post, bank finalize & tax codes to SUPER_ADMIN / FINANCE_CONTROLLER', () => {
  assert.equal(hasTreasuryAdminRole('SUPER_ADMIN'), true);
  assert.equal(hasTreasuryAdminRole('FINANCE_CONTROLLER'), true);
  assert.equal(hasTreasuryAdminRole('ACCOUNTANT'), false);
  assert.equal(hasTreasuryAdminRole('SHIPPER_ADMIN'), false);
  assert.equal(hasTreasuryAdminRole('DRIVER'), false);
});
