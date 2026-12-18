import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { needsPrivateData } from './_private-data.mjs';

const root = process.cwd();
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'data/site', f), 'utf8'));
const ctx = read('site_context.json');
const cfg = read('site_config.json');

function inPoly(poly, x, z) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

test('field-edge oaks west of House 11 are in the hamlet trees', needsPrivateData, () => {
  const oaks = ctx.hamletTrees.filter((t) => t.id.startsWith('t-field-oak-'));
  assert.equal(oaks.length, 4);
  for (const t of oaks) assert.ok(t.x < -165 && t.x > -200 && t.z > -30 && t.z < 0, `${t.id} at ${t.x},${t.z}`);
});

test('neighbour trees from the photo stay off our plots and away from existing trees', needsPrivateData, () => {
  const ours = cfg.parcels.map((p) => p.points);
  const detected = ctx.hamletTrees.filter((t) => t.id.startsWith('ht-'));
  assert.ok(detected.length >= 40, `only ${detected.length} neighbour trees`);
  for (const t of detected) {
    assert.ok(!ours.some((poly) => inPoly(poly, t.x, t.z)), `${t.id} is on our plots`);
    const [hMin, hMax] = t.type === 'shrub' ? [1.5, 3] : [3, 14];
    assert.ok(t.heightM >= hMin && t.heightM <= hMax && t.radiusM >= 0.9 && t.radiusM <= 7.5, `${t.id} size`);
    for (const s of ctx.trees) {
      assert.ok(Math.hypot(s.x - t.x, s.z - t.z) >= s.radiusM, `${t.id} sits inside ${s.id}`);
    }
  }
});

test('the mobile mast replaces woodland trees at its compound', needsPrivateData, () => {
  const m = ctx.radioMasts[0];
  assert.ok(m && m.heightM === 24);
  // The access track and pad are roads, so the woodland scatter keeps clear of the compound.
  const pad = ctx.roads.find((r) => r.id === 'track-mast-pad');
  const [a, b] = pad.points;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((m.x - a[0]) * dx + (m.z - a[1]) * dz) / (dx * dx + dz * dz)));
  const d = Math.hypot(m.x - a[0] - t * dx, m.z - a[1] - t * dz);
  assert.ok(d < pad.widthM * 0.65 + 2.2, 'mast must be inside the cleared pad');
});
