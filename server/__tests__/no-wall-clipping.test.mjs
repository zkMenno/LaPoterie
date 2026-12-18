import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pushOutOfWalls, findFurnitureOverlaps, snapFloorPositionPro, footprintHalfExtents } from '../../src/lib/snapAndMeasure.ts';
import { buildHouseCollisionMap } from '../../src/lib/wallCollision.ts';

const house9 = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/site/house9.json'), 'utf8'));
const rects = buildHouseCollisionMap(house9).rects;
const cutsAWall = (x, z, item) => {
  const { hx, hz } = footprintHalfExtents(item);
  return rects.some((r) => Math.min(x + hx, r.maxX) - Math.max(x - hx, r.minX) > 0.001 && Math.min(z + hz, r.maxZ) - Math.max(z - hz, r.minZ) > 0.001);
};

test('a floor item dragged into a wall is pushed back out of it (any rotation)', () => {
  const sofa = { id: 1, widthCm: 200, depthCm: 90, rotationY: 0 };
  // Living / sleeping partition (z -0.843 .. -0.525): drop the sofa centre right on it.
  for (const rotationY of [0, Math.PI / 2, Math.PI / 4]) {
    const it = { ...sofa, rotationY };
    const out = pushOutOfWalls(house9, 2.5, -0.68, it);
    assert.ok(out.pushed, 'pushed');
    assert.ok(!cutsAWall(out.x, out.z, it), `clear of all walls at rot ${rotationY}`);
  }
  // Snapping path (drag/nudge) uses the same rule, magnets on or off.
  for (const magneticSnap of [true, false]) {
    const r = snapFloorPositionPro(house9, 4.3, -3.0, sofa, [], { magneticSnap, gridSnap: magneticSnap });
    assert.ok(!cutsAWall(r.x, r.z, sofa), 'not through the east wall');
  }
});

test('free floor positions are left alone; furniture overlaps are reported, not blocked', () => {
  const chair = { id: 2, widthCm: 50, depthCm: 50, rotationY: 0 };
  const free = pushOutOfWalls(house9, 2.0, -3.0, chair);
  assert.equal(free.pushed, false);
  assert.equal(free.x, 2.0);
  const table = { id: 3, name: 'Dining Table', mountType: 'floor', isPlanar: false, x: 2.0, y: 0.04, z: -3.0, widthCm: 200, depthCm: 80, rotationY: 0 };
  const rug = { id: 4, name: 'Rug', mountType: 'floor', isPlanar: true, x: 2.0, y: 0.04, z: -3.0, widthCm: 300, depthCm: 200, rotationY: 0 };
  const monitor = { id: 5, name: 'Monitor', mountType: 'floor', isPlanar: false, x: 2.0, y: 0.79, z: -3.0, widthCm: 60, depthCm: 20, rotationY: 0 };
  assert.deepEqual(findFurnitureOverlaps(2.0, -3.0, chair, [table, rug, monitor]), ['Dining Table']);
  const r = snapFloorPositionPro(house9, 2.0, -3.0, chair, [table], { magneticSnap: false, gridSnap: false });
  assert.deepEqual(r.overlaps, ['Dining Table']);
  assert.equal(r.pushedFromWall, false);
});

test('outdoor furniture can leave the covered terrace onto the open deck (no invisible wall at the room edge)', () => {
  const table = { widthCm: 200, depthCm: 95, rotationY: 0 };
  // House 9 covered terrace ends at x 8.2; the deck and garden continue beyond it.
  const r = snapFloorPositionPro(house9, 10.5, -3.0, table, [], { magneticSnap: false, gridSnap: false });
  assert.ok(Math.abs(r.x - 10.5) < 0.01, `table stays where it was dropped (got x ${r.x})`);
  const far = snapFloorPositionPro(house9, 40, -3.0, table, [], { magneticSnap: false, gridSnap: false });
  assert.ok(far.x <= 16.21, 'still clamped near the house, not off into nowhere');
});
