import type { HouseMeta, PlacedItem, RoomMeta } from '../types';
import { buildHouseCollisionMap, type WallRect2D } from './wallCollision.ts';

export const FLOOR_TOP_Y = 0.04;
export const GRID_STEP_M = 0.1; // 10 cm grid
export const MAGNET_THRESHOLD_M = 0.2; // 20 cm wall & adjacent furniture magnetic snap
export const WALL_CLEARANCE_GAP_M = 0.02;
export const ROTATION_STEPS_DEG = [15, 45, 90] as const;

export type RotationStepDeg = (typeof ROTATION_STEPS_DEG)[number];

export interface ClearanceBadge {
  direction: 'north' | 'south' | 'west' | 'east';
  distanceCm: number;
  targetLabel: string;
  targetKind: 'wall' | 'furniture';
  from: [number, number, number];
  to: [number, number, number];
  mid: [number, number, number];
}

export interface ProFloorSnapResult {
  x: number;
  y: number;
  z: number;
  snappedTo: string | null;
  snappedX: boolean;
  snappedZ: boolean;
  gridSnappedX: boolean;
  gridSnappedZ: boolean;
  room: RoomMeta | null;
  clearances: ClearanceBadge[];
  /** True when the position was pushed out of a wall (items never end up inside walls). */
  pushedFromWall: boolean;
  /** Names of other floor items this footprint overlaps (allowed, but shown as a warning). */
  overlaps: string[];
}

/** Half extents (m) of an item's footprint after rotation about Y (axis-aligned box around the rotated rectangle). */
export function footprintHalfExtents(item: { widthCm: number; depthCm: number; rotationY: number }): { hx: number; hz: number } {
  const w = item.widthCm / 100;
  const d = item.depthCm / 100;
  const c = Math.abs(Math.cos(item.rotationY));
  const s = Math.abs(Math.sin(item.rotationY));
  return { hx: (c * w + s * d) / 2, hz: (s * w + c * d) / 2 };
}

const wallRectCache = new WeakMap<HouseMeta, WallRect2D[]>();
function wallRectsFor(house: HouseMeta): WallRect2D[] {
  let rects = wallRectCache.get(house);
  if (!rects) {
    // The same wall list as walk collision (house JSON exterior + interior walls); door openings are gaps.
    rects = buildHouseCollisionMap(house).rects;
    wallRectCache.set(house, rects);
  }
  return rects;
}

/**
 * Push a floor item's footprint out of every wall it cuts into (Menno 16/12: items dragged into a wall got lost).
 * Each overlap is resolved along its shallowest axis; a few passes handle corners. Doorways are gaps, so an item
 * can still be carried through a door. An item bigger than its room keeps its last position.
 */
export function pushOutOfWalls(
  house: HouseMeta,
  x: number,
  z: number,
  item: { widthCm: number; depthCm: number; rotationY: number }
): { x: number; z: number; pushed: boolean } {
  const { hx, hz } = footprintHalfExtents(item);
  const gap = 0.002;
  let px = x;
  let pz = z;
  let pushed = false;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const r of wallRectsFor(house)) {
      const ox = Math.min(px + hx, r.maxX) - Math.max(px - hx, r.minX);
      const oz = Math.min(pz + hz, r.maxZ) - Math.max(pz - hz, r.minZ);
      if (ox <= 0.0005 || oz <= 0.0005) continue;
      if (ox < oz) {
        px += px < (r.minX + r.maxX) / 2 ? -(ox + gap) : ox + gap;
      } else {
        pz += pz < (r.minZ + r.maxZ) / 2 ? -(oz + gap) : oz + gap;
      }
      moved = true;
      pushed = true;
    }
    if (!moved) break;
  }
  return { x: px, z: pz, pushed };
}

/** Other floor items whose footprints overlap this one by more than 1 cm (stacked items such as a monitor on a desk excluded). */
export function findFurnitureOverlaps(
  x: number,
  z: number,
  item: { id?: number; widthCm: number; depthCm: number; rotationY: number },
  others: PlacedItem[]
): string[] {
  const a = footprintHalfExtents(item);
  const names: string[] = [];
  for (const o of others) {
    if (o.id === item.id || o.mountType !== 'floor' || o.isPlanar || o.y > 0.1) continue;
    const b = footprintHalfExtents(o);
    const ox = Math.min(x + a.hx, o.x + b.hx) - Math.max(x - a.hx, o.x - b.hx);
    const oz = Math.min(z + a.hz, o.z + b.hz) - Math.max(z - a.hz, o.z - b.hz);
    if (ox > 0.01 && oz > 0.01) names.push(o.name);
  }
  return names;
}

