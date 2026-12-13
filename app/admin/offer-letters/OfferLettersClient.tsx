'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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

const FIELDS: Array<{
  key: keyof FormState;
  label: string;
  type?: string;
  placeholder?: string;
  wide?: boolean;
  inputMode?: 'numeric' | 'tel' | 'email';
  list?: string;
}> = [
  { key: 'candidateName', label: 'Employee name', placeholder: 'Full name as on ID', wide: true },
  { key: 'email', label: 'Email', type: 'email', placeholder: 'name@gmail.com', inputMode: 'email' },
  { key: 'phone', label: 'WhatsApp number', type: 'tel', placeholder: '98765 43210', inputMode: 'tel' },
  { key: 'designation', label: 'Designation', placeholder: 'Personal Trainer', list: 'offer-designations' },
  { key: 'department', label: 'Department', placeholder: 'Training', list: 'offer-departments' },
  { key: 'monthlySalary', label: 'Monthly salary (₹)', placeholder: '25000', inputMode: 'numeric' },
  { key: 'dateOfJoining', label: 'Date of joining', type: 'date' },
  { key: 'workSchedule', label: 'Work schedule', placeholder: '6 days a week, 6:00 AM – 2:00 PM', wide: true },
  { key: 'probationPeriod', label: 'Probation period', placeholder: '3 months', list: 'offer-probation' },
  { key: 'reportingTo', label: 'Reporting to', placeholder: 'Fitness Manager' },
  { key: 'signatoryName', label: 'Signed by (name)', placeholder: 'Authorised signatory', wide: true },
];

