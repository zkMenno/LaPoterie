import { useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { MergeStatic } from './MergeStatic';
import type { CameraMode, HouseMeta, SitePayload, TerrainData, TreeItem } from '../types';
import { createOrganicPuffGeometry, seededRandom } from '../lib/organicPuff';
import { GardenPlan3D } from './GardenPlan3D';
import { RadioMasts3D } from './RadioMast3D';
import { getSiteTextureLibrary } from '../lib/foliageTextures';
import { EMBANKMENT_MIN_FACE_M, sampleEmbankmentWall, sampleTerrainHeight } from '../../server/lib/terrainHeight';
import { buildHousePads, sampleGradedTerrainY } from '../lib/groundGrading';

export interface DrivewayApronSpec {
  kind: 'rect';
  x: number;
  z: number;
  widthM: number;
  depthM: number;
  rotationDeg: number;
  cornerRadiusM?: number;
}

export interface DrivewayTurnaroundSpec {
  x: number;
  z: number;
  radiusM: number;
  innerRadiusM?: number;
}

export interface DrivewaySpec {
  id: string;
  label: string;
  houseId: number;
  material: 'gravel' | 'calcaire';
  widthM: number;
  points: [number, number][];
  turnaround?: DrivewayTurnaroundSpec;
  apron?: DrivewayApronSpec;
  /**
   * Exact gravel outline from a plan (world XZ, any winding). When set it replaces the ribbon, turnaround disc and apron;
   * the turnaround's inner radius still draws the grass island (cut out of the area).
   */
  area?: [number, number][];
}

export interface MobileHomeSpec {
  id: string;
  label: string;
  x: number;
  z: number;
  rotationDeg: number;
  lengthM: number;
  widthM: number;
  heightM: number;
  padWidthM?: number;
  padDepthM?: number;
}

export interface HedgeSpec {
  id: string;
  label: string;
  heightM: number;
  widthM: number;
  evergreen?: boolean;
  points: [number, number][];
}

export interface WoodShedSpec {
  id: string;
  label: string;
  x: number;
  z: number;
  rotationDeg: number;
  slabWidthM: number;
  slabDepthM: number;
  shedWidthM: number;
  shedDepthM: number;
  eaveHeightM: number;
  ridgeHeightM: number;
  backOffsetM: number;
}

export type ExtendedSiteContext = SitePayload['siteContext'] & {
  driveways?: DrivewaySpec[];
  mobileHome?: MobileHomeSpec;
  shedH11?: WoodShedSpec;
  hedges?: HedgeSpec[];
  raisedBeds?: { beds?: RaisedBedSpec[] };
  stumps?: { heightM?: number; radiusM?: number; items?: { id: string; x: number; z: number }[] };
};

// Lift above DroneOverlayMesh (+0.04m) so calcaire driveways & roundabout never hide under the drone photo
const SURFACE_LIFT_M = 0.095;
const VERGE_OUTER_LIFT_M = 0.055;
const VERGE_WIDTH_M = 0.58;
const UV_TILE_M = 3.2;



/** Tests whether a world XZ point lies inside a rounded-rectangle apron (with optional padding). */
function isPointInApron(wx: number, wz: number, apron: DrivewayApronSpec, pad = 0.0): boolean {
  const rad = (apron.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = wx - apron.x;
  const dz = wz - apron.z;
  // Inverse of toWorld: lx = dx * cos - dz * sin, lz = dx * sin + dz * cos
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= apron.widthM / 2 + pad && Math.abs(lz) <= apron.depthM / 2 + pad;
}

/** Tests whether a world XZ point lies inside a turnaround circle. */
function isPointInTurnaround(wx: number, wz: number, tr: DrivewayTurnaroundSpec, pad = 0.0): boolean {
  return Math.hypot(wx - tr.x, wz - tr.z) <= tr.radiusM + pad;
}

/** Tests whether a world XZ point lies inside a driveway ribbon corridor. */
function isPointOnCurveCorridor(
  wx: number,
  wz: number,
  samples: THREE.Vector3[],
  halfW: number
): boolean {
  const rSq = halfW * halfW;
  for (let i = 0; i < samples.length; i++) {
    const dx = wx - samples[i].x;
    const dz = wz - samples[i].z;
    if (dx * dx + dz * dz <= rSq) return true;
  }
  return false;
}

/**
 * Builds a terrain-draped driveway ribbon along a smooth Catmull-Rom curve:
 * - Opaque core with 7 cross-section stations (subtle center crown + realistic compacted
 *   tire tracks + edge scatter shading)
 * - Soft alpha-feathered gravel-to-grass verge skirt clipped cleanly where ribbon joins
 *   an apron or turnaround so there are zero interior seam artifacts.
 */
function buildDrapedRibbonWithVerge(
  spec: DrivewaySpec,
  terrain: TerrainData
): { core: THREE.BufferGeometry; verge: THREE.BufferGeometry; curveSamples: THREE.Vector3[] } {
  if (spec.points.length < 2) {
    return { core: new THREE.BufferGeometry(), verge: new THREE.BufferGeometry(), curveSamples: [] };
  }
  const ctrl = spec.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal', 0.5);
  const totalLen = curve.getLength();
  const steps = Math.max(20, Math.ceil(totalLen / 0.8));

  const halfW = spec.widthM / 2;
  // 7 cross-section stations: edge-L, outer-track-L, tire-track-L, crown, tire-track-R, outer-track-R, edge-R
  const crossFracs = [-1.0, -0.78, -0.46, 0.0, 0.46, 0.78, 1.0];
  const crossLifts = [
    SURFACE_LIFT_M,
    SURFACE_LIFT_M + 0.011,
    SURFACE_LIFT_M + 0.008, // subtle compacted wheel trough
    SURFACE_LIFT_M + 0.024, // gentle drainage crown
    SURFACE_LIFT_M + 0.008,
    SURFACE_LIFT_M + 0.011,
    SURFACE_LIFT_M,
  ];
  // Subtle compacted tire-track toning vs pale undisturbed center aggregate crown
  const isCalcaire = spec.material === 'calcaire';
  const trackShade: [number, number, number] = isCalcaire ? [0.94, 0.93, 0.90] : [0.91, 0.90, 0.87];
  const edgeShade: [number, number, number] = isCalcaire ? [0.96, 0.95, 0.92] : [0.94, 0.93, 0.89];
  const crossShades: [number, number, number][] = [
    edgeShade,
    [0.98, 0.98, 0.96],
    trackShade,
    [1.0, 1.0, 0.99],
    trackShade,
    [0.98, 0.98, 0.96],
    edgeShade,
  ];

  const cols = crossFracs.length;
  const rows = steps + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const colors = new Float32Array(rows * cols * 3);

  const curveSamples: THREE.Vector3[] = [];
  const leftInner: [number, number, number][] = [];
  const leftOuter: [number, number, number][] = [];
  const rightInner: [number, number, number][] = [];
  const rightOuter: [number, number, number][] = [];
  const arcLengths: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = curve.getPointAt(t);
    curveSamples.push(pt);
    arcLengths.push(t * totalLen);
    const tan = curve.getTangentAt(t);
    const len = Math.hypot(tan.x, tan.z) || 1;
    const nx = -tan.z / len;
    const nz = tan.x / len;

    for (let j = 0; j < cols; j++) {
      const off = crossFracs[j] * halfW;
      const wx = pt.x + nx * off;
      const wz = pt.z + nz * off;
      const wy = sampleTerrainHeight(terrain, wx, wz) + crossLifts[j];

      const idx = i * cols + j;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = wy;
      positions[idx * 3 + 2] = wz;

      uvs[idx * 2] = wx / UV_TILE_M;
      uvs[idx * 2 + 1] = wz / UV_TILE_M;

      const shade = crossShades[j];
      colors[idx * 3] = shade[0];
      colors[idx * 3 + 1] = shade[1];
      colors[idx * 3 + 2] = shade[2];
    }

    // Feathered verge edge pairs (left and right sides)
    const lx0 = pt.x - nx * (halfW - 0.03);
    const lz0 = pt.z - nz * (halfW - 0.03);
    const lx1 = pt.x - nx * (halfW + VERGE_WIDTH_M);
    const lz1 = pt.z - nz * (halfW + VERGE_WIDTH_M);
    leftInner.push([lx0, sampleTerrainHeight(terrain, lx0, lz0) + SURFACE_LIFT_M + 0.002, lz0]);
    leftOuter.push([lx1, sampleTerrainHeight(terrain, lx1, lz1) + VERGE_OUTER_LIFT_M, lz1]);

    const rx0 = pt.x + nx * (halfW - 0.03);
    const rz0 = pt.z + nz * (halfW - 0.03);
    const rx1 = pt.x + nx * (halfW + VERGE_WIDTH_M);
    const rz1 = pt.z + nz * (halfW + VERGE_WIDTH_M);
    rightInner.push([rx0, sampleTerrainHeight(terrain, rx0, rz0) + SURFACE_LIFT_M + 0.002, rz0]);
    rightOuter.push([rx1, sampleTerrainHeight(terrain, rx1, rz1) + VERGE_OUTER_LIFT_M, rz1]);
  }

  const indices: number[] = [];
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const core = new THREE.BufferGeometry();
  core.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  core.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  core.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  core.setIndex(indices);
  core.computeVertexNormals();

  // Build feathered verge geometry (skip quads inside connected turnaround/apron)
  const vPos: number[] = [];
  const vUvs: number[] = [];
  const vCols: number[] = [];
  const vIdx: number[] = [];

  const insidePad = (wx: number, wz: number) =>
    (spec.turnaround && isPointInTurnaround(wx, wz, spec.turnaround, -0.05)) ||
    (spec.apron && isPointInApron(wx, wz, spec.apron, -0.05));

  const appendVergeStrip = (
    inner: [number, number, number][],
    outer: [number, number, number][],
    flipWinding: boolean
  ) => {
    for (let i = 0; i < steps; i++) {
      const i0 = inner[i];
      const o0 = outer[i];
      const i1 = inner[i + 1];
      const o1 = outer[i + 1];
      const mx = (i0[0] + o0[0] + i1[0] + o1[0]) * 0.25;
      const mz = (i0[2] + o0[2] + i1[2] + o1[2]) * 0.25;
      if (insidePad(mx, mz)) continue;

      const base = vPos.length / 3;
      const v0 = arcLengths[i] / UV_TILE_M;
      const v1 = arcLengths[i + 1] / UV_TILE_M;
      vPos.push(i0[0], i0[1], i0[2], o0[0], o0[1], o0[2], i1[0], i1[1], i1[2], o1[0], o1[1], o1[2]);
      // u = 0 at solid gravel inner edge, u = 1 at feathered grass outer edge
      vUvs.push(0, v0, 1, v0, 0, v1, 1, v1);
      // Warm gravel inner tint -> subtle mossy-earth outer tint
      vCols.push(
        edgeShade[0], edgeShade[1], edgeShade[2],
        0.78, 0.79, 0.68,
        edgeShade[0], edgeShade[1], edgeShade[2],
        0.78, 0.79, 0.68
      );
      if (flipWinding) {
        vIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      } else {
        vIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    }
  };

  appendVergeStrip(leftInner, leftOuter, false);
  appendVergeStrip(rightInner, rightOuter, true);

  const verge = new THREE.BufferGeometry();
  verge.setAttribute('position', new THREE.Float32BufferAttribute(vPos, 3));
  verge.setAttribute('uv', new THREE.Float32BufferAttribute(vUvs, 2));
  verge.setAttribute('color', new THREE.Float32BufferAttribute(vCols, 3));
  verge.setIndex(vIdx);
  verge.computeVertexNormals();

  return { core, verge, curveSamples };
}

/**
 * Builds a terrain-draped circular turnaround court with concentric rings
 * and an optional soft alpha-feathered gravel verge.
 */
function buildDrapedDiscWithVerge(
  cx: number,
  cz: number,
  radiusM: number,
  terrain: TerrainData,
  excludeVerge?: (wx: number, wz: number) => boolean
): { core: THREE.BufferGeometry; verge: THREE.BufferGeometry } {
  const segs = 44;
  const ringRadii = [0, radiusM * 0.36, radiusM * 0.72, radiusM];
  const ringLifts = [
    SURFACE_LIFT_M + 0.025,
    SURFACE_LIFT_M + 0.02,
    SURFACE_LIFT_M + 0.01,
    SURFACE_LIFT_M,
  ];
  const ringShades: [number, number, number][] = [
    [1.0, 1.0, 0.99],
    [0.98, 0.97, 0.95],
    [0.95, 0.94, 0.91],
    [0.96, 0.95, 0.92],
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cy = sampleTerrainHeight(terrain, cx, cz) + ringLifts[0];
  positions.push(cx, cy, cz);
  uvs.push(cx / UV_TILE_M, cz / UV_TILE_M);
  colors.push(ringShades[0][0], ringShades[0][1], ringShades[0][2]);

  for (let r = 1; r < ringRadii.length; r++) {
    const rad = ringRadii[r];
    const lift = ringLifts[r];
    const shade = ringShades[r];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const wx = cx + Math.cos(a) * rad;
      const wz = cz + Math.sin(a) * rad;
      const wy = sampleTerrainHeight(terrain, wx, wz) + lift;
      positions.push(wx, wy, wz);
      uvs.push(wx / UV_TILE_M, wz / UV_TILE_M);
      colors.push(shade[0], shade[1], shade[2]);
    }
  }

  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(0, 1 + next, 1 + s);
  }

  for (let r = 1; r < ringRadii.length - 1; r++) {
    const base0 = 1 + (r - 1) * segs;
    const base1 = 1 + r * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      const a = base0 + s;
      const b = base0 + next;
      const c = base1 + s;
      const d = base1 + next;
      indices.push(a, b, d, a, d, c);
    }
  }

  const core = new THREE.BufferGeometry();
  core.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  core.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  core.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  core.setIndex(indices);
  core.computeVertexNormals();

  // Feathered outer verge ring
  const vPos: number[] = [];
  const vUvs: number[] = [];
  const vCols: number[] = [];
  const vIdx: number[] = [];
  const perimStep = (Math.PI * 2 * radiusM) / segs;

  for (let s = 0; s < segs; s++) {
    const a0 = (s / segs) * Math.PI * 2;
    const a1 = ((s + 1) / segs) * Math.PI * 2;
    const ix0 = cx + Math.cos(a0) * (radiusM - 0.03);
    const iz0 = cz + Math.sin(a0) * (radiusM - 0.03);
    const ox0 = cx + Math.cos(a0) * (radiusM + VERGE_WIDTH_M);
    const oz0 = cz + Math.sin(a0) * (radiusM + VERGE_WIDTH_M);
    const ix1 = cx + Math.cos(a1) * (radiusM - 0.03);
    const iz1 = cz + Math.sin(a1) * (radiusM - 0.03);
    const ox1 = cx + Math.cos(a1) * (radiusM + VERGE_WIDTH_M);
    const oz1 = cz + Math.sin(a1) * (radiusM + VERGE_WIDTH_M);

    const mx = (ix0 + ox0 + ix1 + ox1) * 0.25;
    const mz = (iz0 + oz0 + iz1 + oz1) * 0.25;
    if (excludeVerge?.(mx, mz)) continue;

    const base = vPos.length / 3;
    vPos.push(
      ix0, sampleTerrainHeight(terrain, ix0, iz0) + SURFACE_LIFT_M + 0.002, iz0,
      ox0, sampleTerrainHeight(terrain, ox0, oz0) + VERGE_OUTER_LIFT_M, oz0,
      ix1, sampleTerrainHeight(terrain, ix1, iz1) + SURFACE_LIFT_M + 0.002, iz1,
      ox1, sampleTerrainHeight(terrain, ox1, oz1) + VERGE_OUTER_LIFT_M, oz1
    );
    const tv0 = (s * perimStep) / UV_TILE_M;
    const tv1 = ((s + 1) * perimStep) / UV_TILE_M;
    vUvs.push(0, tv0, 1, tv0, 0, tv1, 1, tv1);
    vCols.push(0.95, 0.94, 0.91, 0.78, 0.79, 0.68, 0.95, 0.94, 0.91, 0.78, 0.79, 0.68);
    vIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const verge = new THREE.BufferGeometry();
  verge.setAttribute('position', new THREE.Float32BufferAttribute(vPos, 3));
  verge.setAttribute('uv', new THREE.Float32BufferAttribute(vUvs, 2));
  verge.setAttribute('color', new THREE.Float32BufferAttribute(vCols, 3));
  verge.setIndex(vIdx);
  verge.computeVertexNormals();

  return { core, verge };
}

/** Samples the perimeter of a rounded rectangle centered at (0,0). */
function sampleRoundedRectPerimeter(w: number, d: number, r: number): [number, number][] {
  const pts: [number, number][] = [];
  const cornerSegs = 6;
  const edgeSegs = 5;
  const corners: { cx: number; cz: number; a0: number; a1: number }[] = [
    { cx: w - r, cz: d - r, a0: 0, a1: Math.PI / 2 },
    { cx: -(w - r), cz: d - r, a0: Math.PI / 2, a1: Math.PI },
    { cx: -(w - r), cz: -(d - r), a0: Math.PI, a1: (Math.PI * 3) / 2 },
    { cx: w - r, cz: -(d - r), a0: (Math.PI * 3) / 2, a1: Math.PI * 2 },
  ];
  for (let c = 0; c < 4; c++) {
    const cur = corners[c];
    for (let i = 0; i <= cornerSegs; i++) {
      const a = cur.a0 + (i / cornerSegs) * (cur.a1 - cur.a0);
      pts.push([cur.cx + Math.cos(a) * r, cur.cz + Math.sin(a) * r]);
    }
    const next = corners[(c + 1) % 4];
    const pStart = pts[pts.length - 1];
    const pEnd: [number, number] = [
      next.cx + Math.cos(next.a0) * r,
      next.cz + Math.sin(next.a0) * r,
    ];
    for (let e = 1; e < edgeSegs; e++) {
      const t = e / edgeSegs;
      pts.push([pStart[0] + (pEnd[0] - pStart[0]) * t, pStart[1] + (pEnd[1] - pStart[1]) * t]);
    }
  }
  return pts;
}

/**
 * Builds a terrain-draped rounded-rectangle parking apron or gravel pad
 * plus a soft alpha-feathered gravel-to-grass verge skirt.
 */
function buildDrapedRoundedPadWithVerge(
  cx: number,
  cz: number,
  widthM: number,
  depthM: number,
  rotationDeg: number,
  cornerRadiusM: number,
  terrain: TerrainData,
  excludeVerge?: (wx: number, wz: number) => boolean
): { core: THREE.BufferGeometry; verge: THREE.BufferGeometry } {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = widthM / 2;
  const hd = depthM / 2;
  const cr = Math.min(cornerRadiusM, hw * 0.48, hd * 0.48);

  const toWorld = (lx: number, lz: number): [number, number] => [
    cx + lx * cos + lz * sin,
    cz - lx * sin + lz * cos,
  ];

  const rings: { scale: number; lift: number; shade: [number, number, number] }[] = [
    { scale: 0.36, lift: SURFACE_LIFT_M + 0.018, shade: [1.0, 1.0, 0.99] },
    { scale: 0.74, lift: SURFACE_LIFT_M + 0.01, shade: [0.97, 0.96, 0.94] },
    { scale: 1.0, lift: SURFACE_LIFT_M, shade: [0.95, 0.94, 0.91] },
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cy = sampleTerrainHeight(terrain, cx, cz) + SURFACE_LIFT_M + 0.022;
  positions.push(cx, cy, cz);
  uvs.push(cx / UV_TILE_M, cz / UV_TILE_M);
  colors.push(1.0, 1.0, 0.99);

  let ringLen = 0;
  for (const ring of rings) {
    const perim = sampleRoundedRectPerimeter(hw * ring.scale, hd * ring.scale, cr * ring.scale);
    ringLen = perim.length;
    for (const [lx, lz] of perim) {
      const [wx, wz] = toWorld(lx, lz);
      const wy = sampleTerrainHeight(terrain, wx, wz) + ring.lift;
      positions.push(wx, wy, wz);
      uvs.push(wx / UV_TILE_M, wz / UV_TILE_M);
      colors.push(ring.shade[0], ring.shade[1], ring.shade[2]);
    }
  }

  for (let s = 0; s < ringLen; s++) {
    const next = (s + 1) % ringLen;
    indices.push(0, 1 + next, 1 + s);
  }

  for (let r = 0; r < rings.length - 1; r++) {
    const base0 = 1 + r * ringLen;
    const base1 = 1 + (r + 1) * ringLen;
    for (let s = 0; s < ringLen; s++) {
      const next = (s + 1) % ringLen;
      const a = base0 + s;
      const b = base0 + next;
      const c = base1 + s;
      const d = base1 + next;
      indices.push(a, b, d, a, d, c);
    }
  }

  const core = new THREE.BufferGeometry();
  core.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  core.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  core.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  core.setIndex(indices);
  core.computeVertexNormals();

  // Feathered outer verge around rounded pad
  const innerPerim = sampleRoundedRectPerimeter(hw - 0.03, hd - 0.03, Math.max(0.1, cr - 0.02));
  const outerPerim = sampleRoundedRectPerimeter(
    hw + VERGE_WIDTH_M,
    hd + VERGE_WIDTH_M,
    cr + VERGE_WIDTH_M * 0.65
  );
  const vPos: number[] = [];
  const vUvs: number[] = [];
  const vCols: number[] = [];
  const vIdx: number[] = [];
  let arc = 0;

  for (let s = 0; s < innerPerim.length; s++) {
    const next = (s + 1) % innerPerim.length;
    const [ix0, iz0] = toWorld(innerPerim[s][0], innerPerim[s][1]);
    const [ox0, oz0] = toWorld(outerPerim[s][0], outerPerim[s][1]);
    const [ix1, iz1] = toWorld(innerPerim[next][0], innerPerim[next][1]);
    const [ox1, oz1] = toWorld(outerPerim[next][0], outerPerim[next][1]);
    const segLen = Math.hypot(ix1 - ix0, iz1 - iz0);
    const v0 = arc / UV_TILE_M;
    arc += segLen;
    const v1 = arc / UV_TILE_M;

    const mx = (ix0 + ox0 + ix1 + ox1) * 0.25;
    const mz = (iz0 + oz0 + iz1 + oz1) * 0.25;
    if (excludeVerge?.(mx, mz)) continue;

    const base = vPos.length / 3;
    vPos.push(
      ix0, sampleTerrainHeight(terrain, ix0, iz0) + SURFACE_LIFT_M + 0.002, iz0,
      ox0, sampleTerrainHeight(terrain, ox0, oz0) + VERGE_OUTER_LIFT_M, oz0,
      ix1, sampleTerrainHeight(terrain, ix1, iz1) + SURFACE_LIFT_M + 0.002, iz1,
      ox1, sampleTerrainHeight(terrain, ox1, oz1) + VERGE_OUTER_LIFT_M, oz1
    );
    vUvs.push(0, v0, 1, v0, 0, v1, 1, v1);
    vCols.push(0.95, 0.94, 0.91, 0.78, 0.79, 0.68, 0.95, 0.94, 0.91, 0.78, 0.79, 0.68);
    vIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const verge = new THREE.BufferGeometry();
  verge.setAttribute('position', new THREE.Float32BufferAttribute(vPos, 3));
  verge.setAttribute('uv', new THREE.Float32BufferAttribute(vUvs, 2));
  verge.setAttribute('color', new THREE.Float32BufferAttribute(vCols, 3));
  verge.setIndex(vIdx);
  verge.computeVertexNormals();

  return { core, verge };
}

/**
 * Builds a single terrain-hugging weathered timber/stone curb edging around the
 * mobile home's rounded-rectangle gravel pad (1 draw call, zero floating).
 */
function buildDrapedPadEdgingGeometry(
  cx: number,
  cz: number,
  widthM: number,
  depthM: number,
  rotationDeg: number,
  cornerRadiusM: number,
  terrain: TerrainData
): THREE.BufferGeometry {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = widthM / 2;
  const hd = depthM / 2;
  const cr = Math.min(cornerRadiusM, hw * 0.48, hd * 0.48);
  const curbW = 0.13;
  const curbTopLift = SURFACE_LIFT_M + 0.085;
  const curbBotLift = -0.06;

  const toWorld = (lx: number, lz: number): [number, number] => [
    cx + lx * cos + lz * sin,
    cz - lx * sin + lz * cos,
  ];

  const innerPerim = sampleRoundedRectPerimeter(hw - 0.02, hd - 0.02, Math.max(0.1, cr - 0.01));
  const outerPerim = sampleRoundedRectPerimeter(hw + curbW, hd + curbW, cr + curbW * 0.75);
  const n = innerPerim.length;

  const pos: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    shade: [number, number, number]
  ) => {
    const base = pos.length / 3;
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    for (let k = 0; k < 4; k++) cols.push(shade[0], shade[1], shade[2]);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ix0, iz0] = toWorld(innerPerim[i][0], innerPerim[i][1]);
    const [ox0, oz0] = toWorld(outerPerim[i][0], outerPerim[i][1]);
    const [ix1, iz1] = toWorld(innerPerim[j][0], innerPerim[j][1]);
    const [ox1, oz1] = toWorld(outerPerim[j][0], outerPerim[j][1]);

    const iy0 = sampleTerrainHeight(terrain, ix0, iz0);
    const oy0 = sampleTerrainHeight(terrain, ox0, oz0);
    const iy1 = sampleTerrainHeight(terrain, ix1, iz1);
    const oy1 = sampleTerrainHeight(terrain, ox1, oz1);

    const it0: [number, number, number] = [ix0, iy0 + curbTopLift, iz0];
    const ot0: [number, number, number] = [ox0, oy0 + curbTopLift, oz0];
    const it1: [number, number, number] = [ix1, iy1 + curbTopLift, iz1];
    const ot1: [number, number, number] = [ox1, oy1 + curbTopLift, oz1];

    const ib0: [number, number, number] = [ix0, iy0 + curbBotLift, iz0];
    const ob0: [number, number, number] = [ox0, oy0 + curbBotLift, oz0];
    const ib1: [number, number, number] = [ix1, iy1 + curbBotLift, iz1];
    const ob1: [number, number, number] = [ox1, oy1 + curbBotLift, oz1];

    // Subtle timber-sleeper joint rhythm around perimeter
    const jointTone = i % 3 === 0 ? 0.94 : 1.0;
    // Top face (sunlit weathered oak sleeper)
    pushQuad(it0, it1, ot1, ot0, [1.0 * jointTone, 0.98 * jointTone, 0.94 * jointTone]);
    // Outer side face
    pushQuad(ot0, ot1, ob1, ob0, [0.78 * jointTone, 0.75 * jointTone, 0.70 * jointTone]);
    // Inner gravel-retaining face
    pushQuad(ib0, ib1, it1, it0, [0.74 * jointTone, 0.71 * jointTone, 0.66 * jointTone]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  return geom;
}

/** Renders all terrain-draped driveways, roundabouts (with center grass island), and parking aprons with soft feathered verges. */
/**
 * Dry-stone / limestone retaining face for each embankment (site_context.json `embankments[]`).
 * The terrain mesh already holds the height step; this strip makes it read as a crisp bank and
 * hides the grid staircase where the bank runs diagonal to the mesh.
 */
function EmbankmentWalls({ terrain }: { terrain: TerrainData }) {
  const tex = useMemo(() => getSiteTextureLibrary(), []);
  const geometries = useMemo(() => {
    const list = terrain.embankments ?? [];
    return list.map((e) => {
      // Same threshold as the ground-mesh snapping: wherever the ground leaves out the face, a wall fills it.
      const samples = sampleEmbankmentWall(terrain, e, 0.75).filter((w) => w.heightM >= EMBANKMENT_MIN_FACE_M);
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      let prevS = -Infinity;
      let base = -1;
      for (const w of samples) {
        // Bottom: 0.3 m below the road-side foot so the wall never shows a gap at the road verge.
        // Top: 4 cm above the finished bank top, then a 0.35 m lip tucked 3 cm under the grass.
        // The ground meshes leave the face out; the lip covers the seam along their top edge.
        const vi = pos.length / 3;
        // Sit 5 cm in front of the terrain face (toward the road) so the two never flicker.
        const hx = w.top[0] - w.foot[0];
        const hz = w.top[2] - w.foot[2];
        const hl = Math.hypot(hx, hz) || 1;
        const ox = (-hx / hl) * 0.05;
        const oz = (-hz / hl) * 0.05;
        const lipX = w.top[0] + (hx / hl) * 0.35;
        const lipZ = w.top[2] + (hz / hl) * 0.35;
        pos.push(
          w.foot[0] + ox, w.foot[1] - 0.3, w.foot[2] + oz,
          w.top[0] + ox, w.top[1] + 0.04, w.top[2] + oz,
          lipX, sampleTerrainHeight(terrain, lipX, lipZ) - 0.03, lipZ
        );
        const hgt = w.top[1] + 0.04 - (w.foot[1] - 0.3);
        uv.push(w.s / 2.2, 0, w.s / 2.2, hgt / 2.2, w.s / 2.2, (hgt + 0.35) / 2.2);
        if (base >= 0 && w.s - prevS < 1.2) {
          idx.push(base, vi, base + 1, base + 1, vi, vi + 1);
          idx.push(base + 1, vi + 1, base + 2, base + 2, vi + 1, vi + 2);
        }
        base = vi;
        prevS = w.s;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return { id: e.id, g };
    });
  }, [terrain]);
  useEffect(() => () => geometries.forEach(({ g }) => g.dispose()), [geometries]);
  if (geometries.length === 0) return null;
  return (
    <group name="embankment-walls">
      {geometries.map(({ id, g }) => (
        <mesh key={id} geometry={g} castShadow receiveShadow userData={{ embankmentId: id }}>
          <meshStandardMaterial
            map={tex.gravel.map}
            bumpMap={tex.gravel.bumpMap}
            bumpScale={(tex.gravel.bumpScale ?? 1) * 2.5}
            color="#cbbfa3"
            roughness={0.95}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
}

/** Signed-area-free point-in-polygon (even-odd). */
function isPointInPolygon(x: number, z: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Terrain-draped flat area from an outline (e.g. House 11's drive fan from PCMI2). Triangulated with ShapeUtils (optional
 * circular hole), then each triangle is split along its longest edge until edges are ≤ 1.2 m so it follows the slope.
 */
function buildDrapedPolygonArea(
  outline: [number, number][],
  terrain: TerrainData,
  hole?: { x: number; z: number; r: number }
): THREE.BufferGeometry {
  const contour = outline.map(([x, z]) => new THREE.Vector2(x, z));
  if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
  const holes: THREE.Vector2[][] = [];
  if (hole) {
    const ring: THREE.Vector2[] = [];
    const n = 40;
    for (let i = 0; i < n; i++) {
      const a = (-i / n) * Math.PI * 2; // clockwise for a hole
      ring.push(new THREE.Vector2(hole.x + Math.cos(a) * hole.r, hole.z + Math.sin(a) * hole.r));
    }
    holes.push(ring);
  }
  const all = [...contour, ...holes.flat()];
  const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
  const tris: [number, number][][] = faces.map((f) => f.map((i) => [all[i].x, all[i].y] as [number, number]));
  const MAX_EDGE = 1.2;
  const out: [number, number][][] = [];
  const d2 = (a: [number, number], b: [number, number]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  while (tris.length) {
    const t = tris.pop()!;
    const e = [d2(t[0], t[1]), d2(t[1], t[2]), d2(t[2], t[0])];
    const k = e.indexOf(Math.max(...e));
    if (e[k] <= MAX_EDGE * MAX_EDGE || out.length > 40000) {
      out.push(t);
      continue;
    }
    const a = t[k];
    const b = t[(k + 1) % 3];
    const c = t[(k + 2) % 3];
    const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    tris.push([a, m, c], [m, b, c]);
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  for (const t of out) {
    for (const [x, z] of t) {
      positions.push(x, sampleTerrainHeight(terrain, x, z) + SURFACE_LIFT_M + 0.012, z);
      uvs.push(x / UV_TILE_M, z / UV_TILE_M);
      colors.push(0.97, 0.96, 0.93);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  // Faces must point up whatever the winding ended up as.
  const nrm = g.getAttribute('normal');
  if (nrm.count && nrm.getY(0) < 0) {
    const idx = positions.length / 3;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < idx; i += 3) {
      const tx = pos.getX(i + 1), ty = pos.getY(i + 1), tz = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, tx, ty, tz);
    }
    g.computeVertexNormals();
  }
  return g;
}

function DrivewaysLayer({ driveways, terrain }: { driveways: DrivewaySpec[]; terrain: TerrainData }) {
  const tex = useMemo(() => getSiteTextureLibrary(), []);

  const built = useMemo(() => {
    return driveways.map((d) => {
      const area = d.area && d.area.length >= 3
        ? buildDrapedPolygonArea(
            d.area,
            terrain,
            d.turnaround?.innerRadiusM ? { x: d.turnaround.x, z: d.turnaround.z, r: d.turnaround.innerRadiusM + 0.18 } : undefined
          )
        : null;
      const ribbon = buildDrapedRibbonWithVerge(area ? { ...d, points: [] } : d, terrain);
      const halfW = d.widthM / 2;

      const turnaround = d.turnaround && !area
        ? buildDrapedDiscWithVerge(
            d.turnaround.x,
            d.turnaround.z,
            d.turnaround.radiusM,
            terrain,
            (wx, wz) =>
              isPointOnCurveCorridor(wx, wz, ribbon.curveSamples, halfW * 0.95) ||
              (d.apron ? isPointInApron(wx, wz, d.apron, -0.05) : false)
          )
        : null;

      const apron = d.apron && !area
        ? buildDrapedRoundedPadWithVerge(
            d.apron.x,
            d.apron.z,
            d.apron.widthM,
            d.apron.depthM,
            d.apron.rotationDeg,
            d.apron.cornerRadiusM ?? 1.4,
            terrain,
            (wx, wz) =>
              isPointOnCurveCorridor(wx, wz, ribbon.curveSamples, halfW * 0.95) ||
              (d.turnaround ? isPointInTurnaround(wx, wz, d.turnaround, -0.05) : false)
          )
        : null;

      const islandKerb =
        d.turnaround && d.turnaround.innerRadiusM && d.turnaround.innerRadiusM > 0.3
          ? (() => {
              const g = buildDrapedDiscWithVerge(
                d.turnaround.x,
                d.turnaround.z,
                d.turnaround.innerRadiusM + 0.18,
                terrain
              ).core;
              g.translate(0, 0.045, 0);
              return g;
            })()
          : null;
      const islandGrass =
        d.turnaround && d.turnaround.innerRadiusM && d.turnaround.innerRadiusM > 0.3
          ? (() => {
              const g = buildDrapedDiscWithVerge(
                d.turnaround.x,
                d.turnaround.z,
                d.turnaround.innerRadiusM,
                terrain
              ).core;
              g.translate(0, 0.065, 0);
              return g;
            })()
          : null;
      return { spec: d, ribbon, turnaround, apron, islandKerb, islandGrass, area };
    });
  }, [driveways, terrain]);

  useEffect(() => {
    return () => {
      for (const b of built) {
        b.ribbon.core.dispose();
        b.ribbon.verge.dispose();
        b.turnaround?.core.dispose();
        b.turnaround?.verge.dispose();
        b.apron?.core.dispose();
        b.apron?.verge.dispose();
        b.islandKerb?.dispose();
        b.islandGrass?.dispose();
        b.area?.dispose();
      }
    };
  }, [built]);

  return (
    <group name="site-driveways">
      {built.map(({ spec, ribbon, turnaround, apron, islandKerb, islandGrass, area }) => {
        const maps = spec.material === 'calcaire' ? tex.calcaire : tex.gravel;
        const coreMatProps = {
          map: maps.map,
          bumpMap: maps.bumpMap,
          roughnessMap: maps.roughnessMap,
          bumpScale: maps.bumpScale ?? 0.038,
          roughness: maps.roughness ?? 1.0,
          metalness: 0.0,
          vertexColors: true,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        };
        const vergeMatProps = {
          map: maps.map,
          alphaMap: tex.vergeAlpha,
          roughness: 0.96,
          metalness: 0.0,
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        };

        return (
          <group key={spec.id}>
            {area && (
              <mesh geometry={area} receiveShadow renderOrder={3}>
                <meshStandardMaterial {...coreMatProps} />
              </mesh>
            )}
            {(ribbon.core.attributes.position?.count ?? 0) > 0 && (
              <mesh geometry={ribbon.core} receiveShadow renderOrder={3}>
                <meshStandardMaterial {...coreMatProps} />
              </mesh>
            )}
            {(ribbon.verge.attributes.position?.count ?? 0) > 0 && (
              <mesh geometry={ribbon.verge} receiveShadow renderOrder={3}>
                <meshStandardMaterial {...vergeMatProps} />
              </mesh>
            )}
            {turnaround && (
              <>
                <mesh geometry={turnaround.core} receiveShadow renderOrder={3}>
                  <meshStandardMaterial {...coreMatProps} />
                </mesh>
                {turnaround.verge.attributes.position.count > 0 && (
                  <mesh geometry={turnaround.verge} receiveShadow renderOrder={3}>
                    <meshStandardMaterial {...vergeMatProps} />
                  </mesh>
                )}
              </>
            )}
            {islandKerb && (
              <mesh geometry={islandKerb} receiveShadow renderOrder={4}>
                <meshStandardMaterial
                  color="#ece7db"
                  roughness={0.92}
                  polygonOffset
                  polygonOffsetFactor={-5}
                  polygonOffsetUnits={-5}
                />
              </mesh>
            )}
            {islandGrass && (
              <mesh geometry={islandGrass} receiveShadow renderOrder={5}>
                <meshStandardMaterial
                  color="#5e7e42"
                  roughness={0.95}
                  polygonOffset
                  polygonOffsetFactor={-6}
                  polygonOffsetUnits={-6}
                />
              </mesh>
            )}
            {apron && (
              <>
                <mesh geometry={apron.core} receiveShadow renderOrder={3}>
                  <meshStandardMaterial {...coreMatProps} />
                </mesh>
                {apron.verge.attributes.position.count > 0 && (
                  <mesh geometry={apron.verge} receiveShadow renderOrder={3}>
                    <meshStandardMaterial {...vergeMatProps} />
                  </mesh>
                )}
              </>
            )}
          </group>
        );
      })}
    </group>
  );
}

/** Mobile home window: white PVC frame, glazing, white roller-shutter box with the shutter partly down. */
function MobileHomeWindow({
  position,
  rotationY = 0,
  width,
  height,
  mullions = 0,
  shutterDown = 0.3,
  duskGlow = 0,
}: {
  position: [number, number, number];
  rotationY?: number;
  width: number;
  height: number;
  mullions?: number;
  /** Fraction of the glazing covered by the roller shutter (0 = fully open). */
  shutterDown?: number;
  duskGlow?: number;
}) {
  const frameT = 0.06;
  const shutterH = height * Math.max(0, Math.min(1, shutterDown));
  const white = <meshStandardMaterial color="#f3f2ee" roughness={0.55} metalness={0.02} />;
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* White PVC outer frame */}
      <mesh castShadow>
        <boxGeometry args={[width + frameT * 2, height + frameT * 2, 0.06]} />
        {white}
      </mesh>
      {/* Glazing with warm interior glow at dusk */}
      <mesh position={[0, 0, 0.012]}>
        <boxGeometry args={[width - 0.02, height - 0.02, 0.04]} />
        <meshStandardMaterial
          color={duskGlow > 0.05 ? '#5b6a74' : '#6f8493'}
          emissive="#ffca7a"
          emissiveIntensity={duskGlow * 0.55}
          roughness={0.08}
          metalness={0.25}
        />
      </mesh>
      {/* Sash bars */}
      {Array.from({ length: mullions }).map((_, i) => (
        <mesh key={i} position={[-width / 2 + (width / (mullions + 1)) * (i + 1), 0, 0.034]}>
          <boxGeometry args={[0.06, height, 0.03]} />
          {white}
        </mesh>
      ))}
      {/* Roller shutter: slats down to shutterDown, box above the frame */}
      {shutterH > 0.01 && (
        <mesh position={[0, height / 2 - shutterH / 2, 0.042]}>
          <boxGeometry args={[width, shutterH, 0.012]} />
          <meshStandardMaterial color="#ece6d8" roughness={0.6} metalness={0.05} />
        </mesh>
      )}
      <mesh position={[0, height / 2 + frameT + 0.07, 0.03]} castShadow>
        <boxGeometry args={[width + frameT * 2, 0.14, 0.12]} />
        {white}
      </mesh>
      {/* Sill */}
      <mesh position={[0, -(height / 2 + frameT + 0.01), 0.04]}>
        <boxGeometry args={[width + frameT * 2.4, 0.03, 0.1]} />
        {white}
      </mesh>
    </group>
  );
}

/**
 * 3D Mobile Home on House 9's land (KoziKaza, photos 05/2025) on a terrain-draped gravel pad: box body clad in
 * vertical natural larch board-and-batten, low arched white roof, white PVC windows with roller shutters,
 * white glazed door near the living-room end, slatted wooden entrance steps with handrail.
 */
function MobileHomeModel({
  spec,
  terrain,
  sunAltitudeDeg,
  lightFactor,
}: {
  spec: MobileHomeSpec;
  terrain: TerrainData;
  sunAltitudeDeg: number;
  lightFactor?: number;
}) {
  const tex = useMemo(() => getSiteTextureLibrary(), []);
  const padW = spec.padWidthM ?? 11.0;
  const padD = spec.padDepthM ?? 7.0;

  const { padCore, padVerge, padEdging } = useMemo(() => {
    const pad = buildDrapedRoundedPadWithVerge(
      spec.x,
      spec.z,
      padW,
      padD,
      spec.rotationDeg,
      1.1,
      terrain
    );
    const edging = buildDrapedPadEdgingGeometry(
      spec.x,
      spec.z,
      padW,
      padD,
      spec.rotationDeg,
      1.1,
      terrain
    );
    return { padCore: pad.core, padVerge: pad.verge, padEdging: edging };
  }, [spec, padW, padD, terrain]);

  useEffect(() => {
    return () => {
      padCore.dispose();
      padVerge.dispose();
      padEdging.dispose();
    };
  }, [padCore, padVerge, padEdging]);

  // Sample terrain across the 8m x 3m footprint & entrance steps so chassis and steps ground cleanly
  const { floorY, skirtBottomOffset, stepDropM } = useMemo(() => {
    const rad = (spec.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hl = spec.lengthM / 2;
    const hw = spec.widthM / 2;
    const samplePts: [number, number][] = [
      [0, 0],
      [-hl, -hw],
      [hl, -hw],
      [-hl, hw],
      [hl, hw],
    ];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [lx, lz] of samplePts) {
      const wx = spec.x + lx * cos + lz * sin;
      const wz = spec.z - lx * sin + lz * cos;
      const y = sampleTerrainHeight(terrain, wx, wz);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const baseFloor = maxY + 0.36; // 0.36m chassis clearance above uphill corner
    const skirtDrop = baseFloor - (minY - 0.14); // extends cleanly into downhill ground

    // Exact ground drop beneath the NW entrance steps (local x = 1.9, z = -(W/2 + 0.60))
    const stepLX = 1.9;
    const stepLZ = -(hw + 0.62);
    const stepWX = spec.x + stepLX * cos + stepLZ * sin;
    const stepWZ = spec.z - stepLX * sin + stepLZ * cos;
    const stepGroundY = sampleTerrainHeight(terrain, stepWX, stepWZ) + SURFACE_LIFT_M;
    const drop = Math.max(0.32, Math.min(0.75, baseFloor - stepGroundY));

    return { floorY: baseFloor, skirtBottomOffset: skirtDrop, stepDropM: drop };
  }, [spec, terrain]);

  const L = spec.lengthM; // along local X (living-room end at +X, bedroom end at -X)
  const W = spec.widthM; // along local Z (door side at -Z)
  const H = spec.heightM; // nominal top of roof above the chassis
  const wallH = Math.max(2.2, H - 0.45); // box walls (photos: tall box, low arched roof)
  const roofRise = 0.16; // sagitta of the arched white roof
  const roofSpan = W + 0.12;
  const eaveTipY = wallH + 0.02;

  // Smooth subtle interior warmth for mobile home windows & porch sconce (follows Lights Auto / On / Off)
  const duskGlow =
    lightFactor !== undefined
      ? lightFactor
      : sunAltitudeDeg >= 10
        ? 0
        : sunAltitudeDeg <= -5
          ? 1
          : Math.pow((10 - sunAltitudeDeg) / 15, 1.4);

  // Low arched white roof: segment of a large circle across the width, extruded along the length
  const roofGeom = useMemo(() => {
    const R = (roofSpan * roofSpan) / 4 / (2 * roofRise) + roofRise / 2;
    const shape = new THREE.Shape();
    const n = 16;
    shape.moveTo(-roofSpan / 2, 0);
    for (let i = 0; i <= n; i++) {
      const z = -roofSpan / 2 + (roofSpan * i) / n;
      shape.lineTo(z, Math.sqrt(R * R - z * z) - (R - roofRise));
    }
    shape.lineTo(roofSpan / 2, -0.06);
    shape.lineTo(-roofSpan / 2, -0.06);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: L + 0.12, bevelEnabled: false });
    g.translate(0, 0, -(L + 0.12) / 2);
    g.rotateY(Math.PI / 2); // shape x (across) -> local z, extrusion -> local x
    g.computeVertexNormals();
    return g;
  }, [L, roofSpan, roofRise]);

  // Board-and-batten texture scaled per face: 1 tile = 1 m of wall
  const sidingMats = useMemo(() => {
    const make = (faceW: number) => {
      const map = tex.mobileHomeSiding.map.clone();
      map.repeat.set(faceW, 1);
      map.needsUpdate = true;
      const bump = tex.mobileHomeSiding.bumpMap?.clone() ?? null;
      if (bump) {
        bump.repeat.set(faceW, 1);
        bump.needsUpdate = true;
      }
      return new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.03, roughness: 0.82, metalness: 0 });
    };
    const ends = make(W);
    const sides = make(L);
    const plain = new THREE.MeshStandardMaterial({ color: '#a8774a', roughness: 0.85 });
    return [ends, ends, plain, plain, sides, sides]; // box face order: +x, -x, +y, -y, +z, -z
  }, [tex, L, W]);

  useEffect(() => {
    return () => {
      roofGeom.dispose();
      for (const m of new Set(sidingMats)) {
        m.map?.dispose();
        m.bumpMap?.dispose();
        m.dispose();
      }
    };
  }, [roofGeom, sidingMats]);

  return (
    <group name="mobile-home-assembly">
      {/* Light stabilized gravel pad (~11m x 7m) with soft feathered verge & timber sleeper curb edging */}
      <mesh geometry={padCore} receiveShadow renderOrder={3}>
        <meshStandardMaterial
          map={tex.gravel.map}
          bumpMap={tex.gravel.bumpMap}
          roughnessMap={tex.gravel.roughnessMap}
          bumpScale={0.036}
          roughness={1.0}
          metalness={0.0}
          vertexColors
          polygonOffset
          polygonOffsetFactor={-4}
          polygonOffsetUnits={-4}
        />
      </mesh>
      <mesh geometry={padVerge} receiveShadow renderOrder={3}>
        <meshStandardMaterial
          map={tex.gravel.map}
          alphaMap={tex.vergeAlpha}
          roughness={0.96}
          metalness={0.0}
          vertexColors
          transparent
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-3}
          polygonOffsetUnits={-3}
        />
      </mesh>
      {/* Crisp terrain-draped weathered oak sleeper edging curbing the gravel pad */}
      <mesh geometry={padEdging} castShadow receiveShadow>
        <meshStandardMaterial color="#7d6449" roughness={0.92} metalness={0.0} vertexColors />
      </mesh>

      {/* Mobile home structure positioned at verified 2026-07 ortho coords */}
      <group
        position={[spec.x, floorY, spec.z]}
        rotation={[0, (spec.rotationDeg * Math.PI) / 180, 0]}
      >
        {/* Recessed dark-grey chassis skirting extending cleanly to terrain */}
        <mesh position={[0, -skirtBottomOffset / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[L - 0.16, skirtBottomOffset, W - 0.16]} />
          <meshStandardMaterial color="#484d53" roughness={0.86} metalness={0.08} />
        </mesh>

        {/* Subtle galvanized steel chassis rim beam under body */}
        <mesh position={[0, -0.05, 0]} castShadow>
          <boxGeometry args={[L - 0.04, 0.10, W - 0.04]} />
          <meshStandardMaterial color="#363b40" roughness={0.60} metalness={0.36} />
        </mesh>

        {/* Box body clad in vertical larch board-and-batten (photos) */}
        <mesh position={[0, wallH / 2, 0]} castShadow receiveShadow material={sidingMats}>
          <boxGeometry args={[L, wallH, W]} />
        </mesh>

        {/* Low arched white roof with a white edge band all round */}
        <mesh geometry={roofGeom} position={[0, wallH + 0.06, 0]} castShadow receiveShadow>
          <meshStandardMaterial color="#f3f2ee" roughness={0.6} metalness={0.04} />
        </mesh>
        <mesh position={[0, wallH + 0.03, 0]} castShadow>
          <boxGeometry args={[L + 0.1, 0.07, W + 0.1]} />
          <meshStandardMaterial color="#f3f2ee" roughness={0.6} metalness={0.04} />
        </mesh>

        {/* Two slender white rainwater downspouts at diagonal corners */}
        {[
          [-L / 2 + 0.06, -1],
          [L / 2 - 0.06, 1],
        ].map(([dx, zSide], i) => (
          <group key={i} position={[dx, 0, zSide * (W / 2 + 0.04)]}>
            {/* Swan-neck top offset from gutter */}
            <mesh position={[0, eaveTipY - 0.12, zSide * 0.08]} rotation={[zSide * 0.62, 0, 0]}>
              <cylinderGeometry args={[0.026, 0.026, 0.22, 8]} />
              <meshStandardMaterial color="#f1efea" roughness={0.52} metalness={0.28} />
            </mesh>
            {/* Vertical downspout running cleanly down corner */}
            <mesh position={[0, (eaveTipY - 0.2 - skirtBottomOffset * 0.45) / 2, 0]} castShadow>
              <cylinderGeometry args={[0.026, 0.026, eaveTipY - 0.2 + skirtBottomOffset * 0.45, 8]} />
              <meshStandardMaterial color="#f1efea" roughness={0.52} metalness={0.28} />
            </mesh>
          </group>
        ))}

        {/* === NW GARDEN FACADE (-Z face): Entrance Door, Crafted Timber Steps & Mullioned Windows === */}
        <group position={[1.9, 1.02, -W / 2 - 0.01]}>
          <mesh castShadow>
            <boxGeometry args={[0.94, 2.04, 0.08]} />
            <meshStandardMaterial color="#f3f2ee" roughness={0.55} metalness={0.02} />
          </mesh>
          {/* Drip cap above door */}
          <mesh position={[0, 1.04, -0.028]}>
            <boxGeometry args={[1.02, 0.03, 0.10]} />
            <meshStandardMaterial color="#f3f2ee" roughness={0.55} metalness={0.02} />
          </mesh>
          <mesh position={[0, 0, -0.015]}>
            <boxGeometry args={[0.80, 1.92, 0.06]} />
            <meshStandardMaterial color="#ebe6d9" roughness={0.68} />
          </mesh>
          {/* Upper glazed door lite with subtle mullion bar & dusk warmth */}
          <mesh position={[0, 0.12, -0.028]}>
            <boxGeometry args={[0.6, 1.55, 0.05]} />
            <meshStandardMaterial
              color={duskGlow > 0.05 ? '#3b4a56' : '#243546'}
              emissive="#ffca7a"
              emissiveIntensity={duskGlow * 0.52}
              roughness={0.1}
              metalness={0.38}
            />
          </mesh>

          {/* Door handle */}
          <mesh position={[0.30, -0.04, -0.06]}>
            <boxGeometry args={[0.10, 0.028, 0.05]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.3} metalness={0.7} />
          </mesh>
        </group>

        {/* Subtle outdoor wall sconce beside entrance door (glows softly at dusk) */}
        <group position={[1.25, 1.84, -W / 2 - 0.05]}>
          <mesh castShadow>
            <boxGeometry args={[0.09, 0.16, 0.08]} />
            <meshStandardMaterial color="#2d3339" roughness={0.55} metalness={0.35} />
          </mesh>
          <mesh position={[0, -0.02, -0.02]}>
            <boxGeometry args={[0.065, 0.09, 0.055]} />
            <meshStandardMaterial
              color="#fff4da"
              emissive="#ffbe68"
              emissiveIntensity={duskGlow * 1.4}
              roughness={0.25}
            />
          </mesh>
        </group>

        {/* Crafted slatted wooden entrance steps with risers, ground-anchored posts & side handrail */}
        <group position={[1.9, 0, -W / 2 - 0.48]}>
          {/* Top landing: 4 slatted timber deck boards */}
          {[0.32, 0.18, 0.04, -0.10].map((sz, idx) => (
            <mesh key={`top-${idx}`} position={[0, -0.07, sz]} castShadow receiveShadow>
              <boxGeometry args={[1.26, 0.042, 0.125]} />
              <meshStandardMaterial color={idx % 2 === 0 ? '#a1784e' : '#966e46'} roughness={0.87} />
            </mesh>
          ))}
          {/* Upper riser board */}
          <mesh position={[0, -0.16, -0.15]} castShadow receiveShadow>
            <boxGeometry args={[1.22, 0.16, 0.032]} />
            <meshStandardMaterial color="#7d5a38" roughness={0.9} />
          </mesh>

          {/* Lower step: 2 slatted timber deck boards */}
          {[-0.24, -0.37].map((sz, idx) => (
            <mesh key={`low-${idx}`} position={[0, -0.25, sz]} castShadow receiveShadow>
              <boxGeometry args={[1.26, 0.042, 0.118]} />
              <meshStandardMaterial color={idx % 2 === 0 ? '#987048' : '#8e6741'} roughness={0.88} />
            </mesh>
          ))}
          {/* Lower riser board extending to gravel pad */}
          <mesh position={[0, -(0.25 + (stepDropM - 0.25) / 2), -0.42]} castShadow receiveShadow>
            <boxGeometry args={[1.22, Math.max(0.12, stepDropM - 0.24), 0.032]} />
            <meshStandardMaterial color="#725233" roughness={0.91} />
          </mesh>

          {/* Solid side stringers & 4 timber corner support posts grounded onto the gravel pad */}
          {[-0.57, 0.57].map((sx, i) => (
            <group key={i}>
              <mesh position={[sx, -stepDropM * 0.46, 0.0]} castShadow receiveShadow>
                <boxGeometry args={[0.065, stepDropM * 0.85, 0.88]} />
                <meshStandardMaterial color="#785636" roughness={0.9} />
              </mesh>
              {/* Rear & front ground-anchored posts */}
              <mesh position={[sx, -stepDropM / 2 - 0.02, 0.34]} castShadow>
                <boxGeometry args={[0.075, stepDropM + 0.06, 0.075]} />
                <meshStandardMaterial color="#6a4b2e" roughness={0.92} />
              </mesh>
              <mesh position={[sx, -stepDropM / 2 - 0.02, -0.38]} castShadow>
                <boxGeometry args={[0.075, stepDropM + 0.06, 0.075]} />
                <meshStandardMaterial color="#6a4b2e" roughness={0.92} />
              </mesh>
            </group>
          ))}

          {/* Minimal timber & anthracite side handrail on outer (+X / left-as-you-enter) cheek */}
          <group position={[-0.58, 0, 0]}>
            {/* Upper & lower vertical newel posts */}
            <mesh position={[0, 0.40, 0.32]} castShadow>
              <boxGeometry args={[0.055, 0.92, 0.055]} />
              <meshStandardMaterial color="#f1efea" roughness={0.55} metalness={0.28} />
            </mesh>
            <mesh position={[0, 0.22, -0.36]} castShadow>
              <boxGeometry args={[0.055, 0.92, 0.055]} />
              <meshStandardMaterial color="#f1efea" roughness={0.55} metalness={0.28} />
            </mesh>
            {/* Sloped timber top handrail */}
            <mesh position={[0, 0.78, -0.02]} rotation={[0.26, 0, 0]} castShadow>
              <boxGeometry args={[0.068, 0.048, 0.82]} />
              <meshStandardMaterial color="#9e744b" roughness={0.82} />
            </mesh>
            {/* Mid anthracite safety rail */}
            <mesh position={[0, 0.44, -0.02]} rotation={[0.26, 0, 0]}>
              <boxGeometry args={[0.03, 0.028, 0.74]} />
              <meshStandardMaterial color="#f1efea" roughness={0.52} metalness={0.3} />
            </mesh>
          </group>
        </group>

        {/* Windows as in the photos / KoziKaza plan: living end (+X) wide window; door side (-Z) a living window,
            the glazed door and a small kitchen window; rear (+Z) living window + 2 small bathroom windows;
            bedroom end (-X) one window. White PVC, roller shutters partly down. */}
        <MobileHomeWindow position={[L / 2 + 0.01, 1.4, 0]} rotationY={Math.PI / 2} width={1.4} height={1.05} mullions={1} shutterDown={0.45} duskGlow={duskGlow} />
        <MobileHomeWindow position={[L / 2 - 1.0, 1.45, -W / 2 - 0.01]} rotationY={Math.PI} width={0.9} height={1.05} mullions={1} shutterDown={0.4} duskGlow={duskGlow} />
        <MobileHomeWindow position={[-0.9, 1.6, -W / 2 - 0.01]} rotationY={Math.PI} width={0.5} height={0.65} shutterDown={0.2} duskGlow={duskGlow} />
        <MobileHomeWindow position={[L / 2 - 1.3, 1.45, W / 2 + 0.01]} width={1.2} height={1.05} mullions={1} shutterDown={0.4} duskGlow={duskGlow} />
        <MobileHomeWindow position={[-0.1, 1.85, W / 2 + 0.01]} width={0.5} height={0.45} duskGlow={duskGlow} />
        <MobileHomeWindow position={[-1.0, 1.85, W / 2 + 0.01]} width={0.5} height={0.45} duskGlow={duskGlow} />
        <MobileHomeWindow position={[-L / 2 - 0.01, 1.45, 0]} rotationY={-Math.PI / 2} width={1.0} height={1.05} mullions={1} shutterDown={0.5} duskGlow={duskGlow} />
      </group>
    </group>
  );
}

/**
 * High-fidelity InstancedMesh trees (4 draw calls total):
 * - Tapered bark-textured trunks + root flares + primary & forked secondary branches
 * - Multi-layered organic foliage puff canopies with baked vertex AO + leaf roughnessMap
 * - Crisp seasonal response: bare architectural branches + fine winter twig tracery (Nov-Mar)
 *   vs deep sunlit Charente summer canopies (Apr-Oct).
 */
function HighFidelityTrees({
  trees,
  terrain,
  houses,
  isWinter,
}: {
  trees: TreeItem[];
  terrain: TerrainData;
  houses: HouseMeta[];
  isWinter: boolean;
}) {
  const tex = useMemo(() => getSiteTextureLibrary(), []);

  const trunkGeom = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.16, 0.36, 1, 8, 1);
    g.translate(0, 0.5, 0);
    return g;
  }, []);

  const branchGeom = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.048, 0.14, 1, 6, 1);
    g.translate(0, 0.5, 0);
    return g;
  }, []);

  const puffGeom = useMemo(() => createOrganicPuffGeometry(1, 'tree-puff'), []);

  useEffect(() => {
    return () => {
      trunkGeom.dispose();
      branchGeom.dispose();
      puffGeom.dispose();
    };
  }, [trunkGeom, branchGeom, puffGeom]);

  interface InstanceRecord {
    matrix: THREE.Matrix4;
    color: THREE.Color;
  }

  const { trunks, branches, solidPuffs, winterPuffs } = useMemo(() => {
    const trunkList: InstanceRecord[] = [];
    const branchList: InstanceRecord[] = [];
    const solidList: InstanceRecord[] = [];
    const winterList: InstanceRecord[] = [];

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const subDir = new THREE.Vector3();
    const quat = new THREE.Quaternion();

    // Slightly lifted luminance to harmonize with botanical foliageLeaf map + baked vertex AO
    const summerTopPalette = ['#7fb052', '#8bbb5a', '#72a44b', '#90bc5c'];
    const summerMidPalette = ['#548940', '#5e9447', '#4c7e3b', '#679b4b'];
    const summerLowPalette = ['#3a6832', '#447238', '#335d2c'];
    const evergreenPalette = ['#2f5a3c', '#274d33', '#3a6646', '#335e40'];
    const winterTwigPalette = ['#736555', '#64584b', '#817260'];
    // Holm oak (Quercus ilex): dark glossy olive-green leaves with grey-felted undersides, all year
    const holmTopPalette = ['#5f7a4c', '#68835a', '#58734a', '#71896a'];
    const holmMidPalette = ['#4a6440', '#526c46', '#445d3b', '#5a7150'];
    const holmLowPalette = ['#3a5233', '#40583a', '#354b2f'];

    // Same graded ground as the terrain mesh (house plateau cuts), so trees near a house stand on it
    const pads = buildHousePads(houses, terrain);
    for (const t of trees) {
      const rand = seededRandom(t.id);
      const groundY = sampleGradedTerrainY(terrain, t.x, t.z, pads);
      // Evergreen broadleaf (holm oak) keeps an oak shape and keeps its leaves in winter.
      const isEvergreenBroadleaf = t.type === 'evergreen' && t.form === 'broadleaf';
      const isEvergreen = t.type === 'evergreen' && !isEvergreenBroadleaf; // conifer shape
      const isBareWinter = isWinter && !isEvergreenBroadleaf;
      const trunkH = isEvergreen ? t.heightM * 0.30 : isEvergreenBroadleaf ? t.heightM * 0.26 : t.heightM * 0.42;
      const trunkRScale = Math.max(0.75, Math.min(1.65, t.radiusM / 4.8)) * (isEvergreenBroadleaf ? 1.15 : 1);

      // Main tapered trunk with subtle organic lean
      const leanX = (rand() - 0.5) * 0.08;
      const leanZ = (rand() - 0.5) * 0.08;
      dummy.position.set(t.x, groundY - 0.15, t.z);
      dummy.rotation.set(leanX, rand() * Math.PI * 2, leanZ);
      dummy.scale.set(trunkRScale, trunkH + 0.15, trunkRScale);
      dummy.updateMatrix();
      trunkList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color('#ffffff') });

      // Primary & forked secondary branches (same 1 InstancedMesh draw call; richer crisp winter silhouettes!)
      // Holm oak builds its own limbs with its crown (below).
      const branchCount = isEvergreenBroadleaf ? 0 : isEvergreen ? 3 : isBareWinter ? 7 : 4;
      const forkY = groundY + trunkH * 0.78;
      for (let b = 0; b < branchCount; b++) {
        const az = (b / branchCount) * Math.PI * 2 + (rand() - 0.5) * 0.52;
        const spread = isEvergreen ? 0.35 : 0.44 + rand() * 0.42;
        const rise = isEvergreen ? 0.85 : 0.54 + rand() * 0.38;
        dir.set(Math.cos(az) * spread, rise, Math.sin(az) * spread).normalize();
        quat.setFromUnitVectors(up, dir);

        const bLen = isEvergreen ? t.heightM * 0.32 : t.radiusM * (0.74 + rand() * 0.36);
        const bThick = trunkRScale * (0.52 + rand() * 0.24);
        const startY = forkY + (rand() - 0.3) * trunkH * 0.24;

        dummy.position.set(t.x, startY, t.z);
        dummy.quaternion.copy(quat);
        dummy.scale.set(bThick, bLen, bThick);
        dummy.updateMatrix();
        branchList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color('#ffffff') });

        // Forked secondary winter limbs for crisp authentic bare-oak shadows (zero extra draw calls!)
        if (!isEvergreen && isBareWinter) {
          const midX = t.x + dir.x * bLen * 0.58;
          const midY = startY + dir.y * bLen * 0.58;
          const midZ = t.z + dir.z * bLen * 0.58;
          for (const forkSign of [-1, 1]) {
            const subAz = az + forkSign * (0.42 + rand() * 0.32);
            subDir
              .set(Math.cos(subAz) * (spread + 0.18), rise + 0.12 + rand() * 0.22, Math.sin(subAz) * (spread + 0.18))
              .normalize();
            quat.setFromUnitVectors(up, subDir);
            const subLen = bLen * (0.44 + rand() * 0.18);
            const subThick = bThick * 0.56;
            dummy.position.set(midX, midY, midZ);
            dummy.quaternion.copy(quat);
            dummy.scale.set(subThick, subLen, subThick);
            dummy.updateMatrix();
            branchList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color('#ffffff') });
          }
        }
      }

      // Multi-layered foliage puff clusters
      const crownBaseY = groundY + trunkH * 0.86;
      const crownHeight = Math.max(2.6, t.heightM - trunkH * 0.78);

      if (isEvergreenBroadleaf) {
        // Holm oak (Quercus ilex): short stout bole, 5–6 thick ascending limbs, broad rounded dome
        // built from separate leaf clumps at the limb ends. Clear stem under the crown so the
        // trunk and limbs read from above and the shadow keeps light gaps.
        const H = t.heightM;
        const R = t.radiusM;
        const limbCount = 5 + Math.floor(rand() * 2);
        const limbBaseY = groundY + trunkH * 0.92;
        for (let b = 0; b < limbCount; b++) {
          const az = (b / limbCount) * Math.PI * 2 + (rand() - 0.5) * 0.5;
          const reach = R * (0.48 + rand() * 0.14); // horizontal reach of the limb end
          const tipY = groundY + H * (0.50 + rand() * 0.10);
          dir.set(Math.cos(az) * reach, tipY - limbBaseY, Math.sin(az) * reach);
          const bLen = dir.length();
          dir.normalize();
          quat.setFromUnitVectors(up, dir);
          dummy.position.set(t.x, limbBaseY, t.z);
          dummy.quaternion.copy(quat);
          const bThick = trunkRScale * (0.85 + rand() * 0.25);
          dummy.scale.set(bThick, bLen, bThick);
          dummy.updateMatrix();
          branchList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color('#ffffff') });

          // Two or three leaf clumps around each limb end: outer skirt + upper shoulder
          const tipX = t.x + Math.cos(az) * reach;
          const tipZ = t.z + Math.sin(az) * reach;
          const clumps = 2 + (rand() < 0.5 ? 1 : 0);
          for (let c = 0; c < clumps; c++) {
            const ca = az + (rand() - 0.5) * 0.9;
            const out = c === 0 ? R * (0.16 + rand() * 0.12) : R * (rand() * 0.12);
            const pr = R * (0.30 + rand() * 0.08);
            const py = c === 0 ? tipY + pr * 0.15 : tipY + pr * (0.75 + rand() * 0.35);
            dummy.position.set(tipX + Math.cos(ca) * out, py, tipZ + Math.sin(ca) * out);
            dummy.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
            dummy.scale.set(pr * (1.0 + rand() * 0.15), pr * (0.66 + rand() * 0.14), pr * (1.0 + rand() * 0.15));
            dummy.updateMatrix();
            const pal = c === 0 ? holmMidPalette : holmTopPalette;
            solidList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(pal[Math.floor(rand() * pal.length)]) });
          }
        }
        // Low inner shade clumps (fill the core seen from below) and a top cap
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2 + rand();
          const pr = R * (0.30 + rand() * 0.06);
          dummy.position.set(t.x + Math.cos(a) * R * 0.2, groundY + H * 0.52, t.z + Math.sin(a) * R * 0.2);
          dummy.rotation.set(0, rand() * Math.PI * 2, 0);
          dummy.scale.set(pr, pr * 0.7, pr);
          dummy.updateMatrix();
          solidList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(holmLowPalette[k % holmLowPalette.length]) });
        }
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2 + rand();
          const pr = R * (0.26 + rand() * 0.06);
          const radial = k === 0 ? 0 : R * (0.22 + rand() * 0.08);
          dummy.position.set(t.x + Math.cos(a) * radial, groundY + H - pr * 0.62, t.z + Math.sin(a) * radial);
          dummy.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
          dummy.scale.set(pr * 1.1, pr * 0.62, pr * 1.1);
          dummy.updateMatrix();
          solidList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(holmTopPalette[Math.floor(rand() * holmTopPalette.length)]) });
        }
      } else if (isEvergreen) {
        // Layered pyramidal/columnar evergreen clusters
        const tiers = 4;
        for (let tier = 0; tier < tiers; tier++) {
          const frac = tier / (tiers - 1);
          const tierY = crownBaseY + frac * crownHeight * 0.82;
          const tierR = t.radiusM * (1.0 - frac * 0.62);
          const count = tier === tiers - 1 ? 1 : 4 - Math.floor(frac * 2);
          for (let k = 0; k < count; k++) {
            const a = (k / count) * Math.PI * 2 + tier * 0.9 + rand() * 0.4;
            const radial = count === 1 ? 0 : tierR * (0.34 + rand() * 0.2);
            const pr = tierR * (0.58 + rand() * 0.22);
            dummy.position.set(
              t.x + Math.cos(a) * radial,
              tierY + (rand() - 0.5) * 0.45,
              t.z + Math.sin(a) * radial
            );
            dummy.rotation.set(rand() * 0.35, rand() * Math.PI * 2, rand() * 0.35);
            dummy.scale.set(pr, pr * (0.95 + rand() * 0.25), pr);
            dummy.updateMatrix();
            const hex = evergreenPalette[Math.floor(rand() * evergreenPalette.length)];
            solidList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(hex) });
          }
        }
      } else if (isBareWinter) {
        // Bare winter deciduous trees: delicate translucent twig-crown tracery around upper branch tips
        const count = 5;
        for (let k = 0; k < count; k++) {
          const a = (k / count) * Math.PI * 2 + rand() * 0.7;
          const radial = t.radiusM * (0.28 + rand() * 0.34);
          const py = crownBaseY + crownHeight * (0.38 + rand() * 0.44);
          const pr = t.radiusM * (0.30 + rand() * 0.15);
          dummy.position.set(t.x + Math.cos(a) * radial, py, t.z + Math.sin(a) * radial);
          dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
          dummy.scale.set(pr, pr * 0.72, pr);
          dummy.updateMatrix();
          const hex = winterTwigPalette[Math.floor(rand() * winterTwigPalette.length)];
          winterList.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(hex) });
        }
      } else {
        // Summer deciduous oak/walnut: 13 billowing multi-tone leafy puffs (keep upright for vertical vertex AO!)
        const puffCount = 13;
        for (let k = 0; k < puffCount; k++) {
          let radial: number;
          let yFrac: number;
          let pr: number;
          let palette: string[];

          if (k === 0) {
            radial = t.radiusM * 0.12 * rand();
            yFrac = 0.74 + rand() * 0.12;
            pr = t.radiusM * (0.58 + rand() * 0.12);
            palette = summerTopPalette;
          } else if (k <= 5) {
            const a = ((k - 1) / 5) * Math.PI * 2 + rand() * 0.5;
            radial = t.radiusM * (0.36 + rand() * 0.22);
            yFrac = 0.56 + rand() * 0.20;
            pr = t.radiusM * (0.44 + rand() * 0.16);
            palette = k % 2 === 0 ? summerTopPalette : summerMidPalette;
            dummy.position.set(
              t.x + Math.cos(a) * radial,
              crownBaseY + crownHeight * yFrac,
              t.z + Math.sin(a) * radial
            );
            dummy.rotation.set((rand() - 0.5) * 0.32, rand() * Math.PI * 2, (rand() - 0.5) * 0.32);
            dummy.scale.set(pr * (0.95 + rand() * 0.2), pr * (0.78 + rand() * 0.2), pr * (0.95 + rand() * 0.2));
            dummy.updateMatrix();
            solidList.push({
              matrix: dummy.matrix.clone(),
              color: new THREE.Color(palette[Math.floor(rand() * palette.length)]),
            });
            continue;
          } else {
            const a = ((k - 6) / 7) * Math.PI * 2 + 0.35 + rand() * 0.45;
            radial = t.radiusM * (0.46 + rand() * 0.28);
            yFrac = 0.26 + rand() * 0.24;
            pr = t.radiusM * (0.40 + rand() * 0.18);
            palette = yFrac < 0.38 ? summerLowPalette : summerMidPalette;
            dummy.position.set(
              t.x + Math.cos(a) * radial,
              crownBaseY + crownHeight * yFrac,
              t.z + Math.sin(a) * radial
            );
            dummy.rotation.set((rand() - 0.5) * 0.32, rand() * Math.PI * 2, (rand() - 0.5) * 0.32);
            dummy.scale.set(pr * (1.0 + rand() * 0.2), pr * (0.72 + rand() * 0.2), pr * (1.0 + rand() * 0.2));
            dummy.updateMatrix();
            solidList.push({
              matrix: dummy.matrix.clone(),
              color: new THREE.Color(palette[Math.floor(rand() * palette.length)]),
            });
            continue;
          }

          const a0 = rand() * Math.PI * 2;
          dummy.position.set(
            t.x + Math.cos(a0) * radial,
            crownBaseY + crownHeight * yFrac,
            t.z + Math.sin(a0) * radial
          );
          dummy.rotation.set((rand() - 0.5) * 0.28, rand() * Math.PI * 2, (rand() - 0.5) * 0.28);
          dummy.scale.set(pr, pr * 0.82, pr);
          dummy.updateMatrix();
          solidList.push({
            matrix: dummy.matrix.clone(),
            color: new THREE.Color(palette[Math.floor(rand() * palette.length)]),
          });
        }
      }
    }

    return {
      trunks: trunkList,
      branches: branchList,
      solidPuffs: solidList,
      winterPuffs: winterList,
    };
  }, [trees, terrain, houses, isWinter]);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const branchRef = useRef<THREE.InstancedMesh>(null);
  const solidPuffRef = useRef<THREE.InstancedMesh>(null);
  const winterPuffRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const apply = (mesh: THREE.InstancedMesh | null, list: InstanceRecord[], useColor: boolean) => {
      if (!mesh) return;
      for (let i = 0; i < list.length; i++) {
        mesh.setMatrixAt(i, list[i].matrix);
        if (useColor) mesh.setColorAt(i, list[i].color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (useColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    };
    apply(trunkRef.current, trunks, false);
    apply(branchRef.current, branches, false);
    apply(solidPuffRef.current, solidPuffs, true);
    apply(winterPuffRef.current, winterPuffs, true);
  }, [trunks, branches, solidPuffs, winterPuffs]);

  return (
    <group name="site-trees-hd">
      {trunks.length > 0 && (
        <instancedMesh
          key={`trunks-${trunks.length}`}
          ref={trunkRef}
          args={[trunkGeom, undefined, trunks.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            map={tex.bark.map}
            bumpMap={tex.bark.bumpMap}
            bumpScale={tex.bark.bumpScale}
            roughness={0.96}
            metalness={0.0}
          />
        </instancedMesh>
      )}
      {branches.length > 0 && (
        <instancedMesh
          key={`branches-${branches.length}`}
          ref={branchRef}
          args={[branchGeom, undefined, branches.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            map={tex.bark.map}
            bumpMap={tex.bark.bumpMap}
            bumpScale={0.045}
            roughness={0.95}
            metalness={0.0}
          />
        </instancedMesh>
      )}
      {solidPuffs.length > 0 && (
        <instancedMesh
          key={`solid-puffs-${solidPuffs.length}-${isWinter ? 'w' : 's'}`}
          ref={solidPuffRef}
          args={[puffGeom, undefined, solidPuffs.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            map={tex.foliageLeaf.map}
            bumpMap={tex.foliageLeaf.bumpMap}
            roughnessMap={tex.foliageLeaf.roughnessMap}
            bumpScale={tex.foliageLeaf.bumpScale ?? 0.068}
            roughness={1.0}
            metalness={0.0}
            vertexColors
          />
        </instancedMesh>
      )}
      {winterPuffs.length > 0 && (
        <instancedMesh
          key={`winter-puffs-${winterPuffs.length}`}
          ref={winterPuffRef}
          args={[puffGeom, undefined, winterPuffs.length]}
        >
          <meshStandardMaterial
            map={tex.foliageLeaf.map}
            roughness={0.96}
            metalness={0.0}
            vertexColors
            transparent
            opacity={0.18}
            depthWrite={false}
          />
        </instancedMesh>
      )}
    </group>
  );
}

/** Lush InstancedMesh parcel boundary hedges hugging the terrain (1 draw call). */
function ParcelHedges({
  hedges,
  terrain,
  houses,
  isWinter,
}: {
  hedges: HedgeSpec[];
  terrain: TerrainData;
  houses: HouseMeta[];
  isWinter: boolean;
}) {
  const tex = useMemo(() => getSiteTextureLibrary(), []);
  const bushGeom = useMemo(() => createOrganicPuffGeometry(1, 'hedge-bush'), []);

  useEffect(() => {
    return () => {
      bushGeom.dispose();
    };
  }, [bushGeom]);

  const instances = useMemo(() => {
    const list: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
    const dummy = new THREE.Object3D();
    const pads = buildHousePads(houses, terrain);

    // Rich botanical shading harmonized with hedgeFoliage map + baked vertical vertex AO
    const evergreenSummerTop = ['#477e45', '#528b4c', '#3d713d', '#589150'];
    const evergreenSummerLow = ['#315e32', '#396a39', '#2b542d'];
    const evergreenWinterTop = ['#356238', '#3f6e40', '#2e5732'];
    const evergreenWinterLow = ['#244727', '#2b502d', '#203f23'];
    // Authentic French marcescent hornbeam/beech (charmille) russet-copper winter hedge
    const deciduousWinterTop = ['#8e6a46', '#9b764e', '#7e5d3e', '#94714d'];
    const deciduousWinterLow = ['#684e35', '#74583c', '#5e4731'];

    for (const h of hedges) {
      if (h.points.length < 2) continue;
      const rand = seededRandom(h.id);
      const isEv = h.evergreen !== false;
      const topPal = isEv
        ? isWinter
          ? evergreenWinterTop
          : evergreenSummerTop
        : isWinter
          ? deciduousWinterTop
          : evergreenSummerTop;
      const lowPal = isEv
        ? isWinter
          ? evergreenWinterLow
          : evergreenSummerLow
        : isWinter
          ? deciduousWinterLow
          : evergreenSummerLow;

      for (let s = 0; s < h.points.length - 1; s++) {
        const [x0, z0] = h.points[s];
        const [x1, z1] = h.points[s + 1];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const stepM = 0.92;
        const steps = Math.max(1, Math.round(segLen / stepM));
        const nx = -(z1 - z0) / (segLen || 1);
        const nz = (x1 - x0) / (segLen || 1);

        for (let i = 0; i <= steps; i++) {
          if (s > 0 && i === 0) continue;
          const t = i / steps;
          const bx = x0 + (x1 - x0) * t;
          const bz = z0 + (z1 - z0) * t;
          const groundY = sampleGradedTerrainY(terrain, bx, bz, pads);

          // Two stacked organic bush puffs per station: deeper shaded lower skirt + sunlit crown top
          const baseScale = isEv || !isWinter ? 1.0 : 0.84;
          for (let layer = 0; layer < 2; layer++) {
            const jitterAlong = (rand() - 0.5) * 0.28;
            const jitterSide = (rand() - 0.5) * h.widthM * 0.26;
            const px = bx + nx * jitterSide + ((x1 - x0) / (segLen || 1)) * jitterAlong;
            const pz = bz + nz * jitterSide + ((z1 - z0) / (segLen || 1)) * jitterAlong;
            const py =
              groundY +
              (layer === 0 ? h.heightM * 0.36 : h.heightM * 0.70) +
              (rand() - 0.5) * 0.16;

            const sx = h.widthM * (0.58 + rand() * 0.22) * baseScale;
            const sy = h.heightM * (layer === 0 ? 0.44 : 0.36) * (0.9 + rand() * 0.2) * baseScale;
            const sz = h.widthM * (0.58 + rand() * 0.22) * baseScale;

            dummy.position.set(px, py, pz);
            dummy.rotation.set((rand() - 0.5) * 0.26, rand() * Math.PI * 2, (rand() - 0.5) * 0.26);
            dummy.scale.set(sx, sy, sz);
            dummy.updateMatrix();

            const pal = layer === 0 ? lowPal : topPal;
            const hex = pal[Math.floor(rand() * pal.length)];
            list.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(hex) });
          }
        }
      }
    }

    return list;
  }, [hedges, terrain, houses, isWinter]);

  const meshRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    for (let i = 0; i < instances.length; i++) {
      mesh.setMatrixAt(i, instances[i].matrix);
      mesh.setColorAt(i, instances[i].color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [instances]);

  if (instances.length === 0) return null;

  return (
    <instancedMesh
      key={`hedges-${instances.length}-${isWinter ? 'w' : 's'}`}
      ref={meshRef}
      name="site-parcel-hedges"
      args={[bushGeom, undefined, instances.length]}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial
        map={tex.hedgeFoliage.map}
        bumpMap={tex.hedgeFoliage.bumpMap}
        roughnessMap={tex.hedgeFoliage.roughnessMap}
        bumpScale={tex.hedgeFoliage.bumpScale ?? 0.056}
        roughness={1.0}
        metalness={0.0}
        vertexColors
      />
    </instancedMesh>
  );
}

const _fogDayCol = new THREE.Color('#dcebf8');
const _fogGoldenCol = new THREE.Color('#e8ceb2');
const _fogDuskCol = new THREE.Color('#27354d');
const _fogNightCol = new THREE.Color('#0d1628');
const _fogBlended = new THREE.Color();

/** Smoothly interpolated atmospheric horizon fog tied to sun altitude. */
function HorizonFog({ sunAltitudeDeg, enabled }: { sunAltitudeDeg: number; enabled: boolean }) {
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    if (!enabled) {
      scene.fog = null;
      return;
    }

    if (sunAltitudeDeg >= 16) {
      _fogBlended.copy(_fogDayCol);
    } else if (sunAltitudeDeg >= 6) {
      const t = (16 - sunAltitudeDeg) / 10;
      _fogBlended.copy(_fogDayCol).lerp(_fogGoldenCol, t * t * (3 - 2 * t));
    } else if (sunAltitudeDeg >= -2) {
      const t = (6 - sunAltitudeDeg) / 8;
      _fogBlended.copy(_fogGoldenCol).lerp(_fogDuskCol, t * t * (3 - 2 * t));
    } else if (sunAltitudeDeg >= -8) {
      const t = (-2 - sunAltitudeDeg) / 6;
      _fogBlended.copy(_fogDuskCol).lerp(_fogNightCol, t * t * (3 - 2 * t));
    } else {
      _fogBlended.copy(_fogNightCol);
    }

    const near = sunAltitudeDeg > 10 ? 165 : 150;
    const far = sunAltitudeDeg > 10 ? 455 : 420;
    if (scene.fog instanceof THREE.Fog) {
      scene.fog.color.copy(_fogBlended);
      scene.fog.near = near;
      scene.fog.far = far;
    } else {
      scene.fog = new THREE.Fog(_fogBlended.clone(), near, far);
    }
  }, [scene, sunAltitudeDeg, enabled]);

  useEffect(() => {
    return () => {
      scene.fog = null;
    };
  }, [scene]);

  return null;
}

/**
 * House 11 Wooden Kit Shed (chalet bois, ~6m wide x 3m deep) pushed to the back of the
 * existing concrete slab so ~2.2-2.5m of open concrete apron remains in front of the
 * double wooden doors facing the old driveway.
 */
function House11WoodShed({ spec, terrain }: { spec: WoodShedSpec; terrain: TerrainData }) {
  const baseY = useMemo(
    () => sampleTerrainHeight(terrain, spec.x, spec.z) + 0.06,
    [terrain, spec.x, spec.z]
  );

  const rotRad = (spec.rotationDeg * Math.PI) / 180;
  const W = spec.shedWidthM;
  const D = spec.shedDepthM;
  const eaveH = spec.eaveHeightM;
  const ridgeH = spec.ridgeHeightM;
  const gableH = Math.max(0.3, ridgeH - eaveH);
  const halfD = D / 2;
  const slopeLen = Math.hypot(halfD + 0.35, gableH);
  const slopeAngle = Math.atan2(gableH, halfD + 0.35);

  const gableGeom = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-halfD, 0);
    shape.lineTo(halfD, 0);
    shape.lineTo(0, gableH);
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false });
    geom.center();
    return geom;
  }, [halfD, gableH]);

  useEffect(() => () => gableGeom.dispose(), [gableGeom]);

  const woodColor = '#b99262';
  const trimColor = '#8f6b43';
  const doorColor = '#9f784d';
  const roofColor = '#3f454b';

  return (
    <group name="house11-wood-shed" position={[spec.x, baseY, spec.z]} rotation={[0, rotRad, 0]}>
      {/* Existing concrete slab with deep foundation skirt so it sits flush on the Charente slope */}
      <mesh position={[0, -0.28, 0]} receiveShadow castShadow>
        <boxGeometry args={[spec.slabWidthM, 0.72, spec.slabDepthM]} />
        <meshStandardMaterial color="#c8c5bc" roughness={0.94} />
      </mesh>
      {/* Top concrete surface: ~1.75 m of open slab in front of the doors, ~1.25 m behind the shed */}
      <mesh position={[0, 0.09, 0]} receiveShadow>
        <boxGeometry args={[spec.slabWidthM + 0.04, 0.04, spec.slabDepthM + 0.04]} />
        <meshStandardMaterial color="#d4d1c8" roughness={0.91} />
      </mesh>

      {/* Wooden kit shed pushed to the back (+Z) of the slab; doors face -Z toward the old driveway */}
      <group position={[0, 0.11, spec.backOffsetM]}>
        {/* Main interlocking timber walls */}
        <mesh position={[0, eaveH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[W, eaveH, D]} />
          <meshStandardMaterial color={woodColor} roughness={0.86} />
        </mesh>

        {/* Horizontal timber log-plank seam ribs for authentic kit-shed texture */}
        {[0.4, 0.8, 1.2, 1.6, 2.0].map((ly) => (
          <mesh key={ly} position={[0, ly, 0]} receiveShadow>
            <boxGeometry args={[W + 0.03, 0.025, D + 0.03]} />
            <meshStandardMaterial color={trimColor} roughness={0.9} />
          </mesh>
        ))}

        {/* Interlocking corner log notches */}
        {[
          [-W / 2, -D / 2],
          [W / 2, -D / 2],
          [-W / 2, D / 2],
          [W / 2, D / 2],
        ].map(([cx, cz], i) => (
          <mesh key={i} position={[cx, eaveH / 2, cz]} castShadow>
            <boxGeometry args={[0.14, eaveH + 0.02, 0.14]} />
            <meshStandardMaterial color={trimColor} roughness={0.88} />
          </mesh>
        ))}

        {/* Left & right gable end triangles */}
        <mesh
          geometry={gableGeom}
          position={[-W / 2 + 0.04, eaveH + gableH / 2, 0]}
          rotation={[0, Math.PI / 2, 0]}
          castShadow
        >
          <meshStandardMaterial color={woodColor} roughness={0.86} />
        </mesh>
        <mesh
          geometry={gableGeom}
          position={[W / 2 - 0.04, eaveH + gableH / 2, 0]}
          rotation={[0, Math.PI / 2, 0]}
          castShadow
        >
          <meshStandardMaterial color={woodColor} roughness={0.86} />
        </mesh>

        {/* Front (-Z, facing old driveway): Double wooden shed doors with upper glazing */}
        <group position={[-0.4, 1.0, -D / 2 - 0.02]}>
          {/* Outer door frame */}
          <mesh castShadow>
            <boxGeometry args={[1.66, 2.02, 0.06]} />
            <meshStandardMaterial color={trimColor} roughness={0.86} />
          </mesh>
          {/* Left & right door leaves */}
          <mesh position={[-0.39, 0, -0.015]}>
            <boxGeometry args={[0.75, 1.92, 0.04]} />
            <meshStandardMaterial color={doorColor} roughness={0.84} />
          </mesh>
          <mesh position={[0.39, 0, -0.015]}>
            <boxGeometry args={[0.75, 1.92, 0.04]} />
            <meshStandardMaterial color={doorColor} roughness={0.84} />
          </mesh>
          {/* Upper glazed panes on both door leaves */}
          <mesh position={[-0.39, 0.42, -0.04]}>
            <boxGeometry args={[0.48, 0.62, 0.02]} />
            <meshStandardMaterial color="#3c4c57" roughness={0.25} metalness={0.35} />
          </mesh>
          <mesh position={[0.39, 0.42, -0.04]}>
            <boxGeometry args={[0.48, 0.62, 0.02]} />
            <meshStandardMaterial color="#3c4c57" roughness={0.25} metalness={0.35} />
          </mesh>
          {/* Dark iron handles */}
          <mesh position={[-0.08, -0.05, -0.05]}>
            <boxGeometry args={[0.03, 0.16, 0.04]} />
            <meshStandardMaterial color="#27272a" roughness={0.5} metalness={0.6} />
          </mesh>
          <mesh position={[0.08, -0.05, -0.05]}>
            <boxGeometry args={[0.03, 0.16, 0.04]} />
            <meshStandardMaterial color="#27272a" roughness={0.5} metalness={0.6} />
          </mesh>
        </group>

        {/* Front (-Z) side window to the right of the double doors */}
        <group position={[1.55, 1.35, -D / 2 - 0.02]}>
          <mesh>
            <boxGeometry args={[1.05, 0.85, 0.06]} />
            <meshStandardMaterial color={trimColor} roughness={0.86} />
          </mesh>
          <mesh position={[0, 0, -0.025]}>
            <boxGeometry args={[0.92, 0.72, 0.02]} />
            <meshStandardMaterial color="#3c4c57" roughness={0.22} metalness={0.35} />
          </mesh>
        </group>

        {/* Gabled slate/shingle roof with generous eaves overhang */}
        <mesh
          position={[0, eaveH + gableH / 2 - 0.03, -(halfD + 0.35) / 2]}
          rotation={[-slopeAngle, 0, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[W + 0.48, 0.08, slopeLen]} />
          <meshStandardMaterial color={roofColor} roughness={0.82} />
        </mesh>
        <mesh
          position={[0, eaveH + gableH / 2 - 0.03, (halfD + 0.35) / 2]}
          rotation={[slopeAngle, 0, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[W + 0.48, 0.08, slopeLen]} />
          <meshStandardMaterial color={roofColor} roughness={0.82} />
        </mesh>
        {/* Ridge cap */}
        <mesh position={[0, ridgeH + 0.03, 0]} castShadow>
          <boxGeometry args={[W + 0.52, 0.08, 0.16]} />
          <meshStandardMaterial color="#2e3338" roughness={0.78} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Complete Site Environment:
 * - Terrain-draped driveways with compacted wheel-track detail & soft feathered verges
 * - House 9 3D Mobile Home (8m x 3m x 3m) with window mullions, roof fascia/bargeboards,
 *   crafted slatted timber steps with handrail, and weathered sleeper gravel pad edging
 * - House 11 Wooden Kit Shed (6m x 3m) pushed to back of concrete slab facing the old driveway
 * - High-fidelity InstancedMesh organic trees & parcel boundary hedges with baked vertex AO
 *   and botanical roughness maps (zero extra draw calls)
 * - Smoothly interpolated atmospheric horizon fog tuned to sun altitude (omitted in 2D Plan)
 */

/**
 * Tree stumps (~1.1 m) along the House 11 / House 9 boundary (site_context.json -> stumps).
 * Bark-brown trunk, slightly flared at the base and sunk 0.1 m into the graded ground, with a pale
 * sawn top. One InstancedMesh per part, so 18 stumps cost 2 draw calls.
 */
function TreeStumpsLayer({
  stumps,
  terrain,
  houses,
}: {
  stumps: NonNullable<ExtendedSiteContext['stumps']>;
  terrain: TerrainData;
  houses: HouseMeta[];
}) {
  const items = stumps.items ?? [];
  const h = stumps.heightM ?? 1.1;
  const r = stumps.radiusM ?? 0.17;
  const parts = useMemo(() => {
    const trunk = new THREE.CylinderGeometry(r * 0.92, r * 1.12, h + 0.1, 12, 1);
    const top = new THREE.CylinderGeometry(r * 0.86, r * 0.86, 0.012, 12, 1);
    const bark = new THREE.MeshStandardMaterial({ color: '#8a6a4e', roughness: 0.95 });
    const cut = new THREE.MeshStandardMaterial({ color: '#b89a72', roughness: 0.9 });
    return { trunk, top, bark, cut };
  }, [h, r]);
  useEffect(
    () => () => {
      parts.trunk.dispose();
      parts.top.dispose();
      parts.bark.dispose();
      parts.cut.dispose();
    },
    [parts]
  );
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const topRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const pads = buildHousePads(houses, terrain);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    items.forEach((it, i) => {
      const g = sampleGradedTerrainY(terrain, it.x, it.z, pads);
      // Small per-stump lean so the row does not look stamped
      q.setFromEuler(new THREE.Euler(((i * 37) % 7 - 3) * 0.012, 0, ((i * 53) % 7 - 3) * 0.012));
      m.compose(new THREE.Vector3(it.x, g + (h - 0.1) / 2, it.z), q, one);
      trunkRef.current?.setMatrixAt(i, m);
      // Sawn top on the trunk's own axis: trunk matrix x a lift to its top face
      topRef.current?.setMatrixAt(i, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, (h + 0.1) / 2 + 0.001, 0)));
    });
    for (const mesh of [trunkRef.current, topRef.current]) {
      if (!mesh) continue;
      mesh.instanceMatrix.needsUpdate = true;
      // Bounds from the instances, or frustum culling keeps the stale origin sphere and the stumps vanish
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
    }
  }, [items, terrain, houses, h]);
  if (items.length === 0) return null;
  return (
    <group name="tree-stumps">
      <instancedMesh ref={trunkRef} args={[parts.trunk, parts.bark, items.length]} castShadow receiveShadow />
      <instancedMesh ref={topRef} args={[parts.top, parts.cut, items.length]} receiveShadow />
    </group>
  );
}

