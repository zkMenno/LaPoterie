/**
 * Shared terrain height sampler — the ONE height function for the whole scene.
 *
 * Used by the client (terrain mesh, roads, hedges, trees, driveways, garden layer, walk camera)
 * and by server tests. Self-contained on purpose: no imports, so it compiles under both the
 * client (bundler) and server (NodeNext) tsconfigs.
 *
 * Height = IGN grid (outer 10 m + inner 4 m with a 12 m seam blend) + embankments.
 */

export interface HeightGrid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  step: number;
  cols: number;
  rows: number;
  heights: number[];
}

/**
 * A retaining bank along a polyline (from site_context.json `embankments[]`).
 * The high side is raised so it sits at least `height(s)` above the low-side foot of the bank.
 * Ground that is already higher than that is left alone.
 */
export interface Embankment {
  id: string;
  label?: string;
  /** Polyline [x, z] along the bank foot reference (e.g. the road centreline). */
  points: [number, number][];
  /** Any point on the HIGH side (e.g. inside the garden). Sets which side is raised. */
  highSidePoint: [number, number];
  /** Bank height at the first point and at the last point (linear along the polyline), m. */
  heightStartM: number;
  heightEndM: number;
  /** Optional bank height at each point of `points` (same length), m. Linear between points by
   *  arc length. Overrides heightStartM/heightEndM, so a bank can peak in the middle. */
  pointHeightsM?: number[];
  /** Offset from the polyline to the foot of the bank, on the high side, m. */
  footOffsetM: number;
  /** Horizontal width of the steep face (foot → top), m. */
  faceWidthM: number;
  /** Flat terrace width behind the top of the face at full lift, m. */
  terraceM: number;
  /** Distance over which the lift fades to 0 behind the terrace, m. */
  fadeM: number;
  /** Distance INSIDE each polyline end over which the bank height ramps from 0 to full, m.
   *  Nothing is lifted beyond the ends. */
  endTaperM?: number;
  /** Optional outline (e.g. the property) outside which nothing is lifted. */
  clipPolygon?: [number, number][];
  /** Width of the soft edge just inside clipPolygon, m (default 3). */
  clipRampM?: number;
}

/**
 * A hugelswale (site_context.json `gardenPlan.earthworks[]`): a swale dug on contour with the
 * spoil and buried wood heaped into a mound (hugel) just downhill of it.
 * Cross-section, from uphill to downhill: swale (dip) | centreline | mound (bump).
 */
export interface Earthwork {
  id: string;
  label?: string;
  kind: 'hugelswale';
  /** Centreline between swale and mound, [x, z]. Should follow a contour. */
  points: [number, number][];
  /** Any point on the uphill side: the swale goes there. */
  uphillPoint: [number, number];
  swaleWidthM: number;
  swaleDepthM: number;
  bermWidthM: number;
  bermHeightM: number;
  /** Length over which both ends taper in, m (default 1.5). */
  endTaperM?: number;
}

export interface TerrainWithEmbankments extends HeightGrid {
  inner?: HeightGrid;
  embankments?: Embankment[];
  earthworks?: Earthwork[];
}

export function sampleGridY(grid: HeightGrid, x: number, z: number): number {
  const fx = (x - grid.minX) / grid.step;
  const fz = (z - grid.minZ) / grid.step;
  const c0 = Math.max(0, Math.min(grid.cols - 1, Math.floor(fx)));
  const r0 = Math.max(0, Math.min(grid.rows - 1, Math.floor(fz)));
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = Math.max(0, Math.min(1, fx - c0));
  const tz = Math.max(0, Math.min(1, fz - r0));
  const h00 = grid.heights[r0 * grid.cols + c0];
  const h10 = grid.heights[r0 * grid.cols + c1];
  const h01 = grid.heights[r1 * grid.cols + c0];
  const h11 = grid.heights[r1 * grid.cols + c1];
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
}

