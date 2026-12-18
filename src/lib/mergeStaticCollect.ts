/**
 * What `<MergeStatic>` bakes, and the signature that tells it to bake again.
 * Pure three.js (no React), tested in server/__tests__/merge-static.test.mjs.
 */
import { Matrix4 } from 'three';
import type * as THREE from 'three';
import { isMergeableMesh, materialKey } from './mergeGroupByMaterial.ts';


/** Glowing parts (windows, lamp lenses) change with dusk: keep them out, so the bake stays put. */
export function glows(m: THREE.Mesh): boolean {
  const mat = m.material as THREE.Material & { emissive?: THREE.Color };
  return Boolean(mat.emissive && mat.emissive.getHex() !== 0);
}

const _rel = new Matrix4();
const _inv = new Matrix4();

/**
 * Changes when the mesh moves, turns or scales relative to the merge root. Relative, so a bake
 * inside a moving parent (a door leaf swinging open) stays valid: the baked mesh moves with it.
 */
export function poseHash(o: THREE.Object3D, root: THREE.Object3D): string {
  let h = 0;
  const e = _rel.multiplyMatrices(_inv.copy(root.matrixWorld).invert(), o.matrixWorld).elements;
  for (let i = 0; i < 16; i++) h += e[i] * (i + 1);
  return h.toFixed(4);
}

/** Visible, and no ancestor below the root opts out with `userData.noMerge` (a selected or dragged item). */
export function eligibleInRoot(obj: THREE.Object3D, root: THREE.Object3D, sources: ReadonlySet<THREE.Object3D>): boolean {
  for (let o: THREE.Object3D | null = obj; o && o !== root; o = o.parent) {
    if (!o.visible && !sources.has(o)) return false;
    if (o.userData.noMerge) return false;
  }
  return true;
}

/**
 * The meshes under `root` to bake now, and a signature of their geometry, material settings and
 * pose relative to `root`. `sources` = meshes hidden by the current bake (still eligible).
 * `skip` = the current baked group (never baked into itself).
 */
export function collectBakeable(
  root: THREE.Object3D,
  sources: ReadonlySet<THREE.Object3D>,
  skip: THREE.Object3D | null,
  opts: { skipTransparent?: boolean } = {}
): { meshes: THREE.Mesh[]; signature: string } {
  const meshes: THREE.Mesh[] = [];
  const parts: string[] = [];
  root.traverse((o) => {
    if (o === skip || (skip && o.parent === skip)) return;
    if (!isMergeableMesh(o) || glows(o) || !eligibleInRoot(o, root, sources)) return;
    if (opts.skipTransparent && (o.material as THREE.Material).transparent) return;
    meshes.push(o);
    parts.push(`${o.geometry.uuid}:${materialKey(o.material as THREE.Material)}:${poseHash(o, root)}`);
  });
  return { meshes, signature: parts.join('|') };
}
