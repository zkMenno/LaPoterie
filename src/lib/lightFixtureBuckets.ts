/**
 * Light fixtures as instance buckets: one bucket per part type and material look.
 * Drawn by `LightFixtureInstances.tsx` as one InstancedMesh per bucket.
 * Pure (no React), so the poses are unit-tested against the old per-fixture scene graph.
 */
import * as THREE from 'three';

export type FixtureKind = 'recessed' | 'soffit' | 'wall_sconce' | 'pendant' | 'pool_niche';

export interface FixtureLike {
  id: string;
  kind: FixtureKind;
  x: number;
  y: number;
  z: number;
  color: string;
  ceilingY?: number;
  radius?: number;
  emissiveScale?: number;
  facing?: '+x' | '-x' | '+z' | '-z';
  isExterior?: boolean;
}

export type FixtureGeomKey =
  | 'recessedTrim'
  | 'recessedLens'
  | 'soffitTrim'
  | 'soffitLens'
  | 'sconceBodyExt'
  | 'sconceLensExt'
  | 'sconceBodyInt'
  | 'sconceLensInt'
  | 'pendantShade'
  | 'pendantCap'
  | 'pendantBulb'
  | 'cordUnit'
  | 'poolNicheRim'
  | 'poolNicheLens';

/** A material look. Glowing looks take their glow from the instance and the dusk factor. */
export interface FixtureLook {
  key: string;
  color: string;
  /** Diffuse colour while the lights are on (lenses turn whiter). */
  litColor?: string;
  roughness: number;
  metalness: number;
  doubleSide?: boolean;
  /** 'light' = lightFactor, 'pool' = poolGlowFactor; absent = no glow. */
  glowBy?: 'light' | 'pool';
}

export interface FixtureBucket {
  geom: FixtureGeomKey;
  look: FixtureLook;
  matrices: THREE.Matrix4[];
  /** Linear RGB × brightness multiplier, one per instance (glowing looks only). */
  glows: number[];
}

const LOOK = {
  recessedTrim: { key: 'recessedTrim', color: '#e5dfd4', roughness: 0.55, metalness: 0.1 },
  recessedLens: { key: 'recessedLens', color: '#e6e2d8', litColor: '#fff6e3', roughness: 0.25, metalness: 0, glowBy: 'light' },
  soffitTrim: { key: 'soffitTrim', color: '#2e3237', roughness: 0.6, metalness: 0.3 },
  soffitLens: { key: 'soffitLens', color: '#dedad0', litColor: '#fff4dc', roughness: 0.25, metalness: 0, glowBy: 'light' },
  sconceExt: { key: 'sconceExt', color: '#2c3138', roughness: 0.48, metalness: 0.45 },
  sconceH9: { key: 'sconceH9', color: '#1b1c1e', roughness: 0.55, metalness: 0.3 },
  sconceBrass: { key: 'sconceBrass', color: '#b89b6a', roughness: 0.38, metalness: 0.55 },
  sconceLens: { key: 'sconceLens', color: '#d6d2c8', litColor: '#fff6e0', roughness: 0.22, metalness: 0, glowBy: 'light' },
  cord: { key: 'cord', color: '#2a2e33', roughness: 0.65, metalness: 0.35 },
  shade: { key: 'shade', color: '#3b3630', roughness: 0.55, metalness: 0.25, doubleSide: true, glowBy: 'light' },
  cap: { key: 'cap', color: '#2f2c28', roughness: 0.5, metalness: 0.4 },
  bulb: { key: 'bulb', color: '#e6e2d8', litColor: '#fff8e8', roughness: 0.2, metalness: 0, glowBy: 'light' },
  poolRim: { key: 'poolRim', color: '#cbd5e1', roughness: 0.32, metalness: 0.75 },
  poolLens: { key: 'poolLens', color: '#cbd5e1', litColor: '#d8fbff', roughness: 0.18, metalness: 0, glowBy: 'pool' },
} satisfies Record<string, FixtureLook>;

const FACING_ROT: Record<NonNullable<FixtureLike['facing']>, number> = {
  '+x': Math.PI / 2,
  '-x': -Math.PI / 2,
  '-z': Math.PI,
  '+z': 0,
};