/** Raw IGN height: outer grid, inner grid where present, 12 m smooth seam. No embankments. */
export function sampleRawTerrainY(terrain: TerrainWithEmbankments, x: number, z: number): number {
  const outerY = sampleGridY(terrain, x, z);
  const inner = terrain.inner;
  if (!inner) return outerY;
  if (x <= inner.minX || x >= inner.maxX || z <= inner.minZ || z >= inner.maxZ) return outerY;
  const innerY = sampleGridY(inner, x, z);
  const edgeDist = Math.min(x - inner.minX, inner.maxX - x, z - inner.minZ, inner.maxZ - z);
  if (edgeDist >= 12) return innerY;
  const t = edgeDist / 12;
  const s = t * t * (3 - 2 * t);
  return outerY + (innerY - outerY) * s;
}

const smooth01 = (t: number): number => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

interface PolyProjection {
  /** Arc length along the polyline (can be <0 or >length past the ends), m. */
  s: number;
  /** Signed distance to the polyline; positive = high side, m. */
  offset: number;
  /** Total polyline length, m. */
  length: number;
  /** Unit normal pointing to the high side at the projected point. */
  nx: number;
  nz: number;
}

const projectionCache = new WeakMap<
  Embankment,
  { sign: number; length: number; pts: [number, number][]; rawCum: number[]; rawLength: number }
>();

/**
 * Chaikin corner-cutting (3 passes, ends kept). Without it, the nearest-segment switch at each
 * polyline bend makes the bank foot jump and leaves visible seams in the terrain.
 */
