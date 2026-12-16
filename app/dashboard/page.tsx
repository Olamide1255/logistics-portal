'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function DashboardHome() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/my-work');
  }, [router]);
  return <div className="flex min-h-[45vh] items-center justify-center text-sm text-slate-500">Opening your work queue…</div>;
}
