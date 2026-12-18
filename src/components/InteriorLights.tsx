import { house9MainRoof } from '../lib/house9Roof';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { HouseMeta, PlacedItem } from '../types';
import { getPerfProfile } from '../lib/perfProfile';
import { ElectricalFixtures3D } from './ElectricalFixtures3D';
import { LightFixtureInstances } from './LightFixtureInstances';

export type InteriorLightMode = 'auto' | 'on' | 'off';

type FixtureKind = 'recessed' | 'pendant' | 'soffit' | 'pool_niche' | 'wall_sconce';

interface VisualFixture {
  id: string;
  x: number;
  y: number;
  z: number;
  kind: FixtureKind;
  color: string;
  /** For 'pendant': ceiling height where the drop cord anchors (house-local Y). */
  ceilingY?: number;
  /** Optional shade radius override for larger living/dining pendants. */
  radius?: number;
  /** Emissive brightness multiplier (keeps exteriors subtle vs bright interiors). */
  emissiveScale?: number;
  /** For 'wall_sconce': outward wall normal direction in house-local XZ. */
  facing?: '+x' | '-x' | '+z' | '-z';
  /** For 'wall_sconce': true for architectural exterior up/down sconce (anthracite), false for interior sconce. */
  isExterior?: boolean;
}

interface PointLightSource {
  id: string;
  x: number;
  y: number;
  z: number;
  intensity: number;
  distance: number;
  color: string;
  /** True for exterior facade sconces, terrace/veranda lights, and pool underwater glow. */
  isExterior?: boolean;
  /** Optional nonlinear dusk curve exponent (e.g. 1.35 for underwater pool glow). */
  curvePower?: number;
}

interface HouseLightingPlan {
  visuals: VisualFixture[];
  lights: PointLightSource[];
  hasPoolGlow: boolean;
}

/**
 * Compute smooth 0..1 evening warm-light factor from sun altitude.
 * - 'off'  -> 0
 * - 'on'   -> 1
 * - 'auto' -> smooth Hermite S-curve from 0 at >= 12 deg (crisp natural daylight)
 *             to 1 at <= -6 deg (full civil twilight / night), with gentle golden-hour
 *             ease so highlights never blow out while directional sun is still active.
 */
export function computeInteriorLightFactor(mode: InteriorLightMode, sunAltitudeDeg: number): number {
  if (mode === 'off') return 0;
  if (mode === 'on') return 1;
  if (sunAltitudeDeg >= 12) return 0;
  if (sunAltitudeDeg <= -6) return 1;
  const u = (12 - sunAltitudeDeg) / 18;
  const smooth = u * u * (3 - 2 * u);
  return Math.pow(smooth, 1.15);
}

/** Vaulted ceiling underside height in House 9's Pièce de vie at local X (same roof as build-houses.mjs). */
function house9VaultY(x: number, dims?: HouseMeta['dimensions']): number {
  return house9MainRoof(dims).underY(x) - 0.02;
}

/** Covered terrace roof underside height in House 9 at local Z (ridge at z = -3.82). */
function house9TerraceVaultY(z: number): number {
  const terraceSlope = (3.72 - 2.5) / (3.3 + 0.35);
  return 3.58 - Math.abs(z + 3.82) * terraceSlope;
}

