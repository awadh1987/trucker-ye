import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/adminRbac";

const globalAiRl = globalThis as unknown as {
  __truckerAiChatRateLimit?: Map<string, number[]>;
};

function checkAiRateLimit(key: string, maxPerMin: number): boolean {
  if (!globalAiRl.__truckerAiChatRateLimit) {
    globalAiRl.__truckerAiChatRateLimit = new Map<string, number[]>();
  }
  const map = globalAiRl.__truckerAiChatRateLimit;
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (map.get(key) || []).filter((ts) => ts >= windowStart);
  if (recent.length >= maxPerMin) {
    map.set(key, recent);
    return false;
  }
  recent.push(now);
  map.set(key, recent);
  return true;
}
import {
  buildTruckerGroundedChips,
  buildTruckerTeacherReply,
  classifyTruckerSubagent,
  isTruckerTeacherPrompt,
  normalizeAccent,
  resolveTruckerContextEnvelope,
  TRUCKER_SUBAGENTS,
  type ArabicAccentId,
  type TruckerSubagentId,
} from "@/lib/aiContextEnvelope";

export const dynamic = "force-dynamic";

const ACCENT_HINTS: Record<ArabicAccentId, string> = {
  msa: "Use warm, clear, modern Arabic (فصحى معاصرة ودودة) when replying in Arabic.",
  "ye-sanaani":
    "Naturally weave in light, warm, business-appropriate Sana'ani Yemeni phrasing (حياك الله، أبشر، تمام، مافيش مشكلة) while keeping freight, customs, and corridor details crystal clear.",
  "ye-adeni":
    "Naturally weave in light, friendly Adeni Yemeni phrasing (أهلاً بك، ولا يهمك، عال العال، حاضر) while keeping shipping and port logistics details clear.",
  "ye-hadhrami":
    "Naturally weave in light, warm, courteous Hadhrami Yemeni phrasing (حياك الله، على راسي، أبشر بالخير، طيب) while keeping all freight details clear.",
  "ye-taizzi":
    "Naturally weave in light, approachable Ta'izzi Yemeni phrasing (أهلاً وسهلاً، تمام، من عيوني، خطوة بخطوة) while keeping all details clear.",
};

interface TruckerConfirmationGate {
  required: boolean;
  intent: string;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  targetRoute: string;
  safetyTier: "confirmation_required";
  fields: Array<{ labelAr: string; labelEn: string; value: string }>;
}

const WRITE_GATE_RULES: Array<{
  intent: string;
  pattern: RegExp;
  titleAr: string;
  titleEn: string;
  targetRoute: string;
}> = [
  {
    intent: "escrow_or_settlement_release",
    pattern:
      /(?:حرّر|حرر|اعتمد|صرف|إطلاق|اطلاق)\s+(?:الضمان|التسوية|الدفعة|المستحقات)|(?:release|approve|commit|settle)\s+(?:the\s+)?(?:escrow|milestone|settlement|payout)/i,
    titleAr: "بوابة تأكيد تحرير الضمان والتسوية المالية",
    titleEn: "Escrow Release & Milestone Settlement Confirmation Gate",
    targetRoute: "/shipper",
  },
  {
    intent: "dispatch_or_load_mutation",
    pattern:
      /(?:إسناد|اسناد|توجيه|ألغِ|الغِ|احذف|أنشئ|انشئ|ترحيل)\s+(?:الشحنة|شحنة|رحلة|أمر\s*تشغيل|سائق)|(?:dispatch|assign|cancel|delete|create)\s+(?:a\s+|the\s+)?(?:load|shipment|trip|carrier|driver)/i,
    titleAr: "بوابة تأكيد إسناد وتعديل الشحنات والتشغيل",
    titleEn: "Freight Dispatch & Load Mutation Confirmation Gate",
    targetRoute: "/carrier",
  },
  {
    intent: "workspace_webhook_mutation",
    pattern:
      /(?:أنشئ|انشئ|احذف|دوّر|دور|حدّث|حدث)\s+(?:ويب\s*هوك|مفتاح\s*الويب|webhook)|(?:create|delete|rotate|disable|update)\s+(?:a\s+|the\s+)?webhook/i,
    titleAr: "بوابة تأكيد إعدادات الويب هوك (HMAC)",
    titleEn: "Workspace Webhook (HMAC) Confirmation Gate",
    targetRoute: "/account",
  },
  {
    intent: "custom_domain_mutation",
    pattern:
      /(?:اربط|فك\s*ربط|احذف|فعّل|فعل)\s+(?:نطاق|دومين)|(?:link|unlink|remove|activate|verify)\s+(?:a\s+|the\s+)?(?:custom\s+)?domain/i,
    titleAr: "بوابة تأكيد ربط أو فك ربط النطاق المخصص",
    titleEn: "Custom Domain Link / Unlink Confirmation Gate",
    targetRoute: "/account",
  },
];

