import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { PortalLoginView } from '@/components/PortalLoginView';
import { TenantStandaloneShell } from '@/components/TenantStandaloneShell';
import { resolvePublicSlug } from '@/lib/slugRegistry';
import { resolveTenantContextAsync } from '@/lib/tenantResolution';

export const dynamic = 'force-dynamic';

type TenantLoginPageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: TenantLoginPageProps): Promise<Metadata> {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (tenantCtx.tenant) {
    const origin = tenantCtx.tenant.custom_domain
      ? `https://${tenantCtx.tenant.custom_domain}`
      : `https://${tenantCtx.tenant.subdomain || tenantCtx.tenant.slug}.trucker-ye.online`;
    return {
      title: `Sign In — ${tenantCtx.tenant.name_en}`,
      description: `Operations login for ${tenantCtx.tenant.name_en} (${tenantCtx.tenant.tenant_type}).`,
      alternates: { canonical: `${origin}/login` },
    };
  }

  const resolved = resolvePublicSlug(slug);
  if (resolved && resolved.kind === 'TENANT') {
    return {
      title: `Sign In — ${resolved.entity.name_en}`,
      description: `Branded portal login for ${resolved.entity.name_en} (${resolved.entity.tenant_type}) on trucker-ye.online.`,
      alternates: { canonical: `https://trucker-ye.online/${resolved.slug}/login` },
    };
  }
  return {
    title: 'Workspace Portal Login',
    robots: { index: false, follow: true },
  };
}

export default async function WhiteLabelTenantLoginPage({ params }: TenantLoginPageProps) {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (tenantCtx.tenant) {
    const supportPhone =
      tenantCtx.homeConfig?.support_phone || tenantCtx.tenant.contact_phone || '';
    const sampleTrackingRefs = Array.from(
      new Set([
        ...tenantCtx.trucks.map((tr) => tr.plate).filter(Boolean),
        ...tenantCtx.shipments.map((sh) => sh.ref).filter(Boolean),
      ])
    ).slice(0, 3);
    return (
      <TenantStandaloneShell tenant={tenantCtx.tenant} activeNav="login" supportPhone={supportPhone}>
        <PortalLoginView tenant={tenantCtx.tenant} sampleTrackingRefs={sampleTrackingRefs} />
      </TenantStandaloneShell>
    );
  }

  const resolved = resolvePublicSlug(slug);
  if (resolved && resolved.kind === 'TENANT') {
    return (
      <TenantStandaloneShell tenant={resolved.entity} activeNav="login">
        <PortalLoginView tenant={resolved.entity} />
      </TenantStandaloneShell>
    );
  }

  return <PortalLoginView unknownTenantSlug={slug} />;
}
