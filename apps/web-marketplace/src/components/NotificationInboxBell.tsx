'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  ExternalLink,
  Mail,
  MessageCircle,
  Radio,
  ShieldAlert,
  Webhook,
  X,
} from 'lucide-react';
import type {
  LocaleCode,
  NotificationChannelDelivery,
  PlatformNotificationRecord,
  UserSession,
} from '@trucker-os/shared-contracts';

interface NotificationInboxBellProps {
  locale: LocaleCode;
  user: UserSession | null;
  t: (en: string, ar: string) => string;
}

function formatShortTime(iso: string, locale: LocaleCode): string {
  try {
    return new Date(iso).toLocaleString(locale === 'ar' ? 'ar-YE' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function deliveryStatusTone(status: NotificationChannelDelivery['status']): string {
  if (status === 'DELIVERED' || status === 'SENT' || status === 'FALLBACK_SENT') {
    return 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10';
  }
  if (status === 'FAILED') {
    return 'text-rose-400 border-rose-500/30 bg-rose-500/10';
  }
  return 'text-amber-400 border-amber-500/30 bg-amber-500/10';
}

function deliveryStatusLabel(
  status: NotificationChannelDelivery['status'],
  locale: LocaleCode
): string {
  const map: Record<NotificationChannelDelivery['status'], { en: string; ar: string }> = {
    QUEUED: { en: 'Queued', ar: 'بالانتظار' },
    SENT: { en: 'Sent', ar: 'مُرسل' },
    DELIVERED: { en: 'Delivered', ar: 'تم التسليم' },
    FALLBACK_SENT: { en: 'Fallback Sent', ar: 'مُرسل احتياطي' },
    SANDBOX_LOGGED: { en: 'Logged', ar: 'مسجّل' },
    FAILED: { en: 'Failed', ar: 'فشل' },
    SKIPPED: { en: 'Skipped', ar: 'متخطى' },
  };
  const entry = map[status] || { en: status, ar: status };
  return locale === 'ar' ? entry.ar : entry.en;
}

export function NotificationInboxBell({ locale, user, t }: NotificationInboxBellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'ALL' | 'UNREAD' | 'HIGH'>('ALL');
  const [notifications, setNotifications] = useState<PlatformNotificationRecord[]>([]);
  const [readerKey, setReaderKey] = useState<string>(user?.id || 'guest');
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const fetchNotificationsRef = useRef<() => Promise<void>>(async () => {});

  const authHeaders = useCallback((): HeadersInit => {
    const token =
      typeof window !== 'undefined' ? window.localStorage.getItem('trucker_access_token') : null;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'TruckerOS',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v2/notifications', {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        notifications: PlatformNotificationRecord[];
        unreadCount: number;
        readerKey: string;
      };
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
      setReaderKey(data.readerKey || user?.id || 'guest');
    } catch {
      // Non-blocking
    } finally {
      setLoading(false);
    }
  }, [authHeaders, user?.id]);

  useEffect(() => {
    fetchNotificationsRef.current = fetchNotifications;
  }, [fetchNotifications]);

  useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications, user?.id, user?.active_role]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Live SSE real-time push with exponential backoff & polling fallback on connection reset
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let disposed = false;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let failureCount = 0;

    const clearReconnectTimer = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (disposed || pollTimer) return;
      pollTimer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void fetchNotificationsRef.current();
        }
      }, 20_000);
    };

    const closeEventSource = () => {
      if (es) {
        es.close();
        es = null;
      }
    };

    const scheduleReconnect = (delayMs: number) => {
      if (disposed || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!disposed) connect();
      }, delayMs);
    };

    const connect = () => {
      if (disposed) return;
      if (typeof EventSource === 'undefined') {
        startPolling();
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        startPolling();
        return;
      }

      closeEventSource();
      const source = new EventSource('/api/v2/notifications/stream');
      es = source;

      const handleHealthy = () => {
        failureCount = 0;
        stopPolling();
      };

      source.addEventListener('open', handleHealthy);
      source.addEventListener('connected', handleHealthy);

      source.addEventListener('notification:created', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as {
            notification?: PlatformNotificationRecord;
          };
          const incoming = parsed.notification;
          if (!incoming) return;
          setNotifications((prev) => {
            if (prev.some((n) => n.id === incoming.id)) return prev;
            return [incoming, ...prev].slice(0, 60);
          });
          setUnreadCount((c) => c + 1);
        } catch {
          // Ignore malformed frame
        }
      });

      source.addEventListener('notification:updated', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as {
            notification?: PlatformNotificationRecord;
          };
          const updated = parsed.notification;
          if (!updated) return;
          setNotifications((prev) =>
            prev.map((n) => (n.id === updated.id ? { ...n, ...updated } : n))
          );
        } catch {
          // Ignore malformed frame
        }
      });

      source.addEventListener('notification:read-all', () => {
        void fetchNotificationsRef.current();
      });

      source.addEventListener('reconnect', () => {
        if (disposed) return;
        closeEventSource();
        failureCount = 0;
        void fetchNotificationsRef.current();
        scheduleReconnect(3_000);
      });

      source.onerror = () => {
        if (disposed) return;
        closeEventSource();
        failureCount += 1;
        startPolling();
        const backoffMs = Math.min(60_000, 5_000 * 2 ** Math.min(failureCount - 1, 4));
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          scheduleReconnect(backoffMs);
        }
      };
    };

    const onVisibilityChange = () => {
      if (disposed || document.visibilityState !== 'visible') return;
      if (!es && !reconnectTimer) {
        void fetchNotificationsRef.current();
        connect();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    connect();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearReconnectTimer();
      stopPolling();
      closeEventSource();
    };
  }, []);

  const markOneRead = async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === id && !n.readByUserIds.includes(readerKey)
          ? { ...n, readByUserIds: [...n.readByUserIds, readerKey] }
          : n
      )
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
    await fetch('/api/v2/notifications/read', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      body: JSON.stringify({ notification_id: id }),
    }).catch(() => {});
  };

  const markAllRead = async () => {
    setNotifications((prev) =>
      prev.map((n) =>
        n.readByUserIds.includes(readerKey)
          ? n
          : { ...n, readByUserIds: [...n.readByUserIds, readerKey] }
      )
    );
    setUnreadCount(0);
    await fetch('/api/v2/notifications/read-all', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(),
      body: JSON.stringify({}),
    }).catch(() => {});
  };

  const filteredItems = useMemo(() => {
    return notifications.filter((n) => {
      const isUnread = !n.readByUserIds.includes(readerKey);
      if (filter === 'UNREAD') return isUnread;
      if (filter === 'HIGH') return n.priority === 'HIGH' || n.priority === 'CRITICAL';
      return true;
    });
  }, [notifications, filter, readerKey]);

  const handleOpenNotificationSource = async (
    item: PlatformNotificationRecord,
    isUnread: boolean
  ) => {
    if (isUnread) {
      void markOneRead(item.id);
    }
    setOpen(false);
    const targetHref = (item.source?.href || item.deepLink || '/').trim() || '/';
    const sourceDetail = {
      ...(item.source || {}),
      href: targetHref,
      operationId: item.source?.operationId || item.operationId,
    };

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('trucker:open-notification-source', { detail: sourceDetail })
      );
    }

    const targetPathOnly = targetHref.split('?')[0].split('#')[0];
    router.push(targetHref);
    if (pathname === targetPathOnly && typeof window !== 'undefined') {
      // Re-dispatch after router updates query/hash for same-page tab/thread focus
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('trucker:open-notification-source', { detail: sourceDetail })
        );
      }, 80);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void fetchNotifications();
        }}
        aria-label={t('Open Notifications Inbox', 'فتح صندوق الإشعارات')}
        className="relative p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--glass-input-bg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer hover:border-amber-500/60 transition-colors"
      >
        <Bell className="w-4 h-4 text-amber-500 shrink-0" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white font-mono tabular-nums text-[10px] font-extrabold inline-flex items-center justify-center shadow-sm">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Soft UI Slide-Over Notification Inbox Drawer */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('Notifications Inbox', 'صندوق الإشعارات')}
          className="fixed inset-0 z-[85] flex justify-end bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md h-full soft-drawer border-s border-[var(--border-subtle)] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-4 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
              <div>
                <div className="flex items-center gap-2 font-extrabold text-sm">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                    <Bell className="w-3.5 h-3.5 text-amber-500" />
                  </div>
                  <span>{t('Notification Center', 'مركز الإشعارات')}</span>
                </div>
                <div className="text-[11px] theme-muted font-mono tabular-nums mt-1">
                  {unreadCount} {t('unread', 'غير مقروء')} · {t('In-App · WhatsApp · Email', 'داخل المنصة · واتساب · بريد')}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] hover:border-amber-500/60 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <CheckCheck className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{t('Read all', 'قراءة الكل')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t('Close notifications', 'إغلاق الإشعارات')}
                  className="p-1.5 rounded-xl hover:bg-amber-500/15 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', en: 'All', ar: 'الكل' },
                    { id: 'UNREAD', en: 'Unread', ar: 'غير مقروء' },
                    { id: 'HIGH', en: 'Priority', ar: 'أولوية قصوى' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-xl font-bold cursor-pointer transition-colors ${
                      filter === tab.id
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : 'border border-[var(--border-subtle)] theme-muted hover:text-[var(--text-primary)] hover:border-amber-500/40'
                    }`}
                  >
                    {locale === 'ar' ? tab.ar : tab.en}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] theme-muted tabular-nums">
                {filteredItems.length}
              </span>
            </div>

            {/* Single Soft-Scroll Notification List */}
            <div className="soft-scroll flex-1 overflow-y-auto p-3 space-y-2">
              {loading && notifications.length === 0 ? (
                <div className="space-y-2.5 p-1">
                  {[1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-2 animate-pulse"
                    >
                      <div className="h-3.5 w-2/3 rounded bg-slate-500/20" />
                      <div className="h-3 w-full rounded bg-slate-500/15" />
                      <div className="h-2.5 w-1/3 rounded bg-slate-500/10" />
                    </div>
                  ))}
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center">
                    <Bell className="w-5 h-5 text-amber-500" />
                  </div>
                  <div className="text-sm font-bold">
                    {t('All caught up', 'لا توجد إشعارات جديدة')}
                  </div>
                  <p className="text-xs theme-muted leading-relaxed">
                    {t(
                      'Geofence arrivals, bids, ePOD uploads, chat messages, and settlements appear here live.',
                      'تظهر هنا تنبيهات السياج الجغرافي والعروض وإثباتات التسليم والمحادثات والتسويات فوراً.'
                    )}
                  </p>
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isUnread = !item.readByUserIds.includes(readerKey);
                  const isCritical = item.priority === 'CRITICAL';
                  const isHigh = item.priority === 'HIGH';

                  return (
                    <div
                      key={item.id}
                      className={`soft-row rounded-xl border p-3.5 space-y-2 transition-all ${
                        isUnread
                          ? 'border-amber-500/30 bg-amber-500/7'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-card)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {isCritical ? (
                            <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                          ) : isHigh ? (
                            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          ) : (
                            <Radio className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold leading-snug">
                              {locale === 'ar' ? item.titleAr : item.titleEn}
                            </div>
                            <p className="text-xs theme-muted mt-0.5 leading-relaxed">
                              {locale === 'ar' ? item.bodyAr : item.bodyEn}
                            </p>
                          </div>
                        </div>
                        {isUnread && (
                          <span
                            className="w-2 h-2 rounded-full bg-amber-500 shrink-0 mt-1.5"
                            title={t('Unread', 'غير مقروء')}
                          />
                        )}
                      </div>

                      <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]/60 text-[11px] theme-muted">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                            <span>{formatShortTime(item.createdAt, locale)}</span>
                            {(item.source?.labelEn || item.source?.labelAr) && (
                              <>
                                <span>·</span>
                                <span className="px-1.5 py-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-400 font-sans font-semibold text-[10px]">
                                  {locale === 'ar'
                                    ? item.source.labelAr || item.source.labelEn
                                    : item.source.labelEn || item.source.labelAr}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-2.5">
                            {isUnread && (
                              <button
                                type="button"
                                onClick={() => void markOneRead(item.id)}
                                className="text-amber-500 hover:underline font-semibold cursor-pointer"
                              >
                                {t('Mark read', 'تمت القراءة')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleOpenNotificationSource(item, isUnread)}
                              className="text-[var(--text-primary)] hover:text-amber-500 font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <span>{t('Open', 'فتح')}</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {/* Channel Delivery Status Badges */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(item.channelDeliveries && item.channelDeliveries.length > 0
                            ? item.channelDeliveries
                            : item.channelsDispatched.map(
                                (ch): NotificationChannelDelivery => ({
                                  channel: ch,
                                  status: 'DELIVERED',
                                  provider: 'TRUCKER_IN_APP',
                                  updatedAt: item.createdAt,
                                })
                              )
                          ).map((del) => (
                            <span
                              key={`${item.id}-${del.channel}`}
                              title={`${del.channel} · ${del.provider}${del.destination ? ` (${del.destination})` : ''}${del.errorDetail ? ` — ${del.errorDetail}` : ''}`}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-mono ${deliveryStatusTone(del.status)}`}
                            >
                              {del.channel === 'WHATSAPP' && <MessageCircle className="w-2.5 h-2.5" />}
                              {del.channel === 'EMAIL' && <Mail className="w-2.5 h-2.5" />}
                              {del.channel === 'WEBHOOK' && <Webhook className="w-2.5 h-2.5" />}
                              <span>{del.channel}</span>
                              <span className="opacity-80">
                                · {deliveryStatusLabel(del.status, locale)}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
