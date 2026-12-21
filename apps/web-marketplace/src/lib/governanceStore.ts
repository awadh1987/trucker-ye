/**
 * Trucker OS (trucker-ye.online) — Unified Operations Governance Store & Engines:
 * - Full Payment Lifecycle (Full/Partial Payments, Holds/Releases, Refunds/Reversals) with US GAAP Double-Entry Invariants
 * - Branded Bilingual Document Builder (eBOL, ePOD, Freight Invoice, Payment Receipt, Rate Confirmation, Statement)
 * - Email Branding, SMTP Config, Bilingual RTL/LTR HTML/Text Templates & Automatic Reply Rules
 * - Users & Items Governance (SKU Catalog, Soft/Safe-Hard Delete, Archive/Restore) & Dispute Evidence Bundles
 */

import crypto from 'crypto';
import {
  CURRENCY_CODES,
  assertSafeIntegerCents,
  buildWhatsAppDeepLink,
  calculateEscrowSplit,
  convertFromUsdCents,
  formatCurrencyFromUsdCents,
  validateBalancedJournalEntry,
  type AutoReplyRule,
  type BrandedDocumentKind,
  type BrandedDocumentPayload,
  type BrandedEmailTemplateId,
  type CurrencyCode,
  type DisputeEvidenceBundle,
  type EmailBrandingConfig,
  type GovernanceAccountStatus,
  type JournalLineSpec,
  type PaymentLedgerSummary,
  type PaymentTransactionRecord,
  type PostedJournalEntry,
  type RenderedEmailPreview,
  type TenantBrandIdentity,
  type WarehouseSkuCatalogItem,
} from '@trucker-os/shared-contracts';
import { getStore, isDemoMockDataEnabled } from './mockStore';
import { getCommsStore, dispatchPlatformNotification, sendOperationalEmail } from './commsEngine';
import { findShipmentByAnyIdentifier } from './operationsEngine';
import { resolveTenantFeeSchedule } from './monetizationCmsStore';

export interface ActiveHoldRecord {
  operationId: string;
  heldCents: number;
  reason: string;
  placedAt: string;
  placedBy: string;
}

export interface GovernanceStoreState {
  paymentTransactions: PaymentTransactionRecord[];
  activeHolds: Record<string, ActiveHoldRecord>;
  emailConfigs: Record<string, EmailBrandingConfig>;
  autoReplyRules: AutoReplyRule[];
  userStatuses: Record<string, { status: GovernanceAccountStatus; reason?: string; updatedAt: string }>;
  skuCatalog: WarehouseSkuCatalogItem[];
}

