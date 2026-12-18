import test from 'node:test';
import assert from 'node:assert/strict';
import { needsPrivateData } from './_private-data.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {
  sampleRawTerrainY,
  sampleTerrainHeight,
  sampleEmbankmentWall,
} from '../../dist/server/lib/terrainHeight.js';

const root = process.cwd();
const terrainRaw = JSON.parse(fs.readFileSync(path.join(root, 'data/site/terrain.json'), 'utf8'));
const ctx = JSON.parse(fs.readFileSync(path.join(root, 'data/site/site_context.json'), 'utf8'));
const terrain = { ...terrainRaw, embankments: ctx.embankments };
const bank = ctx.embankments.find((e) => e.id === 'bank-h9-roadside');

/** Ground step across the bank at arc length s: top of face minus foot, using the final sampler. */
function stepAt(s) {
  const wall = sampleEmbankmentWall(terrain, bank, 0.5);
  const w = wall.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
  const footFinal = sampleTerrainHeight(terrain, w.foot[0], w.foot[2]);
  return w.top[1] - footFinal;
}

const CORNER = [46.72, -43.43];
/** Arc length of the wall sample nearest to the plot 9A road corner. */
function cornerS() {
  const wall = sampleEmbankmentWall(terrain, bank, 0.5);
  const d = (w) => Math.hypot(w.foot[0] - CORNER[0], w.foot[2] - CORNER[1]);
  return wall.reduce((a, b) => (d(b) < d(a) ? b : a)).s;
}

test('roadside bank exists with per-point heights peaking at the plot 9A corner', () => {
  assert.ok(bank, 'bank-h9-roadside missing');
  const ph = bank.pointHeightsM;
  assert.equal(ph.length, bank.points.length);
  const i = bank.points.findIndex(([x, z]) => x === CORNER[0] && z === CORNER[1]);
  assert.ok(i > 0, 'corner must be an inner point');
  assert.equal(ph[i], 3.25);
  assert.equal(ph.at(-1), 0);
  assert.equal(Math.max(...ph), 3.25);
});

test('bank is ~3.25 m at the corner, ~0 at both driveway ends, no notch at the corner', () => {
  const total = sampleEmbankmentWall(terrain, bank, 0.5).at(-1).s;
  const sc = cornerS();
  const atCorner = stepAt(sc);
  assert.ok(atCorner > 3.0 && atCorner < 3.4, `corner step ${atCorner.toFixed(2)} m, want ~3.25`);
  for (const ds of [-2, -1, 1, 2]) {
    const st = stepAt(sc + ds);
    assert.ok(st > 2.9, `step ${st.toFixed(2)} m at corner ${ds > 0 ? '+' : ''}${ds} m: notch`);
  }
  // House 9 / 11 side: tapers to ~0 at the plot 9B driveway end.
  const atEnd = stepAt(total);
  assert.ok(atEnd < 0.35, `plot 9B end step ${atEnd.toFixed(2)} m, want ~0`);
  const mid = stepAt((sc + total) / 2);
  assert.ok(mid > atEnd && mid < atCorner, `mid step ${mid.toFixed(2)} m out of range`);
  // Neighbours' side: still a real bank along their frontage, ~0 at their driveway.
  const front = stepAt(sc / 2);
  assert.ok(front > 2 && front < atCorner, `neighbours' frontage step ${front.toFixed(2)} m, want 2–3.25`);
  const atDriveway = stepAt(0);
  assert.ok(atDriveway < 0.35, `neighbours' driveway step ${atDriveway.toFixed(2)} m, want ~0`);
});

test('road surface and road-side ground are not moved by the bank', needsPrivateData, () => {
  // Every road that comes within 15 m of a bank (the roadside road and the roads at the corner junction).
  const near = (r) => ctx.embankments.some((b) => b.points.some(([bx, bz]) => r.points.some(([x, z]) => Math.hypot(x - bx, z - bz) < 15)));
  const roads = ctx.roads.filter(near);
  assert.ok(roads.length >= 3, `only ${roads.length} roads near the bank`);
  for (const road of roads) {
    for (const [x, z] of road.points) {
      assert.equal(sampleTerrainHeight(terrain, x, z), sampleRawTerrainY(terrain, x, z), `road ${road.id} point ${x},${z} moved`);
    }
  }
});

test('houses, mobile home and far garden keep their raw ground height', () => {
  const probes = [
    [-4.0, -2.0], // House 9
    [-15.8, -38.5], // House 11
    [ctx.mobileHome.x, ctx.mobileHome.z],
  ];
  for (const [x, z] of probes) {
    assert.ok(
      Math.abs(sampleTerrainHeight(terrain, x, z) - sampleRawTerrainY(terrain, x, z)) < 1e-9,
      `ground at ${x},${z} changed`
    );
  }
});

