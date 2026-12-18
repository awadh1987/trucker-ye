/**
 * Trucker OS (trucker-ye.online) — Server-Side Identity, Workspace & Context Envelope
 * + Teacher AI (المعلم الذكي) & Domain-Aligned Subagents
 *
 * Subagents:
 *  1. teacher_ai                  — Guided Co-Pilot (workspace/fleet/shipper onboarding, 5MB/15s media, bookings)
 *  2. freight_dispatch            — Carrier vs. shipper role-scoped dispatch & cold-chain routing
 *  3. customs_corridors           — Corridor/manifest readiness checks (Aden, Mukalla, Al-Wadiah, Shahn, GCC)
 *  4. carrier_shipper_onboarding  — Fleet KYC, truck registration, workspace <slug> setup
 *  5. settlements                 — POD/document status summaries, eBOL/ePOD & milestone escrow
 */
import type { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionCookie } from "./sessionCookie";

export type ArabicAccentId = "msa" | "ye-sanaani" | "ye-adeni" | "ye-hadhrami" | "ye-taizzi";
export type TruckerSubagentId =
  | "teacher_ai"
  | "freight_dispatch"
  | "customs_corridors"
  | "carrier_shipper_onboarding"
  | "settlements";

export interface TruckerActionChip {
  id: string;
  kind: "open_screen" | "prefill_draft" | "next_step";
  labelAr: string;
  labelEn: string;
  targetRoute?: string;
  promptAr?: string;
  promptEn?: string;
}

export interface TruckerFollowUpChip {
  labelAr: string;
  labelEn: string;
  promptAr: string;
  promptEn: string;
  accentSwitch?: ArabicAccentId;
  subagent?: TruckerSubagentId;
}

export interface TruckerExecutionTrace {
  intent: string;
  subagent: TruckerSubagentId;
  subagentLabelAr: string;
  subagentLabelEn: string;
  targetRouteOrModal: string;
  parameters: Record<string, string | number | boolean | null>;
  safetyTier: "read_only" | "guided_walkthrough" | "draft_with_confirmation_gate" | "restricted_denied";
  identityScope: string;
  workspaceScope: string;
}

export interface TruckerContextEnvelope {
  platformId: "trucker-ye";
  actorType: "visitor" | "client" | "workspace_member" | "workspace_admin" | "agency_owner" | "platform_super_admin";
  logisticsRole: "visitor" | "shipper" | "carrier" | "customs_broker" | "ngo" | "admin";
  userId: string | null;
  displayName: string;
  displayRoleAr: string;
  displayRoleEn: string;
  rawRole: string;
  locale: "ar" | "en";
  dialect: ArabicAccentId;
  workspaceSlug: string;
  workspaceLabel: string;
  activeRoute: string;
  activeScreen: string;
  activeScreenLabelAr: string;
  activeScreenLabelEn: string;
  currency: string;
  allowedSubagents: TruckerSubagentId[];
  canDraftDispatch: boolean;
  privacyScope: "public_only" | "client_self_only" | "workspace_scoped" | "platform_admin";
  badgeAr: string;
  badgeEn: string;
  serverVerified: true;
}

export const TRUCKER_SUBAGENTS: Record<TruckerSubagentId, { id: TruckerSubagentId; labelAr: string; labelEn: string }> = {
  teacher_ai: { id: "teacher_ai", labelAr: "المعلم الذكي", labelEn: "Teacher AI" },
  freight_dispatch: { id: "freight_dispatch", labelAr: "الشحن والإرسال", labelEn: "Freight & Dispatch" },
  customs_corridors: { id: "customs_corridors", labelAr: "الجمارك والممرات", labelEn: "Customs & Corridors" },
  carrier_shipper_onboarding: { id: "carrier_shipper_onboarding", labelAr: "تسجيل الناقلين والشاحنين", labelEn: "Carrier / Shipper Onboarding" },
  settlements: { id: "settlements", labelAr: "التسويات والضمان", labelEn: "Settlements & POD" },
};

