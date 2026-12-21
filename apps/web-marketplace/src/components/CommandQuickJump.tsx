'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Bot,
  Building2,
  Calculator,
  Clock,
  Compass,
  Crown,
  Globe,
  Headphones,
  MapPin,
  Mic,
  Package,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  UserCircle2,
  X,
} from 'lucide-react';
import { openAiVoiceConcierge } from './AiVoiceConciergeHub';
import { useTrucker } from '../context/TruckerContext';
import { canSeePortalPath } from '../lib/portalVisibility';
import {
  CURRENCY_CODES,
  CURRENCY_SPECS,
  HUB_CATEGORY_LABELS,
  searchGeoHubs,
  type CurrencyCode,
  type LocaleCode,
  type ThemeMode,
} from '@trucker-os/shared-contracts';

interface CommandQuickJumpProps {
  open: boolean;
  onClose: () => void;
  locale: LocaleCode;
  setLocale: (l: LocaleCode) => void;
  currency: CurrencyCode;
  setCurrency: (c: CurrencyCode) => void;
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  t: (en: string, ar: string) => string;
}

interface JumpEntry {
  id: string;
  section: 'RECENT' | 'TRUCK' | 'SHIPMENT' | 'ORG' | 'PORTAL' | 'PAGE' | 'HUB' | 'ACTION';
  labelEn: string;
  labelAr: string;
  subEn: string;
  subAr: string;
  badge?: string;
  matchedFields?: string[];
  href?: string;
  action?: () => void;
  icon: React.ReactNode;
}

type GlobalSearchTab = 'ALL' | 'TRUCKS' | 'SHIPMENTS' | 'ORGS' | 'PORTALS_HUBS';

interface LiveSearchPayload {
  trucks?: Array<{
    vehicle_id: string;
    slug: string;
    plate_number: string;
    make_model: string;
    truck_type: string;
    city_en?: string;
    city_ar?: string;
    corridor_label_en?: string;
    corridor_label_ar?: string;
    carrier_name_en?: string;
    carrier_name_ar?: string;
    isSampleDemo?: boolean;
    unclaimedLegacy?: boolean;
    matchedFields?: string[];
  }>;
  shipments?: Array<{
    id: string;
    slug: string;
    ref: string;
    titleEn: string;
    titleAr: string;
    route: string;
    routeAr?: string;
    isSampleDemo?: boolean;
    matchedFields?: string[];
  }>;
  organizations?: Array<{
    id: string;
    slug: string;
    nameEn: string;
    nameAr: string;
    tenantType: string;
    cityEn: string;
    cityAr: string;
    activeTrucksCount: number;
    ngoTenderEligible?: boolean;
    matchedFields?: string[];
  }>;
}

const RECENT_STORAGE_KEY = 'trucker_os_recent_jumps';

interface StoredRecent {
  href: string;
  labelEn: string;
  labelAr: string;
  subEn: string;
  subAr: string;
}

