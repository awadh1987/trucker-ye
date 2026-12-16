import React from 'react';
import { CustomsClearanceConsole } from '@/components/CustomsClearanceConsole';

export const dynamic = 'force-dynamic';

type TenantCustomsPortalProps = {
  params: Promise<{ slug: string }>;
};

export default async function TenantCustomsPortalPage({ params }: TenantCustomsPortalProps) {
  const { slug } = await params;
  return <CustomsClearanceConsole tenantSlug={slug} />;
}