function getHouseLightingPlan(house: HouseMeta): HouseLightingPlan {
  if (house.id === 9) {
    // House 9: indoor & outdoor lighting from "Plan Electrique – Menno & Joscelyne v2". Positions are the plan's
    // (read off the vector PDF, 300.4 px/m on the EXE-3 wall faces), only aligned (16/12/2026): pairs share a row and
    // sit symmetric where the plan nearly is, hallway spots on the corridor centre line, the Atelier grid evenly
    // spaced around the plan grid, single spots snapped to the room / shower centre when within a few cm.
    // Exception: the dining pendant follows the table (moved against the peninsula).
    // Geometry: EXE-3 Plan RDC (see data/site/house9.json). Flat 2.50 m ceilings: Atelier, kitchen back zone & Entrée
    // (west of the kitchen beam, x <= -2.289), whole bedroom/office/WC/SDE1 wing. Vaulted ceiling east of the beam.
    // Exterior wall sconces (Éclairage extérieur): y = 1.80m around perimeter
    const flatY = 2.48;
    const extSconceY = 1.80;

    const visuals: VisualFixture[] = [
      // --- INDOOR: Vaulted living / dining / peninsula zone (east of the kitchen beam) ---
      // Orange living pendant (plan position)
      {
        id: 'h9-v-living-pendant',
        x: 2.51,
        y: 2.65,
        z: -2.42,
        kind: 'pendant',
        color: '#ffcb82',
        ceilingY: house9VaultY(2.51, house.dimensions),
        radius: 0.24,
        emissiveScale: 1.45,
      },
      // Yellow dining pendant, centred over the 200×80 table (short edge against the peninsula)
      {
        id: 'h9-v-dining-pendant',
        x: 1.035,
        y: 2.55,
        z: -5.379, // centred on the table
        kind: 'pendant',
        color: '#ffd699',
        ceilingY: house9VaultY(1.035, house.dimensions),
        radius: 0.20,
        emissiveScale: 1.4,
      },
      // Pink kitchen pendant over the aisle between the sink run and the peninsula (plan position)
      {
        id: 'h9-v-kit-peninsula',
        x: -1.08,
        y: 2.55,
        z: -5.03,
        kind: 'pendant',
        color: '#ffdda8',
        ceilingY: house9VaultY(-1.08, house.dimensions),
        radius: 0.18,
        emissiveScale: 1.4,
      },
      // Interior wall lights (éclairage intérieur mural — the 5 green half-circles in Pièce de vie, Plan Electrique v2)
      // 1) West of the hallway pocket door (living face of the thick partition, z = -0.843)
      { id: 'h9-v-int-sconce-hallway', x: -1.93, y: 1.85, z: -0.878, kind: 'wall_sconce', facing: '-z', isExterior: false, color: '#ffcf86', emissiveScale: 1.35 },
      // 2 & 3) Wood TV wall (face z = -0.873)
      { id: 'h9-v-int-sconce-tv-w', x: 1.35, y: 1.85, z: -0.908, kind: 'wall_sconce', facing: '-z', isExterior: false, color: '#ffcf86', emissiveScale: 1.35 },
      { id: 'h9-v-int-sconce-tv-e', x: 3.81, y: 1.85, z: -0.908, kind: 'wall_sconce', facing: '-z', isExterior: false, color: '#ffcf86', emissiveScale: 1.35 },
      // 4 & 5) North wall (face z = -6.679): beside the peninsula and east of the north slider
      { id: 'h9-v-int-sconce-north-w', x: 0.67, y: 1.85, z: -6.644, kind: 'wall_sconce', facing: '+z', isExterior: false, color: '#ffcf86', emissiveScale: 1.35 },
      { id: 'h9-v-int-sconce-north-e', x: 3.91, y: 1.85, z: -6.644, kind: 'wall_sconce', facing: '+z', isExterior: false, color: '#ffcf86', emissiveScale: 1.35 },

      // --- INDOOR: Kitchen back zone (2.50 m flat ceiling): 2 spots in one line (plan) ---
      { id: 'h9-v-kit-aisle-n', x: -2.805, y: flatY, z: -5.63, kind: 'recessed', color: '#ffe2b3', radius: 0.12, emissiveScale: 1.35 },
      { id: 'h9-v-kit-aisle-s', x: -2.805, y: flatY, z: -4.2, kind: 'recessed', color: '#ffe2b3', radius: 0.12, emissiveScale: 1.35 },

      // --- INDOOR: Entrée (plan) ---
      { id: 'h9-v-entree', x: -3.35, y: flatY, z: -1.45, kind: 'recessed', color: '#ffd18e', radius: 0.13 },

      // --- INDOOR: Atelier isolé: 6 spots, the plan's 3×2 grid with even 2.145 m column spacing ---
      { id: 'h9-v-at-1', x: -10.42, y: flatY, z: -5.13, kind: 'recessed', color: '#fff0d4', radius: 0.14, emissiveScale: 1.2 },
      { id: 'h9-v-at-2', x: -8.275, y: flatY, z: -5.13, kind: 'recessed', color: '#fff0d4', radius: 0.14, emissiveScale: 1.2 },
      { id: 'h9-v-at-3', x: -6.13, y: flatY, z: -5.13, kind: 'recessed', color: '#fff0d4', radius: 0.14, emissiveScale: 1.2 },
      { id: 'h9-v-at-4', x: -10.42, y: flatY, z: -3.53, kind: 'recessed', color: '#fff0d4', radius: 0.14, emissiveScale: 1.2 },
      { id: 'h9-v-at-5', x: -8.275, y: flatY, z: -3.53, kind: 'recessed', color: '#fff0d4', radius: 0.14, emissiveScale: 1.2 },
      { id: 'h9-v-at-6', x: -6.13, y: flatY, z: -3.53, kind: 'recessed', color: '#fff0d4', radius: 0.14, emissiveScale: 1.2 },

      // --- INDOOR: WC: 1 spot, room centre ---
      { id: 'h9-v-wc', x: 0.166, y: flatY, z: 0.325, kind: 'recessed', color: '#ffe0ad', radius: 0.11 },

      // --- INDOOR: Bureau: 2 dimmable spots (plan) ---
      { id: 'h9-v-bur-1', x: 3.25, y: flatY, z: 0.85, kind: 'recessed', color: '#ffdaa2', radius: 0.12 },
      { id: 'h9-v-bur-2', x: 1.41, y: flatY, z: 1.83, kind: 'recessed', color: '#ffdaa2', radius: 0.12 },

      // --- INDOOR: Chambre 1: 2 spots (plan), one row, symmetric about the room centre line ---
      { id: 'h9-v-ch1-a', x: -3.608, y: flatY, z: 1.78, kind: 'recessed', color: '#ffca82', radius: 0.12 },
      { id: 'h9-v-ch1-b', x: -2.298, y: flatY, z: 1.78, kind: 'recessed', color: '#ffca82', radius: 0.12 },

      // --- INDOOR: Dégagement: 3 spots (plan); the first two on the corridor centre line ---
      { id: 'h9-v-deg-1', x: -0.881, y: flatY, z: 0.67, kind: 'recessed', color: '#ffd18e', radius: 0.11, emissiveScale: 1.05 },
      { id: 'h9-v-deg-2', x: -0.881, y: flatY, z: 2.51, kind: 'recessed', color: '#ffd18e', radius: 0.11, emissiveScale: 1.05 },
      { id: 'h9-v-deg-3', x: -0.13, y: flatY, z: 3.57, kind: 'recessed', color: '#ffd18e', radius: 0.11, emissiveScale: 1.05 },

      // --- INDOOR: Chambre 2: 2 spots (plan), one row, symmetric about the room centre line ---
      { id: 'h9-v-ch2-a', x: -3.553, y: flatY, z: 4.14, kind: 'recessed', color: '#ffca82', radius: 0.12 },
      { id: 'h9-v-ch2-b', x: -2.353, y: flatY, z: 4.14, kind: 'recessed', color: '#ffca82', radius: 0.12 },

      // --- INDOOR: SDE 1: 2 spots (plan; the shower one snapped to the shower centre) + vanity wall light ---
      { id: 'h9-v-sde1-a', x: 0.0, y: flatY, z: 5.27, kind: 'recessed', color: '#ffe6bd', radius: 0.12 },
      { id: 'h9-v-sde1-b', x: 0.632, y: flatY, z: 6.179, kind: 'recessed', color: '#ffe6bd', radius: 0.12 },
      { id: 'h9-v-sde1-vanity', x: -1.346, y: 1.95, z: 4.844, kind: 'wall_sconce', facing: '+x', isExterior: false, color: '#ffe9c6', emissiveScale: 1.35 },

      // --- INDOOR: Suite Parentale: 2 spots (plan), one row (the plan has bedside switches, no wall lights) ---
      { id: 'h9-v-suite-a', x: 2.01, y: flatY, z: 3.58, kind: 'recessed', color: '#ffc578', radius: 0.13 },
      { id: 'h9-v-suite-b', x: 3.33, y: flatY, z: 3.58, kind: 'recessed', color: '#ffc578', radius: 0.13 },

      // --- OUTDOOR: Terrasse Couverte (4 architectural pendants/spots under timber roof) ---
      { id: 'h9-v-terrace-p1', x: 5.95, y: 2.38, z: -5.15, kind: 'pendant', color: '#ffbe6e', ceilingY: house9TerraceVaultY(-5.15), radius: 0.14, emissiveScale: 1.4 },
      { id: 'h9-v-terrace-p2', x: 7.25, y: 2.38, z: -5.15, kind: 'pendant', color: '#ffbe6e', ceilingY: house9TerraceVaultY(-5.15), radius: 0.14, emissiveScale: 1.4 },
      { id: 'h9-v-terrace-p3', x: 5.95, y: 2.38, z: -2.50, kind: 'pendant', color: '#ffbe6e', ceilingY: house9TerraceVaultY(-2.50), radius: 0.14, emissiveScale: 1.4 },
      { id: 'h9-v-terrace-p4', x: 7.25, y: 2.38, z: -2.50, kind: 'pendant', color: '#ffbe6e', ceilingY: house9TerraceVaultY(-2.50), radius: 0.14, emissiveScale: 1.4 },

      // --- OUTDOOR: Architectural Up/Down Wall Sconces (Plan Electrique v2 + garage side door, y = 1.80m) ---
      // Atelier front (+Z) facade: far-left next to EV charger & near Entrée approach
      { id: 'h9-v-ext-at-fl', x: -11.05, y: extSconceY, z: -2.03, kind: 'wall_sconce', facing: '+z', isExterior: true, color: '#ffbf6e', emissiveScale: 1.55 },
      { id: 'h9-v-ext-entree', x: -5.45, y: extSconceY, z: -2.03, kind: 'wall_sconce', facing: '+z', isExterior: true, color: '#ffbf6e', emissiveScale: 1.6 },
      // Atelier rear (-Z) facade beside PS-oculus garage side door
      { id: 'h9-v-ext-at-rear', x: -6.18, y: extSconceY, z: -7.16, kind: 'wall_sconce', facing: '-z', isExterior: true, color: '#ffbf6e', emissiveScale: 1.55 },
      // Main house North (-Z) facade between the two upper Pièce de vie windows
      { id: 'h9-v-ext-n-mid', x: 0.80, y: extSconceY, z: -7.16, kind: 'wall_sconce', facing: '-z', isExterior: true, color: '#ffbf6e', emissiveScale: 1.55 },
      // Main house East (+X) facade along Terrasse Couverte & SW wooden deck
      { id: 'h9-v-ext-e-n', x: 4.935, y: extSconceY, z: -6.75, kind: 'wall_sconce', facing: '+x', isExterior: true, color: '#ffbf6e', emissiveScale: 1.55 },
      { id: 'h9-v-ext-e-mid', x: 4.935, y: extSconceY, z: -0.95, kind: 'wall_sconce', facing: '+x', isExterior: true, color: '#ffbf6e', emissiveScale: 1.55 },
      { id: 'h9-v-ext-e-s', x: 4.935, y: extSconceY, z: 2.85, kind: 'wall_sconce', facing: '+x', isExterior: true, color: '#ffbf6e', emissiveScale: 1.55 },
      // Main house West (-X) facade at South-West corner (Chambre 2)
      { id: 'h9-v-ext-w-sw', x: -4.935, y: extSconceY, z: 6.55, kind: 'wall_sconce', facing: '-x', isExterior: true, color: '#ffbf6e', emissiveScale: 1.5 },
    ];

    const lights: PointLightSource[] = [
      // Indoor: Cathedral living/dining room (elevated to gently wash exposed timber trusses)
      { id: 'h9-l-living', x: 2.0, y: 2.85, z: -3.6, intensity: 4.0, distance: 13.0, color: '#ffcb82' },
      // Indoor: Open kitchen warm task light (under 2.50m flat ceiling)
      { id: 'h9-l-kitchen', x: -3.2, y: 2.34, z: -4.7, intensity: 3.1, distance: 10.0, color: '#ffdda8' },
      // Indoor: Entrée welcome glow
      { id: 'h9-l-entree', x: -3.2, y: 2.34, z: -1.5, intensity: 2.0, distance: 7.5, color: '#ffd18e' },
      // Indoor: Atelier isolé (6-spot workshop glow)
      { id: 'h9-l-atelier', x: -8.35, y: 2.34, z: -4.65, intensity: 2.6, distance: 10.5, color: '#ffebd0' },
      // Indoor: Bureau
      { id: 'h9-l-bureau', x: 2.4, y: 2.34, z: 1.05, intensity: 2.3, distance: 8.2, color: '#ffdaa2' },
      // Indoor: Suite Parentale
      { id: 'h9-l-suite', x: 2.6, y: 2.34, z: 4.75, intensity: 2.6, distance: 8.8, color: '#ffc578' },
      // Indoor: Chambres 1 & 2 + Dégagement + SDE1 (2 lean warm pools covering west & center sleeping wing)
      { id: 'h9-l-ch1', x: -2.95, y: 2.34, z: 1.35, intensity: 2.2, distance: 8.5, color: '#ffca82' },
      { id: 'h9-l-ch2-sde', x: -1.6, y: 2.34, z: 5.15, intensity: 2.4, distance: 9.0, color: '#ffd499' },
      // Outdoor: Front Atelier & Entrée exterior sconces wash (placed first so even low-end tier lights the front approach)
      { id: 'h9-l-ext-front', x: -7.5, y: 2.05, z: -0.9, intensity: 5.5, distance: 14.0, color: '#ffbf6e', isExterior: true, curvePower: 1.1 },
      // Outdoor: Terrasse Couverte & SW deck warm evening wash
      { id: 'h9-l-terrace', x: 6.55, y: 2.32, z: -3.82, intensity: 5.2, distance: 13.5, color: '#ffbe6e', isExterior: true, curvePower: 1.1 },
      // Outdoor: Rear SE wooden deck & SW east-facade sconces wash
      { id: 'h9-l-ext-rear', x: 2.6, y: 2.05, z: -8.1, intensity: 4.4, distance: 12.5, color: '#ffbf6e', isExterior: true, curvePower: 1.15 },
      { id: 'h9-l-ext-sw', x: 5.9, y: 2.05, z: 2.85, intensity: 4.2, distance: 11.5, color: '#ffbf6e', isExterior: true, curvePower: 1.15 },
    ];

    return { visuals, lights, hasPoolGlow: false };
  }

  // House 11: Flat 2.80m interior ceiling, 360-degree wrap-around colonnade veranda (soffit y = 2.78m),
  // and recessed 8.5m x 4.0m swimming pool (+Z side: x in [-2.75, 5.75], z in [8.90, 12.90])
  const soffitY = 2.77;
  const visuals: VisualFixture[] = [
    // Salon architectural pendant
    {
      id: 'h11-v-salon',
      x: 0.55,
      y: 2.48,
      z: 1.45,
      kind: 'pendant',
      color: '#ffce86',
      ceilingY: 2.79,
      radius: 0.25,
      emissiveScale: 1.4,
    },
    // Cuisine 3-pendant island bar
    {
      id: 'h11-v-island-1',
      x: 6.35,
      y: 2.36,
      z: 1.45,
      kind: 'pendant',
      color: '#ffdfa8',
      ceilingY: 2.79,
      radius: 0.12,
      emissiveScale: 1.35,
    },
    {
      id: 'h11-v-island-2',
      x: 7.15,
      y: 2.36,
      z: 1.45,
      kind: 'pendant',
      color: '#ffdfa8',
      ceilingY: 2.79,
      radius: 0.12,
      emissiveScale: 1.35,
    },
    {
      id: 'h11-v-island-3',
      x: 7.95,
      y: 2.36,
      z: 1.45,
      kind: 'pendant',
      color: '#ffdfa8',
      ceilingY: 2.79,
      radius: 0.12,
      emissiveScale: 1.35,
    },
    // Interior rooms
    { id: 'h11-v-hall', x: -7.8, y: 2.77, z: 3.8, kind: 'recessed', color: '#ffd18e', radius: 0.17 },
    { id: 'h11-v-tele', x: -4.0, y: 2.77, z: 0.35, kind: 'recessed', color: '#ffc476' },
    { id: 'h11-v-ch1', x: -7.9, y: 2.77, z: -0.45, kind: 'recessed', color: '#ffca82' },
    { id: 'h11-v-ch2', x: -1.6, y: 2.77, z: -3.55, kind: 'recessed', color: '#ffca82' },
    { id: 'h11-v-ch3', x: 4.85, y: 2.77, z: -3.55, kind: 'recessed', color: '#ffca82' },

    // 360° Veranda recessed soffit downlights — Pool (+Z) veranda
    { id: 'h11-v-sof-s0', x: -7.0, y: soffitY, z: 7.22, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-s1', x: -1.5, y: soffitY, z: 6.2, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-s2', x: 1.8, y: soffitY, z: 6.2, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-s3', x: 5.1, y: soffitY, z: 6.2, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-s4', x: 8.4, y: soffitY, z: 6.2, kind: 'soffit', color: '#ffc072' },

    // 360° Veranda recessed soffit downlights — Entry (-X) veranda
    { id: 'h11-v-sof-w1', x: -11.08, y: soffitY, z: -5.2, kind: 'soffit', color: '#ffc276' },
    { id: 'h11-v-sof-w2', x: -11.08, y: soffitY, z: -1.6, kind: 'soffit', color: '#ffc276' },
    { id: 'h11-v-sof-w3', x: -11.08, y: soffitY, z: 2.0, kind: 'soffit', color: '#ffc276' },
    { id: 'h11-v-sof-w4', x: -11.08, y: soffitY, z: 5.4, kind: 'soffit', color: '#ffc276' },

    // 360° Veranda recessed soffit downlights — Kitchen (+X) veranda
    { id: 'h11-v-sof-e1', x: 11.08, y: soffitY, z: -4.2, kind: 'soffit', color: '#ffc276' },
    { id: 'h11-v-sof-e2', x: 11.08, y: soffitY, z: 0.2, kind: 'soffit', color: '#ffc276' },
    { id: 'h11-v-sof-e3', x: 11.08, y: soffitY, z: 4.6, kind: 'soffit', color: '#ffc276' },

    // 360° Veranda recessed soffit downlights — Rear (-Z) veranda
    { id: 'h11-v-sof-n1', x: -8.2, y: soffitY, z: -6.4, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-n2', x: -4.0, y: soffitY, z: -6.4, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-n3', x: 0.2, y: soffitY, z: -6.4, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-n4', x: 4.2, y: soffitY, z: -6.4, kind: 'soffit', color: '#ffc072' },
    { id: 'h11-v-sof-n5', x: 8.0, y: soffitY, z: -7.22, kind: 'soffit', color: '#ffc072' },

    // Recessed underwater LED niches on the house-side basin wall (z = 8.99, y = -0.58)
    { id: 'h11-v-pool-1', x: -0.6, y: -0.58, z: 8.99, kind: 'pool_niche', color: '#6eeef8', emissiveScale: 1.85 },
    { id: 'h11-v-pool-2', x: 3.6, y: -0.58, z: 8.99, kind: 'pool_niche', color: '#6eeef8', emissiveScale: 1.85 },
  ];

  const lights: PointLightSource[] = [
    // Salon
    { id: 'h11-l-salon', x: 0.55, y: 2.42, z: 1.45, intensity: 4.0, distance: 13.5, color: '#ffce86' },
    // Cuisine island
    { id: 'h11-l-cuisine', x: 7.15, y: 2.34, z: 1.45, intensity: 3.4, distance: 11.5, color: '#ffdfa8' },
    // Hall
    { id: 'h11-l-hall', x: -7.8, y: 2.6, z: 3.8, intensity: 2.5, distance: 9.5, color: '#ffd18e' },
    // Coin télé
    { id: 'h11-l-tele', x: -4.0, y: 2.6, z: 0.35, intensity: 2.1, distance: 8.5, color: '#ffc476' },
    // Chambres wing (centered clear of exterior walls)
    { id: 'h11-l-chambres', x: -1.6, y: 2.6, z: -3.55, intensity: 2.6, distance: 12.5, color: '#ffca82' },
    // 360° Veranda soffit & pool exterior pools of light (front entry & pool prioritized)
    { id: 'h11-l-veranda-w', x: -11.08, y: 2.6, z: 3.2, intensity: 5.0, distance: 13.5, color: '#ffc276', isExterior: true, curvePower: 1.1 },
    { id: 'h11-l-veranda-s', x: 3.2, y: 2.6, z: 6.2, intensity: 5.2, distance: 15.0, color: '#ffbf70', isExterior: true, curvePower: 1.1 },
    { id: 'h11-l-pool', x: 1.5, y: -0.42, z: 10.75, intensity: 4.2, distance: 13.5, color: '#38cfe3', isExterior: true, curvePower: 1.25 },
    { id: 'h11-l-veranda-n', x: -2.0, y: 2.6, z: -6.4, intensity: 4.0, distance: 14.0, color: '#ffbf70', isExterior: true, curvePower: 1.15 },
    { id: 'h11-l-veranda-e', x: 11.08, y: 2.6, z: 1.4, intensity: 3.8, distance: 12.0, color: '#ffc276', isExterior: true, curvePower: 1.15 },
  ];

  return { visuals, lights, hasPoolGlow: true };
}

interface Props {
  house: HouseMeta;
  lightFactor: number; // 0..1
  placedItems: PlacedItem[];
  exteriorOnly?: boolean;
}

/**
 * Renders warm, mobile-safe (non-shadow-casting) architectural interior lights,
 * suspended pendants, 360° veranda soffit downlights, and subtle poolside underwater
 * glow inside a house's local coordinate group.
 */
export function HouseInteriorLights({ house, lightFactor, placedItems, exteriorOnly = false }: Props) {
  const plan = useMemo(() => getHouseLightingPlan(house), [house]);

  // Shared lightweight geometries (disposed cleanly on unmount) to keep VRAM lean
  const geoms = useMemo(() => {
    const recessedTrim = new THREE.CylinderGeometry(0.14, 0.14, 0.022, 12);
    const recessedLens = new THREE.CylinderGeometry(0.11, 0.11, 0.026, 12);
    const soffitTrim = new THREE.CylinderGeometry(0.085, 0.085, 0.02, 10);
    const soffitLens = new THREE.CylinderGeometry(0.062, 0.062, 0.024, 10);
    const pendantShade = new THREE.CylinderGeometry(0.45, 1.0, 0.65, 14, 1, true);
    const pendantCap = new THREE.CylinderGeometry(0.45, 0.45, 0.05, 14);
    const pendantBulb = new THREE.SphereGeometry(0.32, 10, 8);
    const cordUnit = new THREE.CylinderGeometry(0.008, 0.008, 1.0, 6);
    const poolNicheRim = new THREE.CylinderGeometry(0.11, 0.11, 0.03, 14);
    poolNicheRim.rotateX(Math.PI / 2);
    const poolNicheLens = new THREE.CylinderGeometry(0.085, 0.085, 0.036, 14);
    poolNicheLens.rotateX(Math.PI / 2);
    const poolCausticPlane = new THREE.PlaneGeometry(8.1, 3.6);
    poolCausticPlane.rotateX(-Math.PI / 2);
    const sconceBodyExt = new THREE.BoxGeometry(0.09, 0.24, 0.085);
    const sconceLensExt = new THREE.BoxGeometry(0.072, 0.018, 0.068);
    const sconceBodyInt = new THREE.BoxGeometry(0.075, 0.17, 0.07);
    const sconceLensInt = new THREE.BoxGeometry(0.06, 0.016, 0.055);
    return {
      recessedTrim,
      recessedLens,
      soffitTrim,
      soffitLens,
      pendantShade,
      pendantCap,
      pendantBulb,
      cordUnit,
      poolNicheRim,
      poolNicheLens,
      poolCausticPlane,
      sconceBodyExt,
      sconceLensExt,
      sconceBodyInt,
      sconceLensInt,
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(geoms).forEach((g) => g.dispose());
    };
  }, [geoms]);

  // Also illuminate up to 4 user-placed lighting items (floor lamps / pendants)
  const placedLamps = useMemo(
    () =>
      placedItems
        .filter(
          (it) =>
            it.category.toLowerCase().includes('light') ||
            it.shape === 'lamp' ||
            it.shape === 'pendant'
        )
        .slice(0, 4),
    [placedItems]
  );

  const isLit = lightFactor > 0.015;
  const poolGlowFactor = isLit ? Math.pow(lightFactor, 1.35) : 0;

  return (
    <group name={`interior-lights-${house.id}`}>
      {/* Architectural visual fixtures (pendants, recessed downlights, wall sconces, soffits, pool niches):
          one instanced draw per part type (LightFixtureInstances.tsx). */}
      <LightFixtureInstances
        visuals={plan.visuals}
        geoms={geoms}
        isLit={isLit}
        lightFactor={lightFactor}
        poolGlowFactor={poolGlowFactor}
      />

      {/* Subtle backlit aqua basin sheen for House 11 pool at dusk/night */}
      {plan.hasPoolGlow && poolGlowFactor > 0.02 && (
        <mesh
          geometry={geoms.poolCausticPlane}
          position={[1.5, -1.24, 10.9]}
          renderOrder={1}
        >
          <meshBasicMaterial
            color="#3ad4e8"
            transparent
            opacity={0.26 * poolGlowFactor}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Non-shadow-casting architectural point lights — ONLY mounted when actually lit so daytime PBR shaders run with 0 PointLights!
          Exterior sconces/verandas/pool get their own dedicated budget so they are never sliced off behind indoor lights. */}
      {isLit &&
        lightFactor > 0.01 &&
        (() => {
          const perf = getPerfProfile();
          const outdoorBudget = perf.isLowEnd ? 2 : 4;
          const indoorBudget = perf.maxPointLightsPerHouse;
          const outdoorLights = plan.lights.filter((l) => l.isExterior).slice(0, outdoorBudget);
          const indoorLights = exteriorOnly
            ? []
            : plan.lights.filter((l) => !l.isExterior).slice(0, indoorBudget);
          return [...outdoorLights, ...indoorLights].map((l) => {
            const effFactor = l.curvePower ? Math.pow(lightFactor, l.curvePower) : lightFactor;
            if (effFactor <= 0.01) return null;
            return (
              <pointLight
                key={l.id}
                position={[l.x, l.y, l.z]}
                color={l.color}
                intensity={l.intensity * effFactor}
                distance={l.distance}
                decay={2}
              />
            );
          });
        })()}

      {/* Up to 2 user-placed lamps / pendants (only when lit, desktop, and interior is active) */}
      {isLit &&
        lightFactor > 0.01 &&
        !getPerfProfile().isLowEnd &&
        !exteriorOnly &&
        placedLamps.slice(0, 2).map((lamp) => (
          <pointLight
            key={`lamp-${lamp.id}`}
            position={[lamp.x, lamp.y + (lamp.heightCm / 100) * 0.65, lamp.z]}
            color="#ffd191"
            intensity={2.2 * lightFactor}
            distance={7}
            decay={2}
          />
        ))}

      {/* House 9 wall sockets, RJ45/fibre outlets, light & shutter switches, exterior IP55 sockets, and EV charger */}
      <ElectricalFixtures3D house={house} exteriorOnly={exteriorOnly} />
    </group>
  );
}
