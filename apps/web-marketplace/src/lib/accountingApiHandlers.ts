import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  isAccountingActionAllowedForTenant,
  resolveTenantBillingFinanceProfile,
  type JournalLineSpec,
  type PostedJournalEntry,
} from '@trucker-os/shared-contracts';
import { getRequestUser } from './adminRbac';
import { dispatchPlatformNotification } from './commsEngine';
import { findShipmentByAnyIdentifier } from './operationsEngine';
import { pgFetchAccountingOverview, pgPostAccountingJournal } from './pgPlatformBridge';

export interface CanonicalGlAccount {
  code: string;
  category: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  nameEn: string;
  nameAr: string;
}

export const CANONICAL_CHART_OF_ACCOUNTS: CanonicalGlAccount[] = [
  { code: '1000', category: 'ASSET', nameEn: 'Operating Cash — USD Treasury', nameAr: 'النقد التشغيلي - الخزينة بالدولار' },
  { code: '1010', category: 'ASSET', nameEn: 'Escrow Trust Cash Account', nameAr: 'حساب أمانة الضمان المالي' },
  { code: '1100', category: 'ASSET', nameEn: 'Accounts Receivable — Shippers', nameAr: 'ذمم مدينة - الشاحنون' },
  { code: '1150', category: 'ASSET', nameEn: 'Carrier Fuel Advances Receivable (40% Cap)', nameAr: 'سلف وقود الناقلين المدينة (سقف 40%)' },
  { code: '1160', category: 'ASSET', nameEn: 'Intercompany Due From Affiliates', nameAr: 'ذمم مدينة بين الشركات الشقيقة' },
  { code: '1190', category: 'ASSET', nameEn: 'Allowance for Expected Credit Losses (ECL)', nameAr: 'مخصص خسائر الائتمان المتوقعة' },
  { code: '1500', category: 'ASSET', nameEn: 'Fleet Trucks & Trailers (PPE)', nameAr: 'أسطول الشاحنات والمقطورات (أصول ثابتة)' },
  { code: '1510', category: 'ASSET', nameEn: 'Warehouses, Yards & Equipment (PPE)', nameAr: 'المستودعات والساحات والمعدات (أصول ثابتة)' },
  { code: '1590', category: 'ASSET', nameEn: 'Accumulated Depreciation — PPE', nameAr: 'مجمع الإهلاك - الأصول الثابتة' },
  { code: '1595', category: 'ASSET', nameEn: 'Accumulated Impairment Loss — PPE', nameAr: 'مجمع خسائر انخفاض القيمة - الأصول الثابتة' },
  { code: '2000', category: 'LIABILITY', nameEn: 'Accounts Payable — Carriers & Drivers', nameAr: 'ذمم دائنة - الناقلون والسائقون' },
  { code: '2050', category: 'LIABILITY', nameEn: 'Intercompany Due To Affiliates', nameAr: 'ذمم دائنة بين الشركات الشقيقة' },
  { code: '2100', category: 'LIABILITY', nameEn: 'Shipper Escrow Deposit Liability', nameAr: 'التزام ودائع ضمان الشاحنين' },
  { code: '2150', category: 'LIABILITY', nameEn: 'Escrow Hold & Dispute Reserve Liability', nameAr: 'احتياطي تجميد الضمان ومراجعة النزاعات' },
  { code: '2200', category: 'LIABILITY', nameEn: 'VAT & Customs Clearing Payable', nameAr: 'ضريبة القيمة المضافة والتخليص الجمركي' },
  { code: '2210', category: 'LIABILITY', nameEn: 'Withholding Tax (WHT) Payable', nameAr: 'ضريبة الاستقطاع المستحقة' },
  { code: '2220', category: 'LIABILITY', nameEn: 'Accrued Driver Payroll & EOSB Indemnity (IAS 19)', nameAr: 'رواتب السائقين ومكافأة نهاية الخدمة المستحقة' },
  { code: '2300', category: 'LIABILITY', nameEn: 'Deferred Subscription Revenue', nameAr: 'إيرادات الاشتراكات المؤجلة' },
  { code: '3000', category: 'EQUITY', nameEn: 'Owner Equity & Retained Earnings', nameAr: 'حقوق الملكية والأرباح المبقاة' },
  { code: '3100', category: 'EQUITY', nameEn: 'Cumulative Translation Adjustment — OCI (IAS 21 CTA)', nameAr: 'احتياطي فروقات ترجمة العملات (IAS 21 CTA)' },
  { code: '4010', category: 'REVENUE', nameEn: 'Managed Brokerage Gross Revenue', nameAr: 'إيرادات الوساطة المدارة الإجمالية' },
  { code: '4020', category: 'REVENUE', nameEn: 'Marketplace Freight Commission Revenue', nameAr: 'إيرادات عمولة سوق الشحن' },
  { code: '4025', category: 'REVENUE', nameEn: 'Direct Truck Rental Platform Revenue', nameAr: 'إيرادات منصة تأجير الشاحنات المباشر' },
  { code: '4030', category: 'REVENUE', nameEn: 'QuickPay Instant Settlement Fee Revenue (2.5%)', nameAr: 'إيرادات رسوم السداد السريع 2.5%' },
  { code: '4035', category: 'REVENUE', nameEn: 'WMS Storage & Fulfillment Revenue', nameAr: 'إيرادات التخزين وإدارة المستودعات' },
  { code: '4040', category: 'REVENUE', nameEn: 'SaaS & White-Label Subscription Revenue', nameAr: 'إيرادات اشتراكات المنصة والعلامة البيضاء' },
  { code: '4090', category: 'REVENUE', nameEn: 'Intercompany Freight & Fleet Revenue', nameAr: 'إيرادات الشحن والأسطول بين الشركات الشقيقة' },
  { code: '4100', category: 'REVENUE', nameEn: 'Realized & Unrealized FX Gain', nameAr: 'أرباح فروقات العملة المحققة وغير المحققة' },
  { code: '4110', category: 'REVENUE', nameEn: 'Gain on Disposal of Fixed Assets', nameAr: 'أرباح استبعاد الأصول الثابتة' },
  { code: '5010', category: 'EXPENSE', nameEn: 'Carrier Linehaul Settlement Cost', nameAr: 'تكلفة تسوية النقل للناقلين' },
  { code: '5020', category: 'EXPENSE', nameEn: 'Customs Duties, Port & Brokerage Clearance Cost', nameAr: 'تكلفة الرسوم الجمركية والموانئ والتخليص' },
  { code: '5090', category: 'EXPENSE', nameEn: 'Intercompany Freight & Fleet Cost', nameAr: 'تكلفة الشحن والأسطول بين الشركات الشقيقة' },
  { code: '5100', category: 'EXPENSE', nameEn: 'FX Conversion & Treasury Spread Expense', nameAr: 'مصروفات فروقات العملة والتحويل' },
  { code: '6100', category: 'EXPENSE', nameEn: 'Payment Gateway & Operations Expense', nameAr: 'مصروفات بوابات الدفع والعمليات' },
  { code: '6200', category: 'EXPENSE', nameEn: 'Depreciation Expense — Fleet & Facilities', nameAr: 'مصروف الإهلاك - الأسطول والمنشآت' },
  { code: '6210', category: 'EXPENSE', nameEn: 'Asset Impairment Loss Expense (IAS 36)', nameAr: 'مصروف انخفاض قيمة الأصول (IAS 36)' },
  { code: '6220', category: 'EXPENSE', nameEn: 'Loss on Disposal of Fixed Assets', nameAr: 'خسائر استبعاد الأصول الثابتة' },
  { code: '6300', category: 'EXPENSE', nameEn: 'Fleet Salaries, Driver Wages & EOSB Expense', nameAr: 'رواتب الأسطول وأجور السائقين ونهاية الخدمة' },
];

