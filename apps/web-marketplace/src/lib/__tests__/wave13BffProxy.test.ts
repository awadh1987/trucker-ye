import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import {
  evaluateCrossTenantSessionGuard,
  isPreAuthWave13PasskeyPath,
  isWave13FastApiProxyPath,
  proxyWave13ToFastApi,
  requiresBffAuthEnforcement,
  resolveWave13UpstreamPath,
  sanitizeHostOnlySetCookie,
  verifyBearerTokenSync,
} from '../waveBffProxy';

function makeHs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

test('Wave 1-3 BFF proxy matches all 6 FastAPI route families and maps exact upstream prefixes', () => {
  const cases: Array<{ path: string[]; expected: string }> = [
    // Wave 1: ZATCA & Vouchers
    {
      path: ['accounting', 'tax', 'zatca', 'chain-status'],
      expected: '/api/v2/accounting/tax/zatca/chain-status',
    },
    {
      path: ['accounting', 'tax', 'zatca', 'generate'],
      expected: '/api/v2/accounting/tax/zatca/generate',
    },
    {
      path: ['accounting', 'vouchers', 'sequence', 'preview'],
      expected: '/api/v2/accounting/vouchers/sequence/preview',
    },
    {
      path: ['accounting', 'vouchers', 'balanced'],
      expected: '/api/v2/accounting/vouchers/balanced',
    },
    // Wave 2: Custom Fields
    {
      path: ['custom-fields', 'definitions'],
      expected: '/api/v2/custom-fields/definitions',
    },
    {
      path: ['custom-fields', 'definitions', '00000000-0000-0000-0000-000000000001'],
      expected: '/api/v2/custom-fields/definitions/00000000-0000-0000-0000-000000000001',
    },
    {
      path: ['custom-fields', 'promote-other'],
      expected: '/api/v2/custom-fields/promote-other',
    },
    // Wave 2: WMS Weighbridge
    {
      path: ['wms', 'weighbridge', 'tickets'],
      expected: '/api/v2/wms/weighbridge/tickets',
    },
    {
      path: ['wms', 'weighbridge', 'tickets', 't-1', 'transition'],
      expected: '/api/v2/wms/weighbridge/tickets/t-1/transition',
    },
    // Wave 2: Shipment Weighbridge Ticket (FastAPI mounts shipments_router at /v2/shipments)
    {
      path: ['shipments', 'shp-123', 'weighbridge-ticket'],
      expected: '/v2/shipments/shp-123/weighbridge-ticket',
    },
    // Wave 3: Driver HRMS / WPS
    {
      path: ['hrms', 'drivers', 'contracts'],
      expected: '/api/v2/hrms/drivers/contracts',
    },
    {
      path: ['hrms', 'drivers', 'compliance-radar'],
      expected: '/api/v2/hrms/drivers/compliance-radar',
    },
    {
      path: ['hrms', 'drivers', 'wps', 'export'],
      expected: '/api/v2/hrms/drivers/wps/export',
    },
    // Wave 3: Host-bound WebAuthn Passkeys
    {
      path: ['auth', 'passkeys'],
      expected: '/api/v2/auth/passkeys',
    },
    {
      path: ['auth', 'passkeys', 'login', 'options'],
      expected: '/api/v2/auth/passkeys/login/options',
    },
    {
      path: ['auth', 'passkeys', 'login', 'verify'],
      expected: '/api/v2/auth/passkeys/login/verify',
    },
    {
      path: ['auth', 'passkeys', 'cred-abc'],
      expected: '/api/v2/auth/passkeys/cred-abc',
    },
  ];

  for (const c of cases) {
    assert.equal(isWave13FastApiProxyPath(c.path), true, `Expected match for /${c.path.join('/')}`);
    assert.equal(resolveWave13UpstreamPath(c.path), c.expected);
  }
});

