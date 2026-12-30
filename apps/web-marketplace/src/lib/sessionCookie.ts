/**
 * Trucker OS (trucker-ye.online) — Edge + Node Signed Session Cookie Helper
 *
 * Pure Web Standard Crypto (crypto.subtle) + base64url implementation with zero
 * Node-only imports so Next.js Edge middleware and Node.js API handlers produce
 * and verify byte-for-byte identical HMAC-SHA256 session cookies.
 */

export const SESSION_COOKIE_NAME = 'trucker_sid';
export const SESSION_TOKEN_PREFIX = 'ts1.';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const SESSION_KEY_DOMAIN_PREFIX = 'trucker-os:session-cookie:v1:';

export interface SessionCookiePayload {
  uid: string;
  tid: string;
  tslug: string;
  role: string;
  arole: string;
  ttype: string;
  aroles: string[];
  iat: number; // unix seconds
  exp: number; // unix seconds
}

export function getSessionSecretMaterial(): string {
  const secret =
    process.env.SESSION_SIGNING_SECRET?.trim() ||
    process.env.JWT_SECRET_KEY?.trim() ||
    process.env.TENANT_DB_ENCRYPTION_KEY?.trim();
  if (secret && secret.length >= 16) return secret;
  const isProd =
    process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production';
  if (isProd) {
    throw new Error(
      'Session signing misconfigured: SESSION_SIGNING_SECRET or JWT_SECRET_KEY (>=16 chars) required in production.'
    );
  }
  return secret || process.env.DATABASE_URL?.trim() || 'trucker-os-session-hmac-fallback-v1';
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  try {
    const binary = atob(padded + '='.repeat(padLen));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyInput = encoder.encode(`${SESSION_KEY_DOMAIN_PREFIX}${getSessionSecretMaterial()}`);
  const digest = await crypto.subtle.digest('SHA-256', keyInput);
  return crypto.subtle.importKey(
    'raw',
    digest,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signSessionCookie(payload: SessionCookiePayload): Promise<string> {
  const encoder = new TextEncoder();
  const payloadBytes = encoder.encode(JSON.stringify(payload));
  const payloadB64 = bytesToBase64Url(payloadBytes);
  const signingInput = `${SESSION_TOKEN_PREFIX}${payloadB64}`;
  const key = await importHmacKey();
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${signingInput}.${sigB64}`;
}

export async function verifySessionCookie(
  token: string | null | undefined
): Promise<SessionCookiePayload | null> {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!trimmed.startsWith(SESSION_TOKEN_PREFIX)) return null;

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'ts1') return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = base64UrlToBytes(sigB64);
  if (!sigBytes || sigBytes.length !== 32) return null;

  const encoder = new TextEncoder();
  const signingInput = `${SESSION_TOKEN_PREFIX}${payloadB64}`;

  try {
    const key = await importHmacKey();
    const sigCopy = new Uint8Array(sigBytes.length);
    sigCopy.set(sigBytes);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigCopy.buffer,
      encoder.encode(signingInput)
    );
    if (!valid) return null;

    const payloadBytes = base64UrlToBytes(payloadB64);
    if (!payloadBytes) return null;
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<SessionCookiePayload>;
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
      iat: typeof parsed.iat === 'number' ? parsed.iat : nowSec,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
