import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';

process.env.NODE_ENV = 'test';

const ROOT = process.cwd();

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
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

test('starter-layouts.json references valid catalog IDs and every rotated footprint fits inside its room bounds', () => {
  const catalog = readJson('data/catalog/starter-library.json');
  const layouts = readJson('data/site/starter-layouts.json');
  const houseFiles = {
    '9': readJson('data/site/house9.json'),
    '11': readJson('data/site/house11.json'),
  };

  const catalogById = new Map(catalog.map((item) => [item.id, item]));
  assert.equal(catalogById.size, catalog.length, 'Duplicate IDs in starter-library.json');

  for (const homeKey of ['9', '11']) {
    const houseSpec = houseFiles[homeKey];
    const roomById = new Map(houseSpec.rooms.map((r) => [r.id, r]));
    const layout = layouts.houses[homeKey];
    assert.ok(layout && Array.isArray(layout.items) && layout.items.length > 0, `House ${homeKey} must have starter items`);

    for (const [idx, item] of layout.items.entries()) {
      const cat = catalogById.get(item.catalogItemId);
      assert.ok(cat, `House ${homeKey} item #${idx} references unknown catalogItemId "${item.catalogItemId}"`);

      const room = roomById.get(item.roomId);
      assert.ok(room, `House ${homeKey} item #${idx} (${item.catalogItemId}) references unknown roomId "${item.roomId}"`);

      const widthM = (item.widthCm ?? cat.widthCm) / 100;
      const depthM = (item.depthCm ?? cat.depthCm) / 100;
      const rot = item.rotationY ?? 0;
      if (item.catalogItemId === 'stove-floor-plate-corner') {
        // Not a rectangle: its 90° back corner sits in the room corner and its legs run along the two walls,
        // so check that back corner (local z = -depth/2) is inside the room instead of a rotated bounding box.
        const bx = item.x - Math.sin(rot) * depthM / 2, bz = item.z - Math.cos(rot) * depthM / 2;
        const [minX, minZ, maxX, maxZ] = room.bounds;
        assert.ok(bx >= minX - 0.01 && bx <= maxX + 0.01 && bz >= minZ - 0.01 && bz <= maxZ + 0.01, `plate back corner (${bx.toFixed(3)}, ${bz.toFixed(3)}) in ${item.roomId}`);
        continue;
      }
      const cos = Math.abs(Math.cos(rot));
      const sin = Math.abs(Math.sin(rot));
      const halfX = (cos * widthM + sin * depthM) / 2;
      const halfZ = (sin * widthM + cos * depthM) / 2;

      const [minX, minZ, maxX, maxZ] = room.bounds;
      const eps = 0.001;
      assert.ok(
        item.x - halfX >= minX - eps && item.x + halfX <= maxX + eps,
        `House ${homeKey} item #${idx} (${item.catalogItemId} in ${item.roomId}) X footprint [${(item.x - halfX).toFixed(3)}, ${(item.x + halfX).toFixed(3)}] exceeds room bounds [${minX}, ${maxX}]`
      );
      assert.ok(
        item.z - halfZ >= minZ - eps && item.z + halfZ <= maxZ + eps,
        `House ${homeKey} item #${idx} (${item.catalogItemId} in ${item.roomId}) Z footprint [${(item.z - halfZ).toFixed(3)}, ${(item.z + halfZ).toFixed(3)}] exceeds room bounds [${minZ}, ${maxZ}]`
      );
    }
  }

  // Spot-check key architectural fixtures required by both builder plans
  const h9Ids = new Set(layouts.houses['9'].items.map((i) => i.catalogItemId));
  for (const required of [
    'wood-stove',
    'kitchen-peninsula',
    'dining-table',
    'sofa-corner',
    'sofa-3seat',
    'coat-closet',
    'desk',
    'wardrobe',
    'bed-queen',
    'walk-in-shower',
    'double-vanity',
    'wc-toilet',
    'workbench',
    'ecs-tank',
    'washing-machine',
    'tumble-dryer',
    'tall-fridge',
    'water-softener',
    'outdoor-dining-table',
  ]) {
    assert.ok(h9Ids.has(required), `House 9 starter layout missing "${required}"`);
  }

  const h11Ids = new Set(layouts.houses['11'].items.map((i) => i.catalogItemId));
  for (const required of [
    'sofa-3seat',
    'dining-table-extendable',
    'coffee-table',
    'framed-art',
    'armchair',
    'tv-console',
    'kitchen-island',
    'bar-stool',
    'bed-king',
    'bed-double',
    'nightstand',
    'wardrobe',
    'walk-in-shower',
    'double-vanity',
    'single-vanity',
    'wc-toilet',
    'desk',
    'washer-dryer',
    'outdoor-lounge-sofa',
    'outdoor-dining-table',
    'outdoor-kitchen',
  ]) {
    assert.ok(h11Ids.has(required), `House 11 starter layout missing "${required}"`);
  }
});

