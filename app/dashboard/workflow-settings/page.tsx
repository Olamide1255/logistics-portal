'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { BellRing, Save, ShieldAlert, Workflow } from 'lucide-react';
import { toast } from 'sonner';

const roles = ['Super Admin', 'Customer Service', 'Finance', 'Freight', 'RFS', 'Operations'];
type Stage = { id: string; stage_key: string; owner_role: string; is_active: boolean };
type Policy = { id: string; event_type: string; target_role: string; channels: string[]; match_conditions: Record<string, unknown> };
const labels: Record<string, string> = {
  payment_pending: 'Payment awaiting approval',
  Registered: 'Registered',
  Booked: 'Booked',
  'Picked Up': 'Picked up',
  'Handed to Ops': 'Handed to Operations',
  'Export Cleared': 'Export cleared',
  'Handed to Airline': 'Handed to airline',
};

export default function WorkflowSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [stages, setStages] = useState<Stage[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setLoading(false); return; }
      const { data: profile } = await supabase.from('profiles')
        .select('role, company_id, is_platform_admin').eq('id', user.id).single();
      if (!profile || profile.is_platform_admin || profile.role !== 'Super Admin' || !profile.company_id) {
        setLoading(false); return;
      }
      setAuthorized(true);
      const [stageResult, policyResult] = await Promise.all([
        supabase.from('workflow_stage_ownership').select('id, stage_key, owner_role, is_active').order('stage_key'),
        supabase.from('notification_policies').select('id, event_type, target_role, channels, match_conditions').order('event_type'),
      ]);
      if (stageResult.error || policyResult.error) {
        toast.error('Unable to load workflow settings.');
      } else {
        setStages((stageResult.data || []) as Stage[]);
        setPolicies((policyResult.data || []) as Policy[]);
      }
      setLoading(false);
    };
    void load();
  }, []);

  const setOwner = (id: string, owner_role: string) =>
    setStages((items) => items.map((item) => item.id === id ? { ...item, owner_role } : item));

  const toggleChannel = (id: string, channel: string) => {
    if (channel === 'in_app') return;
    setPolicies((items) => items.map((item) => item.id === id ? {
      ...item,
      channels: item.channels.includes(channel)
        ? item.channels.filter((value) => value !== channel)
        : [...item.channels, channel],
    } : item));
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      for (const stage of stages) {
        const { error } = await supabase.from('workflow_stage_ownership')
          .update({ owner_role: stage.owner_role, is_active: stage.is_active, updated_at: new Date().toISOString() })
          .eq('id', stage.id);
        if (error) throw error;

        const eventType = stage.stage_key === 'payment_pending' ? 'shipment.payment_changed' : 'shipment.stage_changed';
        const conditions = stage.stage_key === 'payment_pending'
          ? { payment_status: 'Pending' }
          : { current_status: stage.stage_key };
        const targetField = stage.stage_key === 'payment_pending' ? 'payment_status' : 'current_status';
        const targetValue = stage.stage_key === 'payment_pending' ? 'Pending' : stage.stage_key;
        const { error: policyError } = await supabase.from('notification_policies')
          .update({ target_role: stage.owner_role })
          .eq('event_type', eventType)
          .contains('match_conditions', { [targetField]: targetValue });
        if (policyError) throw policyError;
      }

      for (const policy of policies) {
        const { error } = await supabase.from('notification_policies')
          .update({ channels: policy.channels, updated_at: new Date().toISOString() })
          .eq('id', policy.id);
        if (error) throw error;
      }
      toast.success('Workflow ownership and notification policies saved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save workflow settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-10 text-center text-sm text-slate-500">Loading workflow settings…</div>;
  if (!authorized) return <div className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center text-center"><ShieldAlert className="mb-3 text-rose-600" size={30}/><h1 className="text-xl font-bold text-slate-900">Access restricted</h1><p className="mt-2 text-sm text-slate-500">Only your company Super Admin can configure workflow ownership and notification policies.</p></div>;

  return <div className="mx-auto max-w-4xl space-y-6 pb-10">
    <header><h1 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-slate-950"><Workflow className="text-indigo-600" size={30}/> Workflow & Notifications</h1><p className="mt-2 text-sm text-slate-500">Choose the team responsible for each operational stage and the channels used for milestone alerts.</p></header>
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="font-bold text-slate-900">Stage ownership</h2><p className="mt-1 text-xs text-slate-500">These assignments control the team queues in My Work. Shipment transition permissions remain enforced by the existing workflow security rules.</p>
      <div className="mt-4 divide-y divide-slate-100">{stages.map((stage) => <div key={stage.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-semibold text-slate-800">{labels[stage.stage_key] || stage.stage_key}</p><p className="mt-1 text-xs text-slate-500">Role queue owner</p></div><select aria-label={`Owner for ${stage.stage_key}`} value={stage.owner_role} onChange={(e) => setOwner(stage.id, e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">{roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></div>)}</div>
    </section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 font-bold text-slate-900"><BellRing size={18}/> Notification channels</h2><p className="mt-1 text-xs text-slate-500">In-app alerts remain available. Email delivery requires a verified Resend sender. Push uses the existing OneSignal integration.</p>
      <div className="mt-4 space-y-4">{policies.map((policy) => <div key={policy.id} className="rounded-xl border border-slate-100 p-4"><p className="text-sm font-semibold text-slate-800">{policy.event_type === 'shipment.payment_changed' ? 'Payment status change' : `Shipment milestone · ${String(policy.match_conditions.current_status || 'Milestone')}`}</p><p className="mt-1 text-xs text-slate-500">Recipient role: {policy.target_role}</p><div className="mt-3 flex flex-wrap gap-4">{['in_app','email','push'].map((channel) => <label key={channel} className="flex items-center gap-2 text-xs font-medium text-slate-600"><input type="checkbox" checked={policy.channels.includes(channel)} disabled={channel === 'in_app'} onChange={() => toggleChannel(policy.id, channel)} />{channel === 'in_app' ? 'In-app' : channel === 'email' ? 'Email' : 'Push'}</label>)}</div></div>)}</div>
    </section>
    <button onClick={() => void save()} disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"><Save size={17}/>{saving ? 'Saving…' : 'Save workflow settings'}</button>
  </div>;
}
