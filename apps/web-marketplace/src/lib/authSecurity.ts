import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  maskPhoneForGuest,
  type LocaleCode,
  type OtpDispatchResult,
  type OtpPurpose,
} from '@trucker-os/shared-contracts';
import {
  SESSION_KEY_DOMAIN_PREFIX,
  SESSION_TOKEN_PREFIX,
  SESSION_TTL_SECONDS,
  getSessionSecretMaterial,
  type SessionCookiePayload,
} from './sessionCookie';

const globalForAuth = globalThis as unknown as {
  __truckerEphemeralSecret?: string;
  __truckerSessions?: Map<string, SessionRecord>;
  __truckerRevokedTokens?: Set<string>;
  __truckerUserRevokedBefore?: Map<string, number>;
  __truckerOtpChallenges?: Map<string, OtpChallengeRecord>;
  __truckerPhoneRateLimit?: Map<string, number[]>;
  __truckerVerifiedTokens?: Map<string, VerifiedActionTokenRecord>;
};

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface OtpChallengeRecord {
  challengeId: string;
  userId?: string;
  phone: string;
  identifier: string;
  purpose: OtpPurpose;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  expiresAt: number;
  resendAvailableAt: number;
  consumed: boolean;
}

export interface VerifiedActionTokenRecord {
  tokenHash: string;
  userId?: string;
  phone: string;
  identifier: string;
  purpose: OtpPurpose;
  expiresAt: number;
  consumed: boolean;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const OTP_TTL_MS = 1000 * 60 * 5; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 1000 * 60; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 15; // 15 minutes
const RATE_LIMIT_MAX_PER_PHONE = 6;
const ACTION_TOKEN_TTL_MS = 1000 * 60 * 10; // 10 minutes
const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB

function getSigningSecret(): string {
  const envSecret = process.env.JWT_SECRET_KEY;
  if (envSecret && envSecret.trim().length >= 16) return envSecret.trim();
  if (!globalForAuth.__truckerEphemeralSecret) {
    globalForAuth.__truckerEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalForAuth.__truckerEphemeralSecret;
}

function getSessionsMap(): Map<string, SessionRecord> {
  if (!globalForAuth.__truckerSessions) {
    globalForAuth.__truckerSessions = new Map<string, SessionRecord>();
  }
  return globalForAuth.__truckerSessions;
}

function getRevokedTokensSet(): Set<string> {
  if (!globalForAuth.__truckerRevokedTokens) {
    globalForAuth.__truckerRevokedTokens = new Set<string>();
  }
  return globalForAuth.__truckerRevokedTokens;
}

function getUserRevokedBeforeFilePath(): string {
  return (
    process.env.TRUCKER_REVOCATION_STATE_PATH?.trim() ||
    '/srv/trucker-ye/data/user_session_revocations.json'
  );
}

function getUserRevokedBeforeMap(): Map<string, number> {
  if (!globalForAuth.__truckerUserRevokedBefore) {
    const map = new Map<string, number>();
    try {
      const fp = getUserRevokedBeforeFilePath();
      if (fs.existsSync(fp)) {
        const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as Record<string, unknown>;
        if (raw && typeof raw === 'object') {
          for (const [uid, ts] of Object.entries(raw)) {
            if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
              map.set(uid, ts);
            }
          }
        }
      }
    } catch {
      // Fail soft when state file is unreadable in isolated test runs
    }
    globalForAuth.__truckerUserRevokedBefore = map;
  }
  return globalForAuth.__truckerUserRevokedBefore;
}

function persistUserRevokedBeforeMap(map: Map<string, number>): void {
  try {
    const fp = getUserRevokedBeforeFilePath();
    const dir = path.dirname(fp);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const obj: Record<string, number> = {};
    for (const [uid, ts] of map.entries()) {
      obj[uid] = ts;
    }
    const tmp = `${fp}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify(obj)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, fp);
  } catch {
    // Non-fatal in read-only test sandboxes; in-memory revocation still active
  }
}

function deriveSessionCookieKeyBytes(): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${SESSION_KEY_DOMAIN_PREFIX}${getSessionSecretMaterial()}`, 'utf8')
    .digest();
}

function getOtpMap(): Map<string, OtpChallengeRecord> {
  if (!globalForAuth.__truckerOtpChallenges) {
    globalForAuth.__truckerOtpChallenges = new Map<string, OtpChallengeRecord>();
  }
  return globalForAuth.__truckerOtpChallenges;
}

function getRateLimitMap(): Map<string, number[]> {
  if (!globalForAuth.__truckerPhoneRateLimit) {
    globalForAuth.__truckerPhoneRateLimit = new Map<string, number[]>();
  }
  return globalForAuth.__truckerPhoneRateLimit;
}

function getVerifiedTokensMap(): Map<string, VerifiedActionTokenRecord> {
  if (!globalForAuth.__truckerVerifiedTokens) {
    globalForAuth.__truckerVerifiedTokens = new Map<string, VerifiedActionTokenRecord>();
  }
  return globalForAuth.__truckerVerifiedTokens;
}

function hmacDigest(value: string): string {
  return crypto.createHmac('sha256', getSigningSecret()).update(value).digest('hex');
}

/**
 * Hash passwords with per-password random salt using Node scrypt.
 */
export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Constant-time verification of scrypt password hashes.
 */
export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  if (!storedHash || !password) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hexKey] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexKey, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return false;
}

