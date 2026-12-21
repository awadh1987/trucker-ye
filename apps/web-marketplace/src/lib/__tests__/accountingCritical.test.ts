import assert from 'node:assert/strict';
import test from 'node:test';
import { GAAP_ACCOUNTS, buildFuelAdvanceJournal } from '@trucker-os/shared-contracts';
import {
  CANONICAL_CHART_OF_ACCOUNTS,
  buildCanonicalActionLines,
  hasAccountingPostRole,
  hasAccountingReadRole,
  validateDoubleEntryLines,
} from '../accountingApiHandlers';

test('C4: Canonical COA matches shared-contracts GAAP_ACCOUNTS with zero collisions', () => {
  const byCode = new Map(CANONICAL_CHART_OF_ACCOUNTS.map((a) => [a.code, a]));
  assert.equal(byCode.get('1010')?.nameEn, GAAP_ACCOUNTS.ESCROW_TRUST_CASH.en);
  assert.equal(byCode.get('2000')?.nameEn, GAAP_ACCOUNTS.CARRIER_PAYABLES.en);
  assert.equal(byCode.get('2100')?.nameEn, GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.en);
  assert.equal(byCode.get('2150')?.nameEn, GAAP_ACCOUNTS.ESCROW_HOLD_RESERVE.en);
  assert.equal(byCode.get('4020')?.nameEn, GAAP_ACCOUNTS.FREIGHT_COMMISSION_REVENUE.en);
  assert.equal(byCode.get('4025')?.nameEn, GAAP_ACCOUNTS.TRUCK_RENTAL_REVENUE.en);
  assert.equal(byCode.get('4030')?.nameEn, GAAP_ACCOUNTS.QUICKPAY_FEE_REVENUE.en);
  assert.equal(byCode.get('4035')?.nameEn, GAAP_ACCOUNTS.WMS_STORAGE_REVENUE.en);
  assert.equal(byCode.has('1020'), false);
  assert.equal(byCode.has('2010'), false);
  assert.equal(byCode.has('1200'), false);
});

test('C5: ESCROW_HOLD followed by ESCROW_RELEASE clears GL 2100 to zero and stays balanced', () => {
  const hold = buildCanonicalActionLines({
    actionType: 'ESCROW_HOLD',
    shipmentRef: 'TRK-TEST-01',
    grossCents: 200_000,
    commissionBps: 500,
    fuelPct: 40,
    fuelDeduction: 0,
    quickpayFeeBps: 250,
  });
  assert.equal(hold.ok, true);
  if (!hold.ok) return;

  const release = buildCanonicalActionLines({
    actionType: 'ESCROW_RELEASE',
    shipmentRef: 'TRK-TEST-01',
    grossCents: 200_000,
    commissionBps: 500,
    fuelPct: 40,
    fuelDeduction: 80_000,
    quickpayFeeBps: 250,
  });
  assert.equal(release.ok, true);
  if (!release.ok) return;

  const vHold = validateDoubleEntryLines(hold.rawLines);
  const vRel = validateDoubleEntryLines(release.rawLines);
  assert.equal(vHold.ok, true);
  assert.equal(vRel.ok, true);

  const allLines = [...vHold.lines, ...vRel.lines];
  const net2100 = allLines
    .filter((l) => l.accountCode === '2100')
    .reduce((acc, l) => acc + l.creditCents - l.debitCents, 0);
  assert.equal(net2100, 0);
});

test('C6 & Fuel Advance parity: Fuel advance credits 1010 Escrow Trust Cash and stays balanced', () => {
  const fuel = buildFuelAdvanceJournal(80_000);
  assert.equal(fuel.validation.isValid, true);
  assert.equal(fuel.lines[0].accountCode, '1150');
  assert.equal(fuel.lines[1].accountCode, '1010');
});

test('C7: RBAC helpers block DRIVER and WAREHOUSE_SCANNER from accounting read/post', () => {
  assert.equal(hasAccountingReadRole('DRIVER'), false);
  assert.equal(hasAccountingPostRole('DRIVER'), false);
  assert.equal(hasAccountingReadRole('WAREHOUSE_SCANNER'), false);
  assert.equal(hasAccountingPostRole('SHIPPER_ADMIN'), false);
  assert.equal(hasAccountingReadRole('SHIPPER_ADMIN'), true);
  assert.equal(hasAccountingPostRole('ACCOUNTANT'), true);
  assert.equal(hasAccountingPostRole('FINANCE_CONTROLLER'), true);
  assert.equal(hasAccountingPostRole('SUPER_ADMIN'), true);
});
