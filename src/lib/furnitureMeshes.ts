import * as THREE from 'three';

/**
 * Rich Multi-Part Architectural Procedural Furniture Library for LaPoterie.
 *
 * Pure Three.js module (zero DOM/React imports) so it runs identically in:
 * - Browser R3F scenes (via FurnitureItem3D.tsx)
 * - Headless Node quality gates (scripts/quality-gate.mjs)
 * - Automated test suites (server/__tests__/furniture-fidelity.test.mjs)
 *
 * Coordinate conventions:
 * - Floor items: X centered [-w/2, w/2], Y grounded [0, h], Z centered [-d/2, d/2], front faces +Z, back at -Z.
 * - Wall items: X centered [-w/2, w/2], Y centered [-h/2, h/2], Z centered [-d/2, d/2], front faces +Z, wall at -Z.
 * - Ceiling items: X/Z centered, anchor at Y=0, hangs downward into -Y (flush: [-h, 0]; pendant: [-(dropM + h), 0]).
 */

export type MountTypeLike = 'floor' | 'wall' | 'ceiling';
export type CeilingMountLike = 'flush' | 'pendant';

export interface KitchenPbrMapsLike {
  map: THREE.Texture;
  bumpMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  bumpScale?: number;
  roughness?: number;
  metalness?: number;
}

export interface FurnitureMeshSpec {
  catalogItemId?: string | null;
  name?: string;
  category?: string;
  shape?: string;
  mountType?: MountTypeLike;
  ceilingMount?: CeilingMountLike;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  dropCm?: number;
  color?: string;
  /** Optional custom image texture (used for rugs & framed wall art). Owned by caller, never disposed here. */
  texture?: THREE.Texture | null;
  /** Optional kitchen finish ID + PBR maps (used for kitchen cabinets/islands/tall/wall units). Textures owned by caller. */
  kitchenFinishId?: string | null;
  kitchenPbr?: KitchenPbrMapsLike | null;
  /** Ceiling slope roll (radians around Z) for ceiling-mounted fixtures. */
  slopeRollZ?: number;
  /** Item Y rotation (applied internally to pendant shade / flush fixture when ceiling-mounted). */
  ceilingRotationY?: number;
}

export type FurnitureBuilderId =
  | 'sofa'
  | 'corner_sofa'
  | 'armchair'
  | 'dining_chair'
  | 'bar_stool'
  | 'office_chair'
  | 'dining_table'
  | 'coffee_table'
  | 'side_table'
  | 'desk'
  | 'bed'
  | 'nightstand'
  | 'wardrobe'
  | 'dresser'
  | 'bookshelf'
  | 'tv_console'
  | 'kitchen_base'
  | 'kitchen_tall'
  | 'kitchen_island'
  | 'kitchen_wall_cab'
  | 'rug'
  | 'framed_art'
  | 'wall_mirror'
  | 'wall_tv'
  | 'desktop_monitor'
  | 'laptop'
  | 'floor_lamp'
  | 'pendant_light'
  | 'ceiling_flush'
  | 'wood_stove'
  | 'bathtub'
  | 'walk_in_shower'
  | 'double_vanity'
  | 'single_vanity'
  | 'wc_toilet'
  | 'hand_basin'
  | 'bidet'
  | 'towel_heater'
  | 'washer_dryer'
  | 'tumble_dryer'
  | 'tall_fridge'
  | 'water_softener'
  | 'coffee_machine'
  | 'food_processor'
  | 'worktop'
  | 'electrical_panel'
  | 'workbench'
  | 'ecs_tank'
  | 'outdoor_dining_table'
  | 'outdoor_chair'
  | 'outdoor_sofa'
  | 'outdoor_coffee_table'
  | 'outdoor_kitchen'
  | 'sun_lounger'
  | 'gym_mat'
  | 'squat_rack'
  | 'corner_hearth_plate'
  | 'mattress'
  | 'cabinet_fallback';

export interface FurnitureBuilderResolution {
  builderId: FurnitureBuilderId;
  isFallback: boolean;
}

export interface FurnitureGroupInspection {
  meshCount: number;
  triangleCount: number;
  vertexCount: number;
  uniqueGeometries: number;
  uniqueMaterials: number;
  nonFiniteVertices: number;
  bboxSize: [number, number, number];
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
}

export interface BuiltFurnitureModel {
  group: THREE.Group;
  builderId: FurnitureBuilderId;
  isFallback: boolean;
  /** Idempotent retain (safe across React 19 StrictMode unmount/remount). */
  retain: () => void;
  /** Idempotent release/dispose of ref-counted pooled & owned GPU resources. */
  dispose: () => void;
}

export interface FurnitureCacheStats {
  geometries: number;
  materials: number;
  totalGeometryRefs: number;
  totalMaterialRefs: number;
}

/**
 * Explicit 1:1 mapping for 100% of items in data/catalog/starter-library.json.
 * Every starter catalog item maps to a dedicated multi-part architectural builder.
 */
export const CATALOG_BUILDER_MAP: Readonly<Record<string, FurnitureBuilderId>> = Object.freeze({
  'sofa-3seat': 'sofa',
  'sofa-2seat': 'sofa',
  'sofa-corner': 'corner_sofa',
  armchair: 'armchair',
  'dining-chair': 'dining_chair',
  'bar-stool': 'bar_stool',
  'office-chair': 'office_chair',
  'dining-table': 'dining_table',
  'dining-table-large': 'dining_table',
  'dining-table-extendable': 'dining_table',
  'coffee-table': 'coffee_table',
  'side-table': 'side_table',
  desk: 'desk',
  'bed-queen': 'bed',
  'bed-king': 'bed',
  'bed-double': 'bed',
  'bed-single': 'bed',
  nightstand: 'nightstand',
  wardrobe: 'wardrobe',
  'coat-closet': 'wardrobe',
  dresser: 'dresser',
  bookshelf: 'bookshelf',
  'tv-console': 'tv_console',
  'kitchen-base': 'kitchen_base',
  'kitchen-tall': 'kitchen_tall',
  'kitchen-island': 'kitchen_island',
  'kitchen-peninsula': 'kitchen_island',
  'kitchen-wall-cab': 'kitchen_wall_cab',
  'rug-large': 'rug',
  'framed-art': 'framed_art',
  'wall-mirror': 'wall_mirror',
  'wall-tv': 'wall_tv',
  'desktop-monitor': 'desktop_monitor',
  laptop: 'laptop',
  'floor-lamp': 'floor_lamp',
  'pendant-light': 'pendant_light',
  'ceiling-flush': 'ceiling_flush',
  'wood-stove': 'wood_stove',
  bathtub: 'bathtub',
  'walk-in-shower': 'walk_in_shower',
  'double-vanity': 'double_vanity',
  'single-vanity': 'single_vanity',
  'wc-toilet': 'wc_toilet',
  'hand-basin': 'hand_basin',
  bidet: 'bidet',
  'towel-heater': 'towel_heater',
  'washer-dryer': 'washer_dryer',
  'washing-machine': 'washer_dryer',
  'tumble-dryer': 'tumble_dryer',
  'tall-fridge': 'tall_fridge',
  'water-softener': 'water_softener',
  'coffee-machine': 'coffee_machine',
  'food-processor': 'food_processor',
  worktop: 'worktop',
  'electrical-panel': 'electrical_panel',
  workbench: 'workbench',
  'ecs-tank': 'ecs_tank',
  'outdoor-dining-table': 'outdoor_dining_table',
  'outdoor-chair': 'outdoor_chair',
  'outdoor-lounge-sofa': 'outdoor_sofa',
  'outdoor-coffee-table': 'outdoor_coffee_table',
  'outdoor-kitchen': 'outdoor_kitchen',
  'sun-lounger': 'sun_lounger',
  'rubber-gym-mat': 'gym_mat',
  'squat-rack': 'squat_rack',
  'stove-floor-plate-corner': 'corner_hearth_plate',
  mattress: 'mattress',
});

/** Determine whether a placed item should receive the active kitchen cabinet finish PBR material. */
export function isKitchenCabinetItem(spec: {
  catalogItemId?: string | null;
  category?: string;
  shape?: string;
}): boolean {
  const cat = (spec.category ?? '').toLowerCase();
  if (cat === 'kitchen') return true;
  if (spec.catalogItemId && spec.catalogItemId.startsWith('kitchen-')) return true;
  if (spec.shape === 'kitchen_base' && cat !== 'bathroom') return true;
  return false;
}

/** Resolve any catalog or custom/imported item to its dedicated architectural builder. */
export function resolveFurnitureBuilder(spec: FurnitureMeshSpec): FurnitureBuilderResolution {
  if (spec.catalogItemId && CATALOG_BUILDER_MAP[spec.catalogItemId]) {
    return { builderId: CATALOG_BUILDER_MAP[spec.catalogItemId], isFallback: false };
  }

  const shape = (spec.shape ?? '').toLowerCase();
  const name = (spec.name ?? '').toLowerCase();
  const cat = (spec.category ?? '').toLowerCase();
  const mount = spec.mountType ?? 'floor';

  if (mount === 'ceiling') {
    return {
      builderId: spec.ceilingMount === 'pendant' || shape === 'pendant' ? 'pendant_light' : 'ceiling_flush',
      isFallback: false,
    };
  }

  if (shape === 'rug') return { builderId: 'rug', isFallback: false };
  if (shape === 'frame') return { builderId: 'framed_art', isFallback: false };
  if (shape === 'mirror') return { builderId: 'wall_mirror', isFallback: false };
  if (shape === 'tv') return { builderId: 'wall_tv', isFallback: false };
  if (shape === 'floor_lamp') return { builderId: 'floor_lamp', isFallback: false };
  if (shape === 'corner_sofa') return { builderId: 'corner_sofa', isFallback: false };
  if (shape === 'sofa') {
    if (cat === 'outdoor') return { builderId: 'outdoor_sofa', isFallback: false };
    return { builderId: spec.widthCm <= 105 ? 'armchair' : 'sofa', isFallback: false };
  }
  if (shape === 'chair') {
    if (name.includes('wc') || name.includes('toilet')) return { builderId: 'wc_toilet', isFallback: false };
    if (name.includes('stool') || name.includes('bar')) return { builderId: 'bar_stool', isFallback: false };
    if (name.includes('office') || name.includes('bureau')) return { builderId: 'office_chair', isFallback: false };
    if (cat === 'outdoor') return { builderId: 'outdoor_chair', isFallback: false };
    return { builderId: 'dining_chair', isFallback: false };
  }
  if (shape === 'table') {
    if (name.includes('desk') || name.includes('bureau')) return { builderId: 'desk', isFallback: false };
    if (name.includes('workbench') || cat === 'utility') return { builderId: 'workbench', isFallback: false };
    if (cat === 'outdoor') {
      return {
        builderId: spec.heightCm <= 55 ? 'outdoor_coffee_table' : 'outdoor_dining_table',
        isFallback: false,
      };
    }
    return { builderId: spec.heightCm <= 55 ? 'coffee_table' : 'dining_table', isFallback: false };
  }
  if (shape === 'bed') {
    if (cat === 'outdoor' || name.includes('lounger')) return { builderId: 'sun_lounger', isFallback: false };
    return { builderId: 'bed', isFallback: false };
  }
  if (shape === 'shelf') return { builderId: 'bookshelf', isFallback: false };
  if (shape === 'kitchen_base') {
    if (cat === 'bathroom') {
      return { builderId: spec.widthCm >= 105 ? 'double_vanity' : 'single_vanity', isFallback: false };
    }
    return {
      builderId: spec.widthCm >= 140 && spec.depthCm >= 75 ? 'kitchen_island' : 'kitchen_base',
      isFallback: false,
    };
  }
  if (shape === 'cabinet') {
    if (mount === 'wall') return { builderId: 'kitchen_wall_cab', isFallback: false };
    if (cat === 'kitchen' && spec.heightCm >= 150) return { builderId: 'kitchen_tall', isFallback: false };
    if (name.includes('stove') || name.includes('poêle') || name.includes('poele')) {
      return { builderId: 'wood_stove', isFallback: false };
    }
    if (name.includes('tv') || name.includes('media')) return { builderId: 'tv_console', isFallback: false };
    if (name.includes('dryer') || name.includes('sèche-linge') || name.includes('seche-linge')) {
      return { builderId: 'tumble_dryer', isFallback: false };
    }
    if (name.includes('washer') || name.includes('lave-linge')) return { builderId: 'washer_dryer', isFallback: false };
    if (name.includes('fridge') || name.includes('frigo') || name.includes('réfrigérateur') || name.includes('refrigerateur')) {
      return { builderId: 'tall_fridge', isFallback: false };
    }
    if (name.includes('softener') || name.includes('adoucisseur')) return { builderId: 'water_softener', isFallback: false };
    if (name.includes('tank') || name.includes('ecs')) return { builderId: 'ecs_tank', isFallback: false };
    if (name.includes('nightstand')) return { builderId: 'nightstand', isFallback: false };
    if (spec.heightCm >= 175) return { builderId: 'wardrobe', isFallback: false };
    if (spec.widthCm >= 90) return { builderId: 'dresser', isFallback: false };
    return { builderId: 'side_table', isFallback: false };
  }

  return { builderId: 'cabinet_fallback', isFallback: true };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Reference-Counted Geometry & Material Pools (Zero GPU Memory Leaks)
// ═══════════════════════════════════════════════════════════════════════════════

interface PoolEntry<T> {
  resource: T;
  refCount: number;
}

const geometryPool = new Map<string, PoolEntry<THREE.BufferGeometry>>();
const materialPool = new Map<string, PoolEntry<THREE.MeshStandardMaterial>>();

interface MaterialParams {
  color: string;
  roughness: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  doubleSide?: boolean;
  depthWrite?: boolean;
  /** Flat floor cover (rugs): pulled forward in depth harder than the room floor-finish layer (offset -2). */
  floorCover?: boolean;
  kitchenFinishId?: string | null;
  kitchenPbr?: KitchenPbrMapsLike | null;
}

function makeMaterialKey(p: MaterialParams): string {
  const kId = p.kitchenPbr && p.kitchenFinishId ? p.kitchenFinishId : '';
  return [
    kId ? `kpbr:${kId}` : p.color.toLowerCase(),
    p.roughness.toFixed(2),
    (p.metalness ?? 0.03).toFixed(2),
    p.emissive ? `${p.emissive.toLowerCase()}:${(p.emissiveIntensity ?? 1).toFixed(2)}` : '',
    p.transparent ? `tr:${(p.opacity ?? 1).toFixed(2)}` : '',
    p.doubleSide ? 'ds' : '',
    p.depthWrite === false ? 'dw0' : '',
    p.floorCover ? 'fc' : '',
  ].join('|');
}

/**
 * Rugs vs the room floor-finish overlay (y 0.045, polygon offset -2/-2): a few cm of height is not enough on phones,
 * whose depth buffer is coarser, and at the grazing angle of Walk the -2 slope offset pulls the overlay in front of
 * the rug, so rugs seemed to load in as you walked (House 11, Menno 16/12). A stronger offset always wins, on any GPU.
 */
export const FLOOR_COVER_OFFSET = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 } as const;

function createMaterialFromParams(p: MaterialParams): THREE.MeshStandardMaterial {
  const side = p.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  if (p.kitchenPbr) {
    return new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: p.kitchenPbr.map,
      bumpMap: p.kitchenPbr.bumpMap ?? null,
      bumpScale: p.kitchenPbr.bumpScale ?? 0.012,
      roughnessMap: p.kitchenPbr.roughnessMap ?? null,
      roughness: p.kitchenPbr.roughness ?? p.roughness,
      metalness: p.kitchenPbr.metalness ?? p.metalness ?? 0.04,
      side,
    });
  }
  return new THREE.MeshStandardMaterial({
    color: p.color,
    roughness: p.roughness,
    metalness: p.metalness ?? 0.03,
    emissive: p.emissive ? new THREE.Color(p.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: p.emissive ? (p.emissiveIntensity ?? 0.5) : 0,
    transparent: p.transparent ?? false,
    opacity: p.opacity ?? 1,
    depthWrite: p.depthWrite ?? true,
    side,
    ...(p.floorCover ? FLOOR_COVER_OFFSET : {}),
  });
}

function createGeometryByKey(key: string): THREE.BufferGeometry {
  if (key === 'box') return new THREE.BoxGeometry(1, 1, 1);
  if (key === 'plane') return new THREE.PlaneGeometry(1, 1);
  if (key.startsWith('cyl:')) {
    const [, rt, seg, open] = key.split(':');
    return new THREE.CylinderGeometry(Number(rt), 1, 1, Number(seg), 1, open === '1');
  }
  if (key.startsWith('sph:')) {
    const [, ws, hs, tLen] = key.split(':');
    return new THREE.SphereGeometry(1, Number(ws), Number(hs), 0, Math.PI * 2, 0, Number(tLen));
  }
  if (key.startsWith('hearth:')) {
    // Corner stove floor plate, w × d footprint (m), centred, 1 m thick (scaled in y): 90° back corner at -z,
    // two straight legs along the walls (±45°), a 45° turn into short straight sides, rounded front.
    const [, ws, ds] = key.split(':');
    const w = Number(ws), d = Number(ds);
    const hw = w / 2;
    const zc = -d / 2; // back corner
    const zLeg = zc + hw; // legs at 45° reach the side lines at |x| = hw
    const zSide = zc + Math.min(d * 0.73, hw + 0.25 * (d / 1.12)); // end of the straight sides
    const apex = d / 2;
    // circle through (±hw, zSide) and (0, apex)
    const k = (hw * hw + zSide * zSide - apex * apex) / (2 * (zSide - apex));
    const r = apex - k;
    const a0 = Math.atan2(zSide - k, hw);
    const shape = new THREE.Shape();
    // shape coords: (x, -z) so that after rotateX(-PI/2) shape y maps to -z
    shape.moveTo(0, -zc);
    shape.lineTo(hw, -zLeg);
    shape.lineTo(hw, -zSide);
    const steps = 24;
    for (let i = 1; i <= steps; i++) {
      const a = a0 + ((Math.PI - 2 * a0) * i) / steps;
      shape.lineTo(Math.cos(a) * r, -(k + Math.sin(a) * r));
    }
    shape.lineTo(-hw, -zLeg);
    shape.lineTo(0, -zc);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }
  if (key.startsWith('rbox:')) {
    // Rounded box w × h × d (m), centred: rounded vertical edges (radius r) + bevelled top/bottom edges (b)
    const [, ws, hs, ds, rs, bs] = key.split(':');
    const w = Number(ws), h = Number(hs), d = Number(ds), b = Number(bs);
    const iw = Math.max(0.002, w - 2 * b), id = Math.max(0.002, d - 2 * b);
    const r = Math.min(Math.max(0.0005, Number(rs) - b), iw / 2 - 0.0001, id / 2 - 0.0001);
    const shape = new THREE.Shape();
    shape.moveTo(-iw / 2 + r, -id / 2);
    shape.lineTo(iw / 2 - r, -id / 2);
    shape.quadraticCurveTo(iw / 2, -id / 2, iw / 2, -id / 2 + r);
    shape.lineTo(iw / 2, id / 2 - r);
    shape.quadraticCurveTo(iw / 2, id / 2, iw / 2 - r, id / 2);
    shape.lineTo(-iw / 2 + r, id / 2);
    shape.quadraticCurveTo(-iw / 2, id / 2, -iw / 2, id / 2 - r);
    shape.lineTo(-iw / 2, -id / 2 + r);
    shape.quadraticCurveTo(-iw / 2, -id / 2, -iw / 2 + r, -id / 2);
    const depth = Math.max(0.001, h - 2 * b);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 2,
      curveSegments: 5,
    });
    geo.rotateX(-Math.PI / 2); // extrusion along +y; shape y -> -z
    geo.translate(0, -depth / 2, 0);
    geo.computeVertexNormals();
    return geo;
  }
  if (key.startsWith('bev:')) {
    // Light bevelled box w × h × d (m), centred, outer size exact. Edges round over ~b so they
    // catch the light like real furniture; ~100 triangles instead of the plain box's 12.
    const [, ws, hs, ds, bs] = key.split(':');
    const w = Number(ws), h = Number(hs), d = Number(ds), b = Number(bs);
    const iw = Math.max(0.002, w - 2 * b), id = Math.max(0.002, d - 2 * b);
    const r = Math.min(b, iw / 2 - 0.0001, id / 2 - 0.0001);
    const shape = new THREE.Shape();
    shape.moveTo(-iw / 2 + r, -id / 2);
    shape.lineTo(iw / 2 - r, -id / 2);
    shape.quadraticCurveTo(iw / 2, -id / 2, iw / 2, -id / 2 + r);
    shape.lineTo(iw / 2, id / 2 - r);
    shape.quadraticCurveTo(iw / 2, id / 2, iw / 2 - r, id / 2);
    shape.lineTo(-iw / 2 + r, id / 2);
    shape.quadraticCurveTo(-iw / 2, id / 2, -iw / 2, id / 2 - r);
    shape.lineTo(-iw / 2, -id / 2 + r);
    shape.quadraticCurveTo(-iw / 2, -id / 2, -iw / 2 + r, -id / 2);
    const depth = Math.max(0.001, h - 2 * b);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 2,
      curveSegments: 2,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -depth / 2, 0);
    geo.computeVertexNormals();
    return geo;
  }
  if (key.startsWith('rend:')) {
    // Box w × h × d (m), centred, with only the two vertical corners at the -X end rounded (radius r)
    const [, ws, hs, ds, rs] = key.split(':');
    const w = Number(ws), h = Number(hs), d = Number(ds);
    const r = Math.min(Number(rs), d / 2 - 0.001, w / 2 - 0.001);
    const shape = new THREE.Shape();
    shape.moveTo(w / 2, -d / 2);
    shape.lineTo(w / 2, d / 2);
    shape.lineTo(-w / 2 + r, d / 2);
    shape.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
    shape.lineTo(-w / 2, -d / 2 + r);
    shape.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 8 });
    geo.rotateX(-Math.PI / 2); // extrusion along +y; shape y -> -z
    geo.translate(0, -h / 2, 0);
    geo.computeVertexNormals();
    return geo;
  }
  if (key.startsWith('tor:')) {
    const [, tube, rs, ts, arc] = key.split(':');
    return new THREE.TorusGeometry(1, Number(tube), Number(rs), Number(ts), Number(arc));
  }
  return new THREE.BoxGeometry(1, 1, 1);
}

/**
 * Edge radius (m) for a furniture box, or 0 to keep it sharp.
 * Upholstery (matte, non-metal fabric) gets a soft radius up to 3 cm; hard parts get 3–4 mm.
 * Thin parts (< 1.2 cm) keep plain boxes. Off unless setFurnitureBevels(true) (desktop tier).
 */
let furnitureBevelsEnabled = false;

/** Turn rounded furniture edges on (desktop tier) or off. Off by default: tests and phones. */
export function setFurnitureBevels(enabled: boolean): void {
  furnitureBevelsEnabled = enabled;
}

function bevelForBox(w: number, h: number, d: number, mat: THREE.MeshStandardMaterial): number {
  if (!furnitureBevelsEnabled) return 0;
  const minDim = Math.min(w, h, d);
  if (minDim < 0.012) return 0;
  if (mat.transparent || mat.map) return 0; // glass and textured panels keep crisp edges
  const soft = mat.roughness >= 0.88 && mat.metalness <= 0.01;
  const b = soft ? Math.min(0.03, minDim * 0.22) : Math.min(0.004, minDim * 0.15);
  return b >= 0.0015 ? b : 0;
}

/** Color utility: smoothly shift lightness/saturation of a hex color for harmonious accents. */
function shiftColor(hex: string, lightnessDelta: number, saturationDelta = 0): string {
  const c = new THREE.Color();
  try {
    c.set(hex);
  } catch {
    c.set('#b8afa4');
  }
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  hsl.l = Math.max(0.04, Math.min(0.96, hsl.l + lightnessDelta));
  hsl.s = Math.max(0, Math.min(1, hsl.s + saturationDelta));
  c.setHSL(hsl.h, hsl.s, hsl.l);
  return `#${c.getHexString()}`;
}

interface MeshBuildContext {
  group: THREE.Group;
  usedGeoKeys: Map<string, THREE.BufferGeometry>;
  usedMatKeys: Map<string, THREE.MeshStandardMaterial>;
  ownedMaterials: THREE.MeshStandardMaterial[];
  getGeo: (key: string) => THREE.BufferGeometry;
  getMat: (params: MaterialParams) => THREE.MeshStandardMaterial;
  createTexturedMat: (color: string, texture: THREE.Texture, roughness: number, metalness?: number) => THREE.MeshStandardMaterial;
  addBox: (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    opts?: { cast?: boolean; receive?: boolean; rotX?: number; rotY?: number; rotZ?: number; name?: string }
  ) => THREE.Mesh;
  addCyl: (
    parent: THREE.Object3D,
    rTop: number,
    rBot: number,
    h: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    opts?: { segs?: number; open?: boolean; cast?: boolean; receive?: boolean; rotX?: number; rotY?: number; rotZ?: number; name?: string }
  ) => THREE.Mesh;
  addSphere: (
    parent: THREE.Object3D,
    rx: number,
    ry: number,
    rz: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    opts?: { wSegs?: number; hSegs?: number; thetaLen?: number; cast?: boolean; receive?: boolean; rotX?: number; rotY?: number; rotZ?: number }
  ) => THREE.Mesh;
  addTorus: (
    parent: THREE.Object3D,
    radius: number,
    tubeRadius: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    opts?: { rSegs?: number; tSegs?: number; arc?: number; scaleX?: number; scaleY?: number; scaleZ?: number; rotX?: number; rotY?: number; rotZ?: number; cast?: boolean; receive?: boolean }
  ) => THREE.Mesh;
  addPlane: (
    parent: THREE.Object3D,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    opts?: { rotX?: number; rotY?: number; rotZ?: number; cast?: boolean; receive?: boolean }
  ) => THREE.Mesh;
}

