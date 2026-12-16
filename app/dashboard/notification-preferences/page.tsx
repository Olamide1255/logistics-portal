'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { BellRing, ShieldAlert, Volume2, Save } from 'lucide-react';
import { toast } from 'sonner';

export default function NotificationPreferencesPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [soundAlerts, setSoundAlerts] = useState(true);
  const [pushNotifications, setPushNotifications] = useState(true);
  const [emailNotifications, setEmailNotifications] = useState(true);

  useEffect(() => {
    const loadPreferences = async () => {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) {
        setLoading(false);
        return;
      }

      const { data: profile, error } = await supabase
        .from('profiles')
        .select('company_id, is_platform_admin, sound_alerts, push_notifications, email_notifications')
        .eq('id', user.id)
        .maybeSingle();

      if (error || !profile || !profile.company_id || profile.is_platform_admin === true) {
        setLoading(false);
        return;
      }

      setSoundAlerts(profile.sound_alerts !== false);
      setPushNotifications(profile.push_notifications !== false);
      setEmailNotifications(profile.email_notifications !== false);
      setAuthorized(true);
      setLoading(false);
    };

    void loadPreferences();
  }, []);

  const savePreferences = async () => {
    if (saving) return;
    setSaving(true);

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const response = await fetch('/api/notification-preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          sound_alerts: soundAlerts,
          push_notifications: pushNotifications,
          email_notifications: emailNotifications,
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(typeof result.error === 'string' ? result.error : 'Unable to save preferences.');
      }

      window.dispatchEvent(new CustomEvent('logiflow:notification-preferences-updated', {
        detail: {
          sound_alerts: soundAlerts,
          push_notifications: pushNotifications,
          email_notifications: emailNotifications,
        },
      }));
      toast.success('Notification preferences saved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-10 text-center animate-pulse">Loading notification preferences...</div>;
  }

  if (!authorized) {
    return (
      <div className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center px-4 text-center">
        <ShieldAlert className="mb-3 text-rose-600" size={30} />
        <h1 className="text-xl font-bold text-slate-900">Notification settings unavailable</h1>
        <p className="mt-2 text-sm text-slate-500">Sign in with an active company employee account to manage your personal alerts.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-3xl font-extrabold tracking-tight text-slate-900">
          <BellRing className="text-indigo-600" size={30} />
          My Notification Preferences
        </h1>
        <p className="mt-1 text-sm text-slate-500">Control how LogiFlow alerts reach your account.</p>
      </div>

      <section className="space-y-5 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200/60">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={soundAlerts}
            onChange={(event) => setSoundAlerts(event.target.checked)}
            className="mt-1 h-5 w-5 rounded text-indigo-600 focus:ring-indigo-500"
          />
          <span>
            <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Volume2 size={16} /> Sound alerts
            </span>
            <span className="mt-1 block text-xs text-slate-500">Play a short sound when a new in-app notification arrives.</span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={pushNotifications}
            onChange={(event) => setPushNotifications(event.target.checked)}
            className="mt-1 h-5 w-5 rounded text-indigo-600 focus:ring-indigo-500"
          />
          <span>
            <span className="text-sm font-semibold text-slate-800">Background push notifications</span>
            <span className="mt-1 block text-xs text-slate-500">Allow push alerts when LogiFlow is not open. Your browser&apos;s notification permission must also be enabled.</span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={emailNotifications}
            onChange={(event) => setEmailNotifications(event.target.checked)}
            className="mt-1 h-5 w-5 rounded text-indigo-600 focus:ring-indigo-500" />
          <span>
            <span className="text-sm font-semibold text-slate-800">Email notifications</span>
            <span className="mt-1 block text-xs text-slate-500">Receive role-relevant shipment and payment milestone alerts by email when your company has enabled email delivery.</span>
          </span>
        </label>

        <div className="border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => void savePreferences()}
            disabled={saving}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 font-bold text-white shadow-md transition-colors hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-60"
          >
            <Save size={18} />
            {saving ? 'Saving...' : 'Save My Preferences'}
          </button>
        </div>
      </section>
    </div>
  );
}
