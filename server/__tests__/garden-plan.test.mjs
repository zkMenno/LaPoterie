import test from 'node:test';
import assert from 'node:assert/strict';
import { needsPrivateData } from './_private-data.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {
  sampleRawTerrainY,
  sampleTerrainHeight,
  earthworkDelta,
} from '../../dist/server/lib/terrainHeight.js';

const root = process.cwd();
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'data/site', f), 'utf8'));
const terrainRaw = read('terrain.json');
const ctx = read('site_context.json');
const cfg = read('site_config.json');
const plan = ctx.gardenPlan;
const terrain = { ...terrainRaw, embankments: ctx.embankments, earthworks: plan.earthworks };

function inPoly(poly, x, z) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

test('GardenLayer plan is imported with sizes for every plant', () => {
  assert.ok(plan, 'site_context.json gardenPlan missing');
  assert.equal(plan.plants.length, 83);
  const sectors = new Set(plan.plants.map((p) => p.sector));
  assert.ok(sectors.has('Street hedge') && sectors.has('Hugelswale orchard'));
  for (const p of plan.plants) {
    assert.ok(p.heightM >= 1 && p.heightM <= 12, `${p.label} height ${p.heightM}`);
    assert.ok(p.radiusM > 0 && p.radiusM <= 5, `${p.label} radius ${p.radiusM}`);
    assert.ok(['tree', 'shrub'].includes(p.form));
    assert.match(p.color, /^#[0-9a-f]{6}$/);
  }
});

test('existing plums and Hazel-1 sit on their crowns in the 2026-07 drone photo', () => {
  // PHOTO_PINS moved with the rectified photo (scripts/apply-drone-rectify-shift.py, 2026-12-16).
  const pins = {
    'Plum-1': [8.04, -58.77], 'Plum-2': [7.93, -55.41], 'Plum-3': [7.46, -50.81], 'Plum-4': [13.61, -56.18],
    'Plum-5': [13.85, -51.46], 'Plum-6': [13.22, -45.23], 'Plum-7': [16.43, -49.1], 'Hazel-1': [19.37, -62.49],
  };
  for (const [label, [x, z]] of Object.entries(pins)) {
    const p = plan.plants.find((q) => q.label === label);
    assert.ok(p, `${label} missing`);
    assert.ok(Math.hypot(p.x - x, p.z - z) < 0.05, `${label} at ${p.x},${p.z}`);
    assert.equal(p.measured, 'drone photo 2026-07');
    assert.ok(p.heightM >= 1.5 && p.heightM <= 4, `${label} height ${p.heightM}`);
  }
});

test('border trees from the drone photo are in the scene', () => {
  for (const id of ['t-h9-border-hazel1', 't-h9-border-apple', 't-h9-border-pear', 't-h9-border-hazel-clump']) {
    assert.ok(ctx.trees.find((t) => t.id === id), `${id} missing`);
  }
});

test('every plant sits on the House 9 parcels after registration', () => {
  const parcels = cfg.parcels.filter((p) => p.houseId === 9).map((p) => p.points);
  for (const p of plan.plants) {
    assert.ok(parcels.some((poly) => inPoly(poly, p.x, p.z)), `${p.label} at ${p.x},${p.z} is off the parcels`);
  }
});

test('plants already in the scene are not imported twice', () => {
  for (const p of plan.plants) {
    for (const t of ctx.trees) {
      assert.ok(Math.hypot(t.x - p.x, t.z - p.z) >= 2.5, `${p.label} duplicates tree ${t.id}`);
    }
  }
});

test('hugelswales: 3 beds traced on the drone photo, mound downhill, nothing outside them', needsPrivateData, () => {
  assert.equal(plan.earthworks.length, 3);
  for (const e of plan.earthworks) {
    const [ax, az] = e.points[0];
    const [bx, bz] = e.points[e.points.length - 1];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const L = Math.hypot(bx - ax, bz - az);
    const nx = -(bz - az) / L, nz = (bx - ax) / L;
    let max = 0, min = 0, oMax = 0, oMin = 0;
    for (let o = -3; o <= 3; o += 0.05) {
      const d = earthworkDelta(e, mx + nx * o, mz + nz * o);
      if (d > max) { max = d; oMax = o; }
      if (d < min) { min = d; oMin = o; }
    }
    assert.ok(max > 0.45 && max <= e.bermHeightM + 1e-9, `${e.id} mound ${max.toFixed(2)} m`);
    assert.ok(min < -0.2 && min >= -e.swaleDepthM - 1e-9, `${e.id} swale ${min.toFixed(2)} m`);
    const hMound = sampleRawTerrainY(terrainRaw, mx + nx * oMax, mz + nz * oMax);
    const hSwale = sampleRawTerrainY(terrainRaw, mx + nx * oMin, mz + nz * oMin);
    assert.ok(hMound < hSwale, `${e.id}: mound must be downhill`);
    for (const [x, z] of [[-4, -2], [ctx.mobileHome.x, ctx.mobileHome.z], [41.95, -49.48], [24, -64.46]]) {
      assert.equal(earthworkDelta(e, x, z), 0, `${e.id} reaches ${x},${z}`);
    }
  }
});

test('/api/site terrain payload carries the hugelswale', async () => {
  const { buildApp } = await import('../../dist/server/index.js');
  const os = await import('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-garden-plan-'));
  process.env.NODE_ENV = 'test';
  const app = await buildApp({ dbPath: path.join(tmp, 'test.db'), rootDir: root });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/site' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.terrain.earthworks[0].id, 'hugelswale-orchard-1');
    assert.equal(body.siteContext.gardenPlan.plants.length, 83);
  } finally {
    await app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