function createBuildContext(): MeshBuildContext {
  const group = new THREE.Group();
  const usedGeoKeys = new Map<string, THREE.BufferGeometry>();
  const usedMatKeys = new Map<string, THREE.MeshStandardMaterial>();
  const ownedMaterials: THREE.MeshStandardMaterial[] = [];

  const getGeo = (key: string): THREE.BufferGeometry => {
    const already = usedGeoKeys.get(key);
    if (already) return already;
    let entry = geometryPool.get(key);
    if (!entry) {
      entry = { resource: createGeometryByKey(key), refCount: 0 };
      geometryPool.set(key, entry);
    }
    entry.refCount += 1;
    usedGeoKeys.set(key, entry.resource);
    return entry.resource;
  };

  const getMat = (params: MaterialParams): THREE.MeshStandardMaterial => {
    const key = makeMaterialKey(params);
    const already = usedMatKeys.get(key);
    if (already) return already;
    let entry = materialPool.get(key);
    if (!entry) {
      entry = { resource: createMaterialFromParams(params), refCount: 0 };
      materialPool.set(key, entry);
    }
    entry.refCount += 1;
    usedMatKeys.set(key, entry.resource);
    return entry.resource;
  };

  const createTexturedMat = (
    color: string,
    texture: THREE.Texture,
    roughness: number,
    metalness = 0.02
  ): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      map: texture,
      roughness,
      metalness,
    });
    ownedMaterials.push(mat);
    return mat;
  };

  const safeDim = (v: number) => Math.max(0.002, Number.isFinite(v) ? v : 0.01);

  const addBox: MeshBuildContext['addBox'] = (parent, bw, bh, bd, x, y, z, mat, opts) => {
    const sw = safeDim(bw), sh = safeDim(bh), sd = safeDim(bd);
    const bevel = bevelForBox(sw, sh, sd, mat);
    let m: THREE.Mesh;
    if (bevel > 0) {
      // Rounded edges on desktop. Outer size is unchanged (mm-rounded geometry key).
      m = new THREE.Mesh(getGeo(`bev:${sw.toFixed(3)}:${sh.toFixed(3)}:${sd.toFixed(3)}:${bevel.toFixed(4)}`), mat);
    } else {
      m = new THREE.Mesh(getGeo('box'), mat);
      m.scale.set(sw, sh, sd);
    }
    m.position.set(x, y, z);
    if (opts?.rotX) m.rotation.x = opts.rotX;
    if (opts?.rotY) m.rotation.y = opts.rotY;
    if (opts?.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts?.cast ?? true;
    m.receiveShadow = opts?.receive ?? true;
    if (opts?.name) m.name = opts.name;
    parent.add(m);
    return m;
  };

  const addCyl: MeshBuildContext['addCyl'] = (parent, rTop, rBot, ch, x, y, z, mat, opts) => {
    const rb = safeDim(rBot);
    const rt = Math.max(0, Number.isFinite(rTop) ? rTop : rb);
    const ratio = Number((rt / rb).toFixed(2));
    const segs = opts?.segs ?? 12;
    const open = opts?.open ? '1' : '0';
    const key = `cyl:${ratio}:${segs}:${open}`;
    const m = new THREE.Mesh(getGeo(key), mat);
    m.scale.set(rb, safeDim(ch), rb);
    m.position.set(x, y, z);
    if (opts?.rotX) m.rotation.x = opts.rotX;
    if (opts?.rotY) m.rotation.y = opts.rotY;
    if (opts?.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts?.cast ?? true;
    m.receiveShadow = opts?.receive ?? true;
    if (opts?.name) m.name = opts.name;
    parent.add(m);
    return m;
  };

  const addSphere: MeshBuildContext['addSphere'] = (parent, rx, ry, rz, x, y, z, mat, opts) => {
    const ws = opts?.wSegs ?? 12;
    const hs = opts?.hSegs ?? 8;
    const tLen = Number((opts?.thetaLen ?? Math.PI).toFixed(3));
    const key = `sph:${ws}:${hs}:${tLen}`;
    const m = new THREE.Mesh(getGeo(key), mat);
    m.scale.set(safeDim(rx), safeDim(ry), safeDim(rz));
    m.position.set(x, y, z);
    if (opts?.rotX) m.rotation.x = opts.rotX;
    if (opts?.rotY) m.rotation.y = opts.rotY;
    if (opts?.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts?.cast ?? true;
    m.receiveShadow = opts?.receive ?? true;
    parent.add(m);
    return m;
  };

  const addTorus: MeshBuildContext['addTorus'] = (parent, radius, tubeRadius, x, y, z, mat, opts) => {
    const r = safeDim(radius);
    const tubeRatio = Number(Math.max(0.03, Math.min(0.45, tubeRadius / r)).toFixed(2));
    const rs = opts?.rSegs ?? 8;
    const ts = opts?.tSegs ?? 16;
    const arc = Number((opts?.arc ?? Math.PI * 2).toFixed(3));
    const key = `tor:${tubeRatio}:${rs}:${ts}:${arc}`;
    const m = new THREE.Mesh(getGeo(key), mat);
    m.scale.set(r * (opts?.scaleX ?? 1), r * (opts?.scaleY ?? 1), r * (opts?.scaleZ ?? 1));
    m.position.set(x, y, z);
    if (opts?.rotX) m.rotation.x = opts.rotX;
    if (opts?.rotY) m.rotation.y = opts.rotY;
    if (opts?.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts?.cast ?? true;
    m.receiveShadow = opts?.receive ?? true;
    parent.add(m);
    return m;
  };

  const addPlane: MeshBuildContext['addPlane'] = (parent, pw, ph, x, y, z, mat, opts) => {
    const m = new THREE.Mesh(getGeo('plane'), mat);
    m.scale.set(safeDim(pw), safeDim(ph), 1);
    m.position.set(x, y, z);
    if (opts?.rotX) m.rotation.x = opts.rotX;
    if (opts?.rotY) m.rotation.y = opts.rotY;
    if (opts?.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts?.cast ?? false;
    m.receiveShadow = opts?.receive ?? true;
    parent.add(m);
    return m;
  };

  return {
    group,
    usedGeoKeys,
    usedMatKeys,
    ownedMaterials,
    getGeo,
    getMat,
    createTexturedMat,
    addBox,
    addCyl,
    addSphere,
    addTorus,
    addPlane,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Shared Material Palette Helpers
// ═══════════════════════════════════════════════════════════════════════════════

interface MaterialPalette {
  readonly woodDark: THREE.MeshStandardMaterial;
  readonly woodMed: THREE.MeshStandardMaterial;
  readonly woodLight: THREE.MeshStandardMaterial;
  readonly chrome: THREE.MeshStandardMaterial;
  readonly brushedSteel: THREE.MeshStandardMaterial;
  readonly brass: THREE.MeshStandardMaterial;
  readonly darkMetal: THREE.MeshStandardMaterial;
  readonly castIron: THREE.MeshStandardMaterial;
  readonly toeKick: THREE.MeshStandardMaterial;
  readonly ceramic: THREE.MeshStandardMaterial;
  readonly ceramicInner: THREE.MeshStandardMaterial;
  readonly linenWhite: THREE.MeshStandardMaterial;
  readonly mirrorGlass: THREE.MeshStandardMaterial;
  readonly screenGlass: THREE.MeshStandardMaterial;
  readonly showerGlass: THREE.MeshStandardMaterial;
  readonly warmGlow: THREE.MeshStandardMaterial;
  readonly kitchenFront: THREE.MeshStandardMaterial;
  readonly kitchenCarcass: THREE.MeshStandardMaterial;
}

function makePalette(ctx: MeshBuildContext, baseColor: string, spec: FurnitureMeshSpec): MaterialPalette {
  const useKitchenPbr = isKitchenCabinetItem(spec) && Boolean(spec.kitchenPbr);
  const cache: Partial<Record<keyof MaterialPalette, THREE.MeshStandardMaterial>> = {};
  const lazy = (key: keyof MaterialPalette, factory: () => THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const existing = cache[key];
    if (existing) return existing;
    const created = factory();
    cache[key] = created;
    return created;
  };

  return {
    get woodDark() {
      return lazy('woodDark', () => ctx.getMat({ color: '#4a3d31', roughness: 0.72, metalness: 0.03 }));
    },
    get woodMed() {
      return lazy('woodMed', () => ctx.getMat({ color: '#8f6b47', roughness: 0.68, metalness: 0.03 }));
    },
    get woodLight() {
      return lazy('woodLight', () => ctx.getMat({ color: '#b79672', roughness: 0.62, metalness: 0.03 }));
    },
    get chrome() {
      return lazy('chrome', () => ctx.getMat({ color: '#dce1e6', roughness: 0.16, metalness: 0.9 }));
    },
    get brushedSteel() {
      return lazy('brushedSteel', () => ctx.getMat({ color: '#aeb4bc', roughness: 0.34, metalness: 0.78 }));
    },
    get brass() {
      return lazy('brass', () => ctx.getMat({ color: '#c4a25e', roughness: 0.28, metalness: 0.82 }));
    },
    get darkMetal() {
      return lazy('darkMetal', () => ctx.getMat({ color: '#2b3036', roughness: 0.48, metalness: 0.62 }));
    },
    get castIron() {
      return lazy('castIron', () => ctx.getMat({ color: '#24272c', roughness: 0.62, metalness: 0.52 }));
    },
    get toeKick() {
      return lazy('toeKick', () => ctx.getMat({ color: '#35393f', roughness: 0.82, metalness: 0.06 }));
    },
    get ceramic() {
      return lazy('ceramic', () => ctx.getMat({ color: '#f5f4f0', roughness: 0.14, metalness: 0.04 }));
    },
    get ceramicInner() {
      return lazy('ceramicInner', () => ctx.getMat({ color: '#e2e4e7', roughness: 0.22, metalness: 0.04 }));
    },
    get linenWhite() {
      return lazy('linenWhite', () => ctx.getMat({ color: '#f6f4ef', roughness: 0.93, metalness: 0.0 }));
    },
    get mirrorGlass() {
      return lazy('mirrorGlass', () => ctx.getMat({ color: '#d5e0e8', roughness: 0.12, metalness: 0.3 })); // low metalness: no env map in the scene, a fully metallic mirror renders black
    },
    get screenGlass() {
      return lazy('screenGlass', () => ctx.getMat({ color: '#10141b', roughness: 0.1, metalness: 0.28 }));
    },
    get showerGlass() {
      return lazy('showerGlass', () =>
        ctx.getMat({
          color: '#d0e6ee',
          roughness: 0.08,
          metalness: 0.08,
          transparent: true,
          opacity: 0.28,
          doubleSide: true,
          depthWrite: false,
        })
      );
    },
    get warmGlow() {
      return lazy('warmGlow', () =>
        ctx.getMat({
          color: '#fff7de',
          roughness: 0.35,
          metalness: 0.0,
          emissive: '#ffe29c',
          emissiveIntensity: 0.95,
        })
      );
    },
    get kitchenFront() {
      return lazy('kitchenFront', () =>
        useKitchenPbr
          ? ctx.getMat({
              color: '#ffffff',
              roughness: spec.kitchenPbr!.roughness ?? 0.58,
              metalness: spec.kitchenPbr!.metalness ?? 0.04,
              kitchenFinishId: spec.kitchenFinishId ?? 'kitchen',
              kitchenPbr: spec.kitchenPbr,
            })
          : ctx.getMat({ color: baseColor, roughness: 0.58, metalness: 0.04 })
      );
    },
    get kitchenCarcass() {
      return lazy('kitchenCarcass', () =>
        useKitchenPbr
          ? this.kitchenFront
          : ctx.getMat({ color: shiftColor(baseColor, -0.05), roughness: 0.64, metalness: 0.04 })
      );
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Architectural Builders (100% Catalog Coverage)
// ═══════════════════════════════════════════════════════════════════════════════

/** 1. Sofas (2-seat, 3-seat) — plinth, tapered legs, seat cushions, backrests, armrests, throw pillows. */
function buildSofa(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const fabric = ctx.getMat({ color, roughness: 0.9, metalness: 0.0 });
  const fabricDark = ctx.getMat({ color: shiftColor(color, -0.07), roughness: 0.92, metalness: 0.0 });
  const cushionMat = ctx.getMat({ color: shiftColor(color, 0.03), roughness: 0.92, metalness: 0.0 });
  const pillowA = ctx.getMat({ color: shiftColor(color, 0.12, -0.05), roughness: 0.94, metalness: 0.0 });
  const pillowB = ctx.getMat({ color: shiftColor(color, -0.14, 0.06), roughness: 0.94, metalness: 0.0 });

  const legH = Math.min(0.14, h * 0.17);
  const plinthH = Math.min(0.14, h * 0.17);
  const seatBaseY = legH + plinthH;
  const seatCushH = Math.min(0.17, h * 0.21);
  const armW = Math.min(0.17, w * 0.13);
  const armH = Math.min(h * 0.72, seatBaseY + seatCushH + 0.16);
  const backD = Math.min(0.18, d * 0.2);
  const innerW = Math.max(0.2, w - armW * 2);

  // 4 tapered wooden legs (front & rear inset slightly)
  const lx = w / 2 - 0.09;
  const lz = d / 2 - 0.09;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.026, 0.016, legH, px, legH / 2, pz, pal.woodDark, { segs: 8 });
  }

  // Lower plinth base
  ctx.addBox(g, w - 0.02, plinthH, d - 0.02, 0, legH + plinthH / 2, 0, fabricDark);

  // Structural rear backrest frame
  const backFrameH = h - legH - 0.04;
  ctx.addBox(g, w, backFrameH, backD * 0.72, 0, legH + backFrameH / 2, -d / 2 + backD * 0.36, fabricDark);

  // Left & right armrests with softly stepped top cap
  const armBodyH = armH - legH - 0.03;
  for (const side of [-1, 1]) {
    const ax = side * (w / 2 - armW / 2);
    ctx.addBox(g, armW, armBodyH, d, ax, legH + armBodyH / 2, 0, fabric);
    ctx.addBox(g, armW * 0.92, 0.03, d - 0.03, ax, legH + armBodyH + 0.015, 0, cushionMat);
  }

  // Individual seat cushions with crisp gaps
  const numSeats = w >= 1.95 ? 3 : 2;
  const gap = 0.014;
  const seatW = (innerW - gap * (numSeats - 1)) / numSeats;
  const seatD = Math.max(0.2, d - backD * 0.78);
  const seatZ = -d / 2 + backD * 0.78 + seatD / 2;

  for (let i = 0; i < numSeats; i++) {
    const cx = -innerW / 2 + seatW / 2 + i * (seatW + gap);
    ctx.addBox(g, seatW, seatCushH * 0.84, seatD - 0.02, cx, seatBaseY + seatCushH * 0.42, seatZ, cushionMat);
    ctx.addBox(g, seatW - 0.03, seatCushH * 0.16, seatD - 0.06, cx, seatBaseY + seatCushH * 0.92, seatZ, cushionMat);
  }

  // Reclined back cushions reaching exact h
  const backCushH = Math.max(0.2, h - (seatBaseY + seatCushH * 0.85));
  const backCushY = h - backCushH / 2;
  const backCushZ = -d / 2 + backD * 0.72 + 0.09;
  for (let i = 0; i < numSeats; i++) {
    const cx = -innerW / 2 + seatW / 2 + i * (seatW + gap);
    ctx.addBox(g, seatW - 0.01, backCushH, 0.16, cx, backCushY, backCushZ, fabric, { rotX: -0.1 });
  }

  // 2 decorative throw pillows nestled at the armrests
  const pilW = Math.min(0.32, seatW * 0.55);
  const pilH = Math.min(0.3, backCushH * 0.72);
  const pilY = seatBaseY + seatCushH + pilH * 0.42;
  const pilZ = backCushZ + 0.13;
  ctx.addSphere(g, pilW * 0.48, pilH * 0.48, 0.065, -innerW / 2 + pilW * 0.48, pilY, pilZ, pillowA, {
    rotY: 0.35,
    rotZ: -0.12,
    wSegs: 10,
    hSegs: 8,
  });
  ctx.addSphere(g, pilW * 0.48, pilH * 0.48, 0.065, innerW / 2 - pilW * 0.48, pilY, pilZ, pillowB, {
    rotY: -0.35,
    rotZ: 0.12,
    wSegs: 10,
    hSegs: 8,
  });
}

/** 2. Corner Sectional / L-Sofa — L-plinth, 6 tapered legs, main + chaise cushions, backrests, throw pillows. */
function buildCornerSofa(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const fabric = ctx.getMat({ color, roughness: 0.9, metalness: 0.0 });
  const fabricDark = ctx.getMat({ color: shiftColor(color, -0.07), roughness: 0.92, metalness: 0.0 });
  const cushionMat = ctx.getMat({ color: shiftColor(color, 0.03), roughness: 0.92, metalness: 0.0 });
  const pillowA = ctx.getMat({ color: shiftColor(color, 0.14, -0.04), roughness: 0.94, metalness: 0.0 });
  const pillowB = ctx.getMat({ color: shiftColor(color, -0.15, 0.08), roughness: 0.94, metalness: 0.0 });

  const legH = Math.min(0.13, h * 0.16);
  const plinthH = Math.min(0.14, h * 0.17);
  const seatBaseY = legH + plinthH;
  const seatCushH = Math.min(0.17, h * 0.21);
  const armW = Math.min(0.16, w * 0.08);
  const backD = 0.17;
  const mainD = Math.min(0.95, d * 0.54);
  const chaiseW = Math.min(1.0, w * 0.38);
  const chaiseExtD = Math.max(0.2, d - mainD);
  const mainCenterZ = -d / 2 + mainD / 2;
  const armH = Math.min(h * 0.72, seatBaseY + seatCushH + 0.15);

  // 6 tapered legs supporting main section & chaise return
  const legPts: [number, number][] = [
    [-w / 2 + 0.09, -d / 2 + 0.09],
    [0, -d / 2 + 0.09],
    [w / 2 - 0.09, -d / 2 + 0.09],
    [-w / 2 + 0.09, -d / 2 + mainD - 0.09],
    [w / 2 - chaiseW + 0.09, d / 2 - 0.09],
    [w / 2 - 0.09, d / 2 - 0.09],
  ];
  for (const [px, pz] of legPts) {
    ctx.addCyl(g, 0.025, 0.015, legH, px, legH / 2, pz, pal.woodDark, { segs: 8 });
  }

  // L-shaped plinth
  ctx.addBox(g, w, plinthH, mainD, 0, legH + plinthH / 2, mainCenterZ, fabricDark);
  ctx.addBox(g, chaiseW, plinthH, chaiseExtD, w / 2 - chaiseW / 2, legH + plinthH / 2, -d / 2 + mainD + chaiseExtD / 2, fabricDark);

  // Rear backrest wall along -Z
  const backFrameH = h - legH - 0.04;
  ctx.addBox(g, w, backFrameH, backD * 0.72, 0, legH + backFrameH / 2, -d / 2 + backD * 0.36, fabricDark);

  // Left armrest & right partial armrest on chaise
  const armBodyH = armH - legH;
  ctx.addBox(g, armW, armBodyH, mainD, -w / 2 + armW / 2, legH + armBodyH / 2, mainCenterZ, fabric);
  ctx.addBox(g, armW, armBodyH, mainD + chaiseExtD * 0.35, w / 2 - armW / 2, legH + armBodyH / 2, -d / 2 + (mainD + chaiseExtD * 0.35) / 2, fabric);

  // Main section seat cushions (left of chaise)
  const leftSpan = Math.max(0.4, w - armW - chaiseW);
  const gap = 0.014;
  const numMainSeats = leftSpan >= 1.25 ? 2 : 1;
  const seatW = (leftSpan - gap * numMainSeats) / numMainSeats;
  const mainSeatD = mainD - backD * 0.78;
  const mainSeatZ = -d / 2 + backD * 0.78 + mainSeatD / 2;

  for (let i = 0; i < numMainSeats; i++) {
    const cx = -w / 2 + armW + gap / 2 + seatW / 2 + i * (seatW + gap);
    ctx.addBox(g, seatW, seatCushH, mainSeatD - 0.02, cx, seatBaseY + seatCushH / 2, mainSeatZ, cushionMat);
  }

  // Long chaise cushion along +X extending to +d/2
  const chaiseCushW = Math.max(0.25, chaiseW - armW - gap);
  const chaiseCushD = d - backD * 0.78;
  ctx.addBox(
    g,
    chaiseCushW,
    seatCushH,
    chaiseCushD,
    w / 2 - armW - chaiseCushW / 2,
    seatBaseY + seatCushH / 2,
    -d / 2 + backD * 0.78 + chaiseCushD / 2,
    cushionMat
  );

  // Back cushions reaching exact h
  const backSpanW = w - armW * 2;
  const numBacks = 3;
  const backW = (backSpanW - gap * (numBacks - 1)) / numBacks;
  const backCushH = Math.max(0.2, h - (seatBaseY + seatCushH * 0.85));
  const backCushY = h - backCushH / 2;
  const backCushZ = -d / 2 + backD * 0.72 + 0.085;

  for (let i = 0; i < numBacks; i++) {
    const cx = -w / 2 + armW + backW / 2 + i * (backW + gap);
    ctx.addBox(g, backW, backCushH, 0.16, cx, backCushY, backCushZ, fabric, { rotX: -0.1 });
  }

  // 3 accent throw pillows
  const pilY = seatBaseY + seatCushH + 0.12;
  const pilZ = backCushZ + 0.13;
  ctx.addSphere(g, 0.15, 0.14, 0.065, -w / 2 + armW + 0.2, pilY, pilZ, pillowA, { rotY: 0.35, wSegs: 10, hSegs: 8 });
  ctx.addSphere(g, 0.15, 0.14, 0.065, w / 2 - armW - 0.22, pilY, pilZ, pillowB, { rotY: -0.35, wSegs: 10, hSegs: 8 });
  ctx.addSphere(g, 0.14, 0.13, 0.06, w / 2 - armW - 0.34, pilY - 0.01, pilZ + 0.06, pillowA, { rotY: -0.15, wSegs: 10, hSegs: 8 });
}

/** 3. Lounge Armchair — splayed tapered legs, upholstered plinth, deep cushion, reclined back, sculpted arms, pillow. */
function buildArmchair(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const fabric = ctx.getMat({ color, roughness: 0.88, metalness: 0.0 });
  const fabricDark = ctx.getMat({ color: shiftColor(color, -0.08), roughness: 0.9, metalness: 0.0 });
  const cushionMat = ctx.getMat({ color: shiftColor(color, 0.04), roughness: 0.9, metalness: 0.0 });
  const pillowMat = ctx.getMat({ color: shiftColor(color, 0.18, -0.12), roughness: 0.94, metalness: 0.0 });

  const legH = Math.min(0.18, h * 0.23);
  const plinthH = Math.min(0.11, h * 0.14);
  const seatCushH = Math.min(0.14, h * 0.18);
  const armW = Math.min(0.12, w * 0.15);
  const backD = Math.min(0.16, d * 0.2);
  const innerW = Math.max(0.2, w - armW * 2);

  // 4 gently splayed tapered wooden legs
  const lx = w / 2 - 0.08;
  const lz = d / 2 - 0.08;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    ctx.addCyl(g, 0.022, 0.014, legH, sx * lx, legH / 2, sz * lz, pal.woodDark, {
      segs: 8,
      rotZ: sx * 0.07,
      rotX: -sz * 0.07,
    });
  }

  // Upholstered plinth & seat cushion
  ctx.addBox(g, w - 0.04, plinthH, d - 0.04, 0, legH + plinthH / 2, 0, fabricDark);
  const seatY = legH + plinthH;
  const seatD = d - backD * 0.7;
  ctx.addBox(g, innerW, seatCushH, seatD, 0, seatY + seatCushH / 2, backD * 0.35, cushionMat);

  // Curved-feel stepped armrests
  const armH = h * 0.48;
  for (const side of [-1, 1]) {
    const ax = side * (w / 2 - armW / 2);
    ctx.addBox(g, armW, armH, d - 0.02, ax, legH + armH / 2, 0, fabric);
    ctx.addCyl(g, armW * 0.48, armW * 0.48, d - 0.04, ax, legH + armH, 0, cushionMat, {
      segs: 10,
      rotX: Math.PI / 2,
    });
  }

  // Reclined wing/lounge backrest reaching h
  const backH = h - legH - 0.02;
  ctx.addBox(g, w - 0.02, backH * 0.92, backD * 0.65, 0, legH + backH * 0.46, -d / 2 + backD * 0.38, fabricDark, { rotX: -0.07 });
  const backCushH = h - (seatY + seatCushH * 0.7);
  ctx.addBox(g, innerW - 0.02, backCushH, 0.14, 0, h - backCushH / 2, -d / 2 + backD * 0.75 + 0.06, cushionMat, { rotX: -0.1 });

  // Lumbar accent pillow
  ctx.addSphere(g, innerW * 0.36, 0.11, 0.055, 0, seatY + seatCushH + 0.09, -d / 2 + backD + 0.13, pillowMat, { wSegs: 10, hSegs: 8 });
}

/** 4. Dining Chair — 4 tapered splayed legs, under-seat apron, padded seat, curved 3-panel backrest. */
function buildDiningChair(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const woodMat = ctx.getMat({ color: shiftColor(color, -0.12), roughness: 0.72, metalness: 0.03 });
  const seatMat = ctx.getMat({ color, roughness: 0.82, metalness: 0.02 });

  const seatTopY = Math.min(0.47, h * 0.56);
  const seatThick = 0.045;
  const legH = seatTopY - seatThick;
  const lx = w / 2 - 0.045;
  const lz = d / 2 - 0.045;

  // 4 tapered legs
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    ctx.addCyl(g, 0.02, 0.013, legH, sx * lx, legH / 2, sz * lz, woodMat, {
      segs: 8,
      rotZ: sx * 0.05,
      rotX: -sz * 0.05,
    });
  }

  // Seat apron frame & H-stretcher
  const apronY = legH - 0.02;
  ctx.addBox(g, w - 0.09, 0.035, 0.024, 0, apronY, -lz, woodMat);
  ctx.addBox(g, w - 0.09, 0.035, 0.024, 0, apronY, lz, woodMat);
  ctx.addBox(g, 0.024, 0.035, d - 0.09, -lx, apronY, 0, woodMat);
  ctx.addBox(g, 0.024, 0.035, d - 0.09, lx, apronY, 0, woodMat);
  ctx.addBox(g, w - 0.11, 0.018, 0.018, 0, legH * 0.36, 0, woodMat);

  // Upholstered/contoured seat pad
  ctx.addBox(g, w, seatThick * 0.72, d, 0, seatTopY - seatThick * 0.64, 0, woodMat);
  ctx.addBox(g, w - 0.02, seatThick * 0.55, d - 0.02, 0, seatTopY - seatThick * 0.25, 0.005, seatMat);

  // 2 rear stiles rising to h
  const backH = h - seatTopY;
  for (const side of [-1, 1]) {
    ctx.addCyl(g, 0.016, 0.018, backH, side * (w / 2 - 0.045), seatTopY + backH / 2, -d / 2 + 0.035, woodMat, {
      segs: 8,
      rotX: -0.08,
    });
  }

  // Curved 3-segment enveloping backrest crest rail + mid rail
  const crestH = Math.min(0.18, backH * 0.52);
  const crestY = h - crestH / 2;
  const centerW = w * 0.56;
  const wingW = w * 0.24;
  ctx.addBox(g, centerW, crestH, 0.026, 0, crestY, -d / 2 + 0.025, seatMat, { rotX: -0.08 });
  ctx.addBox(g, wingW, crestH * 0.94, 0.024, -(centerW / 2 + wingW * 0.42), crestY, -d / 2 + 0.055, seatMat, {
    rotY: 0.34,
    rotX: -0.06,
  });
  ctx.addBox(g, wingW, crestH * 0.94, 0.024, centerW / 2 + wingW * 0.42, crestY, -d / 2 + 0.055, seatMat, {
    rotY: -0.34,
    rotX: -0.06,
  });
  // Lower horizontal rail
  ctx.addBox(g, w - 0.09, 0.025, 0.02, 0, seatTopY + backH * 0.26, -d / 2 + 0.035, woodMat);
}

/** 5. Bar Stool — 4 slender tapered legs, circular chrome footrest ring, cushioned seat, low curved back lip. */
function buildBarStool(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const seatMat = ctx.getMat({ color, roughness: 0.78, metalness: 0.05 });
  const frameMat = pal.darkMetal;

  const backLipH = Math.min(0.11, h * 0.15);
  const seatTopY = h - backLipH;
  const seatThick = 0.055;
  const legH = seatTopY - seatThick;
  const rSeat = Math.min(w, d) / 2;
  const legR = rSeat * 0.82;

  // 4 splayed steel legs
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const lx = Math.cos(a) * legR;
    const lz = Math.sin(a) * legR;
    ctx.addCyl(g, 0.013, 0.011, legH, lx, legH / 2, lz, frameMat, {
      segs: 8,
      rotZ: Math.cos(a) * 0.07,
      rotX: -Math.sin(a) * 0.07,
    });
  }

  // Circular chrome footrest ring + cross braces
  const ringY = legH * 0.34;
  ctx.addTorus(g, legR * 0.92, 0.01, 0, ringY, 0, pal.chrome, { rotX: Math.PI / 2, rSegs: 8, tSegs: 16 });
  ctx.addBox(g, legR * 1.75, 0.012, 0.012, 0, ringY, 0, frameMat);
  ctx.addBox(g, 0.012, 0.012, legR * 1.75, 0, ringY, 0, frameMat);

  // Rounded upholstered seat pan matching exact width/depth (rTop/rBot = 1/0.94 -> scale by 0.94)
  const seatMesh = ctx.addCyl(g, rSeat, rSeat * 0.94, seatThick, 0, seatTopY - seatThick / 2, 0, seatMat, { segs: 16 });
  seatMesh.scale.set((w / 2) * 0.94, seatThick, (d / 2) * 0.94);

  // Low sculpted curved back lip reaching h
  ctx.addBox(g, w * 0.74, backLipH, 0.032, 0, seatTopY + backLipH / 2, -d / 2 + 0.03, seatMat, { rotX: -0.1 });
  for (const side of [-1, 1]) {
    ctx.addBox(g, w * 0.22, backLipH * 0.85, 0.028, side * (w * 0.38), seatTopY + backLipH * 0.44, -d / 2 + 0.072, seatMat, {
      rotY: -side * 0.55,
    });
  }
}

/** 6. Office Chair — 5-star caster base, gas cylinder, contoured seat, curved lumbar backrest, T-armrests. */
function buildOfficeChair(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const seatMat = ctx.getMat({ color, roughness: 0.85, metalness: 0.05 });
  const frameMat = pal.darkMetal;

  const casterH = 0.05;
  const hubY = casterH + 0.04;
  const seatY = Math.min(0.46, h * 0.5);
  const starR = Math.min(w, d) * 0.485;

  // 5-star radial base + 5 casters
  ctx.addCyl(g, 0.035, 0.038, 0.06, 0, hubY, 0, frameMat, { segs: 10 });
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 + Math.PI / 2;
    const ex = Math.cos(a) * starR;
    const ez = Math.sin(a) * starR;
    ctx.addBox(g, starR, 0.024, 0.03, ex * 0.5, hubY - 0.01, ez * 0.5, frameMat, { rotY: -a });
    ctx.addCyl(g, 0.024, 0.024, 0.028, ex, casterH / 2, ez, pal.castIron, { segs: 8, rotZ: Math.PI / 2, rotY: a });
  }

  // Pneumatic gas lift cylinder & tilt mechanism
  const cylH = seatY - hubY - 0.04;
  ctx.addCyl(g, 0.024, 0.028, cylH, 0, hubY + cylH / 2, 0, pal.chrome, { segs: 10 });
  ctx.addBox(g, 0.16, 0.045, 0.2, 0, seatY - 0.035, 0, frameMat);

  // Ergonomic seat cushion
  const seatW = w * 0.84;
  const seatD = d * 0.86;
  ctx.addBox(g, seatW, 0.055, seatD, 0, seatY, 0.035, seatMat);

  // T-shaped armrests
  const armH = 0.2;
  for (const side of [-1, 1]) {
    const ax = side * (w / 2 - 0.03);
    ctx.addBox(g, 0.026, armH, 0.032, ax, seatY + armH / 2, 0.02, frameMat);
    ctx.addBox(g, 0.058, 0.026, d * 0.48, ax, seatY + armH + 0.01, 0.03, frameMat);
  }

  // Curved lumbar spine + breathable backrest reaching h
  const backH = h - seatY;
  ctx.addBox(g, 0.05, backH * 0.72, 0.03, 0, seatY + backH * 0.36, -d / 2 + 0.045, frameMat, { rotX: -0.07 });
  ctx.addBox(g, seatW * 0.92, backH * 0.88, 0.04, 0, h - (backH * 0.88) / 2, -d / 2 + 0.07, seatMat, { rotX: -0.06 });
}

/** 7. Dining Table — beveled tabletop (top slab + under-bevel), recessed apron, 4 tapered legs + glides. */
function buildDiningTable(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const topMat = ctx.getMat({ color, roughness: 0.56, metalness: 0.03 });
  const bevelMat = ctx.getMat({ color: shiftColor(color, -0.06), roughness: 0.64, metalness: 0.03 });
  const legMat = ctx.getMat({ color: shiftColor(color, -0.14), roughness: 0.68, metalness: 0.03 });

  const topThick = Math.min(0.042, h * 0.06);
  const bevelH = topThick * 0.4;
  const slabH = topThick - bevelH;
  const apronH = Math.min(0.075, h * 0.11);
  const legH = h - topThick;

  // Beveled tabletop: crisp top surface + slightly inset chamfered under-edge
  ctx.addBox(g, w, slabH, d, 0, h - slabH / 2, 0, topMat);
  ctx.addBox(g, w - 0.024, bevelH, d - 0.024, 0, h - slabH - bevelH / 2, 0, bevelMat);

  // Recessed perimeter apron
  const insetX = Math.min(0.11, w * 0.08);
  const insetZ = Math.min(0.1, d * 0.11);
  const apW = w - insetX * 2;
  const apD = d - insetZ * 2;
  const apronY = h - topThick - apronH / 2;
  ctx.addBox(g, apW, apronH, 0.026, 0, apronY, -apD / 2, legMat);
  ctx.addBox(g, apW, apronH, 0.026, 0, apronY, apD / 2, legMat);
  ctx.addBox(g, 0.026, apronH, apD, -apW / 2, apronY, 0, legMat);
  ctx.addBox(g, 0.026, apronH, apD, apW / 2, apronY, 0, legMat);

  // Central support beam for large dining tables
  if (w >= 2.1) {
    ctx.addBox(g, apW - 0.06, apronH * 0.7, 0.035, 0, apronY, 0, legMat);
  }

  // 4 tapered architectural legs with brass floor glides
  const lx = apW / 2;
  const lz = apD / 2;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.034, 0.022, legH - 0.02, px, 0.02 + (legH - 0.02) / 2, pz, legMat, { segs: 8 });
    ctx.addCyl(g, 0.022, 0.02, 0.02, px, 0.01, pz, pal.brass, { segs: 8 });
  }
}

/** 8. Coffee Table — beveled tabletop, slim apron, 4 tapered splayed legs, recessed lower storage shelf. */
function buildCoffeeTable(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const topMat = ctx.getMat({ color, roughness: 0.56, metalness: 0.03 });
  const legMat = ctx.getMat({ color: shiftColor(color, -0.15), roughness: 0.68, metalness: 0.03 });

  const topH = Math.min(0.032, h * 0.08);
  const legH = h - topH;

  // Beveled top
  ctx.addBox(g, w, topH * 0.62, d, 0, h - topH * 0.31, 0, topMat);
  ctx.addBox(g, w - 0.02, topH * 0.38, d - 0.02, 0, h - topH * 0.81, 0, legMat);

  // Slim apron
  const lx = w / 2 - 0.08;
  const lz = d / 2 - 0.07;
  ctx.addBox(g, lx * 2, 0.04, lz * 2, 0, h - topH - 0.02, 0, legMat);

  // Lower recessed magazine shelf
  const shelfY = Math.max(0.11, h * 0.32);
  ctx.addBox(g, lx * 1.94, 0.022, lz * 1.9, 0, shelfY, 0, topMat);

  // 4 tapered legs with brass tips
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.024, 0.016, legH - 0.02, px, 0.02 + (legH - 0.02) / 2, pz, legMat, { segs: 8 });
    ctx.addCyl(g, 0.016, 0.014, 0.02, px, 0.01, pz, pal.brass, { segs: 8 });
  }
}

