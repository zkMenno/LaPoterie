import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildFurnitureModel,
  disposeFurnitureMeshCaches,
  inspectFurnitureGroup,
  setFurnitureBevels,
} from '../../src/lib/furnitureMeshes.ts';

const CASES = [
  { catalogItemId: 'sofa-3seat', widthCm: 228, depthCm: 95, heightCm: 83, color: '#c9bfb2' },
  { catalogItemId: 'dining-table', widthCm: 180, depthCm: 90, heightCm: 75, color: '#9c7248' },
  { catalogItemId: 'kitchen-base', widthCm: 60, depthCm: 60, heightCm: 88, color: '#f3f1ec' },
  { catalogItemId: 'wardrobe', widthCm: 150, depthCm: 60, heightCm: 236, color: '#ffffff' },
];

function size(group) {
  group.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
}

test('Rounded furniture edges keep the outer size to the millimetre and add no NaN vertices', () => {
  for (const spec of CASES) {
    disposeFurnitureMeshCaches();
    setFurnitureBevels(false);
    const plain = buildFurnitureModel(spec);
    const a = size(plain.group);
    plain.dispose();

    setFurnitureBevels(true);
    const bevelled = buildFurnitureModel(spec);
    const b = size(bevelled.group);
    const info = inspectFurnitureGroup(bevelled.group);
    let bevMeshes = 0;
    bevelled.group.traverse((o) => {
      if (o.isMesh && o.geometry.type === 'ExtrudeGeometry') bevMeshes++;
    });
    assert.ok(bevMeshes > 0, `${spec.catalogItemId}: bevels on, but no bevelled geometry was built`);
    bevelled.dispose();

    for (const axis of ['x', 'y', 'z']) {
      assert.ok(Math.abs(a[axis] - b[axis]) <= 0.0015, `${spec.catalogItemId} ${axis}: ${a[axis]} vs ${b[axis]}`);
    }
    assert.equal(info.nonFiniteVertices, 0, `${spec.catalogItemId} has non-finite vertices`);
  }
  setFurnitureBevels(false);
  disposeFurnitureMeshCaches();
});
