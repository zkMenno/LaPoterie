import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

function cookiePair(setCookieHeader, name) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const item of list) {
    const first = String(item).split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) return first;
  }
  return '';
}

async function login(app, identifier, password) {
  return app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier, password } });
}

test('Seed users must change their password on first sign-in; admin reset re-arms it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-forcepw-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });

  try {
    // All 4 seeded family accounts are flagged on first sign-in
    for (const [name, pw] of [
      ['menno', 'lapoterie-dev-9'],
      ['joscelyne', 'lapoterie-dev-9'],
      ['tim', 'lapoterie-dev-11'],
      ['chloe', 'lapoterie-dev-11'],
    ]) {
      const res = await login(app, name, pw);
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().user.mustChangePassword, true, `${name} should be flagged`);
    }

    const chloe = await login(app, 'chloe', 'lapoterie-dev-11');
    const chloeCookie = cookiePair(chloe.headers['set-cookie'], 'lp_session');

    // /api/auth/me also reports the flag (so a page reload still shows the prompt)
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: chloeCookie } });
    assert.equal(me.json().user.mustChangePassword, true);

    // Wrong current password is rejected; re-using the same password is rejected
    const wrong = await app.inject({
      method: 'POST', url: '/api/account/change-password', headers: { cookie: chloeCookie },
      payload: { currentPassword: 'nope-nope-nope', newPassword: 'chloe-own-pass-1' },
    });
    assert.equal(wrong.statusCode, 400);
    const same = await app.inject({
      method: 'POST', url: '/api/account/change-password', headers: { cookie: chloeCookie },
      payload: { currentPassword: 'lapoterie-dev-11', newPassword: 'lapoterie-dev-11' },
    });
    assert.equal(same.statusCode, 400);

    // A real change clears the flag
    const ok = await app.inject({
      method: 'POST', url: '/api/account/change-password', headers: { cookie: chloeCookie },
      payload: { currentPassword: 'lapoterie-dev-11', newPassword: 'chloe-own-pass-1' },
    });
    assert.equal(ok.statusCode, 200);
    const me2 = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: chloeCookie } });
    assert.equal(me2.json().user.mustChangePassword, false);
    const relogin = await login(app, 'chloe', 'chloe-own-pass-1');
    assert.equal(relogin.json().user.mustChangePassword, false);

    // Super admin resetting someone's password makes it temporary again
    const menno = await login(app, 'menno', 'lapoterie-dev-9');
    const mennoCookie = cookiePair(menno.headers['set-cookie'], 'lp_session');
    const reset = await app.inject({
      method: 'POST', url: '/api/admin/reset-password', headers: { cookie: mennoCookie },
      payload: { userId: relogin.json().user.id, newPassword: 'temporary-123' },
    });
    assert.equal(reset.statusCode, 200);
    const afterReset = await login(app, 'chloe', 'temporary-123');
    assert.equal(afterReset.json().user.mustChangePassword, true);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration: existing family accounts that never signed in get flagged; active ones do not', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-forcepw-mig-'));
  const dbPath = path.join(tmpDir, 'test.db');

  // Build once, then simulate an older DB without the column
  const first = await buildApp({ dbPath, rootDir: process.cwd() });
  await first.close();
  const raw = new DatabaseSync(dbPath);
  raw.exec('ALTER TABLE users DROP COLUMN must_change_password;');
  raw.exec("UPDATE users SET last_seen_at = '2026-12-01 10:00:00' WHERE username = 'tim';");
  raw.close();

  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  try {
    const tim = await login(app, 'tim', 'lapoterie-dev-11');
    assert.equal(tim.json().user.mustChangePassword, false);
    const jos = await login(app, 'joscelyne', 'lapoterie-dev-9');
    assert.equal(jos.json().user.mustChangePassword, true);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration: accounts already linked to Google OAuth clear temporary password & mustChangePassword', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-oauth-mig-'));
  const dbPath = path.join(tmpDir, 'test.db');

  const first = await buildApp({ dbPath, rootDir: process.cwd() });
  await first.close();

  // Simulate a pre-fix DB where Menno already signed in via Google OAuth while still carrying must_change_password = 1
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key = 'migration.oauth_password_optional_v1_applied';");
  raw.exec("UPDATE users SET google_sub = 'google-sub-existing-menno', must_change_password = 1 WHERE username = 'menno';");
  raw.close();

  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  try {
    const checkDb = new DatabaseSync(dbPath);
    const row = checkDb.prepare("SELECT password_hash, must_change_password FROM users WHERE username = 'menno'").get();
    checkDb.close();
    assert.equal(row.must_change_password, 0, 'Existing Google-linked user should not be forced to change password');
    assert.equal(row.password_hash, '', 'Unused temporary password should be cleared for Google-linked user');

    // Old temporary password must be rejected
    const badLogin = await login(app, 'menno', 'lapoterie-dev-9');
    assert.equal(badLogin.statusCode, 401);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