const SCREEN_LABELS: Record<string, { ar: string; en: string }> = {
  landing: { ar: "الصفحة الرئيسية", en: "Home" },
  marketplace: { ar: "سوق الحمولات", en: "Load Board" },
  loads: { ar: "الحمولات والشحنات", en: "Loads & Shipments" },
  fleet: { ar: "الأسطول والشاحنات", en: "Fleet & Trucks" },
  dispatch: { ar: "الإرسال والتتبع", en: "Dispatch & Tracking" },
  customs: { ar: "بوابة الجمارك", en: "Customs Portal" },
  ngo: { ar: "بوابة المنظمات", en: "NGO Corridors" },
  settlements: { ar: "التسويات والضمان", en: "Escrow & Settlements" },
  admin: { ar: "إدارة المنصة", en: "Platform Console" },
  portal: { ar: "بوابة الشاحنين والناقلين", en: "Partner Portal" },
};

export function normalizeAccent(raw: unknown): ArabicAccentId {
  const v = String(raw || "").trim();
  if (v === "msa" || v === "ye-sanaani" || v === "ye-adeni" || v === "ye-hadhrami" || v === "ye-taizzi") {
    return v;
  }
  return "ye-sanaani";
}

function inferScreen(route: string): { key: string; ar: string; en: string } {
  const clean = (route || "/").toLowerCase();
  if (clean.includes("customs")) return { key: "customs", ...SCREEN_LABELS.customs };
  if (clean.includes("ngo")) return { key: "ngo", ...SCREEN_LABELS.ngo };
  if (clean.includes("fleet") || clean.includes("truck") || clean.includes("carrier")) return { key: "fleet", ...SCREEN_LABELS.fleet };
  if (clean.includes("dispatch") || clean.includes("track")) return { key: "dispatch", ...SCREEN_LABELS.dispatch };
  if (clean.includes("settlement") || clean.includes("escrow") || clean.includes("billing")) return { key: "settlements", ...SCREEN_LABELS.settlements };
  if (clean.includes("load") || clean.includes("ship")) return { key: "loads", ...SCREEN_LABELS.loads };
  if (clean.includes("market")) return { key: "marketplace", ...SCREEN_LABELS.marketplace };
  if (clean.includes("admin")) return { key: "admin", ...SCREEN_LABELS.admin };
  if (clean === "/" || !clean) return { key: "landing", ...SCREEN_LABELS.landing };
  const seg = clean.replace(/^\/+/, "").split("/")[0] || "landing";
  return { key: seg, ...(SCREEN_LABELS[seg] || { ar: seg, en: seg }) };
}

