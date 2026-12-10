import type { Metadata } from 'next';
import AcceptInviteForm from '@/components/auth/accept-invite-form';

export const metadata: Metadata = {
  title: 'Accept invitation',
  description: 'Finish setting up your LogiFlow workspace account.',
  robots: { index: false, follow: false },
};

export default function AcceptInvitePage() {
  return <AcceptInviteForm />;
}
