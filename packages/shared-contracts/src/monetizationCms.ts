// =============================================================================
// TRUCKER OS — MONETIZATION (SUBSCRIPTION TIERS), HOME CMS & SESSION SECURITY
// Integer USD-cent (BIGINT-safe) pricing + US GAAP balanced journal invariants
// =============================================================================

import type {
  BalancedJournalValidation,
  EscrowSplitResult,
  JournalLineSpec,
} from './domain';
import { calculateEscrowSplit } from './currency';

export type SubscriptionTierCategory =
  | 'CARRIER_FLEET'
  | 'SHIPPER_ENTERPRISE'
  | 'NGO_HUMANITARIAN'
  | 'BROKER_3PL'
  | 'WHITE_LABEL';

export type SubscriptionBillingCycle = 'MONTHLY' | 'ANNUAL';

export interface SubscriptionTierQuotas {
  maxTrucks: number; // -1 = unlimited
  maxShipmentsPerMonth: number; // -1 = unlimited
  maxTeamSeats: number; // -1 = unlimited
  maxWarehouses: number; // -1 = unlimited
  customSubdomain: boolean;
  whiteLabelBranding: boolean;
  aiVoiceConcierge: boolean;
  apiWebhookAccess: boolean;
  priorityQuickPay: boolean;
  dedicatedCustomsDesk: boolean;
}

/**
 * Per-operation fee discounts unlocked by an active subscription tier.
 * All rates are stored in deterministic integer basis points (100 bps = 1.00%).
 */
export interface SubscriptionFeePerks {
  marketplaceFeeDiscountBps: number; // e.g., 0 (Starter -> 3.5%), 100 (Pro -> 2.5%), 200 (Enterprise/WL -> 1.5%)
  quickpayFeeDiscountBps: number; // e.g., 0 (Starter -> 2.5%), 75 (Pro -> 1.75%), 100 (WL -> 1.5%)
  aiVoiceMinutesPerMonth: number; // -1 = unlimited
}

export interface SubscriptionTierRecord {
  id: string;
  code: string;
  category: SubscriptionTierCategory;
  nameEn: string;
  nameAr: string;
  taglineEn: string;
  taglineAr: string;
  monthlyPriceCents: number; // Integer USD cents
  annualDiscountPct: number; // 0..50
  trialDays: number;
  gracePeriodDays: number;
  isPopular: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  sortOrder: number;
  featuresEn: string[];
  featuresAr: string[];
  quotas: SubscriptionTierQuotas;
  feePerks: SubscriptionFeePerks;
  updatedAt: string;
}

export interface PromoDiscountCode {
  id: string;
  code: string;
  descriptionEn: string;
  descriptionAr: string;
  discountPct: number; // 1..80
  appliesToCategories: SubscriptionTierCategory[]; // empty = all
  maxRedemptions: number;
  redemptionsCount: number;
  active: boolean;
  expiresAt: string;
}

export interface TenantSubscriptionState {
  tenantId: string;
  tenantSlug: string;
  tierId: string;
  tierCode: string;
  tierNameEn: string;
  tierNameAr: string;
  billingCycle: SubscriptionBillingCycle;
  status: 'ACTIVE' | 'TRIALING' | 'GRACE_PERIOD' | 'CANCELLED';
  pricePaidCents: number;
  promoCodeApplied?: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  autoRenew: boolean;
  lastInvoiceNumber: string;
  lastJournalEntryId?: string;
}

export interface SubscriptionPriceQuote {
  basePeriodCents: number;
  annualSavingsCents: number;
  promoDiscountCents: number;
  netPayableCents: number;
  effectiveMonthlyCents: number;
}

export interface GlobalFeeGuardrailsInput {
  marketplaceCommissionBps: number; // default 350 (3.50%)
  quickpayFeeBps: number; // default 250 (2.50%)
  managedBrokerageMarginFloorBps: number; // default 1000 (10.00%)
  managedBrokerageMarginTargetBps: number; // default 1450 (14.50%)
  maxFuelAdvancePct: number; // hard ceiling 40%
}

