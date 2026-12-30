import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/adminRbac";
import {
  buildSynthIdDisclosure,
  TRUCKER_GEMINI_MODELS,
} from "@/lib/aiVoiceCopilotConfig";

const globalTtsRl = globalThis as unknown as {
  __truckerAiTtsRateLimit?: Map<string, number[]>;
};

function checkTtsRateLimit(key: string, maxPerMin = 15): boolean {
  if (!globalTtsRl.__truckerAiTtsRateLimit) {
    globalTtsRl.__truckerAiTtsRateLimit = new Map<string, number[]>();
  }
  const map = globalTtsRl.__truckerAiTtsRateLimit;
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

export const dynamic = "force-dynamic";

const ACCENT_TTS_STYLES: Record<string, string> = {
  msa: "Speak the following text in a warm, natural, clear Modern Standard Arabic logistics concierge voice:",
  "ye-sanaani":
    "Speak the following text naturally in a warm, friendly Yemeni Sana'ani Arabic tone (اللهجة الصنعانية الودودة):",
  "ye-adeni":
    "Speak the following text naturally in a warm, breezy, friendly Yemeni Adeni Arabic tone (اللهجة العدنية اللطيفة):",
  "ye-hadhrami":
    "Speak the following text naturally in a warm, courteous, calm Yemeni Hadhrami Arabic tone (اللهجة الحضرمية الهادئة):",
  "ye-taizzi":
    "Speak the following text naturally in a warm, clear, approachable Yemeni Ta'izzi Arabic tone (اللهجة التعزية الواضحة):",
};

function pcmToWavBuffer(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function POST(req: NextRequest) {
  const authUser = getRequestUser(req);
  if (!authUser) {
    return NextResponse.json(
      { error: "Authentication required for Neural TTS." },
      { status: 401 }
    );
  }
  if (!checkTtsRateLimit(`tts:${authUser.id}`, 15)) {
    return NextResponse.json(
      { error: "Neural TTS rate limit exceeded (15 requests/minute)." },
      { status: 429 }
    );
  }
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "Neural TTS is not configured on this server." },
      { status: 503 }
    );
  }

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const text = String(body.text ?? "")
      .replace(/[*_`#]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 950);
    if (!text) {
      return NextResponse.json({ error: "Text is required." }, { status: 400 });
    }

    const voiceRaw = String(body.voice ?? "Kore");
    const voice = ["Kore", "Zephyr", "Puck", "Charon", "Fenrir"].includes(voiceRaw)
      ? voiceRaw
      : "Kore";
    const accentRaw = String(body.accent ?? "msa");
    const accent = accentRaw in ACCENT_TTS_STYLES ? accentRaw : "msa";
    const hasAr = /[\u0600-\u06FF]/.test(text);
    const locale = String(
      body.locale ?? (hasAr && accent !== "msa" ? "ar-YE" : hasAr ? "ar-SA" : "en-US")
    );

    const stylePrefix = hasAr
      ? ACCENT_TTS_STYLES[accent]
      : "Speak the following text in a warm, natural, conversational English logistics concierge voice:";

    const primaryTtsModel =
      (process.env.TRUCKER_GEMINI_TTS_MODEL || "").trim() || TRUCKER_GEMINI_MODELS.tts;
    const fallbackTtsModel =
      (process.env.TRUCKER_GEMINI_TTS_FALLBACK_MODEL || "").trim() ||
      TRUCKER_GEMINI_MODELS.ttsFallback;
    const candidateModels =
      primaryTtsModel === fallbackTtsModel
        ? [primaryTtsModel]
        : [primaryTtsModel, fallbackTtsModel];

    let resp: Response | null = null;
    let usedModel = primaryTtsModel;
    for (const model of candidateModels) {
      usedModel = model;
      const attempt = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${stylePrefix}\n\n${text}` }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
              },
            },
          }),
          signal: AbortSignal.timeout(20000),
        }
      );
      if (attempt.ok) {
        resp = attempt;
        break;
      }
    }

    if (!resp || !resp.ok) {
      return NextResponse.json({ error: "Neural TTS temporarily unavailable." }, { status: 502 });
    }

    const raw = (await resp.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
      }>;
    };
    const inline = raw.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inline?.data) {
      return NextResponse.json({ error: "Neural TTS returned empty audio." }, { status: 502 });
    }

    const aiDisclosure = buildSynthIdDisclosure(usedModel, "AUDIO");
    const mime = inline.mimeType || "audio/L16;codec=pcm;rate=24000";
    if (/pcm|l16/i.test(mime)) {
      const rateMatch = mime.match(/rate=(\d+)/);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      const wav = pcmToWavBuffer(Buffer.from(inline.data, "base64"), sampleRate);
      return NextResponse.json({
        audioDataUrl: `data:audio/wav;base64,${wav.toString("base64")}`,
        mimeType: "audio/wav",
        voice,
        accent,
        locale,
        model: usedModel,
        provider: "gemini-tts",
        aiDisclosure,
      });
    }

    const cleanMime = mime.split(";")[0].trim() || "audio/mpeg";
    return NextResponse.json({
      audioDataUrl: `data:${cleanMime};base64,${inline.data}`,
      mimeType: cleanMime,
      voice,
      accent,
      locale,
      model: usedModel,
      provider: "gemini-tts",
      aiDisclosure,
    });
  } catch {
    return NextResponse.json({ error: "Neural TTS temporarily unavailable." }, { status: 502 });
  }
}
