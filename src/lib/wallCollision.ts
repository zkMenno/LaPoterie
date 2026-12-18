import type { HouseMeta, HouseOpening, InteriorWallSpec } from '../types';

export interface WallRect2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  kind: 'exterior' | 'interior' | 'column';
}

export interface Doorway2D {
  id: string;
  x: number;
  z: number;
  width: number;
  axis: 'x' | 'z';
  kind: 'exterior' | 'interior';
  /** True for interactive doors (hinged or pocket sliding) that open & close (excludes wide arches/patio sliders). */
  isSwinging: boolean;
  hingeEnd?: -1 | 1;
  swingSide?: -1 | 1;
  doorType?: 'hinged' | 'sliding' | 'double-garage' | 'half-glazed' | 'glass-slider' | 'french-door' | 'front-tierce';
  slideDir?: -1 | 1;
  slideMode?: 'pocket-both';
  /** Opening top (sill + height) for exterior doors; the leaf fills up to the frame head. */
  height?: number;
}

export interface HouseCollisionMap {
  houseId: number;
  rects: WallRect2D[];
  doorways: Doorway2D[];
  /** Coarse local AABB to skip collision work when walker is far away */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

interface PassableGapSpec {
  offset: number;
  width: number;
  hingeEnd?: -1 | 1;
  swingSide?: -1 | 1;
  doorType?: 'hinged' | 'sliding' | 'double-garage' | 'half-glazed' | 'glass-slider' | 'french-door' | 'front-tierce';
  slideDir?: -1 | 1;
  slideMode?: 'pocket-both';
  isOpenArch?: boolean;
  height?: number;
}

function splitWallIntoRects(
  houseId: number,
  axis: 'x' | 'z',
  fixedCoord: number,
  minC: number,
  maxC: number,
  thickness: number,
  passableGaps: PassableGapSpec[],
  kind: 'exterior' | 'interior',
  outRects: WallRect2D[],
  outDoors: Doorway2D[]
) {
  const halfT = thickness / 2;
  const sorted = [...passableGaps].sort((a, b) => a.offset - b.offset);
  let cursor = minC;

  const pushSpan = (c0: number, c1: number) => {
    if (c1 - c0 < 0.04) return;
    if (axis === 'x') {
      outRects.push({ minX: c0, maxX: c1, minZ: fixedCoord - halfT, maxZ: fixedCoord + halfT, kind });
    } else {
      outRects.push({ minX: fixedCoord - halfT, maxX: fixedCoord + halfT, minZ: c0, maxZ: c1, kind });
    }
  };

  for (const gap of sorted) {
    const g0 = Math.max(minC, gap.offset - gap.width / 2);
    const g1 = Math.min(maxC, gap.offset + gap.width / 2);
    if (g0 > cursor) pushSpan(cursor, g0);
    if (gap.doorType === 'front-tierce' && g1 - g0 >= 1.5) {
      // Tierce entrance (e.g. House 11 ZILTEN 1.80m = 0.40m fixed sidelight + 1.00m hinged door + 0.40m fixed sidelight)
      const sideW = Math.min(0.4, (g1 - g0 - 0.9) / 2);
      const d0 = g0 + sideW;
      const d1 = g1 - sideW;
      pushSpan(g0, d0);
      pushSpan(d1, g1);
      const dx = axis === 'x' ? (d0 + d1) / 2 : fixedCoord;
      const dz = axis === 'x' ? fixedCoord : (d0 + d1) / 2;
      outDoors.push({
        id: `h${houseId}-${kind}-${axis}-${dx.toFixed(2)}-${dz.toFixed(2)}`,
        x: dx,
        z: dz,
        width: d1 - d0,
        axis,
        kind,
        isSwinging: true,
        hingeEnd: gap.hingeEnd ?? -1,
        swingSide: gap.swingSide ?? 1,
        doorType: 'front-tierce',
        height: gap.height,
      });
    } else if (g1 - g0 >= 0.5) {
      const dx = axis === 'x' ? (g0 + g1) / 2 : fixedCoord;
      const dz = axis === 'x' ? fixedCoord : (g0 + g1) / 2;
      const w = g1 - g0;
      const dt = gap.doorType ?? 'hinged';
      outDoors.push({
        id: `h${houseId}-${kind}-${axis}-${dx.toFixed(2)}-${dz.toFixed(2)}`,
        x: dx,
        z: dz,
        width: w,
        axis,
        kind,
        isSwinging:
          !gap.isOpenArch &&
          (w <= 1.25 ||
            dt === 'sliding' ||
            dt === 'double-garage' ||
            dt === 'half-glazed' ||
            dt === 'glass-slider' ||
            dt === 'french-door' ||
            (kind === 'exterior' && w <= 2.0)),
        hingeEnd: gap.hingeEnd,
        swingSide: gap.swingSide,
        doorType: dt,
        slideDir: gap.slideDir,
        slideMode: gap.slideMode,
        height: gap.height,
      });
    }
    cursor = Math.max(cursor, g1);
  }
  if (cursor < maxC) pushSpan(cursor, maxC);
}

/** Fallback interior partitions matching scripts/build-houses.mjs when JSON omits interiorWalls. */
function defaultInteriorWalls(house: HouseMeta): InteriorWallSpec[] {
  const d = house.dimensions;
  if (house.id === 9) {
    const W = d?.mainWidth ?? 9.79;
    const T = d?.wallThickness ?? 0.32;
    const halfSpan = W / 2 - T;
    return [
      { axis: 'x', fixedCoord: -0.5, minC: -halfSpan, maxC: halfSpan, thickness: 0.12, doors: [{ offset: -0.3, width: 1.1 }] },
      { axis: 'z', fixedCoord: -1.3, minC: -0.5, maxC: 6.75, thickness: 0.1, doors: [{ offset: 1.8, width: 0.9 }, { offset: 3.8, width: 0.9 }] },
      { axis: 'z', fixedCoord: 0.7, minC: -0.5, maxC: 6.75, thickness: 0.1, doors: [{ offset: 1.6, width: 0.9 }, { offset: 3.5, width: 0.9 }] },
      { axis: 'x', fixedCoord: 3.1, minC: -4.65, maxC: -1.35, thickness: 0.1 },
      { axis: 'x', fixedCoord: 2.7, minC: 0.75, maxC: 4.55, thickness: 0.1 },
    ];
  }
  if (house.id === 11) {
    const BW = d?.bodyWidth ?? 18.8;
    const BX = d?.bodyOffsetX ?? -0.6;
    const BZ = d?.bodyOffsetZ ?? -1.1;
    const T = d?.wallThickness ?? 0.32;
    return [
      {
        axis: 'x',
        fixedCoord: BZ - 1.4,
        minC: BX - BW / 2 + T,
        maxC: BX + BW / 2 - T,
        thickness: 0.1,
        doors: [
          { offset: -7.6, width: 0.9 },
          { offset: -1.5, width: 1.1 },
          { offset: 7.4, width: 0.9 },
        ],
      },
      { axis: 'z', fixedCoord: 4.4, minC: BZ - 0.8, maxC: BZ + 4.4, thickness: 0.1, doors: [{ offset: 1.2, width: 2.2 }] },
      { axis: 'z', fixedCoord: -5.6, minC: BZ - 3.3, maxC: BZ + 4.3, thickness: 0.1, doors: [{ offset: 0.0, width: 0.9 }, { offset: 2.2, width: 1.2 }] },
    ];
  }
  return [];
}

/** Build the 2D collision rectangles & doorway list in house-local meters. */
export function buildHouseCollisionMap(house: HouseMeta): HouseCollisionMap {
  const rects: WallRect2D[] = [];
  const doorways: Doorway2D[] = [];
  const d = house.dimensions;
  const ops: HouseOpening[] = house.openings ?? [];
  const inwardSwingForWall = (wall: HouseOpening['wall']): -1 | 1 =>
    wall === 'west' || wall === 'north' ? 1 : -1;
  const passableByWall = (wall: HouseOpening['wall']): PassableGapSpec[] =>
    ops
      // A window is never a doorway, even at floor level (House 11's 0.60 x 2.15 m "V.R.Elec 60/2.15"
      // full-height windows were becoming interactive door leaves that covered the glass).
      .filter((o) => o.wall === wall && o.kind !== 'window' && o.sill <= 0.05 && o.width >= 0.55)
      .map((o) => ({
        offset: o.offset,
        width: o.width,
        hingeEnd: o.hingeEnd,
        swingSide: o.swingSide ?? inwardSwingForWall(wall),
        doorType:
          o.doorType ??
          (o.kind === 'slider' ? 'glass-slider' : o.kind === 'door' ? 'french-door' : undefined),
        slideDir: o.slideDir,
        slideMode: o.slideMode,
        height: o.sill + o.height,
      }));

  if (house.id === 9) {
    const W = d?.mainWidth ?? 9.79;
    const D = d?.mainDepth ?? 14.24;
    const T = d?.wallThickness ?? 0.32;
    splitWallIntoRects(house.id, 'z', W / 2 - T / 2, -D / 2, D / 2, T, passableByWall('east'), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'z', -W / 2 + T / 2, -D / 2, D / 2, T, passableByWall('west'), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'x', -D / 2 + T / 2, -W / 2, W / 2, T, passableByWall('north'), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'x', D / 2 - T / 2, -W / 2, W / 2, T, passableByWall('south'), 'exterior', rects, doorways);

    // Atelier wing walls (2.8m custom wood double garage doors on front +Z wall + 0.9m PS-oculus service door on rear -Z wall)
    const at = d?.atelier ?? { width: 6.68, depth: 5.05, offsetZ: -4.595, eaveHeight: 2.75, ridgeHeight: 3.85 };
    const ax = -W / 2 - at.width / 2;
    const az = at.offsetZ;
    const atMinX = ax - at.width / 2;
    const atMaxX = ax + at.width / 2;
    const TA = at.wallThicknessNS ?? T;
    const TAW = at.wallThicknessW ?? T;
    const garageDoorOffset = atMinX + 0.84 + 2.8 / 2; // -9.335 (matches scripts/build-houses.mjs)
    const rearDoorOffset = atMaxX - 1.5 - 0.45; // -6.845 (matches scripts/build-houses.mjs)
    splitWallIntoRects(
      house.id,
      'x',
      az - at.depth / 2 + TA / 2,
      atMinX,
      atMaxX,
      TA,
      [{ offset: rearDoorOffset, width: 0.9, doorType: 'half-glazed', hingeEnd: 1, swingSide: 1 }],
      'exterior',
      rects,
      doorways
    );
    splitWallIntoRects(house.id, 'z', atMinX + TAW / 2, az - at.depth / 2, az + at.depth / 2, TAW, [], 'exterior', rects, doorways);
    splitWallIntoRects(
      house.id,
      'x',
      az + at.depth / 2 - TA / 2,
      atMinX,
      atMaxX,
      TA,
      [{ offset: garageDoorOffset, width: 2.8, doorType: 'double-garage', swingSide: 1 }],
      'exterior',
      rects,
      doorways
    );
  } else if (house.id === 11) {
    const TW = d?.totalWidth ?? 23.68;
    const TD = d?.totalDepth ?? 15.98;
    const T = d?.wallThickness ?? 0.34;
    const extMinX = -TW / 2 + 1.5;
    const extMaxX = TW / 2 - 1.5;
    const southStepX = extMinX + 8.48;
    const northStepX = extMaxX - 5.08;
    const southMainZ = TD / 2 - 3.6;
    const southBayZ = TD / 2 - 1.5;
    const northMainZ = -TD / 2 + 3.1;
    const northTechZ = -TD / 2 + 1.5;

    const southOps = passableByWall('south');
    const northOps = passableByWall('north');
    splitWallIntoRects(house.id, 'x', southBayZ - T / 2, extMinX, southStepX, T, southOps.filter((o) => o.offset < southStepX), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'x', southMainZ - T / 2, southStepX - T, extMaxX, T, southOps.filter((o) => o.offset >= southStepX), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'z', southStepX - T / 2, southMainZ - T, southBayZ, T, [], 'exterior', rects, doorways);

    splitWallIntoRects(house.id, 'x', northMainZ + T / 2, extMinX, northStepX + T, T, northOps.filter((o) => o.offset < northStepX), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'x', northTechZ + T / 2, northStepX, extMaxX, T, northOps.filter((o) => o.offset >= northStepX), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'z', northStepX + T / 2, northTechZ, northMainZ + T, T, [], 'exterior', rects, doorways);

    splitWallIntoRects(house.id, 'z', extMinX + T / 2, northMainZ, southBayZ, T, passableByWall('west'), 'exterior', rects, doorways);
    splitWallIntoRects(house.id, 'z', extMaxX - T / 2, northTechZ, southMainZ, T, passableByWall('east'), 'exterior', rects, doorways);
  }

  const intWalls = house.interiorWalls ?? defaultInteriorWalls(house);
  for (const w of intWalls) {
    splitWallIntoRects(
      house.id,
      w.axis,
      w.fixedCoord,
      w.minC,
      w.maxC,
      w.thickness,
      w.doors ?? [],
      'interior',
      rects,
      doorways
    );
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.minX);
    maxX = Math.max(maxX, r.maxX);
    minZ = Math.min(minZ, r.minZ);
    maxZ = Math.max(maxZ, r.maxZ);
  }
  if (!Number.isFinite(minX)) {
    minX = maxX = minZ = maxZ = 0;
  }

