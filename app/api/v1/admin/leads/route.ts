import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { LEAD_STATUSES, mapLead, type Lead } from '@/lib/leads';

/**
 * Website-visit leads for the admin dashboard.
 * Query: q (name / phone), status, from & to (YYYY-MM-DD, India time), page, pageSize, format=csv.
 * Also returns KPIs: total, today (India time), verified, and counts per status.
 */
export async function GET(req: Request) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') || '').trim().replace(/[%,()*\\]/g, ' ').slice(0, 60);
  const status = searchParams.get('status') || '';
  const from = isoDay(searchParams.get('from'));
  const to = isoDay(searchParams.get('to'));
  const isCsv = searchParams.get('format') === 'csv';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(searchParams.get('pageSize')) || 25));

  let query = supabaseAdmin.from('leads').select('*', { count: 'exact' }).order('created_at', { ascending: false });
  if ((LEAD_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status);
  if (q) query = query.or(`name.ilike.%${q}%,phone.ilike.%${q.replace(/\s+/g, '')}%`);
  if (from) query = query.gte('created_at', `${from}T00:00:00+05:30`);
  if (to) query = query.lte('created_at', `${to}T23:59:59.999+05:30`);
  query = isCsv ? query.limit(10000) : query.range((page - 1) * pageSize, page * pageSize - 1);

  const { data, error, count } = await query;
  if (error) {
    const missing = /does not exist|schema cache/i.test(error.message);
    return NextResponse.json(
      {
        error: {
          code: missing ? 'TABLE_MISSING' : 'DB_ERROR',
          message: missing
            ? 'The leads table is not set up in Supabase yet. Run supabase/leads-migration.sql in the Supabase SQL Editor.'
            : error.message,
        },
      },
      { status: 500 }
    );
  }

  const items = (data || []).map(mapLead);

  if (isCsv) {
    return new NextResponse(toCsv(items), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="vyomi-website-leads-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  // KPIs over the whole table (not just the filtered page).
  const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const todayStart = new Date(`${todayIst}T00:00:00+05:30`).getTime();
  const summary: Record<string, number> = { ALL: 0, TODAY: 0, VERIFIED: 0, NEW: 0, CONTACTED: 0, CONVERTED: 0 };
  const { data: rows } = await supabaseAdmin.from('leads').select('status, verified, created_at').limit(20000);
  for (const r of rows || []) {
    summary.ALL += 1;
    if (r.verified) summary.VERIFIED += 1;
    if (new Date(r.created_at).getTime() >= todayStart) summary.TODAY += 1;
    summary[r.status] = (summary[r.status] || 0) + 1;
  }

  return NextResponse.json({
    items,
    total: count || 0,
    page,
    totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)),
    summary,
  });
}

function isoDay(v: string | null): string | null {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function toCsv(items: Lead[]): string {
  const head = ['Date & Time (IST)', 'Name', 'Phone', 'OTP Verified', 'Source', 'Page Visited', 'Status', 'Staff notes'];
  // Prefix formula-like values so spreadsheets never execute them
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = items.map((l) =>
    [
      new Date(l.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      l.name, l.phone, l.verified ? 'Yes' : 'No', l.source, l.pagePath, l.status, l.staffNotes,
    ].map(esc).join(',')
  );
  return '﻿' + [head.map(esc).join(','), ...rows].join('\r\n');
}