/** 9. Side Table — 4 tapered legs, beveled top, single drawer with brass knob, lower open shelf. */
function buildSideTable(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const bodyMat = ctx.getMat({ color, roughness: 0.62, metalness: 0.03 });
  const trimMat = ctx.getMat({ color: shiftColor(color, -0.09), roughness: 0.68, metalness: 0.03 });

  const topH = 0.026;
  const drawerBoxH = Math.min(0.16, h * 0.32);
  const legH = h - topH;
  const lx = w / 2 - 0.038;
  const lz = d / 2 - 0.038;

  // Beveled top
  ctx.addBox(g, w, topH, d, 0, h - topH / 2, 0, bodyMat);
  // 4 tapered legs
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.018, 0.013, legH, px, legH / 2, pz, trimMat, { segs: 8 });
  }
  // Upper drawer box + recessed front + brass knob
  const drawerY = h - topH - drawerBoxH / 2;
  ctx.addBox(g, w - 0.03, drawerBoxH, d - 0.03, 0, drawerY, 0, trimMat);
  ctx.addBox(g, w - 0.06, drawerBoxH - 0.025, 0.018, 0, drawerY, d / 2 - 0.012, bodyMat);
  ctx.addCyl(g, 0.011, 0.011, 0.018, 0, drawerY, d / 2 + 0.002, pal.brass, { segs: 10, rotX: Math.PI / 2 });
  // Lower shelf
  ctx.addBox(g, w - 0.06, 0.022, d - 0.06, 0, h * 0.25, 0, bodyMat);
}

/** 10. Desk — beveled desktop, cable grommet, right 3-drawer pedestal with pulls, left open steel/wood frame. */
function buildDesk(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const topMat = ctx.getMat({ color, roughness: 0.56, metalness: 0.03 });
  const pedMat = ctx.getMat({ color: shiftColor(color, -0.06), roughness: 0.62, metalness: 0.03 });
  const frontMat = ctx.getMat({ color: shiftColor(color, 0.03), roughness: 0.58, metalness: 0.03 });

  const topH = 0.034;
  const bodyH = h - topH;

  // Beveled desktop + dark cable grommet
  ctx.addBox(g, w, topH * 0.65, d, 0, h - topH * 0.325, 0, topMat);
  ctx.addBox(g, w - 0.018, topH * 0.35, d - 0.018, 0, h - topH * 0.825, 0, pedMat);
  ctx.addCyl(g, 0.032, 0.032, 0.004, -w * 0.22, h + 0.001, -d * 0.34, pal.darkMetal, { segs: 12, cast: false });

  // Right-side 3-drawer pedestal unit
  const pedW = Math.min(0.44, w * 0.3);
  const pedX = w / 2 - pedW / 2 - 0.02;
  const pedD = d - 0.05;
  const plinthH = 0.05;
  const cabH = bodyH - plinthH;
  ctx.addBox(g, pedW - 0.03, plinthH, pedD - 0.04, pedX, plinthH / 2, -0.01, pal.toeKick);
  ctx.addBox(g, pedW, cabH, pedD, pedX, plinthH + cabH / 2, 0, pedMat);

  // 3 recessed drawer fronts + slim metal pulls
  const numDrawers = 3;
  const gap = 0.012;
  const drH = (cabH - gap * (numDrawers + 1)) / numDrawers;
  for (let i = 0; i < numDrawers; i++) {
    const dy = plinthH + gap + drH / 2 + i * (drH + gap);
    ctx.addBox(g, pedW - 0.022, drH, 0.018, pedX, dy, pedD / 2 + 0.008, frontMat);
    ctx.addBox(g, pedW * 0.34, 0.012, 0.016, pedX, dy + drH * 0.14, pedD / 2 + 0.02, pal.brushedSteel);
  }

  // Left-side architectural open frame legs + rear modesty rail
  const leftX = -w / 2 + 0.05;
  const lz = d / 2 - 0.06;
  ctx.addBox(g, 0.042, bodyH, 0.042, leftX, bodyH / 2, -lz, pal.darkMetal);
  ctx.addBox(g, 0.042, bodyH, 0.042, leftX, bodyH / 2, lz, pal.darkMetal);
  ctx.addBox(g, 0.034, 0.034, d - 0.12, leftX, 0.08, 0, pal.darkMetal);
  ctx.addBox(g, 0.034, 0.034, d - 0.12, leftX, bodyH - 0.03, 0, pal.darkMetal);

  // Under-desk modesty apron linking left frame to pedestal
  const spanW = Math.max(0.2, w - pedW - 0.08);
  ctx.addBox(g, spanW, Math.min(0.24, bodyH * 0.36), 0.022, -w / 2 + 0.06 + spanW / 2, bodyH - 0.13, -d / 2 + 0.08, pedMat);
}

/** 11. Beds (Single/Double/Queen/King) — frame, legs, paneled headboard, mattress, folded duvet, 1 or 2 pillows. */
function buildBed(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const frameWood = ctx.getMat({ color: '#7e6a56', roughness: 0.72, metalness: 0.03 });
  const headMat = ctx.getMat({ color: '#6b5a49', roughness: 0.76, metalness: 0.02 });
  const headPanelMat = ctx.getMat({ color: shiftColor(color, -0.05), roughness: 0.88, metalness: 0.0 });
  const duvetMat = ctx.getMat({ color, roughness: 0.92, metalness: 0.0 });
  const throwMat = ctx.getMat({ color: shiftColor(color, -0.14, 0.06), roughness: 0.94, metalness: 0.0 });

  const legH = 0.09;
  const frameH = Math.min(0.2, h * 0.21);
  const mattH = Math.min(0.22, h * 0.23);
  const headD = 0.09;

  // 4 short wooden legs
  const lx = w / 2 - 0.07;
  const lz = d / 2 - 0.07;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.028, 0.022, legH, px, legH / 2, pz, pal.woodDark, { segs: 8 });
  }

  // Timber perimeter bed frame
  ctx.addBox(g, w, frameH, d - headD * 0.4, 0, legH + frameH / 2, headD * 0.2, frameWood);

  // Tall paneled/upholstered headboard reaching exact h
  ctx.addBox(g, w, h, headD, 0, h / 2, -d / 2 + headD / 2, headMat);
  // Upholstered inset headboard panels
  const panelCount = w > 1.25 ? 2 : 1;
  const panelAreaW = w - 0.14;
  const panelW = (panelAreaW - (panelCount - 1) * 0.04) / panelCount;
  const panelH = Math.max(0.25, h - (legH + frameH + mattH * 0.6) - 0.08);
  const panelY = h - 0.06 - panelH / 2;
  for (let i = 0; i < panelCount; i++) {
    const px = -panelAreaW / 2 + panelW / 2 + i * (panelW + 0.04);
    ctx.addBox(g, panelW, panelH, 0.026, px, panelY, -d / 2 + headD + 0.01, headPanelMat);
  }

  // Crisp white fitted sheet mattress
  const mattW = w - 0.08;
  const mattD = d - headD - 0.05;
  const mattY = legH + frameH + mattH / 2 - 0.03;
  const mattZ = -d / 2 + headD + mattD / 2 + 0.01;
  ctx.addBox(g, mattW, mattH, mattD, 0, mattY, mattZ, pal.linenWhite);

  // Folded duvet covering lower 72% of mattress + folded top cuff + foot blanket runner
  const duvetD = mattD * 0.72;
  const duvetTopY = mattY + mattH / 2 + 0.038;
  const duvetZ = mattZ + (mattD - duvetD) / 2;
  ctx.addBox(g, mattW + 0.03, 0.075, duvetD, 0, duvetTopY - 0.02, duvetZ, duvetMat);
  // Folded turn-back cuff
  ctx.addBox(g, mattW + 0.035, 0.042, 0.16, 0, duvetTopY + 0.022, duvetZ - duvetD / 2 + 0.08, pal.linenWhite);
  // Textured foot runner throw
  ctx.addBox(g, mattW + 0.045, 0.03, Math.min(0.46, duvetD * 0.34), 0, duvetTopY + 0.02, duvetZ + duvetD * 0.27, throwMat);

  // Plump sculpted pillows (2 for double/queen/king, 1 for single)
  const pillowY = mattY + mattH / 2 + 0.065;
  const pillowZ = -d / 2 + headD + 0.26;
  if (w > 1.2) {
    const pw = Math.min(0.64, w * 0.38);
    ctx.addSphere(g, pw / 2, 0.075, 0.19, -w * 0.23, pillowY, pillowZ, pal.linenWhite, { rotX: 0.14, wSegs: 12, hSegs: 8 });
    ctx.addSphere(g, pw / 2, 0.075, 0.19, w * 0.23, pillowY, pillowZ, pal.linenWhite, { rotX: 0.14, wSegs: 12, hSegs: 8 });
  } else {
    const pw = Math.min(0.62, w * 0.64);
    ctx.addSphere(g, pw / 2, 0.075, 0.19, 0, pillowY, pillowZ, pal.linenWhite, { rotX: 0.14, wSegs: 12, hSegs: 8 });
  }
}

/** 12. Bedside Nightstand — legs, recessed drawer + pull, open cubby, AND warm glowing bedside lamp within h. */
function buildNightstand(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const woodMat = ctx.getMat({ color, roughness: 0.64, metalness: 0.03 });
  const darkWood = ctx.getMat({ color: shiftColor(color, -0.1), roughness: 0.7, metalness: 0.03 });
  const shadeMat = ctx.getMat({
    color: '#f5ebd6',
    roughness: 0.78,
    metalness: 0.0,
    emissive: '#ffdf9a',
    emissiveIntensity: 0.45,
    doubleSide: true,
  });

  // Allocate 68% of height to cabinet body + legs, top 32% to compact mushroom/dome bedside lamp (exact h!)
  const tableH = h * 0.68;
  const lampH = h - tableH;
  const legH = tableH * 0.28;
  const bodyH = tableH - legH;

  // 4 tapered legs
  const lx = w / 2 - 0.045;
  const lz = d / 2 - 0.045;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.017, 0.012, legH, px, legH / 2, pz, darkWood, { segs: 8 });
  }

  // Cabinet carcass: open bottom cubby + top drawer box
  ctx.addBox(g, w, 0.022, d, 0, legH + 0.011, 0, woodMat);
  ctx.addBox(g, w, 0.024, d, 0, tableH - 0.012, 0, woodMat);
  ctx.addBox(g, 0.02, bodyH, d - 0.01, -w / 2 + 0.01, legH + bodyH / 2, 0, darkWood);
  ctx.addBox(g, 0.02, bodyH, d - 0.01, w / 2 - 0.01, legH + bodyH / 2, 0, darkWood);
  ctx.addBox(g, w - 0.02, bodyH, 0.016, 0, legH + bodyH / 2, -d / 2 + 0.008, darkWood);

  // Recessed upper drawer front + brushed brass bar handle
  const drH = bodyH * 0.48;
  const drY = tableH - 0.024 - drH / 2;
  ctx.addBox(g, w - 0.04, drH, d - 0.04, 0, drY, 0, darkWood);
  ctx.addBox(g, w - 0.048, drH - 0.014, 0.018, 0, drY, d / 2 - 0.01, woodMat);
  ctx.addBox(g, Math.min(0.11, w * 0.28), 0.011, 0.016, 0, drY, d / 2 + 0.004, pal.brass);

  // Compact modern bedside lamp sitting neatly on the tabletop (reaches exact h)
  const lampX = w * 0.12;
  const lampZ = -d * 0.08;
  const baseH = lampH * 0.38;
  const shadeH = lampH * 0.58;
  const shadeR = Math.min(w * 0.22, d * 0.22, 0.095);
  ctx.addCyl(g, shadeR * 0.45, shadeR * 0.58, baseH, lampX, tableH + baseH / 2, lampZ, pal.brass, { segs: 12 });
  ctx.addCyl(g, 0.009, 0.009, lampH * 0.42, lampX, tableH + baseH + lampH * 0.14, lampZ, pal.brass, { segs: 8 });
  ctx.addCyl(g, shadeR * 0.72, shadeR, shadeH, lampX, h - shadeH / 2, lampZ, shadeMat, { segs: 14, open: true });
  ctx.addSphere(g, shadeR * 0.28, shadeR * 0.28, shadeR * 0.28, lampX, h - shadeH * 0.55, lampZ, pal.warmGlow, {
    wSegs: 8,
    hSegs: 6,
    cast: false,
  });
}

/** 13. Wardrobe / Coat Closet — recessed toe-kick, crown trim, sliding PAX doors or paneled shaker doors. */
function buildWardrobe(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  color: string,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const lowerName = (spec.name ?? '').toLowerCase();
  const isSlidingPax = lowerName.includes('pax') || lowerName.includes('sliding');
  const carcassMat = ctx.getMat({ color: shiftColor(color, -0.04), roughness: 0.64, metalness: 0.03 });
  // Wood-grain door finish when the caller passes PBR maps (PAX wardrobes: oak veneer), else a plain colour.
  const doorMat = spec.kitchenPbr
    ? ctx.getMat({
        color: '#ffffff',
        roughness: spec.kitchenPbr.roughness ?? 0.55,
        metalness: spec.kitchenPbr.metalness ?? 0.03,
        kitchenFinishId: spec.kitchenFinishId ?? 'wardrobe-wood',
        kitchenPbr: spec.kitchenPbr,
      })
    : ctx.getMat({ color, roughness: isSlidingPax ? 0.42 : 0.56, metalness: 0.04 });
  const recessMat = ctx.getMat({ color: shiftColor(color, -0.08), roughness: 0.68, metalness: 0.03 });

  const kickH = Math.min(0.09, h * 0.05);
  const crownH = isSlidingPax ? 0.024 : 0.04;
  const bodyH = Math.max(0.2, h - kickH - crownH);
  const bodyD = d - (isSlidingPax ? 0.04 : 0.025);

  // Recessed toe-kick
  ctx.addBox(g, w - 0.04, kickH, d - 0.07, 0, kickH / 2, -0.02, pal.toeKick);
  // Main carcass
  ctx.addBox(g, w, bodyH, bodyD, 0, kickH + bodyH / 2, -d / 2 + bodyD / 2, carcassMat);
  // Top cap / rail track reaching exact h
  ctx.addBox(g, w, crownH, d, 0, h - crownH / 2, 0, doorMat);

  if (isSlidingPax) {
    // 2 wide overlapping sliding doors on recessed brushed-aluminum top/bottom tracks
    const trackH = 0.016;
    const panelH = bodyH - trackH * 2;
    const panelY = kickH + bodyH / 2;
    const panelW = w / 2 + 0.015;
    const trackZ = d / 2 - 0.02;
    ctx.addBox(g, w - 0.008, trackH, 0.036, 0, kickH + trackH / 2, trackZ, pal.brushedSteel);
    ctx.addBox(g, w - 0.008, trackH, 0.036, 0, kickH + bodyH - trackH / 2, trackZ, pal.brushedSteel);

    // Left rear sliding panel + right front sliding panel (staggered 2 cm in Z)
    const rearZ = d / 2 - 0.028;
    const frontZ = d / 2 - 0.008;
    ctx.addBox(g, panelW, panelH, 0.016, -w / 4 + 0.005, panelY, rearZ, doorMat);
    ctx.addBox(g, panelW, panelH, 0.016, w / 4 - 0.005, panelY, frontZ, doorMat);
    // Crisp anodized aluminum vertical grip stiles along outer edges
    ctx.addBox(g, 0.016, panelH, 0.018, -w / 2 + 0.01, panelY, rearZ + 0.002, pal.brushedSteel);
    ctx.addBox(g, 0.016, panelH, 0.018, w / 2 - 0.01, panelY, frontZ + 0.002, pal.brushedSteel);
    return;
  }

  // Double (or triple for wide > 1.7m) recessed shaker door panels + tall handles
  const doors = w >= 1.7 ? 3 : 2;
  const gap = 0.01;
  const doorW = (w - gap * (doors + 1)) / doors;
  const doorH = bodyH - 0.016;
  const doorY = kickH + bodyH / 2;
  const doorFrontZ = d / 2 - 0.012;

  for (let i = 0; i < doors; i++) {
    const dx = -w / 2 + gap + doorW / 2 + i * (doorW + gap);
    // Door stile slab
    ctx.addBox(g, doorW, doorH, 0.02, dx, doorY, doorFrontZ, doorMat);
    // Recessed inner panel for authentic shaker depth
    ctx.addBox(g, doorW * 0.76, doorH * 0.86, 0.008, dx, doorY, doorFrontZ + 0.008, recessMat);
    // Vertical brushed metal handle positioned near meeting center
    const handleSide = i % 2 === 0 ? 1 : -1;
    const hx = dx + handleSide * (doorW / 2 - 0.045);
    const handleY = Math.min(doorY, 1.08);
    ctx.addCyl(g, 0.007, 0.007, Math.min(0.28, doorH * 0.18), hx, handleY, doorFrontZ + 0.022, pal.brushedSteel, { segs: 8 });
  }
}

/** 14. Chest of Drawers / Dresser — plinth feet, beveled top overhang, multi-tier drawers with pulls. */
function buildDresser(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const bodyMat = ctx.getMat({ color: shiftColor(color, -0.05), roughness: 0.65, metalness: 0.03 });
  const frontMat = ctx.getMat({ color, roughness: 0.58, metalness: 0.03 });

  const kickH = 0.07;
  const topH = 0.03;
  const bodyH = h - kickH - topH;

  // Plinth base + carcass + top slab
  ctx.addBox(g, w - 0.05, kickH, d - 0.06, 0, kickH / 2, -0.015, pal.toeKick);
  ctx.addBox(g, w - 0.02, bodyH, d - 0.03, 0, kickH + bodyH / 2, -0.01, bodyMat);
  ctx.addBox(g, w, topH, d, 0, h - topH / 2, 0, frontMat);

  // 2 columns × 3 rows (or 1 col if narrow) of recessed drawer fronts + pulls
  const cols = w >= 1.0 ? 2 : 1;
  const rows = 3;
  const gap = 0.012;
  const colW = (w - 0.04 - gap * (cols + 1)) / cols;
  const rowH = (bodyH - gap * (rows + 1)) / rows;
  const frontZ = d / 2 - 0.012;

  for (let c = 0; c < cols; c++) {
    const cx = -(w - 0.04) / 2 + gap + colW / 2 + c * (colW + gap);
    for (let r = 0; r < rows; r++) {
      const ry = kickH + gap + rowH / 2 + r * (rowH + gap);
      ctx.addBox(g, colW, rowH, 0.02, cx, ry, frontZ, frontMat);
      ctx.addBox(g, Math.min(0.14, colW * 0.3), 0.012, 0.018, cx, ry + rowH * 0.1, frontZ + 0.016, pal.brass);
    }
  }
}

