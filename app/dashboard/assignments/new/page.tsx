'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { ArrowLeft, ClipboardList, Loader2, Save, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

type Employee = { id: string; email: string; role: string };
type Shipment = { id: string; awb_number: string; current_status: string | null };
const roles = ['Customer Service', 'Finance', 'Freight', 'RFS', 'Operations'];

export default function NewAssignmentPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [companyId, setCompanyId] = useState('');
  const [userId, setUserId] = useState('');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [shipmentId, setShipmentId] = useState('');
  const [assignedRole, setAssignedRole] = useState('Customer Service');
  const [assignedTo, setAssignedTo] = useState('');
  const [dueAt, setDueAt] = useState('');

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setLoading(false); return; }
      const { data: profile } = await supabase.from('profiles')
        .select('id, role, company_id, is_platform_admin').eq('id', user.id).single();
      if (!profile || profile.is_platform_admin || profile.role !== 'Super Admin' || !profile.company_id) {
        setLoading(false); return;
      }
      setAuthorized(true); setCompanyId(profile.company_id); setUserId(user.id);
      const [people, jobs] = await Promise.all([
        supabase.from('profiles').select('id, email, role').eq('company_id', profile.company_id).order('email'),
        supabase.from('shipments_secure').select('id, awb_number, current_status').order('created_at', { ascending: false }).limit(200),
      ]);
      if (people.error || jobs.error) toast.error('Unable to load employees or shipments.');
      setEmployees((people.data || []) as Employee[]);
      setShipments((jobs.data || []) as Shipment[]);
      setLoading(false);
    };
    void load();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !shipmentId || !userId || !companyId) return;
    setSaving(true);
    try {
      const { error } = await supabase.from('shipment_assignments').insert({
        company_id: companyId,
        shipment_id: shipmentId,
        assigned_to: assignedTo || null,
        assigned_role: assignedRole,
        assigned_by: userId,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        status: 'pending',
      });
      if (error) throw error;
      toast.success('Work assignment created.');
      router.push('/dashboard/my-work');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to create assignment.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 animate-spin"/>Loading assignment tools…</div>;
  if (!authorized) return <div className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center text-center"><ShieldAlert size={30} className="mb-3 text-rose-600"/><h1 className="text-xl font-bold">Access restricted</h1><p className="mt-2 text-sm text-slate-500">Only your tenant Super Admin can assign work to employees.</p></div>;

  return <div className="mx-auto max-w-2xl space-y-6">
    <Link href="/dashboard/my-work" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-indigo-700"><ArrowLeft size={16}/>Back to My Work</Link>
    <header><h1 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-slate-950"><ClipboardList className="text-indigo-600"/>Assign shipment work</h1><p className="mt-2 text-sm text-slate-500">Assign an individual employee or leave the assignee empty to create a role-team action.</p></header>
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div><label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="shipment">Shipment</label><select id="shipment" required value={shipmentId} onChange={(e) => setShipmentId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm text-slate-900"><option value="">Select a shipment</option>{shipments.map((item) => <option key={item.id} value={item.id}>{item.awb_number} · {item.current_status || 'Status unavailable'}</option>)}</select></div>
      <div><label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="role">Responsible role</label><select id="role" value={assignedRole} onChange={(e) => { setAssignedRole(e.target.value); setAssignedTo(''); }} className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm text-slate-900">{roles.map((role) => <option key={role}>{role}</option>)}</select></div>
      <div><label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="employee">Assign to employee (optional)</label><select id="employee" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm text-slate-900"><option value="">Entire {assignedRole} team</option>{employees.filter((employee) => employee.role === assignedRole).map((employee) => <option key={employee.id} value={employee.id}>{employee.email}</option>)}</select></div>
      <div><label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="due">Due date and time (optional)</label><input id="due" type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm text-slate-900"/></div>
      <button type="submit" disabled={saving || !shipmentId} className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"><Save size={17}/>{saving ? 'Creating assignment…' : 'Create assignment'}</button>
    </form>
  </div>;
}
