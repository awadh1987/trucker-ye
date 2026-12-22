'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Database,
  FileCheck2,
  Gavel,
  LayoutDashboard,
  Lock,
  Menu,
  MessageSquare,
  Package,
  Pin,
  PinOff,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  Users,
  Vault,
  X,
} from 'lucide-react';
import {
  USER_ROLE_CLASS_BADGES,
  VIEWER_PERSONA_PROFILES,
  getTenantCapabilityProfile,
  resolveViewerPersona,
  type TenantDbRoutingPublic,
  type UserRoleClass,
} from '@trucker-os/shared-contracts';
import type { PartyWorkspaceNavItem, PartyWorkspaceTabId } from './PartyWorkspaceNav';

export const HOVER_CLOSE_DELAY_MS = 280;

export interface HoverHierarchySidebarProps {
  locale: 'ar' | 'en';
  tenantNameEn: string;
  tenantNameAr: string;
  capabilityType: string;
  capabilityBadgeEn: string;
  capabilityBadgeAr: string;
  activeTab: PartyWorkspaceTabId;
  onSelectTab: (tab: PartyWorkspaceTabId) => void;
  onOpenBillingGate: () => void;
  items: PartyWorkspaceNavItem[];
  kybApproved: boolean;
  certifiedTrucksCount: number;
  activeTrucksCount: number;
  maxActiveTrucks: number;
  tierNameEn: string;
  tierNameAr: string;
  showsFleetWidgets: boolean;
  canOpenBillingGate?: boolean;
  userRoleClass?: UserRoleClass;
  dbRouting?: TenantDbRoutingPublic | null;
  isolatedDbName?: string | null;
  externalOpenSignal?: number;
  /** Notifies parent layout when drawer is pinned on wide viewports (>=1440px) so content shifts cleanly instead of overlapping */
  onPinnedChange?: (pinned: boolean) => void;
}

interface HierarchyGroupDef {
  id: string;
  titleEn: string;
  titleAr: string;
  tabIds: readonly PartyWorkspaceTabId[];
}

const HIERARCHY_GROUPS: readonly HierarchyGroupDef[] = [
  {
    id: 'command',
    titleEn: 'Command & Overview',
    titleAr: 'القيادة والنظرة العامة',
    tabIds: ['OVERVIEW'],
  },
  {
    id: 'operations',
    titleEn: 'Freight, Ports & Fleet',
    titleAr: 'الشحن والموانئ والتشغيل',
    tabIds: ['OPERATIONS', 'MULTIMODAL', 'FLEET'],
  },
  {
    id: 'tendering',
    titleEn: 'Tendering & Procurement',
    titleAr: 'المناقصات والمشتريات',
    tabIds: ['TENDERS', 'PROCUREMENT'],
  },
  {
    id: 'governance',
    titleEn: 'Vault, KYB & Team',
    titleAr: 'الخزنة والتوثيق والفريق',
    tabIds: ['VAULT', 'KYB', 'USERS'],
  },
  {
    id: 'workspace',
    titleEn: 'Comms & Branding',
    titleAr: 'التواصل والهوية',
    tabIds: ['CHAT', 'BRANDING'],
  },
];

const TAB_ICONS: Record<PartyWorkspaceTabId, React.ComponentType<{ className?: string }>> = {
  OVERVIEW: LayoutDashboard,
  FLEET: Truck,
  USERS: Users,
  OPERATIONS: SlidersHorizontal,
  MULTIMODAL: Anchor,
  TENDERS: Gavel,
  PROCUREMENT: Package,
  VAULT: Vault,
  KYB: FileCheck2,
  CHAT: MessageSquare,
  BRANDING: Settings,
};

