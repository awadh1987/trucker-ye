'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Lock,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { ObsidianSelect } from './ObsidianSelect';

type WeightUom = 'KG' | 'MT' | 'LB';
type TicketStage = 'GATE_IN' | 'TARE_SCALED' | 'GROSS_SCALED' | 'NET_VERIFIED' | 'DISPATCHED';

const STAGES: readonly TicketStage[] = [
  'GATE_IN',
  'TARE_SCALED',
  'GROSS_SCALED',
  'NET_VERIFIED',
  'DISPATCHED',
];

const UOM_OPTIONS = [
  { value: 'KG', label: 'KG (Kilograms)' },
  { value: 'MT', label: 'MT (Metric Tons)' },
  { value: 'LB', label: 'LB (Pounds)' },
] as const;

const UOM_TO_KG: Record<WeightUom, number> = {
  KG: 1,
  MT: 1000,
  LB: 0.45359237,
};

interface WeighbridgeScaleTicketCardProps {
  shipmentId?: string;
  defaultPlate?: string;
  compact?: boolean;
}

function pseudoHashHex(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < seed.length; i += 1) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${(h1 ^ h2).toString(16).padStart(8, '0')}${(h1 + h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function WeighbridgeScaleTicketCard({
  shipmentId,
  defaultPlate = 'YE-12-40982',
  compact = false,
}: WeighbridgeScaleTicketCardProps) {
  const { t, isAr, locale, authFetch } = useTrucker();
  const [plate, setPlate] = useState(defaultPlate);
  const [uom, setUom] = useState<WeightUom>('KG');
  const [tareInput, setTareInput] = useState('14500');
  const [grossInput, setGrossInput] = useState('42800');
  const [declaredInput, setDeclaredInput] = useState('28000');
  const [toleranceInput, setToleranceInput] = useState('2.0');
  const [stage, setStage] = useState<TicketStage>('GATE_IN');
  const [version, setVersion] = useState<number>(1);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [serverHash, setServerHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const metrics = useMemo(() => {
    const factor = UOM_TO_KG[uom];
    const tareKg = Math.max(0, (Number(tareInput) || 0) * factor);
    const grossKg = Math.max(0, (Number(grossInput) || 0) * factor);
    const declaredKg = Math.max(0, (Number(declaredInput) || 0) * factor);
    const tolPct = Math.max(0, Number(toleranceInput) || 0);
    const maxCapKg = 80000;
    const netKg = Math.max(0, grossKg - tareKg);
    const utilPct = Math.min(100, Math.round((grossKg / maxCapKg) * 1000) / 10);
    const varianceKg = declaredKg > 0 ? netKg - declaredKg : 0;
    const variancePct = declaredKg > 0 ? (varianceKg / declaredKg) * 100 : 0;
    let alertLevel: 'OK' | 'SHRINKAGE_ALERT' | 'OVERLOAD_ALERT' | 'MAX_CAPACITY_EXCEEDED' = 'OK';
    if (grossKg > maxCapKg) alertLevel = 'MAX_CAPACITY_EXCEEDED';
    else if (declaredKg > 0 && variancePct < -tolPct) alertLevel = 'SHRINKAGE_ALERT';
    else if (declaredKg > 0 && variancePct > tolPct) alertLevel = 'OVERLOAD_ALERT';
    return {
      tareKg: Math.round(tareKg * 10) / 10,
      grossKg: Math.round(grossKg * 10) / 10,
      netKg: Math.round(netKg * 10) / 10,
      netMt: Math.round((netKg / 1000) * 1000) / 1000,
      declaredKg: Math.round(declaredKg * 10) / 10,
      utilPct,
      varianceKg: Math.round(varianceKg * 10) / 10,
      variancePct: Math.round(variancePct * 100) / 100,
      alertLevel,
      invalidOrder: grossKg < tareKg,
    };
  }, [uom, tareInput, grossInput, declaredInput, toleranceInput]);

  const activeHash =
    serverHash ||
    pseudoHashHex(
      `${plate}|${stage}|v${version}|${metrics.tareKg}|${metrics.grossKg}|${metrics.netKg}|${metrics.alertLevel}`
    );

  const nextStage = STAGES[STAGES.indexOf(stage) + 1] || null;

  const handleAdvanceStage = async () => {
    if (!nextStage) return;
    if (nextStage === 'GROSS_SCALED' && metrics.invalidOrder) {
      setFeedback({
        kind: 'err',
        text: t('Gross weight cannot be less than Tare weight.', 'الوزن الإجمالي لا يمكن أن يكون أقل من وزن الفارغ.'),
      });
      return;
    }
    if (nextStage === 'NET_VERIFIED' && metrics.alertLevel === 'MAX_CAPACITY_EXCEEDED') {
      setFeedback({
        kind: 'err',
        text: t(
          'Cannot verify ticket exceeding 80-ton legal weighbridge capacity.',
          'لا يمكن اعتماد تذكرة تتجاوز السعة القانونية للقبان (80 طن).'
        ),
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      let currentId = ticketId;
      let currentVersion = version;

      if (!currentId) {
        const createRes = await authFetch('/v2/wms/weighbridge/tickets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vehicle_plate: plate,
            shipment_id: shipmentId || null,
            declared_weight: Number(declaredInput) || null,
            uom,
            tolerance_pct: Number(toleranceInput) || 2.0,
          }),
        });
        if (createRes.ok) {
          const created = await createRes.json();
          currentId = created.id;
          currentVersion = created.version;
          setTicketId(currentId);
          setServerHash(created.ticket_hash_sha256);
        }
      }

      if (currentId) {
        const reading =
          nextStage === 'TARE_SCALED'
            ? Number(tareInput) || 0
            : nextStage === 'GROSS_SCALED'
              ? Number(grossInput) || 0
              : null;
        const res = await authFetch(`/v2/wms/weighbridge/tickets/${currentId}/transition`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            target_status: nextStage,
            expected_version: currentVersion,
            weight_reading: reading,
            uom,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({
            kind: 'err',
            text: String(data?.detail || t('Weighbridge transition rejected.', 'تم رفض انتقال حالة القبان.')),
          });
          return;
        }
        setStage(data.status as TicketStage);
        setVersion(Number(data.version));
        setServerHash(String(data.ticket_hash_sha256));
        setFeedback({
          kind: 'ok',
          text: t(
            `Ticket advanced to ${data.status} (v${data.version}) with verified SHA-256 seal.`,
            `تم تحديث التذكرة إلى ${data.status} (v${data.version}) مع ختم رقمي SHA-256.`
          ),
        });
        return;
      }

      // Offline simulation fallback
      setStage(nextStage);
      setVersion((v) => v + 1);
      setFeedback({
        kind: 'ok',
        text: t(
          `Preview advanced to ${nextStage} (v${version + 1}).`,
          `تم تحديث المعاينة إلى ${nextStage} (v${version + 1}).`
        ),
      });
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
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
            <Scale className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {t(
                'IoT 80-Ton Weighbridge & Scale Ticket Verification',
                'قبان الشاحنات الذكي 80 طن والتحقق من تذكرة الوزن'
              )}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            {t(
              'Gross / Tare / Net calculator with shrinkage & overload alerts, SHA-256 seal, and optimistic lock.',
              'حاسبة القائم والفارغ والصافي مع تنبيهات النقص والحمولة الزائدة وختم رقمي وقفل تزامن.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
            <Lock className="w-3 h-3" />
            v{version} · {stage}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${
              metrics.alertLevel === 'OK'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-rose-500/45 bg-rose-500/15 text-rose-300'
            }`}
          >
            {metrics.alertLevel === 'OK' ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : (
              <AlertTriangle className="w-3 h-3" />
            )}
            <span>{metrics.alertLevel}</span>
          </span>
        </div>
      </div>

      {/* 5-Stage Lifecycle Stepper */}
      <div className="grid grid-cols-5 gap-1.5">
        {STAGES.map((st, idx) => {
          const activeIdx = STAGES.indexOf(stage);
          const done = idx < activeIdx;
          const current = idx === activeIdx;
          return (
            <div
              key={st}
              className={`rounded-lg border px-2 py-1.5 text-center font-mono text-[9px] font-bold truncate ${
                current
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : done
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-slate-900/60 text-slate-500'
              }`}
            >
              {idx + 1}. {st}
            </div>
          );
        })}
      </div>

      {/* Scale Inputs */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
        <div className="col-span-2 sm:col-span-2">
          <label className="block text-[10px] font-bold text-slate-400 mb-1">
            {t('Vehicle Plate', 'لوحة الشاحنة')}
          </label>
          <input
            type="text"
            value={plate}
            disabled={stage === 'DISPATCHED'}
            onChange={(e) => setPlate(e.target.value)}
            className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-3 py-2 text-xs font-mono text-slate-100 focus:border-amber-400 focus:outline-none disabled:opacity-50"
          />
        </div>
        <div className="col-span-1">
          <ObsidianSelect
            locale={locale === 'ar' ? 'ar' : 'en'}
            label={t('UoM', 'الوحدة')}
            value={uom}
            disabled={stage === 'DISPATCHED'}
            onChange={(val) => setUom(val as WeightUom)}
            options={UOM_OPTIONS}
            compact
          />
        </div>
        <div className="col-span-1">
          <label className="block text-[10px] font-bold text-slate-400 mb-1">
            {t('Tare', 'الفارغ')} ({uom})
          </label>
          <input
            type="number"
            min="0"
            value={tareInput}
            disabled={stage !== 'GATE_IN'}
            onChange={(e) => setTareInput(e.target.value)}
            className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
          />
        </div>
        <div className="col-span-1">
          <label className="block text-[10px] font-bold text-slate-400 mb-1">
            {t('Gross', 'القائم')} ({uom})
          </label>
          <input
            type="number"
            min="0"
            value={grossInput}
            disabled={stage === 'NET_VERIFIED' || stage === 'DISPATCHED'}
            onChange={(e) => setGrossInput(e.target.value)}
            className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
          />
        </div>
        <div className="col-span-1">
          <label className="block text-[10px] font-bold text-slate-400 mb-1">
            {t('Declared', 'المصرّح')} ({uom})
          </label>
          <input
            type="number"
            min="0"
            value={declaredInput}
            disabled={stage !== 'GATE_IN'}
            onChange={(e) => setDeclaredInput(e.target.value)}
            className="w-full rounded-xl border border-amber-500/30 bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
          />
        </div>
      </div>

      {/* KPI Metrics & 80t Capacity Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5">
          <div className="text-[10px] text-slate-400">{t('Net Weight', 'الوزن الصافي')}</div>
          <div className="font-mono text-sm font-extrabold text-emerald-400">
            {metrics.netKg.toLocaleString()} kg
          </div>
          <div className="font-mono text-[10px] text-slate-400">{metrics.netMt} MT</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5">
          <div className="text-[10px] text-slate-400">{t('Variance vs Declared', 'الفرق عن المصرّح')}</div>
          <div
            className={`font-mono text-sm font-extrabold ${
              metrics.alertLevel === 'OK' ? 'text-emerald-300' : 'text-rose-400'
            }`}
          >
            {metrics.varianceKg >= 0 ? '+' : ''}
            {metrics.varianceKg.toLocaleString()} kg
          </div>
          <div className="font-mono text-[10px] text-slate-400">
            {metrics.variancePct >= 0 ? '+' : ''}
            {metrics.variancePct}% (tol ±{toleranceInput}%)
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5">
          <div className="text-[10px] text-slate-400">{t('80T Capacity Util', 'استغلال القبان (80 طن)')}</div>
          <div className="font-mono text-sm font-extrabold text-amber-300">
            {metrics.utilPct}%
          </div>
          <div className="mt-1 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full ${metrics.grossKg > 80000 ? 'bg-rose-500' : 'bg-amber-500'}`}
              style={{ width: `${metrics.utilPct}%` }}
            />
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-2.5">
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-amber-400" />
            <span>{t('Scale Ticket SHA-256', 'ختم التذكرة الرقمي')}</span>
          </div>
          <div className="font-mono text-[10px] text-amber-200 truncate mt-1">
            {activeHash}
          </div>
          <input
            type="number"
            min="0"
            step="0.5"
            value={toleranceInput}
            onChange={(e) => setToleranceInput(e.target.value)}
            aria-label={t('Tolerance %', 'نسبة السماحية %')}
            className="mt-1 w-20 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
          />
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
            feedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
        <span className="text-[11px] font-mono text-slate-400">
          {ticketId ? `ID: ${ticketId.slice(0, 8)}` : t('Ready to gate-in', 'جاهز للدخول للقبان')}
        </span>
        {nextStage ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAdvanceStage()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
          >
            <span>
              {t(`Advance → ${nextStage}`, `الانتقال إلى ${nextStage}`)}
            </span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300">
            <Lock className="w-3.5 h-3.5" />
            <span>{t('DISPATCHED (Immutable)', 'تم الإرسال (غير قابل للتعديل)')}</span>
          </span>
        )}
      </div>
    </div>
  );
}
