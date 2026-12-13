import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { logActivity } from '@/lib/activity';
import { TABLE, mapOfferRow } from '@/lib/offerLetter';
import { deliverOffer } from '@/lib/offerLetterSend';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** Sends a failed offer again (retrying only unsent channels), with its original reference and date. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });

  const { id } = await params;
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Offer letter not found.' } }, { status: 404 });
  }
  const current = mapOfferRow(data);
  if (current.status === 'SENT') {
    return NextResponse.json({ error: { code: 'ALREADY_SENT', message: 'This offer was already sent.' } }, { status: 409 });
  }

  const offer = await deliverOffer(current);
  await logActivity({
    adminId: session.id,
    adminName: session.name,
    adminRole: session.role,
    action: offer.status === 'SENT' ? 'OFFER_LETTER_RESENT' : 'OFFER_LETTER_FAILED',
    entityType: 'offer_letter',
    entityId: offer.id,
    details: {
      offerRef: offer.offerRef,
      candidate: offer.candidateName,
      email: offer.email,
      phone: offer.phone,
      emailSent: Boolean(offer.emailSentAt),
      whatsappSent: Boolean(offer.whatsappSentAt),
      error: offer.error,
    },
  });
  return NextResponse.json({ offer }, { status: offer.status === 'SENT' ? 200 : 502 });
}
