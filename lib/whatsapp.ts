import { db } from '@/lib/db';
import { supabaseAdmin } from '@/lib/supabase';
import { receiptNumberFor } from '@/lib/pdfReceipt';
import { generateOfficialPdfWithCard } from '@/lib/serverPdfReceipt';
import { renderMemberCardPng } from '@/lib/memberCardImage';
import { RECEIPT_LOGO_JPEG } from '@/lib/receiptLogo';

const DEFAULT_API_VERSION = 'v24.0';
const DEFAULT_TEMPLATE_NAME = 'vyomi_payment_receipt_pdf';
const DEFAULT_OFFER_TEMPLATE_NAME = 'vyomi_offer_letter';

/** In-process lock + cache to prevent duplicate sends during concurrent webhook & verify calls. */
const inflightReceipts = new Map<string, Promise<WhatsAppReceiptResult>>();
const completedReceipts = new Map<string, string>();

export interface WhatsAppPaymentReceiptParams {
  registrationId?: string | null;
  registrationRef: string;
  receiptId?: string | null;
  memberCode?: string | null;
  memberName: string;
  phone: string;
  email?: string | null;
  planName: string;
  durationDays?: number;
  planPriceInr?: number;
  amountInr: number;
  paymentMethod?: 'UPI' | 'CASH' | 'RAZORPAY' | 'POS' | 'BANK_TRANSFER' | string;
  paymentDate?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  utrNumber?: string | null;
  /** Optional pre-rendered PDF buffer to avoid regenerating twice. */
  pdfBuffer?: Buffer;
  /** Optional pre-rendered membership card PNG buffer to avoid re-rendering twice. */
  cardPngBuffer?: Buffer | null;
}

export interface WhatsAppReceiptResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: string | null;
  mediaId?: string | null;
  cardImageMessageId?: string | null;
  cardImageMediaId?: string | null;
  to?: string | null;
  error?: string;
}

/**
 * Normalizes Indian phone numbers to Meta WhatsApp Cloud API format (91XXXXXXXXXX).
 * Strips spaces, "+", hyphens, and leading zeros; prepends "91" for 10-digit numbers.
 */
export function normalizeWhatsAppPhone(rawPhone: string | null | undefined): string | null {
  const digits = String(rawPhone || '')
    .replace(/[^\d]/g, '')
    .replace(/^0+/, '');

  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

/**
 * Formats paid amount cleanly without currency symbols because `₹` is already in the template.
 */
export function formatWhatsAppAmount(amountInr: number | string): string {
  const cleaned = Number(String(amountInr ?? '0').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(cleaned) || cleaned < 0) return '0';
  return Number.isInteger(cleaned) ? String(cleaned) : String(Number(cleaned.toFixed(2)));
}

function getWhatsAppConfig() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || DEFAULT_API_VERSION;
  const templateName = process.env.WHATSAPP_RECEIPT_TEMPLATE?.trim() || DEFAULT_TEMPLATE_NAME;
  const cardTemplateName = process.env.WHATSAPP_CARD_TEMPLATE?.trim() || '';

  return {
    accessToken,
    phoneNumberId,
    apiVersion,
    templateName,
    cardTemplateName,
    configured: Boolean(accessToken && phoneNumberId),
  };
}

/**
 * Uploads a media buffer (PDF or PNG) to Meta Graph API and returns the media ID.
 */
async function uploadWhatsAppMedia(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<{ mediaId: string }> {
  const { accessToken, phoneNumberId, apiVersion, configured } = getWhatsAppConfig();
  if (!configured) {
    throw new Error('Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID');
  }

  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.id) {
    const errMsg = data?.error?.message || `Media upload failed (HTTP ${response.status})`;
    throw new Error(errMsg);
  }

  return { mediaId: String(data.id) };
}

/**
 * Uploads a PDF receipt buffer to Meta Graph API and returns the media ID.
 */
export async function uploadWhatsAppMediaPdf(
  pdfBuffer: Buffer,
  filename: string
): Promise<{ mediaId: string }> {
  return uploadWhatsAppMedia(pdfBuffer, 'application/pdf', filename);
}

