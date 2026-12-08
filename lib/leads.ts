import crypto from 'crypto';

/**
 * Website-visit leads (15-second popup on the public site, verified by MiniMoth SMS OTP).
 * Server-only helpers: validation, the signed `otpId` reference and row mapping.
 */

export const LEAD_SOURCE = 'website_visit_popup';
export const LEAD_PROVIDER = 'minimoth_sms';
export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'CONVERTED'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** How long a sent code stays usable (MiniMoth codes expire after 10 minutes). */
export const OTP_TTL_MS = 10 * 60 * 1000;
/** Minimum gap between two codes to the same number. */
export const RESEND_COOLDOWN_MS = 30 * 1000;

export interface Lead {
  id: string;
  name: string;
  phone: string;
  verified: boolean;
  verificationProvider: string | null;
  source: string;
  pagePath: string | null;
  status: LeadStatus;
  staffNotes: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapLead(row: any): Lead {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    verified: !!row.verified,
    verificationProvider: row.verification_provider ?? null,
    source: row.source,
    pagePath: row.page_path ?? null,
    status: (LEAD_STATUSES as readonly string[]).includes(row.status) ? row.status : 'NEW',
    staffNotes: row.staff_notes ?? null,
    verifiedAt: row.verified_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Trims and collapses whitespace; strips control characters and angle brackets. */
export function cleanName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validName(name: string): boolean {
  return name.length >= 2 && name.length <= 120 && /[A-Za-zఀ-౿]/.test(name);
}

/** Normalises an Indian mobile to E.164 (+91XXXXXXXXXX), or null if it isn't one. */
export function toE164India(raw: unknown): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

/** "+91 98XXX XX210" — for showing which number a code went to. */
export function maskPhone(e164: string): string {
  const d = e164.slice(3);
  return `+91 ${d.slice(0, 2)}XXX XX${d.slice(7)}`;
}

/** Same-site path only, so a stored `page_path` can never carry a foreign URL. */
export function cleanPagePath(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s.startsWith('/') || s.startsWith('//')) return '/';
  return s.split(/[?#]/)[0].replace(/[^\w\-./~%]/g, '').slice(0, 200) || '/';
}

/* ---------------- Signed otpId ----------------
   The OTP itself lives at MiniMoth. The otpId we hand the browser is an opaque,
   HMAC-signed reference binding the phone number and an expiry, so verify-otp can
   check the code was requested through send-otp for this exact number. */

function secret(): string {
  const s = process.env.LEADS_OTP_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!s) throw new Error('No server secret available for signing OTP references.');
  return crypto.createHash('sha256').update(`vyomi-leads-otp:${s}`).digest('hex');
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');

export function signOtpId(phone: string): string {
  const payload = b64(JSON.stringify({ p: phone, e: Date.now() + OTP_TTL_MS, n: crypto.randomBytes(6).toString('hex') }));
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export type OtpIdCheck = { ok: true } | { ok: false; reason: 'INVALID' | 'EXPIRED' | 'MISMATCH' };

export function checkOtpId(otpId: unknown, phone: string): OtpIdCheck {
  const [payload, sig] = String(otpId ?? '').split('.');
  if (!payload || !sig) return { ok: false, reason: 'INVALID' };
  const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'INVALID' };
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { p: string; e: number };
    if (data.p !== phone) return { ok: false, reason: 'MISMATCH' };
    if (Date.now() > data.e) return { ok: false, reason: 'EXPIRED' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'INVALID' };
  }
}

/* ---------------- Small in-memory rate limiter ----------------
   Per server instance; MiniMoth also rate-limits per number on its side. */

const buckets = new Map<string, number[]>();

/** True when `key` has already been used `max` times within `windowMs`; otherwise records this use. */
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 10000) buckets.clear();
  return false;
}

/** Seconds left before `key` may be used again (0 when free). Does not record a use. */
export function cooldownLeft(key: string, windowMs: number): number {
  const last = (buckets.get(key) || []).at(-1);
  if (!last) return 0;
  return Math.max(0, Math.ceil((last + windowMs - Date.now()) / 1000));
}

/** Visitor-facing text for MiniMoth error codes (no staff/admin wording, no internals). */
export function visitorOtpMessage(code: string): string {
  switch (code) {
    case 'INVALID_PHONE':
      return 'Enter a valid 10-digit mobile number.';
    case 'OTP_RATE_LIMITED':
      return 'Too many codes were sent to this number. Please try again in 10 minutes.';
    case 'OTP_NOT_FOUND':
      return 'This code has expired. Please send a new one.';
    case 'INVALID_OTP':
      return 'That code is not right. Please check it and try again.';
    case 'VERIFY_RATE_LIMITED':
      return 'Too many wrong tries. Please send a new code.';
    case 'SMS_FAILED':
      return 'We could not deliver the SMS. Please try again in a minute.';
    default:
      return 'We could not send the code right now. Please try again a little later.';
  }
}
