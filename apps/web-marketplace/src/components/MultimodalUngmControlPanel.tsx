'use client';

import React, { useMemo, useState } from 'react';
import {
  Anchor,
  Calculator,
  CheckCircle2,
  FileCheck2,
  FileText,
  Gavel,
  Lock,
  MessageSquare,
  Plane,
  ShieldCheck,
  TrainFront,
  Truck,
} from 'lucide-react';

import {
  VIEWER_PERSONA_PROFILES,
  getDefaultQuantitySlotsForTenant,
  getTenantCapabilityProfile,
  resolveViewerPersona,
  type QuantitySlotEntry,
  type TransportModalityCode,
} from '@trucker-os/shared-contracts';
import { ObsidianSelect } from './ObsidianSelect';
import { DynamicQuantitySlotsField } from './DynamicQuantitySlotsField';
import {
  computeLandedCostCents,
  type MultimodalMode,
} from '../lib/multimodalLandedCost';

export interface MultimodalUngmControlPanelProps {
  locale: 'ar' | 'en';
  tenantSlug: string;
  tenantType?: string;
  onOpenTenders?: () => void;
  onOpenProcurement?: () => void;
}

const MODE_META: Record<
  MultimodalMode,
  {
    en: string;
    ar: string;
    refLabelEn: string;
    refLabelAr: string;
    refPlaceholder: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  SEA: {
    en: 'Sea Freight (B/L)',
    ar: 'الشحن البحري (بوليصة بحرية)',
    refLabelEn: 'Master Bill of Lading (B/L)',
    refLabelAr: 'رقم بوليصة الشحن البحري (B/L)',
    refPlaceholder: 'MSCUAD20260091',
    icon: Anchor,
  },
  AIR: {
    en: 'Air Cargo (e-AWB)',
    ar: 'الشحن الجوي (e-AWB)',
    refLabelEn: 'IATA e-AWB (NNN-NNNNNNNN)',
    refLabelAr: 'بوليصة الشحن الجوي (e-AWB)',
    refPlaceholder: '176-12345675',
    icon: Plane,
  },
  ROAD: {
    en: 'Road Overland (CMR)',
    ar: 'النقل البري (سند نقل)',
    refLabelEn: 'Overland Waybill / CMR',
    refLabelAr: 'رقم سند النقل البري / CMR',
    refPlaceholder: 'CMR-YE-GCC-8841',
    icon: Truck,
  },
  RAIL: {
    en: 'Rail Intermodal (CIM)',
    ar: 'النقل بالسكك الحديدية (CIM)',
    refLabelEn: 'Rail Consignment Note (CIM)',
    refLabelAr: 'رقم بوليصة السكة الحديدية (CIM)',
    refPlaceholder: 'CIM-GCC-2026-441',
    icon: TrainFront,
  },
};

const UNGM_STAGES = [
  { id: 'PR', en: '1. PR Requisition', ar: '1. طلب الشراء (PR)', icon: FileText },
  { id: 'RFQ', en: '2. RFQ / Tender', ar: '2. المناقصة / RFQ', icon: Gavel },
  { id: 'DOCS', en: '3. Solicitation Docs', ar: '3. وثائق المناقصة', icon: FileCheck2 },
  { id: 'QA', en: '4. Q&A Broadcasts', ar: '4. الاستفسارات والتوضيحات', icon: MessageSquare },
  { id: 'SEALED', en: '5. Sealed Bids', ar: '5. العطاءات المختومة', icon: Lock },
  { id: 'AWARD', en: '6. Maker-Checker Award', ar: '6. الترسية (صانع-مدقق)', icon: ShieldCheck },
  { id: 'PO', en: '7. PO Issued', ar: '7. إصدار أمر الشراء (PO)', icon: CheckCircle2 },
] as const;

