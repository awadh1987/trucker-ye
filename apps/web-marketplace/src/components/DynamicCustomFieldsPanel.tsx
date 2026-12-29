'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { OBSIDIAN_OTHER_VALUE, ObsidianSelect } from './ObsidianSelect';

export type CustomFieldEntityType =
  | 'SHIPMENT'
  | 'TENDER'
  | 'PR'
  | 'MANIFEST'
  | 'VEHICLE'
  | 'KYB_DOC';

export type CustomFieldType =
  | 'TEXT'
  | 'NUMBER'
  | 'DECIMAL'
  | 'DATE'
  | 'BOOLEAN'
  | 'SELECT'
  | 'MULTI_UOM';

export interface TenantCustomFieldDef {
  id: string;
  entity_type: CustomFieldEntityType;
  field_key: string;
  label_en: string;
  label_ar: string;
  field_type: CustomFieldType;
  is_required: boolean;
  is_active: boolean;
  promoted_from_other?: boolean;
  options_json?: Array<string | { value: string; label_en?: string; label_ar?: string }>;
  validation_rules_json?: Record<string, unknown>;
}

interface DynamicCustomFieldsPanelProps {
  entityType: CustomFieldEntityType;
  recordId?: string;
  values?: Record<string, unknown>;
  onChange?: (next: Record<string, unknown>) => void;
  readOnly?: boolean;
  compact?: boolean;
}

const FIELD_TYPE_OPTIONS = [
  { value: 'TEXT', label: 'TEXT — Short / Long Text' },
  { value: 'NUMBER', label: 'NUMBER — Integer' },
  { value: 'DECIMAL', label: 'DECIMAL — Exact Numeric' },
  { value: 'DATE', label: 'DATE — ISO YYYY-MM-DD' },
  { value: 'BOOLEAN', label: 'BOOLEAN — True / False Flag' },
  { value: 'SELECT', label: 'SELECT — Dropdown (+ OTHER)' },
  { value: 'MULTI_UOM', label: 'MULTI_UOM — Unit Qty Slots' },
] as const;

const UOM_OPTIONS = [
  { value: 'KG', label: 'KG' },
  { value: 'MT', label: 'MT (Metric Ton)' },
  { value: 'CBM', label: 'CBM (m³)' },
  { value: 'PALLET', label: 'PALLET' },
  { value: 'BOX', label: 'BOX / Carton' },
  { value: 'FEU', label: 'FEU (40ft)' },
  { value: 'OTHER', label: 'OTHER / أخرى' },
] as const;

function slugifyKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return `custom_${Date.now()}`;
  return (/^\d/.test(cleaned) ? `f_${cleaned}` : cleaned).slice(0, 64);
}

