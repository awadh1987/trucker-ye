import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE_NAME, verifySessionCookie } from '@/lib/sessionCookie';

export const dynamic = 'force-dynamic';

export default async function ProcurementPortalRedirectPage() {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (!session) {
    redirect('/login?next=%2Fprocurement-portal');
  }
  const slug = (session.tslug || '').trim().toLowerCase();
  if (slug && slug !== 'platform-root') {
    redirect(`https://${slug}.trucker-ye.online/portal?section=procurement`);
  }
  redirect('/platform-admin');
}
