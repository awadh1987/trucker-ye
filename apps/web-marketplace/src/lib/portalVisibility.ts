/**
 * Trucker OS (trucker-ye.online) — Role-Scoped Portal Visibility Guard
 *
 * Ensures ALL internal operations portals and admin consoles (`/shipper-portal`,
 * `/truck-portal`, `/truck-admin`, `/shipper-admin`, `/platform-admin`, `/super-admin`,
 * `/account`) are NEVER surfaced in public navigation, footers, portal switchers,
 * or command palettes for unauthenticated visitors, and are strictly role-scoped
 * for authenticated accounts.
 */

import type { UserSession } from '@trucker-os/shared-contracts';

export function isSuperAdminUser(user: UserSession | null | undefined): boolean {
  return Boolean(user && user.role === 'SUPER_ADMIN');
}

export function isPlatformAdminUser(user: UserSession | null | undefined): boolean {
  return Boolean(user && (user.role === 'PLATFORM_OPS' || user.role === 'SUPER_ADMIN'));
}

export function isShipperOrgAdmin(user: UserSession | null | undefined): boolean {
  if (!user) return false;
  if (isPlatformAdminUser(user)) return true;
  if (user.role === 'SHIPPER_ADMIN' || user.role === 'BROKER_AGENT') return true;
  return Boolean(
    user.tenant_type === 'HYBRID' &&
      (user.role === 'CARRIER_ADMIN' || user.available_roles?.includes('SHIPPER'))
  );
}

export function isTruckOrgAdmin(user: UserSession | null | undefined): boolean {
  if (!user) return false;
  if (isPlatformAdminUser(user)) return true;
  if (user.role === 'CARRIER_ADMIN') return true;
  return Boolean(
    user.tenant_type === 'HYBRID' &&
      (user.role === 'SHIPPER_ADMIN' || user.available_roles?.includes('CARRIER'))
  );
}

export function isCarrierOnlyUser(user: UserSession | null | undefined): boolean {
  if (!user || isPlatformAdminUser(user)) return false;
  const role = String(user.role || '').toUpperCase();
  const tenantType = String(user.tenant_type || '').toUpperCase();
  const avail = (user.available_roles || []).map((r) => String(r).toUpperCase());

  if (
    role === 'SHIPPER_ADMIN' ||
    role === 'WAREHOUSE_MANAGER' ||
    role === 'NGO_ADMIN' ||
    role === 'NGO_LOGISTICS_OFFICER' ||
    role === 'CUSTOMS_BROKER' ||
    role === 'BROKER_AGENT' ||
    role === 'ACCOUNTANT'
  ) {
    return false;
  }

  if (
    tenantType === 'SHIPPER' ||
    tenantType === 'HYBRID' ||
    tenantType === 'BROKER' ||
    tenantType === 'WAREHOUSE_3PL' ||
    tenantType === 'NGO_HUMANITARIAN' ||
    tenantType === 'CUSTOMS_BROKER'
  ) {
    return false;
  }

  if (
    avail.includes('SHIPPER') ||
    avail.includes('NGO') ||
    avail.includes('BROKER') ||
    avail.includes('CUSTOMS_BROKER')
  ) {
    return false;
  }

  return (
    role === 'CARRIER_ADMIN' ||
    role === 'DISPATCHER' ||
    role === 'DRIVER' ||
    tenantType === 'CARRIER' ||
    tenantType === 'OWNER_OPERATOR' ||
    avail.includes('CARRIER') ||
    avail.includes('DRIVER')
  );
}

export function isCustomsBrokerOnlyUser(user: UserSession | null | undefined): boolean {
  if (!user || isPlatformAdminUser(user)) return false;
  const role = String(user.role || '').toUpperCase();
  const tenantType = String(user.tenant_type || '').toUpperCase();
  if (
    tenantType === 'HYBRID' ||
    tenantType === 'SHIPPER' ||
    tenantType === 'NGO_HUMANITARIAN' ||
    tenantType === 'WAREHOUSE_3PL'
  ) {
    return false;
  }
  return role === 'CUSTOMS_BROKER' || tenantType === 'CUSTOMS_BROKER';
}

export function isFreeTierCode(tierCode: string | null | undefined): boolean {
  if (!tierCode) return true;
  const upper = String(tierCode).trim().toUpperCase();
  return !upper || upper.startsWith('FREE_') || upper.includes('STARTER');
}