/**
 * Uploads a PNG card image buffer to Meta Graph API and returns the media ID.
 */
export async function uploadWhatsAppMediaImage(
  pngBuffer: Buffer,
  filename: string
): Promise<{ mediaId: string }> {
  return uploadWhatsAppMedia(pngBuffer, 'image/png', filename);
}

/**
 * Sends the approved `vyomi_payment_receipt_pdf` WhatsApp template message with PDF header.
 */
export async function sendWhatsAppReceiptTemplate(params: {
  to: string;
  mediaId: string;
  filename: string;
  memberName: string;
  amount: string;
  planName: string;
  receiptOrMembershipId: string;
}): Promise<{ messageId: string }> {
  const { accessToken, phoneNumberId, apiVersion, templateName, configured } = getWhatsAppConfig();
  if (!configured) {
    throw new Error('Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID');
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: params.to,
    type: 'template',
    template: {
      name: templateName,
      language: { code: 'en' },
      components: [
        {
          type: 'header',
          parameters: [
            {
              type: 'document',
              document: {
                id: params.mediaId,
                filename: params.filename,
              },
            },
          ],
        },
        {
          type: 'body',
          parameters: [
            { type: 'text', text: params.memberName },
            { type: 'text', text: params.amount },
            { type: 'text', text: params.planName },
            { type: 'text', text: params.receiptOrMembershipId },
          ],
        },
      ],
    },
  };

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  const messageId = data?.messages?.[0]?.id;

  if (!response.ok || !messageId) {
    const errMsg = data?.error?.message || `Template send failed (HTTP ${response.status})`;
    throw new Error(errMsg);
  }

  return { messageId: String(messageId) };
}

/**
 * Meta template parameters cannot contain newlines, tabs, or 4+ consecutive spaces.
 */
function cleanTemplateText(value: string): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {4,}/g, '   ')
    .trim();
}

/**
 * Sends the `vyomi_offer_letter` WhatsApp template message with a PDF DOCUMENT header
 * and 3 body parameters: {{1}} employee name, {{2}} designation, {{3}} date of joining.
 */
export async function sendWhatsAppOfferLetterTemplate(params: {
  to: string;
  mediaId: string;
  filename: string;
  candidateName: string;
  designation: string;
  dateOfJoining: string;
}): Promise<{ messageId: string }> {
  const { accessToken, phoneNumberId, apiVersion, configured } = getWhatsAppConfig();
  if (!configured) {
    throw new Error('Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID');
  }
  const templateName = process.env.WHATSAPP_OFFER_TEMPLATE?.trim() || DEFAULT_OFFER_TEMPLATE_NAME;

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: params.to,
    type: 'template',
    template: {
      name: templateName,
      language: { code: 'en' },
      components: [
        {
          type: 'header',
          parameters: [
            {
              type: 'document',
              document: {
                id: params.mediaId,
                filename: params.filename,
              },
            },
          ],
        },
        {
          type: 'body',
          parameters: [
            { type: 'text', text: cleanTemplateText(params.candidateName) },
            { type: 'text', text: cleanTemplateText(params.designation) },
            { type: 'text', text: cleanTemplateText(params.dateOfJoining) },
          ],
        },
      ],
    },
  };

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  const messageId = data?.messages?.[0]?.id;

  if (!response.ok || !messageId) {
    const errMsg = data?.error?.message || `Template send failed (HTTP ${response.status})`;
    throw new Error(errMsg);
  }

  return { messageId: String(messageId) };
}

