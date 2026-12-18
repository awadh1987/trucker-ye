import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type AccentId = "msa" | "ye-sanaani" | "ye-adeni" | "ye-hadhrami" | "ye-taizzi";

const ACCENT_HINTS: Record<AccentId, string> = {
  msa: "Use warm, clear, modern Arabic (فصحى معاصرة ودودة) when replying in Arabic.",
  "ye-sanaani":
    "When replying in Arabic, naturally weave in light, warm, business-appropriate Sana'ani Yemeni phrasing (e.g., حياك الله، أبشر، تمام، مافيش مشكلة) while keeping freight, customs, and corridor details crystal clear.",
  "ye-adeni":
    "When replying in Arabic, naturally weave in light, friendly, business-appropriate Adeni Yemeni phrasing (e.g., أهلاً بك، ولا يهمك، عال العال، حاضر) while keeping shipping and port logistics details clear.",
  "ye-hadhrami":
    "When replying in Arabic, naturally weave in light, warm, courteous Hadhrami Yemeni phrasing (e.g., حياك الله، على راسي، أبشر بالخير، طيب) while keeping all freight details clear.",
  "ye-taizzi":
    "When replying in Arabic, naturally weave in light, approachable, business-appropriate Ta'izzi Yemeni phrasing (e.g., أهلاً وسهلاً، تمام، من عيوني، خطوة بخطوة) while keeping all details clear.",
};

interface FollowUpChip {
  labelEn: string;
  labelAr: string;
  promptEn: string;
  promptAr: string;
}

const stripMarkdown = (text: string): string =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 950);

const defaultFollowUps = (accent: AccentId): FollowUpChip[] => [
  {
    labelEn: "Post a load / ship cargo",
    labelAr: "شحن بضاعة أو طلب شاحنة",
    promptEn: "How do shippers post a load and book verified trucks on Trucker OS across Yemen and the GCC?",
    promptAr: "كيف أنشر شحنة وأحجز شاحنة موثقة عبر تراكر أُو إس داخل اليمن والخليج؟",
  },
  {
    labelEn: "Cold-chain & customs",
    labelAr: "التبريد والتخليص الجمركي",
    promptEn: "Explain reefer/cold-chain freight, customs portals, and NGO humanitarian corridors on Trucker OS.",
    promptAr: "اشرح لي النقل المبرد وبوابة التخليص الجمركي وممرات المنظمات على المنصة.",
  },
  accent === "msa"
    ? {
        labelEn: "Ask in Yemeni Arabic",
        labelAr: "تحدث باللهجة اليمنية",
        promptEn: "كلّمني باللهجة اليمنية واشرح لي كيف تعمل منصة تراكر أُو إس للشاحنات والبضائع.",
        promptAr: "كلّمني باللهجة اليمنية واشرح لي كيف تعمل منصة تراكر أُو إس للشاحنات والبضائع.",
      }
    : {
        labelEn: "Escrow & settlement",
        labelAr: "الضمان المالي والتسوية",
        promptEn: "How does milestone escrow and multi-currency USD/SAR/YER settlement work?",
        promptAr: "كيف يعمل الضمان المالي للمراحل والتسوية بالدولار والسعودي والريال اليمني؟",
      },
];

