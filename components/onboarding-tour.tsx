'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { BookOpen, ChevronLeft, ChevronRight, CircleHelp, X } from 'lucide-react';

type TourStep = {
  title: string;
  description: string;
  href: string;
  target: string;
};

type OnboardingTourProps = {
  userId: string;
  role: string;
  isPlatformAdmin?: boolean;
};

const commonSteps: TourStep[] = [
  {
    title: 'Your workspace overview',
    description: 'Start here for a high-level view of shipment activity and operational workload. The figures shown are limited to your company and the access allowed by your role.',
    href: '/dashboard',
    target: '[data-tour="overview"]',
  },
  {
    title: 'Find and follow shipments',
    description: 'The shipment register is the shared operational record. Search by AWB, filter by status and open a shipment to review its permitted details, timeline, comments and documents.',
    href: '/dashboard/shipments',
    target: '[data-tour="shipments"]',
  },
  {
    title: 'Your notifications',
    description: 'Use the bell to review alerts addressed to your role or everyone in your company. Reading an alert marks it as read for your account only.',
    href: '/dashboard',
    target: '[data-tour="notifications"]',
  },
  {
    title: 'Control your personal alerts',
    description: 'Choose whether LogiFlow plays in-app sounds and whether your account is included in background push notifications. Browser permission is also required for push delivery.',
    href: '/dashboard/notification-preferences',
    target: '[data-tour="my-alerts"]',
  },
];

