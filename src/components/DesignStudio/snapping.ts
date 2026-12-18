import { house9MainRoof } from '../../lib/house9Roof';
import type { HouseMeta, PlacedItem, RoomMeta } from '../../types';
import {
  FLOOR_TOP_Y as LIB_FLOOR_TOP_Y,
  OUTDOOR_PLACEMENT_MARGIN_M,
  snapFloorPositionPro,
  type ClearanceBadge,
} from '../../lib/snapAndMeasure';

export const FLOOR_TOP_Y = LIB_FLOOR_TOP_Y;

export interface CeilingInfo {
  ceilingY: number;
  slopeRollZ: number;
  isSloped: boolean;
}

export interface WallSnapResult {
  x: number;
  y: number;
  z: number;
  rotationY: number;
  wallLabel: 'North' | 'South' | 'West' | 'East';
  heightAboveFloorCm: number;
  distToCornerCm: number;
  room: RoomMeta | null;
}

export interface FloorSnapResult {
  x: number;
  y: number;
  z: number;
  snappedTo: string | null;
  room: RoomMeta | null;
  clearances: ClearanceBadge[];
  pushedFromWall: boolean;
  overlaps: string[];
}

/** Convert world coordinates into a house's local coordinate frame. */
export function worldToHouseLocal(
  house: HouseMeta,
  baseY: number,
  wx: number,
  wy: number,
  wz: number
): { x: number; y: number; z: number } {
  const dx = wx - house.placement.x;
  const dz = wz - house.placement.z;
  const rad = (house.placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: dx * cos - dz * sin,
    y: wy - baseY,
    z: dx * sin + dz * cos,
  };
}