  return {
    houseId: house.id,
    rects,
    doorways,
    bounds: { minX: minX - 1.5, maxX: maxX + 1.5, minZ: minZ - 1.5, maxZ: maxZ + 1.5 },
  };
}

/**
 * Push a 2D circle (px, pz, radius) out of an axis-aligned rectangle.
 * Returns updated coordinates with smooth sliding along wall faces.
 */
function pushCircleOutOfRect(
  px: number,
  pz: number,
  radius: number,
  rect: WallRect2D
): [number, number, boolean] {
  const closestX = Math.max(rect.minX, Math.min(px, rect.maxX));
  const closestZ = Math.max(rect.minZ, Math.min(pz, rect.maxZ));
  const dx = px - closestX;
  const dz = pz - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) {
    return [px, pz, false];
  }

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    return [px + (dx / dist) * push, pz + (dz / dist) * push, true];
  }

  // Center is inside the rectangle — push out via the shallowest edge
  const toLeft = px - rect.minX;
  const toRight = rect.maxX - px;
  const toTop = pz - rect.minZ;
  const toBottom = rect.maxZ - pz;
  const minPen = Math.min(toLeft, toRight, toTop, toBottom);
  if (minPen === toLeft) return [rect.minX - radius, pz, true];
  if (minPen === toRight) return [rect.maxX + radius, pz, true];
  if (minPen === toTop) return [px, rect.minZ - radius, true];
  return [px, rect.maxZ + radius, true];
}