function detectTruckerConfirmationGate(
  message: string,
  envelope: Awaited<ReturnType<typeof resolveTruckerContextEnvelope>>
): TruckerConfirmationGate | null {
  const cleaned = message.trim();
  if (!cleaned) return null;
  for (const rule of WRITE_GATE_RULES) {
    if (rule.pattern.test(cleaned)) {
      return {
        required: true,
        intent: rule.intent,
        titleAr: rule.titleAr,
        titleEn: rule.titleEn,
        summaryAr: `تم رصد أمر تشغيل/تعديل حساس داخل (${envelope.workspaceLabel}): «${cleaned.slice(0, 140)}». لن يتم تحرير الضمان أو تعديل الشحنة أو إعدادات الويب هوك/النطاق تلقائياً قبل تأكيدك الصريح.`,
        summaryEn: `Detected sensitive write/operational command in (${envelope.workspaceLabel}): "${cleaned.slice(0, 140)}". No escrow release, dispatch mutation, webhook, or custom domain change will be committed without your explicit confirmation.`,
        targetRoute: rule.targetRoute,
        safetyTier: "confirmation_required",
        fields: [
          { labelAr: "الأمر المستخرج", labelEn: "Extracted Intent", value: rule.intent },
          { labelAr: "مساحة العمل", labelEn: "Workspace", value: envelope.workspaceLabel },
          { labelAr: "الدور", labelEn: "Role", value: envelope.displayRoleEn },
        ],
      };
    }
  }
  return null;
}

const stripMarkdown = (text: string): string =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 950);

