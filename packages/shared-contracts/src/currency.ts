/**
 * Trucker OS (trucker-ye.online) — Deterministic Integer-Cent Multi-Currency & US GAAP Invariants.
 *
 * Mirrors `apps/api_python/currency_and_accounting_v2.py` and `apps/api_python/accounting_service.py`:
 * - All internal monetary storage uses safe integer USD cents (PostgreSQL BIGINT / JS SafeInteger).
 * - Multi-currency presentation converts integer USD cents into USD, SAR, YER (Aden), and YER (Sana'a).
 * - Double-entry journal entries strictly enforce SUM(debitCents) === SUM(creditCents) > 0.
 */

import type {
  BalancedJournalValidation,
  CurrencyCode,
  CurrencyGroup,
  EscrowSplitResult,
  JournalLineSpec,
  LocaleCode,
} from './domain';

export interface CurrencySpec {
  code: CurrencyCode;
  group: CurrencyGroup;
  groupLabelEn: string;
  groupLabelAr: string;
  symbolEn: string;
  symbolAr: string;
  shortLabelEn: string;
  shortLabelAr: string;
  nameEn: string;
  nameAr: string;
  minorUnitDecimals: number;
  minorUnitScale: number;
  defaultRatePerUsd: number;
}

export const YEMEN_GCC_CURRENCY_CODES: readonly CurrencyCode[] = [
  'USD',
  'SAR',
  'YER_ADEN',
  'YER_SANAA',
  'AED',
  'QAR',
  'KWD',
  'BHD',
  'OMR',
] as const;

export const GLOBAL_CURRENCY_CODES: readonly CurrencyCode[] = [
  'EUR',
  'GBP',
  'CNY',
  'TRY',
  'EGP',
  'JOD',
  'INR',
] as const;

export const CORE_YEMEN_GCC_CURRENCY_CODES: readonly CurrencyCode[] = [
  'USD',
  'SAR',
  'YER_ADEN',
  'YER_SANAA',
] as const;

export const CURRENCY_CODES: readonly CurrencyCode[] = [
  ...YEMEN_GCC_CURRENCY_CODES,
  ...GLOBAL_CURRENCY_CODES,
] as const;

