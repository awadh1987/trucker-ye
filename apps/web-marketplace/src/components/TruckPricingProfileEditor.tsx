'use client';

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  CURRENCY_CODES,
  DEFAULT_STANDBY_GRACE_HOURS,
  TRUCK_PRICING_MODE_LABELS,
  TRUCK_REGISTRATION_PRICING_MODELS,
  getDefaultStandby24hRate,
  type CorridorTariffRule,
  type CurrencyCode,
  type TruckPricingMode,
  type TruckPricingProfile,
  type TruckRegistrationPricingModel,
} from '@trucker-os/shared-contracts';
import { ObsidianSelect } from './ObsidianSelect';

interface TruckPricingProfileEditorProps {
  value: TruckPricingProfile;
  onChange: (next: TruckPricingProfile) => void;
  t: (en: string, ar: string) => string;
  truckType?: string;
  compact?: boolean;
}

export function createDefaultTruckPricingProfile(): TruckPricingProfile {
  return {
    pricing_mode: 'PER_MT',
    currency: 'USD',
    rate_per_load: 950,
    rate_per_mt: 28,
    min_mt: 15,
    rate_per_cbm: 19,
    min_cbm: 15,
    rate_per_pallet: 34,
    pallet_capacity: 28,
    stackable_pallets: true,
    rate_per_kg: 0.032,
    min_kg: 5000,
    rate_per_km: 1.85,
    min_trip_charge: 400,
    corridor_tariffs: [
      {
        origin: 'Al Hudaydah',
        origin_ar: 'الحديدة',
        destination: "Sana'a",
        destination_ar: 'صنعاء',
        price: 680,
        currency: 'USD',
        estimated_km: 230,
        transit_days: 1,
      },
    ],
    daily_charter_rate: undefined,
    included_km_per_day: 250,
    extra_km_rate: 1.85,
    demurrage_per_day: 90,
    standby_enabled: false,
    standby_rate_per_24h: 95,
    standby_grace_hours: DEFAULT_STANDBY_GRACE_HOURS,
    standby_currency: 'USD',
    road_official_fees_enabled: true,
    reimburse_against_official_voucher: true,
    estimated_road_fees_notes: '',
    accepts_partial_load: true,
    fuel_included: true,
    driver_included: true,
    border_fees_included: false,
    negotiable: true,
  };
}

