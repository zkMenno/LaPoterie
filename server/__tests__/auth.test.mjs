import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  return { app, tmpDir };
}

test('Public view-only mode, anti-bot headers, per-house editors, CSRF, and admin reset', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Anti-indexing robots.txt & X-Robots-Tag header
    const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
    assert.equal(robots.statusCode, 200);
    assert.match(robots.body, /Disallow: \//);
    assert.match(robots.body, /GPTBot/);
    assert.match(robots.body, /ClaudeBot/);
    assert.match(robots.headers['x-robots-tag'], /noindex/);

    // 2. Public view-only visitor can read site, models, and /api/auth/me (user: null, no emails!)
    const meAnon = await app.inject({ method: 'GET', url: '/api/auth/me' });
    assert.equal(meAnon.statusCode, 200);
    assert.equal(meAnon.json().user, null);
    assert.equal(meAnon.json().family.length, 4);
    assert.equal('email' in meAnon.json().family[0], false);

    const siteAnon = await app.inject({ method: 'GET', url: '/api/site' });
    assert.equal(siteAnon.statusCode, 200);
    assert.equal(siteAnon.json().siteConfig.parcels.length, 4);

    const glbAnon = await app.inject({ method: 'GET', url: '/protected/models/house9.glb' });
    assert.equal(glbAnon.statusCode, 200);
    assert.equal(glbAnon.headers['content-type'], 'model/gltf-binary');

    // 3. Unauthenticated visitor CANNOT mutate profile or manage editors
    const editAnon = await app.inject({
      method: 'POST',
      url: '/api/house/editors',
      payload: { displayName: 'Intruder', email: 'x@y.z', password: 'password123' },
    });
    assert.equal(editAnon.statusCode, 401);

    // 4. Cross-origin POST is rejected (CSRF)
    const csrf = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: 'lapoterie.example', origin: 'https://evil.example' },
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    assert.equal(csrf.statusCode, 403);

    // 5. Login as Menno (House 9, admin) & Tim (House 11)
    const loginMenno = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    assert.equal(loginMenno.statusCode, 200);
    const mennoCookie = loginMenno.headers['set-cookie'];

    const loginTim = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    assert.equal(loginTim.statusCode, 200);
    const timCookie = loginTim.headers['set-cookie'];
    const timUserId = loginTim.json().user.id;

    // 6. Per-house editor isolation: Tim adds an editor -> bound strictly to House 11
    const addH11 = await app.inject({
      method: 'POST',
      url: '/api/house/editors',
      headers: { cookie: timCookie },
      payload: { displayName: 'Architect', email: 'arch@example.fr', password: 'secretpassword' },
    });
    assert.equal(addH11.statusCode, 201);
    const archId = addH11.json().editor.id;
    assert.equal(addH11.json().editor.homeId, 11);

    // Menno (House 9) CANNOT delete House 11's editor via /api/house/editors/:id
    const crossDelete = await app.inject({
      method: 'DELETE',
      url: `/api/house/editors/${archId}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(crossDelete.statusCode, 403);

    // Tim CAN delete his own added House 11 editor, but CANNOT delete core account (Chloe)
    const delOk = await app.inject({
      method: 'DELETE',
      url: `/api/house/editors/${archId}`,
      headers: { cookie: timCookie },
    });
    assert.equal(delOk.statusCode, 200);

    const delCore = await app.inject({
      method: 'DELETE',
      url: `/api/house/editors/${timUserId}`,
      headers: { cookie: timCookie },
    });
    assert.equal(delCore.statusCode, 400);

    // 7. Admin password reset works for Menno, blocked for Tim
    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/admin/reset-password',
      headers: { cookie: timCookie },
      payload: { userId: timUserId, newPassword: 'newpassword123' },
    });
    assert.equal(forbidden.statusCode, 403);

    const reset = await app.inject({
      method: 'POST',
      url: '/api/admin/reset-password',
      headers: { cookie: mennoCookie },
      payload: { userId: timUserId, newPassword: 'newpassword123' },
    });
    assert.equal(reset.statusCode, 200);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isSuperAdmin: username menno only; an unset or empty SUPER_ADMIN_EMAIL never matches', async () => {
  const { isSuperAdmin, SUPER_ADMIN_EMAIL } = await import('../../dist/server/auth.js');
  assert.equal(SUPER_ADMIN_EMAIL, (process.env.SUPER_ADMIN_EMAIL ?? '').toLowerCase().trim());
  assert.equal(isSuperAdmin({ is_admin: 1, username: 'menno', email: 'x@example.com' }), true);
  assert.equal(isSuperAdmin({ is_admin: 0, username: 'menno', email: 'x@example.com' }), false);
  if (!process.env.SUPER_ADMIN_EMAIL) {
    assert.equal(isSuperAdmin({ is_admin: 1, username: 'tim', email: '' }), false, 'empty email must not match an empty env var');
    assert.equal(isSuperAdmin({ is_admin: 1, username: 'tim', email: '  ' }), false);
  }
});
