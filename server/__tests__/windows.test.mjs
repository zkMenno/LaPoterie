import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { cycleLeaf, getLeafStep, leafPose, leafSteps } from '../../src/lib/windowLeaves.ts';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function leavesOf(houseId) {
  const doc = await new NodeIO().read(path.join(rootDir, `protected-assets/models/house${houseId}.glb`));
  return doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getExtras()?.windowLeaf)
    .map((n) => ({ node: n, m: n.getExtras().windowLeaf }));
}

test('Openable windows: every leaf from the plan is its own node in the GLB', async () => {
  const h9 = await leavesOf(9);
  const h11 = await leavesOf(11);
  // House 9: sink window 1 sliding leaf (+1 fixed, baked), Chambre 1 + 2 two leaves each, SDE 1 leaf.
  assert.equal(h9.length, 6);
  assert.equal(h11.length, 15);
  for (const { node, m } of [...h9, ...h11]) {
    assert.equal(node.listChildren().length, 1, `${m.id} has its turn node`);
    assert.ok(node.listChildren()[0].listChildren().length >= 1, `${m.id} has meshes`);
    assert.ok(m.turn || m.slide !== 0, `${m.id} can open`);
  }
});

test('Openable windows: leaves in both houses open inward and the sink leaf slides over the fixed pane', async () => {
  const h9 = await leavesOf(9);
  const both = [...h9, ...(await leavesOf(11))];
  const inwardOf = (wall) => ({ west: 1, north: 1, east: -1, south: -1 })[wall];
  for (const { node, m } of both) {
    const wall = m.id.split('_')[0];
    const inward = inwardOf(wall);
    if (m.turn) {
      // Rotate the leaf's far edge by the open angle and check it ends up inside the house.
      const hingeSide = node.listChildren()[0].getTranslation(); // relative to the tilt pivot
      const bodyAlong = -Math.sign(m.wallAxis === 'x' ? hingeSide[0] : hingeSide[2]); // body points away from hinge
      const a = m.turnSign * m.turnAngle;
      const normalAfter = m.wallAxis === 'x' ? -bodyAlong * Math.sin(a) : bodyAlong * Math.sin(a);
      assert.equal(Math.sign(normalAfter), inward, `${m.id} swings inward`);
    }
    if (m.tilt) {
      const a = m.tiltSign * m.tiltAngle;
      const topNormal = m.wallAxis === 'x' ? Math.sin(a) : -Math.sin(a);
      assert.equal(Math.sign(topNormal), inward, `${m.id} tilts inward`);
    }
  }
  const sink = h9.find(({ m }) => m.label.includes('sink')).m;
  assert.ok(sink.slide > 0.75 && sink.slide < 0.9, `sink leaf slides ${sink.slide} m toward +x`);
  assert.deepEqual(leafSteps(sink), ['closed', 'tilt', 'open']);
});

test('Openable windows: click cycle closed → tilt → open → closed', () => {
  const m = { id: 't', label: 'x', tilt: true, turn: true, slide: 0, wallAxis: 'z', tiltSign: -1, tiltAngle: 0.12, turnSign: 1, turnAngle: 1.5, estimated: false };
  assert.equal(getLeafStep('k'), 'closed');
  assert.equal(cycleLeaf('k', m), 'tilt');
  assert.equal(leafPose(m, 'tilt').tilt, -0.12);
  assert.equal(cycleLeaf('k', m), 'open');
  assert.equal(leafPose(m, 'open').turn, 1.5);
  assert.equal(cycleLeaf('k', m), 'closed');
  const turnOnly = { ...m, tilt: false };
  assert.equal(cycleLeaf('k2', turnOnly), 'open');
  assert.equal(cycleLeaf('k2', turnOnly), 'closed');
});