export function DynamicCustomFieldsPanel({
  entityType,
  recordId,
  values,
  onChange,
  readOnly = false,
  compact = false,
}: DynamicCustomFieldsPanelProps) {
  const { t, isAr, locale, authFetch } = useTrucker();
  const [definitions, setDefinitions] = useState<TenantCustomFieldDef[]>([]);
  const [localValues, setLocalValues] = useState<Record<string, unknown>>(values || {});
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabelEn, setNewLabelEn] = useState('');
  const [newLabelAr, setNewLabelAr] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>('TEXT');
  const [newRequired, setNewRequired] = useState(false);
  const [newOptionsRaw, setNewOptionsRaw] = useState('');
  const [otherDraftByKey, setOtherDraftByKey] = useState<Record<string, string>>({});
  const [promoteDraft, setPromoteDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const activeValues = values !== undefined ? values : localValues;

  const setFieldValue = (key: string, val: unknown) => {
    const next = { ...activeValues, [key]: val };
    if (values === undefined) setLocalValues(next);
    onChange?.(next);
  };

  const loadDefinitions = useCallback(async () => {
    try {
      const res = await authFetch(
        `/api/v2/custom-fields/definitions?entity_type=${encodeURIComponent(entityType)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.definitions)) {
          setDefinitions(data.definitions as TenantCustomFieldDef[]);
        }
      }
    } catch {
      // Graceful offline fallback keeps local schema editing usable
    }
  }, [authFetch, entityType]);

  useEffect(() => {
    void loadDefinitions();
  }, [loadDefinitions]);

  const handleCreateField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabelEn.trim()) return;
    setBusy(true);
    setFeedback(null);
    const fieldKey = slugifyKey(newLabelEn);
    const optionsJson =
      newFieldType === 'SELECT'
        ? newOptionsRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    try {
      const res = await authFetch('/api/v2/custom-fields/definitions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity_type: entityType,
          field_key: fieldKey,
          label_en: newLabelEn.trim(),
          label_ar: newLabelAr.trim() || newLabelEn.trim(),
          field_type: newFieldType,
          is_required: newRequired,
          options_json: optionsJson,
          validation_rules_json: newFieldType === 'SELECT' ? { allow_other: true } : {},
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as TenantCustomFieldDef;
        setDefinitions((prev) => [...prev, created]);
        setFeedback({
          kind: 'ok',
          text: t(
            `Persisted custom field '${created.field_key}' for ${entityType}.`,
            `تم حفظ الحقل المخصص '${created.field_key}' للكيان ${entityType}.`
          ),
        });
      } else {
        // Offline / unauthenticated local preview fallback
        const localDef: TenantCustomFieldDef = {
          id: `local-${Date.now()}`,
          entity_type: entityType,
          field_key: fieldKey,
          label_en: newLabelEn.trim(),
          label_ar: newLabelAr.trim() || newLabelEn.trim(),
          field_type: newFieldType,
          is_required: newRequired,
          is_active: true,
          options_json: optionsJson,
          validation_rules_json: newFieldType === 'SELECT' ? { allow_other: true } : {},
        };
        setDefinitions((prev) => [...prev, localDef]);
        setFeedback({
          kind: 'ok',
          text: t(
            `Added '${fieldKey}' locally (sign in with MAKER/ADMIN to persist on server).`,
            `تمت إضافة '${fieldKey}' محلياً (سجّل الدخول بصلاحية MAKER/ADMIN للحفظ الدائم).`
          ),
        });
      }
      setNewLabelEn('');
      setNewLabelAr('');
      setNewOptionsRaw('');
      setNewRequired(false);
      setShowAddForm(false);
    } finally {
      setBusy(false);
    }
  };

  const handlePromoteOther = async (rawValue: string, targetFieldKey?: string) => {
    const cleaned = rawValue.trim();
    if (!cleaned) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/v2/custom-fields/promote-other', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity_type: entityType,
          raw_value: cleaned,
          target_field_key: targetFieldKey,
          label_en: cleaned,
          label_ar: cleaned,
          field_type: 'TEXT',
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setFeedback({
          kind: 'ok',
          text: t(
            `Promoted '${cleaned}' (${data.action}).`,
            `تمت ترقية القيمة '${cleaned}' إلى حقل/خيار دائم (${data.action}).`
          ),
        });
        await loadDefinitions();
      } else {
        setFeedback({
          kind: 'err',
          text: t('Could not promote OTHER entry on server.', 'تعذر ترقية قيمة أخرى على الخادم.'),
        });
      }
      setPromoteDraft('');
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/v2/custom-fields/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity_type: entityType,
          values: activeValues,
          reject_unknown: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t(
            'All custom field values passed server schema validation.',
            'اجتازت جميع الحقول المخصصة التحقق من المخطط بنجاح.'
          ),
        });
      } else {
        const msg =
          typeof data?.detail === 'object' && data?.detail?.message
            ? String(data.detail.message)
            : String(data?.detail || t('Schema validation failed.', 'فشل التحقق من المخطط.'));
        setFeedback({ kind: 'err', text: msg });
      }
    } catch {
      setFeedback({ kind: 'err', text: t('Validation endpoint unreachable.', 'تعذر الاتصال بنقطة التحقق.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={`rounded-2xl border border-amber-500/30 bg-slate-950/90 text-slate-100 ${
        compact ? 'p-3.5 space-y-3' : 'p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
            <SlidersHorizontal className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {t('Tenant-Persisted Dynamic Custom Fields', 'الحقول المخصصة المحفوظة للمستأجر')}
            </span>
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-200">
              {entityType}
            </span>
            {recordId && (
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                #{recordId.slice(0, 8)}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            {t(
              'Typed fields (TEXT, NUMBER, DECIMAL, DATE, BOOLEAN, SELECT, MULTI_UOM) with OTHER promotion.',
              'حقول مهيكلة متعددة الأنواع مع ترقية إدخالات «أخرى» إلى حقول دائمة.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleValidate()}
            className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t('Validate Schema', 'تحقق من المخطط')}</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-500/45 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-extrabold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('Add Custom Field', 'إضافة حقل مخصص')}</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
            feedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {showAddForm && !readOnly && (
        <form
          onSubmit={handleCreateField}
          className="rounded-xl border border-amber-500/35 bg-slate-900/90 p-3.5 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              required
              value={newLabelEn}
              onChange={(e) => setNewLabelEn(e.target.value)}
              placeholder={t('Label (EN), e.g. Seal Batch No', 'الاسم (EN)')}
              className="rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              value={newLabelAr}
              onChange={(e) => setNewLabelAr(e.target.value)}
              placeholder={t('Label (AR), e.g. رقم دفعة الختم', 'الاسم بالعربية')}
              className="rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <ObsidianSelect
              locale={locale === 'ar' ? 'ar' : 'en'}
              value={newFieldType}
              onChange={(val) => setNewFieldType(val as CustomFieldType)}
              options={FIELD_TYPE_OPTIONS}
              compact
            />
          </div>

          {newFieldType === 'SELECT' && (
            <input
              type="text"
              value={newOptionsRaw}
              onChange={(e) => setNewOptionsRaw(e.target.value)}
              placeholder={t(
                'Comma-separated options, e.g. PRIORITY, COLD_CHAIN, FRAGILE',
                'خيارات مفصولة بفاصلة مثل: عادي, تبريد, قابل للكسر'
              )}
              className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newRequired}
                onChange={(e) => setNewRequired(e.target.checked)}
                className="accent-amber-500"
              />
              <span>{t('Required field', 'حقل إلزامي')}</span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              {t('Save Field Definition', 'حفظ تعريف الحقل')}
            </button>
          </div>
        </form>
      )}

      {definitions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
          {t(
            `No custom fields configured yet for ${entityType}. Add one or promote an OTHER entry below.`,
            `لا توجد حقول مخصصة مهيأة بعد للكيان ${entityType}. أضف حقلاً أو قم بترقية قيمة «أخرى» أدناه.`
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {definitions.map((def) => {
            const label = isAr ? def.label_ar || def.label_en : def.label_en;
            const val = activeValues[def.field_key];
            const selectOpts = (def.options_json || []).map((opt) =>
              typeof opt === 'string'
                ? { value: opt, label: opt }
                : { value: opt.value, label: isAr ? opt.label_ar || opt.label_en || opt.value : opt.label_en || opt.value }
            );
            const uomSlots = Array.isArray(val)
              ? (val as Array<{ unit_code: string; quantity: number; custom_unit_label?: string }>)
              : [{ unit_code: 'KG', quantity: 1 }];

            return (
              <div
                key={def.id}
                className="rounded-xl border border-slate-800 bg-slate-900/80 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-200 truncate">
                    {label}
                    {def.is_required && <span className="text-amber-400 ms-1">*</span>}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {def.promoted_from_other && (
                      <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                        {t('PROMOTED', 'مُرقّى')}
                      </span>
                    )}
                    <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                      {def.field_type}
                    </span>
                  </div>
                </div>

                {def.field_type === 'BOOLEAN' ? (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      disabled={readOnly}
                      checked={val === true}
                      onChange={(e) => setFieldValue(def.field_key, e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>{val === true ? t('Yes', 'نعم') : t('No', 'لا')}</span>
                  </label>
                ) : def.field_type === 'SELECT' ? (
                  <div className="space-y-1.5">
                    <ObsidianSelect
                      locale={locale === 'ar' ? 'ar' : 'en'}
                      value={
                        typeof val === 'object' && val !== null
                          ? OBSIDIAN_OTHER_VALUE
                          : String(val || '')
                      }
                      disabled={readOnly}
                      allowOther
                      customValue={otherDraftByKey[def.field_key] || ''}
                      onCustomValueChange={(custom) => {
                        setOtherDraftByKey((prev) => ({ ...prev, [def.field_key]: custom }));
                        setFieldValue(def.field_key, {
                          selected: OBSIDIAN_OTHER_VALUE,
                          other_label: custom,
                        });
                      }}
                      onChange={(next) => {
                        if (next === OBSIDIAN_OTHER_VALUE) {
                          setFieldValue(def.field_key, {
                            selected: OBSIDIAN_OTHER_VALUE,
                            other_label: otherDraftByKey[def.field_key] || '',
                          });
                        } else {
                          setFieldValue(def.field_key, next);
                        }
                      }}
                      options={selectOpts}
                      compact
                    />
                    {!readOnly && (otherDraftByKey[def.field_key] || '').trim() && (
                      <button
                        type="button"
                        onClick={() =>
                          void handlePromoteOther(otherDraftByKey[def.field_key], def.field_key)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{t('Promote OTHER to Tenant Option', 'ترقية «أخرى» إلى خيار دائم')}</span>
                      </button>
                    )}
                  </div>
                ) : def.field_type === 'MULTI_UOM' ? (
                  <div className="space-y-1.5">
                    {uomSlots.map((slot, sIdx) => (
                      <div key={sIdx} className="grid grid-cols-12 gap-1.5 items-center">
                        <div className="col-span-6">
                          <ObsidianSelect
                            locale={locale === 'ar' ? 'ar' : 'en'}
                            value={slot.unit_code}
                            disabled={readOnly}
                            options={UOM_OPTIONS}
                            compact
                            onChange={(nextUnit) => {
                              const nextSlots = uomSlots.map((r, i) =>
                                i === sIdx ? { ...r, unit_code: nextUnit } : r
                              );
                              setFieldValue(def.field_key, nextSlots);
                            }}
                          />
                        </div>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          disabled={readOnly}
                          value={slot.quantity}
                          onChange={(e) => {
                            const nextSlots = uomSlots.map((r, i) =>
                              i === sIdx ? { ...r, quantity: Number(e.target.value) || 0 } : r
                            );
                            setFieldValue(def.field_key, nextSlots);
                          }}
                          className="col-span-4 rounded-lg border border-amber-500/30 bg-slate-950 px-2 py-1.5 text-xs font-mono text-slate-100"
                        />
                        {!readOnly && uomSlots.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setFieldValue(
                                def.field_key,
                                uomSlots.filter((_, i) => i !== sIdx)
                              )
                            }
                            className="col-span-2 flex justify-center text-rose-400 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() =>
                          setFieldValue(def.field_key, [...uomSlots, { unit_code: 'KG', quantity: 1 }])
                        }
                        className="text-[10px] font-bold text-amber-400 hover:text-amber-300 cursor-pointer"
                      >
                        + {t('Add UoM Slot', 'إضافة وحدة')}
                      </button>
                    )}
                  </div>
                ) : (
                  <input
                    type={
                      def.field_type === 'NUMBER' || def.field_type === 'DECIMAL'
                        ? 'number'
                        : def.field_type === 'DATE'
                          ? 'date'
                          : 'text'
                    }
                    step={def.field_type === 'DECIMAL' ? '0.001' : def.field_type === 'NUMBER' ? '1' : undefined}
                    disabled={readOnly}
                    value={val === undefined || val === null ? '' : String(val)}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (def.field_type === 'NUMBER') {
                        setFieldValue(def.field_key, raw === '' ? '' : parseInt(raw, 10));
                      } else {
                        setFieldValue(def.field_key, raw);
                      }
                    }}
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none disabled:opacity-50"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/90">
          <input
            type="text"
            value={promoteDraft}
            onChange={(e) => setPromoteDraft(e.target.value)}
            placeholder={t(
              "Promote new 'OTHER' / 'أخرى' attribute name...",
              'ترقية اسم حقل «أخرى» جديد ليصبح دائماً...'
            )}
            className="flex-1 min-w-[200px] rounded-xl border border-amber-500/25 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={busy || !promoteDraft.trim()}
            onClick={() => void handlePromoteOther(promoteDraft)}
            className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t('Promote OTHER', 'ترقية أخرى')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