const globalGov = globalThis as unknown as { __TRUCKER_GOV_STORE_V1__?: GovernanceStoreState };

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function seedGovernanceStore(): GovernanceStoreState {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
  const demoEnabled = isDemoMockDataEnabled();

  return {
    paymentTransactions: demoEnabled
      ? [
          {
            id: 'pay-seed-001',
            referenceCode: 'RCP-2026-1001A',
            operationId: 'shp-001',
            operationRef: 'TRK-YE-2026-1001',
            tenantSlug: 'yemen-grain-traders',
            kind: 'PARTIAL_PAYMENT',
            paymentMethod: 'ESCROW_WALLET',
            amountCents: 120_000,
            feeCents: 0,
            remainingBalanceAfterCents: 65_000,
            displayCurrency: 'USD',
            notesEn: 'Initial escrow deposit tranche (65% funded via Prepaid Escrow Wallet).',
            notesAr: 'دفعة الضمان المالي الأولى (تمويل 65% عبر محفظة الضمان المسبقة).',
            journalEntryId: 'je-seed-101',
            journalBalanced: true,
            actorName: 'Yemen Grain Traders Finance',
            actorRole: 'SHIPPER_ADMIN',
            createdAt: hoursAgo(14),
          },
          {
            id: 'pay-seed-002',
            referenceCode: 'RCP-2026-1002A',
            operationId: 'shp-002',
            operationRef: 'TRK-GCC-2026-1002',
            tenantSlug: 'yemen-grain-traders',
            kind: 'FULL_PAYMENT',
            paymentMethod: 'BANK_WIRE_ACH',
            amountCents: 415_000,
            feeCents: 0,
            remainingBalanceAfterCents: 0,
            displayCurrency: 'SAR',
            notesEn: 'Full cross-border corridor escrow funded via Saudi/Yemen IBAN wire.',
            notesAr: 'تمويل كامل الضمان المالي للممر العابر للحدود عبر التحويل البنكي.',
            journalEntryId: 'je-seed-102',
            journalBalanced: true,
            actorName: 'Yemen Grain Traders Finance',
            actorRole: 'SHIPPER_ADMIN',
            createdAt: hoursAgo(9),
          },
        ]
      : [],
    activeHolds: {},
    emailConfigs: {
      platform: {
        tenantSlug: 'platform',
        senderNameEn: 'Trucker OS Dispatch & Finance',
        senderNameAr: 'تراكر أُو إس — العمليات والمالية',
        senderEmail: 'dispatch@trucker-ye.online',
        replyToEmail: 'support@trucker-ye.online',
        providerMode: process.env.SMTP_HOST ? 'SMTP_LIVE' : 'SANDBOX_PREVIEW',
        smtpHost: process.env.SMTP_HOST || 'smtp.trucker-ye.online',
        smtpPort: Number(process.env.SMTP_PORT) || 587,
        smtpUseTls: true,
        smtpConfigured: Boolean(process.env.SMTP_HOST),
        brandPrimaryColor: '#d97706',
        logoInitials: 'TO',
        signatureEn: 'Trucker OS 24/7 Yemen & GCC Control Desk · https://trucker-ye.online',
        signatureAr: 'غرفة عمليات تراكر أُو إس على مدار الساعة لليمن والخليج · https://trucker-ye.online',
        footerLegalEn:
          'Trucker OS Freight Operating System (trucker-ye.online). Multi-currency USD/SAR/YER escrow ledger verified under US GAAP double-entry controls.',
        footerLegalAr:
          'منصة تراكر أُو إس لإدارة الشحن واللوجستيات (trucker-ye.online). جميع قيود الضمان المالي متوازنة محاسبياً عبر العملات الأربع.',
        supportWhatsApp: '+967777100200',
        updatedAt: hoursAgo(12),
        updatedBy: 'Trucker OS Platform Admin',
      },
      ...(demoEnabled
        ? {
            'al-saeed-overland': {
              tenantSlug: 'al-saeed-overland',
              senderNameEn: 'Al-Saeed Overland Freight Desk',
              senderNameAr: 'مكتب عمليات السعيد للنقل البري',
              senderEmail: 'dispatch@alsaeed-freight.ye',
              replyToEmail: 'dispatch@alsaeed-freight.ye',
              providerMode: process.env.SMTP_HOST ? ('SMTP_LIVE' as const) : ('SANDBOX_PREVIEW' as const),
              smtpHost: process.env.SMTP_HOST || 'smtp.trucker-ye.online',
              smtpPort: 587,
              smtpUseTls: true,
              smtpConfigured: Boolean(process.env.SMTP_HOST),
              brandPrimaryColor: '#d97706',
              logoInitials: 'AS',
              signatureEn: 'Al-Saeed Overland Freight · Sana’a, Aden & Al Wadeeah Corridor Specialists',
              signatureAr: 'شركة السعيد للنقل البري واللوجستيات · خبراء ممرات صنعاء وعدن والوديعة',
              footerLegalEn: 'CR-YE-SAN-44109 · Verified Hybrid Carrier & Broker on trucker-ye.online',
              footerLegalAr: 'سجل تجاري CR-YE-SAN-44109 · ناقل ووسيط هجين موثق عبر trucker-ye.online',
              supportWhatsApp: '+967771223344',
              updatedAt: hoursAgo(6),
              updatedBy: 'Al-Saeed Fleet Admin',
            },
          }
        : {}),
    },
    autoReplyRules: [
      {
        id: 'ar-001',
        tenantSlug: 'platform',
        triggerType: 'INBOUND_INQUIRY',
        enabled: true,
        nameEn: 'Instant Bilingual Inquiry Receipt',
        nameAr: 'رد تلقائي فوري على الاستفسارات',
        slaHours: 1,
        afterHoursOnly: false,
        includeTrackingLink: true,
        includeWhatsAppLink: true,
        subjectEn: 'We received your Trucker OS request — Ref {{reference}}',
        subjectAr: 'تم استلام طلبك في تراكر أُو إس — مرجع {{reference}}',
        bodyEn:
          'Thank you for contacting Trucker OS (trucker-ye.online). Your inquiry {{reference}} has been routed to our Yemen & GCC dispatch team. Expected response time: within {{sla_hours}} hour(s).',
        bodyAr:
          'شكراً لتواصلك مع منصة تراكر أُو إس (trucker-ye.online). تم استلام طلبك رقم {{reference}} وتوجيهه لفريق عمليات اليمن والخليج، وسيتم الرد خلال {{sla_hours}} ساعة.',
        updatedAt: hoursAgo(10),
      },
      {
        id: 'ar-002',
        tenantSlug: 'platform',
        triggerType: 'SUPPORT_TICKET_CREATED',
        enabled: true,
        nameEn: '24/7 Support Ticket Acknowledgment',
        nameAr: 'تأكيد فتح تذكرة خدمة العملاء 24/7',
        slaHours: 2,
        afterHoursOnly: false,
        includeTrackingLink: true,
        includeWhatsAppLink: true,
        subjectEn: 'Support Ticket {{reference}} Opened — Trucker OS 24/7 Care',
        subjectAr: 'تم فتح تذكرة الدعم {{reference}} — خدمة عملاء تراكر أُو إس',
        bodyEn:
          'Your support ticket {{reference}} is active with our operations desk. You can reply to this email or continue immediately on WhatsApp.',
        bodyAr:
          'تذكرتك رقم {{reference}} قيد المتابعة الآن لدى فريق العمليات. يمكنك الرد على هذا البريد أو المتابعة الفورية عبر واتساب.',
        updatedAt: hoursAgo(10),
      },
      {
        id: 'ar-003',
        tenantSlug: 'platform',
        triggerType: 'DISPUTE_OPENED',
        enabled: true,
        nameEn: 'Dispute & Escrow Hold Compliance Notice',
        nameAr: 'إشعار مراجعة النزاع وتجميد الضمان',
        slaHours: 4,
        afterHoursOnly: false,
        includeTrackingLink: true,
        includeWhatsAppLink: true,
        subjectEn: 'Compliance & Evidence Review Opened — Case {{reference}}',
        subjectAr: 'تم فتح ملف مراجعة الامتثال والأدلة — ملف {{reference}}',
        bodyEn:
          'Our Trust & Compliance specialists have received case {{reference}}. Escrow funds remain protected while GPS geofence logs, ePOD signatures, and cargo photos are audited.',
        bodyAr:
          'استلم فريق الثقة والامتثال الملف رقم {{reference}}. تبقى أموال الضمان محمية بالكامل لحين مطابقة سجلات التتبع وبوليصة التسليم والصور.',
        updatedAt: hoursAgo(8),
      },
      {
        id: 'ar-004',
        tenantSlug: 'platform',
        triggerType: 'AFTER_HOURS_CORRIDOR',
        enabled: true,
        nameEn: 'Night Rest-Window & Border Queue Notice (22:00–05:00 AST)',
        nameAr: 'تنبيه ساعات الراحة الليلية والمنافذ (10م – 5ص)',
        slaHours: 6,
        afterHoursOnly: true,
        includeTrackingLink: true,
        includeWhatsAppLink: true,
        subjectEn: 'After-Hours Dispatch Received — {{reference}} (Emergency WhatsApp Active)',
        subjectAr: 'تم استلام رسالتك خارج ساعات الذروة — {{reference}} (واتساب الطوارئ متاح)',
        bodyEn:
          'Your message {{reference}} was received during the Yemen/GCC night rest window (22:00–05:00 AST). Non-urgent carrier calls resume at 05:00 AST; for urgent roadside emergencies use our 24/7 WhatsApp desk.',
        bodyAr:
          'تم استلام رسالتك {{reference}} خلال فترة راحة السائقين الليلية (10م–5ص بتوقيت اليمن والخليج). للحالات الطارئة على الطريق يتوفر فريق الواتساب على مدار الساعة.',
        updatedAt: hoursAgo(5),
      },
    ],
    userStatuses: {},
    skuCatalog: demoEnabled
      ? [
          {
            id: 'sku-001',
            skuCode: 'YE-FLR-50KG',
            nameEn: 'Enriched Wheat Flour (50kg Sacks)',
            nameAr: 'دقيق قمح مدعم (أكياس 50 كجم)',
            category: 'Staple Foods',
            uom: 'PALLET',
            unitWeightKg: 1000,
            quantityOnHand: 420,
            unitValueCents: 68_000,
            warehouseCode: 'WH-ADE-01',
            tenantSlug: 'yemen-grain-traders',
            status: 'ACTIVE',
            archived: false,
            updatedAt: hoursAgo(4),
          },
          {
            id: 'sku-002',
            skuCode: 'MED-CLD-2C8C',
            nameEn: 'Pharmaceutical Cold-Chain Cartons (+2°C to +8°C)',
            nameAr: 'مستلزمات طبية مبردة (+2 إلى +8 درجة)',
            category: 'Medical / Cold Chain',
            uom: 'CARTON',
            unitWeightKg: 18,
            quantityOnHand: 860,
            unitValueCents: 42_500,
            warehouseCode: 'WH-JED-02',
            tenantSlug: 'yemen-grain-traders',
            status: 'ACTIVE',
            archived: false,
            updatedAt: hoursAgo(2),
          },
          {
            id: 'sku-003',
            skuCode: 'SOL-INV-5KW',
            nameEn: 'Hybrid Solar Inverters & Lithium Packs',
            nameAr: 'محولات طاقة شمسية وبطاريات ليثيوم',
            category: 'Energy & Industrial',
            uom: 'PALLET',
            unitWeightKg: 750,
            quantityOnHand: 64,
            unitValueCents: 310_000,
            warehouseCode: 'WH-SAH-01',
            tenantSlug: 'al-saeed-overland',
            status: 'LOW_STOCK',
            archived: false,
            updatedAt: hoursAgo(7),
          },
          {
            id: 'sku-004',
            skuCode: 'YE-MOC-25KG',
            nameEn: 'Export-Grade Yemeni Mocha Coffee Beans (25kg Jute)',
            nameAr: 'بن يمني فاخر للتصدير (أكياس خيش 25 كجم)',
            category: 'Export Commodities',
            uom: 'PALLET',
            unitWeightKg: 800,
            quantityOnHand: 155,
            unitValueCents: 440_000,
            warehouseCode: 'WH-MUK-01',
            tenantSlug: 'hadramout-exports',
            status: 'ACTIVE',
            archived: false,
            updatedAt: hoursAgo(11),
          },
        ]
      : [],
  };
}