const _q = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();

/**
 * Same poses, colours and glow multipliers as the per-fixture JSX it replaces
 * (`InteriorLights.tsx` before Dec 2026). Pure, so it is unit-tested.
 */
export function buildFixtureBuckets(visuals: readonly FixtureLike[]): FixtureBucket[] {
  const buckets = new Map<string, FixtureBucket>();
  const add = (
    geom: FixtureGeomKey,
    look: FixtureLook,
    f: FixtureLike,
    rotY: number,
    groupScale: [number, number, number],
    offset: [number, number, number],
    scale: [number, number, number],
    glow = 0
  ) => {
    const k = `${geom}|${look.key}`;
    let b = buckets.get(k);
    if (!b) {
      b = { geom, look, matrices: [], glows: [] };
      buckets.set(k, b);
    }
    // world = T(f) · R(rotY) · S(group) · T(offset) · S(part)
    _q.setFromAxisAngle(_yAxis, rotY);
    const group = new THREE.Matrix4().compose(new THREE.Vector3(f.x, f.y, f.z), _q, new THREE.Vector3(...groupScale));
    const part = new THREE.Matrix4().compose(new THREE.Vector3(...offset), new THREE.Quaternion(), new THREE.Vector3(...scale));
    b.matrices.push(group.multiply(part));
    if (look.glowBy) {
      _c.set(f.color); // linear (ColorManagement converts the sRGB hex)
      b.glows.push(_c.r * glow, _c.g * glow, _c.b * glow);
    }
  };
  const one: [number, number, number] = [1, 1, 1];
  const zero: [number, number, number] = [0, 0, 0];

  for (const f of visuals) {
    const es = f.emissiveScale ?? 1.25;
    if (f.kind === 'wall_sconce') {
      const rotY = f.facing ? FACING_ROT[f.facing] : 0;
      const ext = Boolean(f.isExterior);
      const halfH = ext ? 0.122 : 0.086;
      const body = ext ? LOOK.sconceExt : f.id.startsWith('h9-') ? LOOK.sconceH9 : LOOK.sconceBrass;
      add(ext ? 'sconceBodyExt' : 'sconceBodyInt', body, f, rotY, one, zero, one);
      const lens = ext ? 'sconceLensExt' : 'sconceLensInt';
      add(lens, LOOK.sconceLens, f, rotY, one, [0, halfH, 0.004], one, es * 1.1);
      add(lens, LOOK.sconceLens, f, rotY, one, [0, -halfH, 0.004], one, es * 1.2);
    } else if (f.kind === 'pendant') {
      const r = f.radius ?? 0.16;
      const cordLen = Math.max(0.12, (f.ceilingY ?? f.y + 0.4) - (f.y + r * 0.35));
      add('cordUnit', LOOK.cord, f, 0, one, [0, r * 0.32 + cordLen / 2, 0], [1, cordLen, 1]);
      add('pendantShade', LOOK.shade, f, 0, one, zero, [r, r * 1.15, r], 0.22);
      add('pendantCap', LOOK.cap, f, 0, one, [0, r * 0.36, 0], [r, r, r]);
      add('pendantBulb', LOOK.bulb, f, 0, one, [0, -r * 0.08, 0], [r, r, r], es);
    } else if (f.kind === 'soffit') {
      add('soffitTrim', LOOK.soffitTrim, f, 0, one, zero, one);
      add('soffitLens', LOOK.soffitLens, f, 0, one, [0, -0.004, 0], one, es * 1.15);
    } else if (f.kind === 'pool_niche') {
      add('poolNicheRim', LOOK.poolRim, f, 0, one, zero, one);
      add('poolNicheLens', LOOK.poolLens, f, 0, one, [0, 0, 0.005], one, es);
    } else {
      const s = (f.radius ?? 0.14) / 0.14;
      add('recessedTrim', LOOK.recessedTrim, f, 0, [s, 1, s], zero, one);
      add('recessedLens', LOOK.recessedLens, f, 0, [s, 1, s], [0, -0.004, 0], one, es);
    }
  }
  return [...buckets.values()];
}

