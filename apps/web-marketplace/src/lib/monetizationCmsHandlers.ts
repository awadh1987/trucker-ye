/**
 * Trucker OS (trucker-ye.online) — API v2 Handlers for:
 * - Subscription Tiers, Promo Codes & Tenant Billing Checkout (US GAAP Balanced Journals)
 * - Home Page & Landing Pages Media/Content Control Center (Publish, Revert, Magic-Byte Image Upload)
 * - Session Watchdog Security Configuration & Unauthorized Admin Route Audit Alerts
 */

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  buildSubscriptionBillingJournal,
  calculateSubscriptionTotalCents,
  isSafeCmsUrl,
  isSubscriptionCategoryAllowedForTenant,
  resolveTenantBillingFinanceProfile,
  type HomeCmsConfig,
  type PromoDiscountCode,
  type SubscriptionBillingCycle,
  type SubscriptionTierCategory,
  type SubscriptionTierRecord,
} from '@trucker-os/shared-contracts';
import { extractClientIp, getRequestUser } from './adminRbac';
import { appendAdminAuditLog, getAdminStore } from './adminStore';
import { consumeVerifiedActionToken } from './authSecurity';
import { dispatchPlatformNotification } from './commsEngine';
import { postBalancedGovernanceJournal } from './governanceStore';
import { getStore, type StoredUser } from './mockStore';
import {
  getMonetizationCmsStore,
  resolveTenantFeeSchedule,
  saveValidatedCmsImage,
} from './monetizationCmsStore';

function isSuperAdmin(user: StoredUser | null): boolean {
  return Boolean(user && user.role === 'SUPER_ADMIN');
}

function isPlatformOrSuperAdmin(user: StoredUser | null): boolean {
  return Boolean(user && (user.role === 'SUPER_ADMIN' || user.role === 'PLATFORM_OPS'));
}

function sanitizeText(raw: unknown, maxLen = 200): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export async function handlePlatformGet(
  req: NextRequest,
  path: string[]
): Promise<NextResponse> {
  const subRoute = path.slice(1).join('/');
  const store = getMonetizationCmsStore();
  const user = getRequestUser(req);

  // GET /api/v2/platform/plans
  if (subRoute === 'plans') {
    const includeArchived =
      req.nextUrl.searchParams.get('includeArchived') === '1' && isPlatformOrSuperAdmin(user);
    const tiers = [...store.tiers]
      .filter((t) => includeArchived || t.status === 'ACTIVE')
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const promos = isPlatformOrSuperAdmin(user)
      ? store.promos
      : store.promos
          .filter((p) => p.active && p.redemptionsCount < p.maxRedemptions)
          .map((p) => ({
            id: p.id,
            code: p.code,
            descriptionEn: p.descriptionEn,
            descriptionAr: p.descriptionAr,
            discountPct: p.discountPct,
            appliesToCategories: p.appliesToCategories,
            maxRedemptions: p.maxRedemptions,
            redemptionsCount: p.redemptionsCount,
            active: p.active,
            expiresAt: p.expiresAt,
          }));

    const feeSchedule = resolveTenantFeeSchedule(user?.tenant_slug);

    return NextResponse.json({
      tiers,
      promos,
      fxRates: getStore().fxRates,
      pricingConfig: getAdminStore().pricingConfig,
      feeSchedule,
    });
  }

  // GET /api/v2/platform/pricing/effective
  if (subRoute === 'pricing/effective') {
    const requestedSlug = req.nextUrl.searchParams.get('tenant_slug');
    // Only Platform/Super Admins may query another tenant's effective schedule explicitly
    const effectiveSlug =
      requestedSlug && isPlatformOrSuperAdmin(user) ? requestedSlug : user?.tenant_slug || null;
    const feeSchedule = resolveTenantFeeSchedule(effectiveSlug);
    const activeSubscription =
      effectiveSlug && store.tenantSubscriptions[effectiveSlug]
        ? store.tenantSubscriptions[effectiveSlug]
        : null;
    return NextResponse.json({
      tenantSlug: effectiveSlug,
      pricingConfig: getAdminStore().pricingConfig,
      feeSchedule,
      activeSubscription,
      tiers: store.tiers.filter((t) => t.status === 'ACTIVE').sort((a, b) => a.sortOrder - b.sortOrder),
    });
  }

  // GET /api/v2/platform/subscription/me
  if (subRoute === 'subscription/me') {
    if (!user) {
      return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });
    }
    const slug = user.tenant_slug || '';
    const sub = store.tenantSubscriptions[slug] || null;
    const billingProfile = resolveTenantBillingFinanceProfile(
      user.tenant_type,
      user.role,
      user.active_role
    );
    const rawFeeSchedule = resolveTenantFeeSchedule(slug);
    const feeSchedule = billingProfile.humanitarianZeroFeeLocked
      ? {
          ...rawFeeSchedule,
          marketplaceCommissionBps: 0,
          quickpayFeeBps: 0,
          managedBrokerageTargetBps: 0,
        }
      : rawFeeSchedule;
    const scopedTiers = store.tiers
      .filter(
        (t) =>
          t.status === 'ACTIVE' &&
          isSubscriptionCategoryAllowedForTenant(t.category, user.tenant_type, user.role)
      )
      .sort((a, b) => a.sortOrder - b.sortOrder);
    return NextResponse.json({
      tenantSlug: slug,
      subscription: sub,
      feeSchedule,
      billingProfile,
      pricingConfig: getAdminStore().pricingConfig,
      tiers: scopedTiers,
    });
  }

  // GET /api/v2/platform/cms/home
  if (subRoute === 'cms/home') {
    return NextResponse.json({
      cms: store.homeCms,
      canRevert: isPlatformOrSuperAdmin(user) ? store.cmsRevisions.length > 0 : false,
      revisionsCount: isPlatformOrSuperAdmin(user) ? store.cmsRevisions.length : 0,
    });
  }

  // GET /api/v2/platform/security/session-config
  if (subRoute === 'security/session-config') {
    const cfg = store.sessionSecurity;
    if (isSuperAdmin(user)) {
      return NextResponse.json({ settings: cfg });
    }
    // Public clients receive only the non-sensitive watchdog timers
    return NextResponse.json({
      settings: {
        inactivityTimeoutMinutes: cfg.inactivityTimeoutMinutes,
        warningBeforeMinutes: cfg.warningBeforeMinutes,
      },
    });
  }

  return NextResponse.json({ detail: `Unknown platform endpoint: /${subRoute}` }, { status: 404 });
}

