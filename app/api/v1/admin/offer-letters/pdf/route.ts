import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { nextOfferRef, parseOfferInput, pdfFileName, renderOfferLetterHtml, todayIst } from '@/lib/offerLetter';
import { renderOfferLetterPdf } from '@/lib/offerLetterPdf';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Download PDF from the form, before sending. Nothing is saved: the letter carries
 * the next free reference, which the offer will get if it is sent next.
 */
export async function POST(req: Request) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const parsed = parseOfferInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: { code: 'VALIDATION', field: parsed.field, message: parsed.message } }, { status: 400 });
  }

  const offerDate = todayIst();
  const offerRef = await nextOfferRef(offerDate).catch(() => `VFC/HR/${offerDate.slice(0, 4)}/DRAFT`);
  try {
    const pdf = await renderOfferLetterPdf(renderOfferLetterHtml(parsed.value, { offerRef, offerDate }));
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${pdfFileName(offerRef, parsed.value.candidateName)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[OFFER] Draft PDF failed:', err);
    return NextResponse.json({ error: { code: 'PDF_FAILED', message: 'Could not create the PDF. Please try again.' } }, { status: 500 });
  }
}