test('fresh DB seeds both houses, preserves user edits on restart, and reset-starter-layout enforces house permissions', async () => {
  const layouts = readJson('data/site/starter-layouts.json');
  const expectedH9Count = layouts.houses['9'].items.length;
  const expectedH11Count = layouts.houses['11'].items.length;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-starter-layouts-'));
  const dbPath = path.join(tmpDir, 'test.db');

  let app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    // 1. Fresh DB seeds both houses automatically
    const h9InitRes = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    assert.equal(h9InitRes.statusCode, 200);
    const h9Init = h9InitRes.json().items;
    assert.equal(h9Init.length, expectedH9Count);

    const h11InitRes = await app.inject({ method: 'GET', url: '/api/items?homeId=11' });
    assert.equal(h11InitRes.statusCode, 200);
    const h11Init = h11InitRes.json().items;
    assert.equal(h11Init.length, expectedH11Count);

    // 2. Edit an item and add a custom item in House 9
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const firstH9 = h9Init[0];
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/items/${firstH9.id}`,
      headers: { cookie: mennoCookie },
      payload: { version: firstH9.version, name: 'Custom Edited Fridge', notes: 'User edit must persist' },
    });
    assert.equal(patchRes.statusCode, 200);

    const addRes = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'User Custom Lamp',
        mountType: 'floor',
        roomId: 'piece-de-vie',
        roomName: 'Pièce de vie',
        x: 1.5,
        y: 0.04,
        z: -2.0,
        widthCm: 40,
        depthCm: 40,
        heightCm: 165,
      },
    });
    assert.equal(addRes.statusCode, 201);
    const customId = addRes.json().item.id;

    // 3. Restart server against the same DB -> existing edits must NOT be overwritten or duplicated
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });

    const h9AfterRestart = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    assert.equal(h9AfterRestart.length, expectedH9Count + 1);
    const editedItem = h9AfterRestart.find((i) => i.id === firstH9.id);
    assert.equal(editedItem?.name, 'Custom Edited Fridge');
    assert.equal(editedItem?.notes, 'User edit must persist');
    assert.ok(h9AfterRestart.some((i) => i.id === customId && i.name === 'User Custom Lamp'));

    const h11AfterRestart = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(h11AfterRestart.length, expectedH11Count);

    // 4. POST /api/items/reset-starter-layout auth & cross-house permission checks
    const guestReset = await app.inject({
      method: 'POST',
      url: '/api/items/reset-starter-layout',
      payload: { homeId: 9 },
    });
    assert.equal(guestReset.statusCode, 401);

    const mennoCookie2 = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const josCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin (super admin may edit any house)
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // House 9 editor CANNOT reset House 11
    const mennoResetH11 = await app.inject({
      method: 'POST',
      url: '/api/items/reset-starter-layout',
      headers: { cookie: josCookie },
      payload: { homeId: 11 },
    });
    assert.equal(mennoResetH11.statusCode, 403);

    // House 11 editor CANNOT reset House 9
    const timResetH9 = await app.inject({
      method: 'POST',
      url: '/api/items/reset-starter-layout',
      headers: { cookie: timCookie },
      payload: { homeId: 9 },
    });
    assert.equal(timResetH9.statusCode, 403);

    // Invalid homeId rejected
    const badHomeReset = await app.inject({
      method: 'POST',
      url: '/api/items/reset-starter-layout',
      headers: { cookie: mennoCookie2 },
      payload: { homeId: 99 },
    });
    assert.equal(badHomeReset.statusCode, 400);

    // House 9 editor CAN reset House 9 -> restores exact starter layout & leaves House 11 untouched
    const mennoResetH9 = await app.inject({
      method: 'POST',
      url: '/api/items/reset-starter-layout',
      headers: { cookie: mennoCookie2 },
      payload: { homeId: 9 },
    });
    assert.equal(mennoResetH9.statusCode, 200);
    const resetBody = mennoResetH9.json();
    assert.equal(resetBody.ok, true);
    assert.equal(resetBody.homeId, 9);
    assert.equal(resetBody.count, expectedH9Count);
    assert.equal(resetBody.items.length, expectedH9Count);
    assert.ok(!resetBody.items.some((i) => i.name === 'User Custom Lamp'));
    assert.ok(!resetBody.items.some((i) => i.name === 'Custom Edited Fridge'));

    // Verify House 11 IDs were completely untouched by House 9 reset
    const h11AfterH9Reset = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.deepEqual(
      h11AfterH9Reset.map((i) => i.id),
      h11Init.map((i) => i.id)
    );
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('existing pre-IKEA-v2.3 production DB automatically upgrades House 9 kitchen once while keeping user items', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-ikea-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');

  // 1. Seed a DB, then simulate pre-PR#49 production state (no IKEA v2.3 items, no migration flag, plus a custom user item)
  let app = await buildApp({ dbPath, rootDir: ROOT });
  const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
  const addCustom = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: { cookie: mennoCookie },
    payload: {
      homeId: 9,
      name: 'Menno Custom Bookshelf',
      mountType: 'floor',
      roomId: 'piece-de-vie',
      roomName: 'Pièce de vie',
      x: 2.0,
      y: 0.04,
      z: -2.0,
      widthCm: 80,
      depthCm: 35,
      heightCm: 180,
    },
  });
  assert.equal(addCustom.statusCode, 201);
  await app.close();

  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_ikea_v2_3_applied'");
  rawDb.exec("UPDATE placed_items SET notes = 'Legacy starter kitchen' WHERE home_id = 9 AND notes LIKE '%IKEA v2.3%'");
  rawDb.close();

  // 2. Restart server -> migration should replace legacy Builder Plan kitchen with all IKEA v2.3 units & preserve custom item
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    assert.equal(res.statusCode, 200);
    const items = res.json().items;
    const ikeaItems = items.filter((i) => (i.notes || '').includes('IKEA v2.3'));
    assert.equal(ikeaItems.length, 20, 'All 20 IKEA v2.3 kitchen & utility units must be present in House 9');
    assert.ok(items.some((i) => i.name === 'Menno Custom Bookshelf'), 'Custom user item must be preserved');
    assert.ok(!items.some((i) => i.notes === 'Legacy starter kitchen'), 'Old legacy kitchen placeholders must be removed');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('existing production DB automatically inserts House 9 garage appliances once without duplicating or touching user items', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-garage-app-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');

  // 1. Seed DB, add a custom user item, then simulate pre-migration DB (no garage appliances, no flag)
  let app = await buildApp({ dbPath, rootDir: ROOT });
  const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
  const addCustom = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: { cookie: mennoCookie },
    payload: {
      homeId: 9,
      name: 'Menno Garage Bike Rack',
      mountType: 'floor',
      roomId: 'atelier',
      roomName: 'Atelier isolé',
      x: -10.5,
      y: 0.04,
      z: -4.5,
      widthCm: 80,
      depthCm: 45,
      heightCm: 120,
    },
  });
  assert.equal(addCustom.statusCode, 201);
  await app.close();

  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec(
    "DELETE FROM app_settings WHERE key IN ('migration.house9_garage_appliances_v1_applied', 'migration.house9_atelier_utility_wall_v2_applied')"
  );
  rawDb.exec(
    "DELETE FROM placed_items WHERE home_id = 9 AND room_id = 'atelier' AND catalog_item_id IN ('washing-machine', 'tumble-dryer', 'tall-fridge', 'water-softener')"
  );
  // Simulate legacy v1 clipping positions for #17-#22
  rawDb.exec(
    "UPDATE placed_items SET z = -2.52 WHERE home_id = 9 AND room_id = 'atelier' AND catalog_item_id = 'kitchen-wall-cab' AND name LIKE '%#22%'"
  );
  rawDb.close();

  // 2. Restart server -> migration inserts all 4 garage appliances, aligns utility wall clear of south wall, & preserves user item
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const res1 = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.headers['cache-control'], 'no-store');
    const items1 = res1.json().items;
    const expectedIds = ['washing-machine', 'tumble-dryer', 'tall-fridge', 'water-softener'];
    for (const id of expectedIds) {
      const matches = items1.filter((i) => i.roomId === 'atelier' && i.catalogItemId === id);
      assert.equal(matches.length, 1, `Expected exactly 1 "${id}" in House 9 atelier after migration`);
    }
    assert.ok(items1.some((i) => i.name === 'Menno Garage Bike Rack'), 'Custom user item must be preserved');

    // Verify tumble dryer & IKEA #22 do not clip into the atelier south liner (outer face - wall - 16 mm liner)
    const h9 = readJson('data/site/house9.json');
    const at = h9.dimensions.atelier;
    const southLinerZ = at.offsetZ + at.depth / 2 - (at.wallThicknessNS ?? h9.dimensions.wallThickness) - 0.016;
    const dryer = items1.find((i) => i.roomId === 'atelier' && i.catalogItemId === 'tumble-dryer');
    const wallCab22 = items1.find((i) => i.roomId === 'atelier' && i.name.includes('#22'));
    assert.ok(dryer && dryer.z + dryer.widthCm / 200 <= southLinerZ + 0.001, `Dryer clips south wall: ${dryer?.z}`);
    assert.ok(wallCab22 && wallCab22.z + wallCab22.widthCm / 200 <= southLinerZ + 0.001, `IKEA #22 clips south wall: ${wallCab22?.z}`);

    // 3. Restart a second time -> idempotent, zero duplicates
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const res2 = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    const items2 = res2.json().items;
    assert.equal(items2.length, items1.length, 'Second restart must not duplicate migrated garage appliances');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('existing production DB upgrades House 11 Builder Plan layout to Plan RDC A3_12 once while keeping user items', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-h11-plan-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');

  let app = await buildApp({ dbPath, rootDir: ROOT });
  const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');
  const addCustom = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: { cookie: timCookie },
    payload: {
      homeId: 11,
      name: 'Tim Custom Floor Lamp',
      mountType: 'floor',
      roomId: 'salon',
      roomName: 'Salon',
      x: 2.0,
      y: 0.04,
      z: 0.5,
      widthCm: 40,
      depthCm: 40,
      heightCm: 165,
    },
  });
  assert.equal(addCustom.statusCode, 201);
  await app.close();

  // Simulate legacy pre-Plan-RDC production DB (wrong TV z=-1.44, wrong desk/toilet coords, no migration flag)
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house11_plan_rdc_v2_applied'");
  rawDb.exec("UPDATE placed_items SET z = -1.44 WHERE home_id = 11 AND catalog_item_id = 'wall-tv'");
  rawDb.exec("UPDATE placed_items SET x = 7.8 WHERE home_id = 11 AND catalog_item_id = 'washer-dryer'");
  rawDb.exec("UPDATE placed_items SET x = -3.97, z = 4.74 WHERE home_id = 11 AND catalog_item_id = 'desk'");
  rawDb.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const res1 = await app.inject({ method: 'GET', url: '/api/items?homeId=11' });
    assert.equal(res1.statusCode, 200);
    const items1 = res1.json().items;
    const tv = items1.find((i) => i.roomId === 'coin-tele' && i.catalogItemId === 'wall-tv');
    assert.ok(tv, 'Coin télé must have a 65" wall-mounted TV');
    assert.equal(tv.widthCm, 145);
    assert.ok(tv.z > -0.85, 'TV must be mounted inside Coin télé, not behind the north wall');
    const desk = items1.find((i) => i.roomId === 'bureau' && i.catalogItemId === 'desk');
    assert.ok(desk && desk.x > -3.0 && desk.x < -2.2, 'Bureau desk must sit cleanly inside Bureau');
    const wc = items1.find((i) => i.roomId === 'wc' && i.catalogItemId === 'wc-toilet');
    assert.ok(wc && wc.x > -6.21 && wc.x < -5.3, 'WC toilet must sit cleanly inside WC');
    const washer = items1.find((i) => i.roomId === 'buanderie' && i.catalogItemId === 'washer-dryer');
    assert.ok(washer && Math.abs(washer.x - 8.2) < 0.01, 'Washer & dryer must sit on the L.L. / S.L. hookups (x 7.60..8.80)');
    const dressingWardrobes = items1.filter((i) => i.roomId === 'dressing' && i.catalogItemId === 'wardrobe');
    assert.equal(dressingWardrobes.length, 3, 'Master walk-in closet (Dressing) must have 3 wrap-around wardrobes');
    assert.ok(items1.some((i) => i.name === 'Tim Custom Floor Lamp'), 'Custom user item in House 11 must be preserved');

    // Idempotent on second restart
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const res2 = await app.inject({ method: 'GET', url: '/api/items?homeId=11' });
    assert.equal(res2.json().items.length, items1.length, 'Second restart must not duplicate House 11 items');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});



