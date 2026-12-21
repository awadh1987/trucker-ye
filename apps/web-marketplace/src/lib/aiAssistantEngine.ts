/**
 * Trucker OS (trucker-ye.online) — Humanized AI Assistant, Searcher, 4-Currency Analyzer,
 * Thinking/Reasoning Trace & Permission-Checked Executor Engine.
 *
 * Grounded in:
 * - `apps/api_python/ai_agents_service.py` (Atlas, Nova, Mercury, Sentinel personas & guardrails)
 * - `@trucker-os/shared-contracts` (110 Yemen & GCC hubs, 22 commercial truck types, integer USD-cent
 *   4-currency math, US GAAP double-entry invariants, domain/subdomain hierarchy)
 * - Live platform store (`getStore()`, `getAdminStore()`)
 *
 * Security & Privacy:
 * - Server-side only; `process.env.GEMINI_API_KEY` is never exposed to browsers.
 * - Strict RBAC confidentiality: Mercury internal margin floors/ceilings and carrier buy payouts
 *   are NEVER disclosed to shippers, guests, or unauthorized callers.
 * - All state-changing actions require explicit human confirmation (`POST /api/v2/ai/execute` with `confirmed: true`).
 */

import {
  CURRENCY_CODES,
  MASTER_EQUIPMENT_CATALOG,
  MASTER_GEO_HUBS,
  buildWhatsAppDeepLink,
  estimateCorridorFreight,
  findEquipmentSpec,
  formatCurrencyFromUsdCents,
  searchGeoHubs,
  type CurrencyCode,
  type LocaleCode,
  type LogisticsHub,
  type TruckType,
} from '@trucker-os/shared-contracts';
import { getStore, type StoredUser } from './mockStore';
import { getAdminStore } from './adminStore';
import { findShipmentByAnyIdentifier } from './operationsEngine';

export type AiAgentId = 'AUTO' | 'ATLAS' | 'NOVA' | 'MERCURY' | 'SENTINEL';
export type ResolvedAiAgentId = Exclude<AiAgentId, 'AUTO'>;

export interface AiAgentPersonaSpec {
  id: ResolvedAiAgentId;
  nameEn: string;
  nameAr: string;
  titleEn: string;
  titleAr: string;
  toneEn: string;
  toneAr: string;
  badgeColor: string;
  capabilitiesEn: string[];
  capabilitiesAr: string[];
  safetyPolicyEn: string;
  safetyPolicyAr: string;
}

export interface AiReasoningStep {
  id: string;
  phase: 'SEARCH' | 'ANALYSIS' | 'GUARDRAIL' | 'EXECUTION';
  status: 'done' | 'warn' | 'guardrail';
  titleEn: string;
  titleAr: string;
  detailEn: string;
  detailAr: string;
}

export interface AiSearchMatch {
  id: string;
  kind: 'SHIPMENT' | 'TRUCK' | 'HUB' | 'TENANT' | 'TRACKING' | 'PORTAL' | 'FAQ';
  titleEn: string;
  titleAr: string;
  subtitleEn: string;
  subtitleAr: string;
  href: string;
  badgeEn?: string;
  badgeAr?: string;
}

export interface AiRateAnalysisCard {
  originCode: string;
  originEn: string;
  originAr: string;
  destinationCode: string;
  destinationEn: string;
  destinationAr: string;
  equipmentCode: TruckType;
  equipmentEn: string;
  equipmentAr: string;
  weightTons: number;
  distanceKm: number;
  estimatedTransitHours: number;
  isCrossBorder: boolean;
  bordersEn: string[];
  bordersAr: string[];
  estimatedTotalCents: number;
  currencies: Record<CurrencyCode, { formattedEn: string; formattedAr: string }>;
  riskFlagsEn: string[];
  riskFlagsAr: string[];
  availableMatchingTrucks: number;
  /** Only populated for authorized broker/ops/super-admin roles — NEVER for shippers or guests */
  internalMarginPreview?: {
    targetMarginPct: number;
    maxCarrierBuyCents: number;
    maxCarrierBuyFormattedEn: string;
    maxCarrierBuyFormattedAr: string;
    projectedMarginCents: number;
    confidentialNoticeEn: string;
    confidentialNoticeAr: string;
  };
}

export type AiExecutableActionType =
  | 'NAVIGATE_FILTER'
  | 'CREATE_SUPPORT_TICKET'
  | 'TRIGGER_ATLAS_CHECK_CALL'
  | 'SUBMIT_DRAFT_BID'
  | 'ESCALATE_HUMAN_DISPATCH';

export interface AiProposedAction {
  actionId: string;
  actionType: AiExecutableActionType;
  requiresConfirmation: boolean;
  allowed: boolean;
  blockedReasonEn?: string;
  blockedReasonAr?: string;
  titleEn: string;
  titleAr: string;
  summaryEn: string;
  summaryAr: string;
  guardrailNoteEn: string;
  guardrailNoteAr: string;
  href?: string;
  payload: Record<string, unknown>;
}

export interface AiEscalationCard {
  reasonEn: string;
  reasonAr: string;
  priority: 'HIGH' | 'CRITICAL';
  whatsappUrl: string;
  supportEmail: string;
  supportPhone: string;
  operationRef?: string;
}

export interface AiQuickPromptChip {
  id: string;
  agent: AiAgentId;
  labelEn: string;
  labelAr: string;
  promptEn: string;
  promptAr: string;
}

export interface AiQuickActionChip {
  id: string;
  labelEn: string;
  labelAr: string;
  href?: string;
  external?: boolean;
  promptEn?: string;
  promptAr?: string;
  agent?: AiAgentId;
}

export interface AiConversationTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiAssistantRequest {
  message: string;
  locale: LocaleCode;
  currency: CurrencyCode;
  preferredAgent?: AiAgentId;
  pagePath?: string;
  tenantSlug?: string;
  voiceMode?: boolean;
  history?: AiConversationTurnInput[];
  user: StoredUser | null;
}

export interface AiAssistantTurnResponse {
  agent: AiAgentPersonaSpec;
  replyEn: string;
  replyAr: string;
  voiceSpeechEn: string;
  voiceSpeechAr: string;
  reasoningSteps: AiReasoningStep[];
  searchMatches: AiSearchMatch[];
  quickActions?: AiQuickActionChip[];
  rateAnalysis?: AiRateAnalysisCard;
  proposedAction?: AiProposedAction;
  escalation?: AiEscalationCard;
  quietWindowNotice?: {
    isQuietWindow: boolean;
    localHourAst: number;
    noteEn: string;
    noteAr: string;
  };
  geminiEnhanced: boolean;
  timestamp: string;
}

export const AI_AGENT_PERSONAS: Record<ResolvedAiAgentId, AiAgentPersonaSpec> = {
  NOVA: {
    id: 'NOVA',
    nameEn: 'Nova',
    nameAr: 'نوفا',
    titleEn: '24/7 Bilingual Freight Concierge & Customer Service',
    titleAr: 'مساعدة الشحن وخدمة العملاء على مدار الساعة',
    toneEn: 'Warm, calm, clear, and practical across Yemen & GCC logistics.',
    toneAr: 'ودودة وهادئة وواضحة وعملية لخدمة شحن اليمن والخليج.',
    badgeColor: '#0ea5e9',
    capabilitiesEn: [
      'Instant multi-currency corridor estimates (16 Yemen, GCC & Global currencies)',
      'Live search across 110 Yemen & GCC hubs, shipments, trucks & /slug pages',
      '24/7 customer care, tracking help, onboarding & support tickets',
    ],
    capabilitiesAr: [
      'تقدير فوري لتكلفة الشحن متعدد العملات (16 عملة يمنية وخليجية وعالمية)',
      'بحث حي في 110 مركزاً باليمن والخليج والشحنات والشاحنات وصفحات الشركات',
      'خدمة عملاء 24/7، تتبع الشحنات، فتح تذاكر الدعم والتحويل للواتساب',
    ],
    safetyPolicyEn: 'Confirms all account/ticket mutations with you before execution.',
    safetyPolicyAr: 'تطلب تأكيدك الصريح قبل تنفيذ أي إجراء أو فتح تذكرة.',
  },
  ATLAS: {
    id: 'ATLAS',
    nameEn: 'Atlas',
    nameAr: 'أطلس',
    titleEn: 'Driver Companion & Hands-Free Voice Check-Call',
    titleAr: 'رفيق السائق والمتابعة الصوتية الآمنة على الطريق',
    toneEn: 'Respectful, reassuring, concise for hands-free cab listening.',
    toneAr: 'محترم ومطمئن ومختصر للاستماع الصوتي الآمن أثناء القيادة.',
    badgeColor: '#10b981',
    capabilitiesEn: [
      'Respects driver rest & quiet hours (22:00–05:00 AST)',
      'Hands-free safety first — never asks drivers to type while driving',
      'Geofence dwell tracking, border queue guidance & roadside breakdown escalation',
    ],
    capabilitiesAr: [
      'يحترم ساعات راحة ونوم السائقين (10 مساءً – 5 صباحاً)',
      'الأولوية للسلامة الصوتية دون طلب الكتابة أثناء القيادة',
      'متابعة السياج الجغرافي، إرشاد المنافذ، والتصعيد الفوري للأعطال والطوارئ',
    ],
    safetyPolicyEn: 'Never disturbs resting drivers for non-urgent updates; escalates breakdowns immediately.',
    safetyPolicyAr: 'لا يزعج السائقين وقت الراحة للتحديثات غير العاجلة ويصعّد الأعطال فوراً.',
  },
  MERCURY: {
    id: 'MERCURY',
    nameEn: 'Mercury',
    nameAr: 'ميركوري',
    titleEn: 'Spot-Rate Advisor & Confidential Broker Negotiator',
    titleAr: 'مستشار الأسعار الفورية والمفاوض التجاري السري',
    toneEn: 'Fair, commercially sharp, and strictly confidential on internal margins.',
    toneAr: 'عادل ودقيق تجارياً ومحافظ بصرامة على سرية الهوامش الداخلية.',
    badgeColor: '#f59e0b',
    capabilitiesEn: [
      'Multi-currency spot-rate benchmarking across 22 commercial truck classes',
      'Enforces >=10% brokerage margin guardrails for authorized broker/ops roles',
      'Drafts fair carrier counter-offers with confirm-before-send approval',
    ],
    capabilitiesAr: [
      'مقارنة أسعار السوق متعددة العملات عبر 22 نوع شاحنة تجارية',
      'تطبيق ضوابط هامش الوساطة (>=10%) للأدوار المصرح لها فقط',
      'صياغة عروض وعروض مضادة عادلة مع المعاينة والتأكيد قبل الإرسال',
    ],
    safetyPolicyEn: 'Strictly isolates broker margin floors and carrier payouts from shippers and guests.',
    safetyPolicyAr: 'يعزل بصرامة هوامش الوساطة ومدفوعات الناقلين عن الشاحنين والزوار.',
  },
  SENTINEL: {
    id: 'SENTINEL',
    nameEn: 'Sentinel',
    nameAr: 'سنتينل',
    titleEn: 'Cargo Seal, eBOL/ePOD & OS&D Compliance Auditor',
    titleAr: 'مدقق أختام الشحن وبوالص eBOL/ePOD وحالات التلف',
    toneEn: 'Objective, thorough, and fair to both shippers and carriers.',
    toneAr: 'موضوعي ودقيق وعادل لكل من الشاحنين والناقلين.',
    badgeColor: '#8b5cf6',
    capabilitiesEn: [
      'Verifies eBOL/ePOD signatures, seal numbers, and detention/lumper receipts',
      'Checks US GAAP escrow readiness before settlement release',
      'Flags seal mismatches, shortages, or damage for human compliance review',
    ],
    capabilitiesAr: [
      'التحقق من تواقيع eBOL/ePOD وأرقام الأختام وإيصالات التحميل والتفريغ',
      'فحص جاهزية الضمان المالي المتوازن قبل تحرير التسوية',
      'تصعيد أي اختلاف في الأختام أو النقص أو التلف للمراجعة البشرية فوراً',
    ],
    safetyPolicyEn: 'Auto-flags any seal discrepancy or damage claim to human dispute reviewers.',
    safetyPolicyAr: 'يُحيل تلقائياً أي اختلاف في الختم أو مطالبة تلف لمراجعي النزاعات.',
  },
};

