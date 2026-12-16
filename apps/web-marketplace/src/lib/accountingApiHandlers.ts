import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { JournalLineSpec, PostedJournalEntry } from '@trucker-os/shared-contracts';
import { getRequestUser } from './adminRbac';
import { dispatchPlatformNotification } from './commsEngine';
import { getStore } from './mockStore';
import { findShipmentByAnyIdentifier } from './operationsEngine';

export interface CanonicalGlAccount {
  code: string;
  category: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  nameEn: string;
  nameAr: string;
}

export const CANONICAL_CHART_OF_ACCOUNTS: CanonicalGlAccount[] = [
  { code: '1010', category: 'ASSET', nameEn: 'Operating Cash', nameAr: 'النقد التشغيلي' },
  { code: '1020', category: 'ASSET', nameEn: 'Marketplace Escrow / Clearing', nameAr: 'حساب الضمان والتقاص' },
  { code: '1100', category: 'ASSET', nameEn: 'AR Shippers', nameAr: 'ذمم الشاحنين المدينة' },
  { code: '1150', category: 'ASSET', nameEn: 'Fuel Advances Receivable (40% Cap)', nameAr: 'سلف وقود الناقلين المدينة' },
  { code: '2010', category: 'LIABILITY', nameEn: 'AP Carriers', nameAr: 'ذمم الناقلين الدائنة' },
  { code: '4010', category: 'REVENUE', nameEn: 'Brokerage Revenue', nameAr: 'إيرادات الوساطة المدارة' },
  { code: '4020', category: 'REVENUE', nameEn: 'Marketplace SaaS Take-Rate Revenue', nameAr: 'إيرادات عمولة السوق SaaS' },
  { code: '4030', category: 'REVENUE', nameEn: 'QuickPay Fee Revenue (2.5%)', nameAr: 'إيرادات رسوم السداد السريع' },
  { code: '5010', category: 'EXPENSE', nameEn: 'Purchased Transportation Cost', nameAr: 'تكلفة النقل المشتراة' },
];

const GL_MAP = new Map(CANONICAL_CHART_OF_ACCOUNTS.map((a) => [a.code, a]));

function resolveAccountMeta(code: string): CanonicalGlAccount {
  return (
    GL_MAP.get(code) || {
      code,
      category: code.startsWith('1')
        ? 'ASSET'
        : code.startsWith('2')
          ? 'LIABILITY'
          : code.startsWith('4')
            ? 'REVENUE'
            : 'EXPENSE',
      nameEn: `GL ${code}`,
      nameAr: `حساب ${code}`,
    }
  );
}

export function validateDoubleEntryLines(rawLines: unknown[]): {
  ok: boolean;
  totalDebitCents: number;
  totalCreditCents: number;
  lines: JournalLineSpec[];
  errors: string[];
} {
  const errors: string[] = [];
  const lines: JournalLineSpec[] = [];
  let totalDebitCents = 0;
  let totalCreditCents = 0;

  if (!Array.isArray(rawLines) || rawLines.length < 2) {
    return {
      ok: false,
      totalDebitCents: 0,
      totalCreditCents: 0,
      lines: [],
      errors: ['At least 2 journal lines are required for double-entry accounting.'],
    };
  }

  rawLines.forEach((raw, idx) => {
    const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const code = String(row.account_code ?? row.accountCode ?? '').trim();
    const debit = Number(row.debit_cents ?? row.debitCents ?? 0);
    const credit = Number(row.credit_cents ?? row.creditCents ?? 0);

    if (!code) {
      errors.push(`Line ${idx + 1}: account_code is required.`);
      return;
    }
    if (!Number.isSafeInteger(debit) || debit < 0 || !Number.isSafeInteger(credit) || credit < 0) {
      errors.push(`Line ${idx + 1} (${code}): debit_cents and credit_cents must be non-negative safe integers.`);
      return;
    }
    if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
      errors.push(`Line ${idx + 1} (${code}): must have either debit_cents > 0 OR credit_cents > 0.`);
      return;
    }

    const meta = resolveAccountMeta(code);
    totalDebitCents += debit;
    totalCreditCents += credit;
    lines.push({
      accountCode: meta.code,
      accountNameEn: meta.nameEn,
      accountNameAr: meta.nameAr,
      debitCents: debit,
      creditCents: credit,
      memoEn: String(row.memo ?? row.memoEn ?? '').trim() || undefined,
      memoAr: String(row.memoAr ?? row.memo ?? '').trim() || undefined,
    });
  });

  if (totalDebitCents <= 0) {
    errors.push('Total journal debits must be greater than zero.');
  }
  if (totalDebitCents !== totalCreditCents) {
    errors.push(
      `Unbalanced double-entry journal rejected: SUM(debit_cents)=${totalDebitCents} != SUM(credit_cents)=${totalCreditCents}.`
    );
  }

  return {
    ok: errors.length === 0,
    totalDebitCents,
    totalCreditCents,
    lines,
    errors,
  };
}