function smoothPolyline(points: [number, number][]): [number, number][] {
  let pts = points;
  for (let pass = 0; pass < 3; pass++) {
    if (pts.length < 3) return pts;
    const next: [number, number][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      if (i > 0) next.push([0.75 * ax + 0.25 * bx, 0.75 * az + 0.25 * bz]);
      if (i < pts.length - 2) next.push([0.25 * ax + 0.75 * bx, 0.25 * az + 0.75 * bz]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

function getMeta(e: Embankment) {
  let meta = projectionCache.get(e);
  if (!meta) {
    const pts = smoothPolyline(e.points);
    const hp = rawProject(pts, e.highSidePoint[0], e.highSidePoint[1]);
    const rawCum = [0];
    for (let i = 1; i < e.points.length; i++) {
      const [ax, az] = e.points[i - 1];
      const [bx, bz] = e.points[i];
      rawCum.push(rawCum[i - 1] + Math.hypot(bx - ax, bz - az));
    }
    meta = { sign: hp.cross >= 0 ? 1 : -1, length: hp.length, pts, rawCum, rawLength: rawCum[rawCum.length - 1] };
    projectionCache.set(e, meta);
  }
  return meta;
}

function rawProject(points: [number, number][], x: number, z: number) {
  let best = { d2: Infinity, s: 0, cross: 0, nx: 0, nz: 0 };
  let acc = 0;
  const last = points.length - 2;
  for (let i = 0; i <= last; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1e-9;
    const ux = dx / len;
    const uz = dz / len;
    let t = (x - ax) * ux + (z - az) * uz;
    // Let the first/last segments extend past the ends so end tapers work.
    const tc = i === 0 && i === last ? t : i === 0 ? Math.min(t, len) : i === last ? Math.max(t, 0) : Math.max(0, Math.min(len, t));
    const px = ax + ux * tc;
    const pz = az + uz * tc;
    const d2 = (x - px) ** 2 + (z - pz) ** 2;
    if (d2 < best.d2) {
      best = { d2, s: acc + tc, cross: (x - ax) * uz - (z - az) * ux, nx: uz, nz: -ux };
    }
    acc += len;
  }
  return { ...best, length: acc };
}

const earthworkCache = new WeakMap<Earthwork, { sign: number; length: number; pts: [number, number][] }>();

function getEarthworkMeta(e: Earthwork) {
  let meta = earthworkCache.get(e);
  if (!meta) {
    const pts = smoothPolyline(e.points);
    const hp = rawProject(pts, e.uphillPoint[0], e.uphillPoint[1]);
    meta = { sign: hp.cross >= 0 ? 1 : -1, length: hp.length, pts };
    earthworkCache.set(e, meta);
  }
  return meta;
}

/** Height change of a hugelswale across its centreline at signed offset o (positive = uphill). */
export function earthworkProfile(e: Earthwork, o: number): number {
  if (o > 0 && o < e.swaleWidthM) return -e.swaleDepthM * Math.sin((Math.PI * o) / e.swaleWidthM);
  if (o <= 0 && o > -e.bermWidthM) return e.bermHeightM * Math.sin((Math.PI * -o) / e.bermWidthM);
  return 0;
}

/** Height change (m, ±) that one earthwork adds at (x, z). */
export function earthworkDelta(e: Earthwork, x: number, z: number): number {
  const meta = getEarthworkMeta(e);
  const p = rawProject(meta.pts, x, z);
  if (p.s < 0 || p.s > meta.length) return 0;
  const o = p.cross * meta.sign;
  if (o >= e.swaleWidthM || o <= -e.bermWidthM) return 0;
  const taper = e.endTaperM ?? 1.5;
  const edge = Math.min(p.s, meta.length - p.s);
  const t = taper > 0 && edge < taper ? smooth01(edge / taper) : 1;
  return earthworkProfile(e, o) * t;
}

/**
 * Grid over an earthwork in (along, across) space, for drawing it finer than the terrain mesh.
 * Returns world points [x, z] and the across offset of each (positive = uphill).
 */
export function earthworkGrid(
  e: Earthwork,
  alongStepM = 0.5,
  acrossStepM = 0.2,
  marginM = 0.6
): { cols: number; rows: number; points: [number, number][]; offsets: number[] } {
  const { pts, sign } = getEarthworkMeta(e);
  const across: number[] = [];
  for (let o = e.swaleWidthM + marginM; o > -e.bermWidthM - marginM - 1e-6; o -= acrossStepM) across.push(o);
  const points: [number, number][] = [];
  const offsets: number[] = [];
  let rows = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az) || 1e-9;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    const nx = uz * sign;
    const nz = -ux * sign;
    const ts: number[] = [];
    for (let t = 0; t < len - 1e-6; t += alongStepM) ts.push(t);
    if (i === pts.length - 2) ts.push(len);
    for (const t of ts) {
      for (const o of across) {
        points.push([ax + ux * t + nx * o, az + uz * t + nz * o]);
        offsets.push(o);
      }
      rows++;
    }
  }
  return { cols: across.length, rows, points, offsets };
}

function project(e: Embankment, x: number, z: number): PolyProjection {
  const meta = getMeta(e);
  const p = rawProject(meta.pts, x, z);
  return { s: p.s, offset: p.cross * meta.sign, length: meta.length, nx: p.nx * meta.sign, nz: p.nz * meta.sign };
}

/** Bank height at arc length s, including end tapers. */
export function embankmentHeightAt(e: Embankment, s: number, length: number): number {
  if (s < 0 || s > length) return 0;
  const taper = e.endTaperM ?? 3;
  const u = s / (length || 1);
  let h = e.heightStartM + (e.heightEndM - e.heightStartM) * u;
  const ph = e.pointHeightsM;
  if (ph && ph.length === e.points.length && ph.length >= 2) {
    // The smoothed polyline is slightly shorter than the raw one: map s by fraction of length.
    const { rawCum, rawLength } = getMeta(e);
    const sr = u * rawLength;
    let i = 1;
    while (i < rawCum.length - 1 && rawCum[i] < sr) i++;
    const seg = rawCum[i] - rawCum[i - 1] || 1e-9;
    const t = Math.max(0, Math.min(1, (sr - rawCum[i - 1]) / seg));
    h = ph[i - 1] + (ph[i] - ph[i - 1]) * t;
  }
  const edge = Math.min(s, length - s);
  return taper > 0 && edge < taper ? h * smooth01(edge / taper) : h;
}

/** 0 outside the polygon, ramping to 1 at `ramp` metres inside. */
function insideWeight(poly: [number, number][], ramp: number, x: number, z: number): number {
  let inside = false;
  let d2 = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const dx = xj - xi;
    const dz = zj - zi;
    const l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / l2));
    d2 = Math.min(d2, (x - xi - t * dx) ** 2 + (z - zi - t * dz) ** 2);
  }
  if (!inside) return 0;
  return ramp > 0 ? smooth01(Math.sqrt(d2) / ramp) : 1;
}