export function classifyBudgetVarianceStatus(
  actualCents: number,
  budgetCents: number,
  alertThresholdPct = 85
): { utilizationPct: number; status: 'OK' | 'WARNING' | 'OVER_BUDGET' } {
  if (budgetCents <= 0) {
    return {
      utilizationPct: actualCents > 0 ? 100 : 0,
      status: actualCents > 0 ? 'OVER_BUDGET' : 'OK',
    };
  }
  const utilizationPct = Math.round((actualCents / budgetCents) * 10000) / 100;
  if (utilizationPct > 100) return { utilizationPct, status: 'OVER_BUDGET' };
  if (utilizationPct >= alertThresholdPct) return { utilizationPct, status: 'WARNING' };
  return { utilizationPct, status: 'OK' };
}

const GL_MAP = new Map(CANONICAL_CHART_OF_ACCOUNTS.map((a) => [a.code, a]));

const ACCOUNTING_READ_ROLES = new Set([
  'SUPER_ADMIN',
  'FINANCE_CONTROLLER',
  'ACCOUNTANT',
  'TENANT_ADMIN',
  'SHIPPER_ADMIN',
  'CARRIER_ADMIN',
  'NGO_ADMIN',
  'BROKER_AGENT',
  'WAREHOUSE_ADMIN',
]);

const ACCOUNTING_POST_ROLES = new Set([
  'SUPER_ADMIN',
  'FINANCE_CONTROLLER',
  'ACCOUNTANT',
]);

const TREASURY_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'FINANCE_CONTROLLER']);

export function hasAccountingReadRole(role: string | undefined): boolean {
  return ACCOUNTING_READ_ROLES.has((role || '').trim().toUpperCase());
}