/** Find the room containing (lx, lz), prioritizing interior rooms over wrap-around terraces. */
export function findRoomForPoint(house: HouseMeta, lx: number, lz: number): RoomMeta | null {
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

/** Default open living-room spawn point in house-local meters. */
export function getDefaultSpawnPoint(house: HouseMeta): { x: number; z: number; room: RoomMeta | null } {
  const preferred =
    house.rooms.find((r) => r.id === 'piece-de-vie' || r.id === 'salon') ?? house.rooms[0];
  if (!preferred) return { x: 0, z: 0, room: null };
  const [minX, minZ, maxX, maxZ] = preferred.bounds;
  return {
    x: (minX + maxX) / 2,
    z: (minZ + maxZ) / 2,
    room: preferred,
  };
}

/**
 * A point outside every room but within OUTDOOR_PLACEMENT_MARGIN_M of the house (decks, garden): returns a pseudo room
 * "Garden" (id "garden") spanning that outdoor reach, so imports and placement have a name to show. Null when too far.
 */
export function outdoorRoom(house: HouseMeta, lx: number, lz: number): RoomMeta | null {
  if (house.rooms.length === 0) return null;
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
  const m = OUTDOOR_PLACEMENT_MARGIN_M;
  if (lx < minX - m || lx > maxX + m || lz < minZ - m || lz > maxZ + m) return null;
  return { id: 'garden', name: 'Garden', areaM2: 0, bounds: [minX - m, minZ - m, maxX + m, maxZ + m] };
}

export interface ImportPlacementView {
  /** Walk mode: walker world position + yaw (camera.rotation.y, forward = -sin/-cos). */
  walker?: { x: number; z: number; yaw: number } | null;
  /** Orbit/plan mode: world-space camera target. */
  orbitTarget?: [number, number, number] | null;
  /** Fallback: a room id the user is working in (e.g. the selected item's room). */
  fallbackRoomId?: string | null;
}

/**
 * Picks a house-local spawn point inside the room the user is currently in, so an imported
 * model appears in front of them. Outside the walls (up to OUTDOOR_PLACEMENT_MARGIN_M) it lands in "Garden".
 * Returns null when they are not in or near this house.
 */
export function getImportPlacementPoint(
  house: HouseMeta,
  view: ImportPlacementView
): { point: { x: number; y: number; z: number; rotationY?: number }; room: RoomMeta } | null {
  const WALL_MARGIN = 0.3;
  const center = (r: RoomMeta) => ({ x: (r.bounds[0] + r.bounds[2]) / 2, y: 1.45, z: (r.bounds[1] + r.bounds[3]) / 2 });

  if (view.walker) {
    const here = worldToHouseLocal(house, 0, view.walker.x, 0, view.walker.z);
    const room = findRoomForPoint(house, here.x, here.z);
    if (room) {
      const fwd = worldToHouseLocal(
        house,
        0,
        view.walker.x - Math.sin(view.walker.yaw) * 1.2,
        0,
        view.walker.z - Math.cos(view.walker.yaw) * 1.2
      );
      const [minX, minZ, maxX, maxZ] = room.bounds;
      const clamp = (v: number, lo: number, hi: number) =>
        lo + WALL_MARGIN > hi - WALL_MARGIN ? (lo + hi) / 2 : Math.min(hi - WALL_MARGIN, Math.max(lo + WALL_MARGIN, v));
      const px = clamp(fwd.x, minX, maxX);
      const pz = clamp(fwd.z, minZ, maxZ);
      // Turn the item's front (+Z, the IKEA/glTF convention) toward the walker,
      // snapped to 90° so it stays square with the walls.
      const quarter = Math.PI / 2;
      // Use the unclamped 1.2 m view ray: the clamped point can collapse onto the walker in small rooms.
      const facing = Math.round(Math.atan2(here.x - fwd.x, here.z - fwd.z) / quarter) * quarter;
      const rotationY = Object.is(facing, -0) ? 0 : Number(facing.toFixed(4));
      return { point: { x: px, y: 1.45, z: pz, rotationY }, room };
    }
    // Outside the walls but on this plot (terrace edge, decks, garden): same 8 m reach as dragging (Menno 16/12).
    const outdoor = outdoorRoom(house, here.x, here.z);
    if (outdoor) {
      const fwd = worldToHouseLocal(
        house,
        0,
        view.walker.x - Math.sin(view.walker.yaw) * 1.2,
        0,
        view.walker.z - Math.cos(view.walker.yaw) * 1.2
      );
      const quarter = Math.PI / 2;
      const facing = Math.round(Math.atan2(here.x - fwd.x, here.z - fwd.z) / quarter) * quarter;
      const rotationY = Object.is(facing, -0) ? 0 : Number(facing.toFixed(4));
      // Facing a wall from outside, 1.2 m ahead can be inside a room: then say that room, not "Garden".
      const inside = findRoomForPoint(house, fwd.x, fwd.z);
      const [gx0, gz0, gx1, gz1] = outdoor.bounds;
      const gx = Math.min(gx1, Math.max(gx0, fwd.x));
      const gz = Math.min(gz1, Math.max(gz0, fwd.z));
      return { point: { x: gx, y: 1.45, z: gz, rotationY }, room: inside ?? outdoor };
    }
  }

  if (view.orbitTarget) {
    const [tx, ty, tz] = view.orbitTarget;
    const local = worldToHouseLocal(house, 0, tx, ty, tz);
    const room = findRoomForPoint(house, local.x, local.z);
    if (room) return { point: center(room), room };
    const outdoor = outdoorRoom(house, local.x, local.z);
    if (outdoor) return { point: { x: local.x, y: 1.45, z: local.z }, room: outdoor };
  }

  if (view.fallbackRoomId) {
    const room = house.rooms.find((r) => r.id === view.fallbackRoomId);
    if (room) return { point: center(room), room };
  }

  return null;
}

/** Clamp local XZ inside the house's bounding footprint so items stay inside the house/terrace. */
export function clampToHouseBounds(house: HouseMeta, lx: number, lz: number): { x: number; z: number } {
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
    x: Math.max(minX + 0.1, Math.min(maxX - 0.1, lx)),
    z: Math.max(minZ + 0.1, Math.min(maxZ - 0.1, lz)),
  };
}