export interface SignableSessionUser {
  id: string;
  tenant_id: string;
  tenant_slug: string;
  role: string;
  active_role: string;
  tenant_type: string;
  available_roles: string[];
}

export function createSignedSessionToken(user: SignableSessionUser): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionCookiePayload = {
    uid: user.id,
    tid: user.tenant_id || '',
    tslug: user.tenant_slug || '',
    role: user.role,
    arole: user.active_role || user.role,
    ttype: user.tenant_type || '',
    aroles: Array.isArray(user.available_roles) ? user.available_roles.map(String) : [],
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${SESSION_TOKEN_PREFIX}${payloadB64}`;
  const sigB64 = crypto
    .createHmac('sha256', deriveSessionCookieKeyBytes())
    .update(signingInput, 'utf8')
    .digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export function verifySignedSessionTokenSync(
  rawToken: string | null | undefined
): SessionCookiePayload | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith(SESSION_TOKEN_PREFIX)) return null;
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'ts1') return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const signingInput = `${SESSION_TOKEN_PREFIX}${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', deriveSessionCookieKeyBytes())
    .update(signingInput, 'utf8')
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  const tokenHash = hmacDigest(trimmed);
  if (getRevokedTokensSet().has(tokenHash)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<SessionCookiePayload>;
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid.trim() ||
      typeof parsed.role !== 'string' ||
      !parsed.role.trim() ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) return null;

    const revokedBefore = getUserRevokedBeforeMap().get(parsed.uid);
    const issuedAt = typeof parsed.iat === 'number' ? parsed.iat : 0;
    if (revokedBefore && issuedAt < revokedBefore) {
      return null;
    }

    return {
      uid: parsed.uid,
      tid: typeof parsed.tid === 'string' ? parsed.tid : '',
      tslug: typeof parsed.tslug === 'string' ? parsed.tslug : '',
      role: parsed.role,
      arole: typeof parsed.arole === 'string' ? parsed.arole : parsed.role,
      ttype: typeof parsed.ttype === 'string' ? parsed.ttype : '',
      aroles: Array.isArray(parsed.aroles)
        ? parsed.aroles.filter((r): r is string => typeof r === 'string')
        : [],
      iat: issuedAt || nowSec,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function createSessionToken(userId: string): string {
  const rawToken = `trk_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hmacDigest(rawToken);
  const now = Date.now();
  getSessionsMap().set(tokenHash, {
    tokenHash,
    userId,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  return rawToken;
}

export function resolveSessionUserId(rawToken: string | null | undefined): string | null {
  if (!rawToken) return null;
  const trimmed = rawToken.trim();
  if (trimmed.startsWith(SESSION_TOKEN_PREFIX)) {
    const verified = verifySignedSessionTokenSync(trimmed);
    return verified ? verified.uid : null;
  }
  const tokenHash = hmacDigest(trimmed);
  const rec = getSessionsMap().get(tokenHash);
  if (!rec) return null;
  if (Date.now() > rec.expiresAt) {
    getSessionsMap().delete(tokenHash);
    return null;
  }
  return rec.userId;
}

export function revokeSessionToken(rawToken: string | null | undefined): void {
  if (!rawToken) return;
  const trimmed = rawToken.trim();
  const tokenHash = hmacDigest(trimmed);
  getSessionsMap().delete(tokenHash);
  getRevokedTokensSet().add(tokenHash);
}

export function revokeAllUserSessions(userId: string): number {
  const map = getSessionsMap();
  let count = 0;
  for (const [k, v] of map.entries()) {
    if (v.userId === userId) {
      map.delete(k);
      count += 1;
    }
  }
  const revMap = getUserRevokedBeforeMap();
  revMap.set(userId, Math.floor(Date.now() / 1000) + 1);
  persistUserRevokedBeforeMap(revMap);
  return count;
}

export function buildBilingualOtpMessage(code: string, purpose: OtpPurpose): { en: string; ar: string } {
  const labels: Record<OtpPurpose, { en: string; ar: string }> = {
    LOGIN_2FA: { en: 'login verification', ar: 'تأكيد تسجيل الدخول' },
    PASSWORDLESS_LOGIN: { en: 'WhatsApp instant sign-in', ar: 'الدخول السريع عبر واتساب' },
    PASSWORD_RESET: { en: 'password reset', ar: 'إعادة تعيين كلمة المرور' },
    SENSITIVE_ACTION: { en: 'sensitive security / payout action', ar: 'تأكيد إجراء أمني أو مالي حساس' },
    PHONE_VERIFY: { en: 'WhatsApp number verification', ar: 'توثيق رقم واتساب' },
  };
  const lbl = labels[purpose];
  return {
    en: `Trucker OS (trucker-ye.online): Your 6-digit ${lbl.en} code is ${code}. Valid for 5 minutes. Never share this code.`,
    ar: `تراكر أُو إس (trucker-ye.online): رمز ${lbl.ar} هو ${code}. صالح لمدة 5 دقائق. لا تشارك هذا الرمز مع أي شخص.`,
  };
}

async function deliverWhatsAppOtp(params: {
  phone: string;
  bodyText: string;
}): Promise<{
  provider: 'META_CLOUD_API' | 'TWILIO_WHATSAPP' | 'SANDBOX_PREVIEW';
  status: 'SENT' | 'FALLBACK_SENT' | 'SANDBOX_LOGGED';
}> {
  const cleanPhone = params.phone.replace(/[^\d+]/g, '');
  const metaToken = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim();
  const metaPhoneId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID?.trim();
  const metaVersion = process.env.WHATSAPP_CLOUD_API_VERSION?.trim() || 'v21.0';
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_WHATSAPP_FROM?.trim();

  // 1. Primary: Meta WhatsApp Cloud API
  if (metaToken && metaPhoneId) {
    try {
      const resp = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(metaVersion)}/${encodeURIComponent(metaPhoneId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${metaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: cleanPhone.replace(/^\+/, ''),
            type: 'text',
            text: { body: params.bodyText },
          }),
        }
      );
      if (resp.ok) {
        return { provider: 'META_CLOUD_API', status: 'SENT' };
      }
    } catch {
      // Fall through to Twilio fallback
    }
  }

  // 2. Fallback: Twilio WhatsApp API
  if (twilioSid && twilioToken && twilioFrom) {
    try {
      const toWhatsApp = cleanPhone.startsWith('whatsapp:') ? cleanPhone : `whatsapp:${cleanPhone}`;
      const fromWhatsApp = twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`;
      const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
      const formBody = new URLSearchParams({
        From: fromWhatsApp,
        To: toWhatsApp,
        Body: params.bodyText,
      });
      const resp = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: formBody.toString(),
        }
      );
      if (resp.ok) {
        return {
          provider: 'TWILIO_WHATSAPP',
          status: metaToken ? 'FALLBACK_SENT' : 'SENT',
        };
      }
    } catch {
      // Fall through to non-production sandbox preview
    }
  }

  // 3. Sandbox / Development Preview Mode (non-production)
  return { provider: 'SANDBOX_PREVIEW', status: 'SANDBOX_LOGGED' };
}

