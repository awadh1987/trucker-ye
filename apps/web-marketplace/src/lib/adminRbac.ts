import { NextRequest, NextResponse } from 'next/server';
import { getStore, type StoredUser } from './mockStore';
import {
  consumeVerifiedActionToken,
  resolveSessionUserId,
} from './authSecurity';
import { appendAdminAuditLog } from './adminStore';

const SESSION_COOKIE_NAME = 'trucker_sid';

export function extractSessionToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return cookieToken || null;
}

export function extractClientIp(req: NextRequest): string {
  const realIp = (req.headers.get('x-real-ip') || '').trim();
  if (realIp) return realIp;
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return '127.0.0.1';
}

export function getRequestUser(req: NextRequest): StoredUser | null {
  const token = extractSessionToken(req);
  const uid = resolveSessionUserId(token);
  if (!uid) return null;
  const store = getStore();
  return store.users.find((u) => u.id === uid) || null;
}

export type RbacGuardResult =
  | { ok: true; user: StoredUser; tenantSlug: string; clientIp: string }
  | { ok: false; response: NextResponse };

/**
 * Enforces Fleet / Trucker Admin RBAC with strict tenant isolation.
 * - SUPER_ADMIN may inspect/manage any tenant slug.
 * - Carrier / Hybrid / Broker admins may ONLY access their own tenant_slug.
 */
export function requireFleetAdminAccess(
  req: NextRequest,
  requestedTenantSlug?: string
): RbacGuardResult {
  const clientIp = extractClientIp(req);
  const user = getRequestUser(req);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Authentication required for Trucker / Fleet Admin Portal.' },
        { status: 401 }
      ),
    };
  }

  const isSuper = user.role === 'SUPER_ADMIN';
  const hasCarrierRole =
    user.tenant_type === 'CARRIER' ||
    user.tenant_type === 'HYBRID' ||
    user.tenant_type === 'BROKER' ||
    user.available_roles.includes('CARRIER') ||
    user.available_roles.includes('BROKER');

  if (!isSuper && !hasCarrierRole) {
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'SECURITY_DENY',
      action: 'FLEET_ADMIN_ROLE_DENIED',
      targetType: 'TENANT',
      targetId: requestedTenantSlug || user.tenant_slug,
      summaryEn: `Blocked non-carrier role (${user.role}) from accessing Fleet Admin.`,
      summaryAr: `تم منع دور غير ناقل (${user.role}) من الوصول إلى إدارة الأسطول.`,
      twoFactorVerified: false,
      clientIp,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Forbidden: Carrier, Fleet, or Hybrid role required.' },
        { status: 403 }
      ),
    };
  }

  const targetSlug = (requestedTenantSlug || user.tenant_slug || '').trim().toLowerCase();
  if (!isSuper && targetSlug && targetSlug !== user.tenant_slug.toLowerCase()) {
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'SECURITY_DENY',
      action: 'CROSS_TENANT_FLEET_BLOCKED',
      targetType: 'TENANT',
      targetId: targetSlug,
      summaryEn: `Blocked cross-tenant Fleet Admin attempt by ${user.tenant_slug} against ${targetSlug}.`,
      summaryAr: `تم صد محاولة وصول عبر الشركات من ${user.tenant_slug} إلى ${targetSlug}.`,
      twoFactorVerified: false,
      clientIp,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Forbidden: Cross-tenant Fleet Admin access is blocked by tenant isolation.' },
        { status: 403 }
      ),
    };
  }

  return { ok: true, user, tenantSlug: targetSlug || user.tenant_slug, clientIp };
}

/**
 * Enforces Shipper / Enterprise Admin RBAC with strict tenant isolation.
 */
