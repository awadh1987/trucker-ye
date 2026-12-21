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
  MessageSquare,
  Package,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  Users,
  Vault,
} from 'lucide-react';
import type { TenantDbRoutingPublic } from '@trucker-os/shared-contracts';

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
  items: PartyWorkspaceNavItem[];
  kybApproved: boolean;
  certifiedTrucksCount: number;
  activeTrucksCount: number;
  maxActiveTrucks: number;
  tierNameEn: string;
  tierNameAr: string;
  showsFleetWidgets?: boolean;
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
  items,
  kybApproved,
  certifiedTrucksCount,
  activeTrucksCount,
  maxActiveTrucks,
  tierNameEn,
  tierNameAr,
  showsFleetWidgets = true,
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

  return (
    <nav
      dir={isAr ? 'rtl' : 'ltr'}
      aria-label={t('Party Workspace Navigation', 'تنقل مساحة عمل الطرف')}
      className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/90 p-3.5 space-y-3 shadow-lg"
    >
      {/* Top Status & Quick-Action Strip: Sovereign Vault, Qualification & Billing Gate */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => onSelectTab('VAULT')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-slate-900 px-2.5 py-1 text-amber-300 hover:bg-amber-500/15 transition-colors cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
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
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-colors cursor-pointer ${
              kybApproved
                ? 'border-emerald-500/35 bg-emerald-950/40 text-emerald-300'
                : 'border-amber-500/40 bg-amber-950/40 text-amber-300'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>
              {kybApproved
                ? showsFleetWidgets
                  ? t(
                      `Qualified (${certifiedTrucksCount}/5 UNGM)`,
                      `مؤهل (${certifiedTrucksCount}/5 مناقصات)`
                    )
                  : t('KYB Verified Organization', 'مؤسسة موثقة قانونياً (KYB)')
                : t('Qualification Pending (KYB)', 'التأهيل القانوني معلق')}
            </span>
          </button>
        </div>

        {showsFleetWidgets ? (
          <button
            type="button"
            onClick={onOpenBillingGate}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-extrabold transition-colors cursor-pointer ${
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
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-slate-900 px-3 py-1.5 text-[11px] font-extrabold text-amber-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{t(capabilityBadgeEn || tierNameEn, capabilityBadgeAr || tierNameAr)}</span>
          </span>
        )}
      </div>

      {/* Primary Workspace Tabs */}
      <div className="flex flex-wrap gap-2">
        {items.map((item) => {
          const Icon = TAB_ICONS[item.id] || LayoutDashboard;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors border ${
                active
                  ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                  : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:border-amber-500/40 hover:text-amber-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t(item.en, item.ar)}</span>
              {item.badge && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    active ? 'bg-slate-950/20 text-slate-950' : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
