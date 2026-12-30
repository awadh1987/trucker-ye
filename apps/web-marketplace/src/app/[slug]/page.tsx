import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SlugEntityView } from '@/components/SlugEntityView';
import { TenantHomePageView } from '@/components/TenantHomePageView';
import { SESSION_COOKIE_NAME, verifySessionCookie } from '@/lib/sessionCookie';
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
  // FE-001: Reject dotfiles (e.g. /.env) immediately with true HTTP 404
  if (!slug || slug.startsWith('.') || slug.includes('..')) {
    notFound();
  }
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (tenantCtx.tenant) {
    const cookieStore = await cookies();
    const session = await verifySessionCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
    const isAuthedForTenant = Boolean(
      session &&
        (session.role === 'SUPER_ADMIN' ||
          session.role === 'PLATFORM_OPS' ||
          session.tslug.toLowerCase() === tenantCtx.tenant.slug.toLowerCase())
    );

    const supportPhone =
      tenantCtx.homeConfig?.support_phone || tenantCtx.tenant.contact_phone || '';

    const safeTenant = isAuthedForTenant
      ? tenantCtx.tenant
      : {
          ...tenantCtx.tenant,
          contact_phone: supportPhone,
          db_routing: tenantCtx.tenant.db_routing
            ? {
                ...tenantCtx.tenant.db_routing,
                isolated_db_path: undefined,
                external_dsn_masked: undefined,
                last_health_message: undefined,
              }
            : undefined,
        };

    const safeDbRouting = isAuthedForTenant
      ? tenantCtx.dbRouting
      : tenantCtx.dbRouting
        ? {
            ...tenantCtx.dbRouting,
            isolated_db_path: undefined,
            external_dsn_masked: undefined,
            last_health_message: undefined,
          }
        : null;

    // Public standalone company page showcases ONLY this tenant's real fleet units from its isolated DB
    const safeTrucks = isAuthedForTenant
      ? tenantCtx.trucks
      : tenantCtx.trucks.map((tr) => ({
          ...tr,
          driver: '',
          license: '',
        }));
    const safeShipments = isAuthedForTenant ? tenantCtx.shipments : [];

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
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
          }}
        />
        <TenantHomePageView
          tenant={safeTenant}
          trucks={safeTrucks}
          shipments={safeShipments}
          resolvedBy={tenantCtx.resolvedBy}
          dataSource={tenantCtx.dataSource}
          homeConfig={tenantCtx.homeConfig}
          dbRouting={safeDbRouting}
        />
      </>
    );
  }

  const resolved = resolvePublicSlug(slug);
  if (!resolved) {
    notFound();
  }
  const directory = listFeaturedDirectorySlugs();

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(buildEntityJsonLd(resolved)).replace(/</g, '\\u003c'),
        }}
      />
      <SlugEntityView
        resolved={resolved}
        rawSlug={slug}
        section="overview"
        directory={directory}
      />
    </>
  );
}
