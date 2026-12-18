import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  HedgerowItem,
  HouseMeta,
  NeighborBuilding,
  Parcel,
  RoadSegment,
  TerrainData,
  TreeItem,
  WaterBody,
  WoodlandZone,
} from '../types';
import { getSiteTextureLibrary } from '../lib/foliageTextures';

type SampleTerrainFn = (terrain: TerrainData, x: number, z: number) => number;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function pointInPolygon(x: number, z: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Centre of the two plots; detail fades out from here. */
const SITE_CENTRE: [number, number] = [0, -30];
/** Within 150 m every tree stays. Beyond, spacing grows to ×2.2 at 450 m (fog hides the rest). */
export function farThinning(x: number, z: number): number {
  const d = Math.hypot(x - SITE_CENTRE[0], z - SITE_CENTRE[1]);
  return d <= 150 ? 1 : Math.min(2.2, 1 + (d - 150) / 250);
}

function isNearAnyRoad(x: number, z: number, roads: RoadSegment[]): boolean {
  for (const r of roads) {
    const clearance = r.widthM * 0.65 + 2.2;
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      if (distToSegment(x, z, a[0], a[1], b[0], b[1]) < clearance) return true;
    }
  }
  return false;
}

function isNearAnyBuilding(x: number, z: number, neighbors: NeighborBuilding[], houses: HouseMeta[]): boolean {
  for (const h of houses) {
    if (Math.hypot(x - h.placement.x, z - h.placement.z) < 16) return true;
  }
  for (const n of neighbors) {
    const r = Math.max(n.widthM, n.depthM) * 0.55 + 3.0;
    if (Math.hypot(x - n.x, z - n.z) < r) return true;
  }
  return false;
}

/**
 * Generates consistent meter-scale planar UVs for walls and pitched roofs so shared
 * neutral limestone/plaster and Charentais barrel-tile textures align naturally without
 * stretching (horizontal along eaves/facades, vertical up walls/roof slopes).
 */
function applyMeterPlanarUVs(geom: THREE.BufferGeometry, tileMeters: number): THREE.BufferGeometry {
  const nonIndexed = geom.index ? geom.toNonIndexed() : geom;
  if (nonIndexed !== geom) geom.dispose();
  nonIndexed.computeVertexNormals();

  const pos = nonIndexed.attributes.position;
  const norm = nonIndexed.attributes.normal;
  const uvs = new Float32Array(pos.count * 2);
  const invTile = 1 / tileMeters;

  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const uAxis = new THREE.Vector3();
  const vAxis = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < pos.count; i += 3) {
    n.fromBufferAttribute(norm, i).normalize();
    if (Math.abs(n.y) > 0.96) {
      // Nearly flat horizontal face
      for (let k = 0; k < 3; k++) {
        p.fromBufferAttribute(pos, i + k);
        uvs[(i + k) * 2] = p.x * invTile;
        uvs[(i + k) * 2 + 1] = p.z * invTile;
      }
    } else {
      // Horizontal axis along wall/eave, V axis running up wall or roof slope
      uAxis.crossVectors(up, n).normalize();
      vAxis.crossVectors(n, uAxis).normalize();
      for (let k = 0; k < 3; k++) {
        p.fromBufferAttribute(pos, i + k);
        uvs[(i + k) * 2] = p.dot(uAxis) * invTile;
        uvs[(i + k) * 2 + 1] = p.dot(vAxis) * invTile;
      }
    }
  }

  nonIndexed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return nonIndexed;
}

interface HamletTextureSet {
  wallMap: THREE.CanvasTexture;
  wallBump: THREE.CanvasTexture;
  tileMap: THREE.CanvasTexture;
  tileBump: THREE.CanvasTexture;
  ribMap: THREE.CanvasTexture;
}

let cachedHamletTextures: HamletTextureSet | null = null;

/**
 * Tiny cached 256x256 neutral architectural textures (~0.9 MB total VRAM) shared across
 * all 42 hamlet buildings and multiplied with each building's unique deterministic tint.
 */
