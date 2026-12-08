'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAutoRefresh, PageHeader, Toast } from '@/components/admin/ui';

type LeadStatus = 'NEW' | 'CONTACTED' | 'CONVERTED';

interface Lead {
  id: string;
  name: string;
  phone: string;
  verified: boolean;
  source: string;
  pagePath: string | null;
  status: LeadStatus;
  createdAt: string;
}

const STATUS_META: Record<LeadStatus, { label: string; cls: string }> = {
  NEW: { label: 'New', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  CONTACTED: { label: 'Contacted', cls: 'bg-[#EEF2FF] text-[#1E3A8A] ring-[#C7D4F5]' },
  CONVERTED: { label: 'Converted', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
};

const SOURCE_LABEL: Record<string, string> = { website_visit_popup: 'Website popup' };

function istDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function prettyPhone(e164: string): string {
  const d = e164.replace(/^\+91/, '');
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : e164;
}

function Kpi({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] px-4 py-3.5">
      <p className="text-xs text-[#64748B]">{label}</p>
      <p className="text-2xl font-semibold text-[#0F172A] mt-1 tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-[#94A3B8] mt-0.5">{hint}</p>}
    </div>
  );
}

const inputCls =
  'h-10 rounded-xl bg-white ring-1 ring-[#E3E8F2] px-3 text-sm text-[#0F172A] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30';