export async function issueWhatsAppOtpChallenge(params: {
  phone: string;
  identifier: string;
  purpose: OtpPurpose;
  userId?: string;
  locale?: LocaleCode;
}): Promise<{ ok: true; result: OtpDispatchResult } | { ok: false; status: number; detail: string; retryAfterSeconds?: number }> {
  const now = Date.now();
  const normalizedPhone = params.phone.trim();
  const otpMap = getOtpMap();

  // Check active resend cooldown for same phone + purpose
  for (const existing of otpMap.values()) {
    if (
      !existing.consumed &&
      existing.phone === normalizedPhone &&
      existing.purpose === params.purpose &&
      existing.resendAvailableAt > now
    ) {
      const waitSec = Math.ceil((existing.resendAvailableAt - now) / 1000);
      return {
        ok: false,
        status: 429,
        detail: `Please wait ${waitSec}s before requesting another WhatsApp OTP code.`,
        retryAfterSeconds: waitSec,
      };
    }
  }

  // Per-phone sliding window rate limit
  const rlMap = getRateLimitMap();
  const recent = (rlMap.get(normalizedPhone) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_PER_PHONE) {
    return {
      ok: false,
      status: 429,
      detail: 'Too many OTP requests for this phone number. Please wait 15 minutes.',
      retryAfterSeconds: 900,
    };
  }
  recent.push(now);
  rlMap.set(normalizedPhone, recent);

  // Cryptographically secure 6-digit OTP
  const otpCode = String(crypto.randomInt(100000, 1000000));
  const challengeId = `otp_${crypto.randomBytes(12).toString('base64url')}`;
  const messages = buildBilingualOtpMessage(otpCode, params.purpose);
  const outboundText =
    params.locale === 'en'
      ? `${messages.en}\n\n${messages.ar}`
      : `${messages.ar}\n\n${messages.en}`;

  otpMap.set(challengeId, {
    challengeId,
    userId: params.userId,
    phone: normalizedPhone,
    identifier: params.identifier.toLowerCase().trim(),
    purpose: params.purpose,
    codeHash: hmacDigest(`${challengeId}:${otpCode}`),
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    createdAt: now,
    expiresAt: now + OTP_TTL_MS,
    resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
    consumed: false,
  });

  const delivery = await deliverWhatsAppOtp({ phone: normalizedPhone, bodyText: outboundText });
  const isProdStrict =
    process.env.APP_ENV === 'production' && process.env.OTP_SANDBOX_PREVIEW !== 'true';
  const showSandbox = delivery.provider === 'SANDBOX_PREVIEW' && !isProdStrict;

  return {
    ok: true,
    result: {
      challenge_id: challengeId,
      purpose: params.purpose,
      masked_destination: maskPhoneForGuest(normalizedPhone),
      expires_in_seconds: Math.round(OTP_TTL_MS / 1000),
      resend_cooldown_seconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
      delivery_provider: delivery.provider,
      delivery_status: delivery.status,
      ...(showSandbox
        ? {
            sandbox_otp: otpCode,
            message_preview_en: messages.en,
            message_preview_ar: messages.ar,
          }
        : {}),
    },
  };
}

