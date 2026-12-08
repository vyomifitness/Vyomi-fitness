import { NextResponse } from 'next/server';
import { minimothEnabled, minimothSendOtp } from '@/lib/minimoth';
import {
  cleanName,
  cooldownLeft,
  maskPhone,
  rateLimited,
  RESEND_COOLDOWN_MS,
  signOtpId,
  toE164India,
  validName,
  visitorOtpMessage,
} from '@/lib/leads';

/**
 * POST /api/v1/leads/send-otp  { name, phone }
 * Validates the visitor's details and asks MiniMoth to text a 6-digit code.
 * Returns an opaque signed `otpId` and the masked phone; nothing is stored yet.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const name = cleanName(body.name);
  if (!validName(name)) {
    return fail(400, 'INVALID_NAME', 'Please enter your name (2–120 characters).', 'name');
  }
  const phone = toE164India(body.phone);
  if (!phone) {
    return fail(400, 'INVALID_PHONE', 'Enter a valid 10-digit mobile number.', 'phone');
  }

  // 30s between codes to the same number, and at most 5 sends per IP / 10 min.
  const wait = cooldownLeft(`send:${phone}`, RESEND_COOLDOWN_MS);
  if (wait > 0) {
    return NextResponse.json(
      { error: { code: 'COOLDOWN', message: `Please wait ${wait}s before requesting another code.`, retryAfter: wait } },
      { status: 429 }
    );
  }
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(`send-ip:${ip}`, 5, 10 * 60 * 1000)) {
    return fail(429, 'TOO_MANY', 'Too many attempts from this device. Please try again in a few minutes.');
  }

  if (!minimothEnabled()) {
    console.error('[Leads] MINIMOTH_API_KEY is not set; cannot send OTP.');
    return fail(503, 'NOT_CONFIGURED', 'Verification is unavailable right now. Please try again later.');
  }

  const sent = await minimothSendOtp(phone.slice(3));
  if (!sent.ok) {
    console.warn(`[Leads] MiniMoth send failed: ${sent.code} (${sent.status})`);
    const status = sent.code === 'INVALID_PHONE' ? 400 : sent.code === 'OTP_RATE_LIMITED' ? 429 : 502;
    return fail(status, sent.code, visitorOtpMessage(sent.code), sent.code === 'INVALID_PHONE' ? 'phone' : undefined);
  }

  rateLimited(`send:${phone}`, 1, RESEND_COOLDOWN_MS); // start the resend cooldown
  return NextResponse.json({
    otpId: signOtpId(phone),
    maskedPhone: maskPhone(phone),
    resendAfter: RESEND_COOLDOWN_MS / 1000,
  });
}

function fail(status: number, code: string, message: string, field?: string) {
  return NextResponse.json({ error: { code, message, ...(field && { field }) } }, { status });
}