const SUPPORT_EMAIL = 'support@trucker-ye.online';
const SUPPORT_PHONE = process.env.SUPPORT_PHONE?.trim() || '+967736735733';

/**
 * Server-side Gemini API key lookup.
 * Accepts opaque keys natively (including `AQ.` auth keys as well as standard keys)
 * without prefix enforcement and never exposes keys to client bundles.
 */
export function resolveServerGeminiApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  return raw.length > 0 ? raw : null;
}

export function isGeminiConfigured(): boolean {
  return Boolean(resolveServerGeminiApiKey());
}

/**
 * Check if the authenticated actor is authorized to view internal brokerage margin floors/ceilings.
 * Strict RBAC confidentiality: Shippers, Shipper Admins, Drivers, and Guests NEVER see internal margin floors.
 */
export function canViewConfidentialMarginAnalytics(user: StoredUser | null): boolean {
  if (!user) return false;
  const role = String(user.role || '').toUpperCase();
  return (
    role === 'SUPER_ADMIN' ||
    role === 'PLATFORM_OPS' ||
    role === 'BROKER_AGENT' ||
    role === 'ACCOUNTANT' ||
    user.active_role === 'BROKER' ||
    user.active_role === 'ADMIN'
  );
}

/**
 * Current local hour in Yemen / Saudi Arabia (AST = UTC+3).
 */
export function getYemenGccLocalHour(): number {
  const now = new Date();
  return (now.getUTCHours() + 3) % 24;
}

export function isDriverRestQuietWindow(hourAst: number): boolean {
  return hourAst >= 22 || hourAst < 5;
}

/**
 * Role- and page-aware bilingual quick prompt chips.
 */
export function getContextualQuickPrompts(params: {
  pagePath?: string;
  role?: string;
  activeRole?: string;
  tenantSlug?: string;
}): AiQuickPromptChip[] {
  const path = (params.pagePath || '/').toLowerCase();
  const activeRole = (params.activeRole || params.role || '').toUpperCase();

  const chips: AiQuickPromptChip[] = [];

  if (path.startsWith('/truck-portal') || path.startsWith('/truck-admin') || path.startsWith('/portal') || activeRole === 'DRIVER' || activeRole === 'CARRIER' || activeRole === 'CARRIER_ADMIN') {
    chips.push(
      {
        id: 'free-cap-and-tenders',
        agent: 'NOVA',
        labelEn: 'Free 1-truck cap & UN/NGO 5+ gate',
        labelAr: 'حد الشاحنة المجانية ومناقصات 5+ شاحنات',
        promptEn: 'How many active trucks are included on the Free tier, and how do I qualify for UN/NGO tenders?',
        promptAr: 'كم شاحنة نشطة مسموح بها في الباقة المجانية، وما شروط مناقصات الأمم المتحدة والمنظمات؟',
      },
      {
        id: 'kyb-approval-guide',
        agent: 'SENTINEL',
        labelEn: 'KYB official approval checklist',
        labelAr: 'توثيق KYB وختم معتمد رسمياً',
        promptEn: 'How do I submit my company legal licenses for Platform Admin KYB approval?',
        promptAr: 'كيف أرفع السجل التجاري وتراخيص النقل للحصول على ختم معتمد رسمياً؟',
      },
      {
        id: 'carrier-rate-jeddah-aden',
        agent: 'MERCURY',
        labelEn: 'Estimate Jeddah → Aden Reefer',
        labelAr: 'تسعير براد جدة ← عدن',
        promptEn: 'Estimate a 24-ton reefer from Jeddah to Aden across all 4 currencies and list borders.',
        promptAr: 'احسب تكلفة براد 24 طن من جدة إلى عدن بالعملات الأربع مع المنفذ الحدودي.',
      }
    );
  } else if (path.startsWith('/shipper-portal') || path.startsWith('/shipper-admin') || activeRole === 'SHIPPER') {
    chips.push(
      {
        id: 'shipper-quote-aden-sanaa',
        agent: 'NOVA',
        labelEn: 'Quote Aden → Sana’a (4 currencies)',
        labelAr: 'تسعير عدن ← صنعاء (4 عملات)',
        promptEn: 'Estimate 22 tons on a 12m flatbed from Aden Port to Sanaa in USD, SAR, YER Aden, and YER Sanaa.',
        promptAr: 'احسب شحنة 22 طن على سطحة 12 متر من ميناء عدن إلى صنعاء بالعملات الأربع.',
      },
      {
        id: 'shipper-find-trucks',
        agent: 'NOVA',
        labelEn: 'Find available trucks now',
        labelAr: 'ابحث عن شاحنات متاحة الآن',
        promptEn: 'Search available flatbed and reefer trucks ready for dispatch across Yemen and Saudi corridors.',
        promptAr: 'ابحث عن الشاحنات السطحات والبرادات المتاحة حالياً في اليمن والسعودية.',
      },
      {
        id: 'shipper-sentinel-epod',
        agent: 'SENTINEL',
        labelEn: 'Audit ePOD & seal status',
        labelAr: 'تدقيق ePOD والأختام',
        promptEn: 'Audit eBOL, seal verification, and escrow readiness for my active shipment.',
        promptAr: 'دقق حالة بوليصة eBOL والأختام وجاهزية الضمان المالي لشحنتي النشطة.',
      }
    );
  } else {
    chips.push(
      {
        id: 'quote-aden-sanaa',
        agent: 'NOVA',
        labelEn: 'Estimate Aden → Sana’a',
        labelAr: 'تقدير سعر عدن ← صنعاء',
        promptEn: 'Estimate 20 tons flatbed from Aden to Sanaa in all 4 currencies.',
        promptAr: 'قدّر سعر شحنة 20 طن سطحة من عدن إلى صنعاء بالعملات الأربع.',
      },
      {
        id: 'quote-riyadh-mukalla',
        agent: 'MERCURY',
        labelEn: 'Riyadh → Mukalla cross-border',
        labelAr: 'الرياض ← المكلا (عابر للحدود)',
        promptEn: 'Compare route and border customs fees for a reefer from Riyadh to Al Mukalla.',
        promptAr: 'حلل مسار ورسوم جمارك براد من الرياض إلى المكلا عبر المنفذ الأمثل.',
      },
      {
        id: 'track-shipment-guide',
        agent: 'NOVA',
        labelEn: 'Track a shipment',
        labelAr: 'تتبع شحنة حية',
        promptEn: 'How do I track a shipment by reference ID and check live GPS telemetry and escrow status?',
        promptAr: 'كيف أتتبع شحنة برقم المرجع وأتحقق من حالة التتبع والضمان المالي؟',
      },
      {
        id: 'support-ticket',
        agent: 'NOVA',
        labelEn: '24/7 Support & Escrow FAQ',
        labelAr: 'خدمة العملاء والضمان المالي',
        promptEn: 'How do escrow, 40% fuel advance, and 48h QuickPay work? Or help me open a support ticket.',
        promptAr: 'كيف يعمل الضمان المالي وسلفة الوقود 40% والسداد السريع 48 ساعة؟ أو افتح لي تذكرة دعم.',
      }
    );
  }

  // Always offer a fast customer-service escalation option if under 4 chips
  if (chips.length < 4) {
    chips.push({
      id: 'human-support',
      agent: 'NOVA',
      labelEn: 'Open support ticket / WhatsApp',
      labelAr: 'فتح تذكرة دعم / واتساب',
      promptEn: 'I want to open a customer support ticket and speak with human dispatch on WhatsApp.',
      promptAr: 'أريد فتح تذكرة دعم عملاء والتواصل مع الدعم البشري عبر واتساب.',
    });
  }

  return chips.slice(0, 4);
}

// ============================================================================
// Hub, Equipment, Tracking & Intent Parsers (Bilingual AR + EN)
// ============================================================================

const HUB_SYNONYM_MAP: Array<{ patterns: string[]; hubCode: string }> = [
  { patterns: ['صنعاء', 'صنعا', 'sanaa', "sana'a", 'ye-sah'], hubCode: 'YE-SAH' },
  { patterns: ['عدن', 'ميناء عدن', 'aden', 'ye-ade'], hubCode: 'YE-ADE' },
  { patterns: ['الحديدة', 'الحديده', 'hodeidah', 'hudaydah', 'hod', 'ye-hod'], hubCode: 'YE-HOD' },
  { patterns: ['تعز', 'taiz', 'taizz', 'ye-tai'], hubCode: 'YE-TAI' },
  { patterns: ['المكلا', 'حضرموت', 'mukalla', 'hadramout', 'hadhramaut', 'ye-muk'], hubCode: 'YE-MUK' },
  { patterns: ['الوديعة', 'الوديعه', 'wadeeah', 'wadiah', 'al wadeeah', 'ye-wad'], hubCode: 'YE-WAD' },
  { patterns: ['شحن', 'منفذ شحن', 'shahn', 'ye-shn'], hubCode: 'YE-SHN' },
  { patterns: ['مأرب', 'مارب', 'marib', 'ye-mar'], hubCode: 'YE-MAR' },
  { patterns: ['إب', 'اب ', ' ibb', 'ibb', 'ye-ibb'], hubCode: 'YE-IBB' },
  { patterns: ['الرياض', 'riyadh', 'sa-ruh'], hubCode: 'SA-RUH' },
  { patterns: ['جدة', 'جده', 'jeddah', 'sa-jed'], hubCode: 'SA-JED' },
  { patterns: ['الدمام', 'dammam', 'sa-dmm'], hubCode: 'SA-DMM' },
  { patterns: ['دبي', 'جبل علي', 'dubai', 'jebel ali', 'ae-dxb', 'ae-jba'], hubCode: 'AE-JBA' },
  { patterns: ['أبوظبي', 'ابوظبي', 'abu dhabi', 'ae-auh'], hubCode: 'AE-AUH' },
  { patterns: ['صلالة', 'صلاله', 'salalah', 'om-sll'], hubCode: 'OM-SLL' },
  { patterns: ['مسقط', 'muscat', 'om-mct'], hubCode: 'OM-MCT' },
  { patterns: ['الكويت', 'kuwait', 'kw-kwi'], hubCode: 'KW-KWI' },
  { patterns: ['الدوحة', 'الدوحه', 'قطر', 'doha', 'qatar', 'qa-doh'], hubCode: 'QA-DOH' },
  { patterns: ['المنامة', 'البحرين', 'manama', 'bahrain', 'bh-bah'], hubCode: 'BH-BAH' },
  { patterns: ['سقطرى', 'socotra', 'ye-sct'], hubCode: 'YE-SCT' },
  { patterns: ['المهرة', 'الغيضة', 'mahrah', 'ghaydah', 'ye-ghy'], hubCode: 'YE-GHY' },
  { patterns: ['ذمار', 'dhamar', 'ye-dhm'], hubCode: 'YE-DHM' },
  { patterns: ['شبوة', 'عتق', 'shabwah', 'ataq', 'ye-atq'], hubCode: 'YE-ATQ' },
];

