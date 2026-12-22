'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EQUIPMENT_CATEGORIES,
  MASTER_EQUIPMENT_CATALOG,
  findEquipmentSpec,
  searchEquipmentCatalog,
  type EquipmentCategoryId,
  type EquipmentSpec,
  type LocaleCode,
  type TruckType,
} from '@trucker-os/shared-contracts';
import { Check, ChevronDown, RotateCcw, Search, Snowflake, Star, Truck, X } from 'lucide-react';

interface EquipmentSelectProps {
  value: string;
  onChange: (code: string, spec?: EquipmentSpec) => void;
  locale: LocaleCode;
  label?: string;
  includeAllOption?: boolean;
  allLabelEn?: string;
  allLabelAr?: string;
  compact?: boolean;
  favoriteCodes?: string[];
  onToggleFavorite?: (code: TruckType) => void;
  /** Enables universal OTHER / أخرى custom equipment entry with inline obsidian/amber text input */
  allowOther?: boolean;
  customEquipmentLabel?: string;
  onCustomEquipmentLabelChange?: (label: string) => void;
  otherLabelEn?: string;
  otherLabelAr?: string;
  id?: string;
}

/**
 * Searchable, categorized 22-type Commercial Truck & Equipment Selector
 * rendered on a sleek dark translucent glass popover with payload metadata and favorites.
 */