/** Convert world XZ into house-local XZ (matches Three.js Y-rotation convention). */
export function worldXZToHouseLocal(house: HouseMeta, wx: number, wz: number): [number, number] {
  const dx = wx - house.placement.x;
  const dz = wz - house.placement.z;
  const rad = (house.placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [dx * cos - dz * sin, dx * sin + dz * cos];
}

/** Convert house-local XZ back to world XZ. */
export function houseLocalXZToWorld(house: HouseMeta, lx: number, lz: number): [number, number] {
  const rad = (house.placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    house.placement.x + lx * cos + lz * sin,
    house.placement.z - lx * sin + lz * cos,
  ];
}

/**
 * Local and world XZ coordinates for standing ~10 m in front of a house's main front door
 * looking straight toward it in Walkthrough mode.
 */
export function getHouseFrontDoorPoints(house: HouseMeta): {
  doorLocal: [number, number];
  camLocal: [number, number];
  doorWorld: [number, number];
  camWorld: [number, number];
  distanceM: number;
} {
  // House 9: Entrée west door at (-4.9, -1.4); stand 10m out on the arrival driveway apron clear of the Atelier wing.
  // House 11: Red Provençal west door at (-10.34, z=entryOffset, 5.0 per Plan RDC A3_12); stand 10m straight out along -X.
  const h11EntryZ =
    house.id === 11
      ? (house.openings?.find((o) => o.wall === 'west' && o.kind === 'entry')?.offset ?? 5.0)
      : 5.0;
  const doorLocal: [number, number] = house.id === 9 ? [-4.9, -1.4] : [-10.34, h11EntryZ];
  const camLocal: [number, number] = house.id === 9 ? [-14.1, 2.6] : [-20.34, h11EntryZ];
  const doorWorld = houseLocalXZToWorld(house, doorLocal[0], doorLocal[1]);
  const camWorld = houseLocalXZToWorld(house, camLocal[0], camLocal[1]);
  const distanceM = Math.hypot(camWorld[0] - doorWorld[0], camWorld[1] - doorWorld[1]);
  return { doorLocal, camLocal, doorWorld, camWorld, distanceM };
}

/**
 * Resolve player movement against all house walls with smooth sliding and doorway passage.
 * When `ghostMode` is true, returns the target position directly without wall checks.
 */
export function resolveWorldWalkCollision(
  nextX: number,
  nextZ: number,
  houses: HouseMeta[],
  collisionMaps: Map<number, HouseCollisionMap>,
  options: { playerRadius?: number; ghostMode?: boolean; closedDoorIds?: ReadonlySet<string> } = {}
): { x: number; z: number; collided: boolean } {
  if (options.ghostMode) {
    return { x: nextX, z: nextZ, collided: false };
  }

  const radius = options.playerRadius ?? 0.25;
  const closedDoorIds = options.closedDoorIds;
  let wx = nextX;
  let wz = nextZ;
  let collided = false;

  for (const house of houses) {
    const map = collisionMaps.get(house.id);
    if (!map) continue;

    let [lx, lz] = worldXZToHouseLocal(house, wx, wz);
    if (
      lx < map.bounds.minX ||
      lx > map.bounds.maxX ||
      lz < map.bounds.minZ ||
      lz > map.bounds.maxZ
    ) {
      continue;
    }

    // Two solver passes resolve corner intersections cleanly without jitter
    let houseHit = false;
    for (let pass = 0; pass < 2; pass++) {
      let passHit = false;
      for (const rect of map.rects) {
        const [nx, nz, hit] = pushCircleOutOfRect(lx, lz, radius, rect);
        if (hit) {
          lx = nx;
          lz = nz;
          passHit = true;
          houseHit = true;
        }
      }
      if (closedDoorIds && closedDoorIds.size > 0) {
        for (const door of map.doorways) {
          if (!door.isSwinging || !closedDoorIds.has(door.id)) continue;
          const halfW = door.width / 2;
          const halfT = 0.06;
          const dRect: WallRect2D =
            door.axis === 'x'
              ? { minX: door.x - halfW, maxX: door.x + halfW, minZ: door.z - halfT, maxZ: door.z + halfT, kind: door.kind }
              : { minX: door.x - halfT, maxX: door.x + halfT, minZ: door.z - halfW, maxZ: door.z + halfW, kind: door.kind };
          const [nx, nz, hit] = pushCircleOutOfRect(lx, lz, radius, dRect);
          if (hit) {
            lx = nx;
            lz = nz;
            passHit = true;
            houseHit = true;
          }
        }
      }
      if (!passHit) break;
    }

    if (houseHit) {
      [wx, wz] = houseLocalXZToWorld(house, lx, lz);
      collided = true;
    }
  }

  return { x: wx, z: wz, collided };
}

/**
 * Find the interactive door the walker is aiming at (Skyrim-style): the ray from the eye through the screen centre
 * must hit the door opening itself (its width plus a small margin, floor to head), within maxDist metres, and the
 * door face must be visible (not behind a wall). Doors beside or behind the walker, or only "near" the aim, are
 * never offered. lookDir is the horizontal view direction ([fx, fz], world XZ); aim adds the view pitch (radians,
 * + = up) and eye height above the floor. Without lookDir (no aim at all) the nearest visible door is returned.
 */
export function findNearestDoorway(
  wx: number,
  wz: number,
  houses: HouseMeta[],
  collisionMaps: Map<number, HouseCollisionMap>,
  maxDist = 2.4,
  lookDir?: [number, number],
  aim: { pitch?: number; eyeHeight?: number } = {}
): { door: Doorway2D; houseId: number; dist: number } | null {
  const pitch = aim.pitch ?? 0;
  const eyeH = aim.eyeHeight ?? 1.6;
  const cosP = Math.cos(pitch);
  const dirY = Math.sin(pitch);
  const AIM_MARGIN = 0.06; // a few cm past the jambs still counts (the frame)
  let best: { door: Doorway2D; houseId: number; dist: number; score: number } | null = null;
  for (const house of houses) {
    const map = collisionMaps.get(house.id);
    if (!map) continue;
    const [lx, lz] = worldXZToHouseLocal(house, wx, wz);
    if (
      lx < map.bounds.minX - maxDist ||
      lx > map.bounds.maxX + maxDist ||
      lz < map.bounds.minZ - maxDist ||
      lz > map.bounds.maxZ + maxDist
    ) {
      continue;
    }

    let localLookX = 0;
    let localLookZ = 0;
    let hasLook = false;
    if (lookDir) {
      const [lx2, lz2] = worldXZToHouseLocal(house, wx + lookDir[0], wz + lookDir[1]);
      const len = Math.hypot(lx2 - lx, lz2 - lz);
      if (len > 0.001) {
        localLookX = (lx2 - lx) / len;
        localLookZ = (lz2 - lz) / len;
        hasLook = true;
      }
    }

    for (const door of map.doorways) {
      if (!door.isSwinging) continue;
      const doorTop = door.height ?? 2.04;
      if (!hasLook) {
        const dist = Math.hypot(door.x - lx, door.z - lz);
        if (dist > maxDist) continue;
        if (!doorFaceVisible(map.rects, lx, lz, door, door.x, door.z)) continue;
        if (!best || dist < best.score) best = { door, houseId: house.id, dist, score: dist };
        continue;
      }
      // 3D ray (house-local) vs the door opening: a vertical rectangle in the wall plane.
      const rx = localLookX * cosP;
      const rz = localLookZ * cosP;
      const perpDir = door.axis === 'x' ? rz : rx; // ray component across the wall
      if (Math.abs(perpDir) < 1e-4) continue; // looking along the wall
      const t = door.axis === 'x' ? (door.z - lz) / rz : (door.x - lx) / rx;
      if (t < 0) continue; // door plane is behind the view
      const horiz = t * cosP;
      if (horiz > maxDist) continue;
      const hitAlong = door.axis === 'x' ? lx + t * rx : lz + t * rz;
      const doorAlong = door.axis === 'x' ? door.x : door.z;
      if (Math.abs(hitAlong - doorAlong) > door.width / 2 + AIM_MARGIN) continue;
      const hitY = eyeH + t * dirY;
      if (hitY < -0.05 || hitY > doorTop + AIM_MARGIN) continue;
      const hitX = door.axis === 'x' ? hitAlong : door.x;
      const hitZ = door.axis === 'x' ? door.z : hitAlong;
      // Never target a door through a wall: the line from the walker to the aimed point must be clear.
      if (!doorFaceVisible(map.rects, lx, lz, door, hitX, hitZ)) continue;
      const score = t;
      if (!best || score < best.score) {
        best = { door, houseId: house.id, dist: Math.hypot(hitX - lx, hitZ - lz), score };
      }
    }
  }
  return best ? { door: best.door, houseId: best.houseId, dist: best.dist } : null;
}

/**
 * True when no wall of any house lies on the straight line between two world XZ points (walk aim at a window:
 * a window behind a wall is never offered). Uses the same wall rects as walk collision.
 */
export function worldSegmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  houses: HouseMeta[],
  collisionMaps: Map<number, HouseCollisionMap>
): boolean {
  for (const house of houses) {
    const map = collisionMaps.get(house.id);
    if (!map) continue;
    const [la, lza] = worldXZToHouseLocal(house, ax, az);
    const [lb, lzb] = worldXZToHouseLocal(house, bx, bz);
    if (map.rects.some((r) => segmentHitsRect(la, lza, lb, lzb, r))) return false;
  }
  return true;
}