export function canAccessTruckPortal(user: UserSession | null | undefined): boolean {
  if (!user) return false;
  if (isPlatformAdminUser(user)) return true;
  const tenantType = String(user.tenant_type || '').toUpperCase();
  if (
    user.role === 'CARRIER_ADMIN' ||
    user.role === 'DRIVER' ||
    user.role === 'DISPATCHER' ||
    user.role === 'BROKER_AGENT'
  ) {
    return true;
  }
  return Boolean(
    tenantType === 'CARRIER' ||
      tenantType === 'OWNER_OPERATOR' ||
      tenantType === 'HYBRID' ||
      tenantType === 'BROKER' ||
      tenantType === 'WAREHOUSE_3PL' ||
      user.available_roles?.includes('CARRIER') ||
      user.available_roles?.includes('DRIVER') ||
      user.available_roles?.includes('BROKER')
  );
}

export function canAccessNgoPortal(user: UserSession | null | undefined): boolean {
  if (!user) return false;
  if (isPlatformAdminUser(user)) return true;
  if (user.role === 'NGO_ADMIN' || user.role === 'NGO_LOGISTICS_OFFICER') {
    return true;
  }
  return Boolean(
    user.tenant_type === 'NGO_HUMANITARIAN' || user.available_roles?.includes('NGO')
  );
}

export function canAccessCustomsPortal(user: UserSession | null | undefined): boolean {
  if (!user) return false;
  if (isPlatformAdminUser(user)) return true;
  if (
    user.role === 'CUSTOMS_BROKER' ||
    user.role === 'SHIPPER_ADMIN' ||
    user.role === 'WAREHOUSE_MANAGER' ||
    user.role === 'NGO_ADMIN' ||
    user.role === 'NGO_LOGISTICS_OFFICER' ||
    user.role === 'CARRIER_ADMIN' ||
    user.role === 'DISPATCHER' ||
    user.role === 'BROKER_AGENT' ||
    user.role === 'ACCOUNTANT'
  ) {
    return true;
  }
  return Boolean(
    user.tenant_type === 'CUSTOMS_BROKER' ||
      user.tenant_type === 'SHIPPER' ||
      user.tenant_type === 'HYBRID' ||
      user.tenant_type === 'BROKER' ||
      user.tenant_type === 'WAREHOUSE_3PL' ||
      user.tenant_type === 'NGO_HUMANITARIAN' ||
      user.tenant_type === 'CARRIER' ||
      user.available_roles?.includes('CUSTOMS_BROKER') ||
      user.available_roles?.includes('SHIPPER') ||
      user.available_roles?.includes('BROKER') ||
      user.available_roles?.includes('NGO') ||
      user.available_roles?.includes('CARRIER')
  );
}

export function canAccessProcurementPortal(user: UserSession | null | undefined): boolean {
  return canAccessCustomsPortal(user);
}

export function canAccessTendersPortal(user: UserSession | null | undefined): boolean {
  return canAccessCustomsPortal(user);
}

export function canAccessShipperPortal(user: UserSession | null | undefined): boolean {
  if (!user) return false;
  if (isPlatformAdminUser(user)) return true;
  if (
    user.role === 'SHIPPER_ADMIN' ||
    user.role === 'BROKER_AGENT' ||
    user.role === 'WAREHOUSE_MANAGER' ||
    user.role === 'NGO_ADMIN' ||
    user.role === 'NGO_LOGISTICS_OFFICER' ||
    user.role === 'ACCOUNTANT'
  ) {
    return true;
  }
  return Boolean(
    user.tenant_type === 'SHIPPER' ||
      user.tenant_type === 'HYBRID' ||
      user.tenant_type === 'BROKER' ||
      user.tenant_type === 'WAREHOUSE_3PL' ||
      user.tenant_type === 'NGO_HUMANITARIAN' ||
      user.available_roles?.includes('SHIPPER') ||
      user.available_roles?.includes('NGO') ||
      user.available_roles?.includes('BROKER')
  );
}