function buildFallbackReply(
  userText: string,
  isAr: boolean,
  accent: AccentId,
  turnCount: number
) {
  const lower = userText.toLowerCase();
  if (/reefer|cold|customs|ngo|port|border|مبرد|تبريد|جمرك|منظم|ميناء|منفذ/.test(lower)) {
    const reply = isAr
      ? "تدعم **Trucker OS (تراكر أُو إس)** عمليات الشحن المتخصصة عبر اليمن والخليج:\n\n- **النقل المبرد (Cold-Chain / Reefer):** شاحنات مبردة للأدوية والأغذية مع تتبع مسار حي.\n- **بوابة التخليص الجمركي:** تنسيق مستندات الموانئ والمنافذ البرية (عدن، المكلا، الوديعة، شحن).\n- **بوابة المنظمات (NGO Portal):** توثيق رحلات الإغاثة وإثبات التسليم المرحلي.\n\n*تنبيه: هذه معلومات إرشادية فقط — يُرجى تأكيد الأسعار والأنظمة الجمركية وأوقات العبور مع الناقل والمخلّص المرخّص.*"
      : "**Trucker OS** supports specialized freight corridors across Yemen and the GCC:\n\n- **Cold-Chain & Reefer:** Temperature-controlled trucks for food and pharma with live tracking.\n- **Customs Portal:** Structured border and port documentation workflows (Aden, Mukalla, Al-Wadiah, Shahn).\n- **NGO & Humanitarian Portal:** Milestone verification and proof-of-delivery tracking.\n\n*Note: Dispatch guidance is informational only — confirm rates, customs rules, and transit SLAs directly with licensed carriers and brokers.*";
    return {
      reply,
      speechFriendlyReply: stripMarkdown(reply),
      followUpChips: defaultFollowUps(accent),
    };
  }
  if (/load|ship|truck|fleet|driver|escrow|شحن|شاحن|سائق|أسطول|ضمان|حمولة/.test(lower)) {
    const reply = isAr
      ? "البدء عبر **Trucker OS** بسيط سواء كنت شاحناً أو صاحب أسطول:\n\n- **للشاحنين والتجار:** انشر تفاصيل الحمولة والمسار ونوع الشاحنة، وقارن عروض الناقلين الموثقين.\n- **لملاك الشاحنات والسائقين:** سجّل شاحنتك واستقبل طلبات الحمولات مع ضمان مالي مرحلي (Milestone Escrow).\n- **تسوية متعددة العملات:** تسعير وتسوية بـ **USD / SAR / YER** (عدن وصنعاء) وتتبع GPS مباشر.\n\nهل تبحث عن نقل حمولة الآن أم تسجيل شاحنة/أسطول؟"
      : "Getting started on **Trucker OS** works seamlessly for both shippers and carriers:\n\n- **For Shippers:** Post your cargo weight, route, and truck type to compare verified carrier quotes.\n- **For Truckers & Fleets:** Register your trucks, accept loads, and get protected by **Milestone Escrow**.\n- **Multi-Currency & Live GPS:** Track shipments live with **USD / SAR / YER** settlement support.\n\nAre you looking to ship cargo today or register a truck/fleet?";
    return {
      reply,
      speechFriendlyReply: stripMarkdown(reply),
      followUpChips: defaultFollowUps(accent),
    };
  }
  if (turnCount > 0) {
    const reply = isAr
      ? `فهمت سؤالك حول **${userText.slice(0, 60)}**.\n\nأقدر أساعدك داخل **Trucker OS** في **نشر الحمولات وحجز الشاحنات**، أو **المسارات المبردة والجمركية**، أو **الضمان المالي وتسوية USD/SAR/YER**. أخبرني بالمسار أو نوع الشحنة لأعطيك الخطوات الدقيقة.`
      : `Got it — for **${userText.slice(0, 60)}**, I can guide you on **load booking & dispatch**, **Yemen–GCC customs & cold-chain routes**, or **milestone escrow & fleet onboarding** on **Trucker OS**. Tell me your origin, destination, or cargo type and I'll tailor the next steps.`;
    return {
      reply,
      speechFriendlyReply: stripMarkdown(reply),
      followUpChips: defaultFollowUps(accent),
    };
  }
  const greetAr =
    accent !== "msa"
      ? "حياك الله يا غالي! أهلاً بك في المساعد الذكي لمنصة **تراكر أُو إس (Trucker OS)**."
      : "أهلاً بك! أنا المساعد الذكي لمنصة **تراكر أُو إس (Trucker OS)** للشحن والنقل عبر اليمن والخليج.";
  const reply = isAr
    ? `${greetAr}\n\nأقدر أساعدك في:\n- **نشر حمولات وحجز شاحنات موثقة** عبر المحافظات الـ 22 والخليج\n- **النقل المبرد، بوابة الجمارك، وبوابة المنظمات**\n- **التتبع الحي والضمان المالي المرحلي** بعملات USD/SAR/YER\n\nكيف أقدر أساعدك اليوم؟`
    : "Hi there! I'm the **Trucker OS** AI Logistics Concierge for Yemen & GCC freight.\n\nI can help with:\n- **Booking verified trucks** or registering your fleet across Yemen's 22 governorates & GCC corridors\n- **Cold-chain / reefer**, **Customs Portal**, and **NGO logistics**\n- **Live GPS tracking** & **Milestone Escrow** in USD / SAR / YER\n\nWhat route or freight question can I help with today?";
  return {
    reply,
    speechFriendlyReply: stripMarkdown(reply),
    followUpChips: defaultFollowUps(accent),
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const message = String(body.message ?? "").trim().slice(0, 2500);
    const uiLang = body.uiLang === "en" ? "en" : "ar";
    const accentRaw = String(body.voiceAccent ?? "msa") as AccentId;
    const accent: AccentId = accentRaw in ACCENT_HINTS ? accentRaw : "msa";
    const slangHint = String(body.slangHint ?? "").trim().slice(0, 400);

    const hasAr = /[\u0600-\u06FF]/.test(message);
    const hasEn = /[A-Za-z]/.test(message);
    const isAr = hasAr ? true : hasEn ? false : uiLang === "ar";

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return NextResponse.json(
        buildFallbackReply(message || "hello", isAr, accent, rawHistory.length)
      );
    }

    const accentGuide = `${ACCENT_HINTS[accent]} ${slangHint}`.trim();
    const systemPrompt = `You are the warm, intelligent, human-like AI Logistics Concierge for **Trucker OS (trucker-ye.online)** — a Yemen & GCC Freight Marketplace, TMS/WMS, Live GPS Truck Tracking, Cold-Chain/Reefer Dispatch, Customs & NGO Portal, and Milestone Escrow platform supporting USD, SAR, and YER (Aden & Sana'a).

=== RULES ===
1. Be genuinely helpful, concise, and conversational (Gemini-style).
2. NEVER repeat a canned welcome greeting mid-conversation. Use full conversation history to answer follow-ups naturally.
3. Format replies cleanly with short paragraphs, **bold** highlights, and 2–4 concise bullets (\`- ...\`).
4. Language & Dialect: Reply in the user's language (Arabic or English). ${accentGuide}
5. Domain Safety Guardrail: Provide informational dispatch & platform guidance only. Never guarantee exact freight rates, border/customs clearance outcomes, legal compliance, or transit SLAs; remind users to confirm binding rates, customs rules, and SLAs with licensed carriers/brokers.
6. Return ONLY valid JSON matching:
{
  "reply": "Markdown-formatted natural response",
  "speechFriendlyReply": "Plain-text spoken version without markdown symbols",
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
    if (contents.length > 0 && contents[0].role === "model") {
      contents.shift();
    }

    const currentParts: Array<Record<string, unknown>> = [
      {
        text:
          message ||
          (isAr
            ? "يرجى تحليل المستند أو الصورة المرفقة وتلخيص تفاصيل الشحنة."
            : "Please analyze the attached shipping document or image and summarize key details."),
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

    for (const model of ["gemini-3.8-flash", "gemini-3.5-flash-lite"]) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              generationConfig: {
                responseMimeType: "application/json",
                temperature: 0.65,
                maxOutputTokens: 850,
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
          followUpChips?: FollowUpChip[];
        };
        if (parsed.reply && parsed.reply.trim()) {
          const chips = Array.isArray(parsed.followUpChips)
            ? parsed.followUpChips.filter((c) => c && (c.labelEn || c.labelAr)).slice(0, 3)
            : [];
          return NextResponse.json({
            reply: parsed.reply.trim(),
            speechFriendlyReply:
              parsed.speechFriendlyReply?.trim() || stripMarkdown(parsed.reply),
            followUpChips: chips.length >= 2 ? chips : defaultFollowUps(accent),
          });
        }
      } catch {
        continue;
      }
    }

    return NextResponse.json(
      buildFallbackReply(message || "hello", isAr, accent, rawHistory.length)
    );
  } catch {
    return NextResponse.json(buildFallbackReply("hello", true, "msa", 0));
  }
}