async function checkAlreadySentInStorage(
  registrationRef: string,
  registrationId?: string | null,
  receiptId?: string | null
): Promise<{ sent: boolean; messageId: string | null }> {
  if (completedReceipts.has(registrationRef)) {
    return { sent: true, messageId: completedReceipts.get(registrationRef) || null };
  }

  const localCheck = db.hasWhatsAppReceiptSent(registrationRef);
  if (localCheck.sent) {
    if (localCheck.messageId) completedReceipts.set(registrationRef, localCheck.messageId);
    return localCheck;
  }

  // Check Supabase payments table (gracefully ignores missing optional columns)
  if (registrationId) {
    try {
      const { data, error } = await supabaseAdmin
        .from('payments')
        .select('whatsapp_receipt_sent, whatsapp_message_id')
        .eq('registration_id', registrationId)
        .maybeSingle();

      if (!error && data && (data.whatsapp_receipt_sent || data.whatsapp_message_id)) {
        const msgId = data.whatsapp_message_id || null;
        if (msgId) completedReceipts.set(registrationRef, msgId);
        return { sent: true, messageId: msgId };
      }
    } catch {
      // Optional columns may not exist in older schemas; check receipts.payload fallback
    }
  }

  // Check Supabase receipts.payload JSONB fallback
  try {
    let q = supabaseAdmin.from('receipts').select('payload');
    q = receiptId ? q.eq('receipt_number', receiptId) : q.eq('registration_reference', registrationRef);
    const { data, error } = await q.maybeSingle();
    const p = (!error && data?.payload && typeof data.payload === 'object') ? (data.payload as Record<string, unknown>) : null;
    if (p && (p.whatsapp_receipt_sent === true || typeof p.whatsapp_message_id === 'string')) {
      const msgId = typeof p.whatsapp_message_id === 'string' ? p.whatsapp_message_id : null;
      if (msgId) completedReceipts.set(registrationRef, msgId);
      return { sent: true, messageId: msgId };
    }
  } catch {
    // Non-fatal
  }

  return { sent: false, messageId: null };
}

async function persistWhatsAppReceiptSent(params: {
  registrationRef: string;
  registrationId?: string | null;
  receiptId: string;
  email?: string | null;
  messageId: string;
  to: string;
}) {
  completedReceipts.set(params.registrationRef, params.messageId);
  db.markWhatsAppReceiptSent(params.registrationRef, params.messageId);

  if (params.registrationId) {
    try {
      await supabaseAdmin
        .from('payments')
        .update({
          whatsapp_receipt_sent: true,
          whatsapp_message_id: params.messageId,
          whatsapp_sent_at: new Date().toISOString(),
        })
        .eq('registration_id', params.registrationId);
    } catch {
      // Ignore if optional columns are not yet added on payments table
    }
  }

  try {
    const { data: existingReceipt } = await supabaseAdmin
      .from('receipts')
      .select('payload')
      .eq('receipt_number', params.receiptId)
      .maybeSingle();

    const prevPayload =
      existingReceipt?.payload && typeof existingReceipt.payload === 'object'
        ? (existingReceipt.payload as Record<string, unknown>)
        : {};

    await supabaseAdmin.from('receipts').upsert(
      {
        registration_reference: params.registrationRef,
        client_email: params.email || '',
        receipt_number: params.receiptId,
        payload: {
          ...prevPayload,
          whatsapp_receipt_sent: true,
          whatsapp_message_id: params.messageId,
          whatsapp_to: params.to,
          whatsapp_sent_at: new Date().toISOString(),
        },
      },
      { onConflict: 'receipt_number' }
    );
  } catch {
    // Non-fatal
  }
}

async function buildOfficialPdfAndCard(
  params: WhatsAppPaymentReceiptParams,
  receiptId: string
): Promise<{ pdfBuffer: Buffer; cardPng: Buffer | null }> {
  const today = new Date().toISOString().split('T')[0];
  const memberCode = params.memberCode || params.registrationRef;
  const startDate = params.startDate || today;
  const endDate =
    params.endDate ||
    new Date(Date.now() + (params.durationDays || 365) * 86400000).toISOString().split('T')[0];

  if (params.pdfBuffer && params.pdfBuffer.length > 0) {
    let cardPng = params.cardPngBuffer ?? null;
    if (!cardPng) {
      try {
        cardPng = await renderMemberCardPng({
          name: params.memberName || 'Valued Member',
          memberCode,
          endDate,
          packageName: params.planName || 'Vyomi Membership',
        });
      } catch {
        cardPng = null;
      }
    }
    return { pdfBuffer: params.pdfBuffer, cardPng };
  }

  const rawMethod = String(params.paymentMethod || 'UPI').toUpperCase();
  const normalizedMethod: 'UPI' | 'CASH' = rawMethod === 'CASH' ? 'CASH' : 'UPI';

  return generateOfficialPdfWithCard({
    logoDataUrl: RECEIPT_LOGO_JPEG,
    receiptNumber: receiptId,
    reference: params.registrationRef,
    memberCode,
    clientName: params.memberName || 'Valued Member',
    phone: params.phone,
    email: params.email || '',
    packageName: params.planName || 'Vyomi Membership',
    durationDays: params.durationDays || 365,
    timeSlot: '',
    startDate,
    endDate,
    amountInr: Number(params.amountInr || 0),
    planPriceInr: params.planPriceInr,
    paymentMethod: normalizedMethod,
    paymentStatus: 'PAID',
    utrNumber: params.utrNumber || undefined,
    paymentDate: params.paymentDate ? String(params.paymentDate).split('T')[0] : today,
  });
}