function getHamletTextures(): HamletTextureSet {
  if (cachedHamletTextures) return cachedHamletTextures;

  const S = 256;
  const make = () => {
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    return [c, c.getContext('2d')!] as const;
  };
  const finalize = (c: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };

  // 1. Weathered Charentais limestone & lime-plaster wall texture (high-value neutral)
  const [wColC, wCol] = make();
  const [wBmpC, wBmp] = make();
  const wRand = mulberry32(163911);
  wCol.fillStyle = '#e5e3de';
  wCol.fillRect(0, 0, S, S);
  wBmp.fillStyle = 'rgb(128,128,128)';
  wBmp.fillRect(0, 0, S, S);

  // Subtle coursed limestone ashlar blocks & warm lime plaster patina
  const rows = 8;
  const rowH = S / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const cols = 4;
    const colW = S / cols;
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x0 = c * colW + offset;
      const lum = clampByte(226 + (wRand() - 0.5) * 26);
      const warm = clampByte((wRand() - 0.5) * 10);
      wCol.fillStyle = `rgb(${clampByte(lum + warm)},${lum},${clampByte(lum - warm)})`;
      wCol.fillRect(x0 + 1, y0 + 1, colW - 2, rowH - 2);
      const bv = clampByte(138 + (wRand() - 0.5) * 44);
      wBmp.fillStyle = `rgb(${bv},${bv},${bv})`;
      wBmp.fillRect(x0 + 1, y0 + 1, colW - 2, rowH - 2);
    }
    // Faint mortar bed line
    wCol.fillStyle = 'rgba(170,164,152,0.28)';
    wCol.fillRect(0, y0, S, 1.5);
    wBmp.fillStyle = 'rgb(72,72,72)';
    wBmp.fillRect(0, y0, S, 1.5);
  }
  // Soft plaster mottling & weathering blotches
  for (let i = 0; i < 60; i++) {
    const x = wRand() * S;
    const y = wRand() * S;
    const rad = 10 + wRand() * 28;
    const dark = wRand() > 0.45;
    const g = wCol.createRadialGradient(x, y, 1, x, y, rad);
    g.addColorStop(0, dark ? 'rgba(165,156,142,0.16)' : 'rgba(255,252,244,0.14)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    wCol.fillStyle = g;
    wCol.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  // 2. Aged Charente tuiles canal (barrel terracotta roof tiles) — neutral value to tint per roof
  const [tColC, tCol] = make();
  const [tBmpC, tBmp] = make();
  const tRand = mulberry32(163922);
  tCol.fillStyle = '#d4d0c8';
  tCol.fillRect(0, 0, S, S);
  tBmp.fillStyle = 'rgb(120,120,120)';
  tBmp.fillRect(0, 0, S, S);

  const tileCols = 16;
  const tileRows = 12;
  const tw = S / tileCols;
  const th = S / tileRows;
  for (let c = 0; c < tileCols; c++) {
    const x0 = c * tw;
    // Vertical barrel tile flute shading across each column
    const grad = tCol.createLinearGradient(x0, 0, x0 + tw, 0);
    grad.addColorStop(0.0, 'rgba(128,120,112,0.34)');
    grad.addColorStop(0.32, 'rgba(252,248,242,0.28)');
    grad.addColorStop(0.68, 'rgba(244,238,230,0.18)');
    grad.addColorStop(1.0, 'rgba(116,108,100,0.38)');
    tCol.fillStyle = grad;
    tCol.fillRect(x0, 0, tw, S);

    const bGrad = tBmp.createLinearGradient(x0, 0, x0 + tw, 0);
    bGrad.addColorStop(0.0, 'rgb(45,45,45)');
    bGrad.addColorStop(0.45, 'rgb(230,230,230)');
    bGrad.addColorStop(1.0, 'rgb(45,45,45)');
    tBmp.fillStyle = bGrad;
    tBmp.fillRect(x0, 0, tw, S);

    // Individual tile-to-tile patina (authentic mottled aged terracotta look!)
    for (let r = 0; r < tileRows; r++) {
      const y0 = r * th;
      const v = (tRand() - 0.5) * 48;
      const alpha = 0.24 + tRand() * 0.22;
      if (tRand() < 0.14) {
        // Subtle warm golden-moss / lichen aged tile
        tCol.fillStyle = `rgba(182,174,132,${(alpha * 0.7).toFixed(2)})`;
      } else if (v > 0) {
        tCol.fillStyle = `rgba(255,244,232,${(alpha * 0.65).toFixed(2)})`;
      } else {
        tCol.fillStyle = `rgba(120,96,82,${(alpha * 0.72).toFixed(2)})`;
      }
      tCol.fillRect(x0 + 1, y0 + 1, tw - 2, th - 2);
      // Horizontal tile overlap shadow line
      tCol.fillStyle = 'rgba(72,58,48,0.28)';
      tCol.fillRect(x0, y0, tw, 1.5);
      tBmp.fillStyle = 'rgba(35,35,35,0.65)';
      tBmp.fillRect(x0, y0, tw, 1.5);
    }
  }

  // 3. Corrugated agricultural fibercement / metal sheet roof texture
  const [rColC, rCol] = make();
  const rRand = mulberry32(163933);
  rCol.fillStyle = '#dcdad4';
  rCol.fillRect(0, 0, S, S);
  const ribs = 24;
  const rw = S / ribs;
  for (let i = 0; i < ribs; i++) {
    const x0 = i * rw;
    const g = rCol.createLinearGradient(x0, 0, x0 + rw, 0);
    g.addColorStop(0, 'rgba(130,130,126,0.28)');
    g.addColorStop(0.5, 'rgba(255,255,252,0.18)');
    g.addColorStop(1, 'rgba(120,120,116,0.3)');
    rCol.fillStyle = g;
    rCol.fillRect(x0, 0, rw, S);
  }
  for (let i = 0; i < 36; i++) {
    const x = rRand() * S;
    const y = rRand() * S;
    const rad = 8 + rRand() * 24;
    const g = rCol.createRadialGradient(x, y, 1, x, y, rad);
    g.addColorStop(0, 'rgba(145,148,125,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    rCol.fillStyle = g;
    rCol.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  cachedHamletTextures = {
    wallMap: finalize(wColC, true),
    wallBump: finalize(wBmpC, false),
    tileMap: finalize(tColC, true),
    tileBump: finalize(tBmpC, false),
    ribMap: finalize(rColC, true),
  };
  return cachedHamletTextures;
}

/**
 * Builds a tapered hipped roof directly from any arbitrary 2D building polygon
 * (works cleanly for L-shapes, courtyard wings, and irregular farm buildings).
 */
function buildPolygonHipRoof(
  pts: [number, number][],
  eaveY: number,
  ridgeY: number
): THREE.BufferGeometry {
  // Compute signed area to guarantee consistent outward winding
  let area = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a[0] * b[1] - b[0] * a[1];
    cx += a[0];
    cz += a[1];
  }
  const ordered = area < 0 ? [...pts].reverse() : pts;
  cx /= ordered.length;
  cz /= ordered.length;

  // Slightly overhang eaves outward (0.28m) and taper top ridge inward
  const n = ordered.length;
  const eaveRing: [number, number][] = ordered.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    return [x + (dx / len) * 0.28, z + (dz / len) * 0.28];
  });
  const ridgeRing: [number, number][] = ordered.map(([x, z]) => [
    cx + (x - cx) * 0.32,
    cz + (z - cz) * 0.32,
  ]);

  const positions: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  // Sloped roof faces
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const e0: [number, number, number] = [eaveRing[i][0], eaveY, eaveRing[i][1]];
    const e1: [number, number, number] = [eaveRing[j][0], eaveY, eaveRing[j][1]];
    const r0: [number, number, number] = [ridgeRing[i][0], ridgeY, ridgeRing[i][1]];
    const r1: [number, number, number] = [ridgeRing[j][0], ridgeY, ridgeRing[j][1]];
    pushTri(e0, e1, r1);
    pushTri(e0, r1, r0);
  }

  // Top cap triangles (fan to centroid at ridgeY + 0.08)
  const apex: [number, number, number] = [cx, ridgeY + 0.08, cz];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const r0: [number, number, number] = [ridgeRing[i][0], ridgeY, ridgeRing[i][1]];
    const r1: [number, number, number] = [ridgeRing[j][0], ridgeY, ridgeRing[j][1]];
    pushTri(r0, r1, apex);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return applyMeterPlanarUVs(geom, 3.6);
}