export function hasAccountingPostRole(role: string | undefined): boolean {
  return ACCOUNTING_POST_ROLES.has((role || '').trim().toUpperCase());
}

export function hasTreasuryAdminRole(role: string | undefined): boolean {
  return TREASURY_ADMIN_ROLES.has((role || '').trim().toUpperCase());
}

function mintInternalAccountingJwt(user: {
  id: string;
  email: string;
  role: string;
  tenant_id?: string | null;
  tenant_slug?: string | null;
}): string {
  const secret = (process.env.JWT_SECRET_KEY || '').trim();
  if (secret.length < 16) {
    throw new Error('JWT_SECRET_KEY is required for internal accounting bridge.');
  }
  const now = Math.floor(Date.now() / 1000);
  const b64url = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const sub = isUuid(user.id) ? user.id : crypto.randomUUID();
  const tid = user.tenant_id && isUuid(user.tenant_id) ? user.tenant_id : null;
  const payload = b64url({
    sub,
    role: (user.role || '').toUpperCase(),
    email: user.email,
    tenant_id: tid,
    tenant_slug: (user.tenant_slug || '').toLowerCase(),
    mfa: false,
    iat: now,
    exp: now + 180,
  });
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

async function proxyPhase2AccountingToFastApi(
  req: NextRequest,
  sub: string,
  method: 'GET' | 'POST' | 'PATCH',
  user: { id: string; email: string; role: string; tenant_id?: string | null; tenant_slug?: string | null },
  body?: Record<string, unknown>
): Promise<NextResponse> {
  try {
    const base = (
      process.env.INTERNAL_PYTHON_API_URL?.trim() ||
      process.env.TRUCKER_API_INTERNAL_URL?.trim() ||
      'http://127.0.0.1:18040'
    ).replace(/\/+$/, '');
    const qs = req.nextUrl.search || '';
    const jwtToken = mintInternalAccountingJwt(user);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${jwtToken}`,
    };
    const forwardedSubdomain = req.headers.get('x-trucker-tenant-subdomain')?.trim();
    const forwardedHost = req.headers.get('x-forwarded-host')?.trim() || req.headers.get('host')?.trim();
    const incomingSlug = req.headers.get('x-tenant-slug')?.trim();
    if (forwardedSubdomain) {
      headers['X-Trucker-Tenant-Subdomain'] = forwardedSubdomain;
    }
    if (forwardedHost) {
      headers['X-Forwarded-Host'] = forwardedHost;
    }
    if (user.role !== 'SUPER_ADMIN' && user.tenant_slug) {
      headers['X-Tenant-Slug'] = user.tenant_slug;
    } else if (incomingSlug) {
      headers['X-Tenant-Slug'] = incomingSlug;
    }
    if (method === 'POST' || method === 'PATCH') {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${base}/api/v2/accounting/${sub}${qs}`, {
      method,
      headers,
      body: method === 'POST' || method === 'PATCH' ? JSON.stringify(body || {}) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/csv')) {
      const csvText = await res.text();
      const headersOut: Record<string, string> = { 'Content-Type': contentType };
      const disp = res.headers.get('content-disposition');
      if (disp) headersOut['Content-Disposition'] = disp;
      return new NextResponse(csvText, { status: res.status, headers: headersOut });
    }
    const json = await res.json().catch(() => ({}));
    return NextResponse.json(json, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Accounting backend unreachable.' },
      { status: 503 }
    );
  }
}

function resolveAccountMeta(code: string): CanonicalGlAccount | null {
  return GL_MAP.get(code) || null;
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
    const meta = resolveAccountMeta(code);
    if (!meta) {
      errors.push(`Line ${idx + 1}: unknown GL account_code '${code}'.`);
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

export function buildCanonicalActionLines(params: {
  actionType: string;
  shipmentRef: string;
  grossCents: number;
  commissionBps: number;
  fuelPct: number;
  fuelDeduction: number;
  quickpayFeeBps: number;
  carrierCostCents?: number;
}):
  | {
      ok: true;
      refType: PostedJournalEntry['referenceType'];
      descEn: string;
      descAr: string;
      rawLines: { account_code: string; debit_cents: number; credit_cents: number; memo: string }[];
    }
  | { ok: false; status: number; detail: string } {
  const { actionType, shipmentRef, grossCents, commissionBps, fuelPct, fuelDeduction, quickpayFeeBps } = params;

  if (actionType === 'ESCROW_HOLD') {
    return {
      ok: true,
      refType: 'ESCROW_FUND',
      descEn: `Escrow trust deposit locked (DR 1010 / CR 2100) for ${shipmentRef}`,
      descAr: `حجز وتمويل وديعة الضمان (مدين 1010 / دائن 2100) للشحنة ${shipmentRef}`,
      rawLines: [
        { account_code: '1010', debit_cents: grossCents, credit_cents: 0, memo: `Escrow trust cash received for ${shipmentRef}` },
        { account_code: '2100', debit_cents: 0, credit_cents: grossCents, memo: `Shipper escrow deposit liability (${shipmentRef})` },
      ],
    };
  }

  if (actionType === 'ESCROW_RELEASE') {
    const feeCents = Math.floor((grossCents * commissionBps) / 10_000);
    const safeFuelDed = Math.min(fuelDeduction, grossCents - feeCents);
    const carrierApCents = grossCents - feeCents - safeFuelDed;
    const rawLines: { account_code: string; debit_cents: number; credit_cents: number; memo: string }[] = [
      { account_code: '2100', debit_cents: grossCents, credit_cents: 0, memo: `Clear shipper escrow liability for ${shipmentRef}` },
    ];
    if (feeCents > 0) {
      rawLines.push({
        account_code: '4020',
        debit_cents: 0,
        credit_cents: feeCents,
        memo: `Marketplace freight commission (${(commissionBps / 100).toFixed(2)}%)`,
      });
    }
    if (carrierApCents > 0) {
      rawLines.push({
        account_code: '2000',
        debit_cents: 0,
        credit_cents: carrierApCents,
        memo: `Carrier AP payable (${shipmentRef})`,
      });
    }
    if (safeFuelDed > 0) {
      rawLines.push({
        account_code: '1150',
        debit_cents: 0,
        credit_cents: safeFuelDed,
        memo: 'Recover carrier fuel advance',
      });
    }
    return {
      ok: true,
      refType: 'ESCROW_SETTLEMENT',
      descEn: `Escrow release clearing 2100 for ${shipmentRef} (${(commissionBps / 100).toFixed(2)}% commission on 4020)`,
      descAr: `تحرير الضمان وإغلاق التزام 2100 للشحنة ${shipmentRef} (عمولة ${(commissionBps / 100).toFixed(2)}% على 4020)`,
      rawLines,
    };
  }

  if (actionType === 'BROKERAGE_ACCRUAL') {
    const carrierCost =
      params.carrierCostCents !== undefined
        ? Math.round(params.carrierCostCents)
        : Math.floor((grossCents * 8500) / 10_000);
    if (!Number.isSafeInteger(carrierCost) || carrierCost <= 0 || carrierCost >= grossCents) {
      return {
        ok: false,
        status: 422,
        detail: 'carrier_cost_cents must be positive and below gross_amount_cents.',
      };
    }
    return {
      ok: true,
      refType: 'ESCROW_SETTLEMENT',
      descEn: `Managed brokerage delivery accrual (1100/4010 & 5010/2000) for ${shipmentRef}`,
      descAr: `استحقاق التسليم للوساطة المدارة (1100/4010 و 5010/2000) للشحنة ${shipmentRef}`,
      rawLines: [
        { account_code: '1100', debit_cents: grossCents, credit_cents: 0, memo: `AR Shipper (${shipmentRef})` },
        { account_code: '4010', debit_cents: 0, credit_cents: grossCents, memo: `Managed Brokerage Revenue (${shipmentRef})` },
        { account_code: '5010', debit_cents: carrierCost, credit_cents: 0, memo: `Carrier Linehaul Cost (${shipmentRef})` },
        { account_code: '2000', debit_cents: 0, credit_cents: carrierCost, memo: `AP Carrier (${shipmentRef})` },
      ],
    };
  }

  if (actionType === 'FUEL_ADVANCE') {
    if (!Number.isFinite(fuelPct) || fuelPct <= 0 || fuelPct > 40) {
      return {
        ok: false,
        status: 422,
        detail: 'Fuel advance cannot exceed the strict 40% cap of the gross freight rate.',
      };
    }
    const advCents = Math.floor((grossCents * fuelPct) / 100);
    return {
      ok: true,
      refType: 'FUEL_ADVANCE',
      descEn: `Carrier fuel advance (${fuelPct}% <= 40% cap) for ${shipmentRef}`,
      descAr: `سلفة وقود الناقل (${fuelPct}% ضمن حد 40%) للشحنة ${shipmentRef}`,
      rawLines: [
        { account_code: '1150', debit_cents: advCents, credit_cents: 0, memo: `Fuel advance receivable (${fuelPct}%)` },
        { account_code: '1010', debit_cents: 0, credit_cents: advCents, memo: `Escrow trust cash disbursed (${shipmentRef})` },
      ],
    };
  }

  if (actionType === 'QUICKPAY_PAYOUT') {
    const qpFee = Math.floor((grossCents * quickpayFeeBps) / 10_000);
    const netCash = grossCents - qpFee;
    const rawLines: { account_code: string; debit_cents: number; credit_cents: number; memo: string }[] = [
      { account_code: '2000', debit_cents: grossCents, credit_cents: 0, memo: `Clear Carrier AP (${shipmentRef})` },
    ];
    if (qpFee > 0) {
      rawLines.push({
        account_code: '4030',
        debit_cents: 0,
        credit_cents: qpFee,
        memo: `QuickPay Fee Revenue (${(quickpayFeeBps / 100).toFixed(2)}%)`,
      });
    }
    if (netCash > 0) {
      rawLines.push({
        account_code: '1010',
        debit_cents: 0,
        credit_cents: netCash,
        memo: `48h QuickPay cash disbursement (${shipmentRef})`,
      });
    }
    return {
      ok: true,
      refType: 'ESCROW_SETTLEMENT',
      descEn: `48h QuickPay payout (${(quickpayFeeBps / 100).toFixed(2)}% fee on 4030) for ${shipmentRef}`,
      descAr: `صرف QuickPay خلال 48 ساعة (رسوم ${(quickpayFeeBps / 100).toFixed(2)}% على 4030) للشحنة ${shipmentRef}`,
      rawLines,
    };
  }

  return { ok: false, status: 400, detail: `Unsupported accounting action_type: ${actionType}` };
}

export async function handleAccountingGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for accounting endpoints.' },
      { status: 401 }
    );
  }
  if (!hasAccountingReadRole(user.role)) {
    return NextResponse.json(
      { detail: `Forbidden: Role '${user.role}' is not authorized to read accounting ledgers.` },
      { status: 403 }
    );
  }

  const sub = path.slice(1).join('/');
  const isSuper = user.role === 'SUPER_ADMIN';
  const requestedTenantId = req.nextUrl.searchParams.get('tenant_id');
  const requestedTenantSlug = (
    req.nextUrl.searchParams.get('tenant_slug') ||
    req.headers.get('x-tenant-slug') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!isSuper && requestedTenantId && requestedTenantId !== user.tenant_id) {
    return NextResponse.json(
      {
        code: 'CROSS_TENANT_ACCOUNTING_FORBIDDEN',
        detail: 'Forbidden: Cross-tenant accounting read blocked.',
      },
      { status: 403 }
    );
  }
  if (
    !isSuper &&
    requestedTenantSlug &&
    user.tenant_slug &&
    requestedTenantSlug !== user.tenant_slug.toLowerCase()
  ) {
    return NextResponse.json(
      {
        code: 'CROSS_TENANT_ACCOUNTING_FORBIDDEN',
        detail: 'Forbidden: Cross-tenant accounting slug read blocked.',
      },
      { status: 403 }
    );
  }
  const scopedTenantId = isSuper ? requestedTenantId || null : user.tenant_id || null;

  if (sub === 'chart-of-accounts') {
    const pg = await pgFetchAccountingOverview({
      tenantId: scopedTenantId,
      tenantSlug: isSuper ? null : user.tenant_slug,
      limit: 1,
    });
    if (pg.ok && pg.data.accounts.length > 0) {
      return NextResponse.json({
        accounts: pg.data.accounts,
        count: pg.data.accounts.length,
      });
    }
    return NextResponse.json({
      accounts: CANONICAL_CHART_OF_ACCOUNTS,
      count: CANONICAL_CHART_OF_ACCOUNTS.length,
    });
  }

  if (sub === 'overview' || sub === 'trial-balance') {
    const pg = await pgFetchAccountingOverview({
      tenantId: scopedTenantId,
      tenantSlug: isSuper ? null : user.tenant_slug,
      limit: sub === 'trial-balance' ? 1 : 40,
    });
    if (!pg.ok) {
      return NextResponse.json({ detail: pg.detail }, { status: pg.status });
    }
    if (sub === 'trial-balance') {
      return NextResponse.json({
        trialBalance: pg.data.trialBalance,
        totals: pg.data.totals,
        isBalanced: pg.data.totals.isBalanced,
      });
    }
    return NextResponse.json(pg.data);
  }

  if (
    sub === 'income-statement' ||
    sub.startsWith('ar/') ||
    sub.startsWith('ap/') ||
    sub.startsWith('bank/') ||
    sub.startsWith('fx/') ||
    sub.startsWith('tax/') ||
    sub.startsWith('close/') ||
    sub.startsWith('reports/') ||
    sub.startsWith('statements/') ||
    sub.startsWith('reconciliation/') ||
    sub === 'recurring-schedules' ||
    sub.startsWith('recurring-schedules/') ||
    sub === 'payment-gateways' ||
    sub.startsWith('payment-gateways/') ||
    sub === 'cost-centers' ||
    sub.startsWith('cost-centers/') ||
    sub === 'budgets' ||
    sub.startsWith('budgets/') ||
    sub === 'assets' ||
    sub.startsWith('assets/') ||
    sub.startsWith('consolidation/') ||
    sub.startsWith('outbox/') ||
    sub === 'policies/approval' ||
    sub === 'audit-logs' ||
    sub === 'journals/pending-approval' ||
    sub === 'maker-checker/proposals' ||
    /^journals\/[0-9a-f-]{36}$/i.test(sub)
  ) {
    if (
      (sub === 'audit-logs' ||
        sub === 'journals/pending-approval' ||
        sub === 'maker-checker/proposals' ||
        sub.startsWith('outbox/')) &&
      !hasAccountingPostRole(user.role)
    ) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${user.role}' cannot access '${sub}'.` },
        { status: 403 }
      );
    }
    if (sub === 'payment-gateways' && !hasTreasuryAdminRole(user.role)) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${user.role}' cannot inspect payment gateway configurations.` },
        { status: 403 }
      );
    }
    return proxyPhase2AccountingToFastApi(req, sub, 'GET', user);
  }

  return NextResponse.json(
    { detail: `Unknown accounting GET route: /api/v2/${path.join('/')}` },
    { status: 404 }
  );
}

