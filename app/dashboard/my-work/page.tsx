'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Activity, AlertCircle, CheckCircle2, Clock3, Loader2, Package, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

type Shipment = {
  id: string;
  awb_number: string;
  current_status: string | null;
  payment_status: string | null;
  expected_delivery_date: string | null;
  created_at: string;
};

type TimelineEntry = { id: string; shipment_id: string; status_dropdown: string; created_at: string };

type Assignment = {
  id: string;
  shipment_id: string;
  assigned_role: string;
  assigned_to: string | null;
  due_at: string | null;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  completion_note: string | null;
  completed_at: string | null;
};

const dateLabel = (value: string | null) => value
  ? new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  : 'No due date';

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <h2 className="font-bold text-slate-900">{title}</h2>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{count}</span>
      </div>
      <div className="divide-y divide-slate-100">{children}</div>
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-8 text-center text-sm text-slate-500">{children}</p>;
}

export default function MyWorkPage() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [role, setRole] = useState('');
  const [userId, setUserId] = useState('');
  const [queue, setQueue] = useState<Shipment[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [timelineEntries, setTimelineEntries] = useState<TimelineEntry[]>([]);\n  const [weekStart, setWeekStart] = useState(0);
  const [assignmentShipments, setAssignmentShipments] = useState<Record<string, Shipment>>({});
  const [error, setError] = useState('');

  const load = useCallback(async (background = false) => {
    background ? setRefreshing(true) : setLoading(true);
    setError('');
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error('Please sign in again.');
      setUserId(user.id);

      const { data: profile, error: profileError } = await supabase
        .from('profiles').select('role, company_id, is_platform_admin, email').eq('id', user.id).single();
      if (profileError || !profile || profile.is_platform_admin || !profile.company_id) {
        throw new Error('My Work is available to tenant employees only.');
      }
      const currentRole = profile.role || '';
      setRole(currentRole);

      const ownershipQuery = supabase.from('workflow_stage_ownership').select('stage_key').eq('is_active', true);
      const assignmentQuery = supabase.from('shipment_assignments')
        .select('id, shipment_id, assigned_role, assigned_to, due_at, status, completion_note, completed_at')
        .order('due_at', { ascending: true, nullsFirst: false }).limit(100);
      const [ownershipResult, assignmentResult] = await Promise.all([
        currentRole === 'Super Admin' ? ownershipQuery : ownershipQuery.eq('owner_role', currentRole),
        currentRole === 'Super Admin'
          ? assignmentQuery
          : assignmentQuery.or(`assigned_to.eq.${user.id},assigned_role.eq.${currentRole}`),
      ]);
      const timelineResult = await supabase.from('shipment_timeline')
        .select('id, shipment_id, status_dropdown, created_at')
        .eq('action_by_name', profile.email)
        .gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString())
        .order('created_at', { ascending: false }).limit(50);
      if (ownershipResult.error) throw ownershipResult.error;
      if (assignmentResult.error) throw assignmentResult.error;
      if (timelineResult.error) throw timelineResult.error;
      setTimelineEntries((timelineResult.data || []) as TimelineEntry[]);

      const stages = (ownershipResult.data || []).map((row) => row.stage_key);
      let queueQuery = supabase.from('shipments_secure')
        .select('id, awb_number, current_status, payment_status, expected_delivery_date, created_at')
        .order('expected_delivery_date', { ascending: true, nullsFirst: false }).limit(100);
      if (currentRole === 'Finance') {
        queueQuery = queueQuery.eq('payment_status', 'Pending');
      } else if (stages.length) {
        queueQuery = queueQuery.in('current_status', stages);
        if (currentRole === 'Super Admin') queueQuery = queueQuery.neq('current_status', 'Delivered');
      } else {
        queueQuery = queueQuery.eq('id', '00000000-0000-0000-0000-000000000000');
      }
      const { data: queueData, error: queueError } = await queueQuery;
      if (queueError) throw queueError;
      setQueue((queueData || []) as Shipment[]);

      const rows = (assignmentResult.data || []) as Assignment[];
      setAssignments(rows);
      const ids = [...new Set([...rows.map((row) => row.shipment_id), ...(timelineResult.data || []).map((row) => row.shipment_id)])];
      if (ids.length) {
        const { data: shipmentRows, error: shipmentError } = await supabase
          .from('shipments_secure')
          .select('id, awb_number, current_status, payment_status, expected_delivery_date, created_at')
          .in('id', ids);
        if (shipmentError) throw shipmentError;
        setAssignmentShipments(Object.fromEntries((shipmentRows || []).map((row) => [row.id, row as Shipment])));
      } else {
        setAssignmentShipments({});
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Unable to load your work.';
      setError(message);
      if (!background) toast.error(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);\n  useEffect(() => { setWeekStart(Date.now() - 7 * 86400000); }, []);

  const updateAssignment = async (assignment: Assignment, status: Assignment['status']) => {
    const completedAt = status === 'completed' ? new Date().toISOString() : null;
    const { error: updateError } = await supabase.from('shipment_assignments')
      .update({ status, completed_at: completedAt, updated_at: new Date().toISOString() })
      .eq('id', assignment.id);
    if (updateError) {
      toast.error('Unable to update this assignment.');
      return;
    }
    toast.success(status === 'completed' ? 'Assignment completed.' : 'Assignment updated.');
    void load(true);
  };

  const personal = useMemo(() => assignments.filter((item) => item.assigned_to === userId), [assignments, userId]);
  const pending = assignments.filter((item) => item.status === 'pending' || item.status === 'in_progress');
  const completed = assignments.filter((item) => item.status === 'completed' && item.completed_at
    && weekStart > 0 && new Date(item.completed_at).getTime() >= weekStart);

  if (loading) return <div className="flex min-h-[50vh] items-center justify-center gap-3 text-sm text-slate-500"><Loader2 className="animate-spin" /> Loading your work…</div>;

  return (
    <div className="space-y-6 pb-10">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"><Activity size={14} /> Operations workspace</div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-950">My Work</h1>
          <p className="mt-1 text-sm text-slate-500">{role} · Your assignments and the team queue requiring attention.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {role === 'Super Admin' && <Link href="/dashboard/assignments/new" className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">Assign work</Link>}
          <button onClick={() => void load(true)} disabled={refreshing} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50"><RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /> Refresh</button>
        </div>
      </header>

      {error && <div role="alert" className="flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><AlertCircle size={18} />{error}</div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold text-slate-500">Team queue</p><p className="mt-2 text-2xl font-bold tabular-nums">{queue.length}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold text-slate-500">My pending actions</p><p className="mt-2 text-2xl font-bold tabular-nums">{pending.filter((item) => item.assigned_to === userId).length}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold text-slate-500">Completed this week</p><p className="mt-2 text-2xl font-bold tabular-nums">{completed.filter((item) => item.assigned_to === userId).length}</p></div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="Current team queue" count={queue.length}>
          {queue.length === 0 ? <Empty>No shipments are currently waiting in your role queue.</Empty> : queue.map((shipment) => (
            <div key={shipment.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0"><p className="font-semibold text-slate-900">{shipment.awb_number}</p><p className="mt-1 text-xs text-slate-500">{shipment.current_status} · {shipment.payment_status || 'Payment status unavailable'}</p><p className="mt-1 text-xs text-slate-500">Expected delivery: {shipment.expected_delivery_date || 'Not set'}</p></div>
              <Link href={`/dashboard/shipments/${encodeURIComponent(shipment.awb_number)}`} className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white">Open shipment <Package size={14} /></Link>
            </div>
          ))}
        </Section>

        <Section title="My assignments" count={personal.filter((item) => item.status !== 'completed' && item.status !== 'cancelled').length}>
          {personal.filter((item) => item.status !== 'completed' && item.status !== 'cancelled').length === 0 ? <Empty>No personal assignments are waiting for you.</Empty> : personal.filter((item) => item.status !== 'completed' && item.status !== 'cancelled').map((item) => {
            const shipment = assignmentShipments[item.shipment_id];
            return <div key={item.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0"><p className="font-semibold text-slate-900">{shipment?.awb_number || 'Shipment assignment'}</p><p className="mt-1 text-xs text-slate-500">{item.status.replace('_', ' ')} · Due {dateLabel(item.due_at)}</p></div>
              <div className="flex gap-2"><button onClick={() => void updateAssignment(item, 'in_progress')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700">Start</button><button onClick={() => void updateAssignment(item, 'completed')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white">Complete</button></div>
            </div>;
          })}
        </Section>

        <Section title="Pending role actions" count={pending.length}>
          {pending.length === 0 ? <Empty>No pending assignments in your team.</Empty> : pending.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 px-5 py-4"><div><p className="text-sm font-semibold text-slate-900">{assignmentShipments[item.shipment_id]?.awb_number || 'Shipment assignment'}</p><p className="mt-1 text-xs capitalize text-slate-500">{item.assigned_role} · {item.status.replace('_', ' ')} · {dateLabel(item.due_at)}</p></div><Clock3 size={16} className="shrink-0 text-slate-400" /></div>)}
        </Section>

        <Section title="Completed this week" count={completed.length}>
          {completed.length === 0 ? <Empty>Completed assignments will appear here.</Empty> : completed.map((item) => <div key={item.id} className="flex items-center gap-3 px-5 py-4"><CheckCircle2 size={18} className="shrink-0 text-emerald-600" /><div><p className="text-sm font-semibold text-slate-900">{assignmentShipments[item.shipment_id]?.awb_number || 'Shipment assignment'}</p><p className="mt-1 text-xs text-slate-500">{item.assigned_role} · Completed {dateLabel(item.completed_at)}</p></div></div>)}
        </Section>

        <Section title="Shipment milestones completed this week" count={timelineEntries.length}>
          {timelineEntries.length === 0 ? <Empty>Your recorded shipment milestones will appear here.</Empty> : timelineEntries.map((item) => <div key={item.id} className="flex items-center gap-3 px-5 py-4"><CheckCircle2 size={18} className="shrink-0 text-emerald-600" /><div><p className="text-sm font-semibold text-slate-900">{assignmentShipments[item.shipment_id]?.awb_number || 'Shipment milestone'}</p><p className="mt-1 text-xs text-slate-500">{item.status_dropdown} · {dateLabel(item.created_at)}</p></div></div>)}
        </Section>
      </div>
    </div>
  );
}