test('Wave 1-3 BFF proxy does not intercept existing local Next.js routes', () => {
  const localPaths: string[][] = [
    ['accounting', 'tax', 'codes'],
    ['accounting', 'tax', 'returns', 'summary'],
    ['accounting', 'journals'],
    ['wms', 'overview'],
    ['wms', 'skus'],
    ['wms', 'load-builder', 'plan'],
    ['shipments', 'live'],
    ['shipments', 'abc', 'documents'],
    ['auth', 'login'],
    ['auth', 'me'],
    [],
  ];

  for (const p of localPaths) {
    assert.equal(isWave13FastApiProxyPath(p), false, `Expected non-match for /${p.join('/')}`);
    assert.equal(resolveWave13UpstreamPath(p), null);
  }
});

test('Pre-auth passkey login helper and shipment weighbridge auth enforcement helper', () => {
  assert.equal(isPreAuthWave13PasskeyPath(['auth', 'passkeys', 'login', 'options']), true);
  assert.equal(isPreAuthWave13PasskeyPath(['auth', 'passkeys', 'login', 'verify']), true);
  assert.equal(isPreAuthWave13PasskeyPath(['auth', 'passkeys', 'register', 'options']), false);
  assert.equal(isPreAuthWave13PasskeyPath(['auth', 'passkeys']), false);

  assert.equal(requiresBffAuthEnforcement(['shipments', 'shp-1', 'weighbridge-ticket']), true);
  assert.equal(requiresBffAuthEnforcement(['wms', 'weighbridge', 'tickets']), false);
  assert.equal(requiresBffAuthEnforcement(['shipments', 'live']), false);
});

test('sanitizeHostOnlySetCookie strips wildcard, root, and subdomain Domain attributes', () => {
  assert.equal(
    sanitizeHostOnlySetCookie(
      'trucker_sid=abc123; Path=/; Domain=.trucker-ye.online; HttpOnly; SameSite=Lax; Secure; Max-Age=604800'
    ),
    'trucker_sid=abc123; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=604800'
  );
  assert.equal(
    sanitizeHostOnlySetCookie('trucker_sid=xyz; domain=trucker-ye.online; HttpOnly; Path=/'),
    'trucker_sid=xyz; HttpOnly; Path=/'
  );
  assert.equal(
    sanitizeHostOnlySetCookie(
      'passkey_ctx=1; Domain=unicef.trucker-ye.online; Secure; SameSite=Strict; Path=/'
    ),
    'passkey_ctx=1; Secure; SameSite=Strict; Path=/'
  );
  // Leaves already host-only cookies intact
  assert.equal(
    sanitizeHostOnlySetCookie('trucker_sid=clean; Path=/; HttpOnly; SameSite=Lax; Secure'),
    'trucker_sid=clean; Path=/; HttpOnly; SameSite=Lax; Secure'
  );
});

test('evaluateCrossTenantSessionGuard enforces 403 cross-tenant isolation and allows matching or super admin', () => {
  // Cookie tenant_slug mismatch on sibling host
  const cookieMismatch = evaluateCrossTenantSessionGuard({
    hostSlug: 'ycg',
    cookieTenantSlug: 'unicef',
    hasAuthenticatedSession: false,
  });
  assert.equal(cookieMismatch?.status, 403);
  assert.equal(cookieMismatch?.code, 'CROSS_TENANT_SESSION_MISMATCH');

  // Authenticated session mismatch on sibling host
  const sessionMismatch = evaluateCrossTenantSessionGuard({
    hostSlug: 'ycg',
    sessionTenantSlug: 'unicef',
    sessionRole: 'CARRIER_ADMIN',
    hasAuthenticatedSession: true,
  });
  assert.equal(sessionMismatch?.status, 403);
  assert.equal(sessionMismatch?.code, 'CROSS_TENANT_SESSION_MISMATCH');

  // Header x-tenant-slug mismatch on sibling host
  const headerMismatch = evaluateCrossTenantSessionGuard({
    hostSlug: 'ycg',
    headerTenantSlug: 'unicef',
    hasAuthenticatedSession: false,
  });
  assert.equal(headerMismatch?.status, 403);
  assert.equal(headerMismatch?.code, 'CROSS_TENANT_SESSION_MISMATCH');

  // Matching tenant allowed
  assert.equal(
    evaluateCrossTenantSessionGuard({
      hostSlug: 'unicef',
      headerTenantSlug: 'unicef',
      cookieTenantSlug: 'unicef',
      sessionTenantSlug: 'unicef',
      sessionRole: 'NGO_ADMIN',
      hasAuthenticatedSession: true,
    }),
    null
  );

  // SUPER_ADMIN and PLATFORM_OPS allowed cross-tenant
  assert.equal(
    evaluateCrossTenantSessionGuard({
      hostSlug: 'ycg',
      cookieTenantSlug: 'unicef',
      sessionTenantSlug: 'platform-root',
      sessionRole: 'SUPER_ADMIN',
      hasAuthenticatedSession: true,
    }),
    null
  );
  assert.equal(
    evaluateCrossTenantSessionGuard({
      hostSlug: 'ycg',
      sessionTenantSlug: 'platform-root',
      sessionRole: 'PLATFORM_OPS',
      hasAuthenticatedSession: true,
    }),
    null
  );
});