export function verifyWhatsAppOtpChallenge(params: {
  challengeId: string;
  otpCode: string;
  expectedPurpose?: OtpPurpose;
}):
  | {
      ok: true;
      challenge: OtpChallengeRecord;
      verifiedToken: string;
    }
  | { ok: false; status: number; detail: string; attemptsRemaining?: number } {
  const otpMap = getOtpMap();
  const rec = otpMap.get(params.challengeId.trim());
  if (!rec || rec.consumed) {
    return { ok: false, status: 400, detail: 'Invalid or already used verification challenge.' };
  }
  if (params.expectedPurpose && rec.purpose !== params.expectedPurpose) {
    return { ok: false, status: 400, detail: 'OTP challenge purpose mismatch.' };
  }
  if (Date.now() > rec.expiresAt) {
    rec.consumed = true;
    return { ok: false, status: 400, detail: 'OTP code expired. Please request a new code.' };
  }
  if (rec.attempts >= rec.maxAttempts) {
    rec.consumed = true;
    return { ok: false, status: 429, detail: 'Maximum verification attempts exceeded. Request a new code.' };
  }

  const candidateHash = hmacDigest(`${rec.challengeId}:${params.otpCode.trim()}`);
  const match =
    candidateHash.length === rec.codeHash.length &&
    crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(rec.codeHash));

  if (!match) {
    rec.attempts += 1;
    const remaining = Math.max(0, rec.maxAttempts - rec.attempts);
    if (remaining === 0) rec.consumed = true;
    return {
      ok: false,
      status: 400,
      detail: `Incorrect 6-digit code. ${remaining} attempt(s) remaining.`,
      attemptsRemaining: remaining,
    };
  }

  rec.consumed = true;
  const verifiedToken = `vtok_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hmacDigest(verifiedToken);
  getVerifiedTokensMap().set(tokenHash, {
    tokenHash,
    userId: rec.userId,
    phone: rec.phone,
    identifier: rec.identifier,
    purpose: rec.purpose,
    expiresAt: Date.now() + ACTION_TOKEN_TTL_MS,
    consumed: false,
  });

  return { ok: true, challenge: rec, verifiedToken };
}

export function consumeVerifiedActionToken(params: {
  verifiedToken: string;
  expectedPurpose: OtpPurpose;
  userId?: string;
}): { ok: true; record: VerifiedActionTokenRecord } | { ok: false; detail: string } {
  if (!params.verifiedToken) {
    return { ok: false, detail: 'WhatsApp 2FA verification token is required for this sensitive action.' };
  }
  const tokenHash = hmacDigest(params.verifiedToken.trim());
  const rec = getVerifiedTokensMap().get(tokenHash);
  if (!rec || rec.consumed || Date.now() > rec.expiresAt) {
    return { ok: false, detail: 'Verification token is invalid or expired. Please verify via WhatsApp 2FA again.' };
  }
  if (rec.purpose !== params.expectedPurpose) {
    return { ok: false, detail: 'Verification token scope mismatch.' };
  }
  if (params.userId && rec.userId && rec.userId !== params.userId) {
    return { ok: false, detail: 'Verification token does not match the authenticated user.' };
  }
  rec.consumed = true;
  return { ok: true, record: rec };
}

// ============================================================================
// Safe Path-Confined Avatar Storage
// ============================================================================

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function getAvatarDir(): string {
  const configured = process.env.AVATAR_UPLOAD_DIR?.trim();
  const baseDir = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), '.uploads', 'avatars');
  fs.mkdirSync(baseDir, { recursive: true });
  return baseDir;
}

function detectImageMagic(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function saveValidatedAvatar(
  buffer: Buffer,
  declaredMime: string
): { ok: true; fileName: string; avatarUrl: string; mimeType: string } | { ok: false; detail: string } {
  if (buffer.length === 0) {
    return { ok: false, detail: 'Empty image file.' };
  }
  if (buffer.length > MAX_AVATAR_BYTES) {
    return { ok: false, detail: 'Avatar image must be 2 MB or smaller.' };
  }
  const detectedMime = detectImageMagic(buffer);
  if (!detectedMime || !(detectedMime in ALLOWED_IMAGE_MIMES)) {
    return { ok: false, detail: 'Only valid JPEG, PNG, or WebP images are permitted.' };
  }
  if (declaredMime && declaredMime !== detectedMime && !(declaredMime === 'image/jpg' && detectedMime === 'image/jpeg')) {
    return { ok: false, detail: 'Uploaded file header does not match declared image type.' };
  }

  const ext = ALLOWED_IMAGE_MIMES[detectedMime];
  const fileName = `av_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const baseDir = getAvatarDir();
  const resolvedPath = path.resolve(baseDir, fileName);

  // Strict path confinement check
  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    return { ok: false, detail: 'Invalid avatar storage path.' };
  }

  fs.writeFileSync(resolvedPath, buffer);
  return {
    ok: true,
    fileName,
    avatarUrl: `/api/v2/media/avatars/${fileName}`,
    mimeType: detectedMime,
  };
}

