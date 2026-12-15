import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { SlugEntityView } from '@/components/SlugEntityView';
import { TenantHomePageView } from '@/components/TenantHomePageView';
import {
  buildEntityJsonLd,
  buildEntityMetadata,
  listFeaturedDirectorySlugs,
  resolvePublicSlug,
} from '@/lib/slugRegistry';
import { resolveTenantContextAsync } from '@/lib/tenantResolution';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (tenantCtx.tenant) {
    const title = tenantCtx.homeConfig?.hero_headline_en
      ? `${tenantCtx.homeConfig.hero_headline_en} | ${tenantCtx.tenant.name_ar}`
      : `${tenantCtx.tenant.name_en} | ${tenantCtx.tenant.name_ar}`;
    const description =
      tenantCtx.homeConfig?.hero_subheadline_en ||
      tenantCtx.tenant.branding?.tagline_en ||
      tenantCtx.tenant.description_en;
    const origin = tenantCtx.tenant.custom_domain
      ? `https://${tenantCtx.tenant.custom_domain}`
      : `https://${tenantCtx.tenant.subdomain || tenantCtx.tenant.slug}.trucker-ye.online`;
    return {
      title,
      description,
      alternates: { canonical: origin },
      openGraph: {
        type: 'website',
        title,
        description,
        url: origin,
        siteName: tenantCtx.tenant.name_en,
      },
    };
  }

  const resolved = resolvePublicSlug(slug);
  return buildEntityMetadata(resolved, slug, 'overview');
}

export default async function DynamicSlugPage({ params }: PageProps) {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (tenantCtx.tenant) {
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: tenantCtx.tenant.name_en,
      alternateName: tenantCtx.tenant.name_ar,
      url: tenantCtx.tenant.custom_domain
        ? `https://${tenantCtx.tenant.custom_domain}`
        : `https://${tenantCtx.tenant.subdomain || tenantCtx.tenant.slug}.trucker-ye.online`,
      description: tenantCtx.tenant.description_en,
    };
    return (
      <>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <TenantHomePageView
          tenant={tenantCtx.tenant}
          trucks={tenantCtx.trucks}
          shipments={tenantCtx.shipments}
          resolvedBy={tenantCtx.resolvedBy}
          dataSource={tenantCtx.dataSource}
          homeConfig={tenantCtx.homeConfig}
          dbRouting={tenantCtx.dbRouting}
        />
      </>
    );
  }

  const resolved = resolvePublicSlug(slug);
  const directory = listFeaturedDirectorySlugs();

  return (
    <>
      {resolved && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(buildEntityJsonLd(resolved)) }}
        />
      )}
      <SlugEntityView
        resolved={resolved}
        rawSlug={slug}
        section="overview"
        directory={directory}
      />
    </>
  );
}
