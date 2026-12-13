import { supabaseAdmin } from './supabase';
import { sendOfferLetterEmail } from './email';
import { renderOfferLetterPdf } from './offerLetterPdf';
import {
  normalizeWhatsAppPhone,
  sendWhatsAppOfferLetterTemplate,
  uploadWhatsAppMediaPdf,
} from './whatsapp';
import {
  TABLE,
  formatLetterDate,
  mapOfferRow,
  pdfFileName,
  renderOfferLetterHtml,
  whatsAppOfferFileName,
  type OfferLetterRecord,
} from './offerLetter';

/**
 * Renders the PDF for a saved offer, delivers it independently via Email and
 * WhatsApp (retrying only unsent channels on Resend), and persists per-channel
 * timestamps, message IDs, and overall status. Never throws.
 */
export async function deliverOffer(record: OfferLetterRecord): Promise<OfferLetterRecord> {
  const needEmail = !record.emailSentAt;
  const needWhatsApp = !record.whatsappSentAt;

  if (!needEmail && !needWhatsApp) {
    return record;
  }

  let pdf: Buffer | null = null;
  let pdfError: string | null = null;

  try {
    const html = renderOfferLetterHtml(record, { offerRef: record.offerRef, offerDate: record.offerDate });
    pdf = await renderOfferLetterPdf(html);
  } catch (err) {
    console.error(`[OFFER] ${record.offerRef} PDF generation failed:`, err);
    pdfError = err instanceof Error ? err.message : String(err);
  }

  let emailSentAt: string | null = null;
  let messageId: string | null = null;
  let emailError: string | null = null;

  let whatsappSentAt: string | null = null;
  let whatsappMessageId: string | null = null;
  let whatsappError: string | null = null;

  if (pdf) {
    const renderedPdf = pdf;
    const joiningDisplay = formatLetterDate(record.dateOfJoining);

    const sendEmailTask = async () => {
      if (!needEmail) return;
      try {
        const result = await sendOfferLetterEmail({
          toEmail: record.email,
          candidateName: record.candidateName,
          designation: record.designation,
          offerRef: record.offerRef,
          dateOfJoining: joiningDisplay,
          signatoryName: record.signatoryName,
          pdf: renderedPdf,
          fileName: pdfFileName(record.offerRef, record.candidateName),
        });
        if (result.sent) {
          emailSentAt = new Date().toISOString();
          messageId = result.messageId || null;
        } else {
          emailError = result.error || 'Could not send the offer email.';
        }
      } catch (err) {
        console.error(`[OFFER] ${record.offerRef} email failed:`, err);
        emailError = err instanceof Error ? err.message : String(err);
      }
    };

    const sendWhatsAppTask = async () => {
      if (!needWhatsApp) return;
      try {
        const to = normalizeWhatsAppPhone(record.phone);
        if (!to) {
          whatsappError = 'Invalid WhatsApp phone number.';
          return;
        }
        const waFileName = whatsAppOfferFileName(record.candidateName);
        const { mediaId } = await uploadWhatsAppMediaPdf(renderedPdf, waFileName);
        const result = await sendWhatsAppOfferLetterTemplate({
          to,
          mediaId,
          filename: waFileName,
          candidateName: record.candidateName,
          designation: record.designation,
          dateOfJoining: joiningDisplay,
        });
        whatsappSentAt = new Date().toISOString();
        whatsappMessageId = result.messageId;
      } catch (err) {
        console.error(`[OFFER] ${record.offerRef} WhatsApp failed:`, err);
        whatsappError = err instanceof Error ? err.message : String(err);
      }
    };

    await Promise.all([sendEmailTask(), sendWhatsAppTask()]);
  } else {
    if (needEmail) emailError = `Could not create the PDF: ${pdfError || 'Unknown error'}`;
    if (needWhatsApp) whatsappError = `Could not create the PDF: ${pdfError || 'Unknown error'}`;
  }

  const finalEmailSentAt = record.emailSentAt || emailSentAt;
  const finalMessageId = record.messageId || messageId;
  const finalWhatsappSentAt = record.whatsappSentAt || whatsappSentAt;
  const finalWhatsappMessageId = record.whatsappMessageId || whatsappMessageId;
  const bothSent = Boolean(finalEmailSentAt && finalWhatsappSentAt);

  const errorParts: string[] = [];
  if (!finalEmailSentAt) {
    errorParts.push(`Email failed: ${emailError || 'Unknown Gmail error'}`);
  }
  if (!finalWhatsappSentAt) {
    errorParts.push(`WhatsApp failed: ${whatsappError || 'Unknown Meta error'}`);
  }
  const combinedError = bothSent ? null : errorParts.join(' | ').slice(0, 1000);

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: bothSent ? 'SENT' : 'FAILED',
    error: combinedError,
    send_attempts: record.sendAttempts + 1,
    updated_at: now,
  };
  if (emailSentAt) {
    patch.email_sent_at = emailSentAt;
    patch.message_id = messageId;
  }
  if (whatsappSentAt) {
    patch.whatsapp_sent_at = whatsappSentAt;
    patch.whatsapp_message_id = whatsappMessageId;
  }
  if (bothSent) {
    patch.sent_at = now;
  }

  const { data, error: dbErr } = await supabaseAdmin.from(TABLE).update(patch).eq('id', record.id).select('*').single();
  if (dbErr || !data) {
    console.error(`[OFFER] Could not save the send result for ${record.offerRef}:`, dbErr);
    return {
      ...record,
      status: bothSent ? 'SENT' : 'FAILED',
      error: combinedError,
      messageId: finalMessageId,
      emailSentAt: finalEmailSentAt,
      whatsappSentAt: finalWhatsappSentAt,
      whatsappMessageId: finalWhatsappMessageId,
      sendAttempts: record.sendAttempts + 1,
      sentAt: bothSent ? now : record.sentAt,
      updatedAt: now,
    };
  }
  return mapOfferRow(data);
}
