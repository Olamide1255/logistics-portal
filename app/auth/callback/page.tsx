'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';

export default function AuthCallbackPage() {
  const router = useRouter();
  const started = useRef(false);
  const [message, setMessage] = useState('Confirming your email address...');
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    // Read the current URL synchronously when the callback page mounts.
    // Do not rely on a module-level value that may have been captured during
    // route preloading or server rendering.
    const callbackHash = window.location.hash;

    const completeConfirmation = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(
          callbackHash.replace(/^#/, '')
        );

        const providerError =
          params.get('error_description') ||
          hashParams.get('error_description') ||
          params.get('error') ||
          hashParams.get('error');

        if (providerError) {
          throw new Error(providerError.replace(/\+/g, ' '));
        }

        const code = params.get('code');
        const invitationRequested = params.get('flow') === 'invite';
        const inviteTokenDetected = hashParams.get('type') === 'invite';
        const hasAuthCredential = !!code || !!hashParams.get('access_token');
        const isInvitation =
          hasAuthCredential && (inviteTokenDetected || invitationRequested);

        // A flow marker or token type alone is not proof of an invitation.
        // Require an actual credential so an existing signed-in session cannot
        // be reused when the invitation token is missing or expired.
        if ((invitationRequested || inviteTokenDetected) && !hasAuthCredential) {
          throw new Error(
            'This invitation link is missing its verification token. Please open the latest invitation email or ask your administrator to resend it.'
          );
        }

        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
        }

        const { data, error } = await supabase.auth.getSession();

        if (error) throw error;

        if (!data.session) {
          throw new Error(
            'This link is invalid, expired, or has already been used. Please ask your company administrator to send a new invitation.'
          );
        }

        if (isInvitation) {
          // Keep the verified invite session alive until the invitee chooses
          // their password. This is a navigation hint, not an authorization claim.
          window.sessionStorage.setItem('logiflow-invite-acceptance', '1');
          router.replace('/accept-invite');
          return;
        }

        // Signup confirmations remain separate from invitation acceptance.
        const { error: signOutError } = await supabase.auth.signOut({
          scope: 'local',
        });

        if (signOutError) throw signOutError;

        router.replace('/login?confirmed=1');
      } catch (error) {
        console.error('Authentication callback error:', error);
        setMessage(
          error instanceof Error
            ? error.message
            : 'We could not complete this authentication link. Please try again.'
        );
        setHasError(true);
      }
    };

    void completeConfirmation();
  }, [router]);

  return (
    <main className="min-h-screen flex items-center justify-center px-6">
      <div className="w-full max-w-md text-center space-y-4">
        <h1 className="text-2xl font-semibold">
          {hasError ? 'Link verification failed' : 'Verifying your link'}
        </h1>

        <p className="text-sm text-gray-600">{message}</p>

        {hasError && (
          <Link
            href="/login"
            className="inline-flex items-center justify-center rounded-md px-5 py-2.5 bg-black text-white"
          >
            Return to login
          </Link>
        )}
      </div>
    </main>
  );
}
