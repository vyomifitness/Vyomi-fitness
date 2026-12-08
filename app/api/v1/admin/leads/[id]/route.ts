import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { LEAD_STATUSES, mapLead } from '@/lib/leads';

/** Updates the follow-up status and staff notes of a website-visit lead. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  }

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: { code: 'BAD_ID' } }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.status !== undefined) {
    if (!(LEAD_STATUSES as readonly string[]).includes(body.status)) {
      return NextResponse.json({ error: { code: 'INVALID', message: 'Unknown status.' } }, { status: 400 });
    }
    update.status = body.status;
  }
  if (body.staffNotes !== undefined) {
    update.staff_notes = String(body.staffNotes || '').trim().slice(0, 1000) || null;
  }

  const { data, error } = await supabaseAdmin.from('leads').update(update).eq('id', id).select('*').maybeSingle();
  if (error) {
    return NextResponse.json({ error: { code: 'DB_ERROR', message: error.message } }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
  }
  return NextResponse.json({ item: mapLead(data) });
}