export const DEFAULT_HYBRID_GUARDRAILS: GlobalFeeGuardrailsInput = {
  marketplaceCommissionBps: 350, // 3.50% Starter base take-rate (GL 4020)
  quickpayFeeBps: 250, // 2.50% Starter base 48h QuickPay fee (GL 4030)
  managedBrokerageMarginFloorBps: 1000, // 10.00% Managed Brokerage floor (GL 4010 / 5010)
  managedBrokerageMarginTargetBps: 1450, // 14.50% Managed Brokerage target spread (~13%–15.5%)
  maxFuelAdvancePct: 40, // Hard 40% cap (GL 1150)
};

export interface ResolvedFeeSchedule {
  tierId: string | null;
  tierCode: string;
  tierNameEn: string;
  tierNameAr: string;
  baseMarketplaceBps: number;
  marketplaceDiscountBps: number;
  effectiveMarketplaceBps: number;
  baseQuickpayBps: number;
  quickpayDiscountBps: number;
  effectiveQuickpayBps: number;
  brokerageMarginFloorBps: number;
  brokerageMarginTargetBps: number;
  maxFuelAdvancePct: number;
  aiVoiceMinutesPerMonth: number;
  isDiscounted: boolean;
  savingsBadgeEn: string | null;
  savingsBadgeAr: string | null;
  upgradeHintEn: string | null;
  upgradeHintAr: string | null;
}

export interface TierAwareOperationFeeBreakdown {
  grossAmountCents: number;
  schedule: ResolvedFeeSchedule;
  escrowSplit: EscrowSplitResult;
  baseMarketplaceFeeCents: number;
  effectiveMarketplaceFeeCents: number;
  marketplaceSavingsCents: number;
  baseQuickpayFeeCents: number;
  effectiveQuickpayFeeCents: number;
  quickpaySavingsCents: number;
  totalTierSavingsCents: number;
  managedBrokerageTargetSpreadCents: number;
  managedBrokerageCarrierBuyCents: number;
}

export interface HybridRevenueLedgerBreakdown {
  stream1Saas4040Cents: number;
  stream2Marketplace4020Cents: number;
  stream3BrokerageGross4010Cents: number;
  stream3BrokerageCost5010Cents: number;
  stream3BrokerageNetSpreadCents: number;
  stream4FintechQuickpay4030Cents: number;
  fuelAdvancesActive1150Cents: number;
  totalGrossRevenueCents: number;
  totalNetPlatformRevenueCents: number;
  trialBalanceTotalDebitCents: number;
  trialBalanceTotalCreditCents: number;
  trialBalanceImbalanceCents: number;
  isTrialBalanceZeroDrift: boolean;
}

export interface HybridRevenueSimulationInput {
  monthlyActiveSubscribers: number;
  avgSubscriptionArpuCents: number;
  monthlyMarketplaceGmvCents: number;
  weightedMarketplaceTakeRateBps: number;
  monthlyManagedBrokerageGmvCents: number;
  brokerageTargetSpreadBps: number;
  quickpayAdoptionPct: number; // 0..100
  weightedQuickpayFeeBps: number;
}

export interface HybridRevenueSimulationOutput {
  stream1SaasMonthlyCents: number;
  stream2MarketplaceMonthlyCents: number;
  stream3BrokerageGrossMonthlyCents: number;
  stream3BrokerageCostMonthlyCents: number;
  stream3BrokerageNetSpreadMonthlyCents: number;
  stream4QuickpayMonthlyCents: number;
  totalNetMonthlyRevenueCents: number;
  totalNetAnnualRunRateCents: number;
  blendedTakeRateBps: number;
}

/**
 * Pure integer USD-cent calculator for Monthly / Annual subscription billing + promo codes.
 * Zero floating-point currency storage.
 */