export interface MeasurementPoint {
  x: number;
  y: number;
  z: number;
}

export interface MeasurementLine {
  id: string;
  start: MeasurementPoint;
  end: MeasurementPoint;
}

export interface MeasurementMetrics {
  distanceM: number;
  distanceCm: number;
  horizontalM: number;
  dxM: number;
  dyM: number;
  dzM: number;
  absDxM: number;
  absDyM: number;
  absDzM: number;
  midpoint: MeasurementPoint;
  formattedDistance: string;
  formattedDelta: string;
}

/** Snap a meter coordinate to the nearest grid increment (default 10cm = 0.10m). */
export function snapToGrid(valueM: number, gridStepM = GRID_STEP_M): number {
  if (!Number.isFinite(valueM) || gridStepM <= 0) return valueM;
  return Number((Math.round(valueM / gridStepM) * gridStepM).toFixed(4));
}

/** Oriented AABB half-extents in house-local XZ meters. */
export function getFootprintHalfExtents(
  widthCm: number,
  depthCm: number,
  rotationY: number
): { hx: number; hz: number } {
  const w = widthCm / 100;
  const d = depthCm / 100;
  const c = Math.abs(Math.cos(rotationY));
  const s = Math.abs(Math.sin(rotationY));
  return {
    hx: (c * w + s * d) / 2,
    hz: (s * w + c * d) / 2,
  };
}

