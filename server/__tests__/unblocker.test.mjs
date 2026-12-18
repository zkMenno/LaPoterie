import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import { isPublicWebUrl, fetchViaUnblocker } from '../../dist/server/lib/unblocker.js';

process.env.NODE_ENV = 'test';

async function loginAs(app, identifier, password) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier, password } });
  assert.equal(res.statusCode, 200);
  return res.headers['set-cookie'];
}

test('unblocker: public URLs only; failures return null', async () => {
  assert.equal(isPublicWebUrl('https://www.ikea.com/fr/fr/p/x/'), true);
  for (const u of ['http://127.0.0.1/', 'http://localhost/x', 'http://intranet/x', 'ftp://a.b/c', 'http://[::1]/', 'http://10.0.0.1/']) {
    assert.equal(isPublicWebUrl(u), false, u);
  }
  const creds = { apiKey: 'k', zone: 'z' };
  assert.equal(await fetchViaUnblocker('https://a.example/x', creds, { fetchImpl: async () => new Response('no', { status: 401 }) }), null);
  assert.equal(
    await fetchViaUnblocker('https://a.example/x', creds, {
      fetchImpl: async () => new Response('blocked', { status: 200, headers: { 'x-brd-status-code': '403' } }),
    }),
    null,
  );
  const ok = await fetchViaUnblocker('https://a.example/x', creds, {
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.brightdata.com/request');
      assert.equal(init.headers.Authorization, 'Bearer k');
      assert.deepEqual(JSON.parse(init.body), { zone: 'z', url: 'https://a.example/x', format: 'raw' });
      return new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });
  assert.equal(ok.body.toString(), '<html>ok</html>');
});

test('route: blocked shop page is fetched via Bright Data only when key + zone are set', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-unblocker-'));
  const page = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'Product', name: 'Commode MALWA 120 cm', offers: { price: '236', priceCurrency: 'EUR' },
    additionalProperty: [
      { name: 'Largeur (en cm)', value: '120' }, { name: 'Hauteur (en cm)', value: '77' }, { name: 'Profondeur (en cm)', value: '40' },
    ],
  })}</script></head><body>MALWA</body></html>`;
  let ubCalls = 0;
  const unblockerFetch = async (_url, init) => {
    ubCalls++;
    const { url } = JSON.parse(init.body);
    return url.includes('leroymerlin') ? new Response(page, { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('x', { status: 502 });
  };
  const app = await buildApp({
    dbPath: path.join(tmpDir, 'test.db'),
    rootDir: process.cwd(),
    safeFetchOpts: {
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => new Response('<html>Access Denied</html>', { status: 403 }),
    },
    ai3dAdapter: null,
    unblockerFetch,
  });
  const url = 'https://www.leroymerlin.fr/produits/commode-malwa-120-cm-6-tiroirs-blanc-85093848.html';
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');

    // Not configured → blocked as before, Bright Data never called
    const before = await app.inject({ method: 'POST', url: '/api/import/url', headers: { cookie: menno }, payload: { url, skipCache: true } });
    assert.equal(before.json().blocked, true);
    assert.equal(ubCalls, 0);

    // Admin sets key + zone (masked in the view)
    const patch = await app.inject({
      method: 'PATCH', url: '/api/admin/settings', headers: { cookie: menno },
      payload: { brightDataApiKey: 'bd-test-key-123456', brightDataZone: 'web_unlocker1' },
    });
    assert.equal(patch.statusCode, 200, patch.body);
    const view = patch.json().settings;
    assert.equal(view.brightDataApiKey.configured, true);
    assert.ok(!JSON.stringify(view).includes('bd-test-key-123456'));
    assert.equal(view.brightDataZone.value, 'web_unlocker1');

    const bad = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: { cookie: menno }, payload: { brightDataZone: 'bad zone!' } });
    assert.equal(bad.statusCode, 400);

    const after = await app.inject({ method: 'POST', url: '/api/import/url', headers: { cookie: menno }, payload: { url, skipCache: true } });
    const body = after.json();
    assert.equal(body.blocked, false, after.body);
    assert.equal(body.draft.widthCm, 120);
    assert.equal(body.draft.depthCm, 40);
    assert.equal(body.draft.heightCm, 77);
    assert.equal(body.draft.checks.questions.length, 0);
    assert.ok(ubCalls >= 1);

    // Non-admin cannot set it
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11');
    const denied = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: { cookie: tim }, payload: { brightDataZone: 'x' } });
    assert.equal(denied.statusCode, 403);
  } finally {
    await app.close();
  }
});