export async function handleAccountingGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for accounting endpoints.' },
      { status: 401 }
    );
  }
  const sub = path.slice(1).join('/');
  const store = getStore();

  if (sub === 'chart-of-accounts') {
    return NextResponse.json({
      accounts: CANONICAL_CHART_OF_ACCOUNTS,
      count: CANONICAL_CHART_OF_ACCOUNTS.length,
    });
  }

  if (sub === 'overview') {
    const accountTotals = new Map<string, { debitCents: number; creditCents: number }>();
    for (const acc of CANONICAL_CHART_OF_ACCOUNTS) {
      accountTotals.set(acc.code, { debitCents: 0, creditCents: 0 });
    }
    for (const entry of store.journalEntries) {
      for (const line of entry.lines) {
        const cur = accountTotals.get(line.accountCode) || { debitCents: 0, creditCents: 0 };
        cur.debitCents += line.debitCents;
        cur.creditCents += line.creditCents;
        accountTotals.set(line.accountCode, cur);
      }
    }

    const trialBalance = CANONICAL_CHART_OF_ACCOUNTS.map((acc) => {
      const t = accountTotals.get(acc.code) || { debitCents: 0, creditCents: 0 };
      return {
        ...acc,
        debitCents: t.debitCents,
        creditCents: t.creditCents,
        netCents: t.debitCents - t.creditCents,
      };
    });

    const totalDebitCents = store.journalEntries.reduce((s, j) => s + j.totalDebitCents, 0);
    const totalCreditCents = store.journalEntries.reduce((s, j) => s + j.totalCreditCents, 0);

    return NextResponse.json({
      accounts: CANONICAL_CHART_OF_ACCOUNTS,
      trialBalance,
      journals: store.journalEntries.slice(0, 40),
      totals: {
        totalDebitCents,
        totalCreditCents,
        imbalanceCents: totalDebitCents - totalCreditCents,
        isBalanced: totalDebitCents === totalCreditCents,
        entriesCount: store.journalEntries.length,
      },
    });
  }

  return NextResponse.json({ detail: `Unknown accounting GET route: /api/v2/${path.join('/')}` }, { status: 404 });
}