export async function resolveTruckerContextEnvelope(
  req: NextRequest,
  hints?: { route?: string; locale?: string; accent?: string; currency?: string }
): Promise<TruckerContextEnvelope> {
  const locale: "ar" | "en" = hints?.locale === "en" ? "en" : "ar";
  const dialect = normalizeAccent(hints?.accent);
  const activeRoute = String(hints?.route || "/").trim().slice(0, 120) || "/";
  const screen = inferScreen(activeRoute);
  const currency = String(hints?.currency || "USD").toUpperCase().slice(0, 8);

  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(":")[0].toLowerCase();
  let hostSlug = "default";
  if (host.endsWith(".trucker-ye.online")) {
    const sub = host.slice(0, -".trucker-ye.online".length).replace(/^\.+|\.+$/g, "");
    if (sub && sub !== "www" && sub !== "api") hostSlug = sub;
  }

  const rawCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value || "";
  const session = await verifySessionCookie(rawCookie);

  if (session) {
    const r = String(session.arole || session.role || "").toUpperCase();
    const wsSlug = (session.tslug && session.tslug !== "default" ? session.tslug : hostSlug) || "default";
    const wsLabel = wsSlug === "default" ? "Trucker OS" : wsSlug;

    if (r.includes("SUPER_ADMIN") || r.includes("PLATFORM_ADMIN") || r === "ADMIN") {
      return {
        platformId: "trucker-ye",
        actorType: "platform_super_admin",
        logisticsRole: "admin",
        userId: session.uid,
        displayName: "مشرف المنصة",
        displayRoleAr: "مشرف عام",
        displayRoleEn: "Super Admin",
        rawRole: r,
        locale,
        dialect,
        workspaceSlug: wsSlug,
        workspaceLabel: wsLabel,
        activeRoute,
        activeScreen: screen.key,
        activeScreenLabelAr: screen.ar,
        activeScreenLabelEn: screen.en,
        currency,
        allowedSubagents: ["teacher_ai", "freight_dispatch", "customs_corridors", "carrier_shipper_onboarding", "settlements"],
        canDraftDispatch: true,
        privacyScope: "platform_admin",
        badgeAr: `مشرف عام · ${wsLabel} · ${screen.ar}`,
        badgeEn: `Super Admin · ${wsLabel} · ${screen.en}`,
        serverVerified: true,
      };
    }

    if (r.includes("CARRIER") || r.includes("DRIVER") || r.includes("FLEET")) {
      return {
        platformId: "trucker-ye",
        actorType: r.includes("OWNER") || r.includes("ADMIN") ? "workspace_admin" : "workspace_member",
        logisticsRole: "carrier",
        userId: session.uid,
        displayName: "ناقل / أسطول",
        displayRoleAr: "ناقل / أسطول",
        displayRoleEn: "Carrier / Fleet",
        rawRole: r,
        locale,
        dialect,
        workspaceSlug: wsSlug,
        workspaceLabel: wsLabel,
        activeRoute,
        activeScreen: screen.key,
        activeScreenLabelAr: screen.ar,
        activeScreenLabelEn: screen.en,
        currency,
        allowedSubagents: ["teacher_ai", "freight_dispatch", "customs_corridors", "carrier_shipper_onboarding", "settlements"],
        canDraftDispatch: true,
        privacyScope: "workspace_scoped",
        badgeAr: `ناقل / أسطول · ${wsLabel} · ${screen.ar}`,
        badgeEn: `Carrier · ${wsLabel} · ${screen.en}`,
        serverVerified: true,
      };
    }

    if (r.includes("SHIPPER") || r.includes("CLIENT") || r.includes("NGO")) {
      return {
        platformId: "trucker-ye",
        actorType: "client",
        logisticsRole: r.includes("NGO") ? "ngo" : "shipper",
        userId: session.uid,
        displayName: r.includes("NGO") ? "منظمة شاحنة" : "شاحن / تاجر",
        displayRoleAr: r.includes("NGO") ? "منظمة شاحنة" : "شاحن / تاجر",
        displayRoleEn: r.includes("NGO") ? "NGO Shipper" : "Shipper",
        rawRole: r,
        locale,
        dialect,
        workspaceSlug: wsSlug,
        workspaceLabel: wsLabel,
        activeRoute,
        activeScreen: screen.key,
        activeScreenLabelAr: screen.ar,
        activeScreenLabelEn: screen.en,
        currency,
        allowedSubagents: ["teacher_ai", "freight_dispatch", "customs_corridors", "settlements"],
        canDraftDispatch: true,
        privacyScope: "client_self_only",
        badgeAr: `${r.includes("NGO") ? "منظمة" : "شاحن"} · ${wsLabel} · ${screen.ar}`,
        badgeEn: `${r.includes("NGO") ? "NGO Shipper" : "Shipper"} · ${wsLabel} · ${screen.en}`,
        serverVerified: true,
      };
    }

    return {
      platformId: "trucker-ye",
      actorType: "workspace_member",
      logisticsRole: r.includes("CUSTOMS") ? "customs_broker" : "carrier",
      userId: session.uid,
      displayName: "مشغّل لوجستي",
      displayRoleAr: r.includes("CUSTOMS") ? "مخلّص جمركي" : "مشغّل مساحة عمل",
      displayRoleEn: r.includes("CUSTOMS") ? "Customs Broker" : "Workspace Operator",
      rawRole: r,
      locale,
      dialect,
      workspaceSlug: wsSlug,
      workspaceLabel: wsLabel,
      activeRoute,
      activeScreen: screen.key,
      activeScreenLabelAr: screen.ar,
      activeScreenLabelEn: screen.en,
      currency,
      allowedSubagents: ["teacher_ai", "freight_dispatch", "customs_corridors", "carrier_shipper_onboarding", "settlements"],
      canDraftDispatch: true,
      privacyScope: "workspace_scoped",
      badgeAr: `${r.includes("CUSTOMS") ? "مخلّص جمركي" : "مشغّل"} · ${wsLabel} · ${screen.ar}`,
      badgeEn: `${r.includes("CUSTOMS") ? "Customs Broker" : "Operator"} · ${wsLabel} · ${screen.en}`,
      serverVerified: true,
    };
  }

  const wsLabel = hostSlug === "default" ? "Trucker OS" : hostSlug;
  return {
    platformId: "trucker-ye",
    actorType: "visitor",
    logisticsRole: "visitor",
    userId: null,
    displayName: locale === "ar" ? "زائر" : "Visitor",
    displayRoleAr: "زائر",
    displayRoleEn: "Visitor",
    rawRole: "VISITOR",
    locale,
    dialect,
    workspaceSlug: hostSlug,
    workspaceLabel: wsLabel,
    activeRoute,
    activeScreen: screen.key,
    activeScreenLabelAr: screen.ar,
    activeScreenLabelEn: screen.en,
    currency,
    allowedSubagents: ["teacher_ai", "carrier_shipper_onboarding"],
    canDraftDispatch: false,
    privacyScope: "public_only",
    badgeAr: `زائر · ${wsLabel} · ${screen.ar}`,
    badgeEn: `Visitor · ${wsLabel} · ${screen.en}`,
    serverVerified: true,
  };
}