/** Extra lift (≥ 0) that one embankment adds at (x, z), given the raw height there. */
function embankmentLift(terrain: TerrainWithEmbankments, e: Embankment, x: number, z: number, rawY: number): number {
  const reach = e.footOffsetM + e.faceWidthM + e.terraceM + e.fadeM;
  const p = project(e, x, z);
  if (p.offset <= e.footOffsetM || p.offset >= reach) return 0;
  const h = embankmentHeightAt(e, p.s, p.length);
  if (h <= 0.001) return 0;

  // Foot of the bank: same arc position, at footOffsetM on the high side, raw ground.
  const back = p.offset - e.footOffsetM;
  const footY = sampleRawTerrainY(terrain, x - p.nx * back, z - p.nz * back);
  const targetY = footY + h;
  const deficit = targetY - rawY;
  if (deficit <= 0) return 0;

  const faceTop = e.footOffsetM + e.faceWidthM;
  const terraceEnd = faceTop + e.terraceM;
  let w: number;
  if (p.offset < faceTop) w = smooth01((p.offset - e.footOffsetM) / e.faceWidthM);
  else if (p.offset <= terraceEnd) w = 1;
  else w = 1 - smooth01((p.offset - terraceEnd) / e.fadeM);
  if (e.clipPolygon && e.clipPolygon.length >= 3 && p.offset >= faceTop) {
    // Clip behind the face only: the face itself sits on the property line by design.
    w *= insideWeight(e.clipPolygon, e.clipRampM ?? 3, x, z);
  }
  return deficit * w;
}

/** How far (m) mesh vertices are pulled onto the foot/top lines. Must exceed the longest mesh edge. */
export const EMBANKMENT_SNAP_ZONE_M = 2.7;

/** Below this bank height there is no face: no snapping, no wall, no hole in the ground. */
export const EMBANKMENT_MIN_FACE_M = 0.05;

/** Which bank line a ground-mesh vertex was snapped to (see `snapGroundVertexWithLine`). */
export const SNAP_NONE = 0;
export const SNAP_FOOT = 1;
export const SNAP_TOP = 2;

/**
 * Moves a ground-mesh vertex onto the bank's foot line or top line when it is close to the face.
 * Then no mesh triangle spans from the low side to the high side across the face, so a grid that
 * runs diagonal to the bank cannot show shards sticking out in front of it.
 * Returns the (possibly moved) [x, z] and the line it was snapped to (SNAP_NONE/FOOT/TOP).
 * Sample the height at the returned point.
 */