export async function handleAccountingPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const store = getStore();
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for accounting endpoints.' },
      { status: 401 }
    );
  }

  if (sub === 'journals/validate' || sub === 'journals/post') {
    const validation = validateDoubleEntryLines(Array.isArray(body.lines) ? body.lines : []);
    if (!validation.ok) {
      return NextResponse.json(
        {
          is_balanced: false,
          total_debit_cents: validation.totalDebitCents,
          total_credit_cents: validation.totalCreditCents,
          detail: validation.errors.join(' '),
          errors: validation.errors,
        },
        { status: 422 }
      );
    }

    if (sub === 'journals/validate') {
      return NextResponse.json({
        is_balanced: true,
        total_debit_cents: validation.totalDebitCents,
        total_credit_cents: validation.totalCreditCents,
        line_count: validation.lines.length,
        lines: validation.lines,
      });
    }

    const entry: PostedJournalEntry = {
      id: `je-${crypto.randomUUID().slice(0, 8)}`,
      entryNumber: `JE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      referenceType: 'MANUAL_ADJUSTMENT',
      referenceId: String(body.reference_id || body.shipment_ref || 'MANUAL'),
      descriptionEn: String(body.description_en || 'Balanced US GAAP Journal Entry'),
      descriptionAr: String(body.description_ar || 'قيد محاسبي متوازن'),
      totalDebitCents: validation.totalDebitCents,
      totalCreditCents: validation.totalCreditCents,
      isBalanced: true,
      postedByName: user ? user.full_name_en || user.full_name_ar : 'Treasury Desk',
      postedByRole: user?.active_role || 'ACCOUNTANT',
      postedAt: new Date().toISOString(),
      lines: validation.lines,
    };
    store.journalEntries.unshift(entry);
    dispatchPlatformNotification({
      recipientTenantId: user.tenant_id,
      recipientTenantSlug: user.tenant_slug,
      actorUserId: user.id,
      idempotencyKey: `acct-je:${entry.id}`,
      category: 'ESCROW_SETTLEMENT',
      priority: 'NORMAL',
      titleEn: `Balanced Journal Posted — ${entry.entryNumber}`,
      titleAr: `تم ترحيل قيد محاسبي متوازن — ${entry.entryNumber}`,
      bodyEn: `${entry.descriptionEn} ($${(entry.totalDebitCents / 100).toFixed(2)})`,
      bodyAr: `${entry.descriptionAr} ($${(entry.totalDebitCents / 100).toFixed(2)})`,
      deepLink: `/shipper-portal?tab=ESCROW_LEDGER&entityId=${encodeURIComponent(entry.id)}`,
      source: {
        href: `/shipper-portal?tab=ESCROW_LEDGER&entityId=${encodeURIComponent(entry.id)}`,
        portal: 'shipper-portal',
        tab: 'ESCROW_LEDGER',
        entityType: 'JOURNAL_ENTRY',
        entityId: entry.id,
        labelEn: `Escrow Ledger · ${entry.entryNumber}`,
        labelAr: `دفتر الضمان والتسويات · ${entry.entryNumber}`,
      },
      channels: ['IN_APP', 'EMAIL'],
      emailTemplate: 'INVOICE_PAYOUT',
    });
    return NextResponse.json({ ok: true, is_balanced: true, journal_entry: entry }, { status: 201 });
  }

  if (sub === 'actions') {
    const actionType = String(body.action_type ?? body.actionType ?? 'ESCROW_HOLD').toUpperCase();
    const shipmentRef = String(body.shipment_ref ?? body.shipmentRef ?? 'TRK-GCC-2026-1002').trim();
    const grossCents = Math.round(Number(body.gross_amount_cents ?? body.grossAmountCents ?? 0));
    if (!Number.isSafeInteger(grossCents) || grossCents <= 0) {
      return NextResponse.json({ detail: 'Positive integer gross_amount_cents is required.' }, { status: 400 });
    }

    const commissionBps = Math.max(0, Math.min(3500, Math.round(Number(body.commission_bps ?? 350))));
    const fuelPct = Number(body.fuel_advance_pct ?? 40);
    const fuelDeduction = Math.max(0, Math.round(Number(body.fuel_advance_deduction_cents ?? 0)));
    const quickpayFeeBps = Math.max(0, Math.min(1000, Math.round(Number(body.quickpay_fee_bps ?? 250))));

    let rawLines: { account_code: string; debit_cents: number; credit_cents: number; memo: string }[] = [];
    let refType: PostedJournalEntry['referenceType'] = 'ESCROW_FUND';
    let descEn = '';
    let descAr = '';

    if (actionType === 'ESCROW_HOLD') {
      refType = 'ESCROW_FUND';
      descEn = `Escrow hold & funding locked on 1020 for ${shipmentRef}`;
      descAr = `حجز وتمويل الضمان المالي على حساب 1020 للشحنة ${shipmentRef}`;
      rawLines = [
        { account_code: '1020', debit_cents: grossCents, credit_cents: 0, memo: `Escrow hold for ${shipmentRef}` },
        { account_code: '1010', debit_cents: 0, credit_cents: grossCents, memo: `Cash funded into escrow (${shipmentRef})` },
      ];
    } else if (actionType === 'ESCROW_RELEASE') {
      refType = 'ESCROW_SETTLEMENT';
      const feeCents = Math.floor((grossCents * commissionBps) / 10_000);
      const safeFuelDed = Math.min(fuelDeduction, grossCents - feeCents);
      const carrierApCents = grossCents - feeCents - safeFuelDed;
      descEn = `Escrow release for ${shipmentRef} (${(commissionBps / 100).toFixed(2)}% take-rate on 4020)`;
      descAr = `تحرير الضمان للشحنة ${shipmentRef} (عمولة ${(commissionBps / 100).toFixed(2)}% على 4020)`;
      rawLines = [
        { account_code: '1020', debit_cents: grossCents, credit_cents: 0, memo: `Release escrow for ${shipmentRef}` },
        { account_code: '4020', debit_cents: 0, credit_cents: feeCents, memo: `Marketplace SaaS take-rate (${(commissionBps / 100).toFixed(2)}%)` },
        { account_code: '2010', debit_cents: 0, credit_cents: carrierApCents, memo: `Carrier AP payable (${shipmentRef})` },
      ];
      if (safeFuelDed > 0) {
        rawLines.push({ account_code: '1150', debit_cents: 0, credit_cents: safeFuelDed, memo: 'Recover carrier fuel advance' });
      }
    } else if (actionType === 'BROKERAGE_ACCRUAL') {
      refType = 'ESCROW_SETTLEMENT';
      const carrierCost = Math.round(Number(body.carrier_cost_cents ?? Math.floor((grossCents * 8500) / 10_000)));
      if (!Number.isSafeInteger(carrierCost) || carrierCost <= 0 || carrierCost >= grossCents) {
        return NextResponse.json({ detail: 'carrier_cost_cents must be positive and below gross_amount_cents.' }, { status: 422 });
      }
      descEn = `Managed brokerage delivery accrual (1100/4010 & 5010/2010) for ${shipmentRef}`;
      descAr = `استحقاق التسليم للوساطة المدارة (1100/4010 و 5010/2010) للشحنة ${shipmentRef}`;
      rawLines = [
        { account_code: '1100', debit_cents: grossCents, credit_cents: 0, memo: `AR Shipper (${shipmentRef})` },
        { account_code: '4010', debit_cents: 0, credit_cents: grossCents, memo: `Brokerage Revenue (${shipmentRef})` },
        { account_code: '5010', debit_cents: carrierCost, credit_cents: 0, memo: `Purchased Transportation Cost (${shipmentRef})` },
        { account_code: '2010', debit_cents: 0, credit_cents: carrierCost, memo: `AP Carrier (${shipmentRef})` },
      ];
    } else if (actionType === 'FUEL_ADVANCE') {
      if (!Number.isFinite(fuelPct) || fuelPct <= 0 || fuelPct > 40) {
        return NextResponse.json(
          { detail: 'Fuel advance cannot exceed the strict 40% cap of the gross freight rate.' },
          { status: 422 }
        );
      }
      refType = 'FUEL_ADVANCE';
      const advCents = Math.floor((grossCents * fuelPct) / 100);
      descEn = `Carrier fuel advance (${fuelPct}% <= 40% cap) for ${shipmentRef}`;
      descAr = `سلفة وقود الناقل (${fuelPct}% ضمن حد 40%) للشحنة ${shipmentRef}`;
      rawLines = [
        { account_code: '1150', debit_cents: advCents, credit_cents: 0, memo: `Fuel advance receivable (${fuelPct}%)` },
        { account_code: '1010', debit_cents: 0, credit_cents: advCents, memo: `Operating cash disbursed (${shipmentRef})` },
      ];
    } else if (actionType === 'QUICKPAY_PAYOUT') {
      refType = 'ESCROW_SETTLEMENT';
      const qpFee = Math.floor((grossCents * quickpayFeeBps) / 10_000);
      const netCash = grossCents - qpFee;
      descEn = `48h QuickPay payout (${(quickpayFeeBps / 100).toFixed(2)}% fee on 4030) for ${shipmentRef}`;
      descAr = `صرف QuickPay خلال 48 ساعة (رسوم ${(quickpayFeeBps / 100).toFixed(2)}% على 4030) للشحنة ${shipmentRef}`;
      rawLines = [
        { account_code: '2010', debit_cents: grossCents, credit_cents: 0, memo: `Clear Carrier AP (${shipmentRef})` },
        { account_code: '4030', debit_cents: 0, credit_cents: qpFee, memo: `QuickPay Fee Revenue (${(quickpayFeeBps / 100).toFixed(2)}%)` },
        { account_code: '1010', debit_cents: 0, credit_cents: netCash, memo: `48h QuickPay cash payout (${shipmentRef})` },
      ];
    } else {
      return NextResponse.json({ detail: `Unsupported accounting action_type: ${actionType}` }, { status: 400 });
    }

    const validation = validateDoubleEntryLines(rawLines);
    if (!validation.ok) {
      return NextResponse.json({ detail: validation.errors.join(' ') }, { status: 422 });
    }

    const entry: PostedJournalEntry = {
      id: `je-${crypto.randomUUID().slice(0, 8)}`,
      entryNumber: `JE-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      referenceType: refType,
      referenceId: shipmentRef,
      descriptionEn: descEn,
      descriptionAr: descAr,
      totalDebitCents: validation.totalDebitCents,
      totalCreditCents: validation.totalCreditCents,
      isBalanced: true,
      postedByName: user ? user.full_name_en || user.full_name_ar : 'Control Tower Treasury',
      postedByRole: user?.active_role || 'ACCOUNTANT',
      postedAt: new Date().toISOString(),
      lines: validation.lines,
    };
    store.journalEntries.unshift(entry);

    const linkedShipment = findShipmentByAnyIdentifier(shipmentRef);
    const targetHref = linkedShipment
      ? `/shipments/${linkedShipment.id}?section=escrow&entityId=${encodeURIComponent(entry.id)}`
      : `/shipper-portal?tab=ESCROW_LEDGER&entityId=${encodeURIComponent(entry.id)}`;
    dispatchPlatformNotification({
      recipientTenantSlug:
        linkedShipment?.assignedCarrierSlug || linkedShipment?.shipperSlug || user.tenant_slug,
      actorUserId: user.id,
      idempotencyKey: `acct-action:${actionType}:${entry.id}`,
      category: actionType === 'FUEL_ADVANCE' ? 'FUEL_ADVANCE' : 'ESCROW_SETTLEMENT',
      priority: 'HIGH',
      titleEn: `${actionType.replace(/_/g, ' ')} Posted — ${shipmentRef}`,
      titleAr: `ترحيل تسوية وسند محاسبي (${entry.entryNumber}) — ${shipmentRef}`,
      bodyEn: `${descEn} · Amount $${(grossCents / 100).toFixed(2)}`,
      bodyAr: `${descAr} · المبلغ $${(grossCents / 100).toFixed(2)}`,
      deepLink: targetHref,
      operationId: linkedShipment?.id,
      source: {
        href: targetHref,
        portal: linkedShipment ? 'shipments' : 'shipper-portal',
        tab: linkedShipment ? undefined : 'ESCROW_LEDGER',
        section: 'escrow',
        entityType: 'ESCROW_SETTLEMENT',
        entityId: entry.id,
        operationId: linkedShipment?.id,
        labelEn: `Escrow & Sanad · ${shipmentRef}`,
        labelAr: `الضمان والسند · ${shipmentRef}`,
      },
      channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
      emailTemplate: 'INVOICE_PAYOUT',
    });

    return NextResponse.json(
      {
        ok: true,
        action_type: actionType,
        is_balanced: true,
        total_debit_cents: validation.totalDebitCents,
        total_credit_cents: validation.totalCreditCents,
        journal_entry: entry,
      },
      { status: 201 }
    );
  }

  return NextResponse.json({ detail: `Unknown accounting POST route: /api/v2/${path.join('/')}` }, { status: 404 });
}