export function calculateSubscriptionTotalCents(
  tier: SubscriptionTierRecord,
  cycle: SubscriptionBillingCycle,
  promo?: PromoDiscountCode | null
): SubscriptionPriceQuote {
  const monthly = Math.max(0, Math.round(tier.monthlyPriceCents));
  const annualDiscountPct = Math.min(50, Math.max(0, Math.round(tier.annualDiscountPct)));

  let basePeriodCents = monthly;
  let annualSavingsCents = 0;

  if (cycle === 'ANNUAL') {
    const rawYear = monthly * 12;
    annualSavingsCents = Math.round((rawYear * annualDiscountPct) / 100);
    basePeriodCents = Math.max(0, rawYear - annualSavingsCents);
  }

  let promoDiscountCents = 0;
  if (
    promo &&
    promo.active &&
    promo.redemptionsCount < promo.maxRedemptions &&
    (promo.appliesToCategories.length === 0 || promo.appliesToCategories.includes(tier.category))
  ) {
    const pct = Math.min(80, Math.max(0, Math.round(promo.discountPct)));
    promoDiscountCents = Math.round((basePeriodCents * pct) / 100);
  }

  const netPayableCents = Math.max(0, basePeriodCents - promoDiscountCents);
  const effectiveMonthlyCents =
    cycle === 'ANNUAL' ? Math.round(netPayableCents / 12) : netPayableCents;

  return {
    basePeriodCents,
    annualSavingsCents,
    promoDiscountCents,
    netPayableCents,
    effectiveMonthlyCents,
  };
}

/**
 * Unified Tier-Aware Fee & Discount Resolver.
 * Combines Super Admin global guardrails with the tenant's active Subscription Tier perks.
 * Mirrors `resolve_effective_fee_schedule` in `apps/api_python/accounting_service.py`.
 */