export function snapGroundVertexWithLine(terrain: TerrainWithEmbankments, x: number, z: number): [number, number, number] {
  const list = terrain.embankments;
  if (!list || list.length === 0) return [x, z, SNAP_NONE];
  for (const e of list) {
    const p = project(e, x, z);
    if (p.s < 0 || p.s > p.length) continue;
    if (embankmentHeightAt(e, p.s, p.length) < EMBANKMENT_MIN_FACE_M) continue;
    const foot = e.footOffsetM;
    const top = foot + e.faceWidthM;
    const o = p.offset;
    let target: number;
    let line: number;
    if (o >= foot - EMBANKMENT_SNAP_ZONE_M && o < foot + e.faceWidthM / 2) {
      target = foot;
      line = SNAP_FOOT;
    } else if (o >= foot + e.faceWidthM / 2 && o <= top + EMBANKMENT_SNAP_ZONE_M) {
      target = top;
      line = SNAP_TOP;
    } else continue;
    return [x + p.nx * (target - o), z + p.nz * (target - o), line];
  }
  return [x, z, SNAP_NONE];
}

export function snapGroundVertex(terrain: TerrainWithEmbankments, x: number, z: number): [number, number] {
  const [sx, sz] = snapGroundVertexWithLine(terrain, x, z);
  return [sx, sz];
}

/**
 * True when a ground-mesh triangle is part of a bank face (it has a vertex on the foot line AND
 * one on the top line). Ground meshes leave these out: the retaining wall draws the face, and a
 * draped photo would smear the road up the wall (its polygonOffset beats the wall's 5 cm gap).
 */
export function isEmbankmentFaceTriangle(lineA: number, lineB: number, lineC: number): boolean {
  const hasFoot = lineA === SNAP_FOOT || lineB === SNAP_FOOT || lineC === SNAP_FOOT;
  const hasTop = lineA === SNAP_TOP || lineB === SNAP_TOP || lineC === SNAP_TOP;
  return hasFoot && hasTop;
}

/** Final ground height used by everything in the scene: raw IGN terrain + embankments. */
export function sampleTerrainHeight(terrain: TerrainWithEmbankments, x: number, z: number): number {
  const rawY = sampleRawTerrainY(terrain, x, z);
  let y = rawY;
  const list = terrain.embankments;
  if (list && list.length > 0) {
    let lift = 0;
    for (const e of list) lift = Math.max(lift, embankmentLift(terrain, e, x, z, rawY));
    y += lift;
  }
  const works = terrain.earthworks;
  if (works) for (const w of works) y += earthworkDelta(w, x, z);
  return y;
}

export interface WallSample {
  /** Arc length along the polyline, m. */
  s: number;
  /** Bank height here (before comparing with existing ground), m. */
  heightM: number;
  /** Foot of the face on the low side: [x, z] and raw ground y. */
  foot: [number, number, number];
  /** Top of the face: [x, z] and final ground y (with embankments). */
  top: [number, number, number];
}

/**
 * Samples the face line of an embankment every `stepM` metres, for drawing a retaining wall.
 * Uses the same projection and heights as `sampleTerrainHeight`, so the wall and ground agree.
 */
export function sampleEmbankmentWall(terrain: TerrainWithEmbankments, e: Embankment, stepM = 1): WallSample[] {
  if (e.points.length < 2) return [];
  const { pts, sign, length: totalLength } = getMeta(e);
  const out: WallSample[] = [];
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az) || 1e-9;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    const nx = uz * sign;
    const nz = -ux * sign;
    const last = i === pts.length - 2;
    const ts: number[] = [];
    for (let t = 0; t < len - 1e-6; t += stepM) ts.push(t);
    if (last) ts.push(len);
    for (const tt of ts) {
      const s = acc + tt;
      const heightM = embankmentHeightAt(e, s, totalLength);
      const cx = ax + ux * tt;
      const cz = az + uz * tt;
      const fx = cx + nx * e.footOffsetM;
      const fz = cz + nz * e.footOffsetM;
      const topOff = e.footOffsetM + e.faceWidthM;
      const tx = cx + nx * topOff;
      const tz = cz + nz * topOff;
      out.push({
        s,
        heightM,
        foot: [fx, sampleRawTerrainY(terrain, fx, fz), fz],
        top: [tx, sampleTerrainHeight(terrain, tx, tz), tz],
      });
    }
    acc += len;
  }
  return out;
}