export async function handleAccountingPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for accounting endpoints.' },
      { status: 401 }
    );
  }

  if (sub === 'journals/validate') {
    if (!hasAccountingReadRole(user.role)) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${user.role}' cannot validate accounting journals.` },
        { status: 403 }
      );
    }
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
    return NextResponse.json({
      is_balanced: true,
      total_debit_cents: validation.totalDebitCents,
      total_credit_cents: validation.totalCreditCents,
      line_count: validation.lines.length,
      lines: validation.lines,
    });
  }

  const isSuper = user.role === 'SUPER_ADMIN';
  const requestedPostTenantId = String(body.tenant_id || '').trim();
  const requestedPostTenantSlug = String(
    body.tenant_slug || req.headers.get('x-tenant-slug') || ''
  )
    .trim()
    .toLowerCase();
  if (!isSuper && requestedPostTenantId && user.tenant_id && requestedPostTenantId !== user.tenant_id) {
    return NextResponse.json(
      {
        code: 'CROSS_TENANT_ACCOUNTING_FORBIDDEN',
        detail: 'Forbidden: Cross-tenant accounting mutation blocked.',
      },
      { status: 403 }
    );
  }
  if (
    !isSuper &&
    requestedPostTenantSlug &&
    user.tenant_slug &&
    requestedPostTenantSlug !== user.tenant_slug.toLowerCase()
  ) {
    return NextResponse.json(
      {
        code: 'CROSS_TENANT_ACCOUNTING_FORBIDDEN',
        detail: 'Forbidden: Cross-tenant accounting slug mutation blocked.',
      },
      { status: 403 }
    );
  }
  const scopedTenantId = isSuper ? requestedPostTenantId || user.tenant_id || null : user.tenant_id;

  if (sub === 'bank/accounts' && (user.role === 'SHIPPER_ADMIN' || user.role === 'CARRIER_ADMIN' || user.role === 'NGO_ADMIN')) {
    return proxyPhase2AccountingToFastApi(req, sub, 'POST', user, body);
  }

  if (sub !== 'actions' && !hasAccountingPostRole(user.role)) {
    return NextResponse.json(
      { detail: `Forbidden: Role '${user.role}' is not authorized to post accounting entries.` },
      { status: 403 }
    );
  }

  if (sub === 'journals/post') {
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

    const pg = await pgPostAccountingJournal({
      idempotency_key:
        String(req.headers.get('x-idempotency-key') || body.idempotency_key || '').trim() ||
        `manual:${user.id}:${crypto.randomUUID()}`,
      reference_type: 'MANUAL_ADJUSTMENT',
      reference_id: String(body.reference_id || body.shipment_ref || 'MANUAL'),
      description_en: String(body.description_en || 'Balanced US GAAP Journal Entry'),
      description_ar: String(body.description_ar || 'قيد محاسبي متوازن'),
      actor_user_id: user.id,
      actor_name: user.full_name_en || user.full_name_ar,
      actor_role: user.role,
      tenant_id: scopedTenantId,
      tenant_slug: isSuper ? null : user.tenant_slug,
      lines: validation.lines.map((ln) => ({
        account_code: ln.accountCode,
        debit_cents: ln.debitCents,
        credit_cents: ln.creditCents,
        memo: ln.memoEn,
      })),
    });
    if (!pg.ok) {
      return NextResponse.json({ detail: pg.detail }, { status: pg.status });
    }

    const entry = pg.data.journal_entry as PostedJournalEntry;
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
    return NextResponse.json(pg.data, { status: 201 });
  }

  if (sub === 'actions') {
    const billingProfile = resolveTenantBillingFinanceProfile(
      user.tenant_type,
      user.role,
      user.active_role
    );
    if (!billingProfile.canPostAccountingActions) {
      return NextResponse.json(
        {
          code: 'ACCOUNTING_ACTION_ROLE_FORBIDDEN',
          detail: `Forbidden: Role '${user.role}' (${billingProfile.roleClass}) cannot post escrow or settlement actions.`,
        },
        { status: 403 }
      );
    }
    const actionType = String(body.action_type ?? body.actionType ?? 'ESCROW_HOLD').toUpperCase();
    if (!isAccountingActionAllowedForTenant(actionType, user.tenant_type, user.role)) {
      return NextResponse.json(
        {
          code: 'ACCOUNTING_ACTION_TENANT_FORBIDDEN',
          detail: `Forbidden: Accounting action '${actionType}' is not permitted for tenant type '${billingProfile.canonicalType}'.`,
        },
        { status: 403 }
      );
    }
    const shipmentRef = String(body.shipment_ref ?? body.shipmentRef ?? '').trim();
    if (!shipmentRef) {
      return NextResponse.json({ detail: 'Valid shipment_ref is required.' }, { status: 400 });
    }
    const grossCents = Math.round(Number(body.gross_amount_cents ?? body.grossAmountCents ?? 0));
    if (!Number.isSafeInteger(grossCents) || grossCents <= 0) {
      return NextResponse.json({ detail: 'Positive integer gross_amount_cents is required.' }, { status: 400 });
    }

    // Enforce strict 0% humanitarian fee lock for UN_NGO_HUMANITARIAN
    const effectiveCommissionBps = billingProfile.humanitarianZeroFeeLocked
      ? 0
      : Math.max(0, Math.min(3500, Math.round(Number(body.commission_bps ?? billingProfile.platformFeeBps))));

    const built = buildCanonicalActionLines({
      actionType,
      shipmentRef,
      grossCents,
      commissionBps: effectiveCommissionBps,
      fuelPct: Number(body.fuel_advance_pct ?? 40),
      fuelDeduction: Math.max(0, Math.round(Number(body.fuel_advance_deduction_cents ?? 0))),
      quickpayFeeBps: billingProfile.humanitarianZeroFeeLocked
        ? 0
        : Math.max(0, Math.min(1000, Math.round(Number(body.quickpay_fee_bps ?? 250)))),
      carrierCostCents:
        body.carrier_cost_cents !== undefined ? Number(body.carrier_cost_cents) : undefined,
    });
    if (!built.ok) {
      return NextResponse.json({ detail: built.detail }, { status: built.status });
    }

    const validation = validateDoubleEntryLines(built.rawLines);
    if (!validation.ok) {
      return NextResponse.json({ detail: validation.errors.join(' ') }, { status: 422 });
    }

    const pg = await pgPostAccountingJournal({
      idempotency_key:
        String(req.headers.get('x-idempotency-key') || body.idempotency_key || '').trim() ||
        `action:${actionType}:${shipmentRef}:${crypto.randomUUID()}`,
      reference_type: built.refType,
      reference_id: shipmentRef,
      description_en: built.descEn,
      description_ar: built.descAr,
      actor_user_id: user.id,
      actor_name: user.full_name_en || user.full_name_ar,
      actor_role: user.role,
      tenant_id: scopedTenantId,
      tenant_slug: isSuper ? null : user.tenant_slug,
      lines: validation.lines.map((ln) => ({
        account_code: ln.accountCode,
        debit_cents: ln.debitCents,
        credit_cents: ln.creditCents,
        memo: ln.memoEn,
      })),
    });
    if (!pg.ok) {
      return NextResponse.json({ detail: pg.detail }, { status: pg.status });
    }

    const entry = pg.data.journal_entry as PostedJournalEntry;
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
      bodyEn: `${built.descEn} · Amount $${(grossCents / 100).toFixed(2)}`,
      bodyAr: `${built.descAr} · المبلغ $${(grossCents / 100).toFixed(2)}`,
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

    return NextResponse.json(pg.data, { status: 201 });
  }

  if (
    sub === 'income-statement' ||
    sub.startsWith('ar/') ||
    sub.startsWith('ap/') ||
    sub.startsWith('bank/') ||
    sub.startsWith('fx/') ||
    sub.startsWith('tax/') ||
    sub.startsWith('close/') ||
    sub === 'cost-centers' ||
    sub.startsWith('cost-centers/') ||
    sub === 'budgets' ||
    sub.startsWith('budgets/') ||
    sub === 'assets' ||
    sub.startsWith('assets/') ||
    sub.startsWith('consolidation/') ||
    sub.startsWith('outbox/') ||
    sub === 'policies/approval' ||
    sub === 'journals/draft' ||
    sub === 'recurring-schedules' ||
    sub === 'recurring-schedules/run-due' ||
    sub === 'payment-gateways' ||
    sub === 'payment-gateways/dispatches' ||
    sub === 'maker-checker/proposals' ||
    /^maker-checker\/proposals\/[0-9a-f-]{36}\/decide$/i.test(sub) ||
    /^recurring-schedules\/[0-9a-f-]{36}\/(approve|status)$/i.test(sub) ||
    /^journals\/[0-9a-f-]{36}\/(submit|approve|reject|reverse)$/i.test(sub)
  ) {
    const treasuryOnly =
      sub === 'bank/accounts' ||
      sub === 'bank/transfers' ||
      sub === 'bank/reconciliations/finalize' ||
      sub === 'fx/revaluation/post' ||
      sub === 'tax/codes' ||
      sub.startsWith('close/') ||
      sub === 'cost-centers/allocation-rules' ||
      sub === 'cost-centers/allocations/run' ||
      /^budgets\/[0-9a-f-]{36}\/approve$/i.test(sub) ||
      sub === 'assets/depreciation/run' ||
      /^assets\/[0-9a-f-]{36}\/(transfer|impairment|dispose)$/i.test(sub) ||
      sub === 'consolidation/groups' ||
      /^consolidation\/groups\/[0-9a-f-]{36}\/(entities|coa-mappings|run)$/i.test(sub) ||
      sub === 'consolidation/intercompany/auto-match' ||
      sub === 'outbox/process' ||
      /^outbox\/[0-9a-f-]{36}\/replay$/i.test(sub) ||
      sub === 'policies/approval' ||
      sub === 'payment-gateways' ||
      sub === 'payment-gateways/dispatches' ||
      sub === 'recurring-schedules/run-due' ||
      /^maker-checker\/proposals\/[0-9a-f-]{36}\/decide$/i.test(sub) ||
      /^recurring-schedules\/[0-9a-f-]{36}\/(approve|status)$/i.test(sub) ||
      /^journals\/[0-9a-f-]{36}\/(approve|reject|reverse)$/i.test(sub);
    if (treasuryOnly && !hasTreasuryAdminRole(user.role)) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${user.role}' requires SUPER_ADMIN or FINANCE_CONTROLLER.` },
        { status: 403 }
      );
    }
    if (sub === 'payment-gateways/dispatches') {
      const dispatchBilling = resolveTenantBillingFinanceProfile(
        user.tenant_type,
        user.role,
        user.active_role
      );
      const srcType = String(body.source_type ?? body.sourceType ?? '').toUpperCase();
      if (
        (srcType === 'FUEL_ADVANCE' || srcType === 'QUICKPAY') &&
        !dispatchBilling.allowedAccountingActions.includes(
          srcType === 'FUEL_ADVANCE' ? 'FUEL_ADVANCE' : 'QUICKPAY_PAYOUT'
        )
      ) {
        return NextResponse.json(
          {
            code: 'PAYOUT_SOURCE_TENANT_FORBIDDEN',
            detail: `Forbidden: Payout source '${srcType}' is not permitted for tenant type '${dispatchBilling.canonicalType}'.`,
          },
          { status: 403 }
        );
      }
    }
    return proxyPhase2AccountingToFastApi(req, sub, 'POST', user, body);
  }

  return NextResponse.json(
    { detail: `Unknown accounting POST route: /api/v2/${path.join('/')}` },
    { status: 404 }
  );
}

export async function handleAccountingPatch(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for accounting endpoints.' },
      { status: 401 }
    );
  }
  const sub = path.slice(1).join('/');
  if (/^bank\/accounts\/[0-9a-f-]{36}$/i.test(sub)) {
    const allowed =
      hasTreasuryAdminRole(user.role) ||
      user.role === 'SHIPPER_ADMIN' ||
      user.role === 'CARRIER_ADMIN';
    if (!allowed) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${user.role}' cannot update treasury accounts.` },
        { status: 403 }
      );
    }
    return proxyPhase2AccountingToFastApi(req, sub, 'PATCH', user, body);
  }
  if (/^payment-gateways\/[0-9a-f-]{36}$/i.test(sub)) {
    if (!hasTreasuryAdminRole(user.role)) {
      return NextResponse.json(
        { detail: `Forbidden: Role '${user.role}' requires SUPER_ADMIN or FINANCE_CONTROLLER.` },
        { status: 403 }
      );
    }
    return proxyPhase2AccountingToFastApi(req, sub, 'PATCH', user, body);
  }
  return NextResponse.json(
    { detail: `Unknown accounting PATCH route: /api/v2/${path.join('/')}` },
    { status: 404 }
  );
}
