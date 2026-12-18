import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

function extractCookieValue(setCookieHeader, name) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const item of list) {
    const first = String(item).split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) {
      return first.slice(eq + 1).trim();
    }
  }
  return null;
}

function cookiePair(setCookieHeader, name) {
  const val = extractCookieValue(setCookieHeader, name);
  return val ? `${name}=${val}` : '';
}

function saveEnv(keys) {
  const saved = {};
  for (const k of keys) saved[k] = process.env[k];
  return saved;
}

function restoreEnv(saved) {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

test('Account settings: profile/email update, password change, sign-out other devices', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-acct-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });

  try {
    // Login Tim on two separate devices
    const login1 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    assert.equal(login1.statusCode, 200);
    const cookie1 = cookiePair(login1.headers['set-cookie'], 'lp_session');

    const login2 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    assert.equal(login2.statusCode, 200);
    const cookie2 = cookiePair(login2.headers['set-cookie'], 'lp_session');

    // Account details show 2 active sessions
    const acctRes = await app.inject({
      method: 'GET',
      url: '/api/account',
      headers: { cookie: cookie1 },
    });
    assert.equal(acctRes.statusCode, 200);
    assert.equal(acctRes.json().activeSessionCount, 2);
    assert.equal(acctRes.json().hasPassword, true);
    assert.equal(acctRes.json().googleLinked, false);

    // Update profile: displayName, normalized lowercase email, eyeHeightM, walkSpeedMps
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/account/profile',
      headers: { cookie: cookie1 },
      payload: {
        displayName: 'Tim V',
        email: '  TIM.NEW@Example.FR  ',
        eyeHeightM: 1.81,
        walkSpeedMps: 2.2,
      },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().user.displayName, 'Tim V');
    assert.equal(patchRes.json().user.email, 'tim.new@example.fr');
    assert.equal(patchRes.json().user.eyeHeightM, 1.81);
    assert.equal(patchRes.json().user.walkSpeedMps, 2.2);

    // Email uniqueness conflict returns 409
    const conflictRes = await app.inject({
      method: 'PATCH',
      url: '/api/account/profile',
      headers: { cookie: cookie1 },
      payload: { email: 'menno@lapoterie.local' },
    });
    assert.equal(conflictRes.statusCode, 409);

    // Sign out other devices revokes cookie2 while keeping cookie1 active
    const signOutOthers = await app.inject({
      method: 'POST',
      url: '/api/account/sign-out-other-devices',
      headers: { cookie: cookie1 },
      payload: {},
    });
    assert.equal(signOutOthers.statusCode, 200);
    assert.equal(signOutOthers.json().revokedSessions, 1);
    assert.equal(signOutOthers.json().activeSessionCount, 1);

    const me2 = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookie2 },
    });
    assert.equal(me2.json().user, null);

    // Create another session for Tim, then change password -> revokes other session
    const login3 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim.new@example.fr', password: 'lapoterie-dev-11' },
    });
    assert.equal(login3.statusCode, 200);
    const cookie3 = cookiePair(login3.headers['set-cookie'], 'lp_session');

    // Wrong current password rejected
    const badPw = await app.inject({
      method: 'POST',
      url: '/api/account/change-password',
      headers: { cookie: cookie1 },
      payload: { currentPassword: 'wrong-password', newPassword: 'new-strong-password' },
    });
    assert.equal(badPw.statusCode, 400);

    // Valid password change revokes cookie3, keeps cookie1 alive
    const goodPw = await app.inject({
      method: 'POST',
      url: '/api/account/change-password',
      headers: { cookie: cookie1 },
      payload: { currentPassword: 'lapoterie-dev-11', newPassword: 'new-strong-password' },
    });
    assert.equal(goodPw.statusCode, 200);
    assert.equal(goodPw.json().revokedSessions, 1);

    const me1StillAlive = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookie1 },
    });
    assert.equal(me1StillAlive.json().user.username, 'tim');

    const me3Revoked = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookie3 },
    });
    assert.equal(me3Revoked.json().user, null);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Super Admin console: strict 403 for non-admins, user management, health, cleanup, masked integrations & test email', async () => {
  const envKeys = [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'SCALEWAY_TEM_SECRET_KEY',
    'SCALEWAY_TEM_PROJECT_ID',
    'SCALEWAY_TEM_REGION',
    'EMAIL_FROM',
  ];
  const saved = saveEnv(envKeys);
  process.env.GOOGLE_CLIENT_ID = 'google-client-id-12345678';
  process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret-topsecret';
  process.env.SCALEWAY_TEM_SECRET_KEY = 'scw-secret-key-topsecret99';
  process.env.SCALEWAY_TEM_PROJECT_ID = 'proj-uuid-12345678';
  process.env.SCALEWAY_TEM_REGION = 'fr-par';
  process.env.EMAIL_FROM = 'La Poterie 3D <noreply@lapoterie.example>';

  const sentEmails = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-superadmin-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(path.join(uploadsDir, 'small', 'models'), { recursive: true });
  fs.mkdirSync(path.join(uploadsDir, 'splats'), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, 'small', 'models', 'chair.glb'), Buffer.alloc(1024));
  fs.writeFileSync(path.join(uploadsDir, 'splats', 'site.spz'), Buffer.alloc(4096));

  const app = await buildApp({
    dbPath,
    uploadsDir,
    rootDir: process.cwd(),
    emailSender: async (params) => {
      sentEmails.push(params);
      return { ok: true, messageId: 'tem-msg-123' };
    },
  });

  try {
    const loginTim = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    const timCookie = cookiePair(loginTim.headers['set-cookie'], 'lp_session');
    const timId = loginTim.json().user.id;

    // Non-admin receives 403 on EVERY Super Admin endpoint
    const adminEndpoints = [
      { method: 'GET', url: '/api/admin/users' },
      { method: 'POST', url: '/api/admin/users', payload: { displayName: 'X', email: 'x@example.com', password: 'password123', homeId: 9 } },
      { method: 'DELETE', url: `/api/admin/users/${timId}` },
      { method: 'POST', url: `/api/admin/users/${timId}/revoke-sessions`, payload: {} },
      { method: 'GET', url: '/api/admin/integrations' },
      { method: 'POST', url: '/api/admin/test-email', payload: {} },
      { method: 'GET', url: '/api/admin/system-health' },
      { method: 'POST', url: '/api/admin/maintenance/cleanup', payload: {} },
    ];
    for (const ep of adminEndpoints) {
      const res = await app.inject({
        ...ep,
        headers: { cookie: timCookie },
      });
      assert.equal(res.statusCode, 403, `Expected 403 for Tim on ${ep.method} ${ep.url}`);
    }

    // Login as Menno (Super Admin)
    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    const mennoCookie = cookiePair(loginMenno.headers['set-cookie'], 'lp_session');

    // Add editor to House 11 as Menno, then list users, then delete
    const addRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie: mennoCookie },
      payload: { displayName: 'Designer', email: 'designer@example.fr', password: 'password123', homeId: 11 },
    });
    assert.equal(addRes.statusCode, 201);
    const designerId = addRes.json().user.id;
    assert.equal(addRes.json().user.homeId, 11);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: mennoCookie },
    });
    assert.equal(listRes.statusCode, 200);
    const timRow = listRes.json().users.find((u) => u.id === timId);
    assert.equal(timRow.activeSessionCount, 1);
    assert.ok(timRow.lastSeenAt);

    // Revoke Tim's sessions
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${timId}/revoke-sessions`,
      headers: { cookie: mennoCookie },
      payload: {},
    });
    assert.equal(revokeRes.statusCode, 200);
    assert.equal(revokeRes.json().revokedSessions, 1);

    const timCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: timCookie },
    });
    assert.equal(timCheck.json().user, null);

    // Delete added editor
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${designerId}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delRes.statusCode, 200);

    // Integrations endpoint NEVER echoes raw secrets
    const intRes = await app.inject({
      method: 'GET',
      url: '/api/admin/integrations',
      headers: { cookie: mennoCookie },
    });
    assert.equal(intRes.statusCode, 200);
    assert.equal(intRes.body.includes('google-client-secret-topsecret'), false);
    assert.equal(intRes.body.includes('scw-secret-key-topsecret99'), false);
    assert.equal(intRes.json().googleOAuth.configured, true);
    assert.equal(intRes.json().scalewayTem.configured, true);

    // Send test email
    const testEmailRes = await app.inject({
      method: 'POST',
      url: '/api/admin/test-email',
      headers: { cookie: mennoCookie },
      payload: { toEmail: 'menno@lapoterie.local' },
    });
    assert.equal(testEmailRes.statusCode, 200);
    assert.equal(testEmailRes.json().messageId, 'tem-msg-123');
    assert.equal(sentEmails.length, 1);

    // System health reports DB size, small vs splats split, and AI quota
    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/admin/system-health',
      headers: { cookie: mennoCookie },
    });
    assert.equal(healthRes.statusCode, 200);
    const health = healthRes.json();
    assert.ok(health.dbSizeBytes > 0);
    assert.equal(health.diskUsage.smallBytes, 1024);
    assert.equal(health.diskUsage.smallFileCount, 1);
    assert.equal(health.diskUsage.splatsBytes, 4096);
    assert.equal(health.diskUsage.splatsFileCount, 1);
    assert.equal(health.ai3dQuota.dailyCap, 15);

    // Seed an expired session & import cache row, then run cleanup
    const rawDb = new DatabaseSync(dbPath);
    rawDb
      .prepare("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, 'expiredhash', '2020-01-01 00:00:00')")
      .run(timId);
    rawDb
      .prepare("INSERT INTO import_cache (cache_key, kind, payload_json) VALUES ('k1', 'url', '{}')")
      .run();
    rawDb.close();

    const cleanupRes = await app.inject({
      method: 'POST',
      url: '/api/admin/maintenance/cleanup',
      headers: { cookie: mennoCookie },
      payload: { clearImportCache: true },
    });
    assert.equal(cleanupRes.statusCode, 200);
    assert.equal(cleanupRes.json().clearedExpiredSessions, 1);
    assert.equal(cleanupRes.json().clearedImportCache, 1);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
  }
});

test('Google OAuth 2.0: PKCE whitelist match, unknown-email rejection, unlink, and provider-disabled fallback', async () => {
  const envKeys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SCALEWAY_TEM_SECRET_KEY', 'SCALEWAY_TEM_PROJECT_ID', 'EMAIL_FROM'];
  const saved = saveEnv(envKeys);
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.SCALEWAY_TEM_SECRET_KEY;
  delete process.env.SCALEWAY_TEM_PROJECT_ID;
  delete process.env.EMAIL_FROM;

  let mockUserInfo = { sub: 'google-sub-menno-1', email: 'menno@lapoterie.local', email_verified: true };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-oauth-test-'));
  const dbPath = path.join(tmpDir, 'test.db');

  const app = await buildApp({
    dbPath,
    rootDir: process.cwd(),
    oauthFetch: async (url) => {
      const target = String(url);
      if (target.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-access-token' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(JSON.stringify(mockUserInfo), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    },
  });

  try {
    // 1. Provider-disabled graceful fallback
    const disabledProviders = await app.inject({ method: 'GET', url: '/api/auth/providers' });
    assert.equal(disabledProviders.statusCode, 200);
    assert.equal(disabledProviders.json().google.enabled, false);
    assert.equal(disabledProviders.json().email.enabled, false);

    const disabledGoogle = await app.inject({ method: 'GET', url: '/api/auth/google' });
    assert.equal(disabledGoogle.statusCode, 503);

    const disabledMagic = await app.inject({
      method: 'POST',
      url: '/api/auth/magic-link',
      payload: { email: 'menno@lapoterie.local' },
    });
    assert.equal(disabledMagic.statusCode, 503);

    // 2. Enable Google OAuth
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';

    const enabledProviders = await app.inject({ method: 'GET', url: '/api/auth/providers' });
    assert.equal(enabledProviders.json().google.enabled, true);

    // Start OAuth flow -> PKCE + signed HttpOnly state cookie
    const startRes = await app.inject({ method: 'GET', url: '/api/auth/google' });
    assert.equal(startRes.statusCode, 302);
    const loc = new URL(startRes.headers.location);
    assert.equal(loc.origin, 'https://accounts.google.com');
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(loc.searchParams.get('code_challenge'));
    const stateParam = loc.searchParams.get('state');
    const stateCookie = cookiePair(startRes.headers['set-cookie'], 'lp_oauth_state');
    assert.ok(stateCookie);

    // 3. Whitelisted email signs in and links google_sub
    const cbOk = await app.inject({
      method: 'GET',
      url: `/api/auth/callback/google?code=auth-code-1&state=${encodeURIComponent(stateParam)}`,
      headers: { cookie: stateCookie },
    });
    assert.equal(cbOk.statusCode, 302);
    assert.equal(cbOk.headers.location, '/');
    const sessionCookie = cookiePair(cbOk.headers['set-cookie'], 'lp_session');
    assert.ok(sessionCookie);

    const acct = await app.inject({
      method: 'GET',
      url: '/api/account',
      headers: { cookie: sessionCookie },
    });
    assert.equal(acct.json().user.username, 'menno');
    assert.equal(acct.json().user.mustChangePassword, false, 'Google OAuth must not force a password change');
    assert.equal(acct.json().googleLinked, true);
    assert.equal(acct.json().hasPassword, false, 'Unused seeded temporary password is cleared on Google OAuth sign-in');

    // Old seeded temporary password can no longer be used
    const oldTempLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    assert.equal(oldTempLogin.statusCode, 401);

    // Unlink Google is blocked while passwordless so user cannot lock themselves out
    const blockedUnlink = await app.inject({
      method: 'POST',
      url: '/api/account/unlink-google',
      headers: { cookie: sessionCookie },
      payload: {},
    });
    assert.equal(blockedUnlink.statusCode, 400);

    // Optionally setting a password works without a current password, then unlinking Google succeeds
    const setPw = await app.inject({
      method: 'POST',
      url: '/api/account/change-password',
      headers: { cookie: sessionCookie },
      payload: { newPassword: 'menno-optional-pass-1' },
    });
    assert.equal(setPw.statusCode, 200);

    const unlinkRes = await app.inject({
      method: 'POST',
      url: '/api/account/unlink-google',
      headers: { cookie: sessionCookie },
      payload: {},
    });
    assert.equal(unlinkRes.statusCode, 200);
    assert.equal(unlinkRes.json().googleLinked, false);

    // 4. Unknown Google email is REJECTED and NEVER creates an account
    mockUserInfo = { sub: 'google-sub-stranger', email: 'stranger@example.com', email_verified: true };
    const start2 = await app.inject({ method: 'GET', url: '/api/auth/google' });
    const state2 = new URL(start2.headers.location).searchParams.get('state');
    const stateCookie2 = cookiePair(start2.headers['set-cookie'], 'lp_oauth_state');

    const cbReject = await app.inject({
      method: 'GET',
      url: `/api/auth/callback/google?code=auth-code-2&state=${encodeURIComponent(state2)}`,
      headers: { cookie: stateCookie2 },
    });
    assert.equal(cbReject.statusCode, 302);
    assert.equal(cbReject.headers.location, '/?auth_error=google_not_whitelisted');
    assert.equal(extractCookieValue(cbReject.headers['set-cookie'], 'lp_session'), null);

    // Verify user count is still exactly 4
    const rawDb = new DatabaseSync(dbPath);
    const countRow = rawDb.prepare('SELECT COUNT(*) as c FROM users').get();
    rawDb.close();
    assert.equal(countRow.c, 4);

    // 5. Tampered state cookie is rejected
    const cbBadState = await app.inject({
      method: 'GET',
      url: `/api/auth/callback/google?code=auth-code-3&state=${encodeURIComponent(state2)}`,
      headers: { cookie: 'lp_oauth_state=tampered.value' },
    });
    assert.equal(cbBadState.statusCode, 302);
    assert.equal(cbBadState.headers.location, '/?auth_error=google_state_invalid');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
  }
});

test('Scaleway TEM: magic link & password reset anti-enumeration, single-use, and expiry', async () => {
  const envKeys = ['SCALEWAY_TEM_SECRET_KEY', 'SCALEWAY_TEM_PROJECT_ID', 'SCALEWAY_TEM_REGION', 'EMAIL_FROM'];
  const saved = saveEnv(envKeys);
  process.env.SCALEWAY_TEM_SECRET_KEY = 'scw-test-secret';
  process.env.SCALEWAY_TEM_PROJECT_ID = 'scw-test-project';
  process.env.SCALEWAY_TEM_REGION = 'fr-par';
  process.env.EMAIL_FROM = 'noreply@lapoterie.example';

  const sent = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-tem-test-'));
  const dbPath = path.join(tmpDir, 'test.db');

  const app = await buildApp({
    dbPath,
    rootDir: process.cwd(),
    emailSender: async (params) => {
      sent.push(params);
      return { ok: true, messageId: `msg-${sent.length}` };
    },
  });

  try {
    // 1. Unknown email still returns 200 { ok: true } (anti-enumeration) and sends NO email
    const unknownMagic = await app.inject({
      method: 'POST',
      url: '/api/auth/magic-link',
      payload: { email: 'nobody@example.com' },
    });
    assert.equal(unknownMagic.statusCode, 200);
    assert.equal(unknownMagic.json().ok, true);
    assert.equal(sent.length, 0);

    // 2. Existing user receives magic link email
    const knownMagic = await app.inject({
      method: 'POST',
      url: '/api/auth/magic-link',
      payload: { email: 'chloe@lapoterie.local' },
    });
    assert.equal(knownMagic.statusCode, 200);
    assert.equal(sent.length, 1);
    const magicMatch = sent[0].text.match(/\/api\/auth\/magic-login\?token=([^\s]+)/);
    assert.ok(magicMatch, 'Magic login URL should be present in email');
    const magicToken = decodeURIComponent(magicMatch[1]);

    // First use succeeds and creates session
    const magicLogin1 = await app.inject({
      method: 'GET',
      url: `/api/auth/magic-login?token=${encodeURIComponent(magicToken)}`,
    });
    assert.equal(magicLogin1.statusCode, 302);
    assert.equal(magicLogin1.headers.location, '/');
    const chloeCookie = cookiePair(magicLogin1.headers['set-cookie'], 'lp_session');
    assert.ok(chloeCookie);

    const meChloe = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: chloeCookie },
    });
    assert.equal(meChloe.json().user.username, 'chloe');

    // Second use of same token is rejected (single-use)
    const magicLogin2 = await app.inject({
      method: 'GET',
      url: `/api/auth/magic-login?token=${encodeURIComponent(magicToken)}`,
    });
    assert.equal(magicLogin2.statusCode, 302);
    assert.equal(magicLogin2.headers.location, '/?auth_error=magic_link_invalid');

    // 3. Expired magic-link token is rejected
    const magicReq2 = await app.inject({
      method: 'POST',
      url: '/api/auth/magic-link',
      payload: { email: 'chloe@lapoterie.local' },
    });
    assert.equal(magicReq2.statusCode, 200);
    const expiredToken = decodeURIComponent(
      sent[1].text.match(/\/api\/auth\/magic-login\?token=([^\s]+)/)[1]
    );
    const rawDb = new DatabaseSync(dbPath);
    rawDb.prepare("UPDATE email_tokens SET expires_at = '2020-01-01 00:00:00' WHERE used_at IS NULL").run();
    rawDb.close();

    const expiredLogin = await app.inject({
      method: 'GET',
      url: `/api/auth/magic-login?token=${encodeURIComponent(expiredToken)}`,
    });
    assert.equal(expiredLogin.statusCode, 302);
    assert.equal(expiredLogin.headers.location, '/?auth_error=magic_link_invalid');

    // 4. Forgot password & reset-password-token (single-use + revokes old sessions)
    const forgotRes = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      payload: { email: 'chloe@lapoterie.local' },
    });
    assert.equal(forgotRes.statusCode, 200);
    assert.equal(sent.length, 3);
    const resetMatch = sent[2].text.match(/\?reset_token=([^\s]+)/);
    assert.ok(resetMatch, 'Reset token URL should be present in email');
    const resetToken = decodeURIComponent(resetMatch[1]);

    const resetOk = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password-token',
      payload: { token: resetToken, newPassword: 'brand-new-chloe-password' },
    });
    assert.equal(resetOk.statusCode, 200);
    assert.equal(resetOk.json().user.username, 'chloe');

    // Old chloeCookie session was revoked
    const oldSessionCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: chloeCookie },
    });
    assert.equal(oldSessionCheck.json().user, null);

    // Reusing reset token fails
    const resetReuse = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password-token',
      payload: { token: resetToken, newPassword: 'another-password-123' },
    });
    assert.equal(resetReuse.statusCode, 400);

    // Login with new password succeeds
    const loginNewPw = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'chloe', password: 'brand-new-chloe-password' },
    });
    assert.equal(loginNewPw.statusCode, 200);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
  }
});

test('Super Admin Gaussian Splatting (.spz/.splat/.ply): upload, list, serve, delete, and non-admin 403', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-splat-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const app = await buildApp({ dbPath, uploadsDir, rootDir: process.cwd() });

  try {
    const loginTim = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    const timCookie = cookiePair(loginTim.headers['set-cookie'], 'lp_session');

    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    const mennoCookie = cookiePair(loginMenno.headers['set-cookie'], 'lp_session');

    const boundary = '----LaPoterieSplatTestBoundary';
    const makeMultipart = (filename, content) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="date"\r\n\r\n2026-09-15\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nHouse 9 Walkaround\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`
        ),
        Buffer.from(content),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

    // Non-admin (Tim) gets 403
    const timUpload = await app.inject({
      method: 'POST',
      url: '/api/admin/splats',
      headers: {
        cookie: timCookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: makeMultipart('walkaround.spz', 'SPZ-MOCK-BYTES'),
    });
    assert.equal(timUpload.statusCode, 403);

    // Invalid extension rejected for Menno
    const badExt = await app.inject({
      method: 'POST',
      url: '/api/admin/splats',
      headers: {
        cookie: mennoCookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: makeMultipart('malware.exe', 'BAD'),
    });
    assert.equal(badExt.statusCode, 400);

    // Valid .spz upload succeeds for Menno
    const okUpload = await app.inject({
      method: 'POST',
      url: '/api/admin/splats',
      headers: {
        cookie: mennoCookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: makeMultipart('walkaround.spz', 'SPZ-MOCK-BINARY-PAYLOAD'),
    });
    assert.equal(okUpload.statusCode, 201);
    const splat = okUpload.json().splat;
    assert.equal(splat.title, 'House 9 Walkaround');
    assert.equal(splat.date, '2026-09-15');
    assert.match(splat.filename, /\.spz$/);

    // Public list & file serving work
    const listRes = await app.inject({ method: 'GET', url: '/api/splats' });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.json().splats.length, 1);

    const fileRes = await app.inject({ method: 'GET', url: splat.url });
    assert.equal(fileRes.statusCode, 200);
    assert.equal(fileRes.body, 'SPZ-MOCK-BINARY-PAYLOAD');

    // Non-admin delete rejected with 403
    const timDel = await app.inject({
      method: 'DELETE',
      url: `/api/admin/splats/${splat.id}`,
      headers: { cookie: timCookie },
    });
    assert.equal(timDel.statusCode, 403);

    // Super Admin delete removes row and file
    const mennoDel = await app.inject({
      method: 'DELETE',
      url: `/api/admin/splats/${splat.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(mennoDel.statusCode, 200);

    const afterList = await app.inject({ method: 'GET', url: '/api/splats' });
    assert.equal(afterList.json().splats.length, 0);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Secondary whitelisted emails: admin update, conflict check, password login, Google OAuth, and magic link', async () => {
  const saved = saveEnv([
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'PUBLIC_ORIGIN',
    'SCALEWAY_TEM_SECRET_KEY',
    'SCALEWAY_TEM_PROJECT_ID',
    'SCALEWAY_TEM_REGION',
    'EMAIL_FROM',
  ]);
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.PUBLIC_ORIGIN = 'https://lapoterie.example';
  process.env.SCALEWAY_TEM_SECRET_KEY = 'scw-secret-key';
  process.env.SCALEWAY_TEM_PROJECT_ID = 'scw-project-id';
  process.env.SCALEWAY_TEM_REGION = 'fr-par';
  process.env.EMAIL_FROM = 'noreply@lapoterie.example';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-alt-emails-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const sent = [];

  const mockOAuthFetch = async (url) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'tok-alt' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        sub: 'google-sub-chloe-alt',
        email: 'chloe-alt@example.test',
        email_verified: true,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const app = await buildApp({
    dbPath,
    uploadsDir,
    rootDir: process.cwd(),
    oauthFetch: mockOAuthFetch,
    emailSender: async (params) => {
      sent.push(params);
      return { id: `msg-${sent.length}` };
    },
  });

  try {
    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    const mennoCookie = cookiePair(loginMenno.headers['set-cookie'], 'lp_session');

    const loginTim = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    const timCookie = cookiePair(loginTim.headers['set-cookie'], 'lp_session');

    const usersRes = await app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: mennoCookie },
    });
    const users = usersRes.json().users;
    const chloe = users.find((u) => u.username === 'chloe');
    const tim = users.find((u) => u.username === 'tim');
    assert.ok(chloe && tim);

    // Non-admin gets 403
    const timPatch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${chloe.id}/emails`,
      headers: { cookie: timCookie },
      payload: { altEmails: ['chloe-alt@example.test'] },
    });
    assert.equal(timPatch.statusCode, 403);

    // Conflict with another user's primary email returns 409
    const conflictPatch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${chloe.id}/emails`,
      headers: { cookie: mennoCookie },
      payload: { altEmails: [tim.email] },
    });
    assert.equal(conflictPatch.statusCode, 409);

    // Super Admin adds a secondary email to Chloe
    const okPatch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${chloe.id}/emails`,
      headers: { cookie: mennoCookie },
      payload: { altEmails: 'Chloe-Alt@Example.test, ' + chloe.email },
    });
    assert.equal(okPatch.statusCode, 200);
    assert.deepEqual(okPatch.json().user.altEmails, ['chloe-alt@example.test']);

    // Password login works using the secondary email
    const altPwLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'chloe-alt@example.test', password: 'lapoterie-dev-11' },
    });
    assert.equal(altPwLogin.statusCode, 200);
    assert.equal(altPwLogin.json().user.id, chloe.id);

    // Google OAuth matches Chloe via her secondary email without creating a second account
    const start = await app.inject({ method: 'GET', url: '/api/auth/google' });
    const stateCookie = cookiePair(start.headers['set-cookie'], 'lp_oauth_state');
    const stateParam = new URL(start.headers.location).searchParams.get('state');
    const cb = await app.inject({
      method: 'GET',
      url: `/api/auth/callback/google?code=auth-alt&state=${encodeURIComponent(stateParam)}`,
      headers: { cookie: stateCookie },
    });
    assert.equal(cb.statusCode, 302);
    assert.equal(cb.headers.location, '/');
    const chloeGoogleCookie = cookiePair(cb.headers['set-cookie'], 'lp_session');
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: chloeGoogleCookie },
    });
    assert.equal(me.json().user.id, chloe.id);

    // Magic-link request with the secondary email delivers to that secondary address
    const magic = await app.inject({
      method: 'POST',
      url: '/api/auth/magic-link',
      payload: { email: 'chloe-alt@example.test' },
    });
    assert.equal(magic.statusCode, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].toEmail, 'chloe-alt@example.test');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
  }
});

