/**
 * VR 360° walkthrough booking form: shared options, validation and mapping.
 * The public form lives at /public/vr-walkthrough.html (short URL: /vr) and is
 * opened from a QR code; it is not linked from the website.
 */

export const VR_FORM_PATH = '/vr';

export function vrFormUrl(): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.vyomifitness.in').replace(/\/+$/, '');
  return `${base}${VR_FORM_PATH}`;
}

export const VR_TIMES = ['10:00 AM – 1:00 PM', '2:00 PM – 6:00 PM'] as const;

export const DUPLICATE_VR_PHONE_MESSAGE =
  'This mobile number is already registered for the VR walkthrough. Our team will contact you soon.';

export const VR_STATUSES = ['NEW', 'CONTACTED', 'COMPLETED', 'NOT_INTERESTED'] as const;
export type VrStatus = (typeof VR_STATUSES)[number];

export interface VrLead {
  id: string;
  fullName: string;
  phone: string;
  preferredDate: string | null;
  preferredTime: string | null;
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
    preferredDate: row.preferred_date ?? null,
    preferredTime: row.preferred_time ?? null,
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

const pick = (v: unknown, allowed: readonly string[]) => {
  const s = clean(v);
  return allowed.includes(s) ? s : null;
};

export type VrValidation =
  | { ok: true; row: Record<string, unknown> }
  | { ok: false; field: string; message: string };

/** Validates a public VR 360° form submission (Name, Mobile Number, Date & Time Slot — all mandatory). */
export function validateVrSubmission(body: Record<string, unknown>): VrValidation {
  const fullName = clean(body.fullName, 80);
  if (fullName.length < 2 || !/[A-Za-zఀ-౿]/.test(fullName)) {
    return { ok: false, field: 'fullName', message: 'Please enter your name.' };
  }

  let phone = String(body.phone ?? '').replace(/\D/g, '');
  if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2);
  if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  if (!/^[6-9]\d{9}$/.test(phone)) {
    return { ok: false, field: 'phone', message: 'Enter a valid 10-digit mobile number.' };
  }

  const rawDate = clean(body.preferredDate, 10);
  if (!rawDate) {
    return { ok: false, field: 'preferredDate', message: 'Please select a date.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate))) {
    return { ok: false, field: 'preferredDate', message: 'Choose a valid date.' };
  }
  const now = new Date();
  const todayIst = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  if (rawDate < todayIst) {
    return { ok: false, field: 'preferredDate', message: 'Choose today or a future date.' };
  }

  const preferredTime = pick(body.preferredTime, VR_TIMES);
  if (!preferredTime) {
    return { ok: false, field: 'preferredTime', message: 'Please select a time slot.' };
  }

  return {
    ok: true,
    row: {
      full_name: fullName,
      phone,
      preferred_date: rawDate,
      preferred_time: preferredTime,
      consent: true,
      source: 'qr',
    },
  };
}