const roleSteps: Record<string, TourStep[]> = {
  'Super Admin': [
    {
      title: 'Register a shipment',
      description: 'Create a shipment record with its AWB, client, route, service, cargo and due-date details. Registration starts the shipment at Registered; the workflow then moves through the responsible departments.',
      href: '/dashboard/register',
      target: '[data-tour="register"]',
    },
    {
      title: 'Manage your team',
      description: 'Invite employees into your own company and assign the appropriate operational role and department. Only invite people who should have access to this tenant.',
      href: '/dashboard/employees',
      target: '[data-tour="employees"]',
    },
    {
      title: 'Maintain company information',
      description: 'Update your company contact details and logo here. These are tenant settings; they do not change platform-wide controls.',
      href: '/dashboard/settings',
      target: '[data-tour="company-settings"]',
    },
    {
      title: 'Review company activity',
      description: 'Audit Logs provides a chronological view of recorded company actions. Use it when reviewing operational accountability.',
      href: '/dashboard/audit-logs',
      target: '[data-tour="audit-logs"]',
    },
    {
      title: 'Review client records',
      description: 'Clients provides the company client register and shipment/financial summaries available to company management.',
      href: '/dashboard/clients',
      target: '[data-tour="clients"]',
    },
    {
      title: 'Review management reports',
      description: 'Use Reports to review shipment performance, delivery activity and financial summaries. Currency totals are kept separate; do not assume an automatic exchange-rate conversion.',
      href: '/dashboard/reports',
      target: '[data-tour="reports"]',
    },
  ],
  'Customer Service': [
    {
      title: 'Register customer shipments',
      description: 'Create a shipment with the correct client, AWB, sender/receiver, route and cargo details. Check the AWB carefully before saving because it identifies the shipment.',
      href: '/dashboard/register',
      target: '[data-tour="register"]',
    },
    {
      title: 'Keep customers informed',
      description: 'Open a shipment from the register to review its current status, timeline and permitted supporting information. Add operational context through the available comments and document controls.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
  ],
  Freight: [
    {
      title: 'Register and identify shipments',
      description: 'Freight can register shipments and review the company shipment register. Use the AWB as the main reference when locating a shipment.',
      href: '/dashboard/register',
      target: '[data-tour="register"]',
    },
    {
      title: 'Complete freight booking',
      description: 'Open the relevant shipment and use the permitted booking action. LogiFlow validates workflow transitions; do not skip ahead to a later department milestone.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
  ],
  Finance: [
    {
      title: 'Review shipment payment status',
      description: 'Open a shipment to review the financial information available to Finance and record payments through the permitted payment controls. Payment entries are associated with the shipment and your company.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
    {
      title: 'Use finance reports',
      description: 'Reports provides receivables, collections and delivery-performance summaries. Review amounts by their recorded currency; LogiFlow does not silently convert currencies.',
      href: '/dashboard/reports',
      target: '[data-tour="reports"]',
    },
    {
      title: 'Review client activity',
      description: 'Clients provides the company client register and associated shipment/financial summaries available to Finance.',
      href: '/dashboard/clients',
      target: '[data-tour="clients"]',
    },
  ],
  RFS: [
    {
      title: 'Work from the shipment register',
      description: 'Find the shipment assigned for pickup or handover. Open its details and use only the RFS milestones available to your role, such as pickup and handover to Operations.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
    {
      title: 'Your financial access is restricted',
      description: 'RFS can work with operational shipment information but must not access agreed amounts or restricted financial reporting. Contact your company administrator if you need a permission review.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
  ],
  Operations: [
    {
      title: 'Work from the shipment register',
      description: 'Find shipments handed over to Operations. Open a shipment and record only the permitted operational milestones, including export clearance and airline handover.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
    {
      title: 'Keep operational and financial duties separate',
      description: 'Operations is responsible for its assigned shipment milestones. Restricted financial figures and Finance reporting are not part of this role.',
      href: '/dashboard/shipments',
      target: '[data-tour="shipments"]',
    },
  ],
};

const platformSteps: TourStep[] = [
  {
    title: 'Platform company overview',
    description: 'Use this platform-level dashboard to monitor tenant companies, workspace users, shipment activity and administrator invitation follow-up across LogiFlow.',
    href: '/platform',
    target: '[data-tour="platform-overview"]',
  },
  {
    title: 'Create a company and invite its administrator',
    description: 'Use Onboard a company to create a tenant and send its first Super Admin invitation. If delivery fails or remains pending, find the company in the register and retry the invitation. The company record is retained so you do not accidentally create duplicates.',
    href: '/platform',
    target: '#onboard-company',
  },
  {
    title: 'Manage subscription tiers',
    description: 'Choose the appropriate Basic, Pro or Enterprise subscription for each tenant from its Plan selector. Changes apply to that company and should reflect the agreed commercial arrangement.',
    href: '/platform',
    target: 'select[aria-label^="Subscription plan"]',
  },
  {
    title: 'Suspend or reactivate a company',
    description: 'Use the company status action to suspend an active tenant or reactivate a suspended one. Check the company name and current status before changing access.',
    href: '/platform',
    target: '[data-tour="platform-companies"]',
  },
  {
    title: 'Permanently delete a company',
    description: 'Use the delete action only when a tenant must be permanently removed. LogiFlow requires you to type the exact company name before proceeding. This removes the tenant, its employee profiles, shipments, clients, payment records, operational history, notifications, audit records, stored files and employee sign-in accounts. This cannot be undone; export any records that must be retained first. If file or account cleanup is interrupted, use the deletion follow-up panel to retry it.',
    href: '/platform',
    target: 'button[aria-label^="Delete company"]',
  },
];

export default function OnboardingTour({
  userId,
  role,
  isPlatformAdmin = false,
}: OnboardingTourProps) {
  const router = useRouter();
  const pathname = usePathname();
  const steps = useMemo(
    () => isPlatformAdmin ? platformSteps : [...commonSteps.slice(0, 2), ...(roleSteps[role] || []), ...commonSteps.slice(2)],
    [isPlatformAdmin, role],
  );
  const storageKey = `logiflow:onboarding:v1:${userId}:${isPlatformAdmin ? 'Platform Admin' : role}`;
  const progressKey = `${storageKey}:progress`;
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    if (window.localStorage.getItem(storageKey) === 'done') return;

    const savedProgress = Number(window.sessionStorage.getItem(progressKey) || 0);
    setStepIndex(Number.isInteger(savedProgress) && savedProgress >= 0 && savedProgress < steps.length ? savedProgress : 0);
    setOpen(true);
  }, [userId, storageKey, progressKey, steps.length]);

  const currentStep = steps[stepIndex];

  const updateTarget = useCallback(() => {
    if (!open || !currentStep || typeof document === 'undefined') return;
    const element = document.querySelector(currentStep.target) as HTMLElement | null;
    if (!element) {
      setTargetRect(null);
      return;
    }

    const sidebar = element.closest<HTMLElement>('#dashboard-sidebar');
    if (sidebar && window.innerWidth < 768 && !sidebar.classList.contains('translate-x-0')) {
      document.querySelector<HTMLButtonElement>('[aria-label="Open navigation menu"]')?.click();
      window.requestAnimationFrame(() => {
        const refreshed = document.querySelector(currentStep.target);
        if (refreshed) setTargetRect(refreshed.getBoundingClientRect());
      });
      return;
    }
    setTargetRect(element.getBoundingClientRect());
  }, [open, currentStep]);

  useEffect(() => {
    if (!open || !currentStep) return;
    if (pathname !== currentStep.href) {
      router.push(currentStep.href);
      return;
    }

    const frame = window.requestAnimationFrame(updateTarget);
    const handleResize = () => updateTarget();
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleResize, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleResize, true);
    };
  }, [open, currentStep, pathname, router, updateTarget]);

  const finish = useCallback(() => {
    window.localStorage.setItem(storageKey, 'done');
    window.sessionStorage.removeItem(progressKey);
    setOpen(false);
    setTargetRect(null);
  }, [storageKey, progressKey]);

  useEffect(() => {
    if (!open) return;
    document.getElementById('logiflow-tour-title')?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
      if (event.key === 'ArrowRight' && stepIndex < steps.length - 1) {
        const next = stepIndex + 1;
        window.sessionStorage.setItem(progressKey, String(next));
        setTargetRect(null);
        setStepIndex(next);
      }
      if (event.key === 'ArrowLeft' && stepIndex > 0) {
        const previous = stepIndex - 1;
        window.sessionStorage.setItem(progressKey, String(previous));
        setTargetRect(null);
        setStepIndex(previous);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, stepIndex, steps.length, finish, progressKey]);

  const skip = useCallback(() => finish(), [finish]);

  const goToStep = (nextIndex: number) => {
    if (nextIndex < 0 || nextIndex >= steps.length) {
      finish();
      return;
    }
    window.sessionStorage.setItem(progressKey, String(nextIndex));
    setTargetRect(null);
    setStepIndex(nextIndex);
  };

  const replay = () => {
    window.sessionStorage.removeItem(progressKey);
    setStepIndex(0);
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        data-tour="help"
        onClick={replay}
        aria-label="Open LogiFlow getting started tutorial"
        className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-indigo-700"
      >
        <CircleHelp size={17} />
        <span className="hidden sm:inline">Help & tour</span>
      </button>

      {open && currentStep && (
        <div className="fixed inset-0 z-[90]" aria-live="polite">
          {targetRect ? (
            <>
              <div className="fixed inset-x-0 top-0 bg-slate-950/65" style={{ height: Math.max(0, targetRect.top - 5), zIndex: 90 }} />
              <div className="fixed left-0 bg-slate-950/65" style={{ top: Math.max(0, targetRect.top - 5), width: Math.max(0, targetRect.left - 5), height: targetRect.height + 10, zIndex: 90 }} />
              <div className="fixed right-0 bg-slate-950/65" style={{ top: Math.max(0, targetRect.top - 5), width: Math.max(0, window.innerWidth - targetRect.right - 5), height: targetRect.height + 10, zIndex: 90 }} />
              <div className="fixed inset-x-0 bottom-0 bg-slate-950/65" style={{ height: Math.max(0, window.innerHeight - targetRect.bottom - 5), zIndex: 90 }} />
              <div
                aria-hidden="true"
                className="pointer-events-none fixed rounded-xl border-2 border-indigo-400"
                style={{
                  top: Math.max(0, targetRect.top - 5),
                  left: Math.max(0, targetRect.left - 5),
                  width: targetRect.width + 10,
                  height: targetRect.height + 10,
                  boxShadow: '0 0 0 5px rgba(99, 102, 241, 0.22)',
                  zIndex: 91,
                }}
              />
            </>
          ) : (
            <div className="absolute inset-0 bg-slate-950/65" />
          )}

          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="logiflow-tour-title"
            className="fixed bottom-4 left-4 right-4 z-[92] mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:bottom-8 sm:left-auto sm:right-8 sm:p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-600">
                  {isPlatformAdmin ? 'Platform Admin guide' : `${role} guide`}
                </p>
                <h2 id="logiflow-tour-title" tabIndex={-1} className="mt-1 text-xl font-extrabold tracking-tight text-slate-950">
                  {currentStep.title}
                </h2>
              </div>
              <button type="button" onClick={skip} aria-label="Close tutorial" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X size={18} />
              </button>
            </div>

            <p className="text-sm leading-6 text-slate-600">{currentStep.description}</p>

            <div className="mt-5 flex items-center justify-between gap-3">
              <p className="text-xs font-medium tabular-nums text-slate-400">
                Step {stepIndex + 1} of {steps.length}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={skip} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-100">
                  Skip
                </button>
                <button
                  type="button"
                  onClick={() => goToStep(stepIndex - 1)}
                  disabled={stepIndex === 0}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft size={16} /> Back
                </button>
                <button
                  type="button"
                  onClick={() => goToStep(stepIndex + 1)}
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
                >
                  {stepIndex === steps.length - 1 ? 'Finish' : 'Next'}
                  {stepIndex !== steps.length - 1 && <ChevronRight size={16} />}
                </button>
              </div>
            </div>

            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }} />
            </div>
            <p className="mt-3 flex items-center gap-2 text-[11px] text-slate-400">
              <BookOpen size={13} /> You can replay this guide anytime from Help & tour.
            </p>
          </section>
        </div>
      )}
    </>
  );
}