export function getGovernanceStore(): GovernanceStoreState {
  if (!globalGov.__TRUCKER_GOV_STORE_V1__) {
    globalGov.__TRUCKER_GOV_STORE_V1__ = seedGovernanceStore();
  }
  return globalGov.__TRUCKER_GOV_STORE_V1__;
}

/**
 * Posts a strictly balanced US GAAP double-entry journal to `getStore().journals`.
 * Rejects any entry where SUM(debitCents) !== SUM(creditCents) or total <= 0.
 */
export function postBalancedGovernanceJournal(params: {
  reference: string;
  descriptionEn: string;
  descriptionAr: string;
  lines: JournalLineSpec[];
}): PostedJournalEntry {
  const validation = validateBalancedJournalEntry(params.lines);
  if (!validation.isValid) {
    throw new Error(`US GAAP invariant violation: ${validation.errors.join(' ')}`);
  }

  const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();
  const entry: PostedJournalEntry = {
    id: `je-gov-${suffix.toLowerCase()}`,
    entryNumber: `JE-GOV-${suffix}`,
    referenceType: 'ESCROW_SETTLEMENT',
    referenceId: params.reference,
    descriptionEn: params.descriptionEn,
    descriptionAr: params.descriptionAr,
    postedAt: new Date().toISOString(),
    postedByName: 'Trucker OS Treasury',
    postedByRole: 'PLATFORM_OPS',
    isBalanced: validation.totalDebitCents === validation.totalCreditCents,
    totalDebitCents: validation.totalDebitCents,
    totalCreditCents: validation.totalCreditCents,
    lines: params.lines,
  };

  getStore().journalEntries.unshift(entry);
  return entry;
}

/**
 * Computes exact integer-cent payment & lifecycle summary for any shipment/operation.
 */