/** Rotate an angle by a 15° / 45° / 90° increment and snap cleanly to that step. */
export function rotateByStep(
  currentRad: number,
  stepDeg: RotationStepDeg,
  direction: 1 | -1 = 1
): number {
  const stepRad = (stepDeg * Math.PI) / 180;
  const next = currentRad + direction * stepRad;
  const snapped = Math.round(next / stepRad) * stepRad;
  // Normalize into (-PI, PI]
  let norm = ((snapped + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  if (Math.abs(norm + Math.PI) < 1e-6) norm = Math.PI;
  return Number(norm.toFixed(4));
}

/** Find the room containing (lx, lz), prioritizing interior rooms over wrap-around terraces. */
export function findRoomForPointLocal(house: HouseMeta, lx: number, lz: number): RoomMeta | null {
  const interior = house.rooms.filter((r) => !r.id.includes('terras'));
  const terraces = house.rooms.filter((r) => r.id.includes('terras'));
  for (const r of [...interior, ...terraces]) {
    const [minX, minZ, maxX, maxZ] = r.bounds;
    if (lx >= minX && lx <= maxX && lz >= minZ && lz <= maxZ) {
      return r;
    }
  }
  return null;
}

/**
 * Outdoor reach beyond the rooms' union: the open decks (House 9 rear deck 3.3 m, pool deck 6.5 m) and the garden
 * near the house. Room bounds alone made the edge of the covered terrace an "invisible wall" (Menno 16/12).
 * Walls still push items out (pushOutOfWalls).
 */
export const OUTDOOR_PLACEMENT_MARGIN_M = 8;

/** Clamp local XZ to the house's footprint plus an outdoor margin, so items cannot be dragged off into nowhere. */
export function clampToHouseBoundsLocal(
  house: HouseMeta,
  lx: number,
  lz: number
): { x: number; z: number } {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const r of house.rooms) {
    minX = Math.min(minX, r.bounds[0]);
    minZ = Math.min(minZ, r.bounds[1]);
    maxX = Math.max(maxX, r.bounds[2]);
    maxZ = Math.max(maxZ, r.bounds[3]);
  }
  if (!Number.isFinite(minX)) return { x: lx, z: lz };
  return {
    x: Math.max(minX - OUTDOOR_PLACEMENT_MARGIN_M, Math.min(maxX + OUTDOOR_PLACEMENT_MARGIN_M, lx)),
    z: Math.max(minZ - OUTDOOR_PLACEMENT_MARGIN_M, Math.min(maxZ + OUTDOOR_PLACEMENT_MARGIN_M, lz)),
  };
}

/**
 * Compute live clearance distances (in cm) from a floor item's oriented bounding box
 * to the nearest room wall or adjacent furniture obstacle in all 4 cardinal directions.
 */
export function computeClearances(
  house: HouseMeta,
  x: number,
  z: number,
  item: { id?: number; widthCm: number; depthCm: number; rotationY: number },
  otherItems: PlacedItem[]
): ClearanceBadge[] {
  const { hx, hz } = getFootprintHalfExtents(item.widthCm, item.depthCm, item.rotationY);
  const itemMinX = x - hx;
  const itemMaxX = x + hx;
  const itemMinZ = z - hz;
  const itemMaxZ = z + hz;
  const badgeY = FLOOR_TOP_Y + 0.06;

  const room = findRoomForPointLocal(house, x, z);

  // Initialize best candidate per direction with room walls (if inside a room)
  interface DirCandidate {
    distM: number;
    targetCoord: number;
    targetLabel: string;
    targetKind: 'wall' | 'furniture';
  }

  let west: DirCandidate | null = null;
  let east: DirCandidate | null = null;
  let north: DirCandidate | null = null;
  let south: DirCandidate | null = null;

  if (room) {
    const [rMinX, rMinZ, rMaxX, rMaxZ] = room.bounds;
    west = {
      distM: Math.max(0, itemMinX - rMinX),
      targetCoord: rMinX,
      targetLabel: 'West wall',
      targetKind: 'wall',
    };
    east = {
      distM: Math.max(0, rMaxX - itemMaxX),
      targetCoord: rMaxX,
      targetLabel: 'East wall',
      targetKind: 'wall',
    };
    north = {
      distM: Math.max(0, itemMinZ - rMinZ),
      targetCoord: rMinZ,
      targetLabel: 'North wall',
      targetKind: 'wall',
    };
    south = {
      distM: Math.max(0, rMaxZ - itemMaxZ),
      targetCoord: rMaxZ,
      targetLabel: 'South wall',
      targetKind: 'wall',
    };
  }

  // Check adjacent non-planar floor furniture in the same house
  for (const o of otherItems) {
    if (o.id === item.id || o.mountType !== 'floor' || o.isPlanar) continue;
    const { hx: ohx, hz: ohz } = getFootprintHalfExtents(o.widthCm, o.depthCm, o.rotationY);
    const oMinX = o.x - ohx;
    const oMaxX = o.x + ohx;
    const oMinZ = o.z - ohz;
    const oMaxZ = o.z + ohz;

    // Z projection overlap -> check West / East clearance
    const overlapsZ = itemMaxZ > oMinZ + 0.02 && itemMinZ < oMaxZ - 0.02;
    if (overlapsZ) {
      if (oMaxX <= itemMinX + 0.01) {
        const distM = Math.max(0, itemMinX - oMaxX);
        if (!west || distM < west.distM) {
          west = { distM, targetCoord: oMaxX, targetLabel: o.name, targetKind: 'furniture' };
        }
      } else if (oMinX >= itemMaxX - 0.01) {
        const distM = Math.max(0, oMinX - itemMaxX);
        if (!east || distM < east.distM) {
          east = { distM, targetCoord: oMinX, targetLabel: o.name, targetKind: 'furniture' };
        }
      }
    }

    // X projection overlap -> check North / South clearance
    const overlapsX = itemMaxX > oMinX + 0.02 && itemMinX < oMaxX - 0.02;
    if (overlapsX) {
      if (oMaxZ <= itemMinZ + 0.01) {
        const distM = Math.max(0, itemMinZ - oMaxZ);
        if (!north || distM < north.distM) {
          north = { distM, targetCoord: oMaxZ, targetLabel: o.name, targetKind: 'furniture' };
        }
      } else if (oMinZ >= itemMaxZ - 0.01) {
        const distM = Math.max(0, oMinZ - itemMaxZ);
        if (!south || distM < south.distM) {
          south = { distM, targetCoord: oMinZ, targetLabel: o.name, targetKind: 'furniture' };
        }
      }
    }
  }

  const badges: ClearanceBadge[] = [];

  if (west) {
    badges.push({
      direction: 'west',
      distanceCm: Math.round(west.distM * 100),
      targetLabel: west.targetLabel,
      targetKind: west.targetKind,
      from: [itemMinX, badgeY, z],
      to: [west.targetCoord, badgeY, z],
      mid: [(itemMinX + west.targetCoord) / 2, badgeY, z],
    });
  }
  if (east) {
    badges.push({
      direction: 'east',
      distanceCm: Math.round(east.distM * 100),
      targetLabel: east.targetLabel,
      targetKind: east.targetKind,
      from: [itemMaxX, badgeY, z],
      to: [east.targetCoord, badgeY, z],
      mid: [(itemMaxX + east.targetCoord) / 2, badgeY, z],
    });
  }
  if (north) {
    badges.push({
      direction: 'north',
      distanceCm: Math.round(north.distM * 100),
      targetLabel: north.targetLabel,
      targetKind: north.targetKind,
      from: [x, badgeY, itemMinZ],
      to: [x, badgeY, north.targetCoord],
      mid: [x, badgeY, (itemMinZ + north.targetCoord) / 2],
    });
  }
  if (south) {
    badges.push({
      direction: 'south',
      distanceCm: Math.round(south.distM * 100),
      targetLabel: south.targetLabel,
      targetKind: south.targetKind,
      from: [x, badgeY, itemMaxZ],
      to: [x, badgeY, south.targetCoord],
      mid: [x, badgeY, (itemMaxZ + south.targetCoord) / 2],
    });
  }

  return badges;
}

/**
 * Pro floor snapping:
 * - Magnetic edge-to-edge snap to adjacent floor furniture within 20cm
 * - Magnetic snap to room perimeter walls within 20cm
 * - 10cm grid snap on any axis not captured by a stronger wall/furniture magnet
 * - Computes live clearance badges in all 4 directions
 */
export function snapFloorPositionPro(
  house: HouseMeta,
  rawX: number,
  rawZ: number,
  item: { id?: number; widthCm: number; depthCm: number; rotationY: number },
  otherItems: PlacedItem[],
  options: {
    magneticSnap?: boolean;
    gridSnap?: boolean;
    gridStepM?: number;
    magnetThresholdM?: number;
  } = {}
): ProFloorSnapResult {
  const magneticSnap = options.magneticSnap ?? true;
  const gridSnap = options.gridSnap ?? true;
  const gridStepM = options.gridStepM ?? GRID_STEP_M;
  const thresholdM = options.magnetThresholdM ?? MAGNET_THRESHOLD_M;

  const clamped = clampToHouseBoundsLocal(house, rawX, rawZ);
  let x = clamped.x;
  let z = clamped.z;
  let snappedTo: string | null = null;
  let snappedX = false;
  let snappedZ = false;
  let gridSnappedX = false;
  let gridSnappedZ = false;

  const { hx, hz } = getFootprintHalfExtents(item.widthCm, item.depthCm, item.rotationY);

  if (magneticSnap) {
    let bestDx = thresholdM;
    let bestDz = thresholdM;
    let targetX = x;
    let targetZ = z;
    let labelX: string | null = null;
    let labelZ: string | null = null;

    // 1. Magnetic edge-to-edge & flush alignment snap to other floor items
    for (const o of otherItems) {
      if (o.id === item.id || o.mountType !== 'floor' || o.isPlanar) continue;
      const { hx: ohx, hz: ohz } = getFootprintHalfExtents(o.widthCm, o.depthCm, o.rotationY);

      const zOverlap = Math.abs(z - o.z) < hz + ohz + 0.35;
      const xOverlap = Math.abs(x - o.x) < hx + ohx + 0.35;

      if (zOverlap) {
        const candidatesX = [
          o.x + ohx + hx, // left edge to other's right edge
          o.x - ohx - hx, // right edge to other's left edge
          o.x - ohx + hx, // flush left edges
          o.x + ohx - hx, // flush right edges
        ];
        for (const cx of candidatesX) {
          const d = Math.abs(cx - x);
          if (d < bestDx) {
            bestDx = d;
            targetX = cx;
            labelX = o.name;
            snappedX = true;
          }
        }
      }

      if (xOverlap) {
        const candidatesZ = [
          o.z + ohz + hz, // north edge to other's south edge
          o.z - ohz - hz, // south edge to other's north edge
          o.z - ohz + hz, // flush north edges
          o.z + ohz - hz, // flush south edges
        ];
        for (const cz of candidatesZ) {
          const d = Math.abs(cz - z);
          if (d < bestDz) {
            bestDz = d;
            targetZ = cz;
            labelZ = o.name;
            snappedZ = true;
          }
        }
      }
    }

    // 2. Magnetic snap to room perimeter walls (within 20cm)
    const room = findRoomForPointLocal(house, x, z);
    if (room) {
      const [minX, minZ, maxX, maxZ] = room.bounds;
      const wallCandidatesX = [
        minX + hx + WALL_CLEARANCE_GAP_M,
        maxX - hx - WALL_CLEARANCE_GAP_M,
      ];
      for (const wx of wallCandidatesX) {
        const d = Math.abs(wx - x);
        if (d < bestDx) {
          bestDx = d;
          targetX = wx;
          labelX = `${room.name} wall`;
          snappedX = true;
        }
      }
      const wallCandidatesZ = [
        minZ + hz + WALL_CLEARANCE_GAP_M,
        maxZ - hz - WALL_CLEARANCE_GAP_M,
      ];
      for (const wz of wallCandidatesZ) {
        const d = Math.abs(wz - z);
        if (d < bestDz) {
          bestDz = d;
          targetZ = wz;
          labelZ = `${room.name} wall`;
          snappedZ = true;
        }
      }
    }

    // 3. 10cm grid snap on any axis not captured by magnetic wall/furniture snap
    if (!snappedX && gridSnap) {
      targetX = snapToGrid(x, gridStepM);
      gridSnappedX = true;
    }
    if (!snappedZ && gridSnap) {
      targetZ = snapToGrid(z, gridStepM);
      gridSnappedZ = true;
    }

    const reClamped = clampToHouseBoundsLocal(house, targetX, targetZ);
    x = Number(reClamped.x.toFixed(4));
    z = Number(reClamped.z.toFixed(4));

    if (labelX && labelZ && labelX !== labelZ) {
      snappedTo = `${labelX} & ${labelZ}`;
    } else if (labelX || labelZ) {
      snappedTo = labelX ?? labelZ;
    } else if (gridSnappedX || gridSnappedZ) {
      snappedTo = `${Math.round(gridStepM * 100)}cm grid`;
    }
  }

  // Never inside a wall: push the footprint out, then keep that position.
  const out = pushOutOfWalls(house, x, z, item);
  x = Number(out.x.toFixed(4));
  z = Number(out.z.toFixed(4));
  const pushedFromWall = out.pushed;

  const room = findRoomForPointLocal(house, x, z);
  const clearances = computeClearances(house, x, z, item, otherItems);
  const overlaps = findFurnitureOverlaps(x, z, item, otherItems);

  return {
    x,
    y: FLOOR_TOP_Y,
    z,
    pushedFromWall,
    overlaps,
    snappedTo,
    snappedX,
    snappedZ,
    gridSnappedX,
    gridSnappedZ,
    room,
    clearances,
  };
}

/** Format a distance in meters cleanly as m (>= 1m) or cm (< 1m). */
export function formatDistance(meters: number): string {
  const abs = Math.abs(meters);
  if (abs >= 1) {
    return `${abs.toFixed(2)} m`;
  }
  const cm = abs * 100;
  if (cm < 10) {
    return `${cm.toFixed(1)} cm`;
  }
  return `${Math.round(cm)} cm`;
}

/** Compute exact 3D Euclidean distance, horizontal distance, midpoint, and ΔX/ΔY/ΔZ breakdown. */
export function computeMeasurementMetrics(
  start: MeasurementPoint,
  end: MeasurementPoint
): MeasurementMetrics {
  const dxM = end.x - start.x;
  const dyM = end.y - start.y;
  const dzM = end.z - start.z;
  const absDxM = Math.abs(dxM);
  const absDyM = Math.abs(dyM);
  const absDzM = Math.abs(dzM);
  const distanceM = Math.hypot(dxM, dyM, dzM);
  const horizontalM = Math.hypot(dxM, dzM);
  const distanceCm = Math.round(distanceM * 100);
  const midpoint: MeasurementPoint = {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
    z: (start.z + end.z) / 2,
  };

  return {
    distanceM,
    distanceCm,
    horizontalM,
    dxM,
    dyM,
    dzM,
    absDxM,
    absDyM,
    absDzM,
    midpoint,
    formattedDistance: formatDistance(distanceM),
    formattedDelta: `ΔX ${formatDistance(absDxM)} · ΔY ${formatDistance(absDyM)} · ΔZ ${formatDistance(absDzM)}`,
  };
}