export const CURRENCY_SPECS: Record<CurrencyCode, CurrencySpec> = {
  USD: {
    code: 'USD',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: '$',
    symbolAr: '$',
    shortLabelEn: 'USD $',
    shortLabelAr: 'دولار $',
    nameEn: 'US Dollar',
    nameAr: 'دولار أمريكي',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 1,
  },
  SAR: {
    code: 'SAR',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'SAR',
    symbolAr: 'ر.س',
    shortLabelEn: 'SAR',
    shortLabelAr: 'ر.س',
    nameEn: 'Saudi Riyal',
    nameAr: 'ريال سعودي',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 3.75,
  },
  YER_ADEN: {
    code: 'YER_ADEN',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'YER (Aden)',
    symbolAr: 'ر.ي (عدن)',
    shortLabelEn: 'YER · Aden',
    shortLabelAr: 'ر.ي عدن',
    nameEn: 'Yemeni Rial — Aden',
    nameAr: 'ريال يمني — عدن',
    minorUnitDecimals: 0,
    minorUnitScale: 1,
    defaultRatePerUsd: 2050,
  },
  YER_SANAA: {
    code: 'YER_SANAA',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: "YER (Sana'a)",
    symbolAr: 'ر.ي (صنعاء)',
    shortLabelEn: "YER · Sana'a",
    shortLabelAr: 'ر.ي صنعاء',
    nameEn: "Yemeni Rial — Sana'a",
    nameAr: 'ريال يمني — صنعاء',
    minorUnitDecimals: 0,
    minorUnitScale: 1,
    defaultRatePerUsd: 535,
  },
  AED: {
    code: 'AED',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'AED',
    symbolAr: 'د.إ',
    shortLabelEn: 'AED',
    shortLabelAr: 'د.إ',
    nameEn: 'UAE Dirham',
    nameAr: 'درهم إماراتي',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 3.6725,
  },
  QAR: {
    code: 'QAR',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'QAR',
    symbolAr: 'ر.ق',
    shortLabelEn: 'QAR',
    shortLabelAr: 'ر.ق',
    nameEn: 'Qatari Riyal',
    nameAr: 'ريال قطري',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 3.64,
  },
  KWD: {
    code: 'KWD',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'KWD',
    symbolAr: 'د.ك',
    shortLabelEn: 'KWD',
    shortLabelAr: 'د.ك',
    nameEn: 'Kuwaiti Dinar',
    nameAr: 'دينار كويتي',
    minorUnitDecimals: 3,
    minorUnitScale: 1000,
    defaultRatePerUsd: 0.307,
  },
  BHD: {
    code: 'BHD',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'BHD',
    symbolAr: 'د.ب',
    shortLabelEn: 'BHD',
    shortLabelAr: 'د.ب',
    nameEn: 'Bahraini Dinar',
    nameAr: 'دينار بحريني',
    minorUnitDecimals: 3,
    minorUnitScale: 1000,
    defaultRatePerUsd: 0.376,
  },
  OMR: {
    code: 'OMR',
    group: 'YEMEN_GCC',
    groupLabelEn: 'Yemen & GCC',
    groupLabelAr: 'اليمن والخليج',
    symbolEn: 'OMR',
    symbolAr: 'ر.ع',
    shortLabelEn: 'OMR',
    shortLabelAr: 'ر.ع',
    nameEn: 'Omani Rial',
    nameAr: 'ريال عماني',
    minorUnitDecimals: 3,
    minorUnitScale: 1000,
    defaultRatePerUsd: 0.385,
  },
  EUR: {
    code: 'EUR',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: '€',
    symbolAr: '€',
    shortLabelEn: 'EUR €',
    shortLabelAr: 'يورو €',
    nameEn: 'Euro',
    nameAr: 'يورو',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 0.92,
  },
  GBP: {
    code: 'GBP',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: '£',
    symbolAr: '£',
    shortLabelEn: 'GBP £',
    shortLabelAr: 'إسترليني £',
    nameEn: 'British Pound',
    nameAr: 'جنيه إسترليني',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 0.79,
  },
  CNY: {
    code: 'CNY',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: 'CNY',
    symbolAr: 'يوان',
    shortLabelEn: 'CNY',
    shortLabelAr: 'يوان',
    nameEn: 'Chinese Yuan',
    nameAr: 'يوان صيني',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 7.25,
  },
  TRY: {
    code: 'TRY',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: 'TRY',
    symbolAr: 'ل.ت',
    shortLabelEn: 'TRY',
    shortLabelAr: 'ل.ت',
    nameEn: 'Turkish Lira',
    nameAr: 'ليرة تركية',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 35.0,
  },
  EGP: {
    code: 'EGP',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: 'EGP',
    symbolAr: 'ج.م',
    shortLabelEn: 'EGP',
    shortLabelAr: 'ج.م',
    nameEn: 'Egyptian Pound',
    nameAr: 'جنيه مصري',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 50.5,
  },
  JOD: {
    code: 'JOD',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: 'JOD',
    symbolAr: 'د.أ',
    shortLabelEn: 'JOD',
    shortLabelAr: 'د.أ',
    nameEn: 'Jordanian Dinar',
    nameAr: 'دينار أردني',
    minorUnitDecimals: 3,
    minorUnitScale: 1000,
    defaultRatePerUsd: 0.709,
  },
  INR: {
    code: 'INR',
    group: 'GLOBAL',
    groupLabelEn: 'Global Trade & Humanitarian',
    groupLabelAr: 'التجارة العالمية والإغاثة',
    symbolEn: 'INR',
    symbolAr: 'روبية',
    shortLabelEn: 'INR',
    shortLabelAr: 'روبية',
    nameEn: 'Indian Rupee',
    nameAr: 'روبية هندية',
    minorUnitDecimals: 2,
    minorUnitScale: 100,
    defaultRatePerUsd: 84.5,
  },
};

export type FxRateMap = Record<CurrencyCode, number>;

export const DEFAULT_FX_RATES: FxRateMap = Object.fromEntries(
  CURRENCY_CODES.map((code) => [code, CURRENCY_SPECS[code].defaultRatePerUsd])
) as FxRateMap;

export function isSupportedCurrencyCode(raw: unknown): raw is CurrencyCode {
  return typeof raw === 'string' && (CURRENCY_CODES as readonly string[]).includes(raw);
}

export function getCurrencyMeta(code: CurrencyCode): CurrencySpec {
  return CURRENCY_SPECS[code] ?? CURRENCY_SPECS.USD;
}

export function getFxRateSnapshot(partial?: Partial<Record<string, number>>): FxRateMap {
  const snapshot = { ...DEFAULT_FX_RATES };
  if (partial) {
    for (const code of CURRENCY_CODES) {
      if (code === 'USD') {
        snapshot.USD = 1;
        continue;
      }
      const candidate = Number(partial[code]);
      if (Number.isFinite(candidate) && candidate > 0) {
        snapshot[code] = candidate;
      }
    }
  }
  snapshot.USD = 1;
  return snapshot;
}

