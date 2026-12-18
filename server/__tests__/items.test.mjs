import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-items-test-'));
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

test('Phase 1B: starter library, guest read-only 401, cross-house 403, optimistic locking 409, and Lock/Unlock', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Starter library is seeded & publicly readable
    const catRes = await app.inject({ method: 'GET', url: '/api/catalog' });
    assert.equal(catRes.statusCode, 200);
    const catalog = catRes.json().items;
    assert.ok(catalog.length >= 25, `Expected >=25 starter items, got ${catalog.length}`);
    assert.ok(catalog.some((c) => c.id === 'pendant-light' && c.ceilingMount === 'pendant'));
    assert.ok(catalog.some((c) => c.id === 'framed-art' && c.isPlanar === true));

    // 2. Guest can read placed items (200, pre-seeded with starter layouts) but CANNOT write (401)
    const itemsAnon = await app.inject({ method: 'GET', url: '/api/items' });
    assert.equal(itemsAnon.statusCode, 200);
    assert.ok(Array.isArray(itemsAnon.json().items) && itemsAnon.json().items.length > 0);

    const guestCreate = await app.inject({
      method: 'POST',
      url: '/api/items',
      payload: { homeId: 9, name: 'Guest Sofa', mountType: 'floor', x: 0, y: 0.04, z: 0, widthCm: 200, depthCm: 90, heightCm: 80 },
    });
    assert.equal(guestCreate.statusCode, 401);

    const guestCatalog = await app.inject({
      method: 'POST',
      url: '/api/catalog',
      payload: { name: 'Guest Custom', mountType: 'floor', widthCm: 100, depthCm: 50, heightCm: 70 },
    });
    assert.equal(guestCatalog.statusCode, 401);

    // 3. Log in Menno (House 9), Joscelyne (House 9), and Tim (House 11)
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const josCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin (super admin may edit any house)
    const joscelyneCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9');
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // 4. Menno places a pendant light in House 9 (201)
    const placeH9 = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        catalogItemId: 'pendant-light',
        name: 'Dining Pendant',
        category: 'Lighting',
        store: 'Leroy Merlin',
        mountType: 'ceiling',
        ceilingMount: 'pendant',
        dropCm: 110,
        roomId: 'piece-de-vie',
        roomName: 'Pièce de vie',
        x: 1.5,
        y: 4.19,
        z: -3.2,
        rotationY: 0,
        widthCm: 42,
        depthCm: 42,
        heightCm: 32,
        color: '#e7d4b5',
        shape: 'pendant',
        priceEur: 149,
        status: 'Approved',
      },
    });
    assert.equal(placeH9.statusCode, 201);
    const h9Item = placeH9.json().item;
    assert.equal(h9Item.homeId, 9);
    assert.equal(h9Item.version, 1);
    assert.equal(h9Item.dropCm, 110);
    assert.equal(h9Item.placedByName, 'Menno');

    // 5. Cross-house write isolation: Menno CANNOT place in House 11 (403)
    const mennoInH11 = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: josCookie },
      payload: {
        homeId: 11,
        name: 'Cross-house Sofa',
        mountType: 'floor',
        x: 0,
        y: 0.04,
        z: 0,
        widthCm: 200,
        depthCm: 90,
        heightCm: 80,
      },
    });
    assert.equal(mennoInH11.statusCode, 403);

    // Tim (House 11) CANNOT edit or delete Menno's House 9 item (403)
    const timPatchH9 = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: timCookie },
      payload: { version: h9Item.version, x: 2.0 },
    });
    assert.equal(timPatchH9.statusCode, 403);

    const timDeleteH9 = await app.inject({
      method: 'DELETE',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: timCookie },
    });
    assert.equal(timDeleteH9.statusCode, 403);

    // Guest CANNOT edit or delete Menno's House 9 item (401)
    const guestPatchH9 = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      payload: { version: h9Item.version, x: 2.0 },
    });
    assert.equal(guestPatchH9.statusCode, 401);

    const guestDeleteH9 = await app.inject({
      method: 'DELETE',
      url: `/api/items/${h9Item.id}`,
    });
    assert.equal(guestDeleteH9.statusCode, 401);

    // 6. Optimistic locking (version conflict 409) between partners Menno & Joscelyne
    const joscelyneMove = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: joscelyneCookie },
      payload: { version: 1, x: 2.1, dropCm: 125 },
    });
    assert.equal(joscelyneMove.statusCode, 200);
    assert.equal(joscelyneMove.json().item.version, 2);
    assert.equal(joscelyneMove.json().item.dropCm, 125);

    // Menno tries to save with stale version 1 -> 409 Conflict with latest item!
    const mennoStale = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: 1, x: 0.5 },
    });
    assert.equal(mennoStale.statusCode, 409);
    assert.equal(mennoStale.json().item.version, 2);
    assert.equal(mennoStale.json().item.x, 2.1);

    // 7. Lock/Unlock prevents accidental spatial moves & deletes (423)
    const lockRes = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: 2, isLocked: true },
    });
    assert.equal(lockRes.statusCode, 200);
    assert.equal(lockRes.json().item.isLocked, true);
    assert.equal(lockRes.json().item.version, 3);

    const moveLocked = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: joscelyneCookie },
      payload: { version: 3, x: 3.0 },
    });
    assert.equal(moveLocked.statusCode, 423);

    const delLocked = await app.inject({
      method: 'DELETE',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delLocked.statusCode, 423);

    // Unlock and delete succeeds
    const unlockRes = await app.inject({
      method: 'PATCH',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: 3, isLocked: false },
    });
    assert.equal(unlockRes.statusCode, 200);

    const delOk = await app.inject({
      method: 'DELETE',
      url: `/api/items/${h9Item.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delOk.statusCode, 200);

    // 8. URL & image sanitization guardrails
    const badUrl = await app.inject({
      method: 'POST',
      url: '/api/catalog',
      headers: { cookie: timCookie },
      payload: {
        name: 'XSS Chair',
        mountType: 'floor',
        widthCm: 50,
        depthCm: 50,
        heightCm: 80,
        productUrl: 'javascript:alert(1)',
      },
    });
    assert.equal(badUrl.statusCode, 400);

    const hotlinkImg = await app.inject({
      method: 'POST',
      url: '/api/catalog',
      headers: { cookie: timCookie },
      payload: {
        name: 'Hotlinked Art',
        mountType: 'wall',
        widthCm: 80,
        depthCm: 4,
        heightCm: 100,
        imageUrl: 'https://evil.example/tracker.jpg',
      },
    });
    assert.equal(hotlinkImg.statusCode, 400);

    const customOk = await app.inject({
      method: 'POST',
      url: '/api/catalog',
      headers: { cookie: timCookie },
      payload: {
        name: 'Custom Oak Table',
        category: 'Custom',
        store: 'Local Carpenter',
        mountType: 'floor',
        widthCm: 220,
        depthCm: 100,
        heightCm: 76,
        priceEur: 1200,
        productUrl: 'https://example.fr/oak-table',
      },
    });
    assert.equal(customOk.statusCode, 201);
    assert.equal(customOk.json().item.isStarter, false);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Mirror flag: PATCH flips and persists, locked items refuse it, duplicate and scenario keep it', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const cookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const created = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie },
      payload: { homeId: 9, name: 'L sofa', mountType: 'floor', x: 1, y: 0.04, z: 1, widthCm: 248, depthCm: 170, heightCm: 85 },
    });
    assert.equal(created.statusCode, 201);
    let item = created.json().item;
    assert.equal(item.mirrored, false, 'new items are not mirrored');

    const flip = await app.inject({
      method: 'PATCH',
      url: `/api/items/${item.id}`,
      headers: { cookie },
      payload: { mirrored: true, version: item.version },
    });
    assert.equal(flip.statusCode, 200);
    item = flip.json().item;
    assert.equal(item.mirrored, true);

    const list = (await app.inject({ method: 'GET', url: '/api/items' })).json().items;
    assert.equal(list.find((x) => x.id === item.id).mirrored, true, 'mirror persists');

    // Locked: flipping is a spatial change and is refused
    const lock = await app.inject({
      method: 'PATCH',
      url: `/api/items/${item.id}`,
      headers: { cookie },
      payload: { isLocked: true, version: item.version },
    });
    item = lock.json().item;
    const lockedFlip = await app.inject({
      method: 'PATCH',
      url: `/api/items/${item.id}`,
      headers: { cookie },
      payload: { mirrored: false, version: item.version },
    });
    assert.equal(lockedFlip.statusCode, 423);

    // Create with mirrored (duplicate / undo-delete path)
    const dup = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie },
      payload: { homeId: 9, name: 'L sofa copy', mountType: 'floor', x: 2, y: 0.04, z: 2, widthCm: 248, depthCm: 170, heightCm: 85, mirrored: true },
    });
    assert.equal(dup.json().item.mirrored, true);

    // Scenario save + apply keeps the flag
    const saved = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie },
      payload: { homeId: 9, name: 'Mirror test' },
    });
    assert.ok(saved.statusCode === 200 || saved.statusCode === 201, `scenario save ${saved.statusCode}: ${saved.body}`);
    const scenarioId = saved.json().scenario.id;
    const applied = await app.inject({ method: 'POST', url: `/api/scenarios/${scenarioId}/apply`, headers: { cookie } });
    assert.equal(applied.statusCode, 200, applied.body);
    const after = (await app.inject({ method: 'GET', url: '/api/items' })).json().items.filter((x) => x.homeId === 9);
    assert.ok(after.some((x) => x.name === 'L sofa' && x.mirrored === true), 'scenario restore keeps mirror');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