/** 15. Tall Bookshelf — plinth, side uprights, back panel, real shelves, subtle books & ceramic decor. */
function buildBookshelf(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const woodMat = ctx.getMat({ color, roughness: 0.68, metalness: 0.03 });
  const backMat = ctx.getMat({ color: shiftColor(color, -0.1), roughness: 0.76, metalness: 0.02 });
  const bookColors = ['#6e7c73', '#9d6854', '#55687a', '#c9b79c', '#7c6558'];
  const bookMats = bookColors.map((bc) => ctx.getMat({ color: bc, roughness: 0.85, metalness: 0.02 }));

  const sideT = 0.028;
  const kickH = 0.07;
  const shelfT = 0.024;
  const innerW = Math.max(0.15, w - sideT * 2);

  // Plinth + left/right uprights + full rear backing + top cornice
  ctx.addBox(g, w - 0.02, kickH, d - 0.03, 0, kickH / 2, -0.01, backMat);
  ctx.addBox(g, sideT, h, d, -w / 2 + sideT / 2, h / 2, 0, woodMat);
  ctx.addBox(g, sideT, h, d, w / 2 - sideT / 2, h / 2, 0, woodMat);
  ctx.addBox(g, innerW, h - kickH, 0.014, 0, kickH + (h - kickH) / 2, -d / 2 + 0.007, backMat);

  // Evenly spaced real shelves (bottom to top)
  const shelfCount = Math.max(4, Math.min(6, Math.round(h / 0.36)));
  const spanH = h - kickH - shelfT;
  for (let i = 0; i < shelfCount; i++) {
    const sy = kickH + shelfT / 2 + (i / (shelfCount - 1)) * spanH;
    ctx.addBox(g, innerW, shelfT, d - 0.015, 0, sy, 0.004, woodMat);

    // Add curated book clusters & small ceramic vase on middle shelves
    if (i < shelfCount - 1) {
      const clearH = spanH / (shelfCount - 1) - shelfT;
      const bookBaseY = sy + shelfT / 2;
      const clusterSide = i % 2 === 0 ? -1 : 1;
      const startX = clusterSide * (innerW * 0.24);
      const bookCount = 4;
      for (let b = 0; b < bookCount; b++) {
        const bw = Math.min(0.038, innerW * 0.07);
        const bh = clearH * (0.58 + ((i * 3 + b * 5) % 4) * 0.07);
        const bd = Math.min(d * 0.62, 0.19);
        const bx = startX + (b - 1.5) * (bw + 0.004);
        ctx.addBox(g, bw, bh, bd, bx, bookBaseY + bh / 2, -0.01, bookMats[(i + b) % bookMats.length]);
      }
      if (i === 1 || i === 3) {
        const vaseH = Math.min(0.16, clearH * 0.5);
        ctx.addCyl(g, 0.028, 0.042, vaseH, -clusterSide * innerW * 0.26, bookBaseY + vaseH / 2, 0.01, pal.ceramic, { segs: 10 });
      }
    }
  }
}

/** 16. Media / TV Console — low architectural credenza with media shelf + doors AND slim flatscreen TV on stand. */
function buildTvConsole(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const woodMat = ctx.getMat({ color, roughness: 0.62, metalness: 0.03 });
  const doorMat = ctx.getMat({ color: shiftColor(color, -0.07), roughness: 0.68, metalness: 0.03 });

  // Credenza spans 0..0.54*h, slim flatscreen TV on central stand sits 0.54*h..h (exact h!)
  const consoleH = Math.min(0.32, h * 0.56);
  const legH = consoleH * 0.28;
  const cabH = consoleH - legH;

  // 4 slender dark-metal legs
  const lx = w / 2 - 0.09;
  const lz = d / 2 - 0.06;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.015, 0.011, legH, px, legH / 2, pz, pal.darkMetal, { segs: 8 });
  }

  // Console top, bottom, sides, back, and center media shelf divider
  ctx.addBox(g, w, 0.022, d, 0, consoleH - 0.011, 0, woodMat);
  ctx.addBox(g, w, 0.02, d, 0, legH + 0.01, 0, woodMat);
  ctx.addBox(g, 0.022, cabH, d, -w / 2 + 0.011, legH + cabH / 2, 0, woodMat);
  ctx.addBox(g, 0.022, cabH, d, w / 2 - 0.011, legH + cabH / 2, 0, woodMat);
  ctx.addBox(g, w - 0.02, cabH, 0.016, 0, legH + cabH / 2, -d / 2 + 0.008, doorMat);

  // Left & right closed doors with brass pulls; center open media bay with shelf & sleek set-top box
  const sideW = w * 0.32;
  const innerH = cabH - 0.04;
  for (const side of [-1, 1]) {
    const cx = side * (w / 2 - sideW / 2 - 0.02);
    ctx.addBox(g, sideW, innerH, 0.018, cx, legH + cabH / 2, d / 2 - 0.012, doorMat);
    ctx.addBox(g, 0.08, 0.01, 0.015, cx - side * (sideW * 0.25), legH + cabH * 0.62, d / 2 + 0.002, pal.brass);
  }
  const midW = Math.max(0.2, w - sideW * 2 - 0.08);
  ctx.addBox(g, midW, 0.016, d - 0.05, 0, legH + cabH * 0.5, -0.01, woodMat);
  ctx.addBox(g, Math.min(0.32, midW * 0.62), 0.032, 0.16, 0, legH + 0.036, 0.02, pal.darkMetal);

  // Slim 16:9 flatscreen TV mounted on center pedestal stand reaching exact h
  const tvAvailH = h - consoleH;
  const standH = tvAvailH * 0.16;
  const screenH = tvAvailH - standH;
  const screenW = Math.min(w * 0.62, screenH * 1.95);
  const tvZ = -d * 0.08;
  // Base plate & neck
  ctx.addBox(g, Math.min(0.34, screenW * 0.45), 0.01, Math.min(0.18, d * 0.42), 0, consoleH + 0.005, tvZ, pal.darkMetal);
  ctx.addBox(g, 0.055, standH + 0.03, 0.024, 0, consoleH + standH / 2 + 0.01, tvZ - 0.01, pal.darkMetal);
  // Ultra-slim TV chassis + glossy dark screen plane
  const screenY = h - screenH / 2;
  ctx.addBox(g, screenW, screenH, 0.026, 0, screenY, tvZ, pal.castIron);
  ctx.addPlane(g, screenW * 0.96, screenH * 0.92, 0, screenY, tvZ + 0.014, pal.screenGlass);
}

/** 17. Kitchen Base Cabinet — dark toe-kick, PBR finish carcass & recessed door/drawer, handle, overhanging countertop (plus stainless sink + gooseneck tap for sink bases). */
function buildKitchenBase(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const lowerName = (spec.name ?? '').toLowerCase();
  const isVallstena = lowerName.includes('vallstena') || lowerName.includes('utility');
  const isWhiteQuartz =
    !isVallstena &&
    (lowerName.includes('sinarp') ||
      lowerName.includes('lockebo') ||
      lowerName.includes('quartz') ||
      lowerName.includes('vresjön') ||
      lowerName.includes('kallboda'));

  const kickH = Math.min(0.09, h * 0.11);
  const counterH = 0.04;
  const bodyH = Math.max(0.1, h - kickH - counterH);
  const cabD = d - 0.02;

  const frontMat = isVallstena
    ? ctx.getMat({ color: '#f3f2ee', roughness: 0.42, metalness: 0.02 })
    : pal.kitchenFront;
  const carcassMat = isVallstena
    ? ctx.getMat({ color: '#ecebe6', roughness: 0.48, metalness: 0.02 })
    : pal.kitchenCarcass;
  const handleMat = isVallstena || isWhiteQuartz ? pal.darkMetal : pal.brushedSteel;
  const counterMat = isWhiteQuartz
    ? ctx.getMat({ color: '#f4f3ef', roughness: 0.22, metalness: 0.04 })
    : pal.woodLight;

  // Square IKEA corner base (e.g. METOD ME 190S 87.5×87.5): L-shaped, fronts flush with the 62 cm runs on both
  // legs. Convention: back wall at local -Z, side wall at local +X (room in the -X/+Z quadrant).
  if (lowerName.includes('corner') && Math.abs(w - d) < 0.05 && w > 0.7) {
    const legD = 0.62;
    const ax0 = -w / 2;
    const ax1 = w / 2 - legD; // leg A (along back wall) stops where leg B begins
    const aLen = ax1 - ax0;
    const aZ = -d / 2 + legD / 2;
    const bX = w / 2 - legD / 2;
    const bz0 = -d / 2 + legD; // leg B exposed length (in front of leg A)
    const bLen = d / 2 - bz0;
    // toe-kicks (5 cm behind each front)
    ctx.addBox(g, aLen, kickH, legD - 0.07, (ax0 + ax1) / 2, kickH / 2, aZ - 0.025, pal.toeKick);
    ctx.addBox(g, legD - 0.07, kickH, d, bX + 0.025, kickH / 2, 0, pal.toeKick);
    // carcass legs
    ctx.addBox(g, aLen, bodyH, legD - 0.02, (ax0 + ax1) / 2, kickH + bodyH / 2, aZ - 0.01, carcassMat);
    ctx.addBox(g, legD - 0.02, bodyH, d, bX + 0.01, kickH + bodyH / 2, 0, carcassMat);
    // fronts: leg A faces +Z, leg B faces -X; drawer row + door like the neighbouring units
    const drH = Math.min(0.15, bodyH * 0.22);
    const doorH = bodyH - drH - 0.014;
    const yDr = kickH + doorH + 0.014 + drH / 2;
    const yDoor = kickH + doorH / 2;
    const fz = -d / 2 + legD - 0.009;
    const fx = w / 2 - legD + 0.009;
    for (const [yy, hh] of [[yDr, drH], [yDoor, doorH]] as const) {
      ctx.addBox(g, aLen - 0.012, hh, 0.018, (ax0 + ax1) / 2, yy, fz, frontMat);
      ctx.addBox(g, 0.018, hh, bLen - 0.012, fx, yy, (bz0 + d / 2) / 2, frontMat);
    }
    const hw = 0.143; // IKEA black handle 143 mm
    for (const yy of [yDr, kickH + doorH - 0.06]) {
      ctx.addBox(g, hw, 0.012, 0.022, (ax0 + ax1) / 2, yy, fz + 0.016, handleMat);
      ctx.addBox(g, 0.022, 0.012, hw, fx - 0.016, yy, (bz0 + d / 2) / 2, handleMat);
    }
    // L-shaped worktop reaching exact h
    ctx.addBox(g, aLen, counterH, legD, (ax0 + ax1) / 2, h - counterH / 2, aZ, counterMat);
    ctx.addBox(g, legD, counterH, d, bX, h - counterH / 2, 0, counterMat);
    return;
  }

  // Recessed toe-kick
  ctx.addBox(g, w - 0.016, kickH, d - 0.07, 0, kickH / 2, -0.025, pal.toeKick);
  // Carcass
  ctx.addBox(g, w, bodyH, cabD - 0.018, 0, kickH + bodyH / 2, -0.014, carcassMat);

  // Upper drawer + lower cabinet/drawer fronts
  const drH = Math.min(0.15, bodyH * 0.22);
  const doorH = bodyH - drH - 0.014;
  const frontZ = cabD / 2 - 0.008;
  ctx.addBox(g, w - 0.012, drH, 0.018, 0, kickH + doorH + 0.014 + drH / 2, frontZ, frontMat);
  ctx.addBox(g, w - 0.012, doorH, 0.018, 0, kickH + doorH / 2, frontZ, frontMat);

  // Handles (IKEA list: 20× black handle 143 mm on the SINARP / VALLSTENA fronts)
  const handleW = isVallstena || isWhiteQuartz ? 0.143 : Math.min(0.16, w * 0.34);
  ctx.addBox(g, handleW, 0.012, 0.022, 0, kickH + doorH + 0.014 + drH / 2, frontZ + 0.016, handleMat);
  ctx.addBox(g, handleW, 0.012, 0.022, 0, kickH + doorH - 0.06, frontZ + 0.016, handleMat);

  // Left oak waterfall end-panel on Atelier #17 utility base drawers (next to Kitchen door per IKEA render)
  if (lowerName.includes('#17')) {
    ctx.addBox(g, 0.028, h - counterH, d, -w / 2 - 0.014, (h - counterH) / 2, 0, pal.woodLight);
  }

  // Overhanging countertop reaching exact h
  ctx.addBox(g, w, counterH, d, 0, h - counterH / 2, 0, counterMat);

  // Recessed stainless-steel sink basin + chrome gooseneck mixer tap on sink bases
  if (
    lowerName.includes('sink') ||
    lowerName.includes('évier') ||
    lowerName.includes('evier') ||
    lowerName.includes('långudden') ||
    lowerName.includes('vresjön')
  ) {
    // IKEA worktop plans: VRESJÖN (LOCKEBO p54) cutout 722×426 mm, centred 367 mm from the wall;
    // LÅNGUDDEN (KARLBY p52) ≈540×500 mm. Other sinks keep the generic size.
    const isVresjon = lowerName.includes('vresjön');
    const isLangudden = lowerName.includes('långudden');
    const sinkW = isVresjon ? 0.722 : isLangudden ? 0.54 : Math.min(0.54, w - 0.08);
    const sinkD = isVresjon ? 0.426 : isLangudden ? 0.5 : Math.min(0.42, d - 0.16);
    const sinkZ = isVresjon ? 0.367 - d / 2 : isLangudden ? 0.035 : 0.02;
    ctx.addBox(g, sinkW, 0.01, sinkD, 0, h + 0.004, sinkZ, pal.brushedSteel);
    ctx.addBox(g, sinkW - 0.055, 0.012, sinkD - 0.055, 0, h + 0.006, sinkZ, pal.darkMetal);
    ctx.addCyl(g, 0.024, 0.024, 0.004, 0, h + 0.013, sinkZ, pal.chrome, { segs: 10, cast: false });

    const tapZ = sinkZ - sinkD / 2 - 0.03;
    const riserH = 0.16;
    const archR = 0.045;
    ctx.addCyl(g, 0.016, 0.02, 0.016, 0, h + 0.008, tapZ, pal.chrome, { segs: 10 });
    ctx.addCyl(g, 0.008, 0.009, riserH, 0, h + riserH / 2, tapZ, pal.chrome, { segs: 8 });
    ctx.addTorus(g, archR, 0.007, 0, h + riserH, tapZ + archR, pal.chrome, {
      rotY: Math.PI / 2,
      arc: Math.PI,
      rSegs: 6,
      tSegs: 10,
    });
  }
}

/** 18. Kitchen Tall Cabinet / Fridge / Oven Tower / White VMC Chase — toe-kick, PBR doors, single or double built-in ovens. */
function buildKitchenTall(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const lowerName = (spec.name ?? '').toLowerCase();

  // Full-height matte-white 2-door cabinet housing the double-flow VMC heat exchanger & hoover storage
  if (lowerName.includes('vmc')) {
    const cabWhite = ctx.getMat({ color: '#f4f2ed', roughness: 0.72, metalness: 0.02 });
    const doorWhite = ctx.getMat({ color: '#f7f5f0', roughness: 0.65, metalness: 0.02 });
    const plinthMat = ctx.getMat({ color: '#dad6ce', roughness: 0.82, metalness: 0.02 });
    const seamMat = ctx.getMat({ color: '#585550', roughness: 0.85, metalness: 0.05 });

    const vmcKickH = 0.07;
    const vmcBodyH = Math.max(0.4, h - vmcKickH);
    const doorT = 0.022;
    const revealGap = 0.008;
    const carcassD = Math.max(0.1, d - doorT - revealGap);
    const frontFaceZ = d / 2 - doorT / 2;

    // Subtle recessed plinth + full-height white carcass inset behind the door plane
    ctx.addBox(g, w - 0.016, vmcKickH, Math.max(0.08, d - 0.045), 0, vmcKickH / 2, -0.022, plinthMat);
    ctx.addBox(g, w, vmcBodyH, carcassD, 0, vmcKickH + vmcBodyH / 2, -(doorT + revealGap) / 2, cabWhite);

    // Clean recessed dark backing inside the reveal gap (zero coplanar faces with carcass or doors)
    ctx.addBox(
      g,
      w - 0.008,
      vmcBodyH - 0.008,
      revealGap - 0.002,
      0,
      vmcKickH + vmcBodyH / 2,
      d / 2 - doorT - revealGap / 2,
      seamMat
    );

    // Two equal full-height white doors facing +Z (into the kitchen)
    const centerGap = 0.010;
    const edgeInset = 0.005;
    const doorW = (w - edgeInset * 2 - centerGap) / 2;
    const doorH = vmcBodyH - 0.012;
    const doorY = vmcKickH + vmcBodyH / 2;
    for (const side of [-1, 1]) {
      const dx = side * (doorW / 2 + centerGap / 2);
      ctx.addBox(g, doorW, doorH, doorT, dx, doorY, frontFaceZ, doorWhite);

      // Sleek matte-black vertical bar handle near center seam at ergonomic height (matching SINARP handles)
      const hx = side * (centerGap / 2 + 0.045);
      const hy = Math.min(h - 0.45, 1.08);
      const handleLen = 0.28;
      ctx.addBox(g, 0.012, handleLen, 0.014, hx, hy, frontFaceZ + doorT / 2 + 0.018, pal.darkMetal);
      ctx.addBox(g, 0.012, 0.012, 0.018, hx, hy + handleLen / 2 - 0.02, frontFaceZ + doorT / 2 + 0.008, pal.darkMetal);
      ctx.addBox(g, 0.012, 0.012, 0.018, hx, hy - handleLen / 2 + 0.02, frontFaceZ + doorT / 2 + 0.008, pal.darkMetal);
    }
    return;
  }

  const kickH = 0.09;
  const bodyH = Math.max(0.3, h - kickH);
  const cabD = d - 0.02;
  const frontZ = d / 2 - 0.01;
  const isOven = lowerName.includes('oven');
  const isDoubleOven = lowerName.includes('double-oven') || lowerName.includes('2×');
  const handleMat = lowerName.includes('sinarp') ? pal.darkMetal : pal.brushedSteel;

  // Recessed toe-kick + main tall carcass (kitchenFinishId PBR!)
  ctx.addBox(g, w - 0.02, kickH, d - 0.07, 0, kickH / 2, -0.025, pal.toeKick);
  ctx.addBox(g, w, bodyH, cabD, 0, kickH + bodyH / 2, -0.01, pal.kitchenCarcass);

  if (isOven && isDoubleOven) {
    // Double stacked built-in ovens (2× SPJUTBO per IKEA 3D renders)
    const lowH = bodyH * 0.25;
    const singleOvenH = Math.min(0.46, bodyH * 0.21);
    const ovenGap = 0.018;
    const totalOvenH = singleOvenH * 2 + ovenGap;
    const upH = Math.max(0.2, bodyH - lowH - totalOvenH - 0.02);

    // Lower oak storage drawer
    ctx.addBox(g, w - 0.014, lowH, 0.02, 0, kickH + lowH / 2, frontZ, pal.kitchenFront);
    ctx.addBox(g, Math.min(0.18, w * 0.35), 0.012, 0.02, 0, kickH + lowH - 0.06, frontZ + 0.016, handleMat);

    // Two stacked black-glass ovens
    for (let idx = 0; idx < 2; idx++) {
      const oy = kickH + lowH + 0.01 + singleOvenH / 2 + idx * (singleOvenH + ovenGap);
      ctx.addBox(g, w - 0.02, singleOvenH, 0.024, 0, oy, frontZ, pal.darkMetal);
      ctx.addBox(g, w - 0.07, singleOvenH * 0.62, 0.01, 0, oy - singleOvenH * 0.08, frontZ + 0.012, pal.screenGlass);
      ctx.addBox(g, w - 0.05, singleOvenH * 0.14, 0.012, 0, oy + singleOvenH * 0.36, frontZ + 0.011, pal.darkMetal);
      ctx.addBox(g, w * 0.72, 0.014, 0.026, 0, oy + singleOvenH * 0.22, frontZ + 0.024, pal.chrome);
    }

    // Upper oak cabinet door
    const upY = kickH + lowH + totalOvenH + 0.02 + upH / 2;
    ctx.addBox(g, w - 0.014, upH, 0.02, 0, upY, frontZ, pal.kitchenFront);
    ctx.addBox(g, 0.012, 0.18, 0.02, w / 2 - 0.05, upY - upH * 0.3, frontZ + 0.016, handleMat);
  } else if (isOven) {
    // Single built-in oven tower
    const lowH = bodyH * 0.36;
    const ovenH = Math.min(0.62, bodyH * 0.3);
    const upH = bodyH - lowH - ovenH - 0.02;
    ctx.addBox(g, w - 0.014, lowH, 0.02, 0, kickH + lowH / 2, frontZ, pal.kitchenFront);
    ctx.addBox(g, Math.min(0.18, w * 0.35), 0.012, 0.02, 0, kickH + lowH - 0.05, frontZ + 0.016, handleMat);

    const ovenY = kickH + lowH + 0.01 + ovenH / 2;
    ctx.addBox(g, w - 0.02, ovenH, 0.024, 0, ovenY, frontZ, pal.darkMetal);
    ctx.addBox(g, w - 0.07, ovenH * 0.62, 0.01, 0, ovenY - ovenH * 0.08, frontZ + 0.012, pal.screenGlass);
    ctx.addBox(g, w - 0.05, ovenH * 0.14, 0.012, 0, ovenY + ovenH * 0.38, frontZ + 0.011, pal.brushedSteel);
    ctx.addBox(g, w * 0.72, 0.016, 0.028, 0, ovenY + ovenH * 0.24, frontZ + 0.024, pal.chrome);

    const upY = kickH + lowH + ovenH + 0.02 + upH / 2;
    ctx.addBox(g, w - 0.014, upH, 0.02, 0, upY, frontZ, pal.kitchenFront);
    ctx.addBox(g, 0.012, 0.18, 0.02, w / 2 - 0.05, upY - upH * 0.3, frontZ + 0.016, handleMat);
  } else {
    // Integrated fridge/pantry tower: split lower freezer door & upper tall fridge door with vertical handles
    const lowerH = bodyH * 0.34;
    const upperH = bodyH - lowerH - 0.012;
    ctx.addBox(g, w - 0.014, lowerH, 0.02, 0, kickH + lowerH / 2, frontZ, pal.kitchenFront);
    ctx.addBox(g, w - 0.014, upperH, 0.02, 0, kickH + lowerH + 0.012 + upperH / 2, frontZ, pal.kitchenFront);

    // Tall vertical handles
    const hx = w / 2 - 0.05;
    const isSinarp = lowerName.includes('sinarp');
    ctx.addCyl(g, 0.008, 0.008, isSinarp ? 0.143 : 0.26, hx, kickH + lowerH - 0.16, frontZ + 0.02, handleMat, { segs: 8 });
    ctx.addCyl(g, 0.008, 0.008, isSinarp ? 0.143 : 0.36, hx, kickH + lowerH + 0.24, frontZ + 0.02, handleMat, { segs: 8 });
  }
}

