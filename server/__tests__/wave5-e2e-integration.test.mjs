import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import { generateFloorplanSvg } from '../../src/lib/floorplanSvg.ts';
import { hasPrivateSiteData } from './_private-data.mjs';

process.env.NODE_ENV = 'test';

const ROOT = process.cwd();
const house9Meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/site/house9.json'), 'utf8'));

function extractSessionCookie(setCookieHeader) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const item of list) {
    const pair = String(item).split(';')[0];
    if (pair.startsWith('lp_session=')) return pair;
  }
  return '';
}

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-wave5-e2e-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: ROOT });
  return { app, tmpDir, dbPath };
}

async function loginAs(app, identifier, password) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200, `Login failed for ${identifier}: ${res.statusCode} ${res.body}`);
  const cookie = extractSessionCookie(res.headers['set-cookie']);
  assert.ok(cookie, `Missing lp_session cookie for ${identifier}`);
  return { cookie, user: res.json().user };
}

function normalizeItemForComparison(item) {
  return {
    catalogItemId: item.catalogItemId ?? null,
    name: item.name,
    category: item.category,
    store: item.store,
    mountType: item.mountType,
    ceilingMount: item.ceilingMount,
    dropCm: item.dropCm,
    roomId: item.roomId,
    roomName: item.roomName,
    x: item.x,
    y: item.y,
    z: item.z,
    rotationY: item.rotationY,
    widthCm: item.widthCm,
    depthCm: item.depthCm,
    heightCm: item.heightCm,
    color: item.color,
    shape: item.shape,
    isPlanar: Boolean(item.isPlanar),
    imageUrl: item.imageUrl,
    productUrl: item.productUrl,
    modelUrl: item.modelUrl ?? '',
    modelRotationY: item.modelRotationY ?? 0,
    priceEur: item.priceEur,
    status: item.status,
    notes: item.notes,
    isLocked: Boolean(item.isLocked),
  };
}

