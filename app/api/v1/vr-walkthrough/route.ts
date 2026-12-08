import { after, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { DUPLICATE_VR_PHONE_MESSAGE, validateVrSubmission } from '@/lib/vrLeads';
import { sendEnquiryAlert } from '@/lib/staffAlert';

/**
 * Public endpoint for the VR walkthrough interest form (opened from the QR code).
 * No sign-in: validated, rate limited per IP and protected by a honeypot field.
 */

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { code: 'BAD_REQUEST', message: 'Invalid form data.' } }, { status: 400 });
  }

  // Honeypot: real people never see or fill this field.
  if (String(body.website || '').trim()) {
    return NextResponse.json({ ok: true });
  }

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) {
    return NextResponse.json(
      { error: { code: 'TOO_MANY', message: 'Too many submissions. Please try again in a few minutes.' } },
      { status: 429 }
    );
  }

  const result = validateVrSubmission(body);
  if (!result.ok) {
    return NextResponse.json(
      { error: { code: 'INVALID', field: result.field, message: result.message } },
      { status: 400 }
    );
  }

  const row: Record<string, unknown> = {
    ...result.row,
    user_agent: (req.headers.get('user-agent') || '').slice(0, 300),
  };

  // One registration per mobile number: a number that is already on the list is refused.
  const { data: existing, error: findErr } = await supabaseAdmin
    .from('vr_walkthrough_leads')
    .select('id')
    .eq('phone', row.phone as string)
    .limit(1);

  if (findErr) {
    console.error('[VR walkthrough] lookup failed:', findErr.message);
    return NextResponse.json(
      { error: { code: 'SERVER_ERROR', message: 'Could not save your details right now. Please try again.' } },
      { status: 500 }
    );
  }
  if (existing && existing.length > 0) {
    return duplicatePhone();
  }

  const { error } = await supabaseAdmin.from('vr_walkthrough_leads').insert(row);

  if (error) {
    // 23505 = the database's unique rule on phone caught a simultaneous double submit
    if (error.code === '23505') return duplicatePhone();
    console.error('[VR walkthrough] save failed:', error.message);
    return NextResponse.json(
      { error: { code: 'SERVER_ERROR', message: 'Could not save your details right now. Please try again.' } },
      { status: 500 }
    );
  }

  // WhatsApp the team after the response is sent, so the visitor never waits on it.
  const r = result.row as Record<string, string | null>;
  after(() =>
    sendEnquiryAlert({
      form: 'VR Walkthrough form',
      name: r.full_name || '',
      phone: r.phone || '',
      date: r.preferred_date,
      slot: r.preferred_time,
      extra: [
        ['Interested plan', r.interested_plan],
        ['Age group', r.age_group],
        ['Gender', r.gender],
        ['Email', r.email],
        ['Heard from', r.heard_from],
        ['Message', r.message],
      ],
    })
  );

  return NextResponse.json({ ok: true });
}

function duplicatePhone() {
  return NextResponse.json(
    { error: { code: 'DUPLICATE_PHONE', field: 'phone', message: DUPLICATE_VR_PHONE_MESSAGE } },
    { status: 409 }
  );
}
