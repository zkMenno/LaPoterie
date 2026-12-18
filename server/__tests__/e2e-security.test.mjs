import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../../dist/server/index.js';
import { isBlockedIp, safeFetch, SsrfError, validateUrlSyntax } from '../../dist/server/lib/ssrf-fetch.js';
import { inspectGlbHeaderAndUris, GlbValidationError } from '../../dist/server/lib/glb-pipeline.js';

process.env.NODE_ENV = 'test';

async function createTestApp(extraOpts = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-sec-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd(), ...extraOpts });
  return { app, tmpDir, dbPath };
}

async function loginAs(app, identifier, password) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200, `Expected login success for ${identifier}, got ${res.statusCode}: ${res.body}`);
  const setCookie = res.headers['set-cookie'];
  const cookie = Array.isArray(setCookie) ? setCookie[0].split(';')[0] : String(setCookie).split(';')[0];
  return { cookie, user: res.json().user };
}

function buildMinimalGlb(jsonObj, binData = Buffer.alloc(0)) {
  const jsonBuf = Buffer.from(JSON.stringify(jsonObj), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const paddedJson = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const binPad = (4 - (binData.length % 4)) % 4;
  const paddedBin = binData.length ? Buffer.concat([binData, Buffer.alloc(binPad, 0x00)]) : Buffer.alloc(0);

  const totalLen = 12 + 8 + paddedJson.length + (paddedBin.length ? 8 + paddedBin.length : 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLen, 8);

  const jsonChunkHdr = Buffer.alloc(8);
  jsonChunkHdr.writeUInt32LE(paddedJson.length, 0);
  jsonChunkHdr.writeUInt32LE(0x4e4f534a, 4); // JSON

  if (!paddedBin.length) {
    return Buffer.concat([header, jsonChunkHdr, paddedJson]);
  }
  const binChunkHdr = Buffer.alloc(8);
  binChunkHdr.writeUInt32LE(paddedBin.length, 0);
  binChunkHdr.writeUInt32LE(0x004e4942, 4); // BIN
  return Buffer.concat([header, jsonChunkHdr, paddedJson, binChunkHdr, paddedBin]);
}

function buildMultipart(fields, file) {
  const boundary = '----LaPoterieSecBoundary7MA4YWxkTrZu0gW';
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      )
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
      )
    );
    chunks.push(file.data);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

