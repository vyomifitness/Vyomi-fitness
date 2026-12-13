import fs from 'fs';
import path from 'path';
import { site, addressLine } from '@/config/site';
import { supabaseAdmin } from './supabase';
import { normalizeWhatsAppPhone } from './whatsapp';

/**
 * Offer of Employment letters: form validation, filling the one-page template
 * in templates/offer-letter/, offer reference numbers and the offer_letters table.
 * The template's design and wording are final: this file only fills its {{placeholders}}.
 */

const TEMPLATE_PATH = path.join(process.cwd(), 'templates', 'offer-letter', 'offer-letter.html');
const LOGO_PATH = path.join(process.cwd(), 'public', 'img', 'vyomi-brand-logo.png');
/** Served copy of the same logo: keeps the live preview light. The PDF always embeds the data URL. */
export const LOGO_PUBLIC_URL = '/img/vyomi-brand-logo.png';

export type OfferStatus = 'SENT' | 'FAILED';

/** What staff type into the form. */
export interface OfferLetterInput {
  candidateName: string;
  email: string;
  phone: string;
  designation: string;
  department: string;
  /** Rupees per month. */
  monthlySalary: number;
  /** YYYY-MM-DD */
  dateOfJoining: string;
  workSchedule: string;
  probationPeriod: string;
  reportingTo: string;
  signatoryName: string;
}

export interface OfferLetterRecord extends OfferLetterInput {
  id: string;
  offerRef: string;
  /** YYYY-MM-DD, India time */
  offerDate: string;
  status: OfferStatus;
  error: string | null;
  messageId: string | null;
  emailSentAt: string | null;
  whatsappSentAt: string | null;
  whatsappMessageId: string | null;
  sendAttempts: number;
  sentAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const TEXT_LIMITS: Record<string, [string, number]> = {
  candidateName: ['Employee name', 120],
  designation: ['Designation', 80],
  department: ['Department', 80],
  workSchedule: ['Work schedule', 120],
  probationPeriod: ['Probation period', 60],
  reportingTo: ['Reporting to', 120],
  signatoryName: ['Signed-by name', 120],
};

const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

/**
 * Checks the form. `partial` (used by the live preview) skips "required" errors
 * so an empty field just shows as blank in the letter.
 */
export function parseOfferInput(
  body: Record<string, unknown>,
  { partial = false } = {}
): { ok: true; value: OfferLetterInput } | { ok: false; field: string; message: string } {
  const v: Record<string, string> = {};
  for (const [key, [label, max]] of Object.entries(TEXT_LIMITS)) {
    const s = clean(body[key]);
    if (!partial && s.length < (key === 'candidateName' ? 2 : 1)) {
      return { ok: false, field: key, message: `${label} is required.` };
    }
    if (s.length > max) return { ok: false, field: key, message: `${label} must be at most ${max} characters.` };
    v[key] = s;
  }

  const email = clean(body.email).toLowerCase();
  if (!partial && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, field: 'email', message: 'Enter a valid email address.' };
  }

  const phoneRaw = clean(body.phone);
  const phone = normalizeWhatsAppPhone(phoneRaw);
  if (!partial && !phone) {
    return { ok: false, field: 'phone', message: 'Enter a valid WhatsApp number (10-digit Indian mobile or with country code).' };
  }

  const salaryRaw = clean(body.monthlySalary).replace(/[,₹\s]/g, '');
  const monthlySalary = salaryRaw === '' ? 0 : Number(salaryRaw);
  if (!Number.isFinite(monthlySalary) || monthlySalary < 0 || monthlySalary > 10_000_000) {
    return { ok: false, field: 'monthlySalary', message: 'Enter the monthly salary in rupees.' };
  }
  if (!partial && monthlySalary <= 0) {
    return { ok: false, field: 'monthlySalary', message: 'Monthly salary is required.' };
  }

  const dateOfJoining = clean(body.dateOfJoining);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(dateOfJoining) && !Number.isNaN(Date.parse(`${dateOfJoining}T00:00:00Z`));
  if (!partial && !validDate) {
    return { ok: false, field: 'dateOfJoining', message: 'Pick the date of joining.' };
  }

