'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Loader2, LockKeyhole } from 'lucide-react';

export default function AcceptInviteForm() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;

    const verifyInvitationSession = async () => {
      try {
        const inviteMarker =
          window.sessionStorage.getItem('logiflow-invite-acceptance') === '1';

        if (!inviteMarker) {
          throw new Error(
            'This invitation session is no longer available. Please open the latest invitation email or ask your administrator to resend it.'
          );
        }

        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError || !userData.user) {
          throw new Error(
            'Your invitation session has expired. Please open the invitation link again.'
          );
        }

        if (!userData.user.email_confirmed_at) {
          throw new Error(
            'Your email address has not been verified. Please open the invitation link again.'
          );
        }

        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('id, email, role, company_id, is_platform_admin')
          .eq('id', userData.user.id)
          .maybeSingle();

        if (profileError || !profile) {
          throw new Error(
            'We could not find the company access assigned to this invitation. Contact your company administrator.'
          );
        }

        if (!profile.company_id || profile.is_platform_admin === true || profile.role === 'Platform Admin') {
          throw new Error(
            'This invitation does not contain a valid company workspace assignment. Contact platform support.'
          );
        }

        if (active) {
          setEmail(userData.user.email || profile.email || '');
          setReady(true);
        }
      } catch (verificationError) {
        if (active) {
          setError(
            verificationError instanceof Error
              ? verificationError.message
              : 'We could not verify this invitation. Please request a new link.'
          );
        }
      } finally {
        if (active) setChecking(false);
      }
    };

    void verifyInvitationSession();

    return () => {
      active = false;
    };
  }, []);

  const handleAccept = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !ready) return;

    setError('');

    if (password.length < 12 || password.length > 128) {
      setError('Your password must be between 12 and 128 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setSaving(true);

    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) {
        throw new Error('Your invitation session has expired. Open the invitation link again.');
      }

      // The server-assigned profile role and company are not changed here.
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      window.sessionStorage.removeItem('logiflow-invite-acceptance');
      router.replace('/dashboard');
    } catch (acceptError) {
      setError(
        acceptError instanceof Error
          ? acceptError.message
          : 'We could not set your password. Please try again.'
      );
      setSaving(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <form
        onSubmit={handleAccept}
        className="w-full max-w-md space-y-5 rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200/60"
      >
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
          <LockKeyhole size={22} />
        </div>

        <div className="text-center">
          <h1 className="text-2xl font-bold text-slate-900">Accept your invitation</h1>
          <p className="mt-2 text-sm text-slate-500">
            Set a password to finish joining your LogiFlow workspace.
          </p>
          {email && <p className="mt-2 text-sm font-semibold text-slate-700">{email}</p>}
        </div>

        {checking && (
          <p role="status" className="text-center text-sm text-slate-500">
            Verifying your invitation...
          </p>
        )}

        {error && (
          <p role="alert" aria-live="polite" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}

        {ready && !checking && (
          <>
            <div>
              <label htmlFor="invite-password" className="mb-2 block text-sm font-semibold text-slate-700">
                Create password
              </label>
              <input
                id="invite-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={saving}
                className="w-full rounded-xl border border-slate-200 p-3 text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
              <p className="mt-2 text-xs text-slate-500">Use at least 12 characters.</p>
            </div>

            <div>
              <label htmlFor="invite-confirm-password" className="mb-2 block text-sm font-semibold text-slate-700">
                Confirm password
              </label>
              <input
                id="invite-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                disabled={saving}
                className="w-full rounded-xl border border-slate-200 p-3 text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              aria-busy={saving}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 p-3 font-bold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-60"
            >
              {saving ? <><Loader2 size={17} className="animate-spin" /> Setting password...</> : 'Accept invitation'}
            </button>
          </>
        )}

        {!checking && !ready && (
          <Link
            href="/login"
            className="block text-center text-sm font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Return to sign in
          </Link>
        )}
      </form>
    </main>
  );
}
