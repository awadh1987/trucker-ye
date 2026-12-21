/**
 * Trucker OS (trucker-ye.online) — Monetization (Subscription Tiers),
 * Home/Landing CMS, Secure Image Upload Vault, Idempotency Cache & Security Audit Store
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  resolveEffectiveFeeSchedule,
  type CmsMediaAsset,
  type HomeCmsConfig,
  type PromoDiscountCode,
  type ResolvedFeeSchedule,
  type SessionSecuritySettings,
  type SubscriptionTierRecord,
  type TenantSubscriptionState,
} from '@trucker-os/shared-contracts';
import { getAdminStore } from './adminStore';
import { isDemoMockDataEnabled } from './mockStore';

export interface CachedIdempotencyResult {
  status: number;
  body: Record<string, unknown>;
  expiresAt: number;
}

export interface FailedLoginBucket {
  count: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
  alertedAt?: number;
}

export interface MonetizationCmsStoreState {
  tiers: SubscriptionTierRecord[];
  promos: PromoDiscountCode[];
  tenantSubscriptions: Record<string, TenantSubscriptionState>;
  homeCms: HomeCmsConfig;
  cmsRevisions: HomeCmsConfig[];
  sessionSecurity: SessionSecuritySettings;
  idempotencyCache: Map<string, CachedIdempotencyResult>;
  failedLogins: Map<string, FailedLoginBucket>;
}

const globalMon = globalThis as unknown as {
  __TRUCKER_MONETIZATION_CMS_V1__?: MonetizationCmsStoreState;
};

const CMS_UPLOAD_ROOT = path.resolve(process.cwd(), 'public', 'uploads', 'cms');
const MAX_CMS_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

function ensureCmsUploadDir(): void {
  if (!fs.existsSync(CMS_UPLOAD_ROOT)) {
    fs.mkdirSync(CMS_UPLOAD_ROOT, { recursive: true });
  }
}

/**
 * Validates raw file bytes by inspecting binary magic-byte signatures (PNG, JPEG, WebP).
 */
export function detectImageMagicBytes(
  buf: Buffer
): { ext: 'png' | 'jpg' | 'webp'; mimeType: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mimeType: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }
  return null;
}

export function saveValidatedCmsImage(params: {
  buffer: Buffer;
  altEn: string;
  altAr: string;
  uploadedBy: string;
}):
  | { ok: true; asset: CmsMediaAsset }
  | { ok: false; detail: string } {
  if (!params.buffer || params.buffer.length === 0) {
    return { ok: false, detail: 'Empty image payload.' };
  }
  if (params.buffer.length > MAX_CMS_IMAGE_BYTES) {
    return { ok: false, detail: 'Image exceeds maximum allowed size of 4 MB.' };
  }
  const sig = detectImageMagicBytes(params.buffer);
  if (!sig) {
    return {
      ok: false,
      detail: 'Unsupported or invalid image signature. Only valid PNG, JPEG, or WebP files are accepted.',
    };
  }

  ensureCmsUploadDir();
  const safeFilename = `cms-${crypto.randomUUID()}.${sig.ext}`;
  const targetPath = path.resolve(CMS_UPLOAD_ROOT, safeFilename);
  // Strict path confinement check
  if (!targetPath.startsWith(`${CMS_UPLOAD_ROOT}${path.sep}`)) {
    return { ok: false, detail: 'Invalid target upload path.' };
  }

  fs.writeFileSync(targetPath, params.buffer);

  const asset: CmsMediaAsset = {
    id: `media-${crypto.randomUUID().slice(0, 8)}`,
    url: `/api/v2/media/cms/${safeFilename}`,
    filename: safeFilename,
    mimeType: sig.mimeType,
    sizeBytes: params.buffer.length,
    altEn: params.altEn.trim().slice(0, 140) || 'Trucker OS Logistics Visual',
    altAr: params.altAr.trim().slice(0, 140) || 'صورة عمليات لوجستية — تراكر أُو إس',
    uploadedAt: new Date().toISOString(),
    uploadedBy: params.uploadedBy,
  };

  getMonetizationCmsStore().homeCms.mediaLibrary.unshift(asset);
  return { ok: true, asset };
}

export function readValidatedCmsImage(
  rawFilename: string
): { ok: true; buffer: Buffer; mimeType: string } | { ok: false } {
  const filename = path.basename(rawFilename || '');
  if (!/^cms-[a-f0-9-]+\.(png|jpg|webp)$/i.test(filename)) {
    return { ok: false };
  }
  const resolved = path.resolve(CMS_UPLOAD_ROOT, filename);
  if (!resolved.startsWith(`${CMS_UPLOAD_ROOT}${path.sep}`)) {
    return { ok: false };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false };
  }
  const buffer = fs.readFileSync(resolved);
  const sig = detectImageMagicBytes(buffer);
  if (!sig) return { ok: false };
  return { ok: true, buffer, mimeType: sig.mimeType };
}