export async function POST(req: NextRequest) {
  try {
    const authUser = getRequestUser(req);
    const clientIp =
      (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    const rlKey = authUser ? `u:${authUser.id}` : `ip:${clientIp}`;
    const rlMax = authUser ? 60 : 15;
    if (!checkAiRateLimit(rlKey, rlMax)) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Please wait before sending more AI requests." },
        { status: 429 }
      );
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
    if (rawAttachments.length > 0 && !authUser) {
      return NextResponse.json(
        { error: "Authentication is required to analyze uploaded documents or images." },
        { status: 401 }
      );
    }
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const message = String(body.message ?? "").trim().slice(0, 2500);
    const uiLang: "ar" | "en" = body.uiLang === "en" ? "en" : "ar";
    const accent = normalizeAccent(body.voiceAccent ?? body.dialect ?? "ye-sanaani");
    const slangHint = String(body.slangHint ?? "").trim().slice(0, 400);
    const teacherMode = body.teacherMode === true || body.subagent === "teacher_ai";
    const requestedSub =
      typeof body.subagent === "string" && body.subagent in TRUCKER_SUBAGENTS
        ? (body.subagent as TruckerSubagentId)
        : undefined;

    const hasAr = /[\u0600-\u06FF]/.test(message);
    const hasEn = /[A-Za-z]/.test(message);
    const isAr = hasAr ? true : hasEn ? false : uiLang === "ar";

    const envelope = await resolveTruckerContextEnvelope(req, {
      route: typeof body.activeRoute === "string" ? body.activeRoute : "/",
      locale: isAr ? "ar" : "en",
      accent,
      currency: typeof body.currency === "string" ? body.currency : "USD",
    });

    const activeSub = classifyTruckerSubagent(
      message,
      envelope,
      teacherMode ? "teacher_ai" : requestedSub
    );
    const subMeta = TRUCKER_SUBAGENTS[activeSub];
    const { followUpChips, actionChips } = buildTruckerGroundedChips(envelope, accent);
    const confirmationGate = detectTruckerConfirmationGate(message, envelope);

    // RBAC guard against unauthenticated dispatch/escrow mutations
    if (
      /(?:حرّر\s+الضمان|اعتماد\s+التسوية|احذف\s+الشحنة|release\s+escrow|commit\s+settlement|delete\s+load)/i.test(
        message
      ) &&
      !envelope.canDraftDispatch
    ) {
      const reply = isAr
        ? `هذا الإجراء يتطلب تسجيل الدخول بحساب شاحن أو ناقل موثق داخل **${envelope.workspaceLabel}**. كـ **زائر** أستطيع إرشادك عبر **المعلم الذكي** حول التسجيل، جاهزية الممرات، والضمان المالي.`
        : `That action requires signing in as a verified Shipper or Carrier on **${envelope.workspaceLabel}**. As a **Visitor**, I can walk you through onboarding, corridor readiness, and milestone escrow via **Teacher AI**.`;
      return NextResponse.json({
        reply,
        speechFriendlyReply: stripMarkdown(reply),
        subagent: "teacher_ai",
        subagentLabelAr: TRUCKER_SUBAGENTS.teacher_ai.labelAr,
        subagentLabelEn: TRUCKER_SUBAGENTS.teacher_ai.labelEn,
        followUpChips: followUpChips.slice(0, 3),
        actionChips: actionChips.slice(0, 3),
        executionTrace: {
          intent: "rbac_scope_guard",
          subagent: "teacher_ai",
          subagentLabelAr: TRUCKER_SUBAGENTS.teacher_ai.labelAr,
          subagentLabelEn: TRUCKER_SUBAGENTS.teacher_ai.labelEn,
          targetRouteOrModal: envelope.activeRoute,
          parameters: { allowed: false },
          safetyTier: "restricted_denied",
          identityScope: `${envelope.displayRoleEn} (${envelope.actorType})`,
          workspaceScope: `${envelope.workspaceLabel} · ${envelope.activeScreen}`,
        },
        contextEnvelope: envelope,
        ...(confirmationGate ? { confirmationGate } : {}),
      });
    }

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    const deterministic = buildTruckerTeacherReply(message, isAr, envelope, activeSub);
    if ((teacherMode || isTruckerTeacherPrompt(message)) && (!apiKey || message.length < 180)) {
      return NextResponse.json({
        ...deterministic,
        speechFriendlyReply: stripMarkdown(deterministic.reply),
        executionTrace: {
          ...deterministic.executionTrace,
          ...(confirmationGate ? { intent: confirmationGate.intent, safetyTier: "confirmation_required" } : {}),
        },
        contextEnvelope: envelope,
        ...(confirmationGate ? { confirmationGate } : {}),
      });
    }

    if (!apiKey) {
      return NextResponse.json({
        ...deterministic,
        speechFriendlyReply: stripMarkdown(deterministic.reply),
        executionTrace: {
          ...deterministic.executionTrace,
          ...(confirmationGate ? { intent: confirmationGate.intent, safetyTier: "confirmation_required" } : {}),
        },
        contextEnvelope: envelope,
        ...(confirmationGate ? { confirmationGate } : {}),
      });
    }

    const accentGuide = `${ACCENT_HINTS[accent]} ${slangHint}`.trim();
    const systemPrompt = `You are the unified, warm, collaborator-style AI Assistant & **Teacher AI (المعلم الذكي)** for **Trucker OS (trucker-ye.online)** — Yemen & GCC Freight Dispatch, Cold-Chain/Reefer, Customs Corridors, Carrier/Shipper Onboarding, and Milestone Escrow Settlements.

=== VERIFIED SERVER CONTEXT ENVELOPE ===
- Actor Type: ${envelope.actorType} | Logistics Role: ${envelope.logisticsRole} (${envelope.displayRoleEn} / ${envelope.displayRoleAr})
- Workspace: ${envelope.workspaceLabel} (NEVER expose the word "tenant"; use "Workspace" / "مساحة العمل")
- Active Route / Screen: ${envelope.activeRoute} (${envelope.activeScreenLabelEn} / ${envelope.activeScreenLabelAr})
- Active Subagent: ${activeSub} (${subMeta.labelEn} / ${subMeta.labelAr})
- Currency: ${envelope.currency}

=== DOMAIN BEST PRACTICES ===
- Corridor & manifest readiness checks across Aden, Mukalla, Al-Wadiah, Shahn, and GCC routes.
- eBOL / ePOD document status summaries + multi-image & 5 MB / 15s HD-first cargo proof guidance.
- Strictly honor carrier vs. shipper role-scoped actions, and NEVER auto-commit escrow releases or dispatch mutations without explicit user confirmation.
- Teacher AI tone: warm, grounded collaborator check-ins with clear numbered steps.

=== RULES ===
1. Reply in the user's language (Arabic or English). ${accentGuide}
2. NEVER repeat a canned welcome greeting mid-conversation.
3. Return ONLY valid JSON:
{
  "reply": "Markdown-formatted natural response",
  "speechFriendlyReply": "Plain-text spoken version without markdown symbols",
  "intent": "short_snake_case_intent",
  "followUpChips": [
    {"labelEn": "2-5 word chip", "labelAr": "نص مختصر", "promptEn": "Follow-up in English", "promptAr": "سؤال متابعة بالعربية"}
  ]
}`;

    const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
    for (const turn of rawHistory.slice(-12)) {
      if (!turn || typeof turn !== "object") continue;
      const t = turn as Record<string, unknown>;
      const txt = String(t.text ?? t.content ?? "").trim().slice(0, 1500);
      if (!txt) continue;
      const role = t.role === "assistant" || t.role === "model" ? "model" : "user";
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts.push({ text: txt });
      } else {
        contents.push({ role, parts: [{ text: txt }] });
      }
    }
    if (contents.length > 0 && contents[0].role === "model") contents.shift();

    const currentParts: Array<Record<string, unknown>> = [
      {
        text:
          message ||
          (isAr
            ? "يرجى تحليل المستند أو الصورة المرفقة وتقديم ملخص عملي."
            : "Please analyze the attached freight document or photo."),
      },
    ];
    const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 2) : [];
    for (const att of attachments) {
      if (!att || typeof att !== "object") continue;
      const dataUrl = String((att as Record<string, unknown>).dataUrl ?? "");
      const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,(.+)$/);
      if (m && m[2].length < 7_000_000) {
        currentParts.push({ inlineData: { mimeType: m[1], data: m[2] } });
      }
    }
    if (contents.length > 0 && contents[contents.length - 1].role === "user") {
      contents[contents.length - 1].parts.push(...currentParts);
    } else {
      contents.push({ role: "user", parts: currentParts });
    }

    const chatModel = (process.env.TRUCKER_GEMINI_CHAT_MODEL || "").trim() || "gemini-2.5-flash";
    for (const model of [chatModel]) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              generationConfig: {
                responseMimeType: "application/json",
                temperature: 0.6,
                maxOutputTokens: 900,
              },
            }),
            signal: AbortSignal.timeout(15000),
          }
        );
        if (!resp.ok) continue;
        const raw = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        let rawText = (raw.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || "")
          .join("")
          .trim();
        if (!rawText) continue;
        if (rawText.startsWith("```")) {
          rawText = rawText.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
        }
        const parsed = JSON.parse(rawText) as {
          reply?: string;
          speechFriendlyReply?: string;
          intent?: string;
          followUpChips?: Array<{ labelEn: string; labelAr: string; promptEn: string; promptAr: string }>;
        };
        if (parsed.reply && parsed.reply.trim()) {
          const chips = Array.isArray(parsed.followUpChips)
            ? parsed.followUpChips.filter((c) => c && (c.labelEn || c.labelAr)).slice(0, 3)
            : [];
          return NextResponse.json({
            reply: parsed.reply.trim(),
            speechFriendlyReply: parsed.speechFriendlyReply?.trim() || stripMarkdown(parsed.reply),
            subagent: activeSub,
            subagentLabelAr: subMeta.labelAr,
            subagentLabelEn: subMeta.labelEn,
            followUpChips: chips.length >= 2 ? chips : followUpChips.slice(0, 3),
            actionChips: actionChips.slice(0, 3),
            executionTrace: {
              intent: confirmationGate ? confirmationGate.intent : String(parsed.intent || activeSub).slice(0, 64),
              subagent: activeSub,
              subagentLabelAr: subMeta.labelAr,
              subagentLabelEn: subMeta.labelEn,
              targetRouteOrModal: confirmationGate ? confirmationGate.targetRoute : envelope.activeRoute,
              parameters: { model, accent, logisticsRole: envelope.logisticsRole, confirmationRequired: Boolean(confirmationGate) },
              safetyTier: confirmationGate
                ? "confirmation_required"
                : activeSub === "teacher_ai"
                ? "guided_walkthrough"
                : "read_only",
              identityScope: `${envelope.displayRoleEn} (${envelope.actorType})`,
              workspaceScope: `${envelope.workspaceLabel} · ${envelope.activeScreen}`,
            },
            contextEnvelope: envelope,
            ...(confirmationGate ? { confirmationGate } : {}),
          });
        }
      } catch {
        continue;
      }
    }

    return NextResponse.json({
      ...deterministic,
      speechFriendlyReply: stripMarkdown(deterministic.reply),
      executionTrace: {
        ...deterministic.executionTrace,
        ...(confirmationGate ? { intent: confirmationGate.intent, safetyTier: "confirmation_required" } : {}),
      },
      contextEnvelope: envelope,
      ...(confirmationGate ? { confirmationGate } : {}),
    });
  } catch (err) {
    console.error("POST /api/ai/concierge-chat error:", err);
    return NextResponse.json({
      reply: "أهلاً بك في المساعد الذكي لمنصة **Trucker OS**. حدث تعثر مؤقت — أعد المحاولة الآن.",
      followUpChips: [],
      actionChips: [],
    });
  }
}