const TEACHER_RE =
  /(?:علمني|علّمني|شرح|اشرح|كيف\s+أ|كيف\s+ا|خطوة\s+بخطوة|خطوات|دليل|معلم|المعلم|تدريب|تسجيل|معرض\s+الصور|فيديو|5\s*ميجا|15\s*ثان|مساحة\s+العمل|ويب\s*هوك|نطاق\s+مخصص|فك\s+ربط|عزل|teach|walkthrough|how\s+do\s+i|how\s+to|step[- ]?by[- ]?step|guide\s+me|tutorial|onboard|gallery|video|5\s*mb|15s|webhook|hmac|custom\s+domain|dns|isolation|unlink)/i;

export function classifyTruckerSubagent(
  message: string,
  envelope: TruckerContextEnvelope,
  explicit?: TruckerSubagentId
): TruckerSubagentId {
  const allowed = new Set(envelope.allowedSubagents);
  if (explicit && allowed.has(explicit)) return explicit;
  const lower = (message || "").toLowerCase();
  if (TEACHER_RE.test(message || "")) return "teacher_ai";
  if (/customs|corridor|manifest|border|port|جمرك|منفذ|ميناء|بيان\s+جمركي|ممر|الوديعة|شحن|عدن|المكلا/.test(lower)) {
    return allowed.has("customs_corridors") ? "customs_corridors" : "teacher_ai";
  }
  if (/pod|ebol|epod|escrow|settlement|invoice|payout|إثبات\s+التسليم|بوليصة|ضمان|تسوية|مستحق/.test(lower)) {
    return allowed.has("settlements") ? "settlements" : "teacher_ai";
  }
  if (/onboard|register|kyc|fleet\s+setup|تسجيل\s+شاحن|تسجيل\s+ناقل|توثيق\s+أسطول/.test(lower)) {
    return allowed.has("carrier_shipper_onboarding") ? "carrier_shipper_onboarding" : "teacher_ai";
  }
  if (/load|dispatch|truck|reefer|cold|freight|حمول|شاحن|إرسال|مبرد|تتبع/.test(lower)) {
    return allowed.has("freight_dispatch") ? "freight_dispatch" : "teacher_ai";
  }
  return "teacher_ai";
}

