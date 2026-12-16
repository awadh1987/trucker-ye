import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { TenantOperationsWorkspace } from '@/components/TenantOperationsWorkspace';
import { loadEnterpriseState } from '@/lib/enterprisePersistence';
import { resolveTenantTruckQuota } from '@/lib/monetizationCmsStore';
import { pgFetchTenantIsolatedData } from '@/lib/pgPlatformBridge';
import { SESSION_COOKIE_NAME, verifySessionCookie } from '@/lib/sessionCookie';
import { resolveTenantContextAsync } from '@/lib/tenantResolution';

export const dynamic = 'force-dynamic';

type TenantPortalPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ section?: string; tab?: string }>;
};

export async function generateMetadata({ params }: TenantPortalPageProps): Promise<Metadata> {
  const { slug } = await params;
  const hdrs = await headers();
  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (!tenantCtx.tenant) {
    return { title: 'Operations Workspace', robots: { index: false, follow: false } };
  }

  return {
    title: `Operations Workspace — ${tenantCtx.tenant.name_en}`,
    robots: { index: false, follow: false },
  };
}

export default async function TenantOperationsPortalPage({
  params,
  searchParams,
}: TenantPortalPageProps) {
  const { slug } = await params;
  const resolvedSearchParams = await searchParams;
  const initialTab =
    String(resolvedSearchParams?.section || resolvedSearchParams?.tab || '')
      .trim()
      .toLowerCase() || undefined;
  const hdrs = await headers();
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);

  const isSubdomainHost =
    hdrs.get('x-trucker-host-mode') === 'TENANT_WHITE_LABEL' ||
    hdrs.get('x-trucker-host-mode') === 'CUSTOM_DOMAIN' ||
    Boolean(hdrs.get('x-trucker-tenant-subdomain'));

  if (!session) {
    redirect(
      isSubdomainHost
        ? '/login?next=%2Fportal'
        : `/${slug}/login?next=${encodeURIComponent(`/${slug}/portal`)}`
    );
  }

  const tenantCtx = await resolveTenantContextAsync({
    host: hdrs.get('x-forwarded-host') || hdrs.get('host'),
    customDomainHeader: hdrs.get('x-trucker-custom-domain'),
    subdomainHeader: hdrs.get('x-trucker-tenant-subdomain'),
    explicitSlug: slug,
  });

  if (!tenantCtx.tenant) {
    notFound();
  }

  const isAuthorized =
    session.role === 'SUPER_ADMIN' ||
    session.role === 'PLATFORM_OPS' ||
    session.tslug.toLowerCase() === tenantCtx.tenant.slug.toLowerCase();

  if (!isAuthorized) {
    redirect(isSubdomainHost ? '/login' : `/${slug}/login`);
  }

  const isoPg = await pgFetchTenantIsolatedData(tenantCtx.tenant.slug);
  const entState = loadEnterpriseState();
  const deletedSet = new Set(entState.deletedTruckIds || []);
  const publicFlagByPlate = new Map<string, boolean>();
  for (const row of isoPg?.trucks || []) {
    publicFlagByPlate.set(row.plate_number.toUpperCase(), Boolean(row.is_public_listed));
  }

  const enrichedTrucks = tenantCtx.trucks
    .filter((tr) => !tr.isSampleDemo && !deletedSet.has(tr.id))
    .map((tr) => {
      const override = entState.truckProfiles?.[tr.id];
      return {
        ...tr,
        ...(override || {}),
        richProfile: override?.richProfile || tr.richProfile,
        pricingProfile: override?.pricingProfile || tr.pricingProfile,
        archived: Boolean(override?.archived ?? tr.archived),
        is_public_listed: publicFlagByPlate.get(tr.plate.toUpperCase()) ?? false,
      };
    });

  const realShipments = tenantCtx.shipments.filter((sh) => !sh.isSampleDemo && !sh.deleted);
  const supportPhone =
    tenantCtx.homeConfig?.support_phone || tenantCtx.tenant.contact_phone || '';
  const truckQuota = resolveTenantTruckQuota(tenantCtx.tenant.slug);

  return (
    <TenantOperationsWorkspace
      tenant={tenantCtx.tenant}
      trucks={enrichedTrucks}
      shipments={realShipments}
      clientRequests={isoPg?.client_requests || []}
      tenantUsers={isoPg?.users || []}
      initialKybDossier={isoPg?.kyb_dossier || tenantCtx.tenant.kyb_dossier || null}
      truckQuota={truckQuota}
      initialTab={initialTab}
      dbRouting={tenantCtx.dbRouting}
      isolatedDbName={isoPg?.db_name || tenantCtx.dbRouting?.isolated_db_path || null}
      supportPhone={supportPhone}
    />
  );
}
