import type { Metadata } from 'next';
import { PortalLoginView } from '@/components/PortalLoginView';
import { resolvePublicSlug } from '@/lib/slugRegistry';

export const dynamic = 'force-dynamic';

type TenantLoginPageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: TenantLoginPageProps): Promise<Metadata> {
  const { slug } = await params;
  const resolved = resolvePublicSlug(slug);
  if (resolved && resolved.kind === 'TENANT') {
    return {
      title: `Sign In — ${resolved.entity.name_en}`,
      description: `Branded portal login for ${resolved.entity.name_en} (${resolved.entity.tenant_type}) on trucker-ye.online.`,
      alternates: { canonical: `https://trucker-ye.online/${resolved.slug}/login` },
    };
  }
  return {
    title: 'Tenant Portal Login',
    robots: { index: false, follow: true },
  };
}

export default async function WhiteLabelTenantLoginPage({ params }: TenantLoginPageProps) {
  const { slug } = await params;
  const resolved = resolvePublicSlug(slug);

  if (resolved && resolved.kind === 'TENANT') {
    return <PortalLoginView tenant={resolved.entity} />;
  }

  return <PortalLoginView unknownTenantSlug={slug} />;
}