export function MultimodalUngmControlPanel({
  locale,
  tenantSlug,
  tenantType,
  onOpenTenders,
  onOpenProcurement,
}: MultimodalUngmControlPanelProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const capability = useMemo(
    () => getTenantCapabilityProfile(tenantType),
    [tenantType]
  );
  const viewerPersona = useMemo(
    () => resolveViewerPersona(capability.canonicalType),
    [capability.canonicalType]
  );
  const personaMeta = VIEWER_PERSONA_PROFILES[viewerPersona];
  const allowedModes: readonly MultimodalMode[] = useMemo(() => {
    const valid: MultimodalMode[] = capability.allowedModes.filter(
      (m): m is MultimodalMode => m === 'SEA' || m === 'AIR' || m === 'ROAD' || m === 'RAIL'
    );
    return valid.length > 0 ? valid : (['ROAD'] as const);
  }, [capability.allowedModes]);
  const isSingleModeLocked = allowedModes.length === 1;
  const showsExemptionControls = capability.showsExemptionControls;
  const showsTendersCta = capability.enabledTabs.includes('TENDERS');
  const showsProcurementCta = capability.enabledTabs.includes('PROCUREMENT');

  const initialMode: MultimodalMode = allowedModes[0];
  const [mode, setMode] = useState<MultimodalMode>(initialMode);
  const effectiveMode: MultimodalMode = allowedModes.includes(mode) ? mode : initialMode;
  const [multimodalQuantitySlots, setMultimodalQuantitySlots] = useState<QuantitySlotEntry[]>(() =>
    getDefaultQuantitySlotsForTenant(capability.canonicalType, initialMode)
  );
  const [incoterm, setIncoterm] = useState<'DPU' | 'CIF' | 'FOB' | 'DAP' | 'DDP'>(
    viewerPersona === 'ISSUER_NGO' ? 'DPU' : 'CIF'
  );
  const [docRef, setDocRef] = useState(MODE_META[initialMode].refPlaceholder);
  const [cargoUsd, setCargoUsd] = useState('50000');
  const [freightUsd, setFreightUsd] = useState('4200');
  const [insuranceUsd, setInsuranceUsd] = useState('350');
  const [handlingUsd, setHandlingUsd] = useState('480');
  const [drayageUsd, setDrayageUsd] = useState('650');
  const [exemptionActive, setExemptionActive] = useState(showsExemptionControls);
  const [exemptionCert, setExemptionCert] = useState('EXEMPT-YE-2026-001');

  const effectiveExemptionActive = showsExemptionControls && exemptionActive;
  const meta = MODE_META[effectiveMode];

  const quote = useMemo(
    () =>
      computeLandedCostCents({
        cargoDeclaredValueCents: Math.round((Number(cargoUsd) || 0) * 100),
        baseFreightCents: Math.round((Number(freightUsd) || 0) * 100),
        insuranceCents: Math.round((Number(insuranceUsd) || 0) * 100),
        handlingCents: Math.round((Number(handlingUsd) || 0) * 100),
        drayageCents: Math.round((Number(drayageUsd) || 0) * 100),
        customsDutyBps: 500,
        vatBps: 500,
        exemptionActive: effectiveExemptionActive,
      }),
    [cargoUsd, freightUsd, insuranceUsd, handlingUsd, drayageUsd, effectiveExemptionActive]
  );

  const fmtUsd = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

  const deskTitle =
    capability.canonicalType === 'SEA_CARRIER_LINE'
      ? t('Ocean Freight (B/L & FEU) Landed-Cost Desk', 'مكتب الشحن البحري (بوالص B/L والحاويات) وتكلفة الوصول')
      : capability.canonicalType === 'AIR_CARRIER_CARGO'
        ? t('Air Cargo (e-AWB & ULD) Landed-Cost Desk', 'مكتب الشحن الجوي (بوالص e-AWB وULD) وتكلفة الوصول')
        : capability.canonicalType === 'CUSTOMS_BROKER'
          ? t('Customs Clearance (HS / ACD & Exemptions) Desk', 'مكتب التخليص الجمركي (HS / ACD والإعفاءات)')
          : capability.canonicalType === 'WAREHOUSE_OPERATOR'
            ? t('Bonded Warehouse Valuation & Receiving Desk', 'مكتب تقييم واستلام مخزون المستودعات الجمركية')
            : t(
                'Multimodal Freight (Sea / Air / Road) & Landed-Cost Desk',
                'مكتب الشحن متعدد الوسائط (بحري / جوي / بري) وتكلفة الوصول'
              );

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="space-y-5"
    >
      {/* Role-Scoped Freight Mode + Landed-Cost Desk */}
      <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/95 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-amber-300 flex items-center gap-2">
              <Calculator className="w-4 h-4 text-amber-400" />
              {deskTitle}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {showsExemptionControls
                ? t(
                    `Workspace: ${tenantSlug} · Integer-cent CIF, Customs Exemption waiver & 1010 Escrow segregation`,
                    `مساحة العمل: ${tenantSlug} · حساب دقيق بالسنت لـ CIF والإعفاء الجمركي وعزل الضمان 1010`
                  )
                : t(
                    `Workspace: ${tenantSlug} · Integer-cent CIF landed-cost calculation & 1010 Escrow segregation`,
                    `مساحة العمل: ${tenantSlug} · حساب دقيق بالسنت لتكلفة الوصول CIF وعزل الضمان 1010`
                  )}
            </p>
          </div>
          <span className="rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
            1010 ESCROW SEGREGATED
          </span>
        </div>

        {/* Mode Selector (hidden for single-mode tenants; locked badge shown instead) */}
        {isSingleModeLocked ? (
          <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-extrabold text-amber-300">
            <meta.icon className="w-4 h-4 shrink-0" />
            <span>{t(meta.en, meta.ar)}</span>
            <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {allowedModes.map((m) => {
              const Icon = MODE_META[m].icon;
              const selected = effectiveMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setDocRef(MODE_META[m].refPlaceholder);
                  }}
                  className={`rounded-xl border px-3 py-2.5 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                    selected
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-amber-500/40 hover:text-amber-300'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t(MODE_META[m].en, MODE_META[m].ar)}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Reference, Incoterm & Optional Exemption Controls */}
        <div className={`grid grid-cols-1 ${showsExemptionControls ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3`}>
          <label className="space-y-1 text-xs">
            <span className="font-bold text-slate-300">{t(meta.refLabelEn, meta.refLabelAr)}</span>
            <input
              type="text"
              value={docRef}
              onChange={(e) => setDocRef(e.target.value)}
              placeholder={meta.refPlaceholder}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-amber-200 focus:border-amber-500 focus:outline-none"
            />
          </label>

          <div>
            <ObsidianSelect
              locale={isAr ? 'ar' : 'en'}
              label={t('Incoterms 2020', 'شروط التجارة (Incoterms 2020)')}
              value={incoterm}
              onChange={(val) => setIncoterm(val as 'DPU' | 'CIF' | 'FOB' | 'DAP' | 'DDP')}
              allowOther
              customPlaceholder={t('Specify custom Incoterm (e.g. EXW, FCA)...', 'أدخل شرط Incoterm مخصص (مثل EXW، FCA)...')}
              options={[
                { value: 'DPU', label: 'DPU (Delivered at Place Unloaded)' },
                { value: 'CIF', label: 'CIF (Cost, Insurance & Freight)' },
                { value: 'FOB', label: 'FOB (Free On Board)' },
                { value: 'DAP', label: 'DAP (Delivered at Place)' },
                { value: 'DDP', label: 'DDP (Delivered Duty Paid)' },
              ]}
            />
          </div>

          {showsExemptionControls && (
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-300">
                {t('Customs Exemption Certificate', 'شهادة الإعفاء الجمركي')}
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={exemptionCert}
                  onChange={(e) => setExemptionCert(e.target.value)}
                  disabled={!exemptionActive}
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-emerald-300 disabled:opacity-50 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setExemptionActive((v) => !v)}
                  className={`rounded-xl border px-3 py-2 text-[11px] font-extrabold cursor-pointer ${
                    exemptionActive
                      ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  {exemptionActive ? t('EXEMPT', 'معفى') : t('DUTIABLE', 'خاضع')}
                </button>
              </div>
            </label>
          )}
        </div>

        {/* Dynamic Multimodal Quantity Slots (Containers / Trucks / Air ULD / CBM / MT / Other) */}
        <DynamicQuantitySlotsField
          locale={isAr ? 'ar' : 'en'}
          tenantType={capability.canonicalType}
          activeMode={effectiveMode}
          slots={multimodalQuantitySlots}
          onChange={setMultimodalQuantitySlots}
          showEscrow1010Badge
          compact
        />

        {/* Numeric Cost Inputs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: t('Cargo Value ($)', 'قيمة البضاعة ($)'), val: cargoUsd, set: setCargoUsd },
            { label: t('Base Freight ($)', 'أجرة الشحن ($)'), val: freightUsd, set: setFreightUsd },
            { label: t('Insurance ($)', 'التأمين ($)'), val: insuranceUsd, set: setInsuranceUsd },
            {
              label:
                effectiveMode === 'AIR'
                  ? t('Airport / ULD Handling ($)', 'مناولة المطار / ULD ($)')
                  : effectiveMode === 'SEA'
                    ? t('Port / Quayside Handling ($)', 'مناولة الميناء والرصيف ($)')
                    : t('Terminal Handling ($)', 'مناولة المحطة ($)'),
              val: handlingUsd,
              set: setHandlingUsd,
            },
            { label: t('Inland Drayage ($)', 'النقل الداخلي ($)'), val: drayageUsd, set: setDrayageUsd },
          ].map((field) => (
            <label key={field.label} className="space-y-1 text-xs">
              <span className="text-slate-400 font-semibold">{field.label}</span>
              <input
                type="number"
                min="0"
                value={field.val}
                onChange={(e) => field.set(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </label>
          ))}
        </div>

        {/* Landed Cost Summary Strip */}
        <div className={`grid grid-cols-2 ${showsExemptionControls ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3 pt-2 border-t border-slate-800/80`}>
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">{t('CIF Value', 'قيمة CIF')}</div>
            <div className="font-mono text-sm font-black text-slate-100 mt-0.5">{fmtUsd(quote.cifCents)}</div>
          </div>
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">{t('Net Customs Duty', 'الرسوم الجمركية')}</div>
            <div className="font-mono text-sm font-black text-amber-300 mt-0.5">{fmtUsd(quote.netDutyCents)}</div>
          </div>
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">{t('Net VAT', 'ضريبة القيمة المضافة')}</div>
            <div className="font-mono text-sm font-black text-amber-300 mt-0.5">{fmtUsd(quote.netVatCents)}</div>
          </div>
          {showsExemptionControls && (
            <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/30 p-3">
              <div className="text-[11px] text-emerald-300">{t('Exemption Savings', 'وفر الإعفاء الجمركي')}</div>
              <div className="font-mono text-sm font-black text-emerald-400 mt-0.5">{fmtUsd(quote.exemptionSavingsCents)}</div>
            </div>
          )}
          <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 p-3">
            <div className="text-[11px] text-amber-300">{t('Total Landed Cost', 'إجمالي تكلفة الوصول')}</div>
            <div className="font-mono text-sm font-black text-amber-400 mt-0.5">{fmtUsd(quote.totalLandedCostCents)}</div>
          </div>
        </div>
      </div>

      {/* Sealed-Tender 7-Stage Workflow (hidden for Warehouse Operator / Owner-Operator without tender issuance) */}
      {(showsTendersCta || showsProcurementCta) && capability.canonicalType !== 'WAREHOUSE_OPERATOR' && (
        <div className="theme-card rounded-2xl border border-amber-500/25 bg-slate-950/95 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-black text-amber-300 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                {t(
                  'Sealed-Tender Procurement Pipeline (PR → PO)',
                  'مسار المناقصات المختومة (من طلب الشراء حتى أمر الشراء)'
                )}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {t(
                  'Bids stay encrypted (enc:dek:v1) until bid opening; award-to-PO requires two-person Maker-Checker approval.',
                  'تبقى العطاءات مشفرة (enc:dek:v1) حتى موعد الفتح؛ وتُشترط موافقة صانع-مدقق للترسية وإصدار PO.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {showsProcurementCta && onOpenProcurement && (
                <button
                  type="button"
                  onClick={onOpenProcurement}
                  className="rounded-xl border border-amber-500/40 bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/15 cursor-pointer"
                >
                  {t('Open PR / PO Desk', 'فتح مكتب PR / PO')}
                </button>
              )}
              {showsTendersCta && onOpenTenders && (
                <button
                  type="button"
                  onClick={onOpenTenders}
                  className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  {t('Open Sealed Tenders', 'فتح المناقصات المختومة')}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
            {UNGM_STAGES.map((stage) => {
              const Icon = stage.icon;
              return (
                <div
                  key={stage.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 flex flex-col justify-between gap-2"
                >
                  <Icon className="w-4 h-4 text-amber-400" />
                  <div className="text-[11px] font-extrabold text-slate-200 leading-snug">
                    {t(stage.en, stage.ar)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
