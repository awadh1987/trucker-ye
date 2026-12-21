'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  Check,
  ChevronDown,
  Globe2,
  MapPin,
  Plane,
  Search,
  Shield,
  Truck,
  X,
} from 'lucide-react';
import {
  GLOBAL_PORT_MODE_LABELS,
  GLOBAL_PORTS_STARTER_PACK,
  findGlobalPortByCode,
  searchGlobalPortsLocal,
  type GlobalPortEntry,
  type GlobalPortMode,
  type LocaleCode,
} from '@trucker-os/shared-contracts';

export interface GlobalPortComboboxProps {
  value: string;
  onChange: (value: string, port?: GlobalPortEntry) => void;
  locale: LocaleCode;
  label?: string;
  placeholder?: string;
  placeholderEn?: string;
  placeholderAr?: string;
  initialMode?: GlobalPortMode | 'ALL';
  modeFilter?: GlobalPortMode | 'ALL';
  valueMode?: 'code' | 'name';
  compact?: boolean;
  allowCustomFallback?: boolean;
  id?: string;
}

const MODE_OPTIONS: Array<{ id: GlobalPortMode | 'ALL'; en: string; ar: string }> = [
  { id: 'ALL', en: 'All', ar: 'الكل' },
  { id: 'SEA', en: 'Sea', ar: 'بحري' },
  { id: 'AIR', en: 'Air', ar: 'جوي' },
  { id: 'LAND_BORDER', en: 'Border', ar: 'منفذ بري' },
  { id: 'INLAND_CHECKPOINT', en: 'Inland', ar: 'نقطة داخلية' },
];

function ModeIcon({ mode }: { mode: GlobalPortMode }) {
  if (mode === 'SEA') return <Anchor className="h-3.5 w-3.5 text-sky-400 shrink-0" />;
  if (mode === 'AIR') return <Plane className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
  if (mode === 'LAND_BORDER') return <Truck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />;
  return <Shield className="h-3.5 w-3.5 text-violet-400 shrink-0" />;
}