function seedMonetizationCmsStore(): MonetizationCmsStoreState {
  const nowIso = new Date().toISOString();
  const in30DaysIso = new Date(Date.now() + 30 * 86400_000).toISOString();
  const in180DaysIso = new Date(Date.now() + 180 * 86400_000).toISOString();

  const tiers: SubscriptionTierRecord[] = [
    {
      id: 'tier-shipper-free',
      code: 'FREE_SHIPPER',
      category: 'SHIPPER_ENTERPRISE',
      nameEn: 'Free Shipper, Warehouse & Company',
      nameAr: 'مجاني للشاحنين والمستودعات والشركات ($0)',
      taglineEn: '$0 base access — isolated tenant PostgreSQL DB, branded home page & free shipment publishing',
      taglineAr: 'وصول مجاني $0 — قاعدة بيانات PostgreSQL معزولة وصفحة مؤسسية مستقلة ونشر شحنات مجاني',
      monthlyPriceCents: 0,
      annualDiscountPct: 0,
      trialDays: 0,
      gracePeriodDays: 14,
      isPopular: true,
      status: 'ACTIVE',
      sortOrder: 0,
      featuresEn: [
        'Free ($0/mo) registration for shippers, warehouses (WHs), traders & commercial companies',
        'Dedicated isolated PostgreSQL DB (trucker_tenant_<slug>) + standalone branded home page',
        'Publish & manage unlimited shipments, compare 9-model carrier quotes & verify ePOD/Sanad',
      ],
      featuresAr: [
        'تسجيل مجاني ($0 شهرياً) للشاحنين والمستودعات (WHs) والتجار والشركات بدون أي حواجز دفع',
        'قاعدة بيانات PostgreSQL معزولة (trucker_tenant_<slug>) + صفحة رئيسية مستقلة بهويتك',
        'نشر وإدارة الشحنات مجاناً ومقارنة عروض الناقلين بـ 9 نماذج تسعير وتدقيق السندات و ePOD',
      ],
      quotas: {
        maxTrucks: 1,
        maxShipmentsPerMonth: -1,
        maxTeamSeats: 3,
        maxWarehouses: 2,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: false,
        priorityQuickPay: false,
        dedicatedCustomsDesk: false,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 0,
        quickpayFeeDiscountBps: 0,
        aiVoiceMinutesPerMonth: 60,
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-ngo-free',
      code: 'FREE_NGO_HUMANITARIAN',
      category: 'NGO_HUMANITARIAN',
      nameEn: 'Free UN & NGO Humanitarian Logistics',
      nameAr: 'مجاني للمنظمات الأممية والإنسانية UN & NGOs ($0)',
      taglineEn: '$0/mo + 0% commercial platform fee on humanitarian aid shipments, convoys & WHO/UNICEF cold-chain',
      taglineAr: '$0 شهرياً + عمولة منصة 0% على شحنات الإغاثة الإنسانية والقوافل وسلاسل التبريد الطبية',
      monthlyPriceCents: 0,
      annualDiscountPct: 0,
      trialDays: 0,
      gracePeriodDays: 30,
      isPopular: true,
      status: 'ACTIVE',
      sortOrder: 1,
      featuresEn: [
        '0% commercial platform fee on humanitarian aid shipments + $0 base subscription forever',
        'Standalone /ngo-portal across all 6 clusters (FSAC, Health, WASH, NFI, Edu, Multi) · Tender bidders require >= 5 certified trucks',
        'Isolated PostgreSQL DB, donor/grant/LTA-PO tracking, deconfliction permits & Sanad/ePOD audit bundle',
      ],
      featuresAr: [
        'عمولة منصة تجارية 0% على شحنات الإغاثة الإنسانية واشتراك أساسي مجاني $0 مدى الحياة',
        'بوابة مستقلة /ngo-portal لجميع القطاعات الـ 6 (FSAC، صحة، WASH، NFI، تعليم، متعدد) · يشترط للمناقصين >= 5 شاحنات معتمدة',
        'قاعدة PostgreSQL معزولة وتوثيق المانح والمنحة و LTA/PO وتصاريح العبور وحزمة السندات و ePOD',
      ],
      quotas: {
        maxTrucks: 20,
        maxShipmentsPerMonth: -1,
        maxTeamSeats: 25,
        maxWarehouses: 5,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: true,
        priorityQuickPay: false,
        dedicatedCustomsDesk: true,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 350, // 0% effective commercial fee
        quickpayFeeDiscountBps: 0,
        aiVoiceMinutesPerMonth: 250,
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-carrier-starter',
      code: 'STARTER_FREE',
      category: 'CARRIER_FLEET',
      nameEn: 'Starter / Free Marketplace',
      nameAr: 'الباقة الأساسية / السوق المفتوح المجاني',
      taglineEn: 'Zero monthly fee — pay per operation with 3.5% take-rate & 2.5% QuickPay',
      taglineAr: 'بدون رسوم شهرية — ادفع لكل عملية بعمولة سوق 3.5% وسداد سريع 2.5%',
      monthlyPriceCents: 0, // $0/mo Starter Free Marketplace
      annualDiscountPct: 0,
      trialDays: 0,
      gracePeriodDays: 7,
      isPopular: false,
      status: 'ACTIVE',
      sortOrder: 2,
      featuresEn: [
        '1 active commercial truck included free (upgrade required for truck #2+)',
        'Standard 3.50% marketplace take-rate & 2.50% 48h QuickPay option',
        'Multi-currency escrow (16 Yemen/GCC/Global) + 30 min/mo AI Voice Concierge',
      ],
      featuresAr: [
        'شاحنة تجارية نشطة واحدة مجاناً (الترقية مطلوبة لإضافة الشاحنة 2 فأكثر)',
        'عمولة سوق قياسية 3.50% وخيار السداد السريع 48 ساعة بنسبة 2.50%',
        'ضمان مالي متعدد العملات (16 عملة يمنية وخليجية وعالمية) + 30 دقيقة/شهر للمساعد الصوتي',
      ],
      quotas: {
        maxTrucks: 1,
        maxShipmentsPerMonth: 30,
        maxTeamSeats: 3,
        maxWarehouses: 1,
        customSubdomain: false,
        whiteLabelBranding: false,
        aiVoiceConcierge: true,
        apiWebhookAccess: false,
        priorityQuickPay: false,
        dedicatedCustomsDesk: false,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 0, // Effective 3.50%
        quickpayFeeDiscountBps: 0, // Effective 2.50%
        aiVoiceMinutesPerMonth: 30,
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-carrier-pro',
      code: 'FLEET_PRO_3PL',
      category: 'CARRIER_FLEET',
      nameEn: 'Fleet Pro / 3PL Hybrid',
      nameAr: 'باقة الأساطيل المتقدمة و3PL المزدوج',
      taglineEn: 'Save 1.00% on Marketplace (2.5%) & 0.75% on QuickPay (1.75%) + Dual HYBRID mode',
      taglineAr: 'وفّر 1.00% على عمولة السوق (2.5%) و0.75% على السداد السريع (1.75%) مع وضع HYBRID',
      monthlyPriceCents: 14_900, // $149/mo
      annualDiscountPct: 20,
      trialDays: 14,
      gracePeriodDays: 10,
      isPopular: true,
      status: 'ACTIVE',
      sortOrder: 2,
      featuresEn: [
        'Discounted 2.50% Marketplace Take-Rate (-1.00%) & 1.75% QuickPay (-0.75%)',
        'Up to 60 trucks, 500 shipments/mo, live geofences & 40% fuel advances',
        'Branded PDF/Excel eBOLs, HYBRID dual-role & 300 min/mo AI Voice',
      ],
      featuresAr: [
        'عمولة سوق مخفضة 2.50% (خصم 1.00%) وسداد سريع 1.75% (خصم 0.75%)',
        'حتى 60 شاحنة و500 شحنة شهرياً مع سياجات جغرافية وسلف وقود 40%',
        'بوليصات PDF/Excel مخصصة ووضع HYBRID المزدوج و300 دقيقة/شهر صوتي',
      ],
      quotas: {
        maxTrucks: 60,
        maxShipmentsPerMonth: 500,
        maxTeamSeats: 25,
        maxWarehouses: 5,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: true,
        priorityQuickPay: true,
        dedicatedCustomsDesk: false,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 100, // Effective 2.50%
        quickpayFeeDiscountBps: 75, // Effective 1.75%
        aiVoiceMinutesPerMonth: 300,
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-shipper-enterprise',
      code: 'SHIPPER_ENTERPRISE',
      category: 'SHIPPER_ENTERPRISE',
      nameEn: 'Shipper Enterprise & WMS (Optional Upgrade)',
      nameAr: 'ترقية الشاحنين والمؤسسات WMS (اختيارية)',
      taglineEn: 'Optional paid upgrade: multi-warehouse WMS, custom domain + TLS, ERP hooks & priority SLA',
      taglineAr: 'ترقية اختيارية: مستودعات WMS متعددة، نطاق مخصص + TLS، ربط ERP، وموافقات مشتريات متقدمة',
      monthlyPriceCents: 24_900, // $249/mo
      annualDiscountPct: 25,
      trialDays: 14,
      gracePeriodDays: 14,
      isPopular: false,
      status: 'ACTIVE',
      sortOrder: 4,
      featuresEn: [
        'Optional upgrade (never required to register or post shipments) — $0 shipment posting always free',
        'Multi-warehouse WMS (20+ hubs), custom domain + TLS, donor/ERP integration webhooks',
        'Multi-approver procurement workflows, dedicated border customs desk & priority SLA',
      ],
      featuresAr: [
        'ترقية اختيارية بالكامل (لا تعيق التسجيل المجاني) — نشر الشحنات مجاني دائماً ($0)',
        'إدارة مستودعات WMS متعددة (20+ مستودع)، نطاق خاص + TLS، وربط مباشر بأنظمة ERP',
        'سلاسل موافقات مشتريات متعددة ومكتب تخليص جمركي مخصص واتفاقية SLA بأولوية قصوى',
      ],
      quotas: {
        maxTrucks: 25,
        maxShipmentsPerMonth: -1,
        maxTeamSeats: -1,
        maxWarehouses: 20,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: true,
        priorityQuickPay: true,
        dedicatedCustomsDesk: true,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 200, // Effective 1.50%
        quickpayFeeDiscountBps: 75, // Effective 1.75%
        aiVoiceMinutesPerMonth: 1000,
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-broker-3pl',
      code: 'BROKER_3PL_DESK',
      category: 'BROKER_3PL',
      nameEn: 'Brokerage & Freight Forwarding Desk',
      nameAr: 'باقة مكاتب الوساطة والشحن الدولي 3PL',
      taglineEn: '2.00% Marketplace fee (-1.50%), managed brokerage spread guardrails & carrier KYB',
      taglineAr: 'عمولة سوق 2.00% (خصم 1.50%) مع ضوابط هامش الوساطة وتدقيق الناقلين',
      monthlyPriceCents: 18_900, // $189/mo
      annualDiscountPct: 20,
      trialDays: 14,
      gracePeriodDays: 10,
      isPopular: false,
      status: 'ACTIVE',
      sortOrder: 4,
      featuresEn: [
        '2.00% Marketplace Take-Rate (-1.50%) & 1.75% QuickPay (-0.75%)',
        'Managed brokerage spread workflows (GL 4010/5010) & instant rate confirmations',
        'Automated carrier KYB checks, WhatsApp 2FA & 500 min/mo AI Voice',
      ],
      featuresAr: [
        'عمولة سوق 2.00% (خصم 1.50%) وسداد سريع 1.75% (خصم 0.75%)',
        'إدارة هوامش الوساطة المدارة (4010/5010) وتأكيدات الأسعار الفورية',
        'تدقيق تلقائي لوثائق الناقلين وتحقق واتساب 2FA و500 دقيقة مساعد صوتي',
      ],
      quotas: {
        maxTrucks: 40,
        maxShipmentsPerMonth: 400,
        maxTeamSeats: 20,
        maxWarehouses: 4,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: true,
        priorityQuickPay: true,
        dedicatedCustomsDesk: true,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 150, // Effective 2.00%
        quickpayFeeDiscountBps: 75, // Effective 1.75%
        aiVoiceMinutesPerMonth: 500,
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-whitelabel-sovereign',
      code: 'WHITE_LABEL_SOVEREIGN',
      category: 'WHITE_LABEL',
      nameEn: 'White-Label Sovereign {slug}.trucker-ye.online',
      nameAr: 'باقة الهوية الخاصة السيادية {slug}.trucker-ye.online',
      taglineEn: 'Lowest 1.50% Marketplace & 1.50% QuickPay fees + sovereign branded subdomain & ERP',
      taglineAr: 'أقل عمولة سوق 1.50% وسداد سريع 1.50% + نطاق فرعي سيادي بهويتك وربط ERP',
      monthlyPriceCents: 49_900, // $499/mo
      annualDiscountPct: 25,
      trialDays: 30,
      gracePeriodDays: 14,
      isPopular: false,
      status: 'ACTIVE',
      sortOrder: 5,
      featuresEn: [
        'VIP 1.50% Marketplace Fee (-2.00%) & 1.50% QuickPay (-1.00%)',
        'Dedicated {slug}.trucker-ye.online subdomain, custom logo, SMTP & unlimited seats',
        'Unlimited AI Voice Concierge, US GAAP ERP sync & 99.95% uptime SLA',
      ],
      featuresAr: [
        'عمولة VIP للسوق 1.50% (خصم 2.00%) وسداد سريع 1.50% (خصم 1.00%)',
        'نطاق فرعي مخصص {slug}.trucker-ye.online بشعارك وبريد SMTP وحصص غير محدودة',
        'مساعد صوتي غير محدود ومزامنة محاسبية US GAAP واتفاقية SLA 99.95%',
      ],
      quotas: {
        maxTrucks: -1,
        maxShipmentsPerMonth: -1,
        maxTeamSeats: -1,
        maxWarehouses: -1,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: true,
        priorityQuickPay: true,
        dedicatedCustomsDesk: true,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 200, // Effective 1.50%
        quickpayFeeDiscountBps: 100, // Effective 1.50%
        aiVoiceMinutesPerMonth: -1, // Unlimited
      },
      updatedAt: nowIso,
    },
    {
      id: 'tier-ngo-enterprise',
      code: 'NGO_ENTERPRISE_UPGRADE',
      category: 'NGO_HUMANITARIAN',
      nameEn: 'UN & NGO Enterprise Upgrade (Optional)',
      nameAr: 'ترقية المنظمات الأممية والإنسانية المؤسسية (اختيارية)',
      taglineEn: 'Optional paid upgrade keeping 0% aid fee: multi-WH WMS, custom domain + TLS, donor/ERP hooks & SLA',
      taglineAr: 'ترقية اختيارية مع بقاء عمولة 0%: مستودعات WMS متعددة، نطاق خاص + TLS، ربط ERP المانحين و SLA',
      monthlyPriceCents: 29_900, // $299/mo optional upgrade
      annualDiscountPct: 25,
      trialDays: 30,
      gracePeriodDays: 30,
      isPopular: false,
      status: 'ACTIVE',
      sortOrder: 6,
      featuresEn: [
        '0% commercial platform fee preserved on all humanitarian aid convoys & LTA tenders',
        'Multi-warehouse humanitarian WMS, custom agency domain + TLS & donor/ERP API webhooks',
        'Multi-approver procurement workflows, audit exports & 99.95% priority humanitarian SLA',
      ],
      featuresAr: [
        'عمولة منصة تجارية 0% محفوظة لجميع قوافل الإغاثة الإنسانية ومناقصات LTA',
        'إدارة مستودعات إغاثية متعددة WMS ونطاق مخصص + TLS وربط برمجي مع أنظمة ERP والمانحين',
        'مسارات موافقات مشتريات متعددة المراحل وتقارير تدقيق المانحين واتفاقية SLA بأولوية 99.95%',
      ],
      quotas: {
        maxTrucks: -1,
        maxShipmentsPerMonth: -1,
        maxTeamSeats: -1,
        maxWarehouses: -1,
        customSubdomain: true,
        whiteLabelBranding: true,
        aiVoiceConcierge: true,
        apiWebhookAccess: true,
        priorityQuickPay: true,
        dedicatedCustomsDesk: true,
      },
      feePerks: {
        marketplaceFeeDiscountBps: 350, // 0% effective commercial fee
        quickpayFeeDiscountBps: 100,
        aiVoiceMinutesPerMonth: -1,
      },
      updatedAt: nowIso,
    },
  ];

  const promos: PromoDiscountCode[] = [
    {
      id: 'promo-yemen-2026',
      code: 'YEMEN2026',
      descriptionEn: '15% Launch Incentive across all Yemen & GCC subscription tiers',
      descriptionAr: 'خصم 15% بمناسبة الإطلاق لجميع باقات اليمن والخليج',
      discountPct: 15,
      appliesToCategories: [],
      maxRedemptions: 500,
      redemptionsCount: 38,
      active: true,
      expiresAt: in180DaysIso,
    },
    {
      id: 'promo-gcc-20',
      code: 'GCC20',
      descriptionEn: '20% Cross-Border Enterprise & White-Label Partner Discount',
      descriptionAr: 'خصم 20% لشركاء المؤسسات والهوية الخاصة العابرة للحدود',
      discountPct: 20,
      appliesToCategories: ['SHIPPER_ENTERPRISE', 'WHITE_LABEL'],
      maxRedemptions: 150,
      redemptionsCount: 12,
      active: true,
      expiresAt: in180DaysIso,
    },
  ];

  const tenantSubscriptions: Record<string, TenantSubscriptionState> = isDemoMockDataEnabled()
    ? {
        'al-saeed-overland': {
          tenantId: 'ten-alsaeed',
          tenantSlug: 'al-saeed-overland',
          tierId: 'tier-carrier-pro',
          tierCode: 'FLEET_PRO_3PL',
          tierNameEn: 'Fleet Pro & Hybrid 3PL',
          tierNameAr: 'باقة الأساطيل المتقدمة و3PL المزدوج',
          billingCycle: 'ANNUAL',
          status: 'ACTIVE',
          pricePaidCents: 143_040,
          currentPeriodStart: nowIso,
          currentPeriodEnd: in180DaysIso,
          autoRenew: true,
          lastInvoiceNumber: 'SUB-2026-1001',
        },
        'yemen-grain-traders': {
          tenantId: 'ten-yemengrain',
          tenantSlug: 'yemen-grain-traders',
          tierId: 'tier-shipper-enterprise',
          tierCode: 'SHIPPER_ENTERPRISE',
          tierNameEn: 'Shipper & Enterprise Supply Chain',
          tierNameAr: 'باقة الشاحنين والمؤسسات الكبرى',
          billingCycle: 'MONTHLY',
          status: 'ACTIVE',
          pricePaidCents: 24_900,
          currentPeriodStart: nowIso,
          currentPeriodEnd: in30DaysIso,
          autoRenew: true,
          lastInvoiceNumber: 'SUB-2026-1002',
        },
        'hadramout-exports': {
          tenantId: 'ten-hadramout',
          tenantSlug: 'hadramout-exports',
          tierId: 'tier-whitelabel-sovereign',
          tierCode: 'WHITE_LABEL_SOVEREIGN',
          tierNameEn: 'White-Label Sovereign Subdomain',
          tierNameAr: 'باقة الهوية الخاصة والنطاق الفرعي السيادي',
          billingCycle: 'ANNUAL',
          status: 'ACTIVE',
          pricePaidCents: 449_100,
          currentPeriodStart: nowIso,
          currentPeriodEnd: in180DaysIso,
          autoRenew: true,
          lastInvoiceNumber: 'SUB-2026-1003',
        },
      }
    : {};

  const mediaLibrary: CmsMediaAsset[] = [
    {
      id: 'media-seed-hero',
      url: '/images/hero_yemen_gcc_corridor.jpg',
      filename: 'hero_yemen_gcc_corridor.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 342_000,
      altEn: 'Heavy freight highway convoy crossing Yemen-GCC logistics corridor',
      altAr: 'قافلة شحن ثقيل تعبر الممر اللوجستي بين اليمن ودول الخليج',
      uploadedAt: nowIso,
      uploadedBy: 'Trucker OS Studio',
    },
    {
      id: 'media-seed-aden',
      url: '/images/media_aden_port_terminal.jpg',
      filename: 'media_aden_port_terminal.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 298_000,
      altEn: 'Aden Container Port terminal loading heavy semi-trailers',
      altAr: 'ميناء عدن للحاويات أثناء تحميل شاحنات النقل الثقيل',
      uploadedAt: nowIso,
      uploadedBy: 'Trucker OS Studio',
    },
    {
      id: 'media-seed-border',
      url: '/images/media_border_customs_crossdock.jpg',
      filename: 'media_border_customs_crossdock.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 311_000,
      altEn: 'Al-Wadiah & Shahn cross-border customs clearance & cross-dock',
      altAr: 'منفذ الوديعة وشحن للتخليص الجمركي وإعادة الشحن',
      uploadedAt: nowIso,
      uploadedBy: 'Trucker OS Studio',
    },
    {
      id: 'media-seed-tower',
      url: '/images/media_control_tower_dispatch.jpg',
      filename: 'media_control_tower_dispatch.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 276_000,
      altEn: '24/7 digital dispatch control tower monitoring GPS fleet telemetry',
      altAr: 'برج التحكم الرقمي لمتابعة الأسطول والتتبع الفضائي على مدار الساعة',
      uploadedAt: nowIso,
      uploadedBy: 'Trucker OS Studio',
    },
    {
      id: 'media-seed-reefer',
      url: '/images/media_reefer_cold_chain.jpg',
      filename: 'media_reefer_cold_chain.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 289_000,
      altEn: 'Temperature-controlled reefer cold-chain logistics for pharma & food',
      altAr: 'سلسلة التبريد المراقبة حرارياً للأدوية والمواد الغذائية',
      uploadedAt: nowIso,
      uploadedBy: 'Trucker OS Studio',
    },
  ];

  const homeCms: HomeCmsConfig = {
    version: 1,
    publishedAt: nowIso,
    publishedBy: 'Trucker OS Platform Ops',
    announcement: {
      enabled: true,
      tone: 'AMBER',
      textEn: 'Live across all 22 Yemen Governorates & 6 GCC States — Instant Multi-Currency Escrow (16 Yemen, GCC & Global Currencies)',
      textAr: 'مباشر عبر جميع محافظات اليمن الـ 22 ودول الخليج الست — ضمان مالي فوري متعدد العملات (16 عملة يمنية وخليجية وعالمية)',
      ctaLabelEn: 'Explore Plans',
      ctaLabelAr: 'استعرض الباقات',
      ctaHref: '#subscription-plans',
    },
    hero: {
      visible: true,
      eyebrowEn: 'YEMEN & GCC UNIFIED FREIGHT OPERATING SYSTEM',
      eyebrowAr: 'نظام التشغيل الموحّد للشحن واللوجستيات — اليمن والخليج',
      headlineEn: 'Move Cargo Across 110 Yemen & GCC Hubs with Verified Escrow',
      headlineAr: 'حرّك شحناتك عبر 110 محور في اليمن والخليج بضمان مالي موثّق',
      subheadlineEn:
        'Connect shippers & warehouses ($0), UN/NGOs (0% aid fee), carriers, licensed customs brokers, 3PLs, procurement, and multi-lot tenders across all 22 Yemeni governorates, seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali), and borders (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal, Al-Batha).',
      subheadlineAr:
        'منصة واحدة ثنائية اللغة تجمع الشاحنين والمستودعات ($0) والمنظمات الأممية والإنسانية (عمولة إغاثة 0%) والناقلين والمخلّصين الجمركيين ومشغلي 3PL والمشتريات والمناقصات عبر المحافظات الـ22 وموانئ عدن والحديدة والمكلا والمخا وجدة والدمام وصلالة وجبل علي ومنافذ الوديعة وشحن وصرفيت والطوال والبطحاء.',
      primaryCtaEn: 'Open Freight Marketplace',
      primaryCtaAr: 'تصفح سوق الشحن المباشر',
      primaryCtaHref: '/market',
      secondaryCtaEn: 'View Subscription Plans',
      secondaryCtaAr: 'خطط الاشتراك والأسعار',
      secondaryCtaHref: '#subscription-plans',
      backgroundImageUrl: '/images/hero_yemen_gcc_corridor.jpg',
      heroAltEn: 'Yemen and GCC heavy freight convoy crossing regional corridor',
      heroAltAr: 'قافلة نقل ثقيل تعبر الممر اللوجستي بين اليمن والخليج',
    },
    trustMetrics: [
      { id: 'tm-1', value: '110+', labelEn: 'Yemen & GCC Hubs', labelAr: 'محور وميناء ومنفذ', visible: true },
      { id: 'tm-2', value: '22 / 6', labelEn: 'Governorates & GCC States', labelAr: 'محافظة يمنية و6 دول خليجية', visible: true },
      { id: 'tm-3', value: '16', labelEn: 'Yemen, GCC & Global Currencies', labelAr: 'عملة يمنية وخليجية وعالمية', visible: true },
      { id: 'tm-4', value: '100%', labelEn: 'Balanced US GAAP Escrow', labelAr: 'ضمان محاسبي متوازن', visible: true },
    ],
    gallery: [
      {
        id: 'gal-1',
        imageUrl: '/images/media_aden_port_terminal.jpg',
        titleEn: 'All Yemen & GCC Seaports (Aden, Al Hudaydah, Mukalla, Mocha, Jeddah, Dammam, Salalah, Jebel Ali)',
        titleAr: 'جميع موانئ اليمن والخليج (عدن، الحديدة، المكلا، المخا، جدة، الدمام، صلالة، جبل علي)',
        captionEn: 'Direct container drayage, skeletal chassis, flatbeds & licensed customs clearance linked to live port gate slots.',
        captionAr: 'نقل مباشر للحاويات والسطحات وتخليص جمركي مرخص مرتبط بمواعيد بوابات الموانئ البحرية.',
        tagEn: 'SEAPORTS',
        tagAr: 'الموانئ البحرية',
        visible: true,
        sortOrder: 1,
      },
      {
        id: 'gal-2',
        imageUrl: '/images/media_border_customs_crossdock.jpg',
        titleEn: 'All Land Borders (Al-Wadeeah, Shahn, Sarfait, Al-Tuwal & Al-Batha)',
        titleAr: 'جميع المنافذ البرية (الوديعة، شحن، صرفيت، الطوال، البطحاء)',
        captionEn: 'Licensed CUSTOMS_BROKER clearance, ACD, HS codes, UN/NGO exemptions, and bonded cross-border transit.',
        captionAr: 'تخليص جمركي مرخص مع إقرارات ACD ورموز HS وإعفاءات المنظمات والعبور الجمركي المؤمّن.',
        tagEn: 'LAND BORDERS',
        tagAr: 'المنافذ البرية',
        visible: true,
        sortOrder: 2,
      },
      {
        id: 'gal-3',
        imageUrl: '/images/media_reefer_cold_chain.jpg',
        titleEn: 'Reefer & Medical Cold-Chain Telemetry',
        titleAr: 'نقل مبرد وسلاسل إمداد طبية مراقبة حرارياً',
        captionEn: 'Continuous temperature & GPS geofence alerts for pharmaceuticals and fresh produce.',
        captionAr: 'تنبيهات مستمرة لدرجة الحرارة والسياج الجغرافي للأدوية والأغذية.',
        tagEn: 'COLD CHAIN',
        tagAr: 'سلسلة التبريد',
        visible: true,
        sortOrder: 3,
      },
      {
        id: 'gal-4',
        imageUrl: '/images/media_control_tower_dispatch.jpg',
        titleEn: '24/7 Dispatch Control Tower & AI Voice',
        titleAr: 'برج التحكم الرقمي والمساعد الصوتي الذكي',
        captionEn: 'Bilingual Arabic/English command center with WhatsApp 2FA & instant ePOD verification.',
        captionAr: 'مركز قيادة ثنائي اللغة مع توثيق واتساب وبوالص تسليم إلكترونية فورية.',
        tagEn: 'CONTROL TOWER',
        tagAr: 'برج التحكم',
        visible: true,
        sortOrder: 4,
      },
    ],
    corridorSpotlights: [
      {
        id: 'cor-1',
        originEn: 'Aden Port',
        originAr: 'ميناء عدن',
        destinationEn: 'Riyadh Dry Port',
        destinationAr: 'الميناء الجاف بالرياض',
        distanceKm: 1740,
        typicalTransitHours: 34,
        imageUrl: '/images/media_aden_port_terminal.jpg',
        visible: true,
      },
      {
        id: 'cor-2',
        originEn: 'Jebel Ali Port (Dubai)',
        originAr: 'ميناء جبل علي (دبي)',
        destinationEn: 'Mukalla / Sayun',
        destinationAr: 'المكلا / سيئون',
        distanceKm: 1490,
        typicalTransitHours: 29,
        imageUrl: '/images/media_border_customs_crossdock.jpg',
        visible: true,
      },
      {
        id: 'cor-3',
        originEn: 'Jeddah Islamic Port',
        originAr: 'ميناء جدة الإسلامي',
        destinationEn: 'Sanaa Industrial Hub',
        destinationAr: 'المنطقة الصناعية صنعاء',
        distanceKm: 1210,
        typicalTransitHours: 26,
        imageUrl: '/images/media_reefer_cold_chain.jpg',
        visible: true,
      },
    ],
    mediaLibrary,
  };

  const sessionSecurity: SessionSecuritySettings = {
    inactivityTimeoutMinutes: 30,
    warningBeforeMinutes: 2,
    maxFailedLoginAttemptsAlert: 3,
    notifySuperAdminOnUnauthorizedRoute: true,
    updatedAt: nowIso,
    updatedBy: 'System Security Policy',
  };

  return {
    tiers,
    promos,
    tenantSubscriptions,
    homeCms,
    cmsRevisions: [],
    sessionSecurity,
    idempotencyCache: new Map(),
    failedLogins: new Map(),
  };
}

export function getMonetizationCmsStore(): MonetizationCmsStoreState {
  if (!globalMon.__TRUCKER_MONETIZATION_CMS_V1__) {
    globalMon.__TRUCKER_MONETIZATION_CMS_V1__ = seedMonetizationCmsStore();
  }
  return globalMon.__TRUCKER_MONETIZATION_CMS_V1__;
}

/**
 * Idempotency-Key cache lookup & store (10-minute TTL) to block duplicate rapid mutations.
 */
export function readIdempotencyCache(key: string): CachedIdempotencyResult | null {
  if (!key) return null;
  const cache = getMonetizationCmsStore().idempotencyCache;
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit;
}

export function writeIdempotencyCache(
  key: string,
  status: number,
  body: Record<string, unknown>
): void {
  if (!key) return;
  const cache = getMonetizationCmsStore().idempotencyCache;
  // Prune oldest if cache grows beyond 500 entries
  if (cache.size > 500) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
  cache.set(key, {
    status,
    body,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
}

/**
 * Tracks failed login attempts per identifier/IP and returns whether threshold was reached.
 */
export function recordFailedLoginAttempt(key: string): {
  attempts: number;
  thresholdExceeded: boolean;
} {
  const store = getMonetizationCmsStore();
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const prev = store.failedLogins.get(key);
  let bucket: FailedLoginBucket;
  if (!prev || now - prev.firstAttemptAt > windowMs) {
    bucket = { count: 1, firstAttemptAt: now, lastAttemptAt: now };
  } else {
    bucket = { ...prev, count: prev.count + 1, lastAttemptAt: now };
  }
  const threshold = store.sessionSecurity.maxFailedLoginAttemptsAlert || 3;
  const thresholdExceeded = bucket.count >= threshold;
  store.failedLogins.set(key, bucket);
  return { attempts: bucket.count, thresholdExceeded };
}

export function clearFailedLoginAttempts(key: string): void {
  getMonetizationCmsStore().failedLogins.delete(key);
}

/**
 * Resolves the live server-authoritative fee schedule for any tenant (or guest)
 * by combining Super Admin global fee guardrails with the tenant's active subscription tier perks.
 */
export function resolveTenantFeeSchedule(tenantSlug?: string | null): ResolvedFeeSchedule {
  const monStore = getMonetizationCmsStore();
  const adminStore = getAdminStore();
  const activeSub =
    tenantSlug && monStore.tenantSubscriptions[tenantSlug]
      ? monStore.tenantSubscriptions[tenantSlug]
      : null;

  const matchedTier =
    activeSub && (activeSub.status === 'ACTIVE' || activeSub.status === 'TRIALING')
      ? monStore.tiers.find(
          (t) => (t.id === activeSub.tierId || t.code === activeSub.tierCode) && t.status === 'ACTIVE'
        ) || null
      : monStore.tiers.find((t) => t.code === 'STARTER_FREE' && t.status === 'ACTIVE') || null;

  return resolveEffectiveFeeSchedule({
    guardrails: adminStore.pricingConfig,
    activeTier: matchedTier,
    tiersCatalog: monStore.tiers,
  });
}

export interface TenantTruckQuotaInfo {
  tierCode: string;
  tierNameEn: string;
  tierNameAr: string;
  isFreeTier: boolean;
  maxActiveTrucks: number; // -1 = unlimited
  upgradeUrl: string;
}

const FREE_TIER_CODES = new Set(['FREE', 'STARTER_FREE', 'FREE_SHIPPER']);

/**
 * Resolves the active truck quota for a tenant.
 * Free-tier accounts (FREE / STARTER_FREE / FREE_SHIPPER) are strictly capped at 1 active truck.
 */
export function resolveTenantTruckQuota(tenantSlug?: string | null): TenantTruckQuotaInfo {
  const monStore = getMonetizationCmsStore();
  const slugKey = (tenantSlug || '').trim();
  const activeSub = slugKey ? monStore.tenantSubscriptions[slugKey] || null : null;

  const matchedTier =
    activeSub && (activeSub.status === 'ACTIVE' || activeSub.status === 'TRIALING')
      ? monStore.tiers.find(
          (t) => (t.id === activeSub.tierId || t.code === activeSub.tierCode) && t.status === 'ACTIVE'
        ) || null
      : monStore.tiers.find((t) => t.code === 'STARTER_FREE' && t.status === 'ACTIVE') || null;

  const tierCode = matchedTier?.code || activeSub?.tierCode || 'STARTER_FREE';
  const isFreeTier =
    FREE_TIER_CODES.has(tierCode.toUpperCase()) ||
    (matchedTier !== null &&
      matchedTier.monthlyPriceCents === 0 &&
      tierCode.toUpperCase() !== 'FREE_NGO_HUMANITARIAN');

  const rawMax = matchedTier?.quotas?.maxTrucks ?? 1;
  const maxActiveTrucks = isFreeTier ? 1 : rawMax;

  return {
    tierCode,
    tierNameEn: matchedTier?.nameEn || 'Starter / Free Marketplace',
    tierNameAr: matchedTier?.nameAr || 'الباقة الأساسية المجانية',
    isFreeTier,
    maxActiveTrucks,
    upgradeUrl: 'https://trucker-ye.online/account?tab=billing&upgrade=fleet',
  };
}