/** 19. Kitchen Island & Peninsula — cantilevered LOCKEBO quartz + TÄCKNAN hob peninsula (House 9 IKEA) or full sink+hob island. */
function buildKitchenIsland(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const lowerName = (spec.name ?? '').toLowerCase();
  const isIkeaPeninsula =
    lowerName.includes('peninsula') || lowerName.includes('täcknan') || lowerName.includes('lockebo');

  if (isIkeaPeninsula) {
    // House 9 IKEA Peninsula: full-length white LOCKEBO quartz top, oak cabinets toward +X (north wall),
    // 65 cm cantilevered breakfast bar toward -X (south free end) on 2 brushed-steel legs, black TÄCKNAN hob only (no sink).
    const kickH = 0.08;
    const counterH = 0.04;
    const counterTopY = h;
    const bodyH = Math.max(0.2, counterTopY - kickH - counterH);
    const overhangX = Math.min(0.65, w * 0.27);
    const cabW = Math.max(0.6, w - overhangX);
    const cabCenterX = overhangX / 2;
    const cabD = Math.max(0.35, d - 0.06);
    const quartzMat = ctx.getMat({ color: '#f4f3ef', roughness: 0.22, metalness: 0.04 });
    const legMat = ctx.getMat({ color: '#adb3ba', roughness: 0.32, metalness: 0.65 });

    // Recessed toe-kick + oak cabinet carcass under the +X (north wall) section
    ctx.addBox(g, cabW - 0.04, kickH, cabD - 0.06, cabCenterX, kickH / 2, 0, pal.toeKick);
    ctx.addBox(g, cabW, bodyH, cabD, cabCenterX, kickH + bodyH / 2, 0, pal.kitchenCarcass);

    // Working-side (-Z -> faces west into kitchen) doors & black handles
    const doors = Math.max(2, Math.min(3, Math.round(cabW / 0.6)));
    const gap = 0.012;
    const doorW = (cabW - 0.02 - gap * (doors + 1)) / doors;
    const doorZ = -cabD / 2 - 0.002;
    for (let i = 0; i < doors; i++) {
      const dx = cabCenterX - (cabW - 0.02) / 2 + gap + doorW / 2 + i * (doorW + gap);
      ctx.addBox(g, doorW, bodyH - 0.02, 0.018, dx, kickH + bodyH / 2, doorZ, pal.kitchenFront);
      ctx.addBox(g, Math.min(0.16, doorW * 0.32), 0.012, 0.018, dx, kickH + bodyH - 0.07, doorZ - 0.012, pal.darkMetal);
    }
    // Sleek full-height oak back panel facing the living room (+Z -> east)
    ctx.addBox(g, cabW - 0.01, bodyH - 0.01, 0.018, cabCenterX, kickH + bodyH / 2, cabD / 2 + 0.004, pal.kitchenFront);

    // 2 slender brushed-steel square legs supporting the cantilevered -X breakfast bar
    const legH = counterTopY - counterH;
    const legX = -w / 2 + 0.07;
    const legZOff = d / 2 - 0.11;
    ctx.addBox(g, 0.042, legH, 0.042, legX, legH / 2, -legZOff, legMat);
    ctx.addBox(g, 0.042, legH, 0.042, legX, legH / 2, legZOff, legMat);

    // Full-length white marbled LOCKEBO quartz countertop, rounded corners at the free (breakfast-bar) end
    {
      const top = new THREE.Mesh(ctx.getGeo(`rend:${w.toFixed(4)}:${counterH.toFixed(4)}:${d.toFixed(4)}:0.06`), quartzMat);
      top.position.set(0, counterTopY - counterH / 2, 0);
      top.castShadow = true;
      top.receiveShadow = true;
      g.add(top);
    }

    // 83×52 cm black TÄCKNAN induction hob with central integrated downdraft hood grille
    const hobW = Math.min(0.83, cabW * 0.48);
    const hobD = Math.min(0.52, d * 0.62);
    // IKEA LOCKEBO worktop plan (p54): hob glass starts 3 mm after the 65 cm bar overhang (cutout centre 1985 mm from wall)
    const hobX = -w / 2 + overhangX + hobW / 2 + 0.003;
    ctx.addBox(g, hobW, 0.008, hobD, hobX, counterTopY + 0.004, 0, pal.screenGlass);
    // Central downdraft extractor slot grille
    ctx.addBox(g, 0.08, 0.01, hobD * 0.68, hobX, counterTopY + 0.006, 0, pal.darkMetal);
    const ringMat = ctx.getMat({ color: '#6b7280', roughness: 0.35, metalness: 0.4 });
    for (const [rx, rz, rad] of [
      [-hobW * 0.28, -hobD * 0.22, 0.08],
      [hobW * 0.28, -hobD * 0.22, 0.07],
      [-hobW * 0.28, hobD * 0.22, 0.07],
      [hobW * 0.28, hobD * 0.22, 0.085],
    ]) {
      ctx.addTorus(g, rad, 0.004, hobX + rx, counterTopY + 0.009, rz, ringMat, {
        rotX: Math.PI / 2,
        rSegs: 6,
        tSegs: 14,
        cast: false,
      });
    }
    return;
  }

  const kickH = 0.08;
  const counterH = 0.042;
  // Hob-only by default (House 11: the sink is in the wall run under the window, Menno 16/12).
  // A sink + gooseneck faucet is added only when the item's name says so ("sink", "évier").
  const withSink = /sink|évier|evier/i.test(spec.name ?? '');
  // With a sink the counter sits 6cm below h so the faucet arches up to exact h; hob-only fills h (0% bbox error).
  const counterTopY = withSink ? h - 0.06 : h - 0.01;
  const bodyH = Math.max(0.2, counterTopY - kickH - counterH);
  const overhangZ = Math.min(0.24, d * 0.26);
  const cabD = Math.max(0.3, d - overhangZ);
  const cabCenterZ = -d / 2 + cabD / 2;

  // Recessed toe-kick + main island cabinet carcass (kitchenFinishId PBR!)
  ctx.addBox(g, w - 0.06, kickH, cabD - 0.06, 0, kickH / 2, cabCenterZ, pal.toeKick);
  ctx.addBox(g, w - 0.02, bodyH, cabD, 0, kickH + bodyH / 2, cabCenterZ, pal.kitchenCarcass);

  // Multi-door cabinet fronts on the working side (-Z) with brushed handles
  const doors = Math.max(2, Math.min(4, Math.round(w / 0.6)));
  const gap = 0.012;
  const doorW = (w - 0.04 - gap * (doors + 1)) / doors;
  const doorZ = -d / 2 - 0.002;
  for (let i = 0; i < doors; i++) {
    const dx = -(w - 0.04) / 2 + gap + doorW / 2 + i * (doorW + gap);
    ctx.addBox(g, doorW, bodyH - 0.02, 0.018, dx, kickH + bodyH / 2, doorZ + 0.012, pal.kitchenFront);
    ctx.addBox(g, 0.143, 0.012, 0.018, dx, kickH + bodyH - 0.07, doorZ - 0.002, pal.darkMetal); // IKEA black 143 mm
  }
  // Decorative paneled back on the breakfast-bar (+Z) side
  ctx.addBox(g, w - 0.03, bodyH - 0.02, 0.018, 0, kickH + bodyH / 2, cabCenterZ + cabD / 2 + 0.004, pal.kitchenFront);

  // Full overhanging architectural stone/butcher-block countertop
  ctx.addBox(g, w, counterH, d, 0, counterTopY - counterH / 2, 0, pal.woodLight);

  // 4-zone dark-glass induction cooktop on left half (-X)
  const hobW = Math.min(0.62, w * 0.34);
  const hobD = Math.min(0.5, d * 0.56);
  const hobX = withSink ? -w * 0.24 : 0;
  const hobZ = -d * 0.08;
  ctx.addBox(g, hobW, 0.008, hobD, hobX, counterTopY + 0.004, hobZ, pal.screenGlass);
  const ringMat = ctx.getMat({ color: '#6b7280', roughness: 0.35, metalness: 0.4 });
  for (const [rx, rz, rad] of [
    [-hobW * 0.24, -hobD * 0.22, 0.075],
    [hobW * 0.24, -hobD * 0.22, 0.06],
    [-hobW * 0.24, hobD * 0.22, 0.06],
    [hobW * 0.24, hobD * 0.22, 0.082],
  ]) {
    ctx.addTorus(g, rad, 0.004, hobX + rx, counterTopY + 0.009, hobZ + rz, ringMat, {
      rotX: Math.PI / 2,
      rSegs: 6,
      tSegs: 14,
      cast: false,
    });
  }

  if (!withSink) return;

  // Stainless steel sink basin + gooseneck chrome faucet on right half (+X)
  const sinkW = Math.min(0.54, w * 0.3);
  const sinkD = Math.min(0.42, d * 0.48);
  const sinkX = w * 0.24;
  const sinkZ = -d * 0.06;
  ctx.addBox(g, sinkW, 0.01, sinkD, sinkX, counterTopY + 0.003, sinkZ, pal.brushedSteel);
  ctx.addBox(g, sinkW - 0.06, 0.012, sinkD - 0.06, sinkX, counterTopY + 0.005, sinkZ, pal.darkMetal);
  // Chrome drain strainer
  ctx.addCyl(g, 0.026, 0.026, 0.004, sinkX, counterTopY + 0.012, sinkZ, pal.chrome, { segs: 10, cast: false });
  // Gooseneck faucet riser + curved arch reaching exact h
  const tapZ = sinkZ - sinkD / 2 - 0.025;
  const archR = 0.036;
  const riserH = Math.max(0.02, h - counterTopY - archR);
  ctx.addCyl(g, 0.016, 0.02, 0.016, sinkX, counterTopY + 0.008, tapZ, pal.chrome, { segs: 10 });
  ctx.addCyl(g, 0.008, 0.009, riserH, sinkX, counterTopY + riserH / 2, tapZ, pal.chrome, { segs: 8 });
  ctx.addTorus(g, archR, 0.007, sinkX, counterTopY + riserH, tapZ + archR, pal.chrome, {
    rotY: Math.PI / 2,
    arc: Math.PI,
    rSegs: 6,
    tSegs: 12,
  });
  // Mixer handle
  ctx.addBox(g, 0.045, 0.008, 0.008, sinkX + 0.028, counterTopY + 0.028, tapZ, pal.chrome);
}

/** Bean-to-cup espresso machine (countertop): body, bean hopper lid, front panel, spout, drip tray. Front = +Z. */
function buildCoffeeMachine(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  // Shared palette steel (the material budget counts unique materials; the catalog colour is ignored here)
  void color;
  const bodyMat = pal.brushedSteel;
  // Main body (full footprint, stops 2 cm short of h for the hopper lid)
  ctx.addBox(g, w, h - 0.02, d, 0, (h - 0.02) / 2, 0, bodyMat);
  // Bean hopper lid on top (rear), reaching exact h
  ctx.addBox(g, w * 0.7, 0.02, d * 0.4, 0, h - 0.01, -d * 0.22, pal.darkMetal);
  // Front control panel with screen
  ctx.addBox(g, w * 0.78, h * 0.16, 0.008, 0, h * 0.78, d / 2 + 0.004, pal.darkMetal);
  ctx.addBox(g, w * 0.36, h * 0.08, 0.004, 0, h * 0.78, d / 2 + 0.009, pal.screenGlass);
  // Recessed cup bay (dark) with coffee spout and drip tray grille
  ctx.addBox(g, w * 0.56, h * 0.42, 0.01, 0, h * 0.34, d / 2 + 0.002, pal.darkMetal);
  ctx.addBox(g, w * 0.22, 0.03, 0.05, 0, h * 0.53, d / 2 - 0.02, pal.chrome);
  ctx.addBox(g, w * 0.6, 0.015, 0.08, 0, 0.03, d / 2 - 0.035, pal.brushedSteel);
}

/** Magimix-style food processor: motor base, clear bowl, lid with feed tube. Front = +Z. */
function buildFoodProcessor(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  // Shared palette materials keep the H9+H11 unique-material budget
  void color;
  const baseMat = pal.brushedSteel;
  const bowlMat = pal.showerGlass;
  const baseH = h * 0.36;
  // Motor base with control buttons
  ctx.addBox(g, w, baseH, d, 0, baseH / 2, 0, baseMat);
  ctx.addBox(g, w * 0.5, 0.025, 0.006, 0, baseH * 0.55, d / 2 + 0.003, pal.darkMetal);
  // Clear bowl + lid
  const bowlR = Math.min(w, d) * 0.44;
  const bowlH = h * 0.42;
  ctx.addCyl(g, bowlR, bowlR * 0.94, bowlH, 0, baseH + bowlH / 2, 0, bowlMat, { segs: 16 });
  ctx.addCyl(g, bowlR * 1.02, bowlR * 1.02, 0.02, 0, baseH + bowlH + 0.01, 0, bowlMat, { segs: 16 });
  // Feed tube reaching exact h
  const tubeH = h - (baseH + bowlH + 0.02);
  ctx.addBox(g, bowlR * 0.7, tubeH, bowlR * 0.5, bowlR * 0.25, baseH + bowlH + 0.02 + tubeH / 2, d * 0.1, bowlMat);
}

/** Free-standing worktop slab (e.g. over a washer & dryer). Placed with y = underside height. */
function buildWorktop(ctx: MeshBuildContext, w: number, h: number, d: number, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  // Slab + 1 cm front edge band (darker), together exactly w x h x d
  ctx.addBox(g, w, h, d - 0.01, 0, h / 2, -0.005, pal.woodLight);
  ctx.addBox(g, w, h, 0.01, 0, h / 2, d / 2 - 0.005, pal.woodDark);
}

/** 20. Kitchen Wall Cabinet — wall-mounted (Y centered at 0), PBR front door, handle, under-cabinet LED light bar. */
function buildKitchenWallCab(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  pal: ReturnType<typeof makePalette>,
  name = ''
) {
  const g = ctx.group;
  const cabD = d - 0.02;

  // Square IKEA corner wall cabinet (e.g. METOD ME 353 67.5×67.5): L-shaped, doors flush with the 37 cm runs.
  // Same convention as the corner base: back wall at local -Z, side wall at local +X.
  if (name.toLowerCase().includes('corner') && Math.abs(w - d) < 0.05 && w > 0.5) {
    const legD = 0.38;
    const ax0 = -w / 2;
    const ax1 = w / 2 - legD;
    const aLen = ax1 - ax0;
    const aZ = -d / 2 + legD / 2;
    const bX = w / 2 - legD / 2;
    const bz0 = -d / 2 + legD;
    const bLen = d / 2 - bz0;
    ctx.addBox(g, aLen, h, legD - 0.02, (ax0 + ax1) / 2, 0, aZ - 0.01, pal.kitchenCarcass);
    ctx.addBox(g, legD - 0.02, h, d, bX + 0.01, 0, 0, pal.kitchenCarcass);
    ctx.addBox(g, aLen - 0.008, h - 0.014, 0.02, (ax0 + ax1) / 2, 0, -d / 2 + legD - 0.01, pal.kitchenFront);
    ctx.addBox(g, 0.02, h - 0.014, bLen - 0.008, w / 2 - legD + 0.01, 0, (bz0 + d / 2) / 2, pal.kitchenFront);
    ctx.addBox(g, 0.018, 0.011, 0.143, w / 2 - legD - 0.005, -h / 2 + 0.055, bz0 + 0.06, pal.darkMetal);
    ctx.addBox(g, aLen * 0.8, 0.008, 0.022, (ax0 + ax1) / 2, -h / 2 + 0.004, aZ, pal.warmGlow, { cast: false });
    return;
  }

  // Main carcass centered at Y=0
  ctx.addBox(g, w, h, cabD, 0, 0, -0.01, pal.kitchenCarcass);
  // Recessed/stepped front door panel (kitchenFinishId PBR!)
  const doors = w >= 0.85 ? 2 : 1;
  const gap = 0.008;
  const doorW = (w - gap * (doors + 1)) / doors;
  for (let i = 0; i < doors; i++) {
    const dx = -w / 2 + gap + doorW / 2 + i * (doorW + gap);
    ctx.addBox(g, doorW, h - 0.014, 0.02, dx, 0, d / 2 - 0.01, pal.kitchenFront);
    const isIkea = /sinarp|vallstena|ikea/i.test(name);
    ctx.addBox(g, isIkea ? 0.143 : Math.min(0.14, doorW * 0.34), 0.011, 0.018, dx, -h / 2 + 0.055, d / 2 + 0.005, isIkea ? pal.darkMetal : pal.brushedSteel);
  }
  // Subtle under-cabinet warm LED task strip
  ctx.addBox(g, w * 0.8, 0.008, 0.022, 0, -h / 2 + 0.004, 0, pal.warmGlow, { cast: false });
}

/** 21. Area Rug — textured low-pile rug with woven border frame & end fringe trim. */
function buildRug(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, texture?: THREE.Texture | null) {
  const g = ctx.group;
  const rugH = Math.max(0.014, h);
  const borderMat = ctx.getMat({ color: shiftColor(color, -0.1), roughness: 0.96, metalness: 0.0, floorCover: true });
  const fringeMat = ctx.getMat({ color: shiftColor(color, 0.12), roughness: 0.97, metalness: 0.0, floorCover: true });
  const centerMat = texture
    ? Object.assign(ctx.createTexturedMat('#ffffff', texture, 0.94, 0.0), FLOOR_COVER_OFFSET)
    : ctx.getMat({ color, roughness: 0.95, metalness: 0.0, floorCover: true });

  // Outer backing + woven border
  ctx.addBox(g, w, rugH * 0.72, d - 0.04, 0, rugH * 0.36, 0, borderMat, { cast: false });
  // Main pile surface (preserves custom imageUrl texture)
  ctx.addBox(g, w - 0.08, rugH * 0.45, d - 0.12, 0, rugH * 0.775, 0, centerMat, { cast: false });
  // Subtle woven end fringes at ±Z
  ctx.addBox(g, w - 0.04, rugH * 0.32, 0.02, 0, rugH * 0.16, -d / 2 + 0.01, fringeMat, { cast: false });
  ctx.addBox(g, w - 0.04, rugH * 0.32, 0.02, 0, rugH * 0.16, d / 2 - 0.01, fringeMat, { cast: false });
}

/** 22. Framed Wall Art — 4 mitered timber frame rails, mat board, artwork canvas (preserves imageUrl texture). */
function buildFramedArt(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, texture?: THREE.Texture | null) {
  const g = ctx.group;
  const frameMat = ctx.getMat({ color: '#3b2f26', roughness: 0.68, metalness: 0.04 });
  const matBoard = ctx.getMat({ color: '#f3efe8', roughness: 0.9, metalness: 0.0 });
  const artMat = texture
    ? ctx.createTexturedMat('#ffffff', texture, 0.75, 0.0)
    : ctx.getMat({ color, roughness: 0.78, metalness: 0.0 });

  const rail = Math.min(0.045, Math.min(w, h) * 0.07);
  // Backing board
  ctx.addBox(g, w - 0.01, h - 0.01, d * 0.45, 0, 0, -d * 0.26, frameMat);
  // 4 proud timber frame rails
  ctx.addBox(g, w, rail, d, 0, h / 2 - rail / 2, 0, frameMat);
  ctx.addBox(g, w, rail, d, 0, -h / 2 + rail / 2, 0, frameMat);
  ctx.addBox(g, rail, h - rail * 2, d, -w / 2 + rail / 2, 0, 0, frameMat);
  ctx.addBox(g, rail, h - rail * 2, d, w / 2 - rail / 2, 0, 0, frameMat);
  // White mat board + recessed artwork canvas
  const matW = Math.max(0.06, w - rail * 2);
  const matH = Math.max(0.06, h - rail * 2);
  ctx.addPlane(g, matW, matH, 0, 0, 0.002, matBoard);
  ctx.addPlane(g, matW * 0.84, matH * 0.84, 0, 0, 0.005, artMat);
}

/** 23. Wall Mirror — metallic outer perimeter frame, backing, low-roughness reflective mirror plane. */
function buildWallMirror(ctx: MeshBuildContext, w: number, h: number, d: number, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const rail = Math.min(0.032, Math.min(w, h) * 0.055);
  ctx.addBox(g, w - 0.01, h - 0.01, d * 0.45, 0, 0, -d * 0.25, pal.darkMetal);
  ctx.addBox(g, w, rail, d, 0, h / 2 - rail / 2, 0, pal.darkMetal);
  ctx.addBox(g, w, rail, d, 0, -h / 2 + rail / 2, 0, pal.darkMetal);
  ctx.addBox(g, rail, h - rail * 2, d, -w / 2 + rail / 2, 0, 0, pal.darkMetal);
  ctx.addBox(g, rail, h - rail * 2, d, w / 2 - rail / 2, 0, 0, pal.darkMetal);
  ctx.addPlane(g, Math.max(0.05, w - rail * 2), Math.max(0.05, h - rail * 2), 0, 0, d * 0.18, pal.mirrorGlass);
}

/** 24. Wall-Mounted TV — VESA wall bracket, ultra-slim dark chassis, perimeter bezel, glossy OLED screen. */
function buildWallTv(ctx: MeshBuildContext, w: number, h: number, d: number, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const bracketD = d * 0.42;
  const chassisD = Math.max(0.008, d - bracketD - 0.002);
  // Rear VESA wall-mount bracket
  ctx.addBox(g, w * 0.42, h * 0.38, bracketD, 0, 0, -d / 2 + bracketD / 2, pal.darkMetal);
  // Slim TV body & subtle bottom speaker chin
  ctx.addBox(g, w, h, chassisD, 0, 0, -d / 2 + bracketD + chassisD / 2, pal.castIron);
  // Glossy dark OLED display plane sitting flush at +d/2
  ctx.addPlane(g, w * 0.97, h * 0.94, 0, 0.004, d / 2 - 0.001, pal.screenGlass);
  // Subtle standby power indicator dot flush with front bezel
  const ledMat = ctx.getMat({ color: '#10b981', roughness: 0.2, emissive: '#10b981', emissiveIntensity: 0.8 });
  ctx.addBox(g, 0.014, 0.005, 0.002, w * 0.44, -h / 2 + 0.012, d / 2 - 0.001, ledMat, { cast: false });
}

/** 24b. Desktop Monitor (27") — slim aluminum base, upright stand, thin bezel screen. */
function buildDesktopMonitor(ctx: MeshBuildContext, w: number, h: number, d: number, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const baseH = Math.min(0.014, h * 0.04);
  const screenH = h * 0.72;
  const screenY = h - screenH / 2;
  const chassisD = Math.min(0.028, d * 0.22);
  // Weighted brushed-metal stand base spanning full depth d
  ctx.addBox(g, w * 0.44, baseH, d, 0, baseH / 2, 0, pal.darkMetal);
  // Upright central stand column
  const colH = Math.max(0.06, screenY - baseH);
  ctx.addBox(g, Math.min(0.06, w * 0.12), colH, Math.min(0.028, d * 0.18), 0, baseH + colH / 2, -d * 0.2, pal.darkMetal);
  // Slim display housing
  ctx.addBox(g, w, screenH, chassisD, 0, screenY, 0, pal.castIron);
  // Glossy dark display panel flush on front (+Z)
  ctx.addPlane(g, w * 0.96, screenH * 0.93, 0, screenY + 0.003, chassisD / 2 + 0.001, pal.screenGlass);
  // Subtle power indicator dot
  const ledMat = ctx.getMat({ color: '#10b981', roughness: 0.2, emissive: '#10b981', emissiveIntensity: 0.7 });
  ctx.addBox(g, 0.008, 0.004, 0.002, w * 0.44, screenY - screenH / 2 + 0.008, chassisD / 2 + 0.001, ledMat, { cast: false });
}

/**
 * Open laptop (14": 31.2 × 22.1 cm body): thin base with keyboard deck and trackpad, screen hinged at the back
 * and opened ~110°, fitted to the item box (w × h × d; the screen leans back within d).
 */
function buildLaptop(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const shell = ctx.getMat({ color, roughness: 0.38, metalness: 0.55 });
  const keys = ctx.getMat({ color: '#1c1e22', roughness: 0.7, metalness: 0.05 });
  const baseT = 0.012;
  const lean = 0.06; // how far the screen top leans back past the hinge
  const baseD = d - lean;
  const baseZ = d / 2 - baseD / 2;
  ctx.addBox(g, w, baseT, baseD, 0, baseT / 2, baseZ, shell);
  ctx.addBox(g, w * 0.86, 0.001, baseD * 0.42, 0, baseT + 0.0005, baseZ - baseD * 0.14, keys, { cast: false });
  ctx.addBox(g, w * 0.34, 0.001, baseD * 0.26, 0, baseT + 0.0005, baseZ + baseD * 0.3, ctx.getMat({ color: shiftColor(color, 0.05), roughness: 0.3, metalness: 0.5 }), { cast: false });
  // Screen: hinge at the back edge of the base, leaning back by 'lean' over its height
  const screenH = Math.hypot(h - baseT, lean);
  const tilt = Math.atan2(lean, h - baseT);
  const hingeZ = baseZ - baseD / 2;
  const sg = new THREE.Group();
  sg.position.set(0, baseT, hingeZ);
  sg.rotation.x = -tilt;
  g.add(sg);
  ctx.addBox(sg, w, screenH, 0.006, 0, screenH / 2, -0.003, shell);
  ctx.addPlane(sg, w * 0.93, screenH * 0.86, 0, screenH * 0.53, 0.0005, pal.screenGlass);
}

/** 25. Standing Floor Lamp — weighted circular base, slender brass/metal stem, glowing drum linen shade + bulb. */
function buildFloorLamp(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const r = Math.min(w, d) / 2;
  const baseH = 0.035;
  const shadeH = Math.min(0.34, h * 0.22);
  const shadeMat = ctx.getMat({
    color,
    roughness: 0.82,
    metalness: 0.0,
    emissive: '#ffebb3',
    emissiveIntensity: 0.36,
    doubleSide: true,
  });

  // Stepped weighted circular base
  ctx.addCyl(g, r * 0.72, r * 0.84, baseH * 0.65, 0, baseH * 0.325, 0, pal.darkMetal, { segs: 16 });
  ctx.addCyl(g, r * 0.32, r * 0.56, baseH * 0.55, 0, baseH * 0.8, 0, pal.brass, { segs: 14 });
  // Slender floor pole + upper brass neck
  const stemH = h - shadeH * 0.8 - baseH;
  ctx.addCyl(g, 0.012, 0.016, stemH, 0, baseH + stemH / 2, 0, pal.darkMetal, { segs: 10 });
  ctx.addCyl(g, 0.02, 0.02, 0.06, 0, h - shadeH * 0.65, 0, pal.brass, { segs: 10 });
  // Open tapered warm linen shade + glowing bulb
  ctx.addCyl(g, r * 0.72, r, shadeH, 0, h - shadeH / 2, 0, shadeMat, { segs: 18, open: true });
  ctx.addSphere(g, Math.min(0.055, r * 0.28), Math.min(0.065, r * 0.32), Math.min(0.055, r * 0.28), 0, h - shadeH * 0.5, 0, pal.warmGlow, {
    wSegs: 10,
    hSegs: 8,
    cast: false,
  });
}

/** 26. Ceiling Pendant Light — sloped canopy, vertical braided cord, brass socket collar, sculpted shade + warm bulb. */
function buildPendantLight(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  color: string,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const dropM = Math.max(0, (spec.dropCm ?? 0) / 100);
  const slopeRoll = spec.slopeRollZ ?? 0;
  const rotY = spec.ceilingRotationY ?? 0;
  const r = Math.min(w, d) / 2;

  const shadeMat = ctx.getMat({
    color,
    roughness: 0.62,
    metalness: 0.06,
    emissive: '#ffe6ad',
    emissiveIntensity: 0.22,
    doubleSide: true,
  });

  // Canopy aligned to sloped ceiling
  const canopyGroup = new THREE.Group();
  canopyGroup.rotation.set(0, 0, slopeRoll);
  ctx.addCyl(canopyGroup, 0.065, 0.075, 0.032, 0, -0.016, 0, pal.darkMetal, { segs: 14 });
  g.add(canopyGroup);

  // Vertical cord hanging straight down when dropM > 0
  if (dropM > 0.01) {
    ctx.addCyl(g, 0.005, 0.005, dropM, 0, -dropM / 2, 0, pal.castIron, { segs: 8, cast: false });
  }

  // Pendant fixture body (brass socket collar + sculpted open shade + glowing bulb)
  const fixtureGroup = new THREE.Group();
  fixtureGroup.name = 'fixture-body';
  fixtureGroup.position.set(0, -dropM, 0);
  fixtureGroup.rotation.set(0, rotY, 0);

  const collarH = Math.min(0.06, h * 0.2);
  const shadeH = Math.max(0.06, h - collarH);
  ctx.addCyl(fixtureGroup, 0.024, 0.034, collarH, 0, -collarH / 2, 0, pal.brass, { segs: 12 });
  ctx.addCyl(fixtureGroup, r * 0.42, r, shadeH, 0, -collarH - shadeH / 2, 0, shadeMat, { segs: 18, open: true });
  ctx.addSphere(fixtureGroup, Math.min(0.055, r * 0.28), Math.min(0.06, r * 0.3), Math.min(0.055, r * 0.28), 0, -collarH - shadeH * 0.68, 0, pal.warmGlow, {
    wSegs: 10,
    hSegs: 8,
    cast: false,
  });
  g.add(fixtureGroup);
}

/** 27. Flush Ceiling Light — slope-aligned brushed trim ring + warm frosted diffuser dome. */
function buildCeilingFlush(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  color: string,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const r = Math.min(w, d) / 2;
  const diffuserMat = ctx.getMat({
    color,
    roughness: 0.36,
    metalness: 0.02,
    emissive: '#fff4d2',
    emissiveIntensity: 0.42,
  });

  const slopeGroup = new THREE.Group();
  slopeGroup.rotation.set(0, 0, spec.slopeRollZ ?? 0);
  const inner = new THREE.Group();
  inner.rotation.set(0, spec.ceilingRotationY ?? 0, 0);

  const rimH = h * 0.45;
  ctx.addCyl(inner, r, r * 0.96, rimH, 0, -rimH / 2, 0, pal.brushedSteel, { segs: 18 });
  ctx.addCyl(inner, r * 0.88, r * 0.82, h - rimH, 0, -rimH - (h - rimH) / 2, 0, diffuserMat, { segs: 18, cast: false });

  slopeGroup.add(inner);
  g.add(slopeGroup);
}

/**
 * 28. Jøtul F 105 R B wood stove, built at true size and scaled to the item box (w × h × d):
 * 410 × 325 mm footprint, 690 mm body (cast-iron base ~290 mm + firebox ~400 mm), top flue collar Ø125 mm with its
 * centre 125 mm from the back (Jøtul manual). Soft rounded cast-iron edges, rounded landscape door frame, curved
 * handle on the right, embossed logo plate, air lever slot under the door. The flue pipe itself is part of the
 * house model (it runs through the roof), not of this item.
 */