const PROTECTED_PORTAL_PATHS = new Set([
  '/super-admin',
  '/platform-admin',
  '/shipper-admin',
  '/truck-admin',
  '/shipper-portal',
  '/ngo-portal',
  '/customs-portal',
  '/procurement-portal',
  '/tenders-portal',
  '/truck-portal',
  '/broker-portal',
  '/warehouse-portal',
  '/finance-portal',
  '/operations-portal',
  '/enterprise-portal',
  '/account',
]);

export function canSeePortalPath(path: string, user: UserSession | null | undefined): boolean {
  const normalized = path.replace(/\/+$/, '').toLowerCase();
  if (!user) {
    return !PROTECTED_PORTAL_PATHS.has(normalized);
  }
  if (normalized === '/super-admin') return isSuperAdminUser(user);
  if (normalized === '/platform-admin') return isPlatformAdminUser(user);
  if (normalized === '/shipper-admin') return isShipperOrgAdmin(user);
  if (normalized === '/truck-admin') return isTruckOrgAdmin(user);
  if (normalized === '/ngo-portal') return canAccessNgoPortal(user);
  if (normalized === '/customs-portal') return canAccessCustomsPortal(user);
  if (normalized === '/procurement-portal') return canAccessProcurementPortal(user);
  if (normalized === '/tenders-portal') return canAccessTendersPortal(user);
  if (normalized === '/shipper-portal') return canAccessShipperPortal(user);
  if (normalized === '/truck-portal') return canAccessTruckPortal(user);
  if (PROTECTED_PORTAL_PATHS.has(normalized)) return Boolean(user);
  return true;
}

export function getPrimaryPortalForUser(
  user: UserSession | null | undefined
): { href: string; en: string; ar: string } {
  if (!user) {
    return { href: '/market', en: 'Marketplace', ar: 'السوق المفتوح' };
  }
  if (isSuperAdminUser(user)) {
    return { href: '/super-admin', en: 'Super Admin', ar: 'الإدارة العليا' };
  }
  if (isPlatformAdminUser(user)) {
    return { href: '/platform-admin', en: 'Platform Ops', ar: 'عمليات المنصة' };
  }
  if (canAccessNgoPortal(user)) {
    return { href: '/ngo-portal', en: 'UN / NGO Portal', ar: 'بوابة المنظمات والإغاثة' };
  }
  if (isCustomsBrokerOnlyUser(user)) {
    return { href: '/customs-portal', en: 'Customs Broker Portal', ar: 'بوابة المخلص الجمركي' };
  }
  if (isCarrierOnlyUser(user)) {
    return { href: '/truck-portal', en: 'Trucker & Fleet Portal', ar: 'بوابة الناقل والأسطول' };
  }
  if (canAccessShipperPortal(user)) {
    return { href: '/shipper-portal', en: 'Shipper Portal', ar: 'بوابة الشاحن' };
  }
  if (canAccessTruckPortal(user)) {
    return { href: '/truck-portal', en: 'Trucker & Fleet Portal', ar: 'بوابة الناقل والأسطول' };
  }
  return { href: '/market', en: 'Marketplace', ar: 'السوق المفتوح' };
}

export function getPortalRoleLabel(
  path: string,
  user: UserSession | null | undefined
): { en: string; ar: string } | null {
  if (!user) return null;
  const normalized = path.replace(/\/+$/, '').toLowerCase();

  if (isCarrierOnlyUser(user)) {
    if (normalized === '/truck-portal') {
      return { en: 'Trucker & Fleet Portal', ar: 'بوابة الناقل والأسطول' };
    }
    if (normalized === '/tenders-portal') {
      return { en: 'Tenders & Bids', ar: 'المناقصات وتقديم العطاءات' };
    }
    if (normalized === '/procurement-portal') {
      return { en: 'RFQs & Transport Orders', ar: 'طلبات العروض وأوامر النقل' };
    }
    if (normalized === '/customs-portal') {
      return { en: 'Assigned Loads Customs', ar: 'تخليص شحناتي المسندة' };
    }
  }

  if (isCustomsBrokerOnlyUser(user)) {
    if (normalized === '/customs-portal') {
      return { en: 'Broker Clearance Queue', ar: 'قائمة التخليص الجمركي' };
    }
    if (normalized === '/procurement-portal') {
      return { en: 'Broker RFQs & Orders', ar: 'عروض التخليص وأوامر العمل' };
    }
  }

  return null;
}