export const GAAP_ACCOUNTS = {
  OPERATING_CASH: { code: '1000', en: 'Operating Cash — USD Treasury', ar: 'النقد التشغيلي - الخزينة بالدولار' },
  ESCROW_TRUST_CASH: { code: '1010', en: 'Escrow Trust Cash Account', ar: 'حساب أمانة الضمان المالي' },
  ACCOUNTS_RECEIVABLE: { code: '1100', en: 'Accounts Receivable — Shippers', ar: 'ذمم مدينة - الشاحنون' },
  FUEL_ADVANCES_RECEIVABLE: { code: '1150', en: 'Carrier Fuel Advances Receivable (40% Cap)', ar: 'سلف وقود الناقلين المدينة (سقف 40%)' },
  ALLOWANCE_ECL: { code: '1190', en: 'Allowance for Expected Credit Losses (ECL)', ar: 'مخصص خسائر الائتمان المتوقعة' },
  CARRIER_PAYABLES: { code: '2000', en: 'Accounts Payable — Carriers & Drivers', ar: 'ذمم دائنة - الناقلون والسائقون' },
  SHIPPER_ESCROW_LIABILITY: { code: '2100', en: 'Shipper Escrow Deposit Liability', ar: 'التزام ودائع ضمان الشاحنين' },
  ESCROW_HOLD_RESERVE: { code: '2150', en: 'Escrow Hold & Dispute Reserve Liability', ar: 'احتياطي تجميد الضمان ومراجعة النزاعات' },
  VAT_CUSTOMS_PAYABLE: { code: '2200', en: 'VAT & Customs Clearing Payable', ar: 'ضريبة القيمة المضافة والتخليص الجمركي' },
  WHT_PAYABLE: { code: '2210', en: 'Withholding Tax (WHT) Payable', ar: 'ضريبة الاستقطاع المستحقة' },
  DEFERRED_SUBSCRIPTION_REVENUE: { code: '2300', en: 'Deferred Subscription Revenue', ar: 'إيرادات الاشتراكات المؤجلة' },
  RETAINED_EARNINGS: { code: '3000', en: 'Owner Equity & Retained Earnings', ar: 'حقوق الملكية والأرباح المبقاة' },
  MANAGED_BROKERAGE_REVENUE: { code: '4010', en: 'Managed Brokerage Gross Revenue', ar: 'إيرادات الوساطة المدارة الإجمالية' },
  FREIGHT_COMMISSION_REVENUE: { code: '4020', en: 'Marketplace Freight Commission Revenue', ar: 'إيرادات عمولة سوق الشحن' },
  TRUCK_RENTAL_REVENUE: { code: '4025', en: 'Direct Truck Rental Platform Revenue', ar: 'إيرادات منصة تأجير الشاحنات المباشر' },
  QUICKPAY_FEE_REVENUE: { code: '4030', en: 'QuickPay Instant Settlement Fee Revenue (2.5%)', ar: 'إيرادات رسوم السداد السريع 2.5%' },
  WMS_STORAGE_REVENUE: { code: '4035', en: 'WMS Storage & Fulfillment Revenue', ar: 'إيرادات التخزين وإدارة المستودعات' },
  SAAS_SUBSCRIPTION_REVENUE: { code: '4040', en: 'SaaS & White-Label Subscription Revenue', ar: 'إيرادات اشتراكات المنصة والعلامة البيضاء' },
  FX_GAIN_REVENUE: { code: '4100', en: 'Realized & Unrealized FX Gain', ar: 'أرباح فروقات العملة المحققة وغير المحققة' },
  CARRIER_LINEHAUL_COST: { code: '5010', en: 'Carrier Linehaul Settlement Cost', ar: 'تكلفة تسوية النقل للناقلين' },
  FX_CONVERSION_EXPENSE: { code: '5100', en: 'FX Conversion & Treasury Spread Expense', ar: 'مصروفات فروقات العملة والتحويل' },
  PAYMENT_GATEWAY_OPS_EXPENSE: { code: '6100', en: 'Payment Gateway & Operations Expense', ar: 'مصروفات بوابات الدفع والعمليات' },
} as const;