/**
 * Oriented box of a (near-)rectangular footprint, taken from the footprint itself so roofs always sit square on the
 * walls. The stored rotationDeg / widthM / depthM disagreed with some IGN footprints (roofs turned 90° or skewed,
 * Menno 16/12). Ridge runs along the longer side. rotationDeg follows rotateY: local +X -> (cos, -sin).
 */
function footprintRoofBox(pts: [number, number][]): { x: number; z: number; widthM: number; depthM: number; rotationDeg: number } {
  const ring = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? pts.slice(0, -1) : pts;
  let best = { len: -1, a: 0 };
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len > best.len) best = { len, a: Math.atan2(z1 - z0, x1 - x0) };
  }
  const ux = Math.cos(best.a);
  const uz = Math.sin(best.a);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, z] of ring) {
    const u = x * ux + z * uz;
    const v = -x * uz + z * ux;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  }
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  return {
    x: cu * ux - cv * uz,
    z: cu * uz + cv * ux,
    widthM: maxU - minU,
    depthM: maxV - minV,
    rotationDeg: (-best.a * 180) / Math.PI,
  };
}

/**
 * Builds a clean pitched gable roof prism aligned to a building's OBB.
 */
function buildGableRoof(widthM: number, depthM: number, riseM: number): THREE.BufferGeometry {
  const hw = (widthM + 0.5) / 2;
  const hd = (depthM + 0.5) / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hd, 0);
  shape.lineTo(hd, 0);
  shape.lineTo(0, riseM);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: hw * 2,
    bevelEnabled: false,
  });
  // ExtrudeGeometry extrudes along +Z; rotate so ridge runs along X (widthM)
  geom.translate(0, 0, -hw);
  geom.rotateY(Math.PI / 2);
  return applyMeterPlanarUVs(geom, 3.6);
}

function buildShedRoof(widthM: number, depthM: number, riseM: number): THREE.BufferGeometry {
  const hw = (widthM + 0.4) / 2;
  const hd = (depthM + 0.4) / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hd, 0);
  shape.lineTo(hd, 0);
  shape.lineTo(hd, riseM);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: hw * 2,
    bevelEnabled: false,
  });
  geom.translate(0, 0, -hw);
  geom.rotateY(Math.PI / 2);
  return applyMeterPlanarUVs(geom, 3.6);
}

interface BuildingMaterialStyle {
  wallColor: string;
  wallRoughness: number;
  roofColor: string;
  roofRoughness: number;
  roofMetalness: number;
  roofStyle: 'terracotta' | 'ribbed' | 'plain';
}

/**
 * Computes deterministic, authentic Charentais wall & roof tones per building ID so
 * the 42 surrounding village buildings show subtle honey-limestone, warm lime-enduit,
 * weathered timber, and aged tuiles canal variation instead of uniform copy-paste.
 */