export function requireShipperAdminAccess(
  req: NextRequest,
  requestedTenantSlug?: string
): RbacGuardResult {
  const clientIp = extractClientIp(req);
  const user = getRequestUser(req);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Authentication required for Shipper / Enterprise Admin Portal.' },
        { status: 401 }
      ),
    };
  }

  const isSuper = user.role === 'SUPER_ADMIN';
  const hasShipperRole =
    user.tenant_type === 'SHIPPER' ||
    user.tenant_type === 'HYBRID' ||
    user.tenant_type === 'BROKER' ||
    user.tenant_type === 'WAREHOUSE_3PL' ||
    user.available_roles.includes('SHIPPER') ||
    user.available_roles.includes('BROKER');

  if (!isSuper && !hasShipperRole) {
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'SECURITY_DENY',
      action: 'SHIPPER_ADMIN_ROLE_DENIED',
      targetType: 'TENANT',
      targetId: requestedTenantSlug || user.tenant_slug,
      summaryEn: `Blocked non-shipper role (${user.role}) from accessing Shipper Enterprise Admin.`,
      summaryAr: `تم منع دور غير شاحن (${user.role}) من الوصول إلى إدارة الشاحنين.`,
      twoFactorVerified: false,
      clientIp,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Forbidden: Shipper, Trader, Enterprise, or Hybrid role required.' },
        { status: 403 }
      ),
    };
  }

  const targetSlug = (requestedTenantSlug || user.tenant_slug || '').trim().toLowerCase();
  if (!isSuper && targetSlug && targetSlug !== user.tenant_slug.toLowerCase()) {
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'SECURITY_DENY',
      action: 'CROSS_TENANT_SHIPPER_BLOCKED',
      targetType: 'TENANT',
      targetId: targetSlug,
      summaryEn: `Blocked cross-tenant Shipper Admin attempt by ${user.tenant_slug} against ${targetSlug}.`,
      summaryAr: `تم صد محاولة وصول عبر الشركات من ${user.tenant_slug} إلى ${targetSlug}.`,
      twoFactorVerified: false,
      clientIp,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Forbidden: Cross-tenant Shipper Admin access is blocked by tenant isolation.' },
        { status: 403 }
      ),
    };
  }

  return { ok: true, user, tenantSlug: targetSlug || user.tenant_slug, clientIp };
}

/**
 * Enforces Platform Operations & Trust Admin RBAC (`PLATFORM_OPS` or `SUPER_ADMIN`).
 */
export function requirePlatformAdminAccess(req: NextRequest): RbacGuardResult {
  const clientIp = extractClientIp(req);
  const user = getRequestUser(req);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Authentication required for Platform Operations Admin Panel.' },
        { status: 401 }
      ),
    };
  }

  const allowed = user.role === 'PLATFORM_OPS' || user.role === 'SUPER_ADMIN';
  if (!allowed) {
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'SECURITY_DENY',
      action: 'PLATFORM_ADMIN_DENIED',
      targetType: 'PLATFORM_PANEL',
      targetId: 'platform-admin',
      summaryEn: `Blocked unauthorized role (${user.role}) from accessing Platform Admin Panel.`,
      summaryAr: `تم منع دور غير مصرح (${user.role}) من الوصول إلى لوحة عمليات المنصة.`,
      twoFactorVerified: false,
      clientIp,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Forbidden: Platform Operations or Super Admin role required.' },
        { status: 403 }
      ),
    };
  }

  return { ok: true, user, tenantSlug: user.tenant_slug, clientIp };
}

/**
 * Enforces strict SUPER_ADMIN RBAC (`PLATFORM_OPS` and org admins are rejected with 403).
 * Optionally enforces a fresh single-use WhatsApp 2FA SENSITIVE_ACTION token.
 */
export function requireSuperAdminAccess(
  req: NextRequest,
  options?: { require2fa?: boolean; actionVerificationToken?: string }
): RbacGuardResult {
  const clientIp = extractClientIp(req);
  const user = getRequestUser(req);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Authentication required for Super Admin Master Control Panel.' },
        { status: 401 }
      ),
    };
  }

  if (user.role !== 'SUPER_ADMIN') {
    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: user.tenant_slug,
      scope: 'SECURITY_DENY',
      action: 'SUPER_ADMIN_ESCALATION_BLOCKED',
      targetType: 'SUPER_ADMIN_PANEL',
      targetId: 'super-admin',
      summaryEn: `Blocked privilege escalation attempt by ${user.role} (${user.email}) into Super Admin.`,
      summaryAr: `تم صد محاولة تصعيد صلاحيات من (${user.role}) إلى لوحة الإدارة العليا.`,
      twoFactorVerified: false,
      clientIp,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { detail: 'Forbidden: Strictly restricted to SUPER_ADMIN accounts.' },
        { status: 403 }
      ),
    };
  }

  if (options?.require2fa) {
    const check = consumeVerifiedActionToken({
      verifiedToken: String(options.actionVerificationToken || ''),
      expectedPurpose: 'SENSITIVE_ACTION',
      userId: user.id,
    });
    if (!check.ok) {
      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        scope: 'SECURITY_DENY',
        action: 'SUPER_ADMIN_2FA_MISSING',
        targetType: 'SENSITIVE_MUTATION',
        targetId: req.nextUrl.pathname,
        summaryEn: `Blocked high-risk Super Admin mutation without verified WhatsApp 2FA token.`,
        summaryAr: `تم إيقاف تعديل حساس في الإدارة العليا لعدم توفر رمز تحقق واتساب ثنائي.`,
        twoFactorVerified: false,
        clientIp,
      });
      return {
        ok: false,
        response: NextResponse.json(
          { detail: check.detail, requires_sensitive_2fa: true },
          { status: 403 }
        ),
      };
    }
  }

  return { ok: true, user, tenantSlug: user.tenant_slug, clientIp };
}
