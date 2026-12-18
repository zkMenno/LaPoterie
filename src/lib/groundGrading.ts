import { sampleTerrainHeight } from '../../server/lib/terrainHeight.ts';
import type { HouseMeta, TerrainData } from '../types';

/**
 * Ground grading around the houses: the excavated level plateau (House 9) and the house + pool pad
 * (House 11), blended into the natural slope. The ground mesh is built from this, so anything
 * standing on the ground near a house (trees, hedges) must use it too, or it floats over the cut.
 */
const sampleTerrainY = (terrain: TerrainData, x: number, z: number) => sampleTerrainHeight(terrain, x, z);

export function distToLocalRect(lx: number, lz: number, minX: number, minZ: number, maxX: number, maxZ: number): number {
  const dx = Math.max(minX - lx, 0, lx - maxX);
  const dz = Math.max(minZ - lz, 0, lz - maxZ);
  return Math.hypot(dx, dz);
}

export interface HousePadTransform {
  id: number;
  px: number;
  pz: number;
  cos: number;
  sin: number;
  baseY: number;
}

export function buildHousePads(houses: Pick<HouseMeta, 'id' | 'placement'>[], terrain: TerrainData): HousePadTransform[] {
  return houses.map((h) => {
    const hRad = (h.placement.rotationDeg * Math.PI) / 180;
    const baseY = sampleTerrainY(terrain, h.placement.x, h.placement.z) + h.placement.yOffsetAboveTerrain;
    return {
      id: h.id,
      px: h.placement.x,
      pz: h.placement.z,
      cos: Math.cos(hRad),
      sin: Math.sin(hRad),
      baseY,
    };
  });
}

function smoothCut(rawY: number, targetY: number, dist: number, blendM: number): number {
  if (rawY <= targetY || dist >= blendM) return rawY;
  if (dist <= 0) return targetY;
  const t = dist / blendM;
  const s = t * t * (3 - 2 * t);
  return targetY + (rawY - targetY) * s;
}

export function sampleGradedTerrainY(terrain: TerrainData, x: number, z: number, pads: HousePadTransform[]): number {
  let y = sampleTerrainY(terrain, x, z);
  for (const p of pads) {
    const dpx = x - p.px;
    const dpz = z - p.pz;
    const lx = dpx * p.cos - dpz * p.sin;
    const lz = dpx * p.sin + dpz * p.cos;

    if (p.id === 9) {
      // Exact PCMI.2 / PCMI.3 excavated level plateau around House 9, Atelier + PAC pad, SW deck + steps,
      // and 3.30m rear SE wooden deck (with ~2.0m flat perimeter clearance before the uphill talus slope!)
      const dMain = distToLocalRect(lx, lz, -5.6, -7.8, 5.6, 8.2);
      const dAtelier = distToLocalRect(lx, lz, -14.8, -9.2, -4.6, -1.4);
      const dTerraceSW = distToLocalRect(lx, lz, 4.6, -7.8, 10.2, 8.2);
      const dTerraceRear = distToLocalRect(lx, lz, -6.2, -12.6, 9.8, -6.8);
      const dMin = Math.min(dMain, dAtelier, dTerraceSW, dTerraceRear);
      // Cut to -0.24m below finished floor (well below deck underside at -0.12m) with a natural 4.5m talus embankment
      y = smoothCut(y, p.baseY - 0.24, dMin, 4.5);
    } else {
      const dHouse = distToLocalRect(lx, lz, -12.2, -8.3, 12.2, 8.3);
      const dPoolDeck = distToLocalRect(lx, lz, -4.5, 7.8, 7.5, 14.5);
      y = smoothCut(y, p.baseY - 0.14, Math.min(dHouse, dPoolDeck), 3.6);
      const dPoolBasin = distToLocalRect(lx, lz, -2.9, 8.75, 5.9, 13.05);
      y = smoothCut(y, p.baseY - 1.55, dPoolBasin, 1.4);
    }
  }
  return y;
}
