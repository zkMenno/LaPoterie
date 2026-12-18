import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import {
  FLOOR_FINISH_IDS,
  WALL_FINISH_IDS,
  KITCHEN_FINISH_IDS,
} from '../../dist/server/routes/finishes.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-finishes-test-'));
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

test('Wave 5 Finishes: catalog counts and client/server finish ID parity', () => {
  assert.ok(FLOOR_FINISH_IDS.size >= 8, `Expected >=8 floor finishes, got ${FLOOR_FINISH_IDS.size}`);
  assert.ok(WALL_FINISH_IDS.size >= 10, `Expected >=10 wall finishes, got ${WALL_FINISH_IDS.size}`);
  assert.ok(KITCHEN_FINISH_IDS.size >= 6, `Expected >=6 kitchen finishes, got ${KITCHEN_FINISH_IDS.size}`);

  // Verify every ID declared in src/lib/finishCatalog.ts is accepted by the server
  const catalogSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/finishCatalog.ts'), 'utf8');
  const clientIds = [...catalogSrc.matchAll(/id:\s*'((?:floor|wall|kitchen)-[a-z0-9-]+)'/g)].map(
    (m) => m[1]
  );
  const serverAll = new Set([...FLOOR_FINISH_IDS, ...WALL_FINISH_IDS, ...KITCHEN_FINISH_IDS]);
  assert.equal(clientIds.length, serverAll.size, 'Client and server finish catalogs must have equal size');
  for (const id of clientIds) {
    assert.ok(serverAll.has(id), `Server missing client finish ID: ${id}`);
  }
});