/** Raised-bed frames are sunk this far into the ground at their lowest point, so no gap shows on a slope. */
const RAISED_BED_BURY_M = 0.05;

interface RaisedBedSpec {
  id: string;
  label?: string;
  x: number;
  z: number;
  lengthM: number;
  widthM: number;
  rotationDeg: number;
  heightM: number;
  planted?: boolean;
}

/**
 * Existing raised beds, measured on the 2026-07 drone photo (site_context.json -> raisedBeds).
 * Weathered plank frame + soil top (+ green crop rows when planted). The frame runs from 5 cm below the lowest
 * graded ground point up to heightM above the highest one, so it never floats and never clips into the soil.
 */
function RaisedBedsLayer({ beds, terrain, houses }: { beds: RaisedBedSpec[]; terrain: TerrainData; houses: HouseMeta[] }) {
  const mats = useMemo(
    () => ({
      plank: new THREE.MeshStandardMaterial({ color: '#8c7f6e', roughness: 0.95 }),
      soil: new THREE.MeshStandardMaterial({ color: '#4c3a2c', roughness: 0.98 }),
      crop: new THREE.MeshStandardMaterial({ color: '#5b8a3e', roughness: 0.9 }),
    }),
    []
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  const placed = useMemo(() => {
    const pads = buildHousePads(houses, terrain);
    return beds.map((b) => {
      const rot = (b.rotationDeg * Math.PI) / 180;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      // Sample a 5 x 3 grid (corners, edge midpoints, centre): on a slope or a bump the frame must clear the
      // highest ground point, not only the corners, or the soil pokes through the planks.
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i <= 4; i++) {
        for (let j = 0; j <= 2; j++) {
          const ax = (i / 4 - 0.5) * b.lengthM;
          const az = (j / 2 - 0.5) * b.widthM;
          // three.js rotation.y: local (ax, az) -> world (ax c + az s, -ax s + az c)
          const wx = b.x + ax * c + az * s;
          const wz = b.z - ax * s + az * c;
          const y = sampleGradedTerrainY(terrain, wx, wz, pads);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
      // Frame foot is dug 5 cm into the lowest point; the top is heightM above the highest point.
      const base = minY - RAISED_BED_BURY_M;
      return { b, rot, y: base, frameH: maxY + b.heightM - base };
    });
  }, [beds, terrain, houses]);
  const T = 0.05; // plank thickness
  return (
    <group name="raised-beds">
      {placed.map(({ b, rot, y, frameH }) => {
        const L = b.lengthM;
        const W = b.widthM;
        const H = frameH;
        return (
          <group key={b.id} position={[b.x, y, b.z]} rotation={[0, rot, 0]}>
            <mesh position={[0, H / 2, W / 2 - T / 2]} material={mats.plank} castShadow receiveShadow>
              <boxGeometry args={[L, H, T]} />
            </mesh>
            <mesh position={[0, H / 2, -W / 2 + T / 2]} material={mats.plank} castShadow receiveShadow>
              <boxGeometry args={[L, H, T]} />
            </mesh>
            <mesh position={[L / 2 - T / 2, H / 2, 0]} material={mats.plank} castShadow receiveShadow>
              <boxGeometry args={[T, H, W - T * 2]} />
            </mesh>
            <mesh position={[-L / 2 + T / 2, H / 2, 0]} material={mats.plank} castShadow receiveShadow>
              <boxGeometry args={[T, H, W - T * 2]} />
            </mesh>
            <mesh position={[0, H - 0.06, 0]} material={mats.soil} receiveShadow>
              <boxGeometry args={[L - T * 2, 0.04, W - T * 2]} />
            </mesh>
            {b.planted &&
              [-0.3, 0, 0.3].map((f) => (
                <mesh key={f} position={[0, H + 0.04, f * (W - T * 2)]} material={mats.crop} castShadow>
                  <boxGeometry args={[L - T * 4, 0.16, Math.min(0.22, (W - T * 2) / 4)]} />
                </mesh>
              ))}
          </group>
        );
      })}
    </group>
  );
}

export function SiteEnvironment({
  siteContext,
  terrain,
  houses = [],
  isWinter,
  sunAltitudeDeg = 35,
  lightFactor,
  cameraMode = 'orbit',
  indoors = false,
}: {
  siteContext: SitePayload['siteContext'];
  terrain: TerrainData;
  houses?: HouseMeta[];
  isWinter: boolean;
  sunAltitudeDeg?: number;
  lightFactor?: number;
  cameraMode?: CameraMode;
  /** Walker inside a room: small outdoor props are not drawn (trees, hedges and garden stay for the window view). */
  indoors?: boolean;
}) {
  const ext = siteContext as ExtendedSiteContext;
  const driveways = ext.driveways ?? [];
  const hedges = ext.hedges ?? [];
  const mobileHome = ext.mobileHome;
  const shedH11 = ext.shedH11;
  const raisedBeds = ext.raisedBeds?.beds ?? [];

  return (
    <group name="site-environment">
      <HorizonFog sunAltitudeDeg={sunAltitudeDeg} enabled={cameraMode !== 'plan2d'} />
      {/* Small static props, baked into a few draw calls. Always drawn: from inside the houses they are what the windows
          look out on (House 9's mobile home from House 11, the drives, the wood shed; Menno 16/12). */}
      <MergeStatic>
      <EmbankmentWalls terrain={terrain} />
      {driveways.length > 0 && <DrivewaysLayer driveways={driveways} terrain={terrain} />}
      {raisedBeds.length > 0 && <RaisedBedsLayer beds={raisedBeds} terrain={terrain} houses={houses} />}
      {ext.stumps?.items?.length ? <TreeStumpsLayer stumps={ext.stumps} terrain={terrain} houses={houses} /> : null}
      {mobileHome && (
        <MobileHomeModel
          spec={mobileHome}
          terrain={terrain}
          sunAltitudeDeg={sunAltitudeDeg}
          lightFactor={lightFactor}
        />
      )}
      {shedH11 && <House11WoodShed spec={shedH11} terrain={terrain} />}
      {siteContext.radioMasts && siteContext.radioMasts.length > 0 && (
        <RadioMasts3D masts={siteContext.radioMasts} terrain={terrain} />
      )}
      </MergeStatic>
      <HighFidelityTrees trees={siteContext.trees} terrain={terrain} houses={houses} isWinter={isWinter} />
      {hedges.length > 0 && <ParcelHedges hedges={hedges} terrain={terrain} houses={houses} isWinter={isWinter} />}
      {siteContext.gardenPlan && (
        <GardenPlan3D plan={siteContext.gardenPlan} terrain={terrain} houses={houses} isWinter={isWinter} />
      )}
    </group>
  );
}