export function resolveEffectiveFeeSchedule(params: {
  guardrails?: Partial<GlobalFeeGuardrailsInput> | null;
  activeTier?: SubscriptionTierRecord | null;
  tiersCatalog?: readonly SubscriptionTierRecord[];
}): ResolvedFeeSchedule {
  const g = params.guardrails || DEFAULT_HYBRID_GUARDRAILS;
  const baseMarketplaceBps = Math.max(
    50,
    Math.min(2500, Math.round(g.marketplaceCommissionBps ?? DEFAULT_HYBRID_GUARDRAILS.marketplaceCommissionBps))
  );
  const baseQuickpayBps = Math.max(
    50,
    Math.min(1000, Math.round(g.quickpayFeeBps ?? DEFAULT_HYBRID_GUARDRAILS.quickpayFeeBps))
  );
  const brokerageMarginFloorBps = Math.max(
    500,
    Math.min(3000, Math.round(g.managedBrokerageMarginFloorBps ?? DEFAULT_HYBRID_GUARDRAILS.managedBrokerageMarginFloorBps))
  );
  const brokerageMarginTargetBps = Math.max(
    brokerageMarginFloorBps,
    Math.min(3500, Math.round(g.managedBrokerageMarginTargetBps ?? DEFAULT_HYBRID_GUARDRAILS.managedBrokerageMarginTargetBps))
  );
  const maxFuelAdvancePct = Math.max(
    10,
    Math.min(40, Math.round(g.maxFuelAdvancePct ?? DEFAULT_HYBRID_GUARDRAILS.maxFuelAdvancePct))
  );

  const tier = params.activeTier || null;
  const isHumanitarianZeroFee = Boolean(
    tier &&
      (tier.category === 'NGO_HUMANITARIAN' ||
        tier.code === 'FREE_NGO_HUMANITARIAN' ||
        tier.code === 'NGO_ENTERPRISE_UPGRADE')
  );
  const rawMktDiscount = Math.max(0, Math.round(tier?.feePerks?.marketplaceFeeDiscountBps ?? 0));
  const rawQpDiscount = Math.max(0, Math.round(tier?.feePerks?.quickpayFeeDiscountBps ?? 0));

  // Enforce 0% commercial platform fee on humanitarian aid tiers; 0.50% floor on commercial tiers
  const effectiveMarketplaceBps = isHumanitarianZeroFee
    ? 0
    : Math.max(50, baseMarketplaceBps - rawMktDiscount);
  const marketplaceDiscountBps = Math.max(0, baseMarketplaceBps - effectiveMarketplaceBps);

  const effectiveQuickpayBps = Math.max(50, baseQuickpayBps - rawQpDiscount);
  const quickpayDiscountBps = Math.max(0, baseQuickpayBps - effectiveQuickpayBps);

  const isDiscounted = marketplaceDiscountBps > 0 || quickpayDiscountBps > 0;
  const tierCode = tier?.code || 'STARTER_FREE';
  const tierNameEn = tier?.nameEn || 'Starter / Free Marketplace';
  const tierNameAr = tier?.nameAr || 'الباقة الأساسية / السوق المجاني';

  let savingsBadgeEn: string | null = null;
  let savingsBadgeAr: string | null = null;
  if (isDiscounted) {
    const partsEn: string[] = [];
    const partsAr: string[] = [];
    if (marketplaceDiscountBps > 0) {
      partsEn.push(`${(marketplaceDiscountBps / 100).toFixed(2)}% Marketplace Fee Off`);
      partsAr.push(`خصم ${(marketplaceDiscountBps / 100).toFixed(2)}% على عمولة السوق`);
    }
    if (quickpayDiscountBps > 0) {
      partsEn.push(`${(quickpayDiscountBps / 100).toFixed(2)}% QuickPay Off`);
      partsAr.push(`خصم ${(quickpayDiscountBps / 100).toFixed(2)}% على السداد السريع`);
    }
    savingsBadgeEn = `${tierNameEn}: ${partsEn.join(' · ')}`;
    savingsBadgeAr = `${tierNameAr}: ${partsAr.join(' · ')}`;
  }

  let upgradeHintEn: string | null = null;
  let upgradeHintAr: string | null = null;
  const catalog = params.tiersCatalog || [];
  const nextBetterTier = [...catalog]
    .filter((t) => t.status === 'ACTIVE')
    .sort((a, b) => a.monthlyPriceCents - b.monthlyPriceCents)
    .find(
      (t) =>
        (t.feePerks?.marketplaceFeeDiscountBps ?? 0) > marketplaceDiscountBps ||
        (t.feePerks?.quickpayFeeDiscountBps ?? 0) > quickpayDiscountBps
    );

  if (nextBetterTier) {
    const extraMkt = Math.max(
      0,
      Math.min(baseMarketplaceBps - 50, nextBetterTier.feePerks.marketplaceFeeDiscountBps) -
        marketplaceDiscountBps
    );
    const extraQp = Math.max(
      0,
      Math.min(baseQuickpayBps - 50, nextBetterTier.feePerks.quickpayFeeDiscountBps) -
        quickpayDiscountBps
    );
    if (extraMkt > 0 || extraQp > 0) {
      const mktTxtEn = extraMkt > 0 ? `${(extraMkt / 100).toFixed(2)}% on Marketplace` : '';
      const qpTxtEn = extraQp > 0 ? `${(extraQp / 100).toFixed(2)}% on QuickPay` : '';
      const joinedEn = [mktTxtEn, qpTxtEn].filter(Boolean).join(' & ');
      const mktTxtAr = extraMkt > 0 ? `${(extraMkt / 100).toFixed(2)}% في عمولة السوق` : '';
      const qpTxtAr = extraQp > 0 ? `${(extraQp / 100).toFixed(2)}% في السداد السريع` : '';
      const joinedAr = [mktTxtAr, qpTxtAr].filter(Boolean).join(' و');
      upgradeHintEn = `Upgrade to ${nextBetterTier.nameEn} to save an extra ${joinedEn}`;
      upgradeHintAr = `قم بالترقية إلى ${nextBetterTier.nameAr} لتوفير ${joinedAr} إضافية`;
    }
  } else if (!isDiscounted) {
    upgradeHintEn = 'Upgrade to Fleet Pro to save 1.00% on Marketplace & 0.75% on QuickPay';
    upgradeHintAr = 'قم بالترقية إلى باقة Fleet Pro لتوفير 1.00% على عمولة السوق و0.75% على السداد السريع';
  }

  return {
    tierId: tier?.id ?? null,
    tierCode,
    tierNameEn,
    tierNameAr,
    baseMarketplaceBps,
    marketplaceDiscountBps,
    effectiveMarketplaceBps,
    baseQuickpayBps,
    quickpayDiscountBps,
    effectiveQuickpayBps,
    brokerageMarginFloorBps,
    brokerageMarginTargetBps,
    maxFuelAdvancePct,
    aiVoiceMinutesPerMonth: tier?.feePerks?.aiVoiceMinutesPerMonth ?? 30,
    isDiscounted,
    savingsBadgeEn,
    savingsBadgeAr,
    upgradeHintEn,
    upgradeHintAr,
  };
}