test('Wave 5 Finishes: public GET, guest 401, authenticated PUT, validation 400, cross-house 403, and room/house reset', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Public GET works without authentication
    const getAllAnon = await app.inject({ method: 'GET', url: '/api/finishes' });
    assert.equal(getAllAnon.statusCode, 200);
    assert.deepEqual(getAllAnon.json().finishes, []);

    const getH9Anon = await app.inject({ method: 'GET', url: '/api/finishes?homeId=9' });
    assert.equal(getH9Anon.statusCode, 200);
    assert.deepEqual(getH9Anon.json().finishes, []);

    const getBadHome = await app.inject({ method: 'GET', url: '/api/finishes?homeId=99' });
    assert.equal(getBadHome.statusCode, 400);

    // 2. Guest cannot PUT or reset (401)
    const guestPut = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      payload: {
        homeId: 9,
        roomId: 'piece-de-vie',
        surface: 'floor',
        finishId: 'floor-oak-herringbone',
      },
    });
    assert.equal(guestPut.statusCode, 401);

    const guestReset = await app.inject({
      method: 'POST',
      url: '/api/finishes/reset',
      payload: { homeId: 9 },
    });
    assert.equal(guestReset.statusCode, 401);

    // Log in editors for House 9 (Menno) and House 11 (Tim)
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const josCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin (super admin may edit any house)
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // 3. Authenticated PUT persists finishes across all 5 surfaces
    const putFloor = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        roomId: 'piece-de-vie',
        surface: 'floor',
        finishId: 'floor-oak-herringbone',
      },
    });
    assert.equal(putFloor.statusCode, 200);
    assert.equal(putFloor.json().ok, true);
    assert.equal(putFloor.json().finishes.length, 1);
    assert.equal(putFloor.json().finishes[0].finishId, 'floor-oak-herringbone');

    // Upsert updates existing row without duplicating
    const upsertFloor = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        roomId: 'piece-de-vie',
        surface: 'floor',
        finishId: 'floor-travertine-light',
      },
    });
    assert.equal(upsertFloor.statusCode, 200);
    assert.equal(upsertFloor.json().finishes.length, 1);
    assert.equal(upsertFloor.json().finishes[0].finishId, 'floor-travertine-light');

    // Set walls, accent_wall, ceiling, and kitchen in batch
    const putBatch = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        entries: [
          { roomId: 'piece-de-vie', surface: 'walls', finishId: 'wall-limewash-sand' },
          { roomId: 'piece-de-vie', surface: 'accent_wall', finishId: 'wall-oak-slats' },
          { roomId: 'piece-de-vie', surface: 'ceiling', finishId: 'wall-chalk-white' },
          { roomId: 'piece-de-vie', surface: 'kitchen', finishId: 'kitchen-sage-lacquer' },
          { roomId: 'bureau', surface: 'floor', finishId: 'floor-microcement-polished' },
        ],
      },
    });
    assert.equal(putBatch.statusCode, 200);
    assert.equal(putBatch.json().finishes.length, 6);

    // Public guest immediately sees Menno's saved finishes
    const guestRead = await app.inject({ method: 'GET', url: '/api/finishes?homeId=9' });
    assert.equal(guestRead.statusCode, 200);
    assert.equal(guestRead.json().finishes.length, 6);

    // 4. Invalid finish/room/surface rejection (400)
    const invalidCases = [
      // Unknown finish ID
      { homeId: 9, roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-marble-fake' },
      // Category mismatch: floor finish on walls
      { homeId: 9, roomId: 'piece-de-vie', surface: 'walls', finishId: 'floor-oak-natural' },
      // Category mismatch: wall finish on floor
      { homeId: 9, roomId: 'piece-de-vie', surface: 'floor', finishId: 'wall-sage-matte' },
      // Category mismatch: kitchen finish on accent_wall
      { homeId: 9, roomId: 'piece-de-vie', surface: 'accent_wall', finishId: 'kitchen-smoked-walnut' },
      // Category mismatch: wall finish on kitchen
      { homeId: 9, roomId: 'piece-de-vie', surface: 'kitchen', finishId: 'wall-warm-charcoal' },
      // Unknown room ID
      { homeId: 9, roomId: 'nonexistent-room', surface: 'floor', finishId: 'floor-oak-natural' },
      // Room ID from House 11 submitted to House 9
      { homeId: 9, roomId: 'cuisine', surface: 'floor', finishId: 'floor-oak-natural' },
      // Invalid surface
      { homeId: 9, roomId: 'piece-de-vie', surface: 'roof', finishId: 'wall-chalk-white' },
      // Invalid homeId
      { homeId: 42, roomId: 'piece-de-vie', surface: 'floor', finishId: 'floor-oak-natural' },
      // Empty batch entries
      { homeId: 9, entries: [] },
    ];
    for (const payload of invalidCases) {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/finishes',
        headers: { cookie: mennoCookie },
        payload,
      });
      assert.equal(res.statusCode, 400, `Expected 400 for payload ${JSON.stringify(payload)}, got ${res.statusCode}`);
    }

    // 5. Cross-house isolation (403)
    const mennoEditH11 = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: josCookie },
      payload: {
        homeId: 11,
        roomId: 'salon',
        surface: 'floor',
        finishId: 'floor-limestone-honed',
      },
    });
    assert.equal(mennoEditH11.statusCode, 403);

    const timEditH9 = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: timCookie },
      payload: {
        homeId: 9,
        roomId: 'piece-de-vie',
        surface: 'floor',
        finishId: 'floor-terracotta-tomette',
      },
    });
    assert.equal(timEditH9.statusCode, 403);

    const timResetH9 = await app.inject({
      method: 'POST',
      url: '/api/finishes/reset',
      headers: { cookie: timCookie },
      payload: { homeId: 9 },
    });
    assert.equal(timResetH9.statusCode, 403);

    // Tim CAN edit House 11 finishes
    const timEditH11 = await app.inject({
      method: 'PUT',
      url: '/api/finishes',
      headers: { cookie: timCookie },
      payload: {
        homeId: 11,
        roomId: 'cuisine',
        surface: 'kitchen',
        finishId: 'kitchen-smoked-walnut',
      },
    });
    assert.equal(timEditH11.statusCode, 200);
    assert.equal(timEditH11.json().finishes.length, 1);

    // 6. Single-room reset and full-house reset
    const badRoomReset = await app.inject({
      method: 'POST',
      url: '/api/finishes/reset',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, roomId: 'invalid-room' },
    });
    assert.equal(badRoomReset.statusCode, 400);

    // Reset only 'bureau' in House 9 -> 5 finishes remain in 'piece-de-vie'
    const resetBureau = await app.inject({
      method: 'POST',
      url: '/api/finishes/reset',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, roomId: 'bureau' },
    });
    assert.equal(resetBureau.statusCode, 200);
    assert.equal(resetBureau.json().finishes.length, 5);
    assert.ok(resetBureau.json().finishes.every((f) => f.roomId === 'piece-de-vie'));

    // Reset entire House 9 -> 0 finishes in House 9, House 11 untouched
    const resetHouse9 = await app.inject({
      method: 'POST',
      url: '/api/finishes/reset',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9 },
    });
    assert.equal(resetHouse9.statusCode, 200);
    assert.deepEqual(resetHouse9.json().finishes, []);

    const h11StillIntact = await app.inject({ method: 'GET', url: '/api/finishes?homeId=11' });
    assert.equal(h11StillIntact.statusCode, 200);
    assert.equal(h11StillIntact.json().finishes.length, 1);
    assert.equal(h11StillIntact.json().finishes[0].finishId, 'kitchen-smoked-walnut');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
