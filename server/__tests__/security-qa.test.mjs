import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-sec-qa-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  return { app, tmpDir };
}

async function loginAs(app, identifier, password) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200);
  return res.headers['set-cookie'];
}

test('Security QA: CSRF bypasses, security headers, path traversal, and auth guardrails', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');

    // 1. Security headers on API and protected assets
    const asset = await app.inject({ method: 'GET', url: '/protected/models/house9.glb' });
    assert.equal(asset.statusCode, 200);
    assert.equal(asset.headers['x-content-type-options'], 'nosniff');
    assert.equal(asset.headers['x-frame-options'], 'DENY');
    assert.equal(asset.headers['referrer-policy'], 'no-referrer');
    assert.match(asset.headers['x-robots-tag'], /noindex/);

    // 2. CSRF: Sec-Fetch-Site: cross-site without Origin must be blocked (403)
    const csrfFetchSite = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: {
        cookie: mennoCookie,
        host: 'lapoterie.example',
        'sec-fetch-site': 'cross-site',
      },
      payload: { homeId: 9, name: 'Blocked', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 100, depthCm: 80, heightCm: 80 },
    });
    assert.equal(csrfFetchSite.statusCode, 403);

    // 3. CSRF: Missing Origin with cross-origin Referer must be blocked (403)
    const csrfReferer = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: {
        cookie: mennoCookie,
        host: 'lapoterie.example',
        referer: 'https://evil.example/attack.html',
      },
      payload: { homeId: 9, name: 'Blocked', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 100, depthCm: 80, heightCm: 80 },
    });
    assert.equal(csrfReferer.statusCode, 403);

    // 4. CSRF: X-Forwarded-Host spoofing cannot bypass Origin check (403)
    const csrfXfh = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: {
        cookie: mennoCookie,
        host: 'lapoterie.example',
        origin: 'https://evil.example',
        'x-forwarded-host': 'evil.example',
      },
      payload: { homeId: 9, name: 'Blocked', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 100, depthCm: 80, heightCm: 80 },
    });
    assert.equal(csrfXfh.statusCode, 403);

    // 5. CSRF: Origin: null must be blocked (403)
    const csrfNull = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: {
        cookie: mennoCookie,
        host: 'lapoterie.example',
        origin: 'null',
      },
      payload: { homeId: 9, name: 'Blocked', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 100, depthCm: 80, heightCm: 80 },
    });
    assert.equal(csrfNull.statusCode, 403);

    // 6. Path traversal & directory probes on /protected/:folder/:file
    for (const badPath of [
      '/protected/models/.',
      '/protected/models/..',
      '/protected/models/%2e%2e',
      '/protected/models/..%2fpackage.json',
      '/protected/secrets/test.txt',
    ]) {
      const res = await app.inject({ method: 'GET', url: badPath });
      assert.ok(res.statusCode === 400 || res.statusCode === 404, `Expected 400/404 for ${badPath}, got ${res.statusCode}`);
    }

    // 7. Auth guardrails: oversized password (>256 chars) & invalid editor ID
    const hugePw = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'a'.repeat(300) },
    });
    assert.equal(hugePw.statusCode, 400);

    const badItemId = await app.inject({
      method: 'DELETE',
      url: '/api/items/not-a-number',
      headers: { cookie: mennoCookie },
    });
    assert.equal(badItemId.statusCode, 400);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Security QA: SSRF/LAN URL blocking, imageUrl traversal, lock enforcement, and 10-way 409 race', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');

    // 1. SSRF / LAN / metadata / credential URLs blocked on catalog & items
    const blockedUrls = [
      'http://127.0.0.1:3000/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost/secret',
      'http://10.0.0.1/router',
      'http://192.168.1.1/config',
      'http://172.16.0.5/internal',
      'http://[::1]:3000/',
      'http://[::ffff:127.0.0.1]/',
      'https://user:pass@example.com/item',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ];
    for (const productUrl of blockedUrls) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/catalog',
        headers: { cookie: mennoCookie },
        payload: { name: 'Bad URL Item', mountType: 'floor', widthCm: 50, depthCm: 50, heightCm: 50, productUrl },
      });
      assert.equal(res.statusCode, 400, `Expected 400 for productUrl ${productUrl}, got ${res.statusCode}`);
    }

    // 2. Traversal & SVG XSS imageUrls blocked
    for (const imageUrl of [
      '/protected/../../etc/passwd',
      '/protected/other/file.png',
      'data:image/svg+xml;base64,PHN2Zy8+',
      'https://evil.example/pixel.png',
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/catalog',
        headers: { cookie: mennoCookie },
        payload: { name: 'Bad Img Item', mountType: 'wall', widthCm: 50, depthCm: 4, heightCm: 50, imageUrl },
      });
      assert.equal(res.statusCode, 400, `Expected 400 for imageUrl ${imageUrl}, got ${res.statusCode}`);
    }

    // 3. Locked item cannot change mountType or ceilingMount (423)
    const created = (await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, name: 'Race Sofa', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 200, depthCm: 90, heightCm: 80 },
    })).json().item;

    const locked = await app.inject({
      method: 'PATCH',
      url: `/api/items/${created.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: 1, isLocked: true },
    });
    assert.equal(locked.statusCode, 200);

    const mountBypass = await app.inject({
      method: 'PATCH',
      url: `/api/items/${created.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: 2, mountType: 'ceiling' },
    });
    assert.equal(mountBypass.statusCode, 423);

    // Unlock before 10-way concurrent PATCH race
    const unlocked = await app.inject({
      method: 'PATCH',
      url: `/api/items/${created.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: 2, isLocked: false },
    });
    assert.equal(unlocked.statusCode, 200);
    const v3 = unlocked.json().item.version;
    assert.equal(v3, 3);

    // 4. 10-way concurrent optimistic-locking 409 race: exactly 1 wins (200), 9 get 409 with latest item
    const race = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        app.inject({
          method: 'PATCH',
          url: `/api/items/${created.id}`,
          headers: { cookie: mennoCookie },
          payload: { version: v3, x: Number((idx * 0.25).toFixed(2)) },
        })
      )
    );
    const winners = race.filter((r) => r.statusCode === 200);
    const conflicts = race.filter((r) => r.statusCode === 409);
    assert.equal(winners.length, 1, `Expected exactly 1 winner, got ${winners.length}`);
    assert.equal(conflicts.length, 9, `Expected 9 conflicts, got ${conflicts.length}`);
    for (const c of conflicts) {
      assert.equal(c.json().item.version, 4);
    }

    // 5. Bodyless DELETE succeeds (200)
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/items/${created.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(del.statusCode, 200);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('512m RAM QA: cached /api/site performance and per-IP SSE connection cap', async () => {
  const { app, tmpDir } = await createTestApp();
  const openReqs = [];
  try {
    // 1. /api/site cached response stays fast under 100 concurrent requests
    const t0 = Date.now();
    const responses = await Promise.all(
      Array.from({ length: 100 }, () => app.inject({ method: 'GET', url: '/api/site' }))
    );
    const elapsedMs = Date.now() - t0;
    assert.ok(responses.every((r) => r.statusCode === 200));
    assert.ok(elapsedMs < 1500, `Expected 100 cached /api/site calls under 1500ms, took ${elapsedMs}ms`);

    // 2. Per-IP SSE cap (10 max) rejects 11th connection with 429
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const url = `${address}/api/items/stream`;

    const openSse = () =>
      new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
          resolve({ req, res, statusCode: res.statusCode });
        });
        req.on('error', reject);
      });

    for (let i = 0; i < 10; i++) {
      const conn = await openSse();
      assert.equal(conn.statusCode, 200, `SSE #${i + 1} should connect with 200`);
      openReqs.push(conn);
    }

    const eleventh = await openSse();
    assert.equal(eleventh.statusCode, 429, '11th SSE from same IP should be rejected with 429');
    eleventh.req.destroy();
  } finally {
    for (const c of openReqs) {
      c.req.destroy();
    }
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GLB cache-busting: content-hash modelVersion, ETag revalidation, immutable versioned URL', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const site = await app.inject({ method: 'GET', url: '/api/site' });
    assert.equal(site.statusCode, 200);
    assert.match(site.headers['cache-control'], /no-cache/);
    const houses = site.json().houses;
    for (const h of houses) {
      assert.match(h.modelVersion ?? '', /^[0-9a-f]{12}$/, `House ${h.id} must carry a 12-hex modelVersion`);
    }
    const h11 = houses.find((h) => h.id === 11);

    const plain = await app.inject({ method: 'GET', url: '/protected/models/house11.glb' });
    assert.equal(plain.statusCode, 200);
    assert.match(plain.headers['cache-control'], /must-revalidate/);
    assert.equal(plain.headers.etag, `"${h11.modelVersion}"`);

    const versioned = await app.inject({ method: 'GET', url: `/protected/models/house11.glb?v=${h11.modelVersion}` });
    assert.equal(versioned.statusCode, 200);
    assert.match(versioned.headers['cache-control'], /immutable/);

    const stale = await app.inject({ method: 'GET', url: '/protected/models/house11.glb?v=000000000000' });
    assert.match(stale.headers['cache-control'], /must-revalidate/, 'A wrong ?v= must never be cached as immutable');

    const notModified = await app.inject({
      method: 'GET',
      url: '/protected/models/house11.glb',
      headers: { 'if-none-match': plain.headers.etag },
    });
    assert.equal(notModified.statusCode, 304);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Scenario restore applies the /api/items URL rules; bundled wall art is an allowed image', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-restore-urls-'));
  const app = await buildApp({ dbPath: path.join(tmpDir, 'test.db'), rootDir: process.cwd() });
  try {
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'tim', password: 'lapoterie-dev-11' },
    });
    const cookie = login.headers['set-cookie'];

    const restore = await app.inject({
      method: 'POST',
      url: '/api/scenarios/restore',
      headers: { cookie },
      payload: {
        homeId: 11,
        items: [
          {
            name: 'Planted',
            x: 1,
            z: 1,
            productUrl: 'javascript:alert(1)',
            modelUrl: 'https://evil.example/x.glb',
            imageUrl: 'https://evil.example/pixel.png',
          },
          { name: 'Painting', x: 2, z: 2, imageUrl: '/art/h11-vines.jpg', productUrl: 'https://www.ikea.com/fr/fr/' },
        ],
      },
    });
    assert.equal(restore.statusCode, 200);
    const [planted, painting] = restore.json().items;
    assert.equal(planted.productUrl, '');
    assert.equal(planted.modelUrl, '');
    assert.equal(planted.imageUrl, '');
    assert.equal(painting.imageUrl, '/art/h11-vines.jpg');
    assert.equal(painting.productUrl, 'https://www.ikea.com/fr/fr/');

    // Duplicating a painting (client sends its /art/ image) must work.
    const dup = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie },
      payload: { homeId: 11, name: 'Painting copy', x: 3, z: 3, imageUrl: '/art/h11-vines.jpg' },
    });
    assert.ok(dup.statusCode < 300, `duplicate painting → ${dup.statusCode} ${dup.body}`);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie },
      payload: { homeId: 11, name: 'Bad', x: 3, z: 3, imageUrl: '/art/../db.sqlite' },
    });
    assert.equal(bad.statusCode, 400);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