/** Exact ceiling height & slope angle (matches build-houses.mjs roof underside). */
export function getCeilingInfoAt(house: HouseMeta, lx: number, lz: number): CeilingInfo {
  const room = findRoomForPoint(house, lx, lz);

  if (house.id === 9) {
    // Flat 2.50 m ceiling west of the kitchen beam (house9.json dimensions.kitchenBeam, EXE-3 x = -2.349)
    const beam = house.dimensions?.kitchenBeam;
    const isWestFlatZone = lx <= (beam ? beam.x + beam.width / 2 : -1.73);
    if (room?.vaulted && !isWestFlatZone) {
      // House 9 Pièce de vie east of the kitchen beam: vaulted ceiling (Plafond rampant), ridge along Z at x = 0
      const mainRoof = house9MainRoof(house.dimensions); // same roof as build-houses.mjs (src/lib/house9Roof.ts)
      const ceilingY = mainRoof.underY(Math.min(mainRoof.halfW, Math.abs(lx)));
      const slopeRad = Math.atan(mainRoof.pitch);
      const slopeRollZ = lx >= 0 ? -slopeRad : slopeRad;
      return { ceilingY, slopeRollZ, isSloped: true };
    }
    // Kitchen back zone & Entrée (west of the beam), whole bedroom/office/WC/SDE1 wing, Atelier & covered terrace eave: 2.50m flat
    return { ceilingY: 2.5, slopeRollZ: 0, isSloped: false };
  }

  // House 11: flat HSP 2.80m
  return { ceilingY: 2.8, slopeRollZ: 0, isSloped: false };
}

/** Oriented AABB half-extents in house-local XZ. */
export function getFootprintHalfExtents(widthCm: number, depthCm: number, rotationY: number): { hx: number; hz: number } {
  const w = widthCm / 100;
  const d = depthCm / 100;
  const c = Math.abs(Math.cos(rotationY));
  const s = Math.abs(Math.sin(rotationY));
  return {
    hx: (c * w + s * d) / 2,
    hz: (s * w + c * d) / 2,
  };
}

/** Snap rotation to nearest 15° (π/12 rad). */
export function snapRotation15(rad: number): number {
  const step = Math.PI / 12;
  return Math.round(rad / step) * step;
}

/**
 * Floor placement with optional 10cm grid + magnetic edge-to-edge snapping (20cm) against
 * adjacent floor items (kitchen cabinets, wardrobes, modular sofas) and room walls,
 * plus live clearance distance badges.
 */
export function snapFloorPosition(
  house: HouseMeta,
  rawX: number,
  rawZ: number,
  item: { id?: number; widthCm: number; depthCm: number; rotationY: number },
  otherItems: PlacedItem[],
  magneticSnap: boolean
): FloorSnapResult {
  const res = snapFloorPositionPro(house, rawX, rawZ, item, otherItems, {
    magneticSnap,
    gridSnap: magneticSnap,
  });
  return {
    x: res.x,
    y: res.y,
    z: res.z,
    snappedTo: res.snappedTo,
    room: res.room,
    clearances: res.clearances,
    pushedFromWall: res.pushedFromWall,
    overlaps: res.overlaps,
  };
}

/**
 * Wall placement: snaps flush to the nearest room wall normal,
 * returning live height-above-floor (cm) and distance-to-nearest-corner (cm).
 */
