
'use client';

import { Suspense, useEffect, useState, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {
  Package,
  PlusCircle,
  LogOut,
  LayoutDashboard,
  Menu,
  X,
  Bell,
  BellRing,
  Users,
  WifiOff,
  Settings,
  ShieldCheck,
  Loader2,
  BarChart3,
  BriefcaseBusiness,
  Workflow
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { processQueue } from '@/lib/offlineSync';
import OnboardingTour from '@/components/onboarding-tour';

type NotificationRecord = {
  id: string;
  is_read: boolean | null;
  shipment_awb: string | null;
  title: string | null;
  message: string | null;
  notification_reads?: { read_at: string }[];
};

type OneSignalInstance = {
  login: (externalId: string) => Promise<void>;
  logout: () => Promise<void>;
  User: {
    addTag: (key: string, value: string) => Promise<void>;
  };
  Notifications: {
    permission: boolean;
    requestPermission: () => Promise<void>;
  };
};

declare global {
  interface Window {
    OneSignalDeferred?: Array<
      (oneSignal: OneSignalInstance) => void | Promise<void>
    >;
  }
}

function DashboardContent({ children }: { children: React.ReactNode }) {
  const [userRole, setUserRole] = useState<string>('Loading...');
  const [userId, setUserId] = useState<string>('');
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [companyId, setCompanyId] = useState<string>('');
  const [oneSignalIdentityReady, setOneSignalIdentityReady] = useState(false);

  const [companyInfo, setCompanyInfo] = useState({
    name: 'LogiFlow',
    logo_url: '/icon-192.png'
  });

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  const [userPreferences, setUserPreferences] = useState({
    sound_alerts: true,
    push_notifications: true
  });

  const preferencesRef = useRef(userPreferences);

  useEffect(() => {
    preferencesRef.current = userPreferences;
  }, [userPreferences]);

  useEffect(() => {
    const handlePreferenceUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{
        sound_alerts: boolean;
        push_notifications: boolean;
      }>).detail;
      if (!detail) return;
      setUserPreferences(detail);
      preferencesRef.current = detail;
    };

    window.addEventListener('logiflow:notification-preferences-updated', handlePreferenceUpdate);
    return () => window.removeEventListener('logiflow:notification-preferences-updated', handlePreferenceUpdate);
  }, []);

  useEffect(() => {
    setOneSignalIdentityReady(false);

    if (
      !userId ||
      !companyId ||
      !userRole ||
      userRole === 'Loading...' ||
      isPlatformAdmin ||
      typeof window === 'undefined'
    ) return;

    let active = true;
    const deferred = window.OneSignalDeferred ?? (window.OneSignalDeferred = []);
    deferred.push(async (OneSignal) => {
      try {
        await OneSignal.login(userId);
        await OneSignal.User.addTag('role', userRole);
        await OneSignal.User.addTag('company_id', companyId);
        if (active) setOneSignalIdentityReady(true);
      } catch (error) {
        console.error('Unable to identify the OneSignal user:', error);
      }
    });

    return () => {
      active = false;
    };
  }, [userId, companyId, userRole, isPlatformAdmin]);

  useEffect(() => {
    if (!oneSignalIdentityReady || typeof window === 'undefined') return;
    const deferred = window.OneSignalDeferred ?? (window.OneSignalDeferred = []);
    deferred.push(async (OneSignal) => {
      await OneSignal.User.addTag(
        'push_notifications',
        userPreferences.push_notifications ? 'true' : 'false'
      );
    });
  }, [oneSignalIdentityReady, userPreferences.push_notifications]);

  const [pushEnabled, setPushEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission === 'granted';
    }
    return false;
  });

  const router = useRouter();
  const pathname = usePathname();

  const playNotificationSound = () => {
    if (!preferencesRef.current.sound_alerts || typeof window === 'undefined') return;

    const AudioContextConstructor = window.AudioContext
      || (window as Window & {
        webkitAudioContext?: typeof AudioContext
      }).webkitAudioContext;

    if (!AudioContextConstructor) return;

    try {
      const context = new AudioContextConstructor();
      const oscillator = context.createOscillator();
      const gain = context.createGain();

      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, context.currentTime);
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        0.08,
        context.currentTime + 0.015
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        context.currentTime + 0.16
      );

      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.17);

      oscillator.onended = () => {
        void context.close();
      };
    } catch {
      // Browsers may block audio until the user interacts with the page.
    }
  };

  const fetchNotifications = async (role: string) => {
    const { data, error } = await supabase
      .from('notifications')
      .select('*, notification_reads(read_at)')
      .or(`role_target.eq.${role},role_target.eq.ALL`)
      .order('created_at', { ascending: false })
      .limit(30);

    if (error) {
      console.error('Unable to fetch notifications:', error);
      return;
    }

    if (data) {
      setNotifications(data.map((notification) => ({
        ...notification,
        is_read: Array.isArray(notification.notification_reads)
          && notification.notification_reads.length > 0
      })) as NotificationRecord[]);
    }
  };

  // Authenticate the user and load their profile.
  useEffect(() => {
    let cancelled = false;

    const getUser = async () => {
      try {
        const {
          data: { user },
          error: authError
        } = await supabase.auth.getUser();



        if (cancelled) return;

        if (authError || !user) {
          router.replace('/login');
          return;
        }

        setUserId(user.id);

        // 1. Fetch Profile
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select(
            'role, company_id, is_platform_admin, sound_alerts, push_notifications'
          )
          .eq('id', user.id)
          .single();



        if (cancelled) return;

        if (profileError || !profile) {
          console.error(
            'Unable to load user profile:',
            profileError?.message
          );
          router.replace('/login');
          return;
        }

        // CRITICAL ACCESS CONTROL:
        // Platform Admins must never load tenant dashboard pages.
        // Redirect immediately, before fetching tenant data or notifications.


        const isPlatformAdmin =
  profile.is_platform_admin === true ||
  profile.role === 'Platform Admin';

if (isPlatformAdmin) {
  setIsPlatformAdmin(true);
  setUserRole('Platform Admin');
  window.location.replace('/platform');
  return;
}

        const role = profile.role || 'Unknown';

        setUserRole(role);
        setIsPlatformAdmin(false);

        setUserPreferences({
          sound_alerts: profile.sound_alerts !== false,
          push_notifications: profile.push_notifications !== false
        });

        // 2. Check tenant status through a narrowly scoped RPC.
        // Suspended tenants are intentionally blocked from selecting their
        // company row by RLS, so use the self-only status function.
        if (profile.company_id) {
          const {
            data: companyStatus,
            error: companyStatusError
          } = await supabase.rpc('get_my_company_status');

          if (cancelled) return;

          if (companyStatusError) {
            console.error(
              'Unable to verify company access status:',
              companyStatusError
            );
          }

          if (companyStatus === 'Suspended') {
            await supabase.auth.signOut();

            if (cancelled) return;

            alert(
              'Your company account has been suspended. Please contact support.'
            );

            window.location.replace('/login');
            return;
          }

          // 3. Fetch Company
          const { data: comp } = await supabase
            .from('companies')
            .select('name, logo_url, status')
            .eq('id', profile.company_id)
            .single();

          if (cancelled) return;

          if (comp) {
            if (comp.status === 'Suspended') {
              await supabase.auth.signOut();

              if (cancelled) return;

              alert(
                'Your company account has been suspended. Please contact support.'
              );

              window.location.replace('/login');
              return;
            }

            setCompanyId(profile.company_id || '');

            let displayLogo = '/icon-192.png';

            if (comp.logo_url) {
              if (comp.logo_url.startsWith('http')) {
                displayLogo = comp.logo_url;
              } else {
                const { data: signedData } = await supabase.storage
                  .from('shipment-documents')
                  .createSignedUrl(comp.logo_url, 3600);

                if (signedData?.signedUrl) {
                  displayLogo = signedData.signedUrl;
                }
              }
            }

            if (cancelled) return;

            setCompanyInfo({
              name: comp.name || 'LogiFlow',
              logo_url: displayLogo
            });
          }
        }

        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          setPushEnabled(true);
        }

        if (cancelled) return;

        await fetchNotifications(role);
      } catch (error) {
        console.error('Dashboard authentication error:', error);

        if (!cancelled) {
          router.replace('/login');
        }
      }
    };

    void getUser();

    return () => {
      cancelled = true;
    };
  }, [router]);

  // Realtime notifications
  useEffect(() => {
    if (userRole === 'Loading...' || !userId || isPlatformAdmin) return;

    const channel = supabase
      .channel(`notif-changes-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications'
        },
        (payload) => {
          if (
            payload.new.role_target !== userRole &&
            payload.new.role_target !== 'ALL'
          ) {
            return;
          }

          setNotifications((prev) => {
            const incoming = payload.new as NotificationRecord;

            return prev.some(
              (notification) => notification.id === incoming.id
            )
              ? prev
              : [incoming, ...prev];
          });

          if (preferencesRef.current.sound_alerts) {
            playNotificationSound();
          }

          if (preferencesRef.current.push_notifications) {
            toast(payload.new.title, {
              description: payload.new.message,
              duration: 10000,
              action: {
                label: 'View',
                onClick: () => {
                  if (
                    payload.new.shipment_awb &&
                    payload.new.shipment_awb !== 'null'
                  ) {
                    router.push(
                      `/dashboard/shipments/${encodeURIComponent(
                        payload.new.shipment_awb.trim()
                      )}`
                    );
                  }
                }
              }
            });
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userRole, userId, router, isPlatformAdmin]);

  // Poll notifications
  useEffect(() => {
    if (userRole === 'Loading...' || isPlatformAdmin) return;

    const pollNotifications = () => {
      if (
        navigator.onLine &&
        document.visibilityState === 'visible'
      ) {
        void fetchNotifications(userRole);
      }
    };

    const interval = setInterval(pollNotifications, 2 * 60 * 1000);

    document.addEventListener('visibilitychange', pollNotifications);

    return () => {
      clearInterval(interval);
      document.removeEventListener(
        'visibilitychange',
        pollNotifications
      );
    };
  }, [userRole, isPlatformAdmin]);

  // Check application version
  useEffect(() => {
    let currentVersion = '';

    const checkVersion = async () => {
      try {
        const res = await fetch('/api/version');
        const data = await res.json();

        if (!currentVersion) {
          currentVersion = data.version;
        } else if (currentVersion !== data.version) {
          toast.info('New Update Available', {
            description: 'Please refresh.',
            duration: Infinity,
            action: {
              label: 'Update',
              onClick: () => window.location.reload()
            }
          });
        }
      } catch {
        // Version check is non-critical.
      }
    };

    void checkVersion();

    const pollVersion = () => {
      if (document.visibilityState === 'visible') {
        void checkVersion();
      }
    };

    const interval = setInterval(pollVersion, 5 * 60 * 1000);

    document.addEventListener('visibilitychange', pollVersion);

    return () => {
      clearInterval(interval);
      document.removeEventListener(
        'visibilitychange',
        pollVersion
      );
    };
  }, []);

  // Online/offline handling
  useEffect(() => {
    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
if (userRole === 'Loading...' || isPlatformAdmin) return;

      void processQueue()
        .then((result) => {
          if (result.processed > 0) {
            toast.success(
              `${result.processed} offline comment${
                result.processed === 1 ? '' : 's'
              } synced.`
            );
          } else {
            toast.success('Connection restored.');
          }

          if (result.pending > 0) {
            toast.warning(
              `${result.pending} offline comment${
                result.pending === 1 ? '' : 's'
              } still need syncing.`
            );
          }

          if (result.discarded > 0) {
            toast.error(
              `${result.discarded} invalid offline item${
                result.discarded === 1 ? '' : 's'
              } were discarded.`
            );
          }
        })
        .catch(() => {
          toast.error(
            'Connection restored, but offline comments could not be synced.'
          );
        });
    };

    const handleOffline = () => {
      setIsOnline(false);
      toast.error('You are offline.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
}, [isPlatformAdmin, userRole]);

  useEffect(() => {
    setIsSidebarOpen(false);
  }, [pathname]);

  // Secondary route guard.
  useEffect(() => {
    if (userRole === 'Loading...' || !userId) return;

    if (
      isPlatformAdmin &&
      pathname.startsWith('/dashboard')
    ) {
      router.replace('/platform');
    }
  }, [isPlatformAdmin, pathname, router, userId, userRole]);

  const handleLogout = async () => {
    if (isLoggingOut) return;

    setIsLoggingOut(true);

    try {
      setOneSignalIdentityReady(false);

      if (typeof window !== 'undefined') {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
          };

          window.setTimeout(finish, 1500);
          const deferred = window.OneSignalDeferred ?? (window.OneSignalDeferred = []);
          deferred.push(async (OneSignal) => {
            try {
              await OneSignal.logout();
            } catch (error) {
              console.warn('OneSignal logout did not complete:', error);
            } finally {
              finish();
            }
          });
        });
      }

      const { error } = await supabase.auth.signOut();

      if (error) throw error;

      window.location.replace('/login');
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Unable to sign out. Please try again.'
      );

      setIsLoggingOut(false);
    }
  };

  const markAsRead = async (id: string) => {
    if (!userId) return;

    const { error } = await supabase
      .from('notification_reads')
      .insert({ notification_id: id, user_id: userId });

    if (error && error.code !== '23505') {
      console.error('Notification acknowledgement failed:', error);
      toast.error(
        'Unable to mark this notification as read. Please try again.'
      );
      return;
    }

    setNotifications((current) =>
      current.map((notification) =>
        notification.id === id
          ? { ...notification, is_read: true }
          : notification
      )
    );
  };

  const requestPushPermission = async () => {
    if (typeof window !== 'undefined') {
      const oneSignalDeferred =
        window.OneSignalDeferred ?? (window.OneSignalDeferred = []);

      oneSignalDeferred.push(async (OneSignal) => {
        await OneSignal.Notifications.requestPermission();

        if (Notification.permission === 'granted') {
          setPushEnabled(true);
          toast.success('Push enabled!');
        }
      });
    }
  };

  const unreadCount = notifications.filter(
    (notification) => !notification.is_read
  ).length;

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      'setAppBadge' in navigator
    ) {
      if (unreadCount > 0) {
        navigator.setAppBadge(unreadCount).catch(() => {});
      } else {
        navigator.clearAppBadge().catch(() => {});
      }
    }
  }, [unreadCount]);

  // Keep tenant page content hidden while authentication is loading.
  if (userRole === 'Loading...') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading workspace...
      </div>
    );
  }

  // Never render tenant dashboard content for Platform Admins.
  if (
    isPlatformAdmin &&
    pathname.startsWith('/dashboard')
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Redirecting to platform dashboard...
      </div>
    );
  }

  return (
    <div className="flex h-screen h-dvh min-w-0 overflow-hidden bg-slate-50 font-sans">
      <Toaster
        position="top-right"
        richColors
        theme="light"
        closeButton
      />

      {isSidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation menu"
          className="fixed inset-0 z-40 bg-slate-950/30 md:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      <aside
        id="dashboard-sidebar"
        aria-label="Workspace navigation"
        className={`fixed inset-y-0 left-0 z-50 w-72 shrink-0 bg-white border-r border-slate-200/60 flex flex-col transform transition-transform duration-300 ease-in-out ${
          isSidebarOpen
            ? 'translate-x-0'
            : '-translate-x-full'
        } md:relative md:translate-x-0 shadow-[4px_0_24px_rgba(0,0,0,0.02)]`}
      >
        <div className="p-6 border-b border-slate-100 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <Image
              src={companyInfo.logo_url || '/icon-192.png'}
              alt={`${companyInfo.name} logo`}
              width={40}
              height={40}
              unoptimized
              className="w-10 h-10 rounded-xl shadow-md object-contain bg-white"
              onError={(event) => {
                event.currentTarget.src = '/icon-192.png';
              }}
            />

            <div>
              <h1 className="text-lg font-bold text-slate-900 tracking-tight truncate max-w-37.5">
                {companyInfo.name}
              </h1>

              <div className="flex items-center gap-1 mt-1">
                <p className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full inline-block uppercase tracking-wider">
                  {userRole}
                </p>

                {isPlatformAdmin && (
                  <ShieldCheck
                    size={14}
                    className="text-emerald-500"
                  />
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close navigation menu"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 md:hidden"
            onClick={() => setIsSidebarOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        <nav className="flex-1 p-4 space-y-1.5 overflow-y-auto">
          {!isPlatformAdmin && (
            <>
              <Link
                data-tour="my-work"
                href="/dashboard/my-work"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                  pathname.includes('/dashboard/my-work')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <BriefcaseBusiness size={18} />
                My Work
              </Link>

              <Link
                href="/dashboard/overview"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                  pathname.includes('/dashboard/overview')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <LayoutDashboard size={18} />
                Overview
              </Link>

              {(userRole === 'Customer Service' ||
                userRole === 'Super Admin' ||
                userRole === 'Freight') && (
                <Link
                  data-tour="register"
                  href="/dashboard/register"
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                    pathname === '/dashboard/register'
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <PlusCircle size={18} />
                  Register
                </Link>
              )}

              <Link
                data-tour="my-alerts"
                href="/dashboard/notification-preferences"
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${
                  pathname.includes('/dashboard/notification-preferences')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <BellRing size={18} />
                My Alerts
              </Link>

              <Link
                data-tour="shipments"
                href="/dashboard/shipments"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                  pathname.includes('/dashboard/shipments')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Package size={18} />
                Shipments
              </Link>

              {(userRole === 'Finance' ||
                userRole === 'Super Admin') && (
                <Link
                  data-tour="reports"
                  href="/dashboard/reports"
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                    pathname.includes('/dashboard/reports')
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <BarChart3 size={18} />
                  Reports
                </Link>
              )}

              {(userRole === 'Finance' ||
                userRole === 'Super Admin') && (
                <Link
                  data-tour="clients"
                  href="/dashboard/clients"
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                    pathname.includes('/dashboard/clients')
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Users size={18} />
                  Clients
                </Link>
              )}

              {userRole === 'Super Admin' && (
                <>
                  <p className="px-3 text-xs font-bold text-slate-400 uppercase tracking-wider mb-2 mt-6">
                    Company Admin
                  </p>

                  <Link
                    href="/dashboard/workflow-settings"
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                      pathname.includes('/dashboard/workflow-settings')
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Workflow size={18} />
                    Workflow & Notifications
                  </Link>

                  <Link
                    data-tour="employees"
                    href="/dashboard/employees"
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                      pathname.includes('/dashboard/employees')
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Users size={18} />
                    Employees
                  </Link>

                  <Link
                    data-tour="company-settings"
                    href="/dashboard/settings"
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                      pathname.includes('/dashboard/settings')
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Settings size={18} />
                    Company Settings
                  </Link>

                  <Link
                    data-tour="audit-logs"
                    href="/dashboard/audit-logs"
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                      pathname.includes('/dashboard/audit-logs')
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <ShieldCheck size={18} />
                    Audit Logs
                  </Link>
                </>
              )}
            </>
          )}

          {/* PLATFORM ADMIN MENU */}
          {isPlatformAdmin && (
            <>
              <p className="px-3 text-xs font-bold text-emerald-600 uppercase tracking-wider mb-2 mt-6">
                Platform Admin
              </p>

              <Link
                href="/platform"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm ${
                  pathname.includes('/platform')
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <ShieldCheck size={18} />
                SaaS Dashboard
              </Link>
            </>
          )}
        </nav>

        <div className="p-4 border-t border-slate-100">
          <button
            type="button"
            onClick={handleLogout}
            disabled={isLoggingOut}
            aria-busy={isLoggingOut}
            className="flex items-center justify-center gap-2 p-2.5 w-full text-slate-600 hover:text-red-600 hover:bg-red-50 rounded-xl font-medium text-sm disabled:cursor-wait disabled:opacity-60"
          >
            {isLoggingOut ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <LogOut size={16} />
            )}
            {isLoggingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>

      <div className="flex h-screen h-dvh min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="bg-white/70 backdrop-blur-xl border-b border-slate-200/60 p-4 sticky top-0 z-30 flex items-center justify-between">
          <button
            type="button"
            aria-label="Open navigation menu"
            aria-expanded={isSidebarOpen}
            aria-controls="dashboard-sidebar"
            onClick={() => setIsSidebarOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
          >
            <Menu size={20} />
          </button>

          <div className="flex items-center gap-3 ml-auto">
            <OnboardingTour userId={userId} role={userRole} />
            {!isOnline && (
              <div className="flex items-center gap-2 bg-red-50 text-red-600 px-3 py-1.5 rounded-xl text-sm font-semibold animate-pulse">
                <WifiOff size={16} />
                Offline
              </div>
            )}

            {!pushEnabled && isOnline && userPreferences.push_notifications && (
              <button
                type="button"
                onClick={requestPushPermission}
                className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold shadow-md animate-bounce"
              >
                <BellRing size={16} className="inline mr-1" />
                Enable Alerts
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                data-tour="notifications"
                aria-label="Toggle notifications"
                aria-expanded={showNotifications}
                aria-controls="notification-panel"
                onClick={() => setShowNotifications(!showNotifications)}
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-xl relative border border-slate-200"
              >
                <Bell size={20} />

                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-5 h-5 flex items-center justify-center rounded-full border-2 border-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div
                  id="notification-panel"
                  role="region"
                  aria-label="Notifications"
                  className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-2rem))] bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden"
                >
                  <div className="p-4 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
                    <h3 className="font-bold">Alerts</h3>

                    <button
                      type="button"
                      aria-label="Close notifications"
                      onClick={() => setShowNotifications(false)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="max-h-100 overflow-y-auto">
                    {notifications.length === 0 && (
                      <p className="p-4 text-center text-slate-500 text-sm">
                        No notifications.
                      </p>
                    )}

                    {notifications.map((notification) => (
                      <button
                        type="button"
                        key={notification.id}
                        onClick={() => {
                          void markAsRead(notification.id);

                          if (
                            notification.shipment_awb &&
                            notification.shipment_awb !== 'null'
                          ) {
                            router.push(
                              `/dashboard/shipments/${encodeURIComponent(
                                notification.shipment_awb.trim()
                              )}`
                            );
                          }

                          setShowNotifications(false);
                        }}
                        className={`block w-full border-b p-4 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 ${
                          !notification.is_read
                            ? 'bg-indigo-50/50'
                            : ''
                        }`}
                      >
                        <p
                          className={`text-sm ${
                            !notification.is_read ? 'font-bold' : ''
                          }`}
                        >
                          {notification.title}
                        </p>

                        <p className="text-xs text-slate-500">
                          {notification.message}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-auto p-4 md:p-8">
          <div className="mx-auto w-full min-w-0 max-w-7xl">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

export default function DashboardLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="p-10 text-center">
          Loading...
        </div>
      }
    >
      <DashboardContent>{children}</DashboardContent>
    </Suspense>
  );
}