export function TruckPricingProfileEditor({
  value,
  onChange,
  t,
  truckType,
  compact = false,
}: TruckPricingProfileEditorProps) {
  const tariffs: CorridorTariffRule[] = value.corridor_tariffs || [];
  const typeDefaultStandby = getDefaultStandby24hRate(truckType);

  const updateField = <K extends keyof TruckPricingProfile>(
    key: K,
    val: TruckPricingProfile[K]
  ) => {
    onChange({ ...value, [key]: val });
  };

  const updateTariff = (idx: number, patch: Partial<CorridorTariffRule>) => {
    const next = tariffs.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    updateField('corridor_tariffs', next);
  };

  const addTariff = () => {
    updateField('corridor_tariffs', [
      ...tariffs,
      {
        origin: 'Aden',
        origin_ar: 'عدن',
        destination: "Sana'a",
        destination_ar: 'صنعاء',
        price: 1100,
        currency: value.currency || 'USD',
        estimated_km: 410,
        transit_days: 2,
      },
    ]);
  };

  const removeTariff = (idx: number) => {
    updateField(
      'corridor_tariffs',
      tariffs.filter((_, i) => i !== idx)
    );
  };

  const numOrUndef = (raw: string): number | undefined => {
    if (!raw.trim()) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  return (
    <div
      className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 ${
        compact ? 'p-3.5 space-y-3' : 'p-4 space-y-4'
      } text-xs`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-extrabold text-amber-500">
          {t('Owner Multi-Model Freight Rate Card', 'بطاقة تسعير الشاحنة متعددة النماذج')}
        </div>
        <span className="text-[11px] theme-muted">
          {t(
            'MT · CBM · Per Load · Pallet · KG · Corridor · Per KM · Daily Charter · Quote',
            'طن متري · م³ · لكل حمولة · طبلية · كجم · مسار · كم · تأجير يومي · تفاوض'
          )}
        </span>
      </div>

      {/* Mode + Currency + Demurrage */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="space-y-1">
          <label className="text-[11px] font-semibold block">
            {t('Primary Pricing Model *', 'نموذج التسعير الأساسي *')}
          </label>
          <ObsidianSelect
            value={value.pricing_model || value.pricing_mode}
            onChange={(rawVal) => {
              const regSpec = TRUCK_REGISTRATION_PRICING_MODELS.find((m) => m.code === rawVal);
              const mode: TruckPricingMode = regSpec
                ? regSpec.canonicalMode
                : (rawVal as TruckPricingMode);
              const pricingModel: TruckRegistrationPricingModel | undefined = regSpec
                ? regSpec.code
                : undefined;
              onChange({
                ...value,
                pricing_mode: mode,
                pricing_model: pricingModel,
                rate_per_load: mode === 'PER_LOAD' ? value.rate_per_load || 950 : value.rate_per_load,
                rate_per_mt: mode === 'PER_MT' ? value.rate_per_mt || 28 : value.rate_per_mt,
                rate_per_cbm: mode === 'PER_CBM' ? value.rate_per_cbm || 19 : value.rate_per_cbm,
                rate_per_pallet: mode === 'PER_PALLET' ? value.rate_per_pallet || 34 : value.rate_per_pallet,
                rate_per_kg: mode === 'PER_KG' ? value.rate_per_kg || 0.032 : value.rate_per_kg,
                rate_per_km: mode === 'PER_KM' ? value.rate_per_km || 1.85 : value.rate_per_km,
                daily_charter_rate:
                  mode === 'DAILY_CHARTER' ? value.daily_charter_rate || 450 : value.daily_charter_rate,
                hourly_standby_rate:
                  pricingModel === 'HOURLY_STANDBY' ? value.hourly_standby_rate || 35 : value.hourly_standby_rate,
                charter_lump_sum_rate:
                  pricingModel === 'CHARTER_LUMP_SUM' ? value.charter_lump_sum_rate || 950 : value.charter_lump_sum_rate,
              });
            }}
            locale={t('en', 'ar') === 'ar' ? 'ar' : 'en'}
            options={TRUCK_REGISTRATION_PRICING_MODELS.map((m) => ({
              value: m.code,
              label: t(m.labelEn, m.labelAr),
            }))}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold block">
            {t('Base Rate Currency', 'عملة التسعيرة')}
          </label>
          <ObsidianSelect
            value={value.currency}
            onChange={(val) => updateField('currency', val as CurrencyCode)}
            locale={t('en', 'ar') === 'ar' ? 'ar' : 'en'}
            options={CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold block">
            {t('Waiting / Demurrage Fee (per day)', 'رسوم الانتظار / الأرضية (يومياً)')}
          </label>
          <input
            type="number"
            min={0}
            step={5}
            value={value.demurrage_per_day ?? ''}
            onChange={(e) => updateField('demurrage_per_day', numOrUndef(e.target.value))}
            placeholder="90"
            dir="ltr"
            className="theme-input w-full rounded-xl px-3 py-2 font-mono"
          />
        </div>
      </div>

      {/* Custom Pricing Basis & Rate Unit when OTHER is selected */}
      {value.pricing_model === 'OTHER' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border border-amber-500/30 bg-slate-950/90 p-3">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-amber-300 block">
              {t('Custom Pricing Basis *', 'أساس التسعير المخصص *')}
            </label>
            <input
              value={value.custom_pricing_label ?? ''}
              onChange={(e) => updateField('custom_pricing_label', e.target.value)}
              placeholder={t('e.g. Per Container / Project Lot', 'مثال: لكل حاوية / مشروع')}
              className="w-full rounded-xl border border-amber-500/35 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-amber-300 block">
              {t('Custom Rate Unit *', 'وحدة التسعير المخصصة *')}
            </label>
            <input
              value={value.custom_rate_unit ?? ''}
              onChange={(e) => updateField('custom_rate_unit', e.target.value)}
              placeholder={t('e.g. USD / Lot', 'مثال: دولار / شحنة')}
              className="w-full rounded-xl border border-amber-500/35 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-200 block">
              {t('Custom Rate Amount', 'قيمة التسعيرة')}
            </label>
            <input
              type="number"
              min={0}
              step={0.5}
              value={value.custom_rate_amount ?? ''}
              onChange={(e) => updateField('custom_rate_amount', numOrUndef(e.target.value))}
              placeholder="500"
              dir="ltr"
              className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
        </div>
      )}

      {/* Primary & Secondary Unit Rate Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {value.pricing_mode === 'PER_LOAD' && (
          <div className="space-y-1">
            <label className="text-[11px] font-semibold block">
              {t('Flat Rate per Load *', 'السعر لكل حمولة كاملة *')}
            </label>
            <input
              type="number"
              min={50}
              step={10}
              value={value.rate_per_load ?? ''}
              onChange={(e) => updateField('rate_per_load', numOrUndef(e.target.value))}
              placeholder="950"
              dir="ltr"
              className="theme-input w-full rounded-xl px-3 py-2 font-mono"
            />
          </div>
        )}

        {value.pricing_mode === 'PER_MT' && (
          <>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Rate per Metric Ton (MT) *', 'السعر لكل طن متري (MT) *')}
              </label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={value.rate_per_mt ?? ''}
                onChange={(e) => updateField('rate_per_mt', numOrUndef(e.target.value))}
                placeholder="28"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Minimum Billable MT', 'الحد الأدنى للأطنان (MT)')}
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={value.min_mt ?? ''}
                onChange={(e) => updateField('min_mt', numOrUndef(e.target.value))}
                placeholder="15"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          </>
        )}

        {value.pricing_mode === 'PER_CBM' && (
          <>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Rate per Cubic Meter (CBM) *', 'السعر لكل متر مكعب (CBM) *')}
              </label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={value.rate_per_cbm ?? ''}
                onChange={(e) => updateField('rate_per_cbm', numOrUndef(e.target.value))}
                placeholder="19"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Minimum Billable CBM', 'الحد الأدنى للأمتار المكعبة')}
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={value.min_cbm ?? ''}
                onChange={(e) => updateField('min_cbm', numOrUndef(e.target.value))}
                placeholder="15"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          </>
        )}

        {value.pricing_mode === 'PER_PALLET' && (
          <>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Rate per Pallet *', 'السعر لكل طبلية *')}
              </label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={value.rate_per_pallet ?? ''}
                onChange={(e) => updateField('rate_per_pallet', numOrUndef(e.target.value))}
                placeholder="34"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Pallet Capacity (max)', 'سعة الشاحنة (طبلية)')}
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={value.pallet_capacity ?? ''}
                onChange={(e) => updateField('pallet_capacity', numOrUndef(e.target.value))}
                placeholder="28"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          </>
        )}

        {value.pricing_mode === 'PER_KG' && (
          <>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Rate per KG ($/kg) *', 'السعر لكل كيلوجرام ($/كجم) *')}
              </label>
              <input
                type="number"
                min={0.001}
                step={0.005}
                value={value.rate_per_kg ?? ''}
                onChange={(e) => updateField('rate_per_kg', numOrUndef(e.target.value))}
                placeholder="0.035"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Minimum Billable KG', 'الحد الأدنى للوزن (كجم)')}
              </label>
              <input
                type="number"
                min={50}
                step={100}
                value={value.min_kg ?? ''}
                onChange={(e) => updateField('min_kg', numOrUndef(e.target.value))}
                placeholder="5000"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          </>
        )}

        {value.pricing_mode === 'DAILY_CHARTER' && (
          <>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Daily Charter Rate (Optional) *', 'الأجر اليومي للتأجير المخصص *')}
              </label>
              <input
                type="number"
                min={50}
                step={10}
                value={value.daily_charter_rate ?? ''}
                onChange={(e) => updateField('daily_charter_rate', numOrUndef(e.target.value))}
                placeholder="480"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {t('Included KM / Day', 'الكيلومترات المشمولة يومياً')}
              </label>
              <input
                type="number"
                min={0}
                step={10}
                value={value.included_km_per_day ?? ''}
                onChange={(e) => updateField('included_km_per_day', numOrUndef(e.target.value))}
                placeholder="250"
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          </>
        )}

        <div className="space-y-1">
          <label className="text-[11px] font-semibold block">
            {t('Rate per KM ($/km)', 'السعر لكل كم ($/كم)')}
          </label>
          <input
            type="number"
            min={0.1}
            step={0.05}
            value={value.rate_per_km ?? ''}
            onChange={(e) => updateField('rate_per_km', numOrUndef(e.target.value))}
            placeholder="1.85"
            dir="ltr"
            className="theme-input w-full rounded-xl px-3 py-2 font-mono"
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold block">
            {t('Minimum Trip Charge', 'الحد الأدنى للرحلة')}
          </label>
          <input
            type="number"
            min={0}
            step={10}
            value={value.min_trip_charge ?? ''}
            onChange={(e) => updateField('min_trip_charge', numOrUndef(e.target.value))}
            placeholder="450"
            dir="ltr"
            className="theme-input w-full rounded-xl px-3 py-2 font-mono"
          />
        </div>

        {value.pricing_mode !== 'PER_PALLET' && (
          <div className="space-y-1">
            <label className="text-[11px] font-semibold block">
              {t('Pallet Capacity (optional)', 'سعة الطبالي (اختياري)')}
            </label>
            <input
              type="number"
              min={1}
              step={1}
              value={value.pallet_capacity ?? ''}
              onChange={(e) => updateField('pallet_capacity', numOrUndef(e.target.value))}
              placeholder="28"
              dir="ltr"
              className="theme-input w-full rounded-xl px-3 py-2 font-mono"
            />
          </div>
        )}
      </div>

      {/* Origin -> Destination Corridor Tariffs */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-[11px]">
            {t('Origin → Destination Corridor Tariffs (Optional Multi-Route)', 'تعرفات المسارات (من ← إلى — اختياري)')}
          </span>
          <button
            type="button"
            onClick={addTariff}
            className="px-2.5 py-1 rounded-lg border border-amber-500/40 text-amber-500 font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-500/10"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('Add Route', 'إضافة مسار')}</span>
          </button>
        </div>

        {tariffs.length > 0 && (
          <div className="space-y-2">
            {tariffs.map((row, idx) => (
              <div
                key={`${idx}-${row.origin}-${row.destination}`}
                className="grid grid-cols-12 gap-2 items-center"
              >
                <input
                  value={row.origin}
                  onChange={(e) => updateTariff(idx, { origin: e.target.value, origin_ar: e.target.value })}
                  placeholder={t('From (e.g. Hudaydah)', 'من (مثال: الحديدة)')}
                  className="col-span-4 theme-input rounded-xl px-2.5 py-1.5"
                />
                <input
                  value={row.destination}
                  onChange={(e) =>
                    updateTariff(idx, { destination: e.target.value, destination_ar: e.target.value })
                  }
                  placeholder={t('To (e.g. Sanaa)', 'إلى (مثال: صنعاء)')}
                  className="col-span-4 theme-input rounded-xl px-2.5 py-1.5"
                />
                <input
                  type="number"
                  min={10}
                  step={10}
                  value={row.price}
                  onChange={(e) => updateTariff(idx, { price: Number(e.target.value) || 0 })}
                  placeholder="680"
                  dir="ltr"
                  className="col-span-3 theme-input rounded-xl px-2.5 py-1.5 font-mono"
                />
                <button
                  type="button"
                  onClick={() => removeTariff(idx)}
                  aria-label={t('Remove route', 'حذف المسار')}
                  className="col-span-1 p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Optional 24-Hour Standby (Per Truck Type / Unit) & Receipt-Backed (سند) Official Road Fees */}
      <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-amber-500">
            {t(
              'Optional 24-Hour Standby & Official Road Fees (سند)',
              'أجر التوقف الاختياري (لكل 24 ساعة) ورسوم الطريق بسند رسمي'
            )}
          </div>
          {truckType && (
            <span className="text-[10px] font-mono theme-muted" dir="ltr">
              {t('Type default:', 'افتراضي النوع:')} ${typeDefaultStandby}/24h
            </span>
          )}
        </div>

        <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(value.standby_enabled)}
            onChange={(e) => {
              const checked = e.target.checked;
              onChange({
                ...value,
                standby_enabled: checked,
                standby_rate_per_24h:
                  checked && !value.standby_rate_per_24h ? typeDefaultStandby : value.standby_rate_per_24h,
                standby_grace_hours: value.standby_grace_hours ?? DEFAULT_STANDBY_GRACE_HOURS,
                standby_currency: value.standby_currency || value.currency || 'USD',
              });
            }}
            className="accent-amber-500"
          />
          <span>
            {t(
              'Enable Optional 24-Hour Standby Rate (Loading / Unloading / Port / Border Waiting)',
              'تفعيل أجر التوقف / المبيت الاختياري لكل 24 ساعة (تحميل / تفريغ / ميناء / منفذ)'
            )}
          </span>
        </label>

        {value.standby_enabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="font-semibold block">
                {t('Standby Rate / 24h', 'أجر المبيت / 24 ساعة')}
              </span>
              <input
                type="number"
                min={10}
                step={5}
                value={value.standby_rate_per_24h ?? typeDefaultStandby}
                onChange={(e) => updateField('standby_rate_per_24h', numOrUndef(e.target.value))}
                dir="ltr"
                className="theme-input w-full rounded-xl px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">
                {t('Free Grace Hours', 'ساعات السماح المجانية')}
              </span>
              <input
                type="number"
                min={0}
                max={72}
                step={1}
                value={value.standby_grace_hours ?? DEFAULT_STANDBY_GRACE_HOURS}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  updateField('standby_grace_hours', Number.isFinite(n) && n >= 0 ? Math.min(72, n) : 0);
                }}
                dir="ltr"
                className="theme-input w-full rounded-xl px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">
                {t('Reefer Standby Add-On / 24h', 'إضافة تبريد للمبيت / 24 ساعة')}
              </span>
              <input
                type="number"
                min={0}
                step={5}
                value={value.reefer_standby_per_24h ?? ''}
                onChange={(e) => updateField('reefer_standby_per_24h', numOrUndef(e.target.value))}
                placeholder={t('Optional (e.g. 35)', 'اختياري (مثال: 35)')}
                dir="ltr"
                className="theme-input w-full rounded-xl px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold block">
                {t('Deadhead / Reposition (/km)', 'مسافة فارغة / تحريك (/كم)')}
              </span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={value.deadhead_per_km ?? ''}
                onChange={(e) => updateField('deadhead_per_km', numOrUndef(e.target.value))}
                placeholder={t('Optional (e.g. 1.2)', 'اختياري (مثال: 1.2)')}
                dir="ltr"
                className="theme-input w-full rounded-xl px-2.5 py-1.5 font-mono"
              />
            </label>
          </div>
        )}

        <div className="pt-2 border-t border-amber-500/20 space-y-2">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(value.road_official_fees_enabled)}
                onChange={(e) =>
                  onChange({
                    ...value,
                    road_official_fees_enabled: e.target.checked,
                    reimburse_against_official_voucher: e.target.checked
                      ? (value.reimburse_against_official_voucher ?? true)
                      : value.reimburse_against_official_voucher,
                  })
                }
                className="accent-emerald-500"
              />
              <span>
                {t(
                  'Road & Official Authority Fees Reimbursed Against Official Voucher (سند)',
                  'رسوم الطريق والموانئ والجهات الرسمية تُسدَّد بموجب سند رسمي'
                )}
              </span>
            </label>
            {value.road_official_fees_enabled && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-emerald-500 font-bold">
                <input
                  type="checkbox"
                  checked={value.reimburse_against_official_voucher !== false}
                  onChange={(e) => updateField('reimburse_against_official_voucher', e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>
                  {t('Official Voucher (سند) Mandatory', 'يشترط إرفاق السند الرسمي')}
                </span>
              </label>
            )}
          </div>
          {value.road_official_fees_enabled && (
            <input
              value={value.estimated_road_fees_notes ?? ''}
              onChange={(e) => updateField('estimated_road_fees_notes', e.target.value)}
              placeholder={t(
                'Notes on weighbridge, port gate, border or road vouchers (settled alongside Delivery Note, ePOD & Signed Waybill)...',
                'ملاحظات حول رسوم الميزان أو الميناء أو المنفذ (تُصفّى مع سند الاستلام وإثبات التسليم وبوليصة الشحن الموقعة)...'
              )}
              className="theme-input w-full rounded-xl px-2.5 py-1.5"
            />
          )}
        </div>
      </div>

      {/* Operational Terms & Partial Load Toggles */}
      <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-[var(--border-subtle)]">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(value.accepts_partial_load)}
            onChange={(e) => updateField('accepts_partial_load', e.target.checked)}
            className="accent-amber-500"
          />
          <span>{t('Accepts Partial / LTL Load', 'يقبل حمولات جزئية (LTL)')}</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(value.stackable_pallets)}
            onChange={(e) => updateField('stackable_pallets', e.target.checked)}
            className="accent-amber-500"
          />
          <span>{t('Stackable Pallets', 'طبالي قابلة للتكديس')}</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={value.fuel_included}
            onChange={(e) => updateField('fuel_included', e.target.checked)}
            className="accent-amber-500"
          />
          <span>{t('Fuel Included', 'شامل الوقود')}</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={value.driver_included}
            onChange={(e) => updateField('driver_included', e.target.checked)}
            className="accent-amber-500"
          />
          <span>{t('Driver Included', 'شامل السائق')}</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={value.border_fees_included}
            onChange={(e) => updateField('border_fees_included', e.target.checked)}
            className="accent-amber-500"
          />
          <span>{t('Border Fees Included', 'شامل رسوم المنافذ')}</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={value.negotiable}
            onChange={(e) => updateField('negotiable', e.target.checked)}
            className="accent-emerald-500"
          />
          <span>{t('Negotiable Quote', 'قابل للتفاوض')}</span>
        </label>
      </div>
    </div>
  );
}
