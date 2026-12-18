import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import { computeGardenGrowth, loadGardenCatalog } from '../../dist/server/routes/garden.js';

process.env.NODE_ENV = 'test';

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-garden-test-'));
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

test('Garden catalog schema: 20+ Charente elements with valid sizes, growth rates, seasonal behavior & costs', () => {
  const catalog = loadGardenCatalog(process.cwd());
  assert.ok(Array.isArray(catalog) && catalog.length >= 20, `Expected >=20 items, got ${catalog.length}`);

  const validCategories = new Set(['trees', 'hedges_beds', 'structures_lighting']);
  const validGrowthRates = new Set(['none', 'slow', 'medium', 'fast']);
  const validFoliage = new Set(['evergreen', 'deciduous', 'seasonal_crop', 'static']);
  const seenIds = new Set();

  for (const item of catalog) {
    assert.ok(typeof item.id === 'string' && item.id.length > 0);
    assert.ok(!seenIds.has(item.id), `Duplicate garden catalog id: ${item.id}`);
    seenIds.add(item.id);

    assert.ok(typeof item.name === 'string' && item.name.length > 0);
    assert.ok(typeof item.frenchName === 'string' && item.frenchName.length > 0);
    assert.ok(validCategories.has(item.category), `Invalid category for ${item.id}: ${item.category}`);
    assert.ok(validGrowthRates.has(item.growthRate), `Invalid growthRate for ${item.id}: ${item.growthRate}`);
    assert.ok(validFoliage.has(item.foliageBehavior), `Invalid foliageBehavior for ${item.id}`);
    assert.equal(typeof item.emissiveAtNight, 'boolean');
    assert.ok(typeof item.estimatedCostEur === 'number' && item.estimatedCostEur > 0);

    for (const key of ['heightM', 'radiusM', 'widthM', 'depthM']) {
      assert.ok(
        typeof item.plantingSize[key] === 'number' && item.plantingSize[key] > 0,
        `${item.id}.plantingSize.${key} must be > 0`
      );
      assert.ok(
        typeof item.mature10YrSize[key] === 'number' && item.mature10YrSize[key] >= item.plantingSize[key],
        `${item.id}.mature10YrSize.${key} must be >= plantingSize.${key}`
      );
    }
  }

  // Verify all key curated Charente items exist
  const requiredIds = [
    'olive-tree',
    'fig-tree',
    'walnut-tree',
    'cherry-tree',
    'apple-tree',
    'italian-cypress',
    'weeping-willow',
    'catalpa-shade-tree',
    'laurel-hedge',
    'lavender-border',
    'rosemary-bush',
    'cedar-potager-bed',
    'compost-bin',
    'bioclimatic-pergola',
    'timber-garden-shed',
    'stepping-stone-path',
    'solar-bollard-light',
    'bistro-string-lights',
    'fire-pit-zone',
    'rainwater-tank',
  ];
  for (const id of requiredIds) {
    assert.ok(seenIds.has(id), `Missing required garden element: ${id}`);
  }

  // Check specific requested dimensions & dusk-emissive flags
  const byId = new Map(catalog.map((c) => [c.id, c]));
  assert.equal(byId.get('cedar-potager-bed').plantingSize.widthM, 2.4);
  assert.equal(byId.get('cedar-potager-bed').plantingSize.depthM, 1.2);
  assert.equal(byId.get('timber-garden-shed').plantingSize.widthM, 3.0);
  assert.equal(byId.get('timber-garden-shed').plantingSize.depthM, 2.0);
  assert.equal(byId.get('solar-bollard-light').emissiveAtNight, true);
  assert.equal(byId.get('bistro-string-lights').emissiveAtNight, true);
});

test('Garden growth interpolation: exact 0yr/10yr bounds, monotonic curves, static stability & clamping', () => {
  const catalog = loadGardenCatalog(process.cwd());
  const byId = new Map(catalog.map((c) => [c.id, c]));

  for (const id of ['olive-tree', 'walnut-tree', 'catalpa-shade-tree', 'laurel-hedge']) {
    const entry = byId.get(id);
    const y0 = computeGardenGrowth(entry, 0, 0, 1);
    const y5 = computeGardenGrowth(entry, 5, 0, 1);
    const y10 = computeGardenGrowth(entry, 10, 0, 1);

    assert.equal(y0.progress, 0);
    assert.equal(y10.progress, 1);
    assert.ok(Math.abs(y0.heightM - entry.plantingSize.heightM) < 1e-9);
    assert.ok(Math.abs(y10.heightM - entry.mature10YrSize.heightM) < 1e-9);
    assert.ok(y5.heightM >= y0.heightM && y5.heightM <= y10.heightM);
    assert.ok(y5.radiusM >= y0.radiusM && y5.radiusM <= y10.radiusM);

    // Out-of-bounds simYears clamp cleanly to [0, 10]
    const under = computeGardenGrowth(entry, -10, 0, 1);
    const over = computeGardenGrowth(entry, 42, 0, 1);
    assert.equal(under.heightM, y0.heightM);
    assert.equal(over.heightM, y10.heightM);
  }

  // Static structure never grows across 0..10 yr
  const pergola = byId.get('bioclimatic-pergola');
  const p0 = computeGardenGrowth(pergola, 0, 0, 1);
  const p10 = computeGardenGrowth(pergola, 10, 0, 1);
  assert.equal(p0.progress, 0);
  assert.equal(p10.progress, 0);
  assert.equal(p0.heightM, p10.heightM);
  assert.equal(p0.widthM, p10.widthM);

  // Planted year offset shifts effective age cleanly
  const fig = byId.get('fig-tree');
  const established = computeGardenGrowth(fig, 0, -4, 1);
  assert.equal(established.effectiveYears, 4);
  assert.ok(established.heightM > fig.plantingSize.heightM);
});

