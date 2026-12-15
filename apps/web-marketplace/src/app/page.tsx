import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { PlatformHomeView } from '@/components/PlatformHomeView';
import { TenantHomePageView } from '@/components/TenantHomePageView';
import { resolveTenantContextAsync } from '@/lib/tenantResolution';

export const dynamic = 'force-dynamic';

type HomePageProps = {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

export async function generateMetadata({ searchParams }: HomePageProps): Promise<Metadata> {
  const hdrs = await headers();
  const sp = searchParams ? await searchParams : {};
  const previewSubdomain = typeof sp.subdomain === 'string' ? sp.subdomain : null;

  const resolved = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    previewSubdomain,
  });

  if (resolved.tenant && resolved.resolvedBy !== 'PLATFORM_DEFAULT') {
    const title = resolved.homeConfig?.hero_headline_en
      ? `${resolved.homeConfig.hero_headline_en} | ${resolved.tenant.name_ar}`
      : `${resolved.tenant.name_en} | ${resolved.tenant.name_ar}`;
    const description =
      resolved.homeConfig?.hero_subheadline_en ||
      resolved.tenant.branding?.tagline_en ||
      resolved.tenant.description_en;
    const origin = resolved.tenant.custom_domain
      ? `https://${resolved.tenant.custom_domain}`
      : `https://${resolved.tenant.subdomain || resolved.tenant.slug}.trucker-ye.online`;
    return {
      title,
      description,
      alternates: { canonical: origin },
      openGraph: {
        type: 'website',
        title,
        description,
        url: origin,
        siteName: resolved.tenant.name_en,
      },
      twitter: {
        card: 'summary_large_image',
        title,
        description,
      },
    };
  }

  return {};
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const hdrs = await headers();
  const sp = searchParams ? await searchParams : {};
  const previewSubdomain = typeof sp.subdomain === 'string' ? sp.subdomain : null;

  const resolved = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    previewSubdomain,
  });

  if (resolved.tenant && resolved.resolvedBy !== 'PLATFORM_DEFAULT') {
    return (
      <TenantHomePageView
        tenant={resolved.tenant}
        trucks={resolved.trucks}
        shipments={resolved.shipments}
        resolvedBy={resolved.resolvedBy}
        dataSource={resolved.dataSource}
        homeConfig={resolved.homeConfig}
        dbRouting={resolved.dbRouting}
      />
    );
  }

  return <PlatformHomeView />;
}