const STATUS_META: Record<OfferStatus, { label: string; cls: string }> = {
  SENT: { label: 'Sent', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  FAILED: { label: 'Failed', cls: 'bg-red-50 text-red-700 ring-red-200' },
};

const inputCls =
  'h-10 w-full rounded-xl bg-white ring-1 ring-[#E3E8F2] px-3 text-sm text-[#0F172A] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30';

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
    <div ref={boxRef} className="relative w-full rounded-2xl bg-[#E7EAF0] ring-1 ring-[#E3E8F2] overflow-hidden" style={{ height: DOC_H * scale }}>
      {html ? (
        <iframe
          title="Offer letter preview"
          srcDoc={html}
          sandbox="allow-same-origin"
          className="absolute top-0 left-0 border-0 origin-top-left bg-[#E7EAF0]"
          style={{ width: DOC_W, height: DOC_H, transform: `scale(${scale})` }}
        />
      ) : (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-[#64748B]">Loading preview…</p>
      )}
      {busy && (
        <span className="absolute top-3 right-3 rounded-full bg-white/90 px-2.5 py-1 text-[11px] text-[#475569] shadow-sm">Updating…</span>
      )}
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
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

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

  const set = (key: keyof FormState, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (fieldError?.field === key) setFieldError(null);
  };

  const showError = (data: { error?: { field?: string; message?: string } }, fallback: string) => {
    const message = data?.error?.message || fallback;
    if (data?.error?.field) setFieldError({ field: data.error.field, message });
    setToast({ msg: message, tone: 'error' });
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
    if (!window.confirm(`Send to ${form.email.trim() || 'the employee'} and WhatsApp ${waNumber}?`)) return;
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
          ? { msg: `Offer ${offer.offerRef} sent to ${offer.email} and WhatsApp ${offer.phone}.`, tone: 'ok' }
          : { msg: `Offer ${offer.offerRef} saved (${offer.error}). Use Resend below.`, tone: 'error' }
      );
      load(true);
    } catch {
      setToast({ msg: 'Could not send. Check the connection, then look in the list below before trying again.', tone: 'error' });
      load(true);
    } finally {
      setSending(false);
    }
  };

  const resend = async (o: Offer) => {
    setRowBusy(o.id);
    try {
      const res = await fetch(`/api/v1/admin/offer-letters/${o.id}/resend`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      const offer: Offer | undefined = data?.offer;
      if (offer?.status === 'SENT') {
        setToast({ msg: `Offer ${offer.offerRef} sent to ${offer.email} and WhatsApp ${offer.phone}.`, tone: 'ok' });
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
    setRowBusy(o.id);
    try {
      const err = await savePdf(await fetch(`/api/v1/admin/offer-letters/${o.id}/pdf`), 'Offer-Letter.pdf');
      if (err) setToast({ msg: err, tone: 'error' });
    } catch {
      setToast({ msg: 'Could not download the PDF. Check the connection.', tone: 'error' });
    } finally {
      setRowBusy(null);
    }
  };

  const busy = sending || downloading;
  const failedCount = items.filter((o) => o.status === 'FAILED').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Offer Letters"
        subtitle="Fill in the details, check the letter on the right, then send it as a PDF via Email and WhatsApp. Sir is BCC'd on every email."
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] items-start">
        {/* ---------- Form ---------- */}
        <form
          className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] p-5 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          noValidate
        >
          <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#F8FAFE] ring-1 ring-[#EEF1F6] px-4 py-3 text-sm">
            <div>
              <p className="text-[11px] text-[#64748B]">Date</p>
              <p className="font-medium text-[#0F172A] tabular-nums">{offerDate ? letterDate(offerDate) : '—'}</p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Offer ref. (next)</p>
              <p className="font-medium text-[#0F172A] tabular-nums">{nextRef || '—'}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            {FIELDS.map((f) => {
              const err = fieldError?.field === f.key ? fieldError.message : '';
              return (
                <label key={f.key} className={`block ${f.wide ? 'col-span-2' : 'col-span-2 sm:col-span-1'}`}>
                  <span className="block text-[11px] text-[#64748B] mb-1">{f.label}</span>
                  <input
                    type={f.type || 'text'}
                    value={form[f.key]}
                    onChange={(e) => set(f.key, e.target.value)}
                    placeholder={f.placeholder}
                    inputMode={f.inputMode}
                    list={f.list}
                    aria-invalid={Boolean(err)}
                    className={`${inputCls} ${err ? 'ring-red-300 focus:ring-red-300' : ''}`}
                  />
                  {err && <span className="block text-[11px] text-red-700 mt-1">{err}</span>}
                </label>
              );
            })}
          </div>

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

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={downloadDraft}
              disabled={busy}
              className="h-11 flex-1 rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] disabled:opacity-60 transition"
            >
              {downloading ? 'Creating PDF…' : 'Download PDF'}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-11 flex-1 rounded-xl text-sm font-medium text-white bg-gradient-to-b from-[#2A4FC4] to-[#1E3A8A] hover:to-[#172F73] shadow-[0_8px_20px_-8px_rgba(30,58,138,0.65)] disabled:opacity-60 transition"
            >
              {sending ? 'Sending…' : 'Send offer letter'}
            </button>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            Download PDF does not save anything. Send saves the offer with the next reference and sends the PDF via Email and WhatsApp.
          </p>
        </form>

        {/* ---------- Preview ---------- */}
        <div className="xl:sticky xl:top-20">
          <LetterPreview html={previewHtml} busy={previewBusy} />
        </div>
      </div>

      {/* ---------- Saved offers ---------- */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold text-[#0F172A]">Sent offers</h2>
          {failedCount > 0 && <p className="text-xs text-red-700">{failedCount} not sent: use Resend</p>}
        </div>
        <div className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] overflow-hidden">
          {loadError ? (
            <p className="px-5 py-12 text-center text-sm text-red-700">{loadError}</p>
          ) : loading ? (
            <p className="px-5 py-12 text-center text-sm text-[#64748B]">Loading…</p>
          ) : items.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-[#64748B]">No offer letters yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-[#64748B] bg-[#F8FAFE] border-b border-[#EEF1F6]">
                    <th className="px-4 py-3 font-medium">Ref.</th>
                    <th className="px-4 py-3 font-medium">Employee</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Salary</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">Joining</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">Updated (IST)</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F6]">
                  {items.map((o) => {
                    const emailOk = Boolean(o.emailSentAt);
                    const waOk = Boolean(o.whatsappSentAt);
                    return (
                    <tr key={o.id} className="hover:bg-[#FBFCFE] align-top">
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums text-[#0F172A]">{o.offerRef}</td>
                      <td className="px-4 py-3 max-w-[14rem]">
                        <p className="font-medium text-[#0F172A] truncate" title={o.candidateName}>{o.candidateName}</p>
                        <p className="text-xs text-[#64748B] truncate" title={o.email}>{o.email}</p>
                        <p className="text-[11px] text-[#94A3B8] tabular-nums truncate" title={o.phone}>{o.phone}</p>
                      </td>
                      <td className="px-4 py-3 text-[#475569]">
                        <p className="whitespace-nowrap">{o.designation}</p>
                        <p className="text-xs text-[#94A3B8]">{o.department}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums text-[#475569]">{rupees(o.monthlySalary)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-[#475569]">{letterDate(o.dateOfJoining)}</td>
                      <td className="px-4 py-3 max-w-[18rem]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_META[o.status].cls}`}>
                            {STATUS_META[o.status].label}
                          </span>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                              emailOk
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                : 'bg-red-50 text-red-700 ring-red-200'
                            }`}
                            title={emailOk ? `Email sent (${istDateTime(o.emailSentAt)})` : 'Email not sent'}
                          >
                            Email {emailOk ? '✓' : '✗'}
                          </span>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                              waOk
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                : 'bg-red-50 text-red-700 ring-red-200'
                            }`}
                            title={waOk ? `WhatsApp sent (${istDateTime(o.whatsappSentAt)})` : 'WhatsApp not sent'}
                          >
                            WhatsApp {waOk ? '✓' : '✗'}
                          </span>
                        </div>
                        {o.status === 'FAILED' && o.error && (
                          <p className="text-[11px] text-red-700 mt-1.5 line-clamp-2" title={o.error}>{o.error}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-[#475569]">{istDateTime(o.sentAt || o.emailSentAt || o.whatsappSentAt || o.createdAt)}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => downloadSaved(o)}
                            disabled={rowBusy === o.id}
                            className="h-8 px-3 rounded-lg text-xs font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] disabled:opacity-60 transition"
                          >
                            PDF
                          </button>
                          {o.status === 'FAILED' && (
                            <button
                              type="button"
                              onClick={() => resend(o)}
                              disabled={rowBusy === o.id}
                              className="h-8 px-3 rounded-lg text-xs font-medium text-white bg-[#1E3A8A] hover:bg-[#172F73] disabled:opacity-60 transition"
                            >
                              {rowBusy === o.id ? 'Sending…' : 'Resend'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}