export function readValidatedAvatar(
  rawFileName: string
): { ok: true; buffer: Buffer; mimeType: string } | { ok: false } {
  if (!/^av_[a-f0-9]{24}\.(jpg|png|webp)$/.test(rawFileName)) {
    return { ok: false };
  }
  const baseDir = getAvatarDir();
  const resolvedPath = path.resolve(baseDir, rawFileName);
  if (!resolvedPath.startsWith(baseDir + path.sep) || !fs.existsSync(resolvedPath)) {
    return { ok: false };
  }
  const buffer = fs.readFileSync(resolvedPath);
  const ext = path.extname(rawFileName).toLowerCase();
  const mimeType =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return { ok: true, buffer, mimeType };
}

// ============================================================================
// Safe Path-Confined eBOL / ePOD Document & Digital Signature Storage
// ============================================================================

const MAX_DOC_BYTES = 4 * 1024 * 1024; // 4 MB
const ALLOWED_DOC_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

function getDocumentsDir(): string {
  const configured = process.env.DOCS_UPLOAD_DIR?.trim();
  const baseDir = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), '.uploads', 'documents');
  fs.mkdirSync(baseDir, { recursive: true });
  return baseDir;
}

function detectDocumentMagic(buf: Buffer): string | null {
  const imageMime = detectImageMagic(buf);
  if (imageMime) return imageMime;
  // PDF: %PDF-
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

export function saveValidatedDocument(
  buffer: Buffer,
  declaredMime: string
): { ok: true; fileName: string; fileUrl: string; mimeType: string } | { ok: false; detail: string } {
  if (buffer.length === 0) {
    return { ok: false, detail: 'Empty evidence file.' };
  }
  if (buffer.length > MAX_DOC_BYTES) {
    return { ok: false, detail: 'Evidence file must be 4 MB or smaller.' };
  }
  const detectedMime = detectDocumentMagic(buffer);
  if (!detectedMime || !(detectedMime in ALLOWED_DOC_MIMES)) {
    return {
      ok: false,
      detail: 'Only valid JPEG, PNG, WebP images or PDF documents are permitted.',
    };
  }
  if (
    declaredMime &&
    declaredMime !== detectedMime &&
    !(declaredMime === 'image/jpg' && detectedMime === 'image/jpeg')
  ) {
    return { ok: false, detail: 'Uploaded file signature does not match declared file type.' };
  }

  const ext = ALLOWED_DOC_MIMES[detectedMime];
  const fileName = `doc_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const baseDir = getDocumentsDir();
  const resolvedPath = path.resolve(baseDir, fileName);

  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    return { ok: false, detail: 'Invalid document storage path.' };
  }

  fs.writeFileSync(resolvedPath, buffer);
  return {
    ok: true,
    fileName,
    fileUrl: `/api/v2/media/docs/${fileName}`,
    mimeType: detectedMime,
  };
}

export function readValidatedDocument(
  rawFileName: string
): { ok: true; buffer: Buffer; mimeType: string } | { ok: false } {
  if (!/^doc_[a-f0-9]{24}\.(jpg|png|webp|pdf)$/.test(rawFileName)) {
    return { ok: false };
  }
  const baseDir = getDocumentsDir();
  const resolvedPath = path.resolve(baseDir, rawFileName);
  if (!resolvedPath.startsWith(baseDir + path.sep) || !fs.existsSync(resolvedPath)) {
    return { ok: false };
  }
  const buffer = fs.readFileSync(resolvedPath);
  const ext = path.extname(rawFileName).toLowerCase();
  const mimeType =
    ext === '.pdf'
      ? 'application/pdf'
      : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/jpeg';
  return { ok: true, buffer, mimeType };
}

// ============================================================================
// Safe Path-Confined Truck Photos & Compliance Documents Storage
// ============================================================================

const MAX_TRUCK_MEDIA_BYTES = 6 * 1024 * 1024; // 6 MB
const ALLOWED_TRUCK_MEDIA_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
};

function getTruckMediaDir(): string {
  const configured = process.env.TRUCK_MEDIA_UPLOAD_DIR?.trim();
  const baseDir = configured
    ? path.resolve(configured)
    : '/srv/trucker-ye/data/uploads/trucks';
  fs.mkdirSync(baseDir, { recursive: true, mode: 0o755 });
  return baseDir;
}

function detectTruckMediaMagic(buf: Buffer): string | null {
  const docMime = detectDocumentMagic(buf);
  if (docMime) return docMime;
  // GIF87a / GIF89a
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buf.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return 'image/gif';
  }
  return null;
}

export function saveValidatedTruckMedia(
  buffer: Buffer,
  declaredMime: string
):
  | { ok: true; fileName: string; fileUrl: string; mimeType: string; sizeBytes: number }
  | { ok: false; detail: string } {
  if (buffer.length === 0) {
    return { ok: false, detail: 'Empty media file.' };
  }
  if (buffer.length > MAX_TRUCK_MEDIA_BYTES) {
    return { ok: false, detail: 'Truck media file must be 6 MB or smaller.' };
  }
  const detectedMime = detectTruckMediaMagic(buffer);
  if (!detectedMime || !(detectedMime in ALLOWED_TRUCK_MEDIA_MIMES)) {
    return {
      ok: false,
      detail: 'Only valid JPEG, PNG, WebP, GIF images or PDF documents are permitted.',
    };
  }
  const cleanDeclared = (declaredMime || '').trim().toLowerCase();
  if (
    cleanDeclared &&
    cleanDeclared !== 'application/octet-stream' &&
    cleanDeclared !== detectedMime &&
    !(cleanDeclared === 'image/jpg' && detectedMime === 'image/jpeg')
  ) {
    return { ok: false, detail: 'Uploaded file signature does not match declared media type.' };
  }

  const ext = ALLOWED_TRUCK_MEDIA_MIMES[detectedMime];
  const fileName = `trk_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const baseDir = getTruckMediaDir();
  const resolvedPath = path.resolve(baseDir, fileName);

  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    return { ok: false, detail: 'Invalid truck media storage path.' };
  }

  fs.writeFileSync(resolvedPath, buffer, { mode: 0o644 });
  return {
    ok: true,
    fileName,
    fileUrl: `/api/v2/media/trucks/${fileName}`,
    mimeType: detectedMime,
    sizeBytes: buffer.length,
  };
}

