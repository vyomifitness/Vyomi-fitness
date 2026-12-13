'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader, Toast } from '@/components/admin/ui';

type OfferStatus = 'SENT' | 'FAILED';

interface Offer {
  id: string;
  offerRef: string;
  offerDate: string;
  candidateName: string;
  email: string;
  phone: string;
  designation: string;
  department: string;
  monthlySalary: number;
  dateOfJoining: string;
  status: OfferStatus;
  error: string | null;
  emailSentAt: string | null;
  whatsappSentAt: string | null;
  whatsappMessageId: string | null;
  sendAttempts: number;
  sentAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

interface FormState {
  candidateName: string;
  email: string;
  phone: string;
  designation: string;
  department: string;
  monthlySalary: string;
  dateOfJoining: string;
  workSchedule: string;
  probationPeriod: string;
  reportingTo: string;
  signatoryName: string;
}

const EMPTY: FormState = {
  candidateName: '',
  email: '',
  phone: '',
  designation: '',
  department: '',
  monthlySalary: '',
  dateOfJoining: '',
  workSchedule: '',
  probationPeriod: '',
  reportingTo: '',
  signatoryName: '',
};

const SIGNATORY_KEY = 'vyomi_offer_signatory';

type Field = {
  key: keyof FormState;
  label: string;
  type?: string;
  placeholder?: string;
  wide?: boolean;
  inputMode?: 'numeric' | 'tel' | 'email';
  list?: string;
  prefix?: string;
};

const GROUPS: Array<{ title: string; hint: string; fields: Field[] }> = [
  {
    title: 'Employee',
    hint: 'Who the letter is for, and where it is sent',
    fields: [
      { key: 'candidateName', label: 'Full name', placeholder: 'As on ID proof', wide: true },
      { key: 'email', label: 'Email', type: 'email', placeholder: 'name@gmail.com', inputMode: 'email' },
      { key: 'phone', label: 'WhatsApp number', type: 'tel', placeholder: '98765 43210', inputMode: 'tel', prefix: '+91' },
    ],
  },
  {
    title: 'Role & pay',
    hint: 'Printed in the Employment Details table',
    fields: [
      { key: 'designation', label: 'Designation', placeholder: 'Personal Trainer', list: 'offer-designations' },
      { key: 'department', label: 'Department', placeholder: 'Training', list: 'offer-departments' },
      { key: 'monthlySalary', label: 'Monthly salary', placeholder: '25000', inputMode: 'numeric', prefix: '₹' },
      { key: 'dateOfJoining', label: 'Date of joining', type: 'date' },
    ],
  },
  {
    title: 'Terms & sign-off',
    hint: 'Schedule, probation and who signs for the club',
    fields: [
      { key: 'workSchedule', label: 'Work schedule', placeholder: '6 days a week, 6:00 AM – 2:00 PM', wide: true },
      { key: 'probationPeriod', label: 'Probation period', placeholder: '3 months', list: 'offer-probation' },
      { key: 'reportingTo', label: 'Reporting to', placeholder: 'Fitness Manager' },
      { key: 'signatoryName', label: 'Signed by', placeholder: 'Authorised signatory', wide: true },
    ],
  },
];

const inputBase =
  'h-11 w-full rounded-xl bg-[#F8FAFE] ring-1 ring-[#E3E8F2] text-sm text-[#0F172A] placeholder-[#A0ABBE] transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/35';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function letterDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '—';
}

function istDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