export function buildTruckerGroundedChips(
  envelope: TruckerContextEnvelope,
  accent: ArabicAccentId
): { followUpChips: TruckerFollowUpChip[]; actionChips: TruckerActionChip[] } {
  if (envelope.logisticsRole === "carrier") {
    return {
      followUpChips: [
        {
          labelAr: "جاهزية الممر والبيان الجمركي",
          labelEn: "Corridor & manifest check",
          promptAr: "افحص لي جاهزية الممر والبيان الجمركي لمنافذ عدن والوديعة وشحن قبل التحرك.",
          promptEn: "Run a corridor and manifest readiness check for Aden, Al-Wadiah, and Shahn crossings.",
          subagent: "customs_corridors",
        },
        {
          labelAr: "ملخص مستندات POD والضمان",
          labelEn: "POD & escrow summary",
          promptAr: "علّمني خطوة بخطوة رفع إثبات التسليم (ePOD) وصور/فيديو 15 ثانية لتحرير الضمان المالي.",
          promptEn: "Walk me step by step through uploading ePOD photos + 15s HD clip to release milestone escrow.",
          subagent: "settlements",
        },
        {
          labelAr: "إدارة الأسطول والحمولات المناسبة",
          labelEn: "Fleet & load matching",
          promptAr: "كيف أختار الحمولات المناسبة لأسطولي وأقدم عرض سعر مؤكد؟",
          promptEn: "How do I match loads to my trucks and submit a confirmed quote?",
          subagent: "freight_dispatch",
        },
      ],
      actionChips: [
        { id: "tr_car_loads", kind: "open_screen", labelAr: "فتح سوق الحمولات", labelEn: "Open Load Board", targetRoute: "/market" },
        { id: "tr_car_customs", kind: "open_screen", labelAr: "فتح بوابة الجمارك", labelEn: "Open Customs Portal", targetRoute: "/customs-portal" },
        { id: "tr_car_next", kind: "next_step", labelAr: "الخطوة التالية: توثيق ePOD", labelEn: "Next step: ePOD docs", promptAr: "علّمني خطوة بخطوة تجهيز بوليصة eBOL ورفع إثبات التسليم ePOD.", promptEn: "Teach me step by step how to prepare eBOL and upload ePOD proof." },
      ],
    };
  }

  if (envelope.logisticsRole === "shipper" || envelope.logisticsRole === "ngo") {
    return {
      followUpChips: [
        {
          labelAr: "تجهيز شحنة جديدة (بوابة تأكيد)",
          labelEn: "Draft new shipment",
          promptAr: "علّمني خطوة بخطوة نشر شحنة جديدة ومقارنة عروض الناقلين الموثقين قبل التأكيد.",
          promptEn: "Walk me step by step through posting a load and comparing verified carrier quotes before confirming.",
          subagent: "freight_dispatch",
        },
        {
          labelAr: "جاهزية الجمارك والممر المبرد",
          labelEn: "Customs & cold-chain check",
          promptAr: "ما هي متطلبات جاهزية الممر والبيان الجمركي للشحن المبرد أو الإغاثي؟",
          promptEn: "What corridor & manifest readiness documents are needed for reefer or NGO cargo?",
          subagent: "customs_corridors",
        },
        {
          labelAr: "حالة مستندات eBOL / ePOD والتسوية",
          labelEn: "POD & escrow settlement",
          promptAr: "كيف أراجع حالة مستندات التسليم (eBOL/ePOD) قبل اعتماد تحرير الدفعة من الضمان؟",
          promptEn: "How do I review eBOL/ePOD document status before releasing escrow payment?",
          subagent: "settlements",
        },
      ],
      actionChips: [
        { id: "tr_shp_mkt", kind: "open_screen", labelAr: "فتح سوق الحمولات", labelEn: "Open Load Board", targetRoute: "/market" },
        { id: "tr_shp_customs", kind: "open_screen", labelAr: "فتح بوابة الجمارك", labelEn: "Open Customs", targetRoute: "/customs-portal" },
        { id: "tr_shp_next", kind: "next_step", labelAr: "الخطوة التالية: قائمة البيان الجمركي", labelEn: "Next step: Manifest check", promptAr: "أعطني قائمة فحص جاهزية البيان الجمركي ومستندات الشحنة خطوة بخطوة.", promptEn: "Give me the step-by-step corridor & manifest readiness checklist." },
      ],
    };
  }

  // Visitor or Admin default
  return {
    followUpChips: [
      {
        labelAr: "جولة المعلم الذكي خطوة بخطوة",
        labelEn: "Teacher AI walkthrough",
        promptAr: "علّمني خطوة بخطوة كيف أبدأ على منصة Trucker OS كشاحن أو ناقل وأدير مساحة العمل.",
        promptEn: "Walk me step by step through starting on Trucker OS as a shipper or carrier.",
        subagent: "teacher_ai",
      },
      {
        labelAr: "جاهزية الممرات والبيان الجمركي",
        labelEn: "Corridor & manifest check",
        promptAr: "ما هي متطلبات جاهزية الممرات والبيان الجمركي عبر موانئ ومنافذ اليمن والخليج؟",
        promptEn: "Explain corridor and manifest readiness across Yemen and GCC ports/borders.",
        subagent: "customs_corridors",
      },
      accent === "msa"
        ? {
            labelAr: "تحدث باللهجة الصنعانية",
            labelEn: "Switch to Yemeni Arabic",
            promptAr: "كلّمني باللهجة الصنعانية واشرح لي كيف يعمل الضمان المالي وإثبات التسليم ePOD.",
            promptEn: "Explain milestone escrow & ePOD in Yemeni Sana'ani Arabic.",
            accentSwitch: "ye-sanaani",
            subagent: "teacher_ai",
          }
        : {
            labelAr: "حالة مستندات POD والضمان المالي",
            labelEn: "POD docs & escrow",
            promptAr: "اشرح لي ملخص حالة مستندات التسليم eBOL/ePOD وصور وفيديو 15 ثانية قبل التسوية.",
            promptEn: "Explain eBOL/ePOD document status summaries and 5 MB / 15s proof media before settlement.",
            subagent: "settlements",
          },
    ],
    actionChips: [
      { id: "tr_vis_mkt", kind: "open_screen", labelAr: "فتح سوق الحمولات", labelEn: "Open Load Board", targetRoute: "/market" },
      { id: "tr_vis_customs", kind: "open_screen", labelAr: "فتح بوابة الجمارك", labelEn: "Open Customs Portal", targetRoute: "/customs-portal" },
      { id: "tr_vis_next", kind: "next_step", labelAr: "الخطوة التالية: تسجيل ناقل أو شاحن", labelEn: "Next step: Onboarding", promptAr: "علّمني خطوة بخطوة تسجيل شاحن أو أسطول ناقل جديد وإعداد مساحة العمل.", promptEn: "Teach me step by step how to onboard a new shipper or carrier fleet." },
    ],
  };
}

