import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { TenantClientPortalView } from '@/components/TenantClientPortalView';
import { resolveTenantContextAsync } from '@/lib/tenantResolution';

export const dynamic = 'force-dynamic';

type ClientPortalPageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: ClientPortalPageProps): Promise<Metadata> {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (!tenantCtx.tenant) {
    return { title: 'Client Portal' };
  }

  const origin = tenantCtx.tenant.custom_domain
    ? `https://${tenantCtx.tenant.custom_domain}`
    : `https://${tenantCtx.tenant.subdomain || tenantCtx.tenant.slug}.trucker-ye.online`;

  return {
    title: `Client Portal — ${tenantCtx.tenant.name_en} | بوابة العملاء`,
    description: `Dedicated client portal for ${tenantCtx.tenant.name_en}: submit shipment requests, track loads, view quotes, and verify سند / ePOD proofs.`,
    alternates: { canonical: `${origin}/client-portal` },
  };
}

export default async function TenantClientPortalPage({ params }: ClientPortalPageProps) {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (!tenantCtx.tenant) {
    notFound();
  }

  const supportPhone =
    tenantCtx.homeConfig?.support_phone || tenantCtx.tenant.contact_phone || '';

  const safeTrucks = tenantCtx.trucks.map((tr) => ({
    ...tr,
    driver: '',
    license: '',
  }));

  return (
    <TenantClientPortalView
      tenant={tenantCtx.tenant}
      trucks={safeTrucks}
      supportPhone={supportPhone}
    />
  );
}
