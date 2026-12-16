'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Compass,
  Crown,
  FileCheck2,
  Gavel,
  HeartHandshake,
  LayoutDashboard,
  Lock,
  Menu,
  Package,
  Pin,
  PinOff,
  ShieldCheck,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { useTrucker } from '@/context/TruckerContext';
import { canSeePortalPath, getPortalRoleLabel } from '../lib/portalVisibility';
import { PortalStepGuideBanner } from './SelfGuidedJourneyBar';

export interface PortalNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: string | number;
  group?: string;
}

export interface PortalBreadcrumb {
  label: string;
  href?: string;
}

interface PortalSidebarShellProps {
  portalId:
    | 'shipper-portal'
    | 'ngo-portal'
    | 'customs-portal'
    | 'procurement-portal'
    | 'tenders-portal'
    | 'truck-portal'
    | 'truck-admin'
    | 'shipper-admin'
    | 'platform-admin'
    | 'super-admin';
  portalTitle: string;
  portalSubtitle?: string;
  portalIcon: React.ReactNode;
  navItems: PortalNavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  breadcrumbs?: PortalBreadcrumb[];
  headerActions?: React.ReactNode;
  sidebarFooter?: React.ReactNode;
  children: React.ReactNode;
}

const ALL_PORTALS = [
  {
    id: 'shipper-portal',
    href: '/shipper-portal',
    en: 'Shipper Portal',
    ar: 'بوابة الشاحن',
    icon: Package,
  },
  {
    id: 'ngo-portal',
    href: '/ngo-portal',
    en: 'UN / NGO Portal',
    ar: 'بوابة المنظمات والإغاثة',
    icon: HeartHandshake,
  },
  {
    id: 'customs-portal',
    href: '/customs-portal',
    en: 'Customs Portal',
    ar: 'بوابة التخليص الجمركي',
    icon: FileCheck2,
  },
  {
    id: 'truck-portal',
    href: '/truck-portal',
    en: 'Trucker Portal',
    ar: 'بوابة الناقل',
    icon: Truck,
  },
  {
    id: 'truck-admin',
    href: '/truck-admin',
    en: 'Fleet Admin',
    ar: 'إدارة الأسطول',
    icon: Truck,
  },
  {
    id: 'shipper-admin',
    href: '/shipper-admin',
    en: 'Shipper Admin',
    ar: 'إدارة الشاحنين',
    icon: Building2,
  },
  {
    id: 'platform-admin',
    href: '/platform-admin',
    en: 'Platform Ops',
    ar: 'عمليات المنصة',
    icon: ShieldCheck,
  },
  {
    id: 'super-admin',
    href: '/super-admin',
    en: 'Super Admin',
    ar: 'الإدارة العليا',
    icon: Crown,
  },
] as const;

const PIN_OPEN_STORAGE_KEY = 'trucker_os_sidebar_pinned_open';
const PINNED_PORTALS_STORAGE_KEY = 'trucker_os_pinned_portals';
const HOVER_CLOSE_DELAY_MS = 200;