export function assertSafeIntegerCents(value: number, label = 'amountCents'): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer (BIGINT-compatible cents); received ${value}`);
  }
  return value;
}

/**
 * Convert a human-entered major unit amount (e.g. "1450.50") to exact integer USD cents.
 */
export function majorUsdToCents(usdMajor: number): number {
  if (!Number.isFinite(usdMajor)) return 0;
  return assertSafeIntegerCents(Math.round(usdMajor * 100), 'usdCents');
}

/**
 * Convert integer USD cents to integer minor units of the target currency using half-away-from-zero rounding.
 */
export function usdCentsToLocalMinor(
  usdCents: number,
  currency: CurrencyCode,
  rates: FxRateMap = DEFAULT_FX_RATES
): number {
  const safeCents = assertSafeIntegerCents(Math.round(usdCents), 'usdCents');
  const spec = CURRENCY_SPECS[currency];
  const rate = currency === 'USD' ? 1 : rates[currency] ?? spec.defaultRatePerUsd;
  if (!(rate > 0)) {
    throw new RangeError(`FX rate for ${currency} must be strictly positive.`);
  }
  // Exact integer scaling: (usdCents * rate * minorUnitScale) / 100
  const scaled = (safeCents * rate * spec.minorUnitScale) / 100;
  return assertSafeIntegerCents(Math.round(scaled), 'localMinorUnits');
}

/**
 * Convert integer minor units of a regional currency back into canonical integer USD cents.
 */
export function localMinorToUsdCents(
  localMinor: number,
  currency: CurrencyCode,
  rates: FxRateMap = DEFAULT_FX_RATES
): number {
  const safeMinor = assertSafeIntegerCents(Math.round(localMinor), 'localMinor');
  const spec = CURRENCY_SPECS[currency];
  const rate = currency === 'USD' ? 1 : rates[currency] ?? spec.defaultRatePerUsd;
  if (!(rate > 0)) {
    throw new RangeError(`FX rate for ${currency} must be strictly positive.`);
  }
  const usdCents = ((safeMinor / spec.minorUnitScale) / rate) * 100;
  return assertSafeIntegerCents(Math.round(usdCents), 'usdCents');
}

export interface FormattedCurrencyConversion {
  usdCents: number;
  targetCurrency: CurrencyCode;
  fxRatePerUsd: number;
  localMinorUnits: number;
  localMajorAmount: number;
  formattedEn: string;
  formattedAr: string;
}

export function formatCurrencyValue(
  localMinor: number,
  currency: CurrencyCode,
  locale: LocaleCode = 'en'
): string {
  const spec = getCurrencyMeta(currency);
  const safeMinor = assertSafeIntegerCents(Math.round(localMinor), 'localMinor');
  const major = safeMinor / spec.minorUnitScale;
  const absMajor = Math.abs(major);
  const sign = safeMinor < 0 ? '-' : '';

  const numericStr = absMajor.toLocaleString('en-US', {
    minimumFractionDigits: spec.minorUnitDecimals,
    maximumFractionDigits: spec.minorUnitDecimals,
  });

  if (currency === 'USD') {
    return `${sign}$${numericStr}`;
  }
  if (currency === 'EUR') {
    return `${sign}€${numericStr}`;
  }
  if (currency === 'GBP') {
    return `${sign}£${numericStr}`;
  }
  const symbol = locale === 'ar' ? spec.symbolAr : spec.symbolEn;
  return `${sign}${numericStr} ${symbol}`;
}

export function formatCurrencyFromUsdCents(
  usdCents: number,
  currency: CurrencyCode,
  locale: LocaleCode = 'en',
  rates: FxRateMap = DEFAULT_FX_RATES
): string {
  const localMinor = usdCentsToLocalMinor(usdCents, currency, rates);
  return formatCurrencyValue(localMinor, currency, locale);
}

export interface CrossCurrencyConversionResult {
  usdCents: number;
  fromCurrency: CurrencyCode;
  toCurrency: CurrencyCode;
  fxRateFromUsd: number;
  fxRateToUsd: number;
  crossRate: number;
  localMinorUnits: number;
  localMajorAmount: number;
  formattedEn: string;
  formattedAr: string;
}

export function convertCurrencyAmount(params: {
  amountMinor: number;
  fromCurrency: CurrencyCode;
  toCurrency: CurrencyCode;
  rates?: FxRateMap;
}): CrossCurrencyConversionResult {
  const rates = getFxRateSnapshot(params.rates);
  const fromSpec = getCurrencyMeta(params.fromCurrency);
  const toSpec = getCurrencyMeta(params.toCurrency);
  const fxRateFromUsd = params.fromCurrency === 'USD' ? 1 : rates[params.fromCurrency] ?? fromSpec.defaultRatePerUsd;
  const fxRateToUsd = params.toCurrency === 'USD' ? 1 : rates[params.toCurrency] ?? toSpec.defaultRatePerUsd;
  const usdCents =
    params.fromCurrency === 'USD'
      ? assertSafeIntegerCents(Math.round(params.amountMinor), 'usdCents')
      : localMinorToUsdCents(params.amountMinor, params.fromCurrency, rates);
  const localMinorUnits =
    params.fromCurrency === params.toCurrency
      ? assertSafeIntegerCents(Math.round(params.amountMinor), 'localMinorUnits')
      : usdCentsToLocalMinor(usdCents, params.toCurrency, rates);
  const localMajorAmount = localMinorUnits / toSpec.minorUnitScale;
  return {
    usdCents,
    fromCurrency: params.fromCurrency,
    toCurrency: params.toCurrency,
    fxRateFromUsd,
    fxRateToUsd,
    crossRate: fxRateToUsd / fxRateFromUsd,
    localMinorUnits,
    localMajorAmount,
    formattedEn: formatCurrencyValue(localMinorUnits, params.toCurrency, 'en'),
    formattedAr: formatCurrencyValue(localMinorUnits, params.toCurrency, 'ar'),
  };
}

export function convertFromUsdCents(
  usdCents: number,
  targetCurrency: CurrencyCode,
  rates: FxRateMap = DEFAULT_FX_RATES
): FormattedCurrencyConversion {
  const safeCents = assertSafeIntegerCents(Math.round(usdCents), 'usdCents');
  const spec = CURRENCY_SPECS[targetCurrency];
  const fxRatePerUsd = targetCurrency === 'USD' ? 1 : rates[targetCurrency] ?? spec.defaultRatePerUsd;
  const localMinorUnits = usdCentsToLocalMinor(safeCents, targetCurrency, rates);
  const localMajorAmount = localMinorUnits / spec.minorUnitScale;

  return {
    usdCents: safeCents,
    targetCurrency,
    fxRatePerUsd,
    localMinorUnits,
    localMajorAmount,
    formattedEn: formatCurrencyFromUsdCents(safeCents, targetCurrency, 'en', rates),
    formattedAr: formatCurrencyFromUsdCents(safeCents, targetCurrency, 'ar', rates),
  };
}

/**
 * Deterministic integer-cent escrow, 40% fuel advance cap, and 2.5% QuickPay split.
 * Mirrors `calculate_escrow_split` in `apps/api_python/accounting_service.py`.
 */
export function calculateEscrowSplit(params: {
  grossAmountCents: number;
  platformCommissionBps?: number;
  fuelAdvanceCents?: number;
  quickpayElected?: boolean;
  quickpayFeeBps?: number;
}): EscrowSplitResult {
  const grossAmountCents = assertSafeIntegerCents(Math.round(params.grossAmountCents), 'grossAmountCents');
  if (grossAmountCents <= 0) {
    throw new RangeError('grossAmountCents must be strictly positive.');
  }

  const platformCommissionBps = params.platformCommissionBps ?? 350; // 3.50% Hybrid Starter base
  const quickpayFeeBps = params.quickpayFeeBps ?? 250; // 2.50% Starter base
  const quickpayElected = Boolean(params.quickpayElected);

  const platformCommissionCents = Math.round((grossAmountCents * platformCommissionBps) / 10_000);
  const maxFuelAdvanceCents = Math.floor((grossAmountCents * 4000) / 10_000); // Hard 40% cap
  const requestedFuel = assertSafeIntegerCents(Math.round(params.fuelAdvanceCents ?? 0), 'fuelAdvanceCents');

  if (requestedFuel < 0 || requestedFuel > maxFuelAdvanceCents) {
    throw new RangeError(
      `Fuel advance (${requestedFuel} cents) exceeds 40% cap (${maxFuelAdvanceCents} cents).`
    );
  }

  const carrierGrossAfterCommission = grossAmountCents - platformCommissionCents;
  const quickpayFeeCents = quickpayElected
    ? Math.round((carrierGrossAfterCommission * quickpayFeeBps) / 10_000)
    : 0;

  const netCarrierSettlementCents =
    grossAmountCents - platformCommissionCents - requestedFuel - quickpayFeeCents;

  return {
    grossAmountCents,
    platformCommissionBps,
    platformCommissionCents,
    maxFuelAdvanceCents,
    fuelAdvanceCents: requestedFuel,
    quickpayElected,
    quickpayFeeBps,
    quickpayFeeCents,
    netCarrierSettlementCents,
  };
}

/**
 * Enforce US GAAP double-entry accounting invariant in integer USD cents:
 * - At least 2 lines
 * - Every line has strictly one positive integer side (debit XOR credit)
 * - SUM(debitCents) === SUM(creditCents) > 0
 */
export function validateBalancedJournalEntry(lines: readonly JournalLineSpec[]): BalancedJournalValidation {
  const errors: string[] = [];
  let totalDebitCents = 0;
  let totalCreditCents = 0;

  if (lines.length < 2) {
    errors.push('A double-entry journal must contain at least 2 lines.');
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!Number.isSafeInteger(line.debitCents) || !Number.isSafeInteger(line.creditCents)) {
      errors.push(`Line ${i + 1} (${line.accountCode}) must use safe integer cents.`);
      continue;
    }
    if (line.debitCents < 0 || line.creditCents < 0) {
      errors.push(`Line ${i + 1} (${line.accountCode}) cannot contain negative amounts.`);
    }
    const hasDebit = line.debitCents > 0;
    const hasCredit = line.creditCents > 0;
    if ((hasDebit && hasCredit) || (!hasDebit && !hasCredit)) {
      errors.push(`Line ${i + 1} (${line.accountCode}) must have debit > 0 XOR credit > 0.`);
    }
    totalDebitCents += line.debitCents;
    totalCreditCents += line.creditCents;
  }

  if (totalDebitCents <= 0) {
    errors.push('Journal total must be strictly greater than zero.');
  }

  const imbalanceCents = totalDebitCents - totalCreditCents;
  if (imbalanceCents !== 0) {
    errors.push(`Journal is out of balance by ${imbalanceCents} USD cents.`);
  }

  return {
    isValid: errors.length === 0,
    totalDebitCents,
    totalCreditCents,
    imbalanceCents,
    errors,
  };
}

/**
 * Build a balanced US GAAP settlement journal entry preview from an EscrowSplitResult.
 */
export function buildEscrowSettlementJournal(split: EscrowSplitResult): {
  lines: JournalLineSpec[];
  validation: BalancedJournalValidation;
} {
  const lines: JournalLineSpec[] = [
    {
      accountCode: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.code,
      accountNameEn: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.en,
      accountNameAr: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.ar,
      debitCents: split.grossAmountCents,
      creditCents: 0,
      memoEn: 'Release shipper escrow liability upon POD verification',
      memoAr: 'تحرير التزام الضمان المالي للشاحن بعد تأكيد التسليم',
    },
    {
      accountCode: GAAP_ACCOUNTS.FREIGHT_COMMISSION_REVENUE.code,
      accountNameEn: GAAP_ACCOUNTS.FREIGHT_COMMISSION_REVENUE.en,
      accountNameAr: GAAP_ACCOUNTS.FREIGHT_COMMISSION_REVENUE.ar,
      debitCents: 0,
      creditCents: split.platformCommissionCents,
      memoEn: `Platform commission (${(split.platformCommissionBps / 100).toFixed(2)}%)`,
      memoAr: `عمولة المنصة (${(split.platformCommissionBps / 100).toFixed(2)}%)`,
    },
  ];

  if (split.fuelAdvanceCents > 0) {
    lines.push({
      accountCode: GAAP_ACCOUNTS.FUEL_ADVANCES_RECEIVABLE.code,
      accountNameEn: GAAP_ACCOUNTS.FUEL_ADVANCES_RECEIVABLE.en,
      accountNameAr: GAAP_ACCOUNTS.FUEL_ADVANCES_RECEIVABLE.ar,
      debitCents: 0,
      creditCents: split.fuelAdvanceCents,
      memoEn: 'Recover carrier fuel advance receivable',
      memoAr: 'استرداد سلفة وقود الناقل',
    });
  }

  if (split.quickpayFeeCents > 0) {
    lines.push({
      accountCode: GAAP_ACCOUNTS.QUICKPAY_FEE_REVENUE.code,
      accountNameEn: GAAP_ACCOUNTS.QUICKPAY_FEE_REVENUE.en,
      accountNameAr: GAAP_ACCOUNTS.QUICKPAY_FEE_REVENUE.ar,
      debitCents: 0,
      creditCents: split.quickpayFeeCents,
      memoEn: `QuickPay instant settlement fee (${(split.quickpayFeeBps / 100).toFixed(2)}%)`,
      memoAr: `رسوم السداد السريع (${(split.quickpayFeeBps / 100).toFixed(2)}%)`,
    });
  }

  if (split.netCarrierSettlementCents > 0) {
    lines.push({
      accountCode: GAAP_ACCOUNTS.CARRIER_PAYABLES.code,
      accountNameEn: GAAP_ACCOUNTS.CARRIER_PAYABLES.en,
      accountNameAr: GAAP_ACCOUNTS.CARRIER_PAYABLES.ar,
      debitCents: 0,
      creditCents: split.netCarrierSettlementCents,
      memoEn: 'Net carrier settlement payable',
      memoAr: 'صافي مستحقات الناقل للدفع',
    });
  }

  return {
    lines,
    validation: validateBalancedJournalEntry(lines),
  };
}

/**
 * Build a balanced US GAAP journal entry when a Shipper funds shipment escrow.
 */
export function buildEscrowFundingJournal(grossAmountCents: number): {
  lines: JournalLineSpec[];
  validation: BalancedJournalValidation;
} {
  const safeGross = assertSafeIntegerCents(Math.round(grossAmountCents), 'grossAmountCents');
  const lines: JournalLineSpec[] = [
    {
      accountCode: GAAP_ACCOUNTS.ESCROW_TRUST_CASH.code,
      accountNameEn: GAAP_ACCOUNTS.ESCROW_TRUST_CASH.en,
      accountNameAr: GAAP_ACCOUNTS.ESCROW_TRUST_CASH.ar,
      debitCents: safeGross,
      creditCents: 0,
      memoEn: 'Receive shipper escrow deposit into segregated trust account',
      memoAr: 'استلام وديعة الضمان المالي للشاحن في حساب الأمانة',
    },
    {
      accountCode: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.code,
      accountNameEn: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.en,
      accountNameAr: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.ar,
      debitCents: 0,
      creditCents: safeGross,
      memoEn: 'Record shipper escrow deposit liability pending POD delivery',
      memoAr: 'تسجيل التزام وديعة الضمان المالي بانتظار تأكيد التسليم',
    },
  ];
  return { lines, validation: validateBalancedJournalEntry(lines) };
}

/**
 * Build a balanced US GAAP journal entry when a Carrier draws up to a 40% Fuel Advance.
 */
export function buildFuelAdvanceJournal(fuelAdvanceCents: number): {
  lines: JournalLineSpec[];
  validation: BalancedJournalValidation;
} {
  const safeAdvance = assertSafeIntegerCents(Math.round(fuelAdvanceCents), 'fuelAdvanceCents');
  const lines: JournalLineSpec[] = [
    {
      accountCode: GAAP_ACCOUNTS.FUEL_ADVANCES_RECEIVABLE.code,
      accountNameEn: GAAP_ACCOUNTS.FUEL_ADVANCES_RECEIVABLE.en,
      accountNameAr: GAAP_ACCOUNTS.FUEL_ADVANCES_RECEIVABLE.ar,
      debitCents: safeAdvance,
      creditCents: 0,
      memoEn: 'Record carrier fuel advance receivable (GL 1150, strict 40% cap)',
      memoAr: 'تسجيل سلفة وقود الناقل المدينة (حساب 1150 بحد أقصى 40%)',
    },
    {
      accountCode: GAAP_ACCOUNTS.ESCROW_TRUST_CASH.code,
      accountNameEn: GAAP_ACCOUNTS.ESCROW_TRUST_CASH.en,
      accountNameAr: GAAP_ACCOUNTS.ESCROW_TRUST_CASH.ar,
      debitCents: 0,
      creditCents: safeAdvance,
      memoEn: 'Disburse fuel advance payout from escrow trust cash to verified carrier account',
      memoAr: 'صرف سلفة الوقود من حساب أمانة الضمان للناقل الموثق',
    },
  ];
  return { lines, validation: validateBalancedJournalEntry(lines) };
}

/**
 * Stream 3 — Managed Brokerage Per-Operation Spread Journal (GL 4010 / GL 5010):
 * Recognizes gross linehaul billed to shipper (CR 4010) and carrier buy-rate cost (DR 5010)
 * in one strictly balanced US GAAP double-entry journal.
 */
export function buildManagedBrokerageJournal(params: {
  shipperGrossCents: number;
  carrierBuyRateCents: number;
  shipmentRef: string;
}): {
  grossSpreadCents: number;
  spreadBps: number;
  lines: JournalLineSpec[];
  validation: BalancedJournalValidation;
} {
  const shipperGross = assertSafeIntegerCents(Math.round(params.shipperGrossCents), 'shipperGrossCents');
  const carrierBuy = assertSafeIntegerCents(Math.round(params.carrierBuyRateCents), 'carrierBuyRateCents');
  if (shipperGross <= 0 || carrierBuy <= 0 || carrierBuy >= shipperGross) {
    throw new RangeError('Managed brokerage requires 0 < carrierBuyRateCents < shipperGrossCents.');
  }
  const grossSpreadCents = shipperGross - carrierBuy;
  const spreadBps = Math.round((grossSpreadCents * 10_000) / shipperGross);

  const lines: JournalLineSpec[] = [
    {
      accountCode: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.code,
      accountNameEn: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.en,
      accountNameAr: GAAP_ACCOUNTS.SHIPPER_ESCROW_LIABILITY.ar,
      debitCents: shipperGross,
      creditCents: 0,
      memoEn: `Recognize managed brokerage gross revenue for ${params.shipmentRef}`,
      memoAr: `إثبات إيراد الوساطة المدارة الإجمالي للشحنة ${params.shipmentRef}`,
    },
    {
      accountCode: GAAP_ACCOUNTS.MANAGED_BROKERAGE_REVENUE.code,
      accountNameEn: GAAP_ACCOUNTS.MANAGED_BROKERAGE_REVENUE.en,
      accountNameAr: GAAP_ACCOUNTS.MANAGED_BROKERAGE_REVENUE.ar,
      debitCents: 0,
      creditCents: shipperGross,
      memoEn: `GL 4010 Managed Brokerage gross linehaul (${(spreadBps / 100).toFixed(2)}% net spread)`,
      memoAr: `حساب 4010 إيراد الوساطة المدارة الإجمالي (هامش صافي ${(spreadBps / 100).toFixed(2)}%)`,
    },
    {
      accountCode: GAAP_ACCOUNTS.CARRIER_LINEHAUL_COST.code,
      accountNameEn: GAAP_ACCOUNTS.CARRIER_LINEHAUL_COST.en,
      accountNameAr: GAAP_ACCOUNTS.CARRIER_LINEHAUL_COST.ar,
      debitCents: carrierBuy,
      creditCents: 0,
      memoEn: `GL 5010 Carrier linehaul buy-rate cost for ${params.shipmentRef}`,
      memoAr: `حساب 5010 تكلفة شراء النقل للناقل للشحنة ${params.shipmentRef}`,
    },
    {
      accountCode: GAAP_ACCOUNTS.CARRIER_PAYABLES.code,
      accountNameEn: GAAP_ACCOUNTS.CARRIER_PAYABLES.en,
      accountNameAr: GAAP_ACCOUNTS.CARRIER_PAYABLES.ar,
      debitCents: 0,
      creditCents: carrierBuy,
      memoEn: `Carrier payable for managed brokerage load ${params.shipmentRef}`,
      memoAr: `مستحقات الناقل في الوساطة المدارة للشحنة ${params.shipmentRef}`,
    },
  ];
  return {
    grossSpreadCents,
    spreadBps,
    lines,
    validation: validateBalancedJournalEntry(lines),
  };
}

export const DETENTION_FREE_SECONDS = 7_200; // 2 hours free dwell time
export const DETENTION_HOURLY_RATE_CENTS = 7_500; // $75.00/hr in integer USD cents (125 cents/min)

/**
 * Exact integer USD-cent detention calculation after 2 hours free geofence dwell time.
 */
export function computeDetentionCents(dwellSeconds: number): {
  billableDetentionMinutes: number;
  billableDetentionCents: number;
  isDetentionActive: boolean;
} {
  const safeDwell = Math.max(0, Math.floor(dwellSeconds));
  if (safeDwell <= DETENTION_FREE_SECONDS) {
    return {
      billableDetentionMinutes: 0,
      billableDetentionCents: 0,
      isDetentionActive: false,
    };
  }
  const overageSeconds = safeDwell - DETENTION_FREE_SECONDS;
  const billableDetentionMinutes = Math.ceil(overageSeconds / 60);
  const billableDetentionCents = assertSafeIntegerCents(
    billableDetentionMinutes * (DETENTION_HOURLY_RATE_CENTS / 60),
    'billableDetentionCents'
  );
  return {
    billableDetentionMinutes,
    billableDetentionCents,
    isDetentionActive: true,
  };
}

/**
 * Deterministic integer-cent VAT / WHT calculation using half-up rounding,
 * mirroring `calculate_line_tax_cents` in `apps/api_python/tax_engine_service.py`.
 */
export function calculateLineTaxCents(baseCents: number, rateBps: number): number {
  const safeBase = assertSafeIntegerCents(Math.round(baseCents), 'baseCents');
  if (safeBase < 0) {
    throw new RangeError('baseCents cannot be negative.');
  }
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 5000) {
    throw new RangeError('rateBps must be an integer between 0 and 5000 (50%).');
  }
  if (safeBase === 0 || rateBps === 0) return 0;
  // Exact integer half-up rounding: floor((base * bps + 5000) / 10000)
  return assertSafeIntegerCents(Math.floor((safeBase * rateBps + 5000) / 10_000), 'taxCents');
}

