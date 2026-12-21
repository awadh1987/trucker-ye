'use client';

import React, { useMemo, useState } from 'react';
import {
  AudioLines,
  BookOpen,
  Cpu,
  Lock,
  Mic,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  AR_YE_LOGISTICS_GLOSSARY_TERMS,
  buildSynthIdDisclosure,
  selectGeminiModelClient,
  TRUCKER_GEMINI_MODELS,
} from '../lib/aiVoiceCopilotConfig';

export interface VoiceCopilotControlPanelProps {
  locale: 'ar' | 'en';
  tenantSlug: string;
}

export function VoiceCopilotControlPanel({
  locale,
  tenantSlug,
}: VoiceCopilotControlPanelProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const [voiceMode, setVoiceMode] = useState<'live' | 'duplex'>('live');
  const [briefingPrompt, setBriefingPrompt] = useState(
    isAr
      ? 'مطابقة حساب أمانة الضمان 1010 ومراجعة موافقات صانع-مدقق المعلقة'
      : 'Reconcile escrow 1010 balance and summarize pending Maker-Checker approvals'
  );

  const routing = useMemo(() => selectGeminiModelClient(briefingPrompt), [briefingPrompt]);
  const audioDisclosure = useMemo(
    () => buildSynthIdDisclosure(TRUCKER_GEMINI_MODELS.liveAudio, 'AUDIO'),
    []
  );
  const briefingDisclosure = useMemo(
    () => buildSynthIdDisclosure(routing.selectedModel, 'TEXT_BRIEFING'),
    [routing.selectedModel]
  );

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="grid grid-cols-1 xl:grid-cols-12 gap-5"
    >
      {/* Left: Ephemeral-Token Gemini Live/Voice Controls + SynthID Disclosure */}
      <div className="xl:col-span-5 theme-card rounded-2xl border border-amber-500/25 bg-slate-950/95 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
            <AudioLines className="w-4 h-4 text-amber-400" />
            {t('Gemini Live / Voice Ephemeral Console', 'وحدة الصوت المباشر (رموز مؤقتة)')}
          </h3>
          <span className="rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2 py-0.5 text-[10px] font-bold text-emerald-300 inline-flex items-center gap-1">
            <Lock className="w-3 h-3" />
            TTL ≤ 300s
          </span>
        </div>

        <div className="flex gap-2">
          {(['live', 'duplex'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setVoiceMode(m)}
              className={`flex-1 rounded-xl border px-3 py-2 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                voiceMode === m
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-amber-500/40'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{m === 'live' ? t('Live Voice', 'صوت مباشر') : t('Full Duplex', 'ثنائي الاتجاه')}</span>
            </button>
          ))}
        </div>

        <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-[11px] text-slate-300">
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">{t('Workspace:', 'مساحة العمل:')}</span>
            <span className="font-mono font-bold text-amber-200">{tenantSlug}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">{t('Voice Endpoint:', 'نقطة الجلسة:')}</span>
            <span className="font-mono text-emerald-300">POST /api/v2/ai/voice-session</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">{t('Audio Model:', 'نموذج الصوت:')}</span>
            <span className="font-mono text-amber-300">{TRUCKER_GEMINI_MODELS.liveAudio}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">{t('Dialect Glossary:', 'معجم اللهجة:')}</span>
            <span className="font-mono text-slate-200">ar-YE · trucker-ye-logistics-v1</span>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-950/25 p-3 text-[11px] text-amber-200 space-y-1">
          <div className="font-extrabold text-amber-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{audioDisclosure.synthIdWatermark}</span>
          </div>
          <p className="text-slate-300 leading-relaxed">
            {isAr ? audioDisclosure.disclosureAr : audioDisclosure.disclosureEn}
          </p>
        </div>
      </div>

      {/* Right: Accounting Reconciliation Copilot + Model Routing + ar-YE Glossary */}
      <div className="xl:col-span-7 theme-card rounded-2xl border border-amber-500/25 bg-slate-950/95 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-amber-400" />
            {t('Accounting Reconciliation Copilot & Model Router', 'مساعد المطابقة المحاسبية وموجّه نماذج Gemini')}
          </h3>
          <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-300 inline-flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" />
            READ-ONLY · MAKER-CHECKER
          </span>
        </div>

        <label className="block space-y-1.5 text-xs">
          <span className="font-bold text-slate-300">
            {t('Reconciliation / Audit Briefing Prompt', 'استعلام المطابقة والتدقيق المالي')}
          </span>
          <input
            type="text"
            value={briefingPrompt}
            onChange={(e) => setBriefingPrompt(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3">
            <div className="text-[10px] text-slate-400">{t('Selected Model', 'النموذج المختار')}</div>
            <div className="font-mono text-xs font-black text-amber-300 mt-0.5">{routing.selectedModel}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3">
            <div className="text-[10px] text-slate-400">{t('Safe Fallback', 'البديل الآمن')}</div>
            <div className="font-mono text-xs font-bold text-slate-200 mt-0.5">{routing.fallbackModel}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3">
            <div className="text-[10px] text-slate-400">{t('Routing Tier', 'مستوى التوجيه')}</div>
            <div className="font-mono text-xs font-bold text-emerald-300 mt-0.5 uppercase">
              {routing.complexity}
            </div>
          </div>
        </div>

        {/* ar-YE Logistics Glossary Biasing Chips */}
        <div className="space-y-2 pt-2 border-t border-slate-800">
          <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-amber-400" />
            {t('ar-YE Logistics & Escrow Glossary Biasing', 'معجم مصطلحات النقل والجمارك والضمان (ar-YE)')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {AR_YE_LOGISTICS_GLOSSARY_TERMS.map((term) => (
              <button
                key={term.en}
                type="button"
                onClick={() => setBriefingPrompt(isAr ? `تحليل ومطابقة ${term.ar}` : `Reconcile and verify ${term.en}`)}
                className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:border-amber-500/45 hover:bg-amber-500/10 cursor-pointer transition-colors"
              >
                {isAr ? term.ar : term.en}
              </button>
            ))}
          </div>
        </div>

        <div className="text-[11px] text-slate-400">
          {isAr ? briefingDisclosure.disclosureAr : briefingDisclosure.disclosureEn}
        </div>
      </div>
    </section>
  );
}