export function readValidatedTruckMedia(
  rawFileName: string
): { ok: true; buffer: Buffer; mimeType: string } | { ok: false } {
  if (!/^trk_[a-f0-9]{24}\.(jpg|png|webp|gif|pdf)$/.test(rawFileName)) {
    return { ok: false };
  }
  const baseDir = getTruckMediaDir();
  const resolvedPath = path.resolve(baseDir, rawFileName);
  if (!resolvedPath.startsWith(baseDir + path.sep) || !fs.existsSync(resolvedPath)) {
    return { ok: false };
  }
  const buffer = fs.readFileSync(resolvedPath);
  const ext = path.extname(rawFileName).toLowerCase();
  const mimeType =
    ext === '.pdf'
      ? 'application/pdf'
      : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.gif'
            ? 'image/gif'
            : 'image/jpeg';
  return { ok: true, buffer, mimeType };
}

export function deleteValidatedTruckMedia(rawFileName: string): boolean {
  if (!/^trk_[a-f0-9]{24}\.(jpg|png|webp|gif|pdf)$/.test(rawFileName)) {
    return false;
  }
  const baseDir = getTruckMediaDir();
  const resolvedPath = path.resolve(baseDir, rawFileName);
  if (!resolvedPath.startsWith(baseDir + path.sep) || !fs.existsSync(resolvedPath)) {
    return false;
  }
  try {
    fs.unlinkSync(resolvedPath);
    return true;
  } catch {
    return false;
  }
}