function styleForBuilding(b: NeighborBuilding, idx: number): BuildingMaterialStyle {
  const rand = mulberry32(hashString(`${b.id}-${idx}`));
  const c = new THREE.Color();

  // Wall color & roughness
  let wallRoughness = 0.91 + rand() * 0.05;
  if (b.wallMaterial === 'wood') {
    // Weathered Charente oak/cedar/silvered barn timber
    const h = 0.068 + rand() * 0.032; // warm timber brown to weathered taupe
    const s = 0.14 + rand() * 0.14;
    const l = 0.44 + rand() * 0.13;
    c.setHSL(h, s, l);
    wallRoughness = 0.92 + rand() * 0.05;
  } else if (b.wallMaterial === 'limestone') {
    // Charentais pierre de taille — pale honey-cream to chalky warm ochre limestone
    const h = 0.095 + rand() * 0.028;
    const s = 0.19 + rand() * 0.13;
    const l = 0.77 + rand() * 0.09;
    c.setHSL(h, s, l);
  } else {
    // Traditional Charente lime render (enduit à la chaux): warm stone, sunlit sand, soft buff-cream
    const h = 0.085 + rand() * 0.038;
    const s = 0.13 + rand() * 0.16;
    const l = 0.74 + rand() * 0.12;
    c.setHSL(h, s, l);
  }
  const wallColor = `#${c.getHexString()}`;

  // Roof color, roughness & surface texture family
  let roofRoughness = 0.84 + rand() * 0.08;
  let roofMetalness = 0.0;
  let roofStyle: BuildingMaterialStyle['roofStyle'] = 'terracotta';

  if (b.roofMaterial === 'fibercement') {
    // Weathered rural fibro-ciment (warm mossy beige-grey)
    c.setHSL(0.092 + rand() * 0.036, 0.1 + rand() * 0.1, 0.62 + rand() * 0.1);
    roofRoughness = 0.88 + rand() * 0.06;
    roofStyle = 'ribbed';
  } else if (b.roofMaterial === 'metal') {
    // Weathered agricultural zinc / galvanized slate-grey metal
    c.setHSL(0.555 + rand() * 0.045, 0.04 + rand() * 0.06, 0.44 + rand() * 0.1);
    roofRoughness = 0.58 + rand() * 0.14;
    roofMetalness = 0.24;
    roofStyle = 'ribbed';
  } else if (b.roofMaterial === 'slate') {
    c.setHSL(0.59 + rand() * 0.03, 0.08 + rand() * 0.06, 0.34 + rand() * 0.07);
    roofRoughness = 0.8 + rand() * 0.07;
    roofStyle = 'plain';
  } else {
    // Aged Charentais tuiles canal terracotta: sun-faded rose-ochre, sienna, burnt clay, mossy russet
    const h = 0.038 + rand() * 0.034; // 13.7° .. 26° (terracotta red-orange to warm ochre-brown)
    const s = 0.31 + rand() * 0.15;
    const l = 0.42 + rand() * 0.12;
    c.setHSL(h, s, l);
    roofRoughness = 0.83 + rand() * 0.09;
    roofStyle = 'terracotta';
  }
  const roofColor = `#${c.getHexString()}`;

  return {
    wallColor,
    wallRoughness,
    roofColor,
    roofRoughness,
    roofMetalness,
    roofStyle,
  };
}

/**
 * Renders all IGN BD TOPO hamlet buildings within the 550m radius using exact
 * real polygon footprints, foundation skirts (so sloped hills never float),
 * deterministic Charentais limestone/render/timber warmth variation, and aged
 * terracotta / fiber-cement / shed roofs.
 */
