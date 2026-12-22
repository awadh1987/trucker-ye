import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { PortalLoginView } from '@/components/PortalLoginView';
import { TenantStandaloneShell } from '@/components/TenantStandaloneShell';
import { resolveTenantContextAsync } from '@/lib/tenantResolution';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sign In — Shipper, Trucker, Fleet & Admin Portals | Trucker OS',
  description:
    'Sign in to Trucker OS via password or passwordless WhatsApp OTP, track shipments instantly, or access white-label tenant portals.',
  alternates: { canonical: 'https://trucker-ye.online/login' },
};

export default async function LoginPage() {
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
  });

  if (tenantCtx.tenant && tenantCtx.resolvedBy !== 'PLATFORM_DEFAULT') {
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

  return <PortalLoginView />;
}
