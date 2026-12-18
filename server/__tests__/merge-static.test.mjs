import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { collectBakeable } from '../../src/lib/mergeStaticCollect.ts';
import { mergeMeshesByMaterial } from '../../src/lib/mergeGroupByMaterial.ts';

const box = () => new THREE.BoxGeometry(0.5, 0.8, 0.5);
const mat = (o = {}) => new THREE.MeshStandardMaterial({ color: '#c9bfb2', roughness: 0.6, ...o });

/** A room: two items of 2 parts each (JSX gives every part its own, equal-looking material). */
function room() {
  const root = new THREE.Group();
  const items = [0, 1].map((i) => {
    const g = new THREE.Group();
    g.position.set(i * 2, 0, 0);
    g.add(new THREE.Mesh(box(), mat()), new THREE.Mesh(box(), mat({ color: '#333333' })));
    g.children[1].position.y = 1;
    root.add(g);
    return g;
  });
  root.updateMatrixWorld(true);
  return { root, items };
}

test('a room of furniture bakes to one draw per look', () => {
  const { root } = room();
  const { meshes } = collectBakeable(root, new Set(), null);
  assert.equal(meshes.length, 4);
  const { group } = mergeMeshesByMaterial(root, meshes, { keepAttributes: true, shareEqualMaterials: true });
  assert.equal(group.children.length, 2, '4 parts, 2 looks → 2 draws');
});

test('a selected or dragged item (userData.noMerge) stays live', () => {
  const { root, items } = room();
  items[1].userData.noMerge = true;
  const { meshes } = collectBakeable(root, new Set(), null);
  assert.equal(meshes.length, 2);
  assert.ok(meshes.every((m) => m.parent === items[0]));
});

test('selecting an item changes the signature (re-bake), moving the whole room does not', () => {
  const { root, items } = room();
  const parent = new THREE.Group();
  parent.add(root);
  parent.updateMatrixWorld(true);
  const before = collectBakeable(root, new Set(), null).signature;

  // A door leaf swinging (the parent moves): the bake moves with it, no re-bake.
  parent.rotation.y = 1.2;
  parent.position.set(3, 0, -2);
  parent.updateMatrixWorld(true);
  assert.equal(collectBakeable(root, new Set(), null).signature, before);

  // An item moved inside the room: re-bake.
  items[0].position.x += 0.1;
  root.updateMatrixWorld(true);
  assert.notEqual(collectBakeable(root, new Set(), null).signature, before);
});

test('hidden subtrees, glowing and (optionally) transparent parts are not baked; baked sources still count', () => {
  const { root, items } = room();
  const lamp = new THREE.Mesh(box(), mat({ emissive: '#ffcc88' }));
  const glass = new THREE.Mesh(box(), mat({ transparent: true, opacity: 0.3 }));
  items[0].add(lamp, glass);
  items[1].visible = false; // culled
  root.updateMatrixWorld(true);

  let { meshes } = collectBakeable(root, new Set(), null, { skipTransparent: true });
  assert.deepEqual(meshes, items[0].children.slice(0, 2));
  ({ meshes } = collectBakeable(root, new Set(), null));
  assert.equal(meshes.length, 3, 'glass is baked when transparency is allowed');

  // Parts the current bake hid (visible = false) are still eligible.
  items[1].visible = true;
  items[1].children.forEach((m) => (m.visible = false));
  ({ meshes } = collectBakeable(root, new Set(items[1].children), null, { skipTransparent: true }));
  assert.equal(meshes.length, 4);
});

test('a removed item (stand-in swapped for its loaded model) drops out of the bake', () => {
  const { root, items } = room();
  const before = collectBakeable(root, new Set(), null);
  root.remove(items[1]);
  const after = collectBakeable(root, new Set(before.meshes), null);
  assert.equal(after.meshes.length, 2);
  assert.notEqual(after.signature, before.signature);
});