/** Matches lib/whatsapp.ts normalization (10 digits → 91XXXXXXXXXX). */
function normalizeWhatsAppClient(raw: string): string | null {
  const digits = String(raw || '')
    .replace(/[^\d]/g, '')
    .replace(/^0+/, '');
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

function prettyPhone(raw: string): string {
  const d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  return raw;
}

/** Saves a PDF response as a file. Returns an error message, or null. */
async function savePdf(res: Response, fallbackName: string): Promise<string | null> {
  if (res.status === 401) {
    window.location.replace('/admin/login?next=/admin/offer-letters');
    return 'Your session has ended.';
  }
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    return d?.error?.message || 'Could not create the PDF.';
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return null;
}

/* ------------------------------------------------------------------ */
/* Small UI pieces                                                     */
/* ------------------------------------------------------------------ */

function Icon({ d, className = 'w-4 h-4' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  doc: 'M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6M8 13h8M8 17h5',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  check: 'M20 6L9 17l-5-5',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  download: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3',
  retry: 'M1 4v6h6M23 20v-6h-6M20.5 9A9 9 0 005.6 5.6L1 10m22 4l-4.6 4.4A9 9 0 013.5 15',
  trash: 'M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0l-1 14a2 2 0 01-2 2H7a2 2 0 01-2-2L4 6M10 11v6M14 11v6',
  plus: 'M12 5v14M5 12h14',
  mail: 'M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zM22 6l-10 7L2 6',
  chat: 'M21 11.5a8.4 8.4 0 01-9 8.4 8.9 8.9 0 01-4-.9L3 20l1.1-4.1A8.4 8.4 0 1121 11.5z',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z',
};

function Channel({ ok, label, icon, when }: { ok: boolean; label: string; icon: string; when: string | null }) {
  return (
    <span
      title={ok ? `${label} sent · ${istDateTime(when)}` : `${label} not sent`}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${
        ok ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/80' : 'bg-rose-50 text-rose-700 ring-rose-200/80'
      }`}
    >
      <Icon d={icon} className="w-3.5 h-3.5" />
      {label}
      <Icon d={ok ? ICONS.check : 'M18 6L6 18M6 6l12 12'} className="w-3 h-3" />
    </span>
  );
}

function Stat({ label, value, tone = 'ink' }: { label: string; value: string | number; tone?: 'ink' | 'ok' | 'bad' | 'blue' }) {
  const color = { ink: 'text-[#0F172A]', ok: 'text-emerald-700', bad: 'text-rose-700', blue: 'text-[#1E3A8A]' }[tone];
  return (
    <div className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#64748B]">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Live preview: the real filled template, scaled to fit the column.   */
/* ------------------------------------------------------------------ */

// The template draws a 210mm page with 12mm margins on a grey backdrop.
const DOC_W = 794 + 32;
const DOC_H = 1123 + 92;

function LetterPreview({ html, busy }: { html: string; busy: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1, entry.contentRect.width / DOC_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="rounded-3xl bg-gradient-to-b from-[#EEF2FA] to-[#E4E9F3] ring-1 ring-[#E3E8F2] p-3 sm:p-4">
      <div className="flex items-center justify-between px-1 pb-3">
        <div className="flex items-center gap-2">
          <span className="flex gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#F87171]/80" />
            <i className="w-2.5 h-2.5 rounded-full bg-[#FBBF24]/80" />
            <i className="w-2.5 h-2.5 rounded-full bg-[#34D399]/80" />
          </span>
          <span className="text-xs font-medium text-[#475569]">Live preview · A4, one page</span>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
            busy ? 'bg-white text-[#475569]' : 'bg-white/70 text-emerald-700'
          }`}
        >
          <i className={`w-1.5 h-1.5 rounded-full ${busy ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500'}`} />
          {busy ? 'Updating…' : 'Up to date'}
        </span>
      </div>
      <div ref={boxRef} className="relative w-full overflow-hidden rounded-2xl" style={{ height: DOC_H * scale }}>
        {html ? (
          <iframe
            title="Offer letter preview"
            srcDoc={html}
            sandbox="allow-same-origin"
            className="absolute top-0 left-0 border-0 origin-top-left"
            style={{ width: DOC_W, height: DOC_H, transform: `scale(${scale})` }}
          />
        ) : (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-[#64748B]">Loading preview…</p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function OfferLettersClient() {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  // Today in India; the server's value replaces it once the list loads.
  const [offerDate, setOfferDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  );
  const [nextRef, setNextRef] = useState('');
  const [items, setItems] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [rowBusy, setRowBusy] = useState<{ id: string; action: 'pdf' | 'resend' | 'delete' } | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const composerRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(SIGNATORY_KEY);
    if (saved) setForm((f) => ({ ...f, signatoryName: saved }));
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await fetch('/api/v1/admin/offer-letters', { cache: 'no-store' });
      if (res.status === 401) {
        window.location.replace('/admin/login?next=/admin/offer-letters');
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data?.error?.message || 'Could not load the offer letters.');
        return;
      }
      setLoadError('');
      setItems(data.items || []);
      if (data.offerDate) setOfferDate(data.offerDate);
      setNextRef(data.nextRef || '');
    } catch {
      setLoadError('Could not load the offer letters. Check the connection.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Live preview, debounced; the server fills the real template.
  useEffect(() => {
    const ctrl = new AbortController();
    setPreviewBusy(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/v1/admin/offer-letters/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...form, offerRef: nextRef, offerDate }),
          signal: ctrl.signal,
        });
        if (res.ok) setPreviewHtml(await res.text());
      } catch {
        /* aborted or offline: keep the last preview */
      } finally {
        if (!ctrl.signal.aborted) setPreviewBusy(false);
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [form, nextRef, offerDate]);

  const stats = useMemo(() => {
    const sent = items.filter((o) => o.status === 'SENT').length;
    const monthKey = offerDate.slice(0, 7);
    const thisMonth = items.filter((o) => (o.offerDate || o.createdAt || '').slice(0, 7) === monthKey).length;
    return { total: items.length, sent, failed: items.length - sent, thisMonth };
  }, [items, offerDate]);

  const set = (key: keyof FormState, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (fieldError?.field === key) setFieldError(null);
  };

  const showError = (data: { error?: { field?: string; message?: string } }, fallback: string) => {
    const message = data?.error?.message || fallback;
    if (data?.error?.field) setFieldError({ field: data.error.field, message });
    setToast({ msg: message, tone: 'error' });
  };

  const startNew = () => {
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => nameRef.current?.focus({ preventScroll: true }), 450);
  };

  const downloadDraft = async () => {
    setDownloading(true);
    try {
      const res = await fetch('/api/v1/admin/offer-letters/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.status === 400) return showError(await res.json().catch(() => ({})), 'Please check the form.');
      const err = await savePdf(res, 'Offer-Letter.pdf');
      if (err) setToast({ msg: err, tone: 'error' });
    } catch {
      setToast({ msg: 'Could not create the PDF. Check the connection.', tone: 'error' });
    } finally {
      setDownloading(false);
    }
  };

  const send = async () => {
    const waNumber = normalizeWhatsAppClient(form.phone) || form.phone.trim() || 'the number';
    if (!window.confirm(`Send the offer letter to ${form.email.trim() || 'the employee'} and WhatsApp ${prettyPhone(waNumber)}?`)) return;
    setSending(true);
    try {
      const res = await fetch('/api/v1/admin/offer-letters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.status === 401) {
        window.location.replace('/admin/login?next=/admin/offer-letters');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 400) return showError(data, 'Please check the form.');
      const offer: Offer | undefined = data?.offer;
      if (!offer) return showError(data, 'Could not save the offer letter.');

      window.localStorage.setItem(SIGNATORY_KEY, form.signatoryName);
      setForm({ ...EMPTY, signatoryName: form.signatoryName });
      setFieldError(null);
      setToast(
        offer.status === 'SENT'
          ? { msg: `Offer ${offer.offerRef} sent to ${offer.email} and WhatsApp ${prettyPhone(offer.phone)}.`, tone: 'ok' }
          : { msg: `Offer ${offer.offerRef} saved, but not fully sent (${offer.error}). Use Resend at the top.`, tone: 'error' }
      );
      load(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setToast({ msg: 'Could not send. Check the connection, then look at the sent offers before trying again.', tone: 'error' });
      load(true);
    } finally {
      setSending(false);
    }
  };

  const resend = async (o: Offer) => {
    setRowBusy({ id: o.id, action: 'resend' });
    try {
      const res = await fetch(`/api/v1/admin/offer-letters/${o.id}/resend`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      const offer: Offer | undefined = data?.offer;
      if (offer?.status === 'SENT') {
        setToast({ msg: `Offer ${offer.offerRef} sent to ${offer.email} and WhatsApp ${prettyPhone(offer.phone)}.`, tone: 'ok' });
      } else {
        setToast({ msg: offer?.error || data?.error?.message || 'Could not resend the offer.', tone: 'error' });
      }
      load(true);
    } catch {
      setToast({ msg: 'Could not resend. Check the connection.', tone: 'error' });
    } finally {
      setRowBusy(null);
    }
  };

  const downloadSaved = async (o: Offer) => {
    setRowBusy({ id: o.id, action: 'pdf' });
    try {
      const err = await savePdf(await fetch(`/api/v1/admin/offer-letters/${o.id}/pdf`), 'Offer-Letter.pdf');
      if (err) setToast({ msg: err, tone: 'error' });
    } catch {
      setToast({ msg: 'Could not download the PDF. Check the connection.', tone: 'error' });
    } finally {
      setRowBusy(null);
    }
  };

  const remove = async (o: Offer) => {
    const ok = window.confirm(
      `Permanently delete offer ${o.offerRef} for ${o.candidateName}?\n\nThis removes it from this list and cannot be undone. A letter that was already emailed or sent on WhatsApp stays with the employee.`
    );
    if (!ok) return;
    setRowBusy({ id: o.id, action: 'delete' });
    try {
      const res = await fetch(`/api/v1/admin/offer-letters/${o.id}`, { method: 'DELETE' });
      if (res.status === 401) {
        window.location.replace('/admin/login?next=/admin/offer-letters');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ msg: data?.error?.message || 'Could not delete the offer letter.', tone: 'error' });
        return;
      }
      setItems((list) => list.filter((x) => x.id !== o.id));
      setToast({ msg: `Offer ${o.offerRef} deleted.`, tone: 'ok' });
      load(true);
    } catch {
      setToast({ msg: 'Could not delete. Check the connection.', tone: 'error' });
    } finally {
      setRowBusy(null);
    }
  };

  const busy = sending || downloading;
  const isBusy = (o: Offer, action?: 'pdf' | 'resend' | 'delete') =>
    rowBusy?.id === o.id && (!action || rowBusy.action === action);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Offer Letters"
        subtitle="Create a one-page offer letter and send it as a PDF by email and WhatsApp."
        action={
          <button
            type="button"
            onClick={startNew}
            className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-medium text-white bg-gradient-to-b from-[#2A4FC4] to-[#1E3A8A] hover:to-[#172F73] shadow-[0_8px_20px_-8px_rgba(30,58,138,0.65)] transition"
          >
            <Icon d={ICONS.plus} />
            New offer letter
          </button>
        }
      />

      {/* ============================ Sent offers ============================ */}
      <section className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Total offers" value={loading ? '—' : stats.total} />
          <Stat label="Sent" value={loading ? '—' : stats.sent} tone="ok" />
          <Stat label="Needs attention" value={loading ? '—' : stats.failed} tone={stats.failed ? 'bad' : 'ink'} />
          <Stat label="This month" value={loading ? '—' : stats.thisMonth} tone="blue" />
        </div>

        <div className="rounded-3xl bg-white ring-1 ring-[#E3E8F2] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.12)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 sm:px-6 py-4 border-b border-[#EEF1F6]">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Sent offers</h2>
              <p className="text-xs text-[#64748B]">Newest first. Resend retries only the channel that failed.</p>
            </div>
            {stats.failed > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-medium text-rose-700 ring-1 ring-rose-200/80">
                <Icon d={ICONS.alert} className="w-3.5 h-3.5" />
                {stats.failed} not fully sent
              </span>
            )}
          </div>

          {loadError ? (
            <p className="px-6 py-14 text-center text-sm text-rose-700">{loadError}</p>
          ) : loading ? (
            <div className="divide-y divide-[#EEF1F6]">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-4 px-6 py-5 animate-pulse">
                  <div className="w-11 h-11 rounded-2xl bg-[#EEF1F6]" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-40 rounded bg-[#EEF1F6]" />
                    <div className="h-3 w-64 rounded bg-[#F3F5F9]" />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-[#EEF2FC] text-[#1E3A8A] grid place-items-center">
                <Icon d={ICONS.doc} className="w-6 h-6" />
              </div>
              <p className="mt-3 text-sm font-medium text-[#0F172A]">No offer letters yet</p>
              <p className="text-xs text-[#64748B]">Create the first one below. It will appear here once sent.</p>
              <button type="button" onClick={startNew} className="mt-4 text-sm font-medium text-[#1E3A8A] hover:underline">
                New offer letter
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[#EEF1F6]">
              {items.map((o) => {
                const emailOk = Boolean(o.emailSentAt);
                const waOk = Boolean(o.whatsappSentAt);
                const failed = o.status === 'FAILED';
                return (
                  <li key={o.id} className={`group px-5 sm:px-6 py-4 transition hover:bg-[#FAFBFE] ${failed ? 'bg-rose-50/30' : ''}`}>
                    <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                      {/* Who */}
                      <div className="flex items-center gap-3.5 min-w-0 lg:w-[30%]">
                        <div
                          className={`shrink-0 w-11 h-11 rounded-2xl grid place-items-center text-sm font-semibold ${
                            failed ? 'bg-rose-100 text-rose-700' : 'bg-gradient-to-br from-[#E8EEFC] to-[#D9E3FA] text-[#1E3A8A]'
                          }`}
                        >
                          {initials(o.candidateName)}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-[#0F172A] truncate" title={o.candidateName}>{o.candidateName}</p>
                          <p className="text-xs text-[#64748B] truncate">
                            {o.designation}
                            {o.department ? ` · ${o.department}` : ''}
                          </p>
                          <p className="text-[11px] text-[#94A3B8] truncate" title={`${o.email} · ${o.phone}`}>
                            {o.email} · {prettyPhone(o.phone)}
                          </p>
                        </div>
                      </div>

                      {/* Facts */}
                      <div className="grid grid-cols-3 gap-3 text-xs lg:w-[30%]">
                        <div>
                          <p className="text-[#94A3B8]">Ref.</p>
                          <p className="font-medium text-[#0F172A] tabular-nums whitespace-nowrap">{o.offerRef}</p>
                        </div>
                        <div>
                          <p className="text-[#94A3B8]">Salary</p>
                          <p className="font-medium text-[#0F172A] tabular-nums whitespace-nowrap">{rupees(o.monthlySalary)}</p>
                        </div>
                        <div>
                          <p className="text-[#94A3B8]">Joining</p>
                          <p className="font-medium text-[#0F172A] whitespace-nowrap">{letterDate(o.dateOfJoining)}</p>
                        </div>
                      </div>

                      {/* Delivery */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Channel ok={emailOk} label="Email" icon={ICONS.mail} when={o.emailSentAt} />
                          <Channel ok={waOk} label="WhatsApp" icon={ICONS.chat} when={o.whatsappSentAt} />
                        </div>
                        <p className="mt-1.5 text-[11px] text-[#94A3B8]">
                          {failed ? 'Last try' : 'Sent'} {istDateTime(o.sentAt || o.emailSentAt || o.whatsappSentAt || o.createdAt)}
                        </p>
                        {failed && o.error && (
                          <p className="mt-1 text-[11px] text-rose-700 line-clamp-2" title={o.error}>{o.error}</p>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2 lg:justify-end">
                        {failed && (
                          <button
                            type="button"
                            onClick={() => resend(o)}
                            disabled={isBusy(o)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-white bg-[#1E3A8A] hover:bg-[#172F73] disabled:opacity-60 transition"
                          >
                            <Icon d={ICONS.retry} className="w-3.5 h-3.5" />
                            {isBusy(o, 'resend') ? 'Sending…' : 'Resend'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadSaved(o)}
                          disabled={isBusy(o)}
                          title="Download PDF"
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] disabled:opacity-60 transition"
                        >
                          <Icon d={ICONS.download} className="w-3.5 h-3.5" />
                          {isBusy(o, 'pdf') ? 'Preparing…' : 'PDF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(o)}
                          disabled={isBusy(o)}
                          title="Delete offer letter"
                          aria-label={`Delete offer ${o.offerRef}`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-rose-700 bg-white ring-1 ring-rose-200 hover:bg-rose-50 hover:ring-rose-300 disabled:opacity-60 transition"
                        >
                          <Icon d={ICONS.trash} className="w-3.5 h-3.5" />
                          {isBusy(o, 'delete') ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* ============================ Composer ============================ */}
      <section ref={composerRef} className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">New offer letter</h2>
            <p className="text-xs text-[#64748B]">Fill in the details and check the letter on the right before sending.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs text-[#475569] ring-1 ring-[#E3E8F2]">
              <Icon d={ICONS.calendar} className="w-3.5 h-3.5 text-[#94A3B8]" />
              {offerDate ? letterDate(offerDate) : '—'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF2FC] px-3 py-1.5 text-xs font-medium text-[#1E3A8A] tabular-nums">
              <Icon d={ICONS.doc} className="w-3.5 h-3.5" />
              {nextRef || 'VFC/HR/…'}
            </span>
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] items-start">
          <form
            className="rounded-3xl bg-white ring-1 ring-[#E3E8F2] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.12)] overflow-hidden"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            noValidate
          >
            {GROUPS.map((g, gi) => (
              <fieldset key={g.title} className={`px-5 sm:px-6 py-5 ${gi ? 'border-t border-[#EEF1F6]' : ''}`}>
                <legend className="contents">
                  <span className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-lg bg-[#EEF2FC] text-[#1E3A8A] grid place-items-center text-[11px] font-semibold">{gi + 1}</span>
                    <span className="text-sm font-semibold text-[#0F172A]">{g.title}</span>
                  </span>
                  <span className="block mt-0.5 ml-[2.125rem] text-[11px] text-[#94A3B8]">{g.hint}</span>
                </legend>
                <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3.5">
                  {g.fields.map((f) => {
                    const err = fieldError?.field === f.key ? fieldError.message : '';
                    return (
                      <label key={f.key} className={`block ${f.wide ? 'col-span-2' : 'col-span-2 sm:col-span-1'}`}>
                        <span className="block text-xs font-medium text-[#475569] mb-1.5">{f.label}</span>
                        <span className="relative block">
                          {f.prefix && (
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#94A3B8]">{f.prefix}</span>
                          )}
                          <input
                            ref={f.key === 'candidateName' ? nameRef : undefined}
                            type={f.type || 'text'}
                            value={form[f.key]}
                            onChange={(e) => set(f.key, e.target.value)}
                            placeholder={f.placeholder}
                            inputMode={f.inputMode}
                            list={f.list}
                            aria-invalid={Boolean(err)}
                            className={`${inputBase} ${f.prefix ? (f.prefix.length > 1 ? 'pl-11' : 'pl-7') : 'pl-3.5'} pr-3.5 ${
                              err ? 'ring-rose-300 bg-rose-50/40 focus:ring-rose-300' : ''
                            }`}
                          />
                        </span>
                        {err && <span className="block text-[11px] text-rose-700 mt-1">{err}</span>}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}

            <datalist id="offer-designations">
              <option value="Personal Trainer" />
              <option value="Fitness Trainer" />
              <option value="Front Desk Executive" />
              <option value="Sales Executive" />
              <option value="Housekeeping Staff" />
            </datalist>
            <datalist id="offer-departments">
              <option value="Training" />
              <option value="Front Office" />
              <option value="Sales" />
              <option value="Operations" />
            </datalist>
            <datalist id="offer-probation">
              <option value="3 months" />
              <option value="6 months" />
            </datalist>

            <div className="border-t border-[#EEF1F6] bg-[#F8FAFE] px-5 sm:px-6 py-4 space-y-3">
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={downloadDraft}
                  disabled={busy}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] disabled:opacity-60 transition"
                >
                  <Icon d={ICONS.download} />
                  {downloading ? 'Creating PDF…' : 'Download PDF'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-11 flex-[1.4] items-center justify-center gap-2 rounded-xl text-sm font-medium text-white bg-gradient-to-b from-[#2A4FC4] to-[#1E3A8A] hover:to-[#172F73] shadow-[0_8px_20px_-8px_rgba(30,58,138,0.65)] disabled:opacity-60 transition"
                >
                  <Icon d={ICONS.send} />
                  {sending ? 'Sending…' : 'Send offer letter'}
                </button>
              </div>
              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#94A3B8]">
                <Icon d="M12 16v-4M12 8h.01M22 12a10 10 0 11-20 0 10 10 0 0120 0z" className="w-3.5 h-3.5 mt-px shrink-0" />
                Download PDF only creates a draft. Send saves the offer as {nextRef || 'the next reference'} and sends the PDF by email and WhatsApp.
              </p>
            </div>
          </form>

          <div className="xl:sticky xl:top-20">
            <LetterPreview html={previewHtml} busy={previewBusy} />
          </div>
        </div>
      </section>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}
