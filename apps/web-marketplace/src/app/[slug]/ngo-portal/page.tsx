import React from 'react';
import { NgoHumanitarianConsole } from '@/components/NgoHumanitarianConsole';

export const dynamic = 'force-dynamic';

type TenantNgoPortalProps = {
  params: Promise<{ slug: string }>;
};

export default async function TenantNgoPortalPage({ params }: TenantNgoPortalProps) {
  const { slug } = await params;
  return <NgoHumanitarianConsole tenantSlug={slug} />;
}