/**
 * Handles multipart/form-data CMS image uploads BEFORE JSON parsing in route.ts.
 */
export async function handlePlatformSpecialPost(
  req: NextRequest,
  path: string[]
): Promise<NextResponse | null> {
  const subRoute = path.slice(1).join('/');
  if (subRoute !== 'cms/media/upload') return null;

  const user = getRequestUser(req);
  if (!isPlatformOrSuperAdmin(user)) {
    return NextResponse.json(
      { detail: 'Platform Operations or Super Admin authorization required.' },
      { status: user ? 403 : 401 }
    );
  }

  const contentType = req.headers.get('content-type') || '';
  try {
    let buffer: Buffer;
    let altEn = '';
    let altAr = '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') ?? formData.get('image');
      if (!file || typeof file === 'string') {
        return NextResponse.json({ detail: 'No image file provided.' }, { status: 400 });
      }
      buffer = Buffer.from(await file.arrayBuffer());
      altEn = sanitizeText(formData.get('altEn') || file.name, 140);
      altAr = sanitizeText(formData.get('altAr') || altEn, 140);
    } else {
      const json = (await req.json()) as Record<string, unknown>;
      const rawDataUrl = String(json.dataUrl || json.base64 || '');
      const base64Part = rawDataUrl.includes(',') ? rawDataUrl.split(',')[1] : rawDataUrl;
      if (!base64Part) {
        return NextResponse.json({ detail: 'Missing image payload.' }, { status: 400 });
      }
      buffer = Buffer.from(base64Part, 'base64');
      altEn = sanitizeText(json.altEn || 'Uploaded Logistics Banner', 140);
      altAr = sanitizeText(json.altAr || 'صورة لوجستية مرفوعة', 140);
    }

    const saved = saveValidatedCmsImage({
      buffer,
      altEn,
      altAr,
      uploadedBy: user?.full_name_en || 'Platform Admin',
    });
    if (!saved.ok) {
      return NextResponse.json({ detail: saved.detail }, { status: 400 });
    }

    appendAdminAuditLog({
      scope: 'PLATFORM_ADMIN',
      action: 'CMS_MEDIA_UPLOADED',
      actorUserId: user!.id,
      actorName: user!.full_name_en,
      actorRole: user!.role,
      targetType: 'CMS_MEDIA',
      targetId: saved.asset.id,
      summaryEn: `Uploaded validated ${saved.asset.mimeType} CMS image (${Math.round(saved.asset.sizeBytes / 1024)} KB).`,
      summaryAr: `تم رفع صورة CMS موثّقة (${Math.round(saved.asset.sizeBytes / 1024)} ك.ب).`,
      clientIp: extractClientIp(req),
      twoFactorVerified: false,
    });

    return NextResponse.json({ ok: true, asset: saved.asset }, { status: 201 });
  } catch {
    return NextResponse.json({ detail: 'Failed to process image upload.' }, { status: 400 });
  }
}

