import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200);
  return cookiePair(res.headers['set-cookie'], 'lp_session');
}

test('IKEA 3D Kitchen Auto-Layout: wall-snap article list, hardware filtering, commit & house isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-ikea3d-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });

  try {
    // Guest gets 401
    const guestRes = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-kitchen-layout',
      payload: { homeId: 9, text: '102.638.50 METOD Élément bas 60x60x80 cm 1 x 45,00 €' },
    });
    assert.equal(guestRes.statusCode, 401);

    const mennoCookie = await login(app, 'menno', 'lapoterie-dev-9');
    const timCookie = await login(app, 'tim', 'lapoterie-dev-11');

    // Cross-house 403
    const crossHouse = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-kitchen-layout',
      headers: { cookie: timCookie },
      payload: { homeId: 9, text: '102.638.50 METOD Élément bas 60x60x80 cm 1 x 45,00 €' },
    });
    assert.equal(crossHouse.statusCode, 403);

    // Realistic French IKEA Kitchen Planner list with cabinets, wall units, tall oven tower, island, stools & hinges
    const sampleText = [
      '902.135.65 METOD Colonne four/micro-ondes 60x60x200 cm 1 x 115,00 €',
      '102.638.50 METOD Élément bas 60x60x80 cm 3 x 45,00 €',
      '502.055.34 METOD Élément mural 60x37x80 cm 2 x 38,00 €',
      '702.655.01 EKBACKEN Îlot cuisine 180x90 cm 1 x 189,00 €',
      '804.123.45 UTRUSTA Charnière amortisseur x4 15,00 €',
      '404.987.65 FÖRBÄTTRA Plinthe 220x8 cm 2 x 25,00 €',
    ].join('\n');

    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-kitchen-layout',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, text: sampleText },
    });
    assert.equal(previewRes.statusCode, 200);
    const preview = previewRes.json();
    assert.equal(preview.homeId, 9);
    assert.equal(preview.roomId, 'piece-de-vie');
    assert.equal(preview.source, 'auto-layout');
    // 1 tall + 3 base + 2 wall + 1 island = 7 placed in 3D; 4 hinges + 2 plinths = 6 hardware parts
    assert.equal(preview.placedCount, 7);
    assert.equal(preview.hardwareCount, 6);

    // Every 3D unit lies inside House 9 room bounds
    const [rx0, rz0, rx1, rz1] = preview.roomBounds;
    for (const u of preview.units.filter((x) => x.placeIn3d)) {
      assert.ok(u.x >= rx0 && u.x <= rx1, `${u.name} x=${u.x} outside [${rx0},${rx1}]`);
      assert.ok(u.z >= rz0 && u.z <= rz1, `${u.name} z=${u.z} outside [${rz0},${rz1}]`);
      if (u.kind === 'wall') assert.ok(u.y >= 1.3, 'Wall cabinets must mount above counter');
    }

    // Commit atomically into House 9 replacing unlocked starter kitchen units
    const commitRes = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-kitchen-layout/commit',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        units: preview.units,
        replaceExistingKitchen: true,
        tryFetchGlb: false,
      },
    });
    assert.equal(commitRes.statusCode, 201);
    const committed = commitRes.json();
    assert.equal(committed.placedCreated, 7);
    assert.ok(committed.replacedCount >= 1, 'Should replace existing starter kitchen items');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('IKEA 3D Kitchen Auto-Layout: exact IKEA Kitchen Planner JSON coordinates for House 11', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-ikeajson-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir: process.cwd() });

  try {
    const timCookie = await login(app, 'tim', 'lapoterie-dev-11');
    const plannerJson = JSON.stringify({
      items: [
        { articleNumber: '10263850', name: 'METOD Base 60', position: { x: 0, y: 0, z: 0 }, rotationY: 0, dimensions: { width: 600, depth: 600, height: 880 }, priceEur: 55 },
        { articleNumber: '10263851', name: 'METOD Base 80', position: { x: 700, y: 0, z: 0 }, rotationY: 0, dimensions: { width: 800, depth: 600, height: 880 }, priceEur: 75 },
        { articleNumber: '50205534', name: 'METOD Wall Cabinet 60', position: { x: 0, y: 1500, z: 0 }, rotationY: 0, dimensions: { width: 600, depth: 390, height: 800 }, priceEur: 45 },
      ],
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/import/ikea-kitchen-layout',
      headers: { cookie: timCookie },
      payload: { homeId: 11, plannerJson },
    });
    assert.equal(res.statusCode, 200);
    const data = res.json();
    assert.equal(data.source, 'planner-json');
    assert.equal(data.homeId, 11);
    assert.equal(data.roomId, 'cuisine');
    assert.equal(data.placedCount, 3);
    assert.ok(data.units[1].x > data.units[0].x, 'Relative X spacing from mm planner JSON preserved');
    assert.ok(data.units[2].y >= 1.4, 'Wall cabinet Y elevation preserved');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