export function HoverHierarchySidebar({
  locale,
  tenantNameEn,
  tenantNameAr,
  capabilityType,
  capabilityBadgeEn,
  capabilityBadgeAr,
  activeTab,
  onSelectTab,
  onOpenBillingGate,
  items,
  kybApproved,
  certifiedTrucksCount,
  activeTrucksCount,
  maxActiveTrucks,
  tierNameEn,
  tierNameAr,
  showsFleetWidgets,
  canOpenBillingGate = false,
  userRoleClass,
  dbRouting,
  isolatedDbName,
  externalOpenSignal = 0,
  onPinnedChange,
}: HoverHierarchySidebarProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const capability = useMemo(
    () => getTenantCapabilityProfile(capabilityType),
    [capabilityType]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(capability.canonicalType),
    [capability.canonicalType]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];

  // Collapsed by default; supports edge hover-reveal, 280ms grace delay, Pin toggle (only on >=1440px wide viewports), and Esc to close.
  // On 1024px / 1280px / mobile viewports, drawer strictly overlays with backdrop and auto-collapses so main content NEVER clips or overlaps.
  const [isOpen, setIsOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [widePinAllowed, setWidePinAllowed] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    command: true,
    operations: true,
    tendering: true,
    governance: true,
    workspace: false,
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1440px)');
    const sync = () => {
      const ok = mq.matches;
      setWidePinAllowed(ok);
      if (!ok) {
        setIsPinned(false);
      }
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const effectivePinned = isPinned && widePinAllowed;

  useEffect(() => {
    onPinnedChange?.(effectivePinned);
  }, [effectivePinned, onPinnedChange]);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const handlePointerEnter = useCallback(() => {
    clearCloseTimer();
    setIsOpen(true);
  }, [clearCloseTimer]);

  const handlePointerLeave = useCallback(() => {
    if (effectivePinned) return;
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setIsOpen(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer, effectivePinned]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  // Allow external trigger button in PartyWorkspaceNav to open the drawer
  useEffect(() => {
    if (externalOpenSignal > 0) {
      clearCloseTimer();
      setIsOpen(true);
    }
  }, [externalOpenSignal, clearCloseTimer]);

  // Esc key closes drawer (and unpins if open via keyboard)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (isOpen || isPinned)) {
        clearCloseTimer();
        setIsPinned(false);
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isPinned, clearCloseTimer]);

  const itemById = useMemo(() => {
    const map = new Map<PartyWorkspaceTabId, PartyWorkspaceNavItem>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  // Filter hierarchy groups strictly by tenant_type capability-filtered `items`
  // and adapt group titles so non-fleet / single-truck tenants never see Fleet or Team labels
  const visibleGroups = useMemo(() => {
    return HIERARCHY_GROUPS.map((grp) => {
      let titleEn = grp.titleEn;
      let titleAr = grp.titleAr;
      if (grp.id === 'operations' && !showsFleetWidgets) {
        titleEn = 'Freight, Ports & Operations';
        titleAr = 'الشحن والموانئ والتشغيل';
      } else if (grp.id === 'operations' && !capability.showsMultiTruckDispatch) {
        titleEn = 'My Truck & Loads';
        titleAr = 'شاحنتي والحمولات';
      } else if (grp.id === 'governance' && !capability.showsHrRoleMatrix) {
        titleEn = 'Vault & KYB';
        titleAr = 'الخزنة والتوثيق';
      }
      return {
        ...grp,
        titleEn,
        titleAr,
        children: grp.tabIds
          .map((id) => itemById.get(id))
          .filter((x): x is PartyWorkspaceNavItem => Boolean(x)),
      };
    }).filter((grp) => grp.children.length > 0);
  }, [itemById, showsFleetWidgets, capability.showsMultiTruckDispatch, capability.showsHrRoleMatrix]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleSelectItem = (tabId: PartyWorkspaceTabId) => {
    onSelectTab(tabId);
    if (!effectivePinned) {
      clearCloseTimer();
      setIsOpen(false);
    }
  };

  const drawerVisible = isOpen || effectivePinned;
  const quotaReached = maxActiveTrucks !== -1 && activeTrucksCount >= maxActiveTrucks;
  const isIsolated =
    dbRouting?.isolation_mode === 'ISOLATED_LOCAL_DB' ||
    dbRouting?.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB';

  const EdgeChevron = isAr ? ChevronLeft : ChevronRight;

  return (
    <div dir={isAr ? 'rtl' : 'ltr'}>
      {/* Start-edge invisible hover-reveal trigger strip + subtle obsidian/amber pull tab */}
      {!drawerVisible && (
        <div
          onMouseEnter={handlePointerEnter}
          onFocus={handlePointerEnter}
          aria-label={t('Hover to open workspace navigation', 'مرّر المؤشر لفتح قائمة التنقل')}
          className="fixed inset-y-0 start-0 z-40 w-4 sm:w-5 flex items-center"
        >
          <button
            type="button"
            onClick={() => {
              clearCloseTimer();
              setIsOpen(true);
            }}
            aria-label={t('Open navigation drawer', 'فتح قائمة التنقل')}
            className="ms-0.5 flex flex-col items-center justify-center gap-1.5 rounded-e-xl border border-s-0 border-amber-500/40 bg-slate-950/95 px-1.5 py-3 text-amber-400 shadow-lg hover:bg-amber-500 hover:text-slate-950 transition-colors cursor-pointer"
          >
            <Menu className="w-3.5 h-3.5" />
            <EdgeChevron className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Clickable backdrop whenever drawer overlays content (all unpinned states + all viewports < 1440px) */}
      {drawerVisible && !effectivePinned && (
        <div
          onClick={() => {
            clearCloseTimer();
            setIsOpen(false);
          }}
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[2px] transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Mouse-Reveal / Hide Hierarchical Dropdown Drawer */}
      <aside
        aria-label={t('Hierarchical Workspace Navigation', 'القائمة الهرمية لمساحة العمل')}
        aria-hidden={!drawerVisible}
        onMouseEnter={handlePointerEnter}
        onMouseLeave={handlePointerLeave}
        className={`fixed start-0 flex w-72 max-w-[85vw] flex-col overflow-x-hidden border-e border-amber-500/30 bg-slate-950/98 text-slate-100 shadow-2xl backdrop-blur-md transition-transform duration-200 ease-out ${
          effectivePinned ? 'top-16 bottom-0 z-30' : 'inset-y-0 z-50'
        } ${
          drawerVisible
            ? 'translate-x-0 pointer-events-auto'
            : isAr
              ? 'translate-x-full pointer-events-none'
              : '-translate-x-full pointer-events-none'
        }`}
      >
        {/* Drawer Header: Tenant Identity, Pin Toggle & Close (Esc) */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-800/90 px-4 py-3.5">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5">
              <span className="rounded-md bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-300 truncate">
                {capabilityType}
              </span>
            </div>
            <div className="truncate text-sm font-extrabold text-slate-100">
              {t(tenantNameEn, tenantNameAr)}
            </div>
            <div className="truncate text-[11px] text-slate-400">
              {t(personaMeta.workspaceBadgeEn || capabilityBadgeEn, personaMeta.workspaceBadgeAr || capabilityBadgeAr)}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {widePinAllowed && (
              <button
                type="button"
                onClick={() => {
                  clearCloseTimer();
                  setIsPinned((prev) => !prev);
                  setIsOpen(true);
                }}
                aria-pressed={effectivePinned}
                title={
                  effectivePinned
                    ? t('Unpin drawer (auto-hide on mouse leave)', 'إلغاء التثبيت (إخفاء تلقائي)')
                    : t('Pin drawer open on wide screen', 'تثبيت القائمة مفتوحة')
                }
                className={`rounded-lg border p-1.5 transition-colors cursor-pointer ${
                  effectivePinned
                    ? 'border-amber-400 bg-amber-500 text-slate-950'
                    : 'border-slate-700 bg-slate-900 text-amber-300 hover:border-amber-500/50'
                }`}
              >
                {effectivePinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                clearCloseTimer();
                setIsPinned(false);
                setIsOpen(false);
              }}
              title={t('Close (Esc)', 'إغلاق (Esc)')}
              aria-label={t('Close navigation drawer', 'إغلاق القائمة')}
              className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:border-amber-500/50 hover:text-amber-300 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Hierarchical Collapsible Dropdown Groups */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
          {visibleGroups.map((group) => {
            const hasActiveChild = group.children.some((c) => c.id === activeTab);
            const expanded = expandedGroups[group.id] ?? hasActiveChild;
            return (
              <div
                key={group.id}
                className="rounded-xl border border-slate-800/90 bg-slate-900/60 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={expanded}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-[11px] font-extrabold uppercase tracking-wider text-amber-300/90 hover:bg-slate-900 cursor-pointer transition-colors"
                >
                  <span className="truncate">{t(group.titleEn, group.titleAr)}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 text-amber-400/80 transition-transform duration-150 ${
                      expanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {expanded && (
                  <div className="border-t border-slate-800/80 p-1.5 space-y-1">
                    {group.children.map((item) => {
                      const Icon = TAB_ICONS[item.id] || LayoutDashboard;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectItem(item.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-slate-950 font-extrabold shadow-sm'
                              : 'text-slate-200 hover:bg-slate-800/90 hover:text-amber-300'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{t(item.en, item.ar)}</span>
                          </span>
                          {item.badge && (
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                active
                                  ? 'bg-slate-950/20 text-slate-950'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Drawer Footer: Sovereign Vault, KYB & Role-Aware Quota/Capability Pill */}
        <div className="border-t border-slate-800/90 bg-slate-950 p-3 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleSelectItem('VAULT')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/30 bg-slate-900 px-2 py-1.5 font-bold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">
                {isIsolated ? isolatedDbName || 'TLS Vault' : t('Vault & KMS', 'الخزنة')}
              </span>
              <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => handleSelectItem('KYB')}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 font-bold cursor-pointer ${
                kybApproved
                  ? 'border-emerald-500/35 bg-emerald-950/40 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-950/40 text-amber-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {kybApproved
                  ? showsFleetWidgets && capability.showsMultiTruckDispatch
                    ? `${certifiedTrucksCount}/5`
                    : 'KYB ✓'
                  : 'KYB'}
              </span>
            </button>
          </div>

          {showsFleetWidgets && canOpenBillingGate ? (
            <button
              type="button"
              onClick={onOpenBillingGate}
              className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 font-extrabold cursor-pointer transition-colors ${
                quotaReached
                  ? 'border-amber-400 bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'border-amber-500/35 bg-slate-900 text-amber-300 hover:bg-amber-500/15'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5 shrink-0" />
              <span>
                {t(tierNameEn, tierNameAr)} ·{' '}
                {maxActiveTrucks === -1
                  ? `${activeTrucksCount} / ∞`
                  : `${activeTrucksCount}/${maxActiveTrucks}`}
              </span>
            </button>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-2.5 py-1.5 font-bold text-emerald-300">
              <span className="truncate">
                {userRoleClass
                  ? t(USER_ROLE_CLASS_BADGES[userRoleClass].en, USER_ROLE_CLASS_BADGES[userRoleClass].ar)
                  : t(capabilityBadgeEn, capabilityBadgeAr)}
              </span>
              <span className="font-mono text-[10px] text-slate-400 shrink-0">Esc</span>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