/**
 * Deterministic integer-cent calculation of per-operation Marketplace, QuickPay, and Managed Brokerage
 * economics using a ResolvedFeeSchedule.
 */
export function calculateTierAwareOperationFees(params: {
  grossAmountCents: number;
  schedule: ResolvedFeeSchedule;
  fuelAdvanceCents?: number;
  quickpayElected?: boolean;
}): TierAwareOperationFeeBreakdown {
  const gross = Math.max(100, Math.round(params.grossAmountCents));
  const { schedule } = params;
  const quickpayElected = Boolean(params.quickpayElected);
  const fuelAdvanceCents = Math.max(
    0,
    Math.min(
      Math.floor((gross * schedule.maxFuelAdvancePct) / 100),
      Math.round(params.fuelAdvanceCents ?? 0)
    )
  );

  const escrowSplit = calculateEscrowSplit({
    grossAmountCents: gross,
    platformCommissionBps: schedule.effectiveMarketplaceBps,
    fuelAdvanceCents,
    quickpayElected,
    quickpayFeeBps: schedule.effectiveQuickpayBps,
  });

  const baseMarketplaceFeeCents = Math.round((gross * schedule.baseMarketplaceBps) / 10_000);
  const effectiveMarketplaceFeeCents = escrowSplit.platformCommissionCents;
  const marketplaceSavingsCents = Math.max(0, baseMarketplaceFeeCents - effectiveMarketplaceFeeCents);

  const carrierGrossBase = gross - baseMarketplaceFeeCents;
  const baseQuickpayFeeCents = quickpayElected
    ? Math.round((carrierGrossBase * schedule.baseQuickpayBps) / 10_000)
    : 0;
  const effectiveQuickpayFeeCents = escrowSplit.quickpayFeeCents;
  const quickpaySavingsCents = quickpayElected
    ? Math.max(0, baseQuickpayFeeCents - effectiveQuickpayFeeCents)
    : 0;

  const managedBrokerageTargetSpreadCents = Math.round(
    (gross * schedule.brokerageMarginTargetBps) / 10_000
  );
  const managedBrokerageCarrierBuyCents = Math.max(0, gross - managedBrokerageTargetSpreadCents);

  return {
    grossAmountCents: gross,
    schedule,
    escrowSplit,
    baseMarketplaceFeeCents,
    effectiveMarketplaceFeeCents,
    marketplaceSavingsCents,
    baseQuickpayFeeCents,
    effectiveQuickpayFeeCents,
    quickpaySavingsCents,
    totalTierSavingsCents: marketplaceSavingsCents + quickpaySavingsCents,
    managedBrokerageTargetSpreadCents,
    managedBrokerageCarrierBuyCents,
  };
}

