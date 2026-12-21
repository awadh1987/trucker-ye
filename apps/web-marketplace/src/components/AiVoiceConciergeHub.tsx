'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Cpu,
  Edit3,
  GraduationCap,
  Headphones,
  Loader2,
  Mail,
  MessageCircle,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CORE_YEMEN_GCC_CURRENCY_CODES,
  CURRENCY_CODES,
  CURRENCY_SPECS,
  type CurrencyCode,
  type LocaleCode,
  type UserSession,
} from '@trucker-os/shared-contracts';
import type {
  AiAgentId,
  AiAgentPersonaSpec,
  AiAssistantTurnResponse,
  AiQuickPromptChip,
} from '@/lib/aiAssistantEngine';

export interface OpenAiConciergeEventDetail {
  agent?: AiAgentId;
  prompt?: string;
  voiceMode?: boolean;
}

export function openAiVoiceConcierge(detail?: OpenAiConciergeEventDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OpenAiConciergeEventDetail>('trucker:open-ai-assistant', {
      detail: detail || {},
    })
  );
}

interface HubConfirmationGateData {
  required: boolean;
  intent: string;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  targetRoute: string;
  safetyTier: string;
  fields: Array<{ labelAr: string; labelEn: string; value: string }>;
  originalCommand?: string;
  status?: 'pending' | 'confirmed' | 'cancelled';
}

const HUB_GATE_RULES: Array<{
  intent: string;
  pattern: RegExp;
  titleAr: string;
  titleEn: string;
  targetRoute: string;
}> = [
  {
    intent: 'escrow_or_settlement_release',
    pattern:
      /(?:حرّر|حرر|اعتمد|صرف|إطلاق|اطلاق)\s+(?:الضمان|التسوية|الدفعة|المستحقات)|(?:release|approve|commit|settle)\s+(?:the\s+)?(?:escrow|milestone|settlement|payout)/i,
    titleAr: 'بوابة تأكيد تحرير الضمان والتسوية المالية',
    titleEn: 'Escrow Release & Milestone Settlement Confirmation Gate',
    targetRoute: '/shipper',
  },
  {
    intent: 'dispatch_or_load_mutation',
    pattern:
      /(?:إسناد|اسناد|توجيه|ألغِ|الغِ|احذف|أنشئ|انشئ|ترحيل)\s+(?:الشحنة|شحنة|رحلة|أمر\s*تشغيل|سائق)|(?:dispatch|assign|cancel|delete|create)\s+(?:a\s+|the\s+)?(?:load|shipment|trip|carrier|driver)/i,
    titleAr: 'بوابة تأكيد إسناد وتعديل الشحنات والتشغيل',
    titleEn: 'Freight Dispatch & Load Mutation Confirmation Gate',
    targetRoute: '/carrier',
  },
  {
    intent: 'workspace_webhook_mutation',
    pattern:
      /(?:أنشئ|انشئ|احذف|دوّر|دور|حدّث|حدث)\s+(?:ويب\s*هوك|مفتاح\s*الويب|webhook)|(?:create|delete|rotate|disable|update)\s+(?:a\s+|the\s+)?webhook/i,
    titleAr: 'بوابة تأكيد إعدادات الويب هوك (HMAC)',
    titleEn: 'Workspace Webhook (HMAC) Confirmation Gate',
    targetRoute: '/account',
  },
  {
    intent: 'custom_domain_mutation',
    pattern:
      /(?:اربط|فك\s*ربط|احذف|فعّل|فعل)\s+(?:نطاق|دومين)|(?:link|unlink|remove|activate|verify)\s+(?:a\s+|the\s+)?(?:custom\s+)?domain/i,
    titleAr: 'بوابة تأكيد ربط أو فك ربط النطاق المخصص',
    titleEn: 'Custom Domain Link / Unlink Confirmation Gate',
    targetRoute: '/account',
  },
];

function detectHubMutationGate(prompt: string, workspaceLabel: string, roleLabel: string): HubConfirmationGateData | undefined {
  const cleaned = prompt.trim();
  if (!cleaned) return undefined;
  for (const rule of HUB_GATE_RULES) {
    if (rule.pattern.test(cleaned)) {
      return {
        required: true,
        intent: rule.intent,
        titleAr: rule.titleAr,
        titleEn: rule.titleEn,
        summaryAr: `تم رصد أمر تشغيل/تعديل حساس داخل (${workspaceLabel}): «${cleaned.slice(0, 140)}». لن يتم التنفيذ تلقائياً قبل تأكيدك الصريح.`,
        summaryEn: `Detected sensitive write/operational command in (${workspaceLabel}): "${cleaned.slice(0, 140)}". No mutation will be committed without your explicit confirmation.`,
        targetRoute: rule.targetRoute,
        safetyTier: 'confirmation_required',
        fields: [
          { labelAr: 'الأمر المستخرج', labelEn: 'Extracted Intent', value: rule.intent },
          { labelAr: 'مساحة العمل', labelEn: 'Workspace', value: workspaceLabel },
          { labelAr: 'الدور', labelEn: 'Role', value: roleLabel },
        ],
        originalCommand: cleaned,
        status: 'pending',
      };
    }
  }
  return undefined;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  textEn: string;
  textAr: string;
  timestamp: string;
  turn?: AiAssistantTurnResponse;
  executedResult?: {
    ok: boolean;
    referenceCode?: string;
    messageEn: string;
    messageAr: string;
    whatsappUrl?: string;
  };
  subagentLabelAr?: string;
  subagentLabelEn?: string;
  followUpChips?: Array<{ labelAr: string; labelEn: string; promptAr: string; promptEn: string; subagent?: string }>;
  actionChips?: Array<{ id: string; kind: string; labelAr: string; labelEn: string; targetRoute?: string; promptAr?: string; promptEn?: string }>;
  executionTrace?: {
    intent: string;
    subagentLabelAr: string;
    subagentLabelEn: string;
    targetRouteOrModal: string;
    safetyTier: string;
    identityScope: string;
    workspaceScope: string;
  };
  confirmationGate?: HubConfirmationGateData;
}

type YemeniAccentId = 'msa' | 'ye-sanaani' | 'ye-adeni' | 'ye-hadhrami' | 'ye-taizzi';
const TRUCKER_ACCENT_KEY = 'trucker_ye_ai_concierge_accent';
const TRUCKER_ACCENT_OPTIONS: Array<{ id: YemeniAccentId; ar: string; en: string; locale: string; rate: number; pitch: number }> = [
  { id: 'msa', ar: 'فصحى (معتدل)', en: 'MSA', locale: 'ar-SA', rate: 1.0, pitch: 1.0 },
  { id: 'ye-sanaani', ar: 'يمني · صنعاني', en: "Yemeni · Sana'ani", locale: 'ar-YE', rate: 0.95, pitch: 0.97 },
  { id: 'ye-adeni', ar: 'يمني · عدني', en: 'Yemeni · Adeni', locale: 'ar-YE', rate: 1.02, pitch: 1.04 },
  { id: 'ye-hadhrami', ar: 'يمني · حضرمي', en: 'Yemeni · Hadhrami', locale: 'ar-YE', rate: 0.96, pitch: 0.98 },
  { id: 'ye-taizzi', ar: 'يمني · تعزي', en: "Yemeni · Ta'izzi", locale: 'ar-YE', rate: 0.99, pitch: 1.02 },
];

