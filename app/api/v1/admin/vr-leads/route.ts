import { NextResponse } from 'next/server';
import { getAdminSession, MANAGEMENT_ROLES } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { mapVrLead, VR_STATUSES, type VrLead } from '@/lib/vrLeads';

/**
 * Lists VR walkthrough form submissions for the admin dashboard.
 * Query: q (name / phone / email), status, page, pageSize, format=csv.
 */
export async function GET(req: Request) {
  const session = await getAdminSession(MANAGEMENT_ROLES);
  if (!session) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') || '').trim().replace(/[%,()*\\]/g, ' ').slice(0, 60);
  const status = searchParams.get('status') || '';
  const isCsv = searchParams.get('format') === 'csv';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(searchParams.get('pageSize')) || 20));

  let query = supabaseAdmin
    .from('vr_walkthrough_leads')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false });

  if ((VR_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status);
  if (q) query = query.or(`full_name.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%`);
  query = isCsv ? query.limit(5000) : query.range((page - 1) * pageSize, page * pageSize - 1);

  const { data, error, count } = await query;
  if (error) {
    const missing = /does not exist|schema cache/i.test(error.message);
    return NextResponse.json(
      {
        error: {
          code: missing ? 'TABLE_MISSING' : 'DB_ERROR',
          message: missing
            ? 'The VR walkthrough table is not set up in Supabase yet. Run supabase/vr-walkthrough-migration.sql in the Supabase SQL Editor.'
            : error.message,
        },
      },
      { status: 500 }
    );
  }

  const items = (data || []).map(mapVrLead);

  if (isCsv) {
    return new NextResponse(toCsv(items), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="vyomi-vr-walkthrough-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  // Counts per status for the filter tabs
  const summary: Record<string, number> = { ALL: 0 };
  const { data: statusRows } = await supabaseAdmin.from('vr_walkthrough_leads').select('status').limit(10000);
  for (const r of statusRows || []) {
    summary.ALL += 1;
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

function toCsv(items: VrLead[]): string {
  const head = [
    'Submitted', 'Name', 'Mobile', 'Email', 'Age group', 'Gender', 'Preferred date', 'Preferred time',
    'Heard from', 'Message', 'Status', 'Staff notes',
  ];
  // Prefix formula-like values so spreadsheets never execute them
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = items.map((l) =>
    [
      new Date(l.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      l.fullName, l.phone, l.email, l.ageGroup, l.gender, l.preferredDate, l.preferredTime,
      l.heardFrom, l.message, l.status, l.staffNotes,
    ].map(esc).join(',')
  );
  return '﻿' + [head.map(esc).join(','), ...rows].join('\r\n');
}
