/**
 * Phase 7 Frontend Accounting Unit Tests (run via npx jiti):
 * 1. UnifiedAccountingWorkspace defines all 14 bilingual tabs & mounts all 5 accounting panels
 * 2. Obsidian + Amber/Gold theme tokens unified across UnifiedAccountingWorkspace & Phase 2–5 panels (zero bg-white)
 * 3. General Ledger voucher filter & TREASURY_ADMIN_ROLES reversal guard enforce immutable POSTED protection
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildBatchVouchersPrintHtml,
  parseJournalImportRows,
} from '../excelPdfToolkit';

const componentsDir = path.resolve(__dirname, '../../components');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'UnifiedAccountingWorkspace.tsx'), 'utf8');
const importModalSrc = fs.readFileSync(path.join(componentsDir, 'JournalCsvImportModal.tsx'), 'utf8');
const recurringDrawerSrc = fs.readFileSync(path.join(componentsDir, 'RecurringJournalDrawer.tsx'), 'utf8');
const treasuryDrawerSrc = fs.readFileSync(path.join(componentsDir, 'TreasuryVaultAndGatewayDrawer.tsx'), 'utf8');
const payoutModalSrc = fs.readFileSync(path.join(componentsDir, 'GatewayPayoutModal.tsx'), 'utf8');
const phase2Src = fs.readFileSync(path.join(componentsDir, 'Phase2AccountingDeskPanel.tsx'), 'utf8');
const phase3Src = fs.readFileSync(path.join(componentsDir, 'Phase3StatementsAndClosePanel.tsx'), 'utf8');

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
  'JournalCsvImportModal',
  'RecurringJournalDrawer',
  'TreasuryVaultAndGatewayDrawer',
]) {
  assert.ok(workspaceSrc.includes(`<${panel}`), `UnifiedAccountingWorkspace must mount <${panel} />`);
}

// 2. Obsidian + Amber/Gold theme unification (zero bg-white light-mode cards)
for (const file of [
  'UnifiedAccountingWorkspace.tsx',
  'JournalCsvImportModal.tsx',
  'RecurringJournalDrawer.tsx',
  'TreasuryVaultAndGatewayDrawer.tsx',
  'GatewayPayoutModal.tsx',
  'Phase2AccountingDeskPanel.tsx',
  'Phase3StatementsAndClosePanel.tsx',
  'Phase4CostBudgetAssetsPanel.tsx',
  'Phase5ConsolidationOutboxPanel.tsx',
]) {
  const txt = fs.readFileSync(path.join(componentsDir, file), 'utf8');
  assert.ok(!txt.includes('bg-white'), `${file} still contains light-theme 'bg-white' class`);
  assert.ok(txt.includes('theme-card') || txt.includes('amber-500'), `${file} missing Trucker OS obsidian/amber tokens`);
}

// 3. General Ledger voucher features: DR == CR pill, batch PDF, register PDF, drilldown & reversal guard
assert.ok(workspaceSrc.includes('DR == CR'), 'Missing live DR == CR status pill');
assert.ok(workspaceSrc.includes('exportRowsToPrintablePdf'), 'Missing per-entry & register PDF export');
assert.ok(workspaceSrc.includes('exportBatchVouchersToPrintablePdf'), 'Missing multi-voucher batch PDF export');
assert.ok(workspaceSrc.includes('canExecuteVoucherReversal'), 'Missing TREASURY_ADMIN_ROLES reversal guard');
assert.ok(workspaceSrc.includes('/reverse'), 'Missing immutable mirror reversal endpoint call');
assert.ok(workspaceSrc.includes('openAccountDrilldown'), 'Missing Report -> JV Drill-Down modal');

// 4. Wave 1.2 CSV/XLSX Journal & Opening-Balance Import Wizard (SoD preserved, never posts directly)
assert.ok(importModalSrc.includes('/v2/accounting/journals/validate'), 'Import wizard must dry-run via /journals/validate');
assert.ok(importModalSrc.includes('/v2/accounting/journals/draft'), 'Import wizard must submit via /journals/draft');
assert.ok(!importModalSrc.includes('/v2/accounting/journals/post'), 'Import wizard must NOT bypass Maker-Checker SoD');
for (const dim of ['corridor_code', 'truck_id', 'shipment_id', 'tender_ref']) {
  assert.ok(importModalSrc.includes(dim), `Import wizard missing logistics dimension '${dim}'`);
}

// 5. Wave 1.4 & Wave 2.5 UI markers
assert.ok(phase2Src.includes('1010 RESTRICTED'), 'Phase 2 desk missing 1010 RESTRICTED escrow badge');
assert.ok(phase2Src.includes('CarrierBatchPayout'), 'Phase 2 desk missing carrier batch payout export');
assert.ok(phase3Src.includes('PARTY_STATEMENTS'), 'Phase 3 desk missing Shipper/Carrier statements tab');
assert.ok(phase3Src.includes('TIEOUT'), 'Phase 3 desk missing Sub-Ledger vs GL tie-out tab');
assert.ok(phase3Src.includes('formatAuditPayloadDiff'), 'Phase 3 desk missing Before/After audit diff viewer');
assert.ok(phase3Src.includes('actor_user_id'), 'Phase 3 desk missing actor_user_id audit filter');
assert.ok(phase3Src.includes('3-Step Fiscal Year Close Stepper'), 'Phase 3 desk missing 3-step close stepper');

// 5b. Wave 3 Recurring & Auto-Reversing Drawer (SoD preserved, blocks 1010/1100/2000/2100)
assert.ok(recurringDrawerSrc.includes('/v2/accounting/recurring-schedules'), 'Recurring drawer missing API route');
assert.ok(recurringDrawerSrc.includes('/run-due'), 'Recurring drawer missing run-due trigger');
assert.ok(recurringDrawerSrc.includes('1010') && recurringDrawerSrc.includes('2100'), 'Recurring drawer must guard restricted accounts');
assert.ok(!recurringDrawerSrc.includes('skipApprovalCheck'), 'Recurring drawer must NEVER contain skipApprovalCheck');
assert.ok(!recurringDrawerSrc.includes('/journals/post'), 'Recurring drawer must NOT bypass SoD via /journals/post');

// 5c. Wave 4 Treasury Vaults, Encrypted Gateways & Payout Modal
for (const prov of ['KURAIMI', 'QUTAIBI', 'JAWALI', 'FLOSAK', 'JEEB', 'ONECASH']) {
  assert.ok(treasuryDrawerSrc.includes(prov), `Treasury drawer missing Yemen/GCC provider '${prov}'`);
}
assert.ok(treasuryDrawerSrc.includes('/v2/accounting/payment-gateways'), 'Treasury drawer missing payment-gateways route');
assert.ok(!treasuryDrawerSrc.includes('showSecret'), 'Treasury drawer must NEVER expose plaintext secret toggle');
assert.ok(payoutModalSrc.includes('FUEL_ADVANCE') && payoutModalSrc.includes('4000'), 'Payout modal missing 40% fuel-advance cap check');
assert.ok(phase2Src.includes('TreasuryVaultAndGatewayDrawer') && phase2Src.includes('GatewayPayoutModal'), 'Phase 2 desk must mount Wave 4 drawer and payout modal');

// 6. Pure helper tests: Batch Voucher PDF HTML & CSV/XLSX Journal Import Parser
const batchHtml = buildBatchVouchersPrintHtml({
  locale: 'en',
  vouchers: [
    {
      id: 'v-1',
      entryNumber: 'JE-2026-0001',
      postedAt: '2026-06-15T10:00:00Z',
      status: 'POSTED',
      referenceType: 'ESCROW_FUND',
      referenceId: 'SHP-1',
      descriptionEn: '=HYPERLINK("http://evil")',
      descriptionAr: 'تمويل الضمان',
      totalDebitCents: 100000,
      totalCreditCents: 100000,
      lines: [
        { accountCode: '1010', accountNameEn: 'Escrow Trust Cash', accountNameAr: 'نقد الضمان', debitCents: 100000, creditCents: 0, corridorCode: 'ADE-RUH' },
        { accountCode: '2100', accountNameEn: 'Escrow Liability', accountNameAr: 'التزام الضمان', debitCents: 0, creditCents: 100000 },
      ],
    },
    {
      id: 'v-2',
      entryNumber: 'JE-2026-0002',
      postedAt: '2026-06-16T10:00:00Z',
      status: 'POSTED',
      referenceType: 'MANUAL_JOURNAL',
      referenceId: 'MAN-2',
      descriptionEn: 'Fuel accrual',
      descriptionAr: 'استحقاق وقود',
      totalDebitCents: 5000,
      totalCreditCents: 5000,
      lines: [
        { accountCode: '5010', accountNameEn: 'Linehaul Cost', accountNameAr: 'تكلفة النقل', debitCents: 5000, creditCents: 0 },
        { accountCode: '2000', accountNameEn: 'Carrier Payables', accountNameAr: 'ذمم الناقلين', debitCents: 0, creditCents: 5000 },
      ],
    },
  ],
});
assert.ok(batchHtml.includes('JE-2026-0001') && batchHtml.includes('JE-2026-0002'), 'Batch PDF must include all selected vouchers');
assert.ok(batchHtml.includes('page-break'), 'Batch PDF must insert page breaks between vouchers');
assert.ok(batchHtml.includes("&#39;=HYPERLINK"), 'Batch PDF must neutralize formula-injection cells');

const parsedOk = parseJournalImportRows([
  { account_code: '5010', debit_usd: '125.50', credit_usd: '0', memo: '=SUM(A1)', corridor_code: 'ade-ruh', tender_ref: 'TND-1' },
  { account_code: '2000', debit_usd: '0', credit_usd: '125.50', memo: 'Carrier accrual', corridor_code: 'ade-ruh', tender_ref: 'TND-1' },
]);
assert.equal(parsedOk.errors.length, 0);
assert.equal(parsedOk.isBalanced, true);
assert.equal(parsedOk.totalDebitCents, 12550);
assert.equal(parsedOk.lines[0].corridor_code, 'ADE-RUH');
assert.ok(parsedOk.lines[0].memo?.startsWith("'="), 'CSV parser must sanitize formula-injection memos');

const parsedBad = parseJournalImportRows([
  { account_code: '1000', debit_usd: '100', credit_usd: '0', truck_id: 'not-a-uuid' },
  { account_code: '3000', debit_usd: '0', credit_usd: '50' },
]);
assert.equal(parsedBad.isBalanced, false);
assert.ok(parsedBad.errors.some((e) => e.includes('truck_id must be a valid UUID')));

console.log('PASS: Phase 7 Waves 1 & 2 (obsidian/amber theme, batch PDF, CSV/XLSX wizard, tie-out, statements, audit diff) verified');