  return {
    ok: true,
    value: {
      candidateName: v.candidateName,
      email,
      phone: phone || phoneRaw,
      designation: v.designation,
      department: v.department,
      monthlySalary: Math.round(monthlySalary * 100) / 100,
      dateOfJoining: validDate ? dateOfJoining : '',
      workSchedule: v.workSchedule,
      probationPeriod: v.probationPeriod,
      reportingTo: v.reportingTo,
      signatoryName: v.signatoryName,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Today in India as YYYY-MM-DD. */
export function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** YYYY-MM-DD → "08 Dec 2026". Empty for a missing/invalid date. */
export function formatLetterDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '';
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${m[3]} ${month} ${m[1]}` : '';
}

/** 25000 → "25,000" (Indian grouping). */
export function formatSalary(rupees: number): string {
  if (!rupees) return '';
  return rupees.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ------------------------------------------------------------------ */
/* Template                                                            */
/* ------------------------------------------------------------------ */

let templateCache: string | null = null;
let logoCache: string | null = null;

function loadTemplate(): string {
  if (templateCache === null || process.env.NODE_ENV !== 'production') {
    templateCache = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  }
  return templateCache;
}

export function logoDataUrl(): string {
  if (logoCache === null) {
    logoCache = `data:image/png;base64,${fs.readFileSync(LOGO_PATH).toString('base64')}`;
  }
  return logoCache;
}

/** Club details printed in the letter's top strip, from config/site.ts. */
export function clubDetails() {
  return {
    clubPhone: site.phone || '',
    clubEmail: site.email || '',
    clubWebsite: site.website || '',
    clubAddress: addressLine() || `${site.city}, ${site.region}`,
  };
}

/**
 * Fills every {{placeholder}} of the template. Values are HTML-escaped except
 * logoSrc and signatureBlock, which the template documents as raw.
 */
export function renderOfferLetterHtml(
  input: OfferLetterInput,
  meta: { offerRef: string; offerDate: string },
  { logoSrc = logoDataUrl(), signatureBlock = '' }: { logoSrc?: string; signatureBlock?: string } = {}
): string {
  const escaped: Record<string, string> = {
    offerDate: formatLetterDate(meta.offerDate),
    offerRef: meta.offerRef,
    candidateName: input.candidateName,
    designation: input.designation,
    department: input.department,
    monthlySalary: formatSalary(input.monthlySalary),
    dateOfJoining: formatLetterDate(input.dateOfJoining),
    workSchedule: input.workSchedule,
    probationPeriod: input.probationPeriod,
    reportingTo: input.reportingTo,
    signatoryName: input.signatoryName,
    ...clubDetails(),
  };
  const raw: Record<string, string> = { logoSrc, signatureBlock };

  const rendered = loadTemplate().replace(/\{\{(\w+)\}\}/g, (whole, key: string) => {
    if (key in raw) return raw[key];
    if (key in escaped) return escapeHtml(escaped[key]);
    throw new Error(`Unknown placeholder in offer letter template: ${whole}`);
  });

  if (rendered.includes('{{')) {
    throw new Error('Offer letter template contains unfilled "{{" placeholder(s).');
  }

  return rendered;
}

/** "Rahul Kumar" → "Offer-Letter_VFC-HR-2026-001_Rahul-Kumar.pdf" */
export function pdfFileName(offerRef: string, name: string): string {
  const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `Offer-Letter_${slug(offerRef)}${name ? `_${slug(name)}` : ''}.pdf`;
}

/** "Rahul Kumar" → "Offer Letter - Rahul Kumar.pdf" */
export function whatsAppOfferFileName(name: string): string {
  const safe = String(name || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `Offer Letter - ${safe || 'Candidate'}.pdf`;
}

/* ------------------------------------------------------------------ */
/* Offer references + database                                         */
/* ------------------------------------------------------------------ */

export const TABLE = 'offer_letters';

export function refPrefix(offerDate: string): string {
  return `VFC/HR/${offerDate.slice(0, 4)}/`;
}

/** Next free reference for the year of `offerDate`: VFC/HR/2026/001, 002, … */
export async function nextOfferRef(offerDate: string): Promise<string> {
  const prefix = refPrefix(offerDate);
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('offer_ref')
    .like('offer_ref', `${prefix}%`)
    .limit(10000);
  if (error) throw error;
  const max = (data || []).reduce((m, r: { offer_ref: string }) => {
    const n = Number(String(r.offer_ref).slice(prefix.length));
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

export function isMissingTable(err: { message?: string } | null | undefined): boolean {
  return Boolean(err?.message && /does not exist|schema cache/i.test(err.message));
}

type Row = Record<string, unknown>;

export function mapOfferRow(r: Row): OfferLetterRecord {
  return {
    id: String(r.id),
    offerRef: String(r.offer_ref),
    offerDate: String(r.offer_date),
    candidateName: String(r.candidate_name),
    email: String(r.email),
    phone: String(r.phone),
    designation: String(r.designation),
    department: String(r.department),
    monthlySalary: Number(r.monthly_salary),
    dateOfJoining: String(r.date_of_joining),
    workSchedule: String(r.work_schedule),
    probationPeriod: String(r.probation_period),
    reportingTo: String(r.reporting_to),
    signatoryName: String(r.signatory_name),
    status: r.status === 'SENT' ? 'SENT' : 'FAILED',
    error: (r.error as string) ?? null,
    messageId: (r.message_id as string) ?? null,
    emailSentAt: (r.email_sent_at as string) ?? null,
    whatsappSentAt: (r.whatsapp_sent_at as string) ?? null,
    whatsappMessageId: (r.whatsapp_message_id as string) ?? null,
    sendAttempts: Number(r.send_attempts) || 0,
    sentAt: (r.sent_at as string) ?? null,
    createdBy: (r.created_by as string) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function toOfferRow(input: OfferLetterInput) {
  return {
    candidate_name: input.candidateName,
    email: input.email,
    phone: input.phone,
    designation: input.designation,
    department: input.department,
    monthly_salary: input.monthlySalary,
    date_of_joining: input.dateOfJoining,
    work_schedule: input.workSchedule,
    probation_period: input.probationPeriod,
    reporting_to: input.reportingTo,
    signatory_name: input.signatoryName,
  };
}