/** Segment (ax,az)→(bx,bz) against an AABB (slab test), with the box shrunk by 1 cm so grazing a wall end does not count. */
function segmentHitsRect(ax: number, az: number, bx: number, bz: number, r: WallRect2D): boolean {
  const e = 0.01;
  const minX = r.minX + e, maxX = r.maxX - e, minZ = r.minZ + e, maxZ = r.maxZ - e;
  if (minX >= maxX || minZ >= maxZ) return false;
  let t0 = 0;
  let t1 = 1;
  const d = [bx - ax, bz - az];
  const o = [ax, az];
  const lo = [minX, minZ];
  const hi = [maxX, maxZ];
  for (let i = 0; i < 2; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < lo[i] || o[i] > hi[i]) return false;
      continue;
    }
    let ta = (lo[i] - o[i]) / d[i];
    let tb = (hi[i] - o[i]) / d[i];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * True when the walker at (lx,lz) can see the near face of `door`: the line to a point 0.25 m in front of the
 * door plane (on the walker's side) crosses no wall rect. Stops the prompt picking a door behind a wall.
 */
function doorFaceVisible(rects: WallRect2D[], lx: number, lz: number, door: Doorway2D, tx: number, tz: number): boolean {
  const off = 0.25;
  let fx = tx;
  let fz = tz;
  if (door.axis === 'x') {
    const side = Math.sign(lz - door.z) || 1;
    fz = door.z + side * Math.min(off, Math.abs(lz - door.z));
  } else {
    const side = Math.sign(lx - door.x) || 1;
    fx = door.x + side * Math.min(off, Math.abs(lx - door.x));
  }
  return !rects.some((r) => segmentHitsRect(lx, lz, fx, fz, r));
}

/**
 * Name of the room on the far side of a doorway, seen from the walker (for the "<ROOM> · Open" prompt).
 * Probes 0.6 m beyond the door plane, away from the walker. An exterior door with no room beyond reads
 * 'Outside'; an interior door into an unnamed space (corridor) returns '' so the prompt shows no name.
 */
export function doorDestinationLabel(
  door: Doorway2D,
  houseId: number,
  wx: number,
  wz: number,
  houses: HouseMeta[]
): string {
  const house = houses.find((h) => h.id === houseId);
  if (!house) return '';
  const [lx, lz] = worldXZToHouseLocal(house, wx, wz);
  const side = door.axis === 'x' ? Math.sign(lz - door.z) || 1 : Math.sign(lx - door.x) || 1;
  const px = door.axis === 'x' ? door.x : door.x - side * 0.6;
  const pz = door.axis === 'x' ? door.z - side * 0.6 : door.z;
  const room =
    house.rooms.find((r) => !r.id.includes('terras') && px >= r.bounds[0] && px <= r.bounds[2] && pz >= r.bounds[1] && pz <= r.bounds[3]) ??
    null;
  if (room) return room.name;
  return door.kind === 'exterior' ? 'Outside' : '';
}

/** Identify which house & room the walker is currently inside (or null if in the garden). */
export function locateWalkerRoom(
  wx: number,
  wz: number,
  houses: HouseMeta[]
): { houseId: number; roomName: string; isTerrace: boolean } | null {
  for (const house of houses) {
    const [lx, lz] = worldXZToHouseLocal(house, wx, wz);
    const interior = house.rooms.filter((r) => !r.id.includes('terras'));
    const terraces = house.rooms.filter((r) => r.id.includes('terras'));
    for (const r of [...interior, ...terraces]) {
      const [minX, minZ, maxX, maxZ] = r.bounds;
      if (lx >= minX && lx <= maxX && lz >= minZ && lz <= maxZ) {
        return {
          houseId: house.id,
          roomName: r.name,
          isTerrace: r.id.includes('terras'),
        };
      }
    }
  }
  return null;
}

/**
 * Interactive doorways whose passage zone contains the walker: within `perp` metres of the door
 * plane and within the door width (+ `alongPad`) along it. Used for auto-opening doors.
 */
export function doorwaysNear(
  wx: number,
  wz: number,
  houses: HouseMeta[],
  collisionMaps: Map<number, HouseCollisionMap>,
  perp: number,
  alongPad = 0.2,
  heading?: [number, number]
): Set<string> {
  const ids = new Set<string>();
  for (const house of houses) {
    const map = collisionMaps.get(house.id);
    if (!map) continue;
    const [lx, lz] = worldXZToHouseLocal(house, wx, wz);
    let hx = 0;
    let hz = 0;
    if (heading) {
      const [lx2, lz2] = worldXZToHouseLocal(house, wx + heading[0], wz + heading[1]);
      const len = Math.hypot(lx2 - lx, lz2 - lz);
      if (len > 1e-6) {
        hx = (lx2 - lx) / len;
        hz = (lz2 - lz) / len;
      }
    }
    for (const door of map.doorways) {
      if (!door.isSwinging) continue;
      const along = door.axis === 'x' ? Math.abs(lx - door.x) : Math.abs(lz - door.z);
      const offset = door.axis === 'x' ? lz - door.z : lx - door.x; // signed distance to the door plane
      const across = Math.abs(offset);
      if (across > perp || along > door.width / 2 + alongPad) continue;
      if (heading && across > 0.35) {
        // Only when heading at the door (not walking past it along a corridor)
        const towards = -(door.axis === 'x' ? hz : hx) * Math.sign(offset);
        if (towards < 0.5) continue;
      }
      ids.add(door.id);
    }
  }
  return ids;
}

export interface AutoDoorState {
  /** Doors this logic opened; it closes them again when the walker leaves. */
  auto: Set<string>;
  /** Doors the user closed by hand while near them; not auto-opened until the walker leaves. */
  suppressed: Set<string>;
}

/**
 * One frame of auto-open: open closed doors the walker moves into (`nearIds`), close the ones it
 * opened once the walker is outside the larger `keepIds` zone. Manual opens stay open.
 */
export function stepAutoDoors(
  state: AutoDoorState,
  nearIds: ReadonlySet<string>,
  keepIds: ReadonlySet<string>,
  openIds: ReadonlySet<string>,
  moved: boolean
): { open: string[]; close: string[] } {
  const open: string[] = [];
  const close: string[] = [];
  for (const id of state.suppressed) if (!keepIds.has(id)) state.suppressed.delete(id);
  for (const id of state.auto) {
    if (!openIds.has(id)) state.auto.delete(id); // closed by hand or elsewhere
    else if (!keepIds.has(id)) {
      close.push(id);
      state.auto.delete(id);
    }
  }
  if (moved) {
    for (const id of nearIds) {
      if (openIds.has(id) || state.suppressed.has(id)) continue;
      open.push(id);
      state.auto.add(id);
    }
  }
  return { open, close };
}

/** Record a manual toggle so auto-open respects it. `wasOpen` is the state before the toggle. */
export function noteManualDoorToggle(state: AutoDoorState, id: string, wasOpen: boolean): void {
  state.auto.delete(id); // a door the user touched is theirs now
  if (wasOpen) state.suppressed.add(id);
  else state.suppressed.delete(id);
}
