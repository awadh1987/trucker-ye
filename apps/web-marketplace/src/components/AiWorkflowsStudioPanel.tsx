'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileSearch,
  Gavel,
  Headphones,
  Moon,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

type AgentKey = 'ATLAS' | 'NOVA' | 'MERCURY' | 'SENTINEL';

interface WorkflowShipmentItem {
  id: string;
  ref: string;
  trackingToken: string;
  titleEn: string;
  titleAr: string;
  route: string;
  routeAr: string;
  status: string;
  telemetryHealth: string;
  quotedRateDisplay: string;
}

interface AiWorkflowsStudioPanelProps {
  portalRole: 'CARRIER' | 'SHIPPER' | 'SUPER_ADMIN';
  defaultAgent?: AgentKey;
}

const SENTINEL_CLASSIFICATIONS = [
  { key: 'BOLT_SEAL', en: 'Bolt Seal Verification', ar: 'فحص ختم الحاوية (Bolt Seal)' },
  { key: 'LOADED_SECUREMENT', en: 'Loaded Securement Check', ar: 'فحص تثبيت الحمولة' },
  { key: 'LUMPER_RECEIPT', en: 'Lumper / Scale Receipt', ar: 'إيصال التفريغ / الميزان' },
  { key: 'EBOL', en: 'eBOL Bill of Lading', ar: 'بوليصة الشحن الإلكترونية eBOL' },
  { key: 'EPOD', en: 'ePOD Proof of Delivery', ar: 'إثبات التسليم الإلكتروني ePOD' },
  { key: 'OSD_DAMAGE', en: 'OS&D Damage Audit', ar: 'تدقيق الأضرار والنقص OS&D' },
] as const;

