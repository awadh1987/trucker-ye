/**
 * Phase 11 Frontend AI Voice Copilot, SynthID Disclosure & Model Routing Tests (run via npx jiti):
 * 1. VoiceCopilotControlPanel.tsx uses obsidian/amber palette, zero bg-white, RTL/LTR
 * 2. concierge-tts/route.ts uses configurable fallback models and attaches SynthID aiDisclosure
 * 3. selectGeminiModelClient & buildSynthIdDisclosure match Python routing and watermark contracts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AR_YE_LOGISTICS_GLOSSARY_TERMS,
  buildSynthIdDisclosure,
  selectGeminiModelClient,
  TRUCKER_GEMINI_MODELS,
} from '../aiVoiceCopilotConfig';

const componentsDir = path.resolve(__dirname, '../../components');
const ttsRoutePath = path.resolve(__dirname, '../../app/api/ai/concierge-tts/route.ts');

const panelSrc = fs.readFileSync(path.join(componentsDir, 'VoiceCopilotControlPanel.tsx'), 'utf8');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'TenantOperationsWorkspace.tsx'), 'utf8');
const ttsSrc = fs.readFileSync(ttsRoutePath, 'utf8');

// 1. Theme & RTL/LTR checks
assert.ok(!panelSrc.includes('bg-white'), 'VoiceCopilotControlPanel.tsx must NOT contain bg-white');
assert.ok(panelSrc.includes('bg-slate-950') && panelSrc.includes('amber-500'), 'Must use obsidian/amber tokens');
assert.ok(panelSrc.includes("dir={isAr ? 'rtl' : 'ltr'}"), 'Must support RTL/LTR');

// 2. Voice session, glossary, SynthID & Maker-Checker markers
for (const marker of ['POST /api/v2/ai/voice-session', 'trucker-ye-logistics-v1', 'READ-ONLY · MAKER-CHECKER', 'TTL ≤ 300s']) {
  assert.ok(panelSrc.includes(marker), `VoiceCopilotControlPanel missing '${marker}'`);
}
assert.ok(workspaceSrc.includes('<VoiceCopilotControlPanel'), 'TenantOperationsWorkspace must mount VoiceCopilotControlPanel');

// 3. TTS SynthID disclosure & configurable model fallback
assert.ok(ttsSrc.includes('buildSynthIdDisclosure'), 'concierge-tts must attach SynthID aiDisclosure');
assert.ok(ttsSrc.includes('TRUCKER_GEMINI_TTS_MODEL'), 'concierge-tts must support configurable TTS model');
assert.ok(ttsSrc.includes('aiDisclosure'), 'concierge-tts response must include aiDisclosure');

// 4. Routing & SynthID helper parity
const fast = selectGeminiModelClient('Show active trucks near Aden');
assert.equal(fast.complexity, 'operational');
assert.equal(fast.selectedModel, TRUCKER_GEMINI_MODELS.fast);

const deep = selectGeminiModelClient('مطابقة أمانة الضمان 1010 وميزان المراجعة');
assert.equal(deep.complexity, 'deep_reasoning');
assert.equal(deep.selectedModel, TRUCKER_GEMINI_MODELS.reasoning);
assert.equal(deep.fallbackModel, TRUCKER_GEMINI_MODELS.fast);

const audioDisc = buildSynthIdDisclosure(TRUCKER_GEMINI_MODELS.tts, 'AUDIO');
assert.equal(audioDisc.synthIdWatermark, 'GEMINI_SYNTHID_AUDIO');
assert.equal(audioDisc.makerCheckerRequired, true);
assert.ok(AR_YE_LOGISTICS_GLOSSARY_TERMS.length >= 8);

console.log('PASS: Phase 11 AI voice copilot, SynthID disclosure & model routing checks passed.');