test('Wave 5 E2E 1: Guest read-only GET access succeeds and all Wave 5 mutations strictly return 401', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Public GET endpoints succeed for unauthenticated Guests
    const bookmarksRes = await app.inject({ method: 'GET', url: '/api/bookmarks' });
    assert.equal(bookmarksRes.statusCode, 200);
    assert.equal(bookmarksRes.json().bookmarks.length, 10, '10 curated default bookmarks should be seeded');

    const singleBookmarkRes = await app.inject({ method: 'GET', url: '/api/bookmarks/v2-site-overview' });
    assert.equal(singleBookmarkRes.statusCode, 200);
    assert.equal(singleBookmarkRes.json().bookmark.id, 'v2-site-overview');

    const gardenRes = await app.inject({ method: 'GET', url: '/api/garden' });
    assert.equal(gardenRes.statusCode, 200);
    assert.ok(Array.isArray(gardenRes.json().items));
    assert.ok(Array.isArray(gardenRes.json().catalog) && gardenRes.json().catalog.length >= 10);

    const finishesRes = await app.inject({ method: 'GET', url: '/api/finishes' });
    assert.equal(finishesRes.statusCode, 200);
    assert.ok(Array.isArray(finishesRes.json().finishes));

    const itemsRes = await app.inject({ method: 'GET', url: '/api/items' });
    assert.equal(itemsRes.statusCode, 200);
    const seededItems = itemsRes.json().items;
    assert.ok(seededItems.some((it) => it.homeId === 9), 'House 9 starter layout should be seeded');
    assert.ok(seededItems.some((it) => it.homeId === 11), 'House 11 starter layout should be seeded');

    const scenariosRes = await app.inject({ method: 'GET', url: '/api/scenarios' });
    assert.equal(scenariosRes.statusCode, 200);
    assert.ok(Array.isArray(scenariosRes.json().scenarios));

    const siteRes = await app.inject({ method: 'GET', url: '/api/site' });
    assert.equal(siteRes.statusCode, 200);
    const siteData = siteRes.json();
    assert.equal(siteData.siteContext.radiusM, 550, '550m hamlet site_context should be served');
    if (hasPrivateSiteData) assert.ok(siteData.siteContext.neighbors.length > 0, '550m hamlet neighbor buildings present');
    assert.ok(siteData.terrain.cols === 111 && siteData.terrain.rows === 111, '111x111 outer terrain grid present');
    assert.ok(siteData.terrain.inner && siteData.terrain.inner.cols >= 54, 'High-res inner terrain grid present');
    assert.equal(siteData.houses.length, 2);

    // Baseline security headers are present on public responses
    assert.equal(siteRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(siteRes.headers['x-frame-options'], 'DENY');
    assert.match(String(siteRes.headers['x-robots-tag']), /noindex/);

    // 2. Every Wave 5 POST / PUT / PATCH / DELETE route strictly returns 401 for Guests
    const guestMutations = [
      [
        'POST',
        '/api/bookmarks',
        {
          homeId: 9,
          title: 'Guest View',
          posX: 1,
          posY: 5,
          posZ: 10,
          targetX: 0,
          targetY: 1,
          targetZ: 0,
        },
      ],
      ['PATCH', '/api/bookmarks/v2-site-overview', { title: 'Tampered' }],
      ['POST', '/api/bookmarks/reorder', { orderedIds: ['v2-site-overview'] }],
      ['DELETE', '/api/bookmarks/v2-site-overview'],
      ['POST', '/api/garden', { homeId: 9, catalogId: 'olive-tree', x: 1, z: 2 }],
      ['PATCH', '/api/garden/1', { label: 'Tampered Tree' }],
      ['DELETE', '/api/garden/1'],
      [
        'PUT',
        '/api/finishes',
        { homeId: 9, roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-oak-herringbone' },
      ],
      ['POST', '/api/finishes/reset', { homeId: 9 }],
      ['POST', '/api/scenarios', { homeId: 9, name: 'Guest Scenario' }],
      ['POST', '/api/scenarios/1/apply', {}],
      ['POST', '/api/scenarios/restore', { homeId: 9, items: [] }],
      ['DELETE', '/api/scenarios/1'],
      ['POST', '/api/items', { homeId: 9, name: 'Guest Sofa', mountType: 'floor' }],
      ['PATCH', `/api/items/${seededItems[0].id}`, { version: seededItems[0].version, x: 1 }],
      ['DELETE', `/api/items/${seededItems[0].id}`],
      ['POST', '/api/items/reset-starter-layout', { homeId: 9 }],
      ['POST', '/api/account/change-password', { currentPassword: 'a', newPassword: 'password1234' }],
    ];

    for (const [method, url, payload] of guestMutations) {
      const res = await app.inject({
        method,
        url,
        ...(payload !== undefined ? { payload } : {}),
      });
      assert.equal(
        res.statusCode,
        401,
        `Guest ${method} ${url} must return 401, got ${res.statusCode}: ${res.body}`
      );
    }
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 5 E2E 2: Bidirectional cross-house 403 isolation (House 9 <-> House 11) across Scenarios, Finishes, Garden, Items, and Bookmarks', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9'); // House 9 (Super Admin)
    const joscelyne = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9 (non-admin)
    const tim = await loginAs(app, 'tim', 'lapoterie-dev-11'); // House 11 (non-admin)
    const chloe = await loginAs(app, 'chloe', 'lapoterie-dev-11'); // House 11 (non-admin)

    // Seed owned records in House 9 and House 11
    const h9ScenarioRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: menno.cookie },
      payload: { homeId: 9, name: 'H9 Option A' },
    });
    assert.equal(h9ScenarioRes.statusCode, 201);
    const h9Scenario = h9ScenarioRes.json().scenario;

    const h11ScenarioRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: tim.cookie },
      payload: { homeId: 11, name: 'H11 Option A' },
    });
    assert.equal(h11ScenarioRes.statusCode, 201);
    const h11Scenario = h11ScenarioRes.json().scenario;

    const h9GardenRes = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: joscelyne.cookie },
      payload: { homeId: 9, catalogId: 'olive-tree', label: 'H9 Olive', x: 5, z: -2 },
    });
    assert.equal(h9GardenRes.statusCode, 201);
    const h9Garden = h9GardenRes.json().item;

    const h11GardenRes = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: chloe.cookie },
      payload: { homeId: 11, catalogId: 'fig-tree', label: 'H11 Fig', x: -18, z: -32 },
    });
    assert.equal(h11GardenRes.statusCode, 201);
    const h11Garden = h11GardenRes.json().item;

    const h9FinishRes = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: menno.cookie },
      payload: { homeId: 9, roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-oak-natural' },
    });
    assert.equal(h9FinishRes.statusCode, 200);

    const h11FinishRes = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: tim.cookie },
      payload: { homeId: 11, roomId: 'salon', surface: 'floor', finishId: 'floor-travertine-light' },
    });
    assert.equal(h11FinishRes.statusCode, 200);

    // House 9 users get 403 editing House 11. Super admin Menno may edit any house (support, 16/12):
    // covered in e2e-security.test.mjs.
    for (const actor of [{ label: 'Joscelyne (H9)', cookie: joscelyne.cookie }]) {
      const h11Attacks = [
        ['POST', '/api/scenarios', { homeId: 11, name: 'Cross-house H11' }],
        ['POST', `/api/scenarios/${h11Scenario.id}/apply`, {}],
        ['POST', '/api/scenarios/restore', { homeId: 11, items: [] }],
        ['DELETE', `/api/scenarios/${h11Scenario.id}`],
        [
          'PUT',
          '/api/finishes',
          { homeId: 11, roomId: 'salon', surface: 'walls', finishId: 'wall-sage-matte' },
        ],
        [
          'PUT',
          '/api/finishes',
          {
            homeId: 11,
            entries: [{ roomId: 'salon', surface: 'floor', finishId: 'floor-oak-nordic' }],
          },
        ],
        ['POST', '/api/finishes/reset', { homeId: 11, roomId: 'salon' }],
        ['POST', '/api/garden', { homeId: 11, catalogId: 'olive-tree', x: -10, z: -20 }],
        ['PATCH', `/api/garden/${h11Garden.id}`, { label: 'Hijacked Fig' }],
        ['DELETE', `/api/garden/${h11Garden.id}`],
        ['POST', '/api/items/reset-starter-layout', { homeId: 11 }],
        ['POST', '/api/items', { homeId: 11, name: 'Intruder Table', mountType: 'floor' }],
      ];

      for (const [method, url, payload] of h11Attacks) {
        const res = await app.inject({
          method,
          url,
          headers: { cookie: actor.cookie },
          ...(payload !== undefined ? { payload } : {}),
        });
        assert.equal(
          res.statusCode,
          403,
          `${actor.label} ${method} ${url} on House 11 must return 403, got ${res.statusCode}: ${res.body}`
        );
      }
    }

    // House 11 users (Tim AND Chloe) get 403 editing House 9
    for (const actor of [
      { label: 'Tim (H11)', cookie: tim.cookie },
      { label: 'Chloe (H11)', cookie: chloe.cookie },
    ]) {
      const h9Attacks = [
        ['POST', '/api/scenarios', { homeId: 9, name: 'Cross-house H9' }],
        ['POST', `/api/scenarios/${h9Scenario.id}/apply`, {}],
        ['POST', '/api/scenarios/restore', { homeId: 9, items: [] }],
        ['DELETE', `/api/scenarios/${h9Scenario.id}`],
        [
          'PUT',
          '/api/finishes',
          { homeId: 9, roomId: 'piece-de-vie', surface: 'walls', finishId: 'wall-warm-charcoal' },
        ],
        [
          'PUT',
          '/api/finishes',
          {
            homeId: 9,
            entries: [{ roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-microcement-polished' }],
          },
        ],
        ['POST', '/api/finishes/reset', { homeId: 9 }],
        ['POST', '/api/garden', { homeId: 9, catalogId: 'apple-tree', x: 2, z: 2 }],
        ['PATCH', `/api/garden/${h9Garden.id}`, { label: 'Hijacked Olive' }],
        ['DELETE', `/api/garden/${h9Garden.id}`],
        ['POST', '/api/items/reset-starter-layout', { homeId: 9 }],
        ['POST', '/api/items', { homeId: 9, name: 'Intruder Chair', mountType: 'floor' }],
      ];

      for (const [method, url, payload] of h9Attacks) {
        const res = await app.inject({
          method,
          url,
          headers: { cookie: actor.cookie },
          ...(payload !== undefined ? { payload } : {}),
        });
        assert.equal(
          res.statusCode,
          403,
          `${actor.label} ${method} ${url} on House 9 must return 403, got ${res.statusCode}: ${res.body}`
        );
      }
    }

    // Non-admin bookmark ownership isolation + curated default protection
    const josBmRes = await app.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { cookie: joscelyne.cookie },
      payload: {
        homeId: 9,
        title: 'Joscelyne Sunrise',
        posX: 12,
        posY: 4,
        posZ: 8,
        targetX: 0,
        targetY: 1,
        targetZ: 0,
      },
    });
    assert.equal(josBmRes.statusCode, 201);
    const josBmId = josBmRes.json().bookmark.id;

    assert.equal(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/bookmarks/${josBmId}`,
          headers: { cookie: tim.cookie },
          payload: { title: 'Stolen' },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/bookmarks/${josBmId}`,
          headers: { cookie: tim.cookie },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/bookmarks/reorder',
          headers: { cookie: tim.cookie },
          payload: { orderedIds: [josBmId] },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/bookmarks/v2-site-overview',
          headers: { cookie: joscelyne.cookie },
        })
      ).statusCode,
      403
    );

    // Verify protected House 9 & House 11 records remain intact
    const h11FinishesAfter = (await app.inject({ method: 'GET', url: '/api/finishes?homeId=11' })).json().finishes;
    assert.equal(h11FinishesAfter.length, 1);
    assert.equal(h11FinishesAfter[0].finishId, 'floor-travertine-light');

    const h9GardenAfter = (await app.inject({ method: 'GET', url: '/api/garden?homeId=9' })).json().items;
    assert.equal(h9GardenAfter.length, 1);
    assert.equal(h9GardenAfter[0].label, 'H9 Olive');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 5 E2E 3: Input validation, bounds clamping, XSS/SQLi fuzzing, invalid finishes, and oversized JSON bodies', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const menno = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const xssPayload = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
    const sqliPayload = "'; DROP TABLE placed_items; --";

    // 1. Out-of-bounds coordinates & numeric fuzzing on Bookmarks
    const oobBookmarkRes = await app.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { cookie: menno.cookie },
      payload: {
        homeId: 9,
        title: xssPayload,
        description: sqliPayload,
        posX: 999999,
        posY: -999999,
        posZ: 50000,
        targetX: -50000,
        targetY: 8888,
        targetZ: -8888,
        sunMonth: 99,
        sunHour: -12,
        mode: 'invalid-mode',
      },
    });
    assert.equal(oobBookmarkRes.statusCode, 201);
    assert.match(String(oobBookmarkRes.headers['content-type']), /application\/json/);
    const bm = oobBookmarkRes.json().bookmark;
    assert.equal(bm.posX, 500);
    assert.equal(bm.posY, -500);
    assert.equal(bm.posZ, 500);
    assert.equal(bm.targetX, -500);
    assert.equal(bm.targetY, 500);
    assert.equal(bm.targetZ, -500);
    assert.equal(bm.sunMonth, 12);
    assert.equal(bm.sunHour, 0);
    assert.equal(bm.mode, 'orbit');
    assert.equal(bm.title, xssPayload);
    assert.equal(bm.description, sqliPayload);

    // Invalid bookmark payloads strictly return 400
    const badBookmarks = [
      { title: 'Missing coords' },
      {
        title: 'NaN coords',
        posX: 'not-a-number',
        posY: 1,
        posZ: 1,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
      },
      {
        title: 'x'.repeat(81),
        posX: 1,
        posY: 1,
        posZ: 1,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
      },
      {
        title: 'Long desc',
        description: 'd'.repeat(301),
        posX: 1,
        posY: 1,
        posZ: 1,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
      },
      {
        homeId: 99,
        title: 'Bad homeId',
        posX: 1,
        posY: 1,
        posZ: 1,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
      },
    ];
    for (const payload of badBookmarks) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/bookmarks',
        headers: { cookie: menno.cookie },
        payload,
      });
      assert.equal(res.statusCode, 400, `Expected 400 for malformed bookmark ${JSON.stringify(payload)}`);
    }

    assert.equal(
      (await app.inject({ method: 'GET', url: '/api/bookmarks/..%2F..%2Fetc' })).statusCode,
      400
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/bookmarks/reorder',
          headers: { cookie: menno.cookie },
          payload: { orderedIds: [bm.id, bm.id] },
        })
      ).statusCode,
      400
    );

    // 2. Garden out-of-bounds coordinates, XSS notes, and invalid catalogId
    const oobGardenRes = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: menno.cookie },
      payload: {
        homeId: 9,
        catalogId: 'olive-tree',
        label: xssPayload,
        x: 99999,
        z: -99999,
        rotationY: 500,
        scale: 50,
        plantedYearOffset: -999,
        notes: `${xssPayload} ${sqliPayload}`,
      },
    });
    assert.equal(oobGardenRes.statusCode, 201);
    const gardenItem = oobGardenRes.json().item;
    assert.equal(gardenItem.x, 160);
    assert.equal(gardenItem.z, -160);
    assert.equal(gardenItem.scale, 2.5);
    assert.equal(gardenItem.plantedYearOffset, -10);
    assert.equal(gardenItem.label, xssPayload);
    assert.ok(gardenItem.notes.includes('<script>'));

    const unknownGardenRes = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: menno.cookie },
      payload: { homeId: 9, catalogId: 'nonexistent-plant', x: 0, z: 0 },
    });
    assert.equal(unknownGardenRes.statusCode, 400);

    // 3. Scenario XSS name + empty name validation
    const xssScenarioRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: menno.cookie },
      payload: { homeId: 9, name: xssPayload, description: sqliPayload },
    });
    assert.equal(xssScenarioRes.statusCode, 201);
    assert.equal(xssScenarioRes.json().scenario.name, xssPayload);

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/scenarios',
          headers: { cookie: menno.cookie },
          payload: { homeId: 9, name: '   ' },
        })
      ).statusCode,
      400
    );

    // 4. Item XSS name + Print Pack SVG escaping + javascript: URL rejection + coordinate clamping
    const jsUrlRes = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: menno.cookie },
      payload: {
        homeId: 9,
        name: 'Bad Link Chair',
        mountType: 'floor',
        productUrl: 'javascript:alert(1)',
      },
    });
    assert.equal(jsUrlRes.statusCode, 400, 'javascript: productUrl must be rejected');

    const xssItemRes = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: menno.cookie },
      payload: {
        homeId: 9,
        name: xssPayload,
        mountType: 'floor',
        x: 9999,
        y: -100,
        z: -9999,
        widthCm: 50000,
        priceEur: -999,
        color: '"><script>alert(9)</script>',
        notes: sqliPayload,
      },
    });
    assert.equal(xssItemRes.statusCode, 201);
    const xssItem = xssItemRes.json().item;
    assert.equal(xssItem.x, 40);
    assert.equal(xssItem.y, -2);
    assert.equal(xssItem.z, -40);
    assert.equal(xssItem.widthCm, 1000);
    assert.equal(xssItem.priceEur, 0);
    assert.match(xssItem.color, /^#[0-9a-fA-F]{3,6}$/, 'Invalid color string must fall back to hex');

    // Verify Print Pack SVG output escapes XSS strings safely
    const floorplanSvg = generateFloorplanSvg(house9Meta, [xssItem]);
    assert.ok(!floorplanSvg.includes('<script>'), 'Print Pack SVG must never emit unescaped <script>');
    assert.ok(floorplanSvg.includes('&lt;script&gt;'), 'Print Pack SVG should XML-escape item names');

    // Verify SQLi did not drop or corrupt placed_items table
    const itemsStillIntact = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    assert.equal(itemsStillIntact.statusCode, 200);
    assert.ok(itemsStillIntact.json().items.length > 0, 'placed_items table must remain intact');

    // 5. Invalid finish IDs, cross-surface finishes, invalid surfaces, cross-house room IDs, batch limits
    const badFinishes = [
      { homeId: 9, roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-does-not-exist' },
      { homeId: 9, roomId: 'piece-de-vie', surface: 'floor', finishId: 'wall-chalk-white' },
      { homeId: 9, roomId: 'piece-de-vie', surface: 'kitchen', finishId: 'floor-oak-natural' },
      { homeId: 9, roomId: 'piece-de-vie', surface: 'roof', finishId: 'wall-chalk-white' },
      { homeId: 9, roomId: 'salon', surface: 'floor', finishId: 'floor-oak-natural' }, // House 11 room ID!
      { homeId: 9, roomId: 'nonexistent-room', surface: 'walls', finishId: 'wall-sage-matte' },
      { homeId: 9, entries: [] },
      {
        homeId: 9,
        entries: Array.from({ length: 61 }, () => ({
          roomId: 'piece-de-vie',
          surface: 'floor',
          finishId: 'floor-oak-natural',
        })),
      },
    ];
    for (const payload of badFinishes) {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/finishes',
        headers: { cookie: menno.cookie },
        payload,
      });
      assert.equal(
        res.statusCode,
        400,
        `Invalid finish payload should return 400, got ${res.statusCode}: ${JSON.stringify(payload)}`
      );
    }

    // 6. Malformed JSON syntax -> 400; Oversized JSON body (> 12 MB Fastify bodyLimit) -> 413
    const badJsonRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: {
        cookie: menno.cookie,
        'content-type': 'application/json',
      },
      payload: '{"homeId": 9, "name": "broken',
    });
    assert.equal(badJsonRes.statusCode, 400);

    const oversizedBody = `{"homeId":9,"name":"Oversized","description":"${'A'.repeat(12.5 * 1024 * 1024)}"}`;
    const oversizedRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: {
        cookie: menno.cookie,
        'content-type': 'application/json',
      },
      payload: oversizedBody,
    });
    assert.equal(oversizedRes.statusCode, 413, `Oversized JSON body must return 413, got ${oversizedRes.statusCode}`);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 5 E2E 4: Full lifecycle flow (seed -> password change -> finishes -> garden -> Scenario A -> modify items -> Scenario B -> compare -> apply A -> exact restoration)', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // Step 1: Verify seeded state & forced password change flow
    const initialLogin = await loginAs(app, 'menno', 'lapoterie-dev-9');
    assert.equal(initialLogin.user.mustChangePassword, true, 'Seeded user starts with mustChangePassword=true');

    const pwChangeRes = await app.inject({
      method: 'POST',
      url: '/api/account/change-password',
      headers: { cookie: initialLogin.cookie },
      payload: { currentPassword: 'lapoterie-dev-9', newPassword: 'menno-secure-wave5!' },
    });
    assert.equal(pwChangeRes.statusCode, 200);
    const meAfterPw = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: initialLogin.cookie },
    });
    assert.equal(meAfterPw.json().user.mustChangePassword, false);

    const mennoCookie = initialLogin.cookie;

    // Capture seeded items for House 9 and House 11
    const seededH9 = (
      await app.inject({ method: 'GET', url: '/api/items?homeId=9', headers: { cookie: mennoCookie } })
    ).json().items;
    const seededH11 = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.ok(seededH9.length >= 5, 'House 9 should start with seeded starter items');
    assert.ok(seededH11.length >= 5, 'House 11 should start with seeded starter items');

    // Step 2: Edit House 9 finishes (single room + batch)
    const finishPutRes = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        entries: [
          { roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-oak-herringbone' },
          { roomId: 'piece-de-vie', surface: 'accent_wall', finishId: 'wall-terracotta-clay' },
          { roomId: 'piece-de-vie', surface: 'kitchen', finishId: 'kitchen-sage-lacquer' },
          { roomId: 'suite-parentale', surface: 'walls', finishId: 'wall-linen-beige' },
        ],
      },
    });
    assert.equal(finishPutRes.statusCode, 200);
    assert.equal(finishPutRes.json().finishes.length, 4);

    // Step 3: Place and refine a House 9 garden item
    const placeGardenRes = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        catalogId: 'olive-tree',
        label: 'Terrace Century Olive',
        x: 11.5,
        z: -4.2,
        rotationY: 0.75,
        scale: 1.2,
        plantedYearOffset: -2,
        notes: 'South-east corner beside wood terrace',
      },
    });
    assert.equal(placeGardenRes.statusCode, 201);
    const placedGarden = placeGardenRes.json().item;
    assert.equal(placedGarden.label, 'Terrace Century Olive');

    // Step 4: Save Scenario A capturing baseline seeded House 9 items
    const scenarioARes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Scenario A — Starter Baseline',
        description: 'Original architect starter furniture layout',
      },
    });
    assert.equal(scenarioARes.statusCode, 201);
    const scenarioA = scenarioARes.json().scenario;
    assert.equal(scenarioA.itemCount, seededH9.length);
    const expectedSnapshotA = seededH9.map(normalizeItemForComparison);

    // Step 5: Modify House 9 items (remove 1 item, mutate 1 item, add 2 new items)
    const itemToRemove = seededH9[0];
    const itemToModify = seededH9[1];

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/items/${itemToRemove.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delRes.statusCode, 200);

    const modRes = await app.inject({
      method: 'PATCH',
      url: `/api/items/${itemToModify.id}`,
      headers: { cookie: mennoCookie },
      payload: {
        version: itemToModify.version,
        name: `${itemToModify.name} (Upgraded)`,
        priceEur: itemToModify.priceEur + 450,
        x: 0.5,
        z: -1.5,
      },
    });
    assert.equal(modRes.statusCode, 200);

    const add1Res = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Charente Wine Cabinet',
        category: 'Storage',
        store: 'Maisons du Monde',
        mountType: 'floor',
        roomId: 'piece-de-vie',
        roomName: 'Pièce de vie',
        x: 2.2,
        y: 0.04,
        z: -2.4,
        widthCm: 110,
        depthCm: 48,
        heightCm: 185,
        color: '#6b4c35',
        priceEur: 890,
        status: 'Approved',
      },
    });
    assert.equal(add1Res.statusCode, 201);

    const add2Res = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Linen Reading Armchair',
        category: 'Seating',
        store: 'AM.PM',
        mountType: 'floor',
        roomId: 'piece-de-vie',
        roomName: 'Pièce de vie',
        x: -1.1,
        y: 0.04,
        z: -0.8,
        widthCm: 85,
        depthCm: 90,
        heightCm: 82,
        color: '#d6cfc2',
        priceEur: 540,
        status: 'Idea',
      },
    });
    assert.equal(add2Res.statusCode, 201);

    // Step 6: Save Scenario B
    const scenarioBRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Scenario B — Hosting Edition',
        description: 'Added wine cabinet + reading chair + upgraded piece',
      },
    });
    assert.equal(scenarioBRes.statusCode, 201);
    const scenarioB = scenarioBRes.json().scenario;
    assert.equal(scenarioB.itemCount, seededH9.length + 1); // -1 deleted + 2 added

    // Step 7: Compare Scenario A vs Scenario B
    const compareRes = await app.inject({
      method: 'GET',
      url: `/api/scenarios/compare?a=${scenarioA.id}&b=${scenarioB.id}`,
      headers: { cookie: mennoCookie }, // prices are private per house
    });
    assert.equal(compareRes.statusCode, 200);
    const diff = compareRes.json();
    assert.equal(diff.scenarioA.id, scenarioA.id);
    assert.equal(diff.scenarioB.id, scenarioB.id);
    assert.equal(diff.itemCountDelta, 1);
    const expectedBudgetDelta = Math.round((890 + 540 + 450 - itemToRemove.priceEur) * 100) / 100;
    assert.equal(diff.budgetDeltaEur, expectedBudgetDelta);
    assert.equal(diff.keptCount, seededH9.length - 2); // all except removed & modified
    assert.ok(diff.added.some((it) => it.name === 'Charente Wine Cabinet' && it.priceEur === 890));
    assert.ok(diff.added.some((it) => it.name === 'Linen Reading Armchair' && it.priceEur === 540));
    assert.ok(diff.removed.some((it) => it.name === itemToRemove.name));

    // Step 8: Apply Scenario A and verify exact item-for-item restoration
    const applyARes = await app.inject({
      method: 'POST',
      url: `/api/scenarios/${scenarioA.id}/apply`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(applyARes.statusCode, 200);
    const applyPayload = applyARes.json();
    assert.equal(applyPayload.ok, true);
    assert.equal(applyPayload.count, seededH9.length);
    assert.equal(applyPayload.previousItems.length, seededH9.length + 1);

    const restoredH9 = (await app.inject({ method: 'GET', url: '/api/items?homeId=9', headers: { cookie: mennoCookie } })).json().items;
    assert.equal(restoredH9.length, expectedSnapshotA.length);
    assert.deepEqual(
      restoredH9.map(normalizeItemForComparison),
      expectedSnapshotA,
      'Applying Scenario A must restore every House 9 item field-for-field'
    );

    // Step 9: Verify finishes, garden items, and House 11 items were untouched by Scenario A apply
    const finishesAfter = (await app.inject({ method: 'GET', url: '/api/finishes?homeId=9' })).json().finishes;
    assert.equal(finishesAfter.length, 4);
    assert.ok(
      finishesAfter.some(
        (f) => f.roomId === 'piece-de-vie' && f.surface === 'floor' && f.finishId === 'floor-oak-herringbone'
      )
    );

    const gardenAfter = (await app.inject({ method: 'GET', url: '/api/garden?homeId=9' })).json().items;
    assert.equal(gardenAfter.length, 1);
    assert.equal(gardenAfter[0].id, placedGarden.id);
    assert.equal(gardenAfter[0].label, 'Terrace Century Olive');

    const h11After = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(h11After.length, seededH11.length);
    assert.deepEqual(h11After.map(normalizeItemForComparison), seededH11.map(normalizeItemForComparison));

    // Step 10: Undo scenario apply via /api/scenarios/restore with previousItems -> restores Scenario B state
    const undoRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios/restore',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, items: applyPayload.previousItems },
    });
    assert.equal(undoRes.statusCode, 200);
    assert.equal(undoRes.json().count, seededH9.length + 1);
    assert.ok(undoRes.json().items.some((it) => it.name === 'Charente Wine Cabinet'));

    // Step 11: Reset starter layout restores clean seeded items for House 9
    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/items/reset-starter-layout',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9 },
    });
    assert.equal(resetRes.statusCode, 200);
    assert.equal(resetRes.json().count, seededH9.length);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