function renderTruckerInline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i} className="font-bold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={i} className="px-1 py-0.5 rounded bg-black/15 font-mono text-[0.88em]">{part.slice(1, -1)}</code>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function renderTruckerMarkdown(text: string): React.ReactNode {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let paras: string[] = [];
  let bullets: string[] = [];
  const flushP = (k: string) => {
    if (!paras.length) return;
    const c = paras.join('\n').trim();
    paras = [];
    if (c) blocks.push(<p key={k} dir="auto" style={{ unicodeBidi: 'plaintext' }} className="whitespace-pre-wrap break-words leading-relaxed">{renderTruckerInline(c)}</p>);
  };
  const flushB = (k: string) => {
    if (!bullets.length) return;
    const items = [...bullets];
    bullets = [];
    blocks.push(
      <ul key={k} className="list-disc ps-4 space-y-1 marker:text-amber-500">
        {items.map((it, idx) => (
          <li key={idx} dir="auto" style={{ unicodeBidi: 'plaintext' }} className="break-words leading-relaxed">{renderTruckerInline(it)}</li>
        ))}
      </ul>
    );
  };
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) { flushP(`p_${idx}`); flushB(`b_${idx}`); return; }
    const m = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (m) { flushP(`p_${idx}`); bullets.push(m[1]); }
    else { flushB(`b_${idx}`); paras.push(line); }
  });
  flushP('p_end');
  flushB('b_end');
  return <div className="space-y-1.5">{blocks}</div>;
}

interface AiVoiceConciergeHubProps {
  locale: LocaleCode;
  currency: CurrencyCode;
  user: UserSession | null;
  t: (en: string, ar: string) => string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const SESSION_STORAGE_KEY = 'trucker_ai_concierge_session_v1';

const AGENT_TABS: Array<{ id: AiAgentId; en: string; ar: string; dot: string }> = [
  { id: 'AUTO', en: 'Auto', ar: 'تلقائي', dot: 'bg-amber-400' },
  { id: 'NOVA', en: 'Nova · Support', ar: 'نوفا · خدمة العملاء', dot: 'bg-sky-400' },
  { id: 'ATLAS', en: 'Atlas · Driver', ar: 'أطلس · السائق', dot: 'bg-emerald-400' },
  { id: 'MERCURY', en: 'Mercury · Rates', ar: 'ميركوري · الأسعار', dot: 'bg-amber-500' },
  { id: 'SENTINEL', en: 'Sentinel · Audit', ar: 'سنتينل · التدقيق', dot: 'bg-violet-400' },
];

export function AiVoiceConciergeHub({
  locale,
  currency,
  user,
  t,
}: AiVoiceConciergeHubProps) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const isAr = locale === 'ar';