/**
 * Sends the Digital Membership Card PNG via WhatsApp using an optional image template
 * (`WHATSAPP_CARD_TEMPLATE`) or a direct image message inside an active 24h window.
 * Never throws so the main receipt delivery always remains unaffected.
 */
async function sendWhatsAppCardImageBestEffort(params: {
  to: string;
  cardPng: Buffer;
  filename: string;
  memberName: string;
  planName: string;
  memberCode: string;
}): Promise<{ mediaId: string; messageId: string } | null> {
  const { accessToken, phoneNumberId, apiVersion, cardTemplateName } = getWhatsAppConfig();
  try {
    const { mediaId } = await uploadWhatsAppMediaImage(params.cardPng, params.filename);

    const payload = cardTemplateName
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.to,
          type: 'template',
          template: {
            name: cardTemplateName,
            language: { code: 'en' },
            components: [
              {
                type: 'header',
                parameters: [{ type: 'image', image: { id: mediaId } }],
              },
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: params.memberName },
                  { type: 'text', text: params.planName },
                  { type: 'text', text: params.memberCode },
                ],
              },
            ],
          },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.to,
          type: 'image',
          image: {
            id: mediaId,
            caption: `Welcome to Vyomi Fitness Club, ${params.memberName}! Here is your official ${params.planName} Card (${params.memberCode}).`,
          },
        };

    const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    const messageId = data?.messages?.[0]?.id;
    if (!response.ok || !messageId) {
      const errMsg = data?.error?.message || `HTTP ${response.status}`;
      console.info(
        `[WhatsApp Card Pic] Standalone image not sent (${errMsg}); card image is included inside the PDF.`
      );
      return null;
    }

    return { mediaId, messageId: String(messageId) };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.info(`[WhatsApp Card Pic] Non-fatal image skip (${message}); card image is included inside the PDF.`);
    return null;
  }
}

/**
 * Idempotently generates the official PDF receipt, uploads it to Meta WhatsApp Cloud API,
 * and dispatches the `vyomi_payment_receipt_pdf` template message.
 * Never throws: any error is logged cleanly so payment confirmation never fails.
 */
