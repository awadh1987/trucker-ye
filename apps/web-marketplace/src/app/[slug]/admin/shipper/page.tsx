import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function TenantShipperAdminPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const safeSlug = (slug || '').trim().toLowerCase();
  redirect(`https://${safeSlug}.trucker-ye.online/portal?section=operations`);
}
