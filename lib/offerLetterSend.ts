import { supabaseAdmin } from './supabase';
import { sendOfferLetterEmail } from './email';
import { renderOfferLetterPdf } from './offerLetterPdf';
import {
  TABLE,
  formatLetterDate,
  mapOfferRow,
  pdfFileName,
  renderOfferLetterHtml,
  type OfferLetterRecord,
} from './offerLetter';

/**
 * Renders the PDF for a saved offer, emails it, and records the outcome
 * (SENT, or FAILED with the reason) on the row. Never throws.
 */
export async function deliverOffer(record: OfferLetterRecord): Promise<OfferLetterRecord> {
  let error: string | null = null;
  let messageId: string | null = null;

  try {
    const html = renderOfferLetterHtml(record, { offerRef: record.offerRef, offerDate: record.offerDate });
    const pdf = await renderOfferLetterPdf(html);
    const result = await sendOfferLetterEmail({
      toEmail: record.email,
      candidateName: record.candidateName,
      designation: record.designation,
      offerRef: record.offerRef,
      dateOfJoining: formatLetterDate(record.dateOfJoining),
      signatoryName: record.signatoryName,
      pdf,
      fileName: pdfFileName(record.offerRef, record.candidateName),
    });
    if (result.sent) messageId = result.messageId || null;
    else error = result.error || 'Could not send the offer email.';
  } catch (err) {
    console.error(`[OFFER] ${record.offerRef} PDF/email failed:`, err);
    error = err instanceof Error ? `Could not create the PDF: ${err.message}` : 'Could not create the PDF.';
  }

  const now = new Date().toISOString();
  const patch = error
    ? { status: 'FAILED', error: error.slice(0, 500), send_attempts: record.sendAttempts + 1, updated_at: now }
    : { status: 'SENT', error: null, message_id: messageId, sent_at: now, send_attempts: record.sendAttempts + 1, updated_at: now };

  const { data, error: dbErr } = await supabaseAdmin.from(TABLE).update(patch).eq('id', record.id).select('*').single();
  if (dbErr || !data) {
    console.error(`[OFFER] Could not save the send result for ${record.offerRef}:`, dbErr);
    return {
      ...record,
      status: error ? 'FAILED' : 'SENT',
      error,
      sendAttempts: record.sendAttempts + 1,
      sentAt: error ? record.sentAt : now,
      updatedAt: now,
    };
  }
  return mapOfferRow(data);
}