export async function sendWhatsAppPaymentReceiptOnce(
  params: WhatsAppPaymentReceiptParams
): Promise<WhatsAppReceiptResult> {
  const lockKey = params.registrationRef;
  if (!lockKey) {
    return { sent: false, skipped: true, reason: 'MISSING_REFERENCE' };
  }

  const existingInFlight = inflightReceipts.get(lockKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const task = (async (): Promise<WhatsAppReceiptResult> => {
    try {
      const cfg = getWhatsAppConfig();
      if (!cfg.configured) {
        console.warn('[WhatsApp Receipt] Skipped: WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not configured.');
        return { sent: false, skipped: true, reason: 'NOT_CONFIGURED' };
      }

      const to = normalizeWhatsAppPhone(params.phone);
      if (!to) {
        console.warn(`[WhatsApp Receipt] Skipped for ${params.registrationRef}: invalid or missing phone number.`);
        return { sent: false, skipped: true, reason: 'INVALID_PHONE' };
      }

      const generatedReceiptId = params.receiptId || receiptNumberFor(params.registrationRef);
      const receiptOrMembershipId = generatedReceiptId || params.memberCode || params.registrationRef;

      const already = await checkAlreadySentInStorage(
        params.registrationRef,
        params.registrationId,
        generatedReceiptId
      );
      if (already.sent) {
        return {
          sent: false,
          skipped: true,
          reason: 'ALREADY_SENT',
          messageId: already.messageId,
          to,
        };
      }

      const safeFilenameId = receiptOrMembershipId.replace(/[^A-Za-z0-9_-]/g, '-');
      const filename = `Vyomi-Receipt-${safeFilenameId}.pdf`;
      const cleanAmount = formatWhatsAppAmount(params.amountInr);
      const memberName = (params.memberName || 'Valued Member').trim();
      const planName = (params.planName || 'Vyomi Membership').trim();

      const { pdfBuffer, cardPng } = await buildOfficialPdfAndCard(params, generatedReceiptId);
      const { mediaId } = await uploadWhatsAppMediaPdf(pdfBuffer, filename);
      const { messageId } = await sendWhatsAppReceiptTemplate({
        to,
        mediaId,
        filename,
        memberName,
        amount: cleanAmount,
        planName,
        receiptOrMembershipId,
      });

      await persistWhatsAppReceiptSent({
        registrationRef: params.registrationRef,
        registrationId: params.registrationId,
        receiptId: generatedReceiptId,
        email: params.email,
        messageId,
        to,
      });

      const cardResult = cardPng
        ? await sendWhatsAppCardImageBestEffort({
            to,
            cardPng,
            filename: `Vyomi-Card-${safeFilenameId}.png`,
            memberName,
            planName,
            memberCode: params.memberCode || params.registrationRef,
          })
        : null;

      console.info(
        `[WhatsApp Receipt] Delivered PDF receipt + card (${filename}) to ${to} | msgId=${messageId}`
      );
      return {
        sent: true,
        messageId,
        mediaId,
        cardImageMessageId: cardResult?.messageId || null,
        cardImageMediaId: cardResult?.mediaId || null,
        to,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[WhatsApp Receipt] Failed for ${params.registrationRef} (non-fatal):`, message);
      return { sent: false, error: message };
    } finally {
      inflightReceipts.delete(lockKey);
    }
  })();

  inflightReceipts.set(lockKey, task);
  return task;
}

/**
 * Sends a 6-digit verification OTP to the member's WhatsApp number via
 * `WHATSAPP_OTP_TEMPLATE` (if configured) or a direct message inside an active 24h session.
 */
export async function sendWhatsAppOtp(params: {
  phone: string;
  otp: string;
}): Promise<{ sent: boolean; usedTemplate: boolean; messageId?: string; error?: string }> {
  const { accessToken, phoneNumberId, apiVersion, configured } = getWhatsAppConfig();
  if (!configured) {
    return { sent: false, usedTemplate: false, error: 'WHATSAPP_NOT_CONFIGURED' };
  }

  const to = normalizeWhatsAppPhone(params.phone);
  if (!to) {
    return { sent: false, usedTemplate: false, error: 'INVALID_PHONE' };
  }

  const otpTemplateName = process.env.WHATSAPP_OTP_TEMPLATE?.trim() || '';
  const payload = otpTemplateName
    ? {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'template',
        template: {
          name: otpTemplateName,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: params.otp }],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: {
          body: `Your Vyomi Fitness Club verification code is *${params.otp}*. Valid for 5 minutes. Do not share this code.`,
        },
      };

  try {
    const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    const messageId = data?.messages?.[0]?.id;
    if (!response.ok || !messageId) {
      return {
        sent: false,
        usedTemplate: Boolean(otpTemplateName),
        error: data?.error?.message || `HTTP ${response.status}`,
      };
    }

    return { sent: true, usedTemplate: Boolean(otpTemplateName), messageId: String(messageId) };
  } catch (err: unknown) {
    return {
      sent: false,
      usedTemplate: Boolean(otpTemplateName),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
