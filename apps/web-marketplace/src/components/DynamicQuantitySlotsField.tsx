'use client';

import React, { useMemo } from 'react';
import { Calculator, Layers, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import {
  DEFAULT_CBM_PER_FEU_RATIO,
  QUANTITY_UNIT_GROUP_LABELS,
  deriveLegacyMetricsFromQuantitySlots,
  getQuantityUnitsForTenant,
  type LocaleCode,
  type QuantitySlotEntry,
  type TransportModalityCode,
} from '@trucker-os/shared-contracts';
import { ObsidianSelect } from './ObsidianSelect';

export interface DynamicQuantitySlotsFieldProps {
  locale: LocaleCode;
  label?: string;
  helperText?: string;
  tenantType?: string | null;
  activeMode?: TransportModalityCode | null;
  slots: QuantitySlotEntry[];
  onChange: (nextSlots: QuantitySlotEntry[]) => void;
  cbmPerFeuRatio?: number;
  readOnly?: boolean;
  showEscrow1010Badge?: boolean;
  compact?: boolean;
}

/**
 * Reusable Obsidian/Amber Dynamic Quantity Slots & Unit Selector.
 *
 * Replaces fixed 3-box Pallets / Weight (MT) / Volume (CBM) grids with
 * extensible unit slots covering Sea Containers (FEU/TEU/20FT_GP/40FT_HC/40FT_REEFER/ISO_TANK),
 * Trucks (FLATBED/REEFER_TRUCK/CURTAINSIDER/LOWBED/BOX_TRUCK/TANKER),
 * Air Cargo (ULD/AWB_KG), Mass/Volume (CBM/MT/KG/PALLETS/CARTONS/CHARTER_LOT),
 * and a universal `OTHER` / `أخرى (تخصيص)` custom unit escape hatch.
 */
export function DynamicQuantitySlotsField({
  locale,
  label,
  helperText,
  tenantType,
  activeMode,
  slots,
  onChange,
  cbmPerFeuRatio = DEFAULT_CBM_PER_FEU_RATIO,
  readOnly = false,
  showEscrow1010Badge = false,
  compact = false,
}: DynamicQuantitySlotsFieldProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const unitSpecs = useMemo(
    () =>
      getQuantityUnitsForTenant({
        tenantType,
        activeMode,
      }),
    [tenantType, activeMode]
  );

  const selectOptions = useMemo(
    () =>
      unitSpecs.map((u) => {
        const grp = QUANTITY_UNIT_GROUP_LABELS[u.group];
        return {
          value: u.code,
          label: isAr ? u.labelAr : u.labelEn,
          group: isAr ? grp.ar : grp.en,
        };
      }),
    [unitSpecs, isAr]
  );

  const derived = useMemo(
    () => deriveLegacyMetricsFromQuantitySlots(slots, cbmPerFeuRatio),
    [slots, cbmPerFeuRatio]
  );

  const handleAddSlot = () => {
    if (readOnly) return;
    const used = new Set(slots.map((s) => String(s.unit_code).toUpperCase()));
    const nextCandidate =
      unitSpecs.find((u) => u.code !== 'OTHER' && !used.has(u.code)) || unitSpecs[0];
    onChange([
      ...slots,
      {
        unit_code: nextCandidate ? nextCandidate.code : 'CBM',
        quantity: 1,
      },
    ]);
  };

  const handleUpdateSlot = (index: number, patch: Partial<QuantitySlotEntry>) => {
    if (readOnly) return;
    onChange(
      slots.map((slot, idx) => {
        if (idx !== index) return slot;
        const merged = { ...slot, ...patch };
        if (patch.unit_code && patch.unit_code !== 'OTHER') {
          delete merged.custom_unit_label;
        }
        return merged;
      })
    );
  };

  const handleRemoveSlot = (index: number) => {
    if (readOnly || slots.length <= 1) return;
    onChange(slots.filter((_, idx) => idx !== index));
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={`rounded-2xl border border-amber-500/30 bg-slate-950/85 ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      {/* Header & Add Slot CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
            <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              {label ||
                t(
                  'Cargo Quantities & Unit Mix (Containers / Trucks / CBM / MT / Other)',
                  'الكميات ووحدات الشحن الديناميكية (حاويات / شاحنات / م³ / طن / أخرى)'
                )}
            </span>
          </div>
          {helperText && <p className="text-[11px] text-slate-400">{helperText}</p>}
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={handleAddSlot}
            className="inline-flex items-center gap-1 rounded-xl border border-amber-500/45 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-extrabold text-amber-300 hover:bg-amber-500/25 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('Add Unit Slot', 'إضافة وحدة كمية')}</span>
          </button>
        )}
      </div>

      {/* Dynamic Slot Rows */}
      <div className="space-y-2">
        {slots.map((slot, idx) => {
          const isOther = String(slot.unit_code).toUpperCase() === 'OTHER';
          const unitSpec = unitSpecs.find((u) => u.code === slot.unit_code);
          return (
            <div
              key={`${idx}-${slot.unit_code}`}
              className="rounded-xl border border-slate-800 bg-slate-900/75 p-2.5 space-y-2"
            >
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-7">
                  <ObsidianSelect
                    locale={isAr ? 'ar' : 'en'}
                    label={
                      idx === 0
                        ? t('Unit / Equipment Class', 'وحدة القياس / نوع الحاوية أو الشاحنة')
                        : undefined
                    }
                    value={slot.unit_code}
                    disabled={readOnly}
                    onChange={(nextCode) => handleUpdateSlot(idx, { unit_code: nextCode })}
                    options={selectOptions}
                    compact
                  />
                </div>

                <div className="sm:col-span-4">
                  {idx === 0 && (
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      {t('Quantity', 'الكمية')}
                    </label>
                  )}
                  <input
                    type="number"
                    min="0"
                    step={unitSpec?.step ?? 0.1}
                    disabled={readOnly}
                    value={Number.isFinite(slot.quantity) ? slot.quantity : 0}
                    onChange={(e) =>
                      handleUpdateSlot(idx, {
                        quantity: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    dir="ltr"
                    aria-label={t('Unit quantity', 'كمية الوحدة')}
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs font-mono font-bold text-slate-100 focus:border-amber-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div className="sm:col-span-1 flex justify-end">
                  {!readOnly && slots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSlot(idx)}
                      aria-label={t('Remove unit slot', 'حذف الوحدة')}
                      className="rounded-lg border border-rose-500/30 bg-rose-950/40 p-2 text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Custom Unit Label when OTHER / أخرى is selected */}
              {isOther && (
                <div>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={slot.custom_unit_label || ''}
                    onChange={(e) =>
                      handleUpdateSlot(idx, { custom_unit_label: e.target.value })
                    }
                    placeholder={t(
                      'Enter custom unit name (e.g. Cold Box, Drum 200L, Barge Lot, Vaccine Vial Pack)...',
                      'أدخل اسم الوحدة المخصصة (مثل: صندوق تبريد، برميل 200 لتر، شحنة بارج، عبوة لقاح)...'
                    )}
                    className="w-full rounded-xl border border-amber-500/45 bg-slate-950 px-3 py-2 text-xs text-amber-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none disabled:opacity-50"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Derived Summary Bar (49.2 CBM/FEU Lock + Legacy MT/CBM Parity + 1010 Escrow Badge) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/90 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 font-mono">
          <span className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200">
            <Calculator className="w-3 h-3 text-amber-400" />
            <span>{isAr ? derived.summary_ar : derived.summary_en}</span>
          </span>
          {derived.has_feu_or_cbm && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300">
              <span>
                {derived.feu_equivalent} FEU ({cbmPerFeuRatio} CBM/FEU)
              </span>
            </span>
          )}
        </div>

        {showEscrow1010Badge && (
          <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2 py-0.5 font-mono font-bold text-emerald-300">
            <ShieldCheck className="w-3 h-3" />
            <span>GL 1010 ≠ 1000</span>
          </span>
        )}
      </div>
    </div>
  );
}
