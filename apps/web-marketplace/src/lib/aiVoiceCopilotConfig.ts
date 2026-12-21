export const TRUCKER_GEMINI_MODELS = {
  fast: 'gemini-2.5-flash',
  reasoning: 'gemini-2.5-pro',
  liveAudio: 'gemini-2.5-flash-native-audio',
  tts: 'gemini-2.5-flash-preview-tts',
  ttsFallback: 'gemini-2.5-pro-preview-tts',
} as const;

export const AR_YE_LOGISTICS_GLOSSARY_TERMS = [
  { ar: 'أمانة الضمان 1010', en: 'Escrow Trust Cash 1010', domain: 'ACCOUNTING' },
  { ar: 'سلفة وقود 40%', en: '40% Fuel Advance Cap', domain: 'ACCOUNTING' },
  { ar: 'صانع-مدقق', en: 'Maker-Checker SoD', domain: 'GOVERNANCE' },
  { ar: 'بوليصة شحن بحري B/L', en: 'Ocean Master B/L', domain: 'MULTIMODAL' },
  { ar: 'بوليصة شحن جوي e-AWB', en: 'IATA e-AWB', domain: 'MULTIMODAL' },
  { ar: 'إعفاء جمركي إنساني', en: 'Humanitarian Customs Exemption', domain: 'CUSTOMS' },
  { ar: 'منفذ الوديعة', en: 'Al-Wadiah Crossing', domain: 'CORRIDOR' },
  { ar: 'مناقصة مختومة', en: 'Sealed Enterprise Tender', domain: 'TENDERING' },
] as const;

const DEEP_REASONING_RE =
  /(?:مطابق|مقارن|تدقيق|مراجع|ميزان\s+المراجع|قائم[هة]\s+الدخل|مركز\s+مالي|عجز|فارق|ضمان\s*1010|إقفال|اقفال|تحليل|تشخيص|audit|reconcil|discrepancy|trial\s+balance|income\s+statement|balance\s+sheet|cash\s+flow|escrow\s*1010|root\s+cause|briefing|period\s+lock|variance)/i;

export interface ClientGeminiModelSelection {
  selectedModel: string;
  fallbackModel: string;
  complexity: 'operational' | 'deep_reasoning';
}

export function selectGeminiModelClient(prompt: string): ClientGeminiModelSelection {
  if (DEEP_REASONING_RE.test(prompt || '')) {
    return {
      selectedModel: TRUCKER_GEMINI_MODELS.reasoning,
      fallbackModel: TRUCKER_GEMINI_MODELS.fast,
      complexity: 'deep_reasoning',
    };
  }
  return {
    selectedModel: TRUCKER_GEMINI_MODELS.fast,
    fallbackModel: TRUCKER_GEMINI_MODELS.fast,
    complexity: 'operational',
  };
}

export interface SynthIdDisclosure {
  generatedByAi: true;
  modality: 'AUDIO' | 'TEXT_BRIEFING';
  synthIdWatermark: 'GEMINI_SYNTHID_AUDIO' | 'AI_BRIEFING_DISCLOSURE';
  provider: 'GOOGLE_GEMINI';
  model: string;
  disclosureEn: string;
  disclosureAr: string;
  makerCheckerRequired: true;
}

export function buildSynthIdDisclosure(
  model: string,
  modality: 'AUDIO' | 'TEXT_BRIEFING'
): SynthIdDisclosure {
  const isAudio = modality === 'AUDIO';
  return {
    generatedByAi: true,
    modality,
    synthIdWatermark: isAudio ? 'GEMINI_SYNTHID_AUDIO' : 'AI_BRIEFING_DISCLOSURE',
    provider: 'GOOGLE_GEMINI',
    model,
    disclosureEn: isAudio
      ? 'AI-generated voice audio watermarked with Gemini SynthID; operational mutations require Maker-Checker approval.'
      : 'AI-assisted read-only reconciliation briefing; no journals or escrow releases are posted without Maker-Checker approval.',
    disclosureAr: isAudio
      ? 'صوت مولّد بالذكاء الاصطناعي يحمل علامة SynthID؛ أي إجراء مالي أو تشغيلي يتطلب موافقة صانع-مدقق.'
      : 'ملخص مطابقة محاسبية للقراءة فقط بالذكاء الاصطناعي؛ لا يتم ترحيل أي قيد أو تحرير ضمان بدون موافقة صانع-مدقق.',
    makerCheckerRequired: true,
  };
}
