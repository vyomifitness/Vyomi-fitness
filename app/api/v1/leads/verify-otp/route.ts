import { after, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { minimothEnabled, minimothVerifyOtp } from '@/lib/minimoth';
import { sendEnquiryAlert } from '@/lib/staffAlert';
import {
  checkOtpId,
  cleanName,
  cleanPagePath,
  LEAD_PROVIDER,
  LEAD_SOURCE,
  rateLimited,
  toE164India,
  validName,
  visitorOtpMessage,
} from '@/lib/leads';

/**
 * POST /api/v1/leads/verify-otp  { name, phone, otp, otpId, pagePath }
 * Checks the code with MiniMoth and, only when it is correct, saves the verified lead.
 * One row per phone number: a number that verifies again updates its existing row.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const name = cleanName(body.name);
  const phone = toE164India(body.phone);
  const otp = String(body.otp ?? '').trim();
  if (!validName(name)) return fail(400, 'INVALID_NAME', 'Please enter your name (2–120 characters).');
  if (!phone) return fail(400, 'INVALID_PHONE', 'Enter a valid 10-digit mobile number.');
  if (!/^\d{6}$/.test(otp)) return fail(400, 'INVALID_OTP_FORMAT', 'Enter the 6-digit code.', 'otp');

  const ref = checkOtpId(body.otpId, phone);
  if (!ref.ok) {
    return ref.reason === 'EXPIRED'
      ? fail(410, 'OTP_EXPIRED', 'This code has expired. Please send a new one.', 'otp')
      : fail(400, 'INVALID_REFERENCE', 'Please request a new code for this number.', 'otp');
  }

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(`verify:${phone}`, 6, 10 * 60 * 1000) || rateLimited(`verify-ip:${ip}`, 20, 10 * 60 * 1000)) {
    return fail(429, 'VERIFY_RATE_LIMITED', 'Too many wrong tries. Please send a new code.', 'otp');
  }

  if (!minimothEnabled()) {
    return fail(503, 'NOT_CONFIGURED', 'Verification is unavailable right now. Please try again later.');
  }

  const checked = await minimothVerifyOtp(phone.slice(3), otp);
  if (!checked.ok) {
    const status = checked.code === 'INVALID_OTP' ? 400 : checked.code === 'OTP_NOT_FOUND' ? 410 : checked.status >= 500 ? 502 : 400;
    return fail(status, checked.code, visitorOtpMessage(checked.code), 'otp');
  }

  // Verified: save (or refresh) the lead. Status and staff notes of an existing lead are kept.
  const now = new Date().toISOString();
  const pagePath = cleanPagePath(body.pagePath);
  const { error } = await supabaseAdmin.from('leads').upsert(
    {
      name,
      phone,
      verified: true,
      verification_provider: LEAD_PROVIDER,
      source: LEAD_SOURCE,
      page_path: pagePath,
      verified_at: now,
      updated_at: now,
    },
    { onConflict: 'phone' }
  );

  if (error) {
    console.error('[Leads] save failed:', error.message);
    return fail(500, 'SAVE_FAILED', 'Your number is verified, but we could not save your details. Please try again.');
  }

  // WhatsApp the team after the response is sent, so the visitor never waits on it.
  after(() =>
    sendEnquiryAlert({
      form: 'Website popup (SMS verified)',
      name,
      phone,
      extra: [['Page visited', pagePath]],
    })
  );

  return NextResponse.json({ ok: true });
}

function fail(status: number, code: string, message: string, field?: string) {
  return NextResponse.json({ error: { code, message, ...(field && { field }) } }, { status });
}