export function GlobalPortCombobox({
  value,
  onChange,
  locale,
  label,
  placeholder,
  placeholderEn = 'Search world ports, IATA airports, UN/LOCODE, Shahen, Afar...',
  placeholderAr = 'ابحث عن الموانئ العالمية، مطارات IATA، منفذ شحن، عفار، عدن، صلالة...',
  initialMode = 'ALL',
  modeFilter: externalModeFilter,
  valueMode = 'code',
  compact = false,
  allowCustomFallback = true,
  id,
}: GlobalPortComboboxProps) {
  const isAr = locale === 'ar';
  const resolvedPlaceholderEn = placeholder || placeholderEn;
  const resolvedPlaceholderAr = placeholder || placeholderAr;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [customEntryMode, setCustomEntryMode] = useState(false);
  const [customPortText, setCustomPortText] = useState('');
  const [modeFilter, setModeFilter] = useState<GlobalPortMode | 'ALL'>(externalModeFilter ?? initialMode);
  const [remotePorts, setRemotePorts] = useState<GlobalPortEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (externalModeFilter) {
      setModeFilter(externalModeFilter);
    }
  }, [externalModeFilter]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleOutside);
      const timer = setTimeout(() => inputRef.current?.focus(), 15);
      return () => {
        document.removeEventListener('mousedown', handleOutside);
        clearTimeout(timer);
      };
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  // Live query against GET /api/v2/phase12/ports with instant starter-pack fallback
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (modeFilter !== 'ALL') params.set('mode', modeFilter);
        params.set('limit', '60');
        const res = await fetch(`/api/v2/phase12/ports?${params.toString()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { ports?: GlobalPortEntry[] };
        if (!cancelled && Array.isArray(data.ports)) {
          setRemotePorts(data.ports);
        }
      } catch {
        // Keep local curated fallback silently
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, modeFilter]);

  const selectedPort = useMemo(() => {
    const fromRemote = remotePorts?.find(
      (p) =>
        p.code.toLowerCase() === (value || '').trim().toLowerCase() ||
        p.name_en.toLowerCase() === (value || '').trim().toLowerCase() ||
        p.name_ar === (value || '').trim()
    );
    return fromRemote || findGlobalPortByCode(value);
  }, [remotePorts, value]);

  const displayedPorts = useMemo(() => {
    if (remotePorts !== null) return remotePorts;
    return searchGlobalPortsLocal(query, { mode: modeFilter, limit: 60 });
  }, [remotePorts, query, modeFilter]);

  const handleSelect = (port: GlobalPortEntry) => {
    const nextVal = valueMode === 'name' ? (isAr ? port.name_ar : port.name_en) : port.code;
    onChange(nextVal, port);
    setCustomEntryMode(false);
    setOpen(false);
    setQuery('');
  };

  const handleApplyCustomPort = (rawInput?: string) => {
    const clean = (rawInput ?? customPortText).trim();
    if (!clean) return;
    const slug = clean
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 18);
    const customCode = `CUSTOM-${slug || 'LOC'}`;
    const customMode: GlobalPortMode =
      modeFilter === 'ALL' ? 'INLAND_CHECKPOINT' : modeFilter;
    const synthetic: GlobalPortEntry = {
      code: customCode,
      name_en: clean,
      name_ar: clean,
      country_iso2: 'XX',
      city: clean,
      mode: customMode,
      lat: 0,
      lng: 0,
      is_active: true,
    };
    const nextVal = valueMode === 'name' ? clean : clean;
    onChange(nextVal, synthetic);
    setCustomPortText(clean);
    setCustomEntryMode(false);
    setOpen(false);
    setQuery('');
  };

  return (
    <div
      ref={containerRef}
      dir={isAr ? 'rtl' : 'ltr'}
      className={`relative w-full min-w-0 ${open ? 'z-[85]' : 'z-10'}`}
    >
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-300"
        >
          <Globe2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
          <span>{label}</span>
        </label>
      )}

      <button
        id={id}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-slate-950/90 text-start text-slate-100 hover:border-amber-400/60 focus:border-amber-400 focus:outline-none cursor-pointer transition-colors ${
          compact ? 'px-3 py-2 text-xs' : 'px-3.5 py-2.5 text-xs sm:text-sm'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selectedPort ? (
            <ModeIcon mode={selectedPort.mode} />
          ) : (
            <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          )}
          {selectedPort ? (
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-bold text-slate-100">
                {isAr ? selectedPort.name_ar : selectedPort.name_en}
              </span>
              {!compact && (
                <span className="truncate text-[11px] text-slate-400">
                  <span className="font-mono font-bold text-amber-400">
                    {selectedPort.iata_code || selectedPort.unlocode || selectedPort.code}
                  </span>
                  {' · '}
                  {selectedPort.city}, {selectedPort.country_iso2}
                  {' · '}
                  {isAr
                    ? GLOBAL_PORT_MODE_LABELS[selectedPort.mode].ar
                    : GLOBAL_PORT_MODE_LABELS[selectedPort.mode].en}
                </span>
              )}
            </span>
          ) : value ? (
            <span className="truncate font-semibold text-slate-200">{value}</span>
          ) : (
            <span className="truncate text-slate-400">
              {isAr ? resolvedPlaceholderAr : resolvedPlaceholderEn}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-amber-400/80 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute start-0 top-full mt-1.5 flex w-full min-w-[300px] sm:min-w-[360px] max-w-[min(94vw,440px)] flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-slate-950 shadow-2xl"
        >
          <div className="border-b border-slate-800 bg-slate-950 p-2.5 space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-amber-400/80" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isAr ? resolvedPlaceholderAr : resolvedPlaceholderEn}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pe-8 ps-8 text-xs text-slate-100 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-300 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {MODE_OPTIONS.map((m) => {
                const active = modeFilter === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModeFilter(m.id)}
                    className={`rounded-lg px-2.5 py-1 text-[10px] font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500 text-slate-950'
                        : 'border border-slate-800 bg-slate-900 text-slate-300 hover:border-amber-500/40'
                    }`}
                  >
                    {isAr ? m.ar : m.en}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
              <span>
                {loading
                  ? isAr
                    ? 'جاري البحث في فهرس الموانئ...'
                    : 'Searching global ports...'
                  : isAr
                    ? `${displayedPorts.length} ميناء / مطار / منفذ (${GLOBAL_PORTS_STARTER_PACK.length}+ عالمي)`
                    : `${displayedPorts.length} port(s) matched (${GLOBAL_PORTS_STARTER_PACK.length}+ curated global)`}
              </span>
              <span className="text-amber-400">UN/LOCODE · IATA</span>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5 space-y-1 bg-slate-950">
            {displayedPorts.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 space-y-2.5">
                <div>
                  {isAr
                    ? 'لا توجد موانئ مطابقة في الفهرس. يمكنك إدخال ميناء أو منفذ مخصص أدناه.'
                    : 'No matching port in catalog. You can enter a custom port or checkpoint below.'}
                </div>
                {allowCustomFallback && query.trim() && (
                  <button
                    type="button"
                    onClick={() => handleApplyCustomPort(query)}
                    className="rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                  >
                    {isAr
                      ? `استخدام "${query.trim()}" كموقع مخصص (أخرى)`
                      : `Use "${query.trim()}" as Custom Location (Other)`}
                  </button>
                )}
              </div>
            ) : (
              displayedPorts.map((port) => {
                const isSelected = selectedPort?.code === port.code;
                return (
                  <button
                    key={port.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(port)}
                    className={`flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-start transition-colors cursor-pointer ${
                      isSelected
                        ? 'border border-amber-500/50 bg-amber-500/15 text-amber-200'
                        : 'border border-transparent hover:border-amber-500/30 hover:bg-slate-900 text-slate-100'
                    }`}
                  >
                    <span className="flex min-w-0 items-start gap-2">
                      <span className="mt-0.5">
                        <ModeIcon mode={port.mode} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-bold">
                          {isAr ? port.name_ar : port.name_en}
                        </span>
                        <span className="block truncate text-[11px] text-slate-400">
                          {port.city} · {port.country_iso2} ·{' '}
                          {isAr
                            ? GLOBAL_PORT_MODE_LABELS[port.mode].ar
                            : GLOBAL_PORT_MODE_LABELS[port.mode].en}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-end font-mono">
                      <span className="flex items-center justify-end gap-1 text-[11px] font-extrabold text-amber-400">
                        <span>{port.iata_code || port.unlocode || port.code}</span>
                        {isSelected && <Check className="h-3 w-3 text-emerald-400" />}
                      </span>
                      {port.icao_code && (
                        <span className="block text-[10px] text-slate-500">{port.icao_code}</span>
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Universal OTHER / أخرى Custom Port / Checkpoint Fallback */}
          {allowCustomFallback && (
            <div className="border-t border-slate-800 bg-slate-950 p-2 space-y-2">
              {!customEntryMode ? (
                <button
                  type="button"
                  onClick={() => {
                    setCustomPortText(query.trim() || (!selectedPort ? value : ''));
                    setCustomEntryMode(true);
                  }}
                  className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-1.5 text-start text-xs font-bold text-amber-300 hover:bg-amber-500/15 transition-colors cursor-pointer flex items-center justify-between gap-2"
                >
                  <span>
                    {isAr
                      ? 'أخرى — إدخال ميناء / مطار / منفذ مخصص'
                      : 'Other — Enter custom port / airport / checkpoint'}
                  </span>
                  <span className="font-mono text-[10px] text-amber-400">OTHER</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customPortText}
                    onChange={(e) => setCustomPortText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyCustomPort();
                      }
                    }}
                    placeholder={
                      isAr
                        ? 'اكتب اسم الميناء أو النقطة المخصصة...'
                        : 'Type custom port, warehouse, or checkpoint...'
                    }
                    className="flex-1 rounded-lg border border-amber-500/40 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleApplyCustomPort()}
                    className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-slate-950 cursor-pointer shrink-0"
                  >
                    {isAr ? 'تأكيد' : 'Apply'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