export function buildTruckerTeacherReply(
  message: string,
  isAr: boolean,
  envelope: TruckerContextEnvelope,
  subagent: TruckerSubagentId
): {
  reply: string;
  subagent: TruckerSubagentId;
  subagentLabelAr: string;
  subagentLabelEn: string;
  followUpChips: TruckerFollowUpChip[];
  actionChips: TruckerActionChip[];
  executionTrace: TruckerExecutionTrace;
} {
  const lower = (message || "").toLowerCase();
  const isYe = envelope.dialect !== "msa";
  const openerAr = isYe ? "حياك الله يا غالي، نمشي فيها خطوة بخطوة:" : "أهلاً بك، لنمشِ فيها معاً خطوة بخطوة:";
  const subMeta = TRUCKER_SUBAGENTS[subagent];
  const { followUpChips, actionChips } = buildTruckerGroundedChips(envelope, envelope.dialect);

  let reply = "";
  let intent = `trucker_${subagent}`;

  if (/webhook|hmac|custom\s+domain|dns|unlink|isolation|ويب\s*هوك|نطاق\s+مخصص|فك\s+ربط|عزل/.test(lower)) {
    reply = isAr
      ? `${openerAr}\n\n**دليل المعلم الذكي — الويب هوك والنطاق المخصص والعزل الصارم (${envelope.workspaceLabel}):**\n1. **الويب هوك (Webhooks):** افتح **الملف الشخصي ← الويب هوك والنطاقات** (\`/settings/workspace\`) وأضف رابط HTTPS عام (يتم رفض localhost والعناوين الخاصة تلقائياً لحماية SSRF)، واحفظ مفتاح التوقيع **HMAC-SHA256** (\`X-Platform-Signature\`)، ثم استخدم **اختبار** وإعادة المحاولة.\n2. **ربط وفك ربط النطاق المخصص:** اربط نطاق شركتك وأضف سجلات \`CNAME\` / \`A\` و \`TXT\` (\`_trucker-verify\`) واضغط **فحص DNS**، مع إمكانية فك الربط بأمان وحماية نطاقات \`trucker-ye.online\` الأساسية.\n3. **العزل الصارم والتدقيق:** نقاط الويب هوك والأسرار محجوبة بـ \`403 Forbidden\` عن المدير العام للمنصة وتُوثّق في سجل التدقيق.\n\n*ملاحظة: الإرشاد للقراءة فقط ولا يعدّل أي إعدادات تلقائياً.*`
      : `Here is your **Teacher AI** walkthrough for **Webhooks, Custom Domains & Isolation** (${envelope.workspaceLabel}):\n\n1. **Workspace Webhooks:** Open **User Profile → Webhooks & Domains** (\`/settings/workspace\`), register a public HTTPS URL (SSRF protection blocks localhost/private IPs), copy the one-time **HMAC-SHA256** signing secret (\`X-Platform-Signature\`), and use **Test** / **Retry**.\n2. **Custom Domain Link / Unlink:** Link your hostname, add \`CNAME\` / \`A\` and \`_trucker-verify\` \`TXT\` records, click **Verify DNS**, and track \`PENDING_DNS\` → \`VERIFIED\` / \`SSL_PENDING\`. Primary \`trucker-ye.online\` domains are protected from unlink.\n3. **Strict Isolation & Audit Trail:** Super Admin receives \`403 Forbidden\` on workspace webhooks, secrets, and domains; all actions are logged.\n\n*Note: Guidance is read-only and never auto-commits mutations.*`;
    intent = "teacher_webhooks_domains_isolation";
  } else if (subagent === "customs_corridors" || /جمرك|منفذ|بيان|ممر|customs|manifest|corridor/.test(lower)) {
    reply = isAr
      ? `${openerAr}\n\n**فحص جاهزية الممر والبيان الجمركي (${envelope.workspaceLabel}):**\n1. **مستندات العبور الأساسية:** الفاتورة التجارية، قائمة التعبئة، بوليصة الشحن (\`eBOL\`)، ورقم البيان الجمركي للمنفذ (عدن، المكلا، الوديعة، شحن).\n2. **الشحنات الخاصة والمبردة:** تأكد من شهادة السلسلة المبردة (Reefer) أو تصريح المنظمة الإغاثية قبل انطلاق الشاحنة.\n3. **تنسيق المخلّص والناقل:** راجع حالة الختم الجمركي وأوقات الانتظار المتوقعة قبل اعتماد أمر الإرسال.\n\n*تنبيه: الإرشادات تشغيلية — تأكد دائماً من المتطلبات التنظيمية والرسوم مع المخلّص الجمركي المرخّص.*`
      : `Here is your **Corridor & Manifest Readiness Checklist** for **${envelope.workspaceLabel}**:\n\n1. **Core Crossing Pack:** Commercial invoice, packing list, \`eBOL\`, and customs manifest reference for Aden, Mukalla, Al-Wadiah, or Shahn.\n2. **Cold-Chain / NGO Permits:** Verify reefer temperature logs or humanitarian corridor clearances prior to dispatch.\n3. **Broker Coordination:** Confirm seal numbers and border slot windows before releasing dispatch.\n\n*Note: Operational guidance only — confirm final tariffs and border rules with your licensed customs broker.*`;
    intent = "corridor_manifest_readiness";
  } else if (subagent === "settlements" || /pod|epod|ebol|escrow|ضمان|تسوية|بوليصة|فيديو|15\s*ثان|5\s*ميجا/.test(lower)) {
    reply = isAr
      ? `${openerAr}\n\n**ملخص حالة مستندات التسليم (eBOL / ePOD) والضمان المالي:**\n1. **توثيق التحميل والتسليم:** التقط صوراً واضحة للبوليصة والأختام ومقطع فيديو مضغوط (**حتى 5 ميجابايت / 15 ثانية HD-first**) لحالة الحمولة.\n2. **مطابقة حالة المستندات:** يظهر لكل شحنة حالة \`eBOL\` و\`ePOD\` والموافقة المرحلية قبل تحرير أي مبلغ.\n3. **بوابة التأكيد المالية:** لا يتم تحرير الضمان أو ترحيل التسوية (\`${envelope.currency}\` / SAR / YER) تلقائياً أبداً — يلزم تأكيدك الصريح أولاً.\n\nتحب نراجع خطوات **جاهزية الممر** أم نفتح **سوق الحمولات**؟`
      : `Here is your **POD / Document Status & Escrow Settlement Walkthrough**:\n\n1. **Visual Proof Pack:** Capture sharp \`eBOL\`/\`ePOD\` seal photos plus a compressed **5 MB / 15s HD-first** cargo inspection clip.\n2. **Document Readiness Summary:** Verify signed delivery receipt, seal match, and zero open damage claims.\n3. **Confirmation-Gated Escrow:** Settlements in \`${envelope.currency}\` / SAR / YER never auto-commit — explicit user confirmation is always required.\n\nShall we check **Corridor Readiness** or open the **Load Board** next?`;
    intent = "pod_settlement_walkthrough";
  } else if (subagent === "carrier_shipper_onboarding" || /تسجيل|ناقل|شاحن|أسطول|onboard|register|kyc/.test(lower)) {
    reply = isAr
      ? `${openerAr}\n\n**دليل المعلم الذكي — تسجيل الناقلين والشاحنين وإعداد مساحة العمل (\`<slug>\`):**\n1. **اختر دورك الدقيق:** صلاحيات **الناقل/الأسطول** (إدارة الشاحنات، عروض النقل، رفع \`ePOD\`) مفصولة عن صلاحيات **الشاحن/المنظمة** (نشر الحمولات، مقارنة العروض، اعتماد التسوية).\n2. **توثيق الملف والمركبات:** أضف بيانات السجل أو رخصة الشاحنة وصور المركبة ومعرض الوسائط (**5 MB / 15s HD**).\n3. **تجهيز العملات والممرات:** فعّل عملات التسوية (\`USD / SAR / YER\`) والمحافظات والممرات الخليجية التي تعمل عليها.\n\nهل تريد البدء كـ **شاحن** أم **ناقل / مالك أسطول**؟`
      : `Let's walk through **Carrier vs. Shipper Onboarding** & workspace setup (\`<slug>\`):\n\n1. **Role-Scoped Workspace:** **Carrier/Fleet** actions (truck registry, load bidding, \`ePOD\` upload) are cleanly separated from **Shipper/NGO** actions (load posting, quote comparison, escrow approval).\n2. **Fleet & KYC Verification:** Upload registration documents, vehicle photos, and **5 MB / 15s HD-first** inspection media.\n3. **Corridors & Currencies:** Enable \`USD / SAR / YER\` settlement preferences and active Yemen/GCC corridors.\n\nAre you onboarding as a **Shipper** or a **Carrier / Fleet Owner**?`;
    intent = "carrier_shipper_onboarding_guide";
  } else {
    reply = isAr
      ? `${openerAr}\n\n**خارطة المعلم الذكي في Trucker OS (${envelope.displayRoleAr} · ${envelope.workspaceLabel}):**\n1. **الشحن والإرسال حسب الدور:** إجراءات مخصصة للشاحنين (نشر حمولات ومقارنة عروض) وللناقلين (عروض النقل وإثبات التسليم).\n2. **الجمارك والممرات:** فحص جاهزية البيان الجمركي والممرات المبردة عبر موانئ ومنافذ اليمن والخليج.\n3. **مستندات POD والضمان المالي:** توثيق بالصور وفيديو **5 MB / 15s HD** مع بوابة تأكيد قبل أي التزام مالي.\n\nأي خطوة تحب نطبقها معاً الآن؟`
      : `Welcome! Here is your role-tailored **Teacher AI** guide on **Trucker OS** (${envelope.displayRoleEn} · ${envelope.workspaceLabel}):\n\n1. **Role-Scoped Freight & Dispatch:** Tailored tools for Shippers (post loads, compare quotes) and Carriers (bid, dispatch, upload \`ePOD\`).\n2. **Customs & Corridors:** Manifest & crossing readiness checks across Yemen and GCC corridors.\n3. **POD Proofs & Confirmation-Gated Escrow:** Multi-image + **5 MB / 15s HD** proofs with mandatory confirmation before any financial release.\n\nWhich workflow shall we walk through first?`;
    intent = "teacher_trucker_overview";
  }

  return {
    reply,
    subagent,
    subagentLabelAr: subMeta.labelAr,
    subagentLabelEn: subMeta.labelEn,
    followUpChips: followUpChips.slice(0, 3),
    actionChips: actionChips.slice(0, 3),
    executionTrace: {
      intent,
      subagent,
      subagentLabelAr: subMeta.labelAr,
      subagentLabelEn: subMeta.labelEn,
      targetRouteOrModal: envelope.activeRoute,
      parameters: { logisticsRole: envelope.logisticsRole, currency: envelope.currency, accent: envelope.dialect },
      safetyTier: subagent === "teacher_ai" ? "guided_walkthrough" : "read_only",
      identityScope: `${envelope.displayRoleEn} (${envelope.actorType})`,
      workspaceScope: `${envelope.workspaceLabel} · ${envelope.activeScreen}`,
    },
  };
}

export function isTruckerTeacherPrompt(message: string): boolean {
  return TEACHER_RE.test(message || "");
}