export function CommandQuickJump({
  open,
  onClose,
  locale,
  setLocale,
  currency,
  setCurrency,
  theme,
  setTheme,
  t,
}: CommandQuickJumpProps) {
  const router = useRouter();
  const { user, apiBase } = useTrucker();
  const isAr = locale === 'ar';
  const [query, setQuery] = useState('');
  const [entityTab, setEntityTab] = useState<GlobalSearchTab>('ALL');
  const [liveResults, setLiveResults] = useState<LiveSearchPayload | null>(null);
  const [searchingLive, setSearchingLive] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [recents, setRecents] = useState<StoredRecent[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setEntityTab('ALL');
    setHighlightIdx(0);
    try {
      const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredRecent[];
        if (Array.isArray(parsed)) setRecents(parsed.slice(0, 4));
      }
    } catch {
      // Ignore storage error
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open]);

  // Live debounced multi-entity search across trucks (incl. 1/46850 Fuso), shipments & organizations
  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      setSearchingLive(true);
      const sp = new URLSearchParams({ radius_km: '5000' });
      if (query.trim()) sp.set('q', query.trim());
      fetch(`${apiBase}/v2/search/multi?${sp.toString()}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: LiveSearchPayload | null) => {
          if (active && data) setLiveResults(data);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setSearchingLive(false);
        });
    }, query.trim() ? 160 : 20);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query, apiBase]);

  const staticPortals: JumpEntry[] = useMemo(() => {
    const entries: JumpEntry[] = [
      {
        id: 'portal-shipper',
        section: 'PORTAL',
        labelEn: 'Shipper Operations Portal',
        labelAr: 'بوابة عمليات الشاحن',
        subEn: 'Publish loads, award bids, escrow & live GPS',
        subAr: 'نشر الشحنات، ترسية العروض، الضمان والتتبع الحي',
        badge: 'SHIPPER',
        href: '/shipper-portal',
        icon: <Package className="w-4 h-4 text-amber-400" />,
      },
      {
        id: 'portal-trucker',
        section: 'PORTAL',
        labelEn: 'Trucker & Driver Portal',
        labelAr: 'بوابة الناقل والسائق',
        subEn: 'Active loads, eBOL/ePOD studio, 40% fuel advance',
        subAr: 'الشحنات النشطة، التوقيع الإلكتروني، سلفة الوقود 40%',
        badge: 'TRUCKER',
        href: '/truck-portal',
        icon: <Truck className="w-4 h-4 text-emerald-400" />,
      },
      {
        id: 'portal-truck-admin',
        section: 'PORTAL',
        labelEn: 'Fleet & Trucker Admin',
        labelAr: 'لوحة إدارة الأسطول والناقلين',
        subEn: 'Vehicles, drivers, sub-users RBAC, fleet financials',
        subAr: 'الشاحنات، السائقون، صلاحيات الفريق، مالية الأسطول',
        badge: 'ADMIN',
        href: '/truck-admin',
        icon: <Truck className="w-4 h-4 text-sky-400" />,
      },
      {
        id: 'portal-shipper-admin',
        section: 'PORTAL',
        labelEn: 'Shipper Enterprise Admin',
        labelAr: 'لوحة إدارة الشاحنين والشركات',
        subEn: 'Budget caps, approved carriers, WMS & spend analytics',
        subAr: 'سقوف الميزانية، الناقلون المعتمدون، المستودعات والإنفاق',
        badge: 'ADMIN',
        href: '/shipper-admin',
        icon: <Building2 className="w-4 h-4 text-amber-400" />,
      },
      {
        id: 'portal-platform-admin',
        section: 'PORTAL',
        labelEn: 'Platform Operations & Trust',
        labelAr: 'عمليات المنصة والثقة والامتثال',
        subEn: 'KYC queue, dispute center, escrow audit & tickets',
        subAr: 'توثيق الهوية، مركز النزاعات، تدقيق الضمان والتذاكر',
        badge: 'OPS',
        href: '/platform-admin',
        icon: <ShieldCheck className="w-4 h-4 text-emerald-400" />,
      },
      {
        id: 'portal-super-admin',
        section: 'PORTAL',
        labelEn: 'Super Admin Control Tower',
        labelAr: 'برج تحكم الإدارة العليا',
        subEn: 'Multi-currency FX rates, fee policies, WhatsApp 2FA & audit',
        subAr: 'أسعار الصرف الرباعية، العمولات، التحقق الثنائي والسجل',
        badge: 'SUPER',
        href: '/super-admin',
        icon: <Crown className="w-4 h-4 text-rose-400" />,
      },
    ];
    return entries.filter((entry) => entry.href && canSeePortalPath(entry.href, user));
  }, [user]);

  const staticPages: JumpEntry[] = useMemo(
    () => [
      {
        id: 'page-market',
        section: 'PAGE',
        labelEn: 'Public Freight Marketplace',
        labelAr: 'السوق المفتوح للشحن والناقلين',
        subEn: 'Browse verified loads, available trucks & instant booking',
        subAr: 'تصفح الشحنات الموثقة والشاحنات المتاحة والحجز الفوري',
        href: '/market',
        icon: <Store className="w-4 h-4 text-amber-400" />,
      },
      {
        id: 'page-search',
        section: 'PAGE',
        labelEn: 'Global Ports & Corridor Map',
        labelAr: 'خريطة الموانئ والممرات العالمية',
        subEn: 'Interactive Air/Sea/Land global ports & geofence network',
        subAr: 'شبكة تفاعلية للموانئ والمطارات والمنافذ والسياج الجغرافي',
        href: '/search',
        icon: <Compass className="w-4 h-4 text-sky-400" />,
      },
      {
        id: 'page-estimator',
        section: 'PAGE',
        labelEn: 'Multi-Currency Corridor Rate Estimator',
        labelAr: 'حاسبة أجور الشحن متعددة العملات',
        subEn: '22 truck classes, auto-border customs & live quotes',
        subAr: '22 نوع شاحنة، عبور حدودي تلقائي وتسعير مباشر',
        href: '/#rate-estimator',
        icon: <Calculator className="w-4 h-4 text-amber-400" />,
      },
      ...(user
        ? [
            {
              id: 'page-account',
              section: 'PAGE' as const,
              labelEn: 'Account, Role Switcher & WhatsApp 2FA',
              labelAr: 'الحساب وتبديل الأدوار والتحقق عبر واتساب',
              subEn: 'Manage HYBRID dual-client profile and security',
              subAr: 'إدارة ملف الحساب الهجين والأمان الثنائي',
              href: '/account',
              icon: <UserCircle2 className="w-4 h-4 text-slate-300" />,
            },
          ]
        : []),
      {
        id: 'page-for-truckers',
        section: 'PAGE',
        labelEn: 'For Truckers & Fleet Owners',
        labelAr: 'للناقلين ومالكي الأساطيل',
        subEn: '40% fuel advance, QuickPay & zero-deadhead backhauls',
        subAr: 'سلفة وقود 40% ودفع فوري وحمولات عودة بدون فراغ',
        href: '/for-truckers',
        icon: <Truck className="w-4 h-4 text-emerald-400" />,
      },
      {
        id: 'page-for-shippers',
        section: 'PAGE',
        labelEn: 'For Shippers & Customs Brokers',
        labelAr: 'للتجار والشاحنين والمخلصين',
        subEn: 'Escrow-backed freight across all 22 Yemen governorates & GCC',
        subAr: 'شحن مضمون عبر 22 محافظة يمنية ودول الخليج',
        href: '/for-shippers',
        icon: <Package className="w-4 h-4 text-amber-400" />,
      },
      {
        id: 'page-enterprise',
        section: 'PAGE',
        labelEn: 'Enterprise & White-Label Corridors',
        labelAr: 'حلول الشركات والعلامة البيضاء',
        subEn: 'Multi-tenant subdomains, ERP API & dedicated lanes',
        subAr: 'نطاقات مخصصة وتكامل ERP وخطوط نقل مؤسسية',
        href: '/enterprise',
        icon: <Building2 className="w-4 h-4 text-sky-400" />,
      },
    ],
    [user]
  );

  const quickActions: JumpEntry[] = useMemo(() => {
    const nextCurrencyIdx = (CURRENCY_CODES.indexOf(currency) + 1) % CURRENCY_CODES.length;
    const nextCurrency = CURRENCY_CODES[nextCurrencyIdx];
    const nextTheme: ThemeMode = theme === 'dark' ? 'light' : theme === 'light' ? 'desert' : 'dark';
    return [
      {
        id: 'action-ai-nova',
        section: 'ACTION',
        labelEn: 'Ask Nova — 24/7 AI Concierge & Voice Support',
        labelAr: 'اسأل نوفا — المساعد الذكي وخدمة العملاء 24/7',
        subEn: 'Multi-currency quotes, live search, tracking & support tickets',
        subAr: 'تسعير متعدد العملات، بحث حي، تتبع الشحنات وفتح تذاكر الدعم',
        badge: 'NOVA AI',
        action: () => openAiVoiceConcierge({ agent: 'NOVA' }),
        icon: <Headphones className="w-4 h-4 text-sky-400" />,
      },
      {
        id: 'action-ai-atlas-voice',
        section: 'ACTION',
        labelEn: 'Start Atlas Hands-Free Driver Voice Mode',
        labelAr: 'تشغيل وضع أطلس الصوتي الآمن للسائق',
        subEn: 'Rest-window safe check-calls, geofence & roadside escalation',
        subAr: 'متابعة صوتية آمنة تحترم أوقات الراحة وتصعيد الأعطال',
        badge: 'VOICE',
        action: () => openAiVoiceConcierge({ agent: 'ATLAS', voiceMode: true }),
        icon: <Mic className="w-4 h-4 text-emerald-400" />,
      },
      {
        id: 'action-ai-mercury',
        section: 'ACTION',
        labelEn: 'Open Mercury — Spot-Rate & Bid Advisor',
        labelAr: 'فتح ميركوري — مستشار الأسعار والمزايدات',
        subEn: 'Benchmark Yemen & GCC lanes across 22 truck classes',
        subAr: 'تحليل أسعار ممرات اليمن والخليج عبر 22 نوع شاحنة',
        badge: 'MERCURY',
        action: () => openAiVoiceConcierge({ agent: 'MERCURY' }),
        icon: <Bot className="w-4 h-4 text-amber-400" />,
      },
      {
        id: 'action-ai-sentinel',
        section: 'ACTION',
        labelEn: 'Open Sentinel — eBOL/ePOD & Seal Auditor',
        labelAr: 'فتح سنتينل — مدقق eBOL/ePOD والأختام',
        subEn: 'Verify cargo seals, lumper receipts & OS&D compliance',
        subAr: 'فحص أختام الشحن، إيصالات التفريغ وحالات النقص والتلف',
        badge: 'SENTINEL',
        action: () => openAiVoiceConcierge({ agent: 'SENTINEL' }),
        icon: <ShieldCheck className="w-4 h-4 text-violet-400" />,
      },
      {
        id: 'action-locale',
        section: 'ACTION',
        labelEn: locale === 'ar' ? 'Switch interface to English (LTR)' : 'التبديل إلى اللغة العربية (RTL)',
        labelAr: locale === 'ar' ? 'التبديل إلى الإنجليزية (LTR)' : 'التبديل إلى اللغة العربية (RTL)',
        subEn: 'Toggle bilingual Arabic RTL / English LTR mode',
        subAr: 'تبديل اتجاه الواجهة واللغة فوراً',
        badge: locale === 'ar' ? 'EN' : 'AR',
        action: () => setLocale(locale === 'ar' ? 'en' : 'ar'),
        icon: <Globe className="w-4 h-4 text-amber-400" />,
      },
      {
        id: 'action-currency',
        section: 'ACTION',
        labelEn: `Cycle display currency → ${CURRENCY_SPECS[nextCurrency].nameEn}`,
        labelAr: `تبديل عملة العرض ← ${CURRENCY_SPECS[nextCurrency].nameAr}`,
        subEn: 'USD · SAR · YER (Aden) · YER (Sana’a)',
        subAr: 'دولار · ريال سعودي · ريال يمني (عدن / صنعاء)',
        badge: nextCurrency,
        action: () => setCurrency(nextCurrency),
        icon: <Sparkles className="w-4 h-4 text-emerald-400" />,
      },
      {
        id: 'action-theme',
        section: 'ACTION',
        labelEn: `Switch visual theme → ${nextTheme.toUpperCase()}`,
        labelAr: `تبديل سمة المظهر ← ${nextTheme === 'dark' ? 'داكن' : nextTheme === 'light' ? 'فاتح' : 'صحراوي'}`,
        subEn: 'Dark Obsidian · Crisp Light · Desert Amber',
        subAr: 'داكن · فاتح · صحراوي',
        badge: nextTheme.toUpperCase(),
        action: () => setTheme(nextTheme),
        icon: <Sparkles className="w-4 h-4 text-sky-400" />,
      },
    ];
  }, [currency, locale, setCurrency, setLocale, setTheme, theme]);

  const allEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: JumpEntry[] = [];

    // Recent items when query is empty
    if (!q && recents.length > 0) {
      for (const r of recents) {
        list.push({
          id: `recent-${r.href}`,
          section: 'RECENT',
          labelEn: r.labelEn,
          labelAr: r.labelAr,
          subEn: r.subEn,
          subAr: r.subAr,
          href: r.href,
          icon: <Clock className="w-4 h-4 text-slate-400" />,
        });
      }
    }

    // Live Multi-Entity Trucks (normalized plate 1/46850, model Fuso, carrier, pricing, standby/sanad)
    const liveTrucks = liveResults?.trucks || [];
    for (const tr of liveTrucks.slice(0, q ? 12 : 4)) {
      const platePart = tr.plate_number ? `${tr.plate_number} · ` : '';
      list.push({
        id: `truck-${tr.vehicle_id}`,
        section: 'TRUCK',
        labelEn: `${platePart}${tr.make_model}`,
        labelAr: `${platePart}${tr.make_model}`,
        subEn: `${tr.truck_type.replace(/_/g, ' ')} · ${tr.corridor_label_en || tr.city_en || 'Yemen & GCC'}${tr.carrier_name_en ? ` · ${tr.carrier_name_en}` : ''}`,
        subAr: `${tr.truck_type.replace(/_/g, ' ')} · ${tr.corridor_label_ar || tr.city_ar || 'اليمن والخليج'}${tr.carrier_name_ar ? ` · ${tr.carrier_name_ar}` : ''}`,
        badge: tr.unclaimedLegacy
          ? 'REAL · UNCLAIMED'
          : tr.isSampleDemo
            ? 'DEMO'
            : 'LIVE TRUCK',
        matchedFields: tr.matchedFields,
        href: `/${tr.slug}`,
        icon: <Truck className="w-4 h-4 text-emerald-400" />,
      });
    }

    // Live Multi-Entity Shipments
    const liveShipments = liveResults?.shipments || [];
    for (const sh of liveShipments.slice(0, q ? 10 : 3)) {
      list.push({
        id: `shp-${sh.id}`,
        section: 'SHIPMENT',
        labelEn: `${sh.ref} — ${sh.titleEn}`,
        labelAr: `${sh.ref} — ${sh.titleAr}`,
        subEn: sh.route,
        subAr: sh.routeAr || sh.route,
        badge: sh.isSampleDemo ? 'DEMO LOAD' : 'LIVE LOAD',
        matchedFields: sh.matchedFields,
        href: `/${sh.slug}`,
        icon: <Package className="w-4 h-4 text-amber-400" />,
      });
    }

    // Live Multi-Entity Organizations (Transporters, Shippers, NGOs, 3PLs, Customs Brokers)
    const liveOrgs = liveResults?.organizations || [];
    for (const org of liveOrgs.slice(0, q ? 10 : 4)) {
      list.push({
        id: `org-${org.id}`,
        section: 'ORG',
        labelEn: org.nameEn,
        labelAr: org.nameAr,
        subEn: `${org.tenantType.replace(/_/g, ' ')} · ${org.cityEn}${org.ngoTenderEligible ? ' · >= 5 Certified Trucks' : ''}`,
        subAr: `${org.tenantType.replace(/_/g, ' ')} · ${org.cityAr}${org.ngoTenderEligible ? ' · ≥ 5 شاحنات معتمدة' : ''}`,
        badge: org.tenantType,
        matchedFields: org.matchedFields,
        href: `/${org.slug}`,
        icon: <Building2 className="w-4 h-4 text-sky-400" />,
      });
    }

    const matchEntry = (e: JumpEntry) => {
      if (!q) return true;
      return (
        e.labelEn.toLowerCase().includes(q) ||
        e.labelAr.toLowerCase().includes(q) ||
        e.subEn.toLowerCase().includes(q) ||
        e.subAr.toLowerCase().includes(q) ||
        (e.badge && e.badge.toLowerCase().includes(q)) ||
        (e.href && e.href.toLowerCase().includes(q))
      );
    };

    for (const p of staticPortals) if (matchEntry(p)) list.push(p);
    for (const pg of staticPages) if (matchEntry(pg)) list.push(pg);

    // Hub search from unified 110-hub registry
    const hubLimit = q ? 10 : 5;
    const hubs = searchGeoHubs(query).slice(0, hubLimit);
    for (const hub of hubs) {
      list.push({
        id: `hub-${hub.hub_code}`,
        section: 'HUB',
        labelEn: hub.name_en,
        labelAr: hub.name_ar,
        subEn: `${hub.governorate_or_region_en} · ${HUB_CATEGORY_LABELS[hub.hub_category].en}`,
        subAr: `${hub.governorate_or_region_ar} · ${HUB_CATEGORY_LABELS[hub.hub_category].ar}`,
        badge: `${hub.hub_code} · ${hub.country_iso2}`,
        href: `/${hub.slug}`,
        icon: <MapPin className="w-4 h-4 text-amber-400" />,
      });
    }

    for (const act of quickActions) if (matchEntry(act)) list.push(act);
    return list;
  }, [query, recents, liveResults, staticPortals, staticPages, quickActions]);

  const tabCounts = useMemo(() => {
    const trucks = allEntries.filter((e) => e.section === 'TRUCK').length;
    const shipments = allEntries.filter((e) => e.section === 'SHIPMENT').length;
    const orgs = allEntries.filter((e) => e.section === 'ORG').length;
    const portalsHubs = allEntries.filter(
      (e) => e.section === 'PORTAL' || e.section === 'PAGE' || e.section === 'HUB' || e.section === 'ACTION'
    ).length;
    return { all: allEntries.length, trucks, shipments, orgs, portalsHubs };
  }, [allEntries]);

  const entries = useMemo(() => {
    if (entityTab === 'ALL') return allEntries;
    if (entityTab === 'TRUCKS') return allEntries.filter((e) => e.section === 'TRUCK');
    if (entityTab === 'SHIPMENTS') return allEntries.filter((e) => e.section === 'SHIPMENT');
    if (entityTab === 'ORGS') return allEntries.filter((e) => e.section === 'ORG');
    return allEntries.filter(
      (e) => e.section === 'PORTAL' || e.section === 'PAGE' || e.section === 'HUB' || e.section === 'ACTION'
    );
  }, [allEntries, entityTab]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-jump-idx="${highlightIdx}"]`);
    if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIdx, open]);

  function executeEntry(entry: JumpEntry) {
    if (entry.action) {
      entry.action();
      onClose();
      return;
    }
    if (entry.href) {
      try {
        const nextRecent: StoredRecent = {
          href: entry.href,
          labelEn: entry.labelEn,
          labelAr: entry.labelAr,
          subEn: entry.subEn,
          subAr: entry.subAr,
        };
        const updated = [nextRecent, ...recents.filter((r) => r.href !== entry.href)].slice(0, 5);
        window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage error
      }
      router.push(entry.href);
      onClose();
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(Math.max(0, entries.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = entries[highlightIdx];
      if (target) executeEntry(target);
    }
  }

  const sections: {
    key: JumpEntry['section'];
    titleEn: string;
    titleAr: string;
  }[] = [
    { key: 'RECENT', titleEn: 'Recent Jumps', titleAr: 'آخر الزيارات' },
    { key: 'TRUCK', titleEn: 'Trucks & Fleet Units (Live & Sample)', titleAr: 'الشاحنات والأساطيل (حية ونموذجية)' },
    { key: 'SHIPMENT', titleEn: 'Shipments & Freight Loads', titleAr: 'الشحنات والعطاءات المفتوحة' },
    { key: 'ORG', titleEn: 'Transporters, Companies, NGOs & Brokers', titleAr: 'الناقلون والشركات والمنظمات والمخلّصون' },
    { key: 'PORTAL', titleEn: 'Portals & Admin Consoles', titleAr: 'البوابات ولوحات التحكم' },
    { key: 'PAGE', titleEn: 'Marketplace & Tools', titleAr: 'السوق والأدوات' },
    { key: 'HUB', titleEn: 'Yemen & GCC Logistics Hubs (110)', titleAr: 'محاور ومنافذ اليمن والخليج (110)' },
    { key: 'ACTION', titleEn: 'Quick Preferences', titleAr: 'تبديل سريع للإعدادات' },
  ];

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Quick Jump & Global Search', 'البحث السريع والتنقل')}
      className="fixed inset-0 z-[90] flex items-start justify-center bg-slate-950/65 backdrop-blur-md px-4 pt-16 sm:pt-24"
      onClick={onClose}
    >
      <div
        className="glass-popover sm-modal-pop w-full max-w-2xl rounded-2xl overflow-hidden flex flex-col max-h-[min(78vh,620px)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Row */}
        <div className="glass-popover-header px-4 py-3.5 border-b border-slate-700/70 flex items-center gap-3 shrink-0">
          <Search className="w-4 h-4 text-amber-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t(
              'Search plate (e.g. 1/46850, Fuso), shipments, carriers, companies, NGOs, customs, hubs...',
              'ابحث برقم اللوحة (مثل 1/46850، Fuso)، الشحنات، الناقلين، الشركات، المنظمات، الجمارك، المحاور...'
            )}
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none min-w-0"
          />
          {searchingLive && (
            <span className="text-[10px] font-mono text-amber-400 shrink-0">
              {t('Searching...', 'بحث...')}
            </span>
          )}
          {(query || entityTab !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setEntityTab('ALL');
              }}
              aria-label={t('Clear search', 'مسح البحث')}
              className="px-2 py-1 rounded-md text-[11px] font-semibold text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              {t('Clear', 'مسح')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close search', 'إغلاق')}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Multi-Entity Scope Tabs */}
        <div className="px-3 py-2 border-b border-slate-700/60 flex flex-wrap items-center gap-1.5 shrink-0 bg-slate-950/40">
          {(
            [
              { id: 'ALL', en: 'All', ar: 'الكل', count: tabCounts.all },
              { id: 'TRUCKS', en: 'Trucks', ar: 'الشاحنات', count: tabCounts.trucks },
              { id: 'SHIPMENTS', en: 'Shipments', ar: 'الشحنات', count: tabCounts.shipments },
              { id: 'ORGS', en: 'Transporters & Companies', ar: 'الناقلون والشركات', count: tabCounts.orgs },
              { id: 'PORTALS_HUBS', en: 'Portals & Corridors', ar: 'البوابات والممرات', count: tabCounts.portalsHubs },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setEntityTab(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                entityTab === tab.id
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-900/70 text-slate-300 hover:text-white border border-slate-700/60'
              }`}
            >
              <span>{isAr ? tab.ar : tab.en}</span>
              <span className="font-mono text-[10px] opacity-80">({tab.count})</span>
            </button>
          ))}
        </div>

        {/* Scrollable Results */}
        <div ref={listRef} className="soft-scroll flex-1 overflow-y-auto p-2 space-y-3">
          {entries.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <div className="text-sm font-bold text-slate-200">
                {t('No matching hubs, portals, or actions', 'لا توجد نتائج مطابقة لبحثك')}
              </div>
              <p className="text-xs text-slate-400">
                {t(
                  'Try Aden, Riyadh, Al-Wadiah, Jebel Ali, Salalah, Shipper Portal, or Super Admin.',
                  'جرّب: عدن، الرياض، منفذ الوديعة، جبل علي، صلالة، بوابة الشاحن، أو الإدارة العليا.'
                )}
              </p>
            </div>
          ) : (
            sections.map((sec) => {
              const secItems = entries.filter((e) => e.section === sec.key);
              if (secItems.length === 0) return null;
              return (
                <div key={sec.key}>
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-400/90">
                    {isAr ? sec.titleAr : sec.titleEn}
                  </div>
                  <div className="space-y-0.5 mt-0.5">
                    {secItems.map((item) => {
                      const flatIdx = entries.indexOf(item);
                      const active = flatIdx === highlightIdx;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-jump-idx={flatIdx}
                          data-highlighted={active ? 'true' : 'false'}
                          onMouseEnter={() => setHighlightIdx(flatIdx)}
                          onClick={() => executeEntry(item)}
                          className="glass-popover-item w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-start cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-slate-900/80 border border-slate-700/70 flex items-center justify-center shrink-0">
                              {item.icon}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-slate-100 truncate">
                                {isAr ? item.labelAr : item.labelEn}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {isAr ? item.subAr : item.subEn}
                              </div>
                              {item.matchedFields && item.matchedFields.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {item.matchedFields.slice(0, 3).map((mf) => (
                                    <span
                                      key={mf}
                                      className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-mono font-bold"
                                    >
                                      {mf}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {item.badge && (
                              <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-900/90 border border-slate-700/80 text-amber-400">
                                {item.badge}
                              </span>
                            )}
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 rtl:rotate-180" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="glass-popover-header px-4 py-2 border-t border-slate-700/70 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
          <div className="flex items-center gap-3 font-mono">
            <span>↑↓ {t('Navigate', 'تنقل')}</span>
            <span>↵ {t('Open', 'فتح')}</span>
            <span>ESC {t('Close', 'إغلاق')}</span>
          </div>
          <span className="font-mono text-amber-400/90">
            {entries.length} {t('results', 'نتيجة')}
          </span>
        </div>
      </div>
    </div>
  );
}
