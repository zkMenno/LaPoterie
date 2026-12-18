import type { HouseMeta } from '../types';
import { navInput } from './navInput';

/** Screen direction of a move key or move button. */
export type NudgeDir = 'up' | 'down' | 'left' | 'right';

/** Physical key code (after AZERTY mapping by navCodeForEvent) → screen direction. */
export const MOVE_KEY_DIR: Record<string, NudgeDir> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

/**
 * House-local (dx, dz) in metres for a screen-relative move: "up" moves the item away from the viewer, "left" to the
 * viewer's left. The move snaps to the house axis that is closest to that screen direction, so items stay aligned with
 * the walls. Uses the camera compass bearing kept in navInput (0° = looking north, 90° = east; north = −Z world).
 */
export function screenNudgeToHouseLocal(house: Pick<HouseMeta, 'placement'>, dir: NudgeDir, stepM: number): [number, number] {
  const az = (navInput.cameraAzimuthDeg * Math.PI) / 180;
  const fwd: [number, number] = [Math.sin(az), -Math.cos(az)];
  const right: [number, number] = [Math.cos(az), Math.sin(az)];
  const v: [number, number] =
    dir === 'up' ? fwd : dir === 'down' ? [-fwd[0], -fwd[1]] : dir === 'right' ? right : [-right[0], -right[1]];
  // World direction → house-local direction (rotation only; same convention as worldXZToHouseLocal).
  const h = (house.placement.rotationDeg * Math.PI) / 180;
  const lx = v[0] * Math.cos(h) - v[1] * Math.sin(h);
  const lz = v[0] * Math.sin(h) + v[1] * Math.cos(h);
  return Math.abs(lx) >= Math.abs(lz) ? [Math.sign(lx) * stepM, 0] : [0, Math.sign(lz) * stepM];
}

const COMPASS_8 = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;

/**
 * Compass bearing (0–359°, 0 = north) and name of the direction an item's FRONT points to.
 * All furniture meshes and imported models face +Z local (seat side of a chair, cushion side of a sofa).
 */
export function itemFrontBearing(
  house: Pick<HouseMeta, 'placement'>,
  rotationY: number
): { deg: number; name: (typeof COMPASS_8)[number] } {
  const lx = Math.sin(rotationY);
  const lz = Math.cos(rotationY);
  const h = (house.placement.rotationDeg * Math.PI) / 180;
  const wx = lx * Math.cos(h) + lz * Math.sin(h);
  const wz = -lx * Math.sin(h) + lz * Math.cos(h);
  const deg = ((Math.round((Math.atan2(wx, -wz) * 180) / Math.PI) % 360) + 360) % 360;
  return { deg, name: COMPASS_8[Math.round(deg / 45) % 8] };
}