export const HamletBuildings = memo(function HamletBuildings({
  neighbors,
  terrain,
  sampleTerrainY,
}: {
  neighbors: NeighborBuilding[];
  terrain: TerrainData;
  sampleTerrainY: SampleTerrainFn;
}) {
  const hamletTex = useMemo(() => getHamletTextures(), []);

  const built = useMemo(() => {
    const skirtDepth = 2.6;
    return neighbors.map((n, idx) => {
      const hasPoly = Array.isArray(n.footprint) && n.footprint.length >= 3;
      // Find lowest ground corner under the footprint so walls stay grounded on hillsides
      let baseY = sampleTerrainY(terrain, n.x, n.z);
      if (hasPoly) {
        let maxCornerY = -Infinity;
        for (const [px, pz] of n.footprint!) {
          const cy = sampleTerrainY(terrain, px, pz);
          if (cy > maxCornerY) maxCornerY = cy;
        }
        // Anchor eave height to average/high terrain, extend foundation skirt down below low corner
        baseY = (baseY + maxCornerY) / 2;
      }

      let wallGeom: THREE.BufferGeometry;
      let roofGeom: THREE.BufferGeometry;
      let useWorldSpace = false;

      if (hasPoly) {
        const shape = new THREE.Shape();
        const pts = n.footprint!;
        // Shape uses (x, -z) because rotateX(-Math.PI/2) maps local +Y -> world -Z
        shape.moveTo(pts[0][0], -pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
          shape.lineTo(pts[i][0], -pts[i][1]);
        }
        shape.closePath();

        wallGeom = new THREE.ExtrudeGeometry(shape, {
          depth: n.eaveHeightM + skirtDepth,
          bevelEnabled: false,
        });
        wallGeom.rotateX(-Math.PI / 2);
        wallGeom.translate(0, baseY - skirtDepth, 0);
        wallGeom = applyMeterPlanarUVs(wallGeom, 4.4);

        const rise = Math.max(0.5, n.ridgeHeightM - n.eaveHeightM);
        if (pts.length <= 5 && n.roofType === 'gable') {
          const box = footprintRoofBox(pts);
          roofGeom = buildGableRoof(box.widthM, box.depthM, rise);
          roofGeom.rotateY((box.rotationDeg * Math.PI) / 180);
          roofGeom.translate(box.x, baseY + n.eaveHeightM - 0.04, box.z);
        } else if (pts.length <= 5 && n.roofType === 'shed') {
          const box = footprintRoofBox(pts);
          roofGeom = buildShedRoof(box.widthM, box.depthM, rise);
          roofGeom.rotateY((box.rotationDeg * Math.PI) / 180);
          roofGeom.translate(box.x, baseY + n.eaveHeightM - 0.04, box.z);
        } else {
          roofGeom = buildPolygonHipRoof(pts, baseY + n.eaveHeightM - 0.04, baseY + n.ridgeHeightM);
        }
        useWorldSpace = true;
      } else {
        wallGeom = new THREE.BoxGeometry(n.widthM, n.eaveHeightM + skirtDepth, n.depthM);
        wallGeom.translate(0, (n.eaveHeightM - skirtDepth) / 2, 0);
        wallGeom = applyMeterPlanarUVs(wallGeom, 4.4);
        const rise = Math.max(0.8, n.ridgeHeightM - n.eaveHeightM);
        roofGeom = buildGableRoof(n.widthM, n.depthM, rise);
        roofGeom.translate(0, n.eaveHeightM - 0.04, 0);
      }

        const style = styleForBuilding(n, idx);

        // Bake local transform into geometry so every building can be merged into one world-space mesh
        if (!useWorldSpace) {
          const rotY = (n.rotationDeg * Math.PI) / 180;
          wallGeom.rotateY(rotY);
          wallGeom.translate(n.x, baseY, n.z);
          roofGeom.rotateY(rotY);
          roofGeom.translate(n.x, baseY, n.z);
        }

        const prep = (raw: THREE.BufferGeometry, hexColor: string): THREE.BufferGeometry => {
          const g = raw.index ? raw.toNonIndexed() : raw;
          if (g !== raw) raw.dispose();
          for (const k of Object.keys(g.attributes)) {
            if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
          }
          if (!g.getAttribute('normal')) g.computeVertexNormals();
          const pos = g.getAttribute('position');
          if (!g.getAttribute('uv')) {
            g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
          }
          const col = new THREE.Color(hexColor);
          const colors = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) {
            colors[i * 3] = col.r;
            colors[i * 3 + 1] = col.g;
            colors[i * 3 + 2] = col.b;
          }
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          return g;
        };

        return {
          wallGeom: prep(wallGeom, style.wallColor),
          roofGeom: prep(roofGeom, style.roofColor),
          isWood: n.wallMaterial === 'wood',
          roofStyle: style.roofStyle,
        };
      });
    }, [neighbors, terrain, sampleTerrainY]);

  const merged = useMemo(() => {
    const wallStone: THREE.BufferGeometry[] = [];
    const wallWood: THREE.BufferGeometry[] = [];
    const roofTerracotta: THREE.BufferGeometry[] = [];
    const roofRibbed: THREE.BufferGeometry[] = [];
    const roofSlate: THREE.BufferGeometry[] = [];

    for (const b of built) {
      if (b.isWood) wallWood.push(b.wallGeom);
      else wallStone.push(b.wallGeom);
      if (b.roofStyle === 'terracotta') roofTerracotta.push(b.roofGeom);
      else if (b.roofStyle === 'ribbed') roofRibbed.push(b.roofGeom);
      else roofSlate.push(b.roofGeom);
    }

    const combine = (list: THREE.BufferGeometry[]) => {
      if (list.length === 0) return null;
      const g = list.length === 1 ? list[0].clone() : mergeGeometries(list, false);
      if (g) g.computeBoundingSphere();
      return g;
    };

    return {
      wallStone: combine(wallStone),
      wallWood: combine(wallWood),
      roofTerracotta: combine(roofTerracotta),
      roofRibbed: combine(roofRibbed),
      roofSlate: combine(roofSlate),
    };
  }, [built]);

  useEffect(() => {
    return () => {
      for (const b of built) {
        b.wallGeom.dispose();
        b.roofGeom.dispose();
      }
    };
  }, [built]);

  useEffect(() => {
    return () => {
      merged.wallStone?.dispose();
      merged.wallWood?.dispose();
      merged.roofTerracotta?.dispose();
      merged.roofRibbed?.dispose();
      merged.roofSlate?.dispose();
    };
  }, [merged]);

  return (
    <group>
      {merged.wallStone && (
        <mesh geometry={merged.wallStone} castShadow receiveShadow>
          <meshStandardMaterial
            color="#ffffff"
            vertexColors
            map={hamletTex.wallMap}
            bumpMap={hamletTex.wallBump}
            bumpScale={0.025}
            roughness={0.92}
          />
        </mesh>
      )}
      {merged.wallWood && (
        <mesh geometry={merged.wallWood} castShadow receiveShadow>
          <meshStandardMaterial color="#ffffff" vertexColors roughness={0.88} />
        </mesh>
      )}
      {merged.roofTerracotta && (
        <mesh geometry={merged.roofTerracotta} castShadow receiveShadow>
          <meshStandardMaterial
            color="#ffffff"
            vertexColors
            map={hamletTex.tileMap}
            bumpMap={hamletTex.tileBump}
            bumpScale={0.032}
            roughness={0.88}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      {merged.roofRibbed && (
        <mesh geometry={merged.roofRibbed} castShadow receiveShadow>
          <meshStandardMaterial
            color="#ffffff"
            vertexColors
            map={hamletTex.ribMap}
            roughness={0.65}
            metalness={0.22}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      {merged.roofSlate && (
        <mesh geometry={merged.roofSlate} castShadow receiveShadow>
          <meshStandardMaterial
            color="#ffffff"
            vertexColors
            roughness={0.82}
            metalness={0.08}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
});

interface TreeInstance {
  x: number;
  y: number;
  z: number;
  heightM: number;
  radiusM: number;
  kind: 'deciduous' | 'evergreen' | 'hedge';
  colorVariant: number;
  rotY: number;
}

/**
 * Renders the full 550m-radius vegetation (calibrated drone specimen trees +
 * IGN BD TOPO deciduous/conifer woodlands + bocage hedgerows) using just 4
 * GPU-instanced meshes for locked 60fps performance and accurate seasonal shadows.
 */
export const HamletVegetation = memo(function HamletVegetation({
  trees,
  woodlands,
  hedgerows,
  roads,
  neighbors,
  houses,
  parcels,
  terrain,
  isWinter,
  sampleTerrainY,
}: {
  trees: TreeItem[];
  woodlands: WoodlandZone[];
  hedgerows: HedgerowItem[];
  roads: RoadSegment[];
  neighbors: NeighborBuilding[];
  houses: HouseMeta[];
  parcels: Parcel[];
  terrain: TerrainData;
  isWinter: boolean;
  sampleTerrainY: SampleTerrainFn;
}) {
  const siteTex = useMemo(() => getSiteTextureLibrary(), []);

  const instances = useMemo(() => {
    const rand = mulberry32(163902026);
    const out: TreeInstance[] = [];

    // 1. Calibrated specimen trees (from drone photos & winter shadow paths)
    for (const t of trees) {
      out.push({
        x: t.x,
        y: sampleTerrainY(terrain, t.x, t.z),
        z: t.z,
        heightM: t.heightM,
        radiusM: t.radiusM,
        kind: t.type === 'shrub' ? 'hedge' : t.type,
        colorVariant: rand(),
        rotY: rand() * Math.PI * 2,
      });
    }

    // 2. Scatter trees deterministically inside IGN BD TOPO woodland polygons
    for (const w of woodlands) {
      if (w.points.length < 3) continue;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [px, pz] of w.points) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      // Clamp to terrain bounds
      minX = Math.max(terrain.minX + 6, minX);
      maxX = Math.min(terrain.maxX - 6, maxX);
      minZ = Math.max(terrain.minZ + 6, minZ);
      maxZ = Math.min(terrain.maxZ - 6, maxZ);

      const spacing = w.canopyType === 'shrub' ? 11 : w.density < 0.7 ? 16 : 13.5;
      for (let gx = minX + spacing * 0.5; gx < maxX; gx += spacing) {
        for (let gz = minZ + spacing * 0.5; gz < maxZ; gz += spacing) {
          const x = gx + (rand() - 0.5) * spacing * 0.72;
          const z = gz + (rand() - 0.5) * spacing * 0.72;
          if (!pointInPolygon(x, z, w.points)) continue;
          // Don't plant woodland trees inside our own parcels, roads, or buildings
          if (parcels.some((p) => pointInPolygon(x, z, p.points))) continue;
          if (isNearAnyRoad(x, z, roads)) continue;
          if (isNearAnyBuilding(x, z, neighbors, houses)) continue;
          // Far woods: keep 1 in s² trees and widen their crowns by s, so the canopy still closes.
          const s = farThinning(x, z);
          if (s > 1 && rand() > 1 / (s * s)) continue;

          const heightM = w.minHeightM + rand() * (w.maxHeightM - w.minHeightM);
          const isEvergreen =
            w.canopyType === 'evergreen' || (w.canopyType === 'mixed' && rand() < 0.45);
          const radiusM = isEvergreen
            ? heightM * (0.24 + rand() * 0.08)
            : w.canopyType === 'shrub'
              ? 2.2 + rand() * 1.4
              : heightM * (0.34 + rand() * 0.12);

          out.push({
            x,
            y: sampleTerrainY(terrain, x, z),
            z,
            heightM,
            radiusM: radiusM * Math.min(s, 1.8),
            kind: w.canopyType === 'shrub' ? 'hedge' : isEvergreen ? 'evergreen' : 'deciduous',
            colorVariant: rand(),
            rotY: rand() * Math.PI * 2,
          });
        }
      }
    }

    // 3. Sample bocage hedgerow crowns along IGN BD TOPO hedgerow polylines
    for (const h of hedgerows) {
      if (h.points.length < 2) continue;
      const stepM = Math.max(4.5, h.widthM * 1.5);
      const segCount = h.closed ? h.points.length : h.points.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = h.points[i];
        const b = h.points[(i + 1) % h.points.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // Far hedgerows: fewer, wider crowns.
        const s = farThinning((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        const steps = Math.max(1, Math.floor(len / (stepM * s)));
        for (let s = 0; s < steps; s++) {
          const t = (s + 0.5) / steps;
          const x = a[0] + (b[0] - a[0]) * t + (rand() - 0.5) * 1.0;
          const z = a[1] + (b[1] - a[1]) * t + (rand() - 0.5) * 1.0;
          if (x < terrain.minX + 5 || x > terrain.maxX - 5 || z < terrain.minZ + 5 || z > terrain.maxZ - 5) {
            continue;
          }
          if (isNearAnyRoad(x, z, roads)) continue;
          if (isNearAnyBuilding(x, z, neighbors, houses)) continue;

          // Occasional taller oak emerging from the hedgerow (classic Charente bocage)
          const isEmergentTree = rand() < 0.2;
          out.push({
            x,
            y: sampleTerrainY(terrain, x, z),
            z,
            heightM: isEmergentTree ? 9.5 + rand() * 3.5 : h.heightM * (0.8 + rand() * 0.4),
            radiusM: (isEmergentTree ? 3.8 + rand() * 1.6 : h.widthM * (0.65 + rand() * 0.35)) * Math.sqrt(s),
            kind: isEmergentTree ? 'deciduous' : h.evergreen ? 'evergreen' : 'hedge',
            colorVariant: rand(),
            rotY: rand() * Math.PI * 2,
          });
        }
      }
    }

    return out;
  }, [trees, woodlands, hedgerows, roads, neighbors, houses, parcels, terrain, sampleTerrainY]);

  const { deciduous, evergreen, hedges } = useMemo(() => {
    const dec: TreeInstance[] = [];
    const evg: TreeInstance[] = [];
    const hdg: TreeInstance[] = [];
    for (const item of instances) {
      if (item.kind === 'deciduous') dec.push(item);
      else if (item.kind === 'evergreen') evg.push(item);
      else hdg.push(item);
    }
    return { deciduous: dec, evergreen: evg, hedges: hdg };
  }, [instances]);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const decRef = useRef<THREE.InstancedMesh>(null);
  const evgRef = useRef<THREE.InstancedMesh>(null);
  const hdgRef = useRef<THREE.InstancedMesh>(null);

  // Trunks only where you can see them: beyond 300 m the fog hides them and crowns read alone.
  const trunked = useMemo(
    () => [...deciduous, ...evergreen].filter((t) => farThinning(t.x, t.z) < 1.6),
    [deciduous, evergreen]
  );
  const trunkCount = trunked.length;

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // 1. Trunks (for all deciduous + evergreen trees)
    if (trunkRef.current && trunkCount > 0) {
      let idx = 0;
      for (const list of [trunked]) {
        for (const t of list) {
          const trunkH = t.heightM * (t.kind === 'evergreen' ? 0.25 : 0.38);
          const trunkR = Math.max(0.18, Math.min(0.45, t.heightM * 0.026));
          dummy.position.set(t.x, t.y + trunkH / 2, t.z);
          dummy.rotation.set(0, t.rotY, 0);
          dummy.scale.set(trunkR, trunkH, trunkR);
          dummy.updateMatrix();
          trunkRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      trunkRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2. Deciduous crowns (lush summer canopy vs bare winter branch silhouettes)
    if (decRef.current && deciduous.length > 0) {
      deciduous.forEach((t, i) => {
        const trunkH = t.heightM * 0.36;
        const crownR = t.radiusM * (isWinter ? 0.56 : 1.0);
        const crownH = Math.max(crownR * 0.85, (t.heightM - trunkH) * (isWinter ? 0.64 : 0.95));
        dummy.position.set(t.x, t.y + trunkH + crownH * 0.52, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(crownR, crownH * 0.62, crownR);
        dummy.updateMatrix();
        decRef.current!.setMatrixAt(i, dummy.matrix);

        if (isWinter) {
          color.setHSL(0.08 + t.colorVariant * 0.04, 0.18, 0.42 + t.colorVariant * 0.1);
        } else {
          // Slightly lifted lightness so multiplying with foliageLeaf.map yields rich sunlit Charente greens
          color.setHSL(0.25 + t.colorVariant * 0.065, 0.36 + t.colorVariant * 0.09, 0.34 + t.colorVariant * 0.12);
        }
        decRef.current!.setColorAt(i, color);
      });
      decRef.current.instanceMatrix.needsUpdate = true;
      if (decRef.current.instanceColor) decRef.current.instanceColor.needsUpdate = true;
    }

    // 3. Evergreen conifer crowns (year-round dense conical silhouettes & full winter shadows)
    if (evgRef.current && evergreen.length > 0) {
      evergreen.forEach((t, i) => {
        const trunkH = t.heightM * 0.2;
        const coneH = t.heightM * 0.82;
        dummy.position.set(t.x, t.y + trunkH + coneH / 2, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(t.radiusM, coneH, t.radiusM);
        dummy.updateMatrix();
        evgRef.current!.setMatrixAt(i, dummy.matrix);

        color.setHSL(0.36 + t.colorVariant * 0.05, 0.34, 0.25 + t.colorVariant * 0.08);
        evgRef.current!.setColorAt(i, color);
      });
      evgRef.current.instanceMatrix.needsUpdate = true;
      if (evgRef.current.instanceColor) evgRef.current.instanceColor.needsUpdate = true;
    }

    // 4. Bocage hedgerow clusters
    if (hdgRef.current && hedges.length > 0) {
      hedges.forEach((t, i) => {
        const hScale = t.heightM * (isWinter ? 0.72 : 1.0);
        const rScale = t.radiusM * (isWinter ? 0.82 : 1.05);
        dummy.position.set(t.x, t.y + hScale * 0.42, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(rScale, hScale * 0.52, rScale);
        dummy.updateMatrix();
        hdgRef.current!.setMatrixAt(i, dummy.matrix);

        if (isWinter) {
          color.setHSL(0.095 + t.colorVariant * 0.045, 0.24, 0.38 + t.colorVariant * 0.09);
        } else {
          color.setHSL(0.27 + t.colorVariant * 0.055, 0.34, 0.31 + t.colorVariant * 0.1);
        }
        hdgRef.current!.setColorAt(i, color);
      });
      hdgRef.current.instanceMatrix.needsUpdate = true;
      if (hdgRef.current.instanceColor) hdgRef.current.instanceColor.needsUpdate = true;
    }
  }, [deciduous, evergreen, hedges, trunked, trunkCount, isWinter]);

  return (
    <group>
      {trunkCount > 0 && (
        <instancedMesh
          ref={trunkRef}
          args={[undefined, undefined, trunkCount]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[0.7, 1.0, 1.0, 5]} />
          <meshStandardMaterial color="#5c4632" roughness={0.95} />
        </instancedMesh>
      )}

      {deciduous.length > 0 && (
        <instancedMesh
          ref={decRef}
          args={[undefined, undefined, deciduous.length]}
          receiveShadow={!isWinter}
          frustumCulled={false}
        >
          <dodecahedronGeometry args={[1.0, 0]} />
          <meshStandardMaterial
            color="#ffffff"
            map={siteTex.foliageLeaf.map}
            roughness={0.92}
            transparent={isWinter}
            opacity={isWinter ? 0.22 : 0.98}
            depthWrite={!isWinter}
          />
        </instancedMesh>
      )}

      {evergreen.length > 0 && (
        <instancedMesh
          ref={evgRef}
          args={[undefined, undefined, evergreen.length]}
          receiveShadow
          frustumCulled={false}
        >
          <coneGeometry args={[1.0, 1.0, 6]} />
          <meshStandardMaterial
            color="#ffffff"
            map={siteTex.hedgeFoliage.map}
            roughness={0.9}
          />
        </instancedMesh>
      )}

      {hedges.length > 0 && (
        <instancedMesh
          ref={hdgRef}
          args={[undefined, undefined, hedges.length]}
          receiveShadow
          frustumCulled={false}
        >
          <dodecahedronGeometry args={[1.0, 0]} />
          <meshStandardMaterial
            color="#ffffff"
            map={siteTex.hedgeFoliage.map}
            roughness={0.93}
            transparent={isWinter}
            opacity={isWinter ? 0.52 : 0.98}
          />
        </instancedMesh>
      )}
    </group>
  );
});

/**
 * Renders IGN BD TOPO farm ponds as subtle reflective water planes conforming to terrain.
 */
export function HamletWater({
  water,
  terrain,
  sampleTerrainY,
}: {
  water: WaterBody[];
  terrain: TerrainData;
  sampleTerrainY: SampleTerrainFn;
}) {
  const meshes = useMemo(() => {
    return water
      .filter((w) => w.points.length >= 3)
      .map((w) => {
        const shape = new THREE.Shape();
        shape.moveTo(w.points[0][0], -w.points[0][1]);
        for (let i = 1; i < w.points.length; i++) {
          shape.lineTo(w.points[i][0], -w.points[i][1]);
        }
        shape.closePath();
        const geom = new THREE.ShapeGeometry(shape);
        geom.rotateX(-Math.PI / 2);

        let sumY = 0;
        for (const [px, pz] of w.points) sumY += sampleTerrainY(terrain, px, pz);
        const avgY = sumY / w.points.length + 0.08;
        geom.translate(0, avgY, 0);
        return { id: w.id, geom };
      });
  }, [water, terrain, sampleTerrainY]);

  useEffect(() => {
    return () => {
      for (const m of meshes) m.geom.dispose();
    };
  }, [meshes]);

  if (meshes.length === 0) return null;

  return (
    <group>
      {meshes.map((m) => (
        <mesh key={m.id} geometry={m.geom} receiveShadow>
          <meshStandardMaterial
            color="#4d7370"
            roughness={0.22}
            metalness={0.18}
            transparent
            opacity={0.88}
          />
        </mesh>
      ))}
    </group>
  );
}
