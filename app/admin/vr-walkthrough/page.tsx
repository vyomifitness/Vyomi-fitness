'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, useAutoRefresh, PageHeader, Toast } from '@/components/admin/ui';

type VrStatus = 'NEW' | 'CONTACTED' | 'COMPLETED' | 'NOT_INTERESTED';

interface VrLead {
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
}

const STATUS_META: Record<VrStatus, { label: string; cls: string; dot: string }> = {
  NEW: { label: 'New', cls: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500' },
  CONTACTED: { label: 'Contacted', cls: 'bg-[#EEF2FF] text-[#1E3A8A] ring-[#C7D4F5]', dot: 'bg-[#1E3A8A]' },
  COMPLETED: { label: 'VR done', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  NOT_INTERESTED: { label: 'Not interested', cls: 'bg-slate-50 text-slate-600 ring-slate-200', dot: 'bg-slate-400' },
};
const TABS: { key: '' | VrStatus; label: string }[] = [
  { key: '', label: 'All' },
  { key: 'NEW', label: 'New' },
  { key: 'CONTACTED', label: 'Contacted' },
  { key: 'COMPLETED', label: 'VR done' },
  { key: 'NOT_INTERESTED', label: 'Not interested' },
];

function StatusPill({ status }: { status: VrStatus }) {
  const m = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${m.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  );
}

function submittedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-[#64748B]">{label}</dt>
      <dd className="text-sm text-[#0F172A] font-medium mt-0.5 break-words">{value || '—'}</dd>
    </div>
  );
}

export default function VrWalkthroughPage() {
  const [items, setItems] = useState<VrLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'' | VrStatus>('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [formUrl, setFormUrl] = useState('');
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    // The QR always points at the live site; on localhost show the local form instead.
    const host = window.location.hostname;
    setFormUrl(
      host === 'localhost' || host === '127.0.0.1'
        ? `${window.location.origin}/vr`
        : 'https://www.vyomifitness.in/vr'
    );
  }, []);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const q = new URLSearchParams({
          page: String(page),
          pageSize: '20',
          ...(query && { q: query }),
          ...(tab && { status: tab }),
        });
        const res = await fetch(`/api/v1/admin/vr-leads?${q}`, { cache: 'no-store' });
        if (res.status === 401) {
          window.location.replace('/admin/login?next=/admin/vr-walkthrough');
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          setLoadError(data?.error?.message || 'Could not load the VR walkthrough list.');
          return;
        }
        setLoadError('');
        setItems(data.items || []);
        setTotalPages(data.totalPages || 1);
        setSummary(data.summary || {});
      } catch {
        if (!quiet) setToast({ msg: 'Could not load the list. Check the connection.', tone: 'error' });
      } finally {
        setLoading(false);
      }
    },
    [page, query, tab]
  );

  useEffect(() => {
    load();
  }, [load]);
  useAutoRefresh(() => load(true), 20000);

  const save = async (id: string, patch: { status?: VrStatus; staffNotes?: string }) => {
    setSavingId(id);
    try {
      const res = await fetch(`/api/v1/admin/vr-leads/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || 'Could not save.');
      setItems((prev) => prev.map((l) => (l.id === id ? { ...l, ...data.item } : l)));
      setToast({ msg: patch.status ? `Marked as ${STATUS_META[patch.status].label}` : 'Notes saved', tone: 'ok' });
      if (patch.status) load(true);
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : 'Could not save.', tone: 'error' });
    } finally {
      setSavingId(null);
    }
  };

  const deleteLead = async (lead: VrLead) => {
    const ok = window.confirm(
      `Permanently delete ${lead.fullName} (+91 ${lead.phone}) from the VR walkthrough list?

This cannot be undone. The same number will then be able to register again.`
    );
    if (!ok) return;
    setSavingId(lead.id);
    try {
      const res = await fetch(`/api/v1/admin/vr-leads/${lead.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || 'Could not delete.');
      setItems((prev) => prev.filter((l) => l.id !== lead.id));
      setOpenId(null);
      setToast({ msg: `${lead.fullName} deleted`, tone: 'ok' });
      load(true);
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : 'Could not delete.', tone: 'error' });
    } finally {
      setSavingId(null);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(formUrl);
      setToast({ msg: 'Form link copied', tone: 'ok' });
    } catch {
      setToast({ msg: formUrl, tone: 'ok' });
    }
  };

  const csvHref = `/api/v1/admin/vr-leads?${new URLSearchParams({
    format: 'csv',
    ...(query && { q: query }),
    ...(tab && { status: tab }),
  })}`;
  const total = summary.ALL || 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="VR Walkthrough"
        subtitle={`${total} ${total === 1 ? 'person' : 'people'} signed up from the QR form · ${summary.NEW || 0} waiting for a call`}
        action={
          <a
            href={csvHref}
            className="h-10 px-4 inline-flex items-center rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] transition"
          >
            Download CSV
          </a>
        }
      />

      {/* QR code card */}
      <section className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] p-4 sm:p-5 flex flex-col sm:flex-row gap-4 sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/api/v1/admin/vr-leads/qr"
          alt="QR code that opens the VR walkthrough form"
          className="w-36 h-36 rounded-xl ring-1 ring-[#E3E8F2] bg-white self-center sm:self-auto"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-[#0F172A]">Form QR code</h2>
          <p className="text-sm text-[#64748B] mt-1">
            Print this at the VR stand. Scanning it opens the form, and every submission appears in the list below
            within a few seconds.
          </p>
          <p className="text-sm font-mono text-[#1E3A8A] mt-2 break-all">https://www.vyomifitness.in/vr</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <a
              href="/api/v1/admin/vr-leads/qr?download=1"
              className="h-9 px-3.5 inline-flex items-center rounded-xl text-sm font-medium text-white bg-[#1E3A8A] hover:bg-[#172F73] transition"
            >
              Download QR
            </a>
            <a
              href={formUrl || '/vr'}
              target="_blank"
              rel="noopener"
              className="h-9 px-3.5 inline-flex items-center rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] transition"
            >
              Open form
            </a>
            <button
              type="button"
              onClick={copyLink}
              className="h-9 px-3.5 inline-flex items-center rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] transition"
            >
              Copy link
            </button>
          </div>
        </div>
      </section>

      {/* Tabs & search */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="inline-flex rounded-xl bg-white ring-1 ring-[#E3E8F2] p-1 w-fit flex-wrap">
          {TABS.map((t) => {
            const on = tab === t.key;
            const n = summary[t.key || 'ALL'] || 0;
            return (
              <button
                key={t.key || 'ALL'}
                type="button"
                onClick={() => {
                  setTab(t.key);
                  setPage(1);
                }}
                className={`h-8 px-3.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
                  on ? 'bg-[#1E3A8A] text-white shadow-sm' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <span>{t.label}</span>
                {n > 0 && (
                  <span className={`text-[11px] px-1.5 rounded-full font-bold ${on ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'}`}>
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone or email"
          className="h-10 w-full sm:w-72 rounded-xl bg-white ring-1 ring-[#E3E8F2] px-3.5 text-sm text-[#0F172A] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30"
        />
      </div>

      {/* List */}
      <section className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] overflow-hidden">
        {loadError ? (
          <p className="px-5 py-12 text-center text-sm text-red-700">{loadError}</p>
        ) : loading ? (
          <p className="px-5 py-12 text-center text-sm text-[#64748B]">Loading…</p>
        ) : items.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-[#64748B]">
            {query ? `No one matches “${query}”.` : 'No submissions yet. They appear here as soon as someone fills the QR form.'}
          </p>
        ) : (
          <ul className="divide-y divide-[#EEF1F6]">
            {items.map((l) => {
              const open = openId === l.id;
              const notes = notesDraft[l.id] ?? l.staffNotes ?? '';
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : l.id)}
                    className="w-full text-left px-4 sm:px-5 py-3.5 hover:bg-[#F8FAFE] transition-colors flex items-center gap-3"
                    aria-expanded={open}
                  >
                    <span className="w-9 h-9 shrink-0 rounded-full bg-[#EEF2FF] text-[#1E3A8A] text-sm font-semibold flex items-center justify-center">
                      {l.fullName.trim().charAt(0).toUpperCase() || '?'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-[#0F172A] truncate">{l.fullName}</span>
                      <span className="block text-xs text-[#64748B] truncate">
                        +91 {l.phone}
                        {l.preferredDate ? ` · wants ${formatDate(l.preferredDate)}` : ''}
                      </span>
                    </span>
                    <span className="hidden sm:block text-xs text-[#64748B] whitespace-nowrap">{submittedAt(l.createdAt)}</span>
                    <StatusPill status={l.status} />
                  </button>

                  {open && (
                    <div className="px-4 sm:px-5 pb-5 pt-1 bg-[#FBFCFE] border-t border-[#EEF1F6]">
                      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 py-3">
                        <Detail label="Submitted" value={submittedAt(l.createdAt)} />
                        <Detail label="Mobile" value={`+91 ${l.phone}`} />
                        <Detail label="Email" value={l.email} />
                        <Detail label="Age group" value={l.ageGroup} />
                        <Detail label="Gender" value={l.gender} />
                        <Detail label="Preferred date" value={l.preferredDate ? formatDate(l.preferredDate) : null} />
                        <Detail label="Preferred time" value={l.preferredTime} />
                        <Detail label="Heard from" value={l.heardFrom} />
                      </dl>
                      {l.message && (
                        <p className="text-sm text-[#334155] bg-white ring-1 ring-[#E3E8F2] rounded-xl px-3 py-2 mb-3 break-words">
                          “{l.message}”
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 mb-3">
                        <a
                          href={`tel:+91${l.phone}`}
                          className="h-9 px-3.5 inline-flex items-center rounded-xl text-sm font-medium text-white bg-[#1E3A8A] hover:bg-[#172F73] transition"
                        >
                          Call
                        </a>
                        <a
                          href={`https://wa.me/91${l.phone}?text=${encodeURIComponent(
                            `Hi ${l.fullName.split(/\s+/)[0]}, this is Vyomi Fitness Club. Thanks for signing up for the VR walkthrough! When would you like to visit?`
                          )}`}
                          target="_blank"
                          rel="noopener"
                          className="h-9 px-3.5 inline-flex items-center rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] transition"
                        >
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => deleteLead(l)}
                          disabled={savingId === l.id}
                          className="h-9 px-3.5 ml-auto inline-flex items-center gap-1.5 rounded-xl text-sm font-medium text-red-700 bg-white ring-1 ring-red-300 hover:bg-red-50 hover:ring-red-400 disabled:opacity-60 transition"
                          title="Permanently delete this record"
                        >
                          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                          {savingId === l.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                        <label className="block sm:w-52">
                          <span className="block text-[11px] text-[#64748B] mb-1">Status</span>
                          <select
                            value={l.status}
                            disabled={savingId === l.id}
                            onChange={(e) => save(l.id, { status: e.target.value as VrStatus })}
                            className="w-full h-10 rounded-xl bg-white ring-1 ring-[#E3E8F2] px-3 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30"
                          >
                            {(Object.keys(STATUS_META) as VrStatus[]).map((s) => (
                              <option key={s} value={s}>
                                {STATUS_META[s].label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block flex-1">
                          <span className="block text-[11px] text-[#64748B] mb-1">Staff notes</span>
                          <input
                            value={notes}
                            maxLength={1000}
                            onChange={(e) => setNotesDraft((p) => ({ ...p, [l.id]: e.target.value }))}
                            placeholder="e.g. Booked for Saturday 5 PM"
                            className="w-full h-10 rounded-xl bg-white ring-1 ring-[#E3E8F2] px-3 text-sm text-[#0F172A] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={savingId === l.id || notes === (l.staffNotes ?? '')}
                          onClick={() => save(l.id, { staffNotes: notes })}
                          className="h-10 px-4 rounded-xl text-sm font-medium text-white bg-[#1E3A8A] hover:bg-[#172F73] disabled:opacity-40 transition"
                        >
                          Save notes
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!loadError && totalPages > 1 && (
          <div className="px-5 py-3 border-t border-[#EEF1F6] flex items-center justify-between text-xs text-[#64748B]">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 px-3 rounded-lg ring-1 ring-[#E2E8F0] disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 px-3 rounded-lg ring-1 ring-[#E2E8F0] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
