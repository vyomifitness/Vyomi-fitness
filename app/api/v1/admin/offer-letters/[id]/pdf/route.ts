import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { TABLE, mapOfferRow, pdfFileName, renderOfferLetterHtml } from '@/lib/offerLetter';
import { renderOfferLetterPdf } from '@/lib/offerLetterPdf';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** The PDF of a saved offer, exactly as it was (or will be) emailed. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });

  const { id } = await params;
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Offer letter not found.' } }, { status: 404 });
  }
  const offer = mapOfferRow(data);
  try {
    const pdf = await renderOfferLetterPdf(renderOfferLetterHtml(offer, { offerRef: offer.offerRef, offerDate: offer.offerDate }));
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${pdfFileName(offer.offerRef, offer.candidateName)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error(`[OFFER] PDF for ${offer.offerRef} failed:`, err);
    return NextResponse.json({ error: { code: 'PDF_FAILED', message: 'Could not create the PDF. Please try again.' } }, { status: 500 });
  }
}