  const [open, setOpen] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<AiAgentId>('AUTO');
  const [inputValue, setInputValue] = useState('');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [quickPrompts, setQuickPrompts] = useState<AiQuickPromptChip[]>([]);
  const [personas, setPersonas] = useState<AiAgentPersonaSpec[]>([]);
  const [loading, setLoading] = useState(false);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [teacherMode, setTeacherMode] = useState(false);
  const [selectedAccent, setSelectedAccent] = useState<YemeniAccentId>('ye-sanaani');
  const [contextBadge, setContextBadge] = useState<{ ar: string; en: string } | null>(null);
  const [contextFollowUps, setContextFollowUps] = useState<Array<{ labelAr: string; labelEn: string; promptAr: string; promptEn: string; subagent?: string }>>([]);
  const [contextActions, setContextActions] = useState<Array<{ id: string; kind: string; labelAr: string; labelEn: string; targetRoute?: string; promptAr?: string; promptEn?: string }>>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  // Register as the single primary AI widget on Trucker OS shell routes (eliminates duplicate widget)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as Window & { __TRUCKER_PRIMARY_AI_MOUNTED__?: boolean }).__TRUCKER_PRIMARY_AI_MOUNTED__ = true;
    document.documentElement.dataset.truckerPrimaryAi = '1';
    window.dispatchEvent(new CustomEvent('trucker:ai-presence', { detail: { mounted: true } }));
    try {
      const saved = window.localStorage.getItem(TRUCKER_ACCENT_KEY) as YemeniAccentId | null;
      if (saved && TRUCKER_ACCENT_OPTIONS.some((o) => o.id === saved)) setSelectedAccent(saved);
    } catch { /* ignore */ }
    return () => {
      (window as Window & { __TRUCKER_PRIMARY_AI_MOUNTED__?: boolean }).__TRUCKER_PRIMARY_AI_MOUNTED__ = false;
      delete document.documentElement.dataset.truckerPrimaryAi;
      window.dispatchEvent(new CustomEvent('trucker:ai-presence', { detail: { mounted: false } }));
    };
  }, []);

  // Fetch server-verified Context Envelope & re-ground chips on route/role change
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      route: pathname,
      lang: locale,
      accent: selectedAccent,
      currency,
    });
    fetch(`/api/ai/context?${params.toString()}`, { cache: 'no-store', credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.contextEnvelope) {
          setContextBadge({ ar: data.contextEnvelope.badgeAr, en: data.contextEnvelope.badgeEn });
        }
        if (Array.isArray(data.followUpChips)) setContextFollowUps(data.followUpChips.slice(0, 3));
        if (Array.isArray(data.actionChips)) setContextActions(data.actionChips.slice(0, 3));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [pathname, locale, selectedAccent, currency, user?.active_role, user?.role]);

  // Voice & TTS state
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceUnsupported, setVoiceUnsupported] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Load session conversation memory on mount
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatMessageItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed.slice(-20));
        }
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  // Persist conversation memory in sessionStorage
  useEffect(() => {
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(messages.slice(-20)));
    } catch {
      // Ignore storage quota error
    }
  }, [messages]);

  // Fetch role- and page-aware quick prompts & personas
  useEffect(() => {
    let active = true;
    const url = `/api/v2/ai/personas?pagePath=${encodeURIComponent(pathname)}`;
    fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.quick_prompts)) setQuickPrompts(data.quick_prompts);
        if (Array.isArray(data.personas)) setPersonas(data.personas);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname, user?.active_role, user?.role]);

  // Stop speech synthesis helper
  const stopSpeaking = useCallback(() => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
  }, []);

  // Speak text using 5-dialect Yemeni Neural TTS with ar-YE speechSynthesis fallback
  const speakText = useCallback(
    async (msgId: string, text: string, targetLocale: LocaleCode) => {
      if (typeof window === 'undefined' || !text.trim()) return;
      stopSpeaking();
      const accentCfg =
        TRUCKER_ACCENT_OPTIONS.find((o) => o.id === selectedAccent) || TRUCKER_ACCENT_OPTIONS[1];
      setSpeakingMsgId(msgId);
      try {
        const res = await fetch('/api/ai/concierge-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: text.replace(/[*_`#]+/g, ' ').slice(0, 950),
            voice: 'Kore',
            accent: selectedAccent,
            ...(selectedAccent !== 'msa' ? { locale: 'ar-YE' } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { audioDataUrl?: string };
        if (res.ok && data.audioDataUrl) {
          const audio = new Audio(data.audioDataUrl);
          activeAudioRef.current = audio;
          audio.onended = () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
          audio.onerror = () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
          await audio.play();
          return;
        }
      } catch {
        // fallback to browser speechSynthesis
      }

      if (!('speechSynthesis' in window)) {
        setSpeakingMsgId(null);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.replace(/[*_`#]+/g, ' '));
      utterance.lang = targetLocale === 'ar' ? accentCfg.locale : 'en-US';
      utterance.rate = targetLocale === 'ar' ? accentCfg.rate : 1.02;
      utterance.pitch = targetLocale === 'ar' ? accentCfg.pitch : 1.0;

      const voices = window.speechSynthesis.getVoices();
      const langPrefix = targetLocale === 'ar' ? 'ar' : 'en';
      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLocale === 'ar' ? 'ar-ye' : 'en-us')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLocale === 'ar' ? 'ar-sa' : 'en-us')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (preferredVoice) utterance.voice = preferredVoice;

      utterance.onstart = () => setSpeakingMsgId(msgId);
      utterance.onend = () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
      utterance.onerror = () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
      window.speechSynthesis.speak(utterance);
    },
    [selectedAccent, stopSpeaking]
  );

  // Teacher AI & Domain Subagent helper
  const sendTeacherQuery = useCallback(
    async (rawText: string, subagentOverride?: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || loading) return;
      const userMsg: ChatMessageItem = {
        id: `usr-${Date.now()}`,
        role: 'user',
        textEn: trimmed,
        textAr: trimmed,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputValue('');
      setLoading(true);
      try {
        const res = await fetch('/api/ai/concierge-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            message: trimmed,
            uiLang: locale,
            voiceAccent: selectedAccent,
            activeRoute: pathname,
            currency,
            teacherMode: true,
            subagent: subagentOverride || 'teacher_ai',
            history: messages.slice(-8).map((m) => ({ role: m.role, text: isAr ? m.textAr : m.textEn })),
          }),
        });
        const data = await res.json();
        if (data.contextEnvelope) {
          setContextBadge({ ar: data.contextEnvelope.badgeAr, en: data.contextEnvelope.badgeEn });
        }
        const assistantId = `ai-t-${Date.now()}`;
        const reply = String(data.reply || '');
        const serverGate: HubConfirmationGateData | undefined = data.confirmationGate?.required
          ? { ...data.confirmationGate, originalCommand: trimmed, status: 'pending' }
          : undefined;
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: 'assistant',
            textEn: reply,
            textAr: reply,
            timestamp: new Date().toISOString(),
            subagentLabelAr: data.subagentLabelAr || 'المعلم الذكي',
            subagentLabelEn: data.subagentLabelEn || 'Teacher AI',
            followUpChips: Array.isArray(data.followUpChips) ? data.followUpChips.slice(0, 3) : contextFollowUps,
            actionChips: Array.isArray(data.actionChips) ? data.actionChips.slice(0, 3) : contextActions,
            executionTrace: data.executionTrace,
            confirmationGate: serverGate,
          },
        ]);
        if (autoSpeak) void speakText(assistantId, reply, locale);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            textEn: 'Temporary connection issue reaching Teacher AI. Please try again.',
            textAr: 'حدث تعثر مؤقت في الاتصال بالمعلم الذكي. حاول مجدداً.',
            timestamp: new Date().toISOString(),
          },
        ]);
      } finally {
        setLoading(false);
      }
    },
    [autoSpeak, contextActions, contextFollowUps, currency, isAr, loading, locale, messages, pathname, selectedAccent, speakText]
  );

  // Send message to /api/v2/ai/assistant
  const sendMessage = useCallback(
    async (rawText: string, overrideAgent?: AiAgentId, voiceOrigin = false) => {
      const trimmed = rawText.trim();
      if (!trimmed || loading) return;

      const agentToUse = overrideAgent || selectedAgent;
      const userMsg: ChatMessageItem = {
        id: `usr-${Date.now()}`,
        role: 'user',
        textEn: trimmed,
        textAr: trimmed,
        timestamp: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, userMsg]);
      setInputValue('');
      setLoading(true);

      try {
        const historyPayload = messages.slice(-6).map((m) => ({
          role: m.role,
          text: isAr ? m.textAr : m.textEn,
        }));

        const res = await fetch('/api/v2/ai/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            locale,
            currency,
            preferredAgent: agentToUse,
            pagePath: pathname,
            tenantSlug: user?.tenant_slug,
            voiceMode: voiceOrigin || autoSpeak,
            history: historyPayload,
          }),
        });

        const data = (await res.json()) as AiAssistantTurnResponse & { detail?: string };
        if (!res.ok) {
          throw new Error(data.detail || 'Assistant request failed.');
        }

        const assistantId = `ai-${Date.now()}`;
        const hubGate = detectHubMutationGate(
          trimmed,
          user?.tenant_slug || 'Trucker OS',
          user?.role || 'Visitor'
        );
        const aiMsg: ChatMessageItem = {
          id: assistantId,
          role: 'assistant',
          textEn: data.replyEn,
          textAr: data.replyAr,
          timestamp: data.timestamp || new Date().toISOString(),
          turn: data,
          confirmationGate: hubGate,
        };

        setMessages((prev) => [...prev, aiMsg]);

        if (autoSpeak || voiceOrigin) {
          const speechBody = locale === 'ar' ? data.voiceSpeechAr : data.voiceSpeechEn;
          speakText(assistantId, speechBody, locale);
        }
      } catch (err) {
        const errText = err instanceof Error ? err.message : 'Unable to reach assistant.';
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            textEn: `I ran into a temporary connection hiccup (${errText}). Please try again or reach our 24/7 WhatsApp desk at +967 736 735 733.`,
            textAr: `حدث انقطاع مؤقت في الاتصال (${errText}). يُرجى المحاولة مجدداً أو التواصل مع فريق الواتساب على مدار الساعة +967 736 735 733.`,
            timestamp: new Date().toISOString(),
          },
        ]);
      } finally {
        setLoading(false);
      }
    },
    [autoSpeak, currency, isAr, loading, locale, messages, pathname, selectedAgent, speakText, user?.tenant_slug]
  );

  // Listen for global open-ai-assistant events (from Navbar, CommandQuickJump, or Portals)
  useEffect(() => {
    function handleOpenEvent(e: Event) {
      const custom = e as CustomEvent<OpenAiConciergeEventDetail>;
      const detail = custom.detail || {};
      setOpen(true);
      if (detail.agent) {
        setSelectedAgent(detail.agent);
      }
      if (detail.voiceMode) {
        setAutoSpeak(true);
      }
      if (detail.prompt) {
        setTimeout(() => {
          sendMessage(detail.prompt!, detail.agent, Boolean(detail.voiceMode));
        }, 120);
      } else {
        setTimeout(() => inputRef.current?.focus(), 140);
      }
    }
    window.addEventListener('trucker:open-ai-assistant', handleOpenEvent);
    return () => window.removeEventListener('trucker:open-ai-assistant', handleOpenEvent);
  }, [sendMessage]);

  // Escape key to close drawer
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Auto-scroll message feed
  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading, open]);

  // Cleanup recognition & TTS on unmount
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Toggle Web Speech API voice input
  const toggleVoiceInput = () => {
    if (typeof window === 'undefined') return;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    stopSpeaking();

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceUnsupported(true);
      return;
    }

    setVoiceUnsupported(false);
    setVoiceError(null);
    setInterimTranscript('');
    const recognition = new SpeechRec();
    recognition.lang = locale === 'ar' ? 'ar-SA' : 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;

    let finalTranscript = '';

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const txt = res[0]?.transcript || '';
        if (res.isFinal) {
          finalTranscript += txt;
        } else {
          interim += txt;
        }
      }
      setInterimTranscript(interim.trim());
      setInputValue((finalTranscript || interim).trim());
    };

    recognition.onerror = (event) => {
      setIsListening(false);
      setInterimTranscript('');
      const code = event?.error || 'unknown';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError(
          t(
            'Microphone permission was denied. Please allow microphone access in your browser settings.',
            'تم رفض إذن الميكروفون. يُرجى السماح للمتصفح بالوصول إلى الميكروفون.'
          )
        );
      } else if (code === 'no-speech') {
        setVoiceError(
          t(
            'No speech detected — tap the mic and speak clearly.',
            'لم يتم التقاط صوت — اضغط على الميكروفون وتحدث بوضوح.'
          )
        );
      } else if (code !== 'aborted') {
        setVoiceError(
          t(
            `Voice input interrupted (${code}). You can type or retry.`,
            `توقف الإدخال الصوتي (${code}). يمكنك الكتابة أو المحاولة مجدداً.`
          )
        );
      }
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimTranscript('');
      const spoken = finalTranscript.trim();
      if (spoken) {
        sendMessage(spoken, undefined, true);
      }
    };

    recognitionRef.current = recognition;
    setIsListening(true);
    try {
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  // Confirm & Execute proposed state-changing action (Human-in-the-loop)
  const executeProposedAction = async (msg: ChatMessageItem) => {
    const action = msg.turn?.proposedAction;
    if (!action) return;

    if (action.actionType === 'NAVIGATE_FILTER' && action.href) {
      setOpen(false);
      router.push(action.href);
      return;
    }

    if (!action.allowed) return;
    setExecutingId(msg.id);

    try {
      const res = await fetch('/api/v2/ai/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed: true,
          actionType: action.actionType,
          payload: action.payload,
          locale,
          currency,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || 'Action could not be executed.');
      }

      setMessages((prev) =>
        prev.map((item) =>
          item.id === msg.id
            ? {
                ...item,
                executedResult: {
                  ok: true,
                  referenceCode: data.referenceCode || data.bidId,
                  messageEn: data.messageEn || 'Action completed successfully.',
                  messageAr: data.messageAr || 'تم تنفيذ الإجراء بنجاح.',
                  whatsappUrl: data.whatsappUrl,
                },
              }
            : item
        )
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Execution failed.';
      setMessages((prev) =>
        prev.map((item) =>
          item.id === msg.id
            ? {
                ...item,
                executedResult: {
                  ok: false,
                  messageEn: detail,
                  messageAr: detail,
                },
              }
            : item
        )
      );
    } finally {
      setExecutingId(null);
    }
  };

  const handleCopyMessage = (msg: ChatMessageItem) => {
    const text = isAr ? msg.textAr : msg.textEn;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1800);
    }
  };

  const activePersonaSpec =
    personas.find((p) => p.id === selectedAgent) ||
    personas.find((p) => p.id === 'NOVA') ||
    null;

  return (
    <div data-trucker-primary-ai="1">
      {/* Floating Soft UI Launcher Button */}
      {!open && (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setTimeout(() => inputRef.current?.focus(), 140);
          }}
          aria-label={t('Open Trucker OS AI Assistant & Voice Support', 'فتح المساعد الذكي وخدمة العملاء الصوتية')}
          className="fixed bottom-5 end-5 z-[65] group flex items-center gap-2.5 rounded-2xl px-4 py-3 soft-nav-glass border border-amber-500/40 shadow-xl hover:border-amber-400/80 hover:scale-[1.02] transition-all duration-200 cursor-pointer"
        >
          <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 text-slate-950 shadow-md">
            <Sparkles className="w-4 h-4" />
            <span className="absolute -top-1 -end-1 flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500 border border-slate-950" />
            </span>
          </span>
          <div className="hidden sm:flex flex-col items-start text-start leading-tight">
            <span className="text-xs font-extrabold tracking-tight">
              {t('AI & Voice Concierge', 'المساعد الذكي والصوتي')}
            </span>
            <span className="text-[11px] theme-muted">
              {t('Nova · Atlas · 24/7 Care', 'نوفا · أطلس · دعم 24/7')}
            </span>
          </div>
          <Headphones className="w-4 h-4 text-amber-500 hidden sm:block opacity-80 group-hover:opacity-100" />
        </button>
      )}

      {/* Backdrop Scrim & Slide-Over Soft Glass Drawer */}
      {open && (
        <div
          className="fixed inset-0 z-[75] flex justify-end bg-slate-950/45 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label={t('Trucker OS AI Assistant & Bilingual Voice Customer Service', 'المساعد الذكي وخدمة العملاء الصوتية')}
        >
          <aside className="relative w-full max-w-[500px] h-full flex flex-col soft-drawer border-s border-[var(--border-subtle)] shadow-2xl overflow-hidden">
            {/* Drawer Header */}
            <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500/25 to-emerald-500/20 border border-amber-500/35 flex items-center justify-center shrink-0">
                  <Bot className="w-5 h-5 text-amber-500" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-extrabold truncate">
                      {t('Trucker OS AI Concierge', 'المساعد الذكي — تراكر أُو إس')}
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-400">
                      24/7
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-400 font-semibold truncate">
                    {contextBadge
                      ? t(contextBadge.en, contextBadge.ar)
                      : activePersonaSpec
                      ? t(activePersonaSpec.titleEn, activePersonaSpec.titleAr)
                      : t('Search · Multi-Currency Analysis · Voice Care', 'بحث حي · تحليل متعدد العملات · صوت عربي/إنجليزي')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <select
                  value={selectedAccent}
                  onChange={(e) => {
                    const next = e.target.value as YemeniAccentId;
                    setSelectedAccent(next);
                    try { window.localStorage.setItem(TRUCKER_ACCENT_KEY, next); } catch { /* ignore */ }
                  }}
                  aria-label={t('Voice dialect', 'اللهجة الصوتية')}
                  className="max-w-[96px] truncate px-1.5 py-1.5 rounded-xl theme-input text-[10px] font-bold"
                >
                  {TRUCKER_ACCENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{isAr ? opt.ar : opt.en}</option>
                  ))}
                </select>
                {/* Auto-Speak Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    if (speakingMsgId) stopSpeaking();
                    setAutoSpeak((prev) => !prev);
                  }}
                  title={t('Toggle Auto-Speak Voice Replies', 'تفعيل أو إيقاف القراءة الصوتية التلقائية')}
                  className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
                    autoSpeak
                      ? 'bg-amber-500/18 border-amber-500/45 text-amber-400'
                      : 'theme-input theme-muted hover:text-[var(--text-primary)]'
                  }`}
                >
                  {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>

                {/* Stop Active Speaking */}
                {speakingMsgId && (
                  <button
                    type="button"
                    onClick={stopSpeaking}
                    title={t('Stop Speaking', 'إيقاف الصوت')}
                    className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                )}

                {/* Reset Session */}
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      stopSpeaking();
                      setMessages([]);
                    }}
                    title={t('Clear conversation', 'بدء محادثة جديدة')}
                    className="p-2 rounded-xl theme-input theme-muted hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}

                {/* Close Drawer */}
                <button
                  type="button"
                  onClick={() => {
                    stopSpeaking();
                    setOpen(false);
                  }}
                  aria-label={t('Close AI Assistant', 'إغلاق المساعد')}
                  className="p-2 rounded-xl theme-input theme-muted hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Agent Persona Selector Row + Teacher AI Pill */}
            <div className="px-4 py-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto soft-scroll shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !teacherMode;
                  setTeacherMode(next);
                  if (next) {
                    void sendTeacherQuery(
                      isAr
                        ? 'علّمني خطوة بخطوة تشغيل الشحن والممرات والجمارك وتوثيق ePOD على Trucker OS.'
                        : 'Teach me step by step how to run freight, customs corridors, and ePOD settlements on Trucker OS.',
                      'teacher_ai'
                    );
                  }
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  teacherMode
                    ? 'bg-amber-500 text-slate-950 border border-amber-400'
                    : 'bg-amber-500/12 text-amber-400 border border-amber-500/35 hover:bg-amber-500/20'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>{t('Teacher AI', 'المعلم الذكي')}</span>
              </button>
              {AGENT_TABS.map((tab) => {
                const active = selectedAgent === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSelectedAgent(tab.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                      active
                        ? 'bg-amber-500/18 text-amber-400 border border-amber-500/45'
                        : 'theme-muted hover:text-[var(--text-primary)] border border-transparent hover:border-[var(--border-subtle)]'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${tab.dot}`} />
                    <span>{t(tab.en, tab.ar)}</span>
                  </button>
                );
              })}
            </div>

            {/* Speaking Status Bar (when TTS active) */}
            {speakingMsgId && (
              <div className="px-4 py-1.5 bg-amber-500/12 border-b border-amber-500/25 flex items-center justify-between text-xs text-amber-400 shrink-0">
                <span className="inline-flex items-center gap-2 font-semibold">
                  <Volume2 className="w-3.5 h-3.5 animate-pulse" />
                  {t(
                    `Speaking in ${locale === 'ar' ? 'Arabic' : 'English'}...`,
                    'جارٍ القراءة الصوتية بالعربية...'
                  )}
                </span>
                <button
                  type="button"
                  onClick={stopSpeaking}
                  className="text-[11px] font-bold underline cursor-pointer"
                >
                  {t('Stop', 'إيقاف')}
                </button>
              </div>
            )}

            {/* Main Conversation Feed */}
            <div className="flex-1 overflow-y-auto soft-scroll px-4 py-4 space-y-4">
              {/* Welcome State + Role-Aware Quick Prompts */}
              {messages.length === 0 && (
                <div className="space-y-4">
                  <div className="theme-card rounded-2xl p-4 space-y-2.5 border border-amber-500/25">
                    <div className="flex items-center gap-2 text-amber-400 text-xs font-extrabold">
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {t('Humanized Yemen & GCC Freight Assistant', 'مساعد شحن اليمن والخليج الذكي')}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed">
                      {t(
                        'Hello! I can search global Air, Sea & Land ports and Yemen/GCC corridors, estimate rates across 16 currencies (USD, SAR, YER Aden & Sana’a), track shipments, run Atlas hands-free driver check-calls, audit eBOL/ePOD seals, or connect you to 24/7 human support.',
                        'أهلاً بك! يمكنني البحث في الموانئ والمطارات والمنافذ العالمية وممرات اليمن والخليج، وتقدير الأسعار بـ 16 عملة (الدولار، الريال السعودي، ريال عدن، ريال صنعاء، الدرهم الإماراتي، القطري، الكويتي، العماني، اليورو، الإسترليني وغيرها)، وتتبع الشحنات، وإجراء متابعة أطلس الصوتية للسائقين، وتدقيق بوالص eBOL/ePOD، أو ربطك فوراً بفريق الدعم البشري 24/7.'
                      )}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] theme-muted">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/12 text-emerald-400 px-2 py-1 font-semibold">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {t('Confirm before every action', 'معاينة وتأكيد قبل كل إجراء')}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-sky-500/12 text-sky-400 px-2 py-1 font-semibold">
                        <Mic className="w-3.5 h-3.5" />
                        {t('Arabic & English Voice', 'صوت عربي وإنجليزي')}
                      </span>
                    </div>
                  </div>

                  {/* Quick Prompt Chips */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider theme-muted">
                      {t('Suggested for this page', 'اقتراحات سريعة لهذه الصفحة')}
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {quickPrompts.map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() =>
                            sendMessage(isAr ? chip.promptAr : chip.promptEn, chip.agent)
                          }
                          className="text-start theme-card rounded-xl px-3.5 py-2.5 hover:border-amber-500/50 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="text-xs font-semibold">
                            {t(chip.labelEn, chip.labelAr)}
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Message History */}
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const turn = msg.turn;
                const thinkingOpen = Boolean(expandedThinking[msg.id]);

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {/* Message Bubble */}
                    <div
                      className={`max-w-[94%] rounded-2xl px-3.5 py-3 text-sm leading-relaxed ${
                        isUser
                          ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                          : 'theme-card border border-[var(--border-subtle)]'
                      }`}
                    >
                      {!isUser && turn && (
                        <div className="flex items-center justify-between gap-2 mb-1.5 pb-1.5 border-b border-[var(--border-subtle)]">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: turn.agent.badgeColor }}
                            />
                            <span className="text-[11px] font-extrabold">
                              {t(turn.agent.nameEn, turn.agent.nameAr)}
                            </span>
                            <span className="text-[10px] theme-muted">
                              · {t(turn.agent.titleEn, turn.agent.titleAr)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (speakingMsgId === msg.id) {
                                  stopSpeaking();
                                } else {
                                  speakText(
                                    msg.id,
                                    isAr ? turn.voiceSpeechAr : turn.voiceSpeechEn,
                                    locale
                                  );
                                }
                              }}
                              title={t('Listen to reply', 'استماع للرد')}
                              className="p-1 rounded-lg theme-muted hover:text-amber-400 cursor-pointer"
                            >
                              {speakingMsgId === msg.id ? (
                                <Square className="w-3.5 h-3.5 text-rose-400 fill-current" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(msg)}
                              title={t('Copy summary', 'نسخ الملخص')}
                              className="p-1 rounded-lg theme-muted hover:text-amber-400 cursor-pointer"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}

                      <div dir="auto" style={{ unicodeBidi: 'plaintext' }}>
                        {renderTruckerMarkdown(isAr ? msg.textAr : msg.textEn)}
                      </div>

                      {/* Interactive Confirmation Gate (Confirm / Edit / Cancel) */}
                      {!isUser && msg.confirmationGate?.required && (
                        <div
                          data-testid="trucker-hub-confirmation-gate-card"
                          className="mt-2.5 p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/40 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span>{t(msg.confirmationGate.titleEn, msg.confirmationGate.titleAr)}</span>
                            </span>
                            {msg.confirmationGate.status === 'confirmed' && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9.5px] font-bold">
                                <CheckCircle2 className="w-3 h-3" />
                                {t('Confirmed', 'تم التأكيد')}
                              </span>
                            )}
                            {msg.confirmationGate.status === 'cancelled' && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-500/20 theme-muted text-[9.5px] font-bold">
                                {t('Cancelled', 'ملغى')}
                              </span>
                            )}
                          </div>
                          <p className="text-[10.5px] leading-relaxed opacity-90">
                            {t(msg.confirmationGate.summaryEn, msg.confirmationGate.summaryAr)}
                          </p>
                          {msg.confirmationGate.fields?.length > 0 && (
                            <div className="grid grid-cols-1 gap-1 text-[10px] bg-black/20 rounded-lg p-1.5 border border-amber-500/25">
                              {msg.confirmationGate.fields.map((f, idx) => (
                                <div key={idx} className="flex items-center justify-between gap-2">
                                  <span className="theme-muted">{t(f.labelEn, f.labelAr)}:</span>
                                  <span className="font-mono font-semibold truncate">{f.value}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {(!msg.confirmationGate.status || msg.confirmationGate.status === 'pending') && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const target = msg.confirmationGate?.targetRoute;
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id && m.confirmationGate
                                        ? { ...m, confirmationGate: { ...m.confirmationGate, status: 'confirmed' } }
                                        : m
                                    )
                                  );
                                  if (target && target.startsWith('/')) router.push(target);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{t('Confirm', 'تأكيد ومتابعة')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const orig = msg.confirmationGate?.originalCommand || '';
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id && m.confirmationGate
                                        ? { ...m, confirmationGate: { ...m.confirmationGate, status: 'cancelled' } }
                                        : m
                                    )
                                  );
                                  if (orig) setInputValue(orig);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 border border-[var(--border-subtle)] hover:bg-white/15 text-[10px] font-bold cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>{t('Edit', 'تعديل')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id && m.confirmationGate
                                        ? { ...m, confirmationGate: { ...m.confirmationGate, status: 'cancelled' } }
                                        : m
                                    )
                                  );
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 hover:bg-rose-500/25 text-[10px] font-bold cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                                <span>{t('Cancel', 'إلغاء')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Structured Collapsible Reasoning / Execution Trace (Teacher AI & Unified Context) */}
                      {!isUser && msg.executionTrace && (
                        <div className="mt-2 pt-1.5 border-t border-[var(--border-subtle)]">
                          <button
                            type="button"
                            onClick={() => setExpandedThinking((p) => ({ ...p, [msg.id]: !p[msg.id] }))}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400 hover:underline cursor-pointer"
                          >
                            {thinkingOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            <Cpu className="w-3 h-3" />
                            <span>{t('Reasoning / Execution Trace', 'تتبع الاستدلال والتنفيذ')}</span>
                          </button>
                          {thinkingOpen && (
                            <div className="mt-1.5 p-2 rounded-lg bg-black/20 border border-[var(--border-subtle)] text-[10px] font-mono space-y-0.5 theme-muted">
                              <div>Intent: {msg.executionTrace.intent}</div>
                              <div>Subagent: {t(msg.executionTrace.subagentLabelEn, msg.executionTrace.subagentLabelAr)}</div>
                              <div>Target: {msg.executionTrace.targetRouteOrModal}</div>
                              <div>Safety: {msg.executionTrace.safetyTier}</div>
                              <div>Identity: {msg.executionTrace.identityScope}</div>
                              <div>Workspace: {msg.executionTrace.workspaceScope}</div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Atlas Quiet/Rest Window Notice */}
                      {!isUser && turn?.quietWindowNotice && (
                        <div
                          className={`mt-2.5 rounded-xl px-3 py-2 text-[11px] font-medium border ${
                            turn.quietWindowNotice.isQuietWindow
                              ? 'bg-amber-500/12 border-amber-500/35 text-amber-300'
                              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                          }`}
                        >
                          {t(turn.quietWindowNotice.noteEn, turn.quietWindowNotice.noteAr)}
                        </div>
                      )}
                    </div>

                    {/* Collapsible Thinking & Reasoning Steps */}
                    {!isUser && turn && turn.reasoningSteps.length > 0 && (
                      <div className="w-full max-w-[94%] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedThinking((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-bold theme-muted hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            {t(
                              `Thinking & Reasoning Steps (${turn.reasoningSteps.length})`,
                              `خطوات التحليل والاستنتاج (${turn.reasoningSteps.length})`
                            )}
                          </span>
                          {thinkingOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {thinkingOpen && (
                          <div className="px-3 pb-3 pt-1 space-y-2 border-t border-[var(--border-subtle)]">
                            {turn.reasoningSteps.map((step) => (
                              <div key={step.id} className="text-[11px] space-y-0.5">
                                <div className="flex items-center gap-1.5 font-bold">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      step.status === 'warn'
                                        ? 'bg-amber-400'
                                        : step.status === 'guardrail'
                                        ? 'bg-violet-400'
                                        : 'bg-emerald-400'
                                    }`}
                                  />
                                  <span>{t(step.titleEn, step.titleAr)}</span>
                                </div>
                                <p className="theme-muted ps-3 leading-relaxed">
                                  {t(step.detailEn, step.detailAr)}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Multi-Currency Rate Analysis Card */}
                    {!isUser && turn?.rateAnalysis && (
                      <div className="w-full max-w-[94%] theme-card rounded-2xl p-3.5 space-y-2.5 border border-amber-500/30">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold">
                            {t(
                              `${turn.rateAnalysis.originEn} → ${turn.rateAnalysis.destinationEn}`,
                              `${turn.rateAnalysis.originAr} ← ${turn.rateAnalysis.destinationAr}`
                            )}
                          </span>
                          <span className="text-[11px] font-mono theme-muted">
                            {turn.rateAnalysis.distanceKm} km · ~{turn.rateAnalysis.estimatedTransitHours}h
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          {Array.from(new Set([...CORE_YEMEN_GCC_CURRENCY_CODES, currency])).map((code) => {
                            const active = code === currency;
                            const entry = turn.rateAnalysis!.currencies[code];
                            if (!entry) return null;
                            return (
                              <div
                                key={code}
                                className={`rounded-xl px-2.5 py-2 border ${
                                  active
                                    ? 'bg-amber-500/14 border-amber-500/45'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45'
                                }`}
                              >
                                <div className="text-[10px] theme-muted font-bold">
                                  {isAr ? CURRENCY_SPECS[code].nameAr : CURRENCY_SPECS[code].code.replace('_', ' ')}
                                </div>
                                <div className="text-xs font-extrabold font-mono tabular-nums mt-0.5">
                                  {isAr ? entry.formattedAr : entry.formattedEn}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {turn.rateAnalysis.riskFlagsEn.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {(isAr ? turn.rateAnalysis.riskFlagsAr : turn.rateAnalysis.riskFlagsEn).map(
                              (flag, idx) => (
                                <p key={idx} className="text-[11px] theme-muted flex items-start gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                                  <span>{flag}</span>
                                </p>
                              )
                            )}
                          </div>
                        )}

                        {turn.rateAnalysis.internalMarginPreview && (
                          <div className="rounded-xl bg-violet-500/12 border border-violet-500/35 px-3 py-2 text-[11px] space-y-0.5">
                            <div className="font-extrabold text-violet-300">
                              {t(
                                `Confidential Broker Ceiling: ${turn.rateAnalysis.internalMarginPreview.maxCarrierBuyFormattedEn} (Target ${turn.rateAnalysis.internalMarginPreview.targetMarginPct}%)`,
                                `سقف شراء الناقل (سري للوسيط): ${turn.rateAnalysis.internalMarginPreview.maxCarrierBuyFormattedAr} (هدف ${turn.rateAnalysis.internalMarginPreview.targetMarginPct}%)`
                              )}
                            </div>
                            <p className="text-violet-300/80">
                              {t(
                                turn.rateAnalysis.internalMarginPreview.confidentialNoticeEn,
                                turn.rateAnalysis.internalMarginPreview.confidentialNoticeAr
                              )}
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Search Matches List */}
                    {!isUser && turn && turn.searchMatches.length > 0 && (
                      <div className="w-full max-w-[94%] space-y-1.5">
                        {turn.searchMatches.map((m) => (
                          <Link
                            key={m.id}
                            href={m.href}
                            onClick={() => setOpen(false)}
                            className="theme-card rounded-xl px-3 py-2 flex items-center justify-between gap-2 hover:border-amber-500/50 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold truncate">
                                {t(m.titleEn, m.titleAr)}
                              </div>
                              <div className="text-[11px] theme-muted truncate">
                                {t(m.subtitleEn, m.subtitleAr)}
                              </div>
                            </div>
                            <ArrowUpRight className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          </Link>
                        ))}
                      </div>
                    )}

                    {/* Confirm & Execute Action Preview Card (Human-in-the-Loop Guardrail) */}
                    {!isUser && turn?.proposedAction && (
                      <div className="w-full max-w-[94%] rounded-2xl border border-amber-500/40 bg-amber-500/8 p-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-amber-400">
                              {t(turn.proposedAction.titleEn, turn.proposedAction.titleAr)}
                            </div>
                            <p className="text-[11px] leading-relaxed">
                              {t(turn.proposedAction.summaryEn, turn.proposedAction.summaryAr)}
                            </p>
                          </div>
                          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        </div>

                        <p className="text-[10px] theme-muted">
                          {t(turn.proposedAction.guardrailNoteEn, turn.proposedAction.guardrailNoteAr)}
                        </p>

                        {!turn.proposedAction.allowed && (
                          <p className="text-[11px] text-rose-400 font-semibold">
                            {t(
                              turn.proposedAction.blockedReasonEn || 'Permission required.',
                              turn.proposedAction.blockedReasonAr || 'يلزم صلاحية مناسبة.'
                            )}
                          </p>
                        )}

                        {msg.executedResult ? (
                          <div
                            className={`rounded-xl px-3 py-2 text-xs font-semibold flex flex-col gap-1.5 ${
                              msg.executedResult.ok
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                : 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>
                                {t(msg.executedResult.messageEn, msg.executedResult.messageAr)}
                              </span>
                            </div>
                            {msg.executedResult.whatsappUrl && (
                              <a
                                href={msg.executedResult.whatsappUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 underline text-emerald-300 text-[11px]"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                {t('Continue on 24/7 WhatsApp Dispatch', 'المتابعة عبر واتساب العمليات 24/7')}
                              </a>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!turn.proposedAction.allowed || executingId === msg.id}
                              onClick={() => executeProposedAction(msg)}
                              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              {executingId === msg.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {turn.proposedAction.requiresConfirmation
                                  ? t('Confirm & Execute', 'تأكيد وتنفيذ')
                                  : t('Open Filtered View', 'فتح العرض المفلتر')}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Unified Teacher / Context Action & Follow-Up Chips */}
                    {!isUser && !loading && msg.id === messages[messages.length - 1]?.id && (
                      <div className="w-full max-w-[94%] space-y-1.5 pt-1">
                        {((msg.actionChips && msg.actionChips.length > 0) ? msg.actionChips : contextActions).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {((msg.actionChips && msg.actionChips.length > 0) ? msg.actionChips : contextActions)
                              .slice(0, 3)
                              .map((ac) => (
                                <button
                                  key={ac.id}
                                  type="button"
                                  onClick={() => {
                                    if (ac.kind === 'open_screen' && ac.targetRoute) {
                                      setOpen(false);
                                      router.push(ac.targetRoute);
                                      return;
                                    }
                                    void sendTeacherQuery(
                                      isAr ? ac.promptAr || ac.labelAr : ac.promptEn || ac.labelEn,
                                      ac.kind === 'next_step' ? 'teacher_ai' : undefined
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-[10px] font-extrabold hover:bg-amber-400 cursor-pointer"
                                >
                                  <Compass className="w-3 h-3" />
                                  <span>{t(ac.labelEn, ac.labelAr)}</span>
                                </button>
                              ))}
                          </div>
                        )}
                        {((msg.followUpChips && msg.followUpChips.length > 0) ? msg.followUpChips : contextFollowUps).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {((msg.followUpChips && msg.followUpChips.length > 0) ? msg.followUpChips : contextFollowUps)
                              .slice(0, 3)
                              .map((ch, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    void sendTeacherQuery(
                                      isAr ? ch.promptAr : ch.promptEn,
                                      ch.subagent || 'teacher_ai'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-amber-500/35 bg-amber-500/10 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                                >
                                  <Sparkles className="w-2.5 h-2.5" />
                                  <span>{t(ch.labelEn, ch.labelAr)}</span>
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Interactive Quick-Action Chips */}
                    {!isUser && turn?.quickActions && turn.quickActions.length > 0 && (
                      <div className="w-full max-w-[94%] flex flex-wrap gap-1.5 pt-1">
                        {turn.quickActions.map((qa) => {
                          if (qa.href) {
                            if (qa.external || /^https?:\/\//i.test(qa.href)) {
                              return (
                                <a
                                  key={qa.id}
                                  href={qa.href}
                                  onClick={() => setOpen(false)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-bold text-amber-600 dark:text-amber-300 transition-colors"
                                >
                                  <span>{t(qa.labelEn, qa.labelAr)}</span>
                                  <ArrowUpRight className="w-3 h-3 shrink-0" />
                                </a>
                              );
                            }
                            return (
                              <Link
                                key={qa.id}
                                href={qa.href}
                                onClick={() => setOpen(false)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-bold text-amber-600 dark:text-amber-300 transition-colors"
                              >
                                <span>{t(qa.labelEn, qa.labelAr)}</span>
                                <ArrowUpRight className="w-3 h-3 shrink-0" />
                              </Link>
                            );
                          }
                          return (
                            <button
                              key={qa.id}
                              type="button"
                              onClick={() =>
                                sendMessage(
                                  locale === 'ar'
                                    ? qa.promptAr || qa.labelAr
                                    : qa.promptEn || qa.labelEn,
                                  qa.agent
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] theme-surface hover:border-amber-500/60 text-[11px] font-bold cursor-pointer transition-colors"
                            >
                              <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                              <span>{t(qa.labelEn, qa.labelAr)}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Human Dispatch / 24/7 Customer Support Escalation Card */}
                    {!isUser && turn?.escalation && (
                      <div className="w-full max-w-[94%] rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs font-extrabold text-emerald-400">
                          <span>{t('24/7 Human Dispatch & Customer Care', 'الدعم البشري وغرفة العمليات 24/7')}</span>
                          <span className="text-[10px] font-mono">{turn.escalation.priority}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <a
                            href={turn.escalation.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>{t('WhatsApp 24/7 Desk', 'واتساب مباشر 24/7')}</span>
                          </a>
                          <a
                            href={`mailto:${turn.escalation.supportEmail}?subject=${encodeURIComponent(
                              `Trucker OS Support (${turn.escalation.operationRef || 'General'})`
                            )}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl theme-input text-xs font-bold hover:border-amber-500/50 transition-colors"
                          >
                            <Mail className="w-3.5 h-3.5 text-amber-500" />
                            <span>{turn.escalation.supportEmail}</span>
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {loading && (
                <div className="flex items-center gap-2 text-xs theme-muted px-2">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                  <span>
                    {t(
                      'Searching Yemen & GCC corridors and checking guardrails...',
                      'جارٍ البحث في ممرات اليمن والخليج وفحص الضوابط...'
                    )}
                  </span>
                </div>
              )}

              <div ref={scrollEndRef} />
            </div>

            {/* Composer & Bilingual Voice Input Bar */}
            <div className="p-3.5 border-t border-[var(--border-subtle)] space-y-2 shrink-0">
              {voiceUnsupported && (
                <p className="text-[11px] text-amber-400 px-1">
                  {t(
                    'Browser voice recognition is unavailable here—please type in Arabic or English and use the speaker icon to listen.',
                    'التعرف الصوتي غير مدعوم في هذا المتصفح — يمكنك الكتابة بالعربية أو الإنجليزية والاستماع للردود بالصوت.'
                  )}
                </p>
              )}

              {voiceError && (
                <p className="text-[11px] text-rose-400 px-1 flex items-center justify-between gap-2">
                  <span>{voiceError}</span>
                  <button
                    type="button"
                    onClick={() => setVoiceError(null)}
                    className="underline text-[10px] cursor-pointer shrink-0"
                  >
                    {t('Dismiss', 'إغلاق')}
                  </button>
                </p>
              )}

              {isListening && (
                <div className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400 text-xs font-bold flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 truncate">
                    <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping shrink-0" />
                    <span className="truncate">
                      {interimTranscript
                        ? interimTranscript
                        : t(
                            `Listening (${locale === 'ar' ? 'Arabic' : 'English'}) — speak naturally...`,
                            'أستمع إليك الآن بالعربية — تفضل بالحديث...'
                          )}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={toggleVoiceInput}
                    className="underline text-[11px] cursor-pointer shrink-0"
                  >
                    {t('Done', 'إنهاء')}
                  </button>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (teacherMode) {
                    void sendTeacherQuery(inputValue, 'teacher_ai');
                  } else {
                    sendMessage(inputValue);
                  }
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  aria-label={t('Speak in Arabic or English', 'التحدث بالصوت بالعربية أو الإنجليزية')}
                  className={`p-2.5 rounded-xl border transition-all shrink-0 cursor-pointer ${
                    isListening
                      ? 'bg-rose-500 text-white border-rose-400 animate-pulse'
                      : 'theme-input hover:border-amber-500/60 text-amber-500'
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                <input
                  ref={inputRef}
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  placeholder={t(
                    'Ask to estimate a route, track TRK-..., or get 24/7 support...',
                    'اسأل لتقدير مسار، تتبع شحنة TRK، أو التحدث مع خدمة العملاء...'
                  )}
                  className="flex-1 theme-input rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/60"
                />

                <button
                  type="submit"
                  disabled={loading || !inputValue.trim()}
                  aria-label={t('Send message', 'إرسال')}
                  className="p-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 transition-colors shrink-0 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