test('E2E Security 1: Guest write 401 matrix across every protected endpoint', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const guestBlockedRoutes = [
      ['PATCH', '/api/auth/profile', { eyeHeightM: 1.7 }],
      ['GET', '/api/account'],
      ['PATCH', '/api/account/profile', { displayName: 'Hacker' }],
      ['POST', '/api/account/change-password', { currentPassword: 'x', newPassword: 'password123' }],
      ['POST', '/api/account/sign-out-other-devices', {}],
      ['POST', '/api/account/unlink-google', {}],
      ['GET', '/api/house/editors'],
      ['POST', '/api/house/editors', { displayName: 'X', email: 'x@example.com', password: 'password123' }],
      ['DELETE', '/api/house/editors/1'],
      ['POST', '/api/catalog', { name: 'Sofa', mountType: 'floor' }],
      ['POST', '/api/items', { homeId: 9, name: 'Sofa', mountType: 'floor' }],
      ['PATCH', '/api/items/1', { version: 1, x: 2 }],
      ['DELETE', '/api/items/1'],
      ['GET', '/api/import/status'],
      ['POST', '/api/import/url', { url: 'https://example.com' }],
      ['POST', '/api/import/quick-paste', { name: 'Chair' }],
      ['POST', '/api/import/glb'],
      ['POST', '/api/import/ikea-bulk', { text: '123.456.78' }],
      ['POST', '/api/import/ikea-bulk/commit', { homeId: 9, items: [] }],
      ['POST', '/api/import/ai-3d', { name: 'Chair' }],
      ['GET', '/api/import/ai-3d/job-1'],
      ['POST', '/api/drone'],
      ['PATCH', '/api/drone/2026-07', { label: 'Hacked' }],
      ['DELETE', '/api/drone/2026-07'],
      ['POST', '/api/splats/upload'],
      ['PATCH', '/api/splats/splat-1', { label: 'Hacked' }],
      ['DELETE', '/api/splats/splat-1'],
      ['POST', '/api/admin/splats'],
      ['DELETE', '/api/admin/splats/splat-1'],
      ['GET', '/api/admin/users'],
      ['POST', '/api/admin/users', { displayName: 'X', email: 'x@x.com', password: 'password123', homeId: 9 }],
      ['DELETE', '/api/admin/users/2'],
      ['POST', '/api/admin/users/2/revoke-sessions', {}],
      ['POST', '/api/admin/reset-password', { userId: 2, newPassword: 'password123' }],
      ['GET', '/api/admin/settings'],
      ['PATCH', '/api/admin/settings', { ai3dDailyCap: 50 }],
      ['GET', '/api/admin/integrations'],
      ['POST', '/api/admin/test-email', { toEmail: 'x@x.com' }],
      ['GET', '/api/admin/system-health'],
      ['POST', '/api/admin/maintenance/cleanup', {}],
    ];

    for (const [method, url, payload] of guestBlockedRoutes) {
      const res = await app.inject({
        method,
        url,
        ...(payload !== undefined ? { payload } : {}),
      });
      assert.equal(
        res.statusCode,
        401,
        `Guest ${method} ${url} should return 401, got ${res.statusCode}: ${res.body}`
      );
    }
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 2: Cross-house 403 isolation (items, lock/unlock, editors, bulk import) & optimistic lock 409', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9'); // House 9
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11'); // House 11

    // Menno places an item in House 9
    const createH9 = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: menno.cookie },
      payload: {
        homeId: 9,
        name: 'House 9 Sofa',
        mountType: 'floor',
        x: 0,
        y: 0.04,
        z: 0,
        widthCm: 220,
        depthCm: 95,
        heightCm: 85,
      },
    });
    assert.equal(createH9.statusCode, 201);
    const h9Item = createH9.json().item;

    // Tim (House 11) cannot place into House 9
    const crossPost = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: tim.cookie },
      payload: { homeId: 9, name: 'Intruder Chair', mountType: 'floor' },
    });
    assert.equal(crossPost.statusCode, 403);

    // Tim cannot PATCH, lock, unlock, or DELETE House 9's item
    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: tim.cookie },
      payload: { version: h9Item.version, x: 5 },
    });
    assert.equal(crossPatch.statusCode, 403);

    const crossLock = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: tim.cookie },
      payload: { version: h9Item.version, isLocked: true },
    });
    assert.equal(crossLock.statusCode, 403);

    const crossDelete = await app.inject({
      method: 'DELETE',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: tim.cookie },
    });
    assert.equal(crossDelete.statusCode, 403);

    // Tim cannot bulk-commit IKEA items into House 9
    const crossBulk = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-bulk/commit',
      headers: { cookie: tim.cookie },
      payload: {
        homeId: 9,
        items: [{ name: 'METOD', articleNumber: '12345678', quantity: 1, unitPriceEur: 99 }],
      },
    });
    assert.equal(crossBulk.statusCode, 403);

    // Optimistic locking 409 & Lock 423
    const okPatch = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: menno.cookie },
      payload: { version: h9Item.version, x: 1.5 },
    });
    assert.equal(okPatch.statusCode, 200);
    assert.equal(okPatch.json().item.version, 2);

    // Stale version 1 -> 409 Conflict
    const stalePatch = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: menno.cookie },
      payload: { version: 1, x: 2.5 },
    });
    assert.equal(stalePatch.statusCode, 409);

    // Lock item -> move/delete return 423 Locked
    const lockRes = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: menno.cookie },
      payload: { version: 2, isLocked: true },
    });
    assert.equal(lockRes.statusCode, 200);

    const moveLocked = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: menno.cookie },
      payload: { version: 3, x: 3.0 },
    });
    assert.equal(moveLocked.statusCode, 423);

    const delLocked = await app.inject({
      method: 'DELETE',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: menno.cookie },
    });
    assert.equal(delLocked.statusCode, 423);

    // Cross-house editor deletion 403
    const addH11Editor = await app.inject({
      method: 'POST',
      url: '/api/house/editors',
      headers: { cookie: tim.cookie },
      payload: { displayName: 'H11 Guest', email: 'h11guest@example.com', password: 'password123' },
    });
    assert.equal(addH11Editor.statusCode, 201);
    const editorId = addH11Editor.json().editor.id;

    const mennoDelH11Editor = await app.inject({
      method: 'DELETE',
      url: `/api/house/editors/${editorId}`,
      headers: { cookie: menno.cookie },
    });
    assert.equal(mennoDelH11Editor.statusCode, 403);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 3: Non-admin 403 across all Super Admin, Drone & Splat mutation routes', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const joscelyne = await loginAs(app, 'joscelyne', 'lapoterie-dev-9');
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11');

    const adminOnlyRoutes = [
      ['GET', '/api/admin/users'],
      ['POST', '/api/admin/users', { displayName: 'New', email: 'n@example.com', password: 'password123', homeId: 9 }],
      ['DELETE', '/api/admin/users/2'],
      ['POST', '/api/admin/users/2/revoke-sessions', {}],
      ['POST', '/api/admin/reset-password', { userId: 2, newPassword: 'password123' }],
      ['GET', '/api/admin/settings'],
      ['PATCH', '/api/admin/settings', { ai3dDailyCap: 25 }],
      ['GET', '/api/admin/integrations'],
      ['POST', '/api/admin/test-email', { toEmail: 'test@example.com' }],
      ['GET', '/api/admin/system-health'],
      ['POST', '/api/admin/maintenance/cleanup', {}],
      ['POST', '/api/drone'],
      ['PATCH', '/api/drone/2026-07', { label: 'Modified' }],
      ['DELETE', '/api/drone/2026-07'],
      ['POST', '/api/splats/upload'],
      ['PATCH', '/api/splats/nonexistent', { label: 'Modified' }],
      ['DELETE', '/api/splats/nonexistent'],
      ['POST', '/api/admin/splats'],
      ['DELETE', '/api/admin/splats/nonexistent'],
    ];

    for (const user of [joscelyne, tim]) {
      for (const [method, url, payload] of adminOnlyRoutes) {
        const res = await app.inject({
          method,
          url,
          headers: { cookie: user.cookie },
          ...(payload !== undefined ? { payload } : {}),
        });
        assert.equal(
          res.statusCode,
          403,
          `Non-admin (${user.user.username}) ${method} ${url} should return 403, got ${res.statusCode}: ${res.body}`
        );
      }
    }
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 4: CSRF 403, Login Rate Limit 429, and Expired Session rejection', async () => {
  const { app, tmpDir, dbPath } = await createTestApp();
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');

    // Cross-origin Origin header blocked
    const csrf1 = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: {
        cookie: menno.cookie,
        host: 'lapoterie.example',
        origin: 'https://attacker.example',
      },
      payload: { homeId: 9, name: 'CSRF Sofa', mountType: 'floor' },
    });
    assert.equal(csrf1.statusCode, 403);

    // Origin: null blocked
    const csrf2 = await app.inject({
      method: 'PATCH',
      url: '/api/auth/profile',
      headers: {
        cookie: menno.cookie,
        host: 'lapoterie.example',
        origin: 'null',
      },
      payload: { eyeHeightM: 1.75 },
    });
    assert.equal(csrf2.statusCode, 403);

    // Cross-origin Referer without Origin blocked
    const csrf3 = await app.inject({
      method: 'DELETE',
      url: '/api/items/999',
      headers: {
        cookie: menno.cookie,
        host: 'lapoterie.example',
        referer: 'https://evil.example/form.html',
      },
    });
    assert.equal(csrf3.statusCode, 403);

    // Same-day expired ISO session MUST be rejected (tests SQLite datetime() normalization)
    const db = new DatabaseSync(dbPath);
    const fiveMinutesAgoIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    db.prepare('UPDATE sessions SET expires_at = ?').run(fiveMinutesAgoIso);
    db.close();

    const expiredRes = await app.inject({
      method: 'GET',
      url: '/api/account',
      headers: { cookie: menno.cookie },
    });
    assert.equal(
      expiredRes.statusCode,
      401,
      `Same-day expired session (${fiveMinutesAgoIso}) must be rejected with 401, got ${expiredRes.statusCode}`
    );

    // Login rate limit: 10 requests per 5 minutes -> 11th returns 429
    let got429 = false;
    for (let i = 0; i < 12; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '198.51.100.42',
        payload: { identifier: 'menno', password: 'wrong-password' },
      });
      if (r.statusCode === 429) {
        got429 = true;
        break;
      }
      assert.equal(r.statusCode, 401);
    }
    assert.equal(got429, true, 'Expected 429 Too Many Requests after exceeding login rate limit');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 5: Path traversal on /protected/*, /uploads/small/*, /api/splats/files/*, /api/drone/files/*', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const traversalPaths = [
      '/protected/models/..',
      '/protected/models/.',
      '/protected/models/..%2f..%2fpackage.json',
      '/protected/models/%2e%2e',
      '/protected/models/..%5c..%5cpackage.json',
      '/protected/other/house9.glb',
      '/uploads/small/models/..',
      '/uploads/small/models/.',
      '/uploads/small/thumbs/..',
      '/uploads/small/models/..%2f..%2fpackage.json',
      '/api/splats/files/..',
      '/api/splats/files/..%2f..%2fpackage.json',
      '/api/splats/files/..foo.spz',
      '/api/splats/files/evil.txt',
      '/api/drone/files/..',
      '/api/drone/files/..foo.jpg',
      '/api/drone/files/..%2f..%2fpackage.json',
    ];

    for (const url of traversalPaths) {
      const res = await app.inject({ method: 'GET', url });
      assert.ok(
        res.statusCode === 400 || res.statusCode === 404,
        `Path traversal attempt ${url} must return 400 or 404, got ${res.statusCode}: ${res.body}`
      );
      assert.doesNotMatch(res.body, /"dependencies"/, `Response leaked package.json for ${url}`);
    }
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 6: robots.txt & X-Robots-Tag on every route type', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
    assert.equal(robots.statusCode, 200);
    for (const bot of ['User-agent: *', 'GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended', 'PerplexityBot', 'Bytespider', 'Meta-ExternalAgent']) {
      assert.ok(robots.body.includes(bot), `robots.txt missing ${bot}`);
    }

    const routesToCheck = [
      '/robots.txt',
      '/health',
      '/api/auth/me',
      '/api/site',
      '/api/catalog',
      '/api/items',
      '/api/drone',
      '/api/splats',
      '/protected/models/house9.glb',
      '/api/account', // 401
      '/api/nonexistent-route', // 404
    ];

    for (const url of routesToCheck) {
      const res = await app.inject({ method: 'GET', url });
      const tag = String(res.headers['x-robots-tag'] || '');
      assert.match(tag, /noindex/, `Missing noindex X-Robots-Tag on ${url}`);
      assert.match(tag, /nofollow/, `Missing nofollow X-Robots-Tag on ${url}`);
      assert.match(tag, /noarchive/, `Missing noarchive X-Robots-Tag on ${url}`);
    }
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 7: SSRF guard (IPv4/IPv6/loopback/metadata/6to4/Teredo/redirect hops)', async () => {
  const blockedIps = [
    '127.0.0.1',
    '127.255.255.254',
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '169.254.169.254', // AWS/GCP/Hetzner metadata
    '172.16.0.1',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '64:ff9b::127.0.0.1',
    '64:ff9b::169.254.169.254',
    '2002:7f00:0001::1', // 6to4 -> 127.0.0.1
    '2002:a9fe:a9fe::1', // 6to4 -> 169.254.169.254
    '2001:0000:4136:e378:8000:63bf:3fff:fdd2', // Teredo
  ];

  for (const ip of blockedIps) {
    assert.equal(isBlockedIp(ip), true, `Expected IP ${ip} to be blocked`);
  }

  assert.equal(isBlockedIp('93.184.216.34'), false);
  assert.equal(isBlockedIp('2606:2800:220:1:248:1893:25c8:1946'), false);

  // URL syntax blocks non-HTTP, credentials, localhost, octal/decimal loopback
  const badUrls = [
    'file:///etc/passwd',
    'ftp://example.com/file',
    'http://user:pass@example.com/',
    'http://localhost:3000/health',
    'http://127.0.0.1/admin',
    'http://0177.0.0.1/',
    'http://2130706433/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/',
    'http://[::1]/',
    'http://[::ffff:169.254.169.254]/',
  ];
  for (const u of badUrls) {
    assert.throws(() => validateUrlSyntax(u), SsrfError, `Expected validateUrlSyntax to reject ${u}`);
  }

  // Redirect hop to private IP is blocked
  await assert.rejects(
    () =>
      safeFetch('https://shop.example.com/item', {
        resolveHost: async (host) =>
          host === 'shop.example.com'
            ? [{ address: '93.184.216.34', family: 4 }]
            : [{ address: '169.254.169.254', family: 4 }],
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://internal-hop.example.com/secret' },
          }),
      }),
    (err) => err instanceof SsrfError && err.code === 'BLOCKED_IP'
  );

  // Exceeding maxRedirects (3) is blocked
  await assert.rejects(
    () =>
      safeFetch('https://shop.example.com/loop', {
        resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://shop.example.com/loop' },
          }),
      }),
    (err) => err instanceof SsrfError && err.code === 'TOO_MANY_REDIRECTS'
  );
});

test('E2E Security 8: .glb external-URI rejection (buffers & images) and HTTP upload rejection', async () => {
  const glbWithHttpImg = buildMinimalGlb({
    asset: { version: '2.0' },
    images: [{ uri: 'https://tracker.evil/pixel.png' }],
  });
  assert.throws(
    () => inspectGlbHeaderAndUris(glbWithHttpImg),
    (err) => err instanceof GlbValidationError && err.code === 'EXTERNAL_URI'
  );

  const glbWithFileBuf = buildMinimalGlb({
    asset: { version: '2.0' },
    buffers: [{ uri: 'file:///etc/passwd', byteLength: 16 }],
  });
  assert.throws(
    () => inspectGlbHeaderAndUris(glbWithFileBuf),
    (err) => err instanceof GlbValidationError && err.code === 'EXTERNAL_URI'
  );

  const glbWithRelativeUri = buildMinimalGlb({
    asset: { version: '2.0' },
    images: [{ uri: '../secrets.png' }],
  });
  assert.throws(
    () => inspectGlbHeaderAndUris(glbWithRelativeUri),
    (err) => err instanceof GlbValidationError && err.code === 'EXTERNAL_URI'
  );

  // Also test via POST /api/import/glb
  const { app, tmpDir } = await createTestApp();
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const mp = buildMultipart({}, {
      field: 'file',
      filename: 'evil.glb',
      contentType: 'model/gltf-binary',
      data: glbWithHttpImg,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/import/glb',
      headers: { cookie: menno.cookie, 'content-type': mp.contentType },
      payload: mp.payload,
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'EXTERNAL_URI');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security 9: Global 15/day AI spend cap enforced across all users', async () => {
  let jobCounter = 0;
  const mockAi3d = {
    name: 'mock',
    async startJob() {
      jobCounter++;
      return { providerTaskId: `task-${jobCounter}` };
    },
    async pollJob() {
      return { status: 'processing' };
    },
  };

  const { app, tmpDir } = await createTestApp({ ai3dAdapter: mockAi3d });
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // 1x1 PNG data URL
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    // Menno uses 8 jobs, Tim uses 7 jobs -> 15 total (global cap)
    for (let i = 0; i < 15; i++) {
      const actor = i < 8 ? menno : tim;
      const res = await app.inject({
        method: 'POST',
        url: '/api/import/ai-3d',
        headers: { cookie: actor.cookie },
        payload: {
          name: `Armchair ${i}`,
          productUrl: `https://shop.example.com/chair-${i}`,
          confirmCost: true,
          imageUrl: tinyPng,
        },
      });
      assert.equal(res.statusCode, 202, `Job ${i + 1}/15 should be accepted, got ${res.statusCode}: ${res.body}`);
    }

    // 16th job (by either user) MUST be blocked with 429 DAILY_CAP_REACHED
    const res16 = await app.inject({
      method: 'POST',
      url: '/api/import/ai-3d',
      headers: { cookie: menno.cookie },
      payload: {
        name: 'Armchair 16',
        productUrl: 'https://shop.example.com/chair-16',
        imageUrl: tinyPng,
      },
    });
    assert.equal(res16.statusCode, 429);
    assert.equal(res16.json().code, 'DAILY_CAP_REACHED');
    assert.equal(res16.json().quota.usedToday, 15);
    assert.equal(res16.json().quota.remainingToday, 0);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Security: super admin may edit any house (support); other users stay in their own house', async () => {
  const { app, tmpDir, dbPath } = await createTestApp();
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9'); // super admin, House 9
    const joscelyne = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11'); // House 11

    const item = { homeId: 11, name: 'Support Chair', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 50, depthCm: 50, heightCm: 90 };

    // Tim's own item in House 11
    const timItem = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: tim.cookie }, payload: item });
    assert.equal(timItem.statusCode, 201);

    // Super admin: place, move and delete in House 11
    const mennoPost = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: menno.cookie }, payload: item });
    assert.equal(mennoPost.statusCode, 201, mennoPost.body);
    assert.equal(mennoPost.json().item.homeId, 11);
    const t = timItem.json().item;
    const mennoPatch = await app.inject({ method: 'PATCH', url: `/api/items/${t.id}`, headers: { cookie: menno.cookie }, payload: { version: t.version, x: 1 } });
    assert.equal(mennoPatch.statusCode, 200, mennoPatch.body);
    const mennoDel = await app.inject({ method: 'DELETE', url: `/api/items/${mennoPost.json().item.id}`, headers: { cookie: menno.cookie } });
    assert.equal(mennoDel.statusCode, 200, mennoDel.body);

    // Super admin: scenario snapshot for House 11
    const scen = await app.inject({ method: 'POST', url: '/api/scenarios', headers: { cookie: menno.cookie }, payload: { homeId: 11, name: 'Support backup' } });
    assert.equal(scen.statusCode, 201, scen.body);

    // Not super admin: still 403 outside the own house
    const josPost = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: joscelyne.cookie }, payload: item });
    assert.equal(josPost.statusCode, 403);
    const josPatch = await app.inject({ method: 'PATCH', url: `/api/items/${t.id}`, headers: { cookie: joscelyne.cookie }, payload: { version: t.version + 1, x: 2 } });
    assert.equal(josPatch.statusCode, 403);
    const timScen = await app.inject({ method: 'POST', url: '/api/scenarios', headers: { cookie: tim.cookie }, payload: { homeId: 9, name: 'Nope' } });
    assert.equal(timScen.statusCode, 403);

    // Prices stay private (no admin exception): Menno only holds redacted zeros for House 11, so nothing
    // he sends may overwrite Tim's prices (review of PR #115).
    const priced = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: tim.cookie },
      payload: { ...item, name: 'Tim Armchair', priceEur: 249 } });
    assert.equal(priced.statusCode, 201);
    const pr = priced.json().item;
    const timPrice = async () => (await app.inject({ method: 'GET', url: '/api/items', headers: { cookie: tim.cookie } }))
      .json().items.filter((x) => x.name === 'Tim Armchair').map((x) => x.priceEur);
    const mennoView = (await app.inject({ method: 'GET', url: '/api/items', headers: { cookie: menno.cookie } }))
      .json().items.find((x) => x.id === pr.id);
    assert.equal(mennoView.priceEur, 0);
    assert.equal(mennoView.priceHidden, true);
    // edit with the redacted 0
    const p1 = await app.inject({ method: 'PATCH', url: `/api/items/${pr.id}`, headers: { cookie: menno.cookie }, payload: { version: pr.version, x: 2, priceEur: 0 } });
    assert.equal(p1.statusCode, 200, p1.body);
    assert.deepEqual(await timPrice(), [249]);
    // duplicate / undo-delete with the redacted 0
    const dup = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: menno.cookie }, payload: { ...item, name: 'Tim Armchair', priceEur: 0 } });
    assert.equal(dup.statusCode, 201);
    assert.deepEqual(await timPrice(), [249, 249]);
    // undo of a scenario apply = restore with redacted items
    const all11 = (await app.inject({ method: 'GET', url: '/api/items?homeId=11', headers: { cookie: menno.cookie } })).json().items;
    const restore = await app.inject({ method: 'POST', url: '/api/scenarios/restore', headers: { cookie: menno.cookie }, payload: { homeId: 11, items: all11 } });
    assert.equal(restore.statusCode, 200, restore.body);
    assert.deepEqual(await timPrice(), [249, 249]);
    // Tim himself can still change his own price
    const tp = (await app.inject({ method: 'GET', url: '/api/items', headers: { cookie: tim.cookie } })).json().items.find((x) => x.name === 'Tim Armchair');
    const p2 = await app.inject({ method: 'PATCH', url: `/api/items/${tp.id}`, headers: { cookie: tim.cookie }, payload: { version: tp.version, priceEur: 199 } });
    assert.equal(p2.json().item.priceEur, 199);

    // is_admin alone is not super admin: an admin of House 9 who isn't Menno stays out of House 11
    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE users SET is_admin = 1 WHERE username = 'joscelyne'").run();
    db.close();
    const adminPost = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: joscelyne.cookie }, payload: item });
    assert.equal(adminPost.statusCode, 403);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