/**
 * Pure integer-cent 4-stream Hybrid Revenue & Margin Simulator for Super Admin Control Tower.
 */
export function simulateHybridRevenueModel(
  input: HybridRevenueSimulationInput
): HybridRevenueSimulationOutput {
  const subs = Math.max(0, Math.round(input.monthlyActiveSubscribers));
  const arpu = Math.max(0, Math.round(input.avgSubscriptionArpuCents));
  const mktGmv = Math.max(0, Math.round(input.monthlyMarketplaceGmvCents));
  const mktBps = Math.max(0, Math.min(2500, Math.round(input.weightedMarketplaceTakeRateBps)));
  const brokGmv = Math.max(0, Math.round(input.monthlyManagedBrokerageGmvCents));
  const brokBps = Math.max(0, Math.min(3500, Math.round(input.brokerageTargetSpreadBps)));
  const qpAdopt = Math.max(0, Math.min(100, Math.round(input.quickpayAdoptionPct)));
  const qpBps = Math.max(0, Math.min(1000, Math.round(input.weightedQuickpayFeeBps)));

  const stream1SaasMonthlyCents = subs * arpu;
  const stream2MarketplaceMonthlyCents = Math.round((mktGmv * mktBps) / 10_000);
  const stream3BrokerageGrossMonthlyCents = brokGmv;
  const stream3BrokerageNetSpreadMonthlyCents = Math.round((brokGmv * brokBps) / 10_000);
  const stream3BrokerageCostMonthlyCents = Math.max(
    0,
    stream3BrokerageGrossMonthlyCents - stream3BrokerageNetSpreadMonthlyCents
  );

  const carrierPayoutPoolCents =
    Math.max(0, mktGmv - stream2MarketplaceMonthlyCents) + stream3BrokerageCostMonthlyCents;
  const quickpayEligibleCents = Math.round((carrierPayoutPoolCents * qpAdopt) / 100);
  const stream4QuickpayMonthlyCents = Math.round((quickpayEligibleCents * qpBps) / 10_000);

  const totalNetMonthlyRevenueCents =
    stream1SaasMonthlyCents +
    stream2MarketplaceMonthlyCents +
    stream3BrokerageNetSpreadMonthlyCents +
    stream4QuickpayMonthlyCents;

  const totalGmv = mktGmv + brokGmv;
  const blendedTakeRateBps =
    totalGmv > 0 ? Math.round((totalNetMonthlyRevenueCents * 10_000) / totalGmv) : 0;

  return {
    stream1SaasMonthlyCents,
    stream2MarketplaceMonthlyCents,
    stream3BrokerageGrossMonthlyCents,
    stream3BrokerageCostMonthlyCents,
    stream3BrokerageNetSpreadMonthlyCents,
    stream4QuickpayMonthlyCents,
    totalNetMonthlyRevenueCents,
    totalNetAnnualRunRateCents: totalNetMonthlyRevenueCents * 12,
    blendedTakeRateBps,
  };
}

export interface SubscriptionJournalDraft {
  descriptionEn: string;
  descriptionAr: string;
  lines: JournalLineSpec[];
  validation: BalancedJournalValidation;
}

/**
 * Stream 1 — Builds a strictly balanced US GAAP journal entry for SaaS Subscription billing:
 * DR 1000 Operating Cash — USD Treasury
 * CR 4040 SaaS & White-Label Subscription Revenue
 */
