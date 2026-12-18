import * as THREE from 'three';

/** Deterministic string hash -> seeded Mulberry32 PRNG. */
export function seededRandom(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds an organic perturbed foliage puff geometry (shared across InstancedMesh)
 * with baked vertical & radial self-occlusion vertex colors so upper sunlit crown
 * lobes separate crisply from deep shaded canopy undersides with zero extra draw calls.
 */
export function createOrganicPuffGeometry(detail = 1, seed = 'puff'): THREE.BufferGeometry {
  const geom = new THREE.IcosahedronGeometry(1, detail);
  const pos = geom.attributes.position;
  const rand = seededRandom(seed);
  // Group coincident vertices by quantized position so perturbation stays watertight
  const scaleMap = new Map<string, number>();
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const key = `${Math.round(vx * 100)},${Math.round(vy * 100)},${Math.round(vz * 100)}`;
    let s = scaleMap.get(key);
    if (s === undefined) {
      // Slightly wider & flatter crown puff with organic botanical bumps
      s = 0.84 + rand() * 0.30;
      scaleMap.set(key, s);
    }
    const nx = vx * s;
    const ny = vy * s * 0.86;
    const nz = vz * s;
    pos.setXYZ(i, nx, ny, nz);

    // Baked vertical + crevice ambient occlusion (cool deep underside -> sunlit crown top)
    const upFrac = Math.max(0, Math.min(1, (vy + 1) * 0.5)); // 0 bottom .. 1 top
    const lobeFrac = Math.max(0, Math.min(1, (s - 0.84) / 0.30)); // 0 crevice .. 1 outer lobe
    const ao = 0.62 + upFrac * 0.34 + lobeFrac * 0.10;
    // Slight warm sunlit lift on top, cooler shadow in underside crevices
    colors[i * 3] = Math.min(1.06, ao * (0.97 + upFrac * 0.06));
    colors[i * 3 + 1] = Math.min(1.06, ao * (0.99 + upFrac * 0.04));
    colors[i * 3 + 2] = Math.min(1.02, ao * (1.02 - upFrac * 0.05));
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}