test('House 11 v3: pantry, Buanderie, Local technique items added once; Chambre 2 wardrobe moved unless locked', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-h11-v3-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  const NEW = /^(Pantry |Coffee Station|Magimix|Buanderie Worktop|IKEA BILLY|GTL|Adoucisseur|Chauffe-eau thermodynamique)/;
  let app = await buildApp({ dbPath, rootDir: ROOT });
  const fresh = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
  await app.close();
  const freshNew = fresh.filter((i) => NEW.test(i.name));
  assert.equal(freshNew.length, 19, 'Fresh DB gets the 19 new items from the starter layout');

  // Simulate the pre-v3 production DB: no new items, wardrobe beside the bed, no v3 flag.
  const toPreV3 = (lockWardrobe) => {
    const raw = new DatabaseSync(dbPath);
    raw.exec("DELETE FROM app_settings WHERE key = 'migration.house11_pantry_utility_tech_v3_applied'");
    for (const i of freshNew) raw.prepare('DELETE FROM placed_items WHERE home_id = 11 AND name = ?').run(i.name);
    raw.exec(`UPDATE placed_items SET x = -3.98, z = -2.55, rotation_y = 1.5708, width_cm = 160, depth_cm = 60, is_locked = ${lockWardrobe ? 1 : 0}
              WHERE home_id = 11 AND room_id = 'chambre-2' AND catalog_item_id = 'wardrobe'`);
    raw.close();
  };

  toPreV3(false);
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(items.filter((i) => NEW.test(i.name)).length, 19, 'All 19 new items are inserted once');
    assert.equal(items.length, fresh.length, 'Same item count as a fresh DB');
    const wr = items.find((i) => i.roomId === 'chambre-2' && i.catalogItemId === 'wardrobe');
    assert.ok(Math.abs(wr.x + 3.8) < 0.01 && Math.abs(wr.z + 4.26) < 0.01 && wr.widthCm === 100, 'Chambre 2 wardrobe moves to the NW corner');
    const island = items.find((i) => i.catalogItemId === 'kitchen-island');
    assert.ok(!/sink|évier|evier/i.test(island.name), 'House 11 island stays hob-only (no sink in its name)');
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(again.length, items.length, 'Second restart adds nothing');
  } finally {
    await app.close();
  }

  toPreV3(true);
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    const wr = items.find((i) => i.roomId === 'chambre-2' && i.catalogItemId === 'wardrobe');
    assert.ok(Math.abs(wr.x + 3.98) < 0.01, 'A locked wardrobe is not moved');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('existing v3 production DB upgrades House 9 NW VMC cabinet to 120x80 and shifts north kitchen run idempotently', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-vmc-v4-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');

  let app = await buildApp({ dbPath, rootDir: ROOT });
  const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
  const addCustom = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: { cookie: mennoCookie },
    payload: {
      homeId: 9,
      name: 'Menno Kitchen Espresso Bar',
      mountType: 'floor',
      roomId: 'piece-de-vie',
      roomName: 'Pièce de vie',
      x: 3.5,
      y: 0.04,
      z: -5.5,
      widthCm: 60,
      depthCm: 45,
      heightCm: 90,
    },
  });
  assert.equal(addCustom.statusCode, 201);
  await app.close();

  // Simulate pre-v4 DB with 80x80 VMC chase and unshifted peninsula
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_kitchen_vmc_peninsula_v4_applied'");
  rawDb.exec(
    "UPDATE placed_items SET name = 'Double-Flow VMC Plaster Chase (80×80 cm)', width_cm = 80, x = -4.18 WHERE home_id = 9 AND name LIKE '%VMC%'"
  );
  rawDb.exec(
    "UPDATE placed_items SET x = -0.68 WHERE home_id = 9 AND catalog_item_id = 'kitchen-peninsula'"
  );
  rawDb.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const res1 = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    assert.equal(res1.statusCode, 200);
    const items1 = res1.json().items;

    const vmcItems = items1.filter((i) => i.roomId === 'piece-de-vie' && i.name.includes('VMC'));
    assert.equal(vmcItems.length, 1);
    assert.equal(vmcItems[0].widthCm, 120);
    assert.equal(vmcItems[0].depthCm, 80);
    // Later migrations (v6 EXE-3 geometry) move Builder Plan items to the current starter layout.
    const starter9 = readJson('data/site/starter-layouts.json').houses['9'].items;
    const starterOf = (pred) => starter9.find(pred);
    assert.equal(vmcItems[0].x, starterOf((i) => (i.name ?? '').includes('VMC')).x);

    const peninsula = items1.find((i) => i.catalogItemId === 'kitchen-peninsula');
    assert.equal(peninsula?.x, starterOf((i) => i.catalogItemId === 'kitchen-peninsula').x);
    const diningTable = items1.find((i) => i.catalogItemId === 'dining-table');
    assert.equal(diningTable?.x, starterOf((i) => i.catalogItemId === 'dining-table').x);
    assert.ok(items1.some((i) => i.name === 'Menno Kitchen Espresso Bar'), 'Custom user item must be preserved');

    // Second restart must be completely idempotent
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const res2 = await app.inject({ method: 'GET', url: '/api/items?homeId=9' });
    assert.equal(res2.json().items.length, items1.length);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('existing v4 production DB upgrades House 9 SDE 1 + WC (frosted walk-in, floating WCs, linen cabinet, towel heater) idempotently', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-bath-v5-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');

  let app = await buildApp({ dbPath, rootDir: ROOT });
  const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
  const addCustom = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: { cookie: mennoCookie },
    payload: {
      homeId: 9,
      name: 'Menno Bath Mat',
      mountType: 'floor',
      roomId: 'sde1',
      roomName: 'SDE 1',
      x: -0.3,
      y: 0.04,
      z: 5.0,
      widthCm: 60,
      depthCm: 40,
      heightCm: 1,
    },
  });
  assert.equal(addCustom.statusCode, 201);
  await app.close();

  // Simulate pre-v5 DB: no towel heater / linen cabinet, standard toilets
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_bathroom_wc_v5_applied'");
  rawDb.exec("DELETE FROM placed_items WHERE home_id = 9 AND room_id = 'sde1' AND (catalog_item_id = 'towel-heater' OR name LIKE '%Linen%')");
  rawDb.exec("UPDATE placed_items SET name = 'WC' WHERE home_id = 9 AND room_id IN ('sde1','wc') AND name LIKE '%Floating%'");
  rawDb.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items1 = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const sde1 = items1.filter((i) => i.roomId === 'sde1');
    const wc = items1.filter((i) => i.roomId === 'wc');
    assert.equal(sde1.filter((i) => i.catalogItemId === 'towel-heater').length, 1);
    assert.equal(sde1.filter((i) => i.name.includes('Linen')).length, 1);
    assert.ok(sde1.some((i) => i.name.includes('Floating')), 'SDE 1 WC must be floating');
    assert.ok(wc.some((i) => i.name.includes('Floating')), 'WC must be floating');
    assert.ok(sde1.some((i) => i.name.includes('Frosted')), 'Shower must be frosted Italian walk-in');
    assert.ok(items1.some((i) => i.name === 'Menno Bath Mat'), 'Custom user item must be preserved');

    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const items2 = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    assert.equal(items2.length, items1.length);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});




