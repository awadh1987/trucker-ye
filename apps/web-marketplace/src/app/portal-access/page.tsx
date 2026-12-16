import type { Metadata } from 'next';
import React from 'react';
import {
  PortalRoleGuidanceView,
  type PortalAccessDenialReason,
} from '../../components/PortalRoleGuidanceView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Portal Access Guidance | توجيه صلاحيات البوابة',
  robots: {
    index: false,
    follow: false,
  },
};

interface PortalAccessPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return (value[0] || '').trim();
  return (value || '').trim();
}

export default async function PortalAccessPage({ searchParams }: PortalAccessPageProps) {
  const params = await searchParams;
  const rawReason = firstParam(params.reason).toLowerCase();
  const reason: PortalAccessDenialReason =
    rawReason === 'cross_tenant' ? 'cross_tenant' : 'role_mismatch';

  const section = firstParam(params.section) || 'shipper-admin';
  const activeRole = firstParam(params.role) || null;
  const tenantSlug = firstParam(params.tenant) || null;
  const targetTenantSlug = firstParam(params.targetTenant) || null;
  const rawFrom = firstParam(params.from);
  const requestedPath = rawFrom.startsWith('/') && !rawFrom.startsWith('//') ? rawFrom : null;

  return (
    <PortalRoleGuidanceView
      section={section}
      reason={reason}
      activeRole={activeRole}
      tenantSlug={tenantSlug}
      targetTenantSlug={targetTenantSlug}
      requestedPath={requestedPath}
    />
  );
}
