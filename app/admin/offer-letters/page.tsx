import { redirect } from 'next/navigation';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import OfferLettersClient from './OfferLettersClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Offer Letters · Vyomi Staff' };

/** Management only (Super Admin + Manager): checked on the server before anything renders. */
export default async function OfferLettersPage() {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) {
    // Signed in but not management → dashboard; not signed in → the layout sends them to login.
    const anySession = await getAdminSession();
    redirect(anySession ? '/admin' : '/admin/login?next=/admin/offer-letters');
  }
  return <OfferLettersClient />;
}