export async function handlePlatformJsonPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const subRoute = path.slice(1).join('/');
  const store = getMonetizationCmsStore();
  const user = getRequestUser(req);
  const clientIp = extractClientIp(req);

  // =========================================================================
  // POST /api/v2/platform/security/audit-access
  // Logs unauthorized direct access to /platform-admin or /super-admin
  // =========================================================================
  if (subRoute === 'security/audit-access') {
    const rawPath = sanitizeText(body.path || '/unknown', 80);
    if (rawPath !== '/platform-admin' && rawPath !== '/super-admin') {
      return NextResponse.json({ logged: false }, { status: 200 });
    }

    const actorLabel = user ? `${user.full_name_en} (${user.role})` : 'Unauthenticated Visitor';
    appendAdminAuditLog({
      scope: 'SECURITY_DENY',
      action: 'SECURITY_UNAUTHORIZED_ADMIN_ROUTE',
      actorUserId: user?.id || 'anonymous',
      actorName: actorLabel,
      actorRole: user?.role || 'GUEST',
      targetType: 'ADMIN_ROUTE',
      targetId: rawPath,
      summaryEn: `Blocked unauthorized direct access attempt to ${rawPath} from ${clientIp} by ${actorLabel}.`,
      summaryAr: `تم حظر محاولة وصول مباشر غير مصرح به إلى ${rawPath} من العنوان ${clientIp}.`,
      clientIp,
      twoFactorVerified: false,
    });

    if (store.sessionSecurity.notifySuperAdminOnUnauthorizedRoute) {
      const superAdmins = getStore().users.filter((u) => u.role === 'SUPER_ADMIN');
      for (const admin of superAdmins) {
        dispatchPlatformNotification({
          recipientUserId: admin.id,
          recipientTenantSlug: 'platform',
          recipientRoleScope: 'SUPER_ADMIN',
          category: 'AUTH_SECURITY',
          priority: 'HIGH',
          titleEn: `Unauthorized Admin Route Blocked (${rawPath})`,
          titleAr: `تنبيه أمان: حظر محاولة دخول إلى ${rawPath}`,
          bodyEn: `${actorLabel} attempted direct access to ${rawPath} from ${clientIp}. A neutral 404 gate was returned.`,
          bodyAr: `حاول ${actorLabel} الوصول المباشر إلى ${rawPath} من ${clientIp}. تم عرض صفحة 404 محايدة وتسجيل الحدث.`,
          deepLink: '/super-admin',
        });
      }
    }

    return NextResponse.json({ logged: true }, { status: 200 });
  }

  // =========================================================================
  // POST /api/v2/platform/plans  (SUPER_ADMIN + WhatsApp 2FA)
  // =========================================================================
  if (subRoute === 'plans') {
    if (!isSuperAdmin(user)) {
      return NextResponse.json({ detail: 'Super Admin authorization required.' }, { status: user ? 403 : 401 });
    }
    const token = String(body.action_verification_token || '');
    const tokenCheck = consumeVerifiedActionToken({
      verifiedToken: token,
      expectedPurpose: 'SENSITIVE_ACTION',
      userId: user!.id,
    });
    if (!tokenCheck.ok) {
      return NextResponse.json(
        { detail: tokenCheck.detail || 'WhatsApp 2FA verification required to modify subscription tiers.' },
        { status: 403 }
      );
    }

    const action = String(body.action || 'UPSERT').toUpperCase();
    const nowIso = new Date().toISOString();

    if (action === 'ARCHIVE' || action === 'RESTORE') {
      const tierId = sanitizeText(body.tierId, 60);
      const found = store.tiers.find((t) => t.id === tierId);
      if (!found) {
        return NextResponse.json({ detail: 'Subscription tier not found.' }, { status: 404 });
      }
      found.status = action === 'ARCHIVE' ? 'ARCHIVED' : 'ACTIVE';
      found.updatedAt = nowIso;
      appendAdminAuditLog({
        scope: 'SUPER_ADMIN',
        action: `SUBSCRIPTION_TIER_${action}`,
        actorUserId: user!.id,
        actorName: user!.full_name_en,
        actorRole: user!.role,
        targetType: 'SUBSCRIPTION_TIER',
        targetId: found.id,
        summaryEn: `${action === 'ARCHIVE' ? 'Archived' : 'Restored'} subscription tier "${found.nameEn}".`,
        summaryAr: `تم ${action === 'ARCHIVE' ? 'أرشفة' : 'استعادة'} الباقة "${found.nameAr}".`,
        clientIp,
        twoFactorVerified: true,
      });
      return NextResponse.json({ ok: true, tier: found, tiers: store.tiers });
    }

    const tierPayload = (body.tier || body) as Record<string, unknown>;
    const existingId = sanitizeText(tierPayload.id, 60);
    const monthlyPriceCents = Math.max(0, Math.round(Number(tierPayload.monthlyPriceCents ?? 0)));
    const annualDiscountPct = Math.min(50, Math.max(0, Math.round(Number(tierPayload.annualDiscountPct ?? 20))));
    const trialDays = Math.min(90, Math.max(0, Math.round(Number(tierPayload.trialDays ?? 14))));
    const gracePeriodDays = Math.min(60, Math.max(0, Math.round(Number(tierPayload.gracePeriodDays ?? 7))));
    const categoryRaw = String(tierPayload.category || 'CARRIER_FLEET').toUpperCase();
    const validCategories: SubscriptionTierCategory[] = [
      'CARRIER_FLEET',
      'SHIPPER_ENTERPRISE',
      'NGO_HUMANITARIAN',
      'BROKER_3PL',
      'WHITE_LABEL',
    ];
    const category: SubscriptionTierCategory = validCategories.includes(
      categoryRaw as SubscriptionTierCategory
    )
      ? (categoryRaw as SubscriptionTierCategory)
      : 'CARRIER_FLEET';

    const nameEn = sanitizeText(tierPayload.nameEn, 100);
    const nameAr = sanitizeText(tierPayload.nameAr, 100) || nameEn;
    if (!nameEn) {
      return NextResponse.json({ detail: 'Tier name is required.' }, { status: 400 });
    }

    const featuresEn = Array.isArray(tierPayload.featuresEn)
      ? tierPayload.featuresEn.map((f) => sanitizeText(f, 160)).filter(Boolean)
      : [];
    const featuresAr = Array.isArray(tierPayload.featuresAr)
      ? tierPayload.featuresAr.map((f) => sanitizeText(f, 160)).filter(Boolean)
      : featuresEn;

    const rawQuotas = (tierPayload.quotas || {}) as Record<string, unknown>;
    const quotas = {
      maxTrucks: Number.isFinite(Number(rawQuotas.maxTrucks)) ? Math.round(Number(rawQuotas.maxTrucks)) : 10,
      maxShipmentsPerMonth: Number.isFinite(Number(rawQuotas.maxShipmentsPerMonth))
        ? Math.round(Number(rawQuotas.maxShipmentsPerMonth))
        : 100,
      maxTeamSeats: Number.isFinite(Number(rawQuotas.maxTeamSeats))
        ? Math.round(Number(rawQuotas.maxTeamSeats))
        : 10,
      maxWarehouses: Number.isFinite(Number(rawQuotas.maxWarehouses))
        ? Math.round(Number(rawQuotas.maxWarehouses))
        : 2,
      customSubdomain: Boolean(rawQuotas.customSubdomain),
      whiteLabelBranding: Boolean(rawQuotas.whiteLabelBranding),
      aiVoiceConcierge: rawQuotas.aiVoiceConcierge !== false,
      apiWebhookAccess: Boolean(rawQuotas.apiWebhookAccess),
      priorityQuickPay: Boolean(rawQuotas.priorityQuickPay),
      dedicatedCustomsDesk: Boolean(rawQuotas.dedicatedCustomsDesk),
    };

    const rawFeePerks = (tierPayload.feePerks || {}) as Record<string, unknown>;
    const feePerks = {
      marketplaceFeeDiscountBps: Math.min(
        2000,
        Math.max(0, Math.round(Number(rawFeePerks.marketplaceFeeDiscountBps ?? 0)))
      ),
      quickpayFeeDiscountBps: Math.min(
        500,
        Math.max(0, Math.round(Number(rawFeePerks.quickpayFeeDiscountBps ?? 0)))
      ),
      aiVoiceMinutesPerMonth: Number.isFinite(Number(rawFeePerks.aiVoiceMinutesPerMonth))
        ? Math.max(-1, Math.min(100_000, Math.round(Number(rawFeePerks.aiVoiceMinutesPerMonth))))
        : 60,
    };

    const existing = store.tiers.find((t) => t.id === existingId);
    let savedTier: SubscriptionTierRecord;

    if (existing) {
      existing.nameEn = nameEn;
      existing.nameAr = nameAr;
      existing.taglineEn = sanitizeText(tierPayload.taglineEn, 180) || existing.taglineEn;
      existing.taglineAr = sanitizeText(tierPayload.taglineAr, 180) || existing.taglineAr;
      existing.category = category;
      existing.monthlyPriceCents = monthlyPriceCents;
      existing.annualDiscountPct = annualDiscountPct;
      existing.trialDays = trialDays;
      existing.gracePeriodDays = gracePeriodDays;
      existing.isPopular = Boolean(tierPayload.isPopular);
      existing.sortOrder = Math.max(1, Math.round(Number(tierPayload.sortOrder ?? existing.sortOrder)));
      if (featuresEn.length > 0) existing.featuresEn = featuresEn;
      if (featuresAr.length > 0) existing.featuresAr = featuresAr;
      existing.quotas = quotas;
      existing.feePerks = feePerks;
      existing.updatedAt = nowIso;
      savedTier = existing;
    } else {
      const code =
        sanitizeText(tierPayload.code, 40)
          .toUpperCase()
          .replace(/[^A-Z0-9_]/g, '_') || `PLAN_${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      savedTier = {
        id: `tier-${crypto.randomUUID().slice(0, 8)}`,
        code,
        category,
        nameEn,
        nameAr,
        taglineEn: sanitizeText(tierPayload.taglineEn, 180) || 'Custom regional freight subscription',
        taglineAr: sanitizeText(tierPayload.taglineAr, 180) || 'باقة شحن مخصصة للمنطقة',
        monthlyPriceCents,
        annualDiscountPct,
        trialDays,
        gracePeriodDays,
        isPopular: Boolean(tierPayload.isPopular),
        status: 'ACTIVE',
        sortOrder: Math.max(1, Math.round(Number(tierPayload.sortOrder ?? store.tiers.length + 1))),
        featuresEn: featuresEn.length > 0 ? featuresEn : ['Multi-Currency Escrow & Live Telemetry'],
        featuresAr: featuresAr.length > 0 ? featuresAr : ['ضمان مالي متعدد العملات وتتبع حي'],
        quotas,
        feePerks,
        updatedAt: nowIso,
      };
      store.tiers.push(savedTier);
    }

    appendAdminAuditLog({
      scope: 'SUPER_ADMIN',
      action: existing ? 'SUBSCRIPTION_TIER_UPDATED' : 'SUBSCRIPTION_TIER_CREATED',
      actorUserId: user!.id,
      actorName: user!.full_name_en,
      actorRole: user!.role,
      targetType: 'SUBSCRIPTION_TIER',
      targetId: savedTier.id,
      summaryEn: `${existing ? 'Updated' : 'Created'} tier "${savedTier.nameEn}" ($${(savedTier.monthlyPriceCents / 100).toFixed(2)}/mo, ${savedTier.annualDiscountPct}% annual off).`,
      summaryAr: `تم ${existing ? 'تحديث' : 'إنشاء'} الباقة "${savedTier.nameAr}" ($${(savedTier.monthlyPriceCents / 100).toFixed(2)}/شهرياً).`,
      clientIp,
      twoFactorVerified: true,
    });

    return NextResponse.json({
      ok: true,
      tier: savedTier,
      tiers: [...store.tiers].sort((a, b) => a.sortOrder - b.sortOrder),
    });
  }

  // =========================================================================
  // POST /api/v2/platform/promos (SUPER_ADMIN + WhatsApp 2FA)
  // =========================================================================
  if (subRoute === 'promos') {
    if (!isSuperAdmin(user)) {
      return NextResponse.json({ detail: 'Super Admin authorization required.' }, { status: user ? 403 : 401 });
    }
    const token = String(body.action_verification_token || '');
    const tokenCheck = consumeVerifiedActionToken({
      verifiedToken: token,
      expectedPurpose: 'SENSITIVE_ACTION',
      userId: user!.id,
    });
    if (!tokenCheck.ok) {
      return NextResponse.json(
        { detail: tokenCheck.detail || 'WhatsApp 2FA verification required to modify promo codes.' },
        { status: 403 }
      );
    }
    const action = String(body.action || 'CREATE').toUpperCase();

    if (action === 'TOGGLE') {
      const promoId = sanitizeText(body.promoId, 60);
      const found = store.promos.find((p) => p.id === promoId);
      if (!found) return NextResponse.json({ detail: 'Promo code not found.' }, { status: 404 });
      found.active = !found.active;
      return NextResponse.json({ ok: true, promo: found, promos: store.promos });
    }

    const code = sanitizeText(body.code, 24)
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const discountPct = Math.min(80, Math.max(1, Math.round(Number(body.discountPct ?? 10))));
    if (!code) {
      return NextResponse.json({ detail: 'Promo code string is required.' }, { status: 400 });
    }
    if (store.promos.some((p) => p.code === code)) {
      return NextResponse.json({ detail: `Promo code "${code}" already exists.` }, { status: 409 });
    }
    const newPromo: PromoDiscountCode = {
      id: `promo-${crypto.randomUUID().slice(0, 8)}`,
      code,
      descriptionEn: sanitizeText(body.descriptionEn, 160) || `${discountPct}% Promotional Discount`,
      descriptionAr: sanitizeText(body.descriptionAr, 160) || `خصم ترويجي بنسبة ${discountPct}%`,
      discountPct,
      appliesToCategories: Array.isArray(body.appliesToCategories)
        ? (body.appliesToCategories as SubscriptionTierCategory[])
        : [],
      maxRedemptions: Math.max(1, Math.round(Number(body.maxRedemptions ?? 200))),
      redemptionsCount: 0,
      active: true,
      expiresAt: new Date(Date.now() + 90 * 86400_000).toISOString(),
    };
    store.promos.unshift(newPromo);
    appendAdminAuditLog({
      scope: 'SUPER_ADMIN',
      action: 'PROMO_CODE_CREATED',
      actorUserId: user!.id,
      actorName: user!.full_name_en,
      actorRole: user!.role,
      targetType: 'PROMO_CODE',
      targetId: newPromo.id,
      summaryEn: `Created promo code ${newPromo.code} (${newPromo.discountPct}% off).`,
      summaryAr: `تم إنشاء كود الخصم ${newPromo.code} (خصم ${newPromo.discountPct}%).`,
      clientIp,
      twoFactorVerified: true,
    });
    return NextResponse.json({ ok: true, promo: newPromo, promos: store.promos }, { status: 201 });
  }

  // =========================================================================
  // POST /api/v2/platform/subscription/checkout (Authenticated Tenant Billing)
  // Posts strictly balanced US GAAP journal (DR 1000 / CR 4040 SaaS Revenue)
  // =========================================================================
  if (subRoute === 'subscription/checkout') {
    if (!user) {
      return NextResponse.json({ detail: 'Please sign in to activate a subscription plan.' }, { status: 401 });
    }
    const billingProfile = resolveTenantBillingFinanceProfile(
      user.tenant_type,
      user.role,
      user.active_role
    );
    if (!billingProfile.canManageBillingSubscription) {
      return NextResponse.json(
        {
          code: 'BILLING_ROLE_FORBIDDEN',
          detail: `Forbidden: Role '${user.role}' (${billingProfile.roleClass}) is not authorized to modify billing subscriptions.`,
        },
        { status: 403 }
      );
    }
    const tierId = sanitizeText(body.tierId, 60);
    const tier = store.tiers.find((t) => (t.id === tierId || t.code === tierId) && t.status === 'ACTIVE');
    if (!tier) {
      return NextResponse.json({ detail: 'Selected subscription tier is not available.' }, { status: 404 });
    }
    if (!isSubscriptionCategoryAllowedForTenant(tier.category, user.tenant_type, user.role)) {
      return NextResponse.json(
        {
          code: 'BILLING_TIER_TENANT_MISMATCH',
          detail: `Forbidden: Subscription category '${tier.category}' is not permitted for tenant type '${billingProfile.canonicalType}'.`,
        },
        { status: 403 }
      );
    }
    const billingCycle: SubscriptionBillingCycle =
      String(body.billingCycle || 'MONTHLY').toUpperCase() === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
    const rawPromo = sanitizeText(body.promoCode, 24).toUpperCase();
    const matchedPromo = rawPromo
      ? store.promos.find((p) => p.code === rawPromo && p.active && p.redemptionsCount < p.maxRedemptions) ||
        null
      : null;

    if (rawPromo && !matchedPromo) {
      return NextResponse.json(
        { detail: `Promo code "${rawPromo}" is invalid or expired.` },
        { status: 400 }
      );
    }

    const quote = calculateSubscriptionTotalCents(tier, billingCycle, matchedPromo);
    const tenantSlug = user.tenant_slug || '';
    const invoiceNumber = `SUB-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    let journalEntryId: string | undefined;
    let journalBalanced = true;
    let totalDebitCents = 0;
    let totalCreditCents = 0;

    if (quote.netPayableCents > 0) {
      const draft = buildSubscriptionBillingJournal({
        amountCents: quote.netPayableCents,
        tenantSlug,
        tierNameEn: tier.nameEn,
        tierNameAr: tier.nameAr,
        billingCycle,
        invoiceNumber,
      });
      if (!draft.validation.isValid) {
        return NextResponse.json({ detail: 'Journal imbalance rejected.' }, { status: 500 });
      }
      const posted = postBalancedGovernanceJournal({
        reference: invoiceNumber,
        descriptionEn: draft.descriptionEn,
        descriptionAr: draft.descriptionAr,
        lines: draft.lines,
      });
      journalEntryId = posted.id;
      journalBalanced = posted.isBalanced;
      totalDebitCents = posted.totalDebitCents;
      totalCreditCents = posted.totalCreditCents;
    }

    if (matchedPromo) {
      matchedPromo.redemptionsCount += 1;
    }

    const nowMs = Date.now();
    const periodDays = billingCycle === 'ANNUAL' ? 365 : 30;
    const nextState = {
      tenantId: user.tenant_id || `ten-${tenantSlug}`,
      tenantSlug,
      tierId: tier.id,
      tierCode: tier.code,
      tierNameEn: tier.nameEn,
      tierNameAr: tier.nameAr,
      billingCycle,
      status: 'ACTIVE' as const,
      pricePaidCents: quote.netPayableCents,
      promoCodeApplied: matchedPromo?.code,
      currentPeriodStart: new Date(nowMs).toISOString(),
      currentPeriodEnd: new Date(nowMs + periodDays * 86400_000).toISOString(),
      autoRenew: true,
      lastInvoiceNumber: invoiceNumber,
      lastJournalEntryId: journalEntryId,
    };
    store.tenantSubscriptions[tenantSlug] = nextState;
    const feeSchedule = resolveTenantFeeSchedule(tenantSlug);

    appendAdminAuditLog({
      scope: 'PLATFORM_ADMIN',
      action: 'SUBSCRIPTION_ACTIVATED',
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      targetType: 'SUBSCRIPTION',
      targetId: invoiceNumber,
      summaryEn: `Activated ${tier.nameEn} (${billingCycle}) for /${tenantSlug}. Net billed: $${(quote.netPayableCents / 100).toFixed(2)} (GL 4040).`,
      summaryAr: `تم تفعيل باقة ${tier.nameAr} (${billingCycle}) لمؤسسة /${tenantSlug} (حساب 4040).`,
      clientIp,
      twoFactorVerified: false,
    });

    dispatchPlatformNotification({
      recipientUserId: user.id,
      recipientTenantSlug: tenantSlug,
      category: 'ESCROW_SETTLEMENT',
      priority: 'NORMAL',
      titleEn: `Subscription Activated — ${tier.nameEn}`,
      titleAr: `تم تفعيل الاشتراك — ${tier.nameAr}`,
      bodyEn: `Invoice ${invoiceNumber} posted to US GAAP GL 4040 ($${(quote.netPayableCents / 100).toFixed(2)}). Effective fees: ${(feeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}% Marketplace · ${(feeSchedule.effectiveQuickpayBps / 100).toFixed(2)}% QuickPay.`,
      bodyAr: `تم ترحيل الفاتورة ${invoiceNumber} إلى حساب 4040 بقيمة $${(quote.netPayableCents / 100).toFixed(2)}. العمولات الفعلية: ${(feeSchedule.effectiveMarketplaceBps / 100).toFixed(2)}% للسوق · ${(feeSchedule.effectiveQuickpayBps / 100).toFixed(2)}% للسداد السريع.`,
      deepLink: '/account',
    });

    return NextResponse.json({
      ok: true,
      invoiceNumber,
      subscription: nextState,
      feeSchedule,
      quote,
      journalEntryId,
      journalBalanced,
      totalDebitCents,
      totalCreditCents,
    });
  }

  // =========================================================================
  // POST /api/v2/platform/cms/home (PLATFORM_OPS or SUPER_ADMIN)
  // =========================================================================
  if (subRoute === 'cms/home') {
    if (!isPlatformOrSuperAdmin(user)) {
      return NextResponse.json(
        { detail: 'Platform Operations or Super Admin authorization required.' },
        { status: user ? 403 : 401 }
      );
    }

    const action = String(body.action || 'PUBLISH').toUpperCase();
    if (action === 'REVERT') {
      const previous = store.cmsRevisions.shift();
      if (!previous) {
        return NextResponse.json({ detail: 'No previous CMS revision available to revert.' }, { status: 400 });
      }
      store.homeCms = {
        ...previous,
        mediaLibrary: store.homeCms.mediaLibrary,
        publishedAt: new Date().toISOString(),
        publishedBy: user!.full_name_en,
      };
      appendAdminAuditLog({
        scope: 'PLATFORM_ADMIN',
        action: 'CMS_HOME_REVERTED',
        actorUserId: user!.id,
        actorName: user!.full_name_en,
        actorRole: user!.role,
        targetType: 'HOME_CMS',
        targetId: `v${store.homeCms.version}`,
        summaryEn: `Reverted Home Page CMS to version ${store.homeCms.version}.`,
        summaryAr: `تم استرجاع محتوى الصفحة الرئيسية إلى الإصدار ${store.homeCms.version}.`,
        clientIp,
        twoFactorVerified: false,
      });
      return NextResponse.json({
        ok: true,
        cms: store.homeCms,
        canRevert: store.cmsRevisions.length > 0,
        revisionsCount: store.cmsRevisions.length,
      });
    }

    const incoming = body.cms as Partial<HomeCmsConfig> | undefined;
    if (!incoming) {
      return NextResponse.json({ detail: 'Missing cms payload.' }, { status: 400 });
    }

    // Validate all URLs before publishing
    const urlsToCheck: string[] = [];
    if (incoming.hero?.backgroundImageUrl) urlsToCheck.push(incoming.hero.backgroundImageUrl);
    if (incoming.hero?.primaryCtaHref) urlsToCheck.push(incoming.hero.primaryCtaHref);
    if (incoming.hero?.secondaryCtaHref) urlsToCheck.push(incoming.hero.secondaryCtaHref);
    if (incoming.announcement?.ctaHref) urlsToCheck.push(incoming.announcement.ctaHref);
    for (const g of incoming.gallery || []) {
      if (g.imageUrl) urlsToCheck.push(g.imageUrl);
    }
    for (const c of incoming.corridorSpotlights || []) {
      if (c.imageUrl) urlsToCheck.push(c.imageUrl);
    }
    for (const url of urlsToCheck) {
      if (!isSafeCmsUrl(url)) {
        return NextResponse.json(
          { detail: `Unsafe or invalid URL rejected: "${url.slice(0, 40)}"` },
          { status: 400 }
        );
      }
    }

    // Snapshot previous state for 1-click revert (keep up to 10 revisions)
    store.cmsRevisions.unshift(JSON.parse(JSON.stringify(store.homeCms)) as HomeCmsConfig);
    if (store.cmsRevisions.length > 10) store.cmsRevisions.length = 10;

    const current = store.homeCms;
    const nextConfig: HomeCmsConfig = {
      version: current.version + 1,
      publishedAt: new Date().toISOString(),
      publishedBy: user!.full_name_en,
      announcement: incoming.announcement
        ? {
            enabled: Boolean(incoming.announcement.enabled),
            tone:
              incoming.announcement.tone === 'EMERALD' || incoming.announcement.tone === 'SKY'
                ? incoming.announcement.tone
                : 'AMBER',
            textEn: sanitizeText(incoming.announcement.textEn, 240),
            textAr: sanitizeText(incoming.announcement.textAr, 240),
            ctaLabelEn: sanitizeText(incoming.announcement.ctaLabelEn, 60),
            ctaLabelAr: sanitizeText(incoming.announcement.ctaLabelAr, 60),
            ctaHref: sanitizeText(incoming.announcement.ctaHref, 200) || '#subscription-plans',
          }
        : current.announcement,
      hero: incoming.hero
        ? {
            visible: incoming.hero.visible !== false,
            eyebrowEn: sanitizeText(incoming.hero.eyebrowEn, 120),
            eyebrowAr: sanitizeText(incoming.hero.eyebrowAr, 120),
            headlineEn: sanitizeText(incoming.hero.headlineEn, 160),
            headlineAr: sanitizeText(incoming.hero.headlineAr, 160),
            subheadlineEn: sanitizeText(incoming.hero.subheadlineEn, 320),
            subheadlineAr: sanitizeText(incoming.hero.subheadlineAr, 320),
            primaryCtaEn: sanitizeText(incoming.hero.primaryCtaEn, 60),
            primaryCtaAr: sanitizeText(incoming.hero.primaryCtaAr, 60),
            primaryCtaHref: sanitizeText(incoming.hero.primaryCtaHref, 200) || '/market',
            secondaryCtaEn: sanitizeText(incoming.hero.secondaryCtaEn, 60),
            secondaryCtaAr: sanitizeText(incoming.hero.secondaryCtaAr, 60),
            secondaryCtaHref: sanitizeText(incoming.hero.secondaryCtaHref, 200) || '#subscription-plans',
            backgroundImageUrl: sanitizeText(incoming.hero.backgroundImageUrl, 240) || current.hero.backgroundImageUrl,
            heroAltEn: sanitizeText(incoming.hero.heroAltEn, 160) || current.hero.heroAltEn,
            heroAltAr: sanitizeText(incoming.hero.heroAltAr, 160) || current.hero.heroAltAr,
          }
        : current.hero,
      trustMetrics: Array.isArray(incoming.trustMetrics)
        ? incoming.trustMetrics.slice(0, 8).map((m, idx) => ({
            id: sanitizeText(m.id, 40) || `tm-${idx + 1}`,
            value: sanitizeText(m.value, 30),
            labelEn: sanitizeText(m.labelEn, 80),
            labelAr: sanitizeText(m.labelAr, 80),
            visible: m.visible !== false,
          }))
        : current.trustMetrics,
      gallery: Array.isArray(incoming.gallery)
        ? incoming.gallery.slice(0, 12).map((g, idx) => ({
            id: sanitizeText(g.id, 40) || `gal-${idx + 1}`,
            imageUrl: sanitizeText(g.imageUrl, 240),
            titleEn: sanitizeText(g.titleEn, 100),
            titleAr: sanitizeText(g.titleAr, 100),
            captionEn: sanitizeText(g.captionEn, 240),
            captionAr: sanitizeText(g.captionAr, 240),
            tagEn: sanitizeText(g.tagEn, 40),
            tagAr: sanitizeText(g.tagAr, 40),
            visible: g.visible !== false,
            sortOrder: Math.max(1, Math.round(Number(g.sortOrder ?? idx + 1))),
          }))
        : current.gallery,
      corridorSpotlights: Array.isArray(incoming.corridorSpotlights)
        ? incoming.corridorSpotlights.slice(0, 8).map((c, idx) => ({
            id: sanitizeText(c.id, 40) || `cor-${idx + 1}`,
            originEn: sanitizeText(c.originEn, 80),
            originAr: sanitizeText(c.originAr, 80),
            destinationEn: sanitizeText(c.destinationEn, 80),
            destinationAr: sanitizeText(c.destinationAr, 80),
            distanceKm: Math.max(10, Math.round(Number(c.distanceKm ?? 500))),
            typicalTransitHours: Math.max(1, Math.round(Number(c.typicalTransitHours ?? 12))),
            imageUrl: sanitizeText(c.imageUrl, 240),
            visible: c.visible !== false,
          }))
        : current.corridorSpotlights,
      mediaLibrary: current.mediaLibrary,
    };

    store.homeCms = nextConfig;
    appendAdminAuditLog({
      scope: 'PLATFORM_ADMIN',
      action: 'CMS_HOME_PUBLISHED',
      actorUserId: user!.id,
      actorName: user!.full_name_en,
      actorRole: user!.role,
      targetType: 'HOME_CMS',
      targetId: `v${nextConfig.version}`,
      summaryEn: `Published Home Page CMS v${nextConfig.version} (${nextConfig.gallery.length} gallery cards, ${nextConfig.corridorSpotlights.length} corridors).`,
      summaryAr: `تم نشر محتوى الصفحة الرئيسية الإصدار ${nextConfig.version}.`,
      clientIp,
      twoFactorVerified: false,
    });

    return NextResponse.json({
      ok: true,
      cms: nextConfig,
      canRevert: store.cmsRevisions.length > 0,
      revisionsCount: store.cmsRevisions.length,
    });
  }

  // =========================================================================
  // POST /api/v2/platform/security/session-config (SUPER_ADMIN + WhatsApp 2FA)
  // =========================================================================
  if (subRoute === 'security/session-config') {
    if (!isSuperAdmin(user)) {
      return NextResponse.json({ detail: 'Super Admin authorization required.' }, { status: user ? 403 : 401 });
    }
    const token = String(body.action_verification_token || '');
    const tokenCheck = consumeVerifiedActionToken({
      verifiedToken: token,
      expectedPurpose: 'SENSITIVE_ACTION',
      userId: user!.id,
    });
    if (!tokenCheck.ok) {
      return NextResponse.json(
        { detail: tokenCheck.detail || 'WhatsApp 2FA verification required to update session timeout settings.' },
        { status: 403 }
      );
    }

    const timeout = Math.min(
      120,
      Math.max(5, Math.round(Number(body.inactivityTimeoutMinutes ?? 30)))
    );
    const warning = Math.min(
      Math.max(1, timeout - 1),
      Math.min(10, Math.max(1, Math.round(Number(body.warningBeforeMinutes ?? 2))))
    );
    const maxFailed = Math.min(
      15,
      Math.max(2, Math.round(Number(body.maxFailedLoginAttemptsAlert ?? 3)))
    );

    store.sessionSecurity = {
      inactivityTimeoutMinutes: timeout,
      warningBeforeMinutes: warning,
      maxFailedLoginAttemptsAlert: maxFailed,
      notifySuperAdminOnUnauthorizedRoute:
        body.notifySuperAdminOnUnauthorizedRoute !== false,
      updatedAt: new Date().toISOString(),
      updatedBy: user!.full_name_en,
    };

    appendAdminAuditLog({
      scope: 'SUPER_ADMIN',
      action: 'SESSION_SECURITY_UPDATED',
      actorUserId: user!.id,
      actorName: user!.full_name_en,
      actorRole: user!.role,
      targetType: 'SESSION_WATCHDOG',
      targetId: 'session-watchdog',
      summaryEn: `Updated session inactivity watchdog to ${timeout} min (warning at ${warning} min remaining, failed-login alert at ${maxFailed} attempts).`,
      summaryAr: `تم تحديث مهلة الخمول إلى ${timeout} دقيقة (تنبيه قبل ${warning} دقائق).`,
      clientIp,
      twoFactorVerified: true,
    });

    return NextResponse.json({ ok: true, settings: store.sessionSecurity });
  }

  return NextResponse.json({ detail: `Unknown platform action: /${subRoute}` }, { status: 404 });
}
