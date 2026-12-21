/**
 * Phase 3 Frontend Accounting Unit Tests (run via npx jiti):
 * 1. buildHybridRevenueLedgerBreakdown preserves negative spreads/contra-revenue (no Math.max(0) masking)
 * 2. sanitizeExportCell / buildSanitizedSheetRows neutralize Excel formula injection across multi-sheet exports
 * 3. Phase 3 role guards enforce strict read/post/treasury separation
 */

import assert from 'node:assert/strict';
import { buildHybridRevenueLedgerBreakdown } from '../adminStore';
import { buildSanitizedSheetRows, sanitizeExportCell } from '../excelPdfToolkit';
import {
  hasAccountingPostRole,
  hasAccountingReadRole,
  hasTreasuryAdminRole,
} from '../accountingApiHandlers';

// 1. Negative brokerage spread & refund contra-revenue are NOT masked by Math.max(0, ...)
{
  const breakdown = buildHybridRevenueLedgerBreakdown({
    generatedAt: '2026-12-21T00:00:00Z',
    totalDebitCents: 100_000,
    totalCreditCents: 100_000,
    imbalanceCents: 0,
    isBalanced: true,
    accounts: [
      { accountCode: '4040', accountNameEn: 'SaaS', accountNameAr: 'اشتراكات', category: 'REVENUE', normalBalance: 'CREDIT', debitCents: 20_000, creditCents: 10_000, netBalanceCents: -10_000 },
      { accountCode: '4020', accountNameEn: 'Marketplace', accountNameAr: 'عمولة', category: 'REVENUE', normalBalance: 'CREDIT', debitCents: 0, creditCents: 5_000, netBalanceCents: 5_000 },
      { accountCode: '4010', accountNameEn: 'Brokerage Gross', accountNameAr: 'وساطة', category: 'REVENUE', normalBalance: 'CREDIT', debitCents: 0, creditCents: 40_000, netBalanceCents: 40_000 },
      { accountCode: '5010', accountNameEn: 'Carrier Cost', accountNameAr: 'تكلفة', category: 'EXPENSE', normalBalance: 'DEBIT', debitCents: 48_000, creditCents: 0, netBalanceCents: 48_000 },
      { accountCode: '4030', accountNameEn: 'QuickPay', accountNameAr: 'سداد سريع', category: 'REVENUE', normalBalance: 'CREDIT', debitCents: 0, creditCents: 2_500, netBalanceCents: 2_500 },
      { accountCode: '1150', accountNameEn: 'Fuel Adv', accountNameAr: 'سلف وقود', category: 'ASSET', normalBalance: 'DEBIT', debitCents: 15_000, creditCents: 0, netBalanceCents: 15_000 },
    ],
  });

  assert.equal(breakdown.stream1Saas4040Cents, -10_000, 'Refund-driven negative SaaS revenue must not be clamped to 0');
  assert.equal(breakdown.stream3BrokerageNetSpreadCents, -8_000, 'Negative brokerage spread (40k - 48k) must be preserved');
  assert.equal(breakdown.totalNetPlatformRevenueCents, -10_500, 'Net platform revenue must reflect losses accurately');
  console.log('PASS: buildHybridRevenueLedgerBreakdown preserves negative spreads & contra-revenue');
}

// 2. Multi-sheet Excel export formula-injection sanitization
{
  assert.equal(sanitizeExportCell('=HYPERLINK("http://evil")'), '\'=HYPERLINK("http://evil")');
  assert.equal(sanitizeExportCell('+1+1'), '\'+1+1');
  assert.equal(sanitizeExportCell('-cmd|calc'), '\'-cmd|calc');
  assert.equal(sanitizeExportCell('@SUM(A1:A2)'), '\'@SUM(A1:A2)');
  assert.equal(sanitizeExportCell(12345), 12345);

  const safeRows = buildSanitizedSheetRows([
    { Account: '=SUM(A1:A9)', Balance: '100.00', Safe: true },
  ]);
  assert.equal(safeRows[0].Account, '\'=SUM(A1:A9)');
  assert.equal(safeRows[0].Balance, '100.00');
  assert.equal(safeRows[0].Safe, true);
  console.log('PASS: Multi-sheet Excel sanitization blocks formula injection');
}

// 3. Phase 3 role hierarchy checks
{
  assert.equal(hasAccountingReadRole('DRIVER'), false);
  assert.equal(hasAccountingPostRole('SHIPPER_ADMIN'), false);
  assert.equal(hasAccountingPostRole('ACCOUNTANT'), true);
  assert.equal(hasTreasuryAdminRole('ACCOUNTANT'), false);
  assert.equal(hasTreasuryAdminRole('FINANCE_CONTROLLER'), true);
  assert.equal(hasTreasuryAdminRole('SUPER_ADMIN'), true);
  console.log('PASS: Phase 3 accounting role guards verified');
}