test('nothing is lifted past the neighbours\' driveway or on the far side of the road', () => {
  const probes = [
    [88, -20], // their driveway mouth and beyond
    [86, -18],
    [90, -24],
    [55, -45], // across the road from their frontage
    [70, -36],
  ];
  for (const [x, z] of probes) {
    assert.ok(Math.abs(sampleTerrainHeight(terrain, x, z) - sampleRawTerrainY(terrain, x, z)) < 1e-9, `lifted at ${x},${z}`);
  }
});

test('SE boundary hedge stands on the high ground, not in a trough beside the bank', () => {
  const hedge = ctx.hedges.find((h) => h.id === 'hedge-p9a-se');
  assert.ok(hedge.heightM >= 2 && hedge.heightM <= 2.5, `hedge ${hedge.heightM} m, want 2–2.5 m`);
  const [a, b] = [hedge.points.at(-2), hedge.points.at(-1)];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [ux, uz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  for (let t = 0; t <= len; t += 1) {
    const x = a[0] + ux * t;
    const z = a[1] + uz * t;
    const base = sampleTerrainHeight(terrain, x, z);
    for (const side of [-2, 2]) {
      const g = sampleTerrainHeight(terrain, x + uz * side, z - ux * side);
      assert.ok(g - base < 0.8, `hedge base ${(g - base).toFixed(2)} m below ground ${side} m beside it at ${x.toFixed(1)},${z.toFixed(1)}`);
    }
  }
});

test('mesh vertices near the face snap onto its foot or top line', async () => {
  const { snapGroundVertex } = await import('../../dist/server/lib/terrainHeight.js');
  const wall = sampleEmbankmentWall(terrain, bank, 1).filter((w) => w.heightM > 1);
  for (const w of wall.slice(0, 20)) {
    const [fx, , fz] = w.foot;
    const [tx, , tz] = w.top;
    const nx = (tx - fx) / bank.faceWidthM;
    const nz = (tz - fz) / bank.faceWidthM;
    for (const o of [-1.5, -0.3, 0.2, 0.5, 0.9, 1.6, 2.5]) {
      const [sx, sz] = snapGroundVertex(terrain, fx + nx * o, fz + nz * o);
      const dFoot = Math.hypot(sx - fx, sz - fz);
      const dTop = Math.hypot(sx - tx, sz - tz);
      assert.ok(Math.min(dFoot, dTop) < 0.3, `vertex at offset ${o} not snapped (foot ${dFoot.toFixed(2)}, top ${dTop.toFixed(2)})`);
    }
  }
});

test('no embankments → sampler equals raw IGN terrain', () => {
  const plain = { ...terrainRaw, embankments: [] };
  for (const [x, z] of [[0, 0], [30, -60], [-120, 80]]) {
    assert.equal(sampleTerrainHeight(plain, x, z), sampleRawTerrainY(plain, x, z));
  }
});

test('/api/site terrain payload carries the embankments', async () => {
  const { buildApp } = await import('../../dist/server/index.js');
  const os = await import('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-bank-test-'));
  process.env.NODE_ENV = 'test';
  const app = await buildApp({ dbPath: path.join(tmp, 'test.db'), rootDir: root });
  try {
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { identifier: 'menno', password: 'lapoterie-dev-9' },
    });
    const cookie = login.headers['set-cookie'];
    const res = await app.inject({ method: 'GET', url: '/api/site', headers: { cookie } });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(Array.isArray(body.terrain.embankments));
    assert.equal(body.terrain.embankments[0].id, 'bank-h9-roadside');
  } finally {
    await app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ground meshes leave out bank-face triangles so the photo cannot smear up the wall', async () => {
  const { snapGroundVertexWithLine, isEmbankmentFaceTriangle, SNAP_FOOT, SNAP_TOP, SNAP_NONE } = await import(
    '../../dist/server/lib/terrainHeight.js'
  );
  const wall = sampleEmbankmentWall(terrain, bank, 1).filter((w) => w.heightM > 1);
  for (const w of wall.slice(0, 30)) {
    const [fx, , fz] = w.foot;
    const [tx, , tz] = w.top;
    const nx = (tx - fx) / bank.faceWidthM;
    const nz = (tz - fz) / bank.faceWidthM;
    const low = snapGroundVertexWithLine(terrain, fx - nx * 0.8, fz - nz * 0.8)[2];
    const high = snapGroundVertexWithLine(terrain, fx + nx * 1.6, fz + nz * 1.6)[2];
    assert.equal(low, SNAP_FOOT);
    assert.equal(high, SNAP_TOP);
    assert.equal(isEmbankmentFaceTriangle(low, low, high), true);
  }
  // Triangles on one side of the face are kept.
  assert.equal(isEmbankmentFaceTriangle(SNAP_FOOT, SNAP_FOOT, SNAP_NONE), false);
  assert.equal(isEmbankmentFaceTriangle(SNAP_TOP, SNAP_NONE, SNAP_TOP), false);
});