function buildWoodStove(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const REAL_W = 0.41, REAL_D = 0.325, BODY_H = 0.69, COLLAR_H = 0.03, REAL_H = BODY_H + COLLAR_H;
  const g = new THREE.Group();
  g.scale.set(w / REAL_W, h / REAL_H, d / REAL_D);
  ctx.group.add(g);

  const iron = ctx.getMat({ color, roughness: 0.78, metalness: 0.18 });
  const ironEdge = ctx.getMat({ color: shiftColor(color, 0.04), roughness: 0.7, metalness: 0.22 });
  const shadowGap = ctx.getMat({ color: '#0c0d0e', roughness: 0.9, metalness: 0.0 });
  const glassTint = ctx.getMat({ color: '#2a1f18', roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.22 });
  const firebrick = ctx.getMat({ color: '#4a2b1c', roughness: 0.95, metalness: 0.0, emissive: '#5a1e06', emissiveIntensity: 0.9 });
  const emberGlow = ctx.getMat({ color: '#ff7a1f', roughness: 0.4, metalness: 0.0, emissive: '#ff4d00', emissiveIntensity: 1.6 });
  const flameGlow = ctx.getMat({ color: '#ffc65c', roughness: 0.3, metalness: 0.0, emissive: '#ff9922', emissiveIntensity: 1.5 });
  const logMat = ctx.getMat({ color: '#2b1c12', roughness: 0.9, metalness: 0.0 });

  const rbox = (
    bw: number, bh: number, bd: number, r: number, bev: number,
    x: number, y: number, z: number, mat: THREE.MeshStandardMaterial, rotX = 0
  ) => {
    const key = `rbox:${bw.toFixed(4)}:${bh.toFixed(4)}:${bd.toFixed(4)}:${r.toFixed(4)}:${bev.toFixed(4)}`;
    const m = new THREE.Mesh(ctx.getGeo(key), mat);
    m.position.set(x, y, z);
    m.rotation.x = rotX;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };

  // Overall depth budget: body 0.300 + door frame / handle standing proud to the 0.325 front face
  const bodyD = 0.298;
  const bodyZ = -REAL_D / 2 + bodyD / 2; // back flush with the item box
  const frontZ = bodyZ + bodyD / 2;

  // Cast-iron base (socle): soft vertical edges, 290 mm tall, 4 mm shadow gap to the firebox
  const baseH = 0.286;
  rbox(REAL_W - 0.006, baseH, bodyD - 0.006, 0.03, 0.01, 0, baseH / 2, bodyZ, iron);
  ctx.addBox(g, REAL_W - 0.03, 0.004, bodyD - 0.03, 0, baseH + 0.002, bodyZ, shadowGap, { cast: false });
  // Air-control lever slot at the top of the base front, with the small lever
  ctx.addBox(g, 0.11, 0.022, 0.006, 0, baseH - 0.03, frontZ - 0.002, shadowGap, { cast: false });
  ctx.addBox(g, 0.05, 0.008, 0.02, 0.01, baseH - 0.03, frontZ + 0.004, ironEdge);

  // Firebox body (400 mm) with bevelled top edges; the side panels run slightly proud of the front
  const bodyY0 = baseH + 0.004;
  const bodyH = BODY_H - bodyY0;
  rbox(REAL_W, bodyH, bodyD, 0.035, 0.022, 0, bodyY0 + bodyH / 2, bodyZ, iron);
  // Flat top plate inset
  ctx.addBox(g, REAL_W - 0.06, 0.004, bodyD - 0.07, 0, BODY_H - 0.001, bodyZ - 0.005, ironEdge, { cast: false });

  // Door: rounded landscape cast-iron frame proud of the body; inside it, in thin layers towards the glass:
  // dark firebox opening, glowing firebrick, logs, embers, flames, then the tinted glass.
  const doorW = 0.30, doorH = 0.24;
  const doorX = -0.012; // slightly left: handle side is on the right
  const doorY = bodyY0 + bodyH * 0.47;
  const fz = (dz: number) => frontZ + dz;
  // rbox(w, thickness, height) rotated +90° about X: rounded corners in the door face, thickness along z
  rbox(doorW, 0.012, doorH, 0.045, 0.004, doorX, doorY, fz(0.006), ironEdge, Math.PI / 2);
  const openW = doorW - 0.036, openH = doorH - 0.036;
  rbox(openW, 0.002, openH, 0.03, 0.0005, doorX, doorY, fz(0.0125), firebrick, Math.PI / 2);
  ctx.addBox(g, openW * 0.86, 0.016, 0.002, doorX, doorY - openH * 0.4, fz(0.0138), emberGlow, { cast: false });
  ctx.addBox(g, openW * 0.62, 0.026, 0.002, doorX - 0.01, doorY - openH * 0.31, fz(0.0141), logMat, { cast: false, rotZ: 0.06 });
  ctx.addBox(g, openW * 0.5, 0.022, 0.002, doorX + 0.03, doorY - openH * 0.24, fz(0.0144), logMat, { cast: false, rotZ: -0.12 });
  ctx.addSphere(g, 0.055, 0.07, 0.001, doorX - 0.045, doorY - openH * 0.06, fz(0.0147), emberGlow, { wSegs: 12, hSegs: 8, cast: false });
  ctx.addSphere(g, 0.045, 0.085, 0.001, doorX + 0.04, doorY - openH * 0.02, fz(0.0149), flameGlow, { wSegs: 12, hSegs: 8, cast: false });
  ctx.addSphere(g, 0.03, 0.055, 0.001, doorX - 0.005, doorY + openH * 0.08, fz(0.0151), flameGlow, { wSegs: 10, hSegs: 8, cast: false });
  ctx.addPlane(g, openW, openH, doorX, doorY, fz(0.0158), glassTint, { cast: false });

  // Curved door handle on the right: short stem from the door frame, then a long vertical grip
  const hx = doorX + doorW / 2 + 0.018;
  ctx.addCyl(g, 0.008, 0.008, 0.03, hx, doorY + 0.06, frontZ + 0.015, ironEdge, { rotX: Math.PI / 2, segs: 10 });
  ctx.addCyl(g, 0.009, 0.011, 0.18, hx + 0.004, doorY - 0.015, frontZ + 0.024, ironEdge, { rotZ: -0.08, segs: 10 });
  ctx.addSphere(g, 0.011, 0.012, 0.011, hx + 0.011, doorY - 0.105, frontZ + 0.024, ironEdge, { wSegs: 8, hSegs: 6 });

  // Embossed Jøtul logo plate above the door, and the small arrow casting above the air lever
  ctx.addBox(g, 0.05, 0.022, 0.004, 0, doorY + doorH / 2 + 0.032, frontZ + 0.001, ironEdge);
  ctx.addBox(g, 0.06, 0.004, 0.003, 0, bodyY0 + 0.02, frontZ + 0.001, ironEdge, { cast: false });

  // Top flue collar Ø125 mm, centre 125 mm from the back
  const collarZ = -REAL_D / 2 + 0.125;
  ctx.addCyl(g, 0.0645, 0.0645, COLLAR_H, 0, BODY_H + COLLAR_H / 2, collarZ, ironEdge, { segs: 20 });
  void pal;
}

/** 29. Freestanding Bathtub — rounded porcelain shell, rim, recessed basin interior, chrome drain & floor-mounted bath filler tap. */
function buildBathtub(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const tubMat = ctx.getMat({ color, roughness: 0.14, metalness: 0.04 });

  // Tub rim sits 3cm below h so freestanding chrome bath filler spout reaches exact h (0% bbox error!)
  const rimTopY = h - 0.03;
  const baseH = 0.06;
  const wallH = rimTopY - baseH;
  const rimT = 0.065;

  // Recessed floor plinth
  ctx.addBox(g, w - 0.14, baseH, d - 0.14, 0, baseH / 2, 0, pal.ceramicInner);

  // Outer sculpted shell (4 perimeter walls + recessed interior floor so basin has genuine 3D depth)
  const midY = baseH + wallH / 2;
  ctx.addBox(g, w, wallH, rimT, 0, midY, -d / 2 + rimT / 2, tubMat);
  ctx.addBox(g, w, wallH, rimT, 0, midY, d / 2 - rimT / 2, tubMat);
  ctx.addBox(g, rimT, wallH, d - rimT * 2, -w / 2 + rimT / 2, midY, 0, tubMat);
  ctx.addBox(g, rimT, wallH, d - rimT * 2, w / 2 - rimT / 2, midY, 0, tubMat);
  // Sloped reclining backrest pillow wall at -X end
  ctx.addBox(g, 0.18, wallH * 0.84, d - rimT * 2 - 0.02, -w / 2 + rimT + 0.08, midY - 0.02, 0, pal.ceramicInner, { rotZ: -0.24 });
  // Interior basin floor & chrome drain + overflow disc
  ctx.addBox(g, w - rimT * 2, 0.05, d - rimT * 2, 0, baseH + 0.025, 0, pal.ceramicInner);
  ctx.addCyl(g, 0.032, 0.032, 0.008, w * 0.3, baseH + 0.054, 0, pal.chrome, { segs: 12, cast: false });
  ctx.addCyl(g, 0.025, 0.025, 0.01, w / 2 - rimT - 0.005, rimTopY - 0.12, 0, pal.chrome, {
    segs: 10,
    rotZ: Math.PI / 2,
    cast: false,
  });

  // Rounded tub rim lip
  ctx.addBox(g, w, 0.028, rimT + 0.015, 0, rimTopY - 0.014, -d / 2 + rimT / 2, tubMat);
  ctx.addBox(g, w, 0.028, rimT + 0.015, 0, rimTopY - 0.014, d / 2 - rimT / 2, tubMat);

  // Chrome deck/floor-mounted bath filler mixer tap & spout at +X end reaching exact h
  const tapX = w / 2 - rimT * 0.55;
  ctx.addCyl(g, 0.016, 0.02, 0.04, tapX, rimTopY + 0.01, 0, pal.chrome, { segs: 10 });
  ctx.addBox(g, 0.13, 0.018, 0.022, tapX - 0.055, h - 0.009, 0, pal.chrome);
  ctx.addCyl(g, 0.012, 0.012, 0.022, tapX, h - 0.011, 0.06, pal.chrome, { segs: 10 });
  ctx.addCyl(g, 0.012, 0.012, 0.022, tapX, h - 0.011, -0.06, pal.chrome, { segs: 10 });
}

/** 30. Walk-in Shower Enclosure — flush Italian stone tray, linear drain, frosted or clear glass screen + framing, rain showerhead & mixer. */
function buildWalkInShower(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const lowerName = (spec.name ?? '').toLowerCase();
  const isItalianFrosted = lowerName.includes('italian') || lowerName.includes('frosted');
  const trayH = isItalianFrosted ? 0.024 : 0.045;
  const frameMat = pal.darkMetal;
  const colMat = isItalianFrosted ? pal.darkMetal : pal.chrome;

  // Low-profile architectural stone shower tray (exact w × d footprint)
  ctx.addBox(g, w, trayH, d, 0, trayH / 2, 0, pal.ceramic);
  // Recessed linear drain grate near rear (-Z)
  ctx.addBox(g, w * 0.74, 0.006, 0.07, 0, trayH + 0.003, -d / 2 + 0.13, isItalianFrosted ? pal.darkMetal : pal.brushedSteel, {
    cast: false,
  });

  // Walk-in glass partition screen: on local -X for Italian frosted layout (e.g. House 9 SDE 1 protecting toilet
  // with open entry on +Z and unobstructed window on +X), or +X for standard layout.
  const glassH = h - trayH;
  const glassY = trayH + glassH / 2;
  const screenSide = isItalianFrosted ? -1 : 1;
  const screenX = screenSide * (w / 2 - 0.018);
  const glassD = d * (isItalianFrosted ? 0.72 : 0.68);
  const glassZ = -d / 2 + glassD / 2;

  // Slim matte-black aluminum framing channels (rear wall channel, bottom channel, outer edge trim, top rail)
  ctx.addBox(g, 0.028, glassH, 0.028, screenX, glassY, -d / 2 + 0.014, frameMat);
  ctx.addBox(g, 0.024, glassH, 0.024, screenX, glassY, -d / 2 + glassD, frameMat);
  ctx.addBox(g, 0.028, 0.028, glassD, screenX, h - 0.014, glassZ, frameMat);
  ctx.addBox(g, 0.026, 0.022, glassD, screenX, trayH + 0.011, glassZ, frameMat);

  if (isItalianFrosted) {
    // Straight matte-black stabilizer bar from the screen's top rail across to the opposite side wall (local +X).
    // Fixed at 62% of the screen length (toward the rear wall) so it lands on solid wall clear of a window near the
    // open end and clear of the rain-head disc footprint.
    const braceZ = -d / 2 + glassD * 0.62;
    const braceLen = w / 2 - screenX;
    ctx.addBox(g, braceLen, 0.018, 0.018, (screenX + w / 2) / 2, h - 0.024, braceZ, frameMat);
    // Satin-etched frosted glass pane (clearly visible milky translucent architectural privacy glass)
    const frostedGlassMat = ctx.getMat({
      color: '#e5eff3',
      roughness: 0.56,
      metalness: 0.05,
      transparent: true,
      opacity: 0.64,
    });
    ctx.addBox(g, 0.012, glassH - 0.036, glassD - 0.036, screenX, glassY, glassZ, frostedGlassMat, { cast: false });
  } else {
    // Horizontal stabilizer bar across to opposite wall at top
    ctx.addBox(g, w - 0.02, 0.02, 0.02, 0, h - 0.02, -d / 2 + glassD, frameMat);
    // Tempered translucent glass screen
    ctx.addBox(g, 0.01, glassH - 0.02, glassD - 0.02, screenX, glassY, glassZ, pal.showerGlass, { cast: false });
  }

  // Shower column on rear wall (-Z): thermostatic mixer, vertical riser pipe, overhead rain showerhead
  const colZ = -d / 2 + 0.045;
  const mixerY = Math.min(1.05, h * 0.5);
  ctx.addBox(g, 0.24, 0.045, 0.055, 0, mixerY, colZ + 0.02, colMat);
  // Vertical riser pipe up to rain shower arm
  const riserH = h - 0.12 - mixerY;
  ctx.addCyl(g, 0.011, 0.011, riserH, 0, mixerY + riserH / 2, colZ, colMat, { segs: 10 });
  // Overhead horizontal shower arm & wide circular rain showerhead disc
  ctx.addBox(g, 0.022, 0.022, 0.34, 0, h - 0.11, colZ + 0.17, colMat);
  ctx.addCyl(g, 0.13, 0.13, 0.016, 0, h - 0.13, colZ + 0.32, colMat, { segs: 16 });
  // Handheld wand docked on riser
  ctx.addCyl(g, 0.012, 0.008, 0.18, 0.075, mixerY + 0.22, colZ + 0.03, colMat, { segs: 8, rotZ: -0.15 });
}

/** 31 & 32. Bathroom Vanity (Single & Double) — cabinet + drawers, countertop, 1 or 2 ceramic basins + chrome taps + rear mirror. */
function buildVanity(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  color: string,
  basinCount: 1 | 2,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const cabMat = ctx.getMat({ color, roughness: 0.56, metalness: 0.04 });
  const sideMat = ctx.getMat({ color: shiftColor(color, -0.07), roughness: 0.62, metalness: 0.03 });

  // Cabinet & countertop occupy 0..0.76*h; ceramic basins + taps + integrated rear mirror reach exact h!
  const counterTopY = h * 0.76;
  const legH = 0.12;
  const counterH = 0.034;
  const cabH = counterTopY - legH - counterH;

  // 4 slender feet
  const lx = w / 2 - 0.05;
  const lz = d / 2 - 0.05;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addCyl(g, 0.016, 0.013, legH, px, legH / 2, pz, pal.darkMetal, { segs: 8 });
  }

  // Vanity cabinet carcass + 2-tier drawers per basin column
  ctx.addBox(g, w - 0.016, cabH, d - 0.03, 0, legH + cabH / 2, -0.01, sideMat);
  const gap = 0.012;
  const colW = (w - 0.03 - gap * (basinCount + 1)) / basinCount;
  const rowH = (cabH - gap * 3) / 2;
  const frontZ = d / 2 - 0.012;

  for (let c = 0; c < basinCount; c++) {
    const cx = -(w - 0.03) / 2 + gap + colW / 2 + c * (colW + gap);
    for (let r = 0; r < 2; r++) {
      const ry = legH + gap + rowH / 2 + r * (rowH + gap);
      ctx.addBox(g, colW, rowH, 0.02, cx, ry, frontZ, cabMat);
      ctx.addBox(g, Math.min(0.16, colW * 0.34), 0.012, 0.018, cx, ry + rowH * 0.18, frontZ + 0.016, pal.chrome);
    }
  }

  // Stone countertop slab
  ctx.addBox(g, w, counterH, d, 0, counterTopY - counterH / 2, 0, pal.ceramic);

  // 1 or 2 sculpted ceramic basins + chrome taps
  const basinW = Math.min(0.44, (w / basinCount) * 0.72);
  const basinD = Math.min(0.32, d * 0.66);
  const basinH = 0.065;
  for (let i = 0; i < basinCount; i++) {
    const bx = basinCount === 1 ? 0 : (i === 0 ? -w * 0.25 : w * 0.25);
    const bz = 0.03;
    ctx.addBox(g, basinW, basinH, basinD, bx, counterTopY + basinH / 2, bz, pal.ceramic);
    ctx.addBox(g, basinW - 0.06, basinH * 0.4, basinD - 0.06, bx, counterTopY + basinH - 0.008, bz, pal.ceramicInner);
    ctx.addCyl(g, 0.018, 0.018, 0.005, bx, counterTopY + basinH + 0.004, bz, pal.chrome, { segs: 10, cast: false });
    // Chrome mixer tap behind basin
    const tapZ = bz - basinD / 2 - 0.03;
    ctx.addCyl(g, 0.011, 0.014, 0.1, bx, counterTopY + 0.05, tapZ, pal.chrome, { segs: 10 });
    ctx.addBox(g, 0.016, 0.014, 0.085, bx, counterTopY + 0.095, tapZ + 0.035, pal.chrome);
  }

  // Integrated rear framed architectural vanity mirror panel reaching exact h
  const mirH = Math.max(0.14, h - counterTopY);
  const mirW = w * 0.92;
  const mirY = counterTopY + mirH / 2;
  const mirZ = -d / 2 + 0.02;
  ctx.addBox(g, mirW, mirH, 0.026, 0, mirY, mirZ, pal.darkMetal);
  ctx.addPlane(g, mirW - 0.04, mirH - 0.04, 0, mirY, mirZ + 0.015, pal.mirrorGlass);
}

/** 33. WC Toilet — floating wall-mounted WC suspendu (concealed bâti-support + wall-hung bowl) OR floor-standing pedestal WC. */
function buildWcToilet(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  color: string,
  spec: FurnitureMeshSpec,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const porc = ctx.getMat({ color, roughness: 0.14, metalness: 0.04 });
  const lowerName = (spec.name ?? '').toLowerCase();
  const isFloating =
    lowerName.includes('floating') || lowerName.includes('wall-mounted') || lowerName.includes('suspendu');

  if (isFloating) {
    // Concealed cistern boxing (bâti-support) flush against rear wall with top ledge & recessed dual-flush plate
    const boxMat = ctx.getMat({ color: '#f3f1ec', roughness: 0.84, metalness: 0.02 });
    const shelfMat = ctx.getMat({ color: '#e6e2da', roughness: 0.45, metalness: 0.04 });
    const cisternD = Math.min(0.19, d * 0.30);
    const cisternZ = -d / 2 + cisternD / 2;
    const capH = 0.024;
    ctx.addBox(g, w, h - capH, cisternD, 0, (h - capH) / 2, cisternZ, boxMat);
    ctx.addBox(g, w, capH, cisternD + 0.008, 0, h - capH / 2, cisternZ + 0.004, shelfMat);

    // Recessed dual-flush actuator plate on front of bâti-support
    const plateY = Math.min(h - 0.14, Math.max(0.76, h * 0.84));
    const plateZ = -d / 2 + cisternD + 0.005;
    ctx.addBox(g, 0.21, 0.135, 0.010, 0, plateY, plateZ, pal.darkMetal);
    ctx.addBox(g, 0.078, 0.072, 0.008, -0.042, plateY, plateZ + 0.004, pal.brushedSteel);
    ctx.addBox(g, 0.052, 0.072, 0.008, 0.048, plateY, plateZ + 0.004, pal.brushedSteel);

    // Wall-hung floating ceramic bowl (14 cm open air clearance underneath — zero floor pedestal!)
    const bowlW = Math.min(0.37, w * 0.86);
    const bowlD = Math.max(0.36, d - cisternD);
    const bowlZ = -d / 2 + cisternD + bowlD / 2;
    const bowlBotY = 0.14;
    const seatY = 0.42;
    const bowlH = seatY - bowlBotY;
    const bowlR = Math.min(bowlW / 2, bowlD * 0.46);

    // Rear wall-mount ceramic collar connecting smoothly into the bâti-support face
    ctx.addBox(g, bowlW * 0.88, bowlH * 0.82, bowlD * 0.45, 0, bowlBotY + bowlH * 0.56, -d / 2 + cisternD + bowlD * 0.22, porc);
    // Tapered sculptural floating bowl body (narrower underneath, full oval at rim)
    ctx.addCyl(g, bowlR, bowlR * 0.62, bowlH * 0.88, 0, bowlBotY + bowlH * 0.52, bowlZ + 0.02, porc, { segs: 16 });
    ctx.addSphere(g, bowlW * 0.48, bowlH * 0.34, bowlD * 0.48, 0, seatY - bowlH * 0.26, bowlZ + 0.01, porc, {
      wSegs: 14,
      hSegs: 8,
    });
    // Slim soft-close ceramic seat ring & lid
    ctx.addTorus(g, bowlR * 0.86, 0.018, 0, seatY + 0.006, bowlZ + 0.01, porc, {
      rotX: Math.PI / 2,
      scaleY: (bowlD * 0.46) / Math.max(0.05, bowlR * 0.86),
      rSegs: 8,
      tSegs: 16,
    });
    ctx.addCyl(g, bowlR * 0.88, bowlR * 0.90, 0.014, 0, seatY + 0.020, bowlZ + 0.005, pal.ceramicInner, { segs: 16 });
    return;
  }

  const seatY = Math.min(0.41, h * 0.53);
  const cisternD = Math.min(0.19, d * 0.31);
  const cisternW = w * 0.96;
  const cisternZ = -d / 2 + cisternD / 2;

  // Rear cistern tank + beveled lid + chrome dual-flush button reaching exact h
  const cisternH = h - 0.02;
  ctx.addBox(g, cisternW, cisternH - 0.02, cisternD, 0, (cisternH - 0.02) / 2, cisternZ, porc);
  ctx.addBox(g, cisternW + 0.01, 0.025, cisternD + 0.01, 0, h - 0.0175, cisternZ, porc);
  ctx.addCyl(g, 0.022, 0.022, 0.01, 0, h - 0.005, cisternZ, pal.chrome, { segs: 12 });

  // Pedestal base & rounded ceramic toilet bowl extending to +d/2
  const bowlD = d - cisternD;
  const bowlZ = -d / 2 + cisternD + bowlD / 2 - 0.01;
  const bowlR = Math.min(w / 2, bowlD / 2);
  // Narrow lower pedestal trapway
  ctx.addCyl(g, bowlR * 0.72, bowlR * 0.62, seatY * 0.65, 0, (seatY * 0.65) / 2, bowlZ - 0.02, porc, { segs: 14 });
  // Flared upper bowl body
  ctx.addCyl(g, bowlR, bowlR * 0.68, seatY * 0.45, 0, seatY - (seatY * 0.45) / 2, bowlZ, porc, { segs: 16 });
  // Elongated oval front lip to fill exact d
  ctx.addSphere(g, w * 0.46, seatY * 0.24, bowlD * 0.48, 0, seatY * 0.78, bowlZ + 0.01, porc, { wSegs: 14, hSegs: 8 });
  // Seat ring & closed slim lid
  ctx.addTorus(g, bowlR * 0.82, 0.022, 0, seatY + 0.01, bowlZ + 0.01, porc, {
    rotX: Math.PI / 2,
    scaleY: (bowlD * 0.46) / Math.max(0.05, bowlR * 0.82),
    rSegs: 8,
    tSegs: 16,
  });
  ctx.addCyl(g, bowlR * 0.84, bowlR * 0.88, 0.016, 0, seatY + 0.026, bowlZ, pal.ceramicInner, { segs: 16 });
}

/** 33b. Wall-Mounted Electric Towel Heater (Sèche-Serviette) — twin vertical collector rails, 3 clustered ladder rungs, wall standoffs & digital thermostat. */
function buildTowelHeater(
  ctx: MeshBuildContext,
  w: number,
  h: number,
  d: number,
  color: string,
  pal: ReturnType<typeof makePalette>
) {
  const g = ctx.group;
  const railMat = ctx.getMat({ color, roughness: 0.36, metalness: 0.42 });
  const ledMat = ctx.getMat({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 0.7, roughness: 0.2 });

  const colW = 0.032;
  const colD = 0.032;
  const frontZ = d / 2 - colD / 2 - 0.006;
  const colX = w / 2 - colW / 2;

  // Twin vertical side collector columns spanning exact [-h/2..+h/2] and [-w/2..+w/2]
  for (const side of [-1, 1]) {
    ctx.addBox(g, colW, h, colD, side * colX, 0, frontZ, railMat);
  }

  // 4 cylindrical wall-mounting standoffs reaching exact back plane (-d/2)
  const mountLen = Math.max(0.02, frontZ - colD / 2 - -d / 2);
  const mountZ = -d / 2 + mountLen / 2;
  for (const side of [-1, 1]) {
    for (const my of [-h * 0.36, h * 0.36]) {
      ctx.addCyl(g, 0.011, 0.013, mountLen, side * colX, my, mountZ, pal.darkMetal, { segs: 10, rotX: Math.PI / 2 });
    }
  }

  // 12 flat-oval horizontal heated ladder bars grouped in 3 towel-draping tiers
  const barW = Math.max(0.1, w - colW * 1.4);
  const tierCenters = [0.16, 0.23, 0.30, 0.37, 0.51, 0.58, 0.65, 0.72, 0.82, 0.87, 0.92, 0.96];
  for (const frac of tierCenters) {
    ctx.addBox(g, barW, 0.020, 0.018, 0, h * (frac - 0.5), frontZ + 0.002, railMat);
  }

  // Compact bottom-right digital thermostat control module + subtle power LED (strictly inside [w, h, d])
  const ctrlX = colX - 0.026;
  ctx.addBox(g, 0.068, 0.11, 0.036, ctrlX, -h / 2 + 0.075, frontZ + 0.002, pal.darkMetal);
  ctx.addBox(g, 0.036, 0.018, 0.004, ctrlX, -h / 2 + 0.095, d / 2 - 0.002, ledMat);
}

