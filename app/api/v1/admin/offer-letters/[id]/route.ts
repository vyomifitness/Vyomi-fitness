import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { logActivity } from '@/lib/activity';
import { TABLE } from '@/lib/offerLetter';

/**
 * Permanently deletes an offer letter record (managers and admins). Recorded in the activity log.
 * Letters already delivered by email or WhatsApp stay with the employee; only the admin record goes.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  }

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: { code: 'BAD_ID' } }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq('id', id)
    .select('offer_ref, candidate_name, email, phone, status')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: { code: 'DB_ERROR', message: error.message } }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Offer letter not found.' } }, { status: 404 });
  }

  await logActivity({
    adminId: session.id,
    adminName: session.name,
    adminRole: session.role,
    action: 'OFFER_LETTER_DELETED',
    entityType: 'offer_letter',
    entityId: id,
    details: {
      offerRef: data.offer_ref,
      candidate: data.candidate_name,
      email: data.email,
      phone: data.phone,
      status: data.status,
    },
  });

  return NextResponse.json({ success: true });
}
