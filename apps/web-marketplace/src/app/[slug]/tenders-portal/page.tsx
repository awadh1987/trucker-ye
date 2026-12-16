import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

type TenantTendersPortalProps = {
  params: Promise<{ slug: string }>;
};

export default async function TenantTendersPortalPage({
  params,
}: TenantTendersPortalProps) {
  const { slug } = await params;
  const safeSlug = (slug || '').trim().toLowerCase();
  redirect(`https://${safeSlug}.trucker-ye.online/portal?section=tenders`);
}