export function EquipmentSelect({
  value,
  onChange,
  locale,
  label,
  includeAllOption = false,
  allLabelEn = 'All 22 Equipment Types',
  allLabelAr = 'جميع أنواع الشاحنات (22 نوعاً)',
  compact = false,
  favoriteCodes = [],
  onToggleFavorite,
  allowOther = false,
  customEquipmentLabel = '',
  onCustomEquipmentLabelChange,
  otherLabelEn = 'Other (Custom Truck / Trailer Type)',
  otherLabelAr = 'أخرى (تخصيص نوع الشاحنة / المقطورة)',
  id,
}: EquipmentSelectProps) {
  const isAr = locale === 'ar';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<EquipmentCategoryId | 'ALL'>('ALL');
  const [highlightIdx, setHighlightIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    const t = setTimeout(() => inputRef.current?.focus(), 15);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      clearTimeout(t);
    };
  }, [open]);

  const selectedSpec = useMemo(() => {
    if (includeAllOption && (value === 'ALL' || !value)) return undefined;
    return findEquipmentSpec(value);
  }, [value, includeAllOption]);

  const filtered = useMemo(
    () => searchEquipmentCatalog(query, activeCategory),
    [query, activeCategory]
  );

  const grouped = useMemo(() => {
    const sections: { key: string; titleEn: string; titleAr: string; items: EquipmentSpec[] }[] = [];

    if (favoriteCodes.length > 0 && !query.trim() && activeCategory === 'ALL') {
      const favItems = favoriteCodes
        .map((c) => MASTER_EQUIPMENT_CATALOG.find((item) => item.code === c))
        .filter((x): x is EquipmentSpec => Boolean(x));
      if (favItems.length > 0) {
        sections.push({
          key: 'favorites',
          titleEn: `Favorite Trucks (${favItems.length})`,
          titleAr: `الشاحنات المفضلة (${favItems.length})`,
          items: favItems,
        });
      }
    }

    for (const cat of EQUIPMENT_CATEGORIES) {
      const items = filtered.filter((item) => item.category === cat.id);
      if (items.length > 0) {
        sections.push({
          key: cat.id,
          titleEn: `${cat.labelEn} (${items.length})`,
          titleAr: `${cat.labelAr} (${items.length})`,
          items,
        });
      }
    }

    return sections;
  }, [filtered, favoriteCodes, query, activeCategory]);

  const flatItems = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);
  const hasFilters = Boolean(query.trim()) || activeCategory !== 'ALL';

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, activeCategory, open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const item = listRef.current.querySelector(`[data-eq-idx="${highlightIdx}"]`);
    if (item && typeof (item as HTMLElement).scrollIntoView === 'function') {
      (item as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIdx, open]);

  function handleSelect(spec?: EquipmentSpec) {
    if (!spec) {
      onChange('ALL', undefined);
    } else {
      onChange(spec.code, spec);
    }
    setOpen(false);
    setQuery('');
  }

  function handleResetFilters() {
    setQuery('');
    setActiveCategory('ALL');
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(Math.max(0, flatItems.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatItems[highlightIdx];
      if (target) handleSelect(target);
    }
  }

  return (
    <div ref={containerRef} className={`relative w-full min-w-0 ${open ? 'z-[75]' : 'z-10'}`}>
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]"
        >
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`theme-input flex w-full min-w-0 items-center justify-between gap-2 rounded-xl text-start cursor-pointer hover:border-amber-500/60 focus:border-amber-500 focus:outline-none ${
          compact ? 'px-3 py-2 text-xs' : 'px-3.5 py-2.5 text-xs sm:text-sm'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selectedSpec?.isColdChain ? (
            <Snowflake className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          ) : (
            <Truck className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          )}
          {value === 'OTHER' && allowOther ? (
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold text-amber-300">
                {customEquipmentLabel.trim()
                  ? `${isAr ? 'أخرى:' : 'Other:'} ${customEquipmentLabel.trim()}`
                  : isAr
                    ? otherLabelAr
                    : otherLabelEn}
              </span>
            </span>
          ) : selectedSpec ? (
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {isAr ? selectedSpec.nameAr : selectedSpec.nameEn}
              </span>
              {!compact && (
                <span className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                  {selectedSpec.typicalPayloadMinTons}–{selectedSpec.typicalPayloadMaxTons}{' '}
                  {isAr ? 'طن' : 't'} · ${(selectedSpec.perKmRateCents / 100).toFixed(2)}/km
                </span>
              )}
            </span>
          ) : (
            <span className="truncate font-medium text-[var(--text-primary)]">
              {isAr ? allLabelAr : allLabelEn}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-150 ${
            open ? 'rotate-180 text-amber-400' : ''
          }`}
        />
      </button>

      {open && (
        <div className="glass-popover absolute start-0 top-full mt-1.5 flex w-full min-w-[290px] sm:min-w-[345px] max-w-[min(94vw,430px)] flex-col overflow-hidden rounded-xl">
          {/* Row 1: Search Input + Row 2: Category Filter Chips + Live Count/Reset */}
          <div className="glass-popover-header shrink-0 border-b border-slate-700/70 p-2.5 space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isAr
                    ? 'ابحث بين 22 نوع شاحنة ومقطورة (سطحة، براد، لوبويد، صهريج)...'
                    : 'Search 22 truck & trailer types (flatbed, reefer, lowboy, tanker)...'
                }
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950/75 py-1.5 pe-8 ps-8 text-xs text-slate-100 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => setActiveCategory('ALL')}
                className={`whitespace-nowrap shrink-0 rounded-md px-2 py-1 text-[10px] font-bold transition-colors cursor-pointer ${
                  activeCategory === 'ALL'
                    ? 'bg-amber-500 text-slate-950'
                    : 'border border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-amber-400/60 hover:text-white'
                }`}
              >
                {isAr ? `الكل (${MASTER_EQUIPMENT_CATALOG.length})` : `All (${MASTER_EQUIPMENT_CATALOG.length})`}
              </button>
              {EQUIPMENT_CATEGORIES.map((cat) => {
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500 text-slate-950'
                        : 'border border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-amber-400/60 hover:text-white'
                    }`}
                  >
                    {isAr ? cat.labelAr.split(' ')[0] : cat.labelEn.split(' ')[0]}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span className="font-mono tabular-nums">
                {isAr
                  ? `عرض ${filtered.length} من ${MASTER_EQUIPMENT_CATALOG.length} نوع شاحنة`
                  : `Showing ${filtered.length} of ${MASTER_EQUIPMENT_CATALOG.length} truck types`}
              </span>
              {hasFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Single Soft-Scroll Categorized List */}
          <div ref={listRef} className="soft-scroll max-h-80 overflow-y-auto p-1.5">
            {includeAllOption && (
              <button
                type="button"
                onClick={() => handleSelect(undefined)}
                data-selected={value === 'ALL' || !value ? 'true' : 'false'}
                className="glass-popover-item mb-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-start text-xs font-semibold cursor-pointer"
              >
                <span>{isAr ? allLabelAr : allLabelEn}</span>
                {(value === 'ALL' || !value) && <Check className="h-3.5 w-3.5 text-amber-400" />}
              </button>
            )}

            {grouped.length === 0 ? (
              <div className="px-3 py-6 text-center space-y-2">
                <div className="text-xs text-slate-300">
                  {isAr
                    ? 'لا توجد شاحنة مطابقة لبحثك. جرّب: سطحة، براد، حاوية، صهريج، لوبويد.'
                    : 'No equipment matched your search. Try flatbed, reefer, lowboy, chassis, or tanker.'}
                </div>
                {hasFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-[11px] font-bold text-amber-400 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{isAr ? 'إظهار جميع الأنواع' : 'Show all 22 types'}</span>
                  </button>
                )}
              </div>
            ) : (
              grouped.map((group) => (
                <div key={group.key} className="mb-2 last:mb-0">
                  <div className="glass-popover-header sticky top-0 z-10 rounded-md px-2.5 py-1.5 text-[10px] font-bold tracking-wide text-amber-400">
                    {isAr ? group.titleAr : group.titleEn}
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {group.items.map((spec) => {
                      const flatIdx = flatItems.indexOf(spec);
                      const isSelected = selectedSpec?.code === spec.code;
                      const isHighlighted = flatIdx === highlightIdx;
                      const isFav = favoriteCodes.includes(spec.code);
                      return (
                        <div
                          key={`${group.key}-${spec.code}`}
                          data-eq-idx={flatIdx}
                          data-selected={isSelected ? 'true' : 'false'}
                          data-highlighted={isHighlighted ? 'true' : 'false'}
                          onMouseEnter={() => setHighlightIdx(flatIdx)}
                          className="glass-popover-item flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelect(spec)}
                            className="min-w-0 flex-1 text-start cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                              <span className="truncate">{isAr ? spec.nameAr : spec.nameEn}</span>
                              {spec.isColdChain && (
                                <Snowflake className="h-3 w-3 shrink-0 text-sky-400" />
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                              {isAr ? spec.notesAr : spec.notesEn}
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <div className="text-end font-mono">
                              <span className="block text-[11px] font-bold text-amber-400">
                                {spec.typicalPayloadMinTons}–{spec.typicalPayloadMaxTons}t
                              </span>
                              <span className="block text-[10px] text-slate-400">
                                ${(spec.perKmRateCents / 100).toFixed(2)}/km
                              </span>
                            </div>
                            {onToggleFavorite && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleFavorite(spec.code);
                                }}
                                aria-label={
                                  isFav
                                    ? isAr
                                      ? 'إزالة من المفضلة'
                                      : 'Remove favorite'
                                    : isAr
                                      ? 'إضافة للمفضلة'
                                      : 'Save favorite truck'
                                }
                                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-400 cursor-pointer"
                              >
                                <Star
                                  className={`h-3.5 w-3.5 ${
                                    isFav ? 'fill-amber-400 text-amber-400' : ''
                                  }`}
                                />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}

            {allowOther && (
              <div className="mt-1.5 border-t border-amber-500/20 pt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onChange('OTHER', undefined);
                    setOpen(false);
                    setQuery('');
                  }}
                  data-selected={value === 'OTHER' ? 'true' : 'false'}
                  className="glass-popover-item flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-start text-xs font-bold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
                >
                  <span>{isAr ? otherLabelAr : otherLabelEn}</span>
                  {value === 'OTHER' && <Check className="h-3.5 w-3.5 text-amber-400" />}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {allowOther && value === 'OTHER' && onCustomEquipmentLabelChange && (
        <input
          type="text"
          value={customEquipmentLabel}
          onChange={(e) => onCustomEquipmentLabelChange(e.target.value)}
          placeholder={
            isAr
              ? 'أدخل نوع الشاحنة أو المقطورة المخصصة (مثل: كرين هيدروليك 50 طن)...'
              : 'Specify custom truck / trailer type (e.g. 50T Hydraulic Crane)...'
          }
          className="mt-2 w-full rounded-xl border border-amber-500/40 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
        />
      )}
    </div>
  );
}