function extractOrderedHubsFromMessage(rawMessage: string): LogisticsHub[] {
  const lower = ` ${rawMessage.toLowerCase()} `;
  const found: Array<{ index: number; hub: LogisticsHub }> = [];
  const seenCodes = new Set<string>();

  for (const entry of HUB_SYNONYM_MAP) {
    let bestIdx = -1;
    for (const pat of entry.patterns) {
      const idx = lower.indexOf(pat.toLowerCase());
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
      }
    }
    if (bestIdx !== -1 && !seenCodes.has(entry.hubCode)) {
      const hub = MASTER_GEO_HUBS.find((h) => h.hub_code === entry.hubCode);
      if (hub) {
        seenCodes.add(hub.hub_code);
        found.push({ index: bestIdx, hub });
      }
    }
  }

  // Also scan direct hub_code mentions like YE-SAH, SA-JED, AE-DXB, OM-SLL
  const codeMatches = rawMessage.toUpperCase().match(/\b(?:YE|SA|AE|OM|KW|QA|BH)-[A-Z0-9]{2,5}\b/g) || [];
  for (const code of codeMatches) {
    if (!seenCodes.has(code)) {
      const hub = MASTER_GEO_HUBS.find((h) => h.hub_code === code);
      if (hub) {
        seenCodes.add(hub.hub_code);
        found.push({ index: rawMessage.toUpperCase().indexOf(code), hub });
      }
    }
  }

  // Fallback token scan against all 110 hubs if fewer than 2 hubs matched
  if (found.length < 2) {
    const tokens = rawMessage
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    for (const tok of tokens) {
      const hits = searchGeoHubs(tok);
      if (hits.length > 0 && !seenCodes.has(hits[0].hub_code)) {
        const idx = rawMessage.toLowerCase().indexOf(tok.toLowerCase());
        seenCodes.add(hits[0].hub_code);
        found.push({ index: idx >= 0 ? idx : 9999, hub: hits[0] });
      }
    }
  }

  found.sort((a, b) => a.index - b.index);
  return found.map((f) => f.hub);
}

function extractEquipmentFromMessage(rawMessage: string): TruckType {
  const lower = rawMessage.toLowerCase();
  if (/reefer|براد|مبرد|مجمد|ثلاجة|cold|pharma|دواء/.test(lower)) {
    if (/pharma|دواء|طبي/.test(lower)) return 'DUAL_TEMP_PHARMA_VAN';
    return 'REEFER_53';
  }
  if (/lowbed|لوبد|لوبيد|معدات ثقيلة|حفار|excavator|heavy/.test(lower)) return 'LOWBED_HEAVY';
  if (/container|حاوية|حاويات|40\s*ft|40ft/.test(lower)) return 'CONTAINER_CHASSIS_40FT';
  if (/20\s*ft|20ft/.test(lower)) return 'CONTAINER_CHASSIS_20FT';
  if (/tanker|صهريج|وقود|ديزل|بترول|fuel/.test(lower)) return 'FUEL_TANKER';
  if (/water|ماء|مياه/.test(lower)) return 'WATER_TANKER';
  if (/cement|إسمنت|اسمنت|سيلو|bulk/.test(lower)) return 'PNEUMATIC_BULK_CEMENT';
  if (/tipper|قلاب|dump|رمل|حصى/.test(lower)) return 'TIPPER_DUMP';
  if (/curtain|ستارة|ستائر|tautliner/.test(lower)) return 'CURTAINSIDE';
  if (/box|مغلق|صندوق|dry van/.test(lower)) return 'DRY_BOX_VAN';
  if (/dyna|دينا|خفيف|light truck/.test(lower)) return 'DYNA_LIGHT_TRUCK';
  if (/car carrier|ناقلة سيارات/.test(lower)) return 'CAR_CARRIER';
  if (/livestock|مواشي|أغنام|ماشية/.test(lower)) return 'LIVESTOCK_CARRIER';
  if (/crane|كرين|ونش|boom/.test(lower)) return 'CRANE_BOOM_TRUCK';
  if (/hotshot|بيك اب|ونيت|pickup/.test(lower)) return 'PICKUP_HOTSHOT';

  // Check exact catalog codes
  for (const eq of MASTER_EQUIPMENT_CATALOG) {
    if (lower.includes(eq.code.toLowerCase())) {
      return eq.code;
    }
  }
  return 'FLATBED_12M';
}

function extractWeightTons(rawMessage: string, defaultTons: number): number {
  const match = rawMessage.match(/(\d+(?:\.\d+)?)\s*(?:ton|tons|tonne|t\b|طن)/i);
  if (match) {
    const val = Number(match[1]);
    if (Number.isFinite(val) && val >= 1 && val <= 60) return Math.round(val);
  }
  return defaultTons;
}

function extractOfferUsdCents(rawMessage: string): number | null {
  const usdMatch = rawMessage.match(/\$\s*(\d{2,6}(?:[.,]\d{1,2})?)|(\d{2,6})\s*(?:usd|دولار)/i);
  if (usdMatch) {
    const num = Number((usdMatch[1] || usdMatch[2]).replace(',', ''));
    if (Number.isFinite(num) && num >= 50 && num <= 250000) {
      return Math.round(num * 100);
    }
  }
  return null;
}

function resolveAgentForMessage(
  preferredAgent: AiAgentId | undefined,
  message: string,
  user: StoredUser | null,
  pagePath?: string
): ResolvedAiAgentId {
  if (preferredAgent && preferredAgent !== 'AUTO') {
    return preferredAgent;
  }

  const lower = message.toLowerCase();

  if (
    /seal|epod|ebol|lumper|damage|os&d|osd|shortage|claim|audit|signature|ختم|أختام|بوليصة|توقيع|تلف|نقص|تدقيق|إيصال/.test(
      lower
    )
  ) {
    return 'SENTINEL';
  }

  if (
    /atlas|check-call|check call|driver|rest|sleep|breakdown|tire|roadside|detention|geofence|أطلس|سائق|استراحة|نوم|عطل|إطار|بنش|طوارئ|تأخير|سياج/.test(
      lower
    )
  ) {
    return 'ATLAS';
  }

  if (
    /mercury|bid|counter|negotiate|margin|spot rate|offer|ميركوري|مزايدة|عرض سعر|تفاوض|هامش|عرض مضاد|سعر السوق/.test(
      lower
    )
  ) {
    return 'MERCURY';
  }

  if (
    (pagePath?.startsWith('/truck-portal') || user?.active_role === 'DRIVER') &&
    /eta|where|route|border|منفذ|وصول|موقع/.test(lower)
  ) {
    return 'ATLAS';
  }

  return 'NOVA';
}