export function buildSubscriptionBillingJournal(params: {
  amountCents: number;
  tenantSlug: string;
  tierNameEn: string;
  tierNameAr: string;
  billingCycle: SubscriptionBillingCycle;
  invoiceNumber: string;
}): SubscriptionJournalDraft {
  const amt = Math.max(0, Math.round(params.amountCents));
  const lines: JournalLineSpec[] = [
    {
      accountCode: '1000',
      accountNameEn: 'Operating Cash — USD Treasury',
      accountNameAr: 'النقد التشغيلي - الخزينة بالدولار',
      debitCents: amt,
      creditCents: 0,
    },
    {
      accountCode: '4040',
      accountNameEn: 'SaaS & White-Label Subscription Revenue',
      accountNameAr: 'إيرادات اشتراكات الباقات والهوية الخاصة',
      debitCents: 0,
      creditCents: amt,
    },
  ];
  const totalDebitCents = lines.reduce((acc, l) => acc + l.debitCents, 0);
  const totalCreditCents = lines.reduce((acc, l) => acc + l.creditCents, 0);
  const imbalanceCents = totalDebitCents - totalCreditCents;
  return {
    descriptionEn: `Subscription ${params.billingCycle} (${params.tierNameEn}) — /${params.tenantSlug} [${params.invoiceNumber}]`,
    descriptionAr: `اشتراك باقة (${params.tierNameAr}) — /${params.tenantSlug} [${params.invoiceNumber}]`,
    lines,
    validation: {
      isValid: imbalanceCents === 0 && totalDebitCents > 0,
      totalDebitCents,
      totalCreditCents,
      imbalanceCents,
      errors: imbalanceCents === 0 ? [] : [`Imbalance of ${imbalanceCents} cents`],
    },
  };
}

// =============================================================================
// HOME PAGE & LANDING PAGES CMS CONTRACTS
// =============================================================================

export interface CmsAnnouncementBanner {
  enabled: boolean;
  tone: 'AMBER' | 'EMERALD' | 'SKY';
  textEn: string;
  textAr: string;
  ctaLabelEn: string;
  ctaLabelAr: string;
  ctaHref: string;
}

export interface CmsHeroSection {
  visible: boolean;
  eyebrowEn: string;
  eyebrowAr: string;
  headlineEn: string;
  headlineAr: string;
  subheadlineEn: string;
  subheadlineAr: string;
  primaryCtaEn: string;
  primaryCtaAr: string;
  primaryCtaHref: string;
  secondaryCtaEn: string;
  secondaryCtaAr: string;
  secondaryCtaHref: string;
  backgroundImageUrl: string;
  heroAltEn: string;
  heroAltAr: string;
}

export interface CmsTrustMetric {
  id: string;
  value: string;
  labelEn: string;
  labelAr: string;
  visible: boolean;
}

export interface CmsGalleryItem {
  id: string;
  imageUrl: string;
  titleEn: string;
  titleAr: string;
  captionEn: string;
  captionAr: string;
  tagEn: string;
  tagAr: string;
  visible: boolean;
  sortOrder: number;
}

export interface CmsCorridorSpotlight {
  id: string;
  originEn: string;
  originAr: string;
  destinationEn: string;
  destinationAr: string;
  distanceKm: number;
  typicalTransitHours: number;
  imageUrl: string;
  visible: boolean;
}

export interface CmsMediaAsset {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  altEn: string;
  altAr: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface HomeCmsConfig {
  version: number;
  publishedAt: string;
  publishedBy: string;
  announcement: CmsAnnouncementBanner;
  hero: CmsHeroSection;
  trustMetrics: CmsTrustMetric[];
  gallery: CmsGalleryItem[];
  corridorSpotlights: CmsCorridorSpotlight[];
  mediaLibrary: CmsMediaAsset[];
}

/**
 * Validates CMS URLs & hrefs to prevent javascript: / unsafe data: injection.
 * Allows relative paths starting with '/' or http(s) URLs only.
 */
export function isSafeCmsUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// =============================================================================
// SESSION SECURITY & WATCHDOG CONFIGURATION
// =============================================================================

export interface SessionSecuritySettings {
  inactivityTimeoutMinutes: number; // default 30 (min 5, max 120)
  warningBeforeMinutes: number; // default 2 (min 1, max 10)
  maxFailedLoginAttemptsAlert: number; // default 3
  notifySuperAdminOnUnauthorizedRoute: boolean;
  updatedAt: string;
  updatedBy: string;
}
