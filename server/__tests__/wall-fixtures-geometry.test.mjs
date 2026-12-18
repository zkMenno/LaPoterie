import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Client helpers use extensionless imports and React: bundle them inside node_modules so 'react' resolves.
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = await build({
  stdin: {
    contents: "export * from './src/lib/wallFixtures';",
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  packages: 'external',
  logLevel: 'silent',
});
const dir = mkdtempSync(join(root, 'node_modules', '.wf-test-'));
const file = join(dir, 'bundle.mjs');
writeFileSync(file, out.outputFiles[0].text);
const wf = await import(pathToFileURL(file).href);
rmSync(dir, { recursive: true, force: true });

const double = [
  { type: 'socket', x: -4.449, y: 0.3, z: 1.0, facing: '+x' },
  { type: 'socket', x: -4.449, y: 0.3, z: 1.086, facing: '+x' },
];

test('relocateGroup keeps gang spacing and follows a wall round a corner', () => {
  // Same wall, 50 cm further along
  const a = wf.relocateGroup(double, 0, { x: -4.449, z: 1.5, facing: '+x' });
  assert.deepEqual(a.map((p) => p.z), [1.5, 1.586]);
  assert.ok(a.every((p) => p.x === -4.449 && p.facing === '+x'));
  // Round the corner onto a z-facing wall: the row now runs along X, same spacing, height kept
  const b = wf.relocateGroup(double, 0, { x: -3.0, z: -6.675, facing: '+z' });
  assert.deepEqual(b.map((p) => [p.x, p.z, p.facing]), [[-3, -6.675, '+z'], [-2.914, -6.675, '+z']]);
  assert.ok(b.every((p) => p.y === 0.3));
  // Height delta, clamped to 5..260 cm
  assert.equal(wf.relocateGroup(double, 0, { x: -4.449, z: 1, facing: '+x' }, 0.1)[0].y, 0.4);
  assert.equal(wf.relocateGroup(double, 0, { x: -4.449, z: 1, facing: '+x' }, -5)[0].y, 0.05);
});

test('slideGroup moves along the wall only', () => {
  const s = wf.slideGroup(double, -0.05);
  assert.deepEqual(s.map((p) => [p.x, p.z]), [[-4.449, 0.95], [-4.449, 1.036]]);
});

test('facingFromNormal: walls only', () => {
  assert.equal(wf.facingFromNormal(1, 0, 0.1), '+x');
  assert.equal(wf.facingFromNormal(0.1, 0, -1), '-z');
  assert.equal(wf.facingFromNormal(0, 1, 0), null);
});

test('planChanges counts moved, removed and added plates', () => {
  const plan = [
    { planKey: 'p0:0', group: 'p0', gang: 0, type: 'socket', x: 0, y: 0.3, z: 0, facing: '+x' },
    { planKey: 'p1:0', group: 'p1', gang: 0, type: 'tap', x: 1, y: 0.5, z: 0, facing: '+x' },
    { planKey: 'p2:0', group: 'p2', gang: 0, type: 'socket', x: 2, y: 0.3, z: 0, facing: '+x' },
  ];
  const f = (planKey, x, y = 0.3) => ({ id: 1, homeId: 9, groupId: 'g', gangIdx: 0, type: 'socket', x, y, z: 0, facing: '+x', planKey });
  const c = wf.planChanges([f('p0:0', 0), f('p1:0', 1, 0.6), f('', 5)], plan);
  assert.deepEqual(c, { moved: 1, removed: 1, added: 1 });
});

test('roomForPlate finds the room behind a thick outer wall', () => {
  const house = { placement: { x: 0, z: 0, rotationDeg: 0 }, rooms: [{ id: 'ch', name: 'Chambre', areaM2: 10, bounds: [-4.45, 0, 0, 4] }] };
  const r = wf.roomForPlate(house, { x: -4.895, z: 2, facing: '-x' });
  assert.equal(r.room?.id, 'ch');
  assert.equal(r.indoor, false);
  const inside = wf.roomForPlate(house, { x: -4.449, z: 2, facing: '+x' });
  assert.equal(inside.indoor, true);
});