/** 34. Compact WC Hand Basin — slim cabinet + ceramic basin + mini chrome tap + compact rear mirror strip. */
function buildHandBasin(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const cabMat = ctx.getMat({ color, roughness: 0.56, metalness: 0.04 });
  const counterY = h * 0.78;
  const legH = 0.14;
  const cabH = counterY - legH - 0.04;

  // Slim cabinet body + door + vertical chrome handle
  ctx.addBox(g, w - 0.02, cabH, d - 0.02, 0, legH + cabH / 2, -0.005, cabMat);
  ctx.addBox(g, w - 0.03, cabH - 0.02, 0.018, 0, legH + cabH / 2, d / 2 - 0.01, cabMat);
  ctx.addBox(g, 0.01, 0.12, 0.016, w / 2 - 0.045, legH + cabH * 0.65, d / 2 + 0.004, pal.chrome);
  // Plumbing siphon pipe visible below cabinet
  ctx.addCyl(g, 0.018, 0.018, legH, 0, legH / 2, -0.02, pal.chrome, { segs: 8 });

  // Compact ceramic basin + recessed bowl + mini side tap
  ctx.addBox(g, w, 0.055, d, 0, counterY - 0.01, 0, pal.ceramic);
  ctx.addBox(g, w - 0.07, 0.02, d - 0.08, 0, counterY + 0.012, 0.01, pal.ceramicInner);
  ctx.addCyl(g, 0.01, 0.012, 0.08, w * 0.28, counterY + 0.055, -d / 2 + 0.05, pal.chrome, { segs: 8 });
  ctx.addBox(g, 0.055, 0.012, 0.012, w * 0.2, counterY + 0.09, -d / 2 + 0.05, pal.chrome);

  // Compact rear framed mirror backsplash reaching exact h
  const mirH = Math.max(0.12, h - counterY);
  ctx.addBox(g, w * 0.9, mirH, 0.02, 0, counterY + mirH / 2, -d / 2 + 0.012, pal.darkMetal);
  ctx.addPlane(g, w * 0.82, mirH - 0.03, 0, counterY + mirH / 2, -d / 2 + 0.024, pal.mirrorGlass);
}

/** 35. Bathroom Bidet — sculpted ceramic pedestal + oval basin + recessed interior + chrome mixer tap. */
function buildBidet(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const porc = ctx.getMat({ color, roughness: 0.14, metalness: 0.04 });
  const rimY = h - 0.05;

  // Rear deck housing + rounded pedestal + oval ceramic bowl
  ctx.addBox(g, w * 0.88, rimY, d * 0.34, 0, rimY / 2, -d / 2 + d * 0.17, porc);
  ctx.addCyl(g, w * 0.44, w * 0.34, rimY * 0.72, 0, (rimY * 0.72) / 2, 0.04, porc, { segs: 14 });
  ctx.addSphere(g, w / 2, rimY * 0.35, d * 0.44, 0, rimY * 0.7, 0.03, porc, { wSegs: 14, hSegs: 8 });
  // Recessed interior basin + drain
  ctx.addCyl(g, w * 0.34, w * 0.26, 0.025, 0, rimY - 0.008, 0.05, pal.ceramicInner, { segs: 14 });
  ctx.addCyl(g, 0.02, 0.02, 0.006, 0, rimY + 0.006, 0.05, pal.chrome, { segs: 10, cast: false });
  // Rear deck chrome bidet mixer faucet reaching exact h
  ctx.addCyl(g, 0.012, 0.015, 0.05, 0, rimY + 0.025, -d / 2 + 0.07, pal.chrome, { segs: 10 });
  ctx.addBox(g, 0.016, 0.014, 0.075, 0, h - 0.008, -d / 2 + 0.1, pal.chrome);
}

/** 36. Washer & Dryer Pair — enameled side-by-side or under-counter appliances with detergent drawer, dial strip, chrome bezel & glass porthole drum. */
function buildWasherDryer(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const enamel = ctx.getMat({ color, roughness: 0.28, metalness: 0.08 });
  const gapMat = ctx.getMat({ color: '#3a3f46', roughness: 0.7, metalness: 0.1 });
  const portholeGlass = ctx.getMat({ color: '#1b2430', roughness: 0.08, metalness: 0.42 });

  const units = w >= 0.9 ? 2 : 1;
  const underCounter = units === 1 && h >= 0.875;
  const counterH = underCounter ? 0.04 : 0;
  const appH = h - counterH;
  const appD = underCounter ? d - 0.02 : d;
  const appZOff = underCounter ? -0.01 : 0;
  const gap = units === 2 ? 0.02 : 0;
  const unitW = (w - gap) / units;

  for (let i = 0; i < units; i++) {
    const ux = units === 1 ? 0 : (i === 0 ? -(unitW + gap) / 2 : (unitW + gap) / 2);
    // Main appliance cabinet + top cap (or flush under continuous KARLBY oak worktop)
    ctx.addBox(g, unitW - (underCounter ? 0.01 : 0), appH - 0.02, appD - 0.015, ux, (appH - 0.02) / 2, appZOff - 0.007, enamel);
    ctx.addBox(g, unitW - (underCounter ? 0.01 : 0), 0.02, appD, ux, appH - 0.01, appZOff, underCounter ? enamel : pal.ceramic);

    // Top control fascia panel: detergent drawer line, central selector dial, dark LED display
    const fasciaH = appH * 0.16;
    const fasciaY = appH - 0.02 - fasciaH / 2;
    const frontZ = appZOff + appD / 2 - 0.006;
    ctx.addBox(g, unitW * 0.3, fasciaH * 0.72, 0.012, ux - unitW * 0.28, fasciaY, frontZ, pal.ceramicInner);
    ctx.addCyl(g, 0.026, 0.026, 0.018, ux, fasciaY, frontZ + 0.006, pal.chrome, { segs: 12, rotX: Math.PI / 2 });
    ctx.addBox(g, unitW * 0.26, fasciaH * 0.42, 0.01, ux + unitW * 0.26, fasciaY, frontZ + 0.002, pal.screenGlass);

    // Circular front-loading glass porthole door with chrome outer bezel & dark inner drum
    const drumR = Math.min(unitW * 0.35, appH * 0.25);
    const drumY = appH * 0.45;
    ctx.addTorus(g, drumR, 0.026, ux, drumY, frontZ + 0.008, pal.chrome, { rSegs: 8, tSegs: 18 });
    ctx.addCyl(g, drumR * 0.88, drumR * 0.88, 0.022, ux, drumY, frontZ + 0.002, portholeGlass, {
      segs: 16,
      rotX: Math.PI / 2,
    });
    // Door handle latch notch
    ctx.addBox(g, 0.018, 0.07, 0.024, ux + drumR + 0.006, drumY, frontZ + 0.016, gapMat);
  }

  // Continuous KARLBY oak worktop spanning cleanly above under-counter laundry appliance
  if (underCounter) {
    ctx.addBox(g, w + 0.01, counterH, d, 0, h - counterH / 2, 0, pal.woodLight);
  }
}

/** 36b. Tumble Dryer — enameled front-loading dryer (standalone or under-counter with continuous KARLBY oak worktop). */
function buildTumbleDryer(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const enamel = ctx.getMat({ color, roughness: 0.28, metalness: 0.08 });
  const bezelMat = ctx.getMat({ color: '#3b4048', roughness: 0.34, metalness: 0.55 });
  const portholeGlass = ctx.getMat({ color: '#161d26', roughness: 0.08, metalness: 0.45 });
  const ventMat = ctx.getMat({ color: '#4c525a', roughness: 0.65, metalness: 0.15 });

  const underCounter = h >= 0.875;
  const counterH = underCounter ? 0.04 : 0;
  const appH = h - counterH;
  const appD = underCounter ? d - 0.02 : d;
  const appZOff = underCounter ? -0.01 : 0;

  // Main appliance cabinet + top cap
  ctx.addBox(g, w - (underCounter ? 0.01 : 0), appH - 0.02, appD - 0.015, 0, (appH - 0.02) / 2, appZOff - 0.007, enamel);
  ctx.addBox(g, w - (underCounter ? 0.01 : 0), 0.02, appD, 0, appH - 0.01, appZOff, underCounter ? enamel : pal.ceramic);

  // Top control fascia panel: condenser water-tank drawer, selector dial, dark LED display
  const fasciaH = appH * 0.16;
  const fasciaY = appH - 0.02 - fasciaH / 2;
  const frontZ = appZOff + appD / 2 - 0.006;
  ctx.addBox(g, w * 0.32, fasciaH * 0.72, 0.012, -w * 0.27, fasciaY, frontZ, pal.ceramicInner);
  ctx.addCyl(g, 0.026, 0.026, 0.018, 0, fasciaY, frontZ + 0.006, pal.chrome, { segs: 12, rotX: Math.PI / 2 });
  ctx.addBox(g, w * 0.26, fasciaH * 0.42, 0.01, w * 0.26, fasciaY, frontZ + 0.002, pal.screenGlass);

  // Large circular front-loading dryer door with anthracite outer bezel & dark tinted glass
  const drumR = Math.min(w * 0.36, appH * 0.25);
  const drumY = appH * 0.47;
  ctx.addTorus(g, drumR, 0.028, 0, drumY, frontZ + 0.008, bezelMat, { rSegs: 8, tSegs: 18 });
  ctx.addCyl(g, drumR * 0.88, drumR * 0.88, 0.022, 0, drumY, frontZ + 0.002, portholeGlass, {
    segs: 16,
    rotX: Math.PI / 2,
  });
  // Door handle latch notch
  ctx.addBox(g, 0.018, 0.075, 0.024, drumR + 0.006, drumY, frontZ + 0.016, bezelMat);

  // Lower-left heat-pump / condenser maintenance grille
  ctx.addBox(g, w * 0.34, appH * 0.085, 0.01, -w * 0.24, appH * 0.08, frontZ, ventMat);

  // Continuous KARLBY oak worktop spanning cleanly above under-counter tumble dryer
  if (underCounter) {
    ctx.addBox(g, w + 0.01, counterH, d, 0, h - counterH / 2, 0, pal.woodLight);
  }
}

/** 36c. Tall Brushed-Stainless Fridge-Freezer — recessed plinth, double-door split (upper fridge + lower freezer), vertical bar handles & digital temp strip. */
function buildTallFridge(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const stainless = ctx.getMat({ color, roughness: 0.28, metalness: 0.68 });
  const sideSteel = ctx.getMat({ color: shiftColor(color, -0.07), roughness: 0.36, metalness: 0.55 });
  const gasketMat = ctx.getMat({ color: '#2b3036', roughness: 0.78, metalness: 0.08 });

  const plinthH = 0.05;
  const doorT = 0.042;
  const bodyD = d - doorT - 0.012;
  const bodyH = h - plinthH;

  // Recessed dark plinth base
  ctx.addBox(g, w - 0.04, plinthH, d - 0.06, 0, plinthH / 2, -0.01, pal.darkMetal);

  // Main insulated carcass (reaches back to -d/2 and top to exact h)
  ctx.addBox(g, w, bodyH, bodyD, 0, plinthH + bodyH / 2, -d / 2 + bodyD / 2, sideSteel);

  // Split double-door fronts: lower freezer (~34%) + upper tall fridge (~63%) with crisp gasket reveal
  const gapH = 0.016;
  const freezerH = (bodyH - gapH - 0.012) * 0.35;
  const fridgeH = bodyH - gapH - 0.012 - freezerH;
  const doorZ = d / 2 - doorT / 2 - 0.008;
  const doorW = w - 0.008;

  const freezerY = plinthH + 0.006 + freezerH / 2;
  const fridgeY = plinthH + 0.006 + freezerH + gapH + fridgeH / 2;

  ctx.addBox(g, doorW, freezerH, doorT, 0, freezerY, doorZ, stainless);
  ctx.addBox(g, doorW, fridgeH, doorT, 0, fridgeY, doorZ, stainless);
  // Dark gasket reveal strip between freezer & fridge doors
  ctx.addBox(g, doorW - 0.012, gapH, doorT * 0.75, 0, plinthH + 0.006 + freezerH + gapH / 2, doorZ - 0.004, gasketMat);

  // Vertical brushed-chrome tubular bar handles on left edge of both doors
  const handleX = -w / 2 + 0.055;
  const handleZ = d / 2 - 0.002;
  const upperHandleLen = Math.min(0.46, fridgeH * 0.42);
  const lowerHandleLen = Math.min(0.32, freezerH * 0.52);
  ctx.addCyl(g, 0.008, 0.008, upperHandleLen, handleX, fridgeY - fridgeH * 0.16, handleZ, pal.chrome, { segs: 10 });
  ctx.addCyl(g, 0.008, 0.008, lowerHandleLen, handleX, freezerY + freezerH * 0.12, handleZ, pal.chrome, { segs: 10 });

  // Compact digital temperature display panel on upper fridge door
  ctx.addBox(g, 0.13, 0.052, 0.008, 0, fridgeY + fridgeH * 0.24, doorZ + doorT / 2 + 0.002, pal.screenGlass);
}

/** 36d. Water Softener (Adoucisseur d'eau) — compact white/grey salt cabinet, hinged salt lid, digital control head & rear bypass plumbing risers. */
function buildWaterSoftener(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const cabinetMat = ctx.getMat({ color, roughness: 0.34, metalness: 0.06 });
  const lidMat = ctx.getMat({ color: '#cfd6dc', roughness: 0.38, metalness: 0.08 });
  const headMat = ctx.getMat({ color: '#3b424a', roughness: 0.45, metalness: 0.22 });
  const lcdAccent = ctx.getMat({ color: '#38bdf8', roughness: 0.2, metalness: 0.1 });
  const copper = ctx.getMat({ color: '#b86f46', roughness: 0.32, metalness: 0.85 });

  const plinthH = 0.04;
  const bodyH = h * 0.78;
  const bodyTopY = plinthH + bodyH;

  // Dark plinth base + main salt-tank cabinet body
  ctx.addBox(g, w - 0.02, plinthH, d - 0.02, 0, plinthH / 2, 0, pal.darkMetal);
  ctx.addBox(g, w, bodyH, d, 0, plinthH + bodyH / 2, 0, cabinetMat);

  // Hinged light-grey salt-fill lid on front half of cabinet top
  ctx.addBox(g, w - 0.016, 0.032, d * 0.56, 0, bodyTopY + 0.016, d * 0.2, lidMat);

  // Digital regeneration control fascia + blue LCD indicator on upper front face
  const fasciaW = w * 0.68;
  ctx.addBox(g, fasciaW, 0.11, 0.012, 0, bodyTopY - 0.08, d / 2 - 0.002, headMat);
  ctx.addBox(g, fasciaW * 0.58, 0.032, 0.008, 0, bodyTopY - 0.072, d / 2 + 0.003, lcdAccent);

  // Rear dark-grey bypass valve head block
  const headH = Math.max(0.08, h * 0.11);
  const headY = bodyTopY + headH / 2;
  ctx.addBox(g, w * 0.62, headH, d * 0.34, 0, headY, -d * 0.26, headMat);

  // Inlet & outlet copper/chrome bypass plumbing risers reaching exact h
  const riserBaseY = bodyTopY + headH;
  const riserH = Math.max(0.03, h - riserBaseY);
  ctx.addCyl(g, 0.012, 0.012, riserH, -w * 0.16, riserBaseY + riserH / 2, -d * 0.26, copper, { segs: 8 });
  ctx.addCyl(g, 0.012, 0.012, riserH, w * 0.16, riserBaseY + riserH / 2, -d * 0.26, copper, { segs: 8 });
}

/** 37. Workshop Workbench — thick butcher-block worktop, heavy dark-steel 4-leg frame, lower storage shelf, front vise, rear lip. */
function buildWorkbench(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const topMat = ctx.getMat({ color, roughness: 0.64, metalness: 0.03 });
  const shelfMat = ctx.getMat({ color: shiftColor(color, -0.08), roughness: 0.72, metalness: 0.02 });

  const lipH = 0.04;
  const topH = 0.055;
  const topY = h - lipH;
  const legH = topY - topH;

  // Heavy butcher-block top + rear backstop rail reaching exact h
  ctx.addBox(g, w, topH, d, 0, topY - topH / 2, 0, topMat);
  ctx.addBox(g, w, lipH, 0.026, 0, h - lipH / 2, -d / 2 + 0.013, shelfMat);

  // Heavy steel 4-post frame + upper/lower crossbars
  const lx = w / 2 - 0.06;
  const lz = d / 2 - 0.06;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addBox(g, 0.05, legH, 0.05, px, legH / 2, pz, pal.darkMetal);
  }
  ctx.addBox(g, lx * 2, 0.045, 0.035, 0, legH - 0.03, -lz, pal.darkMetal);
  ctx.addBox(g, lx * 2, 0.045, 0.035, 0, legH - 0.03, lz, pal.darkMetal);
  ctx.addBox(g, 0.035, 0.04, lz * 2, -lx, 0.22, 0, pal.darkMetal);
  ctx.addBox(g, 0.035, 0.04, lz * 2, lx, 0.22, 0, pal.darkMetal);

  // Full-width lower storage shelf
  ctx.addBox(g, lx * 1.96, 0.028, lz * 1.9, 0, 0.24, 0, shelfMat);

  // Front carpenter vise jaw block & screw bar
  ctx.addBox(g, 0.22, 0.06, 0.045, -w * 0.34, topY - topH - 0.02, d / 2 - 0.02, pal.castIron);
  ctx.addCyl(g, 0.009, 0.009, 0.16, -w * 0.34, topY - topH - 0.02, d / 2 + 0.015, pal.chrome, { segs: 8, rotZ: Math.PI / 2 });
}

/** Rubber gym floor tiles (1 × 1 m, 2 cm): dark base with slightly lighter tiles and visible seams. */
function buildGymMat(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const base = pal.toeKick; // shared dark material: the seams between tiles
  const tile = ctx.getMat({ color, roughness: 0.93, metalness: 0.0 });
  const t = Math.max(0.01, h);
  ctx.addBox(g, w, t * 0.6, d, 0, t * 0.3, 0, base, { cast: false });
  const nx = Math.max(1, Math.round(w)), nz = Math.max(1, Math.round(d));
  const tw = w / nx, td = d / nz;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      ctx.addBox(g, tw - 0.006, t * 0.4, td - 0.006, -w / 2 + tw * (i + 0.5), t * 0.8, -d / 2 + td * (j + 0.5), tile, { cast: false });
    }
  }
}

/** Squat rack / half rack: 4 uprights with hole rows, top frame with a knurled pull-up bar at the front, J-hooks and safety arms. */
function buildSquatRack(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const steel = pal.darkMetal; // shared material (perf budget)
  const up = 0.06;
  const px = w / 2 - up / 2, pz = d / 2 - up / 2;
  for (const [x, z] of [[-px, -pz], [px, -pz], [-px, pz], [px, pz]]) {
    ctx.addBox(g, up, h - 0.06, up, x, (h - 0.06) / 2, z, steel);
  }
  // floor frame and top frame
  for (const y of [0.03, h - 0.09]) {
    ctx.addBox(g, w, 0.06, up, 0, y, -pz, steel);
    ctx.addBox(g, w, 0.06, up, 0, y, pz, steel);
    ctx.addBox(g, up, 0.06, d, -px, y, 0, steel);
    ctx.addBox(g, up, 0.06, d, px, y, 0, steel);
  }
  // pull-up bar along the front top rail (inside the footprint)
  ctx.addCyl(g, 0.016, 0.016, w - 0.02, 0, h - 0.03, pz - 0.05, pal.chrome, { segs: 12, rotZ: Math.PI / 2 });
  // J-hooks on the front uprights at squat height; pipe safeties from front to back uprights, lower
  for (const x of [-px, px]) {
    ctx.addBox(g, 0.05, 0.1, 0.1, x, 1.35, pz - 0.08, pal.chrome);
    ctx.addCyl(g, 0.02, 0.02, d - 0.12, x, 0.85, 0, pal.chrome, { segs: 10, rotX: Math.PI / 2 });
  }
}

/** Corner stove floor plate (black steel, 8 mm): 90° back corner, 45° corners, rounded front; thin brushed top layer. */
function buildCornerHearthPlate(ctx: MeshBuildContext, w: number, h: number, d: number, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const plate = pal.castIron; // shared materials (perf budget)
  const top = pal.darkMetal;
  const t = Math.max(0.004, h);
  const body = new THREE.Mesh(ctx.getGeo(`hearth:${w.toFixed(3)}:${d.toFixed(3)}`), plate);
  body.scale.set(1, t * 0.85, 1);
  body.receiveShadow = true;
  g.add(body);
  const layer = new THREE.Mesh(ctx.getGeo(`hearth:${(w - 0.02).toFixed(3)}:${(d - 0.02).toFixed(3)}`), top);
  layer.scale.set(1, t * 0.15, 1);
  layer.position.y = t * 0.85;
  layer.receiveShadow = true;
  g.add(layer);
}

/** Mattress: quilted top and a darker side band (for bed frames imported without one, e.g. IKEA). */
function buildMattress(ctx: MeshBuildContext, w: number, h: number, d: number, color: string) {
  const g = ctx.group;
  const top = ctx.getMat({ color, roughness: 0.95, metalness: 0.0 });
  const band = ctx.getMat({ color: shiftColor(color, -0.12), roughness: 0.95, metalness: 0.0 });
  ctx.addBox(g, w, h * 0.7, d, 0, h * 0.35, 0, band);
  ctx.addBox(g, w - 0.01, h * 0.3, d - 0.01, 0, h * 0.85, 0, top);
  // quilting seams
  const n = Math.max(3, Math.round(d / 0.25));
  for (let i = 1; i < n; i++) ctx.addBox(g, w - 0.04, 0.004, 0.006, 0, h + 0.001, -d / 2 + (d * i) / n, band, { cast: false });
}

/** 38. ECS Hot-Water Cylinder — stand ring, tall enameled cylinder with domed caps, thermostat dial, copper plumbing pipes. */
function buildEcsTank(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const tankMat = ctx.getMat({ color, roughness: 0.26, metalness: 0.12 });
  const copper = ctx.getMat({ color: '#b86f46', roughness: 0.32, metalness: 0.85 });

  const r = Math.min(w, d) / 2;
  const baseH = 0.12;
  const domeH = Math.min(0.14, r * 0.45);
  const bodyH = Math.max(0.3, h - baseH - domeH * 1.4);

  // Heavy circular stand base
  ctx.addCyl(g, r * 0.86, r * 0.94, baseH, 0, baseH / 2, 0, pal.darkMetal, { segs: 16 });
  // Insulated tall vertical cylinder + subtle seam bands
  const cylY = baseH + bodyH / 2;
  ctx.addCyl(g, r, r, bodyH, 0, cylY, 0, tankMat, { segs: 20 });
  ctx.addTorus(g, r * 0.995, 0.008, 0, baseH + bodyH * 0.25, 0, pal.brushedSteel, { rotX: Math.PI / 2, rSegs: 6, tSegs: 18 });
  ctx.addTorus(g, r * 0.995, 0.008, 0, baseH + bodyH * 0.78, 0, pal.brushedSteel, { rotX: Math.PI / 2, rSegs: 6, tSegs: 18 });
  // Top domed cap reaching near h
  const domeY = baseH + bodyH;
  ctx.addSphere(g, r * 0.99, domeH, r * 0.99, 0, domeY, 0, tankMat, { thetaLen: Math.PI / 2, wSegs: 16, hSegs: 8 });

  // Front thermostat control panel & dial gauge
  ctx.addBox(g, 0.13, 0.16, 0.024, 0, h * 0.52, r - 0.006, pal.darkMetal);
  ctx.addCyl(g, 0.032, 0.032, 0.014, 0, h * 0.54, r + 0.008, pal.ceramic, { segs: 12, rotX: Math.PI / 2 });

  // Top copper hot/cold riser fittings reaching exact h
  const pipeH = Math.max(0.04, h - (domeY + domeH * 0.5));
  ctx.addCyl(g, 0.014, 0.014, pipeH, -0.06, h - pipeH / 2, 0, copper, { segs: 8 });
  ctx.addCyl(g, 0.014, 0.014, pipeH, 0.06, h - pipeH / 2, 0, copper, { segs: 8 });
}

/** Thermodynamic water heater (chauffe-eau thermodynamique): insulated tank + heat-pump head with 2 duct spigots. */
function buildThermoWaterHeater(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  void color;
  const tankMat = pal.ceramic; // white enamelled tank, shared palette material
  const r = Math.min(w, d) / 2;
  const feetH = 0.05;
  const headH = Math.min(0.42, h * 0.24);
  const spigotH = 0.06;
  const tankH = h - feetH - headH - spigotH;
  ctx.addCyl(g, r * 0.8, r * 0.8, feetH, 0, feetH / 2, 0, pal.darkMetal, { segs: 16 });
  ctx.addCyl(g, r, r, tankH, 0, feetH + tankH / 2, 0, tankMat, { segs: 20 });
  // Heat-pump head: dark grey housing with a lighter vent band
  const headY = feetH + tankH;
  ctx.addCyl(g, r * 0.98, r * 0.98, headH, 0, headY + headH / 2, 0, pal.darkMetal, { segs: 20 });
  ctx.addTorus(g, r * 0.96, 0.012, 0, headY + headH * 0.55, 0, pal.brushedSteel, { rotX: Math.PI / 2, rSegs: 6, tSegs: 18 });
  // Front control display
  ctx.addBox(g, 0.12, 0.07, 0.012, 0, headY + headH * 0.3, r * 0.98, pal.screenGlass);
  // Air inlet / outlet duct spigots on top reaching exact h
  for (const sx of [-r * 0.42, r * 0.42]) {
    ctx.addCyl(g, 0.08, 0.08, spigotH, sx, h - spigotH / 2, 0, pal.brushedSteel, { segs: 14 });
  }
}

/** Electrical cabinet (GTL / tableau électrique): white enclosure, full-height door, breaker window, handle. Front = +Z. */
function buildElectricalPanel(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  void color;
  const bodyMat = pal.ceramic; // white enclosure, shared palette material
  ctx.addBox(g, w, h, d - 0.02, 0, h / 2, -0.01, bodyMat);
  // Door panel + smoked breaker window + handle
  ctx.addBox(g, w - 0.03, h - 0.03, 0.02, 0, h / 2, d / 2 - 0.01, bodyMat);
  ctx.addBox(g, w * 0.62, h * 0.22, 0.004, 0, h * 0.68, d / 2 + 0.002, pal.screenGlass);
  ctx.addBox(g, 0.02, 0.14, 0.004, w / 2 - 0.06, h * 0.5, d / 2 + 0.002, pal.darkMetal);
}