export function AiWorkflowsStudioPanel({
  portalRole,
  defaultAgent,
}: AiWorkflowsStudioPanelProps) {
  const { t, locale, currency, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const allowedAgents: AgentKey[] = useMemo(() => {
    if (portalRole === 'SHIPPER') return ['NOVA', 'SENTINEL'];
    if (portalRole === 'CARRIER') return ['ATLAS', 'MERCURY', 'SENTINEL'];
    return ['ATLAS', 'NOVA', 'MERCURY', 'SENTINEL'];
  }, [portalRole]);

  const [activeAgent, setActiveAgent] = useState<AgentKey>(
    defaultAgent && allowedAgents.includes(defaultAgent) ? defaultAgent : allowedAgents[0]
  );
  const [shipments, setShipments] = useState<WorkflowShipmentItem[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Atlas state
  const [etaHours, setEtaHours] = useState('6.5');
  const [delayReason, setDelayReason] = useState('NONE');
  const [delayNotes, setDelayNotes] = useState('');
  const [driverHour, setDriverHour] = useState('14');
  const [atlasResult, setAtlasResult] = useState<Record<string, unknown> | null>(null);

  // Nova state
  const [novaQuery, setNovaQuery] = useState('');
  const [novaResult, setNovaResult] = useState<Record<string, unknown> | null>(null);
  const [copiedTrack, setCopiedTrack] = useState(false);

  // Mercury state
  const [carrierAskUsd, setCarrierAskUsd] = useState('3450');
  const [negRound, setNegRound] = useState('1');
  const [mercuryResult, setMercuryResult] = useState<Record<string, unknown> | null>(null);

  // Sentinel state
  const [auditType, setAuditType] = useState<string>('BOLT_SEAL');
  const [expectedSeal, setExpectedSeal] = useState('SEAL-YE-88412');
  const [ocrText, setOcrText] = useState('Bolt seal intact SEAL-YE-88412 verified at loading dock.');
  const [sentinelResult, setSentinelResult] = useState<Record<string, unknown> | null>(null);

  const loadWorkflows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/v2/ai-agents/workflows');
      if (!res.ok) return;
      const data = await res.json();
      const list: WorkflowShipmentItem[] = Array.isArray(data.shipments) ? data.shipments : [];
      setShipments(list);
      if (list.length > 0) {
        setSelectedShipmentId((prev) => prev || list[0].id);
        setNovaQuery((prev) => prev || list[0].trackingToken || list[0].ref);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    loadWorkflows();
  }, [loadWorkflows]);

  const runAtlasEta = async () => {
    setBusy(true);
    try {
      const res = await authFetch('/v2/ai-agents/atlas/update-eta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipmentId: selectedShipmentId || 'shp-001',
          newEtaHours: Number(etaHours || 6.5),
          delayReasonCode: delayReason,
          delayNotes,
          driverLocalHour: driverHour === '' ? null : Number(driverHour),
          locale,
        }),
      });
      const json = await res.json();
      setAtlasResult(json);
    } finally {
      setBusy(false);
    }
  };

  const runAtlasEscalate = async () => {
    setBusy(true);
    try {
      const res = await authFetch('/v2/ai-agents/atlas/escalate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipmentId: selectedShipmentId || 'shp-001',
          reason: delayNotes || `Urgent dispatch escalation (${delayReason})`,
          severity: 'CRITICAL',
          locale,
        }),
      });
      const json = await res.json();
      setAtlasResult(json);
    } finally {
      setBusy(false);
    }
  };

  const runNovaLookup = async () => {
    setBusy(true);
    try {
      const res = await authFetch('/v2/ai-agents/nova/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipmentId: novaQuery.trim() || selectedShipmentId,
          locale,
          currency,
        }),
      });
      const json = await res.json();
      setNovaResult(json);
    } finally {
      setBusy(false);
    }
  };

  const runMercuryNegotiate = async () => {
    setBusy(true);
    try {
      const askCents = Math.round((Number(carrierAskUsd) || 3200) * 100);
      const res = await authFetch('/v2/ai-agents/mercury/negotiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipmentId: selectedShipmentId || 'shp-001',
          carrierAskUsdCents: askCents,
          negotiationRound: Number(negRound || 1),
          currency,
          locale,
        }),
      });
      const json = await res.json();
      setMercuryResult(json);
    } finally {
      setBusy(false);
    }
  };

  const runSentinelAudit = async () => {
    setBusy(true);
    try {
      const res = await authFetch('/v2/ai-agents/sentinel/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipmentId: selectedShipmentId || 'shp-001',
          auditType,
          expectedSealNumber: expectedSeal,
          ocrExtractedText: ocrText,
          locale,
          currency,
        }),
      });
      const json = await res.json();
      setSentinelResult(json);
    } finally {
      setBusy(false);
    }
  };

  const copyTrackLink = async (path: string) => {
    const url =
      typeof window !== 'undefined' ? `${window.location.origin}${path}` : `https://trucker-ye.online${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTrack(true);
      setTimeout(() => setCopiedTrack(false), 2000);
    } catch {
      setCopiedTrack(false);
    }
  };

  const agentTabs: { id: AgentKey; en: string; ar: string; color: string }[] = [
    { id: 'ATLAS', en: 'Atlas · Dispatch & ETA', ar: 'أطلس · الإرسال والوصول', color: 'text-[#10B981]' },
    { id: 'NOVA', en: 'Nova · Shipper & ePOD', ar: 'نوفا · تتبع الشاحن و ePOD', color: 'text-sky-400' },
    { id: 'MERCURY', en: 'Mercury · Spot Rates', ar: 'ميركوري · تفاوض الأسعار', color: 'text-[#F59E0B]' },
    { id: 'SENTINEL', en: 'Sentinel · Seal & Audit', ar: 'سنتينل · تدقيق الأختام والوثائق', color: 'text-violet-400' },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="theme-card rounded-2xl p-4 sm:p-5 border border-[#F59E0B]/25 bg-gradient-to-br from-[#0F172A]/85 via-[#0F172A]/60 to-[#10B981]/10">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F59E0B]">
              <Bot className="w-4 h-4" />
              <span>{t('Trucker OS Autonomous Operations Suite', 'منظومة وكلاء تراكر الذكية')}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              {t('Atlas, Nova, Mercury & Sentinel AI Workflows', 'سير عمل أطلس ونوفا وميركوري وسنتينل')}
            </h2>
            <p className="text-xs theme-muted">
              {t(
                'Hands-free check-calls & ETA guardrails, confidential shipper tracking, >=10% broker margin negotiation, and automated seal/securement/lumper compliance audits.',
                'متابعة صوتية آمنة للسائقين، تتبع الشاحنين بسرية تامة، تفاوض أسعار فوري بحد أمان للهامش، وتدقيق آلي للأختام وتثبيت الحمولة والإيصالات.'
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedShipmentId}
              onChange={(e) => setSelectedShipmentId(e.target.value)}
              className="rounded-xl border border-white/15 bg-slate-900/90 px-3 py-2 text-xs font-semibold text-white"
            >
              {shipments.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.ref} · {isAr ? sh.routeAr : sh.route}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => loadWorkflows()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-3 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('Sync', 'مزامنة')}
            </button>
          </div>
        </div>

        {/* Agent Switcher */}
        <div className="flex flex-wrap gap-2 mt-4">
          {agentTabs
            .filter((tab) => allowedAgents.includes(tab.id))
            .map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveAgent(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold border transition ${
                  activeAgent === tab.id
                    ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-white'
                    : 'theme-panel border-white/10 theme-muted hover:text-white'
                }`}
              >
                <Sparkles className={`w-3.5 h-3.5 ${tab.color}`} />
                {isAr ? tab.ar : tab.en}
              </button>
            ))}
        </div>
      </div>

      {/* 1. ATLAS */}
      {activeAgent === 'ATLAS' && (
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold flex items-center gap-2 text-[#10B981]">
              <PhoneCall className="w-4 h-4" />
              {t('Atlas — Dispatch Check-Call, ETA Update & Rest-Window Protection', 'أطلس — متابعة الإرسال وتحديث الوصول وحماية فترة الراحة')}
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/15 border border-[#10B981]/35 px-2.5 py-0.5 text-[11px] font-bold text-[#10B981]">
              <Moon className="w-3 h-3" />
              {t('22:00–05:00 Rest Window Aware', 'يحترم راحة السائق 22:00–05:00')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Updated ETA (Hours)', 'الوقت المتوقع للوصول (ساعات)')}</label>
              <input
                type="number"
                step="0.5"
                value={etaHours}
                onChange={(e) => setEtaHours(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Delay Reason', 'سبب التأخير')}</label>
              <select
                value={delayReason}
                onChange={(e) => setDelayReason(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs"
              >
                <option value="NONE">{t('On Schedule (NONE)', 'في الموعد')}</option>
                <option value="BORDER_CUSTOMS">{t('Border / Customs Queue', 'منفذ / جمارك')}</option>
                <option value="WEATHER_ROAD">{t('Weather / Mountain Pass', 'طقس / طريق جبلي')}</option>
                <option value="MECHANICAL">{t('Mechanical Breakdown (Critical)', 'عطل ميكانيكي (حرج)')}</option>
                <option value="CONSIGNEE_WAIT">{t('Consignee Dock Wait', 'انتظار رصيف التفريغ')}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Driver Local Hour (0–23)', 'الساعة المحلية للسائق')}</label>
              <input
                type="number"
                min={0}
                max={23}
                value={driverHour}
                onChange={(e) => setDriverHour(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Check-Call Notes', 'ملاحظات المتابعة')}</label>
              <input
                type="text"
                value={delayNotes}
                onChange={(e) => setDelayNotes(e.target.value)}
                placeholder={t('e.g. Al-Wadiah border inspection', 'مثال: تفتيش منفذ الوديعة')}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={runAtlasEta}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              <Clock className="w-3.5 h-3.5" />
              {t('Log Check-Call & Update ETA', 'تسجيل المتابعة وتحديث الوصول')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={runAtlasEscalate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/20 border border-rose-500/40 px-4 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/30 disabled:opacity-50"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {t('Escalate to Human Dispatcher', 'تصعيد لغرفة الإرسال البشري')}
            </button>
          </div>

          {atlasResult && (
            <div className="theme-panel rounded-xl p-4 border border-[#10B981]/30 space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-bold">
                <span className="rounded bg-[#10B981]/20 px-2 py-0.5 text-[#10B981]">
                  {String(atlasResult.triageStatus || atlasResult.severity || 'LOGGED')}
                </span>
                {Boolean(atlasResult.restWindowRespected) && (
                  <span className="rounded bg-sky-500/20 px-2 py-0.5 text-sky-300">
                    {t('Rest Window Respected', 'تم احترام وقت الراحة')}
                  </span>
                )}
                {Boolean(atlasResult.referenceCode) && (
                  <span className="font-mono text-rose-300">{String(atlasResult.referenceCode)}</span>
                )}
              </div>
              <p>{isAr ? String(atlasResult.outboundScriptAr || atlasResult.messageAr || '') : String(atlasResult.outboundScriptEn || atlasResult.messageEn || '')}</p>
            </div>
          )}
        </div>
      )}

      {/* 2. NOVA */}
      {activeAgent === 'NOVA' && (
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold flex items-center gap-2 text-sky-400">
              <Headphones className="w-4 h-4" />
              {t('Nova — Shipper Status, /track/ Link & ePOD Concierge', 'نوفا — حالة الشحنة ورابط التتبع وملخص التسليم ePOD')}
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/15 border border-[#10B981]/35 px-2.5 py-0.5 text-[11px] font-bold text-[#10B981]">
              <ShieldCheck className="w-3 h-3" />
              {t('Carrier Payouts & Margins Confidential', 'سرية أجور الناقل والهامش محفوظة')}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={novaQuery}
              onChange={(e) => setNovaQuery(e.target.value)}
              placeholder={t('Enter shipment ref or tracking token (e.g. TRK-GCC-2026-1002)', 'أدخل رقم الشحنة أو رمز التتبع')}
              className="flex-1 rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs font-mono"
            />
            <button
              type="button"
              disabled={busy}
              onClick={runNovaLookup}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-400 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-sky-300 disabled:opacity-50"
            >
              {t('Lookup Status & ePOD', 'استعلام الحالة و ePOD')}
            </button>
          </div>

          {novaResult && (
            <div className="theme-panel rounded-xl p-4 border border-sky-400/30 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono font-bold text-[#F59E0B]">
                  {String(novaResult.shipmentRef || '')} · {String(novaResult.status || '')}
                </div>
                <div className="font-bold text-[#10B981]">{String(novaResult.quotedRateDisplay || '')}</div>
              </div>
              <p>{String(novaResult.reply || '')}</p>
              {typeof novaResult.shareableTrackPath === 'string' && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => copyTrackLink(String(novaResult.shareableTrackPath))}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 font-semibold hover:border-sky-400"
                  >
                    {copiedTrack ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                    {copiedTrack ? t('Copied', 'تم النسخ') : String(novaResult.shareableTrackPath)}
                  </button>
                  <Link
                    href={String(novaResult.shareableTrackPath)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#10B981]/20 border border-[#10B981]/40 px-2.5 py-1 font-bold text-[#10B981]"
                  >
                    <ExternalLink className="w-3 h-3" />
                    {t('Open Live Tracker', 'فتح شاشة التتبع')}
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. MERCURY */}
      {activeAgent === 'MERCURY' && (
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold flex items-center gap-2 text-[#F59E0B]">
              <Gavel className="w-4 h-4" />
              {t('Mercury — Spot-Rate Counter-Bid & Margin Guardrail', 'ميركوري — التفاوض الفوري على الأسعار وحد أمان الهامش')}
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/35 px-2.5 py-0.5 text-[11px] font-bold text-[#F59E0B]">
              {t('Guardrail Enforced', 'حماية الهامش مفعّلة')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Carrier Quote (USD)', 'عرض الناقل (دولار أمريكي)')}</label>
              <input
                type="number"
                value={carrierAskUsd}
                onChange={(e) => setCarrierAskUsd(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Negotiation Round (1–5)', 'جولة التفاوض (1–5)')}</label>
              <input
                type="number"
                min={1}
                max={5}
                value={negRound}
                onChange={(e) => setNegRound(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                disabled={busy}
                onClick={runMercuryNegotiate}
                className="w-full rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {t('Evaluate Counter-Bid', 'تقييم العرض الفوري')}
              </button>
            </div>
          </div>

          {mercuryResult && (
            <div className="theme-panel rounded-xl p-4 border border-[#F59E0B]/30 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded bg-[#F59E0B]/20 px-2 py-0.5 font-mono font-bold text-[#F59E0B]">
                  {String(mercuryResult.decision || '')}
                </span>
                <span className="font-extrabold text-[#10B981]">
                  {String(mercuryResult.displayOffer || '')}
                </span>
              </div>
              <p>{String(mercuryResult.message || '')}</p>
              {typeof mercuryResult.projectedBrokerMarginPct === 'number' && (
                <div className="pt-1 text-[11px] font-mono text-sky-300">
                  {t('Internal Margin (Admin/Broker Only):', 'الهامش الداخلي (للإدارة فقط):')}{' '}
                  {String(mercuryResult.projectedBrokerMarginPct)}%
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. SENTINEL */}
      {activeAgent === 'SENTINEL' && (
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold flex items-center gap-2 text-violet-400">
              <FileSearch className="w-4 h-4" />
              {t('Sentinel — Seal, Securement, Lumper & eBOL/ePOD Audit', 'سنتينل — تدقيق الأختام وتثبيت الحمولة وإيصالات التفريغ')}
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Audit Classification', 'تصنيف التدقيق')}</label>
              <select
                value={auditType}
                onChange={(e) => setAuditType(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs"
              >
                {SENTINEL_CLASSIFICATIONS.map((c) => (
                  <option key={c.key} value={c.key}>
                    {isAr ? c.ar : c.en} ({c.key})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Expected Seal Number (if Bolt Seal)', 'رقم الختم المتوقع')}</label>
              <input
                type="text"
                value={expectedSeal}
                onChange={(e) => setExpectedSeal(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Document / Photo OCR Notes', 'نص الفحص / الملاحظات المستخرجة')}</label>
            <textarea
              rows={2}
              value={ocrText}
              onChange={(e) => setOcrText(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-slate-900/80 px-3 py-2 text-xs"
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={runSentinelAudit}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-400 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-violet-300 disabled:opacity-50"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {t('Run Sentinel Audit', 'تشغيل تدقيق سنتينل')}
          </button>

          {sentinelResult && (
            <div
              className={`theme-panel rounded-xl p-4 border space-y-2 text-xs ${
                sentinelResult.auditPassed
                  ? 'border-[#10B981]/40'
                  : 'border-rose-500/40'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 font-bold">
                {sentinelResult.auditPassed ? (
                  <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                )}
                <span className="font-mono">
                  {String(sentinelResult.reviewStatus || '')} · {String(sentinelResult.auditType || '')}
                </span>
                {Boolean(sentinelResult.anomalyCode) && (
                  <span className="rounded bg-rose-500/20 px-2 py-0.5 text-rose-300 font-mono">
                    {String(sentinelResult.anomalyCode)}
                  </span>
                )}
              </div>
              <p>{String(sentinelResult.guidance || '')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