export function snapWallPosition(
  house: HouseMeta,
  rawX: number,
  rawY: number,
  rawZ: number,
  item: { widthCm: number; depthCm: number; heightCm: number }
): WallSnapResult {
  const clamped = clampToHouseBounds(house, rawX, rawZ);
  const room = findRoomForPoint(house, clamped.x, clamped.z) ?? house.rooms[0] ?? null;
  const wM = item.widthCm / 100;
  const dM = item.depthCm / 100;
  const hM = item.heightCm / 100;

  if (!room) {
    const y = Math.max(FLOOR_TOP_Y + hM / 2, Math.min(2.5, rawY || 1.45));
    return {
      x: clamped.x,
      y,
      z: clamped.z,
      rotationY: 0,
      wallLabel: 'North',
      heightAboveFloorCm: Math.round((y - hM / 2 - FLOOR_TOP_Y) * 100),
      distToCornerCm: 0,
      room: null,
    };
  }

  const [minX, minZ, maxX, maxZ] = room.bounds;
  const dists = [
    { wall: 'North' as const, dist: Math.abs(clamped.z - minZ) },
    { wall: 'South' as const, dist: Math.abs(maxZ - clamped.z) },
    { wall: 'West' as const, dist: Math.abs(clamped.x - minX) },
    { wall: 'East' as const, dist: Math.abs(maxX - clamped.x) },
  ];
  dists.sort((a, b) => a.dist - b.dist);
  const nearest = dists[0].wall;

  let x = clamped.x;
  let z = clamped.z;
  let rotationY = 0;
  let distToCornerM = 0;
  const margin = dM / 2 + 0.015;
  const halfW = wM / 2;

  if (nearest === 'North') {
    z = minZ + margin;
    x = Math.max(minX + halfW, Math.min(maxX - halfW, x));
    rotationY = 0;
    distToCornerM = Math.min(x - halfW - minX, maxX - (x + halfW));
  } else if (nearest === 'South') {
    z = maxZ - margin;
    x = Math.max(minX + halfW, Math.min(maxX - halfW, x));
    rotationY = Math.PI;
    distToCornerM = Math.min(x - halfW - minX, maxX - (x + halfW));
  } else if (nearest === 'West') {
    x = minX + margin;
    z = Math.max(minZ + halfW, Math.min(maxZ - halfW, z));
    rotationY = Math.PI / 2;
    distToCornerM = Math.min(z - halfW - minZ, maxZ - (z + halfW));
  } else {
    x = maxX - margin;
    z = Math.max(minZ + halfW, Math.min(maxZ - halfW, z));
    rotationY = -Math.PI / 2;
    distToCornerM = Math.min(z - halfW - minZ, maxZ - (z + halfW));
  }

  const { ceilingY } = getCeilingInfoAt(house, x, z);
  const minCenterY = FLOOR_TOP_Y + hM / 2 + 0.02;
  const maxCenterY = Math.max(minCenterY, ceilingY - hM / 2 - 0.05);
  const y = Math.max(minCenterY, Math.min(maxCenterY, rawY || 1.45));

  return {
    x,
    y,
    z,
    rotationY,
    wallLabel: nearest,
    heightAboveFloorCm: Math.max(0, Math.round((y - hM / 2 - FLOOR_TOP_Y) * 100)),
    distToCornerCm: Math.max(0, Math.round(distToCornerM * 100)),
    room,
  };
}

/** Compute live wall readouts for an already-placed wall item. */
export function getWallReadout(house: HouseMeta, item: PlacedItem): {
  heightAboveFloorCm: number;
  distToCornerCm: number;
  wallLabel: string;
} {
  const res = snapWallPosition(house, item.x, item.y, item.z, item);
  return {
    heightAboveFloorCm: Math.max(0, Math.round((item.y - item.heightCm / 200 - FLOOR_TOP_Y) * 100)),
    distToCornerCm: res.distToCornerCm,
    wallLabel: res.wallLabel,
  };
}

/** Ceiling placement: anchors to flat or sloped ceiling height. */
export function snapCeilingPosition(
  house: HouseMeta,
  rawX: number,
  rawZ: number
): { x: number; y: number; z: number; ceiling: CeilingInfo; room: RoomMeta | null } {
  const clamped = clampToHouseBounds(house, rawX, rawZ);
  const ceiling = getCeilingInfoAt(house, clamped.x, clamped.z);
  return {
    x: clamped.x,
    y: ceiling.ceilingY,
    z: clamped.z,
    ceiling,
    room: findRoomForPoint(house, clamped.x, clamped.z),
  };
}