/** 39. Outdoor Wooden Dining Table — slatted hardwood planks with drainage gaps, powder-coated metal frame & legs. */
function buildOutdoorDiningTable(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const teakMat = ctx.getMat({ color, roughness: 0.74, metalness: 0.02 });
  const frameMat = pal.darkMetal;

  const topH = 0.034;
  const legH = h - topH;

  // Powder-coated metal perimeter sub-frame
  ctx.addBox(g, w - 0.02, 0.032, d - 0.02, 0, h - topH - 0.016, 0, frameMat);

  // Individual slatted teak planks with clean drainage gaps
  const slats = Math.max(5, Math.min(8, Math.round(d / 0.13)));
  const gap = 0.012;
  const slatD = (d - gap * (slats - 1)) / slats;
  for (let i = 0; i < slats; i++) {
    const sz = -d / 2 + slatD / 2 + i * (slatD + gap);
    ctx.addBox(g, w, topH, slatD, 0, h - topH / 2, sz, teakMat);
  }

  // 4 powder-coated angled metal legs + lower H-stretcher
  const lx = w / 2 - 0.08;
  const lz = d / 2 - 0.07;
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addBox(g, 0.042, legH, 0.042, px, legH / 2, pz, frameMat);
  }
  ctx.addBox(g, 0.028, 0.028, lz * 2, -lx, 0.16, 0, frameMat);
  ctx.addBox(g, 0.028, 0.028, lz * 2, lx, 0.16, 0, frameMat);
  ctx.addBox(g, lx * 2, 0.028, 0.028, 0, 0.16, 0, frameMat);
}

/** 40. Outdoor Dining Chair — dark metal frame, slim armrests, slatted teak seat & slatted angled backrest. */
function buildOutdoorChair(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const teakMat = ctx.getMat({ color, roughness: 0.76, metalness: 0.02 });
  const frameMat = pal.darkMetal;

  const seatY = Math.min(0.45, h * 0.55);
  const lx = w / 2 - 0.018;
  const lz = d / 2 - 0.018;

  // 4 slim metal legs + seat frame rails
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addBox(g, 0.024, seatY, 0.024, px, seatY / 2, pz, frameMat);
  }
  ctx.addBox(g, lx * 2, 0.022, 0.022, 0, seatY - 0.015, lz, frameMat);
  ctx.addBox(g, lx * 2, 0.022, 0.022, 0, seatY - 0.015, -lz, frameMat);

  // Slatted hardwood seat planks
  const seatSlats = 4;
  const gap = 0.012;
  const sD = (d - 0.05 - gap * (seatSlats - 1)) / seatSlats;
  for (let i = 0; i < seatSlats; i++) {
    const sz = -(d - 0.05) / 2 + sD / 2 + i * (sD + gap);
    ctx.addBox(g, w - 0.05, 0.02, sD, 0, seatY + 0.01, sz, teakMat);
  }

  // Rear metal uprights + slim armrests with teak tops
  const backH = h - seatY;
  const armH = Math.min(0.21, backH * 0.55);
  for (const side of [-1, 1]) {
    const ax = side * lx;
    ctx.addBox(g, 0.024, backH, 0.024, ax, seatY + backH / 2, -lz + 0.012, frameMat, { rotX: -0.05 });
    ctx.addBox(g, 0.022, armH, 0.022, ax, seatY + armH / 2, lz * 0.78, frameMat);
    ctx.addBox(g, 0.036, 0.02, d * 0.86, ax, seatY + armH, 0, teakMat);
  }

  // 3 horizontal slatted wood backrest rails reaching exact h
  for (let i = 0; i < 3; i++) {
    const ry = seatY + backH * (0.34 + i * 0.29);
    ctx.addBox(g, w - 0.04, 0.062, 0.02, 0, Math.min(h - 0.032, ry), -lz + 0.016 - i * 0.008, teakMat, { rotX: -0.06 });
  }
}

/** 41. Outdoor Lounge Sofa — slatted teak frame & legs, wood arm/back rails, plush weatherproof cushions & throw pillows. */
function buildOutdoorSofa(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const cushionMat = ctx.getMat({ color, roughness: 0.9, metalness: 0.0 });
  const backCushMat = ctx.getMat({ color: shiftColor(color, 0.03), roughness: 0.92, metalness: 0.0 });
  const pillowMat = ctx.getMat({ color: '#8d9b87', roughness: 0.92, metalness: 0.0 });
  const teak = pal.woodMed;

  const legH = 0.18;
  const deckH = 0.05;
  const seatCushH = 0.14;
  const armH = Math.min(h * 0.74, legH + deckH + seatCushH + 0.18);
  const lx = w / 2 - 0.06;
  const lz = d / 2 - 0.06;

  // Teak 4-leg base & slatted platform deck
  for (const [px, pz] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
    ctx.addBox(g, 0.055, legH, 0.055, px, legH / 2, pz, teak);
  }
  ctx.addBox(g, w, deckH, d, 0, legH + deckH / 2, 0, teak);

  // Teak slatted backrest & side arm frames
  const frameBackH = h - legH - deckH - 0.06;
  ctx.addBox(g, w, 0.04, 0.045, 0, legH + deckH + frameBackH, -d / 2 + 0.025, teak);
  ctx.addBox(g, w, 0.04, 0.045, 0, legH + deckH + frameBackH * 0.5, -d / 2 + 0.025, teak);
  for (const side of [-1, 1]) {
    const ax = side * (w / 2 - 0.03);
    ctx.addBox(g, 0.05, armH - legH - deckH, 0.05, ax, legH + deckH + (armH - legH - deckH) / 2, d / 2 - 0.05, teak);
    ctx.addBox(g, 0.05, frameBackH, 0.05, ax, legH + deckH + frameBackH / 2, -d / 2 + 0.03, teak);
    ctx.addBox(g, 0.06, 0.035, d, ax, armH, 0, teak);
  }

  // 3 plush seat cushions & 3 back cushions reaching exact h
  const innerW = w - 0.14;
  const gap = 0.016;
  const n = 3;
  const cw = (innerW - gap * (n - 1)) / n;
  const seatY = legH + deckH + seatCushH / 2;
  const backCushH = h - (legH + deckH + seatCushH * 0.8);
  for (let i = 0; i < n; i++) {
    const cx = -innerW / 2 + cw / 2 + i * (cw + gap);
    ctx.addBox(g, cw, seatCushH, d - 0.16, cx, seatY, 0.05, cushionMat);
    ctx.addBox(g, cw - 0.01, backCushH, 0.15, cx, h - backCushH / 2, -d / 2 + 0.14, backCushMat, { rotX: -0.12 });
  }

  // 2 sage-green outdoor throw pillows
  const py = legH + deckH + seatCushH + 0.12;
  ctx.addSphere(g, 0.15, 0.14, 0.06, -innerW / 2 + 0.18, py, -d / 2 + 0.26, pillowMat, { rotY: 0.35, wSegs: 10, hSegs: 8 });
  ctx.addSphere(g, 0.15, 0.14, 0.06, innerW / 2 - 0.18, py, -d / 2 + 0.26, pillowMat, { rotY: -0.35, wSegs: 10, hSegs: 8 });
}

/** 42. Outdoor Coffee Table — slatted hardwood planks, powder-coated metal frame & sled legs. */
function buildOutdoorCoffeeTable(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const teakMat = ctx.getMat({ color, roughness: 0.74, metalness: 0.02 });
  const frameMat = pal.darkMetal;

  const topH = 0.028;
  const legH = h - topH;

  // Metal perimeter frame & U-shaped sled legs at ±X
  ctx.addBox(g, w - 0.02, 0.026, d - 0.02, 0, h - topH - 0.013, 0, frameMat);
  for (const side of [-1, 1]) {
    const sx = side * (w / 2 - 0.05);
    ctx.addBox(g, 0.032, legH, 0.032, sx, legH / 2, -d / 2 + 0.05, frameMat);
    ctx.addBox(g, 0.032, legH, 0.032, sx, legH / 2, d / 2 - 0.05, frameMat);
    ctx.addBox(g, 0.032, 0.026, d - 0.07, sx, 0.013, 0, frameMat);
  }

  // Slatted teak planks reaching exact h
  const slats = 5;
  const gap = 0.012;
  const slatD = (d - gap * (slats - 1)) / slats;
  for (let i = 0; i < slats; i++) {
    const sz = -d / 2 + slatD / 2 + i * (slatD + gap);
    ctx.addBox(g, w, topH, slatD, 0, h - topH / 2, sz, teakMat);
  }
}

/** Outdoor kitchen — rendered masonry base with 3 dark doors, stone worktop, built-in gas grill with a raised lid on the left, a small sink on the right. Back is at −Z (against the wall). */
function buildOutdoorKitchen(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const baseMat = ctx.getMat({ color, roughness: 0.92, metalness: 0.0 });
  const topMat = ctx.getMat({ color: '#6f6a63', roughness: 0.55, metalness: 0.02 });
  const steel = pal.brushedSteel;
  const dark = pal.darkMetal;
  const topY = Math.min(0.9, h - 0.2);
  const topT = 0.04;
  const baseH = topY - topT;
  // Masonry base (recessed toe kick) and worktop with a small front overhang.
  ctx.addBox(g, w - 0.04, baseH - 0.08, d - 0.06, 0, 0.08 + (baseH - 0.08) / 2, -0.01, baseMat);
  ctx.addBox(g, w - 0.1, 0.08, d - 0.14, 0, 0.04, -0.04, dark);
  ctx.addBox(g, w, topT, d, 0, topY - topT / 2, 0, topMat);
  // Three cabinet doors with bar handles.
  const doorW = (w - 0.16) / 3;
  for (let i = 0; i < 3; i++) {
    const cx = -w / 2 + 0.08 + doorW / 2 + i * doorW;
    ctx.addBox(g, doorW - 0.03, baseH - 0.2, 0.02, cx, 0.08 + (baseH - 0.08) / 2, d / 2 - 0.03, dark);
    ctx.addBox(g, 0.16, 0.018, 0.02, cx, baseH - 0.12, d / 2 - 0.01, steel);
  }
  // Built-in grill on the left: body flush in the worktop, lid raised above it.
  const gw = Math.min(0.78, w * 0.4);
  const gx = -w / 2 + 0.08 + gw / 2;
  const gd = d - 0.14;
  ctx.addBox(g, gw, 0.05, gd, gx, topY + 0.025, -0.02, steel);
  const lidH = Math.max(0.05, h - topY - 0.05);
  ctx.addBox(g, gw, lidH, 0.14, gx, topY + 0.05 + lidH / 2, -d / 2 + 0.12, steel);
  ctx.addBox(g, gw - 0.12, 0.022, 0.022, gx, topY + 0.07, d / 2 - 0.05, steel);
  for (const k of [-1, 0, 1]) ctx.addBox(g, 0.04, 0.03, 0.04, gx + k * (gw / 3.2), baseH - 0.03, d / 2 - 0.01, dark);
  // Sink on the right with a tall tap.
  const sx = w / 2 - 0.3;
  ctx.addBox(g, 0.4, 0.012, 0.34, sx, topY + 0.006, 0.02, steel);
  ctx.addBox(g, 0.025, 0.3, 0.025, sx, topY + 0.15, -d / 2 + 0.1, steel);
  ctx.addBox(g, 0.025, 0.025, 0.16, sx, topY + 0.29, -d / 2 + 0.17, steel);
}

/** 43. Poolside Sun Lounger — slatted hardwood/metal frame, 4 low legs + rear wheels, angled backrest, segmented cushion & headrest pillow. */
function buildSunLounger(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const cushionMat = ctx.getMat({ color, roughness: 0.9, metalness: 0.0 });
  const pillowMat = ctx.getMat({ color: shiftColor(color, 0.08), roughness: 0.92, metalness: 0.0 });
  const teak = pal.woodMed;

  const deckY = Math.min(0.18, h * 0.5);
  const frameT = 0.035;
  const cushH = 0.045;
  const lx = w / 2 - 0.045;

  // Front legs, mid support legs, and rear rolling poolside wheels
  ctx.addBox(g, 0.04, deckY, 0.04, -lx, deckY / 2, d / 2 - 0.14, teak);
  ctx.addBox(g, 0.04, deckY, 0.04, lx, deckY / 2, d / 2 - 0.14, teak);
  ctx.addBox(g, 0.04, deckY, 0.04, -lx, deckY / 2, -0.1, teak);
  ctx.addBox(g, 0.04, deckY, 0.04, lx, deckY / 2, -0.1, teak);
  // Rear wheels at -Z
  const wheelR = Math.min(0.085, deckY * 0.5);
  ctx.addCyl(g, wheelR, wheelR, 0.03, -lx - 0.01, wheelR, -d / 2 + 0.12, pal.darkMetal, { segs: 12, rotZ: Math.PI / 2 });
  ctx.addCyl(g, wheelR, wheelR, 0.03, lx + 0.01, wheelR, -d / 2 + 0.12, pal.darkMetal, { segs: 12, rotZ: Math.PI / 2 });
  ctx.addBox(g, 0.04, deckY - wheelR, 0.04, -lx, wheelR + (deckY - wheelR) / 2, -d / 2 + 0.12, teak);
  ctx.addBox(g, 0.04, deckY - wheelR, 0.04, lx, wheelR + (deckY - wheelR) / 2, -d / 2 + 0.12, teak);

  // Full-length side rails (exact w × d)
  ctx.addBox(g, 0.045, frameT, d, -w / 2 + 0.0225, deckY, 0, teak);
  ctx.addBox(g, 0.045, frameT, d, w / 2 - 0.0225, deckY, 0, teak);
  ctx.addBox(g, w - 0.04, frameT, 0.045, 0, deckY, d / 2 - 0.0225, teak);
  ctx.addBox(g, w - 0.04, frameT, 0.045, 0, deckY, -d / 2 + 0.0225, teak);

  // Flat lower deck slats + flat lounger cushion (from -0.22*d to +d/2)
  const flatD = d * 0.65;
  const flatZ = d / 2 - flatD / 2;
  ctx.addBox(g, w - 0.09, 0.022, flatD - 0.04, 0, deckY, flatZ, teak);
  ctx.addBox(g, w - 0.08, cushH, flatD - 0.05, 0, deckY + frameT / 2 + cushH / 2, flatZ, cushionMat);

  // Angled reclined backrest section & cushion rising cleanly to exact h at -Z head end
  const backD = d - flatD;
  const riseH = Math.max(0.06, h - (deckY + frameT / 2 + cushH));
  const pitch = Math.atan2(riseH, backD * 0.85);
  const backLen = Math.hypot(backD * 0.85, riseH);
  const backCenterZ = -d / 2 + backD * 0.5;
  const backCenterY = deckY + frameT / 2 + riseH * 0.45;
  ctx.addBox(g, w - 0.1, 0.022, backLen, 0, backCenterY, backCenterZ, teak, { rotX: pitch });
  ctx.addBox(g, w - 0.09, cushH, backLen - 0.04, 0, backCenterY + cushH * 0.65, backCenterZ + 0.01, cushionMat, {
    rotX: pitch,
  });

  // Rolled headrest pillow nestled near top of backrest (peaking right at h)
  const rollR = Math.min(0.045, riseH * 0.38);
  ctx.addCyl(g, rollR, rollR, w * 0.58, 0, h - rollR, -d / 2 + 0.15, pillowMat, { segs: 10, rotZ: Math.PI / 2 });
}

/** 44. Architectural Cabinet Fallback (only for unknown user-created shapes — never hit by starter catalog). */
function buildCabinetFallback(ctx: MeshBuildContext, w: number, h: number, d: number, color: string, mountType: MountTypeLike, pal: ReturnType<typeof makePalette>) {
  const g = ctx.group;
  const bodyMat = ctx.getMat({ color, roughness: 0.68, metalness: 0.04 });
  const trimMat = ctx.getMat({ color: shiftColor(color, -0.08), roughness: 0.72, metalness: 0.04 });
  const yOff = mountType === 'wall' ? -h / 2 : 0;

  const kickH = mountType === 'wall' ? 0 : Math.min(0.06, h * 0.1);
  const bodyH = Math.max(0.04, h - kickH);
  if (kickH > 0) {
    ctx.addBox(g, w - 0.04, kickH, d - 0.05, 0, yOff + kickH / 2, -0.015, pal.toeKick);
  }
  ctx.addBox(g, w, bodyH, d - 0.018, 0, yOff + kickH + bodyH / 2, -0.009, trimMat);
  ctx.addBox(g, w - 0.03, bodyH - 0.03, 0.018, 0, yOff + kickH + bodyH / 2, d / 2 - 0.009, bodyMat);
  ctx.addBox(g, Math.min(0.14, w * 0.3), 0.012, 0.016, 0, yOff + kickH + bodyH * 0.6, d / 2 + 0.006, pal.brushedSteel);
}

// ═══════════════════════════════════════════════════════════════════════════════
// Public Entry Point, Cache Stats & Geometry Inspection
// ═══════════════════════════════════════════════════════════════════════════════

/** Build a rich, multi-part procedural architectural Three.js model for any catalog or custom item. */
export function buildFurnitureModel(spec: FurnitureMeshSpec): BuiltFurnitureModel {
  const w = Math.max(0.02, (Number.isFinite(spec.widthCm) ? spec.widthCm : 60) / 100);
  const d = Math.max(0.02, (Number.isFinite(spec.depthCm) ? spec.depthCm : 60) / 100);
  const h = Math.max(0.012, (Number.isFinite(spec.heightCm) ? spec.heightCm : 60) / 100);
  const color = spec.color && spec.color.trim() ? spec.color.trim() : '#c8bfb2';
  const mountType: MountTypeLike = spec.mountType ?? 'floor';

  const { builderId, isFallback } = resolveFurnitureBuilder(spec);
  const ctx = createBuildContext();
  const pal = makePalette(ctx, color, spec);

  ctx.group.name = `furniture:${builderId}`;

  switch (builderId) {
    case 'sofa':
      buildSofa(ctx, w, h, d, color, pal);
      break;
    case 'corner_sofa':
      buildCornerSofa(ctx, w, h, d, color, pal);
      break;
    case 'armchair':
      buildArmchair(ctx, w, h, d, color, pal);
      break;
    case 'dining_chair':
      buildDiningChair(ctx, w, h, d, color, pal);
      break;
    case 'bar_stool':
      buildBarStool(ctx, w, h, d, color, pal);
      break;
    case 'office_chair':
      buildOfficeChair(ctx, w, h, d, color, pal);
      break;
    case 'dining_table':
      buildDiningTable(ctx, w, h, d, color, pal);
      break;
    case 'coffee_table':
      buildCoffeeTable(ctx, w, h, d, color, pal);
      break;
    case 'side_table':
      buildSideTable(ctx, w, h, d, color, pal);
      break;
    case 'desk':
      buildDesk(ctx, w, h, d, color, pal);
      break;
    case 'bed':
      buildBed(ctx, w, h, d, color, pal);
      break;
    case 'nightstand':
      buildNightstand(ctx, w, h, d, color, pal);
      break;
    case 'wardrobe':
      buildWardrobe(ctx, w, h, d, color, spec, pal);
      break;
    case 'dresser':
      buildDresser(ctx, w, h, d, color, pal);
      break;
    case 'bookshelf':
      buildBookshelf(ctx, w, h, d, color, pal);
      break;
    case 'tv_console':
      buildTvConsole(ctx, w, h, d, color, pal);
      break;
    case 'kitchen_base':
      buildKitchenBase(ctx, w, h, d, spec, pal);
      break;
    case 'kitchen_tall':
      buildKitchenTall(ctx, w, h, d, spec, pal);
      break;
    case 'kitchen_island':
      buildKitchenIsland(ctx, w, h, d, spec, pal);
      break;
    case 'kitchen_wall_cab':
      buildKitchenWallCab(ctx, w, h, d, pal, spec.name ?? '');
      break;
    case 'rug':
      buildRug(ctx, w, h, d, color, spec.texture);
      break;
    case 'framed_art':
      buildFramedArt(ctx, w, h, d, color, spec.texture);
      break;
    case 'wall_mirror':
      buildWallMirror(ctx, w, h, d, pal);
      break;
    case 'wall_tv':
      buildWallTv(ctx, w, h, d, pal);
      break;
    case 'desktop_monitor':
      buildDesktopMonitor(ctx, w, h, d, pal);
      break;
    case 'laptop':
      buildLaptop(ctx, w, h, d, color, pal);
      break;
    case 'floor_lamp':
      buildFloorLamp(ctx, w, h, d, color, pal);
      break;
    case 'pendant_light':
      buildPendantLight(ctx, w, h, d, color, spec, pal);
      break;
    case 'ceiling_flush':
      buildCeilingFlush(ctx, w, h, d, color, spec, pal);
      break;
    case 'wood_stove':
      buildWoodStove(ctx, w, h, d, color, pal);
      break;
    case 'bathtub':
      buildBathtub(ctx, w, h, d, color, pal);
      break;
    case 'walk_in_shower':
      buildWalkInShower(ctx, w, h, d, spec, pal);
      break;
    case 'double_vanity':
      buildVanity(ctx, w, h, d, color, 2, pal);
      break;
    case 'single_vanity':
      buildVanity(ctx, w, h, d, color, 1, pal);
      break;
    case 'wc_toilet':
      buildWcToilet(ctx, w, h, d, color, spec, pal);
      break;
    case 'hand_basin':
      buildHandBasin(ctx, w, h, d, color, pal);
      break;
    case 'bidet':
      buildBidet(ctx, w, h, d, color, pal);
      break;
    case 'towel_heater':
      buildTowelHeater(ctx, w, h, d, color, pal);
      break;
    case 'washer_dryer':
      buildWasherDryer(ctx, w, h, d, color, pal);
      break;
    case 'tumble_dryer':
      buildTumbleDryer(ctx, w, h, d, color, pal);
      break;
    case 'tall_fridge':
      buildTallFridge(ctx, w, h, d, color, pal);
      break;
    case 'water_softener':
      buildWaterSoftener(ctx, w, h, d, color, pal);
      break;
    case 'coffee_machine':
      buildCoffeeMachine(ctx, w, h, d, color, pal);
      break;
    case 'food_processor':
      buildFoodProcessor(ctx, w, h, d, color, pal);
      break;
    case 'worktop':
      buildWorktop(ctx, w, h, d, pal);
      break;
    case 'electrical_panel':
      buildElectricalPanel(ctx, w, h, d, color, pal);
      break;
    case 'workbench':
      buildWorkbench(ctx, w, h, d, color, pal);
      break;
    case 'gym_mat':
      buildGymMat(ctx, w, h, d, color, pal);
      break;
    case 'squat_rack':
      buildSquatRack(ctx, w, h, d, color, pal);
      break;
    case 'mattress':
      buildMattress(ctx, w, h, d, color);
      break;
    case 'corner_hearth_plate':
      buildCornerHearthPlate(ctx, w, h, d, pal);
      break;
    case 'ecs_tank':
      if (/thermodyn/i.test(spec.name ?? '')) buildThermoWaterHeater(ctx, w, h, d, color, pal);
      else buildEcsTank(ctx, w, h, d, color, pal);
      break;
    case 'outdoor_dining_table':
      buildOutdoorDiningTable(ctx, w, h, d, color, pal);
      break;
    case 'outdoor_chair':
      buildOutdoorChair(ctx, w, h, d, color, pal);
      break;
    case 'outdoor_sofa':
      buildOutdoorSofa(ctx, w, h, d, color, pal);
      break;
    case 'outdoor_coffee_table':
      buildOutdoorCoffeeTable(ctx, w, h, d, color, pal);
      break;
    case 'outdoor_kitchen':
      buildOutdoorKitchen(ctx, w, h, d, color, pal);
      break;
    case 'sun_lounger':
      buildSunLounger(ctx, w, h, d, color, pal);
      break;
    default:
      buildCabinetFallback(ctx, w, h, d, color, mountType, pal);
      break;
  }

  let alive = true;

  const retain = () => {
    if (alive) return;
    alive = true;
    for (const [key, geo] of ctx.usedGeoKeys.entries()) {
      const existing = geometryPool.get(key);
      if (existing) {
        existing.refCount += 1;
      } else {
        geometryPool.set(key, { resource: geo, refCount: 1 });
      }
    }
    for (const [key, mat] of ctx.usedMatKeys.entries()) {
      const existing = materialPool.get(key);
      if (existing) {
        existing.refCount += 1;
      } else {
        materialPool.set(key, { resource: mat, refCount: 1 });
      }
    }
  };

  const dispose = () => {
    if (!alive) return;
    alive = false;
    for (const [key] of ctx.usedGeoKeys.entries()) {
      const entry = geometryPool.get(key);
      if (!entry) continue;
      entry.refCount -= 1;
      if (entry.refCount <= 0) {
        entry.resource.dispose();
        geometryPool.delete(key);
      }
    }
    for (const [key] of ctx.usedMatKeys.entries()) {
      const entry = materialPool.get(key);
      if (!entry) continue;
      entry.refCount -= 1;
      if (entry.refCount <= 0) {
        entry.resource.dispose();
        materialPool.delete(key);
      }
    }
    for (const owned of ctx.ownedMaterials) {
      owned.dispose();
    }
  };

  return {
    group: ctx.group,
    builderId,
    isFallback,
    retain,
    dispose,
  };
}

/** Inspect a Three.js furniture group for triangles, materials, NaN/Inf vertices, and exact world bounding box. */
export function inspectFurnitureGroup(root: THREE.Object3D): FurnitureGroupInspection {
  root.updateWorldMatrix(true, true);

  let meshCount = 0;
  let triangleCount = 0;
  let vertexCount = 0;
  let nonFiniteVertices = 0;
  const geoSet = new Set<THREE.BufferGeometry>();
  const matSet = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    meshCount += 1;

    const geo = mesh.geometry;
    if (geo) {
      geoSet.add(geo);
      const pos = geo.getAttribute('position');
      if (pos) {
        vertexCount += pos.count;
        const arr = pos.array;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) nonFiniteVertices += 1;
        }
      }
      const idx = geo.getIndex();
      const count = idx ? idx.count : pos ? pos.count : 0;
      triangleCount += Math.floor(count / 3);
    }

    if (Array.isArray(mesh.material)) {
      for (const m of mesh.material) matSet.add(m);
    } else if (mesh.material) {
      matSet.add(mesh.material);
    }
  });

  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);

  return {
    meshCount,
    triangleCount,
    vertexCount,
    uniqueGeometries: geoSet.size,
    uniqueMaterials: matSet.size,
    nonFiniteVertices,
    bboxSize: [size.x, size.y, size.z],
    bboxMin: [box.min.x, box.min.y, box.min.z],
    bboxMax: [box.max.x, box.max.y, box.max.z],
  };
}

/** Inspect active ref-counted GPU cache entries (useful for leak detection tests). */
export function getFurnitureCacheStats(): FurnitureCacheStats {
  let totalGeometryRefs = 0;
  for (const e of geometryPool.values()) totalGeometryRefs += e.refCount;
  let totalMaterialRefs = 0;
  for (const e of materialPool.values()) totalMaterialRefs += e.refCount;
  return {
    geometries: geometryPool.size,
    materials: materialPool.size,
    totalGeometryRefs,
    totalMaterialRefs,
  };
}

/** Force-dispose all cached shared geometries & materials (teardown / test helper). */
export function disposeFurnitureMeshCaches(): void {
  for (const entry of geometryPool.values()) {
    entry.resource.dispose();
  }
  geometryPool.clear();
  for (const entry of materialPool.values()) {
    entry.resource.dispose();
  }
  materialPool.clear();
}
