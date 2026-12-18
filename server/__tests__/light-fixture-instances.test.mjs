import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildFixtureBuckets } from '../../src/lib/lightFixtureBuckets.ts';

// One fixture of every kind and variant (positions, radii and rotations are arbitrary).
const FIXTURES = [
  { id: 'h9-rec', kind: 'recessed', x: 1, y: 2.34, z: -2, color: '#ffcb82', radius: 0.2 },
  { id: 'h9-rec2', kind: 'recessed', x: -3, y: 2.5, z: 4, color: '#ffe0b0', emissiveScale: 0.8 },
  { id: 'h9-sof', kind: 'soffit', x: 6, y: 2.3, z: -4, color: '#ffbe6e' },
  { id: 'h9-sc-int', kind: 'wall_sconce', x: 2, y: 1.8, z: 1, color: '#ffd18e', facing: '+x' },
  { id: 'h11-sc-int', kind: 'wall_sconce', x: 2, y: 1.8, z: 1, color: '#ffd18e', facing: '-z' },
  { id: 'h9-sc-ext', kind: 'wall_sconce', x: -7, y: 2.05, z: 0, color: '#ffbf6e', facing: '-x', isExterior: true, emissiveScale: 1.6 },
  { id: 'h9-pend', kind: 'pendant', x: 0.5, y: 1.9, z: -1, color: '#ffcb82', ceilingY: 3.4, radius: 0.22 },
  { id: 'h11-pool', kind: 'pool_niche', x: 1.5, y: -0.4, z: 10.7, color: '#38cfe3' },
];

const ROT = { '+x': Math.PI / 2, '-x': -Math.PI / 2, '-z': Math.PI, '+z': 0 };

/** The per-fixture scene graph exactly as the old JSX built it: [mesh, glowMultiplier|null][]. */
function oldParts(f) {
  const es = f.emissiveScale ?? 1.25;
  const g = new THREE.Group();
  g.position.set(f.x, f.y, f.z);
  const parts = [];
  const mesh = (pos = [0, 0, 0], scale = [1, 1, 1], glow = null) => {
    const m = new THREE.Mesh();
    m.position.set(...pos);
    m.scale.set(...scale);
    g.add(m);
    parts.push([m, glow]);
  };
  if (f.kind === 'wall_sconce') {
    g.rotation.set(0, f.facing ? ROT[f.facing] : 0, 0);
    const halfH = f.isExterior ? 0.122 : 0.086;
    mesh();
    mesh([0, halfH, 0.004], undefined, es * 1.1);
    mesh([0, -halfH, 0.004], undefined, es * 1.2);
  } else if (f.kind === 'pendant') {
    const r = f.radius ?? 0.16;
    const cordLen = Math.max(0.12, (f.ceilingY ?? f.y + 0.4) - (f.y + r * 0.35));
    mesh([0, r * 0.32 + cordLen / 2, 0], [1, cordLen, 1]);
    mesh(undefined, [r, r * 1.15, r], 0.22);
    mesh([0, r * 0.36, 0], [r, r, r]);
    mesh([0, -r * 0.08, 0], [r, r, r], es);
  } else if (f.kind === 'soffit') {
    mesh();
    mesh([0, -0.004, 0], undefined, es * 1.15);
  } else if (f.kind === 'pool_niche') {
    mesh();
    mesh([0, 0, 0.005], undefined, es);
  } else {
    const s = (f.radius ?? 0.14) / 0.14;
    g.scale.set(s, 1, s);
    mesh();
    mesh([0, -0.004, 0], undefined, es);
  }
  g.updateMatrixWorld(true);
  return parts.map(([m, glow]) => ({ matrix: m.matrixWorld, glow, color: f.color }));
}

test('instanced fixtures keep every old part pose and glow', () => {
  const buckets = buildFixtureBuckets(FIXTURES);
  const instances = buckets.flatMap((b) =>
    b.matrices.map((m, i) => ({ m, glow: b.look.glowBy ? b.glows.slice(i * 3, i * 3 + 3) : null }))
  );
  const expected = FIXTURES.flatMap(oldParts);
  assert.equal(instances.length, expected.length, 'one instance per old mesh');

  const used = new Set();
  for (const e of expected) {
    const c = new THREE.Color(e.color);
    const idx = instances.findIndex((inst, i) => {
      if (used.has(i)) return false;
      if (!inst.m.elements.every((v, k) => Math.abs(v - e.matrix.elements[k]) < 1e-9)) return false;
      if ((inst.glow === null) !== (e.glow === null)) return false;
      if (e.glow === null) return true;
      return [c.r, c.g, c.b].every((ch, k) => Math.abs(ch * e.glow - inst.glow[k]) < 1e-6);
    });
    assert.notEqual(idx, -1, `no instance matches an old part of ${e.color}`);
    used.add(idx);
  }
});

test('a house worth of fixtures is a handful of draws', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ ...FIXTURES[i % FIXTURES.length], id: `${FIXTURES[i % FIXTURES.length].id}-${i}` }));
  const buckets = buildFixtureBuckets(many);
  // 14 geometries; sconce bodies split by look (exterior / House 9 black / brass).
  assert.ok(buckets.length <= 16, `${buckets.length} draws`);
  assert.equal(buckets.reduce((s, b) => s + b.matrices.length, 0), many.map(oldParts).flat().length);
});
