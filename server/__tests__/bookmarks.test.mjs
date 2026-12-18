import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import { generateFloorplanSvg, generateSunPathSvg } from '../../src/lib/floorplanSvg.ts';

process.env.NODE_ENV = 'test';

async function createTestApp(existingDbPath) {
  const tmpDir = existingDbPath
    ? path.dirname(existingDbPath)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-bookmarks-test-'));
  const dbPath = existingDbPath ?? path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });
  return { app, tmpDir, dbPath };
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

test('Wave 5: default bookmark seeding, idempotency, deep-link lookup, and homeId filter', async () => {
  const { app, tmpDir, dbPath } = await createTestApp();
  try {
    // 1. 10 curated default bookmarks (4 per house + 2 site) are seeded on first boot & publicly readable
    const listRes = await app.inject({ method: 'GET', url: '/api/bookmarks' });
    assert.equal(listRes.statusCode, 200);
    const bookmarks = listRes.json().bookmarks;
    assert.equal(bookmarks.length, 10, `Expected 10 seeded default bookmarks, got ${bookmarks.length}`);
    // Grouped by house: #9 first, then #11, then site-wide.
    assert.deepEqual(bookmarks.map((b) => b.homeId), [9, 9, 9, 9, 11, 11, 11, 11, null, null]);
    assert.ok(bookmarks.every((b) => b.isDefault === true));
    assert.ok(bookmarks.some((b) => b.id === 'v2-site-overview'));
    assert.ok(bookmarks.some((b) => b.id === 'v2-h11-pool' && b.sunMonth === 7 && b.sunHour === 19));
    assert.ok(bookmarks.some((b) => b.id === 'v2-site-winter' && b.sunMonth === 12));

    // 2. Deep-link lookup (?view=<id>)
    const deepRes = await app.inject({ method: 'GET', url: '/api/bookmarks/v2-h9-terrace' });
    assert.equal(deepRes.statusCode, 200);
    assert.equal(deepRes.json().bookmark.homeId, 9);
    assert.equal(deepRes.json().bookmark.mode, 'orbit');

    // Unknown ID -> 404; invalid chars -> 400
    const missingRes = await app.inject({ method: 'GET', url: '/api/bookmarks/does-not-exist' });
    assert.equal(missingRes.statusCode, 404);
    const badRes = await app.inject({ method: 'GET', url: '/api/bookmarks/bad$id' });
    assert.equal(badRes.statusCode, 400);

    // 3. Home filter returns site-wide (homeId === null) + matching house
    const h9Res = await app.inject({ method: 'GET', url: '/api/bookmarks?homeId=9' });
    assert.equal(h9Res.statusCode, 200);
    const h9List = h9Res.json().bookmarks;
    assert.ok(h9List.length >= 4);
    assert.ok(h9List.every((b) => b.homeId === 9 || b.homeId === null));

    // 4. Restarting against the same DB does not duplicate seeded defaults
    await app.close();
    const reopened = await createTestApp(dbPath);
    try {
      const again = await reopened.app.inject({ method: 'GET', url: '/api/bookmarks' });
      assert.equal(again.statusCode, 200);
      assert.equal(again.json().bookmarks.length, 10);
    } finally {
      await reopened.app.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 5: bookmark auth guards, CRUD, reorder, ownership isolation, and default protection', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const samplePayload = {
      homeId: 11,
      title: 'Poolside Morning Coffee',
      description: 'Looking across the travertine deck',
      posX: -28.5,
      posY: 4.2,
      posZ: -29.0,
      targetX: -20.0,
      targetY: 1.5,
      targetZ: -38.0,
      sunMonth: 6,
      sunHour: 9.25,
      mode: 'orbit',
    };

    // 1. Guests cannot create, edit, reorder, or delete (401)
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/bookmarks', payload: samplePayload })).statusCode,
      401
    );
    assert.equal(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/bookmarks/v2-site-overview',
          payload: { title: 'Hacked' },
        })
      ).statusCode,
      401
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/bookmarks/reorder',
          payload: { orderedIds: ['v2-site-overview'] },
        })
      ).statusCode,
      401
    );
    assert.equal(
      (await app.inject({ method: 'DELETE', url: '/api/bookmarks/v2-site-overview' })).statusCode,
      401
    );

    // 2. Log in Tim (non-admin, House 11) and Joscelyne (non-admin, House 9)
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');
    const joscelyneCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9');

    // Validation checks (400)
    const badTitle = await app.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { cookie: timCookie },
      payload: { ...samplePayload, title: '   ' },
    });
    assert.equal(badTitle.statusCode, 400);

    const badHome = await app.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { cookie: timCookie },
      payload: { ...samplePayload, homeId: 99 },
    });
    assert.equal(badHome.statusCode, 400);

    // 3. Tim creates two custom bookmarks (201)
    const c1 = await app.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { cookie: timCookie },
      payload: samplePayload,
    });
    assert.equal(c1.statusCode, 201);
    const bm1 = c1.json().bookmark;
    assert.equal(bm1.title, 'Poolside Morning Coffee');
    assert.equal(bm1.isDefault, false);
    assert.equal(bm1.createdByName, 'Tim');

    const c2 = await app.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { cookie: timCookie },
      payload: { ...samplePayload, title: 'Kitchen Island Dusk', sunHour: 20.5, mode: 'walk' },
    });
    assert.equal(c2.statusCode, 201);
    const bm2 = c2.json().bookmark;
    assert.ok(bm2.sortOrder > bm1.sortOrder);

    // 4. Tim updates his own bookmark (200)
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/bookmarks/${bm1.id}`,
      headers: { cookie: timCookie },
      payload: { title: 'Poolside Espresso', sunHour: 8.5 },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().bookmark.title, 'Poolside Espresso');
    assert.equal(patchRes.json().bookmark.sunHour, 8.5);

    // 5. Tim reorders his own two bookmarks (200)
    const reorderRes = await app.inject({
      method: 'POST',
      url: '/api/bookmarks/reorder',
      headers: { cookie: timCookie },
      payload: { orderedIds: [bm2.id, bm1.id] },
    });
    assert.equal(reorderRes.statusCode, 200);
    const reordered = reorderRes.json().bookmarks;
    const idx1 = reordered.findIndex((b) => b.id === bm1.id);
    const idx2 = reordered.findIndex((b) => b.id === bm2.id);
    assert.ok(idx2 < idx1, 'Expected bm2 to appear before bm1 after reorder');

    // 5b. Saved views are private to their owner: others and guests do not see them
    const josList = (await app.inject({ method: 'GET', url: '/api/bookmarks', headers: { cookie: joscelyneCookie } })).json().bookmarks;
    assert.ok(!josList.some((b) => b.id === bm1.id), "Joscelyne must not see Tim's saved view");
    const guestList = (await app.inject({ method: 'GET', url: '/api/bookmarks' })).json().bookmarks;
    assert.ok(guestList.every((b) => b.isDefault), 'Guests see curated views only');
    const timList = (await app.inject({ method: 'GET', url: '/api/bookmarks', headers: { cookie: timCookie } })).json().bookmarks;
    assert.ok(timList.some((b) => b.id === bm1.id), 'Tim sees his own saved view');
    assert.equal((await app.inject({ method: 'GET', url: `/api/bookmarks/${bm1.id}` })).statusCode, 404);

    // 6. Joscelyne CANNOT edit, reorder, or delete Tim's bookmarks or default bookmarks (403)
    assert.equal(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/bookmarks/${bm1.id}`,
          headers: { cookie: joscelyneCookie },
          payload: { title: 'Hijacked' },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/bookmarks/reorder',
          headers: { cookie: joscelyneCookie },
          payload: { orderedIds: [bm1.id, bm2.id] },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/bookmarks/${bm1.id}`,
          headers: { cookie: joscelyneCookie },
        })
      ).statusCode,
      403
    );
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/bookmarks/v2-site-overview',
          headers: { cookie: timCookie },
        })
      ).statusCode,
      403
    );

    // 7. Tim deletes his own bookmark (200), then lookup returns 404
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/bookmarks/${bm1.id}`,
      headers: { cookie: timCookie },
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().ok, true);

    const afterDel = await app.inject({ method: 'GET', url: `/api/bookmarks/${bm1.id}` });
    assert.equal(afterDel.statusCode, 404);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 5: SVG 2D furnished floorplan & site sun-path generator validity', () => {
  const rootDir = process.cwd();
  const house9 = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/house9.json'), 'utf8'));
  const house11 = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/house11.json'), 'utf8'));
  const siteConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/site_config.json'), 'utf8'));

  const sampleItems = [
    {
      id: 1,
      homeId: 9,
      catalogItemId: 'sofa-3seat',
      name: 'Sofa & <Chaise>',
      category: 'Living',
      store: 'IKEA',
      mountType: 'floor',
      ceilingMount: 'flush',
      dropCm: 0,
      roomId: 'piece-de-vie',
      roomName: 'Pièce de vie',
      x: 1.4,
      y: 0.04,
      z: -3.2,
      rotationY: Math.PI / 2,
      widthCm: 230,
      depthCm: 95,
      heightCm: 82,
      color: '#a89f91',
      shape: 'sofa',
      isPlanar: false,
      imageUrl: '',
      productUrl: 'https://example.com/sofa',
      priceEur: 799,
      status: 'Approved',
      notes: '',
      isLocked: false,
      placedById: 1,
      placedByName: 'Menno',
      version: 1,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 2,
      homeId: 11,
      catalogItemId: 'dining-table',
      name: 'Oak Dining Table',
      category: 'Dining',
      store: 'Maisons du Monde',
      mountType: 'floor',
      ceilingMount: 'flush',
      dropCm: 0,
      roomId: 'salon',
      roomName: 'Salon',
      x: 0.8,
      y: 0.04,
      z: 1.2,
      rotationY: 0,
      widthCm: 220,
      depthCm: 100,
      heightCm: 76,
      color: '#b08968',
      shape: 'box',
      isPlanar: false,
      imageUrl: '',
      productUrl: '',
      priceEur: 1250,
      status: 'Idea',
      notes: '',
      isLocked: false,
      placedById: 3,
      placedByName: 'Tim',
      version: 1,
      createdAt: '',
      updatedAt: '',
    },
  ];

  // House 9 SVG validation
  const svg9 = generateFloorplanSvg(house9, sampleItems);
  assert.ok(svg9.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'Must be standalone SVG');
  assert.ok(svg9.endsWith('</svg>'), 'Must close </svg>');
  assert.match(svg9, /viewBox="0 0 \d+ \d+"/);
  assert.ok(svg9.includes('class="exterior-walls"'));
  assert.ok(svg9.includes('class="exterior-openings"'));
  assert.ok(svg9.includes('class="interior-walls"'));
  assert.ok(svg9.includes('class="north-arrow"'));
  assert.ok(svg9.includes('SCALE 0–5m'));
  assert.ok(svg9.includes('Pièce de vie'));
  assert.ok(svg9.includes('48.04 m²'));
  // XML escaping check
  assert.ok(svg9.includes('Sofa &amp; &lt;Chaise&gt;'), 'Must XML-escape furniture labels');
  assert.ok(!svg9.includes('<Chaise>'), 'Raw unescaped tag must not appear in SVG');
  // House 11 item must not appear in House 9 plan
  assert.ok(!svg9.includes('Oak Dining Table'));

  // House 11 SVG validation
  const svg11 = generateFloorplanSvg(house11, sampleItems);
  assert.ok(svg11.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg11.endsWith('</svg>'));
  assert.ok(svg11.includes('class="pool"'), 'House 11 floorplan should include pool');
  assert.ok(svg11.includes('Salon'));
  assert.ok(svg11.includes('37.24 m²'));
  assert.ok(svg11.includes('Oak Dining Table'));
  assert.ok(svg11.includes('SCALE 0–5m'));

  // site Sun-Path SVG validation
  const sunSvg = generateSunPathSvg(siteConfig.origin.lat, siteConfig.origin.lon);
  assert.ok(sunSvg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(sunSvg.endsWith('</svg>'));
  assert.ok(sunSvg.includes('Jun 21 (Summer)'));
  assert.ok(sunSvg.includes('Dec 21 (Winter)'));
  assert.ok(sunSvg.includes('<polyline '));
});
