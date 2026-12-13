import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { LOGO_PUBLIC_URL, parseOfferInput, renderOfferLetterHtml, todayIst } from '@/lib/offerLetter';

export const runtime = 'nodejs';

/** Live preview: the filled letter as HTML. Empty fields stay blank instead of failing. */
export async function POST(req: Request) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const parsed = parseOfferInput(body, { partial: true });
  if (!parsed.ok) {
    return NextResponse.json({ error: { code: 'VALIDATION', field: parsed.field, message: parsed.message } }, { status: 400 });
  }
  const offerRef = typeof body.offerRef === 'string' ? body.offerRef.slice(0, 40) : '';
  const offerDate = typeof body.offerDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.offerDate) ? body.offerDate : todayIst();

  try {
    const html = renderOfferLetterHtml(parsed.value, { offerRef, offerDate }, { logoSrc: LOGO_PUBLIC_URL });
    return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not render preview.';
    return NextResponse.json({ error: { code: 'TEMPLATE_ERROR', message } }, { status: 400 });
  }
}