export default function LeadsPage() {
  const [items, setItems] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'' | LeadStatus>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters = useCallback(
    () => ({
      ...(query && { q: query }),
      ...(status && { status }),
      ...(from && { from }),
      ...(to && { to }),
    }),
    [query, status, from, to]
  );

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const q = new URLSearchParams({ page: String(page), pageSize: '25', ...filters() });
        const res = await fetch(`/api/v1/admin/leads?${q}`, { cache: 'no-store' });
        if (res.status === 401) {
          window.location.replace('/admin/login?next=/admin/leads');
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          setLoadError(data?.error?.message || 'Could not load the leads.');
          return;
        }
        setLoadError('');
        setItems(data.items || []);
        setTotal(data.total || 0);
        setTotalPages(data.totalPages || 1);
        setSummary(data.summary || {});
      } catch {
        if (!quiet) setToast({ msg: 'Could not load the leads. Check the connection.', tone: 'error' });
      } finally {
        setLoading(false);
      }
    },
    [page, filters]
  );

  useEffect(() => {
    load();
  }, [load]);
  useAutoRefresh(() => load(true), 20000);

  const setLeadStatus = async (lead: Lead, next: LeadStatus) => {
    const prev = lead.status;
    setSavingId(lead.id);
    setItems((all) => all.map((l) => (l.id === lead.id ? { ...l, status: next } : l)));
    try {
      const res = await fetch(`/api/v1/admin/leads/${lead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || 'Could not update the status.');
      setToast({ msg: `${lead.name} marked as ${STATUS_META[next].label}`, tone: 'ok' });
      load(true);
    } catch (e) {
      setItems((all) => all.map((l) => (l.id === lead.id ? { ...l, status: prev } : l)));
      setToast({ msg: e instanceof Error ? e.message : 'Could not update the status.', tone: 'error' });
    } finally {
      setSavingId(null);
    }
  };

  const filtered = Boolean(query || status || from || to);
  const csvHref = `/api/v1/admin/leads?${new URLSearchParams({ format: 'csv', ...filters() })}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Website Leads"
        subtitle="Visitors who left their number in the website popup. Every number is verified by SMS code."
        action={
          <a
            href={csvHref}
            className="h-10 px-4 inline-flex items-center rounded-xl text-sm font-medium text-[#1E3A8A] bg-white ring-1 ring-[#C7D4F5] hover:ring-[#1E3A8A] transition"
          >
            Export CSV
          </a>
        }
      />

      {/* KPI strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Total leads" value={summary.ALL || 0} />
        <Kpi label="Today" value={summary.TODAY || 0} hint="India time" />
        <Kpi label="OTP verified" value={summary.VERIFIED || 0} />
        <Kpi label="Waiting for a call" value={summary.NEW || 0} hint="Status: New" />
      </section>

      {/* Filters */}
      <section className="flex flex-col lg:flex-row gap-3 lg:items-end">
        <label className="block flex-1">
          <span className="block text-[11px] text-[#64748B] mb-1">Search</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name or phone"
            className={`${inputCls} w-full`}
          />
        </label>
        <label className="block">
          <span className="block text-[11px] text-[#64748B] mb-1">Status</span>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as '' | LeadStatus);
              setPage(1);
            }}
            className={`${inputCls} w-full lg:w-40`}
          >
            <option value="">All statuses</option>
            {(Object.keys(STATUS_META) as LeadStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-3">
          <label className="block flex-1">
            <span className="block text-[11px] text-[#64748B] mb-1">From</span>
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
              className={`${inputCls} w-full`}
            />
          </label>
          <label className="block flex-1">
            <span className="block text-[11px] text-[#64748B] mb-1">To</span>
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
              className={`${inputCls} w-full`}
            />
          </label>
        </div>
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setStatus('');
              setFrom('');
              setTo('');
              setPage(1);
            }}
            className="h-10 px-4 rounded-xl text-sm font-medium text-[#475569] bg-white ring-1 ring-[#E3E8F2] hover:text-[#0F172A] transition"
          >
            Clear
          </button>
        )}
      </section>

      {/* Table */}
      <section className="rounded-2xl bg-white ring-1 ring-[#E3E8F2] overflow-hidden">
        {loadError ? (
          <p className="px-5 py-12 text-center text-sm text-red-700">{loadError}</p>
        ) : loading ? (
          <p className="px-5 py-12 text-center text-sm text-[#64748B]">Loading…</p>
        ) : items.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-[#64748B]">
            {filtered ? 'No leads match these filters.' : 'No leads yet. They appear here as soon as a visitor verifies their number.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[#64748B] bg-[#F8FAFE] border-b border-[#EEF1F6]">
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Phone</th>
                  <th className="px-4 py-3 font-medium">OTP Verified</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Page Visited</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Date &amp; Time (IST)</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F6]">
                {items.map((l) => (
                  <tr key={l.id} className="hover:bg-[#FBFCFE]">
                    <td className="px-4 py-3 font-medium text-[#0F172A] max-w-[16rem] truncate" title={l.name}>
                      {l.name}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                      <a href={`tel:${l.phone}`} className="text-[#1E3A8A] hover:underline">
                        {prettyPhone(l.phone)}
                      </a>
                    </td>
                    <td className="px-4 py-3">
                      {l.verified ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">
                          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                            <path d="M5 13l4 4L19 7" />
                          </svg>
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset bg-slate-50 text-slate-600 ring-slate-200">
                          Not verified
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#475569] whitespace-nowrap">{SOURCE_LABEL[l.source] || l.source}</td>
                    <td className="px-4 py-3 text-[#475569] font-mono text-xs max-w-[12rem] truncate" title={l.pagePath || ''}>
                      {l.pagePath || '—'}
                    </td>
                    <td className="px-4 py-3 text-[#475569] whitespace-nowrap">{istDateTime(l.createdAt)}</td>
                    <td className="px-4 py-3">
                      <select
                        value={l.status}
                        disabled={savingId === l.id}
                        onChange={(e) => setLeadStatus(l, e.target.value as LeadStatus)}
                        aria-label={`Status for ${l.name}`}
                        className={`h-8 rounded-full px-2.5 text-xs font-medium ring-1 ring-inset focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30 disabled:opacity-60 ${STATUS_META[l.status].cls}`}
                      >
                        {(Object.keys(STATUS_META) as LeadStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {STATUS_META[s].label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loadError && !loading && items.length > 0 && (
          <div className="px-5 py-3 border-t border-[#EEF1F6] flex items-center justify-between text-xs text-[#64748B]">
            <span>
              {total} {total === 1 ? 'lead' : 'leads'}
              {totalPages > 1 && ` · page ${page} of ${totalPages}`}
            </span>
            {totalPages > 1 && (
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
            )}
          </div>
        )}
      </section>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