test('v6 EXE-3 migration moves unlocked House 9 Builder Plan items in place, keeps status/notes, leaves locked and deleted items alone, and is idempotent', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-exe3-v6-mig-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  const starter9 = readJson('data/site/starter-layouts.json').houses['9'].items;
  const bedStarter = starter9.find((i) => i.name === 'Master Bed (160×200 cm)');
  const vanityStarter = starter9.find((i) => i.catalogItemId === 'double-vanity');

  let app = await buildApp({ dbPath, rootDir: ROOT });
  const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
  const addCustom = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: { cookie: mennoCookie },
    payload: { homeId: 9, name: 'Menno Reading Lamp', mountType: 'floor', roomId: 'bureau', roomName: 'Bureau', x: 3.9, y: 0.04, z: 1.9, widthCm: 30, depthCm: 30, heightCm: 150 },
  });
  assert.equal(addCustom.statusCode, 201);
  await app.close();

  // Simulate a pre-v6 DB: old (pre-EXE-3) positions, plus user status/notes/lock on a Builder Plan item
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_exe3_geometry_v6_applied'");
  rawDb.exec("UPDATE placed_items SET x = 1.8, z = 5.55, rotation_y = 1.5708, status = 'Ordered', notes = 'paid deposit' WHERE home_id = 9 AND name = 'Master Bed (160×200 cm)'");
  rawDb.exec("UPDATE placed_items SET x = -1.01, z = 4.95, width_cm = 120, depth_cm = 50 WHERE home_id = 9 AND catalog_item_id = 'double-vanity'");
  rawDb.exec("UPDATE placed_items SET x = 1.0, z = -0.1, is_locked = 1 WHERE home_id = 9 AND catalog_item_id = 'sofa-3seat'");
  rawDb.exec("DELETE FROM placed_items WHERE home_id = 9 AND catalog_item_id = 'towel-heater'");
  rawDb.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const bed = items.find((i) => i.name === 'Master Bed (160×200 cm)');
    assert.equal(bed.x, bedStarter.x);
    assert.equal(bed.z, bedStarter.z);
    assert.equal(bed.rotationY, bedStarter.rotationY);
    assert.equal(bed.status, 'Ordered', 'status must survive the move');
    assert.equal(bed.notes, 'paid deposit', 'notes must survive the move');
    const sofa = items.find((i) => i.catalogItemId === 'sofa-3seat');
    assert.equal(sofa.x, 1.0, 'locked item must stay where the user locked it');
    assert.equal(sofa.isLocked, true);
    assert.ok(!items.some((i) => i.catalogItemId === 'towel-heater'), 'deleted item must not come back');
    const vanity = items.find((i) => i.catalogItemId === 'double-vanity');
    assert.equal(vanity.x, vanityStarter.x);
    assert.equal(vanity.widthCm, vanityStarter.widthCm);
    assert.equal(vanity.depthCm, vanityStarter.depthCm);
    assert.ok(items.some((i) => i.name === 'Menno Reading Lamp' && i.x === 3.9), 'user item must be untouched');
    assert.equal(items.filter((i) => i.name === 'Master Bed (160×200 cm)').length, 1, 'no duplicate inserts');

    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    assert.equal(again.length, items.length, 'second boot must not insert again');
    const bed2 = again.find((i) => i.name === 'Master Bed (160×200 cm)');
    assert.equal(bed2.version, bed.version, 'second boot must not touch rows again');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('replace-style House 9 migrations v2–v5 keep locked rows and carry status/notes over', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-v2v5-guard-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();

  // Simulate a DB from before v2–v6, where the user locked the Chambre 1 bed and annotated the desk
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key LIKE 'migration.house9_%_v2_applied' OR key LIKE 'migration.house9_%_v3_applied' OR key LIKE 'migration.house9_%_v4_applied' OR key LIKE 'migration.house9_%_v5_applied' OR key = 'migration.house9_exe3_geometry_v6_applied'");
  rawDb.exec("UPDATE placed_items SET x = -3.0, z = 1.0, is_locked = 1 WHERE home_id = 9 AND name = 'Bedroom 1 Bed (160×200 cm)'");
  rawDb.exec("UPDATE placed_items SET status = 'Ordered', notes = 'paid deposit' WHERE home_id = 9 AND catalog_item_id = 'desk'");
  rawDb.exec("UPDATE placed_items SET status = 'Delivered', notes = 'kept' WHERE home_id = 9 AND catalog_item_id = 'towel-heater'");
  rawDb.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const beds = items.filter((i) => i.name === 'Bedroom 1 Bed (160×200 cm)');
    assert.equal(beds.length, 1, 'locked bed must not be duplicated');
    assert.equal(beds[0].x, -3.0, 'locked bed must stay where the user locked it');
    assert.equal(beds[0].isLocked, true);
    const desk = items.find((i) => i.catalogItemId === 'desk');
    assert.equal(desk.status, 'Ordered');
    assert.equal(desk.notes, 'paid deposit');
    const heater = items.find((i) => i.catalogItemId === 'towel-heater');
    assert.equal(heater.status, 'Delivered');
    assert.equal(heater.notes, 'kept');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v7 moves the House 9 dining table and chairs to the peninsula in place, skipping locked chairs', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-dining-v7-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  const starter9 = readJson('data/site/starter-layouts.json').houses['9'].items;
  const tableStarter = starter9.find((i) => i.catalogItemId === 'dining-table');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();

  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_dining_at_peninsula_v7_applied'");
  rawDb.exec("UPDATE placed_items SET x = 2.56, z = -5.101, status = 'Ordered', notes = 'oak' WHERE home_id = 9 AND catalog_item_id = 'dining-table'");
  rawDb.exec("UPDATE placed_items SET x = 3.16, z = -4.461, is_locked = 1 WHERE id = (SELECT MAX(id) FROM placed_items WHERE home_id = 9 AND catalog_item_id = 'dining-chair')");
  rawDb.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const table = items.find((i) => i.catalogItemId === 'dining-table');
    assert.equal(table.x, tableStarter.x);
    assert.equal(table.z, tableStarter.z);
    assert.equal(table.status, 'Ordered');
    assert.equal(table.notes, 'oak');
    // Long edge 90 cm from the north wall face (z = -6.679); short edge on the peninsula face (x = 0.035)
    assert.ok(Math.abs(table.z - table.depthCm / 200 - -6.679 - 0.9) < 0.002);
    assert.ok(Math.abs(table.x - table.widthCm / 200 - 0.035) < 0.002);
    const chairs = items.filter((i) => i.catalogItemId === 'dining-chair');
    assert.equal(chairs.length, 6);
    assert.equal(chairs.filter((c) => c.isLocked && c.x === 3.16).length, 1, 'locked chair stays');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('House 11 v4: corner sofa replaces 2 sofas, 3 bathroom mirrors, Design A/B saved once', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-h11-v4-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  const fresh = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
  await app.close();

  // Pre-v4 production DB: old 3-seat + west 2-seat, no corner sofa, no mirrors, no designs.
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key IN ('migration.house11_corner_sofa_mirrors_v4_applied', 'migration.house11_tv_corner_designs_v2_applied')");
  raw.exec("DELETE FROM placed_items WHERE home_id = 11 AND (catalog_item_id IN ('sofa-corner', 'wall-mirror'))");
  raw.exec('DELETE FROM design_scenarios WHERE home_id = 11');
  raw.exec(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y,
              price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version)
            SELECT 11, 'sofa-3seat', 'TV Room 3-Seat Sofa', 'Seating', '', 'floor', 'flush', 0, 'coin-tele', 'Coin télé',
              -4.1, 0.04, 2.28, 3.1416, 190, 88, 83, '#8a8a8a', 'box', 0, '', '', '', 0, 0, 'Idea', '', 0, NULL, 'Builder Plan', 1`);
  raw.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(items.filter((i) => i.roomId === 'coin-tele' && /3-Seat|2-Seat Sofa \(West\)/.test(i.name)).length, 0, 'Old sofas removed');
    assert.equal(items.filter((i) => i.catalogItemId === 'sofa-corner').length, 1, 'One corner sofa');
    const mirrors = items.filter((i) => i.catalogItemId === 'wall-mirror');
    assert.deepEqual(mirrors.map((m) => m.roomId).sort(), ['sde1', 'sde2', 'sde3'], 'A mirror in each of the 3 bathrooms');
    assert.equal(items.length, fresh.length, 'Same item count as a fresh DB');

    const sc = (await app.inject({ method: 'GET', url: '/api/scenarios?homeId=11' })).json();
    const list = sc.scenarios ?? sc;
    const names = list.map((s) => s.name);
    assert.ok(names.some((n) => n.startsWith('Design A')) && names.some((n) => n.startsWith('Design B')), 'Design A and B are saved');
    const b = list.find((s) => s.name.startsWith('Design B'));
    const bItems = b.items;
    const tv = bItems.find((i) => i.catalogItemId === 'wall-tv');
    assert.ok(Math.abs(tv.z - 2.71) < 0.01 && Math.abs(Math.abs(tv.rotationY) - Math.PI) < 0.01, 'Design B: TV on the south wall, facing north');
    // The room's only way in is the east opening (z -0.85..0.64): no Design B item may stand in front of it.
    // Feedback wave 2 (16/12): the 2-seat sofa is gone; the side table faces ±X, so Design B leaves it in place.
    const side = bItems.find((i) => i.name === 'Side Table (Coin télé)');
    assert.ok(side && Math.abs(side.z - 2.5) < 0.01, 'Design B keeps the side table at z 2.5');
    for (const it of bItems.filter((i) => i.roomId === 'coin-tele' && i.widthCm && i.depthCm)) {
      const turned = Math.abs(Math.abs(Math.sin(it.rotationY)) - 1) < 0.01;
      const hx = (turned ? it.depthCm : it.widthCm) / 200;
      const hz = (turned ? it.widthCm : it.depthCm) / 200;
      const blocks = it.x + hx > -3.0 && it.x - hx < -2.25 && it.z + hz > -0.85 && it.z - hz < 0.64;
      assert.ok(!blocks, `Design B: ${it.name} blocks the Coin télé entrance`);
    }
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/scenarios?homeId=11' })).json();
    assert.equal((again.scenarios ?? again).length, list.length, 'Designs are not saved twice');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v9 adds the SDE 1 vanity mirror once to an existing DB, never twice', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-mirror-v9-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM placed_items WHERE home_id = 9 AND catalog_item_id = 'wall-mirror' AND room_id = 'sde1'");
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_sde1_vanity_mirror_v9_applied'");
  rawDb.close();
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const mirrors = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items.filter(
      (i) => i.roomId === 'sde1' && i.catalogItemId === 'wall-mirror'
    );
    assert.equal(mirrors.length, 1);
    const vanity = readJson('data/site/starter-layouts.json').houses['9'].items.find((i) => i.catalogItemId === 'double-vanity');
    assert.equal(mirrors[0].z, vanity.z, 'mirror centred on the vanity');
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items.filter(
      (i) => i.roomId === 'sde1' && i.catalogItemId === 'wall-mirror'
    );
    assert.equal(again.length, 1, 'second boot must not insert again');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v10 adds two nightstands per bed once, skipping rooms that already have one', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-nightstands-v10-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DELETE FROM placed_items WHERE home_id = 9 AND catalog_item_id = 'nightstand' AND room_id IN ('chambre-1', 'chambre-2')");
  rawDb.exec("DELETE FROM placed_items WHERE home_id = 9 AND catalog_item_id = 'nightstand' AND room_id = 'suite-parentale' AND name LIKE '%right%'");
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_nightstands_v10_applied'");
  rawDb.close();
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const count = (room) => items.filter((i) => i.roomId === room && i.catalogItemId === 'nightstand').length;
    assert.equal(count('chambre-1'), 2);
    assert.equal(count('chambre-2'), 2);
    assert.equal(count('suite-parentale'), 1, 'room with a nightstand already is left alone');
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    assert.equal(again.length, items.length, 'second boot must not insert again');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v14 raises an existing SDE 1 vanity mirror in place', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-mirror-v14-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("UPDATE placed_items SET y = 1.40, height_cm = 70 WHERE home_id = 9 AND room_id = 'sde1' AND catalog_item_id = 'wall-mirror'");
  rawDb.exec("DELETE FROM app_settings WHERE key = 'migration.house9_sde1_mirror_raise_v14_applied'");
  rawDb.close();
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const m = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items.find(
      (i) => i.roomId === 'sde1' && i.catalogItemId === 'wall-mirror'
    );
    assert.equal(m.y, 1.5);
    assert.equal(m.heightCm, 60);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('House 11 v5 (feedback wave 2): extendable table + 4 chairs, coffee + side table, art, nightstands, desk setup, tile floors — once', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-h11-v5-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  const fresh = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
  await app.close();

  // Pre-v5 production DB: old 220 cm table + 6 chairs, the east 2-seat sofa, none of the new items, an oak floor saved.
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key IN ('migration.house11_feedback_wave2_v5_applied', 'migration.house11_cozy_v6_applied', 'migration.boho_rugs_v1_applied')");
  raw.exec(`DELETE FROM placed_items WHERE home_id = 11 AND (catalog_item_id IN ('rug-large', 'framed-art', 'desktop-monitor', 'laptop', 'coffee-table', 'side-table', 'dining-table-extendable', 'dining-chair')
            OR name LIKE 'Nightstand (%')`);
  const ins = raw.prepare(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y,
              price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version)
            VALUES (11, ?, ?, 'x', '', 'floor', 'flush', 0, ?, ?, ?, 0.04, ?, 0, 60, 60, 80, '#888888', 'box', 0, '', '', '', 0, 0, 'Idea', '', 0, NULL, 'Builder Plan', 1)`);
  ins.run('dining-table-large', 'Dining Table (6–8 seats)', 'salon', 'Salon', 3.85, 1.7);
  for (let k = 0; k < 6; k++) ins.run('dining-chair', 'Dining Chair', 'salon', 'Salon', 3.05, 1 + k * 0.1);
  ins.run('sofa-2seat', 'TV Room 2-Seat Sofa (East)', 'coin-tele', 'Coin télé', -2.66, 1.9);
  raw.exec("INSERT INTO room_finishes (home_id, room_id, surface, finish_id) VALUES (11, 'salon', 'floor', 'floor-oak-natural'), (11, 'salon', 'walls', 'wall-chalk-white')");
  // v1 designs as on production: snapshots that still hold the 2-seat sofa.
  raw.exec("DELETE FROM app_settings WHERE key = 'migration.house11_tv_corner_designs_v2_applied'");
  for (const row of raw.prepare('SELECT id, items_json FROM design_scenarios WHERE home_id = 11').all()) {
    const its = JSON.parse(row.items_json);
    its.push({ ...its[0], name: 'TV Room 2-Seat Sofa (East)', roomId: 'coin-tele' });
    raw.prepare('UPDATE design_scenarios SET items_json = ? WHERE id = ?').run(JSON.stringify(its), row.id);
  }
  raw.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(items.filter((i) => i.catalogItemId === 'dining-table-large').length, 0, 'old 220 cm table removed');
    const table = items.filter((i) => i.catalogItemId === 'dining-table-extendable');
    assert.equal(table.length, 1, 'one extendable table');
    assert.equal(table[0].widthCm, 150);
    assert.equal(table[0].depthCm, 80);
    // Short side on the salon south wall (inner face z 4.05): folded table end at z + 0.75.
    assert.ok(Math.abs(table[0].z + 0.75 - 4.04) < 0.011, 'short side against the south wall');
    assert.equal(items.filter((i) => i.roomId === 'salon' && i.catalogItemId === 'dining-chair').length, 4, '4 chairs');
    assert.equal(items.filter((i) => i.roomId === 'salon' && ['rug-large', 'coffee-table'].includes(i.catalogItemId)).length, 2, 'salon rug + coffee table');
    assert.equal(items.filter((i) => i.name === 'TV Room 2-Seat Sofa (East)').length, 0, '2-seat sofa removed');
    assert.equal(items.filter((i) => i.roomId === 'coin-tele' && ['coffee-table', 'side-table'].includes(i.catalogItemId)).length, 2);
    const art = items.filter((i) => i.catalogItemId === 'framed-art');
    assert.equal(art.length, 11, '9 paintings (v5) + hall (v6) + office (boho v1)');
    for (const room of ['chambre-1', 'chambre-2', 'chambre-3', 'coin-tele', 'salon']) {
      assert.equal(items.filter((i) => i.roomId === room && i.catalogItemId === 'rug-large').length, 1, `${room}: one rug`);
    }
    assert.ok(items.filter((i) => i.catalogItemId === 'rug-large').every((r) => /^\/art\/(rug|boho)-[a-z-]+\.jpg$/.test(r.imageUrl)), 'every rug has a pattern');
    for (const a of art) assert.match(a.imageUrl, /^\/art\/h11-[a-z-]+\.jpg$/);
    for (const a of art) assert.ok(fs.existsSync(path.join(ROOT, 'public', a.imageUrl)), `${a.imageUrl} exists`);
    assert.ok(art.filter((a) => a.roomId === 'coin-tele').length >= 3, 'TV corner gets most art');
    for (const room of ['chambre-1', 'chambre-2', 'chambre-3']) {
      assert.equal(items.filter((i) => i.roomId === room && i.catalogItemId === 'nightstand').length, 2, `${room}: 2 nightstands`);
    }
    assert.ok(items.some((i) => i.roomId === 'bureau' && i.catalogItemId === 'desktop-monitor'));
    assert.ok(items.some((i) => i.roomId === 'bureau' && i.catalogItemId === 'laptop'));
    assert.equal(items.length, fresh.length, 'Same item count as a fresh DB');

    const db2 = new DatabaseSync(dbPath);
    const fin = db2.prepare("SELECT surface, finish_id FROM room_finishes WHERE home_id = 11 AND room_id = 'salon' ORDER BY surface").all();
    db2.close();
    assert.deepEqual(fin.map((f) => f.surface), ['walls'], 'saved oak floor removed, wall finish kept');

    // Designs A/B are re-seeded from the new layout (applying them must not bring the old sofa back).
    const sc = (await app.inject({ method: 'GET', url: '/api/scenarios?homeId=11' })).json();
    const designs = (sc.scenarios ?? sc).filter((s) => /^Design [AB]/.test(s.name));
    assert.equal(designs.length, 2, 'Design A and B, once each');
    for (const d of designs) {
      assert.ok(!d.items.some((i) => i.name === 'TV Room 2-Seat Sofa (East)'), `${d.name}: no old sofa`);
      assert.ok(d.items.some((i) => i.catalogItemId === 'dining-table-extendable'), `${d.name}: new table`);
    }
    // Design B: the coffee table is mirrored in x too, away from the (now east) chaise.
    const bCoffee = designs.find((d) => d.name.startsWith('Design B')).items.find((i) => i.catalogItemId === 'coffee-table' && i.roomId === 'coin-tele');
    assert.ok(Math.abs(bCoffee.x - -4.9) < 0.01, `Design B coffee table x ${bCoffee.x}`);

    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(again.length, items.length, 'v5 runs once');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('House 11 floors are tiles everywhere (GLB has no oak floor mesh; every interior room defaults to tile)', () => {
  const h11 = readJson('data/site/house11.json');
  for (const r of h11.rooms) {
    if (r.id === 'terrasse') continue;
    assert.equal(r.defaultFinishes?.floor, 'floor-porcelain-greige', `${r.id} floor`);
  }
  const src = fs.readFileSync(path.join(ROOT, 'scripts/build-houses.mjs'), 'utf8');
  const h11Src = src.slice(src.indexOf('async function buildHouse11()'));
  assert.ok(!/attachMesh\(doc, scene, buffer, 'floors', floors/.test(h11Src), 'no oak floor mesh in House 11');
});

test('House 11 v5 keeps a locked old dining table and adds no new table on top of it', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-h11-v5-lock-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key = 'migration.house11_feedback_wave2_v5_applied'");
  raw.exec("DELETE FROM placed_items WHERE home_id = 11 AND room_id = 'salon' AND catalog_item_id IN ('dining-table-extendable', 'dining-chair')");
  raw.exec(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y,
              price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version)
            VALUES (11, 'dining-table-large', 'Dining Table (6–8 seats)', 'x', '', 'floor', 'flush', 0, 'salon', 'Salon', 3.85, 0.04, 1.7, 1.5708,
              220, 100, 75, '#888888', 'table', 0, '', '', '', 0, 0, 'Idea', '', 1, NULL, 'Builder Plan', 1)`);
  raw.close();
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(items.filter((i) => i.catalogItemId === 'dining-table-large').length, 1, 'locked table kept');
    assert.equal(items.filter((i) => i.catalogItemId === 'dining-table-extendable').length, 0, 'no new table on top');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('House 9 v15 (feedback wave 2): NORDEN sofa at the slider, garage workbench moved, gym corner, stove plate — once', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-h9-v15-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  const fresh = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
  await app.close();

  // Pre-v15 production DB: old sofa row, old workbench by the fridge, no gym, no plate.
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key IN ('migration.house9_feedback_wave2_v15_applied', 'migration.house9_coffee_table_v15_applied', 'migration.house9_garage_gym_plate_v15_applied', 'migration.house9_cozy_v15_applied', 'migration.boho_rugs_v1_applied', 'migration.house9_lounge_corner_v16_applied')");
  raw.exec("DELETE FROM placed_items WHERE home_id = 9 AND catalog_item_id IN ('rug-large', 'framed-art') AND room_id != 'piece-de-vie'");
  raw.exec("UPDATE placed_items SET image_url = '' WHERE home_id = 9 AND catalog_item_id = 'rug-large'");
  raw.exec("DELETE FROM placed_items WHERE home_id = 9 AND catalog_item_id IN ('rubber-gym-mat', 'squat-rack', 'stove-floor-plate-corner', 'workbench')");
  raw.exec("UPDATE placed_items SET name = 'L-Shaped Living Sofa', x = 2.65, z = -2.833, rotation_y = 0, width_cm = 260, depth_cm = 175, notes = 'Josy likes this one', status = 'Approved' WHERE home_id = 9 AND catalog_item_id = 'sofa-corner'");
  raw.exec(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y,
              price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version)
            VALUES (9, 'workbench', 'Workshop Workbench', 'Tables', '', 'floor', 'flush', 0, 'atelier', 'Atelier isolé', -9.2, 0.04, -6.38, 0,
              180, 70, 88, '#888888', 'table', 0, '', '', '', 0, 0, 'Ordered', 'from Brico', 0, NULL, 'Builder Plan', 1)`);
  raw.close();

  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const sofa = items.find((i) => i.catalogItemId === 'sofa-corner');
    assert.match(sofa.name, /NORDEN/);
    assert.equal(sofa.widthCm, 248);
    assert.equal(sofa.depthCm, 170);
    // Lounge/TV corner (v16 after v15): faces the TV wall (+Z), east end 5 cm from the glass slider (inner face x 4.453).
    assert.ok(Math.abs(sofa.x + sofa.widthCm / 200 - 4.40) < 0.01, `sofa east end x ${sofa.x + sofa.widthCm / 200}`);
    assert.ok(Math.abs(sofa.rotationY) < 0.01, 'sofa faces the TV wall');
    const benches = items.filter((i) => i.catalogItemId === 'workbench');
    assert.equal(benches.length, 1, 'one workbench');
    assert.ok(benches[0].x < -10.5, 'workbench on the west wall');
    assert.equal(benches[0].status, 'Ordered', 'bench moved in place: status kept');
    assert.equal(benches[0].notes, 'from Brico', 'bench moved in place: notes kept');
    assert.equal(sofa.notes, 'Josy likes this one', 'user notes on the sofa kept');
    assert.equal(sofa.status, 'Approved', 'sofa status kept');
    assert.equal(items.filter((i) => i.catalogItemId === 'squat-rack').length, 1);
    assert.equal(items.filter((i) => i.catalogItemId === 'rubber-gym-mat').length, 1);
    assert.equal(items.filter((i) => i.catalogItemId === 'stove-floor-plate-corner').length, 1);
    for (const room of ['suite-parentale', 'chambre-1', 'chambre-2', 'piece-de-vie']) {
      assert.equal(items.filter((i) => i.roomId === room && i.catalogItemId === 'rug-large').length, 1, `${room}: one rug`);
    }
    assert.equal(items.filter((i) => i.catalogItemId === 'framed-art').length, 6, 'paintings: Chambre 1, Chambre 2, 2 in the hallway, 2 in the Bureau');
    assert.ok(items.filter((i) => i.catalogItemId === 'rug-large').every((r) => /^\/art\/(rug|boho)-/.test(r.imageUrl)), 'every rug has a pattern');
    assert.equal(items.length, fresh.length, 'Same item count as a fresh DB');
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    assert.equal((await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items.length, items.length, 'v15 runs once');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Boho rugs v1: first rug patterns become boho, hallway runner removed, own pictures kept', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-boho-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key = 'migration.boho_rugs_v1_applied'");
  raw.exec("UPDATE placed_items SET image_url = '/art/rug-stripe.jpg' WHERE catalog_item_id = 'rug-large'");
  raw.exec("UPDATE placed_items SET image_url = '/uploads/our-own-rug.jpg' WHERE home_id = 11 AND name = 'Rug (Coin télé)'");
  raw.exec(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y,
              price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version)
            VALUES (9, 'rug-large', 'Runner (Dégagement)', 'Decor', '', 'floor', 'flush', 0, 'degagement', 'Dégagement', -0.881, 0.04, 1.75, 1.5708,
              300, 80, 2, '#d8cbb8', 'rug', 1, '/art/rug-runner.jpg', '', '', 0, 0, 'Idea', '', 0, NULL, 'Builder Plan', 1)`);
  raw.close();
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const h9 = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const h11 = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(h9.filter((i) => i.name === 'Runner (Dégagement)').length, 0, 'runner removed');
    for (const r of [...h9, ...h11].filter((i) => i.catalogItemId === 'rug-large' && i.name !== 'Rug (Coin télé)')) {
      assert.match(r.imageUrl, /^\/art\/boho-[a-z-]+\.jpg$/, `${r.name} is boho`);
      assert.ok(fs.existsSync(path.join(ROOT, 'public', r.imageUrl)), `${r.imageUrl} exists`);
    }
    assert.equal(h11.find((i) => i.name === 'Rug (Coin télé)').imageUrl, '/uploads/our-own-rug.jpg', 'own picture kept');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('House 9: a mattress is added once on an IKEA IDANÄS bed in the Suite (slats at 37 cm)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-mattress-'));
  const dbPath = path.join(tmpDir, 'prod.db');
  let app = await buildApp({ dbPath, rootDir: ROOT });
  await app.close();
  const raw = new DatabaseSync(dbPath);
  raw.exec("DELETE FROM app_settings WHERE key = 'migration.house9_idanas_mattress_v1_applied'");
  raw.exec(`INSERT INTO placed_items (home_id, catalog_item_id, name, category, store, mount_type, ceiling_mount, drop_cm, room_id, room_name,
              x, y, z, rotation_y, width_cm, depth_cm, height_cm, color, shape, is_planar, image_url, product_url, model_url, model_rotation_y,
              price_eur, status, notes, is_locked, placed_by_id, placed_by_name, version)
            VALUES (9, NULL, 'IDANÄS Lit coffre matelassé - Gunnared gris foncé 160x200 cm', 'Bedroom', 'IKEA', 'floor', 'flush', 0, 'suite-parentale', 'Suite Parentale',
              2.908, 0.04, 5.519, -3.1416, 169, 228, 121, '#333333', 'bed', 0, '', '', '', 0, 0, 'Idea', '', 0, NULL, 'Menno', 1)`);
  raw.close();
  app = await buildApp({ dbPath, rootDir: ROOT });
  try {
    const items = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    const m = items.filter((i) => i.catalogItemId === 'mattress');
    assert.equal(m.length, 1, 'one mattress');
    assert.ok(Math.abs(m[0].y - 0.41) < 0.001, 'on the slats (0.04 + 0.37)');
    assert.ok(Math.abs(m[0].x - 2.908) < 0.01 && Math.abs(m[0].z - 5.539) < 0.01, 'centred, 2 cm towards the headboard');
    assert.equal(m[0].widthCm, 160);
    assert.equal(m[0].depthCm, 200);
    await app.close();
    app = await buildApp({ dbPath, rootDir: ROOT });
    const again = (await app.inject({ method: 'GET', url: '/api/items?homeId=9' })).json().items;
    assert.equal(again.filter((i) => i.catalogItemId === 'mattress').length, 1, 'once');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