test('SEC-005: verifyBearerTokenSync and proxyWave13ToFastApi block fake Bearer tokens and enforce cross-tenant 403 for JWT callers', async () => {
  const prevSecret = process.env.JWT_SECRET_KEY;
  const secret = 'test-sec005-wave-bff-jwt-secret-32chars!';
  process.env.JWT_SECRET_KEY = secret;

  try {
    assert.equal(verifyBearerTokenSync('Bearer fake'), null);
    assert.equal(verifyBearerTokenSync('Bearer '), null);
    assert.equal(verifyBearerTokenSync('Basic dXNlcjpwYXNz'), null);

    const expiredJwt = makeHs256Jwt(
      {
        sub: '00000000-0000-0000-0000-000000000001',
        role: 'CARRIER_ADMIN',
        tenant_slug: 'unicef',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      secret
    );
    assert.equal(verifyBearerTokenSync(`Bearer ${expiredJwt}`), null);

    const unicefJwt = makeHs256Jwt(
      {
        sub: '00000000-0000-0000-0000-000000000001',
        role: 'CARRIER_ADMIN',
        tenant_slug: 'unicef',
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secret
    );
    const verified = verifyBearerTokenSync(`Bearer ${unicefJwt}`);
    assert.deepEqual(verified, { role: 'CARRIER_ADMIN', tslug: 'unicef' });

    // Fake Bearer on shipment weighbridge-ticket MUST return 401
    const fakeReq = new NextRequest(
      'https://ycg.trucker-ye.online/api/v2/shipments/shp-1/weighbridge-ticket',
      {
        method: 'POST',
        headers: { authorization: 'Bearer fake', 'content-type': 'application/json' },
        body: JSON.stringify({ vehicle_plate: 'YE-123' }),
      }
    );
    const fakeRes = await proxyWave13ToFastApi(
      fakeReq,
      ['shipments', 'shp-1', 'weighbridge-ticket'],
      { requestHostSlug: 'ycg' }
    );
    assert.equal(fakeRes.status, 401);

    // Valid JWT for tenant 'unicef' targeting host 'ycg' MUST return 403 CROSS_TENANT_SESSION_MISMATCH
    const crossReq = new NextRequest(
      'https://ycg.trucker-ye.online/api/v2/shipments/shp-1/weighbridge-ticket',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${unicefJwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ vehicle_plate: 'YE-123' }),
      }
    );
    const crossRes = await proxyWave13ToFastApi(
      crossReq,
      ['shipments', 'shp-1', 'weighbridge-ticket'],
      { requestHostSlug: 'ycg' }
    );
    assert.equal(crossRes.status, 403);
    const crossBody = (await crossRes.json()) as { code?: string };
    assert.equal(crossBody.code, 'CROSS_TENANT_SESSION_MISMATCH');
  } finally {
    if (prevSecret === undefined) {
      delete process.env.JWT_SECRET_KEY;
    } else {
      process.env.JWT_SECRET_KEY = prevSecret;
    }
  }
});