function stripMarkdownForVoice(text: string): string {
  return text
    .replace(/[*_`#>-]/g, ' ')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================================
// Optional Server-Side Gemini Humanization (Native REST for AQ. & Standard Keys)
// ============================================================================

async function maybePolishWithGemini(params: {
  agent: AiAgentPersonaSpec;
  locale: LocaleCode;
  currency: CurrencyCode;
  userMessage: string;
  groundedReply: string;
  voiceMode: boolean;
  confidentialityRestricted: boolean;
  userRole?: string;
  tenantSlug?: string | null;
  pagePath?: string;
}): Promise<string | null> {
  const apiKey = resolveServerGeminiApiKey();
  if (!apiKey) return null;

  const preferredModel = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const candidateModels =
    preferredModel === 'gemini-2.0-flash'
      ? [preferredModel]
      : [preferredModel, 'gemini-2.0-flash'];

  const systemInstruction = [
    `You are ${params.agent.nameEn} (${params.agent.nameAr}), the ${params.agent.titleEn} on Trucker OS (trucker-ye.online) serving Yemen and all 6 GCC countries.`,
    `Tone: ${params.agent.toneEn}`,
    `Respond ONLY in ${params.locale === 'ar' ? 'natural, warm, professional Modern Standard Arabic with respectful Yemeni/GCC logistics vocabulary' : 'clear, warm, human English'}.`,
    `CURRENT TRUCKER OS ARCHITECTURE RULES (ALWAYS OBEY):`,
    `- Free tier includes 1 active truck (1/1); adding truck #2 requires upgrading to a paid fleet tier.`,
    `- UN/NGO humanitarian tenders require >= 5 certified trucks and carry 0% aid platform fee.`,
    `- Tendering & Procurement are integrated inside each tenant's sovereign workspace (https://<slug>.trucker-ye.online/portal?section=tenders and ?section=procurement backed by isolated PostgreSQL DB trucker_tenant_<slug>), NOT standalone public portals.`,
    `- Newly registered tenants start as Pending Verification (قيد المراجعة والتوثيق) until legal/government licenses are submitted (?section=kyb) and approved by Platform Admin for the public Approved (معتمد رسمياً) stamp.`,
    `LIVE USER CONTEXT: role=${params.userRole || 'GUEST'}, tenant_slug=${params.tenantSlug || 'none'}, page=${params.pagePath || '/'}, currency=${params.currency}.`,
    `CRITICAL GROUNDING RULE: Keep EVERY single number, currency amount, shipment reference, hub name, and status EXACTLY consistent with the verified platform facts provided below. Never invent prices, routes, or shipment statuses.`,
    params.confidentialityRestricted
      ? 'STRICT CONFIDENTIALITY: Never reveal internal broker margin floors, target margins, or carrier payout ceilings.'
      : '',
    params.voiceMode
      ? 'VOICE MODE: Keep response concise (2–4 natural spoken sentences), free of bullet symbols or markdown so TTS reads it smoothly.'
      : 'Keep response warm, structured, concise (3–5 sentences max), and immediately actionable.',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = [
    `User asked: ${params.userMessage}`,
    `Verified Trucker OS live data summary:\n${params.groundedReply}`,
    `Rewrite the verified summary into a warm, humanized response from ${params.agent.nameEn} without altering any numbers, platform rules, references, or guardrails.`,
  ].join('\n\n');

  for (const model of candidateModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: params.voiceMode ? 240 : 420,
          },
        }),
        signal: controller.signal,
      });
      if (res.status === 404) {
        continue;
      }
      if (!res.ok) {
        return null;
      }
      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim();
      if (text && text.length > 15) {
        return text;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

// ============================================================================
// Main Orchestrator: Searcher -> Analyzer -> Thinking Steps -> Executor
// ============================================================================

export async function runPlatformAiAssistant(
  input: AiAssistantRequest
): Promise<AiAssistantTurnResponse> {
  const store = getStore();
  const adminStore = getAdminStore();
  const rawMessage = String(input.message || '').trim().slice(0, 1200);
  const lower = rawMessage.toLowerCase();
  const locale: LocaleCode = input.locale === 'en' ? 'en' : 'ar';
  const currency: CurrencyCode = (CURRENCY_CODES as readonly string[]).includes(input.currency)
    ? input.currency
    : 'USD';

  const resolvedAgentId = resolveAgentForMessage(
    input.preferredAgent,
    rawMessage,
    input.user,
    input.pagePath
  );
  const agent = AI_AGENT_PERSONAS[resolvedAgentId];
  const allowConfidentialMargins = canViewConfidentialMarginAnalytics(input.user);

  const reasoningSteps: AiReasoningStep[] = [];
  const searchMatches: AiSearchMatch[] = [];
  let rateAnalysis: AiRateAnalysisCard | undefined;
  let proposedAction: AiProposedAction | undefined;
  let escalation: AiEscalationCard | undefined;
  let quietWindowNotice: AiAssistantTurnResponse['quietWindowNotice'];

  // --------------------------------------------------------------------------
  // 1. SEARCHER: Tracking Refs, Shipments, Trucks, Hubs, Tenants & FAQs
  // --------------------------------------------------------------------------
  const trackingRegex = /\b(?:TRK-[A-Z0-9-]+|SHP-\d+|trk-[a-z0-9-]+)\b/gi;
  const refMatches = rawMessage.match(trackingRegex) || [];
  const firstRefMatch = refMatches[0];
  let matchedShipment = firstRefMatch ? findShipmentByAnyIdentifier(firstRefMatch) : undefined;

  if (!matchedShipment && /شحنة|تتبع|track|shipment|load|epod|ebol|seal|check-call/.test(lower)) {
    matchedShipment =
      store.shipments.find(
        (s) =>
          lower.includes(s.ref.toLowerCase()) ||
          lower.includes(s.id.toLowerCase()) ||
          lower.includes(s.route.toLowerCase()) ||
          (s.routeAr && lower.includes(s.routeAr)) ||
          lower.includes(s.titleEn.toLowerCase()) ||
          lower.includes(s.titleAr)
      ) || store.shipments[0];
  }

  const extractedHubs = extractOrderedHubsFromMessage(rawMessage);
  const extractedEquipment = extractEquipmentFromMessage(rawMessage);
  const equipSpec = findEquipmentSpec(extractedEquipment);
  const weightTons = extractWeightTons(rawMessage, equipSpec.defaultWeightTons);

  // Add matched shipment to search results
  if (matchedShipment) {
    const priceEn = formatCurrencyFromUsdCents(matchedShipment.rate, currency, 'en', store.fxRates);
    const priceAr = formatCurrencyFromUsdCents(matchedShipment.rate, currency, 'ar', store.fxRates);
    const routeAr = matchedShipment.routeAr || matchedShipment.route;
    searchMatches.push({
      id: `match-shp-${matchedShipment.id}`,
      kind: 'SHIPMENT',
      titleEn: `${matchedShipment.ref} · ${matchedShipment.route}`,
      titleAr: `${matchedShipment.ref} · ${routeAr}`,
      subtitleEn: `Status: ${matchedShipment.status} · ${matchedShipment.titleEn} · ${priceEn}`,
      subtitleAr: `الحالة: ${matchedShipment.status} · ${matchedShipment.titleAr} · ${priceAr}`,
      href: `/shipments/${matchedShipment.id}`,
      badgeEn: String(matchedShipment.status),
      badgeAr: String(matchedShipment.status),
    });
    if (matchedShipment.trackingToken) {
      searchMatches.push({
        id: `match-trk-${matchedShipment.id}`,
        kind: 'TRACKING',
        titleEn: `Public Live Tracking · ${matchedShipment.ref}`,
        titleAr: `رابط التتبع الحي العام · ${matchedShipment.ref}`,
        subtitleEn: `track.trucker-ye.online/${matchedShipment.trackingToken} · 0.5-mile geofence telemetry`,
        subtitleAr: `track.trucker-ye.online/${matchedShipment.trackingToken} · تتبع السياج الجغرافي 0.5 ميل`,
        href: `/track/${matchedShipment.trackingToken}`,
        badgeEn: 'LIVE GPS',
        badgeAr: 'تتبع حي',
      });
    }
  }

  // Search available trucks when relevant
  const wantsTruckSearch =
    /truck|fleet|available|flatbed|reefer|lowbed|tanker|rent|شاحنة|شاحنات|أسطول|متاحة|سطحة|براد|تأجير/.test(
      lower
    );
  const matchingTrucks = store.trucks.filter((t) => {
    const availOk = t.status === 'AVAILABLE_NOW' || t.status === 'AVAILABLE_SOON';
    if (!availOk) return false;
    if (extractedHubs.length > 0) {
      const cityHits = extractedHubs.some(
        (h) =>
          (t.city_en && t.city_en.toLowerCase().includes(h.name_en.toLowerCase())) ||
          (t.city_ar && t.city_ar.includes(h.name_ar))
      );
      if (cityHits) return true;
    }
    if (String(t.type).toUpperCase() === extractedEquipment) return true;
    return wantsTruckSearch;
  });

  if (wantsTruckSearch) {
    for (const tr of matchingTrucks.slice(0, 3)) {
      const dayRateEn = formatCurrencyFromUsdCents(tr.rate, currency, 'en', store.fxRates);
      const dayRateAr = formatCurrencyFromUsdCents(tr.rate, currency, 'ar', store.fxRates);
      const tons = Math.round((tr.payloadKg || 24000) / 1000);
      searchMatches.push({
        id: `match-trkunit-${tr.id}`,
        kind: 'TRUCK',
        titleEn: `${tr.plate} · ${String(tr.type).replace(/_/g, ' ')}`,
        titleAr: `${tr.plate} · ${findEquipmentSpec(String(tr.type)).shortAr}`,
        subtitleEn: `${tr.city_en || 'Yemen / GCC'} · ${tons}t · ${dayRateEn}/day · ${tr.status}`,
        subtitleAr: `${tr.city_ar || 'اليمن والخليج'} · ${tons} طن · ${dayRateAr}/يوم`,
        href: `/${tr.slug}`,
        badgeEn: tr.status === 'AVAILABLE_NOW' ? 'AVAILABLE NOW' : 'SOON',
        badgeAr: tr.status === 'AVAILABLE_NOW' ? 'متاحة الآن' : 'قريباً',
      });
    }
  }

  // Search hubs & tenants
  for (const h of extractedHubs.slice(0, 2)) {
    searchMatches.push({
      id: `match-hub-${h.hub_code}`,
      kind: 'HUB',
      titleEn: `${h.name_en} (${h.hub_code})`,
      titleAr: `${h.name_ar} (${h.hub_code})`,
      subtitleEn: `${h.country_iso2} · ${h.governorate_or_region_en} · ${h.hub_category.replace(/_/g, ' ')}`,
      subtitleAr: `${h.country_iso2} · ${h.governorate_or_region_ar}`,
      href: `/${h.slug}`,
      badgeEn: h.country_iso2,
      badgeAr: h.country_iso2,
    });
  }

  // Match tenants by keyword
  const matchedTenant = store.tenants.find(
    (tn) =>
      lower.includes(tn.slug.toLowerCase()) ||
      lower.includes(tn.name_en.toLowerCase()) ||
      lower.includes(tn.name_ar)
  );
  if (matchedTenant) {
    searchMatches.push({
      id: `match-ten-${matchedTenant.id}`,
      kind: 'TENANT',
      titleEn: matchedTenant.name_en,
      titleAr: matchedTenant.name_ar,
      subtitleEn: `${matchedTenant.slug}.trucker-ye.online · ${matchedTenant.tenant_type} · Rating ${matchedTenant.rating}/5`,
      subtitleAr: `${matchedTenant.slug}.trucker-ye.online · تقييم ${matchedTenant.rating}/5`,
      href: `/${matchedTenant.slug}`,
      badgeEn: matchedTenant.tenant_type,
      badgeAr: matchedTenant.tenant_type,
    });
  }

  reasoningSteps.push({
    id: 'step-search',
    phase: 'SEARCH',
    status: 'done',
    titleEn: 'Platform Search & Entity Resolution',
    titleAr: 'البحث الحي ومطابقة الكيانات والمراكز',
    detailEn: `Scanned 110 Yemen & GCC hubs, ${store.shipments.length} live shipments, and ${store.trucks.length} trucks (${searchMatches.length} relevant matches found).`,
    detailAr: `تم مسح 110 مركزاً باليمن والخليج و${store.shipments.length} شحنة و${store.trucks.length} شاحنة (العثور على ${searchMatches.length} مطابقة).`,
  });

  // --------------------------------------------------------------------------
  // 2. ANALYZER: 4-Currency Corridor Estimator & Risk Flags
  // --------------------------------------------------------------------------
  const wantsEstimate =
    extractedHubs.length >= 2 ||
    /estimate|quote|price|rate|cost|how much|كم سعر|تسعير|تقدير|تكلفة|احسب|قارن/.test(lower);

  if (wantsEstimate && extractedHubs.length >= 1) {
    const originHub = extractedHubs[0];
    const destHub =
      extractedHubs[1] ||
      MASTER_GEO_HUBS.find((h) => h.hub_code === (originHub.hub_code === 'YE-SAH' ? 'YE-ADE' : 'YE-SAH'))!;

    const est = estimateCorridorFreight({
      originHubCode: originHub.hub_code,
      destinationHubCode: destHub.hub_code,
      equipmentType: extractedEquipment,
      weightTons,
      urgency: /urgent|critical|فوري|عاجل|مستعجل/.test(lower) ? 'URGENT' : 'STANDARD',
      fxRates: store.fxRates,
    });

    const currencyFormatted = {} as Record<CurrencyCode, { formattedEn: string; formattedAr: string }>;
    for (const c of CURRENCY_CODES) {
      currencyFormatted[c] = {
        formattedEn: est.currencies[c].formattedEn,
        formattedAr: est.currencies[c].formattedAr,
      };
    }

    const riskFlagsEn: string[] = [];
    const riskFlagsAr: string[] = [];
    if (est.isCrossBorder) {
      const borderNamesEn = est.autoSelectedBorderHubs.map((b) => b.name_en).join(' + ') || 'Auto-selected GCC/Yemen border';
      const borderNamesAr = est.autoSelectedBorderHubs.map((b) => b.name_ar).join(' + ') || 'المنفذ الحدودي الأمثل';
      riskFlagsEn.push(`Cross-border customs (~${est.borderDwellHours}h clearance) via ${borderNamesEn}.`);
      riskFlagsAr.push(`تخليص جمركي حدودي (~${est.borderDwellHours} ساعات) عبر ${borderNamesAr}.`);
    }
    for (const adv of est.corridorAdvisories.slice(0, 2)) {
      riskFlagsEn.push(`${adv.titleEn}: ${adv.detailEn}`);
      riskFlagsAr.push(`${adv.titleAr}: ${adv.detailAr}`);
    }

    const availableOnCorridor = store.trucks.filter(
      (t) => t.status === 'AVAILABLE_NOW' || t.status === 'AVAILABLE_SOON'
    ).length;

    let internalMarginPreview: AiRateAnalysisCard['internalMarginPreview'];
    if (allowConfidentialMargins && (resolvedAgentId === 'MERCURY' || /margin|broker|هامش|وساطة/.test(lower))) {
      const targetBps = adminStore.pricingConfig.managedBrokerageMarginTargetBps || 1200;
      const floorBps = Math.max(1000, adminStore.pricingConfig.managedBrokerageMarginFloorBps || 1000);
      const maxCarrierBuyCents = Math.floor((est.estimatedTotalCents * (10000 - floorBps)) / 10000);
      const projectedMarginCents = est.estimatedTotalCents - maxCarrierBuyCents;
      internalMarginPreview = {
        targetMarginPct: Number((targetBps / 100).toFixed(1)),
        maxCarrierBuyCents,
        maxCarrierBuyFormattedEn: formatCurrencyFromUsdCents(maxCarrierBuyCents, currency, 'en', store.fxRates),
        maxCarrierBuyFormattedAr: formatCurrencyFromUsdCents(maxCarrierBuyCents, currency, 'ar', store.fxRates),
        projectedMarginCents,
        confidentialNoticeEn: 'Internal Broker/Ops only — strictly hidden from shippers & guests.',
        confidentialNoticeAr: 'خاص بالوساطة والإدارة فقط — محجوب تماماً عن الشاحنين والزوار.',
      };
    }

    rateAnalysis = {
      originCode: originHub.hub_code,
      originEn: originHub.name_en,
      originAr: originHub.name_ar,
      destinationCode: destHub.hub_code,
      destinationEn: destHub.name_en,
      destinationAr: destHub.name_ar,
      equipmentCode: extractedEquipment,
      equipmentEn: equipSpec.shortEn,
      equipmentAr: equipSpec.shortAr,
      weightTons,
      distanceKm: est.distanceKm,
      estimatedTransitHours: est.estimatedTransitHours,
      isCrossBorder: est.isCrossBorder,
      bordersEn: est.autoSelectedBorderHubs.map((b) => b.name_en),
      bordersAr: est.autoSelectedBorderHubs.map((b) => b.name_ar),
      estimatedTotalCents: est.estimatedTotalCents,
      currencies: currencyFormatted,
      riskFlagsEn,
      riskFlagsAr,
      availableMatchingTrucks: availableOnCorridor,
      internalMarginPreview,
    };

    reasoningSteps.push({
      id: 'step-rate-calc',
      phase: 'ANALYSIS',
      status: 'done',
      titleEn: 'Integer-Cent Multi-Currency Corridor Calculation',
      titleAr: 'حساب المسار الدقيق بالسنت متعدد العملات',
      detailEn: `${originHub.name_en} → ${destHub.name_en} (${est.distanceKm} km, ${equipSpec.shortEn}, ${weightTons}t) = ${currencyFormatted.USD.formattedEn} / ${currencyFormatted.SAR.formattedEn} / ${currencyFormatted.YER_ADEN.formattedEn} / ${currencyFormatted.YER_SANAA.formattedEn}.`,
      detailAr: `${originHub.name_ar} ← ${destHub.name_ar} (${est.distanceKm} كم، ${equipSpec.shortAr}، ${weightTons} طن) = ${currencyFormatted.USD.formattedAr} | ${currencyFormatted.SAR.formattedAr} | ${currencyFormatted.YER_ADEN.formattedAr} | ${currencyFormatted.YER_SANAA.formattedAr}.`,
    });
  }

  // --------------------------------------------------------------------------
  // 3. GUARDRAILS: Rest Hours (Atlas), Confidentiality (Mercury), Emergency/Escalation
  // --------------------------------------------------------------------------
  const localHourAst = getYemenGccLocalHour();
  const isQuiet = isDriverRestQuietWindow(localHourAst);

  if (resolvedAgentId === 'ATLAS') {
    quietWindowNotice = {
      isQuietWindow: isQuiet,
      localHourAst,
      noteEn: isQuiet
        ? `Yemen/GCC local time is ${String(localHourAst).padStart(2, '0')}:00 AST (driver rest window 22:00–05:00). Atlas defers non-urgent calls to protect driver sleep.`
        : `Yemen/GCC local time is ${String(localHourAst).padStart(2, '0')}:00 AST (active daytime dispatch window). Hands-free voice safety is enabled.`,
      noteAr: isQuiet
        ? `التوقيت المحلي في اليمن والخليج ${String(localHourAst).padStart(2, '0')}:00 (فترة راحة السائقين 22:00–05:00). يؤجل أطلس الاتصالات غير العاجلة احتراماً لراحة السائق.`
        : `التوقيت المحلي ${String(localHourAst).padStart(2, '0')}:00 (فترة التشغيل النهارية). وضع السلامة الصوتية بدون استخدام اليدين مُفعّل.`,
    };
    reasoningSteps.push({
      id: 'step-atlas-safety',
      phase: 'GUARDRAIL',
      status: isQuiet ? 'warn' : 'guardrail',
      titleEn: 'Atlas Driver Rest & Hands-Free Safety Check',
      titleAr: 'فحص سلامة السائق ووقت الراحة (أطلس)',
      detailEn: quietWindowNotice.noteEn,
      detailAr: quietWindowNotice.noteAr,
    });
  }

  const asksForInternalMargin =
    /margin|floor|ceiling|carrier payout|commission|buy rate|هامش|الوسيط|ربح المنصة|سقف الشراء|أجر الناقل/.test(
      lower
    );
  if (resolvedAgentId === 'MERCURY' || asksForInternalMargin) {
    reasoningSteps.push({
      id: 'step-mercury-confidentiality',
      phase: 'GUARDRAIL',
      status: 'guardrail',
      titleEn: 'Mercury Margin Confidentiality & RBAC Enforcement',
      titleAr: 'ضبط سرية الهوامش وصلاحيات الأدوار (ميركوري)',
      detailEn: allowConfidentialMargins
        ? 'Authorized Broker/Ops/Admin session verified — internal >=10% brokerage margin guardrails unlocked.'
        : 'Shipper/Carrier/Guest confidentiality shield active — internal broker margin floors and counterparty payouts are strictly withheld.',
      detailAr: allowConfidentialMargins
        ? 'تم التحقق من صلاحية الوساطة/الإدارة — إظهار ضوابط هامش الوساطة (>=10%) متاح.'
        : 'درع السرية مفعّل — يتم إخفاء هوامش الوساطة الداخلية ومدفوعات الطرف الآخر لحماية سرية العقود.',
    });
  }

  // Detect emergencies, breakdowns, disputes, seal mismatches, or explicit human support requests
  const isEmergency =
    /emergency|accident|breakdown|tire|crash|stolen|hijack|medical|urgent help|حادث|عطل|بنش|طوارئ|إسعاف|انفجار|توقف فجائي/.test(
      lower
    );
  const isDisputeOrSealMismatch =
    /dispute|mismatch|broken seal|damaged|shortage|fraud|scam|نزاع|شكوى|ختم مكسور|اختلاف الختم|تلف|نقص|احتيال/.test(
      lower
    );
  const wantsHumanOrTicket =
    /human|agent|representative|support|ticket|whatsapp|call me|موظف|دعم|تذكرة|واتساب|تحدث مع|خدمة العملاء|بشري/.test(
      lower
    );

  if (isEmergency || isDisputeOrSealMismatch || wantsHumanOrTicket) {
    const opRef = matchedShipment?.ref || 'GENERAL-SUPPORT';
    const waUrl = buildWhatsAppDeepLink({
      phone: SUPPORT_PHONE,
      locale,
      operationRef: opRef,
      customNote: isEmergency
        ? locale === 'ar'
          ? 'تصعيد طوارئ فوري من المساعد الذكي'
          : 'URGENT dispatch escalation from Trucker OS AI Assistant'
        : locale === 'ar'
        ? 'طلب مساعدة خدمة العملاء 24/7'
        : '24/7 Customer Service support request',
    });

    escalation = {
      reasonEn: isEmergency
        ? 'Emergency / roadside incident detected — immediate human dispatch & WhatsApp priority escalation is ready.'
        : isDisputeOrSealMismatch
        ? 'Seal discrepancy, damage, or dispute detected — Sentinel requires human compliance & operations review.'
        : 'Human customer support & 24/7 dispatch handoff ready via in-app ticket, WhatsApp, or email.',
      reasonAr: isEmergency
        ? 'تم رصد حالة طوارئ أو عطل على الطريق — التصعيد الفوري لغرفة العمليات والواتساب جاهز.'
        : isDisputeOrSealMismatch
        ? 'تم رصد اختلاف في الأختام أو تلف أو نزاع — يُشترط التحويل الفوري لمراجعة الامتثال البشرية.'
        : 'التحويل للدعم البشري وغرفة العمليات 24/7 جاهز عبر تذكرة داخلية أو واتساب أو البريد.',
      priority: isEmergency || isDisputeOrSealMismatch ? 'CRITICAL' : 'HIGH',
      whatsappUrl: waUrl,
      supportEmail: SUPPORT_EMAIL,
      supportPhone: SUPPORT_PHONE,
      operationRef: opRef,
    };

    reasoningSteps.push({
      id: 'step-human-escalation',
      phase: 'GUARDRAIL',
      status: 'warn',
      titleEn: 'Human-in-the-Loop Safety & Escalation Trigger',
      titleAr: 'تفعيل التصعيد البشري الآمن (Human-in-the-Loop)',
      detailEn: escalation.reasonEn,
      detailAr: escalation.reasonAr,
    });
  }

  // --------------------------------------------------------------------------
  // 4. EXECUTOR: Permission-Checked Proposed Actions (Confirm-Before-Mutate)
  // --------------------------------------------------------------------------
  const offerCents = extractOfferUsdCents(rawMessage);

  if (isEmergency || isDisputeOrSealMismatch) {
    proposedAction = {
      actionId: `act-esc-${Date.now()}`,
      actionType: 'ESCALATE_HUMAN_DISPATCH',
      requiresConfirmation: true,
      allowed: true,
      titleEn: isEmergency ? 'Escalate Emergency to 24/7 Dispatch & Super Admin' : 'Open Sentinel Dispute & Compliance Escalation',
      titleAr: isEmergency ? 'تصعيد طوارئ فوري لغرفة العمليات والإدارة العليا' : 'فتح ملف مراجعة نزاع وامتثال (سنتينل)',
      summaryEn: `Creates a CRITICAL priority dispatch ticket (${matchedShipment?.ref || 'General Ops'}), notifies Platform Ops & Super Admin in real time, and prepares a WhatsApp handoff.`,
      summaryAr: `ينشئ تذكرة تصعيد عاجلة (${matchedShipment?.ref || 'عمليات عامة'})، ويُرسل إشعاراً فورياً لعمليات المنصة والإدارة العليا مع رابط واتساب مباشر.`,
      guardrailNoteEn: 'Requires your explicit click on Confirm & Execute before logging the escalation.',
      guardrailNoteAr: 'يتطلب ضغطك الصريح على «تأكيد وتنفيذ» قبل تسجيل التصعيد.',
      payload: {
        shipmentId: matchedShipment?.id || 'shp-001',
        operationRef: matchedShipment?.ref || 'TRK-SUPPORT',
        severity: 'CRITICAL',
        kind: isDisputeOrSealMismatch ? 'DISPUTE_EPOD' : 'DISPUTE_DETENTION',
        summary: rawMessage,
      },
    };
  } else if (wantsHumanOrTicket) {
    proposedAction = {
      actionId: `act-tkt-${Date.now()}`,
      actionType: 'CREATE_SUPPORT_TICKET',
      requiresConfirmation: true,
      allowed: true,
      titleEn: 'Create 24/7 Customer Service Support Ticket',
      titleAr: 'إنشاء تذكرة خدمة عملاء 24/7',
      summaryEn: `Opens a tracked support ticket in Platform Operations for ${matchedShipment?.ref || 'your inquiry'} and dispatches confirmation to the support desk.`,
      summaryAr: `يفتح تذكرة دعم موثقة في لوحة عمليات المنصة بخصوص ${matchedShipment?.ref || 'استفسارك'} مع إشعار فوري لفريق الدعم.`,
      guardrailNoteEn: 'Review summary and press Confirm & Execute to create the ticket.',
      guardrailNoteAr: 'راجع الملخص واضغط «تأكيد وتنفيذ» لفتح التذكرة رسمياً.',
      payload: {
        shipmentId: matchedShipment?.id || 'shp-001',
        operationRef: matchedShipment?.ref || 'TRK-CS-247',
        summary: rawMessage,
      },
    };
  } else if (resolvedAgentId === 'ATLAS' && matchedShipment && /check|call|eta|تحديث|متابعة|اتصال/.test(lower)) {
    const canDispatchCall = !input.user || ['CARRIER', 'DRIVER', 'BROKER', 'ADMIN'].includes(input.user.active_role) || input.user.role === 'SUPER_ADMIN' || input.user.role === 'PLATFORM_OPS';
    proposedAction = {
      actionId: `act-atlas-${Date.now()}`,
      actionType: 'TRIGGER_ATLAS_CHECK_CALL',
      requiresConfirmation: true,
      allowed: canDispatchCall,
      blockedReasonEn: canDispatchCall
        ? undefined
        : 'Atlas driver check-calls are restricted to Carrier, Driver, Broker, or Platform Ops sessions.',
      blockedReasonAr: canDispatchCall
        ? undefined
        : 'مكالمات متابعة أطلس مخصصة لحسابات الناقلين أو السائقين أو الوسطاء أو إدارة العمليات.',
      titleEn: `Log Atlas Hands-Free Check-Call (${matchedShipment.ref})`,
      titleAr: `تسجيل متابعة أطلس الصوتية (${matchedShipment.ref})`,
      summaryEn: isQuiet
        ? `Local time is ${localHourAst}:00 AST (rest window). Will queue a silent non-disturbing check-call for 05:00 AST on ${matchedShipment.ref}.`
        : `Logs a hands-free Atlas voice check-call on ${matchedShipment.ref} and notifies dispatch with the latest ETA & geofence check.`,
      summaryAr: isQuiet
        ? `الوقت المحلي ${localHourAst}:00 (فترة راحة). سيتم جدولة متابعة صامتة غير مزعجة الساعة 05:00 صباحاً للشحنة ${matchedShipment.ref}.`
        : `يسجل متابعة أطلس الصوتية للشحنة ${matchedShipment.ref} ويُرسل إشعاراً لغرفة الإرسال بحالة الوصول.`,
      guardrailNoteEn: 'Confirm before recording the check-call into the immutable operation timeline.',
      guardrailNoteAr: 'يُرجى التأكيد قبل تسجيل المتابعة في السجل الزمني غير القابل للتعديل.',
      payload: {
        shipmentId: matchedShipment.id,
        operationRef: matchedShipment.ref,
        localHourAst,
        deferredForRestWindow: isQuiet,
      },
    };
  } else if (resolvedAgentId === 'MERCURY' && matchedShipment && (offerCents || /submit bid|place bid|تقديم عرض|مزايدة/.test(lower))) {
    const bidAmountCents = offerCents || matchedShipment.rate;
    const canBid =
      Boolean(input.user) &&
      (input.user!.active_role === 'CARRIER' ||
        input.user!.active_role === 'DRIVER' ||
        input.user!.active_role === 'BROKER' ||
        input.user!.role === 'SUPER_ADMIN');
    const bidEn = formatCurrencyFromUsdCents(bidAmountCents, currency, 'en', store.fxRates);
    const bidAr = formatCurrencyFromUsdCents(bidAmountCents, currency, 'ar', store.fxRates);
    const shpRouteAr = matchedShipment.routeAr || matchedShipment.route;

    proposedAction = {
      actionId: `act-bid-${Date.now()}`,
      actionType: 'SUBMIT_DRAFT_BID',
      requiresConfirmation: true,
      allowed: canBid,
      blockedReasonEn: canBid
        ? undefined
        : 'Sign in with a Carrier, Fleet, Hybrid, or Broker account to submit binding freight bids.',
      blockedReasonAr: canBid
        ? undefined
        : 'سجّل الدخول بحساب ناقل أو أسطول أو حساب مزدوج لتقديم عروض أسعار ملزمة.',
      titleEn: `Submit Carrier Bid on ${matchedShipment.ref} (${bidEn})`,
      titleAr: `تقديم عرض سعر على ${matchedShipment.ref} (${bidAr})`,
      summaryEn: `Submits a bid of ${bidEn} (${bidAmountCents} USD cents) on ${matchedShipment.ref} (${matchedShipment.route}) and notifies the shipper.`,
      summaryAr: `يقدّم عرض سعر بقيمة ${bidAr} على الشحنة ${matchedShipment.ref} (${shpRouteAr}) ويُشعر الشاحن فوراً.`,
      guardrailNoteEn: 'Financial action — requires your explicit Confirm & Execute approval.',
      guardrailNoteAr: 'إجراء مالي — يتطلب موافقتك الصريحة عبر «تأكيد وتنفيذ».',
      payload: {
        shipmentId: matchedShipment.id,
        operationRef: matchedShipment.ref,
        amountUsdCents: bidAmountCents,
      },
    };
  } else if (rateAnalysis) {
    const queryUrl = `/search?origin=${encodeURIComponent(rateAnalysis.originCode)}&destination=${encodeURIComponent(rateAnalysis.destinationCode)}&equipment=${encodeURIComponent(rateAnalysis.equipmentCode)}`;
    proposedAction = {
      actionId: `act-nav-${Date.now()}`,
      actionType: 'NAVIGATE_FILTER',
      requiresConfirmation: false,
      allowed: true,
      titleEn: `Open Live Marketplace Filter (${rateAnalysis.originEn} → ${rateAnalysis.destinationEn})`,
      titleAr: `فتح السوق المباشر بمسار (${rateAnalysis.originAr} ← ${rateAnalysis.destinationAr})`,
      summaryEn: `Jump straight to filtered loads & trucks matching ${rateAnalysis.equipmentEn} on this corridor.`,
      summaryAr: `الانتقال مباشرة إلى الشحنات والشاحنات المطابقة لـ ${rateAnalysis.equipmentAr} على هذا المسار.`,
      guardrailNoteEn: 'Read-only navigation — no financial mutation.',
      guardrailNoteAr: 'تنقل للقراءة فقط — بدون أي تعديل مالي.',
      href: queryUrl,
      payload: { href: queryUrl },
    };
  }

  if (proposedAction) {
    reasoningSteps.push({
      id: 'step-action-plan',
      phase: 'EXECUTION',
      status: proposedAction.allowed ? 'done' : 'warn',
      titleEn: proposedAction.requiresConfirmation ? 'Action Preview Prepared (Awaiting Confirmation)' : 'Safe Navigation Action Ready',
      titleAr: proposedAction.requiresConfirmation ? 'تم تجهيز معاينة الإجراء (بانتظار تأكيدك)' : 'إجراء تنقل آمن جاهز',
      detailEn: proposedAction.allowed
        ? proposedAction.summaryEn
        : proposedAction.blockedReasonEn || 'Permission required.',
      detailAr: proposedAction.allowed
        ? proposedAction.summaryAr
        : proposedAction.blockedReasonAr || 'يلزم صلاحية مناسبة.',
    });
  }

  // --------------------------------------------------------------------------
  // 5. HUMANIZED BILINGUAL RESPONSE SYNTHESIS (Deterministic Grounded Core)
  // --------------------------------------------------------------------------
  let replyEn = '';
  let replyAr = '';

  const asksFreeTierCap =
    /free tier|free plan|1 truck|second truck|2nd truck|truck limit|upgrade|subscription|plan|باقة|المجانية|شاحنة واحدة|الشاحنة 2|شاحنة ثانية|ترقية|اشتراك/.test(
      lower
    );
  const asksTendersOrProcurement =
    /tender|procurement|rfq|grn|po\b|pr\b|un\/ngo|ngo|5 trucks|5 certified|مناقصة|مناقصات|عطاء|عطاءات|مشتريات|سلسلة الإمداد|منظمات|أمم متحدة|5 شاحنات/.test(
      lower
    );
  const asksKybVerification =
    /kyb|kyc|commercial registration|tax card|license|approved stamp|verification|توثيق|سجل تجاري|بطاقة ضريبية|ترخيص|معتمد رسمياً|قيد المراجعة|اعتماد/.test(
      lower
    );
  const asksFaqEscrow =
    /escrow|fuel advance|quickpay|gaap|commission|40%|48h|ضمان|سلفة|وقود|سداد سريع|عمولة|محاسب/.test(
      lower
    );
  const asksSubdomainFaq =
    /subdomain|domain|slug|trucker-ye\.online|isolated db|trucker_tenant|نطاق|دومين|رابط فرعي|رابط خاص|قاعدة بيانات معزولة/.test(
      lower
    );

  const activeTenantSlug = (
    input.user?.tenant_slug ||
    input.tenantSlug ||
    ''
  )
    .trim()
    .toLowerCase();
  const hasRealTenant = Boolean(activeTenantSlug && activeTenantSlug !== 'platform-root');
  const tenantPortalBase = hasRealTenant
    ? `https://${activeTenantSlug}.trucker-ye.online/portal`
    : null;

  if (asksFreeTierCap) {
    reasoningSteps.push({
      id: 'step-rule-free-cap',
      phase: 'GUARDRAIL',
      status: 'guardrail',
      titleEn: 'Platform Quota Policy: Free Tier 1-Truck Cap (1/1)',
      titleAr: 'سياسة الحصص: حد الشاحنة الواحدة في الباقة المجانية (1/1)',
      detailEn: 'Free tier allows 1 active (non-archived) truck. Truck #2 requires upgrading to a paid fleet tier (HTTP 402 FREE_PLAN_TRUCK_LIMIT_REACHED).',
      detailAr: 'تشمل الباقة المجانية شاحنة نشطة واحدة فقط (1/1). إضافة الشاحنة الثانية تتطلب الترقية لباقة أساطيل مدفوعة.',
    });
  } else if (asksTendersOrProcurement) {
    reasoningSteps.push({
      id: 'step-rule-tenant-tenders',
      phase: 'ANALYSIS',
      status: 'done',
      titleEn: 'Sovereign Tenant Tendering & Procurement Rules',
      titleAr: 'قواعد المناقصات والمشتريات داخل مساحة المؤسسة',
      detailEn: 'Tendering & Procurement are integrated inside https://<slug>.trucker-ye.online/portal (?section=tenders / ?section=procurement); UN/NGO tenders require >= 5 certified trucks (0% aid fee).',
      detailAr: 'المناقصات والمشتريات مدمجة داخل https://<slug>.trucker-ye.online/portal؛ ومناقصات المنظمات تتطلب 5+ شاحنات معتمدة بعمولة إغاثة 0%.',
    });
  } else if (asksKybVerification) {
    reasoningSteps.push({
      id: 'step-rule-kyb',
      phase: 'GUARDRAIL',
      status: 'guardrail',
      titleEn: 'KYB Legal Document & Official Approval Policy',
      titleAr: 'سياسة التوثيق القانوني (KYB) وختم الاعتماد الرسمي',
      detailEn: 'New tenants start as Pending Verification until legal documents are submitted (?section=kyb) and approved by Platform Admin for the public Approved stamp.',
      detailAr: 'تبدأ المؤسسة الجديدة بحالة قيد المراجعة والتوثيق حتى رفع التراخيص القانونية واعتمادها من إدارة المنصة للحصول على ختم معتمد رسمياً.',
    });
  }

  if (isEmergency) {
    replyEn = `I’m right here with you—your safety comes first. Please pull over safely away from traffic if you haven’t already. I have prepared a CRITICAL human dispatch escalation${matchedShipment ? ` for ${matchedShipment.ref}` : ''} and a direct 24/7 WhatsApp link to our Yemen & GCC operations desk (${SUPPORT_PHONE}). Confirm below to alert our Super Admin & Dispatch team immediately, or tap WhatsApp to speak with a human coordinator right now.`;
    replyAr = `أنا معك الآن وسلامتك هي الأولوية القصوى. يُرجى التوقف في مكان آمن بعيداً عن حركة السير إن لم تكن متوقفاً بالفعل. جهّزتُ لك تصعيد طوارئ عاجل لغرفة العمليات${matchedShipment ? ` للشحنة ${matchedShipment.ref}` : ''} مع رابط واتساب مباشر لفريق الطوارئ على مدار الساعة (${SUPPORT_PHONE}). اضغط «تأكيد وتنفيذ» لإرسال البلاغ فوراً أو افتح واتساب للتحدث مع منسّق بشري الآن.`;
  } else if (asksFreeTierCap) {
    replyEn = `On Trucker OS, the Free tier (STARTER_FREE / FREE_SHIPPER) includes 1 active truck (1/1 quota). Attempting to add a 2nd active truck (or restore an archived truck when already at 1/1) triggers the upgrade gate—simply upgrade to Fleet Pro ($149/mo, up to 60 trucks) to add Truck #2 and scale toward the >= 5 certified trucks requirement for UN/NGO tenders.${hasRealTenant ? ` You can manage your fleet and quota directly in your workspace at ${tenantPortalBase}?section=fleet.` : ''}`;
    replyAr = `في منصة تراكر أُو إس، تشمل الباقة المجانية شاحنة نشطة واحدة فقط (1/1). عند محاولة إضافة الشاحنة رقم 2 أو استعادة شاحنة مؤرشفة مع وجود شاحنة نشطة، يتطلب النظام الترقية إلى باقة الأساطيل المدفوعة (Fleet Pro حتى 60 شاحنة) لتمكين إضافة الشاحنة الثانية والتوسع نحو 5+ شاحنات معتمدة لمناقصات المنظمات الأممية.${hasRealTenant ? ` يمكنك إدارة أسطولك وحصتك مباشرة من مساحة مؤسستك عبر ${tenantPortalBase}?section=fleet.` : ''}`;
  } else if (asksTendersOrProcurement) {
    replyEn = `Tendering and Procurement are integrated directly inside each company’s sovereign workspace (https://<slug>.trucker-ye.online/portal?section=tenders and ?section=procurement) backed by its isolated PostgreSQL database (trucker_tenant_<slug>)—not standalone public portals. UN & NGO humanitarian tenders carry 0% aid platform fee and strictly require >= 5 certified trucks for carriers, while shippers/NGOs manage full PR → RFQ → PO → Customs → GRN → سند workflows inside their workspace.${hasRealTenant ? ` Open yours directly at ${tenantPortalBase}?section=tenders.` : ''}`;
    replyAr = `المناقصات والمشتريات مدمجة مباشرة داخل مساحة كل مؤسسة معزولة (https://<slug>.trucker-ye.online/portal?section=tenders و ?section=procurement) ومرتبطة بقاعدة بيانات PostgreSQL المستقلة (trucker_tenant_<slug>)، وليست بوابات عامة منفصلة. مناقصات الأمم المتحدة والمنظمات بعمولة إغاثة 0% وتشترط على الناقلين >= 5 شاحنات معتمدة، بينما يدير الشاحنون والمنظمات دورة PR ← RFQ ← PO ← التخليص ← GRN ← سند بالكامل من مساحتهم.${hasRealTenant ? ` يمكنك فتحها مباشرة عبر ${tenantPortalBase}?section=tenders.` : ''}`;
  } else if (asksKybVerification) {
    replyEn = `Every newly registered organization starts in Pending Verification status (قيد المراجعة والتوثيق). To earn the public Approved (معتمد رسمياً) stamp on your subdomain and marketplace listings, open the KYB & Legal Docs section inside your tenant workspace (?section=kyb), upload your role-specific licenses (Commercial Registration, Tax Card, Land Transport / Customs / MoPIC agreements), and submit your dossier for Platform Admin approval.`;
    replyAr = `تبدأ كل مؤسسة مسجلة حديثاً بحالة «قيد المراجعة والتوثيق» ولا يظهر ختم «معتمد رسمياً» إلا بعد مراجعة إدارة المنصة. للحصول على الاعتماد الرسمي، افتح قسم «التوثيق القانوني والتراخيص» داخل لوحة مؤسستك (?section=kyb)، ارفع المستندات الرسمية المطلوبة حسب نوع حسابك (السجل التجاري، البطاقة الضريبية، ترخيص النقل البري أو التخليص الجمركي أو اتفاقية وزارة التخطيط)، ثم أرسل الملف للاعتماد.`;
  } else if (rateAnalysis) {
    const borderEn =
      rateAnalysis.isCrossBorder && rateAnalysis.bordersEn.length > 0
        ? ` Auto-routed via ${rateAnalysis.bordersEn.join(' + ')} with customs clearance included.`
        : '';
    const borderAr =
      rateAnalysis.isCrossBorder && rateAnalysis.bordersAr.length > 0
        ? ` تم التوجيه التلقائي عبر ${rateAnalysis.bordersAr.join(' + ')} شاملة رسوم التخليص الجمركي.`
        : '';

    replyEn = `Here is your live freight estimate from ${rateAnalysis.originEn} to ${rateAnalysis.destinationEn} (${rateAnalysis.distanceKm} km, ~${rateAnalysis.estimatedTransitHours}h transit) using a ${rateAnalysis.equipmentEn} (${rateAnalysis.weightTons}t): ${rateAnalysis.currencies.USD.formattedEn} | ${rateAnalysis.currencies.SAR.formattedEn} | ${rateAnalysis.currencies.YER_ADEN.formattedEn} | ${rateAnalysis.currencies.YER_SANAA.formattedEn}.${borderEn} We currently have ${rateAnalysis.availableMatchingTrucks} ready trucks across the network.`;
    replyAr = `إليك التقدير الفوري للشحن من ${rateAnalysis.originAr} إلى ${rateAnalysis.destinationAr} (المسافة ${rateAnalysis.distanceKm} كم، الزمن المتوقع نحو ${rateAnalysis.estimatedTransitHours} ساعة) عبر ${rateAnalysis.equipmentAr} (${rateAnalysis.weightTons} طن): ${rateAnalysis.currencies.USD.formattedAr} | ${rateAnalysis.currencies.SAR.formattedAr} | ${rateAnalysis.currencies.YER_ADEN.formattedAr} | ${rateAnalysis.currencies.YER_SANAA.formattedAr}.${borderAr} يتوفر حالياً ${rateAnalysis.availableMatchingTrucks} شاحنة جاهزة في الشبكة.`;
  } else if (resolvedAgentId === 'SENTINEL' && matchedShipment) {
    const epodDone = matchedShipment.status === 'DELIVERED' || matchedShipment.status === 'SETTLED';
    const shpRouteAr = matchedShipment.routeAr || matchedShipment.route;
    replyEn = `Sentinel has reviewed ${matchedShipment.ref} (${matchedShipment.route}, currently ${matchedShipment.status}). ${epodDone ? 'ePOD delivery confirmation is recorded and escrow settlement invariants are balanced.' : 'eBOL is active and escrow is protected; final payout will unlock once the signed ePOD & unbroken cargo seal photo are verified at the 0.5-mile delivery geofence.'} ${isDisputeOrSealMismatch ? 'Because a seal or damage issue was mentioned, I have flagged this for immediate human compliance review—please confirm below to open the dispute file.' : 'If you spot any seal mismatch or shortage, tell me immediately and I will escalate to our human compliance team.'}`;
    replyAr = `قام سنتينل بمراجعة الشحنة ${matchedShipment.ref} (${shpRouteAr}، الحالة الحالية: ${matchedShipment.status}). ${epodDone ? 'تم توثيق إثبات التسليم ePOD ومطابقة قيود الضمان المالي المتوازنة.' : 'بوليصة eBOL نشطة والمبلغ محمي في الضمان المالي؛ ولن يتم تحرير التسوية إلا بعد توقيع ePOD وتصوير الختم السليم داخل السياج الجغرافي (0.5 ميل).'} ${isDisputeOrSealMismatch ? 'نظراً لذكر مشكلة في الختم أو تلف، جهّزتُ ملف مراجعة بشرية عاجل — يُرجى الضغط على «تأكيد وتنفيذ» لفتحه فوراً.' : 'في حال وجود أي اختلاف في الأختام أو نقص، أخبرني فوراً لتحويله للمراجعة البشرية.'}`;
  } else if (resolvedAgentId === 'ATLAS' && matchedShipment) {
    const shpRouteAr = matchedShipment.routeAr || matchedShipment.route;
    replyEn = `Peace be upon you—Atlas here with your road update on ${matchedShipment.ref} (${matchedShipment.route}, status: ${matchedShipment.status}). ${isQuiet ? `Because it is ${localHourAst}:00 AST (driver rest hours 22:00–05:00), I will not disturb the driver for routine updates and can queue a quiet 05:00 AM check-call instead.` : 'Please keep your eyes on the road—you can reply by voice anytime without typing.'} Tap Confirm below if you want me to log this check-call in the live operation timeline.`;
    replyAr = `السلام عليكم — معك أطلس بمتابعة الطريق للشحنة ${matchedShipment.ref} (${shpRouteAr}، الحالة: ${matchedShipment.status}). ${isQuiet ? `التوقيت المحلي الآن ${localHourAst}:00 (وقت راحة السائقين 10م–5ص)، لذلك لن أزعج السائق ويمكنني جدولة متابعة هادئة الساعة 5 صباحاً.` : 'سلامتك أولاً — أبقِ نظرك على الطريق ويمكنك الرد بالصوت دون أي كتابة.'} اضغط «تأكيد وتنفيذ» بالأسفل إذا رغبت بتسجيل هذه المتابعة في سجل الشحنة الحي.`;
  } else if (asksFaqEscrow) {
    replyEn = `Trucker OS protects every shipment with balanced integer-cent US GAAP escrow accounting across USD, SAR, YER (Aden), and YER (Sana’a). Once the shipper funds escrow, verified carriers can draw up to a 40% Fuel Advance immediately, and after signed ePOD verification carriers receive standard settlement or 48-hour QuickPay (2.5% fee). Marketplace commission is a transparent 5.0%, and every financial ledger entry enforces SUM(debit_cents) = SUM(credit_cents).`;
    replyAr = `تحمي منصة تراكر أُو إس كل شحنة بنظام ضمان مالي متوازن محاسبياً بدقة السنت عبر العملات الأربع (الدولار، الريال السعودي، ريال عدن، وريال صنعاء). بمجرد تمويل الشاحن للضمان، يمكن للناقل الموثق سحب سلفة وقود فورية حتى 40%، وبعد توقيع إثبات التسليم ePOD يحصل على التسوية النظامية أو السداد السريع خلال 48 ساعة (برسوم 2.5%). عمولة السوق الشفافة 5.0% مع توازن كامل لكل قيد محاسبي.`;
  } else if (asksSubdomainFaq) {
    replyEn = `Every tenant on Trucker OS gets a sovereign subdomain (https://<slug>.trucker-ye.online/) with its own standalone branded home page, dedicated Client Portal (/client-portal), unified Operations & Admin Panel (/portal?section=overview|fleet|users|operations|tenders|procurement|kyb|chat|branding), and physically isolated PostgreSQL database (trucker_tenant_<slug>).`;
    replyAr = `تحصل كل مؤسسة في تراكر أُو إس على نطاق فرعي مستقل (https://<slug>.trucker-ye.online/) يضم موقعاً تعريفياً بهويتها، وبوابة عملاء مستقلة (/client-portal)، ولوحة إدارة وتشغيل موحدة (/portal) تشمل الأسطول والمستخدمين والمناقصات والمشتريات والتوثيق، مع قاعدة بيانات PostgreSQL معزولة تماماً (trucker_tenant_<slug>).`;
  } else if (matchedShipment && !wantsTruckSearch) {
    const valEn = formatCurrencyFromUsdCents(matchedShipment.rate, currency, 'en', store.fxRates);
    const valAr = formatCurrencyFromUsdCents(matchedShipment.rate, currency, 'ar', store.fxRates);
    const shpRouteAr = matchedShipment.routeAr || matchedShipment.route;
    const tons = Math.round((matchedShipment.cargoWeightKg || 20000) / 1000);
    replyEn = `I found shipment ${matchedShipment.ref} (${matchedShipment.route}) — current status is ${matchedShipment.status}, cargo: ${matchedShipment.titleEn} (${tons}t), contracted value: ${valEn}. You can open the live shipment workspace or share the public tracking link directly from the cards below.`;
    replyAr = `وجدتُ الشحنة ${matchedShipment.ref} (${shpRouteAr}) — حالتها الحالية ${matchedShipment.status}، البضاعة: ${matchedShipment.titleAr} (${tons} طن)، القيمة: ${valAr}. يمكنك فتح لوحة الشحنة أو مشاركة رابط التتبع الحي مباشرة من البطاقات أدناه.`;
  } else if (wantsTruckSearch && matchingTrucks.length > 0) {
    replyEn = `I found ${matchingTrucks.length} available verified truck(s) ready across our Yemen & GCC hubs. You can inspect their specs, daily rental rates in all 4 currencies, and direct booking options using the cards below—or tell me your origin and destination city for an instant corridor quote.`;
    replyAr = `وجدتُ ${matchingTrucks.length} شاحنة موثقة متاحة الآن في مراكز اليمن والخليج. يمكنك استعراض تفاصيلها وأسعار التأجير اليومي بالعملات الأربع والحجز المباشر من البطاقات أدناه — أو أخبرني بمدينة الانطلاق والوصول لحساب تكلفة المسار فوراً.`;
  } else if (wantsHumanOrTicket) {
    replyEn = `Of course—I’m happy to connect you with our 24/7 Yemen & GCC Customer Service team. You can confirm below to create an official in-app support ticket right away, message our dispatch desk directly on WhatsApp (${SUPPORT_PHONE}), or email ${SUPPORT_EMAIL}.`;
    replyAr = `بكل سرور — يسعدني ربطك بفريق خدمة العملاء المتاح على مدار الساعة في اليمن والخليج. يمكنك الضغط على «تأكيد وتنفيذ» بالأسفل لفتح تذكرة دعم رسمية داخل المنصة فوراً، أو مراسلتنا مباشرة على واتساب (${SUPPORT_PHONE}) أو البريد ${SUPPORT_EMAIL}.`;
  } else {
    replyEn = `Welcome to Trucker OS—I’m ${agent.nameEn}. Ask me in Arabic or English to estimate any route across all 22 Yemeni governorates and 6 GCC countries in 4 currencies, search available trucks or shipments, track a TRK reference, check ePOD/escrow compliance, or open a 24/7 customer support ticket.`;
    replyAr = `أهلاً بك في تراكر أُو إس — معك ${agent.nameAr}. يمكنك سؤالي بالعربية أو الإنجليزية لحساب تكلفة أي مسار بين الـ 22 محافظة يمنية ودول الخليج الست بالعملات الأربع، أو البحث عن الشاحنات والشحنات، أو تتبع رقم شحنة TRK، أو تدقيق ePOD والضمان المالي، أو فتح تذكرة خدمة عملاء 24/7.`;
  }

  // Build interactive quick-action chips for this reply
  const quickActions: AiQuickActionChip[] = [];
  if (hasRealTenant && tenantPortalBase) {
    if (asksTendersOrProcurement) {
      quickActions.push(
        {
          id: 'qa-tenant-tenders',
          labelEn: 'Open Tenant Tendering',
          labelAr: 'افتح المناقصات في مساحتك',
          href: `${tenantPortalBase}?section=tenders`,
          external: true,
        },
        {
          id: 'qa-tenant-proc',
          labelEn: 'Open Tenant Procurement',
          labelAr: 'افتح المشتريات في مساحتك',
          href: `${tenantPortalBase}?section=procurement`,
          external: true,
        }
      );
    } else if (asksKybVerification) {
      quickActions.push({
        id: 'qa-tenant-kyb',
        labelEn: 'Upload KYB Licenses',
        labelAr: 'رفع مستندات التوثيق (KYB)',
        href: `${tenantPortalBase}?section=kyb`,
        external: true,
      });
    } else if (asksFreeTierCap) {
      quickActions.push(
        {
          id: 'qa-upgrade-plans',
          labelEn: 'Compare & Upgrade Fleet Tier',
          labelAr: 'مقارنة وترقية باقة الأسطول',
          href: 'https://trucker-ye.online/#subscription-plans',
          external: true,
        },
        {
          id: 'qa-tenant-fleet',
          labelEn: 'Open Fleet Control Panel',
          labelAr: 'افتح لوحة الشاحنات',
          href: `${tenantPortalBase}?section=fleet`,
          external: true,
        }
      );
    } else {
      quickActions.push({
        id: 'qa-tenant-portal',
        labelEn: 'Open Tenant Admin Panel',
        labelAr: 'افتح لوحة إدارة مؤسستك',
        href: `${tenantPortalBase}?section=overview`,
        external: true,
      });
    }
  } else {
    if (asksFreeTierCap) {
      quickActions.push({
        id: 'qa-plans',
        labelEn: 'View Subscription Plans',
        labelAr: 'استعراض الباقات والأسعار',
        href: '/#subscription-plans',
      });
    }
    quickActions.push({
      id: 'qa-login',
      labelEn: 'Sign In to Tenant Workspace',
      labelAr: 'دخول مساحة المؤسسة',
      href: '/login',
    });
  }
  quickActions.push(
    {
      id: 'qa-market',
      labelEn: 'Open Live Market',
      labelAr: 'افتح السوق الحي',
      href: '/market',
    },
    {
      id: 'qa-quote-prefill',
      labelEn: 'Quote Aden → Sana’a',
      labelAr: 'تسعير عدن ← صنعاء',
      promptEn: 'Estimate 22 tons on a 12m flatbed from Aden Port to Sanaa in USD, SAR, and YER.',
      promptAr: 'احسب شحنة 22 طن على سطحة 12 متر من ميناء عدن إلى صنعاء بالدولار والسعودي واليمني.',
      agent: 'MERCURY',
    }
  );

  // Optional server-side Gemini polish (supports AQ. & standard keys; silently falls back if unset/unavailable)
  let geminiEnhanced = false;
  if (isGeminiConfigured()) {
    const polished = await maybePolishWithGemini({
      agent,
      locale,
      currency,
      userMessage: rawMessage,
      groundedReply: locale === 'ar' ? replyAr : replyEn,
      voiceMode: Boolean(input.voiceMode),
      confidentialityRestricted: !allowConfidentialMargins,
      userRole: input.user?.role || input.user?.active_role,
      tenantSlug: hasRealTenant ? activeTenantSlug : null,
      pagePath: input.pagePath,
    });
    if (polished) {
      geminiEnhanced = true;
      if (locale === 'ar') {
        replyAr = polished;
      } else {
        replyEn = polished;
      }
    }
  }

  return {
    agent,
    replyEn,
    replyAr,
    voiceSpeechEn: stripMarkdownForVoice(replyEn),
    voiceSpeechAr: stripMarkdownForVoice(replyAr),
    reasoningSteps,
    searchMatches: searchMatches.slice(0, 6),
    quickActions: quickActions.slice(0, 4),
    rateAnalysis,
    proposedAction,
    escalation,
    quietWindowNotice,
    geminiEnhanced,
    timestamp: new Date().toISOString(),
  };
}