export function PortalSidebarShell({
  portalId,
  portalTitle,
  portalSubtitle,
  portalIcon,
  navItems,
  activeTab,
  onSelectTab,
  breadcrumbs,
  headerActions,
  sidebarFooter,
  children,
}: PortalSidebarShellProps) {
  const { isAr, t, user } = useTrucker();
  const pathname = usePathname();

  // Default desktop behavior: unpinned icon rail that auto-expands on hover/focus
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pinnedPortalIds, setPinnedPortalIds] = useState<string[]>([
    'shipper-portal',
    'truck-portal',
  ]);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const handleRailEnter = useCallback(() => {
    clearCloseTimer();
    setHovered(true);
  }, [clearCloseTimer]);

  const handleRailLeave = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setHovered(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    try {
      const savedPinOpen = window.localStorage.getItem(PIN_OPEN_STORAGE_KEY);
      if (savedPinOpen === '1') setPinnedOpen(true);
      const savedPins = window.localStorage.getItem(PINNED_PORTALS_STORAGE_KEY);
      if (savedPins) {
        const parsed = JSON.parse(savedPins) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) setPinnedPortalIds(parsed);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  // Deep-link source navigation: sync URL ?tab= / ?section= and live notification source events
  useEffect(() => {
    if (typeof window === 'undefined' || navItems.length === 0) return;

    const matchTabId = (candidate?: string | null): string | null => {
      if (!candidate) return null;
      const norm = candidate.trim().toLowerCase();
      if (!norm) return null;
      const found = navItems.find(
        (item) =>
          item.id.toLowerCase() === norm ||
          item.id.toLowerCase().replace(/[_-]+/g, '') === norm.replace(/[_-]+/g, '')
      );
      return found ? found.id : null;
    };

    const syncFromUrl = () => {
      try {
        const sp = new URLSearchParams(window.location.search);
        const requested = matchTabId(sp.get('tab')) || matchTabId(sp.get('section'));
        if (requested && requested !== activeTab) {
          onSelectTab(requested);
        }
      } catch {
        // Ignore malformed URL params
      }
    };

    syncFromUrl();

    const onSourceEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        portal?: string;
        tab?: string;
        section?: string;
        href?: string;
      }>).detail;
      if (!detail) return;
      if (detail.portal && detail.portal !== portalId && !pathname?.includes(detail.portal)) {
        return;
      }
      let targetTab = matchTabId(detail.tab) || matchTabId(detail.section);
      if (!targetTab && detail.href && detail.href.includes('?')) {
        try {
          const qs = detail.href.split('?')[1].split('#')[0];
          const sp = new URLSearchParams(qs);
          targetTab = matchTabId(sp.get('tab')) || matchTabId(sp.get('section'));
        } catch {
          // Ignore parse errors
        }
      }
      if (targetTab) {
        onSelectTab(targetTab);
      }
    };

    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('trucker:open-notification-source', onSourceEvent);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('trucker:open-notification-source', onSourceEvent);
    };
  }, [activeTab, navItems, onSelectTab, pathname, portalId]);

  function togglePinnedOpen() {
    setPinnedOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PIN_OPEN_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      if (!next) {
        clearCloseTimer();
      }
      return next;
    });
  }

  function togglePinPortal(id: string) {
    setPinnedPortalIds((prev) => {
      const next = prev.includes(id) ? prev.filter((p) => p !== id) : [id, ...prev].slice(0, 4);
      try {
        window.localStorage.setItem(PINNED_PORTALS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  const isDesktopExpanded = pinnedOpen || hovered || focusWithin;
  const isFloatingExpanded = !pinnedOpen && isDesktopExpanded;

  const activeItem = navItems.find((item) => item.id === activeTab);
  const authorizedPortals = ALL_PORTALS.filter((p) => canSeePortalPath(p.href, user));
  const pinnedPortals = authorizedPortals.filter((p) => pinnedPortalIds.includes(p.id));

  const renderSidebarBody = (isCompact: boolean, isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full w-full">
      {/* Portal Identity & Pin/Lock Open Header */}
      <div
        className={`flex items-center border-b border-[var(--border-subtle)] shrink-0 h-[62px] transition-all duration-200 ${
          isCompact ? 'justify-center px-2' : 'justify-between gap-2 px-3.5'
        }`}
      >
        <div className={`flex items-center gap-2.5 min-w-0 ${isCompact ? 'justify-center' : ''}`}>
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
            {portalIcon}
          </div>
          {!isCompact && (
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                {portalTitle}
              </div>
              {portalSubtitle && (
                <div className="text-[11px] theme-muted truncate">{portalSubtitle}</div>
              )}
            </div>
          )}
        </div>

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label={t('Close sidebar', 'إغلاق القائمة الجانبية')}
            className="p-1.5 rounded-lg hover:bg-amber-500/15 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          !isCompact && (
            <button
              type="button"
              onClick={togglePinnedOpen}
              aria-pressed={pinnedOpen}
              title={
                pinnedOpen
                  ? t('Unpin sidebar (auto-collapse on leave)', 'إلغاء التثبيت (إغلاق تلقائي عند مغادرة المؤشر)')
                  : t('Pin sidebar open', 'تثبيت القائمة مفتوحة')
              }
              aria-label={
                pinnedOpen
                  ? t('Unpin sidebar', 'إلغاء تثبيت القائمة')
                  : t('Pin sidebar open', 'تثبيت القائمة مفتوحة')
              }
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
                pinnedOpen
                  ? 'bg-amber-500/16 border-amber-500/40 text-amber-500'
                  : 'border-transparent text-[var(--text-secondary)] hover:bg-amber-500/12 hover:text-amber-500'
              }`}
            >
              {pinnedOpen ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            </button>
          )
        )}
      </div>

      {/* Scrollable Navigation Sections (single soft-scroll container) */}
      <div className="soft-scroll flex-1 overflow-y-auto overflow-x-hidden px-2 py-3 space-y-5">
        {/* Section 1: Workspace Views */}
        <div>
          {!isCompact && (
            <div className="px-2.5 mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider theme-muted">
              <span className="truncate">{t('Workspace Sections', 'أقسام البوابة')}</span>
              {!isMobileDrawer && (
                <span className="font-mono text-[9px] opacity-75">
                  {pinnedOpen ? t('LOCKED', 'مثبّت') : t('AUTO', 'تلقائي')}
                </span>
              )}
            </div>
          )}
          <nav aria-label={portalTitle} className="space-y-1">
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={isCompact ? item.label : undefined}
                  onClick={() => {
                    onSelectTab(item.id);
                    if (isMobileDrawer) setMobileOpen(false);
                  }}
                  className={`relative w-full flex items-center ${
                    isCompact
                      ? 'justify-center px-2 py-2.5'
                      : 'justify-between gap-2.5 px-3 py-2.5'
                  } rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-amber-500/16 text-amber-500 border border-amber-500/35 shadow-xs'
                      : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-amber-500/8'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className={`shrink-0 ${active ? 'text-amber-500' : ''}`}>
                      {item.icon}
                    </span>
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </span>
                  {!isCompact && item.badge !== undefined && item.badge !== '' && (
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md shrink-0 ${
                        active
                          ? 'bg-amber-500 text-slate-950 font-extrabold'
                          : 'bg-slate-500/15 text-[var(--text-secondary)]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                  {isCompact && item.badge !== undefined && Number(item.badge) > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 end-1.5 w-1.5 h-1.5 rounded-full bg-amber-500"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Section 2: Pinned Portals */}
        {!isCompact && pinnedPortals.length > 0 && (
          <div>
            <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider theme-muted flex items-center gap-1">
              <Pin className="w-3 h-3 text-amber-500" />
              <span className="truncate">{t('Pinned Portals', 'البوابات المثبتة')}</span>
            </div>
            <div className="space-y-1">
              {pinnedPortals.map((p) => {
                const Icon = p.icon;
                const isCurrent = p.id === portalId || pathname.startsWith(p.href);
                const roleLabel = getPortalRoleLabel(p.href, user);
                const labelText = isAr ? (roleLabel?.ar ?? p.ar) : (roleLabel?.en ?? p.en);
                return (
                  <Link
                    key={`pin-${p.id}`}
                    href={p.href}
                    onClick={() => isMobileDrawer && setMobileOpen(false)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                      isCurrent
                        ? 'bg-amber-500/10 text-amber-500'
                        : 'theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/6'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{labelText}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {/* Unified Sovereign Tenant Workspace Quick-Links */}
        {!isCompact && user?.tenant_slug && user.tenant_slug.toLowerCase() !== 'platform-root' && (
          <div>
            <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider theme-muted flex items-center gap-1">
              <Building2 className="w-3 h-3 text-amber-500" />
              <span className="truncate">{t('Tenant Admin Panel', 'لوحة إدارة المؤسسة')}</span>
            </div>
            <div className="space-y-1">
              {[
                { section: 'overview', en: 'Unified Admin Overview', ar: 'لوحة التحكم الموحدة', icon: LayoutDashboard },
                { section: 'tenders', en: 'Tenant Tendering', ar: 'المناقصات والعطاءات', icon: Gavel },
                { section: 'procurement', en: 'Tenant Procurement', ar: 'المشتريات والإمداد', icon: ClipboardList },
              ].map((entry) => {
                const EntryIcon = entry.icon;
                return (
                  <a
                    key={`tenant-sec-${entry.section}`}
                    href={`https://${(user.tenant_slug || '').toLowerCase()}.trucker-ye.online/portal?section=${entry.section}`}
                    onClick={() => isMobileDrawer && setMobileOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap theme-muted hover:text-[var(--text-primary)] hover:bg-amber-500/8"
                  >
                    <EntryIcon className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                    <span className="truncate">{t(entry.en, entry.ar)}</span>
                  </a>
                );
              })}
            </div>
          </div>
        )}

        {/* Section 3: Cross-Portal / HYBRID Switcher */}
        <div>
          {!isCompact && (
            <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider theme-muted">
              {t('Switch Portal', 'تبديل البوابات')}
            </div>
          )}
          <div className="space-y-1">
            {authorizedPortals.map((p) => {
              const Icon = p.icon;
              const isCurrent = p.id === portalId || pathname.startsWith(p.href);
              const isPinned = pinnedPortalIds.includes(p.id);
              const roleLabel = getPortalRoleLabel(p.href, user);
              const labelText = isAr ? (roleLabel?.ar ?? p.ar) : (roleLabel?.en ?? p.en);
              return (
                <div
                  key={p.id}
                  className={`group flex items-center rounded-xl transition-colors ${
                    isCurrent
                      ? 'bg-slate-500/12 text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-amber-500/6 hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Link
                    href={p.href}
                    prefetch={false}
                    title={isCompact ? labelText : undefined}
                    onClick={() => isMobileDrawer && setMobileOpen(false)}
                    className={`flex-1 flex items-center min-w-0 whitespace-nowrap ${
                      isCompact ? 'justify-center p-2.5' : 'gap-2.5 px-3 py-2'
                    } text-xs font-semibold`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${isCurrent ? 'text-amber-500' : ''}`}
                    />
                    {!isCompact && <span className="truncate">{labelText}</span>}
                  </Link>
                  {!isCompact && (
                    <button
                      type="button"
                      onClick={() => togglePinPortal(p.id)}
                      title={
                        isPinned ? t('Unpin', 'إلغاء التثبيت') : t('Pin portal', 'تثبيت البوابة')
                      }
                      aria-label={
                        isPinned ? t('Unpin', 'إلغاء التثبيت') : t('Pin portal', 'تثبيت البوابة')
                      }
                      className={`p-1.5 me-1 rounded-lg transition-opacity cursor-pointer shrink-0 ${
                        isPinned
                          ? 'text-amber-500 opacity-100'
                          : 'opacity-0 group-hover:opacity-75 hover:opacity-100 text-[var(--text-secondary)]'
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            <div className="pt-2 mt-2 border-t border-[var(--border-subtle)] space-y-1">
              <Link
                href="/market"
                title={isCompact ? t('Marketplace', 'السوق المفتوح') : undefined}
                onClick={() => isMobileDrawer && setMobileOpen(false)}
                className={`flex items-center whitespace-nowrap ${
                  isCompact ? 'justify-center p-2.5' : 'gap-2.5 px-3 py-2'
                } rounded-xl text-xs font-semibold theme-muted hover:text-amber-500 hover:bg-amber-500/6 transition-colors`}
              >
                <Store className="w-3.5 h-3.5 shrink-0" />
                {!isCompact && (
                  <span className="truncate">{t('Public Marketplace', 'السوق المفتوح')}</span>
                )}
              </Link>
              <Link
                href="/search"
                title={isCompact ? t('Corridor Map', 'الخريطة') : undefined}
                onClick={() => isMobileDrawer && setMobileOpen(false)}
                className={`flex items-center whitespace-nowrap ${
                  isCompact ? 'justify-center p-2.5' : 'gap-2.5 px-3 py-2'
                } rounded-xl text-xs font-semibold theme-muted hover:text-amber-500 hover:bg-amber-500/6 transition-colors`}
              >
                <Compass className="w-3.5 h-3.5 shrink-0" />
                {!isCompact && (
                  <span className="truncate">{t('110-Hub Corridor Map', 'خريطة 110 محور')}</span>
                )}
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Subtle Footer Hint / Pin Status on Desktop */}
      {!isMobileDrawer && !isCompact && (
        <div className="px-3 py-2.5 border-t border-[var(--border-subtle)] shrink-0 flex items-center justify-between gap-2 text-[11px] theme-muted">
          <span className="truncate flex items-center gap-1.5">
            <Lock className="w-3 h-3 text-amber-500 shrink-0" />
            <span>
              {pinnedOpen
                ? t('Sidebar locked open', 'القائمة مثبتة مفتوحة')
                : t('Auto-collapses on leave', 'تُطوى تلقائياً عند المغادرة')}
            </span>
          </span>
          <button
            type="button"
            onClick={togglePinnedOpen}
            className="text-amber-500 hover:underline font-bold whitespace-nowrap cursor-pointer"
          >
            {pinnedOpen ? t('Auto', 'تلقائي') : t('Pin', 'تثبيت')}
          </button>
        </div>
      )}

      {sidebarFooter && !isCompact && (
        <div className="p-3 border-t border-[var(--border-subtle)] shrink-0">{sidebarFooter}</div>
      )}
    </div>
  );

  return (
    <div className="max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6">
      {/* Invisible Viewport-Edge Hover Hot-Zone (Desktop Only, Logical Start: Left in LTR / Right in RTL) */}
      {!pinnedOpen && (
        <div
          aria-hidden="true"
          onMouseEnter={handleRailEnter}
          onMouseLeave={handleRailLeave}
          className="hidden lg:block fixed top-16 bottom-0 start-0 w-3.5 z-40"
        />
      )}

      <div className="flex items-start gap-5">
        {/* Desktop Hover-Expandable / Optional-Pin Soft UI Rail Wrapper
            Reserves 68px when unpinned (maximizing workspace width with zero layout jump on hover)
            or 268px when locked open. */}
        <div
          className={`hidden lg:block shrink-0 relative z-40 transition-[width] duration-200 ease-out ${
            pinnedOpen ? 'w-[268px]' : 'w-[68px]'
          }`}
        >
          <div className="sticky top-20 h-[calc(100vh-6rem)]">
            <aside
              ref={asideRef}
              aria-label={portalTitle}
              onMouseEnter={handleRailEnter}
              onMouseLeave={handleRailLeave}
              onFocus={() => {
                clearCloseTimer();
                setFocusWithin(true);
              }}
              onBlur={(e) => {
                if (!asideRef.current?.contains(e.relatedTarget as Node | null)) {
                  setFocusWithin(false);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !pinnedOpen) {
                  setHovered(false);
                  setFocusWithin(false);
                  if (document.activeElement instanceof HTMLElement) {
                    document.activeElement.blur();
                  }
                }
              }}
              className={`absolute top-0 bottom-0 start-0 flex flex-col rounded-2xl overflow-hidden transition-all duration-200 ease-out ${
                isDesktopExpanded ? 'w-[268px]' : 'w-[68px]'
              } ${isFloatingExpanded ? 'soft-sidebar-floating' : 'soft-sidebar'}`}
            >
              {renderSidebarBody(!isDesktopExpanded, false)}
            </aside>
          </div>
        </div>

        {/* Mobile Slide-Over Side Navigation Drawer (Touch / Narrow Viewports) */}
        {mobileOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={portalTitle}
            className="fixed inset-0 z-[80] lg:hidden flex bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          >
            <div
              className="w-[min(86vw,310px)] h-full soft-drawer border-e border-[var(--border-subtle)] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {renderSidebarBody(false, true)}
            </div>
          </div>
        )}

        {/* Main Workspace Canvas */}
        <div className="min-w-0 flex-1 space-y-5">
          {/* Smart Breadcrumb & Mobile Drawer Trigger Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label={t('Open Workspace Menu', 'فتح قائمة البوابة')}
                className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl soft-sidebar text-xs font-bold cursor-pointer hover:border-amber-500/50 transition-colors"
              >
                <Menu className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('Menu', 'القائمة')}</span>
              </button>

              <nav
                aria-label={t('Breadcrumbs', 'مسار التنقل')}
                className="flex items-center gap-1.5 text-xs theme-muted min-w-0 overflow-hidden"
              >
                <Link href="/" className="hover:text-amber-500 transition-colors whitespace-nowrap">
                  {t('Home', 'الرئيسية')}
                </Link>
                {(breadcrumbs || [{ label: portalTitle }]).map((crumb, i) => (
                  <React.Fragment key={`${crumb.label}-${i}`}>
                    {isAr ? (
                      <ChevronLeft className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    )}
                    {crumb.href ? (
                      <Link
                        href={crumb.href}
                        className="hover:text-amber-500 transition-colors truncate"
                      >
                        {crumb.label}
                      </Link>
                    ) : (
                      <span className="truncate font-semibold text-[var(--text-primary)]">
                        {crumb.label}
                      </span>
                    )}
                  </React.Fragment>
                ))}
                {activeItem && (
                  <>
                    {isAr ? (
                      <ChevronLeft className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    )}
                    <span className="truncate font-bold text-amber-500">{activeItem.label}</span>
                  </>
                )}
              </nav>
            </div>

            {headerActions && <div className="flex flex-wrap items-center gap-2">{headerActions}</div>}
          </div>

          {/* Compact Mobile Quick-Switch Tab Strip (single horizontal soft-scroll row) */}
          <div className="lg:hidden soft-scroll-x flex items-center gap-1.5 overflow-x-auto pb-1">
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={`mob-${item.id}`}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-amber-500 text-slate-950'
                      : 'soft-sidebar theme-muted hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge !== '' && (
                    <span className="font-mono text-[10px] opacity-80">({item.badge})</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Contextual 3-Step Workspace Guidance */}
          <PortalStepGuideBanner portalId={portalId} />

          {/* Portal Content */}
          {children}
        </div>
      </div>
    </div>
  );
}
