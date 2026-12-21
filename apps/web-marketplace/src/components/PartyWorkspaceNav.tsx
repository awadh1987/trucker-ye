'use client';

import React from 'react';
import {
  Anchor,
  CreditCard,
  Database,
  FileCheck2,
  Gavel,
  LayoutDashboard,
  Lock,
  Menu,
  MessageSquare,
  Package,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  Users,
  Vault,
} from 'lucide-react';
import {
  USER_ROLE_CLASS_BADGES,
  VIEWER_PERSONA_PROFILES,
  resolveViewerPersona,
  type TenantDbRoutingPublic,
  type UserRoleClass,
} from '@trucker-os/shared-contracts';

export type PartyWorkspaceTabId =
  | 'OVERVIEW'
  | 'FLEET'
  | 'USERS'
  | 'OPERATIONS'
  | 'MULTIMODAL'
  | 'TENDERS'
  | 'PROCUREMENT'
  | 'VAULT'
  | 'KYB'
  | 'CHAT'
  | 'BRANDING';

export interface PartyWorkspaceNavItem {
  id: PartyWorkspaceTabId;
  en: string;
  ar: string;
  badge?: string;
}

export interface PartyWorkspaceNavProps {
  locale: 'ar' | 'en';
  activeTab: PartyWorkspaceTabId;
  onSelectTab: (tab: PartyWorkspaceTabId) => void;
  onOpenBillingGate: () => void;
  onOpenSidebarDrawer?: () => void;
  items: PartyWorkspaceNavItem[];
  kybApproved: boolean;
  certifiedTrucksCount: number;
  activeTrucksCount: number;
  maxActiveTrucks: number;
  tierNameEn: string;
  tierNameAr: string;
  showsFleetWidgets?: boolean;
  showsMultiTruckDispatch?: boolean;
  canOpenBillingGate?: boolean;
  userRoleClass?: UserRoleClass;
  capabilityType?: string;
  capabilityBadgeEn?: string;
  capabilityBadgeAr?: string;
  dbRouting?: TenantDbRoutingPublic | null;
  isolatedDbName?: string | null;
}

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

export function PartyWorkspaceNav({
  locale,
  activeTab,
  onSelectTab,
  onOpenBillingGate,
  onOpenSidebarDrawer,
  items,
  kybApproved,
  certifiedTrucksCount,
  activeTrucksCount,
  maxActiveTrucks,
  tierNameEn,
  tierNameAr,
  showsFleetWidgets = true,
  showsMultiTruckDispatch,
  canOpenBillingGate = false,
  userRoleClass,
  capabilityType,
  capabilityBadgeEn,
  capabilityBadgeAr,
  dbRouting,
  isolatedDbName,
}: PartyWorkspaceNavProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const quotaReached = maxActiveTrucks !== -1 && activeTrucksCount >= maxActiveTrucks;
  const isIsolated =
    dbRouting?.isolation_mode === 'ISOLATED_LOCAL_DB' ||
    dbRouting?.isolation_mode === 'EXTERNAL_CUSTOM_SERVER_DB';

  const activeItem = items.find((i) => i.id === activeTab) || items[0];
  const ActiveIcon = activeItem ? TAB_ICONS[activeItem.id] || LayoutDashboard : LayoutDashboard;
  const resolvedPersonaBadge = capabilityType
    ? VIEWER_PERSONA_PROFILES[resolveViewerPersona(capabilityType)]
    : null;

  return (
    <nav
      dir={isAr ? 'rtl' : 'ltr'}
      aria-label={t('Party Workspace Status Bar', 'شريط حالة مساحة العمل')}
      className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/90 px-3.5 py-2.5 shadow-lg min-w-0 overflow-hidden"
    >
      {/* Compact Status, Active Breadcrumb & Drawer Trigger (replaces flat horizontal pill strip) */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] font-bold min-w-0">
          {onOpenSidebarDrawer && (
            <button
              type="button"
              onClick={onOpenSidebarDrawer}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-amber-300 hover:bg-amber-500 hover:text-slate-950 transition-colors cursor-pointer font-extrabold whitespace-nowrap shrink-0"
            >
              <Menu className="w-3.5 h-3.5 shrink-0" />
              <span>{t('Workspace Menu', 'قائمة التنقل')}</span>
            </button>
          )}

          {activeItem && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-100 max-w-full truncate">
              <ActiveIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">{t(activeItem.en, activeItem.ar)}</span>
            </span>
          )}

          <button
            type="button"
            onClick={() => onSelectTab('VAULT')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-slate-900 px-2.5 py-1 text-amber-300 hover:bg-amber-500/15 transition-colors cursor-pointer max-w-[260px] sm:max-w-[320px] truncate"
          >
            <Database className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="truncate">
              {isIsolated
                ? t(
                    `Sovereign Vault · ${isolatedDbName || dbRouting?.db_engine || 'TLS'}`,
                    `خزنة سيادية · ${isolatedDbName || dbRouting?.db_engine || 'TLS'}`
                  )
                : t('Vault & KMS', 'الخزنة والتشفير')}
            </span>
            <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('KYB')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-colors cursor-pointer max-w-full truncate ${
              kybApproved
                ? 'border-emerald-500/35 bg-emerald-950/40 text-emerald-300'
                : 'border-amber-500/40 bg-amber-950/40 text-amber-300'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {kybApproved
                ? showsFleetWidgets && (showsMultiTruckDispatch ?? showsFleetWidgets)
                  ? t(
                      `Qualified (${certifiedTrucksCount}/5 Sealed Tenders)`,
                      `مؤهل (${certifiedTrucksCount}/5 مناقصات)`
                    )
                  : t('KYB Verified Organization', 'مؤسسة موثقة قانونياً (KYB)')
                : t('Qualification Pending (KYB)', 'التأهيل القانوني معلق')}
            </span>
          </button>
        </div>

        {showsFleetWidgets && canOpenBillingGate ? (
          <button
            type="button"
            onClick={onOpenBillingGate}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              quotaReached
                ? 'border-amber-400 bg-amber-500 text-slate-950 hover:bg-amber-400'
                : 'border-amber-500/35 bg-slate-900 text-amber-300 hover:bg-amber-500/15'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t(tierNameEn, tierNameAr)} ·{' '}
              {maxActiveTrucks === -1
                ? t(`${activeTrucksCount} / Unlimited`, `${activeTrucksCount} / غير محدود`)
                : `${activeTrucksCount}/${maxActiveTrucks}`}
            </span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-slate-900 px-3 py-1.5 text-[11px] font-extrabold text-amber-300 max-w-full truncate shrink-0">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">
              {userRoleClass === 'VIEWER'
                ? t(USER_ROLE_CLASS_BADGES.VIEWER.en, USER_ROLE_CLASS_BADGES.VIEWER.ar)
                : t(
                    resolvedPersonaBadge?.workspaceBadgeEn || capabilityBadgeEn || tierNameEn,
                    resolvedPersonaBadge?.workspaceBadgeAr || capabilityBadgeAr || tierNameAr
                  )}
            </span>
          </span>
        )}
      </div>
    </nav>
  );
}
