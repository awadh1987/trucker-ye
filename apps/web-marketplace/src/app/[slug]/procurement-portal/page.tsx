import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

type TenantProcurementPortalProps = {
  params: Promise<{ slug: string }>;
};

export default async function TenantProcurementPortalPage({
  params,
}: TenantProcurementPortalProps) {
  const { slug } = await params;
  const safeSlug = (slug || '').trim().toLowerCase();
  redirect(`https://${safeSlug}.trucker-ye.online/portal?section=procurement`);
}