test('Garden API: CRUD lifecycle, guest 401, cross-house 403 isolation, and input validation', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    // 1. Guest can GET /api/garden (200) and receives catalog + items
    const guestGet = await app.inject({ method: 'GET', url: '/api/garden' });
    assert.equal(guestGet.statusCode, 200);
    assert.ok(Array.isArray(guestGet.json().items));
    assert.ok(guestGet.json().catalog.length >= 20);

    // 2. Guest CANNOT create, update, or delete (401)
    const guestPost = await app.inject({
      method: 'POST',
      url: '/api/garden',
      payload: { homeId: 9, catalogId: 'olive-tree', x: 5, z: -4 },
    });
    assert.equal(guestPost.statusCode, 401);

    // 3. Log in Menno (House 9), Joscelyne (House 9), and Tim (House 11)
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const josCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin (super admin may edit any house)
    const joscelyneCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9');
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // 4. Menno creates a Catalpa shade tree for House 9 (201)
    const createH9 = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        catalogId: 'catalpa-shade-tree',
        label: 'Terrace Shade Catalpa',
        x: 6.5,
        z: -6.0,
        rotationY: 0.4,
        scale: 1.1,
        plantedYearOffset: 0,
        notes: 'Afternoon shade for wooden terrace',
      },
    });
    assert.equal(createH9.statusCode, 201);
    const h9Tree = createH9.json().item;
    assert.equal(h9Tree.homeId, 9);
    assert.equal(h9Tree.catalogId, 'catalpa-shade-tree');
    assert.equal(h9Tree.label, 'Terrace Shade Catalpa');
    assert.equal(h9Tree.x, 6.5);
    assert.equal(h9Tree.z, -6.0);

    // Unknown catalogId -> 400
    const badCatalog = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, catalogId: 'nonexistent-palm', x: 0, z: 0 },
    });
    assert.equal(badCatalog.statusCode, 400);

    // 5. Cross-house 403: Menno (House 9) CANNOT create in House 11
    const mennoInH11 = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: josCookie },
      payload: { homeId: 11, catalogId: 'olive-tree', x: -10, z: -30 },
    });
    assert.equal(mennoInH11.statusCode, 403);

    // Tim (House 11) CANNOT patch or delete Menno's House 9 tree (403)
    const timPatchH9 = await app.inject({
      method: 'PATCH',
      url: `/api/garden/${h9Tree.id}`,
      headers: { cookie: timCookie },
      payload: { x: 9.0 },
    });
    assert.equal(timPatchH9.statusCode, 403);

    const timDeleteH9 = await app.inject({
      method: 'DELETE',
      url: `/api/garden/${h9Tree.id}`,
      headers: { cookie: timCookie },
    });
    assert.equal(timDeleteH9.statusCode, 403);

    // Guest CANNOT patch or delete Menno's House 9 tree (401)
    const guestPatch = await app.inject({
      method: 'PATCH',
      url: `/api/garden/${h9Tree.id}`,
      payload: { x: 8.0 },
    });
    assert.equal(guestPatch.statusCode, 401);

    const guestDelete = await app.inject({
      method: 'DELETE',
      url: `/api/garden/${h9Tree.id}`,
    });
    assert.equal(guestDelete.statusCode, 401);

    // 6. Same-house partner (Joscelyne, House 9) CAN update the item (200)
    const joscelynePatch = await app.inject({
      method: 'PATCH',
      url: `/api/garden/${h9Tree.id}`,
      headers: { cookie: joscelyneCookie },
      payload: { x: 7.2, z: -5.5, rotationY: 1.2, scale: 1.25, plantedYearOffset: -1 },
    });
    assert.equal(joscelynePatch.statusCode, 200);
    assert.equal(joscelynePatch.json().item.x, 7.2);
    assert.equal(joscelynePatch.json().item.scale, 1.25);
    assert.equal(joscelynePatch.json().item.plantedYearOffset, -1);

    // 7. Tim (House 11) creates a solar bollard light near House 11 pool (201)
    const createH11 = await app.inject({
      method: 'POST',
      url: '/api/garden',
      headers: { cookie: timCookie },
      payload: { homeId: 11, catalogId: 'solar-bollard-light', x: -12, z: -28 },
    });
    assert.equal(createH11.statusCode, 201);

    // Filter GET /api/garden?homeId=9 vs homeId=11
    const onlyH9 = await app.inject({ method: 'GET', url: '/api/garden?homeId=9' });
    assert.equal(onlyH9.statusCode, 200);
    assert.equal(onlyH9.json().items.length, 1);
    assert.equal(onlyH9.json().items[0].homeId, 9);

    const onlyH11 = await app.inject({ method: 'GET', url: '/api/garden?homeId=11' });
    assert.equal(onlyH11.statusCode, 200);
    assert.equal(onlyH11.json().items.length, 1);
    assert.equal(onlyH11.json().items[0].homeId, 11);

    // 8. Menno deletes House 9 item (200), then 404 on second delete
    const delH9 = await app.inject({
      method: 'DELETE',
      url: `/api/garden/${h9Tree.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delH9.statusCode, 200);
    assert.equal(delH9.json().ok, true);

    const delAgain = await app.inject({
      method: 'DELETE',
      url: `/api/garden/${h9Tree.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delAgain.statusCode, 404);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
