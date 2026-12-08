'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { usePathname } from 'next/navigation';
import Modal from '@/components/Modal';

/**
 * Website-visit lead capture.
 *
 * After 15 seconds on a public page, asks the visitor for their name and mobile
 * number, verifies the number with a MiniMoth SMS code and only then saves the lead.
 * Shown at most once per browser session; never again once a lead is submitted.
 */

const DELAY_MS = 15_000;
const DONE_KEY = 'vyomi_lead_done'; // localStorage: submitted, never ask again
const SEEN_KEY = 'vyomi_lead_seen'; // sessionStorage: shown or dismissed this session
const EXCLUDED = ['/admin', '/register', '/vr', '/privacy-policy', '/terms'];

type Step = 'details' | 'otp' | 'done';
type FieldErrors = Partial<Record<'name' | 'phone' | 'otp' | 'form', string>>;

function excluded(path: string) {
  return EXCLUDED.some((p) => path === p || path.startsWith(`${p}/`));
}

function storageGet(store: 'local' | 'session', key: string) {
  try {
    return (store === 'local' ? localStorage : sessionStorage).getItem(key);
  } catch {
    return null;
  }
}
function storageSet(store: 'local' | 'session', key: string, value: string) {
  try {
    (store === 'local' ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    /* private mode: the popup may reappear, which is harmless */
  }
}

export default function LeadPopup() {
  const pathname = usePathname() || '/';
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('details');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpId, setOtpId] = useState('');
  const [maskedPhone, setMaskedPhone] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const pagePath = useRef(pathname);
  const otpInput = useRef<HTMLInputElement>(null);

  // 15-second timer, restarted on navigation; skipped on staff/legal pages.
  useEffect(() => {
    if (open || excluded(pathname)) return;
    if (storageGet('local', DONE_KEY) || storageGet('session', SEEN_KEY)) return;
    const t = window.setTimeout(() => {
      if (storageGet('local', DONE_KEY) || storageGet('session', SEEN_KEY)) return;
      pagePath.current = window.location.pathname;
      storageSet('session', SEEN_KEY, '1');
      setOpen(true);
    }, DELAY_MS);
    return () => window.clearTimeout(t);
  }, [pathname, open]);

  // Resend countdown.
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (step === 'otp') otpInput.current?.focus();
  }, [step]);

  const close = useCallback(() => {
    storageSet('session', SEEN_KEY, '1');
    setOpen(false);
  }, []);

  const digits = phone.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');

  function validateDetails(): FieldErrors {
    const e: FieldErrors = {};
    const n = name.trim().replace(/\s+/g, ' ');
    if (n.length < 2 || n.length > 120 || !/[A-Za-zఀ-౿]/.test(n)) {
      e.name = 'Please enter your name (2–120 characters).';
    }
    if (!/^[6-9]\d{9}$/.test(digits)) e.phone = 'Enter a valid 10-digit mobile number.';
    return e;
  }

  async function post(url: string, body: object) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, data };
    } catch {
      return { ok: false, data: { error: { message: 'No connection. Please check your internet and try again.' } } };
    }
  }

  async function sendOtp(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const v = validateDetails();
    setErrors(v);
    if (Object.keys(v).length) return;

    setBusy(true);
    const { ok, data } = await post('/api/v1/leads/send-otp', { name: name.trim(), phone: `+91${digits}` });
    setBusy(false);

    if (!ok) {
      const err = data?.error || {};
      if (err.retryAfter) setCooldown(Number(err.retryAfter) || 30);
      const field = err.field === 'name' || err.field === 'phone' ? err.field : step === 'otp' ? 'otp' : 'form';
      setErrors({ [field]: err.message || 'Something went wrong. Please try again.' });
      return;
    }
    setOtpId(data.otpId);
    setMaskedPhone(data.maskedPhone);
    setCooldown(Number(data.resendAfter) || 30);
    setOtp('');
    setErrors({});
    setStep('otp');
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(otp)) {
      setErrors({ otp: 'Enter the 6-digit code.' });
      return;
    }
    setBusy(true);
    const { ok, data } = await post('/api/v1/leads/verify-otp', {
      name: name.trim(),
      phone: `+91${digits}`,
      otp,
      otpId,
      pagePath: pagePath.current,
    });
    setBusy(false);

    if (!ok) {
      const err = data?.error || {};
      setErrors({ [err.field === 'otp' ? 'otp' : 'form']: err.message || 'Something went wrong. Please try again.' });
      return;
    }
    storageSet('local', DONE_KEY, new Date().toISOString());
    setErrors({});
    setStep('done');
  }

  function editPhone() {
    setStep('details');
    setOtp('');
    setOtpId('');
    setErrors({});
  }

  const title = step === 'done' ? 'Thank you.' : 'Plan your first visit.';

  return (
    <Modal open={open} onClose={close} title={title} centered>
      {step === 'details' && (
        <form onSubmit={sendOtp} noValidate className="flex flex-col gap-5">
          <p className="t-small text-muted">
            <span className="accent-tick mr-2" aria-hidden="true" />
            Leave your name and number. Our membership desk will call you to arrange a private tour.
          </p>

          <div>
            <label htmlFor="lead-name" className="t-label mb-1.5 block text-muted">
              Full name
            </label>
            <input
              id="lead-name"
              className="field"
              autoComplete="name"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? 'lead-name-err' : undefined}
            />
            {errors.name && (
              <p id="lead-name-err" className="t-small mt-1.5 text-burgundy">
                {errors.name}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="lead-phone" className="t-label mb-1.5 block text-muted">
              Mobile number
            </label>
            <div className="flex">
              <span className="field nums !w-auto shrink-0 border-r-0 text-muted" aria-hidden="true">
                +91
              </span>
              <input
                id="lead-phone"
                className="field nums"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={14}
                placeholder="10-digit mobile"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d\s+-]/g, ''))}
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={errors.phone ? 'lead-phone-err' : undefined}
              />
            </div>
            {errors.phone && (
              <p id="lead-phone-err" className="t-small mt-1.5 text-burgundy">
                {errors.phone}
              </p>
            )}
          </div>

          {errors.form && (
            <p role="alert" aria-live="polite" className="t-small text-burgundy">
              {errors.form}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className="btn-solid shine" disabled={busy}>
              {busy ? 'Sending code…' : 'Send OTP'}
            </button>
            <button type="button" className="btn-line" onClick={close}>
              Not now
            </button>
          </div>
          <p className="t-small text-faint">We will text a 6-digit code to confirm your number.</p>
        </form>
      )}

      {step === 'otp' && (
        <form onSubmit={verify} noValidate className="flex flex-col gap-5">
          <p className="t-small text-muted">
            Enter the 6-digit code sent to <span className="nums text-heading">{maskedPhone}</span>.{' '}
            <button type="button" onClick={editPhone} className="text-heading underline underline-offset-4">
              Edit number
            </button>
          </p>

          <div>
            <label htmlFor="lead-otp" className="t-label mb-1.5 block text-muted">
              Verification code
            </label>
            <input
              id="lead-otp"
              ref={otpInput}
              className="field nums tracking-[0.4em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              aria-invalid={errors.otp ? true : undefined}
              aria-describedby={errors.otp ? 'lead-otp-err' : undefined}
            />
            {errors.otp && (
              <p id="lead-otp-err" role="alert" className="t-small mt-1.5 text-burgundy">
                {errors.otp}
              </p>
            )}
          </div>

          {errors.form && (
            <p role="alert" aria-live="polite" className="t-small text-burgundy">
              {errors.form}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className="btn-solid shine" disabled={busy || otp.length !== 6}>
              {busy ? 'Verifying…' : 'Verify & Submit'}
            </button>
            <button type="button" className="btn-line" disabled={busy || cooldown > 0} onClick={() => sendOtp()}>
              {cooldown > 0 ? (
                <>
                  Resend in <span className="nums">{cooldown}s</span>
                </>
              ) : (
                'Resend code'
              )}
            </button>
          </div>
        </form>
      )}

      {step === 'done' && (
        <div>
          <p className="t-body text-heading">Your number is verified.</p>
          <p className="t-small mt-3 text-muted">
            Our membership desk will call <span className="nums text-heading">{maskedPhone}</span> shortly to plan
            your visit.
          </p>
          <button type="button" className="btn-line mt-6" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
      )}
    </Modal>
  );
}
