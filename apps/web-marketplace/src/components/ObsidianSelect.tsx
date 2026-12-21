'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export const OBSIDIAN_OTHER_VALUE = 'OTHER';

export interface ObsidianSelectOption {
  value: string;
  label: string;
  hint?: string;
  group?: string;
  disabled?: boolean;
}

export interface ObsidianSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly ObsidianSelectOption[];
  label?: string;
  placeholder?: string;
  locale?: 'ar' | 'en';
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  ariaLabel?: string;
  /** Enables universal `OTHER` / `أخرى` option with paired obsidian/amber custom text input */
  allowOther?: boolean;
  otherLabelEn?: string;
  otherLabelAr?: string;
  customValue?: string;
  onCustomValueChange?: (val: string) => void;
  customPlaceholder?: string;
}

/**
 * Accessible obsidian/amber custom dropdown replacing native OS-blue `<select>` elements.
 * Strict dark obsidian surface, full RTL/LTR support, keyboard navigation (ArrowUp/ArrowDown/Enter/Escape).
 */
export function ObsidianSelect({
  value,
  onChange,
  options,
  label,
  placeholder,
  locale = 'en',
  disabled = false,
  compact = false,
  className = '',
  ariaLabel,
  allowOther = false,
  otherLabelEn = 'Other (Custom)',
  otherLabelAr = 'أخرى (تخصيص)',
  customValue,
  onCustomValueChange,
  customPlaceholder,
}: ObsidianSelectProps) {
  const isAr = locale === 'ar';
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState<number>(-1);
  const [localCustomValue, setLocalCustomValue] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const resolvedCustomValue = customValue !== undefined ? customValue : localCustomValue;
  const handleCustomChange = (next: string) => {
    if (customValue === undefined) setLocalCustomValue(next);
    onCustomValueChange?.(next);
  };

  const effectiveOptions = useMemo<readonly ObsidianSelectOption[]>(() => {
    if (!allowOther || options.some((opt) => opt.value === OBSIDIAN_OTHER_VALUE)) {
      return options;
    }
    return [
      ...options,
      {
        value: OBSIDIAN_OTHER_VALUE,
        label: isAr ? otherLabelAr : otherLabelEn,
        hint: isAr ? 'أدخل قيمة مخصصة أدناه' : 'Specify custom value below',
      },
    ];
  }, [allowOther, options, isAr, otherLabelAr, otherLabelEn]);

  const selectedOption = useMemo(
    () => effectiveOptions.find((opt) => opt.value === value) || null,
    [effectiveOptions, value]
  );

  const grouped = useMemo(() => {
    const groups: Array<{ name: string | null; items: Array<ObsidianSelectOption & { flatIndex: number }> }> = [];
    const byName = new Map<string | null, Array<ObsidianSelectOption & { flatIndex: number }>>();
    effectiveOptions.forEach((opt, flatIndex) => {
      const key = opt.group || null;
      if (!byName.has(key)) {
        const list: Array<ObsidianSelectOption & { flatIndex: number }> = [];
        byName.set(key, list);
        groups.push({ name: key, items: list });
      }
      byName.get(key)!.push({ ...opt, flatIndex });
    });
    return groups;
  }, [effectiveOptions]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        const idx = effectiveOptions.findIndex((o) => o.value === value && !o.disabled);
        setHighlightIdx(idx >= 0 ? idx : 0);
      }
      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        handleToggle();
      } else if (
        highlightIdx >= 0 &&
        highlightIdx < effectiveOptions.length &&
        !effectiveOptions[highlightIdx].disabled
      ) {
        onChange(effectiveOptions[highlightIdx].value);
        setOpen(false);
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        handleToggle();
        return;
      }
      if (effectiveOptions.length === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let next = highlightIdx;
      for (let tries = 0; tries < effectiveOptions.length; tries += 1) {
        next = (next + step + effectiveOptions.length) % effectiveOptions.length;
        if (!effectiveOptions[next].disabled) {
          setHighlightIdx(next);
          break;
        }
      }
    }
  };

  return (
    <div
      ref={containerRef}
      dir={isAr ? 'rtl' : 'ltr'}
      className={`relative ${className}`}
    >
      {label && (
        <span className="block text-xs font-bold text-slate-300 mb-1">{label}</span>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel || label || placeholder}
        className={`w-full rounded-xl border border-amber-500/30 bg-slate-950 text-slate-100 flex items-center justify-between gap-2 text-start transition-colors focus:border-amber-400 focus:outline-none ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
        } ${
          disabled
            ? 'opacity-55 cursor-not-allowed'
            : 'hover:border-amber-500/60 hover:bg-slate-900 cursor-pointer'
        }`}
      >
        <span className="truncate font-semibold">
          {value === OBSIDIAN_OTHER_VALUE && resolvedCustomValue.trim()
            ? `${isAr ? 'أخرى:' : 'Other:'} ${resolvedCustomValue.trim()}`
            : selectedOption
              ? selectedOption.label
              : placeholder || (isAr ? 'اختر...' : 'Select...')}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-amber-400 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1.5 w-full min-w-[180px] max-h-64 overflow-y-auto rounded-xl border border-amber-500/35 bg-slate-950 p-1 shadow-2xl shadow-black/60"
        >
          {grouped.map((grp, gIdx) => (
            <div key={grp.name || `g-${gIdx}`} className={gIdx > 0 ? 'mt-1 pt-1 border-t border-slate-800/80' : ''}>
              {grp.name && (
                <div className="px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-400/80">
                  {grp.name}
                </div>
              )}
              {grp.items.map((opt) => {
                const isSelected = opt.value === value;
                const isHighlighted = opt.flatIndex === highlightIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => setHighlightIdx(opt.flatIndex)}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full rounded-lg px-2.5 py-2 text-xs text-start flex items-center justify-between gap-2 transition-colors ${
                      opt.disabled
                        ? 'opacity-40 cursor-not-allowed text-slate-500'
                        : isSelected
                          ? 'bg-amber-500/20 text-amber-300 font-extrabold cursor-pointer'
                          : isHighlighted
                            ? 'bg-amber-500/15 text-slate-100 font-semibold cursor-pointer'
                            : 'text-slate-200 hover:bg-amber-500/15 hover:text-amber-200 cursor-pointer'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{opt.label}</span>
                      {opt.hint && (
                        <span className="block truncate text-[10px] text-slate-400 font-normal">
                          {opt.hint}
                        </span>
                      )}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-amber-400" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {allowOther && value === OBSIDIAN_OTHER_VALUE && (
        <input
          type="text"
          value={resolvedCustomValue}
          onChange={(e) => handleCustomChange(e.target.value)}
          placeholder={
            customPlaceholder ||
            (isAr ? 'أدخل القيمة المخصصة (أخرى)...' : 'Enter custom value (Other)...')
          }
          aria-label={isAr ? 'قيمة مخصصة (أخرى)' : 'Custom other value'}
          className="mt-1.5 w-full rounded-xl border border-amber-500/40 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
        />
      )}
    </div>
  );
}
