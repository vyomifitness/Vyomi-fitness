/**
 * WhatsApp alerts to the Vyomi team when a visitor submits a form
 * (VR walkthrough QR form, website popup lead). Sent from the Vyomi Meta
 * WhatsApp Business number via the Cloud API. Server-only; never throws.
 *
 * Meta only delivers free-form text to a number that messaged the business in
 * the last 24 hours. For reliable delivery set WHATSAPP_ENQUIRY_TEMPLATE to an
 * approved Utility template with 7 body variables (see the PR / README notes):
 *   {{1}} form  {{2}} name  {{3}} phone  {{4}} date  {{5}} slot  {{6}} details  {{7}} submitted at
 */

const DEFAULT_ALERT_NUMBERS = '919948170333';
const DEFAULT_API_VERSION = 'v24.0';

export interface EnquiryAlert {
  /** e.g. "VR Walkthrough form" */
  form: string;
  name: string;
  /** 10-digit or +91 number */
  phone: string;
  /** YYYY-MM-DD, if the form asks for one */
  date?: string | null;
  /** Preferred slot / timing, if the form asks for one */
  slot?: string | null;
  /** Any other fields, shown as "Label: value" lines */
  extra?: Array<[label: string, value: string | null | undefined]>;
  submittedAt?: Date;
}

function alertNumbers(): string[] {
  return (process.env.WHATSAPP_ALERT_NUMBERS || DEFAULT_ALERT_NUMBERS)
    .split(',')
    .map((n) => n.replace(/\D/g, ''))
    .map((n) => (n.length === 10 ? `91${n}` : n))
    .filter((n) => /^\d{11,15}$/.test(n));
}

function prettyPhone(raw: string): string {
  const d = String(raw).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : raw;
}

function prettyDate(iso?: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 'Not given';
  return new Date(`${iso}T00:00:00+05:30`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function istNow(d: Date): string {
  return `${d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })} IST`;
}

/** Template parameters may not contain new lines, tabs or 4+ spaces. */
function param(v: string): string {
  return v.replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 900) || '—';
}

/** The plain-text version of the alert (used outside a template). */
export function enquiryMessage(a: EnquiryAlert): string {
  const extra = (a.extra || []).filter(([, v]) => v && String(v).trim());
  return [
    `*New enquiry: ${a.form}*`,
    '',
    `*Name:* ${a.name}`,
    `*Phone:* ${prettyPhone(a.phone)}`,
    `*Date:* ${prettyDate(a.date)}`,
    `*Slot timing:* ${a.slot || 'Not given'}`,
    ...extra.map(([label, v]) => `*${label}:* ${String(v).trim()}`),
    '',
    `Submitted: ${istNow(a.submittedAt || new Date())}`,
    'Also saved in the admin dashboard.',
  ].join('\n');
}

/** Sends the alert to every number in WHATSAPP_ALERT_NUMBERS. Logs and swallows failures. */
export async function sendEnquiryAlert(a: EnquiryAlert): Promise<void> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneNumberId) {
    console.warn('[Enquiry alert] Skipped: WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not set.');
    return;
  }
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || DEFAULT_API_VERSION;
  const template = process.env.WHATSAPP_ENQUIRY_TEMPLATE?.trim() || '';
  const lang = process.env.WHATSAPP_ENQUIRY_TEMPLATE_LANG?.trim() || 'en';
  const submitted = istNow(a.submittedAt || new Date());
  const details = (a.extra || [])
    .filter(([, v]) => v && String(v).trim())
    .map(([label, v]) => `${label}: ${String(v).trim()}`)
    .join(' · ');

  for (const to of alertNumbers()) {
    const payload = template
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'template',
          template: {
            name: template,
            language: { code: lang },
            components: [
              {
                type: 'body',
                parameters: [
                  a.form,
                  a.name,
                  prettyPhone(a.phone),
                  prettyDate(a.date),
                  a.slot || 'Not given',
                  details || 'None',
                  submitted,
                ].map((t) => ({ type: 'text', text: param(t) })),
              },
            ],
          },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'text',
          text: { preview_url: false, body: enquiryMessage(a) },
        };

    try {
      const res = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.messages?.[0]?.id) {
        const msg = data?.error?.message || `HTTP ${res.status}`;
        const hint =
          !template && (data?.error?.code === 131047 || /re-engagement|24 hours/i.test(msg))
            ? ' (outside the 24-hour window: set WHATSAPP_ENQUIRY_TEMPLATE to an approved template)'
            : '';
        console.warn(`[Enquiry alert] Not delivered to ${to.slice(0, 4)}…${to.slice(-3)}: ${msg}${hint}`);
      } else {
        console.info(`[Enquiry alert] Sent "${a.form}" alert to ${to.slice(0, 4)}…${to.slice(-3)}`);
      }
    } catch (err) {
      console.warn('[Enquiry alert] Request failed:', err instanceof Error ? err.message : String(err));
    }
  }
}
