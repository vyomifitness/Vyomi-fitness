/**
 * VR walkthrough interest form: shared options, validation and mapping.
 * The public form lives at /public/vr-walkthrough.html (short URL: /vr) and is
 * opened from a QR code; it is not linked from the website.
 */

export const VR_FORM_PATH = '/vr';

export function vrFormUrl(): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.vyomifitness.in').replace(/\/+$/, '');
  return `${base}${VR_FORM_PATH}`;
}

export const VR_AGE_GROUPS = ['Under 18', '18–25', '26–35', '36–45', '46–60', '60+'] as const;
export const VR_GENDERS = ['Male', 'Female', 'Prefer not to say'] as const;
export const VR_TIMES = ['Morning (6–11 AM)', 'Afternoon (11 AM–4 PM)', 'Evening (4–9 PM)'] as const;
export const VR_SOURCES = ['Instagram', 'Friend / family', 'Walked past the club', 'Google', 'Event / stall', 'Other'] as const;

export const DUPLICATE_VR_PHONE_MESSAGE =
  'This mobile number is already registered for the VR walkthrough. Our team will contact you soon.';

export const VR_STATUSES = ['NEW', 'CONTACTED', 'COMPLETED', 'NOT_INTERESTED'] as const;
export type VrStatus = (typeof VR_STATUSES)[number];

export interface VrLead {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  ageGroup: string | null;
  gender: string | null;
  preferredDate: string | null;
  preferredTime: string | null;
  heardFrom: string | null;
  message: string | null;
  status: VrStatus;
  staffNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapVrLead(row: any): VrLead {
  return {
    id: row.id,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email ?? null,
    ageGroup: row.age_group ?? null,
    gender: row.gender ?? null,
    preferredDate: row.preferred_date ?? null,
    preferredTime: row.preferred_time ?? null,
    heardFrom: row.heard_from ?? null,
    message: row.message ?? null,
    status: (VR_STATUSES as readonly string[]).includes(row.status) ? row.status : 'NEW',
    staffNotes: row.staff_notes ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const clean = (v: unknown, max = 120) =>
  String(v ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** Keeps a value only if it is one of the allowed options. */
const pick = (v: unknown, allowed: readonly string[]) => {
  const s = clean(v);
  return allowed.includes(s) ? s : null;
};

export type VrValidation =
  | { ok: true; row: Record<string, unknown> }
  | { ok: false; field: string; message: string };

/** Validates a public form submission and returns the row to insert. */
export function validateVrSubmission(body: Record<string, unknown>): VrValidation {
  const fullName = clean(body.fullName, 80);
  if (fullName.length < 2 || !/[A-Za-zఀ-౿]/.test(fullName)) {
    return { ok: false, field: 'fullName', message: 'Please enter your full name.' };
  }

  let phone = String(body.phone ?? '').replace(/\D/g, '');
  if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2);
  if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  if (!/^[6-9]\d{9}$/.test(phone)) {
    return { ok: false, field: 'phone', message: 'Enter a valid 10-digit mobile number.' };
  }

  const email = clean(body.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, field: 'email', message: 'Enter a valid email address, or leave it empty.' };
  }

  let preferredDate: string | null = null;
  const rawDate = clean(body.preferredDate, 10);
  if (rawDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate))) {
      return { ok: false, field: 'preferredDate', message: 'Choose a valid date.' };
    }
    const today = new Date().toISOString().slice(0, 10);
    if (rawDate < today) {
      return { ok: false, field: 'preferredDate', message: 'Choose today or a future date.' };
    }
    preferredDate = rawDate;
  }

  if (body.consent !== true && body.consent !== 'true' && body.consent !== 'on') {
    return { ok: false, field: 'consent', message: 'Please tick the box so our team can contact you.' };
  }

  return {
    ok: true,
    row: {
      full_name: fullName,
      phone,
      email: email || null,
      age_group: pick(body.ageGroup, VR_AGE_GROUPS),
      gender: pick(body.gender, VR_GENDERS),
      preferred_date: preferredDate,
      preferred_time: pick(body.preferredTime, VR_TIMES),
      heard_from: pick(body.heardFrom, VR_SOURCES),
      message: clean(body.message, 500) || null,
      consent: true,
      source: 'qr',
    },
  };
}