export function computeOperationPaymentSummary(operationId: string): PaymentLedgerSummary | null {
  const shipment = findShipmentByAnyIdentifier(operationId);
  if (!shipment) return null;

  const gov = getGovernanceStore();
  const txs = gov.paymentTransactions
    .filter((tx) => tx.operationId === shipment.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const contractTotalCents = assertSafeIntegerCents(Math.round(shipment.rate || 0), 'contractTotalCents');
  let paidCents = 0;
  let refundedCents = 0;
  let cancellationFeeCents = 0;

  for (const tx of txs) {
    if (tx.kind === 'FULL_PAYMENT' || tx.kind === 'PARTIAL_PAYMENT') {
      paidCents += tx.amountCents;
    } else if (tx.kind === 'FULL_REFUND' || tx.kind === 'PARTIAL_REFUND') {
      refundedCents += tx.amountCents;
    } else if (tx.kind === 'CANCELLATION_FEE') {
      cancellationFeeCents += tx.amountCents;
    }
  }

  // If shipment escrow is already funded/settled in seed data with no explicit tx, reflect that cleanly
  if (
    paidCents === 0 &&
    (shipment.escrowStatus === 'FUNDED' ||
      shipment.escrowStatus === 'FUEL_ADVANCE_DISBURSED' ||
      shipment.escrowStatus === 'RELEASED_SETTLED')
  ) {
    paidCents = contractTotalCents;
  }

  const hold = gov.activeHolds[shipment.id];
  const heldCents = hold ? hold.heldCents : 0;
  const netPaidCents = Math.max(0, paidCents - refundedCents);
  const remainingBalanceCents = Math.max(0, contractTotalCents - netPaidCents);

  let paymentState: PaymentLedgerSummary['paymentState'] = 'UNPAID';
  if (hold && heldCents > 0) {
    paymentState = 'ON_HOLD';
  } else if (refundedCents > 0 && refundedCents >= paidCents && paidCents > 0) {
    paymentState = 'REFUNDED';
  } else if (refundedCents > 0) {
    paymentState = 'PARTIALLY_REFUNDED';
  } else if (paidCents >= contractTotalCents && contractTotalCents > 0) {
    paymentState = 'PAID_IN_FULL';
  } else if (paidCents > 0) {
    paymentState = 'PARTIALLY_PAID';
  }

  const lifecycleState: PaymentLedgerSummary['lifecycleState'] = shipment.archived
    ? 'ARCHIVED'
    : shipment.status === 'CANCELLED'
    ? 'CANCELLED'
    : shipment.closedAt || shipment.status === 'SETTLED'
    ? 'CLOSED'
    : 'ACTIVE';

  return {
    operationId: shipment.id,
    operationRef: shipment.ref,
    contractTotalCents,
    paidCents,
    heldCents,
    refundedCents,
    cancellationFeeCents,
    remainingBalanceCents,
    paymentState,
    isHeld: Boolean(hold && heldCents > 0),
    holdReason: hold?.reason,
    holdPlacedAt: hold?.placedAt,
    holdPlacedBy: hold?.placedBy,
    lifecycleState,
    archived: Boolean(shipment.archived),
    transactions: txs,
  };
}

/**
 * Builds a branded bilingual eBOL, ePOD, Freight Invoice, Payment Receipt, Rate Confirmation, or Account Statement.
 */
export function buildBrandedDocument(params: {
  operationId: string;
  kind: BrandedDocumentKind;
  issuerTenantSlug?: string;
}): BrandedDocumentPayload | null {
  const shipment = findShipmentByAnyIdentifier(params.operationId);
  if (!shipment) return null;

  const store = getStore();
  const paymentSummary = computeOperationPaymentSummary(shipment.id);
  const tenant =
    store.tenants.find((tn) => tn.slug === (params.issuerTenantSlug || shipment.assignedCarrierSlug || shipment.shipperSlug)) ||
    store.tenants[0];

  const issuerBrand: TenantBrandIdentity = tenant
    ? {
        tenantSlug: tenant.slug,
        nameEn: tenant.name_en,
        nameAr: tenant.name_ar,
        primaryColor: tenant.branding?.primary_color || '#d97706',
        accentColor: tenant.branding?.accent_color || '#10b981',
        logoInitials: tenant.branding?.logo_initials || 'TO',
        logoUrl: tenant.branding?.logo_url,
        commercialRegId: tenant.branding?.commercial_reg_id || 'CR-YE-2026-001',
        taxId: `TAX-${tenant.country_iso2}-${tenant.id.slice(-5).toUpperCase()}`,
        cityEn: tenant.city_en,
        cityAr: tenant.city_ar,
        phone: tenant.contact_phone,
        email: tenant.contact_email,
        website: `https://${tenant.slug}.trucker-ye.online`,
      }
    : {
        tenantSlug: 'trucker-os',
        nameEn: 'Trucker OS Freight Systems',
        nameAr: 'منصة تراكر أُو إس للشحن',
        primaryColor: '#d97706',
        accentColor: '#10b981',
        logoInitials: 'TO',
        commercialRegId: 'CR-YE-OS-2026',
        cityEn: 'Aden & Sana’a',
        cityAr: 'عدن وصنعاء',
        phone: '+967777100200',
        email: 'dispatch@trucker-ye.online',
        website: 'https://trucker-ye.online',
      };

  const feeSchedule = resolveTenantFeeSchedule(
    shipment.assignedCarrierSlug || shipment.shipperSlug || null
  );
  const split = calculateEscrowSplit({
    grossAmountCents: Math.max(100, shipment.rate),
    platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
    fuelAdvanceCents: shipment.fuelAdvanceCents || 0,
    quickpayElected: Boolean(shipment.quickpayElected),
    quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
  });

  const docs = store.documents.filter((d) => d.shipmentId === shipment.id);
  const epodDoc = docs.find((d) => d.category === 'EPOD');
  const sealPhotos = docs.filter((d) => d.category === 'SEAL_PHOTO' || d.category === 'LOADING_PHOTO');

  const docTitles: Record<BrandedDocumentKind, { prefix: string; en: string; ar: string }> = {
    EBOL: { prefix: 'BOL', en: 'Electronic Bill of Lading (eBOL)', ar: 'بوليصة الشحن الإلكترونية (eBOL)' },
    EPOD: { prefix: 'POD', en: 'Electronic Proof of Delivery (ePOD)', ar: 'إثبات التسليم الإلكتروني (ePOD)' },
    FREIGHT_INVOICE: { prefix: 'INV', en: 'Freight Bill & Escrow Invoice', ar: 'فاتورة شحن وضمان مالي' },
    PAYMENT_RECEIPT: { prefix: 'RCP', en: 'Official Payment & Settlement Receipt', ar: 'إيصال سداد وتسوية مالية رسمي' },
    RATE_CONFIRMATION: { prefix: 'RCF', en: 'Carrier Rate Confirmation & Charter Agreement', ar: 'تأكيد سعر النقل واتفاقية الاستئجار' },
    ACCOUNT_STATEMENT: { prefix: 'STM', en: 'Multi-Currency Escrow & Account Statement', ar: 'كشف حساب الضمان والتسويات متعدد العملات' },
  };

  const meta = docTitles[params.kind] || docTitles.FREIGHT_INVOICE;
  const docNum = `${meta.prefix}-${shipment.ref.replace(/^TRK-/, '')}`;

  const currencies = {} as Record<CurrencyCode, { formattedEn: string; formattedAr: string }>;
  for (const c of CURRENCY_CODES) {
    const conv = convertFromUsdCents(shipment.rate, c, store.fxRates);
    currencies[c] = { formattedEn: conv.formattedEn, formattedAr: conv.formattedAr };
  }

  const lineItems =
    shipment.skuItems && shipment.skuItems.length > 0
      ? shipment.skuItems.map((sku, i) => ({
          code: sku.skuCode,
          descriptionEn: sku.descriptionEn,
          descriptionAr: sku.descriptionAr,
          quantity: sku.quantity,
          uom: sku.uom,
          weightKg: sku.weightKg,
          amountCents: i === 0 ? shipment.rate : 0,
        }))
      : [
          {
            code: shipment.ref,
            descriptionEn: `${shipment.titleEn} (${shipment.route})`,
            descriptionAr: `${shipment.titleAr} (${shipment.routeAr || shipment.route})`,
            quantity: 1,
            uom: 'TRIP',
            weightKg: shipment.cargoWeightKg || 22000,
            amountCents: shipment.rate,
          },
        ];

  return {
    documentNumber: docNum,
    kind: params.kind,
    titleEn: meta.en,
    titleAr: meta.ar,
    issuedAt: new Date().toISOString(),
    operationId: shipment.id,
    operationRef: shipment.ref,
    verificationCode: crypto
      .createHash('sha256')
      .update(`${docNum}:${shipment.id}:${shipment.rate}`)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase(),
    trackingUrl: shipment.trackingToken
      ? `https://track.trucker-ye.online/${shipment.trackingToken}`
      : `https://trucker-ye.online/shipments/${shipment.id}`,
    issuerBrand,
    counterparty: {
      nameEn: shipment.shipperNameEn || 'Verified Shipper Organization',
      nameAr: shipment.shipperNameAr || 'شركة شحن وتجارة موثقة',
      roleEn: 'Shipper / Consignor',
      roleAr: 'الشاحن / المُرسِل',
      phone: shipment.contactPhone || '+967777889900',
      cityEn: shipment.route.split('→')[0]?.trim() || 'Aden',
      cityAr: (shipment.routeAr || shipment.route).split('←')[0]?.trim() || 'عدن',
    },
    corridor: {
      routeEn: shipment.route,
      routeAr: shipment.routeAr || shipment.route,
      equipmentType: String(shipment.requiredTruckType || 'FLATBED_12M'),
      truckPlate: shipment.assignedTruckPlate,
      driverName: shipment.driverName,
      sealNumber: `SL-${shipment.ref.slice(-4)}`,
      status: String(shipment.status),
    },
    lineItems,
    totalsCents: {
      subtotalCents: shipment.rate,
      platformFeeCents: split.platformCommissionCents,
      fuelAdvanceCents: split.fuelAdvanceCents,
      quickpayFeeCents: split.quickpayFeeCents,
      paidToDateCents: paymentSummary?.paidCents ?? 0,
      refundedCents: paymentSummary?.refundedCents ?? 0,
      heldCents: paymentSummary?.heldCents ?? 0,
      balanceDueCents: paymentSummary?.remainingBalanceCents ?? shipment.rate,
    },
    currencyBreakdown: currencies,
    signatures: {
      shipperSigned: true,
      carrierSigned: Boolean(shipment.assignedCarrierSlug || shipment.driverName),
      receiverSigned: Boolean(shipment.deliveryConfirmedByShipper || epodDoc),
      receiverName: epodDoc?.signerName,
      signedAt: epodDoc?.uploadedAt,
      signatureUrl: epodDoc?.signatureUrl,
      sealPhotoCount: sealPhotos.length,
    },
    notesEn:
      paymentSummary?.isHeld
        ? `Notice: Payment hold active (${paymentSummary.holdReason}). Funds remain secured in US GAAP Escrow Trust Account 2150 pending review.`
        : 'All amounts are stored in exact integer USD cents and converted using live Trucker OS treasury rates across USD, SAR, YER (Aden), and YER (Sana’a).',
    notesAr:
      paymentSummary?.isHeld
        ? `تنبيه: يوجد تجميد مالي نشط (${paymentSummary.holdReason}). المبلغ محفوظ بأمان في حساب احتياطي الضمان 2150 لحين استكمال المراجعة.`
        : 'جميع القيم المالية محفوظة بدقة السنت الأمريكي ومحوّلة بأسعار صرف تراكر أُو إس المعتمدة عبر العملات الأربع (دولار، ريال سعودي، ريال عدن، ريال صنعاء).',
  };
}

/**
 * Renders branded bilingual (RTL Arabic + LTR English) HTML & plain-text email templates.
 * All dynamic fields are strictly HTML-escaped.
 */
export function renderBrandedEmailTemplate(params: {
  templateId: BrandedEmailTemplateId;
  tenantSlug?: string;
  recipientName?: string;
  operationRef?: string;
  amountUsdCents?: number;
  customMessageEn?: string;
  customMessageAr?: string;
  trackingUrl?: string;
}): RenderedEmailPreview {
  const gov = getGovernanceStore();
  const store = getStore();
  const cfg = gov.emailConfigs[params.tenantSlug || 'platform'] || gov.emailConfigs.platform;
  const ref = params.operationRef || 'TRK-REF-001';
  const recipient = params.recipientName || 'Valued Partner';
  const trackLink = params.trackingUrl || `https://trucker-ye.online/track/${encodeURIComponent(ref)}`;
  const amtCents = params.amountUsdCents ?? 185_000;

  const usd = formatCurrencyFromUsdCents(amtCents, 'USD', 'en', store.fxRates);
  const sar = formatCurrencyFromUsdCents(amtCents, 'SAR', 'en', store.fxRates);
  const yerA = formatCurrencyFromUsdCents(amtCents, 'YER_ADEN', 'ar', store.fxRates);
  const yerS = formatCurrencyFromUsdCents(amtCents, 'YER_SANAA', 'ar', store.fxRates);

  const templateCopy: Record<
    BrandedEmailTemplateId,
    { subjectEn: string; subjectAr: string; headlineEn: string; headlineAr: string; bodyEn: string; bodyAr: string }
  > = {
    REGISTRATION_VERIFY: {
      subjectEn: `Welcome to ${cfg.senderNameEn} — Verify Your Account`,
      subjectAr: `مرحباً بك في ${cfg.senderNameAr} — توثيق الحساب`,
      headlineEn: 'Account Verification & Onboarding Ready',
      headlineAr: 'حسابك جاهز للتفعيل والتوثيق',
      bodyEn: `Hello ${recipient}, your Trucker OS portal account is ready. Complete WhatsApp 2FA verification to unlock live Yemen & GCC loads, escrow settlements, and fleet tools.`,
      bodyAr: `مرحباً ${recipient}، حسابك في منصة تراكر أُو إس جاهز. أكمل التحقق الثنائي عبر واتساب للاستفادة من شحنات اليمن والخليج والضمان المالي.`,
    },
    PASSWORD_RESET: {
      subjectEn: `Security Alert: Password Reset Requested (${cfg.senderNameEn})`,
      subjectAr: `تنبيه أمني: طلب إعادة تعيين كلمة المرور (${cfg.senderNameAr})`,
      headlineEn: 'One-Time Security Reset Code',
      headlineAr: 'رمز إعادة تعيين كلمة المرور لمرة واحدة',
      bodyEn: `A password reset was requested for ${recipient}. Confirm via your registered WhatsApp OTP within 10 minutes or ignore this message if you did not request it.`,
      bodyAr: `تم طلب إعادة تعيين كلمة المرور لحساب ${recipient}. يُرجى التأكيد عبر رمز واتساب خلال 10 دقائق أو تجاهل الرسالة إذا لم تقم بالطلب.`,
    },
    SECURITY_ALERT: {
      subjectEn: `Account Security & 2FA Verification Notice — ${cfg.senderNameEn}`,
      subjectAr: `إشعار أمان الحساب والتحقق الثنائي — ${cfg.senderNameAr}`,
      headlineEn: 'Protected Action Verified',
      headlineAr: 'تم توثيق إجراء محمي على الحساب',
      bodyEn: `A sensitive account or financial governance action was recorded on ${ref}. Every privileged change is logged in the immutable audit trail.`,
      bodyAr: `تم تسجيل إجراء حساس أو مالي على ${ref}. يتم حفظ كافة التعديلات في سجل التدقيق غير القابل للتعديل.`,
    },
    BID_AWARD_RENTAL: {
      subjectEn: `Load Awarded & Carrier Assigned — ${ref}`,
      subjectAr: `تمت ترسية الشحنة وتعيين الناقل — ${ref}`,
      headlineEn: `Dispatch Confirmed for ${ref}`,
      headlineAr: `تأكيد الترسية والانطلاق للشحنة ${ref}`,
      bodyEn: `Congratulations ${recipient}! Freight agreement ${ref} has been awarded at ${usd} (${sar}). Please fund or verify escrow to unlock the 40% fuel advance.`,
      bodyAr: `تهانينا ${recipient}! تمت ترسية عقد النقل ${ref} بقيمة ${usd} (${yerA} / ${yerS}). يُرجى التحقق من الضمان المالي لإتاحة سلفة الوقود 40%.`,
    },
    RATE_CONFIRMATION: {
      subjectEn: `Rate Confirmation & Charter Contract — ${ref}`,
      subjectAr: `تأكيد سعر النقل وعقد التشغيل — ${ref}`,
      headlineEn: `Official Rate Confirmation (${ref})`,
      headlineAr: `تأكيد السعر الرسمي (${ref})`,
      bodyEn: `Contracted freight rate for ${ref} is locked at ${usd} (${sar} | ${yerA} | ${yerS}) with 0.5-mile geofence detention protection and US GAAP escrow settlement.`,
      bodyAr: `تم تثبيت أجر النقل للشحنة ${ref} بمبلغ ${usd} (${sar} | ${yerA} | ${yerS}) مع حماية السياج الجغرافي والضمان المالي المتوازن.`,
    },
    MILESTONE_GEOFENCE_EPOD: {
      subjectEn: `Live Milestone & ePOD Delivery Update — ${ref}`,
      subjectAr: `تحديث المسار وإثبات التسليم ePOD — ${ref}`,
      headlineEn: `Geofence & ePOD Status Update (${ref})`,
      headlineAr: `تحديث السياج الجغرافي وإثبات التسليم (${ref})`,
      bodyEn: `Shipment ${ref} reached a verified GPS checkpoint. Inspect signed eBOL/ePOD documents, cargo seal photos, and live corridor ETA in your portal.`,
      bodyAr: `وصلت الشحنة ${ref} إلى نقطة تحقق جغرافية موثقة. يمكنك مراجعة بوليصة eBOL/ePOD الموقعة وصور الأختام عبر البوابة.`,
    },
    INVOICE_RECEIPT: {
      subjectEn: `Freight Invoice & Payment Receipt — ${ref} (${usd})`,
      subjectAr: `فاتورة الشحن وإيصال السداد — ${ref} (${usd})`,
      headlineEn: `Balanced Multi-Currency Receipt (${ref})`,
      headlineAr: `إيصال سداد متعدد العملات (${ref})`,
      bodyEn: `Payment recorded for ${ref}: ${usd} | ${sar} | ${yerA} | ${yerS}. Posted under balanced US GAAP double-entry ledger controls.`,
      bodyAr: `تم قيد الدفعة للشحنة ${ref} بقيمة ${usd} | ${sar} | ${yerA} | ${yerS} بقيود محاسبية مزدوجة متوازنة.`,
    },
    PAYMENT_HOLD_REFUND: {
      subjectEn: `Payment Hold / Refund Ledger Update — ${ref}`,
      subjectAr: `تحديث تجميد أو استرداد الدفعة — ${ref}`,
      headlineEn: `Escrow Hold or Refund Reversal Recorded (${ref})`,
      headlineAr: `تم تسجيل تجميد أو استرداد مالي (${ref})`,
      bodyEn: `A payment hold, release, or refund reversal (${usd}) was posted for ${ref} with a balanced double-entry accounting record and full audit trail.`,
      bodyAr: `تم تسجيل إجراء تجميد أو فك تجميد أو استرداد مالي (${usd}) للشحنة ${ref} بقيد محاسبي عكسي متوازن وسجل تدقيق كامل.`,
    },
    SUPPORT_TICKET_DISPUTE: {
      subjectEn: `24/7 Support & Dispute Desk Update — ${ref}`,
      subjectAr: `تحديث خدمة العملاء ومركز النزاعات 24/7 — ${ref}`,
      headlineEn: `Support Case ${ref} Active`,
      headlineAr: `تذكرة الدعم والنزاع ${ref} قيد المتابعة`,
      bodyEn: `Our Yemen & GCC Support & Compliance team is actively reviewing ${ref}. Reply directly to this email or contact our 24/7 WhatsApp desk (${cfg.supportWhatsApp}).`,
      bodyAr: `يقوم فريق الدعم والامتثال لليمن والخليج بمتابعة ${ref} حالياً. يمكنك الرد على هذا البريد أو مراسلة واتساب 24/7 (${cfg.supportWhatsApp}).`,
    },
  };

  const c = templateCopy[params.templateId] || templateCopy.INVOICE_RECEIPT;
  const finalBodyEn = params.customMessageEn?.trim() || c.bodyEn;
  const finalBodyAr = params.customMessageAr?.trim() || c.bodyAr;
  const accent = /^#[0-9a-f]{3,8}$/i.test(cfg.brandPrimaryColor) ? cfg.brandPrimaryColor : '#d97706';
  const waLink = buildWhatsAppDeepLink({
    phone: cfg.supportWhatsApp,
    locale: 'ar',
    operationRef: ref,
  });

  const buildHtml = (dir: 'ltr' | 'rtl', sender: string, headline: string, body: string, ctaLabel: string, sig: string, legal: string) => `<!DOCTYPE html>
<html lang="${dir === 'rtl' ? 'ar' : 'en'}" dir="${dir}">
<body style="margin:0;padding:24px;background:#0f172a;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#e2e8f0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#111827;border:1px solid #1f2937;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:20px 24px;background:#0b1220;border-bottom:3px solid ${escapeHtml(accent)};">
        <div style="font-size:16px;font-weight:800;color:#ffffff;">${escapeHtml(sender)}</div>
        <div style="font-size:12px;color:#94a3b8;margin-top:4px;">${escapeHtml(cfg.senderEmail)} · Ref ${escapeHtml(ref)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <h2 style="margin:0 0 12px 0;font-size:18px;color:#f8fafc;">${escapeHtml(headline)}</h2>
        <p style="margin:0 0 18px 0;font-size:14px;line-height:1.7;color:#cbd5e1;">${escapeHtml(body)}</p>
        <div style="padding:14px 16px;background:#0f172a;border:1px solid #334155;border-radius:10px;font-size:12px;color:#e2e8f0;margin-bottom:20px;">
          <strong>USD:</strong> ${escapeHtml(usd)} &nbsp;|&nbsp; <strong>SAR:</strong> ${escapeHtml(sar)}<br/>
          <strong>YER (Aden):</strong> ${escapeHtml(yerA)} &nbsp;|&nbsp; <strong>YER (Sana'a):</strong> ${escapeHtml(yerS)}
        </div>
        <a href="${escapeHtml(trackLink)}" style="display:inline-block;padding:11px 20px;background:${escapeHtml(accent)};color:#0f172a;font-weight:700;font-size:13px;border-radius:10px;text-decoration:none;">${escapeHtml(ctaLabel)}</a>
        <a href="${escapeHtml(waLink)}" style="display:inline-block;margin-inline-start:10px;padding:11px 16px;background:#10b981;color:#06281c;font-weight:700;font-size:13px;border-radius:10px;text-decoration:none;">WhatsApp 24/7</a>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;background:#0b1220;border-top:1px solid #1f2937;font-size:11px;color:#94a3b8;line-height:1.6;">
        <div style="font-weight:600;color:#cbd5e1;margin-bottom:4px;">${escapeHtml(sig)}</div>
        <div>${escapeHtml(legal)}</div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    templateId: params.templateId,
    subjectEn: c.subjectEn,
    subjectAr: c.subjectAr,
    htmlEn: buildHtml('ltr', cfg.senderNameEn, c.headlineEn, finalBodyEn, 'Open Portal & Tracking', cfg.signatureEn, cfg.footerLegalEn),
    htmlAr: buildHtml('rtl', cfg.senderNameAr, c.headlineAr, finalBodyAr, 'فتح البوابة والتتبع الحي', cfg.signatureAr, cfg.footerLegalAr),
    textEn: `${cfg.senderNameEn}\n\n${c.headlineEn}\n${finalBodyEn}\n\nUSD: ${usd} | SAR: ${sar} | YER (Aden): ${yerA} | YER (Sana'a): ${yerS}\nPortal: ${trackLink}\n\n${cfg.signatureEn}`,
    textAr: `${cfg.senderNameAr}\n\n${c.headlineAr}\n${finalBodyAr}\n\nUSD: ${usd} | SAR: ${sar} | YER (عدن): ${yerA} | YER (صنعاء): ${yerS}\nالرابط: ${trackLink}\n\n${cfg.signatureAr}`,
  };
}

/**
 * Evaluates and dispatches a matching automatic reply rule for an inbound email, inquiry, ticket, or dispute.
 */
export async function triggerAutoReplyRule(params: {
  triggerType: AutoReplyRule['triggerType'];
  recipientEmail: string;
  referenceCode: string;
  tenantSlug?: string;
}): Promise<{ matchedRule: AutoReplyRule | null; subjectEn: string; subjectAr: string; bodyEn: string; bodyAr: string }> {
  const gov = getGovernanceStore();
  const rule =
    gov.autoReplyRules.find(
      (r) => r.enabled && r.triggerType === params.triggerType && r.tenantSlug === (params.tenantSlug || 'platform')
    ) ||
    gov.autoReplyRules.find((r) => r.enabled && r.triggerType === params.triggerType) ||
    null;

  if (!rule) {
    return {
      matchedRule: null,
      subjectEn: `Receipt Confirmation — ${params.referenceCode}`,
      subjectAr: `تأكيد استلام — ${params.referenceCode}`,
      bodyEn: `Your request ${params.referenceCode} has been received.`,
      bodyAr: `تم استلام طلبك رقم ${params.referenceCode}.`,
    };
  }

  const fill = (tpl: string) =>
    tpl
      .replace(/\{\{reference\}\}/g, params.referenceCode)
      .replace(/\{\{sla_hours\}\}/g, String(rule.slaHours));

  const subjectEn = fill(rule.subjectEn);
  const subjectAr = fill(rule.subjectAr);
  const bodyEn = fill(rule.bodyEn);
  const bodyAr = fill(rule.bodyAr);

  await sendOperationalEmail({
    to: params.recipientEmail,
    templateType: 'DISPUTE_ALERT',
    subjectEn,
    subjectAr,
    bodyEn,
    bodyAr,
    operationId: params.referenceCode,
  });

  dispatchPlatformNotification({
    recipientRoleScope: 'ADMIN',
    category: 'ADMIN_GOVERNANCE',
    priority: 'NORMAL',
    titleEn: `Auto-Reply Dispatched (${rule.triggerType})`,
    titleAr: `تم إرسال الرد التلقائي (${rule.nameAr})`,
    bodyEn: `Sent bilingual acknowledgment for ${params.referenceCode} to ${params.recipientEmail}.`,
    bodyAr: `تم إرسال تأكيد ثنائي اللغة للمرجع ${params.referenceCode} إلى ${params.recipientEmail}.`,
    deepLink: '/platform-admin',
    channels: ['IN_APP', 'EMAIL'],
  });

  return { matchedRule: rule, subjectEn, subjectAr, bodyEn, bodyAr };
}

/**
 * Compiles a complete 1-click Dispute & Claim Evidence Bundle combining operation timeline,
 * chat log, uploaded photos/PDFs, GPS/geofence checkpoints, and balanced GAAP ledger entries.
 */
export function buildDisputeEvidenceBundle(operationId: string): DisputeEvidenceBundle | null {
  const shipment = findShipmentByAnyIdentifier(operationId);
  if (!shipment) return null;

  const store = getStore();
  const comms = getCommsStore();
  const paymentSummary = computeOperationPaymentSummary(shipment.id)!;

  const auditEvents = store.auditEvents.filter((e) => e.shipmentId === shipment.id);
  const chatMessages = comms.messages.filter((m) => m.operationId === shipment.id);
  const attachments = [
    ...store.documents.filter((d) => d.shipmentId === shipment.id),
    ...comms.attachments.filter((a) => a.operationId === shipment.id),
  ];
  const telemetryPings = store.telemetryPings.filter((p) => p.shipmentId === shipment.id);
  const journalEntries = store.journalEntries.filter(
    (j) =>
      j.referenceId.includes(shipment.ref) ||
      j.entryNumber.includes(shipment.ref) ||
      j.descriptionEn.includes(shipment.ref) ||
      paymentSummary.transactions.some((tx) => tx.journalEntryId === j.id)
  );

  let totalDebitCents = 0;
  let totalCreditCents = 0;
  for (const j of journalEntries) {
    totalDebitCents += j.totalDebitCents;
    totalCreditCents += j.totalCreditCents;
  }

  return {
    bundleRef: `EVD-${shipment.ref.replace(/^TRK-/, '')}-${Date.now().toString().slice(-4)}`,
    generatedAt: new Date().toISOString(),
    operationId: shipment.id,
    operationRef: shipment.ref,
    shipment: shipment as unknown as Record<string, unknown>,
    paymentSummary,
    auditEvents: auditEvents as unknown as Record<string, unknown>[],
    chatMessages: chatMessages as unknown as Record<string, unknown>[],
    attachments: attachments as unknown as Record<string, unknown>[],
    telemetryPings: telemetryPings as unknown as Record<string, unknown>[],
    journalEntries: journalEntries as unknown as Record<string, unknown>[],
    totalDebitCents,
    totalCreditCents,
    journalsBalanced: totalDebitCents === totalCreditCents,
  };
}
