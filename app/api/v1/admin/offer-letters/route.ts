import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { logActivity } from '@/lib/activity';
import {
  TABLE,
  isMissingTable,
  mapOfferRow,
  nextOfferRef,
  parseOfferInput,
  toOfferRow,
  todayIst,
} from '@/lib/offerLetter';
import { deliverOffer } from '@/lib/offerLetterSend';

export const runtime = 'nodejs';
export const maxDuration = 60;

const unauthorized = () => NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });

function dbError(err: { message?: string } | null) {
  const missing = isMissingTable(err);
  return NextResponse.json(
    {
      error: {
        code: missing ? 'TABLE_MISSING' : 'DB_ERROR',
        message: missing
          ? 'The offer_letters table is missing. Run supabase/offer-letters-migration.sql in Supabase → SQL Editor.'
          : 'Could not reach the database. Please try again.',
      },
    },
    { status: missing ? 503 : 500 }
  );
}

/** Saved offers (newest first) plus today's date and the next offer reference for the form. */
export async function GET(req: Request) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) return unauthorized();

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status');
  let query = supabaseAdmin.from(TABLE).select('*').order('created_at', { ascending: false }).limit(200);
  if (status === 'SENT' || status === 'FAILED') query = query.eq('status', status);

  const { data, error } = await query;
  if (error) return dbError(error);

  const offerDate = todayIst();
  let nextRef = '';
  try {
    nextRef = await nextOfferRef(offerDate);
  } catch {
    /* list still loads */
  }
  return NextResponse.json({ items: (data || []).map(mapOfferRow), offerDate, nextRef, signatoryDefault: session.name });
}

/** Saves a new offer with the next reference, then sends the PDF via email and WhatsApp. */
export async function POST(req: Request) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) return unauthorized();

  const body = await req.json().catch(() => ({}));
  const parsed = parseOfferInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: { code: 'VALIDATION', field: parsed.field, message: parsed.message } }, { status: 400 });
  }

  const offerDate = todayIst();
  let row: Record<string, unknown> | null = null;
  // Two people sending at the same moment could pick the same number: retry on the unique index.
  for (let attempt = 0; attempt < 4 && !row; attempt++) {
    let offerRef: string;
    try {
      offerRef = await nextOfferRef(offerDate);
    } catch (err) {
      return dbError(err as { message?: string });
    }
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .insert({
        ...toOfferRow(parsed.value),
        offer_ref: offerRef,
        offer_date: offerDate,
        status: 'FAILED',
        error: 'Not sent yet',
        created_by: session.name || session.email,
      })
      .select('*')
      .single();
    if (data) row = data;
    else if (error && (error as { code?: string }).code !== '23505') return dbError(error);
  }
  if (!row) return dbError({ message: 'Could not reserve an offer reference.' });

  const offer = await deliverOffer(mapOfferRow(row));
  await logActivity({
    adminId: session.id,
    adminName: session.name,
    adminRole: session.role,
    action: offer.status === 'SENT' ? 'OFFER_LETTER_SENT' : 'OFFER_LETTER_FAILED',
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

  return NextResponse.json({ offer }, { status: offer.status === 'SENT' ? 201 : 502 });
}
